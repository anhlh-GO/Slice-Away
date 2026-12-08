// Unity ParticleSystem player: replays the original P_VFX_* prefabs (exported by tools/exvfx.py)
// Simulates in Unity space (x, y, z) and renders instanced billboards in the three.js scene (z flipped).
import * as THREE from '../vendor/three.module.min.js';

const UNITY_GRAVITY = -15;
const MAX = 6000;
const rnd = Math.random;
const lerp = (a, b, t) => a + (b - a) * t;

// ---------- curves ----------
function curve(keys, t) {
  if (!keys || !keys.length) return 1;
  if (t <= keys[0][0]) return keys[0][1];
  const n = keys.length;
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  for (let i = 0; i < n - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (t <= b[0]) {
      const dt = b[0] - a[0]; if (dt <= 0) return b[1];
      if (!isFinite(a[3]) || !isFinite(b[2])) return a[1];
      const s = (t - a[0]) / dt, s2 = s * s, s3 = s2 * s;
      return (2 * s3 - 3 * s2 + 1) * a[1] + (s3 - 2 * s2 + s) * dt * a[3] + (-2 * s3 + 3 * s2) * b[1] + (s3 - s2) * dt * b[2];
    }
  }
  return keys[n - 1][1];
}
// MinMaxCurve: r is the per-particle random (0..1)
function ev(c, t, r) {
  if (!c) return 0;
  switch (c.m) {
    case 0: return c.s;
    case 1: return c.s * curve(c.c, t);
    case 2: return lerp(c.s * curve(c.c2, t), c.s * curve(c.c, t), r);
    case 3: return lerp(c.n, c.s, r);
  }
  return c.s;
}
function gradient(g, t, out) {
  const cs = g.c, as = g.a;
  if (!cs.length) { out[0] = out[1] = out[2] = 1; }
  else if (t <= cs[0][0]) { out[0] = cs[0][1]; out[1] = cs[0][2]; out[2] = cs[0][3]; }
  else if (t >= cs[cs.length - 1][0]) { const k = cs[cs.length - 1]; out[0] = k[1]; out[1] = k[2]; out[2] = k[3]; }
  else for (let i = 0; i < cs.length - 1; i++) {
    const a = cs[i], b = cs[i + 1];
    if (t <= b[0]) {
      const k = g.f === 1 ? 1 : (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
      const src = g.f === 1 ? b : null;
      if (src) { out[0] = src[1]; out[1] = src[2]; out[2] = src[3]; }
      else { out[0] = lerp(a[1], b[1], k); out[1] = lerp(a[2], b[2], k); out[2] = lerp(a[3], b[3], k); }
      break;
    }
  }
  if (!as.length) out[3] = 1;
  else if (t <= as[0][0]) out[3] = as[0][1];
  else if (t >= as[as.length - 1][0]) out[3] = as[as.length - 1][1];
  else for (let i = 0; i < as.length - 1; i++) {
    const a = as[i], b = as[i + 1];
    if (t <= b[0]) { out[3] = g.f === 1 ? b[1] : lerp(a[1], b[1], (t - a[0]) / Math.max(1e-6, b[0] - a[0])); break; }
  }
  return out;
}
const _c1 = [0, 0, 0, 0], _c2 = [0, 0, 0, 0];
function evColor(c, t, r, out) {
  switch (c.m) {
    case 0: out[0] = c.c[0]; out[1] = c.c[1]; out[2] = c.c[2]; out[3] = c.c[3]; break;
    case 1: gradient(c.g, t, out); break;
    case 2: for (let i = 0; i < 4; i++) out[i] = lerp(c.c2[i], c.c[i], r); break;
    case 3: gradient(c.g2, t, _c1); gradient(c.g, t, _c2); for (let i = 0; i < 4; i++) out[i] = lerp(_c1[i], _c2[i], r); break;
    case 4: gradient(c.g, r, out); break;
    default: out[0] = out[1] = out[2] = out[3] = 1;
  }
  return out;
}

// ---------- quaternion helpers (Unity space) ----------
function qrot(q, v, out = [0, 0, 0]) {
  const [x, y, z, w] = q, vx = v[0], vy = v[1], vz = v[2];
  const ix = w * vx + y * vz - z * vy, iy = w * vy + z * vx - x * vz, iz = w * vz + x * vy - y * vx, iw = -x * vx - y * vy - z * vz;
  out[0] = ix * w - iw * x - iy * z + iz * y;
  out[1] = iy * w - iw * y - iz * x + ix * z;
  out[2] = iz * w - iw * z - ix * y + iy * x;
  return out;
}
function qmul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}
function qeuler(e) { // Unity euler degrees (ZXY order)
  const d = Math.PI / 360;
  const cx = Math.cos(e[0] * d), sx = Math.sin(e[0] * d), cy = Math.cos(e[1] * d), sy = Math.sin(e[1] * d), cz = Math.cos(e[2] * d), sz = Math.sin(e[2] * d);
  const qx = [sx, 0, 0, cx], qy = [0, sy, 0, cy], qz = [0, 0, sz, cz];
  return qmul(qmul(qy, qx), qz);
}
const qz = a => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];

// ---------- shapes ----------
function randInSphere() { let x, y, z; do { x = rnd() * 2 - 1; y = rnd() * 2 - 1; z = rnd() * 2 - 1; } while (x * x + y * y + z * z > 1 || x * x + y * y + z * z < 1e-6); return [x, y, z]; }
function unit(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function arcAngle(sh) { return rnd() * (sh.arc || 360) * Math.PI / 180; }
function emitShape(sh) {
  // returns [pos, dir] in shape-local space (Unity)
  if (!sh) return [[0, 0, 0], [0, 0, 1]];
  const R = sh.radius || 0, th = sh.thick ?? 1;
  let p, d;
  switch (sh.type) {
    case 0: case 1: { // sphere
      const u = unit(randInSphere()); const r = R * (th === 0 ? 1 : lerp(1, Math.cbrt(rnd()), th));
      p = [u[0] * r, u[1] * r, u[2] * r]; d = u; break;
    }
    case 2: case 3: { // hemisphere (+z)
      const u = unit(randInSphere()); u[2] = Math.abs(u[2]); const r = R * (th === 0 ? 1 : lerp(1, Math.cbrt(rnd()), th));
      p = [u[0] * r, u[1] * r, u[2] * r]; d = u; break;
    }
    case 4: case 7: case 8: case 9: { // cone along +z
      const a = arcAngle(sh), f = th === 0 ? 1 : lerp(1, Math.sqrt(rnd()), th);
      const ang = (sh.angle || 0) * Math.PI / 180;
      const ca = Math.cos(a), sa = Math.sin(a);
      p = [ca * R * f, sa * R * f, 0];
      const tilt = R > 1e-4 ? ang * f : ang * Math.sqrt(rnd());
      d = [ca * Math.sin(tilt), sa * Math.sin(tilt), Math.cos(tilt)];
      if (sh.type === 8 || sh.type === 9) { const l = rnd() * (sh.len || 0); p = [p[0] + d[0] * l, p[1] + d[1] * l, d[2] * l]; }
      break;
    }
    case 5: case 15: case 16: { // box
      p = [(rnd() - 0.5), (rnd() - 0.5), (rnd() - 0.5)]; d = [0, 0, 1]; break;
    }
    case 10: case 11: { // circle in XY
      const a = arcAngle(sh), f = sh.type === 11 ? 1 : (th === 0 ? 1 : lerp(1, Math.sqrt(rnd()), th));
      p = [Math.cos(a) * R * f, Math.sin(a) * R * f, 0]; d = [Math.cos(a), Math.sin(a), 0]; break;
    }
    case 12: { // single sided edge along X
      p = [(rnd() * 2 - 1) * R, 0, 0]; d = [0, 1, 0]; break;
    }
    case 17: { // donut
      const a = arcAngle(sh), b = rnd() * Math.PI * 2, r2 = (sh.donut || 0.2) * (th === 0 ? 1 : lerp(1, Math.sqrt(rnd()), th));
      const c = [Math.cos(a) * R, Math.sin(a) * R, 0];
      const n = [Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)];
      p = [c[0] + n[0] * r2, c[1] + n[1] * r2, n[2] * r2]; d = n; break;
    }
    case 18: { p = [rnd() - 0.5, rnd() - 0.5, 0]; d = [0, 0, 1]; break; }
    default: { const u = unit(randInSphere()); p = [u[0] * R, u[1] * R, u[2] * R]; d = u; }
  }
  if (sh.sph > 0) { const s = unit(p); d = unit([lerp(d[0], s[0], sh.sph), lerp(d[1], s[1], sh.sph), lerp(d[2], s[2], sh.sph)]); }
  if (sh.rdir > 0) { const s = unit(randInSphere()); d = unit([lerp(d[0], s[0], sh.rdir), lerp(d[1], s[1], sh.rdir), lerp(d[2], s[2], sh.rdir)]); }
  // shape transform
  const sc = sh.scl || [1, 1, 1];
  p = [p[0] * sc[0], p[1] * sc[1], p[2] * sc[2]];
  if (sh.type === 5 || sh.type === 15 || sh.type === 16) { /* box already unit, scaled */ }
  if (sh.rot && (sh.rot[0] || sh.rot[1] || sh.rot[2])) { const q = qeuler(sh.rot); p = qrot(q, p); d = qrot(q, d); }
  if (sh.pos) { p[0] += sh.pos[0]; p[1] += sh.pos[1]; p[2] += sh.pos[2]; }
  return [p, d];
}

// ---------- renderer ----------
const VS = `
attribute vec3 iPos; attribute vec2 iSize; attribute float iRot; attribute vec4 iCol; attribute vec4 iUV; attribute vec2 iDir;
varying vec2 vUv; varying vec4 vCol;
void main() {
  vec2 p = position.xy;
  vec2 q;
  if (iDir.x != 0.0 || iDir.y != 0.0) {
    vec2 d = iDir, n = vec2(-d.y, d.x);
    q = d * ((p.x - 0.5) * iSize.x) + n * (p.y * iSize.y);
  } else {
    float c = cos(iRot), s = sin(iRot);
    q = vec2(c * p.x * iSize.x - s * p.y * iSize.y, s * p.x * iSize.x + c * p.y * iSize.y);
  }
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  mv.xy += q;
  gl_Position = projectionMatrix * mv;
  vUv = vec2(iUV.x + (p.x + 0.5) * iUV.z, iUV.y + (0.5 - p.y) * iUV.w);
  vCol = vec4(pow(max(iCol.rgb, vec3(0.0)), vec3(2.2)), iCol.a);
}`;
const FS = `
uniform sampler2D map; varying vec2 vUv; varying vec4 vCol;
void main() {
  vec4 t = texture2D(map, vUv);
  vec4 c = t * vCol;
  if (c.a < 0.004) discard;
  gl_FragColor = c;
  #include <colorspace_fragment>
}`;

class Batch {
  constructor(tex, blending) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
    this.pos = mk(3); this.size = mk(2); this.rot = mk(1); this.col = mk(4); this.uv = mk(4); this.dir = mk(2);
    g.setAttribute('iPos', this.pos); g.setAttribute('iSize', this.size); g.setAttribute('iRot', this.rot);
    g.setAttribute('iCol', this.col); g.setAttribute('iUV', this.uv); g.setAttribute('iDir', this.dir);
    g.instanceCount = 0;
    const m = new THREE.ShaderMaterial({ uniforms: { map: { value: tex } }, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, depthTest: true, blending });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 10;
    this.g = g; this.n = 0;
  }
  begin() { this.n = 0; }
  push(x, y, z, w, h, r, c, uv, dx, dy) {
    if (this.n >= MAX) return;
    const i = this.n++;
    this.pos.array.set([x, y, z], i * 3); this.size.array[i * 2] = w; this.size.array[i * 2 + 1] = h; this.rot.array[i] = r;
    this.col.array.set(c, i * 4); this.uv.array.set(uv, i * 4); this.dir.array[i * 2] = dx; this.dir.array[i * 2 + 1] = dy;
  }
  end() {
    this.g.instanceCount = this.n;
    for (const a of [this.pos, this.size, this.rot, this.col, this.uv, this.dir]) { a.needsUpdate = true; a.clearUpdateRanges?.(); a.addUpdateRange?.(0, this.n * a.itemSize); }
  }
}

// ---------- system instance ----------
class Emitter {
  constructor(vfx, def, root, opts) {
    this.vfx = vfx; this.d = def; this.root = root; this.opts = opts;
    // world transform of this system = root * local
    const sc = root.scale;
    const lp = def.pos || [0, 0, 0];
    const rp = qrot(root.rot, [lp[0] * sc, lp[1] * sc, lp[2] * sc]);
    this.wpos = [root.pos[0] + rp[0], root.pos[1] + rp[1], root.pos[2] + rp[2]];
    this.wrot = qmul(root.rot, def.rot || [0, 0, 0, 1]);
    const s = def.scl || [1, 1, 1];
    this.wscl = [s[0] * sc, s[1] * sc, s[2] * sc];
    this.t = -ev(def.delay, 0, rnd());
    this.dur = def.dur || 1;
    this.emitAcc = 0;
    this.burstDone = (def.bursts || []).map(() => 0);
    this.parts = [];
    this.done = false;
    this.sprites = (def.uv && def.uv.sprites) ? def.uv.sprites.map(n => vfx.atlas.get(n)).filter(Boolean) : null;
    const mat = def.render && def.render.mat;
    this.tex = (mat && mat.tex && vfx.atlas.get(mat.tex)) || vfx.atlas.get('sp_particle_sphere') || vfx.atlas.get('Default_Particle');
    this.mcol = mat ? mat.color : [1, 1, 1, 1];
    this.additive = mat && mat.blend === 'add';
    this.order = (def.render?.order || 0) * 1000 + (opts.index || 0);
    this.maxN = def.max || 1000;
  }
  emit(n, at, inheritColor) {
    const d = this.d;
    for (let k = 0; k < n && this.parts.length < this.maxN; k++) {
      const [lp0, ld] = emitShape(d.shape);
      const sc = this.wscl;
      let lp = [lp0[0] * sc[0], lp0[1] * sc[1], lp0[2] * sc[2]];
      const wp = qrot(this.wrot, lp), wd = qrot(this.wrot, ld);
      const nt = Math.max(0, Math.min(1, this.t / this.dur));
      const r = () => rnd();
      const life = Math.max(0.01, ev(d.life, nt, r()));
      const spd = ev(d.speed, nt, r());
      const base = at || this.wpos;
      const p = {
        x: base[0] + (at ? 0 : wp[0]), y: base[1] + (at ? 0 : wp[1]), z: base[2] + (at ? 0 : wp[2]),
        vx: wd[0] * spd, vy: wd[1] * spd, vz: wd[2] * spd,
        age: 0, life,
        size: ev(d.size, nt, r()) * (this.root.scale), sizeY: d.size3D && d.sizeY ? ev(d.sizeY, nt, r()) * this.root.scale : 0,
        rot: ev(d.rot0, nt, r()) * (d.flipRot && rnd() < d.flipRot ? -1 : 1),
        col: evColor(d.color, nt, r(), [0, 0, 0, 0]),
        grav: ev(d.grav, nt, r()),
        rs: [r(), r(), r(), r(), r(), r(), r(), r()],
        ph: rnd() * 100,
      };
      if (inheritColor) for (let i = 0; i < 4; i++) p.col[i] *= inheritColor[i];
      if (this.opts.color) for (let i = 0; i < 3; i++) p.col[i] *= this.opts.color[i];
      if (this.sprites && this.sprites.length) {
        const uv = d.uv;
        const f0 = uv.fot && uv.fot.m === 3 ? ev(uv.fot, 0, p.rs[6]) : ev(uv.start, 0, p.rs[6]) / Math.max(1, this.sprites.length);
        p.frame = Math.min(this.sprites.length - 1, Math.floor(f0 * this.sprites.length));
      }
      this.parts.push(p);
    }
  }
  update(dt) {
    const d = this.d;
    const prevT = this.t;
    this.t += dt * (d.sim || 1);
    if (this.t >= 0 && !this.stopped) {
      const tEnd = this.dur;
      // bursts
      (d.bursts || []).forEach((b, i) => {
        const cyc = b.cyc || 1;
        while (this.burstDone[i] < cyc) {
          const bt = b.t + this.burstDone[i] * (b.int || 0.01);
          if (this.t < bt) break;
          this.burstDone[i]++;
          if (rnd() <= (b.p ?? 1)) this.emit(Math.round(ev(b.n, bt / tEnd, rnd())) * (this.opts.countMul || 1));
        }
      });
      // rate over time
      if (d.rate && this.t <= tEnd) {
        const rate = ev(d.rate, Math.max(0, this.t) / tEnd, rnd()) * (this.opts.countMul || 1);
        this.emitAcc += rate * Math.min(dt, this.t - Math.max(0, prevT) + 1e-9);
        const n = Math.floor(this.emitAcc); this.emitAcc -= n;
        if (n > 0) this.emit(n);
      }
      if (this.t > tEnd) this.stopped = true;
    }
    // simulate
    const g = UNITY_GRAVITY;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.parts.splice(i, 1);
        for (const s of d.sub || []) if (s.type === 2 && rnd() <= (s.p ?? 1)) this.vfx.spawnSub(this, s, [p.x, p.y, p.z], (s.props & 1) ? p.col : null);
        continue;
      }
      const t = p.age / p.life;
      p.vy += g * p.grav * dt;
      if (d.force) {
        const f = [ev(d.force.x, t, p.rs[0]), ev(d.force.y, t, p.rs[1]), ev(d.force.z, t, p.rs[2])];
        const w = d.force.world ? f : qrot(this.wrot, f);
        p.vx += w[0] * dt; p.vy += w[1] * dt; p.vz += w[2] * dt;
      }
      if (d.limit) {
        const L = d.limit;
        const sp = Math.hypot(p.vx, p.vy, p.vz);
        const mag = ev(L.mag, t, p.rs[3]);
        if (!L.sep && sp > mag && sp > 0) {
          const k = (sp - (sp - mag) * Math.min(1, (L.damp || 0) * dt * 60)) / sp;
          p.vx *= k; p.vy *= k; p.vz *= k;
        }
        if (L.drag) {
          let dr = ev(L.drag, t, p.rs[4]);
          if (L.dragSize) dr *= p.size; if (L.dragVel) dr *= sp;
          const k = Math.max(0, 1 - dr * dt); p.vx *= k; p.vy *= k; p.vz *= k;
        }
      }
      let ox = 0, oy = 0, oz = 0, mod = 1;
      if (d.velOL) {
        const V = d.velOL;
        const v = [ev(V.x, t, p.rs[0]), ev(V.y, t, p.rs[1]), ev(V.z, t, p.rs[2])];
        const w = V.world ? v : qrot(this.wrot, v);
        ox = w[0]; oy = w[1]; oz = w[2];
        if (V.radial) {
          const rad = ev(V.radial, t, p.rs[5]);
          if (rad) { const dx = p.x - this.wpos[0], dy = p.y - this.wpos[1], dz = p.z - this.wpos[2], l = Math.hypot(dx, dy, dz) || 1; ox += dx / l * rad; oy += dy / l * rad; oz += dz / l * rad; }
        }
        if (V.mod) mod = ev(V.mod, t, p.rs[5]);
      }
      if (d.noise) {
        const s = ev(d.noise.str, t, p.rs[6]) * (d.noise.pos ? ev(d.noise.pos, t, 0) : 1);
        const f = (d.noise.freq || 0.5) * 6;
        ox += Math.sin(p.ph + p.age * f) * s; oy += Math.cos(p.ph * 1.3 + p.age * f * 1.1) * s;
      }
      p.x += (p.vx + ox) * mod * dt; p.y += (p.vy + oy) * mod * dt; p.z += (p.vz + oz) * mod * dt;
      p.cvx = (p.vx + ox) * mod; p.cvy = (p.vy + oy) * mod;
      if (d.rotOL) p.rot += ev(d.rotOL, t, p.rs[7]) * dt;
      if (d.coll && d.coll.type === 0 && this.opts.floorY !== undefined && p.y < this.opts.floorY) {
        p.y = this.opts.floorY; p.vy = -p.vy * ev(d.coll.bounce, t, 0.5); p.vx *= 1 - ev(d.coll.damp, t, 0.5);
      }
    }
    if (this.stopped && !this.parts.length) this.done = true;
  }
  draw(vfx) {
    const d = this.d, R = d.render || {};
    const batch = this.additive ? vfx.add : vfx.alpha;
    const c = [0, 0, 0, 0];
    const stretched = R.mode === 1;
    for (const p of this.parts) {
      const t = p.age / p.life;
      let sz = p.size, szy = p.sizeY || p.size;
      if (d.sizeOL) { const k = ev(d.sizeOL, t, p.rs[2]); sz *= k; szy *= d.sizeOLy ? ev(d.sizeOLy, t, p.rs[2]) : k; }
      if (sz <= 0.0005) continue;
      c[0] = p.col[0] * this.mcol[0]; c[1] = p.col[1] * this.mcol[1]; c[2] = p.col[2] * this.mcol[2]; c[3] = p.col[3] * this.mcol[3];
      if (d.colorOL) { evColor(d.colorOL, t, p.rs[1], _c1); c[0] *= _c1[0]; c[1] *= _c1[1]; c[2] *= _c1[2]; c[3] *= _c1[3]; }
      if (c[3] <= 0.003) continue;
      let tex = this.tex;
      if (this.sprites && this.sprites.length) {
        let f = p.frame ?? 0;
        const uv = d.uv;
        if (uv.fot && uv.fot.m !== 3 && this.sprites.length > 1) {
          const k = (ev(uv.fot, (t * (uv.cyc || 1)) % 1, p.rs[6]));
          f = Math.min(this.sprites.length - 1, Math.max(0, Math.floor(k * this.sprites.length)));
        }
        tex = this.sprites[f] || tex;
      }
      if (!tex) continue;
      const asp = tex.w / tex.h;
      let w = sz, h = szy;
      if (asp > 1) h /= asp; else w *= asp;
      if (stretched) {
        const vx = p.cvx || 0, vy = p.cvy || 0, sp = Math.hypot(vx, vy);
        const len = sz * (R.len || 2) + sp * (R.vel || 0);
        if (sp > 1e-4) { batch.push(p.x, p.y, -p.z, len, sz, 0, c, tex.uv, vx / sp, vy / sp); continue; }
      }
      batch.push(p.x, p.y, -p.z, w, h, -p.rot, c, tex.uv, 0, 0);
    }
  }
}

// ---------- atlas ----------
class Atlas {
  constructor() {
    this.size = 2048;
    this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = this.size;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.flipY = false; this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.generateMipmaps = true; this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.map = new Map(); this.x = 2; this.y = 2; this.rowH = 0;
  }
  add(name, img) {
    if (this.map.has(name)) return;
    const w = img.width, h = img.height;
    if (this.x + w + 2 > this.size) { this.x = 2; this.y += this.rowH + 2; this.rowH = 0; }
    if (this.y + h > this.size) { console.warn('atlas full', name); return; }
    this.ctx.drawImage(img, this.x, this.y);
    const S = this.size, i = 0.5;
    this.map.set(name, { w, h, uv: [(this.x + i) / S, (this.y + i) / S, (w - 2 * i) / S, (h - 2 * i) / S] });
    this.x += w + 2; this.rowH = Math.max(this.rowH, h);
    this.tex.needsUpdate = true;
  }
  get(n) { return this.map.get(n); }
}

export class VFX {
  constructor(scene) {
    this.atlas = new Atlas();
    this.alpha = new Batch(this.atlas.tex, THREE.NormalBlending);
    this.add = new Batch(this.atlas.tex, THREE.AdditiveBlending);
    this.add.mesh.renderOrder = 11;
    scene.add(this.alpha.mesh); scene.add(this.add.mesh);
    this.defs = new Map(); this.loading = new Map();
    this.emitters = [];
    this.items = {};
  }
  async init() {
    this.items = await fetch('data/vfx/_items.json').then(r => r.json()).catch(() => ({}));
  }
  async load(name) {
    if (!name) return null;
    if (this.defs.has(name)) return this.defs.get(name);
    if (!this.loading.has(name)) {
      this.loading.set(name, (async () => {
        const def = await fetch(`data/vfx/${name}.json`).then(r => r.json());
        const names = new Set();
        for (const s of def) {
          if (s.render?.mat?.tex) names.add(s.render.mat.tex);
          for (const n of s.uv?.sprites || []) if (n) names.add(n);
        }
        names.add('sp_particle_sphere');
        await Promise.all([...names].filter(n => !this.atlas.get(n)).map(n => new Promise(res => {
          const im = new Image(); im.onload = () => { this.atlas.add(n, im); res(); }; im.onerror = res; im.src = `assets/vfx/${n}.png`;
        })));
        this.defs.set(name, def);
        return def;
      })());
    }
    return this.loading.get(name);
  }
  preloadItem(key) {
    const m = this.items[key]; if (!m) return;
    for (const k of ['slice', 'grind', 'brk', 'wall', 'gsplash']) if (m[k]) this.load(m[k]);
  }
  // play a prefab at Unity-space position; opts: angle (rad about z), scale, color (rgb multiplier), countMul
  play(name, x, y, z = 0, opts = {}) {
    const def = this.defs.get(name);
    if (!def) { this.load(name); return false; }
    const root = { pos: [x, y, z], rot: opts.angle ? qz(opts.angle) : [0, 0, 0, 1], scale: opts.scale || 1 };
    def.forEach((s, i) => {
      if (!s.on || s.isSub) return;
      const e = new Emitter(this, s, root, { ...opts, index: i });
      e.lib = def;
      this.emitters.push(e);
    });
    return true;
  }
  spawnSub(parent, s, at, inheritColor) {
    const src = parent.lib && parent.lib[s.i];
    if (!src) return;
    const opts = { ...parent.opts, index: (parent.opts.index || 0) + 0.5 };
    if (inheritColor) opts.color = [inheritColor[0], inheritColor[1], inheritColor[2]];
    const e = new Emitter(this, src, { pos: at, rot: parent.root.rot, scale: parent.root.scale }, opts);
    e.wpos = at.slice(); e.wrot = parent.wrot; e.lib = parent.lib;
    this.emitters.push(e);
  }
  update(dt) {
    dt = Math.min(dt, 0.05);
    for (const e of this.emitters) e.update(dt);
    this.emitters = this.emitters.filter(e => !e.done);
    this.alpha.begin(); this.add.begin();
    const sorted = this.emitters.slice().sort((a, b) => a.order - b.order);
    for (const e of sorted) e.draw(this);
    this.alpha.end(); this.add.end();
  }
  clear() { this.emitters = []; }
  get count() { let n = 0; for (const e of this.emitters) n += e.parts.length; return n; }
}
