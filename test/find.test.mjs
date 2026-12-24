import test from 'node:test'; import assert from 'node:assert/strict'; import { encodeAbiParameters } from 'viem'; import { createFind, createLogos, mayShow } from '../server/find.mjs';
const A = (n) => '0x' + String(n).padStart(40, 'b'), ok = (j) => ({ ok: true, json: async () => j }), IMG = (n) => `https://cdn.dexscreener.com/cms/images/${n}?width=800&height=800`;
const list = async () => ({ items: [], extra: [] }), str = (s) => encodeAbiParameters([{ type: 'string' }], [s]);
const G = (rows) => ({ data: rows.map((r, i) => ({ id: 'p' + i, attributes: { volume_usd: { h24: String(r.v) }, base_token_price_usd: '2', transactions: { h24: { buyers: r.b } } }, relationships: { base_token: { data: { id: 't' + r.n } }, quote_token: { data: { id: 'w' } } } })), included: [{ id: 'w', attributes: { address: A(99), symbol: 'WETH', name: 'WETH' } }, ...rows.map((r) => ({ id: 't' + r.n, attributes: { address: A(r.n), symbol: r.s, name: r.s, image_url: null } }))] });
const make = (get, o = {}) => createFind({ sources: list, logos: createLogos({ get }), get, gap: 0, ...o });
test('a name finds quiet tokens too, adds up their pools, and says when hardly anyone buys', async () => {
  const get = async (u) => (/search/.test(u) ? ok(G([{ n: 1, s: 'HOODY', v: 5, b: 3 }, { n: 1, s: 'HOODY', v: 6, b: 4 }, { n: 2, s: 'HOOD', v: 1, b: 90 }])) : ok([{ baseToken: { address: A(1) }, info: { imageUrl: IMG('x') } }]));
  const r = (await make(get)('hood')).items; assert.deepEqual(r.map((t) => [t.symbol, t.volume24hUsd, t.thin]), [['HOOD', 1, false], ['HOODY', 11, true]]); assert.match(r[1].image, /width=64/); assert.equal(r[0].image, null);
});
test('an address is read from the chain, with or without a market', async () => {
  const call = async (m, [{ data }]) => str(data === '0x95d89b41' ? 'QUIET' : 'Quiet Token'); let r = (await make(async () => ok([]), { call })(A(5))).items[0]; assert.equal(r.name, 'Quiet Token'); assert.equal(r.volume24hUsd, 0);
  r = (await make(async () => ({ ok: false, status: 500 }), { call })(A(5))).items[0]; assert.equal(r.volume24hUsd, null, 'a market site that is down is not the same as no trades');
  assert.deepEqual((await make(async () => ok([]), { call: async () => '0x' })(A(6))).items, []); await assert.rejects(make(async () => ok([]), { call: async () => { throw new Error('down'); } })(A(7)));
});
test('a copy of a known token is flagged and gets no picture', async () => { const NV = { token: '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC', symbol: 'NVDA', name: 'NVIDIA', kind: 'stock' }; const get = async (u) => (/search/.test(u) ? ok(G([{ n: 3, s: 'NVDA', v: 9, b: 80 }])) : ok([{ baseToken: { address: A(3) }, info: { imageUrl: IMG('fake') } }])); const r = (await make(get, { sources: async () => ({ items: [NV], extra: [] }) })('nvda')).items[0]; assert.equal(r.lookalike.of, 'NVDA'); assert.equal(r.image, null); });
test('pictures only come from the known host, never for stock tokens', async () => { const l = createLogos({ get: async () => ok([{ baseToken: { address: A(1) }, info: { imageUrl: 'https://evil.example/x.png' } }]) }), t = { token: A(1), kind: 'token', image: null, lookalike: null }; await l.want([t]); assert.equal(l.dress(t).image, null); assert.equal(mayShow({ kind: 'stock' }), false); });
test('too many searches at once are turned away, half an address asks nobody', async () => { let n = 0; const get = async () => { n++; return new Promise(() => {}); }; const f = make(get, { line: 2 }); f('aa'); f('bb'); await new Promise((k) => setTimeout(k, 5)); await assert.rejects(f('cc'), (e) => e.busy); assert.equal(n, 1); assert.deepEqual(await f('0x12'), { items: [] }); });
test('when the first market site refuses, the second one answers; if it knows nothing either, that is not "no such token"', async () => {
  const get = (pairs) => async (u) => (/geckoterminal/.test(u) ? { ok: false, status: 429 } : /dex\/search/.test(u) ? ok({ pairs }) : ok([]));
  const p = (chainId, n) => ({ chainId, baseToken: { address: A(n), symbol: 'PEPE', name: 'Pepe' }, volume: { h24: 7 }, priceUsd: '1' });
  assert.deepEqual((await make(get([p('base', 1), p('robinhood', 2)]))('pepe')).items.map((t) => t.token.toLowerCase()), [A(2)]); await assert.rejects(make(get([p('base', 1)]))('pepe'));
});
test('an unknown number of buyers is said, never passed over', async () => {
  const call = async () => str('QUIET'), pair = (buys) => [{ baseToken: { address: A(5) }, volume: { h24: 9e6 }, txns: { h24: { buys } } }];
  const thin = async (get) => (await make(get, { call })(A(5))).items[0].thin;
  assert.equal(await thin(async () => ok(pair(12))), true); assert.equal(await thin(async () => ok(pair(5000))), 'unknown'); assert.equal(await thin(async () => ({ ok: false, status: 500 })), 'unknown');
});
test('one visitor has one search running, others still get theirs', async () => {
  let free; const wait = new Promise((k) => { free = k; }), get = async (u) => { if (/query=aa/.test(u)) await wait; return ok(G([{ n: 1, s: 'aabbcc', v: 1, b: 50 }])); }, f = make(async (u) => (/search/.test(u) ? get(u) : ok([])));
  const one = f('aa', 'x'); await assert.rejects(f('bb', 'x'), (e) => e.busy); const two = f('cc', 'y'); free(); assert.equal((await one).items.length, 1); assert.equal((await two).items.length, 1); assert.equal((await f('bb', 'x')).items.length, 1);
});
