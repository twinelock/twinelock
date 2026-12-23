// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

interface IMLDSA87 {
    function verify(bytes calldata pk, bytes calldata m, bytes calldata signature, bytes calldata ctx)
        external
        view
        returns (bool);
}

/// @title TwinelockVault — tokens that move only with two keys.
/// @notice One contract, no bridge, no attestors. Moving tokens out of an account needs a transaction from its wallet
///         and an ML-DSA-87 (FIPS 204, level 5) signature over that exact action, both checked here.
///         Nobody else can move, freeze or delay a balance. The guardian can only set how much of a token may be
///         deposited; withdrawals cannot be paused.
contract TwinelockVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant NATIVE = address(0);
    uint256 public constant FEE_BPS = 25; // 0.25% on withdrawal, rounded up; deposits and transfers are free
    uint64 public constant MIN_RECOVERY = 30 days;
    uint64 public constant MAX_RECOVERY = 365 days;
    bytes public constant PQ_CONTEXT = "Twinelock/v1";
    bytes32 private constant ACTION = keccak256("Twinelock.Vault.Action.v1");

    enum Kind {
        Open,
        Transfer,
        Withdraw,
        Rotate,
        SetRecovery,
        AcceptRecovery,
        CancelRecovery,
        AcceptKey
    }

    struct Account {
        bytes32 pkHash; // keccak256 of the expanded ML-DSA-87 public key
        uint64 nonce;
        uint64 recoveryDelay; // 0 = a lost second key cannot be replaced
        uint64 recoveryAt; // 0 = none pending
        uint64 recoveryCount;
        bytes32 recoveryHash;
        bytes32 nextHash; // approved by both current keys, waiting for the new key to prove it is held
    }

    IMLDSA87 public immutable verifier;
    address public immutable guardian;
    address public immutable foundation;

    mapping(address => Account) public accounts;
    mapping(address => mapping(address => uint256)) public balanceOf; // owner => token => amount
    mapping(address => uint256) public total; // token => sum of all balances
    mapping(address => uint256) public cap; // token => most that may be held; 0 = deposits closed
    mapping(address => uint256) public fees; // token => collected, not yet sent to the foundation
    mapping(address => address[]) private _tokens;
    mapping(address => mapping(address => bool)) private _listed;

    event Opened(address indexed owner, bytes32 pkHash, uint64 recoveryDelay);
    event Deposited(address indexed token, address indexed from, address indexed owner, uint256 amount);
    event Transferred(address indexed token, address indexed from, address indexed to, uint256 amount);
    event Withdrawn(address indexed token, address indexed owner, address indexed to, uint256 received, uint256 fee);
    event KeyApproved(address indexed owner, bytes32 pkHash);
    event KeyChanged(address indexed owner, bytes32 pkHash);
    event RecoveryDelaySet(address indexed owner, uint64 delay);
    event RecoveryStarted(address indexed owner, bytes32 pkHash, uint64 readyAt);
    event RecoveryCancelled(address indexed owner);
    event CapSet(address indexed token, uint256 cap);
    event FeesSent(address indexed token, uint256 amount);

    error AlreadyOpen();
    error NotOpen();
    error OtherKey();
    error RecoveryPending();
    error KeyMismatch();
    error BadPQSignature();
    error BadRecoveryDelay();
    error NoRecovery();
    error TooEarly();
    error OverCap();
    error Insufficient();
    error ZeroAmount();
    error BadRecipient();
    error NativeMismatch();
    error NoNewKey();
    error Underfunded();
    error SendFailed();
    error NotGuardian();

    constructor(IMLDSA87 verifier_, address guardian_, address foundation_) {
        if (address(verifier_).code.length == 0 || guardian_ == address(0) || foundation_ == address(0)) {
            revert BadRecipient();
        }
        verifier = verifier_;
        guardian = guardian_;
        foundation = foundation_;
    }

    // ---------------- views ----------------

    /// @notice The 32 bytes the ML-DSA-87 key signs.
    function actionHash(
        address owner,
        uint64 nonce,
        Kind kind,
        address token,
        address to,
        uint256 amount,
        bytes32 extra
    ) public view returns (bytes32) {
        return keccak256(abi.encode(ACTION, block.chainid, address(this), owner, nonce, kind, token, to, amount, extra));
    }

    function feeOn(uint256 amount) public pure returns (uint256) {
        return Math.mulDiv(amount, FEE_BPS, 10_000, Math.Rounding.Ceil);
    }

    /// @notice Every token this account has ever held here, with its balance now.
    function holdings(address owner) external view returns (address[] memory tokens, uint256[] memory amounts) {
        tokens = _tokens[owner];
        amounts = new uint256[](tokens.length);
        for (uint256 i; i < tokens.length; ++i) amounts[i] = balanceOf[owner][tokens[i]];
    }

    // ---------------- account ----------------

    /// @notice Bind an ML-DSA-87 key to your wallet. `pk` is the expanded key; clients must derive it themselves from the
    ///         2,592-byte public key, because this contract cannot tell whether it was derived honestly.
    /// @param recoveryDelay 0, or 30 to 365 days: how long the wallet alone must wait to replace a lost second key.
    function open(bytes calldata pk, bytes calldata pqSig, uint64 recoveryDelay) external {
        Account storage a = accounts[msg.sender];
        if (a.pkHash != 0) revert AlreadyOpen();
        _checkDelay(recoveryDelay);
        bytes32 h = keccak256(pk);
        _requirePQ(pk, actionHash(msg.sender, 0, Kind.Open, address(0), address(0), recoveryDelay, h), pqSig);
        a.pkHash = h;
        a.nonce = 1;
        a.recoveryDelay = recoveryDelay;
        emit Opened(msg.sender, h, recoveryDelay);
    }

    /// @notice Replace the second key, step 1 of 2: the wallet and the current key approve the new one. The current key
    ///         stays in charge until step 2. Two steps, because two expanded keys do not fit in one transaction (a
    ///         sequencer may refuse more than 95,000 bytes). Any other two-key action drops the approval.
    function approveKey(bytes32 newPkHash, bytes calldata pk, bytes calldata pqSig) external {
        if (newPkHash == 0) revert NoNewKey();
        _authorize(Kind.Rotate, address(0), address(0), 0, newPkHash, pk, pqSig);
        accounts[msg.sender].nextHash = newPkHash;
        emit KeyApproved(msg.sender, newPkHash);
    }

    /// @notice Step 2 of 2: the new key proves it is held and takes over at once.
    function acceptKey(bytes calldata newPk, bytes calldata newSig) external {
        Account storage a = accounts[msg.sender];
        bytes32 nh = keccak256(newPk);
        if (a.nextHash == 0 || a.nextHash != nh) revert NoNewKey();
        _requirePQ(newPk, actionHash(msg.sender, a.nonce++, Kind.AcceptKey, address(0), address(0), 0, nh), newSig);
        a.nextHash = 0;
        a.pkHash = nh;
        if (a.recoveryAt != 0) _clearRecovery(msg.sender, a); // both keys had already chosen this one
        emit KeyChanged(msg.sender, nh);
    }

    function setRecoveryDelay(uint64 delay, bytes calldata pk, bytes calldata pqSig) external {
        _checkDelay(delay);
        _authorize(Kind.SetRecovery, address(0), address(0), delay, 0, pk, pqSig);
        accounts[msg.sender].recoveryDelay = delay;
        emit RecoveryDelaySet(msg.sender, delay);
    }

    /// @notice Lost the second key: name a new one with the wallet alone, then wait. Only if recovery was switched on
    ///         with both keys. The old key can cancel it at any time before it completes.
    function startRecovery(bytes calldata newPk, bytes calldata newSig) external {
        Account storage a = accounts[msg.sender];
        if (a.pkHash == 0) revert NotOpen();
        if (a.recoveryDelay == 0) revert NoRecovery();
        bytes32 nh = keccak256(newPk);
        uint64 n = ++a.recoveryCount;
        _requirePQ(
            newPk, actionHash(msg.sender, n, Kind.AcceptRecovery, address(0), address(0), 0, nh), newSig
        );
        a.recoveryHash = nh;
        a.recoveryAt = uint64(block.timestamp) + a.recoveryDelay;
        emit RecoveryStarted(msg.sender, nh, a.recoveryAt);
    }

    /// @notice The current second key alone cancels, from any wallet: the owner's own wallet may be the stolen part.
    function cancelRecovery(address owner, bytes calldata pk, bytes calldata pqSig) external {
        Account storage a = accounts[owner];
        if (a.recoveryAt == 0) revert NoRecovery();
        if (keccak256(pk) != a.pkHash) revert KeyMismatch();
        _requirePQ(
            pk,
            actionHash(owner, a.recoveryCount, Kind.CancelRecovery, address(0), address(0), 0, a.recoveryHash),
            pqSig
        );
        _clearRecovery(owner, a);
    }

    function finishRecovery(address owner) external {
        Account storage a = accounts[owner];
        if (a.recoveryAt == 0) revert NoRecovery();
        if (block.timestamp < a.recoveryAt) revert TooEarly();
        a.pkHash = a.recoveryHash;
        a.nextHash = 0;
        a.recoveryHash = 0;
        a.recoveryAt = 0;
        emit KeyChanged(owner, a.pkHash);
    }

    // ---------------- tokens ----------------

    /// @notice Deposit for `owner`. `pkHash` must be the key that account uses now, so a deposit cannot land behind a key
    ///         that a wallet thief registered, nor into an account whose key is being replaced.
    function deposit(address token, uint256 amount, address owner, bytes32 pkHash)
        external
        payable
        nonReentrant
        returns (uint256 received)
    {
        if (amount == 0) revert ZeroAmount();
        _requireKey(owner, pkHash);
        if (token == NATIVE) {
            if (msg.value != amount) revert NativeMismatch();
            received = amount;
        } else {
            if (msg.value != 0) revert NativeMismatch();
            uint256 before = IERC20(token).balanceOf(address(this));
            IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
            received = IERC20(token).balanceOf(address(this)) - before; // tokens that take a fee on transfer
            if (received == 0) revert ZeroAmount();
        }
        uint256 t = total[token] + received;
        if (t > cap[token]) revert OverCap();
        _requireKey(owner, pkHash); // again: a token may have called out in between
        total[token] = t;
        _credit(owner, token, received);
        emit Deposited(token, msg.sender, owner, received);
    }

    /// @notice Free, instant, between two Twinelock accounts. Both keys. `toPkHash` is the key the recipient had when you
    ///         signed; if it has changed since, or is being replaced, nothing moves.
    function transfer(
        address token,
        address to,
        uint256 amount,
        bytes32 toPkHash,
        bytes calldata pk,
        bytes calldata pqSig
    ) external nonReentrant {
        _requireKey(to, toPkHash);
        _authorize(Kind.Transfer, token, to, amount, toPkHash, pk, pqSig);
        _debit(token, amount);
        _credit(to, token, amount);
        emit Transferred(token, msg.sender, to, amount);
    }

    /// @notice Send tokens out to any address. Both keys. If the recipient cannot receive them, nothing changes.
    function withdraw(address token, address to, uint256 amount, bytes calldata pk, bytes calldata pqSig)
        external
        nonReentrant
        returns (uint256 received)
    {
        if (to == address(0) || to == address(this)) revert BadRecipient();
        _authorize(Kind.Withdraw, token, to, amount, 0, pk, pqSig);
        _debit(token, amount);
        total[token] -= amount;
        uint256 fee = feeOn(amount);
        received = amount - fee;
        if (received == 0) revert ZeroAmount();
        fees[token] += fee;
        emit Withdrawn(token, msg.sender, to, received, fee);
        _send(token, to, received);
    }

    /// @notice Anyone may trigger it; fees can only go to the foundation.
    function sendFees(address token) external nonReentrant {
        uint256 f = fees[token];
        if (f == 0) revert ZeroAmount();
        // if an issuer shrank what is held here, users come before fees
        uint256 held = token == NATIVE ? address(this).balance : IERC20(token).balanceOf(address(this));
        if (held < total[token] + f) revert Underfunded();
        fees[token] = 0;
        emit FeesSent(token, f);
        _send(token, foundation, f);
    }

    /// @notice The guardian's only power. It never touches what is already inside, or anyone's way out.
    function setCap(address token, uint256 newCap) external {
        if (msg.sender != guardian) revert NotGuardian();
        cap[token] = newCap;
        emit CapSet(token, newCap);
    }

    // ---------------- internals ----------------

    /// @dev Tokens only land in an account that is behind the expected key, with no replacement under way.
    function _requireKey(address owner, bytes32 pkHash) private view {
        Account storage a = accounts[owner];
        if (a.pkHash == 0) revert NotOpen();
        if (a.pkHash != pkHash) revert OtherKey();
        if (a.recoveryAt != 0) revert RecoveryPending();
    }

    function _checkDelay(uint64 d) private pure {
        if (d != 0 && (d < MIN_RECOVERY || d > MAX_RECOVERY)) revert BadRecoveryDelay();
    }

    function _clearRecovery(address owner, Account storage a) private {
        a.recoveryAt = 0;
        a.recoveryHash = 0;
        emit RecoveryCancelled(owner);
    }

    function _credit(address owner, address token, uint256 amount) private {
        if (!_listed[owner][token]) {
            _listed[owner][token] = true;
            _tokens[owner].push(token);
        }
        balanceOf[owner][token] += amount;
    }

    function _debit(address token, uint256 amount) private {
        if (amount == 0) revert ZeroAmount();
        uint256 b = balanceOf[msg.sender][token];
        if (b < amount) revert Insufficient();
        unchecked {
            balanceOf[msg.sender][token] = b - amount;
        }
    }

    function _authorize(
        Kind kind,
        address token,
        address to,
        uint256 amount,
        bytes32 extra,
        bytes calldata pk,
        bytes calldata pqSig
    ) private {
        Account storage a = accounts[msg.sender];
        if (a.pkHash == 0) revert NotOpen();
        if (keccak256(pk) != a.pkHash) revert KeyMismatch();
        _requirePQ(pk, actionHash(msg.sender, a.nonce++, kind, token, to, amount, extra), pqSig);
        if (a.nextHash != 0) a.nextHash = 0;
        if (a.recoveryAt != 0) _clearRecovery(msg.sender, a); // the second key is clearly not lost
    }

    function _requirePQ(bytes calldata pk, bytes32 h, bytes calldata pqSig) private view {
        try verifier.verify(pk, abi.encodePacked(h), pqSig, PQ_CONTEXT) returns (bool ok) {
            if (ok) return;
        } catch {}
        revert BadPQSignature();
    }

    function _send(address token, address to, uint256 amount) private {
        if (token == NATIVE) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert SendFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }
}
