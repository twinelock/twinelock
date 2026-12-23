// The mainnet deploy script and the locked start, with REAL mainnet tokens, on a private fork. Nothing is sent to the real chain.
// node --test test/vault-mainnet.test.mjs   (starts and stops its own fork on :8547)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, http, keccak256, parseAbi, parseAbiItem, getAddress } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { newKey, expandedKey, pqSign, ZERO } from '../lib/client.mjs';
import { Kind, checkedActionHash, withdrawFee, readAccount } from '../lib/vault.mjs';
const LIVE = 'https://rpc.mainnet.chain.robinhood.com', RPC = 'http://127.0.0.1:8547', KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // anvil's public dev key
const bin = (n) => join(homedir(), '.foundry', 'bin', process.platform === 'win32' ? n + '.exe' : n);
const chain = { id: 4663, name: 'fork', nativeCurrency: { name: 'E', symbol: 'E', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC, { timeout: 60_000 }), pollingInterval: 60 }), live = createPublicClient({ transport: http(LIVE) });
const wal = (account) => createWalletClient({ account, chain, transport: http(RPC, { timeout: 60_000 }) });
const DEV = 'test test test test test test test test test test test junk', [G, A, B] = [0, 3, 4].map((i) => mnemonicToAccount(DEV, { addressIndex: i }));
const { abi } = JSON.parse(readFileSync(new URL('../contracts/out/TwinelockVault.sol/TwinelockVault.json', import.meta.url)));
const erc20 = parseAbi(['function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)', 'function transfer(address,uint256) returns (bool)']);
const K = newKey(new Uint8Array(32).fill(77)), E = expandedKey(K.publicKey), PK = keccak256(E);
const TOKENS = { USDG: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', WETH: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73', AAPL: '0xaf3d76f1834a1d425780943c99ea8a608f8a93f9' };
let anvil, vault;
const mined = async (hash) => { const r = await pub.waitForTransactionReceipt({ hash }); assert.equal(r.status, 'success'); return r; };
const send = async (who, functionName, args, extra = {}) => { const { request } = await pub.simulateContract({ account: who, address: vault, abi, functionName, args, ...extra }); return mined(await wal(who).writeContract(request)); };
const refuses = async (name, fn) => { try { await fn(); } catch (e) { assert.equal(e.walk?.((x) => x?.data?.errorName)?.data?.errorName ?? e.shortMessage, name); return; } assert.fail('accepted, expected ' + name); };
const read = (functionName, args = []) => pub.readContract({ address: vault, abi, functionName, args });
const held = (t, o) => pub.readContract({ address: t, abi: erc20, functionName: 'balanceOf', args: [o] });
before(async () => {
  anvil = spawn(bin('anvil'), ['--fork-url', LIVE, '--chain-id', '4663', '--port', '8547', '--gas-limit', '300000000', '--retries', '10', '--silent'], { stdio: 'ignore' });
  for (let i = 0; ; i++) { try { await pub.getChainId(); break; } catch { if (i > 60) throw new Error('no fork'); await new Promise((r) => setTimeout(r, 300)); } }
  const out = execFileSync(bin('forge'), ['script', 'script/DeployVaultMainnet.s.sol', '--rpc-url', RPC, '--private-key', KEY, '--broadcast', '--slow'], { cwd: 'contracts', encoding: 'utf8', env: { ...process.env, GUARDIAN: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', FOUNDATION: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', FOUNDRY_BROADCAST: '../data/fork-broadcast' } });
  vault = getAddress(out.match(/vault\s+(0x[0-9a-fA-F]{40})/)[1]);
});
after(() => anvil?.kill());

test('it goes up locked: no token and no ETH can be deposited, by anyone', async () => {
  const h = await checkedActionHash(pub, vault, abi, { owner: A.address, nonce: 0, kind: Kind.Open, extra: PK });
  await send(A, 'open', [E, pqSign(K.secretKey, h), 0n]);
  await refuses('OverCap', () => send(A, 'deposit', [ZERO, 1n, A.address, PK], { value: 1n }));
  await refuses('NotGuardian', () => send(A, 'setCap', [ZERO, 1n]));
  assert.equal(await read('guardian'), G.address);
});
test('ETH: a small cap opens it, the cap holds, both keys take it out, closing the cap does not trap it', async () => {
  const cap = 10n ** 16n; await send(G, 'setCap', [ZERO, cap]);
  await send(A, 'deposit', [ZERO, cap, A.address, PK], { value: cap });
  await refuses('OverCap', () => send(A, 'deposit', [ZERO, 1n, A.address, PK], { value: 1n }));
  await send(G, 'setCap', [ZERO, 0n]);
  const n = (await readAccount(pub, vault, abi, A.address)).nonce, to = '0x00000000000000000000000000000000000c0fee', was = await pub.getBalance({ address: to });
  await send(A, 'withdraw', [ZERO, to, cap, E, pqSign(K.secretKey, await checkedActionHash(pub, vault, abi, { owner: A.address, nonce: n, kind: Kind.Withdraw, token: ZERO, to, amount: cap }))]);
  assert.equal(await pub.getBalance({ address: to }) - was, cap - withdrawFee(cap)); assert.equal(await read('total', [ZERO]), 0n);
});
for (const [name, token] of Object.entries(TOKENS)) test(`real ${name}: in, out with both keys, books match`, async () => {
  // someone who holds it: the biggest balance among recent receivers
  const tip = await live.getBlockNumber(); let logs = [];
  for (const span of [150n, 1500n, 9000n]) { try { logs = await live.getLogs({ address: token, event: parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)'), fromBlock: tip - span, toBlock: tip }); } catch { break; } if (logs.length > 5) break; }
  const who = [...new Set(logs.map((l) => l.args.to))].filter((x) => x !== ZERO).slice(0, 12); assert.ok(who.length, 'no recent holder');
  const b = await Promise.all(who.map((w) => held(token, w))), max = b.reduce((m, x, i) => (x > b[m] ? i : m), 0), from = who[max];
  const amount = name === 'USDG' ? (b[max] < 5_000001n ? b[max] : 5_000001n) : (b[max] < 10n ** 15n ? b[max] : 10n ** 15n); assert.ok(amount > 1000n, 'holder is empty');
  await pub.request({ method: 'anvil_setBalance', params: [from, '0xde0b6b3a7640000'] }); await pub.request({ method: 'anvil_impersonateAccount', params: [from] });
  await mined(await wal(from).writeContract({ address: token, abi: erc20, functionName: 'transfer', args: [A.address, amount] }));
  const mine = await held(token, A.address);
  await mined(await wal(A).writeContract({ address: token, abi: erc20, functionName: 'approve', args: [vault, mine] }));
  await refuses('OverCap', () => send(A, 'deposit', [token, mine, A.address, PK]));
  await send(G, 'setCap', [token, mine]);
  await send(A, 'deposit', [token, mine, A.address, PK]);
  const inside = await read('balanceOf', [A.address, token]), a = { owner: A.address, nonce: (await readAccount(pub, vault, abi, A.address)).nonce, kind: Kind.Withdraw, token, to: B.address, amount: inside }, was = await held(token, B.address);
  const wrong = newKey(new Uint8Array(32).fill(78));
  await refuses('BadPQSignature', async () => send(A, 'withdraw', [token, B.address, inside, E, pqSign(wrong.secretKey, await checkedActionHash(pub, vault, abi, a))]));
  await send(A, 'withdraw', [token, B.address, inside, E, pqSign(K.secretKey, await checkedActionHash(pub, vault, abi, a))]);
  const got = await held(token, B.address) - was, want = inside - withdrawFee(inside);
  assert.ok(want - got <= 1n, `got ${got}, want ${want}`);
  const [total, fees, all] = await Promise.all([read('total', [token]), read('fees', [token]), held(token, vault)]);
  assert.ok(all >= total + fees, `vault holds ${all}, owes ${total + fees}`);
});
