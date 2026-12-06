// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Script, console } from "forge-std/Script.sol";
import { PlanSetup } from "./PlanSetup.sol";
import { PublicPlan } from "../src/PublicPlan.sol";
import { BasicAccount } from "@bloxchain/contracts/account/BasicAccount.sol";
import { BasicFactory } from "@bloxchain/contracts/factory/BasicFactory.sol";
import { IERC20, ISwapRouter02 } from "../src/interfaces/IUniswap.sol";

/// Creates a plan account on Base (mainnet or a local fork of it), with the owner's time-delayed withdraw rights for
/// proceeds (PlanSetup._configureWithdraw), and requests adoption of the plan;
/// run Adopt.s.sol next to approve it once the request is mined.
///   OWNER_PK   the insider; owns the Bloxchain account
///   SETUP_PK   broadcaster during setup only; hands the role to the plan at the end
///   AGENT_PK   the agent that signs tranches
///   RECOVERY   address of the recovery role; must differ from the owner, the setup key and the agent
/// Optional: TOKEN (default DEGEN), BUY_WEI (owner swaps this much ETH into the token first), COOLING_OFF_SEC,
/// TRANCHES, INTERVAL_SEC, TRANCHE_BPS (share of the deposit per tranche), MIN_PRICE_WAD
contract Deploy is Script, PlanSetup {
    // official CreateX catalog createx-v1.1.0 (same address on every supported network)
    BasicFactory constant BLOX_FACTORY = BasicFactory(0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8);
    address constant CCA_FACTORY = 0x000000001F26a0044BaA66024e7b6599c61963F8;
    address constant SWAP_ROUTER = 0x2626664c2603336E57B271c5C0b26F421741e481;
    address constant WETH = 0x4200000000000000000000000000000000000006;
    address constant DEGEN = 0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed;

    function _as(uint256 pk) internal override {
        vm.broadcast(pk);
    }

    function run() external {
        require(block.chainid == 8453, "Base mainnet or a fork of it");
        uint256 ownerPk = vm.envUint("OWNER_PK");
        uint256 setupPk = vm.envUint("SETUP_PK");
        address agent = vm.addr(vm.envUint("AGENT_PK"));
        address owner = vm.addr(ownerPk);
        address recovery = vm.envAddress("RECOVERY");
        require(recovery != owner && recovery != vm.addr(setupPk) && recovery != agent, "RECOVERY must be its own key");
        address token = vm.envOr("TOKEN", DEGEN);

        uint256 buyWei = vm.envOr("BUY_WEI", uint256(0));
        if (buyWei > 0) {
            _as(ownerPk);
            ISwapRouter02(SWAP_ROUTER).exactInputSingle{ value: buyWei }(
                ISwapRouter02.ExactInputSingleParams(WETH, token, 3000, owner, buyWei, 0, 0)
            );
        }
        uint256 deposit = IERC20(token).balanceOf(owner);
        require(deposit > 0, "owner holds none of the token");

        _as(ownerPk);
        BasicAccount account = BasicAccount(
            payable(BLOX_FACTORY.cloneBlox{ gas: 16_777_216 }(
                owner, vm.addr(setupPk), recovery,
                vm.envOr("COOLING_OFF_SEC", uint256(1 days))
            ))
        );
        _as(ownerPk);
        IERC20(token).transfer(address(account), deposit);

        _configureAccount(account, ownerPk, setupPk, agent, token);
        _configureWithdraw(account, ownerPk, setupPk, WETH); // the owner's only way to take proceeds out, on the timelock

        uint16 tranches = uint16(vm.envOr("TRANCHES", uint256(4)));
        _as(setupPk);
        PublicPlan plan = new PublicPlan(
            PublicPlan.Config({
                account: address(account),
                token: token,
                agent: agent,
                weth: WETH,
                swapRouter: SWAP_ROUTER,
                ccaFactory: CCA_FACTORY,
                start: uint64(vm.envOr("START", block.timestamp)),
                interval: uint32(vm.envOr("INTERVAL_SEC", uint256(1 hours))),
                tranches: tranches,
                trancheMax: uint128(deposit * vm.envOr("TRANCHE_BPS", uint256(2500)) / 10_000),
                minPriceWad: vm.envOr("MIN_PRICE_WAD", uint256(1e9))
            })
        );
        uint256 adoptionTx = _requestAdoption(account, ownerPk, setupPk, address(plan));

        console.log("account", address(account));
        console.log("plan", address(plan));
        string memory j = "deployment";
        vm.serializeAddress(j, "account", address(account));
        vm.serializeAddress(j, "plan", address(plan));
        vm.serializeAddress(j, "token", token);
        vm.serializeAddress(j, "owner", owner);
        vm.serializeAddress(j, "agent", agent);
        vm.serializeAddress(j, "recovery", recovery);
        vm.serializeUint(j, "deployBlock", block.number);
        vm.serializeUint(j, "adoptionTx", adoptionTx);
        string memory out = vm.serializeUint(j, "chainId", block.chainid);
        vm.writeJson(out, string.concat(vm.projectRoot(), "/../deployments/", vm.envOr("DEPLOY_NAME", string("base")), ".json"));
    }
}
