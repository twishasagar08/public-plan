import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, type Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";
import { ROOT, type Config } from "./config.js";

const artifact = (path: string) => JSON.parse(readFileSync(`${ROOT}contracts/out/${path}`, "utf8")).abi as Abi;

export const planAbi = artifact("PublicPlan.sol/PublicPlan.json");
export const accountAbi = artifact("IBloxAccount.sol/IBloxAccount.json");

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
