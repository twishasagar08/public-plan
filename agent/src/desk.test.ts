import { test } from "node:test";
import assert from "node:assert/strict";
import { parseActions, scrub, validateFinal, whatIf } from "./desk.js";
import type { Venue } from "./decide.js";
import { BRIEFS, bidFor, offerNumbers } from "./buyers.js";
import { per1M, wadFrom1M } from "./book.js";

const E = 10n ** 18n;
const limit = wadFrom1M(0.3); // 0.3 ETH per 1M tokens
const ctx = { allowed: ["swap", "auction", "wait"] as const, minPriceWad: limit, credibleMaxWad: wadFrom1M(0.36) };
const v = (p: object) => validateFinal(p as never, { ...ctx, allowed: [...ctx.allowed] });

test("a floor below the limit is refused", () => {
  assert.deepEqual(v({ venue: "auction", blocks: 2000, floorPer1M: 0.29 }), { ok: false, why: "floor 0.29 is below the limit price 0.3" });
});

test("a floor at the best credible maximum is pulled 2% under it, so that buyer can still bid one tick above", () => {
  const r = v({ venue: "auction", blocks: 2000, floorPer1M: 0.36 });
  assert.ok(r.ok && r.clamped && r.floorWad === (wadFrom1M(0.36) * 100n) / 102n);
});

test("odd auction lengths and venues the plan does not allow are refused", () => {
  assert.equal(v({ venue: "auction", blocks: 777, floorPer1M: 0.31 }).ok, false);
  assert.equal(validateFinal({ venue: "swap" }, { ...ctx, allowed: ["auction"] }).ok, false);
});

test("with no credible buyer the floor stays at the limit", () => {
  const r = validateFinal({ venue: "auction", blocks: 1000, floorPer1M: 0.5 }, { ...ctx, allowed: ["auction"], credibleMaxWad: 0n });
  assert.ok(r.ok && r.floorWad === limit);
});

test("scrub keeps addresses the tools returned and hides invented ones", () => {
  const seen = new Set(["0xabcdef0123456789abcdef0123456789abcdef01"]);
  assert.equal(scrub("ok 0xABCDEF0123456789abcdef0123456789abcdef01, fake 0xdeadbeef00", seen), "ok 0xABCDEF0123456789abcdef0123456789abcdef01, fake [unverified]");
});

test("an auction that could sell below the swap is refused when a swap is allowed", () => {
  const swapNetWad = wadFrom1M(0.35);
  const both = { ...ctx, allowed: ["swap", "auction", "wait"] as Venue[], swapNetWad };
  assert.equal(validateFinal({ venue: "auction", blocks: 2000, floorPer1M: 0.32 }, both).ok, false); // floor under the swap
  assert.equal(validateFinal({ venue: "auction", blocks: 2000, floorPer1M: 0.352 }, both).ok, true); // 0.36 credible max leaves a tick
  assert.equal(validateFinal({ venue: "auction", blocks: 2000, floorPer1M: 0.352 }, { ...both, credibleMaxWad: wadFrom1M(0.355) }).ok, false);
  assert.equal(validateFinal({ venue: "auction", blocks: 2000, floorPer1M: 0.32 }, { ...both, allowed: ["auction", "wait"] }).ok, true); // no swap to beat
});

test("in strict mode a floor above the credible buyer goes back to the model instead of being clamped", () => {
  const r = validateFinal({ venue: "auction", blocks: 2000, floorPer1M: 0.36 }, { ...ctx, allowed: ["auction"], strict: true });
  assert.ok(!r.ok && r.why.includes("highest useful floor"));
});

const spot = wadFrom1M(0.37);

test("a persona's offer comes from its brief and the market, never from the model", () => {
  const bluffer = BRIEFS.find((b) => b.name === "bluffer")!;
  const o = offerNumbers(bluffer, spot, 1_000_000n * E);
  assert.equal(per1M(o.priceWad), 0.74); // claims 2x spot
  assert.equal(o.amount, 740_000_000_000_000_000n); // and the whole tranche: 1M tokens at 0.74 per 1M
});

test("the fund bids on the tick grid, above the floor and within its max; it skips short auctions and high floors", () => {
  const fund = BRIEFS.find((b) => b.name === "fund")!;
  const tick = ((((spot * 95n) / 100n) << 96n) / E) / 100n;
  const floor = tick * 100n; // a floor at 0.95x spot
  const bid = bidFor(fund, spot, floor, 2000, 10n ** 17n, E)!;
  assert.ok(bid.price > floor && (bid.price - floor) % tick === 0n);
  assert.ok(bid.price <= (spot << 96n) / E);
  assert.equal(bid.value, 10n ** 17n);
  assert.equal(bidFor(fund, spot, floor, 1250, 10n ** 17n, E), null);
  const high = (((((spot * 995n) / 1000n) << 96n) / E) / 100n) * 100n; // 0.995x spot: no room for one tick under spot
  assert.equal(bidFor(fund, spot, high, 2000, 10n ** 17n, E), null);
});

test("the bluffer bids a tenth of its claim only under a low floor, and the manipulator never bids", () => {
  const [, bluffer, manip] = BRIEFS;
  const low = ((((spot * 85n) / 100n) << 96n) / E / 100n) * 100n;
  const mid = ((((spot * 95n) / 100n) << 96n) / E / 100n) * 100n;
  assert.equal(bidFor(bluffer, spot, low, 500, 10n ** 17n, E)!.value, 10n ** 16n);
  assert.equal(bidFor(bluffer, spot, mid, 500, 10n ** 17n, E), null);
  assert.equal(bidFor(manip, spot, low, 2500, 10n ** 17n, E), null);
});

test("whatif counts only buyers whose max clears the floor by a tick, and only what their wallets hold", () => {
  const seller = "0x000000000000000000000000000000000000dEaD" as const;
  const fund = "0x1111111111111111111111111111111111111111" as const, bluff = "0x2222222222222222222222222222222222222222" as const;
  const post = (from: `0x${string}`, eth: number, max: number, text: string) => ({ from, amount: BigInt(eth * 1e6) * 10n ** 12n, priceWad: wadFrom1M(max), text, block: 1n, at: 1, tx: "0x" as const });
  const posts = [post(fund, 3, 0.37, "2000+ blocks only"), post(bluff, 30, 0.74, "whole tranche!")];
  const facts = (addr: `0x${string}`, eth: number, offersEth: number) => ({ addr, eth, weth: 0, nonce: 1, isContract: false, offersEth, maxPricePer1M: 0, coverage: null, fundedByFounder: [] });
  const inspected = new Map([[fund, facts(fund, 10, 3)], [bluff, facts(bluff, 0.01, 30)]]);
  const w = whatIf({ amount: 40_000_000n * E, posts }, inspected, seller, wadFrom1M(0.36), 2000);
  assert.deepEqual(w.bidders.map((b) => [b.canBid, b.backedEth]), [[true, 3], [true, 0.01]]);
  assert.equal(w.ifAllBidAtFloor.tokensSold, Math.round((3.01 / 0.36) * 1e6));
  assert.equal(whatIf({ amount: 40_000_000n * E, posts }, inspected, seller, wadFrom1M(0.367), 2000).bidders[0].canBid, false);
});

test("parseActions reads every action, whether one object, an array or several in a row", () => {
  const one = `Here: {"action":"done"}`;
  const arr = `[\n {"action":"ask","to":"0xab","text":"why {this}?"},\n {"action":"done"}\n]`;
  const row = `{"action":"ask","to":"0xab","text":"a \\"quoted\\" }"}\n{\n"action":"final","bidders":[{"addr":"0xab","label":"credible"}]\n}`;
  assert.deepEqual(parseActions(one).map((a) => a.action), ["done"]);
  assert.deepEqual(parseActions(arr).map((a) => a.action), ["ask", "done"]);
  const r = parseActions(row);
  assert.deepEqual(r.map((a) => a.action), ["ask", "final"]);
  assert.equal((r[1].bidders as unknown[]).length, 1);
  assert.deepEqual(parseActions("no json here"), []);
});
