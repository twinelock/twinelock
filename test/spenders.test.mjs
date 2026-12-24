// The list of contracts to ask about: built from public events, hard to fill with junk, and never with a wallet address in it.
import test from 'node:test'; import assert from 'node:assert/strict'; import { DatabaseSync } from 'node:sqlite'; import { tally, createSpenders, WIDE, TOPICS } from '../server/spenders.mjs';
const P2 = '0x000000000022d473030f116ddee9f6b43ac78ba3', A = (n) => '0x' + n.toString(16).padStart(40, '0'), pad = (a) => '0x' + a.slice(2).padStart(64, '0'), one = '0x' + '1'.padStart(64, '0'), TOK = A(0xaaa);
const log = (token, owner, spender, data = one) => ({ address: token, topics: [TOPICS[0][0], pad(owner), pad(spender)], data }), inner = (owner, token, spender) => ({ address: P2, topics: [TOPICS[0][1], pad(owner), pad(token), pad(spender)], data: one });
test('counts wallets, not events; closed permissions, unknown tokens and the zero address do not count', () => {
  const s = tally([log(TOK, A(1), A(50)), log(TOK, A(1), A(50)), log(TOK, A(2), A(50)), log(TOK, A(3), A(51), '0x' + '0'.repeat(64)), log(A(0xbbb), A(1), A(52)), log(TOK, A(1), A(0)), inner(A(4), TOK, A(53)), inner(A(4), A(0xbbb), A(54))], new Set([TOK]));
  assert.deepEqual([...s], [[A(50), 2], [A(53), 1]]);
});
test('one flood cannot push out the rest: 25 wallets per contract and 60 contracts per token in one page', () => {
  const s = tally([...Array.from({ length: 400 }, (_, i) => log(TOK, A(i + 1), A(9000))), ...Array.from({ length: 200 }, (_, i) => log(TOK, A(1), A(10_000 + i)))], new Set([TOK])); assert.equal(s.get(A(9000)), 25); assert.equal(s.size, 60);
});
test('follows new blocks without a gap, walks the history, and keeps no wallet', async () => {
  const db = new DatabaseSync(':memory:'), seen = [], real = globalThis.fetch; let head = 9_000_000, fail = false;
  globalThis.fetch = async (_, o) => { const { method, params } = JSON.parse(o.body); if (method === 'eth_blockNumber') return Response.json({ result: '0x' + head.toString(16) }); if (fail) return Response.json({ error: { message: 'down' } }); const f = parseInt(params[0].fromBlock), t = parseInt(params[0].toBlock); seen.push([f, t]); return Response.json({ result: [log(TOK, A(0xdead01), A(777))] }); };
  try {
    const s = createSpenders({ waits: [], db, tokens: async () => [TOK], tail: 0, names: null, log: () => {} }); await s.follow(); const last = seen.at(-1)[1]; assert.equal(last, head - 20);
    head += 700; fail = true; await s.follow(); fail = false; await s.follow(); assert.equal(seen.at(-1)[0], last + 1); // a failed read is read again
    const n = seen.length; await s.back(); await s.back(); assert.notDeepEqual(seen[n], seen[n + 1]); assert.ok(seen[n + 1][1] < head);
    assert.ok(db.prepare('SELECT n FROM spender WHERE a=?').get(A(777)).n >= 4); assert.ok(!JSON.stringify(db.prepare('SELECT * FROM spender').all()).includes('dead01')); assert.ok(s.wide().wide.length <= WIDE && s.wide().wide.length > 0); assert.ok(s().every((x) => /^0x[0-9a-fA-F]{40}$/.test(x.address)));
  } finally { globalThis.fetch = real; }
});
test('a page with too many events is read in halves instead of stopping the list', async () => {
  const db = new DatabaseSync(':memory:'), real = globalThis.fetch, got = [];
  globalThis.fetch = async (_, o) => { const { method, params } = JSON.parse(o.body); if (method === 'eth_blockNumber') return Response.json({ result: '0x895440' }); const f = parseInt(params[0].fromBlock), t = parseInt(params[0].toBlock); if (t - f > 1000) return Response.json({ error: { message: 'logs matched by query exceeds limit of 10000' } }); got.push([f, t]); return Response.json({ result: [] }); };
  try { const s = createSpenders({ waits: [], db, tokens: async () => [TOK], tail: 0, names: null, log: () => {} }); await s.follow(); got.sort((a, b) => a[0] - b[0]); assert.ok(got.length > 1); got.forEach((g, i) => i && assert.equal(g[0], got[i - 1][1] + 1)); assert.equal(got.at(-1)[1], 0x895440 - 20); } finally { globalThis.fetch = real; }
});
test('one flooded token in one block costs that token, not the others beside it', async () => {
  const { DatabaseSync } = await import('node:sqlite'), { createServer } = await import('node:http'), said = [];
  const T = [1, 2, 3].map((n) => '0x' + String(n).padStart(40, '0')), good = '0x' + 'ab'.repeat(20), pad = (a) => '0x' + a.slice(2).padStart(64, '0');
  const srv = createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)).on('end', () => { const { method, params } = JSON.parse(b), a = params[0]?.address ?? []; r.end(JSON.stringify(method === 'eth_blockNumber' ? { result: '0x1000' } : a.includes(T[0]) && parseInt(params[0].fromBlock) <= 4000 && parseInt(params[0].toBlock) >= 4000 ? { error: { message: 'logs matched by query exceeds limit of 10000' } } : { result: a.includes(T[2]) && parseInt(params[0].fromBlock) <= 4000 && parseInt(params[0].toBlock) >= 4000 ? [{ address: T[2], topics: ['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', pad(good), pad(good)], data: pad('0x5') }] : [] })); }); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const db = new DatabaseSync(':memory:'), s = createSpenders({ waits: [], db, tokens: async () => T, rpc: `http://127.0.0.1:${srv.address().port}`, names: null, tail: 0, log: (...x) => said.push(x.join(' ')) });
  await s.follow(); srv.close();
  assert.equal(db.prepare('SELECT n FROM spender WHERE a=?').get(good)?.n, 1); assert.ok(said.some((x) => x.includes('block 4000') && x.includes(T[0])));
});
test('no label is earned by being allowed often', async () => { const { DatabaseSync } = await import('node:sqlite'), s = createSpenders({ waits: [], db: new DatabaseSync(':memory:'), tokens: async () => [], names: null, tail: 0 }); assert.ok(s().every((x) => !('often' in x))); assert.equal(s().find((x) => /^0x204faca1/i.test(x.address)).name, 'Uniswap Universal Router'); });
test('a flood on every block ends: bounded requests, and the place in the chain moves on', async () => {
  const { DatabaseSync } = await import('node:sqlite'), { createServer } = await import('node:http'), said = []; let asked = 0;
  const srv = createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)).on('end', () => { const { method } = JSON.parse(b); if (method === 'eth_blockNumber') return r.end('{"result":"0x1000"}'); asked++; r.end('{"error":{"message":"logs matched by query exceeds limit of 10000"}}'); }); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); const db = new DatabaseSync(':memory:');
  await createSpenders({ waits: [], db, tokens: async () => ['0x' + '1'.padStart(40, '0')], rpc: `http://127.0.0.1:${srv.address().port}`, names: null, tail: 0, log: (...x) => said.push(x.join(' ')) }).follow(); srv.close();
  assert.ok(asked <= 48 * 2, String(asked)); assert.ok(db.prepare("SELECT v FROM smeta WHERE k='next'").get().v > 4000); assert.ok(said.some((x) => /skipped/.test(x)));
});
