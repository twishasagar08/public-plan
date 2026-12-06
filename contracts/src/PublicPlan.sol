// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { EngineBlox } from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import { IGuardController } from "@bloxchain/contracts/core/execution/interface/IGuardController.sol";
import { AuctionParameters, ICCA, ICCAFactory, IERC20, ISwapRouter02 } from "./interfaces/IUniswap.sol";

/// The Bloxchain account's role getters (BaseStateMachine), read at call time so a rotated owner or recovery counts.
interface IBloxRoles {
    function owner() external view returns (address);
    function getRecovery() external view returns (address);
}

/// @title PublicPlan
/// @notice A public, pre-committed sale plan for tokens held in a Bloxchain BasicAccount.
/// The plan contract is the account's only broadcaster, so it is the only way the account's meta-transactions
/// reach the chain. It relays one kind of thing: an agent-signed transfer of one tranche to itself, on schedule,
/// then sells that tranche on Uniswap (a swap it builds itself, or a CCA auction) with every wei of proceeds going to
/// the account. The agent chooses the venue, the fee tier or floor, and the timing; never where tokens or money go.
/// Changing the plan means replacing this broadcaster, which Bloxchain only allows after the account's timelock:
/// that timelock is the plan's public cooling-off period.
contract PublicPlan {
    uint256 internal constant MPS = 1e7; // CCA: total supply in milli-basis-points
    /// Shortest auction the plan will start. Base and Base Sepolia make a block every 0.2 s, so 5000 blocks is about
    /// 17 minutes: time for outside buyers to see the auction and bid.
    uint40 public constant MIN_AUCTION_BLOCKS = 5000;
    /// Longest auction: 50000 blocks, about 2.8 hours at 0.2 s. The agent cannot lock a tranche away for days.
    uint40 public constant MAX_AUCTION_BLOCKS = 50_000;

    address public immutable account;
    address public immutable token;
    address public immutable agent;
    address public immutable weth;
    address public immutable swapRouter; // Uniswap SwapRouter02
    ICCAFactory public immutable ccaFactory;

    uint64 public immutable start; // first tranche may sell at or after this time
    uint32 public immutable interval; // minimum seconds between tranches
    uint16 public immutable tranches; // number of tranches in the plan
    uint128 public immutable trancheMax; // most tokens one tranche may sell
    uint256 public immutable minPriceWad; // limit price: least wei of ETH per 1e18 token units

    uint16 public sold; // sales made so far; the next sale is tranche number `sold`
    uint64 public nextAt;
    /// Tokens the plan may still sell. Starts at tranches * trancheMax. Each sale uses up a whole tranche (trancheMax,
    /// or what is left if less) and gets back what it returned unsold, so a part-sold tranche does not waste its slot.
    /// The plan is finished when this reaches zero; there can be more than `tranches` sales, never more tokens.
    uint256 public remaining;
    mapping(address auction => bool) public isAuction;
    mapping(address auction => uint256) public auctioned; // tokens each unsettled auction took from the plan
    /// Emergency stop: once set, no tranche can be pulled again. settle and post still work. There is no unhalt.
    bool public halted;

    event TrancheSwapped(uint16 indexed index, uint256 amount, uint256 proceeds, address router, string reason);
    event TrancheAuctioned(
        uint16 indexed index, uint256 amount, address auction, uint256 floorPriceQ96, uint64 endBlock, string reason
    );
    event AuctionSettled(address indexed auction, uint256 proceeds, uint256 unsold);
    /// A public order book for each tranche: buyer agents post offers, the selling agent posts questions and verdicts.
    event Posted(address indexed from, uint16 indexed tranche, uint128 amount, uint256 priceWad, string text);
    event Halted(address indexed by);

    error OffPlan(string why);

    struct Config {
        address account;
        address token;
        address agent;
        address weth;
        address swapRouter;
        address ccaFactory;
        uint64 start;
        uint32 interval;
        uint16 tranches;
        uint128 trancheMax;
        uint256 minPriceWad;
    }

    constructor(Config memory c) {
        if (c.account == address(0) || c.token == address(0) || c.agent == address(0)) revert OffPlan("zero address");
        if (c.tranches == 0 || c.trancheMax == 0 || c.minPriceWad == 0) revert OffPlan("empty plan");
        account = c.account;
        token = c.token;
        agent = c.agent;
        weth = c.weth;
        swapRouter = c.swapRouter;
        ccaFactory = ICCAFactory(c.ccaFactory);
        start = c.start;
        interval = c.interval;
        tranches = c.tranches;
        trancheMax = c.trancheMax;
        minPriceWad = c.minPriceWad;
        nextAt = c.start;
        remaining = uint256(c.tranches) * c.trancheMax;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert OffPlan("only the agent");
        _;
    }

    receive() external payable { } // CCA sweeps pay ETH here; settle forwards it

    /// @notice Sell the next tranche with one Uniswap v3 swap that the plan builds itself: the plan token in, WETH out,
    /// paid straight to the account. The agent picks only the pool's fee tier and its own minimum out; the router must
    /// pay at least the limit price for the whole tranche or the sale reverts.
    function sellBySwap(EngineBlox.MetaTransaction calldata metaTx, uint24 fee, uint256 minOut, string calldata reason)
        external
        onlyAgent
        returns (uint256 proceeds)
    {
        if (fee != 500 && fee != 3000 && fee != 10_000) revert OffPlan("fee tier not allowed");
        uint256 amount = _pullTranche(metaTx);
        uint256 held = IERC20(token).balanceOf(address(this)) - amount; // tokens someone sent here; not this tranche
        uint256 limitOut = (amount * minPriceWad + 1e18 - 1) / 1e18;
        uint256 wethBefore = IERC20(weth).balanceOf(account);

        IERC20(token).approve(swapRouter, amount);
        ISwapRouter02(swapRouter).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token,
                tokenOut: weth,
                fee: fee,
                recipient: account,
                amountIn: amount,
                amountOutMinimum: minOut > limitOut ? minOut : limitOut,
                sqrtPriceLimitX96: 0
            })
        );
        IERC20(token).approve(swapRouter, 0);

        // a pool that runs out of liquidity can fill part of the tranche; the rest goes back to the account
        uint256 left = IERC20(token).balanceOf(address(this));
        uint256 unsold = left - held;
        if (left > 0) IERC20(token).transfer(account, left);
        remaining += unsold; // what did not sell can be sold later
        proceeds = IERC20(weth).balanceOf(account) - wethBefore; // only WETH the swap paid the account counts
        if (proceeds * 1e18 < (amount - unsold) * minPriceWad) revert OffPlan("below limit price");
        emit TrancheSwapped(sold - 1, amount - unsold, proceeds, swapRouter, reason);
    }

    /// @notice Sell the next tranche through a Uniswap CCA auction. The agent sets the floor from what buyers revealed
    /// in the book, but never below the plan's limit price: a fooled agent can leave a tranche unsold, not sell it cheap.
    /// @param blocks auction length in blocks; MIN_AUCTION_BLOCKS to MAX_AUCTION_BLOCKS, and must divide 1e7 so the
    /// release schedule sums exactly
    function sellByAuction(EngineBlox.MetaTransaction calldata metaTx, uint40 blocks, uint256 floorWad, string calldata reason)
        external
        onlyAgent
        returns (address auction)
    {
        if (blocks < MIN_AUCTION_BLOCKS) revert OffPlan("auction too short");
        if (blocks > MAX_AUCTION_BLOCKS) revert OffPlan("auction too long");
        if (MPS % blocks != 0) revert OffPlan("blocks must divide 1e7");
        if (floorWad < minPriceWad) revert OffPlan("floor below limit");
        if (floorWad > type(uint128).max) revert OffPlan("floor too high"); // the << 96 below must not wrap
        uint256 amount = _pullTranche(metaTx);

        // floor in CCA units (currency per token, Q96), rounded up so it is never under floorWad, then raised by one part
        // per million: the CCA rounds the currency it sweeps down (one wei in our tests), and the margin keeps proceeds
        // at or above tokens sold * limit once an auction raises a few million wei (0.000000000004 ETH in the smallest
        // test). Then up onto a 100-tick grid.
        uint256 floorRaw = ((floorWad << 96) + 1e18 - 1) / 1e18;
        floorRaw += floorRaw / 1e6;
        uint256 tick = (floorRaw + 99) / 100;
        uint64 startBlock = uint64(block.number);
        uint64 endBlock = startBlock + blocks;
        AuctionParameters memory p = AuctionParameters({
            currency: address(0),
            tokensRecipient: address(this),
            fundsRecipient: address(this),
            startBlock: startBlock,
            endBlock: endBlock,
            claimBlock: endBlock,
            tickSpacing: tick,
            validationHook: address(0),
            floorPrice: tick * 100,
            requiredCurrencyRaised: 0,
            auctionStepsData: abi.encodePacked(uint24(MPS / blocks), blocks)
        });
        auction = ccaFactory.create(token, amount, abi.encode(p), keccak256(abi.encode(address(this), sold)));
        isAuction[auction] = true;
        auctioned[auction] = amount;
        IERC20(token).transfer(auction, amount);
        ICCA(auction).onTokensReceived();
        emit TrancheAuctioned(sold - 1, amount, auction, p.floorPrice, endBlock, reason);
    }

    /// @notice The book: anyone may post an offer, a question or an answer for a tranche. It only emits an event; buyers
    /// still have to bid in the public CCA like everyone else.
    function post(uint16 tranche, uint128 amount, uint256 priceWad, string calldata text) external {
        if (bytes(text).length == 0 || bytes(text).length > 1000) revert OffPlan("post length");
        emit Posted(msg.sender, tranche, amount, priceWad, text);
    }

    /// @notice Emergency stop for a stolen or misbehaving agent key: the account's owner or recovery key stops all
    /// further tranches at once, without waiting out the timelock a plan change needs. One-way: there is no unhalt.
    function halt() external {
        if (msg.sender != IBloxRoles(account).owner() && msg.sender != IBloxRoles(account).getRecovery()) {
            revert OffPlan("only the owner or recovery");
        }
        if (halted) revert OffPlan("already halted");
        halted = true;
        emit Halted(msg.sender);
    }

    /// @notice After an auction ends, anyone can move its ETH and unsold tokens to the account.
    function settle(address auction) external {
        if (!isAuction[auction]) revert OffPlan("unknown auction");
        isAuction[auction] = false;
        uint256 took = auctioned[auction];
        delete auctioned[auction];
        uint256 ethBefore = address(this).balance;
        uint256 tokBefore = IERC20(token).balanceOf(address(this));
        ICCA(auction).sweepCurrency();
        ICCA(auction).sweepUnsoldTokens();
        // everything here goes to the account; the event counts only what this auction swept
        uint256 eth = address(this).balance;
        uint256 tok = IERC20(token).balanceOf(address(this));
        (bool ok,) = account.call{ value: eth }("");
        if (!ok) revert OffPlan("account refused ETH");
        if (tok > 0) IERC20(token).transfer(account, tok);
        uint256 unsold = tok - tokBefore;
        remaining += unsold < took ? unsold : took; // what did not sell can be sold later; never more than it took
        emit AuctionSettled(auction, eth - ethBefore, unsold);
    }

    /// @dev Checks the agent's signed meta-transaction is exactly "transfer one tranche to this plan", relays it,
    /// and confirms the tokens really arrived (a failed inner execution is recorded by Bloxchain without reverting).
    function _pullTranche(EngineBlox.MetaTransaction calldata m) internal returns (uint256 amount) {
        if (halted) revert OffPlan("halted");
        if (
            m.params.handlerContract != account
                || m.params.handlerSelector != IGuardController.requestAndApproveExecution.selector
        ) revert OffPlan("only tranche transfers");
        if (m.params.signer != agent) revert OffPlan("not signed by the agent");
        EngineBlox.TxParams calldata t = m.txRecord.params;
        if (t.target != token || t.executionSelector != EngineBlox.ERC20_TRANSFER_SELECTOR || t.value != 0) {
            revert OffPlan("only tranche transfers");
        }
        EngineBlox.PaymentDetails calldata pay = m.txRecord.payment;
        if (pay.recipient != address(0) || pay.nativeTokenAmount != 0 || pay.erc20TokenAmount != 0) {
            revert OffPlan("no attached payments");
        }
        address to;
        (to, amount) = abi.decode(t.executionParams, (address, uint256));
        if (to != address(this)) revert OffPlan("tranche must come to the plan");
        if (amount == 0 || amount > trancheMax) revert OffPlan("tranche too big");
        if (remaining == 0) revert OffPlan("plan finished");
        if (amount > remaining) revert OffPlan("over the plan total");
        if (block.timestamp < nextAt) revert OffPlan("too early");

        sold += 1;
        nextAt = uint64(block.timestamp) + interval;
        remaining -= remaining < trancheMax ? remaining : trancheMax; // a whole tranche, whatever this sale's size
        uint256 before = IERC20(token).balanceOf(address(this));
        IGuardController(account).requestAndApproveExecution(m);
        if (IERC20(token).balanceOf(address(this)) - before != amount) revert OffPlan("tranche did not arrive");
    }
}
