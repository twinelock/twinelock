// The wallet check: imitations never count as money, but nobody can hide a real token by copying its name.
import test from 'node:test'; import assert from 'node:assert/strict'; import { exposure as real, PERMIT2 } from '../lib/exposure.mjs'; import { verdict } from '../lib/verdict.mjs';
const T = (n) => '0x' + n.repeat(40), ok = (result) => ({ status: 'success', result }), bad = { status: 'failure' };
// a stranger has granted nothing, unless a test says the token gives a permission to everybody
const exposure = (p, owner, tokens, spenders, opt = {}, everyone = () => false) => real({ ...p, multicall: async (q) => { const r = await p.multicall(q); return r.map((x, i) => { const c = q.contracts[i]; return c.functionName === 'allowance' && c.args[0] !== owner ? ok(everyone(c) || 0n) : x; }); } }, owner, tokens, spenders, opt);
const pub = (over = {}) => ({ getTransactionCount: async () => 1, getBalance: async () => 0n, getCode: async () => undefined, multicall: async ({ contracts }) => contracts.map((c) => over[c.functionName + c.address] ?? ok(c.functionName === 'decimals' ? 6 : 5000_000000n)) });
const run = (tokens, over) => exposure(pub(over), T('9'), tokens, [{ address: T('8'), name: 'x' }], { wait: 1 });
test('an imitation is listed but not counted', async () => { const r = await run([{ token: T('1'), symbol: 'USDG', priceUsd: 1, lookalike: { of: T('3') } }, { token: T('2'), symbol: 'OK', priceUsd: 1 }]); assert.equal(r.total, 5000); assert.deepEqual(r.open.map((o) => [o.symbol, o.usd, o.counted]), [['OK', 5000, true], ['USDG', null, false]]); });
test('a token that only shares its name still counts', async () => { const r = await run([{ token: T('1'), symbol: 'CAT', priceUsd: 1, lookalike: { shared: true } }]); assert.equal(r.total, 5000); assert.equal(r.open[0].usd, 5000); });
test('missing decimals: unread, never a guessed amount', async () => { const r = await run([{ token: T('1'), symbol: 'A', priceUsd: 1 }], { ['decimals' + T('1')]: bad }); assert.equal(r.total, 0); assert.equal(r.failed, 1); assert.deepEqual(r.open.map((o) => [o.decimals, o.usd, o.canTake > 0n]), [[null, null, true]]); });
test('no price: what can be taken comes before what cannot', async () => { const r = await run([{ token: T('1'), symbol: 'EMPTY' }, { token: T('2'), symbol: 'FULL' }], { ['balanceOf' + T('1')]: ok(0n) }); assert.deepEqual(r.open.map((o) => o.symbol), ['FULL', 'EMPTY']); });

test('a network that does not answer is never read as "no permissions"', async () => {
  const p = pub(); p.multicall = async ({ contracts }) => contracts.map((c) => (contracts.some((x) => x.functionName === 'allowance') ? bad : ok(c.functionName === 'decimals' ? 6 : 1n)));
  const r = await exposure(p, T('9'), [{ token: T('1'), symbol: 'A', priceUsd: 1 }], [{ address: T('8') }], { wait: 1 }); assert.equal(r.open.length, 0); assert.equal(r.missing, 1);
});
test('an answer that comes on the second try counts, and a contract that always refuses is not "missing"', async () => {
  let n = 0; const p = pub(); p.multicall = async ({ contracts }) => contracts.map((c) => (c.functionName !== 'allowance' ? ok(c.functionName === 'decimals' ? 6 : 5n) : c.address === T('2') ? bad : n++ ? ok(3n) : bad));
  const r = await exposure(p, T('9'), [{ token: T('1'), symbol: 'A' }, { token: T('2'), symbol: 'B' }], [{ address: T('8') }], { wait: 1 }); assert.deepEqual(r.open.map((o) => [o.symbol, o.canTake]), [['A', 3n]]); assert.equal(r.missing, 0); assert.equal(r.failed, 1);
});
test('spenders inside Permit2 are listed, expired ones are not', async () => {
  const far = 9e9, spend = [{ address: PERMIT2, name: 'Permit2' }, { address: T('7') }, { address: T('6') }];
  const p = pub(); p.multicall = async ({ contracts }) => contracts.map((c) => (c.address === PERMIT2 ? ok(c.args[2] === T('7') ? [2n ** 160n - 1n, far, 0] : [5n, 1, 0]) : c.functionName === 'allowance' ? ok(c.args[1] === PERMIT2 ? 900n : 0n) : ok(c.functionName === 'decimals' ? 6 : 1000n)));
  const r = await exposure(p, T('9'), [{ token: T('1'), symbol: 'A' }], spend, { wait: 1 }); assert.deepEqual(r.open.map((o) => [o.spender, o.via, o.canTake]).sort(), [[PERMIT2, false, 900n], [T('7'), true, 900n]].sort());
});

test('a token that burns the gas of a shared request cannot hide the permissions of the others', async () => {
  const p = pub(); p.multicall = async ({ contracts }) => { const burnt = contracts.some((c) => c.address === T('2') && c.functionName === 'allowance'); return contracts.map((c) => (c.functionName === 'getChainId' ? ok(1n) : c.functionName === 'allowance' ? (burnt ? bad : ok(7n)) : ok(c.functionName === 'decimals' ? 6 : 9n))); };
  const r = await exposure(p, T('9'), [{ token: T('2'), symbol: 'EVIL' }, { token: T('1'), symbol: 'GOOD' }], [{ address: T('8') }], { wait: 1 }); assert.deepEqual(r.open.map((o) => [o.symbol, o.canTake]), [['GOOD', 7n]]);
});

test('a permission written into the token for everybody is not yours: hidden when empty, named when you hold it', async () => {
  const toks = [{ token: T('1'), symbol: 'HELD', priceUsd: 1 }, { token: T('2'), symbol: 'EMPTY', priceUsd: 1 }, { token: T('3'), symbol: 'MINE', priceUsd: 1 }], all = (c) => c.address !== T('3') && 5000_000000n;
  const r = await exposure(pub({ ['balanceOf' + T('2')]: ok(0n) }), T('9'), toks, [{ address: T('8') }], { wait: 1 }, all); assert.deepEqual(r.open.map((o) => [o.symbol, o.builtin]).sort(), [['HELD', true], ['MINE', false]]); assert.equal(r.hidden, 1);
});

test('an approval larger than what everybody gets was granted by the owner, so it stays listed and closable', async () => {
  const r = await exposure(pub({ ['balanceOf' + T('1')]: ok(0n) }), T('9'), [{ token: T('1'), symbol: 'A' }], [{ address: T('8') }], { wait: 1 }, () => 7n); assert.deepEqual(r.open.map((o) => o.builtin), [false]); assert.equal(r.hidden, 0);
});

test('a wallet that handed itself to an unknown contract never gets a reassuring answer; a known smart account does', async () => {
  const go = (to) => exposure({ ...pub({ ['allowance' + T('1')]: ok(0n) }), getCode: async () => '0xef0100' + to.slice(2) }, T('9'), [{ token: T('1'), symbol: 'A', priceUsd: 1 }], [{ address: T('8') }], { wait: 1 });
  const odd = await go(T('5')), known = await go('0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B'); assert.equal(odd.delegate.address, T('5')); assert.equal(odd.contract, false); assert.equal(verdict(odd).level, 'delegate'); assert.equal(known.delegate.name, 'MetaMask smart account'); assert.equal(verdict(known).level, 'none');
});
test('a held token that refuses to answer is "partial", not "nothing open"', async () => {
  const r = await run([{ token: T('1'), symbol: 'A', priceUsd: 1 }], { ['allowance' + T('1')]: bad }); assert.deepEqual(r.mute, ['A']); assert.equal(r.missing, 0); assert.equal(verdict(r).level, 'partial');
});
test('the long list is asked only for tokens the wallet holds, and finds a rare contract there', async () => {
  const asked = [], p = pub({ ['balanceOf' + T('2')]: ok(0n) }), m = p.multicall; p.multicall = async (q) => { for (const c of q.contracts) if (c.functionName === 'allowance' && c.args[0] === T('9')) asked.push(c.address + c.args[1]); return (await m(q)).map((x, i) => (q.contracts[i].functionName === 'allowance' ? ok(q.contracts[i].args[1] === T('7') ? 3n : 0n) : x)); };
  const r = await exposure(p, T('9'), [{ token: T('1'), symbol: 'HELD', priceUsd: 1 }, { token: T('2'), symbol: 'EMPTY' }], [{ address: T('8') }], { wait: 1, wide: [T('7'), T('8')] });
  assert.deepEqual(r.open.map((o) => [o.symbol, o.spender]), [['HELD', T('7')]]); assert.deepEqual(asked.sort(), [T('1') + T('7'), T('1') + T('8'), T('2') + T('8')].sort()); assert.equal(r.wideChecked, 2);
});
test('the chain clock decides whether a Permit2 permission ran out, not a device clock that is fast', async () => {
  const at = 1_000_000, p = pub(); p.getBlock = async () => ({ timestamp: BigInt(at) }); p.multicall = async ({ contracts }) => contracts.map((c) => (c.address === PERMIT2 ? ok([5n, c.args[2] === T('7') ? at : at - 1, 0]) : c.functionName === 'allowance' ? ok(c.args[1] === PERMIT2 ? 9n : 0n) : ok(c.functionName === 'decimals' ? 6 : 9n)));
  const r = await exposure(p, T('9'), [{ token: T('1'), symbol: 'A' }], [{ address: PERMIT2 }, { address: T('7') }, { address: T('6') }], { wait: 1 }); assert.deepEqual(r.open.filter((o) => o.via).map((o) => o.spender), [T('7')]);
});
