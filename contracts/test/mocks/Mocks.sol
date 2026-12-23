// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// Accepts a signature only for (pk, message) pairs the test approved, and only when the
/// signature bytes equal keccak(pk, m) repeated — so wrong key / wrong message / wrong sig all fail.
contract MockMLDSA87 {
    function sigFor(bytes calldata pk, bytes calldata m) external pure returns (bytes memory s) {
        return _sig(pk, m);
    }

    function _sig(bytes calldata pk, bytes calldata m) internal pure returns (bytes memory s) {
        s = new bytes(4627);
        bytes32 h = keccak256(abi.encode(keccak256(pk), keccak256(m)));
        for (uint256 i; i < 4627; ++i) s[i] = h[i % 32];
    }

    function verify(bytes calldata pk, bytes calldata m, bytes calldata signature, bytes calldata ctx)
        external
        pure
        returns (bool)
    {
        if (signature.length != 4627 || keccak256(ctx) != keccak256("Twinelock/v1")) return false;
        return keccak256(signature) == keccak256(_sig(pk, m));
    }
}

contract TestToken is ERC20 {
    constructor() ERC20("Test USD", "TUSD") {}

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }
}

/// 2% burned on every transfer.
contract FeeOnTransferToken is ERC20 {
    constructor() ERC20("Fee", "FEE") {}

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 burn = value / 50;
            super._update(from, address(0), burn);
            value -= burn;
        }
        super._update(from, to, value);
    }
}
