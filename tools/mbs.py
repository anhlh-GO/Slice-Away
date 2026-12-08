import UnityPy,sys,collections,pickle,os
env=UnityPy.load(sys.argv[1])
scripts={}
out=[]
for o in env.objects:
    if o.type.name=='MonoBehaviour':
        try:
            mb=o.read(check_read=False)
            sc=mb.m_Script.read() if mb.m_Script else None
            sn=sc.m_ClassName if sc else '?'
        except Exception as e: sn='ERR'
        raw=o.get_raw_data()
        out.append((o.path_id,sn,getattr(mb,'m_Name',''),len(raw)))
c=collections.Counter(x[1] for x in out)
for k,v in c.most_common(): print(v,k)
pickle.dump(out,open(sys.argv[2],'wb'))
