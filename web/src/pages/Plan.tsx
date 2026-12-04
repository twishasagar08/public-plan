import { useState } from "react";
import { Rake } from "../components/motion";
import { duration, eth, price, short, tokens, when } from "../lib/format";
import type { Change, PlanData, Sale } from "../lib/planData";
import { useClock, usePlan } from "../lib/usePlan";
import "./plan.css";

const BASESCAN = "https://basescan.org";

function Link({ d, kind, id, children }: { d: PlanData; kind: "tx" | "address"; id: string; children?: React.ReactNode }) {
  const text = children ?? short(id);
  // a recorded fork run never touched Base itself, so its hashes would be dead links
  if (d.source !== "live") return <span className="addr" title={id}>{text}</span>;
  return <a className="addr" href={`${BASESCAN}/${kind}/${id}`} target="_blank" rel="noreferrer" title={id}>{text}</a>;
}

const raised = (d: PlanData) => d.sales.reduce((s, x) => s + BigInt(x.proceeds ?? "0"), 0n);
const sold = (s: Sale) => BigInt(s.amount) - BigInt(s.unsold ?? "0");
/** ETH per token actually received, as a wad. */
const salePrice = (s: Sale) => (s.proceeds && sold(s) > 0n ? (BigInt(s.proceeds) * 10n ** 18n) / sold(s) : null);

/* The sundial: tranches are hour marks on a half dial, the gnomon's shadow is the plan's own clock. */
function Dial({ d, now, pick, onPick }: { d: PlanData; now: number; pick: number; onPick: (i: number) => void }) {
  const R = 210, cx = 250, cy = 250, n = d.tranches;
  const at = (k: number, r = R) => {
    const a = Math.PI - (Math.PI * (k + 0.5)) / n; // left to right over the top
    return [cx + Math.cos(a) * r, cy - Math.sin(a) * r];
  };
  const span = d.interval * n;
  const t = Math.min(1, Math.max(0, (now - d.start) / span));
  const sa = Math.PI - Math.PI * t;
  const tip = [cx + Math.cos(sa) * (R + 18), cy - Math.sin(sa) * (R + 18)];
  return (
    <svg className="dial" viewBox="0 0 500 290" role="img" aria-label={`Sundial of the plan: ${d.sold} of ${n} tranches sold`}>
      <defs>
        <radialGradient id="face" cx="50%" cy="100%" r="80%">
          <stop offset="0" stopColor="#f6e3bf" />
          <stop offset="1" stopColor="#d9b47e" />
        </radialGradient>
      </defs>
      <path d={`M ${cx - R - 30} ${cy} A ${R + 30} ${R + 30} 0 0 1 ${cx + R + 30} ${cy} Z`} fill="url(#face)" stroke="var(--line-strong)" />
      <path d={`M ${cx - R + 34} ${cy} A ${R - 34} ${R - 34} 0 0 1 ${cx + R - 34} ${cy}`} fill="none" stroke="var(--line)" strokeDasharray="2 6" />
      {/* the shadow sweeps from the start of the plan to its end */}
      <path d={`M ${cx} ${cy} L ${tip[0]} ${tip[1]}`} stroke="var(--shadow)" strokeWidth="9" strokeLinecap="round" opacity="0.75" className="shadow-hand" />
      <path d={`M ${cx} ${cy} L ${cx} ${cy - 70}`} stroke="var(--ink)" strokeWidth="5" />
      {Array.from({ length: n }, (_, i) => {
        const s = d.sales.find((x) => x.index === i);
        const [x, y] = at(i), [lx, ly] = at(i, R - 62);
        const next = !s && i === d.sold;
        return (
          <g key={i} className={`mark ${s ? s.kind : next ? "next" : "later"} ${pick === i ? "picked" : ""}`} onClick={() => s && onPick(i)}
            data-cursor={s ? (s.kind === "swap" ? "sold by swap" : "sold by auction") : next ? "next tranche" : "later"} role={s ? "button" : undefined}
            aria-label={s ? `Tranche ${i + 1}, sold by ${s.kind}` : `Tranche ${i + 1}, not sold yet`} tabIndex={s ? 0 : undefined}
            onKeyDown={(e) => e.key === "Enter" && s && onPick(i)}>
            <circle cx={x} cy={y} r={pick === i ? 25 : 20} />
            <text x={x} y={y + 5} textAnchor="middle">{["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"][i] ?? i + 1}</text>
            <text x={lx} y={ly + 4} textAnchor="middle" className="cap">{s ? s.kind : next ? "next" : ""}</text>
          </g>
        );
      })}
      <line x1="10" y1={cy} x2="490" y2={cy} stroke="var(--line-strong)" />
      <text x="20" y={cy + 24} className="cap">{when(d.start)}</text>
      <text x="480" y={cy + 24} className="cap" textAnchor="end">{when(d.start + span)}</text>
    </svg>
  );
}

function SaleCard({ d, s }: { d: PlanData; s: Sale }) {
  const p = salePrice(s), limit = BigInt(d.minPriceWad);
  const over = p ? Number(p) / Number(limit) : 0;
  return (
    <article className="sale slab reveal" key={s.index}>
      <header>
        <span className={`venue ${s.kind}`}>{s.kind === "swap" ? "Uniswap swap" : "Uniswap CCA auction"}</span>
        <span className="label">tranche {s.index + 1} of {d.tranches}</span>
        <span className="label when">{when(s.time)}</span>
      </header>
      <blockquote>
        <p>{s.reason}</p>
        <cite className="label">the agent's reason, published on-chain with the sale</cite>
      </blockquote>
      <dl>
        <div><dt className="label">Offered</dt><dd>{tokens(s.amount)} {d.symbol}</dd></div>
        <div><dt className="label">Received</dt><dd>{s.proceeds ? `${eth(s.proceeds)} ETH` : "auction running"}</dd></div>
        {s.kind === "auction" && <div><dt className="label">Unsold, returned</dt><dd>{s.unsold ? `${tokens(s.unsold)} ${d.symbol}` : "after it ends"}</dd></div>}
        <div><dt className="label">Price vs limit</dt><dd>{p ? `${price(p)} (${over.toFixed(2)}× the limit)` : "pending"}</dd></div>
      </dl>
      <footer className="label">
        sale <Link d={d} kind="tx" id={s.tx} />
        {s.auction && <> · auction <Link d={d} kind="address" id={s.auction} /></>}
        {s.settleTx && <> · settled <Link d={d} kind="tx" id={s.settleTx} /></>}
      </footer>
    </article>
  );
}

function ChangeRow({ d, c, now }: { d: PlanData; c: Change; now: number }) {
  if (c.adoption) {
    return (
      <div className="change done slab reveal">
        <span className="label">setup</span>
        <h3>The account adopted this plan</h3>
        <p className="muted">
          The setup key handed the account to the plan at deployment, with the owner's signature. From then on the plan is the
          account's only broadcaster, so every later change has to wait out the {duration(d.coolingOffSec)} cooling-off in public.
        </p>
        <p className="label">{when(c.requestedAt)} · <Link d={d} kind="tx" id={c.tx} /></p>
      </div>
    );
  }
  const left = c.releaseAt - now, total = c.releaseAt - c.requestedAt;
  const k = c.status === "pending" ? Math.min(1, Math.max(0, 1 - left / total)) : 1;
  const r = 34, L = Math.PI * r;
  return (
    <div className={`change ${c.status} slab reveal`}>
      <svg viewBox="0 0 80 46" className="arc" aria-hidden="true">
        <path d="M 6 40 A 34 34 0 0 1 74 40" fill="none" stroke="var(--line)" strokeWidth="6" />
        <path d="M 6 40 A 34 34 0 0 1 74 40" fill="none" stroke="var(--shadow)" strokeWidth="6" strokeDasharray={`${k * L} ${L}`} />
      </svg>
      <span className="label">{c.status === "pending" ? "proposed change, cooling off" : c.status}</span>
      <h3>Swap this plan for <Link d={d} kind="address" id={c.to} /></h3>
      <p className="muted">
        {c.status === "pending"
          ? left > 0
            ? `Anyone can read the new plan before it can act. It cannot take effect for another ${duration(left)}${d.source === "live" ? "" : " (at the time of recording)"}.`
            : "The cooling-off has passed; the owner may now approve it."
          : c.status === "completed" ? `Took effect ${c.resolvedAt ? when(c.resolvedAt) : ""}.` : "Withdrawn by the owner."}
      </p>
      <p className="label">requested {when(c.requestedAt)} · earliest {when(c.releaseAt)} · <Link d={d} kind="tx" id={c.tx} /></p>
    </div>
  );
}

export default function Plan() {
  const d = usePlan();
  const now = useClock(d?.source === "live" ? d.now : undefined) || d?.now || 0;
  const [pick, setPick] = useState<number | null>(null);
  if (!d) return <section className="page wrap"><p className="label loading">Reading the plan from Base…</p></section>;

  const picked = d.sales.find((s) => s.index === (pick ?? d.sales.at(-1)?.index));
  const due = d.nextAt - now;
  return (
    <section className="page plan-page">
      <div className="wrap">
        <div className="plan-head">
          <div>
            <span className={`chip ${d.source}`}><span className="dot" />{d.label}</span>
            <Rake text="A founder's sale, readable by anyone" />
            <p className="lede muted">
              {short(d.owner)} put {d.symbol} in a Bloxchain account and gave it one plan: {d.tranches} tranches, one every{" "}
              {duration(d.interval)}, never below {price(d.minPriceWad)} {d.symbol}. An agent picks how each tranche sells. The account refuses anything else.
            </p>
          </div>
          <div className="stats">
            <div><span className="label">Tranches sold</span><b>{d.sold}<small> / {d.tranches}</small></b></div>
            <div><span className="label">ETH raised</span><b>{eth(raised(d), 3)}</b></div>
            <div><span className="label">{d.symbol} still held</span><b>{tokens(d.balances.token)}</b></div>
            <div><span className="label">Next tranche{d.source === "live" ? "" : ", at recording"}</span><b>{d.sold >= d.tranches ? "done" : due > 0 ? duration(due) : "due now"}</b></div>
          </div>
        </div>

        <div className="dial-row">
          <Dial d={d} now={now} pick={picked?.index ?? -1} onPick={setPick} />
          {picked ? <SaleCard d={d} s={picked} /> : <div className="slab muted">No tranche has sold yet. The first one is due {when(d.nextAt)}.</div>}
        </div>

        <div className="terms slab reveal">
          <h2>The terms</h2>
          <dl>
            <div><dt className="label">Token</dt><dd>{d.symbol} <Link d={d} kind="address" id={d.token} /></dd></div>
            <div><dt className="label">Tranche size, at most</dt><dd>{tokens(d.trancheMax)} {d.symbol}</dd></div>
            <div><dt className="label">One tranche every</dt><dd>{duration(d.interval)}</dd></div>
            <div><dt className="label">Limit price</dt><dd>{price(d.minPriceWad)} {d.symbol}</dd></div>
            <div><dt className="label">Changes wait</dt><dd>{duration(d.coolingOffSec)}, in public</dd></div>
            <div><dt className="label">Account</dt><dd><Link d={d} kind="address" id={d.account} /></dd></div>
            <div><dt className="label">Plan contract</dt><dd><Link d={d} kind="address" id={d.plan} /></dd></div>
            <div><dt className="label">Agent key</dt><dd><Link d={d} kind="address" id={d.agent} /></dd></div>
          </dl>
        </div>

        <h2 className="sub reveal">Every sale, with its reason</h2>
        <div className="sales">{[...d.sales].reverse().map((s) => <SaleCard key={s.index} d={d} s={s} />)}</div>

        <h2 className="sub reveal">Changes to the plan</h2>
        <div className="changes">{[...d.changes].reverse().map((c) => <ChangeRow key={c.txId} d={d} c={c} now={now} />)}</div>
        <p className="note muted reveal">
          Read at block {d.block.toLocaleString("en-US")}. {d.source === "live" ? "Live from Base mainnet." : "This is a recorded run: the same contracts on a fork of Base mainnet, so its transactions have no Basescan pages."}
        </p>
      </div>
    </section>
  );
}
