import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { formatEther, type TransactionReceipt } from "viem";
import { assertChain, connect, isRateLimit } from "./chain.js";
import { loadConfig, ROOT } from "./config.js";
import { decide } from "./decide.js";
import { llmIdentity } from "./llm.js";
import { readMarket } from "./market.js";
import { amountCap, history, readPlan, sellByAuction, sellBySwap, settleEnded, trancheAmount, trancheName } from "./plan.js";
import { afterOpen, buyerPosts, per1M, post, readBook, sellerPosts } from "./book.js";
import { runDesk, saveTranscript, type DeskOutcome } from "./desk.js";
import { setTxHeader, txLogStatus } from "./txlog.js";

const cfg = loadConfig();
amountCap(); // a bad AMOUNT stops the agent before it signs anything
const c = connect(cfg);
await assertChain(c, cfg); // the RPC must serve the deployment's chain before anything is read or signed
const tokens = (v: bigint) => Number(formatEther(v)).toLocaleString("en-US", { maximumFractionDigits: 2 });

async function status() {
  const p = await readPlan(c, cfg);
  console.log(`plan ${cfg.deployment.plan} for account ${cfg.deployment.account}`);
  console.log(`${p.sold} sale(s) of ${p.tranches} tranches${p.remaining === undefined ? "" : `; ${tokens(p.remaining)} ${p.symbol} the plan may still sell`}; ${tokens(p.balance)} ${p.symbol} in the account`);
  if (p.finished) console.log("nothing left to sell for now");
  else console.log(p.now >= p.nextAt ? "next tranche: due now" : `next tranche in ${Number(p.nextAt - p.now)} s`);
  for (const e of await history(c, cfg)) {
    const a = e.args;
    if (e.eventName === "TrancheSwapped") console.log(`  #${Number(a.index) + 1} swap ${tokens(a.amount as bigint)} -> ${formatEther(a.proceeds as bigint)} ETH: ${a.reason}`);
    if (e.eventName === "TrancheAuctioned") console.log(`  #${Number(a.index) + 1} auction ${tokens(a.amount as bigint)} at ${a.auction}: ${a.reason}`);
    if (e.eventName === "AuctionSettled") console.log(`  settled ${a.auction}: ${formatEther(a.proceeds as bigint)} ETH, ${tokens(a.unsold as bigint)} unsold returned`);
  }
}

// how long offers may come in before round 1. 20 min suits a 2 h tranche interval: outsiders have time to post, and
// questions and answers still fit before the tranche is due. Posts after round 1 still reach the round-2 decision.
const BOOK_SECONDS = Number(process.env.BOOK_SECONDS || 1200);
const REPLY_SECONDS = Number(process.env.REPLY_SECONDS || 1800); // how long buyers have to answer questions
const llm = process.env.SELLER_PROVIDER ? { provider: process.env.SELLER_PROVIDER, model: process.env.SELLER_MODEL, effort: process.env.SELLER_EFFORT as "low" | "medium" | "high" | undefined } : undefined;
// REQUIRE_MODEL=1: if the model does not answer with an allowed decision, sell nothing (the fixed rules would otherwise sell)
const requireModel = process.env.REQUIRE_MODEL === "1";
// an unattended watch must not ask the model again every tick: after a "wait" verdict the desk decides again only after
// WAIT_SECONDS (read from the VERDICT post's time, so a restart keeps it); after the model gave no allowed decision, or a
// decision failed to send, after RETRY_SECONDS
const WAIT_SECONDS = Number(process.env.WAIT_SECONDS || 1800);
const RETRY_SECONDS = Number(process.env.RETRY_SECONDS || 300);
const holdUntil = new Map<number, number>(); // tranche -> chain time before which no new decision is made
const hold = (t: number, now: bigint, s: number) => holdUntil.set(t, Number(now) + s);
let dryRun = false; // set by the `dry` command
{
  const seller = llmIdentity(llm);
  setTxHeader(`The agent CLI on ${cfg.name} (seller model ${seller.provider} ${seller.model}${requireModel ? ", REQUIRE_MODEL=1" : ""}, BOOK_SECONDS=${BOOK_SECONDS})`);
}
// the operator knobs in force, written next to every decision so a reader sees what the agent was given
const knobs = () => Object.fromEntries(["BOOK_SECONDS", "REPLY_SECONDS", "WAIT_SECONDS", "RETRY_SECONDS", "MAX_SWAP_IMPACT_BPS", "SLIPPAGE_BPS", "REQUIRE_MODEL", "LLM_CACHE", "AMOUNT", "AMOUNT_TRANCHE", "LOG_RPC_URL", "LLM_PROVIDER", "SELLER_PROVIDER"]
  .filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));

/** Appends one executed (or refused) decision to deployments/<name>.agent.json: what the model said, what went on chain. */
function record(entry: Record<string, unknown>, r?: TransactionReceipt) {
  const file = `${ROOT}deployments/${cfg.name}.agent.json`;
  const log = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { chainId: cfg.deployment.chainId, plan: cfg.deployment.plan, decisions: [] };
  log.decisions.push({
    at: new Date().toISOString(), ...entry, operatorKnobs: knobs(),
    ...(r ? { tx: r.transactionHash, block: Number(r.blockNumber), status: r.status, link: `${cfg.net.explorer}/tx/${r.transactionHash}` } : {}),
  });
  writeFileSync(file, JSON.stringify(log, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const per = (wad: bigint) => per1M(wad).toPrecision(3);
const num = (x: number) => (x >= 10 ? x.toFixed(0) : x.toPrecision(2));

async function openBook(tranche: number, p: Awaited<ReturnType<typeof readPlan>>) {
  const amount = trancheAmount(p);
  const due = p.nextAt > p.now ? `in ${Math.round(Number(p.nextAt - p.now) / 60)} min` : "now";
  await post(c, cfg, tranche,
    `OPEN: ${trancheName(tranche, p.tranches)}, up to ${tokens(amount)} ${p.symbol}, due ${due}. Limit ${per(p.minPriceWad)} ETH per 1M. ` +
    `Post an offer (amount = ETH you commit, priceWad = your max price) and say any conditions. Sales settle only in a public Uniswap CCA auction or swap.`,
    0n, 0n, { label: `agentOpenBook${tranche + 1}`, what: `OPEN: the agent opens the public book for tranche ${tranche + 1}, up to ${tokens(amount)} ${p.symbol}` });
  console.log(`opened the book for tranche ${tranche + 1}`);
}

/** One step of the agent: settle finished auctions, run the book for the next tranche, sell it when due. */
async function tick() {
  const settled = await settleEnded(c, cfg);
  for (const a of settled) console.log(`settled auction ${a}`);

  let p = await readPlan(c, cfg);
  if (p.finished) return console.log("nothing left to sell for now"); // an unsettled auction may add tokens back; settled above each tick
  const t = p.sold;
  let posts = await readBook(c, cfg, t);
  if (!sellerPosts(posts, cfg.deployment.agent).some((x) => x.text.startsWith("OPEN:"))) {
    await openBook(t, p);
    posts = await readBook(c, cfg, t);
  }
  const mine = sellerPosts(posts, cfg.deployment.agent);
  const open = mine.find((x) => x.text.startsWith("OPEN:"))!;
  const buyers = buyerPosts(afterOpen(posts, cfg.deployment.agent), cfg.deployment.agent); // posts before OPEN do not count
  const due = p.now >= p.nextAt;
  const amount = trancheAmount(p);
  if (amount === 0n) return console.log("account holds no tokens");
  const desk = { tranche: t, tranches: p.tranches, amount, minPriceWad: p.minPriceWad, posts, llm };
  const lastWait = mine.filter((x) => x.text.startsWith("VERDICT: wait")).at(-1);
  const heldTill = Math.max(holdUntil.get(t) ?? 0, lastWait ? lastWait.at + WAIT_SECONDS : 0);
  const held = Number(p.now) < heldTill;
  const holding = () => console.log(`tranche ${t + 1}: no new decision for ${heldTill - Number(p.now)} s (after a wait verdict or a failed decision)`);

  if (!buyers.length) {
    if (!due || Number(p.now) < open.at + BOOK_SECONDS) return console.log(`book open for tranche ${t + 1}, no offers yet`);
    if (held) return holding();
    return sellWithoutBook(p, amount); // nobody came in time: the plan still sells
  }
  const asked = mine.filter((x) => x.text.startsWith("Q:"));
  const round1Done = asked.length > 0 || mine.some((x) => x.text.startsWith("NOTE:"));
  if (!round1Done) {
    if (Number(p.now) < open.at + BOOK_SECONDS) return console.log(`book open for tranche ${t + 1}: ${buyers.length} posts so far`);
    if (held) return holding();
    const out = await runDesk(c, cfg, { ...desk, round: 1 });
    saveTranscript(cfg.name, t, 1, { at: new Date().toISOString(), llm: llmIdentity(llm), out });
    if (out.kind === "asks") {
      for (const q of out.asks) {
        await post(c, cfg, t, `Q:${q.to}: ${q.text}`, 0n, 0n, { label: `agentQ${t + 1}`, what: `Q: the agent asks ${short(q.to)} in public: "${q.text}"` });
      }
      return console.log(`round 1: asked ${out.asks.length} question(s)`);
    }
    if (out.decision.by === "rules" && requireModel) {
      hold(t, p.now, RETRY_SECONDS); // the model did not answer: try round 1 again later rather than close it on the rules' word
      return console.log(`round 1: the model gave no allowed answer (REQUIRE_MODEL=1); trying again in ${RETRY_SECONDS} s`);
    }
    await post(c, cfg, t, "NOTE: round 1 done, no questions; deciding when the tranche is due.", 0n, 0n,
      { label: `agentNote${t + 1}`, what: `NOTE: the agent closes round 1 of tranche ${t + 1} without questions` });
    if (!due) return console.log("round 1 done without questions");
    return execute(out, amount, t, p, []);
  }
  if (!due) return console.log(`waiting for tranche ${t + 1}, due in ${Number(p.nextAt - p.now)} s`);
  const lastQ = Math.max(0, ...asked.map((x) => x.at));
  if (lastQ && Number(p.now) < lastQ + REPLY_SECONDS) return console.log("waiting for answers");
  if (held) return holding();
  posts = await readBook(c, cfg, t);
  const out = await runDesk(c, cfg, { ...desk, posts, round: 2 });
  saveTranscript(cfg.name, t, 2, { at: new Date().toISOString(), llm: llmIdentity(llm), out });
  if (out.kind !== "final") return console.log("round 2 did not decide; will try again next tick");
  await execute(out, amount, t, p, asked.map((q) => ({ text: q.text, tx: q.tx })));
}

async function execute(out: Extract<DeskOutcome, { kind: "final" }>, amount: bigint, t: number, p: Awaited<ReturnType<typeof readPlan>>, round1Questions: { text: string; tx: string }[]) {
  const d = out.decision;
  const cards = out.bidders.map((b) =>
    `${short(b.addr)} ${b.label}: ${num(b.eth)} ETH${b.weth ? ` + ${num(b.weth)} WETH` : ""}` +
    (b.coverage !== null ? `, covers ${b.coverage}x its offer` : "") + (b.fundedByFounder.length ? `, funded from the founder's side (${b.fundedByFounder[0]})` : "") +
    (b.ethFundingCheck?.startsWith("lookup failed") ? ", founder-funding lookup failed so not counted as backed" : "")).join("; ");
  const what = d.venue === "auction"
    ? `auction ${d.blocks} blocks, floor ${per(d.floorWad)} per 1M (${(Number(d.floorWad) / Number(p.minPriceWad)).toFixed(2)}x limit)${out.clamped ? ", capped under the best credible offer" : ""}`
    : d.venue;
  const reason = `${out.note} | ${d.by === "rules" ? "Decided by the fixed rules." : `Rules would: ${out.rulesWould}.`}`.slice(0, 400);
  console.log(`tranche ${t + 1}: ${what} (${d.by}) - ${out.note}`);
  if (d.by === "rules" && requireModel) {
    hold(t, p.now, RETRY_SECONDS);
    return console.log(`REQUIRE_MODEL=1 and the model gave no allowed decision: selling nothing; deciding again in ${RETRY_SECONDS} s`);
  }
  const who = { path: "desk", tranche: t + 1, llm: d.by === "model" ? llmIdentity(llm) : null, by: d.by, venue: d.venue, blocks: d.blocks, floorWad: d.floorWad, reason,
    // the deciding round's steps: each model reply, the action it proposed, and what code refused or failed (the long prompt stays in the books/ transcript)
    round1Questions, steps: out.steps.map(({ prompt: _, ...s }) => s) };
  if (d.venue === "wait") {
    hold(t, p.now, WAIT_SECONDS);
    record(who);
    await post(c, cfg, t, `VERDICT: wait. ${out.note}`, 0n, 0n, { label: `agentVerdict${t + 1}`, what: `VERDICT: the agent waits on tranche ${t + 1} and decides again in ${WAIT_SECONDS} s: "${out.note}"` });
    return;
  }
  let r;
  hold(t, p.now, RETRY_SECONDS); // if the sale fails to send, the next tick does not ask the model again at once
  if (d.venue === "swap") {
    const m = await readMarket(c, cfg, cfg.deployment.token, amount);
    if (!m) return console.log("no market right now");
    r = await sellBySwap(c, cfg, amount, m.fee, m.quoteOut, reason, t);
  } else {
    r = await sellByAuction(c, cfg, amount, d.blocks, d.floorWad, reason, t);
  }
  record(who, r);
  console.log(`${r.status} in tx ${r.transactionHash}`);
  await post(c, cfg, t, `VERDICT: ${what}. ${cards ? cards + ". " : ""}${d.by === "rules" ? "" : `Rules would: ${out.rulesWould}.`}`, 0n, 0n,
    { label: `agentVerdict${t + 1}`, what: `VERDICT posted in the book for tranche ${t + 1}: ${what}` });
  const next = await readPlan(c, cfg);
  if (!next.finished) await openBook(next.sold, next);
}

/** The old path, kept for an empty book: rules plus a model's one-line choice. */
async function sellWithoutBook(p: Awaited<ReturnType<typeof readPlan>>, amount: bigint) {
  const m = await readMarket(c, cfg, cfg.deployment.token, amount);
  if (!m) return console.log("no Uniswap market for this token right now; waiting");
  const d = await decide(
    { trancheIndex: p.sold, tranches: p.tranches, amount, quoteOut: m.quoteOut, spotPriceWad: m.spotPriceWad, minPriceWad: p.minPriceWad, impactBps: m.impactBps, apiImpactBps: m.apiImpactBps },
    cfg.maxSwapImpactBps,
    cfg.net,
  );
  console.log(`tranche ${p.sold + 1}: ${d.venue} (${d.by}, empty book) - ${d.reason}`);
  if (d.by === "rules" && requireModel && !dryRun) {
    hold(p.sold, p.now, RETRY_SECONDS);
    return console.log(`REQUIRE_MODEL=1 and the model gave no allowed decision: selling nothing; deciding again in ${RETRY_SECONDS} s`);
  }
  const entry = {
    path: "empty book", tranche: p.sold + 1, llm: d.by === "model" ? llmIdentity() : null, by: d.by, venue: d.venue, blocks: d.blocks,
    reason: d.reason, modelReply: d.reply,
    facts: { amount, quoteOut: m.quoteOut, fee: m.fee, spotPriceWad: m.spotPriceWad, minPriceWad: p.minPriceWad, impactBps: m.impactBps, block: p.blockNumber },
  };
  if (dryRun) return console.log(JSON.stringify(entry, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  if (d.venue === "wait") {
    hold(p.sold, p.now, WAIT_SECONDS); // one record per WAIT_SECONDS, not one a minute
    return record(entry);
  }
  hold(p.sold, p.now, RETRY_SECONDS);
  const r = d.venue === "swap"
    ? await sellBySwap(c, cfg, amount, m.fee, m.quoteOut, d.reason, p.sold)
    : await sellByAuction(c, cfg, amount, d.blocks, p.minPriceWad, d.reason, p.sold);
  record(entry, r);
  console.log(`${r.status} in tx ${r.transactionHash}`);
  const next = await readPlan(c, cfg);
  if (!next.finished) await openBook(next.sold, next);
}

async function watch() {
  const every = Number(process.env.TICK_SECONDS || 60) * 1000;
  for (let slow = 1; ; ) {
    try {
      await tick();
      slow = 1;
    } catch (e) {
      const msg = (e as Error).message;
      console.error(`${new Date().toISOString()} ${msg.split("\n")[0]}`);
      slow = isRateLimit(msg) ? Math.min(slow * 2, 16) : 1; // a rate-limited RPC or model gets longer and longer pauses
    }
    await new Promise((r) => setTimeout(r, every * slow));
  }
}

/** The empty-book decision for the next tranche, asked of the model and printed; nothing is sent. */
async function dry() {
  const p = await readPlan(c, cfg);
  if (p.finished) return console.log("nothing left to sell for now");
  const amount = trancheAmount(p);
  dryRun = true;
  await sellWithoutBook(p, amount);
}

const cmd = process.argv[2] ?? "status";
if (cmd !== "status") console.log(`${cfg.name}: ${txLogStatus(cfg)}`);
const commands: Record<string, () => Promise<unknown>> = { status, tick, dry, settle: () => settleEnded(c, cfg).then((a) => console.log(a.length ? a.join("\n") : "nothing to settle")), watch };
const run = commands[cmd];
if (!run) {
  console.error("usage: status | tick | dry | settle | watch");
  process.exit(1);
}
await run();
