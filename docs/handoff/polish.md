# Handoff — polish (integrated look + frame budget)

Files touched: `www/src/game/render3d/{towers.js, fx.js, enemies.js}`, `render3d/fx/{core.js, particles.js, batches.js, effects.js}`,
`render3d/env/weather.js`, `tools/blender/towers_a.py`, `www/assets/models/towers/{ember,tide}.glb`, `www/assets/models/manifest.json`.
No new runtime files (nothing to add to `www/sw.js`). `npm test` passes.

## What changed

### Draw calls (towers.js)
Every tower model is now **compiled** once and drawn as **one skinned mesh with one shared shader**:
* animated nodes (root, `turret`, every `spin/bob/recoil/pulse` node) become bones; all geometry visible at a level is merged into one
  geometry, each vertex bound rigidly to its bone; materials are baked into vertex attributes (colour, roughness, metalness, emission, glow);
* merged geometry is cached per (model, set of visible parts), shared by all towers of that kind/level, freed when the last one leaves;
* level badges are one instanced batch over a canvas atlas (was one `Sprite` per tower); aura discs moved into the FX decal batch;
  the frenzy ring is created on demand.

Measured with `renderer.info.autoReset = false` around one `draw()` (colour + shadow pass + post), same harness scenes before/after:

| scene | towers | before | after |
|---|---|---|---|
| sprout w24, 5 siege + bot | 12 | 755 calls | **81** |
| caldera w32 | 15 | 957 | **76** |
| frostbite w28 | 14 | 840 | **85** |
| sprout w40 bot + bosses | 18–19 | 840 | **118** (66 in `3d-low`) |
| cavern w26 | 13 | 774 | **78** |

Towers alone: 344–446 mesh×material draws → 13–20 (`TowerLayer.stats()`). Triangles per frame are unchanged (160–365k including the
shadow pass; the 365k case is 188 slimes on screen).

### Effects vs bloom (fx/*)
Three separate causes, all fixed at the source rather than by turning bloom down (post.js is unchanged):
1. `smoothstep(e, e*0.4, d)` with a core of 0 is undefined — the rail beam's "sheath" segment rendered as a solid white bar. Guarded.
2. Without post the canvas blends *encoded* values, and the stock `<colorspace_fragment>` encoded faint additive glows before adding
   them (0.01 → 0.10): every halo became a milky disc. FX shaders now end in a shared `fxOut()` (fx/core.js): additive light is added
   as-is on the canvas path, painted colour is encoded properly, and in both paths the brightest channel is soft-limited with the hue kept.
3. White was authored in: flare/flash/spark cores, energy-line cores, the cream "hot" colours, white muzzle flashes, strong point-light
   flashes. Cores now heat up in their own hue; light flashes are halved; static field, black hole, rail and aura values retuned.

### Readability (towers.js)
* Badges: dark plate, level-coloured rim and numeral, stars above; placed 8 units above the model's true top (from merged vertices).
* Range: one shader disc — bright line, dark keyline, faint rim-weighted fill (reads on snow and on basalt). Selection: dashed turning ring.
* `siegebeam` is in the aiming set; `glow` follows `t.heat` and now also works when the tag is on a group.
* Night maps (theme ground luminance < 0.09: cave, neon, abyss…): towers get a rim light.
* Emissive parts: hue pushed, reflected light reduced, so fire stays orange and crystals stay violet under ACES.

### Other
* enemies.js: ground slimes are hidden before the portal and after the gate (scale in/out over 22 units) — env's request 1.
* weather.js: snow flakes slightly smaller/softer.
* Models rebuilt: **ember** (L5 is now a phoenix — two whole wings, neck, head, crest; 2.98 m → 3.57 m), **tide** (sandstone conch with a gold-banded mouth).

## Requests
* **qa-docs** — `docs/OVERHAUL_CONTRACT.md` §6 / `docs/ASSETS.md`: note that (a) `glow` may sit on a group, (b) towers are merged at load,
  so mesh-node count no longer costs draw calls (triangles and distinct level sets still cost memory), (c) materials must stay
  texture-less sfkit `PALETTE` materials whose emission colour equals the base colour — the merge reads only colour, roughness,
  metalness and emission strength. `docs/ARCHITECTURE.md`: describe `CompiledModel` / `fxOut()` if it lists render internals.
* **qa-docs** — `tools/` notes: in post mode many `__step()` frames in one `--eval` can queue more GPU work than the 30 s screenshot
  timeout; call `gl.readPixels` on a 1×1 area every frame (see how I did it) or step the sim with `g.step()` and draw only the last frames.
* **title** (`render3d/index.js`): nothing needed. `v.badge.visible = false` / `v.badgeKey = ''` still hide and restore the plates.
* **integrator**: `tools/preview.html` never sets the night-map rim light (it has no game), so previews show day lighting only.

## Still weak / not done
* Model level steps flagged by the modellers were **not** rebuilt: beetle L1–L4, tesla L1–L3, rail L1–L3 (same height), mole L1–L3,
  mushroom/orrery/bard L1→L2, bastion L1→L2, void L2→L3. Prism's silhouette, roost and pyra wings: untouched (their washed-out colours
  are fixed by the shader, their shapes are not).
* FX brightness is close but not identical between `3d` and `3d-low`; glows on very dark ground are dimmer in `3d-low`.
* Not screenshot-checked after the retune: levelup, teleport, shield hit/break, meteor, orbital strike, firepool, cone breath, `t.heat` glow ramp.
* Bosses and flying slimes are not clipped at the portal/gate. Each (model, level) on the field keeps its own merged geometry (≈0.3–0.7 MB).
* Abyss/neon towers are readable now but still low-contrast; a per-theme fill light in env/themes.js would do more than the rim.
