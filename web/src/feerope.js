// Fee split as one unbroken rope that changes metal at each share: two twisted strands in the braid's own materials,
// its length proportional to its share (creator 20 · backers 50 · foundation 30).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { softRim } from './rim.js';

export function mountFeeRope(canvas, { reduce = false, shares = [20, 50, 30] } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio * 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);

  const phys = (color, extra = {}) => softRim(new THREE.MeshPhysicalMaterial({ color, metalness: 1, roughness: 0.18, clearcoat: 1, ...extra }), 0.62);
  const looks = shares.length === 2 ? [
    [phys(0xe2daf3, { iridescence: 0.4, roughness: 0.12 }), phys(0xf4f0fb, { iridescence: 0.4, roughness: 0.12 })], // what arrives: pearl
    [phys(0xc8692f), phys(0xd67a45)], // the fee: copper
  ] : [
    [phys(0x3a3942, { roughness: 0.1 }), phys(0x504e5a, { roughness: 0.1 })], // creator: black chrome
    [phys(0xe2daf3, { iridescence: 0.4, roughness: 0.12 }), phys(0xf4f0fb, { iridescence: 0.4, roughness: 0.12 })], // backers: pearl
    [phys(0x8b8894, { roughness: 0.12 }), phys(0xa5a2ae, { roughness: 0.12 })], // foundation: steel
  ];
  const slim = canvas.clientWidth < 520 ? 0.62 : 1; // phones: a thinner, longer-looking rope
  const W = 20, GAP = 0, R = 0.68 * slim, TUBE = 0.96 * slim, TURN = 6.4 * slim; // strands overlap: a laid rope, not two springs
  const rope = new THREE.Group(); scene.add(rope);
  const total = shares.reduce((a, b) => a + b, 0);
  let x0 = -W / 2;
  shares.forEach((sh, i) => {
    const len = (W - GAP * (shares.length - 1)) * (sh / total);
    for (const [k, ph] of [[0, 0], [1, Math.PI]]) {
      const pts = [];
      const N = Math.max(40, Math.round(len * 24));
      for (let j = 0; j <= N; j++) {
        const x = x0 + (j / N) * len, a = ((x + W / 2) / TURN) * Math.PI * 2 + ph; // phase runs on across cuts: one rope
        pts.push(new THREE.Vector3(x, Math.cos(a) * R, Math.sin(a) * R));
      }
      const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), N * 3, TUBE, 28, false), looks[i][k]);
      rope.add(m);
      // the rope's own two ends are rounded off, in the strand's own metal
      for (const [end, p] of [[i === 0, pts[0]], [i === shares.length - 1, pts[N]]]) if (end) { const tip = new THREE.Mesh(new THREE.SphereGeometry(TUBE, 32, 20), looks[i][k]); tip.position.copy(p); rope.add(tip); }
    }
    x0 += len + GAP;
  });

  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    // narrow screens: thicken the rope (not lengthen) so it still reads as rope at 350 px
    const k = Math.min(1.5, Math.max(1, 600 / w)); scene.scale.set(1, k, k);
    const halfW = W / 2 + 1.0, halfH = (halfW * h) / w;
    camera.left = -halfW; camera.right = halfW; camera.top = halfH; camera.bottom = -halfH;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }
  new ResizeObserver(draw).observe(canvas);
  draw();
  if (reduce) return;
  let raf = 0, seen = false, last = 0;
  const spin = (now) => { rope.rotation.x += Math.min(0.05, last ? (now - last) / 1000 : 0) * 1.1; last = now; renderer.render(scene, camera); raf = seen ? requestAnimationFrame(spin) : 0; };
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen && !raf) { last = 0; raf = requestAnimationFrame(spin); } }).observe(canvas);
}
