// A tube whose centre line moves every frame. One buffer, rewritten in place: no new geometry per frame, so nothing piles up in memory.
import * as THREE from 'three';
export class LiveTube extends THREE.Mesh {
  constructor(material, segs, sides = 18) {
    const g = new THREE.BufferGeometry(), n = (segs + 1) * (sides + 1), idx = new Uint32Array(segs * sides * 6); let o = 0;
    for (let j = 1; j <= segs; j++) for (let i = 1; i <= sides; i++) { const w = sides + 1, a = w * (j - 1) + i - 1, b = w * j + i - 1, c = w * j + i, d = w * (j - 1) + i; idx.set([a, b, d, b, c, d], o); o += 6; }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    for (const k of ['position', 'normal']) { const a = new THREE.BufferAttribute(new Float32Array(n * 3), 3); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); }
    super(g, material); this.frustumCulled = false; this.segs = segs; this.sides = sides; this.pts = new Float64Array((segs + 1) * 3);
    this.ring = Array.from({ length: sides + 1 }, (_, i) => [-Math.cos((i / sides) * Math.PI * 2), Math.sin((i / sides) * Math.PI * 2)]);
  }
  // at(u, out) gives the centre line for u in 0..1
  update(at, radius) {
    const { segs, sides, pts, ring } = this, P = this.geometry.attributes.position, N = this.geometry.attributes.normal, pa = P.array, na = N.array, v = LiveTube.v;
    for (let j = 0; j <= segs; j++) { at(j / segs, v); pts[j * 3] = v.x; pts[j * 3 + 1] = v.y; pts[j * 3 + 2] = v.z; }
    let nx = 0, ny = 0, nz = 1, o = 0;
    for (let j = 0; j <= segs; j++) {
      const a = Math.max(0, j - 1) * 3, b = Math.min(segs, j + 1) * 3;
      let tx = pts[b] - pts[a], ty = pts[b + 1] - pts[a + 1], tz = pts[b + 2] - pts[a + 2], l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
      let d = nx * tx + ny * ty + nz * tz; nx -= d * tx; ny -= d * ty; nz -= d * tz; l = Math.hypot(nx, ny, nz);
      if (l < 1e-4) { nx = -ty; ny = tx; nz = 0; l = Math.hypot(nx, ny) || 1; } nx /= l; ny /= l; nz /= l;
      const bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
      for (let i = 0; i <= sides; i++, o += 3) { const [c, s] = ring[i], x = c * nx + s * bx, y = c * ny + s * by, z = c * nz + s * bz; na[o] = x; na[o + 1] = y; na[o + 2] = z; pa[o] = pts[j * 3] + x * radius; pa[o + 1] = pts[j * 3 + 1] + y * radius; pa[o + 2] = pts[j * 3 + 2] + z * radius; }
    }
    P.needsUpdate = N.needsUpdate = true;
  }
}
LiveTube.v = new THREE.Vector3();
