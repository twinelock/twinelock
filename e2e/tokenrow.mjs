// Pressing a token in the market table. node e2e/tokenrow.mjs <url> <shots prefix>
import { chromium } from 'playwright'; import { readFileSync } from 'node:fs'; import { GPU } from './gpu.mjs';
const [url, out] = process.argv.slice(2), axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8'), b = await chromium.launch({ channel: 'chrome', args: GPU }), ok = (n, c, x = '') => { console.log(c ? 'ok  ' : 'FAIL', n, x); if (!c) process.exitCode = 1; };
await Promise.all([[1440, 900], [390, 844]].map(async ([w, h]) => {
  const c = await b.newContext({ viewport: { width: w, height: h }, permissions: ['clipboard-read', 'clipboard-write'] }), p = await c.newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message));
  try {
    await p.goto(url); await p.locator('.trow').first().waitFor({ timeout: 20000 }); const rows = p.locator('.trow'), info = p.locator('.tinfo'); await rows.first().scrollIntoViewIfNeeded(); await p.waitForTimeout(600);
    await rows.nth(0).locator('td').nth(0).click({ position: { x: 4, y: 40 } }); ok(w + ' the row opens', (await info.count()) === 1, (await info.innerText()).replace(/\s+/g, ' ')); const full = await info.locator('.mono').innerText(); ok(w + ' full address', /^0x[0-9a-fA-F]{40}$/.test(full));
    await info.locator('.copy').click(); await p.waitForTimeout(150); ok(w + ' copies it', /Copied/.test(await info.locator('.copy').innerText())); ok(w + ' stays open while used', (await info.count()) === 1);
    ok(w + ' links', (await info.locator('a').evaluateAll((a) => a.map((x) => x.href))).every((x) => x.endsWith(full)));
    await p.waitForTimeout(400); await p.screenshot({ path: `${out}-${w}.png` }); await p.evaluate(axe); const v = await p.evaluate(async () => (await axe.run('.markets-table', { preload: false })).violations.map((x) => x.id + ' ' + x.nodes[0].target)); ok(w + ' axe', !v.length, v.join(' | '));
    await rows.nth(1).locator('.tsym').focus(); await p.keyboard.press('Enter'); ok(w + ' keyboard opens another, one at a time', (await info.count()) === 1 && (await rows.nth(1).locator('.tsym').getAttribute('aria-expanded')) === 'true' && (await rows.nth(0).locator('.tsym').getAttribute('aria-expanded')) === 'false');
    await rows.nth(1).locator('.watch').click(); ok(w + ' the star does not close it', (await info.count()) === 1); await rows.nth(1).locator('.tsym').click(); ok(w + ' pressing again closes', (await info.count()) === 0);
    const eth = p.locator('.trow', { hasText: 'Ether (native)' }); if (await eth.count()) { await eth.locator('.tsym').click(); ok(w + ' ETH has no contract', /pays for gas/.test(await info.innerText()) && !(await info.locator('a').count())); }
    ok(w + ' no sideways scroll', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); ok(w + ' no page errors', !errs.length, errs.join('|'));
  } catch (e) { ok(w + ' flow', false, e.message.split('\n')[0]); }
})); await b.close();
