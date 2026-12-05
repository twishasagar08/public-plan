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
/// the account gets the PLAN_AGENT role and the token whitelist, the plan is deployed and its adoption requested.
/// Run Adopt.s.sol next. Writes deployments/$DEPLOY_NAME.json.
///   OWNER_PK, SETUP_PK, AGENT_PK, RECOVERY (address), ACCOUNT (the minted clone), TOKEN, MIN_PRICE_WAD
/// Optional: DEPOSIT (default 200k tokens), TRANCHES (4), TRANCHE_BPS (2500), INTERVAL_SEC (1 hour), START (now), POOL
contract DeployTestnet is Script, PlanSetup {
    function _as(uint256 pk) internal override {
        vm.broadcast(pk);
    }

    function run() external {
        require(block.chainid == BaseSepolia.CHAIN_ID, "Base Sepolia or a fork of it");
        uint256 ownerPk = vm.envUint("OWNER_PK");
        uint256 setupPk = vm.envUint("SETUP_PK");
        address owner = vm.addr(ownerPk);
        address agent = vm.addr(vm.envUint("AGENT_PK"));
        address recovery = vm.envAddress("RECOVERY");
        require(recovery != owner && recovery != vm.addr(setupPk) && recovery != agent, "RECOVERY must be its own key");
        address token = vm.envAddress("TOKEN");
        BasicAccount account = BasicAccount(payable(vm.envAddress("ACCOUNT")));

        require(BasicFactory(BaseSepolia.BLOX_FACTORY).isClone(address(account)), "account not minted by the official factory");
        require(account.owner() == owner, "account owner is not OWNER_PK");
        address[] memory b = account.getBroadcasters();
        require(b.length == 1 && b[0] == vm.addr(setupPk), "setup key is not the broadcaster");
        require(account.getRecovery() == recovery, "account recovery is not RECOVERY");

        uint256 deposit = vm.envOr("DEPOSIT", uint256(200_000e18));
        _as(ownerPk);
        IERC20(token).transfer(address(account), deposit);

        _configureAccount(account, ownerPk, setupPk, agent, token);

        _as(setupPk);
        PublicPlan plan = new PublicPlan(
            PublicPlan.Config({
                account: address(account),
                token: token,
                agent: agent,
                weth: BaseSepolia.WETH,
                swapRouter: BaseSepolia.SWAP_ROUTER,
                ccaFactory: BaseSepolia.CCA_FACTORY,
                start: uint64(vm.envOr("START", block.timestamp)),
                interval: uint32(vm.envOr("INTERVAL_SEC", uint256(1 hours))),
                tranches: uint16(vm.envOr("TRANCHES", uint256(4))),
                trancheMax: uint128(deposit * vm.envOr("TRANCHE_BPS", uint256(2500)) / 10_000),
                minPriceWad: vm.envUint("MIN_PRICE_WAD")
            })
        );
        uint256 adoptionTx = _requestAdoption(account, ownerPk, setupPk, address(plan));

        console.log("account", address(account));
        console.log("plan", address(plan));
        string memory j = "deployment";
        vm.serializeAddress(j, "account", address(account));
        vm.serializeAddress(j, "plan", address(plan));
        vm.serializeAddress(j, "token", token);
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
