# Handoff — models-siege

Files I own and touched: `tools/blender/towers_siege.py`, `www/assets/models/towers/{arcane,nexus,inferno,bastion,void}.glb`.
`www/assets/models/manifest.json` was regenerated with `node tools/gen-manifest.mjs`.

## Requests

1. **integrator — `tools/blender/sfkit.py` PALETTE (or `prep()` in `www/src/game/render3d/assets.js`): emissive strengths wash out to white.**
   Under ACES at exposure 1.05 every `glow_*` (strength 3.5–6) renders near-white and every `crystal_*` renders pastel;
   only `crystal_void` keeps its hue. Measured on swatches in `tools/preview.html`: `glow_arcane`, `glow_plasma`,
   `glow_electric`, `glow_fire` are all almost the same off-white, so the contract §4.2 identity colours do not
   read from the models alone. Multiplying `emissiveIntensity` by about 0.35 at load (one line in `prep()`) gave
   properly saturated colours in my test and lets bloom supply the "hot" look. No model rebuild is needed for that.
   I worked around it by carrying hue on non-emissive neighbours (copper, `shell_blue`, `crystal_void`), so the
   towers are acceptable either way.

2. **fx — one muzzle per siege tower, level-gated.** Each model exposes exactly one visible `muzzle*` empty at any
   level (it moves as the barrel/tip changes). Inferno L3–4 has two lenses but a single muzzle centred between
   them, on purpose: `ctx.muzzleOf` cycles through visible muzzles per call, so two muzzles would make a
   single sustained beam flicker between origins. If fx wants the split beam to leave from each lens, say so and
   I will add `muzzle2` (offset ±0.17 m in Y from the current one).

3. **sim-combat / integrator — `render3d/towers.js` `AIMS`.** Arcane, bastion and inferno have a `turret` node and
   must yaw; nexus and void have none. Please confirm the siege `eff.kind` values are covered by the `aims`
   test in `TowerLayer.update` (it currently lists `proj | beam | mortar | siegebeam`).

4. **integrator — heat for Inferno.** The crucible melt, lenses and melt ball are tagged `glow`; they follow
   `t.heat` as well as `t.recoil`, so the ramp is visible if sim-combat sets `t.heat` (contract §4.1).

## Notes
* Bastion L5 overhang is 1.39 m (limit 1.35) at the muzzle hoops, and bastion L5 / arcane L5 are 3.83 / 3.80 m tall.
* Draw primitives (mesh × material) visible at one level peak at 34 (inferno L5); mesh nodes are 20–28 per model.
