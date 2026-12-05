// The demo buyers: `buyers` runs each persona once (for a cron job); `buyers watch` keeps going.
import { runBuyers } from "./buyers.js";

const every = Number(process.env.TICK_SECONDS ?? 60) * 1000;
do {
  await runBuyers();
  if (process.argv[2] === "watch") await new Promise((r) => setTimeout(r, every));
} while (process.argv[2] === "watch");
