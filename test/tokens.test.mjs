import test from 'node:test'; import assert from 'node:assert/strict';
import { describe, lookalike, NATIVE } from '../lib/tokens.mjs'; import { aggregate, createSources, PAGES } from '../server/sources.mjs';
const A = (n) => '0x' + String(n).padStart(40, 'a');
const T = (n, symbol, name, image_url = 'https://x/y.png', address = A(n)) => ({ token: address, ...describe({ address, symbol, name, image_url }) });
const ANT = T(1, 'ANT', 'Anthropic, PBC Class A Common Stock • Robinhood Token', 'https://x/y.png', '0xbbb6c29bcc3a1028a2b54310df73f4f7a3bcb373'), NVDA = T(2, 'NVDA', 'NVIDIA • Robinhood Token', 'https://x/y.png', '0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec');
const of = (t) => lookalike(t, [ANT, NVDA, t])?.of ?? null;
test('stock tokens lose the issuer logo and suffix', () => { assert.equal(ANT.image, null); assert.equal(ANT.kind, 'stock'); assert.equal(ANT.name, 'Anthropic'); });
test('native ETH is not called WETH', () => assert.equal(T(0, 'WETH', 'WETH', 'https://w/eth.png', NATIVE).symbol, 'ETH'));
test('copies are flagged, the original and unrelated tokens are not', () => {
  assert.equal(of(T(3, 'ANTHORPIC', 'Anthorpic')), 'ANT'); assert.equal(of(T(4, 'MISSANTHROPIC', 'Missanthropic')), 'ANT'); assert.equal(of(T(5, 'NVDA', 'Nvda')), 'NVDA');
  assert.equal(of(T(6, '英伟达', '英伟达股票')), 'NVDA'); assert.equal(of(ANT), null); assert.equal(of(T(7, 'PONS', 'Pons')), null); assert.equal(of(T(8, 'CASHCAT', 'Cash Cat')), null);
  const s = [T(9, 'SHAREHOLDER', 'The Shareholder'), T(10, 'SHAREHOLDER', 'The Shareholder')]; assert.ok(lookalike(s[0], s).shared);
});
test('hidden characters and markup cannot disguise a name', () => { const t = T(11, 'N\u200bVDA', 'S&amp;P \u202eabc'); assert.equal(t.symbol, 'NVDA'); assert.equal(t.name, 'S&P abc'); assert.equal(T(12, 'X', 'X', 'javascript:alert(1)').image, null); });
const pool = (id, b, q, v) => ({ id, attributes: { volume_usd: { h24: String(v) }, base_token_price_usd: '2', quote_token_price_usd: '1' }, relationships: { base_token: { data: { id: b } }, quote_token: { data: { id: q } } } });
const inc = ['a', 'b'].map((id, i) => ({ id, attributes: { address: A(20 + i), symbol: id.toUpperCase().repeat(3), name: id, image_url: null } }));
test('volume counts both sides and a pool seen twice counts once', () => { const r = aggregate([{ data: [pool('p', 'a', 'b', 10)], included: inc }, { data: [pool('p', 'a', 'b', 10), pool('r', 'b', 'a', 5)], included: inc }]); assert.equal(r.pools, 2); assert.deepEqual(r.items.map((x) => x.volume24hUsd), [15, 15]); });
test('later pages may fail, the first may not; callers share one fetch', async () => {
  let n = 0; const body = { data: [pool('p', 'a', 'b', 10)], included: inc };
  const s = createSources({ gap: 0, get: async (u) => { n++; return /page=1&/.test(u) ? { ok: true, json: async () => body } : { ok: false, status: 429 }; } });
  const [x, y] = await Promise.all([s(), s()]); assert.equal(x.items.length, 2); assert.equal(y, x); assert.equal(n, 2 * PAGES - 1); await s(); assert.equal(n, 2 * PAGES - 1); // a refused page is asked twice
  const f = createSources({ gap: 0, get: async () => ({ ok: false, status: 500 }) }); assert.deepEqual([(await f()).items.length, (await f()).stale], [0, true]);
});
test('the issuer suffix in a name proves nothing', () => {
  const fake = T(30, 'NVDA', 'NVIDIA • Robinhood Token'); assert.equal(fake.kind, 'token'); assert.equal(fake.image, null); assert.equal(of(fake), 'NVDA');
  const lone = T(31, 'HOOD', 'Hood Inc • Robinhood Token'); assert.ok(lookalike(lone, [ANT, NVDA, lone]).claims);
});
test('letters from other alphabets do not hide a copy, short symbols included', () => {
  for (const s of ['АNТ', 'ANТ', 'NVDА', 'ΑΝΤ']) { const t = T(32, s, 'x'); const l = lookalike(t, [ANT, NVDA, t]); assert.ok(l, s); }
  assert.equal(of(T(33, 'АNТ', 'x')), 'ANT');
});
test('names that are object properties do not break the list', () => {
  const inc = ['constructor', '__proto__', 'toString', 'OK'].map((s, i) => ({ id: s, attributes: { address: A(40 + i), symbol: s, name: s, image_url: null } }));
  const r = aggregate([{ data: inc.map((t, i) => pool('q' + i, t.id, 'OK', 5)), included: inc }]); assert.equal(r.items.length, 4);
  const odd = [{ id: 'n', attributes: { address: A(50), symbol: null, name: { a: 1 }, image_url: 7 } }, inc[3]]; assert.ok(aggregate([{ data: [pool('z', 'n', 'OK', 5)], included: odd }]).items.length >= 1);
});

test('a restart keeps the last good list when GeckoTerminal refuses', async () => {
  const kept = { items: [{ token: '0x1', symbol: 'A' }], pools: 1, at: Date.now() - 3.6e6 }, no = async () => ({ ok: false, status: 429 });
  const s = await createSources({ gap: 0, get: no, store: { load: () => kept, save() {} } })(); assert.equal(s.items[0].symbol, 'A'); assert.equal(s.stale, true);
  assert.equal((await createSources({ gap: 0, get: no, store: { load: () => ({ ...kept, at: Date.now() - 3 * 864e5 }), save() {} } })()).items.length, 0);
});

test('huge volume from a handful of buyers does not enter the list, and the real token keeps its warning', () => {
  const crowd = (p, buyers) => { p.attributes.transactions = { h24: { buyers } }; return p; };
  const inc = [['real', 60], ['copy', 61], ['usd', 62]].map(([id, n]) => ({ id, attributes: { address: A(n), symbol: id === 'usd' ? 'USDX' : 'PONS', name: 'Pons', image_url: null } }));
  const r = aggregate([{ data: [crowd(pool('x', 'copy', 'usd', 6e7), 12), crowd(pool('y', 'real', 'usd', 3e6), 560)], included: inc }]);
  assert.deepEqual(r.items.map((t) => t.token.toLowerCase()).sort(), [A(60), A(62)]); assert.equal(r.skipped, 1); assert.equal(r.items[0].volume24hUsd, 3e6);
  assert.ok(r.items.find((t) => t.symbol === 'PONS').lookalike.shared);
});
test('a pool without a buyer count is kept', () => assert.equal(aggregate([{ data: [pool('p', 'a', 'b', 10)], included: inc }]).items.length, 2));

test('sharing a common first word is not posing as a stock token, sharing its symbol still is', () => {
  const USO = T(70, 'USO', 'United States Oil Fund • Robinhood Token', null, '0xa30fa36db767ad9ed3f7a60fc79526fb4d56d344');
  assert.equal(USO.kind, 'stock'); const f = (s, n) => lookalike(T(71, s, n), [USO, T(71, s, n)]); assert.equal(f('U', 'United Stables'), null); assert.equal(f('USO', 'Anything').of, 'USO');
});

test('a copy never shows the picture it brought', () => {
  const inc = [{ id: 's', attributes: { address: '0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec', symbol: 'NVDA', name: 'NVIDIA • Robinhood Token', image_url: null } }, { id: 'c', attributes: { address: A(80), symbol: '英伟达', name: 'x', image_url: 'https://x/nvidia.png' } }];
  const c = aggregate([{ data: [pool('p', 'c', 's', 10)], included: inc }]).items.find((t) => t.symbol === '英伟达'); assert.equal(c.lookalike.of, 'NVDA'); assert.equal(c.image, null);
});

test('the full name of a stock token on another symbol is still a copy', () => {
  const USO = T(70, 'USO', 'United States Oil Fund • Robinhood Token', null, '0xa30fa36db767ad9ed3f7a60fc79526fb4d56d344'), c = T(72, 'USOIL', 'United States Oil Fund'); assert.equal(lookalike(c, [USO, c]).of, 'USO');
});
test('a half failed refresh keeps the tokens it could not see, and checked tokens are always covered', async () => {
  const far = [30, 31, 32].map((n) => ({ id: 't' + n, attributes: { address: A(n), symbol: 'S' + n, name: 'n' + n, image_url: null } }));
  let refuse = false; const get = async (u) => (/page=1&/.test(u) ? { ok: true, json: async () => ({ data: [pool('p', 'a', 'b', 10)], included: inc }) } : refuse ? { ok: false, status: 429 } : { ok: true, json: async () => ({ data: [pool('z', 't30', 't31', 4)], included: far }) });
  const s = createSources({ gap: 0, get, ttl: 0, pause: 0 }); await s(); refuse = true; await s(); await new Promise((r) => setTimeout(r, 400)); const r = await s();
  assert.equal(r.items.length, 4); assert.ok(r.extra.some((t) => t.symbol === 'NVDA' && t.priceUsd === null)); assert.ok(r.extra.length >= 20);
});

test('a copy is named even when the real token had no trades today', async () => {
  const fake = [{ id: 'f', attributes: { address: A(90), symbol: 'NVDA', name: 'NVIDIA', image_url: 'https://x/y.png' } }, { id: 'g', attributes: { address: A(91), symbol: 'ZED', name: 'zed', image_url: null } }];
  const r = await createSources({ gap: 0, get: async () => ({ ok: true, json: async () => ({ data: [pool('q', 'f', 'g', 5)], included: fake }) }), ttl: 0, pause: 0 })(); const t = r.items.find((x) => x.symbol === 'NVDA'); assert.equal(t.lookalike.of, 'NVDA'); assert.equal(t.image, null);
});

test('a token that dropped off the list keeps its warning', async () => {
  const inc2 = [{ id: 'c', attributes: { address: A(80), symbol: 'ZZTOP', name: 'Zz Top • Robinhood Token', image_url: null } }, { id: 'd', attributes: { address: A(81), symbol: 'YY', name: 'yy', image_url: null } }]; let two = false;
  const s = createSources({ gap: 0, get: async () => ({ ok: true, json: async () => ({ data: two ? [pool('p', 'a', 'b', 10)] : [pool('q', 'c', 'd', 5)], included: two ? inc : inc2 }) }), ttl: 0, pause: 0 }); const one = (await s()).items.find((t) => t.symbol === 'ZZTOP'); assert.ok(one.lookalike.claims); two = true; await s(); await new Promise((r) => setTimeout(r, 400)); const r = await s(); assert.ok(r.extra.find((t) => t.symbol === 'ZZTOP').lookalike.claims);
});
