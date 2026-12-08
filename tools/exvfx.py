# Export Unity ParticleSystem prefabs (P_VFX_*) into a compact JSON for js/vfx.js.
# usage: python -I exvfx.py <xapk_root> <registry.json> <mb_ItemRegistrySO.bin> <out_dir>
import UnityPy, glob, json, struct, sys, os, math
ROOT, REG, REGRAW, OUT = sys.argv[1:5]
files = [f for f in glob.glob(ROOT + '/x_*/assets/bin/Data/*') + glob.glob(ROOT + '/x_*/assets/assets/bin/Data/*') if not f.endswith(('.json', '.config'))]
env = UnityPy.load(*files)
SA = None
for f in env.files.values():
    for n, f2 in getattr(f, 'files', {}).items():
        if n == 'sharedassets0.assets': SA = f2
O = SA.objects
os.makedirs(OUT + '/tex', exist_ok=True)

def r4(x): return round(float(x), 4)

# ---------- curves ----------
def kcurve(c):
    return [[r4(k['time']), r4(k['value']), r4(k['inSlope']), r4(k['outSlope'])] for k in c['m_Curve']]
def mm(c, s=1.0):
    """MinMaxCurve -> [mode, max, min, curveMax, curveMin]"""
    if c is None: return None
    m = c['minMaxState']
    out = {'m': m, 's': r4(c['scalar'] * s), 'n': r4(c['minScalar'] * s)}
    if m in (1, 2): out['c'] = kcurve(c['maxCurve'])
    if m == 2: out['c2'] = kcurve(c['minCurve'])
    return out
def grad(g):
    nc, na = g['m_NumColorKeys'], g['m_NumAlphaKeys']
    cols = [[r4(g['ctime%d' % i] / 65535), r4(g['key%d' % i]['r']), r4(g['key%d' % i]['g']), r4(g['key%d' % i]['b'])] for i in range(nc)]
    als = [[r4(g['atime%d' % i] / 65535), r4(g['key%d' % i]['a'])] for i in range(na)]
    return {'c': cols, 'a': als, 'f': g.get('m_Mode', 0)}
def col(c):
    return [r4(c['r']), r4(c['g']), r4(c['b']), r4(c['a'])]
def mmg(g):
    m = g['minMaxState']
    o = {'m': m}
    if m in (0, 2): o['c'] = col(g['maxColor'])
    if m == 2: o['c2'] = col(g['minColor'])
    if m in (1, 3, 4): o['g'] = grad(g['maxGradient'])
    if m == 3: o['g2'] = grad(g['minGradient'])
    return o

# ---------- transforms ----------
def qmul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return (aw*bx + ax*bw + ay*bz - az*by, aw*by - ax*bz + ay*bw + az*bx, aw*bz + ax*by - ay*bx + az*bw, aw*bw - ax*bx - ay*by - az*bz)
def qrot(q, v):
    x, y, z, w = q; vx, vy, vz = v
    ix = w*vx + y*vz - z*vy; iy = w*vy + z*vx - x*vz; iz = w*vz + x*vy - y*vx; iw = -x*vx - y*vy - z*vz
    return (ix*w + iw*-x + iy*-z - iz*-y, iy*w + iw*-y + iz*-x - ix*-z, iz*w + iw*-z + ix*-y - iy*-x)

texcache = {}
def tex_of(mat):
    tenv = mat.m_SavedProperties.m_TexEnvs
    items = tenv.items() if hasattr(tenv, 'items') else tenv
    for k, v in items:
        kk = k if isinstance(k, str) else getattr(k, 'name', str(k))
        if kk in ('_BaseMap', '_MainTex') and v.m_Texture.path_id:
            pid = v.m_Texture.path_id
            if pid not in texcache:
                t = v.m_Texture.read()
                name = ''.join(ch if ch.isalnum() else '_' for ch in t.m_Name)
                p = f'{OUT}/tex/{name}.png'
                if not os.path.exists(p):
                    try:
                        img = t.image
                        if max(img.size) > 256:
                            k2 = 256 / max(img.size); img = img.resize((max(1, int(img.size[0]*k2)), max(1, int(img.size[1]*k2))))
                        img.save(p)
                    except Exception as e: print('tex fail', name, e); name = None
                texcache[pid] = name
            return texcache[pid]
    return None
def props(mat):
    out = {}
    for group in ('m_Floats', 'm_Colors'):
        g = getattr(mat.m_SavedProperties, group)
        items = g.items() if hasattr(g, 'items') else g
        for k, v in items:
            kk = k if isinstance(k, str) else getattr(k, 'name', str(k))
            out[kk] = v
    return out
matcache = {}
def material(pp):
    if not pp.path_id: return None
    if pp.path_id in matcache: return matcache[pp.path_id]
    m = pp.read()
    p = props(m)
    c = p.get('_BaseColor') or p.get('_Color') or p.get('_TintColor')
    src, dst = p.get('_SrcBlend', 5), p.get('_DstBlend', 10)
    blend = 'add' if dst == 1 else 'alpha'
    try: sh = m.m_Shader.read().m_Name
    except Exception: sh = ''
    if 'Additive' in sh or 'Add' in m.m_Name: blend = 'add'
    res = {'name': m.m_Name, 'tex': tex_of(m), 'blend': blend, 'shader': sh,
           'color': [r4(c.r), r4(c.g), r4(c.b), r4(c.a)] if c is not None else [1, 1, 1, 1]}
    matcache[pp.path_id] = res
    return res

spcache = {}
def sprite_of(pp):
    pid = pp['m_PathID'] if isinstance(pp, dict) else pp.path_id
    if not pid or pid not in O: return None
    if pid not in spcache:
        sp = O[pid].read()
        name = ''.join(ch if ch.isalnum() else '_' for ch in sp.m_Name)
        p = f'{OUT}/tex/sp_{name}.png'
        if not os.path.exists(p):
            try:
                img = sp.image
                if max(img.size) > 256:
                    k2 = 256 / max(img.size); img = img.resize((max(1, int(img.size[0]*k2)), max(1, int(img.size[1]*k2))))
                img.save(p)
            except Exception as e: print('sprite fail', name, e)
        spcache[pid] = 'sp_' + name
    return spcache[pid]
meshes = {}
def mesh_of(pp):
    if not pp.path_id: return None
    m = pp.read()
    name = m.m_Name
    if name not in meshes:
        try:
            v = m.export().splitlines() if False else None
            pos = [[r4(a) for a in p] for p in zip(*[iter(m.m_Vertices)] * 3)] if m.m_Vertices else []
            if not pos:
                from UnityPy.helpers.MeshHelper import MeshHandler
                h = MeshHandler(m); h.process()
                pos = [[r4(a) for a in p] for p in h.m_Vertices]
                nrm = [[r4(a) for a in p] for p in (h.m_Normals or [])]
                idx = []
                for sm in h.get_triangles(): idx += [i for tri in sm for i in tri]
            meshes[name] = {'v': pos, 'n': nrm, 'i': idx}
        except Exception as e:
            print('mesh fail', name, e); meshes[name] = None
    return name

# ---------- particle system ----------
def ps_json(ps, rend, path, pos, rot, scl):
    t = ps.read_typetree()
    I, S, E = t['InitialModule'], t['ShapeModule'], t['EmissionModule']
    o = {'name': path, 'pos': [r4(x) for x in pos], 'rot': [r4(x) for x in rot], 'scl': [r4(x) for x in scl],
         'dur': r4(t['lengthInSec']), 'loop': t['looping'], 'delay': mm(t['startDelay']), 'sim': r4(t['simulationSpeed']),
         'space': t['moveWithTransform'], 'scaling': t['scalingMode'],
         'life': mm(I['startLifetime']), 'speed': mm(I['startSpeed']), 'size': mm(I['startSize']),
         'size3D': I['size3D'], 'sizeY': mm(I['startSizeY']) if I['size3D'] else None,
         'rot0': mm(I['startRotation']), 'rot3D': I['rotation3D'], 'rotX': mm(I['startRotationX']) if I['rotation3D'] else None, 'rotY': mm(I['startRotationY']) if I['rotation3D'] else None,
         'flipRot': r4(I.get('randomizeRotationDirection', 0)),
         'color': mmg(I['startColor']), 'grav': mm(I['gravityModifier']), 'max': I['maxNumParticles']}
    if S['enabled']:
        o['shape'] = {'type': S['type'], 'angle': r4(S['angle']), 'radius': r4(S['radius']['value']), 'thick': r4(S['radiusThickness']),
                      'arc': r4(S['arc']['value']), 'arcMode': S['arc']['mode'], 'len': r4(S['length']),
                      'pos': [r4(S['m_Position'][k]) for k in 'xyz'], 'rot': [r4(S['m_Rotation'][k]) for k in 'xyz'], 'scl': [r4(S['m_Scale'][k]) for k in 'xyz'],
                      'box': [r4(S['boxThickness'][k]) for k in 'xyz'], 'rdir': r4(S['randomDirectionAmount']), 'sph': r4(S['sphericalDirectionAmount']),
                      'rpos': r4(S['randomPositionAmount']), 'align': S['alignToDirection'], 'donut': r4(S['donutRadius'])}
    if E['enabled']:
        o['rate'] = mm(E['rateOverTime']); o['rateDist'] = mm(E['rateOverDistance'])
        o['bursts'] = [{'t': r4(b['time']), 'n': mm(b['countCurve']), 'cyc': b['cycleCount'], 'int': r4(b['repeatInterval']), 'p': r4(b.get('probability', 1))} for b in E['m_Bursts'][:E['m_BurstCount']]]
    M = t
    if M['SizeModule']['enabled']:
        o['sizeOL'] = mm(M['SizeModule']['curve'])
        if M['SizeModule']['separateAxes']: o['sizeOLy'] = mm(M['SizeModule']['y'])
    if M['RotationModule']['enabled']: o['rotOL'] = mm(M['RotationModule']['curve'])
    if M['ColorModule']['enabled']: o['colorOL'] = mmg(M['ColorModule']['gradient'])
    V = M['VelocityModule']
    if V['enabled']:
        o['velOL'] = {'x': mm(V['x']), 'y': mm(V['y']), 'z': mm(V['z']), 'radial': mm(V['radial']), 'orbZ': mm(V['orbitalZ']), 'mod': mm(V['speedModifier']), 'world': V['inWorldSpace']}
    C = M['ClampVelocityModule']
    if C['enabled']:
        o['limit'] = {'mag': mm(C['magnitude']), 'sep': C['separateAxis'], 'damp': r4(C['dampen']), 'drag': mm(C['drag']) if 'drag' in C else None,
                      'dragSize': C.get('multiplyDragByParticleSize', False), 'dragVel': C.get('multiplyDragByParticleVelocity', False)}
    F = M['ForceModule']
    if F['enabled']: o['force'] = {'x': mm(F['x']), 'y': mm(F['y']), 'z': mm(F['z']), 'world': F['inWorldSpace']}
    N = M['NoiseModule']
    if N['enabled']: o['noise'] = {'str': mm(N['strength']), 'freq': r4(N['frequency']), 'scroll': mm(N['scrollSpeed']), 'pos': mm(N['positionAmount']), 'rot': mm(N['rotationAmount']), 'size': mm(N['sizeAmount'])}
    U = M['UVModule']
    if U['enabled'] and U['mode'] == 1:
        o['uv'] = {'sprites': [sprite_of(sp['sprite']) for sp in U['sprites']], 'anim': U['animationType'],
                   'fot': mm(U['frameOverTime']), 'start': mm(U['startFrame']), 'cyc': r4(U['cycles']), 'timeMode': U.get('timeMode', 0), 'fps': r4(U.get('fps', 0))}
    if U['enabled'] and U['mode'] == 0:
        o['uv'] = {'tx': U['tilesX'], 'ty': U['tilesY'], 'anim': U['animationType'], 'row': U.get('rowIndex', 0), 'rowMode': U.get('rowMode', 0),
                   'fot': mm(U['frameOverTime']), 'start': mm(U['startFrame']), 'cyc': r4(U['cycles']), 'timeMode': U.get('timeMode', 0), 'fps': r4(U.get('fps', 0))}
    Co = M['CollisionModule']
    if Co['enabled']:
        o['coll'] = {'type': Co['type'], 'bounce': mm(Co['m_Bounce']), 'damp': mm(Co['m_Dampen']), 'loss': mm(Co['m_EnergyLossOnCollision']), 'minKill': r4(Co['minKillSpeed'])}
    T = M['TrailModule']
    if T['enabled']: o['trail'] = {'life': mm(T['lifetime']), 'ratio': r4(T['ratio']), 'width': mm(T['widthOverTrail']), 'inherit': T['inheritParticleColor'], 'col': mmg(T['colorOverLifetime'])}
    Sub = M['SubModule']
    if Sub['enabled']:
        o['sub'] = [{'pid': s['emitter']['m_PathID'], 'type': s['type'], 'props': s['properties'], 'p': r4(s.get('emitProbability', 1))} for s in Sub['subEmitters'] if s['emitter']['m_PathID']]
    if M['InheritVelocityModule']['enabled']: o['inherit'] = {'mode': M['InheritVelocityModule']['m_Mode'], 'k': mm(M['InheritVelocityModule']['m_Curve'])}
    if rend is not None:
        r = rend.read_typetree()
        o['render'] = {'mode': r['m_RenderMode'], 'len': r4(r.get('m_LengthScale', 2)), 'vel': r4(r.get('m_VelocityScale', 0)), 'camVel': r4(r.get('m_CameraVelocityScale', 0)),
                       'minPS': r4(r.get('m_MinParticleSize', 0)), 'maxPS': r4(r.get('m_MaxParticleSize', 0.5)), 'align': r.get('m_RenderAlignment', 0),
                       'pivot': [r4(r['m_Pivot'][k]) for k in 'xyz'] if 'm_Pivot' in r else [0, 0, 0], 'fudge': r4(r.get('m_SortingFudge', 0)),
                       'order': r.get('m_SortingOrder', 0), 'enabled': r.get('m_Enabled', 1)}
        rr = rend.read()
        mats = [material(m) for m in rr.m_Materials if m.path_id]
        o['render']['mat'] = mats[0] if mats else None
        if r['m_RenderMode'] == 4:
            o['render']['mesh'] = mesh_of(rr.m_Mesh)
    return o

def comps(go):
    out = {}
    for c in go.m_Component:
        p = c.component if hasattr(c, 'component') else c[1]
        try: out.setdefault(p.type.name if hasattr(p, 'type') else p.deref().type.name, p)
        except Exception: pass
    return out

ps_by_pid = {}
def walk(go, pos, rot, scl, path, out):
    cs = {}
    for c in go.m_Component:
        p = c.component if hasattr(c, 'component') else c[1]
        ob = p.deref(); cs[ob.type.name] = ob
    tr = cs.get('Transform').read()
    lp, lr, ls = tr.m_LocalPosition, tr.m_LocalRotation, tr.m_LocalScale
    if path:
        sp = (lp.x * scl[0], lp.y * scl[1], lp.z * scl[2])
        rp = qrot(rot, sp)
        pos = (pos[0] + rp[0], pos[1] + rp[1], pos[2] + rp[2])
        rot = qmul(rot, (lr.x, lr.y, lr.z, lr.w))
        scl = (scl[0] * ls.x, scl[1] * ls.y, scl[2] * ls.z)
    else:
        scl = (ls.x, ls.y, ls.z)
    me = path + ('/' if path else '') + go.m_Name
    active = getattr(go, 'm_IsActive', True)
    if 'ParticleSystem' in cs and active:
        try:
            j = ps_json(cs['ParticleSystem'], cs.get('ParticleSystemRenderer'), me, pos, rot, scl)
            j['pid'] = cs['ParticleSystem'].path_id
            out.append(j)
        except Exception as e: print('ps fail', me, e)
    if not active: return
    for ch in tr.m_Children:
        walk(ch.read().m_GameObject.read(), pos, rot, scl, me, out)

def export_root(ps_pid):
    go = O[ps_pid].read().m_GameObject.read()
    out = []
    walk(go, (0, 0, 0), (0, 0, 0, 1), (1, 1, 1), '', out)
    # resolve sub-emitter ids -> indices; mark sub-only systems
    idx = {p['pid']: i for i, p in enumerate(out)}
    for p in out:
        for s in p.get('sub', []): s['i'] = idx.get(s['pid'], -1); p['_hasSub'] = True
    subs = {s['i'] for p in out for s in p.get('sub', [])}
    for i, p in enumerate(out):
        if i in subs: p['isSub'] = True
        p.pop('pid', None)
        for s in p.get('sub', []): s.pop('pid', None)
    return go.m_Name, out

# ---------- registry mapping ----------
ents = json.load(open(REG))
raw = open(REGRAW, 'rb').read()
offs = [e['off'] for e in ents] + [len(raw)]
def ps_at(seg, i):
    if i + 12 > len(seg): return None
    fid, pid = struct.unpack_from('<iq', seg, i)
    if fid == 0 and pid in O and O[pid].type.name == 'ParticleSystem': return pid
    return None
itemfx = {}
roots = {}
for k, e in enumerate(ents):
    seg = raw[offs[k]:offs[k + 1]]
    r = None
    for i in range(0, len(seg) - 12, 4):
        fid, pid = struct.unpack_from('<iq', seg, i)
        if fid == 0 and pid == e['prefab']: r = i; break
    if r is None: continue
    m = {}
    for key, off in (('slice', 12), ('grind', 24), ('brk', 36), ('wall', 56), ('gsplash', 84)):
        pid = ps_at(seg, r + off)
        if pid:
            if pid not in roots: roots[pid] = None
            m[key] = pid
    for key, off in (('wallC', 68), ('gsplashC', 96)):
        if r + off + 16 <= len(seg):
            c = struct.unpack_from('<4f', seg, r + off)
            if all(0 <= x <= 1.0001 for x in c): m[key] = [r4(x) for x in c]
    itemfx[f"{e['key']}|{e['group']}|{e['color']}"] = m
# extras by name
want = {'P_VFX_BombExplosion', 'P_VFX_BombExplosion_Grinder', 'P_VFX_Ice_Shatter', 'P_VFX_Ice_Slice', 'P_VFX_Glass_Slice', 'P_VFX_Grinder_Glass'}
for pid, o in O.items():
    if o.type.name == 'ParticleSystem':
        try:
            go = o.read().m_GameObject.read()
            if go.m_Name in want:
                tr = go.m_Component[0].component.read()
                if not (tr.m_Father and tr.m_Father.path_id): roots.setdefault(pid, None); want.discard(go.m_Name)
        except Exception: pass
lib = {}
pid2name = {}
for pid in list(roots):
    name, systems = export_root(pid)
    pid2name[pid] = name
    lib[name] = systems
    print(name, len(systems))
for k, m in itemfx.items():
    for key in ('slice', 'grind', 'brk', 'wall', 'gsplash'):
        if key in m: m[key] = pid2name[m[key]]
json.dump({'lib': lib, 'items': itemfx}, open(OUT + '/vfx.json', 'w'), separators=(',', ':'))
json.dump({k: v for k, v in meshes.items() if v}, open(OUT + '/vfxmeshes.json', 'w'), separators=(',', ':'))
print('roots', len(lib), 'meshes', len(meshes), 'tex', len(texcache))
