# Slimefall TD — 3D overhaul: shared contract

Ten agents are working on this repository **at the same time, in the same working tree**. This file is the
only coordination between you. Read all of it before you start.

## 0. What we are building

Slimefall TD is an existing, deep, browser tower-defense game (ES modules, no framework, no build step;
`www/` ships as-is to GitHub Pages, Android/iOS via Capacitor and desktop via Electron). The simulation
is solid. The presentation was flat: towers were coloured discs with an emoji. The owner asked for:

* a real **3D world** with **Blender-authored tower models** that visibly transform with every level;
* five new **siege towers** with powerful, spectacular attacks;
* combat that **feels** powerful: damage numbers, crits, hit flashes, shockwaves, explosions, camera shake, death effects;
* more enemy behaviours (flying, shielded, regenerating, summoning…), each needing a different answer;
* **rewards and progression**: wave bonuses, perfect waves, daily rewards, mastery, statistics, DPS readouts;
* a professional UI; real (non-generated) royalty-free music.

**Quality bar — the owner's words: "no AI slop".** Every shape must have a purpose a real designer could
explain; realistic proportions and materials based on real-world references; nothing generic, nothing
placeholder, nothing that is only there to look busy. Fewer things done properly beats many things done thinly.
Comments explain *why*, briefly; match the existing code style (dense but readable modern JS, 2-space indent).

## 1. Hard rules

1. **Only edit files you own** (table in §2). Need a change in someone else's file? Do not make it. Write the
   request (exact file, what, why) in `docs/handoff/<your-agent-name>.md`; the integrator applies it.
2. **No git commands that change state** (no commit, add, stash, checkout, reset, restore, clean). Reading (`git diff`, `git log`) is fine.
3. Do not edit: `www/src/game/render3d/index.js`, `towers.js`, `assets.js` in that folder, `tools/blender/sfkit.py`,
   `tools/shot.mjs`, `tools/harness.html`, `tools/preview.html`, `www/src/game/game.js`, `www/src/game/systems/common.js`,
   `www/vendor/**`, `package.json`. (Integrator-owned. Ask via handoff.)
4. No new npm dependencies and no CDN/network loads at runtime — the game must work offline from `www/`.
5. `npm test` (headless balance bot, ~15 s) must keep passing without crashes. Run it before you finish if you touched anything under `www/src/game/systems`, `www/src/data` or `www/src/save.js`.
6. The machine has 2 CPU cores shared by all agents. Screenshots take ~10 s each: take the ones you need, not dozens. Never start long-running servers; `tools/shot.mjs` starts and stops its own.
7. Finish with a short report: what you built, files touched, anything unfinished or uncertain (be honest — unfinished is fine, hidden is not), and your handoff requests.

## 2. Ownership

| Agent | Owns (create/edit freely) |
|---|---|
| **sim-combat** | `www/src/data/towers.js`, `www/src/config.js`, `www/src/game/systems/{towers,upgrades,attacks,combat,abilities}.js`, `scripts/simulate.mjs`, `docs/BALANCING.md` |
| **enemies** | `www/src/data/{enemies,waves}.js`, `www/src/game/systems/enemies.js`, `www/src/game/render3d/enemies.js` (+ `render3d/enemies/*`), `tools/blender/enemies.py`, `www/assets/models/enemies/` |
| **progression-ui** | `www/src/game/systems/{waves,economy}.js`, `www/src/save.js`, `www/src/data/meta.js`, `www/src/main.js`, `www/src/ui/**`, `www/css/**`, `www/index.html` |
| **env** | `www/src/game/render3d/env.js` (+ `render3d/env/*`), `render3d/post.js`, `tools/blender/props.py`, `www/assets/models/props/` |
| **fx** | `www/src/game/render3d/fx.js` (+ `render3d/fx/*`) |
| **models-siege** | `tools/blender/towers_siege.py`, GLBs `arcane, nexus, inferno, bastion, void` in `www/assets/models/towers/` |
| **models-a** | `tools/blender/towers_a.py`; towers `pebble, thorn, beetle, crab, sap, frost, ember, tesla, prism, tide`; then fusions `steam, stormlens, siege` → `www/assets/models/fusions/` |
| **models-b** | `tools/blender/towers_b.py`; towers `wind, venom, hawk, rail, mole, star, lantern, spike, blade`; then fusions `plague, factory, lance`; then heroes `mossa, vex, ladle` → `www/assets/models/heroes/` |
| **models-c** | `tools/blender/towers_c.py`; towers `golem, gravity, hive, beacon, bard, sundial, workshop, roost, orrery, mushroom, lumen`; then heroes `nova, pyra, gearhart` |
| **audio** | `www/src/audio.js`, `www/assets/music/`, `www/assets/sfx/`, `CREDITS.md` |
| integrator | everything else, plus merging |

`www/sw.js` (offline cache list), `README.md`, `docs/ARCHITECTURE.md`, `CHANGELOG.md`: integrator. Tell the integrator in your report which new runtime files you added.

## 3. Coordinates, time, units

* Logical field: 1280 × 720 "px" (`W`, `H` in `config.js`), origin top-left, +x right, +y down. All simulation state is in these units. Tower footprint radius `TOWER_R = 20`, road width `PATH_W = 44`. Typical slime radius 9–16, behemoths 30–46, bosses 50–60.
* 3D world: logical `(x, y)` → world `(x, 0, y)`; **+Y is up**; 1 world unit = 1 logical px. Models are authored in metres and scaled by `M = 22` (exported from `render3d/index.js`, also `ctx.M`).
* The camera is fixed: perspective, FOV 20°, looking down at 56° from the "south" (towards −Z). Things are seen from above and in front. A tower is roughly 45–90 screen pixels tall on a 1280-wide view — **silhouette and colour blocking matter far more than fine detail.**
* The sim runs at a fixed 60 Hz (`game.step(1/60)`); `game.time` is sim seconds. Renderers get `draw(dt, ui)` with `dt` already multiplied by game speed (0 when paused).

## 4. Simulation contract (who writes what)

State lives on the `Game` instance (`www/src/game/game.js`); behaviour lives in `systems/*.js` classes mixed into `Game.prototype` (so `this` is the game).

### 4.1 Towers (written by sim-combat; read by everyone)
`t = { id, def, x, y, tiers:[a,b,c], vis, angle, recoil, cd, eff, base, pops, stars, dmgDone, stun, frenzyT, hero?, level?, fusion?, abilities, … }`
* `t.vis` — **visual level 1..5**. Roster towers: `[1,1,2,3,4,5][max tier]`. Siege towers (`def.levels === true`, one upgrade path with 4 upgrades): `1 + tiers[0]`. Heroes: `1 + floor(level/5)`. Fusions: 3..5.
* `t.angle` — aim angle, radians, `atan2(dy, dx)` in logical space. `t.recoil` — set to 1 when the tower fires, decays to 0 in 0.25 s.
* `t.heat` — 0..1, optional: sustained-fire intensity (Inferno Forge ramp, charging). Models glow with it.
* `t.eff.kind` — `proj | beam | aoe | aura | trap | orbit | support | farm | summon | mortar` plus any new kinds sim-combat adds for siege towers (must be listed in `docs/handoff/sim-combat.md` with a one-line meaning so fx/UI can label them).
* `t.dmgDone` — lifetime damage (UI derives DPS from its change over time).

### 4.2 Siege towers (ids are fixed — models, UI and FX depend on them)
New category `{ id: 'siege', name: 'Siege', emoji: '💥' }`, `levels: true`, a single path named `Mark` with **4 upgrades** (Mk II…Mk V). Tower-def `emoji` is still required (UI cards).

| id | Name | Fantasy | Level story (sim + model must match) |
|---|---|---|---|
| `arcane` | Arcane Obliterator | rune-carved mortar lobbing unstable arcane shells; big blast, knockback | L1 single blast · L2 wider bore, bigger blast · L3 double detonation (second ring) · L4 arcane shockwave that staggers · L5 every few shots calls a **meteor**; ability *Meteor Storm* |
| `nexus` | Tesla Nexus | capacitor spire; chain lightning that jumps and stuns | L1 chain 4 · L2 more jumps + brief stun · L3 forked bolts · L4 standing static field around the tower · L5 **Storm Lord**: random sky strikes in range; ability *Tempest* |
| `inferno` | Inferno Forge | furnace + focusing nozzle; continuous beam that ramps the longer it holds a target; burning | L1 single beam · L2 hotter, faster ramp · L3 beam splits to a second target · L4 leaves molten pools on the road · L5 **Solar Lance** piercing everything in a line; ability *Meltdown* |
| `bastion` | Railgun Bastion | fortress-mounted kinetic cannon; extreme range, pierces a whole line, crits | L1 piercing slug · L2 higher crit · L3 shockwave at each impact · L4 damage grows per target pierced · L5 **global range**; ability *Orbital Strike* |
| `void` | Void Annihilator | late-game; opens miniature black holes that drag slimes together and crush them | L1 one small singularity · L2 larger, stronger pull · L3 collapses with an implosion blast · L4 two at once · L5 **Event Horizon** executes weakened non-boss slimes; ability *Singularity* |

Dominant colours (used by models, FX and UI alike): arcane `#a77bff`, nexus `#fff27a` / `#5fd7ff`, inferno `#ff6a1f`, bastion `#9aa3b0` steel with `#5fd7ff` rails, void `#b14dff` on near-black.

### 4.3 Enemies (written by enemies; read by everyone)
`e = { id, type, def, x, y, a, d, pi, r, hp, maxHp, baseSpeed, curSpeed, dead, boss?, big?, phase, regen, fortified, swift, shiny, slowF, slowT, stunT, dot, dotT, dotType, armor, brittle, shieldT, half, jump, wob, hitT, fly, shield, shieldMax, … }`
* Always get an enemy's path with **`game.pathOf(e)`** — never `game.paths[e.pi]` (flying lanes are separate).
* `e.hitT` — seconds left of "just got hit" (set to 0.12 by `damage()`): renderers flash the body white.
* `e.fly` — flying. Rules: **traps, minions and anything calling `near(x, y, r, true)` cannot touch flying enemies**; knockback/pull affects them at half strength. `e.alt` (logical px above ground, ~40) is set by enemies.
* `e.shield / e.shieldMax` — energy shield in front of HP. `CombatSystem.hit()` already routes final damage through **`game.absorb(e, dmg, s, t)`** (EnemyManager owns it) and applies what it returns to HP.
* `game.near(x, y, r, groundOnly = false)` → enemies overlapping a circle (spatial hash). Use it; never scan `game.enemies` in hot paths.
* New enemy types go in `data/enemies.js` (+ `UNLOCK_WAVE`), are introduced gradually by `data/waves.js`, and must appear in the Almanac automatically (it lists `ENEMIES`). Add a one-line `tip` string per new type ("Shield absorbs hits — energy damage breaks it twice as fast") for the UI.

### 4.4 Attack carriers (written by sim-combat; drawn by fx)
* `game.projectiles[]` `{ x, y, vx, vy, a, r, shape, color, s, t, life, target }` — `shape`: `disc | bomb | fireball | orb | goo | wave | slug | shard | undefined (pebble)` plus new ones sim-combat lists in its handoff.
* `game.shells[]` `{ sx, sy, x, y, time, delay, s, t, star }` — lobbed shells: fly from `(sx,sy)` to `(x,y)` over `delay` seconds, then explode. `star: true` = falls from the sky.
* `game.beams[]` `{ pts:[x0,y0,x1,y1,…], color, life, w, zig, kind? }` — instantaneous lines that fade over `life` (~0.1 s). `zig` = lightning. Optional `kind`: `'rail' | 'arc' | 'laser' | 'flame' | 'void'`.
* `game.rings[]` `{ x, y, r, max, life, color }` — expanding ground rings.
* `game.traps[]`, `game.minions[]` (minions: drawn by **enemies** agent; traps and orbit blades: drawn by **fx**).
* `game.zones[]` — **persistent area effects**: `{ type: 'blackhole' | 'firepool' | 'staticfield' | …, x, y, r, life, max, t }` (`life` counts down from `max`). Created/updated by sim-combat, drawn by fx.
* Sustained beams (Inferno): `t.beamTo = [{ x, y, id }, …]` while firing, `null` otherwise; fx draws a continuous flame/laser from the tower's muzzle to each point, scaled by `t.heat`.
* `game.particles` — the old 2D pooled particle system. The 3D FX layer may ignore it entirely (and should not rely on the 2D renderer drawing it); `particles.text()` calls are superseded by `hit`/`reward` events below. Sim code keeps calling it so the Classic 2D renderer still works.
* `game.shake` (0–16, decays) and `game.flash` (0–1, decays) are set by the sim; the 3D core already applies shake to the camera; **fx** draws the flash.

### 4.5 One-shot visual events — `game.fx.push({ type, x, y, … })`
Drained by the renderer every frame (`g.fx.length = 0` after reading). The sim trims the queue when headless. Emitters must keep it cheap: no more than ~60 events per step; sample when there are hundreds of hits.

| type | fields | emitted by | meaning |
|---|---|---|---|
| `hit` | `dmg, crit, dtype, big, kill` | sim-combat (`damage`/`hit`) | a damage instance landed → damage number, spark. Emit for every crit, every hit ≥ 2% of target max HP on big enemies, and a sampled subset of the rest |
| `explosion` | `r, dtype, power` (power 0.3 small … 2 huge) | sim-combat | blast: fireball, smoke, sparks, light flash, scorch decal |
| `shockwave` | `r, color` | sim-combat | fast expanding distortion ring |
| `muzzle` | `a, dtype, id (tower id), power` | sim-combat (on fire) | muzzle flash at the tower (fx finds the position with `ctx.muzzleOf(tower)`) |
| `death` | `r, color, big, boss, fly` | sim-combat (`pop`) | slime burst: goo splash, droplets; bosses get a big finisher |
| `meteor` | `r, delay` | sim-combat | warning reticle, then a falling meteor landing after `delay` s |
| `levelup` | `level, color` | sim-combat (`upgrade`) | upgrade flourish around the tower |
| `spawn` / `teleport` | `color, r` | enemies | summon puff / blink streak (`teleport` also has `x2, y2`) |
| `shieldhit` / `shieldbreak` | `r` | enemies (`absorb`) | shield ripple / shatter |
| `reward` | `text, color, icon` | progression-ui | floating reward text over the field (cash, gems, XP) |
| `leak` | `n` | enemies | a slime reached the gate |

`dtype` is one of `sharp, blast, fire, ice, energy, magic, poison, nature`. Element colours: sharp `#e5e7eb`, blast `#ffb347`, fire `#ff6a1f`, ice `#8fe1ff`, energy `#fff27a`, magic `#c08bff`, poison `#9bff3d`, nature `#7ed957`.

### 4.6 Wave / reward events (written by progression-ui)
`game.emit(type, data)` reaches `App.onGameEvent` in `main.js`. New: `waveReward` `{ wave, base, perfect, streak, streakBonus, total, gems, xp }` at wave end. `finishWave`, `gameOver` and the economy helpers are yours. Do not change the meaning of existing events.

## 5. 3D renderer contract

`www/src/game/render3d/index.js` builds a `ctx` and four layers, in this order: `EnvLayer`, `TowerLayer`, `EnemyLayer`, `FxLayer`. Each layer is `constructor(ctx)`, `update(dt, ui)`, `dispose()`.

```js
ctx = { THREE, M, W, H, scene, camera, gl /* THREE.WebGLRenderer */, game, profile, assets /* GLB cache */,
        low /* true = low quality: no shadows, fewer particles */, time /* sim-scaled seconds */, realTime, dtReal,
        world(x, y, h = 0, out?) /* logical → Vector3 */, muzzleOf(tower, out?) /* where a tower's shots leave from */ }
```
* `import * as THREE from 'three'` (import map → `www/vendor/three/three.module.min.js`, r170). Vendored extras: `www/vendor/three/{loaders/GLTFLoader, utils/BufferGeometryUtils, utils/SkeletonUtils, postprocessing/{EffectComposer,RenderPass,ShaderPass,UnrealBloomPass,OutputPass}, environments/RoomEnvironment}.js`.
* Tone mapping ACES, sRGB output, PCF soft shadows from one directional "sun" (EnvLayer owns lights; one shadow-casting light only). `scene.environment` is a neutral studio map set by the core; EnvLayer may replace it.
* **Performance budget** (mid-range phone): ≤ 250 draw calls, ≤ 400k triangles in a busy frame, zero per-frame allocations in hot loops (reuse vectors/matrices), `InstancedMesh` for anything that appears in numbers (slimes, projectiles, particles, props). 1,000+ slimes must stay smooth. No per-object `PointLight` spam: at most ~6 dynamic lights, pooled.
* `ctx.low` halves particle counts and disables shadows/post-processing; honour it.
* Models: `ctx.assets.instance('props/tree_oak.glb')` → clone or `null` while loading / if missing; `ctx.assets.load(key)` → Promise. Keys are relative to `www/assets/models/` and must be listed in `manifest.json` (**run `node tools/gen-manifest.mjs` after exporting GLBs**).
* Heights (world units): slime centres sit at about their radius; flying enemies at `e.alt`; projectiles travel at about 26–34; text/damage numbers float above everything (`depthTest: false`, `renderOrder ≥ 10`).
* The 2D ground painter `paintMap(game, { decor, gates })` in `game/render.js` returns a 1280×720 canvas of the grass + roads (the baseline EnvLayer uses it as the ground texture). Scenery positions come from `game.decor` (`[{ x, y, size, big, kind, emoji, rot, scale }]`; `kind` indexes `THEMES[theme].deco`) — big pieces block building, so **3D scenery must stand exactly there**.

### Seeing your work
```bash
# a bot plays to wave N, then the frame is rendered headlessly (software WebGL) and saved
node tools/shot.mjs "tools/harness.html?map=sprout&wave=14&t=10" /tmp/<you>/a.png
#   map=<id from data/maps.js>  wave=N  t=<seconds simulated into the wave>  diff=easy|normal|hard|chaos  seed=N  gfx=3d|2d
#   place=arcane:4,pebble:5-0-0@300x250     put specific towers (tiers a-b-c; position optional), unlimited cash
#   spawn=titan:2,wisp:12                   queue extra enemies      god=1  never lose      select=0  select tower #0
#   bot=0 no bot towers   hero=0 no hero   live=<sec simulated while drawing before the shot (default 0.6)>
node tools/shot.mjs "tools/harness.html?wave=20&t=12" /tmp/<you>/b.png --frames 4 --step 0.4     # 4 shots 0.4 s apart
node tools/shot.mjs "<page>" out.png --eval "window.__game.enemies.length"                        # run JS in the page
```
`window.__game`, `window.__renderer`, `window.__ui`, `window.__step(sec)` are available to `--eval`. Console errors are printed — **a `[pageerror]` means you broke something.** Look at your screenshots (Read the PNG) and judge them critically, as an art director would; iterate until it actually looks good. Use your own `/tmp/<agent-name>/` folder.

## 6. Model contract (Blender → GLB)

Models are built by Python scripts on `tools/blender/sfkit.py` (read it; `tools/blender/towers_example.py` is a complete worked example). `bpy` 5.3 is installed: `python3 tools/blender/<script>.py` runs headless. Add `if __name__ == '__main__':` that builds every model in your file, and accept model ids as CLI args to rebuild only some.

* Metres, Z up, standing on z = 0, centred on the origin. Ground footprint within radius 1.0 m (parts above 1 m may overhang to 1.35 m).
* **Aim along +X.** Parts that turn to face the target live under the `turret` node (`m.make_turret(z)`); the rest under `base`. Towers that do not aim (auras, pulses, farms, supports, traps, summoners, radial shooters) need no turret — give them idle motion instead (`spin`, `bob`, `pulse`).
* Level evolution through tags on parts/groups: `lv_min`, `lv_max` (inclusive, 1..5). **All five levels must look clearly different from the game camera** — add or swap big masses (a second barrel, a taller spire, a crown of crystals, armour plating, banners), not just small trim. L1 should look modest but complete; L5 should look like the ultimate version of the same machine. Level 1 about 1.8–2.6 m tall; level 5 up to ~3.8 m. Height sells power from this camera.
* Animation tags: `spin` (+`spin_axis`), `bob` (+`bob_speed`), `recoil` (metres; put on barrels/arms/strikers), `glow` (on emissive working parts so they flare when firing), `pulse`.
* Optional empties named `muzzle`, `muzzle2`, … (use `grp('muzzle', parent, loc=…)`) mark where shots leave; they may be level-gated like any part.
* Materials only from `PALETTE` in sfkit (ask via handoff if you truly need another). Use 3–5 materials per tower with one clear accent/emissive colour that says what the tower does. Emissive "glow_*" materials only on the working element.
* Budget per model: ≤ 6,000 triangles with everything visible, ≤ 30 mesh nodes after export (group static parts with `grp()` so they merge), file ≤ 400 KB (the integrator compresses afterwards).
* **No bare primitives.** A plain cylinder/cube/sphere standing in for a part is a failure. Use `lathe` profiles with flares, lips and grooves; chamfered `box`/`prism` masonry; `stone_ring` foundations; `tube` pipes and braces; `gear`, `plate`, `crystal`. Think about how the thing would actually be built and held up: foundations, joints, braces, fasteners, a reason for every part.
* One art direction for everything: **storybook fantasy-engineering** — chunky, readable, slightly exaggerated proportions; hand-built masonry and timber, forged iron and brass, glowing elemental cores. Category flavour: Primary = garden-militia timber and stone; Elemental = carved rune-stone and crystal; Precision = riveted steel and brass optics; Traps = iron-banded low engines; Support = marble and gold pavilions; Summoners = mossy shrines and workshops; Siege = dark basalt fortification with brass and a strong elemental core.
* Check every model with `node tools/shot.mjs "tools/preview.html?id=<id>" /tmp/<you>/<id>.png --size 1600x560` (levels 1–5 side by side at the game camera; add `&view=front` for a low angle, `&levels=1,5`, `&recoil=1`, `&yaw=40`, `&id=a,b,c` for several rows; for fusions/heroes use `id=fusion:steam` / `id=hero:mossa`). `--eval "window.__info"` prints height and triangle counts.
