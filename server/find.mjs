// Any Robinhood Chain token by name or address, not only the busiest ones; and a second place to look for a token's picture.
import { getAddress, hexToString, isAddress, decodeAbiParameters } from 'viem';
import { describe, lookalike } from '../lib/tokens.mjs';
import { createCall } from './rpc.mjs';
import { MIN_BUYERS } from './sources.mjs';
const DEX = 'https://api.dexscreener.com/tokens/v1/robinhood/', GECKO = 'https://api.geckoterminal.com/api/v2/search/pools?network=robinhood&include=base_token,quote_token&query=';
const HOUR = 3.6e6, json = async (get, url) => { const r = await get(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(7000) }); if (!r.ok) throw new Error(new URL(url).host + ' ' + r.status); return r.json(); };
/** Our own rules decide who may show a picture: never a stock token, never one that copies another. */
export const mayShow = (t) => t.kind === 'token' && !t.claims && (!t.lookalike || !!t.lookalike.shared);
const small = (u) => { try { const x = new URL(u); if (x.protocol !== 'https:' || x.host !== 'cdn.dexscreener.com') return null; x.searchParams.set('width', '64'); x.searchParams.set('height', '64'); return x.href; } catch { return null; } };

export function createLogos({ get = fetch, onError = () => {} } = {}) {
  const known = new Map(); let busy = null;
  const url = (t) => (mayShow(t) ? t.image ?? known.get(t.token.toLowerCase())?.url ?? null : null);
  async function want(tokens) {
    if (busy) return busy;
    const now = Date.now(), ask = [...new Set(tokens.filter((t) => mayShow(t) && !t.image).map((t) => t.token.toLowerCase()))].filter((k) => { const h = known.get(k); return !h || now - h.at > (h.url ? 24 : 3) * HOUR; });
    if (!ask.length) return;
    return (busy = (async () => {
      try { for (let i = 0; i < ask.length; i += 30) { const part = ask.slice(i, i + 30), found = new Map();
        for (const p of await json(get, DEX + part.join(','))) { const k = p.baseToken?.address?.toLowerCase(), u = small(p.info?.imageUrl); if (k && u && !found.has(k)) found.set(k, u); }
        for (const k of part) known.set(k, { url: found.get(k) ?? null, at: Date.now() }); } if (known.size > 5000) for (const k of [...known.keys()].slice(0, 1000)) known.delete(k); }
      catch (e) { onError(e); } finally { busy = null; }
    })());
  }
  return { want, dress: (t) => ({ ...t, image: url(t) }) };
}

const text = (hex) => { if (!hex || hex === '0x') return ''; try { return decodeAbiParameters([{ type: 'string' }], hex)[0]; } catch { return hex.length === 66 ? hexToString(hex, { size: 32 }) : ''; } }; // a few old tokens answer in bytes32

export function createFind({ sources, logos, get = fetch, call = createCall('https://rpc.mainnet.chain.robinhood.com', { waits: [800], timeout: 7000 }), gap = 4000, line = 4, onError = () => {} } = {}) {
  const kept = new Map(), asking = new Set(); let last = Promise.resolve(), waiting = 0;
  // GeckoTerminal allows about 30 questions a minute and the list needs some of them: searches go one at a time, at most 15 a minute, and one per visitor
  const turn = (fn) => { if (waiting >= line) throw Object.assign(new Error('busy'), { busy: true }); waiting++; const mine = last.then(fn); last = mine.catch(() => {}).then(() => new Promise((k) => setTimeout(k, gap))); return mine.finally(() => waiting--); };
  const rank = (t) => (t.thin === true ? 2 : t.thin ? 1 : 0), buys = (p) => +p.txns?.h24?.buys || 0;
  function shape(rows, known) {
    const all = rows.map((x) => ({ token: getAddress(x.address), ...describe({ address: x.address, symbol: x.symbol, name: x.name, image_url: x.image }), volume24hUsd: x.vol, priceUsd: x.price, thin: x.buyers == null ? (x.buys != null && x.buys < MIN_BUYERS ? true : 'unknown') : x.buyers < MIN_BUYERS })); // fewer purchases than that also means fewer buyers; more proves nothing, so it says so
    for (const t of all) { try { t.lookalike = lookalike(t, [...known.filter((k) => k.token !== t.token), ...all]); } catch { t.lookalike = { shared: true }; } if (!mayShow(t)) t.image = null; }
    return all.sort((a, b) => rank(a) - rank(b) || (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0)).slice(0, 20);
  }
  // the other market site mixes all chains, so it is only asked when the first one refuses, and finding nothing there proves nothing
  async function spare(q, low, why) {
    const out = new Map();
    for (const p of (await json(get, 'https://api.dexscreener.com/latest/dex/search?q=' + encodeURIComponent(q + ' robinhood'))).pairs ?? []) { const t = p.baseToken; if (p.chainId !== 'robinhood' || !isAddress(t?.address ?? '', { strict: false }) || !`${t.symbol} ${t.name}`.toLowerCase().includes(low)) continue; const k = t.address.toLowerCase(), c = out.get(k) ?? { address: k, symbol: t.symbol, name: t.name, image: small(p.info?.imageUrl), vol: 0, buyers: null, buys: 0, price: +p.priceUsd || null }; c.vol += +p.volume?.h24 || 0; c.buys += buys(p); out.set(k, c); }
    if (!out.size) throw why; return out;
  }
  async function byName(q, known) {
    let j; const low0 = q.toLowerCase(); try { j = await turn(() => json(get, GECKO + encodeURIComponent(q))); } catch (e) { if (e.busy) throw e; onError(e); return shape([...(await spare(q, low0, e)).values()], known); }
    const inc = new Map((j.included ?? []).map((t) => [t.id, t.attributes])), out = new Map(), low = q.toLowerCase();
    for (const p of j.data ?? []) for (const side of ['base', 'quote']) {
      const t = inc.get(p.relationships?.[side + '_token']?.data?.id); if (!t || !isAddress(t.address ?? '', { strict: false }) || !`${t.symbol} ${t.name}`.toLowerCase().includes(low)) continue;
      const k = t.address.toLowerCase(), c = out.get(k) ?? { address: k, symbol: t.symbol, name: t.name, image: t.image_url, vol: 0, buyers: 0, price: +p.attributes[side + '_token_price_usd'] || null };
      c.vol += +p.attributes.volume_usd?.h24 || 0; c.buyers = Math.max(c.buyers, +p.attributes.transactions?.h24?.buyers || 0); out.set(k, c);
    }
    return shape([...out.values()], known);
  }
  async function byAddress(q, known) {
    // the chain itself says what the token is called; the market site only adds its price and volume
    const ask = (data) => call('eth_call', [{ to: q, data }, 'latest']).then(text, (e) => { if (e.refused) return ''; throw e; });
    const [symbol, name, pairs] = await Promise.all([ask('0x95d89b41'), ask('0x06fdde03'), json(get, DEX + q).catch((e) => { onError(e); return null; })]);
    if (!symbol && !name) return [];
    const mine = (pairs ?? []).filter((p) => p.baseToken?.address?.toLowerCase() === q);
    return shape([{ address: q, symbol: symbol || name, name: name || symbol, image: small(mine.find((p) => p.info?.imageUrl)?.info.imageUrl), vol: pairs ? mine.reduce((n, p) => n + (+p.volume?.h24 || 0), 0) : null, buyers: null, buys: pairs ? mine.reduce((n, p) => n + buys(p), 0) : null, price: +mine[0]?.priceUsd || null }], known);
  }
  return async function find(raw, who = '') {
    const q = String(raw ?? '').normalize('NFKC').replace(/\p{C}/gu, '').trim().slice(0, 60), k = q.toLowerCase(), addr = isAddress(k, { strict: false });
    if ([...q].length < 2 || (/^0x[0-9a-f]*$/.test(k) && !addr)) return { items: [] };
    const h = kept.get(k); if (h && Date.now() - h.at < 300_000) return h.v;
    if (who && asking.has(who)) throw Object.assign(new Error('busy'), { busy: true });
    asking.add(who); try {
    const s = await sources(), known = [...s.items, ...(s.extra ?? [])], items = addr ? await byAddress(k, known) : await byName(q, known);
    if (!addr) for (const t of s.extra ?? []) if (`${t.symbol} ${t.name}`.toLowerCase().includes(k) && !items.some((x) => x.token === t.token)) items.push({ ...t, volume24hUsd: null }); // checked tokens on a quiet day
    await logos.want(items); const v = { items: items.map(logos.dress) };
    kept.set(k, { v, at: Date.now() }); if (kept.size > 500) kept.delete(kept.keys().next().value); return v;
    } finally { asking.delete(who); }
  };
}
