"""Hand-designed first 30 levels of the NEW set (v3), in the visual language of the original game.

Each slot keeps the original's identity -- item palette (keys, scale, colour, glass/snap), mechanic,
Hard/Super-hard tag, move budget and tutorial -- but gets a brand-new, purposeful layout:
compact geometric obstacles (posts, spikes, diamonds, pegs, chevrons, arcs, rods) arranged symmetric
or zigzag, items in formations, and one clearly readable TARGET whose size sets the key gaps.

python early30.py            -> out/early/<n>.json for all 30
python early30.py 5 9        -> only these slots
Settled + bot-checked in the browser (harness bake/runOne), then copied to data/levels_new/<n>.json.
"""
import json, math, os, sys, copy, random
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lv import ROOT, load_all
from geom import footprint
from gen import poly_ob, XL, XR, R2

OUT = os.path.join(ROOT, 'tools', 'leveldesign', 'out', 'early')
ORIG = {f: j for f, j in load_all('levels').items() if f <= 30}
TPL = json.load(open(os.path.join(ROOT, 'tools', 'leveldesign', 'out', 'templates.json'), encoding='utf-8'))
META = json.load(open(os.path.join(ROOT, 'data', 'levels_meta.json'), encoding='utf-8'))
TAGS = {sl['file']: sl['tag'] for sl in META['slots']}
KEEP = ('key', 'rotation', 'scale', 'itemGroup', 'color', 'snap', 'snapGroup', 'freezeRotX', 'freezeRotY', 'nails', 'ice', 'bomb')


class Level:
    def __init__(self, n, idea, target_note=''):
        o = ORIG[n]
        self.n, self.idea, self.target_note = n, idea, target_note
        self.tag, self.moves, self.tut = TAGS.get(n, 0), o.get('moveCount', 30), o.get('tutorialKey', '')
        self.obs, self.items, self.target = [], [], None
        self.rng = random.Random(9100 + n)

    # ------------------------------------------------------------ item templates (from the original slot)
    def tpl(self, key, group=None, snap=None):
        best = None
        for s in ORIG[self.n]['spawns']:
            if s['key'] != key: continue
            if group is not None and (s.get('itemGroup') or 0) != group: continue
            if snap is not None and bool(s.get('snap')) != snap: continue
            best = s; break
        if best is None:
            t = TPL[key]
            best = {'key': key, 'rotation': t['rot'] or {'x': 0, 'y': 0, 'z': 0}, 'scale': {'x': 1, 'y': 1, 'z': 1},
                    'itemGroup': group or 0, 'color': t['color'] if t['color'] is not None else -1}
        s = {k: copy.deepcopy(best[k]) for k in KEEP if k in best}
        if group is not None: s['itemGroup'] = group
        if snap is not None:
            if snap: s['snap'] = True
            else:
                for k in ('snap', 'snapGroup'): s.pop(k, None)
        s.pop('nails', None)
        return s

    def spec(self, key, group=None, snap=None, sc=None, rot=None, k=None, **kw):
        s = self.tpl(key, group, snap)
        if sc is not None:
            s['scale'] = {'x': sc[0], 'y': sc[1], 'z': sc[2]} if isinstance(sc, (list, tuple)) else {'x': sc, 'y': sc, 'z': sc}
        if k is not None:
            s['scale'] = {a: round(v * k, 4) for a, v in s['scale'].items()}
        if rot is not None: s['rotation'] = {'x': 0, 'y': 0, 'z': rot}
        s.update(kw)
        return s

    def size(self, key, **kw):
        fp = footprint(self.spec(key, **kw))
        return fp['maxx'] - fp['minx'], fp['maxy'] - fp['miny']

    def put(self, key, x, y, target=False, center=False, **kw):
        """lowest point at y (or centre at y with center=True)"""
        s = self.spec(key, **kw)
        fp = footprint(s)
        oy = (fp['miny'] + fp['maxy']) / 2 if center else fp['miny']
        s = {'id': len(self.items) + 1, 'parent': 0, 'position': {'x': R2(x - (fp['minx'] + fp['maxx']) / 2), 'y': R2(y - oy)}, **s}
        self.items.append(s)
        if target: self.target = (key, round(fp['maxx'] - fp['minx'], 2))
        return fp['maxx'] - fp['minx'], fp['maxy'] - fp['miny']

    def grid(self, key, cols, rows, cx, y0, dx=None, dy=None, stagger=False, skip=(), **kw):
        w, h = self.size(key, **kw)
        dx = dx or w + 0.04; dy = dy or h + 0.03
        out = []
        for r in range(rows):
            n = cols - (1 if stagger and r % 2 else 0)
            x0 = cx - (n - 1) * dx / 2
            for c in range(n):
                if (c, r) in skip: continue
                self.put(key, x0 + c * dx, y0 + r * dy, **kw); out.append((x0 + c * dx, y0 + r * dy))
        return out

    def tri_stack(self, key, base, cx, y0, gap=0.04, **kw):
        """pyramid formation: base, base-1, ... 1"""
        w, h = self.size(key, **kw)
        for r in range(base):
            n = base - r; x0 = cx - (n - 1) * (w + gap) / 2
            for c in range(n): self.put(key, x0 + c * (w + gap), y0 + r * (h * 0.87), **kw)

    def pile(self, keys, count, x0, x1, y, pad=0.04, **kw):
        placed, r = 0, 0
        while placed < count:
            x = x0 + (0.2 if r % 2 else 0.02); top = y
            while placed < count:
                k = keys[placed % len(keys)] if isinstance(keys, list) else keys
                w, h = self.size(k, **kw)
                if x + w > x1: break
                self.put(k, x + w / 2, y, **kw); top = max(top, y + h); x += w + pad; placed += 1
            if top == y: break
            y = top + 0.02; r += 1
        return y

    # ------------------------------------------------------------ obstacles
    def ob(self, pts, **kw):
        self.obs.append(poly_ob(pts, **kw))

    def post(self, cx, ytop, w=0.5, h=0.45, **kw):
        self.ob([(cx - w / 2, ytop - h), (cx + w / 2, ytop - h), (cx + w / 2, ytop), (cx - w / 2, ytop)], **kw)

    def spike(self, cx, ytop, w=0.7, h=0.8, **kw):
        self.ob([(cx - w / 2, ytop - h), (cx + w / 2, ytop - h), (cx, ytop)], **kw)

    def spike_down(self, cx, ybot, w=0.7, h=0.8, **kw):
        self.ob([(cx, ybot), (cx + w / 2, ybot + h), (cx - w / 2, ybot + h)], **kw)

    def diamond(self, cx, cy, rx=0.45, ry=0.45, **kw):
        self.ob([(cx, cy - ry), (cx + rx, cy), (cx, cy + ry), (cx - rx, cy)], **kw)

    def peg(self, cx, cy, r=0.25, n=12, **kw):
        self.ob([(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)], **kw)

    def rod(self, x0, y0, x1, y1, th=0.22, **kw):
        dx, dy = x1 - x0, y1 - y0; L = math.hypot(dx, dy); nx, ny = -dy / L * th / 2, dx / L * th / 2
        self.ob([(x0 - nx, y0 - ny), (x1 - nx, y1 - ny), (x1 + nx, y1 + ny), (x0 + nx, y0 + ny)], **kw)

    def arc(self, cx, cy, rin, rout, a0, a1, seg=20, **kw):
        """ring sector from angle a0 to a1 (degrees, CCW)"""
        A = [math.radians(a0 + (a1 - a0) * i / seg) for i in range(seg + 1)]
        outer = [(cx + rout * math.cos(a), cy + rout * math.sin(a)) for a in A]
        inner = [(cx + rin * math.cos(a), cy + rin * math.sin(a)) for a in reversed(A)]
        self.ob(outer + inner, **kw)

    def chevron(self, cx, ytip, half, h, th=0.24, gap=0.0, **kw):
        """V basket (opening upwards), tip at ytip; optional gap at the tip"""
        g = gap / 2
        self.rod(cx - half, ytip + h, cx - g, ytip, th, **kw)
        self.rod(cx + g, ytip, cx + half, ytip + h, th, **kw)

    def roof(self, cx, ytop, half, h, th=0.24, **kw):
        """^ shape: splits whatever falls on it"""
        self.rod(cx - half, ytop - h, cx, ytop, th, **kw); self.rod(cx, ytop, cx + half, ytop - h, th, **kw)

    def wedge(self, sgn, ytop, depth=0.7, h=0.9, **kw):
        """triangle sticking out of the side wall (sgn -1 left / +1 right): flat top shelf at ytop, tapering down"""
        w = 3.22 * sgn
        self.ob([(w, ytop), (w - sgn * depth, ytop), (w, ytop - h)], **kw)

    def mirror(self, f, *a, **kw):
        """call f for x and -x (first positional arg is x)"""
        x, rest = a[0], a[1:]
        f(x, *rest, **kw); f(-x, *rest, **kw)

    # ------------------------------------------------------------ output
    def json(self):
        o = ORIG[self.n]
        return {'name': f'{self.n}-new', 'tag': self.tag, 'tutorialKey': self.tut, 'moveCount': self.moves,
                'passPercent': o.get('passPercent', 1), 'killDroppedPieces': True, 'basket': o.get('basket', {'x': 0, 'y': -3.5}),
                'parents': 0, 'spawns': self.items, 'obstacles': self.obs, 'routes': [],
                'design': {'handmade': True, 'version': 3, 'idea': self.idea, 'target': self.target, 'targetNote': self.target_note}}


# ============================================================================ levels
def L1():
    L = Level(1, 'Hướng dẫn: 1 quả dưa hấu khổng lồ ngồi trên giá chữ Y ở giữa. Chẻ dọc 1 nhát -> 2 nửa trượt khỏi giá.', 'dưa hấu')
    L.chevron(0, 0.2, 0.75, 0.45, gap=0.0)
    L.post(0, 0.25, 0.3, 1.4)
    L.put('Watermelon', 0, 0.32, target=True)
    return L

def L2():
    L = Level(2, 'Zigzag: 6 quả táo trên 6 bệ nhỏ xếp hình chữ Z. 3 quả thẳng hàng chéo - 1 nhát chéo ăn được nhiều quả.', 'táo thẳng hàng')
    pts = [(-2.05, 5.0), (0.0, 3.8), (2.05, 2.6), (-2.05, 1.4), (0.0, 0.2), (2.05, -1.0)]
    for x, y in pts:
        L.post(x, y, 0.42, 0.32)
        L.put('Apple', x, y + 0.01, target=(x, y) == (0.0, 3.8))
    return L

def L3():
    L = Level(3, 'Rổ chữ V khe đáy = 0.7 ngôi sao, 6 ngôi sao xếp kim tự tháp 3-2-1. Chẻ đôi sao đáy là lọt, sao bên trên lăn xuống thay chỗ.', 'sao đáy rổ')
    w, h = L.size('Sphere_Star')
    L.chevron(0, -0.6, 3.1, 2.3, gap=w * 0.72)
    L.tri_stack('Sphere_Star', 3, 0, 0.25, gap=0.06)
    L.target = ('Sphere_Star', round(w, 2))
    return L

def L4():
    L = Level(4, 'Một khối: 3 dưa hấu đứng trên 3 bệ nhỏ, 2 nêm tường giữ 2 quả ngoài; 13 táo chất thành tháp ngay trên dưa. Chẻ dưa giữa là cả tháp táo sụp xuống.', 'dưa hấu giữa')
    for x in (-2.05, 0.0, 2.05): L.post(x, -0.6, 0.5, 0.35)
    for x in (-2.05, 0.0, 2.05): L.put('Watermelon', x, -0.59, k=0.74, target=(x == 0))
    L.wedge(-1, 0.2, 0.45, 0.8); L.wedge(1, 0.2, 0.45, 0.8)
    L.pile('Apple', 13, -2.9, 2.9, 2.6, k=0.85)
    return L

def L5():
    L = Level(5, 'HARD: 1 khối duy nhất - cái bát cong (khe đáy 0.55) ôm 16 quả chuối gắn chặt xếp theo vòng bát, trái tim 14 quả táo gắn chặt đặt ngay trên chuối. Chuối nằm trong bát phải băm nhỏ mới lọt khe.', 'chuối trong bát')
    cy = 1.8
    d = math.degrees(math.asin(0.275 / 2.35))
    L.arc(0, cy, 2.35, 2.65, 195, 270 - d, seg=14); L.arc(0, cy, 2.35, 2.65, 270 + d, 345, seg=14)
    for R, n, a0, a1 in ((1.85, 8, 205, 335), (1.0, 5, 215, 325)):
        for i in range(n):
            a = math.radians(a0 + i * (a1 - a0) / (n - 1))
            L.put('Banana', R * math.cos(a), cy + R * math.sin(a), center=True, snap=True, rot=math.degrees(a) + 90)
    for x in (-1.05, 0.0, 1.05): L.put('Banana', x, cy + 0.35, center=True, snap=True, rot=0)
    heart = [(-1.35, 6.0), (-0.45, 6.0), (0.45, 6.0), (1.35, 6.0), (-1.8, 5.15), (-0.9, 5.15), (0, 5.15), (0.9, 5.15), (1.8, 5.15),
             (-1.35, 4.3), (-0.45, 4.3), (0.45, 4.3), (1.35, 4.3), (0, 3.45)]
    for x, y in heart: L.put('Apple', x, y - 0.7, center=True, snap=True, k=0.92)
    L.target = ('Banana', 1.64)
    return L

def L6():
    L = Level(6, 'Một khối đối xứng: 3 dưa hấu tựa trên 2 viên kim cương + 2 nêm tường, 2 dưa nữa lồng lên trên, 20 táo phủ kín đỉnh. Khe giữa kim cương và nêm vừa nửa quả dưa.', 'dưa hấu giữa')
    L.diamond(-1.05, -0.9, 0.42, 0.42); L.diamond(1.05, -0.9, 0.42, 0.42)
    L.wedge(-1, -0.7, 0.5, 0.9); L.wedge(1, -0.7, 0.5, 0.9)
    for x in (-2.1, 0.0, 2.1): L.put('Watermelon', x, -0.75, k=0.78, target=(x == 0))
    L.put('Watermelon', -1.05, 1.6, k=0.78); L.put('Watermelon', 1.05, 1.6, k=0.78)
    L.pile('Apple', 20, -3.0, 3.0, 4.2, k=0.85)
    return L

def L7():
    L = Level(7, 'Cột đôi: vách giữa chia 2 ống; ống trái 3 dưa hấu chồng nhau, ống phải 14 quả cam. Đáy mỗi ống là 2 mũi nhọn khe 0.7.', 'dưa hấu cột trái')
    L.rod(0, -1.3, 0, 6.6, 0.24)
    for cx in (-1.6, 1.6):
        L.spike(cx - 0.75, -1.0, 0.5, 0.55); L.spike(cx + 0.75, -1.0, 0.5, 0.55)
    for i in range(3): L.put('Watermelon', -1.6, -1.02 + i * 2.32, target=True)
    L.pile('Orange', 14, 0.2, 3.15, -1.0)
    return L

def L8():
    L = Level(8, 'Trông khó mà dễ: 2 tấm gỗ gắn chặt kẹp 100 viên bi giữa 2 cột trụ; tấm dưới gác lên 2 bệ (khe 2.0, ngắn hơn tấm) - chặt tấm 1-2 nhát là bi đổ ào.', 'tấm chặn đáy')
    L.post(-1.0, -0.2, 0.45, 0.35); L.post(1.0, -0.2, 0.45, 0.35)
    L.put('Box', 0, -0.19, snap=True, freezeRotX=True, freezeRotY=True, target=True, sc=(3.2, 0.8, 1.0))
    for i in range(6):
        L.put('Cylinder', -2.3, 0.0 + i * 1.02); L.put('Cylinder', 2.3, 0.0 + i * 1.02)
    L.post(-2.3, 0.0, 0.6, 0.3); L.post(2.3, 0.0, 0.6, 0.3)
    L.pile('Sphere', 100, -1.6, 1.6, 0.62, pad=0.02)
    L.put('Box', 0, 6.4, snap=True, freezeRotX=True, freezeRotY=True, sc=(3.2, 0.8, 1.0))
    return L

def L9():
    L = Level(9, 'SUPER HARD: vòng tròn kín ôm 10 quả cam + 1 chuối; ở đáy vòng 2 dưa hấu tựa vào nhau ngay trên lối ra duy nhất (khe 1.7). Phải băm dưa nhỏ mới mở được đường.', 'dưa hấu đáy vòng')
    d = math.degrees(math.asin(0.85 / 2.55))
    L.arc(0, 2.75, 2.55, 2.85, -90 + d, 270 - d, seg=48)
    L.put('Watermelon', -1.05, 0.6, target=True); L.put('Watermelon', 1.05, 0.6)
    L.put('Banana', 0, 2.2)
    L.pile('Orange', 8, -2.4, 2.4, 3.3)
    return L

def L10():
    L = Level(10, 'Trông khó mà dễ: tổ ong 10 trái dừa gắn chặt làm khung, 2 túi bi kẹt giữa các dừa. Bổ đúng 2 trái dừa đáy là bi tuôn ra.', 'dừa đáy')
    pos = [(-2.1, -0.5), (0, -0.5), (2.1, -0.5), (-1.05, 1.35), (1.05, 1.35), (-2.1, 3.2), (0, 3.2), (2.1, 3.2), (-1.05, 5.05), (1.05, 5.05)]
    for x, y in pos: L.put('Coconaut', x, y, center=True, snap=True, target=(y == -0.5 and x == 0))
    L.pile('Sphere', 110, -0.7, 0.7, 0.0, pad=0.01)
    L.pile('Sphere', 110, -0.7, 0.7, 3.7, pad=0.01)
    L.diamond(-1.05, -0.5, 0.35, 0.35); L.diamond(1.05, -0.5, 0.35, 0.35)
    return L

def L11():
    L = Level(11, 'Giới thiệu THỦY TINH: kim tự tháp cầu xen kẽ thủy tinh / cầu màu nằm trong 1 rổ chữ V (khe nửa quả). Chạm kính là vỡ, cầu màu lăn xuống khe.', 'cầu thủy tinh đáy')
    w, h = L.size('Sphere', group=3)
    L.chevron(0, -1.0, 3.1, 2.4, gap=w * 0.7)
    for r, n in enumerate((2, 3, 4, 3)):
        y = -0.95 + r * h * 0.88
        for c in range(n):
            x = (c - (n - 1) / 2) * (w + 0.03)
            g = 3 if (r + c) % 2 == 0 else 0
            L.put('Sphere', x, y, group=g, target=(r == 0 and c == 0))
    return L

def L12():
    L = Level(12, 'Bàn cờ thủy tinh có trọng lực: 5 cột x 5 ô xen kẽ hộp kính / quả gắn chặt, mỗi cột đứng trên 1 mũi nhọn. Phá ô dưới là cả cột phía trên mất đỡ và rơi thẳng xuống - các cột kề sát nên quả rơi hay tựa vào cột bên.', 'hộp kính đáy cột')
    base = -1.1
    for c in range(5):
        x, y = -2.6 + c * 1.3, base
        L.spike(x, base, 0.5, 0.55)
        for r in range(5):
            if (r + c) % 2 == 0:
                _, h = L.put('Box', x, y, group=3, snap=True, k=0.82, target=(r == 0 and c == 2))
            else:
                k = ['Orange', 'Apple', 'Sphere'][(r + c) % 3]
                _, h = L.put(k, x, y, snap=True, **({'group': 3} if k == 'Sphere' else {}))
            y += h + 0.005
    return L

def L13():
    L = Level(13, 'Hai kim tự tháp đối xứng: 6 khối chóp ngồi trên 2 rổ chữ V (khe 0.6), giữa là mũi nhọn chia đôi; 120 bi thủy tinh đổ đầy phía trên. Cắt chóp trước, bi tự vỡ.', 'khối chóp')
    for cx in (-1.6, 1.6):
        L.chevron(cx, -0.6, 1.45, 1.0, gap=0.6)
        L.put('Pyramid', cx, -0.35, k=0.6, target=(cx < 0))
        L.put('Pyramid', cx - 0.75, 0.9, k=0.6); L.put('Pyramid', cx + 0.75, 0.9, k=0.6)
    L.spike(0, 0.6, 0.45, 1.3)
    L.pile('Sphere', 120, -3.15, 3.15, 2.4, group=3, pad=0.02)
    return L

def L14():
    L = Level(14, 'Đồng hồ cát: 2 vòng cung cong tạo eo ở giữa (khe 0.65). 50 táo + 15 cam phía trên, 6 trái dừa nằm ngay cổ chai làm nút.', 'dừa ở cổ chai')
    L.arc(-3.55, 2.0, 2.9, 3.2, -60, 60, seg=20); L.arc(3.55, 2.0, 2.9, 3.2, 120, 240, seg=20)
    L.put('Coconaut', 0, 0.9, target=True)
    L.put('Coconaut', -1.05, 2.0); L.put('Coconaut', 1.05, 2.0)
    L.put('Coconaut', -1.6, 3.6); L.put('Coconaut', 0, 3.4); L.put('Coconaut', 1.6, 3.6)
    L.pile(['Apple', 'Apple', 'Apple', 'Orange'], 65, -2.9, 2.9, 5.3, pad=0.02)
    return L

def L15():
    L = Level(15, 'HARD: cột trụ sọc cao đứng giữa sàng chữ W, 30 quả dâu dồn hai bên. Khe sàng 0.95 - dâu chẻ đôi mới lọt, trụ phải chặt nhiều khúc.', 'cột trụ sọc')
    L.chevron(-1.62, -1.2, 1.6, 1.3, gap=0.95); L.chevron(1.62, -1.2, 1.6, 1.3, gap=0.95)
    L.post(0, 0.25, 0.6, 0.35)
    L.put('Cylinder_Striped', 0, 0.26, sc=(1.0, 0.72, 1.0), target=True)
    L.pile('Strawberry', 15, -3.15, -0.95, -0.3, pad=0.03); L.pile('Strawberry', 15, 0.95, 3.15, -0.3, pad=0.03)
    return L

def L16():
    L = Level(16, 'Thư giãn: 2 ống thủy tinh đối xứng, mỗi ống là chồng cầu thủy tinh xen cầu màu; giữa là thang 5 quả chuối gắn chặt treo dâu. Quẹt 1 nhát dọc là ống vỡ dây chuyền.', 'ống cầu thủy tinh')
    for s in (-1, 1):
        x = s * 2.35
        L.rod(x - s * 0.85, -1.0, x - s * 0.85, 5.6, 0.2)
        L.post(x, -1.0, 0.5, 0.3)
        for i in range(5): L.put('Sphere', x, -0.98 + i * 1.47, group=3 if i % 2 == 0 else 0, target=(i == 0 and s < 0))
    for i in range(5):
        y = -0.4 + i * 1.35
        L.put('Banana', 0, y, snap=True, rot=0)
        L.put('Strawberry', -0.75, y + 0.95, snap=True); L.put('Strawberry', 0, y + 0.95, snap=True); L.put('Strawberry', 0.75, y + 0.95, snap=True)
    return L

def L17():
    L = Level(17, 'Một khối: 2 dưa hấu to đứng trên 2 bệ, mũi nhọn ở giữa chẻ đôi dòng rơi, 2 nêm tường kẹp ngoài; trên là dưa nhỏ + dừa, 21 táo phủ đỉnh.', 'dưa hấu đáy')
    L.post(-1.5, -0.8, 0.5, 0.35); L.post(1.5, -0.8, 0.5, 0.35)
    L.spike(0, -0.4, 0.6, 1.0)
    L.wedge(-1, 0.4, 0.4, 1.0); L.wedge(1, 0.4, 0.4, 1.0)
    L.put('Watermelon', -1.5, -0.79, k=0.8, target=True); L.put('Watermelon', 1.5, -0.79, k=0.8)
    L.pile(['Watermelon', 'Coconaut', 'Coconaut', 'Coconaut', 'Watermelon', 'Coconaut', 'Coconaut'], 7, -3.0, 3.0, 2.0, k=0.62)
    L.pile('Apple', 21, -3.0, 3.0, 4.2, k=0.8)
    return L

def L18():
    L = Level(18, 'Đống gỗ: 3 khúc trụ sọc nằm ngang xếp tam giác trên 2 nôi chốt (khe 1.0), 15 quả cam chất ngay trên. Khúc gỗ dài phải chặt 2-3 khúc mới lọt.', 'khúc trụ')
    for x in (-1.45, 1.45):
        L.peg(x - 0.72, -0.6, 0.22); L.peg(x + 0.72, -0.6, 0.22)
    L.put('Cylinder_Striped', -1.45, -0.42, sc=(1.0, 2.7, 1.0), rot=90, target=True)
    L.put('Cylinder_Striped', 1.45, -0.42, sc=(1.0, 2.7, 1.0), rot=90)
    L.put('Cylinder_Striped', 0, 0.5, sc=(1.0, 2.7, 1.0), rot=90)
    L.pile('Orange', 15, -3.15, 3.15, 2.4, k=0.85, pad=0.03)
    return L

def L19():
    L = Level(19, 'SUPER HARD: lưới kim cương đối xứng 3 tầng; 6 dưa hấu kẹt giữa các viên kim cương (khe 0.6), 8 khối chóp ngồi trên đỉnh kim cương.', 'dưa hấu giữa kim cương')
    rows = [(-0.9, [-2.2, 0, 2.2]), (1.6, [-1.1, 1.1]), (4.1, [-2.2, 0, 2.2])]
    for y, xs in rows:
        for x in xs: L.diamond(x, y, 0.42, 0.42)
    melons = [(-1.1, -0.9), (1.1, -0.9), (0, 1.6), (-2.25, 1.6), (2.25, 1.6), (0, 4.1)]
    w, h = L.size('Watermelon')
    for x, y in melons: L.put('Watermelon', x, y - 0.25, target=(x, y) == (0, 1.6))
    for x in (-2.2, 2.2): L.put('Pyramid', x, -0.48); L.put('Pyramid', x, 4.52)
    for x in (-1.1, 1.1): L.put('Pyramid', x, 2.02)
    L.put('Pyramid', -1.1, 6.0); L.put('Pyramid', 1.1, 6.0)
    return L

def L20():
    L = Level(20, 'Thư giãn: 2 thanh sóng hai bên; 4 thanh gỗ gắn chặt làm 4 tầng kệ chở hộp thủy tinh, tầng đáy gác trên 2 bệ. Chém thanh gỗ là kệ sụp, hộp kính va nhau vỡ loảng xoảng.', 'thanh gỗ tầng đáy')
    for s in (-1, 1):
        pts = [(s * (2.95 + 0.25 * math.sin(i * 0.9)), -1.0 + i * 0.6) for i in range(13)]
        for a, b in zip(pts, pts[1:]): L.rod(a[0], a[1], b[0], b[1], 0.2)
    L.post(-1.4, -0.6, 0.5, 0.35); L.post(1.4, -0.6, 0.5, 0.35)
    for i, y in enumerate((-0.59, 1.3, 3.2, 5.1)):
        L.put('Box', 0, y, snap=True, freezeRotX=True, freezeRotY=True, target=(i == 0))
        bw, bh = L.size('Box', snap=True)
        gw, gh = L.size('Box', group=3)
        n = 4 if i % 2 == 0 else 3
        for c in range(n): L.put('Box', (c - (n - 1) / 2) * (gw + 0.06), y + bh + 0.01, group=3)
    return L

def L21():
    L = Level(21, 'Kẹp bánh: 2 tấm thủy tinh gắn chặt kín bề ngang kẹp 2 lớp bi; giữa là 4 dưa hấu + 3 dừa tựa trên 2 nêm tường và 1 viên kim cương. Vỡ tấm kính đáy là bi trút xuống, dưa/dừa vẫn mắc lại phải bổ.', 'tấm thủy tinh đáy')
    L.wedge(-1, -0.91, 0.6, 0.9); L.wedge(1, -0.91, 0.6, 0.9)
    L.put('Box', 0, -0.9, group=3, snap=True, sc=(0.55, 6.4, 1.0), target=True)
    L.wedge(-1, 0.85, 0.95, 1.0); L.wedge(1, 0.85, 0.95, 1.0)
    L.diamond(0, 0.45, 0.4, 0.4)
    L.pile('Sphere', 150, -3.1, 3.1, -0.33, pad=0.01)
    for x in (-2.0, 2.0): L.put('Watermelon', x, 0.9, k=0.8)
    for x in (-0.68, 0.68): L.put('Coconaut', x, 0.9)
    L.put('Watermelon', -0.9, 2.9, k=0.8); L.put('Watermelon', 0.9, 2.9, k=0.8); L.put('Coconaut', 0, 4.6)
    L.put('Box', 0, 5.9, group=3, snap=True, sc=(0.55, 6.4, 1.0))
    L.pile('Sphere', 150, -3.1, 3.1, 6.47, pad=0.01)
    return L

def L22():
    L = Level(22, 'Tủ 3 ngăn đứng trên 1 bệ thang giữa: cột gỗ + tấm kính gắn chặt chia ngăn, 2 ngăn ngoài có dưa hấu nhỏ ở đáy, cam gắn chặt + dâu rời phía trên. Tấm gỗ đáy chỉ gác trên bệ giữa: chặt 2 đầu tấm là 2 ngăn ngoài đổ xuống.', 'dưa hấu đáy tủ')
    L.ob([(-1.5, -1.6), (1.5, -1.6), (0.9, -0.71), (-0.9, -0.71)])
    L.put('Box', 0, -0.7, snap=True, freezeRotX=True, freezeRotY=True, rot=0, sc=(6.4, 0.4, 0.6))
    for x in (-2.95, -1.0, 1.0, 2.95): L.put('Box', x, -0.29, snap=True, freezeRotX=True, freezeRotY=True, rot=0, sc=(0.6, 4.8, 0.6))
    for cx in (-1.98, 1.98):
        L.put('Watermelon', cx, -0.28, k=0.48, target=(cx < 0))
        L.grid('Orange', 2, 2, cx, 1.05, dx=0.66, dy=0.8, snap=True, k=0.66)
    L.grid('Orange', 2, 3, 0, -0.28, dx=0.66, dy=0.8, snap=True, k=0.66)
    L.put('Box', 0, 4.55, group=3, snap=True, rot=0, sc=(6.4, 0.4, 0.6))
    L.pile('Strawberry', 30, -2.9, 2.9, 5.1, pad=0.02, snap=False)
    return L

def L23():
    L = Level(23, 'Tháp gạch zigzag: 4 cột hộp gắn chặt xếp so le trên 4 bệ, mỗi cột có 1 viên kính "chìa khóa" ở độ cao khác nhau. Vỡ đúng viên kính là cả phần cột phía trên rơi thẳng xuống.', 'viên kính chìa khóa')
    for c, (x, key_row) in enumerate(((-2.4, 1), (-0.8, 3), (0.8, 2), (2.4, 0))):
        L.post(x, -1.3, 0.6, 0.3)
        for r in range(9):
            g = 3 if r == key_row else 0
            L.put('Box', x + (0.17 if r % 2 else -0.17), -1.28 + r * 1.03, group=g, snap=True, snapGroup=c + 1, target=(c == 1 and r == key_row))
    return L

def L24():
    L = Level(24, 'Mục tiêu DƯA HẤU: dưa hấu khổng lồ nằm trong chữ X lớn, khe đáy = đúng nửa bề ngang dưa - chẻ thật giữa mới lọt; dưới khe là mái nhọn tách mảnh sang 2 bên. Trên dưa chất táo, chuối, dừa.', 'dưa hấu trong chữ X')
    w, h = L.size('Watermelon')
    g = w * 0.5
    L.rod(-3.15, 3.4, -g / 2 - 0.1, -0.7, 0.26); L.rod(g / 2 + 0.1, -0.7, 3.15, 3.4, 0.26)
    L.rod(-g / 2 - 0.1, -0.7, -1.6, -2.4, 0.26); L.rod(1.6, -2.4, g / 2 + 0.1, -0.7, 0.26)
    L.put('Watermelon', 0, -0.5, target=True)
    L.put('Coconaut', -1.9, 2.4, k=0.8); L.put('Coconaut', 1.9, 2.4, k=0.8)
    L.pile(['Apple', 'Banana', 'Apple'], 30, -3.0, 3.0, 3.9, pad=0.02)
    return L

def L25():
    L = Level(25, 'HARD: 1 khối 24 quýt + 8 lê đổ đầy 1 lưới zigzag tam giác (mũi xuống - mũi lên - mũi xuống). Khe giữa các tam giác 0.6 - quýt chẻ đôi là lọt, lê dài phải chặt ngang.', 'lê')
    for x in (-1.6, 1.6): L.spike_down(x, 2.4, 1.15, 0.75)
    L.spike(0.0, 1.0, 1.3, 0.75)
    L.wedge(-1, 0.9, 0.7, 0.8); L.wedge(1, 0.9, 0.7, 0.8)
    for x in (-1.6, 1.6): L.spike_down(x, -0.9, 1.2, 0.75)
    L.wedge(-1, -0.4, 0.35, 0.9); L.wedge(1, -0.4, 0.35, 0.9)
    L.pile(['Mandarin', 'Mandarin', 'Mandarin', 'Pear'], 32, -3.1, 3.1, 3.4, pad=0.02, k=0.85)
    L.target = ('Pear', 1.12)
    return L

def L26():
    L = Level(26, 'Trông dễ mà khó: 8 quả lê to đứng trên 8 cây kim mảnh xếp so le. Lê to và tròn đáy - mảnh cắt hay mắc vào kim bên dưới.', 'lê trên kim')
    pins = [(-2.3, 3.6), (-0.77, 3.6), (0.77, 3.6), (2.3, 3.6), (-1.55, 0.6), (0, 0.6), (1.55, 0.6)]
    for x, y in pins: L.spike(x, y, 0.22, 1.8)
    for i, (x, y) in enumerate(pins[:4]): L.put('Pear', x, y - 0.05, target=i == 1)
    for x, y in pins[4:]: L.put('Pear', x, y - 0.05)
    L.put('Pear', 0, 7.0)
    return L

def L27():
    L = Level(27, 'Vòng tròn đối xứng: 8 dưa hấu gắn chặt xếp thành vòng, bên trong 36 cam gắn chặt xếp lục giác, dâu ở tâm. Vòng đứng trên 1 mũi nhọn + 2 chốt, 2 nêm tường kẹp hai bên. Cắt dưa đáy là vòng sụp dây chuyền.', 'dưa hấu đáy vòng')
    for i in range(8):
        a = math.radians(-90 + i * 45)
        L.put('Watermelon', 3.0 * math.cos(a) * 0.86, 2.4 + 3.0 * math.sin(a), center=True, snap=True, target=(i == 0))
    for r in range(-2, 3):
        n = 5 - abs(r)
        for c in range(n):
            x = (c - (n - 1) / 2) * 0.95
            L.put('Orange', x, 2.4 + r * 0.85, center=True, snap=True, sc=0.72)
    L.pile('Strawberry', 15, -1.2, 1.2, 4.5, snap=True, pad=0.02)
    L.spike(0, -1.3, 0.7, 0.8)
    L.peg(-1.7, -1.1, 0.3); L.peg(1.7, -1.1, 0.3)
    L.wedge(-1, 2.0, 0.4, 1.0); L.wedge(1, 2.0, 0.4, 1.0)
    return L

def L28():
    L = Level(28, 'Trông dễ mà khó: 4 quả cầu khổng lồ chồng 2x2, mỗi quả đáy nằm trong 1 nôi 2 chốt tròn (khe 1.1 = nửa quả). Cầu tròn, mảnh lăn và kẹt giữa các chốt - phải cắt nhiều lần.', 'cầu khổng lồ đáy')
    w, _ = L.size('Sphere', sc=2.2)
    for x in (-2.1, -0.5, 0.5, 2.1): L.peg(x, -1.2, 0.24)
    L.put('Sphere', -1.3, -1.05, sc=2.2, target=True); L.put('Sphere', 1.3, -1.05, sc=2.2)
    L.put('Sphere', -1.3, -1.05 + w + 0.02, sc=2.2); L.put('Sphere', 1.3, -1.05 + w + 0.02, sc=2.2)
    return L

def L29():
    L = Level(29, 'SUPER HARD: kim tự tháp xen kẽ hộp thủy tinh + cam to gắn chặt, nằm gọn trong 1 phễu chữ V ôm sát (khe đáy 0.7). 16 cam nữa chất trên đỉnh.', 'cam to đáy')
    L.chevron(0, -0.9, 3.25, 5.7, gap=0.7)
    w, h = L.size('Box', group=3, snap=True, k=0.62)
    y = -0.88
    for r, n in enumerate([1, 2, 3, 4]):
        for c in range(n):
            x = (c - (n - 1) / 2) * (w + 0.02)
            if (r + c) % 2 == 0: L.put('Box', x, y, group=3, snap=True, k=0.62)
            else: L.put('Orange', x, y, snap=True, sc=1.15, target=(r == 1))
        y += h + 0.02
    L.pile('Orange', 16, -3.0, 3.0, y + 0.3, sc=0.95)
    return L

def L30():
    L = Level(30, 'Kết chương - trông khó mà dễ: 2 khúc trụ dài dựng đứng hai bên làm cột, giữa là phễu lớn chứa 200 bi, cổ phễu bị 1 quả cam bịt. Bổ cam là thác bi đổ ào.', 'cam nút cổ phễu')
    for sgn in (-1, 1):
        L.post(sgn * 2.55, -1.3, 0.5, 0.3)
        L.put('Cylinder_Striped', sgn * 2.55, -1.28)
    L.chevron(0, -0.2, 1.95, 2.5, gap=0.75)
    L.put('Orange', 0, -0.42, sc=1.0, target=True)
    L.pile('Sphere', 200, -1.85, 1.85, 0.45, pad=0.01)
    return L

ALL = [L1, L2, L3, L4, L5, L6, L7, L8, L9, L10, L11, L12, L13, L14, L15, L16, L17, L18, L19, L20,
       L21, L22, L23, L24, L25, L26, L27, L28, L29, L30]


def main(slots=None):
    os.makedirs(OUT, exist_ok=True)
    for fn in ALL:
        L = fn()
        if slots and L.n not in slots: continue
        json.dump(L.json(), open(os.path.join(OUT, f'{L.n}.json'), 'w', encoding='utf-8'), separators=(',', ':'))
        print(L.n, 'items', len(L.items), 'obs', len(L.obs), 'moves', L.moves, 'tag', L.tag, 'target', L.target)


if __name__ == '__main__':
    main([int(a) for a in sys.argv[1:]] or None)
