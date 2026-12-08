import UnityPy,sys,collections
for p in sys.argv[1:]:
    env=UnityPy.load(p)
    c=collections.Counter(); names=collections.defaultdict(list)
    for o in env.objects:
        t=o.type.name; c[t]+=1
        if t in('Texture2D','AudioClip','TextAsset','Sprite','Mesh','AnimationClip','Font','Material','GameObject','MonoScript'):
            try: names[t].append(o.peek_name())
            except Exception as e: pass
    print(p); print(c.most_common())
    for t,v in names.items(): print(t,len(v),v[:400] if t!='GameObject' else v[:150])
