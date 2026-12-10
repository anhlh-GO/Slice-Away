// Core gameplay: Three.js scene + planck.js 2D physics + slicing
import * as THREE from '../vendor/three.module.min.js';
import { A, variant, material, texture, propGeometry, geometry } from './assets.js';
import { sliceGeometry, clipHalf, polyArea, hull2D, simplify, segHitsPoly, segX, pointInPoly2 } from './slicer.js';
import { sfx, haptic } from './audio.js';
import { FX, img } from './fx.js';
import { VFX } from './vfx.js';
const U = p => p; // resource paths are served as is here

const pl = window.planck;
const V = (x, y) => pl.Vec2(x, y);
const DEG = Math.PI / 180;
const GRAVITY = -15;
const DENSITY = { 0: 1, 1: 5, 2: 0.5 };
const SLICE_FORCE = { 0: 1, 1: 0.45, 2: 1.5 };
const CATCH_Y = -2.95;
const CAM_DIST = 19.5, REF_W = 6.56, REF_H = 14.195, VIEW_BOTTOM = -4.84;
const MIN_PIECE_AREA = 0.012;
const STEP = 0.02; // Unity fixed timestep (TimeManager: 50 Hz)
const CAM_PITCH = 1.5 * Math.PI / 180; // GameCamera looks up 1.5 deg
const BG_Z = -0.841; // Bg_Panel sits 0.841 behind the play plane
const INFINITE_TIME = 5, FLAME_WIDTH = 0.5, NINJA_SPEED = 16;
// Original Unity PhysicMaterials: [friction, bounciness, frictionCombine, bounceCombine]
// combine: 0 Average, 1 Multiply, 2 Minimum, 3 Maximum (priority Avg < Min < Mul < Max)
const PMAT = {
  default: [0.1, 0.1, 0, 0], heavy: [0.4, 0.02, 3, 2], light: [0.01, 0.2, 2, 3], fragile: [0.1, 0.1, 0, 0],
  slippery: [0.001, 0.2, 2, 0], solid: [0.1, 0.15, 0, 0], obstacle: [0.3, 0.3, 0, 0], wall: [0.3, 0.3, 0, 0],
};
const GROUP_MAT = { 0: 'default', 1: 'heavy', 2: 'light', 3: 'fragile', 4: 'solid', 5: 'default', 6: 'default' };
const COMB_RANK = [0, 2, 1, 3];
const combine = (a, b, ma, mb) => {
  const m = COMB_RANK[ma] >= COMB_RANK[mb] ? ma : mb;
  return m === 1 ? a * b : m === 2 ? Math.min(a, b) : m === 3 ? Math.max(a, b) : (a + b) / 2;
};
// Config_Gameplay (GameplayConfigSO) small-piece rules, volumes in world units^3
const DESTROY_VOLUME = 0.1, DESTROY_DELAY = 0.1, DESTROY_DURATION = 0.55;
const SLIPPERY_VOLUME = 0.2;
const SMALL_FORCE_VOLUME = 0.3, SMALL_CARRY = 6;
const VOLUME_FILL = 0.7;
const GRIND_FX_Y = -3.05, WALL_Z = 2.2; // unity-space z of the back wall splash // hull area x depth -> approximate solid volume
const S3 = new THREE.Matrix4().makeScale(1, 1, -1);
const TAG_TINT = [[0.52, 0.72, 1.0], [0.78, 0.55, 1.0], [1.0, 0.5, 0.56]];
const TAG_SIDE = [0x2a5fc2, 0x6b2fa8, 0xa0213f];

function unityQuat(r) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((r?.x || 0) * DEG, (r?.y || 0) * DEG, (r?.z || 0) * DEG, 'YXZ'));
  return new THREE.Quaternion(-q.x, -q.y, q.z, q.w);
}
const rot = (x, y, a) => { const c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };

export class Game {
  constructor(glCanvas, fxCanvas, hooks = {}) {
    this.hooks = hooks;
    this.el = glCanvas.parentElement;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, powerPreference: 'high-performance' });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xc0dffe);
    this.camera = new THREE.PerspectiveCamera(40, 0.46, 1, 120);
    this.camera.position.set(0, 2.2, CAM_DIST);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a9cc4, 2.0));
    const dl = new THREE.DirectionalLight(0xffffff, 2.4); dl.position.set(-5, 9, 14); this.scene.add(dl);
    const dl2 = new THREE.DirectionalLight(0xdfe9ff, 0.7); dl2.position.set(6, -3, 8); this.scene.add(dl2);
    // Lightning/MainLight of the original: only used here for the drop shadows on the backdrop
    const sl = this.shadowLight = new THREE.DirectionalLight(0xffffff, 0);
    sl.position.set(0.2035 * 30, 3 + 0.208 * 30, 0.957 * 30); sl.target.position.set(0, 3, 0);
    sl.castShadow = true; sl.shadow.mapSize.set(1024, 2048); sl.shadow.radius = 4; sl.shadow.bias = -0.002;
    Object.assign(sl.shadow.camera, { left: -5, right: 5, top: 13, bottom: -9, near: 1, far: 60 });
    this.scene.add(sl, sl.target);
    this.root = new THREE.Group(); this.scene.add(this.root);
    const rootAdd = this.root.add.bind(this.root);
    this.root.add = (...objs) => { for (const o of objs) o.traverse(m => { if (m.isMesh) m.castShadow = true; }); return rootAdd(...objs); };
    this.fx = new FX(fxCanvas, (x, y, z) => this.project(x, y, z));
    this.vfx = new VFX(this.scene);
    this.vfxReady = this.vfx.init();
    this.fxCanvas = fxCanvas;
    this.pieces = []; this.obstacles = []; this.movers = []; this.spawners = []; this.dying = [];
    this.paused = true; this.state = 'idle';
    this.time = 0; this.acc = 0;
    this.insetBottom = 190 / 1125; // bottom panel height as a fraction of screen width
    this.buildBackground();
    this.buildGrinder();
    this.bindInput();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.last = performance.now();
    const loop = () => { requestAnimationFrame(loop); this.frame(); };
    requestAnimationFrame(loop);
  }

  // ---------- view ----------
  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.fx.resize(w, h, dpr);
    const aspect = w / h;
    // fit the level into the playable area above the bottom HUD panel (PlayableArea in LevelUI)
    const insetB = Math.min(h * 0.2, (this.insetBottom || 0) * w);
    const availH = h - insetB, aAvail = w / availH;
    const visAvail = aAvail < REF_W / REF_H ? REF_W / aAvail : REF_H;
    const ppu = availH / visAvail;
    const visH = h / ppu;
    this.visH = visH;
    this.camera.aspect = aspect;
    this.camera.fov = 2 * Math.atan(visH / 2 / CAM_DIST) / DEG;
    // keep the framing, then pitch up 1.5 deg like the original GameCamera
    this.camY = VIEW_BOTTOM - insetB / ppu + visH / 2 - CAM_DIST * Math.tan(CAM_PITCH);
    this.camera.rotation.set(CAM_PITCH, 0, 0);
    this.camera.position.set(0, this.camY, CAM_DIST);
    this.camera.updateProjectionMatrix();
    this.W = w; this.H = h;
  }
  project(x, y, z = 0) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    const s = this.H / (2 * (CAM_DIST - z) * Math.tan(this.camera.fov * DEG / 2));
    return { x: (v.x + 1) / 2 * this.W, y: (1 - v.y) / 2 * this.H, s };
  }
  toWorld(px, py) {
    const v = new THREE.Vector3(px / this.W * 2 - 1, 1 - py / this.H * 2, 0.5).unproject(this.camera);
    const c = this.camera.position;
    const t = -c.z / (v.z - c.z);
    return [c.x + (v.x - c.x) * t, c.y + (v.y - c.y) * t];
  }

  // Gameplay Backdrop: flat Bg_Panel (Unlit Shadow Receiver) + Bg_Artwork star grid + side/bottom shading
  buildBackground() {
    const g = new THREE.Group();
    const PX = 0, PY = 3.301, PW = 6.845, PH = 14.839;
    const loader = new THREE.TextureLoader();
    const tex = n => { const t = loader.load(U(`assets/ui/${n}.webp`)); t.colorSpace = THREE.SRGBColorSpace; return t; };
    const plane = (w, h, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.position.set(x, y, z); g.add(m); return m; };
    // flat panel colour (01_Background _BaseColor) - extended so taller/wider screens stay covered
    plane(40, 60, new THREE.MeshBasicMaterial({ color: 0xc0dffe }), 0, PY + 15, BG_Z - 0.02);
    // received drop shadows (_ShadowStrength 0.303, soft)
    const sh = plane(40, 60, new THREE.ShadowMaterial({ color: 0x1d3f7a, opacity: 0.303 }), 0, PY + 15, BG_Z);
    sh.receiveShadow = true;
    // star grid: Bg_Artwork is scaled (0.089, 0.041) inside the panel -> ~0.609 world units per local unit
    const STARS = [[3.122,11.114,-.023],[7.947,11.117,-.023],[-1.705,10.953,-.023],[-5.769,10.955,-.023],[5.456,9.097,0],[0.437,8.987,.001],[-4.003,8.914,0],[-8.315,8.835,0],[7.736,7.666,-.022],[2.907,7.523,-.022],[-1.717,7.485,-.023],[-5.84,7.375,-.023],[5.65,6.142,.091],[0.634,6.031,.09],[-3.808,5.96,.091],[-8.121,5.88,.091],[3.027,4.324,-.022],[7.857,4.326,-.023],[-1.788,4.161,-.024],[-5.859,4.166,-.023],[5.456,2.455,0],[0.436,2.344,.002],[-4.002,2.274,.001],[-8.316,2.195,0],[7.738,1.025,-.023],[2.91,0.885,-.023],[-1.717,0.847,-.023],[-5.84,0.734,-.023],[5.649,-0.499,.091],[0.63,-0.614,.092],[-3.81,-0.681,.091],[-8.122,-0.759,.09],[3.028,-2.311,-.024],[7.861,-2.316,-.022],[-1.796,-2.476,-.022],[-5.863,-2.474,-.022],[0.435,-4.082,-.001],[-3.999,-4.153,0],[-8.32,-4.236,0],[2.912,-5.539,-.023],[-1.718,-5.583,-.022],[-5.84,-5.696,-.022],[0.623,-7.042,.091],[-3.807,-7.119,.09],[-8.127,-7.198,.094],[-8.115,12.58,.096],[5.445,-4.03,0],[7.725,-5.46,-.017],[5.655,-6.99,.096],[-5.865,-8.96,-.017],[-1.795,-8.96,-.017],[3.015,-8.8,-.017],[7.845,-8.8,-.017]];
    const sx = PW * 0.089, sy = PH * 0.041;
    const starM = new THREE.MeshBasicMaterial({ map: tex('04_star'), transparent: true, depthWrite: false });
    for (const [x, y, qz] of STARS) {
      const m = plane(1.64 * sx, 1.57 * sy, starM, PX + PW * 0.01 + x * sx, PY + y * sy, BG_Z + 0.01);
      m.rotation.z = 2 * Math.asin(qz);
    }
    // Bg_SideShadows: blue gradient darkening both side edges of the panel
    plane(18.27 * 0.055 * PW, PH, new THREE.MeshBasicMaterial({ map: tex('Bg_Shadow'), transparent: true, depthWrite: false }), 0, PY, BG_Z + 0.02);
    // Bg_BottomShadow: vertical gradient that turns solid toward the grinder
    plane(0.22 * 4.977 * PW, 11.38 * sy, new THREE.MeshBasicMaterial({ map: tex('Bottom_shadow'), transparent: true, depthWrite: false }), 0, PY + PH * (-0.5 + 0.227), BG_Z + 0.03);
    // LevelNameText printed on the panel
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 170;
    this.lvlCanvas = cv; this.lvlTex = new THREE.CanvasTexture(cv); this.lvlTex.colorSpace = THREE.SRGBColorSpace;
    plane(3, 1, new THREE.MeshBasicMaterial({ map: this.lvlTex, transparent: true, depthWrite: false }), 0, PY, BG_Z + 0.04);
    this.scene.add(g);
  }
  setLevelLabel(text) {
    const draw = () => {
      const c = this.lvlCanvas.getContext('2d'); c.clearRect(0, 0, 512, 170);
      c.font = "110px BangoPro, 'Arial Rounded MT Bold', sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillText(text, 256, 85 + 12); // underlay offset (-0.19)
      c.fillStyle = 'rgba(255,255,255,0.55)'; c.fillText(text, 256, 85);
      this.lvlTex.needsUpdate = true;
    };
    draw();
    if (document.fonts) document.fonts.load("110px BangoPro").then(draw).catch(() => {});
  }

  buildGrinder() {
    const parts = A.db.groups?.GrinderGoup;
    this.rollers = [];
    const grp = new THREE.Group();
    // basket backdrop
    const back = new THREE.Mesh(new THREE.BoxGeometry(7.4, 1.6, 0.4), new THREE.MeshStandardMaterial({ color: 0x2a4f9a, roughness: 0.6 }));
    back.position.set(0, -4.55, -1.3); grp.add(back);
    if (parts) {
      parts.forEach((p, i) => {
        const g0 = geometry(p.mesh).clone();
        const m4 = new THREE.Matrix4().set(...p.m.flat());
        const mm = S3.clone().multiply(m4).multiply(S3);
        const pos = new THREE.Vector3().setFromMatrixPosition(mm);
        mm.setPosition(0, 0, 0);
        g0.applyMatrix4(mm);
        const mesh = new THREE.Mesh(g0, p.mats.map(n => material(n)));
        mesh.position.copy(pos);
        mesh.userData.dir = i % 2 ? 1 : -1;
        grp.add(mesh); this.rollers.push(mesh);
      });
    }
    grp.position.set(0, -4.05, 0);
    this.grinder = grp;
    this.scene.add(grp);
  }

  setTag(tag) {
    const mats = ['M_Grinder_Blue', 'M_Grinder_Hard', 'M_Grinder_SuperHard'];
    for (const r of this.rollers) {
      const list = Array.isArray(r.material) ? r.material : [r.material];
      r.material = list.map(m => (m.name || '').startsWith('M_Grinder_Blue') || (m.name || '').startsWith('M_Grinder_Hard') || (m.name || '').startsWith('M_Grinder_SuperHard') ? material(mats[tag] || mats[0]) : m);
    }
  }

  // ---------- level ----------
  clear() {
    this.fx.clear();
    this.vfx.clear();
    if (this.world) { this.world = null; }
    for (const c of [...this.root.children]) { this.root.remove(c); }
    this.pieces = []; this.obstacles = []; this.movers = []; this.spawners = []; this.dying = [];
    this.pending = [];
  }

  load(level, tag = 0) {
    this.clear();
    this.level = level; this.tag = tag;
    this.setTag(tag);
    const w = this.world = new pl.World({ gravity: V(0, GRAVITY) });
    this.ground = w.createBody();
    // walls + floor
    for (const sx of [-1, 1]) this.ground.createFixture(pl.Box(0.5, 45, V(sx * 3.75, 35), 0), { friction: 0.4 });
    this.ground.createFixture(pl.Box(6, 0.25, V(0, -4.25), 0), { friction: 0.6 });
    this.buildWalls();
    this.moves = level.moveCount || 30;
    this.removedWeight = 0; this.totalWeight = 0;
    this.time = 0; this.idleT = 0; this.gainT = 0; this.lastProg = 0; this.state = 'play'; this.cuts = 0;
    this.boosterMode = 0; this.infinite = 0; this.infiniteMax = INFINITE_TIME; this.infiniteArmed = false; this.ninja = null; this.storms = [];
    this.mode = 'level'; this.bonus = null;
    for (const o of level.obstacles || []) this.addObstacle(o);
    for (const s of level.spawns || []) this.addItem(s);
    this.buildSnapGraph();
    this.setupRoutes(level.routes || []);
    this.initSnapSupport();
    this.vfxReady.then(() => this.preloadFx());
    // queued spawner items count toward the goal
    for (const sp of this.spawners) for (const q of sp.queue) {
      if (q.itemGroup === 6 || q.excludeProgress) continue;
      const info = this.itemShape(q); if (info) this.totalWeight += info.area;
    }
    w.on('begin-contact', c => this.onContact(c));
    w.on('pre-solve', c => this.mixMaterials(c));
    this.paused = false;
    this.emit();
  }

  // Bonus round: no floor, no obstacles, no goal. The BonusRound (bonus.js) set on this.bonus launches the fruit,
  // takes every swipe and ends the round; the walls and the grinder stay.
  loadBonus() {
    this.clear();
    this.level = { obstacles: [], spawns: [], routes: [] }; this.tag = 0;
    this.setTag(0);
    const w = this.world = new pl.World({ gravity: V(0, GRAVITY) });
    this.ground = w.createBody();
    for (const sx of [-1, 1]) this.ground.createFixture(pl.Box(0.5, 45, V(sx * 3.75, 35), 0), { friction: 0.4 });
    this.buildWalls();
    this.mode = 'bonus'; this.bonus = null;
    this.moves = 0; this.removedWeight = 0; this.totalWeight = 0;
    this.time = 0; this.idleT = 0; this.gainT = 0; this.lastProg = 0; this.state = 'play'; this.cuts = 0;
    this.boosterMode = 0; this.infinite = 0; this.infiniteMax = INFINITE_TIME; this.infiniteArmed = false; this.ninja = null; this.storms = [];
    this.vfxReady.then(() => this.preloadFx());
    w.on('begin-contact', c => this.onContact(c));
    w.on('pre-solve', c => this.mixMaterials(c));
    this.paused = false;
  }

  emit() {
    const p = this.totalWeight > 0 ? Math.min(1, this.removedWeight / this.totalWeight) : 0;
    this.hooks.onProgress && this.hooks.onProgress(p);
    this.hooks.onMoves && this.hooks.onMoves(this.moves);
  }

  // ---------- items ----------
  itemShape(spec) {
    const v = variant(spec.key, spec.itemGroup ?? 0, spec.color ?? -1);
    if (!v) return null;
    const q = unityQuat(spec.rotation);
    const sc = spec.scale || { x: 1, y: 1, z: 1 };
    const L = new THREE.Matrix4().compose(new THREE.Vector3(), q, new THREE.Vector3(sc.x, sc.y, sc.z));
    const polys = [];
    const t = new THREE.Vector3();
    let z0 = 1e9, z1 = -1e9;
    for (const h of v.hulls) {
      const pts = h.map(p => { t.set(p[0], p[1], p[2]).applyMatrix4(L); z0 = Math.min(z0, t.z); z1 = Math.max(z1, t.z); return [t.x, t.y]; });
      const hp = simplify(hull2D(pts), 8);
      if (hp.length >= 3 && Math.abs(polyArea(hp)) > 1e-4) polys.push(hp);
    }
    if (!polys.length) {
      if (!v.geom.boundingBox) v.geom.computeBoundingBox();
      const bb = v.geom.boundingBox.clone().applyMatrix4(L);
      polys.push([[bb.min.x, bb.min.y], [bb.max.x, bb.min.y], [bb.max.x, bb.max.y], [bb.min.x, bb.max.y]]);
    }
    let area = 0; for (const p of polys) area += Math.abs(polyArea(p));
    if (!(z1 > z0)) {
      if (!v.geom.boundingBox) v.geom.computeBoundingBox();
      const bb = v.geom.boundingBox.clone().applyMatrix4(L); z0 = bb.min.z; z1 = bb.max.z;
    }
    return { v, q, sc, L, polys, area, depth: Math.max(0.05, z1 - z0) };
  }

  addItem(spec, at, vel) {
    const info = this.itemShape(spec);
    if (!info) { console.warn('missing item', spec.key); return null; }
    const { v, q, sc, L, polys, area, depth } = info;
    const group = spec.itemGroup ?? 0;
    const noMesh = !v.mats.length;
    const mats = noMesh ? [bombMaterial()] : v.mats.map(n => material(n));
    const capMat = v.cap ? material(v.cap) : mats[0];
    mats.push(capMat);
    const obj = new THREE.Group();
    const mesh = noMesh ? bombMesh(mats[0]) : new THREE.Mesh(v.geom, mats);
    mesh.quaternion.copy(q); mesh.scale.set(sc.x, sc.y, sc.z);
    obj.add(mesh);
    this.root.add(obj);
    let juice = v.juice;
    if (!juice || (juice[0] === 0 && juice[1] === 0 && juice[2] === 1)) {
      const c = mats[0].color; juice = [c.r ** (1 / 2.2), c.g ** (1 / 2.2), c.b ** (1 / 2.2)];
    }
    const pos = at || [spec.position.x, spec.position.y];
    const p = {
      v, spec, L, mesh, obj, mats, capIdx: mats.length - 1, cap: null, baked: false,
      polys, area, group, juice, depth,
      bomb: group === 6 || !!spec.bomb,
      solid: group === 4,
      fragile: group === 3,
      ice: spec.ice || 0,
      snap: !!spec.snap, snapGroup: spec.snapGroup,
      unselectable: !!spec.unselectable,
      nails: [], alive: true, born: this.time,
      sndSlice: v.snd.find(s => s.startsWith('Slice')) || 'Slice_Soft',
      sndGrind: v.snd.find(s => s.startsWith('Grind')) || 'Grind_Generic',
      swish: v.snd.includes('Knife_Swish'),
    };
    p.progress = !p.bomb && !spec.excludeProgress;
    if (p.progress && !at) this.totalWeight += area;
    const ang0 = at ? 0 : (spec.angle || 0) * DEG; // optional 2D resting angle (baked new-set levels)
    const body = this.world.createBody({ type: p.snap ? 'kinematic' : 'dynamic', position: V(pos[0], pos[1]), angle: ang0, angularDamping: 0.05, linearDamping: 0.05, allowSleep: true });
    body.setUserData({ piece: p });
    p.body = body;
    this.setFixtures(p, p.ice > 0 ? [this.bboxPoly(polys, 0.06)] : polys);
    if (vel) body.setLinearVelocity(V(vel[0], vel[1]));
    // ice cube
    if (p.ice > 0) this.makeIce(p);
    // nails
    for (const n of spec.nails || []) {
      const t = new THREE.Vector3(n.x, n.y, 0).applyMatrix4(L);
      const ca = Math.cos(ang0), sa = Math.sin(ang0);
      const wx = pos[0] + t.x * ca - t.y * sa, wy = pos[1] + t.x * sa + t.y * ca;
      const joint = this.world.createJoint(pl.RevoluteJoint({}, this.ground, body, V(wx, wy)));
      const nm = this.makeNail(n.size || 0.3, wx, wy, this.zFront(p) + 0.05);
      p.nails.push({ joint, x: wx, y: wy, mesh: nm });
    }
    if (p.bomb) this.decorateBomb(p);
    this.pieces.push(p);
    this.syncPiece(p);
    return p;
  }

  itemFx(p) {
    const it = this.vfx.items, sp = p.spec, g = p.group, c = sp.color ?? -1;
    return it[`${sp.key}|${g}|${c}`] || it[`${sp.key}|${g}|-1`] || it[`${sp.key}|0|${c}`] || it[`${sp.key}|0|-1`] || null;
  }
  preloadFx() {
    for (const n of ['P_VFX_BombExplosion', 'P_VFX_BombExplosion_Grinder', 'P_VFX_Ice_Slice', 'P_VFX_Ice_Shatter', 'P_VFX_Glass_Slice', 'P_VFX_Grinder_Glass']) this.vfx.load(n);
    const seen = new Set();
    const specs = this.pieces.map(p => ({ spec: p.spec, group: p.group }));
    for (const sp of this.spawners) for (const q of sp.queue) specs.push({ spec: q.spec || q, group: (q.spec || q).itemGroup ?? 0 });
    for (const p of specs) {
      const m = this.itemFx(p); if (!m) continue;
      for (const k of ['slice', 'grind', 'brk', 'wall', 'gsplash']) if (m[k] && !seen.has(m[k])) { seen.add(m[k]); this.vfx.load(m[k]); }
    }
  }

  zFront(p) {
    const g = p.mesh.geometry; if (!g.boundingBox) g.computeBoundingBox();
    if (p.baked) return g.boundingBox.max.z;
    const bb = g.boundingBox.clone().applyMatrix4(p.L); return bb.max.z;
  }
  bboxPoly(polys, pad = 0) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p of polys) for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return [[x0 - pad, y0 - pad], [x1 + pad, y0 - pad], [x1 + pad, y1 + pad], [x0 - pad, y1 + pad]];
  }

  setFixtures(p, polys) {
    const b = p.body;
    for (let f = b.getFixtureList(); f;) { const n = f.getNext(); b.destroyFixture(f); f = n; }
    const dens = DENSITY[p.group] ?? 1;
    for (const poly of polys) {
      try {
        b.createFixture(pl.Polygon(poly.map(a => V(a[0], a[1]))), { density: dens, friction: 0.1, restitution: 0.1, filterGroupIndex: this.mode === 'bonus' ? -1 : 0 });
      } catch (e) { /* degenerate */ }
    }
    if (!b.getFixtureList()) b.createFixture(pl.Circle(0.05), { density: dens });
    b.resetMassData();
  }

  makeIce(p) {
    const g0 = propGeometry('Ice_Cube_Game');
    const g = p.mesh.geometry; if (!g.boundingBox) g.computeBoundingBox();
    const bb = p.baked ? g.boundingBox.clone() : g.boundingBox.clone().applyMatrix4(p.L);
    const size = bb.getSize(new THREE.Vector3()), ctr = bb.getCenter(new THREE.Vector3());
    let m;
    const mat = material('M_Ice_Mobile_Layers' + Math.min(3, p.ice));
    if (g0) {
      if (!g0.boundingBox) g0.computeBoundingBox();
      const s0 = g0.boundingBox.getSize(new THREE.Vector3()), c0 = g0.boundingBox.getCenter(new THREE.Vector3());
      m = new THREE.Mesh(g0, mat);
      m.scale.set(size.x * 1.18 / s0.x, size.y * 1.18 / s0.y, size.z * 1.18 / s0.z);
      m.position.set(ctr.x - c0.x * m.scale.x, ctr.y - c0.y * m.scale.y, ctr.z - c0.z * m.scale.z);
    } else {
      m = new THREE.Mesh(new THREE.BoxGeometry(size.x * 1.15, size.y * 1.15, size.z * 1.15), mat);
      m.position.copy(ctr);
    }
    m.renderOrder = 2;
    p.iceMesh = m; p.obj.add(m);
  }

  makeNail(size, x, y, z) {
    const g = new THREE.Group();
    const head = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.5, size * 0.55, 0.14, 24), new THREE.MeshStandardMaterial({ color: 0xc9d2de, metalness: 0.5, roughness: 0.3 }));
    head.rotation.x = Math.PI / 2; g.add(head);
    const slotM = new THREE.MeshStandardMaterial({ color: 0x4d5a6b, roughness: 0.6 });
    for (const a of [0, Math.PI / 2]) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(size * 0.7, size * 0.12, 0.05), slotM);
      s.position.z = 0.075; s.rotation.z = a + Math.PI / 4; g.add(s);
    }
    g.position.set(x, y, z + 0.05);
    this.root.add(g);
    return g;
  }

  decorateBomb(p) {
    p.hits = 0;
  }
  // Original: the bomb turns red after 2 hits; the 3rd hit explodes and fails the level.
  hitBomb(p) {
    p.hits = (p.hits || 0) + 1;
    if (p.hits >= 3) { this.explode(p); return; }
    const q = p.body.getPosition();
    this.fx.sparks(q.x, q.y, 8);
    sfx(p.hits === 1 ? 'Game_Bomb_Touch' : 'Game_Bomb_Fuse'); haptic(30);
    const k = p.hits / 2;
    for (const m of p.mats) {
      if (!m.color) continue;
      if (!m.userData.base) m.userData.base = m.color.clone();
      m.color.copy(m.userData.base).lerp(new THREE.Color(1, 0.08, 0.05), 0.45 * k);
      if (m.emissive) m.emissive.setRGB(0.55 * k, 0.02, 0);
    }
    p.pulse = p.hits >= 2 ? 1 : 0.4;
    this.unsnap(p);
  }

  syncPiece(p) {
    const pos = p.body.getPosition();
    p.prev = p.cur || [pos.x, pos.y, p.body.getAngle()];
    p.cur = [pos.x, pos.y, p.body.getAngle()];
    p.obj.position.set(pos.x, pos.y, 0);
    p.obj.rotation.z = p.body.getAngle();
    if (p.pulse) {
      const k = 1 + Math.max(0, Math.sin(this.time * (p.hits >= 2 ? 14 : 7))) * 0.06 * p.pulse;
      p.obj.scale.setScalar(k);
      if (p.hits >= 2 && Math.floor(this.time * 2.3) !== p.tick) { p.tick = Math.floor(this.time * 2.3); sfx('Game_Bomb_Fuse_Tick', { vol: 0.6 }); }
    }
  }

  bake(p) {
    if (p.baked) return;
    const g = p.v.geom.clone();
    g.applyMatrix4(p.L);
    if (p.L.determinant() < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
    g.computeBoundingBox();
    const bb = g.boundingBox, c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3());
    p.cap = { index: p.capIdx, cx: c.x, cy: c.y, cz: c.z, R: Math.max(s.x, s.y, s.z) / 2 };
    p.mesh.geometry = g;
    p.mesh.quaternion.identity(); p.mesh.scale.set(1, 1, 1);
    p.baked = true;
  }

  // the side walls are colliders at x = +-3.25 (inner face). A 9:19.5 phone shows exactly that width, but a 9:16
  // phone, a tablet or a landscape window shows more: draw the walls as solid obstacle-styled blocks out to well past
  // any screen edge, so an item never stops against an invisible line.
  buildWalls() {
    const M = this.obstacleMaterials();
    const depth = 1.1, x0 = 3.25, w = 20, y0 = -3.6, y1 = 40;
    for (const s of [-1, 1]) {
      const poly = s > 0 ? [[x0, y0], [x0 + w, y0], [x0 + w, y1], [x0, y1]] : [[-x0 - w, y0], [-x0, y0], [-x0, y1], [-x0 - w, y1]];
      const geo = new THREE.ExtrudeGeometry(roundedPoly(poly, 0.16), { depth, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.06, bevelOffset: -0.06, bevelSegments: 3, curveSegments: 5 });
      geo.translate(0, 0, -depth / 2);
      this.root.add(new THREE.Mesh(geo, [M.front, M.side]));
    }
  }

  // ---------- obstacles ----------
  obstacleMaterials() {
    if (this._om && this._omTag === this.tag) return this._om;
    const tint = TAG_TINT[this.tag] || TAG_TINT[0];
    const t = texture('Obstacle_texture').clone(); t.needsUpdate = true; t.repeat.set(0.25, 0.25);
    const tc = new THREE.Color().setRGB(tint[0], tint[1], tint[2], THREE.SRGBColorSpace);
    const front = new THREE.MeshStandardMaterial({ map: t, color: tc, emissive: tc.clone().multiplyScalar(0.55), emissiveMap: t, roughness: 0.55, metalness: 0.0 });
    const side = new THREE.MeshStandardMaterial({ color: TAG_SIDE[this.tag] || TAG_SIDE[0], roughness: 0.5, metalness: 0.05 });
    const warnT = texture('T_BladeProof_Warning');
    const warn = new THREE.MeshStandardMaterial({ map: warnT, roughness: 0.4, metalness: 0.2, side: THREE.DoubleSide });
    const bouncy = new THREE.MeshStandardMaterial({ color: 0xff4fa0, emissive: 0xff2a7a, emissiveIntensity: 0.35, roughness: 0.3 });
    const metal = material('M_Placeholder_BladeProof_Metal');
    this._om = { front, side, warn, bouncy, metal }; this._omTag = this.tag;
    return this._om;
  }

  addObstacle(o) {
    const sc = o.scale || { x: 1, y: 1, z: 1 };
    const ang = (o.rotation?.z || 0) * DEG;
    const piv = [(o.pivot?.x || 0) * sc.x, (o.pivot?.y || 0) * sc.y];
    const pr = rot(piv[0], piv[1], ang);
    const bx = o.position.x + pr[0], by = o.position.y + pr[1];
    // local outline (relative to pivot)
    let poly;
    if (o.shape && o.shape.length >= 3) poly = o.shape.map(p => [p.x * sc.x - piv[0], p.y * sc.y - piv[1]]);
    else {
      const hx = sc.x / 2, hy = sc.y / 2;
      poly = [[-hx - piv[0], -hy - piv[1]], [hx - piv[0], -hy - piv[1]], [hx - piv[0], hy - piv[1]], [-hx - piv[0], hy - piv[1]]];
    }
    if (polyArea(poly) < 0) poly.reverse(), o._rev = true;
    const kind = o.id === 2 ? 'seesaw' : o.id === 3 ? 'rotator' : o.id === 24 ? 'spawner' : o.id === 1 ? 'cube' : 'free';
    const moving = (this.level.routes || []).length > 0 || o.spin;
    let type = 'static';
    if (kind === 'seesaw') type = o.rock ? 'kinematic' : 'dynamic';
    else if (kind === 'rotator' || o.spin || moving) type = 'kinematic';
    const body = this.world.createBody({ type, position: V(bx, by), angle: ang });
    const ob = { o, kind, body, poly, ang0: ang, origin: [bx, by] };
    body.setUserData({ obstacle: ob });
    // physics fixtures
    const isConvex = poly.length <= 8 && convex(poly);
    const tris = isConvex ? [poly] : triangulate(poly);
    for (const t of tris) {
      try { body.createFixture(pl.Polygon(t.map(a => V(a[0], a[1]))), { density: 1, friction: 0.3, restitution: 0.3 }); } catch (e) { }
    }
    if (kind === 'seesaw' && o.rock) {
      // auto-rocking plank: tilts amp degrees each way around its hub, period seconds per full rock
      ob.rock = { amp: (o.rock.amp || 18) * DEG, w: 2 * Math.PI / (o.rock.period || 4), ph: (o.rock.phase || 0) * DEG };
    } else if (kind === 'seesaw') {
      const area = Math.abs(polyArea(poly));
      const mass = o.mass > 0 ? o.mass / 80 : area * 3;
      const md = { mass: 0, center: V(0, 0), I: 0 }; body.getMassData(md);
      const k = mass / Math.max(1e-3, md.mass);
      body.setMassData({ mass, center: md.center, I: md.I * k });
      body.setAngularDamping(0.6);
      this.world.createJoint(pl.RevoluteJoint({}, this.ground, body, V(bx, by)));
    } else if (kind === 'rotator') {
      body.setAngularVelocity((o.speed || 32) * DEG);
    }
    if (o.spin) body.setAngularVelocity(o.spin * DEG);
    // visuals
    ob.obj = this.obstacleMesh(ob);
    this.root.add(ob.obj);
    ob.obj.position.set(bx, by, 0); ob.obj.rotation.z = ang;
    if (kind === 'spawner') this.addSpawner(ob);
    this.obstacles.push(ob);
    return ob;
  }

  obstacleMesh(ob) {
    const { o, kind, poly } = ob;
    const M = this.obstacleMaterials();
    const g = new THREE.Group();
    const sc = o.scale || { x: 1, y: 1, z: 1 };
    if (kind === 'seesaw' || kind === 'rotator') {
      const hx = sc.x / 2, hy = sc.y / 2;
      const r = Math.min(hy, 0.18);
      const sh = roundedRect(-hx, -hy, sc.x, sc.y, r);
      const depth = 0.55;
      const geo = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 2, curveSegments: 6 });
      geo.translate(0, 0, -depth / 2);
      const mat = material(kind === 'seesaw' ? 'M_Arm_Gold' : 'M_Arm_Purple');
      g.add(new THREE.Mesh(geo, mat));
      // hub
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, depth + 0.3, 24), material(kind === 'seesaw' ? 'M_Arm_Hub_Gold' : 'M_Arm_Hub_Purple'));
      hub.rotation.x = Math.PI / 2;
      g.add(hub);
      const star = propGeometry('Golden Star');
      if (star) {
        if (!star.boundingBox) star.computeBoundingBox();
        const s = star.boundingBox.getSize(new THREE.Vector3()); const k = 0.36 / Math.max(s.x, s.y, 0.01);
        const sm = new THREE.Mesh(star, material('M_Arm_Hub_Gold'));
        sm.scale.setScalar(k); sm.position.z = depth / 2 + 0.17;
        g.add(sm);
      }
      return g;
    }
    if (kind === 'spawner') {
      const r = Math.max(0.2, sc.x * 0.45), len = sc.y;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 28, 1, true), material('M_Pipe_Body'));
      body.material.side = THREE.DoubleSide;
      g.add(body);
      const ringM = material('M_Pipe_Ring');
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, Math.max(0.06, r * 0.16), 10, 28), ringM);
      ring.rotation.x = Math.PI / 2; ring.position.y = -len / 2; g.add(ring);
      const back = new THREE.Mesh(new THREE.CircleGeometry(r * 0.98, 24), new THREE.MeshBasicMaterial({ color: 0x1b2440 }));
      back.rotation.x = Math.PI / 2; back.position.y = -len / 2 + 0.02; g.add(back);
      const ring2 = ring.clone(); ring2.position.y = len / 2; g.add(ring2);
      return g;
    }
    // freeform / cube: extruded outline
    // soft rounded corners + pillow bevel like the original freeform obstacle mesh
    const shape = roundedPoly(poly, 0.16);
    const depth = 1.1;
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.06, bevelOffset: -0.06, bevelSegments: 3, curveSegments: 5 });
    geo.translate(0, 0, -depth / 2);
    const bp = o.bladeProof && (o.bladeProof.all || (o.bladeProof.edges || []).length);
    const bo = o.bouncy && (o.bouncy.all || (o.bouncy.edges || []).length);
    g.add(new THREE.Mesh(geo, [M.front, bp ? M.metal : M.side]));
    // decorations along edges
    if (bp) this.edgeStrips(g, poly, o.bladeProof, M.warn, depth, 0.13, true);
    if (bo) this.edgeStrips(g, poly, o.bouncy, M.bouncy, depth, 0.11, false);
    // screws on simple shapes
    if (poly.length === 4 && !o.donut) {
      const w = Math.hypot(poly[1][0] - poly[0][0], poly[1][1] - poly[0][1]), h = Math.hypot(poly[2][0] - poly[1][0], poly[2][1] - poly[1][1]);
      if (Math.min(w, h) > 0.45) {
        const cx = poly.reduce((a, p) => a + p[0], 0) / 4, cy = poly.reduce((a, p) => a + p[1], 0) / 4;
        const screwM = material(['M_Screw', 'M_ScrewHard', 'M_ScrewSuperHard'][this.tag] || 'M_Screw');
        for (const p of poly) {
          const dx = cx - p[0], dy = cy - p[1], l = Math.hypot(dx, dy);
          const s = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.04, 14), screwM);
          s.rotation.x = Math.PI / 2;
          s.position.set(p[0] + dx / l * 0.2, p[1] + dy / l * 0.2, depth / 2 + 0.07);
          g.add(s);
        }
      }
    }
    return g;
  }

  edgeStrips(g, poly, spec, mat, depth, width, textured) {
    const n = poly.length;
    const edges = spec.all ? [...Array(n).keys()] : (spec.edges || []);
    for (const ei0 of edges) {
      const ei = this.edgeIndex(poly, ei0);
      const a = poly[ei], b = poly[(ei + 1) % n];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.05) continue;
      const geo = new THREE.BoxGeometry(len, width, depth + 0.16);
      if (textured) { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * len * 2); }
      const m = new THREE.Mesh(geo, textured ? stripeMat(mat) : mat);
      // push the strip slightly inside the outline
      const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len; // inward for CCW
      m.position.set((a[0] + b[0]) / 2 + nx * width * 0.35, (a[1] + b[1]) / 2 + ny * width * 0.35, 0);
      m.rotation.z = Math.atan2(b[1] - a[1], b[0] - a[0]);
      g.add(m);
    }
  }
  edgeIndex(poly, i) { return i % poly.length; }

  addSpawner(ob) {
    const sp = ob.o.spawner || {};
    const s = {
      ob, queue: (sp.queue || []).slice(), gap: sp.gap ?? 0.5, push: sp.push || 0, wait: 0.4,
    };
    this.spawners.push(s);
  }

  updateSpawners(dt) {
    for (const s of this.spawners) {
      if (!s.queue.length) continue;
      s.wait -= dt; if (s.wait > 0) continue;
      const b = s.ob.body, pos = b.getPosition(), ang = b.getAngle();
      const len = (s.ob.o.scale?.y || 1);
      const dir = rot(0, -1, ang);
      const mouth = [pos.x + dir[0] * len / 2, pos.y + dir[1] * len / 2];
      const next = s.queue[0];
      const info = this.itemShape(next); if (!info) { s.queue.shift(); continue; }
      const bb = this.bboxPoly(info.polys);
      const rad = Math.max(bb[2][0] - bb[0][0], bb[2][1] - bb[0][1]) / 2;
      const at = [mouth[0] + dir[0] * (rad + 0.08), mouth[1] + dir[1] * (rad + 0.08)];
      // wait until the mouth is clear
      let blocked = false;
      for (const p of this.pieces) {
        if (!p.alive) continue;
        const q = p.body.getPosition();
        if (Math.hypot(q.x - at[0], q.y - at[1]) < rad + s.gap + 0.2) { blocked = true; break; }
      }
      if (blocked) { s.wait = 0.15; continue; }
      s.queue.shift();
      const sp = Math.max(1.2, s.push || 2.2);
      this.addItem(next, at, [dir[0] * sp, dir[1] * sp]);
      sfx('Info_Audio_SFX_Common_Whoosh', { vol: 0.5 });
      s.wait = 0.35;
    }
  }

  setupRoutes(routes) {
    const things = [...this.obstacles.map(ob => ({ body: ob.body, parent: ob.o.parent || 0, pos: [ob.origin[0], ob.origin[1]] }))];
    for (const p of this.pieces) if (p.snap) things.push({ body: p.body, parent: p.spec.parent || 0, pos: [p.spec.position.x, p.spec.position.y] });
    for (const r of routes) {
      const mv = { r, list: [], t: 0 };
      if (r.mode === 1) { // circle
        const c = [r.center.x, r.center.y], R = r.radius || 1;
        for (const th of things) {
          const d = Math.hypot(th.pos[0] - c[0], th.pos[1] - c[1]);
          if ((r.parent && th.parent === r.parent) || (!r.parent && Math.abs(d - R) < 0.12)) {
            mv.list.push({ th, a0: Math.atan2(th.pos[1] - c[1], th.pos[0] - c[0]), base: th.pos.slice() });
          }
        }
        mv.omega = (r.speed || 1) / R * (r.direction || 1);
      } else {
        const pts = r.mode === 2 ? r.points.map(p => [p.x, p.y]) : [[r.start.x, r.start.y], [r.end.x, r.end.y]];
        const segs = []; let L = 0;
        for (let i = 0; i < pts.length - 1; i++) { const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]); segs.push(l); L += l; }
        mv.pts = pts; mv.segs = segs; mv.L = Math.max(1e-3, L);
        const at = s => { let d = s; for (let i = 0; i < segs.length; i++) { if (d <= segs[i] || i === segs.length - 1) { const k = segs[i] ? Math.min(1, d / segs[i]) : 0; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k]; } d -= segs[i]; } return pts[0]; };
        mv.at = at;
        for (const th of things) {
          if (r.parent) { if (th.parent === r.parent) mv.list.push({ th, s0: 0, base: th.pos.slice(), rel: true }); continue; }
          // on the route?
          let best = 1e9, bs = 0, acc = 0;
          for (let i = 0; i < segs.length; i++) {
            const a = pts[i], b = pts[i + 1];
            const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
            const k = Math.max(0, Math.min(1, ((th.pos[0] - a[0]) * dx + (th.pos[1] - a[1]) * dy) / l2));
            const d = Math.hypot(a[0] + dx * k - th.pos[0], a[1] + dy * k - th.pos[1]);
            if (d < best) { best = d; bs = acc + k * segs[i]; }
            acc += segs[i];
          }
          if (best < 0.12) mv.list.push({ th, s0: bs, base: th.pos.slice() });
        }
        mv.speed = r.speed || 1; mv.dir = r.direction || 1;
      }
      for (const it of mv.list) if (it.th.body.getType() === 'static') it.th.body.setType('kinematic');
      if (mv.list.length) this.movers.push(mv);
    }
  }

  updateMovers(dt) {
    for (const ob of this.obstacles) if (ob.rock) {
      const r = ob.rock, t = this.time + dt;
      const target = ob.ang0 + r.amp * Math.sin(r.w * t + r.ph);
      ob.body.setAngularVelocity((target - ob.body.getAngle()) / dt);
    }
    for (const mv of this.movers) {
      mv.t += dt;
      for (const it of mv.list) {
        let tx, ty;
        if (mv.r.mode === 1) {
          const c = mv.r.center, R = mv.r.radius || 1;
          if (mv.r.parent) {
            const a = mv.omega * mv.t;
            tx = it.base[0] + R * (Math.cos(a) - 1); ty = it.base[1] + R * Math.sin(a);
          } else {
            const a = it.a0 + mv.omega * mv.t;
            tx = c.x + Math.cos(a) * R; ty = c.y + Math.sin(a) * R;
          }
        } else {
          // ping-pong along the path
          const L = mv.L;
          let s = it.s0 + mv.dir * mv.speed * mv.t;
          s = ((s % (2 * L)) + 2 * L) % (2 * L);
          if (s > L) s = 2 * L - s;
          const p = mv.at(s);
          if (it.rel) { const p0 = mv.at(0); tx = it.base[0] + p[0] - p0[0]; ty = it.base[1] + p[1] - p0[1]; }
          else { tx = p[0]; ty = p[1]; }
        }
        const b = it.th.body;
        if (b.getType() !== 'kinematic') continue;
        const q = b.getPosition();
        b.setLinearVelocity(V((tx - q.x) / dt, (ty - q.y) / dt));
      }
    }
  }

  // ---------- contacts ----------
  onContact(c) {
    const fa = c.getFixtureA(), fb = c.getFixtureB();
    const ua = fa.getBody().getUserData() || {}, ub = fb.getBody().getUserData() || {};
    const pieceA = ua.piece, pieceB = ub.piece;
    const obsA = ua.obstacle, obsB = ub.obstacle;
    // bouncers
    const bounce = (ob, piece, sign) => {
      const bo = ob.o.bouncy; if (!bo) return;
      const wm = c.getWorldManifold(null); if (!wm) return;
      const n = [wm.normal.x * sign, wm.normal.y * sign];
      if (!bo.all) {
        const pt = wm.points[0]; if (!pt) return;
        const ei = this.nearestEdge(ob, pt.x, pt.y);
        if (!(bo.edges || []).includes(ei)) return;
      }
      this.pending.push({ type: 'bounce', piece, n, speed: bo.launchSpeed || 7 });
    };
    if (obsA && pieceB) bounce(obsA, pieceB, 1);
    if (obsB && pieceA) bounce(obsB, pieceA, -1);
    // fragile impacts
    if (this.time > 0.8) {
      const va = fa.getBody().getLinearVelocity(), vb = fb.getBody().getLinearVelocity();
      const rel = Math.hypot(va.x - vb.x, va.y - vb.y);
      if (rel > 9) {
        if (pieceA && pieceA.fragile && !pieceA.snap) this.pending.push({ type: 'shatter', piece: pieceA });
        if (pieceB && pieceB.fragile && !pieceB.snap) this.pending.push({ type: 'shatter', piece: pieceB });
      }
    }
  }
  nearestEdge(ob, x, y) {
    const b = ob.body, p = b.getPosition(), a = b.getAngle();
    const [lx, ly] = rot(x - p.x, y - p.y, -a);
    let best = 0, bd = 1e9; const poly = ob.poly, n = poly.length;
    for (let i = 0; i < n; i++) {
      const A0 = poly[i], B0 = poly[(i + 1) % n];
      const dx = B0[0] - A0[0], dy = B0[1] - A0[1], l2 = dx * dx + dy * dy || 1;
      const k = Math.max(0, Math.min(1, ((lx - A0[0]) * dx + (ly - A0[1]) * dy) / l2));
      const d = Math.hypot(A0[0] + dx * k - lx, A0[1] + dy * k - ly);
      if (d < bd) { bd = d; best = i; }
    }
    // shape edges were reversed to CCW: map back to the authored index
    return ob.o._rev ? (n - 2 - best + n) % n : best;
  }

  processPending() {
    const list = this.pending; this.pending = [];
    const done = new Set();
    for (const e of list) {
      const p = e.piece; if (!p.alive) continue;
      if (e.type === 'bounce') {
        const v = p.body.getLinearVelocity();
        const vn = v.x * e.n[0] + v.y * e.n[1];
        const out = Math.max(e.speed, -vn * 0.6);
        p.body.setLinearVelocity(V(v.x - e.n[0] * vn + e.n[0] * out, v.y - e.n[1] * vn + e.n[1] * out));
        if (!done.has(p)) sfx('Info_Audio_SFX_Common_Whoosh_Rand', { vol: 0.4, minGap: 0.1 });
        done.add(p);
      } else if (e.type === 'shatter' && !done.has(p)) {
        done.add(p);
        this.shatter(p);
      }
    }
  }

  // Glass: any blade contact (or a hard impact) shatters the whole object
  shatter(p, slice = false) {
    if (!p.alive) return;
    if (p.snap) this.unsnap(p);
    const q = p.body.getPosition();
    const m = this.itemFx(p);
    if (!this.vfx.play((m && m.brk) || 'P_VFX_Glass_Slice', q.x, q.y, 0, { scale: Math.min(1.4, Math.max(0.7, Math.sqrt(p.area))) })) this.fx.shards(q.x, q.y, 'glass', 18, Math.sqrt(p.area));
    this.fx.shards(q.x, q.y, 'glass', 12, Math.sqrt(p.area));
    sfx(slice ? 'Slice_Glass' : 'Grind_Glass', { minGap: 0.05 });
    if (slice) sfx('Grind_Glass', { vol: 0.6, minGap: 0.05 });
    haptic(12);
    this.removePiece(p, true);
  }
  // first contact (0..1 along a->b) of the blade with a metal object, or null
  metalT(ax, ay, bx, by) {
    let tMin = null;
    for (const p of this.pieces) {
      if (!p.alive || !p.solid || p.unselectable) continue;
      for (const poly of p.polys) {
        const wp = this.worldPoly(p.body, poly), n = wp.length;
        if (pointInPoly2(ax, ay, wp)) return 0;
        for (let i = 0; i < n; i++) {
          const t = segX(ax, ay, bx, by, wp[i][0], wp[i][1], wp[(i + 1) % n][0], wp[(i + 1) % n][1]);
          if (t !== null && (tMin === null || t < tMin)) tMin = t;
        }
      }
    }
    return tMin;
  }

  // ---------- slicing ----------
  cut(ax, ay, bx, by, opt = {}) {
    if (this.state !== 'play' || (this.paused && !opt.free)) return 0;
    let len = Math.hypot(bx - ax, by - ay);
    if (len < (opt.seg ? 0.02 : 0.25)) return 0;
    if (this.mode === 'bonus') return this.bonus ? this.bonus.cut(ax, ay, bx, by) : 0;
    if (!opt.free && this.boosterMode === 2) return this.flameCut(ax, ay, bx, by);
    // blade-proof obstacles stop the blade
    let tMin = 1, blocked = null;
    for (const ob of this.obstacles) {
      const bp = ob.o.bladeProof; if (!bp || !(bp.all || (bp.edges || []).length)) continue;
      const wp = this.worldPoly(ob.body, ob.poly);
      const n = wp.length;
      for (let i = 0; i < n; i++) {
        if (!bp.all) { const authored = ob.o._rev ? (n - 2 - i + n) % n : i; if (!(bp.edges || []).includes(authored)) continue; }
        const c = wp[i], d = wp[(i + 1) % n];
        const t = segX(ax, ay, bx, by, c[0], c[1], d[0], d[1]);
        if (t !== null && t < tMin) { tMin = t; blocked = [ax + (bx - ax) * t, ay + (by - ay) * t]; }
      }
    }
    // metal objects can't be sliced and stop the blade on contact
    const mt = this.metalT(ax, ay, bx, by);
    if (mt !== null && mt < tMin) { tMin = mt; blocked = [ax + (bx - ax) * mt, ay + (by - ay) * mt]; }
    if (blocked) {
      bx = blocked[0]; by = blocked[1]; len = Math.hypot(bx - ax, by - ay);
      if (opt.out) opt.out.blocked = blocked;
      if (len < 0.05) { this.fx.sparks(bx, by, 10); sfx('Knife_Bladeproof', { minGap: 0.1 }); haptic(25); return 0; }
    }
    if (!opt.noTrail) this.fx.trail(ax, ay, bx, by);
    const dx = (bx - ax) / len, dy = (by - ay) / len;
    const nx = -dy, ny = dx, d = nx * ax + ny * ay;
    let hit = 0, sliced = 0, sndSlice = null, swish = false;
    const targets = this.pieces.filter(p => p.alive && !p.unselectable && (!opt.only || opt.only(p)) && this.pieceHit(p, ax, ay, bx, by));
    for (const p of targets) {
      hit++;
      if (p.bomb) { this.hitBomb(p); continue; }
      if (p.ice > 0) { this.crackIce(p); continue; }
      if (p.fragile) { this.shatter(p, true); continue; }
      const q = p.body.getPosition();
      if (p.solid) {
        const mid = this.closestOnSeg(ax, ay, bx, by, q.x, q.y);
        this.fx.sparks(mid[0], mid[1]); sfx('Knife_Bladeproof');
        continue;
      }
      if (this.split(p, nx, ny, d, dx, dy)) {
        sliced++;
        sndSlice = sndSlice || p.sndSlice; swish = swish || p.swish;
        const mid = this.closestOnSeg(ax, ay, bx, by, q.x, q.y);
        const m = this.itemFx(p), ang = Math.atan2(dy, dx);
        const sc = Math.min(1.3, Math.max(0.6, Math.cbrt(this.volume(p) * 2)));
        if (!(m && m.slice && this.vfx.play(m.slice, mid[0], mid[1], 0, { angle: ang, scale: sc }))) this.fx.sliceSplash(mid[0], mid[1], nx, ny, p.juice);
        if (m && m.wall) this.vfx.play(m.wall, mid[0], mid[1], WALL_Z, { color: m.wallC, scale: sc * 0.8 });
      }
    }
    if (blocked) { this.fx.sparks(bx, by, 10); sfx('Knife_Bladeproof'); haptic(25); }
    const free = opt.free || opt.seg;
    if (sliced) { sfx(sndSlice, { minGap: free ? 0.05 : 0.04 }); if (swish) sfx('Knife_Swish', { vol: 0.6 }); haptic(15); }
    else if (!hit && !free) sfx('Slice_Empty_Soft', { vol: 0.7 });
    if (hit && !free) this.spendMove();
    if (hit) { this.idleT = 0; this.gainT = 0; }
    if (opt.out) opt.out.hit = (opt.out.hit || 0) + hit;
    return sliced;
  }
  spendMove() {
    if (this.infiniteArmed) { this.infiniteArmed = false; this.infinite = this.infiniteMax = INFINITE_TIME; this.boosterMode = 0; this.hooks.onBoosterUsed && this.hooks.onBoosterUsed(1); }
    else if (this.infinite <= 0) this.moves = Math.max(0, this.moves - 1);
    this.cuts++; this.idleT = 0; this.gainT = 0;
    this.emit();
  }

  // ---------- boosters (1 Infinite Slice, 2 Flame Slash, 3 Ninja Star, 4 Slice Storm) ----------
  armBooster(id) {
    this.boosterMode = id;
    if (id === 1) this.infiniteArmed = true;
  }
  cancelBooster() {
    if (this.boosterMode === 1) this.infiniteArmed = false;
    this.boosterMode = 0; this.ninja = null; this.fx.path = null;
  }
  boosterDone(id) {
    this.boosterMode = 0;
    this.hooks.onBoosterUsed && this.hooks.onBoosterUsed(id);
  }
  // Flame Slash: burns a wide gap along the cut
  flameCut(ax, ay, bx, by) {
    const len = Math.hypot(bx - ax, by - ay);
    const dx = (bx - ax) / len, dy = (by - ay) / len, nx = -dy, ny = dx;
    // extend the blade across the whole level
    const ex = 12;
    const x0 = ax - dx * ex, y0 = ay - dy * ex, x1 = bx + dx * ex, y1 = by + dy * ex;
    const d = nx * ax + ny * ay, W = FLAME_WIDTH / 2;
    const hitSet = this.pieces.filter(p => p.alive && !p.unselectable && !p.solid && this.pieceHit(p, x0 + nx * W, y0 + ny * W, x1 + nx * W, y1 + ny * W) || p.alive && !p.unselectable && !p.solid && this.pieceHit(p, x0 - nx * W, y0 - ny * W, x1 - nx * W, y1 - ny * W) || p.alive && !p.unselectable && !p.solid && this.pieceHit(p, x0, y0, x1, y1));
    for (const p of hitSet) {
      if (p.bomb) { this.hitBomb(p); continue; }
      if (p.ice > 0) { p.ice = 1; this.crackIce(p); }
      const before = new Set(this.pieces);
      this.split(p, nx, ny, d + W, dx, dy);
      for (const q of [...this.pieces]) if (!before.has(q) || q === p) if (q.alive) this.split(q, nx, ny, d - W, dx, dy);
      // burn every fragment that lies inside the gap
      for (const q of this.pieces) {
        if (!q.alive) continue;
        if (before.has(q) && q !== p) continue;
        let inside = true;
        const wp = q.polys.flatMap(poly => this.worldPoly(q.body, poly));
        for (const v of wp) { const t = nx * v[0] + ny * v[1] - d; if (t > W + 0.03 || t < -W - 0.03) { inside = false; break; } }
        if (inside) { const c = q.body.getWorldCenter(); this.fx.juice(c.x, c.y, [1, 0.55, 0.1], 0.5); this.removePiece(q, true); const dd = this.dying[this.dying.length - 1]; if (dd) { dd.dur = 0.35; dd.shrink = true; } }
      }
    }
    // fire along the burned line
    for (let t = -1; t <= len + 1; t += 0.32) {
      const x = ax + dx * t, y = ay + dy * t;
      if (y < CATCH_Y - 0.5 || y > 12) continue;
      this.fx.add({ x, y, z: 1, seq: 'fireSmoke_Seq_', frames: 25, life: 0.9 + Math.random() * 0.3, size: 0.9 + Math.random() * 0.4, add: true, vy: 0.5, fade: 0 });
    }
    this.fx.flameTrail(x0, y0, x1, y1);
    this.fx.shake(0.18, 0.2);
    sfx('Booster_Hammer'); sfx('Slice_Juicy_Hard_Knife', { vol: 0.7 }); haptic(40);
    this.cuts++; this.idleT = 0; this.gainT = 0;
    this.boosterDone(2);
    this.emit();
    return 1;
  }
  // Ninja Star: flies along a drawn path, cutting everything it passes
  startNinja(pathPx) {
    const pts = pathPx.map(([x, y]) => this.toWorld(x, y));
    const P = [pts[0]];
    for (const q of pts) { const l = P[P.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) >= 0.45) P.push(q); }
    const last = pts[pts.length - 1], l = P[P.length - 1];
    if (Math.hypot(last[0] - l[0], last[1] - l[1]) > 0.1) P.push(last);
    if (P.length < 2) return false;
    this.ninja = { P, i: 0, t: 0, x: P[0][0], y: P[0][1], rot: 0 };
    this.fx.path = null;
    sfx('Booster_Wind'); haptic(20);
    return true;
  }
  updateNinja(dt) {
    const n = this.ninja; if (!n) return;
    let step = NINJA_SPEED * dt;
    n.rot += dt * 24;
    while (step > 0 && n.i < n.P.length - 1) {
      const a = n.P[n.i], b = n.P[n.i + 1];
      const segL = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const rem = segL * (1 - n.t);
      if (step >= rem) {
        // finished this segment: cut along it (extended a little so pieces split cleanly)
        const dx = (b[0] - a[0]) / segL, dy = (b[1] - a[1]) / segL;
        this.cut(a[0] - dx * 0.15, a[1] - dy * 0.15, b[0] + dx * 0.15, b[1] + dy * 0.15, { free: true });
        step -= rem; n.i++; n.t = 0;
      } else { n.t += step / segL; step = 0; }
    }
    const a = n.P[Math.min(n.i, n.P.length - 1)], b = n.P[Math.min(n.i + 1, n.P.length - 1)];
    n.x = a[0] + (b[0] - a[0]) * n.t; n.y = a[1] + (b[1] - a[1]) * n.t;
    this.fx.star = { x: n.x, y: n.y, rot: n.rot };
    if (n.i >= n.P.length - 1) { this.ninja = null; this.fx.star = null; this.cuts++; this.boosterDone(3); this.emit(); }
  }
  pieceAt(x, y) {
    let best = null, bd = 1e9;
    for (const p of this.pieces) {
      if (!p.alive) continue;
      for (const poly of p.polys) {
        const wp = this.worldPoly(p.body, poly);
        if (pointInPoly2(x, y, wp)) return p;
        for (const v of wp) { const dd = Math.hypot(v[0] - x, v[1] - y); if (dd < bd) { bd = dd; best = p; } }
      }
    }
    return bd < 0.45 ? best : null;
  }
  // Slice Storm: knives slice the tapped object apart and destroy it
  startStorm(px, py) {
    const [x, y] = this.toWorld(px, py);
    const p = this.pieceAt(x, y);
    if (!p) return 'miss';
    if (p.solid || p.bomb || p.ice > 0 || p.unselectable || !p.progress) return 'cant';
    const fam = new Set([p]);
    const c = p.body.getWorldCenter();
    const R = Math.sqrt(p.area) * 1.2 + 0.6;
    const base = Math.random() * Math.PI;
    const cuts = [];
    for (let i = 0; i < 6; i++) cuts.push({ at: 0.1 + i * 0.13, ang: base + i * 2.2 + (Math.random() - 0.5) * 0.5 });
    this.storms.push({ fam, c: [c.x, c.y], R, cuts, t: 0, end: 0.1 + 6 * 0.13 + 0.25 });
    sfx('Booster_KnifeStorm'); haptic(25);
    return 'ok';
  }
  updateStorms(dt) {
    for (let i = this.storms.length - 1; i >= 0; i--) {
      const s = this.storms[i]; s.t += dt;
      // follow the falling family
      const alive = [...s.fam].filter(p => p.alive);
      if (alive.length) {
        let cx = 0, cy = 0, w = 0;
        for (const p of alive) { const c = p.body.getWorldCenter(); cx += c.x * p.area; cy += c.y * p.area; w += p.area; }
        s.c = [cx / w, cy / w];
      }
      for (const k of s.cuts) {
        if (k.done || s.t < k.at) continue;
        k.done = true;
        const dx = Math.cos(k.ang), dy = Math.sin(k.ang), off = (Math.random() - 0.5) * s.R * 0.35;
        const ox = s.c[0] - dy * off, oy = s.c[1] + dx * off;
        const before = new Set(this.pieces);
        this.cut(ox - dx * s.R, oy - dy * s.R, ox + dx * s.R, oy + dy * s.R, { free: true, only: p => s.fam.has(p) });
        for (const q of this.pieces) if (!before.has(q)) s.fam.add(q);
        this.fx.knife(ox - dx * s.R * 1.3, oy - dy * s.R * 1.3, ox + dx * s.R * 1.3, oy + dy * s.R * 1.3);
      }
      if (s.t >= s.end) {
        for (const p of s.fam) {
          if (!p.alive) continue;
          const c = p.body.getWorldCenter();
          const m = this.itemFx(p);
          if (!(m && m.slice && this.vfx.play(m.slice, c.x, c.y, 0, { scale: 0.6 }))) this.fx.juice(c.x, c.y, p.juice, 0.5);
          this.removePiece(p, true);
          const d = this.dying[this.dying.length - 1]; if (d) { d.dur = 0.4; d.shrink = true; }
        }
        sfx('Slice_SmallPiece', { vol: 0.8 });
        this.storms.splice(i, 1);
        this.cuts++; this.boosterDone(4); this.emit();
      }
    }
  }

  closestOnSeg(ax, ay, bx, by, x, y) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    return [ax + dx * k, ay + dy * k];
  }
  worldPoly(body, poly) {
    const p = body.getPosition(), a = body.getAngle(), c = Math.cos(a), s = Math.sin(a);
    return poly.map(v => [p.x + v[0] * c - v[1] * s, p.y + v[0] * s + v[1] * c]);
  }
  pieceHit(p, ax, ay, bx, by) {
    for (const poly of p.ice > 0 ? [this.bboxPoly(p.polys, 0.06)] : p.polys) if (segHitsPoly(ax, ay, bx, by, this.worldPoly(p.body, poly))) return true;
    return false;
  }

  split(p, nx, ny, d, sdx = 0, sdy = 0) {
    const b = p.body, pos = b.getPosition(), ang = b.getAngle();
    const [lnx, lny] = rot(nx, ny, -ang);
    const ld = d - (nx * pos.x + ny * pos.y);
    const A2 = [], B2 = [];
    let aA = 0, aB = 0;
    for (const poly of p.polys) {
      const pa = clipHalf(poly, lnx, lny, ld, true), pb = clipHalf(poly, lnx, lny, ld, false);
      const sa = pa.length >= 3 ? Math.abs(polyArea(pa)) : 0, sb = pb.length >= 3 ? Math.abs(polyArea(pb)) : 0;
      if (sa > 0.002) { A2.push(simplify(pa, 8)); aA += sa; }
      if (sb > 0.002) { B2.push(simplify(pb, 8)); aB += sb; }
    }
    if (aA < 0.005 || aB < 0.005) return false;
    this.bake(p);
    const res = sliceGeometry(p.mesh.geometry, lnx, lny, ld, p.cap);
    if (!res.a || !res.b) return false;
    this.unsnap(p);
    // side A stays on the original body
    p.mesh.geometry = res.a;
    p.polys = A2; p.area = aA;
    this.setFixtures(p, A2);
    // side B: new body, same transform
    const q = Object.assign({}, p, {
      polys: B2, area: aB, nails: [], iceMesh: null,
      obj: new THREE.Group(), mesh: new THREE.Mesh(res.b, p.mats), alive: true,
    });
    q.obj.add(q.mesh); this.root.add(q.obj);
    const nb = this.world.createBody({ type: 'dynamic', position: V(pos.x, pos.y), angle: ang, angularDamping: 0.05, linearDamping: 0.05 });
    nb.setUserData({ piece: q }); q.body = nb;
    this.setFixtures(q, B2);
    nb.setLinearVelocity(b.getLinearVelocity()); nb.setAngularVelocity(b.getAngularVelocity());
    // nails stay with the side that holds them
    const keep = [];
    for (const n of p.nails) {
      const [lx, ly] = rot(n.x - pos.x, n.y - pos.y, -ang);
      const inA = A2.some(poly => pointInPoly2(lx, ly, poly));
      const inB = B2.some(poly => pointInPoly2(lx, ly, poly));
      if (!inA && inB) {
        this.world.destroyJoint(n.joint);
        n.joint = this.world.createJoint(pl.RevoluteJoint({}, this.ground, nb, V(n.x, n.y)));
        q.nails.push(n);
      } else keep.push(n);
    }
    p.nails = keep;
    // separation: push halves apart along the cut normal; small pieces get carried along the stroke
    const f = 1.6 * (SLICE_FORCE[p.group] ?? 1);
    for (const [pc, s] of [[p, 1], [q, -1]]) {
      const bd = pc.body, m = bd.getMass();
      bd.applyLinearImpulse(V(nx * f * s * m, ny * f * s * m), bd.getWorldCenter(), true);
      bd.applyAngularImpulse((Math.random() - 0.5) * 0.4 * bd.getInertia(), true);
      const vol = this.volume(pc);
      if (vol < SMALL_FORCE_VOLUME && !pc.nails.length) {
        bd.applyLinearImpulse(V(sdx * SMALL_CARRY * m, (sdy * SMALL_CARRY + 1.5) * m), bd.getWorldCenter(), true);
        bd.applyAngularImpulse((Math.random() - 0.5) * 3 * bd.getInertia(), true);
      }
      if (vol < SLIPPERY_VOLUME) pc.slippery = true;
      if (vol < DESTROY_VOLUME && !pc.nails.length) pc.dieAt = this.time + DESTROY_DELAY;
    }
    this.pieces.push(q);
    this.syncPiece(p); this.syncPiece(q);
    return true;
  }

  // snapped items rest on each other: kinematic bodies get no contacts, so adjacency is measured once at load
  buildSnapGraph() {
    const S = this.pieces.filter(p => p.snap);
    const box = p => { const pos = p.body.getPosition(); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const poly of p.polys) for (const v of this.worldPoly(p.body, poly)) { x0 = Math.min(x0, v[0]); y0 = Math.min(y0, v[1]); x1 = Math.max(x1, v[0]); y1 = Math.max(y1, v[1]); } return [x0, y0, x1, y1, pos.y]; };
    const B = S.map(box), M = 0.06;
    S.forEach((p, i) => { p.snapNbrs = []; p.snapBox = B[i]; });
    for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
      const a = B[i], b = B[j];
      if (a[0] - M > b[2] || b[0] - M > a[2] || a[1] - M > b[3] || b[1] - M > a[3]) continue;
      S[i].snapNbrs.push(S[j]); S[j].snapNbrs.push(S[i]);
    }
  }
  unsnap(p) {
    const list = p.snapGroup !== undefined && p.snapGroup !== null && p.snap ? this.pieces.filter(x => x.alive && x.snap && x.snapGroup === p.snapGroup) : [p];
    const freed = [];
    for (const x of list) {
      if (!x.snap) continue;
      x.snap = false; freed.push(x);
      x.body.setType('dynamic'); x.body.setAwake(true);
      // a perfectly symmetric stack would balance forever on a spike tip: give it the tiny wobble a real drop has
      x.body.setLinearVelocity(V((Math.random() - 0.5) * 0.3, 0)); x.body.setAngularVelocity((Math.random() - 0.5) * 0.6);
      for (const mv of this.movers) mv.list = mv.list.filter(it => it.th.body !== x.body);
    }
    // whatever no longer has anything holding it from below comes down too
    if (freed.length) this.settleSnaps();
  }

  // a snapped item stays put only while something holds it from below: an obstacle under it, or a held snapped
  // item under it (overlapping in x). Diagonal neighbours do not hold. Items authored with nothing beneath
  // them (floating formations) and route-driven items are anchors, so every authored layout keeps its start state.
  snapBelow(p) {
    const a = p.snapBox; if (!a) return [];
    const cy = (a[1] + a[3]) / 2, out = [];
    for (const n of p.snapNbrs || []) {
      const b = n.snapBox, ncy = (b[1] + b[3]) / 2;
      if (ncy > cy - 0.05 || b[3] > a[1] + (a[3] - a[1]) * 0.6) continue;
      if (Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.12) out.push(n);
    }
    return out;
  }
  obstacleUnder(p) {
    const pts = [];
    let y0 = 1e9, y1 = -1e9;
    for (const poly of p.polys) {
      const wp = this.worldPoly(p.body, poly);
      for (let i = 0; i < wp.length; i++) {
        const u = wp[i], w = wp[(i + 1) % wp.length];
        y0 = Math.min(y0, u[1]); y1 = Math.max(y1, u[1]);
        for (let k = 0; k < 4; k++) pts.push([u[0] + (w[0] - u[0]) * k / 4, u[1] + (w[1] - u[1]) * k / 4]);
      }
    }
    const lim = y0 + (y1 - y0) * 0.35;
    for (const v of pts) {
      if (v[1] > lim) continue;
      for (const d of [0.06, 0.14]) {
        const q = V(v[0], v[1] - d);
        let hit = false;
        this.world.queryAABB(pl.AABB(V(q.x - 0.01, q.y - 0.01), V(q.x + 0.01, q.y + 0.01)), f => {
          const u = f.getBody().getUserData();
          if (u && u.obstacle && f.testPoint(q)) { hit = true; return false; }
          return true;
        });
        if (hit) return true;
      }
    }
    return false;
  }
  heldSet() {
    const S = this.pieces.filter(p => p.alive && p.snap);
    const held = new Set(S.filter(p => p.snapAnchor || p.obsSup));
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of S) if (!held.has(p) && this.snapBelow(p).some(n => held.has(n))) { held.add(p); grew = true; }
    }
    return { S, held };
  }
  initSnapSupport() {
    const moving = new Set();
    for (const mv of this.movers) for (const it of mv.list) moving.add(it.th.body);
    // anchors: route-driven items, and items authored with nothing at all beneath them (floating art)
    for (const p of this.pieces) if (p.snap) { p.obsSup = this.obstacleUnder(p); p.snapAnchor = moving.has(p.body) || (!p.obsSup && !this.snapBelow(p).length); }
  }
  settleSnaps() {
    if (this.settling) return;
    this.settling = true;
    const { S, held } = this.heldSet();
    for (const p of S) if (!held.has(p) && p.snap) this.unsnap(p);
    this.settling = false;
  }

  crackIce(p) {
    p.ice--;
    const q = p.body.getPosition();
    if (!this.vfx.play(p.ice > 0 ? 'P_VFX_Ice_Slice' : 'P_VFX_Ice_Shatter', q.x, q.y, 0, { scale: Math.min(1.4, Math.max(0.7, Math.sqrt(p.area))) })) this.fx.shards(q.x, q.y, 'ice', p.ice > 0 ? 10 : 22, Math.sqrt(p.area) * 0.8);
    this.unsnap(p);
    if (p.ice > 0) {
      sfx('Game_Ice_Crack');
      p.iceMesh.material = material('M_Ice_Mobile_Layers' + Math.min(3, p.ice));
    } else {
      sfx('Game_Ice_Break_fix');
      p.obj.remove(p.iceMesh); p.iceMesh = null;
      this.setFixtures(p, p.polys);
    }
    haptic(10);
  }

  explode(p, fail = true) {
    const q = p.body.getPosition();
    if (!this.vfx.play(q.y < CATCH_Y + 0.6 ? 'P_VFX_BombExplosion_Grinder' : 'P_VFX_BombExplosion', q.x, q.y, 0)) this.fx.explosion(q.x, q.y);
    sfx('Game_Bomb_Explode'); haptic(80);
    this.removePiece(p, false, true);
    for (const o of this.pieces) {
      if (!o.alive || o.body.getType() !== 'dynamic') continue;
      const c = o.body.getWorldCenter(); const dx = c.x - q.x, dy = c.y - q.y, dd = Math.hypot(dx, dy);
      if (dd < 4) { const k = (4 - dd) * (fail ? 2.5 : 0.8) * o.body.getMass() / Math.max(0.3, dd); o.body.applyLinearImpulse(V(dx * k / dd, dy * k / dd), c, true); }
    }
    this.fx.shake(fail ? 0.5 : 0.25, 0.35);
    if (fail) this.finish(false, 'bomb', 1.1);
  }

  volume(p) { return p.area * (p.depth || 1) * VOLUME_FILL; }

  mixMaterials(c) {
    const fa = c.getFixtureA(), fb = c.getFixtureB();
    const ma = this.matOf(fa.getBody()), mb = this.matOf(fb.getBody());
    c.setFriction(combine(ma[0], mb[0], ma[2], mb[2]));
    c.setRestitution(combine(ma[1], mb[1], ma[3], mb[3]));
  }
  matOf(body) {
    const u = body.getUserData();
    if (u && u.piece) return PMAT[u.piece.slippery ? 'slippery' : GROUP_MAT[u.piece.group] || 'default'];
    if (u && u.obstacle) return PMAT.obstacle;
    return PMAT.wall;
  }

  removePiece(p, counts = true, silent = false) {
    if (!p.alive) return;
    p.alive = false;
    for (const n of p.nails) { try { this.world.destroyJoint(n.joint); } catch (e) { } if (n.mesh) this.root.remove(n.mesh); }
    p.nails = [];
    this.world.destroyBody(p.body);
    if (counts && p.progress) this.removedWeight += p.area;
    if (silent) this.root.remove(p.obj);
    else this.dying.push({ p, t: 0 });
    this.emit();
  }

  grind(p) {
    const q = p.body.getPosition();
    const vel = p.body.getLinearVelocity();
    this.removePiece(p, true);
    const d = this.dying[this.dying.length - 1]; if (d) { d.vx = vel.x * 0.2; d.grind = true; d.dur = 0.5; d.x0 = d.p.obj.position.x; }
    const m = this.itemFx(p);
    const sc = Math.min(1.5, Math.max(0.7, Math.cbrt(this.volume(p) / 1.2)));
    const gx = Math.max(-2.9, Math.min(2.9, q.x));
    if (!(m && m.grind && this.vfx.play(m.grind, gx, GRIND_FX_Y, 0, { scale: sc }))) this.fx.juice(q.x, -3.4, p.juice, Math.min(1.6, 0.5 + Math.sqrt(p.area) * 0.6));
    if (m && m.gsplash) this.vfx.play(m.gsplash, gx, GRIND_FX_Y + 0.6, WALL_Z, { color: m.gsplashC, scale: sc });
    sfx(p.sndGrind, { vol: 0.9 });
    sfx('Grinder_Catch', { vol: 0.5, minGap: 0.08 });
    haptic(8);
  }

  // render between the last two 50 Hz physics states
  interpolate(k) {
    const lerp = (o, a, b) => {
      let da = b[2] - a[2]; if (da > Math.PI) da -= 2 * Math.PI; else if (da < -Math.PI) da += 2 * Math.PI;
      o.position.x = a[0] + (b[0] - a[0]) * k; o.position.y = a[1] + (b[1] - a[1]) * k; o.rotation.z = a[2] + da * k;
    };
    for (const p of this.pieces) if (p.alive && p.prev && p.cur) lerp(p.obj, p.prev, p.cur);
    for (const ob of this.obstacles) if (ob.prev && ob.cur) lerp(ob.obj, ob.prev, ob.cur);
  }

  // ---------- loop ----------
  frame() {
    const now = performance.now();
    let dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    for (const r of this.rollers || []) r.rotation.z += r.userData.dir * dt * 3.2;
    if (this.world && !this.paused && !(this.extPaused && this.extPaused())) {
      if (this.onTick && this.state === 'play') this.onTick(dt);
      this.acc += dt;
      let steps = 0;
      while (this.acc >= STEP && steps < 4) {
        this.step(STEP); this.acc -= STEP; steps++;
      }
      if (steps === 4) this.acc = 0;
      this.interpolate(this.acc / STEP);
    }
    // dying pieces animation
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i]; d.t += dt;
      const k = d.t / (d.dur || 0.35);
      if (k >= 1) { this.root.remove(d.p.obj); this.dying.splice(i, 1); continue; }
      if (d.shrink) { d.p.obj.scale.setScalar(Math.max(0.001, 1 - k * k)); continue; }
      if (d.grind) {
        d.p.obj.position.y -= dt * 2.2;
        d.p.obj.position.x = (d.x0 ?? d.p.obj.position.x) + Math.sin(d.t * 70) * 0.04 * (1 - k);
        d.p.obj.scale.setScalar(Math.max(0.001, 1 - k * 0.9));
        continue;
      }
      d.p.obj.position.y -= dt * 3;
      d.p.obj.position.x += (d.vx || 0) * dt;
      d.p.obj.scale.setScalar(1 - k * 0.85);
    }
    this.fx.update(dt);
    this.vfx.update(dt);
    const [sx, sy] = this.fx.shakeOffset();
    this.camera.position.set(sx, this.camY + sy, CAM_DIST);
    this.renderer.render(this.scene, this.camera);
    this.fx.draw();
  }

  step(dt) {
    this.time += dt;
    if (this.infinite > 0) {
      this.infinite = Math.max(0, this.infinite - dt);
      this.hooks.onInfinite && this.hooks.onInfinite(this.infinite / (this.infiniteMax || INFINITE_TIME), this.infinite);
    }
    this.updateNinja(dt);
    this.updateStorms(dt);
    this.updateMovers(dt);
    this.updateSpawners(dt);
    this.world.step(dt, 8, 3);
    this.processPending();
    for (const ob of this.obstacles) {
      if (ob.body.getType() === 'static') continue;
      const q = ob.body.getPosition();
      ob.prev = ob.cur || [q.x, q.y, ob.body.getAngle()];
      ob.cur = [q.x, q.y, ob.body.getAngle()];
      ob.obj.position.set(q.x, q.y, 0); ob.obj.rotation.z = ob.body.getAngle();
    }
    let moving = false;
    for (const p of this.pieces) {
      if (!p.alive) continue;
      this.syncPiece(p);
      // caught by the grinder?
      let minY = 1e9;
      const pos = p.body.getPosition(), a = p.body.getAngle(), c = Math.cos(a), s = Math.sin(a);
      for (const poly of p.polys) for (const v of poly) { const y = pos.y + v[0] * s + v[1] * c; if (y < minY) minY = y; }
      if (this.mode === 'bonus') { if (this.bonus && this.bonus.offField(p, minY)) continue; }
      else if (minY < CATCH_Y && p.body.getType() === 'dynamic') {
        if (p.bomb) { this.explode(p, false); continue; }
        this.grind(p); continue;
      }
      if (pos.y < -12) { this.removePiece(p, true); continue; }
      if (p.dieAt && this.time >= p.dieAt && !p.nails.length) {
        { const m = this.itemFx(p); if (!(m && m.slice && this.vfx.play(m.slice, pos.x, pos.y, 0, { scale: 0.45 }))) this.fx.juice(pos.x, pos.y, p.juice, 0.35); }
        sfx('Slice_SmallPiece', { vol: 0.5, minGap: 0.06 });
        this.removePiece(p, true);
        const d = this.dying[this.dying.length - 1]; if (d) { d.dur = DESTROY_DURATION; d.shrink = true; }
        continue;
      }
      if (p.area < MIN_PIECE_AREA && !p.nails.length) {
        this.fx.juice(pos.x, pos.y, p.juice, 0.3); this.removePiece(p, true); continue;
      }
      if (p.body.isAwake() && p.body.getType() === 'dynamic') {
        const v = p.body.getLinearVelocity();
        if (Math.abs(v.x) + Math.abs(v.y) > 0.15 || Math.abs(p.body.getAngularVelocity()) > 0.2) moving = true;
      }
    }
    this.pieces = this.pieces.filter(p => p.alive);
    if (this.mode === 'bonus') { if (this.bonus) this.bonus.step(dt); return; }
    if (this.state !== 'play') return;
    const queued = this.spawners.some(s => s.queue.length);
    const prog = this.totalWeight > 0 ? this.removedWeight / this.totalWeight : 1;
    if (prog >= 0.999 && !queued) { this.finish(true); return; }
    if (!this.pieces.some(p => p.progress) && !queued && this.time > 0.5) { this.finish(true); return; }
    if (prog > (this.lastProg || 0) + 1e-4) { this.lastProg = prog; this.gainT = 0; } else this.gainT = (this.gainT || 0) + dt;
    if (this.moves <= 0 && this.infinite <= 0 && !this.ninja && !this.storms.length && !this.boosterMode) {
      // out of moves: lose as soon as nothing more can reach the grinder. Everything at rest, or no progress for a
      // while with nothing falling (items riding a moving platform, a seesaw or a spinner never "rest").
      this.idleT = moving ? 0 : this.idleT + dt;
      const falling = this.pieces.some(p => p.alive && p.progress && p.body.getType() === 'dynamic' && p.body.getLinearVelocity().y < -1.5);
      if (falling) this.gainT = Math.min(this.gainT, 1);
      if (this.idleT > 1.1 || this.gainT > 2.4 || this.time > 600) this.finish(false, 'moves');
    }
  }

  finish(win, reason, delay = 0.6) {
    if (this.state !== 'play') return;
    this.state = win ? 'won' : 'lost';
    setTimeout(() => {
      if (win) { this.hooks.onWin && this.hooks.onWin(); }
      else this.hooks.onFail && this.hooks.onFail(reason);
    }, delay * 1000);
  }

  // ---------- input ----------
  bindInput() {
    const el = this.fxCanvas;
    let down = null;
    const pt = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    // Bonus round: a free-drawn blade (bonus.js), no guide line
    const bonusBlade = () => this.mode === 'bonus' && this.bonus;
    el.addEventListener('pointerdown', e => {
      if (this.paused || this.state !== 'play' || this.ninja) return;
      if (bonusBlade()) {
        try { el.setPointerCapture(e.pointerId); } catch (err) { }
        const [x, y] = pt(e); down = { x, y, id: e.pointerId, blade: true };
        this.bonus.down(x, y, e.timeStamp);
        this.hooks.onTouch && this.hooks.onTouch();
        return;
      }
      if (this.mode === 'bonus' ? !(this.bonus && this.bonus.canSwipe()) : this.moves <= 0 && this.infinite <= 0 && !this.boosterMode) { this.hooks.onNoMoves && this.hooks.onNoMoves(); return; }
      const [x, y] = pt(e);
      if (this.boosterMode === 4) {
        const r = this.startStorm(x, y);
        if (r === 'cant') this.hooks.onWarn && this.hooks.onWarn("Slice Storm can't cut this!");
        else if (r === 'ok') this.hooks.onBoosterStart && this.hooks.onBoosterStart(4);
        return;
      }
      try { el.setPointerCapture(e.pointerId); } catch (err) { }
      down = { x, y, id: e.pointerId };
      if (this.boosterMode === 3) { this.fx.path = [[x, y]]; return; }
      this.fx.guide = { ax: x, ay: y, bx: x, by: y, flame: this.boosterMode === 2 };
      this.hooks.onTouch && this.hooks.onTouch();
    });
    el.addEventListener('pointermove', e => {
      if (!down || e.pointerId !== down.id) return;
      const [x, y] = pt(e);
      if (down.blade) {
        if (!bonusBlade() || this.paused || this.state !== 'play') { if (this.bonus) this.bonus.up(); down = null; return; }
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
        if (evs.length > 1) for (const c of evs) { const [cx, cy] = pt(c); this.bonus.move(cx, cy, c.timeStamp); }
        else this.bonus.move(x, y, e.timeStamp);
        return;
      }
      if (this.boosterMode === 3 && this.fx.path) { const l = this.fx.path[this.fx.path.length - 1]; if (Math.hypot(x - l[0], y - l[1]) > 6) this.fx.path.push([x, y]); return; }
      if (!this.fx.guide) return;
      const g = this.fx.guide; g.bx = x; g.by = y;
      // preview blade-proof stop
      const [ax, ay] = this.toWorld(g.ax, g.ay), [bx, by] = this.toWorld(x, y);
      const stop = this.bladeStop(ax, ay, bx, by);
      if (stop) { const s = this.project(stop[0], stop[1], 0); g.cx = s.x; g.cy = s.y; } else { delete g.cx; delete g.cy; }
    });
    const up = e => {
      if (!down || e.pointerId !== down.id) return;
      if (down.blade) { down = null; if (bonusBlade()) this.bonus.up(); return; }
      const [x, y] = pt(e);
      if (this.boosterMode === 3) {
        const path = this.fx.path || []; path.push([x, y]); down = null;
        if (!this.startNinja(path)) this.fx.path = null;
        else this.hooks.onBoosterStart && this.hooks.onBoosterStart(3);
        return;
      }
      if (!this.fx.guide) { down = null; return; }
      const a = this.toWorld(down.x, down.y), b = this.toWorld(x, y);
      down = null; this.fx.guide = null;
      this.cut(a[0], a[1], b[0], b[1]);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', () => { if (down && down.blade && bonusBlade()) this.bonus.up(); down = null; this.fx.guide = null; if (this.boosterMode === 3) this.fx.path = null; });
  }
  bladeStop(ax, ay, bx, by) {
    let tMin = 1, hit = null;
    for (const ob of this.obstacles) {
      const bp = ob.o.bladeProof; if (!bp || !(bp.all || (bp.edges || []).length)) continue;
      const wp = this.worldPoly(ob.body, ob.poly), n = wp.length;
      for (let i = 0; i < n; i++) {
        if (!bp.all) { const authored = ob.o._rev ? (n - 2 - i + n) % n : i; if (!(bp.edges || []).includes(authored)) continue; }
        const t = segX(ax, ay, bx, by, wp[i][0], wp[i][1], wp[(i + 1) % n][0], wp[(i + 1) % n][1]);
        if (t !== null && t < tMin) { tMin = t; hit = [ax + (bx - ax) * t, ay + (by - ay) * t]; }
      }
    }
    return hit;
  }

  // world position of the first progress piece (tutorial hand)
  hintTarget() {
    const p = this.pieces.find(x => x.alive && x.progress);
    if (!p) return null;
    const q = p.body.getPosition();
    return this.project(q.x, q.y, 0);
  }
}

// ---------- helpers ----------
// a cartoon bomb for Bomb items (the export kept only their round collider): glossy black ball, metal cap, fuse
let bombMat = null;
function bombMaterial() {
  return bombMat || (bombMat = new THREE.MeshStandardMaterial({ color: 0x23262e, roughness: 0.25, metalness: 0.3 }));
}
function bombMesh(body) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 28, 20), body));
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.14, 16), new THREE.MeshStandardMaterial({ color: 0x8a8f99, roughness: 0.35, metalness: 0.7 }));
  cap.position.set(0.12, 0.47, 0); cap.rotation.z = -0.25; g.add(cap);
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0.14, 0.52, 0), new THREE.Vector3(0.2, 0.68, 0), new THREE.Vector3(0.36, 0.74, 0), new THREE.Vector3(0.46, 0.7, 0)]);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.035, 6), new THREE.MeshStandardMaterial({ color: 0x9a6a3a, roughness: 0.8 })));
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffd84a }));
  spark.position.set(0.47, 0.7, 0); g.add(spark);
  const hi = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
  hi.position.set(-0.2, 0.22, 0.4); hi.scale.set(1, 0.7, 0.4); g.add(hi);
  g.geometry = new THREE.BufferGeometry();
  return g;
}

function convex(poly) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], c = poly[(i + 2) % poly.length];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cr) < 1e-9) continue;
    const s = Math.sign(cr);
    if (!sign) sign = s; else if (s !== sign) return false;
  }
  return true;
}
function triangulate(poly) {
  const pts = poly.map(p => new THREE.Vector2(p[0], p[1]));
  let faces = [];
  try { faces = THREE.ShapeUtils.triangulateShape(pts, []); } catch (e) { }
  const out = [];
  for (const f of faces) {
    const t = [poly[f[0]], poly[f[1]], poly[f[2]]];
    const a = polyArea(t);
    if (Math.abs(a) < 1e-5) continue;
    out.push(a < 0 ? t.reverse() : t);
  }
  return out;
}
function roundedPoly(poly, rad) {
  const n = poly.length, sh = new THREE.Shape();
  for (let i = 0; i < n; i++) {
    const p = poly[i], a = poly[(i + n - 1) % n], b = poly[(i + 1) % n];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    if (la < 1e-6 || lb < 1e-6) { if (i === 0) sh.moveTo(p[0], p[1]); else sh.lineTo(p[0], p[1]); continue; }
    const r = Math.min(rad, la * 0.35, lb * 0.35);
    const p1 = [p[0] + (a[0] - p[0]) / la * r, p[1] + (a[1] - p[1]) / la * r];
    const p2 = [p[0] + (b[0] - p[0]) / lb * r, p[1] + (b[1] - p[1]) / lb * r];
    if (i === 0) sh.moveTo(p1[0], p1[1]); else sh.lineTo(p1[0], p1[1]);
    sh.quadraticCurveTo(p[0], p[1], p2[0], p2[1]);
  }
  sh.closePath();
  return sh;
}
function roundedRect(x, y, w, h, r) {
  const s = new THREE.Shape();
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
const stripeCache = new Map();
function stripeMat(base) {
  if (stripeCache.has(base)) return stripeCache.get(base);
  const t = base.map.clone(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true;
  const m = base.clone(); m.map = t;
  stripeCache.set(base, m);
  return m;
}
