import json,UnityPy,sys,collections
env=UnityPy.load(sys.argv[1])
for name,f in env.files.items():
    print(name, type(f).__name__)
    if hasattr(f,'files'):
        for n2,f2 in f.files.items(): print('  ',n2,type(f2).__name__, len(getattr(f2,'objects',{})))
ents=json.load(open('registry.json'))
for name,f in env.files.items():
  for n2,f2 in getattr(f,'files',{}).items():
    objs=getattr(f2,'objects',None)
    if not objs: continue
    hit=sum(1 for e in ents if e['prefab'] in objs)
    print(n2,'hits',hit, collections.Counter(objs[e['prefab']].type.name for e in ents if e['prefab'] in objs))
    if hit>400:
        for e in ents:
            o=objs[e['prefab']]
            e['name']=o.peek_name() if o.type.name=='GameObject' else o.type.name
        json.dump(ents,open('registry.json','w'),indent=0)
        for e in ents: print(e['key'],e['group'],e['color'],e['name'])
