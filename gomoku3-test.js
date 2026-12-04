"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const E=require("./duel-engine"),G=require("./gomoku3"),AI=require("./gomoku3-ai"),{startSearch}=require("./duel-bot");
const copy=x=>JSON.parse(JSON.stringify(x));
function put(g,side,cells){cells.forEach(to=>g.board[to]=side);}
test("gomoku3: three turns, 225 legal intersections, and legacy games retain their contract",()=>{
  assert.equal(E.playerCount("gomoku3"),3);assert.equal(E.playerCount("gomoku"),2);assert.equal(E.playerCount("xiangqi"),2);
  const g=E.createGame("gomoku3");assert.equal(E.legal(g).length,225);assert.deepEqual(g.resigned,[]);
  for(const [side,to]of [[0,112],[1,111],[2,113],[0,97]]){assert.equal(g.current,side);E.move(g,side,{to});}
  assert.deepEqual(g.board.slice(111,114),[1,0,2]);assert.equal(g.current,1);assert.equal(g.revision,4);
  for(const kind of ["gomoku","xiangqi"]){const old=E.createGame(kind);assert(!Object.hasOwn(E.snapshot(old),"resigned"));assert.equal(old.current,0);}
  assert.equal(E.legal(E.createGame("xiangqi")).length,44);
});
test("gomoku3: every colour wins in four directions and overlines also win",()=>{
  for(const side of [0,1,2])for(const delta of [1,15,16,14]){
    const g=E.createGame("gomoku3");put(g,side,[80,80+delta,80+delta*2,80+delta*3]);g.current=side;
    E.move(g,side,{to:80+delta*4});assert.equal(g.phase,"over");assert.equal(g.winner,side);assert.equal(E.legal(g).length,0);
    assert.throws(()=>E.move(g,g.current,{to:0}));
  }
  const g=E.createGame("gomoku3");put(g,2,[105,106,107,109,110]);g.current=2;E.move(g,2,{to:108});assert.equal(g.winner,2);
});
test("gomoku3: independent colours and board edges never form a combined or wrapped five",()=>{
  const g=E.createGame("gomoku3");put(g,1,[105,107]);put(g,2,[106,108]);g.current=1;
  E.move(g,1,{to:109});assert.equal(g.phase,"playing");
  const edge=E.createGame("gomoku3");put(edge,0,[13,14,15,16]);E.move(edge,0,{to:17});assert.equal(edge.phase,"playing");
});
test("gomoku3: invalid turns, cells and repeated resignations are atomic",()=>{
  const g=E.createGame("gomoku3");
  for(const [side,a]of [[1,{to:112}],[0,{to:-1}],[0,{to:225}],[0,{to:1.1}],[0,{to:"1"}]]){
    const before=copy(g);assert.throws(()=>E.move(g,side,a));assert.deepEqual(g,before);
  }
  E.move(g,0,{to:112});const occupied=copy(g);assert.throws(()=>E.move(g,1,{to:112}));assert.deepEqual(g,occupied);
  E.resign(g,2);for(const id of [2,-1,3,"0"]){const before=copy(g);assert.throws(()=>E.resign(g,id));assert.deepEqual(g,before);}
});
test("gomoku3: resignation keeps blocking stones, skips the seat and awards the last survivor",()=>{
  const g=E.createGame("gomoku3");E.move(g,0,{to:112});E.move(g,1,{to:113});E.move(g,2,{to:114});
  E.resign(g,1);assert.equal(g.current,0);assert.equal(g.board[113],1);assert(!E.legal(g).some(m=>m.to===113));
  E.move(g,0,{to:97});assert.equal(g.current,2);E.move(g,2,{to:98});assert.equal(g.current,0);
  E.resign(g,0);assert.equal(g.phase,"over");assert.equal(g.winner,2);assert.deepEqual(g.resigned,[1,0]);assert.match(g.reason,/All other players resigned/);
});
test("gomoku3: undo only the last ordinary move and never cross a resignation",()=>{
  const g=E.createGame("gomoku3");E.move(g,0,{to:112});E.move(g,1,{to:113});E.undo(g,1);
  assert.equal(g.current,1);assert.equal(g.board[113],-1);assert.equal(g.revision,3);
  E.resign(g,2);const before=copy(g);assert.throws(()=>E.undo(g,1));assert.throws(()=>E.undo(g,2));assert.deepEqual(g,before);
  E.move(g,1,{to:97});E.undo(g,1);assert.equal(g.current,1);assert.deepEqual(g.resigned,[2]);assert.equal(g.board[97],-1);
});
test("gomoku3: complete board without five is a draw",()=>{
  const g=E.createGame("gomoku3");g.board=g.board.map((_,i)=>(Math.floor(Math.floor(i/15)/2)+i%15)%3);g.board[224]=-1;
  for(let to=0;to<224;to++)assert(!G.winsAfter(g.board,to,g.board[to]));
  E.move(g,0,{to:224});assert.equal(g.phase,"over");assert.equal(g.winner,-1);assert.match(g.reason,/Board full/);
});
test("gomoku3: public action history reconstructs resignations, turn and winner",()=>{
  const g=E.createGame("gomoku3");
  E.move(g,0,{to:112});E.move(g,1,{to:113});E.resign(g,0);E.move(g,2,{to:114});E.move(g,1,{to:97});E.resign(g,2);
  const restored=E.createGame("gomoku3");
  for(const m of JSON.parse(JSON.stringify(g.moves)))m.type==="resign"?E.resign(restored,m.side):E.move(restored,m.side,m);
  assert.deepEqual(E.snapshot(restored),E.snapshot(g));
  const view=E.snapshot(g);view.resigned.pop();view.board[112]=-1;view.moves[0].to=0;
  assert.equal(g.board[112],0);assert.equal(g.moves[0].to,112);assert.equal(g.resigned.length,2);
});
test("gomoku3 AI: every level completes its own five for all three colours",()=>{
  for(const level of E.LEVELS)for(const side of [0,1,2]){
    const g=E.createGame("gomoku3");g.current=side;put(g,side,[108,109,110,111]);g.board[107]=(side+1)%3;
    const view=E.snapshot(g),before=copy(view),result=AI.choose(view,level);
    assert.deepEqual(result.move,{to:112});assert.deepEqual(view,before);E.move(g,side,result.move);assert.equal(g.winner,side);
  }
});
test("gomoku3 AI: blocks either separate opponent and prefers a winning move to defense",()=>{
  for(const opponent of [1,2]){
    const g=E.createGame("gomoku3");put(g,opponent,[108,109,110,111]);g.board[107]=0;
    assert.equal(AI.choose(E.snapshot(g),"normal").move.to,112);
    put(g,0,[63,64,65,66]);g.board[62]=2;assert.equal(AI.choose(E.snapshot(g),"normal").move.to,67);
  }
});
test("gomoku3 AI: simultaneous threats are ordered by the actual next surviving seat",()=>{
  for(const current of [0,1,2]){
    const g=E.createGame("gomoku3"),first=(current+1)%3,second=(current+2)%3;g.current=current;
    put(g,first,[108,109,110,111]);g.board[107]=current;
    put(g,second,[33,34,35,36]);g.board[32]=current;
    assert.equal(AI.choose(E.snapshot(g),"normal").move.to,112);
  }
  const g=E.createGame("gomoku3");E.resign(g,1);put(g,1,[108,109,110,111]);g.board[107]=0;put(g,2,[33,34,35,36]);g.board[32]=0;
  assert.equal(AI.choose(E.snapshot(g),"normal").move.to,37,"ignore resigned threat while its stones continue blocking");
});
test("gomoku3 AI worker bypasses two-player native engines and supports cancellation",async()=>{
  const g=E.createGame("gomoku3");put(g,2,[108,109,110,111]);g.board[107]=0;
  const result=await startSearch(E.snapshot(g),"easy",{requireNative:true}).done;
  assert.equal(result.engine,"gomoku3-maxn");assert.equal(result.fallback,false);assert.equal(result.move.to,112);
  const task=startSearch(E.snapshot(E.createGame("gomoku3")),"hard");task.cancel();assert.equal(await task.done,null);
});
test("gomoku3 AI: complete mixed games stay legal, immutable and bounded",()=>{
  let turns=0,wins=0;
  for(let run=0;run<9;run++){
    const g=E.createGame("gomoku3");
    for(const to of [96+run,112,126-run])E.move(g,g.current,{to});
    if(run%3===1)E.resign(g,1);
    while(g.phase==="playing"){
      const before=copy(g),a=AI.choose(E.snapshot(g),"easy",{budgetMs:3});assert(a);
      assert.deepEqual(g,before);assert(E.legal(g).some(m=>m.to===a.move.to));E.move(g,g.current,a.move);turns++;
      assert(g.moves.length<=227);
    }
    assert(g.winner===-1||[0,1,2].includes(g.winner));wins+=g.winner>=0;
  }
  assert(wins>0);console.log(JSON.stringify({games:9,moves:turns,wins}));
});
