/** Preview build (twinelock.cloud before the contracts are live): no app, no deposits, no chain data. */
export const PREVIEW = import.meta.env.VITE_PREVIEW === '1';
export const HUB = (import.meta.env.VITE_HUB || '/api').replace(/\/$/, '');

// a browser that blocks site storage still gets a working page, it only remembers nothing. Not in the vault app: a key that is not kept must fail loudly
try { localStorage.length; } catch { if (!document.getElementById('setup')) { const m = new Map(); Object.defineProperty(window, 'localStorage', { value: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) } }); } }
// a tab that was open while we published a new version asks for files that are gone: load the page again, once
addEventListener('vite:preloadError', () => { try { if (Date.now() - sessionStorage.getItem('pql.reload') < 60_000) return; sessionStorage.setItem('pql.reload', Date.now()); location.reload(); } catch {} });

export async function api(path, { timeout = 8000, ...init } = {}) {
  const r = await fetch(HUB + path, { ...init, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) {
    let msg = r.status + '';
    try { msg = (await r.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return r.status === 204 ? null : r.json();
}

/** Privacy-respecting event counter: event name only, no address, no IP stored. */
export function track(name) {
  try { fetch(HUB + '/v1/e', { method: 'POST', body: JSON.stringify({ name }), keepalive: true }); } catch {}
}

export const fmtUsd = (v) => (v == null ? '—' : v >= 999.95e6 ? '$' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'K' : '$' + v.toFixed(2));
export function fmtAmt(raw, decimals, max = 4) {
  if (raw == null) return '—';
  const s = BigInt(raw);
  const d = 10n ** BigInt(decimals);
  const whole = s / d, frac = s % d;
  let f = frac.toString().padStart(decimals, '0').slice(0, max).replace(/0+$/, '');
  if (s > 0n && !whole && !f) return '<0.' + '1'.padStart(max, '0'); // small is not nothing
  return whole.toLocaleString('en-US') + (f ? '.' + f : '');
}
export const short = (h, a = 6, b = 4) => (h ? h.slice(0, a) + '…' + h.slice(-b) : '—');
export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(k));
  return n;
}

// ---------- alerts: Web Push, no account. The push subscription is the only identity the hub sees. ----------
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
export async function alertTopic(topic, on = true, ticket) {
  if (!pushSupported()) throw new Error('This browser has no web push');
  if (on && (await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site');
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    if (!on) return;
    const { key } = await api('/v1/push/key');
    try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) }); }
    catch (e) { // Brave ships with its push service off, and says only "push service error"
      if (navigator.brave) throw new Error('Brave has push messages turned off. Open brave://settings/privacy, turn on "Use Google services for push messaging", restart Brave, then try again.');
      throw new Error('This browser could not reach its push service. Try again, or use another browser.', { cause: e });
    }
  }
  const r = await fetch(HUB + '/v1/push/topic', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sub: sub.toJSON(), topic, on, ticket }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'alert not saved');
  const mine = new Set(JSON.parse(localStorage.getItem('pql.alerts') || '[]'));
  on ? mine.add(topic) : mine.delete(topic);
  localStorage.setItem('pql.alerts', JSON.stringify([...mine]));
}
/** Sends one real notification to this browser, so nobody has to wait for trouble to learn whether alerts arrive. */
export async function testAlert(topic) {
  const reg = await navigator.serviceWorker.register('/sw.js'), sub = await reg.pushManager.getSubscription(); if (!sub) throw new Error('Alerts are off for this browser. Turn them on again.');
  await reg.update().catch(() => {}); const next = reg.installing || reg.waiting; // an older version would not know this message
  if (next && next.state !== 'activated') await new Promise((ok) => { next.addEventListener('statechange', () => next.state === 'activated' && ok()); setTimeout(ok, 4000); });
  const r = await fetch(HUB + '/v1/push/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint, topic }) });
  if (!r.ok) { const { error } = await r.json().catch(() => ({})); throw new Error(error === 'slow down' ? 'One test a minute. Try again shortly.' : error || 'The test could not be sent.'); }
}
export const hasAlert = (topic) => JSON.parse(localStorage.getItem('pql.alerts') || '[]').includes(topic);

/** "On" must be true, not remembered: permission, this browser's subscription and our server's list all have to agree. Resolves true when something was corrected. */
export async function checkAlerts() {
  const mine = JSON.parse(localStorage.getItem('pql.alerts') || '[]'); if (!mine.length) return false;
  let keep = [];
  if (pushSupported() && Notification.permission === 'granted') {
    const sub = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();
    if (sub) for (const topic of mine) { const r = await api('/v1/push/has', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint, topic }) }).catch(() => null); if (!r || r.on) keep.push(topic); } // no answer: leave it as it was
  }
  if (keep.length === mine.length) return false;
  localStorage.setItem('pql.alerts', JSON.stringify(keep)); return true;
}

// phone menu closes once a section is picked or on Escape
{ const m = document.querySelector('.menu'); m?.addEventListener('click', (e) => { if (e.target.closest('a')) m.open = false; }); addEventListener('keydown', (e) => { if (e.key === 'Escape' && m) m.open = false; }); }
