import UnityPy,sys,struct,json
env=UnityPy.load(sys.argv[1])
SA=[f2 for f in env.files.values() for n,f2 in getattr(f,'files',{}).items() if n=='sharedassets0.assets'][0]
O=SA.objects
def nm(pid):
    o=O.get(pid)
    if not o: return None
    try: return o.type.name+':'+(o.peek_name() or '')
    except: return o.type.name
def refs(raw):
    out=[]
    for i in range(0,len(raw)-12,4):
        fid,pid=struct.unpack_from('<iq',raw,i)
        if fid==0 and pid in O and pid>100: out.append((i,pid,nm(pid)))
    return out
def go_comp(go,cls):
    for c in go.m_Component:
        ob=c.component.deref()
        if ob.type.name=='MonoBehaviour':
            mb=ob.read(check_read=False)
            if mb.m_Script.read().m_ClassName==cls: return ob
ents=json.load(open('registry.json'))
for e in ents:
    if e['key'] in sys.argv[2].split(','):
        go=O[e['prefab']].read(check_read=False).m_GameObject.read()
        for cls in sys.argv[3].split(','):
            ob=go_comp(go,cls)
            if ob is None: continue
            raw=ob.get_raw_data()
            print('##',e['key'],e['group'],e['color'],cls,len(raw))
            for r in refs(raw): print('  ',r)
            import re
            print('   floats', [round(x,3) for x in struct.unpack_from('<%df'%(len(raw)//4),raw)][:80])
