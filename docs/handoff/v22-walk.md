# Handoff — walk (2.2: jump, platforms, gamepad, performance, sky camera)

Everything below works without changes to files I do not own. The requests make it better; none is blocking.

## What Walk mode is now (for README / ARCHITECTURE)

### Controls
| | Keyboard + mouse | Touch | Gamepad (Xbox / PlayStation, "standard" layout) |
|---|---|---|---|
| move | WASD / arrows (camera-relative), Shift runs | thumb stick bottom-left (rim = run) | left stick (full tilt or L3 = run) |
| look | drag either button; or **mouse lock** (option): click once, Esc releases | drag anywhere else; pinch = zoom | right stick |
| jump | **Space** (hold = higher) | **Jump** button bottom-right | **A / Cross** |
| build / select | E or Enter, or click | **Build / Select** button (a tap on the field never builds) | **X / Square** |
| cancel / close | Esc | card again | **B / Circle** (also closes dialogs) |
| start wave | **G** (Space jumps in Walk) | ▶ button | **Y / Triangle** |
| zoom | wheel | pinch | LB/RB (L1/R1), LT/RT analogue |
| shop | 1–9 | cards | D-pad ◀ ▶ cycles the shop; with a tower selected ◀ ▲ ▶ = upgrade path 1/2/3 |
| view | V Walk ↔ top · C board ↔ tilted camera (top view) | top-bar button | View / Share: Walk ↔ top · Menu / Options: pause |
| other | F3 FPS readout · gear button (Walk) = Walk options | | |

### Jump and platforms (render3d/explore/index.js, solids.js)
* Vertical physics in metres: gravity 26 m/s², full jump 1.35 m (release early: ×3 gravity while rising, a tap ≈ 0.5 m),
  falling ×1.45, terminal 28 m/s, coyote time 0.11 s, jump buffer 0.14 s, air control 30 %, fixed 90 Hz sub-steps.
* Step-up 0.42 m while walking; ledge forgiveness 0.28 m near the apex; **mantle**: near the apex, pushing into a
  ledge up to 1.2 m above the feet with room to stand on top climbs onto it (0.34 s). Head bumps on overhangs.
* Every standable height is measured from the real models (`solids.js`): each model is point-sampled into a small
  height field (top of the solid rising from the ground, plus overhangs you can walk under and stand on top of — the
  portal and gatehouse arches). Measuring runs in 2.5 ms slices per frame (a generator), cached per geometry/template.
* **Towers** are read as two tiers (decision): a **plinth** (outermost ring ≥ 60 % covered; its base course = median
  height of its outer 0.25 m) you step or jump onto, and a **core** (where the model rises 0.45 m above the base
  course) that is a wall. A base course higher than 1.55 m makes the whole tower a wall (e.g. Tesla Nexus). The top
  of a tower is standable only if it is **flat** (half the core within 0.15 m of the highest point) — no roster
  tower's crown is, so crowns, spires and dishes are never floors. Measured examples: Pebble base 0.28 m, Tesla 0.23,
  Crab 0.41, Ember 0.38, Inferno 0.46, Void 0.66, Arcane 1.40 (jump), Thorn Mk V 1.12 (jump).
* **Scenery** (game.blockers → the prop drawn there): real shape; rocks 0.8–1.4 m are jumped onto, 2.0–2.5 m rocks are
  climbed (mantle), trees are walls with their canopy. **Portal**: its plinths (0.56 m). **Gatehouse**: wall walk and
  towers via jump + mantle (reached 2.96 m on sprout).
* Walking off an edge: coyote time, then a fall; standing on the very lip eases you off instead of hovering.
* A tower built on the walker (from the top view) pushes them out to free ground (or onto it if it is low).
* The camera follows height on a spring: it does not bob with each jump, rises when you land higher.
* Avatar: jump (tucked legs, arm up), fall (legs reaching), landing squash and knee give that springs back (deeper for
  harder landings); the contact shadow stays on the floor below and shrinks with height.
* Walker state (`ui/explore.js` owns it): `{ x, y, z, vz, grounded, heading, yaw, pitch, dist, visited, input }`.

### Settings fields (profile.settings; missing = default) — gameplay owns save.js and the Settings UI
| field | values | default | where it is used |
|---|---|---|---|
| `view` | `'top' \| 'explore'` | `'top'` | ui/explore.js |
| `camera` | `'board' \| 'tilted'` | `'board'` | renderer: `app.renderer.setCameraStyle(v)`; UI: `app.explore.setCamera(v)` (saves + applies) |
| `lookSens` | 0.3 … 3 | 1 | mouse, touch and right-stick look |
| `invertY` | bool | false | look |
| `mouseLock` | bool | false | pointer-lock mouse look |
| `fps` | bool | false | FPS readout (F3 toggles: `app.explore.toggleFps()`) |
| `autoQuality` | bool | true | adaptive quality governor (`app.renderer.quality.reset()` after changing it) |
All six are also in Walk mode's own options panel (gear button next to the view toggle).

### Tilted gameplay camera and the sky
* `profile.settings.camera = 'tilted'`: lens axis 22° down, FOV 52°, a slight lens shift so the horizon sits at 62 %
  of the frame height: the field fills the lower part (near edge on the bottom of the frame, all four corners always
  inside), far land and sky with clouds and sun above. Picking is exact (measured error 0.000 units). C toggles it.
* One sky dome (`render3d/explore/sky.js`, owned by the renderer now) in Walk, tilted and the title film shot: haze
  band that follows the camera height (the terrain ring always melts into it), theme colours, time of day from the
  sun's elevation (dawn / day / dusk; dark themes = night with stars), sun disc + glow on the EnvLayer's sun
  direction, two drifting procedural cloud layers that close in storms. ~5 noise octaves (3 in low quality).
* The title's cinematic camera is lower (17°, FOV 34) with a lens lift so the sky shows above the land.

### Performance (measured; software WebGL in headless Chrome, so relative numbers only)
Busy late wave (40 Mk IV towers, 260–390 slimes, siege effects), 1280×720:
| view | draw calls / frame | triangles / frame | JS in draw() | of which: towers layer · fx · enemies · Walk |
|---|---|---|---|---|
| top (board) | 150 | 606 k | ~120 ms* | 26–31 · 6–12 · 1.3–2.5 · — |
| Walk | 180 | 536 k | ~37 ms* | 1.2 · 2.7 · 0.3 · 0.2 (physics + camera at 60 Hz; measuring capped at 2.5) |
| tilted | 184 | 717 k | ~30–50 ms* | 0.3 · 0.5–1.7 · 0.9–2.6 · — |
\* software GL; the towers-layer time in the first top-view sample is model loading / compiling.
Triangle sources (top view, scene traversal): towers 118 k (all shadow casters), slimes 87 k (all casters),
scenery props 55 k (all casters, **frustumCulled = false**: every prop, including the dressing far outside the shadow
frustum, is drawn into the shadow map), terrain 7.7 k. The shadow pass therefore roughly doubles the triangle count.
Walk physics: 0.21 ms per 60 Hz frame with 49–90 obstacles (pooled records, no allocation per frame).
Footprint measuring was 33–139 ms per tower model done at once (a hitch); now sliced into ≤ 2.5 ms per frame.

**Adaptive quality governor** (`render3d/index.js`, `Quality`): levels 0 full · 1 pixel ratio ≤ 1.5 · 2 bloom at half
resolution · 3 shadows every other frame (no re-compile: `shadowMap.autoUpdate = false`) + MSAA off · 4 pixel ratio
≤ 1 + 1024² shadow map · 5 post-processing off · 6 pixel ratio 0.8 + shadows every 3rd frame · 7 pixel ratio 0.65.
Down after 1.2 s above 21 ms (smoothed), up after 5 s below 17.5 ms, the wait doubling (to 80 s) each time a level
failed within 12 s of being restored; 2.5 s of grace after any change or view switch. Phones (coarse pointer,
short side < 820 px) start at level 4. Verified: desktop software GL steps 0 → 7 in ~30 s; phone emulation starts at 4.
`renderer.perf = { fps, ms, cpu, level, auto, calls, tris }` (whole frame, `gl.info.autoReset = false`).

## Requests

### art (perf hot spots in your files)
**Done in your files at the coordinator's request (please keep or review):**
* `env/props.js spawn()`: each prop kind is now two InstancedMeshes — on / beside the field (casts shadows) and out in
  the land (`…:far`, no shadows) — both frustum-culled with `computeBoundingSphere()` (+0.6 m for sway/bob). Shadow-
  pass prop triangles 55 k → 17 k on frostbite (busy late wave).
* `env/terrain.js`: `HAZE_VIEW` / `HAZE_GLSL` (shared uniforms, also used by `propMaterial`): mode 0 = `vHaze` exactly
  as before (board, Walk, film); mode 1 = `vHaze^4` for the tilted camera (set per frame by the renderer), so the land
  stays clear and only the ring's edge melts into the horizon. `corridorOf(exits)` is shared by `makeHeight` and the
  colouring: road-corridor banks are a little wider (34→210 units) and stay grassy instead of rock-tinted (they read
  as two dark smudges either side of the field from a raised camera).
* `env/weather.js`: the cloud-shadow sheet fades out (vertex alpha) 40–150 units beyond the field, so it no longer
  shows as dark blots along the flat road corridors out in the land.
* The renderer hides `env:backdrop` in the tilted view; the sky dome draws the distant country (fields, woods, haze)
  between the ring's edge and the horizon instead.

1. (was: props shadows / culling — done above.)
2. **enemies**: slimes are 87 k triangles, all shadow casters. At level ≥ 3 the governor refreshes shadows every
   other frame; still, please give small slimes (`r < 12`) `castShadow = false` or a blob shadow, and consider a
   lower-poly variant when `ctx.view === 'explore'` and the slime is > 600 units from the camera.
3. **towers**: 118 k triangles for 40 towers. A distance LOD (the level-I model or a merged low variant beyond ~900
   units in Walk / tilted) would halve it.
4. **Names the governor relies on** (please keep them): `layers[0].sun` (DirectionalLight), `post.bloom`
   (UnrealBloomPass), `post.composer.renderTarget1/2`, `post.setSize(w, h, pr)`; `ctx.env.wx.storm` drives cloud cover.
5. Still open from 2.1: screen-sized damage numbers / health bars / level badges at eye level (`ctx.view === 'explore'`).

### audio
New hook names (unknown names are ignored, so add them whenever convenient): `'jump'` (take-off), `'land'` (impact
> 2.5 m/s), `'landHard'` (> 9 m/s, e.g. off the gatehouse), `'climb'` (mantle). Also `'paragon'`, `'paragonsig'`,
`'summon'`, `'unsummon'` are now fired from `main.js fxSounds()` for gameplay's new fx events.

### gameplay
1. `save.js defaultProfile().settings`: add `camera: 'board', lookSens: 1, invertY: false, mouseLock: false, fps:
   false, autoQuality: true` (code treats missing values as these defaults).
2. Settings → Graphics: a `Camera: Board | Tilted + sky` segment → `app.explore ? app.explore.setCamera(v) :
   (S.camera = v, app.save())`; `Adaptive quality` toggle → `S.autoQuality = v; app.save(); app.renderer?.quality?.reset?.()`;
   `Show FPS` → `app.explore?.toggleFps()` (or set `S.fps`). Controls: look sensitivity, invert Y, mouse lock.
3. `hud.js` play button title "Start wave (Space)": in Walk mode Space jumps; G starts the wave
   (`this.app.explore?.on ? 'Start wave (G)' : 'Start wave (Space)'`). Touch hint in `markPlacing()` when
   `app.explore?.on && touch`: "Press Build to build in front of you."
4. Done for you in my files: every Walk action goes through the HUD's command paths or `game.cmd` (build →
   `hud.tryPlace` → `cmd('place'/'hero')`; gamepad upgrades → `cmd('upgrade', { tower: t.id, path, player })`, and
   not on a friend's tower online (`t.owner !== app.net.me`); start wave → `hud.play()`); `main.js` `flushSession()`
   copies `paragons`, `summons`.
5. Portrait phones show the "Rotate your device" overlay over the game; Walk's touch layout also works in portrait
   if you ever lift it (buttons and stick sized for thumbs, safe-area aware).

### net
`main.js`: `#join=` / `#reply=` hash hook after `show('title')`; `startGame(cfg, checkpoint, opts = { net, simProfile })`
→ `this.net`, `new Game(cfg, opts.simProfile || p, …)`; loop `this.net ? this.net.tick(dt) : g.tick(dt)`; no pause
menu on `visibilitychange` while `this.net`.

### integrator
* New runtime file `www/src/game/render3d/explore/solids.js` (ran `node scripts/check-release.mjs --fix`).
* Security S5 (electron/main.cjs hardening, from docs/handoff/v22-security.md) and S7 (capacitor.config.json explicit
  safe defaults) applied. Electron also keeps its window size / position / maximised / full screen in
  `userData/window-state.json` (off-screen positions dropped) and shows the window on `ready-to-show` (no white flash).
* README controls table: above. Walk options and the F3 readout are new.
