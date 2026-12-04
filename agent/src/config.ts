import { readFileSync } from "node:fs";
import type { Address, Hex } from "viem";

export const ROOT = new URL("../../", import.meta.url).pathname;

export type Deployment = {
  account: Address;
  plan: Address;
  token: Address;
  owner: Address;
  agent: Address;
  deployBlock: number;
  chainId: number;
};

function need(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`Missing ${key}. Copy agent/.env.example to agent/.env and fill it in.`);
  return v;
}

export const BASE = {
  weth: "0x4200000000000000000000000000000000000006" as Address,
  swapRouter: "0x2626664c2603336E57B271c5C0b26F421741e481" as Address,
  quoterV2: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a" as Address,
};

export function loadConfig() {
  const name = process.env.DEPLOY_NAME ?? "base";
  return {
    rpc: process.env.RPC_URL ?? "http://127.0.0.1:8545",
    agentPk: need("AGENT_PK") as Hex,
    deployment: JSON.parse(readFileSync(`${ROOT}deployments/${name}.json`, "utf8")) as Deployment,
    slippageBps: Number(process.env.SLIPPAGE_BPS ?? 100),
    maxSwapImpactBps: Number(process.env.MAX_SWAP_IMPACT_BPS ?? 150),
    uniswapApiKey: process.env.UNISWAP_API_KEY,
  };
}

export type Config = ReturnType<typeof loadConfig>;
