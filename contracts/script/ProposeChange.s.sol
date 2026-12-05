// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Script, console } from "forge-std/Script.sol";
import { PublicPlan } from "../src/PublicPlan.sol";
import { ISecureOwnable } from "@bloxchain/contracts/core/security/interface/ISecureOwnable.sol";

/// The owner proposes a new plan. This deploys it and files the broadcaster change, which anyone can see on chain
/// and which cannot take effect until the account's cooling-off has passed. Approve it later with
/// `updateBroadcasterDelayedApproval(txId)` from the owner, or cancel it with `updateBroadcasterCancellation(txId)`.
/// Env: OWNER_PK, DEPLOY_NAME; optional NEW_TRANCHES, NEW_INTERVAL_SEC, NEW_TRANCHE_MAX, NEW_MIN_PRICE_WAD.
contract ProposeChange is Script {
    function run() external {
        string memory json =
            vm.readFile(string.concat(vm.projectRoot(), "/../deployments/", vm.envOr("DEPLOY_NAME", string("base")), ".json"));
        PublicPlan current = PublicPlan(payable(vm.parseJsonAddress(json, ".plan")));
        uint256 ownerPk = vm.envUint("OWNER_PK");

        vm.startBroadcast(ownerPk);
        PublicPlan next = new PublicPlan(
            PublicPlan.Config({
                account: current.account(),
                token: current.token(),
                agent: current.agent(),
                weth: current.weth(),
                permit2: current.permit2(),
                swapRouter: current.swapRouter(),
                universalRouter: current.universalRouter(),
                ccaFactory: address(current.ccaFactory()),
                start: uint64(block.timestamp),
                interval: uint32(vm.envOr("NEW_INTERVAL_SEC", uint256(current.interval()))),
                tranches: uint16(vm.envOr("NEW_TRANCHES", uint256(current.tranches()))),
                trancheMax: uint128(vm.envOr("NEW_TRANCHE_MAX", uint256(current.trancheMax()))),
                minPriceWad: vm.envOr("NEW_MIN_PRICE_WAD", current.minPriceWad())
            })
        );
        uint256 txId = ISecureOwnable(current.account()).updateBroadcasterRequest(address(next), address(current));
        vm.stopBroadcast();
        console.log("proposed plan", address(next));
        console.log("change request txId", txId);
    }
}
