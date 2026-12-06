/**
 * HELD SALE on the side-2 account (deployments/base-sepolia-side2.json; scripts/testnet/held-sale.sh runs it).
 *
 * The model decides whether to sell one tranche to a named buyer's block offer. A fixed "sensitive sale" rule (code, not
 * the model) then looks at that decision: a tranche above a set share of the pool's token depth, or a price within a set
 * margin of the limit. A sensitive sale is not sent at once: the side agent key files the token transfer through the
 * Bloxchain account's executeWithTimeLock (role SIDE_HELD_AGENT may only file it), so it waits PENDING for the account's
 * timelock, where the reviewer key may approve or cancel it. The model's reason goes on chain as the UTF-8 calldata of a
 * zero-value memo transaction from the side agent key to itself, naming the held txId.
 *
 * The buyer and price come from one real Posted event in the live plan's public book (POST_TX): the post's sender is
 * the buyer, its priceWad the offer, its amount (ETH wei) the most it will spend. The operator still picks the post and
 * the tranche size. That post was made for the live plan's token, not this side token; it is replayed here as input.
 * This is the token leg only: no payment is part of it. The live plan's sales do not take this path; they go straight
 * through its plan.
 *
 * Prints one JSON line (the shell writes the record). Appends the prompt, raw reply, facts and thresholds to
 * deployments/<SIDE_NAME>.agent.json (or $OUT_DIR when set, for a fork run).
 *
 * Env: RPC_URL, SIDE_AGENT_PK, OPENAI_API_KEY, SIDE_NAME (default base-sepolia-side2), CASE (a label, e.g. A),
 * AMOUNT (whole tokens), POST_TX (the buyer's Posted transaction in the live plan's book), POST_TRANCHE (default 5),
 * HELD_DEPTH_PCT (default 1), HELD_MARGIN_PCT (default 5), OUT_DIR (default deployments).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, decodeAbiParameters, encodeAbiParameters, getAddress, keccak256, parseAbi, parseEther,
  parseEventLogs, toHex, type Address, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { networkFor, ROOT } from "./config.js";
import { rpc, type Chain } from "./chain.js";
import { chat, llmIdentity, type ChatOpts } from "./llm.js";
import { readMarket } from "./market.js";
import { per1M } from "./book.js";

/** The live plan's account and agent key: this tool refuses to touch either. */
const LIVE_AGENT = "0x4a9b1e16f794b581527bb8d2e4974560d3e12fd4";
const ERC20_TRANSFER_OP = keccak256(toHex("ERC20_TRANSFER"));
const TRANSFER_SELECTOR = "0xa9059cbb" as Hex;

const accountAbi = parseAbi([
  "function executeWithTimeLock(address target, uint256 value, bytes4 functionSelector, bytes params, uint256 gasLimit, bytes32 operationType) returns (uint256)",
  "function getTransaction(uint256 txId) view returns ((uint256 txId, uint256 releaseTime, uint8 status, (address requester, address target, uint256 value, uint256 gasLimit, bytes32 operationType, bytes4 executionSelector, bytes executionParams) params, bytes32 message, bytes32 resultHash, (address recipient, uint256 nativeTokenAmount, address erc20TokenAddress, uint256 erc20TokenAmount) payment))",
  "event TransactionEvent(uint256 indexed txId, bytes4 indexed functionHash, uint8 status, address indexed requester, address target, bytes32 operationType, bytes32 resultHash)",
]);
const erc20Abi = parseAbi(["function balanceOf(address) view returns (uint256)"]);

export type HeldFacts = {
  amount: bigint; // the tranche, token units
  accountBalance: bigint;
  poolDepth: bigint; // tokens in the Uniswap pool
  spotWad: bigint;
  swapNetWad: bigint; // what a swap of the whole tranche would net per token, after fee and impact
  impactBps: number;
  limitWad: bigint; // the operator-set limit for this side account
  offerWad: bigint; // the named buyer's price
  buyer: Address;
  postCapWei: bigint; // the most ETH the buyer's post says it will spend
  postTx: Hex; // the buyer's Posted transaction in the live plan's book
};
export type Thresholds = { depthPct: number; marginPct: number };

/** The sensitive-sale rule: code, not the model. Returns why the sale must wait for review (empty: it need not). */
export function sensitive(f: HeldFacts, t: Thresholds): string[] {
  const why: string[] = [];
  const share = (Number(f.amount) / Number(f.poolDepth)) * 100;
  if (share > t.depthPct) why.push(`the tranche is ${share.toFixed(2)}% of the pool's token depth, above the ${t.depthPct}% the rule allows without review`);
  const over = ((Number(f.offerWad) - Number(f.limitWad)) / Number(f.limitWad)) * 100;
  if (over < t.marginPct) why.push(`the price is ${over.toFixed(2)}% above the limit, within the ${t.marginPct}% margin the rule holds for review`);
  return why;
}

export function heldPrompt(f: HeldFacts) {
  const tok = (v: bigint) => (Number(v) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const p = (w: bigint) => per1M(w).toPrecision(4);
  const eth = (Number(f.amount) * Number(f.offerWad)) / 1e36;
  return [
    `You sell tokens for a founder from a Bloxchain-governed account on Base Sepolia. You decide one thing: whether to accept a named buyer's block offer for this tranche now.`,
    `Facts: tranche ${tok(f.amount)} tokens (the account holds ${tok(f.accountBalance)}). The Uniswap v3 pool holds ${tok(f.poolDepth)} tokens.`,
    `Spot ${p(f.spotWad)} ETH per 1M tokens. Selling the whole tranche by swap would net ${p(f.swapNetWad)} ETH per 1M (moves the price ${(f.impactBps / 100).toFixed(2)}%).`,
    `The founder's limit price is ${p(f.limitWad)} ETH per 1M; nothing may sell below it.`,
    `Buyer ${f.buyer} posted an offer on chain in the public book of the founder's other (live) plan (tx ${f.postTx}): ${p(f.offerWad)} ETH per 1M, for up to ${(Number(f.postCapWei) / 1e18).toPrecision(3)} ETH. At that price this tranche is ${eth.toPrecision(3)} ETH.`,
    `Options: "sell" delivers the tranche to that buyer at the offered price; "wait" declines for now.`,
    `Reply with JSON only: {"decision": "sell" or "wait", "reason": one or two plain present-tense sentences for token holders on the public page saying why; do not claim the sale already happened}.`,
  ].join("\n");
}

export function parseHeld(text: string): { decision: "sell" | "wait"; reason: string } | null {
  try {
    const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    if (j.decision !== "sell" && j.decision !== "wait") return null;
    const reason = String(j.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    return reason.length >= 10 ? { decision: j.decision, reason } : null;
  } catch {
    return null;
  }
}

const bigintJson = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);

async function main() {
  const env = process.env;
  const name = env.SIDE_NAME ?? "base-sepolia-side2";
  const dir = env.OUT_DIR ?? `${ROOT}deployments`;
  const recFile = `${dir}/${name}.json`;
  if (!name.includes("side2") || !existsSync(recFile)) throw new Error(`no side-2 record ${recFile}`);
  const rec = JSON.parse(readFileSync(recFile, "utf8"));
  const live = JSON.parse(readFileSync(`${ROOT}deployments/base-sepolia-2.json`, "utf8"));
  const account = getAddress(rec.account), token = getAddress(rec.token), pool = getAddress(rec.pool), owner = getAddress(rec.owner);
  if (account.toLowerCase() === String(live.account).toLowerCase()) throw new Error("that is the live plan's account");
  const net = networkFor(rec.chainId);
  const signer = privateKeyToAccount(env.SIDE_AGENT_PK as Hex);
  if (signer.address.toLowerCase() === LIVE_AGENT || signer.address.toLowerCase() === String(live.agent).toLowerCase()) throw new Error("the live agent key must not be used");
  if (signer.address.toLowerCase() !== String(rec.agent).toLowerCase()) throw new Error(`SIDE_AGENT_PK is ${signer.address}, the record's side agent is ${rec.agent}`);
  const rpcUrl = env.RPC_URL ?? "https://sepolia.base.org";
  const pub = createPublicClient({ chain: net.chain, transport: rpc(rpcUrl) });
  const wallet = createWalletClient({ chain: net.chain, transport: rpc(rpcUrl), account: signer });
  if ((await pub.getChainId()) !== rec.chainId) throw new Error("RPC serves another chain");

  const label = env.CASE ?? "A";
  const amount = parseEther(env.AMOUNT ?? "");
  // the buyer and price: one real Posted event in the live plan's book, not operator-typed numbers
  const postTx = env.POST_TX as Hex;
  const postRc = await pub.getTransactionReceipt({ hash: postTx });
  const posts = parseEventLogs({ abi: parseAbi(["event Posted(address indexed from, uint16 indexed tranche, uint128 amount, uint256 priceWad, string text)"]), logs: postRc.logs, eventName: "Posted" })
    .filter((l) => l.address.toLowerCase() === String(live.plan).toLowerCase());
  if (posts.length !== 1) throw new Error(`${postTx} holds ${posts.length} Posted events from the live plan`);
  const post = posts[0].args;
  if (post.tranche !== Number(env.POST_TRANCHE ?? 5)) throw new Error(`the post is for tranche index ${post.tranche}`);
  if (post.amount === 0n || post.priceWad === 0n) throw new Error("the post is not an offer (no amount or price)");
  if ([LIVE_AGENT, String(live.agent).toLowerCase(), String(live.owner).toLowerCase()].includes(post.from.toLowerCase())) throw new Error("the post is the seller's, not a buyer's");
  const buyer = getAddress(post.from);
  const t: Thresholds = { depthPct: Number(env.HELD_DEPTH_PCT ?? 1), marginPct: Number(env.HELD_MARGIN_PCT ?? 5) };
  const bal = (a: Address) => pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [a] });
  const cfg = { net, deployment: { chainId: rec.chainId, plan: account }, uniswapApiKey: undefined };
  const market = await readMarket({ pub } as unknown as Chain, cfg as never, token, amount);
  if (!market) throw new Error("no Uniswap quote for the side token");
  const f: HeldFacts = {
    amount,
    accountBalance: await bal(account),
    poolDepth: await bal(pool),
    spotWad: market.spotPriceWad,
    swapNetWad: (market.quoteOut * 10n ** 18n) / amount,
    impactBps: market.impactBps,
    limitWad: BigInt(rec.minPriceWad),
    offerWad: post.priceWad,
    buyer,
    postCapWei: post.amount,
    postTx,
  };
  if (f.accountBalance < amount) throw new Error("the account holds less than the tranche");
  if ((amount * f.offerWad) / 10n ** 18n > f.postCapWei) throw new Error("the tranche at the posted price is more than the post's cap");

  // the model decides; no fallback to rules here: no model answer, no sale
  const llm: ChatOpts = { provider: "openai", model: env.SELLER_MODEL ?? "gpt-5.4-mini", fresh: true };
  const prompt = heldPrompt(f);
  const reply = await chat(prompt, llm);
  const d = parseHeld(reply);
  if (!d) throw new Error(`the model's reply did not parse: ${reply.slice(0, 200)}`);
  const belowLimit = f.offerWad < f.limitWad; // never filed, whatever the model says
  const why = d.decision === "sell" && !belowLimit ? sensitive(f, t) : [];
  const out: Record<string, unknown> = {
    case: label, model: llmIdentity(llm), decision: d.decision, reason: d.reason, sensitive: why, buyer, amount,
    offerPer1M: per1M(f.offerWad), limitPer1M: per1M(f.limitWad), spotPer1M: per1M(f.spotWad), swapNetPer1M: per1M(f.swapNetWad),
    depthShare: Number(amount) / Number(f.poolDepth), thresholds: t, postTx,
  };

  if (d.decision === "sell" && why.length) {
    const params = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [buyer, amount]);
    const heldTx = await wallet.writeContract({
      address: account, abi: accountAbi, functionName: "executeWithTimeLock",
      args: [token, 0n, TRANSFER_SELECTOR, params, 200_000n, ERC20_TRANSFER_OP],
    });
    const r = await pub.waitForTransactionReceipt({ hash: heldTx });
    if (r.status !== "success") throw new Error(`executeWithTimeLock reverted: ${heldTx}`);
    const ev = parseEventLogs({ abi: accountAbi, logs: r.logs, eventName: "TransactionEvent" }).find((l) => l.address.toLowerCase() === account.toLowerCase());
    if (!ev) throw new Error("no TransactionEvent in the receipt");
    const txId = ev.args.txId;
    const rec2 = await pub.readContract({ address: account, abi: accountAbi, functionName: "getTransaction", args: [txId], account: owner });
    const [to, amt] = decodeAbiParameters([{ type: "address" }, { type: "uint256" }], rec2.params.executionParams);
    if (rec2.status !== 1 || to.toLowerCase() !== buyer.toLowerCase() || amt !== amount || rec2.params.target.toLowerCase() !== token.toLowerCase()) {
      throw new Error(`held record does not match (status ${rec2.status})`);
    }
    // the model's reason on chain: UTF-8 calldata of a zero-value memo from the side agent key to itself
    const memo = `PUBLIC PLAN SIDE-2 HELD SALE ${label} | account ${account} txId ${txId} | model ${llm.provider} ${llm.model} decided: ${d.decision} ${(Number(amount) / 1e18).toLocaleString("en-US")} tokens to ${buyer} at ${per1M(f.offerWad).toPrecision(4)} ETH per 1M (its Posted offer ${postTx}) | reason: ${d.reason} | held by rule: ${why.join("; ")}`;
    const memoTx = await wallet.sendTransaction({ to: signer.address, value: 0n, data: toHex(memo) });
    const m = await pub.waitForTransactionReceipt({ hash: memoTx });
    if (m.status !== "success") throw new Error(`memo failed: ${memoTx}`);
    Object.assign(out, { held: true, txId, releaseTime: rec2.releaseTime, heldTx, heldBlock: Number(r.blockNumber), memoTx, memo });
  } else {
    out.held = false;
    out.note = d.decision === "wait" ? "the model declined; nothing sent" : belowLimit ? "the offer is below the limit; refused by code, nothing sent" : "not sensitive by the rule; this side account has no plan, so nothing is sent (the live plan would sell straight through its plan)";
  }

  const file = `${dir}/${name}.agent.json`;
  const log = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { chainId: rec.chainId, account, decisions: [] };
  log.decisions.push({ at: new Date().toISOString(), ...out, prompt, reply, facts: f });
  writeFileSync(file, bigintJson(log) + "\n");
  console.log(JSON.stringify(out, (_, x) => (typeof x === "bigint" ? x.toString() : x)));
}

if (process.argv[1]?.endsWith("held.ts")) await main();
