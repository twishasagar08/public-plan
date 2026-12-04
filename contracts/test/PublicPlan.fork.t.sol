// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Test } from "forge-std/Test.sol";
import { PublicPlan } from "../src/PublicPlan.sol";
import { Blox, IBloxAccount, IBloxFactory } from "../src/interfaces/IBloxAccount.sol";
import { IERC20 } from "../src/interfaces/IUniswap.sol";
import { PlanSetup } from "../script/PlanSetup.sol";

interface ICCABid {
    function submitBid(uint256 maxPrice, uint128 amount, address owner, bytes calldata hookData)
        external
        payable
        returns (uint256);
    function checkpoint() external;
    function exitBid(uint256 bidId) external;
    function claimTokens(uint256 bidId) external;
}

/// End-to-end on a Base mainnet fork: the real Bloxchain factory, the real CCA factory, a real Uniswap v3 pool.
contract PublicPlanForkTest is Test, PlanSetup {
    // Base mainnet
    IBloxFactory constant BLOX_FACTORY = IBloxFactory(0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8);
    address constant CCA_FACTORY = 0x000000001F26a0044BaA66024e7b6599c61963F8;
    address constant SWAP_ROUTER = 0x2626664c2603336E57B271c5C0b26F421741e481; // SwapRouter02
    address constant UNIVERSAL_ROUTER = 0x6fF5693b99212Da76ad316178A184AB56D299b43;
    address constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address constant WETH = 0x4200000000000000000000000000000000000006;
    address constant DEGEN = 0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed;

    uint256 constant COOLING_OFF = 1 days; // BasicAccount minimum; mainnet plans would use 30-90 days
    uint256 constant TRANCHE = 250_000e18;

    uint256 ownerPk = 0xA11CE;
    uint256 agentPk = 0xA6E47;
    uint256 setupPk = 0x5E7;
    address owner = vm.addr(ownerPk);
    address agent = vm.addr(agentPk);
    address setup = vm.addr(setupPk);
    address recovery = makeAddr("recovery");

    IBloxAccount account;
    PublicPlan plan;

    function setUp() public {
        vm.createSelectFork(vm.envOr("BASE_RPC", string("https://mainnet.base.org")));

        vm.prank(owner);
        account = IBloxAccount(BLOX_FACTORY.cloneBlox(owner, setup, recovery, COOLING_OFF));
        deal(DEGEN, address(account), 1_000_000e18);

        _configureAccount(account, ownerPk, setupPk, agent, DEGEN);
        plan = _deployPlan(1e9); // limit price: 1e-9 ETH per DEGEN
        _approveAdoption(account, ownerPk, setupPk, _requestAdoption(account, ownerPk, setupPk, address(plan)));
        assertEq(account.getBroadcasters().length, 1);
        assertEq(account.getBroadcasters()[0], address(plan), "plan is the only broadcaster");
    }

    // ---------- the plan working ----------

    function test_agentSellsTrancheBySwap() public {
        uint256 wethBefore = IERC20(WETH).balanceOf(address(account));
        Blox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        uint256 proceeds = plan.sellBySwap(m, SWAP_ROUTER, _v3Swap(TRANCHE), "deep pool, low impact");
        assertGt(proceeds, 0);
        assertEq(IERC20(WETH).balanceOf(address(account)) - wethBefore, proceeds, "proceeds went to the account");
        assertEq(IERC20(DEGEN).balanceOf(address(account)), 750_000e18);
        assertEq(IERC20(DEGEN).balanceOf(address(plan)), 0, "plan keeps nothing");
        emit log_named_uint("WETH proceeds (wei)", proceeds);
    }

    function test_agentSellsTrancheByAuction() public {
        Blox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        address auction = plan.sellByAuction(m, 100, "thin pool, let the market bid");

        address bidder = makeAddr("bidder");
        vm.deal(bidder, 1 ether);
        uint256 floor = ((uint256(1e9) << 96) / 1e18 + 99) / 100 * 100;
        uint256 tick = floor / 100;
        vm.roll(block.number + 1);
        vm.prank(bidder);
        uint256 bidId = ICCABid(auction).submitBid{ value: 0.0001 ether }(floor + tick * 1000, 0.0001 ether, bidder, "");

        vm.roll(block.number + 101);
        ICCABid(auction).checkpoint();
        uint256 ethBefore = address(account).balance;
        plan.settle(auction); // anyone may settle
        assertGt(address(account).balance - ethBefore, 0, "auction ETH reached the account");

        ICCABid(auction).exitBid(bidId);
        ICCABid(auction).claimTokens(bidId);
        assertGt(IERC20(DEGEN).balanceOf(bidder), 0, "bidder got tokens");
        emit log_named_uint("auction ETH to account (wei)", address(account).balance - ethBefore);
        emit log_named_uint("DEGEN back in account", IERC20(DEGEN).balanceOf(address(account)));
    }

    // ---------- off-plan actions refused ----------

    function test_secondTrancheTooEarly() public {
        Blox.MetaTransaction memory first = _tranche(TRANCHE);
        vm.prank(agent);
        plan.sellBySwap(first, SWAP_ROUTER, _v3Swap(TRANCHE), "");
        Blox.MetaTransaction memory next = _tranche(TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "too early"));
        plan.sellBySwap(next, SWAP_ROUTER, _v3Swap(TRANCHE), "");
    }

    function test_trancheTooBig() public {
        Blox.MetaTransaction memory m = _tranche(TRANCHE + 1);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "tranche too big"));
        plan.sellBySwap(m, SWAP_ROUTER, _v3Swap(TRANCHE + 1), "");
    }

    function test_transferToAnyoneElseRefused() public {
        Blox.MetaTransaction memory m = _xfer(agentPk, agent, TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "tranche must come to the plan"));
        plan.sellBySwap(m, SWAP_ROUTER, _v3Swap(TRANCHE), "");
    }

    function test_belowLimitPriceRefused() public {
        PublicPlan greedy = _deployPlan(1e18); // 1 ETH per DEGEN: no pool will pay that
        vm.prank(owner);
        uint256 id = account.updateBroadcasterRequest(address(greedy), address(plan));
        vm.warp(block.timestamp + COOLING_OFF + 1);
        vm.prank(owner);
        account.updateBroadcasterDelayedApproval(id);

        Blox.MetaTransaction memory m = _xfer(agentPk, address(greedy), TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "below limit price"));
        greedy.sellBySwap(m, SWAP_ROUTER, _v3Swap(TRANCHE), "");
    }

    function test_onlyAgentMayRelayAndSign() public {
        Blox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "only the agent"));
        plan.sellBySwap(m, SWAP_ROUTER, _v3Swap(TRANCHE), "");

        Blox.MetaTransaction memory ownerSigned = _xfer(ownerPk, address(plan), TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "not signed by the agent"));
        plan.sellBySwap(ownerSigned, SWAP_ROUTER, _v3Swap(TRANCHE), "");
    }

    function test_insiderCannotSkipThePlan() public {
        Blox.MetaTransaction memory m = _xfer(agentPk, owner, 1_000_000e18);
        address[2] memory who = [owner, agent];
        for (uint256 i; i < 2; ++i) {
            vm.prank(who[i]);
            vm.expectRevert(); // NoPermission: only the plan holds the broadcaster role
            account.requestAndApproveExecution(m);
        }
        assertEq(IERC20(DEGEN).balanceOf(owner), 0);
    }

    function test_planChangeWaitsForCoolingOff() public {
        PublicPlan next = _deployPlan(2e9);
        vm.prank(owner);
        uint256 id = account.updateBroadcasterRequest(address(next), address(plan));

        // the fast path (owner-signed approval) needs the current broadcaster, and the plan relays only tranches
        Blox.MetaTransaction memory fast = _signedBroadcasterApproval(account, ownerPk, id);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "only tranche transfers"));
        plan.sellBySwap(fast, SWAP_ROUTER, "", "");
        vm.prank(owner);
        vm.expectRevert();
        account.updateBroadcasterApprovalWithMetaTx(fast);

        vm.prank(owner);
        vm.expectRevert(); // still cooling off
        account.updateBroadcasterDelayedApproval(id);

        vm.warp(block.timestamp + COOLING_OFF + 1);
        vm.prank(owner);
        account.updateBroadcasterDelayedApproval(id);
        assertEq(account.getBroadcasters()[0], address(next));
    }

    // ---------- helpers ----------

    function _deployPlan(uint256 minPriceWad) internal returns (PublicPlan) {
        return new PublicPlan(
            PublicPlan.Config({
                account: address(account),
                token: DEGEN,
                agent: agent,
                weth: WETH,
                permit2: PERMIT2,
                swapRouter: SWAP_ROUTER,
                universalRouter: UNIVERSAL_ROUTER,
                ccaFactory: CCA_FACTORY,
                start: uint64(block.timestamp),
                interval: 1 days,
                tranches: 4,
                trancheMax: uint128(TRANCHE),
                minPriceWad: minPriceWad
            })
        );
    }

    function _tranche(uint256 amount) internal view returns (Blox.MetaTransaction memory) {
        return _signedTransfer(account, agentPk, DEGEN, address(plan), amount);
    }

    function _xfer(uint256 pk, address to, uint256 amount) internal view returns (Blox.MetaTransaction memory) {
        return _signedTransfer(account, pk, DEGEN, to, amount);
    }

    function _as(uint256 pk) internal override {
        vm.prank(vm.addr(pk));
    }

    function _v3Swap(uint256 amount) internal view returns (bytes memory) {
        // SwapRouter02.exactInputSingle: DEGEN -> WETH in the 0.3% pool, WETH straight to the account
        return abi.encodeWithSelector(
            bytes4(keccak256("exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))")),
            DEGEN,
            WETH,
            uint24(3000),
            address(account),
            amount,
            uint256(0),
            uint160(0)
        );
    }

}
