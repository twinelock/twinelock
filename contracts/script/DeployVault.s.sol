// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {TwinelockVault, IMLDSA87} from "../src/TwinelockVault.sol";
import {TestUSD} from "../src/TestUSD.sol";
import {ZKNOX_dilithium87} from "../src/vendor/zknox/ZKNOX_dilithium87.sol";

/// Testnet only: it refuses any other chain. Signs with a Foundry keystore (--account), see docs/testnet.md.
/// The deploying wallet becomes guardian (deposit caps) and foundation (withdrawal fees) unless GUARDIAN / FOUNDATION are set.
contract DeployVault is Script {
    function run() external {
        require(block.chainid == 46630, "this script is for Robinhood Chain testnet (46630) only");
        bytes memory rt = vm.parseBytes(string.concat("0x", vm.trim(vm.readFile("test/fixtures/f1600_170.hex"))));
        bytes memory init = abi.encodePacked(hex"61", uint16(rt.length), hex"8061000b5f395ff3", rt);
        address guardian = vm.envOr("GUARDIAN", msg.sender);
        address foundation = vm.envOr("FOUNDATION", msg.sender);
        vm.startBroadcast();
        address helper;
        assembly {
            helper := create(0, add(init, 32), mload(init))
        }
        require(helper.codehash == keccak256(rt), "helper code");
        ZKNOX_dilithium87 verifier = new ZKNOX_dilithium87(helper);
        TwinelockVault vault = new TwinelockVault(IMLDSA87(address(verifier)), guardian, foundation);
        TestUSD usd = new TestUSD();
        if (guardian == msg.sender) {
            vault.setCap(address(0), 100 ether);
            vault.setCap(address(usd), 100_000_000e6);
        }
        vm.stopBroadcast();
        console.log("vault    ", address(vault));
        console.log("test USD ", address(usd));
        console.log("verifier ", address(verifier));
    }
}
