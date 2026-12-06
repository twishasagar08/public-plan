import assert from "node:assert/strict";
import { test } from "node:test";
import { isRateLimit, logsInChunks, rangeLimit, scanLogs, TAIL_BLOCKS, withRetry } from "./chain.js";
import { loadConfig, networkFor } from "./config.js";
import { auctionTime, lengthsAsTime, ruleDecision, type Facts } from "./decide.js";
import { lookbackBlocks } from "./desk.js";
import { amountCap, trancheAmount } from "./plan.js";

test("base-sepolia deployment runs on chain 84532 with the Base Sepolia Uniswap addresses", () => {
  const cfg = loadConfig({ DEPLOY_NAME: "base-sepolia" });
  assert.equal(cfg.deployment.chainId, 84532);
  assert.equal(cfg.net.chain.id, 84532);
  assert.equal(cfg.net.name, "Base Sepolia");
  assert.equal(cfg.net.swapRouter, "0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4");
  assert.equal(cfg.net.quoterV2, "0xC5290058841028F1614F3A6F0F5816cAd0df5E27");
  assert.equal(cfg.net.tradingApi, false);
  assert.equal(cfg.deployment.plan, "0x045CA6c5CC4ECE682E315D11BC7A926ee509872C");
});

test("Base fork deployments keep the Base mainnet addresses", () => {
  const cfg = loadConfig({ DEPLOY_NAME: "fork" });
  assert.equal(cfg.net.chain.id, 8453);
  assert.equal(cfg.net.swapRouter, "0x2626664c2603336E57B271c5C0b26F421741e481");
  assert.equal(cfg.net.quoterV2, "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a");
  assert.equal(cfg.net.blockSeconds, 0.2); // Base makes a block every 0.2 s, like Base Sepolia
});

test("both Base chains use 0.2 s blocks, and the founder-funding lookback is a day of them", () => {
  assert.equal(networkFor(8453).blockSeconds, 0.2);
  assert.equal(networkFor(84532).blockSeconds, 0.2);
  assert.equal(lookbackBlocks(0.2), 432_000);
  assert.equal(lookbackBlocks(2), 43_200);
});

test("LOG_RPC_URL is read, and left unset it means RPC_URL", () => {
  assert.equal(loadConfig({ DEPLOY_NAME: "base-sepolia", LOG_RPC_URL: "https://base-sepolia-rpc.publicnode.com" }).logRpc, "https://base-sepolia-rpc.publicnode.com");
  assert.equal(loadConfig({ DEPLOY_NAME: "base-sepolia" }).logRpc, undefined);
});

test("an unknown chain is refused, not run with Base addresses", () => {
  assert.throws(() => networkFor(1), /no network config for chain 1/);
});

test("reads the RPC's getLogs span limit from its error", () => {
  assert.equal(rangeLimit("Details: eth_getLogs is limited to a 200 range"), 200);
  assert.equal(rangeLimit("ranges over 100 blocks are not supported on free plan"), 100);
  assert.equal(rangeLimit("Details: exceed maximum block range: 50000"), 50000); // base-sepolia-rpc.publicnode.com
  assert.equal(rangeLimit("execution reverted"), null);
  assert.equal(rangeLimit("HTTP request failed. Status: 429"), null);
});

test("getLogs falls back to chunks the RPC accepts and keeps every log in order", async () => {
  const asked: [bigint, bigint][] = [];
  const get = async (a: bigint, b: bigint) => {
    if (b - a + 1n > 200n) throw new Error("eth_getLogs is limited to a 200 range");
    asked.push([a, b]);
    const out: bigint[] = [];
    for (let x = a; x <= b; x += 100n) out.push(x);
    return out;
  };
  const logs = await logsInChunks(get, 1000n, 1450n);
  assert.deepEqual(asked, [[1000n, 1199n], [1200n, 1399n], [1400n, 1450n]]);
  assert.deepEqual(logs, [1000n, 1100n, 1200n, 1300n, 1400n]);
});

test("the rules' auction text uses the chain's block time", () => {
  const f: Facts = { trancheIndex: 1, tranches: 4, amount: 10n ** 18n, quoteOut: 9n * 10n ** 17n, spotPriceWad: 10n ** 18n, minPriceWad: 8n * 10n ** 17n, impactBps: 900 };
  assert.match(ruleDecision(f, 150).reason, /about 21 minutes/); // Base, 0.2 s blocks: 6250 blocks
  assert.match(ruleDecision(f, 150, { name: "Slow chain", blockSeconds: 2 }).reason, /about 208 minutes/);
  assert.equal(auctionTime(500, 0.2), "about 100 seconds");
  assert.equal(lengthsAsTime(0.2), "5000 blocks (about 17 minutes), 6250 blocks (about 21 minutes), 8000 blocks (about 27 minutes), 10000 blocks (about 33 minutes), 12500 blocks (about 42 minutes)");
});

test("a 429 is retried with backoff; other errors and a fifth 429 are thrown", async () => {
  let n = 0;
  assert.equal(await withRetry(async () => (++n < 3 ? Promise.reject(new Error("HTTP request failed. Status: 429")) : "ok"), 5, 1), "ok");
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(withRetry(async () => { n++; throw new Error("execution reverted"); }, 5, 1), /reverted/);
  assert.equal(n, 1);
  n = 0;
  await assert.rejects(withRetry(async () => { n++; throw new Error("Too Many Requests"); }, 5, 1), /Too Many/);
  assert.equal(n, 5);
  assert.ok(isRateLimit("over rate limit") && !isRateLimit("block range 4290"));
});

test("chunked getLogs retries a rate-limited chunk instead of dropping it", async () => {
  let failed = false;
  process.env.RETRY_BASE_MS = "1";
  const logs = await logsInChunks(async (a: bigint, b: bigint) => {
    if (b - a + 1n > 100n) throw new Error("ranges over 100 blocks are not supported");
    if (a === 100n && !failed) { failed = true; throw new Error("Status: 429"); }
    return [a];
  }, 0n, 299n, "retry-test");
  assert.deepEqual(logs, [0n, 100n, 200n]);
});

test("scanLogs reads old blocks from the log RPC once, and the newest blocks from RPC_URL every time", async () => {
  const pub = { getBlockNumber: async () => 10_000n }, logs = { getBlockNumber: async () => 10_000n };
  const c = { pub, logs, rpcs: { pub: "main", logs: "wide" } };
  const asked: [string, bigint, bigint][] = [];
  const get = async (client: unknown, a: bigint, b: bigint) => {
    const who = client === logs ? "wide" : "main";
    if (who === "main" && b - a + 1n > 200n) throw new Error("eth_getLogs is limited to a 200 range");
    asked.push([who, a, b]);
    return [`${who}:${a}`];
  };
  const tail = 10_000n - TAIL_BLOCKS + 1n;
  assert.deepEqual(await scanLogs(c, "t1", get, 1000n, 10_000n), ["wide:1000", `main:${tail}`]);
  assert.deepEqual(asked, [["wide", 1000n, tail - 1n], ["main", tail, 10_000n]]);
  asked.length = 0;
  // next scan, 500 blocks later: only the new old blocks go to the log RPC, the cached logs are kept
  logs.getBlockNumber = async () => 10_500n;
  const tail2 = 10_500n - TAIL_BLOCKS + 1n;
  assert.deepEqual(await scanLogs(c, "t1", get, 1000n, 10_500n), ["wide:1000", `wide:${tail}`, `main:${tail2}`]);
  assert.deepEqual(asked, [["wide", tail, tail2 - 1n], ["main", tail2, 10_500n]]);
  // a log RPC that is behind hands the blocks it has not seen to RPC_URL, so no new post is missed
  asked.length = 0;
  logs.getBlockNumber = async () => 9_000n;
  await scanLogs(c, "t2", get, 8_000n, 10_000n);
  assert.deepEqual(asked.filter((x) => x[0] === "wide"), [["wide", 8_000n, 9_000n]]);
  assert.equal(asked.filter((x) => x[0] === "main")[0][1], 9_001n);
});

test("AMOUNT sells less than the tranche size, never more", () => {
  const p = { balance: 100_000n * 10n ** 18n, trancheMax: 50_000n * 10n ** 18n, sold: 2 };
  assert.equal(trancheAmount(p, 0n), 50_000n * 10n ** 18n);
  assert.equal(trancheAmount(p, amountCap({ AMOUNT: "12000" })), 12_000n * 10n ** 18n);
  assert.equal(trancheAmount(p, amountCap({ AMOUNT: "90000" })), 50_000n * 10n ** 18n);
  assert.equal(trancheAmount({ ...p, balance: 5n * 10n ** 18n }, amountCap({ AMOUNT: "12000" })), 5n * 10n ** 18n);
  assert.throws(() => amountCap({ AMOUNT: "0" }), /positive/);
  // AMOUNT_TRANCHE=4: tranche 3 (sold = 2) sells in full, tranche 4 sells AMOUNT
  assert.equal(trancheAmount(p, amountCap({ AMOUNT: "12000" }), 4), 50_000n * 10n ** 18n);
  assert.equal(trancheAmount({ ...p, sold: 3 }, amountCap({ AMOUNT: "12000" }), 4), 12_000n * 10n ** 18n);
});
