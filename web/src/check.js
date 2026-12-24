// "Check a wallet": what one key controls and which contracts can still take tokens. Read from Robinhood Chain in this browser; the address never reaches our server.
import { createPublicClient, createWalletClient, custom, isAddress, getAddress, erc20Abi } from 'viem';
import { exposure, PERMIT2, P2 } from '../../lib/exposure.mjs';
import { api, el, fmtAmt, short, track, alertTopic, testAlert, hasAlert, checkAlerts, pushSupported } from './api.js';
import { lookalikeText } from '../../lib/tokens.mjs';
import { verdict, rank, isPermit2 } from '../../lib/verdict.mjs';
import { reader } from '../../lib/nodes.mjs';
import { holding, wallets } from './wallet.js';
const RPC = 'https://rpc.mainnet.chain.robinhood.com', EXPLORER = 'https://robinhoodchain.blockscout.com', KEY = 'pql.check';
const CHAIN = { id: 4663, name: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } }, blockExplorers: { default: { name: 'Blockscout', url: EXPLORER } } };
const pub = createPublicClient({ chain: CHAIN, transport: reader(RPC, { timeout: 12_000 }) });
const idOf = (o) => (o.token + o.spender + (o.via ? 'p2' : '')).toLowerCase(), PHONE = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), IOS = PHONE && !/Android/.test(navigator.userAgent), plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const saved = () => JSON.parse(localStorage.getItem(KEY) || 'null');

export async function run(address, sources) {
  const { items, wide = [], claims = {} } = await api('/v1/spenders'); if (!items.length || !sources.length) throw Object.assign(new Error('The list of tokens and apps is not available right now. Try again in a minute.'), { plain: true });
  const r = await exposure(pub, address, sources, items, { wide: wide.map((address) => ({ address, claims: claims[address] ?? null })) });
  // what was asked, in short form: only a permission that was asked about before and was not there can be called new
  r.asked = { t: sources.map((t) => cut(t.token)), s: items.map((s) => cut(s.address)), d: r.deepList.map(cut), w: wide.map(cut) }; return r;
}
const cut = (a) => a.slice(2, 10).toLowerCase();
const knew = (was, o) => { const q = was.asked, t = cut(o.token), s = cut(o.spender); return !!q && ((q.t.includes(t) && q.s.includes(s)) || (q.d.includes(t) && q.w.includes(s))); };
/** what changed since this device last checked, in a few words; null when nothing was saved */
export async function recheck(sources) {
  const was = saved(); if (!was) return null;
  const now = await run(was.address, sources), handed = now.delegate && !now.delegate.name && now.delegate.address !== was.delegate ? now.delegate.address : null; // the worst news is told also when other answers are missing
  if (now.missing || now.mute.length) return { address: was.address, at: was.at, partial: true, fresh: 0, handed };
  const more = now.open.filter((o) => !was.open.includes(idOf(o))), fresh = more.filter((o) => knew(was, o)).length;
  return { address: was.address, at: was.at, fresh, wider: more.length - fresh, open: now.open.length, total: now.total, handed };
}
async function close(btn, owner, o, li) {
  const lbl = btn.querySelector('.lbl'), say = (t) => (lbl.textContent = t); btn.disabled = true;
  try {
    const wc = createWalletClient({ chain: CHAIN, transport: custom(await holding(owner)) }), [a] = await wc.requestAddresses();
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
  const topic = 'w:' + owner.toLowerCase(), row = el('div', { class: 'ck-watch' }), said = el('small', { class: 'ck-said', role: 'status' }), say = (t, bad) => { said.textContent = t; said.classList.toggle('ck-err', !!bad); };
  const paint = () => {
    const on = hasAlert(topic), b = el('button', { class: on ? 'btn btn-ghost' : 'btn btn-primary', type: 'button', 'aria-pressed': String(on) }, el('span', { class: 'lbl', text: on ? 'Turn off' : 'Turn on alerts' }));
    b.addEventListener('click', async () => { b.disabled = true; say(''); try { await alertTopic(topic, !on); if (!on) track('alert_subscribe'); paint(); if (!on) say('We just sent a first notification to this device.'); row.querySelector('button').focus(); } catch (e) { b.disabled = false; say(e.message, true); } });
    const t = el('button', { class: 'btn btn-primary', type: 'button' }, el('span', { class: 'lbl', text: 'Send a test' }));
    t.addEventListener('click', async () => { t.disabled = true; say('Sending…'); try { await testAlert(topic); say(`Sent. It should appear within a minute. Nothing there? Allow notifications for this browser in your ${PHONE ? 'phone’s' : 'computer’s'} settings, turn off Do Not Disturb, then send another.`); } catch (e) { say(e.message, true); checkAlerts().then((fixed) => fixed && paint()).catch(() => {}); } t.disabled = false; });
    row.replaceChildren(el('div', {}, el('b', { text: on ? 'Alerts are on for this wallet' : 'Hear about it when this changes' }),
      el('small', { text: 'A notification within about two minutes when a token we cover leaves or a new contract gets permission to take it, through Permit2 too. After 5 of a kind for one token in a day, one summary an hour. Not for ETH itself. Open this site at least twice a year to keep them; we remind you first.' }),
      el('small', { text: on ? 'Our server keeps this address and your browser’s notification address until you turn it off.' : pushSupported() ? 'This is the one thing that sends us the address: our server has to know what to watch. No email, no account.' : IOS ? 'On iPhone and iPad, alerts work from the Home Screen: tap Share, then Add to Home Screen, open Twinelock from there and check this address again. Needs iOS 16.4 or newer.' : wallets().length && PHONE ? 'Wallet apps cannot show notifications. Open twinelock.cloud in Chrome to turn alerts on.' : 'This browser cannot receive notifications.' }), said), pushSupported() ? el('div', { class: 'ck-acts' }, on ? t : '', b) : '');
  };
  paint(); checkAlerts().then((fixed) => fixed && paint()).catch(() => {}); return row;
}
// the conclusion first: how bad is it, and what to do
function verdictLine(v, r, money) {
  const least = r.missing ? 'At least ' : '', n = v.contracts, copies = v.level === 'copy' ? '' : v.copyNow ? ' A contract can also take tokens that look like copies. We do not count those; if you hold one on purpose, close its permission too.' : v.copies ? ' Copies of other tokens are not counted.' : '';
  const [head, body] = {
    now: [`${least}${plural(n, 'contract')} can take ${v.usd > 0 ? `${v.unpriced ? 'more than' : 'up to'} ${money(v.usd).replace('under ', '')}` : 'tokens'} right now.`, `${v.named ? 'These are the published contracts of known swap apps. Swapping leaves such permissions behind, and they stay open, also if the app is hacked.' : 'No new signature needed.'}${v.usd > 0 || !v.unpriced ? '' : ' We have no price for them.'} ${v.named ? 'Close the ones you no longer use.' : 'Start at the top of the list and close every one you do not recognize or no longer use.'}`],
    sign: [v.copyNow ? 'For tokens we can value, only Permit2 is open.' : v.others ? 'For tokens you hold, only Permit2 is open.' : 'Only Permit2 is open.', 'We found no app allowed inside it for them, so moving them needs your signature first. A rarer app you allowed there before would not show here. ' + (v.fixed ? 'These tokens allow Permit2 for everyone and it cannot be closed, so be careful what you sign.' : 'That is normal if you swap. If you only hold the token or are not sure, close it.') + (v.others ? ' The other permissions below still count for tokens that arrive later: close the ones you do not use.' : '')],
    copy: ['Only tokens that look like copies can be taken.', 'Anyone can send such tokens to a wallet, so we put no value on them. If you did not buy them, leave them alone. If you hold one on purpose, close its permission.'],
    later: ['Nothing to take right now.', 'The permissions below stay open for tokens that arrive later. No hurry, but close the ones you do not use.'],
    delegate: ['Another contract acts for this wallet.', `This wallet handed itself over to a contract we do not know (EIP-7702). Such a contract can move everything here without any permission. Wallet apps do this for smart features, so it can be fine: check that you turned it on yourself. If not, move your tokens to a new wallet.${r.open.length ? ' The permissions below come on top of that.' : ''}`],
    partial: [`${r.mute.slice(0, 3).join(', ')}${r.mute.length > 3 ? ` and ${r.mute.length - 3} more` : ''} could not be read.`, 'The token itself gave no usable answer, so we cannot say what can be taken there. Do not read this as safe.' + (r.open.length ? ' What we could read is below.' : ' We found nothing open in the others.')],
    unknown: ['Too many answers are missing for a conclusion.', 'Do not read this as safe. Wait a minute and check again.'],
    none: ['Nothing open among the apps we checked.', 'We ask about the contracts people use most. A permission given to a rarely used one would not show here.'],
  }[v.level] ?? [];
  return head ? el('div', { class: 'ck-verdict', 'data-level': v.level }, el('b', { text: head }), el('p', { text: body + copies })) : null;
}
function render(box, owner, r) {
  const money = (v) => (v == null ? 'no price' : v > 0 && v < 0.01 ? 'under $0.01' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const v = verdict(r), list = el('ul', { class: 'ck-list' });
  const reach = (o) => {
    const amount = o.decimals == null ? `an unknown amount of ${o.symbol}` : `${fmtAmt(o.canTake.toString(), o.decimals)} ${o.symbol}`;
    if (o.canTake <= 0n) return 'nothing to take now, the balance is zero';
    if (!o.counted) return `${amount}, not counted as money`;
    const worth = o.usd == null ? `${amount}, price unknown` : money(o.usd);
    return isPermit2(o) ? `covers ${worth}, moves only with your signature or an app marked “through Permit2”` : `can take ${worth} now`;
  };
  const rows = v.open.map((o, i) => {
    const li = el('li', {}, el('div', {}, i === 0 && rank(o) === 3 && v.open.length > 1 && el('span', { class: 'ck-first', text: 'Look at this one first' }), el('b', { text: o.symbol }), ' to ', el('a', { class: 'link', href: `${EXPLORER}/address/${o.spender}`, target: '_blank', rel: 'noopener', title: o.spender, text: o.spenderName ? `${o.spenderName} ${short(o.spender)}` : short(o.spender) }), o.via && el('span', { class: 'ck-claim', text: ' through Permit2' }), o.spenderClaims && el('span', { class: 'ck-claim', text: ` calls itself “${o.spenderClaims}”` }),
      el('small', { text: `${o.builtin ? 'Built into this token for everyone, cannot be closed' : o.unlimited ? 'No amount limit' : o.decimals == null ? 'Limited' : 'Up to ' + fmtAmt(o.amount.toString(), o.decimals)}${o.until ? `, ends ${new Date(o.until * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''} · ${reach(o)}` }), o.lookalike && el('small', { text: lookalikeText(o.lookalike) }), el('small', { class: 'ck-err', role: 'status' })));
    if (wallets().length && !r.contract && !o.builtin) { const b = el('button', { class: 'btn btn-ghost', type: 'button', 'aria-label': `Close ${o.symbol} permission` }, el('span', { class: 'lbl', text: 'Close' })); b.addEventListener('click', () => close(b, owner, o, li)); li.append(b); }
    return li;
  });
  const CAP = 5, more = el('button', { class: 'link linkbtn', type: 'button', text: `Show all ${rows.length}`, onclick: () => { list.append(...rows.slice(CAP)); more.remove(); } });
  list.append(...rows.slice(0, CAP));
  const noPrice = r.balances.filter((b) => b.usd == null);
  const top = r.balances.slice(0, 3).map((b) => b.symbol).join(', ');
  box.replaceChildren(...[
    el('p', { class: 'ck-for' }, 'Result for ', el('span', { class: 'mono', title: owner, text: short(owner) })),
    el('div', { class: 'ck-nums' },
      el('div', {}, el('b', { text: noPrice.length ? (r.total ? `${money(r.total)}+` : '?') : r.total ? money(r.total) : '$0.00' }), el('span', { text: r.balances.length ? `moves with one signature${r.contract ? ' rule' : ''}: ${top}${r.balances.length > 3 ? ` and ${r.balances.length - 3} more` : ''}${noPrice.length ? `. No price for ${noPrice.slice(0, 3).map((b) => b.symbol).join(', ')}${noPrice.length > 3 ? ` and ${noPrice.length - 3} more` : ''}` : ''}` : 'in the tokens we can read' })),
      el('div', {}, el('b', { text: r.missing ? (r.open.length ? `${r.open.length}+` : '?') : String(r.open.length) }), el('span', { text: r.missing && !r.open.length ? 'open permissions could not be read' : r.open.length ? `open ${r.open.length === 1 ? 'permission' : 'permissions'}: ${[[3, 'can take tokens now'], [2, 'only with your signature or an app inside Permit2'], [1, 'on copies of other tokens'], [0, 'with nothing to take']].map(([k, t]) => [v.open.filter((o) => rank(o) === k).length, t]).filter(([c]) => c).map(([c, t]) => `${c} ${t}`).join(', ')}` : 'open permissions among the most used apps' }))),
    r.missing ? el('p', { class: 'ck-partial', role: 'alert' }, el('b', { text: 'This check is not complete. ' }), 'Robinhood Chain did not answer every question, so an open permission may be missing here. Wait a minute and check again.') : null,
    verdictLine(v, r, money),
    r.delegate && v.level !== 'delegate' ? el('p', { class: 'small' }, r.delegate.name ? 'This wallet runs as a smart account: ' : 'Also check this: another contract acts for this wallet and can move everything in it (EIP-7702): ', el('a', { class: 'link', href: `${EXPLORER}/address/${r.delegate.address}`, target: '_blank', rel: 'noopener', text: `${r.delegate.name ?? ''} ${short(r.delegate.address)}`.trim() }), r.delegate.name ? '. Your wallet app turned this on.' : '. If you did not turn that on, move your tokens to a new wallet.') : r.delegate ? el('p', { class: 'small' }, 'The contract: ', el('a', { class: 'link', href: `${EXPLORER}/address/${r.delegate.address}`, target: '_blank', rel: 'noopener', text: short(r.delegate.address) })) : null,
    v.open.some((o) => o.builtin && rank(o) >= 2) ? el('p', { class: 'small', text: 'A permission that is built into a token goes away only when you no longer hold that token.' }) : null,
    list, rows.length > CAP ? more : null,
    r.open.length && !wallets().length ? el('p', { class: 'small' }, ...(PHONE ? ['To close one, open this page inside your wallet app: ', el('a', { class: 'link', href: 'https://link.metamask.io/dapp/twinelock.cloud', rel: 'noopener', text: 'open in MetaMask' }), ', or type twinelock.cloud into your wallet’s own browser.'] : ['To close one here, open this page in the browser that has your wallet.'])) : null,
    r.hidden ? el('p', { class: 'small mute', text: `Not listed: ${plural(r.hidden, 'permission')} written into tokens for everyone, in tokens this wallet does not hold. You did not grant them and cannot close them.` }) : null,
    v.permit2 ? el('details', { class: 'ck-p2' }, el('summary', { text: 'What is Permit2?' }), el('p', { text: 'A shared approval contract that Uniswap and other swap apps use. Seeing it here is normal. It cannot move tokens by itself: it needs a signature from you, or an app you already allowed inside it. The ones we found are marked “through Permit2”.' }), el('p', { text: 'So the risk is in what you sign. Do not sign a request from a site you do not know. Closing Permit2 for a token stops both ways, and the next swap that needs it asks you again.' })) : null,
    ...(r.sample ? [] : [watchRow(owner)]),
    el('p', { class: 'small', text: r.contract ? 'This address is a smart account, so its own rules decide who can sign.' : r.nonce ? 'Its public key is already on the chain, because this wallet has sent a transaction. That is normal, and it is the part a future quantum computer would start from.' : 'This wallet has not sent a transaction here, so its public key is not visible on this chain.' }),
    el('p', { class: 'small mute', text: `Checked ${r.tokensChecked} tokens, the busiest ones and the stock tokens we know, against the ${r.spendersChecked} contracts most often approved${r.deepTokens ? `, and ${r.deepTokens === 1 ? 'the token' : `${r.deepTokens} tokens`} this wallet holds against ${r.wideChecked}` : ''}${r.failed ? `; ${plural(r.failed, 'question')} got no usable answer` : ''}. NFTs, quieter tokens and rarer contracts are not covered, so this is not a clean bill of health.` }),
    r.sample ? el('p', { class: 'small', text: 'This is our own wallet, the one that sets the deposit limit. It is an example, so this device does not remember it.' }) : el('p', { class: 'small' }, 'This result is remembered on this device only, so your next visit shows what is new. ', el('button', { class: 'link linkbtn', type: 'button', text: 'Forget it', onclick: async (e) => { const t = e.currentTarget.parentElement, w = 'w:' + owner.toLowerCase(); if (hasAlert(w)) { try { await alertTopic(w, false); } catch { t.append(' Turn alerts off first: our server did not answer.'); return; } box.querySelector('.ck-watch')?.remove(); } localStorage.removeItem(KEY); t.textContent = 'Forgotten.'; } }))].filter(Boolean));
  box.hidden = false;
}
export async function check(value, sources, box, current = () => true, sample = false) {
  const bad = (m) => Object.assign(new Error(m), { input: true });
  if (!isAddress(value, { strict: false })) throw bad('That is not a wallet address. It starts with 0x and has 42 characters.');
  if (!isAddress(value)) throw bad('One of the characters is wrong. Copy the address again.');
  const owner = getAddress(value), r = await run(owner, sources); if (!current()) return r;
  if (!r.missing && !sample) localStorage.setItem(KEY, JSON.stringify({ address: owner, at: Date.now(), open: r.open.map(idOf), total: r.total, delegate: r.delegate?.address ?? null, asked: r.asked }));
  r.sample = sample; render(box, owner, r); track('check_wallet'); return r;
}

/** does the mainnet vault take any token right now? */
export async function mainOpen() {
  const c = await api('/v1/main/config'); if (!c.vault) throw new Error('no vault');
  const caps = await Promise.all(c.tokens.map((t) => pub.readContract({ address: c.vault, abi: [{ type: 'function', name: 'cap', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }], functionName: 'cap', args: [t.token] })));
  return caps.some((x) => x > 0n);
}
// what is in the mainnet vault, read from the chain by the visitor: what people are owed next to what the contract really holds
export async function mainInside() {
  const c = await api('/v1/main/config'), one = (name) => ({ type: 'function', name, stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }), abi = ['cap', 'total', 'fees'].map(one), N = '0x' + '0'.repeat(40), blockNumber = await pub.getBlockNumber();
  const [[cap, total, fees], held] = await Promise.all([Promise.all(['cap', 'total', 'fees'].map((functionName) => pub.readContract({ address: c.vault, abi, functionName, args: [N], blockNumber }))), pub.getBalance({ address: c.vault, blockNumber })]);
  return { cap, total, owed: total + fees, held };
}
