"""2D footprints of items exactly like game.js itemShape (hull points -> unity rotation/scale -> xy)."""
import json, math, os, functools
from lv import ROOT
import numpy as np

DB = json.load(open(os.path.join(ROOT, 'data', 'items.json'), encoding='utf-8'))
ITEMS = DB['items']

def find_item(key, group=0, color=-1):
    for k in (f'{key}|{group}|{color}', f'{key}|{group}|-1', f'{key}|0|{color}', f'{key}|0|-1'):
        if k in ITEMS: return ITEMS[k]
    for k in ITEMS:
        if k.startswith(key + '|'): return ITEMS[k]
    return None

def rot_matrix(r):
    x, y, z = (math.radians(r.get(a, 0) or 0) for a in 'xyz')
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    R = Ry @ Rx @ Rz
    M = np.diag([1, 1, -1])
    return M @ R @ M

@functools.lru_cache(maxsize=None)
def _pts(key, group, color):
    it = find_item(key, group, color)
    if not it: return None
    pts = [[p[0], p[1], -p[2]] for c in it['cols'] for p in c['hull']]
    return np.array(pts) if pts else None

def footprint(spec):
    """-> dict(minx,maxx,miny,maxy,r,area) relative to the spawn position."""
    P = _pts(spec['key'], spec.get('itemGroup', 0) or 0, spec.get('color', -1) if spec.get('color') is not None else -1)
    sc = spec.get('scale') or {'x': 1, 'y': 1, 'z': 1}
    if P is None:
        s = max(abs(sc['x']), abs(sc['y'])) * 0.5
        return {'minx': -s, 'maxx': s, 'miny': -s, 'maxy': s, 'r': s, 'area': 4 * s * s}
    W = (rot_matrix(spec.get('rotation') or {}) @ (P * np.array([sc['x'], sc['y'], sc['z']])).T).T[:, :2]
    r = float(np.max(np.hypot(W[:, 0], W[:, 1])))
    mn, mx = W.min(0), W.max(0)
    # area of 2D hull
    from scipy.spatial import ConvexHull
    try: area = float(ConvexHull(W).volume)
    except Exception: area = float((mx[0] - mn[0]) * (mx[1] - mn[1]))
    return {'minx': float(mn[0]), 'maxx': float(mx[0]), 'miny': float(mn[1]), 'maxy': float(mx[1]), 'r': r, 'area': area}
