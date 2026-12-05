// Prints one tranche's public book, read back from the chain (Posted events), for the demo's terminal take.
// Run from agent/: BOOK_NAMES="addr=Name,..." npx tsx --env-file=.env.forklive ../docs/video/print-book.mts <tranche>
import { connect } from "../../agent/src/chain.js";
import { loadConfig } from "../../agent/src/config.js";
import { per1M, readBook } from "../../agent/src/book.js";

const cfg = loadConfig();
const c = connect(cfg);
const t = Number(process.argv[2] ?? 0);
const names = new Map((process.env.BOOK_NAMES ?? "").split(",").filter(Boolean).map((kv) => kv.split("=") as [string, string]).map(([a, n]) => [a.toLowerCase(), n]));
names.set(cfg.deployment.agent.toLowerCase(), "SELLER");
const W = 104, dim = "\x1b[2m", off = "\x1b[0m";
const colour: Record<string, string> = { SELLER: "\x1b[38;5;214m", Fund: "\x1b[38;5;114m", Bluffer: "\x1b[38;5;204m", Manipulator: "\x1b[38;5;177m", Outside: "\x1b[38;5;117m" };
const wrap = (s: string, pad: number) => {
  const out: string[] = []; let line = "";
  for (const w of s.replace(/\s+/g, " ").split(" ")) { if ((line + " " + w).trim().length > W - pad) { out.push(line); line = w; } else line = (line + " " + w).trim(); }
  if (line) out.push(line);
  return out.map((l, i) => (i ? " ".repeat(pad) : "") + l).join("\n");
};
const posts = await readBook(c, cfg, t);
console.log(`${dim}book for tranche ${t + 1}, read from the chain: ${posts.length} posts on plan ${cfg.deployment.plan}${off}\n`);
for (const p of posts) {
  const who = names.get(p.from.toLowerCase()) ?? p.from.slice(0, 10);
  const nums = p.amount > 0n ? `${dim}[${(Number(p.amount) / 1e18).toPrecision(3)} ETH, max ${per1M(p.priceWad).toPrecision(3)}/1M]${off} ` : "";
  const text = p.text.replace(/0x[0-9a-fA-F]{40}/g, (a) => names.get(a.toLowerCase()) ?? a.slice(0, 10));
  console.log(`${colour[who] ?? ""}${who.padEnd(11)}${off} ${nums}${wrap(text, 12)}`);
}
