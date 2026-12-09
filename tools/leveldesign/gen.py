"""New level set generator.

For every original file data/levels/<f>.json it writes a re-designed level (never touching the original):
  same  : moveCount, tag, tutorialKey, passPercent, basket, item inventory (keys/scale/3D rotation/groups/flags),
          spawner queues, and the *count* of every mechanic (seesaw, rotator, spin, moving routes, bladeproof,
          bouncy, curved, cube, snap, nail, ice, bomb, metal, glass)
  new   : obstacle shapes, tier layout, gap positions/widths, where every item sits, solve order (gates, bridges,
          paddles, shutters)

python gen.py                      -> tools/leveldesign/out/raw/<f>_<v>.json  (variants, settled later by bake.js)
python gen.py 1 2 3                -> only these files
"""
import json, math, os, random, sys, copy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lv import load_all, order, ROOT
from geom import footprint, rot_matrix
import numpy as np

XL, XR = -3.22, 3.22          # inner faces of the side walls
TH = 0.34                     # floor slab thickness
OUT = os.path.join(ROOT, 'tools', 'leveldesign', 'out', 'raw')
META = json.load(open(os.path.join(ROOT, 'data', 'levels_meta.json'), encoding='utf-8'))
SLOT_OF = {}
for s in META['slots']: SLOT_OF.setdefault(s['file'], s['n'])

R2 = lambda v: round(float(v), 4)

# ---------------------------------------------------------------- obstacles
def poly_ob(points, **kw):
    """freeform obstacle from world-space polygon; origin at its centroid."""
    P = np.array(points, float)
    c = P.mean(0)
    o = {'id': 10, 'type': 0, 'form': 1, 'parent': 0, 'position': {'x': R2(c[0]), 'y': R2(c[1])},
         'rotation': {'x': 0, 'y': 0, 'z': 0}, 'pivot': {'x': 0, 'y': 0}, 'scale': {'x': 1, 'y': 1, 'z': 0.2},
         'speed': 32, 'mass': 0, 'spin': 0,
         'shape': [{'x': R2(p[0] - c[0]), 'y': R2(p[1] - c[1])} for p in P]}
    o.update(kw)
    return o

def slab(x0, x1, ya, yb, th=TH):
    """floor piece from x0 to x1, top surface going from ya (at x0) to yb (at x1)."""
    return [(x0, ya - th), (x1, yb - th), (x1, yb), (x0, ya)]

def arc_poly(x0, x1, ytop, sag, th=TH, n=10):
    top = [(x0 + (x1 - x0) * i / n, ytop - sag * math.sin(math.pi * i / n)) for i in range(n + 1)]
    return [(x, y - th) for x, y in top] + list(reversed(top))

def ngon(cx, cy, r, n=6, a0=0.0):
    return [(cx + r * math.cos(a0 + 2 * math.pi * i / n), cy + r * math.sin(a0 + 2 * math.pi * i / n)) for i in range(n)]

def cross(cx, cy, arm, th):
    a, t = arm, th / 2
    return [(t, t), (a, t), (a, -t), (t, -t), (t, -a), (-t, -a), (-t, -t), (-a, -t), (-a, t), (-t, t), (-t, a), (t, a)]

def surf_y(poly, x):
    """top surface height of a polygon at x (max y of the vertical line crossing it) or None"""
    best = None
    n = len(poly)
    for i in range(n):
        (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % n]
        if (x0 - x) * (x1 - x) <= 0 and x0 != x1:
            y = y0 + (y1 - y0) * (x - x0) / (x1 - x0)
            best = y if best is None else max(best, y)
    return best

# ---------------------------------------------------------------- items
def item_box(spec):
    fp = footprint(spec)
    return fp

def nail_offsets(spec):
    sc = spec['scale']; R = rot_matrix(spec.get('rotation') or {})
    out = []
    for n in spec.get('nails') or []:
        v = R @ np.array([n['x'] * sc['x'], n['y'] * sc['y'], 0.0])
        out.append((float(v[0]), float(v[1])))
    return out

def place(spec, x, y):
    s = copy.deepcopy(spec)
    s['position'] = {'x': R2(x), 'y': R2(y)}
    s.pop('angle', None)
    return s

# ---------------------------------------------------------------- design knobs
def difficulty(slot, tag):
    """gap / item-width ratio: smaller gap = more cuts per item. follows the original curve
    (easy onboarding, a dip after every hard level, hard every 10th, superhard every 10th+4)."""
    if slot <= 10: k = 0.86
    elif slot <= 30: k = 0.8
    else: k = 0.76 - min(0.08, (slot - 30) / 4000)
    if tag == 1: k -= 0.07
    if tag == 2: k -= 0.12
    return k

# variants: (gap factor offset, extra tier) -> the picker keeps the one whose bot result matches the original best
VAR = [(0.0, 0, 0, 0), (0.06, 0, 1, 1), (-0.07, 0, 0, 0), (0.04, 1, 0, 0), (0.12, -1, 1, 2)]  # (gap factor, extra tier, extra gaps, peg floors: 1 bottom / 2 all)
ARCH = ['pegs', 'funnel', 'cups', 'pegs', 'stairs', 'chevron', 'pegs', 'flat']

class Builder:
    def __init__(self, f, j, variant, rng):
        self.f, self.j, self.v, self.rng = f, j, variant, rng
        self.slot = SLOT_OF.get(f, f)
        tag = j.get('tag', 0) or 0
        for s in META['slots']:
            if s['file'] == f: tag = s['tag']; break
        self.tag = tag
        self.obs = []                       # obstacle dicts
        self.floor_polys = []               # (poly, tier) for heightmap
        self.items = []
        self.notes = []

    # ---- inventory
    def classify(self):
        S = self.j['spawns']
        self.snapped = [s for s in S if s.get('snap') and not s.get('nails')]
        self.nailed = [s for s in S if s.get('nails')]
        self.metal = [s for s in S if (s.get('itemGroup') or 0) == 4 and not s.get('snap') and not s.get('nails')]
        self.loose = [s for s in S if s not in self.snapped and s not in self.nailed and s not in self.metal]
        mech = {}
        for o in self.j['obstacles']:
            k = {2: 'seesaw', 3: 'rotator', 24: 'spawner', 1: 'cube'}.get(o['id'], 'free')
            mech.setdefault(k, []).append(o)
        self.orig = mech
        free = mech.get('free', [])
        self.n_spin = sum(1 for o in self.j['obstacles'] if o.get('spin'))
        self.bp = [o['bladeProof'] for o in self.j['obstacles'] if o.get('bladeProof') and (o['bladeProof'].get('all') or o['bladeProof'].get('edges'))]
        self.bo = [o['bouncy'] for o in self.j['obstacles'] if o.get('bouncy') and (o['bouncy'].get('all') or o['bouncy'].get('edges'))]
        self.n_curved = sum(1 for o in free if o.get('donut') or o.get('ring'))
        self.routes = self.j.get('routes') or []

    # ---- tiers
    def plan_tiers(self):
        boxes = [item_box(s) for s in self.loose + self.metal]
        A = sum((b['maxx'] - b['minx']) * (b['maxy'] - b['miny']) for b in boxes) * 1.15
        self.loose_area = A
        width = XR - XL
        # how many floors the inventory needs (capacity of a 3.3-high band ~ 6.4*3.3*0.8)
        T = 1 if A < 12 else 2 if A < 30 else 3
        if self.slot <= 4: T = 1
        if len(self.snapped) > 6: T = max(T, 2)
        dT = VAR[self.v][1]
        T = max(1, min(3, T + (dT if (dT < 0 or (T < 3 and A > 5)) else 0)))
        struct = self.snapped + [s for s in self.nailed if len(s['nails']) >= 2]
        big = [s for s in struct if self.width(s) > 1.9]
        # an item floor when structure is big or plentiful (more than one gate per floor could take)
        self.item_floor = bool(big) or len(struct) > 2 * T
        if self.item_floor and T == 1 and A > 3: T = 2
        ys = {1: [0.2], 2: [-1.0, 2.9], 3: [-1.55, 1.3, 4.1]}[T]
        self.tiers = [{'y': y, 'i': i} for i, y in enumerate(ys)]
        # archetype per tier: rotate through the list, seeded per file+variant
        base = (self.f * 7 + self.v * 3) % len(ARCH)
        curved = self.n_curved
        for i, t in enumerate(self.tiers):
            t['style'] = ARCH[(base + i * 2) % len(ARCH)]
            if curved > 0: t['style'] = 'bowls'; curved -= 1; continue
            pg = VAR[self.v][3]
            # open peg rows = low floor coverage (what the original's early levels feel like): cut once and it drops
            if pg == 2 or (pg == 1 and i == 0) or (self.slot <= 30 and i == 0): t['style'] = 'pegs'
        self.extra_curved = curved

    def assign(self):
        """split loose items between tiers: largest stuff on top, so pieces cut up there still have to pass the
        tighter gaps below -> layered solve order."""
        items = sorted(self.loose, key=lambda s: -self.minw(s))
        T = len(self.tiers)
        areas = [self.box_area(s) for s in items]
        tot = sum(areas) or 1
        share = {1: [1], 2: [0.45, 0.55], 3: [0.28, 0.34, 0.38]}[T]
        groups = [[] for _ in range(T)]
        acc, ti = 0, T - 1
        cum = 0
        for s, a in zip(items, areas):
            groups[ti].append(s); acc += a
            if ti > 0 and acc >= share[ti] * tot: ti -= 1; acc = 0
        for t, g in zip(self.tiers, groups): t['items'] = g

    def minw(self, s):
        b = item_box(s); return min(b['maxx'] - b['minx'], b['maxy'] - b['miny'])
    def box_area(self, s):
        b = item_box(s); return (b['maxx'] - b['minx']) * (b['maxy'] - b['miny'])

    # ---- floors
    def build_floors(self):
        k = difficulty(self.slot, self.tag) + VAR[self.v][0]
        self.k = k
        plugs = list(self.snapped)
        doors = [s for s in self.nailed if len(s['nails']) >= 2]
        paddles = [s for s in self.nailed if len(s['nails']) < 2]
        self.paddles = paddles
        self.gates = []          # (item spec, x, y)
        self.struct_out = []
        for t in reversed(self.tiers):
            its = t['items']
            mw = min([self.minw(s) for s in its], default=1.2)
            g = max(0.12, min(1.7, mw * min(k, 0.93)))
            t['gap'] = g
            st = t['style']
            ngap = {'funnel': 1, 'cups': 2, 'stairs': 1, 'bowls': 2, 'flat': 2, 'chevron': 3, 'pegs': 1}[st]
            if self.slot <= 3: ngap = 1
            ngap += VAR[self.v][2]
            # gap centres
            if st == 'stairs':
                side = -1 if (t['i'] + self.f) % 2 else 1
                gx = [side * (XR - g / 2 - 0.05)]
            else:
                span = XR - XL
                gx = [XL + span * (i + 1) / (ngap + 1) for i in range(ngap)]
                jit = self.rng.uniform(-0.35, 0.35)
                gx = [x + jit for x in gx]
            gaps = [[x, g] for x in gx]
            # gates: snapped / 2-nail items sit in the gap and must be cut to open it
            t['gates'] = []
            t['gaps'] = gaps
            t['gates'] = []
            rest = plugs + doors
            left = t['i']   # tiers still to come below this one
            if rest and (any(self.width(x) > 1.9 for x in rest) or len(rest) > 2 * (left + 1)):
                last = left == 0
                used = self.build_item_floor(t, rest, max_rows=99 if last else (2 if t is self.tiers[-1] else 1))
                for x in used: (plugs if x in plugs else doors).remove(x)
                t['itemFloor'] = True
                continue
            for gp in gaps:
                fit = [s for s in plugs + doors if self.width(s) <= 1.9] if st != 'pegs' else []
                if not fit: break
                s = fit[0]
                (plugs if s in plugs else doors).remove(s)
                gp[1] = max(gp[1], self.width(s) + 0.04)
                t['gates'].append((s, gp))
            self.make_floor(t)
        self.left_plugs, self.left_doors = plugs, doors
        if plugs or doors:   # still structure left (bottom tier took gates only): stack it on the top tier
            self.build_item_floor(self.tiers[-1], plugs + doors, max_rows=99, stack=True)

    def width(self, s):
        b = item_box(s); return b['maxx'] - b['minx']

    def build_item_floor(self, t, struct, max_rows=99, stack=False):
        """the top floor is made of the structural items themselves (snapped / pinned): rows with gaps of the
        tier's gap width between them, static ledges take the spare room at the walls. Cutting a lower item
        drops whatever rests on it (snap cascade)."""
        # nothing loose rests on this floor -> pack the structure tight (a solid block you carve into)
        g = t['gap'] if t['items'] or t is self.tiers[-1] and self.metal else 0.02
        span = XR - XL
        items = sorted(struct, key=lambda s: -self.width(s))
        rows = []
        while items and len(rows) < max_rows:
            row, used = [], 0
            for s in list(items):
                w = self.width(s)
                if used + w + (g if row else 0) <= span - 0.1:
                    row.append(s); used += w + (g if len(row) > 1 else 0); items.remove(s)
            if not row: row = [items.pop(0)]
            rows.append(row)
        bottom = t['y'] - TH
        if stack:   # on top of whatever this tier already has
            bottom = max([max(p[1] for p in poly) for poly, ti in self.floor_polys if ti == t['i']] + [bottom]) + 0.01
        else:
            t['gaps'] = []; t['gates'] = []
        for ri, row in enumerate(rows):
            ri = ri + (1 if stack else 0)
            ws = [self.width(s) for s in row]
            used = sum(ws) + g * (len(row) - 1)
            ledge = max(0, (span - used) / 2)
            if self.rng.random() < 0.5 and len(row) > 1: order_ = row
            else: order_ = row[::-1]
            x = XL + ledge
            if ri == 0 and ledge > 0.15:
                for a, b in ((XL - 0.3, XL + ledge), (XR - ledge, XR + 0.3)):
                    p = slab(a, b, bottom + TH, bottom + TH)
                    self.obs.append(poly_ob(p)); self.floor_polys.append((p, t['i']))
            hmax = 0
            for k, s in enumerate(order_):
                b = item_box(s); w = b['maxx'] - b['minx']; h = b['maxy'] - b['miny']
                cx = x - b['minx']; cy = bottom - b['miny']
                sp = place(s, cx, cy)
                if not sp.get('nails'): sp['snap'] = True
                self.struct_out.append(sp)
                box = [(x, bottom), (x + w, bottom), (x + w, bottom + h), (x, bottom + h)]
                self.floor_polys.append((box, t['i']))
                if ri == 0 and k < len(order_) - 1: t['gaps'].append([x + w + g / 2, g])
                x += w + g; hmax = max(hmax, h)
            bottom += hmax + 0.01
        if not t['gaps']: t['gaps'] = [[0.0, g]]
        return [s for row in rows for s in row]

    def make_floor(self, t):
        y, st, gaps = t['y'], t['style'], sorted(t['gaps'])
        edges = [XL - 0.3] + [v for x, g in gaps for v in (x - g / 2, x + g / 2)] + [XR + 0.3]
        segs = [(edges[i], edges[i + 1]) for i in range(0, len(edges), 2)]
        polys = []
        drop = {'funnel': 0.95, 'cups': 0.6, 'stairs': 0.75, 'bowls': 0.0, 'flat': 0.22, 'chevron': 0.55, 'pegs': 0}[st]
        if st == 'pegs':
            # rows of small pegs with the gap width between them: items bridge two pegs, one cut and the halves drop
            g = t['gap']; pw = self.rng.choice([0.34, 0.42, 0.5]); shape = self.rng.choice(['hex', 'diamond', 'round'])
            n = max(2, int((XR - XL + g) // (pw + g)))
            used = n * pw + (n - 1) * g
            x0 = (XL + XR) / 2 - used / 2 + pw / 2
            extra = []
            for i in range(n):
                cx = x0 + i * (pw + g); cy = y - pw / 2 + (0.18 if (i % 2 and self.rng.random() < 0.5) else 0)
                if shape == 'hex': p = ngon(cx, cy, pw / 2 + 0.03, 6, math.pi / 6)
                elif shape == 'diamond': p = ngon(cx, cy, pw / 2 + 0.06, 4, math.pi / 4)
                else: p = ngon(cx, cy, pw / 2 + 0.02, 10)
                polys.append(p)
                if i < n - 1: extra.append([cx + (pw + g) / 2, g])
            # side ledges so nothing slips down the walls
            lw = (x0 - pw / 2) - XL
            if lw > 0.05:
                for a_, b_ in ((XL - 0.3, XL + lw), (XR - lw, XR + 0.3)): polys.append(slab(a_, b_, y + 0.15, y + 0.15) if False else [(a_, y - 0.3), (b_, y - 0.3), (b_, y), (a_, y + 0.35)] if a_ < 0 else [(a_, y - 0.3), (b_, y - 0.3), (b_, y + 0.35), (a_, y)])
            t['gaps'] = extra
            for p in polys:
                self.obs.append(poly_ob(p)); self.floor_polys.append((p, t['i']))
            t['polys'] = polys
            return
        for i, (a, b) in enumerate(segs):
            if b - a < 0.15: continue
            left_gap = i > 0; right_gap = i < len(segs) - 1
            if st == 'bowls':
                sag = min(0.9, (b - a) * 0.28)
                polys.append(arc_poly(a, b, y + 0.35, sag))
                continue
            if st == 'chevron' and left_gap and right_gap:
                m = (a + b) / 2
                polys.append([(a, y - TH), (b, y - TH), (b, y), (m, y + drop), (a, y)])
                continue
            ya = y + (drop if not left_gap else 0) if (left_gap or right_gap) else y
            yb = y + (drop if not right_gap else 0) if (left_gap or right_gap) else y
            if left_gap and right_gap: ya = yb = y + 0.05
            polys.append(slab(a, b, ya, yb))
            if st == 'cups' and left_gap and right_gap and b - a > 1.2:
                m = (a + b) / 2
                polys.append([(m - 0.11, y), (m + 0.11, y), (m + 0.07, y + 1.25), (m - 0.07, y + 1.25)])
        for p in polys:
            self.obs.append(poly_ob(p)); self.floor_polys.append((p, t['i']))
        t['polys'] = polys

    # ---- specials
    def specials(self):
        rng = self.rng
        tiers = self.tiers
        # seesaws: inside a zone, above its floor
        for k, o in enumerate(self.orig.get('seesaw', [])):
            t = tiers[(len(tiers) - 1 - k) % len(tiers)]
            o2 = copy.deepcopy(o)
            sx = o['scale']['x']
            x = rng.uniform(XL + sx / 2 + 0.1, XR - sx / 2 - 0.1)
            o2['position'] = {'x': R2(x), 'y': R2(t['y'] + 1.15)}
            o2['rotation'] = {'x': 0, 'y': 0, 'z': 0}; o2['pivot'] = {'x': 0, 'y': 0}
            self.obs.append(o2); self.floor_polys.append((self.box_poly(o2), t['i']))
        # cubes: blocks standing on a floor
        for k, o in enumerate(self.orig.get('cube', [])):
            t = tiers[k % len(tiers)]
            o2 = copy.deepcopy(o)
            x = rng.uniform(-2.3, 2.3)
            o2['position'] = {'x': R2(x), 'y': R2(t['y'] + o['scale']['y'] / 2 + 0.25)}
            o2['rotation'] = {'x': 0, 'y': 0, 'z': rng.choice([0, 45])}
            self.obs.append(o2); self.floor_polys.append((self.box_poly(o2), t['i']))
        # spawners: keep pipe + queue, new x over a zone
        xs = [-1.6, 1.6, 0.0, -2.4, 2.4]
        for k, o in enumerate(self.orig.get('spawner', [])):
            o2 = copy.deepcopy(o)
            o2['position'] = {'x': R2(xs[(k + self.f) % len(xs)]), 'y': o['position']['y']}
            self.obs.append(o2)
        # below-gap hardware: rotators, spinners, 1-nail paddles, shutters (routes)
        slots = []
        for t in tiers:
            for gx, g in t['gaps']:
                slots.append((gx, t['y'] - TH - 0.95, t))
        rng.shuffle(slots)
        slots.sort(key=lambda s: -s[1])           # prefer upper slots (more room, visible)
        used = []
        def take():
            for s in slots:
                if s not in used: used.append(s); return s
            return (rng.uniform(-2, 2), -2.0, tiers[0])
        for o in self.orig.get('rotator', []):
            gx, gy, t = take()
            o2 = copy.deepcopy(o)
            o2['position'] = {'x': R2(max(XL + 1.2, min(XR - 1.2, gx))), 'y': R2(max(-2.0, gy - 0.3))}
            o2['rotation'] = {'x': 0, 'y': 0, 'z': 0}; o2['pivot'] = {'x': 0, 'y': 0}
            self.obs.append(o2)
        spins = [o for o in self.orig.get('free', []) if o.get('spin')]
        for o in spins:
            gx, gy, t = take()
            arm = self.rng.uniform(0.55, 0.85)
            shape = cross(0, 0, arm, 0.24) if self.rng.random() < 0.6 else [(arm * math.cos(a), arm * 0.32 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 12, endpoint=False)]
            ob = poly_ob([(gx + p[0], max(-2.0, gy) + p[1]) for p in shape], spin=o['spin'])
            self.obs.append(ob)
        self.paddle_slots = [take() for _ in self.paddles]
        # moving routes -> shutters sliding under a gap (timing) or carriers when there is no gap left
        self.route_out = []
        for r in self.routes:
            gx, gy, t = take()
            w = max(1.0, t['gap'] + 0.7) if 'gap' in t else 1.2
            y = gy + 0.35
            p = [(gx - w / 2, y - 0.14), (gx + w / 2, y - 0.14), (gx + w / 2, y + 0.14), (gx - w / 2, y + 0.14)]
            ob = poly_ob(p)
            self.obs.append(ob)
            amp = w + 0.4
            x0 = max(XL + w / 2, gx - amp); x1 = min(XR - w / 2, gx + amp)
            spd = r.get('speed') or 1
            self.route_out.append({'parent': 0, 'start': {'x': R2(x0), 'y': R2(y)}, 'end': {'x': R2(x1), 'y': R2(y)},
                                   'speed': spd, 'direction': 1, '_ob': ob, '_x': gx})
        # extra curved pieces (more curved obstacles than tiers): little arcs ("smiles") hanging between tiers
        for _ in range(self.extra_curved):
            t = self.rng.choice(tiers)
            cx = self.rng.uniform(-2.2, 2.2)
            p = arc_poly(cx - 0.7, cx + 0.7, t['y'] - TH - 1.6, 0.35, th=0.22, n=8)
            self.obs.append(poly_ob(p))
        # bladeproof / bouncy flags on floor pieces (same count as the original)
        floors = [o for o in self.obs if o['id'] == 10 and not o.get('spin')]
        order_ = sorted(range(len(floors)), key=lambda i: -floors[i]['position']['y'])
        for k, bp in enumerate(self.bp):
            if k < len(order_): floors[order_[k]]['bladeProof'] = {'all': True, 'edges': []}
        for k, bo in enumerate(self.bo):
            i = order_[-1 - k] if k < len(order_) else None
            if i is not None: floors[i]['bouncy'] = {'all': True, 'edges': [], 'launchSpeed': bo.get('launchSpeed', 10)}

    def box_poly(self, o):
        sx, sy = o['scale']['x'], o['scale']['y']; x, y = o['position']['x'], o['position']['y']
        a = math.radians(o['rotation'].get('z', 0)); c, s = math.cos(a), math.sin(a)
        return [(x + px * c - py * s, y + px * s + py * c) for px, py in [(-sx / 2, -sy / 2), (sx / 2, -sy / 2), (sx / 2, sy / 2), (-sx / 2, sy / 2)]]

    # ---- heightmap placement
    def place_items(self):
        dx = 0.05
        xs = np.arange(XL + dx / 2, XR, dx)
        out = []
        # gates first (they are part of the floor)
        for t in self.tiers:
            for s, (gx, g) in t['gates']:
                b = item_box(s)
                cy = t['y'] - TH / 2 - (b['miny'] + b['maxy']) / 2 + 0.05
                cx = gx - (b['minx'] + b['maxx']) / 2
                sp = place(s, cx, cy)
                if not sp.get('nails'): sp['snap'] = True
                out.append(sp)
                t.setdefault('gatebox', []).append((cx + b['minx'], cx + b['maxx'], cy + b['maxy']))
        out += self.struct_out
        self.bridge = None
        # paddles (1 nail): hang under gaps
        for s, (gx, gy, t) in zip(self.paddles, self.paddle_slots):
            no = nail_offsets(s)[0]
            sp = place(s, gx - no[0], gy + 0.2 - no[1])
            out.append(sp)
        # loose items per tier, heightmap drop
        for t in self.tiers:
            H = np.full(len(xs), -9.0)
            for p, ti in self.floor_polys:
                if ti != t['i']: continue
                for i, x in enumerate(xs):
                    y = surf_y(p, x)
                    if y is not None: H[i] = max(H[i], y)
            for (a, b_, top) in t.get('gatebox', []):
                H[(xs >= a) & (xs <= b_)] = np.maximum(H[(xs >= a) & (xs <= b_)], top)
            # gap columns: an item may bridge a gap but never sit inside it
            gapmask = np.zeros(len(xs), bool)
            for gx, g in t['gaps']: gapmask |= np.abs(xs - gx) < g / 2
            base = H.copy()
            for i in range(len(xs)):
                if gapmask[i]:
                    l = i; r = i
                    while l > 0 and gapmask[l]: l -= 1
                    while r < len(xs) - 1 and gapmask[r]: r += 1
                    H[i] = max(base[i], min(H[l], H[r]))
            its = list(t['items'])
            if t is self.tiers[-1]: its += self.metal
            self.rng.shuffle(its)
            its.sort(key=lambda s: -self.box_area(s) * (1 + 0.6 * self.rng.random()))
            for s in its:
                b = item_box(s); w = b['maxx'] - b['minx']
                nw = max(1, int(math.ceil(w / dx)))
                best = None
                cand = range(0, max(1, len(xs) - nw))
                for i in cand:
                    top = H[i:i + nw].max()
                    if gapmask[i:i + nw].all(): continue
                    sc = top + self.rng.random() * 0.25
                    if best is None or sc < best[0]: best = (sc, i, top)
                _, i, top = best
                cx = xs[i] - dx / 2 - b['minx']
                cy = top - b['miny'] + 0.03
                out.append(place(s, cx, cy))
                H[i:i + nw] = cy + b['maxy']
        self.items = out

    # ---- pedestal layout: few big items, each on its own small support (open, readable, 1-3 cuts per item)
    def want_pedestals(self):
        if self.snapped or self.nailed or self.metal or self.orig.get('seesaw') or self.orig.get('cube'): return False
        n = len(self.loose)
        if not (1 <= n <= 12): return False
        if min(self.minw(s) for s in self.loose) < 0.9: return False
        return self.slot <= 20 or (self.f + self.v) % 3 != 1

    def build_pedestals(self):
        k = difficulty(self.slot, self.tag) + VAR[self.v][0]; self.k = k
        cf = max(0.3, min(0.85, 0.35 + (0.93 - k) * 2.0))
        its = sorted(self.loose, key=lambda s: -self.minw(s))
        n = len(its); maxw = max(self.width(s) for s in its); maxh = max(item_box(s)['maxy'] - item_box(s)['miny'] for s in its)
        cols = max(1, min(n, int((XR - XL) // (maxw + 0.25)), 3))
        rows = -(-n // cols)
        dy = maxh + 0.75
        y0 = max(-1.6, 1.6 - (rows - 1) * dy / 2)
        shape = self.rng.choice(['notch', 'cup', 'peg', 'tee'])
        stagger = self.rng.random() < 0.5 and cols >= 2
        t = {'y': y0, 'i': 0, 'style': 'pedestals:' + shape, 'items': its, 'gates': [], 'gaps': [], 'gap': 0}
        self.tiers = [t]; self.extra_curved = self.n_curved
        self.peds = []
        idx = 0
        for r_ in range(rows):
            m = min(cols, n - idx)
            span = (XR - XL) - 0.4
            off = (0.25 * span / max(1, m)) * (1 if (stagger and r_ % 2) else 0)
            for c in range(m):
                s = its[idx]; idx += 1
                x = XL + 0.2 + span * (c + 0.5) / m + off * (1 if c < m - 1 else -1) * 0
                x += off if (stagger and r_ % 2 and m < cols) else 0
                y = y0 + r_ * dy
                pw = max(0.45, min(1.6, self.width(s) * cf))
                self.peds.append((x, y, pw, s))
                if shape == 'notch': p = [(x - pw / 2, y - 0.45), (x + pw / 2, y - 0.45), (x + pw / 2, y), (x, y - 0.2), (x - pw / 2, y)]
                elif shape == 'cup': p = [(x - pw / 2, y - 0.4), (x + pw / 2, y - 0.4), (x + pw / 2, y + 0.12), (x + pw / 2 - 0.12, y + 0.12), (x + pw / 2 - 0.12, y - 0.18), (x - pw / 2 + 0.12, y - 0.18), (x - pw / 2 + 0.12, y + 0.12), (x - pw / 2, y + 0.12)]
                elif shape == 'peg': p = ngon(x, y - 0.25, max(0.25, pw / 2), 6, math.pi / 6)
                else: p = [(x - 0.12, y - 0.9), (x + 0.12, y - 0.9), (x + 0.12, y - 0.2), (x + pw / 2, y - 0.2), (x + pw / 2, y), (x - pw / 2, y), (x - pw / 2, y - 0.2), (x - 0.12, y - 0.2)]
                self.obs.append(poly_ob(p))
                t['gaps'].append([x + (span / m) / 2 if c < m - 1 else x - (span / m) / 2, 1.0])
        t['gap'] = 1.0
        self.struct_out = []; self.left_plugs = []; self.left_doors = []; self.paddles = []

    def place_on_pedestals(self):
        out = []
        for x, y, pw, s in self.peds:
            b = item_box(s)
            out.append(place(s, x - (b['minx'] + b['maxx']) / 2, y - 0.12 - b['miny']))
        self.items = out

    def build(self):
        self.classify()
        if self.want_pedestals():
            self.build_pedestals(); self.specials(); self.place_on_pedestals()
        else:
            self.plan_tiers(); self.assign(); self.build_floors(); self.specials(); self.place_items()
        j = self.j
        routes = []
        for r in self.route_out:
            r = dict(r); r.pop('_ob'); r.pop('_x'); routes.append(r)
        lv = {'name': f"{j.get('name', self.f)}-new", 'tag': j.get('tag', 0), 'tutorialKey': j.get('tutorialKey', ''),
              'moveCount': j['moveCount'], 'passPercent': j.get('passPercent', 1),
              'killDroppedPieces': j.get('killDroppedPieces', True), 'basket': j.get('basket', {'x': 0, 'y': -3.5}),
              'parents': [], 'routes': routes, 'obstacles': self.obs, 'spawns': self.items,
              'design': {'variant': self.v, 'k': round(self.k, 3), 'tiers': [{'y': t['y'], 'style': t['style'], 'gap': round(t['gap'], 2), 'gaps': len(t['gaps']), 'gates': len(t['gates']), 'items': len(t['items'])} for t in self.tiers],
                         'itemFloor': [t.get('itemFloor', False) for t in self.tiers], 'paddles': len(self.paddles)}}
        return lv

def main(files=None, variants=(0, 1, 2, 3, 4)):
    L = load_all()
    os.makedirs(OUT, exist_ok=True)
    files = files or sorted(L)
    for f in files:
        for v in variants:
            rng = random.Random(f * 1000 + v)
            lv = Builder(f, copy.deepcopy(L[f]), v, rng).build()
            json.dump(lv, open(os.path.join(OUT, f'{f}_{v}.json'), 'w'), separators=(',', ':'))
    print('wrote', len(files) * len(variants))

if __name__ == '__main__':
    args = [int(a) for a in sys.argv[1:]]
    main(args or None)
