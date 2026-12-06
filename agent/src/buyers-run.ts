// The demo buyers: `buyers` runs each persona once (for a cron job); `buyers watch` keeps going.
// A failed pass (an RPC that rate-limits or is down) is logged and the loop goes on, with longer pauses after a 429.
import { runBuyers } from "./buyers.js";
import { isRateLimit } from "./chain.js";
import { loadConfig } from "./config.js";
import { txLogStatus } from "./txlog.js";

const every = Number(process.env.TICK_SECONDS || 60) * 1000;
const watch = process.argv[2] === "watch";
{
  const cfg = loadConfig();
  console.log(`buyers on ${cfg.name}: ${txLogStatus(cfg)}`);
}
for (let slow = 1; ; ) {
  try {
    await runBuyers();
    slow = 1;
  } catch (e) {
    const msg = (e as Error).message;
    console.error(`${new Date().toISOString()} buyers: ${msg.split("\n")[0]}`);
    if (!watch) process.exitCode = 1;
    slow = isRateLimit(msg) ? Math.min(slow * 2, 16) : 1;
  }
  if (!watch) break;
  await new Promise((r) => setTimeout(r, every * slow));
}
