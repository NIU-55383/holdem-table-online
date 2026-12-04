"use strict";
(function(root,factory){
  if(typeof module==="object"&&module.exports)module.exports=factory();
  else root.Gomoku3=factory();
})(typeof globalThis!=="undefined"?globalThis:this,function(){
  const SIZE=15, DIRECTIONS=[[0,1],[1,0],[1,1],[1,-1]];
  const requireRule=(ok,message)=>{if(!ok)throw Error(message);};
  const validSide=id=>Number.isInteger(id)&&id>=0&&id<3;
  const active=g=>[0,1,2].filter(id=>!g.resigned.includes(id));
  function next(g,id){for(let step=1;step<=3;step++){const who=(id+step)%3;if(!g.resigned.includes(who))return who;}return id;}
  function winsAfter(board,to,side){
    if(!validSide(side)||!Number.isInteger(to)||to<0||to>=225)return false;
    const row=Math.floor(to/SIZE),col=to%SIZE;
    return DIRECTIONS.some(([dr,dc])=>{
      let count=1;
      for(const sign of [-1,1]){
        let r=row+dr*sign,c=col+dc*sign;
        while(r>=0&&r<SIZE&&c>=0&&c<SIZE&&board[r*SIZE+c]===side){count++;r+=dr*sign;c+=dc*sign;}
      }
      return count>=5;
    });
  }
  function createGame(){return {type:"gomoku3",board:Array(225).fill(-1),chess:null,current:0,phase:"playing",winner:-1,reason:"",moves:[],revision:0,positions:[],resigned:[]};}
  function legal(g){return g.phase==="playing"?g.board.flatMap((v,to)=>v===-1?[{to}]:[]):[];}
  function finish(g,winner,reason){g.phase="over";g.winner=winner;g.reason=reason;}
  function move(g,id,a){
    requireRule(g.phase==="playing"&&validSide(id)&&id===g.current&&!g.resigned.includes(id),"还没轮到你 / Not your turn");
    requireRule(a&&Number.isInteger(a.to)&&a.to>=0&&a.to<225&&g.board[a.to]===-1,"落点无效或已有棋子 / Invalid or occupied intersection");
    const record={to:a.to,side:id,text:"ABCDEFGHIJKLMNO"[a.to%15]+(15-Math.floor(a.to/15))};
    g.board[a.to]=id;
    if(winsAfter(g.board,a.to,id))finish(g,id,"五子连珠 / Five in a row");
    else if(!g.board.includes(-1))finish(g,-1,"棋盘已满 / Board full");
    g.current=next(g,id);g.moves.push(record);g.revision++;return record;
  }
  function resign(g,id){
    requireRule(g.phase==="playing","本局已结束 / Game over");
    requireRule(validSide(id)&&!g.resigned.includes(id),"该玩家已认输或座位无效 / Invalid or already resigned player");
    g.resigned.push(id);g.moves.push({type:"resign",side:id,text:"认输 / Resigned"});
    const remaining=active(g);
    if(remaining.length===1){finish(g,remaining[0],"其他玩家已认输 / All other players resigned");g.current=remaining[0];}
    else if(g.current===id)g.current=next(g,id);
    g.revision++;
  }
  function undo(g,steps){
    requireRule(g.phase==="playing"&&steps===1&&g.moves.length>0,"三人模式只能撤回最后一步 / Only the last move can be undone");
    const last=g.moves.at(-1);
    requireRule(last.type!=="resign"&&Number.isInteger(last.to),"不能撤回或跨过认输记录 / Cannot undo past a resignation");
    g.board[last.to]=-1;g.moves.pop();g.current=last.side;g.revision++;
  }
  function snapshot(g){return {type:g.type,board:g.board.slice(),current:g.current,phase:g.phase,winner:g.winner,reason:g.reason,moves:g.moves.map(m=>({...m})),revision:g.revision,resigned:g.resigned.slice(),check:false,legal:legal(g)};}
  return {SIZE,DIRECTIONS,createGame,legal,move,resign,undo,snapshot,winsAfter,active,next};
});
