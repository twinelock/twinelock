// Every vault action against the REAL deployed testnet contract, without sending anything: eth_call with a pretend balance and pretend storage.
// node e2e/realchain.mjs   (deployments/testnet.json)
import { readFileSync } from 'node:fs'; import { createPublicClient, http, keccak256, encodeFunctionData, encodeAbiParameters, pad, toHex, numberToHex } from 'viem'; import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { newKey, expandedKey, pqSign, ZERO } from '../lib/client.mjs'; import { Kind, vaultActionHash } from '../lib/vault.mjs';
const D = JSON.parse(readFileSync('deployments/testnet.json')), ABI = JSON.parse(readFileSync('web/src/vault-abi.json')).vault, pub = createPublicClient({ transport: http(D.rpc, { timeout: 30000 }) });
const me = privateKeyToAccount(generatePrivateKey()).address, k = newKey(), E = expandedKey(k.publicKey), n = newKey(), N = expandedKey(n.publicKey), H = keccak256(E), sig = (key, a) => pqSign(key.secretKey, vaultActionHash(D.chainId, D.vault, { owner: me, ...a }));
const LAYOUT = JSON.parse(readFileSync('contracts/out/TwinelockVault.sol/TwinelockVault.json')).storageLayout?.storage, slotOf = (name, dflt) => BigInt(LAYOUT?.find((x) => x.label === name)?.slot ?? dflt), map = (key, slot) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [key, slot])), map2 = (key, h) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [key, h])), plus = (h, i) => numberToHex(BigInt(h) + BigInt(i), { size: 32 });
// OpenZeppelin's guard keeps no plain slot in 5.x builds that use namespaced storage; probe where `accounts` starts by reading back through the contract
const read = (functionName, args, slots) => pub.readContract({ address: D.vault, abi: ABI, functionName, args, stateOverride: [{ address: D.vault, stateDiff: slots }] });
let base = -1; for (let s = 0; s < 4 && base < 0; s++) { const r = await read('accounts', [me], [{ slot: map(me, BigInt(s)), value: H }]); if (r[0] === H) base = s; }
if (base < 0) throw new Error('storage slot not found'); const acc = map(me, BigInt(base)), balSlot = map2(ZERO, map(me, BigInt(base + 1))), totSlot = map(ZERO, BigInt(base + 2));
const opened = [{ slot: acc, value: H }, { slot: plus(acc, 1), value: pad(toHex(1n), { size: 32 }) }], funded = [...opened, { slot: balSlot, value: pad(toHex(10n ** 18n), { size: 32 }) }, { slot: totSlot, value: pad(toHex(10n ** 18n), { size: 32 }) }];
const call = async (name, functionName, args, { slots = [], value = 0n, fails } = {}) => {
  const data = encodeFunctionData({ abi: ABI, functionName, args }), p = { account: me, to: D.vault, data, value, stateOverride: [{ address: me, balance: 10n ** 19n }, { address: D.vault, balance: 10n ** 19n, ...(slots.length ? { stateDiff: slots } : {}) }] };
  try { const gas = await pub.estimateGas(p); console.log(fails ? 'FAIL' : 'ok  ', name, `${(data.length - 2) / 2} bytes, gas ${gas}`); if (fails) process.exitCode = 1; } catch (e) { const why = e.shortMessage?.split('\n')[0] ?? e.message; console.log(fails ? 'ok  ' : 'FAIL', name, fails ? 'refused' : why.slice(0, 200)); if (!fails) process.exitCode = 1; }
};
await call('open', 'open', [E, sig(k, { nonce: 0, kind: Kind.Open, amount: 2592000n, extra: H }), 2592000n]);
await call('open with a signature from another key', 'open', [E, sig(n, { nonce: 0, kind: Kind.Open, amount: 0n, extra: H }), 0n], { fails: true });
await call('deposit 1 ETH', 'deposit', [ZERO, 10n ** 18n, me, H], { slots: opened, value: 10n ** 18n });
const w = { nonce: 1, kind: Kind.Withdraw, token: ZERO, to: me, amount: 5n * 10n ** 17n };
await call('withdraw', 'withdraw', [ZERO, me, w.amount, E, sig(k, w)], { slots: funded });
await call('withdraw, amount changed after signing', 'withdraw', [ZERO, me, w.amount + 1n, E, sig(k, w)], { slots: funded, fails: true });
await call('withdraw with only the wallet', 'withdraw', [ZERO, me, w.amount, E, sig(n, w)], { slots: funded, fails: true });
await call('replace key, step 1', 'approveKey', [keccak256(N), E, sig(k, { nonce: 1, kind: Kind.Rotate, extra: keccak256(N) })], { slots: opened });
