// Reads a Public Plan from Base or Base Sepolia: the plan's terms, every sale with the agent's published reason, and every plan
// change waiting out its cooling-off. Plain viem, so the site (live) and the agent's snapshot script share it.
import { createPublicClient, fallback, getAddress, http, keccak256, parseAbi, parseAbiItem, toHex, type Address, type Hex, type PublicClient } from "viem";
import { base, baseSepolia } from "viem/chains";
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
  block?: number;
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
  releaseFromAccount?: boolean; // releaseAt is the account's own record (getTransaction), not request time + timelock
};

/** A labelled transaction from deployments/base-sepolia.links.md; "refused" ones were sent expecting the chain to refuse them. */
export type TxLink = { label: string; hash: Hex; kind: "allowed" | "refused" | "step" };

/** A transaction the deployment script sent on a public chain and expected to fail; its outcome is read back from the chain. */
export type Refused = {
  label: string;
  tx: Hex;
  status?: "reverted" | "success"; // from the receipt
  block?: number;
  gasUsed?: string;
  says?: string; // the revert, re-run with eth_call at the transaction's block and decoded
};

export type PlanData = {
  source: "live" | "recorded" | "snapshot"; // snapshot: a saved read of a public chain, shown when the RPC cannot be read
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
  explorer?: string; // block explorer for this chain (sepolia.basescan.org), set only for a public chain
  testnet?: boolean;
  readAt?: number; // unix time a snapshot was saved
  refused?: Refused[];
  scripted?: Hex[]; // sales the deployment script sent (deployments/*.links.md "ALLOWED"), not the AI agent
  rpc?: string; // set when read live, so pages can ask the chain more questions
  rpcs?: string[]; // every RPC the live read may use, in order (viem fallback), the first being rpc
  loading?: boolean; // a saved read shown while the live read is still under way
  links?: TxLink[]; // deployments/base-sepolia.links.md: every transaction the team sent on the public chain, labelled
  attempts?: Record<string, { refused: boolean; says: string; ahead?: { tranche: number; nextAt: number } }>; // recorded answers to off-plan moves
  personas?: Record<string, string>; // lower-case address -> name of one of our own demo buyer agents
  snapshot?: string; // path of the recorded run's JSON, when the site shows one
  books?: string; // file prefix of the desk transcripts under /data/books, when this run has them
  governance?: Governance; // the Bloxchain account's roles, guard whitelist and pending operations, read with @bloxchain/sdk
};

export const chainOf = (chainId = 8453) => (chainId === baseSepolia.id ? baseSepolia : base);

/** A client for one RPC, or for several in order: when one fails or rate-limits a request, the next one answers it
 *  (viem's fallback transport; a contract revert is an answer, so it is never retried elsewhere). */
export function baseClient(rpc: string | string[] = "https://mainnet.base.org", chainId = 8453): PublicClient {
  // JSON-RPC batches: a page load makes dozens of reads, and public RPCs rate-limit by request
  const one = (u: string) => http(u, { batch: { batchSize: 20, wait: 20 }, retryCount: 4 });
  const rpcs = typeof rpc === "string" ? [rpc] : rpc;
  const transport = rpcs.length > 1 ? fallback(rpcs.map(one), { retryCount: 3 }) : one(rpcs[0]);
  return createPublicClient({ chain: chainOf(chainId), transport }) as PublicClient;
}

/** Where event logs are read, when not from the main client: public RPCs cap eth_getLogs ranges very differently
 *  (sepolia.base.org allows 200 blocks, publicnode 50,000), so logs can come from another endpoint of the same chain. */
export type LogSource = { client: PublicClient; step: bigint };

/** Logs in chunks of `step` blocks, at most four requests at a time. */
async function logsFrom<T>(fromBlock: bigint, toBlock: bigint, get: (from: bigint, to: bigint) => Promise<T[]>, step = 9_000n) {
  const ranges: [bigint, bigint][] = [];
  for (let b = fromBlock; b <= toBlock; b += step + 1n) ranges.push([b, b + step < toBlock ? b + step : toBlock]);
  const out: T[][] = new Array(ranges.length);
  for (let i = 0; i < ranges.length; i += 4) {
    const part = await Promise.all(ranges.slice(i, i + 4).map(([a, b]) => get(a, b)));
    part.forEach((p, k) => (out[i + k] = p));
  }
  return out.flat();
}

export async function readPlanData(client: PublicClient, plan: Address, deployBlock: number, label = "live on Base", logSource?: LogSource): Promise<PlanData> {
  const logClient = logSource?.client ?? client, step = logSource?.step ?? 9_000n;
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
  const planLogs = await logsFrom(from, head.number, (a, b) => logClient.getContractEvents({ address: plan, abi: planAbi, fromBlock: a, toBlock: b }), step);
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
        block: Number(l.blockNumber),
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
    // bids can only follow the auction's own creation
    const logs = await logsFrom(BigInt(sale.block ?? deployBlock), head.number, (a, b) => logClient.getLogs({ address: sale.auction!, event: bidSubmitted, fromBlock: a, toBlock: b }), step);
    for (const l of logs) bids.push({ auction: sale.auction!, owner: l.args.owner as Address, price: String(l.args.price), amount: String(l.args.amount), tx: l.transactionHash });
  }

  // plan changes: the request's ComponentEvent carries (current, proposed); TransactionEvents carry the status
  const accountLogs = await logsFrom(from, head.number, (a, b) => logClient.getLogs({ address: account, events: [componentEvent, txEvent], fromBlock: a, toBlock: b }), step);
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
    chainId: client.chain?.id ?? 8453,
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

/** The block explorer for this data, or null when its transactions exist only on a fork (no explorer pages). */
export const explorer = (d: { explorer?: string; source: string; fork?: boolean; chainId: number }) =>
  d.explorer ?? (d.source === "live" && !d.fork && d.chainId === 8453 ? "https://basescan.org" : null);

/** Takes each pending change's release time from the account's own transaction record, when the governance read has it. */
export function withAccountReleaseTimes(d: PlanData): PlanData {
  for (const c of d.changes) {
    const op = d.governance?.pending.find((p) => p.txId === c.txId);
    if (op && c.status === "pending") Object.assign(c, { releaseAt: op.releaseTime, releaseFromAccount: true });
  }
  return d;
}
