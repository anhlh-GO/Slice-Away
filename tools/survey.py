import json,glob,collections,os
K=collections.Counter();OT=collections.Counter();TOP=collections.Counter();SPF=collections.Counter();OBF=collections.Counter();META=collections.Counter();PAR=collections.Counter();misc=collections.Counter()
ex={}
for f in glob.glob('levels/*.json'):
    d=json.load(open(f))
    for k,v in d.items():
        TOP[k]+=1
        if not isinstance(v,(list,dict)): misc[(k,str(v))]+=1
    for s in d.get('spawns',[]):
        K[s['key']]+=1
        for k in s: SPF[k]+=1
        misc[('color',s.get('color'))]+=1; misc[('itemGroup',s.get('itemGroup'))]+=1
    for o in d.get('obstacles',[]):
        OT[(o['type'],o['form'])]+=1
        for k in o: OBF[k]+=1
        ex.setdefault((o['type'],o['form']),(os.path.basename(f),o))
    for m in d.get('meta',[]):
        META[json.dumps({k:(v if not isinstance(v,(dict,list)) else '..') for k,v in m.items()},sort_keys=True)[:200]]+=1
    for p in d.get('parents',[]):
        PAR[json.dumps(sorted(p.keys()))]+=1; ex.setdefault('parent',(f,p))
print(TOP);print(len(K),K.most_common());print(OT);print(SPF);print(OBF)
print(sorted([(k,v) for k,v in misc.items() if k[0] not in('name',)],key=str)[:200])
for m,c in META.most_common(60): print(c,m)
print(PAR)
for k,v in ex.items(): print(k, json.dumps(v)[:600])
