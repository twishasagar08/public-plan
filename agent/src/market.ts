import { parseAbi, type Address } from "viem";
import type { Config } from "./config.js";
import type { Chain } from "./chain.js";

const quoterAbi = parseAbi([
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)",
]);

/** Pools the agent quotes; PublicPlan.sellBySwap refuses any other fee tier. */
export const FEE_TIERS = [500, 3000, 10000] as const;

export type Market = { fee: number; quoteOut: bigint; spotPriceWad: bigint; impactBps: number; apiImpactBps?: number };

async function quote(c: Chain, cfg: Config, token: Address, amountIn: bigint, fee: number): Promise<bigint | null> {
  try {
    const { result } = await c.pub.simulateContract({
      address: cfg.net.quoterV2,
      abi: quoterAbi,
      functionName: "quoteExactInputSingle",
      args: [{ tokenIn: token, tokenOut: cfg.net.weth, amountIn, fee, sqrtPriceLimitX96: 0n }],
    });
    return result[0];
  } catch {
    return null; // no pool at this fee tier, or not enough liquidity
  }
}

/** Best Uniswap v3 quote for selling `amount` into WETH, and how far the whole tranche moves the price. */
export async function readMarket(c: Chain, cfg: Config, token: Address, amount: bigint): Promise<Market | null> {
  let best: { fee: number; out: bigint } | null = null;
  for (const fee of FEE_TIERS) {
    const out = await quote(c, cfg, token, amount, fee);
    if (out !== null && (!best || out > best.out)) best = { fee, out };
  }
  if (!best || best.out === 0n) return null;
  const ref = amount / 1000n > 0n ? amount / 1000n : 1n;
  const refOut = (await quote(c, cfg, token, ref, best.fee)) ?? 0n;
  if (refOut === 0n) return null;
  const spotPriceWad = (refOut * 10n ** 18n) / ref;
  const fullPriceWad = (best.out * 10n ** 18n) / amount;
  const impactBps = Number(((spotPriceWad - fullPriceWad) * 10_000n) / spotPriceWad);
  const market: Market = { fee: best.fee, quoteOut: best.out, spotPriceWad, impactBps: Math.max(0, impactBps) };
  market.apiImpactBps = await tradingApiImpact(cfg, token, amount);
  return market;
}

/** Second opinion from the Uniswap Trading API (all pools and routes), when an API key is set. */
async function tradingApiImpact(cfg: Config, token: Address, amount: bigint): Promise<number | undefined> {
  if (!cfg.uniswapApiKey || !cfg.net.tradingApi) return undefined; // the API quotes mainnets only
  try {
    const res = await fetch("https://trade-api.gateway.uniswap.org/v1/quote", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": cfg.uniswapApiKey },
      body: JSON.stringify({
        type: "EXACT_INPUT",
        amount: amount.toString(),
        tokenInChainId: cfg.deployment.chainId,
        tokenOutChainId: cfg.deployment.chainId,
        tokenIn: token,
        tokenOut: cfg.net.weth,
        swapper: cfg.deployment.plan,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return undefined;
    const impact = Number((await res.json())?.quote?.priceImpact);
    return Number.isFinite(impact) ? Math.round(impact * 100) : undefined; // API reports percent
  } catch {
    return undefined;
  }
}
