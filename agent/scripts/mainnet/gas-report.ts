// What each wallet's transactions would cost on Base, measured on a fork: gas used × Base's current gas price, plus the
// L1 data fee from Base's GasPriceOracle (an upper bound per transaction size). Usage: gas-report.ts <fromBlock> [rpc]
import { createPublicClient, http, parseAbi, type Address } from "viem";
import { base } from "viem/chains";

const fork = createPublicClient({ chain: base, transport: http(process.argv[3] ?? "http://127.0.0.1:8547") });
const live = createPublicClient({ chain: base, transport: http("https://base-rpc.publicnode.com") });
const oracle = { address: "0x420000000000000000000000000000000000000F" as Address, abi: parseAbi(["function getL1FeeUpperBound(uint256) view returns (uint256)"]) };
const from = BigInt(process.argv[2]);
const to = await fork.getBlockNumber();
const gasPrice = await live.getGasPrice();
const per = new Map<string, { txs: number; gas: bigint; l1: bigint }>();
// WALLETS="NAME=0x..,NAME=0x.." limits the report to our own wallets and labels them
const names = new Map((process.env.WALLETS ?? "").split(",").filter(Boolean).map((x) => { const [n, a] = x.split("="); return [a.toLowerCase(), n] as const; }));
for (let b = from; b <= to; b++) {
  const block = await fork.getBlock({ blockNumber: b, includeTransactions: true });
  for (const tx of block.transactions) {
    const r = await fork.getTransactionReceipt({ hash: tx.hash });
    const size = BigInt((tx.input.length - 2) / 2 + 120); // calldata plus the signed envelope
    const l1 = (await live.readContract({ ...oracle, functionName: "getL1FeeUpperBound", args: [size] })) as bigint;
    const k = tx.from.toLowerCase();
    if (names.size && !names.has(k)) continue;
    const e = per.get(k) ?? { txs: 0, gas: 0n, l1: 0n };
    per.set(k, { txs: e.txs + 1, gas: e.gas + r.gasUsed, l1: e.l1 + l1 });
  }
}
console.log(`Base gas price now ${Number(gasPrice) / 1e9} gwei; blocks ${from}-${to}`);
let total = 0n;
for (const [a, e] of per) {
  const cost = e.gas * gasPrice + e.l1;
  total += cost;
  console.log(`${names.get(a) ?? a} ${e.txs} txs, ${e.gas} gas, L1 ≤ ${(Number(e.l1) / 1e18).toFixed(9)} ETH -> ≤ ${(Number(cost) / 1e18).toFixed(9)} ETH`);
}
console.log(`total ≤ ${(Number(total) / 1e18).toFixed(9)} ETH`);
