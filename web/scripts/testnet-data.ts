// Before the build: for each Base Sepolia plan listed in public/data/site.json ("plans", newest first), copies its
// deployment record (deployments/<name>.json and .links.md, written by scripts/testnet/deploy.sh) into
// public/data/<name>.json and saves a fresh read of the plan as public/data/<name>-snapshot.json. The site shows a
// snapshot while the live read loads, when the RPC cannot be read, and as the whole view of a finished plan.
// Then writes public/data/plans.json: which plans exist, which one is live, and which desk transcripts are present, so
// the site never asks for a file that is not there.
// Run: node scripts/testnet-data.ts   (SKIP_SNAPSHOT=1 keeps the saved snapshots; a failed read keeps the saved one too.
// DEPLOYMENTS_DIR points at another deployments/ folder.)
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { Address, Hex } from "viem";
import { readGovernance } from "../src/lib/governance.ts";
import { baseClient, readPlanData, withAccountReleaseTimes, withProposedPlans, type LogSource, type PlanData } from "../src/lib/planData.ts";
import { attempt, readRefused, type Attempt } from "../src/lib/simulate.ts";

const here = (p: string) => new URL(p, import.meta.url);
const SRC = process.env.DEPLOYMENTS_DIR ? pathToFileURL(process.env.DEPLOYMENTS_DIR.replace(/\/?$/, "/")) : here("../../deployments/");
const DATA = here("../public/data/");
const site = JSON.parse(readFileSync(new URL("site.json", DATA), "utf8")) as {
  live: { rpc: string; rpcs?: string[]; logRpcs: [string, number][]; explorer: string };
  plans: { name: string; books: string; rounding: "up" | "1wei"; first?: boolean }[];
};
const cfg = site.live;

export type TxLink = { label: string; hash: Hex; kind: "allowed" | "refused" | "step" };
export type Testnet = { source: string; chainId: number; deployment: Record<string, string | number>; addresses: { name: string; address: Address }[]; txs: TxLink[] };
/** What the agent's own record (deployments/<name>.agent.json, written by agent/src/cli.ts) adds to each sale for the
 *  Plan page's model-vs-rules table: who decided, and the whole-tranche swap quote the agent had when it decided. */
export type AgentStep = { reply: string; action?: unknown; error?: string };
export type AgentNote = { tranche: number; by: string; path?: string; swapWei?: string; steps?: AgentStep[] };
export type PlanEntry = { deployment: string; snapshot: string | null; books: string; rounding: "up" | "1wei"; plan: string; sold?: number; tranches?: number; personas?: Record<string, string>; agent?: AgentNote[] };

/** deployments/<name>.agent.json -> one note per tranche the agent sold; [] when there is no record. */
function agentNotes(name: string): AgentNote[] {
  const f = new URL(`${name}.agent.json`, SRC);
  if (!existsSync(f)) return [];
  type Rec = {
    decisions?: { tranche: number; by?: string; path?: string; status?: string; facts?: { quoteOut?: string }; steps?: AgentStep[] }[];
    auctions?: { tranche: number; book?: { marketAtDecision?: { swapEth?: number } } }[];
  };
  const rec = JSON.parse(readFileSync(f, "utf8")) as Rec;
  const notes = (rec.decisions ?? []).filter((x) => x.status !== "reverted").map((x): AgentNote => {
    const market = rec.auctions?.find((a) => a.tranche === x.tranche)?.book?.marketAtDecision?.swapEth;
    // the quote in wei where the record has it, else the recorded ETH figure (6 decimals) in wei
    const swapWei = x.facts?.quoteOut ?? (market !== undefined ? String(BigInt(Math.round(market * 1e6)) * 10n ** 12n) : undefined);
    return { tranche: x.tranche, by: x.by ?? "unknown", ...(x.path ? { path: x.path } : {}), ...(swapWei ? { swapWei } : {}),
      // the desk's steps (recorded from tranche 6 on): replies cut short, results left to the books/ transcript
      ...(x.steps?.length ? { steps: x.steps.map((st) => ({ reply: st.reply.slice(0, 600), action: st.action, ...(st.error ? { error: st.error } : {}) })) } : {}) };
  });
  console.log(`${name}: ${notes.length} agent decisions from deployments/${name}.agent.json`);
  return notes;
}

/** deployments/<name>.* -> public/data/<name>.json; false when this plan has no record yet. */
function copyRecord(name: string): boolean {
  const json = new URL(`${name}.json`, SRC), md = new URL(`${name}.links.md`, SRC), out = new URL(`${name}.json`, DATA);
  if (existsSync(json) && existsSync(md)) {
    const deployment = JSON.parse(readFileSync(json, "utf8"));
    const text = readFileSync(md, "utf8");
    const addresses = [...text.matchAll(/^- ([\w ]+): https:\/\/sepolia\.basescan\.org\/address\/(0x[0-9a-fA-F]{40})$/gm)].map((m) => ({ name: m[1], address: m[2] as Address }));
    const txs = [...text.matchAll(/^- (.+): https:\/\/sepolia\.basescan\.org\/tx\/(0x[0-9a-fA-F]{64})$/gm)].map((m): TxLink => {
      const kind = m[1].startsWith("REFUSED:") ? "refused" : m[1].startsWith("ALLOWED:") ? "allowed" : "step";
      return { label: m[1].replace(/^(REFUSED|ALLOWED):\s*/, ""), hash: m[2] as Hex, kind };
    });
    if (deployment.chainId !== 84532 || !deployment.plan || !txs.length) {
      console.warn(`${name}: deployments/${name}.* is not a complete Base Sepolia record yet; skipped`);
      return existsSync(out);
    }
    const record: Testnet = { source: `deployments/${name}.json and deployments/${name}.links.md`, chainId: deployment.chainId, deployment, addresses, txs };
    writeFileSync(out, JSON.stringify(record, null, 2) + "\n");
    console.log(`${name}: ${addresses.length} addresses, ${txs.length} transactions (${txs.filter((t) => t.kind === "refused").length} refused) -> public/data/${name}.json`);
    return true;
  }
  if (existsSync(json) || existsSync(md)) console.warn(`${name}: only one of deployments/${name}.json and .links.md exists; skipped`);
  if (existsSync(out)) { console.log(`${name}: no record in deployments/, keeping public/data/${name}.json`); return true; }
  console.log(`${name}: not deployed yet (no deployments/${name}.* and no public/data/${name}.json)`);
  return false;
}

/** A fresh read of one plan, saved as public/data/<name>-snapshot.json; a failed read keeps the saved one. */
async function snapshot(name: string) {
  const net = JSON.parse(readFileSync(new URL(`${name}.json`, DATA), "utf8")) as Testnet;
  const snap = new URL(`${name}-snapshot.json`, DATA);
  try {
    const client = baseClient(cfg.rpcs ?? cfg.rpc, net.chainId);
    let data: PlanData | undefined;
    for (const [rpc, step] of cfg.logRpcs) {
      const logs: LogSource = { client: baseClient(rpc, net.chainId), step: BigInt(step) };
      try {
        data = await readPlanData(client, net.deployment.plan as Address, Number(net.deployment.deployBlock), "", logs);
        break;
      } catch (e) {
        console.warn(`${name}: logs from ${rpc} failed: ${(e as Error).message.split("\n")[0]}`);
      }
    }
    if (!data) throw new Error("no log endpoint answered");
    data.governance = await readGovernance(client, data.account, data.owner);
    withAccountReleaseTimes(data);
    await withProposedPlans(client, data);
    data.refused = await Promise.all(net.txs.filter((t) => t.kind === "refused").map((t) => readRefused(client, t.label, t.hash)));
    data.scripted = net.txs.filter((t) => t.kind === "allowed" && /agent-signed tranche sold through the plan/.test(t.label)).map((t) => t.hash);
    data.attempts = {};
    for (const w of ["early", "big", "elsewhere", "talkedDown", "founderRelays", "founderSigns", "drain", "agentSkips", "changeNow"] as Attempt[]) {
      let a = await attempt(client, data, w);
      if (a.unreached) a = await attempt(baseClient(cfg.rpcs?.at(-1) ?? cfg.rpc, net.chainId), data, w); // once more, on the fallback RPC
      if (a.unreached) { console.warn(`${name}: no answer for "${w}"; not saved`); continue; } // never saved as a refusal
      data.attempts[w] = { refused: a.refused, says: a.says, ...(a.ahead ? { ahead: a.ahead } : {}) };
    }
    Object.assign(data, { label: `Base Sepolia testnet · test token ${data.symbol}`, source: "snapshot", readAt: Math.floor(Date.now() / 1000), testnet: true, explorer: cfg.explorer, run: name });
    writeFileSync(snap, JSON.stringify(data, null, 2) + "\n");
    console.log(`${name} snapshot: block ${data.block}, ${data.sold}/${data.tranches} sold, ${data.sales.length} sale events, ${data.changes.length} plan changes -> public/data/${name}-snapshot.json`);
  } catch (e) {
    if (!existsSync(snap)) { console.warn(`${name}: no snapshot yet and the read failed (${(e as Error).message.split("\n")[0]}); the site reads it live only`); return; }
    console.warn(`${name} snapshot not refreshed (${(e as Error).message.split("\n")[0]}); keeping the saved one`);
  }
}

const present = site.plans.filter((p) => copyRecord(p.name));
if (!present.length) throw new Error(`none of ${site.plans.map((p) => p.name).join(", ")} has a deployment record`);
if (!process.env.SKIP_SNAPSHOT) for (const p of present) await snapshot(p.name);

const plans: Record<string, PlanEntry> = {};
for (const p of present) {
  const net = JSON.parse(readFileSync(new URL(`${p.name}.json`, DATA), "utf8")) as Testnet;
  const snap = new URL(`${p.name}-snapshot.json`, DATA);
  const saved = existsSync(snap) ? (JSON.parse(readFileSync(snap, "utf8")) as PlanData) : null;
  const fresh = saved && saved.plan.toLowerCase() === String(net.deployment.plan).toLowerCase() ? saved : null; // a snapshot of an older record is not used
  plans[p.name] = {
    deployment: `/data/${p.name}.json`,
    snapshot: fresh ? `/data/${p.name}-snapshot.json` : null,
    books: p.books,
    rounding: p.rounding,
    plan: String(net.deployment.plan),
    ...(fresh ? { sold: fresh.sold, tranches: fresh.tranches } : {}),
    // the founder's own demo wallets for this run, when the deployment record names them
    ...(net.deployment.personas && typeof net.deployment.personas === "object" ? { personas: net.deployment.personas as unknown as Record<string, string> } : {}),
    agent: agentNotes(p.name),
  };
}
const live = present[0].name;
const first = site.plans.find((p) => p.first && p.name !== live && plans[p.name]?.snapshot)?.name ?? null;
const books = existsSync(new URL("books/", DATA)) ? readdirSync(new URL("books/", DATA)).filter((f) => f.endsWith(".json")).sort() : [];
writeFileSync(new URL("plans.json", DATA), JSON.stringify({ live, first, plans, bookFiles: books.map((f) => `/data/books/${f}`) }, null, 2) + "\n");
console.log(`plans.json: live ${live}${first ? `, recorded first plan ${first}` : ""}, ${books.length} desk transcripts`);
