"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const http = require("node:http"), { once } = require("node:events");
const { WebSocket } = require("ws"), { attachDuel } = require("./duel-server"), E = require("./duel-engine");
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function live(fn) {
  const server = http.createServer(), duel = attachDuel(server), sockets = [];
  server.on("upgrade", duel.upgrade); server.listen(0, "127.0.0.1"); await once(server, "listening");
  async function client(token) {
    const ws = new WebSocket("ws://127.0.0.1:" + server.address().port + "/duel-ws"), messages = []; sockets.push(ws);
    ws.on("message", raw => messages.push(JSON.parse(raw)));
    const send = data => ws.send(JSON.stringify(data));
    async function next(predicate, after = 0) {
      for (let i = 0; i < 1000; i++) { const m = messages.slice(after).find(predicate); if (m) return m; await sleep(10); }
      throw Error("Missing message: " + JSON.stringify(messages.slice(-2)));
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
async function three(client, hostSide = 0) {
  const host = await client();
  const created = await host.request({ type: "create", kind: "gomoku3", difficulty: "easy", side: hostSide, name: "Host" });
  const players = []; players[hostSide] = host;
  for (const i of [0,1,2].filter(i => i !== hostSide)) { const c = await client(); await c.request({ type: "join", code: created.code, name: "Player " + i }); await c.request({ type: "ready", ready: true }); players[i] = c; }
  const state = await host.request({ type: "start" }); return { host, players, state, code: state.code };
}
async function move(c, to) { return c.request({ type: "move", revision: c.state().game.revision, to }); }
async function waitRevision(players, revision) { await Promise.all(players.map(p => p.next(m => m.game?.revision === revision))); }

test("Gomoku3 network: third-side host, all-ready start, seat-authenticated turns and reconnect", {timeout:20000}, () => live(async (client, duel) => {
  const h = await client(); const first = await h.request({type:"create",kind:"gomoku3",difficulty:"easy",side:2,name:"Blue host",avatar:{kind:"emoji",value:"🦊"}});
  assert.equal(first.seats.length,3); assert.equal(first.you,2); assert.equal(first.host,2); assert.equal(first.control.idleAuto,false);
  const a = await client(), b = await client(), outsider = await client();
  await a.request({type:"join",code:first.code,name:"Black"}); await b.request({type:"join",code:first.code,name:"White"});
  assert.match((await outsider.request({type:"join",code:first.code,name:"Fourth"},"error")).message,/full/);
  await a.request({type:"ready",ready:true}); assert.match((await h.request({type:"start"},"error")).message,/ready/);
  await b.request({type:"ready",ready:true}); await h.request({type:"start"});
  await waitRevision([a,b,h],0);
  assert.match((await h.request({type:"move",revision:0,to:112,side:0},"error")).message,/turn/);
  await move(a,112); await waitRevision([a,b,h],1); await move(b,113); await waitRevision([a,b,h],2); await move(h,114); await waitRevision([a,b,h],3);
  const game = duel.rooms.get(first.code).game; assert.equal(game.current,0); assert.deepEqual(game.board.slice(112,115),[0,1,2]);
  const ids = h.state().seats.map(s=>s.socialId); assert.equal(new Set(ids).size,3); assert(!ids.includes(h.token));
  await h.request({type:"profile",avatar:{kind:"emoji",value:"🎯"},side:0}); assert.equal(h.state().seats[0].avatar,null);
  assert.equal(h.state().seats[2].avatar.value,"🎯");
  const revision=game.revision, count=h.messages.length;
  await h.request({type:"reaction",target:ids[0],kind:"heart"},"reaction"); assert.equal(game.revision,revision);
  assert.equal(h.messages.slice(count).filter(m=>m.type==="state").length,0);
  h.ws.close(); await once(h.ws,"close"); await a.next(m=>m.seats?.[2]?.connected===false);
  const back=await client(h.token), restored=await back.next(m=>m.game?.revision===3);
  assert.equal(restored.you,2); assert.equal(restored.host,2); assert.equal(restored.seats[2].socialId,ids[2]); assert.equal(restored.seats[2].avatar.value,"🎯");
}));

test("Gomoku3 network: undo, draw and rematch need every active human; rotation preserves person and chat", {timeout:20000}, () => live(async(client,duel)=>{
  const {host,players:p,code}=await three(client); await host.request({type:"chat",text:"I am Host"});
  for(const [i,to] of [112,113,114].entries()){await move(p[i],to);await waitRevision(p,i+1);}
  assert.match((await p[0].request({type:"request",action:"undo"},"error")).message,/most recent/);
  let ask=await p[2].request({type:"request",action:"undo"}); assert.deepEqual(ask.pending.required,[0,1]);
  await p[0].request({type:"respond",id:ask.pending.id,accept:true}); assert.equal(duel.rooms.get(code).game.moves.length,3);
  assert.match((await p[0].request({type:"respond",id:ask.pending.id,accept:true},"error")).message,/expired/);
  assert.match((await p[0].request({type:"move",revision:3,to:90},"error")).message,/pending/);
  await p[1].request({type:"respond",id:ask.pending.id,accept:false}); assert.equal(duel.rooms.get(code).game.moves.length,3);
  assert.match((await p[1].request({type:"respond",id:ask.pending.id,accept:true},"error")).message,/expired/);
  ask=await p[2].request({type:"request",action:"undo"});
  await p[0].request({type:"respond",id:ask.pending.id,accept:true}); await p[1].request({type:"respond",id:ask.pending.id,accept:true});
  await waitRevision(p,4); assert.equal(p[2].state().game.moves.length,2);assert.equal(p[2].state().game.current,2);
  ask=await host.request({type:"request",action:"draw"}); await p[1].request({type:"respond",id:ask.pending.id,accept:true});
  assert.equal(duel.rooms.get(code).game.phase,"playing"); await p[2].request({type:"respond",id:ask.pending.id,accept:true});
  await p[0].next(m=>m.game?.phase==="over");
  ask=await host.request({type:"request",action:"rematch"});await p[1].request({type:"respond",id:ask.pending.id,accept:true});
  assert.equal(duel.rooms.get(code).game.phase,"over");await p[2].request({type:"respond",id:ask.pending.id,accept:true});
  const fresh=await host.next(m=>m.you===2&&m.game?.phase==="playing");
  assert.equal(fresh.host,2);assert.deepEqual(fresh.seats.map(s=>s.name),["Player 1","Player 2","Host"]);assert.equal(fresh.chat[0].playerId,2);assert.equal(fresh.game.current,0);
}));

test("Gomoku3 network: pending consent invalidates on host transfer, disconnection and replacement", {timeout:20000},()=>live(async(client,duel)=>{
  const {host,players:p,code}=await three(client);await move(host,112);await waitRevision(p,1);
  let ask=await host.request({type:"request",action:"undo"});await p[1].request({type:"respond",id:ask.pending.id,accept:true});
  let transfer=await host.request({type:"roomControl",action:"transfer",target:host.state().seats[1].socialId});
  await p[1].request({type:"roomControl",action:"respond",id:transfer.control.pending.id,accept:true});assert.equal(duel.rooms.get(code).pending,null);
  assert.match((await p[2].request({type:"respond",id:ask.pending.id,accept:true},"error")).message,/expired/);
  ask=await host.request({type:"request",action:"undo"});p[2].ws.close();await once(p[2].ws,"close");
  await host.next(m=>!m.pending&&m.seats?.[2]?.connected===false);assert.equal(duel.rooms.get(code).pending,null);
  const back=await client(p[2].token);await back.next(m=>m.game);assert.match((await back.request({type:"respond",id:ask.pending.id,accept:true},"error")).message,/expired/);
  ask=await host.request({type:"request",action:"undo"});
  const paused=await p[1].request({type:"roomControl",action:"kick",target:p[1].state().seats[2].socialId});assert(paused.control.paused);
  assert.equal(duel.rooms.get(code).pending,null);assert.match((await host.request({type:"move",revision:1,to:113},"error")).message,/paused/);
  const replacement=await client();const joined=await replacement.request({type:"join",code,name:"Replacement"});assert.equal(joined.you,2);assert.equal(joined.control.paused,false);
  assert.match((await replacement.request({type:"respond",id:ask.pending.id,accept:true},"error")).message,/expired/);
  assert.match((await back.request({type:"move",revision:1,to:113},"error")).message,/Join a room/);
}));

test("Gomoku3 network: mixed friend/bot lobby, automatic bot consent and no stale bot result during requests", {timeout:20000},()=>live(async(client,duel)=>{
  const h=await client();const created=await h.request({type:"create",kind:"gomoku3",difficulty:"hard",side:0,name:"Alex"});
  const f=await client();await f.request({type:"join",code:created.code,name:"Emma"});assert.match((await f.request({type:"addBot"},"error")).message,/Host only/);
  const lobby=await h.request({type:"addBot"});assert(lobby.seats[2].bot);assert(!["Alex","Emma"].includes(lobby.seats[2].name));
  const old=lobby.seats[2].socialId;await h.request({type:"removeBot",target:old});await h.request({type:"addBot"});
  assert.match((await h.request({type:"removeBot",target:old},"error")).message,/changed/);
  await f.request({type:"ready",ready:true});await h.request({type:"start"});await waitRevision([h,f],0);
  await move(h,112);await waitRevision([h,f],1);await move(f,113);
  const thinking=await f.next(m=>m.game?.revision===2&&m.thinking),bot=thinking.seats[2];assert(bot.connected);
  const ask=await f.request({type:"request",action:"undo"});assert.deepEqual(ask.pending.required,[0,2]);assert.deepEqual(ask.pending.accepted,[2]);
  await sleep(900);assert.equal(duel.rooms.get(created.code).game.revision,2);assert.equal(duel.rooms.get(created.code).job,null);
  await h.request({type:"respond",id:ask.pending.id,accept:true});await waitRevision([h,f],3);assert.equal(h.state().game.current,1);
  await move(f,113);await f.next(m=>m.game?.revision===5);assert.deepEqual(f.state().seats[2].avatar,bot.avatar);assert.equal(f.state().seats[2].socialId,bot.socialId);
}));

test("Gomoku3 network: resignation retains stones, skips actors and auto; remaining players can agree", {timeout:20000},()=>live(async(client,duel)=>{
  const {host,players:p,code}=await three(client);
  for(const [i,to] of [112,113,114].entries()){await move(p[i],to);await waitRevision(p,i+1);}
  await host.request({type:"roomControl",action:"idleAuto",enabled:true});const resigned=await p[1].request({type:"resign"});
  assert.deepEqual(resigned.game.resigned,[1]);assert.equal(resigned.game.board[113],1);assert.equal(resigned.game.phase,"playing");assert.equal(resigned.control.warning,null);
  assert.match((await p[1].request({type:"roomControl",action:"auto",enabled:true},"error")).message,/Resigned/);
  assert.match((await p[1].request({type:"request",action:"draw"},"error")).message,/Cannot request/);
  assert.match((await host.request({type:"request",action:"undo"},"error")).message,/most recent/);
  await waitRevision(p,4);await move(host,90);await waitRevision(p,5);assert.equal(host.state().game.current,2);
  const ask=await host.request({type:"request",action:"undo"});assert.deepEqual(ask.pending.required,[2]);
  await p[2].request({type:"respond",id:ask.pending.id,accept:true});await waitRevision(p,6);
  await p[2].request({type:"resign"});const end=await host.next(m=>m.game?.phase==="over");assert.equal(end.game.winner,0);assert.equal(duel.rooms.get(code).job,null);
}));

test("Gomoku3 network: explicit leave resigns and continues; departed seats are host-replaceable", {timeout:20000},()=>live(async(client,duel)=>{
  const {host,players:p,code}=await three(client);await move(host,112);await waitRevision(p,1);
  await p[1].request({type:"leave"},"left");const remaining=await host.next(m=>m.seats?.[1]?.departed);
  assert.deepEqual(remaining.game.resigned,[1]);assert.equal(remaining.game.current,2);
  assert.match((await p[1].request({type:"join",code,name:"Return"},"error")).message,/previous seat/);
  await move(p[2],114);await waitRevision([host,p[2]],3);
  const paused=await host.request({type:"roomControl",action:"kick",target:remaining.seats[1].socialId});
  const restored=await p[1].request({type:"join",code,name:"Returned"});assert.equal(restored.you,1);assert.notEqual(restored.seats[1].socialId,remaining.seats[1].socialId);assert(restored.game.resigned.includes(1));
  assert.match((await p[1].request({type:"roomControl",action:"auto",enabled:true},"error")).message,/Resigned/);
  assert.equal(duel.rooms.get(code).seats.filter(s=>s.token===p[1].token).length,1);assert(paused.control.paused);
}));

test("Gomoku3 network: disconnected manual-auto humans never move, vacancies cancel queued jobs", {timeout:20000},()=>live(async(client,duel)=>{
  const {host,players:p,code}=await three(client);await host.request({type:"roomControl",action:"auto",enabled:true});
  host.ws.close();await once(host.ws,"close");await p[1].next(m=>m.seats?.[0]?.connected===false);
  await p[1].request({type:"chat",text:"waiting"});await sleep(900);
  assert.equal(duel.rooms.get(code).game.moves.length,0);assert.equal(duel.rooms.get(code).job,null);
  const back=await client(host.token);await back.next(m=>m.game);await back.request({type:"roomControl",action:"auto",enabled:false});
  const created=await p[1].request({type:"create",kind:"gomoku3",difficulty:"hard",side:2,ai:true,name:"Second room"});
  const pause=await p[1].request({type:"roomControl",action:"kick",target:created.seats[0].socialId});
  await sleep(900);const room=duel.rooms.get(created.code);assert.equal(room.game.moves.length,0);assert.equal(room.job,null);assert(pause.control.paused);
  const final=await p[1].request({type:"roomControl",action:"fillBot",target:pause.control.seats[0].id});
  assert.equal(final.control.paused,false);assert.notEqual(final.seats[0].socialId,created.seats[0].socialId);
  await p[1].next(m=>m.game?.moves.length===2);assert.equal(room.game.current,2);
}));

test("Gomoku3 network: lobby rotation needs both others and keeps agreed positions", {timeout:20000},()=>live(async(client,duel)=>{
  const h=await client();let s=await h.request({type:"create",kind:"gomoku3",difficulty:"easy",side:2,name:"Host"});
  const a=await client(),b=await client();await a.request({type:"join",code:s.code,name:"A"});await b.request({type:"join",code:s.code,name:"B"});
  await h.request({type:"chat",text:"blue"});const ask=await a.request({type:"request",action:"swap"});
  await b.request({type:"respond",id:ask.pending.id,accept:true});assert.equal(duel.rooms.get(s.code).seats[2].name,"Host");
  await h.request({type:"respond",id:ask.pending.id,accept:true});s=await a.next(m=>m.you===2);
  assert.deepEqual(s.seats.map(p=>p.name),["B","Host","A"]);assert.equal(s.host,1);assert.equal(s.chat[0].playerId,1);
  assert.deepEqual(s.control.seats.map(p=>p.position),[0,1,2]);
}));

async function timedRoom(fn) {
  const oldIdle=process.env.ROOM_IDLE_MS,oldGrace=process.env.ROOM_HOST_GRACE_MS;
  process.env.ROOM_IDLE_MS="400";process.env.ROOM_HOST_GRACE_MS="400";
  try { await live(fn); } finally {
    if(oldIdle===undefined)delete process.env.ROOM_IDLE_MS;else process.env.ROOM_IDLE_MS=oldIdle;
    if(oldGrace===undefined)delete process.env.ROOM_HOST_GRACE_MS;else process.env.ROOM_HOST_GRACE_MS=oldGrace;
  }
}
test("Gomoku3 network: shared idle policy follows active humans, pauses for consent and clears timeout auto",{timeout:15000},()=>timedRoom(async(client,duel)=>{
  const {host,players:p,code}=await three(client);const room=duel.rooms.get(code);
  await sleep(500);assert.equal(room.game.revision,0);assert.equal(room.roomControl.idle.size,0);
  assert.match((await p[1].request({type:"roomControl",action:"idleAuto",enabled:true},"error")).message,/Host only/);
  const enabled=await host.request({type:"roomControl",action:"idleAuto",enabled:true});assert(enabled.control.warning);
  const deadline=enabled.control.warning.deadline;const chatted=await host.request({type:"chat",text:"chat is not an action"});
  assert.equal(chatted.control.warning.deadline,deadline);assert.equal(room.roomControl.idle.size,1);
  await host.request({type:"resign"});await p[1].next(m=>m.game?.current===1);
  const ask=await p[1].request({type:"request",action:"draw"});assert.deepEqual(ask.pending.required,[2]);
  assert.equal(room.roomControl.idle.size,0);await sleep(500);assert.equal(room.game.revision,1);
  await p[2].request({type:"respond",id:ask.pending.id,accept:false});
  await p[1].next(m=>m.control?.auto===true);
  assert.equal(room.seats[0].auto,false);assert(!room.roomControl.idle.has(room.seats[0]));
  const stopped=await host.request({type:"roomControl",action:"idleAuto",enabled:false});
  assert.equal(stopped.control.idleAuto,false);assert.equal(room.seats[1].auto,false);assert.equal(room.roomControl.idle.size,0);
  const revision=room.game.revision;await sleep(650);assert.equal(room.game.revision,revision);assert.equal(room.job,null);
}));
test("Gomoku3 network: host grace skips offline seats and late reconnect never reclaims ownership",{timeout:15000},()=>timedRoom(async(client,duel)=>{
  const {host,players:p,code}=await three(client,2);const room=duel.rooms.get(code);
  p[1].ws.close();await once(p[1].ws,"close");host.ws.close();await once(host.ws,"close");
  await p[0].next(m=>m.seats?.[2]?.connected===false);assert.equal(room.host,host.token);
  await p[0].next(m=>m.host===0);assert.equal(room.host,p[0].token);
  const back=await client(host.token);const returned=await back.next(m=>m.game);
  assert.equal(returned.host,0);assert.equal(returned.you,2);assert.equal(returned.seats[1].connected,false);
  await p[0].request({type:"leave"},"left");const elected=await back.next(m=>m.host===2&&m.game?.resigned.includes(0));
  assert.equal(elected.game.phase,"playing");assert.equal(elected.game.current,1);assert.equal(room.host,host.token);
}));

test("Gomoku3 network: a duplicate resignation cannot cancel another player's running search",{timeout:15000},()=>live(async(client,duel)=>{
  const h=await client();const s=await h.request({type:"create",kind:"gomoku3",difficulty:"hard",side:0,ai:true,name:"Spectator"});
  await h.request({type:"resign"});await h.next(m=>m.game?.revision===1&&m.thinking);
  const room=duel.rooms.get(s.code),job=room.job;assert(job);
  assert.match((await h.request({type:"resign"},"error")).message,/already resigned/);assert.equal(room.job,job);
  const moved=await h.next(m=>m.game?.revision===2);assert.equal(moved.game.moves.at(-1).side,1);assert(moved.game.resigned.includes(0));
}));
