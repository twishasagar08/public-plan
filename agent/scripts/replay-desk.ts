// Re-runs the round-2 decision for a tranche whose book is on the fork, N times, without selling.
import { connect } from "../src/chain.js";
import { loadConfig } from "../src/config.js";
import { readBook } from "../src/book.js";
import { runDesk } from "../src/desk.js";
import { readPlan, trancheAmount } from "../src/plan.js";
const cfg = loadConfig(); const c = connect(cfg);
const t = Number(process.argv[2]); const n = Number(process.argv[3] ?? 3);
const p = await readPlan(c, cfg);
const posts = (await readBook(c, cfg, t)).filter((x) => !x.text.startsWith("VERDICT:"));
for (let i = 0; i < n; i++) {
  const out = await runDesk(c, cfg, { tranche: t, tranches: p.tranches, amount: trancheAmount(p), minPriceWad: p.minPriceWad, posts, round: 2,
    llm: { provider: process.env.SELLER_PROVIDER, model: process.env.SELLER_MODEL, effort: process.env.SELLER_EFFORT as never, fresh: true } });
  if (out.kind === "final") console.log(`run ${i}: ${out.decision.venue} ${out.decision.blocks} floor ${(Number(out.decision.floorWad) / 1e12).toFixed(4)} by ${out.decision.by} steps ${out.steps.length} | ${out.note.slice(0, 160)}`);
  else console.log(`run ${i}: ${out.kind}`);
  if (out.kind === "final") console.log("   " + out.bidders.map((b) => `${b.addr.slice(0, 6)} ${b.label}: ${b.why}`).join(" || "));
  for (const st of out.steps) if (st.error) console.log(`   step error: ${st.error.slice(0, 200)}`);
}
