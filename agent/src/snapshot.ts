// Saves what the public page shows for a deployment, so the hosted site can replay a run when no live plan exists.
// Usage: DEPLOY_NAME=fork RPC_URL=http://127.0.0.1:8545 LABEL="..." npx tsx src/snapshot.ts
// MERGE_INTO=<name> only adds the governed-account reads to web/public/data/<name>.json and leaves the rest of that
// recording alone. Use it when the recorded chain is gone and DEPLOY_NAME is a replay of the same setup (same keys,
// so the same account and plan addresses); it refuses any other deployment.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, http, type PublicClient } from "viem";
import { base } from "viem/chains";
import { readGovernance } from "../../web/src/lib/governance.js";
import { readPlanData, type PlanData } from "../../web/src/lib/planData.js";
import { attempt, type Attempt } from "../../web/src/lib/simulate.js";
import { ROOT, type Deployment } from "./config.js";

const name = process.env.DEPLOY_NAME ?? "fork";
const d = JSON.parse(readFileSync(`${ROOT}deployments/${name}.json`, "utf8")) as Deployment;
const client = createPublicClient({ chain: base, transport: http(process.env.RPC_URL ?? "http://127.0.0.1:8545") }) as PublicClient;
const out = (file: string) => `${ROOT}web/public/data/${file}.json`;

if (process.env.MERGE_INTO) {
  const file = out(process.env.MERGE_INTO);
  const rec = JSON.parse(readFileSync(file, "utf8")) as PlanData;
  for (const k of ["account", "plan", "owner", "agent", "token"] as const) {
    if (rec[k].toLowerCase() !== d[k].toLowerCase()) throw new Error(`${k} differs: recorded ${rec[k]}, ${name} has ${d[k]}; not the same setup`);
  }
  const g = await readGovernance(client, d.account, d.owner);
  // the replay has not filed the recorded run's plan change, so the pending list comes from the recording's own events
  g.pending = rec.changes
    .filter((c) => c.status === "pending")
    .map((c) => ({ txId: c.txId, operation: "BROADCASTER_UPDATE", releaseTime: c.releaseAt, requester: rec.owner, target: rec.account, newBroadcaster: c.to }));
  g.note = `The recorded chain is gone, so the roles and whitelist come from a replay of this run's setup on a fresh Base fork (same keys, same account and plan). The pending change is from the recording's own events.`;
  rec.governance = g;
  writeFileSync(file, JSON.stringify(rec, null, 2) + "\n");
  console.log(`${g.roles.length} roles, ${g.whitelist[0].targets.length} whitelisted target(s), ${g.pending.length} pending -> ${file}`);
  process.exit(0);
}

const data = await readPlanData(client, d.plan, d.deployBlock, process.env.LABEL ?? `recorded from ${name}`);
data.source = "recorded";
data.governance = await readGovernance(client, d.account, d.owner);
// what the deployed contracts answered to each off-plan move at this moment, for the How page to replay
data.attempts = {};
for (const w of ["early", "big", "elsewhere", "talkedDown", "founderRelays", "founderSigns", "drain", "changeNow"] as Attempt[]) {
  const { refused, says } = await attempt(client, data, w);
  data.attempts[w] = { refused, says };
}
mkdirSync(`${ROOT}web/public/data`, { recursive: true });
writeFileSync(out(name), JSON.stringify(data, null, 2) + "\n");
console.log(`${data.sales.length} sales, ${data.changes.length} plan changes -> web/public/data/${name}.json`);
