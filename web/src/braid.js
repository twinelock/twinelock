// Hero signature object: one rope braided from two strands. Pearl = wallet, copper = ML-DSA-87.
// Loose until both keys sign; then it tightens and a token bead runs through it.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { softRim } from './rim.js';
import { LiveTube } from './tube.js';

export function mountBraid(canvas, { reduce, tight = false, flat = false, dark = false, still = false, coil = false }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio * 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  const camera = new THREE.PerspectiveCamera(flat ? 7 : 30, 1, 0.1, 200);

  const pearl = new THREE.MeshPhysicalMaterial({ color: 0xe2daf3, metalness: 1, roughness: 0.12, iridescence: 0.4, iridescenceIOR: 1.3, iridescenceThicknessMinimum: 260, iridescenceThicknessMaximum: 900, clearcoat: 1 });
  const copper = new THREE.MeshPhysicalMaterial({ color: 0xd67a45, metalness: 1, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1 });
  for (const m of [pearl, copper]) softRim(m, dark ? 0.06 : 0.62, dark ? 0.55 : 0.34);
  const S = { w: +tight, q: +tight, wT: +tight, qT: +tight, px: 0, py: 0, hover: 0, hoverTarget: 0, pull: 0, turn: 0, wind: 0 };
  let fit = 1; // 1 = full swing; less when the band between the text and the buttons is short
  const SPAN = flat ? 16 : 11;
  const yBase = () => 0;
  function base(s, t) {
    const x = -SPAN + s * 2 * SPAN;
    const lock = Math.min(S.wT, S.qT);
    let y = yBase() + Math.sin(s * Math.PI * 1.2 + 0.6) * (flat ? 0.12 : 0.42 * fit * (1 - 0.9 * lock)) + (reduce ? 0 : Math.sin(t * 0.4 + s * 3) * 0.08);
    const d = x - S.px;
    y += S.hover * (S.py - y) * 0.5 * (1 - 0.8 * lock) * Math.exp(-(d * d) / 3.5); // a locked braid barely bends
    return new THREE.Vector3(x, y, Math.sin(s * 5 + t * 0.2) * 0.2 * (1 - lock));
  }
  class Strand {
    constructor(off, key) { this.off = off; this.key = key; this.t = 0; }
    getPoint(s, out = new THREE.Vector3()) {
      const p = base(s, this.t);
      const tight = this.key === 'w' ? S.wT : S.qT;
      const both = Math.min(S.wT, S.qT);
      const r = coil ? 0.54 : flat ? 0.4 : 0.58 - 0.14 * tight - 0.26 * both + S.pull * 0.1; // two strands hanging apart at rest; one tight braid once both keys sign
      // loose: an open spiral, always turning. Even pitch so the turn reads at a glance; only a slight drift keeps it from looking stamped
      const L = flat ? 0 : 1 - both;
      const wind = flat ? 0 : coil ? S.wind : S.wind * L; // twisted up from the middle: crossings gather, then open again
      const a = s * Math.PI * 2 * (flat ? 9 : coil ? 9 : 14 - 6 * L) + (s - 0.5) * Math.PI * 2 * (coil ? 3 : 4.2) * wind + L * 0.3 * Math.sin(s * 5.3 + 0.7) + this.off - S.turn;
      const rr = r * (1 - 0.2 * wind) * (1 - L * (1 - fit)) * (1 + L * 0.1 * Math.sin(s * 9.7 + 1.9));
      return out.set(p.x, p.y + Math.cos(a) * rr, p.z + Math.sin(a) * rr);
    }
  }
  const strands = [new Strand(0, 'w'), new Strand(Math.PI, 'q')];
  const meshes = [pearl, copper].map((m) => new LiveTube(m, canvas.clientWidth < 760 ? 220 : 400, 20));
  const rig = new THREE.Group(); scene.add(rig); if (coil) rig.rotation.set(0, -0.42, 0); // seen a little along its axis, so the turn shows as a circle
  meshes.forEach((m) => rig.add(m));
  const tips = [pearl, copper].map((m) => { const k = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), m); k.visible = false; scene.add(k); return k; });
  const bead = new THREE.Mesh(new THREE.SphereGeometry(0.47, 48, 32), new THREE.MeshPhysicalMaterial({ color: 0xf6f3ff, metalness: 1, roughness: 0.24, iridescence: 1, clearcoat: 1 }));
  bead.visible = false;
  scene.add(bead);

  let visible = true, raf = 0, beadT = -1;
  const narrow = () => canvas.clientWidth < 760;
  let drawn = '';
  function resize() { drawn = '';
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // frame ~4.6 world units of height in the band, whatever its pixel size
    // wide, short bands frame the braid by width instead, so its ends stay off-canvas and the strands stay thick
    const halfH = flat ? Math.max(1.5, Math.min(2.3, 6.4 / camera.aspect)) : Math.min(2.3, 8.6 / camera.aspect);
    camera.position.set(0, 0, halfH / Math.tan((camera.fov * Math.PI) / 360) * (narrow() && !flat ? 0.9 : 1));
    camera.updateProjectionMatrix();
    // swing 0.7 + 0.08, strand 0.67 at its widest, tube 0.17, and perspective: about 1.8 units each side of the middle
    const room = canvas.parentElement.clientHeight / 2 / (h / 2 / halfH);
    fit = flat || dark || still ? 1 : Math.min(1, Math.max(0.35, room / 1.8));
  }
  addEventListener('resize', resize);
  new ResizeObserver(() => resize()).observe(canvas);
  resize();

  const host = canvas.closest('section') || canvas.parentElement;
  const toWorld = (cx, cy) => {
    const r = canvas.getBoundingClientRect();
    const v = new THREE.Vector3(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1, 0.5).unproject(camera);
    const dir = v.sub(camera.position).normalize();
    return camera.position.clone().add(dir.multiplyScalar(-camera.position.z / dir.z));
  };
  host.addEventListener('pointermove', (e) => { const p = toWorld(e.clientX, e.clientY); S.px = p.x; S.py = Math.max(-1.6, Math.min(1.6, p.y)); S.hoverTarget = 1; });
  host.addEventListener('pointerleave', () => (S.hoverTarget = 0));
  host.addEventListener('pointerdown', (e) => { if (!e.target.closest('button,a')) S.pull = 1; });
  addEventListener('pointerup', () => (S.pull = 0));
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !raf) raf = requestAnimationFrame(frame); }).observe(canvas);

  const t0 = performance.now();
  let built = 0;
  let lastNow = 0;
  function frame(now) {
    raf = 0;
    if (!visible) return;
    const t = (now - t0) / 1000;
    // time-based easing (~0.35 s to settle), so the lock lands on time even on a slow phone
    const dt = Math.min(0.1, lastNow ? (now - lastNow) / 1000 : 0.016); lastNow = now;
    const ease = 1 - Math.exp(-dt / 0.12), easeH = 1 - Math.exp(-dt / 0.2);
    S.wT += (S.w - S.wT) * ease; S.qT += (S.q - S.qT) * ease; S.hover += (S.hoverTarget - S.hover) * easeH;
    if (!reduce) S.turn += dt * (2.1 + 0.7 * Math.min(S.wT, S.qT) + 1.2 * S.hover * (1 - Math.min(S.wT, S.qT))); // summed, so a change of speed never makes it jump
    if (!reduce) S.wind = Math.sin(t * 0.95 - 1.2); // -1 open, 1 wound up; one breath in about 6.6 s
    const intro = reduce || flat || still ? 1 : Math.min(1, Math.max(0, (t - 0.2) / 1.1));
    const moving = !reduce || Math.abs(S.w - S.wT) + Math.abs(S.q - S.qT) > 0.002 || S.hover > 0.002 || beadT > 0 || built < 2;
    if (moving) {
      strands.forEach((c, i) => {
        c.t = reduce ? 0 : t;
        meshes[i].update((s, out) => c.getPoint(s, out), (flat ? 0.3 : coil ? 0.19 : 0.17 - 0.012 * Math.min(S.wT, S.qT)) * (narrow() && !flat ? 1.45 : 1));
        const n = meshes[i].geometry.index.count;
        const f = 1 - Math.pow(1 - intro, 3);
        meshes[i].geometry.setDrawRange(0, Math.floor((n * f) / 6) * 6);
        tips[i].visible = f > 0.01 && f < 0.999;
        if (tips[i].visible) { c.getPoint(f, tips[i].position); tips[i].scale.setScalar(flat ? 0.3 : 0.17); }
      });
      built++;
    }
    if (beadT > 0 && now > beadT) {
      const half = camera.position.z * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect, rest = 0.5 + (half * 0.42) / (2 * SPAN), k = Math.min(1, (now - beadT) / 1700), u = rest * (1 - Math.pow(1 - k, 3)); // stops at ~70% of the visible width and stays
      bead.visible = true; bead.scale.setScalar(narrow() ? 1.3 : 1.08);
      bead.position.copy(base(u, t));
    }
    // with reduced motion a picture that does not change is not drawn again
    const size = canvas.width + 'x' + canvas.height; if (moving && !(reduce && beadT > 0 && now > beadT + 2000 && built > 2) || size !== drawn) renderer.render(scene, camera); drawn = size;
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);

  return {
    loosen() { S.w = S.q = 0; beadT = -1; bead.visible = false; if (!raf) raf = requestAnimationFrame(frame); },
    signed(which) { if (which === 'both') { S.w = S.q = 1; } else S[which] = 1; if (S.w && S.q) beadT = performance.now() + 450; if (!raf) raf = requestAnimationFrame(frame); },
    firstFrame: new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  };
}
