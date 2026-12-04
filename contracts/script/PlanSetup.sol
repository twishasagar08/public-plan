// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { CommonBase } from "forge-std/Base.sol";
import { Blox, IBloxAccount } from "../src/interfaces/IBloxAccount.sol";

/// Steps shared by the deploy script and the fork tests to turn a fresh Bloxchain BasicAccount into a plan account.
/// `_as(pk)` makes the next state-changing call come from that key: a prank in tests, a broadcast in scripts.
/// Meta-transactions are built before `_as`, because building them makes view calls that would consume the prank.
abstract contract PlanSetup is CommonBase {
    bytes32 internal constant AGENT_ROLE = keccak256("PLAN_AGENT");

    function _as(uint256 pk) internal virtual;

    /// For role-gated view calls; never broadcast.
    function _viewAs(address who) internal virtual {
        vm.prank(who);
    }

    /// Gives the agent a role that can only sign "transfer this token" executions, lets the broadcaster relay them,
    /// and whitelists the token as the only transfer target. Owner signs, the setup broadcaster submits.
    function _configureAccount(IBloxAccount account, uint256 ownerPk, uint256 setupPk, address agent, address token)
        internal
    {
        bytes4[] memory transferOnly = new bytes4[](1);
        transferOnly[0] = Blox.ERC20_TRANSFER;
        uint16 sign = _bit(Blox.TxAction.SIGN_META_REQUEST_AND_APPROVE);
        uint16 relay = _bit(Blox.TxAction.EXECUTE_META_REQUEST_AND_APPROVE);

        Blox.ConfigAction[] memory roles = new Blox.ConfigAction[](5);
        roles[0] = Blox.ConfigAction(0, abi.encode("PLAN_AGENT", uint256(1))); // CREATE_ROLE, one wallet
        roles[1] = Blox.ConfigAction(2, abi.encode(AGENT_ROLE, agent)); // ADD_WALLET
        roles[2] = Blox.ConfigAction(4, abi.encode(AGENT_ROLE, Blox.FunctionPermission(Blox.ERC20_TRANSFER, sign, transferOnly)));
        roles[3] = Blox.ConfigAction(
            4, abi.encode(AGENT_ROLE, Blox.FunctionPermission(Blox.REQUEST_AND_APPROVE_EXECUTION, sign, transferOnly))
        );
        roles[4] = Blox.ConfigAction(
            4, abi.encode(Blox.BROADCASTER_ROLE, Blox.FunctionPermission(Blox.ERC20_TRANSFER, relay, transferOnly))
        );
        _configBatch(
            account,
            ownerPk,
            setupPk,
            "roleConfigBatchRequestAndApprove",
            keccak256("ROLE_CONFIG_BATCH"),
            "executeRoleConfigBatch((uint8,bytes)[])",
            abi.encode(roles)
        );

        Blox.ConfigAction[] memory guard = new Blox.ConfigAction[](1);
        guard[0] = Blox.ConfigAction(0, abi.encode(Blox.ERC20_TRANSFER, token)); // ADD_TARGET_TO_WHITELIST
        _configBatch(
            account,
            ownerPk,
            setupPk,
            "guardConfigBatchRequestAndApprove",
            keccak256("CONTROLLER_CONFIG_BATCH"),
            "executeGuardConfigBatch((uint8,bytes)[])",
            abi.encode(guard)
        );
    }

    /// Makes `plan` the only broadcaster at once. Adoption only adds limits, so it need not wait;
    /// every later change of plan must wait out the account's timelock.
    /// Two steps, because the owner's approval signs the stored request record, which must already be on chain.
    function _requestAdoption(IBloxAccount account, uint256 ownerPk, uint256 setupPk, address plan)
        internal
        returns (uint256 txId)
    {
        _as(ownerPk);
        txId = account.updateBroadcasterRequest(plan, vm.addr(setupPk));
    }

    function _approveAdoption(IBloxAccount account, uint256 ownerPk, uint256 setupPk, uint256 txId) internal {
        Blox.MetaTransaction memory m = _signedBroadcasterApproval(account, ownerPk, txId);
        _as(setupPk);
        account.updateBroadcasterApprovalWithMetaTx(m);
    }

    function _signedTransfer(IBloxAccount account, uint256 pk, address token, address to, uint256 amount)
        internal
        view
        returns (Blox.MetaTransaction memory m)
    {
        address signer = vm.addr(pk);
        Blox.MetaTxParams memory mp = account.createMetaTxParams(
            address(account),
            Blox.REQUEST_AND_APPROVE_EXECUTION,
            Blox.TxAction.SIGN_META_REQUEST_AND_APPROVE,
            1 hours,
            0,
            signer
        );
        m = account.generateUnsignedMetaTransactionForNew(
            signer, token, 0, 0, Blox.ERC20_TRANSFER_OP, Blox.ERC20_TRANSFER, abi.encode(to, amount), mp
        );
        m.signature = _sig(pk, m.message);
    }

    function _signedBroadcasterApproval(IBloxAccount account, uint256 ownerPk, uint256 txId)
        internal
        view
        returns (Blox.MetaTransaction memory m)
    {
        Blox.MetaTxParams memory mp = account.createMetaTxParams(
            address(account),
            bytes4(keccak256(abi.encodePacked("updateBroadcasterApprovalWithMetaTx", Blox.META_TUPLE))),
            Blox.TxAction.SIGN_META_APPROVE,
            1 hours,
            0,
            vm.addr(ownerPk)
        );
        m = account.generateUnsignedMetaTransactionForExisting(txId, mp);
        m.signature = _sig(ownerPk, m.message);
    }

    function _configBatch(
        IBloxAccount account,
        uint256 ownerPk,
        uint256 setupPk,
        string memory handler,
        bytes32 opType,
        string memory execSig,
        bytes memory params
    ) internal {
        bytes4 handlerSel = bytes4(keccak256(abi.encodePacked(handler, Blox.META_TUPLE)));
        address owner = vm.addr(ownerPk);
        Blox.MetaTxParams memory mp = account.createMetaTxParams(
            address(account), handlerSel, Blox.TxAction.SIGN_META_REQUEST_AND_APPROVE, 1 hours, 0, owner
        );
        Blox.MetaTransaction memory m = account.generateUnsignedMetaTransactionForNew(
            owner, address(account), 0, 0, opType, bytes4(keccak256(bytes(execSig))), params, mp
        );
        m.signature = _sig(ownerPk, m.message);
        _as(setupPk);
        (bool ok, bytes memory ret) = address(account).call(abi.encodeWithSelector(handlerSel, m));
        require(ok, string.concat(handler, " reverted"));
        // Bloxchain records a failed inner execution without reverting, so check the status
        uint256 txId = abi.decode(ret, (uint256));
        _viewAs(owner);
        require(account.getTransaction(txId).status == Blox.TxStatus.COMPLETED, string.concat(handler, " failed"));
    }

    function _bit(Blox.TxAction a) internal pure returns (uint16) {
        return uint16(1) << uint8(a);
    }

    function _sig(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }
}
