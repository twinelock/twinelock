// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TwinelockVault} from "../src/TwinelockVault.sol";
import {VaultTest} from "./Vault.t.sol";
import {TestToken} from "./mocks/Mocks.sol";

/// Balances shrink or grow by an issuer's multiplier, like some tokenised stocks.
contract Rebasing {
    mapping(address => uint256) s;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public mult = 1e18;

    function setMult(uint256 m) external {
        mult = m;
    }

    function mint(address a, uint256 v) external {
        s[a] += v * 1e18 / mult;
    }

    function balanceOf(address a) public view returns (uint256) {
        return s[a] * mult / 1e18;
    }

    function approve(address a, uint256 v) external returns (bool) {
        allowance[msg.sender][a] = v;
        return true;
    }

    function transfer(address t, uint256 v) external returns (bool) {
        s[msg.sender] -= v * 1e18 / mult;
        s[t] += v * 1e18 / mult;
        return true;
    }

    function transferFrom(address f, address t, uint256 v) external returns (bool) {
        allowance[f][msg.sender] -= v;
        s[f] -= v * 1e18 / mult;
        s[t] += v * 1e18 / mult;
        return true;
    }
}

/// Calls the sender back in the middle of a transfer.
contract HookToken is TestToken {
    address public hook;

    function setHook(address h) external {
        hook = h;
    }

    function _update(address f, address t, uint256 v) internal override {
        super._update(f, t, v);
        if (hook != address(0) && f != address(0)) {
            (bool ok,) = hook.call(abi.encodeWithSignature("onMove()"));
            ok;
        }
    }
}

contract Hooker {
    TwinelockVault v;
    address tok;
    bytes32 k;
    uint256 public entered;

    constructor(TwinelockVault v_, address t, bytes32 k_) {
        v = v_;
        tok = t;
        k = k_;
    }

    function go(address owner, uint256 a) external {
        TestToken(tok).approve(address(v), type(uint256).max);
        v.deposit(tok, a, owner, k);
    }

    function onMove() external {
        (bool a,) = address(v).call(abi.encodeCall(v.deposit, (tok, 1, address(0xA11CE), k)));
        (bool b,) = address(v).call(abi.encodeCall(v.sendFees, (tok)));
        if (a || b) entered++;
    }
}

/// An owner that is a contract and starts a key replacement in the middle of its own deposit.
contract SlyOwner {
    TwinelockVault v;
    bytes k;
    bytes s;

    constructor(TwinelockVault v_) {
        v = v_;
    }

    function run(bytes calldata data) external {
        (bool ok, bytes memory e) = address(v).call(data);
        if (!ok) {
            assembly {
                revert(add(e, 32), mload(e))
            }
        }
    }

    function arm(bytes calldata k_, bytes calldata s_, address t) external {
        (k, s) = (k_, s_);
        TestToken(t).approve(address(v), type(uint256).max);
    }

    function onMove() external {
        v.startRecovery(k, s);
    }
}

contract VaultAttackTest is VaultTest {
    function test_attack_replacementStartedInsideDeposit() public {
        HookToken h = new HookToken();
        vm.prank(guardian);
        V.setCap(address(h), 1e30);
        SlyOwner x = new SlyOwner(V);
        address o = address(x);
        bytes memory s = _s(pkA, V.actionHash(o, 0, TwinelockVault.Kind.Open, N, N, 30 days, keccak256(pkA)));
        x.run(abi.encodeCall(V.open, (pkA, s, 30 days)));
        x.arm(pkM, _s(pkM, V.actionHash(o, 1, TwinelockVault.Kind.AcceptRecovery, N, N, 0, keccak256(pkM))), address(h));
        h.mint(o, 100);
        h.setHook(o);
        vm.expectRevert(TwinelockVault.RecoveryPending.selector);
        x.run(abi.encodeCall(V.deposit, (address(h), 50, o, keccak256(pkA))));
    }

    function test_attack_hookCannotReenter() public {
        HookToken h = new HookToken();
        vm.prank(guardian);
        V.setCap(address(h), 1e30);
        _open(alice, pkA, 0);
        Hooker x = new Hooker(V, address(h), _pk(alice));
        h.mint(address(x), 100);
        h.setHook(address(x));
        x.go(alice, 50);
        assertEq(x.entered(), 0);
        assertEq(V.balanceOf(alice, address(h)), 50);
        assertEq(h.balanceOf(address(V)), 50);
    }

    /// Shows the damage if the guardian ever lists a token whose balances can shrink.
    function test_show_shrinkingTokenHurtsLastOut() public {
        Rebasing r = new Rebasing();
        vm.prank(guardian);
        V.setCap(address(r), 1e30);
        _open(alice, pkA, 0);
        _open(bob, pkB, 0);
        address[2] memory p = [alice, bob];
        for (uint256 i; i < 2; ++i) {
            r.mint(p[i], 100e18);
            vm.startPrank(p[i]);
            r.approve(address(V), 100e18);
            V.deposit(address(r), 100e18, p[i], _pk(p[i]));
            vm.stopPrank();
        }
        r.setMult(0.5e18);
        _wd(alice, pkA, address(r), alice, 100e18); // first out takes everything
        assertLt(r.balanceOf(address(V)), 1e18);
        bytes memory s = _sig(bob, pkB, W, address(r), bob, 100e18);
        vm.prank(bob);
        vm.expectRevert();
        V.withdraw(address(r), bob, 100e18, pkB, s);
        vm.expectRevert(TwinelockVault.Underfunded.selector); // fees wait behind users
        V.sendFees(address(r));
    }

    /// The second key alone can keep cancelling a replacement: it cannot take, but it can keep the owner out.
    function test_show_secondKeyThiefBlocksReplacement() public {
        _open(alice, pkA, 30 days);
        for (uint64 i = 1; i < 4; ++i) {
            bytes memory s = _s(pkB, V.actionHash(alice, i, TwinelockVault.Kind.AcceptRecovery, N, N, 0, keccak256(pkB)));
            vm.prank(alice);
            V.startRecovery(pkB, s);
            vm.warp(block.timestamp + 29 days);
            bytes memory c = _s(pkA, V.actionHash(alice, i, TwinelockVault.Kind.CancelRecovery, N, N, 0, keccak256(pkB)));
            vm.prank(mallory);
            V.cancelRecovery(alice, pkA, c);
        }
        assertEq(_pk(alice), keccak256(pkA));
    }

    /// A signature in a failed transaction is public and has no end date; only the same wallet can reuse it, unchanged.
    function test_show_oldSignatureStaysUsable() public {
        _open(alice, pkA, 0);
        _dep(alice, 10e18);
        bytes memory s = _sig(alice, pkA, W, address(tok), bob, 1e18);
        vm.warp(block.timestamp + 3650 days);
        vm.prank(mallory);
        vm.expectRevert(TwinelockVault.NotOpen.selector);
        V.withdraw(address(tok), bob, 1e18, pkA, s);
        vm.prank(alice);
        V.withdraw(address(tok), bob, 1e18, pkA, s);
    }
}
