// The on-chain ML-DSA-87 verifier against @noble/post-quantum: same inputs, must give the same answer.
// node e2e/verifier-fuzz.mjs <rpc> <verifier> [rounds]
import { createPublicClient, http, parseAbi } from 'viem';
import { randomBytes } from 'node:crypto';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { newKey, expandedKey, bytesToHex, PQ_CONTEXT } from '../lib/client.mjs';
const [rpc, address, rounds = '12'] = process.argv.slice(2);
const pub = createPublicClient({ transport: http(rpc, { timeout: 60000 }) });
const abi = parseAbi(['function verify(bytes,bytes,bytes,bytes) view returns (bool)']);
const rnd = (n) => randomBytes(4).readUInt32LE() % n;
const flip = (b, from, to) => { const c = Uint8Array.from(b); c[from + rnd(to - from)] ^= 1 << rnd(8); return c; };
const H = 4544, OMEGA = 75, K = 8;
const hints = (s, f) => { const c = Uint8Array.from(s); f(c.subarray(H)); return c; };
const count = {}; let bad = 0, n = 0, accepted = 0;
for (let r = 0; r < +rounds; r++) {
  const k = newKey(), m = new Uint8Array(randomBytes(32)), pk = k.publicKey;
  const s = ml_dsa87.sign(m, k.secretKey, { context: PQ_CONTEXT });
  const other = newKey();
  const cases = {
    valid: [pk, m, s, PQ_CONTEXT],
    'challenge bit': [pk, m, flip(s, 0, 64), PQ_CONTEXT],
    'z bit': [pk, m, flip(s, 64, H), PQ_CONTEXT],
    'z all max': [pk, m, (() => { const c = Uint8Array.from(s); c.fill(0, 64, 64 + 640); return c; })(), PQ_CONTEXT],
    'hint bit': [pk, m, flip(s, H, 4627), PQ_CONTEXT],
    'hint order swapped': [pk, m, hints(s, (h) => { const e = h[OMEGA]; if (e > 1) [h[0], h[1]] = [h[1], h[0]]; else h[0] ^= 1; }), PQ_CONTEXT],
    'hint repeated': [pk, m, hints(s, (h) => { h[1] = h[0]; }), PQ_CONTEXT],
    'hint padding': [pk, m, hints(s, (h) => { const e = h[OMEGA + K - 1]; if (e < OMEGA) h[OMEGA - 1] = 1; else h[0] ^= 1; }), PQ_CONTEXT],
    'hint count over limit': [pk, m, hints(s, (h) => { h[OMEGA + K - 1] = 76 + rnd(180); }), PQ_CONTEXT],
    'hint count goes down': [pk, m, hints(s, (h) => { h[OMEGA] = 75; }), PQ_CONTEXT],
    'message bit': [pk, flip(m, 0, 32), s, PQ_CONTEXT],
    'other context': [pk, m, s, flip(PQ_CONTEXT, 0, PQ_CONTEXT.length)],
    'no context': [pk, m, s, new Uint8Array(0)],
    'other key': [other.publicKey, m, s, PQ_CONTEXT],
    'key rho bit': [flip(pk, 0, 32), m, s, PQ_CONTEXT],
    'key t1 bit': [flip(pk, 32, 2592), m, s, PQ_CONTEXT],
    'random signature': [pk, m, new Uint8Array(randomBytes(4627)), PQ_CONTEXT],
    'zero signature': [pk, m, new Uint8Array(4627), PQ_CONTEXT],
  };
  await Promise.all(Object.entries(cases).map(async ([name, [p, msg, sig, ctx]]) => {
    let want = false; try { want = ml_dsa87.verify(sig, msg, p, { context: ctx }); } catch { /* malformed = reject */ }
    const x = expandedKey(p), blob = typeof x === 'string' ? x : bytesToHex(x);
    let got = false, err = '';
    try { got = await pub.readContract({ address, abi, functionName: 'verify', args: [blob, bytesToHex(msg), bytesToHex(sig), bytesToHex(ctx)], gas: 200_000_000n }); }
    catch (e) { err = e.shortMessage ?? String(e); if (!/revert/i.test(err)) throw e; }
    n++; if (got) accepted++;
    count[name] = (count[name] ?? 0) + 1;
    if (got !== want) { bad++; console.log('MISMATCH', name, { got, want, err }); }
    if (name === 'valid' && !got) { bad++; console.log('valid signature refused', err); }
  }));
}
console.log(`${n} checks, ${Object.keys(count).length} kinds, ${accepted} accepted, ${bad} mismatches`);
process.exit(bad ? 1 : 0);
