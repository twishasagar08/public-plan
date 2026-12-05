import { useEffect, useState } from "react";
import type { Address } from "viem";
import type { PlanData } from "./planData";

type Live = { plan: Address; deployBlock: number; rpc: string; fork?: boolean; label?: string };
type Site = { live: Live | null; snapshot: string; personas?: Record<string, string>; books?: string };

// dev only: VITE_FORK_* in web/.env.development.local points the site at a local Base fork
const env = import.meta.env;
const devFork: Live | null = env.DEV && env.VITE_FORK_PLAN
  ? { plan: env.VITE_FORK_PLAN, deployBlock: Number(env.VITE_FORK_BLOCK), rpc: env.VITE_FORK_RPC ?? "http://127.0.0.1:8545", fork: true, label: "live on a Base mainnet fork" }
  : null;

let cache: Promise<PlanData> | null = null;

/** The live plan on Base when one is configured, else (or on any failure) the recorded run. */
function load(): Promise<PlanData> {
  cache ??= (async () => {
    const site: Site = await fetch("/data/site.json").then((r) => r.json());
    const extra = (d: PlanData) => ({ ...d, personas: { ...site.personas, ...d.personas }, books: d.books ?? (devFork ? "forklive" : site.books) });
    const recorded = () => fetch(site.snapshot).then((r) => r.json() as Promise<PlanData>).then((d) => ({ ...extra(d), snapshot: site.snapshot }));
    const liveCfg = devFork ?? site.live;
    if (!liveCfg) return recorded();
    try {
      const [{ baseClient, readPlanData }, { readGovernance }] = await Promise.all([import("./planData"), import("./governance")]);
      const client = baseClient(liveCfg.rpc);
      const live = readPlanData(client, liveCfg.plan, liveCfg.deployBlock, liveCfg.label);
      const timeout = new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), 15_000));
      const d = await Promise.race([live, timeout]);
      // the account panel is extra: if its reads fail, the plan still shows
      const slow = new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), 10_000));
      d.governance = await Promise.race([readGovernance(client, d.account, d.owner), slow]).catch((e) => (console.warn("account read failed", e), undefined));
      d.rpc = liveCfg.rpc;
      d.fork = liveCfg.fork;
      return extra(d);
    } catch (e) {
      console.warn("live read failed, showing the recorded run", e);
      return recorded();
    }
  })();
  return cache;
}

export function usePlan() {
  const [data, setData] = useState<PlanData | null>(null);
  useEffect(() => {
    let on = true;
    load().then((d) => on && setData(d));
    return () => { on = false; };
  }, []);
  return data;
}

/** Seconds that keep ticking from the data's own clock, so countdowns move. */
export function useClock(start: number | undefined) {
  const [now, setNow] = useState(start ?? 0);
  useEffect(() => {
    if (start === undefined) return;
    const t0 = performance.now();
    setNow(start);
    const id = setInterval(() => setNow(start + Math.floor((performance.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [start]);
  return now;
}
