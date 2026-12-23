// What a phone shows: mainnet and testnet alerts name their network and never replace each other. node --test test/sw.test.mjs
import test from 'node:test'; import assert from 'node:assert/strict'; import vm from 'node:vm'; import { readFileSync } from 'node:fs';
const shown = (d) => { let out; const on = {}, self = { addEventListener: (k, f) => (on[k] = f), registration: { showNotification: (title, o) => { out = { title, ...o }; } }, location: { origin: 'https://x' } }; vm.runInNewContext(readFileSync('web/public/sw.js', 'utf8'), { self, clients: {}, URL }); on.push({ data: { json: () => d }, waitUntil() {} }); return out; };
test('the same event on both networks makes two notifications', () => {
  for (const kind of ['recovery', 'key', 'withdraw', 'on']) { const m = shown({ kind, net: 'main', url: '/mainnet.html' }), t = shown({ kind, net: 'test', url: '/app.html' }); assert.notEqual(m.tag, t.tag); assert.match(m.title, /^Mainnet: /); assert.match(t.title, /^Testnet: /); assert.equal(m.data.url, '/mainnet.html'); }
});
test('wallet alerts are unchanged', () => { const w = shown({ kind: 'left', sym: 'USDG', at: '0x5fc5…d168' }); assert.equal(w.title, 'USDG left your wallet'); assert.equal(w.tag, 'left0x5fc5…d168'); });
