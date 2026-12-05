// Before the build: copies the Base Sepolia deployment record (deployments/base-sepolia.json and .links.md, written by
// scripts/testnet/deploy.sh) into public/data/base-sepolia.json, then saves a fresh read of the live plan as
// public/data/base-sepolia-snapshot.json, which the site shows only when it cannot reach the RPC.
// Run: node scripts/testnet-data.ts   (SKIP_SNAPSHOT=1 keeps the saved snapshot; a failed read keeps it too)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Address, Hex } from "viem";
import { readGovernance } from "../src/lib/governance.ts";
import { baseClient, readPlanData, withAccountReleaseTimes, type LogSource } from "../src/lib/planData.ts";
import { attempt, readRefused, type Attempt } from "../src/lib/simulate.ts";

const here = (p: string) => new URL(p, import.meta.url);
const SRC = here("../../deployments/");
const OUT = here("../public/data/base-sepolia.json");
const SNAP = here("../public/data/base-sepolia-snapshot.json");
const site = JSON.parse(readFileSync(here("../public/data/site.json"), "utf8"));
const cfg = site.live as { rpc: string; rpcs?: string[]; logRpcs: [string, number][]; explorer: string };

export type TxLink = { label: string; hash: Hex; kind: "allowed" | "refused" | "step" };
export type Testnet = { source: string; chainId: number; deployment: Record<string, string | number>; addresses: { name: string; address: Address }[]; txs: TxLink[] };

if (existsSync(new URL("base-sepolia.links.md", SRC))) {
  const deployment = JSON.parse(readFileSync(new URL("base-sepolia.json", SRC), "utf8"));
  const md = readFileSync(new URL("base-sepolia.links.md", SRC), "utf8");
  const addresses = [...md.matchAll(/^- ([\w ]+): https:\/\/sepolia\.basescan\.org\/address\/(0x[0-9a-fA-F]{40})$/gm)].map((m) => ({ name: m[1], address: m[2] as Address }));
  const txs = [...md.matchAll(/^- (.+): https:\/\/sepolia\.basescan\.org\/tx\/(0x[0-9a-fA-F]{64})$/gm)].map((m): TxLink => {
    const kind = m[1].startsWith("REFUSED:") ? "refused" : m[1].startsWith("ALLOWED:") ? "allowed" : "step";
    return { label: m[1].replace(/^(REFUSED|ALLOWED):\s*/, ""), hash: m[2] as Hex, kind };
  });
  if (deployment.chainId !== 84532 || !txs.length) throw new Error("deployments/base-sepolia.* is not a Base Sepolia record");
  const out: Testnet = { source: "deployments/base-sepolia.json and deployments/base-sepolia.links.md", chainId: deployment.chainId, deployment, addresses, txs };
  writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(`base-sepolia: ${addresses.length} addresses, ${txs.length} transactions (${txs.filter((t) => t.kind === "refused").length} refused) -> public/data/base-sepolia.json`);
} else if (!existsSync(OUT)) {
  throw new Error("no deployments/base-sepolia.links.md and no public/data/base-sepolia.json");
} else console.log("base-sepolia: deployments/ not present, keeping public/data/base-sepolia.json");

if (process.env.SKIP_SNAPSHOT) process.exit(0);
const net = JSON.parse(readFileSync(OUT, "utf8")) as Testnet;
try {
  const client = baseClient(cfg.rpcs ?? cfg.rpc, net.chainId);
  let data;
  for (const [rpc, step] of cfg.logRpcs) {
    const logs: LogSource = { client: baseClient(rpc, net.chainId), step: BigInt(step) };
    try {
      data = await readPlanData(client, net.deployment.plan as Address, Number(net.deployment.deployBlock), "", logs);
      break;
    } catch (e) {
      console.warn(`logs from ${rpc} failed: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  if (!data) throw new Error("no log endpoint answered");
  data.governance = await readGovernance(client, data.account, data.owner);
  withAccountReleaseTimes(data);
  data.refused = await Promise.all(net.txs.filter((t) => t.kind === "refused").map((t) => readRefused(client, t.label, t.hash)));
  data.scripted = net.txs.filter((t) => t.kind === "allowed" && /agent-signed tranche sold through the plan/.test(t.label)).map((t) => t.hash);
  data.attempts = {};
  for (const w of ["early", "big", "elsewhere", "talkedDown", "founderRelays", "founderSigns", "drain", "changeNow"] as Attempt[]) {
    const { refused, says, ahead } = await attempt(client, data, w);
    data.attempts[w] = { refused, says, ...(ahead ? { ahead } : {}) };
  }
  Object.assign(data, { label: `Base Sepolia testnet · test token ${data.symbol}`, source: "snapshot", readAt: Math.floor(Date.now() / 1000), testnet: true, explorer: cfg.explorer });
  writeFileSync(SNAP, JSON.stringify(data, null, 2) + "\n");
  console.log(`base-sepolia snapshot: block ${data.block}, ${data.sold}/${data.tranches} sold, ${data.sales.length} sale events, ${data.changes.length} plan changes -> public/data/base-sepolia-snapshot.json`);
} catch (e) {
  if (!existsSync(SNAP)) throw e;
  console.warn(`base-sepolia snapshot not refreshed (${(e as Error).message.split("\n")[0]}); keeping the saved one`);
}
