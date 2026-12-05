import assert from "node:assert/strict";
import { test } from "node:test";
import { logsInChunks, rangeLimit } from "./chain.js";
import { loadConfig, networkFor } from "./config.js";
import { auctionTime, ruleDecision, type Facts } from "./decide.js";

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
  assert.equal(cfg.net.blockSeconds, 2);
});

test("an unknown chain is refused, not run with Base addresses", () => {
  assert.throws(() => networkFor(1), /no network config for chain 1/);
});

test("reads the RPC's getLogs span limit from its error", () => {
  assert.equal(rangeLimit("Details: eth_getLogs is limited to a 200 range"), 200);
  assert.equal(rangeLimit("ranges over 100 blocks are not supported on free plan"), 100);
  assert.equal(rangeLimit("execution reverted"), null);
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
  assert.match(ruleDecision(f, 150).reason, /about 42 minutes/);
  assert.match(ruleDecision(f, 150, { name: "Base Sepolia", blockSeconds: 0.2 }).reason, /about 4 minutes/);
  assert.equal(auctionTime(500, 0.2), "about 100 seconds");
});
