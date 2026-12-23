// Route diagram in the hero's own materials: chrome/copper beads and twisted pearl+copper cables.
// Geometry is read from the SVG (same coordinates), so the SVG keeps the labels and the a11y text.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { softRim } from './rim.js';
import { LiveTube } from './tube.js';

export function mountRoute3D(svg, canvas, { reduce }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio * 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const vb = svg.viewBox.baseVal;
  const camera = new THREE.OrthographicCamera(0, 1, 0, -1, -200, 200);

  const mat = {
    pearl: () => softRim(new THREE.MeshPhysicalMaterial({ color: 0xd9d3e6, metalness: 0.85, roughness: 0.32, iridescence: 0.25, iridescenceIOR: 1.3, transparent: true }), 0.12),
    copper: () => softRim(new THREE.MeshPhysicalMaterial({ color: 0xd67a45, metalness: 0.9, roughness: 0.34, transparent: true }), 0.12),
    // cables: the hero braid's polished finish
    pearlC: () => softRim(new THREE.MeshPhysicalMaterial({ color: 0xe2daf3, metalness: 1, roughness: 0.12, iridescence: 0.4, iridescenceIOR: 1.3, clearcoat: 1, transparent: true }), 0.12),
    copperC: () => softRim(new THREE.MeshPhysicalMaterial({ color: 0xd67a45, metalness: 1, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true }), 0.12),
  };
  const P = (x, y, z = 0) => new THREE.Vector3(x, -y, z);

  // nodes
  const nodes = [];
  for (const g of svg.querySelectorAll('.node')) {
    for (const c of g.querySelectorAll('circle')) {
      const copper = g.classList.contains('cu') || c.classList.contains('copper');
      const m = copper ? mat.copper() : mat.pearl();
      if (g.dataset.n === 'led') { m.color.set(0xefe4e6); m.metalness = 0.85; m.roughness = 0.14; m.clearcoat = 1; m.iridescence = 1; m.sheen = 0.35; m.sheenColor?.set(0xf3cdb8); } // same nacre as the Markets Ledger
      const r = +c.getAttribute('r');
      const s = new THREE.Mesh(new THREE.SphereGeometry(r * 0.9, 48, 32), m); // smaller than the SVG circle: the cables lead
      s.position.copy(P(+c.getAttribute('cx'), +c.getAttribute('cy'), 0));
      if (/^a\d$/.test(g.dataset.n || '')) s.scale.set(0.95, 1.2, 1.2); // attestors: a lens threaded on the cable, not another ball
      scene.add(s);
      nodes.push({ g, s, m });
    }
    if (g.dataset.n === 'led') { // the Ledger keeps its copper collar
      const c = g.querySelector('circle');
      // a collar seated on the sphere (not floating above it): same idea as the Markets Ledger
      const R0 = +c.getAttribute('r') * 0.9, vert = svg.classList.contains('vertical');
      const ring = new THREE.Mesh(new THREE.TorusGeometry(R0 * 0.62, 1.8, 16, 64), mat.copperC());
      ring.position.copy(vert ? P(+c.getAttribute('cx'), +c.getAttribute('cy') - R0 * 0.78, 2) : P(+c.getAttribute('cx') - R0 * 0.78, +c.getAttribute('cy'), 2));
      if (vert) ring.rotation.x = Math.PI / 2 - 0.35; else ring.rotation.y = Math.PI / 2 - 0.35;
      scene.add(ring); nodes.push({ g, s: ring, m: ring.material });
    }
  }

  // edges: two strands twisting round each path, in antiphase
  const edges = [];
  for (const g of svg.querySelectorAll('.edge')) {
    const parts = [], poses = [];
    for (const path of g.querySelectorAll('path:not(.sp):not(.sc)')) {
      const thin = g.dataset.e === 'you-led'; // the both-keys check: a quiet line under the baseline, not a third cable
      const reach = 9, along = (u) => { const L = path.getTotalLength(), c = Math.min(L, Math.max(0, u)), p = path.getPointAtLength(c); if (c === u) return p; const e = c ? path.getPointAtLength(L - 1) : path.getPointAtLength(1), d = Math.abs(u - c); return { x: p.x + (p.x - e.x) * d, y: p.y + (p.y - e.y) * d }; }; // past its ends a cable carries straight on, into the bead
      const L = path.getTotalLength(), N = Math.max(40, Math.round(L / 2)), A = thin ? 4 : 3.4, turns = L / 52;
      // the two-metal braid is only ever the two keys; everything the attestors and the gateway carry is plain chrome
      const keyAt = (kind) => { const c = [...svg.querySelectorAll('.node[data-n="you"] circle')].find((x) => x.classList.contains(kind)); return P(+c.getAttribute('cx'), +c.getAttribute('cy'), -4); };
      if (thin) for (const [kind, ph] of [['pearl', 0], ['copper', Math.PI]]) {
        const at = Array.from({ length: N + 1 }, (_, k) => { const u = (k / N) * (L + 2 * reach) - reach; return [u, along(u), along(u + 0.5), along(u - 0.5)]; });
        const lay = (spin) => { const pts = [];
        for (let k = 0; k <= N; k++) {
          const [u, p, q, o] = at[k];
          const tx = q.x - o.x, ty = q.y - o.y, tl = Math.hypot(tx, ty) || 1, th = (u / L) * turns * Math.PI * 2 + ph + spin, a = A * Math.min(1, 0.35 + 0.65 * Math.min(k, N - k) / N * 7);
          pts.push(P(p.x - (ty / tl) * a * Math.sin(th), p.y + (tx / tl) * a * Math.sin(th), a * Math.cos(th)));
        }
        const home = keyAt(kind); for (let k = 0; k < N * 0.09; k++) { const w = k / (N * 0.09); pts[k].lerp(home, 1 - w * w * (3 - 2 * w)); } return new THREE.CatmullRomCurve3(pts); };
        const m = mat[kind + 'C'](); m.transparent = false; m.opacity = 1; m.userData.base = m.color.clone(); // opaque: crossings stay crisp; idle cables just dim
        const mesh = new LiveTube(m, N * 2, 14); const pose = (spin) => { const c = lay(spin); mesh.update((s, out) => c.getPoint(s, out), 2.2); }; pose(0); poses.push(pose);
        scene.add(mesh); m.userData.mesh = mesh; parts.push(m);
      }
      // idle: a thin dim cable; on the running step it swells and brightens
      let core = null, live = null;
      if (!thin) {
        const cpts = []; for (let k = 0; k <= 60; k++) { const p = along((k / 60) * (L + 2 * reach) - reach); cpts.push(P(p.x, p.y, 0)); }
        core = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cpts), 120, 2.4, 16, false), new THREE.MeshPhysicalMaterial({ color: 0x8f8a9c, metalness: 1, roughness: 0.22, clearcoat: 1 }));
        live = new THREE.Group(); const len = L + 2 * reach, M = 160, mid = [], side = []; // centre line and its sideways direction, sampled once
        for (let k = 0; k <= M; k++) { const u = (k / M) * len - reach, p = along(u), q = along(u + 0.5), o = along(u - 0.5), tx = q.x - o.x, ty = q.y - o.y, tl = Math.hypot(tx, ty) || 1; mid.push(P(p.x, p.y, 0)); side.push(-ty / tl, tx / tl); }
        for (const ph of [0, Math.PI]) {
          const m = mat.pearlC(); m.transparent = false; if (ph) m.color.multiplyScalar(0.8); const mesh = new LiveTube(m, M, 16); live.add(mesh);
          const pose = (spin) => mesh.update((s, out) => { const k = Math.round(s * M), th = ((s * len) / 34) * Math.PI * 2 + ph + spin, a = 2.7 * Math.sin(th); out.set(mid[k].x + side[k * 2] * a, mid[k].y - side[k * 2 + 1] * a, 2.7 * Math.cos(th)); }, 2.9);
          pose(0); poses.push(pose);
        }
        scene.add(core, live);
      }
      const bead = new THREE.Mesh(new THREE.SphereGeometry(thin ? 3.2 : 6, 28, 20), new THREE.MeshPhysicalMaterial(thin ? { color: 0xffe2c8, emissive: 0xd67a45, emissiveIntensity: 0.9, metalness: 0.4, roughness: 0.2 } : { color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.55, metalness: 0.2, roughness: 0.2 }));
      bead.visible = false; scene.add(bead);
      edges.push({ g, parts, poses, bead, path, L, core, live });
    }
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    const scale = Math.min(w / vb.width, h / vb.height); // same as the SVG's xMidYMid meet
    const cx = vb.x + vb.width / 2, cy = vb.y + vb.height / 2, hw = w / scale / 2, hh = h / scale / 2;
    camera.left = cx - hw; camera.right = cx + hw; camera.top = -(cy - hh); camera.bottom = -(cy + hh);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  let visible = true, raf = 0;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !raf) raf = requestAnimationFrame(frame); }).observe(canvas);
  function frame(now) {
    raf = 0;
    for (const n of nodes) { const on = n.g.classList.contains('on'); n.m.opacity = 1; n.base ??= n.m.color.clone(); n.m.color.lerp(n.base.clone().multiplyScalar(on ? 1 : 0.34), 0.12); /* dim by exposure, not by fading to grey */ n.m.emissive?.setHex(on && n.g.classList.contains('cu') ? 0x2a0c02 : 0); }
    edges.forEach((e, i) => {
      const on = e.g.classList.contains('on');
      if (e.core) { e.live.visible = on; e.core.visible = !on; } else for (const m of e.parts) { m.userData.k = (m.userData.k ?? 1) + ((on ? 1 : 0.5) - (m.userData.k ?? 1)) * 0.12; m.color.copy(m.userData.base).multiplyScalar(m.userData.k); }
      if (on && !reduce) for (const pose of e.poses) pose(-now / 420); // the lay runs with the bead
      e.bead.visible = on && !reduce;
      if (e.bead.visible) { const u = ((now / 1400 + i * 0.37) % 1) * e.L, p = e.path.getPointAtLength(u); e.bead.position.copy(P(p.x, p.y, 4)); }
    });
    renderer.render(scene, camera);
    if (visible && !reduce) raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  // in reduced motion, still redraw when the step changes
  if (reduce) new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(frame); }).observe(svg, { attributes: true, subtree: true, attributeFilter: ['class'] });
  svg.classList.add('gl');
}
