// Web Push without an account: the browser's push subscription is the only identity.
// Topics: "p:<proof hash>" (someone re-checked your proof) and "a:<address>" (that vault account), "m:<address>" (the same on mainnet) and "w:<address>" (a watched wallet); what they report is public on the chain.
// Stored: subscription endpoint + keys + topic list. No IP, no address, no email.
import * as wp from 'web-push';
const webpush = wp.default ?? wp; // CJS package
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createECDH, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export function createPush(db, dataDir, subject, { log = console.error, transport } = {}) {
  const keyFile = new URL('vapid.json', dataDir);
  let vapid;
  if (existsSync(keyFile)) vapid = JSON.parse(readFileSync(keyFile, 'utf8'));
  else { vapid = { ...webpush.generateVAPIDKeys(), topicSecret: randomBytes(32).toString('hex') }; writeFileSync(keyFile, JSON.stringify(vapid), { mode: 0o600 }); }
  if (!vapid.topicSecret) { vapid.topicSecret = randomBytes(32).toString('hex'); writeFileSync(keyFile, JSON.stringify(vapid), { mode: 0o600 }); }
  // a proof topic needs a ticket the hub hands out only after it verified the full proof (both signatures),
  // so knowing a hash alone is not enough to watch who checks it
  const ticketFor = (topic) => createHmac('sha256', Buffer.from(vapid.topicSecret, 'hex')).update(topic).digest('base64url');
  const ticketOk = (topic, t) => { const a = Buffer.from(ticketFor(topic)), b = Buffer.from(String(t ?? '')); return a.length === b.length && timingSafeEqual(a, b); };
  webpush.setVapidDetails(subject, vapid.publicKey, vapid.privateKey);

  db.exec(`CREATE TABLE IF NOT EXISTS pushsub(endpoint TEXT PRIMARY KEY, sub TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS pushtopic(endpoint TEXT, topic TEXT, PRIMARY KEY(endpoint, topic));
CREATE TABLE IF NOT EXISTS pushq(id TEXT, endpoint TEXT, topic TEXT, payload TEXT, expires INTEGER, urgency TEXT, due INTEGER, tries INTEGER, PRIMARY KEY(id, endpoint));`);
  const q = (s) => db.prepare(s);
  // seen = last time this browser opened the site; warned/stage = reminders already sent
  for (const c of ['seen', 'warned', 'stage']) if (!q("SELECT 1 FROM pragma_table_info('pushtopic') WHERE name=?").get(c)) db.exec(`ALTER TABLE pushtopic ADD COLUMN ${c} INTEGER`);
  q('UPDATE pushtopic SET seen=? WHERE seen IS NULL').run(Date.now());
  const MAX_TOPICS = 40, MAX_SUBS = 20_000, MAX_WALLETS = 10_000, DAY = 864e5, MAX_WATCHED = 8; // eight wallets a browser, so a few browsers cannot use up every place
  const len = (b64) => Buffer.from(b64, 'base64url').length;

  const onCurve = (k) => { const e = createECDH('prime256v1'); e.generateKeys(); e.computeSecret(Buffer.from(k, 'base64url')); return true; }; // throws on a point that is not on the curve
  // the hub only ever POSTs to real browser push services: no arbitrary URLs (SSRF)
  const PUSH_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.apple.com', 'notify.windows.com', 'push.services.mozilla.com'];
  function validSub(s) {
    try {
      if (!/^https:\/\/[a-z0-9.-]+\/[\x21-\x7e]*$/i.test(s?.endpoint)) return false; // nothing two URL parsers could read as different hosts
      const u = new URL(s.endpoint);
      const h = u.hostname.toLowerCase().replace(/\.$/, '');
      if (u.hash || u.port || u.hostname.endsWith('.') || u.href !== s.endpoint) return false;
      // only Windows puts its token in the query; anywhere else a query or an escape is a second spelling
      if (/(^|\.)notify\.windows\.com$/.test(u.hostname) ? u.pathname.includes('%') || !/^\?token=(?:[\w.~-]|%2b|%2f|%3d)+$/.test(u.search) && !/^\?token=(?:[\w.~-]|%2B|%2F|%3D)+$/.test(u.search) : /[?%]/.test(s.endpoint)) return false; // one address, one spelling: otherwise one browser could count as many
      return u.protocol === 'https:' && !u.username && !u.password && (u.port === '' || u.port === '443')
        && PUSH_HOSTS.some((d) => h === d || h.endsWith('.' + d))
        && typeof s.keys?.p256dh === 'string' && s.keys.p256dh.length < 200 && len(s.keys.p256dh) === 65 && typeof s.keys?.auth === 'string' && s.keys.auth.length < 60 && len(s.keys.auth) === 16 && s.endpoint.length < 1000 && onCurve(s.keys.p256dh);
    } catch { return false; }
  }
  const TOPIC = /^(p:0x[0-9a-f]{64}|[amw]:0x[0-9a-f]{40})$/;
  const drop = (endpoint) => { for (const t of ['pushtopic', 'pushsub', 'pushq']) q(`DELETE FROM ${t} WHERE endpoint=?`).run(endpoint); };
  // web-push only encrypts and signs. We send: same URL parser as the check above, no redirects, one hard deadline, and the answer's body is never read
  async function send(sub, body, TTL, urgency) {
    if (!validSub(sub)) throw new Error('address refused');
    const d = webpush.generateRequestDetails(sub, body, { TTL, urgency }), headers = { ...d.headers }; delete headers['Content-Length'];
    const r = await fetch(sub.endpoint, { method: 'POST', headers, body: d.body, redirect: 'error', signal: AbortSignal.timeout(8000) });
    await r.body?.cancel().catch(() => {});
    if (!r.ok) throw Object.assign(new Error('push service refused'), { statusCode: r.status });
  }
  const deliverTo = transport ?? send;
  function check(sub, topic, ticket) {
    if (!validSub(sub)) throw new Error('bad subscription');
    if (!TOPIC.test(topic)) throw new Error('bad topic');
    if (topic.startsWith('p:') && !ticketOk(topic, ticket)) throw new Error('open the proof link first');
    if (topic.startsWith('w:') && !q('SELECT 1 FROM pushtopic WHERE topic=?').get(topic) && q("SELECT COUNT(DISTINCT topic) n FROM pushtopic WHERE topic LIKE 'w:%'").get().n >= MAX_WALLETS) throw new Error('wallet alerts are full right now');
    if (topic.startsWith('w:') && !q('SELECT 1 FROM pushtopic WHERE endpoint=? AND topic=?').get(sub.endpoint, topic) && q("SELECT COUNT(*) n FROM pushtopic WHERE endpoint=? AND topic LIKE 'w:%'").get(sub.endpoint).n >= MAX_WATCHED) throw new Error('this browser already watches eight wallets');
    if (q('SELECT COUNT(*) n FROM pushtopic WHERE endpoint=?').get(sub.endpoint).n >= MAX_TOPICS) throw new Error('too many alerts on this device');
    if (!q('SELECT 1 FROM pushsub WHERE endpoint=?').get(sub.endpoint) && q('SELECT COUNT(*) n FROM pushsub').get().n >= MAX_SUBS) throw new Error('alerts are full right now');
  }
  function remove(endpoint, topic) {
    for (const t of ['pushtopic', 'pushq']) q(`DELETE FROM ${t} WHERE endpoint=? AND topic=?`).run(endpoint, topic);
    q('DELETE FROM pushsub WHERE endpoint=? AND NOT EXISTS (SELECT 1 FROM pushtopic t WHERE t.endpoint=pushsub.endpoint)').run(endpoint);
  }
  let flushing = false; const tested = new Map();
  async function flush() {
    if (flushing) return; flushing = true;
    try {
      q('DELETE FROM pushq WHERE expires<?').run(Date.now());
      const rows = q('SELECT p.*, s.sub FROM pushq p JOIN pushsub s ON s.endpoint=p.endpoint WHERE due<=? ORDER BY due LIMIT 60').all(Date.now());
      for (let i = 0; i < rows.length; i += 10) await Promise.all(rows.slice(i, i + 10).map(async (r) => {
        try { await deliverTo(JSON.parse(r.sub), r.payload, Math.max(60, Math.round((r.expires - Date.now()) / 1000)), r.urgency); q('DELETE FROM pushq WHERE id=? AND endpoint=?').run(r.id, r.endpoint); }
        catch (e) {
          if (e.statusCode === 404 || e.statusCode === 410) return drop(r.endpoint);
          log('push', 'send failed', e.statusCode ?? '', (e.message || '').slice(0, 80));
          q('UPDATE pushq SET tries=tries+1, due=? WHERE id=? AND endpoint=?').run(Date.now() + Math.min(3.6e6, 30_000 * 2 ** Math.min(7, r.tries)), r.id, r.endpoint);
        }
      }));
    } catch (e) { log('push', e.message?.slice(0, 120)); }
    flushing = false;
  }
  setInterval(flush, 3000).unref?.();
  // Wallet alerts nobody has come back to for 180 days make room for others, but never in silence: a reminder a month before, one a week before, and a last word. Vault alerts do not expire.
  let tidyBusy = false;
  async function tidy(now = Date.now()) { if (tidyBusy) return; tidyBusy = true; try { await tidyOnce(now); } finally { tidyBusy = false; } }
  async function tidyOnce(now) {
    const due = q("SELECT * FROM pushtopic WHERE topic LIKE 'w:%' AND seen<? AND (warned IS NULL OR warned<?) LIMIT 200").all(now - 150 * DAY, now - 7 * DAY);
    // a visit can arrive while a message is on its way: everything below only counts if the row is still the one we looked at
    const same = 'endpoint=? AND topic=? AND seen=? AND stage IS ?', key = (r) => [r.endpoint, r.topic, r.seen, r.stage];
    for (const r of due) {
      if (!q(`SELECT 1 FROM pushtopic WHERE ${same}`).get(...key(r))) continue;
      const stage = r.stage ?? 0, tell = (left) => { if (!q(`UPDATE pushtopic SET stage=?, warned=? WHERE ${same}`).run(stage + 1, now, ...key(r)).changes) return; q('INSERT OR IGNORE INTO pushq VALUES(?,?,?,?,?,?,?,0)').run('renew' + r.topic + now, r.endpoint, r.topic, JSON.stringify({ kind: 'renew', left, url: '/#check' }), now + 3 * DAY, 'normal', 0); };
      if (stage === 0) { tell(30); continue; }
      if (stage === 1) { if (now - r.warned >= 23 * DAY) tell(7); continue; }
      const sub = q('SELECT sub FROM pushsub WHERE endpoint=?').get(r.endpoint)?.sub;
      try { if (sub) await deliverTo(JSON.parse(sub), JSON.stringify({ kind: 'ended', url: '/#check' }), 7 * 86400, 'normal'); }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { drop(r.endpoint); continue; } if (now - r.warned < 14 * DAY) continue; } // the service is down: try again for another week
      if (q(`DELETE FROM pushtopic WHERE ${same}`).run(...key(r)).changes) remove(r.endpoint, r.topic);
    }
  }
  const tidying = () => tidy().catch((e) => log('push', 'tidy', e.message?.slice(0, 120))); setTimeout(tidying, 60_000).unref?.(); setInterval(tidying, 36e5).unref?.();

  return {
    publicKey: vapid.publicKey,
    // add or remove one topic for this subscription
    ticketFor,
    subscribe(sub, topic, on = true, ticket) {
      topic = String(topic).toLowerCase();
      if (on) check(sub, topic, ticket);
      if (!on) { // turning off never stores anything
        if (typeof sub?.endpoint !== 'string') throw new Error('bad subscription'); if (!TOPIC.test(topic)) throw new Error('bad topic');
        return remove(sub.endpoint, topic);
      }
      q('INSERT INTO pushsub VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET sub=excluded.sub, at=excluded.at').run(sub.endpoint, JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }), Date.now());
      q('INSERT INTO pushtopic(endpoint, topic, seen) VALUES(?,?,?) ON CONFLICT(endpoint, topic) DO UPDATE SET seen=excluded.seen, warned=NULL, stage=NULL').run(sub.endpoint, topic, Date.now());
    },
    // checked before anything is stored: a real browser's push service accepts the first notification, an invented address is refused
    async confirm(sub, topic, ticket, payload) {
      check(sub, topic, ticket);
      try { await deliverTo(sub, JSON.stringify(payload), 600, 'normal'); return true; }
      catch (e) { log('push', 'confirm failed', e.statusCode ?? ''); return false; }
    },
    // "does it reach this phone?": only to a browser that is already on the list for this topic, and at most once a minute
    async test(endpoint, topic, payload, now = Date.now()) {
      endpoint = String(endpoint); const row = q('SELECT s.sub FROM pushsub s JOIN pushtopic t ON t.endpoint=s.endpoint WHERE s.endpoint=? AND t.topic=?').get(endpoint, String(topic).toLowerCase());
      if (!row) return 'off';
      for (const [k, at] of tested) if (now - at > 60_000) tested.delete(k); if (tested.has(endpoint)) return 'wait'; tested.set(endpoint, now);
      try { await deliverTo(JSON.parse(row.sub), JSON.stringify(payload), 300, 'high'); return 'sent'; }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { drop(endpoint); return 'off'; } tested.delete(endpoint); log('push', 'test failed', e.statusCode ?? ''); return 'failed'; }
    },
    // one row per browser, so a browser that is offline is retried alone and nobody hears the same thing twice
    queue(id, topic, payload, { ttl = 86400, urgency = 'normal' } = {}) {
      for (const r of q('SELECT endpoint FROM pushtopic WHERE topic=?').all(topic.toLowerCase())) q('INSERT OR IGNORE INTO pushq VALUES(?,?,?,?,?,?,?,0)').run(id, r.endpoint, topic.toLowerCase(), JSON.stringify(payload), Date.now() + ttl * 1000, urgency, 0);
    },
    // the browser asks on every visit whether it is still on the list; that visit is also what keeps it there
    seen: (endpoint, topic) => q('UPDATE pushtopic SET seen=?, warned=NULL, stage=NULL WHERE endpoint=? AND topic=?').run(Date.now(), String(endpoint), String(topic).toLowerCase()).changes > 0,
    tidy,
    topics: (prefix) => q('SELECT DISTINCT topic FROM pushtopic WHERE topic LIKE ?').all(prefix + '%').map((x) => x.topic.slice(prefix.length)),
    flush,
  };
}
