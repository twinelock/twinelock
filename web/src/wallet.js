// Finds every wallet in this browser (EIP-6963), so a person with two of them can say which one. Without any, it says how to get to one.
import { el } from './api.js';
const found = new Map(), KEY = 'pql.wallet';
addEventListener('eip6963:announceProvider', (e) => { const d = e.detail; if (d?.info?.rdns && d.provider?.request) found.set(d.info.rdns, { id: d.info.rdns, name: String(d.info.name || 'Wallet').slice(0, 30), provider: d.provider }); });
dispatchEvent(new Event('eip6963:requestProvider'));
let picked = null;
const last = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export function wallets() {
  const l = [...found.values()];
  if (window.okxwallet?.request && !l.some((w) => /okx|okex/i.test(w.id + w.name))) l.push({ id: 'okx', name: 'OKX Wallet', provider: window.okxwallet });
  if (!l.length && window.ethereum) l.push({ id: 'injected', name: 'Browser wallet', provider: window.ethereum });
  return l;
}
/** some wallets put themselves in the page a moment late */
export async function walletsSoon() {
  for (let i = 0; i < 5 && !wallets().length; i++) { dispatchEvent(new Event('eip6963:requestProvider')); await new Promise((r) => setTimeout(r, 150)); }
  return wallets();
}
export const pick = (w) => { picked = w.provider; try { localStorage.setItem(KEY, w.id); } catch {} return picked; };
/** the wallet used before, or the only one there is; null when the person still has to choose */
export const usual = () => { const l = wallets(); return l.find((w) => w.id === last()) ?? (l.length === 1 ? l[0] : null); };
export const provider = () => picked ?? usual()?.provider ?? window.ethereum ?? wallets()[0]?.provider;
/** the wallet that already holds this address here, else the usual one */
export async function holding(address) {
  for (const w of wallets()) { const got = await Promise.race([w.provider.request({ method: 'eth_accounts' }).catch(() => []), new Promise((r) => setTimeout(() => r([]), 1500))]); if (got?.some?.((a) => a.toLowerCase() === address.toLowerCase())) return w.provider; }
  return provider();
}
const PHONE = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** links that open this same page inside a wallet app */
export function noWallet() {
  const here = location.origin + location.pathname, okx = 'https://web3.okx.com/download?deeplink=' + encodeURIComponent('okx://wallet/dapp/url?dappUrl=' + encodeURIComponent(here));
  return PHONE
    ? [el('p', { text: 'This browser has no wallet in it. Open this page inside your wallet app:' }), el('a', { class: 'btn btn-primary', href: okx, rel: 'noopener', text: 'Open in OKX Wallet' }), el('a', { class: 'btn btn-ghost', href: 'https://link.metamask.io/dapp/' + here.replace(/^https?:\/\//, ''), rel: 'noopener', text: 'Open in MetaMask' }), el('p', { class: 'help', text: `Another wallet: open its own browser and type ${here.replace(/^https?:\/\//, '')}` })]
    : [el('p', { text: 'No wallet found in this browser. Turn on your wallet’s extension, unlock it, then reload this page. Private windows usually keep extensions off.' })];
}
