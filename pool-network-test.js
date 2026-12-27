"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const http = require("node:http"), { once } = require("node:events");
const { WebSocket } = require("ws"), { attachDuel } = require("./duel-server"), E = require("./pool-engine");
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function live(fn) {
  const server = http.createServer(), duel = attachDuel(server,"pool"), sockets = [];
  server.on("upgrade", duel.upgrade); server.listen(0, "127.0.0.1"); await once(server, "listening");
  async function client(token) {
    const ws = new WebSocket("ws://127.0.0.1:" + server.address().port + "/pool-ws"), messages = []; sockets.push(ws);
    ws.on("message", raw => messages.push(JSON.parse(raw)));
    const send = data => ws.send(JSON.stringify(data));
    async function next(predicate, after = 0) {
      for (let i = 0; i < 1000; i++) { const m = messages.slice(after).find(predicate); if (m) return m; await sleep(10); }
      throw Error("Missing message: " + messages.slice(-3).map(m=>m.message||m.type).join(","));
    }
    async function request(data, type = "state") {
      const after = messages.length; send(data); const m = await next(m => m.type === type || m.type === "error", after);
      if (type !== "error" && m.type === "error") throw Error(data.type + ": " + m.message); return m;
    }
    await once(ws, "open"); send({ type: "hello", token }); const welcome = await next(m => m.type === "welcome");
    return { ws, send, next, request, messages, token: welcome.token, state: () => messages.filter(m => m.type === "state").at(-1) };
  }
  try { await fn(client, duel); } finally { sockets.forEach(ws => ws.terminate()); server.close(); server.emit("close"); }
}
const create={type:"create",kind:"pool",difficulty:"normal",side:0,name:"Alice",perspective:"first",guide:"medium"};
test("three-seat snooker supports two named bots, first-person saves and automatic play",()=>live(async client=>{
  const a=await client();
  await a.request({...create,players:3},"error");
  const s=await a.request({...create,variant:"snooker",players:3,ai:true});
  assert.equal(s.seats.length,3);assert.equal(new Set(s.seats.map(p=>p.name)).size,3);
  assert(s.seats[1].bot&&s.seats[2].bot);
  const save=await a.request({type:"archiveExport"},"archiveExported");
  assert.equal(save.archive.config.variant,"snooker");
  assert.equal(save.archive.positions.length,3);
  const shot=await a.request({type:"move",rack:s.rack,revision:0,angle:0,power:.02,side:0,top:0,cue:s.game.balls[0]});
  assert.deepEqual(shot.game.scores,[0,4,4]);
  const bot=await a.next(m=>m.type==="state"&&m.game?.revision===2);
  assert.equal(bot.game.history[1].id,1);
}));
test("two friends plus a bot can concede and rotate a three-player snooker frame",()=>live(async client=>{
  const a=await client(),b=await client();
  const {code}=await a.request({...create,variant:"snooker",players:3});
  await b.request({type:"join",code,name:"Bob"});
  const lobby=await a.request({type:"addBot"});
  assert(lobby.seats[2].bot);
  const s=await a.request({type:"start"});
  assert.equal(s.game.scores.length,3);
  const playing=await b.request({type:"resign"});
  assert.equal(playing.game.phase,"playing");
  const over=await a.request({type:"resign"});
  assert.equal(over.game.winner,2);
  const ask=await a.request({type:"request",action:"rematch"});
  const next=await b.request({type:"respond",id:ask.pending.id,accept:true});
  assert.deepEqual(next.game.scores,[0,0,0]);assert.equal(next.you,0);assert.equal(next.host,2);
  assert.equal(next.seats[1].socialId,lobby.seats[2].socialId);
}));
test("only the creator sets perspective and guide length",()=>live(async client=>{
  const h=await client(), b=await client();
  await h.request({...create,guide:"invalid"},"error");
  await h.request({...create,perspective:"invalid"},"error");
  const {code}=await h.request(create);
  const s=await b.request({type:"join",code,name:"Ben",guide:"full",perspective:"third"});
  assert.equal(s.guide,"medium");assert.equal(s.perspective,"first");
  const live=await h.request({type:"start",guide:"off"});
  assert.equal(live.guide,"medium");
}));
async function start(client) {
  const host=await client(), guest=await client(), {code}=await host.request(create);
  await guest.request({type:"join",code,name:"Ben"});
  assert(guest.state().seats.every(p=>p.ready));
  const s=await host.request({type:"start"});await guest.next(m=>m.game);
  assert.match(code,/^H/);assert.equal(s.game.type,"pool");assert(!s.control.idleAuto);
  return {host,guest,s};
}
test("one authoritative shot, identical replay, no out-of-turn, overlapping or stale play",()=>live(async client=>{
  const {host,guest,s}=await start(client);
  const move={type:"move",rack:s.rack,...E.bot(s.game)};
  await guest.request(move,"error");
  await host.request({...move,rack:"old"},"error");
  const end=await host.request(move);
  const other=await guest.next(m=>m.game?.revision===1);
  assert.deepEqual(end.game,other.game);assert(end.rolling>0);
  const replay=await host.next(m=>m.type==="shot");
  assert.deepEqual(replay,await guest.next(m=>m.type==="shot"));
  await [host,guest][end.game.current].request({...move,...E.bot(end.game)},"error");
  await host.request({type:"request",action:"undo"},"error");
  const back=await client(host.token), restored=await back.next(m=>m.game);
  assert.deepEqual(restored.game,end.game);assert.equal(restored.host,0);assert.equal(restored.seats[0].socialId,s.seats[0].socialId);
  assert(!JSON.stringify(restored).includes(host.token));
}));
test("vacancies pause a rack, replacements keep positions, rematch rotates breaker and preserves host",()=>live(async client=>{
  const {host,guest,s}=await start(client);
  const old=s.seats[1].socialId;
  const paused=await host.request({type:"roomControl",action:"kick",target:old});
  assert(paused.control.paused);await guest.next(m=>m.type==="left");
  await host.request({type:"move",rack:s.rack,...E.bot(s.game)},"error");
  const replacement=await guest.request({type:"join",name:"New",code:s.code});
  assert.equal(replacement.you,1);assert.notEqual(replacement.seats[1].socialId,old);
  assert.deepEqual(s.game,replacement.game);
  const over=await guest.request({type:"resign"});assert.equal(over.game.winner,0);
  const ask=await host.request({type:"request",action:"rematch"});
  const next=await guest.request({type:"respond",id:ask.pending.id,accept:true});
  assert.equal(next.you,0);assert.equal(next.host,1);assert.notEqual(next.rack,s.rack);
  assert.deepEqual(next.game,E.createGame());
}));
test("download, choose new seats, resume, and use genuine bot auto-play",()=>live(async client=>{
  const {host,guest,s}=await start(client);
  await guest.request({type:"archiveExport"},"error");
  const {archive}=await host.request({type:"archiveExport"},"archiveExported");
  assert(!JSON.stringify(archive).includes("Alice"));
  const h=await client(), lobby=await h.request({type:"archiveImport",archive,name:"New host"},"archiveLobby");
  assert(lobby.seats.every(p=>p.vacant));assert.notEqual(lobby.code,s.code);
  const paused=await h.request({type:"archiveClaim",seat:1});
  assert.equal(paused.guide,"medium");assert.equal(paused.perspective,"first");
  assert.equal(paused.host,1);assert(paused.control.paused);assert.deepEqual(paused.game,s.game);
  await h.request({type:"roomControl",action:"fillBot",target:paused.control.seats[0].id});
  const live=await h.request({type:"archiveContinue"});
  assert(!live.control.paused);assert(live.seats[0].bot);
  assert((await h.next(m=>m.type==="shot")).frames.length>10);
}));
