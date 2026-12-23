// The site as an Android phone and as an iPhone (Chromium with each phone's screen, touch and browser name; NOT Apple's engine). node e2e/phone.mjs <url> <out>
import { chromium, devices } from 'playwright'; import { readFileSync } from 'node:fs'; import { GPU } from './gpu.mjs';
const [url, out] = process.argv.slice(2), axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8'), WHO = '0x874f5837d4030264598a0c96a15293eba6ae29fb'; let bad = 0;
const b = await chromium.launch({ channel: 'chrome', args: GPU });
const one = async (name, dev, extra = {}) => {
  const ok = (n, c, x = '') => { console.log(c ? 'ok  ' : 'FAIL', name, n, x); if (!c) bad++; };
  const { defaultBrowserType, ...d } = devices[dev], c = await b.newContext({ ...d, bypassCSP: true }), p = await c.newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message));
  if (extra.noPush) await p.addInitScript(() => { delete window.PushManager; delete window.Notification; }); // an iPhone tab before Add to Home Screen
  if (extra.wallet) await p.addInitScript((w) => { window.ethereum = { on() {}, async request({ method }) { return /accounts/i.test(method) ? [w] : method === 'eth_chainId' ? '0x1237' : null; } }; }, WHO);
  await p.goto(url, { waitUntil: 'load' }); await p.waitForSelector('.hero.gl-on', { timeout: 20000 }); await p.waitForTimeout(1500); await p.screenshot({ path: `${out}-${name}-0.png` });
  const f = await p.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { btn: r('#hero-check button').bottom, vh: innerHeight, h: r('#hero-check button').height, font: parseFloat(getComputedStyle(document.querySelector('#hero-in')).fontSize), wide: document.documentElement.scrollWidth > innerWidth }; });
  ok('Check is on the first screen', f.btn <= f.vh, JSON.stringify(f)); ok('touch size, no zoom on focus, no sideways scroll', f.h >= 44 && f.font >= 16 && !f.wide);
  await p.addScriptTag({ content: axe }); const v = await p.evaluate(async () => (await axe.run('.hero', { preload: false })).violations.map((x) => x.id + ' ' + x.nodes[0].target)); ok('axe', !v.length, v.join(' | '));
  await p.fill('#hero-in', '0x12'); await p.tap('#hero-check .btn'); ok('says what is wrong', /not a wallet address/.test(await p.textContent('#hero-help')));
  if (extra.wallet) await p.tap('.use-wallet'); else { await p.fill('#hero-in', WHO); await p.tap('#hero-check .btn'); }
  await p.waitForFunction(() => !document.querySelector('#check-out').hidden || document.querySelector('#check-help').classList.contains('err'), null, { timeout: 45000 }); await p.waitForTimeout(900);
  const t = await p.innerText('#check'); ok('result', /open permission/.test(t)); await p.screenshot({ path: `${out}-${name}-1.png` }); await p.locator('.ck-watch').screenshot({ path: `${out}-${name}-2.png` });
  if (extra.says) ok('right instructions', extra.says.test(t), t.match(extra.says)?.[0] ?? t.slice(0, 900));
  await p.evaluate(() => scrollTo(0, 0)); await p.tap('.hero-alt a'); await p.tap('#key-w'); await p.tap('#key-q'); await p.waitForSelector('#result:not([hidden])', { timeout: 20000 }); ok('demo signs with both keys', true); await p.waitForTimeout(1200); await p.screenshot({ path: `${out}-${name}-3.png` });
  ok('no page errors', !errs.length, errs.join(' | ')); await c.close();
};
const runs = { android: ['Pixel 7', { says: /Turn on alerts/ }], iphone: ['iPhone 14', { noPush: true, says: /Add to Home Screen/ }], small: ['iPhone SE', { noPush: true, says: /open in MetaMask/ }], wallet: ['Pixel 7', { noPush: true, wallet: true, says: /Wallet apps cannot show notifications/ }] };
for (const k of (process.env.RUNS || Object.keys(runs).join()).split(',')) await one(k, ...runs[k]).catch((e) => { bad++; console.log('FAIL', k, e.message.slice(0, 300)); });
{ const m = await (await fetch(new URL('/manifest.json', url))).json(); let good = m.display === 'standalone'; for (const i of [...m.icons.map((x) => x.src), '/badge-96.png']) { const r = await fetch(new URL(i, url)); good &&= r.ok && r.headers.get('content-type') === 'image/png'; } console.log(good ? 'ok  ' : 'FAIL', 'installable: manifest and icons'); if (!good) bad++; }
await b.close(); process.exit(bad ? 1 : 0);
