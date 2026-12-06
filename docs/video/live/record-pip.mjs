// Renders the plan card and a continuous video of the seller's terminal player (no marker stops), for the intro
// picture-in-picture and the terminal side of the tx split screens. Usage: node record-pip.mjs WORK (holds seller.html)
import { chromium } from '/Users/sudeepgowda/projects/.cache/keyring-credit-video/pw/node_modules/playwright/index.mjs';
import fs from 'fs';
const W = process.argv[2], HERE = new URL('.', import.meta.url).pathname;
const b = await chromium.launch();
let ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
let p = await ctx.newPage(); await p.goto('file://' + HERE + 'cards/plan.html'); await p.waitForTimeout(800);
await p.screenshot({ path: W + '/card-plan.png' }); await ctx.close();
fs.rmSync(W + '/pipvid', { recursive: true, force: true });
ctx = await b.newContext({ viewport: { width: 1200, height: 1000 }, recordVideo: { dir: W + '/pipvid', size: { width: 1200, height: 1000 } } });
const t0 = Date.now(); p = await ctx.newPage();
await p.goto('file://' + W + '/seller.html', { waitUntil: 'load' }); await p.waitForTimeout(1200);
await p.evaluate(() => { const c = document.getElementById('__cur'); if (c) c.style.display = 'none'; });
const start = (Date.now() - t0) / 1000; await p.evaluate(() => window.__play());
while (!(await p.evaluate(() => window.__ended === true))) { await p.evaluate(() => window.__resume()); await p.waitForTimeout(80); }
await p.waitForTimeout(4000); await ctx.close();
const f = fs.readdirSync(W + '/pipvid')[0]; fs.renameSync(W + '/pipvid/' + f, W + '/seller-term.webm');
fs.writeFileSync(W + '/seller-term.json', JSON.stringify({ start }));
console.log('seller terminal video; play starts at', start.toFixed(2), 's');
await b.close();
