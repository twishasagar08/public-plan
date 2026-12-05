import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Unlock, reduced } from "../components/motion";
import { when } from "../lib/format";
import { baseClient, type PlanData } from "../lib/planData";
import { attempt, type Answer, type Attempt } from "../lib/simulate";
import { usePlan } from "../lib/usePlan";
import RunSwitch from "../components/RunSwitch";
import "./how.css";

/* Each off-plan move is put to the deployed contracts with eth_call (see lib/simulate.ts): live when the site reads
   Base, or the answers the fork gave when the run was recorded. Selling below the limit needs a real swap, so it is
   shown by its fork test instead. */
const MOVES: { id: Attempt | null; who: string; what: string; test: string }[] = [
  { id: null, who: "Agent", what: "Sells the tranche that is due, on Uniswap, above the limit price", test: "test_agentSellsTrancheBySwap" },
  { id: "early", who: "Agent", what: "Sells the next tranche before its hour", test: "test_secondTrancheTooEarly" },
  { id: "big", who: "Agent", what: "Sells more than one tranche at once", test: "test_trancheTooBig" },
  { id: "elsewhere", who: "Agent", what: "Sends the tokens to some other address", test: "test_transferToAnyoneElseRefused" },
  { id: null, who: "Agent", what: "Swaps into a pool that pays less than the limit price", test: "test_belowLimitPriceRefused" },
  { id: "talkedDown", who: "Buyer agent", what: "Talks the seller into an auction floor under the limit", test: "test_floorBelowLimitRefused" },
  { id: "founderRelays", who: "Founder", what: "Calls the plan to sell a tranche", test: "test_onlyAgentMayRelayAndSign" },
  { id: "founderSigns", who: "Founder", what: "Signs a tranche transfer instead of the agent", test: "test_onlyAgentMayRelayAndSign" },
  { id: "drain", who: "Founder", what: "Asks the account to send every token to themselves", test: "test_insiderCannotSkipThePlan" },
  { id: "changeNow", who: "Founder", what: "Approves the proposed new plan today", test: "test_planChangeWaitsForCoolingOff" },
];

function explain(m: (typeof MOVES)[number], a: Answer | undefined, d: PlanData) {
  if (m.id === null && m.test.includes("Swap")) {
    const last = d.sales.at(-1);
    return { refused: false, says: last ? `Tranche ${last.index + 1}: ${last.kind === "swap" ? "TrancheSwapped" : "TrancheAuctioned"}` : "the first tranche is due " + when(d.nextAt), note: "Allowed: this is the plan. Every such sale is on the Plan page with its reason." };
  }
  if (m.id === null) return { refused: true, says: 'Too little received', note: "The plan asks Uniswap's router for at least the limit price for the whole tranche, so the router itself refuses; the plan then checks the WETH that reached the account. A real swap is needed to show this one, so it is proved by a fork test instead." };
  if (!a) return { refused: true, says: "asking the chain…", note: "" };
  const b = a.says.match(/^BeforeReleaseTime\((\d+), (\d+)\)/);
  if (b) return { ...a, note: `The change can be approved from ${when(Number(b[1]))}, and it is now ${when(Number(b[2]))}.` };
  if (m.id === "early" && !a.says.includes("too early")) return { ...a, note: "This tranche is due right now, so the plan's own checks let it through; the call stops only because it carries no real agent signature." };
  if (m.id === "changeNow" && !d.changes.some((c) => c.status === "pending")) return { ...a, note: "No change is waiting right now." };
  if (m.id === "changeNow" && !a.refused) return { ...a, note: "The cooling-off has run out, so the owner may now approve the change. That is the design: holders had the whole cooling-off to read the new plan first." };
  return { ...a, note: a.says.startsWith("NoPermission") ? "The founder holds no permission to move the token; only the plan does." : "The plan contract's own check, word for word." };
}
const PARTS = [
  { name: "Bloxchain account", role: "the vault", body: "A BasicAccount holds the tokens. Its owner, broadcaster and recovery roles are separate, and a role change waits out a timelock that everyone can read." },
  { name: "Public Plan contract", role: "the sundial", body: "Holds the plan's terms and is the account's only broadcaster. It relays one kind of request: a tranche transfer, signed by the agent, when the plan says so." },
  { name: "Selling agent", role: "the hand on the hour", body: "Runs a public book before each tranche: reads buyer agents' offers, checks every wallet on-chain, asks questions in public, then picks the venue and the auction floor, which code caps at what a verified buyer posted. It can sign tranche transfers and nothing else, and its reason goes on-chain." },
  { name: "Uniswap", role: "the fountain", body: "Small impact: one SwapRouter02 swap that the plan contract builds itself, paid straight to the account; the agent picks only the fee tier. Heavy impact: a Continuous Clearing Auction whose floor the agent sets, never below the limit price, settled back into the account." },
];

const STEPS = [
  ["The hour arrives", "The plan's next tranche time passes. Before that, every transfer the agent signs is refused."],
  ["The agent runs the book", "Buyer agents post offers on-chain. The agent quotes Uniswap, checks each bidder's wallet (funds held, transaction count, WETH or tokens sent by the founder), questions them in public, and sets the floor from what it could verify."],
  ["It signs one transfer", "A Bloxchain meta-transaction for exactly one tranche, from the account to the plan contract. The agent role can sign nothing else."],
  ["The plan checks and relays it", "Right signer, right token, right recipient, right size, right time. Then it asks the account to execute, as its broadcaster."],
  ["Uniswap sells it", "A swap with a minimum output at the limit price, or an auction that cannot clear below it. Leftovers and proceeds go straight back to the account."],
  ["The reason stays public", "The sale event carries the agent's own words. This site reads them back from the chain, together with the next tranche time; for the recorded run, from a snapshot of the fork."],
];

function Breaker({ d }: { d: PlanData }) {
  const [i, setI] = useState(1);
  const [run, setRun] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const stage = useRef<HTMLDivElement>(null);
  const m = MOVES[i];
  const live = !!d.rpc;
  useEffect(() => {
    if (!m.id) return;
    if (!live) { setAnswers((x) => ({ ...x, [m.id!]: d.attempts?.[m.id!] as Answer })); return; }
    let on = true;
    attempt(baseClient(d.rpc, d.chainId), d, m.id).then((a) => on && setAnswers((x) => ({ ...x, [m.id!]: a })));
    return () => { on = false; };
  }, [i, run, live, d, m.id]);
  // bring the answer into view after each tap: on a phone the stage sits above the moves
  useEffect(() => {
    if (run > 0) stage.current?.scrollIntoView({ block: "nearest", behavior: reduced() ? "auto" : "smooth" });
  }, [run]);
  const v = explain(m, m.id ? answers[m.id] : undefined, d);
  return (
    <div className="breaker panel">
      <div className="moves" role="listbox" aria-label="Choose a move to try">
        {MOVES.map((x, k) => (
          <button key={k} role="option" aria-selected={k === i} className={`move ${k === i ? "on" : ""} ${k === 0 ? "ok" : "no"}`}
            onClick={() => { setI(k); setRun((r) => r + 1); }} data-cursor={k === 0 ? "allowed" : "try it"}>
            <span className="label">{x.who}</span>
            {x.what}
          </button>
        ))}
      </div>
      <div className="stage" ref={stage} aria-live="polite">
        <svg viewBox="0 0 420 240" className="court" aria-hidden="true">
          <defs>
            <radialGradient id="ct-face" cx="40%" cy="35%" r="75%"><stop offset="0" stopColor="#2b313d" /><stop offset="1" stopColor="#0b0e15" /></radialGradient>
            <linearGradient id="ct-steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#d7dce4" /><stop offset="0.5" stopColor="#7a8293" /><stop offset="1" stopColor="#2a2f3a" /></linearGradient>
          </defs>
          <circle cx="310" cy="120" r="66" fill="none" stroke="rgba(245,194,107,.45)" strokeWidth="1" strokeDasharray="1 4" />
          <circle cx="310" cy="120" r="58" fill="url(#ct-face)" stroke="url(#ct-steel)" strokeWidth="4" />
          {Array.from({ length: 8 }, (_, i) => <circle key={i} cx={310 + Math.sin((i * Math.PI) / 4) * 46} cy={120 - Math.cos((i * Math.PI) / 4) * 46} r="3.2" fill={i < 3 ? "#ff3fa4" : "#3b4252"} />)}
          {[0, 120, 240].map((a) => <rect key={a} x="308.6" y="94" width="2.8" height="26" rx="1.4" fill="url(#ct-steel)" transform={`rotate(${a} 310 120)`} />)}
          <circle cx="310" cy="120" r="6" fill="url(#ct-steel)" />
          <text x="310" y="210" textAnchor="middle" className="cap">the account</text>
          <circle cx="66" cy="120" r="20" fill="#10141d" stroke="rgba(255,255,255,.16)" />
          <circle cx="61" cy="120" r="5.5" fill="none" stroke="#f5c26b" strokeWidth="2" />
          <path d="M66.5 120 H78 M74 120 v4 M78 120 v4" stroke="#f5c26b" strokeWidth="2" strokeLinecap="round" />
          <text x="66" y="160" textAnchor="middle" className="cap">{m.who.toLowerCase()}</text>
          <g key={run} className={`stone ${v.refused ? "bounce" : "pass"}`}>
            <rect x="-14" y="-14" width="28" height="28" transform="rotate(45)" />
          </g>
          {!v.refused && <circle key={`f${run}`} cx="400" cy="120" r="10" className="splash" />}
          {v.refused && <circle key={`b${run}`} cx="310" cy="120" r="60" className="flash" />}
        </svg>
        <div className={`verdict ${v.refused ? "no" : "ok"}`} key={`v${run}-${v.says}`}>
          <span className="label">
            {v.refused ? "refused" : "allowed"} ·{" "}
            {m.id
              ? live
                ? `answered just now by ${d.fork ? "a Base mainnet fork" : d.testnet ? "Base Sepolia testnet" : "Base"}`
                : d.source === "snapshot"
                  ? "answer Base Sepolia gave when the last saved read was taken"
                  : `answer the deployed contracts gave on ${d.label.replace(/^recorded from a /i, "a ")}`
              : `proved by ${m.test}`}
          </span>
          <code>{v.says}</code>
          <p className="muted">{v.note}</p>
        </div>
      </div>
    </div>
  );
}

export default function How() {
  const d = usePlan();
  const steps = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const ctx = gsap.context(() => {
      gsap.fromTo(".steps .rule i", { scaleY: 0 }, { scaleY: 1, ease: "none", scrollTrigger: { trigger: steps.current, start: "top 70%", end: "bottom 60%", scrub: true } });
      gsap.utils.toArray<HTMLElement>(".steps li").forEach((li) =>
        gsap.fromTo(li, { "--lit": 0 }, { "--lit": 1, ease: "none", scrollTrigger: { trigger: li, start: "top 72%", end: "top 55%", scrub: true } }));
    });
    return () => ctx.revert();
  }, []);
  return (
    <section className="page how">
      <div className="wrap">
        <span className="label">how it works</span>
        <Unlock text="One kind of sale, and nothing else" />
        <p className="lede muted">
          The account does not trust the agent, and it does not trust the founder. It trusts a plan contract that can only move one
          tranche at a time, to Uniswap, on schedule. Try to break it.
        </p>
        <div className="how-run"><RunSwitch d={d} /></div>
        {d ? <Breaker d={d} /> : <p className="label">Reading the plan from the chain…</p>}

        <h2 className="sub reveal">The parts</h2>
        <div className="parts">
          {PARTS.map((p) => (
            <div key={p.name} className="part panel reveal">
              <span className="label">{p.role}</span>
              <h3>{p.name}</h3>
              <p className="muted">{p.body}</p>
            </div>
          ))}
        </div>

        <h2 className="sub reveal">A sale, from the hour to the receipt</h2>
        <ol className="steps" ref={steps}>
          <div className="rule" aria-hidden="true"><i /></div>
          {STEPS.map(([h, p]) => (
            <li key={h}>
              <h3>{h}</h3>
              <p className="muted">{p}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
