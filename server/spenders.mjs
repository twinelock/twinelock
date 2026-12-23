// Which contracts Robinhood Chain wallets most often allow to move their tokens. Sampled from public Approval events; no wallet address is kept.
import { getAddress } from 'viem';
import SEED from './spenders-seed.json' with { type: 'json' }; // our own sample of 2026-12-22, so a new server can answer before its first sample
const RPC = 'https://rpc.mainnet.chain.robinhood.com', APPROVAL = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';
// Permit2 keeps a list of its own: those spenders never show up in a token's Approval events
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3', P2 = ['0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b', '0xc6a377bfc4eb120024a8ac08eef205be16b817020812c73223e81d1bdb9708ec'];
// names only for addresses their makers publish themselves for this chain, compared by hand on 2026-12-24: Uniswap's docs and SDK, 0x's settler repository.
// How often a contract is allowed never earns it a kinder word: anyone can allow their own contract from a thousand wallets
const NAMES = { '0x000000000022d473030f116ddee9f6b43ac78ba3': 'Permit2', '0x8876789976decbfcbbbe364623c63652db8c0904': 'Uniswap Universal Router', '0x204faca1764b154221e35c0d20abb3c525710498': 'Uniswap Universal Router', '0xcaf681a66d020601342297493863e78c959e5cb2': 'Uniswap SwapRouter02', '0x58daec3116aae6d93017baaea7749052e8a04fa7': 'Uniswap PositionManager', '0x0000000000001ff3684f28c67538d4d072c22734': '0x AllowanceHolder' };
const VIA_P2 = ['0x8876789976decbfcbbbe364623c63652db8c0904', '0x204faca1764b154221e35c0d20abb3c525710498', '0x58daec3116aae6d93017baaea7749052e8a04fa7']; // most often allowed inside Permit2 on 2026-12-23
const PINNED = [...new Set([...Object.keys(NAMES), ...VIA_P2, ...SEED.slice(0, 15).map(([a]) => a)])]; // always checked, whatever the sample says
const OWN = SEED.slice(0, 500).map(([a]) => a); // our own sample keeps its places: made-up traffic can add contracts to the long list, not push these out
export const WIDE = 800, WINDOW = 3000, KEEP = 20_000;
const STEP = 7919; // a prime: walking the history in steps of it visits every window once, spread evenly from the first day
/** One page of public events, as [spender, number of wallets]. One token cannot fill the list: at most 60 contracts each, and 25 wallets per contract count. */
export function tally(logs, on) {
  const n = new Map(), score = new Map();
  for (const l of logs) {
    const p2 = l.address.toLowerCase() === PERMIT2; if (l.topics.length !== (p2 ? 4 : 3) || !/[1-9a-f]/.test(l.data.slice(2, 66))) continue; // closing a permission is not giving one
    const s = '0x' + l.topics[p2 ? 3 : 2].slice(26), t = p2 ? '0x' + l.topics[2].slice(26) : l.address.toLowerCase(); if (!on.has(t) || /^0x0+$/.test(s)) continue;
    const m = n.get(t) ?? n.set(t, new Map()).get(t); (m.get(s) ?? m.set(s, new Set()).get(s)).add(l.topics[1]);
  }
  for (const m of n.values()) for (const [s, who] of [...m].sort((x, y) => y[1].size - x[1].size).slice(0, 60)) score.set(s, (score.get(s) ?? 0) + Math.min(25, who.size));
  return score;
}
const BUDGET = 48; // requests for one window
export const TOPICS = [[APPROVAL, ...P2]];
export function createSpenders({ db, log = console.error, tokens, rpc: url = RPC, names = 'https://sourcify.dev/server/v2/contract/4663/', max = 40, tail = 60_000, fill = 120_000 }) {
  db.exec('CREATE TABLE IF NOT EXISTS spender(a TEXT PRIMARY KEY, n INTEGER, at INTEGER, name TEXT); CREATE TABLE IF NOT EXISTS smeta(k TEXT PRIMARY KEY, v INTEGER);');
  const q = (s) => db.prepare(s), hx = (n) => '0x' + Math.max(0, n).toString(16), get = (k) => q('SELECT v FROM smeta WHERE k=?').get(k)?.v, put = (k, v) => q('INSERT INTO smeta VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, v);
  const many = (f) => { db.exec('BEGIN'); try { f(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };
  // a newer sample of ours replaces the older counts once
  if (get('seed') !== SEED.length) { many(() => { q('UPDATE spender SET n=1').run(); for (const [a, n] of SEED) q('INSERT INTO spender VALUES(?,?,0,NULL) ON CONFLICT(a) DO UPDATE SET n=excluded.n').run(a, n); }); put('seed', SEED.length); }
  const rpc = async (method, params) => { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20_000) }); const j = await r.json(); if (j.error || !r.ok) throw new Error(j.error?.message?.slice(0, 120) ?? 'rpc ' + r.status); return j.result; };
  // a page with too many events is read in halves, so one busy minute cannot stop the list from growing
  async function page(from, to, address, left = { n: BUDGET }) {
    if (left.n-- <= 0) { if (!left.said) log('spenders', `blocks ${from} to ${to}: too many events, the rest of this window is skipped`); left.said = true; return []; } // flooding costs a flooder one window, never the list its progress
    try { return await rpc('eth_getLogs', [{ fromBlock: hx(from), toBlock: hx(to), address, topics: TOPICS }]); }
    catch (e) { if (!/exceeds limit of \d+/i.test(e.message)) throw e; if (to === from) { // one block too full: ask for fewer tokens, and if even one token floods it, say so instead of passing in silence
        if (address.length < 2) { log('spenders', `block ${from}: ${address[0]} has too many events, skipped`); return []; }
        const h = address.length >> 1; return (await page(from, to, address.slice(0, h), left)).concat(await page(from, to, address.slice(h), left));
      }
      const m = (from + to) >> 1; return (await page(from, m, address, left)).concat(await page(m + 1, to, address, left)); }
  }
  async function read(from, to) {
    // only tokens people really trade count: anyone can deploy a token that logs a million fake approvals
    const known = (await tokens()).filter((t) => !/^0x0+$/.test(t)); if (!known.length) throw new Error('no token list yet');
    const score = tally(await page(from, to, [...known, PERMIT2]), new Set(known.map((t) => t.toLowerCase())));
    many(() => { const add = q('INSERT INTO spender VALUES(?,?,?,NULL) ON CONFLICT(a) DO UPDATE SET n=n+excluded.n, at=excluded.at'); for (const [a, c] of score) add.run(a, c, Date.now()); });
  }
  const turn = (f) => { let busy = false; return async () => { if (busy) return; busy = true; try { await f(); } catch (e) { log('spenders', e.message); } finally { busy = false; } }; };
  // every new permission, as it happens
  const follow = turn(async () => {
    const head = parseInt(await rpc('eth_blockNumber', [])) - 20; let next = get('next') ?? head - WINDOW; put('head', head);
    if (head - next > 200_000) next = head - WINDOW; // after a long stop the walk through the history picks up the rest
    for (let i = 0; i < 5 && next <= head; i++) { const to = Math.min(head, next + WINDOW - 1); await read(next, to); put('next', (next = to + 1)); }
  });
  // and the whole history, one short window at a time, again and again
  const back = turn(async () => {
    const head = get('head'); if (!head) return; const size = Math.floor(head / WINDOW), i = get('walk') ?? 0, w = size % STEP ? (i * STEP) % size : i % size;
    put('walk', i + 1); await read(w * WINDOW, w * WINDOW + WINDOW - 1);
  });
  const tidy = turn(async () => {
    q('DELETE FROM spender WHERE a NOT IN (SELECT a FROM spender ORDER BY n DESC, at DESC LIMIT ?)').run(KEEP);
    if (names) for (const { a } of q('SELECT a FROM (SELECT a, name FROM spender ORDER BY n DESC LIMIT 400) WHERE name IS NULL LIMIT 20').all()) { const r = await fetch(`${names}${a}?fields=compilation`, { signal: AbortSignal.timeout(8000) }); if (r.ok || r.status === 404) q('UPDATE spender SET name=? WHERE a=?').run(r.ok ? String((await r.json()).compilation?.name ?? '').replace(/[^\w .:-]/g, '').slice(0, 40) : '', a); }
  });
  if (tail) { follow(); setInterval(follow, tail).unref?.(); setInterval(back, fill).unref?.(); setTimeout(tidy, 5000).unref?.(); setInterval(tidy, 10 * 60_000).unref?.(); }
  // a name from published source code is what the contract's author typed: shown as a claim, never instead of the address
  const list = () => { const rows = q('SELECT a, name FROM spender ORDER BY n DESC LIMIT ?').all(max); for (const a of PINNED) if (!rows.some((x) => x.a === a)) rows.push({ a, name: q('SELECT name FROM spender WHERE a=?').get(a)?.name }); return rows.map((x) => ({ address: getAddress(x.a), name: NAMES[x.a] ?? null, claims: NAMES[x.a] ? null : x.name || null })); };
  const claims = () => Object.fromEntries(q("SELECT a, name FROM (SELECT a, name FROM spender ORDER BY n DESC LIMIT 400) WHERE name<>''").all().map((x) => [x.a, x.name]));
  let wide = [], names_ = {}, at = 0;
  return Object.assign(list, { follow, back, tidy, wide: () => { if (Date.now() - at > 60_000) { at = Date.now(); wide = q('SELECT a FROM spender ORDER BY n DESC, at DESC LIMIT ?').all(WIDE).map((x) => x.a); wide = [...new Set([...OWN, ...wide])].slice(0, WIDE); names_ = claims(); } return { wide, claims: names_ }; } });
}
