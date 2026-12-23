// Live build for twinelock.cloud: the full site with the test vault (app.html). Same marks as the preview build, the other way round.
// Once deployments/mainnet.json exists (or MAINNET=1, for tests) it also holds mainnet.html: app.html again, with the words for real tokens.
import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
const at = (f) => resolve(import.meta.dirname, f), MAIN = process.env.MAINNET === '1' || existsSync(at('../deployments/mainnet.json'));
const show = (h, m) => h.replace(new RegExp(`<!--${m} ([\\s\\S]*?) ?/${m}-->`, 'g'), '$1'), hide = (h, m) => h.replace(new RegExp(`<!--${m} [\\s\\S]*? /${m}-->`, 'g'), '');
const keep = (h, m) => h.replace(new RegExp(`<!--/?${m}-->`, 'g'), ''), cut = (h, m) => h.replace(new RegExp(`<!--${m}-->[\\s\\S]*?<!--/${m}-->`, 'g'), '');
// the contract addresses are in the page itself, not only filled in by a script
const addresses = [['mainnet', 'Robinhood Chain, real tokens. Source verified'], ['testnet', 'Robinhood Chain testnet. Source verified']].filter(([n]) => existsSync(at(`../deployments/${n}.json`))).map(([n, say]) => { const d = JSON.parse(readFileSync(at(`../deployments/${n}.json`))); return `<span class="addr-net"><span class="addr-row"><a class="link mono" href="${d.explorer}/address/${d.vault}?tab=contract" target="_blank" rel="noopener" title="${d.vault}">${d.vault.slice(0, 6)}…${d.vault.slice(-4)}</a></span><span class="mute small">${say}</span></span>`; }).join('');
const words = (h, real) => {
  h = cut(keep(hide(h, 'preview'), 'live'), 'dev').replace('id="f-addr">—<', `id="f-addr">${addresses}<`); h = MAIN ? cut(show(h, 'main'), 'nomain') : keep(hide(h, 'main'), 'nomain');
  return real ? cut(show(h, 'real'), 'test').replace('<html lang="en">', '<html lang="en" data-net="main">') : keep(hide(h, 'real'), 'test').replaceAll('Preview: no real deposits.', MAIN ? 'The test vault is open. The mainnet vault is unaudited.' : 'The vault is open on testnet, with test tokens only.');
};
const swap = { name: 'live-html', transformIndexHtml: { order: 'pre', handler: (h, c) => { const real = c.path.endsWith('/mainnet.html'), out = words(real ? readFileSync(at('app.html'), 'utf8') : h, real); if (/<!--\/?(live|dev|preview|main|nomain|test|real)\b/.test(out)) throw new Error('a mark was left in ' + c.path); return out; } } };
export default { plugins: [swap], build: { target: 'es2022', outDir: '../dist-testnet', emptyOutDir: true, rollupOptions: { input: { main: at('index.html'), verify: at('verify.html'), app: at('app.html'), ...(MAIN ? { mainnet: at('mainnet.html') } : {}) } } } };
