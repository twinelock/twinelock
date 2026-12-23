// Wallet alerts: a new permission, or tokens leaving. One request a minute covers every watched wallet. Reads public events only.
// Only tokens from our own list count, and only non-zero amounts: anyone can make a token, or a zero transfer, that names your address.
const APPROVAL = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
// Permit2 hands out permissions of its own: once a token trusts Permit2, a new spender there leaves no trace on the token
export const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
const P2_APPROVAL = '0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b', P2_PERMIT = '0xc6a377bfc4eb120024a8ac08eef205be16b817020812c73223e81d1bdb9708ec';
export const DAILY = 5; // per wallet, token and kind: a token that floods its own events can only mute itself
export function createWatch({ db, push, tokens, rpc = 'https://rpc.mainnet.chain.robinhood.com', every = 60_000, log = console.error }) {
  db.exec('CREATE TABLE IF NOT EXISTS wmeta(k TEXT PRIMARY KEY, v INTEGER); CREATE TABLE IF NOT EXISTS wday(who TEXT, day TEXT, n INTEGER, PRIMARY KEY(who, day)); CREATE TABLE IF NOT EXISTS wheavy(who TEXT PRIMARY KEY, next INTEGER, tried INTEGER);');
  const q = (s) => db.prepare(s), hx = (n) => '0x' + n.toString(16), pad = (a) => '0x' + a.slice(2).padStart(64, '0');
  const call = async (method, params) => { const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) }), j = await r.json(); if (j.error || !r.ok) throw Object.assign(new Error(j.error?.message?.slice(0, 120) ?? 'rpc ' + r.status), { refused: r.ok && !/too many requests|rate limit/i.test(j.error?.message ?? '') }); return j.result; };
  const save = (n) => q("INSERT INTO wmeta VALUES('next',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(n);
  let busy = false;
  const TOO_BIG = /exceeds limit of \d+/i; // the network's own words for "that answer has too many events"
  // `refused` = the network answered and said no to this question. Then the question is split until one address is left, which moves to its own lane: read again there, never dropped.
  // No answer, or "slow down", is an outage: everything is read again next time.
  const ask = (from, to, who, address) => call('eth_getLogs', [{ fromBlock: hx(from), toBlock: hx(to), address: [...address, PERMIT2], topics: [[APPROVAL, TRANSFER, P2_APPROVAL, P2_PERMIT], who.map(pad)] }]);
  // finds the one address that is too busy and moves it to a lane of its own, so it can only delay itself
  async function read(from, to, who, address) {
    try { return await ask(from, to, who, address); }
    catch (e) {
      if (!e.refused) throw e;
      if (!TOO_BIG.test(e.message)) await ask(to, to, ['0x' + '0'.repeat(39) + '1'], address); // is it this question, or every question of this sort?
      if (who.length === 1) { q('INSERT OR IGNORE INTO wheavy VALUES(?,?,0)').run(who[0], from); return []; }
      const m = who.length >> 1; return (await read(from, to, who.slice(0, m), address)).concat(await read(from, to, who.slice(m), address));
    }
  }
  // keeps only what will be told, so a large answer does not stay in memory
  function pick(logs, names, hits = new Map()) {
    for (const l of logs) {
      const p2 = l.address.toLowerCase() === PERMIT2;
      if (l.topics.length !== (p2 ? 4 : 3) || !/[1-9a-f]/.test(l.data.slice(2, 66))) continue; // the amount is the first word in all of them
      const owner = '0x' + l.topics[1].slice(26), token = p2 ? '0x' + l.topics[2].slice(26) : l.address.toLowerCase(); if (!names.has(token)) continue;
      const k = owner + l.transactionHash + token, left = l.topics[0] === TRANSFER, h = hits.get(k) ?? { owner, token, tx: l.transactionHash, kind: 'permit', sym: names.get(token), direct: false, to: new Map() };
      // one message per token and transaction; tokens leaving matters more. Every spender is remembered: a familiar one must not hide a new one next to it
      if (left) h.kind = 'left'; else { if (!p2) h.direct = true; const who = (p2 ? 'p2:' : 'ok:') + l.topics[p2 ? 3 : 2].slice(26), bits = BigInt('0x' + l.data.slice(2, 66)).toString(2).length; h.to.set(who, Math.max(bits, h.to.get(who) ?? 0)); }
      hits.set(k, h);
    }
    return hits;
  }
  const known = (x, day) => q('SELECT n FROM wday WHERE who=? AND day=?').get(x, day)?.n ?? 0, learn = (x, day, n) => q('INSERT INTO wday VALUES(?,?,?) ON CONFLICT(who, day) DO UPDATE SET n=excluded.n').run(x, day, n);
  function report(hits) {
    const now = new Date().toISOString(), day = now.slice(0, 10), count = (x) => q('INSERT INTO wday VALUES(?,?,1) ON CONFLICT(who, day) DO UPDATE SET n=n+1 RETURNING n').get(x, day).n;
    for (const h of hits.values()) {
      // swap apps renew the same Permit2 permission all day: told once, and again when the amount at least doubles
      const fresh = [...h.to].map(([who, bits]) => [[h.owner, h.token, who].join(':'), bits]).filter(([x, bits]) => bits > known(x, day));
      if (h.kind === 'left') tell(h, 'left');
      // some tokens repeat the old permission, smaller, each time it is used: a spender already told today is not told again beside a transfer
      // a new spender is told even when tokens left in the same transaction, and only counts as known once the message is queued
      if ((fresh.length || (h.direct && h.kind === 'permit')) && tell(h, 'permit')) for (const [x, bits] of fresh) learn(x, day, bits);
    }
    function tell(h, kind) {
      const k = [h.owner, h.token, kind].join(':'), more = count(k) > DAILY;
      if (more && count(k + now.slice(10, 13)) > 1) return false; // past the limit: one summary an hour, never silence
      push.queue('w' + h.tx + k, 'w:' + h.owner, { kind, more, sym: String(h.sym).slice(0, 16), at: h.token.slice(0, 6) + '…' + h.token.slice(-4), who: h.owner.slice(0, 6) + '…' + h.owner.slice(-4), url: '/#check' }, { urgency: 'high' });
      return true;
    }
  }
  const tooMuch = (who) => push.queue('lots' + who + new Date().toISOString().slice(0, 13), 'w:' + who, { kind: 'lots', who: who.slice(0, 6) + '…' + who.slice(-4), url: '/#check' }, { urgency: 'high' });
  async function heavy(who, next, head, main, address, names) {
    if (head - next > 30_000) { tooMuch(who); next = head - 1000; q('UPDATE wheavy SET next=? WHERE who=?').run(next, who); } // more than it can catch up on: say so instead of falling further behind
    for (let i = 0, span = 499; i < 4 && next <= head; i++) {
      const to = Math.min(head, next + span);
      try { report(pick(await ask(next, to, [who], address), names)); next = to + 1; }
      catch (e) { if (!TOO_BIG.test(e.message)) throw e; if (span > 50) { span >>= 2; continue; } tooMuch(who); next = to + 1; }
      q('UPDATE wheavy SET next=? WHERE who=?').run(next, who);
    }
    if (next >= main) q('DELETE FROM wheavy WHERE who=?').run(who); // caught up: back with the others
  }
  async function step() {
    if (busy) return; busy = true;
    try {
      const all = push.topics('w:'), head = parseInt(await call('eth_blockNumber', [])) - 20; // a few seconds behind, so a replaced block is not reported
      let next = q("SELECT v FROM wmeta WHERE k='next'").get()?.v ?? head;
      for (const { who } of q('SELECT who FROM wheavy').all()) if (!all.includes(who)) q('DELETE FROM wheavy WHERE who=?').run(who);
      q('DELETE FROM wday WHERE day<?').run(new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10));
      if (!all.length) { save(head); return; }
      const names = new Map((await tokens()).filter((t) => !/^0x0+$/.test(t.token)).map((t) => [t.token.toLowerCase(), t.symbol])), address = [...names.keys()]; if (!names.size) return;
      try {
        while (next <= head) { // the place is saved only after every wallet was read, so a failed request is read again
          const to = Math.min(head, next + 9999), apart = new Set(q('SELECT who FROM wheavy').all().map((x) => x.who)), who = all.filter((x) => !apart.has(x)), hits = new Map();
          for (let i = 0; i < who.length; i += 1000) pick(await read(next, to, who.slice(i, i + 1000), address), names, hits); // the network takes a thousand addresses in one question
          report(hits); next = to + 1; save(next);
        }
      } catch (e) { log('watch', e.message); }
      for (const h of q('SELECT * FROM wheavy ORDER BY tried LIMIT max(5, (SELECT COUNT(*) / 10 FROM wheavy))').all()) try { q('UPDATE wheavy SET tried=? WHERE who=?').run(Date.now(), h.who); await heavy(h.who, h.next, head, next, address, names); } catch (e) { log('watch', 'busy wallet', e.message); }
    } catch (e) { log('watch', e.message); } finally { busy = false; }
  }
  const ready = step(); setInterval(step, every).unref?.(); // ready: the first round is over
  // alerts turned off: nothing about that address stays behind
  return { step, ready, forget: (who) => { if (!/^0x[0-9a-f]{40}$/.test(who)) return; q('DELETE FROM wday WHERE substr(who, 1, 42)=?').run(who); q('DELETE FROM wheavy WHERE who=?').run(who); } };
}
