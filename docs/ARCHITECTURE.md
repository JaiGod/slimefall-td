# 🏗️ Architecture

Slimefall is **framework-free**: plain ES modules, no bundler, no build step. The `www/` folder is shipped as-is
to every platform (browser, PWA, Capacitor WebView, Electron). The only third-party code at run time is a vendored
copy of three.js (`www/vendor/three/`); nothing is loaded from a network.

```
                    ┌──────────────────────────────┐
   pointer / keys ─▶│ ui/hud.js   towerpanel.js    │──── commands (placeTower, upgrade, useAbility…) ───┐
                    │ ui/waveinfo.js  rewards.js   │                                                    ▼
                    └──────────────▲───────────────┘                                        ┌───────────────────────┐
                                   │ game.emit(…) events                                    │ game/game.js          │
                    ┌──────────────┴───────────────┐      tick(dt)                          │  + systems/*.js       │
                    │ main.js  (App)               │───────────────────────────────────────▶│ pure simulation:      │
                    │ sessions, rewards, records,  │                                        │ no DOM, no canvas     │
                    │ the frame loop               │      draw(dt, ui)   ┌──────────────┐   └──────────┬────────────┘
                    └───┬──────────┬───────────────┘────────────────────▶│ renderer     │◀─── reads ───┘ state, carriers,
                        │          │                                     │ 3D  render3d/│               game.fx events
                        ▼          ▼                                     │ 2D  render.js│
                    save.js     audio.js                                 └──────────────┘
           profile, quests,     streamed music + synthesized SFX
           achievements, cloud adapter
```

```
www/
  index.html, manifest.webmanifest, sw.js        entry page, PWA manifest, offline cache
  css/style.css, game.css, title.css             menus + shared chrome, in-game HUD, title screen
  src/
    main.js            App: profile, screens, frame loop, turning results into rewards and statistics
    config.js          VERSION and every global tuning constant
    save.js            profile schema, migrations, quests, achievements, login calendar, cloud adapter
    audio.js           music player (real tracks) and SFX synthesizer
    util.js            seeded RNG, hashing, formatting, share-code encoding
    data/              towers, enemies, waves, maps, heroes, meta (research, relics, quests, achievements…)
    game/
      game.js          the Game class: state + the fixed-step loop
      systems/*.js     behaviour, mixed into Game.prototype (see below)
      path.js, decor.js, particles.js
      renderer.js      picks a renderer; documents the interface both implement
      render.js        Classic 2D renderer (Canvas 2D)
      render3d/        3D renderer (three.js): index.js + one file per layer
    ui/                dom.js (tiny hyperscript toolkit), hud.js, towerpanel.js, waveinfo.js, rewards.js, menus.js, titlescene.js
  assets/models/       GLB models + manifest.json        (see ASSETS.md)
  assets/music/        seven CC0 tracks                  (see ../CREDITS.md)
  vendor/three/        three.js r170 + the loaders / passes the game uses
tools/                 Blender model scripts, model optimizer, dev harness, screenshot tool
scripts/               dev server, site builder, balance bot (simulate.mjs), release check (check-release.mjs)
electron/, capacitor.config.json                 desktop and mobile shells around www/
```

## ✦ Added in 2.2

- **Commands** (`game/systems/commands.js`): every player action is `game.cmd(type, args)`; the HUD, Walk mode and online play all go through it. Tower ids are counted per game so two machines agree.
- **Paragons** (`data/paragons.js`, `game/systems/paragon.js`): `t.pxp` XP on every roster tower, `t.paragon` degree 1–100, `t.vis = 6`, `ui.ascension`, fx events `paragon`, `paragonsig`, `sacrifice`.
- **Summons** (`game/systems/summons.js`): the Watcher lives in `game.summons`; beams `kind: 'gaze'`, events `summon` / `unsummon`. Drawn by `render3d/towers/summons.js` and `render2d/summons.js`.
- **Crimson Sanctum** (in `systems/temple.js`): `t.links` to temples, which get `t.crimson`.
- **Online play** (`src/net/`): WebRTC lockstep for Sandbox, two players, invite and reply codes, state hash every 30 steps with resync. See [MULTIPLAYER.md](MULTIPLAYER.md).
- **Walk physics** (`render3d/explore/index.js`, `solids.js`): fixed 90 Hz steps, jump with coyote time and buffering, standable heights sampled from the real models. Gamepad and touch in `ui/explore.js`.
- **Sky and cameras** (`render3d/explore/sky.js`): shared sky dome with clouds and time of day; `profile.camera = 'board' | 'tilted'`; adaptive quality governor in `render3d/index.js`.
- **Security**: strict CSP in `www/index.html` (checked in CI by `.github/scripts/check-csp.mjs`), validated saves and checkpoints, hardened Electron shell. See [SECURITY.md](SECURITY.md).

## 🧠 Simulation (`game/game.js` + `game/systems/`)

State lives on the `Game` instance; behaviour lives in ten small classes whose methods are copied onto
`Game.prototype` (`mixin()` in `systems/common.js`), so inside any system `this` is the game.

| System | File | Owns |
|---|---|---|
| `TowerManager` | `systems/towers.js` | placement rules, tower construction, the stats pipeline, hero XP |
| `UpgradeManager` | `systems/upgrades.js` | upgrade rules (crosspathing, caps), selling, tower fusion |
| `AttackSystem` | `systems/attacks.js` | every attack kind and carrier: projectiles, shells, beams, traps, orbit blades, minions, siege beams, zones |
| `EnemyManager` | `systems/enemies.js` | spawning, movement, statuses, enemy AI, bosses, shields, leaks, air lanes, the spatial grid, targeting |
| `CombatSystem` | `systems/combat.js` | hit → damage → pop, loot, layered children, and the visual event stream with its budget |
| `WaveManager` | `systems/waves.js` | wave start, wave-end payouts (clear / perfect / streak bonus), game over |
| `EconomyManager` | `systems/economy.js` | wallets (co-op has two), prices, discounts (research, nearby support, tower mastery) |
| `AbilitySystem` | `systems/abilities.js` | tower and hero abilities, consumable powers |
| `SunTempleSystem` | `systems/temple.js` | the Sun God Temple: solar beam, sunfire, corona flares, sun strikes, and the altar (offerings → Radiance) |
| `WeatherSystem` | `systems/world.js` | weather rolls and storm lightning |
| `CheckpointSystem` | `systems/checkpoint.js` | serialize / restore for the "Continue" button |

**The step.** `game.tick(realDt)` runs whole fixed steps of 1/60 s (`STEP`); speed-up simply runs more steps per
frame (at most 12), so 3× speed plays exactly the same game as 1×. One `step(dt)` is, in order: spawn from the wave
queue → `updateEnemies` → `buildGrid` → refresh support buffs (every 0.5 s) → `updateTower` for each tower →
projectiles → shells → traps → minions → delayed actions (which also ticks zones) → weather → remove the dead, age
beams and rings, decay shake and flash → `finishWave` when the road is empty.

**Determinism.** All gameplay randomness comes from `game.rng` (`mulberry32`, seeded from map + difficulty, the
date for the Daily Challenge, or the challenge code). Waves are generated from the seed, so the wave preview always
matches what spawns. Anything cosmetic (which hits get a damage number, particle scatter) uses plain counters or its
own generator and never touches `game.rng`: drawing less must not change the game.

**Coordinates.** The logical field is 1280 × 720 "px" (`W`, `H`), origin top-left, +y down. All simulation state is
in these units: tower footprint radius `TOWER_R = 20`, road width `PATH_W = 44`, slime radius 8–17, behemoths 24–46,
bosses 50–60.

**Enemies store only `d`**, their distance along a `Path`; position comes from a binary search over segments
(`path.js`). That keeps knockback, "first / last" targeting and saving cheap. Always ask `game.pathOf(e)` for an
enemy's path: flying slimes travel separate straight **air lanes** (`game.airLanes()`, one per road), never
`game.paths[e.pi]`.

**Spatial hash.** An 80 px grid is rebuilt every step; every range query goes through
`game.near(x, y, r, groundOnly = false)`. With `groundOnly` flyers are skipped — that is how traps, minions and
ground pounds fail to reach them. 1,000+ slimes stay fast on phones because nothing scans `game.enemies` in a hot path.

**Layered slimes.** `pop()` releases a slime's `children` and carries overflow damage into the first child.
RBE (`rbe()`) = total layers = lives lost on a leak. Specialists are described entirely by data that
`EnemyManager` interprets — `fly`, `shield`, `heal`, `summon`, `blink` — so a new one needs no engine code
(see [BALANCING.md](BALANCING.md)).

**Stats pipeline.** `def + tiers → base` (`computeBase`, applying upgrade mods: numbers add, keys ending in `X`
multiply, anything else replaces) `→ eff` (`refreshTower`: research, relics, prestige, weather, veterancy, support
buffs, active abilities). Support buffs take the **max** per buff type, so stacking cannot run away. `computeBase`
also sets `t.vis`, the visual level 1–5 that drives the models (table in [ASSETS.md](ASSETS.md)).

**Attack kinds** (`t.eff.kind`):

| kind | meaning |
|---|---|
| `proj` | projectiles (optionally homing, radial, returning, splash, fragments) |
| `beam` | instant hit; `chain` jumps, `line` pierces everything along it; Railgun Bastion is `line + rail`, Tesla Nexus a chain beam with `fork` / `field` / `storm` |
| `aoe` | pulse around the tower (or a cone) |
| `aura` | continuous field, `rate` is the tick interval |
| `mortar` | lobbed shells that land after a delay; Arcane Obliterator adds `echo`, `shock` and meteors |
| `trap` | lays traps on the road |
| `orbit` | blades circling the tower |
| `summon` | minions that walk the road backwards |
| `support`, `farm` | buffs for neighbours, income at wave end |
| `siegebeam` | Inferno Forge: locks a target and ticks every `rate` s, damage × (1 + `ramp` × `t.heat`) |
| `vortex` | Void Annihilator: opens `blackhole` zones on the road; no direct attack |

An upgrade may change `kind` mid-path (Thorn Turret's Reach path turns it from `proj` into an `aoe` ring).

**Bosses** have HP thresholds (`phases`) that trigger `bossPhase()`: shields, time warps, summons, enrage.

### Tower and enemy state the renderers read

The renderer's `ui` object carries `selected`, `ghost`, and `offering` (`{ temple, r, candidates, chosen }` while the player picks towers to offer at a Sun God Temple; both renderers ring the altar's reach and the candidates).

`t = { id, def, x, y, tiers, vis, angle, recoil, heat, beamTo, eff, base, pops, stars, dmgDone, stun, hero?, level?, fusion?, abilities, … }`
- `t.angle` aim in radians (`atan2(dy, dx)` in logical space); `t.recoil` jumps to 1 on firing and decays in 0.25 s.
- `t.heat` 0–1: Inferno's beam heat, Bastion's capacitor charge, Void's open singularity. Models glow with it.
- `t.beamTo`: Inferno only — `null` or 1–2 points `{ x, y, id, lance }` while the beam holds (objects are reused every step).
- `t.dmgDone`: HP actually removed (overkill is not counted); the HUD derives live DPS from its change over ~3 s.

`e = { id, type, def, x, y, d, pi, r, hp, maxHp, dead, boss?, big?, fly, alt, shield, shieldMax, hitT, phase, regen, stunT, slowF, dot, … }`
- `e.hitT` > 0 for 0.12 s after any damage (white flash). `e.fly` / `e.alt`: flying, and its height in px.
- `e.shield`: energy shield in front of HP. `CombatSystem.hit()` passes final damage through `game.absorb()`; burn and poison ticks bypass it.

### Attack carriers
Plain arrays on the game, written by the attack system and drawn by the renderer:

| Array | Items | Notes |
|---|---|---|
| `projectiles` | `{ x, y, vx, vy, a, r, shape, color, s, t, life, target }` | `shape`: `disc`, `bomb`, `fireball`, `orb`, `goo`, `wave`, `slug`, `shard`, or none (pebble) |
| `shells` | `{ sx, sy, x, y, time, delay, s, t, star, meteor?, color? }` | fly from `(sx, sy)` to `(x, y)`, then explode; `star` falls from the sky; `meteor` shells are drawn from their `meteor` event |
| `beams` | `{ pts, color, life, w, zig, kind?, sky? }` | fade over ~0.1 s; `kind`: `rail`, `arc`, `laser`, `void`, `solar`; `sky` = strikes down onto the last point |
| `rings` | `{ x, y, r, max, life, color }` | expanding ground rings |
| `traps`, `minions` | | laid traps, summoned walkers |
| `zones` | `{ type, x, y, r, life, max, t, dead }` | persistent areas: `blackhole` (+ `pullR`, `pull`, `big`), `firepool`, `staticfield` (+ `on`), `sunfire` |

### Visual events — `game.fx`
One-shot events for things that have no lasting state. The sim pushes plain objects; the renderer reads the queue
and empties it every frame (`main.js` also reads it, for sounds). Headless, the sim trims it so it cannot grow.

| type | fields | meaning |
|---|---|---|
| `hit` | `dmg, crit, dtype, big, kill, exec, dot, r, alt` | a damage number / spark. Always sent for crits, executions and heavy hits (≥ 2% of a behemoth's HP); other hits 1 in 4. Burn and poison ticks are summed per slime and reported about once a second |
| `explosion` | `r, dtype, power, implode` | blast; `power` 0.3 … 2; `implode` = a singularity collapsing |
| `shockwave` | `r, color` | expanding ring (pulses, staggers, boss deaths, ability casts) |
| `muzzle` | `a, dtype, id, def, power` | muzzle flash; `id` is the tower instance, `def` its type |
| `death` | `r, color, big, boss, fly, alt` | slime burst; bosses get a finisher |
| `meteor` | `r, delay, dtype, color, style` | warning reticle, then an impact after `delay`; `style: 'orbital'` is Bastion's strike |
| `levelup` | `level, color` | placement, upgrade, hero level-up, fusion |
| `spawn`, `teleport` | `color, r` (+ `x2, y2`) | summon puff, blink streak |
| `shieldhit`, `shieldbreak` | `r, alt` | shield ripple, shatter |
| `reward` | `text, color, icon` | floating reward text (wave bonus, PERFECT, gems, farm income) |
| `leak` | `n, alt` | a slime reached the gate |
| `sacrifice` | `tx, ty, value, color, def, vis, id` | a tower (at `x, y`, already removed) offered to the Sun God Temple at `tx, ty` |

`dtype` is one of `sharp, blast, fire, ice, energy, magic, poison, nature`; each has a fixed colour shared by
models, effects and UI chips (`DTYPE` in `ui/towerpanel.js`).

**Budget** (`FX_CAP` in `config.js`): 60 events per step in total, with per-type caps; "must" events (meteors,
level-ups, behemoth and boss deaths) bypass it. A 1,000-slime wave lands hundreds of hits per step; the renderer
only needs a readable sample. Camera shake is `game.shake` (0–16) and the white flash `game.flash` (0–1), both set
by the sim and decayed in `step`.

### Game → app events — `game.emit(type, data)`
Reach `App.onGameEvent` in `main.js`: `wave` (the generated wave, with `boss`, `elite`, `intro`), `boss`,
`bossPhase`, `bossDefeated`, `leak`, `weather`, `toast`, `waveReward` `{ wave, base, perfect, streak, streakBonus,
total, gems, xp, isPerfect, boss, elite }`, `waveEnd`, `checkpoint`, `win`, `lose`. The simulation never touches the
profile: `main.js` moves the per-wave `game.session` counters into it (`flushSession`) and writes the finished
game into the statistics (`recordGame`).

## 🎨 Rendering

`game/renderer.js` picks a renderer from `settings.gfx` (`'3d'`, `'3d-low'`, `'2d'`), falling back to 2D when
WebGL2 is missing. Both implement the same interface, so the HUD and the frame loop never care which is live —
the setting can even change mid-game (`App.setGfx` builds a new renderer on a fresh `<canvas>`; a canvas can never
switch between a 2D and a WebGL context):

```
attach(canvas) · resize(cssW, cssH, dpr, scale) · draw(dt, ui) · pick(clientX, clientY) → { x, y, inside }
pickTower(clientX, clientY) → tower | null · dispose()
```
`dt` is already multiplied by game speed (0 while paused). `ui = { placing, ghost, selected }` comes from the HUD.

### 3D renderer (`game/render3d/`)
`index.js` owns the three.js renderer, scene and camera and builds a shared `ctx`:

```js
ctx = { THREE, M /* 22 world units per model metre */, W, H, scene, camera, gl, game, profile,
        assets /* GLB cache */, low /* '3d-low': no shadows, no post, fewer particles */, time, realTime,
        world(x, y, h = 0, out?) /* logical → Vector3 */, env /* set by EnvLayer */ }
```

Logical `(x, y)` maps to world `(x, 0, y)` with **+Y up**; 1 world unit = 1 logical px. The gameplay camera is
fixed: perspective, FOV 20°, looking down at 56° from the south, fitted so the whole field fills the view. A
second, cinematic camera (`setCinematic`) films the same scene for the title screen, and **Walk mode**
(`setView('explore')`, `render3d/explore/*`, controls in `ui/explore.js`) follows the Slime Warden avatar in third
person at eye level; `ctx.view` tells the layers which view is live (damage numbers, health bars and badges switch
to screen-constant sizes there). Tone mapping is ACES with sRGB
output; one directional sun casts PCF soft shadows.

The frame is drawn by four independent layers, each `constructor(ctx)` · `update(dt, ui)` · `dispose()`:

| Layer | File | Draws |
|---|---|---|
| `EnvLayer` | `env.js` + `env/*` | painted ground with roads exactly on `game.paths`, terrain beyond the field, Blender props instanced at `game.decor`, portals and gate, weather, lights, baked sky. Per-theme art direction in `env/themes.js`. Publishes `ctx.env` (`portals`, `gates`, `clip`, `heightAt`, `wx`, `grade`) |
| `TowerLayer` | `towers.js` | tower models: level evolution, aiming, recoil, glow, idle motion, range ring, placement ghost, level badges. Each GLB is compiled once (`CompiledModel`): animated nodes become bones, everything visible at a level is merged into one skinned mesh with materials baked into vertex attributes — one draw call per tower, about 80–120 calls for a whole busy frame |
| `EnemyLayer` | `enemies.js` + `enemies/*` | slimes as instanced jelly drops with per-type accessories, shield bubbles, status marks, health bars, minions; one bespoke rig per boss |
| `FxLayer` | `fx.js` + `fx/*` | the carriers above, zones, sustained beams, and every `game.fx` event: particles, beams and lightning, decals, damage numbers, reward text, pooled lights (about 15 draw calls however much is going on). Every effect shader ends in `fxOut()` (`fx/core.js`), which keeps additive light and painted colour correct with and without the post chain and soft-limits brightness with the hue kept |

`post.js` adds bloom and the output pass (vignette, heat shimmer); it is skipped in low quality.

**Budget** (mid-range phone): ≤ 250 draw calls and ≤ 400k triangles in a busy frame, no per-frame allocation in
hot loops, `InstancedMesh` for anything that appears in numbers, at most ~6 dynamic lights. Do not set
`scene.fog` or rely on `scene.background`: they are applied on different sides of tone mapping with and without the
post chain, so they change colour between `3d` and `3d-low`.

### Classic 2D renderer (`game/render.js` + `game/render2d/`)
A top-down Canvas 2D view that needs no WebGL: kept as a setting and as the fallback. Towers, fusions, heroes,
scenery, portals and gates are sprites baked from the same Blender models (`tools/bake-sprites.mjs` →
`assets/sprites/`, one atlas per model with base, glow, shadow and a separately rotating turret per level); the
ground is the 3D ground painter (`render3d/env/ground.js`) painted once into a static layer. Slimes are drawn
procedurally with each type's features; every carrier, zone and `game.fx` event has a 2D form (`render2d/*`). The
16:9 field is centred in the play area and the ground continues, dimmed, into any margin. **Re-bake the sprites
(`node tools/bake-sprites.mjs [ids]`) whenever a model changes.**

## 🧱 Asset pipeline

Models are written as Blender Python scripts (`tools/blender/*.py` on the `sfkit.py` kit), exported as GLB, compressed
with meshopt (`tools/optimize-models.mjs`) and listed in `www/assets/models/manifest.json`. `render3d/assets.js`
loads a model the first time something asks for it (`ctx.assets.instance(key)` returns a clone, or `null` while
it is loading or if it does not exist — a neutral plinth stands in). The contract a model must meet, the
rebuild commands and a table of every model are in **[ASSETS.md](ASSETS.md)**.

## 🖥️ UI (`ui/`)

No framework: `dom.js` is a 90-line hyperscript helper (`h('div.card', { onclick }, …)`) plus modals, toasts,
count-up numbers and segmented controls.
- `hud.js` — top bar, tower shop (category rail, cards, tooltip), abilities, powers, boss bar, banners, sandbox tools, and all pointer / touch / keyboard input. It talks to the renderer only through the interface above.
- `towerpanel.js` — the selected-tower panel (live DPS, upgrade cards with before → after numbers, abilities, mastery, two-tap sell) and the read-outs shared with the shop tooltip and the Almanac. Upgrade deltas are computed, not written by hand: the upgrade's mods are applied to a copy of the tower's base stats and diffed.
- `waveinfo.js` — wave card, scouting sheet, damage meter. `rewards.js` — daily login calendar and the end-of-game summary.
- `menus.js` — every out-of-game screen; `titlescene.js` — the live battle behind the title screen.

Everything about a tower or slime in the UI is derived from `data/*.js`, so new content describes itself.

## 💾 Saves (`save.js`)
- `localStorage` key `slimefall.profile`, a **versioned schema** (currently 4) with forward `MIGRATIONS`; missing keys are filled from defaults, so an old save is never lost.
- A mid-game **checkpoint** is written at every wave end in Campaign and Endless (`CheckpointSystem.serialize`) and restored by "Continue".
- Export / import as a share code; `cloud.use(provider)` plugs in any backend without touching game code (see [BACKEND.md](BACKEND.md)).
- Progression kept here: XP and levels, research, relics, quests, achievements, tower mastery, the daily login calendar, per-tower lifetime statistics, records and the last game's summary.

## 🎵 Audio (`audio.js`)
- **Music is real recorded music**: seven CC0 tracks in `www/assets/music/`, streamed through `<audio>` elements. Two channels take turns, which gives crossfades between moods (menu / battle / boss), a rotating battle playlist and a battle track that resumes where it stopped after a boss; a third channel plays the victory and defeat stingers. `intensity` (enemy count, wave, boss) opens a low-pass filter and swells the volume. Credits: [CREDITS.md](../CREDITS.md), also shown in Settings from `MUSIC_CREDITS`.
- **Sound effects are synthesized** (WebAudio oscillators and filtered noise) with per-sound throttles and a voice cap. The sim asks for sounds through `hooks.sfx(name)`; `main.js` adds the ones tied to visual events (crits, big explosions, meteors, shields, the rail gun). Unknown names are ignored.

## 📦 Shipping
- **Web / PWA.** `scripts/build-site.mjs` copies the landing page (`site/`) to `_site/` and the game (`www/`) to `_site/play/`; `.github/workflows/pages.yml` deploys it. `www/sw.js` precaches the app shell (every file under `src/`, `css/` and `vendor/`), fetches the models in the background after install, and caches each music track the first time it plays (answering the player's byte-range requests from the cached copy). Bump the cache name with the version.
- **Android / iOS.** Capacitor wraps `www/` (`capacitor.config.json`, `webDir: "www"`); `.github/workflows/android.yml` builds the APK and AAB.
- **Desktop.** `electron/main.cjs` serves `www/` over a private `app://` scheme (ES modules do not load from `file://`), including byte ranges so music can seek; `.github/workflows/desktop.yml` builds installers.
- **Release check.** `node scripts/check-release.mjs` (part of `npm test`) fails when the offline list is stale, versions disagree, a model or track is missing, or an entry file points at nothing. `--fix` regenerates the offline list.

## 🔬 Dev harness and screenshots

```bash
npm run dev                      # the game at http://localhost:8080 (zero-dependency static server)
npm test                         # balance bot on Sprout + Thorn, siege drill, data check, release check
node scripts/simulate.mjs 8 normal

# a bot plays to wave N, then one frame is rendered headlessly (software WebGL) and saved
node tools/shot.mjs "tools/harness.html?map=sprout&wave=14&t=10" /tmp/a.png
node tools/shot.mjs "tools/harness.html?wave=20&t=12" /tmp/b.png --frames 4 --step 0.4     # four shots 0.4 s apart
node tools/shot.mjs "tools/harness.html?wave=30" /tmp/c.png --eval "window.__game.enemies.length"
```

`harness.html` parameters: `map=<id>` · `wave=N` · `t=<seconds into the wave>` · `diff=easy|normal|hard|chaos` ·
`seed=N` · `gfx=3d|3d-low|2d` · `place=arcane:4,pebble:5-0-0@300x250` (specific towers, tiers a-b-c, optional
position, unlimited cash) · `spawn=titan:2,wisp:12` · `god=1` · `select=0` · `bot=0` · `hero=0` ·
`live=<seconds simulated while drawing>` · `loop=1`. The page exposes `window.__game`, `__renderer`, `__ui` and
`__step(sec)` to `--eval`. `shot.mjs` needs Chrome (`CHROME=/path/to/chrome`, default `/usr/bin/google-chrome`) and
prints console errors — a `[pageerror]` means something is broken. With post-processing on, stepping many frames
inside one `--eval` can queue more GPU work than the screenshot timeout allows in software GL: advance the
simulation with `__game.step(1 / 60)` and draw only the last few frames.

## ➕ Adding content
| Want to add… | Edit | Notes |
|---|---|---|
| Tower | `data/towers.js` + a model ([ASSETS.md](ASSETS.md)) | Shop card, tooltip, Almanac page and upgrade cards are generated. Upgrade descriptions are generated from mods unless you write one. Stat names must not end in a capital `X` |
| Siege-style tower | same, with `levels: true` and one `Mark` path of 4 upgrades | new mechanics go in `systems/attacks.js`; list new stats in the `towers.js` header and in `STATS` (`ui/towerpanel.js`) |
| Slime | `data/enemies.js` + `UNLOCK_WAVE` | children, immunities, armour, `ai`; specialists add `fly`, `shield`, `heal`, `summon`, `blink`, a `squad` entry and a one-line `tip` (shown in the Almanac and when the slime first appears) |
| Map | `data/maps.js` | paths on a 32 × 18 grid; give it a `world` position and a theme |
| Hero | `data/heroes.js` + a model | `base`, `grow` per level, `milestones`, `abilities` |
| Relic, quest, achievement, modifier, login reward | `data/meta.js` | achievements and quests read lifetime counters in `profile.stats` |
| Sound | `audio.js` (`SFX`) | then call `hooks.sfx('name')` from the sim or `audio.sfx('name')` from the UI |
| Music track | `audio.js` (`TRACKS`, `PLAYLISTS`) + `CREDITS.md` | the release check fails if a file is not listed and credited |

After any change to `data/`, `systems/` or `save.js`, run `npm test`.
