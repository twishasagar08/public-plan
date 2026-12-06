// The model decides one plan-side sale into the PlanGuardHook v4 pool (deployments/base-sepolia-v4.*), sent through the
// same PoolSwapTest router scripts/testnet/v4-hook.sh uses. The plan side is the founder key acting as this side plan's
// agent (the plan's agent() is the founder), not the live plan's agent. One run, once:
//   1. reads the side plan (trancheMax, tranches, interval, nextAt, limit), the hook's counters and the pool price, and
//      quotes a few sell sizes with eth_call (ETH out, or the hook's OffPlan reason)
//   2. asks OpenAI gpt-5.4-mini (agent/src/llm.ts, fresh) whether and how much to sell, within trancheMax, with a reason
//   3. sends that sell (the hook emits PlanSale)
//   4. operator probe, not a model decision: the same sell again at once, which the hook refuses (OffPlan "too early: interval")
// Appends both txs and the model's reason to deployments/base-sepolia-v4.{txs,links.md}.
// Env: TEST_PK (founder), OPENAI_API_KEY. RPC (default https://sepolia.base.org).
import { appendFileSync, readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, decodeErrorResult, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { rpc } from "../src/chain.js";
import { ROOT } from "../src/config.js";
import { chat, llmIdentity } from "../src/llm.js";

const NAME = "base-sepolia-v4", EX = "https://sepolia.basescan.org";
const d = JSON.parse(readFileSync(`${ROOT}deployments/${NAME}.json`, "utf8"));
const pk = process.env.TEST_PK as Hex;
if (!pk) throw new Error("TEST_PK not set");
const me = privateKeyToAccount(pk);
const transport = rpc(process.env.RPC || "https://sepolia.base.org");
const pub = createPublicClient({ chain: baseSepolia, transport });
const wallet = createWalletClient({ chain: baseSepolia, transport, account: me });

const planAbi = parseAbi(["function agent() view returns (address)", "function trancheMax() view returns (uint128)", "function tranches() view returns (uint16)",
  "function interval() view returns (uint32)", "function nextAt() view returns (uint64)", "function minPriceWad() view returns (uint256)"]);
const hookAbi = parseAbi(["function lastPlanSellAt() view returns (uint64)", "function planSold() view returns (uint256)", "function planProceeds() view returns (uint256)"]);
const swapAbi = parseAbi(["struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }", "struct TestSettings { bool takeClaims; bool settleUsingBurn; }",
  "function swap(PoolKey key, SwapParams params, TestSettings testSettings, bytes hookData) payable returns (int256)"]);
const errAbi = parseAbi(["error WrappedError(address target, bytes4 selector, bytes reason, bytes details)", "error OffPlan(string why)"]);

const read = <T>(address: Hex, abi: typeof planAbi | typeof hookAbi, functionName: string) => pub.readContract({ address, abi, functionName } as never) as Promise<T>;
const [agent, trancheMax, tranches, interval, nextAt, minPriceWad] = await Promise.all(
  ["agent", "trancheMax", "tranches", "interval", "nextAt", "minPriceWad"].map((f) => read<bigint | number | Hex>(d.plan, planAbi, f)));
if ((agent as string).toLowerCase() !== me.address.toLowerCase()) throw new Error("TEST_PK is not this side plan's agent");
const [lastSell, planSold, planProceeds] = await Promise.all(["lastPlanSellAt", "planSold", "planProceeds"].map((f) => read<bigint>(d.hook, hookAbi, f)));

// pool price from PoolManager slot0 (the hook reads it the same way); currency0 is ETH, so ETH per token = (2^96 / sqrtP)^2
const id = keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
  ["0x0000000000000000000000000000000000000000", d.token, d.fee, d.tickSpacing, d.hook]));
const slot0 = await pub.readContract({ address: d.poolManager, abi: parseAbi(["function extsload(bytes32) view returns (bytes32)"]), functionName: "extsload",
  args: [keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [id, 6n]))] });
const sqrtP = BigInt(slot0) & ((1n << 160n) - 1n);
const ethPerToken = (2 ** 96 / Number(sqrtP)) ** 2;

const key = { currency0: "0x0000000000000000000000000000000000000000" as Hex, currency1: d.token as Hex, fee: d.fee, tickSpacing: d.tickSpacing, hooks: d.hook as Hex };
const MAX_LIMIT = 1461446703485210103287273052203988822378723970341n; // v4 MAX_SQRT_PRICE - 1 (selling tokens: oneForZero)
const sellData = (amount: bigint) => encodeFunctionData({ abi: swapAbi, functionName: "swap",
  args: [key, { zeroForOne: false, amountSpecified: -amount, sqrtPriceLimitX96: MAX_LIMIT }, { takeClaims: false, settleUsingBurn: false }, "0x"] });

/** eth_call of a plan-side sell: ETH out, or the hook's OffPlan reason. */
async function quote(amount: bigint): Promise<{ eth: bigint } | { why: string }> {
  try {
    const r = await pub.call({ account: me.address, to: d.poolSwapTest, data: sellData(amount) });
    return { eth: BigInt.asIntN(128, BigInt(r.data!) >> 128n) };
  } catch (e) {
    const raw = (e as { walk: (f: (x: unknown) => boolean) => { data?: Hex } | null }).walk((x) => typeof (x as { data?: unknown })?.data === "string")?.data;
    if (!raw) return { why: String(e).slice(0, 200) };
    const w = decodeErrorResult({ abi: errAbi, data: raw });
    const inner = w.errorName === "WrappedError" ? decodeErrorResult({ abi: errAbi, data: w.args[2] as Hex }) : w;
    return { why: inner.errorName === "OffPlan" ? String(inner.args[0]) : inner.errorName };
  }
}

const tok = (v: bigint) => (Number(v) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 2 });
const now = Math.floor(Date.now() / 1000);
const sizes = [250n, 500n, 1000n, 2000n, 3000n, 4000n, 5000n, 6000n].map((n) => n * 10n ** 18n);
const quotes = await Promise.all(sizes.map(quote));
const quoteLines = sizes.map((s, i) => {
  const q = quotes[i];
  return "eth" in q ? `- sell ${tok(s)} tokens: ${Number(q.eth) / 1e18} ETH out, average ${(Number(q.eth) / Number(s)).toExponential(4)} ETH per token`
    : `- sell ${tok(s)} tokens: the hook refuses (OffPlan "${q.why}")`;
}).join("\n");

const facts = `Plan (public, on chain): tranches ${tranches} of at most ${tok(trancheMax as bigint)} tokens each, at least ${interval} s apart, limit price ${Number(minPriceWad) / 1e18} ETH per token, next sale allowed from unix ${nextAt}.
Sold so far through this pool's hook: ${tok(planSold)} tokens for ${Number(planProceeds) / 1e18} ETH; last plan-side sell at unix ${lastSell}; now is unix ${now}.
Pool (Uniswap v4, ETH / token, 0.3% fee, about 0.01 ETH of liquidity): current price ${ethPerToken.toExponential(4)} ETH per token.
Quotes for a sell now (eth_call against the live pool and hook):
${quoteLines}`;
const prompt = `You are the selling agent for a token holder who has published a sale plan. The pool's hook enforces the plan: a sale over the tranche size, too soon, or that pushes the price under the limit is refused.
Decide whether to sell now in this pool and how many tokens (whole tokens, 0 to ${tok(trancheMax as bigint)}). Selling more raises more ETH now but moves the price toward the limit and leaves less room for the remaining tranches; selling nothing is allowed.
${facts}
Answer with JSON only: {"sell": <whole tokens, 0 if none>, "reason": "<one or two sentences>"}`;

const answer = await chat(prompt, { provider: "openai", fresh: true, effort: "low" });
const m = JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)) as { sell: number; reason: string };
const who = llmIdentity({ provider: "openai", effort: "low" });
console.log(facts, "\n\nmodel:", who.model, JSON.stringify(m));
if (!Number.isInteger(m.sell) || m.sell < 0) throw new Error(`model answer not a whole token count: ${answer}`);
const amount = BigInt(m.sell) * 10n ** 18n;

const txs = `${ROOT}deployments/${NAME}.txs`, md = `${ROOT}deployments/${NAME}.links.md`;
const log = (label: string, h: Hex, what: string) => { appendFileSync(txs, `${label} ${h}\n`); appendFileSync(md, `- ${what}: ${EX}/tx/${h}\n`); console.log(label, h); };
appendFileSync(md, `\n### Model-decided sale (agent/scripts/v4-model-sale.ts)
The model (${who.provider} ${who.model}, reasoning effort low) was given the side plan's public terms, the hook's counters, the pool price and
eth_call quotes, and chose the size; the script checks it against trancheMax and an eth_call, then sends it with the
plan's agent key. The plan side is still the founder key acting as this side plan's agent (not the live plan's agent).
What the model saw:
${facts.split("\n").map((l) => `> ${l}`).join("\n")}

Model answer: sell ${m.sell} tokens. Reason: "${m.reason}"
`);
if (amount === 0n || amount > (trancheMax as bigint)) {
  appendFileSync(md, `- no sale sent: the model chose ${m.sell} tokens${amount > (trancheMax as bigint) ? ", over trancheMax; the script does not send it" : ""}\n`);
  process.exit(0);
}
const pre = await quote(amount);
if (!("eth" in pre)) {
  appendFileSync(md, `- no sale sent: an eth_call of the model's ${m.sell} tokens is refused by the hook (OffPlan "${pre.why}")\n`);
  process.exit(1);
}
const h1 = await wallet.sendTransaction({ to: d.poolSwapTest, data: sellData(amount), gas: 500_000n });
const r1 = await pub.waitForTransactionReceipt({ hash: h1 });
if (r1.status !== "success") throw new Error(`model sale reverted: ${h1}`);
log("modelPlanSell", h1, `the model's sale: plan side (founder key, this side plan's agent) sells ${m.sell} tokens through PoolSwapTest; passes, the hook emits PlanSale`);

// operator probe, not a model decision: the model's sale repeated at once must hit the hook's interval
const again = await quote(amount);
if ("eth" in again || again.why !== "too early: interval") throw new Error(`repeat sale was not refused for the interval: ${JSON.stringify(again, (_, v) => typeof v === "bigint" ? String(v) : v)}`);
const h2 = await wallet.sendTransaction({ to: d.poolSwapTest, data: sellData(amount), gas: 500_000n });
const r2 = await pub.waitForTransactionReceipt({ hash: h2 });
if (r2.status !== "reverted" || r2.gasUsed >= 500_000n) throw new Error(`repeat sale did not revert cleanly: ${h2}`);
log("REFUSED:modelSellRepeat", h2, `REFUSED by the hook: operator probe (not a model decision), the model's ${m.sell}-token sale sent again right after, sooner than the plan's ${interval} s interval (PoolManager WrappedError around PlanGuardHook OffPlan("too early: interval"); gas used ${r2.gasUsed} of 500000)`);
const [sold2, proceeds2] = await Promise.all(["planSold", "planProceeds"].map((f) => read<bigint>(d.hook, hookAbi, f)));
appendFileSync(md, `\nAfter the model's sale the hook's counters read planSold ${tok(sold2)} tokens and planProceeds ${Number(proceeds2) / 1e18} ETH.\n`);
