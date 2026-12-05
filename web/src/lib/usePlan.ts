import { useEffect, useState, useSyncExternalStore } from "react";
import type { Address, Hex } from "viem";
import type { PlanData } from "./planData";

type TxLink = { label: string; hash: Hex; kind: "allowed" | "refused" | "step" };
/** public/data/base-sepolia.json, copied from deployments/ at build time by scripts/testnet-data.ts */
export type Testnet = { chainId: number; deployment: { plan: Address; deployBlock: number; account: Address }; addresses: { name: string; address: Address }[]; txs: TxLink[] };
type Live = { deployment: string; snapshot: string; rpc: string; logRpcs: [string, number][]; explorer: string };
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

/** The live plan on Base Sepolia, read in the browser; if the RPC cannot be read, the last saved read of it. */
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
    // one quick request first, so an unreachable RPC falls back at once instead of after every retry
    const probe = await fetch(cfg.rpc, {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    }).then((r) => (r.status === 429 ? { result: net.chainId } : r.json())); // rate-limited is reachable: the reads below retry
    if (Number(probe.result) !== net.chainId) throw new Error(`RPC answered chain ${probe.result}`);
    const client = baseClient(cfg.rpc, net.chainId);
    const read = async () => {
      // state from the configured RPC; event logs from the first endpoint whose eth_getLogs range answers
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
    return { ...withAccountReleaseTimes(d), personas: s.personas, rpc: cfg.rpc, explorer: cfg.explorer, testnet: true };
  } catch (e) {
    console.warn("live read failed, showing the last saved read of Base Sepolia", e);
    const d: PlanData = await fetch(cfg.snapshot).then((r) => r.json());
    return { ...d, personas: s.personas, explorer: cfg.explorer, testnet: true, snapshot: cfg.snapshot };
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
    load(v).then((d) => { if (on) { setData(d); again(d); } });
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
