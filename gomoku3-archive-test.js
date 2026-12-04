"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{once}=require("node:events"),http=require("node:http"),{spawn}=require("node:child_process"),{WebSocket}=require("ws");
const {encode,decode}=require("./room-archive"),E=require("./duel-engine");
const clone=structuredClone,sleep=ms=>new Promise(r=>setTimeout(r,ms));
function room(){return{difficulty:"easy",seats:[0,1,2].map(i=>({position:i,token:"private-"+i,socialId:"public-"+i,name:"Old person "+i,avatar:{kind:"emoji",value:"🎯"},bot:i>0,auto:true})),game:E.createGame("gomoku3")};}
function save(r){return encode("gomoku3",r);}
function load(a){return decode(a,["gomoku3"]).room;}
function roundTrip(r){const a=save(r),restored=load(clone(a));assert.deepEqual(E.snapshot(restored.game),E.snapshot(r.game));assert.equal(restored.host,"");assert(restored.archiveRestoring);assert(restored.seats.every(s=>s.vacant&&!s.auto&&!s.bot&&!s.ws&&!s.avatar));assert.deepEqual(save(restored).progress,a.progress);return a;}

test("Gomoku3 archives: replay legal history through active, resigned, undone and final states without identities",()=>{
 const r=room();roundTrip(r);for(const to of [112,113,114,97]){E.move(r.game,r.game.current,{to});roundTrip(r);}
 E.resign(r.game,2);roundTrip(r);E.move(r.game,r.game.current,{to:99});roundTrip(r);E.undo(r.game,1);roundTrip(r);
 E.resign(r.game,1);const a=roundTrip(r);assert.equal(r.game.winner,0);
 assert(!/private-|public-|Old person|avatar|auto|token|socialId/.test(JSON.stringify(a)));
 const withoutResigned=clone(a);delete withoutResigned.progress.resigned;assert.deepEqual(load(withoutResigned).game.resigned,[2,1]);
});
test("Gomoku3 archives: five-in-a-row and unanimous draw validate against reconstructed history",()=>{
 const r=room();for(let i=0;i<4;i++)for(const to of [i,30+i*2,60+i*2])E.move(r.game,r.game.current,{to});
 E.move(r.game,0,{to:4});roundTrip(r);assert.equal(r.game.winner,0);
 const d=room();E.move(d.game,0,{to:112});d.game.phase="over";d.game.winner=-1;d.game.reason="一致同意和棋 / Draw by unanimous agreement";d.game.revision++;roundTrip(d);
});
test("Gomoku3 archives: malformed seats, forged winners, post-finish moves and illegal resignation are rejected",()=>{
 const r=room();for(const to of [112,113,114])E.move(r.game,r.game.current,{to});const a=save(r);
 const invalid=edit=>{const b=clone(a);edit(b);assert.throws(()=>load(b));};
 for(const positions of [[0,1],[0,1,2,3],[0,0,2],[0,1,3],[1,0,2]])invalid(b=>b.positions=positions);
 invalid(b=>b.progress.moves[0].side=2);invalid(b=>b.progress.moves[1].to=112);invalid(b=>b.progress.moves[0].to=225);
 invalid(b=>b.progress.moves[0].side=3);invalid(b=>b.progress.moves[0].from=3);invalid(b=>b.progress.moves[0].type="move");
 invalid(b=>b.progress.resigned=[1]);invalid(b=>b.progress.phase="over");invalid(b=>b.progress.winner=0);
 invalid(b=>{b.progress.phase="over";b.progress.winner=2;b.progress.reason="Five in a row";});
 invalid(b=>b.progress.board=Array(225).fill(2));invalid(b=>b.progress.revision=1);
 invalid(b=>b.config.difficulty="expert");
 const terminal=room();E.resign(terminal.game,1);E.resign(terminal.game,2);const t=save(terminal);
 assert.throws(()=>load({...t,progress:{...t.progress,moves:[...t.progress.moves,{to:0,side:0}]}}));
 const duplicate=clone(a);duplicate.progress.moves.push({type:"resign",side:1},{type:"resign",side:1});assert.throws(()=>load(duplicate));
 const resurrection=clone(t);resurrection.progress.phase="playing";resurrection.progress.winner=-1;resurrection.progress.reason="";assert.throws(()=>load(resurrection));
});
test("Gomoku3 archives: no identity keys or unexpected history fields survive untrusted imports",()=>{
 const a=save(room());for(const key of ["token","clientId","socialId","ws","socket","__proto__","constructor","prototype"]){
   const payload=JSON.parse(JSON.stringify(a).replace('"progress":{','"progress":{"'+key+'":"secret",'));assert.throws(()=>load(payload));
 }
 assert.throws(()=>decode(a,["gomoku"]));assert.throws(()=>load({...a,version:2}));
 const r=room();E.move(r.game,0,{to:112});const text=save(r);text.progress.moves[0].text="Injected name";assert.equal(load(text).game.moves[0].text,r.game.moves[0].text);
});

async function app(){
 const probe=http.createServer();probe.listen(0,"127.0.0.1");await once(probe,"listening");const port=probe.address().port;await new Promise(r=>probe.close(r));
 const processChild=spawn(process.execPath,[require.resolve("./server")],{windowsHide:true,env:{...process.env,PORT:String(port),LOCAL_ONLY:"1",AUTO_OPEN:"0"},stdio:["ignore","pipe","pipe"]});
 let errors="";processChild.stderr.on("data",c=>errors+=c);await once(processChild.stdout,"data");const sockets=[];
 async function client(){const ws=new WebSocket("ws://127.0.0.1:"+port+"/duel-ws"),messages=[];sockets.push(ws);ws.on("message",raw=>messages.push(JSON.parse(raw)));await once(ws,"open");
  const send=data=>ws.send(JSON.stringify(data));
  async function next(pred,after=0){for(let i=0;i<500;i++){const m=messages.slice(after).find(pred);if(m)return m;await sleep(10);}throw Error("Missing response "+JSON.stringify(messages.slice(-2)));}
  async function request(data,type="state"){const after=messages.length;send(data);const m=await next(m=>m.type===type||m.type==="error",after);if(type!=="error"&&m.type==="error")throw Error(m.message);return m;}
  send({type:"hello"});await next(m=>m.type==="welcome");return{ws,send,next,request,messages};
 }
 return{client,async close(){sockets.forEach(s=>s.terminate());processChild.kill();await once(processChild,"exit");assert.equal(errors,"");}};
}
test("Gomoku3 archives: restart preserves resignation and requires three fresh claims plus explicit host resume",{timeout:30000},async()=>{
 let archive;const first=await app();
 try{
   const clients=await Promise.all([first.client(),first.client(),first.client()]);const [h,a,b]=clients;
   const created=await h.request({type:"create",kind:"gomoku3",difficulty:"easy",side:0,name:"Old host"});
   for(const [i,c]of[a,b].entries()){await c.request({type:"join",code:created.code,name:"Old "+i});await c.request({type:"ready",ready:true});}
   await h.request({type:"start"});await h.request({type:"move",revision:0,to:112});await b.request({type:"resign"});
   const before=h.messages.filter(m=>m.type==="state").at(-1),exported=await h.request({type:"archiveExport"},"archiveExported");archive=exported.archive;
   assert.equal(h.messages.filter(m=>m.type==="state").at(-1),before);
   assert.deepEqual(archive.progress.resigned,[2]);assert.equal(archive.positions.length,3);
 }finally{await first.close();}
 const second=await app();
 try{
   const [a,b,c]=await Promise.all([second.client(),second.client(),second.client()]);
   const preview=await a.request({type:"archiveImport",archive,name:"New owner"},"archiveLobby");
   assert.equal(preview.seats.length,3);assert(!preview.game?.board);assert(!preview.progress);
   await b.request({type:"join",code:preview.code,name:"New second"},"archiveLobby");
   await c.request({type:"join",code:preview.code,name:"New third"},"archiveLobby");
   const seated=await a.request({type:"archiveClaim",seat:2});assert.equal(seated.host,2);assert.equal(seated.you,2);assert(seated.control.paused);assert.deepEqual(seated.game.resigned,[2]);
   assert.match((await a.request({type:"archiveContinue"},"error")).message,/Fill all/);
   await b.request({type:"archiveClaim",seat:0});const full=await c.request({type:"archiveClaim",seat:1});
   assert(full.control.paused);assert.deepEqual(full.game.resigned,[2]);assert.equal(full.game.board[112],0);
   assert.match((await c.request({type:"archiveContinue"},"error")).message,/host only/i);
   assert.match((await c.request({type:"move",revision:2,to:113},"error")).message,/paused/);
   await a.request({type:"archiveContinue"});const move=await c.request({type:"move",revision:2,to:113});
   assert.equal(move.game.board[113],1);assert.equal(move.game.current,0);assert.deepEqual(move.game.resigned,[2]);
   assert.match((await a.request({type:"roomControl",action:"auto",enabled:true},"error")).message,/Resigned/);
 }finally{await second.close();}
});
