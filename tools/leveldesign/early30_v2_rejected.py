"""Hand-designed replacement for the first 30 levels of the NEW set (data/levels_new/1..30.json).

Unlike gen.py (which keeps the original item inventory) every level here is authored from scratch:
random fruit mix per level, one "target" object whose size sets the gap widths, and a deliberate
"looks easy / plays hard" or "looks hard / plays easy" twist. Raw files go to out/early/<n>.json and are
settled + checked by the browser harness (bake + bot) before they replace data/levels_new/<n>.json.

python early30.py            -> all 30
python early30.py 5 9        -> only these slots
"""
import json, math, os, random, sys, copy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lv import ROOT, load_all
from geom import footprint
from gen import poly_ob, slab, ngon, XL, XR, TH, R2

OUT = os.path.join(ROOT, 'tools', 'leveldesign', 'out', 'early')
TPL = json.load(open(os.path.join(ROOT, 'tools', 'leveldesign', 'out', 'templates.json'), encoding='utf-8'))
ORIG = {f: j for f, j in load_all('levels').items() if f <= 30}

BIG = ['Watermelon', 'Coconaut', 'Melon', 'Pomegranete']
MID = ['Apple', 'Orange', 'Peach', 'Mango', 'Avocado', 'Tomato', 'Onion', 'Bell_Pepper']
SMALL = ['Strawberry', 'Kiwi', 'Mandarin', 'Lemon']


class Level:
    def __init__(self, n, moves, tag=0, tut='', idea='', seed=None):
        self.n, self.moves, self.tag, self.tut, self.idea = n, moves, tag, tut, idea
        self.rng = random.Random(seed if seed is not None else 7000 + n)
        self.obs, self.items, self.target = [], [], None

    # ---------- sizes
    def spec(self, key, sc=1.0, g=0, **kw):
        t = TPL[key]
        s = {'id': len(self.items) + 1, 'key': key, 'parent': 0, 'position': {'x': 0, 'y': 0},
             'rotation': dict(t['rot'] or {'x': 0, 'y': 0, 'z': 0}),
             'scale': ({'x': sc[0], 'y': sc[1], 'z': sc[2]} if isinstance(sc, (list, tuple)) else {'x': sc, 'y': sc, 'z': sc}),
             'itemGroup': g, 'color': t['color'] if t['color'] is not None else -1}
        s.update(kw)
        return s

    def size(self, key, sc=1.0, **kw):
        fp = footprint(self.spec(key, sc, **kw))
        return fp['maxx'] - fp['minx'], fp['maxy'] - fp['miny'], fp

    def pick(self, pool, k=1):
        return [self.rng.choice(pool) for _ in range(k)]

    # ---------- obstacles
    def ob(self, pts, **kw):
        self.obs.append(poly_ob(pts, **kw))

    def floor(self, y, gaps, th=TH, x0=XL, x1=XR):
        """flat floor with gaps [(cx, width)]"""
        edges = [x0]
        for cx, w in sorted(gaps): edges += [cx - w / 2, cx + w / 2]
        edges.append(x1)
        for i in range(0, len(edges), 2):
            a, b = edges[i], edges[i + 1]
            if b - a > 0.06: self.ob(slab(a, b, y, y, th))

    def funnel(self, y, cx, gap, rise=1.0, x0=XL, x1=XR, th=TH):
        self.ob(slab(x0, cx - gap / 2, y + rise, y, th))
        self.ob(slab(cx + gap / 2, x1, y, y + rise, th))

    def ramp(self, xa, ya, xb, yb, th=TH):
        self.ob(slab(xa, xb, ya, yb, th))

    def cup(self, cx, y, inner, depth, gap=0.0, wall=0.26, slope=0.0):
        """U holder: bottom at y (top surface), walls rising depth above it, optional centre gap"""
        L, R = cx - inner / 2, cx + inner / 2
        if gap > 0:
            self.ob(slab(L, cx - gap / 2, y + slope, y, TH))
            self.ob(slab(cx + gap / 2, R, y, y + slope, TH))
        else:
            self.ob(slab(L, R, y, y, TH))
        self.ob([(L - wall, y - TH), (L, y - TH), (L, y + depth), (L - wall, y + depth)])
        self.ob([(R, y - TH), (R + wall, y - TH), (R + wall, y + depth), (R, y + depth)])

    def peg(self, cx, cy, r=0.22, n=6):
        self.ob(ngon(cx, cy, r, n, math.pi / n))

    def peg_pair(self, cx, y, gap, r=0.24):
        """two pegs whose inner faces are `gap` apart, tops at y"""
        d = gap / 2 + r
        self.peg(cx - d, y - r, r, 8); self.peg(cx + d, y - r, r, 8)

    def wall(self, x, y0, y1, w=0.24):
        self.ob([(x - w / 2, y0), (x + w / 2, y0), (x + w / 2, y1), (x - w / 2, y1)])

    # ---------- items
    def put(self, key, x, y, sc=1.0, g=0, rot=None, target=False, **kw):
        """place with the item's lowest point at y"""
        s = self.spec(key, sc, g, **kw)
        if rot is not None: s['rotation'] = {'x': 0, 'y': 0, 'z': rot}
        fp = footprint(s)
        s['position'] = {'x': R2(x - (fp['minx'] + fp['maxx']) / 2), 'y': R2(y - fp['miny'])}
        s['id'] = len(self.items) + 1
        self.items.append(s)
        if target: self.target = (key, fp['maxx'] - fp['minx'])
        return fp

    def row(self, keys, x0, x1, y, sc=1.0, g=0, pad=0.04, **kw):
        """fill left->right from x0, as many of `keys` (cycled) as fit; returns top y of the row"""
        x, top, i = x0, y, 0
        while True:
            k = keys[i % len(keys)] if isinstance(keys, list) else keys
            sck = sc(k) if callable(sc) else sc
            w, h, _ = self.size(k, sck, **kw)
            if x + w > x1 + 1e-6: break
            self.put(k, x + w / 2, y, sck, g, **kw)
            top = max(top, y + h); x += w + pad; i += 1
            if i > 400: break
        return top

    def pile(self, pool, count, x0, x1, y, sc=1.0, g=0, pad=0.05, stagger=True, **kw):
        """`count` items drawn from pool, stacked in rows inside [x0, x1] starting at y"""
        placed, r = 0, 0
        while placed < count:
            x = x0 + (0.5 * pad + (0.18 if stagger and r % 2 else 0)); top = y
            while placed < count:
                k = self.rng.choice(pool) if isinstance(pool, list) else pool
                sck = sc(k) if callable(sc) else sc
                w, h, _ = self.size(k, sck, **kw)
                if x + w > x1: break
                self.put(k, x + w / 2, y, sck, g, **kw)
                top = max(top, y + h); x += w + pad; placed += 1
            if top == y: break
            y = top + 0.03; r += 1
        return y

    # ---------- output
    def json(self):
        o = ORIG.get(self.n, {})
        return {'name': f'{self.n}-new', 'tag': self.tag, 'tutorialKey': self.tut, 'moveCount': self.moves,
                'passPercent': o.get('passPercent', 1), 'killDroppedPieces': True, 'basket': o.get('basket', {'x': 0, 'y': -3.5}),
                'parents': 0, 'spawns': self.items, 'obstacles': self.obs, 'routes': [],
                'design': {'handmade': True, 'idea': self.idea, 'target': self.target}}


# ====================================================================== the 30 levels
def L1():
    L = Level(1, 30, idea='Tutorial: 1 quả dưa hấu nằm trên khe giữa. Một nhát dọc là 2 nửa lọt khe.')
    w, h, _ = L.size('Watermelon', 1.05)
    L.funnel(0.0, 0, w * 0.72, rise=0.7)
    L.put('Watermelon', 0, 0.05, 1.05, target=True)
    return L

def L2():
    L = Level(2, 30, idea='5 quả vừa xếp hàng, mỗi quả ngồi trên 1 khe hẹp hơn nó ~35%. Một nhát cong quét được nhiều quả.')
    xs = [-2.5, -1.25, 0, 1.25, 2.5]
    L.floor(0.4, [(x, 0.6) for x in xs])
    for x, k in zip(xs, L.pick(MID, 5)): L.put(k, x, 0.42)
    L.target = ('Apple', 0.93)
    return L

def L3():
    L = Level(3, 30, idea='Trông khó mà dễ: núi 26 quả nhỏ dồn vào phễu, khe chỉ hẹp hơn quả 1 chút. Mỗi nhát ngang cắt cả hàng.')
    L.funnel(-1.2, 0, 0.32, rise=2.2)
    L.pile(['Strawberry', 'Kiwi', 'Mandarin', 'Lemon'], 26, -2.8, 2.8, 1.3)
    L.target = ('Strawberry', 0.4)
    return L

def L4():
    L = Level(4, 30, idea='2 tầng: dừa trong cốc trên cao (khe 0.55x) rơi xuống sàn dưới vẫn còn to, phải cắt tiếp cùng nhóm táo/cam.')
    w, _, _ = L.size('Coconaut', 1.1)
    L.cup(0, 3.0, w + 0.3, 1.1, gap=w * 0.55)
    xs = [-2.4, -1.2, 1.2, 2.4]
    L.floor(-0.9, [(x, 0.62) for x in xs] + [(0, 0.62)])
    L.put('Coconaut', 0, 3.05, 1.1, target=True)
    for x, k in zip(xs, L.pick(MID, 4)): L.put(k, x, -0.88)
    return L

def L5():
    L = Level(5, 28, tag=1, idea='HARD - trông dễ mà khó: chỉ 1 quả dưa hấu khổng lồ kẹt trong phễu V, khe = 0.26 bề ngang. Phải chẻ nhiều đời.')
    w, _, _ = L.size('Watermelon', 1.45)
    L.funnel(-0.6, 0, w * 0.26, rise=2.6)
    L.put('Watermelon', 0, 0.2, 1.45, target=True)
    L.put('Lemon', -2.5, 1.2); L.put('Lemon', 2.5, 1.2)
    return L

def L6():
    L = Level(6, 30, idea='Thư giãn sau Hard: bảng chốt (plinko) 3 hàng, 8 quả vừa nằm trên hàng chốt trên cùng. Mỗi nhát -> mảnh rơi lách tách qua chốt.')
    gap = 0.66
    for r, y in enumerate([2.2, 0.9, -0.4]):
        pitch = gap + 0.44; off = 0 if r % 2 == 0 else pitch / 2
        x = XL + 0.3 + off
        while x < XR - 0.2: L.peg(x, y, 0.22); x += pitch
    L.pile(MID, 8, -3.1, 3.1, 2.5)
    L.target = ('Apple', 0.93)
    return L

def L7():
    L = Level(7, 30, idea='2 cốc cạnh nhau, đáy khe 0.55 - mỗi cốc 3 quả trộn. Lấy dần, quả nào cũng cần 2-3 nhát.')
    for cx in (-1.55, 1.55):
        L.cup(cx, 0.6, 2.2, 1.6, gap=0.55, slope=0.35)
        L.pile(MID + ['Coconaut'], 3, cx - 1.08, cx + 1.08, 1.1, pad=0.03)
    L.target = ('Orange', 1.0)
    return L

def L8():
    L = Level(8, 30, idea='Trông khó mà dễ: 70 viên bi dồn trên 1 tấm chặn (snap). Cắt tấm chặn là cả núi đổ ào xuống.')
    L.funnel(0.8, 0, 1.7, rise=2.2)
    L.put('Box', 0, 0.9, (2.4, 0.42, 1.0), snap=True, freezeRotX=True, freezeRotY=True, color=5)
    L.pile('Sphere', 70, -3.0, 3.0, 3.0, sc=0.36)
    L.put('Melon', 0, 6.0)
    L.target = ('Box', 2.4)
    return L

def L9():
    L = Level(9, 30, tag=2, idea='SUPER HARD: dưa hấu to trong cốc sâu, đáy khe 0.5; 2 trái dừa trên kệ sát tường khe 0.5. Cần chẻ chính xác.')
    w, _, _ = L.size('Watermelon', 1.2)
    L.cup(0, -0.6, w + 0.2, 2.4, gap=0.62, slope=0.4)
    L.put('Watermelon', 0, -0.2, 1.2, target=True)
    L.ramp(-2.72, 2.9, -1.2, 3.3); L.ramp(1.2, 3.3, 2.72, 2.9)
    for s in (-1, 1): L.put('Coconaut', s * 2.3, 3.25, 0.95)
    return L

def L10():
    L = Level(10, 30, idea='Thư giãn - trông khó mà dễ: 150 bi nhỏ chặn bởi 2 trái dừa nằm trong 2 khe. Bổ đôi dừa là bi chảy hết.')
    w, _, _ = L.size('Coconaut', 1.25)
    L.floor(-0.4, [(-1.6, 1.4), (1.6, 1.4)]); w = 1.4 / 0.7
    L.ramp(XL, 0.6, -1.6 - w * 0.35, -0.4); L.ramp(-1.6 + w * 0.35, -0.4, -0.1, 0.4); L.ramp(0.1, 0.4, 1.6 - w * 0.35, -0.4); L.ramp(1.6 + w * 0.35, -0.4, XR, 0.6)
    for x in (-1.6, 1.6): L.put('Coconaut', x, -0.62, 1.25, target=True)
    L.pile('Sphere', 150, -3.1, 3.1, 1.3, sc=0.3)
    return L

def L11():
    L = Level(11, 30, tut='glass', idea='Giới thiệu THỦY TINH: 3 quả cầu thủy tinh bịt 3 khe, 9 quả màu nằm trên. Chạm dao là thủy tinh vỡ -> quả rơi.')
    xs = [-2.0, 0, 2.0]
    L.floor(0.0, [(x, 1.1) for x in xs])
    for x in xs: L.put('Sphere', x, -0.25, 1.45, g=3)
    L.pile(MID, 9, -3.0, 3.0, 1.3)
    L.target = ('Sphere', 1.4)
    return L

def L12():
    L = Level(12, 30, idea='Cầu kính: 3 hộp thủy tinh gắn chặt làm cầu giữ táo. Đập cầu -> táo rơi xuống sàn dưới khe 0.6 phải cắt tiếp.')
    L.ramp(XL, 3.4, -1.55, 3.0); L.ramp(1.55, 3.0, XR, 3.4)
    for x in (-1.03, 0, 1.03): L.put('Box', x, 2.66, (1.0, 0.34, 1.0), g=3, snap=True, freezeRotX=True, freezeRotY=True)
    L.pile(['Apple', 'Orange', 'Peach'], 7, -2.6, 2.6, 3.1)
    L.floor(-1.2, [(-2.2, 0.6), (-0.75, 0.6), (0.75, 0.6), (2.2, 0.6)])
    L.target = ('Apple', 0.93)
    return L

def L13():
    L = Level(13, 35, idea='Trông dễ mà khó: 3 kim tự tháp to trên sàn khe 0.55 - mảnh cắt hình nêm hay nằm bè ra, phải cắt nhiều hướng.')
    xs = [-2.1, 0, 2.1]
    L.floor(0.0, [(x, 0.45) for x in xs])
    for x in xs: L.put('Pyramid', x, 0.02, 1.9, target=True)
    L.pile(['Kiwi', 'Lemon'], 4, -2.6, 2.6, 2.0)
    return L

def L14():
    L = Level(14, 30, idea='3 bát nghiêng ở 3 độ cao, đáy khe 0.6; mảnh từ bát trên rơi vào bát dưới -> chuỗi phản ứng.')
    for cx, y in ((-1.7, 3.4), (1.5, 1.4), (-1.2, -0.8)):
        L.cup(cx, y, 2.2, 1.0, gap=0.6, slope=0.45)
        L.pile(MID, 3, cx - 1.05, cx + 1.05, y + 0.5, pad=0.02)
    L.target = ('Orange', 1.0)
    return L

def L15():
    L = Level(15, 30, tag=1, idea='HARD: 48 quả dâu to trên mặt sàng khe 0.24 (nửa quả vẫn kẹt) + 1 khúc gỗ đè trên. Nhiều nhưng nhát cong cắt cả hàng.')
    gaps = [(x, 0.24) for x in (-2.6, -1.75, -0.9, 0, 0.9, 1.75, 2.6)]
    L.floor(-0.6, gaps)
    L.pile('Strawberry', 48, -3.1, 3.1, -0.55, sc=1.5)
    L.put('Cylinder_Striped', 0, 3.2, (0.9, 4.0, 0.9), rot=90)
    L.target = ('Strawberry', 0.46)
    return L

def L16():
    L = Level(16, 30, idea='Thư giãn: 2 chốt thủy tinh giữ cả đống chuối + quả nhỏ. Vỡ thủy tinh, quả nhỏ tự rơi, chỉ chuối cần cắt.')
    L.funnel(0.0, -1.3, 1.0, rise=0.9, x1=-0.2); L.funnel(0.0, 1.3, 1.0, rise=0.9, x0=0.2)
    L.wall(0, -0.3, 1.2)
    for x in (-1.3, 1.3): L.put('Sphere', x, -0.3, 1.3, g=3)
    L.pile(['Banana', 'Strawberry', 'Kiwi', 'Strawberry'], 12, -3.0, 3.0, 1.4)
    L.target = ('Banana', 1.65)
    return L

def L17():
    L = Level(17, 30, idea='Cầu thang 4 bậc, mép mỗi bậc là khe 0.7. Mảnh rơi từ bậc trên xuống bậc dưới - cắt từ trên xuống cho gọn.')
    steps = [(-3.22, -1.75, 3.4), (-1.05, 0.25, 2.1), (0.95, 2.05, 0.8), (2.75, 3.22, -0.5)]
    for x0, x1, y in steps: L.ob(slab(x0, x1, y + 0.3, y))
    L.floor(-1.9, [(-2.0, 0.7), (0.2, 0.7), (2.2, 0.7)])
    L.put('Coconaut', -2.5, 3.42, 0.95, target=True); L.put(L.pick(MID)[0], -0.4, 2.12); L.put('Coconaut', 1.5, 0.82, 0.8)
    L.pile(MID, 4, -3.0, 3.0, -1.88)
    return L

def L18():
    L = Level(18, 32, idea='3 khúc gỗ bắc ngang các khe rộng 1.4, trên mỗi khúc là cam. Cắt gỗ đúng chỗ để cả gỗ lẫn cam cùng rơi.')
    xs = [-2.1, 0, 2.1]
    L.floor(0.2, [(x, 1.4) for x in xs])
    for x in xs:
        L.put('Cylinder_Striped', x, 0.22, (0.55, 2.0, 0.55), rot=90)
        L.pile(['Orange', 'Mandarin'], 2, x - 0.95, x + 0.95, 0.8, pad=0.03)
    L.floor(-2.0, [(-1.05, 0.65), (1.05, 0.65)])
    L.target = ('Cylinder_Striped', 2.0)
    return L

def L19():
    L = Level(19, 32, tag=2, idea='SUPER HARD: 5 trái dừa lớn trong kênh zigzag, mỗi khúc gấp có khe 0.7. Mảnh dừa phải nhỏ hơn nửa quả.')
    L.ramp(XL, 4.2, 1.4, 3.2); L.ramp(2.1, 3.0, XR, 3.4)
    L.ramp(-2.52, 1.2, XR, 2.0)
    L.ramp(XL, -0.4, 2.4, -1.1); L.ramp(3.1, -1.1, XR, -1.0)
    L.put('Coconaut', -2.2, 4.1, 1.0, target=True); L.put('Coconaut', -0.4, 3.75, 1.0)
    L.put('Coconaut', 0.0, 1.8, 1.0); L.put('Coconaut', 2.0, 2.15, 1.0)
    L.put('Coconaut', -1.4, -0.45, 1.0)
    return L

def L20():
    L = Level(20, 30, idea='Thư giãn - trông khó mà dễ: bức tường 24 viên gạch thủy tinh chặn táo. Quét 1-2 nhát là sập cả mảng tường.')
    L.funnel(-0.6, 0, 2.0, rise=0.8)
    y = -0.58
    for r in range(4):
        n = 6 if r % 2 == 0 else 5
        x0 = -n * 0.85 / 2 + 0.425
        for i in range(n): L.put('Box', x0 + i * 0.85, y, (0.8, 0.42, 0.8), g=3, snap=True, freezeRotX=True, freezeRotY=True)
        y += 0.44
    L.pile(['Apple', 'Peach', 'Orange'], 8, -2.6, 2.6, y + 0.05)
    L.target = ('Box', 0.8)
    return L

def L21():
    L = Level(21, 30, idea='Phễu 120 bi, nút chặn là quả dưa thủy tinh; bên trên 3 trái dừa (khe 1.2) cần bổ đôi.')
    w, _, _ = L.size('Melon', 1.0, itemGroup=3)
    L.funnel(-0.4, 0, w * 0.75, rise=2.0)
    L.put('Melon', 0, -0.62, 1.0, g=3)
    L.pile('Sphere', 120, -3.0, 3.0, 0.8, sc=0.3)
    L.pile('Coconaut', 3, -2.6, 2.6, 4.6, sc=0.95)
    L.target = ('Coconaut', 1.57)
    return L

def L22():
    L = Level(22, 35, idea='2 cốc có nắp gỗ gắn chặt (snap); mở nắp mới với tới cam + dâu bên dưới. Đáy cốc khe 0.5.')
    for cx in (-1.6, 1.6):
        L.cup(cx, -0.3, 2.3, 2.3, gap=0.5, slope=0.3)
        L.pile(['Orange', 'Strawberry', 'Strawberry', 'Mandarin'], 7, cx - 1.12, cx + 1.12, 0.15, pad=0.03)
        L.put('Box', cx, 2.02, (2.3, 0.3, 1.0), snap=True, freezeRotX=True, freezeRotY=True, color=7)
        L.pile(MID, 2, cx - 1.1, cx + 1.1, 2.4)
    L.target = ('Orange', 1.0)
    return L

def L23():
    L = Level(23, 25, idea='Tháp 12 hộp gắn chặt, vài viên thủy tinh: cắt viên dưới làm cả cột trên sụp - thứ tự cắt quyết định số nhát.')
    L.floor(-1.0, [(-1.5, 0.6), (0, 0.6), (1.5, 0.6)])
    for c, x in enumerate((-1.5, 0, 1.5)):
        for r in range(4):
            g = 3 if (r + c) % 3 == 1 else 0
            L.put('Box', x, -0.98 + r * 0.92, 0.9, g=g, snap=True, snapGroup=c + 1, color=(c + 3) % 8)
    L.target = ('Box', 0.9)
    return L

def L24():
    L = Level(24, 35, idea='Quả mục tiêu DƯA HẤU: mỗi quả ngồi trong 1 hốc có khe đáy đúng 0.55 bề ngang quả - chẻ giữa thật chuẩn thì 1 nhát, lệch là phải thêm.')
    w, _, _ = L.size('Watermelon', 1.0)
    for x in (-2.1, 0, 2.1):
        L.cup(x, 0.6, w + 0.12, 1.3, gap=w * 0.55, slope=0.25, wall=0.18)
        L.put('Watermelon', x, 0.62, 1.0, target=True)
    L.floor(4.3, [(-1.05, 0.8), (1.05, 0.8)])
    L.pile(['Apple', 'Banana', 'Peach'], 6, -3.0, 3.0, 4.32)
    return L

def L25():
    L = Level(25, 30, tag=1, idea='HARD: 26 quýt + 5 lê lăn trên 3 kệ dốc, cuối mỗi kệ là khe 0.45 sát tường. Lê dài phải cắt ngang.')
    L.ramp(XL, 5.4, 2.75, 4.4); L.ramp(-2.75, 2.2, XR, 3.2); L.ramp(XL, 0.0, 2.75, -1.2)
    pool = ['Mandarin'] * 5 + ['Pear']
    L.pile(pool, 13, -3.0, 2.6, 5.5, pad=0.04)
    L.pile(pool, 8, -2.6, 3.0, 3.3, pad=0.04)
    L.pile(pool, 8, -3.0, 2.6, 0.1, pad=0.04)
    L.target = ('Pear', 0.91)
    return L

def L26():
    L = Level(26, 35, idea='Trông dễ mà khó: 8 quả lê đứng trên bảng chốt khe 0.55 - lê cao, mảnh cắt dọc vẫn dài và nằm vắt qua chốt.')
    gap = 0.55
    for r, y in enumerate([2.0, 0.4]):
        pitch = gap + 0.48; off = 0 if r % 2 == 0 else pitch / 2
        x = XL + 0.45 + off
        while x < XR - 0.3: L.peg(x, y, 0.24); x += pitch
    L.pile('Pear', 8, -3.0, 3.0, 2.3, sc=1.15)
    L.target = ('Pear', 1.05)
    return L

def L27():
    L = Level(27, 35, idea='Giá 3 tầng bằng ván gắn chặt; mỗi ván đỡ một nhóm quả. Cắt ván tầng trên thì quả dồn xuống tầng dưới - chọn thứ tự khéo.')
    for i, y in enumerate((3.6, 1.6, -0.4)):
        x = -0.9 if i % 2 == 0 else 0.9
        L.put('Box', x, y, (4.2, 0.28, 1.0), snap=True, freezeRotX=True, freezeRotY=True, color=4)
        L.pile(['Orange', 'Strawberry', 'Mandarin'], 5, x - 2.05, x + 2.05, y + 0.3, pad=0.03)
    L.floor(-2.2, [(-2.0, 0.6), (0, 0.6), (2.0, 0.6)])
    L.target = ('Orange', 1.0)
    return L

def L28():
    L = Level(28, 30, idea='Trông dễ mà khó: chỉ 4 quả cầu lớn, mỗi quả trong 1 hốc khe 0.45. Cầu tròn - mảnh cắt lăn lung tung, cần nhiều nhát chéo.')
    w, _, _ = L.size('Sphere', 1.7)
    w, _, _ = L.size('Sphere', 1.85)
    for x, y in ((-1.55, -0.6), (1.55, -0.6), (-1.55, 2.9), (1.55, 2.9)):
        L.cup(x, y, w + 0.1, 1.2, gap=0.45, slope=0.3, wall=0.2); L.put('Sphere', x, y + 0.1, 1.85, target=True)
    return L

def L29():
    L = Level(29, 32, tag=2, idea='SUPER HARD: kênh hẹp khe 0.36 giữa 2 vách; 10 hộp (có thủy tinh) + 10 cam xếp chồng. Hộp vuông khó lọt, cam phải cắt 4.')
    L.funnel(-1.0, 0, 0.36, rise=1.0, x0=-1.6, x1=1.6)
    L.wall(-1.72, -1.4, 4.8, 0.24); L.wall(1.72, -1.4, 4.8, 0.24)
    L.ramp(XL, 3.2, -2.3, 2.2); L.ramp(2.3, 2.2, XR, 3.2)
    y = -0.28
    for r in range(5):
        for x in (-0.75, 0.75): L.put('Box', x, y, 0.85, g=3 if (r % 2) else 0, color=r % 8)
        y += 0.84
    L.pile(['Orange', 'Mandarin'], 4, -1.5, 1.5, y + 0.05)
    L.pile(['Orange', 'Mandarin'], 3, -3.15, -1.95, 3.35); L.pile(['Orange', 'Mandarin'], 3, 1.95, 3.15, 3.35)
    L.target = ('Box', 0.8)
    return L

def L30():
    L = Level(30, 32, idea='Kết chương - trông khó mà dễ: 200 bi trong phễu lớn chặn bởi 2 khúc gỗ. Chặt 2 khúc gỗ = thác bi đổ ào.')
    L.funnel(-1.2, 0, 1.8, rise=2.4)
    L.put('Cylinder_Striped', 0, -0.95, (0.55, 2.7, 0.55), rot=90)
    L.put('Cylinder_Striped', 0, -0.45, (0.55, 2.7, 0.55), rot=90)
    L.pile('Sphere', 200, -3.1, 3.1, 0.0, sc=0.36)
    L.pile(['Orange', 'Apple'], 4, -2.4, 2.4, 6.2)
    L.target = ('Cylinder_Striped', 2.7)
    return L


ALL = [L1, L2, L3, L4, L5, L6, L7, L8, L9, L10, L11, L12, L13, L14, L15, L16, L17, L18, L19, L20,
       L21, L22, L23, L24, L25, L26, L27, L28, L29, L30]


def main(slots=None):
    os.makedirs(OUT, exist_ok=True)
    for fn in ALL:
        L = fn()
        if slots and L.n not in slots: continue
        json.dump(L.json(), open(os.path.join(OUT, f'{L.n}.json'), 'w', encoding='utf-8'), separators=(',', ':'))
        print(L.n, 'items', len(L.items), 'obs', len(L.obs), 'moves', L.moves, 'tag', L.tag)


if __name__ == '__main__':
    main([int(a) for a in sys.argv[1:]] or None)
