import UnityPy,sys,re
env=UnityPy.load(sys.argv[1]); want=set(sys.argv[2].split(','))
for o in env.objects:
    if o.type.name!='MonoBehaviour': continue
    mb=o.read(check_read=False)
    try: sn=mb.m_Script.read().m_ClassName
    except: continue
    if sn not in want: continue
    raw=o.get_raw_data()
    print('==',sn,o.path_id,len(raw), 'typetree' if o.serialized_type and o.serialized_type.node else 'no-tt')
    open(f'mb_{sn}.bin','wb').write(raw)
