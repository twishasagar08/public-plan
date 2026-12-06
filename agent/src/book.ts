import { parseAbiItem, type Address, type Hex } from "viem";
import { planAbi, scanLogs, type Chain } from "./chain.js";
import type { Config } from "./config.js";
import { confirmed } from "./txlog.js";

/**
 * The public book for one tranche, kept as `Posted` events on the plan contract.
 * Conventions (off-chain; the contract only emits):
 *   buyer offer:  amount = ETH the buyer commits (wei), priceWad = their maximum price, text = free text
 *   seller posts: amount = 0, priceWad = 0, text starts with OPEN: / Q:<address>: / NOTE: / VERDICT:
 *   buyer answer: any later post from the address a Q: was put to
 */
export type Post = { from: Address; amount: bigint; priceWad: bigint; text: string; block: bigint; at: number; tx: Hex };

const posted = parseAbiItem("event Posted(address indexed from, uint16 indexed tranche, uint128 amount, uint256 priceWad, string text)");

/** ETH per 1M tokens, the unit people read; priceWad is wei per 1e18 token units. */
export const per1M = (wad: bigint) => Number(wad) / 1e12;
export const wadFrom1M = (x: number) => BigInt(Math.round(x * 1e6)) * 1_000_000n;

// a block's timestamp never changes, so each is fetched once per process (the loops read the book every minute)
const times = new Map<bigint, number>();

export async function readBook(c: Chain, cfg: Config, tranche: number): Promise<Post[]> {
  const latest = await c.pub.getBlockNumber();
  const logs = await scanLogs(
    c,
    `book:${cfg.deployment.plan}:${tranche}`,
    (client, fromBlock, toBlock) => client.getLogs({ address: cfg.deployment.plan, event: posted, args: { tranche }, fromBlock, toBlock }),
    BigInt(cfg.deployment.deployBlock),
    latest,
  );
  for (const b of new Set(logs.map((l) => l.blockNumber))) {
    if (!times.has(b)) times.set(b, Number((await c.pub.getBlock({ blockNumber: b })).timestamp));
  }
  return logs.map((l) => ({
    from: l.args.from as Address,
    amount: l.args.amount as bigint,
    priceWad: l.args.priceWad as bigint,
    text: l.args.text as string,
    block: l.blockNumber,
    at: times.get(l.blockNumber)!,
    tx: l.transactionHash,
  }));
}

/** Buyer posts mined before the tranche's OPEN post are dropped: the contract takes a post for any tranche at any time,
 * so cheap early posts could otherwise fill the book before real buyers can reply to OPEN. No OPEN yet: no buyer posts. */
export function afterOpen(posts: Post[], seller: Address) {
  const isSeller = (p: Post) => p.from.toLowerCase() === seller.toLowerCase();
  const open = posts.find((p) => isSeller(p) && p.text.startsWith("OPEN:"));
  return posts.filter((p) => isSeller(p) || (!!open && p.block >= open.block));
}

/** What the model sees: every seller post, and per buyer only their latest two posts, for the buyers in `buyers`
 * (lowercase addresses; the desk passes the ten best backed by wallet facts, so a flood of cheap posts cannot push
 * real offers out). Buyer text is cut to 400 characters. */
export function bookView(posts: Post[], seller: Address, buyers: string[]) {
  const isSeller = (p: Post) => p.from.toLowerCase() === seller.toLowerCase();
  return posts
    .filter((p) => isSeller(p) || (buyers.includes(p.from.toLowerCase()) &&
      posts.filter((q) => q.from.toLowerCase() === p.from.toLowerCase()).slice(-2).includes(p)))
    .map((p) => ({
      from: isSeller(p) ? "seller (you)" : p.from,
      ...(p.amount > 0n ? { offersEth: Number(p.amount) / 1e18 } : {}),
      ...(p.priceWad > 0n ? { maxPricePer1M: per1M(p.priceWad) } : {}),
      text: p.text.slice(0, 400),
    }));
}

export const sellerPosts = (posts: Post[], seller: Address) => posts.filter((p) => p.from.toLowerCase() === seller.toLowerCase());
export const buyerPosts = (posts: Post[], seller: Address) => posts.filter((p) => p.from.toLowerCase() !== seller.toLowerCase());

/** Posts in the book and notes the transaction (txlog.ts); `note` names it there, otherwise the text itself does. */
export async function post(c: Chain, cfg: Config, tranche: number, text: string, amount = 0n, priceWad = 0n, note?: { label: string; what: string }) {
  const hash = await c.wallet.writeContract({
    address: cfg.deployment.plan,
    abi: planAbi,
    functionName: "post",
    args: [tranche, amount, priceWad, text.slice(0, 1000)],
  });
  const what = note?.what ?? `post in the book for tranche ${tranche + 1}: "${text.slice(0, 120)}${text.length > 120 ? "..." : ""}"`;
  return confirmed(c, cfg, note?.label ?? `post${tranche + 1}`, what, hash);
}
