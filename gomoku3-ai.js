"use strict";
// Three independent colours and Max-n replies: neither opponent is folded into
// the other's stones or searched as a fictitious two-player team.
const G=require("./gomoku3");
const WIN=100000000, LEVELS={easy:{depth:1,width:8,root:12,ms:120},normal:{depth:3,width:9,root:18,ms:600},hard:{depth:4,width:11,root:24,ms:1500}};
const windows=[];
for(let r=0;r<15;r++)for(let c=0;c<15;c++)for(const [dr,dc] of G.DIRECTIONS)
  if(r+dr*4>=0&&r+dr*4<15&&c+dc*4>=0&&c+dc*4<15)windows.push(Array.from({length:5},(_,n)=>(r+dr*n)*15+c+dc*n));
const center=to=>14-Math.abs(Math.floor(to/15)-7)-Math.abs(to%15-7);
function nearby(board){
  const result=new Set();let occupied=0;
  for(let at=0;at<225;at++)if(board[at]>=0){
    occupied++;const row=Math.floor(at/15),col=at%15;
    for(let dr=-2;dr<=2;dr++)for(let dc=-2;dc<=2;dc++){
      const r=row+dr,c=col+dc;if(r>=0&&r<15&&c>=0&&c<15&&board[r*15+c]===-1)result.add(r*15+c);
    }
  }
  return occupied?[...result]:[112];
}
function potential(board,to,side){
  const r=Math.floor(to/15),c=to%15;let value=0;
  const weights=[0,1,15,180,6000,WIN];
  for(const [dr,dc] of G.DIRECTIONS)for(let start=-4;start<=0;start++){
    let count=0,valid=true;
    for(let n=0;n<5;n++){
      const rr=r+(start+n)*dr,cc=c+(start+n)*dc;
      if(rr<0||rr>=15||cc<0||cc>=15){valid=false;break;}
      const index=rr*15+cc,v=index===to?side:board[index];
      if(v>=0&&v!==side){valid=false;break;}if(v===side)count++;
    }
    if(valid)value+=weights[count];
  }
  return value;
}
function ordered(board,side,resigned,width){
  const candidates=nearby(board),opponents=[];
  for(let step=1;step<3;step++){const who=(side+step)%3;if(!resigned.includes(who))opponents.push(who);}
  const winning=candidates.filter(to=>G.winsAfter(board,to,side));
  if(winning.length)return winning.sort((a,b)=>center(b)-center(a)||a-b);
  // If multiple opponents can finish now, stop the earliest mover first.
  // All their stones remain separate blocking colours in every evaluation.
  const threats=opponents.map(who=>candidates.filter(to=>G.winsAfter(board,to,who)));
  const urgent=threats.find(xs=>xs.length);
  const pool=urgent?urgent:candidates;
  return pool.map(to=>({to,value:potential(board,to,side)*1.08+opponents.reduce((n,who,i)=>n+potential(board,to,who)*(i===0?.95:.8),0)+center(to)*.8}))
    .sort((a,b)=>b.value-a.value||a.to-b.to).slice(0,width).map(x=>x.to);
}
function evaluate(board,resigned){
  const raw=[0,0,0],weights=[0,2,20,230,9000,WIN];
  for(const cells of windows){
    let side=-1,count=0,blocked=false;
    for(const to of cells){const stone=board[to];if(stone<0)continue;if(side>=0&&stone!==side){blocked=true;break;}side=stone;count++;}
    if(!blocked&&side>=0&&!resigned.includes(side))raw[side]+=weights[count];
  }
  return raw.map((score,side)=>{
    if(resigned.includes(side))return -WIN;
    const others=raw.filter((_,id)=>id!==side&&!resigned.includes(id));
    return score-Math.max(0,...others)*.65-others.reduce((a,b)=>a+b,0)*.18;
  });
}
const won=side=>[0,1,2].map(id=>id===side?WIN:-WIN);
function choose(game,level="normal",options={}){
  if(game.type!=="gomoku3"||game.phase!=="playing")return null;
  const config=LEVELS[level]||LEVELS.normal,board=game.board.slice(),resigned=(game.resigned||[]).slice(),actor=game.current;
  if(resigned.includes(actor)||![0,1,2].includes(actor)||board.length!==225)return null;
  const started=Date.now(),deadline=started+Math.max(1,Math.min(config.ms,options.budgetMs||config.ms));
  const rootMoves=ordered(board,actor,resigned,config.root);
  if(!rootMoves.length)return null;
  let nodes=0,best=rootMoves[0],completed=0;
  const emit=()=>options.onBest?.({to:best},completed,nodes);
  emit();
  if(G.winsAfter(board,best,actor)){completed=1;nodes=1;emit();return {move:{to:best},depth:1,nodes:1,elapsed:Date.now()-started};}
  const next=side=>{for(let step=1;step<=3;step++){const id=(side+step)%3;if(!resigned.includes(id))return id;}return side;};
  function search(side,depth){
    if((++nodes&15)===0&&Date.now()>=deadline)throw Error("budget");
    if(!board.includes(-1))return [0,0,0];
    const choices=ordered(board,side,resigned,config.width);
    if(choices.length&&G.winsAfter(board,choices[0],side))return won(side);
    if(depth<=0)return evaluate(board,resigned);
    let score=-Infinity,result=null;
    for(const to of choices){
      board[to]=side;let value;
      try{value=search(next(side),depth-1);}finally{board[to]=-1;}
      if(value[side]>score){score=value[side];result=value;}
    }
    return result||[0,0,0];
  }
  let order=rootMoves;
  for(let depth=1;depth<=config.depth;depth++){
    let score=-Infinity,found=best;
    try{
      for(const to of order){
        if(Date.now()>=deadline)throw Error("budget");
        board[to]=actor;let values;
        try{values=search(next(actor),depth-1);}finally{board[to]=-1;}
        if(values[actor]>score){score=values[actor];found=to;}
      }
      best=found;completed=depth;emit();order=[best,...order.filter(to=>to!==best)];
      if(score>=WIN)break;
    }catch(error){if(error.message!=="budget")throw error;break;}
  }
  return {move:{to:best},depth:completed,nodes,elapsed:Date.now()-started};
}
module.exports={choose,ordered,potential,evaluate};
