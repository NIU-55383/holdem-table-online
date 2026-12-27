"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const E=require("./pool-engine"), A=require("./room-archive");
const shot={angle:0,power:.42,top:0,side:0};
function balls(...positions) {
  return Array.from({length:16},(_,i)=>positions[i]||null);
}
function adjudicate(g,first,potted,extra={}){
  const end=g.balls.map((p,i)=>potted.includes(i)?null:p);
  E.settle(g,{first,potted,balls:end,rails:4,after:true,...extra});
  E.validate(g);
}

test("rack geometry, fixed-step collisions, sound cues and terminal ball positions",()=>{
  const g=E.createGame(), b=g.balls;
  assert.equal(E.targets(g).length,14);
  const back=b.map((p,i)=>({p,i})).filter(({p})=>p[0]===Math.max(...b.map(v=>v[0]))).sort((a,b)=>a.p[1]-b.p[1]);
  assert.equal(back.length,5);assert.notEqual(E.group(back[0].i),E.group(back[4].i));
  assert(E.legalSpot(b,b[0],"break"));
  assert(!E.legalSpot(b,[E.head,.3],"break"));
  assert(!E.legalSpot(b,b[1],"free"));
  const data={...E.bot(g),power:1}, r=E.simulate(b,data);
  assert.equal(r.first,1);assert(r.rails>=4);
  assert(r.sounds.some(s=>s[1]==="clack"));
  assert(r.frames.length>30);
  const replay=E.move(g,0,data);
  assert.deepEqual(replay.frames,r.frames);assert.deepEqual(r.balls,g.balls);
  assert.equal(g.revision,1);E.validate(g);
  assert.equal(g.groups[0],null);
  for(const p of g.balls)if(p)assert(p.every(Number.isFinite));
});
test("speed, draw, follow and opposite side spin change physical trajectories",()=>{
  const b=balls([.7,.635],[.85,.635]);
  const [draw,center,follow]=[-1,0,1].map(top=>E.simulate(b,{...shot,top}).balls[0][0]);
  assert(draw<.7 && center>.75 && center<.9 && follow>1);
  const x=power=>E.simulate(balls([.3,.4]),{...shot,power}).balls[0][0];
  assert(x(.2)>x(.1));
  const hit=side=>E.simulate(balls([.8,.3]),{...shot,angle:-Math.PI/2,side,power:.33}).balls[0][0];
  assert(hit(-1)<.75 && hit(1)>.85);
  assert(Math.abs(hit(0)-.8)<1e-6);
});
test("six pocket capture zones and cut shots",()=>{
  for(const [x,y] of E.pockets){
    const dx=x===0?-.2:x===E.W?.2:0,dy=y?.2:-.2;
    const r=E.simulate(balls([x-dx,y-dy]),{...shot,angle:Math.atan2(dy,dx)});
    assert.deepEqual(r.potted,[0]);assert(!r.balls[0]);
  }
  const r=E.simulate(balls([.7,.635],[.93,.66]),shot);
  assert.equal(r.first,1);assert(r.frames[12][0][1]<6350 && r.frames[12][1][1]>6600);
});
test("open table, continuation and wrong contact with ball in hand",()=>{
  const g=E.createGame();
  adjudicate(g,1,[3]);assert.deepEqual(g.groups,[null,null]);
  adjudicate(g,10,[11,1]);assert.deepEqual(g.groups,["stripe","solid"]);assert.equal(g.current,0);
  adjudicate(g,9,[]);assert.equal(g.current,1);
  adjudicate(g,8,[4]);assert.equal(g.current,0);assert.equal(g.hand,"free");
  adjudicate(g,10,[],{after:false});assert.equal(g.hand,"free");
  adjudicate(g,null,[]);assert.match(g.reason,/No contact/);
  adjudicate(g,9,[0]);assert.match(g.reason,/Scratch/);assert(g.balls[0]);
});
test("short break, head string and re-spot on occupied foot spot",()=>{
  const g=E.createGame();
  adjudicate(g,1,[],{rails:3});assert.equal(g.hand,"kitchen");
  adjudicate(g,2,[],{kitchen:true});assert.equal(g.hand,"free");
  const h=E.createGame();
  h.balls[0]=h.balls[8];
  adjudicate(h,1,[8]);assert.equal(h.phase,"playing");assert(h.balls[8]);assert.equal(h.current,0);
  const k=E.createGame();adjudicate(k,1,[8,0]);assert(k.balls[8]);assert.equal(k.hand,"kitchen");
});
test("8 must be on a separate shot, scratch loses, legal pot wins",()=>{
  for(const mode of ["early","same","scratch","clean"]){
    const g=E.createGame();adjudicate(g,1,[13]);
    if(mode!=="early")adjudicate(g,1,[1,2,3,4,5,6]);
    if(["scratch","clean"].includes(mode)){adjudicate(g,7,[7]);assert.deepEqual(E.targets(g),[8]);}
    adjudicate(g,mode==="same"?7:8,mode==="same"?[7,8]:mode==="scratch"?[8,0]:[8]);
    assert.equal(g.phase,"over");assert.equal(g.winner,mode==="clean"?0:1);
  }
});
test("illegal or stale shots cannot change the rack; archives exclude players and reject invalid positions",()=>{
  const g=E.createGame(), a=E.bot(g);
  for(const patch of [{power:2},{side:.9,top:.8},{angle:NaN},{revision:3},{cue:[-1,2]}])
    assert.throws(()=>E.move(g,0,{...a,...patch}));
  assert.throws(()=>E.move(g,1,a));assert.deepEqual(g,E.createGame());
  const save=A.encode("pool",{game:g,seats:[{name:"First"},{name:"Second"}]});
  assert(!JSON.stringify(save).includes("First"));
  assert.deepEqual(A.decode(save,["pool"]).room.game,g);
  assert.throws(()=>A.decode(save,["gomoku"]));
  save.progress.balls[1]=g.balls[8];assert.throws(()=>A.decode(save,["pool"]));
});
