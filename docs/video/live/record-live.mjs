// Records the LIVE Public Plan take on Base Sepolia (deployment base-sepolia-demo): real terminal runs (rec-term.py casts) plus
// Blockscout and the site. Helpers copied from ../record.mjs. Every page that shows chain data carries a 'live on Base Sepolia' label.
// Methods from the demo kit (record-cli-example.mjs): CDP screencast 1440x810 at DSF 4/3, human-looking pointer, eased __scroll,
// hidden hunts recorded as pauses. Each cue is held until its line's estimated duration (x HOLD) has passed.
// Usage: node record-live.mjs OUT_DIR LINES.json TERM_DIR   (TERM_DIR holds seller.html team.html book.html desk.html; DEP=base-sepolia-halt rehearses on side demo 3)
import { chromium } from '/Users/sudeepgowda/projects/.cache/keyring-credit-video/pw/node_modules/playwright/index.mjs';
import fs from 'fs';

const [OUT, LINES_FILE, TERM_DIR] = process.argv.slice(2);
const SITE = process.env.SITE ?? 'https://public-plan.vercel.app'; // SITE=http://localhost:4173 records a local build
const HOLD = 1.22; // record each scene a bit longer than its estimate; the build trims the tail
fs.rmSync(OUT + '/f', { recursive: true, force: true });
fs.mkdirSync(OUT + '/f', { recursive: true });

const INIT = `
addEventListener('DOMContentLoaded', () => {
  if (location.protocol.startsWith('http') && location.hostname !== 'github.com') {
    // the site draws its own cursor; we only add the fork label, on every page that shows run data
    if (!location.hostname.includes('blockscout')) return; // the site draws its own cursor; Blockscout gets ours
  }
  const c = document.createElement('div');
  c.id = '__cur';
  c.style.cssText = 'position:fixed;left:-50px;top:-50px;width:26px;height:26px;z-index:2147483647;pointer-events:none;transition:transform .08s';
  c.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2l15 11-6.5 1.2L16 21l-3 1.4-3.4-6.8L4 20z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  document.documentElement.appendChild(c);
  addEventListener('mousemove', e => { c.style.left = e.clientX - 4 + 'px'; c.style.top = e.clientY - 2 + 'px'; }, true);
});
window.__scroll = (x, y, dy, ms) => new Promise((res) => {
  let el = document.elementFromPoint(x, y);
  while (el && el !== document.body && el !== document.documentElement) {
    const o = getComputedStyle(el).overflowY;
    if ((o === 'auto' || o === 'scroll') && el.scrollHeight > el.clientHeight + 1) break;
    el = el.parentElement;
  }
  if (!el || el === document.body || el === document.documentElement) el = document.scrollingElement;
  el.style.scrollBehavior = 'auto';
  const y0 = el.scrollTop, t0 = performance.now();
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const step = (now) => {
    const t = Math.min(1, (now - t0) / ms);
    el.scrollTop = y0 + dy * ease(t);
    if (t < 1) requestAnimationFrame(step); else res(el.scrollTop - y0);
  };
  requestAnimationFrame(step);
});
// camera: zoom a container (site: <main>, terminal: #p) so a rect fills the frame, eased, no scrolling while zoomed
window.__zoom = (sel, rect, s, ms) => new Promise((res) => {
  const m = document.querySelector(sel);
  if (!m.__z) m.__z = { s: 1, tx: 0, ty: 0, O: m.getBoundingClientRect() };
  const z = m.__z, O = z.O;
  const p = (qx, qy) => [O.x + (qx - O.x - z.tx) / z.s, O.y + (qy - O.y - z.ty) / z.s];
  let tx = 0, ty = 0;
  if (s !== 1) {
    const [x0, y0] = p(rect.x, rect.y), [x1, y1] = p(rect.x + rect.width, rect.y + rect.height);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    tx = innerWidth / 2 - O.x - s * (cx - O.x); ty = innerHeight / 2 + 20 - O.y - s * (cy - O.y);
    if (s * (x1 - x0) > innerWidth * 0.92) tx = 40 - O.x - s * (x0 - O.x); // wide text: keep its start on screen
  }
  m.style.transformOrigin = '0 0';
  m.style.transition = 'transform ' + ms + 'ms cubic-bezier(.65,0,.35,1)';
  m.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
  Object.assign(z, { s, tx, ty });
  setTimeout(() => { if (s === 1) { m.style.transform = ''; m.style.transition = ''; delete m.__z; } res(); }, ms + 40);
});
// terminal rows: the rect of the last row matching re, plus N more rows after it
window.__rows = (re, more) => {
  const rows = [...document.querySelectorAll('.ap-line')];
  let i = -1; rows.forEach((r, k) => { if (new RegExp(re).test(r.textContent)) i = k; });
  if (i < 0) return null;
  const sel = rows.slice(i, i + more + 1);
  const a = sel[0].getBoundingClientRect(), b = sel[sel.length - 1].getBoundingClientRect();
  const x = rows[i].parentElement.getBoundingClientRect();
  const cw = x.width / 112, used = Math.max(...sel.map((r) => r.textContent.trimEnd().length));
  return { x: x.x, y: a.y, width: Math.max(10, used) * cw, height: b.bottom - a.y };
};`;

const b = await chromium.launch({ headless: false, args: ['--window-size=1440,900', '--window-position=0,0', '--hide-scrollbars', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 4 / 3 });
await ctx.addInitScript(INIT);

const T0 = Date.now();
const cues = [], pauses = [], facts = {};
const LINES = JSON.parse(fs.readFileSync(LINES_FILE, 'utf8')); // [[label, text], ...], one per cue, in order
const est = JSON.parse(fs.readFileSync(LINES_FILE.replace(/\.json$/, '.est.json'), 'utf8')); // seconds per line
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = null;
async function cue(label) {
  if (last) { const left = est[last.i] * HOLD * 1000 - (Date.now() - last.t); if (left > 0) await sleep(left); }
  const i = cues.length, t = Date.now();
  if (LINES[i][0] !== label) throw new Error(`cue ${i} is "${label}" but line ${i} is "${LINES[i][0]}"`);
  cues.push([t, label]); console.log(((t - T0) / 1000).toFixed(1), label);
  last = { i, t };
}
async function spend(step) { if (!last) return; for (let k = 0; ; k++) { const left = est[last.i] * HOLD * 1000 - (Date.now() - last.t); if (left < 1500) break; await step(k); } }
const cycle = (t, res) => spend(async (k) => { await mark(t, res[k % res.length]); await sleep(2400); });
const roam = (p) => spend(async (k) => { await flick(p, [220, 180, -160, 200, -240, 160][k % 6], 900); await move(p, 420 + (k * 230) % 760, 360 + (k * 130) % 380); await sleep(900); });
async function settle() { if (last) { const left = est[last.i] * HOLD * 1000 - (Date.now() - last.t); if (left > 0) await sleep(left); } }

let n = 0;
const frames = [];
async function capture(page) {
  cur = page;
  await badge(page);
  const cdp = await ctx.newCDPSession(page);
  cdp.on('Page.screencastFrame', async (f) => {
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    const file = `${OUT}/f/${String(n++).padStart(6, '0')}.jpg`;
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
    frames.push([file, f.metadata.timestamp ? f.metadata.timestamp * 1000 : Date.now()]);
    if (f.metadata.deviceHeight < 805 && short++ === 0) console.log('  WARNING: screencast frame only', f.metadata.deviceWidth + 'x' + f.metadata.deviceHeight, 'on', page.url());
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  return cdp;
}
// a page switch: everything from here until the new page is captured is cut
let cur = null;
// a tab brought back to front screencasts only 1420x763 of its 1440x810 viewport (Chromium);
// re-setting the viewport restores the full frame, so the fork label at the bottom stays in shot
async function front(p) {
  await p.bringToFront();
  await p.setViewportSize({ width: 1440, height: 800 });
  await p.setViewportSize({ width: 1440, height: 810 });
  await sleep(500);
}
let short = 0;
async function hop(cdp, fn) {
  if (cur) await badge(cur); // was the label still there at the end of the scene?
  const p0 = Date.now();
  if (cdp) await cdp.send('Page.stopScreencast').catch(() => {});
  const r = await fn();
  pauses.push([p0, Date.now()]);
  return r;
}

let seed = 7;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const minJerk = (t) => t * t * t * (10 - 15 * t + 6 * t * t);
async function glide(page, a, z, ms) {
  const dx = z.x - a.x, dy = z.y - a.y, d = Math.hypot(dx, dy) || 1;
  const bend = (rnd() - 0.5) * 0.3 * d, nx = -dy / d, ny = dx / d;
  const c1 = { x: a.x + dx * 0.3 + nx * bend, y: a.y + dy * 0.3 + ny * bend };
  const c2 = { x: a.x + dx * 0.8 + nx * bend * 0.4, y: a.y + dy * 0.8 + ny * bend * 0.4 };
  const t0 = Date.now();
  for (;;) {
    const t = Math.min(1, (Date.now() - t0) / ms), e = minJerk(t), u = 1 - e;
    await page.mouse.move(
      u * u * u * a.x + 3 * u * u * e * c1.x + 3 * u * e * e * c2.x + e * e * e * z.x,
      u * u * u * a.y + 3 * u * u * e * c1.y + 3 * u * e * e * c2.y + e * e * e * z.y);
    if (t >= 1) break;
    await sleep(12);
  }
}
let pos = { x: 720, y: 405 };
async function move(page, x, y) {
  const z = { x, y }, d = Math.hypot(x - pos.x, y - pos.y);
  if (d < 2) return;
  const dur = (140 + 75 * Math.log2(1 + d / 12)) * (0.85 + rnd() * 0.3);
  if (d > 150) {
    const k = (5 + rnd() * 9) / d;
    const over = { x: x + (x - pos.x) * k + (rnd() - 0.5) * 6, y: y + (y - pos.y) * k + (rnd() - 0.5) * 6 };
    await glide(page, pos, over, dur);
    await sleep(40 + rnd() * 60);
    await glide(page, over, z, 110 + rnd() * 70);
  } else await glide(page, pos, z, dur);
  pos = z;
}
async function jump(page, x, y) { await page.mouse.move(x, y); pos = { x, y }; }
async function flick(page, dy, ms = 700) { return page.evaluate(([x, y, d, t]) => window.__scroll(x, y, d, t), [pos.x, pos.y, dy, ms]); }
async function to(page, loc, dx = 0.5, dy = 0.5) { const bb = await loc.boundingBox(); await move(page, bb.x + bb.width * dx, bb.y + bb.height * dy); return bb; }
async function click(page, loc) {
  await to(page, loc);
  await sleep(90 + rnd() * 140);
  await page.mouse.down(); await sleep(70 + rnd() * 50); await page.mouse.up();
}
// scroll the page (pointer over empty page margin) until `loc`'s top sits at `at` px from the viewport top
async function pageTo(page, loc, at = 110) {
  await move(page, 60 + rnd() * 20, 430 + rnd() * 40);
  for (let i = 0; i < 6; i++) {
    const bb = await loc.boundingBox();
    const want = bb.y - at;
    if (Math.abs(want) < 12) return;
    await flick(page, Math.max(-900, Math.min(900, want)), 650 + Math.min(700, Math.abs(want) * 0.5));
    await sleep(300);
  }
}
const BADGE = '';
async function badge(page) {
  return; // no status bar: the video carries no dates or timestamps
  const added = await page.evaluate((txt) => {
    if (!location.protocol.startsWith('http') || location.hostname === 'github.com' || document.getElementById('__fork')) return false;
    const b = document.createElement('div'); b.id = '__fork'; b.textContent = txt;
    b.style.cssText = 'position:fixed;right:22px;top:14px;z-index:2147483646;pointer-events:none;background:#f3efe4;border:1px solid #1b1a17;color:#1b1a17;font:500 14px/1 Georgia,serif;padding:7px 12px;border-radius:0;box-shadow:3px 3px 0 #e0218a';
    document.documentElement.appendChild(b);
    return true;
  }, BADGE);
  if (added) console.log('  (fork label re-added on', page.url() + ')');
  if (!(await page.evaluate(() => !!document.getElementById('__fork') || location.protocol === 'file:' || location.hostname === 'github.com'))) throw new Error('live label missing');
}
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();
async function open(path) {
  const page = await ctx.newPage();
  for (let k = 0; ; k++) { // a flaky connection should not kill a 6-minute take; the load is cut anyway
    try { await page.goto(SITE + path, { waitUntil: 'networkidle', timeout: 45000 }); break; }
    catch (e) { if (k >= 8) throw e; console.log('  retry', path, String(e).split('\n')[0]); await sleep(5000); }
  }
  await sleep(3500);
  return page;
}


// zoom so `rect` fills about 82% of the frame, capped at `max`
async function zoom(page, sel, rect, max = 1.9, ms = 1100) {
  if (!rect) throw new Error('zoom target not found');
  const s = Math.max(1.05, Math.min(max, (810 * 0.72) / rect.height)); // sized by height; wide text is anchored left
  await page.evaluate(([sel, r, s, ms]) => window.__zoom(sel, r, s, ms), [sel, rect, s, ms]);
}
const unzoom = (page, sel, ms = 900) => page.evaluate(([sel, ms]) => window.__zoom(sel, null, 1, ms), [sel, ms]);
const rows = (page, re, more = 0) => page.evaluate(([re, more]) => window.__rows(re, more), [re, more]);
const box = async (loc) => loc.boundingBox();
async function termPage(file) {
  const t = await ctx.newPage();
  await t.goto('file://' + TERM_DIR + '/' + file, { waitUntil: 'load' });
  await sleep(1200);
  await t.evaluate(() => { const c = document.getElementById('__cur'); if (c) c.style.display = 'none'; });
  return t;
}
const marker = (t, k) => t.waitForFunction((k) => window.__marker >= k, k, { timeout: 120000 });

// ───────── the live run's records ─────────
const ROOT = new URL('../../../', import.meta.url).pathname;
const dep = JSON.parse(fs.readFileSync(ROOT + 'deployments/' + (process.env.DEP ?? 'base-sepolia-demo') + '.json', 'utf8'));
const txs = Object.fromEntries(fs.readFileSync(ROOT + 'deployments/' + (process.env.DEP ?? 'base-sepolia-demo') + '.txs', 'utf8').trim().split('\n').map((l) => l.split(' ')));
const SALE = txs.agentAuction1 ?? txs.agentSwap1;
const AUCTION = process.env.AUCTION; // tranche 1's CCA, from TrancheAuctioned (unset if the agent swapped)
for (const [k, v] of Object.entries({ SALE, ownerHalt: txs.ownerHalt, refused: txs['REFUSED:agentAfterHalt'] })) if (!v) throw new Error('missing tx: ' + k);
const BS = 'https://base-sepolia.blockscout.com';
Object.assign(facts, { plan: dep.plan, sale: SALE, saleLabel: txs.agentAuction1 ? 'agentAuction1' : 'agentSwap1', auction: AUCTION ?? null, halt: txs.ownerHalt, refused: txs['REFUSED:agentAfterHalt'] });

// Blockscout: open a page, drop the sponsored slots, wait for its text
async function scout(path, waitText) {
  const page = await ctx.newPage();
  await page.emulateMedia({ colorScheme: 'light' });
  for (let k = 0; ; k++) {
    try { await page.goto(BS + path, { waitUntil: 'domcontentloaded', timeout: 60000 }); break; }
    catch (e) { if (k >= 6) throw e; console.log('  retry', path, String(e).split('\n')[0]); await sleep(4000); }
  }
  if (waitText) await page.getByText(waitText).first().waitFor({ timeout: 60000 }).catch(() => console.log('  WARNING: no', String(waitText), 'on', path));
  await sleep(2500);
  await page.addStyleTag({ content: 'iframe, [class*="adbutler"], [class*="AdBanner"], [data-id="ad"]{display:none!important}' });
  await page.evaluate(() => setInterval(() => { // the ad slot loads late and re-renders: keep hiding it
    for (const el of document.querySelectorAll('body *')) {
      if (el.childElementCount === 0 && el.textContent.trim() === 'Sponsored:') { el.parentElement.style.display = 'none'; continue; } // the text banner over the title
      if (el.childElementCount === 0 && el.textContent.trim() === 'Sponsored') {
        const row = el.closest('[class]')?.parentElement; // the label's grid cell: hide it and the banner next to it
        if (row) { row.style.display = 'none'; if (row.nextElementSibling) row.nextElementSibling.style.display = 'none'; }
      }
    }
    for (const img of document.querySelectorAll('img')) if (/ad|banner|sponsor/i.test(img.src) && img.width > 150) img.closest('a, div').style.display = 'none';
  }, 250));
  await sleep(600);
  return page;
}
const ended = (t) => t.waitForFunction(() => window.__ended === true, null, { timeout: 180000 });
async function playAll(file) { const t = await termPage(file); return t; }

// Public Plan look: hard cuts only, no camera zooms; key terminal rows get an ink-on-paper highlight instead.
const mark = (t, re) => t.evaluate((re) => {
  for (const r of document.querySelectorAll('.ap-line')) { r.style.background = ''; r.style.boxShadow = ''; }
  for (const r of document.querySelectorAll('.ap-line')) if (new RegExp(re).test(r.textContent)) { r.style.background = 'rgba(224,33,138,.16)'; r.style.boxShadow = 'inset 4px 0 0 #e0218a'; }
}, re);
const playTo = async (t, k) => { if (k === 0) await t.evaluate(() => window.__play()); else await t.evaluate(() => window.__resume()); await marker(t, k); };
async function playEnd(file) { const t = await termPage(file); await t.evaluate(() => window.__play()); return t; }

// ───────── intro: the project's own site, recorded fresh (home hero, its story chapters, then /how "The parts") ─────────
let page = await open('/');
// today's take only: hide the home console (the older plan's totals) and the 6-tranche illustration label
await page.addStyleTag({ content: '.hero .console, .hero .sim-hud{visibility:hidden!important}' });
let cdp = await capture(page);
await jump(page, 760, 470);
await cue('Intro problem');
await move(page, 700, 430); await sleep(2500); await move(page, 980, 520);
await settle();
await cue('Intro idea');
for (const h of ['The plan is locked in', 'Changes wait in the open']) {
  const ch = page.locator('h2', { hasText: h }).first();
  await flick(page, 700, 1500); await sleep(1800);
  if (await ch.count()) facts['chapter: ' + h] = true;
}
await settle();
const how = await hop(cdp, async () => {
  const p = await open('/how');
  await p.locator('h2', { hasText: 'The parts' }).first().evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 110));
  await sleep(1500); return p;
});
cdp = await capture(how);
await jump(how, 720, 500);
await cue('Intro how');
for (const k of ['Bloxchain account', 'Public Plan contract', 'Selling agent', 'Uniswap']) {
  const h3 = how.locator('h3', { hasText: k }).first();
  if (await h3.count()) { await to(how, h3, 0.3); await sleep(1700); }
}
facts.howParts = await text(how.locator('h2', { hasText: 'The parts' }).locator('xpath=..')).catch(() => null);
await settle();

// ───────── cold open + plan card: covered by the outside buyer's signing clip and the plan card in the edit ─────────
await cue('Cold open');
await settle();
await cue('Plan card');
await settle();

// ───────── the agent's terminal: terms read from the chain, then OPEN ─────────
const seller = await hop(cdp, async () => { const t = await termPage('seller.html'); await playTo(t, 0); return t; });
cdp = await capture(seller);
await cue('Fixed plan');
await mark(seller, '^# plan|sale\\(s\\) of 3|next tranche');
await cycle(seller, ['^# plan', 'sale\\(s\\) of 3', 'next tranche', '# the seller agent']);
facts.statusRows = await seller.evaluate(() => [...document.querySelectorAll('.ap-line')].map((r) => r.textContent.trim()).filter(Boolean).slice(0, 6));
await settle();
await playTo(seller, 1);
await cue('Book opens');
await cycle(seller, ['opened the book for tranche 1', 'no offers yet', 'posts so far']);
await settle();

// ───────── the book on Blockscout ─────────
const logs = await hop(cdp, () => scout(`/address/${dep.plan}?tab=logs`, /Posted|TrancheSwapped|TrancheAuctioned/));
cdp = await capture(logs);
await jump(logs, 900, 500);
await cue('Offers');
const friend = logs.getByText(/0x5A0C5fC0Ae8133496f6b1d2c2fd73F8B16F1415d|0x8025d7a4F9F2Dc559013ee876Ac463c7B97f3bF5/i).first();
if (await friend.count()) { await pageTo(logs, friend, 260); await to(logs, friend, 0.3); await sleep(1500); }
else { console.log('  WARNING: no faucet wallet address visible on the logs tab'); await flick(logs, 600, 1200); }
await roam(logs);
facts.logsText = (await text(logs.locator('main'))).slice(0, 3000);
await settle();

// ───────── the founder's test wallets, the questions, the labels ─────────
const team = await hop(cdp, () => playEnd('team.html'));
cdp = await capture(team);
await cue("Founder's test wallets");
await ended(team); await cycle(team, ['0x270b', '0x05ac', '0xe93e']);
await settle();

const book = await hop(cdp, () => playEnd('book.html'));
cdp = await capture(book);
await cue('Questions');
await ended(book); await cycle(book, ['Test-', 'Buyer-A +\\[', 'Buyer-B +\\[', 'Q:Buyer-A', 'Q:Buyer-B', 'Q:Test', 'VERDICT', 'A: yes']);
facts.bookRows = await book.evaluate(() => [...document.querySelectorAll('.ap-line')].map((r) => r.textContent.trim()).filter(Boolean));
await settle();

const desk = await hop(cdp, () => playEnd('desk.html'));
cdp = await capture(desk);
await cue('Labels');
await ended(desk); await cycle(desk, ['Buyer-A', 'Buyer-B', 'Test-2', 'Test-3', 'Test-4', 'DECISION']);
facts.deskRows = await desk.evaluate(() => [...document.querySelectorAll('.ap-line')].map((r) => r.textContent.trim()).filter(Boolean));
await settle();

// ───────── the decision, in the agent's own terminal ─────────
await hop(cdp, async () => { await front(seller); await playTo(seller, 2); });
cdp = await capture(seller);
await cue('Decision');
await cycle(seller, ['round 1: asked', 'waiting for answers', 'tranche 1: (auction|swap|wait)', 'success in tx']);
facts.decisionLine = await seller.evaluate(() => [...document.querySelectorAll('.ap-line')].map((r) => r.textContent).filter((t) => /tranche 1: (auction|swap|wait)/.test(t)).join(' | '));
await settle();

const sale = await hop(cdp, () => scout(`/tx/${SALE}`, /called sellBy/));
cdp = await capture(sale);
await jump(sale, 900, 450);
await cue('Sale');
await to(sale, sale.getByText(/called sellBy/).first(), 0.4); await sleep(1500);
const moved = sale.getByText(/Tokens transferred/).first();
if (await moved.count()) { await pageTo(sale, moved, 300); await to(sale, moved, 0.5); await sleep(1500); }
await roam(sale);
facts.saleText = (await text(sale.locator('main'))).slice(0, 2500);
await settle();

if (AUCTION) {
  const au = await hop(cdp, () => scout(`/address/${AUCTION}?tab=logs`, /BidSubmitted/));
  cdp = await capture(au);
  await jump(au, 900, 500);
  await cue('Bids');
  const bid = au.getByText(/BidSubmitted/).first();
  if (await bid.count()) { await pageTo(au, bid, 380); await to(au, bid, 0.5); } else await flick(au, 500, 1200);
  await sleep(1500);
  await roam(au);
  facts.auctionText = (await text(au.locator('main'))).slice(0, 2500);
  await settle();
}
if (txs.settle1 || process.env.SETTLE_TX) {
  const st = await hop(cdp, () => scout(`/tx/${process.env.SETTLE_TX ?? txs.settle1}`, /settle/i));
  cdp = await capture(st);
  await jump(st, 900, 450);
  await cue('Settled');
  const tt = st.getByText(/Tokens transferred|Internal txns/).first();
  if (await tt.count()) { await to(st, tt, 0.4); }
  await sleep(1500);
  await roam(st);
  facts.settleText = (await text(st.locator('main'))).slice(0, 2500);
  await settle();
}

// ───────── the founder's emergency stop ─────────
const halt = await hop(cdp, () => scout(`/tx/${txs.ownerHalt}`, /called halt/));
cdp = await capture(halt);
await jump(halt, 900, 450);
await cue('Halt');
await to(halt, halt.getByText(/called halt/).first(), 0.5); await sleep(1500);
await roam(halt);
await settle();

const ref = await hop(cdp, () => scout(`/tx/${txs['REFUSED:agentAfterHalt']}`, 'Show revert reason'));
cdp = await capture(ref);
await jump(ref, 900, 450);
await cue('Refused');
await click(ref, ref.getByText('Show revert reason').first());
await sleep(1800);
const reason = ref.getByText(/halted/).first();
if (await reason.count()) { await to(ref, reason, 0.3); facts.revertText = await text(reason); }
await roam(ref);
await settle();

await cue('Close'); // covered by the closing card in the edit
await settle();
await sleep(1000);
await cdp.send('Page.stopScreencast');
frames.push([frames.at(-1)[0], Date.now()]);

const z = frames[0][1];
fs.writeFileSync(OUT + '/frames.json', JSON.stringify(frames.map(([f, t]) => [f, (t - z) / 1000])));
fs.writeFileSync(OUT + '/cues.json', JSON.stringify(cues.map(([t, l]) => [Math.max(0, (t - z) / 1000), l])));
fs.writeFileSync(OUT + '/pauses.json', JSON.stringify(pauses.map(([a, c]) => [(a - z) / 1000, (c - z) / 1000])));
fs.writeFileSync(OUT + '/facts-live.json', JSON.stringify(facts, null, 1));
console.log('frames', frames.length, 'seconds', ((frames.at(-1)[1] - z) / 1000).toFixed(1));
await b.close();
