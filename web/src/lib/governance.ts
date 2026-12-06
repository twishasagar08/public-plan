// Reads the governed Bloxchain account behind a plan with @bloxchain/sdk: who holds each role and what it may sign,
// which targets the guard lets a transfer reach, and any timelocked operation still waiting. The site reads it live,
// and the agent's snapshot script saves it into the recorded run.
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import sdkPackage from "@bloxchain/sdk/package.json" with { type: "json" };
import {
  BasicFactory,
  EngineBlox,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GuardController,
  OPERATION_TYPES,
  fromContractValue,
  getActionsFromBitmap,
  getOfficialBasicMint,
  resolveOfficialNetwork,
  txActionName,
  type OfficialAddressesFile,
} from "@bloxchain/sdk";
import { decodeAbiParameters, keccak256, toHex, type Address, type Chain, type Hex, type PublicClient } from "viem";
import { base } from "viem/chains";

export type Permission = { selector: Hex; fn: string; actions: string[]; handlers: string[] };
export type Role = {
  name: string;
  hash: Hex;
  wallets: Address[];
  maxWallets: number;
  isProtected: boolean; // the three system roles; a custom role like PLAN_AGENT is not
  functions: number; // how many functions the role holds a permission on
  permissions: Permission[]; // listed in full for custom roles, and for token transfers on any role
};
export type PendingOp = { txId: number; operation: string; releaseTime: number; requester: Address; target: Address; newBroadcaster: Address | null };
export type Governance = {
  sdk: string; // the @bloxchain/sdk version that read it
  protocolVersion: string;
  timelockSec: number;
  factory: Address; // the official BasicFactory for this chain, from @bloxchain/contracts
  mintedByOfficialFactory: boolean;
  roles: Role[];
  whitelist: { fn: string; selector: Hex; targets: Address[] }[];
  pending: PendingOp[];
  block: number;
  now: number;
  note?: string; // set when a recorded snapshot took these reads from a replay, see agent/src/snapshot.ts
};

const TRANSFER = EngineBlox.ERC20_TRANSFER_SELECTOR;
const WETH_WITHDRAW = "0x2e1a7d4d" as Hex; // WETH.withdraw(uint256): the owner's time-delayed unwrap of proceeds
const NATIVE = EngineBlox.NATIVE_TRANSFER_SELECTOR as Hex;
/** Functions shown even on the system roles: token transfers, and the owner's withdraw rights where a plan grants them. */
const SHOWN = new Set([TRANSFER, WETH_WITHDRAW, NATIVE].map((x) => x.toLowerCase()));
const KNOWN: Record<string, string> = {
  [TRANSFER.toLowerCase()]: "transfer(address,uint256)",
  [WETH_WITHDRAW]: "withdraw(uint256)",
  [NATIVE.toLowerCase()]: "native ETH transfer(recipient chosen at request)",
  [GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR.toLowerCase()]: "requestAndApproveExecution(MetaTransaction)",
};
const OPS: Record<string, string> = Object.fromEntries(Object.entries(OPERATION_TYPES).map(([k, v]) => [v.toLowerCase(), k]));
// the owner's withdraw rights (contracts/script/PlanSetup.sol, _configureWithdraw) use these two operation names
OPS[keccak256(toHex("WETH_WITHDRAW"))] ??= "WETH_WITHDRAW";
OPS[keccak256(toHex("NATIVE_TRANSFER"))] ??= "NATIVE_TRANSFER";

/** Every read is made as the owner: Bloxchain gates its role and transaction views, and an anonymous eth_call is refused. */
export async function readGovernance(client: PublicClient, account: Address, owner: Address): Promise<Governance> {
  const chain: Chain = client.chain ?? base; // Base, or Base Sepolia: both are official Bloxchain networks
  const acct = new GuardController(client, undefined, account, chain, owner);
  const { factory } = getOfficialBasicMint(resolveOfficialNetwork(official as unknown as OfficialAddressesFile, chain.id));
  const [protocolVersion, timelock, roleHashes, pendingIds, targets, withdrawTargets, minted, head] = await Promise.all([
    acct.protocolVersion(),
    acct.getTimeLockPeriodSec(),
    acct.getSupportedRoles(),
    acct.getPendingTransactions(),
    acct.getFunctionWhitelistTargets(TRANSFER),
    acct.getFunctionWhitelistTargets(WETH_WITHDRAW).catch(() => [] as Address[]), // not registered on the first plan's account
    new BasicFactory(client, undefined, factory, chain).isClone(account),
    client.getBlock(),
  ]);

  const schemaName = async (selector: Hex) =>
    KNOWN[selector.toLowerCase()] ?? (await acct.getFunctionSchema(selector).then((s) => s.functionSignature).catch(() => selector));
  const roles = await Promise.all(
    roleHashes.map(async (hash): Promise<Role> => {
      const [role, wallets, perms] = await Promise.all([acct.getRole(hash), acct.getAuthorizedWallets(hash), acct.getActiveRolePermissions(hash)]);
      // the SDK types getRole as a named object, but viem hands back the tuple: (name, hash, maxWallets, walletCount, isProtected)
      const [roleName, , maxWallets, , isProtected] = role as unknown as [string, Hex, bigint, bigint, boolean];
      const info = { roleName, maxWallets, isProtected };
      const shown = (perms as { functionSelector: Hex; grantedActionsBitmap: number; handlerForSelectors: Hex[] }[]).filter(
        (p) => !info.isProtected || SHOWN.has(p.functionSelector.toLowerCase()),
      );
      const permissions = await Promise.all(
        shown.map(async (p) => ({
          selector: p.functionSelector,
          fn: await schemaName(p.functionSelector),
          actions: getActionsFromBitmap(fromContractValue(p.grantedActionsBitmap)).map(txActionName),
          handlers: await Promise.all(p.handlerForSelectors.filter((h) => h !== p.functionSelector).map(schemaName)),
        })),
      );
      return { name: info.roleName, hash, wallets, maxWallets: Number(info.maxWallets), isProtected: info.isProtected, functions: perms.length, permissions };
    }),
  );

  const pending = await Promise.all(
    pendingIds.map(async (id): Promise<PendingOp> => {
      const tx = await acct.getTransaction(id);
      const operation = OPS[tx.params.operationType.toLowerCase()] ?? tx.params.operationType;
      const newBroadcaster =
        operation === "BROADCASTER_UPDATE" ? decodeAbiParameters([{ type: "address" }, { type: "address" }], tx.params.executionParams)[0] : null;
      return { txId: Number(id), operation, releaseTime: Number(tx.releaseTime), requester: tx.params.requester, target: tx.params.target, newBroadcaster };
    }),
  );

  return {
    sdk: sdkPackage.version,
    protocolVersion,
    timelockSec: Number(timelock),
    factory,
    mintedByOfficialFactory: minted,
    roles,
    whitelist: [
      { fn: "transfer(address,uint256)", selector: TRANSFER, targets },
      ...(withdrawTargets.length ? [{ fn: "withdraw(uint256)", selector: WETH_WITHDRAW, targets: withdrawTargets }] : []),
    ],
    pending,
    block: Number(head.number),
    now: Number(head.timestamp),
  };
}
