"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const E=require("./pool-engine"), A=require("./room-archive");
const cuePose=require("./pool-view");
const shot={angle:0,power:.42,top:0,side:0};
function balls(...positions) {
  return Array.from({length:16},(_,i)=>positions[i]||null);
}
function adjudicate(g,first,potted,extra={}){
  const end=g.balls.map((p,i)=>potted.includes(i)?null:p);
  E.settle(g,{first,potted,balls:end,rails:4,after:true,...extra});
  E.validate(g);
}

test("the cue clears the cloth, rear ball and cushion from pull to follow-through on both tables",()=>{
  for(const table of [E,E.forGame("snooker")]){
    const {R}=table,tip=table.snooker?.0047:.006;
    for(const [x,back] of [[R,null],[.11,null],[.64,.64-2*R],[1.4,.6]]){
      const layout=[[x,.5],back?[back,.5]:null];
      for(const [side,top] of [[0,0],[0,-1],[0,1],[.8,-.6]]){
        let tilt;
        for(const offset of [.21,.07,0,-.12,.32]){
          const positions=offset<0?[[x+.2,.5],layout[1]]:layout;
          const pose=cuePose(table,{layout,positions,origin:layout[0],side,top,angle:0,cueOffset:offset});
          tilt??=pose.sin;assert.equal(pose.sin,tilt);
          assert(pose.y-tip*pose.cos>=0);
          for(let d=0;d<1.43;d+=.002){
            const u=pose.x-d*pose.cos, height=pose.y+d*pose.sin;
            const radius=d>=.85?.016:tip+(.011-tip)*Math.max(0,d-.024)/.826;
            if(u-radius*pose.sin<=0)assert(height-radius*pose.cos>.04);
            for(const p of positions)if(p){
              const axial=(u-p[0])*pose.cos+(R-height)*pose.sin;
              const across=Math.hypot((p[0]-u)*pose.sin+(R-height)*pose.cos,pose.z-p[1]);
              const distance=Math.hypot(axial,Math.max(0,across-radius));
              assert(distance>=R-1e-8,"shaft intersects a ball");
              if(!d&&!offset&&p===positions[0])assert(Math.abs(distance-R)<1e-8);
            }
          }
        }
      }
    }
    const layout=[[.6,.5]];
    const rebound=cuePose(table,{positions:[[.54,.5]],layout,origin:layout[0],angle:0,side:0,top:0,cueOffset:0});
    const dx=.54-rebound.x,dy=rebound.y-R;
    const axial=dx*rebound.cos+dy*rebound.sin;
    const gap=Math.abs(dy*rebound.cos-dx*rebound.sin);
    assert(axial>0&&Math.abs(Math.hypot(axial,Math.max(0,gap-tip))-R)<1e-8);
  }
});

test("snooker archives keep per-rack scores and reject invalid history while accepting legacy saves",()=>{
  const table=E.forGame("snooker"), game=table.createGame(3);
  const seats=[0,1,2].map(position=>({position}));
  const players=seats.map(p=>({id:require("./game-social").publicId(p),bot:p.position===2}));
  const results=[{players,winner:2,scores:[30,12,62]}];
  const save=A.encode("pool",{seats,variant:"snooker",game,results});
  assert.deepEqual(A.decode(save,["pool"]).room.savedResults[0].scores,[30,12,62]);
  const invalid=structuredClone(save);
  invalid.results[0].players[1].seat=0;
  assert.throws(()=>A.decode(invalid,["pool"]));
  save.results[0].scores[0]=-1;
  assert.throws(()=>A.decode(save,["pool"]));
  delete save.results;
  assert.equal(A.decode(save,["pool"]).room.savedResults,undefined);
});

test("57.15 mm ball, 84/86 mm jaw clearance, centre pot and glancing jaw rejection",()=>{
  const [left,right,,,end]=E.cushions;
  assert.equal(E.R*2000,57.15);
  assert(Math.abs(Math.hypot(left[0]-end[0],left[1]-end[1])-2*E.jaw-.084)<1e-9);
  assert(Math.abs(right[0]-left[2]-2*E.jaw-.086)<1e-9);
  const aim=offset=>E.simulate(balls([E.W/2+offset,.22]),{...shot,angle:-Math.PI/2,power:.26});
  assert.deepEqual(aim(0).potted,[0]);
  const glance=aim(.04);
  assert(glance.balls[0] && glance.balls[0][1]>=E.R-.0001); // solver contact tolerance
  assert.deepEqual(glance.potted,[]);
  assert(glance.sounds.some(([,kind])=>kind==="rail"));
});
const S=E.forGame("snooker");
test("preview follows the physical shot for reverse side spin, draw, follow and insufficient power",()=>{
  for(const table of [E,S]){
    const cue=[.5,.6],positions=[cue,[.76,.6]];
    const bank=side=>table.predict([cue],{...shot,angle:-Math.PI/2,power:.72,side});
    assert(bank(-1).cue[10][0]<cue[0]&&bank(1).cue[10][0]>cue[0]);
    for(const top of [-1,1]){
      const a={...shot,power:.72,top},p=table.predict(positions,a);
      assert.equal(p.target,1);
      assert((p.cue[20][0]-(.76-2*table.R))*top>0);
      const replay=table.simulate(positions,a);
      const i=p.cue.findIndex((_,i)=>(p.tick+4*i)%6===0);
      const n=(p.tick+4*i)/6;
      if(i>=0)assert(Math.abs(p.cue[i][0]-replay.frames[n][0][0]/10000)<.0001);
    }
    const weak=table.predict(positions,{...shot,power:.01});
    assert(weak.stop[0]<.76-2*table.R&&!weak.cue.length);
    assert.deepEqual(positions,[[.5,.6],[.76,.6]]);
  }
});
test("3D guides distinguish pocket, rounded jaw, straight rail and an earlier ball on both tables",()=>{
  for(const table of [E,S]){
    const x=table.W/2,y=.4;
    const aim=(offset,range=1,positions=[])=>table.trace(positions,x+offset,y,0,-1,range);
    assert.equal(aim(0).kind,"pocket");
    assert.equal(aim(.04).kind,"jaw");
    assert(aim(.04).nx<0&&aim(.04).ny>0);
    assert.equal(aim(.14).kind,"rail");
    assert(Math.abs(aim(.14).y-table.R)<1e-6);
    assert.equal(aim(.14,.32).kind,null);
    assert.equal(aim(0,1,[[x,y],[x,.2]]).kind,"ball");
    assert.equal(aim(0,1,[[x,y],[x,.2]]).index,1);
  }
});
test("a ball click does not suppress an immediate cushion thud, even within 10 ticks",()=>{
  const r=E.simulate(balls([.7,.6],[.7,.05]),{...shot,angle:-Math.PI/2,power:.62});
  const [,ball,rail]=r.sounds;
  assert.equal(ball[1],"clack");assert.equal(rail[1],"rail");
  assert(rail[0]>ball[0]&&rail[0]-ball[0]<10);
  assert(ball[2]>0&&ball[2]<=1&&rail[2]>0&&rail[2]<=1);
});
function stroke(g,first,pots=[],nominate){
  S.settle(g,{first,potted:pots,balls:g.balls.map((p,i)=>pots.includes(i)?null:p)},{nominate});
  S.validate(g);
}
test("both games vary legal breaks and first contact at every level",()=>{
  let seed=22;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
  for(const table of [E,S])for(const level of table.levels){
    const g=table.createGame(),shots=Array.from({length:8},()=>table.bot(g,level,random));
    for(const key of ["cue","angle","power"])assert.equal(new Set(shots.map(a=>String(a[key]))).size,8);
    for(const a of shots){
      assert(table.legalSpot(g.balls,a.cue,g.hand));
      const hit=table.trace(g.balls,...a.cue,Math.cos(a.angle),Math.sin(a.angle),table.W);
      assert.equal(hit.kind,"ball");
      assert(table.targets(g).includes(hit.index));
    }
    const playing=structuredClone(g);
    table.move(playing,0,shots[0]);table.validate(playing);
    assert.deepEqual(g,table.createGame());
  }
});
test("lower levels have progressively more aim error, hard Heyball places a free ball for a pot",()=>{
  for(const table of [E,S]){
    const g=table.createGame();g.revision=1;g.hand="";
    g.balls.fill(null,1,16);g.balls[0]=[table.W/2,.55];g.balls[1]=[table.W/2,.22];
    if(!table.snooker)g.balls[8]=[2,.7];
    const errors=table.levels.map(level=>Math.abs(table.bot(g,level,()=>.8).angle+Math.PI/2));
    assert(errors[0]>errors[1]&&errors[1]>errors[2]);
  }
  const g=E.createGame();g.revision=1;g.hand="free";
  g.balls=balls([.2,.3],[E.W/2,.25]);g.balls[8]=[2,.7];
  const a=E.bot(g,"hard",()=>.5);
  assert.notDeepEqual(a.cue,g.balls[0]);
  E.move(g,0,a);assert.equal(g.balls[1],null);assert.equal(g.current,0);
});
test("AI scores a red, nominates a colour and can use a free ball",()=>{
  const g=S.createGame();g.revision=1;g.hand="";
  g.balls.fill(null,1,16);
  g.balls[0]=[S.W/2,.55];g.balls[1]=[S.W/2,.22];
  const turn=S.bot(g);
  assert.equal(turn.nominate,undefined);
  S.move(g,0,turn);
  assert.equal(g.run,1);assert.equal(g.current,0);
  const colour=S.bot(g);
  assert(S.colours.includes(colour.nominate));
  S.move(g,0,colour);S.validate(g);
  const f=S.createGame();f.revision=1;f.hand="";f.free=true;
  f.balls[0]=[S.W/2,.55];f.balls[19]=[S.W/2,.22];
  f.balls.fill(null,1,15);f.balls[15]=[2.5,.55];f.balls[16]=[2.1,.55];
  const free=S.bot(f);assert.equal(free.nominate,19);
  S.move(f,0,free);assert.equal(f.run,1);assert(f.history.at(-1).freeBall);
});
test("snooker dimensions, D placement and a 147 clearance with all 15 black respots",()=>{
  const g=S.createGame();
  assert.equal(g.balls.length,22);
  assert.deepEqual([S.W,S.H,2*S.R,S.head,S.D],[3.569,1.778,.0525,.737,.292]);
  assert(!S.legalSpot(g.balls,[.8,.9]));assert(S.legalSpot(g.balls,g.balls[0]));
  for(let i=1;i<=15;i++){
    stroke(g,i,[i]);assert.equal(g.on,0);
    assert.throws(()=>S.check(g,{}));
    stroke(g,21,[21],21);assert.deepEqual(g.balls[21],S.spots[5]);
  }
  for(let i=16;i<=21;i++){assert.equal(g.on,i-14);stroke(g,i,[i]);}
  assert.deepEqual(g.scores,[147,0]);assert.equal(g.winner,0);assert.equal(g.run,147);
});
test("three players: multi-red, wrong first ball, offence points and return to offender",()=>{
  const g=S.createGame(3);
  stroke(g,1,[1,2]);assert.equal(g.scores[0],2);
  stroke(g,21,[0,21],16);
  assert.deepEqual(g.scores,[2,7,7]);assert.equal(g.run,0);assert.equal(g.hand,"d");
  assert.deepEqual(g.history[1].delta,[0,7,7]);assert.equal(g.current,1);
  assert.throws(()=>S.playAgain(g,2,g.revision));S.playAgain(g,1,g.revision);
  assert.equal(g.current,0);assert.throws(()=>S.playAgain(g,0,g.revision));
  stroke(g,null);assert.deepEqual(g.scores,[2,11,11]);
  S.resign(g,1);assert.equal(g.current,2);stroke(g,null);assert.deepEqual(g.scores,[6,11,11]);
  S.resign(g,0);assert.equal(g.winner,2);
});
test("snooker free ball counts as red; colour respots on highest available spot",()=>{
  const g=S.createGame();
  g.balls[0]=[1,S.H/2];stroke(g,null);assert.equal(g.free,true);
  assert.deepEqual(g.scores,[0,4]);
  stroke(g,19,[19],19);
  assert.deepEqual(g.history.at(-1).delta,[0,1]);assert.deepEqual(g.scores,[0,5]);assert.equal(g.on,0);
  assert.deepEqual(g.balls[19],S.spots[3]);
  g.balls[0]=g.balls[21];g.balls[20]=[1.1,.5];
  stroke(g,21,[21],21);assert.deepEqual(g.balls[21],S.spots[4]);
});
test("last black tie, two- and three-person ranking and snooker save validation",()=>{
  for(const count of [2,3]){
    const g=S.createGame(count);g.on=7;g.scores[1]=7;
    g.balls.fill(null,1,21);stroke(g,21,[21]);
    assert(g.tie);assert.equal(g.hand,"d");assert(g.current<2);
    const seats=g.scores.map((_,i)=>({name:"Seat "+i,position:i}));
    const save=A.encode("pool",{game:g,variant:"snooker",seats,guide:"short",perspective:"first"});
    const restored=A.decode(save,["pool"]).room;
    assert.deepEqual(restored.game,g);assert.equal(restored.variant,"snooker");
    assert.throws(()=>A.decode({...save,config:{...save.config,variant:"heyball"}},["pool"]));
    const loser=g.current;stroke(g,null);assert.equal(g.winner,1-loser);assert.equal(g.scores[g.winner],14);
  }
});
test("rack geometry, fixed-step collisions, sound cues and terminal ball positions",()=>{
  const g=E.createGame(), b=g.balls;
  assert.equal(E.targets(g).length,14);
  const back=b.map((p,i)=>({p,i})).filter(({p})=>p[0]===Math.max(...b.map(v=>v[0]))).sort((a,b)=>a.p[1]-b.p[1]);
  assert.equal(back.length,5);assert.notEqual(E.group(back[0].i),E.group(back[4].i));
  assert(E.legalSpot(b,b[0],"break"));
  assert(!E.legalSpot(b,[E.head,.3],"break"));
  assert(!E.legalSpot(b,b[1],"free"));
  const data={...shot,revision:0,cue:b[0],power:1}, r=E.simulate(b,data);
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
test("both tables record a complete physical drop at each pocket even on the last moving ball",()=>{
  for(const table of [E,S])for(const [x,y] of table.pockets){
    const dx=x===0?-.2:x===table.W?.2:0,dy=y?.2:-.2;
    const balls=[[x-dx,y-dy]], a={...shot,angle:Math.atan2(dy,dx),power:.3};
    const r=table.simulate(balls,a),frames=r.frames.map(f=>f[0]);
    const drop=frames.filter(f=>f?.length===4);
    assert(drop.length>=10);
    assert.equal(drop[0][3],0);assert.equal(drop.at(-1)[3],10000);
    assert(drop.every((p,i)=>!i||p[3]>=drop[i-1][3]));
    assert.equal(frames.at(-1),null);
    assert.equal(r.duration,(r.frames.length-1)*20);
    assert(r.sounds.some(([tick,k])=>k==="pocket"&&tick*1000/300<r.duration));
    assert.deepEqual(r.balls,table.simulate(balls,a,false).balls);
  }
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
