// Client-side engine shared by the web app and the tests. No server ever sees the ML-DSA-87 secret key.
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { keccak256, encodeAbiParameters, stringToHex } from 'viem';
import { publicKeyToBlob87 } from './pq/mldsa87.js';

export const PQ_CONTEXT = new TextEncoder().encode('Twinelock/v1');
export const Kind = { Open: 0, Rotate: 1, Transfer: 2, Unshield: 3, Unback: 4, Back: 5, MoveHeld: 6 };
export const ZERO32 = '0x' + '0'.repeat(64);
export const ZERO = '0x0000000000000000000000000000000000000000';

export const hexToBytes = (h) => Uint8Array.from((h.startsWith('0x') ? h.slice(2) : h).match(/.{2}/g) ?? [], (b) => parseInt(b, 16));
export const bytesToHex = (b) => '0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** New ML-DSA-87 key. `seed` (32 bytes) optional; random otherwise. */
export function newKey(seed) {
  const k = ml_dsa87.keygen(seed);
  return { publicKey: k.publicKey, secretKey: k.secretKey };
}
/** The verifier's expanded on-chain form (67,680 bytes, hex). Deterministic from the public key. */
export function expandedKey(publicKey) {
  return publicKeyToBlob87(publicKey);
}
export const keyHash = (expandedHex) => keccak256(expandedHex);

export function pqSign(secretKey, hash32Hex) {
  return bytesToHex(ml_dsa87.sign(hexToBytes(hash32Hex), secretKey, { context: PQ_CONTEXT }));
}
export function pqVerify(publicKey, hash32Hex, sigHex) {
  return ml_dsa87.verify(hexToBytes(sigHex), hexToBytes(hash32Hex), publicKey, { context: PQ_CONTEXT });
}

const ACTION = ['bytes32', 'uint256', 'address', 'address', 'uint64', 'uint8', 'bytes32', 'address', 'uint256', 'bytes32'].map((type) => ({ type }));
/** The action hash, computed here from the values the person sees. */
export function localActionHash(chainId, ledger, { owner, nonce, kind, market = ZERO32, to = ZERO, amount = 0n, extra = ZERO32 }) {
  return keccak256(encodeAbiParameters(ACTION, [keccak256(stringToHex('Twinelock.Action.v1')), BigInt(chainId), ledger, owner, BigInt(nonce), kind, market, to, BigInt(amount), extra]));
}
/** The hash to sign. Computed locally, then compared with the contract: an RPC cannot swap in another action, and the two cannot drift. */
export async function actionHash(pub, ledger, abi, a) {
  const { owner, nonce, kind, market = ZERO32, to = ZERO, amount = 0n, extra = ZERO32 } = a;
  const mine = localActionHash(pub.chain.id, ledger, a);
  const theirs = await pub.readContract({ address: ledger, abi, functionName: 'actionHash', args: [owner, BigInt(nonce), kind, market, to, BigInt(amount), extra] });
  if (mine !== theirs) throw new Error('The network returned a different action than the one on screen. Nothing was signed.');
  return mine;
}

/** Where a deposit goes: this wallet together with this ML-DSA-87 key (hash of its expanded form). Same as Twinelock.ledgerIdOf. */
export const ledgerIdOf = (owner, pkHash) => keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'address' }, { type: 'bytes32' }], [keccak256(stringToHex('Twinelock.Ledger.v1')), owner, pkHash]));
/** 1%, rounded up, as the contract does. */
export const feeOf = (amount) => (amount + 99n) / 100n;

// ---------------- encrypted key file (password → PBKDF2-SHA512 300k → AES-256-GCM) ----------------
const subtle = globalThis.crypto.subtle;
async function kdf(password, salt) {
  const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 300_000, hash: 'SHA-512' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encryptKey(key, password, owner) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await kdf(password, salt);
  const plain = new Uint8Array(key.secretKey.length + key.publicKey.length);
  plain.set(key.secretKey); plain.set(key.publicKey, key.secretKey.length);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(owner.toLowerCase()) }, k, plain));
  plain.fill(0);
  return { v: 1, alg: 'ML-DSA-87', kdf: 'PBKDF2-SHA512-300000', cipher: 'AES-256-GCM', owner: owner.toLowerCase(), salt: bytesToHex(salt), iv: bytesToHex(iv), ct: bytesToHex(ct), pub: bytesToHex(key.publicKey) };
}
export async function decryptKey(file, password) {
  const k = await kdf(password, hexToBytes(file.salt));
  let plain;
  try {
    plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: hexToBytes(file.iv), additionalData: new TextEncoder().encode(file.owner) }, k, hexToBytes(file.ct)));
  } catch { throw new Error('Wrong password or damaged key file'); }
  const sk = plain.slice(0, 4896), pk = plain.slice(4896);
  plain.fill(0);
  return { secretKey: sk, publicKey: pk };
}
