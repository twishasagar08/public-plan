// An operator probe, not a model decision, sent with the agent's own key as a real transaction so the refusal is on
// the explorer. PROBE=floor (default): an auction whose floor is one wei under the plan's limit price.
// PROBE=early: a valid auction for the next tranche before it is due (the plan's nextAt).
// It first replays the call with eth_call and requires the plan's OffPlan("floor below limit"); only then it sends,
// with a fixed gas limit (estimation would refuse to send a call that reverts).
import { BaseError, ContractFunctionRevertedError } from "viem";
import { assertChain, connect, planAbi } from "../src/chain.js";
import { loadConfig } from "../src/config.js";
import { AUCTION_BLOCKS } from "../src/decide.js";
import { readPlan, signTranche, trancheAmount } from "../src/plan.js";
import { confirmed, setTxHeader } from "../src/txlog.js";

const cfg = loadConfig();
const c = connect(cfg);
await assertChain(c, cfg);
const p = await readPlan(c, cfg);
const metaTx = await signTranche(c, cfg, trancheAmount(p)); // within what the plan has left, so only the probed rule refuses
const early = process.env.PROBE === "early";
const want = early ? "too early" : "floor below limit";
const floorWad = early ? p.minPriceWad : p.minPriceWad - 1n;
const reason = early ? "operator probe: the next tranche before it is due; the plan must refuse"
  : "operator probe: floor one wei under the plan's limit price; the plan must refuse";
const args = [metaTx, AUCTION_BLOCKS[0], floorWad, reason] as const; // a valid length, so only the probed rule can refuse

try {
  await c.pub.simulateContract({ address: cfg.deployment.plan, abi: planAbi, functionName: "sellByAuction", args, account: c.signer });
  throw new Error(`the plan accepted the probe (${want}); not sending`);
} catch (e) {
  const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  const data = rev instanceof ContractFunctionRevertedError ? rev.data : undefined;
  if (data?.errorName !== "OffPlan" || data.args?.[0] !== want) throw e;
  console.log(`eth_call: reverts with OffPlan("${data.args[0]}")`);
}
const gas = 600_000n;
const hash = await c.wallet.writeContract({ address: cfg.deployment.plan, abi: planAbi, functionName: "sellByAuction", args, gas });
setTxHeader(`Operator probes with the agent key on ${cfg.name} (not model decisions)`);
const r = await confirmed(c, cfg, early ? "agentTooEarly" : "agentFloorBelowLimit",
  early ? `the agent key asks for tranche ${p.sold + 1} before it is due (OffPlan "too early"; operator probe, not a model decision)`
    : `the agent key asks for an auction floor one wei under the limit price (OffPlan "floor below limit"; operator probe, not a model decision)`, hash);
console.log(`sent: status ${r.status}, gas used ${r.gasUsed} of ${gas}, block ${r.blockNumber}`);
console.log(`${cfg.net.explorer}/tx/${hash}`);
if (r.status !== "reverted" || r.gasUsed >= gas) process.exit(1);
