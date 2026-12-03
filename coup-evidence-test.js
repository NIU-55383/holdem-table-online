"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("./coup-engine");

const copy = value => JSON.parse(JSON.stringify(value));
const events = g => g.log.flatMap(item => item.event ? [item.event] : []);
function game(hands, coins = []) {
  const g = E.createGame(hands.map((_, i) => "Player " + (i + 1)), { seed: 46 });
  const all = [...g.deck, ...g.players.flatMap(p => p.cards)];
  hands.forEach((hand, i) => {
    g.players[i].cards = hand.map(role => {
      const index = all.findIndex(c => c.role === role);
      assert.notEqual(index, -1);
      return all.splice(index, 1)[0];
    });
    if (coins[i] !== undefined) g.players[i].coins = coins[i];
  });
  g.deck = all;
  E.validateRestore(g);
  return g;
}
function act(g, actor, action) { E.act(g, actor, action); E.validateRestore(g); }
function passAll(g) {
  const phase = g.phase;
  while (g.phase === phase && ["actionChallenge", "block", "blockChallenge"].includes(g.phase)) {
    act(g, E.requiredActors(g)[0], { type: "pass" });
  }
}
function lose(g) {
  const actor = g.choice.playerId;
  act(g, actor, { type: "lose", cardId: g.players[actor].cards.find(c => !c.revealed).id });
}
function taxGame() {
  const g = game([["Duke", "Assassin"], ["Captain", "Contessa"], ["Ambassador", "Duke"]]);
  act(g, 0, { type: "action", action: "tax" });
  return g;
}
function blockGame(truthful) {
  const g = game([["Captain", "Assassin"], truthful ? ["Ambassador", "Contessa"] : ["Duke", "Contessa"], ["Ambassador", "Duke"]]);
  act(g, 0, { type: "action", action: "steal", targetId: 1 });
  passAll(g);
  act(g, 1, { type: "block", role: truthful ? "Ambassador" : "Captain" });
  return g;
}

test("Every action has a public seat-indexed claim without hidden truth information", () => {
  for (const [action, spec] of Object.entries(E.ACTIONS)) {
    const g = game([["Duke", "Assassin"], ["Captain", "Contessa"], ["Ambassador", "Duke"]], [7]);
    act(g, 0, { type: "action", action, ...(spec.target ? { targetId: 1 } : {}) });
    assert.deepEqual(events(g), [{
      type: "claim", turn: 1, actor: 0, action,
      ...(spec.role ? { role: spec.role } : {}), ...(spec.target ? { target: 1 } : {})
    }]);
    const expected = events(g);
    for (const viewer of [-1, 0, 1, 2]) assert.deepEqual(events(E.publicGame(g, viewer)), expected);
  }
  const honest = taxGame();
  const bluff = game([["Assassin", "Contessa"], ["Captain", "Contessa"], ["Ambassador", "Duke"]]);
  act(bluff, 0, { type: "action", action: "tax" });
  assert.deepEqual(events(bluff), events(honest), "An unchallenged bluff must not reveal whether the role is held");
});

test("Successful proof records the shown role, never the private replacement", () => {
  const g = taxGame();
  act(g, 1, { type: "challenge" });
  assert.deepEqual(events(g).slice(1), [
    { type: "challenge", turn: 1, actor: 1, target: 0, action: "tax", role: "Duke", claimType: "action" },
    { type: "proof", turn: 1, actor: 0, target: 1, action: "tax", role: "Duke", claimType: "action" }
  ]);
  const observer = E.publicGame(g, 2);
  assert.equal(observer.players[0].cards.every(c => c.role === null), true);
  assert.deepEqual(events(observer), events(g));
  const before = copy(events(observer));
  lose(g);
  assert.deepEqual(events(g).slice(0, -1), before);
  assert.deepEqual(events(g).at(-1), { type: "loss", turn: 1, actor: 1, role: "Captain" });
  observer.log[1].event.role = "Contessa";
  assert.equal(events(g)[0].role, "Duke", "Public log objects are detached from server state");
});

test("Caught action bluffs record the public denial and the actual influence lost", () => {
  const g = game([["Duke", "Contessa"], ["Captain", "Assassin"], ["Ambassador", "Duke"]], [3]);
  act(g, 0, { type: "action", action: "assassinate", targetId: 1 });
  act(g, 1, { type: "challenge" });
  assert.deepEqual(events(g).slice(1), [
    { type: "challenge", turn: 1, actor: 1, target: 0, action: "assassinate", role: "Assassin", claimType: "action" },
    { type: "bluff", turn: 1, actor: 0, target: 1, action: "assassinate", role: "Assassin", claimType: "action" }
  ]);
  assert.equal(g.players[0].coins, 3);
  lose(g);
  assert.deepEqual(events(g).at(-1), { type: "loss", turn: 1, actor: 0, role: "Duke" });
});

test("Block events distinguish action actor, blocking claimant, and challenger", () => {
  for (const truthful of [true, false]) {
    const g = blockGame(truthful), role = truthful ? "Ambassador" : "Captain";
    assert.deepEqual(events(g).at(-1), { type: "block", turn: 1, actor: 1, target: 0, action: "steal", role });
    act(g, 2, { type: "challenge" });
    assert.deepEqual(events(g).slice(-2), [
      { type: "challenge", turn: 1, actor: 2, target: 1, action: "steal", role, claimType: "block" },
      { type: truthful ? "proof" : "bluff", turn: 1, actor: 1, target: 2, action: "steal", role, claimType: "block" }
    ]);
  }
});

test("Exchange is recorded only on completion and does not expose drawn or kept cards", () => {
  const g = game([["Ambassador", "Duke"], ["Captain", "Contessa"], ["Assassin", "Duke"]]);
  act(g, 0, { type: "action", action: "exchange" });
  passAll(g);
  assert.equal(g.phase, "exchange");
  assert.equal(E.publicGame(g, 1).choice.choices, undefined);
  assert.equal(events(g).some(e => e.type === "exchange"), false);
  const chosen = g.choice.choices.slice(-2).map(c => c.id);
  act(g, 0, { type: "exchange", cardIds: chosen });
  assert.deepEqual(events(g).at(-1), { type: "exchange", turn: 1, actor: 0 });
  for (const viewer of [0, 1, 2]) assert.deepEqual(events(E.publicGame(g, viewer)), events(g));
  assert.equal(JSON.stringify(events(g)).includes("cardId"), false);
  assert.equal(JSON.stringify(events(g)).includes("choices"), false);
});

test("Identical display names do not merge public evidence between players", () => {
  const g = taxGame();
  g.players.forEach(p => p.name = "Same Name");
  act(g, 2, { type: "challenge" });
  lose(g);
  act(g, 1, { type: "action", action: "tax" });
  act(g, 0, { type: "challenge" });
  const seen = events(g);
  assert.deepEqual(seen.filter(e => e.type === "claim").map(e => [e.actor, e.turn]), [[0, 1], [1, 2]]);
  assert.deepEqual(seen.filter(e => e.type === "challenge").map(e => [e.actor, e.target]), [[2, 0], [0, 1]]);
  assert.equal(seen.find(e => e.type === "proof").actor, 0);
  assert.equal(seen.find(e => e.type === "bluff").actor, 1);
});

test("Old version-1 text-only logs and mixed old/new logs remain restorable", () => {
  const g = taxGame();
  passAll(g);
  g.log.forEach(item => { delete item.event; });
  const old = copy(g);
  assert.equal(E.validateRestore(old), true);
  act(old, 1, { type: "action", action: "income" });
  assert.deepEqual(events(old), [{ type: "claim", turn: 2, actor: 1, action: "income" }]);
  assert.equal(E.validateRestore(copy(old)), true);
});

test("Restore rejects malformed event fields without mutating input", () => {
  const g = taxGame(), index = g.log.findIndex(item => item.event);
  const corrupt = [
    null, [], "claim", {},
    { type: "unknown", actor: 0, turn: 1 },
    { type: "claim", actor: 0, turn: 0, action: "tax", role: "Duke" },
    { type: "claim", actor: 0, turn: 2, action: "tax", role: "Duke" },
    { type: "claim", actor: "0", turn: 1, action: "tax", role: "Duke" },
    { type: "claim", actor: -1, turn: 1, action: "tax", role: "Duke" },
    { type: "claim", actor: 3, turn: 1, action: "tax", role: "Duke" },
    { type: "claim", actor: 0, turn: 1, action: "tax" },
    { type: "claim", actor: 0, turn: 1, action: "tax", role: "Contessa" },
    { type: "claim", actor: 0, turn: 1, action: "income", role: "Duke" },
    { type: "claim", actor: 0, turn: 1, action: "tax", role: "Duke", target: 1 },
    { type: "claim", actor: 0, turn: 1, action: "steal", role: "Captain" },
    { type: "claim", actor: 0, turn: 1, action: "steal", role: "Captain", target: 0 },
    { type: "claim", actor: 0, turn: 1, action: "steal", role: "Captain", target: 3 },
    { type: "claim", actor: 0, turn: 1, action: "__proto__" },
    { type: "claim", actor: 0, turn: 1, action: "tax", role: "Duke", cardId: "c1" },
    { type: "block", actor: 1, turn: 1, action: "tax", role: "Duke", target: 0 },
    { type: "block", actor: 1, turn: 1, action: "steal", role: "Contessa", target: 0 },
    { type: "block", actor: 1, turn: 1, action: "steal", role: "Captain", target: 0, claimType: "block" },
    { type: "challenge", actor: 1, turn: 1, action: "tax", role: "Duke", target: 0 },
    { type: "challenge", actor: 1, turn: 1, action: "tax", role: "Duke", target: 0, claimType: "other" },
    { type: "proof", actor: 0, turn: 1, action: "tax", role: "Duke", target: 1, claimType: "block" },
    { type: "proof", actor: 0, turn: 1, action: "income", role: "Duke", target: 1, claimType: "action" },
    { type: "bluff", actor: 0, turn: 1, action: "tax", role: "Duke", target: 0, claimType: "action" },
    { type: "loss", actor: 1, turn: 1, role: "Unknown" },
    { type: "loss", actor: 1, turn: 1, role: "Duke", action: "tax" },
    { type: "exchange", actor: 0, turn: 1, choices: ["Duke", "Contessa"] },
    { type: "exchange", actor: 0, turn: 1, role: "Ambassador" },
    { type: "exchange", actor: 0, turn: 1, rng: 123 }
  ];
  for (const event of corrupt) {
    const bad = copy(g); bad.log[index].event = event;
    const before = JSON.stringify(bad);
    assert.throws(() => E.validateRestore(bad), /Invalid Coup save/, JSON.stringify(event));
    assert.equal(JSON.stringify(bad), before);
  }
});

test("Event turns cannot run backwards and all event kinds survive JSON restoration", () => {
  const g = game([["Duke", "Assassin"], ["Captain", "Contessa"], ["Ambassador", "Duke"]]);
  act(g, 0, { type: "action", action: "income" });
  act(g, 1, { type: "action", action: "income" });
  const bad = copy(g), entries = bad.log.filter(item => item.event);
  entries[0].event.turn = 2; entries[1].event.turn = 1;
  assert.throws(() => E.validateRestore(bad), /Invalid Coup save/);
  for (const truthful of [true, false]) {
    const result = blockGame(truthful);
    act(result, 0, { type: "challenge" }); lose(result);
    assert.equal(E.validateRestore(copy(result)), true);
  }
});

test("Invalid actions cannot publish partial evidence and logs keep their bound", () => {
  const g = taxGame(), before = copy(g);
  assert.throws(() => E.act(g, 0, { type: "challenge" }));
  assert.deepEqual(g, before);
  passAll(g);
  for (let i = 0; i < 150; i++) {
    const id = E.requiredActors(g)[0];
    g.players[id].coins = 2;
    act(g, id, { type: "action", action: "income" });
  }
  assert.equal(g.log.length, 120);
  assert.equal(E.validateRestore(copy(g)), true);
});


test("Same public history is invariant to unseen hands, deck order, and proof replacement", () => {
  const original = taxGame(), alternate = copy(original);
  function swapHidden(g, actor, role, replacementRole) {
    const slot = g.players[actor].cards.findIndex(c => c.role === role);
    const index = g.deck.findIndex(c => c.role === replacementRole);
    assert(slot >= 0 && index >= 0);
    [g.players[actor].cards[slot], g.deck[index]] = [g.deck[index], g.players[actor].cards[slot]];
  }
  swapHidden(alternate, 0, "Assassin", "Contessa");
  swapHidden(alternate, 1, "Contessa", "Ambassador");
  alternate.deck.reverse();
  E.validateRestore(alternate);
  assert.deepEqual(E.publicGame(alternate, 2), E.publicGame(original, 2),
    "The observing seat cannot distinguish the counterfactual hands or draw order");
  const a = copy(original), oldProofId = a.players[0].cards.find(c => c.role === "Duke").id;
  act(a, 1, { type: "challenge" });
  const replacementA = a.players[0].cards[0].role;
  let b = null;
  for (let seed = 1; seed < 100; seed++) {
    const trial = copy(alternate); trial.rng = seed;
    act(trial, 1, { type: "challenge" });
    if (trial.players[0].cards[0].role !== replacementA) { b = trial; break; }
  }
  assert(b, "Fixture must exercise two different privately drawn replacements");
  assert.deepEqual(events(a), events(b));
  assert.deepEqual(E.publicGame(a, 2).log, E.publicGame(b, 2).log,
    "Neither structured evidence nor rendered logs leak the new replacement");
  assert(!JSON.stringify(events(a)).includes(oldProofId), "Events do not expose trackable physical card IDs");
  assert.deepEqual(E.publicGame(a, 2), E.publicGame(b, 2));
});
