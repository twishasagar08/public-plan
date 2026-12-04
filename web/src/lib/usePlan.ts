import { useEffect, useState } from "react";
import type { Address } from "viem";
import type { PlanData } from "./planData";

type Site = { live: { plan: Address; deployBlock: number; rpc: string } | null; snapshot: string };

let cache: Promise<PlanData> | null = null;

/** The live plan on Base when one is configured, else (or on any failure) the recorded run. */
function load(): Promise<PlanData> {
  cache ??= (async () => {
    const site: Site = await fetch("/data/site.json").then((r) => r.json());
    const recorded = () => fetch(site.snapshot).then((r) => r.json() as Promise<PlanData>);
    if (!site.live) return recorded();
    try {
      const { baseClient, readPlanData } = await import("./planData");
      const live = readPlanData(baseClient(site.live.rpc), site.live.plan, site.live.deployBlock);
      const timeout = new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), 15_000));
      const d = await Promise.race([live, timeout]);
      d.rpc = site.live.rpc;
      return d;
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
