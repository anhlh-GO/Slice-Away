# copy selected exported sprites (png) -> assets/ui/*.webp
import sys, os, re, json
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]; os.makedirs(dst, exist_ok=True)
pats = [r'^0[1-9]_|^1[01]_', r'^Texture_(Button|Popup|Ribbon|Rating|Coin|Heart|Character|Banner|Settings|Pause|Tutorial|LevelWin|GameUI|UI_ProgressBar|Clock|Counter|MetaBg|Loading_Character|UI_White_Rect_Rounded|Shop_Glow)',
        r'^ui_', r'^Particle_', r'^ParticleSpark$', r'^(Seed|Splash_Watery|Splash_Red|wall_splash|Slice_effect|KnifeCut|Wall_Smoke|common_glow_effect|splash|Coin|T_S_EgoKnife|Bottom_shadow|Bg_Shadow|04_star|knife|Snowflake\d?|ColdBubble|Infinite_symbol|GuideArrow|dot)$',
        r'^SagaMap_', r'^progress_', r'^PB_', r'^[1-9]_ice$', r'^(Red|Blue|Green|Yellow|Purple|Light_BLue)_Crack_0[1-9]$', r'^Spiral_', r'^Grinder_Part', r'^Metal_part', r'^fireSmoke_Seq_\d+$', r'^fire_Seq_\d+$']
out = {}
for f in sorted(os.listdir(src)):
    n = f[:-4]
    if not any(re.search(p, n) for p in pats): continue
    im = Image.open(os.path.join(src, f))
    if max(im.size) > 1100: im.thumbnail((1100, 1100))
    im.save(os.path.join(dst, n + '.webp'), 'WEBP', quality=90)
    out[n] = im.size
json.dump(out, open(os.path.join(os.path.dirname(dst.rstrip('/')), '..', 'data', 'ui.json'), 'w'), separators=(',', ':'))
print(len(out))
