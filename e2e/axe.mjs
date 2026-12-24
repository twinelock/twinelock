// axe-core gate on landing + app (setup and filled Ledger), desktop + 375px.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const base = process.argv[2] || 'http://localhost:5600';
const b = await chromium.launch({ channel: 'chrome' });
const out = [];
for (const [w, h] of [[1440, 900], [375, 812]]) {
  for (const path of ['/', '/app.html']) {
    const p = await b.newPage({ bypassCSP: true, viewport: { width: w, height: h } });
    const errors = []; p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base + path, { waitUntil: 'networkidle' }); await p.waitForTimeout(1500);
    if (path === '/') { await p.click('.hero-alt a[href="#demo"]'); await p.click('#key-w'); await p.click('#key-q'); await p.waitForTimeout(800); await p.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true))); }
    await p.addScriptTag({ content: axe });
    const r = await p.evaluate(() => axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] }));
    const v = r.violations.map((x) => ({ id: x.id, impact: x.impact, n: x.nodes.length, sample: x.nodes[0]?.target?.join(' ') }));
    const hs = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    out.push({ page: path, w, critical: v.filter((x) => x.impact === 'critical').length, serious: v.filter((x) => x.impact === 'serious').length, violations: v, errors, horizontalScroll: hs });
    await p.close();
  }
}
console.log(JSON.stringify(out, null, 1));
await b.close();
