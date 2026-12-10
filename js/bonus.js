// Bonus round: fruits fly up in waves, every swipe costs a knife from the chapter's stock, coins for every fruit cut.
// It drives the regular Game (physics, slicing, fx) in its 'bonus' mode: game.cut() and game.step() hand over to it.
import { BONUS as C, comboCoins } from './bonus-config.js';
import { sfx, haptic } from './audio.js';

const V = (x, y) => window.planck.Vec2(x, y);
const G = 15;                          // |gravity| of the game world
const CATCH_Y = -2.95;                 // the grinder's mouth
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const clampX = x => Math.max(-2.55, Math.min(2.55, x));

const KIND = {
  fruit: { group: 0, color: -1, width: C.FRUIT_WIDTH },
  bomb: { key: 'Bomb', group: 6, color: -1, width: 0.9 },
  crystal: { key: 'Sphere', group: 3, color: -1, width: 1.2 },
  bolt: { key: 'Star', group: 0, color: 0, width: 1.15 },
};

export class BonusRound {
  /**
   * @param game   the Game, already in bonus mode (game.loadBonus)
   * @param knives the knife budget for this round
   * @param hooks  { onPop(x, y, text, cls), onFeedback(kind, text), onCoins(total), onEnd(summary) }
   */
  constructor(game, knives, hooks = {}) {
    this.g = game; this.hooks = hooks;
    this.knives = knives;
    this.fruitCoins = 0; this.comboCoins = 0; this.bombPenalty = 0; this.coins = 0;
    this.combos = 0; this.bombs = 0; this.fruits = 0;
    this.paid = new Set(); this.nextId = 1;
    this.wave = 0; this.queue = []; this.stroke = null; this.ptr = null; this.waveT = 0; this.gapT = 0; this.endT = 0; this.ended = false;
    this.widths = new Map();
    this.t = 0;
    this.started = false;
  }

  // ---------- state ----------
  get infinite() { return this.g.infinite > 0; }
  crystals() { return this.g.pieces.filter(p => p.alive && p.kind === 'crystal'); }
  /** a swipe may start: knives left, the booster runs, or a Crystal is still up for free hits */
  canSwipe() { return !this.ended && (this.knives > 0 || this.infinite || this.crystals().length > 0); }
  summary() { return { fruit: this.fruitCoins, combo: this.comboCoins, bomb: this.bombPenalty, total: this.coins, fruits: this.fruits, combos: this.combos, bombs: this.bombs }; }

  // ---------- spawning ----------
  width(key, group, color) {
    const k = key + '|' + group + '|' + color;
    if (!this.widths.has(k)) {
      const info = this.g.itemShape({ key, itemGroup: group, color, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } });
      let x0 = 1e9, x1 = -1e9;
      for (const poly of info ? info.polys : []) for (const v of poly) { x0 = Math.min(x0, v[0]); x1 = Math.max(x1, v[0]); }
      this.widths.set(k, x1 > x0 ? x1 - x0 : 1);
    }
    return this.widths.get(k);
  }

  /** launch one item from below the grinder so it peaks at (x, apex) */
  launch(kind, x, apex) {
    const K = KIND[kind];
    const key = K.key || pick(C.FRUITS);
    const s = K.width / this.width(key, K.group, K.color);
    const rz = kind === 'bomb' ? rnd(-15, 15) : rnd(0, 360);
    const spec = { key, itemGroup: K.group, color: K.color, position: { x, y: C.LAUNCH_Y }, rotation: { x: rnd(-15, 15), y: rnd(-25, 25), z: rz }, scale: { x: s, y: s, z: s } };
    const y0 = C.LAUNCH_Y;
    const vy = Math.sqrt(2 * G * Math.max(0.5, apex - y0)), tUp = vy / G;
    const x0 = clampX(x + rnd(-0.7, 0.7));
    const p = this.g.addItem(spec, [x0, y0], [(x - x0) / tUp, vy]);
    if (!p) return null;
    p.kind = kind; p.bonusId = this.nextId++; p.progress = false;
    p.body.setAngularVelocity(rnd(-2.2, 2.2));
    if (kind === 'crystal') {
      p.fragile = false;                                   // only the blade breaks it, not a bump
      p.crystal = C.CRYSTAL_BARS;
      p.body.setGravityScale(0.45);                        // hangs in the air: room for several hits
      p.body.setLinearVelocity(V((x - x0) / (tUp / 0.67), vy * 0.67));
      this.ownMats(p);
    }
    if (kind === 'bolt') {
      this.ownMats(p);
      for (const m of p.mats) if (m.emissive) { m.emissive.setRGB(1, 0.8, 0.15); m.emissiveIntensity = 0.6; }
    }
    sfx('Info_Audio_SFX_Common_Whoosh_Rand', { vol: 0.35, minGap: 0.06 });
    return p;
  }
  ownMats(p) { p.mats = p.mats.map(m => m.clone()); p.mesh.material = p.mats; }

  /** the next wave: a list of { kind, x, apex, delay } */
  makeWave(n) {
    const W = [];
    const A0 = C.APEX[0], A1 = C.APEX[1];
    const bombs = n >= C.BOMB_FROM_WAVE ? (n >= 7 ? 2 : 1) : 0;
    const row = (cx, count, apex, gap = 0.98, delay = 0) => { for (let i = 0; i < count; i++) W.push({ kind: 'fruit', x: clampX(cx + (i - (count - 1) / 2) * gap), apex: apex + rnd(-0.12, 0.12), delay }); };
    if (n === 1) row(rnd(-0.4, 0.4), 5, 4.4);                // one easy line: a 5-combo for a flat swipe
    else {
      const kind = (n - 2) % 4;
      if (kind === 0) {                                      // a line with a bomb sitting in one slot
        const cnt = n > 6 ? 6 : 5, cx = rnd(-0.3, 0.3), apex = rnd(A0 + 0.6, A1 - 0.4);
        row(cx, cnt, apex);
        if (bombs) { const i = 1 + Math.floor(Math.random() * (cnt - 2)); const f = W.splice(i, 1)[0]; W.push({ kind: 'bomb', x: f.x, apex: f.apex, delay: 0 }); }
      } else if (kind === 1) {                               // two trios left and right, a bomb between them
        const apex = rnd(A0 + 0.4, A1 - 0.6);
        row(-1.6, 3, apex, 0.9); row(1.6, 3, apex + rnd(-0.6, 0.6), 0.9, 0.25);
        if (bombs) W.push({ kind: 'bomb', x: rnd(-0.3, 0.3), apex: apex + 0.4, delay: 0.1 });
        if (bombs > 1) W.push({ kind: 'bomb', x: pick([-2.5, 2.5]), apex: apex - 0.8, delay: 0.3 });
      } else if (kind === 2) {                               // a rising diagonal: tilt the swipe to take all
        const dir = pick([-1, 1]);
        for (let i = 0; i < 5; i++) W.push({ kind: 'fruit', x: dir * (-2.2 + i * 1.1), apex: A0 + i * 0.5, delay: i * 0.06 });
        if (bombs) W.push({ kind: 'bomb', x: dir * 0.0, apex: A0 + 1.6, delay: 0.12 });
      } else {                                               // a 2x2 block with a bomb glued to one side
        const cx = rnd(-1.0, 1.0), apex = rnd(A0 + 0.8, A1 - 0.4);
        row(cx, 2, apex, 0.98); row(cx, 2, apex - 1.0, 0.98, 0.05);
        if (bombs) W.push({ kind: 'bomb', x: clampX(cx + pick([-1, 1]) * 1.45), apex: apex - 0.5, delay: 0 });
        if (bombs > 1) row(clampX(-cx * 1.6), 2, apex + 0.2, 0.98, 0.4);
      }
    }
    const crystalUp = this.crystals().length > 0;
    if (!crystalUp && (n === 3 || (n > 3 && (n - 3) % C.CRYSTAL_EVERY === 0))) W.push({ kind: 'crystal', x: rnd(-1.6, 1.6), apex: rnd(3.6, 4.8), delay: 0.35 });
    if (!this.infinite && (n === 4 || (n > 4 && (n - 4) % C.LIGHTNING_EVERY === 0))) W.push({ kind: 'bolt', x: rnd(-2, 2), apex: rnd(3.4, 5.0), delay: 0.5 });
    return W;
  }

  /** an item of the last wave is still in play (whole, not yet fallen away) */
  waveLive() {
    return this.queue.length > 0 || this.g.pieces.some(p => p.alive && !p.bonusCut && p.kind !== 'crystal' && !(p.rose && p.body.getLinearVelocity().y < 0 && p.body.getPosition().y < -1));
  }

  // ---------- per physics step ----------
  step(dt) {
    if (this.ended) return;
    this.tickBlade();
    this.t += dt;
    const g = this.g;
    // bolt glow + sparkle, crystal shimmer
    for (const p of g.pieces) {
      if (!p.alive) continue;
      const q = p.body.getPosition();
      if (p.kind === 'bolt' && !p.bonusCut) {
        const k = 0.55 + 0.45 * Math.sin(this.t * 12);
        for (const m of p.mats) if (m.emissive) m.emissiveIntensity = 0.35 + 0.6 * k;
        if (Math.random() < 0.35) g.fx.fizz(q.x + rnd(-0.4, 0.4), q.y + rnd(-0.4, 0.4));
      } else if (p.kind === 'bomb' && Math.random() < 0.5) {    // the lit fuse
        const a = p.body.getAngle(), s = p.mesh.scale.x, fx = 0.47 * s, fy = 0.7 * s;
        g.fx.fizz(q.x + fx * Math.cos(a) - fy * Math.sin(a), q.y + fx * Math.sin(a) + fy * Math.cos(a));
      }
    }
    const out = this.knives <= 0 && !this.infinite && !this.stroke;   // a stroke in flight may still be refunded
    if (!out) {
      this.endT = 0;
      // queued launches of the current wave
      for (let i = this.queue.length - 1; i >= 0; i--) {
        const e = this.queue[i]; e.delay -= dt;
        if (e.delay <= 0) { this.queue.splice(i, 1); this.launch(e.kind, e.x, e.apex); }
      }
      this.waveT += dt;
      this.gapT = this.waveLive() ? 0 : this.gapT + dt;
      const gap = this.infinite ? C.WAVE_GAP_INFINITE : C.WAVE_GAP;
      if (!this.started || this.gapT >= gap || this.waveT >= C.WAVE_TIMEOUT) {
        this.started = true; this.wave++; this.waveT = 0; this.gapT = 0;
        this.queue.push(...this.makeWave(this.wave));
      }
      return;
    }
    // out of knives: no new launches; a Crystal still up can be hit for free until it breaks or leaves
    this.queue.length = 0;
    if (this.crystals().length || this.stroke) { this.endT = 0; return; }
    this.endT += dt;
    if (this.endT >= C.END_DELAY) {
      this.ended = true; g.state = 'won';
      this.hooks.onEnd && this.hooks.onEnd(this.summary());
    }
  }

  /** a piece below the play area: grind the cut pieces (juice!), drop the whole ones. true when handled */
  offField(p, minY) {
    const q = p.body.getPosition(), vy = p.body.getLinearVelocity().y;
    if (q.y > -2) p.rose = true;
    if (!p.rose || vy > 0) return false;
    if (p.bonusCut && p.kind !== 'bomb' && minY < CATCH_Y) { this.g.grind(p); return true; }
    if (q.y < -6.5) { this.g.removePiece(p, false, true); return true; }
    return false;
  }

  // ---------- the blade: one touch = one or more strokes ----------
  // A stroke starts once the finger moves fast enough, cuts along whatever path it draws, and ends when the finger
  // lifts or slows down for BLADE_SLOW_END s (moving fast again starts a new stroke, and a new knife).
  // Screen px in, world units inside.
  down(px, py, ms) {
    const t = (ms ?? performance.now()) / 1000, w = this.g.toWorld(px, py);
    this.ptr = { px, py, t, warned: false, hist: [[t, w[0], w[1]]] };
  }
  move(px, py, ms) {
    const P = this.ptr; if (!P || this.ended) return;
    const g = this.g, now = (ms ?? performance.now()) / 1000;
    const [ax, ay] = g.toWorld(P.px, P.py), [bx, by] = g.toWorld(px, py);
    // finger speed over the last ~50 ms (single events are too jittery to judge)
    P.hist.push([now, bx, by]);
    while (P.hist.length > 2 && now - P.hist[1][0] >= 0.05) P.hist.shift();
    const h0 = P.hist[0], span = now - h0[0];
    const speed = span > 0.008 ? Math.hypot(bx - h0[1], by - h0[2]) / span : (this.stroke ? C.BLADE_MIN_SPEED : 0);
    P.px = px; P.py = py; P.t = now;
    if (this.stroke) {
      if (speed < C.BLADE_MIN_SPEED) { if (now - this.stroke.fastT >= C.BLADE_SLOW_END) { this.strokeEnd(); return; } }
      else this.stroke.fastT = now;
    } else {
      if (speed < C.BLADE_MIN_SPEED) return;
      if (!this.canSwipe()) { if (!P.warned) { P.warned = true; this.hooks.onNoKnives && this.hooks.onNoKnives(); } return; }
      this.strokeStart(ax, ay);
      this.stroke.fastT = now;
    }
    g.fx.bladePoint(px, py);
    this.strokeSeg(bx, by);
  }
  up() { if (this.stroke) this.strokeEnd(); this.ptr = null; }
  /** per physics step: a finger that stopped dead sends no move events */
  tickBlade() {
    if (this.stroke && this.stroke.fastT && performance.now() / 1000 - this.stroke.fastT >= C.BLADE_SLOW_END) this.strokeEnd();
  }

  strokeStart(x, y) {
    const out = this.knives <= 0 && !this.infinite;            // only a Crystal is still fair game
    const charged = !out && !this.infinite;
    if (charged) this.knives -= 1;                              // paid up front, refunded at the end if it was free
    this.stroke = { pts: [[x, y]], len: 0, out, charged, hit: new Set(), crystals: new Set(),
      fresh: 0, bomb: false, crystal: false, other: false, bolt: false, sliced: 0, cx: 0, cy: 0, cn: 0, fastT: 0 };
    this.g.moves = this.knives; this.g.emit();
    sfx('Knife_Swish', { vol: 0.45, minGap: 0.08 });
  }

  strokeSeg(bx, by) {
    const g = this.g, S = this.stroke;
    const last = S.pts[S.pts.length - 1];
    S.len += Math.hypot(bx - last[0], by - last[1]);
    S.pts.push([bx, by]);
    // the cut line: a chord from a little way back along the path, so its direction is steady
    let ax = last[0], ay = last[1];
    for (let i = S.pts.length - 2; i >= 0; i--) { ax = S.pts[i][0]; ay = S.pts[i][1]; if (Math.hypot(bx - ax, by - ay) >= 0.45) break; }
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 0.05) return;
    const dx = (bx - ax) / len, dy = (by - ay) / len;
    const nx = -dy, ny = dx, d = nx * ax + ny * ay;
    const targets = g.pieces.filter(p => p.alive && !S.hit.has(p) && (!S.out || p.kind === 'crystal') && g.pieceHit(p, ax, ay, bx, by));
    let snd = null;
    for (const p of targets) {
      S.hit.add(p);
      const q = p.body.getPosition();
      if (p.kind === 'bomb') { S.bomb = true; S.other = true; this.bomb(p); continue; }
      if (p.kind === 'crystal') { S.crystal = true; if (!S.crystals.has(p.bonusId)) { S.crystals.add(p.bonusId); this.hitCrystal(p, ax, ay, bx, by); } continue; }
      S.other = true;
      if (!this.paid.has(p.bonusId)) {
        this.paid.add(p.bonusId); S.fresh++; this.fruits++;
        this.fruitCoins += C.COIN_PER_FRUIT; this.coins += C.COIN_PER_FRUIT;
        S.cx += q.x; S.cy += q.y; S.cn++;
        this.pop(q.x, q.y + 0.5, '+' + C.COIN_PER_FRUIT, 'coin');
        if (p.kind === 'bolt') { S.bolt = true; this.startInfinite(); }
      }
      const n0 = g.pieces.length;
      if (g.split(p, nx, ny, d, dx, dy)) {
        S.sliced++; snd = snd || p.sndSlice;
        for (let i = n0; i < g.pieces.length; i++) S.hit.add(g.pieces[i]);   // the other half: not again this stroke
        for (const o of g.pieces) if (o.bonusId === p.bonusId) o.bonusCut = true;
        const mid = g.closestOnSeg(ax, ay, bx, by, q.x, q.y);
        const m = g.itemFx(p), sc = Math.min(1.3, Math.max(0.6, Math.cbrt(g.volume(p) * 2)));
        if (!(m && m.slice && g.vfx.play(m.slice, mid[0], mid[1], 0, { angle: Math.atan2(dy, dx), scale: sc }))) g.fx.sliceSplash(mid[0], mid[1], nx, ny, p.juice);
        if (m && m.wall) g.vfx.play(m.wall, mid[0], mid[1], 2.2, { color: m.wallC, scale: sc * 0.8 });
      } else p.bonusCut = true;
    }
    if (snd) { sfx(snd, { minGap: 0.04 }); haptic(15); }
    if (targets.length) this.hooks.onCoins && this.hooks.onCoins(this.coins);
  }

  strokeEnd() {
    const S = this.stroke; if (!S) return;
    this.stroke = null;
    const g = this.g;
    // combo: normal fruits cut fresh by this one stroke; a bomb in the same stroke cancels it
    const cc = comboCoins(S.fresh);
    if (cc && !S.bomb) {
      this.comboCoins += cc; this.coins += cc; this.combos++;
      this.feedback('combo', `Combo x${S.fresh}  +${cc}`);
      this.pop(S.cx / S.cn, S.cy / S.cn + 1.1, `x${S.fresh}`, 'combo');
      this.hooks.onFly && this.hooks.onFly(S.cx / S.cn, S.cy / S.cn + 1.1, cc);
      sfx('Info_Audio_SFX_Common_Coin', { vol: 0.8 });
    } else if (cc && S.bomb) this.feedback('bomb', 'Combo lost!');
    // the knife is given back for a flick too short to count, the stroke that lit the Lightning fruit, and one that
    // only hit Crystals
    const hitAny = S.hit.size > 0;
    const refund = S.charged && ((!hitAny && S.len < C.BLADE_MIN_LEN) || S.bolt || (S.crystal && !S.other));
    if (refund) this.knives += 1;
    if (!hitAny && S.len >= C.BLADE_MIN_LEN) sfx('Slice_Empty_Soft', { vol: 0.6 });
    g.moves = this.knives; g.cuts++;
    g.emit();
    this.hooks.onCoins && this.hooks.onCoins(this.coins);
  }

  startInfinite() {
    const g = this.g;
    g.infinite = C.INFINITE_SEC; g.infiniteMax = C.INFINITE_SEC;
    this.feedback('bolt', `Infinite slice ${C.INFINITE_SEC}s!`);
    g.fx.shake(0.15, 0.25); sfx('Booster_Unlimited', { vol: 0.9 }); g.fx.flash(0.3); haptic(40);
  }

  /** a straight swipe a -> b (world) as one whole stroke (headless tests, debug) */
  cut(ax, ay, bx, by) {
    if (this.ended || !this.canSwipe()) return 0;
    this.strokeStart(ax, ay);
    const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.15));
    for (let i = 1; i <= n; i++) this.strokeSeg(ax + (bx - ax) * i / n, ay + (by - ay) * i / n);
    this.g.fx.trail(ax, ay, bx, by);
    const sl = this.stroke.sliced; this.strokeEnd();
    return sl;
  }

  bomb(p) {
    const g = this.g, q = p.body.getPosition();
    const lost = Math.min(this.coins, C.BOMB_PENALTY);
    this.coins -= lost; this.bombPenalty += lost; this.bombs++;
    g.explode(p, false);
    this.pop(q.x, q.y + 0.6, lost ? '-' + lost : '-0', 'bomb');
    this.feedback('bomb', lost ? `Bomb!  -${lost}` : 'Bomb!');
  }

  hitCrystal(p, ax, ay, bx, by) {
    const g = this.g, q = p.body.getPosition();
    p.crystal--;
    this.fruitCoins += C.CRYSTAL_COIN; this.coins += C.CRYSTAL_COIN;
    this.pop(q.x, q.y + 0.7, '+' + C.CRYSTAL_COIN, 'coin');
    const mid = g.closestOnSeg(ax, ay, bx, by, q.x, q.y);
    g.fx.shards(mid[0], mid[1], 'glass', 10, 0.8);
    sfx('Slice_Glass', { minGap: 0.05 }); haptic(12);
    if (p.crystal <= 0) { this.fruits++; g.shatter(p, true); return; }
    // the blade knocks it back up a little, and it clouds over as it cracks
    const v = p.body.getLinearVelocity();
    p.body.setLinearVelocity(V(v.x * 0.6 + (q.x > 0 ? -0.8 : 0.8), Math.max(v.y, 4.2)));
    const k = p.crystal / C.CRYSTAL_BARS;
    for (const m of p.mats) { if (m.opacity !== undefined) m.opacity = 0.45 + 0.25 * k; if (m.emissive) m.emissiveIntensity = 0.35 + (1 - k) * 0.5; }
  }

  pop(x, y, text, cls) { this.hooks.onPop && this.hooks.onPop(x, y, text, cls); }
  feedback(kind, text) { this.hooks.onFeedback && this.hooks.onFeedback(kind, text); }
}
