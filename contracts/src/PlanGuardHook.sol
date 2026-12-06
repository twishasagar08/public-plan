// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

/// Uniswap v4 types, written out with their underlying ABI types (Currency and IHooks are addresses, BalanceDelta and
/// BeforeSwapDelta are int256), so the hook needs no v4 library. Function selectors match v4-core's IHooks.
struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified; // negative: exact input; positive: exact output
    uint160 sqrtPriceLimitX96;
}

interface IPoolManagerSlots {
    function extsload(bytes32 slot) external view returns (bytes32);
}

/// The parts of a PublicPlan the hook reads. All of them are public on contracts/src/PublicPlan.sol.
interface IPlanView {
    function account() external view returns (address);
    function agent() external view returns (address);
    function token() external view returns (address);
    function interval() external view returns (uint32);
    function tranches() external view returns (uint16);
    function trancheMax() external view returns (uint128);
    function minPriceWad() external view returns (uint256);
    function nextAt() external view returns (uint64);
}

/// @title PlanGuardHook
/// @notice A Uniswap v4 hook for a native ETH / plan token pool that makes the pool itself respect a PublicPlan.
/// Everyone trades normally, except the plan's own side. A swap counts as the plan's side when
///   - the address calling the PoolManager is the plan or its account, or
///   - the transaction was sent by the plan's agent key (tx.origin), through any router.
/// hookData is ignored: a declared seller could not be verified, and letting it count would let anyone fake plan
/// sales or keep the real seller waiting out the interval.
/// For the plan's side, a sell of the plan token must be exact-input, at most one tranche (trancheMax), not before
/// the plan's nextAt nor sooner than the plan's interval after this hook's last plan-side sell, within the plan's
/// total (tranches * trancheMax) counted across this hook, and must leave the pool's price at or above the plan's
/// limit (minPriceWad, wei of ETH per 1e18 token units), with the swap's own average price at or above it too.
/// Every plan-side sell that passes is logged as PlanSale, in the pool's own hook.
/// What it cannot see: who pays a router's swap when the router is not the plan. A holder who moves tokens to a fresh
/// wallet, or sells from another key or through a relayer, is an ordinary trader to this hook; so is a sale in any
/// other pool or venue. It does not update the plan's own state (sold, nextAt, remaining). The PublicPlan design
/// closes the wallet gap upstream: the account's tokens can leave only through the plan contract, its only broadcaster.
contract PlanGuardHook {
    bytes32 internal constant POOLS_SLOT = bytes32(uint256(6)); // PoolManager's `_pools` mapping (v4-core StateLibrary)
    uint160 internal constant MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342;

    address public immutable poolManager;
    IPlanView public immutable plan;
    address public immutable token;
    uint256 public immutable minPriceWad;
    /// The plan's limit as a v4 sqrt price of token per ETH (currency1 per currency0, Q64.96). Selling the token raises
    /// this sqrt price, so a plan-side sell must end at or below it.
    uint160 public immutable limitSqrtPriceX96;

    uint64 public lastPlanSellAt; // when the last plan-side sell passed this hook
    uint256 public planSold; // plan-token units the plan's side has sold through this hook
    uint256 public planProceeds; // wei the plan's side has received through this hook

    event PlanSale(address indexed router, address indexed origin, uint256 amount, uint256 proceeds, uint256 priceWad);

    error OffPlan(string why);

    constructor(address poolManager_, address plan_) {
        poolManager = poolManager_;
        plan = IPlanView(plan_);
        token = plan.token();
        minPriceWad = plan.minPriceWad();
        uint256 limit = Math.sqrt(Math.mulDiv(1e18, 1 << 192, minPriceWad));
        limitSqrtPriceX96 = uint160(limit < MAX_SQRT_PRICE ? limit : MAX_SQRT_PRICE);
    }

    modifier onlyPoolManager() {
        if (msg.sender != poolManager) revert OffPlan("only the pool manager");
        _;
    }

    /// True when this swap is the plan's side selling the plan token.
    function isPlanSell(address sender, PoolKey calldata key, SwapParams calldata params)
        public
        view
        returns (bool)
    {
        if (key.currency1 != token || params.zeroForOne) return false; // only token-in swaps are sells
        address account = plan.account();
        address agent = plan.agent();
        return sender == address(plan) || sender == account || tx.origin == agent;
    }

    function beforeSwap(address sender, PoolKey calldata key, SwapParams calldata params, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4, int256, uint24)
    {
        if (isPlanSell(sender, key, params)) {
            if (key.currency0 != address(0)) revert OffPlan("not an ETH pool");
            if (params.amountSpecified >= 0) revert OffPlan("exact input only");
            if (uint256(-params.amountSpecified) > plan.trancheMax()) revert OffPlan("tranche too big");
            if (block.timestamp < plan.nextAt()) revert OffPlan("too early: plan");
            if (lastPlanSellAt != 0 && block.timestamp < uint256(lastPlanSellAt) + plan.interval()) {
                revert OffPlan("too early: interval");
            }
            if (_sqrtPrice(key) > limitSqrtPriceX96) revert OffPlan("pool already below limit price");
        }
        return (this.beforeSwap.selector, 0, 0);
    }

    function afterSwap(
        address sender,
        PoolKey calldata key,
        SwapParams calldata params,
        int256 delta,
        bytes calldata
    ) external onlyPoolManager returns (bytes4, int128) {
        if (isPlanSell(sender, key, params)) {
            int128 eth = int128(delta >> 128); // amount0: ETH to the swapper (positive)
            int128 tok = int128(delta); // amount1: tokens from the swapper (negative)
            uint256 amount = uint256(uint128(-tok));
            uint256 proceeds = eth > 0 ? uint256(uint128(eth)) : 0;
            if (_sqrtPrice(key) > limitSqrtPriceX96) revert OffPlan("below limit price");
            if (proceeds * 1e18 < amount * minPriceWad) revert OffPlan("average below limit price");
            if (planSold + amount > uint256(plan.tranches()) * plan.trancheMax()) revert OffPlan("over the plan total");
            lastPlanSellAt = uint64(block.timestamp);
            planSold += amount;
            planProceeds += proceeds;
            emit PlanSale(sender, tx.origin, amount, proceeds, amount == 0 ? 0 : proceeds * 1e18 / amount);
        }
        return (this.afterSwap.selector, 0);
    }

    /// The pool's current sqrt price, read from the PoolManager's storage (slot0's low 160 bits).
    function _sqrtPrice(PoolKey calldata key) internal view returns (uint160) {
        bytes32 id = keccak256(abi.encode(key));
        bytes32 slot0 = IPoolManagerSlots(poolManager).extsload(keccak256(abi.encodePacked(id, POOLS_SLOT)));
        return uint160(uint256(slot0));
    }
}
