// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Test } from "forge-std/Test.sol";
import { PublicPlan } from "../src/PublicPlan.sol";
import { BasicAccount } from "@bloxchain/contracts/account/BasicAccount.sol";
import { BasicFactory } from "@bloxchain/contracts/factory/BasicFactory.sol";
import { EngineBlox } from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import { IERC20 } from "../src/interfaces/IUniswap.sol";
import { PlanSetup } from "../script/PlanSetup.sol";
import { SharedValidation } from "@bloxchain/contracts/core/lib/utils/SharedValidation.sol";

interface ICCABid {
    error BidMustBeAboveClearingPrice();

    function submitBid(uint256 maxPrice, uint128 amount, address owner, bytes calldata hookData)
        external
        payable
        returns (uint256);
    function checkpoint() external;
    function exitBid(uint256 bidId) external;
    function claimTokens(uint256 bidId) external;
}

/// The plan's old swap entry point, which ran whatever router calldata the agent sent. Kept here to replay the attack.
interface IOldPlan {
    function sellBySwap(EngineBlox.MetaTransaction calldata metaTx, address router, bytes calldata routerData, string calldata reason)
        external
        returns (uint256);
}

interface IAllowance {
    function allowance(address owner, address spender) external view returns (uint256);
}

/// SwapRouter02's multicall helpers the old attack used.
interface IRouterAttack {
    function multicall(bytes[] calldata data) external payable returns (bytes[] memory);
    function pull(address token, uint256 value) external payable;
    function sweepToken(address token, uint256 amountMinimum, address recipient) external payable;
}

/// End-to-end on a Base mainnet fork, pinned to one block so results repeat: the real Bloxchain factory, the real
/// CCA factory, a real Uniswap v3 pool. BASE_RPC must serve state at FORK_BLOCK (publicnode does, for months back).
contract PublicPlanForkTest is Test, PlanSetup {
    // Base mainnet
    BasicFactory constant BLOX_FACTORY = BasicFactory(0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8);
    address constant CCA_FACTORY = 0x000000001F26a0044BaA66024e7b6599c61963F8;
    address constant SWAP_ROUTER = 0x2626664c2603336E57B271c5C0b26F421741e481; // SwapRouter02
    address constant WETH = 0x4200000000000000000000000000000000000006;
    address constant DEGEN = 0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed;

    uint256 constant COOLING_OFF = 1 days; // BasicAccount minimum; mainnet plans would use 30-90 days
    uint256 constant TRANCHE = 250_000e18;
    uint256 constant FORK_BLOCK = 66_517_000; // Base mainnet, 5 Dec 2026
    uint40 constant BLOCKS = 500; // the plan's shortest auction

    uint256 ownerPk = 0xA11CE;
    uint256 agentPk = 0xA6E47;
    uint256 setupPk = 0x5E7;
    address owner = vm.addr(ownerPk);
    address agent = vm.addr(agentPk);
    address setup = vm.addr(setupPk);
    address recovery = makeAddr("recovery");

    BasicAccount account;
    PublicPlan plan;

    function setUp() public {
        vm.createSelectFork(vm.envOr("BASE_RPC", string("https://base-rpc.publicnode.com")), vm.envOr("FORK_BLOCK", FORK_BLOCK));

        vm.prank(owner);
        account = BasicAccount(payable(BLOX_FACTORY.cloneBlox(owner, setup, recovery, COOLING_OFF)));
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
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        uint256 proceeds = plan.sellBySwap(m, 3000, 0, "deep pool, low impact");
        assertGe(proceeds * 1e18, TRANCHE * plan.minPriceWad(), "sold at or above the limit price");
        assertEq(IERC20(WETH).balanceOf(address(account)) - wethBefore, proceeds, "proceeds went to the account");
        assertEq(IERC20(DEGEN).balanceOf(address(account)), 750_000e18);
        assertEq(IERC20(DEGEN).balanceOf(address(plan)), 0, "plan keeps nothing");
        assertEq(IAllowance(DEGEN).allowance(address(plan), SWAP_ROUTER), 0, "no allowance left with the router");
        emit log_named_uint("WETH proceeds (wei)", proceeds);
    }

    function test_agentSellsTrancheByAuction() public {
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        address auction = plan.sellByAuction(m, BLOCKS, 1e9, "thin pool, let the market bid");

        address bidder = makeAddr("bidder");
        vm.deal(bidder, 1 ether);
        uint256 floor = ((uint256(1e9) << 96) / 1e18 + 99) / 100 * 100;
        uint256 tick = floor / 100;
        vm.roll(block.number + 1);
        vm.prank(bidder);
        uint256 bidId = ICCABid(auction).submitBid{ value: 0.0001 ether }(floor + tick * 1000, 0.0001 ether, bidder, "");

        vm.roll(block.number + BLOCKS + 1);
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
        EngineBlox.MetaTransaction memory first = _tranche(TRANCHE);
        vm.prank(agent);
        plan.sellBySwap(first, 3000, 0, "");
        EngineBlox.MetaTransaction memory next = _tranche(TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "too early"));
        plan.sellBySwap(next, 3000, 0, "");
    }

    function test_trancheTooBig() public {
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE + 1);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "tranche too big"));
        plan.sellBySwap(m, 3000, 0, "");
    }

    function test_transferToAnyoneElseRefused() public {
        EngineBlox.MetaTransaction memory m = _xfer(agentPk, agent, TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "tranche must come to the plan"));
        plan.sellBySwap(m, 3000, 0, "");
    }

    function test_belowLimitPriceRefused() public {
        PublicPlan greedy = _adopt(_deployPlan(1e18)); // 1 ETH per DEGEN: no pool will pay that

        EngineBlox.MetaTransaction memory m = _xfer(agentPk, address(greedy), TRANCHE);
        vm.prank(agent);
        // the plan asks the router for at least the limit price for the whole tranche, so the router itself refuses
        vm.expectRevert(bytes("Too little received"));
        greedy.sellBySwap(m, 3000, 0, "");
    }

    function test_onlyAgentMayRelayAndSign() public {
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "only the agent"));
        plan.sellBySwap(m, 3000, 0, "");

        EngineBlox.MetaTransaction memory ownerSigned = _xfer(ownerPk, address(plan), TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "not signed by the agent"));
        plan.sellBySwap(ownerSigned, 3000, 0, "");
    }

    function test_insiderCannotSkipThePlan() public {
        EngineBlox.MetaTransaction memory m = _xfer(agentPk, owner, 1_000_000e18);
        address[2] memory who = [owner, agent];
        for (uint256 i; i < 2; ++i) {
            vm.prank(who[i]);
            vm.expectRevert(abi.encodeWithSelector(SharedValidation.NoPermission.selector, who[i])); // only the plan broadcasts
            account.requestAndApproveExecution(m);
        }
        assertEq(IERC20(DEGEN).balanceOf(owner), 0);
    }

    function test_planChangeWaitsForCoolingOff() public {
        PublicPlan next = _deployPlan(2e9);
        vm.prank(owner);
        uint256 id = account.updateBroadcasterRequest(address(next), address(plan));
        uint256 releaseAt = block.timestamp + COOLING_OFF;

        // the fast path (owner-signed approval) needs the current broadcaster, and the plan relays only tranches
        EngineBlox.MetaTransaction memory fast = _signedBroadcasterApproval(account, ownerPk, id);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "only tranche transfers"));
        plan.sellBySwap(fast, 3000, 0, "");
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.NoPermission.selector, owner));
        account.updateBroadcasterApprovalWithMetaTx(fast);

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.BeforeReleaseTime.selector, releaseAt, block.timestamp));
        account.updateBroadcasterDelayedApproval(id);

        vm.warp(block.timestamp + COOLING_OFF + 1);
        vm.prank(owner);
        account.updateBroadcasterDelayedApproval(id);
        assertEq(account.getBroadcasters()[0], address(next));
    }

    // ---------- the agent's floor: it may only raise it ----------

    function test_floorBelowLimitRefused() public {
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "floor below limit"));
        plan.sellByAuction(m, BLOCKS, 1e9 - 1, "a buyer talked me down");
    }

    function test_hugeFloorRefused() public {
        // without the cap, floorWad << 96 would wrap to a tiny floor and sell far below the limit
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "floor too high"));
        plan.sellByAuction(m, BLOCKS, (uint256(1) << 160) + 1, "");
    }

    function test_agentRaisedFloorRejectsLowBid() public {
        uint256 floorWad = 1.25e9; // 1.25x the limit
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        address auction = plan.sellByAuction(m, BLOCKS, floorWad, "buyers revealed more than the limit");
        (uint256 floor, uint256 tick) = _grid(floorWad);
        vm.roll(block.number + 1);

        address low = makeAddr("low");
        vm.deal(low, 1 ether);
        vm.prank(low);
        vm.expectRevert(ICCABid.BidMustBeAboveClearingPrice.selector);
        ICCABid(auction).submitBid{ value: 0.0001 ether }(floor - tick, 0.0001 ether, low, "");

        address a = makeAddr("fund");
        address b = makeAddr("other");
        vm.deal(a, 1 ether);
        vm.deal(b, 1 ether);
        vm.prank(a);
        uint256 bidA = ICCABid(auction).submitBid{ value: 0.0001 ether }(floor + tick * 50, 0.0001 ether, a, "");
        vm.prank(b);
        uint256 bidB = ICCABid(auction).submitBid{ value: 0.0001 ether }(floor + tick * 10, 0.0001 ether, b, "");

        vm.roll(block.number + BLOCKS + 1);
        ICCABid(auction).checkpoint();
        uint256 ethBefore = address(account).balance;
        uint256 tokBefore = IERC20(DEGEN).balanceOf(address(account));
        plan.settle(auction);
        uint256 raised = address(account).balance - ethBefore;
        uint256 back = IERC20(DEGEN).balanceOf(address(account)) - tokBefore;
        assertApproxEqAbs(raised, 0.0002 ether, 10, "under-subscribed: every bid wei reaches the account");
        assertGt(back, 0, "unsold tokens return to the account");

        ICCABid(auction).exitBid(bidA);
        ICCABid(auction).claimTokens(bidA);
        ICCABid(auction).exitBid(bidB);
        ICCABid(auction).claimTokens(bidB);
        uint256 got = IERC20(DEGEN).balanceOf(a) + IERC20(DEGEN).balanceOf(b);
        // clearing at the raised floor: the same ETH buys fewer tokens than at the limit
        assertLe(got, (0.0002 ether * 1e18) / floorWad + 1e18, "bought at or above the raised floor");
        assertApproxEqAbs(got + back, TRANCHE, 10, "every token is sold or back in the account (CCA rounding dust aside)");
        emit log_named_uint("tokens sold", got);
        emit log_named_uint("tokens returned", back);
    }

    function test_bidAtExactFloor() public {
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        address auction = plan.sellByAuction(m, BLOCKS, 1.25e9, "");
        (uint256 floor, uint256 tick) = _grid(1.25e9);
        vm.roll(block.number + 1);
        address a = makeAddr("exact");
        vm.deal(a, 1 ether);

        // the CCA refuses a bid at exactly the floor; one tick above is the lowest bid it takes
        vm.prank(a);
        vm.expectRevert(ICCABid.BidMustBeAboveClearingPrice.selector);
        ICCABid(auction).submitBid{ value: 0.0001 ether }(floor, 0.0001 ether, a, "");
        vm.prank(a);
        ICCABid(auction).submitBid{ value: 0.0001 ether }(floor + tick, 0.0001 ether, a, "");
        assertEq(auction.balance, 0.0001 ether, "the one-tick-up bid is in the auction");
    }

    // ---------- the swap: the agent picks a fee tier and a minimum, never the calldata ----------

    /// The attack that worked against the old sellBySwap(router, routerData): a SwapRouter02 multicall that sells part
    /// of the tranche to the account and sweeps the rest to the agent. The plan no longer takes calldata, so it reverts.
    function test_oldSwapSkimAttackReverts() public {
        uint256 skim = TRANCHE * 13 / 100;
        bytes[] memory calls = new bytes[](3);
        calls[0] = _v3Swap(TRANCHE - skim);
        calls[1] = abi.encodeCall(IRouterAttack.pull, (DEGEN, skim));
        calls[2] = abi.encodeCall(IRouterAttack.sweepToken, (DEGEN, skim, agent));
        _replayOldSwap(abi.encodeCall(IRouterAttack.multicall, (calls)));
    }

    /// The other one: pull the whole tranche and sweep it to an insider, with ETH sent to the plan first so the old
    /// balance check counted it as proceeds.
    function test_oldSwapSweepAttackReverts() public {
        address insider = makeAddr("insider");
        vm.deal(address(plan), 0.00025 ether);
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(IRouterAttack.pull, (DEGEN, TRANCHE));
        calls[1] = abi.encodeCall(IRouterAttack.sweepToken, (DEGEN, TRANCHE, insider));
        _replayOldSwap(abi.encodeCall(IRouterAttack.multicall, (calls)));
        assertEq(IERC20(DEGEN).balanceOf(insider), 0, "insider got nothing");
    }

    function test_feeTierAllowlist() public {
        uint24[3] memory bad = [uint24(0), 100, 2500];
        for (uint256 i; i < bad.length; ++i) {
            EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
            vm.prank(agent);
            vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "fee tier not allowed"));
            plan.sellBySwap(m, bad[i], 0, "");
        }
    }

    /// ETH sitting in the plan is not proceeds: an unreachable limit still refuses the sale, and an honest sale counts
    /// only the WETH the swap paid the account.
    function test_ethInThePlanIsNotProceeds() public {
        PublicPlan greedy = _adopt(_deployPlan(1e18));
        vm.deal(address(greedy), 1000 ether);
        EngineBlox.MetaTransaction memory m = _xfer(agentPk, address(greedy), TRANCHE);
        vm.prank(agent);
        vm.expectRevert(bytes("Too little received"));
        greedy.sellBySwap(m, 3000, 0, "");

        PublicPlan honest = _adopt(_deployPlan(1e9));
        vm.deal(address(honest), 1 ether);
        uint256 wethBefore = IERC20(WETH).balanceOf(address(account));
        m = _xfer(agentPk, address(honest), TRANCHE);
        vm.prank(agent);
        uint256 proceeds = honest.sellBySwap(m, 3000, 0, "");
        assertEq(proceeds, IERC20(WETH).balanceOf(address(account)) - wethBefore, "proceeds are the swap's WETH only");
        assertEq(address(honest).balance, 1 ether, "the plan's ETH was not touched");
    }

    function test_agentMinOutIsHonoured() public {
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        vm.expectRevert(bytes("Too little received"));
        plan.sellBySwap(m, 3000, 1000 ether, ""); // the agent's own minimum, far above the market
    }

    function test_auctionTooShort() public {
        uint40[2] memory short = [uint40(1), BLOCKS - 1];
        for (uint256 i; i < short.length; ++i) {
            EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
            vm.prank(agent);
            vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "auction too short"));
            plan.sellByAuction(m, short[i], 1e9, "");
        }
        EngineBlox.MetaTransaction memory odd = _tranche(TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "blocks must divide 1e7"));
        plan.sellByAuction(odd, 512, 1e9, "");
    }

    function test_anyoneCanPost() public {
        vm.expectEmit(true, true, false, true, address(plan));
        emit PublicPlan.Posted(address(this), 0, 1e18, 2e9, "0.5 ETH at up to 2x the limit, 2000+ blocks");
        plan.post(0, 1e18, 2e9, "0.5 ETH at up to 2x the limit, 2000+ blocks");
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "post length"));
        plan.post(0, 0, 0, "");
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "post length"));
        plan.post(0, 0, 0, string(new bytes(1001)));
    }

    // ---------- helpers ----------

    /// The CCA price grid the plan builds for a floor: (floor in Q96, tick spacing).
    function _grid(uint256 floorWad) internal pure returns (uint256 floor, uint256 tick) {
        tick = (((floorWad << 96) / 1e18) + 99) / 100;
        floor = tick * 100;
    }


    function _deployPlan(uint256 minPriceWad) internal returns (PublicPlan) {
        return new PublicPlan(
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
                trancheMax: uint128(TRANCHE),
                minPriceWad: minPriceWad
            })
        );
    }

    /// Replaces the current plan with `next` after the cooling-off, as an owner would.
    function _adopt(PublicPlan next) internal returns (PublicPlan) {
        address current = account.getBroadcasters()[0];
        vm.prank(owner);
        uint256 id = account.updateBroadcasterRequest(address(next), current);
        vm.warp(block.timestamp + COOLING_OFF + 1);
        vm.prank(owner);
        account.updateBroadcasterDelayedApproval(id);
        return next;
    }

    /// Sends the old sellBySwap(metaTx, router, routerData, reason) call with attack calldata and checks nothing moved.
    function _replayOldSwap(bytes memory routerData) internal {
        uint256 accountBefore = IERC20(DEGEN).balanceOf(address(account));
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        vm.expectRevert(bytes("")); // no such function on the plan
        IOldPlan(address(plan)).sellBySwap(m, SWAP_ROUTER, routerData, "best execution");
        assertEq(IERC20(DEGEN).balanceOf(address(account)), accountBefore, "the tranche never left the account");
        assertEq(IERC20(DEGEN).balanceOf(agent), 0, "agent got nothing");
        assertEq(plan.sold(), 0, "no tranche used up");
    }

    function _tranche(uint256 amount) internal view returns (EngineBlox.MetaTransaction memory) {
        return _signedTransfer(account, agentPk, DEGEN, address(plan), amount);
    }

    function _xfer(uint256 pk, address to, uint256 amount) internal view returns (EngineBlox.MetaTransaction memory) {
        return _signedTransfer(account, pk, DEGEN, to, amount);
    }

    function _as(uint256 pk) internal override {
        vm.prank(vm.addr(pk));
    }

    /// SwapRouter02.exactInputSingle: DEGEN -> WETH in the 0.3% pool, WETH straight to the account (attack replays only).
    function _v3Swap(uint256 amount) internal view returns (bytes memory) {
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
