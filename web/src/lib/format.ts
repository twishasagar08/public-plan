import { formatEther } from "viem";

const n = (v: string | bigint) => Number(formatEther(BigInt(v)));
export const tokens = (v: string | bigint) => n(v).toLocaleString("en-US", { maximumFractionDigits: 0 });
export const eth = (v: string | bigint, digits = 4) => n(v).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 2 });
/** Price of a million tokens in ETH, given wei of ETH per 1e18 token units (memecoin prices are tiny per token). */
export const price = (wad: string | bigint) => `${(n(wad) * 1e6).toPrecision(3)} ETH per 1M`;
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function duration(sec: number) {
  const s = Math.max(0, Math.round(sec));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return h ? `${d}d ${h}h` : `${d} day${d > 1 ? "s" : ""}`;
  if (h) return m ? `${h}h ${m}m` : `${h} hour${h > 1 ? "s" : ""}`;
  if (m) return s % 60 ? `${m}m ${s % 60}s` : `${m} minute${m > 1 ? "s" : ""}`;
  return `${s}s`;
}

export const when = (t: number) =>
  new Date(t * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
