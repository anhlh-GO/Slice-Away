import struct,re,json,UnityPy,sys
b=open('mb_ItemRegistrySO.bin','rb').read()
ents=[]
i=0x3c
for m in re.finditer(rb'([\x01-\x40])\x00\x00\x00([A-Za-z_][A-Za-z0-9_ ]+)',b):
    n=m.group(1)[0]; s=m.group(2)
    if len(s)<n: continue
    st=m.start(); end=st+4+n; end=(end+3)&~3
    if end+20>len(b): continue
    g,c,fid,pid=struct.unpack_from('<iiiq',b,end)
    if 0<=g<=8 and -1<=c<=12 and fid==0 and 1000<pid<200000:
        ents.append(dict(key=s[:n].decode(),group=g,color=c,prefab=pid,off=st))
print(len(ents))
env=UnityPy.load(sys.argv[1])
names={}
for o in env.objects:
    if o.type.name=='GameObject':
        names[o.path_id]=o.peek_name()
# prefab pptr likely points to GameObject
for e in ents: e['name']=names.get(e['prefab'],'?')
json.dump(ents,open('registry.json','w'),indent=0)
for e in ents[:80]: print(e)
import collections
print(collections.Counter((e['group'],e['color']) for e in ents))
