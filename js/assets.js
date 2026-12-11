// Asset loading: item meshes/materials exported from the Unity bundle (tools/exitems.py)
import * as THREE from '../vendor/three.module.min.js';

export const A = {
  db: null, bin: null, sounds: null, order: null,
  geo: new Map(),       // mesh id -> BufferGeometry (three coords, z flipped)
  mat: new Map(),       // material name -> THREE.Material
  tex: new Map(),
  variant: new Map(),   // item key -> {geom, mats, hulls, ...}
};

const texLoader = new THREE.TextureLoader();

export async function loadAll(onProgress) {
  const steps = [
    fetch('data/items.json').then(r => r.json()).then(j => A.db = j),
    fetch('data/meshes.bin').then(r => r.arrayBuffer()).then(b => A.bin = b),
    fetch('data/sounds.json').then(r => r.json()).then(j => A.sounds = j),
    fetch('data/levels/order.json').then(r => r.json()).then(j => A.order = j),
    document.fonts && new FontFace('BangoPro', 'url(assets/fonts/BangoPro.ttf)').load().then(f => document.fonts.add(f)).catch(() => {}),
  ];
  let done = 0;
  await Promise.all(steps.map(p => Promise.resolve(p).then(() => onProgress && onProgress(++done / steps.length))));
  // preload the textures used by items
  const names = new Set();
  for (const m of Object.values(A.db.materials)) if (m.map) names.add(m.map);
  await Promise.all([...names].map(n => texture(n, true)));
}

export function texture(name, wait) {
  if (A.tex.has(name)) return wait ? A.tex.get(name).ready : A.tex.get(name);
  let res;
  const ready = new Promise(r => res = r);
  const t = texLoader.load(`assets/tex/${name}.webp`, () => res(t), undefined, () => res(t));
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.ready = ready;
  A.tex.set(name, t);
  return wait ? ready : t;
}

// ---------- geometry ----------
export function geometry(id) {
  id = String(id);
  if (A.geo.has(id)) return A.geo.get(id);
  const e = A.db.meshes[id];
  const vc = e.vc;
  const pos = new Float32Array(A.bin, e.pos, vc * 3).slice();
  for (let i = 2; i < pos.length; i += 3) pos[i] = -pos[i];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (e.nrm !== undefined) {
    const raw = new Int8Array(A.bin, e.nrm, vc * 4);
    const n = new Float32Array(vc * 3);
    for (let i = 0; i < vc; i++) { n[i * 3] = raw[i * 4] / 127; n[i * 3 + 1] = raw[i * 4 + 1] / 127; n[i * 3 + 2] = -raw[i * 4 + 2] / 127; }
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  }
  if (e.uv !== undefined) {
    const uv = new Float32Array(A.bin, e.uv, vc * 2).slice();
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  } else g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vc * 2), 2));
  // index: concatenate submeshes into groups, flip winding (z mirror)
  let total = 0; for (const s of e.sub) total += s[1];
  const idx = new Uint32Array(total);
  let o = 0;
  e.sub.forEach((s, si) => {
    const src = s[2] === 4 ? new Uint32Array(A.bin, s[0], s[1]) : new Uint16Array(A.bin, s[0], s[1]);
    for (let i = 0; i < s[1]; i += 3) { idx[o + i] = src[i]; idx[o + i + 1] = src[i + 2]; idx[o + i + 2] = src[i + 1]; }
    g.addGroup(o, s[1], si);
    o += s[1];
  });
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  if (!g.attributes.normal) g.computeVertexNormals();
  g.computeBoundingSphere();
  A.geo.set(id, g);
  return g;
}

// ---------- materials ----------
const C = (c, f = 1) => new THREE.Color().setRGB(Math.min(1, c[0] * f), Math.min(1, c[1] * f), Math.min(1, c[2] * f), THREE.SRGBColorSpace);

// materials the export lost their colour on (white, no map). Mango and the eggplant body are UV-mapped onto the fruit
// atlas like the other fruits; the beet's UVs land on a white patch, so it gets a flat beet red.
const ATLAS = { map: '_T_Fruits_Texture_Atlas_RuntimePreserved', mapKey: '_AlbedoMap', tile: [1, 1, 0, 0] };
const MAT_FIX = {
  M_Obj_Mango: ATLAS,
  M_Obj_Eggplant: ATLAS,
  M_Obj_Beet: { color: [0.55, 0.07, 0.24, 1] },
};
export function material(name, opts = {}) {
  const key = name + (opts.tint ? '|' + opts.tint : '');
  if (A.mat.has(key)) return A.mat.get(key);
  const d0 = A.db.materials[name] || { color: [0.8, 0.8, 0.8, 1] };
  const d = MAT_FIX[name] ? { ...d0, ...MAT_FIX[name] } : d0;
  let m;
  const sh = d.shader || '';
  if (sh.includes('Fragile Ice')) {
    m = new THREE.MeshStandardMaterial({ color: 0x7cc4ff, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.68, emissive: 0x2a7fd0, emissiveIntensity: 0.35 });
    m.userData.glass = true;
  } else if (sh.includes('Ice Mobile')) {
    m = new THREE.MeshStandardMaterial({ color: 0xcdeeff, roughness: 0.05, metalness: 0.0, transparent: true, opacity: 0.55, emissive: 0x3a8fd0, emissiveIntensity: 0.3, depthWrite: false });
  } else if (sh.includes('Rainbow')) {
    m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, vertexColors: false });
    m.userData.rainbow = true;
  } else {
    const col = d.color || [1, 1, 1, 1];
    const mk = sh.startsWith('MK/') || sh.includes('Fruit Studio');
    m = new THREE.MeshStandardMaterial({
      color: C(col, mk ? 1.05 : 1),
      roughness: Math.max(0.18, 1 - (d.smooth ?? 0.5) * 0.95),
      metalness: Math.min(0.6, d.metal || 0),
    });
    if (d.map && d.mapKey !== '_ReflectionTex' && d.mapKey !== '_NoiseMap') {
      const t = texture(d.map);
      m.map = t;
      if (d.tile && (d.tile[0] !== 1 || d.tile[1] !== 1 || d.tile[2] || d.tile[3])) {
        const t2 = t.clone(); t2.repeat.set(d.tile[0], d.tile[1]); t2.offset.set(d.tile[2], d.tile[3]); t2.needsUpdate = true; m.map = t2;
      }
      if (d.mapKey === '_FleshTex') m.userData.flesh = true;
    }
    if (d.emis) { m.emissive = C(d.emis); m.emissiveIntensity = 0.35; }
    if (d.transparent) { m.transparent = true; m.opacity = (d.color && d.color[3]) || 1; }
  }
  m.name = name;
  A.mat.set(key, m);
  return m;
}

// ---------- item variants ----------
const S = new THREE.Matrix4().makeScale(1, 1, -1);
export function variant(key, group, color) {
  const k = `${key}|${group}|${color}`;
  const items = A.db.items;
  let it = items[k] || items[`${key}|${group}|-1`] || items[`${key}|0|${color}`] || items[`${key}|0|-1`];
  if (!it) {
    const alt = Object.keys(items).find(x => x.startsWith(key + '|'));
    it = alt && items[alt];
  }
  if (!it) return null;
  const id = it.name;
  if (A.variant.has(id)) return A.variant.get(id);
  // merge parts into one geometry with material groups
  const mats = []; const matIndex = new Map();
  const geoms = [];
  for (const p of it.parts) {
    const g0 = geometry(p.mesh);
    const m4 = new THREE.Matrix4().set(...p.m.flat());
    const mm = S.clone().multiply(m4).multiply(S);
    const g = g0.clone(); g.applyMatrix4(mm);
    if (mm.determinant() < 0) flipWinding(g);
    g.groups.forEach(gr => {
      const name = p.mats[gr.materialIndex] || p.mats[p.mats.length - 1];
      if (!matIndex.has(name)) { matIndex.set(name, mats.length); mats.push(name); }
      gr.materialIndex = matIndex.get(name);
    });
    geoms.push(g);
  }
  const geom = geoms.length === 1 ? geoms[0] : mergeGeoms(geoms);
  geom.computeBoundingBox(); geom.computeBoundingSphere();
  const hulls = it.cols.map(c => c.hull.map(p => [p[0], p[1], -p[2]]));
  const capName = it.cap || null;
  const v = { id, key, group, color, geom, mats, hulls, cap: capName, snd: it.snd || [], juice: it.juice };
  A.variant.set(id, v);
  return v;
}

function flipWinding(g) {
  const ix = g.index.array;
  for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
}

function mergeGeoms(list) {
  let vc = 0, ic = 0;
  for (const g of list) { vc += g.attributes.position.count; ic += g.index.count; }
  const pos = new Float32Array(vc * 3), nrm = new Float32Array(vc * 3), uv = new Float32Array(vc * 2), idx = new Uint32Array(ic);
  const out = new THREE.BufferGeometry();
  let vo = 0, io = 0;
  const groups = [];
  for (const g of list) {
    pos.set(g.attributes.position.array, vo * 3);
    nrm.set(g.attributes.normal.array, vo * 3);
    uv.set(g.attributes.uv.array, vo * 2);
    for (const gr of g.groups) {
      for (let i = 0; i < gr.count; i++) idx[io + i] = g.index.array[gr.start + i] + vo;
      groups.push([io, gr.count, gr.materialIndex]); io += gr.count;
    }
    vo += g.attributes.position.count;
  }
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  for (const [s, c, m] of groups) out.addGroup(s, c, m);
  return out;
}

export function propGeometry(name) {
  const id = A.db.props[name] ?? Object.entries(A.db.props).find(([k]) => k.includes(name))?.[1];
  return id !== undefined ? geometry(id) : null;
}
