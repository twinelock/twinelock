// Which contracts Robinhood Chain wallets most often allow to move their tokens. Sampled from public Approval events; no wallet address is kept.
import { getAddress } from 'viem';
import SEED from './spenders-seed.json' with { type: 'json' }; // our own sample of 2026-12-22, so a new server can answer before its first sample
const RPC = 'https://rpc.mainnet.chain.robinhood.com', APPROVAL = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';
// Permit2 keeps a list of its own: those spenders never show up in a token's Approval events
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3', P2 = ['0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b', '0xc6a377bfc4eb120024a8ac08eef205be16b817020812c73223e81d1bdb9708ec'];
const NAMES = { '0x000000000022d473030f116ddee9f6b43ac78ba3': 'Permit2' };
const VIA_P2 = ['0x8876789976decbfcbbbe364623c63652db8c0904', '0x204faca1764b154221e35c0d20abb3c525710498', '0x58daec3116aae6d93017baaea7749052e8a04fa7']; // most often allowed inside Permit2 on 2026-12-23
const PINNED = [...new Set([...Object.keys(NAMES), ...VIA_P2, ...SEED.slice(0, 15)])]; // always checked, whatever the sample says
export function createSpenders({ db, log = console.error, tokens, explorer = 'https://robinhoodchain.blockscout.com', max = 40 }) {
  db.exec('CREATE TABLE IF NOT EXISTS spender(a TEXT PRIMARY KEY, n INTEGER, at INTEGER, name TEXT);');
  if (!db.prepare('SELECT 1 FROM spender').get()) for (const a of SEED) db.prepare('INSERT INTO spender VALUES(?,1,0,NULL)').run(a);
  const q = (s) => db.prepare(s), hx = (n) => '0x' + Math.max(0, n).toString(16);
  const rpc = async (method, params) => { const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) }); const j = await r.json(); if (j.error || !r.ok) throw new Error(j.error?.message?.slice(0, 120) ?? 'rpc ' + r.status); return j.result; };
  async function sample() {
    try {
      // only tokens people really trade count: anyone can deploy a token that logs a million fake approvals
      const known = (await tokens()).filter((t) => !/^0x0+$/.test(t)); if (!known.length) throw new Error('no token list yet');
      const on = new Set(known.map((t) => t.toLowerCase())), head = parseInt(await rpc('eth_blockNumber', [])), n = new Map(); let got = 0; // token -> spender -> owners
      for (let i = 0; i < 12; i++) { // twelve short windows, spread over roughly the last few weeks
        const end = head - Math.floor((i / 12) * 8_000_000 * (0.5 + Math.random()));
        for (let go = 0; go < 3; go++) try { for (const l of await rpc('eth_getLogs', [{ fromBlock: hx(end - 600), toBlock: hx(end), address: [...known, PERMIT2], topics: [[APPROVAL, ...P2]] }])) { const p2 = l.address.toLowerCase() === PERMIT2; if (l.topics.length !== (p2 ? 4 : 3)) continue; const s = '0x' + l.topics[p2 ? 3 : 2].slice(26), t = p2 ? '0x' + l.topics[2].slice(26) : l.address.toLowerCase(); if (p2 && !on.has(t)) continue; const m = n.get(t) ?? n.set(t, new Map()).get(t); (m.get(s) ?? m.set(s, new Set()).get(s)).add(l.topics[1]); } got++; break; } catch (e) { if (go === 2) log('spenders', e.message); await new Promise((r) => setTimeout(r, 4000 * (go + 1))); }
        await new Promise((r) => setTimeout(r, 1500));
      }
      if (got < 6) throw new Error(`only ${got} of 12 windows answered, trying again later`);
      // one token cannot fill the list: at most 8 spenders each, and 25 owners per spender count
      const score = new Map();
      for (const m of n.values()) for (const [s, who] of [...m].sort((x, y) => y[1].size - x[1].size).slice(0, 8)) score.set(s, (score.get(s) ?? 0) + Math.min(25, who.size));
      for (const [a, c] of [...score].sort((x, y) => y[1] - x[1]).slice(0, 60)) q('INSERT INTO spender VALUES(?,?,?,?) ON CONFLICT(a) DO UPDATE SET n=CAST(n*0.9 AS INTEGER)+excluded.n, at=excluded.at').run(a, c, Date.now(), NAMES[a] ?? null);
      q('DELETE FROM spender WHERE a NOT IN (SELECT a FROM spender ORDER BY n DESC LIMIT 400)').run();
      if (explorer) for (const { a } of q('SELECT a FROM spender WHERE name IS NULL ORDER BY n DESC LIMIT 15').all()) { try { const r = await fetch(`${explorer}/api/v2/addresses/${a}`, { signal: AbortSignal.timeout(6000) }); if (r.ok) q('UPDATE spender SET name=? WHERE a=?').run(String((await r.json()).name ?? '').replace(/[^\w .:-]/g, '').slice(0, 40), a); } catch {} }
    } catch (e) { log('spenders', e.message); setTimeout(sample, 10 * 60_000).unref?.(); }
  }
  if (!(q('SELECT MAX(at) t FROM spender').get().t > Date.now() - 6 * 3.6e6)) sample();
  setInterval(sample, 6 * 3.6e6).unref?.();
  // a name from the explorer is what the contract's author typed: shown as a claim, never instead of the address
  return () => { const rows = q('SELECT a, name FROM spender ORDER BY n DESC LIMIT ?').all(max); for (const a of PINNED) if (!rows.some((x) => x.a === a)) rows.push({ a }); return rows.map((x) => ({ address: getAddress(x.a), name: NAMES[x.a] ?? null, claims: NAMES[x.a] ? null : x.name || null })); };
}
