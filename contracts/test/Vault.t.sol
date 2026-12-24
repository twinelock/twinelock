// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {TwinelockVault, IMLDSA87} from "../src/TwinelockVault.sol";
import {MockMLDSA87, TestToken, FeeOnTransferToken} from "./mocks/Mocks.sol";

contract Rejects {}

/// A signature checker that crashes instead of answering.
contract Crashes {
    function verify(bytes calldata, bytes calldata, bytes calldata, bytes calldata) external pure returns (bool) {
        revert("broken");
    }
}

contract Reenter {
    TwinelockVault v;
    bool public tried;
    bool public got;

    constructor(TwinelockVault v_) {
        v = v_;
    }

    receive() external payable {
        tried = true;
        (got,) = address(v).call(abi.encodeCall(v.sendFees, (address(0))));
    }
}

contract VaultTest is Test {
    TwinelockVault V;
    MockMLDSA87 pqv;
    TestToken tok;
    address guardian = address(0x60A2D);
    address foundation = address(0xF00D);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address mallory = address(0xBAD);
    bytes pkA = "alice-key";
    bytes pkB = "bob-key";
    bytes pkM = "mallory-key";
    address constant N = address(0);
    TwinelockVault.Kind constant T = TwinelockVault.Kind.Transfer;
    TwinelockVault.Kind constant W = TwinelockVault.Kind.Withdraw;

    function setUp() public {
        pqv = new MockMLDSA87();
        V = new TwinelockVault(IMLDSA87(address(pqv)), guardian, foundation);
        tok = new TestToken();
        vm.startPrank(guardian);
        V.setCap(address(tok), 1e30);
        V.setCap(N, 1e30);
        vm.stopPrank();
    }

    function _s(bytes memory pk, bytes32 h) internal view returns (bytes memory) {
        return pqv.sigFor(pk, abi.encodePacked(h));
    }

    function _nonce(address o) internal view returns (uint64 n) {
        (, n,,,,,) = V.accounts(o);
    }

    function _pk(address o) internal view returns (bytes32 h) {
        (h,,,,,,) = V.accounts(o);
    }

    function _open(address o, bytes memory pk, uint64 delay) internal {
        bytes memory s = _s(pk, V.actionHash(o, 0, TwinelockVault.Kind.Open, N, N, delay, keccak256(pk)));
        vm.prank(o);
        V.open(pk, s, delay);
    }

    function _dep(address o, uint256 amt) internal {
        bytes32 h = _pk(o);
        tok.mint(o, amt);
        vm.startPrank(o);
        tok.approve(address(V), amt);
        V.deposit(address(tok), amt, o, h);
        vm.stopPrank();
    }

    function _sig(address o, bytes memory pk, TwinelockVault.Kind k, address token, address to, uint256 amt)
        internal
        view
        returns (bytes memory)
    {
        return _s(pk, V.actionHash(o, _nonce(o), k, token, to, amt, k == T ? _pk(to) : bytes32(0)));
    }

    function _wd(address o, bytes memory pk, address token, address to, uint256 amt) internal {
        bytes memory s = _sig(o, pk, W, token, to, amt);
        vm.prank(o);
        V.withdraw(token, to, amt, pk, s);
    }

    function _solvent() internal view {
        assertEq(tok.balanceOf(address(V)), V.total(address(tok)) + V.fees(address(tok)));
        assertEq(
            V.total(address(tok)), V.balanceOf(alice, address(tok)) + V.balanceOf(bob, address(tok))
        );
    }

    function test_fullPath() public {
        _open(alice, pkA, 0);
        _open(bob, pkB, 0);
        _dep(alice, 1000e18);
        assertEq(V.balanceOf(alice, address(tok)), 1000e18); // no deposit fee
        bytes memory s = _sig(alice, pkA, T, address(tok), bob, 400e18);
        bytes32 rk = _pk(bob);
        vm.prank(alice);
        V.transfer(address(tok), bob, 400e18, rk, pkA, s);
        _wd(bob, pkB, address(tok), mallory, 400e18);
        assertEq(tok.balanceOf(mallory), 399e18); // 0.25%
        _solvent();
        V.sendFees(address(tok));
        assertEq(tok.balanceOf(foundation), 1e18);
        _solvent();
        (address[] memory ts, uint256[] memory am) = V.holdings(alice);
        assertEq(ts.length, 1);
        assertEq(am[0], 600e18);
    }

    function test_walletAloneMovesNothing() public {
        _open(alice, pkA, 0);
        _dep(alice, 10e18);
        bytes memory s = _sig(alice, pkM, W, address(tok), mallory, 1e18);
        vm.startPrank(alice);
        vm.expectRevert(TwinelockVault.BadPQSignature.selector);
        V.withdraw(address(tok), mallory, 1e18, pkA, s);
        vm.expectRevert(TwinelockVault.KeyMismatch.selector);
        V.withdraw(address(tok), mallory, 1e18, pkM, s);
        vm.expectRevert(TwinelockVault.NoRecovery.selector); // recovery was not switched on
        V.startRecovery(pkM, s);
        vm.stopPrank();
    }

    function test_pqKeyAloneMovesNothing() public {
        _open(alice, pkA, 0);
        _open(mallory, pkM, 0);
        _dep(alice, 10e18);
        bytes memory s = _sig(alice, pkA, W, address(tok), mallory, 1e18);
        vm.prank(mallory);
        vm.expectRevert(TwinelockVault.KeyMismatch.selector);
        V.withdraw(address(tok), mallory, 1e18, pkA, s);
    }

    function testFuzz_signatureBoundToEveryField(uint8 f) public {
        _open(alice, pkA, 0);
        _open(bob, pkB, 0);
        _dep(alice, 10e18);
        address tk = address(tok);
        bytes32 h;
        f = f % 7;
        if (f == 0) h = V.actionHash(alice, 2, W, tk, bob, 1e18, 0);
        else if (f == 1) h = V.actionHash(alice, 1, T, tk, bob, 1e18, 0);
        else if (f == 2) h = V.actionHash(alice, 1, W, N, bob, 1e18, 0);
        else if (f == 3) h = V.actionHash(alice, 1, W, tk, mallory, 1e18, 0);
        else if (f == 4) h = V.actionHash(alice, 1, W, tk, bob, 2e18, 0);
        else if (f == 5) h = V.actionHash(bob, 1, W, tk, bob, 1e18, 0);
        else h = new TwinelockVault(IMLDSA87(address(pqv)), guardian, foundation).actionHash(alice, 1, W, tk, bob, 1e18, 0);
        bytes memory s = _s(pkA, h);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.BadPQSignature.selector);
        V.withdraw(tk, bob, 1e18, pkA, s);
    }

    function test_noReplay_noOtherChain() public {
        _open(alice, pkA, 0);
        _dep(alice, 10e18);
        bytes memory s = _sig(alice, pkA, W, address(tok), bob, 1e18);
        uint256 snap = vm.snapshotState();
        vm.chainId(1);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.BadPQSignature.selector);
        V.withdraw(address(tok), bob, 1e18, pkA, s);
        vm.revertToState(snap);
        vm.startPrank(alice);
        V.withdraw(address(tok), bob, 1e18, pkA, s);
        vm.expectRevert(TwinelockVault.BadPQSignature.selector);
        V.withdraw(address(tok), bob, 1e18, pkA, s);
        vm.stopPrank();
    }

    /// A thief who opens the account first gets nothing: the deposit names the owner's own key.
    function test_depositRefusedBehindAnotherKey() public {
        _open(alice, pkM, 0);
        tok.mint(alice, 1e18);
        vm.startPrank(alice);
        tok.approve(address(V), 1e18);
        vm.expectRevert(TwinelockVault.OtherKey.selector);
        V.deposit(address(tok), 1e18, alice, keccak256(pkA));
        vm.expectRevert(TwinelockVault.NotOpen.selector);
        V.deposit(address(tok), 1e18, bob, keccak256(pkB));
        vm.stopPrank();
    }

    function test_unreceivableRecipient_changesNothing() public {
        _open(alice, pkA, 0);
        bytes32 h = _pk(alice);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        V.deposit{value: 1 ether}(N, 1 ether, alice, h);
        address no = address(new Rejects());
        bytes memory s = _sig(alice, pkA, W, N, no, 1 ether);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.SendFailed.selector);
        V.withdraw(N, no, 1 ether, pkA, s);
        assertEq(V.balanceOf(alice, N), 1 ether);
        _wd(alice, pkA, N, bob, 1 ether);
        assertEq(bob.balance, 0.9975 ether);
        assertEq(address(V).balance, V.fees(N));
    }

    function test_reentrancyBlocked() public {
        _open(alice, pkA, 0);
        bytes32 h = _pk(alice);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        V.deposit{value: 1 ether}(N, 1 ether, alice, h);
        Reenter r = new Reenter(V);
        _wd(alice, pkA, N, address(r), 0.5 ether);
        assertTrue(r.tried());
        assertFalse(r.got());
    }

    function test_guardian_onlyCapsDeposits() public {
        _open(alice, pkA, 0);
        _dep(alice, 10e18);
        vm.prank(mallory);
        vm.expectRevert(TwinelockVault.NotGuardian.selector);
        V.setCap(address(tok), 0);
        vm.prank(guardian);
        V.setCap(address(tok), 0);
        tok.mint(alice, 1);
        vm.startPrank(alice);
        tok.approve(address(V), 1);
        vm.expectRevert(TwinelockVault.OverCap.selector);
        V.deposit(address(tok), 1, alice, keccak256(pkA));
        vm.stopPrank();
        _wd(alice, pkA, address(tok), alice, 10e18); // the way out stays open
        assertEq(V.total(address(tok)), 0);
    }

    function test_feeOnTransferToken_creditsWhatArrived() public {
        FeeOnTransferToken f = new FeeOnTransferToken();
        vm.prank(guardian);
        V.setCap(address(f), 1e30);
        _open(alice, pkA, 0);
        f.mint(alice, 100e18);
        vm.startPrank(alice);
        f.approve(address(V), 100e18);
        V.deposit(address(f), 100e18, alice, keccak256(pkA));
        vm.stopPrank();
        assertEq(V.balanceOf(alice, address(f)), 98e18);
        assertEq(f.balanceOf(address(V)), 98e18);
    }

    function test_nativeMismatch() public {
        _open(alice, pkA, 0);
        vm.deal(alice, 2 ether);
        vm.startPrank(alice);
        vm.expectRevert(TwinelockVault.NativeMismatch.selector);
        V.deposit{value: 1 ether}(N, 2 ether, alice, keccak256(pkA));
        vm.expectRevert(TwinelockVault.NativeMismatch.selector);
        V.deposit{value: 1 ether}(address(tok), 1, alice, keccak256(pkA));
        vm.stopPrank();
    }

    function test_rotate_needsAllThree() public {
        _open(alice, pkA, 0);
        bytes32 h = V.actionHash(alice, 1, TwinelockVault.Kind.Rotate, N, N, 0, keccak256(pkB));
        bytes memory a = _s(pkA, h);
        bytes memory b = _s(pkB, h);
        bytes32 h2 = V.actionHash(alice, 2, TwinelockVault.Kind.AcceptKey, N, N, 0, keccak256(pkB));
        bytes memory a2 = _s(pkA, h2);
        bytes memory b2 = _s(pkB, h2);
        vm.startPrank(alice);
        vm.expectRevert(TwinelockVault.NoNewKey.selector); // nothing approved yet
        V.acceptKey(pkB, b2);
        vm.expectRevert(TwinelockVault.BadPQSignature.selector);
        V.approveKey(keccak256(pkB), pkA, b);
        V.approveKey(keccak256(pkB), pkA, a);
        assertEq(_pk(alice), keccak256(pkA)); // the old key stays in charge between the steps
        vm.expectRevert(TwinelockVault.BadPQSignature.selector);
        V.acceptKey(pkB, a2);
        vm.expectRevert(TwinelockVault.NoNewKey.selector);
        V.acceptKey(pkM, b2);
        vm.stopPrank();
        vm.prank(mallory);
        vm.expectRevert(TwinelockVault.NoNewKey.selector);
        V.acceptKey(pkB, b2);
        vm.startPrank(alice);
        V.acceptKey(pkB, b2);
        vm.expectRevert(TwinelockVault.NoNewKey.selector); // once
        V.acceptKey(pkB, b2);
        vm.stopPrank();
        assertEq(_pk(alice), keccak256(pkB));
    }

    function _approve(address o, bytes memory cur, bytes memory next) internal {
        bytes memory s = _s(cur, V.actionHash(o, _nonce(o), TwinelockVault.Kind.Rotate, N, N, 0, keccak256(next)));
        vm.prank(o);
        V.approveKey(keccak256(next), cur, s);
    }

    function test_approvedKey_droppedByAnyOtherAction() public {
        _open(alice, pkA, 0);
        _dep(alice, 10e18);
        _approve(alice, pkA, pkB);
        _wd(alice, pkA, address(tok), bob, 1e18);
        bytes memory s = _s(pkB, V.actionHash(alice, _nonce(alice), TwinelockVault.Kind.AcceptKey, N, N, 0, keccak256(pkB)));
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.NoNewKey.selector);
        V.acceptKey(pkB, s);
    }

    /// A wallet thief starting a replacement in between cannot stop it, and it ends the thief's attempt.
    function test_approvedKey_winsOverPendingReplacement() public {
        _open(alice, pkA, 30 days);
        _approve(alice, pkA, pkB);
        bytes memory m = _s(pkM, V.actionHash(alice, 1, TwinelockVault.Kind.AcceptRecovery, N, N, 0, keccak256(pkM)));
        bytes memory s = _s(pkB, V.actionHash(alice, _nonce(alice), TwinelockVault.Kind.AcceptKey, N, N, 0, keccak256(pkB)));
        vm.startPrank(alice);
        V.startRecovery(pkM, m);
        V.acceptKey(pkB, s);
        vm.stopPrank();
        vm.warp(block.timestamp + 31 days);
        vm.expectRevert(TwinelockVault.NoRecovery.selector);
        V.finishRecovery(alice);
        assertEq(_pk(alice), keccak256(pkB));
    }

    function test_transferRefusedWhenRecipientKeyChanged() public {
        _open(alice, pkA, 0);
        _open(bob, pkB, 30 days);
        _dep(alice, 10e18);
        bytes32 k = _pk(bob);
        bytes memory s = _sig(alice, pkA, T, address(tok), bob, 1e18);
        vm.startPrank(alice);
        vm.expectRevert(TwinelockVault.OtherKey.selector);
        V.transfer(address(tok), bob, 1e18, keccak256(pkM), pkA, s);
        vm.stopPrank();
        bytes memory acc =
            _s(pkM, V.actionHash(bob, 1, TwinelockVault.Kind.AcceptRecovery, N, N, 0, keccak256(pkM)));
        vm.prank(bob);
        V.startRecovery(pkM, acc);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.RecoveryPending.selector);
        V.transfer(address(tok), bob, 1e18, k, pkA, s);
        tok.mint(alice, 1);
        vm.startPrank(alice);
        tok.approve(address(V), 1);
        vm.expectRevert(TwinelockVault.RecoveryPending.selector);
        V.deposit(address(tok), 1, bob, k);
        vm.stopPrank();
        vm.warp(vm.getBlockTimestamp() + 31 days);
        V.finishRecovery(bob);
        vm.startPrank(alice);
        vm.expectRevert(TwinelockVault.OtherKey.selector);
        V.transfer(address(tok), bob, 1e18, k, pkA, s);
        // a signature made for the old key cannot be used with the new one either
        vm.expectRevert(TwinelockVault.BadPQSignature.selector);
        V.transfer(address(tok), bob, 1e18, keccak256(pkM), pkA, s);
        vm.stopPrank();
    }

    // ---- recovery ----
    function _startRec(bytes memory pk, uint64 n) internal {
        bytes memory s = _s(pk, V.actionHash(alice, n, TwinelockVault.Kind.AcceptRecovery, N, N, 0, keccak256(pk)));
        vm.prank(alice);
        V.startRecovery(pk, s);
    }

    function test_recovery_waitsThenReplaces() public {
        _open(alice, pkA, 30 days);
        _dep(alice, 10e18);
        uint256 t0 = vm.getBlockTimestamp();
        _startRec(pkB, 1);
        vm.warp(t0 + 30 days - 1);
        vm.expectRevert(TwinelockVault.TooEarly.selector);
        V.finishRecovery(alice);
        vm.warp(t0 + 30 days);
        V.finishRecovery(alice);
        _wd(alice, pkB, address(tok), alice, 10e18);
        vm.expectRevert(TwinelockVault.NoRecovery.selector);
        V.finishRecovery(alice);
    }

    function test_recovery_cancelledByOldKeyFromAnyWallet_notReplayable() public {
        _open(alice, pkA, 30 days);
        uint256 t0 = vm.getBlockTimestamp();
        _startRec(pkM, 1);
        bytes memory c =
            _s(pkA, V.actionHash(alice, 1, TwinelockVault.Kind.CancelRecovery, N, N, 0, keccak256(pkM)));
        vm.expectRevert(TwinelockVault.KeyMismatch.selector);
        V.cancelRecovery(alice, pkM, c);
        vm.prank(bob);
        V.cancelRecovery(alice, pkA, c);
        _startRec(pkM, 2);
        vm.expectRevert(TwinelockVault.BadPQSignature.selector);
        V.cancelRecovery(alice, pkA, c);
        vm.warp(t0 + 31 days);
        V.finishRecovery(alice); // nobody cancelled the second one
        assertEq(_pk(alice), keccak256(pkM));
    }

    function test_recovery_anyTwoKeyActionCancels() public {
        _open(alice, pkA, 30 days);
        _dep(alice, 10e18);
        _startRec(pkM, 1);
        _wd(alice, pkA, address(tok), bob, 1e18);
        vm.expectRevert(TwinelockVault.NoRecovery.selector);
        V.finishRecovery(alice);
    }

    function test_recovery_restartResetsTheClock_andDelayNeedsBothKeys() public {
        _open(alice, pkA, 30 days);
        uint256 t0 = vm.getBlockTimestamp();
        _startRec(pkB, 1);
        vm.warp(t0 + 29 days);
        _startRec(pkM, 2);
        vm.warp(t0 + 31 days);
        vm.expectRevert(TwinelockVault.TooEarly.selector);
        V.finishRecovery(alice);
        bytes memory s =
            _s(pkA, V.actionHash(alice, 1, TwinelockVault.Kind.SetRecovery, N, N, 0, 0));
        bytes memory bad =
            _s(pkM, V.actionHash(alice, 1, TwinelockVault.Kind.SetRecovery, N, N, 0, 0));
        vm.startPrank(alice);
        vm.expectRevert(TwinelockVault.BadRecoveryDelay.selector);
        V.setRecoveryDelay(1 days, pkA, s);
        vm.expectRevert(TwinelockVault.BadPQSignature.selector);
        V.setRecoveryDelay(0, pkA, bad);
        V.setRecoveryDelay(0, pkA, s); // switches it off and drops the pending one
        vm.expectRevert(TwinelockVault.NoRecovery.selector);
        V.startRecovery(pkM, bad);
        vm.stopPrank();
    }

    function testFuzz_solvent(uint96 a, uint96 b, uint96 t, uint96 w) public {
        _open(alice, pkA, 0);
        _open(bob, pkB, 0);
        _dep(alice, uint256(a) + 2);
        _dep(bob, uint256(b) + 2);
        uint256 x = bound(t, 1, V.balanceOf(alice, address(tok)));
        bytes memory s = _sig(alice, pkA, T, address(tok), bob, x);
        bytes32 rk = _pk(bob);
        vm.prank(alice);
        V.transfer(address(tok), bob, x, rk, pkA, s);
        _wd(bob, pkB, address(tok), mallory, bound(w, 2, V.balanceOf(bob, address(tok))));
        _solvent();
    }

    function test_selfTransferKeepsBalance() public {
        _open(alice, pkA, 0);
        _dep(alice, 5e18);
        bytes memory s = _sig(alice, pkA, T, address(tok), alice, 5e18);
        bytes32 rk = _pk(alice);
        vm.prank(alice);
        V.transfer(address(tok), alice, 5e18, rk, pkA, s);
        assertEq(V.balanceOf(alice, address(tok)), 5e18);
    }

    // ---------------- rules found unguarded by scripts/mutate-vault.mjs ----------------

    /// The vault holds plenty, but it is Bob's: Alice cannot send or withdraw more than her own balance.
    function test_cannotSpendMoreThanYourOwnBalance() public {
        _open(alice, pkA, 0);
        _open(bob, pkB, 0);
        _dep(alice, 1e18);
        _dep(bob, 100e18);
        bytes memory s = _sig(alice, pkA, W, address(tok), alice, 1e18 + 1);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.Insufficient.selector);
        V.withdraw(address(tok), alice, 1e18 + 1, pkA, s);
        s = _sig(alice, pkA, T, address(tok), bob, 50e18);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.Insufficient.selector);
        V.transfer(address(tok), bob, 50e18, keccak256(pkB), pkA, s);
        assertEq(V.balanceOf(bob, address(tok)), 100e18);
        _solvent();
    }

    function test_capIsReachableAndExact() public {
        _open(alice, pkA, 0);
        vm.prank(guardian);
        V.setCap(N, 1 ether);
        vm.deal(alice, 3 ether);
        vm.startPrank(alice);
        V.deposit{value: 1 ether}(N, 1 ether, alice, keccak256(pkA));
        vm.expectRevert(TwinelockVault.OverCap.selector);
        V.deposit{value: 1}(N, 1, alice, keccak256(pkA));
        vm.stopPrank();
    }

    function test_crashingCheckerNeverPasses() public {
        TwinelockVault v = new TwinelockVault(IMLDSA87(address(new Crashes())), guardian, foundation);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.BadPQSignature.selector);
        v.open(pkA, new bytes(4627), 0);
    }

    function test_zeroAmounts() public {
        _open(alice, pkA, 0);
        _open(bob, pkB, 0);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.ZeroAmount.selector);
        V.deposit(N, 0, alice, keccak256(pkA));
        bytes memory s = _sig(alice, pkA, T, address(tok), bob, 0);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.ZeroAmount.selector);
        V.transfer(address(tok), bob, 0, keccak256(pkB), pkA, s);
    }

    /// The key is checked before the token is touched: no approval is given here, so the token would fail differently.
    function test_wrongKeyRefusedBeforeAnyTokenMoves() public {
        _open(alice, pkA, 0);
        tok.mint(alice, 1e18);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.OtherKey.selector);
        V.deposit(address(tok), 1e18, alice, keccak256(pkM));
    }

    function test_feeRoundsUp() public {
        assertEq(V.feeOn(1), 1);
        assertEq(V.feeOn(400), 1);
        assertEq(V.feeOn(401), 2);
        _open(alice, pkA, 0);
        _dep(alice, 1);
        bytes memory s = _sig(alice, pkA, W, address(tok), alice, 1);
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.ZeroAmount.selector); // all of it would be fee
        V.withdraw(address(tok), alice, 1, pkA, s);
    }

    function test_withdrawToNobodyOrTheVaultRefused() public {
        _open(alice, pkA, 0);
        _dep(alice, 5e18);
        address[2] memory bad = [address(0), address(V)];
        for (uint256 i; i < 2; ++i) {
            bytes memory s = _sig(alice, pkA, W, address(tok), bad[i], 1e18);
            vm.prank(alice);
            vm.expectRevert(TwinelockVault.BadRecipient.selector);
            V.withdraw(address(tok), bad[i], 1e18, pkA, s);
        }
    }

    /// A stolen wallet cannot simply open the account again with a key of its own.
    function test_openOnlyOnce() public {
        _open(alice, pkA, 0);
        _dep(alice, 5e18);
        bytes memory s = _s(pkM, V.actionHash(alice, 0, TwinelockVault.Kind.Open, N, N, 0, keccak256(pkM)));
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.AlreadyOpen.selector);
        V.open(pkM, s, 0);
        assertEq(_pk(alice), keccak256(pkA));
    }

    function test_acceptKeyUsesUpItsNumber() public {
        _open(alice, pkA, 0);
        _approve(alice, pkA, pkB);
        uint64 n = _nonce(alice);
        bytes memory s = _s(pkB, V.actionHash(alice, n, TwinelockVault.Kind.AcceptKey, N, N, 0, keccak256(pkB)));
        vm.prank(alice);
        V.acceptKey(pkB, s);
        assertEq(_nonce(alice), n + 1);
    }

    /// A key the old second key had approved is void once a replacement has finished.
    function test_finishedRecoveryDropsApprovedKey() public {
        _open(alice, pkA, 30 days);
        _approve(alice, pkA, pkM);
        _startRec(pkB, 1);
        vm.warp(vm.getBlockTimestamp() + 30 days);
        V.finishRecovery(alice);
        bytes memory s =
            _s(pkM, V.actionHash(alice, _nonce(alice), TwinelockVault.Kind.AcceptKey, N, N, 0, keccak256(pkM)));
        vm.prank(alice);
        vm.expectRevert(TwinelockVault.NoNewKey.selector);
        V.acceptKey(pkM, s);
        assertEq(_pk(alice), keccak256(pkB));
    }
}
