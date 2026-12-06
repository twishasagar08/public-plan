// Checks a negotiated tranche against what the bookrunner promises, from the chain alone:
// questions were asked and answered in public, the sale beat the limit,
// and the floor the agent's reason names is the floor that executed.
// <tranche> is 0-based (tranche 3 is 2). Read-only: no key is needed.
// Fork:         npx tsx --env-file=.env.forklive scripts/check-run.ts <tranche>
// Base Sepolia: DEPLOY_NAME=base-sepolia RPC_URL=https://sepolia.base.org LOG_RPC_URL=https://base-sepolia-rpc.publicnode.com \
//                 npx tsx scripts/check-run.ts <tranche>     (or put those three in agent/.env.base-sepolia and use --env-file)
// The second plan: DEPLOY_NAME=base-sepolia-2 with the same two RPCs (agent/.env.base-sepolia-2).
import { formatEther } from "viem";
import { assertChain, readClients, type Chain } from "../src/chain.js";
import { loadConfig } from "../src/config.js";
import { buyerPosts, per1M, readBook, sellerPosts } from "../src/book.js";
import { history, readPlan } from "../src/plan.js";

const cfg = loadConfig();
const c = readClients(cfg) as unknown as Chain;
await assertChain(c, cfg);
const t = Number(process.argv[2] ?? 0);
const p = await readPlan(c, cfg);
const posts = await readBook(c, cfg, t);
const seller = cfg.deployment.agent;
const qs = sellerPosts(posts, seller).filter((x) => x.text.startsWith("Q:"));
const answered = qs.filter((q) => buyerPosts(posts, seller).some((a) => a.at >= q.at && q.text.toLowerCase().startsWith(`q:${a.from.toLowerCase()}:`)));
const ev = await history(c, cfg);
const sale = ev.find((e) => (e.eventName === "TrancheAuctioned" || e.eventName === "TrancheSwapped") && Number(e.args.index) === t);
const checks: [string, boolean, string][] = [];
checks.push(["agent asked in public and got an answer", answered.length > 0, `${qs.length} question(s), ${answered.length} answered`]);
if (!sale) throw new Error(`tranche ${t + 1} has not sold`);
if (sale.eventName === "TrancheAuctioned") {
  const floorWad = ((sale.args.floorPriceQ96 as bigint) * 10n ** 18n) >> 96n;
  const settled = ev.find((e) => e.eventName === "AuctionSettled" && (e.args.auction as string).toLowerCase() === (sale.args.auction as string).toLowerCase());
  const reason = String(sale.args.reason);
  const named = [...reason.matchAll(/0\.\d{3,}/g)].map((m) => Number(m[0]));
  const f = per1M(floorWad);
  checks.push(["the reason names the floor that executed", named.some((n) => Math.abs(n - f) / f < 0.005), `executed ${f.toPrecision(4)}; reason names ${named.join(", ") || "no price"}`]);
  if (settled) {
    const sold = (sale.args.amount as bigint) - (settled.args.unsold as bigint);
    const got = settled.args.proceeds as bigint;
    const px = sold > 0n ? (got * 10n ** 18n) / sold : 0n;
    checks.push(["sold above the limit price", px > p.minPriceWad, `${per1M(px).toPrecision(4)} vs limit ${per1M(p.minPriceWad).toPrecision(4)} per 1M; ${formatEther(got)} ETH for ${Number(formatEther(sold)).toLocaleString("en-US")} tokens`]);
    checks.push(["floor raised above what the fixed rules would set (the limit)", floorWad > p.minPriceWad, `${(Number(floorWad) / Number(p.minPriceWad)).toFixed(3)}x the limit`]);
  } else checks.push(["auction settled", false, "not yet"]);
}
for (const [name, ok, info] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}  - ${info}`);
process.exit(checks.every((x) => x[1]) ? 0 : 1);
