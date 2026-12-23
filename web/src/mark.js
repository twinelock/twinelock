// The Twinelock mark as a turning helix, in flat vector. Same shape as the still mark at angle 0.
// The strand in front cuts a gap in the one behind; which one that is follows from the depth, so the weave stays right all the way round.
const R = 11.5, N = 64, pt = [];
for (let i = 0; i <= 6; i++) pt.push([13 + (11.5 * i) / 6 - 50, 16, 0]);
for (let i = 1; i <= 10; i++) { const a = (i / 10) * Math.PI / 2; pt.push([24.5 + 14 * Math.sin(a) - 50, 30 - 14 * Math.cos(a), 0]); }
for (let i = 1; i <= N; i++) { const f = (i / N) * Math.PI * 2; pt.push([-R * Math.cos(f), 30 + (58 * i) / N, R * Math.sin(f)]); }
export function weave(angle) {
  const c = Math.cos(angle), s = Math.sin(angle), n = (x) => Math.round(x * 10) / 10, a = [], b = []; let da = '', db = '', ca = '', cb = '', was = 0;
  for (const [x, y, z] of pt) { const X = x * c + z * s, Z = z * c - x * s; a.push([n(50 + X), n(y), Z]); b.push([n(50 - X), n(y)]); }
  a.forEach(([x, y, Z], i) => {
    const m = i ? 'L' : 'M'; da += m + x + ' ' + y; db += m + b[i][0] + ' ' + b[i][1];
    const top = Math.abs(Z) < 0.05 ? 0 : Math.sign(Z), k = top === was ? 'L' : 'M'; // where a strand is in front, its outline is cut out of the other
    if (top > 0) ca += k + x + ' ' + y; if (top < 0) cb += k + b[i][0] + ' ' + b[i][1]; was = top;
  });
  return { a: da, b: db, overA: ca || 'M-99 -99', overB: cb || 'M-99 -99' };
}
export function weaveSvg(angle, colA, colB, { w = 15, gap = 3, id = 'w' } = {}) {
  const p = weave(angle), st = 'fill="none" stroke-linecap="round" stroke-linejoin="round"', cut = (k, d) => `<mask id="${id}${k}" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><path fill="#fff" d="M0 0H100V100H0Z"/><path d="${d}" ${st} stroke="#000" stroke-width="${w + 2 * gap}"/></mask>`;
  return `${cut('a', p.overB)}${cut('b', p.overA)}<path mask="url(#${id}b)" d="${p.b}" ${st} stroke="${colB}" stroke-width="${w}"/><path mask="url(#${id}a)" d="${p.a}" ${st} stroke="${colA}" stroke-width="${w}"/>`;
}
// Header mark: one full turn on arrival, on hover or focus, and whenever turn() is called.
export function mountMark(svg, { reduce }) {
  if (!svg || reduce) return { turn() {} };
  svg.innerHTML = weaveSvg(0, 'currentColor', 'var(--copper)', { id: 'tlm' });
  const [cutA, cutB] = [...svg.querySelectorAll('mask')].map((m) => m.lastElementChild), [pb, pa] = [...svg.children].filter((x) => x.tagName === 'path');
  let raf = 0;
  const turn = (ms = 1900) => {
    if (raf) return; const t0 = performance.now();
    const f = (now) => { const k = Math.min(1, Math.max(0, (now - t0) / ms)), e = k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2, p = weave(k === 1 ? 0 : e * Math.PI * 2); pa.setAttribute('d', p.a); pb.setAttribute('d', p.b); cutA.setAttribute('d', p.overB); cutB.setAttribute('d', p.overA); raf = k < 1 ? requestAnimationFrame(f) : 0; };
    raf = requestAnimationFrame(f);
  };
  const link = svg.closest('a') || svg; link.addEventListener('pointerenter', () => turn(1300)); link.addEventListener('focus', () => turn(1300));
  setTimeout(turn, 700); return { turn };
}
