import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedVenues, parseDecision, ruleDecision, type Facts } from "./decide.js";

const E = 10n ** 18n;
const base: Facts = {
  trancheIndex: 0,
  tranches: 4,
  amount: 1000n * E,
  quoteOut: 2n * E, // 0.002 ETH per token for the whole tranche
  spotPriceWad: 2n * 10n ** 15n,
  minPriceWad: 10n ** 15n, // limit 0.001
  impactBps: 50,
};

test("low impact sells by swap", () => {
  assert.equal(ruleDecision(base, 150).venue, "swap");
});

test("high impact goes to auction", () => {
  const d = ruleDecision({ ...base, impactBps: 900 }, 150);
  assert.equal(d.venue, "auction");
  assert.equal(d.blocks, 1250);
});

test("market below the limit price waits and allows nothing else", () => {
  const f = { ...base, spotPriceWad: 5n * 10n ** 14n };
  assert.deepEqual(allowedVenues(f, 150), ["wait"]);
  assert.equal(ruleDecision(f, 150).venue, "wait");
});

test("a swap is not offered when the whole tranche would clear below the limit", () => {
  const f = { ...base, quoteOut: E / 2n }; // 0.0005 per token for the tranche
  assert.deepEqual(allowedVenues(f, 150), ["auction", "wait"]);
});

test("model answers are checked against what the plan allows", () => {
  const allowed = allowedVenues(base, 150);
  assert.deepEqual(parseDecision('{"venue":"swap","blocks":0,"reason":"Deep pool, small impact."}', allowed), {
    venue: "swap",
    blocks: 0,
    reason: "Deep pool, small impact.",
  });
  assert.equal(parseDecision('{"venue":"swap","reason":"Sell it all now please."}', ["auction", "wait"]), null);
  assert.equal(parseDecision('{"venue":"auction","blocks":777,"reason":"An odd auction length."}', allowed), null);
  assert.equal(parseDecision("I think you should swap", allowed), null);
  assert.equal(parseDecision('Sure! {"venue":"auction","blocks":2000,"reason":"Thin pool, let buyers bid."}', allowed)?.blocks, 2000);
});
