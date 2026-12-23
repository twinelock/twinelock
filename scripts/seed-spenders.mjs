// Samples the whole history of public permissions and writes server/spenders-seed.json: [[contract, weight], ...]. No wallet address is kept.
// node scripts/seed-spenders.mjs [windows]   resumes from data/seed-walk.json
import fs from 'node:fs';
const RPC = 'https://rpc.mainnet.chain.robinhood.com', SAVE = 'data/seed-walk.json', want = +(process.argv[2] ?? 1200), SPAN = 3000;
const P2 = '0x000000000022d473030f116ddee9f6b43ac78ba3', TOPICS = [['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', '0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b', '0xc6a377bfc4eb120024a8ac08eef205be16b817020812c73223e81d1bdb9708ec']];
const post = async (m, p) => { const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: m, params: p }), signal: AbortSignal.timeout(25_000) }), x = await r.text(); try { return JSON.parse(x); } catch { return { error: r.status }; } };
const known = (await (await fetch('https://twinelock.cloud/api/v1/sources')).json()).items.map((x) => x.token.toLowerCase()).filter((t) => !/^0x0+$/.test(t)), on = new Set(known);
const st = fs.existsSync(SAVE) ? JSON.parse(fs.readFileSync(SAVE)) : { i: 0, head: Number((await post('eth_blockNumber', [])).result), n: {} }, size = Math.floor(st.head / SPAN);
const nap = (ms) => new Promise((r) => setTimeout(r, ms)); let pause = 700, tries = 0; const why = {};
while (st.i < want) {
  const w = Math.floor(((st.i * 0.6180339887498949) % 1) * size), r = await post('eth_getLogs', [{ fromBlock: '0x' + (w * SPAN).toString(16), toBlock: '0x' + (w * SPAN + (tries ? 500 : SPAN) - 1).toString(16), address: [...known, P2], topics: TOPICS }]).catch((e) => ({ error: e.message }));
  if (!r.result) { const m = String(r.error?.message ?? r.error).slice(0, 60); why[m] = (why[m] ?? 0) + 1; if (++tries >= 4) { tries = 0; st.i++; } pause = Math.min(6000, pause * 1.5); await nap(pause); continue; } tries = 0; pause = Math.max(600, pause * 0.95);
  const per = new Map();
  for (const l of r.result) { const p = l.address.toLowerCase() === P2; if (l.topics.length !== (p ? 4 : 3) || !/[1-9a-f]/.test(l.data.slice(2, 66))) continue; const s = '0x' + l.topics[p ? 3 : 2].slice(26), t = p ? '0x' + l.topics[2].slice(26) : l.address.toLowerCase(); if (!on.has(t) || /^0x0+$/.test(s)) continue; const m = per.get(t) ?? per.set(t, new Map()).get(t); (m.get(s) ?? m.set(s, new Set()).get(s)).add(l.topics[1]); }
  for (const m of per.values()) for (const [s, who] of [...m].sort((a, b) => b[1].size - a[1].size).slice(0, 60)) st.n[s] = (st.n[s] ?? 0) + Math.min(25, who.size);
  if (++st.i % 10 === 0) { fs.writeFileSync(SAVE, JSON.stringify(st)); if (st.i % 100 === 0) console.log(st.i, why); } await nap(pause);
}
fs.writeFileSync(SAVE, JSON.stringify(st));
const top = Object.entries(st.n).sort((a, b) => b[1] - a[1]).slice(0, 2500); fs.writeFileSync('server/spenders-seed.json', JSON.stringify(top));
console.log(`${st.i} windows, ${Object.keys(st.n).length} contracts seen, ${top.length} kept`, why);
