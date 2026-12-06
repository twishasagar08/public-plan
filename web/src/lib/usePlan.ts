import { useEffect, useState, useSyncExternalStore } from "react";
import type { Address } from "viem";
import type { PlanData, TxLink } from "./planData";

/** public/data/<name>.json, copied from deployments/ at build time by scripts/testnet-data.ts */
export type Testnet = { chainId: number; deployment: { plan: Address; deployBlock: number; account: Address }; addresses: { name: string; address: Address }[]; txs: TxLink[] };
type Live = { rpc: string; rpcs?: string[]; logRpcs: [string, number][]; explorer: string };
type Site = { live: Live; recorded: { snapshot: string; date: string }; personas?: Record<string, string>; books?: string };
/** public/data/plans.json, written by scripts/testnet-data.ts: the Base Sepolia plans that exist, which one is live
 *  (the newest), which one is shown as the recorded first plan, and the desk transcripts present under /data/books. */
/** One note per tranche the agent sold, from deployments/<name>.agent.json: who decided, and the whole-tranche swap
 *  quote it had when it decided. */
export type AgentNote = { tranche: number; by: string; path?: string; swapWei?: string; steps?: { reply: string; action?: unknown; error?: string }[] };
type PlanEntry = { deployment: string; snapshot: string | null; books: string; rounding: "up" | "1wei"; plan: string; sold?: number; tranches?: number; personas?: Record<string, string>; agent?: AgentNote[] };
export type Plans = { live: string; first: string | null; plans: Record<string, PlanEntry>; bookFiles: string[] };

/** Which run the pages show: the live testnet plan, the first Base Sepolia plan as recorded, or the Base fork run. */
export type View = "live" | "first" | "fork";

// dev only: VITE_FORK_* in web/.env.development.local points the live view at a local Base fork
const env = import.meta.env;
const devFork = env.DEV && env.VITE_FORK_PLAN
  ? { plan: env.VITE_FORK_PLAN as Address, deployBlock: Number(env.VITE_FORK_BLOCK), rpc: env.VITE_FORK_RPC ?? "http://127.0.0.1:8545" }
  : null;

const timeout = (ms: number) => new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), ms));
const json = <T>(url: string) => fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json() as Promise<T>; });
/** Caches a promise, but forgets a rejected one so the next call asks again. */
function once<T>(get: () => Promise<T>) {
  let p: Promise<T> | null = null;
  return () => (p ??= get().catch((e) => { p = null; throw e; }));
}
const getSite = once(() => json<Site>("/data/site.json"));
export const getPlans = once(() => json<Plans>("/data/plans.json"));
const records: Record<string, () => Promise<Testnet>> = {};
/** The deployment record of a Base Sepolia plan: the live one by default. */
export const getTestnet = async (name?: string): Promise<Testnet> => {
  const p = await getPlans();
  const n = name ?? p.live;
  return (records[n] ??= once(() => json<Testnet>(p.plans[n].deployment)))();
};

/** The run recorded on a Base mainnet fork, with its desk transcripts and our own buyer agents' names. */
async function loadFork(): Promise<PlanData> {
  const [s, p] = await Promise.all([getSite(), getPlans()]);
  const d: PlanData = await json(s.recorded.snapshot);
  // the fork ran the first contract, whose auctions could sweep up to 1 wei under the limit
  return { ...d, personas: { ...s.personas, ...d.personas }, books: d.books ?? s.books, bookFiles: p.bookFiles, snapshot: s.recorded.snapshot, rounding: "1wei" };
}

/** What every view of a Base Sepolia plan carries besides the chain's own data. */
async function extras(name: string) {
  const [s, p, net] = await Promise.all([getSite(), getPlans(), getTestnet(name)]);
  const e = p.plans[name];
  return {
    personas: { ...s.personas, ...e.personas }, explorer: s.live.explorer, testnet: true, links: net.txs,
    books: e.books, bookFiles: p.bookFiles, rounding: e.rounding, run: name,
  };
}

/** The last saved read of a plan (scripts/testnet-data.ts), with the labelled transactions from deployments/. */
const saved: Record<string, () => Promise<PlanData>> = {};
export async function getSaved(name: string): Promise<PlanData> {
  const p = await getPlans();
  const snap = p.plans[name]?.snapshot;
  if (!snap) throw new Error(`no saved read of ${name} yet`);
  return (saved[name] ??= once(() => json<PlanData>(snap)))();
}
async function loadSaved(name: string, loading: boolean): Promise<PlanData> {
  const [d, x] = await Promise.all([getSaved(name), extras(name)]);
  return { ...d, ...x, snapshot: (await getPlans()).plans[name].snapshot!, loading };
}

/** The first Base Sepolia plan, which sold all its tranches: shown as recorded, from its saved read. */
async function loadFirst(): Promise<PlanData> {
  const p = await getPlans();
  if (!p.first) throw new Error("no first plan to show");
  const d = await loadSaved(p.first, false);
  return { ...d, source: "recorded", label: `First Base Sepolia plan, recorded · test token ${d.symbol}` };
}

/** Asks each RPC for its chain id at once; returns the ones that answered for this chain, in the configured order. A
 *  rate-limited RPC is reachable (its reads are retried), so it stays in the list, after the others. */
async function reachable(rpcs: string[], chainId: number): Promise<string[]> {
  const answers = await Promise.all(rpcs.map((rpc) =>
    fetch(rpc, {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    }).then(async (r) => (r.status === 429 ? "busy" : Number((await r.json()).result) === chainId ? "ok" : "wrong")).catch(() => "down")));
  return [...rpcs.filter((_, i) => answers[i] === "ok"), ...rpcs.filter((_, i) => answers[i] === "busy")];
}

/** The live plan on Base Sepolia, read in the browser; if no RPC can be read, the last saved read of it. */
async function loadLive(prev?: PlanData): Promise<PlanData> {
  const [s, p] = await Promise.all([getSite(), getPlans()]);
  const cfg = s.live, name = p.live;
  const [{ baseClient, readPlanData, withAccountReleaseTimes, withProposedPlans }, { readGovernance }, { readRefused }] = await Promise.all([
    import("./planData"), import("./governance"), import("./simulate"),
  ]);
  if (devFork) {
    const client = baseClient(devFork.rpc);
    const d = await readPlanData(client, devFork.plan, devFork.deployBlock, "live on a Base mainnet fork");
    d.governance = await readGovernance(client, d.account, d.owner).catch(() => undefined);
    await withProposedPlans(client, d).catch(() => undefined);
    return { ...withAccountReleaseTimes(d), rpc: devFork.rpc, fork: true };
  }
  const net = await getTestnet(name);
  try {
    // the last live read, else the saved read: event logs up to its block are already in it, so only newer blocks are scanned
    const since = prev?.source === "live" && !prev.fork ? prev : await getSaved(name).catch(() => undefined);
    // one quick request to each RPC first, so an unreachable one is dropped at once instead of after every retry
    const rpcs = await reachable(cfg.rpcs ?? [cfg.rpc], net.chainId);
    if (!rpcs.length) throw new Error("no RPC answered");
    const client = baseClient(rpcs, net.chainId); // viem fallback: a failed or rate-limited request goes to the next RPC
    const read = async () => {
      // state from the RPCs above; event logs from the first endpoint whose eth_getLogs range answers
      for (const [rpc, step] of cfg.logRpcs) {
        try {
          return await readPlanData(client, net.deployment.plan, net.deployment.deployBlock, "", { client: baseClient(rpc, net.chainId), step: BigInt(step) }, since);
        } catch (e) {
          console.warn(`logs from ${rpc} failed`, e);
        }
      }
      throw new Error("no log endpoint answered");
    };
    const d = await Promise.race([read(), timeout(25_000)]);
    d.label = `Base Sepolia testnet · test token ${d.symbol}`;
    // a refused transaction never changes, so one the saved read already decoded is not replayed
    const refusedTxs = net.txs.filter((t) => t.kind === "refused");
    // (one saved before reads kept the sender is read again, so the page can say who sent it)
    const known = new Map((since?.refused ?? []).filter((r) => r.says && r.status && r.from).map((r) => [r.tx.toLowerCase(), r]));
    // the account panel, the refused transactions and the proposed plan are extra: if their reads fail, the plan still shows
    const [g, refused] = await Promise.all([
      Promise.race([readGovernance(client, d.account, d.owner), timeout(12_000)]).catch((e) => (console.warn("account read failed", e), undefined)),
      Promise.race([Promise.all(refusedTxs.map((t) => known.get(t.hash.toLowerCase()) ?? readRefused(client, t.label, t.hash))), timeout(12_000)])
        .catch(() => refusedTxs.map((t) => known.get(t.hash.toLowerCase()) ?? { label: t.label, tx: t.hash })),
      Promise.race([withProposedPlans(client, d), timeout(12_000)]).catch(() => undefined),
    ]);
    d.governance = g;
    d.refused = refused;
    // only the deployment script's own sale (scripts/testnet/links.py names it for SellTranche.s.sol)
    d.scripted = net.txs.filter((t) => t.kind === "allowed" && /agent-signed tranche sold through the plan/.test(t.label)).map((t) => t.hash);
    return { ...withAccountReleaseTimes(d), ...(await extras(name)), rpc: rpcs[0], rpcs };
  } catch (e) {
    console.warn("live read failed, showing the last saved read of Base Sepolia", e);
    return loadSaved(name, false);
  }
}

// the chosen view, shared by every page; ?run=first opens the first Base Sepolia plan, ?run=fork the recorded fork run
const param = typeof location !== "undefined" ? new URLSearchParams(location.search).get("run") : null;
let view: View = param === "fork" ? "fork" : param === "first" ? "first" : "live";
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
export function setView(v: View) {
  view = v;
  const u = new URL(location.href);
  if (v === "live") u.searchParams.delete("run");
  else u.searchParams.set("run", v);
  history.replaceState(history.state, "", u);
  notify();
}
const subscribe = (f: () => void) => (listeners.add(f), () => { listeners.delete(f); });
export function useView(): View {
  return useSyncExternalStore(subscribe, () => view);
}

/** The views this build can show: the first plan's tab only once a newer plan is the live one. */
export function useViews(): { plans: Plans | null; views: View[] } {
  const [plans, setPlans] = useState<Plans | null>(null);
  useEffect(() => {
    let on = true;
    getPlans().then((p) => { if (!on) return; setPlans(p); if (view === "first" && !p.first) setView("live"); }).catch(() => undefined);
    return () => { on = false; };
  }, []);
  return { plans, views: plans?.first ? ["live", "first", "fork"] : ["live", "fork"] };
}

const cache: Partial<Record<View, Promise<PlanData>>> = {};
const settled: Partial<Record<View, boolean>> = {}; // the first read of the view has landed
const failed: Partial<Record<View, boolean>> = {}; // the view could not be read at all, not even a saved read
const REFRESH_MS = 120_000; // the live plan is read again every two minutes, so new tranches and bids appear

function load(v: View, fresh = false, prev?: PlanData): Promise<PlanData> {
  if (!cache[v]) {
    const p = (cache[v] = v === "fork" ? loadFork() : v === "first" ? loadFirst() : loadLive());
    p.catch(() => { if (cache[v] === p) delete cache[v]; }); // a failed read is asked again, never kept
  } else if (fresh) {
    // a fresh read replaces the cached one only when it is live, so a failed refresh never downgrades the page
    const next = loadLive(prev);
    next.then((d) => { if (d.source === "live") cache[v] = next; }).catch(() => undefined);
    return next;
  }
  return cache[v]!;
}

/** True while the chosen view could not be read at all (no RPC answered and no saved read exists yet). */
export function useLoadFailed(): boolean {
  return useSyncExternalStore(subscribe, () => !!failed[view]);
}

export function usePlan() {
  const v = useView();
  const [data, setData] = useState<PlanData | null>(null);
  useEffect(() => {
    let on = true;
    setData(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // read the live plan again: soon after a fallback to the saved read, else every two minutes
    const again = (d: PlanData) => {
      if (v !== "live" || !on) return;
      timer = setTimeout(() => {
        if (document.visibilityState !== "visible") return again(d);
        load(v, true, d).then((n) => { if (!on) return; if (n.source === "live") setData(n); again(n); }).catch(() => on && again(d));
      }, d.source === "live" ? REFRESH_MS : 15_000);
    };
    const first = () => load(v).then(
      (d) => { settled[v] = true; if (failed[v]) { failed[v] = false; notify(); } if (on) { setData(d); again(d); } },
      () => { if (!failed[v]) { failed[v] = true; notify(); } if (on) timer = setTimeout(first, 15_000); }, // try again in 15 s
    );
    // the live view shows the saved read at once, labelled with its time, and swaps in the live read when it lands
    if (v === "live" && !devFork && !settled.live) getPlans().then((p) => loadSaved(p.live, true)).then((d) => { if (on && !settled.live) setData(d); }).catch(() => undefined);
    first();
    return () => { on = false; clearTimeout(timer); };
  }, [v]);
  return data;
}

/** Seconds that keep ticking, so countdowns move. A public chain's times are real, so its clock is the wall clock; a
 *  live fork ticks from its own head; a recorded run stays at the time of recording. */
export function useClock(d: PlanData | null) {
  const mode = !d ? null : d.fork ? "fork" : d.source === "recorded" ? null : "wall";
  const forkNow = d?.now;
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!mode) return;
    const t0 = performance.now(), base = mode === "wall" ? Date.now() / 1000 : forkNow!;
    const tick = () => setNow(Math.floor(base + (performance.now() - t0) / 1000));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [mode, forkNow]);
  return mode && now ? now : d?.now ?? 0;
}
