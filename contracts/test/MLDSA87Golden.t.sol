// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, console} from "forge-std/Test.sol";
import {ZKNOX_dilithium87} from "../src/vendor/zknox/ZKNOX_dilithium87.sol";
import {DeployHelpers} from "./DeployHelpers.sol";

/// Golden test: real ML-DSA-87 signatures from noble-post-quantum (e2e/gen-vectors.mjs),
/// valid and broken, through the on-chain FIPS 204 verifier.
contract MLDSA87GoldenTest is Test {
    ZKNOX_dilithium87 verifier;
    string json;

    function setUp() public {
        verifier = new ZKNOX_dilithium87(DeployHelpers.keccakHelper(vm));
        json = vm.readFile("test/fixtures/mldsa87_golden.json");
    }

    function _f(uint256 i, string memory k) internal pure returns (string memory) {
        return string.concat(".cases[", vm.toString(i), "].", k);
    }

    function test_goldenVectors() public {
        uint256 n = vm.parseJsonUint(json, ".count");
        assertGe(n, 20, "need >= 20 cases");
        for (uint256 i; i < n; ++i) {
            string memory name = vm.parseJsonString(json, _f(i, "name"));
            bytes memory blob = vm.parseJsonBytes(json, _f(i, "blob"));
            bytes memory m = vm.parseJsonBytes(json, _f(i, "msg"));
            bytes memory ctx = vm.parseJsonBytes(json, _f(i, "ctx"));
            bytes memory sig = vm.parseJsonBytes(json, _f(i, "sig"));
            bool expected = vm.parseJsonBool(json, _f(i, "valid"));
            uint256 g = gasleft();
            bool got;
            try verifier.verify(blob, m, sig, ctx) returns (bool ok) {
                got = ok;
            } catch {
                got = false;
            }
            g -= gasleft();
            console.log(name, got ? "accept" : "reject", g);
            assertEq(got, expected, name);
        }
    }

    function test_rejectsBadLengths() public {
        bytes memory blob = vm.parseJsonBytes(json, _f(0, "blob"));
        bytes memory m = vm.parseJsonBytes(json, _f(0, "msg"));
        bytes memory ctx = vm.parseJsonBytes(json, _f(0, "ctx"));
        vm.expectRevert();
        verifier.verify(blob, m, new bytes(4626), ctx);
        vm.expectRevert();
        verifier.verify(new bytes(100), m, new bytes(4627), ctx);
    }
}
