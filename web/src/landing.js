import { wallets, provider } from './wallet.js';
import { mountMark } from './mark.js';
import { initials, lookalikeText } from '../../lib/tokens.mjs';
import { api, PREVIEW, track, fmtUsd, short, reduceMotion, el, checkAlerts } from './api.js';
checkAlerts().catch(() => {}); // a visit keeps this browser's alerts on the list
// route diagram nodes read as the hero's beads: a specular highlight and a soft terminator on every sphere
const NS = 'http://www.w3.org/2000/svg';
// phones: the same route diagram turned to run top to bottom (built from the desktop one, before decoration)
{
  const src = document.getElementById('route-diagram');
  const v = src.cloneNode(true);
  v.id = 'route-diagram-v'; v.classList.add('vertical'); v.removeAttribute('aria-labelledby');
  v.setAttribute('viewBox', '78 -10 240 510');
  const turn = (d) => {
    const t = d.match(/[MLHC]|-?[\d.]+/g), out = []; let mode = '', cy = 0;
    for (let i = 0; i < t.length; i++) {
      if (/[MLHC]/.test(t[i])) { mode = t[i]; out.push(mode === 'H' ? 'L' : mode); continue; }
      if (mode === 'H') { out.push(cy, +t[i]); continue; }
      const x = +t[i], y = +t[++i]; cy = y; out.push(y, x);
    }
    return out.join(' ');
  };
  v.querySelectorAll('path').forEach((p) => p.setAttribute('d', turn(p.getAttribute('d'))));
  v.querySelectorAll('circle, ellipse').forEach((c) => { const x = c.getAttribute('cx'), y = c.getAttribute('cy'); c.setAttribute('cx', y); c.setAttribute('cy', x); if (c.tagName === 'ellipse') { const rx = c.getAttribute('rx'); c.setAttribute('rx', c.getAttribute('ry')); c.setAttribute('ry', rx); } });
  v.querySelectorAll('text').forEach((t) => { if (t.classList.contains('sub')) return t.remove(); const x = +t.getAttribute('x'); t.setAttribute('x', 214); t.setAttribute('y', x + 6); });
  { const c = document.createElementNS(NS, 'text'); c.setAttribute('class', 'sub cable'); for (const [k, line] of ['out:', 'both keys'].entries()) { const s = document.createElementNS(NS, 'tspan'); s.setAttribute('x', 214); s.setAttribute('y', 140 + k * 16); s.textContent = line; c.append(s); } v.append(c); }
  const wrap = document.createElement('div'); wrap.className = 'route-viz route-viz-v';
  const cv = document.createElement('canvas'); cv.id = 'route-gl-v'; cv.setAttribute('aria-hidden', 'true');
  wrap.append(cv, v);
  src.closest('.route-viz').after(wrap);
}
for (const c of document.querySelectorAll('#route-diagram .node circle')) {
  const cx = +c.getAttribute('cx'), cy = +c.getAttribute('cy'), r = +c.getAttribute('r');
  const sh = document.createElementNS(NS, 'path'); sh.setAttribute('class', 'shade');
  sh.setAttribute('d', `M${cx - r * 0.86} ${cy + r * 0.3} A ${r * 0.92} ${r * 0.92} 0 0 0 ${cx + r * 0.86} ${cy + r * 0.3}`);
  const sp = document.createElementNS(NS, 'ellipse'); sp.setAttribute('class', 'spec');
  sp.setAttribute('cx', cx - r * 0.32); sp.setAttribute('cy', cy - r * 0.42); sp.setAttribute('rx', r * 0.34); sp.setAttribute('ry', r * 0.2);
  sp.setAttribute('transform', `rotate(-28 ${cx - r * 0.32} ${cy - r * 0.42})`);
  c.after(sh, sp);
}
// route diagram: every edge becomes a two-strand cable, pearl and copper twisting round the path in antiphase
for (const path of document.querySelectorAll('#route-diagram .edge path')) {
  const L = path.getTotalLength(), N = Math.max(24, Math.round(L / 3)), A = 3.2, turns = L / 22;
  const strand = (phase) => {
    let d = '';
    for (let k = 0; k <= N; k++) {
      const u = (k / N) * L, p = path.getPointAtLength(u), q = path.getPointAtLength(Math.min(L, u + 0.5)), o = path.getPointAtLength(Math.max(0, u - 0.5));
      const tx = q.x - o.x, ty = q.y - o.y, tl = Math.hypot(tx, ty) || 1, w = A * Math.sin((u / L) * turns * Math.PI * 2 + phase);
      d += `${k ? 'L' : 'M'}${(p.x - (ty / tl) * w).toFixed(1)} ${(p.y + (tx / tl) * w).toFixed(1)}`;
    }
    return d;
  };
  for (const [cls, ph] of [['sc', Math.PI], ['sp', 0]]) {
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    c.setAttribute('class', cls); c.setAttribute('d', strand(ph)); path.after(c);
  }
}

document.documentElement.classList.add('js');
const headerMark = mountMark(document.querySelector('.brand .logo'), { reduce: reduceMotion });
const $ = (s) => document.querySelector(s);
const hero = $('.hero');
requestAnimationFrame(() => hero.classList.add('in'));

// ---------- visits: return card + events (localStorage only, nothing sent but the event name) ----------
const LS = 'pql.v1';
const mem = JSON.parse(localStorage.getItem(LS) || '{}');
const prevVisit = mem.lastVisit || 0;
mem.visits = (mem.visits || 0) + 1;
mem.lastVisit = Date.now();
localStorage.setItem(LS, JSON.stringify(mem));
track(prevVisit ? 'return_visit' : 'visit');
const sourcesP = api('/v1/sources').catch(() => ({ items: [] }));
let listP = sourcesP; // a failed list is asked again with the next check
const list = async () => { let s = await listP; if (!s.items.length) s = await (listP = api('/v1/sources').catch(() => ({ items: [] }))); return s; };
let checkNo = 0;
const watch = JSON.parse(localStorage.getItem('pql.watch') || '{}'); // token -> { sym, vol }, refreshed each visit
const watchPrev = structuredClone(watch); // what this device saw last visit, kept for the comparison
if (prevVisit) {
  const lastProof = JSON.parse(localStorage.getItem('pql.proofs') || '[]')[0];
  const ago = (t) => { const m = Math.max(1, Math.round((Date.now() - t) / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };
  sourcesP.then(async (src) => {
    const [mine, seen] = await Promise.all([localStorage.getItem('pql.check') ? import('./check.js').then((c) => c.recheck([...src.items, ...(src.extra ?? [])])).catch(() => null) : null, lastProof?.h ? api('/v1/proof/' + lastProof.h).catch(() => null) : null]);
    const parts = [];
    if (mine?.handed) parts.push(`${short(mine.address)} is now run by another contract. Check it`);
    else if (mine?.partial) parts.push(`${short(mine.address)} could not be fully re-checked just now`);
    else if (mine) parts.push(`${short(mine.address)} has ${mine.fresh ? `${mine.fresh} new open permission${mine.fresh > 1 ? 's' : ''}` : `no new permissions, ${mine.open} still open`}${mine.wider ? `, ${mine.wider} of them on contracts we did not check before` : ''}`);
    for (const [tok, w] of Object.entries(watchPrev)) {
      const now = src.items.find((x) => x.token.toLowerCase() === tok);
      if (now && w.vol) { const d = ((now.volume24hUsd - w.vol) / w.vol) * 100; parts.push(`${w.sym} volume ${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}%`); }
    }
    if (seen?.checks) parts.push(`your proof was re-checked ${seen.checks} time${seen.checks > 1 ? 's' : ''}`);
    if (!parts.length && src.items[0]) parts.push(`busiest token now ${src.items[0].symbol}, ${fmtUsd(src.items[0].volume24hUsd)} in 24h`);
    const since = $('#since');
    since.replaceChildren(el('span', { text: `Since ${ago(mine?.at ?? prevVisit)} ago: ${parts.slice(0, 3).join(', ')}.` }), mine ? el('a', { class: 'since-act', href: '#check', text: mine.fresh || mine.handed ? 'See what is new →' : 'Check again →', onclick: () => { $('#check-in').value = mine.address; $('#check-form').requestSubmit(); } }) : lastProof ? el('a', { class: 'since-act', href: lastProof.url, text: 'Re-verify your last proof →' }) : '');
    since.hidden = false;
  });
}

// ---------- check a wallet ----------
const OURS = '0xA08Ee0F69Db7f6D2C6428B27bb65685f6d4F142b'; let sample = false;
$('#try-ours').addEventListener('click', () => { sample = true; $('#hero-in').value = OURS; $('#hero-check').requestSubmit(); });
$('#check-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const inp = $('#check-in'), value = inp.value.trim(), help = $('#check-help'), b = e.currentTarget.querySelector('button'), l = b.querySelector('.lbl');
  const mine = ++checkNo, eg = sample; sample = false; $('#check-out').hidden = true; $('#check-out').replaceChildren(); // never one wallet's answer under another wallet's address
  help.dataset.said ??= help.textContent; help.className = 'help'; help.textContent = help.dataset.said; inp.removeAttribute('aria-invalid'); b.dataset.state = 'loading'; b.disabled = true; l.textContent = 'Reading the chain';
  try { const [{ check }, src] = await Promise.all([import('./check.js'), list()]); if (mine !== checkNo) return; await check(value, [...src.items, ...(src.extra ?? [])], $('#check-out'), () => mine === checkNo, eg); }
  catch (err) { if (mine !== checkNo) return; help.className = 'help err'; if (err.input) inp.setAttribute('aria-invalid', 'true');
    help.textContent = err.input || err.plain ? err.message : err.shortMessage ? 'Robinhood Chain did not answer in time. Try again in a moment.' : /slow down/.test(err.message) ? 'Too many checks in a short time. Wait a minute and try again.' : /module|import/i.test(err.message) ? 'This page is out of date. Reload it and try again.' : 'We could not reach our server for the list of tokens and apps. Check your connection and try again.'; }
  if (mine !== checkNo) return;
  delete b.dataset.state; b.disabled = false; l.textContent = 'Check';
});

// the first screen has the same form: a good address moves down to the full result
$('#hero-check').addEventListener('submit', (e) => {
  e.preventDefault();
  const inp = $('#hero-in'), help = $('#hero-help'), v = inp.value.trim(), good = /^0x[0-9a-f]{40}$/i.test(v);
  help.dataset.said ??= help.textContent; help.classList.toggle('err', !good);
  help.textContent = good ? help.dataset.said : 'That is not a wallet address. It starts with 0x and has 42 characters.';
  if (!good) { inp.setAttribute('aria-invalid', 'true'); return; }
  inp.removeAttribute('aria-invalid'); inp.blur(); // phones: put the keyboard away before scrolling
  $('#check-in').value = v; $('#check').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' }); $('#check-form').requestSubmit();
});
// inside a wallet's own browser nobody should have to type an address
const offerWallet = () => { if (wallets().length) $('.use-wallet').hidden = false; };
offerWallet(); addEventListener('ethereum#initialized', offerWallet, { once: true });
$('.use-wallet').addEventListener('click', async () => {
  const help = $('#hero-help');
  try { const [a] = await provider().request({ method: 'eth_requestAccounts' }); if (!a) return; $('#hero-in').value = a; $('#hero-check').requestSubmit(); }
  catch (e) { help.classList.add('err'); help.textContent = e?.code === 4001 ? 'You declined in your wallet. You can paste the address instead.' : 'Your wallet did not answer. You can paste the address instead.'; }
});
// the hero shows one job at a time: the check, or the two-key demo
function heroMode(demo, move) {
  $('#demo').hidden = !demo; $('#hero-check').hidden = demo;
  if (!move) return;
  scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' }); (demo ? $('#key-w') : $('#hero-in')).focus({ preventScroll: true });
}
document.addEventListener('click', (e) => { const a = e.target.closest('a[href="#demo"], a[href="#hero-check"]'); if (!a) return; e.preventDefault(); heroMode(a.hash === '#demo', true); });
if (location.hash === '#demo') heroMode(true);

// ---------- hero: braid loads after first paint (poster is the LCP) ----------
let braid = null;
const loadBraid = () => import('./braid.js').then(({ mountBraid }) => {
  braid = mountBraid($('#braid'), { reduce: reduceMotion });
  braid.firstFrame.then(() => hero.classList.add('gl-on'));
}).catch(() => { hero.classList.remove('gl-on'); hero.classList.add('no-gl'); }); // no graphics: a still picture of the same braid
('requestIdleCallback' in window ? requestIdleCallback : setTimeout)(loadBraid, { timeout: 600 });

// ---------- hero: real two-key signing, in this tab ----------
const DEMO = { to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', amount: '40', sym: 'USDG' };
let crypto$ = null;
const cryptoLib = () => (crypto$ ??= Promise.all([import('@noble/post-quantum/ml-dsa.js'), import('viem'), import('viem/accounts')]).then(([pq, viem, acc]) => {
  const hash = viem.keccak256(viem.encodeAbiParameters(viem.parseAbiParameters('string, address, uint256, uint256'), ['Twinelock.Action.v1 demo transfer', DEMO.to, 40_000_000n, BigInt(Date.now())]));
  return { pq, viem, acc, hash };
}));
const done = { w: false, q: false };
const proof = {};
const b64 = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const keyBtn = { w: $('#key-w'), q: $('#key-q') };
const stEl = { w: $('#st-w'), q: $('#st-q') };
setTimeout(() => cryptoLib().then(({ hash }) => { $('#proof-hash').replaceChildren('action hash ', el('span', { class: 'mono', text: short(hash, 10, 6) })); }), 1200);

async function sign(which) {
  if (done[which]) return;
  const b = keyBtn[which];
  b.dataset.state = 'loading';
  try {
    const { pq, acc, hash } = await cryptoLib();
    const t = performance.now();
    if (which === 'w') {
      const account = acc.privateKeyToAccount(acc.generatePrivateKey());
      const sig = await account.signMessage({ message: { raw: hash } });
      proof.wa = account.address; proof.ws = sig; proof.h = hash;
      stEl.w.textContent = `${(sig.length - 2) / 2} B · ${Math.max(1, Math.round(performance.now() - t))} ms`;
    } else {
      const ctx = new TextEncoder().encode('Twinelock/v1');
      const k = pq.ml_dsa87.keygen();
      const msg = Uint8Array.from(hash.slice(2).match(/../g), (x) => parseInt(x, 16));
      const sig = pq.ml_dsa87.sign(msg, k.secretKey, { context: ctx });
      const ok = pq.ml_dsa87.verify(sig, msg, k.publicKey, { context: ctx });
      if (!ok) throw new Error('verify failed');
      proof.pk = b64(k.publicKey); proof.qs = b64(sig); proof.h = hash; proof.qms = Math.round(performance.now() - t);
      stEl.q.textContent = `${sig.length.toLocaleString('en-US')} B · ${Math.round(performance.now() - t)} ms`;
      k.secretKey.fill(0);
    }
    done[which] = true;
    delete b.dataset.state;
    b.setAttribute('aria-pressed', 'true');
    braid?.signed(which);
    if (done.w && done.q) finish();
  } catch (e) {
    b.dataset.state = 'err';
    stEl[which].textContent = 'failed, tap again';
    setTimeout(() => delete b.dataset.state, 900);
  }
}
keyBtn.w.addEventListener('click', () => sign('w'));
keyBtn.q.addEventListener('click', () => sign('q'));
function finish() {
  proof.t = Date.now(); headerMark.turn();
  const link = new URL('./verify.html', location.href);
  link.hash = new URLSearchParams(proof).toString();
  $('#proof-link').href = link.href;
  // keep the last 5 proofs on this device: the return visit opens with them
  const list = JSON.parse(localStorage.getItem('pql.proofs') || '[]');
  list.unshift({ t: proof.t, h: proof.h, url: link.href });
  localStorage.setItem('pql.proofs', JSON.stringify(list.slice(0, 5)));
  $('#res-sizes').replaceChildren(`wallet ${stEl.w.textContent}, `, el('span', { class: 'nb', text: 'ML-DSA-87' }), ` ${stEl.q.textContent}`);
  $('#result').hidden = false;
  $('#demo-line .try').hidden = true;
  hero.classList.add('signed');
  new IntersectionObserver(([e]) => {
    const dock = !e.isIntersecting && e.boundingClientRect.top > 0;
    $('#result-cta').classList.toggle('dock', dock);
    document.body.style.paddingBottom = dock && innerWidth <= 760 ? '76px' : '';
  }).observe($('.result-line'));
  track('result_shown');
  mem.demoDone = (mem.demoDone || 0) + 1;
  localStorage.setItem(LS, JSON.stringify(mem));
}
document.querySelectorAll('[data-ev]').forEach((a) => a.addEventListener('click', () => track(a.dataset.ev)));
$('#share').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  try { await navigator.clipboard.writeText($('#proof-link').href); b.dataset.state = 'ok'; b.querySelector('.lbl').textContent = 'Copied'; track('share_click'); }
  catch { b.dataset.state = 'err'; }
  setTimeout(() => { delete b.dataset.state; b.querySelector('.lbl').textContent = 'Copy link'; }, 1800);
});

// ---------- markets: live sources + what is inside Ledgers ----------
const STAR = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>';
function watchBtn(m) {
  const k = m.token.toLowerCase();
  const b = el('button', { class: 'watch', type: 'button', 'aria-pressed': String(!!watch[k]), 'aria-label': `Watch ${m.symbol}`, title: 'Watch: see what changed next visit' });
  b.innerHTML = STAR; // static, internal markup only
  b.addEventListener('click', () => {
    if (watch[k]) delete watch[k]; else { watch[k] = { sym: m.symbol, vol: m.volume24hUsd }; track('alert_subscribe'); }
    b.setAttribute('aria-pressed', String(!!watch[k]));
    localStorage.setItem('pql.watch', JSON.stringify(watch));
  });
  return el('span', { class: 'watch-wrap' }, b);
}
// refresh the snapshot of watched markets so the next visit compares against today
sourcesP.then((src) => { for (const m of src.items) { const k = m.token.toLowerCase(); if (watch[k]) watch[k].vol = m.volume24hUsd; } addEventListener('pagehide', () => localStorage.setItem('pql.watch', JSON.stringify(watch))); });
// the spoken label always starts with the visible word, also while it says "Copied"
function copyBtn(b, value, what) { const say = (t) => { b.textContent = t; b.setAttribute('aria-label', `${t}: ${what}`); }; say('Copy'); b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(value); say('Copied'); } catch { say('Copy failed'); } setTimeout(() => say('Copy'), 1600); }); }
{ const b = $('#ca-copy'); if (b) copyBtn(b, b.dataset.ca, 'the $TWINE contract address'); }
// what a pressed token opens: the whole address to copy, its price, and where to read more
const price = (v) => (v == null ? 'no live price' : '$' + (v >= 1 ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toLocaleString('en-US', { maximumSignificantDigits: 4, maximumFractionDigits: 18 })));
function tokenInfo(m, id) {
  const native = m.kind === 'native', out = (href, text) => el('a', { class: 'link', href, target: '_blank', rel: 'noopener', text }), copy = el('button', { class: 'linkbtn copy', type: 'button', text: 'Copy' });
  copyBtn(copy, m.token, `${m.symbol} contract address`);
  return el('tr', { class: 'tinfo', id }, el('td', { colspan: 3 }, el('dl', {},
    el('div', {}, el('dt', { text: 'Price' }), el('dd', { text: price(m.priceUsd) })),
    el('div', {}, el('dt', { text: 'Contract' }), native ? el('dd', { text: 'None: this is the coin that pays for gas.' }) : el('dd', {}, el('span', { class: 'mono', text: m.token }), ' ', copy)),
    native ? null : el('div', {}, el('dt', { text: 'Read more' }), el('dd', {}, out(`https://robinhoodchain.blockscout.com/token/${m.token}`, 'Explorer'), ' ', out(`https://dexscreener.com/robinhood/${m.token}`, 'Chart'))))));
}
let delta = null;
// a token without a picture gets a badge of ours: its letters, on a colour taken from its address, so two tokens with one name still look different
function badge(m) {
  if (m.kind === 'native') { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ph eth'); s.setAttribute('aria-hidden', 'true'); for (const [d, o] of [['M12 4 7 12.3 12 15.2Z', '.55'], ['M12 4 17 12.3 12 15.2Z', '.9'], ['M7 13.6 12 20 12 16.5Z', '.55'], ['M17 13.6 12 20 12 16.5Z', '.9']]) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', 'currentColor'); p.setAttribute('opacity', o); s.append(p); } return s; }
  const s = el('span', { class: 'ph' + (m.kind === 'stock' ? ' stock' : ''), 'aria-hidden': 'true', text: initials(m.symbol) || '?' }); s.style.setProperty('--h', parseInt(m.token.slice(2, 8), 16) % 360); return s;
}
sourcesP.then((src) => {
  const all = src.items.map((m) => ({ ...m, volText: fmtUsd(m.volume24hUsd), label: m.means ? `${m.symbol} · “${m.means}”` : m.symbol }));
  const items = all.slice(0, 8);
  const rows = $('#mkt-rows'), find = $('#mkt-find'), said = $('#mkt-said');
  rows.textContent = '';
  if (!all.length) { find.closest('.mkt-find').hidden = true; rows.append(el('tr', {}, el('td', { colspan: 3, class: 'mute', text: 'Market data is unavailable right now. Try again in a minute.' }))); return; }
  const vol = (m) => (m.volume24hUsd == null ? 'not known' : m.volume24hUsd ? fmtUsd(m.volume24hUsd) : 'no trades');
  const row = (m, i) => {
    const native = m.kind === 'native';
    const img = m.image ? el('img', { src: m.image, alt: '', width: 24, height: 24, loading: 'lazy' }) : badge(m);
    if (m.image) img.addEventListener('error', () => img.replaceWith(badge(m)), { once: true });
    const name = m.name && m.name.toLowerCase() !== m.symbol.toLowerCase() ? m.name : null;
    const id = 'ti-' + m.token.slice(2), open = el('button', { class: 'tsym', type: 'button', 'aria-expanded': 'false', text: m.symbol });
    const tr = el('tr', { class: 'trow', 'data-i': i },
      el('td', {}, el('div', { class: 'tok' }, img, el('span', {}, open,
        el('small', {}, name && el('span', { class: 'tname', title: name, text: name }), name && !native && el('span', { class: 'sep', text: ' · ' }), !native && el('span', { class: 'mono', title: m.token, text: short(m.token) })),
        m.lookalike && el('small', { class: 'warn', text: lookalikeText(m.lookalike) }),
        m.thin && el('small', { class: 'warn', text: m.thin === true ? `Fewer than ${src.minBuyers} buyers in 24h.` : 'How many people buy it was not checked.' }),
        el('small', { class: 'vol', text: vol(m) + (m.volume24hUsd == null ? '' : ' in 24h') })))),
      el('td', { class: 'num', text: vol(m) }),
      el('td', {}, m.far ? null : watchBtn(m)));
    tr.addEventListener('click', (e) => { // the whole row opens it, except its own star and a text selection
      if (e.target.closest('.watch-wrap') || (getSelection()?.toString() && !e.target.closest('.tsym'))) return;
      const was = tr.nextElementSibling?.id === id; rows.querySelectorAll('.tinfo').forEach((x) => x.remove()); rows.querySelectorAll('.tsym').forEach((x) => { x.setAttribute('aria-expanded', 'false'); x.removeAttribute('aria-controls'); });
      if (!was) { tr.after(tokenInfo(m, id)); open.setAttribute('aria-expanded', 'true'); open.setAttribute('aria-controls', id); }
    });
    if (i >= 0) { tr.addEventListener('pointerenter', () => delta?.highlight(i)); tr.addEventListener('pointerleave', () => delta?.highlight(-1)); }
    return tr;
  };
  const show = () => {
    const q = find.value.trim().toLowerCase();
    const hits = q ? all.filter((m) => m.token.toLowerCase() === q || (!/^0x[0-9a-f]{6,}$/.test(q) && (m.symbol.toLowerCase().includes(q) || (m.name ?? '').toLowerCase().includes(q))) || (q.startsWith('0x') && m.token.toLowerCase().startsWith(q))) : items;
    const near = hits.slice(0, 20); rows.replaceChildren(...near.map((m) => row(m, items.indexOf(m)))); clearTimeout(later); const mine = ++searchNo;
    if (!q) { said.textContent = ''; return; }
    const note = (text) => { rows.querySelector('.far-note')?.remove(); if (text) rows.append(el('tr', { class: 'far-note' }, el('td', { colspan: 3, class: 'mute', text }))); };
    const count = (n, more) => (n ? `${n} ${n === 1 ? 'token' : 'tokens'} found${more}` : more ? 'Searching' + more : 'No token found');
    // half an address finds nothing on the chain: wait for the rest
    const part = /^0x[0-9a-f]*$/.test(q) && q.length !== 42; if ([...q].length < 2 || part || hits.some((m) => m.token.toLowerCase() === q)) { said.textContent = count(near.length, ''); if (!near.length) note(part ? 'Paste the whole address: 0x and 40 characters.' : 'Type at least two letters.'); return; }
    said.textContent = count(near.length, ', looking through the whole chain'); if (!near.length) note('Looking through the whole chain…');
    later = setTimeout(async () => {
      let more; for (let go = 0; ; go++) try { more = (await api('/v1/find?q=' + encodeURIComponent(q))).items; break; } catch { if (mine !== searchNo) return; if (go < 3) { await new Promise((k) => setTimeout(k, 1800)); if (mine !== searchNo) return; continue; } said.textContent = count(near.length, '') + ' among the busiest'; note('The search of the whole chain is busy. Try again in a moment.'); return; }
      if (mine !== searchNo) return;
      const on = new Set(near.map((m) => m.token)), far = more.filter((m) => !on.has(m.token)).map((m) => all.find((x) => x.token === m.token) ?? { ...m, far: true });
      note(''); rows.append(...far.map((m) => row(m, items.indexOf(m)))); const n = near.length + far.length; said.textContent = count(n, '');
      if (!n) note(q.length === 42 && q.startsWith('0x') ? 'Nothing at that address calls itself a token.' : `No token called “${find.value.trim().slice(0, 40)}” has a market on Robinhood Chain. Try its address.`);
    }, 450);
  };
  let later, searchNo = 0; find.addEventListener('input', show); show();
  const ago = src.updatedAt ? Math.max(0, Math.round((Date.now() - src.updatedAt) / 60000)) : null;
  $('#src-meta').textContent = `${items.length} most traded of ${all.length} tokens · GeckoTerminal${src.skipped ? ` · ${src.skipped} of ${src.pools} pools left out, fewer than ${src.minBuyers} buyers in 24h` : `, ${src.pools ?? ''} busiest pools`} · ${src.stale ? 'last good data ' : 'updated '}${ago === 0 ? 'just now' : ago + ' min ago'}`;
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    import('./delta.js').then(({ mountDelta }) => {
      if (!document.createElement('canvas').getContext('webgl2')) throw new Error('no webgl');
      delta = mountDelta($('#delta'), items, {
        reduce: reduceMotion,
        onHover: (i) => rows.querySelectorAll('tr').forEach((r) => r.classList.toggle('hot', +r.dataset.i === i)),
        onShield: (i) => { $('#src-meta').textContent = `${items[i].symbol}: ${items[i].volText} traded in 24 hours.`; },
      });
    }).catch(() => $('.delta-stage').classList.add('no-gl'));
  }, { rootMargin: '200px' });
  io.observe($('#markets'));
}).catch(() => { $('#src-meta').textContent = 'Live market data could not load. Try again in a minute.'; $('#mkt-rows').textContent = ''; });

// ---------- where the contract is ----------
if (!PREVIEW) Promise.all(['/v1/main/config', '/v1/config'].map((p) => api(p).catch(() => null))).then((all) => {
  const rows = all.filter((c) => c?.vault).map((c) => {
    const copy = el('button', { class: 'linkbtn copy', type: 'button', text: 'Copy' });
    copyBtn(copy, c.vault, `${c.network} contract address`);
    const local = c.network === 'vault-local';
    return el('span', { class: 'addr-net' }, el('span', { class: 'addr-row' }, local ? el('span', { class: 'mono', title: c.vault, text: short(c.vault) }) : el('a', { class: 'link mono', href: `${c.explorer}/address/${c.vault}?tab=contract`, target: '_blank', rel: 'noopener', text: short(c.vault) }), copy), el('span', { class: 'mute small', text: local ? 'local fork' : c.chainId === 4663 ? 'Robinhood Chain, real tokens. Source verified' : 'Robinhood Chain testnet. Source verified' }));
  });
  if (rows.length) $('#f-addr').replaceChildren(...rows);
});

// ---------- route steps ----------
const STEPS = [
  ['Put tokens in', 'Your wallet sends them to the vault contract. The full amount shows up in the same transaction, tied to your second key.', [['signs', 'your wallet'], ['fee', 'none'], ['wait', 'one transaction']], { e: ['dep'], n: ['you', 'led'] }],
  ['Both keys approve the same move', 'Token, amount and address become one fingerprint. Your second key signs it and your wallet sends it. The contract checks both. Change anything and it is refused.', [['signs', 'wallet and second key'], ['checked by', 'the contract'], ['one key alone', 'refused']], { e: ['you-led'], n: ['you', 'led'] }, true],
  ['Take tokens out', 'They go straight to the address you signed. No waiting list, and we cannot pause it.', [['fee', '0.25%'], ['network gas', 'your wallet shows it first'], ['wait', 'one transaction']], { e: ['you-led', 'led-out'], n: ['you', 'led', 'gw'] }],
  ['Lose the second key', 'If you allowed it, your wallet can name a new second key. It takes over after 30 days, and the old key can cancel it at any time before that.', [['needs', 'your choice at the start'], ['wait', '30 days'], ['a thief tries it', 'you cancel']], { e: ['dep'], n: ['you', 'led'] }],
];
const textBox = $('#route-panel .route-text'), factBox = $('#route-panel .route-facts'), diagram = $('#route-diagram'), diagrams = [diagram, $('#route-diagram-v')];
const tabs = [...document.querySelectorAll('.route-steps button')];
function showStep(i) {
  cur = i;
  tabs.forEach((t, k) => { t.setAttribute('aria-selected', k === i); t.tabIndex = k === i ? 0 : -1; t.classList.toggle('done', k < i); });
  tabs[0]?.parentElement.style.setProperty('--p', String(i / Math.max(1, tabs.length - 1)));
  const [h, p, facts, lit, pq] = STEPS[i];
  textBox.style.setProperty('--at', i);
  textBox.classList.remove('swap'); void textBox.offsetWidth; textBox.classList.add('swap');
  textBox.replaceChildren(el('h3', { text: h, class: pq ? 'copperish' : '' }), el('p', { text: p }));
  factBox.replaceChildren(...facts.map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v }))));
  for (const d of diagrams) {
    d.querySelectorAll('.edge').forEach((g) => g.classList.toggle('on', lit.e.includes(g.dataset.e)));
    d.querySelectorAll('.node').forEach((g) => g.classList.toggle('on', lit.n.includes(g.dataset.n)));
  }
  diagram.setAttribute('aria-label', 'Route diagram: ' + h);
}
// walks itself while on screen, until the visitor takes over
let auto = 0, autoT = 0, cur = 0;
const routeIO = new IntersectionObserver(([e]) => {
  clearInterval(autoT);
  if (e.isIntersecting && auto >= 0 && !reduceMotion) autoT = setInterval(() => showStep((cur + 1) % STEPS.length), 3600);
}, { threshold: 0.5 });
routeIO.observe($('#route'));
const hold = $('#route-hold'), panel = $('#route-panel'), takeOver = () => { auto = -1; clearInterval(autoT); hold.hidden = true; panel.setAttribute('aria-live', 'polite'); }; // read aloud only once the visitor chooses
if (reduceMotion) takeOver(); hold.addEventListener('click', () => { takeOver(); tabs[cur].focus(); });
tabs.forEach((t, i) => {
  t.addEventListener('click', () => { takeOver(); showStep(i); });
  t.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    const n = (i + d + tabs.length) % tabs.length;
    takeOver(); tabs[n].focus(); showStep(n);
  });
});
showStep(0);

// ---------- fee calculator ----------
const amt = $('#calc-amt'), split = $('#split');
// one canvas, kept across recalculations (the split is fixed, only the numbers change)
const ropeCanvas = el('canvas', { 'aria-hidden': 'true' });
const ropeIO = new IntersectionObserver(([e]) => {
  if (!e.isIntersecting) return;
  ropeIO.disconnect();
  import('./feerope.js').then(({ mountFeeRope }) => mountFeeRope(ropeCanvas, { reduce: reduceMotion, shares: [99.75, 0.25] })).catch(() => {});
}, { rootMargin: '300px' });
ropeIO.observe(split);
function calc() {
  const v = Math.max(0, parseFloat(amt.value) || 0), fee = v * 0.0025, f = (x) => x.toLocaleString('en-US', { maximumFractionDigits: 4 });
  split.replaceChildren(
    el('p', { class: 'big' }, f(v - fee), el('small', { text: 'USDG arrives' })),
    el('div', { class: 'rope', role: 'img', 'aria-label': `${f(v - fee)} USDG arrives, ${f(fee)} USDG is the fee` }, ropeCanvas),
    el('p', { class: 'tot', text: `The fee is ${f(fee)} USDG: the copper tip of the rope.` }));
}
amt.addEventListener('input', calc);
calc();


// ---------- route: the diagram in 3D, same materials as the braid ----------
const route3dIO = new IntersectionObserver(([e]) => {
  if (!e.isIntersecting) return;
  route3dIO.disconnect();
  const phone = matchMedia('(max-width: 520px)').matches;
  import('./route3d.js').then(({ mountRoute3D }) => mountRoute3D($(phone ? '#route-diagram-v' : '#route-diagram'), $(phone ? '#route-gl-v' : '#route-gl'), { reduce: reduceMotion })).catch(() => {});
}, { rootMargin: '400px' });
route3dIO.observe($('.route-scroll'));

// ---------- CTA: the braid comes back as a wide, turning spiral ----------
const ctaIO = new IntersectionObserver(([e]) => {
  if (!e.isIntersecting) return;
  ctaIO.disconnect();
  import('./braid.js').then(({ mountBraid }) => mountBraid($('#cta-braid'), { reduce: reduceMotion, tight: true, dark: true, still: true, coil: true })).catch(() => {});
}, { rootMargin: '300px' });
ctaIO.observe($('.cta'));

// how many of the two signatures are in
{ const n = $('#signed-n'), up = () => { const c = [keyBtn.w, keyBtn.q].filter((b) => b.getAttribute('aria-pressed') === 'true').length; n.textContent = `${c} of 2 keys signed`; n.hidden = c === 2; }; const mo = new MutationObserver(up); mo.observe(keyBtn.w, { attributeFilter: ['aria-pressed'] }); mo.observe(keyBtn.q, { attributeFilter: ['aria-pressed'] }); }

// whether the mainnet vault takes deposits: read from the contract, never assumed
{ const box = $('#main-open'); if (box) new IntersectionObserver(([e], io) => {
  if (!e.isIntersecting) return; io.disconnect();
  import('./check.js').then((c) => c.mainInside()).then((v) => { const eth = (x) => (Number(x) / 1e18).toLocaleString('en-US', { maximumFractionDigits: 8 }); $('#main-inside').textContent = `${eth(v.total)} ETH, of ${eth(v.cap)} allowed. The contract holds ${eth(v.held)} ETH, which ${v.held >= v.owed ? 'covers every balance and fee' : 'does not cover every balance and fee'}. Your browser just read this from the chain`; }).catch(() => { $('#main-inside').textContent = 'Could not be read right now. The contract page below shows it'; });
  import('./check.js').then((c) => c.mainOpen()).then((open) => { box.textContent = open ? 'and it takes deposits now, up to a shared limit' : 'and it is closed for deposits right now'; }).catch(() => {});
}, { rootMargin: '600px' }).observe(box); }
