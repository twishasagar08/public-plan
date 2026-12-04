import { chat } from "./llm.js";

/** What the agent knows when the next tranche is due. Prices are wei of ETH per 1e18 token units. */
export type Facts = {
  trancheIndex: number;
  tranches: number;
  amount: bigint;
  quoteOut: bigint; // best Uniswap quote for the whole tranche
  spotPriceWad: bigint; // price for a tiny trade
  minPriceWad: bigint; // the plan's limit price
  impactBps: number; // how much the whole tranche moves the price
  apiImpactBps?: number; // Uniswap Trading API's own estimate, when a key is set
};

export type Venue = "swap" | "auction" | "wait";
export type Decision = { venue: Venue; blocks: number; reason: string; by: "model" | "rules" };

/** Auction lengths in Base blocks (2 s each). Each divides 1e7, as the CCA release schedule requires. */
export const AUCTION_BLOCKS = [500, 1000, 1250, 2000, 2500] as const;

/** What the plan allows right now. The contract enforces the limit price too; this only avoids wasted gas. */
export function allowedVenues(f: Facts, maxSwapImpactBps: number): Venue[] {
  if (f.spotPriceWad < f.minPriceWad) return ["wait"]; // even a tiny sale would be below the limit price
  const fullTrancheClears = f.quoteOut * 10n ** 18n >= f.amount * f.minPriceWad;
  const venues: Venue[] = ["auction", "wait"];
  if (fullTrancheClears && f.impactBps <= maxSwapImpactBps * 3) venues.unshift("swap");
  return venues;
}

/** The fallback when no model answers, and the reference the model is checked against. */
export function ruleDecision(f: Facts, maxSwapImpactBps: number): Decision {
  const allowed = allowedVenues(f, maxSwapImpactBps);
  if (!allowed.includes("auction")) {
    return { venue: "wait", blocks: 0, reason: "Market price is below the plan's limit price, so this tranche waits.", by: "rules" };
  }
  if (allowed.includes("swap") && f.impactBps <= maxSwapImpactBps) {
    return {
      venue: "swap",
      blocks: 0,
      reason: `Selling by swap: the whole tranche moves the price ${(f.impactBps / 100).toFixed(2)}%, within the ${(maxSwapImpactBps / 100).toFixed(2)}% the plan tolerates.`,
      by: "rules",
    };
  }
  return {
    venue: "auction",
    blocks: 1250,
    reason: `Selling by auction: a swap would move the price ${(f.impactBps / 100).toFixed(2)}%, so buyers bid over about 42 minutes, never below the limit price.`,
    by: "rules",
  };
}

export function parseDecision(text: string, allowed: Venue[]): Omit<Decision, "by"> | null {
  try {
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    const venue = json.venue as Venue;
    if (!allowed.includes(venue)) return null;
    const blocks = venue === "auction" ? Number(json.blocks) : 0;
    if (venue === "auction" && !AUCTION_BLOCKS.includes(blocks as (typeof AUCTION_BLOCKS)[number])) return null;
    const reason = String(json.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
    if (reason.length < 10) return null;
    return { venue, blocks, reason };
  } catch {
    return null;
  }
}

/** Asks the model to choose how to sell, within what the plan allows; falls back to the rules. */
export async function decide(f: Facts, maxSwapImpactBps: number): Promise<Decision> {
  const allowed = allowedVenues(f, maxSwapImpactBps);
  const fallback = ruleDecision(f, maxSwapImpactBps);
  const eth = (wei: bigint) => (Number(wei) / 1e18).toPrecision(4);
  const prompt = [
    `You sell tranche ${f.trancheIndex + 1} of ${f.tranches} in a public token sale plan on Base.`,
    `The schedule, tranche size and limit price are enforced on-chain; you only choose how to sell this tranche.`,
    `Facts: tranche ${eth(f.amount)} tokens; best Uniswap quote ${eth(f.quoteOut)} ETH;`,
    `spot price ${eth(f.spotPriceWad)} ETH per token; limit price ${eth(f.minPriceWad)} ETH per token;`,
    `selling it all at once moves the price ${(f.impactBps / 100).toFixed(2)}%` +
      (f.apiImpactBps === undefined ? "." : ` (Uniswap Trading API says ${(f.apiImpactBps / 100).toFixed(2)}%).`),
    `The plan tolerates ${(maxSwapImpactBps / 100).toFixed(2)}% impact for a swap.`,
    `Options allowed now: ${allowed.join(", ")}. "swap" sells at once; "auction" runs a Uniswap CCA auction whose floor is the limit price,`,
    `for ${AUCTION_BLOCKS.join(", ")} blocks (2 s each); "wait" skips this tick.`,
    `Reply with JSON only: {"venue": ..., "blocks": number (0 unless auction), "reason": one or two plain present-tense sentences for token holders on the public page, saying why this venue fits now, e.g. "Selling by swap because ..."; do not claim the sale already happened}.`,
  ].join("\n");
  try {
    const parsed = parseDecision(await chat(prompt), allowed);
    if (parsed) return { ...parsed, by: "model" };
  } catch (e) {
    console.warn(`model unavailable, using rules: ${(e as Error).message}`);
  }
  return fallback;
}
