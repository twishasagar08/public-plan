import { useEffect, useState } from "react";
import { eth, tokens } from "../lib/format";
import { explorer, type PlanData, type Sale } from "../lib/planData";
import { getPlans, getSaved, type AgentNote, type Plans } from "../lib/usePlan";

type Tone = "good" | "bad" | "same" | "none";
type Row = { plan: string; key: string; tranche: number; tx: string; x: string | null; model: string; rules: string; proceeds: string; sold: string; verdict: string; tone: Tone };

const ratio = (wei: bigint, tokenWei: bigint, limit: bigint) => (tokenWei > 0n ? Number((wei * 10n ** 18n * 1_000_000n) / tokenWei / limit) / 1_000_000 : 0);
const x3 = (r: number) => `${r.toFixed(3)}×`;

/** One row per sale: what the model chose, what the fixed rules would have done (the agent writes "Rules would: …" into
 *  every sale's on-chain reason), and the outcome. A verdict is given only where the data decides it. */
function rowsFor(planLabel: string, d: Pick<PlanData, "sales" | "scripted" | "minPriceWad" | "explorer" | "source" | "fork" | "chainId">, notes: AgentNote[]): Row[] {
  const limit = BigInt(d.minPriceWad);
  return [...d.sales].sort((a, b) => a.index - b.index).map((s: Sale): Row => {
    const note = notes.find((n) => n.tranche === s.index + 1);
    const amount = BigInt(s.amount), sold = amount - BigInt(s.unsold ?? "0");
    const proceeds = s.proceeds === null ? null : BigInt(s.proceeds);
    const scripted = d.scripted?.some((h) => h.toLowerCase() === s.tx.toLowerCase());
    const blocks = s.endBlock !== null && s.block !== undefined ? s.endBlock - s.block : null;
    const floorX = s.floorWad ? Number((BigInt(s.floorWad) * 1_000_000n) / limit) / 1_000_000 : null;
    const model = scripted ? "none: the deployment script sold it" : s.kind === "swap" ? "swap" : `auction${blocks ? `, ${blocks.toLocaleString("en-US")} blocks` : ""}${floorX ? `, floor ${x3(floorX)} the limit` : ""}`;
    const byRules = /Decided by the fixed rules/.test(s.reason) || note?.by === "rules";
    const rulesText = s.reason.match(/Rules would: (.+?)\.?\s*$/)?.[1];
    const rules = scripted ? "not asked" : byRules ? "decided it (no model)" : rulesText ?? "not recorded";
    const base = {
      plan: planLabel, key: `${planLabel}-${s.index}`, tranche: s.index + 1, tx: s.tx, x: explorer(d),
      model, rules,
      proceeds: proceeds === null ? "auction running" : `${eth(proceeds, 6)} ETH`,
      sold: proceeds === null ? "after it ends" : `${tokens(sold)} of ${tokens(amount)}`,
    };
    const say = (verdict: string, tone: Tone): Row => ({ ...base, verdict, tone });
    if (scripted) return say("no model call", "none");
    if (byRules) return say("the rules decided", "none");
    if (proceeds === null) return say("waits for the auction to settle", "none");
    if (!rulesText) return say("not compared: no rules line was recorded", "none");
    const got = ratio(proceeds, sold, limit);
    const rv = /^swap/i.test(rulesText) ? "swap" : /^auction/i.test(rulesText) ? "auction" : /^wait/i.test(rulesText) ? "wait" : null;
    const rBlocks = Number(rulesText.match(/(\d[\d,]*) blocks/)?.[1]?.replace(/,/g, "") ?? NaN);
    const rAtLimit = /at the limit/i.test(rulesText);
    if (rv === "swap" && s.kind === "swap") return say("same choice", "same");
    if (rv === "auction" && s.kind === "auction" && blocks === rBlocks && rAtLimit && floorX !== null && Math.abs(floorX - 1) < 0.001) return say("same choice", "same");
    if (rv === "swap" && s.kind === "auction" && note?.swapWei) {
      const swap = BigInt(note.swapWei), swapX = ratio(swap, amount, limit);
      if (proceeds < swap && sold < amount)
        return say(`model worse: it sold ${tokens(sold)} of ${tokens(amount)} for ${eth(proceeds, 6)} ETH (${x3(got)} the limit); the rules' swap would have sold all ${tokens(amount)} for ${eth(swap, 6)} ETH (${x3(swapX)}), by the quote the agent had when it decided`, "bad");
      if (proceeds >= swap) return say(`model better: ${eth(proceeds, 6)} ETH against the ${eth(swap, 6)} ETH the rules' swap was quoted`, "good");
    }
    if (rv === "auction" && rAtLimit && s.kind === "auction" && floorX !== null && floorX > 1 && got > 1)
      return say(`model better on price: ${x3(got)} the limit per token sold (${tokens(sold)} of ${tokens(amount)} sold), where the rules set the floor at the limit itself`, "good");
    return say("differs; not judged", "none");
  });
}

/** The model against the fixed rules, every tranche of every Base Sepolia plan. The live plan's rows come from the read
 *  the page already holds, so a new tranche adds its row as soon as it sells; other plans come from their saved reads. */
export default function ModelVsRules({ d }: { d: PlanData }) {
  const [plans, setPlans] = useState<Plans | null>(null);
  const [saved, setSaved] = useState<Record<string, PlanData>>({});
  useEffect(() => {
    let on = true;
    getPlans().then(async (p) => {
      if (!on) return;
      setPlans(p);
      const names = [p.first, p.live].filter(Boolean) as string[];
      const reads = await Promise.all(names.map((n) => getSaved(n).then((r) => [n, r] as const).catch(() => null)));
      if (on) setSaved(Object.fromEntries(reads.filter(Boolean) as (readonly [string, PlanData])[]));
    }).catch(() => undefined);
    return () => { on = false; };
  }, []);
  if (!plans || !d.testnet) return null;
  const order = [plans.first, plans.live].filter(Boolean) as string[];
  const rows = order.flatMap((name) => {
    // the page's own read when it is of this plan (it is the newest), else the saved read
    const read = d.run === name && d.sales.length >= (saved[name]?.sales.length ?? 0) ? d : saved[name];
    if (!read) return [];
    const label = name === plans.live ? (plans.first ? "Second plan" : "Live plan") : "First plan";
    return rowsFor(label, { ...read, explorer: read.explorer ?? d.explorer }, plans.plans[name]?.agent ?? []);
  });
  if (!rows.length) return null;
  // said only while it is true: every bid in these plans' auctions came from one of the founder's own named wallets
  const bids = order.flatMap((n) => (d.run === n ? d : saved[n])?.bids ?? []);
  const ours = bids.length > 0 && bids.every((b) => d.personas?.[b.owner.toLowerCase()]);
  return (
    <div className="mvr panel reveal">
      <div className="mvr-wrap">
        <table>
          <thead><tr><th>Tranche</th><th>Model's choice</th><th>Rules' choice</th><th>Proceeds</th><th>Tokens sold</th><th>Model vs rules</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="t">{r.plan}, {r.tranche}{r.x && <> · <a className="addr" href={`${r.x}/tx/${r.tx}`} target="_blank" rel="noreferrer">tx</a></>}</td>
                <td data-k="Model's choice">{r.model}</td>
                <td data-k="Rules' choice">{r.rules}</td>
                <td className="mint" data-k="Proceeds">{r.proceeds}</td>
                <td data-k="Tokens sold">{r.sold}</td>
                <td className={`v ${r.tone}`} data-k="Model vs rules">{r.verdict}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        The rules' choice is the line the agent writes into each sale's on-chain reason ("Rules would: …"), worked out by the same
        fixed rules before the model answers. Who decided and the swap quote at decision time come from the agent's own record
        (deployments/*.agent.json). A row is added as each tranche sells.{ours ? " Every auction bid so far came from one of the founder's own demo wallets, so these test the desk, not a real market." : ""}
      </p>
    </div>
  );
}
