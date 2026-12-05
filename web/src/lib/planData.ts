// Reads a Public Plan from Base: the plan's terms, every sale with the agent's published reason, and every plan
// change waiting out its cooling-off. Plain viem, so the site (live) and the agent's snapshot script share it.
import { createPublicClient, getAddress, http, keccak256, parseAbi, parseAbiItem, toHex, type Address, type Hex, type PublicClient } from "viem";
import { base } from "viem/chains";
import type { Governance } from "./governance.js";

export const planAbi = parseAbi([
  "function account() view returns (address)",
  "function token() view returns (address)",
  "function agent() view returns (address)",
  "function start() view returns (uint64)",
  "function interval() view returns (uint32)",
  "function tranches() view returns (uint16)",
  "function trancheMax() view returns (uint128)",
  "function minPriceWad() view returns (uint256)",
  "function sold() view returns (uint16)",
  "function nextAt() view returns (uint64)",
  "event TrancheSwapped(uint16 indexed index, uint256 amount, uint256 proceeds, address router, string reason)",
  "event TrancheAuctioned(uint16 indexed index, uint256 amount, address auction, uint256 floorPriceQ96, uint64 endBlock, string reason)",
  "event AuctionSettled(address indexed auction, uint256 proceeds, uint256 unsold)",
  "event Posted(address indexed from, uint16 indexed tranche, uint128 amount, uint256 priceWad, string text)",
]);
const bidSubmitted = parseAbiItem("event BidSubmitted(uint256 indexed id, address indexed owner, uint256 price, uint128 amount)");

const accountAbi = parseAbi([
  "function owner() view returns (address)",
  "function getBroadcasters() view returns (address[])",
  "function getTimeLockPeriodSec() view returns (uint256)",
]);
const erc20Abi = parseAbi(["function balanceOf(address) view returns (uint256)", "function symbol() view returns (string)"]);
const WETH = "0x4200000000000000000000000000000000000006" as Address;

// Bloxchain logs every request and its outcome on the account itself; these are what the public watches.
const txEvent = parseAbiItem(
  "event TransactionEvent(uint256 indexed txId, bytes4 indexed functionHash, uint8 status, address indexed requester, address target, bytes32 operationType, bytes32 resultHash)",
);
const componentEvent = parseAbiItem("event ComponentEvent(bytes4 indexed functionSelector, bytes data)");
const BROADCASTER_UPDATE = keccak256(toHex("BROADCASTER_UPDATE"));
const UPDATE_BROADCASTER_REQUEST = "0x" + keccak256(toHex("updateBroadcasterRequest(address,address)")).slice(2, 10);
const STATUS = ["undefined", "pending", "executing", "paying", "cancelled", "completed", "failed"] as const;

export type Sale = {
  index: number;
  kind: "swap" | "auction";
  amount: string; // token wei, as decimal strings so the JSON snapshot stays exact
  proceeds: string | null; // ETH wei reaching the account; null while an auction runs
  unsold: string | null;
  auction: Address | null;
  endBlock: number | null;
  floorWad?: string; // auctions: the floor the agent set, in wei per 1e18 tokens
  reason: string;
  tx: Hex;
  settleTx: Hex | null;
  time: number;
};

/** One post in a tranche's public book: buyers' offers and answers, the agent's questions and verdicts. */
export type BookPost = { tranche: number; from: Address; amount: string; priceWad: string; text: string; time: number; tx: Hex };
/** A bid placed in one of the plan's auctions; price is the CCA's Q96 price. */
export type Bid = { auction: Address; owner: Address; price: string; amount: string; tx: Hex };

export type Change = {
  txId: number;
  from: Address;
  to: Address;
  requestedAt: number;
  releaseAt: number;
  status: (typeof STATUS)[number];
  resolvedAt: number | null; // when it completed or was cancelled
  adoption: boolean; // the setup key handing the account to the first plan
  tx: Hex;
};

export type PlanData = {
  source: "live" | "recorded";
  fork?: boolean; // live, but read from a fork of Base: no Basescan pages
  label: string;
  chainId: number;
  plan: Address;
  account: Address;
  token: Address;
  symbol: string;
  agent: Address;
  owner: Address;
  broadcaster: Address;
  start: number;
  interval: number;
  tranches: number;
  sold: number;
  trancheMax: string;
  minPriceWad: string;
  nextAt: number;
  coolingOffSec: number;
  balances: { token: string; eth: string; weth: string };
  sales: Sale[];
  changes: Change[];
  posts: BookPost[];
  bids: Bid[];
  now: number;
  block: number;
  rpc?: string; // set when read live, so pages can ask the chain more questions
  attempts?: Record<string, { refused: boolean; says: string }>; // recorded answers to off-plan moves
  personas?: Record<string, string>; // lower-case address -> name of one of our own demo buyer agents
  snapshot?: string; // path of the recorded run's JSON, when the site shows one
  books?: string; // file prefix of the desk transcripts under /data/books, when this run has them
  governance?: Governance; // the Bloxchain account's roles, guard whitelist and pending operations, read with @bloxchain/sdk
};

export function baseClient(rpc = "https://mainnet.base.org"): PublicClient {
  return createPublicClient({ chain: base, transport: http(rpc) }) as PublicClient;
}

/** Logs in parallel chunks: public RPCs cap the block range of eth_getLogs. */
async function logsFrom<T>(fromBlock: bigint, toBlock: bigint, get: (from: bigint, to: bigint) => Promise<T[]>, step = 9_000n) {
  const ranges: [bigint, bigint][] = [];
  for (let b = fromBlock; b <= toBlock; b += step + 1n) ranges.push([b, b + step < toBlock ? b + step : toBlock]);
  return (await Promise.all(ranges.map(([a, b]) => get(a, b)))).flat();
}

export async function readPlanData(client: PublicClient, plan: Address, deployBlock: number, label = "live on Base"): Promise<PlanData> {
  const r = <T>(functionName: string) => client.readContract({ address: plan, abi: planAbi, functionName } as never) as Promise<T>;
  const [account, token, agent, start, interval, tranches, trancheMax, minPriceWad, sold, nextAt, head] = await Promise.all([
    r<Address>("account"), r<Address>("token"), r<Address>("agent"), r<bigint>("start"), r<number>("interval"), r<number>("tranches"),
    r<bigint>("trancheMax"), r<bigint>("minPriceWad"), r<number>("sold"), r<bigint>("nextAt"), client.getBlock(),
  ]);
  const acct = <T>(functionName: string) => client.readContract({ address: account, abi: accountAbi, functionName } as never) as Promise<T>;
  const [owner, broadcasters, coolingOff, symbol, tokenBal, ethBal, wethBal] = await Promise.all([
    acct<Address>("owner"), acct<Address[]>("getBroadcasters"), acct<bigint>("getTimeLockPeriodSec"),
    client.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
    client.getBalance({ address: account }),
    client.readContract({ address: WETH, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
  ]);

  const from = BigInt(deployBlock);
  const planLogs = await logsFrom(from, head.number, (a, b) => client.getContractEvents({ address: plan, abi: planAbi, fromBlock: a, toBlock: b }));
  const times = new Map<bigint, number>();
  const timeOf = async (bn: bigint) => {
    if (!times.has(bn)) times.set(bn, Number((await client.getBlock({ blockNumber: bn })).timestamp));
    return times.get(bn)!;
  };

  const sales: Sale[] = [];
  const posts: BookPost[] = [];
  for (const l of planLogs as unknown as { eventName: string; args: Record<string, unknown>; transactionHash: Hex; blockNumber: bigint }[]) {
    const a = l.args;
    if (l.eventName === "TrancheSwapped" || l.eventName === "TrancheAuctioned") {
      const swap = l.eventName === "TrancheSwapped";
      sales.push({
        index: Number(a.index),
        kind: swap ? "swap" : "auction",
        amount: String(a.amount),
        proceeds: swap ? String(a.proceeds) : null,
        unsold: swap ? "0" : null,
        auction: swap ? null : (a.auction as Address),
        endBlock: swap ? null : Number(a.endBlock),
        ...(swap ? {} : { floorWad: String(((a.floorPriceQ96 as bigint) * 10n ** 18n) >> 96n) }),
        reason: String(a.reason),
        tx: l.transactionHash,
        settleTx: null,
        time: await timeOf(l.blockNumber),
      });
    } else if (l.eventName === "Posted") {
      posts.push({ tranche: Number(a.tranche), from: a.from as Address, amount: String(a.amount), priceWad: String(a.priceWad), text: String(a.text), time: await timeOf(l.blockNumber), tx: l.transactionHash });
    } else if (l.eventName === "AuctionSettled") {
      const s = sales.find((x) => x.auction?.toLowerCase() === (a.auction as string).toLowerCase());
      if (s) Object.assign(s, { proceeds: String(a.proceeds), unsold: String(a.unsold), settleTx: l.transactionHash });
    }
  }

  const bids: Bid[] = [];
  for (const sale of sales.filter((x) => x.auction)) {
    const logs = await logsFrom(from, head.number, (a, b) => client.getLogs({ address: sale.auction!, event: bidSubmitted, fromBlock: a, toBlock: b }));
    for (const l of logs) bids.push({ auction: sale.auction!, owner: l.args.owner as Address, price: String(l.args.price), amount: String(l.args.amount), tx: l.transactionHash });
  }

  // plan changes: the request's ComponentEvent carries (current, proposed); TransactionEvents carry the status
  const accountLogs = await logsFrom(from, head.number, (a, b) => client.getLogs({ address: account, events: [componentEvent, txEvent], fromBlock: a, toBlock: b }));
  const requests = accountLogs.filter((l) => l.eventName === "ComponentEvent" && l.args.functionSelector === UPDATE_BROADCASTER_REQUEST);
  const statuses = accountLogs.filter((l) => l.eventName === "TransactionEvent");
  const changes: Change[] = [];
  for (const req of requests) {
    const ev = statuses.filter((s) => s.transactionHash === req.transactionHash && s.args.operationType === BROADCASTER_UPDATE)[0];
    if (!ev) continue;
    const txId = Number(ev.args.txId);
    const last = statuses.filter((s) => Number(s.args.txId) === txId).at(-1)!;
    const status = STATUS[Number(last.args.status)] ?? "undefined";
    const data = (req.args as { data: Hex }).data;
    const requestedAt = await timeOf(req.blockNumber);
    const fromAddr = getAddress("0x" + data.slice(26, 66));
    changes.push({
      txId,
      from: fromAddr,
      to: getAddress("0x" + data.slice(90, 130)),
      requestedAt,
      releaseAt: requestedAt + Number(coolingOff),
      status,
      resolvedAt: status === "completed" || status === "cancelled" ? await timeOf(last.blockNumber) : null,
      adoption: changes.length === 0 && fromAddr !== plan, // the first change hands the account from the setup key to its plan
      tx: req.transactionHash,
    });
  }

  return {
    source: "live",
    label,
    chainId: 8453,
    plan, account, token, symbol, agent, owner,
    broadcaster: broadcasters[0],
    start: Number(start),
    interval,
    tranches,
    sold,
    trancheMax: String(trancheMax),
    minPriceWad: String(minPriceWad),
    nextAt: Number(nextAt),
    coolingOffSec: Number(coolingOff),
    balances: { token: String(tokenBal), eth: String(ethBal), weth: String(wethBal) },
    sales,
    changes,
    posts,
    bids,
    now: Number(head.timestamp),
    block: Number(head.number),
  };
}

/** True only for the real Base mainnet deployment, whose transactions have Basescan pages. */
export const onBase = (d: { source: string; fork?: boolean }) => d.source === "live" && !d.fork;
