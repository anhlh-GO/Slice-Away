# add splash (juice) colors from ItemRegistrySO raw entries into data/items.json
import json, struct, sys
raw = open(sys.argv[1], 'rb').read(); ents = json.load(open(sys.argv[2])); P = sys.argv[3]
d = json.load(open(P))
offs = [e['off'] for e in ents] + [len(raw)]
for i, e in enumerate(ents):
    seg = raw[offs[i]:offs[i + 1]]; cols = []
    j = 0
    while j + 16 <= len(seg):
        r, g, b, a = struct.unpack_from('<4f', seg, j)
        if a == 1.0 and all(0 <= c <= 1 for c in (r, g, b)) and (r + g + b) > 0.05 and not (r == 1 and g == 0 and b == 0 and a == 1):
            cols.append([round(r, 3), round(g, 3), round(b, 3)]); j += 16
        else: j += 4
    k = f"{e['key']}|{e['group']}|{e['color']}"
    if k in d['items'] and cols: d['items'][k]['juice'] = cols[0]
json.dump(d, open(P, 'w'), separators=(',', ':'))
print(sum(1 for v in d['items'].values() if 'juice' in v), len(d['items']))
