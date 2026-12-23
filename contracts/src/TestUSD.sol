// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Testnet only. Worthless on purpose: anyone can take 1,000 at a time.
contract TestUSD is ERC20("Twinelock Test Dollar", "tUSD") {
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function drip() external {
        _mint(msg.sender, 1_000e6);
    }
}
