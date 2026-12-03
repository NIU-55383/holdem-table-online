"use strict";

// Learn only observable completed response windows. The game log is a bounded
// suffix; missing openers and still-pending windows are not evidence of a pass.
function responseHistory(view) {
  const players = view.players || [];
  const result = players.map(() => ({
    action: { passes: 0, challenges: 0 },
    block: { passes: 0, challenges: 0 }
  }));
  const events = (view.log || []).flatMap(entry => entry.event ? [entry.event] : []);
  const validSeat = id => Number.isInteger(id) && id >= 0 && id < players.length;
  const lives = players.map(p => (p.cards || []).filter(card => !card.revealed).length);
  const aliveAt = new Map();
  // Losses are public and influence is never restored. Reversing the retained
  // losses recovers eligibility even for opponents who are now eliminated.
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === "loss" && validSeat(e.actor)) lives[e.actor]++;
    if (e.type === "block" || e.type === "claim" && e.role)
      aliveAt.set(i, lives.map((life, id) => life > 0 ? id : -1).filter(id => id >= 0));
  }
  const windows = new Map();
  const key = (turn, kind, actor, action, role) => JSON.stringify([turn, kind, actor, action, role]);
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (!validSeat(e.actor)) continue;
    if (e.type === "block" || e.type === "claim" && e.role) {
      const kind = e.type === "block" ? "block" : "action";
      if (kind === "block") {
        // Entering the block window proves the preceding action claim was
        // accepted; it says nothing about whether this new block is accepted.
        for (const w of windows.values())
          if (w.kind === "action" && w.turn === e.turn && w.actor === e.target && w.action === e.action)
            w.closed = true;
      }
      const id = key(e.turn, kind, e.actor, e.action, e.role);
      if (!windows.has(id)) windows.set(id, {
        turn: e.turn, kind, actor: e.actor, action: e.action, role: e.role,
        eligible: (aliveAt.get(i) || []).filter(actor => actor !== e.actor),
        challenger: null, closed: false, invalid: false
      });
    } else if (e.type === "challenge") {
      const w = windows.get(key(e.turn, e.claimType, e.target, e.action, e.role));
      if (w && w.eligible.includes(e.actor)) {
        if (w.challenger !== null && w.challenger !== e.actor) w.invalid = true;
        w.challenger = e.actor; w.closed = true;
      }
    } else if (e.type === "proof" || e.type === "bluff") {
      const w = windows.get(key(e.turn, e.claimType, e.actor, e.action, e.role));
      // A challenged outcome must never be reinterpreted as everyone passing,
      // including partial old logs that omitted the challenge's structured event.
      if (w && w.challenger !== e.target) w.invalid = true;
    } else if (e.type === "exchange") {
      const w = windows.get(key(e.turn, "action", e.actor, "exchange", "Ambassador"));
      if (w) w.closed = true;
    }
  }
  for (const w of windows.values()) {
    if (w.invalid) continue;
    if (w.challenger !== null) {
      result[w.challenger][w.kind].challenges++;
      // Once one player challenges, nobody else gets an inferred pass.
      continue;
    }
    const p = view.pending;
    const beyondActionChallenge = w.kind === "action" && view.turn === w.turn &&
      p?.actorId === w.actor && p.action === w.action &&
      ["block", "blockChallenge", "lose", "exchange"].includes(view.phase);
    const finishedNormally = view.phase === "over" && view.endReason !== "hostEnded" &&
      Number.isInteger(view.winner);
    if (!(w.closed || view.turn > w.turn || beyondActionChallenge || finishedNormally)) continue;
    for (const id of w.eligible) result[id][w.kind].passes++;
  }
  return result;
}

module.exports = { responseHistory };
