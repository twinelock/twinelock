// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";

library DeployHelpers {
    /// Deploys the ZKNoX Keccak-f[1600] helper runtime (test/fixtures/f1600_170.hex) without FFI.
    function keccakHelper(Vm vm) internal returns (address helper) {
        string memory hexStr = vm.readFile("test/fixtures/f1600_170.hex");
        bytes memory runtime = vm.parseBytes(string.concat("0x", _trim(hexStr)));
        bytes memory initCode = abi.encodePacked(hex"61", uint16(runtime.length), hex"8061000b5f395ff3", runtime);
        assembly {
            helper := create(0, add(initCode, 32), mload(initCode))
        }
        require(helper != address(0), "f1600 helper: CREATE failed");
    }

    function _trim(string memory s) private pure returns (string memory) {
        bytes memory b = bytes(s);
        uint256 n = b.length;
        while (n > 0 && (b[n - 1] == 0x0a || b[n - 1] == 0x0d || b[n - 1] == 0x20)) n--;
        bytes memory o = new bytes(n);
        for (uint256 i; i < n; ++i) o[i] = b[i];
        return string(o);
    }
}
