"use strict";
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./vendor/planck.min.js"));
  else root.Pool = factory(root.planck);
})(globalThis, function (P) {
  // Metres, seconds. The world uses decimetres to keep small contacts above solver slop.
  const W = 2.54, H = 1.27, R = .028575, head = W / 4, scale = 10, dt = 1 / 300;
  const pockets = [0, H].flatMap(y => [[0,y], [W/2,y], [W,y]]);
  const cushions = [0,H].flatMap(y => [[.088,y,W/2-.061,y],[W/2+.061,y,W-.088,y]])
    .concat([0,W].map(x => [x,.088,x,H-.088]));
  const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const group = n => n === 8 || !n ? null : n < 8 ? "solid" : "stripe";
  const other = g => g === "solid" ? "stripe" : "solid";
  const ensure = (ok, message="无效击球 / Invalid shot") => { if (!ok) throw Error(message); };
  function createGame() {
    const balls = [[head-.02,H/2]], order = [1,10,3,4,8,12,13,6,15,7,9,2,11,14,5];
    for (let i=0;i<5;i++) for (let j=0;j<=i;j++)
      balls[order.shift()] = [3*head + i*Math.sqrt(3)*(R+.00012), H/2+(2*j-i)*(R+.00012)];
    return {type:"pool", phase:"playing", current:0, balls, groups:[null,null], hand:"break", revision:0, winner:-1, reason:""};
  }
  function legalSpot(balls,p,hand) {
    return Array.isArray(p) && p.length===2 && p.every(Number.isFinite)
      && p[0]>=R && p[0]<=W-R && p[1]>=R && p[1]<=H-R && (hand==="free" || p[0]<head)
      && pockets.every(q=>dist(p,q)>.075) && balls.every((q,i)=>!i || !q || dist(q,p)>2*R+.0001);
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
    const mine=g.groups[g.current];
    const list=g.balls.flatMap((p,i)=>p && group(i) && (!mine || mine===group(i)) ? [i] : []);
    return list.length ? list : [8];
  }
  function simulate(balls, a) {
    const world = new P.World({gravity:P.Vec2(0,0),allowSleep:false});
    const v=(x,y)=>P.Vec2(x*scale,y*scale);
    const rail=world.createBody({userData:-1});
    for (const [x,y,u,w] of cushions) {
      const dx=x===u ? (x ? .018 : -.018) : 0, dy=y===w ? (y ? .018 : -.018) : 0;
      const mat={friction:.19,restitution:.82};
      rail.createFixture(P.Box((Math.abs(u-x)/2+Math.abs(dx))*scale,(Math.abs(w-y)/2+Math.abs(dy))*scale,v((x+u)/2+dx,(y+w)/2+dy),0),mat);
      for (const [cx,cy] of [[x,y],[u,w]]) rail.createFixture(P.Circle(v(cx+dx,cy+dy),.018*scale),mat);
    }
    const bodies=balls.map((p,i)=>{
      if (!p) return null;
      const b=world.createDynamicBody({position:v(...p),userData:i,bullet:true});
      b.createFixture(P.Circle(R*scale),{density:.17/(Math.PI*(R*scale)**2),restitution:.95,friction:.04});
      b.setMassData({mass:.17,center:P.Vec2(),I:.4*.17*(R*scale)**2});
      b.rollX=b.rollY=0;
      return b;
    });
    const speed=(.15+7.1*a.power**1.45)/Math.sqrt(1+.45*(a.side*a.side+a.top*a.top));
    const vx=Math.cos(a.angle)*speed,vy=Math.sin(a.angle)*speed;
    bodies[0].setLinearVelocity(v(vx,vy));
    bodies[0].setAngularVelocity(-1.23*a.side*speed/R);
    bodies[0].rollX=vx*a.top*1.23; bodies[0].rollY=vy*a.top*1.23;
    const rails=new Set(), potted=[], frames=[], sounds=[[0,"cue"]];
    let first=null, after=false, crossed=false, kitchen=false, tick=0;
    function sound(kind) {
      if (tick-sounds.at(-1)[0]>=10 || kind==="pocket") sounds.push([tick,kind]);
    }
    world.on("pre-solve",c=>{
      const x=c.getFixtureA().getBody().getUserData(), y=c.getFixtureB().getBody().getUserData();
      c.setRestitution(x<0 || y<0 ? .82 : .95);
      c.setFriction(x<0 || y<0 ? .18 : .046);
    });
    world.on("post-solve",(c,impulse)=>{
      if (impulse.normalImpulses[0]<.00001) return;
      const x=c.getFixtureA().getBody().getUserData(), y=c.getFixtureB().getBody().getUserData();
      if (x<0 || y<0) {
        if (first!==null) after=true;
        if (Math.max(x,y)>0) rails.add(Math.max(x,y));
        if (impulse.normalImpulses[0]>.12) sound("rail");
      } else {
        if (first===null && (!x || !y)) {
          first=x||y; kitchen=!crossed && balls[first][0]<head;
        }
        if (impulse.normalImpulses[0]>.12) sound("clack");
      }
    });
    const frame=()=>frames.push(bodies.map(b=>b ? [Math.round(b.getPosition().x*1000),Math.round(b.getPosition().y*1000),Math.round(b.getAngle()*100)] : null));
    frame();
    for (tick=1;tick<=6000;tick++) {
      world.step(dt,12,5);
      let moving=false;
      for (let i=0;i<bodies.length;i++) {
        const b=bodies[i]; if(!b) continue;
        const x=b.getPosition().x/scale,y=b.getPosition().y/scale;
        if (!i && x>=head) crossed=true;
        if (x<0 || x>W || y<0 || y>H || pockets.some(([px,py])=>(x-px)**2+(y-py)**2 < (px===W/2?.049:.065)**2)) {
          potted.push(i); sound("pocket"); world.destroyBody(b); bodies[i]=null; continue;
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
      if (tick%6===0 || !moving) frame();
      if (!moving) break;
    }
    return {balls:bodies.map(b=>b?[b.getPosition().x/scale,b.getPosition().y/scale]:null),
      first,after,kitchen,rails:rails.size,potted,frames,sounds,duration:(frames.length-1)*14};
  }
  function settle(g,r) {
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
      g.reason=foul; return;
    }
    if(!breaking && !g.groups[me] && pots.length) {
      g.groups[me]=group(pots[0]); g.groups[next]=other(g.groups[me]);
    }
    const keep=breaking ? r.potted.length>0 : pots.some(n=>group(n)===g.groups[me]);
    if(!keep) g.current=next;
    g.reason=breaking && r.potted.includes(8)?"黑八重置，继续击球 / 8 re-spotted, continue":keep?"进球，继续 / Continue":"换人 / Turn passes";
  }
  function move(g,id,a) {
    ensure(g.phase==="playing" && g.current===id && a.revision===g.revision,"未轮到你或球局已更新 / Not your turn or stale shot");
    ensure([a.angle,a.side,a.top,a.power].every(Number.isFinite) && Math.abs(a.angle)<=Math.PI*2 && a.power>=.01 && a.power<=1 && Math.hypot(a.side,a.top)<=1.00001);
    const balls=g.balls.slice();
    if(g.hand) {
      ensure(legalSpot(balls,a.cue,g.hand),"白球位置无效 / Invalid cue position");
      balls[0]=a.cue.slice();
    } else ensure(a.cue===undefined,"当前不可移球 / No ball in hand");
    const r=simulate(balls,a);
    settle(g,r);
    return {frames:r.frames,sounds:r.sounds,duration:r.duration,revision:g.revision};
  }
  function bot(g) {
    const cue=g.balls[0], options=[];
    for (const i of targets(g)) {
      const p=g.balls[i];
      for (const q of pockets) {
        const d=dist(p,q), x=(q[0]-p[0])/d, y=(q[1]-p[1])/d, hit=[p[0]-2*R*x,p[1]-2*R*y];
        const a=Math.atan2(hit[1]-cue[1],hit[0]-cue[0]), align=Math.cos(a)*x+Math.sin(a)*y;
        const blocked=(s,t)=>g.balls.some((b,j)=>{
          if(!b || !j || j===i) return false;
          const dx=t[0]-s[0],dy=t[1]-s[1],u=Math.min(1,Math.max(0,((b[0]-s[0])*dx+(b[1]-s[1])*dy)/(dx*dx+dy*dy)));
          return dist(b,[s[0]+u*dx,s[1]+u*dy])<2*R;
        });
        const cost=d+dist(cue,hit)+3*(1-align)+(blocked(cue,hit)?10:0)+(blocked(p,q)?5:0);
        options.push({cost,angle:align>.35?a:Math.atan2(p[1]-cue[1],p[0]-cue[0])});
      }
    }
    return {revision:g.revision,side:0,top:0,power:g.hand==="break"?.94:.48,
      angle:g.hand==="break"?0:options.sort((a,b)=>a.cost-b.cost)[0].angle,...(g.hand?{cue}:{})};
  }
  function resign(g,id) {
    ensure(g.phase==="playing"); g.phase="over"; g.winner=1-id; g.reason="认输 / Resigned"; g.revision++;
  }
  function validate(g) {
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
  return {W,H,R,head,pockets,cushions,createGame,group,targets,legalSpot,simulate,settle,move,bot,resign,validate};
});
