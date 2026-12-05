import { useEffect, useState, useSyncExternalStore } from "react";
import type { Address } from "viem";
import type { PlanData, TxLink } from "./planData";

/** public/data/base-sepolia.json, copied from deployments/ at build time by scripts/testnet-data.ts */
export type Testnet = { chainId: number; deployment: { plan: Address; deployBlock: number; account: Address }; addresses: { name: string; address: Address }[]; txs: TxLink[] };
type Live = { deployment: string; snapshot: string; rpc: string; rpcs?: string[]; logRpcs: [string, number][]; explorer: string };
type Site = { live: Live | null; recorded: { snapshot: string; date: string }; personas?: Record<string, string>; books?: string };

/** Which run the pages show: the live testnet plan, or the run recorded on a Base mainnet fork. */
export type View = "live" | "fork";

// dev only: VITE_FORK_* in web/.env.development.local points the live view at a local Base fork
const env = import.meta.env;
const devFork = env.DEV && env.VITE_FORK_PLAN
  ? { plan: env.VITE_FORK_PLAN as Address, deployBlock: Number(env.VITE_FORK_BLOCK), rpc: env.VITE_FORK_RPC ?? "http://127.0.0.1:8545" }
  : null;

const timeout = (ms: number) => new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), ms));
let site: Promise<Site> | null = null;
const getSite = () => (site ??= fetch("/data/site.json").then((r) => r.json()));
let testnet: Promise<Testnet> | null = null;
export const getTestnet = (): Promise<Testnet> => (testnet ??= getSite().then((s) => fetch(s.live!.deployment)).then((r) => r.json() as Promise<Testnet>));

/** The run recorded on a Base mainnet fork, with its desk transcripts and our own buyer agents' names. */
async function loadFork(): Promise<PlanData> {
  const s = await getSite();
  const d: PlanData = await fetch(s.recorded.snapshot).then((r) => r.json());
  return { ...d, personas: { ...s.personas, ...d.personas }, books: d.books ?? s.books, snapshot: s.recorded.snapshot };
}

/** The last saved read of the live plan (scripts/testnet-data.ts), with the labelled transactions from deployments/. */
async function loadSaved(loading: boolean): Promise<PlanData> {
  const s = await getSite();
  const [d, net] = await Promise.all([fetch(s.live!.snapshot).then((r) => r.json() as Promise<PlanData>), getTestnet()]);
  return { ...d, personas: s.personas, explorer: s.live!.explorer, testnet: true, snapshot: s.live!.snapshot, links: net.txs, loading };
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
async function loadLive(): Promise<PlanData> {
  const s = await getSite();
  const cfg = s.live!;
  const [{ baseClient, readPlanData, withAccountReleaseTimes }, { readGovernance }, { readRefused }] = await Promise.all([
    import("./planData"), import("./governance"), import("./simulate"),
  ]);
  if (devFork) {
    const client = baseClient(devFork.rpc);
    const d = await readPlanData(client, devFork.plan, devFork.deployBlock, "live on a Base mainnet fork");
    d.governance = await readGovernance(client, d.account, d.owner).catch(() => undefined);
    return { ...withAccountReleaseTimes(d), rpc: devFork.rpc, fork: true };
  }
  const net = await getTestnet();
  try {
    // one quick request to each RPC first, so an unreachable one is dropped at once instead of after every retry
    const rpcs = await reachable(cfg.rpcs ?? [cfg.rpc], net.chainId);
    if (!rpcs.length) throw new Error("no RPC answered");
    const client = baseClient(rpcs, net.chainId); // viem fallback: a failed or rate-limited request goes to the next RPC
    const read = async () => {
      // state from the RPCs above; event logs from the first endpoint whose eth_getLogs range answers
      for (const [rpc, step] of cfg.logRpcs) {
        try {
          return await readPlanData(client, net.deployment.plan, net.deployment.deployBlock, "", { client: baseClient(rpc, net.chainId), step: BigInt(step) });
        } catch (e) {
          console.warn(`logs from ${rpc} failed`, e);
        }
      }
      throw new Error("no log endpoint answered");
    };
    const d = await Promise.race([read(), timeout(25_000)]);
    d.label = `Base Sepolia testnet · test token ${d.symbol}`;
    // the account panel and the refused transactions are extra: if their reads fail, the plan still shows
    const [g, refused] = await Promise.all([
      Promise.race([readGovernance(client, d.account, d.owner), timeout(12_000)]).catch((e) => (console.warn("account read failed", e), undefined)),
      Promise.race([Promise.all(net.txs.filter((t) => t.kind === "refused").map((t) => readRefused(client, t.label, t.hash))), timeout(12_000)])
        .catch(() => net.txs.filter((t) => t.kind === "refused").map((t) => ({ label: t.label, tx: t.hash }))),
    ]);
    d.governance = g;
    d.refused = refused;
    // only the deployment script's own sale (scripts/testnet/links.py names it for SellTranche.s.sol)
    d.scripted = net.txs.filter((t) => t.kind === "allowed" && /agent-signed tranche sold through the plan/.test(t.label)).map((t) => t.hash);
    return { ...withAccountReleaseTimes(d), personas: s.personas, rpc: rpcs[0], rpcs, explorer: cfg.explorer, testnet: true, links: net.txs };
  } catch (e) {
    console.warn("live read failed, showing the last saved read of Base Sepolia", e);
    return loadSaved(false);
  }
}

// the chosen view, shared by every page; ?run=fork opens the recorded run
let view: View = typeof location !== "undefined" && new URLSearchParams(location.search).get("run") === "fork" ? "fork" : "live";
const listeners = new Set<() => void>();
export function setView(v: View) {
  view = v;
  const u = new URL(location.href);
  if (v === "fork") u.searchParams.set("run", "fork");
  else u.searchParams.delete("run");
  history.replaceState(history.state, "", u);
  listeners.forEach((f) => f());
}
export function useView(): View {
  return useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), () => view);
}

const cache: Partial<Record<View, Promise<PlanData>>> = {};
const settled: Partial<Record<View, boolean>> = {}; // the first read of the view has landed
const REFRESH_MS = 120_000; // the live plan is read again every two minutes, so new tranches and bids appear

function load(v: View, fresh = false): Promise<PlanData> {
  if (!cache[v]) cache[v] = v === "fork" ? loadFork() : loadLive();
  else if (fresh) {
    // a fresh read replaces the cached one only when it is live, so a failed refresh never downgrades the page
    const next = loadLive();
    next.then((d) => { if (d.source === "live") cache[v] = next; });
    return next;
  }
  return cache[v]!;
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
        load(v, true).then((n) => { if (!on) return; if (n.source === "live") setData(n); again(n); });
      }, d.source === "live" ? REFRESH_MS : 15_000);
    };
    // the live view shows the saved read at once, labelled with its time, and swaps in the live read when it lands
    if (v === "live" && !devFork && !settled.live) loadSaved(true).then((d) => { if (on && !settled.live) setData(d); }).catch(() => undefined);
    load(v).then((d) => { settled[v] = true; if (on) { setData(d); again(d); } });
    return () => { on = false; clearTimeout(timer); };
  }, [v]);
  return data;
}

/** Seconds that keep ticking, so countdowns move. A public chain's times are real, so its clock is the wall clock; a
 *  live fork ticks from its own head; a recorded fork run stays at the time of recording. */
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
