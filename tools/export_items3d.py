"""Export the original game's 3D items (data/items.json + data/meshes.bin) to .glb files for reskin reference.

    python tools/export_items3d.py [out_dir]     (default: export/items3d)

Output:
  items/<Key>/<variant>.glb   one file per item variant (colour / glass ...), textures embedded as PNG
  props/<name>.glb            obstacle props (bouncer, screw, star, pipe cap ...)
  textures/<name>.png         every texture the items use (originals, for repainting)
  index.csv / index.json      item key, group, colour, file, materials, textures, size
Coordinates: glTF (Y up, metres = game units), same orientation as in game.
"""
import json, struct, sys, os, io, csv, math
from PIL import Image

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'export', 'items3d'))
db = json.load(open(os.path.join(ROOT, 'data', 'items.json'), encoding='utf-8'))
BIN = open(os.path.join(ROOT, 'data', 'meshes.bin'), 'rb').read()
TEXDIR = os.path.join(ROOT, 'assets', 'tex')
BOMB_MATS = ['M_StagedBomb_Fuse', 'M_StagedBomb_Ring', 'M_StagedBomb_Initial', 'M_StagedBomb_Initial']
GROUPS = {0: 'normal', 1: 'heavy', 2: 'light', 3: 'glass', 4: 'metal', 5: 'breakable', 6: 'bomb'}

def srgb2lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

_png = {}
def png(name):
    if name not in _png:
        p = os.path.join(TEXDIR, name + '.webp')
        if not os.path.exists(p):
            _png[name] = None
        else:
            b = io.BytesIO(); Image.open(p).save(b, 'PNG'); _png[name] = b.getvalue()
    return _png[name]

def mesh(mid):
    e = db['meshes'][str(mid)]; vc = e['vc']
    pos = list(struct.unpack_from('<%df' % (vc * 3), BIN, e['pos']))
    for i in range(2, len(pos), 3): pos[i] = -pos[i]
    nrm = None
    if 'nrm' in e:
        raw = struct.unpack_from('<%db' % (vc * 4), BIN, e['nrm'])
        nrm = []
        for i in range(vc): nrm += [raw[i*4] / 127, raw[i*4+1] / 127, -raw[i*4+2] / 127]
    uv = list(struct.unpack_from('<%df' % (vc * 2), BIN, e['uv'])) if 'uv' in e else [0.0] * (vc * 2)
    subs = []
    for off, cnt, sz in e['sub']:
        src = struct.unpack_from('<%d%s' % (cnt, 'I' if sz == 4 else 'H'), BIN, off)
        tri = []
        for i in range(0, cnt, 3): tri += [src[i], src[i+2], src[i+1]]
        subs.append(tri)
    return pos, nrm, uv, subs

def matmul(a, b): return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]
S = [[1,0,0,0],[0,1,0,0],[0,0,-1,0],[0,0,0,1]]
def det3(m): return (m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1]) - m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0]) + m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]))

def norm(v):
    l = math.sqrt(sum(x*x for x in v)) or 1; return [x / l for x in v]

def gltf_material(name):
    d = db['materials'].get(name, {'color': [0.8, 0.8, 0.8, 1]})
    sh = d.get('shader', '')
    m = {'name': name, 'pbrMetallicRoughness': {}}
    pbr = m['pbrMetallicRoughness']
    tex = None
    if 'Fragile Ice' in sh or 'Ice Mobile' in sh:
        pbr.update(baseColorFactor=[srgb2lin(0x7c/255), srgb2lin(0xc4/255), 1.0, 0.68], metallicFactor=0.2, roughnessFactor=0.05)
        m['alphaMode'] = 'BLEND'; m['emissiveFactor'] = [0.02, 0.2, 0.63]
    else:
        col = d.get('color') or [1, 1, 1, 1]
        pbr['baseColorFactor'] = [srgb2lin(min(1, c)) for c in col[:3]] + [col[3] if len(col) > 3 else 1]
        pbr['metallicFactor'] = min(0.6, d.get('metal', 0) or 0)
        pbr['roughnessFactor'] = max(0.18, 1 - (d.get('smooth', 0.5) if d.get('smooth') is not None else 0.5) * 0.95)
        if d.get('map') and d.get('mapKey') not in ('_ReflectionTex', '_NoiseMap') and png(d['map']):
            tex = d['map']
        if d.get('emis'): m['emissiveFactor'] = [srgb2lin(min(1, c)) * 0.35 for c in d['emis'][:3]]
        if d.get('transparent'): m['alphaMode'] = 'BLEND'
    if 'Rainbow' in sh: pbr['baseColorFactor'] = [1, 1, 1, 1]
    return m, tex, d.get('tile')

class GLB:
    def __init__(self): self.bin = bytearray(); self.views = []; self.acc = []; self.g = {'asset': {'version': '2.0', 'generator': 'slice-away export_items3d'}, 'scene': 0}
    def view(self, data, target=None):
        while len(self.bin) % 4: self.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(data)}
        if target: v['target'] = target
        self.bin += data; self.views.append(v); return len(self.views) - 1
    def accessor(self, fmt, vals, ctype, typ, n, target, mm=False):
        a = {'bufferView': self.view(struct.pack('<%d%s' % (len(vals), fmt), *vals), target), 'componentType': ctype, 'count': n, 'type': typ}
        if mm:
            k = 3; a['min'] = [min(vals[i::k]) for i in range(k)]; a['max'] = [max(vals[i::k]) for i in range(k)]
        self.acc.append(a); return len(self.acc) - 1
    def build(self, name, prims, materials, textures):
        g = self.g
        g['scenes'] = [{'nodes': [0]}]; g['nodes'] = [{'name': name, 'mesh': 0}]
        g['meshes'] = [{'name': name, 'primitives': prims}]
        g['materials'] = materials
        if textures:
            g['images'] = []; g['textures'] = []; g['samplers'] = [{'wrapS': 10497, 'wrapT': 10497, 'minFilter': 9987, 'magFilter': 9729}]
            for tname in textures:
                iv = self.view(png(tname)); g['images'].append({'name': tname, 'bufferView': iv, 'mimeType': 'image/png'})
                g['textures'].append({'sampler': 0, 'source': len(g['images']) - 1})
        while len(self.bin) % 4: self.bin.append(0)
        g['bufferViews'] = self.views; g['accessors'] = self.acc; g['buffers'] = [{'byteLength': len(self.bin)}]
        js = json.dumps(g, separators=(',', ':')).encode()
        js += b' ' * ((4 - len(js) % 4) % 4)
        out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(self.bin))
        out += struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(self.bin), 0x004E4942) + bytes(self.bin)
        return out

def export(name, parts, path):
    """parts: list of (mesh_id, mat_names, matrix4 or None). Returns info dict."""
    bymat = {}  # material name -> [pos, nrm, uv, idx]
    for mid, mats, m4 in parts:
        pos, nrm, uv, subs = mesh(mid)
        vc = len(pos) // 3
        if m4 is not None:
            mm = matmul(matmul(S, m4), S)
            P = []; N = []
            for i in range(vc):
                x, y, z = pos[i*3:i*3+3]
                P += [mm[r][0]*x + mm[r][1]*y + mm[r][2]*z + mm[r][3] for r in range(3)]
                if nrm:
                    a, b, c = nrm[i*3:i*3+3]
                    N += norm([mm[r][0]*a + mm[r][1]*b + mm[r][2]*c for r in range(3)])  # ok for uniform-ish scale
            pos = P; nrm = N if nrm else None
            flip = det3(mm) < 0
        else:
            flip = False
        for si, tri in enumerate(subs):
            mname = mats[si] if si < len(mats) else mats[-1]
            b = bymat.setdefault(mname, [[], [], [], []])
            base = len(b[0]) // 3
            remap = {}
            for t in range(0, len(tri), 3):
                f = [tri[t], tri[t+2], tri[t+1]] if flip else tri[t:t+3]
                for vi in f:
                    if vi not in remap:
                        remap[vi] = base + len(remap)
                        b[0] += pos[vi*3:vi*3+3]
                        b[1] += (nrm[vi*3:vi*3+3] if nrm else [0, 1, 0])
                        b[2] += uv[vi*2:vi*2+2]
                    b[3].append(remap[vi])
    G = GLB(); prims = []; materials = []; textures = []; info_tex = []
    lo = [1e9] * 3; hi = [-1e9] * 3
    for mname, (P, N, U, I) in bymat.items():
        m, tex, tile = gltf_material(mname)
        rep, off = (1, 1), (0, 0)
        if tex and tile: rep, off = (tile[0], tile[1]), (tile[2], tile[3])
        n = len(P) // 3
        UV = []
        for i in range(n):
            u, v = U[i*2], U[i*2+1]
            UV += [u * rep[0] + off[0], 1 - (v * rep[1] + off[1])]
        for k in range(3):
            lo[k] = min(lo[k], min(P[k::3])); hi[k] = max(hi[k], max(P[k::3]))
        if tex:
            if tex not in textures: textures.append(tex)
            m['pbrMetallicRoughness']['baseColorTexture'] = {'index': textures.index(tex)}
            info_tex.append(tex)
        materials.append(m)
        attrs = {'POSITION': G.accessor('f', P, 5126, 'VEC3', n, 34962, True),
                 'NORMAL': G.accessor('f', N, 5126, 'VEC3', n, 34962),
                 'TEXCOORD_0': G.accessor('f', UV, 5126, 'VEC2', n, 34962)}
        prims.append({'attributes': attrs, 'indices': G.accessor('I', I, 5125, 'SCALAR', len(I), 34963), 'material': len(materials) - 1})
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(G.build(name, prims, materials, textures))
    return {'materials': list(bymat), 'textures': info_tex, 'size': [round(hi[k] - lo[k], 3) for k in range(3)]}

def safe(s): return ''.join(c if c.isalnum() or c in '-_ .' else '_' for c in s).strip()

def main():
    rows = []
    items = db['items']
    for key in items:
        it = items[key]
        base, grp, col = key.split('|')
        parts = [(p['mesh'], p['mats'], p['m']) for p in it['parts']]
        if not parts and base == 'Bomb':  # the bomb item has no mesh of its own: the game shows the StagedBomb prop
            parts = [(db['props']['StagedBomb_Normalized'], BOMB_MATS, None)]
        fname = safe(it['name'].lstrip('_'))
        rel = os.path.join('items', safe(base), fname + '.glb')
        if any(r['file'] == rel.replace(os.sep, '/') for r in rows):
            rel = os.path.join('items', safe(base), fname + '_' + GROUPS.get(int(grp), grp) + '.glb')
        info = export(it['name'], parts, os.path.join(OUT, rel))
        rows.append({'key': base, 'group': GROUPS.get(int(grp), grp), 'color': int(col), 'name': it['name'], 'file': rel.replace('\\', '/'),
                     'size_xyz': info['size'], 'materials': info['materials'], 'cut_material': it.get('cap'), 'textures': sorted(set(info['textures']))})
        print(len(rows), rel)
    for pname, mid in db['props'].items():
        mats = [m for m in db['materials'] if False]
        e = db['meshes'][str(mid)]
        rel = os.path.join('props', safe(pname) + '.glb')
        info = export(pname, [(mid, ['M_Prop_Default'] * len(e['sub']), None)], os.path.join(OUT, rel))
        rows.append({'key': 'PROP', 'group': 'prop', 'color': -1, 'name': pname, 'file': rel.replace('\\', '/'), 'size_xyz': info['size'], 'materials': [], 'cut_material': None, 'textures': []})
    # all textures referenced by any material, as PNG
    used = sorted({m['map'] for m in db['materials'].values() if m.get('map')})
    os.makedirs(os.path.join(OUT, 'textures'), exist_ok=True)
    for t in used:
        if png(t): open(os.path.join(OUT, 'textures', safe(t) + '.png'), 'wb').write(png(t))
    json.dump({'items': rows, 'materials': db['materials']}, open(os.path.join(OUT, 'index.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    with open(os.path.join(OUT, 'index.csv'), 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f); w.writerow(['key', 'group', 'color', 'name', 'file', 'size_x', 'size_y', 'size_z', 'materials', 'cut_material', 'textures'])
        for r in rows:
            w.writerow([r['key'], r['group'], r['color'], r['name'], r['file'], *r['size_xyz'], ' '.join(r['materials']), r['cut_material'] or '', ' '.join(r['textures'])])
    print('done', len(rows), 'files ->', OUT)

if __name__ == '__main__':
    main()
