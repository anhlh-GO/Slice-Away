# Slice Away! — HTML5 portrait port

Mobile-portrait web version of *Slice Away! – Physics Puzzle* (xapk build 197), rebuilt from the game's own assets.
No SDK / ads / analytics / IAP / mediation code is included.

- **Rendering:** Three.js (`vendor/three.module.min.js`) — real item meshes, materials and cut-cap textures from the Unity bundle.
- **Physics:** planck.js (`vendor/planck.min.js`) — 2D, gravity −15, same board size and camera framing as the original.
- **Levels:** all 350 original level files (`data/levels/*.json`); progression order and Hard/Super Hard tags from `order.json`.
- **Mechanics:** slicing (mesh + collider split), moves, grinder, glass, moving platforms (linear/circle/points routes), seesaws, rotating arms, blade-proof edges, nails, metal, ice layers, bombs, bouncers, spawner pipes, snap groups.
- **Bonus round (every 10 levels):** first wins bank their leftover moves as knives; after level 10/20/30… *Play Bonus* opens a
  fruit-slicing round (free-drawn blade, combos, bombs, Crystal and Lightning fruit). Logic `js/bonus.js`, tuning `js/bonus-config.js`.
  Coins fly into the wallet on every win and on the Bonus summary. Console: `__slice.startBonus(0)`.
- **Level sets (Settings → Cheat):** original, redesigned, and the Falcon IDE set (`data/levels_ide`, levels 1–50, synced from slice-away-ide with `tools/sync_main.py`).
- **Audio / UI / FX:** original clips (`assets/audio`), sprites (`assets/ui`), BangoPro font.

## Run
Any static server, e.g. from `KHO GAME`: `node .claude/serve.mjs slice-away 8870` → http://localhost:8870
`?level=N` jumps straight to a level. Save data: `localStorage['sliceaway.v1']`.

## Rebuilding data (tools/)
`exitems.py` (meshes/materials → `data/items.json`, `data/meshes.bin`, `assets/tex`), `regcolors.py`, `exmedia.py` (audio/sprites),
`exlevels.py` (levels), `pickui.py` (UI sprites). Needs UnityPy, numpy, scipy, Pillow, ffmpeg.
