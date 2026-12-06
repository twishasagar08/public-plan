// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Test, Vm } from "forge-std/Test.sol";
import { PublicPlan } from "../src/PublicPlan.sol";
import { BasicAccount } from "@bloxchain/contracts/account/BasicAccount.sol";
import { BasicFactory } from "@bloxchain/contracts/factory/BasicFactory.sol";
import { EngineBlox } from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import { IERC20 } from "../src/interfaces/IUniswap.sol";
import { PlanSetup } from "../script/PlanSetup.sol";
import { SharedValidation } from "@bloxchain/contracts/core/lib/utils/SharedValidation.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";
import { TestToken } from "../script/testnet/TestToken.sol";
import { IPositionManager, IWETH } from "../script/testnet/Pool.s.sol";
import { ICCA } from "../src/interfaces/IUniswap.sol";
import { IRuntimeRBAC } from "@bloxchain/contracts/core/access/interface/IRuntimeRBAC.sol";
import { RuntimeRBACDefinitions } from "@bloxchain/contracts/core/access/lib/definitions/RuntimeRBACDefinitions.sol";
import { SecureOwnableDefinitions } from "@bloxchain/contracts/core/security/lib/definitions/SecureOwnableDefinitions.sol";

interface ICCABid {
    error BidMustBeAboveClearingPrice();
    error AuctionIsNotOver();
    error NotAuthorized(address expected, address actual);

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
    uint40 constant BLOCKS = 5000; // the plan's shortest auction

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
        (uint256 floor, uint256 tick) = _grid(1e9);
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
        plan.sellByAuction(odd, 6000, 1e9, "");
        assertEq(plan.sold(), 0, "no tranche used up");
    }

    /// The longest auction is MAX_AUCTION_BLOCKS (about 2.8 hours at 0.2 s): the agent cannot lock a tranche away.
    /// Every refused length divides 1e7, so "too long" is the only reason; the maximum itself is accepted.
    function test_auctionTooLong() public {
        uint40[3] memory long = [uint40(62_500), 100_000, 10_000_000];
        for (uint256 i; i < long.length; ++i) {
            EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
            vm.prank(agent);
            vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "auction too long"));
            plan.sellByAuction(m, long[i], 1e9, "");
        }
        assertEq(plan.sold(), 0, "no tranche used up");
        EngineBlox.MetaTransaction memory max = _tranche(TRANCHE);
        uint40 maxBlocks = plan.MAX_AUCTION_BLOCKS();
        assertEq(maxBlocks, 50_000);
        vm.prank(agent);
        address auction = plan.sellByAuction(max, maxBlocks, 1e9, "");
        assertEq(IERC20(DEGEN).balanceOf(auction), TRANCHE);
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
        uint256 raw = ((floorWad << 96) + 1e18 - 1) / 1e18;
        tick = (raw + raw / 1e6 + 99) / 100;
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

    // ---------- more guarantees (review item 11) ----------

    address constant POSITION_MANAGER = 0x03a520b32C04BF3bEEf7BEb72E919cf822Ed34f1; // Uniswap v3 NonfungiblePositionManager
    address constant DEGEN_POOL_3000 = 0xc9034c3E7F58003E6ae0C8438e7c8f4598d5ACAA; // DEGEN/WETH 0.3%
    address constant DEGEN_POOL_10000 = 0x0cA6485b7e9cF814A3Fd09d81672B07323535b64; // DEGEN/WETH 1%

    /// After the last tranche nothing more can leave, by swap or by auction, even once the interval has passed.
    function test_planFinished() public {
        for (uint256 i; i < 4; ++i) {
            EngineBlox.MetaTransaction memory m = _tranche(10_000e18);
            vm.prank(agent);
            plan.sellBySwap(m, 3000, 0, "");
            vm.warp(plan.nextAt()); // due again, so the next refusal cannot be "too early"
        }
        assertEq(plan.sold(), 4);
        assertEq(plan.remaining(), 0, "four small sales still use up four whole tranches");
        uint256 left = IERC20(DEGEN).balanceOf(address(account));

        EngineBlox.MetaTransaction memory fifth = _tranche(10_000e18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "plan finished"));
        plan.sellBySwap(fifth, 3000, 0, "");
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "plan finished"));
        plan.sellByAuction(fifth, BLOCKS, 1e9, "");
        assertEq(IERC20(DEGEN).balanceOf(address(account)), left, "nothing left the account");
        assertEq(left, 1_000_000e18 - 4 * 10_000e18);
    }

    /// A tranche transfer may not carry a Bloxchain payment (ETH or tokens paid out alongside it). The plan reads the
    /// payment fields before it relays anything, so these are refused whatever the signature says.
    function test_attachedPaymentsRefused() public {
        for (uint256 i; i < 3; ++i) {
            EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
            if (i == 0) {
                m.txRecord.payment.recipient = agent; // a payee alone
            } else if (i == 1) {
                m.txRecord.payment.nativeTokenAmount = 0.01 ether; // ETH with no payee
            } else {
                m.txRecord.payment.erc20TokenAddress = WETH; // WETH proceeds with no payee
                m.txRecord.payment.erc20TokenAmount = 1;
            }
            vm.prank(agent);
            vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "no attached payments"));
            plan.sellBySwap(m, 3000, 0, "");
            vm.prank(agent);
            vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "no attached payments"));
            plan.sellByAuction(m, BLOCKS, 1e9, "");
        }
        assertEq(plan.sold(), 0, "no tranche used up");
        assertEq(IERC20(DEGEN).balanceOf(address(account)), 1_000_000e18);
    }

    /// A pool that runs out of liquidity fills part of a tranche. The plan returns the rest to the account, reports
    /// only the part that sold, and still holds that part to the limit price. Built on a fresh token whose only market
    /// is one narrow WETH-only position, so the shortfall is certain rather than a property of a live pool.
    function test_partialFillReturnsTheRest() public {
        TestToken tok = new TestToken(10_000_000e18);
        while (address(tok) < WETH) tok = new TestToken(10_000_000e18); // keep WETH as token0
        IPositionManager pm = IPositionManager(POSITION_MANAGER);
        // v3 price is token1 per token0, here test tokens per WETH. Open at 400k; put 0.01 WETH in ticks
        // 138000-138600 (about 985k-1.04M tokens per WETH). Selling walks the price up into that band, drains it, and
        // then finds no liquidity at all, so the swap stops at the router's price limit with input left over.
        address pool = pm.createAndInitializePoolIfNecessary(
            WETH, address(tok), 3000, uint160(Math.sqrt(Math.mulDiv(400_000, 1 << 192, 1)))
        );
        vm.deal(address(this), 0.01 ether);
        IWETH(WETH).deposit{ value: 0.01 ether }();
        IWETH(WETH).approve(address(pm), 0.01 ether);
        pm.mint(
            IPositionManager.MintParams(
                WETH, address(tok), 3000, 138_000, 138_600, 0.01 ether, 0, 0, 0, address(this), block.timestamp
            )
        );

        vm.prank(owner);
        BasicAccount acct = BasicAccount(payable(BLOX_FACTORY.cloneBlox(owner, setup, recovery, COOLING_OFF)));
        tok.transfer(address(acct), 1_000_000e18);
        _configureAccount(acct, ownerPk, setupPk, agent, address(tok));
        PublicPlan thin = new PublicPlan(
            PublicPlan.Config({
                account: address(acct),
                token: address(tok),
                agent: agent,
                weth: WETH,
                swapRouter: SWAP_ROUTER,
                ccaFactory: CCA_FACTORY,
                start: uint64(block.timestamp),
                interval: 1 days,
                tranches: 4,
                trancheMax: uint128(TRANCHE),
                minPriceWad: 1e9
            })
        );
        _approveAdoption(acct, ownerPk, setupPk, _requestAdoption(acct, ownerPk, setupPk, address(thin)));

        EngineBlox.MetaTransaction memory m = _signedTransfer(acct, agentPk, address(tok), address(thin), TRANCHE);
        vm.recordLogs();
        vm.prank(agent);
        uint256 proceeds = thin.sellBySwap(m, 3000, 0, "thin pool");

        uint256 filled = tok.balanceOf(pool);
        assertGt(filled, 0, "part sold");
        assertLt(filled, TRANCHE, "only part of the tranche found a buyer");
        assertEq(tok.balanceOf(address(acct)), 1_000_000e18 - filled, "the unsold part is back in the account");
        assertEq(tok.balanceOf(address(thin)), 0, "plan keeps nothing");
        assertEq(IAllowance(address(tok)).allowance(address(thin), SWAP_ROUTER), 0, "no allowance left with the router");
        assertEq(IERC20(WETH).balanceOf(address(acct)), proceeds, "proceeds went to the account");
        assertGe(proceeds * 1e18, filled * thin.minPriceWad(), "the part that sold met the limit price");
        assertEq(thin.sold(), 1);
        assertEq(thin.remaining(), 3 * TRANCHE + (TRANCHE - filled), "the unsold part can be sold later");

        (uint256 reported, uint256 reportedProceeds) = _swapEvent(address(thin));
        assertEq(reported, filled, "TrancheSwapped reports what sold, not the tranche");
        assertEq(reportedProceeds, proceeds);
        emit log_named_uint("tokens sold of the tranche", filled);
        emit log_named_uint("tokens returned", TRANCHE - filled);
        emit log_named_uint("WETH proceeds (wei)", proceeds);
    }

    /// An auction settles once, after its end. An early settle reverts and can be retried; a second settle, or a
    /// settle of an address the plan never created, is refused.
    function test_settleTwiceRefused() public {
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        address auction = plan.sellByAuction(m, BLOCKS, 1e9, "");
        (uint256 floor, uint256 tick) = _grid(1e9);
        vm.roll(block.number + 1);
        address bidder = makeAddr("bidder");
        vm.deal(bidder, 1 ether);
        vm.prank(bidder);
        ICCABid(auction).submitBid{ value: 0.0001 ether }(floor + tick * 10, 0.0001 ether, bidder, "");

        vm.expectRevert(ICCABid.AuctionIsNotOver.selector); // the CCA's own check, before the end block
        plan.settle(auction);
        assertTrue(plan.isAuction(auction), "a settle that fails before the end can be retried");

        vm.roll(block.number + BLOCKS + 1);
        ICCABid(auction).checkpoint();
        plan.settle(auction);
        uint256 eth = address(account).balance;
        uint256 tok = IERC20(DEGEN).balanceOf(address(account));

        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "unknown auction"));
        plan.settle(auction);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "unknown auction"));
        plan.settle(makeAddr("not an auction"));
        assertEq(address(account).balance, eth, "no ETH moved");
        assertEq(IERC20(DEGEN).balanceOf(address(account)), tok, "no tokens moved");
        assertEq(plan.isAuction(auction), false);
    }

    /// The recovery key cannot move the token directly, through its own meta-transaction, or through the plan. What
    /// it can do, start an ownership transfer, waits out the timelock, and even as owner it still cannot move the token.
    function test_recoveryKeyCannotTransfer() public {
        (address rec, uint256 recPk) = makeAddrAndKey("recovery");
        assertEq(rec, recovery);
        bytes memory drain = abi.encode(rec, 1_000_000e18);

        vm.prank(rec);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.NoPermission.selector, rec));
        account.executeWithTimeLock(DEGEN, 0, EngineBlox.ERC20_TRANSFER_SELECTOR, drain, 0, ERC20_TRANSFER_OP);

        EngineBlox.MetaTransaction memory own = _xfer(recPk, rec, 1_000_000e18);
        vm.prank(rec);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.NoPermission.selector, rec)); // only the plan broadcasts
        account.requestAndApproveExecution(own);

        EngineBlox.MetaTransaction memory viaPlan = _xfer(recPk, address(plan), TRANCHE);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "not signed by the agent"));
        plan.sellBySwap(viaPlan, 3000, 0, "");

        vm.prank(rec);
        uint256 id = account.transferOwnershipRequest();
        uint256 releaseAt = block.timestamp + COOLING_OFF;
        vm.prank(rec);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.BeforeReleaseTime.selector, releaseAt, block.timestamp));
        account.transferOwnershipDelayedApproval(id);

        vm.warp(releaseAt + 1);
        vm.prank(rec);
        account.transferOwnershipDelayedApproval(id);
        assertEq(account.owner(), rec, "recovery now owns the account");
        vm.prank(rec);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.NoPermission.selector, rec));
        account.executeWithTimeLock(DEGEN, 0, EngineBlox.ERC20_TRANSFER_SELECTOR, drain, 0, ERC20_TRANSFER_OP);

        assertEq(IERC20(DEGEN).balanceOf(rec), 0, "recovery got nothing");
        assertEq(IERC20(DEGEN).balanceOf(address(account)), 1_000_000e18);
        assertEq(account.getBroadcasters()[0], address(plan), "the plan is still the only broadcaster");
    }

    /// Dust: an empty tranche is refused; one wei cannot sell for nothing, because the limit rounds up to one wei of
    /// WETH; and the smallest sellable tranche still meets the limit but uses up a whole slot of the plan.
    function test_dustTranche() public {
        EngineBlox.MetaTransaction memory m = _tranche(0);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "tranche too big")); // shared amount check
        plan.sellBySwap(m, 3000, 0, "");

        m = _tranche(1);
        vm.prank(agent);
        vm.expectRevert(bytes("Too little received")); // the pool pays 0 wei; the plan asks for at least 1
        plan.sellBySwap(m, 3000, 0, "");
        assertEq(plan.sold(), 0, "a refused dust sale uses nothing up");

        uint256 dust = 1e12; // 0.000001 DEGEN
        m = _tranche(dust);
        vm.prank(agent);
        uint256 proceeds = plan.sellBySwap(m, 3000, 0, "");
        assertGe(proceeds * 1e18, dust * plan.minPriceWad(), "dust still meets the limit price");
        assertGt(proceeds, 0);
        assertEq(plan.sold(), 1, "the dust sale counted as a whole tranche");
        assertEq(plan.remaining(), 3 * TRANCHE, "and used up a whole tranche of the plan's total");
        assertEq(plan.nextAt(), block.timestamp + 1 days, "and pushed the next sale a full interval out");
        emit log_named_uint("WETH for 1e12 DEGEN (wei)", proceeds);
    }

    /// The CCA's own rounding, replayed with tranche 2's numbers from the first Base Sepolia plan (limit 84660593387 wei
    /// per 1e18 units, 50,000-token tranche, floor at the limit, one 0.003 ETH bid; here the bid's max price is one tick
    /// up, and the auction runs this plan's shortest length, as that plan's 1000 blocks is now refused). The CCA sweeps
    /// one wei less than the bid, 2999999999999999 wei, as it did on Base Sepolia (tx
    /// 0x30101498cd0637fb813965267f90210283ee0d8c1f7d63dde0e1bf53a923dfa6). That plan put the floor at the limit, so
    /// the tokens sold were worth a fraction of a wei more than the sweep. This plan sets the floor one part per million
    /// above, so the bidder gets slightly fewer tokens and the sweep covers them at the limit, to the wei.
    function test_ccaRoundingAtTheLimit() public {
        uint256 limit = 84_660_593_387;
        PublicPlan p = _adopt(_deployPlan(limit));
        EngineBlox.MetaTransaction memory m = _xfer(agentPk, address(p), 50_000e18);
        vm.prank(agent);
        address auction = p.sellByAuction(m, BLOCKS, limit, "");
        (uint256 floor, uint256 tick) = _grid(limit);
        assertGe(floor * 1e18, (limit << 96) + (limit << 96) / 1e6, "the floor sits a part per million above the limit");

        vm.roll(block.number + 1);
        address bidder = makeAddr("bidder");
        vm.deal(bidder, 0.003 ether);
        vm.prank(bidder);
        uint256 id = ICCABid(auction).submitBid{ value: 0.003 ether }(floor + tick, 0.003 ether, bidder, "");
        vm.roll(block.number + BLOCKS + 1);
        ICCABid(auction).checkpoint();
        uint256 ethBefore = address(account).balance;
        p.settle(auction);
        uint256 raised = address(account).balance - ethBefore;
        ICCABid(auction).exitBid(id);
        ICCABid(auction).claimTokens(id);
        uint256 got = IERC20(DEGEN).balanceOf(bidder);

        uint256 owed = (got * limit + 1e18 - 1) / 1e18; // limit value of what sold, rounded up
        emit log_named_uint("swept (wei)", raised);
        emit log_named_uint("tokens sold", got);
        emit log_named_uint("limit value of tokens sold (wei, rounded up)", owed);
        assertEq(raised, 0.003 ether - 1, "the CCA still sweeps one wei under the bid");
        assertLe(owed, raised, "the sweep covers the tokens sold at the limit, rounded up");
        assertGe(raised * 1e18, got * limit, "proceeds >= tokens sold * limit, to the wei");
    }

    // ---------- the second Base Sepolia plan: rounding, part-sold tranches, more governance guarantees ----------

    /// The smallest auctions the floor margin is meant to cover: two bids of 2e6 wei each (0.000000000002 ETH) at a
    /// floor on the limit. Proceeds still cover the tokens sold at the limit, to the wei.
    function test_smallBidsStillMeetTheLimit() public {
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        address auction = plan.sellByAuction(m, BLOCKS, 1e9, "");
        (uint256 floor, uint256 tick) = _grid(1e9);
        vm.roll(vm.getBlockNumber() + 1);
        address[2] memory who = [makeAddr("small one"), makeAddr("small two")];
        uint256[2] memory ids;
        for (uint256 j; j < 2; ++j) {
            vm.deal(who[j], 2e6);
            vm.prank(who[j]);
            ids[j] = ICCABid(auction).submitBid{ value: 2e6 }(floor + tick * (1 + j), 2e6, who[j], "");
        }
        vm.roll(vm.getBlockNumber() + BLOCKS + 1);
        ICCABid(auction).checkpoint();
        uint256 ethBefore = address(account).balance;
        plan.settle(auction);
        uint256 raised = address(account).balance - ethBefore;
        uint256 got;
        for (uint256 j; j < 2; ++j) {
            ICCABid(auction).exitBid(ids[j]);
            ICCABid(auction).claimTokens(ids[j]);
            got += IERC20(DEGEN).balanceOf(who[j]);
        }
        emit log_named_uint("swept (wei)", raised);
        emit log_named_uint("tokens sold", got);
        assertGt(got, 0);
        assertGe(raised * 1e18, got * plan.minPriceWad(), "proceeds >= tokens sold * limit, to the wei");
    }

    /// The floor is converted to CCA units rounding up (then raised a part per million), so the auction's floor is never
    /// under the agent's floor, and so never under the limit. Picks a floor where the old conversion (rounding down)
    /// landed exactly on the 100-tick grid and so put the floor a fraction of a unit under the limit.
    function test_floorRoundsUp() public {
        uint256 w = 1e9;
        while ((w << 96) % 1e18 == 0 || ((w << 96) / 1e18) % 100 != 0) ++w;
        assertLt((w << 96) / 1e18 * 1e18, w << 96, "rounding down would have put this floor under the limit");
        PublicPlan p = _adopt(_deployPlan(w));
        EngineBlox.MetaTransaction memory m = _xfer(agentPk, address(p), TRANCHE);
        vm.recordLogs();
        vm.prank(agent);
        p.sellByAuction(m, BLOCKS, w, "floor at the limit");
        uint256 floorQ96 = _auctionFloor(address(p));
        assertGe(floorQ96 * 1e18, w << 96, "the auction floor is at or above the limit");
        (uint256 floor,) = _grid(w);
        assertEq(floorQ96, floor);
    }

    /// An auction that sells only part of its tranche gives the unsold tokens back to the plan's total, so they can be
    /// sold in a later sale. The caps stay: at most trancheMax per sale, one sale per interval, and never more than
    /// tranches * trancheMax in all; the extra sale this allows is the only new thing.
    function test_partSoldAuctionFreesItsTokens() public {
        PublicPlan p = _adopt(_deployPlan(1e9));
        assertEq(p.remaining(), 4 * TRANCHE);
        uint256 sold;
        for (uint256 i; i < 4; ++i) {
            sold += _partSoldAuction(p, i);
            vm.warp(p.nextAt());
        }
        assertEq(p.sold(), 4);
        assertGt(p.remaining(), 0, "four part-sold auctions did not finish the plan");

        // a fifth sale is allowed, still capped per sale and per interval
        EngineBlox.MetaTransaction memory big = _xfer(agentPk, address(p), TRANCHE + 1);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "tranche too big"));
        p.sellBySwap(big, 3000, 0, "");
        uint256 last = p.remaining() < TRANCHE ? p.remaining() : TRANCHE;
        EngineBlox.MetaTransaction memory fifth = _xfer(agentPk, address(p), last);
        vm.prank(agent);
        p.sellBySwap(fifth, 3000, 0, "");
        sold += last;
        assertEq(p.sold(), 5);
        EngineBlox.MetaTransaction memory sixth = _xfer(agentPk, address(p), 1e18);
        bytes memory why = abi.encodeWithSelector(PublicPlan.OffPlan.selector, p.remaining() == 0 ? "plan finished" : "too early");
        vm.prank(agent);
        vm.expectRevert(why);
        p.sellBySwap(sixth, 3000, 0, "");
        assertLe(sold + p.remaining(), 4 * TRANCHE, "sold + still sellable never exceeds tranches * trancheMax");
    }

    /// One auction of a whole tranche at the limit with a single small bid; settles it and checks the unsold tokens
    /// went back into the plan's total. Returns the tokens the bidder got.
    function _partSoldAuction(PublicPlan p, uint256 i) internal returns (uint256 got) {
        EngineBlox.MetaTransaction memory m = _xfer(agentPk, address(p), TRANCHE);
        vm.prank(agent);
        address auction = p.sellByAuction(m, BLOCKS, 1e9, "");
        assertEq(p.auctioned(auction), TRANCHE);
        (uint256 floor, uint256 tick) = _grid(1e9);
        vm.roll(vm.getBlockNumber() + 1); // vm.getBlockNumber: under via-ir block.number can read stale after a roll
        address bidder = makeAddr(string.concat("bidder", vm.toString(i)));
        vm.deal(bidder, 0.0001 ether);
        vm.prank(bidder);
        uint256 id = ICCABid(auction).submitBid{ value: 0.0001 ether }(floor + tick, 0.0001 ether, bidder, "");
        vm.roll(vm.getBlockNumber() + BLOCKS + 1);
        ICCABid(auction).checkpoint();
        uint256 before = p.remaining();
        uint256 back = IERC20(DEGEN).balanceOf(address(account));
        p.settle(auction);
        back = IERC20(DEGEN).balanceOf(address(account)) - back;
        assertGt(back, 0, "under-subscribed: tokens came back");
        assertEq(p.remaining() - before, back, "and went back into the plan's total");
        assertEq(p.auctioned(auction), 0);
        ICCABid(auction).exitBid(id);
        ICCABid(auction).claimTokens(id);
        got = IERC20(DEGEN).balanceOf(bidder);
    }

    /// Selling more than the plan has left is refused, even when it is under the tranche size.
    function test_overThePlanTotalRefused() public {
        PublicPlan p = new PublicPlan(
            PublicPlan.Config({
                account: address(account),
                token: DEGEN,
                agent: agent,
                weth: WETH,
                swapRouter: SWAP_ROUTER,
                ccaFactory: CCA_FACTORY,
                start: uint64(block.timestamp),
                interval: 1 days,
                tranches: 1,
                trancheMax: uint128(TRANCHE),
                minPriceWad: 1e9
            })
        );
        _adopt(p);
        uint256 got = _partSoldAuction(p, 0); // one tranche: sells a little, the rest comes back
        uint256 left = p.remaining();
        assertApproxEqAbs(left + got, TRANCHE, 10, "what is left is what did not sell (CCA rounding dust aside)");
        vm.warp(p.nextAt());

        EngineBlox.MetaTransaction memory m = _xfer(agentPk, address(p), left + 1);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "over the plan total"));
        p.sellBySwap(m, 3000, 0, "");
        m = _xfer(agentPk, address(p), left);
        vm.prank(agent);
        p.sellBySwap(m, 3000, 0, "");
        assertEq(p.remaining(), 0);
        assertEq(p.sold(), 2, "two sales, one tranche of tokens");

        vm.warp(p.nextAt());
        m = _xfer(agentPk, address(p), 1);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "plan finished"));
        p.sellBySwap(m, 3000, 0, "");
    }

    /// An over-subscribed auction: three bidders bring 3x the tranche's value at the floor, each at a max price far
    /// above it, so the clearing price rises and the whole tranche sells. The account gets at least tranche x floor
    /// (here about 3x that) and the plan keeps nothing. "Nothing unsold" is to the CCA's rounding: on this fork it
    /// sweeps back 913 wei of the 250,000e18-wei tranche (under a billionth of a token), and settle credits exactly
    /// that to the plan's total, nothing more.
    function test_oversubscribedAuctionSellsOut() public {
        uint256 floorWad = 1.1e9; // 1.1x the limit
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        address auction = plan.sellByAuction(m, BLOCKS, floorWad, "demand above the tranche");
        (uint256 floor, uint256 tick) = _grid(floorWad);
        vm.roll(vm.getBlockNumber() + 1);

        uint256 atFloor = TRANCHE * floorWad / 1e18; // the tranche's value at the floor, in wei
        address[3] memory who = [makeAddr("over one"), makeAddr("over two"), makeAddr("over three")];
        uint256[3] memory ids;
        uint256 demand;
        for (uint256 j; j < 3; ++j) {
            uint256 value = atFloor * (8 + j) / 9; // 0.89x, 1x and 1.11x the value at the floor: 3x in all
            vm.deal(who[j], value);
            vm.prank(who[j]);
            ids[j] = ICCABid(auction).submitBid{ value: value }(floor + tick * (600 + 100 * j), uint128(value), who[j], "");
            demand += value;
        }
        assertGt(demand, 2 * atFloor, "demand is above 2x the tranche at the floor");

        vm.roll(vm.getBlockNumber() + BLOCKS + 1);
        ICCABid(auction).checkpoint();
        uint256 ethBefore = address(account).balance;
        uint256 tokBefore = IERC20(DEGEN).balanceOf(address(account));
        uint256 remainingBefore = plan.remaining();
        vm.recordLogs();
        plan.settle(auction);

        uint256 unsold;
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(plan) && logs[i].topics[0] == PublicPlan.AuctionSettled.selector) {
                (, unsold) = abi.decode(logs[i].data, (uint256, uint256));
            }
        }
        uint256 raised = address(account).balance - ethBefore;
        assertLe(unsold, 1e6, "sold out: AuctionSettled reports only CCA rounding dust unsold (at most 1e6 wei)");
        assertEq(IERC20(DEGEN).balanceOf(address(account)) - tokBefore, unsold, "only that dust came back to the account");
        assertEq(plan.remaining(), remainingBefore + unsold, "settle moved the plan's total by that dust only");
        assertGe(raised, TRANCHE * floorWad / 1e18, "account ETH >= tranche x floor");
        assertEq(IERC20(DEGEN).balanceOf(address(plan)), 0, "plan holds no tokens");
        assertEq(address(plan).balance, 0, "plan holds no ETH");

        uint256 got;
        for (uint256 j; j < 3; ++j) {
            ICCABid(auction).exitBid(ids[j]);
            ICCABid(auction).claimTokens(ids[j]);
            got += IERC20(DEGEN).balanceOf(who[j]);
        }
        assertApproxEqAbs(got + unsold, TRANCHE, 10, "the bidders got the whole tranche (CCA rounding dust aside)");
        assertGe(raised * 1e18, got * plan.minPriceWad(), "proceeds >= tokens sold x limit, to the wei");
        emit log_named_uint("auction ETH to account (wei)", raised);
        emit log_named_uint("tranche value at the floor (wei)", atFloor);
    }

    /// An auction nobody bids on still settles: every token goes back to the account and back into the plan's total.
    function test_noBidAuctionSettles() public {
        uint256 before = IERC20(DEGEN).balanceOf(address(account));
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        address auction = plan.sellByAuction(m, BLOCKS, 1e9, "nobody bids");
        assertEq(plan.remaining(), 3 * TRANCHE);
        vm.roll(block.number + BLOCKS + 1);
        uint256 ethBefore = address(account).balance;
        plan.settle(auction);
        assertEq(IERC20(DEGEN).balanceOf(address(account)), before, "every token is back in the account");
        assertEq(IERC20(DEGEN).balanceOf(auction), 0);
        assertEq(address(account).balance, ethBefore, "no ETH, none expected");
        assertEq(plan.remaining(), 4 * TRANCHE, "and can be sold again");
        assertEq(plan.sold(), 1);
    }

    /// Only the plan can sweep its auctions (the CCA pays the funds and tokens recipient, which is the plan), so a
    /// stranger cannot sweep first and leave settle with nothing to forward. The plan's settle still works after.
    function test_strangerCannotPreSweep() public {
        EngineBlox.MetaTransaction memory m = _tranche(TRANCHE);
        vm.prank(agent);
        address auction = plan.sellByAuction(m, BLOCKS, 1e9, "");
        (uint256 floor, uint256 tick) = _grid(1e9);
        vm.roll(block.number + 1);
        address bidder = makeAddr("bidder");
        vm.deal(bidder, 0.0001 ether);
        vm.prank(bidder);
        ICCABid(auction).submitBid{ value: 0.0001 ether }(floor + tick * 10, 0.0001 ether, bidder, "");
        vm.roll(block.number + BLOCKS + 1);
        ICCABid(auction).checkpoint();

        address stranger = makeAddr("stranger");
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(ICCABid.NotAuthorized.selector, address(plan), stranger));
        ICCA(auction).sweepCurrency();
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(ICCABid.NotAuthorized.selector, address(plan), stranger));
        ICCA(auction).sweepUnsoldTokens();

        uint256 ethBefore = address(account).balance;
        plan.settle(auction);
        assertApproxEqAbs(address(account).balance - ethBefore, 0.0001 ether, 1, "the bid reached the account");
        assertEq(address(plan).balance, 0, "plan keeps no ETH");
        assertEq(IERC20(DEGEN).balanceOf(address(plan)), 0, "plan keeps no tokens");
    }

    /// The owner cannot shorten the cooling-off or grant itself the agent role: those are owner-signed config changes,
    /// and only the broadcaster may submit them, which is the plan, and the plan relays tranche transfers only.
    function test_ownerCannotShortenTimelockOrGrantRoles() public {
        EngineBlox.MetaTransaction memory t = _ownerSigned(
            account,
            ownerPk,
            SecureOwnableDefinitions.UPDATE_TIMELOCK_META_SELECTOR,
            SecureOwnableDefinitions.TIMELOCK_UPDATE,
            SecureOwnableDefinitions.UPDATE_TIMELOCK_SELECTOR,
            abi.encode(uint256(60))
        );
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.NoPermission.selector, owner));
        account.updateTimeLockRequestAndApprove(t);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "only tranche transfers"));
        plan.sellBySwap(t, 3000, 0, "");

        IRuntimeRBAC.RoleConfigAction[] memory roles = new IRuntimeRBAC.RoleConfigAction[](1);
        roles[0] = IRuntimeRBAC.RoleConfigAction(IRuntimeRBAC.RoleConfigActionType.ADD_WALLET, abi.encode(AGENT_ROLE, owner));
        EngineBlox.MetaTransaction memory r = _ownerSigned(
            account,
            ownerPk,
            IRuntimeRBAC.roleConfigBatchRequestAndApprove.selector,
            RuntimeRBACDefinitions.ROLE_CONFIG_BATCH,
            RuntimeRBACDefinitions.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
            abi.encode(roles)
        );
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.NoPermission.selector, owner));
        account.roleConfigBatchRequestAndApprove(r);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "only tranche transfers"));
        plan.sellBySwap(r, 3000, 0, "");

        assertEq(account.getTimeLockPeriodSec(), COOLING_OFF, "cooling-off unchanged");
        assertEq(plan.sold(), 0);
    }

    /// floorPriceQ96 from the last TrancheAuctioned log of `from` in the recorded logs.
    function _auctionFloor(address from) internal view returns (uint256 floorQ96) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == from && logs[i].topics[0] == PublicPlan.TrancheAuctioned.selector) {
                (,, floorQ96,,) = abi.decode(logs[i].data, (uint256, address, uint256, uint64, string));
            }
        }
    }

    // ---------- invariant over a sequence ----------

    struct Books {
        uint256 initial;
        uint256 weth0;
        uint256 eth0;
        uint256 sold; // tokens a buyer got: pool intake for swaps, claimed tokens for auctions
        uint256 dust; // tokens left inside settled auctions after every bidder claimed (CCA rounding)
        uint256 auctions;
        uint256 bids;
        uint256 oversold; // auctions that sold out
        uint256 maxBack; // the most token wei a sold-out auction returned (CCA rounding)
    }

    /// Four tranches, two swaps (0.3% or 1% pool) and two auctions (floor at or above the limit, one or two bids;
    /// about one auction in four over-subscribed and sold out), sizes and order from `seed`, with refused off-plan moves
    /// after each. After every step: tokens in the account
    /// + tokens buyers got + CCA dust == the starting balance; the plan, agent and owner hold none; and proceeds >=
    /// tokens sold * limit price, to the wei (the CCA rounds its sweep down by under a wei; the plan's one part per
    /// million floor margin covers it, see test_ccaRoundingAtTheLimit). The per-auction check in _auctionStep is the
    /// binding one: swaps clear far above the limit on this fork.
    /// forge-config: default.fuzz.runs = 32
    function testFuzz_sequenceKeepsTheBooks(uint256 seed) public {
        Books memory b = Books({
            initial: IERC20(DEGEN).balanceOf(address(account)),
            weth0: IERC20(WETH).balanceOf(address(account)),
            eth0: address(account).balance,
            sold: 0,
            dust: 0,
            auctions: 0,
            bids: 0,
            oversold: 0,
            maxBack: 0
        });
        for (uint256 i; i < 4; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint256 amount = bound(r >> 16, 10_000e18, TRANCHE);
            if ((seed % 2 + i) % 2 == 0) { // two swaps and two auctions per run, order from the seed
                address pool = (r >> 1) & 1 == 0 ? DEGEN_POOL_3000 : DEGEN_POOL_10000;
                uint256 poolBefore = IERC20(DEGEN).balanceOf(pool);
                EngineBlox.MetaTransaction memory m = _tranche(amount);
                vm.prank(agent);
                plan.sellBySwap(m, pool == DEGEN_POOL_3000 ? 3000 : 10_000, 0, "");
                b.sold += IERC20(DEGEN).balanceOf(pool) - poolBefore;
            } else {
                _auctionStep(b, amount, r);
            }
            _checkBooks(b);

            // refused moves change nothing
            uint256 underLimit = plan.minPriceWad() - 1;
            EngineBlox.MetaTransaction memory early = _tranche(amount);
            bytes memory why = _refusal(amount);
            vm.prank(agent);
            vm.expectRevert(why);
            plan.sellBySwap(early, 3000, 0, "");
            vm.prank(agent);
            vm.expectRevert(abi.encodeWithSelector(PublicPlan.OffPlan.selector, "floor below limit"));
            plan.sellByAuction(early, BLOCKS, underLimit, "");
            _checkBooks(b);

            vm.warp(plan.nextAt());
        }
        assertEq(plan.sold(), 4);
        assertLe(b.sold, 4 * TRANCHE, "never more than tranches * trancheMax");
        emit log_named_uint("tokens sold", b.sold);
        emit log_named_uint("auctions", b.auctions);
        emit log_named_uint("sold-out auctions", b.oversold);
        emit log_named_uint("most token wei a sold-out auction returned", b.maxBack);
    }

    /// Why the plan refuses a sale of `amount` right after a sale: nothing left, more than is left, or not yet due.
    function _refusal(uint256 amount) internal view returns (bytes memory) {
        uint256 left = plan.remaining();
        string memory why = left == 0 ? "plan finished" : amount > left ? "over the plan total" : "too early";
        return abi.encodeWithSelector(PublicPlan.OffPlan.selector, why);
    }

    function _auctionStep(Books memory b, uint256 amount, uint256 r) internal {
        uint256 floorWad = plan.minPriceWad() * (100 + (r >> 8) % 50) / 100; // the agent may raise the floor
        EngineBlox.MetaTransaction memory m = _tranche(amount);
        vm.prank(agent);
        address auction = plan.sellByAuction(m, BLOCKS, floorWad, "");
        (uint256 floor, uint256 tick) = _grid(floorWad);
        vm.roll(block.number + 1);

        // one seed in four over-subscribes: two bidders bring 1.1x-2x the tranche's value at the floor each (2.2x-4x in
        // all), at max prices 6x-8x the floor, above any clearing price that demand can reach, so the tranche sells out.
        // The rest stay under-subscribed: at most two thirds of the tranche's value at the floor each.
        uint256 atFloor = amount * floorWad / 1e18;
        bool over = (r >> 220) % 4 == 0;
        uint256 bidders = over ? 2 : 1 + (r >> 200) % 2;
        address[2] memory who = [makeAddr("buyer one"), makeAddr("buyer two")];
        uint256[2] memory ids;
        for (uint256 j; j < bidders; ++j) {
            uint256 value = over
                ? bound(uint256(keccak256(abi.encode(r, j))), atFloor * 11 / 10, atFloor * 2)
                : bound(uint256(keccak256(abi.encode(r, j))), 1e12, atFloor / 3);
            uint256 maxPrice = over ? floor + tick * (500 + (r >> (100 + j)) % 200) : floor + tick * (1 + (r >> (100 + j)) % 20);
            vm.deal(who[j], value);
            vm.prank(who[j]);
            ids[j] = ICCABid(auction).submitBid{ value: value }(maxPrice, uint128(value), who[j], "");
        }
        uint256 remainingBefore = plan.remaining();

        vm.roll(block.number + BLOCKS + 1);
        ICCABid(auction).checkpoint();
        uint256 ethBefore = address(account).balance;
        plan.settle(auction);
        uint256 raised = address(account).balance - ethBefore;
        uint256 got;
        for (uint256 j; j < bidders; ++j) {
            uint256 before = IERC20(DEGEN).balanceOf(who[j]);
            ICCABid(auction).exitBid(ids[j]);
            ICCABid(auction).claimTokens(ids[j]);
            got += IERC20(DEGEN).balanceOf(who[j]) - before;
        }
        b.sold += got;
        // per auction: at the limit price or better, to the wei (the plan's floor margin covers the CCA's rounding)
        assertGe(raised * 1e18, got * plan.minPriceWad(), "auction proceeds >= tokens sold * limit, to the wei");
        uint256 dust = IERC20(DEGEN).balanceOf(auction);
        assertLe(dust, 10, "only CCA rounding dust stays in the auction");
        if (over) {
            // the CCA's own rounding still sweeps back a dust amount of tokens as unsold (913 wei of 250,000e18 in
            // test_oversubscribedAuctionSellsOut); settle credits exactly that back, nothing more
            uint256 back = plan.remaining() - remainingBefore;
            assertLe(back, 1e6, "sold out: at most CCA rounding dust (1e6 wei, a millionth of a millionth of a token) came back");
            if (back > b.maxBack) b.maxBack = back;
            assertGe(raised, atFloor, "sold out: account ETH >= tranche x floor");
            assertApproxEqAbs(got + back, amount, 10, "sold out: the bidders got the tranche less that dust");
            b.oversold += 1;
        }
        b.dust += dust;
        b.auctions += 1;
        b.bids += bidders;
    }

    function _checkBooks(Books memory b) internal view {
        assertEq(
            IERC20(DEGEN).balanceOf(address(account)) + b.sold + b.dust, b.initial, "account + sold + dust == initial"
        );
        assertEq(IERC20(DEGEN).balanceOf(address(plan)), 0, "plan holds no tokens");
        assertEq(IERC20(DEGEN).balanceOf(agent), 0, "agent holds no tokens");
        assertEq(IERC20(DEGEN).balanceOf(owner), 0, "owner holds no tokens");
        uint256 proceeds =
            IERC20(WETH).balanceOf(address(account)) - b.weth0 + address(account).balance - b.eth0;
        // at the limit price or better, to the wei
        assertGe(proceeds * 1e18, b.sold * plan.minPriceWad(), "proceeds >= tokens sold * limit, to the wei");
    }

    /// (amount, proceeds) from the last TrancheSwapped log of `from` in the recorded logs.
    function _swapEvent(address from) internal view returns (uint256 amount, uint256 proceeds) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 topic = PublicPlan.TrancheSwapped.selector;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == from && logs[i].topics[0] == topic) {
                (amount, proceeds,,) = abi.decode(logs[i].data, (uint256, uint256, address, string));
            }
        }
    }
}
