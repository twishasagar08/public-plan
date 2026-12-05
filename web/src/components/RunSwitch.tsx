import { when } from "../lib/format";
import type { PlanData } from "../lib/planData";
import { setView, useView } from "../lib/usePlan";

/** Picks the run every page shows: the live plan on Base Sepolia (default) or the run recorded on a Base mainnet fork. */
export default function RunSwitch({ d }: { d: PlanData | null }) {
  const v = useView();
  return (
    <div className="run-switch">
      <div className="seg" role="tablist" aria-label="Which run to show">
        <button role="tab" aria-selected={v === "live"} className={v === "live" ? "on" : ""} onClick={() => setView("live")} data-cursor="live testnet">
          <span className="dot live" />Live · Base Sepolia
        </button>
        <button role="tab" aria-selected={v === "fork"} className={v === "fork" ? "on" : ""} onClick={() => setView("fork")} data-cursor="recorded run">
          <span className="dot rec" />Recorded · Base fork
        </button>
      </div>
      {d && <p className="src label">{source(d)}</p>}
    </div>
  );
}

/** Where the numbers on the page come from, in one line. */
export function source(d: PlanData) {
  const hosts = (d.rpcs ?? (d.rpc ? [d.rpc] : [])).map((u) => new URL(u).host).join(", falling back to ");
  if (d.source === "live" && d.testnet) return `Testnet, test token ${d.symbol}. Read just now from ${hosts}, block ${d.block.toLocaleString("en-US")}.`;
  if (d.source === "snapshot" && d.loading) return `Saved read, ${d.readAt ? when(d.readAt) : "time unknown"}, block ${d.block.toLocaleString("en-US")}, shown while the live read of Base Sepolia loads. Testnet, test token ${d.symbol}.`;
  if (d.source === "live") return `${d.label}, block ${d.block.toLocaleString("en-US")}.`;
  if (d.source === "snapshot") return `The Base Sepolia RPC could not be read, so this is the last saved read: ${d.readAt ? when(d.readAt) : "time unknown"}, block ${d.block.toLocaleString("en-US")}. Testnet, test token ${d.symbol}.`;
  return `${d.label}. A fork never touched a public chain, so its transactions have no explorer pages.`;
}
