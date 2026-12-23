// The whole path with the real ML-DSA-87 verifier, on a fork of Robinhood Chain testnet. Start it with: node scripts/vault-local.mjs --engine
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, keccak256 } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { newKey, expandedKey, pqSign, ZERO, ZERO32 } from '../lib/client.mjs';
import { Kind, DAY, checkedActionHash, vaultActionHash, withdrawFee, readAccount } from '../lib/vault.mjs';
const D = JSON.parse(readFileSync(new URL('../deployments/vault-local.json', import.meta.url))), ABI = JSON.parse(readFileSync(new URL('../web/src/vault-abi.json', import.meta.url)));
const chain = { id: 46630, name: 't', nativeCurrency: { name: 'E', symbol: 'E', decimals: 18 }, rpcUrls: { default: { http: [D.rpc] } } };
const pub = createPublicClient({ chain, transport: http(), pollingInterval: 60 });
const DEV = 'test test test test test test test test test test test junk', acct = (i) => mnemonicToAccount(DEV, { addressIndex: i });
const [A, B, C] = [3, 4, 5].map(acct), K = [1, 2, 3].map((n) => newKey(new Uint8Array(32).fill(40 + n))), E = K.map((k) => expandedKey(k.publicKey));
const gas = {};
async function send(who, functionName, args, extra = {}) {
  const w = createWalletClient({ account: who, chain, transport: http() });
  const { request } = await pub.simulateContract({ account: who, address: D.vault, abi: ABI.vault, functionName, args, ...extra });
  const r = await pub.waitForTransactionReceipt({ hash: await w.writeContract(request) });
  const size = ((await pub.getTransaction({ hash: r.transactionHash })).input.length - 2) / 2; assert.ok(size < 95_000, `${functionName} is ${size} bytes: a sequencer may refuse it`);
  assert.equal(r.status, 'success'); (gas[functionName] ??= []).push(Number(r.gasUsed)); return r;
}
const refuses = async (name, fn) => { try { await fn(); } catch (e) { assert.equal(e.walk?.((x) => x?.data?.errorName)?.data?.errorName ?? e.shortMessage, name); return; } assert.fail('accepted, expected ' + name); };
const hash = async (a) => checkedActionHash(pub, D.vault, ABI.vault, { nonce: (await readAccount(pub, D.vault, ABI.vault, a.owner)).nonce, ...a });
const bal = (o, t = D.testUsd) => pub.readContract({ address: D.vault, abi: ABI.vault, functionName: 'balanceOf', args: [o, t] });
const usd = (o) => pub.readContract({ address: D.testUsd, abi: ABI.erc20, functionName: 'balanceOf', args: [o] });
const warp = async (s) => { await pub.request({ method: 'evm_increaseTime', params: [s] }); await pub.request({ method: 'evm_mine', params: [] }); };

test('open: the contract checks the real key; a key you do not hold is refused', async () => {
  const h = await hash({ owner: A.address, nonce: 0, kind: Kind.Open, amount: 30 * DAY, extra: keccak256(E[0]) });
  await refuses('BadPQSignature', () => send(A, 'open', [E[0], pqSign(K[1].secretKey, h), BigInt(30 * DAY)]));
  await send(A, 'open', [E[0], pqSign(K[0].secretKey, h), BigInt(30 * DAY)]);
  const hb = await hash({ owner: B.address, nonce: 0, kind: Kind.Open, extra: keccak256(E[1]) });
  await send(B, 'open', [E[1], pqSign(K[1].secretKey, hb), 0n]);
  assert.equal((await readAccount(pub, D.vault, ABI.vault, A.address)).recoveryDelay, 30 * DAY);
});
test('deposit: full amount arrives, no fee, only behind your own key', async () => {
  const w = createWalletClient({ account: A, chain, transport: http() });
  await pub.waitForTransactionReceipt({ hash: await w.writeContract({ address: D.testUsd, abi: ABI.usd, functionName: 'drip' }) });
  await pub.waitForTransactionReceipt({ hash: await w.writeContract({ address: D.testUsd, abi: ABI.erc20, functionName: 'approve', args: [D.vault, 1000_000000n] }) });
  await refuses('OtherKey', () => send(A, 'deposit', [D.testUsd, 1000_000000n, A.address, keccak256(E[1])]));
  await send(A, 'deposit', [D.testUsd, 1000_000000n, A.address, keccak256(E[0])]);
  assert.equal(await bal(A.address), 1000_000000n);
  await send(A, 'deposit', [ZERO, 10n ** 17n, A.address, keccak256(E[0])], { value: 10n ** 17n });
});
test('transfer: both keys; one key, a changed amount or a replay is refused', async () => {
  const a = { owner: A.address, kind: Kind.Transfer, token: D.testUsd, to: B.address, amount: 250_000000n, extra: keccak256(E[1]) }, sig = pqSign(K[0].secretKey, await hash(a));
  const flipped = sig.slice(0, 2000) + (sig[2000] === '0' ? '1' : '0') + sig.slice(2001);
  await refuses('BadPQSignature', () => send(A, 'transfer', [D.testUsd, B.address, 250_000000n, keccak256(E[1]), E[0], flipped]));
  await refuses('BadPQSignature', () => send(A, 'transfer', [D.testUsd, B.address, 250_000001n, keccak256(E[1]), E[0], sig]));
  await refuses('NotOpen', () => send(A, 'transfer', [D.testUsd, C.address, 250_000000n, keccak256(E[1]), E[0], sig]));
  await refuses('KeyMismatch', () => send(B, 'transfer', [D.testUsd, B.address, 250_000000n, keccak256(E[1]), E[0], sig]));
  await send(A, 'transfer', [D.testUsd, B.address, 250_000000n, keccak256(E[1]), E[0], sig]);
  await refuses('BadPQSignature', () => send(A, 'transfer', [D.testUsd, B.address, 250_000000n, keccak256(E[1]), E[0], sig]));
  assert.equal(await bal(B.address), 250_000000n);
});
test('withdraw: 0.25%, straight to the address, books match the tokens held', async () => {
  const amount = 100_000001n, sig = pqSign(K[1].secretKey, await hash({ owner: B.address, kind: Kind.Withdraw, token: D.testUsd, to: C.address, amount }));
  await send(B, 'withdraw', [D.testUsd, C.address, amount, E[1], sig]);
  assert.equal(await usd(C.address), amount - withdrawFee(amount));
  const [total, fees] = await Promise.all(['total', 'fees'].map((functionName) => pub.readContract({ address: D.vault, abi: ABI.vault, functionName, args: [D.testUsd] })));
  assert.equal(await usd(D.vault), total + fees); assert.equal(fees, withdrawFee(amount));
});
test('replace the key: approved by the old one, accepted by the new one; the old one stops working', async () => {
  const h = await hash({ owner: B.address, kind: Kind.Rotate, extra: keccak256(E[2]) });
  await send(B, 'approveKey', [keccak256(E[2]), E[1], pqSign(K[1].secretKey, h)]);
  const h2 = await hash({ owner: B.address, kind: Kind.AcceptKey, extra: keccak256(E[2]) });
  await refuses('BadPQSignature', () => send(B, 'acceptKey', [E[2], pqSign(K[1].secretKey, h2)]));
  await send(B, 'acceptKey', [E[2], pqSign(K[2].secretKey, h2)]);
  const a = { owner: B.address, kind: Kind.Withdraw, token: D.testUsd, to: B.address, amount: 1_000000n };
  await refuses('KeyMismatch', async () => send(B, 'withdraw', [D.testUsd, B.address, 1_000000n, E[1], pqSign(K[1].secretKey, await hash(a))]));
  await send(B, 'withdraw', [D.testUsd, B.address, 1_000000n, E[2], pqSign(K[2].secretKey, await hash(a))]);
});
test('recovery: thief starts it, the key owner cancels from another wallet; a real loss completes after 30 days', async () => {
  const start = async (k) => { const n = (await readAccount(pub, D.vault, ABI.vault, A.address)).recoveryCount + 1n; await send(A, 'startRecovery', [E[k], pqSign(K[k].secretKey, vaultActionHash(46630, D.vault, { owner: A.address, nonce: n, kind: Kind.AcceptRecovery, extra: keccak256(E[k]) }))]); };
  await start(1);
  const s = await readAccount(pub, D.vault, ABI.vault, A.address);
  await send(C, 'cancelRecovery', [A.address, E[0], pqSign(K[0].secretKey, vaultActionHash(46630, D.vault, { owner: A.address, nonce: s.recoveryCount, kind: Kind.CancelRecovery, extra: s.recoveryHash }))]);
  await start(2);
  await refuses('TooEarly', () => send(C, 'finishRecovery', [A.address]));
  await warp(30 * DAY + 5);
  await send(C, 'finishRecovery', [A.address]);
  const now = await readAccount(pub, D.vault, ABI.vault, A.address);
  assert.equal(now.pkHash, keccak256(E[2])); assert.equal(now.recoveryHash, ZERO32);
});
test('gas', () => { console.log(Object.fromEntries(Object.entries(gas).map(([k, v]) => [k, Math.max(...v)]))); });
