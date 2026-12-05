// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// Stand-in for the founder's token on testnet: a plain ERC20, whole supply minted to the deployer.
contract TestToken is ERC20 {
    constructor(uint256 supply) ERC20("Public Plan Test Token", "PPTEST") {
        _mint(msg.sender, supply);
    }
}
