import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { loadConfig } from "./config.js";
import { saveTranscript, transcriptFile } from "./desk.js";
import { noteTx, setTxHeader } from "./txlog.js";

const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;
const net = { explorer: "https://sepolia.basescan.org" };

test("each deployment name keeps its own book transcripts", () => {
  const dir = mkdtempSync(`${tmpdir()}/pp-books-`);
  try {
    assert.ok(transcriptFile("base-sepolia-2", 0, 1).endsWith("web/public/data/books/base-sepolia-2-t0-r1.json"));
    saveTranscript("base-sepolia", 0, 1, { old: true }, dir);
    saveTranscript("base-sepolia-2", 0, 1, { at: "now", fee: 1n }, dir);
    assert.deepEqual(JSON.parse(readFileSync(`${dir}/base-sepolia-t0-r1.json`, "utf8")), { old: true });
    assert.deepEqual(JSON.parse(readFileSync(`${dir}/base-sepolia-2-t0-r1.json`, "utf8")), { at: "now", fee: "1" });
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("DEPLOY_NAME picks the deployment the agent reads", () => {
  assert.equal(loadConfig({ DEPLOY_NAME: "base-sepolia" }).name, "base-sepolia");
  assert.throws(() => loadConfig({ DEPLOY_NAME: "no-such-deployment" }), /no-such-deployment\.json/);
});

test("transactions are noted in the deployment's .txs and .links.md; a reverted one is marked REFUSED", () => {
  const dir = mkdtempSync(`${tmpdir()}/pp-txs-`);
  try {
    const cfg = { name: "base-sepolia-2", net };
    noteTx(cfg, "agentOpenBook1", "no record without a .txs file", h(1), "success", dir);
    assert.equal(existsSync(`${dir}/base-sepolia-2.links.md`), false); // fork runs leave nothing behind
    writeFileSync(`${dir}/base-sepolia-2.txs`, "cloneBlox 0xabc\n");
    writeFileSync(`${dir}/base-sepolia.txs`, "old 0xdef\n");
    setTxHeader("The agent CLI on base-sepolia-2");
    noteTx(cfg, "agentOpenBook1", "OPEN: the agent opens the book for tranche 1", h(2), "success", dir);
    noteTx(cfg, "agentQ1", "Q: the agent asks 0x1111…1111", h(3), "success", dir);
    noteTx(cfg, "agentQ1", "Q: the agent asks 0x2222…2222", h(4), "success", dir);
    noteTx(cfg, "agentAuction1", "the agent sells\ntranche 1", h(5), "reverted", dir);
    assert.deepEqual(readFileSync(`${dir}/base-sepolia-2.txs`, "utf8").trim().split("\n").map((l) => l.split(" ")[0]),
      ["cloneBlox", "agentOpenBook1", "agentQ1", "agentQ1-2", "REFUSED:agentAuction1"]);
    const md = readFileSync(`${dir}/base-sepolia-2.links.md`, "utf8");
    assert.match(md, /^\n### The agent CLI on base-sepolia-2 \(from \d{4}-\d\d-\d\d \d\d:\d\d UTC\)\n/);
    assert.ok(md.includes(`- OPEN: the agent opens the book for tranche 1: https://sepolia.basescan.org/tx/${h(2)}\n`));
    assert.ok(md.includes(`- REFUSED: the agent sells tranche 1: https://sepolia.basescan.org/tx/${h(5)}\n`));
    assert.equal(md.match(/###/g)!.length, 1); // one header per process
    assert.equal(readFileSync(`${dir}/base-sepolia.txs`, "utf8"), "old 0xdef\n"); // the first deployment's record is untouched
    // a local fork of the same chain never writes into the real record
    noteTx({ ...cfg, rpc: "http://127.0.0.1:8560" }, "forkTx", "a fork transaction", h(6), "success", dir);
    assert.ok(!readFileSync(`${dir}/base-sepolia-2.txs`, "utf8").includes("forkTx"));
  } finally {
    rmSync(dir, { recursive: true });
  }
});
