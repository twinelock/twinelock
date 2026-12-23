// "Check a wallet": what one key controls and which contracts can still take tokens. Read from Robinhood Chain in this browser; the address never reaches our server.
import { createPublicClient, createWalletClient, custom, isAddress, getAddress, erc20Abi } from 'viem';
import { exposure, PERMIT2, P2 } from '../../lib/exposure.mjs';
import { api, el, fmtAmt, short, track, alertTopic, hasAlert, checkAlerts, pushSupported } from './api.js';
import { lookalikeText } from '../../lib/tokens.mjs';
import { verdict, rank, isPermit2 } from '../../lib/verdict.mjs';
import { reader } from '../../lib/nodes.mjs';
const RPC = 'https://rpc.mainnet.chain.robinhood.com', EXPLORER = 'https://robinhoodchain.blockscout.com', KEY = 'pql.check';
const CHAIN = { id: 4663, name: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } }, blockExplorers: { default: { name: 'Blockscout', url: EXPLORER } } };
const pub = createPublicClient({ chain: CHAIN, transport: reader(RPC, { timeout: 12_000 }) });
const idOf = (o) => (o.token + o.spender + (o.via ? 'p2' : '')).toLowerCase(), PHONE = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), IOS = PHONE && !/Android/.test(navigator.userAgent), plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const saved = () => JSON.parse(localStorage.getItem(KEY) || 'null');

export async function run(address, sources) {
  const { items } = await api('/v1/spenders'); if (!items.length || !sources.length) throw new Error('The list of tokens and apps is still loading. Try again in a minute.');
  return exposure(pub, address, sources, items);
}
/** what changed since this device last checked, in a few words; null when nothing was saved */
export async function recheck(sources) {
  const was = saved(); if (!was) return null;
  const now = await run(was.address, sources); if (now.missing) return { address: was.address, at: was.at, partial: true, fresh: 0 };
  const fresh = now.open.filter((o) => !was.open.includes(idOf(o))).length;
  return { address: was.address, at: was.at, fresh, open: now.open.length, total: now.total };
}
async function close(btn, owner, o, li) {
  const lbl = btn.querySelector('.lbl'), say = (t) => (lbl.textContent = t); btn.disabled = true;
  try {
    const wc = createWalletClient({ chain: CHAIN, transport: custom(window.ethereum) }), [a] = await wc.requestAddresses();
    if (getAddress(a) !== owner) throw new Error(`Your wallet is on ${short(a)}. Switch it to ${short(owner)} first.`);
    if ((await wc.getChainId()) !== CHAIN.id) { try { await wc.switchChain({ id: CHAIN.id }); } catch (e) { if (e?.code === 4001) throw e; await wc.addChain({ chain: CHAIN }); await wc.switchChain({ id: CHAIN.id }); } }
    say('Confirm in your wallet');
    const hash = await wc.writeContract(o.via ? { account: owner, address: PERMIT2, abi: P2, functionName: 'approve', args: [o.token, o.spender, 0n, 0] } : { account: owner, address: o.token, abi: erc20Abi, functionName: 'approve', args: [o.spender, 0n] });
    say('Closing'); const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== 'success' || (o.via ? (await pub.readContract({ address: PERMIT2, abi: P2, functionName: 'allowance', args: [owner, o.token, o.spender] }))[0] : await pub.readContract({ address: o.token, abi: erc20Abi, functionName: 'allowance', args: [owner, o.spender] })) !== 0n) throw new Error('The network did not accept it. The permission is still open.');
    li.classList.add('shut'); btn.replaceWith(el('span', { class: 'ck-shut', text: 'Closed' }));
    const w = saved(); if (w) { w.open = w.open.filter((x) => x !== idOf(o)); localStorage.setItem(KEY, JSON.stringify(w)); }
  } catch (e) { btn.disabled = false; say('Close'); li.querySelector('.ck-err').textContent = e?.code === 4001 || /rejected|denied/i.test(e?.shortMessage ?? e?.message ?? '') ? 'You rejected it in your wallet.' : (e?.shortMessage ?? e?.message ?? 'Failed').slice(0, 140); }
}
function watchRow(owner) {
  const topic = 'w:' + owner.toLowerCase(), row = el('div', { class: 'ck-watch' }), said = el('small', { class: 'ck-err', role: 'status' });
  const paint = () => {
    const on = hasAlert(topic), b = el('button', { class: on ? 'btn btn-ghost' : 'btn btn-primary', type: 'button', 'aria-pressed': String(on) }, el('span', { class: 'lbl', text: on ? 'Turn off' : 'Turn on alerts' }));
    b.addEventListener('click', async () => { b.disabled = true; said.textContent = ''; try { await alertTopic(topic, !on); if (!on) track('alert_subscribe'); paint(); row.querySelector('button').focus(); } catch (e) { b.disabled = false; said.textContent = e.message; } });
    row.replaceChildren(el('div', {}, el('b', { text: on ? 'Alerts are on for this wallet' : 'Hear about it when this changes' }),
      el('small', { text: 'A notification within about two minutes when a token we cover leaves or a new contract gets permission to take it, through Permit2 too. After 5 of a kind for one token in a day, one summary an hour. Not for ETH itself. Open this site at least twice a year to keep them; we remind you first.' }),
      el('small', { text: on ? 'Our server keeps this address and your browser’s notification address until you turn it off.' : pushSupported() ? 'This is the one thing that sends us the address: our server has to know what to watch. No email, no account.' : IOS ? 'On iPhone and iPad, alerts work from the Home Screen: tap Share, then Add to Home Screen, open Twinelock from there and check this address again. Needs iOS 16.4 or newer.' : window.ethereum && PHONE ? 'Wallet apps cannot show notifications. Open twinelock.cloud in Chrome to turn alerts on.' : 'This browser cannot receive notifications.' }), said), pushSupported() ? b : '');
  };
  paint(); checkAlerts().then((fixed) => fixed && paint()).catch(() => {}); return row;
}
// the conclusion first: how bad is it, and what to do
function verdictLine(v, r, money) {
  const least = r.missing ? 'At least ' : '', n = v.contracts, copies = v.level === 'copy' ? '' : v.copyNow ? ' A contract can also take tokens that look like copies. We do not count those; if you hold one on purpose, close its permission too.' : v.copies ? ' Copies of other tokens are not counted.' : '';
  const [head, body] = {
    now: [`${least}${plural(n, 'contract')} can take ${v.usd > 0 ? `${v.unpriced ? 'more than' : 'up to'} ${money(v.usd).replace('under ', '')}` : 'tokens'} right now.`, `No new signature needed.${v.usd > 0 || !v.unpriced ? '' : ' We have no price for them.'} Start at the top of the list and close every one you do not recognize or no longer use.`],
    sign: [v.copyNow ? 'For tokens we can value, only Permit2 is open.' : v.others ? 'For tokens you hold, only Permit2 is open.' : 'Only Permit2 is open.', 'We found no app allowed inside it for them, so moving them needs your signature first. A rarer app you allowed there before would not show here. ' + (v.fixed ? 'These tokens allow Permit2 for everyone and it cannot be closed, so be careful what you sign.' : 'That is normal if you swap. If you only hold the token or are not sure, close it.') + (v.others ? ' The other permissions below still count for tokens that arrive later: close the ones you do not use.' : '')],
    copy: ['Only tokens that look like copies can be taken.', 'Anyone can send such tokens to a wallet, so we put no value on them. If you did not buy them, leave them alone. If you hold one on purpose, close its permission.'],
    later: ['Nothing to take right now.', 'The permissions below stay open for tokens that arrive later. No hurry, but close the ones you do not use.'],
    unknown: ['Too many answers are missing for a conclusion.', 'Do not read this as safe. Wait a minute and check again.'],
    none: ['No open permissions found.', 'Nothing to close among the tokens and apps we checked.'],
  }[v.level] ?? [];
  return head ? el('div', { class: 'ck-verdict', 'data-level': v.level }, el('b', { text: head }), el('p', { text: body + copies })) : null;
}
function render(box, owner, r) {
  const money = (v) => (v == null ? 'no price' : v > 0 && v < 0.01 ? 'under $0.01' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const v = verdict(r), list = el('ul', { class: 'ck-list' });
  const reach = (o) => {
    const amount = `${fmtAmt(o.canTake.toString(), o.decimals)} ${o.symbol}`;
    if (o.canTake <= 0n) return 'nothing to take now, the balance is zero';
    if (!o.counted) return `${amount}, not counted as money`;
    const worth = o.usd == null ? `${amount}, price unknown` : money(o.usd);
    return isPermit2(o) ? `covers ${worth}, moves only with your signature or an app marked “through Permit2”` : `can take ${worth} now`;
  };
  const rows = v.open.map((o, i) => {
    const li = el('li', {}, el('div', {}, i === 0 && rank(o) === 3 && v.open.length > 1 && el('span', { class: 'ck-first', text: 'Look at this one first' }), el('b', { text: o.symbol }), ' to ', el('a', { class: 'link', href: `${EXPLORER}/address/${o.spender}`, target: '_blank', rel: 'noopener', title: o.spender, text: o.spenderName ? `${o.spenderName} ${short(o.spender)}` : short(o.spender) }), o.via && el('span', { class: 'ck-claim', text: ' through Permit2' }), o.spenderClaims && el('span', { class: 'ck-claim', text: ` calls itself “${o.spenderClaims}”` }),
      el('small', { text: `${o.builtin ? 'Built into this token for everyone, cannot be closed' : o.unlimited ? 'No limit' : 'Up to ' + fmtAmt(o.amount.toString(), o.decimals)} · ${reach(o)}` }), o.lookalike && el('small', { text: lookalikeText(o.lookalike) }), el('small', { class: 'ck-err', role: 'status' })));
    if (window.ethereum && !r.contract && !o.builtin) { const b = el('button', { class: 'btn btn-ghost', type: 'button', 'aria-label': `Close ${o.symbol} permission` }, el('span', { class: 'lbl', text: 'Close' })); b.addEventListener('click', () => close(b, owner, o, li)); li.append(b); }
    return li;
  });
  const CAP = 5, more = el('button', { class: 'link linkbtn', type: 'button', text: `Show all ${rows.length}`, onclick: () => { list.append(...rows.slice(CAP)); more.remove(); } });
  list.append(...rows.slice(0, CAP));
  const top = r.balances.slice(0, 3).map((b) => b.symbol).join(', ');
  box.replaceChildren(...[
    el('div', { class: 'ck-nums' },
      el('div', {}, el('b', { text: r.total ? money(r.total) : '$0.00' }), el('span', { text: r.balances.length ? `moves with one signature${r.contract ? ' rule' : ''}: ${top}${r.balances.length > 3 ? ` and ${r.balances.length - 3} more` : ''}` : 'in the tokens we can read' })),
      el('div', {}, el('b', { text: r.missing ? (r.open.length ? `${r.open.length}+` : '?') : String(r.open.length) }), el('span', { text: r.missing && !r.open.length ? 'open permissions could not be read' : r.open.length ? `open ${r.open.length === 1 ? 'permission' : 'permissions'} to take tokens without asking again` : 'open permissions among the most used apps' }))),
    r.missing ? el('p', { class: 'ck-partial', role: 'alert' }, el('b', { text: 'This check is not complete. ' }), 'Robinhood Chain did not answer every question, so an open permission may be missing here. Wait a minute and check again.') : null,
    verdictLine(v, r, money),
    v.open.some((o) => o.builtin && rank(o) >= 2) ? el('p', { class: 'small', text: 'A permission that is built into a token goes away only when you no longer hold that token.' }) : null,
    list, rows.length > CAP ? more : null,
    r.hidden ? el('p', { class: 'small mute', text: `Not listed: ${plural(r.hidden, 'permission')} written into tokens for everyone, in tokens this wallet does not hold. You did not grant them and cannot close them.` }) : null,
    v.permit2 ? el('details', { class: 'ck-p2' }, el('summary', { text: 'What is Permit2?' }), el('p', { text: 'A shared approval contract that Uniswap and other swap apps use. Seeing it here is normal. It cannot move tokens by itself: it needs a signature from you, or an app you already allowed inside it. The ones we found are marked “through Permit2”.' }), el('p', { text: 'So the risk is in what you sign. Do not sign a request from a site you do not know. Closing Permit2 for a token stops both ways, and the next swap that needs it asks you again.' })) : null,
    watchRow(owner),
    r.open.length && !window.ethereum ? el('p', { class: 'small' }, ...(PHONE ? ['To close one, open this page inside your wallet app: ', el('a', { class: 'link', href: 'https://link.metamask.io/dapp/twinelock.cloud', rel: 'noopener', text: 'open in MetaMask' }), ', or type twinelock.cloud into your wallet’s own browser.'] : ['To close one here, open this page in the browser that has your wallet.'])) : null,
    el('p', { class: 'small', text: r.contract ? 'This address is a smart account, so its own rules decide who can sign.' : r.nonce ? 'Its public key is already on the chain, because this wallet has sent a transaction. That is normal, and it is the part a future quantum computer would start from.' : 'This wallet has not sent a transaction here, so its public key is not visible on this chain.' }),
    el('p', { class: 'small mute', text: `Checked ${r.tokensChecked} tokens, the busiest ones and the stock tokens we know, against the ${r.spendersChecked} contracts most often approved lately${r.failed ? `; ${plural(r.failed, 'answer')} did not arrive` : ''}. A quieter token or a rarer contract would not show, so this is not a clean bill of health.` }),
    el('p', { class: 'small' }, 'This result is remembered on this device only, so your next visit shows what is new. ', el('button', { class: 'link linkbtn', type: 'button', text: 'Forget it', onclick: async (e) => { const t = e.currentTarget.parentElement, w = 'w:' + owner.toLowerCase(); if (hasAlert(w)) { try { await alertTopic(w, false); } catch { t.append(' Turn alerts off first: our server did not answer.'); return; } box.querySelector('.ck-watch')?.remove(); } localStorage.removeItem(KEY); t.textContent = 'Forgotten.'; } }))].filter(Boolean));
  box.hidden = false;
}
export async function check(value, sources, box) {
  if (!isAddress(value, { strict: false })) throw new Error('That is not a wallet address. It starts with 0x and has 42 characters.');
  if (!isAddress(value)) throw new Error('One of the characters is wrong. Copy the address again.');
  const owner = getAddress(value), r = await run(owner, sources);
  if (!r.missing) localStorage.setItem(KEY, JSON.stringify({ address: owner, at: Date.now(), open: r.open.map(idOf), total: r.total }));
  render(box, owner, r); track('check_wallet'); return r;
}
