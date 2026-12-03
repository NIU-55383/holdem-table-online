"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { responseHistory } = require("./coup-bot-responses");
const E = require("./coup-engine");
const copy = value => JSON.parse(JSON.stringify(value));
const claim = (turn, actor, action = "tax", role = "Duke", target) => ({
  type: "claim", turn, actor, action, ...(role ? { role } : {}), ...(target === undefined ? {} : { target })
});
const block = (turn, actor, target, action = "steal", role = "Ambassador") => ({ type: "block", turn, actor, target, action, role });
const challenge = (turn, actor, target, action = "tax", role = "Duke", claimType = "action") => ({ type: "challenge", turn, actor, target, action, role, claimType });
const proof = (turn, actor, target, action = "tax", role = "Duke", claimType = "action") => ({ type: "proof", turn, actor, target, action, role, claimType });
const loss = (turn, actor, role = "Captain") => ({ type: "loss", turn, actor, role });
function view(events, options = {}) {
  const life = options.life || [2, 2, 2];
  return {
    players: life.map((n, id) => ({ id, name: "Same name", eliminated: n === 0,
      cards: [0, 1].map(i => ({ id: "hidden-" + id + "-" + i, role: null, revealed: i >= n })) })),
    log: events.map((event, id) => ({ id, text: "", en: "", event })),
    turn: 1 + Math.max(0, ...events.map(e => e.turn)), phase: "turn", pending: null,
    winner: null, endReason: null, ...options
  };
}
const empty = () => Array.from({ length: 3 }, () => ({
  action: { passes: 0, challenges: 0 }, block: { passes: 0, challenges: 0 }
}));

test("Response history: a completed unchallenged claim records each eligible opponent once", () => {
  const got = responseHistory(view([claim(1, 0)])), expected = empty();
  expected[1].action.passes = expected[2].action.passes = 1;
  assert.deepEqual(got, expected);
});

test("Response history: an actual challenge never fabricates passes for the other observers", () => {
  const v = view([claim(1, 0), challenge(1, 2, 0), proof(1, 0, 2), loss(1, 2)], { life: [2, 2, 1] });
  const expected = empty(); expected[2].action.challenges = 1;
  assert.deepEqual(responseHistory(v), expected);
  // Even if player 1 previously passed, the final log cannot prove that fact.
  const during = view([claim(1, 0), challenge(1, 2, 0), proof(1, 0, 2)], {
    turn: 1, phase: "lose", pending: { actorId: 0, action: "tax", block: null },
    choice: { playerId: 2 }
  });
  assert.deepEqual(responseHistory(during), expected);
});

test("Response history: a pending window records no passes, including already-responded seats", () => {
  const v = view([claim(1, 0)], { turn: 1, phase: "actionChallenge",
    pending: { actorId: 0, action: "tax" }, choice: { eligible: [1, 2], responded: [1] } });
  assert.deepEqual(responseHistory(v), empty());
});

test("Response history: entering a block window finishes only the action response window", () => {
  const v = view([claim(1, 0, "steal", "Captain", 1), block(1, 1, 0)], {
    turn: 1, phase: "blockChallenge", pending: { actorId: 0, action: "steal", targetId: 1, block: { playerId: 1, role: "Ambassador" } },
    choice: { eligible: [0, 2], responded: [0] }
  });
  const expected = empty(); expected[1].action.passes = expected[2].action.passes = 1;
  assert.deepEqual(responseHistory(v), expected);
  v.log.push({ event: challenge(1, 2, 1, "steal", "Ambassador", "block") });
  expected[2].block.challenges = 1;
  assert.deepEqual(responseHistory(v), expected);
});

test("Response history: foreign aid has only a block-claim window", () => {
  const v = view([claim(1, 0, "aid", null), block(1, 1, 0, "aid", "Duke")]);
  const expected = empty(); expected[0].block.passes = expected[2].block.passes = 1;
  assert.deepEqual(responseHistory(v), expected);
});

test("Response history: public phase progression closes an action window before the turn ends", () => {
  for (const phase of ["block", "blockChallenge", "lose", "exchange"]) {
    const v = view([claim(1, 0)], { turn: 1, phase, pending: { actorId: 0, action: "tax" } });
    const expected = empty(); expected[1].action.passes = expected[2].action.passes = 1;
    assert.deepEqual(responseHistory(v), expected, phase);
  }
  const exchange = view([claim(1, 0, "exchange", "Ambassador"), { type: "exchange", turn: 1, actor: 0 }], { turn: 1 });
  const expected = empty(); expected[1].action.passes = expected[2].action.passes = 1;
  assert.deepEqual(responseHistory(exchange), expected);
});

test("Response history: deaths reconstruct past eligibility, not present-day elimination", () => {
  const events = [
    claim(1, 0),
    claim(2, 1, "coup", null, 2), loss(2, 2, "Contessa"),
    claim(3, 0)
  ];
  const expected = empty();
  expected[1].action.passes = 2; expected[2].action.passes = 1;
  assert.deepEqual(responseHistory(view(events, { life: [2, 2, 0], turn: 4 })), expected);
});

test("Response history: a challenger who has since died still owns the observed challenge", () => {
  const v = view([claim(1, 0), challenge(1, 2, 0), proof(1, 0, 2), loss(1, 2)], {
    life: [2, 2, 0], turn: 2
  });
  const expected = empty(); expected[2].action.challenges = 1;
  assert.deepEqual(responseHistory(v), expected);
});

test("Response history: truncated logs without the opener cannot become training samples", () => {
  for (const events of [
    [challenge(1, 1, 0), proof(1, 0, 1)],
    [proof(1, 0, 1), loss(1, 1)],
    [{ type: "exchange", turn: 1, actor: 0 }]
  ]) assert.deepEqual(responseHistory(view(events)), empty());
  const v = view([claim(1, 0), challenge(1, 2, 0), proof(1, 0, 2)]);
  for (let i = 0; i < 118; i++) v.log.push({ id: 3 + i, text: "other public text", en: "" });
  v.log = v.log.slice(-120);
  assert.deepEqual(responseHistory(v), empty());
});

test("Response history: a newer complete window survives a truncated older one", () => {
  const events = [challenge(1, 1, 0), proof(1, 0, 1), claim(2, 1)];
  const expected = empty(); expected[0].action.passes = expected[2].action.passes = 1;
  assert.deepEqual(responseHistory(view(events)), expected);
});

test("Response history: proof or caught-bluff outcomes without challenge metadata never become passes", () => {
  for (const type of ["proof", "bluff"]) {
    const v = view([claim(1, 0), { ...proof(1, 0, 2), type }]);
    assert.deepEqual(responseHistory(v), empty());
  }
});

test("Response history: host cancellation does not mean players accepted a claim or block", () => {
  const ended = { turn: 1, phase: "over", endReason: "hostEnded", winner: null };
  assert.deepEqual(responseHistory(view([claim(1, 0)], ended)), empty());
  const expected = empty(); expected[1].action.passes = expected[2].action.passes = 1;
  assert.deepEqual(responseHistory(view([claim(1, 0, "steal", "Captain", 1), block(1, 1, 0)], ended)), expected);
});

test("Response history: an ordinary win closes a genuinely uncontested final assassination", () => {
  const v = view([claim(1, 0, "assassinate", "Assassin", 1), loss(1, 1)], {
    life: [1, 0, 0], turn: 1, phase: "over", winner: 0
  });
  const expected = empty(); expected[1].action.passes = 1;
  assert.deepEqual(responseHistory(v), expected);
});

test("Response history: text-only archives, repeated calls, and names cannot invent memory", () => {
  const v = view([claim(1, 0)]), before = copy(v);
  const expected = responseHistory(v);
  assert.deepEqual(responseHistory(v), expected);
  assert.deepEqual(v, before);
  v.log = [{ id: 1, text: "Same name challenges Same name", en: "looks like evidence but is just text" }];
  assert.deepEqual(responseHistory(v), empty());
});

test("Response history: real engine logs pass, challenge, and reset without guessing hidden cards", () => {
  const g = E.createGame(["A", "B", "C"], { seed: 20 });
  E.act(g, 0, { type: "action", action: "tax" });
  E.act(g, 1, { type: "pass" });
  assert.deepEqual(responseHistory(E.publicGame(g, 2)), empty());
  E.act(g, 2, { type: "pass" });
  const expected = empty(); expected[1].action.passes = expected[2].action.passes = 1;
  assert.deepEqual(responseHistory(E.publicGame(g, 0)), expected);
  E.act(g, 1, { type: "action", action: "tax" });
  E.act(g, 2, { type: "challenge" });
  expected[2].action.challenges = 1;
  assert.deepEqual(responseHistory(E.publicGame(g, 0)), expected);
  const observer = E.publicGame(g, 0), before = copy(observer);
  responseHistory(observer);
  assert.deepEqual(observer, before);
  observer.log = [];
  assert.deepEqual(responseHistory(observer), empty());
});
