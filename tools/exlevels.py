# copy level JSONs (StreamingAssets/Collections/collection_progress_*.zip) -> data/levels/*.json (minified, rounded, no editor meta)
import json, glob, os, sys
src, dst = sys.argv[1], sys.argv[2]
os.makedirs(dst, exist_ok=True)
def rnd(v):
    if isinstance(v, float): return round(v, 4)
    if isinstance(v, list): return [rnd(x) for x in v]
    if isinstance(v, dict): return {k: rnd(x) for k, x in v.items() if k != 'meta'}
    return v
n = 0
for f in glob.glob(os.path.join(src, '*.json')):
    d = json.load(open(f, encoding='utf-8'))
    name = os.path.basename(f)
    if name == 'metadata.json':
        json.dump(d, open(os.path.join(dst, 'order.json'), 'w'), separators=(',', ':')); continue
    json.dump(rnd(d), open(os.path.join(dst, name), 'w'), separators=(',', ':')); n += 1
print(n)
