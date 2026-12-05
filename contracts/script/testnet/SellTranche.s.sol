// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Script, console } from "forge-std/Script.sol";
import { PlanSetup } from "../PlanSetup.sol";
import { PublicPlan } from "../../src/PublicPlan.sol";
import { IERC20 } from "../../src/interfaces/IUniswap.sol";
import { BasicAccount } from "@bloxchain/contracts/account/BasicAccount.sol";
import { EngineBlox } from "@bloxchain/contracts/core/lib/EngineBlox.sol";

/// The allowed action: the agent signs "transfer one tranche to the plan" and the plan relays it through the account
/// and sells it in one Uniswap v3 swap, WETH paid straight to the account. Signs the same meta-transaction as the fork
/// tests (PlanSetup._signedTransfer); the agent CLI signs it with the Bloxchain SDK on Base.
///   AGENT_PK, DEPLOY_NAME
/// Optional: AMOUNT (default one full tranche), FEE (default 3000), MIN_OUT (default 0: the plan's limit price applies)
contract SellTranche is Script, PlanSetup {
    function _as(uint256 pk) internal override {
        vm.broadcast(pk);
    }

    function run() external {
        string memory json =
            vm.readFile(string.concat(vm.projectRoot(), "/../deployments/", vm.envString("DEPLOY_NAME"), ".json"));
        PublicPlan plan = PublicPlan(payable(vm.parseJsonAddress(json, ".plan")));
        BasicAccount account = BasicAccount(payable(plan.account()));
        address token = plan.token();
        uint256 agentPk = vm.envUint("AGENT_PK");
        uint256 amount = vm.envOr("AMOUNT", uint256(plan.trancheMax()));

        address weth = plan.weth();
        uint256 wethBefore = IERC20(weth).balanceOf(address(account));
        EngineBlox.MetaTransaction memory m = _signedTransfer(account, agentPk, token, address(plan), amount);
        _as(agentPk);
        uint256 proceeds = plan.sellBySwap(
            m, uint24(vm.envOr("FEE", uint256(3000))), vm.envOr("MIN_OUT", uint256(0)), "testnet: one tranche by swap"
        );

        require(IERC20(weth).balanceOf(address(account)) - wethBefore == proceeds, "proceeds did not reach the account");
        console.log("tranche sold (tokens)", amount);
        console.log("proceeds to the account (WETH wei)", proceeds);
        console.log("tranches sold", plan.sold());
    }
}
