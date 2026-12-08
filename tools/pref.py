import json,UnityPy,sys
env=UnityPy.load(sys.argv[1])
SA=[f2 for f in env.files.values() for n,f2 in getattr(f,'files',{}).items() if n=='sharedassets0.assets'][0]
O=SA.objects
ents=json.load(open('registry.json'))
def go_of(pid):
    mb=O[pid].read(check_read=False); return mb.m_GameObject.read()
def comps(go):
    out=[]
    for c in go.m_Component:
        p=c.component if hasattr(c,'component') else c[1]
        try:
            ob=p.deref()
            out.append(ob.read(check_read=False) if ob.type.name=='MonoBehaviour' else ob.read())
        except Exception as e: out.append(None)
    return out
def walk(go,d=0,show=True):
    cs=comps(go)
    tr=[c for c in cs if c is not None and type(c).__name__ in('Transform',)][0]
    desc=[]
    for c in cs:
        if c is None: desc.append('None');continue
        t=type(c).__name__
        if t=='MonoBehaviour':
            try: desc.append('MB:'+c.m_Script.read().m_ClassName)
            except: desc.append('MB?')
        elif t=='MeshFilter': desc.append('MF:'+c.m_Mesh.read().m_Name)
        elif t=='MeshCollider':
            try: desc.append('MC:'+c.m_Mesh.read().m_Name+(' cvx' if c.m_Convex else ''))
            except: desc.append('MC:-')
        elif t=='MeshRenderer': desc.append('MR:'+','.join(m.read().m_Name for m in c.m_Materials))
        elif t!='Transform': desc.append(t)
    p=tr.m_LocalPosition; r=tr.m_LocalRotation; s=tr.m_LocalScale
    if show: print('  '*d+go.m_Name, (round(p.x,3),round(p.y,3),round(p.z,3)),(round(r.x,3),round(r.y,3),round(r.z,3),round(r.w,3)),(round(s.x,3),round(s.y,3),round(s.z,3)),desc)
    for ch in tr.m_Children:
        walk(ch.read().m_GameObject.read(),d+1,show)
want=sys.argv[2].split(',')
for e in ents:
    if e['key'] in want or 'ALL' in want:
        go=go_of(e['prefab']); print('###',e['key'],e['group'],e['color'],go.m_Name); 
        if 'names' not in sys.argv: walk(go)
