"""Builds data/levels_compare.json for compare.html: one row per slot, original vs new level side by side."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lv import load_all, ROOT
from metrics import level_metrics

OUT = os.path.join(ROOT, 'tools', 'leveldesign', 'out')
meta = json.load(open(os.path.join(ROOT, 'data', 'levels_meta.json'), encoding='utf-8'))
base = json.load(open(os.path.join(OUT, 'base.json'), encoding='utf-8')) if os.path.exists(os.path.join(OUT, 'base.json')) else {}
rep = {}
for name in ('report_a.json', 'report_b.json'):
    p = os.path.join(OUT, name)
    if os.path.exists(p): rep.update(json.load(open(p, encoding='utf-8')))
NEW = load_all('levels_new')
EARLY = os.path.join(OUT, 'early', 'report.json')
EARLY = json.load(open(EARLY, encoding='utf-8')) if os.path.exists(EARLY) else {}

def bot(r):
    if not r: return None
    return {k: r.get(k) for k in ('won', 'used', 'final', 'leak', 'lost', 'm50', 'm90')}

def layout(j):
    d = j.get('design') or {}
    if d.get('handmade'): return 'Thiết kế tay: ' + d.get('idea', '')
    return ' + '.join(t['style'] for t in d.get('tiers', [])[::-1])

rows = []
for s in meta['slots']:
    f = s['file']; o = meta['files'][str(f)]
    n = NEW.get(f)
    nm = level_metrics(n) if n else None
    picked = None
    if n and (n.get('design') or {}).get('handmade') and str(f) in EARLY:
        picked = dict(EARLY[str(f)])
    elif str(f) in rep and rep[str(f)]:
        v = n['design'].get('variant') if n else None
        picked = next((t for t in rep[str(f)] if t.get('v') == v), rep[str(f)][0])
    rows.append({
        'n': s['n'], 'file': f, 'tag': s['tag'], 'tut': o['tut'], 'moves': o['moves'],
        'mech': sorted(o['mech'].keys()),
        'old': {'items': o['items'] + o['queued'], 'obstacles': o['obstacles'], 'kinds': o['kinds'], 'routes': o['routes']},
        'new': ({'items': nm['items'] + nm['queued'], 'obstacles': nm['obstacles'], 'routes': nm['routes'], 'mech': sorted(nm['mech'].keys()),
                 'layout': layout(n), 'variant': n['design'].get('variant'), 'k': n['design'].get('k')} if n else None),
        'botOld': bot(base.get(str(f))), 'botNew': bot(picked),
    })
json.dump({'rows': rows}, open(os.path.join(ROOT, 'data', 'levels_compare.json'), 'w', encoding='utf-8'), separators=(',', ':'))
print('rows', len(rows), 'with new', sum(1 for r in rows if r['new']))
