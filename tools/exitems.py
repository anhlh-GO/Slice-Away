# Export sliceable item prefabs (ItemRegistrySO) -> data/items.json, data/meshes.bin/json, materials + textures
# usage: python -I exitems.py <data.unity3d> <registry.json> <outdir>
import UnityPy, sys, json, struct, os, math
import numpy as np
from scipy.spatial import ConvexHull
from UnityPy.helpers.MeshHelper import MeshHandler

BUNDLE, REG, OUT = sys.argv[1:4]
env = UnityPy.load(BUNDLE)
SA = [f2 for f in env.files.values() for n, f2 in getattr(f, 'files', {}).items() if n == 'sharedassets0.assets'][0]
O = SA.objects
ents = json.load(open(REG))
os.makedirs(os.path.join(OUT, 'data'), exist_ok=True)
os.makedirs(os.path.join(OUT, 'assets', 'tex'), exist_ok=True)

def qmat(q):
    x, y, z, w = q.x, q.y, q.z, q.w
    return np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                     [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                     [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])
def trs(tr):
    m = np.eye(4); p = tr.m_LocalPosition; s = tr.m_LocalScale
    m[:3, :3] = qmat(tr.m_LocalRotation) @ np.diag([s.x, s.y, s.z]); m[:3, 3] = [p.x, p.y, p.z]
    return m

def comps(go):
    out = []
    for c in go.m_Component:
        ob = c.component.deref()
        t = ob.type.name
        if t == 'MonoBehaviour':
            mb = ob.read(check_read=False)
            try: sn = mb.m_Script.read().m_ClassName
            except Exception: sn = '?'
            out.append(('MB:' + sn, ob, mb))
        else:
            try: out.append((t, ob, ob.read()))
            except Exception: out.append((t, ob, None))
    return out

meshes = {}      # pathid -> (name, data)
mesh_order = []
def mesh_id(pptr):
    pid = pptr.m_PathID
    if pid == 0: return None
    if pid not in meshes:
        m = pptr.read()
        h = MeshHandler(m); h.process()
        v = np.array(h.m_Vertices, dtype=np.float32).reshape(-1, 3)
        vc = len(v)
        n = np.array(h.m_Normals, dtype=np.float32).reshape(vc, -1)[:, :3] if h.m_Normals else None
        uv = np.array(h.m_UV0, dtype=np.float32).reshape(vc, -1)[:, :2] if h.m_UV0 else None
        tris = h.get_triangles()
        meshes[pid] = dict(name=m.m_Name, v=v, n=n, uv=uv, sub=[np.array(t, dtype=np.uint32).reshape(-1) for t in tris])
        mesh_order.append(pid)
    return pid

def hullpts(v, M=None):
    if M is not None:
        v = (np.c_[v, np.ones(len(v))] @ M.T)[:, :3]
    v = np.unique(np.round(v, 4), axis=0)
    try:
        h = ConvexHull(v); v = v[h.vertices]
    except Exception: pass
    if len(v) > 160:  # thin out: keep extreme points along many directions
        dirs = np.random.RandomState(1).normal(size=(400, 3)); idx = set()
        for d in dirs: idx.add(int(np.argmax(v @ d)))
        v = v[sorted(idx)]
    return np.round(v, 4).tolist()

materials = {}
textures = {}
def tex_name(tp):
    if not tp or tp.m_PathID == 0: return None
    t = tp.read()
    if tp.m_PathID not in textures:
        textures[tp.m_PathID] = t.m_Name
        fn = os.path.join(OUT, 'assets', 'tex', t.m_Name + '.webp')
        if not os.path.exists(fn):
            try:
                img = t.image
                if img.width > 1024 or img.height > 1024:
                    img.thumbnail((1024, 1024))
                img.save(fn, 'WEBP', quality=86)
            except Exception as e:
                print('tex fail', t.m_Name, e)
    return t.m_Name

def mat(pptr):
    if not pptr or pptr.m_PathID == 0: return None
    m = pptr.read(); name = m.m_Name
    if name in materials: return name
    try: sh = m.m_Shader.read().m_ParsedForm.m_Name
    except Exception: sh = '?'
    sp = m.m_SavedProperties
    texs = {k: v.m_Texture for k, v in sp.m_TexEnvs}
    cols = {k: [round(c, 4) for c in (v.r, v.g, v.b, v.a)] for k, v in sp.m_Colors}
    fl = {k: v for k, v in sp.m_Floats}
    d = dict(shader=sh)
    mk = sh.startswith('MK/') or 'Fruit Studio' in sh
    col = cols.get('_Color') if mk else cols.get('_BaseColor', cols.get('_Color'))
    if col: d['color'] = col
    for key in ('_AlbedoMap', '_BaseMap', '_MainTex', '_FleshTex', '_ReflectionTex'):
        if key in texs and texs[key].m_PathID:
            tn = tex_name(texs[key]); d['map'] = tn; d['mapKey'] = key
            st = dict(sp.m_TexEnvs)[key]
            d['tile'] = [round(st.m_Scale.x, 4), round(st.m_Scale.y, 4), round(st.m_Offset.x, 4), round(st.m_Offset.y, 4)]
            break
    d['metal'] = round(fl.get('_Metallic', 0), 3); d['smooth'] = round(fl.get('_Smoothness', fl.get('_Glossiness', 0.5)), 3)
    if '_EmissionColor' in cols and sum(cols['_EmissionColor'][:3]) > 0.05: d['emis'] = cols['_EmissionColor']
    if fl.get('_Surface', 0) == 1: d['transparent'] = True
    materials[name] = d
    return name

def walk(go, M, parts, cols, sl):
    cs = comps(go)
    tr = [c for n, o, c in cs if n == 'Transform'][0]
    M = M @ trs(tr)
    mf = [c for n, o, c in cs if n == 'MeshFilter']
    mr = [c for n, o, c in cs if n == 'MeshRenderer']
    if mf and mr and mr[0].m_Enabled:
        pid = mesh_id(mf[0].m_Mesh)
        if pid: parts.append(dict(mesh=pid, mats=[mat(x) for x in mr[0].m_Materials], m=np.round(M, 5).tolist()))
    for n, o, c in cs:
        if n == 'MeshCollider' and c is not None and c.m_Mesh.m_PathID:
            pid = mesh_id(c.m_Mesh); cols.append(dict(hull=hullpts(meshes[pid]['v'], M)))
        elif n == 'BoxCollider' and c is not None:
            ce, sz = c.m_Center, c.m_Size
            pts = [[ce.x + sx * sz.x / 2, ce.y + sy * sz.y / 2, ce.z + sz_ * sz.z / 2] for sx in (-1, 1) for sy in (-1, 1) for sz_ in (-1, 1)]
            cols.append(dict(hull=hullpts(np.array(pts), M)))
        elif n == 'SphereCollider' and c is not None:
            ce = c.m_Center; r = c.m_Radius
            pts = [[ce.x + r * math.cos(a) * math.cos(b), ce.y + r * math.sin(a) * math.cos(b), ce.z + r * math.sin(b)] for a in np.linspace(0, 2 * math.pi, 16, endpoint=False) for b in (-0.6, 0, 0.6)]
            cols.append(dict(hull=hullpts(np.array(pts), M)))
        elif n == 'CapsuleCollider' and c is not None:
            ce = c.m_Center; r = c.m_Radius; h = max(c.m_Height / 2 - r, 0); ax = c.m_Direction
            pts = []
            for e in (-h, h):
                for a in np.linspace(0, 2 * math.pi, 12, endpoint=False):
                    for b in (-0.7, 0, 0.7):
                        p = [r * math.cos(a) * math.cos(b), r * math.sin(a) * math.cos(b), r * math.sin(b)]
                        p[ax] += e
                        pts.append([ce.x + p[0], ce.y + p[1], ce.z + p[2]])
            cols.append(dict(hull=hullpts(np.array(pts), M)))
        elif n == 'MB:Sliceable3D':
            raw = o.get_raw_data()
            fid, cap = struct.unpack_from('<iq', raw, 180)
            if cap and cap in O and O[cap].type.name == 'Material':
                sl['cap'] = mat(O[cap].read().object_reader if False else type('P', (), {'m_PathID': cap, 'read': lambda s=None, c=cap: O[c].read()})())
    for ch in tr.m_Children:
        walk(ch.read().m_GameObject.read(), M, parts, cols, sl)

# registry raw: read sound names per entry (strings after the prefab block)
regraw = open(os.path.join(os.path.dirname(REG), 'mb_ItemRegistrySO.bin'), 'rb').read()
def sounds_at(off, nxt):
    seg = regraw[off:nxt]
    import re
    return [m.decode() for m in re.findall(rb'(?:Slice|Grind|Knife|Break|Swish)[A-Za-z_]*', seg)]

items = {}
offs = [e['off'] for e in ents] + [len(regraw)]
for i, e in enumerate(ents):
    go = O[e['prefab']].read(check_read=False).m_GameObject.read()
    parts, cols, sl = [], [], {}
    walk(go, np.eye(4), parts, cols, sl)
    # root transform should not be applied (spawn sets it); undo root TRS
    if not cols:
        allv = []
        for p in parts:
            mm = np.array(p['m']); v = meshes[p['mesh']]['v']
            allv.append((np.c_[v, np.ones(len(v))] @ mm.T)[:, :3])
        cols.append(dict(hull=hullpts(np.vstack(allv)), auto=True))
    snd = sounds_at(e['off'], offs[i + 1])
    k = f"{e['key']}|{e['group']}|{e['color']}"
    items[k] = dict(name=go.m_Name, parts=parts, cols=cols, cap=sl.get('cap'), snd=snd)
    print(i, k, go.m_Name, len(parts), len(cols), sl.get('cap'), snd)

# extra materials and named meshes used by obstacles / modules / backdrop
EXTRA_MATS = ['01_Background', 'M_FreeformObstacle', 'M_FreeformObstacleHard', 'M_FreeformObstacleSuperHard', 'M_Obstacle', 'M_ObstacleHard',
              'M_ObstacleSuperHard', 'M_Screw', 'M_ScrewHard', 'M_ScrewSuperHard', 'M_Pipe_Body', 'M_Pipe_Plate', 'M_Pipe_Ring', 'M_Pipe_WallPlate',
              'M_Placeholder_BladeProof_Metal', 'M_Placeholder_Bouncer_Strip', 'M_Placeholder_Nail_Head', 'M_Placeholder_Spawner_Mouth',
              'M_Bouncer_Frame', 'M_Bouncer_Groove', 'M_Bouncer_Surface', 'M_Bouncer_Target', 'M_Bouncer_InnerRim', 'M_Bouncer_Light',
              'M_Pinball_Plastic_White', 'M_Pinball_End_Steel', 'M_StagedBomb_Fuse', 'M_StagedBomb_Initial', 'M_StagedBomb_Ring', 'M_StagedBomb_Red',
              'M_StagedBomb_Purple', 'M_Ice_Mobile_Layers1', 'M_Ice_Mobile_Layers2', 'M_Ice_Mobile_Layers3', 'M_Arm_Gold', 'M_Arm_Hub_Gold',
              'M_Arm_Purple', 'M_Arm_Hub_Purple', 'M_Blue', 'M_Metal_Trim', 'M_Wall_Splash', 'M_Grinder_Toon', 'M_Grinder_Yellow', 'M_Grinder_Blue', 'M_Grinder_Hard', 'M_Grinder_SuperHard']
EXTRA_MESH = ['Screw', 'SM_ScrewHead', 'Ice_Cube_Game', 'Ice_Cube_Chipped_Game', 'StagedBomb_Normalized', 'SM_Bouncer_Polished',
              'SM_Bouncer_ImpactStrip', 'Number_Plate', 'Center • Golden Star', 'SM_Pipe_Cap', 'Arm_Cap', 'Arm_head', 'Arm_mid', 'Head_Pipe']
props = {}
for pid, o in O.items():
    t = o.type.name
    if t == 'Material':
        n = o.peek_name()
        if n in EXTRA_MATS and n not in materials:
            mat(type('P', (), {'m_PathID': pid, 'read': lambda s=None, c=pid: O[c].read()})())
    elif t == 'Mesh':
        n = o.peek_name()
        if (n in EXTRA_MESH or n.replace('�', '•') in EXTRA_MESH) and n not in props:
            props[n] = mesh_id(type('P', (), {'m_PathID': pid, 'read': lambda s=None, c=pid: O[c].read()})())
groups = {}
for o in env.objects:
    if o.type.name == 'GameObject' and o.peek_name() in ('GrinderGoup',) and o.peek_name() not in groups:
        parts = []; walk(o.read(), np.eye(4), parts, [], {}); groups[o.peek_name()] = parts
print('groups', {k: len(v) for k, v in groups.items()})
print('extra mats', [m for m in EXTRA_MATS if m not in materials], 'props', props)

# write meshes.bin: per mesh pos f32*3, nrm i8*4, uv f32*2, idx u32
blob = bytearray(); mj = {}
for pid in mesh_order:
    m = meshes[pid]; ent = dict(name=m['name'], vc=len(m['v']))
    ent['pos'] = len(blob); blob += m['v'].astype('<f4').tobytes()
    if m['n'] is not None:
        nn = np.clip(np.round(m['n'] * 127), -127, 127).astype(np.int8)
        nn = np.c_[nn, np.zeros(len(nn), np.int8)]
        ent['nrm'] = len(blob); blob += nn.tobytes()
    if m['uv'] is not None:
        ent['uv'] = len(blob); blob += m['uv'].astype('<f4').tobytes()
    ent['sub'] = []
    for s in m['sub']:
        big = s.max(initial=0) > 65535
        while len(blob) % 4: blob.append(0)
        ent['sub'].append([len(blob), len(s), 4 if big else 2])
        blob += s.astype('<u4' if big else '<u2').tobytes()
    while len(blob) % 4: blob.append(0)
    mj[str(pid)] = ent
open(os.path.join(OUT, 'data', 'meshes.bin'), 'wb').write(blob)
json.dump(dict(meshes=mj, materials=materials, items=items, props=props, groups=groups), open(os.path.join(OUT, 'data', 'items.json'), 'w'), separators=(',', ':'))
print('meshes', len(mj), 'bytes', len(blob), 'mats', len(materials), 'tex', len(textures))
