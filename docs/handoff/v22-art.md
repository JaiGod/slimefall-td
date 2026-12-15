# Handoff — art (2.2)

## What art draws (contract with docs/handoff/v22-gameplay.md)

| Sim state / event | 3D | Classic 2D |
|---|---|---|
| `watcher` tower (Mk I–V) | `towers/watcher.glb` (rift lens glows with `t.heat`) | baked sprite |
| `game.summons` Watcher `{ x, y, alt, r, life, max, a, charge, target, state }` | `summons/watcher.glb` via `render3d/towers/summons.js`: hovers at `alt`, scale `r / 21`, unfolds/folds over 0.6 s, eye looks along a blend of the target direction and the camera direction (`CAM_BIAS` 0.62), so the iris faces the player from the board and the tilted camera while it still swings from victim to victim, pupil contracts with `charge`, corona swells, light drawn in at the top of the charge, thread of light to its spire | painted (`render2d/summons.js`): iris slides towards the target, pupil with the charge, turning halo and hoops, tendrils |
| `game.beams` `kind: 'gaze'` | leaves from the Watcher's pupil (`ctx.gazeFrom`); aquamarine core in a deep-teal sheath (the gaze is aquamarine everywhere; the tower's UI colour stays violet); seared ground + sparks on impact | same colours, painted (not additive) so it stays aquamarine on grass |
| `summon` / `unsummon` (`r` = the rift's reach, art uses `0.4 × r`) | rift slit + light spiralling in + ground rune / implosion | slit + motes / ring + sparks |
| `sanctum` tower (Mk I–V) | `towers/sanctum.glb` | baked sprite |
| sanctum `t.links` | red-gold ley line arching crown to crown, two pulses running along it, a crimson rune under each linked temple | quadratic red-gold line + pulses |
| temple `t.crimson`, `t.bloodT` | crimson corona round the disc (blood-red + ring during Blood Moon) | crimson glow |
| `t.paragon`, `t.vis = 6` | level-6 model parts (`tools/blender/paragon.py`) + apotheosis (gilded edge light, climbing band, ×1.12, rune circle, halo, motes) + winged gold `◆degree` plate | level-6 sprite (baked) + gold shimmer, halo, motes, rune circle, larger gold plate |
| `paragon` (+`empower`) | light gathers, then column + crown of rings + shockwave (1.3 s later, when the `sacrifice` streams arrive) | same idea |
| `paragonsig`, `kind: 'paragon'` beams, `paragonpool` zones | gold glyph + lash / white-gold lance / molten pool in a turning rune ring | same |
| `ui.ascension` | gold ring on every candidate, pulsing red on chosen (no radius ring) | same + dashed thread from each chosen tower to the Paragon-to-be |
| slimes `hollowmaw` (`e.draining`, `e.drainTo`), `bulwark` (`e.capT`) | maw-with-fangs and plate-armour accessories; drain = violet dashed ring + motes running to the victim; capped hit = white ward ripple | painted features; drain tether; ward ripple |

## Requests

1. **gameplay (optional)** — the tower colour `#7f5cff` (violet) is used by the UI; the Watcher's own colour in the
   models and effects is the aquamarine gaze `#3dffd2` with a violet sheath. If you want the shop icon/tint to match,
   `#3dffd2` (or keep violet — both read together).
2. **walk** — nothing required. The art layers honour `ctx.low` (particle rates halved in the new effects, `ps.n()`
   for bursts). Measured on a busy frame (wave 30 + 324 slimes, 15 towers incl. 3 Paragons and a Watcher, software
   GL, 640×360): Tower 0.3 ms, Enemy 0.65 ms, Fx 0.67 ms JS per frame; 78 draw calls; the Watcher adds 1 call. Classic
   2D: ~14 ms (8 ms of it is slime `drawImage` in software Canvas; slimes now compose onto the frame transform instead
   of save/restore each).
3. **integrator** — new runtime files: `www/src/game/render3d/towers/summons.js`, `www/src/game/render2d/summons.js`,
   `www/assets/models/towers/{watcher,sanctum}.glb`, `www/assets/models/summons/watcher.glb`, sprites
   `www/assets/sprites/towers/{watcher,sanctum}.webp` (+ every roster atlas re-baked with level 6). `check-release --fix`
   has been run.
