// Reads the vault's events from Robinhood Chain into sqlite: the activity list, the public totals and the alerts. Read-only, holds no keys.
import { readFileSync } from 'node:fs';
import { createPublicClient, http, parseEventLogs } from 'viem';
import ABI from '../web/src/vault-abi.json' with { type: 'json' };

const KIND = { Opened: 'open', Deposited: 'deposit', Transferred: 'transfer', Withdrawn: 'withdraw', KeyChanged: 'key', RecoveryDelaySet: 'delay', RecoveryStarted: 'recovery', RecoveryCancelled: 'cancel' };
const SPAN = 9000n, OVERLAP = 300n, DAY = 864e5; // re-read a little every time: a block that was replaced near the head is picked up again

const TOKENS = { mainnet: [{ token: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', symbol: 'USDG', name: 'Global Dollar', decimals: 6 }, { token: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 }] };
// topic and page: the mainnet vault keeps its own database, alerts and page, so the two networks never mix
export function createVault({ db, file, push, log = console.error, every = 12_000, topic = 'a:', page = '/app.html' }) {
  const D = JSON.parse(readFileSync(file, 'utf8'));
  const pub = createPublicClient({ transport: http(D.rpc, { timeout: 12_000, retryCount: 4, retryDelay: 800 }) });
  db.exec(`CREATE TABLE IF NOT EXISTS vact(id TEXT PRIMARY KEY, block INTEGER, logi INTEGER, at INTEGER, tx TEXT, kind TEXT, owner TEXT, other TEXT, token TEXT, amount TEXT, info TEXT);
CREATE INDEX IF NOT EXISTS vact_owner ON vact(owner); CREATE INDEX IF NOT EXISTS vact_other ON vact(other);
CREATE TABLE IF NOT EXISTS vmeta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS vremind(who TEXT PRIMARY KEY, at INTEGER, due INTEGER);`);
  const q = (s) => db.prepare(s), net = D.chainId === 4663 ? 'main' : 'test'; // one address can have a vault on both: ids and notifications say which
  // another vault or chain: start its history from zero
  const id = `${D.chainId}:${D.vault}`;
  if (q("SELECT v FROM vmeta WHERE k='id'").get()?.v !== id) { db.exec('DELETE FROM vact; DELETE FROM vmeta; DELETE FROM vremind;'); q("INSERT INTO vmeta VALUES('id',?)").run(id); }
  let next = BigInt(q("SELECT v FROM vmeta WHERE k='next'").get()?.v ?? D.vaultBlock), readAt = 0, busy = false;
  const times = new Map();
  const timeOf = async (n) => { if (!times.has(n)) { if (times.size > 500) times.clear(); times.set(n, Number((await pub.getBlock({ blockNumber: n })).timestamp) * 1000); } return times.get(n); };

  // anyone can put dust into a vault: five such alerts a day, so nobody is worn down into switching alerts off. Everything else always gets through.
  const flood = (who, kind, owner) => {
    if (kind !== 'deposit' && !(kind === 'transfer' && who !== owner)) return false;
    return q("SELECT COUNT(*) n FROM vact WHERE at>? AND ((kind='deposit' AND owner=?) OR (kind='transfer' AND other=?))").get(Date.now() - DAY, who, who).n > 5;
  };
  async function step() {
    if (busy) return; busy = true;
    try {
      const head = await pub.getBlockNumber();
      for (;;) {
        const from = next - OVERLAP > BigInt(D.vaultBlock) ? next - OVERLAP : BigInt(D.vaultBlock), to = from + SPAN < head ? from + SPAN : head;
        if (to < from) break;
        const logs = parseEventLogs({ abi: ABI.vault, logs: await pub.getLogs({ address: D.vault, fromBlock: from, toBlock: to }) });
        for (const l of logs) {
          const kind = KIND[l.eventName]; if (!kind) continue;
          const a = l.args, key = `${l.transactionHash}:${l.logIndex}`;
          if (q('SELECT 1 FROM vact WHERE id=?').get(key)) continue;
          const at = await timeOf(l.blockNumber), owner = (kind === 'transfer' ? a.from : a.owner).toLowerCase(), other = (kind === 'deposit' ? a.from : a.to)?.toLowerCase() ?? null;
          const amount = kind === 'withdraw' ? a.received + a.fee : a.amount;
          db.exec('BEGIN'); try { // the event, its alert and its reminder are stored together or not at all
          q('INSERT OR IGNORE INTO vact VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(key, Number(l.blockNumber), l.logIndex, at, l.transactionHash, kind, owner, other, a.token ?? null, amount?.toString() ?? null, kind === 'recovery' ? String(a.readyAt) : null);
          const urgent = kind === 'recovery' || kind === 'key';
          if (push && kind !== 'open' && (urgent || Date.now() - at < DAY)) for (const who of new Set([owner, kind === 'transfer' ? other : null])) if (who && !flood(who, kind, owner)) push.queue(topic + key + who, topic + who, { net, kind: kind === 'transfer' && who !== owner ? 'received' : kind, url: page }, urgent ? { ttl: 14 * 86400, urgency: 'high' } : {});
          // the reminder ends only when the chain itself says so: the contract logs every way a replacement can end
          if (kind === 'recovery') q('INSERT OR REPLACE INTO vremind VALUES(?,?,?)').run(owner, at, Date.now() + DAY);
          if (kind === 'cancel' || kind === 'key') q('DELETE FROM vremind WHERE who=?').run(owner);
          db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
        }
        next = to + 1n; q("INSERT INTO vmeta VALUES('next',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(next.toString());
        if (to >= head) break;
      }
      readAt = Date.now();
    } catch (e) { log('vault', (e.shortMessage ?? e.message ?? '').split('\n')[0].slice(0, 140)); } // viem messages can hold the RPC address
    busy = false;
  }
  // A key replacement is told again every day until it is over: missing it is how a thief with the wallet would win.
  function remind() {
    for (const x of q('SELECT * FROM vremind WHERE due<=?').all(Date.now())) {
      push.queue(`again:${topic}${x.who}:${new Date().toISOString().slice(0, 10)}`, topic + x.who, { net, kind: 'recovery', url: page }, { ttl: 86400, urgency: 'high' });
      q('UPDATE vremind SET due=? WHERE who=?').run(Date.now() + DAY, x.who);
    }
  }
  if (push) setInterval(remind, D.network === 'vault-local' ? 500 : 60_000).unref?.();
  step(); setInterval(step, D.network === 'vault-local' ? 1000 : every).unref?.();

  const main = D.chainId === 4663, tokens = [{ token: '0x0000000000000000000000000000000000000000', symbol: 'ETH', name: main ? 'Ether' : 'Test Ether', decimals: 18 }, ...(main ? TOKENS.mainnet : [{ token: D.testUsd, symbol: 'tUSD', name: 'Twinelock Test Dollar', decimals: 6 }])];
  return {
    config: { network: D.network, chainId: D.chainId, rpc: D.rpc, explorer: D.explorer, vault: D.vault, verifier: D.verifier, testUsd: D.testUsd, guardian: D.guardian, tokens },
    isOpen: (addr) => !!q("SELECT 1 FROM vact WHERE owner=? AND kind='open'").get(addr),
    activity: (addr) => q('SELECT tx, logi, at, kind, owner, other, token, amount, info FROM vact WHERE owner=? OR (other=? AND kind=\'transfer\') ORDER BY block DESC, logi DESC LIMIT 60').all(addr, addr),
    totals: () => ({ readAt, accounts: q("SELECT COUNT(*) n FROM vact WHERE kind='open'").get().n, moves: q("SELECT COUNT(*) n FROM vact WHERE kind IN ('transfer','withdraw')").get().n, deposits: q("SELECT COUNT(*) n FROM vact WHERE kind='deposit'").get().n, lastAt: q('SELECT MAX(at) t FROM vact').get().t }),
  };
}
