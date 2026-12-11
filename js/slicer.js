// Mesh slicing by a plane perpendicular to the screen (normal in XY) + 2D polygon helpers
import * as THREE from '../vendor/three.module.min.js';

class Side {
  constructor() { this.g = new Map(); }
  arr(mi) { let a = this.g.get(mi); if (!a) { a = { p: [], n: [], u: [] }; this.g.set(mi, a); } return a; }
  build() {
    let count = 0; for (const a of this.g.values()) count += a.p.length / 3;
    if (!count) return null;
    const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), uv = new Float32Array(count * 2);
    const geo = new THREE.BufferGeometry();
    let o = 0;
    const keys = [...this.g.keys()].sort((a, b) => a - b);
    for (const mi of keys) {
      const a = this.g.get(mi); const c = a.p.length / 3;
      if (!c) continue;
      pos.set(a.p, o * 3); nrm.set(a.n, o * 3); uv.set(a.u, o * 2);
      geo.addGroup(o, c, mi); o += c;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.computeBoundingSphere();
    return geo;
  }
}

// geo: BufferGeometry (indexed or not) with groups. Plane: nx*x + ny*y = d (z free).
// cap: {index, cx, cy, cz, R} -> returns {a, b} (a: side where nx*x+ny*y-d >= 0)
export function sliceGeometry(geo, nx, ny, d, cap) {
  const P = geo.attributes.position.array, N = geo.attributes.normal.array, U = geo.attributes.uv.array;
  const I = geo.index ? geo.index.array : null;
  const groups = geo.groups.length ? geo.groups : [{ start: 0, count: I ? I.length : P.length / 3, materialIndex: 0 }];
  const A = new Side(), B = new Side();
  const segs = [];
  const dist = new Float32Array(P.length / 3);
  for (let i = 0; i < dist.length; i++) dist[i] = nx * P[i * 3] + ny * P[i * 3 + 1] - d;
  const tmp = { p: [0, 0, 0], n: [0, 0, 0], u: [0, 0] };
  const lerpV = (i, j, t) => {
    const q = {
      p: [P[i * 3] + (P[j * 3] - P[i * 3]) * t, P[i * 3 + 1] + (P[j * 3 + 1] - P[i * 3 + 1]) * t, P[i * 3 + 2] + (P[j * 3 + 2] - P[i * 3 + 2]) * t],
      n: [N[i * 3] + (N[j * 3] - N[i * 3]) * t, N[i * 3 + 1] + (N[j * 3 + 1] - N[i * 3 + 1]) * t, N[i * 3 + 2] + (N[j * 3 + 2] - N[i * 3 + 2]) * t],
      u: [U[i * 2] + (U[j * 2] - U[i * 2]) * t, U[i * 2 + 1] + (U[j * 2 + 1] - U[i * 2 + 1]) * t],
    };
    return q;
  };
  const V = i => ({ p: [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], n: [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]], u: [U[i * 2], U[i * 2 + 1]] });
  const push = (side, mi, a, b, c) => {
    const s = side.arr(mi);
    s.p.push(...a.p, ...b.p, ...c.p); s.n.push(...a.n, ...b.n, ...c.n); s.u.push(...a.u, ...b.u, ...c.u);
  };
  const pushIdx = (side, mi, i0, i1, i2) => {
    const s = side.arr(mi);
    for (const i of [i0, i1, i2]) { s.p.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); s.n.push(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]); s.u.push(U[i * 2], U[i * 2 + 1]); }
  };
  for (const gr of groups) {
    const mi = gr.materialIndex;
    for (let t = gr.start; t < gr.start + gr.count; t += 3) {
      const i0 = I ? I[t] : t, i1 = I ? I[t + 1] : t + 1, i2 = I ? I[t + 2] : t + 2;
      const d0 = dist[i0], d1 = dist[i1], d2 = dist[i2];
      const s0 = d0 >= 0, s1 = d1 >= 0, s2 = d2 >= 0;
      if (s0 && s1 && s2) { pushIdx(A, mi, i0, i1, i2); continue; }
      if (!s0 && !s1 && !s2) { pushIdx(B, mi, i0, i1, i2); continue; }
      // rotate so that 'a' is the lonely vertex
      let a, b, c, da, db, dc;
      if (s0 !== s1 && s0 !== s2) { a = i0; b = i1; c = i2; da = d0; db = d1; dc = d2; }
      else if (s1 !== s0 && s1 !== s2) { a = i1; b = i2; c = i0; da = d1; db = d2; dc = d0; }
      else { a = i2; b = i0; c = i1; da = d2; db = d0; dc = d1; }
      const pab = lerpV(a, b, da / (da - db));
      const pac = lerpV(a, c, da / (da - dc));
      const va = V(a), vb = V(b), vc = V(c);
      const lone = da >= 0 ? A : B, other = da >= 0 ? B : A;
      push(lone, mi, va, pab, pac);
      push(other, mi, pab, vb, vc);
      push(other, mi, pab, vc, pac);
      segs.push(pab.p, pac.p);
    }
  }
  if (cap && segs.length) addCaps(A, B, segs, nx, ny, cap);
  return { a: A.build(), b: B.build() };
}

function addCaps(A, B, segs, nx, ny, cap) {
  // chain segments into loops
  const q = p => Math.round(p[0] * 2000) + ',' + Math.round(p[1] * 2000) + ',' + Math.round(p[2] * 2000);
  const adj = new Map();
  const n = segs.length / 2;
  const used = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    for (const k of [q(segs[i * 2]), q(segs[i * 2 + 1])]) { let l = adj.get(k); if (!l) adj.set(k, l = []); l.push(i); }
  }
  const loops = [];
  for (let s = 0; s < n; s++) {
    if (used[s]) continue;
    used[s] = 1;
    const loop = [segs[s * 2], segs[s * 2 + 1]];
    let endK = q(segs[s * 2 + 1]); const startK = q(segs[s * 2]);
    for (let guard = 0; guard < n; guard++) {
      if (endK === startK) break;
      const l = adj.get(endK) || [];
      let nxt = -1;
      for (const j of l) if (!used[j]) { nxt = j; break; }
      if (nxt < 0) break;
      used[nxt] = 1;
      const a = segs[nxt * 2], b = segs[nxt * 2 + 1];
      if (q(a) === endK) { loop.push(b); endK = q(b); } else { loop.push(a); endK = q(a); }
    }
    if (loop.length >= 3) loops.push(loop);
  }
  if (!loops.length) return;
  const tx = -ny, ty = nx; // in-plane axis
  const to2 = p => new THREE.Vector2(p[0] * tx + p[1] * ty, p[2]);
  const polys = loops.map(l => {
    const pts = l.map(to2);
    if (pts.length > 3 && pts[0].distanceToSquared(pts[pts.length - 1]) < 1e-8) { pts.pop(); l.pop(); }
    return { l, pts, area: Math.abs(THREE.ShapeUtils.area(pts)) };
  }).filter(p => p.area > 1e-6).sort((a, b) => b.area - a.area);
  // nesting: a loop inside a larger one is a hole
  for (let i = 0; i < polys.length; i++) {
    polys[i].holes = [];
    for (let j = 0; j < i; j++) {
      if (!polys[j].hole && inPoly(polys[i].pts[0], polys[j].pts)) { polys[i].hole = true; polys[j].holes.push(polys[i]); break; }
    }
  }
  const ct = cap.cx * tx + cap.cy * ty, cz = cap.cz, R = cap.R || 1;
  const uvOf = (u, v) => [0.5 + (u - ct) / (2 * R), 0.5 + (v - cz) / (2 * R)];
  for (const poly of polys) {
    if (poly.hole) continue;
    let contour = poly.pts, holes = poly.holes.map(h => h.pts);
    const all3 = poly.l.concat(...poly.holes.map(h => h.l));
    let faces;
    try { faces = THREE.ShapeUtils.triangulateShape(contour, holes); } catch (e) { faces = []; }
    if (!faces.length) continue;
    const allPts = contour.concat(...holes);
    const sa = A.arr(cap.index), sb = B.arr(cap.index);
    for (const f of faces) {
      const p0 = all3[f[0]], p1 = all3[f[1]], p2 = all3[f[2]];
      // winding: normal of (p0,p1,p2)
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz;
      const facing = cx * nx + cy * ny; // >0 means normal along +n
      const tri = [p0, p1, p2].map((p, k) => ({ p, uv: uvOf(allPts[f[k]].x, allPts[f[k]].y) }));
      const fw = facing > 0 ? tri : [tri[0], tri[2], tri[1]]; // faces +n
      const bw = [fw[0], fw[2], fw[1]];                      // faces -n
      // side A (dist>=0) cap faces -n ; side B cap faces +n
      for (const v of bw) { sa.p.push(...v.p); sa.n.push(-nx, -ny, 0); sa.u.push(...v.uv); }
      for (const v of fw) { sb.p.push(...v.p); sb.n.push(nx, ny, 0); sb.u.push(...v.uv); }
    }
  }
}

function inPoly(p, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

// ---------- 2D polygons: arrays of [x,y] ----------
export function clipHalf(poly, nx, ny, d, keepPos) {
  const out = [];
  const s = keepPos ? 1 : -1;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = s * (nx * a[0] + ny * a[1] - d), db = s * (nx * b[0] + ny * b[1] - d);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

export function polyArea(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; }
  return a / 2;
}

export function hull2D(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 1e-12) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 1e-12) up.pop(); up.push(q); }
  up.pop(); lo.pop();
  return lo.concat(up); // CCW
}

// reduce a convex polygon to at most max vertices (drop vertex with smallest triangle area)
export function simplify(poly, max) {
  const p = poly.slice();
  const tri = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  // remove near-duplicate points
  for (let i = p.length - 1; i >= 0 && p.length > 3; i--) {
    const a = p[i], b = p[(i + 1) % p.length];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.012) p.splice(i, 1);
  }
  while (p.length > max) {
    let best = 0, bv = Infinity;
    for (let i = 0; i < p.length; i++) {
      const v = tri(p[(i - 1 + p.length) % p.length], p[i], p[(i + 1) % p.length]);
      if (v < bv) { bv = v; best = i; }
    }
    p.splice(best, 1);
  }
  return p;
}

// segment (ax,ay)-(bx,by) vs convex/any polygon: returns true if intersecting or contained
export function segHitsPoly(ax, ay, bx, by, poly) {
  if (pointInPoly2(ax, ay, poly) || pointInPoly2(bx, by, poly)) return true;
  for (let i = 0; i < poly.length; i++) {
    const c = poly[i], d = poly[(i + 1) % poly.length];
    if (segX(ax, ay, bx, by, c[0], c[1], d[0], d[1]) !== null) return true;
  }
  return false;
}
export function pointInPoly2(x, y, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
// returns t along first segment or null
export function segX(ax, ay, bx, by, cx, cy, dx, dy) {
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / den;
  const u = ((cx - ax) * ry - (cy - ay) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}
