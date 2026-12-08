# Export AudioClips (mp3) and all Sprites (png/webp) from the Unity bundles
# usage: python -I exmedia.py <outdir> <bundle1> [bundle2...]
import UnityPy, sys, os, subprocess, tempfile, json
OUT = sys.argv[1]
ad = os.path.join(OUT, 'assets', 'audio'); sd = os.path.join(OUT, 'assets', 'ui')
os.makedirs(ad, exist_ok=True); os.makedirs(sd, exist_ok=True)
tmp = tempfile.mkdtemp()
def safe(n): return ''.join(ch if ch.isalnum() or ch in '_-' else '_' for ch in n.strip())
sprites = {}
ONLY = os.environ.get('ONLY')
for env in [UnityPy.load(*sys.argv[2:])]:
    for o in env.objects:
        t = o.type.name
        if ONLY and t != ONLY: continue
        if t == 'AudioClip':
            c = o.read(); n = safe(c.m_Name)
            dst = os.path.join(ad, n + '.mp3')
            if os.path.exists(dst): continue
            try:
                for nm, data in c.samples.items():
                    src = os.path.join(tmp, 'a.wav'); open(src, 'wb').write(data)
                    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', src, '-ac', '1', '-b:a', '80k', dst], check=True)
                    break
            except Exception as e: print('audio fail', n, e)
        elif t == 'Sprite':
            s = o.read(); n = safe(s.m_Name)
            if n.startswith(('GooTest', 'Apple', 'Google', 'Coda', 'Stripe', 'Webshop')): continue
            key = n; k = 1
            while key in sprites: k += 1; key = f'{n}_{k}'
            try:
                img = s.image
                if img.width * img.height == 0: continue
                img.save(os.path.join(sd, key + '.png'))
                r = s.m_Rect; bd = s.m_Border
                sprites[key] = dict(w=img.width, h=img.height, border=[round(bd.x), round(bd.y), round(bd.z), round(bd.w)] if (bd.x or bd.y or bd.z or bd.w) else None, ppu=s.m_PixelsToUnits)
            except Exception as e: print('sprite fail', n, e)
if sprites: json.dump(sprites, open(os.path.join(OUT, 'data', 'sprites_all.json'), 'w'), indent=0)
print('sprites', len(sprites), 'audio', len(os.listdir(ad)))
