import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, type Abi, type PublicClient } from "viem";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ROOT, type Config } from "./config.js";

// ABIs are exported from contracts/out by `npm run abi`, so the agent runs without compiling Solidity
const abi = (name: string) => JSON.parse(readFileSync(`${ROOT}agent/abi/${name}.json`, "utf8")) as Abi;

export const planAbi = abi("PublicPlan");

/** An RPC transport that rides out rate limits: viem retries a 429 (and 5xx, timeouts) after 1, 2, 4, 8, 16 s, or after
 * the Retry-After the RPC sends. RPC_RETRIES and RPC_RETRY_MS change that. */
export const rpc = (url: string) => http(url, { retryCount: Number(process.env.RPC_RETRIES || 5), retryDelay: Number(process.env.RPC_RETRY_MS || 1000) });

/** Clients for one key: state and signing on RPC_URL; event logs on LOG_RPC_URL when set (public RPCs cap eth_getLogs
 * very differently: sepolia.base.org at 200 blocks, base-sepolia-rpc.publicnode.com at 50,000). */
export function clients(cfg: Config, pk: Hex) {
  const transport = rpc(cfg.rpc);
  const signer = privateKeyToAccount(pk);
  const pub = createPublicClient({ chain: cfg.net.chain, transport });
  const logs = cfg.logRpc && cfg.logRpc !== cfg.rpc ? createPublicClient({ chain: cfg.net.chain, transport: rpc(cfg.logRpc) }) : pub;
  return {
    pub,
    logs: logs as PublicClient,
    wallet: createWalletClient({ chain: cfg.net.chain, transport, account: signer }),
    signer,
    rpcs: { pub: cfg.rpc, logs: cfg.logRpc && cfg.logRpc !== cfg.rpc ? cfg.logRpc : cfg.rpc },
  };
}

/** Read-only clients, for scripts that only check the chain (no key needed). */
export function readClients(cfg: Config) {
  const pub = createPublicClient({ chain: cfg.net.chain, transport: rpc(cfg.rpc) });
  const wide = cfg.logRpc && cfg.logRpc !== cfg.rpc;
  return { pub, logs: (wide ? createPublicClient({ chain: cfg.net.chain, transport: rpc(cfg.logRpc!) }) : pub) as PublicClient, rpcs: { pub: cfg.rpc, logs: wide ? cfg.logRpc! : cfg.rpc } };
}

export function connect(cfg: Config) {
  if (!cfg.agentPk) throw new Error("Missing AGENT_PK. Copy agent/.env.example to agent/.env and fill it in.");
  const c = clients(cfg, cfg.agentPk);
  if (c.signer.address.toLowerCase() !== cfg.deployment.agent.toLowerCase()) {
    throw new Error(`AGENT_PK is ${c.signer.address}, but the plan's agent is ${cfg.deployment.agent}`);
  }
  return c;
}

export type Chain = ReturnType<typeof connect>;

/** Refuses to go on when the RPC serves another chain than the deployment's, so a testnet run never signs for mainnet. */
export async function assertChain(c: Pick<Chain, "pub">, cfg: Config) {
  const id = await c.pub.getChainId();
  if (id !== cfg.deployment.chainId) {
    throw new Error(`RPC ${cfg.rpc} serves chain ${id}, but deployment ${cfg.name} is on chain ${cfg.deployment.chainId}`);
  }
}

// the getLogs span each RPC allows, learned from its error (or LOG_RANGE for RPC_URL); 0: ask for the whole range first
const logRanges = new Map<string, number>();
const envRange = Number(process.env.LOG_RANGE ?? 0);

/** The block span the RPC refused with, if its error names one ("limited to a 200 range", "over 100 blocks",
 * publicnode's "exceed maximum block range: 50000"). */
export function rangeLimit(message: string): number | null {
  const m = message.match(/limited to a (\d+) range|over (\d+) blocks|range (?:is )?(?:too large|exceeds)[^\d]*(\d+)|exceed maximum block range:? (\d+)/i);
  return m ? Number(m[1] ?? m[2] ?? m[3] ?? m[4]) : null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const isRateLimit = (message: string) => /\b429\b|rate.?limit|too many requests|request limit|over rate/i.test(message);

/** Runs `f` again after 1, 2, 4, 8 s while the RPC answers 429 (rate limited); any other error, or a fifth 429, is thrown.
 * Never returns a partial answer: a scan that cannot finish fails, so an unread book is never taken for an empty one. */
export async function withRetry<T>(f: () => Promise<T>, tries = 5, baseMs = Number(process.env.RETRY_BASE_MS ?? 1000)): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= tries - 1 || !isRateLimit((e as Error).message)) throw e;
      await sleep(baseMs * 2 ** i);
    }
  }
}

/** getLogs over any span: public RPCs cap the range, so ask in chunks, a few at a time, once the RPC has said what
 * it allows. `rpc` names the endpoint, so each one's limit is learned separately. */
export async function logsInChunks<T>(get: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint, rpc = "default"): Promise<T[]> {
  if (from > to) return [];
  let range = logRanges.get(rpc) ?? (rpc === "default" || rpc === process.env.RPC_URL ? envRange : 0);
  if (!range) {
    try {
      return await withRetry(() => get(from, to));
    } catch (e) {
      const n = rangeLimit((e as Error).message);
      if (!n) throw e;
      logRanges.set(rpc, n);
      range = n;
    }
  }
  const spans: [bigint, bigint][] = [];
  for (let lo = from; lo <= to; lo += BigInt(range)) {
    const hi = lo + BigInt(range) - 1n;
    spans.push([lo, hi > to ? to : hi]);
  }
  const out: T[] = [];
  for (let i = 0; i < spans.length; i += 8) {
    const part = await Promise.all(spans.slice(i, i + 8).map(([lo, hi]) => withRetry(() => get(lo, hi))));
    for (const p of part) out.push(...p);
  }
  return out;
}

/** The newest blocks are always read from RPC_URL, the node that took the agent's own last transaction, so a log RPC
 * a few blocks behind can never hide a post the agent just made (which would make it post OPEN or a question twice). */
export const TAIL_BLOCKS = 150n;
const scanned = new Map<string, { from: bigint; to: bigint; logs: unknown[] }>();

export type LogClients = { pub: Pick<PublicClient, "getBlockNumber">; logs: Pick<PublicClient, "getBlockNumber">; rpcs: { pub: string; logs: string } };

/** Event logs from `from` to `to`. Older blocks come from LOG_RPC_URL in wide spans and are kept under `key`, so the
 * next scan with the same key only reads blocks it has not seen; the last TAIL_BLOCKS always come fresh from RPC_URL. */
export async function scanLogs<T, C extends LogClients>(
  c: C,
  key: string,
  get: (client: C["pub"] | C["logs"], from: bigint, to: bigint) => Promise<T[]>,
  from: bigint,
  to: bigint,
): Promise<T[]> {
  if (from > to) return [];
  let split = to - TAIL_BLOCKS + 1n; // first block read from RPC_URL
  if (split < from) split = from;
  if (split > from && c.logs !== c.pub) {
    const head = await withRetry(() => c.logs.getBlockNumber());
    if (head + 1n < split) split = head + 1n > from ? head + 1n : from; // the log RPC is behind: read more from RPC_URL
  }
  let older: T[] = [];
  if (split > from) {
    const hit = scanned.get(key);
    const reuse = hit && hit.from === from && hit.to < split;
    const start = reuse ? hit.to + 1n : from;
    const fresh = await logsInChunks((a, b) => get(c.logs, a, b), start, split - 1n, c.rpcs.logs);
    older = [...((reuse ? hit.logs : []) as T[]), ...fresh];
    scanned.set(key, { from, to: split - 1n, logs: older });
  }
  const tail = await logsInChunks((a, b) => get(c.pub, a, b), split, to, c.rpcs.pub);
  return [...older, ...tail];
}
