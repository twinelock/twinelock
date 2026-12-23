// Section 2 signature: live Robinhood Chain markets as strands of chrome that sweep in and wind round one pearl, the Ledger.
// Strand cross-section = real 24h volume, to scale. Hover a strand ↔ highlights its table row; click = a pearl bead runs it home.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { softRim } from './rim.js';

export function mountDelta(canvas, items, { reduce, onHover, onShield }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio * 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  // soft studio: bone-to-graphite sky plus two long softboxes, so chrome reflects light, not furniture
  const studio = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(20, 48, 24);
  const cols = []; const pos = skyGeo.attributes.position;
  const ramp = (y) => { // chrome needs a hard horizon: dark ground, bright rim, soft grey sky
    if (y < -0.08) return new THREE.Color(0x4c4a54).lerp(new THREE.Color(0x9592a0), Math.max(0, (y + 1) / 0.92));
    if (y < 0.04) return new THREE.Color(0xfffdf8);
    return new THREE.Color(0x3e3c46).lerp(new THREE.Color(0xf4f2ee), Math.min(1, (y - 0.04) / 0.55));
  };
  for (let k = 0; k < pos.count; k++) { const c = ramp(pos.getY(k) / 20); cols.push(c.r, c.g, c.b); }
  skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  studio.add(new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  for (const [x, y, r] of [[-7, 6, 0.5], [8, 3, -0.4], [0, 9, 0], [-9, -1, 0.2]]) { const b = new THREE.Mesh(new THREE.PlaneGeometry(12, 0.9), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })); b.position.set(x, y, 6); b.lookAt(0, 0, 0); b.rotation.z = r; studio.add(b); }
  const warm = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.2), new THREE.MeshBasicMaterial({ color: 0xffc9a0, side: THREE.DoubleSide })); warm.position.set(0, -6, 7); warm.lookAt(0, 0, 0); studio.add(warm);
  // streams share the braid's room light so both read as one material; the sphere gets the clean studio as a mirror
  const studioTex = pmrem.fromScene(studio, 0.02).texture;
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  const softRoom = pmrem.fromScene(new RoomEnvironment(), 0.14).texture;
  const camera = new THREE.PerspectiveCamera(22, 1, 0.1, 100);
  const phone = canvas.clientWidth < 520;
  const group = new THREE.Group(); scene.add(group);

  // ---------- geometry ----------
  const HH = 5, HW = HH * (canvas.clientWidth / canvas.clientHeight); // half the frame, in world units at the pearl
  const R = phone ? 2.15 : 2.6, C = new THREE.Vector3(-HW + R + (phone ? 0.75 : 0.9), phone ? -0.55 : -0.35, 0), TILT = 0.16;
  const n = items.length, maxVol = Math.max(1, ...items.map((m) => m.volume24hUsd));
  const byVol = items.map((_, i) => i).sort((a, b) => items[b].volume24hUsd - items[a].volume24hUsd);
  const lanes = [5, 3, 1, 0, 2, 4, 6, 7].filter((r) => r < n).map((r) => byVol[r]); // top to bottom: the heavy strands run through the middle
  const rad = items.map((m) => Math.max(0.045, (phone ? 0.3 : 0.37) * Math.sqrt(m.volume24hUsd / maxVol))); // the cross-section is to scale, with a hairline floor
  const GAP = 0.075, bandH = rad.reduce((a, r) => a + 2 * r + GAP, 0);
  const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * x * (x * (6 * x - 15) + 10); };
  const axisZ = new THREE.Vector3(0, 0, 1);
  const curves = []; let yTop = bandH / 2;
  lanes.forEach((i, lane) => {
    const r = rad[i], lat = yTop - r; yTop -= 2 * r + GAP;
    const enter = (phone ? 3.75 : 4.05) - (lane / Math.max(1, n - 1)) * (phone ? 7.7 : 8.1); // evenly spaced where the names are read
    const hug = Math.sqrt(R * R - lat * lat) + r * 0.1, pts = [];
    const xs = C.x - lat * Math.sin(TILT), x1 = HW - (phone ? 2.9 : 2.8), x0 = C.x + (phone ? 1.2 : 1.5); // leaves the pearl's band after x0, is in its own lane by x1
    for (let k = 0; k <= 70; k++) { // in from beyond the right edge
      const x = HW + 2.5 + (xs - HW - 2.5) * (k / 70), u = smooth((x - x0) / (x1 - x0));
      const onBand = C.y + lat * Math.cos(TILT) + (x - xs) * Math.tan(TILT) * (1 - u);
      pts.push(new THREE.Vector3(x, onBand + (enter - C.y - lat * Math.cos(TILT)) * u + Math.sin(x * 0.55 + lane * 0.5) * 0.1 * u, hug * (1 - 0.35 * u)));
    }
    for (let k = 1; k <= 150; k++) { // round the front, over the far side, and out of sight behind the pearl
      const a = (k / 150) * Math.PI * 2 * 0.62, p = new THREE.Vector3(-Math.sin(a) * hug, lat, Math.cos(a) * hug).applyAxisAngle(axisZ, TILT);
      pts.push(p.add(C));
    }
    curves[i] = { curve: new THREE.CatmullRomCurve3(pts), lane };
  });

  // ---------- materials ----------
  const chrome = () => softRim(new THREE.MeshPhysicalMaterial({ vertexColors: true, color: 0xd9d5e0, metalness: 1, roughness: 0.13, clearcoat: 1, clearcoatRoughness: 0.06, envMap: softRoom, envMapIntensity: 1.25, iridescence: 0.12, iridescenceIOR: 1.3 }), 0.62, 0.42);
  // life in the vertex shader: the free part sways, swells run in towards the pearl, a touched strand rings like a string
  const freeA = C.x + 1.5, freeB = HW - 2.8, live = reduce ? 0 : 1;
  const motion = items.map((_, i) => ({ uT: { value: 0 }, uLane: { value: curves[i].lane }, uAmp: { value: (0.045 + 0.13 * rad[i]) * live }, uPluck: { value: new THREE.Vector2() }, amp: 0, at: 0 }));
  const alive = (m, i) => {
    const rim = m.onBeforeCompile, U = motion[i];
    m.onBeforeCompile = (s) => {
      rim(s); s.uniforms.uT = U.uT; s.uniforms.uLane = U.uLane; s.uniforms.uAmp = U.uAmp; s.uniforms.uPluck = U.uPluck;
      const f = (x) => x.toFixed(3);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
        uniform float uT, uLane, uAmp; uniform vec2 uPluck;
        float freeW(float x) { return smoothstep(${f(freeA)}, ${f(freeB)}, x); }
        float swellAt(float u) { float s = fract(u * 4.0 - uT * 0.34 + uLane * 0.37) - 0.5; return s; }`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        { float s = swellAt(uv.x), p = exp(-s * s / 0.017); objectNormal = normalize(objectNormal - vec3(-1.0, 0.0, 0.0) * freeW(position.x) * p * s * uAmp * -20.0); }`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        { float s = swellAt(uv.x), w = freeW(position.x), d = position.x - uPluck.y;
          transformed += normal * exp(-s * s / 0.017) * mix(0.02 * step(0.001, uAmp), uAmp, w);
          transformed.y += w * (${f(live * 0.11)} * sin(position.x * 0.8 + uT * 1.25 + uLane * 0.9) + uPluck.x * exp(-d * d / 2.6)); }`);
    };
    m.customProgramCacheKey = () => 'delta-alive' + live;
    return m;
  };
  const sway = (i, x) => { const w = THREE.MathUtils.smoothstep(x, freeA, freeB), U = motion[i], d = x - U.uPluck.value.y; return w * (live * 0.11 * Math.sin(x * 0.8 + U.uT.value * 1.25 + U.uLane.value * 0.9) + U.uPluck.value.x * Math.exp(-d * d / 2.6)); };
  const pluck = (i, x, a) => { if (reduce) return; motion[i].amp = a; motion[i].at = performance.now(); motion[i].uPluck.value.y = x; };
  const REST = new THREE.Color(0xd9d5e0), HOT = new THREE.Color(0x4a4854);
  const tubes = items.map((m, i) => {
    const geo = new THREE.TubeGeometry(curves[i].curve, 420, rad[i], 20, false);
    { // light falls off as a strand turns round the pearl, so it reads as going behind, not as ending
      const p = geo.attributes.position, c = new Float32Array(p.count * 3).fill(1);
      for (let k = 0; k < p.count; k++) if (p.getX(k) < C.x) c.fill(0.5 + 0.5 * smooth((p.getZ(k) + 0.1) / (R * 0.7)), k * 3, k * 3 + 3);
      geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    }
    const t = new THREE.Mesh(geo, alive(chrome(), i)); t.frustumCulled = false;
    t.userData = { i, curve: curves[i].curve, total: geo.index.count };
    if (!reduce) geo.setDrawRange(0, 0);
    group.add(t);
    return t;
  });
  // hairline strands stay easy to hit: a fatter twin that is never drawn
  const targets = items.map((m, i) => { const t = new THREE.Mesh(new THREE.TubeGeometry(curves[i].curve, 90, Math.max(0.22, rad[i]), 6, false)); t.visible = false; t.userData.i = i; group.add(t); return t; });
  const node = new THREE.Group(); node.position.copy(C); group.add(node);
  const pearl = new THREE.Mesh(new THREE.SphereGeometry(R, 128, 96), new THREE.MeshPhysicalMaterial({ vertexColors: true, color: 0xefe4e6, metalness: 0.85, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.03, sheen: 0.35, sheenColor: 0xf3cdb8, sheenRoughness: 0.5, iridescence: 0.55, iridescenceIOR: 1.3, iridescenceThicknessMinimum: 260, iridescenceThicknessMaximum: 800, envMap: softRoom, envMapIntensity: 1.25 }));
  { // contact shade: the pearl darkens where the winding touches it
    const P = pearl.geometry.attributes.position, c = new Float32Array(P.count * 3);
    for (let k = 0; k < P.count; k++) { const d = Math.abs(P.getY(k) * Math.cos(TILT) - P.getX(k) * Math.sin(TILT)) - bandH / 2 - 0.27; c.fill(d < 0 ? 0.45 : 0.6 + 0.4 * smooth(d / 0.55), k * 3, k * 3 + 3); }
    pearl.geometry.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  node.add(pearl);
  // the second key: one fine copper turn closes the winding on each side
  const copper = softRim(new THREE.MeshPhysicalMaterial({ color: 0xd67a45, metalness: 1, roughness: 0.18, clearcoat: 1, envMap: softRoom, envMapIntensity: 1.35 }), 0.62);
  const locks = [1, -1].map((side) => {
    const lat = side * (bandH / 2 + 0.14), ring = new THREE.Mesh(new THREE.TorusGeometry(Math.sqrt(R * R - lat * lat) + 0.03, 0.13, 28, 240), copper);
    ring.rotation.x = Math.PI / 2;
    const h = new THREE.Group(); h.rotation.z = TILT; ring.position.y = lat; h.add(ring); node.add(h);
    const rho = ring.geometry.parameters.radius, runner = new THREE.Mesh(new THREE.SphereGeometry(phone ? 0.19 : 0.22, 32, 24), copper); // one bead per key, going round for ever
    ring.userData.run = (a) => runner.position.set(Math.sin(a * side) * (rho + 0.06), lat + side * 0.06, Math.cos(a * side) * (rho + 0.06));
    ring.userData.run(side > 0 ? 0.6 : 2.4); h.add(runner); ring.userData.runner = runner;
    return ring;
  });
  const sh = document.createElement('canvas'); sh.width = sh.height = 128;
  { const g = sh.getContext('2d'), r = g.createRadialGradient(64, 64, 4, 64, 64, 64); r.addColorStop(0, 'rgba(40,34,52,.26)'); r.addColorStop(0.55, 'rgba(40,34,52,.1)'); r.addColorStop(1, 'rgba(40,34,52,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); }
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(R * 2.7, R * 0.8), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sh), transparent: true, depthWrite: false }));
  shadow.position.set(0, -R - 0.12, -0.5); node.add(shadow);
  const beadMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.6, roughness: 0.15, clearcoat: 1, envMap: softRoom });
  const beads = [];

  // ---------- labels ----------
  const layer = document.createElement('div');
  layer.className = 'delta-labels'; layer.setAttribute('aria-hidden', 'true'); layer.style.visibility = 'hidden'; // until the first frame has placed them
  canvas.parentElement.append(layer);
  const labels = items.map((m) => { const l = document.createElement('span'); l.textContent = m.label || m.symbol; const v = document.createElement('small'); v.textContent = m.volText || ''; l.append(v); layer.append(l); return l; });
  const nodeLabel = document.createElement('span'); nodeLabel.className = 'node'; nodeLabel.textContent = 'Robinhood Chain'; layer.append(nodeLabel);
  // every name sits on its own strand at the same distance from the edge, so the names read as a column
  const labelAt = curves.map(({ curve }) => { const x = HW - (phone ? 0.5 : 0.9); let u = 0; while (u < 0.5 && curve.getPoint(u).x > x) u += 0.002; return curve.getPoint(u); });
  const v = new THREE.Vector3(), spot = new THREE.Vector3();
  function place(el, p, dy = 0) {
    v.copy(p).applyMatrix4(group.matrixWorld).project(camera);
    el.style.left = ((v.x + 1) / 2) * canvas.clientWidth + 'px';
    el.style.top = ((1 - v.y) / 2) * canvas.clientHeight - dy + 'px';
  }

  let pxPerUnit = 1;
  let drawn = '';
  function resize() { drawn = '';
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.position.set(0, 0, Math.max(HH, HW / camera.aspect) / Math.tan((camera.fov * Math.PI) / 360));
    camera.updateProjectionMatrix();
    pxPerUnit = h / (2 * Math.max(HH, HW / camera.aspect));
  }
  addEventListener('resize', resize);
  resize();

  // ---------- interaction ----------
  const pointer = new THREE.Vector2(9, 9), ray = new THREE.Raycaster();
  let hovered = -1, external = -1, started = 0, last = 0, visible = false, raf = 0;
  const host = canvas.closest('section') || canvas.parentElement;
  host.addEventListener('pointermove', (e) => {
    if (e.target !== canvas) { pointer.set(9, 9); return; }
    const r = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  });
  host.addEventListener('pointerleave', () => pointer.set(9, 9));
  canvas.addEventListener('click', () => { if (hovered >= 0) shield(hovered); });
  function shield(i) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.16, rad[i] * 1.18), 28, 20), beadMat);
    group.add(b);
    beads.push({ b, i, t0: performance.now() });
    if (!raf) raf = requestAnimationFrame(frame);
  }
  const lit = (i) => i === hovered || i === external;
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && !started) started = performance.now();
    if (visible && !raf) raf = requestAnimationFrame(frame);
  }, { threshold: 0.15 }).observe(canvas);

  const ease = (x) => 1 - Math.pow(1 - Math.min(Math.max(x, 0), 1), 3);
  function frame(now) {
    raf = 0;
    if (!visible && !beads.length) return;
    const t = (now - started) / 1000, dt = Math.min(0.1, (now - last) / 1000); last = now; // time-based, so slow phones settle on time too
    if (!reduce) {
      // the pearl is there first; the strands run in and wind on, top lane to bottom
      node.scale.setScalar(Math.max(0.001, ease(t / 0.6)));
      tubes.forEach((m, i) => m.geometry.setDrawRange(0, Math.floor((m.userData.total * smooth((t - 0.25 - curves[i].lane * 0.07) / 1.5)) / 6) * 6));
      locks.forEach((l, k) => { const s = Math.max(0.001, ease((t - 1.9 - k * 0.12) / 0.5)); l.scale.setScalar(s); l.userData.runner.scale.setScalar(s); l.userData.run(t * 0.9 + k * 1.8); });
      motion.forEach((U) => { const a = (now - U.at) / 1000; U.uT.value = t; U.uPluck.value.x = a < 2.5 ? U.amp * Math.exp(-a * 2.4) * Math.sin(a * 17) : 0; });
    }
    const k = 1 - Math.exp(-dt / 0.1);
    tubes.forEach((m, i) => m.material.color.lerp(lit(i) ? HOT : REST, reduce ? 1 : k));
    const px = pointer.x > 5 ? 0 : pointer.x, py = pointer.y > 5 ? 0 : pointer.y, kr = 1 - Math.exp(-dt / 0.3);
    group.rotation.y += (px * 0.13 - group.rotation.y) * kr;
    group.rotation.x += (-py * 0.08 - group.rotation.x) * kr;
    ray.setFromCamera(pointer, camera);
    const hit = pointer.x > 5 ? null : ray.intersectObjects(targets, false)[0], h = hit ? hit.object.userData.i : -1;
    if (h !== hovered) { if (h >= 0) pluck(h, hit.point.x, 0.12 + 0.3 * rad[h]); hovered = h; canvas.style.cursor = h >= 0 ? 'pointer' : ''; onHover?.(h); }
    labels.forEach((l, i) => l.classList.toggle('hot', lit(i)));
    for (let q = beads.length - 1; q >= 0; q--) {
      const B = beads[q], u = (now - B.t0) / 1700;
      if (u < 1) B.b.position.copy(curves[B.i].curve.getPointAt(smooth(u) * 0.8)), (B.b.position.y += sway(B.i, B.b.position.x)); // in along the strand and behind the pearl
      else { group.remove(B.b); beads.splice(q, 1); motion.forEach((_, j) => pluck(j, freeA + 1.6, 0.16)); onShield?.(B.i); } // it lands, and every strand feels it
    }
    const now_ = reduce ? [canvas.width, canvas.height, hovered, external, beads.length, group.rotation.x.toFixed(3), group.rotation.y.toFixed(3)].join() : ''; // reduced motion: draw only what changed
    if (!reduce || beads.length || now_ !== drawn || t < 1) renderer.render(scene, camera); drawn = now_;
    const shown = reduce ? 1 : Math.min(1, Math.max(0, (t - 0.5) / 0.5));
    layer.style.visibility = '';
    labels.forEach((l, i) => { place(l, spot.copy(labelAt[i]).setY(labelAt[i].y + sway(i, labelAt[i].x)), (rad[i] + motion[i].uAmp.value) * pxPerUnit + 4); l.style.opacity = shown; });
    place(nodeLabel, new THREE.Vector3(C.x, C.y + R, 0), 14); nodeLabel.style.opacity = shown;
    if (reduce || t > 2.8) canvas.dataset.settled = '1';
    raf = requestAnimationFrame(frame);
  }
  return { highlight(i) { if (i >= 0 && i !== external) pluck(i, freeB - 1, 0.12 + 0.3 * rad[i]); external = i; }, shield };
}
