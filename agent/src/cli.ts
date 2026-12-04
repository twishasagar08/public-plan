import { formatEther } from "viem";
import { connect } from "./chain.js";
import { loadConfig } from "./config.js";
import { decide } from "./decide.js";
import { readMarket } from "./market.js";
import { history, readPlan, sellByAuction, sellBySwap, settleEnded } from "./plan.js";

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

/** One step of the agent: settle finished auctions, then sell the next tranche if it is due. */
async function tick() {
  const settled = await settleEnded(c, cfg);
  for (const a of settled) console.log(`settled auction ${a}`);

  const p = await readPlan(c, cfg);
  if (p.sold >= p.tranches) return console.log("plan finished");
  if (p.now < p.nextAt) return console.log(`next tranche in ${Number(p.nextAt - p.now)} s`);
  const amount = p.balance < p.trancheMax ? p.balance : p.trancheMax;
  if (amount === 0n) return console.log("account holds no tokens");

  const m = await readMarket(c, cfg, cfg.deployment.token, amount);
  if (!m) return console.log("no Uniswap market for this token right now; waiting");
  const d = await decide(
    { trancheIndex: p.sold, tranches: p.tranches, amount, quoteOut: m.quoteOut, spotPriceWad: m.spotPriceWad, minPriceWad: p.minPriceWad, impactBps: m.impactBps, apiImpactBps: m.apiImpactBps },
    cfg.maxSwapImpactBps,
  );
  console.log(`tranche ${p.sold + 1}: ${d.venue} (${d.by}) - ${d.reason}`);
  if (d.venue === "wait") return;
  const r = d.venue === "swap"
    ? await sellBySwap(c, cfg, amount, m.fee, m.quoteOut, p.minPriceWad, d.reason)
    : await sellByAuction(c, cfg, amount, d.blocks, d.reason);
  console.log(`${r.status} in tx ${r.transactionHash}`);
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
