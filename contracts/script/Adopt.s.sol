// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Script, console } from "forge-std/Script.sol";
import { PlanSetup } from "./PlanSetup.sol";
import { BasicAccount } from "@bloxchain/contracts/account/BasicAccount.sol";

/// Second deploy step: the owner signs the mined adoption request and the setup broadcaster submits it,
/// which makes the plan the account's only broadcaster. Reads deployments/$DEPLOY_NAME.json.
contract Adopt is Script, PlanSetup {
    function _as(uint256 pk) internal override {
        vm.broadcast(pk);
    }

    function run() external {
        string memory path = string.concat(vm.projectRoot(), "/../deployments/", vm.envOr("DEPLOY_NAME", string("base")), ".json");
        string memory json = vm.readFile(path);
        BasicAccount account = BasicAccount(payable(vm.parseJsonAddress(json, ".account")));
        address plan = vm.parseJsonAddress(json, ".plan");
        _approveAdoption(account, vm.envUint("OWNER_PK"), vm.envUint("SETUP_PK"), vm.parseJsonUint(json, ".adoptionTx"));
        address[] memory b = account.getBroadcasters();
        require(b.length == 1 && b[0] == plan, "plan is not the only broadcaster");
        console.log("plan adopted; only broadcaster:", plan);
    }
}
