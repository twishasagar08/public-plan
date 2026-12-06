import { readFileSync } from "node:fs";
import type { Address, Chain as ViemChain, Hex } from "viem";
import { base, baseSepolia } from "viem/chains";

export const ROOT = new URL("../../", import.meta.url).pathname;

export type Deployment = {
  account: Address;
  plan: Address;
  token: Address;
  owner: Address;
  agent: Address;
  deployBlock: number;
  chainId: number;
  setup?: Address; // the key that relayed the account's setup; SETUP_KEYS has it for deployments that predate this field
};

/** Setup keys of deployments whose JSON does not name one (from deployments/<name>.links.md, "Funding"). The plain-ETH
 * funding check counts ETH from them as the founder's money. */
export const SETUP_KEYS: Record<string, Address> = {
  "base-sepolia-2": "0x3aF5Bcb1aEcE162CC8f6A283dcf47B74916535f0",
};

/** Where the agent finds Uniswap on each chain it runs on. A deployment picks its network by its chainId,
 * so the Base forks (chain 8453) keep the mainnet addresses. */
export type Network = {
  name: string;
  chain: ViemChain;
  weth: Address;
  swapRouter: Address; // SwapRouter02
  quoterV2: Address;
  blockSeconds: number; // auction lengths are in blocks; this turns them into time for the model and the public reason
  tradingApi: boolean; // the Uniswap Trading API quotes this chain
  explorer: string;
  blockscout: string; // Blockscout API host: the plain-ETH funding check reads a bidder's transactions from it
};

export const NETWORKS: Record<number, Network> = {
  8453: {
    name: "Base",
    chain: base,
    weth: "0x4200000000000000000000000000000000000006",
    swapRouter: "0x2626664c2603336E57B271c5C0b26F421741e481",
    quoterV2: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
    blockSeconds: 0.2, // measured on mainnet.base.org: 1000 blocks in 200 s, Dec 2026 (older blocks were 2 s apart)
    tradingApi: true,
    explorer: "https://basescan.org",
    blockscout: "https://base.blockscout.com",
  },
  84532: {
    name: "Base Sepolia",
    chain: baseSepolia,
    weth: "0x4200000000000000000000000000000000000006",
    swapRouter: "0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4",
    quoterV2: "0xC5290058841028F1614F3A6F0F5816cAd0df5E27",
    blockSeconds: 0.2, // measured: 1000 blocks in 200 s, Dec 2026
    tradingApi: false,
    explorer: "https://sepolia.basescan.org",
    blockscout: "https://base-sepolia.blockscout.com",
  },
};

/** Base mainnet addresses, kept for callers that predate the network table. */
export const BASE = NETWORKS[8453];

export function networkFor(chainId: number): Network {
  const n = NETWORKS[chainId];
  if (!n) throw new Error(`no network config for chain ${chainId} (known: ${Object.keys(NETWORKS).join(", ")})`);
  return n;
}

export function loadDeployment(name: string): Deployment {
  return JSON.parse(readFileSync(`${ROOT}deployments/${name}.json`, "utf8")) as Deployment;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const name = env.DEPLOY_NAME ?? "base";
  const deployment = loadDeployment(name);
  return {
    name,
    rpc: env.RPC_URL ?? "http://127.0.0.1:8545",
    // where event logs are read; RPC_URL when unset. Base Sepolia: https://base-sepolia-rpc.publicnode.com (50,000-block spans)
    logRpc: env.LOG_RPC_URL || undefined,
    agentPk: env.AGENT_PK as Hex, // only the seller needs it; connect() checks it
    deployment,
    net: networkFor(deployment.chainId),
    slippageBps: Number(env.SLIPPAGE_BPS ?? 100),
    maxSwapImpactBps: Number(env.MAX_SWAP_IMPACT_BPS ?? 150),
    uniswapApiKey: env.UNISWAP_API_KEY,
  };
}

export type Config = ReturnType<typeof loadConfig>;
