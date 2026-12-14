# Handoff — models-a

Built by `tools/blender/towers_a.py` (`python3 tools/blender/towers_a.py [ids…]`, then `node tools/gen-manifest.mjs`).
New runtime files (for `www/sw.js`): `www/assets/models/towers/{pebble,thorn,beetle,crab,sap,frost,ember,tesla,prism,tide}.glb`,
`www/assets/models/fusions/{steam,stormlens,siege}.glb`.

## Requests

1. **`tools/blender/sfkit.py` (integrator) — emissive materials wash out to white.** `glow_fire`, `glow_ember`, `crystal_amber`,
   `crystal_arcane`, `crystal_ice` render cream/white under ACES in `tools/preview.html`, so Ember Shrine's fire is not orange and
   Prism Lens' crystals are not violet. Please either lower their emission strength (≈1.0–1.5 keeps the hue) or add non-blown
   variants (`flame_orange`, `crystal_violet`). No model change needed; the GLBs just need re-exporting.
2. **`tools/blender/sfkit.py` `_merge_static` (integrator) — merged meshes inherit the first child's rotation**, which inflates
   the runtime bounding box (`visibleTop`, badge height). `towers_a.py` works around it in `finish()` by baking static mesh
   transforms before export; the same three lines would help every model script if moved into `Model.export`.
3. **`render3d/towers.js` (integrator) — `glow` only works on single-material mesh nodes** (`u.glow && o.isMesh`); a tagged group
   or a merged multi-material mesh is ignored. Worth documenting in §6, or applying glow to descendants.
4. **`tools/preview.html` (integrator)** requests a missing resource (404, probably a favicon) on every shot; harmless noise.
