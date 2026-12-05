import {
  EngineBlox,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GuardController,
  MetaTransactionBuilder,
  MetaTransactionSigner,
  TxAction,
} from "@bloxchain/sdk";
import { encodeAbiParameters, keccak256, parseEther, parseAbi, parseEventLogs, toHex, type Address, type Hex, type PublicClient } from "viem";
import { planAbi, scanLogs, type Chain } from "./chain.js";
import type { Config } from "./config.js";

// our own operation type for "move the plan's token out of the account"; PlanSetup.sol grants the agent this and nothing else
const ERC20_TRANSFER_OP = keccak256(toHex("ERC20_TRANSFER"));
const erc20Abi = parseAbi(["function balanceOf(address) view returns (uint256)", "function symbol() view returns (string)"]);

/** AMOUNT (whole tokens, optional): sell less than the plan's tranche size, e.g. little enough for a swap to pass the
 * impact gate. The plan accepts any amount up to trancheMax; a smaller sale still uses up one of the plan's tranches. */
export function amountCap(env: NodeJS.ProcessEnv = process.env) {
  if (!env.AMOUNT) return 0n;
  const a = parseEther(env.AMOUNT);
  if (a <= 0n) throw new Error("AMOUNT must be a positive number of tokens");
  return a;
}

/** What the next tranche sells: the plan's tranche size, or less when the account holds less or AMOUNT asks for less.
 * AMOUNT_TRANCHE (1-based, optional) limits AMOUNT to that one tranche, so a running agent sells the others in full. */
export function trancheAmount(p: { balance: bigint; trancheMax: bigint; sold: number }, cap = amountCap(), only = Number(process.env.AMOUNT_TRANCHE || 0)) {
  let a = p.balance < p.trancheMax ? p.balance : p.trancheMax;
  if (cap > 0n && cap < a && (!only || p.sold + 1 === only)) a = cap;
  return a;
}

export async function readPlan(c: Chain, cfg: Config) {
  const { plan, account, token } = cfg.deployment;
  const read = <T>(functionName: string) => c.pub.readContract({ address: plan, abi: planAbi, functionName }) as Promise<T>;
  const [sold, tranches, nextAt, interval, trancheMax, minPriceWad, balance, symbol, block] = await Promise.all([
    read<number>("sold"),
    read<number>("tranches"),
    read<bigint>("nextAt"),
    read<number>("interval"),
    read<bigint>("trancheMax"),
    read<bigint>("minPriceWad"),
    c.pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
    c.pub.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
    c.pub.getBlock(),
  ]);
  return { sold, tranches, nextAt, interval, trancheMax, minPriceWad, balance, symbol, now: block.timestamp, blockNumber: block.number };
}

/** The agent's signature on "move `amount` of the token from the account to the plan" (a Bloxchain meta-tx).
 * The account builds the record and its EIP-712 digest on-chain (the SDK wraps those views); the agent signs the digest. */
export async function signTranche(c: Chain, cfg: Config, amount: bigint) {
  const { account, token, plan } = cfg.deployment;
  const pub = c.pub as PublicClient;
  const params = await new GuardController(pub, c.wallet, account, cfg.net.chain).createMetaTxParams(
    account,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
    TxAction.SIGN_META_REQUEST_AND_APPROVE,
    3600n, // valid for an hour from the block it is built in
    0n,
    c.signer.address,
  );
  const transfer = MetaTransactionBuilder.createTxParams(
    c.signer.address,
    token,
    0n,
    0n,
    ERC20_TRANSFER_OP,
    EngineBlox.ERC20_TRANSFER_SELECTOR,
    encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [plan, amount]),
  );
  return new MetaTransactionSigner(pub, c.wallet, account, cfg.net.chain).createSignedMetaTransactionForNew(transfer, params, c.signer.address, cfg.agentPk);
}

/** The agent's minimum out for a swap: the quote less the allowed slippage. The plan builds the swap itself and also
 * holds it to the limit price, so this can only ask for more, never route tokens anywhere. */
export function swapMinOut(quoteOut: bigint, slippageBps: number) {
  return (quoteOut * BigInt(10_000 - slippageBps)) / 10_000n;
}

export async function sellBySwap(c: Chain, cfg: Config, amount: bigint, fee: number, quoteOut: bigint, reason: string) {
  const metaTx = await signTranche(c, cfg, amount);
  const hash = await c.wallet.writeContract({
    address: cfg.deployment.plan,
    abi: planAbi,
    functionName: "sellBySwap",
    args: [metaTx, fee, swapMinOut(quoteOut, cfg.slippageBps), reason],
  });
  return c.pub.waitForTransactionReceipt({ hash });
}

/** `floorWad` is the agent's floor; the plan refuses anything below its limit price. */
export async function sellByAuction(c: Chain, cfg: Config, amount: bigint, blocks: number, floorWad: bigint, reason: string) {
  const metaTx = await signTranche(c, cfg, amount);
  const hash = await c.wallet.writeContract({
    address: cfg.deployment.plan,
    abi: planAbi,
    functionName: "sellByAuction",
    args: [metaTx, blocks, floorWad, reason],
  });
  return c.pub.waitForTransactionReceipt({ hash });
}

/** Every sale the plan has made, with the agent's published reason, oldest first. */
export async function history(c: Chain, cfg: Config) {
  const latest = await c.pub.getBlockNumber();
  const logs = await scanLogs(c, `history:${cfg.deployment.plan}`, (client, fromBlock, toBlock) => client.getLogs({ address: cfg.deployment.plan, fromBlock, toBlock }), BigInt(cfg.deployment.deployBlock), latest);
  return parseEventLogs({ abi: planAbi, logs }) as unknown as { eventName: string; args: Record<string, unknown>; transactionHash: Hex; blockNumber: bigint }[];
}

/** Settles every auction that has ended and not been settled; anyone may do this. */
export async function settleEnded(c: Chain, cfg: Config) {
  const events = await history(c, cfg);
  const settled = new Set(events.filter((e) => e.eventName === "AuctionSettled").map((e) => (e.args.auction as Address).toLowerCase()));
  const block = await c.pub.getBlockNumber();
  const done: Address[] = [];
  for (const e of events) {
    if (e.eventName !== "TrancheAuctioned") continue;
    const auction = e.args.auction as Address;
    if (settled.has(auction.toLowerCase()) || block <= (e.args.endBlock as bigint)) continue;
    const hash = await c.wallet.writeContract({ address: cfg.deployment.plan, abi: planAbi, functionName: "settle", args: [auction] });
    await c.pub.waitForTransactionReceipt({ hash });
    done.push(auction);
  }
  return done;
}
