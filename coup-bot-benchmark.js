"use strict";
const path = require("node:path");
const base = process.env.COUP_TEST_ROOT || __dirname;
const E = require(path.join(base, "coup-engine"));
const { publicGame, requiredActors, ACTIONS } = E;
const activeCards = p => p.cards.filter(c => !c.revealed);
function legacyBotAction(game, actorId, rng = Math.random) {
  if (!requiredActors(game).includes(actorId)) return null;
  const g = publicGame(game, actorId), me = g.players[actorId], hand = activeCards(me), has = role => hand.some(c => c.role === role);
  const roll = () => { const n = Number(rng()); return Number.isFinite(n) ? Math.max(0, Math.min(.999999, n)) : .5; };
  const visibleCount = role => g.players.flatMap(p => p.cards).filter(c => c.role === role).length;
  const value = c => ({ Duke: me.coins < 7 ? 5 : 3, Assassin: me.coins >= 3 ? 4 : 2, Captain: 3.5, Ambassador: 1, Contessa: 3 })[c.role];
  if (g.phase === "lose") return { type: "lose", cardId: hand.slice().sort((a, b) => value(a) - value(b))[0].id };
  if (g.phase === "exchange") {
    const pool = g.choice.choices.slice(), kept = [];
    while (kept.length < g.choice.keepCount) { pool.sort((a, b) => (value(b) - (kept.some(c => c.role === b.role) ? 3 : 0)) - (value(a) - (kept.some(c => c.role === a.role) ? 3 : 0))); kept.push(pool.shift()); }
    return { type: "exchange", cardIds: kept.map(c => c.id) };
  }
  if (g.phase === "block") {
    const truthful = g.choice.roles.find(has);
    if (truthful) return { type: "block", role: truthful };
    const chance = g.pending.action === "assassinate" && hand.length === 1 ? .8 : .1;
    return roll() < chance ? { type: "block", role: g.choice.roles[0] } : { type: "pass" };
  }
  if (g.phase === "actionChallenge" || g.phase === "blockChallenge") {
    const role = g.phase === "blockChallenge" ? g.pending.block.role : ACTIONS[g.pending.action].role;
    const lethal = g.pending.action === "assassinate" && g.pending.targetId === actorId && hand.length === 1 && !has("Contessa");
    return { type: visibleCount(role) >= 3 || roll() < (lethal ? .35 : .065) ? "challenge" : "pass" };
  }
  const opponents = g.players.filter(p => !p.eliminated && p.id !== actorId);
  const target = opponents.slice().sort((a, b) => activeCards(b).length * 4 + b.coins - activeCards(a).length * 4 - a.coins)[0];
  if (me.coins >= 7) return { type: "action", action: "coup", targetId: target.id };
  if (me.coins >= 3 && has("Assassin") && roll() < .8) return { type: "action", action: "assassinate", targetId: target.id };
  if (has("Duke") || roll() < .23) return { type: "action", action: "tax" };
  const rich = opponents.slice().sort((a, b) => b.coins - a.coins)[0];
  if (has("Captain") && rich.coins >= 2) return { type: "action", action: "steal", targetId: rich.id };
  if (has("Ambassador") && roll() < .08) return { type: "action", action: "exchange" };
  return { type: "action", action: roll() < .5 ? "aid" : "income" };
}

function seedRandom(seed) { return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }; }
const seedCount = Math.max(1, Math.min(64, Number(process.env.COUP_BENCH_SEEDS) || 8));
const seedOffset = Math.max(0, Number(process.env.COUP_BENCH_SEED_OFFSET) || 0);
const playerCounts = process.env.COUP_BENCH_COUNTS ? process.env.COUP_BENCH_COUNTS.split(",").map(Number).filter(n => [2,3,4,5,6].includes(n)) : [2,3,4,5,6];
const results=[];
for(const count of playerCounts) {
  const out={players:count,games:0,newWins:0,newWinRate:0,equalSkillReference:1/count,turns:0,newTruthfulClaims:0,newBluffs:0,newChallenges:0,steps:0,maxGameSteps:0,maxTurns:0};
  const started=performance.now();
  for(let seed=seedOffset;seed<seedOffset+seedCount;seed++) for(let seat=0;seat<count;seat++) {
    const g=E.createGame(Array.from({length:count},(_,i)=>i===seat?"New":"Old "+i),{seed:56731+seed*37});
    const rngs=Array.from({length:count},(_,i)=>seedRandom(8921+seed*193+i*11));
    let move=0;
    while(g.phase!=="over"&&move++<1600) {
      const actor=E.requiredActors(g)[0], a=(actor===seat?E.chooseBotAction:legacyBotAction)(g,actor,rngs[actor]);
      if(!a) throw Error("No action");
      if(actor===seat) {
        const role=a.type==="block"?a.role:a.type==="action"?ACTIONS[a.action]?.role:null;
        if(role) activeCards(g.players[actor]).some(c=>c.role===role)?out.newTruthfulClaims++:out.newBluffs++;
        out.newChallenges+=a.type==="challenge";
      }
      E.act(g,actor,a);
    }
    if(g.phase!=="over") throw Error("Unfinished game");
    out.games++;out.newWins+=g.winner===seat;out.turns+=g.turn;out.steps+=move;out.maxGameSteps=Math.max(out.maxGameSteps,move);out.maxTurns=Math.max(out.maxTurns,g.turn);
  }
  out.newWinRate=out.newWins/out.games;out.meanTurns=out.turns/out.games;out.meanGameSteps=out.steps/out.games;out.elapsedMs=performance.now()-started;results.push(out);
}
console.log(JSON.stringify({comparison:"One upgraded bot against legacy bots; seats rotated over fixed deal seeds. Descriptive, not a strength guarantee.",seedCount,seedOffset,results},null,2));
