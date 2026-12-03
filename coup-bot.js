"use strict";
// Information-set evaluation: this module receives only the acting seat's wire view.
// Beliefs are estimates, never knowledge of the server deck or opponents' cards.
const {responseHistory} = require("./coup-bot-responses");
const ROLES = ["Duke","Assassin","Captain","Ambassador","Contessa"];
const ROLE = {tax:"Duke",assassinate:"Assassin",steal:"Captain",exchange:"Ambassador"};
const BLOCK = {aid:["Duke"],assassinate:["Contessa"],steal:["Captain","Ambassador"]};
const COST = {coup:7,assassinate:3};
const clamp = (n,a=0,b=1) => Math.max(a,Math.min(b,n));
const copy = value => JSON.parse(JSON.stringify(value));
const liveCards = p => p.cards.filter(c=>!c.revealed);
const sum = xs => xs.reduce((a,b)=>a+b,0);
const sigmoid = n => n > 30 ? 1 : n < -30 ? 0 : 1/(1+Math.exp(-n));
const chooseN = (n,k) => k===0?1:k===1?n:k===2?n*(n-1)/2:0;
function combinations(items,n) {
  if(n===1) return items.map(x=>[x]);
  const result=[];for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++)result.push([items[i],items[j]]);return result;
}
function knowledge(view,viewer,privateKnowledge=true) {
  const counts=Object.fromEntries(ROLES.map(r=>[r,3])),known=new Set();
  const add=c=>{if(!c.role||known.has(c.id))return;known.add(c.id);counts[c.role]--;};
  for(const p of view.players) for(const c of p.cards) if(c.revealed||(privateKnowledge&&p.id===viewer)) add(c);
  if(privateKnowledge&&view.phase==="exchange"&&view.choice.playerId===viewer) for(const c of view.choice.choices||[])add(c);
  return counts;
}
function memories(view) {
  const result=view.players.map(()=>({claims:new Set(),claimCounts:new Map(),weights:new Map(),blocks:new Map(),ruledOut:new Set(),proofs:0,bluffs:0,challenges:0}));
  const lives=view.players.map(p=>liveCards(p).length);
  for(const entry of view.log||[])if(entry.event?.type==="loss")lives[entry.event.actor]++;
  for(const entry of view.log||[]) {
    const e=entry.event;if(!e||!result[e.actor])continue;
    const m=result[e.actor];
    if((e.type==="claim"||e.type==="block")&&e.role) {
      m.claims.add(e.role);m.claimCounts.set(e.role,(m.claimCounts.get(e.role)||0)+1);
      if(e.type==="block"){const key=e.action+":"+e.role;m.blocks.set(key,(m.blocks.get(key)||0)+1);}
      // A two-card defender can accept one assassination loss; a false
      // Contessa block instead risks both. That public choice is strong evidence.
      const weight=e.type==="block"&&e.role==="Contessa"&&lives[e.actor]===2?12:e.role==="Ambassador"?3:5;
      m.weights.set(e.role,Math.max(m.weights.get(e.role)||0,weight));
    }
    if(e.type==="proof"){m.claims.clear();m.claimCounts.clear();m.weights.clear();m.blocks.clear();m.ruledOut.clear();m.proofs++;}
    if(e.type==="exchange"){m.claims.clear();m.claimCounts.clear();m.weights.clear();m.blocks.clear();m.ruledOut.clear();}
    if(e.type==="bluff"){m.claims.delete(e.role);m.claimCounts.delete(e.role);m.weights.delete(e.role);for(const key of m.blocks.keys())if(key.endsWith(":"+e.role))m.blocks.delete(key);m.ruledOut.add(e.role);m.bluffs++;}
    if(e.type==="loss"){m.claims.delete(e.role);m.claimCounts.delete(e.role);m.weights.delete(e.role);for(const key of m.blocks.keys())if(key.endsWith(":"+e.role))m.blocks.delete(key);lives[e.actor]--;}
    if(e.type==="challenge")m.challenges++;
  }
  // Legacy saves have no event history, but the currently announced claim is public.
  const p=view.pending;
  if(p&&view.phase==="actionChallenge"&&ROLE[p.action])result[p.actorId].claims.add(ROLE[p.action]);
  if(p?.block&&view.phase==="blockChallenge")result[p.block.playerId].claims.add(p.block.role);
  return result;
}
function distribution(counts,n,memory,claim) {
  if(n===0)return [{hand:[],weight:1,p:1}];
  const U=sum(Object.values(counts)),den=chooseN(U,n),rows=[];
  if(!den)return [];
  const support=new Set(memory.claims);if(claim)support.add(claim);
  // Repeated claims do not multiply evidence; mutually exclusive one-card stories compete.
  const reliability=clamp((memory.proofs-memory.bluffs)*.22,-.45,.45);
  const lr=5+reliability;
  for(let i=0;i<ROLES.length;i++)for(let j=n===1?i:i;j<ROLES.length;j++) {
    if(n===1&&j!==i)continue;
    const hand=n===1?[ROLES[i]]:[ROLES[i],ROLES[j]];
    if(hand.some(role=>memory.ruledOut?.has(role)))continue;
    let weight=n===1?counts[hand[0]]:i===j?chooseN(counts[hand[0]],2):counts[hand[0]]*counts[hand[1]];
    if(weight<=0)continue;
    for(const role of support)weight*=hand.includes(role)?(memory.weights?.get(role)||lr):1;
    rows.push({hand,weight:weight/den});
  }
  const total=sum(rows.map(r=>r.weight));return rows.map(r=>({...r,p:r.weight/total}));
}
function analyze(view,actor) {
  const c=view.choice||{},pending=view.pending;
  const required=view.phase==="turn"?[view.current]:["lose","exchange"].includes(view.phase)?[c.playerId]:(c.eligible||[]).filter(i=>!(c.responded||[]).includes(i));
  if(view.phase==="over"||!required.includes(actor))return {candidates:[],beliefs:[],reason:"现在不需要这个座位操作 / Not a required actor"};
  const mine=liveCards(view.players[actor]).map(c=>c.role),memory=memories(view),responses=responseHistory(view);
  const counts=knowledge(view,actor),publicCounts=knowledge(view,actor,false);
  const base={players:view.players.map(p=>({id:p.id,life:liveCards(p).length,coins:p.coins})),mine:mine.slice(),knownCounts:{...counts}};
  const distributions=new Map();
  function dist(id,claim=null,publicOnly=false,life=base.players[id].life) {
    const key=id+":"+claim+":"+publicOnly+":"+life;
    if(!distributions.has(key)) distributions.set(key,distribution(publicOnly?publicCounts:counts,life,memory[id],claim));
    return distributions.get(key);
  }
  function probability(id,role,claim=null,publicOnly=false) {
    if(id===actor&&!publicOnly)return mine.includes(role)?1:0;
    return sum(dist(id,claim,publicOnly).filter(r=>r.hand.includes(role)).map(r=>r.p));
  }
  function anyRole(id,roles) {return sum(dist(id).filter(r=>r.hand.some(x=>roles.includes(x))).map(r=>r.p));}
  function handValue(s,hand) {
    const opponents=s.players.filter(p=>p.id!==actor&&p.life),me=s.players[actor];
    const rich=Math.max(0,...opponents.map(p=>p.coins));
    const assassinThreat=opponents.reduce((n,p)=>n+(p.coins>=3?1:0)*(.6+probability(p.id,"Assassin")),0);
    const stealThreat=Math.max(0,...opponents.map(p=>probability(p.id,"Captain")));
    const assassinationOpening=Math.max(0,...opponents.map(p=>1-probability(p.id,"Contessa")));
    const stealingOpening=Math.max(0,...opponents.filter(p=>p.coins>=2).map(p=>1-anyRole(p.id,["Captain","Ambassador"])));
    const values={Duke:me.coins<7?4:2.5,Captain:(rich>=2?3.6*stealingOpening:1)+3*stealThreat,
      Assassin:(me.coins>=3?4:1.8)*assassinationOpening,
      Contessa:1.2+Math.min(4,assassinThreat*1.6),Ambassador:1.25+5*stealThreat};
    const seen=new Set();return sum(hand.map(role=>{const value=values[role]*(seen.has(role)?.16:1);seen.add(role);return value;}));
  }
  function power(p){return (p.life===2?28:12)+Math.min(p.coins,7)*1.1+Math.min(Math.max(0,p.coins-7),3)*.3+(p.coins>=7?3:0);}
  function utility(s,viewer=actor) {
    const me=s.players[viewer],alive=s.players.filter(p=>p.life);
    if(!me.life)return -180;if(alive.length===1)return 180;
    // All candidate continuations finish the current action. In a duel the
    // next player can win with a coup before anyone gets another decision.
    if(alive.length===2) {
      const next=alive.slice().sort((a,b)=>
        ((a.id-view.current+s.players.length-1)%s.players.length)-
        ((b.id-view.current+s.players.length-1)%s.players.length))[0];
      const target=alive.find(p=>p.id!==next.id);
      if(next.coins>=7&&target.life===1)return next.id===viewer?180:-180;
    }
    const own=power(me)+(viewer===actor?handValue(s,s.mine)*.75:0);
    const opposition=alive.filter(p=>p.id!==viewer);
    const total=sum(opposition.map(power));
    // Keep intermediate positions on the same win-probability scale as
    // terminal wins/losses, rather than treating a possible win as a jackpot.
    let value=180*(2*own/(own+Math.max(1,total))-1);
    // Seven coins are an immediate threat, not simply seven interchangeable coins.
    for(const enemy of opposition) if(enemy.coins>=7) {
      const otherTargets=alive.filter(p=>p.id!==enemy.id);
      const threat=power(me)/sum(otherTargets.map(power));
      const distance=(enemy.id-viewer+s.players.length)%s.players.length;
      value-=(me.life===1?14:6)*threat/(1+distance*.18);
    }
    return clamp(value,-179,179);
  }
  function loss(s,id,roleIndex=null) {
    const out=copy(s),p=out.players[id];if(!p.life)return out;
    p.life--;if(!p.life){p.lostCoins=p.coins;p.coins=0;}
    if(id===actor) {
      if(roleIndex!==null)out.mine.splice(roleIndex,1);
      else if(out.mine.length) {
        let best=-Infinity,keep=[];
        for(let i=0;i<out.mine.length;i++) {
          const hand=out.mine.filter((_,j)=>j!==i),value=handValue(out,hand);
          if(value>best){best=value;keep=hand;}
        }out.mine=keep;
      }
    }return out;
  }
  function direct(s,p) {
    const out=copy(s),a=out.players[p.actorId],t=out.players[p.targetId];
    if(!a.life)return out;
    if(["income","aid","tax"].includes(p.action))a.coins+={income:1,aid:2,tax:3}[p.action];
    if(p.action==="steal"&&t){const n=Math.min(2,t.life?t.coins:t.lostCoins||0);a.coins+=n;if(t.life)t.coins-=n;else t.lostCoins=0;}
    if(["coup","assassinate"].includes(p.action)&&t?.life)return loss(out,t.id);
    return out;
  }
  function directValue(s,p,viewer=actor) {
    if(p.action!=="exchange"||p.actorId!==actor)return utility(direct(s,p),viewer);
    const hands=distribution(s.knownCounts,2,{claims:new Set(),proofs:0,bluffs:0},null);
    return sum(hands.map(row=>{
      const pool=[...s.mine,...row.hand];
      const best=Math.max(...combinations(pool,s.mine.length).map(hand=>utility({...s,mine:hand},viewer)));
      return row.p*best;
    }));
  }
  function proofValue(s,role,evaluate) {
    // A successful proof replaces the displayed card, so future protection and
    // earning power must be averaged over its replacement, not kept for free.
    const index=s.mine.indexOf(role);if(index<0)return evaluate(s);
    const pool={...s.knownCounts};pool[role]++;
    const total=sum(Object.values(pool));
    return sum(ROLES.map(next=>{
      if(pool[next]<=0)return 0;
      const after=copy(s);after.mine[index]=next;
      after.knownCounts[role]++;after.knownCounts[next]--;
      return pool[next]/total*evaluate(after);
    }));
  }
  function defenseValue(s,p,id) {
    const directResult=utility(direct(s,p),id),roles=BLOCK[p.action];
    if(!s.players[id].life||!roles||p.action==="aid"||p.targetId!==id)return directResult;
    const states=id===actor?[{hand:s.mine,p:1}]:dist(id,null,false,s.players[id].life);
    // Compare the actual next decision: accept, make a truthful block, or
    // bluff a block. The latter has the full exposure + original-action cost.
    const risks=roles.map(role=>claimRisk(s,id,role,p,true));
    return sum(states.map(row=>{
      const options=roles.map((role,i)=>{
        const risk=risks[i],truth=row.hand.includes(role);
        return risk.none*utility(s,id)+sum(risk.outcomes.map(x=>x.p*utility(truth?loss(s,x.id):direct(loss(s,id),p),id)));
      });
      return row.p*Math.max(directResult,...options);
    }));
  }
  function claimRisk(s,claimant,role,p,isBlock=false,excluded=[],claimMemory=memory[claimant]) {
    const guesses=[];
    for(const observer of s.players.filter(x=>x.life&&x.id!==claimant&&!excluded.includes(x.id))) {
      const id=observer.id,truth=id===actor
        ?sum(distribution(s.knownCounts,s.players[claimant].life,claimMemory,role).filter(row=>row.hand.includes(role)).map(row=>row.p))
        :sum(distribution(publicCounts,s.players[claimant].life,claimMemory,role).filter(row=>row.hand.includes(role)).map(row=>row.p));
      const pass=isBlock?utility(s,id):defenseValue(s,p,id);
      let caught=loss(s,claimant);
      if(!isBlock)caught.players[claimant].coins+=caught.players[claimant].life?(COST[p.action]||0):0;
      else caught=direct(caught,p);
      const failed=loss(s,id);
      const failedValue=isBlock?utility(failed,id):defenseValue(failed,p,id);
      const delta=(1-truth)*utility(caught,id)+truth*failedValue-pass;
      // Model uncertainty about an opponent's response, not a random action rule.
      const observed=responses[id][isBlock?"block":"action"];
      // A uniform Beta prior keeps an unseen opponent uncertain. Completed
      // public windows update their personal challenge/pass tendency.
      const tendency=(observed.challenges+1)/(observed.challenges+observed.passes+2);
      const stakes=Math.max(6,(Math.abs(utility(caught,id)-pass)+Math.abs(failedValue-pass))*.18);
      let q=sigmoid(delta/stakes+Math.log(tendency/(1-tendency)));
      const publicUsed=3-publicCounts[role];
      const hard=id===actor?(s.knownCounts[role]===0?1:0)
        :sum(dist(id,null,false,s.players[id].life).filter(row=>publicUsed+row.hand.filter(r=>r===role).length>=3).map(row=>row.p));
      q=Math.max(hard,q);
      if(publicCounts[role]===0||memory[claimant].ruledOut.has(role))q=1;
      guesses.push({id,q:clamp(q)});
    }
    let remaining=1;const outcomes=[];
    for(const item of guesses){outcomes.push({id:item.id,p:remaining*item.q});remaining*=1-item.q;}
    return {none:remaining,outcomes};
  }
  function blockOwnValue(s,p,role) {
    const risk=claimRisk(s,actor,role,p,true),truth=s.mine.includes(role);
    const caught=direct(loss(s,actor),p);
    return risk.none*utility(s)+sum(risk.outcomes.map(x=>x.p*(truth?proofValue(loss(s,x.id),role,utility):utility(caught))));
  }
  function blockAssessment(s,p,blocker,roles,observedRole=null) {
    // Condition the observed block on the defender's incentives. In particular,
    // a two-influence assassination target risks both cards by a false block;
    // a last-influence target has nothing more to lose by trying it.
    const priorMemory={...memory[blocker],claims:new Set(memory[blocker].claims),weights:new Map(memory[blocker].weights)};
    if(observedRole&&(memory[blocker].claimCounts.get(observedRole)||0)<=1){priorMemory.claims.delete(observedRole);priorMemory.weights.delete(observedRole);}
    const rows=distribution(s.knownCounts,s.players[blocker].life,priorMemory,null);
    const held=sum(rows.filter(row=>row.hand.some(role=>roles.includes(role))).map(row=>row.p));
    const role=observedRole||roles.slice().sort((a,b)=>probability(blocker,b)-probability(blocker,a))[0];
    const risk=claimRisk(s,blocker,role,p,true,[],priorMemory);
    const passed=utility(direct(s,p),blocker),blocked=utility(s,blocker);
    const caught=utility(direct(loss(s,blocker),p),blocker),gain=blocked-passed;
    const delta=risk.none*gain+(1-risk.none)*(caught-passed);
    const uncertainty=Math.max(2,Math.abs(caught-passed)*.12);
    const bluff=gain<=0?0:caught>=passed-1e-9?1:sigmoid(delta/uncertainty);
    const naturalOccurs=held+(1-held)*bluff;
    const repeated=roles.some(r=>(memory[blocker].blocks.get(p.action+":"+r)||0)>(observedRole===r?1:0)&&publicCounts[r]>0&&!memory[blocker].ruledOut.has(r));
    // An unchanged hand that already stopped this attack can repeat the same
    // defense, true or false. Do not pay again merely hoping it will not block.
    const occurs=!observedRole&&repeated&&p.action!=="aid"?1:naturalOccurs;
    return {occurs,truth:naturalOccurs>0?held/naturalOccurs:0,held,bluff};
  }
  function opponentBlock(s,p,blocker,roles) {
    const {occurs,truth}=blockAssessment(s,p,blocker,roles);
    if(occurs<=0)return {occurs:0,value:directValue(s,p)};
    const pass=utility(s),exposed=directValue(loss(s,blocker),p),failed=utility(loss(s,actor));
    return {occurs,value:Math.max(pass,(1-truth)*exposed+truth*failed)};
  }
  function effectValue(s,p) {
    if(!s.players[p.actorId].life)return utility(s);
    const roles=BLOCK[p.action];
    if(!roles||p.targetId!==null&&p.targetId!==undefined&&!s.players[p.targetId].life)return directValue(s,p);
    if(p.action!=="aid"&&p.targetId===actor) {
      return Math.max(directValue(s,p),...roles.map(role=>blockOwnValue(s,p,role)));
    }
    const blockers=p.action==="aid"?s.players.filter(x=>x.life&&x.id!==p.actorId).map(x=>x.id):[p.targetId];
    let remaining=1,value=0;
    for(const blocker of blockers) {
      if(blocker===actor) {
        const pass=directValue(s,p),block=Math.max(...roles.map(role=>blockOwnValue(s,p,role)));
        return value+remaining*Math.max(pass,block);
      }
      const result=opponentBlock(s,p,blocker,roles);
      value+=remaining*result.occurs*result.value;remaining*=1-result.occurs;
    }return value+remaining*directValue(s,p);
  }
  const candidates=[];
  const add=(action,score,reasons,details={})=>{if(Number.isFinite(score))candidates.push({action,score,reasons,...details});};
  const pct=p=>Math.round(100*p)+"%";
  if(view.phase==="lose") {
    const latest=[...(view.log||[])].reverse().find(entry=>entry.event)?.event;
    const assassinationContinues=pending?.action==="assassinate"&&pending.targetId===actor&&
      latest?.type==="proof"&&latest.claimType==="action"&&latest.role==="Assassin"&&
      latest.actor===pending.actorId&&latest.target===actor&&latest.turn===view.turn;
    for(const [i,card] of liveCards(view.players[actor]).entries()) {
      const after=loss(base,actor,i);
      add({type:"lose",cardId:card.id},assassinationContinues?effectValue(after,pending):utility(after),
        [assassinationContinues?"质疑刺客失败后，原暗杀仍会继续；比较剩余身份是否能保命反制。":"比较失去这张牌之后剩余身份的防守、赚钱和攻击能力。",
         "优先保留当前局面更有用的组合，重复身份不会重复提供收益。"]);
    }
  } else if(view.phase==="exchange") {
    for(const cards of combinations(c.choices,c.keepCount))add({type:"exchange",cardIds:cards.map(x=>x.id)},utility({...base,mine:cards.map(x=>x.role)}),
      ["按完整留牌组合比较收益；考虑金币、对手财富及暗杀威胁。","同身份重复牌只保留较低的备用价值。"]);
  } else if(view.phase==="block") {
    add({type:"pass"},directValue(base,pending),["接受原行动的实际金币或影响力损失，与反制风险比较。"]);
    for(const role of c.roles) {
      const truth=mine.includes(role),risk=claimRisk(base,actor,role,pending,true);
      add({type:"block",role},blockOwnValue(base,pending,role),
        [truth?"持有有效反制身份，受到质疑也能证明。":"没有该身份；仅当诈唬的生存或经济收益值得暴露风险时反制。",
         "估计被质疑概率 "+pct(1-risk.none)+"；若被揭穿，会继续结算原行动。"],{truthful:truth,challengeRisk:1-risk.none});
    }
  } else if(["actionChallenge","blockChallenge"].includes(view.phase)) {
    const isBlock=view.phase==="blockChallenge",claimant=isBlock?pending.block.playerId:pending.actorId,role=isBlock?pending.block.role:ROLE[pending.action];
    const truth=isBlock?blockAssessment(base,pending,claimant,[role],role).truth:probability(claimant,role,role);
    const pass=isBlock?utility(base):effectValue(base,pending);
    let caught=loss(base,claimant);
    if(!isBlock)caught.players[claimant].coins+=caught.players[claimant].life?(COST[pending.action]||0):0;
    const won=isBlock?directValue(caught,pending):utility(caught);
    const failed=isBlock?utility(loss(base,actor)):effectValue(loss(base,actor),pending);
    add({type:"pass"},pass,["放行后评估原行动或反制；保留自己的影响力。","仍可在下一步使用合法反制，无须现在冒险。"]);
    add({type:"challenge"},(1-truth)*won+truth*failed,
      [truth===0?(memory[claimant].ruledOut.has(role)?"对方此前已被揭穿没有该身份，之后没有证明换牌或交换；当前声明不可能成立。":"自己手牌与公开弃牌已涵盖该角色全部三张，声明不可能成立。"):"由剩余牌数和公开声明估计该身份为真的概率 "+pct(truth)+"。",
       "同时计算质疑成功、失败及原行动继续的后果；暗杀可能连续损失两张。"],{truthProbability:truth});
  } else {
    const actions=view.legalActions||[],targets=base.players.filter(p=>p.life&&p.id!==actor);
    for(const action of actions) for(const target of ["coup","assassinate","steal"].includes(action)?targets:[null]) {
      if(action==="steal"&&target.coins===0)continue;
      const p={action,actorId:actor,targetId:target?.id??null},s=copy(base);
      s.players[actor].coins-=COST[action]||0;
      let score=effectValue(s,p),risk={none:1,outcomes:[]},truth=true;
      const role=ROLE[action];
      if(role) {
        truth=mine.includes(role);risk=claimRisk(s,actor,role,p);
        let caught=loss(s,actor);if(caught.players[actor].life)caught.players[actor].coins+=COST[action]||0;
        score=risk.none*score+sum(risk.outcomes.map(x=>x.p*(truth?proofValue(loss(s,x.id),role,after=>effectValue(after,p)):utility(caught))));
      }
      const reasons=[
        action==="coup"?"支付 7 金币，保证目标失去一张；与更便宜但可被反制的行动比较。":
        action==="exchange"?"比较抽两张后最佳留牌组合的期望价值与本回合其他行动。":
        action==="steal"?"同时增加自己的金币并延缓目标达到暗杀或政变门槛。":
        action==="assassinate"?"计算 3 金币成本、女伯爵反制和质疑风险，优先减少危险对手的影响力。":
        "比较本回合获币价值、反制风险与下一轮可执行的攻击。",
        role?(truth?"有真实身份支撑；质疑者可能损失影响力。":"这次是诈唬；估计被质疑概率 "+pct(1-risk.none)+"，失败会失去影响力。"):"依据公开金币和影响力选择行动。",
        target?"逐个比较存活目标的影响力、金币和对自己的威胁。":"保留影响力与积累金币的价值一并计算。"
      ];
      // Prefer the certain win over a nominally equal speculative terminal branch.
      if(action==="coup"&&targets.length===1&&target.life===1)score=181;
      add({type:"action",action,...(target?{targetId:target.id}:{})},score,reasons,{truthful:truth,challengeRisk:1-risk.none});
    }
  }
  candidates.sort((a,b)=>b.score-a.score);
  return {candidates,beliefs:view.players.filter(p=>p.id!==actor&&!p.eliminated).map(p=>({id:p.id,roles:Object.fromEntries(ROLES.map(role=>[role,probability(p.id,role)]))})),
    baseline:utility(base),information:"Own hidden cards and public information only"};
}
function choose(view,actor,rng=Math.random) {
  const {candidates}=analyze(view,actor);if(!candidates.length)return null;
  const best=candidates[0].score;
  // Mixing is restricted to near-equivalent evaluations. Losing lines never
  // become eligible merely to force some bluffing or an arbitrary challenge rate.
  const window=.55,eligible=candidates.filter(c=>c.score>=best-window&&(best<=-180||c.score>-180));
  if(eligible.length===1)return copy(eligible[0].action);
  const weights=eligible.map(c=>Math.exp((c.score-best)/.25));
  let r=clamp(Number(rng())||0,0,.999999999)*sum(weights);
  for(let i=0;i<eligible.length;i++){r-=weights[i];if(r<0)return copy(eligible[i].action);}
  return copy(eligible[eligible.length-1].action);
}
module.exports={analyze,choose};
