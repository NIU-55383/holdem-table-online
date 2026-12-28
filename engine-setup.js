"use strict";
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { spawnSync, execFileSync } = require("node:child_process");
const os = require("node:os");
const root = path.join(__dirname, "vendor", "engines"), prepared = new Map();

function hashFile(file) {
  const hash = crypto.createHash("sha256"), buffer = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(file, "r");
  try { let n; while ((n = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return hash.digest("hex");
}
function verify(file, hash) {
  if (hashFile(file) !== hash) throw Error(`Engine checksum mismatch: ${path.basename(file)}`);
}
function assembleNetwork(dir, network) {
  const target = path.join(dir, network.file);
  if (fs.existsSync(target) && hashFile(target) === network.sha256) return;
  const temp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const fd = fs.openSync(temp, "wx");
  try {
    for (const [part, hash] of Object.entries(network.parts)) {
      const data = fs.readFileSync(path.join(dir, part));
      if (crypto.createHash("sha256").update(data).digest("hex") !== hash) throw Error(`Engine checksum mismatch: ${part}`);
      let offset = 0;
      while (offset < data.length) offset += fs.writeSync(fd, data, offset, data.length - offset);
    }
  } catch (error) { fs.closeSync(fd); fs.unlinkSync(temp); throw error; }
  fs.closeSync(fd);
  try { verify(temp, network.sha256); fs.renameSync(temp, target); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
function localLinuxBinary(dir, entry) {
  if (!entry.linuxBuild) return null;
  const binary = path.join(dir, entry.linuxBuild.binary || "pikafish-linux-local"), stamp = path.join(dir, "linux-build.json");
  if (!fs.existsSync(binary) || !fs.existsSync(stamp)) return null;
  const record = JSON.parse(fs.readFileSync(stamp, "utf8"));
  if (record.source !== entry.linuxBuild.sha256 || record.recipe !== entry.linuxBuild.recipe) return null;
  verify(binary, record.sha256);
  return binary;
}
function probeUci(executable, dir) {
  const result = spawnSync(executable, [], { cwd: dir, input: "uci\nquit\n", encoding: "utf8", timeout: 10000, windowsHide: true });
  return result.status === 0 && /(?:^|\n)uciok\r?\n/.test(result.stdout || "");
}
function setupPikafish(entry) {
  const dir = path.join(root, "pikafish"), upstream = path.join(dir, entry.executables.linux);
  verify(upstream, entry.files[entry.executables.linux]); fs.chmodSync(upstream, 0o755);
  const existing = localLinuxBinary(dir, entry);
  if (existing && probeUci(existing, dir) || !existing && probeUci(upstream, dir)) return;
  const archive = path.join(dir, entry.linuxBuild.archive);
  verify(archive, entry.linuxBuild.sha256);
  assembleNetwork(dir, entry.network);
  const build = fs.mkdtempSync(path.join(dir, ".build-"));
  console.log("Building pinned Pikafish source for this Linux runtime (one compiler job)...");
  execFileSync("tar", ["-xzf", archive, "--strip-components=1", "-C", build], { stdio: "inherit" });
  const src = path.join(build, "src");
  // Upstream's net target skips downloading when this already-verified file exists.
  fs.copyFileSync(path.join(dir, entry.network.file), path.join(src, "pikafish.nnue"));
  execFileSync("make", ["-j1", "build", "ARCH=x86-64-sse41-popcnt", "COMP=gcc", "EXE=pikafish-local",
    `GIT_SHA=${entry.linuxBuild.commit}`, `GIT_DATE=${entry.linuxBuild.date}`, "GIT_DIFFINDEX="], { cwd: src, stdio: "inherit", timeout: 1200000 });
  const binary = path.join(dir, "pikafish-linux-local");
  fs.copyFileSync(path.join(src, "pikafish-local"), binary); fs.chmodSync(binary, 0o755);
  if (!probeUci(binary, dir)) throw Error("Locally compiled Pikafish failed the UCI startup check");
  fs.writeFileSync(path.join(dir, "linux-build.json"), JSON.stringify({ source: entry.linuxBuild.sha256, recipe: entry.linuxBuild.recipe, sha256: hashFile(binary) }, null, 2));
}
function prepare(name) {
  if (prepared.has(name)) return prepared.get(name);
  const entry = require("./vendor/engines/manifest.json")[name];
  if (!entry || process.arch !== "x64" || !entry.executables[process.platform]) throw Error(`Native engine unavailable on ${process.platform}/${process.arch}`);
  const dir = path.join(root, name), binary = entry.executables[process.platform];
  for (const [file, hash] of Object.entries(entry.files)) {
    if (Object.values(entry.executables).includes(file) && file !== binary) continue;
    verify(path.join(dir, file), hash);
  }
  if (entry.network) assembleNetwork(dir, entry.network);
  const upstream = path.join(dir, binary);
  let executable = upstream;
  if (process.platform === "linux") {
    try { executable = localLinuxBinary(dir, entry) || upstream; }
    catch (error) { console.warn(`${name}: rejected cached binary. ${error.message}`); }
    fs.chmodSync(upstream, 0o755);
    if (executable !== upstream) fs.chmodSync(executable, 0o755);
  }
  const info = { name, version: entry.version, dir, executable, upstream };
  prepared.set(name, info);
  return info;
}
async function checkSearch(info) {
  const E = require("./duel-engine"), { startSearch } = require("./duel-bot");
  const game = E.createGame(info.name === "rapfi" ? "gomoku" : "xiangqi");
  if (game.type === "gomoku") E.move(game, 0, { to: 112 });
  const result = await startSearch(E.snapshot(game), "easy", { requireNative: true, nativeEngine: info }).done;
  if (!result || result.fallback || result.engine !== info.name) throw Error("Expected a native move");
  console.log(`${info.name}: native search OK (${result.binary}, depth ${result.depth})`);
}

async function buildRapfi(info, recipe) {
  const { dir } = info, archive = path.join(dir, recipe.archive);
  verify(archive, recipe.sha256);
  for (const [file, hash] of Object.entries(recipe.files)) verify(path.join(dir, file), hash);
  console.log("Building pinned Rapfi with thread initialization fix (one compiler job)...");
  const build = fs.mkdtempSync(path.join(os.tmpdir(), "boardclub-rapfi-"));
  try {
    const cwd = path.join(build, "Rapfi");
    execFileSync("tar", ["-xzf", archive, "--strip-components=1", "-C", build], { timeout: 30000 });
    execFileSync("git", ["apply", "--no-index", path.join(dir, "thread-init.patch")], { cwd, timeout: 10000 });
    execFileSync("make", ["-j1", "-f", path.join(dir, "Makefile")], { cwd, stdio: "inherit", timeout: 480000 });
    const candidate = path.join(cwd, recipe.binary);
    // Probe this build alone: the upstream executable must not mask a bad build.
    await checkSearch({ ...info, executable: candidate, upstream: candidate });
    const binary = path.join(dir, recipe.binary);
    fs.copyFileSync(candidate, binary);
    fs.chmodSync(binary, 0o755);
    fs.writeFileSync(path.join(dir, "linux-build.json"), JSON.stringify({
      source: recipe.sha256, recipe: recipe.recipe, sha256: hashFile(binary)
    }));
    prepared.delete("rapfi");
  } finally { fs.rmSync(build, { recursive: true, force: true }); }
}

async function setupEngine(name) {
  const entry = require("./vendor/engines/manifest.json")[name];
  if (process.platform === "linux" && name === "pikafish") setupPikafish(entry);
  const info = prepare(name);
  if (process.platform === "linux" && name === "rapfi" && info.executable === info.upstream) {
    try { await buildRapfi(info, entry.linuxBuild); return; }
    catch (error) { console.warn(`Rapfi local build unavailable, checking bundled Rapfi: ${error.message}`); }
  }
  await checkSearch(info);
}

async function setupEngines(setup = setupEngine) {
  const failed = [];
  for (const name of ["rapfi", "pikafish"]) {
    try { await setup(name); }
    catch (error) {
      failed.push(name);
      console.warn(`[AI] ${name} setup failed: ${error.message}`);
    }
  }
  return failed;
}
module.exports = { prepare, hashFile, assembleNetwork, localLinuxBinary, setupEngines };
if (require.main === module) setupEngines().then(failed => {
  if (!failed.length) return;
  if (process.argv.includes("--strict")) process.exitCode = 1;
  else console.warn(`[AI] Continuing installation without a successful check for: ${failed.join(", ")}. Run node engine-setup.js --strict to diagnose.`);
});
