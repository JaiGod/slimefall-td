# models-c — handoff

Files I own / added: `tools/blender/towers_c.py`; GLBs `www/assets/models/towers/{golem,gravity,hive,beacon,bard,sundial,workshop,roost,orrery,mushroom,lumen}.glb`
and `www/assets/models/heroes/{nova,pyra,gearhart}.glb` (all listed in `manifest.json` by `node tools/gen-manifest.mjs`; add them to the `www/sw.js` offline list).

## Requests

1. **`tools/blender/sfkit.py` — `_merge_static` (integrator).** It joins untagged siblings into `kids[0]` and keeps that child's
   transform. Blender does not guarantee the order of `node.children`, so when the first child happens to be a leaning part the merged
   mesh gets a tilted local frame and the runtime's `visibleTop()` (AABB of the geometry box) over-reports the height — my golem L4 read
   3.81 m against a true 3.02 m, which floats the level badge. I work round it in `towers_c.py::finish()` by baking the transform of
   every untagged, childless mesh into its vertices before export. Suggest doing the same inside `_merge_static` (or `Model.export`)
   so every agent's models get correct badge heights.
2. **`PALETTE` (integrator).** The `glow_*` entries (emission 4–6) tone-map to near-white in the preview, so "red" fire
   (`glow_red`) renders pale pink and `glow_plasma`/`crystal_ice` render white. A lower-emission saturated set (e.g. `ember_red`
   `#ff3b4e` at emission ≈1.2, `flame_orange` `#ff6a1f` at ≈1.5) would let fires and lens rings keep their hue. Not blocking; I used
   `glow_fire` + `glow_ember` for flames and `crystal_arcane` for the Gravity Well's lens ring.
3. **File size (integrator, at compression time).** `roost.glb` is ~447 KB uncompressed (limit 400 KB before compression); `gravity.glb`
   is ~398 KB. Both are inside the triangle and mesh-node budgets; the size is float vertex colours on many small parts.
4. **sim-combat / fx — golem ground-pound.** `golem` fists are tagged `recoil` on a parent whose X axis points down, so `t.recoil = 1`
   on each pound makes both fists slam ~0.5 m and rise again. Nothing to change if `recoil` is already set when an `aoe` tower fires;
   if it is only set for `proj` kinds, please set it for `aoe` too (bard horns and Pyra also use it).
5. **Muzzles.** `roost`, `orrery`, `lumen`, `hero:nova`, `hero:pyra` carry level-gated `muzzle` empties (dragon's mouth, arrow tip,
   monk's chest, staff head, sprite's hands). The others have none and fall back to `top × 0.8`.
