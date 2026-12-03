"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), path = require("node:path");
const base = process.env.COUP_TEST_ROOT || __dirname;
const E = require(path.join(base, "coup-engine"));
const B = require(path.join(base, "coup-bot"));
const copy = value => JSON.parse(JSON.stringify(value));
function game(hands, coins = []) {
  const g = E.createGame(hands.map((_, i) => "Player " + i), { seed: 46 });
  const all = [...g.deck, ...g.players.flatMap(p => p.cards)];
  for (let i = 0; i < hands.length; i++) {
    g.players[i].cards = hands[i].map(role => {
      const at = all.findIndex(c => c.role === role); assert(at >= 0, "fixture has too many " + role);
      return all.splice(at, 1)[0];
    });
    if (coins[i] !== undefined) g.players[i].coins = coins[i];
  }
  g.deck = all; E.validateRestore(g); return g;
}
function reveal(g, player, slot) { g.players[player].cards[slot].revealed = true; E.validateRestore(g); }
function act(g, who, action) { E.act(g, who, action); E.validateRestore(g); }
function passAll(g) {
  const phase = g.phase;
  while (g.phase === phase && ["actionChallenge", "block", "blockChallenge"].includes(phase)) act(g, E.requiredActors(g)[0], { type: "pass" });
}
const view = (g, actor) => E.publicGame(g, actor);
const analyze = (g, actor) => B.analyze(view(g, actor), actor);
const choose = (g, actor, n = .5) => B.choose(view(g, actor), actor, () => n);
function candidate(report, predicate) {
  const c = report.candidates.find(c => predicate(c.action)); assert(c, "missing candidate: " + JSON.stringify(report)); return c;
}
function seedRandom(seed) { return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }; }

test("Coup bot: a publicly impossible role claim is challenged", () => {
  const g = game([["Captain", "Contessa"], ["Duke", "Duke"], ["Duke", "Ambassador"]]);
  reveal(g, 2, 0);
  act(g, 0, { type: "action", action: "tax" });
  for (const r of [0, .25, .5, .999]) assert.equal(choose(g, 1, r).type, "challenge");
  const a = analyze(g, 1);
  assert(candidate(a, x => x.type === "challenge").score > candidate(a, x => x.type === "pass").score);
});

test("Coup bot: known Contessa defense avoids gambling two influence on an unproven Assassin", () => {
  const g = game([["Assassin", "Captain"], ["Duke", "Contessa"], ["Ambassador", "Duke"]], [3, 2, 2]);
  act(g, 0, { type: "action", action: "assassinate", targetId: 1 });
  assert.equal(choose(g, 1).type, "pass", "keep the safe Contessa block rather than risking a failed challenge");
  passAll(g); assert.equal(g.phase, "block");
  for (const r of [0, .5, .999]) assert.deepEqual(choose(g, 1, r), { type: "block", role: "Contessa" });
});

test("Coup bot: unknown Assassin is not challenged just because a random roll is low", () => {
  const g = game([["Assassin", "Captain"], ["Duke", "Ambassador"], ["Duke", "Contessa"]], [3, 2, 2]);
  act(g, 0, { type: "action", action: "assassinate", targetId: 1 });
  const a = analyze(g, 1);
  assert(candidate(a, x => x.type === "pass").score > candidate(a, x => x.type === "challenge").score,
    "with two influence, avoid an unsupported challenge that can cost both");
  assert.equal(choose(g, 1, 0).type, "pass");
});

test("Coup bot: a last-influence assassination target bluffs a block rather than accepting certain death", () => {
  const g = game([["Assassin", "Captain"], ["Duke", "Ambassador"], ["Duke", "Contessa"]], [3, 2, 2]);
  reveal(g, 1, 1);
  act(g, 0, { type: "action", action: "assassinate", targetId: 1 }); passAll(g);
  for (const r of [0, .5, .999]) assert.deepEqual(choose(g, 1, r), { type: "block", role: "Contessa" });
});

test("Coup bot: a real steal blocker uses the free defense", () => {
  const g = game([["Captain", "Duke"], ["Ambassador", "Contessa"], ["Duke", "Assassin"]], [2, 6, 2]);
  act(g, 0, { type: "action", action: "steal", targetId: 1 }); passAll(g);
  assert.deepEqual(choose(g, 1), { type: "block", role: "Ambassador" });
});

test("Coup bot: do not gamble your last influence over an ordinary third-party tax claim", () => {
  const g = game([["Duke", "Captain"], ["Assassin", "Ambassador"], ["Contessa", "Duke"], ["Captain", "Contessa"]], [2, 2, 2, 2]);
  reveal(g, 1, 1);
  act(g, 0, { type: "action", action: "tax" });
  for (const r of [0, .5, .999]) assert.equal(choose(g, 1, r).type, "pass");
});

test("Coup bot: a guaranteed winning coup beats every bluff or economy move", () => {
  const g = game([["Assassin", "Duke"], ["Contessa", "Captain"]], [7, 2]);
  reveal(g, 1, 1);
  for (const r of [0, .5, .999]) assert.deepEqual(choose(g, 0, r), { type: "action", action: "coup", targetId: 1 });
  act(g, 0, choose(g, 0)); act(g, 1, { type: "lose", cardId: g.players[1].cards.find(c => !c.revealed).id });
  assert.equal(g.winner, 0);
});

test("Coup bot: mandatory coup at ten coins and no empty-target stealing", () => {
  const g = game([["Captain", "Duke"], ["Assassin", "Contessa"], ["Duke", "Ambassador"]], [10, 0, 0]);
  for (const r of [0, .5, .999]) assert.equal(choose(g, 0, r).action, "coup");
  g.players[0].coins = 2;
  for (const r of [0, .2, .5, .8, .999]) assert.notEqual(choose(g, 0, r).action, "steal");
});

test("Coup bot: exchange choices keep useful role diversity and preserve the exact influence count", () => {
  const g = game([["Duke", "Duke"], ["Assassin", "Contessa"], ["Ambassador", "Captain"]], [2, 2, 2]);
  const take = role => { const i = g.deck.findIndex(c => c.role === role); const c = g.deck.splice(i, 1)[0]; g.deck.push(c); };
  take("Contessa"); take("Captain");
  act(g, 0, { type: "action", action: "exchange" }); passAll(g);
  assert.equal(g.phase, "exchange");
  for (const c of analyze(g, 0).candidates) {
    assert(Number.isFinite(c.score));
    assert(Array.isArray(c.reasons) && c.reasons.length && c.reasons.every(r => typeof r === "string" && r.trim().length > 5));
    assert.doesNotThrow(() => E.act(copy(g), 0, c.action));
  }
  const a = choose(g, 0); assert.equal(a.type, "exchange"); assert.equal(a.cardIds.length, 2);
  const selected = a.cardIds.map(id => g.choice.choices.find(c => c.id === id).role);
  assert.equal(new Set(selected).size, 2, "a duplicate Duke adds no new action or defense");
  act(g, 0, a);
});

test("Coup bot: every evaluated legal choice has finite utility and a concrete reason", () => {
  const g = game([["Captain", "Duke"], ["Assassin", "Contessa"], ["Duke", "Ambassador"]], [7, 6, 1]);
  for (const who of [0]) {
    const a = analyze(g, who); assert(a.candidates.length);
    for (const c of a.candidates) {
      assert(Number.isFinite(c.score), JSON.stringify(c));
      assert(Array.isArray(c.reasons) && c.reasons.length && c.reasons.every(x => typeof x === "string" && x.trim().length > 5));
      assert.doesNotThrow(() => E.act(copy(g), who, c.action), "every candidate must be a legal move");
    }
    const chosen = choose(g, who);
    assert(a.candidates.some(c => JSON.stringify(c.action) === JSON.stringify(chosen)));
  }
});

test("Coup bot: analysis and selection do not mutate live state or private view", () => {
  const g = game([["Captain", "Duke"], ["Assassin", "Contessa"], ["Duke", "Ambassador"]], [4, 6, 1]);
  const before = copy(g), v = view(g, 0), originalView = copy(v);
  B.analyze(v, 0); B.choose(v, 0, () => .3); E.chooseBotAction(g, 0, () => .3);
  assert.deepEqual(v, originalView); assert.deepEqual(g, before);
});

test("Coup bot: opponent hidden roles, court order and RNG cannot influence the decision", () => {
  const g = game([["Captain", "Duke"], ["Assassin", "Contessa"], ["Duke", "Ambassador"]], [4, 6, 1]);
  const altered = copy(g);
  const hidden = [...altered.players.slice(1).flatMap(p => p.cards), ...altered.deck];
  const roles = hidden.map(c => c.role).reverse(); hidden.forEach((c, i) => c.role = roles[i]); altered.deck.reverse(); altered.rng = (altered.rng ^ 123456) >>> 0;
  E.validateRestore(altered);
  assert.deepEqual(view(g, 0), view(altered, 0));
  assert.deepEqual(analyze(g, 0), analyze(altered, 0));
  for (const r of [0, .3, .6, .999]) assert.deepEqual(E.chooseBotAction(g, 0, () => r), E.chooseBotAction(altered, 0, () => r));
});

test("Coup bot: 120 complete games remain legal, bounded and restorable with mixed truthful and bluffing play", { timeout: 120000 }, () => {
  let truthful = 0, bluffs = 0, blocks = 0, challenges = 0, steps = 0;
  const checkedPhases = new Set();
  let maxGameSteps = 0, maxGameTurns = 0, decisionMs = 0, maxDecisionMs = 0;
  const started = performance.now(), byPlayers = {};
  for (let run = 0; run < 120; run++) {
    const n = 2 + run % 5, g = E.createGame(Array.from({ length: n }, (_, i) => "Bot " + i), { seed: 7831 + run });
    const rng = seedRandom(923 + run * 63);
    const group = byPlayers[n] ||= { games: 0, steps: 0, decisionMs: 0, maxDecisionMs: 0, maxGameSteps: 0 };
    let move = 0;
    while (g.phase !== "over" && move++ < 1200) {
      const actor = E.requiredActors(g)[0], decisionStarted = performance.now(), a = E.chooseBotAction(g, actor, rng);
      const elapsed = performance.now() - decisionStarted; decisionMs += elapsed; maxDecisionMs = Math.max(maxDecisionMs, elapsed);
      group.steps++; group.decisionMs += elapsed; group.maxDecisionMs = Math.max(group.maxDecisionMs, elapsed);
      assert(a, "required actor must have a decision");
      if (!checkedPhases.has(g.phase)) {
        const report = analyze(g, actor);
        assert(report.candidates.length, "required actor needs analyzed choices");
        for (const c of report.candidates) {
          assert(Number.isFinite(c.score));
          assert(Array.isArray(c.reasons) && c.reasons.length && c.reasons.every(r => typeof r === "string" && r.trim().length > 5), "concrete reasons are needed in " + g.phase);
          assert.doesNotThrow(() => E.act(copy(g), actor, c.action), "illegal candidate in " + g.phase);
        }
        checkedPhases.add(g.phase);
      }
      const role = a.type === "block" ? a.role : a.type === "action" ? E.ACTIONS[a.action]?.role : null;
      if (role) g.players[actor].cards.some(c => !c.revealed && c.role === role) ? truthful++ : bluffs++;
      blocks += a.type === "block"; challenges += a.type === "challenge";
      act(g, actor, a); steps++;
      if (move % 11 === 0) assert.equal(E.validateRestore(copy(g)), true);
    }
    maxGameSteps = Math.max(maxGameSteps, move); maxGameTurns = Math.max(maxGameTurns, g.turn);
    group.games++; group.maxGameSteps = Math.max(group.maxGameSteps, move);
    assert.equal(g.phase, "over", "game " + run + " did not finish");
    assert(Number.isInteger(g.winner));
  }
  assert(truthful > 0 && bluffs > 0, "sample games should include both true claims and beneficial bluffs");
  assert(blocks > 0 && challenges > 0, "bots should exercise defensive decisions");
  for (const phase of ["turn", "actionChallenge", "block", "blockChallenge", "lose"]) assert(checkedPhases.has(phase), "expected simulation coverage of " + phase);
  for (const group of Object.values(byPlayers)) group.meanDecisionMs = group.decisionMs / group.steps;
  console.log(JSON.stringify({ byPlayers, games: 120, steps, meanGameSteps: steps / 120, maxGameSteps, maxGameTurns, elapsedMs: performance.now() - started, meanDecisionMs: decisionMs / steps, maxDecisionMs, truthfulClaims: truthful, bluffClaims: bluffs, blocks, challenges }));
});


function repeatCaughtTax(afterExchange = false) {
  const g = game([["Captain", "Contessa"], ["Duke", "Assassin"], ["Ambassador", "Captain"]], [2, 2, 2]);
  act(g, 0, { type: "action", action: "tax" });
  act(g, 1, { type: "challenge" });
  act(g, 0, { type: "lose", cardId: g.players[0].cards.find(c => c.role === "Contessa").id });
  act(g, 1, { type: "action", action: "income" });
  act(g, 2, { type: "action", action: "income" });
  if (afterExchange === "proof") {
    act(g, 0, { type: "action", action: "steal", targetId: 1 });
    act(g, 1, { type: "challenge" });
    act(g, 1, { type: "lose", cardId: g.players[1].cards.find(c => !c.revealed && c.role === "Assassin").id });
    passAll(g);
    act(g, 1, { type: "action", action: "income" });
    act(g, 2, { type: "action", action: "income" });
  } else if (afterExchange) {
    const i = g.deck.findIndex(c => c.role === "Duke"); g.deck.push(...g.deck.splice(i, 1));
    act(g, 0, { type: "action", action: "exchange" }); passAll(g);
    act(g, 0, { type: "exchange", cardIds: [g.choice.choices.find(c => c.role === "Duke").id] });
    act(g, 1, { type: "action", action: "income" });
    act(g, 2, { type: "action", action: "income" });
  }
  act(g, 0, { type: "action", action: "tax" });
  return g;
}
test("Coup bot: a caught role bluff stays impossible until that player can change cards", () => {
  const g = repeatCaughtTax();
  for (const r of [0, .5, .999]) assert.equal(choose(g, 1, r).type, "challenge");
});
test("Coup bot: a completed exchange removes certainty from an earlier caught bluff", () => {
  const before = analyze(repeatCaughtTax(), 1), after = analyze(repeatCaughtTax(true), 1);
  const beforeChallenge = candidate(before, x => x.type === "challenge"), afterChallenge = candidate(after, x => x.type === "challenge");
  assert.equal(beforeChallenge.truthProbability, 0, "a caught bluff is still impossible before a hand change");
  assert(afterChallenge.truthProbability > 0 && afterChallenge.truthProbability < 1, "new unknown cards invalidate the old certainty without revealing the actual replacement");
});

test("Coup bot: bluffing changes with the personal cost of being caught", () => {
  const safe = game([["Ambassador", "Contessa"], ["Captain", "Assassin"], ["Duke", "Contessa"]], [2, 2, 2]);
  const fragile = copy(safe); reveal(fragile, 0, 0);
  const high = analyze(safe, 0), low = analyze(fragile, 0);
  const score = (r, action) => candidate(r, a => a.type === "action" && a.action === action).score;
  assert(score(high, "tax") - score(high, "income") > score(low, "tax") - score(low, "income"), "the relative cost of a bluff must rise when exposure becomes elimination");
  assert(score(low, "tax") < score(low, "income"), "the same bluff cannot ignore that exposure is now elimination");
  assert.equal(choose(fragile, 0).action, "income");
  const honest = game([["Duke", "Contessa"], ["Captain", "Assassin"], ["Ambassador", "Contessa"]], [2, 2, 2]);
  reveal(honest, 0, 1);
  assert.equal(choose(honest, 0).action, "tax", "a true Duke need not avoid the action merely for having one influence");
});
test("Coup bot: remove the imminent coup threat, independent of fixed seat order", () => {
  for (const dangerous of [1, 2]) {
    const coins = [7, 1, 1]; coins[dangerous] = 9;
    const g = game([["Ambassador", "Contessa"], ["Captain", "Assassin"], ["Duke", "Contessa"]], coins);
    reveal(g, 1, 0); reveal(g, 2, 0);
    for (const r of [0, .5, .999]) assert.deepEqual(choose(g, 0, r), { type: "action", action: "coup", targetId: dangerous });
  }
});
test("Coup bot: a forced coup compares future threats when influence counts tie", () => {
  for (const dangerous of [1, 2]) {
    const coins = [10, 1, 1]; coins[dangerous] = 9;
    const g = game([["Ambassador", "Contessa"], ["Captain", "Assassin"], ["Duke", "Contessa"]], coins);
    assert.deepEqual(choose(g, 0), { type: "action", action: "coup", targetId: dangerous });
  }
});

test("Coup bot: proving another role replaces a card and clears earlier denied-role certainty", () => {
  const before = analyze(repeatCaughtTax(), 1), after = analyze(repeatCaughtTax("proof"), 1);
  assert.equal(candidate(before, a => a.type === "challenge").truthProbability, 0);
  const truth = candidate(after, a => a.type === "challenge").truthProbability;
  assert(truth > 0 && truth < 1, "proving Captain can replace it with Duke; the new identity remains unknown");
});
test("Coup bot: truncated public history does not retain a hidden global memory of an old bluff", () => {
  const g = repeatCaughtTax();
  assert.equal(candidate(analyze(g, 1), a => a.type === "challenge").truthProbability, 0);
  g.log = g.log.slice(-1); E.validateRestore(g);
  assert(candidate(analyze(g, 1), a => a.type === "challenge").truthProbability > 0);
});

test("Coup bot: exposing a last-influence steal blocker includes the stolen coins in the outcome", () => {
  const expectedValues = [];
  for (const targetCoins of [0, 2]) {
    const g = game([["Captain", "Captain"], ["Duke", "Contessa"], ["Captain", "Ambassador"]], [2, targetCoins, 2]);
    reveal(g, 1, 1); reveal(g, 2, 0);
    act(g, 0, { type: "action", action: "steal", targetId: 1 }); passAll(g);
    act(g, 1, { type: "block", role: "Captain" });
    const challenge = candidate(analyze(g, 0), a => a.type === "challenge");
    assert.equal(challenge.truthProbability, 0);
    act(g, 0, { type: "challenge" });
    act(g, 1, { type: "lose", cardId: g.players[1].cards.find(c => !c.revealed).id });
    assert.equal(g.players[0].coins, 2 + targetCoins, "the action still takes coins after the exposed blocker is eliminated");
    expectedValues.push(challenge.score);
  }
  assert(expectedValues[1] > expectedValues[0], "taking two coins from the eliminated blocker must be worth more than eliminating an empty-handed blocker");
});

test("Coup bot: a two-influence assassination block is more credible than a last-influence survival bluff", () => {
  const sturdy = game([["Assassin", "Duke"], ["Ambassador", "Contessa"]], [3, 2]);
  act(sturdy, 0, { type: "action", action: "assassinate", targetId: 1 }); passAll(sturdy);
  act(sturdy, 1, { type: "block", role: "Contessa" });
  assert.equal(choose(sturdy, 0).type, "pass", "a fresh two-influence defender risks losing both cards if its Contessa bluff is exposed");
  const desperate = game([["Assassin", "Duke"], ["Ambassador", "Contessa"]], [3, 2]);
  reveal(desperate, 1, 0);
  act(desperate, 0, { type: "action", action: "assassinate", targetId: 1 }); passAll(desperate);
  act(desperate, 1, { type: "block", role: "Contessa" });
  assert.equal(choose(desperate, 0).type, "challenge", "a last-influence defender has a reason to bluff rather than accept certain death");
  assert(candidate(analyze(sturdy, 0), a => a.type === "challenge").truthProbability >
    candidate(analyze(desperate, 0), a => a.type === "challenge").truthProbability);
});
test("Coup bot: do not rely on a winning opponent gambling away a guaranteed next-turn coup", () => {
  const g = game([["Duke", "Ambassador"], ["Contessa", "Ambassador"]], [3, 7]);
  reveal(g, 0, 1); reveal(g, 1, 1);
  const a = choose(g, 0);
  assert(["steal", "assassinate"].includes(a.action), "the last influence must try to disrupt the enemy's immediate coup, not simply take income");
  act(g, 0, { type: "action", action: "tax" });
  assert.equal(choose(g, 1).type, "pass", "the seven-coin player can allow tax and win safely by coup next turn");
  act(g, 1, { type: "pass" });
  assert.deepEqual(choose(g, 1), { type: "action", action: "coup", targetId: 0 });
});

test("Coup bot: repeated unrefuted Contessa blocks do not lose their earlier evidence", () => {
  const g = game([["Assassin", "Duke"], ["Ambassador", "Contessa"]], [6, 2]);
  act(g, 0, { type: "action", action: "assassinate", targetId: 1 }); passAll(g);
  act(g, 1, { type: "block", role: "Contessa" });
  const first = candidate(analyze(g, 0), a => a.type === "challenge").truthProbability;
  act(g, 0, { type: "pass" });
  for (let i = 0; i < 5; i++) {
    act(g, 1, { type: "action", action: "income" });
    if (i < 4) act(g, 0, { type: "action", action: "income" });
  }
  act(g, 0, { type: "action", action: "assassinate", targetId: 1 }); passAll(g);
  act(g, 1, { type: "block", role: "Contessa" });
  const again = candidate(analyze(g, 0), a => a.type === "challenge").truthProbability;
  assert(again >= first - .02, "without a hand change, a new claim cannot erase strong evidence from an earlier credible block");
});
test("Coup bot: do not repeat the same paid assassination into an unchanged Contessa defense", () => {
  const g = game([["Assassin", "Contessa"], ["Assassin", "Contessa"]], [3, 3]);
  for (const actor of [0, 1]) {
    act(g, actor, { type: "action", action: "assassinate", targetId: 1 - actor }); passAll(g);
    act(g, 1 - actor, { type: "block", role: "Contessa" });
    act(g, actor, { type: "pass" });
  }
  for (let i = 0; i < 3; i++) for (const actor of [0, 1]) act(g, actor, { type: "action", action: "income" });
  assert.notEqual(choose(g, 0).action, "assassinate", "save for a coup or improve the hand instead of spending three coins on the same blocked line");
});
test("Coup bot: exchange preserves a steal defense against a Captain instead of a blocked Assassin", () => {
  const g = game([["Assassin", "Ambassador"], ["Captain", "Contessa"]], [5, 2]);
  act(g, 0, { type: "action", action: "assassinate", targetId: 1 }); passAll(g);
  act(g, 1, { type: "block", role: "Contessa" }); act(g, 0, { type: "pass" });
  act(g, 1, { type: "action", action: "steal", targetId: 0 }); passAll(g);
  act(g, 0, { type: "block", role: "Ambassador" }); act(g, 1, { type: "pass" });
  for (const role of ["Duke", "Assassin"]) {
    const i = g.deck.findIndex(c => c.role === role); g.deck.push(...g.deck.splice(i, 1));
  }
  act(g, 0, { type: "action", action: "exchange" }); passAll(g);
  const selected = choose(g, 0).cardIds.map(id => g.choice.choices.find(c => c.id === id).role);
  assert.deepEqual(selected.sort(), ["Ambassador", "Duke"], "retain income and the defense that stops the known Captain's recurring theft");
});

test("Coup bot: losing a failed Assassin challenge keeps Contessa for the continuing assassination", () => {
  const g = game([["Assassin", "Captain"], ["Duke", "Contessa"], ["Duke", "Ambassador"]], [3, 2, 2]);
  act(g, 0, { type: "action", action: "assassinate", targetId: 1 });
  act(g, 1, { type: "challenge" });
  assert.equal(g.phase, "lose");
  assert.equal(view(g, 1).choice.next, undefined, "the bot must infer continuation from public proof rather than private engine fields");
  const a = choose(g, 1);
  assert.equal(g.players[1].cards.find(c => c.id === a.cardId).role, "Duke", "keep the real Contessa so the still-pending assassination can be blocked");
  act(g, 1, a);
  assert.equal(g.phase, "block");
  assert.deepEqual(choose(g, 1), { type: "block", role: "Contessa" });
});
