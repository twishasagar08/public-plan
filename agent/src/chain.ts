import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, type Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";
import { ROOT, type Config } from "./config.js";

// ABIs are exported from contracts/out by `npm run abi`, so the agent runs without compiling Solidity
const abi = (name: string) => JSON.parse(readFileSync(`${ROOT}agent/abi/${name}.json`, "utf8")) as Abi;

export const planAbi = abi("PublicPlan");
export const accountAbi = abi("IBloxAccount");

export function connect(cfg: Config) {
  const transport = http(cfg.rpc);
  const signer = privateKeyToAccount(cfg.agentPk);
  if (signer.address.toLowerCase() !== cfg.deployment.agent.toLowerCase()) {
    throw new Error(`AGENT_PK is ${signer.address}, but the plan's agent is ${cfg.deployment.agent}`);
  }
  return {
    pub: createPublicClient({ chain: base, transport }),
    wallet: createWalletClient({ chain: base, transport, account: signer }),
    signer,
  };
}

export type Chain = ReturnType<typeof connect>;
