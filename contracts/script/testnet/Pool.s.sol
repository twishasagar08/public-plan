// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Script, console } from "forge-std/Script.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";
import { BaseSepolia } from "./BaseSepolia.sol";
import { TestToken } from "./TestToken.sol";

interface IWETH {
    function deposit() external payable;
    function approve(address spender, uint256 amount) external returns (bool);
}

interface IPositionManager {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96)
        external
        payable
        returns (address pool);
    function mint(MintParams calldata p)
        external
        payable
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);
}

/// Testnet step 1: the founder's test token and a Uniswap v3 market for it (0.3% pool, full range), so a tranche
/// has a real pool to sell into. The founder keeps the rest of the supply and deposits part of it in step 2.
///   OWNER_PK   the founder
/// Optional: SUPPLY (default 10M), POOL_TOKENS (default 1M), POOL_WETH (default 0.1 ETH). The pool opens at
/// POOL_WETH / POOL_TOKENS ETH per token: 0.1 ETH per 1M by default.
contract Pool is Script {
    uint24 constant FEE = 3000;
    int24 constant MAX_TICK = 887_220; // largest multiple of the 0.3% tick spacing (60) inside the v3 range

    function run() external {
        require(block.chainid == BaseSepolia.CHAIN_ID, "Base Sepolia or a fork of it");
        uint256 ownerPk = vm.envUint("OWNER_PK");
        address owner = vm.addr(ownerPk);
        uint256 poolTokens = vm.envOr("POOL_TOKENS", uint256(1_000_000e18));
        uint256 poolWeth = vm.envOr("POOL_WETH", uint256(0.1 ether));
        IPositionManager pm = IPositionManager(BaseSepolia.POSITION_MANAGER);

        vm.startBroadcast(ownerPk);
        TestToken token = new TestToken(vm.envOr("SUPPLY", uint256(10_000_000e18)));
        IWETH(BaseSepolia.WETH).deposit{ value: poolWeth }();

        bool tokenFirst = address(token) < BaseSepolia.WETH;
        (address t0, address t1) = tokenFirst ? (address(token), BaseSepolia.WETH) : (BaseSepolia.WETH, address(token));
        (uint256 a0, uint256 a1) = tokenFirst ? (poolTokens, poolWeth) : (poolWeth, poolTokens);
        // v3 price is token1 per token0, as sqrt(a1 / a0) in Q64.96
        uint160 sqrtPriceX96 = uint160(Math.sqrt(Math.mulDiv(a1, 1 << 192, a0)));
        address pool = pm.createAndInitializePoolIfNecessary(t0, t1, FEE, sqrtPriceX96);

        token.approve(address(pm), poolTokens);
        IWETH(BaseSepolia.WETH).approve(address(pm), poolWeth);
        (uint256 tokenId, uint128 liquidity,,) = pm.mint(
            IPositionManager.MintParams(t0, t1, FEE, -MAX_TICK, MAX_TICK, a0, a1, 0, 0, owner, block.timestamp + 1 hours)
        );
        vm.stopBroadcast();

        require(liquidity > 0, "no liquidity added");
        console.log("token", address(token));
        console.log("pool", pool);
        console.log("position", tokenId);
    }
}
