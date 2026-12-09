// Level QA harness: runs inside the game page (uses window.__game), no rendering.
//   const H = await import('/tools/leveldesign/harness.js');
//   await H.run({ set: 'levels', files: [1,2,3] })  -> per-level report
// settle: progress gained / pieces lost with no cut at all (should stay ~0: nothing may fall on its own)
// bot:    greedy "cut the biggest stuck stuff" player, records progress after every move
import { audioState } from '../../js/audio.js';

const STEP = 0.02;
const yieldNow = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

function sim(g, t) { const n = Math.round(t / STEP); for (let i = 0; i < n && g.world; i++) g.step(STEP); }
function moving(g) {
  for (const p of g.pieces) {
    if (!p.alive || p.body.getType() !== 'dynamic') continue;
    const v = p.body.getLinearVelocity();
    if (Math.abs(v.x) + Math.abs(v.y) > 0.25 || Math.abs(p.body.getAngularVelocity()) > 0.4) return true;
  }
  return false;
}
function settle(g, maxT = 3) { let t = 0; sim(g, 0.3); t += 0.3; while (t < maxT && moving(g)) { sim(g, 0.2); t += 0.2; } return t; }
const progress = g => g.totalWeight > 0 ? Math.min(1, g.removedWeight / g.totalWeight) : 1;

// visible play field on a 370x800 phone, below the HUD and above the booster bar (fixed so results do not depend
// on the tab's size or on whether a level is on screen)
function viewRect() { return { x0: -3.3, x1: 3.3, y0: -3.85, y1: 7.71 }; }
function clipLine(cx, cy, ang, R) {
  const dx = Math.cos(ang), dy = Math.sin(ang);
  let t0 = -20, t1 = 20;
  const clip = (p, q) => { if (Math.abs(p) < 1e-9) return q >= 0; const r = q / p; if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; } return true; };
  if (!(clip(-dx, cx - R.x0) && clip(dx, R.x1 - cx) && clip(-dy, cy - R.y0) && clip(dy, R.y1 - cy))) return null;
  if (t1 - t0 < 0.3) return null;
  return [cx + dx * t0, cy + dy * t0, cx + dx * t1, cy + dy * t1];
}

function bestCut(g, R) {
  const live = g.pieces.filter(p => p.alive && !p.unselectable);
  const inView = p => { const c = p.body.getWorldCenter(); return c.y >= R.y0 && c.y <= R.y1; };
  const cand = live.filter(p => (p.progress || p.ice > 0) && inView(p)).sort((a, b) => b.area - a.area).slice(0, 14);
  let best = null, bs = 0;
  for (const p of cand) {
    const c = p.body.getWorldCenter();
    if (c.y < R.y0 || c.y > R.y1) continue;
    for (const deg of [0, 30, 60, 90, 120, 150]) {
      const L = clipLine(c.x, c.y, deg * Math.PI / 180, R); if (!L) continue;
      let s = 0;
      for (const q of live) {
        if (!g.pieceHit(q, L[0], L[1], L[2], L[3])) continue;
        if (q.bomb) s -= (q.hits || 0) >= 2 ? 1000 : 3;
        else if (q.solid) s -= 0.05;
        else if (q.ice > 0) s += 0.4 * q.area;
        else if (q.progress) s += q.area * (q.snap ? 1.3 : 1);
      }
      if (s > bs) { bs = s; best = L; }
    }
  }
  return best;
}

export async function runOne(json, tag = 0, opt = {}) {
  const g = window.__game;
  const hooks = g.hooks; g.hooks = {};
  const frame = g.frame; g.frame = () => {};
  const snd = audioState.sound; audioState.sound = false;
  const shake = g.fx.shake; g.fx.shake = () => {};
  const res = { moves: json.moveCount };
  try {
    g.load(json, tag); g.paused = true; g.state = 'play';
    const n0 = g.pieces.filter(p => p.alive).length;
    // initial overlap check: fastest piece after 0.2 s
    sim(g, 0.2);
    let vmax = 0; for (const p of g.pieces) if (p.alive) { const v = p.body.getLinearVelocity(); vmax = Math.max(vmax, Math.hypot(v.x, v.y)); }
    res.burst = +vmax.toFixed(2);
    settle(g, 3.5); sim(g, 1);
    res.leak = +progress(g).toFixed(3);
    res.lost = n0 - g.pieces.filter(p => p.alive).length;
    if (opt.settleOnly) return res;
    const R = viewRect(g);
    const curve = [];
    let used = 0;
    for (let m = 0; m < json.moveCount && g.state === 'play'; m++) {
      const L = bestCut(g, R);
      if (!L) { sim(g, 1); if (!bestCut(g, R)) { res.stuck = g.pieces.filter(p => p.alive && p.progress).slice(0, 6).map(p => { const c = p.body.getWorldCenter(); return [+c.x.toFixed(2), +c.y.toFixed(2), +p.area.toFixed(2), p.body.getType()[0], p.snap ? 1 : 0]; }); break; } m--; continue; }
      g.paused = false; g.cut(L[0], L[1], L[2], L[3]); g.paused = true;
      used++;
      settle(g, 3);
      curve.push(+progress(g).toFixed(3));
      if (progress(g) >= 0.999) break;
      if (m % 3 === 2) await yieldNow();
    }
    // let the last pieces finish falling
    sim(g, 2);
    res.used = used; res.final = +progress(g).toFixed(3); res.won = progress(g) >= 0.999 || g.state === 'won';
    res.curve = curve;
    // moves needed to reach 50% / 90%
    res.m50 = curve.findIndex(v => v >= 0.5) + 1 || null;
    res.m90 = curve.findIndex(v => v >= 0.9) + 1 || null;
  } catch (e) { res.error = String(e && e.message || e); }
  finally {
    g.hooks = hooks; g.frame = frame; audioState.sound = snd; g.fx.shake = shake; g.clear(); g.paused = true;
  }
  return res;
}

export async function run({ set = 'levels', files = [], settleOnly = false, onEach } = {}) {
  const out = {};
  for (const f of files) {
    const json = await fetch(`data/${set}/${f}.json?t=${Date.now()}`).then(r => r.json());
    out[f] = await runOne(json, json.tag || 0, { settleOnly });
    onEach && onEach(f, out[f]);
    await yieldNow();
  }
  return out;
}

// ---------------------------------------------------------------- new-set pipeline
// bake: let a generated level settle with no cuts, then store every free item's resting position + angle
export function bake(json) {
  const g = window.__game;
  const hooks = g.hooks; g.hooks = {};
  const frame = g.frame; g.frame = () => {};
  const snd = audioState.sound; audioState.sound = false;
  const shake = g.fx.shake; g.fx.shake = () => {};
  const out = JSON.parse(JSON.stringify(json));
  const info = {};
  try {
    g.load(json, json.tag || 0); g.paused = true; g.state = 'play';
    const n0 = g.pieces.filter(p => p.alive).length;
    sim(g, 0.2);
    let vmax = 0; for (const p of g.pieces) if (p.alive) { const v = p.body.getLinearVelocity(); vmax = Math.max(vmax, Math.hypot(v.x, v.y)); }
    info.burst = +vmax.toFixed(2);
    settle(g, 5); sim(g, 1.5);
    info.leak = +progress(g).toFixed(3);
    info.lost = n0 - g.pieces.filter(p => p.alive).length;
    // pieces are created in spawn order (one per spec); map back by spec identity
    const bySpec = new Map(); for (const p of g.pieces) if (!bySpec.has(p.spec)) bySpec.set(p.spec, p);
    const specs = g.level.spawns || [];
    const keep = [];
    let high = 0;
    specs.forEach((s, i) => {
      const p = bySpec.get(s);
      const o = out.spawns[i];
      if (!p || !p.alive) return; // fell out on its own: drop it from the level (reported as lost)
      if (p.body.getType() === 'dynamic') {
        const pos = p.body.getPosition();
        o.position = { x: +pos.x.toFixed(4), y: +pos.y.toFixed(4) };
        const a = p.body.getAngle() * 180 / Math.PI;
        if (Math.abs(a) > 0.01) o.angle = +a.toFixed(2); else delete o.angle;
        if (pos.y > 9.5) high++;
      }
      keep.push(o);
    });
    out.spawns = keep;
    info.high = high;
  } catch (e) { info.error = String(e && e.message || e); }
  finally { g.hooks = hooks; g.frame = frame; audioState.sound = snd; g.fx.shake = shake; g.clear(); g.paused = true; }
  return { level: out, info };
}

const SINK = 'http://127.0.0.1:8871/save?path=';
export const save = (path, data) => fetch(SINK + encodeURIComponent(path), { method: 'POST', body: typeof data === 'string' ? data : JSON.stringify(data) });

// score a variant against the original's bot result: same win, similar number of moves used
function score(r, base) {
  if (r.error) return 1e9;
  if (base && (base.leak > 0.05 || base.error)) base = null; // original falls apart in the port: no usable reference
  let s = 0;
  s += r.leak * 400 + r.lost * 30 + (r.high || 0) * 4 + Math.max(0, r.burst - 4) * 5;
  if (base) {
    if (base.won && !r.won) s += 60 + (1 - r.final) * 100;
    if (!base.won && !r.won) s += (1 - r.final) * 40;
    const tu = base.won ? base.used : Math.max(base.used || 0, r.moves * 0.8);
    const u = r.won ? r.used : r.moves;
    s += Math.abs(u - tu) / Math.max(4, tu) * 40;
  }
  return s;
}

// generate pipeline: for each file, bake + bot every variant, keep the best, write data/levels_new/<f>.json
export async function pick({ files, variants = [0, 1, 2, 3, 4], base = {}, onEach } = {}) {
  const report = {};
  for (const f of files) {
    const tries = [];
    // adaptive: start from the default variant; if it is clearly too hard try the easier ones first, else the harder one
    const queue = [variants[0]];
    const evalOrder = (r0) => {
      const bs = base[f];
      const tooHard = bs && !(bs.leak > 0.05) && ((bs.won && !r0.won) || (r0.won && bs.won && r0.used > bs.used * 1.3) || (!bs.won && !r0.won && r0.final < bs.final - 0.1));
      return tooHard ? [1, 4, 3, 2] : [2, 3, 1, 4];
    };
    for (let qi = 0; qi < queue.length; qi++) {
      const v = queue[qi];
      const raw = await fetch(`tools/leveldesign/out/raw/${f}_${v}.json?t=${Date.now()}`).then(r => r.ok ? r.json() : null);
      if (!raw) continue;
      const b = bake(raw);
      if (b.info.error) { tries.push({ v, ...b.info, s: 1e9 }); if (qi === 0) queue.push(...variants.slice(1)); continue; }
      const r = await runOne(b.level, b.level.tag || 0);
      const res = { v, ...r, leak: Math.max(b.info.leak, r.leak || 0), lost: b.info.lost + (r.lost || 0), high: b.info.high, burst: b.info.burst, curve: r.curve };
      res.s = +score(res, base[f]).toFixed(2);
      tries.push({ ...res, level: b.level });
      await yieldNow();
      if (qi === 0) { if (res.s > 16) queue.push(...evalOrder(res).filter(x => variants.includes(x))); }
      else if (res.s <= 16) break;
    }
    tries.sort((a, b) => a.s - b.s);
    const best = tries[0];
    if (best && best.level) {
      const lv = best.level; lv.design = { ...(lv.design || {}), pickedFrom: tries.map(t => [t.v, t.s]) };
      await save(`data/levels_new/${f}.json`, JSON.stringify(lv));
    }
    report[f] = tries.map(t => { const { level, ...rest } = t; return rest; });
    onEach && onEach(f, report[f]);
  }
  return report;
}
