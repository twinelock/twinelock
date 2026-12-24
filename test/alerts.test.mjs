// Alerts: one offline browser is retried alone, a key replacement is repeated until the chain says it is over, and wallet alerts ignore fakes.
import test, { after } from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http'; import { DatabaseSync } from 'node:sqlite'; import { mkdtempSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, sep } from 'node:path'; import { pathToFileURL } from 'node:url'; import { createECDH, randomBytes } from 'node:crypto';
import { encodeAbiParameters, encodeEventTopics } from 'viem'; import { createVault } from '../server/vault.mjs'; import { createPush } from '../server/push.mjs'; import { createWatch, DAILY, PERMIT2 } from '../server/watch.mjs'; import ABI from '../web/src/vault-abi.json' with { type: 'json' };
const VAULT = '0x' + '11'.repeat(20), OWNER = '0x' + 'ab'.repeat(20), H = '0x' + '22'.repeat(32), old = Math.floor(Date.now() / 1000) - 3 * 86400, quiet = () => {};
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f) => { for (let i = 0; i < 80 && !f(); i++) await wait(50); assert.ok(f()); };
const sub = (n) => { const e = createECDH('prime256v1'); e.generateKeys(); return { endpoint: 'https://fcm.googleapis.com/fcm/send/' + n, keys: { p256dh: e.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } }; };
const setup = () => { const db = new DatabaseSync(':memory:'), dir = mkdtempSync(join(tmpdir(), 'tl-')), sent = [], fail = new Set(); const push = createPush(db, pathToFileURL(dir + sep), 'https://twinelock.cloud', { log: quiet, transport: async (s, body, ttl, urgency) => { const n = s.endpoint.split('/').pop(), code = fail.has(n) && 503; if (code) throw Object.assign(new Error('x'), { statusCode: code }); sent.push([n, JSON.parse(body).kind, urgency, JSON.parse(body).sym, ...('more' in JSON.parse(body) ? [JSON.parse(body).more] : [])]); } }); return { db, dir, sent, fail, push }; };
let logs = [], bad = false; const HUGE = '0x' + 'ee'.repeat(20); const asked = [];
const srv = http.createServer((q, r) => { let s = ''; q.on('data', (d) => (s += d)).on('end', () => { const one = (j) => { if (j.method === 'eth_getLogs') { asked.push(j.params[0]); const all = j.params[0].topics[1]; if (Array.isArray(all) && all.some((x) => x.endsWith(HUGE.slice(2)))) return { jsonrpc: '2.0', id: j.id, error: { code: -32000, message: 'logs matched by query exceeds limit of 10000' } }; if (bad && !(bad === 'internal error' && all[0].endsWith('01'))) return { jsonrpc: '2.0', id: j.id, error: { code: -32005, message: bad } }; } return { jsonrpc: '2.0', id: j.id, result: { eth_blockNumber: () => '0x100', eth_getBlockByNumber: () => ({ number: '0x32', timestamp: '0x' + old.toString(16), hash: H, transactions: [] }), eth_getLogs: () => logs }[j.method]?.() }; }; const b = JSON.parse(s); r.end(JSON.stringify(Array.isArray(b) ? b.map(one) : one(b))); }); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const rpc = `http://127.0.0.1:${srv.address().port}`; after(() => { srv.close(); setTimeout(() => process.exit(process.exitCode ?? 0), 50); });
const ev = (eventName, args, data, i) => ({ address: VAULT, blockNumber: '0x32', logIndex: '0x' + i, transactionIndex: '0x0', transactionHash: H, blockHash: H, removed: false, topics: encodeEventTopics({ abi: ABI.vault, eventName, args }), data });

test('only the browser that failed is retried', async () => {
  const { push, sent, fail, db } = setup(); push.subscribe(sub('a'), 'a:' + OWNER); push.subscribe(sub('b'), 'a:' + OWNER); fail.add('b');
  push.queue('1', 'a:' + OWNER, { kind: 'withdraw' }); await push.flush(); db.exec('UPDATE pushq SET due=0'); await push.flush(); assert.deepEqual(sent.map((x) => x[0]), ['a']);
  fail.clear(); db.exec('UPDATE pushq SET due=0'); await push.flush(); assert.deepEqual(sent.map((x) => x[0]), ['a', 'b']); assert.equal(db.prepare('SELECT COUNT(*) n FROM pushq').get().n, 0);
  const s = sub('c'); s.keys.p256dh = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url'); assert.throws(() => push.subscribe(s, 'a:' + OWNER), /bad subscription/);
  fail.add('d'); assert.equal(await push.confirm(sub('d'), 'w:' + OWNER, null, { kind: 'watching' }), false); assert.equal(db.prepare('SELECT COUNT(*) n FROM pushsub').get().n, 2);
});
test('key replacement: told late, told again, over only when the chain logs it', async () => {
  const { push, sent, db, dir } = setup(), file = join(dir, 'd.json'); push.subscribe(sub('a'), 'a:' + OWNER); logs = [ev('RecoveryStarted', { owner: OWNER }, encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint64' }], [H, 99n]), 0)];
  writeFileSync(file, JSON.stringify({ network: 'vault-local', chainId: 1, rpc, vault: VAULT, vaultBlock: 1 })); createVault({ db, file, push, log: quiet }); const row = () => db.prepare('SELECT * FROM vremind').get();
  await until(row); await push.flush(); assert.deepEqual(sent, [['a', 'recovery', 'high', undefined]]);
  db.exec('UPDATE vremind SET due=0'); await until(() => row().due > Date.now() + 8e7); await push.flush(); assert.equal(sent.length, 2);
  logs = [...logs, ev('RecoveryCancelled', { owner: OWNER }, '0x', 1)]; await until(() => !row()); await wait(1200); await push.flush(); assert.equal(sent.length, 2); // over: no more reminders, and three-day-old news of the cancel is not sent
});
test('wallet alerts: real tokens only, no zero amounts, one per transaction, nothing lost on an outage', async () => {
  const { push, sent, db } = setup(), T = '0x' + '33'.repeat(20), T2 = '0x' + '44'.repeat(20), pad = (a) => '0x' + a.slice(2).padStart(64, '0'), A = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', X = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', L = (t, tx, v) => ({ address: T, topics: [t, pad(OWNER), pad(VAULT)], data: '0x' + v.toString(16).padStart(64, '0'), transactionHash: tx });
  push.subscribe(sub('a'), 'w:' + OWNER); logs = []; const w = createWatch({ waits: [], db, push, rpc, every: 1e9, log: quiet, tokens: async () => [{ token: T, symbol: 'NVDA' }, { token: T2, symbol: 'SPY' }, { token: '0x' + '00'.repeat(20), symbol: 'ETH' }] }); await w.ready;
  const again = async () => { db.exec("UPDATE wmeta SET v=100"); await w.step(); await push.flush(); }; asked.length = 0;
  logs = [L(A, '0x1', 5), L(A, '0x2', 0), L(X, '0x3', 0), L(A, '0x4', 5), L(X, '0x4', 5)]; bad = 'Too Many Requests'; await again(); assert.equal(db.prepare('SELECT v FROM wmeta').get().v, 100); // an outage: read again
  bad = 'logs are down'; await again(); assert.equal(db.prepare('SELECT v FROM wmeta').get().v, 100); assert.equal(db.prepare('SELECT COUNT(*) n FROM wheavy').get().n, 0); // every question refused: also an outage
  bad = 'internal error'; await again(); assert.equal(db.prepare('SELECT next FROM wheavy').get().next, 100); db.exec('DELETE FROM wheavy'); bad = false; // refused for this wallet: its own lane, from the same place
  await again();
  assert.deepEqual(sent.map((x) => [x[1], x[3]]), [['permit', 'NVDA'], ['left', 'NVDA']]); assert.deepEqual(asked[0].address, [T, T2, PERMIT2]);
  logs = [...Array(30)].map((_, i) => L(X, '0x9' + i, 1)); await again(); assert.equal(sent.length, 1 + DAILY + 1); assert.deepEqual([sent.at(-2)[4], sent.at(-1)[4]], [false, true]); // one permission, five times leaving, then the hourly summary
  logs = [{ ...L(X, '0x8', 1), address: T2 }]; await again(); assert.deepEqual(sent.at(-1).slice(1), ['left', 'high', 'SPY', false]); // the flood muted only its own token
  logs = [L(A, '0x7', 1)]; await again(); assert.equal(sent.at(-1)[1], 'permit'); // nor its other kind
  push.subscribe(sub('z'), 'w:' + HUGE); sent.length = 0; logs = [{ ...L(X, '0x6', 1), address: T2 }]; await again(); assert.ok(sent.some((x) => x.join() === 'a,left,high,SPY,false')); assert.ok(db.prepare('SELECT v FROM wmeta').get().v > 200); // one huge address does not stop the others
  assert.ok(sent.some((x) => x[0] === 'z' && x[1] === 'lots')); for (let i = 0; i < 6; i++) await w.step(); assert.equal(db.prepare('SELECT COUNT(*) n FROM wheavy').get().n, 0); // and its owner is told, not skipped in silence
});
test('an alert address that two URL parsers read differently is refused', () => {
  const { push, db } = setup();
  for (const h of ["127.0.0.1;.fcm.googleapis.com", "127.0.0.1'.fcm.googleapis.com", '127.0.0.1`.fcm.googleapis.com', '127.0.0.1{.fcm.googleapis.com', 'x\\.fcm.googleapis.com', 'a@fcm.googleapis.com', 'evil.com#.fcm.googleapis.com', 'fcm.googleapis.com.evil.com', 'fcm.googleapis.com:8443', 'fcm.googleapis.com:443', 'fcm.googleapis.com.', 'FCM.googleapis.com']) {
    const s = sub('x'); s.endpoint = 'https://' + h + '/x'; assert.throws(() => push.subscribe(s, 'w:' + OWNER), /bad subscription/, h);
  }
  for (const h of ['fcm.googleapis.com', 'web.push.apple.com', 'wns2-sg2p.notify.windows.com', 'updates.push.services.mozilla.com']) { const s = sub('x'); s.endpoint = 'https://' + h + (h.includes('windows') ? '/w/?token=BQ%2f%2b' : '/w/abc:APA91_x-y'); push.subscribe(s, 'w:' + OWNER); }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM pushsub').get().n, 4);
});

test('a permission handed out inside Permit2 is told once, only for tokens on the list, and turning alerts off leaves no address behind', async () => {
  const { push, sent, db } = setup(), T = '0x' + '33'.repeat(20), pad = (a) => '0x' + a.slice(2).padStart(64, '0'), P = '0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b', bad20 = '0x' + '66'.repeat(20), L = (tx, token, amount) => ({ address: PERMIT2, topics: [P, pad(OWNER), pad(token), pad(bad20)], data: '0x' + amount.toString(16).padStart(64, '0') + 'ff'.padStart(64, '0'), transactionHash: tx });
  bad = false; push.subscribe(sub('a'), 'w:' + OWNER); logs = []; const w = createWatch({ waits: [], db, push, rpc, every: 1e9, log: quiet, tokens: async () => [{ token: T, symbol: 'NVDA' }] }); await w.ready;
  logs = [L('0x1', T, 5), L('0x2', T, 5), L('0x3', '0x' + '55'.repeat(20), 5), L('0x4', T, 0)]; db.exec('UPDATE wmeta SET v=100'); await w.step(); await push.flush();
  assert.deepEqual(sent.map((x) => [x[1], x[3]]), [['permit', 'NVDA']]); assert.ok(db.prepare('SELECT COUNT(*) n FROM wday').get().n > 0);
  push.subscribe(sub('a'), 'w:' + OWNER, false); w.forget(OWNER); assert.equal(db.prepare('SELECT COUNT(*) n FROM wday').get().n, 0);
});
test('one browser cannot take every watch place', () => { const { push } = setup(); for (let i = 1; i <= 8; i++) push.subscribe(sub('a'), 'w:0x' + String(i).padStart(40, '0')); assert.throws(() => push.subscribe(sub('a'), 'w:0x' + '9'.repeat(40)), /eight wallets/); push.subscribe(sub('a'), 'w:0x' + '1'.padStart(40, '0')); });

test('a known Permit2 spender does not hide a new one beside it, and a raised amount is told again', async () => {
  const { push, sent, db } = setup(), T = '0x' + '33'.repeat(20), pad = (a) => '0x' + a.slice(2).padStart(64, '0'), P = '0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b', K = '0x' + '66'.repeat(20), N = '0x' + '77'.repeat(20), L = (tx, who, amount) => ({ address: PERMIT2, topics: [P, pad(OWNER), pad(T), pad(who)], data: '0x' + amount.toString(16).padStart(64, '0') + 'ff'.padStart(64, '0'), transactionHash: tx });
  bad = false; push.subscribe(sub('a'), 'w:' + OWNER); logs = []; const w = createWatch({ waits: [], db, push, rpc, every: 1e9, log: quiet, tokens: async () => [{ token: T, symbol: 'NVDA' }] }); await w.ready;
  const go = async (l) => { sent.length = 0; logs = l; db.exec('UPDATE wmeta SET v=100'); await w.step(); await push.flush(); return sent.length; };
  assert.equal(await go([L('0x1', K, 100)]), 1); assert.equal(await go([L('0x2', K, 100)]), 0); assert.equal(await go([L('0x3', K, 100), L('0x3', N, 100)]), 1); assert.equal(await go([L('0x4', K, 100000)]), 1);
});
test('turning alerts off takes no patterns: one caller cannot clear what belongs to others', async () => {
  const { push, db } = setup(); logs = []; const w = createWatch({ waits: [], db, push, rpc, every: 1e9, log: quiet, tokens: async () => [] }); await w.ready; db.prepare('INSERT INTO wday VALUES(?,?,1)').run(OWNER + ':x', '2099-01-01');
  assert.throws(() => push.subscribe({ endpoint: 'x' }, 'w:%', false), /bad topic/); w.forget('%'); assert.equal(db.prepare('SELECT COUNT(*) n FROM wday').get().n, 1);
  const s = sub('b'); s.endpoint += '#1'; assert.throws(() => push.subscribe(s, 'w:' + OWNER), /bad subscription/);
});

test('a new Permit2 spender is told even when tokens leave in the same transaction', async () => {
  const { push, sent, db } = setup(), T = '0x' + '33'.repeat(20), pad = (a) => '0x' + a.slice(2).padStart(64, '0'), N = '0x' + '77'.repeat(20), w64 = (n) => n.toString(16).padStart(64, '0');
  const both = (tx) => [{ address: PERMIT2, topics: ['0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b', pad(OWNER), pad(T), pad(N)], data: '0x' + w64(100) + w64(255), transactionHash: tx }, { address: T, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', pad(OWNER), pad(N)], data: '0x' + w64(5), transactionHash: tx }];
  bad = false; push.subscribe(sub('a'), 'w:' + OWNER); logs = []; const w = createWatch({ waits: [], db, push, rpc, every: 1e9, log: quiet, tokens: async () => [{ token: T, symbol: 'NVDA' }] }); await w.ready;
  const go = async (l) => { sent.length = 0; logs = l; db.exec('UPDATE wmeta SET v=100'); await w.step(); await push.flush(); return sent.map((x) => x[1]).sort(); };
  assert.deepEqual(await go(both('0x1')), ['left', 'permit']); assert.deepEqual(await go(both('0x2')), ['left']);
});
test('one browser, one spelling: escapes and extra queries are refused', () => {
  const { push } = setup(); for (const e of ['https://fcm.googleapis.com/fcm/send/%61', 'https://fcm.googleapis.com/fcm/send/a?x=1', 'https://wns2.notify.windows.com/w/?token=a&x=1', 'https://wns2.notify.windows.com/w/?token=a%2f%2B', 'https://wns2.notify.windows.com/w/?token=%61']) { const s = sub('x'); s.endpoint = e; assert.throws(() => push.subscribe(s, 'w:' + OWNER), /bad subscription/, e); }
});

test('a plain permission is told beside a transfer too, once per spender', async () => {
  const { push, sent, db } = setup(), T = '0x' + '33'.repeat(20), pad = (a) => '0x' + a.slice(2).padStart(64, '0'), N = '0x' + '77'.repeat(20), M = '0x' + '78'.repeat(20), w64 = (n) => '0x' + n.toString(16).padStart(64, '0');
  const both = (tx, who, n) => [{ address: T, topics: ['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', pad(OWNER), pad(who)], data: w64(n), transactionHash: tx }, { address: T, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', pad(OWNER), pad(who)], data: w64(5), transactionHash: tx }];
  bad = false; push.subscribe(sub('a'), 'w:' + OWNER); logs = []; const w = createWatch({ waits: [], db, push, rpc, every: 1e9, log: quiet, tokens: async () => [{ token: T, symbol: 'NVDA' }] }); await w.ready;
  const go = async (l) => { sent.length = 0; logs = l; db.exec('UPDATE wmeta SET v=100'); await w.step(); await push.flush(); return sent.map((x) => x[1]).sort(); };
  assert.deepEqual(await go(both('0x1', N, 100)), ['left', 'permit']); assert.deepEqual(await go(both('0x2', N, 95)), ['left']); assert.deepEqual(await go(both('0x3', M, 100)), ['left', 'permit']);
});

test('forgotten wallet alerts end after 180 days, with two reminders; a visit keeps them, vault alerts stay', async () => {
  const { push, sent, db } = setup(), D = 864e5, t0 = Date.now(), at = async (d) => { sent.length = 0; await push.tidy(t0 + d * D); await push.flush(); return sent.map((x) => x.slice(0, 2).join()); };
  const a = sub('a'), b = sub('b'); push.subscribe(a, 'w:' + OWNER); push.subscribe(a, 'a:' + OWNER); push.subscribe(b, 'w:' + OWNER);
  assert.deepEqual(await at(149), []); assert.deepEqual((await at(151)).sort(), ['a,renew', 'b,renew']); assert.deepEqual(await at(152), []); assert.deepEqual(await at(165), []);
  assert.equal(push.seen(b.endpoint, 'w:' + OWNER), true); db.prepare('UPDATE pushtopic SET seen=? WHERE endpoint=?').run(t0 + 165 * D, b.endpoint);
  assert.deepEqual(await at(174), ['a,renew']); assert.deepEqual(await at(175), []); assert.deepEqual(await at(181.5), ['a,ended']);
  assert.equal(push.seen(a.endpoint, 'w:' + OWNER), false); assert.equal(push.seen(a.endpoint, 'a:' + OWNER), true); assert.equal(push.seen(b.endpoint, 'w:' + OWNER), true); assert.equal(push.seen('https://nobody', 'w:' + OWNER), false);
});
test('a list from before this change keeps its alerts', () => {
  const db = new DatabaseSync(':memory:'), dir = mkdtempSync(join(tmpdir(), 'tl-')); db.exec("CREATE TABLE pushtopic(endpoint TEXT, topic TEXT, PRIMARY KEY(endpoint, topic)); INSERT INTO pushtopic VALUES('e','w:1')");
  const push = createPush(db, pathToFileURL(dir + sep), 'https://twinelock.cloud', { log: quiet, transport: async () => {} }); assert.equal(push.seen('e', 'w:1'), true); assert.ok(db.prepare('SELECT seen FROM pushtopic').get().seen > 0);
});

test('opening the site while the last message is on its way keeps the alerts', async () => {
  const db = new DatabaseSync(':memory:'), dir = mkdtempSync(join(tmpdir(), 'tl-')), D = 864e5, t0 = Date.now(), a = sub('a'), w = 'w:' + OWNER; let visit = false;
  const push = createPush(db, pathToFileURL(dir + sep), 'https://twinelock.cloud', { log: quiet, transport: async (_, body) => { if (JSON.parse(body).kind === 'ended') visit = push.seen(a.endpoint, w); } });
  push.subscribe(a, w); db.prepare('UPDATE pushtopic SET seen=?, stage=2, warned=?').run(t0 - 200 * D, t0 - 10 * D); await Promise.all([push.tidy(t0), push.tidy(t0)]);
  assert.equal(visit, true); assert.equal(push.seen(a.endpoint, w), true); assert.equal(db.prepare('SELECT COUNT(*) n FROM pushsub').get().n, 1);
});

test('a test notification goes only to a browser on the list, and once a minute', async () => {
  const { push, sent, fail } = setup(), w = 'w:' + OWNER, s = sub('t'); push.subscribe(s, w); const n = sent.length, T0 = 1e12;
  assert.equal(await push.test(s.endpoint, w, { kind: 'test' }, T0), 'sent'); assert.equal(sent.length, n + 1);
  assert.equal(await push.test(s.endpoint, w, { kind: 'test' }, T0 + 1000), 'wait'); assert.equal(sent.length, n + 1);
  assert.equal(await push.test(s.endpoint, w, { kind: 'test' }, T0 + 61_000), 'sent');
  assert.equal(await push.test(sub('u').endpoint, w, { kind: 'test' }, T0), 'off'); // a browser we do not know
  assert.equal(await push.test(s.endpoint, 'm:' + OWNER, { kind: 'test' }, T0 + 200_000), 'off'); // a topic it never asked for
  assert.equal(await push.test(undefined, undefined, {}, T0), 'off');
  fail.add('t'); assert.notEqual(await push.test(s.endpoint, w, { kind: 'test' }, T0 + 300_000), 'sent');
});
