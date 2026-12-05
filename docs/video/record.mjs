// Records the Public Plan demo take: the live site and the recorded terminal run, as timestamped JPEG frames plus a cue log.
// Methods from the demo kit (record-cli-example.mjs): CDP screencast 1440x810 at DSF 4/3, human-looking pointer, eased __scroll,
// hidden hunts recorded as pauses. Each cue is held until its line's estimated duration (x HOLD) has passed.
// Usage: node record.mjs OUT_DIR LINES.json TERM_DIR   (TERM_DIR holds term.html, break.html, replay.html; run where `playwright` resolves)
import { chromium } from 'playwright';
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
    const b = document.createElement('div');
    b.id = '__fork';
    b.textContent = 'recorded on a Base mainnet fork · 5 Dec 2026';
    b.style.cssText = 'position:fixed;left:22px;bottom:18px;z-index:2147483646;pointer-events:none;background:rgba(8,9,12,.88);border:1px solid rgba(245,194,107,.55);color:#f5c26b;font:600 12px/1 ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;padding:8px 11px;border-radius:4px';
    document.documentElement.appendChild(b);
    return;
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
// the fork label, re-added if a page lost it while in the background
const BADGE = 'recorded on a Base mainnet fork · 5 Dec 2026';
async function badge(page) {
  const added = await page.evaluate((txt) => {
    if (!location.protocol.startsWith('http') || location.hostname === 'github.com' || document.getElementById('__fork')) return false;
    const b = document.createElement('div'); b.id = '__fork'; b.textContent = txt;
    b.style.cssText = 'position:fixed;left:22px;bottom:18px;z-index:2147483646;pointer-events:none;background:rgba(8,9,12,.88);border:1px solid rgba(245,194,107,.55);color:#f5c26b;font:600 12px/1 ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;padding:8px 11px;border-radius:4px';
    document.documentElement.appendChild(b);
    return true;
  }, BADGE);
  if (added) console.log('  (fork label re-added on', page.url() + ')');
  if (!(await page.evaluate(() => !!document.getElementById('__fork') || location.protocol === 'file:' || location.hostname === 'github.com'))) throw new Error('fork label missing');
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

// ───────── hook: the bluffer caught (the run's last screen, held still) ─────────
const hook = await termPage('term.html');
await hook.evaluate(() => window.__still(20.06));
await sleep(1500);
let cdp = await capture(hook);
await cue('Hook: the bluffer caught');
await zoom(hook, '#p', await rows(hook, '^Bluffer', 1), 2.0, 1200);
await sleep(3300);
await zoom(hook, '#p', await rows(hook, 'VERDICT', 2), 1.9, 1100);
await settle();

// ───────── the pain: the stakes, as the repo's README states them (GitHub, real page) ─────────
const README = 'https://github.com/twishasagar08/public-plan';
let gh = await hop(cdp, async () => {
  const p = await ctx.newPage();
  await p.emulateMedia({ colorScheme: 'dark' });
  for (let k = 0; ; k++) {
    try { await p.goto(README, { waitUntil: 'load', timeout: 45000 }); break; }
    catch (e) { if (k >= 8) throw e; console.log('  retry', README, String(e).split('\n')[0]); await sleep(5000); }
  }
  const para = p.locator('article p', { hasText: 'MANTRA fell' }).first();
  await para.waitFor({ timeout: 30000 });
  await para.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 300));
  await sleep(1500);
  return p;
});
facts.readmeStakes = await text(gh.locator('article p', { hasText: 'MANTRA fell' }).first());
cdp = await capture(gh);
await cue('Hero: the pain');
await sleep(700);
await zoom(gh, 'main', await box(gh.locator('article p', { hasText: 'MANTRA fell' }).first()), 1.45, 1300);
await settle();

// ───────── home: the vision ─────────
let page = await hop(cdp, () => open('/'));
facts.homeChip = await text(page.locator('.console .chip'));
cdp = await capture(page);
await jump(page, 760, 470);
await cue('Hero: the vision');
await move(page, 700, 470); await sleep(3000); // the headline first: the chain keeps them honest
await flick(page, 1150, 2600); await sleep(1200);
facts.storyChapter = await text(page.locator('.chapter.on'));
await move(page, 760, 300);
await settle();

// ───────── plan page: the terms ─────────
const plan = await hop(cdp, () => open('/plan'));
cdp = await capture(plan);
facts.planChip = await text(plan.locator('.plan-head .chip'));
if (!/fork/i.test(facts.planChip)) throw new Error('the plan page no longer says fork: ' + facts.planChip);
facts.planIntro = await text(plan.locator('.plan-head p').first());
facts.planStats = await text(plan.locator('.stats'));
const panel = plan.locator('section, div.panel, aside').filter({ has: plan.locator('h2, h3, header, .label', { hasText: /governed account/i }) }).first();
facts.governedPanel = (await panel.count()) ? await text(panel) : null;
await jump(plan, 900, 620);
await cue('Plan page: the terms');
await sleep(500);
await zoom(plan, 'main', await box(plan.locator('.plan-head > div').first()), 1.5, 1200);
await move(plan, 640, 560); await sleep(1500);
await unzoom(plan, 'main', 10);

// ───────── the governed account: Bloxchain roles, guard, timelock ─────────
const gov = plan.locator('section.governed');
if (!(await gov.count())) throw new Error('no Governed account panel on ' + SITE + '/plan');
facts.governedPanel = await text(gov);
await cue('Roles: the governed account');
await pageTo(plan, gov, 70);
await sleep(600);
await zoom(plan, 'main', await box(gov.locator('.roles')), 1.35, 1200);
for (const k of [0, 1, 2, 3]) { await to(plan, gov.locator('.roles > *').nth(k), 0.3, 0.3); await sleep(1500); }
await settle();
await cue('Roles: guard and timelock');
await zoom(plan, 'main', await box(gov.locator('.gov-side')), 1.5, 1100);
await to(plan, gov.locator('.guard'), 0.4, 0.5); await sleep(2500);
await to(plan, gov.locator('.gov-side > *').last(), 0.3, 0.4);
await settle();
await unzoom(plan, 'main', 10);

// ───────── the negotiation, in the terminal ─────────
const term = await hop(cdp, () => termPage('term.html'));
cdp = await capture(term);
await cue('Terminal: book opens, offers');
await term.evaluate(() => window.__play());
await marker(term, 0);
await zoom(term, '#p', await rows(term, 'fund 0x.*offered', 5), 1.6, 1100);
await sleep(1200);
await settle();
await cue('Terminal: the bluffer and the injection');
await zoom(term, '#p', await rows(term, 'manipulator 0x.*offered', 3), 1.9, 1000);
await settle();
await cue('Terminal: questions and answers');
await unzoom(term, '#p', 700);
await term.evaluate(() => window.__resume()); await marker(term, 1);
await zoom(term, '#p', await rows(term, 'round 1: asked', 4), 1.7, 1100);
await settle();
await cue('Terminal: floor and sale');
await unzoom(term, '#p', 700);
await term.evaluate(() => window.__resume()); await marker(term, 2);
await zoom(term, '#p', await rows(term, 'tranche 1: auction', 3), 1.8, 1100);
await settle();
await cue('Terminal: settled, checks pass');
await unzoom(term, '#p', 700);
await term.evaluate(() => window.__resume()); await marker(term, 3);
await zoom(term, '#p', await rows(term, 'settled 0x35', 6), 1.2, 1100);
await settle();
await cue("Terminal: the desk's Uniswap inputs");
await unzoom(term, '#p', 600);
await term.evaluate(() => window.__resume()); await marker(term, 4);
await term.evaluate(() => window.__resume());
await term.waitForFunction(() => window.__ended === true, null, { timeout: 60000 });
await zoom(term, '#p', await rows(term, 'the desk record of this run', 6), 1.6, 1100);
await settle();

// ───────── refused: real transactions, reverted ─────────
const brk = await hop(cdp, () => termPage('break.html'));
cdp = await capture(brk);
await cue('Refused: floor under the limit');
await brk.evaluate(() => window.__play()); await marker(brk, 0);
await brk.evaluate(() => window.__resume()); await marker(brk, 1);
await zoom(brk, '#p', await rows(brk, 'floor 1 wei under', 2), 1.7, 1100);
await settle();
await cue('Refused: the founder');
await brk.evaluate(() => window.__resume()); await marker(brk, 2);
await zoom(brk, '#p', await rows(brk, 'founder calls the plan', 5), 1.7, 900);
await brk.evaluate(() => window.__resume()); await marker(brk, 3);
await settle();

// ───────── how: try to break it ─────────
const how = await hop(cdp, async () => {
  const p = await open('/how');
  pos = { x: 720, y: 405 };
  await pageTo(p, p.locator('.breaker'), 90);
  await sleep(1200);
  return p;
});
cdp = await capture(how);
const moves = how.locator('.moves .move');
facts.how = {};
await cue('How: try to break it');
await sleep(200);
await click(how, moves.nth(0)); await sleep(1500);
await zoom(how, 'main', await box(how.locator('.stage')), 1.45, 900);
await sleep(1300);
facts.how[await text(moves.nth(0))] = await text(how.locator('.stage'));
await unzoom(how, 'main', 500);
await click(how, moves.nth(1)); await sleep(1000);
facts.how[await text(moves.nth(1))] = await text(how.locator('.stage'));
await zoom(how, 'main', await box(how.locator('.stage')), 1.45, 900);
await settle();
await unzoom(how, 'main', 10);

// ───────── plan page: said vs actually bid ─────────
await hop(cdp, async () => {
  await front(plan);
  await plan.evaluate(() => window.scrollTo(0, 0));
  await sleep(500);
  pos = { x: 640, y: 470 };
  await pageTo(plan, plan.locator('.book'), 100);
  await sleep(1500);
});
cdp = await capture(plan);
facts.ledger = await plan.locator('.ledger tbody tr').allInnerTexts();
facts.bookPosts = await plan.locator('.thread li').allInnerTexts();
await cue('Plan page: said vs actually bid');
await zoom(plan, 'main', await box(plan.locator('.ledger')), 1.55, 1200);
const lrows = plan.locator('.ledger tbody tr');
await to(plan, lrows.nth(0), 0.45, 0.5); await sleep(2200);
await to(plan, lrows.nth(1), 0.45, 0.5);
await settle();
await unzoom(plan, 'main', 10);

// ───────── proof ─────────
const proof = await hop(cdp, () => open('/proof'));
cdp = await capture(proof);
facts.proofHead = await proof.evaluate(() => document.querySelector('main').innerText.slice(0, 600));
await jump(proof, 900, 600);
await cue('Proof: fourteen tests');
await move(proof, 300, 440); await sleep(1000);
await move(proof, 700, 520);
await flick(proof, 420, 1100); await sleep(1300);
await flick(proof, 420, 1100); await sleep(800);
await settle();
await cue('Proof: sponsors');
await pageTo(proof, proof.locator('h2', { hasText: 'Where each sponsor' }), 70);
facts.sponsors = await proof.evaluate(() => [...document.querySelectorAll('h3')].filter(h => /Uniswap|Bloxchain/.test(h.textContent)).map(h => h.parentElement.innerText));
const cards = proof.locator('h3', { hasText: 'Uniswap' }).locator('xpath=..');
await zoom(proof, 'main', await box(cards), 1.5, 1100); await sleep(3200);
await zoom(proof, 'main', await box(proof.locator('h3', { hasText: 'Bloxchain' }).locator('xpath=..')), 1.5, 1100);
await settle();
await unzoom(proof, 'main', 10);

// ───────── replay: five of five ─────────
const rep = await hop(cdp, () => termPage('replay.html'));
cdp = await capture(rep);
await cue('Replay: five of five');
await rep.evaluate(() => window.__play());
await marker(rep, 0);
await rep.evaluate(() => window.__resume());
await rep.waitForFunction(() => window.__ended === true, null, { timeout: 60000 });
await zoom(rep, '#p', await rows(rep, '^run 0', 9), 1.35, 1100);
await settle();

// ───────── plan page: the floor row ─────────
await hop(cdp, async () => {
  await front(plan);
  await pageTo(plan, plan.locator('.sales > *').first(), 90);
  await sleep(1000);
});
cdp = await capture(plan);
facts.saleCards = await plan.locator('.sales > *').allInnerTexts();
await cue('Sales: the floor row');
const floorDd = plan.locator('.sales > *').first().locator('dt', { hasText: 'Floor the agent set' }).locator('xpath=..');
await zoom(plan, 'main', await box(floorDd), 1.9, 1100);
await settle();

// ───────── close: home ─────────
await hop(cdp, async () => {
  await front(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(2500);
});
cdp = await capture(page);
await jump(page, 980, 560);
await cue('Close');
await move(page, 520, 470); await sleep(4000);
await move(page, 1376, 34);
await settle();
await sleep(1500);
await cdp.send('Page.stopScreencast');
frames.push([frames.at(-1)[0], Date.now()]);

const z = frames[0][1];
fs.writeFileSync(OUT + '/frames.json', JSON.stringify(frames.map(([f, t]) => [f, (t - z) / 1000])));
fs.writeFileSync(OUT + '/cues.json', JSON.stringify(cues.map(([t, l]) => [Math.max(0, (t - z) / 1000), l])));
fs.writeFileSync(OUT + '/pauses.json', JSON.stringify(pauses.map(([a, c]) => [(a - z) / 1000, (c - z) / 1000])));
fs.writeFileSync(OUT + '/facts-site.json', JSON.stringify(facts, null, 1));
console.log('frames', frames.length, 'seconds', ((frames.at(-1)[1] - z) / 1000).toFixed(1));
await b.close();
