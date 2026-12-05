// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { EngineBlox } from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import { IGuardController } from "@bloxchain/contracts/core/execution/interface/IGuardController.sol";
import { AuctionParameters, ICCA, ICCAFactory, IERC20, IPermit2 } from "./interfaces/IUniswap.sol";

/// @title PublicPlan
/// @notice A public, pre-committed sale plan for tokens held in a Bloxchain BasicAccount.
/// The plan contract is the account's only broadcaster, so it is the only way the account's meta-transactions
/// reach the chain. It relays one kind of thing: an agent-signed transfer of one tranche to itself, on schedule,
/// then sells that tranche on Uniswap (a swap or a CCA auction) and sends every wei of proceeds back to the account.
/// Changing the plan means replacing this broadcaster, which Bloxchain only allows after the account's timelock:
/// that timelock is the plan's public cooling-off period.
contract PublicPlan {
    uint256 internal constant MPS = 1e7; // CCA: total supply in milli-basis-points

    address public immutable account;
    address public immutable token;
    address public immutable agent;
    address public immutable weth;
    address public immutable permit2;
    address public immutable swapRouter; // SwapRouter02-style router (plain ERC20 approval)
    address public immutable universalRouter; // pulls through Permit2
    ICCAFactory public immutable ccaFactory;

    uint64 public immutable start; // first tranche may sell at or after this time
    uint32 public immutable interval; // minimum seconds between tranches
    uint16 public immutable tranches; // number of tranches in the plan
    uint128 public immutable trancheMax; // most tokens one tranche may sell
    uint256 public immutable minPriceWad; // limit price: least wei of ETH per 1e18 token units

    uint16 public sold;
    uint64 public nextAt;
    mapping(address auction => bool) public isAuction;

    event TrancheSwapped(uint16 indexed index, uint256 amount, uint256 proceeds, address router, string reason);
    event TrancheAuctioned(
        uint16 indexed index, uint256 amount, address auction, uint256 floorPriceQ96, uint64 endBlock, string reason
    );
    event AuctionSettled(address indexed auction, uint256 proceeds, uint256 unsold);
    /// A public order book for each tranche: buyer agents post offers, the selling agent posts questions and verdicts.
    event Posted(address indexed from, uint16 indexed tranche, uint128 amount, uint256 priceWad, string text);

    error OffPlan(string why);

    struct Config {
        address account;
        address token;
        address agent;
        address weth;
        address permit2;
        address swapRouter;
        address universalRouter;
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
        permit2 = c.permit2;
        swapRouter = c.swapRouter;
        universalRouter = c.universalRouter;
        ccaFactory = ICCAFactory(c.ccaFactory);
        start = c.start;
        interval = c.interval;
        tranches = c.tranches;
        trancheMax = c.trancheMax;
        minPriceWad = c.minPriceWad;
        nextAt = c.start;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert OffPlan("only the agent");
        _;
    }

    receive() external payable { } // CCA sweeps pay ETH here; settle forwards it

    /// @notice Sell the next tranche with a Uniswap swap. The router calldata may come from the Uniswap Trading API.
    /// Whatever the calldata does, the account must end up with at least the limit price in ETH or WETH.
    function sellBySwap(
        EngineBlox.MetaTransaction calldata metaTx,
        address router,
        bytes calldata routerData,
        string calldata reason
    ) external onlyAgent returns (uint256 proceeds) {
        if (router != swapRouter && router != universalRouter) revert OffPlan("router not allowed");
        uint256 amount = _pullTranche(metaTx);
        uint256 before = _accountValue();

        if (router == universalRouter) {
            IERC20(token).approve(permit2, amount);
            IPermit2(permit2).approve(token, router, uint160(amount), uint48(block.timestamp));
        } else {
            IERC20(token).approve(router, amount);
        }
        (bool ok, bytes memory ret) = router.call(routerData);
        if (!ok) _bubble(ret);
        IERC20(token).approve(router == universalRouter ? permit2 : router, 0);

        uint256 unsold = _returnLeftovers();
        proceeds = _accountValue() - before;
        if (proceeds * 1e18 < (amount - unsold) * minPriceWad) revert OffPlan("below limit price");
        emit TrancheSwapped(sold - 1, amount - unsold, proceeds, router, reason);
    }

    /// @notice Sell the next tranche through a Uniswap CCA auction. The agent sets the floor from what buyers revealed
    /// in the book, but never below the plan's limit price: a fooled agent can leave a tranche unsold, not sell it cheap.
    /// @param blocks auction length in blocks; must divide 1e7 so the release schedule sums exactly
    function sellByAuction(EngineBlox.MetaTransaction calldata metaTx, uint40 blocks, uint256 floorWad, string calldata reason)
        external
        onlyAgent
        returns (address auction)
    {
        if (blocks == 0 || MPS % blocks != 0) revert OffPlan("blocks must divide 1e7");
        if (floorWad < minPriceWad) revert OffPlan("floor below limit");
        if (floorWad > type(uint128).max) revert OffPlan("floor too high"); // the << 96 below must not wrap
        uint256 amount = _pullTranche(metaTx);

        // floor in CCA units (currency per token, Q96), rounded up onto a 100-tick grid
        uint256 floorRaw = (floorWad << 96) / 1e18;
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

    /// @notice After an auction ends, anyone can move its ETH and unsold tokens to the account.
    function settle(address auction) external {
        if (!isAuction[auction]) revert OffPlan("unknown auction");
        isAuction[auction] = false;
        ICCA(auction).sweepCurrency();
        ICCA(auction).sweepUnsoldTokens();
        uint256 proceeds = address(this).balance;
        uint256 unsold = IERC20(token).balanceOf(address(this));
        (bool ok,) = account.call{ value: proceeds }("");
        if (!ok) revert OffPlan("account refused ETH");
        if (unsold > 0) IERC20(token).transfer(account, unsold);
        emit AuctionSettled(auction, proceeds, unsold);
    }

    /// @dev Checks the agent's signed meta-transaction is exactly "transfer one tranche to this plan", relays it,
    /// and confirms the tokens really arrived (a failed inner execution is recorded by Bloxchain without reverting).
    function _pullTranche(EngineBlox.MetaTransaction calldata m) internal returns (uint256 amount) {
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
        if (sold >= tranches) revert OffPlan("plan finished");
        if (block.timestamp < nextAt) revert OffPlan("too early");

        sold += 1;
        nextAt = uint64(block.timestamp) + interval;
        uint256 before = IERC20(token).balanceOf(address(this));
        IGuardController(account).requestAndApproveExecution(m);
        if (IERC20(token).balanceOf(address(this)) - before != amount) revert OffPlan("tranche did not arrive");
    }

    /// @dev Sends any ETH, WETH or unsold tokens this contract holds back to the account.
    function _returnLeftovers() internal returns (uint256 unsold) {
        uint256 w = IERC20(weth).balanceOf(address(this));
        if (w > 0) IERC20(weth).transfer(account, w);
        if (address(this).balance > 0) {
            (bool ok,) = account.call{ value: address(this).balance }("");
            if (!ok) revert OffPlan("account refused ETH");
        }
        unsold = IERC20(token).balanceOf(address(this));
        if (unsold > 0) IERC20(token).transfer(account, unsold);
    }

    function _accountValue() internal view returns (uint256) {
        return account.balance + IERC20(weth).balanceOf(account);
    }

    function _bubble(bytes memory ret) internal pure {
        assembly { revert(add(ret, 32), mload(ret)) }
    }
}
