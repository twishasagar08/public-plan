import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { Unlock, reduced } from "../components/motion";
import { short, when } from "../lib/format";
import { baseClient, explorer, limitWords, slots, type PlanData } from "../lib/planData";
import { attemptWithRetry, decodeRevert, sentRefusal, type Answer, type Attempt } from "../lib/simulate";
import type { PendingOp } from "../lib/governance";
import { useLoadFailed, usePlan } from "../lib/usePlan";
import RunSwitch from "../components/RunSwitch";
import "./how.css";

/* Each off-plan move is put to the deployed contracts with eth_call (see lib/simulate.ts): live when the site reads
   Base, or the answers the fork gave when the run was recorded. Selling below the limit needs a real swap, so it is
   shown by its fork test instead. */
const MOVES: { id: Attempt | null; who: string; what: string; test: string; allowed?: true }[] = [
  { id: null, who: "Agent", what: "Sells the tranche that is due, on Uniswap, held to the limit price", test: "test_agentSellsTrancheBySwap", allowed: true },
  { id: "early", who: "Agent", what: "Sells the next tranche before its hour", test: "test_secondTrancheTooEarly" },
  { id: "big", who: "Agent", what: "Sells more than one tranche at once", test: "test_trancheTooBig" },
  { id: "elsewhere", who: "Agent", what: "Sends the tokens to some other address", test: "test_transferToAnyoneElseRefused" },
  { id: null, who: "Agent", what: "Swaps into a pool that pays less than the limit price", test: "test_belowLimitPriceRefused" },
  { id: "talkedDown", who: "Buyer agent", what: "Talks the seller into an auction floor under the limit", test: "test_floorBelowLimitRefused" },
  { id: "founderRelays", who: "Founder", what: "Calls the plan to sell a tranche", test: "test_onlyAgentMayRelayAndSign" },
  { id: "founderSigns", who: "Founder", what: "Signs a tranche transfer instead of the agent", test: "test_onlyAgentMayRelayAndSign" },
  { id: "drain", who: "Founder", what: "Asks the account to send every token to themselves", test: "test_insiderCannotSkipThePlan" },
  { id: "agentSkips", who: "Agent", what: "Hands the account its own signed transfer of a tranche to itself, skipping the plan", test: "test_insiderCannotSkipThePlan" },
  { id: "changeNow", who: "Founder", what: "Approves the proposed new plan before its timelock ends", test: "test_planChangeWaitsForCoolingOff" },
];
type Move = (typeof MOVES)[number];

/** The rows that depend on the plan: the allowed sale cites the fork test for the venue the last sale used, and the
 *  plan-change row names the pending change and the time its timelock ends. */
function moveFor(m: Move, d: PlanData): Move {
  if (m.allowed && d.sales.at(-1)?.kind === "auction") return { ...m, test: "test_agentSellsTrancheByAuction" };
  if (m.id === "changeNow") {
    const c = d.changes.filter((x) => x.status === "pending" && !x.adoption).sort((a, b) => a.releaseAt - b.releaseAt)[0];
    // a live public chain runs on the wall clock; a recorded plan and a fork run on their own clock
    const now = d.testnet && d.source !== "recorded" ? Date.now() / 1000 : d.now;
    if (c && now < c.releaseAt) return { ...m, what: `Approves plan change #${c.txId} before its timelock ends, ${when(c.releaseAt)}` };
    if (c) return { ...m, what: `Approves plan change #${c.txId} now its timelock has ended (${when(c.releaseAt)})` };
  }
  return m;
}

type Verdict = Answer & { note: string };
function explain(m: Move, a: Answer | undefined, d: PlanData): Verdict {
  if (m.allowed) {
    const last = d.sales.at(-1);
    return { refused: false, says: last ? `Tranche ${last.index + 1}: ${last.kind === "swap" ? "TrancheSwapped" : "TrancheAuctioned"}` : "the first tranche is due " + when(d.nextAt), note: `Allowed: this is the plan. Every such sale is on the Plan page with its reason.${last?.kind === "auction" ? ` An auction clears at or above its floor. ${limitWords(d)}` : ""}` };
  }
  if (m.id === null) return { refused: true, says: 'Too little received', note: "The plan asks Uniswap's router for at least the limit price for the whole tranche, so the router itself refuses; the plan then checks the WETH that reached the account. A real swap is needed to show this one, so it is proved by a fork test instead." };
  if (!a) return d.rpc ? { refused: false, unreached: true, says: "asking the chain…", note: "" } : { refused: false, unreached: true, says: "no answer was saved for this move", note: "The saved read has no answer for this move, so there is nothing to show; it is not a refusal." };
  if (a.unreached)
    return { ...a, note: a.says.endsWith("retrying")
      ? "No answer came back (a rate limit or a network error), so this is not a refusal. Asking once more, on the fallback RPC."
      : "Neither RPC answered, so the chain gave no verdict: this is not a refusal, and not a pass. Tap the move again to ask once more." };
  const b = a.says.match(/^BeforeReleaseTime\((\d+), (\d+)\)/);
  if (b) return { ...a, note: `The change can be approved from ${when(Number(b[1]))}, and it is now ${when(Number(b[2]))}.` };
  if (m.id === "early" && a.ahead && a.says.includes("too early"))
    return { ...a, note: `Tranche ${a.ahead.tranche - 1} is due now, and selling it is the plan. So this asks about tranche ${a.ahead.tranche}: the call runs with the plan's counters set to what they become if tranche ${a.ahead.tranche - 1} sold this second (an eth_call state override; nothing is written). The deployed contract's own clock check refuses it: tranche ${a.ahead.tranche} cannot sell before ${when(a.ahead.nextAt)} at the earliest.` };
  if (m.id === "early" && a.says.includes("plan finished")) return { ...a, note: "Every tranche has sold, so the plan refuses any further sale." };
  if (m.id === "early" && !a.says.includes("too early")) return { ...a, note: "The last tranche is due right now, so the plan's own checks let it through; the account stops the call only because it carries no real agent signature." };
  if (m.id === "changeNow" && !d.changes.some((c) => c.status === "pending")) return { ...a, note: "No change is waiting right now." };
  if (m.id === "changeNow" && !a.refused) return { ...a, note: "The cooling-off has run out, so the owner may now approve the change. That is the design: holders had the whole cooling-off to read the new plan first." };
  if (m.id === "agentSkips" && a.says.startsWith("NoPermission")) return { ...a, note: "The Bloxchain account refuses the agent's own key: the agent may sign a tranche transfer, but only the plan, the account's one broadcaster, may hand it in." };
  return { ...a, note: a.says.startsWith("NoPermission") ? "The founder holds no permission to move the token; only the plan does." : "The plan contract's own check, word for word." };
}
const PARTS = (d: PlanData | null) => [
  { name: "Bloxchain account", role: "the vault", body: "A BasicAccount holds the tokens. Its owner, broadcaster and recovery roles are separate, and a role change waits out a timelock that everyone can read." },
  { name: "Public Plan contract", role: "the sundial", body: "Holds the plan's terms and is the account's only broadcaster. It relays one kind of request: a tranche transfer, signed by the agent, when the plan says so." },
  { name: "Selling agent", role: "the hand on the hour", body: "Runs a public book before each tranche: reads buyer agents' offers, checks every wallet on-chain, asks questions in public, then picks the venue and the auction floor, which code caps at what a verified buyer posted. It can sign tranche transfers and nothing else, and its reason goes on-chain." },
  { name: "Uniswap", role: "the fountain", body: `Small impact: one SwapRouter02 swap that the plan contract builds itself, paid straight to the account; the agent picks only the fee tier. Heavy impact: a Continuous Clearing Auction whose floor the agent sets, settled back into the account. ${limitWords(d)} Separately, a Uniswap v4 hook shows the same rules inside a pool: on Base Sepolia it refused the plan side's off-plan sells (operator-run, Proof page).` },
];

const STEPS = (d: PlanData | null) => [
  ["The hour arrives", "The plan's next tranche time passes. Before that, every transfer the agent signs is refused."],
  ["The agent runs the book", "Buyer agents post offers on-chain. The agent quotes Uniswap, checks each bidder's wallet (funds held, transaction count, WETH or tokens sent by the founder), questions them in public, then picks a swap or sets the auction floor from what it could verify."],
  ["It signs one transfer", "A Bloxchain meta-transaction for exactly one tranche, from the account to the plan contract. The agent role can sign nothing else."],
  ["The plan checks and relays it", "Right signer, right token, right recipient, right size, right time. Then it asks the account to execute, as its broadcaster."],
  ["Uniswap sells it", `A swap with a minimum output at the limit price, or an auction that cannot clear below it. ${limitWords(d)} Leftovers and proceeds go straight back to the account.`],
  ["The reason stays public", "The sale event carries the agent's own words. This site reads them back from the chain, together with the next tranche time; for the recorded run, from a snapshot of the fork."],
];

function Breaker({ d }: { d: PlanData }) {
  const [i, setI] = useState(1);
  const [run, setRun] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const stage = useRef<HTMLDivElement>(null);
  const m = moveFor(MOVES[i], d);
  const live = !!d.rpc;
  useEffect(() => {
    if (!m.id) return;
    if (!live) { setAnswers((x) => ({ ...x, [m.id!]: d.attempts?.[m.id!] as Answer })); return; }
    let on = true;
    setAnswers((x) => { const n = { ...x }; delete n[m.id!]; return n; }); // "asking the chain…" while this tap is answered
    const show = (a: Answer) => on && setAnswers((x) => ({ ...x, [m.id!]: a }));
    attemptWithRetry(d, m.id, (rpc) => baseClient(rpc, d.chainId, 1), show).then(show);
    return () => { on = false; };
  }, [i, run, live, d, m.id]);
  // bring the answer into view after each tap: on a phone the stage sits above the moves
  useEffect(() => {
    if (run > 0) stage.current?.scrollIntoView({ block: "nearest", behavior: reduced() ? "auto" : "smooth" });
  }, [run]);
  const v = explain(m, m.id ? answers[m.id] : undefined, d);
  const x = explorer(d);
  const sent = x ? sentRefusal(m.id, d) : undefined; // the same move, sent as a real transaction and refused on-chain
  const ahead = m.id === "early" ? answers.early?.ahead : undefined;
  return (
    <div className="breaker panel">
      <div className="moves" role="listbox" aria-label="Choose a move to try">
        {MOVES.map((mv) => moveFor(mv, d)).map((mv, k) => (
          <button key={k} role="option" aria-selected={k === i} className={`move ${k === i ? "on" : ""} ${mv.allowed ? "ok" : "no"}`}
            onClick={() => { setI(k); setRun((r) => r + 1); }} data-cursor={mv.allowed ? "allowed" : "try it"}>
            <span className="label">{mv.who}</span>
            {mv.what}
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
          {Array.from({ length: slots(d) }, (_, i) => <circle key={i} cx={310 + Math.sin((i * 2 * Math.PI) / slots(d)) * 46} cy={120 - Math.cos((i * 2 * Math.PI) / slots(d)) * 46} r="3.2" fill={i < d.sold ? "#ff3fa4" : "#3b4252"} />)}
          {[0, 120, 240].map((a) => <rect key={a} x="308.6" y="94" width="2.8" height="26" rx="1.4" fill="url(#ct-steel)" transform={`rotate(${a} 310 120)`} />)}
          <circle cx="310" cy="120" r="6" fill="url(#ct-steel)" />
          <text x="310" y="210" textAnchor="middle" className="cap">the account</text>
          <circle cx="66" cy="120" r="20" fill="#10141d" stroke="rgba(255,255,255,.16)" />
          <circle cx="61" cy="120" r="5.5" fill="none" stroke="#f5c26b" strokeWidth="2" />
          <path d="M66.5 120 H78 M74 120 v4 M78 120 v4" stroke="#f5c26b" strokeWidth="2" strokeLinecap="round" />
          <text x="66" y="160" textAnchor="middle" className="cap">{m.who.toLowerCase()}</text>
          {!v.unreached && (
            <g key={run} className={`stone ${v.refused ? "bounce" : "pass"}`}>
              <rect x="-14" y="-14" width="28" height="28" transform="rotate(45)" />
            </g>
          )}
          {!v.refused && !v.unreached && <circle key={`f${run}`} cx="400" cy="120" r="10" className="splash" />}
          {v.refused && <circle key={`b${run}`} cx="310" cy="120" r="60" className="flash" />}
        </svg>
        <div className={`verdict ${v.unreached ? "none" : v.refused ? "no" : "ok"}`} key={`v${run}-${v.says}`}>
          <span className="label">
            {v.unreached ? (v.says === "asking the chain…" ? "asking" : "no answer") : v.refused ? "refused" : "allowed"} ·{" "}
            {m.id
              ? live
                ? v.unreached
                  ? `asked just now of ${d.fork ? "a Base mainnet fork" : d.testnet ? "Base Sepolia testnet" : "Base"}`
                  : `answered just now by ${d.fork ? "a Base mainnet fork" : d.testnet ? "Base Sepolia testnet" : "Base"}${ahead ? ", as if the due tranche had just sold" : ""}`
                : d.source === "recorded" && d.testnet
                  ? `answer Base Sepolia gave when this plan was recorded, ${d.readAt ? when(d.readAt) : "time unknown"}`
                : d.source === "snapshot"
                  ? `answer Base Sepolia gave at the saved read, ${d.readAt ? when(d.readAt) : "time unknown"}${d.loading ? "; asking it again now" : ""}`
                  : `answer the deployed contracts gave on ${d.label.replace(/^recorded from a /i, "a ")}`
              : `proved by ${m.test}`}
          </span>
          <code>{v.says}</code>
          <p className="muted">{v.note}</p>
          {sent && (
            <p className="sent">
              <span className="label">{v.refused || v.unreached ? "also sent as a real transaction and refused on Base Sepolia" : "sent earlier as a real transaction, before it was allowed, and refused on Base Sepolia"}{sent.block ? ` · block ${sent.block.toLocaleString("en-US")}` : ""}</span>
              {sent.says && <code>{sent.says}</code>}
              <span className="muted small">{sent.label.replace(/\s*\((?:NoPermission|BeforeReleaseTime)\)$/, "")}{" · "}
                <a className="addr" href={`${x}/tx/${sent.tx}`} target="_blank" rel="noreferrer">{short(sent.tx)}</a>
              </span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

const REPO = "https://github.com/twishasagar08/public-plan";
const holdAbi = parseAbi([
  "function approveTimeLockExecution(uint256 txId) returns (uint256)",
  "function updateBroadcasterDelayedApproval(uint256 txId) returns (uint256)",
]);
type Sim = { state: "asking" | "ok" | "refused" | "nosim"; says: string };

/** The owner's approval of a timelocked operation, asked of the chain as an eth_call whose block time is overridden to
 *  one second after the release time (blockOverrides): nothing is signed or sent. A plan change is approved through
 *  updateBroadcasterDelayedApproval; any other hold through approveTimeLockExecution. */
async function simulateHold(d: PlanData, op: PendingOp): Promise<Sim> {
  const functionName = op.operation === "BROADCASTER_UPDATE" ? "updateBroadcasterDelayedApproval" : "approveTimeLockExecution";
  const data = encodeFunctionData({ abi: holdAbi, functionName, args: [BigInt(op.txId)] });
  const time = BigInt(op.releaseTime + 1);
  for (const rpc of d.rpcs ?? (d.rpc ? [d.rpc] : [])) {
    try {
      const r = await baseClient(rpc, d.chainId, 1).call({ account: d.owner, to: d.account, data, blockOverrides: { time } });
      const out = r.data ? decodeFunctionResult({ abi: holdAbi, functionName, data: r.data }) : undefined;
      return { state: "ok", says: `${functionName}(${op.txId}) returns ${out ?? "nothing"}` };
    } catch (e) {
      const a = decodeRevert(e);
      if (a.unreached) continue; // an RPC that rejects the override, or is down: try the next one
      const b = a.says.match(/^BeforeReleaseTime\((\d+), (\d+)\)/);
      if (b && BigInt(b[2]) !== time) return { state: "nosim", says: `this RPC ignored the time override (it ran the call at ${when(Number(b[2]))}), so this is not a refusal` };
      return { state: "refused", says: a.says };
    }
  }
  return { state: "nosim", says: "no RPC could run the call at a later time (the override may not be supported); not a refusal, and not a pass" };
}

/** Each timelocked operation still waiting on the account: the real early refusal it got on chain, next to the same
 *  approval simulated at its release time. */
function Holds({ d }: { d: PlanData }) {
  const ops = (d.governance?.pending ?? []).slice().sort((a, b) => a.releaseTime - b.releaseTime);
  const [sims, setSims] = useState<Record<number, Sim>>({});
  const live = !!d.rpc && !d.fork;
  useEffect(() => {
    if (!live) return;
    let on = true;
    for (const op of ops) simulateHold(d, op).then((r) => on && setSims((x) => ({ ...x, [op.txId]: r })));
    return () => { on = false; };
  }, [d, live]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d.testnet || !ops.length) return null;
  const x = explorer(d);
  const what = (op: PendingOp) => op.operation === "BROADCASTER_UPDATE" ? `Owner approves plan change #${op.txId}` : op.operation === "WETH_WITHDRAW" ? `Owner approves the withdraw of sale proceeds (#${op.txId})` : `Owner approves ${op.operation} (#${op.txId})`;
  const test = (op: PendingOp) => op.operation === "BROADCASTER_UPDATE" ? ["test_planChangeWaitsForCoolingOff", "PublicPlan.fork.t.sol"] : ["test_ownerWithdrawsProceedsAfterTheTimelock", "NextWithdraw.fork.t.sol"];
  return (
    <>
      <h2 className="sub reveal">Holds: refused early, allowed at their time</h2>
      <p className="muted holds-lede reveal">
        The account's timelock holds these owner requests in public. Each was sent early as a real transaction and refused. Next to it, the
        same approval is asked of the chain with the block time set to one second after its release: an eth_call, nothing signed or sent.
      </p>
      <div className={`holds n${ops.length}`}>
        {ops.map((op) => {
          const early = d.refused?.find((r) => r.says?.startsWith(`BeforeReleaseTime(${op.releaseTime},`));
          const sim = sims[op.txId] ?? (live ? { state: "asking", says: "asking the chain…" } : { state: "nosim", says: "the release-time simulation runs only on a live read of the plan; this view is a saved read" });
          const [tname, tfile] = test(op);
          return (
            <div key={op.txId} className="hold panel reveal">
              <h3>{what(op)}</h3>
              <div className="pair">
                <div className="side no">
                  <span className="label">refused on Base Sepolia, as a real transaction</span>
                  {early ? (
                    <>
                      <code>{early.says}</code>
                      <span className="muted small">refused at {early.says!.match(/, (\d+)\)/) ? when(Number(early.says!.match(/, (\d+)\)/)![1])) : ""}{x && <> · <a className="addr" href={`${x}/tx/${early.tx}`} target="_blank" rel="noreferrer">{short(early.tx)}</a></>}</span>
                    </>
                  ) : <span className="muted small">no early attempt was sent for this one</span>}
                </div>
                <div className={`side ${sim.state === "ok" ? "ok" : sim.state === "refused" ? "no" : "none"}`}>
                  <span className="label">{live ? `simulated at the release time, ${when(op.releaseTime + 1)} (+1 s), not executed` : `not simulated here · release time ${when(op.releaseTime)}`}</span>
                  <code>{sim.says}</code>
                  <span className="muted small">
                    {sim.state === "ok" ? "The account would approve it then. " : ""}
                    Fork test: <a href={`${REPO}/blob/main/contracts/test/${tfile}`} target="_blank" rel="noreferrer">{tname}</a>
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

export default function How() {
  const d = usePlan();
  const failed = useLoadFailed();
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
        {d ? <Breaker d={d} /> : <p className="label">{failed ? "No RPC answered, and there is no saved read of this plan yet. Trying again every 15 seconds…" : "Reading the plan from the chain…"}</p>}
        {d && <Holds d={d} />}

        <h2 className="sub reveal">The parts</h2>
        <div className="parts">
          {PARTS(d).map((p) => (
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
          {STEPS(d).map(([h, p]) => (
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
