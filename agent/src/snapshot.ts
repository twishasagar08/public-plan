// Saves what the public page shows for a deployment, so the hosted site can replay a run when no live plan exists.
// Usage: DEPLOY_NAME=fork RPC_URL=http://127.0.0.1:8545 LABEL="..." npx tsx src/snapshot.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, http, type PublicClient } from "viem";
import { base } from "viem/chains";
import { readPlanData } from "../../web/src/lib/planData.js";
import { attempt, type Attempt } from "../../web/src/lib/simulate.js";
import { ROOT, type Deployment } from "./config.js";

const name = process.env.DEPLOY_NAME ?? "fork";
const d = JSON.parse(readFileSync(`${ROOT}deployments/${name}.json`, "utf8")) as Deployment;
const client = createPublicClient({ chain: base, transport: http(process.env.RPC_URL ?? "http://127.0.0.1:8545") }) as PublicClient;
const data = await readPlanData(client, d.plan, d.deployBlock, process.env.LABEL ?? `recorded from ${name}`);
data.source = "recorded";
// what the deployed contracts answered to each off-plan move at this moment, for the How page to replay
data.attempts = {};
for (const w of ["early", "big", "elsewhere", "talkedDown", "founderRelays", "founderSigns", "drain", "changeNow"] as Attempt[]) {
  const { refused, says } = await attempt(client, data, w);
  data.attempts[w] = { refused, says };
}
mkdirSync(`${ROOT}web/public/data`, { recursive: true });
writeFileSync(`${ROOT}web/public/data/${name}.json`, JSON.stringify(data, null, 2) + "\n");
console.log(`${data.sales.length} sales, ${data.changes.length} plan changes -> web/public/data/${name}.json`);
