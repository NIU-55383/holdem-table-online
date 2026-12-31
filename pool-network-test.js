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
test("pool levels are room settings, including restored games",()=>live(async client=>{
  const a=await client();
  await a.request({...create,difficulty:"unknown"},"error");
  for(const difficulty of E.levels){
    const s=await a.request({...create,difficulty,ai:true});
    assert.equal(s.difficulty,difficulty);
    const {archive}=await a.request({type:"archiveExport"},"archiveExported");
    const restore=()=>require("./room-archive").decode(archive,["pool"]).room;
    assert.equal(restore().difficulty,difficulty);
    archive.config.difficulty="unknown";assert.throws(restore);
    delete archive.config.difficulty;assert.equal(restore().difficulty,"hard");
  }
}));
test("AI results keep their opponent and rack identity across rematch and reconnect",()=>live(async client=>{
  const a=await client(),s=await a.request({...create,ai:true});
  const end=await a.request({type:"resign"});
  assert.equal(end.results.length,1);
  const result=end.results[0];
  assert.equal(result.players[result.winner].bot,true);
  assert.equal(result.players[result.winner].name,s.seats[1].name);
  const next=await a.request({type:"request",action:"rematch"});
  assert.notEqual(next.rack,s.rack);
  assert.equal(next.seats[0].socialId,result.players[result.winner].id);
  a.ws.close();await once(a.ws,"close");
  const back=await client(a.token);
  assert.deepEqual((await back.next(m=>m.type==="state")).results,[result]);
}));
test("exported AI history follows seats through rotation and importing an ended rack counts it once",()=>live(async client=>{
  const a=await client(),s=await a.request({...create,ai:true});
  await a.request({type:"resign"});
  await a.request({type:"request",action:"rematch"});
  const end=await a.request({type:"resign"});
  const {archive}=await a.request({type:"archiveExport"},"archiveExported");
  assert.deepEqual(archive.results.map(r=>r.players[r.winner].seat),[0,0]);
  assert(!JSON.stringify(archive).includes(s.seats[0].socialId));
  assert(!JSON.stringify(archive).includes(s.seats[0].name));
  const b=await client();
  await b.request({type:"archiveImport",archive,name:"Bea"},"archiveLobby");
  const paused=await b.request({type:"archiveClaim",seat:1});
  await b.request({type:"roomControl",action:"fillBot",target:paused.control.seats[0].id});
  const loaded=await b.request({type:"archiveContinue"});
  assert.equal(loaded.results.length,end.results.length);
  for(const r of loaded.results){
    assert.equal(r.players[r.winner].id,loaded.seats[0].socialId);
    assert(r.players[r.winner].bot);
  }
  const next=await b.request({type:"request",action:"rematch"});
  assert.deepEqual(next.results,loaded.results);
  const again=await b.request({type:"archiveExport"},"archiveExported");
  assert.deepEqual(again.archive.results.map(r=>r.players[r.winner].seat),[1,1]);
}));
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
  const replay=await a.next(m=>m.type==="shot"&&m.revision===2);
  const {angle,power,windup}=replay.stroke;
  assert(power>0&&power<=1&&windup>0);
  assert(bot.rolling>replay.duration&&bot.rolling<=windup+replay.duration);
  const [[x,y]]=replay.frames[0],[[u,v]]=replay.frames[1];
  assert(Math.cos(angle)*(u-x)+Math.sin(angle)*(v-y)>0);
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
  assert.deepEqual(playing.results,[]);
  const over=await a.request({type:"resign"});
  assert.equal(over.game.winner,2);
  assert.equal(over.results.length,1);
  assert.equal(over.results[0].winner,2);
  assert.deepEqual(over.results[0].scores,over.game.scores);
  const ask=await a.request({type:"request",action:"rematch"});
  const next=await b.request({type:"respond",id:ask.pending.id,accept:true});
  assert.deepEqual(next.game.scores,[0,0,0]);assert.equal(next.you,0);assert.equal(next.host,2);
  assert.equal(next.seats[1].socialId,lobby.seats[2].socialId);
  assert.equal(next.results[0].players[2].id,next.seats[1].socialId);
  assert.deepEqual(next.results,over.results);
}));
test("room results survive rematches and reconnect without double counting or leaking into another room",()=>live(async client=>{
  const {host,guest,s}=await start(client);
  assert.deepEqual(s.results,[]);
  const first=await host.request({type:"resign"});
  assert.equal(first.results[0].players[first.results[0].winner].id,s.seats[1].socialId);
  const ask=await host.request({type:"request",action:"rematch"});
  const next=await guest.request({type:"respond",id:ask.pending.id,accept:true});
  assert.deepEqual(next.results,first.results);
  const second=await guest.request({type:"resign"});
  assert.equal(second.results.length,2);
  assert.equal(second.results[1].players[second.results[1].winner].id,s.seats[0].socialId);
  const back=await client(guest.token), restored=await back.next(m=>m.game);
  assert.deepEqual(restored.results,second.results);
  const save=await host.request({type:"archiveExport"},"archiveExported");
  assert(!JSON.stringify(save.archive).includes(s.seats[0].socialId));
  const fresh=await back.request({...create,ai:true});
  assert.deepEqual(fresh.results,[]);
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
  assert.deepEqual(replay.stroke,{angle:move.angle,side:move.side,top:move.top,power:move.power,windup:210,manual:true});
  assert(end.rolling>replay.duration);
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
  const replay=await h.next(m=>m.type==="shot");
  assert(replay.frames.length>10);
  assert.equal(replay.stroke.windup,1300);
  assert(replay.stroke.power>=.87&&replay.stroke.power<=1);
  const [x,y]=replay.frames[0][0].slice(0,2).map(n=>n/10000);
  assert(E.legalSpot(live.game.balls,[x,y],"break"));
  assert.notEqual(y,E.H/2);
}));
