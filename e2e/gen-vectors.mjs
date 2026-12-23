// Generates ML-DSA-87 golden vectors for the Solidity verifier tests.
// Valid + broken cases, all real signatures from @noble/post-quantum.
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { writeFileSync } from 'node:fs';
import { publicKeyToBlob87, bytesToHex } from '../lib/pq/mldsa87.js';

const enc = new TextEncoder();
const seedA = new Uint8Array(32).fill(7);
const seedB = new Uint8Array(32).fill(9);
const A = ml_dsa87.keygen(seedA);
const B = ml_dsa87.keygen(seedB);
const blobA = publicKeyToBlob87(A.publicKey);
const blobB = publicKeyToBlob87(B.publicKey);
const ctx = enc.encode('PQLedger/v1');

const cases = [];
const add = (name, blob, msg, c, sig, valid) =>
  cases.push({ name, blob: typeof blob === 'string' ? blob : bytesToHex(blob), msg: bytesToHex(msg), ctx: bytesToHex(c), sig: bytesToHex(sig), valid });

const m32 = new Uint8Array(32).map((_, i) => i);
const sig = ml_dsa87.sign(m32, A.secretKey, { context: ctx });
add('valid ctx 32B', blobA, m32, ctx, sig, true);
add('valid no ctx', blobA, m32, new Uint8Array(0), ml_dsa87.sign(m32, A.secretKey), true);
add('valid empty msg', blobA, new Uint8Array(0), ctx, ml_dsa87.sign(new Uint8Array(0), A.secretKey, { context: ctx }), true);
const long = new Uint8Array(1000).fill(0xab);
add('valid 1000B msg', blobA, long, ctx, ml_dsa87.sign(long, A.secretKey, { context: ctx }), true);
add('valid deterministic', blobA, m32, ctx, ml_dsa87.sign(m32, A.secretKey, { context: ctx, extraEntropy: false }), true);
add('valid key B', blobB, m32, ctx, ml_dsa87.sign(m32, B.secretKey, { context: ctx }), true);
const maxCtx = new Uint8Array(255).fill(1);
add('valid ctx 255B', blobA, m32, maxCtx, ml_dsa87.sign(m32, A.secretKey, { context: maxCtx }), true);
add('wrong key', blobB, m32, ctx, sig, false);
add('wrong ctx', blobA, m32, enc.encode('PQLedger/v2'), sig, false);
add('missing ctx', blobA, m32, new Uint8Array(0), sig, false);
const m2 = m32.slice(); m2[0] ^= 1;
add('msg bit flip', blobA, m2, ctx, sig, false);
for (const [label, idx] of [['c~', 3], ['z start', 64], ['z mid', 2000], ['z end', 4543], ['hint', 4600], ['last byte', 4626]]) {
  const s = sig.slice(); s[idx] ^= 0x10;
  add(`sig flip ${label}`, blobA, m32, ctx, s, false);
}
add('sig all zero', blobA, m32, ctx, new Uint8Array(4627), false);
const sh = sig.slice(); sh.fill(0xff, 4544);
add('hint garbage', blobA, m32, ctx, sh, false);
const zb = sig.slice(); for (let i = 64; i < 4544; i++) zb[i] = 0xff;
add('z out of range', blobA, m32, ctx, zb, false);
// a signature by key A on another message, replayed
add('replayed sig other msg', blobA, long, ctx, sig, false);

const out = { count: cases.length, pkA: bytesToHex(A.publicKey), cases };
writeFileSync(new URL('../contracts/test/fixtures/mldsa87_golden.json', import.meta.url), JSON.stringify(out));
console.log('cases', cases.length, 'valid', cases.filter((c) => c.valid).length, 'blob bytes', (blobA.length - 2) / 2);
