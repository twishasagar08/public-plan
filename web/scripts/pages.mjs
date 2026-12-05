// After `vite build`: writes dist/<route>/index.html for every page with its own title, description, canonical and
// link-preview tags (crawlers do not run JavaScript), plus robots.txt and sitemap.xml. SITE_URL is the real domain.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const SITE = process.env.SITE_URL?.replace(/\/$/, "");
if (!SITE) throw new Error("Set SITE_URL to the production domain, e.g. SITE_URL=https://example.vercel.app");
const PAGES = [
  ["/", "Public Plan · a founder's token sale on a public clock", "Public Plan puts an insider's token sale on a schedule anyone can read: an AI agent sells set tranches on Uniswap held to an on-chain limit price, and a Bloxchain account refuses everything else."],
  ["/plan", "The plan · Public Plan", "Every tranche of the sale, sold by Uniswap swap or CCA auction, with the agent's own reason published on-chain, plus any proposed plan change counting down its public cooling-off."],
  ["/how", "How it works · Public Plan", "Try to break it: each off-plan move, from selling early to the founder draining the account, is put to the deployed contracts, and you see the refusal they give."],
  ["/proof", "Proof · Public Plan", "Nine contract tests against a fork of Base mainnet with the real Bloxchain factory, Uniswap routers and CCA factory, how to run them, and the raw data behind the Plan page."],
];
const base = readFileSync("dist/index.html", "utf8");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
for (const [route, title, desc] of PAGES) {
  if (desc.length < 100 || desc.length > 200) throw new Error(`description for ${route} is ${desc.length} chars`);
  const url = SITE + route;
  const tags = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Public Plan" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(desc)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${SITE}/og.png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="627" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:image" content="${SITE}/og.png" />`,
  ].join("\n    ");
  const html = base.replace(/<title>[\s\S]*?<\/title>\s*<meta name="description"[^>]*>/, tags);
  if (html === base) throw new Error("title/description block not found in index.html");
  const dir = route === "/" ? "dist" : `dist${route}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/index.html`, html);
}
writeFileSync("dist/robots.txt", `User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${SITE}/sitemap.xml\n`);
writeFileSync("dist/sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PAGES.map(([r]) => `  <url><loc>${SITE}${r}</loc></url>`).join("\n")}\n</urlset>\n`);
console.log(`wrote ${PAGES.length} pages, robots.txt and sitemap.xml for ${SITE}`);
