// Losing keys and devices, in a real browser on npm run vault. Moves the local chain 31 days ahead, so run it last. node e2e/keyflow.mjs <folder> [width height]
import { chromium } from 'playwright'; import { createPublicClient, http } from 'viem'; import { readFileSync, writeFileSync } from 'node:fs'; import { GPU } from './gpu.mjs'; import { readAccount } from '../lib/vault.mjs';
const [out, W = 1440, H = 900] = process.argv.slice(2), D = JSON.parse(readFileSync('deployments/vault-local.json')), ABI = JSON.parse(readFileSync('web/src/vault-abi.json')), pub = createPublicClient({ transport: http(D.rpc) });
const b = await chromium.launch({ channel: 'chrome', args: GPU }), ctx = await b.newContext({ viewport: { width: +W, height: +H }, acceptDownloads: true }); const drift = async () => Number((await pub.getBlock()).timestamp) * 1000 - Date.now(); // earlier runs moved the chain's clock, the page follows it
const ahead = await drift(); await ctx.addInitScript((d) => { const o = Date.now.bind(Date), k = +(localStorage.getItem('test.ahead') ?? d); if (Math.abs(k) > 6e4) Date.now = () => o() + k; }, ahead);
const p = await ctx.newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message)); const ok = (n, c, x = '') => { console.log(c ? 'ok  ' : 'FAIL', n, x); if (!c) process.exitCode = 1; };
const T = { timeout: 20000 }, PW = 'correct horse 1', PW2 = 'another long one', URL_ = 'http://localhost:5600/app.html', phone = +W < 900, has = (sel, re) => p.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent), [sel, re], T);
const tab = async (i) => { if (phone) { const q = p.locator(`.quick button[data-tab="${i}"]`); if ((await q.getAttribute('aria-expanded')) !== 'true') await q.click(); } else await p.locator('[role=tab]').nth(i).click(); };
const ls = (f, a) => p.evaluate(f, a), key = () => ls(() => localStorage.getItem('pql.key.' + localStorage.getItem('pql.addr').toLowerCase())), grab = async (act, to) => { const d = p.waitForEvent('download'); await act(); await (await d).saveAs(to); };
try {
  const F1 = `${out}/k1.json`, F2 = `${out}/k2.json`, F0 = `${out}/k0.json`;
  await p.goto(URL_); await p.click('#btn-local', T); await p.locator('#s-key[data-state=now]').waitFor(T);
  await p.fill('#pw', PW); await p.fill('#pw2', PW); await grab(() => p.click('#btn-key'), F1); await p.waitForTimeout(400);
  await p.click('#btn-open'); await p.locator('#backup[open]').waitFor(T); await p.setInputFiles('#bk-file', F1); await p.locator('#sheet').waitFor(T); 
  { const j = JSON.parse(readFileSync(F1, 'utf8')); j.pub = j.pub.slice(0, -2) + (j.pub.endsWith('00') ? '11' : '00'); writeFileSync(F0, JSON.stringify(j)); } // a key file of ours, but of another key
  // another key sits where the vault's key belongs: the page puts the right one back by itself
  await ls((bad) => { const k = 'pql.key.' + localStorage.getItem('pql.addr').toLowerCase(), was = localStorage.getItem(k); localStorage.setItem('test.was', was); localStorage.setItem(k, bad); }, readFileSync(F0, 'utf8')); await p.reload(); await p.locator('#sheet').waitFor(T); await tab(3);
  ok('a foreign key in its place is noticed', /not in this browser/.test(await p.locator('#k-state').innerText())); await p.setInputFiles('#k-import', F1); await has('#k-state', 'is in this browser'); ok('importing the right file repairs it, and the other file is kept', await ls(() => Object.keys(localStorage).some((k) => /pql\.old\./.test(k))));
  await ls(() => localStorage.removeItem('pql.key.' + localStorage.getItem('pql.addr').toLowerCase())); // cleared storage
  // the network does not say whether there is a vault: no new key may replace the real one
  await p.route(D.rpc + '/**', (r) => ((r.request().postData() ?? '').includes('eth_call') ? r.abort() : r.continue())); await p.reload(); await p.locator('#s-key[data-state=done]').waitFor(T).catch(() => {});
  if (await p.locator('#btn-key').isVisible()) { await p.fill('#pw', PW); await p.fill('#pw2', PW); await p.click('#btn-key'); await p.waitForFunction(() => /cannot see whether this wallet has a vault/.test(document.body.textContent), null, T); ok('network down: no key is made', true); } else ok('network down: setup shown', false);
  ok('nothing was stored', (await key()) === null); await p.unroute(D.rpc + '/**'); await p.reload(); await p.locator('#sheet').waitFor(T);

  await tab(3); await p.setInputFiles('#k-import', F1); await has('#k-state', 'is in this browser');
  await tab(0); await p.click('#in-faucet'); await has('#in-bal', 'In your wallet: 1,000');
  await p.fill('#in-amt', '1.9999999'); ok('an amount that would be rounded is stopped', /At most 6 decimals/.test(await p.locator('#p-in button[type=submit]').innerText())); await p.fill('#in-amt', '10.123456'); await p.click('#p-in button[type=submit]'); await p.locator('#p-in .receipt').waitFor(T); ok('the receipt says every digit', /Deposited 10.123456 tUSD/.test(await p.locator('#p-in .receipt').innerText()));
  // the second key is gone from this browser and its file too: ask for a new one
  await ls(() => { for (const k of Object.keys(localStorage)) if (/pql\.(key|old)\./.test(k)) localStorage.removeItem(k); }); await p.reload(); await p.locator('#sheet').waitFor(T); await tab(3);
  await p.fill('#k-pw', PW2); await p.fill('#k-pw2', PW2); await grab(() => p.click('#k-lost'), F2); await p.locator('#backup[open]').waitFor(T); await p.setInputFiles('#bk-file', F2); await has('#alarm', 'You are replacing a lost key'); ok('lost key: replacement asked for', true);
  // another device: nothing of the new key is stored there
  await ls(() => { for (const k of Object.keys(localStorage)) if (/pql\.(nextkey|old)\./.test(k)) localStorage.removeItem(k); }); await p.reload(); await has('#alarm', 'If this was not you'); ok('another device warns, and offers the way on', /It was me/.test(await p.locator('#alarm').innerText()));
  await p.screenshot({ path: `${out}/k-${W}-device.png`, fullPage: true });
  await p.setInputFiles('#alarm input[type=file]', F0); await has('.toast', 'not the key your vault uses'); ok('a wrong file is refused', true);
  await p.setInputFiles('#alarm input[type=file]', F2); await has('#alarm', 'You are replacing a lost key'); ok('the new key file is accepted during the wait', true);
  await pub.request({ method: 'evm_increaseTime', params: [30 * 86400 + 60] }); await pub.request({ method: 'evm_mine', params: [] }); await ls((d) => localStorage.setItem('test.ahead', String(d)), await drift() + 5000); await p.reload(); await p.getByText('Switch to the new key').click(T); await p.locator('#alarm').waitFor({ state: 'hidden', ...T });
  const me = await ls(() => localStorage.getItem('pql.addr')); ok('the new key took over', (await readAccount(pub, D.vault, ABI.vault, me)).recoveryAt === 0);
  await tab(2); await p.fill('#out-amt', '4'); await p.click('#p-out button[type=submit]'); await p.locator('#unlock[open]').waitFor(T); await p.fill('#unlock-pw', PW2); await p.click('#unlock-form .btn-primary'); await p.locator('#p-out .receipt').waitFor(T); ok('and moves the tokens', /3.99 tUSD/.test(await p.locator('#p-out .receipt').innerText()));
  await tab(3); ok('the key pane agrees', !/not in this browser/.test(await p.locator('#k-state').innerText()));
} catch (e) { ok('flow', false, e.message.split('\n')[0]); await p.screenshot({ path: `${out}/k-${W}-fail.png`, fullPage: true }); }
ok('no page errors', !errs.length, errs.slice(0, 3).join(' | ')); await b.close();
