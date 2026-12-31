"use strict";
(function (root, factory) {
  const node=typeof module==="object" && module.exports;
  const P=node?require("./vendor/planck.min.js"):root.planck;
  const heyball=factory(P), snooker=factory(P,node?require("./pool-snooker"):root.createSnooker);
  heyball.forGame=variant=>variant==="snooker"?snooker:heyball;
  if(node)module.exports=heyball;else root.Pool=heyball;
})(globalThis, function (P,createSnooker) {
  // Metres, seconds. The world uses decimetres to keep small contacts above solver slop.
  const snooker=!!createSnooker, scale=10, dt=1/300;
  const W=snooker?3.569:2.54, H=snooker?1.778:1.27, R=snooker?.02625:.028575;
  const head=snooker?.737:W/4, mass=snooker?.142:.17;
  // Clear width is measured between the curved jaws, not their centres.
  const corner=snooker?.086:.084, middle=snooker?.09:.086, jaw=snooker?.036:.032;
  const end=(corner+2*jaw)/Math.SQRT2-jaw, sideGap=middle/2+jaw;
  const pockets = [0,H].flatMap(y => [[0,y], [W/2,y], [W,y]]);
  const wells=pockets.map(([u,v])=>{
    const mid=u===W/2, dx=mid?0:u?1:-1, dy=v?1:-1;
    return {x:u+dx*.011,y:v+dy*(mid?.029:.011),r:(mid?middle:corner)/2,dx,dy};
  });
  const cushions = [0,H].flatMap(y => [[end,y,W/2-sideGap,y],[W/2+sideGap,y,W-end,y]])
    .concat([0,W].map(x => [x,end,x,H-end])).map(([x,y,u,w])=>{
      const dx=x===u?(x?jaw:-jaw):0,dy=y===w?(y?jaw:-jaw):0;
      return [x+dx,y+dy,u+dx,w+dy];
    });
  const wellAt=(x,y)=>wells.find(p=>(x-p.x)**2+(y-p.y)**2<=p.r**2);
  const falling=(x,y)=>!!wellAt(x,y);
  const guides=["off","short","medium","full"];
  // Sweep a ball centre against the same rounded cushions and capture circles
  // as the solver. A normal points from the obstacle back towards the ball.
  function trace(balls,cx,cy,x,y,limit,skip=0){
    let t=limit,kind=null,nx=0,ny=0,index;
    function circle(u,v,r,type,id){
      const dx=u-cx,dy=v-cy,d=dx*x+dy*y,f=r*r-(dx*y-dy*x)**2;
      if(d<=0||f<0)return;
      const reach=Math.max(0,d-Math.sqrt(f));
      if(reach>t)return;
      t=reach;kind=type;index=id;nx=(t*x-dx)/r;ny=(t*y-dy)/r;
    }
    for(const [sx,sy,u,v] of cushions){
      circle(sx,sy,jaw+R,"jaw");circle(u,v,jaw+R,"jaw");
      const vertical=sx===u,dir=vertical?x:y;
      const normal=(vertical?sx:sy)<0?1:-1;
      if(dir*normal>=0)continue;
      const reach=((vertical?sx-cx:sy-cy)+normal*(jaw+R))/dir;
      const cross=vertical?cy+reach*y:cx+reach*x;
      if(reach>=-.0001&&reach<=t&&cross>=(vertical?sy:sx)&&cross<=(vertical?v:u)){
        t=Math.max(0,reach);kind="rail";nx=vertical?normal:0;ny=vertical?0:normal;
      }
    }
    for(const p of wells)circle(p.x,p.y,p.r,"pocket");
    balls.forEach((p,i)=>{if(p&&i&&i!==skip)circle(p[0],p[1],2*R,"ball",i);});
    return {x:cx+x*t,y:cy+y*t,kind,nx,ny,index};
  }
  const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const group = n => n === 8 || !n ? null : n < 8 ? "solid" : "stripe";
  const other = g => g === "solid" ? "stripe" : "solid";
  const ensure = (ok, message="无效击球 / Invalid shot") => { if (!ok) throw Error(message); };
  const rules=createSnooker?.({W,H,R,head,ensure,dist,falling});
  function createGame(count=2) {
    if(snooker)return rules.createGame(count);
    const balls = [[head-.02,H/2]], order = [1,10,3,4,8,12,13,6,15,7,9,2,11,14,5];
    for (let i=0;i<5;i++) for (let j=0;j<=i;j++)
      balls[order.shift()] = [3*head + i*Math.sqrt(3)*(R+.00012), H/2+(2*j-i)*(R+.00012)];
    return {type:"pool", phase:"playing", current:0, balls, groups:[null,null], hand:"break", revision:0, winner:-1, reason:""};
  }
  function legalSpot(balls,p,hand) {
    if(snooker)return rules.legalSpot(balls,p);
    return Array.isArray(p) && p.length===2 && p.every(Number.isFinite)
      && p[0]>=R && p[0]<=W-R && p[1]>=R && p[1]<=H-R && (hand==="free" || p[0]<head)
      && !falling(...p) && balls.every((q,i)=>!i || !q || dist(q,p)>2*R+.0001);
  }
  function spot(balls, hand, origin) {
    for (let j=0;j<22;j++) for (const k of (j?[j,-j]:[0])) for (let i=0;i<45;i++)
      for (const dir of [1,-1]) {
        const p=[origin+dir*i*(2*R+.001),H/2+k*(2*R+.001)];
        if (legalSpot(balls,p,hand) && (!balls[0] || dist(p,balls[0])>2*R+.0001)) return p;
      }
    throw Error("无法置球 / No legal spot");
  }
  function targets(g) {
    if(snooker)return rules.targets(g);
    const mine=g.groups[g.current];
    const list=g.balls.flatMap((p,i)=>p && group(i) && (!mine || mine===group(i)) ? [i] : []);
    return list.length ? list : [8];
  }
  // The lip arrests the horizontal roll before gravity carries the ball down the throat.
  // Keep these visual samples out of the contact solver once the pot is decided.
  function descending(ball,tick){
    const t=(tick-ball.tick)*dt;
    if(t>=.24)return null;
    const {x,y,vx,vy,well,spin,omega}=ball;
    const inward=Math.max(0,((well.x-x)*vx+(well.y-y)*vy)/well.r);
    const speed=Math.hypot(vx,vy);
    const rollTime=Math.max(.042,Math.min(.091,well.r/(inward+.28)));
    const travel=Math.min(1,t/rollTime), settle=1-(1-travel)**2;
    const slip=travel*(1-travel)**2*rollTime*Math.min(1,1.8/(speed||1));
    const fall=Math.min(1,4.905*Math.max(0,t-rollTime*.66)**2/.133);
    const rebound=Math.sin(11*travel)*Math.min(.14,speed*.052)*(1-travel);
    const radial=1-settle+rebound;
    const px=well.x+(x-well.x)*radial+vx*slip;
    const py=well.y+(y-well.y)*radial+vy*slip;
    return [Math.round(px*10000),Math.round(py*10000),Math.round((spin+omega*t*(1-.9*t))*100),Math.round(fall*10000)];
  }
  function simulate(balls, a, record=true, preview=null) {
    const world = new P.World({gravity:P.Vec2(0,0),allowSleep:false});
    const v=(x,y)=>P.Vec2(x*scale,y*scale);
    const rail=world.createBody({userData:-1});
    for (const [x,y,u,w] of cushions) {
      const mat={friction:.18,restitution:.82};
      const band=P.Box((x===u?jaw:(u-x)/2)*scale,(y===w?jaw:(w-y)/2)*scale,v((x+u)/2,(y+w)/2),0);
      band.m_radius=0; // Keep polygon skin tangent to both rounded ends.
      rail.createFixture(band,mat);
      for (const [cx,cy] of [[x,y],[u,w]]) rail.createFixture(P.Circle(v(cx,cy),jaw*scale),mat);
    }
    const bodies=balls.map((p,i)=>{
      if (!p) return null;
      const b=world.createDynamicBody({position:v(...p),userData:i,bullet:true});
      b.createFixture(P.Circle(R*scale),{density:mass/(Math.PI*(R*scale)**2),restitution:.95,friction:.04});
      b.setMassData({mass,center:P.Vec2(),I:.4*mass*(R*scale)**2});
      b.rollX=b.rollY=0;
      return b;
    });
    const speed=(.15+7.1*a.power**1.45)/Math.sqrt(1+.45*(a.side*a.side+a.top*a.top));
    const vx=Math.cos(a.angle)*speed,vy=Math.sin(a.angle)*speed;
    bodies[0].setLinearVelocity(v(vx,vy));
    bodies[0].setAngularVelocity(-1.23*a.side*speed/R);
    bodies[0].rollX=vx*a.top*1.23; bodies[0].rollY=vy*a.top*1.23;
    const rails=new Set(), potted=[], frames=[], sounds=[[0,"cue"]], drops=[];
    let first=null, after=false, crossed=false, kitchen=false, tick=0;
    const lastHit={};
    function sound(kind,impulse) {
      if(!record||impulse<=.12)return;
      // Collapse chatter at a single contact, not a ball hitting a rail just after another ball.
      const last=lastHit[kind],strength=Math.min(1,Math.sqrt(impulse/4));
      if(last&&tick-last[0]<10)last[2]=Math.max(last[2],strength);
      else sounds.push(lastHit[kind]=[tick,kind,strength]);
    }
    world.on("pre-solve",c=>{
      const x=c.getFixtureA().getBody().getUserData(), y=c.getFixtureB().getBody().getUserData();
      const railHit=x<0||y<0;
      const normal=c.getWorldManifold(null).normal;
      const a=c.getFixtureA().getBody().getLinearVelocity(),b=c.getFixtureB().getBody().getLinearVelocity();
      const impact=Math.abs((a.x-b.x)*normal.x+(a.y-b.y)*normal.y)/scale;
      c.setRestitution(railHit ? .838-Math.min(.128,.024*impact) : .96-Math.min(.045,.006*impact));
      c.setFriction(x<0 || y<0 ? .18 : .046);
    });
    world.on("post-solve",(c,impulse)=>{
      if (impulse.normalImpulses[0]<.00001) return;
      const x=c.getFixtureA().getBody().getUserData(), y=c.getFixtureB().getBody().getUserData();
      if(preview&&!preview.tick&&(x===0||y===0)){
        preview.tick=tick;preview.target=x||y;
      }
      if (x<0 || y<0) {
        if (first!==null) after=true;
        if (Math.max(x,y)>0) rails.add(Math.max(x,y));
        sound("rail",impulse.normalImpulses[0]);
      } else {
        if (first===null && (!x || !y)) {
          first=x||y; kitchen=!crossed && balls[first][0]<head;
        }
        sound("clack",impulse.normalImpulses[0]);
      }
    });
    const frame=()=>frames.push(bodies.map((b,i)=>b
      ? [Math.round(b.getPosition().x*1000),Math.round(b.getPosition().y*1000),Math.round(b.getAngle()*100)]
      : drops[i]?descending(drops[i],tick):null));
    if(record)frame();
    for (tick=1;tick<=6000;tick++) {
      world.step(dt,12,5);
      let moving=false;
      for (let i=0;i<bodies.length;i++) {
        const b=bodies[i]; if(!b) continue;
        const x=b.getPosition().x/scale,y=b.getPosition().y/scale;
        if (!i && x>=head) crossed=true;
        const well=wellAt(x,y);
        if (well) {
          if(record){
            const v=b.getLinearVelocity();
            drops[i]={x,y,well,tick,vx:v.x/scale,vy:v.y/scale,spin:b.getAngle(),omega:b.getAngularVelocity()};
            sounds.push([tick+28,"pocket"]);
          }
          potted.push(i);world.destroyBody(b);bodies[i]=null;continue;
        }
        // Cloth slip is v minus the rolling surface speed. A solid sphere has I = 2/5 m r².
        const velocity=b.getLinearVelocity();
        let dx=velocity.x/scale,dy=velocity.y/scale;
        const sx=dx-b.rollX,sy=dy-b.rollY,slip=Math.hypot(sx,sy);
        if (slip>1e-6) {
          const k=Math.min(1/3.5,.20*9.81*dt/slip);
          dx-=sx*k; dy-=sy*k; b.rollX+=2.5*sx*k; b.rollY+=2.5*sy*k;
        } else {
          const k=Math.max(0,1-.016*9.81*dt/(Math.hypot(dx,dy)||1e-9));
          b.rollX=dx*=k; b.rollY=dy*=k;
        }
        b.setLinearVelocity(v(dx,dy));
        const omega=b.getAngularVelocity();
        b.setAngularVelocity(Math.sign(omega)*Math.max(0,Math.abs(omega)-9*dt));
        if (Math.hypot(dx,dy)>.002 || slip>.005) moving=true;
      }
      if (record && (tick%6===0 || !moving)) frame();
      if(preview&&preview.tick){
        const age=tick-preview.tick;
        if(age%4===0||!moving){
          for(const [id,path] of [[0,preview.cue],[preview.target,preview.object]]){
            const body=bodies[id];
            if(!body)continue;
            const p=body.getPosition();
            path.push([p.x/scale,p.y/scale]);
          }
        }
        if(age>=360||(!bodies[0]&&!bodies[preview.target]))break;
      }
      if (!moving) break;
    }
    // Finish sinking on the replay clock, without advancing any resting balls.
    while(record && drops.some(d=>tick-d.tick<.24/dt)){tick+=6;frame();}
    sounds.sort((a,b)=>a[0]-b[0]);
    return {balls:bodies.map(b=>b?[b.getPosition().x/scale,b.getPosition().y/scale]:null),
      first,after,kitchen,rails:rails.size,potted,frames,sounds,duration:record?(frames.length-1)*20:0};
  }
  function predict(balls,shot){
    const paths={cue:[],object:[]};
    const result=simulate(balls,shot,false,paths);
    if(!paths.tick)paths.stop=result.balls[0];
    return paths;
  }
  function settle(g,r,a) {
    if(snooker)return rules.settle(g,r,a);
    const me=g.current, next=1-me, breaking=g.hand==="break", legal=targets(g), pots=r.potted.filter(n=>group(n));
    let foul="";
    if(r.potted.includes(0)) foul="白球落袋 / Scratch";
    else if(r.first===null) foul="未碰到目标球 / No contact";
    else if(g.hand==="kitchen" && r.kitchen) foul="线后自由球未先过线 / Head string not crossed";
    else if(!breaking && !legal.includes(r.first)) foul="先碰错球 / Wrong ball first";
    else if(breaking && !r.potted.length && r.rails<4) foul="开球未进球且不足四颗球碰库 / Short break";
    else if(!breaking && !r.potted.length && !r.after) foul="碰球后无进球也未碰库 / No rail after contact";
    g.revision++; g.balls=r.balls; g.hand="";
    if (r.potted.includes(8)) {
      if (!breaking) {
        const won=!foul && legal[0]===8;
        g.phase="over"; g.winner=won?me:next;
        g.reason=won?"黑八入袋 / Legal 8-ball":foul||"提前打进黑八 / Early 8-ball";
        return;
      }
      g.balls[8]=spot(g.balls,"free",head*3);
    }
    if(foul) {
      g.hand=breaking?"kitchen":"free"; g.current=next;
      g.balls[0]=spot(g.balls,g.hand,head-.02);
      g.reason="犯规："+foul; return;
    }
    if(!breaking && !g.groups[me] && pots.length) {
      g.groups[me]=group(pots[0]); g.groups[next]=other(g.groups[me]);
    }
    const keep=breaking ? r.potted.length>0 : pots.some(n=>group(n)===g.groups[me]);
    if(!keep) g.current=next;
    const result=pots.length ? "进球 "+pots.join("、")+" / Potted "+pots.join(", ") : "未进球 / No pot";
    g.reason=breaking && r.potted.includes(8)?"黑八重置，继续击球 / 8 re-spotted, continue":
      result+(keep?" · 继续 / Continue":" · 换人 / Turn passes");
  }
  function move(g,id,a) {
    ensure(g.phase==="playing" && g.current===id && a.revision===g.revision,"未轮到你或球局已更新 / Not your turn or stale shot");
    ensure([a.angle,a.side,a.top,a.power].every(Number.isFinite) && Math.abs(a.angle)<=Math.PI*2 && a.power>=.01 && a.power<=1 && Math.hypot(a.side,a.top)<=1.00001);
    const balls=g.balls.slice();
    if(g.hand) {
      ensure(legalSpot(balls,a.cue,g.hand),"白球位置无效 / Invalid cue position");
      balls[0]=a.cue.slice();
    } else ensure(a.cue===undefined,"当前不可移球 / No ball in hand");
    if(snooker)rules.check(g,a);
    const r=simulate(balls,a);
    settle(g,r,a);
    const {angle,side,top,power}=a;
    return {frames:r.frames,sounds:r.sounds,duration:r.duration,revision:g.revision,
      stroke:{angle,side,top,power,windup:210,manual:true}};
  }
  const levels=["easy","normal","hard"];
  const skills={
    easy:  {lines:1,spread:.017,slip:.28,miss:.055,pace:.15},
    normal:{lines:2,spread:.005,slip:.17,miss:.027,pace:.065},
    hard:  {lines:snooker?4:6,spread:snooker?.001:.0006,slip:snooker?.09:.055,miss:snooker?.021:.014,pace:0}
  };
  function opening(g,base,skill,random){
    const sign=random()<.5?-1:1;
    if(snooker){
      // Stay inside the D, clear the baulk colours and graze an outside red.
      const cue=[head-.05-random()*.065,H/2+sign*(.17+random()*.055)];
      const p=g.balls[sign>0?15:11];
      const cut=1.55+(random()-.5)*(.23+skill.pace*3);
      const angle=Math.atan2(p[1]+sign*cut*R-cue[1],p[0]-cue[0]);
      return {...base,cue,angle,power:.49+random()*.09,top:.08+random()*.12};
    }
    const cue=[head-.015-random()*.12,H/2+sign*(.025+random()*.37)];
    const p=g.balls[1],offset=(random()-.5)*R*(.9+skill.pace*6);
    const angle=Math.atan2(p[1]+offset-cue[1],p[0]-cue[0]);
    return {...base,cue,angle,power:.87+random()*.13,top:(random()-.5)*.26};
  }
  function blocked(balls,s,t,skip){
    return balls.some((b,j)=>{
      if(!b||!j||j===skip)return false;
      const dx=t[0]-s[0],dy=t[1]-s[1],u=Math.min(1,Math.max(0,((b[0]-s[0])*dx+(b[1]-s[1])*dy)/(dx*dx+dy*dy||1)));
      return dist(b,[s[0]+u*dx,s[1]+u*dy])<2*R+.0004;
    });
  }
  function potLines(g,choices,place=false){
    const options=[];
    for(const i of choices){
      const p=g.balls[i];
      for(const [k,q] of pockets.entries()){
        const d=dist(p,q),x=(q[0]-p[0])/d,y=(q[1]-p[1])/d;
        const hit=[p[0]-2*R*x,p[1]-2*R*y];
        if(hit[0]<R||hit[1]<R||hit[0]>W-R||hit[1]>H-R||blocked(g.balls,p,q,i))continue;
        const origins=[g.balls[0]];
        if(place){
          for(const gap of [.29,.15,.5]){
            const spot=[hit[0]-gap*x,hit[1]-gap*y];
            if(legalSpot(g.balls,spot,g.hand)&&!blocked(g.balls,spot,hit,i)){origins.push(spot);break;}
          }
        }
        const entry=wells[k].dx?Math.abs(Math.abs(x)-Math.abs(y)):Math.abs(x);
        for(const cue of origins){
          const from=dist(cue,hit),a=Math.atan2(hit[1]-cue[1],hit[0]-cue[0]),align=Math.cos(a)*x+Math.sin(a)*y;
          if(align<.34||blocked(g.balls,cue,hit,i))continue;
          const cost=d+.8*from+2.3*(1-align)+entry-(snooker&&g.on===0?(i-14)*.095:0);
          options.push({cost,i,a,from,d,align,cue});
        }
      }
    }
    return options.sort((a,b)=>a.cost-b.cost);
  }
  function bot(g,difficulty="hard",random=Math.random) {
    const skill=skills[difficulty],advanced=!snooker&&difficulty==="hard";
    const cue=g.balls[0],base={revision:g.revision,side:0,top:0,...(g.hand?{cue}:{})};
    if(g.hand==="break"||snooker&&!g.revision)return opening(g,base,skill,random);
    const legal=targets(g),choices=legal.slice();
    if(snooker&&g.free)choices.push(...rules.colours.filter(i=>g.balls[i]&&!legal.includes(i)));
    const nomination=i=>snooker&&(!g.on||!legal.includes(i))?{nominate:i}:{};
    const options=potLines(g,choices,advanced&&g.hand==="free");
    // Bound the server's physics work. Hard Heyball also tests a softer
    // stun shot and checks whether the next pot has a clear line.
    let best=null,score=Infinity;
    const lines=options.slice(0,skill.lines);
    const attempts=advanced?lines.concat(lines.slice(0,2)):lines;
    for(const [index,o] of attempts.entries()){
      const softer=index>=lines.length;
      const power=Math.min(.72,.22+.056*o.from+.05*o.d+.21*(1-o.align))*(softer?.84:1);
      const candidate={...base,angle:o.a,power,top:softer?-.24:0,...nomination(o.i)};
      const balls=g.balls.slice();
      if(g.hand)balls[0]=candidate.cue=o.cue;
      const r=simulate(balls,candidate,false);
      if(r.first!==o.i||!r.potted.includes(o.i)||r.potted.includes(0))continue;
      const next=structuredClone(g);settle(next,r,candidate);
      if(next.phase==="over"&&next.winner===g.current){best=candidate;break;}
      if(next.current!==g.current||next.phase==="over")continue;
      const leave=advanced?.65*(potLines(next,targets(next))[0]?.cost??6):
        Math.min(...targets(next).map(n=>dist(next.balls[0],next.balls[n])));
      if(score>o.cost+leave){best=candidate;score=o.cost+leave;}
    }
    if(!best){
      const cost=n=>dist(cue,g.balls[n])+(blocked(g.balls,cue,g.balls[n],n)?5:0);
      const i=choices.sort((a,b)=>cost(a)-cost(b))[0],p=g.balls[i];
      // Reflect the target in each cushion, then check actual rail throw and contact.
      if(blocked(g.balls,cue,p,i)&&difficulty!=="easy"){
        const routes=[[2*R-p[0],p[1]],[2*(W-R)-p[0],p[1]],[p[0],2*R-p[1]],[p[0],2*(H-R)-p[1]]];
        routes.sort((a,b)=>dist(cue,a)-dist(cue,b));
        for(const q of routes){
          const d=dist(cue,q);
          const attempt={...base,angle:Math.atan2(q[1]-cue[1],q[0]-cue[0]),power:Math.min(.63,.31+.054*d),...nomination(i)};
          const r=simulate(g.balls,attempt,false);
          if(r.first!==i||r.potted.includes(0))continue;
          const next=structuredClone(g);settle(next,r,attempt);
          if(snooker?next.history.at(-1).foul:next.hand||next.phase==="over"&&next.winner!==g.current)continue;
          best=attempt;break;
        }
      }
      const cut=options[0];
      best??={...base,...(g.hand&&cut?{cue:cut.cue}:{}),angle:cut?.a??Math.atan2(p[1]-cue[1],p[0]-cue[0]),power:snooker?.46:.43,...nomination(cut?.i??i)};
    }
    best.angle+=(random()-.5)*(random()<skill.slip?skill.miss:skill.spread);
    if(skill.pace)best.power*=1+(2*random()-1)*skill.pace;
    return best;
  }
  function resign(g,id) {
    if(snooker)return rules.resign(g,id);
    ensure(g.phase==="playing"); g.phase="over"; g.winner=1-id; g.reason="认输 / Resigned"; g.revision++;
  }
  function result(game,players){
    if(game.phase!=="over")return null;
    return {players,winner:game.winner,scores:game.scores?.slice()};
  }
  // Preserve historical shooting order against the seats at export, without
  // putting any former player's name, avatar or public identifier in a save.
  function saveResults(results=[],ids){
    return results.map(({players,winner,scores})=>({
      players:players.map(p=>({seat:ids.indexOf(p.id),bot:!!p.bot})),winner,
      ...(scores?{scores:scores.slice()}:{})
    }));
  }
  function validate(g) {
    if(snooker)return rules.validate(g);
    ensure(Object.keys(g).every(k=>["type","phase","current","balls","groups","hand","revision","winner","reason"].includes(k)));
    ensure(g.type==="pool" && [0,1].includes(g.current) && ["playing","over"].includes(g.phase) && Number.isInteger(g.revision) && g.revision>=0 && g.revision<=1e7);
    ensure(typeof g.reason==="string" && g.reason.length<180 && ["break","kitchen","free",""].includes(g.hand));
    ensure(Array.isArray(g.groups) && g.groups.length===2 && (g.groups[0]===null && g.groups[1]===null || ["solid","stripe"].includes(g.groups[0]) && g.groups[1]===other(g.groups[0])));
    ensure(Array.isArray(g.balls) && g.balls.length===16 && (g.phase==="playing"?g.winner===-1 && g.balls[0] && g.balls[8]:[0,1].includes(g.winner)));
    g.balls.forEach((p,i)=>{if(p!==null) ensure(Array.isArray(p) && p.length===2 && p.every(Number.isFinite) && p[0]>=0 && p[0]<=W && p[1]>=0 && p[1]<=H && g.balls.every((q,j)=>!q || j===i || dist(p,q)>R*1.9));});
    if(g.hand) ensure(legalSpot(g.balls,g.balls[0],g.hand));
    if(g.phase==="playing" && g.revision===0) ensure(JSON.stringify(g.balls)===JSON.stringify(createGame().balls) && g.hand==="break" && g.current===0 && !g.groups[0]);
    else ensure(g.hand!=="break" || g.phase==="over");
    return g;
  }
  const pullDistance=power=>.009+power*.19;
  return {...rules,snooker,W,H,R,head,guides,levels,trace,predict,pockets,wells,jaw,cushions,createGame,group,targets,legalSpot,simulate,settle,move,bot,resign,result,validate,pullDistance,saveResults};
});
