// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { CommonBase } from "forge-std/Base.sol";
import { BasicAccount } from "@bloxchain/contracts/account/BasicAccount.sol";
import { EngineBlox } from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import { IRuntimeRBAC } from "@bloxchain/contracts/core/access/interface/IRuntimeRBAC.sol";
import { IGuardController } from "@bloxchain/contracts/core/execution/interface/IGuardController.sol";
import { ISecureOwnable } from "@bloxchain/contracts/core/security/interface/ISecureOwnable.sol";
import { RuntimeRBACDefinitions } from "@bloxchain/contracts/core/access/lib/definitions/RuntimeRBACDefinitions.sol";
import { GuardControllerDefinitions } from
    "@bloxchain/contracts/core/execution/lib/definitions/GuardControllerDefinitions.sol";

/// Steps shared by the deploy script and the fork tests to turn a fresh Bloxchain BasicAccount into a plan account.
/// `_as(pk)` makes the next state-changing call come from that key: a prank in tests, a broadcast in scripts.
/// Meta-transactions are built before `_as`, because building them makes view calls that would consume the prank.
abstract contract PlanSetup is CommonBase {
    bytes32 internal constant AGENT_ROLE = keccak256("PLAN_AGENT");
    /// Our own operation type for "move the plan's token out of the account"; Bloxchain records it with each tranche.
    bytes32 internal constant ERC20_TRANSFER_OP = keccak256("ERC20_TRANSFER");
    /// WETH9.withdraw(uint256): unwraps WETH into the caller, here the account.
    bytes4 internal constant WETH_WITHDRAW_SELECTOR = 0x2e1a7d4d;
    bytes32 internal constant WETH_WITHDRAW_OP = keccak256("WETH_WITHDRAW");
    bytes32 internal constant NATIVE_TRANSFER_OP = keccak256("NATIVE_TRANSFER");

    function _as(uint256 pk) internal virtual;

    /// For role-gated view calls; never broadcast.
    function _viewAs(address who) internal virtual {
        vm.prank(who);
    }

    /// Gives the agent a role that can only sign "transfer this token" executions, lets the broadcaster relay them,
    /// and whitelists the token as the only transfer target. Owner signs, the setup broadcaster submits.
    function _configureAccount(BasicAccount account, uint256 ownerPk, uint256 setupPk, address agent, address token)
        internal
    {
        bytes4 transfer = EngineBlox.ERC20_TRANSFER_SELECTOR;
        bytes4[] memory transferOnly = new bytes4[](1);
        transferOnly[0] = transfer;
        uint16 sign = EngineBlox.addActionToBitmap(0, EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE);
        uint16 relay = EngineBlox.addActionToBitmap(0, EngineBlox.TxAction.EXECUTE_META_REQUEST_AND_APPROVE);

        IRuntimeRBAC.RoleConfigActionType addFn = IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE;
        IRuntimeRBAC.RoleConfigAction[] memory roles = new IRuntimeRBAC.RoleConfigAction[](5);
        roles[0] = IRuntimeRBAC.RoleConfigAction(
            IRuntimeRBAC.RoleConfigActionType.CREATE_ROLE, abi.encode("PLAN_AGENT", uint256(1)) // one wallet
        );
        roles[1] = IRuntimeRBAC.RoleConfigAction(IRuntimeRBAC.RoleConfigActionType.ADD_WALLET, abi.encode(AGENT_ROLE, agent));
        roles[2] = IRuntimeRBAC.RoleConfigAction(
            addFn, abi.encode(AGENT_ROLE, EngineBlox.FunctionPermission(transfer, sign, transferOnly))
        );
        roles[3] = IRuntimeRBAC.RoleConfigAction(
            addFn,
            abi.encode(
                AGENT_ROLE,
                EngineBlox.FunctionPermission(IGuardController.requestAndApproveExecution.selector, sign, transferOnly)
            )
        );
        roles[4] = IRuntimeRBAC.RoleConfigAction(
            addFn, abi.encode(EngineBlox.BROADCASTER_ROLE, EngineBlox.FunctionPermission(transfer, relay, transferOnly))
        );
        EngineBlox.MetaTransaction memory m = _ownerSigned(
            account,
            ownerPk,
            IRuntimeRBAC.roleConfigBatchRequestAndApprove.selector,
            RuntimeRBACDefinitions.ROLE_CONFIG_BATCH,
            RuntimeRBACDefinitions.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
            abi.encode(roles)
        );
        _as(setupPk);
        uint256 txId = account.roleConfigBatchRequestAndApprove(m);
        _requireCompleted(account, vm.addr(ownerPk), txId, "role config");

        IGuardController.GuardConfigAction[] memory guard = new IGuardController.GuardConfigAction[](1);
        guard[0] = IGuardController.GuardConfigAction(
            IGuardController.GuardConfigActionType.ADD_TARGET_TO_WHITELIST, abi.encode(transfer, token)
        );
        m = _ownerSigned(
            account,
            ownerPk,
            GuardControllerDefinitions.GUARD_CONFIG_BATCH_META_SELECTOR,
            GuardControllerDefinitions.CONTROLLER_CONFIG_BATCH,
            GuardControllerDefinitions.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
            abi.encode(guard)
        );
        _as(setupPk);
        txId = account.guardConfigBatchRequestAndApprove(m);
        _requireCompleted(account, vm.addr(ownerPk), txId, "guard config");
    }

    /// Gives the owner a way to take proceeds out, and nothing else: OWNER_ROLE may request and approve
    /// WETH.withdraw (unwrap the account's WETH into the account) and native ETH transfers, both only through the
    /// account's timelock, so every withdrawal waits out the same public delay as a plan change. WETH is the only
    /// target withdraw(uint256) may reach. Bloxchain does not let a native transfer's recipient be whitelisted (it is a
    /// payee, not a call target), so after the delay the owner chooses where the ETH goes. No ERC20 transfer right is
    /// added: Bloxchain whitelists targets per selector, not per role, and that whitelist already holds the plan token.
    /// Run before adoption: afterwards config batches would have to go through the plan, which relays only tranches.
    function _configureWithdraw(BasicAccount account, uint256 ownerPk, uint256 setupPk, address weth) internal {
        _registerWithdraw(account, ownerPk, setupPk, weth);
        _grantWithdraw(account, ownerPk, setupPk);
    }

    /// Registers WETH.withdraw(uint256) as a time-delayed function whose only target is WETH.
    function _registerWithdraw(BasicAccount account, uint256 ownerPk, uint256 setupPk, address weth) private {
        EngineBlox.MetaTransaction memory m = _ownerSigned(
            account,
            ownerPk,
            GuardControllerDefinitions.GUARD_CONFIG_BATCH_META_SELECTOR,
            GuardControllerDefinitions.CONTROLLER_CONFIG_BATCH,
            GuardControllerDefinitions.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
            _withdrawGuard(weth)
        );
        _as(setupPk);
        uint256 txId = account.guardConfigBatchRequestAndApprove(m);
        _requireCompleted(account, vm.addr(ownerPk), txId, "withdraw guard config");
    }

    function _withdrawGuard(address weth) private pure returns (bytes memory) {
        EngineBlox.TxAction[] memory actions = new EngineBlox.TxAction[](3);
        actions[0] = EngineBlox.TxAction.EXECUTE_TIME_DELAY_REQUEST;
        actions[1] = EngineBlox.TxAction.EXECUTE_TIME_DELAY_APPROVE;
        actions[2] = EngineBlox.TxAction.EXECUTE_TIME_DELAY_CANCEL;
        IGuardController.GuardConfigAction[] memory guard = new IGuardController.GuardConfigAction[](2);
        guard[0] = IGuardController.GuardConfigAction(
            IGuardController.GuardConfigActionType.REGISTER_FUNCTION, abi.encode("withdraw(uint256)", "WETH_WITHDRAW", actions)
        );
        guard[1] = IGuardController.GuardConfigAction(
            IGuardController.GuardConfigActionType.ADD_TARGET_TO_WHITELIST, abi.encode(WETH_WITHDRAW_SELECTOR, weth)
        );
        return abi.encode(guard);
    }

    /// OWNER_ROLE: time-delayed request and approve on WETH.withdraw and on native transfers.
    function _grantWithdraw(BasicAccount account, uint256 ownerPk, uint256 setupPk) private {
        uint16 timeDelay = EngineBlox.addActionToBitmap(
            EngineBlox.addActionToBitmap(0, EngineBlox.TxAction.EXECUTE_TIME_DELAY_REQUEST),
            EngineBlox.TxAction.EXECUTE_TIME_DELAY_APPROVE
        );
        bytes4[] memory w = new bytes4[](1);
        w[0] = WETH_WITHDRAW_SELECTOR;
        bytes4[] memory n = new bytes4[](1);
        n[0] = EngineBlox.NATIVE_TRANSFER_SELECTOR;
        IRuntimeRBAC.RoleConfigAction[] memory roles = new IRuntimeRBAC.RoleConfigAction[](2);
        roles[0] = IRuntimeRBAC.RoleConfigAction(
            IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
            abi.encode(EngineBlox.OWNER_ROLE, EngineBlox.FunctionPermission(WETH_WITHDRAW_SELECTOR, timeDelay, w))
        );
        roles[1] = IRuntimeRBAC.RoleConfigAction(
            IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
            abi.encode(EngineBlox.OWNER_ROLE, EngineBlox.FunctionPermission(EngineBlox.NATIVE_TRANSFER_SELECTOR, timeDelay, n))
        );
        EngineBlox.MetaTransaction memory m = _ownerSigned(
            account,
            ownerPk,
            IRuntimeRBAC.roleConfigBatchRequestAndApprove.selector,
            RuntimeRBACDefinitions.ROLE_CONFIG_BATCH,
            RuntimeRBACDefinitions.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
            abi.encode(roles)
        );
        _as(setupPk);
        uint256 txId = account.roleConfigBatchRequestAndApprove(m);
        _requireCompleted(account, vm.addr(ownerPk), txId, "withdraw role config");
    }

    /// Makes `plan` the only broadcaster at once. Adoption only adds limits, so it need not wait;
    /// every later change of plan must wait out the account's timelock.
    /// Two steps, because the owner's approval signs the stored request record, which must already be on chain.
    function _requestAdoption(BasicAccount account, uint256 ownerPk, uint256 setupPk, address plan)
        internal
        returns (uint256 txId)
    {
        _as(ownerPk);
        txId = account.updateBroadcasterRequest(plan, vm.addr(setupPk));
    }

    function _approveAdoption(BasicAccount account, uint256 ownerPk, uint256 setupPk, uint256 txId) internal {
        EngineBlox.MetaTransaction memory m = _signedBroadcasterApproval(account, ownerPk, txId);
        _as(setupPk);
        account.updateBroadcasterApprovalWithMetaTx(m);
    }

    function _signedTransfer(BasicAccount account, uint256 pk, address token, address to, uint256 amount)
        internal
        view
        returns (EngineBlox.MetaTransaction memory m)
    {
        address signer = vm.addr(pk);
        EngineBlox.MetaTxParams memory mp = account.createMetaTxParams(
            address(account),
            IGuardController.requestAndApproveExecution.selector,
            EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE,
            1 hours,
            0,
            signer
        );
        m = account.generateUnsignedMetaTransactionForNew(
            signer, token, 0, 0, ERC20_TRANSFER_OP, EngineBlox.ERC20_TRANSFER_SELECTOR, abi.encode(to, amount), mp
        );
        m.signature = _sig(pk, m.message);
    }

    function _signedBroadcasterApproval(BasicAccount account, uint256 ownerPk, uint256 txId)
        internal
        view
        returns (EngineBlox.MetaTransaction memory m)
    {
        EngineBlox.MetaTxParams memory mp = account.createMetaTxParams(
            address(account),
            ISecureOwnable.updateBroadcasterApprovalWithMetaTx.selector,
            EngineBlox.TxAction.SIGN_META_APPROVE,
            1 hours,
            0,
            vm.addr(ownerPk)
        );
        m = account.generateUnsignedMetaTransactionForExisting(txId, mp);
        m.signature = _sig(ownerPk, m.message);
    }

    /// An owner-signed "request and approve" meta-transaction for one of the account's own config batches.
    function _ownerSigned(
        BasicAccount account,
        uint256 ownerPk,
        bytes4 handler,
        bytes32 opType,
        bytes4 execSelector,
        bytes memory params
    ) internal view returns (EngineBlox.MetaTransaction memory m) {
        address owner = vm.addr(ownerPk);
        EngineBlox.MetaTxParams memory mp = account.createMetaTxParams(
            address(account), handler, EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE, 1 hours, 0, owner
        );
        m = account.generateUnsignedMetaTransactionForNew(
            owner, address(account), 0, 0, opType, execSelector, params, mp
        );
        m.signature = _sig(ownerPk, m.message);
    }

    /// Bloxchain records a failed inner execution without reverting, so check the status.
    function _requireCompleted(BasicAccount account, address owner, uint256 txId, string memory what) internal {
        _viewAs(owner);
        require(account.getTransaction(txId).status == EngineBlox.TxStatus.COMPLETED, string.concat(what, " failed"));
    }

    function _sig(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }
}
