// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Test } from "forge-std/Test.sol";
import { PublicPlan } from "../src/PublicPlan.sol";
import { BasicAccount } from "@bloxchain/contracts/account/BasicAccount.sol";
import { BasicFactory } from "@bloxchain/contracts/factory/BasicFactory.sol";
import { EngineBlox } from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import { IRuntimeRBAC } from "@bloxchain/contracts/core/access/interface/IRuntimeRBAC.sol";
import { IGuardController } from "@bloxchain/contracts/core/execution/interface/IGuardController.sol";
import { RuntimeRBACDefinitions } from "@bloxchain/contracts/core/access/lib/definitions/RuntimeRBACDefinitions.sol";
import { GuardControllerDefinitions } from
    "@bloxchain/contracts/core/execution/lib/definitions/GuardControllerDefinitions.sol";
import { SharedValidation } from "@bloxchain/contracts/core/lib/utils/SharedValidation.sol";
import { IERC20 } from "../src/interfaces/IUniswap.sol";
import { PlanSetup } from "../script/PlanSetup.sol";
import { IWETH } from "../script/testnet/Pool.s.sol";

/// NEXT DEPLOYMENT ONLY. The live Base Sepolia account is not configured this way: its proceeds have no way out yet.
/// This is the proposed withdraw path (review item 6), tested on a Base mainnet fork with the official Bloxchain
/// factory: at setup the owner also gets time-delayed rights to unwrap WETH in the account and to send ETH out. Each
/// withdrawal waits out the same public timelock as a plan change. The owner gets no ERC20 `transfer` right, because
/// Bloxchain whitelists targets per selector, not per role, and that whitelist already holds the plan token.
contract NextWithdrawForkTest is Test, PlanSetup {
    BasicFactory constant BLOX_FACTORY = BasicFactory(0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8);
    address constant CCA_FACTORY = 0x000000001F26a0044BaA66024e7b6599c61963F8;
    address constant SWAP_ROUTER = 0x2626664c2603336E57B271c5C0b26F421741e481;
    address constant WETH = 0x4200000000000000000000000000000000000006;
    address constant DEGEN = 0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed;
    uint256 constant FORK_BLOCK = 66_517_000; // same pinned block as PublicPlan.fork.t.sol
    uint256 constant COOLING_OFF = 1 days;
    bytes4 constant WETH_WITHDRAW = 0x2e1a7d4d; // WETH9.withdraw(uint256): unwraps into the caller, the account
    bytes32 constant WITHDRAW_OP = keccak256("WETH_WITHDRAW");
    bytes32 constant NATIVE_OP = keccak256("NATIVE_TRANSFER");

    uint256 ownerPk = 0xA11CE;
    uint256 agentPk = 0xA6E47;
    uint256 setupPk = 0x5E7;
    address owner = vm.addr(ownerPk);
    address agent = vm.addr(agentPk);
    address setup = vm.addr(setupPk);

    BasicAccount account;
    PublicPlan plan;

    function setUp() public {
        vm.createSelectFork(vm.envOr("BASE_RPC", string("https://base-rpc.publicnode.com")), vm.envOr("FORK_BLOCK", FORK_BLOCK));
        vm.prank(owner);
        account = BasicAccount(payable(BLOX_FACTORY.cloneBlox(owner, setup, makeAddr("recovery"), COOLING_OFF)));
        deal(DEGEN, address(account), 1_000_000e18);
        _configureAccount(account, ownerPk, setupPk, agent, DEGEN);
        _configureWithdraw(); // the proposed extra step, before adoption (afterwards config batches need the plan)
        plan = new PublicPlan(
            PublicPlan.Config({
                account: address(account),
                token: DEGEN,
                agent: agent,
                weth: WETH,
                swapRouter: SWAP_ROUTER,
                ccaFactory: CCA_FACTORY,
                start: uint64(block.timestamp),
                interval: 1 days,
                tranches: 4,
                trancheMax: 250_000e18,
                minPriceWad: 1e9
            })
        );
        _approveAdoption(account, ownerPk, setupPk, _requestAdoption(account, ownerPk, setupPk, address(plan)));

        // proceeds as a sale leaves them: WETH from a swap, ETH from an auction settle
        vm.deal(address(this), 0.5 ether);
        IWETH(WETH).deposit{ value: 0.5 ether }();
        IERC20(WETH).transfer(address(account), 0.5 ether);
        vm.deal(address(account), 0.1 ether);
    }

    function test_ownerWithdrawsProceedsAfterTheTimelock() public {
        uint256 t0 = vm.getBlockTimestamp();
        vm.prank(owner);
        uint256 unwrap = account.executeWithTimeLock(WETH, 0, WETH_WITHDRAW, abi.encode(uint256(0.5 ether)), 200_000, WITHDRAW_OP);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.BeforeReleaseTime.selector, t0 + COOLING_OFF, t0));
        account.approveTimeLockExecution(unwrap);

        vm.warp(t0 + COOLING_OFF);
        vm.prank(owner);
        account.approveTimeLockExecution(unwrap);
        _requireCompleted(account, owner, unwrap, "unwrap");
        assertEq(IERC20(WETH).balanceOf(address(account)), 0);
        assertEq(address(account).balance, 0.6 ether, "auction ETH + unwrapped WETH");

        address to = makeAddr("owner's treasury");
        uint256 t1 = vm.getBlockTimestamp();
        vm.prank(owner);
        uint256 send = account.executeWithTimeLock(to, 0.6 ether, EngineBlox.NATIVE_TRANSFER_SELECTOR, "", 0, NATIVE_OP);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.BeforeReleaseTime.selector, t1 + COOLING_OFF, t1));
        account.approveTimeLockExecution(send);
        vm.warp(t1 + COOLING_OFF);
        vm.prank(owner);
        account.approveTimeLockExecution(send);
        _requireCompleted(account, owner, send, "native send");
        assertEq(to.balance, 0.6 ether, "proceeds out, one public timelock per step");
        assertEq(IERC20(DEGEN).balanceOf(address(account)), 1_000_000e18, "the plan token did not move");
    }

    /// The withdraw rights reach proceeds only: the owner still cannot move the plan token, and the agent can neither
    /// request a withdrawal nor get one relayed through the plan.
    function test_withdrawRightsDoNotReachThePlanToken() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.NoPermission.selector, owner));
        account.executeWithTimeLock(DEGEN, 0, EngineBlox.ERC20_TRANSFER_SELECTOR, abi.encode(owner, uint256(1)), 0, ERC20_TRANSFER_OP);

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.NoPermission.selector, agent));
        account.executeWithTimeLock(WETH, 0, WETH_WITHDRAW, abi.encode(uint256(0.5 ether)), 200_000, WITHDRAW_OP);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.NoPermission.selector, agent));
        account.executeWithTimeLock(agent, 0.1 ether, EngineBlox.NATIVE_TRANSFER_SELECTOR, "", 0, NATIVE_OP);

        // an agent-signed WETH transfer to the plan is not a tranche, so the plan will not relay it
        EngineBlox.MetaTransaction memory m = _signedTransfer(account, agentPk, WETH, address(plan), 0.5 ether);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "only tranche transfers"));
        plan.sellBySwap(m, 3000, 0, "");
        assertEq(IERC20(WETH).balanceOf(address(account)), 0.5 ether);
    }

    /// Owner-signed, submitted by the setup broadcaster: register WETH.withdraw(uint256) with WETH as its only target,
    /// then give OWNER_ROLE time-delayed request and approve rights on it and on native transfers. OWNER_ROLE already
    /// holds the executeWithTimeLock / approveTimeLockExecution handlers by default.
    function _configureWithdraw() internal {
        EngineBlox.TxAction[] memory actions = new EngineBlox.TxAction[](3);
        actions[0] = EngineBlox.TxAction.EXECUTE_TIME_DELAY_REQUEST;
        actions[1] = EngineBlox.TxAction.EXECUTE_TIME_DELAY_APPROVE;
        actions[2] = EngineBlox.TxAction.EXECUTE_TIME_DELAY_CANCEL;
        IGuardController.GuardConfigAction[] memory guard = new IGuardController.GuardConfigAction[](2);
        guard[0] = IGuardController.GuardConfigAction(
            IGuardController.GuardConfigActionType.REGISTER_FUNCTION, abi.encode("withdraw(uint256)", "WETH_WITHDRAW", actions)
        );
        guard[1] = IGuardController.GuardConfigAction(
            IGuardController.GuardConfigActionType.ADD_TARGET_TO_WHITELIST, abi.encode(WETH_WITHDRAW, WETH)
        );
        EngineBlox.MetaTransaction memory m = _ownerSigned(
            account,
            ownerPk,
            GuardControllerDefinitions.GUARD_CONFIG_BATCH_META_SELECTOR,
            GuardControllerDefinitions.CONTROLLER_CONFIG_BATCH,
            GuardControllerDefinitions.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
            abi.encode(guard)
        );
        vm.prank(setup);
        _requireCompleted(account, owner, account.guardConfigBatchRequestAndApprove(m), "withdraw guard config");

        uint16 timeDelay = EngineBlox.addActionToBitmap(
            EngineBlox.addActionToBitmap(0, EngineBlox.TxAction.EXECUTE_TIME_DELAY_REQUEST),
            EngineBlox.TxAction.EXECUTE_TIME_DELAY_APPROVE
        );
        bytes4[] memory w = new bytes4[](1);
        w[0] = WETH_WITHDRAW;
        bytes4[] memory n = new bytes4[](1);
        n[0] = EngineBlox.NATIVE_TRANSFER_SELECTOR;
        IRuntimeRBAC.RoleConfigAction[] memory roles = new IRuntimeRBAC.RoleConfigAction[](2);
        roles[0] = IRuntimeRBAC.RoleConfigAction(
            IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
            abi.encode(EngineBlox.OWNER_ROLE, EngineBlox.FunctionPermission(WETH_WITHDRAW, timeDelay, w))
        );
        roles[1] = IRuntimeRBAC.RoleConfigAction(
            IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
            abi.encode(EngineBlox.OWNER_ROLE, EngineBlox.FunctionPermission(EngineBlox.NATIVE_TRANSFER_SELECTOR, timeDelay, n))
        );
        m = _ownerSigned(
            account,
            ownerPk,
            IRuntimeRBAC.roleConfigBatchRequestAndApprove.selector,
            RuntimeRBACDefinitions.ROLE_CONFIG_BATCH,
            RuntimeRBACDefinitions.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
            abi.encode(roles)
        );
        vm.prank(setup);
        _requireCompleted(account, owner, account.roleConfigBatchRequestAndApprove(m), "withdraw role config");
    }

    function _as(uint256 pk) internal override {
        vm.prank(vm.addr(pk));
    }
}
