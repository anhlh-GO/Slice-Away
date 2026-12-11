const U = p => p; // resource paths are served as is here
// 2D overlay effects drawn on top of the WebGL canvas, using the game's particle sprites
const imgs = new Map();
export function img(name) {
  let i = imgs.get(name);
  if (!i) { i = new Image(); i.src = U(`assets/ui/${name}.webp`); imgs.set(name, i); }
  return i;
}
const BLADE_LIFE = 0.13;
const tints = new Map();
function tinted(name, rgb) {
  const key = name + '|' + rgb.map(v => Math.round(v * 20)).join(',');
  let c = tints.get(key);
  if (c) return c;
  const im = img(name);
  if (!im.complete || !im.naturalWidth) return null;
  c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
  const x = c.getContext('2d');
  x.drawImage(im, 0, 0);
  x.globalCompositeOperation = 'source-atop';
  x.fillStyle = `rgb(${rgb[0] * 255 | 0},${rgb[1] * 255 | 0},${rgb[2] * 255 | 0})`;
  x.globalAlpha = 0.85; x.fillRect(0, 0, c.width, c.height);
  tints.set(key, c);
  return c;
}
const R = (a, b) => a + Math.random() * (b - a);
const pick = a => a[(Math.random() * a.length) | 0];

export class FX {
  constructor(canvas, project) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.project = project; // (x,y,z) -> {x,y,s} (css px, px per world unit)
    this.parts = []; this.trails = []; this.blade = [];
    this.guide = null; this.shakeT = 0; this.shakeA = 0; this.flashT = 0;
    this.dpr = 1; this.w = 1; this.h = 1;
    ['Splash_Watery', 'Splash_Red', 'Seed', 'Particle_Spark_Texture', 'Particle_Glow_Texture', 'Slice_effect', 'Particle_Star', 'Snowflake', 'Particle_Bomb_Effect_Texture', 'Particle_Circle_Filled_Texture', 'GuideArrow', 'wall_splash']
      .forEach(img);
    for (let i = 1; i <= 8; i++) img(`${i}_ice`);
    for (let i = 1; i <= 5; i++) { img(`Particle_Confetti_Blue_${i}`); img(`Particle_Confetti_Yellow_${i}`); }
    for (let i = 0; i <= 24; i++) img(`fireSmoke_Seq_${i}`);
  }
  resize(w, h, dpr) {
    this.w = w; this.h = h; this.dpr = dpr;
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
    this.cv.style.width = w + 'px'; this.cv.style.height = h + 'px';
  }
  add(p) { this.parts.push(Object.assign({ t: 0, life: 1, vx: 0, vy: 0, g: 0, size: 0.3, grow: 0, rot: 0, vr: 0, alpha: 1, fade: 1, z: 0.6, drag: 0 }, p)); }
  clear() { this.parts.length = 0; this.trails.length = 0; this.blade.length = 0; this.guide = null; this.path = null; this.star = null; }

  juice(x, y, rgb, amount = 1) {
    const n = Math.round(14 * amount);
    for (let i = 0; i < n; i++) {
      const a = R(0, Math.PI * 2), sp = R(1.5, 6) * Math.sqrt(amount);
      this.add({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp + 2.5, g: -14, life: R(0.45, 0.9), size: R(0.18, 0.42) * Math.sqrt(amount), img: 'Splash_Watery', tint: rgb, rot: R(0, 6.3), drag: 1.2 });
    }
    for (let i = 0; i < Math.round(5 * amount); i++) {
      const a = R(0.3, Math.PI - 0.3), sp = R(2, 5);
      this.add({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: -16, life: R(0.6, 1.0), size: R(0.12, 0.2), img: 'Seed', rot: R(0, 6.3), vr: R(-10, 10) });
    }
    this.add({ x, y, life: 0.35, size: 0.9 * amount, grow: 3, img: 'Splash_Watery', tint: rgb, alpha: 0.7 });
  }
  sliceSplash(x, y, nx, ny, rgb) {
    for (let i = 0; i < 10; i++) {
      const s = Math.random() < 0.5 ? 1 : -1, sp = R(1.5, 4.5);
      const tx = -ny * R(-0.6, 0.6), ty = nx * R(-0.6, 0.6);
      this.add({ x, y, vx: (nx * s + tx) * sp, vy: (ny * s + ty) * sp + 1, g: -12, life: R(0.3, 0.6), size: R(0.1, 0.25), img: 'Splash_Watery', tint: rgb, rot: R(0, 6.3), drag: 1.5 });
    }
  }
  sparks(x, y, n = 12) {
    for (let i = 0; i < n; i++) {
      const a = R(0, Math.PI * 2), sp = R(3, 9);
      this.add({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: -10, life: R(0.2, 0.45), size: R(0.12, 0.25), img: 'Particle_Spark_Texture', add: true, drag: 3 });
    }
    this.add({ x, y, life: 0.2, size: 0.8, grow: 2, img: 'Particle_Glow_Texture', add: true });
  }
  // one small spark, no glow: a lit fuse, a glowing fruit
  fizz(x, y, color) {
    const a = R(0, Math.PI * 2), sp = R(0.8, 2.6);
    this.add({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp + 0.8, g: -4, life: R(0.18, 0.35), size: R(0.07, 0.15), img: 'Particle_Spark_Texture', add: true, drag: 2, tint: color });
  }
  shards(x, y, kind = 'ice', n = 14, scale = 1) {
    for (let i = 0; i < n; i++) {
      const a = R(0, Math.PI * 2), sp = R(2, 7);
      const im = kind === 'ice' ? `${1 + (Math.random() * 8 | 0)}_ice` : pick(['Particle_Star', 'Snowflake', 'Particle_Spark_Texture']);
      this.add({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp + 2, g: -16, life: R(0.5, 0.9), size: R(0.15, 0.35) * scale, img: im, rot: R(0, 6.3), vr: R(-12, 12), add: kind !== 'ice' });
    }
  }
  explosion(x, y) {
    this.add({ x, y, life: 0.9, size: 2.2, grow: 2.5, img: 'Particle_Bomb_Effect_Texture', add: true });
    this.add({ x, y, life: 0.25, size: 3, grow: 6, img: 'Particle_Glow_Texture', add: true });
    for (let i = 0; i < 8; i++) this.add({ x: x + R(-0.6, 0.6), y: y + R(-0.6, 0.6), vy: R(0.5, 2), life: 1.0, size: R(1.4, 2.4), seq: 'fireSmoke_Seq_', frames: 25 });
    this.sparks(x, y, 24);
    this.shake(0.6, 0.35); this.flash(0.35);
  }
  confetti(n = 90) {
    for (let i = 0; i < n; i++) {
      const fromLeft = i % 2 === 0;
      const sx = fromLeft ? -10 : this.w + 10, sy = this.h * R(0.55, 0.85);
      const a = fromLeft ? R(-1.35, -0.55) : R(-2.6, -1.8);
      const sp = R(600, 1300);
      this.add({ ss: true, x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 1300, drag: 1.3, life: R(1.6, 2.6), size: R(14, 26), img: `Particle_Confetti_${Math.random() < 0.5 ? 'Blue' : 'Yellow'}_${1 + (Math.random() * 5 | 0)}`, rot: R(0, 6.3), vr: R(-9, 9) });
    }
  }
  // classic fruit-slicer blade: screen points that live BLADE_LIFE s, so the trail chases the finger and shrinks away
  bladePoint(x, y) { this.blade.push({ x, y, t: 0 }); }
  trail(ax, ay, bx, by) { this.trails.push({ ax, ay, bx, by, t: 0, life: 0.28 }); }
  flameTrail(ax, ay, bx, by) { this.trails.push({ ax, ay, bx, by, t: 0, life: 0.6, flame: true }); }
  // Slice Storm flying knife
  knife(ax, ay, bx, by) {
    this.trails.push({ ax, ay, bx, by, t: 0, life: 0.22 });
    this.add({ x: ax, y: ay, z: 1.4, vx: (bx - ax) / 0.2, vy: (by - ay) / 0.2, life: 0.2, size: 0.55, img: 'knife', rot: Math.atan2(-(by - ay), bx - ax) + Math.PI / 2, vr: 0, fade: 0 });
  }
  shake(a = 0.3, t = 0.25) { this.shakeA = Math.max(this.shakeA, a); this.shakeT = Math.max(this.shakeT, t); }
  flash(t = 0.25) { this.flashT = t; }
  shakeOffset() {
    if (this.shakeT <= 0) return [0, 0];
    const k = this.shakeA * Math.min(1, this.shakeT / 0.2);
    return [R(-k, k) * 0.3, R(-k, k) * 0.3];
  }

  update(dt) {
    if (this.shakeT > 0) this.shakeT -= dt; else this.shakeA = 0;
    if (this.flashT > 0) this.flashT -= dt;
    const ps = this.parts;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.t += dt;
      if (p.t >= p.life) { ps.splice(i, 1); continue; }
      if (p.drag) { const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; }
      p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.size += p.grow * dt * (p.ss ? 20 : 1);
    }
    for (const b of this.blade) b.t += dt;
    while (this.blade.length && this.blade[0].t > BLADE_LIFE) this.blade.shift();
    for (let i = this.trails.length - 1; i >= 0; i--) { const t = this.trails[i]; t.t += dt; if (t.t > t.life) this.trails.splice(i, 1); }
  }

  // a tapered ribbon: widest at the finger, a point at the tail; white core over a cyan glow
  drawBlade(c) {
    const P = this.blade, n = P.length;
    const ribbon = (wMax) => {
      const L = [], R = [];
      for (let i = 0; i < n; i++) {
        const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
        let dx = b.x - a.x, dy = b.y - a.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        const k = Math.max(0, 1 - P[i].t / BLADE_LIFE) * (i / (n - 1));
        const w = wMax * k;
        L.push([P[i].x - dy * w, P[i].y + dx * w]); R.push([P[i].x + dy * w, P[i].y - dx * w]);
      }
      c.beginPath(); c.moveTo(L[0][0], L[0][1]);
      for (const q of L) c.lineTo(q[0], q[1]);
      for (let i = R.length - 1; i >= 0; i--) c.lineTo(R[i][0], R[i][1]);
      c.closePath(); c.fill();
    };
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = 'rgba(90,200,255,0.35)'; ribbon(13);
    c.fillStyle = 'rgba(160,230,255,0.6)'; ribbon(7.5);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#ffffff'; ribbon(3.6);
    c.restore();
  }

  draw() {
    const c = this.ctx, d = this.dpr;
    c.setTransform(d, 0, 0, d, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    // knife trails (world coords)
    const sl = img('Slice_effect');
    for (const t of this.trails) {
      const a = this.project(t.ax, t.ay, 1.2), b = this.project(t.bx, t.by, 1.2);
      const k = t.t / t.life;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      c.save();
      c.translate(a.x, a.y); c.rotate(Math.atan2(b.y - a.y, b.x - a.x));
      c.globalAlpha = 1 - k;
      c.globalCompositeOperation = 'lighter';
      const hgt = (t.flame ? 60 : 26) * (1 - k * 0.6);
      if (t.flame) {
        const gr = c.createLinearGradient(0, -hgt / 2, 0, hgt / 2);
        gr.addColorStop(0, 'rgba(255,80,0,0)'); gr.addColorStop(0.35, 'rgba(255,140,20,0.9)'); gr.addColorStop(0.5, 'rgba(255,250,200,1)'); gr.addColorStop(0.65, 'rgba(255,140,20,0.9)'); gr.addColorStop(1, 'rgba(255,80,0,0)');
        c.fillStyle = gr; c.fillRect(0, -hgt / 2, len, hgt);
      } else {
        if (sl.complete && sl.naturalWidth) c.drawImage(sl, 0, -hgt / 2, len, hgt);
        c.fillStyle = 'rgba(255,255,255,0.9)';
        c.fillRect(0, -1.5 * (1 - k), len, 3 * (1 - k));
      }
      c.restore();
    }
    for (const p of this.parts) {
      let im;
      if (p.seq) {
        const f = Math.min(p.frames - 1, (p.t / p.life * p.frames) | 0);
        im = img(p.seq + f);
      } else im = p.tint ? tinted(p.img, p.tint) : img(p.img);
      if (!im || (im.complete === false) || (im.naturalWidth === 0)) continue;
      let x, y, s;
      if (p.ss) { x = p.x; y = p.y; s = p.size; }
      else { const q = this.project(p.x, p.y, p.z); x = q.x; y = q.y; s = p.size * q.s; }
      const k = p.t / p.life;
      c.globalAlpha = Math.max(0, p.alpha * (p.fade ? (k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3) : 1));
      c.globalCompositeOperation = p.add ? 'lighter' : 'source-over';
      const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height;
      const w = s, h = s * ih / iw;
      if (p.rot) { c.save(); c.translate(x, y); c.rotate(p.rot); c.drawImage(im, -w / 2, -h / 2, w, h); c.restore(); }
      else c.drawImage(im, x - w / 2, y - h / 2, w, h);
    }
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    if (this.blade.length > 1) this.drawBlade(c);
    // swipe guide
    if (this.guide) {
      const g = this.guide;
      c.save();
      c.lineCap = 'round';
      c.strokeStyle = 'rgba(0,40,110,0.25)'; c.lineWidth = 9; c.setLineDash([]);
      c.beginPath(); c.moveTo(g.ax, g.ay + 2); c.lineTo(g.bx, g.by + 2); c.stroke();
      c.strokeStyle = g.blocked ? '#ff5a5a' : g.flame ? '#ffb020' : '#ffffff'; c.lineWidth = g.flame ? 10 : 6; c.setLineDash([14, 12]);
      c.lineDashOffset = -performance.now() / 25;
      c.beginPath(); c.moveTo(g.ax, g.ay); c.lineTo(g.bx, g.by); c.stroke();
      c.setLineDash([]);
      c.fillStyle = '#fff';
      for (const [x, y] of [[g.ax, g.ay], [g.bx, g.by]]) { c.beginPath(); c.arc(x, y, 8, 0, Math.PI * 2); c.fill(); }
      if (g.cx !== undefined) { c.fillStyle = '#ff5a5a'; c.beginPath(); c.arc(g.cx, g.cy, 9, 0, Math.PI * 2); c.fill(); }
      c.restore();
    }
    // Ninja Star drawn path
    if (this.path && this.path.length > 1) {
      c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
      c.strokeStyle = 'rgba(0,40,110,0.25)'; c.lineWidth = 10;
      c.beginPath(); this.path.forEach(([x, y], i) => i ? c.lineTo(x, y + 2) : c.moveTo(x, y + 2)); c.stroke();
      c.strokeStyle = '#ffffff'; c.lineWidth = 6; c.setLineDash([14, 12]); c.lineDashOffset = -performance.now() / 25;
      c.beginPath(); this.path.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke();
      c.restore();
    }
    if (this.star) {
      const st = img('Booster_Ico_NinjaStar'), q = this.project(this.star.x, this.star.y, 1.4);
      if (st.complete && st.naturalWidth) { const w = 0.9 * q.s; c.save(); c.translate(q.x, q.y); c.rotate(this.star.rot); c.drawImage(st, -w / 2, -w / 2, w, w * st.naturalHeight / st.naturalWidth); c.restore(); }
    }
    if (this.flashT > 0) { c.fillStyle = `rgba(255,240,200,${Math.min(0.6, this.flashT * 2)})`; c.fillRect(0, 0, this.w, this.h); }
  }
}
