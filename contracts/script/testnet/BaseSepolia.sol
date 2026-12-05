// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// Base Sepolia (chain 84532) addresses. Bloxchain: the official CreateX catalog createx-v1.1.0, which the bloxchain
/// contracts package (2.0.0) lists for base-sepolia in official-deployed-addresses.json. Uniswap: the v3 deployment
/// (position manager, router and quoter all report this factory and WETH9) and the CCA factory, whose runtime code
/// here matches Base mainnet's.
library BaseSepolia {
    uint256 internal constant CHAIN_ID = 84532;
    address internal constant BLOX_FACTORY = 0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8;
    address internal constant WETH = 0x4200000000000000000000000000000000000006;
    address internal constant V3_FACTORY = 0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24;
    address internal constant SWAP_ROUTER = 0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4; // SwapRouter02
    address internal constant QUOTER_V2 = 0xC5290058841028F1614F3A6F0F5816cAd0df5E27;
    address internal constant POSITION_MANAGER = 0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2;
    address internal constant CCA_FACTORY = 0x000000001F26a0044BaA66024e7b6599c61963F8;
}
