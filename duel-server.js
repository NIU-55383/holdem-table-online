"use strict";
const { WebSocketServer, WebSocket } = require("ws");
const crypto = require("node:crypto");
const { startSearch } = require("./duel-bot");
const Duel = require("./duel-engine"), Avatar = require("./avatar-data");
const ensure = Duel.requireRule;
const Social = require("./game-social");
function attachDuel(server, kind = "duel") {
  const pool = kind === "pool", E = pool ? require("./pool-engine") : Duel;
  const engine=r=>pool?E.forGame(r.variant):E;
  const rooms = new Map(), sessions = new Map(), wss = new WebSocketServer({ noServer: true, maxPayload: 2200000 });
  let running = 0, closed = false;
  const queue = [];
  const control = require("./room-control").createRoomControl({ rooms,
    active: (r) => r.game?.phase === "playing" && !r.pending && !(r.rollingUntil > Date.now()), started: (r) => Boolean(r.game),
    turnKey: (r) => r.game && `${r.game.revision}:${r.game.current}`, actors: (r) => r.game && !r.game.resigned?.includes(r.game.current) ? [r.game.current] : [],
    stop, changed: (r) => { broadcast(r); schedule(r); },
    remove: (r, p) => { const s = sessions.get(p.token); if (s) s.room = ""; send(p.ws, { type: "left", reason: "房主已将你移出房间 / Removed by the host" }); }
  });
  const clean = (s, n = 18) => String(s || "").trim().replace(/\s+/g, " ").slice(0, n);
  function botName(exclude) {
    const familiar = ["Connie","Colin","Angela","Stephan","Zoey","William","Tim","Gary","Alison"];
    const common = ["Alex","Emma","James","Olivia","Daniel","David","Sophia","Emily","Michael","Sarah","Ryan","Anna","Chris","Laura"];
    const pool = (crypto.randomInt(10) < 4 ? familiar : common).filter((name) => ![].concat(exclude).includes(name));
    return pool[crypto.randomInt(pool.length)];
  }
  const send = (ws, data) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); };
  function connected(p) { return p && !p.departed && (p.bot || p.ws?.readyState === WebSocket.OPEN); }
  const countFor = kind => Duel.playerCount(kind);
  function addBot(room) {
    const index = room.seats.indexOf(null); ensure(index >= 0, "没有空位 / No open seat");
    room.seats[index] = { token: crypto.randomUUID(), name: botName(room.seats.filter(Boolean).map(p => p.name)),
      avatar: Avatar.randomBot(), bot: true };
  }
  function clearRequest(room) { room.pending = null; room.pendingHost = null; room.pendingMembers = null; }
  function checkRequest(room) {
    const p = room.pending;
    if (!p) return true;
    const valid = room.host === room.pendingHost && (p.action === "swap" ? !room.game : room.game?.revision === p.revision)
      && room.seats.length === room.pendingMembers?.length
      && room.seats.every((seat, index) => seat && !seat.vacant && Social.publicId(seat) === room.pendingMembers[index])
      && [p.from, ...p.required].every(index => connected(room.seats[index]));
    if (!valid) clearRequest(room);
    return valid;
  }
  const archives = require("./room-archive").createRoomArchive({ kind, rooms, sessions, control, send, stop,
    broadcast: r => { broadcast(r); schedule(r); }, validate: r => pool ? engine(r).validate(r.game) : E.snapshot(r.game) });
  function snapshot(room, token) {
    return { type: "state", code: room.code, kind: room.kind, difficulty: room.difficulty, you: room.seats.findIndex((p) => p?.token === token),
      host: room.seats.findIndex((p) => p?.token === room.host), seats: room.seats.map((p) => p ? { socialId: Social.publicId(p), name: p.name, avatar: p.avatar, bot: p.bot, vacant: Boolean(p.vacant), auto: Boolean(p.auto), connected: Boolean(connected(p)), ready: Boolean(connected(p)), departed: Boolean(p.departed) } : null),
      game: pool ? room.game : room.game ? E.snapshot(room.game) : null,
      ...(room.aiFailed ? { aiFailed: true } : {}),
      ...(pool ? { variant:room.variant, perspective:room.perspective, guide:room.guide, rolling: Math.max(0, (room.rollingUntil || 0)-Date.now()), rack:room.rack, results:room.results||[] } : {}),
      control: control.snapshot(room, room.seats.find((p) => p?.token === token)), pending: room.pending, chat: room.chat, thinking: Boolean(room.job) };
  }
  function broadcast(room) {
    // Bind saved results once, after all seats have been claimed. Later
    // replacements do not inherit the previous occupant's wins.
    if(pool && room.savedResults && !room.archiveRestoring){
      room.results=room.savedResults.map(({players,winner,scores})=>({
        winner,scores,players:players.map(({seat,bot})=>{
          const p=room.seats[seat];
          return p?{id:Social.publicId(p),name:p.name,bot}:{id:null,name:"已离座 / Former player",bot};
        })
      }));
      if(room.results.length && room.game.phase==="over")room.recorded=room.rack;
      delete room.savedResults;
    }
    // Snapshot the people before a rematch rotates seats. Count a rack only once.
    if(pool && room.game?.phase==="over" && room.recorded!==room.rack && !control.paused(room)){
      const players=room.seats.map(p=>({id:Social.publicId(p),name:p.name,bot:!!p.bot}));
      (room.results??=[]).push(engine(room).result(room.game,players));
      room.recorded=room.rack;
    }
    control.sync(room);
    checkRequest(room);
    archives.sync(room);
    room.updated = Date.now();
    room.seats.forEach((p) => { if (p && !p.bot) send(p.ws, snapshot(room, p.token)); });
  }
  function stop(room) {
    room.aiFailed = false;
    if (pool) { clearTimeout(room.botTimer); room.botTimer = null; }
    if (room.job) { room.job.cancelled = true; room.job.cancel?.(); room.job = null; }
  }
  function pump() {
    if (closed) return;
    // One native search at a time keeps CPU and NNUE memory bounded across rooms.
    while (running < 1 && queue.length) {
      const job = queue.shift(); if (job.cancelled) continue;
      running++;
      const { room, game, revision } = job, search = startSearch(E.snapshot(game), room.difficulty);
      let done = false, settled = false, result, settle;
      const started = Date.now();
      const complete = () => {
        if (done) return; done = true; clearTimeout(settle); running--;
        if (!job.cancelled && room.job === job && !control.paused(room) && !room.pending && connected(room.seats[game.current]) && room.game === game && game.revision === revision && game.phase === "playing") {
          room.job = null;
          try { if (result?.move) E.move(game, game.current, result.move); }
          catch (error) { console.error("Duel AI:", error.message); result = null; }
          if (!result?.move) {
            room.aiFailed = true;
            broadcast(room); pump(); return;
          }
          room.pending = null; broadcast(room); schedule(room);
        }
        pump();
      };
      job.cancel = () => { search.cancel(); if (settled) complete(); };
      search.done.then(value => { result = value; }, error => { console.error("Duel AI:", error.message); }).finally(() => {
        settled = true;
        if (job.cancelled) complete();
        else settle = setTimeout(complete, Math.max(0, 550 - (Date.now() - started)));
      });
    }
  }
  function shoot(room, id, data) {
    ensure(!(room.rollingUntil > Date.now()) && !room.pending && room.game && room.rack === data.rack, "请等待本杆结束 / Wait for the current shot");
    const replay = engine(room).move(room.game, id, data);
    stop(room); control.touch(room, room.seats[id]);
    // Manual shots start at the player's pull distance. Bots also line up
    // and feather the cue. Both use the same clock as the ball replay.
    if (room.seats[id].bot || room.seats[id].auto) {
      const { angle, side, top, power } = data;
      replay.stroke = { angle, side, top, power, windup: 1300 };
    }
    room.rollingUntil = Date.now() + (replay.stroke?.windup || 0) + replay.duration;
    for (const seat of room.seats) send(seat?.ws, { type:"shot", code:room.code, ...replay });
    broadcast(room); schedule(room);
  }
  function schedule(room) {
    if (room.aiFailed) return;
    if (control.paused(room) || room.pending || room.job || room.game?.phase !== "playing" || room.game.resigned?.includes(room.game.current) || !connected(room.seats[room.game.current]) || !(room.seats[room.game.current]?.bot || room.seats[room.game.current]?.auto) || !room.seats.some((p) => p && !p.bot && connected(p))) return;
    if (pool) {
      if (room.botTimer) return;
      const game = room.game, revision = game.revision, id = game.current;
      room.botTimer = setTimeout(() => {
        room.botTimer = null;
        const p = room.seats[id];
        if (room.game !== game || game.revision !== revision || control.paused(room) || room.pending || !connected(p) || !(p.bot || p.auto)) return;
        try { shoot(room,id,{...engine(room).bot(game,room.difficulty),rack:room.rack}); }
        catch (error) { console.error("Pool AI:",error.message); }
      }, (room.perspective==="first"?1250:900) + Math.max(0,(room.rollingUntil || 0)-Date.now()));
      return;
    }
    const job = { room, game: room.game, revision: room.game.revision, cancelled: false };
    room.job = job; queue.push(job); broadcast(room); pump();
  }
  function start(room) {
    if (pool) { room.rack=crypto.randomUUID(); room.rollingUntil=0; }
    stop(room); room.game = pool ? engine(room).createGame(room.seats.length) : E.createGame(room.kind); clearRequest(room);
    broadcast(room); schedule(room);
  }
  function detach(session, explicit) {
    const room = rooms.get(session.room); if (!room) return;
    const id = room.seats.findIndex((p) => p?.token === session.token), seat = room.seats[id]; if (!seat) return;
    seat.ws = null; clearRequest(room);
    if (room.game?.current === id) stop(room);
    control.elect(room, { immediate: explicit && room.host === seat.token });
    if (explicit) {
      if (room.game?.phase === "playing" && !control.paused(room) && !room.game.resigned?.includes(id)) { stop(room); engine(room).resign(room.game, id); seat.auto = false; }
      if (!room.game) room.seats[id] = null; else seat.departed = true;
      session.room = "";
    }
    if (!room.seats.some((p) => p && !p.bot && connected(p))) stop(room);
    if (!room.seats.some((p) => p && !p.bot && !p.departed)) { stop(room); rooms.delete(room.code); }
    else { broadcast(room); schedule(room); }
  }
  function makeCode(kind) { let code; do { code = (pool ? "H" : kind === "gomoku3" ? "Y" : kind === "gomoku" ? "G" : "X") + crypto.randomBytes(3).toString("hex").slice(0,5).toUpperCase(); } while (rooms.has(code)); return code; }
  wss.on("connection", (ws) => {
    let session, count = 0, since = Date.now(); ws.alive = true;
    ws.on("pong", () => { ws.alive = true; }); ws.on("error", () => ws.close());
    ws.on("message", (raw) => {
      try {
        if (Date.now() - since > 5000) { since = Date.now(); count = 0; }
        ensure(++count < 100, "操作太快 / Too many requests");
        const data = JSON.parse(raw), avatar = Object.hasOwn(data, "avatar") ? Avatar.normalize(data.avatar) : undefined;
        if (data.type === "hello") {
          ensure(!session, "已连接 / Already connected");
          session = sessions.get(data.token);
          if (!session) { session = { token: crypto.randomBytes(24).toString("hex"), room: "" }; sessions.set(session.token, session); }
          const old = session.ws; session.ws = ws; session.updated = Date.now(); if (old && old !== ws) old.close(4001, "Reconnected");
          send(ws, { type: "welcome", token: session.token });
          const room = rooms.get(session.room), seat = room?.seats.find((p) => p?.token === session.token);
          if (seat && !seat.departed) { seat.ws = ws; broadcast(room); schedule(room); }
          return;
        }
        ensure(session?.ws === ws, "请先连接 / Connect first"); session.updated = Date.now();
        if (archives.handle(session, ws, data)) return;
        if (data.type === "create") {
          ensure(pool ? data.kind==="pool" && E.levels.includes(data.difficulty) && data.side===0 : E.TYPES.includes(data.kind) && E.LEVELS.includes(data.difficulty), "设置无效 / Invalid settings");
          if (pool) ensure(data.perspective === undefined || ["first","third"].includes(data.perspective), "视角无效 / Invalid perspective");
          if (pool) ensure(data.guide === undefined || E.guides.includes(data.guide), "辅助线无效 / Invalid guide");
          if (pool) {
            ensure(data.variant===undefined||["heyball","snooker"].includes(data.variant),"台球模式无效 / Invalid variant");
            ensure(data.players===undefined||data.players===2||(data.variant==="snooker"&&data.players===3),"人数无效 / Invalid player count");
          }
          ensure(rooms.size < 200, "房间已满 / Server is busy"); const name = clean(data.name); ensure(name, "请输入名字 / Enter a name");
          ensure(Number.isInteger(data.side) && data.side >= 0 && data.side < countFor(data.kind), "请选择执子 / Choose a side");
          detach(session, true);
          const room = { code: makeCode(data.kind), kind: data.kind, difficulty: data.difficulty, host: session.token, seats: Array(pool ? data.players || 2 : countFor(data.kind)).fill(null), game: null, chat: [], pending: null, job: null, updated: Date.now() };
          if (pool) Object.assign(room,{variant:data.variant || "heyball",perspective:data.perspective || "third", guide:data.guide || "full"});
          room.seats[data.side] = { token: session.token, name, avatar: avatar || null, ws, bot: false };
          if (data.ai === true) while (room.seats.includes(null)) addBot(room);
          rooms.set(room.code, room); session.room = room.code;
          if (data.ai === true) start(room); else broadcast(room);
          return;
        }
        if (data.type === "join") {
          const room = rooms.get(clean(data.code,6).toUpperCase()), name = clean(data.name);
          ensure(room, "找不到房间 / Room not found");
          const former = room.seats.find(p => p?.token === session.token && !p.departed);
          ensure(former || !room.seats.some(p => p?.token === session.token), "你的原座位仍在房间，请先由房主移除 / Your previous seat must be removed before rejoining");
          ensure(former || control.vacancy(room) >= 0 || !room.game && room.seats.includes(null), "已开局或房间已满 / Started or full"); ensure(name, "请输入名字 / Enter a name");
          if (session.room !== room.code) detach(session, true);
          const player = { token: session.token, name, avatar: avatar || null, bot: false, ws };
          if (former) { former.ws = ws; former.auto = false; if (avatar !== undefined) former.avatar = avatar; }
          else if (control.vacancy(room) >= 0) control.fill(room, control.vacancy(room), player); else room.seats[room.seats.indexOf(null)] = player;
          session.room = room.code;
          broadcast(room); schedule(room); return;
        }
        const room = rooms.get(session.room); ensure(room, "请先加入房间 / Join a room");
        const id = room.seats.findIndex((p) => p?.token === session.token); ensure(id >= 0 && !room.seats[id].departed, "不在此房间 / No seat");
        if (data.type === "roomControl" && data.action === "auto" && data.enabled === true)
          ensure(!room.game?.resigned?.includes(id), "已认输，不再需要托管 / Resigned players cannot auto-play");
        if (control.handle(room, room.seats[id], data)) return;
        if (data.type === "reaction") {
          const event = Social.reaction(room, room.seats, room.seats[id], data);
          room.seats.forEach((p) => { if (p && !p.bot && !p.departed) send(p.ws, event); }); return;
        }
        const host = () => ensure(session.token === room.host, "仅房主可操作 / Host only");
        if (data.type === "leave") { detach(session, true); send(ws, { type: "left" }); return; }
        if (!["profile", "chat"].includes(data.type)) control.guard(room);
        if (!pool && data.type === "retryAI") {
          ensure(room.aiFailed && !room.pending && room.game?.revision === data.revision && !room.seats[id].departed,
            "棋局已更新 / Game changed");
          room.aiFailed = false;
          schedule(room);
          return;
        }
        if (pool && data.type==="move") {
          ensure(!room.seats[id].auto, "已托管 / Auto-play active"); shoot(room,id,data); return;
        }
        if (pool && data.type==="playAgain") {
          ensure(room.variant==="snooker" && room.game && room.rack===data.rack && !room.pending && !(room.rollingUntil>Date.now()) && !room.seats[id].auto,"当前不能让杆 / Cannot return the turn");
          engine(room).playAgain(room.game,id,data.revision);stop(room);control.touch(room,room.seats[id]);broadcast(room);schedule(room);return;
        }
        if (pool && data.type==="request") ensure(data.action==="rematch" && !(room.rollingUntil>Date.now()), "本局尚未结束 / Rack not finished");
        if (pool && data.type==="resign") ensure(!(room.rollingUntil>Date.now()), "请等待本杆结束 / Wait for the current shot");
        if (data.type === "profile") { ensure(avatar !== undefined, "请选择头像 / Choose avatar"); room.seats[id].avatar = avatar; }
        else if (data.type === "ready") { ensure(!room.game, "正在对局 / Game in progress"); }
        else if (data.type === "start") { host(); ensure(!room.game && !room.pending && room.seats.every(connected), "等待玩家到齐 / Waiting for all players"); start(room); return; }
        else if (data.type === "addBot" || data.type === "fillBots") {
          host(); ensure(!room.game && !room.pending, "只能在大厅补机器人 / Add bots in the lobby");
          ensure(room.seats.includes(null), "没有空位 / No open seat");
          do { addBot(room); } while (data.type === "fillBots" && room.seats.includes(null));
        }
        else if (data.type === "removeBot") {
          host(); ensure(!room.game, "开局后请使用房间管理 / Use room management after starting");
          const target = room.seats.findIndex(p => p?.bot && Social.publicId(p) === data.target);
          ensure(target >= 0, "机器人已变化 / Bot changed"); clearRequest(room); room.seats[target] = null;
        }
        else if (data.type === "move") { ensure(!room.pending, "请先处理当前申请 / Resolve pending request"); ensure(room.game && data.revision === room.game.revision, "棋盘已更新 / Board changed"); E.move(room.game, id, data); stop(room); control.touch(room, room.seats[id]); clearRequest(room); }
        else if (data.type === "resign") { ensure(room.game, "尚未开局 / Not started"); engine(room).resign(room.game,id); stop(room); room.seats[id].auto = false; clearRequest(room); }
        else if (data.type === "request") {
          ensure(!room.pending, "请先处理当前申请 / Resolve pending request");
          ensure(["undo","draw","rematch","swap"].includes(data.action), "无效申请 / Invalid request");
          if (data.action === "swap") ensure(!room.game, "开局后不能换边 / Sides locked");
          else if (data.action === "rematch") ensure(room.game?.phase === "over", "本局尚未结束 / Game not over");
          else ensure(room.game?.phase === "playing" && !room.game.resigned?.includes(id), "当前不能申请 / Cannot request now");
          const required = room.seats.map((seat, index) => index).filter(index => index !== id &&
            (!["undo","draw"].includes(data.action) || !room.game?.resigned?.includes(index)));
          ensure(required.length && required.every(index => room.seats[index] && !room.seats[index].vacant && connected(room.seats[index])), "等待其他玩家在线 / Waiting for other players");
          if (data.action === "undo") {
            ensure(room.game.moves.length && room.game.moves.some(m => m.side === id), "没有可撤回的落子 / No move to undo");
            if (room.kind === "gomoku3") ensure(room.game.moves.at(-1).side === id && room.game.moves.at(-1).type !== "resign", "只能申请撤回自己刚下的一手 / Only undo your most recent move");
          }
          ensure(!(data.action === "draw" && required.some(index => room.seats[index].bot)), "AI 不接受求和 / AI draw offers unavailable");
          stop(room);
          room.pending = { id: crypto.randomUUID(), from: id, action: data.action, revision: room.game?.revision,
            required, accepted: required.filter(index => room.seats[index].bot) };
          room.pendingHost = room.host; room.pendingMembers = room.seats.map(seat => seat ? Social.publicId(seat) : null);
          if (room.pending.accepted.length === required.length) resolve(room,true);
        }
        else if (data.type === "respond") {
          ensure(checkRequest(room) && room.pending && room.pending.id === data.id && room.pending.required.includes(id) &&
            !room.pending.accepted.includes(id) && typeof data.accept === "boolean", "申请已失效 / Request expired");
          if (!data.accept) resolve(room,false);
          else {
            room.pending.accepted.push(id);
            if (room.pending.accepted.length === room.pending.required.length) resolve(room,true);
          }
        }
        else if (data.type === "cancel") { ensure(room.pending?.from === id && (!data.id || data.id === room.pending.id), "不能取消 / Cannot cancel"); clearRequest(room); }
        else if (data.type === "chat") { const text = clean(data.text,160); if (text) { room.chat.push({ id: crypto.randomUUID(), playerId: id, text, time: Date.now() }); room.chat = room.chat.slice(-50); } }
        else throw Error("未知操作 / Unknown action");
        broadcast(room); schedule(room);
      } catch (error) { send(ws, { type: "error", message: error.message }); }
    });
    ws.on("close", () => { if (session?.ws === ws) { session.ws = null; detach(session,false); } });
  });
  function resolve(room, accept) {
    ensure(checkRequest(room) && room.pending, "申请已失效 / Request expired");
    const p = room.pending; clearRequest(room); if (!accept) return;
    ensure(p.action === "swap" || room.game?.revision === p.revision, "棋盘已更新 / Board changed");
    if (p.action === "undo") { stop(room); const n = room.kind === "gomoku3" || room.game.moves.at(-1).side === p.from ? 1 : 2; E.undo(room.game,n); }
    if (p.action === "draw") { stop(room); room.game.phase = "over"; room.game.winner = -1; room.game.reason = room.kind === "gomoku3" ? "一致同意和棋 / Draw by unanimous agreement" : "双方同意和棋 / Draw by agreement"; room.game.revision++; }
    if (p.action === "swap" || p.action === "rematch") {
      if (room.seats.length === 3) {
        room.seats.push(room.seats.shift());
        room.chat.forEach(m => { if (m.playerId >= 0) m.playerId = (m.playerId + 2) % 3; });
      } else {
        room.seats.reverse(); room.chat.forEach(m => { if (m.playerId >= 0) m.playerId = 1-m.playerId; });
      }
      room.seats.forEach((seat, index) => { if (seat) seat.position = index; });
      if (p.action === "rematch") start(room);
    }
  }
  const heartbeat = setInterval(() => {
    wss.clients.forEach((ws) => { if (!ws.alive) return ws.terminate(); ws.alive = false; ws.ping(); });
    for (const [code, room] of rooms) if (!room.seats.some((p) => p && !p.bot && connected(p)) && Date.now()-room.updated > 3600000) { stop(room); rooms.delete(code); }
    for (const [token, s] of sessions) if (!s.ws && Date.now()-s.updated > 12*3600000) sessions.delete(token);
  },30000); heartbeat.unref();
  server.on("close", () => { closed = true; archives.close(); control.close(); clearInterval(heartbeat); rooms.forEach(stop); wss.clients.forEach((ws) => ws.terminate()); wss.close(); });
  return { rooms, upgrade: (r,s,h) => wss.handleUpgrade(r,s,h,(ws) => wss.emit("connection",ws,r)) };
}
module.exports = { attachDuel };
