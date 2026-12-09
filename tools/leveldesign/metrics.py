"""Per-level metrics of the original set -> data/levels_meta.json (used by analysis, generator and compare page)."""
import json, math, os, sys, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lv import load_all, order, ROOT

GROUP = {0: 'default', 1: 'heavy', 2: 'light', 3: 'glass', 4: 'metal', 5: 'g5', 6: 'bomb'}

def slot_file(n, o):
    return n if n <= 100 else o['StageLevels'][(n - 101) % len(o['StageLevels'])]

def slot_tag(n, o, j):
    t = o['StageLevelTags']
    if n in t['SuperHardLevels']: return 2
    if n in t['HardLevels']: return 1
    return j.get('tag', 0) or 0

def size_of(s):
    sc = s['scale']; return (abs(sc['x']) * abs(sc['y'])) ** 0.5

def mechanics(j):
    m = collections.Counter()
    for s in j['spawns']:
        g = s.get('itemGroup', 0)
        if g in (1, 2, 3, 4): m[GROUP[g]] += 1
        if s.get('nails'): m['nail'] += len(s['nails'])
        if s.get('ice'): m['ice'] += 1
        if s.get('bomb') or g == 6: m['bomb'] += 1
        if s.get('snap'): m['snap'] += 1
    for o in j['obstacles']:
        if o['id'] == 2: m['seesaw'] += 1
        if o['id'] == 3: m['rotator'] += 1
        if o['id'] == 24: m['spawner'] += 1
        if o['id'] == 1: m['cube'] += 1
        if o.get('spin'): m['spin'] += 1
        if o.get('bladeProof'): m['bladeproof'] += 1
        if o.get('bouncy'): m['bouncer'] += 1
        if o.get('donut') or o.get('ring'): m['curved'] += 1
    if j.get('routes'): m['moving'] += len(j['routes'])
    return dict(m)

def level_metrics(j):
    sp = j['spawns']
    keys = collections.Counter(s['key'] for s in sp)
    xs = [s['position']['x'] for s in sp]; ys = [s['position']['y'] for s in sp]
    queued = sum(len((o.get('spawner') or {}).get('queue', [])) for o in j['obstacles'])
    big = sum(1 for s in sp if size_of(s) >= 1.6)
    return {
        'moves': j['moveCount'], 'items': len(sp), 'queued': queued, 'kinds': len(keys),
        'keys': dict(keys.most_common()), 'big': big,
        'obstacles': len(j['obstacles']), 'routes': len(j.get('routes') or []),
        'mech': mechanics(j), 'tut': j.get('tutorialKey') or '',
        'top': round(max(ys), 2) if ys else 0, 'bottom': round(min(ys), 2) if ys else 0,
        'spread': round(max(xs) - min(xs), 2) if xs else 0,
        'itemsPerMove': round((len(sp) + queued) / max(1, j['moveCount']), 2),
    }

if __name__ == '__main__':
    L = load_all(); o = order()
    files = {f: level_metrics(j) for f, j in L.items()}
    slots = []
    for n in range(1, 351):
        f = slot_file(n, o); slots.append({'n': n, 'file': f, 'tag': slot_tag(n, o, L[f])})
    out = {'files': files, 'slots': slots}
    json.dump(out, open(os.path.join(ROOT, 'data', 'levels_meta.json'), 'w'), indent=0)
    used = collections.Counter(s['file'] for s in slots)
    print('slots', len(slots), 'distinct files', len(used), 'unused files', sorted(set(files) - set(used))[:20], 'dup', [k for k, v in used.items() if v > 1][:10])
