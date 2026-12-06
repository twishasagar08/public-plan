import { NETWORKS } from "./config.js";
import { chat } from "./llm.js";
import { trancheName } from "./plan.js";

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
export type Decision = { venue: Venue; blocks: number; reason: string; by: "model" | "rules"; reply?: string };

/** Auction lengths in blocks (0.2 s each on Base and Base Sepolia, so about 17 to 42 minutes). Each divides 1e7, as the
 * CCA release schedule requires, and lies within the plan's MIN_AUCTION_BLOCKS..MAX_AUCTION_BLOCKS (plan.test.ts checks). */
export const AUCTION_BLOCKS = [5000, 6250, 8000, 10000, 12500] as const;

/** The fixed rules' auction length: 6250 blocks, about 21 minutes at 0.2 s. */
export const RULES_BLOCKS = 6250;

/** What the plan allows right now. The contract enforces the limit price too; this only avoids wasted gas. */
export function allowedVenues(f: Facts, maxSwapImpactBps: number): Venue[] {
  if (f.spotPriceWad < f.minPriceWad) return ["wait"]; // even a tiny sale would be below the limit price
  const fullTrancheClears = f.quoteOut * 10n ** 18n >= f.amount * f.minPriceWad;
  const venues: Venue[] = ["auction", "wait"];
  if (fullTrancheClears && f.impactBps <= maxSwapImpactBps * 3) venues.unshift("swap");
  return venues;
}

/** The fallback when no model answers, and the reference the model is checked against. */
/** The chain the plan runs on, as the model and the public reason name it. */
export type NetInfo = { name: string; blockSeconds: number };
const BASE_NET: NetInfo = { name: NETWORKS[8453].name, blockSeconds: NETWORKS[8453].blockSeconds };

/** "5000 blocks (about 17 minutes), 6250 blocks (about 21 minutes), ..." so the model reads each length as time, not only blocks. */
export const lengthsAsTime = (blockSeconds: number) => AUCTION_BLOCKS.map((b) => `${b} blocks (${auctionTime(b, blockSeconds)})`).join(", ");

/** "about 17 minutes" for 5000 blocks of 0.2 s; seconds when it is under two minutes. */
export function auctionTime(blocks: number, blockSeconds: number) {
  const s = blocks * blockSeconds;
  return s < 120 ? `about ${Math.round(s)} seconds` : `about ${Math.round(s / 60)} minutes`;
}

export function ruleDecision(f: Facts, maxSwapImpactBps: number, net: NetInfo = BASE_NET): Decision {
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
    blocks: RULES_BLOCKS,
    reason: `Selling by auction: a swap would move the price ${(f.impactBps / 100).toFixed(2)}%, so buyers bid over ${auctionTime(RULES_BLOCKS, net.blockSeconds)}, never below the limit price.`,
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
export async function decide(f: Facts, maxSwapImpactBps: number, net: NetInfo = BASE_NET): Promise<Decision> {
  const allowed = allowedVenues(f, maxSwapImpactBps);
  const fallback = ruleDecision(f, maxSwapImpactBps, net);
  const eth = (wei: bigint) => (Number(wei) / 1e18).toPrecision(4);
  const prompt = [
    `You sell ${trancheName(f.trancheIndex, f.tranches)} in a public token sale plan on ${net.name}.`,
    `The schedule, tranche size and limit price are enforced on-chain; you only choose how to sell this tranche.`,
    `Facts: tranche ${eth(f.amount)} tokens; best Uniswap quote ${eth(f.quoteOut)} ETH;`,
    `spot price ${eth(f.spotPriceWad)} ETH per token; limit price ${eth(f.minPriceWad)} ETH per token;`,
    `selling it all at once moves the price ${(f.impactBps / 100).toFixed(2)}%` +
      (f.apiImpactBps === undefined ? "." : ` (Uniswap Trading API says ${(f.apiImpactBps / 100).toFixed(2)}%).`),
    `The plan tolerates ${(maxSwapImpactBps / 100).toFixed(2)}% impact for a swap.`,
    `Options allowed now: ${allowed.join(", ")}. "swap" sells at once; "auction" runs a Uniswap CCA auction whose floor is the limit price,`,
    `for one of ${lengthsAsTime(net.blockSeconds)} (a block every ${net.blockSeconds} s on ${net.name}); "wait" skips this tick.`,
    `Reply with JSON only: {"venue": ..., "blocks": number (0 unless auction), "reason": one or two plain present-tense sentences for token holders on the public page, saying why this venue fits now, e.g. "Selling by swap because ..."; do not claim the sale already happened}.`,
  ].join("\n");
  try {
    const reply = await chat(prompt);
    const parsed = parseDecision(reply, allowed);
    if (parsed) return { ...parsed, by: "model", reply };
    console.warn(`model reply did not parse as an allowed decision, using rules: ${reply.slice(0, 200)}`);
  } catch (e) {
    console.warn(`model unavailable, using rules: ${(e as Error).message}`);
  }
  return fallback;
}
