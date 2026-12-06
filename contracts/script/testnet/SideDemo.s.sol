// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Script, console } from "forge-std/Script.sol";
import { PlanSetup } from "../PlanSetup.sol";
import { PublicPlan } from "../../src/PublicPlan.sol";
import { IERC20 } from "../../src/interfaces/IUniswap.sol";
import { BasicAccount } from "@bloxchain/contracts/account/BasicAccount.sol";
import { BasicFactory } from "@bloxchain/contracts/factory/BasicFactory.sol";
import { EngineBlox } from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import { IRuntimeRBAC } from "@bloxchain/contracts/core/access/interface/IRuntimeRBAC.sol";
import { IGuardController } from "@bloxchain/contracts/core/execution/interface/IGuardController.sol";
import { RuntimeRBACDefinitions } from "@bloxchain/contracts/core/access/lib/definitions/RuntimeRBACDefinitions.sol";
import { GuardControllerDefinitions } from
    "@bloxchain/contracts/core/execution/lib/definitions/GuardControllerDefinitions.sol";
import { BaseSepolia } from "./BaseSepolia.sol";

/// SIDE DEMO on Base Sepolia, on its own governed account (not the live plan's account). Driven step by step by
/// scripts/testnet/side-demo.sh, one entry point per run (forge script ... --sig "<step>()"):
///   setup()          founder deposits; roles: SIDE_HELD_AGENT (may only FILE a token transfer through the timelock),
///                    SIDE_REVIEWER (may sign the meta-approval of that transfer, or approve it directly after the
///                    timelock); the setup broadcaster may relay both; transfer may reach the token only; owner withdraw
///                    rights as on the plan accounts
///   held()           the side agent files a token transfer with executeWithTimeLock: it is held (PENDING) for the
///                    account's timelock
///   approve(txId)    the reviewer signs the meta-approval of that held transfer and the setup broadcaster relays it
///                    through approveTimeLockExecutionWithMetaTx. Bloxchain's meta-tx approval path does not check the
///                    release time, by design (EngineBlox._txApprovalWithMetaTx), so the transfer settles at once
///   plan()           PLAN_AGENT role for the same agent key, the current PublicPlan deployed and its adoption requested
///   adopt(txId)      the owner signs the adoption and the setup key relays it: the plan becomes the only broadcaster
///   auction()        the side agent sells tranche 1 through the plan by a CCA auction (operator-run, not a model decision)
/// Keys come only from the environment under their own names (TEST_PK, SIDE_*_PK), never AGENT_PK/OWNER_PK/SETUP_PK,
/// because forge also loads contracts/.env, which holds the live plan's keys. Each derived address is checked.
contract SideDemo is Script, PlanSetup {
    address constant FOUNDER = 0x5298057429611Bf5606dda6FbF07Cc7B73e602Bc;
    address constant LIVE_AGENT = 0x4a9b1E16f794b581527BB8D2E4974560D3e12fD4; // the live plan's agent: never used here
    bytes32 constant HELD_AGENT_ROLE = keccak256("SIDE_HELD_AGENT");
    bytes32 constant REVIEWER_ROLE = keccak256("SIDE_REVIEWER");

    uint256 ownerPk;
    uint256 setupPk;
    uint256 agentPk;
    uint256 reviewerPk;
    BasicAccount account;

    function _as(uint256 pk) internal override {
        vm.broadcast(pk);
    }

    function _load() internal {
        require(block.chainid == BaseSepolia.CHAIN_ID, "Base Sepolia or a fork of it");
        ownerPk = vm.envUint("TEST_PK");
        setupPk = vm.envUint("SIDE_SETUP_PK");
        agentPk = vm.envUint("SIDE_AGENT_PK");
        reviewerPk = vm.envUint("SIDE_REVIEWER_PK");
        require(vm.addr(ownerPk) == FOUNDER, "TEST_PK is not the founder");
        require(vm.addr(agentPk) == vm.envAddress("SIDE_AGENT_ADDR"), "SIDE_AGENT_PK mismatch");
        require(vm.addr(setupPk) == vm.envAddress("SIDE_SETUP_ADDR"), "SIDE_SETUP_PK mismatch");
        require(vm.addr(reviewerPk) == vm.envAddress("SIDE_REVIEWER_ADDR"), "SIDE_REVIEWER_PK mismatch");
        address[4] memory k = [vm.addr(ownerPk), vm.addr(setupPk), vm.addr(agentPk), vm.addr(reviewerPk)];
        for (uint256 i; i < 4; i++) {
            require(k[i] != LIVE_AGENT, "the live agent key must not be used");
            for (uint256 j = i + 1; j < 4; j++) {
                require(k[i] != k[j], "side keys must differ");
            }
        }
        account = BasicAccount(payable(vm.envAddress("SIDE_ACCOUNT")));
        require(BasicFactory(BaseSepolia.BLOX_FACTORY).isClone(address(account)), "account not minted by the official factory");
        require(account.owner() == FOUNDER, "account owner is not the founder");
    }

    // ---------- item 1: review before settle ----------

    function setup() external {
        _load();
        address[] memory b = account.getBroadcasters();
        require(b.length == 1 && b[0] == vm.addr(setupPk), "setup key is not the broadcaster");
        address token = vm.envAddress("SIDE_TOKEN");
        _as(ownerPk);
        IERC20(token).transfer(address(account), vm.envUint("DEPOSIT"));
        _sideRoles();
        _whitelistToken(token);
        _configureWithdraw(account, ownerPk, setupPk, BaseSepolia.WETH);
        console.log("setup done; account holds", IERC20(token).balanceOf(address(account)));
    }

    function _sideRoles() internal {
        bytes4 transfer = EngineBlox.ERC20_TRANSFER_SELECTOR;
        bytes4[] memory transferOnly = new bytes4[](1);
        transferOnly[0] = transfer;
        uint16 request = EngineBlox.addActionToBitmap(0, EngineBlox.TxAction.EXECUTE_TIME_DELAY_REQUEST);
        uint16 delayedApprove = EngineBlox.addActionToBitmap(0, EngineBlox.TxAction.EXECUTE_TIME_DELAY_APPROVE);
        uint16 signApprove = EngineBlox.addActionToBitmap(0, EngineBlox.TxAction.SIGN_META_APPROVE);
        // the broadcaster relays the reviewer's meta-approval now and, after adoption, the plan relays tranche transfers
        uint16 relay = EngineBlox.addActionToBitmap(
            EngineBlox.addActionToBitmap(0, EngineBlox.TxAction.EXECUTE_META_APPROVE),
            EngineBlox.TxAction.EXECUTE_META_REQUEST_AND_APPROVE
        );

        IRuntimeRBAC.RoleConfigActionType addFn = IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE;
        IRuntimeRBAC.RoleConfigAction[] memory r = new IRuntimeRBAC.RoleConfigAction[](10);
        // the held agent: may only file a token transfer through the timelock; it can neither approve nor sign one
        r[0] = IRuntimeRBAC.RoleConfigAction(IRuntimeRBAC.RoleConfigActionType.CREATE_ROLE, abi.encode("SIDE_HELD_AGENT", uint256(1)));
        r[1] = IRuntimeRBAC.RoleConfigAction(IRuntimeRBAC.RoleConfigActionType.ADD_WALLET, abi.encode(HELD_AGENT_ROLE, vm.addr(agentPk)));
        r[2] = IRuntimeRBAC.RoleConfigAction(addFn, abi.encode(HELD_AGENT_ROLE, EngineBlox.FunctionPermission(transfer, request, transferOnly)));
        r[3] = IRuntimeRBAC.RoleConfigAction(
            addFn,
            abi.encode(
                HELD_AGENT_ROLE,
                EngineBlox.FunctionPermission(GuardControllerDefinitions.EXECUTE_WITH_TIMELOCK_SELECTOR, request, transferOnly)
            )
        );
        // the reviewer: signs the meta-approval of a held transfer, or approves it directly once the timelock has run
        r[4] = IRuntimeRBAC.RoleConfigAction(IRuntimeRBAC.RoleConfigActionType.CREATE_ROLE, abi.encode("SIDE_REVIEWER", uint256(1)));
        r[5] = IRuntimeRBAC.RoleConfigAction(IRuntimeRBAC.RoleConfigActionType.ADD_WALLET, abi.encode(REVIEWER_ROLE, vm.addr(reviewerPk)));
        r[6] = IRuntimeRBAC.RoleConfigAction(
            addFn, abi.encode(REVIEWER_ROLE, EngineBlox.FunctionPermission(transfer, signApprove | delayedApprove, transferOnly))
        );
        r[7] = IRuntimeRBAC.RoleConfigAction(
            addFn,
            abi.encode(
                REVIEWER_ROLE,
                EngineBlox.FunctionPermission(GuardControllerDefinitions.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, signApprove, transferOnly)
            )
        );
        r[8] = IRuntimeRBAC.RoleConfigAction(
            addFn,
            abi.encode(
                REVIEWER_ROLE,
                EngineBlox.FunctionPermission(GuardControllerDefinitions.APPROVE_TIMELOCK_EXECUTION_SELECTOR, delayedApprove, transferOnly)
            )
        );
        r[9] = IRuntimeRBAC.RoleConfigAction(
            addFn, abi.encode(EngineBlox.BROADCASTER_ROLE, EngineBlox.FunctionPermission(transfer, relay, transferOnly))
        );
        _roleBatch(r, "side roles");
    }

    function _roleBatch(IRuntimeRBAC.RoleConfigAction[] memory r, string memory what) internal {
        EngineBlox.MetaTransaction memory m = _ownerSigned(
            account,
            ownerPk,
            IRuntimeRBAC.roleConfigBatchRequestAndApprove.selector,
            RuntimeRBACDefinitions.ROLE_CONFIG_BATCH,
            RuntimeRBACDefinitions.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
            abi.encode(r)
        );
        _as(setupPk);
        uint256 txId = account.roleConfigBatchRequestAndApprove(m);
        _requireCompleted(account, vm.addr(ownerPk), txId, what);
    }

    function _whitelistToken(address token) internal {
        IGuardController.GuardConfigAction[] memory g = new IGuardController.GuardConfigAction[](1);
        g[0] = IGuardController.GuardConfigAction(
            IGuardController.GuardConfigActionType.ADD_TARGET_TO_WHITELIST, abi.encode(EngineBlox.ERC20_TRANSFER_SELECTOR, token)
        );
        EngineBlox.MetaTransaction memory m = _ownerSigned(
            account,
            ownerPk,
            GuardControllerDefinitions.GUARD_CONFIG_BATCH_META_SELECTOR,
            GuardControllerDefinitions.CONTROLLER_CONFIG_BATCH,
            GuardControllerDefinitions.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
            abi.encode(g)
        );
        _as(setupPk);
        uint256 txId = account.guardConfigBatchRequestAndApprove(m);
        _requireCompleted(account, vm.addr(ownerPk), txId, "token whitelist");
    }

    /// The agent files the transfer; Bloxchain holds it until releaseTime = now + the account's timelock.
    function held() external {
        _load();
        address token = vm.envAddress("SIDE_TOKEN");
        address to = vm.envAddress("HELD_TO");
        uint256 amount = vm.envUint("HELD_AMOUNT");
        _as(agentPk);
        uint256 txId = account.executeWithTimeLock(
            token, 0, EngineBlox.ERC20_TRANSFER_SELECTOR, abi.encode(to, amount), 200_000, ERC20_TRANSFER_OP
        );
        _viewAs(vm.addr(ownerPk));
        EngineBlox.TxRecord memory t = account.getTransaction(txId);
        require(t.status == EngineBlox.TxStatus.PENDING, "transfer is not held");
        console.log("held txId", txId);
        console.log("releaseTime", t.releaseTime);
    }

    /// The reviewer signs, the setup broadcaster relays. Checks the transfer really ran (Bloxchain records a failed
    /// inner call without reverting) and that the tokens arrived.
    function approve(uint256 txId) external {
        _load();
        address token = vm.envAddress("SIDE_TOKEN");
        address to = vm.envAddress("HELD_TO");
        uint256 amount = vm.envUint("HELD_AMOUNT");
        address reviewer = vm.addr(reviewerPk);
        EngineBlox.MetaTxParams memory mp = account.createMetaTxParams(
            address(account),
            GuardControllerDefinitions.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
            EngineBlox.TxAction.SIGN_META_APPROVE,
            1 hours,
            0,
            reviewer
        );
        EngineBlox.MetaTransaction memory m = account.generateUnsignedMetaTransactionForExisting(txId, mp);
        m.signature = _sig(reviewerPk, m.message);
        uint256 before = IERC20(token).balanceOf(to);
        _viewAs(vm.addr(ownerPk));
        uint256 releaseTime = account.getTransaction(txId).releaseTime;
        require(block.timestamp < releaseTime, "the timelock has already run; this would not show the meta path");
        _as(setupPk);
        account.approveTimeLockExecutionWithMetaTx(m);
        _requireCompleted(account, vm.addr(ownerPk), txId, "held transfer");
        require(IERC20(token).balanceOf(to) - before == amount, "tokens did not arrive");
        console.log("settled txId", txId);
        console.log("seconds before releaseTime", releaseTime - block.timestamp);
    }

    // ---------- side-2 (scripts/testnet/held-sale.sh): the reviewer may also cancel a held transfer ----------

    /// One owner-signed role batch: a new role SIDE_REVIEW_CANCEL for the reviewer key, which may cancel a held token
    /// transfer directly (cancelTimeLockExecution). EngineBlox checks the cancel action on both the execution selector
    /// (transfer) and the handler (cancelTimeLockExecution). A new role, because SIDE_REVIEWER already holds the transfer
    /// selector and addFunctionToRole refuses a selector twice on one role.
    function cancelRights() external {
        _load();
        bytes4 transfer = EngineBlox.ERC20_TRANSFER_SELECTOR;
        bytes4[] memory transferOnly = new bytes4[](1);
        transferOnly[0] = transfer;
        uint16 cancel = EngineBlox.addActionToBitmap(0, EngineBlox.TxAction.EXECUTE_TIME_DELAY_CANCEL);
        bytes32 role = keccak256("SIDE_REVIEW_CANCEL");
        IRuntimeRBAC.RoleConfigActionType addFn = IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE;
        IRuntimeRBAC.RoleConfigAction[] memory r = new IRuntimeRBAC.RoleConfigAction[](4);
        r[0] = IRuntimeRBAC.RoleConfigAction(IRuntimeRBAC.RoleConfigActionType.CREATE_ROLE, abi.encode("SIDE_REVIEW_CANCEL", uint256(1)));
        r[1] = IRuntimeRBAC.RoleConfigAction(IRuntimeRBAC.RoleConfigActionType.ADD_WALLET, abi.encode(role, vm.addr(reviewerPk)));
        r[2] = IRuntimeRBAC.RoleConfigAction(addFn, abi.encode(role, EngineBlox.FunctionPermission(transfer, cancel, transferOnly)));
        r[3] = IRuntimeRBAC.RoleConfigAction(
            addFn,
            abi.encode(role, EngineBlox.FunctionPermission(GuardControllerDefinitions.CANCEL_TIMELOCK_EXECUTION_SELECTOR, cancel, transferOnly))
        );
        _roleBatch(r, "reviewer cancel rights");
        console.log("reviewer may cancel held transfers");
    }

    /// The reviewer cancels a held transfer during its hold. Checks the record is CANCELLED, the release time had not
    /// come, and no token moved: the account and the named recipient hold what they held before.
    function cancel(uint256 txId) external {
        _load();
        address token = vm.envAddress("SIDE_TOKEN");
        address to = vm.envAddress("HELD_TO");
        _viewAs(vm.addr(ownerPk));
        EngineBlox.TxRecord memory t = account.getTransaction(txId);
        require(t.status == EngineBlox.TxStatus.PENDING, "transfer is not held");
        require(block.timestamp < t.releaseTime, "the hold is over");
        uint256 accountBefore = IERC20(token).balanceOf(address(account));
        uint256 toBefore = IERC20(token).balanceOf(to);
        _as(reviewerPk);
        account.cancelTimeLockExecution(txId);
        _viewAs(vm.addr(ownerPk));
        require(account.getTransaction(txId).status == EngineBlox.TxStatus.CANCELLED, "not cancelled");
        require(IERC20(token).balanceOf(address(account)) == accountBefore, "account balance moved");
        require(IERC20(token).balanceOf(to) == toBefore, "recipient balance moved");
        console.log("cancelled txId", txId);
        console.log("seconds before releaseTime", t.releaseTime - block.timestamp);
        console.log("account still holds", accountBefore);
    }

    // ---------- side-3 (scripts/testnet/halt-demo.sh): the emergency stop ----------

    /// Prints the calldata of sellBySwap for one full tranche (0.3% pool, minOut 0, so the plan's limit applies),
    /// signed by the side agent key now. Not broadcast: the shell sends it, so the attempt after halt() lands on chain.
    function swapCalldata() external {
        _load();
        PublicPlan p = PublicPlan(payable(vm.envAddress("SIDE_PLAN")));
        require(p.agent() == vm.addr(agentPk) && p.account() == address(account), "not the side plan");
        EngineBlox.MetaTransaction memory m = _signedTransfer(account, agentPk, p.token(), address(p), p.trancheMax());
        console.log("calldata", vm.toString(abi.encodeCall(PublicPlan.sellBySwap, (m, 3000, 0, vm.envString("REASON")))));
    }

    // ---------- item 2: a CCA auction on the current PublicPlan ----------

    function plan() external {
        _load();
        address agent = vm.addr(agentPk);
        bytes4 transfer = EngineBlox.ERC20_TRANSFER_SELECTOR;
        bytes4[] memory transferOnly = new bytes4[](1);
        transferOnly[0] = transfer;
        uint16 sign = EngineBlox.addActionToBitmap(0, EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE);
        IRuntimeRBAC.RoleConfigAction[] memory r = new IRuntimeRBAC.RoleConfigAction[](4);
        r[0] = IRuntimeRBAC.RoleConfigAction(IRuntimeRBAC.RoleConfigActionType.CREATE_ROLE, abi.encode("PLAN_AGENT", uint256(1)));
        r[1] = IRuntimeRBAC.RoleConfigAction(IRuntimeRBAC.RoleConfigActionType.ADD_WALLET, abi.encode(AGENT_ROLE, agent));
        r[2] = IRuntimeRBAC.RoleConfigAction(
            IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE, abi.encode(AGENT_ROLE, EngineBlox.FunctionPermission(transfer, sign, transferOnly))
        );
        r[3] = IRuntimeRBAC.RoleConfigAction(
            IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
            abi.encode(AGENT_ROLE, EngineBlox.FunctionPermission(IGuardController.requestAndApproveExecution.selector, sign, transferOnly))
        );
        _roleBatch(r, "plan agent role");

        uint256 trancheMax = vm.envUint("TRANCHE_MAX");
        _as(setupPk);
        PublicPlan p = new PublicPlan(
            PublicPlan.Config({
                account: address(account),
                token: vm.envAddress("SIDE_TOKEN"),
                agent: agent,
                weth: BaseSepolia.WETH,
                swapRouter: BaseSepolia.SWAP_ROUTER,
                ccaFactory: BaseSepolia.CCA_FACTORY,
                start: uint64(vm.envOr("START", block.timestamp)), // START: first tranche not before this time
                interval: uint32(vm.envUint("INTERVAL_SEC")),
                tranches: uint16(vm.envUint("TRANCHES")),
                trancheMax: uint128(trancheMax),
                minPriceWad: vm.envUint("MIN_PRICE_WAD")
            })
        );
        uint256 adoptionTx = _requestAdoption(account, ownerPk, setupPk, address(p));
        console.log("plan", address(p));
        console.log("adoption txId", adoptionTx);
    }

    function adopt(uint256 txId) external {
        _load();
        address p = vm.envAddress("SIDE_PLAN");
        _approveAdoption(account, ownerPk, setupPk, txId);
        address[] memory b = account.getBroadcasters();
        require(b.length == 1 && b[0] == p, "plan is not the only broadcaster");
        console.log("plan adopted; only broadcaster:", p);
    }

    function auction() external {
        _load();
        PublicPlan p = PublicPlan(payable(vm.envAddress("SIDE_PLAN")));
        require(p.agent() == vm.addr(agentPk) && p.account() == address(account), "not the side plan");
        uint256 amount = p.trancheMax();
        EngineBlox.MetaTransaction memory m = _signedTransfer(account, agentPk, p.token(), address(p), amount);
        uint256 floorWad = vm.envUint("FLOOR_WAD");
        require(floorWad > p.minPriceWad(), "floor must be above the limit");
        _as(agentPk);
        address a = p.sellByAuction(m, uint40(vm.envUint("AUCTION_BLOCKS")), floorWad, vm.envString("REASON"));
        console.log("auction", a);
    }
}
