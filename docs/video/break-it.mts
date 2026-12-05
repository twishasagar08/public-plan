// Prints the calldata and the contracts' own answer (eth_call) for off-plan moves against a plan on a fork, using the
// site's own "try to break it" encoder (web/src/lib/simulate.ts). break-it.sh then sends each one as a real transaction.
// Run from agent/: npx tsx ../docs/video/break-it.mts <plan> <deployBlock> <move>...
import { baseClient, readPlanData } from "../../web/src/lib/planData.ts";
import { attempt, type Attempt } from "../../web/src/lib/simulate.ts";

const [plan, deployBlock, ...moves] = process.argv.slice(2);
const client = baseClient(process.env.RPC_URL ?? "http://127.0.0.1:8545");
const d = await readPlanData(client, plan as `0x${string}`, Number(deployBlock), "fork");
for (const m of moves) {
  let call: { account?: unknown; to?: string; data?: string } = {};
  const spy = new Proxy(client, { get: (t, k) => (k === "call" ? (args: typeof call) => { call = args; return t.call(args as never); } : (t as never)[k]) });
  const a = await attempt(spy as never, d, m as Attempt);
  const from = typeof call.account === "string" ? call.account : (call.account as { address: string }).address;
  console.log(JSON.stringify({ move: m, from, to: call.to, data: call.data, refused: a.refused, says: a.says }));
}
