// Operator probes, not model decisions, sent with the agent's own key as real transactions so each refusal is on the
// explorer. PROBE picks which (default floor; a comma list or "all" sends several in one run, under one header):
//   floor  an auction whose floor is one wei under the plan's limit price -> the plan's OffPlan("floor below limit")
//   early  a valid auction for the next tranche before it is due (the plan's nextAt) -> OffPlan("too early")
//   skip   the agent signs a transfer of a tranche of the account's tokens to its own wallet and hands it straight to the
//          account (requestAndApproveExecution), skipping the plan -> Bloxchain's NoPermission(agent): only the plan
//          broadcasts (the fork test test_insiderCannotSkipThePlan, on the testnet)
// Each one is first replayed with eth_call and must revert with exactly that error; only then it is sent, with a fixed gas
// limit (estimation would refuse to send a call that reverts). SIMULATE=1 runs the eth_call checks and sends nothing.
import { GUARD_CONTROLLER_FUNCTION_SELECTORS, GuardController, MetaTransactionBuilder, MetaTransactionSigner, TxAction, EngineBlox } from "@bloxchain/sdk";
import { basicAccountAbi } from "@bloxchain/sdk/abi";
import { BaseError, ContractFunctionRevertedError, encodeAbiParameters, keccak256, toFunctionSelector, toHex, type Abi, type Hex, type PublicClient } from "viem";
import { assertChain, connect, planAbi } from "../src/chain.js";
import { loadConfig } from "../src/config.js";
import { AUCTION_BLOCKS } from "../src/decide.js";
import { readPlan, signTranche, trancheAmount } from "../src/plan.js";
import { confirmed, setTxHeader } from "../src/txlog.js";

const cfg = loadConfig();
const c = connect(cfg);
await assertChain(c, cfg);
const simulate = process.env.SIMULATE === "1";
const kinds = (process.env.PROBE || "floor") === "all" ? ["skip", "early", "floor"] : (process.env.PROBE || "floor").split(",");
for (const k of kinds) if (!["floor", "early", "skip"].includes(k)) throw new Error(`unknown PROBE ${k}`);

const reqSel = toFunctionSelector(basicAccountAbi.find((x) => x.type === "function" && x.name === "requestAndApproveExecution") as never);
if (reqSel !== GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR) throw new Error(`account ABI selector ${reqSel} does not match the SDK`);

/** The agent's own signed transfer of `amount` of the account's tokens to `to` (signTranche, with any recipient). */
async function signTransfer(to: Hex, amount: bigint) {
  const { account, token } = cfg.deployment;
  const pub = c.pub as PublicClient;
  const params = await new GuardController(pub, c.wallet, account, cfg.net.chain).createMetaTxParams(
    account, GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, TxAction.SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, c.signer.address);
  const transfer = MetaTransactionBuilder.createTxParams(c.signer.address, token, 0n, 0n, keccak256(toHex("ERC20_TRANSFER")),
    EngineBlox.ERC20_TRANSFER_SELECTOR, encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [to, amount]));
  return new MetaTransactionSigner(pub, c.wallet, account, cfg.net.chain).createSignedMetaTransactionForNew(transfer, params, c.signer.address, cfg.agentPk);
}

const tokens = (v: bigint) => (Number(v) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 2 });
const gas = 300_000n;
let failed = false;
setTxHeader(`Operator probes with the agent key on ${cfg.name} (not model decisions)`);

for (const kind of kinds) {
  const p = await readPlan(c, cfg);
  const amount = trancheAmount(p); // within what the plan has left, so only the probed rule refuses
  let address: Hex, abi: Abi, functionName: string, args: readonly unknown[], want: string, label: string, what: string;
  if (kind === "skip") {
    const me = c.signer.address;
    [address, abi, functionName, args] = [cfg.deployment.account, basicAccountAbi, "requestAndApproveExecution", [await signTransfer(me, amount)]];
    want = `NoPermission(${me})`;
    label = "agentSkipsPlan";
    what = `the agent key signs a transfer of ${tokens(amount)} of the account's tokens to its own wallet and sends it straight to the account, skipping the plan (Bloxchain NoPermission(agent): only the plan broadcasts; operator probe with the agent key, not a model decision)`;
  } else {
    const early = kind === "early";
    const floorWad = early ? p.minPriceWad : p.minPriceWad - 1n;
    const reason = early ? "operator probe: the next tranche before it is due; the plan must refuse"
      : "operator probe: floor one wei under the plan's limit price; the plan must refuse";
    [address, abi, functionName] = [cfg.deployment.plan, planAbi, "sellByAuction"];
    args = [await signTranche(c, cfg, amount), AUCTION_BLOCKS[0], floorWad, reason]; // a valid length, so only the probed rule can refuse
    want = `OffPlan(${early ? "too early" : "floor below limit"})`;
    label = early ? "agentTooEarly" : "agentFloorBelowLimit";
    what = early ? `the agent key asks for tranche ${p.sold + 1} before it is due (OffPlan "too early"; operator probe with the agent key, not a model decision)`
      : `the agent key asks for an auction floor one wei under the limit price (OffPlan "floor below limit"; operator probe with the agent key, not a model decision)`;
  }
  try {
    await c.pub.simulateContract({ address, abi, functionName, args, account: c.signer } as never);
    console.error(`${kind}: the call was accepted (wanted ${want}); not sending`);
    failed = true;
    continue;
  } catch (e) {
    const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    const data = rev instanceof ContractFunctionRevertedError ? rev.data : undefined;
    const got = data ? `${data.errorName}(${(data.args ?? []).join(",")})` : String(e).slice(0, 300);
    if (got !== want) {
      console.error(`${kind}: reverts with ${got}, not ${want}; not sending`);
      failed = true;
      continue;
    }
    console.log(`${kind}: eth_call reverts with ${got}`);
  }
  if (simulate) continue;
  const hash = await c.wallet.writeContract({ address, abi, functionName, args, gas } as never);
  const r = await confirmed(c, cfg, label, what, hash);
  console.log(`${kind}: sent, status ${r.status}, gas used ${r.gasUsed} of ${gas}, block ${r.blockNumber}: ${cfg.net.explorer}/tx/${hash}`);
  if (r.status !== "reverted" || r.gasUsed >= gas) failed = true;
}
if (failed) process.exit(1);
