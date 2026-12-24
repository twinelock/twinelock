import { createPublicClient, createWalletClient, custom, http, parseUnits, formatUnits, isAddress, getAddress, keccak256 } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { reader } from '../../lib/nodes.mjs';
import { api, track, fmtAmt, short, el, alertTopic, hasAlert, checkAlerts, pushSupported } from './api.js';
import ABI from './vault-abi.json';
import { newKey, expandedKey, pqSign, ZERO, hexToBytes, encryptKey, decryptKey } from '../../lib/client.mjs';
import { Kind, DAY, checkedActionHash, vaultActionHash, withdrawFee, readAccount } from '../../lib/vault.mjs';
import { mountMark } from './mark.js';
import { walletsSoon, pick, provider, usual, noWallet } from './wallet.js';
mountMark(document.querySelector('.brand .logo'), { reduce: matchMedia('(prefers-reduced-motion: reduce)').matches });

const $ = (s, r = document) => r.querySelector(s);
const S = { addr: null, wallet: null, key: null, E: null, acct: null, held: [], seen: new Set(), hooked: new Set() };
// the same app runs both networks. Real and test vaults never share a key, a history or an alert
const MAIN = document.documentElement.dataset.net === 'main', NS = MAIN ? 'pql.main.' : 'pql.', BELL = (a) => (MAIN ? 'm:' : 'a:') + a.toLowerCase(), HUBNET = MAIN ? '/v1/main' : '/v1';
const KEYSTORE = (a) => NS + 'key.' + a.toLowerCase(), NEXTKEY = (a) => NS + 'nextkey.' + a.toLowerCase();
const saved = (k) => JSON.parse(localStorage.getItem(k) || 'null');
const fileHash = (file) => keccak256(expandedKey(hexToBytes(file.pub)));

// ---------------- boot ----------------
const cfg = await api(HUBNET + '/config').catch(() => null);
if (!cfg?.vault || (cfg.chainId === 4663) !== MAIN) {
  $('#setup').replaceChildren(el('h1', { text: cfg ? (MAIN ? 'The mainnet vault is not there yet' : 'The test vault is not open yet') : 'The app could not load' }), el('p', { class: 'lede', text: cfg ? MAIN ? 'It shows up here once the contract is on Robinhood Chain. The testnet vault already works.' : 'It opens here once the contracts are on Robinhood Chain testnet. The two-key demo on the front page already works.' : 'Your key and tokens are not affected. Try again in a minute.' }), el('p', {}, el('a', { class: 'btn btn-primary', href: './' }, 'Back to the front page')));
  throw new Error('no vault');
}
const LOCAL = cfg.network === 'vault-local';
const CHAIN = { id: cfg.chainId, name: MAIN ? 'Robinhood Chain' : LOCAL ? 'Robinhood Chain testnet (local fork)' : 'Robinhood Chain testnet', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [cfg.rpc] } }, blockExplorers: { default: { name: 'Explorer', url: cfg.explorer } } };
const pub = createPublicClient({ chain: CHAIN, transport: reader(cfg.rpc), pollingInterval: 500 });
const V = { address: cfg.vault, abi: ABI.vault };
const TOK = new Map(cfg.tokens.map((t) => [t.token.toLowerCase(), t]));
const tokOf = (a) => TOK.get(a.toLowerCase());
if (LOCAL && $('#btn-local')) $('#btn-local').hidden = false;

// ---------------- ui helpers ----------------
function toast(msg, err) {
  document.querySelector('.toast')?.remove();
  const t = el('div', { class: 'toast' + (err ? ' err' : ''), role: err ? 'alert' : 'status', text: msg });
  document.body.append(t);
  setTimeout(() => t.remove(), Math.max(4800, msg.length * 90)); // long enough to read
}
const errName = (e) => e?.walk?.((x) => x?.data?.errorName)?.data?.errorName;
const lineOf = (btn) => btn.closest('.pane')?.querySelector('.sigline') ?? (btn.closest('#s-open') ? $('#open-line') : null);
async function busy(btn, fn) {
  const line = lineOf(btn), lbl = btn.querySelector('.lbl'), said = lbl?.textContent;
  if (line) { line.className = 'sigline'; line.textContent = ''; line.removeAttribute('role'); }
  btn.closest('.pane')?.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
  btn.dataset.state = 'loading'; btn.disabled = true;
  try { const r = await fn(); btn.dataset.state = 'ok'; return r; }
  catch (e) {
    btn.dataset.state = 'err';
    const name = errName(e), msg = niceErr(e) + (name || e?.code === 4001 ? ' Nothing moved.' : '');
    if (line) { line.className = 'sigline err'; line.setAttribute('role', 'alert'); line.textContent = msg; } else toast(msg, true);
    throw e;
  } finally { clearInterval(btn.tick); btn.disabled = false; if (lbl) lbl.textContent = said; setTimeout(() => delete btn.dataset.state, 1200); sync(); }
}
// the pressed button says what is being waited for, and for how long so far
function say(btn, text) { const l = btn.querySelector('.lbl'), t0 = Date.now(); clearInterval(btn.tick); l.textContent = text; btn.tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); if (s > 1) l.textContent = `${text} · ${s} s`; }, 1000); }
function niceErr(e) {
  const map = { BadPQSignature: 'The second key’s signature did not verify.', KeyMismatch: 'That is not the second key this vault uses.', NotOpen: 'That address has not opened a vault yet.', AlreadyOpen: 'This wallet already has a vault.', NoNewKey: 'That new key was not approved, or the approval was dropped by another action. Start the replacement again.', OtherKey: 'The key on that vault just changed. Check with its owner, then try again.', RecoveryPending: 'That vault’s second key is being replaced, so nothing can be added to it right now.', Insufficient: 'Not enough in your vault for that amount.', OverCap: 'Deposits of this token are closed or full right now.', TooEarly: 'The waiting time is not over yet.', NoRecovery: 'Key replacement by wallet alone is switched off for this vault.', SendFailed: 'That address cannot receive this token. Try another one.', ZeroAmount: 'Enter an amount above zero.' };
  const n = errName(e); if (n && map[n]) return map[n];
  if (e?.code === 4001 || /rejected|denied/i.test(e?.shortMessage || e?.message || '')) return 'You rejected the request in your wallet.';
  if (e?.code === -32002 || /already pending/i.test(e?.message || '')) return 'Your wallet already has a request waiting. Open the wallet and answer it there.';
  if (/insufficient funds|exceeds the balance/i.test(e?.message || '')) return MAIN ? 'Your wallet does not have enough ETH on Robinhood Chain for this.' : 'Your wallet has no test ETH for gas. Get some from the free faucet linked in step 1.';
  return (e?.shortMessage || e?.message || 'Something failed').slice(0, 180);
}
// pearl strand = wallet, copper = second key; it tightens as setup completes
let braid = null;
const braidReady = import('./braid.js').then(({ mountBraid }) => { braid = mountBraid($('#setup-braid'), { reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, still: true }); braid.firstFrame.then(() => $('.setup-art').classList.add('gl-on')); return braid; }).catch(() => null);
const setStep = (id, s) => { $('#' + id).dataset.state = s; if (s === 'done') braidReady.then(() => braid?.signed(id === 's-wallet' ? 'w' : id === 's-key' ? 'q' : 'both')); };
const day = (t) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
const txLink = (h) => (LOCAL ? el('span', { class: 'mono', title: h, text: short(h) }) : el('a', { class: 'link mono', href: `${cfg.explorer}/tx/${h}`, target: '_blank', rel: 'noopener', text: short(h) }));

// ---------------- wallet ----------------
async function useInjected(w) {
  const eth = pick(w), wc = createWalletClient({ transport: custom(eth) });
  const [a] = await wc.requestAddresses();
  S.wallet = { kind: 'injected' };
  if (!S.hooked.has(eth)) { S.hooked.add(eth); eth.on?.('accountsChanged', ([n]) => { if (provider() !== eth || S.wallet?.kind !== 'injected') return; if (n) setAddr(n).catch(() => {}); else location.reload(); }); }
  await setAddr(a);
}
async function useLocal() { // local fork only
  let pk = localStorage.getItem('pql.localdev');
  if (!pk) { pk = generatePrivateKey(); localStorage.setItem('pql.localdev', pk); }
  const account = privateKeyToAccount(pk);
  await pub.request({ method: 'anvil_setBalance', params: [account.address, '0x56bc75e2d63100000'] });
  S.wallet = { kind: 'local', account };
  await setAddr(account.address);
}
async function write(functionName, args, over = {}) {
  const call = { ...V, functionName, args, ...over }, mine = S.wallet.kind === 'local';
  const wc = createWalletClient({ account: mine ? S.wallet.account : S.addr, chain: CHAIN, transport: mine ? http(cfg.rpc) : custom(provider()) });
  if (!mine && (await wc.getChainId()) !== CHAIN.id) { try { await wc.switchChain({ id: CHAIN.id }); } catch (e) { if (e?.code === 4001) throw e; await wc.addChain({ chain: CHAIN }); await wc.switchChain({ id: CHAIN.id }); } }
  await pub.simulateContract({ account: S.addr, ...call });
  const hash = await wc.writeContract(call);
  let swapped = null; // a wallet may speed a transaction up (same action) or replace it (a different one)
  const r = await pub.waitForTransactionReceipt({ hash, onReplaced: (x) => { swapped = x.reason; } });
  if (swapped && swapped !== 'repriced') throw new Error('The transaction was cancelled or replaced in your wallet.');
  if (r.status !== 'success') throw new Error('The transaction was refused by the network.');
  return r;
}
async function setAddr(a) {
  a = getAddress(a);
  if (S.addr !== a) { S.key = S.E = S.acct = null; S.held = []; S.seen.clear(); S.items = null; S.first = false; S.prevAt = null; S.readAt = 0; $('#since-line').hidden = $('#stale').hidden = true; $('#sheet').hidden = $('#panel').hidden = true; $('#setup').hidden = false; } // never carry one wallet's key or balances over to another
  S.addr = a; $('#wallets').replaceChildren();
  localStorage.setItem('pql.addr', a);
  $('#who').replaceChildren(el('span', { class: 'net', text: MAIN ? 'mainnet' : LOCAL ? 'local fork' : 'testnet' }), el('span', { class: 'addr', title: a, text: short(a) }));
  setStep('s-wallet', 'done'); setStep('s-open', 'todo'); $('#rescue').hidden = false; $('#limits').hidden = a !== cfg.guardian; if (a === cfg.guardian) limitNow();
  $('#s-wallet p').replaceChildren('Connected: ', el('span', { class: 'mono', title: a, text: short(a) }));
  $('#btn-connect .lbl').textContent = 'Connect another';
  $('#out-to').value = a;
  const stored = localStorage.getItem(KEYSTORE(a));
  setStep('s-key', stored ? 'done' : 'now');
  for (const id of ['#pw', '#pw2', '#pw-show', '#btn-key', '#key-file']) $(id).disabled = false;
  if (stored) $('#s-key p').textContent = 'Found your encrypted key in this browser. Its password opens it when you sign.';
  await refresh(); walletBal();
}

// ---------------- the second key ----------------
const hashes = new Map(), hashOf = (f) => { if (!hashes.has(f.pub)) hashes.set(f.pub, fileHash(f)); return hashes.get(f.pub); }; // hashing a key is slow, and the page asks every few seconds
// a key file is never thrown away: before another one takes its place it is kept under its own hash, and comes back if the vault turns out to use it
const OLD = (hash) => NS + 'old.' + hash.slice(2, 18);
function keepOld(k) { const f = saved(k); if (f) localStorage.setItem(OLD(fileHash(f)), JSON.stringify(f)); }
function kept(hash) { const f = saved(OLD(hash)); return f && f.owner === S.addr.toLowerCase() && fileHash(f) === hash ? f : null; }
function reconcile(a) {
  const now = saved(KEYSTORE(S.addr)), next = saved(NEXTKEY(S.addr)), want = a.recoveryAt ? a.recoveryHash : a.nextHash;
  if (!(now && hashOf(now) === a.pkHash)) { const f = kept(a.pkHash); if (f) { keepOld(KEYSTORE(S.addr)); localStorage.setItem(KEYSTORE(S.addr), JSON.stringify(f)); S.key = S.E = null; } }
  if (want && BigInt(want) && !(next && hashOf(next) === want)) { const f = kept(want); if (f) { keepOld(NEXTKEY(S.addr)); localStorage.setItem(NEXTKEY(S.addr), JSON.stringify(f)); } }
}
const onChain = async () => { try { return await readAccount(pub, cfg.vault, ABI.vault, S.addr); } catch { throw new Error('Robinhood Chain does not answer right now, so we cannot see whether this wallet has a vault. Try again in a minute.'); } };
async function makeKey(password) {
  const key = newKey(), file = await encryptKey(key, password, S.addr), back = await decryptKey(file, password); // the backup must open before it is trusted
  if (keccak256(back.publicKey) !== keccak256(key.publicKey)) throw new Error('The backup file did not check out. No key was saved; try again.');
  return { key, file, E: expandedKey(key.publicKey) };
}
$('#key-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const pw = $('#pw'), pw2 = $('#pw2'), help = $('#pw-help');
  if (!S.addr) return toast('Connect a wallet first.', true);
  const bad = (x, t) => { x.setAttribute('aria-invalid', 'true'); help.className = 'help err'; help.textContent = t; x.focus(); };
  if (pw.value.length < 10) return bad(pw, 'Use at least 10 characters.');
  if (pw2.value !== pw.value) return bad(pw2, 'The two passwords do not match.');
  help.className = 'help'; help.textContent = 'At least 10 characters. We cannot recover it.';
  busy($('#btn-key'), async () => {
    if ((await onChain()).open) { await refresh(); throw new Error('This wallet already has a vault, with a key of its own. Import that key’s file instead.'); }
    const m = await makeKey(pw.value); keepOld(KEYSTORE(S.addr));
    localStorage.setItem(KEYSTORE(S.addr), JSON.stringify(m.file)); download(m.file);
    S.key = m.key; S.E = m.E; pw.value = pw2.value = '';
    $('#s-key p').textContent = 'Key made and tested. Its file should be in your downloads: the next step asks you to show it.';
    setStep('s-key', 'done'); gateOpen();
  }).catch(() => {});
});
$('#pw-show').addEventListener('change', (e) => { for (const id of ['#pw', '#pw2']) $(id).type = e.target.checked ? 'text' : 'password'; });
for (const id of ['#pw', '#pw2', '#k-pw', '#k-pw2', '#rs-owner', '#rs-file', '#rs-pw']) $(id).addEventListener('input', (e) => e.target.removeAttribute('aria-invalid'));
async function importKey(e) {
  const f = e.target.files[0]; if (!f || !S.addr) return;
  try {
    const j = JSON.parse(await f.text());
    if (j.alg !== 'ML-DSA-87' || !j.ct) throw new Error('This is not a key file from this app.');
    if (j.owner !== S.addr.toLowerCase()) throw new Error('This key file belongs to another wallet (' + short(j.owner) + ').');
    const a = await onChain(), h = fileHash(j);
    if (a.open && h !== a.pkHash) { // the file of a key that is still waiting to take over is welcome too
      if (h !== (a.recoveryAt ? a.recoveryHash : a.nextHash)) throw new Error('This is not the key your vault uses.');
      keepOld(NEXTKEY(S.addr)); localStorage.setItem(NEXTKEY(S.addr), JSON.stringify(j)); localStorage.setItem(SHOWN(j), '1');
      toast('This is the new key. It is in this browser now and can take over when its time comes.'); await refresh(); return;
    }
    keepOld(KEYSTORE(S.addr));
    localStorage.setItem(KEYSTORE(S.addr), JSON.stringify(j)); localStorage.setItem(SHOWN(j), '1'); S.key = S.E = null;
    if (S.acct?.open) { toast('Key imported. Its password opens it when you sign.'); await refresh(); return; }
    setStep('s-key', 'done'); $('#s-key p').textContent = 'Key file imported. Its password opens it when you sign.'; gateOpen();
  } catch (err) { toast(err.message, true); } finally { e.target.value = ''; }
}
for (const id of ['#key-file', '#k-import']) $(id).addEventListener('change', importKey);
function download(file) {
  const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' })), download: `twinelock-${MAIN ? 'mainnet-' : ''}key-${S.addr.slice(2, 8).toLowerCase()}-${file.pub.slice(2, 8)}.json` });
  document.body.append(a); a.click(); a.remove();
}
// A download can fail without telling the page, so nothing depends on a key until its saved copy was shown to us once.
const SHOWN = (file) => 'pql.shown.' + fileHash(file).slice(2, 18);
async function ensureSaved(file) {
  if (localStorage.getItem(SHOWN(file))) return;
  navigator.storage?.persist?.().catch(() => {});
  const dlg = $('#backup'), err = $('#bk-err'), pick = $('#bk-file'), text = $('#bk-text'), shown = $('#bk-out'), box = $('#bk-out-l');
  err.textContent = ''; pick.value = text.value = shown.value = ''; box.hidden = true; dlg.returnValue = '';
  const look = (raw) => {
    let j = null; try { j = JSON.parse(raw); } catch {}
    if (!j || ['pub', 'ct', 'salt', 'iv', 'owner'].some((k) => j[k] !== file[k])) { err.textContent = `That is not the backup of this key. Look for the newest twinelock-${MAIN ? 'mainnet-' : ''}key file.`; return; }
    localStorage.setItem(SHOWN(file), '1'); dlg.close('ok');
  };
  pick.onchange = async () => pick.files[0] && look(await pick.files[0].text()); text.oninput = () => text.value.trim() && look(text.value);
  $('#bk-again').onclick = () => download(file);
  // some wallet browsers allow neither downloads nor copying: then the text itself is shown. It is encrypted with the password
  $('#bk-copy').onclick = async () => { const raw = JSON.stringify(file); try { await navigator.clipboard.writeText(raw); err.textContent = 'Copied. Save it in your password manager, then paste it from there.'; } catch { shown.value = raw; box.hidden = false; shown.focus(); shown.select(); err.textContent = 'This browser did not allow copying. Hold the text above, copy all of it, and save it somewhere safe. Then paste it from there.'; } };
  dlg.showModal();
  if ((await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue), { once: true }))) !== 'ok') throw new Error('Save the key file first. Nothing was changed.');
}
async function unlockKey() {
  if (S.key) return;
  const file = saved(KEYSTORE(S.addr));
  if (!file) throw new Error('Your second key is not in this browser. Import its file under Keys.');
  if (S.acct?.open && fileHash(file) !== S.acct.pkHash) throw new Error('The key in this browser is not the one your vault uses. Import the right file under Keys.');
  const dlg = $('#unlock'), pw = $('#unlock-pw'), err = $('#unlock-err');
  err.textContent = ''; pw.value = ''; dlg.returnValue = ''; dlg.showModal(); pw.focus();
  for (;;) {
    const v = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue), { once: true }));
    if (v !== 'ok') throw new Error('Your second key stays locked.');
    try { const key = await decryptKey(file, pw.value); pw.value = ''; S.key = key; S.E = expandedKey(key.publicKey); return; }
    catch { err.textContent = 'Wrong password. Try again.'; dlg.returnValue = ''; dlg.showModal(); pw.select(); }
  }
}

// ---------------- open ----------------
function gateOpen() {
  const ready = S.addr && localStorage.getItem(KEYSTORE(S.addr)) && !S.acct?.open;
  $('#btn-open').disabled = !ready; if (ready) setStep('s-open', 'now');
}
$('#btn-open').addEventListener('click', (e) => { const b = e.currentTarget; busy(b, async () => {
  await ensureSaved(saved(KEYSTORE(S.addr)));
  await unlockKey();
  const delay = +$('#rec-choice input:checked').value * DAY, extra = keccak256(S.E);
  const h = await checkedActionHash(pub, cfg.vault, ABI.vault, { owner: S.addr, nonce: 0, kind: Kind.Open, amount: BigInt(delay), extra });
  say(b, 'Confirm in your wallet');
  await write('open', [S.E, pqSign(S.key.secretKey, h), BigInt(delay)]);
  track('vault_open'); await refresh();
}).catch(() => {}); });

// ---------------- sheet ----------------
async function refresh() {
  if (!S.addr) return;
  const who = S.addr;
  let acct, tokens, amounts, act;
  try { [acct, [tokens, amounts], act] = await Promise.all([readAccount(pub, cfg.vault, ABI.vault, who), pub.readContract({ ...V, functionName: 'holdings', args: [who] }), api(HUBNET + '/activity/' + who).catch(() => null)]); }
  catch { if (S.acct?.open) { $('#stale').textContent = `Robinhood Chain does not answer right now. These balances were read ${agoText(S.readAt)} ago; we keep trying.`; $('#stale').hidden = false; } else toast('Robinhood Chain does not answer right now. Trying again.', true); return; }
  if (who !== S.addr) return; // the wallet changed while this was loading
  const prev = new Map(S.held.map((h) => [h.token, h.raw]));
  S.acct = acct; S.readAt = Date.now(); $('#stale').hidden = true;
  if (!acct.open) { gateOpen(); return; }
  reconcile(acct);
  { const n = saved(NEXTKEY(who)); if (n && fileHash(n) === acct.pkHash) adoptNext(); } // a replacement that finished while this page was closed
  for (const t of tokens) if (!tokOf(t)) { const read = (functionName) => pub.readContract({ address: t, abi: ABI.erc20, functionName }); const [symbol, decimals] = await Promise.all([read('symbol').catch(() => short(t)), read('decimals').catch(() => 18)]); TOK.set(t.toLowerCase(), { token: t, symbol, decimals: Number(decimals) }); }
  S.held = tokens.map((t, i) => ({ ...tokOf(t), token: t, raw: amounts[i] })).filter((h) => h.raw > 0n);
  setStep('s-open', 'done'); $('#setup').hidden = true; $('#sheet').hidden = $('#panel').hidden = false;
  if (!S.first) { S.first = true; if (!S.held.length) openPanel(0); sinceLastVisit(); }
  $('#bal-rows').replaceChildren(...(S.held.length ? S.held.map((h) => el('tr', { class: prev.size && prev.get(h.token) !== h.raw ? 'flash' : '' },
    el('td', {}, el('div', { class: 'tok' }, el('span', { class: 'ph', 'aria-hidden': 'true', text: h.symbol.slice(0, 2).toUpperCase() }), h.symbol)), el('td', { class: 'num', title: formatUnits(h.raw, h.decimals), text: fmtAmt(h.raw.toString(), h.decimals) })))
    : [el('tr', { class: 'empty' }, el('td', { colspan: 2, text: MAIN ? 'Empty.' : 'Empty. Deposit test tokens to see what a second key changes.' }))]));
  alarm(); guard(); keysPane(); fillHeld(); if (act) renderFeed(act.items);
}
setInterval(() => document.visibilityState === 'visible' && refresh(), 6000);

// someone (you, or a thief with your wallet) asked to replace the second key: the one thing that must never be missed
function alarm() {
  const a = S.acct, box = $('#alarm'); box.hidden = !a.recoveryAt; if (box.hidden) return;
  const mine = saved(NEXTKEY(S.addr)), isMine = !!mine && hashOf(mine) === a.recoveryHash;
  const ready = Date.now() / 1000 >= a.recoveryAt, k = a.recoveryHash + ready + isMine; if (box.dataset.k === k) return; box.dataset.k = k;
  const show = el('input', { type: 'file', accept: '.json,application/json' }); show.addEventListener('change', importKey);
  const stop = el('button', { class: 'btn btn-primary', type: 'button' }, el('span', { class: 'lbl', text: 'Cancel it with my second key' }));
  stop.addEventListener('click', () => busy(stop, async () => {
    await unlockKey();
    const now = await readAccount(pub, cfg.vault, ABI.vault, S.addr);
    await write('cancelRecovery', [S.addr, S.E, pqSign(S.key.secretKey, vaultActionHash(cfg.chainId, cfg.vault, { owner: S.addr, nonce: now.recoveryCount, kind: Kind.CancelRecovery, extra: now.recoveryHash }))]);
    localStorage.removeItem(NEXTKEY(S.addr)); toast('Cancelled. Your current second key stays in charge.'); await refresh();
  }).catch(() => {}));
  const done = el('button', { class: 'btn btn-primary', type: 'button' }, el('span', { class: 'lbl', text: 'Switch to the new key' }));
  done.addEventListener('click', () => busy(done, async () => { await write('finishRecovery', [S.addr]); adoptNext(); await refresh(); }).catch(() => {}));
  box.replaceChildren(el('p', {}, el('b', { text: isMine ? 'You are replacing a lost key. ' : 'Your second key is being replaced. ' }),
    isMine ? (ready ? 'The wait is over.' : `The new key takes over on ${day(a.recoveryAt)}. Until then nothing can be deposited.`) : `Your wallet asked for a different second key, which takes over on ${day(a.recoveryAt)}. If this was not you, your wallet is compromised: cancel this, then withdraw to a new wallet. If it was you, on another device, show the new key’s file here${ready ? ' to finish' : ''}.`),
    el('div', { class: 'row' }, isMine && ready ? done : null, stop, isMine ? null : el('label', { class: 'btn btn-ghost file' }, 'It was me: new key file', show)));
}
function adoptNext() { const n = saved(NEXTKEY(S.addr)); if (n) { localStorage.setItem(KEYSTORE(S.addr), JSON.stringify(n)); localStorage.removeItem(NEXTKEY(S.addr)); } S.key = S.E = null; }

// what protects this vault right now, and the one thing left to do about it
function guard() {
  const on = hasAlert(BELL(S.addr)), box = $('#guard'), k = [S.addr, on, S.acct.recoveryDelay, S.acct.pkHash].join(); if (box.dataset.k === k) return; box.dataset.k = k;
  const bell = el('button', { class: on ? 'linkbtn' : 'btn btn-ghost', type: 'button' }, el('span', { class: 'lbl', text: on ? 'Turn off' : 'Turn on alerts' }));
  bell.addEventListener('click', () => busy(bell, async () => { await alertTopic(BELL(S.addr), !on); if (!on) track('alert_subscribe'); delete box.dataset.k; guard(); }).catch(() => {}));
  box.replaceChildren(
    el('p', {}, el('b', { text: 'Leaves only with both keys. ' }), 'Not by us: the contract has no way to. ' + (S.acct.recoveryDelay ? `Your wallet alone can only ask for a new second key, which takes ${Math.round(S.acct.recoveryDelay / DAY)} days and can be cancelled with the current one.` : 'And not with your wallet alone.')),
    el('div', { class: 'guard-row' }, el('p', {}, el('b', { text: on ? 'Alerts are on. ' : 'Alerts are off. ' }), on ? 'This browser tells you when anything changes here.' : 'Hear about it at once if tokens move or someone tries to replace your second key. No email, no account.'), pushSupported() ? bell : el('small', { text: 'This browser has no notifications.' })));
}
const agoText = (t) => { const m = Math.max(1, Math.round((Date.now() - t) / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };
function sinceLastVisit() {
  const k = NS + 'vseen.' + S.addr.toLowerCase(), prev = saved(k), line = $('#since-line');
  if (prev) {
    S.prevAt = prev.at;
    const all = new Set([...Object.keys(prev.bal), ...S.held.map((h) => h.token)]), parts = [];
    for (const t of all) { const d = (S.held.find((h) => h.token === t)?.raw ?? 0n) - BigInt(prev.bal[t] ?? 0), m = tokOf(t); if (d && m) parts.push(`${d > 0n ? '+' : '−'}${fmtAmt((d < 0n ? -d : d).toString(), m.decimals)} ${m.symbol}`); }
    line.textContent = `Since you were here ${agoText(prev.at)} ago: ${parts.join(', ') || 'nothing moved'}.`; line.hidden = false;
  }
  if (!S.leaving) { S.leaving = true; addEventListener('pagehide', () => S.acct?.open && localStorage.setItem(NS + 'vseen.' + S.addr.toLowerCase(), JSON.stringify({ at: Date.now(), bal: Object.fromEntries(S.held.map((h) => [h.token, h.raw.toString()])) }))); }
}
const LABEL = { open: 'Vault opened', deposit: 'Deposited', withdraw: 'Withdrawn', key: 'Second key replaced', delay: 'Lost-key rule changed', recovery: 'Key replacement asked for', cancel: 'Key replacement cancelled' };
const PQ = new Set(['open', 'transfer', 'withdraw', 'delay', 'cancel']);
function renderFeed(items) {
  S.items = items;
  const feed = $('#feed'), CAP = 6, me = S.addr.toLowerCase(), all = $('#feed-all'); feed.textContent = '';
  if (!items.length) { feed.append(el('li', { class: 'empty', text: 'Nothing yet.' })); return; }
  all.hidden = items.length <= CAP; all.textContent = S.feedOpen ? 'Show less' : `Show all ${items.length}`; all.onclick = () => { S.feedOpen = !S.feedOpen; renderFeed(S.items); };
  for (const it of S.feedOpen ? items : items.slice(0, CAP)) {
    const key = it.tx + it.logi, at = new Date(it.at), t = it.token && tokOf(it.token);
    let what = it.kind === 'transfer' ? (it.owner === me ? `Sent to ${short(it.other)}` : `Received from ${short(it.owner)}`) : LABEL[it.kind] ?? it.kind;
    if (it.amount && t) what += ` · ${fmtAmt(it.amount, t.decimals)}\u00a0${t.symbol}`;
    if (it.kind === 'withdraw' && it.other !== me) what += ` to ${short(it.other)}`;
    const when = (at.toDateString() === new Date().toDateString() ? 'Today ' : at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ') + at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    feed.append(el('li', { class: S.seen.size && !S.seen.has(key) ? 'new' : '' }, el('span', {}, what, PQ.has(it.kind) && !(it.kind === 'transfer' && it.owner !== me) ? el('span', { class: 'pq', text: it.kind === 'cancel' ? 'second key' : 'both keys' }) : null),
      el('time', { datetime: at.toISOString(), title: at.toLocaleString() }, LOCAL ? when : el('a', { class: 'link', href: `${cfg.explorer}/tx/${it.tx}`, target: '_blank', rel: 'noopener', text: when }))));
  }
  for (const it of items) S.seen.add(it.tx + it.logi);
}

// ---------------- tabs, receipts, forms ----------------
const tabs = [...document.querySelectorAll('[role=tab]')];
tabs.forEach((t, i) => {
  t.addEventListener('click', () => sel(i));
  t.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const n = (i + d + tabs.length) % tabs.length; tabs[n].focus(); sel(n); } });
});
document.querySelectorAll('.quick button').forEach((b) => b.addEventListener('click', () => { const i = +b.dataset.tab, shut = b.getAttribute('aria-expanded') === 'true'; sel(i); openPanel(shut ? -1 : i); }));
function openPanel(i) { $('#panel').classList.toggle('open', i >= 0); document.querySelectorAll('.quick button').forEach((b, k) => b.setAttribute('aria-expanded', String(k === i))); }
function sel(i) { document.querySelectorAll('.pane.done').forEach(clearReceipt); tabs.forEach((t, k) => { t.setAttribute('aria-selected', k === i); t.tabIndex = k === i ? 0 : -1; $('#' + t.getAttribute('aria-controls')).hidden = k !== i; }); }
function receipt(form, title, rows, again) {
  form.querySelector('.receipt')?.remove();
  const back = el('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { clearReceipt(form); form.querySelector('input')?.focus(); } }, again);
  form.append(el('div', { class: 'receipt', role: 'status' }, el('p', { class: 'sigline ok', text: title }), el('dl', {}, ...rows.map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', {}, v)))), back)); form.classList.add('done');
}
function clearReceipt(form) { form.querySelector('.receipt')?.remove(); form.classList.remove('done'); const l = form.querySelector('.sigline'); if (l) { l.className = 'sigline'; l.textContent = ''; } }
// parseUnits rounds what does not fit, and nobody should sign a rounded amount: -1n means "too many decimals"
const parsed = (v, d) => { v = v.trim(); if (!/^(\d+\.?\d*|\.\d+)$/.test(v)) return 0n; return (v.split('.')[1] ?? '').replace(/0+$/, '').length > d ? -1n : parseUnits(v, d); };
const exact = (raw, t) => `${fmtAmt(raw.toString(), t.decimals, t.decimals)} ${t.symbol}`; // receipts say every digit
const amountIn = (id, d) => { const n = parsed($(id).value, d); need(id, n !== -1n, `This token has ${d} decimals. Shorten the amount.`); need(id, n > 0n, 'Enter an amount above zero.'); return n; };
function setBtn(btn, off, text) { if (btn.dataset.state === 'loading') return; btn.disabled = !!off; btn.querySelector('.lbl').textContent = off || text; }
const maxBtn = (input, raw, dec) => (raw <= 0n ? '' : el('button', { class: 'linkbtn max', type: 'button', text: 'Use max', onclick: () => { $(input).value = formatUnits(raw, dec); sync(); $(input).focus(); } }));
$('#in-token').replaceChildren(...cfg.tokens.map((t) => el('option', { value: t.token, text: `${t.symbol} · ${t.name}` })));
$('#in-token').value = MAIN ? ZERO : cfg.testUsd;
function fillHeld() {
  document.querySelectorAll('.held').forEach((s) => { const cur = s.value; s.replaceChildren(...(S.held.length ? S.held.map((h) => el('option', { value: h.token, text: `${h.symbol} · ${fmtAmt(h.raw.toString(), h.decimals)}` })) : [el('option', { value: '', text: 'Nothing in your vault yet' })])); if (S.held.some((h) => h.token === cur)) s.value = cur; });
  sync();
}
const heldOf = (id) => S.held.find((h) => h.token === $(id).value);
function sync() {
  if (!S.acct?.open) return;
  const t = tokOf($('#in-token').value), n = parsed($('#in-amt').value, t.decimals), w = S.wbal?.token === t.token ? S.wbal : null;
  setBtn($('#p-in button[type=submit]'), S.acct.recoveryAt ? 'Closed while a key is being replaced' : MAIN && w && !w.cap ? 'Deposits are closed' : n < 0n ? `At most ${t.decimals} decimals` : n <= 0n ? 'Enter an amount' : w && n > w.raw ? 'More than your wallet holds' : w && n > w.room ? 'Over the deposit limit' : '', 'Deposit');
  for (const pre of ['tx', 'out']) {
    const h = heldOf(`#${pre}-token`), a = h ? parsed($(`#${pre}-amt`).value, h.decimals) : 0n;
    setBtn($(`#${pre}-amt`).closest('form').querySelector('button[type=submit]'), !h ? 'Deposit a token first' : a < 0n ? `At most ${h.decimals} decimals` : a <= 0n ? 'Enter an amount' : a > h.raw ? 'More than your vault holds' : '', 'Sign with both keys');
    $(`#${pre}-bal`).replaceChildren(...(h ? [pre === 'out' && a > 0n && a <= h.raw ? `You receive ${fmtAmt((a - withdrawFee(a)).toString(), h.decimals, 6)} ${h.symbol}. ` : `In your vault: ${fmtAmt(h.raw.toString(), h.decimals)} ${h.symbol} `, maxBtn(`#${pre}-amt`, h.raw, h.decimals)] : []));
  }
}
for (const s of ['#in-amt', '#tx-amt', '#out-amt', '#tx-to', '#out-to']) $(s).addEventListener('input', (e) => { e.target.removeAttribute('aria-invalid'); sync(); });
for (const s of ['#tx-token', '#out-token']) $(s).addEventListener('change', sync);
async function walletBal() {
  if (!S.addr) return;
  const t = tokOf($('#in-token').value), who = S.addr;
  $('#in-faucet').hidden = MAIN || t.token !== cfg.testUsd;
  try {
    const [raw, cap, total] = await Promise.all([t.token === ZERO ? pub.getBalance({ address: who }) : pub.readContract({ address: t.token, abi: ABI.erc20, functionName: 'balanceOf', args: [who] }), ...['cap', 'total'].map((functionName) => pub.readContract({ ...V, functionName, args: [t.token] }))]);
    if (who !== S.addr || t.token !== $('#in-token').value) return;
    S.wbal = { token: t.token, raw, cap, room: cap > total ? cap - total : 0n };
    if (MAIN) $('#in-room').textContent = cap ? `Limit for everyone together: ${fmtAmt(cap.toString(), t.decimals)} ${t.symbol}. Room left: ${fmtAmt(S.wbal.room.toString(), t.decimals)}.` : `Deposits of ${t.symbol} are closed right now. What is inside can still be taken out.`;
    const spare = t.token === ZERO ? raw - 10n ** 15n : raw; // a little ETH stays back for gas
    $('#in-bal').replaceChildren(`In your wallet: ${fmtAmt(raw.toString(), t.decimals)} ${t.symbol} `, maxBtn('#in-amt', spare < S.wbal.room ? spare : S.wbal.room, t.decimals));
  } catch { S.wbal = null; $('#in-bal').textContent = 'Wallet balance could not be read right now.'; }
  sync();
}
$('#in-token').addEventListener('change', walletBal);
if (MAIN) $('#in-risk').addEventListener('change', (e) => { e.target.removeAttribute('aria-invalid'); $('#p-in .sigline').textContent = ''; });
setInterval(() => document.visibilityState === 'visible' && walletBal(), 9000);
$('#in-faucet').addEventListener('click', (e) => { const b = e.currentTarget; busy(b, async () => { say(b, 'Confirm in your wallet'); await write('drip', [], { address: cfg.testUsd, abi: ABI.usd }); await walletBal(); toast('1,000 tUSD are in your wallet. They are worth nothing, on purpose.'); }).catch(() => {}); });
// an address in mixed case carries a checksum: one wrong character is caught here instead of losing the tokens
function addrIn(id) { const v = $(id).value.trim(); need(id, isAddress(v, { strict: false }), 'That is not an address.'); need(id, isAddress(v), 'One of the characters in that address is wrong. Copy it again.'); return getAddress(v); }
const need = (id, ok, msg) => { if (ok) return; $(id).setAttribute('aria-invalid', 'true'); $(id).focus(); throw new Error(msg); };

$('#p-in').addEventListener('submit', (e) => {
  e.preventDefault(); const f = e.currentTarget, b = $('button[type=submit]', f);
  busy(b, async () => {
    const t = tokOf($('#in-token').value), amount = amountIn('#in-amt', t.decimals);
    if (MAIN) need('#in-risk', $('#in-risk').checked, 'Tick the box first: this is real money in an unaudited contract.');
    // the deposit names your key. If the vault answers to a key this browser does not know, a thief may have opened it: stop
    const file = saved(KEYSTORE(S.addr));
    if (!file || fileHash(file) !== S.acct.pkHash) throw new Error('This browser does not hold the key your vault uses. Import its file under Keys before you deposit.');
    if (t.token !== ZERO && (await pub.readContract({ address: t.token, abi: ABI.erc20, functionName: 'allowance', args: [S.addr, cfg.vault] })) < amount) { say(b, 'Step 1 of 2: allow this amount'); await write('approve', [cfg.vault, amount], { address: t.token, abi: ABI.erc20 }); say(b, 'Step 2 of 2: deposit'); } else say(b, 'Confirm in your wallet');
    const r = await write('deposit', [t.token, amount, S.addr, S.acct.pkHash], { value: t.token === ZERO ? amount : 0n });
    track('deposit'); $('#in-amt').value = ''; if (MAIN) $('#in-risk').checked = false; await refresh(); walletBal();
    receipt(f, `Deposited ${exact(amount, t)}`, [['Fee', 'none'], ['Signed by', 'your wallet'], ['To take it out', 'both keys'], ['Transaction', txLink(r.transactionHash)]], 'Deposit more');
  }).catch(() => {});
});
async function twoKeys(b, line, action, functionName, args) {
  await unlockKey();
  const { nonce } = await readAccount(pub, cfg.vault, ABI.vault, S.addr);
  const h = await checkedActionHash(pub, cfg.vault, ABI.vault, { owner: S.addr, nonce, ...action }), t0 = performance.now(), sig = pqSign(S.key.secretKey, h);
  line.textContent = `Second key signed in ${Math.round(performance.now() - t0)} ms. Now your wallet.`; say(b, 'Confirm in your wallet');
  const r = await write(functionName, args(sig)); track('two_key_move'); return r;
}
$('#p-send').addEventListener('submit', (e) => {
  e.preventDefault(); const f = e.currentTarget, b = $('button[type=submit]', f);
  busy(b, async () => {
    const h = heldOf('#tx-token'), amount = amountIn('#tx-amt', h.decimals), to = addrIn('#tx-to');
    need('#tx-to', to !== S.addr, 'That is your own vault.');
    const them = await readAccount(pub, cfg.vault, ABI.vault, to); need('#tx-to', them.open, 'That address has not opened a vault yet. Use Withdraw to send to a normal wallet.');
    const r = await twoKeys(b, $('.sigline', f), { kind: Kind.Transfer, token: h.token, to, amount, extra: them.pkHash }, 'transfer', (sig) => [h.token, to, amount, them.pkHash, S.E, sig]);
    $('#tx-amt').value = ''; await refresh();
    receipt(f, `Sent ${exact(amount, h)}`, [['To', el('span', { class: 'mono', title: to, text: short(to) })], ['Fee', 'none'], ['Signed by', 'both keys'], ['Transaction', txLink(r.transactionHash)]], 'Send more');
  }).catch(() => {});
});
$('#p-out').addEventListener('submit', (e) => {
  e.preventDefault(); const f = e.currentTarget, b = $('button[type=submit]', f);
  busy(b, async () => {
    const h = heldOf('#out-token'), amount = amountIn('#out-amt', h.decimals), to = addrIn('#out-to');
    const r = await twoKeys(b, $('.sigline', f), { kind: Kind.Withdraw, token: h.token, to, amount }, 'withdraw', (sig) => [h.token, to, amount, S.E, sig]);
    $('#out-amt').value = ''; await refresh(); walletBal();
    receipt(f, `Withdrew ${exact(amount, h)}`, [['Received', exact(amount - withdrawFee(amount), h)], ['Fee, 0.25%', exact(withdrawFee(amount), h)], ['To', el('span', { class: 'mono', title: to, text: short(to) })], ['Signed by', 'both keys'], ['Transaction', txLink(r.transactionHash)]], 'Withdraw more');
  }).catch(() => {});
});

// ---------------- keys pane ----------------
function keysPane() {
  const file = saved(KEYSTORE(S.addr)), here = !!file && fileCheck(file), a = S.acct;
  $('#k-state').replaceChildren('Second key ', el('span', { class: 'mono', text: short(a.pkHash, 8, 6) }), here ? (S.key ? ' is unlocked until you close this tab.' : ' is in this browser, locked.') : ' is not in this browser.');
  $('#k-backup').hidden = !here; $('#k-import-l').hidden = here;
  $('#k-rec').textContent = a.recoveryDelay ? `Your wallet alone can name a new one, which takes over after ${Math.round(a.recoveryDelay / DAY)} days. The current key can cancel that at any time.` : 'Nothing can replace it. If you lose the file or its password, the tokens stay locked for good.';
  setBtn($('#k-rec-btn'), '', a.recoveryDelay ? 'Switch this off' : 'Allow replacement after 30 days');
  $('#k-lost').hidden = !a.recoveryDelay || !!a.recoveryAt;
  const half = halfway(); $('#k-pw2-l').hidden = half; setBtn($('#k-rotate'), '', half ? 'Finish: let the new key take over' : 'Replace with both keys');
  $('#k-new-help').textContent = half ? 'Your new key is approved but has not taken over yet. Enter its password to finish. Until then the current key stays in charge.' : 'Makes a new second key and downloads its file. Needs your wallet, twice, and the current key.';
}
const fileCheck = (f) => hashOf(f) === S.acct.pkHash;
const kLine = $('#p-keys .sigline');
$('#k-backup').addEventListener('click', () => download(saved(KEYSTORE(S.addr))));
$('#k-rec-btn').addEventListener('click', (e) => { const b = e.currentTarget; busy(b, async () => {
  const delay = BigInt(S.acct.recoveryDelay ? 0 : 30 * DAY);
  await twoKeys(b, kLine, { kind: Kind.SetRecovery, amount: delay }, 'setRecoveryDelay', (sig) => [delay, S.E, sig]);
  await refresh(); kLine.className = 'sigline ok'; kLine.textContent = delay ? 'Saved. Turn alerts on, so an attempt never goes unseen.' : 'Saved. Only the current key can change this vault now.';
}).then(keysPane, () => keysPane()); });
const halfway = () => { const n = saved(NEXTKEY(S.addr)); return !!n && S.acct.nextHash === fileHash(n); };
$('#k-show').addEventListener('change', (e) => { for (const id of ['#k-pw', '#k-pw2']) $(id).type = e.target.checked ? 'text' : 'password'; });
const newPass = () => { const p = $('#k-pw').value; need('#k-pw', p.length >= 10, 'Choose a password of at least 10 characters for the new key.'); need('#k-pw2', $('#k-pw2').value === p, 'The two passwords do not match.'); return p; };
const clearPass = () => { $('#k-pw').value = $('#k-pw2').value = ''; };
$('#k-rotate').addEventListener('click', (e) => { const b = e.currentTarget; busy(b, async () => {
  let key, E;
  if (halfway()) { const n = saved(NEXTKEY(S.addr)); await ensureSaved(n); try { key = await decryptKey(n, $('#k-pw').value); } catch { need('#k-pw', false, 'Wrong password for the new key.'); } E = expandedKey(key.publicKey); }
  else {
    const pass = newPass(); await unlockKey();
    const m = await makeKey(pass); download(m.file); await ensureSaved(m.file); keepOld(NEXTKEY(S.addr)); localStorage.setItem(NEXTKEY(S.addr), JSON.stringify(m.file)); // on disk before the chain switches to it
    ({ key, E } = m);
    await twoKeys(b, kLine, { kind: Kind.Rotate, extra: keccak256(E) }, 'approveKey', (sig) => [keccak256(E), S.E, sig]);
  }
  const { nonce } = await readAccount(pub, cfg.vault, ABI.vault, S.addr), h = await checkedActionHash(pub, cfg.vault, ABI.vault, { owner: S.addr, nonce, kind: Kind.AcceptKey, extra: keccak256(E) });
  kLine.textContent = 'Approved. One more confirmation, and the new key takes over.'; say(b, 'Confirm once more');
  await write('acceptKey', [E, pqSign(key.secretKey, h)]);
  adoptNext(); S.key = key; S.E = E; clearPass(); await refresh(); kLine.className = 'sigline ok'; kLine.textContent = 'Replaced. From now on only the new file opens this vault.';
}).then(() => keysPane(), () => refresh().catch(() => {})); });
$('#k-lost').addEventListener('click', (e) => { const b = e.currentTarget; busy(b, async () => {
  const pass = newPass(), now = await onChain(); if (now.recoveryAt) { await refresh(); throw new Error('A replacement is already running for this vault.'); }
  const m = await makeKey(pass); download(m.file); await ensureSaved(m.file); keepOld(NEXTKEY(S.addr)); localStorage.setItem(NEXTKEY(S.addr), JSON.stringify(m.file));
  say(b, 'Confirm in your wallet');
  await write('startRecovery', [m.E, pqSign(m.key.secretKey, vaultActionHash(cfg.chainId, cfg.vault, { owner: S.addr, nonce: now.recoveryCount + 1n, kind: Kind.AcceptRecovery, extra: keccak256(m.E) }))]);
  clearPass(); await refresh(); kLine.className = 'sigline ok'; kLine.textContent = `Asked. The new key takes over on ${day(S.acct.recoveryAt)}. Keep its file safe.`;
}).catch(() => {}); });

// ---------------- rescue: cancel a replacement on another wallet's vault ----------------
$('#rescue-form').addEventListener('submit', (e) => {
  e.preventDefault(); const f = e.currentTarget, b = $('button[type=submit]', f), line = $('.sigline', f);
  busy(b, async () => {
    const owner = addrIn('#rs-owner'), picked = $('#rs-file').files[0]; need('#rs-file', picked, 'Choose the key file.');
    const a = await readAccount(pub, cfg.vault, ABI.vault, owner); need('#rs-owner', a.open, 'That address has no vault here.');
    if (!a.recoveryAt) throw new Error('No key replacement is running on that vault.');
    let file = null; try { file = JSON.parse(await picked.text()); } catch {}
    need('#rs-file', file?.ct && file.pub && fileHash(file) === a.pkHash, 'That is not the key this vault uses now.');
    let key; try { key = await decryptKey(file, $('#rs-pw').value); } catch { need('#rs-pw', false, 'Wrong password.'); }
    say(b, 'Confirm in your wallet');
    await write('cancelRecovery', [owner, expandedKey(key.publicKey), pqSign(key.secretKey, vaultActionHash(cfg.chainId, cfg.vault, { owner, nonce: a.recoveryCount, kind: Kind.CancelRecovery, extra: a.recoveryHash }))]);
    $('#rs-pw').value = ''; line.className = 'sigline ok'; line.textContent = 'Cancelled. The current key stays in charge. The thief can ask again, so keep alerts on and move the tokens out as soon as you can.';
    await refresh();
  }).catch(() => {});
});

// ---------------- guardian only: how much of a token the vault accepts, from everyone together ----------------
$('#lm-token').replaceChildren(...cfg.tokens.map((t) => el('option', { value: t.token, text: t.symbol })));
async function limitNow() {
  const t = tokOf($('#lm-token').value), said = $('#lm-now');
  try { const [cap, total] = await Promise.all(['cap', 'total'].map((functionName) => pub.readContract({ ...V, functionName, args: [t.token] }))); if (t.token === $('#lm-token').value) said.textContent = `Now: ${cap ? `up to ${fmtAmt(cap.toString(), t.decimals, 6)} ${t.symbol}` : 'closed'}. Inside: ${fmtAmt(total.toString(), t.decimals, 6)} ${t.symbol}.`; } catch { said.textContent = 'The current limit could not be read.'; }
}
$('#lm-token').addEventListener('change', limitNow);
$('#limits-form').addEventListener('submit', (e) => {
  e.preventDefault(); const f = e.currentTarget, b = $('button[type=submit]', f), line = $('.sigline', f);
  busy(b, async () => {
    const t = tokOf($('#lm-token').value), v = $('#lm-amt').value.trim(); need('#lm-amt', /^\d+(\.\d+)?$/.test(v) && (v.split('.')[1]?.length ?? 0) <= t.decimals, 'Enter a number, such as 0.01. Zero closes deposits.');
    const cap = parseUnits(v, t.decimals); say(b, 'Confirm in your wallet'); await write('setCap', [t.token, cap]);
    line.className = 'sigline ok'; line.textContent = cap ? `Anyone can now deposit ${t.symbol}, up to ${v} in total.` : `${t.symbol} deposits are closed. Withdrawals still work.`; $('#lm-amt').value = ''; await limitNow(); walletBal();
  }).catch(() => {});
});

// nobody should pay gas to open a vault that takes nothing yet
if (MAIN) Promise.all(cfg.tokens.map((t) => pub.readContract({ ...V, functionName: 'cap', args: [t.token] }))).then((caps) => { const open = caps.some((c) => c > 0n); if (!open) { $('#btn-connect').classList.replace('btn-primary', 'btn-ghost'); $('#wallet-actions').prepend(el('a', { class: 'btn btn-primary', href: './app.html', text: 'Open a test vault instead' })); } $('#setup-closed').textContent = open ? 'Deposits are open, up to a limit that everyone shares. Put in only what you can lose.' : 'Deposits are closed right now. You can look around, but there is no reason to open a vault yet.'; }).catch(() => { $('#setup-closed').textContent = 'We could not read whether deposits are open. Reload before you open a vault.'; });

// ---------------- start ----------------
const recheckAlerts = () => checkAlerts().then((fixed) => { if (fixed && S.acct?.open) { delete $('#guard').dataset.k; guard(); } }).catch(() => {});
recheckAlerts(); document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && recheckAlerts());
const box = $('#wallets'), join = (btn, w) => busy(btn, () => { say(btn, 'Approve in your wallet'); return useInjected(w); }).then(() => { box.replaceChildren(); $('#btn-connect .lbl').textContent = 'Connect another'; }, () => {});
$('#btn-connect').addEventListener('click', async (e) => {
  const btn = e.currentTarget, list = await walletsSoon();
  if (list.length === 1) { box.replaceChildren(); return join(btn, list[0]); }
  box.replaceChildren(...(list.length ? [el('p', { text: 'Which wallet?' }), ...list.map((w) => { const b = el('button', { class: 'btn btn-ghost', type: 'button' }, el('span', { class: 'lbl', text: w.name })); b.addEventListener('click', () => join(b, w)); return b; })] : noWallet()));
});
$('#btn-local')?.addEventListener('click', (e) => busy(e.currentTarget, useLocal).catch(() => {}));
setStep('s-wallet', 'now');
if (LOCAL && localStorage.getItem('pql.localdev')) useLocal().catch(() => {});
else if (usual()) { const w = usual(); w.provider.request({ method: 'eth_accounts' }).then(([a]) => a && useInjected(w)).catch(() => {}); } // a wallet that already trusts this site comes back by itself
