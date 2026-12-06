// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { Script, console } from "forge-std/Script.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { BaseSepolia } from "./BaseSepolia.sol";
import { TestToken } from "./TestToken.sol";
import { PublicPlan } from "../../src/PublicPlan.sol";
import { PlanGuardHook, PoolKey } from "../../src/PlanGuardHook.sol";

/// Uniswap v4 on Base Sepolia, from docs.uniswap.org (v4 deployments page). Both test routers report this PoolManager.
library V4BaseSepolia {
    address internal constant POOL_MANAGER = 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408;
    address internal constant POOL_SWAP_TEST = 0x8B5bcC363ddE2614281aD875bad385E0A785D3B9;
    address internal constant POOL_MODIFY_LIQUIDITY_TEST = 0x37429cD17Cb1454C34E7F50b09725202Fd533039;
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
}

struct ModifyLiquidityParams {
    int24 tickLower;
    int24 tickUpper;
    int256 liquidityDelta;
    bytes32 salt;
}

interface IV4PoolManager {
    function initialize(PoolKey calldata key, uint160 sqrtPriceX96) external returns (int24 tick);
}

interface IPoolModifyLiquidityTest {
    function modifyLiquidity(PoolKey calldata key, ModifyLiquidityParams calldata params, bytes calldata hookData)
        external
        payable
        returns (int256 delta);
}

/// Testnet: a Uniswap v4 ETH / plan-token pool guarded by PlanGuardHook, which reads a real PublicPlan.
/// Deploys (all from the founder, TEST_PK): a fresh test token, a fresh PublicPlan from the current
/// contracts/src/PublicPlan.sol for the side account SIDE_ACCOUNT (a BasicFactory clone minted just before by
/// scripts/testnet/v4-hook.sh), the hook at a mined CREATE2 address whose low bits grant beforeSwap and afterSwap
/// only, the v4 pool, and its liquidity. The plan's agent is the founder key, so the founder's sells are plan-side.
contract V4Hook is Script {
    address constant FOUNDER = 0x5298057429611Bf5606dda6FbF07Cc7B73e602Bc;
    uint160 constant HOOK_FLAGS = (1 << 7) | (1 << 6); // BEFORE_SWAP | AFTER_SWAP
    uint160 constant FLAG_MASK = (1 << 14) - 1;
    uint24 constant FEE = 3000;
    int24 constant SPACING = 60;
    uint160 constant SQRT_PRICE_1E6 = 79228162514264337593543950336000; // 1000 * 2^96: 1e6 tokens per ETH
    uint256 constant MIN_PRICE_WAD = 800_000_000_000; // 0.8e-6 ETH per token: 20% under the opening price
    uint128 constant TRANCHE_MAX = 6000e18;

    function run() external {
        require(block.chainid == BaseSepolia.CHAIN_ID, "Base Sepolia or a fork of it");
        uint256 pk = vm.envUint("TEST_PK");
        require(vm.addr(pk) == FOUNDER, "TEST_PK is not the founder");
        address account = vm.envAddress("SIDE_ACCOUNT");

        vm.startBroadcast(pk);
        TestToken token = new TestToken(1_000_000e18);
        PublicPlan plan = new PublicPlan(
            PublicPlan.Config({
                account: account,
                token: address(token),
                agent: FOUNDER,
                weth: BaseSepolia.WETH,
                swapRouter: BaseSepolia.SWAP_ROUTER,
                ccaFactory: BaseSepolia.CCA_FACTORY,
                start: uint64(block.timestamp),
                interval: 600,
                tranches: 3,
                trancheMax: TRANCHE_MAX,
                minPriceWad: MIN_PRICE_WAD
            })
        );
        vm.stopBroadcast();

        bytes memory init =
            abi.encodePacked(type(PlanGuardHook).creationCode, abi.encode(V4BaseSepolia.POOL_MANAGER, address(plan)));
        bytes32 initHash = keccak256(init);
        bytes32 salt;
        address predicted;
        for (uint256 i;; i++) {
            salt = bytes32(i);
            predicted = vm.computeCreate2Address(salt, initHash, V4BaseSepolia.CREATE2_DEPLOYER);
            if (uint160(predicted) & FLAG_MASK == HOOK_FLAGS && predicted.code.length == 0) break;
        }

        vm.startBroadcast(pk);
        PlanGuardHook hook = new PlanGuardHook{ salt: salt }(V4BaseSepolia.POOL_MANAGER, address(plan));
        require(address(hook) == predicted, "hook address mismatch");
        PoolKey memory key = PoolKey(address(0), address(token), FEE, SPACING, address(hook));
        IV4PoolManager(V4BaseSepolia.POOL_MANAGER).initialize(key, SQRT_PRICE_1E6);
        token.approve(V4BaseSepolia.POOL_MODIFY_LIQUIDITY_TEST, type(uint256).max);
        token.approve(V4BaseSepolia.POOL_SWAP_TEST, type(uint256).max);
        // ticks 132120..144180 straddle the opening tick (~138162); about 0.0098 ETH and 9,900 tokens
        IPoolModifyLiquidityTest(V4BaseSepolia.POOL_MODIFY_LIQUIDITY_TEST).modifyLiquidity{ value: 0.012 ether }(
            key, ModifyLiquidityParams(132120, 144180, 3.8e19, bytes32(0)), ""
        );
        vm.stopBroadcast();

        string memory j = "v4";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeAddress(j, "poolManager", V4BaseSepolia.POOL_MANAGER);
        vm.serializeAddress(j, "poolSwapTest", V4BaseSepolia.POOL_SWAP_TEST);
        vm.serializeAddress(j, "poolModifyLiquidityTest", V4BaseSepolia.POOL_MODIFY_LIQUIDITY_TEST);
        vm.serializeAddress(j, "account", account);
        vm.serializeAddress(j, "plan", address(plan));
        vm.serializeAddress(j, "token", address(token));
        vm.serializeAddress(j, "agent", FOUNDER);
        vm.serializeAddress(j, "hook", address(hook));
        vm.serializeBytes32(j, "hookSalt", salt);
        vm.serializeBytes32(j, "poolId", keccak256(abi.encode(key)));
        vm.serializeUint(j, "fee", FEE);
        vm.serializeInt(j, "tickSpacing", SPACING);
        vm.serializeUint(j, "trancheMax", TRANCHE_MAX);
        vm.serializeUint(j, "interval", 600);
        vm.serializeUint(j, "limitSqrtPriceX96", hook.limitSqrtPriceX96());
        string memory out = vm.serializeUint(j, "minPriceWad", MIN_PRICE_WAD);
        console.log(string.concat("V4JSON ", out)); // scripts/testnet/v4-hook.sh writes the record from this line
        console.log("hook", address(hook));
        console.log("plan", address(plan));
        console.log("token", address(token));
    }
}
