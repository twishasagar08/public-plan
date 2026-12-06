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
  "function remaining() view returns (uint256)", // the contract after the first plan: tokens the plan may still sell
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
  proposed?: Proposed; // pending changes: what the proposed broadcaster is, read from the chain
};

/** A labelled transaction from deployments/<run>.links.md; "refused" ones were sent expecting the chain to refuse them. */
export type TxLink = { label: string; hash: Hex; kind: "allowed" | "refused" | "step" };

/** A transaction the deployment script sent on a public chain and expected to fail; its outcome is read back from the chain. */
export type Refused = {
  label: string;
  tx: Hex;
  status?: "reverted" | "success"; // from the receipt
  block?: number;
  gasUsed?: string;
  says?: string; // the revert, re-run with eth_call at the transaction's block and decoded
  from?: Address; // who sent it, from the transaction itself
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
  remaining?: string; // tokens the plan may still sell (contract after the first plan); a part-sold tranche gives back its rest
  coolingOffSec: number;
  balances: { token: string; eth: string; weth: string };
  sales: Sale[];
  changes: Change[];
  posts: BookPost[];
  bids: Bid[];
  now: number;
  block: number;
  logsTo?: number; // the last block whose event logs this read holds (the log endpoint may lag `block` slightly)
  explorer?: string; // block explorer for this chain (sepolia.basescan.org), set only for a public chain
  testnet?: boolean;
  readAt?: number; // unix time a snapshot was saved
  refused?: Refused[];
  scripted?: Hex[]; // sales the deployment script sent (deployments/*.links.md "ALLOWED"), not the AI agent
  rpc?: string; // set when read live, so pages can ask the chain more questions
  rpcs?: string[]; // every RPC the live read may use, in order (viem fallback), the first being rpc
  loading?: boolean; // a saved read shown while the live read is still under way
  links?: TxLink[]; // deployments/<run>.links.md: every transaction the team sent on the public chain, labelled
  attempts?: Record<string, { refused: boolean; says: string; ahead?: { tranche: number; nextAt: number } }>; // recorded answers to off-plan moves
  personas?: Record<string, string>; // lower-case address -> name of one of our own demo buyer agents
  snapshot?: string; // path of the recorded run's JSON, when the site shows one
  books?: string; // file prefix of the desk transcripts under /data/books, when this run has them
  governance?: Governance; // the Bloxchain account's roles, guard whitelist and pending operations, read with @bloxchain/sdk
  run?: string; // the deployment record's name (deployments/<run>.json), for a public-chain plan
  rounding?: "up" | "1wei"; // how the plan's contract turns an auction into proceeds: rounded up, or up to 1 wei under the limit
  bookFiles?: string[]; // the desk transcripts that exist under /data/books, so pages fetch only those
};

export const chainOf = (chainId = 8453) => (chainId === baseSepolia.id ? baseSepolia : base);

/** A client for one RPC, or for several in order: when one fails or rate-limits a request, the next one answers it
 *  (viem's fallback transport; a contract revert is an answer, so it is never retried elsewhere). */
export function baseClient(rpc: string | string[] = "https://mainnet.base.org", chainId = 8453, retryCount = 4): PublicClient {
  // JSON-RPC batches: a page load makes dozens of reads, and public RPCs rate-limit by request
  const one = (u: string) => http(u, { batch: { batchSize: 20, wait: 20 }, retryCount });
  const rpcs = typeof rpc === "string" ? [rpc] : rpc;
  const transport = rpcs.length > 1 ? fallback(rpcs.map(one), { retryCount: Math.min(3, retryCount) }) : one(rpcs[0]);
  // multicall: contract reads made in the same tick go out as one Multicall3 eth_call. A read made as a given account
  // (the Bloxchain account's owner-gated views, the off-plan attempts) carries a `from`, so viem never folds it in.
  return createPublicClient({ chain: chainOf(chainId), transport, batch: { multicall: true } }) as PublicClient;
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

/** Reads the plan. With `since` (an earlier read of the same plan, e.g. the saved snapshot), event logs are scanned only
 *  after its block and merged into it: logs are permanent, so only the new ones need reading. */
export async function readPlanData(client: PublicClient, plan: Address, deployBlock: number, label = "live on Base", logSource?: LogSource, since?: PlanData): Promise<PlanData> {
  const logClient = logSource?.client ?? client, step = logSource?.step ?? 9_000n;
  const r = <T>(functionName: string) => client.readContract({ address: plan, abi: planAbi, functionName } as never) as Promise<T>;
  const [account, token, agent, start, interval, tranches, trancheMax, minPriceWad, sold, nextAt, head] = await Promise.all([
    r<Address>("account"), r<Address>("token"), r<Address>("agent"), r<bigint>("start"), r<number>("interval"), r<number>("tranches"),
    r<bigint>("trancheMax"), r<bigint>("minPriceWad"), r<number>("sold"), r<bigint>("nextAt"), client.getBlock(),
  ]);
  const remaining = await r<bigint>("remaining").catch(() => null); // the first plan's contract has no such counter
  const acct = <T>(functionName: string) => client.readContract({ address: account, abi: accountAbi, functionName } as never) as Promise<T>;
  const [owner, broadcasters, coolingOff, symbol, tokenBal, ethBal, wethBal] = await Promise.all([
    acct<Address>("owner"), acct<Address[]>("getBroadcasters"), acct<bigint>("getTimeLockPeriodSec"),
    client.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
    client.getBalance({ address: account }),
    client.readContract({ address: WETH, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
  ]);

  // logs come from another endpoint, which may lag the state RPC by a few blocks: scan only to its own head, and
  // remember that block, so the next read starts there and no window is skipped
  const to = logSource ? await logClient.getBlockNumber().then((b) => (b < head.number ? b : head.number)).catch(() => head.number) : head.number;
  // an earlier read is used only when it is of this very plan and its logs end at or before this scan's end
  const sinceTo = since ? since.logsTo ?? since.block : 0;
  const base = since && since.plan.toLowerCase() === plan.toLowerCase() && sinceTo >= deployBlock && sinceTo <= Number(to) ? since : undefined;
  const from = base ? BigInt(sinceTo + 1) : BigInt(deployBlock);
  const [planLogs, accountLogs] = await Promise.all([
    logsFrom(from, to, (a, b) => logClient.getContractEvents({ address: plan, abi: planAbi, fromBlock: a, toBlock: b }), step),
    // plan changes: the request's ComponentEvent carries (current, proposed); TransactionEvents carry the status
    logsFrom(from, to, (a, b) => logClient.getLogs({ address: account, events: [componentEvent, txEvent], fromBlock: a, toBlock: b }), step),
  ]);
  const requests = accountLogs.filter((l) => l.eventName === "ComponentEvent" && l.args.functionSelector === UPDATE_BROADCASTER_REQUEST);
  const statuses = accountLogs.filter((l) => l.eventName === "TransactionEvent");

  // block times, every block at once (one JSON-RPC batch) rather than one request per event
  const times = new Map<bigint, number>();
  const blocks = new Set<bigint>([...(planLogs as unknown as { blockNumber: bigint }[]).map((l) => l.blockNumber), ...requests.map((l) => l.blockNumber), ...statuses.map((l) => l.blockNumber)]);
  await Promise.all([...blocks].map(async (bn) => times.set(bn, Number((await client.getBlock({ blockNumber: bn })).timestamp))));
  const timeOf = (bn: bigint) => times.get(bn)!;

  const sales: Sale[] = base ? base.sales.map((x) => ({ ...x })) : [];
  const posts: BookPost[] = base ? [...base.posts] : [];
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
        time: timeOf(l.blockNumber),
        block: Number(l.blockNumber),
      });
    } else if (l.eventName === "Posted") {
      posts.push({ tranche: Number(a.tranche), from: a.from as Address, amount: String(a.amount), priceWad: String(a.priceWad), text: String(a.text), time: timeOf(l.blockNumber), tx: l.transactionHash });
    } else if (l.eventName === "AuctionSettled") {
      // the auction may be one the earlier read already had, still running then
      const s = sales.find((x) => x.auction?.toLowerCase() === (a.auction as string).toLowerCase());
      if (s) Object.assign(s, { proceeds: String(a.proceeds), unsold: String(a.unsold), settleTx: l.transactionHash });
    }
  }

  const bids: Bid[] = base ? [...base.bids] : [];
  // bids can only follow the auction's own creation and come before its end: an auction that ended before `from`
  // has all its bids in the earlier read already
  const open = sales.filter((x) => x.auction && !(base && x.endBlock !== null && BigInt(x.endBlock) < from));
  const bidLogs = await Promise.all(open.map((sale) => {
    const start = BigInt(sale.block ?? deployBlock) > from ? BigInt(sale.block ?? deployBlock) : from;
    return logsFrom(start, to, (a, b) => logClient.getLogs({ address: sale.auction!, event: bidSubmitted, fromBlock: a, toBlock: b }), step);
  }));
  open.forEach((sale, i) => {
    for (const l of bidLogs[i]) bids.push({ auction: sale.auction!, owner: l.args.owner as Address, price: String(l.args.price), amount: String(l.args.amount), tx: l.transactionHash });
  });

  const changes: Change[] = base ? base.changes.map((c) => ({ ...c })) : [];
  for (const req of requests) {
    const ev = statuses.filter((s) => s.transactionHash === req.transactionHash && s.args.operationType === BROADCASTER_UPDATE)[0];
    if (!ev) continue;
    const data = (req.args as { data: Hex }).data;
    const requestedAt = timeOf(req.blockNumber);
    const fromAddr = getAddress("0x" + data.slice(26, 66));
    changes.push({
      txId: Number(ev.args.txId),
      from: fromAddr,
      to: getAddress("0x" + data.slice(90, 130)),
      requestedAt,
      releaseAt: requestedAt + Number(coolingOff),
      status: "pending",
      resolvedAt: null,
      adoption: changes.length === 0 && fromAddr !== plan, // the first change hands the account from the setup key to its plan
      tx: req.transactionHash,
    });
  }
  // each change's latest status, including changes the earlier read saw pending that have since completed or been cancelled
  for (const c of changes) {
    const last = statuses.filter((s) => Number(s.args.txId) === c.txId).at(-1);
    if (!last) continue;
    c.status = STATUS[Number(last.args.status)] ?? "undefined";
    c.resolvedAt = c.status === "completed" || c.status === "cancelled" ? timeOf(last.blockNumber) : null;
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
    ...(remaining !== null ? { remaining: String(remaining) } : {}),
    coolingOffSec: Number(coolingOff),
    balances: { token: String(tokenBal), eth: String(ethBal), weth: String(wethBal) },
    sales,
    changes,
    posts,
    bids,
    now: Number(head.timestamp),
    block: Number(head.number),
    logsTo: Number(to),
  };
}

/** What a proposed new plan really is, read from the chain before anyone approves it: is there code at the address,
 *  is that code a verified PublicPlan (Sourcify), and what are its terms. */
export type Proposed = {
  address: Address;
  code: "eoa" | "contract";
  codeBytes: number;
  delegated?: Address; // an EIP-7702 wallet's delegate code
  terms?: { account: Address; token: Address; agent: Address; minPriceWad: string; trancheMax: string; tranches: number; interval: number; start: number; sold: number };
  termsError?: string; // the address has code but does not answer as a plan
  sourcify: "exact_match" | "match" | "none" | "unchecked"; // unchecked: Sourcify could not be reached
  name?: string; // the verified contract's name
};

export async function readProposed(client: PublicClient, address: Address, chainId: number): Promise<Proposed> {
  const verified = fetch(`https://sourcify.dev/server/v2/contract/${chainId}/${address}?fields=compilation.name`, { signal: AbortSignal.timeout(8_000) })
    .then(async (r) => {
      if (r.status === 404) return { sourcify: "none" as const };
      if (!r.ok) return { sourcify: "unchecked" as const };
      const j = (await r.json()) as { match?: string | null; compilation?: { name?: string } };
      return { sourcify: j.match === "exact_match" ? ("exact_match" as const) : j.match ? ("match" as const) : ("none" as const), name: j.compilation?.name };
    })
    .catch(() => ({ sourcify: "unchecked" as const }));
  const code = await client.getCode({ address });
  const codeBytes = code && code !== "0x" ? (code.length - 2) / 2 : 0;
  // no code, or only an EIP-7702 delegation (0xef0100 + an address): either way a wallet that a key controls
  if (!codeBytes || (codeBytes === 23 && code!.toLowerCase().startsWith("0xef0100"))) return { address, code: "eoa", codeBytes, ...(codeBytes ? { delegated: getAddress("0x" + code!.slice(8)) } : {}), ...(await verified) };
  const names = ["account", "token", "agent", "minPriceWad", "trancheMax", "tranches", "interval", "start", "sold"] as const;
  const out: Proposed = { address, code: "contract", codeBytes, sourcify: "unchecked" };
  try {
    const v = await Promise.all(names.map((functionName) => client.readContract({ address, abi: planAbi, functionName } as never) as Promise<unknown>));
    const t = Object.fromEntries(names.map((n, i) => [n, v[i]])) as Record<(typeof names)[number], unknown>;
    out.terms = {
      account: t.account as Address, token: t.token as Address, agent: t.agent as Address,
      minPriceWad: String(t.minPriceWad), trancheMax: String(t.trancheMax),
      tranches: Number(t.tranches), interval: Number(t.interval), start: Number(t.start), sold: Number(t.sold),
    };
  } catch (e) {
    out.termsError = (e as Error).message.split("\n")[0];
  }
  return { ...out, ...(await verified) };
}

/** Reads every pending plan change's proposed broadcaster (see readProposed). A failed read leaves that change as it was. */
export async function withProposedPlans(client: PublicClient, d: PlanData): Promise<PlanData> {
  await Promise.all(d.changes.filter((c) => c.status === "pending" && !c.adoption).map(async (c) => {
    c.proposed = await readProposed(client, c.to, d.chainId).catch(() => c.proposed);
  }));
  return d;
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

/** "Never below the limit", as one sentence, said exactly for the contract this plan runs: the first Base Sepolia plan
 *  (and the fork run) swept each auction up to 1 wei under the limit through CCA rounding; the contract deployed after it
 *  rounds the floor up (contracts/src/PublicPlan.sol, sellByAuction). The full rounding statement, with its condition,
 *  is on the Proof page (roundingDetail). */
export const limitWords = (d: { rounding?: "up" | "1wei" } | null | undefined) =>
  d?.rounding === "up"
    ? "A sale never goes below the limit (floors round up)."
    : "A sale never goes below the limit, less at most 1 wei of CCA rounding per auction.";

/** The rounding statement in full, said once (Proof page), with the README's condition. */
export const roundingDetail = (d: Pick<PlanData, "rounding" | "sales" | "testnet" | "source"> | null | undefined) =>
  d?.rounding === "up"
    ? `This plan's contract converts each auction floor to the CCA's units rounding up and raises it by one part per million, over the CCA's own 1-wei rounding, so in the fork tests proceeds cover tokens sold times the limit to the wei. That holds for auctions that raise a few million wei or more${d.testnet && !d.sales.some((s) => s.kind === "auction") ? ", and this plan has not run an auction on chain yet" : ""}.`
    : "This plan's contract let the CCA's rounding sweep each auction up to 1 wei under the limit; the contract deployed after it rounds the floor up and adds a one-per-million margin.";

/** How long a tranche may sit past its time before the page says the agent is late: the desk opens its book before
 *  the tranche time, so a sale normally lands within minutes of it. */
export const DUE_GRACE_SEC = 15 * 60;
/** The next-tranche figure. Past the grace, a live read says how long the tranche has been due and that the agent (a
 *  process on the founder's laptop) has not sold it yet; a saved read does not, since the tranche may have sold since. */
export function nextWords(d: PlanData, now: number, short = false) {
  if (finished(d)) return "done";
  const due = d.nextAt - now;
  if (due > 0) return null; // the caller shows its countdown
  // only a recent live read: one kept through a failed refresh, or in a background tab, may predate the sale
  const late = -due > DUE_GRACE_SEC && d.source === "live" && d.testnet && !d.fork && now - d.now < 5 * 60;
  if (!late) return short ? "due" : "due now";
  const h = Math.floor(-due / 3600), m = Math.floor((-due % 3600) / 60);
  const since = h ? `${h}h ${m}m` : `${m}m`;
  return short ? `due since ${since}` : `due since ${since}, waiting for the agent (runs on the founder's laptop)`;
}

/** The plan has nothing left to sell: by its token budget where the contract keeps one, else by its tranche count. */
export const finished = (d: Pick<PlanData, "remaining" | "sold" | "tranches">) => (d.remaining !== undefined ? BigInt(d.remaining) === 0n : d.sold >= d.tranches);
/** Sale slots to draw: the plan's tranches, plus any extra sales a token-budget plan made from tranches that part-sold. */
export const slots = (d: Pick<PlanData, "remaining" | "sold" | "tranches">) => Math.max(d.tranches, d.sold + (finished(d) ? 0 : 1));
