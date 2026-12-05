// An operator probe, not a model decision: the agent's own key asks the plan for an auction whose floor is one wei
// under the plan's limit price, sent as a real transaction so the refusal is on the explorer.
// It first replays the call with eth_call and requires the plan's OffPlan("floor below limit"); only then it sends,
// with a fixed gas limit (estimation would refuse to send a call that reverts).
import { BaseError, ContractFunctionRevertedError } from "viem";
import { assertChain, connect, planAbi } from "../src/chain.js";
import { loadConfig } from "../src/config.js";
import { readPlan, signTranche } from "../src/plan.js";

const cfg = loadConfig();
const c = connect(cfg);
await assertChain(c, cfg);
const p = await readPlan(c, cfg);
const metaTx = await signTranche(c, cfg, p.trancheMax);
const floorWad = p.minPriceWad - 1n;
const reason = "operator probe: floor one wei under the plan's limit price; the plan must refuse";
const args = [metaTx, 500, floorWad, reason] as const;

try {
  await c.pub.simulateContract({ address: cfg.deployment.plan, abi: planAbi, functionName: "sellByAuction", args, account: c.signer });
  throw new Error("the plan accepted a floor under its limit price; not sending");
} catch (e) {
  const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  const data = rev instanceof ContractFunctionRevertedError ? rev.data : undefined;
  if (data?.errorName !== "OffPlan" || data.args?.[0] !== "floor below limit") throw e;
  console.log(`eth_call: reverts with OffPlan("${data.args[0]}")`);
}
const gas = 600_000n;
const hash = await c.wallet.writeContract({ address: cfg.deployment.plan, abi: planAbi, functionName: "sellByAuction", args, gas });
const r = await c.pub.waitForTransactionReceipt({ hash });
console.log(`sent: status ${r.status}, gas used ${r.gasUsed} of ${gas}, block ${r.blockNumber}`);
console.log(`${cfg.net.explorer}/tx/${hash}`);
if (r.status !== "reverted" || r.gasUsed >= gas) process.exit(1);
