# fx handoff

Owner of `www/src/game/render3d/fx.js` + `render3d/fx/*`. Status: **complete for everything in the contract; see "Unfinished / uncertain"**.

## New runtime files (add to `www/sw.js` cache list)

| file | what |
|---|---|
| `www/src/game/render3d/fx.js` | `FxLayer`: carriers (projectiles, shells, beams, rings, traps, orbit blades, sustained beams, zones), event dispatch, overlay, pooled lights. `layer.stats()` → `{ calls, tris, numbers, lights }` for profiling. |
| `www/src/game/render3d/fx/core.js` | element palette, cached colour parsing, allocation-free PRNG, shared GLSL noise, blend presets |
| `www/src/game/render3d/fx/particles.js` | stateless GPU particles (alpha + additive batch, 4,000 cap, 2,000 in low), `SpriteBatch` |
| `www/src/game/render3d/fx/batches.js` | `LineBatch` (beams, lightning, trails), `DecalBatch` (ground patterns + timed shots) |
| `www/src/game/render3d/fx/meshes.js` | instanced solid shapes: pebble, glaive, sphere, shard, wave crest, spike web, mushroom |
| `www/src/game/render3d/fx/text.js` | damage numbers (glyph atlas, 80 max) and reward text (8 pooled rows) |
| `www/src/game/render3d/fx/effects.js` | recipes for every `game.fx` event |

No assets, no dependencies. Imports `www/vendor/three/utils/BufferGeometryUtils.js`.

## Budget (measured, `layer.stats()`)

Every batch is exactly one draw call and is hidden when empty: 2 particle + 1 sprite + 1 line + 1 decal + 7 mesh + 2 text + 1 overlay = **15 draw calls at most**; 7–9 seen in play (wave 40, 208 slimes, 19 towers). Triangles ≈ 8–12k (the two particle batches always submit their full 8,000). `FxLayer.update` ≈ 0.03 ms of JS per frame in that scene (headless Chrome). 4 point lights live in the scene permanently at intensity 0 (0 in `ctx.low`), so the light count — and every lit shader — never changes at runtime.

## What I read

### Carriers
* `game.projectiles[]`: `x, y, vx, vy, a, r, shape, color, s.range, t, target (.fly/.alt), life`. Shapes: `undefined` pebble · `disc` · `bomb` (bubble) · `fireball` · `orb` · `goo` · `wave` · `slug` · `shard`; anything else draws as a pebble. First sight within 34 px of `p.t` → starts at `ctx.muzzleOf(p.t)` and eases down to slime height.
* `game.shells[]`: `sx, sy, x, y, time, delay, s.dtype, s.splash, t, star`; **`meteor: true` shells are skipped** (their `meteor` event draws them).
* `game.beams[]`: `pts, color, life, w, zig, kind ('rail'|'arc'|'laser'|'flame'|'void'), sky`. `sky: true` → falls from the sky onto the last point (rail kind = orbital pillar). A beam starting exactly at a tower's `(x, y)` is lifted to its muzzle. Legacy 2D shapes are recognised: `[x, y-60, x, y]` = sniper tracer (from the Hawk that just fired), `[x, <0, x, y]` or `w ≥ 8` = sky strike.
* `game.rings[]`: `x, y, r, life, color`.
* `game.traps[]`: `x, y, uses, life, born, t.def.id ('mushroom' → toadstool, else spike web), s.splash (armed glow), s.dtype`.
* towers: `eff.kind === 'orbit' || (eff.orbit && eff.blades)` → blades/orbs from `orbA, eff.blades, eff.orbitR, eff.dtype, stun`; `eff.kind === 'aura'` → breathing ring (`eff.range`, `def.color`); `eff.kind === 'aoe' && eff.cone` → flame breath on each `recoil` kick; `t.beamTo = [{x, y}]` + `t.heat` → sustained lance.
* `game.zones[]`: `type, x, y, r, life, max, dead, t`; `blackhole` also `pullR` (r = crush core); `staticfield` also `on`. Unknown type → translucent disc (`color` optional). A zone leaving the array (or `dead`) plays its end effect: blackhole implosion, firepool smoke + scorch, staticfield sparks.
* `game.flash`, `profile.settings.dmgNumbers`, `profile.trail` (`sparkle | hearts | fire`).

### Events (`game.fx`) — every field optional except `type, x, y`
| type | fields used |
|---|---|
| `hit` | `dmg, crit, dtype, big, dot` (no spark; numbers < 1 hidden), `exec` (void snuff-out), `r`, `alt` |
| `explosion` | `r, dtype, power` (default r/50). Distinct looks for fire/blast, ice, magic, energy, poison, nature/sharp |
| `shockwave` | `r, color` |
| `death` | `r, color` (any CSS colour incl. `hsl()`), `big, boss, fly, alt`. Boss = 3-stage finisher over ~0.7 s |
| `muzzle` | `id` (tower id → muzzle position), `a, dtype, power` |
| `meteor` | `r, delay, dtype, color, style` (`'orbital'` = targeting beam only, no rock) |
| `levelup` | `level, color` |
| `spawn`, `teleport` | `color, r` (+ `x2, y2`) |
| `shieldhit`, `shieldbreak` | `r` |
| `reward` | `text, color, icon` |
| `leak` | `n` |

Unknown types are ignored. Per-frame caps: ~26 hit sparks, 18 full death bursts (the rest get a cheap pop), 28 muzzle flashes, ~110 new damage numbers per second (crits may overdraw; max 80 alive).

## Requests to other owners
* **env**: keep the playable ground within about ±1 unit of y = 0 — decals sit at y = 1.2 with depth test on. `post.js` bloom: FX output is HDR (values up to ~3); I tuned against the current bloom, a stronger threshold/strength will wash effects to white.
* **integrator**: `ctx.muzzleOf` cycles through muzzles on every call; a read-only variant (`ctx.muzzlePos(t, i)`) would let sustained beams leave from the exact barrel instead of "muzzle radius/height in the aim direction".
* **sim-combat**: `hit` events for sub-1 DoT ticks are dropped by the number display; if you want burn totals shown, aggregate them per second. `shieldhit/leak` carry `alt` — not used yet for shieldhit height (uses `r`).
* **enemies**: burning / poisoned / shiny slime particles from the 2D renderer are not reproduced here (they belong to the slime).

## Unfinished / uncertain
* Verified by screenshot: all explosion dtypes, hit/crit numbers, death (small/big/boss), reticles + meteor (magic, orbital), shells + landing marker, lightning/laser/rail/void/flame/sky beams, sustained beam, blackhole, firepool, staticfield, webs, orbit blades, reward text. **Not individually inspected up close**: levelup, teleport, shieldhit/shieldbreak, leak vignette, mushroom trap, wave crest, breath cone, cosmetic trails, `ctx.low` mode — they run without errors but have not had an art pass.
* Brightness was re-tuned after the bloom pass appeared; saturated colours (fire, magic) still lean pale at the core. Another tuning pass against the final post chain is advisable.
* Projectile bodies are 5–8 px on screen by design of the sim; halos/trails carry readability.
* Black-hole "lensing" is faked (dark disc, photon ring, accretion decal); there is no real screen-space refraction, nor for the shockwave rim.
