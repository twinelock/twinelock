// The most traded Robinhood Chain tokens, from the busiest GeckoTerminal pools. Used by the hub and by the preview server.
import { getAddress } from 'viem';
import { describe, lookalike } from '../lib/tokens.mjs';
import SEED from './tokens-seed.json' with { type: 'json' }; // checked by address: the issuer's stock tokens, USDG, WETH, cbBTC. Always covered, however quiet their day was
const SEEDED = SEED.map((t) => ({ token: getAddress(t.address), ...describe(t), image: null, lookalike: null })), DAY = 864e5, MAX_EXTRA = 40;
// every token is compared with the checked ones too, also when the real one had no trades today and is not on the list
function judge(items, more = []) { const on = new Set(items.map((t) => t.token.toLowerCase())), all = [...items, ...SEEDED.filter((t) => !on.has(t.token.toLowerCase())), ...more]; for (const t of items) { const was = t.lookalike; try { t.lookalike = lookalike(t, all); } catch { t.lookalike = { shared: true }; } if (was && !was.shared && (!t.lookalike || t.lookalike.shared)) t.lookalike = was; // a warning once given is not taken back
    if (t.lookalike && !t.lookalike.shared) t.image = null; } return items; } // could not compare: say "check the address"
const URL_ = (page) => `https://api.geckoterminal.com/api/v2/networks/robinhood/pools?page=${page}&sort=h24_volume_usd_desc&include=base_token,quote_token`;
// On 2026-12-23, 21 of the 25 pools with the most volume were day-old copies of PONS, CASHCAT and AI: $50-60M each, from 11 to 15 buyers.
// They pushed real tokens out of the list that the wallet check and the alerts read. Honest pools that size have hundreds of buyers.
export const MIN_BUYERS = 40, PAGES = 7;
const staged = (p) => { const n = p.attributes.transactions?.h24?.buyers; return typeof n === 'number' && n < MIN_BUYERS; };
export const SOURCE = 'GeckoTerminal pools, network robinhood';

/** A token's volume is what its pools traded, whichever side of the pair it is on. */
export function aggregate(pages, max = 60) {
  const agg = new Map(), seen = new Set(), out = new Map(); let skipped = 0;
  for (const j of pages) {
    const inc = new Map((j.included ?? []).map((t) => [t.id, t.attributes]));
    for (const p of j.data ?? []) {
      if (seen.has(p.id)) continue; // a pool can move to the next page between two requests
      seen.add(p.id);
      const drop = staged(p); if (drop) skipped++;
      for (const side of ['base', 'quote']) {
        const t = inc.get(p.relationships?.[side + '_token']?.data?.id), v = +p.attributes.volume_usd?.h24;
        if (!t || !/^0x[0-9a-fA-F]{40}$/.test(t.address) || !Number.isFinite(v)) continue;
        const k = t.address.toLowerCase();
        if (drop) { try { if (!out.has(k)) out.set(k, { token: getAddress(k), ...describe(t) }); } catch {} continue; }
        let what; try { what = agg.get(k) ?? describe(t); } catch { continue; } // one odd token never costs the whole list
        const c = agg.get(k) ?? { token: getAddress(k), ...what, volume24hUsd: 0, priceUsd: +p.attributes[side + '_token_price_usd'] || null };
        c.volume24hUsd += v; agg.set(k, c);
      }
    }
  }
  const items = [...agg.values()].sort((a, b) => b.volume24hUsd - a.volume24hUsd).slice(0, max);
  // copies that were left out still count as copies: the real token keeps its "check the address" note
  const copies = [...out].filter(([k]) => !agg.has(k)).map(([, t]) => t); judge(items, copies);
  return { items, copies, pools: seen.size, skipped };
}

export function createSources({ onError = () => {}, ttl = 300_000, pause = 30_000, gap = 3000, get = fetch, store } = {}) {
  const s = { at: 0, tried: 0, items: [], pools: 0, skipped: 0, known: {}, stale: false, busy: null };
  // tokens the wallet check and the alerts cover on top of today's list: the checked ones, then those that were on the list in the last two weeks
  const extra = () => { const on = new Set(s.items.map((t) => t.token.toLowerCase())), was = Object.entries(s.known).filter(([k, t]) => !on.has(k) && !SEEDED.some((x) => x.token.toLowerCase() === k) && t.seen > Date.now() - 14 * DAY).sort((a, b) => b[1].seen - a[1].seen); return [...SEEDED.filter((t) => !on.has(t.token.toLowerCase())).map((t) => ({ ...t, priceUsd: price(t.token) })), ...judge(was.map(([, t]) => ({ ...t, priceUsd: price(t.token) })), s.items)].slice(0, MAX_EXTRA); };
  const price = (token) => { const t = s.known[token.toLowerCase()]; return t && t.seen > Date.now() - DAY ? t.priceUsd : null; };
  const learn = () => { for (const t of s.items) s.known[t.token.toLowerCase()] = { token: t.token, symbol: t.symbol, name: t.name, kind: t.kind, claims: t.claims, means: t.means, image: null, lookalike: t.lookalike ?? null, priceUsd: t.priceUsd ?? null, seen: Date.now() }; for (const [k, t] of Object.entries(s.known)) if (t.seen < Date.now() - 14 * DAY) delete s.known[k]; s.extra = extra(); };
  // a restart starts from the last good list (up to two days old, marked stale), so a refused request does not empty the site
  try { const o = store?.load(); if (o?.items?.length && Date.now() - o.at < 2 * 864e5) Object.assign(s, { items: o.items, pools: o.pools, skipped: o.skipped ?? 0, known: o.known ?? {}, at: Math.min(o.at, Date.now() - ttl), stale: true }); } catch (e) { onError(e); }
  s.extra = extra();
  const kept = new Map(), HOUR = 3.6e6; // page -> its last good answer
  const load = async (n) => {
    const r = await get(URL_(n), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(7000) });
    if (!r.ok) throw new Error('gecko ' + r.status);
    return r.json();
  };
  // one at a time, asked twice, and otherwise the same page from up to an hour ago: half of the pools must never pass for all of them
  const rest = () => (s.items.length ? gap : Math.min(gap, 500)); // nobody waits for a refresh behind an answer, so it can be slow and polite; an empty site cannot
  const page = async (n) => {
    for (let go = 0; ; go++) try { const j = await load(n); kept.set(n, { j, at: Date.now() }); return j; } catch (e) { if (go) { const k = kept.get(n); if (k && k.at > Date.now() - HOUR) return k.j; throw e; } await new Promise((ok) => setTimeout(ok, rest() * 6)); }
  };
  return async function sources() {
    if (s.busy) return s.items.length ? s : s.busy; // refresh behind the answer we already have
    if (Date.now() - s.at < ttl || Date.now() - s.tried < pause) return s;
    s.tried = Date.now();
    s.busy = (async () => {
      try {
        let whole = true; const pages = [await page(1)]; // the first page must load; a missing later one only shortens the list
        for (let n = 2; n <= PAGES; n++) { await new Promise((ok) => setTimeout(ok, rest())); try { pages.push(await page(n)); } catch (e) { whole = false; onError(e); } }
        const { items, copies, pools, skipped } = aggregate(pages);
        if (!items.length) throw new Error('gecko empty');
        // a refused page must not make tokens vanish: what it would have said is taken from the last list
        if (!whole) { const on = new Set(items.map((t) => t.token)), was = new Map(s.items.map((t) => [t.token, t.volume24hUsd])); for (const t of items) t.volume24hUsd = Math.max(t.volume24hUsd, was.get(t.token) ?? 0); items.push(...s.items.filter((t) => !on.has(t.token))); items.sort((a, b) => b.volume24hUsd - a.volume24hUsd).splice(60); judge(items, copies); }
        Object.assign(s, { items, pools, skipped, at: Date.now(), stale: false }); learn();
        try { store?.save({ items, pools, skipped, known: s.known, at: s.at }); } catch (e) { onError(e); }
      } catch (e) { s.stale = true; onError(e); }
      s.busy = null;
      return s;
    })();
    return s.items.length ? s : s.busy;
  };
}
export const sourcesBody = (s) => ({ items: s.items, extra: s.items.length ? s.extra : [], pools: s.pools, skipped: s.skipped, minBuyers: MIN_BUYERS, updatedAt: s.at || null, stale: s.stale, source: SOURCE });
