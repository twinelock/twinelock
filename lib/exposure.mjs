// What one stolen wallet key, or one bad contract, could take today. Read-only, straight from Robinhood Chain; the address is not sent to us.
import { erc20Abi, parseAbi, zeroAddress } from 'viem';
export const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';
export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3', P2 = parseAbi(['function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)', 'function approve(address token, address spender, uint160 amount, uint48 expiration)']);
const CANARY = { address: MULTICALL, abi: parseAbi(['function getChainId() view returns (uint256)']), functionName: 'getChainId', args: [] };
/** Reads everything, and tells "this contract refuses" from "the network did not answer". Only the second kind is asked again, and what stays unanswered is reported in `lost`, never taken for zero. */
async function reads(pub, contracts, wait) {
  if (!contracts.length) return { rows: [], lost: new Set() };
  const many = (list, batchSize) => pub.multicall({ contracts: list, allowFailure: true, multicallAddress: MULTICALL, batchSize });
  const rows = [...(await many(contracts, 40_000))]; let bad = rows.flatMap((x, i) => (x.status === 'success' ? [] : [i]));
  for (let go = 0; go < 3 && bad.length; go++) {
    if (go) await new Promise((ok) => setTimeout(ok, wait * go));
    // each contract is asked on its own: a hostile token can burn the whole gas of a request, and that must not read as "no" from the honest ones beside it
    const still = [], by = new Map(); for (const k of bad) { const c = contracts[k].address.toLowerCase(); by.set(c, [...(by.get(c) ?? []), k]); }
    const groups = [...by.values()].flatMap((g) => Array.from({ length: Math.ceil(g.length / 100) }, (_, i) => g.slice(i * 100, i * 100 + 100)));
    const ask = async (part) => {
      const got = await many([...part.map((k) => contracts[k]), CANARY], 0), answered = got.at(-1).status === 'success';
      part.forEach((k, j) => { if (got[j].status === 'success') rows[k] = got[j]; else if (!answered) still.push(k); });
    };
    await Promise.all(Array.from({ length: 5 }, async () => { for (let g; (g = groups.shift()); ) await ask(g); }));
    bad = still;
  }
  return { rows, lost: new Set(bad) };
}
// EIP-7702: a wallet can hand itself over to a contract. Whoever that contract obeys can move everything, with no permission to be found on any token
export const DELEGATES = { '0x63c0c19a282a1b52b07dd5a65b58948a07dae32b': 'MetaMask smart account' };
const DEEP = 12; // tokens that get the long list of contracts: the ones with a balance, most valuable first
/** tokens: [{ token, symbol, priceUsd }], spenders: [{ address, name }] asked for every token, wide: [address, or { address, claims }] asked as well for the tokens this wallet holds */
export async function exposure(pub, owner, tokens, spenders, { wait = 1200, wide = [], now, stranger = '0x' + [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, '0')).join('') } = {}) {
  const erc = tokens.filter((t) => t.token !== zeroAddress), native = tokens.find((t) => t.token === zeroAddress), read = (address, functionName, args = []) => ({ address, abi: erc20Abi, functionName, args });
  const [clock, nonce, eth, code, { rows: meta, lost: noMeta }] = await Promise.all([now ?? pub.getBlock?.().then((b) => Number(b.timestamp)).catch(() => null), pub.getTransactionCount({ address: owner }), pub.getBalance({ address: owner }), pub.getCode({ address: owner }), reads(pub, erc.flatMap((t) => [read(t.token, 'balanceOf', [owner]), read(t.token, 'decimals')]), wait)]);
  const usd = (raw, dec, p) => (p == null ? null : (Number(raw) / 10 ** dec) * p);
  // an imitation can claim any balance, so it never counts as money. Merely sharing a name does not count: anyone can copy the name of a real token to get it left out
  const fake = (t) => !!t.lookalike && !t.lookalike.shared;
  // the chain's own clock decides whether a permission has run out; without it, a device clock that is a little fast must not hide one
  const time = clock ?? Date.now() / 1000 - 3600;
  // a balance without its decimals is not an amount: no size is guessed, but its permissions are still asked
  const got1 = (i) => meta[2 * i].status === 'success', got2 = (i) => meta[2 * i + 1].status === 'success';
  const held = erc.map((t, i) => (got1(i) ? { ...t, priceUsd: fake(t) || !got2(i) ? null : t.priceUsd, raw: meta[2 * i].result, decimals: got2(i) ? Number(meta[2 * i + 1].result) : null } : null)).filter(Boolean);
  const unread = erc.filter((_, i) => !got1(i));
  const near = new Set(spenders.map((s) => s.address.toLowerCase())), far = wide.map((a) => (typeof a === 'string' ? { address: a, name: null } : { name: null, ...a })).filter((a) => !near.has(a.address.toLowerCase()));
  const deep = new Set(held.filter((t) => t.raw > 0n).sort((a, b) => (usd(b.raw, b.decimals, b.priceUsd) ?? 0) - (usd(a.raw, a.decimals, a.priceUsd) ?? 0)).slice(0, DEEP)), ask = (t) => (deep.has(t) ? [...spenders, ...far] : spenders);
  const pairs = held.flatMap((t) => ask(t).map((s) => ({ t, s })));
  const { rows: got, lost } = await reads(pub, pairs.map(({ t, s }) => read(t.token, 'allowance', [owner, s.address])), wait);
  // a token that trusts Permit2 can be taken by whoever Permit2 lists
  const isP2 = (a) => a.toLowerCase() === PERMIT2.toLowerCase(), trust = pairs.flatMap((p, i) => (isP2(p.s.address) && (got[i].result ?? 0n) > 0n ? [{ t: p.t, cap: got[i].result }] : []));
  const inner = trust.flatMap(({ t, cap }) => ask(t).filter((s) => !isP2(s.address)).map((s) => ({ t, s, cap }))), { rows: p2, lost: noP2 } = await reads(pub, inner.map(({ t, s }) => ({ address: PERMIT2, abi: P2, functionName: 'allowance', args: [owner, t.token, s.address] })), wait);
  const least = (a, b) => (a < b ? a : b), through = inner.flatMap(({ t, s, cap }, i) => { const [amount, until] = p2[i].result ?? [0n, 0]; return amount > 0n && Number(until) >= time ? [{ t, s, raw: amount >= 2n ** 160n - 1n ? cap : least(amount, cap), via: true, until: Number(until) }] : []; });
  // some tokens let a contract (mostly Permit2) take from everybody, written into their code. A random address that never did anything shows which: nobody granted those and nobody can close them, so they only matter to someone who holds the token
  const direct = pairs.map((p, i) => ({ ...p, raw: got[i].result ?? 0n, via: false })).filter((x) => x.raw > 0n), { rows: any } = await reads(pub, direct.map(({ t, s }) => read(t.token, 'allowance', [stranger, s.address])), wait);
  // only when everybody gets at least as much as this owner: anything above that was granted by the owner, and can be closed
  const marked = direct.map((x, i) => ({ ...x, builtin: (any[i].result ?? 0n) >= x.raw })), listed = marked.filter((x) => !x.builtin || x.t.raw > 0n);
  const open = [...listed, ...through].map(({ t, s, raw, via, until, builtin = false }) => {
    const canTake = raw < t.raw ? raw : t.raw;
    return { token: t.token, symbol: t.symbol, lookalike: t.lookalike ?? null, counted: !fake(t), decimals: t.decimals, via, builtin, spender: s.address, spenderName: s.name, spenderClaims: s.claims ?? null, often: !!s.often, until: until && until < 4e9 ? until : null, unlimited: raw >= 2n ** 96n - 1n, amount: raw, canTake, usd: usd(canTake, t.decimals, t.priceUsd) };
  }).sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0) || (b.canTake > 0n) - (a.canTake > 0n));
  const balances = [...(eth > 0n && native ? [{ ...native, raw: eth, decimals: 18 }] : []), ...held.filter((t) => t.raw > 0n)].map((t) => ({ token: t.token, symbol: t.symbol, raw: t.raw, decimals: t.decimals, usd: usd(t.raw, t.decimals, t.priceUsd) })).sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));
  // tokens that refused to answer about money this wallet may hold: the network did its part, but nothing reassuring follows from it
  const mute = [...new Set([...unread, ...pairs.filter((p, i) => got[i].status !== 'success' && p.t.raw > 0n).map((p) => p.t)].map((t) => t.symbol))];
  const to = code?.toLowerCase().startsWith('0xef0100') ? '0x' + code.toLowerCase().slice(8) : null;
  return { nonce, delegate: to && { address: to, name: DELEGATES[to] ?? null }, mute, wideChecked: deep.size ? near.size + far.length : 0, deepTokens: deep.size, deepList: [...deep].map((t) => t.token), contract: !!code && code !== '0x' && !to, balances, open, total: balances.reduce((a, b) => a + (b.usd ?? 0), 0), failed: erc.filter((_, i) => !got1(i) || !got2(i)).length + got.filter((g) => g.status !== 'success').length, missing: noMeta.size + lost.size + noP2.size, hidden: marked.length - listed.length, tokensChecked: erc.length, spendersChecked: spenders.length };
}
