"""Quick top-down sketch of levels (obstacles + item footprints) for design review.

python render.py levels 1-30 out/orig_1_30.png
python render.py early 1-30 out/early_1_30.png     (reads out/early/baked_<n>.json)
"""
import json, os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lv import ROOT
from geom import footprint
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))


def load(src, n):
    if src == 'orig':
        return json.load(open(os.path.join(HERE, 'out', 'orig_baked', f'{n}.json'), encoding='utf-8'))
    if src == 'early':
        p = os.path.join(HERE, 'out', 'early', f'baked_{n}.json')
        if not os.path.exists(p): p = os.path.join(HERE, 'out', 'early', f'{n}.json')
    else:
        p = os.path.join(ROOT, 'data', src, f'{n}.json')
    return json.load(open(p, encoding='utf-8'))


def ob_world(o):
    sc = o.get('scale') or {'x': 1, 'y': 1}
    a = math.radians((o.get('rotation') or {}).get('z', 0) or 0)
    px, py = o['position']['x'], o['position']['y']
    pts = []
    for v in o.get('shape') or []:
        x, y = v['x'] * sc['x'], v['y'] * sc['y']
        pts.append((px + x * math.cos(a) - y * math.sin(a), py + x * math.sin(a) + y * math.cos(a)))
    return pts


COL = {0: (244, 114, 48), 1: (138, 90, 43), 2: (127, 201, 127), 3: (126, 200, 227), 4: (136, 136, 136), 6: (34, 34, 34)}
S = 34  # px per unit
CW, CH = int(6.8 * S), int(12 * S) + 26


def tp(x, y): return ((x + 3.4) * S, (8 - y) * S + 26)


def draw(img, ox, oy, j, title):
    d = ImageDraw.Draw(img, 'RGBA')
    d.rectangle([ox, oy, ox + CW - 1, oy + CH - 1], outline=(200, 200, 200), fill=(250, 250, 252))
    d.rectangle([ox + tp(-3.22, 0)[0], oy + 26, ox + tp(3.22, 0)[0], oy + CH - 1], outline=(180, 180, 180))
    for yy in (-3.5,):
        d.line([ox + tp(-3.22, yy)[0], oy + tp(0, yy)[1], ox + tp(3.22, yy)[0], oy + tp(0, yy)[1]], fill=(200, 60, 60), width=1)
    for o in j.get('obstacles', []):
        pts = ob_world(o)
        if len(pts) >= 3:
            c = (192, 57, 43, 230) if o.get('bladeProof') else ((39, 174, 96, 230) if o.get('bouncy') else (59, 91, 219, 220))
            d.polygon([(ox + tp(*p)[0], oy + tp(*p)[1]) for p in pts], fill=c)
    for s in j.get('spawns', []):
        fp = footprint(s)
        x, y = s['position']['x'], s['position']['y']
        g = s.get('itemGroup') or 0
        c = COL.get(g, COL[0])
        if s.get('snap'): c = (155, 89, 182)
        cx, cy = x + (fp['minx'] + fp['maxx']) / 2, y + (fp['miny'] + fp['maxy']) / 2
        w, h = (fp['maxx'] - fp['minx']) / 2, (fp['maxy'] - fp['miny']) / 2
        a, b = tp(cx - w, cy + h), tp(cx + w, cy - h)
        d.ellipse([ox + a[0], oy + a[1], ox + b[0], oy + b[1]], fill=c + (200,), outline=(0, 0, 0, 160))
    d.text((ox + 3, oy + 2), title, fill=(0, 0, 0))


def main():
    src, rng, out = sys.argv[1], sys.argv[2], sys.argv[3]
    a, b = (int(x) for x in rng.split('-'))
    ns = list(range(a, b + 1))
    cols = 10; rows = math.ceil(len(ns) / cols)
    img = Image.new('RGB', (cols * CW, rows * CH), 'white')
    for i, n in enumerate(ns):
        j = load(src, n)
        keys = {}
        for s in j['spawns']: keys[s['key']] = keys.get(s['key'], 0) + 1
        top = ', '.join(f'{k[:7]}{v}' for k, v in sorted(keys.items(), key=lambda kv: -kv[1])[:2])
        draw(img, (i % cols) * CW, (i // cols) * CH, j, f"{n} t{j.get('tag', 0)} m{j.get('moveCount')} | {top}")
    img.save(os.path.join(HERE, out))
    print('saved', out)


if __name__ == '__main__':
    main()
