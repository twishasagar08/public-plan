import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AbiFunction } from "viem";
import { planAbi } from "./chain.js";
import { ROOT } from "./config.js";
import { AUCTION_BLOCKS } from "./decide.js";
import { FEE_TIERS } from "./market.js";
import { swapMinOut } from "./plan.js";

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

test("every auction length the agent may pick is one the plan accepts", () => {
  const min = Number(source.match(/MIN_AUCTION_BLOCKS = (\d+)/)![1]);
  for (const b of AUCTION_BLOCKS) {
    assert.ok(b >= min, `${b} blocks is under the plan's minimum ${min}`);
    assert.equal(10_000_000 % b, 0, `${b} does not divide 1e7`);
  }
});

test("the swap minimum is the quote less slippage", () => {
  assert.equal(swapMinOut(10_000n, 100), 9_900n);
  assert.equal(swapMinOut(10_000n, 0), 10_000n);
});
