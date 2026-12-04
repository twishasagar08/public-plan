import { readFileSync } from "node:fs";
import { createPublicClient, http, type PublicClient } from "viem";
import { attempt, type Attempt } from "../src/lib/simulate";
const d = JSON.parse(readFileSync(new URL("../public/data/fork.json", import.meta.url), "utf8"));
const c = createPublicClient({ transport: http(process.env.RPC ?? "http://127.0.0.1:8545") }) as PublicClient;
for (const w of ["early", "big", "elsewhere", "founderRelays", "founderSigns", "drain", "changeNow"] as Attempt[]) console.log(w.padEnd(14), JSON.stringify(await attempt(c, d, w)));
