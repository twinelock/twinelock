// The wallet check in one sentence, and which permission to look at first. Pure: takes what exposure() read.
import { PERMIT2 } from './exposure.mjs';
export const isPermit2 = (o) => o.spender.toLowerCase() === PERMIT2.toLowerCase();
// 3 = that contract can take tokens now. 2 = Permit2 itself, which needs a signature or an app allowed inside it.
// 1 = a token that looks like a copy of another one: anybody can send those with a permission inside, so they never come before a real token. 0 = the balance is empty
export const rank = (o) => (o.canTake <= 0n ? 0 : !o.counted ? 1 : isPermit2(o) ? 2 : 3);
export function verdict(r) {
  const open = [...r.open].sort((a, b) => rank(b) - rank(a) || (b.usd ?? 0) - (a.usd ?? 0));
  const now = open.filter((o) => rank(o) === 3), most = new Map(); // two contracts that reach the same balance can take it once, not twice
  for (const o of now) most.set(o.token.toLowerCase(), Math.max(most.get(o.token.toLowerCase()) ?? 0, o.usd ?? 0));
  const has = (n) => open.some((o) => rank(o) === n), found = now.length ? 'now' : has(2) ? 'sign' : has(1) ? 'copy' : open.length ? 'later' : 'none';
  // answers that never arrived may hide a worse permission, so nothing reassuring is said without them
  // a contract we do not know acts for this wallet: it needs no permission at all
  const handed = !!r.delegate && !r.delegate.name;
  const level = found === 'now' ? 'now' : handed ? 'delegate' : r.missing ? 'unknown' : r.mute?.length ? 'partial' : found;
  return { level, handed, open, contracts: new Set(now.map((o) => o.spender.toLowerCase())).size, named: now.length > 0 && now.every((o) => o.spenderName), usd: [...most.values()].reduce((a, b) => a + b, 0), unpriced: now.some((o) => o.usd == null), others: open.some((o) => rank(o) === 0 && !isPermit2(o)), copyNow: open.some((o) => rank(o) === 1 && !isPermit2(o)), fixed: has(2) && open.filter((o) => rank(o) === 2).every((o) => o.builtin), copies: open.some((o) => !o.counted && o.canTake > 0n), permit2: open.some((o) => isPermit2(o) || o.via) };
}
