import json, glob, os
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
def load_all(folder='levels'):
    L = {}
    for f in glob.glob(os.path.join(ROOT, 'data', folder, '*.json')):
        b = os.path.basename(f)[:-5]
        if b.isdigit(): L[int(b)] = json.load(open(f, encoding='utf-8'))
    return L
def order():
    return json.load(open(os.path.join(ROOT, 'data', 'levels', 'order.json'), encoding='utf-8'))
