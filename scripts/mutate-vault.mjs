// Do the tests notice when the vault is broken? Each line below removes or bends one rule of the contract; a test must fail for every one.
// Works on copies in a temporary folder, never on the source. node scripts/mutate-vault.mjs [3,7,18]   (all of them: about ten minutes; needs forge)
import { execFile } from 'node:child_process'; import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, resolve } from 'node:path';
const C = resolve('contracts'), SRC = readFileSync(join(C, 'src/TwinelockVault.sol'), 'utf8').replace(/\r\n/g, '\n');
const M = [ // [what is broken, original, changed, which occurrence]
  ['anyone may set limits', 'if (msg.sender != guardian) revert NotGuardian();', ''],
  ['the limit is ignored', 'if (t > cap[token]) revert OverCap();', ''],
  ['the limit is off by one', 't > cap[token]', 't >= cap[token]'],
  ['a wrong second key is accepted', 'if (keccak256(pk) != a.pkHash) revert KeyMismatch();\n        _requirePQ(pk, actionHash(msg.sender', '_requirePQ(pk, actionHash(msg.sender'],
  ['a wrong key may cancel a replacement', 'if (keccak256(pk) != a.pkHash) revert KeyMismatch();\n        _requirePQ(\n', '_requirePQ(\n'],
  ['a false signature passes', 'if (ok) return;', 'return;'],
  ['a crashing checker passes', '} catch {}', '} catch { return; }'],
  ['a signature can be used twice', 'a.nonce++, kind', 'a.nonce, kind'],
  ['accepting a key does not use up its number', 'a.nonce++, Kind.AcceptKey', 'a.nonce, Kind.AcceptKey'],
  ['signature not tied to the chain', 'block.chainid, address(this)', 'uint256(0), address(this)'],
  ['signature not tied to the contract', 'block.chainid, address(this)', 'block.chainid, address(0)'],
  ['signature not tied to the owner', 'address(this), owner, nonce', 'address(this), address(0), nonce'],
  ['signature not tied to the kind of action', 'nonce, kind, token, to', 'nonce, uint8(0), token, to'],
  ['signature not tied to the token', 'kind, token, to, amount, extra));', 'kind, address(0), to, amount, extra));'],
  ['signature not tied to the recipient', 'kind, token, to, amount, extra));', 'kind, token, address(0), amount, extra));'],
  ['signature not tied to the amount', 'kind, token, to, amount, extra));', 'kind, token, to, uint256(0), extra));'],
  ['signature not tied to the extra word', 'kind, token, to, amount, extra));', 'kind, token, to, amount, bytes32(0)));'],
  ['more than the balance can leave', 'if (b < amount) revert Insufficient();', ''],
  ['spending does not lower the balance', '= b - amount;', '= b;'],
  ['an amount of zero is spendable', 'if (amount == 0) revert ZeroAmount();\n        uint256 b', 'uint256 b'],
  ['a deposit of zero is accepted', 'if (amount == 0) revert ZeroAmount();\n        _requireKey', '_requireKey'],
  ['the ETH sent may differ from the amount', 'if (msg.value != amount) revert NativeMismatch();', ''],
  ['ETH sent along with a token is swallowed', 'if (msg.value != 0) revert NativeMismatch();', ''],
  ['a token that takes a fee is credited in full', 'received = IERC20(token).balanceOf(address(this)) - before;', 'received = amount;'],
  ['the key is not checked before a deposit', 'if (amount == 0) revert ZeroAmount();\n        _requireKey(owner, pkHash);', 'if (amount == 0) revert ZeroAmount();'],
  ['the key is not checked again after the token call', '_requireKey(owner, pkHash); // again', '// again'],
  ['a transfer ignores the recipient key', '_requireKey(to, toPkHash);', ''],
  ['a deposit behind another key lands', 'if (a.pkHash != pkHash) revert OtherKey();', ''],
  ['a deposit during a replacement lands', 'if (a.recoveryAt != 0) revert RecoveryPending();', ''],
  ['withdrawing does not lower the total', 'total[token] -= amount;', ''],
  ['no fee is taken', 'received = amount - fee;', 'received = amount;'],
  ['the fee is not booked', 'fees[token] += fee;', ''],
  ['the fee is rounded down', 'Math.Rounding.Ceil', 'Math.Rounding.Floor'],
  ['tokens can be sent to the vault itself', '|| to == address(this)', ''],
  ['fees leave before users are covered', 'if (held < total[token] + f) revert Underfunded();', ''],
  ['fees can be taken twice', 'fees[token] = 0;', ''],
  ['fees go to whoever asks', '_send(token, foundation, f);', '_send(token, msg.sender, f);'],
  ['a failed ETH payment is ignored', 'if (!ok) revert SendFailed();', ''],
  ['an account can be opened twice', 'if (a.pkHash != 0) revert AlreadyOpen();', ''],
  ['any replacement delay is allowed', 'if (d != 0 && (d < MIN_RECOVERY || d > MAX_RECOVERY)) revert BadRecoveryDelay();', ''],
  ['a replacement needs no permission', 'if (a.recoveryDelay == 0) revert NoRecovery();', ''],
  ['a replacement does not wait', 'if (block.timestamp < a.recoveryAt) revert TooEarly();', ''],
  ['a replacement is a second late', 'block.timestamp < a.recoveryAt', 'block.timestamp <= a.recoveryAt'],
  ['using both keys does not stop a replacement', 'if (a.recoveryAt != 0) _clearRecovery(msg.sender, a); // the second key', '// the second key'],
  ['an approved key survives other actions', 'if (a.nextHash != 0) a.nextHash = 0;', ''],
  ['accepting a key leaves a replacement running', 'if (a.recoveryAt != 0) _clearRecovery(msg.sender, a); // both keys', '// both keys'],
  ['an unapproved key can take over', 'if (a.nextHash == 0 || a.nextHash != nh) revert NoNewKey();', ''],
  ['a finished replacement keeps an approved key', 'a.pkHash = a.recoveryHash;\n        a.nextHash = 0;', 'a.pkHash = a.recoveryHash;'],
  ['a replacement signature can be used again', 'uint64 n = ++a.recoveryCount;', 'uint64 n = a.recoveryCount;'],
  ['deposit can be re-entered', 'payable\n        nonReentrant', 'payable'],
  ['withdraw can be re-entered', 'bytes calldata pqSig)\n        external\n        nonReentrant', 'bytes calldata pqSig)\n        external'],
];
const only = process.argv[2]?.split(',').map(Number), work = M.map((m, i) => ({ n: i + 1, m })).filter((w) => !only || only.includes(w.n)), N = 3, dirs = [], survived = [];
for (const [what, a] of M) if (SRC.split(a).length !== 2) { console.log('BAD', what, SRC.split(a).length - 1); process.exitCode = 1; }
if (process.exitCode) process.exit();
const forge = (cwd, args) => new Promise((ok) => execFile('forge', ['test', ...args], { cwd, maxBuffer: 1 << 26, timeout: 240_000 }, (e, out, err) => ok({ code: e ? e.code ?? 'timeout' : 0, out: String(out) + err })));
await Promise.all([...Array(N).keys()].map(async () => {
  const d = mkdtempSync(join(tmpdir(), 'vault-')); dirs.push(d);
  for (const f of ['foundry.toml', 'src/TwinelockVault.sol', 'test/mocks/Mocks.sol', 'test/fixtures', 'test/Vault.t.sol', 'test/VaultAttack.t.sol', 'test/VaultInvariant.t.sol']) cpSync(join(C, f), join(d, f), { recursive: true });
  symlinkSync(join(C, 'lib'), join(d, 'lib'), 'junction');
  for (let w; (w = work.shift()); ) {
    const [what, a, b] = w.m; writeFileSync(join(d, 'src/TwinelockVault.sol'), SRC.replace(a, () => b));
    let r = await forge(d, ['--match-contract', '^(VaultTest|VaultAttack.*)$', '--fail-fast']); if (!r.code) r = await forge(d, ['--match-contract', 'Invariant']);
    const state = !r.code ? 'SURVIVED' : /FAIL/.test(r.out) ? 'caught' : 'DID NOT RUN'; if (state !== 'caught') survived.push(what);
    console.log(state.padEnd(9), String(w.n).padStart(2), what, state === 'DID NOT RUN' ? r.out.replace(/\s+/g, ' ').slice(0, 200) : '');
  }
}));
for (const d of dirs) { unlinkSync(join(d, 'lib')); if (!existsSync(join(d, 'lib'))) rmSync(d, { recursive: true, force: true }); } // the link goes first, so the real libraries are never touched
console.log(survived.length ? `${survived.length} not caught: ${survived.join('; ')}` : 'every change was caught'); process.exitCode = survived.length ? 1 : 0;
