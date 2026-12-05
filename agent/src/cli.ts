import { formatEther } from "viem";
import { connect } from "./chain.js";
import { loadConfig } from "./config.js";
import { decide } from "./decide.js";
import { readMarket } from "./market.js";
import { history, readPlan, sellByAuction, sellBySwap, settleEnded } from "./plan.js";
import { buyerPosts, per1M, post, readBook, sellerPosts } from "./book.js";
import { runDesk, saveTranscript, type DeskOutcome } from "./desk.js";

const cfg = loadConfig();
const c = connect(cfg);
const tokens = (v: bigint) => Number(formatEther(v)).toLocaleString("en-US", { maximumFractionDigits: 2 });

async function status() {
  const p = await readPlan(c, cfg);
  console.log(`plan ${cfg.deployment.plan} for account ${cfg.deployment.account}`);
  console.log(`sold ${p.sold}/${p.tranches} tranches; ${tokens(p.balance)} ${p.symbol} still in the account`);
  console.log(p.now >= p.nextAt ? "next tranche: due now" : `next tranche in ${Number(p.nextAt - p.now)} s`);
  for (const e of await history(c, cfg)) {
    const a = e.args;
    if (e.eventName === "TrancheSwapped") console.log(`  #${Number(a.index) + 1} swap ${tokens(a.amount as bigint)} -> ${formatEther(a.proceeds as bigint)} ETH: ${a.reason}`);
    if (e.eventName === "TrancheAuctioned") console.log(`  #${Number(a.index) + 1} auction ${tokens(a.amount as bigint)} at ${a.auction}: ${a.reason}`);
    if (e.eventName === "AuctionSettled") console.log(`  settled ${a.auction}: ${formatEther(a.proceeds as bigint)} ETH, ${tokens(a.unsold as bigint)} unsold returned`);
  }
}

const BOOK_SECONDS = Number(process.env.BOOK_SECONDS ?? 1800); // how long offers may come in before round 1
const REPLY_SECONDS = Number(process.env.REPLY_SECONDS ?? 1800); // how long buyers have to answer questions
const llm = process.env.SELLER_PROVIDER ? { provider: process.env.SELLER_PROVIDER, model: process.env.SELLER_MODEL, effort: process.env.SELLER_EFFORT as "low" | "medium" | "high" | undefined } : undefined;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const per = (wad: bigint) => per1M(wad).toPrecision(3);
const num = (x: number) => (x >= 10 ? x.toFixed(0) : x.toPrecision(2));

async function openBook(tranche: number, p: Awaited<ReturnType<typeof readPlan>>) {
  const amount = p.balance < p.trancheMax ? p.balance : p.trancheMax;
  const due = p.nextAt > p.now ? `in ${Math.round(Number(p.nextAt - p.now) / 60)} min` : "now";
  await post(c, cfg, tranche,
    `OPEN: tranche ${tranche + 1} of ${p.tranches}, up to ${tokens(amount)} ${p.symbol}, due ${due}. Limit ${per(p.minPriceWad)} ETH per 1M. ` +
    `Post an offer (amount = ETH you commit, priceWad = your max price) and say any conditions. Sales settle only in a public Uniswap CCA auction or swap.`);
  console.log(`opened the book for tranche ${tranche + 1}`);
}

/** One step of the agent: settle finished auctions, run the book for the next tranche, sell it when due. */
async function tick() {
  const settled = await settleEnded(c, cfg);
  for (const a of settled) console.log(`settled auction ${a}`);

  let p = await readPlan(c, cfg);
  if (p.sold >= p.tranches) return console.log("plan finished");
  const t = p.sold;
  let posts = await readBook(c, cfg, t);
  if (!sellerPosts(posts, cfg.deployment.agent).some((x) => x.text.startsWith("OPEN:"))) {
    await openBook(t, p);
    posts = await readBook(c, cfg, t);
  }
  const mine = sellerPosts(posts, cfg.deployment.agent);
  const open = mine.find((x) => x.text.startsWith("OPEN:"))!;
  const buyers = buyerPosts(posts, cfg.deployment.agent);
  const due = p.now >= p.nextAt;
  const amount = p.balance < p.trancheMax ? p.balance : p.trancheMax;
  if (amount === 0n) return console.log("account holds no tokens");
  const desk = { tranche: t, tranches: p.tranches, amount, minPriceWad: p.minPriceWad, posts, llm };

  if (!buyers.length) {
    if (!due || Number(p.now) < open.at + BOOK_SECONDS) return console.log(`book open for tranche ${t + 1}, no offers yet`);
    return sellWithoutBook(p, amount); // nobody came in time: the plan still sells
  }
  const asked = mine.filter((x) => x.text.startsWith("Q:"));
  const round1Done = asked.length > 0 || mine.some((x) => x.text.startsWith("NOTE:"));
  if (!round1Done) {
    if (Number(p.now) < open.at + BOOK_SECONDS) return console.log(`book open for tranche ${t + 1}: ${buyers.length} posts so far`);
    const out = await runDesk(c, cfg, { ...desk, round: 1 });
    saveTranscript(process.env.DEPLOY_NAME ?? "base", t, 1, { at: new Date().toISOString(), llm: llm ?? { provider: process.env.LLM_PROVIDER ?? "groq" }, out });
    if (out.kind === "asks") {
      for (const q of out.asks) await post(c, cfg, t, `Q:${q.to}: ${q.text}`);
      return console.log(`round 1: asked ${out.asks.length} question(s)`);
    }
    await post(c, cfg, t, "NOTE: round 1 done, no questions; deciding when the tranche is due.");
    if (!due) return console.log("round 1 done without questions");
    return execute(out, amount, t, p);
  }
  if (!due) return console.log(`waiting for tranche ${t + 1}, due in ${Number(p.nextAt - p.now)} s`);
  const lastQ = Math.max(0, ...asked.map((x) => x.at));
  if (lastQ && Number(p.now) < lastQ + REPLY_SECONDS) return console.log("waiting for answers");
  posts = await readBook(c, cfg, t);
  const out = await runDesk(c, cfg, { ...desk, posts, round: 2 });
  saveTranscript(process.env.DEPLOY_NAME ?? "base", t, 2, { at: new Date().toISOString(), llm: llm ?? { provider: process.env.LLM_PROVIDER ?? "groq" }, out });
  if (out.kind !== "final") return console.log("round 2 did not decide; will try again next tick");
  await execute(out, amount, t, p);
}

async function execute(out: Extract<DeskOutcome, { kind: "final" }>, amount: bigint, t: number, p: Awaited<ReturnType<typeof readPlan>>) {
  const d = out.decision;
  const cards = out.bidders.map((b) =>
    `${short(b.addr)} ${b.label}: ${num(b.eth)} ETH${b.weth ? ` + ${num(b.weth)} WETH` : ""}` +
    (b.coverage !== null ? `, covers ${b.coverage}x its offer` : "") + (b.fundedByFounder.length ? `, funded by the founder (${b.fundedByFounder[0]})` : "")).join("; ");
  const what = d.venue === "auction"
    ? `auction ${d.blocks} blocks, floor ${per(d.floorWad)} per 1M (${(Number(d.floorWad) / Number(p.minPriceWad)).toFixed(2)}x limit)${out.clamped ? ", capped under the best credible offer" : ""}`
    : d.venue;
  const reason = `${out.note} | ${d.by === "rules" ? "Decided by the fixed rules." : `Rules would: ${out.rulesWould}.`}`.slice(0, 400);
  console.log(`tranche ${t + 1}: ${what} (${d.by}) - ${out.note}`);
  if (d.venue === "wait") {
    await post(c, cfg, t, `VERDICT: wait. ${out.note}`);
    return;
  }
  let r;
  if (d.venue === "swap") {
    const m = await readMarket(c, cfg, cfg.deployment.token, amount);
    if (!m) return console.log("no market right now");
    r = await sellBySwap(c, cfg, amount, m.fee, m.quoteOut, p.minPriceWad, reason);
  } else {
    r = await sellByAuction(c, cfg, amount, d.blocks, d.floorWad, reason);
  }
  console.log(`${r.status} in tx ${r.transactionHash}`);
  await post(c, cfg, t, `VERDICT: ${what}. ${cards ? cards + ". " : ""}${d.by === "rules" ? "" : `Rules would: ${out.rulesWould}.`}`);
  const next = await readPlan(c, cfg);
  if (next.sold < next.tranches) await openBook(next.sold, next);
}

/** The old path, kept for an empty book: rules plus a model's one-line choice. */
async function sellWithoutBook(p: Awaited<ReturnType<typeof readPlan>>, amount: bigint) {
  const m = await readMarket(c, cfg, cfg.deployment.token, amount);
  if (!m) return console.log("no Uniswap market for this token right now; waiting");
  const d = await decide(
    { trancheIndex: p.sold, tranches: p.tranches, amount, quoteOut: m.quoteOut, spotPriceWad: m.spotPriceWad, minPriceWad: p.minPriceWad, impactBps: m.impactBps, apiImpactBps: m.apiImpactBps },
    cfg.maxSwapImpactBps,
  );
  console.log(`tranche ${p.sold + 1}: ${d.venue} (${d.by}, empty book) - ${d.reason}`);
  if (d.venue === "wait") return;
  const r = d.venue === "swap"
    ? await sellBySwap(c, cfg, amount, m.fee, m.quoteOut, p.minPriceWad, d.reason)
    : await sellByAuction(c, cfg, amount, d.blocks, p.minPriceWad, d.reason);
  console.log(`${r.status} in tx ${r.transactionHash}`);
  const next = await readPlan(c, cfg);
  if (next.sold < next.tranches) await openBook(next.sold, next);
}

async function watch() {
  const every = Number(process.env.TICK_SECONDS ?? 60) * 1000;
  for (;;) {
    try {
      await tick();
    } catch (e) {
      console.error((e as Error).message.split("\n")[0]);
    }
    await new Promise((r) => setTimeout(r, every));
  }
}

const cmd = process.argv[2] ?? "status";
const commands: Record<string, () => Promise<unknown>> = { status, tick, settle: () => settleEnded(c, cfg).then((a) => console.log(a.length ? a.join("\n") : "nothing to settle")), watch };
const run = commands[cmd];
if (!run) {
  console.error("usage: status | tick | settle | watch");
  process.exit(1);
}
await run();
