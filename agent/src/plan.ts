import {
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  parseAbi,
  parseEventLogs,
  toFunctionSelector,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { sign } from "viem/accounts";
import { accountAbi, planAbi, type Chain } from "./chain.js";
import { BASE, type Config } from "./config.js";

const META_TUPLE =
  "(((uint256,uint256,uint8,(address,address,uint256,uint256,bytes32,bytes4,bytes),bytes32,bytes32,(address,uint256,address,uint256)),(uint256,uint256,address,bytes4,uint8,uint256,uint256,address),bytes32,bytes,bytes))";
const REQUEST_AND_APPROVE_EXECUTION = toFunctionSelector(`requestAndApproveExecution${META_TUPLE}`);
const ERC20_TRANSFER_OP = keccak256(toHex("ERC20_TRANSFER"));
const SIGN_META_REQUEST_AND_APPROVE = 3;
const erc20Abi = parseAbi(["function balanceOf(address) view returns (uint256)", "function symbol() view returns (string)"]);
const routerAbi = parseAbi([
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)",
]);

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

/** The agent's signature on "move `amount` of the token from the account to the plan" (a Bloxchain meta-tx). */
export async function signTranche(c: Chain, cfg: Config, amount: bigint) {
  const { account, token, plan } = cfg.deployment;
  const params = await c.pub.readContract({
    address: account,
    abi: accountAbi,
    functionName: "createMetaTxParams",
    args: [account, REQUEST_AND_APPROVE_EXECUTION, SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, c.signer.address],
  });
  const metaTx = (await c.pub.readContract({
    address: account,
    abi: accountAbi,
    functionName: "generateUnsignedMetaTransactionForNew",
    args: [
      c.signer.address,
      token,
      0n,
      0n,
      ERC20_TRANSFER_OP,
      "0xa9059cbb",
      encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [plan, amount]),
      params,
    ],
  })) as { message: Hex; signature: Hex };
  metaTx.signature = await sign({ hash: metaTx.message, privateKey: cfg.agentPk, to: "hex" });
  return metaTx;
}

export async function sellBySwap(c: Chain, cfg: Config, amount: bigint, fee: number, quoteOut: bigint, minPriceWad: bigint, reason: string) {
  const slippageFloor = (quoteOut * BigInt(10_000 - cfg.slippageBps)) / 10_000n;
  const limitFloor = (amount * minPriceWad) / 10n ** 18n;
  const routerData = encodeFunctionData({
    abi: routerAbi,
    functionName: "exactInputSingle",
    args: [
      {
        tokenIn: cfg.deployment.token,
        tokenOut: BASE.weth,
        fee,
        recipient: cfg.deployment.account, // proceeds go straight to the account
        amountIn: amount,
        amountOutMinimum: slippageFloor > limitFloor ? slippageFloor : limitFloor,
        sqrtPriceLimitX96: 0n,
      },
    ],
  });
  const metaTx = await signTranche(c, cfg, amount);
  const hash = await c.wallet.writeContract({
    address: cfg.deployment.plan,
    abi: planAbi,
    functionName: "sellBySwap",
    args: [metaTx, BASE.swapRouter, routerData, reason],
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
  const logs = await c.pub.getLogs({ address: cfg.deployment.plan, fromBlock: BigInt(cfg.deployment.deployBlock) });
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
