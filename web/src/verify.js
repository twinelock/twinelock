import { proofContext } from '../../lib/proof.mjs';
import { verifyMessage } from 'viem';
import { el, short, track, HUB } from './api.js';
import { mountMark } from './mark.js';
mountMark(document.querySelector('.brand .logo'), { reduce: matchMedia('(prefers-reduced-motion: reduce)').matches });

addEventListener('hashchange', () => location.reload()); // another proof in the same tab is checked from the start
const $ = (s) => document.querySelector(s);
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const q = new URLSearchParams(location.hash.slice(1));
const P = Object.fromEntries(q);
const set = (i, ok, text) => { const li = $('#vf-checks').children[i]; li.dataset.s = ok ? 'ok' : 'bad'; li.querySelector('p').textContent = text; li.querySelector('.vf-verdict').textContent = ok ? 'Valid' : 'Failed'; };

async function run() {
  if (!P.h || !P.pk || !P.qs || !P.ws || !P.wa) {
    $('#vf-title').textContent = 'There is no proof in this link';
    $('#vf-lede').textContent = 'A proof link carries two signatures, and this page checks both. Make one on the home page: two clicks, no wallet.';
    $('#vf-lede').after(el('p', {}, el('a', { class: 'btn btn-primary', href: './#demo', text: 'Make a proof' })));
    $('#vf-checks').hidden = true;
    return;
  }
  $('#vf-hash').hidden = false; $('#vf-h').textContent = P.h;
  let okW = false, okQ = false, ctx = null;
  try {
    okW = await verifyMessage({ address: P.wa, message: { raw: P.h }, signature: P.ws });
    set(0, okW, okW ? `secp256k1 · ${(P.ws.length - 2) / 2} bytes · signer ${short(P.wa)}` : 'does not match the action hash');
  } catch { set(0, false, 'malformed signature'); }
  try {
    const msg = Uint8Array.from(P.h.slice(2).match(/../g), (x) => parseInt(x, 16));
    const sig = unb64(P.qs), pk = unb64(P.pk);
    const t = performance.now();
    ctx = proofContext(sig, msg, pk); okQ = !!ctx;
    set(1, okQ, okQ ? `FIPS 204 level 5 · ${sig.length.toLocaleString('en-US')} bytes · checked here in ${Math.max(1, Math.round(performance.now() - t))} ms` : 'does not match the action hash');
  } catch { set(1, false, 'malformed signature or key'); }
  const both = okW && okQ;
  $('#vf-title').textContent = both ? 'Both keys signed this.' : 'This proof does not hold.';
  import('./braid.js').then(({ mountBraid }) => { const b = mountBraid($('#vf-braid'), { reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, tight: both, flat: true }); if (!both) b.signed?.('w'); }).catch(() => {});
  $('#vf-lede').textContent = both ? 'Two independent signatures over the same action hash, both checked here in your browser. The vault asks for the same two keys: the second key signs the action, and your wallet sends it.' : 'At least one signature failed. Do not trust this link.';
  $('#vf-facts').replaceChildren(
    ...[['Time in the link (not signed)', P.t && !isNaN(new Date(+P.t)) ? new Date(+P.t).toUTCString() : '—'], ['ML-DSA-87 public key', `${unb64(P.pk).length.toLocaleString('en-US')} bytes`], ['Context', ctx ?? '—']]
      .map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v }))));
  track('result_shown');
  if (!both) return;
  // how many people re-checked this exact proof: the hub verifies it again before counting, once per visitor a day,
  // and keeps the hash, the minute, and a one-day HMAC tag of the visitor
  const box = $('#vf-count'); box.hidden = false;
  $('#vf-share').addEventListener('click', async () => {
    const b = $('#vf-share');
    try { await navigator.clipboard.writeText(location.href); b.textContent = 'Copied'; track('share_click'); } catch { b.textContent = 'Copy failed'; }
    setTimeout(() => (b.textContent = 'Copy link'), 1600);
  });
  try {
    const r = await fetch(HUB + '/v1/proof/seen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ h: P.h, wa: P.wa, ws: P.ws, pk: P.pk, qs: P.qs }) });
    const j = r.ok ? await r.json() : null;
    if (!j) throw 0;
    $('#vf-n').textContent = j.checks.toLocaleString('en-US');
    // a low count is an invitation, not a stat
    box.classList.toggle('low', j.checks < 3);
    $('#vf-nt').textContent = j.checks === 1 ? 'check so far, yours. Send the link to get a second one.' : j.checks < 3 ? 'people checked this. Send it to one more.' : 'people re-checked this proof';
    const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
    $('#vf-recent').replaceChildren(...(j.checks < 3 ? [] : j.recent || []).map((t) => el('li', { text: ago(t) })));
    $('.vf-num').title = `First checked ${new Date(j.since).toUTCString().slice(5, 22)} UTC`;
  } catch { $('#vf-n').textContent = '—'; $('#vf-ns').textContent = 'The counter is offline; the checks above ran in your browser and still stand.'; }
}
run();
