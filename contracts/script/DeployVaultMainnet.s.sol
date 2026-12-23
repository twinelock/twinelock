// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {TwinelockVault, IMLDSA87} from "../src/TwinelockVault.sol";
import {ZKNOX_dilithium87} from "../src/vendor/zknox/ZKNOX_dilithium87.sol";

/// Robinhood Chain mainnet only. The vault goes up LOCKED: every deposit cap is zero, and this script never sets one.
/// GUARDIAN opens deposits later with setCap; FOUNDATION receives withdrawal fees. Both are permanent, so there is no default.
contract DeployVaultMainnet is Script {
    function run() external {
        require(block.chainid == 4663, "this script is for Robinhood Chain mainnet (4663) only");
        bytes memory rt = vm.parseBytes(string.concat("0x", vm.trim(vm.readFile("test/fixtures/f1600_170.hex"))));
        bytes memory init = abi.encodePacked(hex"61", uint16(rt.length), hex"8061000b5f395ff3", rt);
        address guardian = vm.envAddress("GUARDIAN");
        address foundation = vm.envAddress("FOUNDATION");
        require(guardian != address(0) && foundation != address(0), "set GUARDIAN and FOUNDATION");
        vm.startBroadcast();
        address helper;
        assembly {
            helper := create(0, add(init, 32), mload(init))
        }
        require(helper.codehash == keccak256(rt), "helper code");
        ZKNOX_dilithium87 verifier = new ZKNOX_dilithium87(helper);
        TwinelockVault vault = new TwinelockVault(IMLDSA87(address(verifier)), guardian, foundation);
        vm.stopBroadcast();
        require(vault.cap(address(0)) == 0, "must start locked");
        console.log("vault     ", address(vault));
        console.log("verifier  ", address(verifier));
        console.log("guardian  ", guardian);
        console.log("foundation", foundation);
    }
}
