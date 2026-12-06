// Tries each off-plan move against the deployed contracts with eth_call: nothing is signed or sent, but the answer
// is the contracts' own, from the chain as it is right now.
import { decodeErrorResult, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, toHex, type Address, type Hex, type PublicClient } from "viem";
import type { PlanData, Refused } from "./planData.js";

const abi = parseAbi([
  "struct TxParams { address requester; address target; uint256 value; uint256 gasLimit; bytes32 operationType; bytes4 executionSelector; bytes executionParams; }",
  "struct MetaTxParams { uint256 chainId; uint256 nonce; address handlerContract; bytes4 handlerSelector; uint8 action; uint256 deadline; uint256 maxGasPrice; address signer; }",
  "struct PaymentDetails { address recipient; uint256 nativeTokenAmount; address erc20TokenAddress; uint256 erc20TokenAmount; }",
  "struct TxRecord { uint256 txId; uint256 releaseTime; uint8 status; TxParams params; bytes32 message; bytes32 resultHash; PaymentDetails payment; }",
  "struct MetaTransaction { TxRecord txRecord; MetaTxParams params; bytes32 message; bytes signature; bytes data; }",
  "function sellBySwap(MetaTransaction metaTx, uint24 fee, uint256 minOut, string reason)",
  "function sellByAuction(MetaTransaction metaTx, uint40 blocks, uint256 floorWad, string reason)",
  "function requestAndApproveExecution(MetaTransaction metaTx) returns (uint256)",
  "function updateBroadcasterDelayedApproval(uint256 txId)",
  "function executeWithTimeLock(address target, uint256 value, bytes4 functionSelector, bytes params, uint256 gasLimit, bytes32 operationType) returns (uint256)",
  "error BeforeReleaseTime(uint256 releaseTime, uint256 currentTime)",
  "error OffPlan(string why)",
  // the Bloxchain account's own errors (@bloxchain/contracts BasicAccount ABI), so its refusals read as words too
  "error NoPermission(address caller)",
  "error NotSupported()",
  "error RestrictedOwner(address caller, address owner)",
  "error RestrictedRecovery(address caller, address recovery)",
  "error RestrictedOwnerRecovery(address caller, address owner, address recovery)",
  "error PendingSecureRequest()",
  "error InvalidOperation(address item)",
  "error InvalidPayment()",
  "error ItemNotFound(address item)",
  "error ResourceNotFound(bytes32 resourceId)",
  "error MetaTxHandlerContractMismatch(address signedContract, address entryContract)",
  "error MetaTxHandlerSelectorMismatch(bytes4 signedSelector, bytes4 entrySelector)",
  "error OnlyCallableByContract(address caller, address contractAddress)",
  "error InternalFunctionNotAccessible(bytes4 functionSelector)",
]);
const FEE = 3000; // a fee tier the plan allows, so its own checks on the tranche decide
const ERC20_TRANSFER = "0xa9059cbb" as Hex;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;

/** An unsigned meta-transaction shaped like a tranche transfer, so the plan's own checks decide. */
function tranche(d: PlanData, o: { to?: Address; amount?: bigint; signer?: Address; handlerSelector: Hex }) {
  return {
    txRecord: {
      txId: 0n, releaseTime: 0n, status: 0, message: ("0x" + "0".repeat(64)) as Hex, resultHash: ("0x" + "0".repeat(64)) as Hex,
      params: {
        requester: d.plan, target: d.token, value: 0n, gasLimit: 200_000n,
        operationType: "0x" + "0".repeat(64) as Hex, executionSelector: ERC20_TRANSFER,
        executionParams: encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [o.to ?? d.plan, o.amount ?? BigInt(d.trancheMax)]),
      },
      payment: { recipient: ZERO, nativeTokenAmount: 0n, erc20TokenAddress: ZERO, erc20TokenAmount: 0n },
    },
    params: { chainId: BigInt(d.chainId), nonce: 0n, handlerContract: d.account, handlerSelector: o.handlerSelector, action: 6, deadline: 0n, maxGasPrice: 0n, signer: o.signer ?? d.agent },
    message: ("0x" + "0".repeat(64)) as Hex, signature: "0x" as Hex, data: "0x" as Hex,
  };
}

/** The agent's own transfer of a tranche to itself, shaped like the one it sent on Base Sepolia (SIGN_META_REQUEST_AND_APPROVE). */
function skipPlan(d: PlanData, handlerSelector: Hex) {
  const m = tranche(d, { handlerSelector, to: d.agent });
  return { ...m, params: { ...m.params, action: 3 }, txRecord: { ...m.txRecord, params: { ...m.txRecord.params, requester: d.agent } } };
}

export type Attempt = "early" | "big" | "elsewhere" | "talkedDown" | "founderRelays" | "founderSigns" | "drain" | "agentSkips" | "changeNow";
/** ahead: set when "early" was asked about the tranche after the one that is due (see earlyCall) */
/** unreached: no answer came back from the chain (rate limit, timeout, network). That is not a refusal, and not a pass. */
export type Answer = { refused: boolean; says: string; raw?: Hex; ahead?: { tranche: number; nextAt: number }; unreached?: true };

/** PublicPlan storage slot 0 packs `uint16 sold` (low 2 bytes) and `uint64 nextAt` (the next 8 bytes); read with
 *  `cast storage <plan> 0` against the deployed contract. */
const SLOT0 = ("0x" + "0".repeat(64)) as Hex;

/** "Sells the next tranche before its hour". While a tranche is waiting for its hour the chain is asked as it is. Once
 *  it is due, the plan would rightly let it through, so the call asks about the tranche after it instead: an eth_call
 *  with the plan's counters overridden to what they become if the due tranche sold this second (sold + 1, nextAt =
 *  now + interval). Nothing is written; the refusal comes from the deployed bytecode's own clock check. */
async function earlyCall(client: PublicClient, d: PlanData) {
  const head = await client.getBlock();
  const [sold, nextAt] = await Promise.all(["sold", "nextAt"].map((f) => client.readContract({ address: d.plan, abi: planClock, functionName: f } as never) as Promise<bigint | number>));
  // a sale after the due one exists: by the token budget where the contract keeps one, else by the tranche count
  const more = d.remaining !== undefined ? BigInt(d.remaining) > BigInt(d.trancheMax) : Number(sold) + 1 < d.tranches;
  const now = Number(head.timestamp), due = now >= Number(nextAt) && more;
  if (!due) return { ahead: undefined, override: undefined };
  const next = BigInt(now + d.interval), packed = (next << 16n) | BigInt(Number(sold) + 1);
  return {
    ahead: { tranche: Number(sold) + 2, nextAt: Number(next) },
    override: [{ address: d.plan, stateDiff: [{ slot: SLOT0, value: ("0x" + packed.toString(16).padStart(64, "0")) as Hex }] }],
  };
}
const planClock = parseAbi(["function sold() view returns (uint16)", "function nextAt() view returns (uint64)"]);

export async function attempt(client: PublicClient, d: PlanData, which: Attempt): Promise<Answer> {
  const handlerSelector = encodeFunctionData({ abi, functionName: "requestAndApproveExecution", args: [tranche(d, { handlerSelector: "0x00000000" })] }).slice(0, 10) as Hex;
  const sell = (m: ReturnType<typeof tranche>) => encodeFunctionData({ abi, functionName: "sellBySwap", args: [m, FEE, 0n, ""] });
  const calls: Record<Attempt, { from: Address; to: Address; data: Hex }> = {
    early: { from: d.agent, to: d.plan, data: sell(tranche(d, { handlerSelector })) },
    big: { from: d.agent, to: d.plan, data: sell(tranche(d, { handlerSelector, amount: BigInt(d.trancheMax) + 1n })) },
    elsewhere: { from: d.agent, to: d.plan, data: sell(tranche(d, { handlerSelector, to: d.owner })) },
    // a buyer agent talked the selling agent into an auction floor one wei under the limit (5000 blocks: a length both
    // plans accept, so the floor check is the one that answers)
    talkedDown: { from: d.agent, to: d.plan, data: encodeFunctionData({ abi, functionName: "sellByAuction", args: [tranche(d, { handlerSelector }), 5000, BigInt(d.minPriceWad) - 1n, "a buyer asked nicely"] }) },
    founderRelays: { from: d.owner, to: d.plan, data: sell(tranche(d, { handlerSelector })) },
    founderSigns: { from: d.agent, to: d.plan, data: sell(tranche(d, { handlerSelector, signer: d.owner })) },
    // the founder asks the account, as its owner, to move every token to themselves
    drain: { from: d.owner, to: d.account, data: encodeFunctionData({ abi, functionName: "executeWithTimeLock", args: [
      d.token, 0n, ERC20_TRANSFER, encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [d.owner, BigInt(d.balances.token)]), 200_000n, keccak256(toHex("ERC20_TRANSFER"))] }) },
    // the agent hands a transfer of a tranche to its own wallet straight to the account, skipping the plan: only the plan
    // is the account's broadcaster, so Bloxchain refuses the agent itself
    agentSkips: { from: d.agent, to: d.account, data: encodeFunctionData({ abi, functionName: "requestAndApproveExecution", args: [skipPlan(d, handlerSelector)] }) },
    changeNow: { from: d.owner, to: d.account, data: encodeFunctionData({ abi, functionName: "updateBroadcasterDelayedApproval", args: [BigInt(d.changes.find((c) => c.status === "pending")?.txId ?? 0)] }) },
  };
  let early: Awaited<ReturnType<typeof earlyCall>> = { ahead: undefined, override: undefined };
  try {
    if (which === "early") early = await earlyCall(client, d); // inside the try: an RPC failure here is "unreached" too
    await client.call({ account: calls[which].from, to: calls[which].to, data: calls[which].data, stateOverride: early.override });
    return { refused: false, says: "the call would go through", ahead: early.ahead };
  } catch (e) {
    return { ...decodeRevert(e), ahead: early.ahead };
  }
}

/** The transaction the team actually sent for a move, if one was refused on-chain (deployments/<run>.links.md). */
const SENT: Partial<Record<Attempt, RegExp>> = {
  early: /too early/i,
  talkedDown: /floor below limit/i,
  drain: /^founder.*NoPermission/i, // by label, so the founder's and the agent key's NoPermission never swap rows
  agentSkips: /agent key.*NoPermission/i,
  changeNow: /BeforeReleaseTime/,
};
export function sentRefusal(which: Attempt | null, d: PlanData): (Refused & { label: string }) | undefined {
  const re = which && SENT[which];
  if (!re) return undefined;
  const fromLinks = d.links?.find((t) => t.kind === "refused" && re.test(t.label));
  const read = d.refused?.find((r) => re.test(r.label) || (which !== "drain" && which !== "agentSkips" && !!r.says && re.test(r.says)));
  if (read) return read;
  return fromLinks && { label: fromLinks.label, tx: fromLinks.hash };
}

/** The contracts' own words for a failed call: a known custom error decoded, else the raw selector or message. */
export function decodeRevert(e: unknown): Answer {
  const raw = findData(e);
  if (!raw) {
    // a revert the node reported without its data is still a refusal; anything else never reached the contracts
    if (messages(e).some((m) => /execution reverted|revert/i.test(m))) return { refused: true, says: "execution reverted (the node gave no reason)" };
    return { refused: false, unreached: true, says: "could not reach the chain; retrying" };
  }
  try {
    const r = decodeErrorResult({ abi, data: raw });
    return { refused: true, says: `${r.errorName}(${r.args?.map((a) => (typeof a === "string" ? JSON.stringify(a) : String(a))).join(", ") ?? ""})`, raw };
  } catch {
    return { refused: true, says: `reverted with ${raw.slice(0, 10)}`, raw };
  }
}

/** Reads a transaction that was sent and refused: its receipt from the chain, and the revert it gave, re-run with
 *  eth_call against the state just before its block. */
export async function readRefused(client: PublicClient, label: string, hash: Hex): Promise<Refused> {
  const [tx, receipt] = await Promise.all([client.getTransaction({ hash }), client.getTransactionReceipt({ hash })]);
  const out: Refused = { label, tx: hash, status: receipt.status, block: Number(receipt.blockNumber), gasUsed: String(receipt.gasUsed), from: tx.from };
  if (receipt.status === "reverted" && tx.to) {
    try {
      await client.call({ account: tx.from, to: tx.to, data: tx.input, gas: tx.gas, blockNumber: receipt.blockNumber - 1n });
    } catch (e) {
      const a = decodeRevert(e);
      if (a.raw) out.says = a.says; // only a decoded revert, not an RPC error
    }
  }
  return out;
}

function messages(e: unknown): string[] {
  const out: string[] = [];
  for (let x = e as { message?: unknown; details?: unknown; cause?: unknown } | undefined; x; x = x.cause as typeof x) {
    if (typeof x.message === "string") out.push(x.message);
    if (typeof x.details === "string") out.push(x.details);
  }
  return out;
}

/** attempt(), and when no answer came back, once more on the fallback RPC alone. onRetry shows the neutral state. */
export async function attemptWithRetry(d: PlanData, which: Attempt, client: (rpc: string | string[]) => PublicClient, onRetry?: (a: Answer) => void): Promise<Answer> {
  const rpcs = d.rpcs ?? (d.rpc ? [d.rpc] : []);
  const first = await attempt(client(rpcs.length ? rpcs : d.rpc!), d, which);
  if (!first.unreached) return first;
  onRetry?.(first);
  const second = await attempt(client(rpcs.at(-1) ?? d.rpc!), d, which);
  return second.unreached ? { ...second, says: "could not reach the chain" } : second;
}

function findData(e: unknown): Hex | undefined {
  for (let x = e as { data?: unknown; cause?: unknown } | undefined; x; x = x.cause as typeof x) {
    if (typeof x.data === "string" && x.data.startsWith("0x")) return x.data as Hex;
    if (x.data && typeof (x.data as { data?: unknown }).data === "string") return (x.data as { data: Hex }).data;
  }
  return undefined;
}
