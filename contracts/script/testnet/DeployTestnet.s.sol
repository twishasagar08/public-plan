// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Script, console } from "forge-std/Script.sol";
import { PlanSetup } from "../PlanSetup.sol";
import { PublicPlan } from "../../src/PublicPlan.sol";
import { IERC20 } from "../../src/interfaces/IUniswap.sol";
import { BasicAccount } from "@bloxchain/contracts/account/BasicAccount.sol";
import { BasicFactory } from "@bloxchain/contracts/factory/BasicFactory.sol";
import { BaseSepolia } from "./BaseSepolia.sol";

/// Testnet step 3, after the account is minted (scripts/testnet/deploy.sh mints it with `cast send` at the catalog's
/// 2^24 gas limit, so the transaction carries exactly that limit). Same flow as Deploy.s.sol on Base: the founder deposits,
/// the account gets the PLAN_AGENT role, the token whitelist and the owner's time-delayed withdraw rights, the plan is
/// deployed and its adoption requested.
/// Run Adopt.s.sol next. Writes deployments/$DEPLOY_NAME.json.
///   OWNER_PK, SETUP_PK, AGENT_PK, RECOVERY (address), ACCOUNT (the minted clone), TOKEN, MIN_PRICE_WAD
/// Optional: DEPOSIT (default 200k tokens), TRANCHES (4), TRANCHE_MAX (tokens per tranche, in wei units; overrides
/// TRANCHE_BPS), TRANCHE_BPS (2500: share of the deposit per tranche), INTERVAL_SEC (1 hour), START (now), POOL
contract DeployTestnet is Script, PlanSetup {
    function _as(uint256 pk) internal override {
        vm.broadcast(pk);
    }

    function run() external {
        require(block.chainid == BaseSepolia.CHAIN_ID, "Base Sepolia or a fork of it");
        uint256 ownerPk = vm.envUint("OWNER_PK");
        uint256 setupPk = vm.envUint("SETUP_PK");
        BasicAccount account = BasicAccount(payable(vm.envAddress("ACCOUNT")));
        address recovery = vm.envAddress("RECOVERY");
        address agent = vm.addr(vm.envUint("AGENT_PK"));
        require(recovery != vm.addr(ownerPk) && recovery != vm.addr(setupPk) && recovery != agent, "RECOVERY must be its own key");
        _checkAccount(account, vm.addr(ownerPk), vm.addr(setupPk), recovery);

        uint256 deposit = vm.envOr("DEPOSIT", uint256(200_000e18));
        _as(ownerPk);
        IERC20(vm.envAddress("TOKEN")).transfer(address(account), deposit);
        _configure(account, ownerPk, setupPk, agent);

        _as(setupPk);
        PublicPlan plan = _newPlan(address(account), vm.envAddress("TOKEN"), agent, deposit);
        uint256 adoptionTx = _requestAdoption(account, ownerPk, setupPk, address(plan));

        console.log("account", address(account));
        console.log("plan", address(plan));
        _record(address(account), address(plan), vm.addr(ownerPk), agent, recovery, adoptionTx);
    }

    /// PLAN_AGENT role and token whitelist, then the owner's time-delayed withdraw rights, the owner's only way to take
    /// proceeds out.
    function _configure(BasicAccount account, uint256 ownerPk, uint256 setupPk, address agent) internal {
        _configureAccount(account, ownerPk, setupPk, agent, vm.envAddress("TOKEN"));
        _configureWithdraw(account, ownerPk, setupPk, BaseSepolia.WETH);
    }

    /// The account must come from the official factory with the expected owner, setup broadcaster and recovery.
    function _checkAccount(BasicAccount account, address owner, address setup, address recovery) internal view {
        require(BasicFactory(BaseSepolia.BLOX_FACTORY).isClone(address(account)), "account not minted by the official factory");
        require(account.owner() == owner, "account owner is not OWNER_PK");
        address[] memory b = account.getBroadcasters();
        require(b.length == 1 && b[0] == setup, "setup key is not the broadcaster");
        require(account.getRecovery() == recovery, "account recovery is not RECOVERY");
    }

    function _newPlan(address account, address token, address agent, uint256 deposit) internal returns (PublicPlan) {
        return new PublicPlan(
            PublicPlan.Config({
                account: account,
                token: token,
                agent: agent,
                weth: BaseSepolia.WETH,
                swapRouter: BaseSepolia.SWAP_ROUTER,
                ccaFactory: BaseSepolia.CCA_FACTORY,
                start: uint64(vm.envOr("START", block.timestamp)),
                interval: uint32(vm.envOr("INTERVAL_SEC", uint256(1 hours))),
                tranches: uint16(vm.envOr("TRANCHES", uint256(4))),
                trancheMax: uint128(vm.envOr("TRANCHE_MAX", deposit * vm.envOr("TRANCHE_BPS", uint256(2500)) / 10_000)),
                minPriceWad: vm.envUint("MIN_PRICE_WAD")
            })
        );
    }

    /// Writes deployments/$DEPLOY_NAME.json.
    function _record(address account, address plan, address owner, address agent, address recovery, uint256 adoptionTx)
        internal
    {
        string memory j = "deployment";
        vm.serializeAddress(j, "account", account);
        vm.serializeAddress(j, "plan", plan);
        vm.serializeAddress(j, "token", vm.envAddress("TOKEN"));
        vm.serializeAddress(j, "pool", vm.envOr("POOL", address(0)));
        vm.serializeAddress(j, "owner", owner);
        vm.serializeAddress(j, "agent", agent);
        vm.serializeAddress(j, "recovery", recovery);
        vm.serializeUint(j, "deployBlock", block.number);
        vm.serializeUint(j, "adoptionTx", adoptionTx);
        string memory out = vm.serializeUint(j, "chainId", block.chainid);
        vm.writeJson(out, string.concat(vm.projectRoot(), "/../deployments/", vm.envString("DEPLOY_NAME"), ".json"));
    }
}
