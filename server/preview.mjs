// Server for twinelock.cloud: static pages, market list, proof counter and, once DEPLOYMENT names a deployed vault, its activity and alerts.
// Holds no wallet key and can move nothing.
import { BACKUP } from '../lib/nodes.mjs';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHmac, createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { verifyMessage, getAddress, isAddress, isHex } from 'viem';
import { createSources, sourcesBody } from './sources.mjs';
import { proofContext } from '../lib/proof.mjs';
import { createVault } from './vault.mjs';
import { createPush } from './push.mjs';
import { createWatch } from './watch.mjs';
import { createSpenders } from './spenders.mjs';
import { createFind, createLogos } from './find.mjs';
import { pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';

const PORT = +(process.env.PORT || 5620), DIR = process.env.STATIC_DIR || 'dist-preview', DATA = process.env.DATA_DIR || 'data';
mkdirSync(DATA, { recursive: true });
const db = new DatabaseSync(join(DATA, 'preview.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS ev(day TEXT, name TEXT, n INTEGER, PRIMARY KEY(day,name));
CREATE TABLE IF NOT EXISTS proofseen(h TEXT PRIMARY KEY, n INTEGER, first INTEGER);
CREATE TABLE IF NOT EXISTS proofby(h TEXT, who TEXT, day TEXT, PRIMARY KEY(h, who, day));
CREATE TABLE IF NOT EXISTS proofat(h TEXT, at INTEGER);`);
const q = (s) => db.prepare(s);
const push = createPush(db, pathToFileURL(resolve(DATA) + sep), 'https://twinelock.cloud');
const vault = process.env.DEPLOYMENT ? createVault({ db, file: process.env.DEPLOYMENT, push }) : null;
const main = process.env.DEPLOYMENT_MAIN ? createVault({ db: new DatabaseSync(join(DATA, 'main.sqlite')), file: process.env.DEPLOYMENT_MAIN, push, topic: 'm:', page: '/mainnet.html' }) : null;

// every file is read once at start, so a request can only ever reach a file that was built
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' };
const files = new Map();
for (const f of readdirSync(DIR, { recursive: true, withFileTypes: true })) {
  if (!f.isFile()) continue;
  const full = join(f.parentPath, f.name), path = full.slice(join(DIR).length).replace(/\\/g, '/'), ext = extname(f.name), type = TYPE[ext];
  if (!type) continue;
  const raw = readFileSync(full), text = /html|javascript|css|svg|json|plain|xml/.test(type);
  files.set(path.startsWith('/') ? path : '/' + path, { raw, gz: text ? gzipSync(raw) : null, type, etag: '"' + createHash('sha1').update(raw).digest('base64url') + '"', cache: path.includes('assets/') ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=3600' });
}
if (!files.has('/index.html') && !process.env.DEV) throw new Error('no build in ' + DIR);
files.set('/', files.get('/index.html'));
const SEC = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self' ${[...new Set(['https://rpc.mainnet.chain.robinhood.com', vault?.config.rpc, main?.config.rpc].filter(Boolean).flatMap((u) => [u, BACKUP[u]]).filter(Boolean).map((u) => new URL(u).origin))].join(' ')}; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` };

db.exec('CREATE TABLE IF NOT EXISTS keep(k TEXT PRIMARY KEY, v TEXT)');
const store = { load: () => JSON.parse(q("SELECT v FROM keep WHERE k='sources'").get()?.v ?? 'null'), save: (o) => q("INSERT INTO keep VALUES('sources',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(JSON.stringify(o)) };
const sources = createSources({ store, onError: (e) => console.error('sources', e.message) });
const logos = createLogos({ onError: (e) => console.error('logos', e.message) }), find = createFind({ sources, logos, onError: (e) => console.error('find', e.message) });
let sourcesAt = null;
const spenders = createSpenders({ db, tokens: async () => (await sources()).items.map((t) => t.token) });

const covered = async () => { const s = await sources(); return s.items.length ? [...s.items, ...s.extra] : []; }; // everything the wallet check covers is watched too
const watch = createWatch({ db, push, tokens: covered, every: +(process.env.WATCH_MS || 60_000) });

// one count per visitor per proof per day: an HMAC of the IP under a salt kept only in memory and replaced daily
let salt = { day: '', v: null };
const who = (ip, day) => { if (salt.day !== day) { salt = { day, v: randomBytes(32) }; q('DELETE FROM proofby WHERE day<>?').run(day); } return createHmac('sha256', salt.v).update(String(ip)).digest('hex').slice(0, 24); };
// a proof nobody opened for 90 days is forgotten, and the counters cannot grow past a fixed size
const prune = () => { const cut = Date.now() - 90 * 864e5; q('DELETE FROM proofat WHERE at < ?').run(cut); q('DELETE FROM proofat WHERE rowid <= (SELECT MAX(rowid) FROM proofat) - 200000').run(); q('DELETE FROM proofseen WHERE h NOT IN (SELECT h FROM proofat)').run(); };
prune(); setInterval(prune, 6 * 3.6e6).unref();
// one IPv6 customer holds a whole /64: count it as one visitor
const net = (ip) => { if (!ip?.includes(':') || ip.includes('.')) return ip; const [h, t] = ip.split('::'), a = h ? h.split(':') : [], z = t ? t.split(':') : []; return [...a, ...(t === undefined ? [] : Array(Math.max(0, 8 - a.length - z.length)).fill('0')), ...z].slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':') + '::/64'; };
const buckets = new Map();
function limited(ip, cost = 1) {
  const b = buckets.get(ip) ?? { t: 120, at: Date.now() };
  b.t = Math.min(120, b.t + ((Date.now() - b.at) / 1000) * 2); b.at = Date.now(); buckets.set(ip, b);
  if (b.t < cost) return true; b.t -= cost; return false;
}
setInterval(() => { const cut = Date.now() - 120_000; for (const [k, v] of buckets) if (v.at < cut) buckets.delete(k); }, 60_000).unref();
// new alert subscriptions per network per day, kept in memory only
let alertDay = '', alertN = new Map();
// a site can hold a whole IPv6 /48, so that is counted as one network here
const site = (ip) => (ip?.endsWith('::/64') ? ip.split(':').slice(0, 3).join(':') : ip);
const newAlert = (net) => { const ip = site(net); const d = new Date().toISOString().slice(0, 10); if (d !== alertDay) { alertDay = d; alertN = new Map(); } const n = (alertN.get(ip) ?? 0) + 1; alertN.set(ip, n); return n <= 20; };
const EVENTS = new Set(['visit', 'aha_action', 'result_shown', 'share_click', 'return_visit', 'alert_subscribe', 'check_wallet', 'vault_open', 'deposit', 'two_key_move']);
const body = (req, max) => new Promise((res, rej) => { let s = ''; req.on('data', (d) => { s += d; if (s.length > max) { rej(new Error('too large')); req.destroy(); } }); req.on('end', () => res(s)); req.on('error', rej); });

const server = http.createServer(async (req, res) => {
  const send = (code, b, cache = 'no-store') => { res.writeHead(code, { ...SEC, 'content-type': 'application/json', 'cache-control': cache }); res.end(code === 204 ? undefined : JSON.stringify(b)); };
  try {
    const p = new URL(req.url, 'http://x').pathname, ip = net(req.headers['x-real-ip'] || req.socket.remoteAddress);
    if (!p.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: 'method' });
      const f = files.get(p); if (!f) { const page = files.get('/404.html'); res.writeHead(404, { ...SEC, 'content-type': page ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8' }); return res.end(req.method === 'HEAD' ? undefined : page ? page.raw : 'Not found'); }
      const h = { ...SEC, 'content-type': f.type, 'cache-control': f.cache, etag: f.etag, vary: 'accept-encoding' };
      if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); return res.end(); }
      const gz = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || ''), out = gz ? f.gz : f.raw;
      if (gz) h['content-encoding'] = 'gzip';
      res.writeHead(200, { ...h, 'content-length': out.length }); return res.end(req.method === 'HEAD' ? undefined : out);
    }
    if (limited(ip)) return send(429, { error: 'slow down' });
    const a = p.slice(4), day = new Date().toISOString().slice(0, 10);
    if (a === '/v1/health') return send(200, { ok: true, mode: vault ? vault.config.network : 'preview', sourcesAt, chainReadAt: vault?.totals().readAt, mainReadAt: main?.totals().readAt });
    if (a === '/v1/sources') { const s = await sources(); sourcesAt = s.at || null; const all = [...s.items, ...(s.extra ?? [])]; await Promise.race([logos.want(all), new Promise((k) => setTimeout(k, 1500))]); const b = sourcesBody(s); return send(200, { ...b, items: b.items.map(logos.dress), extra: b.extra.map(logos.dress) }, s.items.length ? 'public, max-age=60' : 'no-store'); }
    if (a === '/v1/find') { // any token on the chain, by name or address
      if (limited(ip, 6)) return send(429, { error: 'slow down' });
      try { return send(200, await find(new URL(req.url, 'http://x').searchParams.get('q'), site(ip)), 'public, max-age=120'); } catch (e) { if (!e.busy) console.error('find', e.message); return send(503, { error: 'search is busy, try again in a moment' }, 'no-store'); }
    }
    if (a === '/v1/spenders') return send(200, { items: spenders(), ...spenders.wide() }, 'public, max-age=300');
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) return send(405, { error: 'method' });
    if (a === '/v1/config') return send(200, vault?.config ?? { network: null }, 'public, max-age=60');
    if (vault && a === '/v1/totals') return send(200, vault.totals(), 'public, max-age=5');
    if (a === '/v1/main/config') return send(200, main?.config ?? { network: null }, 'public, max-age=60');
    if (main && a === '/v1/main/totals') return send(200, main.totals(), 'public, max-age=5');
    if (main && a.startsWith('/v1/main/activity/')) { const w = a.split('/')[4]; if (!isAddress(w, { strict: false })) return send(400, { error: 'bad address' }); return send(200, { items: main.activity(w.toLowerCase()) }); }
    if (vault && a.startsWith('/v1/activity/')) { const w = a.split('/')[3]; if (!isAddress(w, { strict: false })) return send(400, { error: 'bad address' }); return send(200, { items: vault.activity(w.toLowerCase()) }); }
    if (a === '/v1/push/key') return send(200, { key: push.publicKey });
    if (req.method === 'POST' && a === '/v1/push/has') { // is this browser still on our list? A push service may have told us it is gone
      if (limited(ip)) return send(429, { error: 'slow down' });
      const b = JSON.parse(await body(req, 3000)); return send(200, { on: push.seen(b.endpoint, b.topic) });
    }
    if (req.method === 'POST' && a === '/v1/push/test') {
      if (limited(ip, 5)) return send(429, { error: 'slow down' });
      const b = JSON.parse(await body(req, 3000)), topic = String(b.topic).toLowerCase(), r = await push.test(b.endpoint, topic, { kind: 'test', url: topic.startsWith('w:') ? '/#check' : topic.startsWith('m:') ? '/mainnet.html' : '/app.html' });
      return r === 'sent' ? send(204) : send(r === 'wait' ? 429 : r === 'off' ? 404 : 502, { error: { wait: 'One test a minute. Try again shortly.', off: 'Alerts are off for this browser. Turn them on again.', failed: 'Your browser’s notification service did not accept it. Try again.' }[r] });
    }
    if (req.method === 'POST' && a === '/v1/push/topic') {
      if (limited(ip, 5)) return send(429, { error: 'slow down' });
      const b = JSON.parse(await body(req, 3000)), on = b.on !== false, topic = String(b.topic).toLowerCase();
      if (on && /^[am]:/.test(topic) && !(topic[0] === 'm' ? main : vault)?.isOpen(topic.slice(2))) return send(400, { error: 'that vault is not open yet, try again in a minute' });
      if (on && !newAlert(ip)) return send(429, { error: 'too many new alerts from this network today' });
      try {
        if (on && !(await push.confirm(b.sub, topic, b.ticket, topic.startsWith('w:') ? { kind: 'watching', url: '/#check' } : { kind: 'on', net: topic.startsWith('m:') ? 'main' : 'test', url: topic.startsWith('m:') ? '/mainnet.html' : '/app.html' }))) return send(502, { error: 'your browser’s notification service did not accept it' });
        push.subscribe(b.sub, topic, on, b.ticket);
        if (!on && topic.startsWith('w:') && !push.topics(topic).length) watch.forget(topic.slice(2));
      } catch (e) { return send(400, { error: e.message.slice(0, 80) }); }
      return send(204);
    }
    if (req.method === 'POST' && a === '/v1/e') {
      const { name } = JSON.parse(await body(req, 500)); if (!EVENTS.has(name)) return send(400, { error: 'unknown event' });
      q('INSERT INTO ev VALUES(?,?,1) ON CONFLICT(day,name) DO UPDATE SET n=n+1').run(day, name); return send(204);
    }
    if (req.method === 'POST' && a === '/v1/proof/seen') {
      if (limited(ip, 10)) return send(429, { error: 'slow down' });
      const b = JSON.parse(await body(req, 20_000));
      if (!isHex(b.h) || b.h.length !== 66 || !isAddress(b.wa) || !isHex(b.ws) || b.ws.length !== 132) return send(400, { error: 'bad proof' });
      const un = (x) => Buffer.from(String(x).replace(/-/g, '+').replace(/_/g, '/'), 'base64'), pk = un(b.pk), sig = un(b.qs);
      if (pk.length !== 2592 || sig.length !== 4627) return send(400, { error: 'bad proof' });
      let ok = false;
      try { ok = (await verifyMessage({ address: b.wa, message: { raw: b.h }, signature: b.ws })) && !!proofContext(sig, Buffer.from(b.h.slice(2), 'hex'), pk); } catch { ok = false; }
      if (!ok) return send(422, { error: 'proof does not verify' });
      const h = b.h.toLowerCase();
      if (q('INSERT OR IGNORE INTO proofby VALUES(?,?,?)').run(h, who(ip, day), day).changes > 0) {
        q('INSERT INTO proofseen VALUES(?,1,?) ON CONFLICT(h) DO UPDATE SET n=n+1').run(h, Date.now());
        q('INSERT INTO proofat VALUES(?,?)').run(h, Math.floor(Date.now() / 60_000) * 60_000);
      }
      const r = q('SELECT n, first FROM proofseen WHERE h=?').get(h);
      return send(200, { checks: r.n, since: r.first, recent: q('SELECT at FROM proofat WHERE h=? ORDER BY at DESC LIMIT 6').all(h).map((x) => x.at) });
    }
    if (a.startsWith('/v1/proof/')) {
      const h = a.split('/')[3]; if (!isHex(h) || h.length !== 66) return send(400, { error: 'bad hash' });
      const r = q('SELECT n, first FROM proofseen WHERE h=?').get(h.toLowerCase()); return send(200, { checks: r?.n ?? 0, since: r?.first ?? null }, 'public, max-age=30');
    }
    return send(404, { error: 'not found' });
  } catch (e) { if (!res.headersSent) send(400, { error: 'bad request' }); }
});
server.requestTimeout = 15_000;
server.listen(PORT, '127.0.0.1', () => console.log(vault ? vault.config.network : 'preview', 'on', PORT, files.size, 'files'));
