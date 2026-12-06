import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AbiFunction } from "viem";
import { planAbi } from "./chain.js";
import { ROOT } from "./config.js";
import { AUCTION_BLOCKS, RULES_BLOCKS } from "./decide.js";
import { FEE_TIERS } from "./market.js";
import { planFinished, swapMinOut, trancheAmount, trancheName } from "./plan.js";

const fn = (name: string) => planAbi.find((x) => x.type === "function" && x.name === name) as AbiFunction;
const source = readFileSync(`${ROOT}contracts/src/PublicPlan.sol`, "utf8");

test("the ABI's sellBySwap takes a fee tier and a minimum, not router calldata", () => {
  assert.deepEqual(fn("sellBySwap").inputs.map((i) => `${i.name}:${i.type}`), ["metaTx:tuple", "fee:uint24", "minOut:uint256", "reason:string"]);
  assert.deepEqual(fn("sellByAuction").inputs.map((i) => i.type), ["tuple", "uint40", "uint256", "string"]);
  assert.equal(fn("universalRouter"), undefined);
});

test("every fee tier the agent quotes is one the plan accepts", () => {
  const line = source.split("\n").find((l) => l.includes("fee tier not allowed"))!;
  const allowed = [...line.matchAll(/fee != ([\d_]+)/g)].map((m) => Number(m[1].replaceAll("_", "")));
  assert.deepEqual([...FEE_TIERS].sort((a, b) => a - b), allowed.sort((a, b) => a - b));
});

/** A uint constant from PublicPlan.sol, underscores allowed (5_000). */
const constant = (name: string) => {
  const m = source.match(new RegExp(`${name} = ([\\d_]+)`));
  return m ? Number(m[1].replaceAll("_", "")) : undefined;
};

test("every auction length the agent may pick is one the plan accepts", () => {
  const min = constant("MIN_AUCTION_BLOCKS")!;
  const max = constant("MAX_AUCTION_BLOCKS"); // the deployment after base-sepolia adds a maximum
  assert.ok(min > 0);
  for (const b of [...AUCTION_BLOCKS, RULES_BLOCKS]) {
    assert.ok(b >= min, `${b} blocks is under the plan's minimum ${min}`);
    if (max !== undefined) assert.ok(b <= max, `${b} blocks is over the plan's maximum ${max}`);
    assert.equal(10_000_000 % b, 0, `${b} does not divide 1e7`);
  }
  assert.ok(AUCTION_BLOCKS.includes(RULES_BLOCKS as (typeof AUCTION_BLOCKS)[number]));
});

test("the swap minimum is the quote less slippage", () => {
  assert.equal(swapMinOut(10_000n, 100), 9_900n);
  assert.equal(swapMinOut(10_000n, 0), 10_000n);
});

test("a plan without `remaining` is finished after its tranche count; one with it when no tokens are left to sell", () => {
  assert.equal(planFinished({ sold: 4, tranches: 4 }), true); // the first Base Sepolia plan
  assert.equal(planFinished({ sold: 3, tranches: 4 }), false);
  assert.equal(planFinished({ sold: 4, tranches: 4, remaining: 5n }), false); // unsold tokens came back: sell them again
  assert.equal(planFinished({ sold: 2, tranches: 4, remaining: 0n }), true);
});

test("the next sale is capped by the tranche size, the account balance, what the plan has left and AMOUNT", () => {
  const E = 10n ** 18n;
  const p = { balance: 100n * E, trancheMax: 10n * E, sold: 0 };
  assert.equal(trancheAmount(p, 0n, 0), 10n * E);
  assert.equal(trancheAmount({ ...p, remaining: 4n * E }, 0n, 0), 4n * E); // over it the plan refuses: "over the plan total"
  assert.equal(trancheAmount({ ...p, remaining: 40n * E }, 0n, 0), 10n * E);
  assert.equal(trancheAmount({ ...p, balance: 3n * E, remaining: 40n * E }, 0n, 0), 3n * E);
  assert.equal(trancheAmount({ ...p, remaining: 4n * E }, 2n * E, 0), 2n * E);
  assert.equal(trancheAmount({ ...p, remaining: 4n * E }, 2n * E, 2), 4n * E); // AMOUNT_TRANCHE=2 leaves tranche 1 alone
});

test("past the tranche count an on-chain post never says tranche 5 of 4", () => {
  assert.equal(trancheName(1, 4), "tranche 2 of 4");
  assert.ok(!trancheName(4, 4).includes("of 4") && trancheName(4, 4).startsWith("sale 5"));
});
