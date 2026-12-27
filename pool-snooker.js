"use strict";
(function(root,factory){
  if(typeof module==="object"&&module.exports)module.exports=factory;
  else root.createSnooker=factory;
})(globalThis,function({W,H,R,head,ensure,dist,falling}){
  // Indices 1..15 are reds; 16..21 are yellow through black. Ball on: 0 = choose a colour.
  const D=.292, colours=[16,17,18,19,20,21], reds=Array.from({length:15},(_,i)=>i+1);
  const spots=[[head,H/2+D],[head,H/2-D],[head,H/2],[W/2,H/2],[W*.75,H/2],[W-.324,H/2]];
  const points=i=>i>15?i-14:1;
  const targets=g=>(g.on===1?reds:g.on===0?colours:[g.on+14]).filter(i=>g.balls[i]);
  const left=g=>reds.filter(i=>g.balls[i]).length;
  function createGame(count=2){
    ensure(count===2||count===3);
    const balls=[[head-.14,H/2+.105]];
    for(let row=0;row<5;row++)for(let n=0;n<=row;n++)
      balls.push([W*.75+2*R+.001+Math.sqrt(3)*row*(R+.0001),H/2+(2*n-row)*(R+.0001)]);
    balls.push(...spots.map(p=>p.slice()));
    return {type:"snooker",phase:"playing",current:0,balls,hand:"d",revision:0,winner:-1,reason:"",
      scores:Array(count).fill(0),run:0,on:1,history:[],free:false,again:false,resigned:[],tie:false};
  }
  function open(balls,p,skip){
    return !balls.some((q,i)=>q&&i!==skip&&dist(p,q)<2*R+.00005);
  }
  function legalSpot(balls,p){
    return Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]<=head&&
      dist(p,spots[2])<=D+1e-8&&open(balls,p,0);
  }
  function* placements(balls){
    const home=[head-.14,H/2+.105];
    if(legalSpot(balls,home))yield home;
    for(let n=1;n<=12;n++)for(let i=0;i<=2*n;i++){
      const a=Math.PI*i/(2*n),p=[head-D*n/12*Math.sin(a),H/2+D*n/12*Math.cos(a)];
      if(legalSpot(balls,p))yield p;
    }
  }
  function respot(balls,i){
    const base=spots[i-16];
    for(const p of [base,...spots.slice().reverse()])if(open(balls,p))return p.slice();
    // Find the first clear point on the longitudinal line, clearing each obstructing sphere.
    for(const sign of [1,-1]){
      const [x,y]=base;
      let u=x;
      for(const p of balls.filter(Boolean).sort((a,b)=>sign*(a[0]-b[0]))){
        if(dist([u,y],p)<2*R+.00005)
          u=p[0]+sign*Math.sqrt((2*R+.0001)**2-(y-p[1])**2);
      }
      if(u>=R&&u<=W-R&&open(balls,[u,y]))return [u,y];
    }
    throw Error("无法复位 / No spot available");
  }
  function hidden(g,cue,only){
    const legal=targets(g);
    return legal.every(id=>{
      const p=g.balls[id],d=dist(p,cue),a=Math.atan2(p[1]-cue[1],p[0]-cue[0]);
      const half=Math.asin(Math.min(1,2*R/d));
      return g.balls.some((b,i)=>{
        if(!i||!b||legal.includes(i)||(only&&i!==only))return false;
        const r=dist(b,cue);
        if(r>=d)return false;
        const offset=Math.atan2(b[1]-cue[1],b[0]-cue[0])-a;
        return Math.abs(Math.atan2(Math.sin(offset),Math.cos(offset))) < half+Math.asin(Math.min(1,2*R/r))-1e-7;
      });
    });
  }
  function check(g,a){
    if(g.on===0)ensure(targets(g).includes(a.nominate),"请指定彩球 / Nominate a colour");
    else if(a.nominate!=null)ensure(g.free&&colours.includes(a.nominate)&&g.balls[a.nominate]&&!targets(g).includes(a.nominate),"无效自由球 / Invalid free ball");
  }
  function next(g,id){
    do{id=(id+1)%g.scores.length;}while(g.resigned.includes(id));
    return id;
  }
  function settle(g,r,a={}){
    check(g,a);
    const me=g.current, on=g.on, ball=a.nominate, substitute=!!ball&&on!==0;
    const legal=targets(g), value=on||points(ball), pots=r.potted.filter(Boolean);
    const allowed=i=>ball===i||(on!==0&&legal.includes(i));
    const wrong=pots.filter(i=>!allowed(i));
    const firstOK=ball?r.first===ball:legal.includes(r.first),scratch=r.potted.includes(0);
    let foul=scratch?"白球落袋 / In-off":!r.first?"未碰球 / Miss":!firstOK?"先碰错球 / Wrong first ball":
      wrong.length?"误进球 / Wrong pot":"";
    g.balls=r.balls;g.hand=scratch?"d":"";
    if(!foul&&substitute&&!pots.length&&g.balls.filter(Boolean).length>3&&hidden(g,g.balls[0],ball))
      foul="自由球做障碍 / Snookered behind free ball";
    const penalty=foul?Math.max(4,value,firstOK?0:points(r.first),...wrong.map(points)):0;
    const gain=foul||!pots.length?0:on===1?pots.length:value;
    const delta=g.scores.map((s,i)=>g.resigned.includes(i)?0:i===me?gain:penalty);
    g.scores=g.scores.map((v,i)=>v+delta[i]);
    g.revision++;g.run=gain?g.run+gain:0;
    g.history.push({id:me,pots,delta,foul,run:g.run,ball:ball||0,freeBall:substitute});
    if(g.history.length>100)g.history.shift();
    g.reason=foul?foul+" · 罚 "+penalty+" / Foul "+penalty:gain?"进球 × "+pots.length+" · +"+gain+" / Scored":"未进球 · 换人 / No pot";
    const cleared=on>=2&&gain&&pots.includes(on+14);
    for(const i of pots.filter(i=>i>=16).sort((a,b)=>b-a)){
      if(cleared&&i===on+14)continue;
      g.balls[i]=respot(g.balls,i);
    }
    if(!gain)g.current=next(g,me);
    g.free=false;g.again=!!foul;
    if(on===7&&(gain||foul)){
      const live=g.scores.map((_,i)=>i).filter(i=>!g.resigned.includes(i));
      const high=Math.max(...live.map(i=>g.scores[i])),leaders=live.filter(i=>g.scores[i]===high);
      g.again=false;
      if(leaders.length===1){
        g.phase="over";g.winner=leaders[0];g.hand="";return;
      }
      g.resigned.push(...live.filter(i=>!leaders.includes(i)));
      g.tie=true;g.balls[21]=spots[5].slice();g.hand="d";g.run=0;
      g.current=leaders[Math.floor(Math.random()*leaders.length)];
      g.reason="平分 · 重摆黑球 / Tied · Re-spotted black";
    }else g.on=on===1&&gain?0:left(g)?1:Math.max(2,on+(cleared?1:0));
    if(g.hand)g.balls[0]=placements(g.balls).next().value;
    if(foul&&!g.tie){
      g.free=hidden(g,g.balls[0]);
      if(g.free&&g.hand)for(const p of placements(g.balls))if(!hidden(g,p)){g.free=false;break;}
    }
  }
  function playAgain(g,id,revision){
    ensure(g.phase==="playing"&&g.again&&id===g.current&&g.revision===revision);
    const offender=g.history.at(-1).id;
    ensure(!g.resigned.includes(offender));
    g.current=offender;g.free=g.again=false;g.revision++;g.reason="犯规方再打 / Offender plays again";
  }
  function resign(g,id){
    ensure(g.phase==="playing"&&!g.resigned.includes(id));
    g.resigned.push(id);g.revision++;g.again=g.free=false;
    if(id===g.current){g.current=next(g,id);g.run=0;if(!g.on)g.on=left(g)?1:2;}
    if(g.resigned.length===g.scores.length-1){g.phase="over";g.winner=g.current;}
    g.reason="认输 / Resigned";
  }
  function validate(g){
    const natural=n=>Number.isSafeInteger(n)&&n>=0&&n<=1e7;
    const count=g.scores?.length,seat=i=>natural(i)&&i<count;
    const keys=(o,allowed)=>o&&Object.keys(o).every(k=>allowed.includes(k));
    ensure(Array.isArray(g.scores)&&[2,3].includes(count)&&g.scores.every(natural));
    const initial=createGame(count);
    ensure(keys(g,Object.keys(initial))&&g.type==="snooker"&&["playing","over"].includes(g.phase)&&natural(g.revision));
    ensure(typeof g.reason==="string"&&g.reason.length<=200&&["","d"].includes(g.hand));
    ensure([g.free,g.again,g.tie].every(v=>typeof v==="boolean")&&natural(g.on)&&g.on<=7&&natural(g.run));
    ensure(Array.isArray(g.resigned)&&g.resigned.every(seat)&&g.resigned.length<count&&new Set(g.resigned).size===g.resigned.length);
    ensure(seat(g.current)&&!g.resigned.includes(g.current)&&(g.phase==="playing"?g.winner===-1&&g.resigned.length<=count-2:seat(g.winner)&&!g.resigned.includes(g.winner)));
    ensure(Array.isArray(g.balls)&&g.balls.length===22);
    for(const p of g.balls)if(p!==null)ensure(Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=0&&p[0]<=W&&p[1]>=0&&p[1]<=H&&!falling(...p));
    g.balls.forEach((p,i)=>{if(p)ensure(g.balls.every((q,j)=>!q||j===i||dist(p,q)>R*1.9));});
    ensure(Array.isArray(g.history)&&g.history.length<=Math.min(100,g.revision));
    for(const row of g.history){
      ensure(keys(row,["id","pots","delta","foul","run","ball","freeBall"])&&(row.freeBall===undefined||typeof row.freeBall==='boolean')&&seat(row.id)&&natural(row.run)&&(row.ball===0||colours.includes(row.ball)));
      ensure(typeof row.foul==="string"&&row.foul.length<100&&Array.isArray(row.pots)&&row.pots.length<=21&&row.pots.every(i=>natural(i)&&i>=1&&i<=21));
      ensure(Array.isArray(row.delta)&&row.delta.length===count&&row.delta.every(v=>natural(v)&&v<=16));
    }
    if(g.phase==="playing"){
      ensure(g.balls[0]&&targets(g).length&&(!g.hand||legalSpot(g.balls,g.balls[0])));
      ensure(g.on===0||(g.on===1)===!!left(g));
      ensure(colours.every(i=>!!g.balls[i]===(points(i)>=g.on))&&(!g.tie||g.on===7));
      ensure(!g.again||g.history.at(-1)?.foul);
      ensure(!g.free||(g.again&&g.on>0));
      if(!g.revision)ensure(Object.entries(initial).every(([k,v])=>JSON.stringify(g[k])===JSON.stringify(v)));
    }
    return g;
  }
  return {D,spots,colours,points,left,createGame,legalSpot,targets,settle,check,playAgain,resign,validate};
});
