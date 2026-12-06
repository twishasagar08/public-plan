import { when } from "../lib/format";
import type { PlanData } from "../lib/planData";
import { setView, useView, useViews, type View } from "../lib/usePlan";

/** Picks the run every page shows: the live plan on Base Sepolia (default), the first Base Sepolia plan as recorded
 *  (once a newer plan is live), or the run recorded on a Base mainnet fork. */
export default function RunSwitch({ d }: { d: PlanData | null }) {
  const v = useView();
  const { plans, views } = useViews();
  const first = plans?.first ? plans.plans[plans.first] : null;
  const label: Record<View, string> = {
    live: "Live · Base Sepolia",
    first: `Recorded · first Base Sepolia plan${first?.sold !== undefined ? ` (sold ${first.sold}/${first.tranches})` : ""}`,
    fork: "Recorded · Base fork",
  };
  return (
    <div className="run-switch">
      <div className={`seg n${views.length}`} role="tablist" aria-label="Which run to show">
        {views.map((k) => (
          <button key={k} role="tab" aria-selected={v === k} className={`${k} ${v === k ? "on" : ""}`} onClick={() => setView(k)}
            data-cursor={k === "live" ? "live testnet" : "recorded run"}>
            <span className={`dot ${k === "live" ? "live" : "rec"}`} />{label[k]}
          </button>
        ))}
      </div>
      {d && <p className="src label">{source(d)}</p>}
    </div>
  );
}

/** Where the numbers on the page come from, in one line. */
export function source(d: PlanData) {
  const hosts = (d.rpcs ?? (d.rpc ? [d.rpc] : [])).map((u) => new URL(u).host).join(", falling back to ");
  const blk = d.block.toLocaleString("en-US");
  if (d.source === "live" && d.testnet) return `Testnet, test token ${d.symbol}. Read just now from ${hosts}, block ${blk}.`;
  if (d.source === "snapshot" && d.loading) return `Saved read, ${d.readAt ? when(d.readAt) : "time unknown"}, block ${blk}, shown while the live read of Base Sepolia loads. Testnet, test token ${d.symbol}.`;
  if (d.source === "live") return `${d.label}, block ${blk}.`;
  if (d.source === "snapshot") return `The Base Sepolia RPC could not be read, so this is the last saved read: ${d.readAt ? when(d.readAt) : "time unknown"}, block ${blk}. Testnet, test token ${d.symbol}.`;
  if (d.testnet) return `The first plan deployed on Base Sepolia, which sold ${d.sold} of ${d.tranches} tranches. Shown as read on ${d.readAt ? when(d.readAt) : "an unknown date"}, block ${blk}; every transaction links to sepolia.basescan.org. Testnet, test token ${d.symbol}.`;
  return `${d.label}. A fork never touched a public chain, so its transactions have no explorer pages.`;
}
