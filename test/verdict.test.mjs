import test from 'node:test'; import assert from 'node:assert/strict'; import { verdict } from '../lib/verdict.mjs'; import { PERMIT2 } from '../lib/exposure.mjs';
const T = (n) => '0x' + String(n).repeat(40), o = (x) => ({ token: T(1), spender: T(8), counted: true, canTake: 5n, usd: 10, via: false, ...x }), v = (open, missing = 0) => verdict({ open, missing });
test('the same balance is counted once, and direct permissions come before Permit2', () => {
  const r = v([o({ spender: PERMIT2, usd: 900 }), o({ usd: 10 }), o({ spender: T(9), usd: 7 }), o({ token: T(2), usd: 3 })]); assert.equal(r.level, 'now'); assert.equal(r.usd, 13); assert.equal(r.contracts, 2); assert.equal(r.open[0].usd, 10); assert.equal(r.open.at(-1).spender, PERMIT2);
});
test('an app allowed inside Permit2 can take now; Permit2 alone waits for a signature', () => { assert.equal(v([o({ via: true })]).level, 'now'); assert.equal(v([o({ spender: PERMIT2 })]).level, 'sign'); });
test('empty balances, copies, nothing and unread answers are told apart', () => { assert.equal(v([o({ canTake: 0n, usd: 0 })]).level, 'later'); const c = v([o({ counted: false, usd: null })]); assert.equal(c.level, 'copy'); assert.equal(c.copies, true); assert.equal(c.usd, 0); assert.equal(v([]).level, 'none'); assert.equal(v([], 3).level, 'unknown'); assert.equal(v([o({ usd: null })]).unpriced, true); });

test('missing answers: no reassuring conclusion, but a danger that was read is still told', () => { for (const open of [[], [o({ canTake: 0n })], [o({ spender: PERMIT2 })]]) assert.equal(v(open, 1).level, 'unknown'); assert.equal(v([o({})], 1).level, 'now'); assert.equal(v([o({ counted: false })], 1).level, 'unknown'); });

test('a copy sent by a stranger never hides or outranks a real token', () => {
  const copy = o({ counted: false, usd: null, token: T(5) }), p2 = o({ spender: PERMIT2, token: T(2) }), r = v([copy, p2]); assert.equal(r.level, 'sign'); assert.equal(r.open[0], p2); assert.equal(r.copies, true); assert.equal(r.others, false); assert.equal(r.copyNow, true); assert.equal(v([p2, o({ canTake: 0n })]).others, true);
  assert.equal(v([p2]).others, false); assert.equal(v([copy, o({})]).open[0].counted, true); assert.equal(v([copy, o({ canTake: 0n })]).open[0], copy);
});
