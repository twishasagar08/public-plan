import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, type Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ROOT, type Config } from "./config.js";

// ABIs are exported from contracts/out by `npm run abi`, so the agent runs without compiling Solidity
const abi = (name: string) => JSON.parse(readFileSync(`${ROOT}agent/abi/${name}.json`, "utf8")) as Abi;

export const planAbi = abi("PublicPlan");

export function connect(cfg: Config) {
  if (!cfg.agentPk) throw new Error("Missing AGENT_PK. Copy agent/.env.example to agent/.env and fill it in.");
  const transport = http(cfg.rpc);
  const signer = privateKeyToAccount(cfg.agentPk);
  if (signer.address.toLowerCase() !== cfg.deployment.agent.toLowerCase()) {
    throw new Error(`AGENT_PK is ${signer.address}, but the plan's agent is ${cfg.deployment.agent}`);
  }
  return {
    pub: createPublicClient({ chain: cfg.net.chain, transport }),
    wallet: createWalletClient({ chain: cfg.net.chain, transport, account: signer }),
    signer,
  };
}

export type Chain = ReturnType<typeof connect>;

/** Refuses to go on when the RPC serves another chain than the deployment's, so a testnet run never signs for mainnet. */
export async function assertChain(c: Pick<Chain, "pub">, cfg: Config) {
  const id = await c.pub.getChainId();
  if (id !== cfg.deployment.chainId) {
    throw new Error(`RPC ${cfg.rpc} serves chain ${id}, but deployment ${cfg.name} is on chain ${cfg.deployment.chainId}`);
  }
}

let logRange = Number(process.env.LOG_RANGE ?? 0); // 0: ask for the whole range until the RPC names its limit

/** The block span the RPC refused with, if its error names one ("limited to a 200 range", "over 100 blocks"). */
export function rangeLimit(message: string): number | null {
  const m = message.match(/limited to a (\d+) range|over (\d+) blocks|range (?:is )?(?:too large|exceeds)[^\d]*(\d+)/i);
  return m ? Number(m[1] ?? m[2] ?? m[3]) : null;
}

/** getLogs over any span: public RPCs cap the range (Base Sepolia's at 200 blocks, about 40 s), so ask in chunks,
 * a few at a time, once the RPC has said what it allows. */
export async function logsInChunks<T>(get: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint): Promise<T[]> {
  if (from > to) return [];
  if (!logRange) {
    try {
      return await get(from, to);
    } catch (e) {
      const n = rangeLimit((e as Error).message);
      if (!n) throw e;
      logRange = n;
    }
  }
  const spans: [bigint, bigint][] = [];
  for (let lo = from; lo <= to; lo += BigInt(logRange)) {
    const hi = lo + BigInt(logRange) - 1n;
    spans.push([lo, hi > to ? to : hi]);
  }
  const out: T[] = [];
  for (let i = 0; i < spans.length; i += 8) {
    const part = await Promise.all(spans.slice(i, i + 8).map(([lo, hi]) => get(lo, hi)));
    for (const p of part) out.push(...p);
  }
  return out;
}
