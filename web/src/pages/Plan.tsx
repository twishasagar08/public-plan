import { useEffect, useState } from "react";
import Book from "../components/Book";
import Governed from "../components/Governed";
import ModelVsRules from "../components/ModelVsRules";
import { Unlock } from "../components/motion";
import RunSwitch, { source } from "../components/RunSwitch";
import { duration, eth, price, short, tokens, when } from "../lib/format";
import { explorer, finished, limitWords, nextWords, slots, type Change, type PlanData, type Proposed, type Sale } from "../lib/planData";
import { getPlans, useClock, useLoadFailed, usePlan, type AgentNote } from "../lib/usePlan";
import "./plan.css";

function Link({ d, kind, id, children }: { d: PlanData; kind: "tx" | "address"; id: string; children?: React.ReactNode }) {
  const text = children ?? short(id);
  // a recorded fork run never touched a public chain, so its hashes would be dead links
  const x = explorer(d);
  if (!x) return <span className="addr" title={id}>{text}</span>;
  return <a className="addr" href={`${x}/${kind}/${id}`} target="_blank" rel="noreferrer" title={id}>{text}</a>;
}

const raised = (d: PlanData) => d.sales.reduce((s, x) => s + BigInt(x.proceeds ?? "0"), 0n);
const sold = (s: Sale) => BigInt(s.amount) - BigInt(s.unsold ?? "0");
/** ETH per token actually received, as a wad. */
const salePrice = (s: Sale) => (s.proceeds && sold(s) > 0n ? (BigInt(s.proceeds) * 10n ** 18n) / sold(s) : null);

/* The time lock: each tranche is a bolt segment round the dial, lit pink when sold; the brass hand is the plan's clock. */
function Dial({ d, now, pick, onPick }: { d: PlanData; now: number; pick: number; onPick: (i: number) => void }) {
  const n = slots(d), R = 150, gap = n > 12 ? 1.5 : 4;
  const span = d.interval * n, t = Math.min(1, Math.max(0, (now - d.start) / span));
  const pt = (deg: number, r: number) => [200 + Math.sin((deg * Math.PI) / 180) * r, 200 - Math.cos((deg * Math.PI) / 180) * r];
  const arc = (a0: number, a1: number, r: number) => {
    const [x0, y0] = pt(a0, r), [x1, y1] = pt(a1, r);
    return `M ${x0} ${y0} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
  };
  const due = d.nextAt - now;
  return (
    <svg className="dial" viewBox="0 0 400 400" role="img" aria-label={`Time lock of the plan: ${d.sold} of ${n} tranches sold`}>
      <defs>
        <radialGradient id="dl-face" cx="45%" cy="35%" r="70%"><stop offset="0" stopColor="#1b202b" /><stop offset="1" stopColor="#07090e" /></radialGradient>
        <filter id="dl-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5" /></filter>
      </defs>
      <circle cx="200" cy="200" r="190" fill="url(#dl-face)" stroke="rgba(255,255,255,.1)" />
      {Array.from({ length: 120 }, (_, i) => {
        const [x0, y0] = pt(i * 3, 178), [x1, y1] = pt(i * 3, i % 10 === 0 ? 168 : 173);
        return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} stroke="rgba(245,194,107,.35)" strokeWidth={i % 10 === 0 ? 1.4 : 0.8} />;
      })}
      {Array.from({ length: n }, (_, i) => {
        const s = d.sales.find((x) => x.index === i);
        const a0 = (360 / n) * i + gap / 2, a1 = (360 / n) * (i + 1) - gap / 2;
        const next = !s && i === d.sold;
        const cls = `seg ${s ? s.kind : next ? "next" : "later"} ${pick === i ? "picked" : ""}`;
        return (
          <g key={i} className={cls} onClick={() => s && onPick(i)} role={s ? "button" : undefined} tabIndex={s ? 0 : undefined}
            aria-label={s ? `Tranche ${i + 1}, sold by ${s.kind}` : `Tranche ${i + 1}, not sold yet`}
            data-cursor={s ? (s.kind === "swap" ? "sold by swap" : "sold by auction") : next ? "next tranche" : "locked"}
            onKeyDown={(e) => e.key === "Enter" && s && onPick(i)}>
            {s && <path d={arc(a0, a1, R)} className="glow" filter="url(#dl-glow)" />}
            <path d={arc(a0, a1, R)} className="track" />
          </g>
        );
      })}
      <line x1={pt(t * 360, 92)[0]} y1={pt(t * 360, 92)[1]} x2={pt(t * 360, 150)[0]} y2={pt(t * 360, 150)[1]} stroke="#f5c26b" strokeWidth="3" strokeLinecap="round" className="hand" />
      <text x="200" y="212" textAnchor="middle" className="big">{d.sold}<tspan className="of"> / {n}</tspan></text>
      <text x="200" y="240" textAnchor="middle" className="cap">{finished(d) ? "plan finished" : due > 0 ? `next in ${duration(due)}` : nextWords(d, now, true) === "due" ? "next tranche due" : nextWords(d, now, true)}</text>
    </svg>
  );
}

/** A countdown that shows its seconds, so a live one visibly ticks. */
function hms(sec: number) {
  const t = Math.max(0, Math.floor(sec)), p = (n: number) => String(n).padStart(2, "0");
  const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60);
  return `${d ? `${d}d ` : ""}${p(h)}h ${p(m)}m ${p(t % 60)}s`;
}

/** What the model proposed at each step of the desk and what code refused, from the agent's record (when it has steps). */
function DeskSteps({ d, s }: { d: PlanData; s: Sale }) {
  const [note, setNote] = useState<AgentNote | undefined>();
  useEffect(() => {
    let on = true;
    getPlans().then((p) => { if (on) setNote(p.plans[d.run ?? ""]?.agent?.filter((n) => n.tranche === s.index + 1 && n.steps?.length).at(-1)); }).catch(() => undefined);
    return () => { on = false; };
  }, [d.run, s.index]);
  if (!note?.steps) return null;
  return (
    <details className="desk-steps">
      <summary className="label">What the model proposed / what code refused ({note.steps.length} steps)</summary>
      <ol>
        {note.steps.map((st, i) => (
          <li key={i}>
            {st.action !== undefined && <div><span className="label">proposed</span> <code>{JSON.stringify(st.action).slice(0, 300)}</code></div>}
            {st.error && <div className="refused"><span className="label">refused</span> {st.error}</div>}
            {st.action === undefined && !st.error && st.reply && <div className="muted small">{st.reply}</div>}
          </li>
        ))}
      </ol>
    </details>
  );
}

function SaleCard({ d, s }: { d: PlanData; s: Sale }) {
  const p = salePrice(s), limit = BigInt(d.minPriceWad);
  const over = p ? Number(p) / Number(limit) : 0;
  const scripted = d.scripted?.some((h) => h.toLowerCase() === s.tx.toLowerCase());
  return (
    <article className="sale panel reveal" key={s.index}>
      <header>
        <span className={`venue ${s.kind}`}>{s.kind === "swap" ? "Uniswap swap" : "Uniswap CCA auction"}</span>
        <span className="label">tranche {s.index + 1} of {d.tranches}</span>
        <span className="label when">{when(s.time)}</span>
      </header>
      <blockquote>
        <p>{s.reason}</p>
        <cite className="label">
          {scripted
            ? "the reason published on-chain with the sale; this tranche was signed with the agent key by the deployment script (SellTranche.s.sol), not decided by the AI agent"
            : "the agent's reason, published on-chain with the sale"}
        </cite>
      </blockquote>
      <DeskSteps d={d} s={s} />
      <dl>
        <div><dt className="label">Offered</dt><dd>{tokens(s.amount)} {d.symbol}</dd></div>
        <div><dt className="label">Received</dt><dd className="mint">{s.proceeds ? `${eth(s.proceeds)} ETH` : "auction running"}</dd></div>
        {s.floorWad && <div><dt className="label">Floor the agent set</dt><dd>{price(s.floorWad)} ({(Number(s.floorWad) / Number(limit)).toFixed(2)}× the limit)</dd></div>}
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
      <div className="change done panel reveal">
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
  const ticking = d.source !== "recorded" && c.status === "pending" && left > 0;
  const k = c.status === "pending" ? Math.min(1, Math.max(0, 1 - left / total)) : 1;
  const r = 34, L = Math.PI * r;
  return (
    <div className={`change ${c.status} panel reveal`}>
      <svg viewBox="0 0 80 46" className="arc" aria-hidden="true">
        <path d="M 6 40 A 34 34 0 0 1 74 40" fill="none" stroke="var(--line)" strokeWidth="6" />
        <path d="M 6 40 A 34 34 0 0 1 74 40" fill="none" stroke="var(--shadow)" strokeWidth="6" strokeDasharray={`${k * L} ${L}`} />
      </svg>
      <span className="label">{c.status === "pending" ? `proposed change #${c.txId}, cooling off` : c.status}</span>
      {ticking && <div className="countdown brass" aria-label={`Can take effect in ${duration(left)}`}>{hms(left)}</div>}
      <h3>Swap this plan for <Link d={d} kind="address" id={c.to} /></h3>
      {c.status === "pending" && <ProposedPlan d={d} p={c.proposed} now={now} />}
      <p className="muted">
        {c.status === "pending"
          ? left > 0
            ? `Anyone can read the new plan before it can act. It cannot take effect for another ${duration(left)}${d.source === "recorded" ? " (at the time of recording)" : ""}.`
            : "The cooling-off has passed; the owner may now approve it."
          : c.status === "completed" ? `Took effect ${c.resolvedAt ? when(c.resolvedAt) : ""}.` : "Withdrawn by the owner."}
      </p>
      <p className="label">
        requested {when(c.requestedAt)} · earliest {when(c.releaseAt)}{c.releaseFromAccount ? " (the account's own release time)" : ""} · <Link d={d} kind="tx" id={c.tx} />
      </p>
    </div>
  );
}

/** The proposed plan next to this one, as the chain reports both, with what a holder should worry about flagged. */
function ProposedPlan({ d, p, now }: { d: PlanData; p?: Proposed; now: number }) {
  if (!p) return <p className="muted small proposed-none">The proposed address has not been read{d.source === "live" ? " yet" : " in this saved read"}.</p>;
  const t = p.terms;
  const flags: { tone: "bad" | "ok" | "info"; text: string }[] = [];
  if (p.code === "eoa") flags.push({ tone: "bad", text: `${p.delegated ? "This address is a wallet with an EIP-7702 delegation" : "No code at this address: it is a wallet"}, not a plan. If approved, whoever holds its key becomes the account's only broadcaster.` });
  else if (!t) flags.push({ tone: "bad", text: "It has code, but it does not answer as a Public Plan: its terms could not be read." });
  if (p.sourcify === "exact_match" || p.sourcify === "match")
    flags.push({ tone: p.name && p.name !== "PublicPlan" ? "bad" : "ok", text: `Source verified on Sourcify (${p.sourcify === "exact_match" ? "exact match" : "partial match"})${p.name ? `, contract ${p.name}` : ""}.` });
  else if (p.sourcify === "none" && p.code === "contract") flags.push({ tone: "bad", text: "Its code is not verified on Sourcify, so no one can read what it would do." });
  else if (p.sourcify === "unchecked") flags.push({ tone: "info", text: "Sourcify could not be reached, so its source was not checked." });
  if (t && t.account.toLowerCase() !== d.account.toLowerCase()) flags.push({ tone: "bad", text: "It is set up for a different account than this one." });
  if (t && t.token.toLowerCase() !== d.token.toLowerCase()) flags.push({ tone: "bad", text: "It sells a different token than this plan." });
  if (t && t.agent.toLowerCase() !== d.agent.toLowerCase()) flags.push({ tone: "info", text: "It names a different agent key." });
  if (t && BigInt(t.minPriceWad) < BigInt(d.minPriceWad)) flags.push({ tone: "bad", text: "Its limit price is lower than this plan's." });
  if (t && t.sold < t.tranches && t.sold < d.sold)
    flags.push({ tone: "bad", text: `A fresh plan restarts the tranche count. This plan has sold ${d.sold} of ${d.tranches}; the proposed one has sold ${t.sold} of ${t.tranches}, so if approved its tranche ${t.sold + 1} can sell ${t.start <= now ? "at once (its start has passed)" : `from ${when(t.start)}`}, then one every ${duration(t.interval)}, up to ${tokens(t.trancheMax)} ${d.symbol} each, from the ${tokens(d.balances.token)} ${d.symbol} the account still holds.` });
  const A = (a: string) => <Link d={d} kind="address" id={a} />;
  const rows: [string, React.ReactNode, React.ReactNode, boolean][] = t ? [
    ["Account", A(d.account), A(t.account), t.account.toLowerCase() === d.account.toLowerCase()],
    ["Token", A(d.token), A(t.token), t.token.toLowerCase() === d.token.toLowerCase()],
    ["Agent key", A(d.agent), A(t.agent), t.agent.toLowerCase() === d.agent.toLowerCase()],
    ["Limit price", price(d.minPriceWad), price(t.minPriceWad), t.minPriceWad === d.minPriceWad],
    ["Tranche, at most", tokens(d.trancheMax), tokens(t.trancheMax), t.trancheMax === d.trancheMax],
    ["Tranches", d.tranches, t.tranches, t.tranches === d.tranches],
    ["One every", duration(d.interval), duration(t.interval), t.interval === d.interval],
    ["Start", when(d.start), when(t.start), t.start === d.start],
    ["Sold", `${d.sold} of ${d.tranches}`, `${t.sold} of ${t.tranches}`, t.sold === d.sold],
  ] : [];
  return (
    <div className="proposed">
      <ul className="flags">
        {flags.map((f) => <li key={f.text} className={f.tone}>{f.text}</li>)}
      </ul>
      {t && (
        <div className="cmp-wrap">
          <table className="cmp">
            <thead><tr><th /><th>This plan</th><th>Proposed</th></tr></thead>
            <tbody>
              {rows.map(([k, a, b, same]) => (
                <tr key={k} className={same ? "" : "diff"}><th scope="row">{k}</th><td>{a}</td><td>{b}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">Read from the chain{d.source === "live" ? " just now" : " at the saved read"}: the code at the address ({p.code === "eoa" ? (p.delegated ? "a 7702 delegation only" : "none") : `${p.codeBytes.toLocaleString("en-US")} bytes`}), its terms, and its Sourcify record. Changed terms are marked.</p>
    </div>
  );
}

/** Says so when every settled auction had a single bidder and cleared at its floor, and names the bidder if it is one of ours. */
function thinBook(d: PlanData) {
  const settled = d.sales.filter((s) => s.kind === "auction" && s.auction && s.unsold !== null);
  if (!settled.length) return "";
  const bidders = settled.map((s) => [...new Set(d.bids.filter((b) => b.auction.toLowerCase() === s.auction!.toLowerCase()).map((b) => b.owner.toLowerCase()))]);
  if (!bidders.every((b) => b.length === 1) || !settled.every((s) => BigInt(s.unsold!) > 0n)) return "";
  const names = [...new Set(bidders.flat().map((o) => d.personas?.[o]))];
  const ours = names.length === 1 && names[0] ? `, our own test agent ${names[0]}` : "";
  const capped = d.source === "recorded" && !d.testnet ? " The floor sits just under the maximum that bidder posted, where code caps it; competing bids did not set it." : "";
  return `Each auction here had a single bidder${ours}, so it cleared at the floor and returned the rest of the tranche to the account.${capped}`;
}

/** Who sent the refused transactions, read from each transaction itself; when a sender was not read, no sender is named. */
function refusalSenders(d: PlanData) {
  const rs = d.refused ?? [];
  const generic = "We sent these on purpose, to show the plan and the account refusing them; each one's label says who sent it.";
  if (!rs.length || rs.some((r) => !r.from)) return generic;
  const name = (a: string) => {
    const x = a.toLowerCase();
    if (x === d.owner.toLowerCase()) return "the founder's key";
    if (x === d.agent.toLowerCase()) return "the agent key (operator probes, not model decisions)";
    const role = d.governance?.roles.find((r) => r.wallets.some((w) => w.toLowerCase() === x));
    if (role?.name === "RECOVERY_ROLE") return "the recovery key";
    if (d.personas?.[x]) return `the founder's own wallet "${d.personas[x]}"`;
    return short(a);
  };
  const who = [...new Set(rs.map((r) => name(r.from!)))];
  const list = who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who.at(-1)}` : who[0];
  return `We sent these on purpose, to show the plan and the account refusing them. Sent by ${list}, as each transaction shows.`;
}

export default function Plan() {
  const d = usePlan();
  const now = useClock(d);
  const [pick, setPick] = useState<number | null>(null);
  const failed = useLoadFailed();
  if (!d) return <section className="page wrap"><RunSwitch d={null} /><p className="label loading">{failed ? "No RPC answered, and there is no saved read of this plan yet. Trying again every 15 seconds…" : "Reading the plan from the chain…"}</p></section>;

  const picked = d.sales.find((s) => s.index === (pick ?? d.sales.at(-1)?.index));
  const due = d.nextAt - now;
  const pending = d.changes.filter((c) => c.status === "pending" && !c.adoption).sort((a, b) => a.releaseAt - b.releaseAt)[0];
  return (
    <section className="page plan-page">
      <div className="wrap">
        <div className="plan-head">
          <div>
            <RunSwitch d={d} />
            <span className={`chip ${d.source}`}><span className="dot" />{d.label}</span>
            <Unlock text="A founder's sale, readable by anyone" />
            <p className="lede muted">
              {short(d.owner)} put {d.symbol} in a Bloxchain account and gave it one plan: {d.tranches} tranches, one every{" "}
              {duration(d.interval)}, at a limit price of {price(d.minPriceWad)} {d.symbol}. {limitWords(d)} An agent picks how each tranche sells. The account refuses anything else.
            </p>
          </div>
          <div className="stats">
            <div><span className="label">Tranches sold</span><b>{d.sold}<small> / {d.tranches}</small></b></div>
            <div><span className="label">ETH raised</span><b className="mint">{eth(raised(d), 4)}</b></div>
            <div><span className="label">WETH in the account</span><b className="mint">{eth(d.balances.weth, 4)}</b><span className="label held-eth">+ {eth(d.balances.eth, 4)} ETH held</span></div>
            <div><span className="label">{d.symbol} still held</span><b>{tokens(d.balances.token)}</b></div>
            <div><span className="label">Next tranche</span><b className={`brass ${nextWords(d, now)?.includes(", ") ? "late" : ""}`}>{nextWords(d, now)?.split(", ")[0] ?? duration(due)}</b>{nextWords(d, now)?.includes(", ") && <span className="label held-eth">{nextWords(d, now)!.split(", ").slice(1).join(", ")}</span>}</div>
            <div><span className="label">Plan change in</span><b className="brass">{pending ? (pending.releaseAt - now > 0 ? duration(pending.releaseAt - now) : "now") : "none filed"}</b></div>
          </div>
        </div>

        <div className="dial-row">
          <Dial d={d} now={now} pick={picked?.index ?? -1} onPick={setPick} />
          {picked ? <SaleCard d={d} s={picked} /> : <div className="panel muted">No tranche has sold yet. The first one is due {when(d.nextAt)}.</div>}
        </div>

        <Book d={d} initial={pick ?? undefined} />

        <div className="terms panel reveal">
          <h2>The terms</h2>
          <dl>
            <div><dt className="label">Token</dt><dd>{d.symbol} <Link d={d} kind="address" id={d.token} /></dd></div>
            <div><dt className="label">Tranche size, at most</dt><dd>{tokens(d.trancheMax)} {d.symbol}</dd></div>
            {d.remaining !== undefined && <div><dt className="label">Left to sell under the plan</dt><dd>{tokens(d.remaining)} {d.symbol}</dd></div>}
            <div><dt className="label">One tranche every</dt><dd>{duration(d.interval)}</dd></div>
            <div><dt className="label">Limit price</dt><dd>{price(d.minPriceWad)} {d.symbol}</dd></div>
            <div><dt className="label">Changes wait</dt><dd>{duration(d.coolingOffSec)}, in public</dd></div>
            <div><dt className="label">Account</dt><dd><Link d={d} kind="address" id={d.account} /></dd></div>
            <div><dt className="label">Plan contract</dt><dd><Link d={d} kind="address" id={d.plan} /></dd></div>
            <div><dt className="label">Agent key</dt><dd><Link d={d} kind="address" id={d.agent} /></dd></div>
          </dl>
        </div>

        {d.governance && <Governed d={d} g={d.governance} now={now} />}

        <h2 className="sub reveal">Every sale, with its reason</h2>
        <div className="sales">{[...d.sales].reverse().map((s) => <SaleCard key={s.index} d={d} s={s} />)}</div>
        {thinBook(d) && <p className="note muted reveal">{thinBook(d)}</p>}

        {d.testnet && (
          <>
            <h2 className="sub reveal mvr-h">The model against the fixed rules</h2>
            <ModelVsRules d={d} />
          </>
        )}

        {d.refused && d.refused.length > 0 && (
          <>
            <h2 className="sub reveal">Refused on Base Sepolia, as real transactions</h2>
            <div className="refused">
              {d.refused.map((r) => (
                <div key={r.tx} className="panel reveal refusal">
                  <span className="label">{r.status === "reverted" ? "reverted on-chain" : r.status ?? "receipt not read"}{r.block ? ` · block ${r.block.toLocaleString("en-US")}` : ""}{r.gasUsed ? ` · ${Number(r.gasUsed).toLocaleString("en-US")} gas` : ""}</span>
                  <h3>{r.says ? r.label.replace(/\s*\([A-Za-z]+\)$/, "") : r.label}</h3>
                  {r.says && <code>{r.says}</code>}
                  {r.says?.match(/^BeforeReleaseTime\((\d+), (\d+)\)/) && (() => {
                    const [, rel, at] = r.says!.match(/^BeforeReleaseTime\((\d+), (\d+)\)/)!;
                    return <p className="muted small">Sent at {when(Number(at))}; the account allows it from {when(Number(rel))}.</p>;
                  })()}
                  <p className="label"><Link d={d} kind="tx" id={r.tx} /></p>
                </div>
              ))}
            </div>
            <p className="note muted reveal">
              {refusalSenders(d)} The status and gas come from each receipt;
              the error is the transaction re-run with eth_call at the block before it.
            </p>
          </>
        )}

        <h2 className="sub reveal">Changes to the plan</h2>
        <div className="changes">{[...d.changes].reverse().map((c) => <ChangeRow key={c.txId} d={d} c={c} now={now} />)}</div>
        <p className="note muted reveal">
          {source(d)}{d.testnet ? " Every address and transaction links to sepolia.basescan.org." : ""}
        </p>
      </div>
    </section>
  );
}
