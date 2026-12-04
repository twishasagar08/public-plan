import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Rake } from "../components/motion";
import { when } from "../lib/format";
import { baseClient, type PlanData } from "../lib/planData";
import { attempt, type Answer, type Attempt } from "../lib/simulate";
import { usePlan } from "../lib/usePlan";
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
  { id: "founderRelays", who: "Founder", what: "Calls the plan to sell a tranche", test: "test_onlyAgentMayRelayAndSign" },
  { id: "founderSigns", who: "Founder", what: "Signs a tranche transfer instead of the agent", test: "test_onlyAgentMayRelayAndSign" },
  { id: "drain", who: "Founder", what: "Asks the account to send every token to themselves", test: "test_insiderCannotSkipThePlan" },
  { id: "changeNow", who: "Founder", what: "Approves the proposed new plan today", test: "test_planChangeWaitsForCoolingOff" },
];

function explain(m: (typeof MOVES)[number], a: Answer | undefined, d: PlanData) {
  if (m.id === null && m.test.includes("Swap")) {
    const last = d.sales.at(-1);
    return { refused: false, says: last ? `Tranche ${last.index + 1}: TrancheSwapped / TrancheAuctioned` : "the first tranche is due " + when(d.nextAt), note: "Allowed: this is the plan. Every such sale is on the Plan page with its reason." };
  }
  if (m.id === null) return { refused: true, says: 'OffPlan("below limit price")', note: "A real swap is needed to show this one, so it is proved by a fork test instead." };
  if (!a) return { refused: true, says: "asking Base…", note: "" };
  const b = a.says.match(/^BeforeReleaseTime\((\d+), (\d+)\)/);
  if (b) return { ...a, note: `The change can be approved from ${when(Number(b[1]))}, and it is now ${when(Number(b[2]))}.` };
  if (m.id === "early" && !a.says.includes("too early")) return { ...a, note: "This tranche is due right now, so the plan's own checks let it through; the call stops only because it carries no real agent signature." };
  if (m.id === "changeNow" && !d.changes.some((c) => c.status === "pending")) return { ...a, note: "No change is waiting right now." };
  return { ...a, note: a.says.startsWith("NoPermission") ? "The founder holds no permission to move the token; only the plan does." : "The plan contract's own check, word for word." };
}
const PARTS = [
  { name: "Bloxchain account", role: "the vault", body: "A BasicAccount holds the tokens. Its owner, broadcaster and recovery roles are separate, and a role change waits out a timelock that everyone can read." },
  { name: "Public Plan contract", role: "the sundial", body: "Holds the plan's terms and is the account's only broadcaster. It relays one kind of request: a tranche transfer, signed by the agent, when the plan says so." },
  { name: "Selling agent", role: "the hand on the hour", body: "Reads Uniswap quotes and the Trading API, then picks a swap or a CCA auction. It can sign tranche transfers and nothing else, and its reason goes on-chain." },
  { name: "Uniswap", role: "the fountain", body: "Small impact: one swap through SwapRouter02. Heavy impact: a Continuous Clearing Auction whose floor is the limit price, settled back into the account." },
];

const STEPS = [
  ["The hour arrives", "The plan's next tranche time passes. Before that, every transfer the agent signs is refused."],
  ["The agent looks at the market", "It quotes the whole tranche on Uniswap's pools, asks the Trading API for its price impact, and asks a language model to choose within what the plan allows."],
  ["It signs one transfer", "A Bloxchain meta-transaction for exactly one tranche, from the account to the plan contract. The agent role can sign nothing else."],
  ["The plan checks and relays it", "Right signer, right token, right recipient, right size, right time. Then it asks the account to execute, as its broadcaster."],
  ["Uniswap sells it", "A swap with a minimum output at the limit price, or an auction that cannot clear below it. Leftovers and proceeds go straight back to the account."],
  ["The reason stays public", "The sale event carries the agent's own words. This site reads them back from Base, together with the next tranche time."],
];

function Breaker({ d }: { d: PlanData }) {
  const [i, setI] = useState(1);
  const [run, setRun] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const m = MOVES[i];
  const live = !!d.rpc;
  useEffect(() => {
    if (!m.id) return;
    if (!live) { setAnswers((x) => ({ ...x, [m.id!]: d.attempts?.[m.id!] as Answer })); return; }
    let on = true;
    attempt(baseClient(d.rpc), d, m.id).then((a) => on && setAnswers((x) => ({ ...x, [m.id!]: a })));
    return () => { on = false; };
  }, [i, run, live, d, m.id]);
  const v = explain(m, m.id ? answers[m.id] : undefined, d);
  return (
    <div className="breaker slab">
      <div className="moves" role="listbox" aria-label="Choose a move to try">
        {MOVES.map((x, k) => (
          <button key={k} role="option" aria-selected={k === i} className={`move ${k === i ? "on" : ""} ${k === 0 ? "ok" : "no"}`}
            onClick={() => { setI(k); setRun((r) => r + 1); }} data-cursor={k === 0 ? "allowed" : "try it"}>
            <span className="label">{x.who}</span>
            {x.what}
          </button>
        ))}
      </div>
      <div className="stage" aria-live="polite">
        <svg viewBox="0 0 420 240" className="court" aria-hidden="true">
          <rect x="250" y="54" width="120" height="130" fill="rgba(191,227,223,.35)" stroke="var(--vault)" strokeWidth="2" />
          <text x="310" y="210" textAnchor="middle" className="cap">the account</text>
          <circle cx="66" cy="120" r="16" fill="var(--ink)" />
          <text x="66" y="160" textAnchor="middle" className="cap">{m.who.toLowerCase()}</text>
          <g key={run} className={`stone ${v.refused ? "bounce" : "pass"}`}>
            <rect x="-14" y="-14" width="28" height="28" transform="rotate(45)" />
          </g>
          {!v.refused && <circle key={`f${run}`} cx="400" cy="120" r="10" className="splash" />}
          {v.refused && <rect key={`b${run}`} x="248" y="52" width="124" height="134" className="flash" />}
        </svg>
        <div className={`verdict ${v.refused ? "no" : "ok"}`} key={`v${run}-${v.says}`}>
          <span className="label">
            {v.refused ? "refused" : "allowed"} ·{" "}
            {m.id ? (live ? `answered just now by Base mainnet` : `answer the deployed contracts gave on ${d.label.replace(/^Recorded from a /, "a ")}`) : `proved by ${m.test}`}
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
        <Rake text="One kind of sale, and nothing else" />
        <p className="lede muted">
          The account does not trust the agent, and it does not trust the founder. It trusts a plan contract that can only move one
          tranche at a time, to Uniswap, on schedule. Try to break it.
        </p>
        {d ? <Breaker d={d} /> : <p className="label">Reading the plan from Base…</p>}

        <h2 className="sub reveal">The parts</h2>
        <div className="parts">
          {PARTS.map((p) => (
            <div key={p.name} className="part slab reveal">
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
