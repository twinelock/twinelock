// Only job: show the alerts this device asked for. No caching, no fetch handling.
self.addEventListener('install', () => self.skipWaiting()); // a new version knows new messages: use it at once
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch {}
  const sym = String(d.sym || 'A token').slice(0, 16), at = /^0x[0-9a-f]{4}…[0-9a-f]{4}$/i.test(d.at) ? ` Token ${d.at}.` : '', who = /^0x[0-9a-f]{4}…[0-9a-f]{4}$/i.test(d.who) ? d.who : '', from = who ? ` Wallet ${who}.` : '', more = d.more ? ' This keeps happening today, so you now get one summary an hour.' : '', T = {
    watching: ['Watching this wallet', 'You will hear about new permissions and tokens leaving.'],
    lots: ['Too much is happening in your wallet', 'More than we can list one by one. If this is not you, act now.' + from],
    permit: [`New permission on ${sym}`, 'A contract may now take it from your wallet. If this was not you, close it.' + from + at + more],
    left: [`${sym} left your wallet`, 'If this was not you, move the rest and close open permissions.' + from + at + more],
    test: ['Test: alerts reach this device', 'You asked for this. Nothing happened in your wallet or vault.'],
    on: ['Alerts are on', 'This is what one looks like. The next one means something changed in your vault.'],
    delay: ['The lost-key rule changed', 'Both keys signed it.'], cancel: ['Key replacement cancelled', 'Your current second key stays in charge.'],
    renew: [`Keep your wallet alerts? ${d.left === 7 ? 7 : 30} days left`, 'You have not opened Twinelock for months. Open it once and they stay on.'],
    ended: ['Your wallet alerts are off', 'Nobody opened Twinelock for 180 days. Turn them on again any time.'],
    recheck: ['Someone re-checked your proof', 'Both signatures were verified again.'],
    recovery: ['Someone is replacing your second key', 'If this was not you, open Twinelock and cancel it with your current key.'],
    key: ['Your second key was replaced', 'If this was not you, open Twinelock now.'],
    withdraw: ['Tokens left your vault', 'Both keys signed a withdrawal.'], transfer: ['You sent tokens', 'Both keys signed a transfer.'],
    received: ['Tokens arrived in your vault', 'Another account sent you tokens.'], deposit: ['Deposit received', 'Tokens were added to your vault.'],
  };
  const [head, body] = T[d.kind] ?? ['Something changed in your vault', 'Open Twinelock to see it.'], net = { main: 'Mainnet', test: 'Testnet' }[d.net], title = net ? `${net}: ${head}` : head;
  e.waitUntil(self.registration.showNotification(title, { body, icon: '/icon-192.png', badge: '/badge-96.png', tag: d.kind === 'left' || d.kind === 'permit' ? d.kind + d.at + who : (net ?? '') + (d.kind || 'vault') + who, renotify: true, requireInteraction: d.kind === 'recovery' || d.kind === 'key', data: { url: d.url || '/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(clients.openWindow(new URL(e.notification.data?.url || '/', self.location.origin).href));
});
