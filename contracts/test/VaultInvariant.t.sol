// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {TwinelockVault, IMLDSA87} from "../src/TwinelockVault.sol";
import {MockMLDSA87, TestToken, FeeOnTransferToken} from "./mocks/Mocks.sol";

/// Plays random users and a thief against the vault while keeping its own books.
contract VaultHandler is Test {
    TwinelockVault public V;
    MockMLDSA87 pqv;
    address[3] public toks; // ETH, plain, 2% burned per transfer
    address[3] public who;
    mapping(address => bytes) key; // what each owner's second key should be, by our books
    mapping(address => uint64) delay;
    mapping(address => bytes) pending;
    mapping(address => uint256) readyAt;
    mapping(address => bytes) next;
    mapping(address => mapping(address => uint256)) public book;
    uint256 seq;
    uint256 public breaches;
    mapping(bytes32 => uint256) public did;

    constructor(TwinelockVault v, MockMLDSA87 p, address a, address b) {
        V = v;
        pqv = p;
        toks = [address(0), a, b];
        who = [address(0xA1), address(0xA2), address(0xA3)];
    }

    receive() external payable {}

    function _sig(bytes memory pk, bytes32 h) internal view returns (bytes memory) {
        return pqv.sigFor(pk, abi.encodePacked(h));
    }

    function _nonce(address o) internal view returns (uint64 n) {
        (, n,,,,,) = V.accounts(o);
    }

    function _newKey() internal returns (bytes memory) {
        return abi.encodePacked("key", ++seq);
    }

    function open(uint256 w, bool rec) external {
        address o = who[w % 3];
        if (key[o].length != 0) return;
        bytes memory k = _newKey();
        uint64 d = rec ? 30 days : 0;
        bytes memory s = _sig(k, V.actionHash(o, 0, TwinelockVault.Kind.Open, address(0), address(0), d, keccak256(k)));
        vm.prank(o);
        V.open(k, s, d);
        key[o] = k;
        delay[o] = d;
        did["open"]++;
    }

    function deposit(uint256 w, uint256 t, uint256 amt) external {
        address o = who[w % 3];
        address tk = toks[t % 3];
        amt = bound(amt, 1, 1e24);
        if (key[o].length == 0 || readyAt[o] != 0) return;
        uint256 got = amt;
        vm.deal(o, amt);
        if (tk != address(0)) {
            TestToken(tk).mint(o, amt);
            vm.prank(o);
            TestToken(tk).approve(address(V), amt);
            if (tk == toks[2]) got = amt - amt / 50;
        }
        vm.prank(o);
        V.deposit{value: tk == address(0) ? amt : 0}(tk, amt, o, keccak256(key[o]));
        book[o][tk] += got;
        did["deposit"]++;
    }

    function transfer(uint256 w, uint256 x, uint256 t, uint256 amt) external {
        (address o, address to, address tk) = (who[w % 3], who[x % 3], toks[t % 3]);
        if (key[o].length == 0 || key[to].length == 0 || readyAt[to] != 0 || book[o][tk] == 0) return;
        amt = bound(amt, 1, book[o][tk]);
        bytes32 k = keccak256(key[to]);
        bytes memory s = _sig(key[o], V.actionHash(o, _nonce(o), TwinelockVault.Kind.Transfer, tk, to, amt, k));
        vm.prank(o);
        V.transfer(tk, to, amt, k, key[o], s);
        book[o][tk] -= amt;
        book[to][tk] += amt;
        readyAt[o] = 0;
        delete next[o];
        did["transfer"]++;
    }

    function withdraw(uint256 w, uint256 t, uint256 amt) external {
        (address o, address tk) = (who[w % 3], toks[t % 3]);
        if (key[o].length == 0 || book[o][tk] < 2) return;
        amt = bound(amt, 2, book[o][tk]);
        bytes memory s = _sig(key[o], V.actionHash(o, _nonce(o), TwinelockVault.Kind.Withdraw, tk, address(0xD00D), amt, 0));
        vm.prank(o);
        V.withdraw(tk, address(0xD00D), amt, key[o], s);
        book[o][tk] -= amt;
        readyAt[o] = 0;
        delete next[o];
        // the same signature again must fail
        vm.prank(o);
        try V.withdraw(tk, address(0xD00D), amt, key[o], s) {
            breaches++;
        } catch {}
        did["withdraw"]++;
    }

    function approveKey(uint256 w) external {
        address o = who[w % 3];
        if (key[o].length == 0) return;
        bytes memory k = _newKey();
        bytes32 h = V.actionHash(o, _nonce(o), TwinelockVault.Kind.Rotate, address(0), address(0), 0, keccak256(k));
        bytes memory s = _sig(key[o], h);
        vm.prank(o);
        V.approveKey(keccak256(k), key[o], s);
        next[o] = k;
        readyAt[o] = 0;
        did["approveKey"]++;
    }

    /// Works only while an approval stands; otherwise a made-up key must be refused.
    function acceptKey(uint256 w) external {
        address o = who[w % 3];
        bool good = next[o].length != 0;
        bytes memory k = good ? next[o] : _newKey();
        bytes memory s =
            _sig(k, V.actionHash(o, _nonce(o), TwinelockVault.Kind.AcceptKey, address(0), address(0), 0, keccak256(k)));
        vm.prank(o);
        try V.acceptKey(k, s) {
            if (!good) breaches++;
            key[o] = k;
            delete next[o];
            readyAt[o] = 0;
            did["acceptKey"]++;
        } catch {
            if (good) breaches++;
        }
    }

    function startRecovery(uint256 w) external {
        address o = who[w % 3];
        if (delay[o] == 0) return;
        bytes memory k = _newKey();
        (,,,, uint64 c,,) = V.accounts(o);
        bytes memory s = _sig(k, V.actionHash(o, c + 1, TwinelockVault.Kind.AcceptRecovery, address(0), address(0), 0, keccak256(k)));
        vm.prank(o);
        V.startRecovery(k, s);
        pending[o] = k;
        readyAt[o] = block.timestamp + delay[o];
        did["startRecovery"]++;
    }

    function finishRecovery(uint256 w) external {
        address o = who[w % 3];
        try V.finishRecovery(o) {
            if (readyAt[o] == 0 || block.timestamp < readyAt[o]) breaches++;
            key[o] = pending[o];
            delete next[o];
            readyAt[o] = 0;
            did["finishRecovery"]++;
        } catch {
            if (readyAt[o] != 0 && block.timestamp >= readyAt[o]) breaches++;
        }
    }

    function cancelRecovery(uint256 w) external {
        address o = who[w % 3];
        if (readyAt[o] == 0) return;
        (,,,, uint64 c,,) = V.accounts(o);
        bytes memory s =
            _sig(key[o], V.actionHash(o, c, TwinelockVault.Kind.CancelRecovery, address(0), address(0), 0, keccak256(pending[o])));
        V.cancelRecovery(o, key[o], s);
        readyAt[o] = 0;
        did["cancelRecovery"]++;
    }

    function skipTime(uint256 s) external {
        vm.warp(block.timestamp + bound(s, 1 hours, 20 days));
    }

    function sendFees(uint256 t) external {
        try V.sendFees(toks[t % 3]) {
            did["sendFees"]++;
        } catch {}
    }

    /// Thief holds the wallet, or the second key, never both.
    function steal(uint256 w, uint256 t, bool haveWallet) external {
        (address o, address tk) = (who[w % 3], toks[t % 3]);
        uint256 a = book[o][tk];
        if (key[o].length == 0 || a < 2) return;
        address evil = address(0xBAD);
        bytes32 h = V.actionHash(o, _nonce(o), TwinelockVault.Kind.Withdraw, tk, evil, a, 0);
        bytes memory s = _sig(haveWallet ? bytes("evil") : key[o], h);
        vm.prank(haveWallet ? o : evil);
        try V.withdraw(tk, evil, a, key[o], s) {
            breaches++;
        } catch {}
        vm.prank(haveWallet ? o : evil);
        try V.withdraw(tk, evil, a, "evil", s) {
            breaches++;
        } catch {}
        did["steal"]++;
    }

    function keyOf(address o) external view returns (bytes32) {
        return key[o].length == 0 ? bytes32(0) : keccak256(key[o]);
    }
}

contract VaultInvariantTest is Test {
    TwinelockVault V;
    VaultHandler H;
    address foundation = address(0xF00D);

    function setUp() public {
        MockMLDSA87 p = new MockMLDSA87();
        V = new TwinelockVault(IMLDSA87(address(p)), address(this), foundation);
        address a = address(new TestToken());
        address b = address(new FeeOnTransferToken());
        V.setCap(address(0), type(uint128).max);
        V.setCap(a, type(uint128).max);
        V.setCap(b, type(uint128).max);
        H = new VaultHandler(V, p, a, b);
        targetContract(address(H));
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 120
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_booksMatch() public view {
        assertEq(H.breaches(), 0, "breach");
        for (uint256 t; t < 3; ++t) {
            address tk = H.toks(t);
            uint256 sum;
            for (uint256 i; i < 3; ++i) {
                address o = H.who(i);
                assertEq(V.balanceOf(o, tk), H.book(o, tk), "balance moved without both keys");
                sum += V.balanceOf(o, tk);
            }
            assertEq(sum, V.total(tk), "total");
            uint256 held = tk == address(0) ? address(V).balance : TestToken(tk).balanceOf(address(V));
            assertEq(held, sum + V.fees(tk), "backing");
        }
        for (uint256 i; i < 3; ++i) {
            (bytes32 h,,,,,,) = V.accounts(H.who(i));
            assertEq(h, H.keyOf(H.who(i)), "key");
        }
    }

    /// Without this, an idle handler would pass everything.
    function afterInvariant() public view {
        assertGt(H.did("open"), 0);
    }
}
