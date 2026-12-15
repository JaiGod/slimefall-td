# Handoff — explore (Walk mode, 2.1)

Walk mode works end to end without any change to files I do not own. The requests below make it better; none is
blocking. Updated as I go.

## Requests

### visuals
1. **Damage numbers and reward text at eye level (fx/text.js).** They are sized in world units, which is right for the
   top camera, but in Walk mode a number that pops 2 m from the camera fills a quarter of the screen ("675!" in
   `/tmp/explore/shots/hero-1280x720-frostbite.png` from the first pass). `ctx.view` is now `'top' | 'explore'` (set by
   `Renderer3D.setView`). When it is `'explore'`, please size labels by distance to `ctx.camera.position` so they stay
   roughly 14–30 px tall on screen (e.g. scale = clamp(dist / 900, 0.12, 1) of the current size), and skip labels
   closer than ~40 world units to the camera.
2. **Health bars / status marks (enemies.js)** — same idea, lower priority: at eye level a big slime's bar is fine, but
   bars of slimes right at the walker's feet are very large. If `ctx.view === 'explore'`, a distance clamp like (1).
3. **Terrain ring silhouette (env/terrain.js), optional.** From eye level the land ring ends ~1000 units out. Walk mode
   adds a sky dome (`render3d/explore/sky.js`) whose bottom band is exactly the theme haze up to the elevation of the
   highest ridges, so the ring's outer edge melts into it on every map I checked (sprout, frostbite, caldera,
   cavern, cove, skyreach). If you ever raise `terrain.north` above ~290 or shorten `EXT`, the cut edge may show
   against the sky: either keep `EXT.n` ≥ 3 × the tallest ridge, or fade terrain haze by distance from the camera when
   `ctx.view === 'explore'`.
4. **Level badges.** In Walk mode the core hides the level plates every frame (as the cinematic camera does): at 30 × 20
   world units they float 1.4 m wide over a tower beside you. If you want them back at eye level, draw them at a
   screen-constant size when `ctx.view === 'explore'` and remove the line in `index.js` `draw()` that hides them.
5. **Near-camera fade (towers.js / props), nice to have.** The follow camera is kept out of every tower's core
   (1.15 × TOWER_R) and out of big scenery, but a Mk V crown that overhangs its footprint can still fill a corner of the
   frame when the player hugs a tower. If `ctx.view === 'explore'`, a screen-door (dithered) fade of tower and prop
   fragments closer than ~30 world units to `ctx.camera.position` would hide it cleanly.
6. **`www/assets/models/manifest.json`**: I ran `node tools/gen-manifest.mjs` after exporting
   `avatar/warden.glb` (it lists every GLB on disk, so it is safe to re-run; just do not hand-edit the avatar line away).

### balance
1. **save.js — default setting.** Please add `view: 'top'` to `settings` in `defaultProfile()`. Code treats a missing
   value as `'top'`, so this is only for clarity.
2. **hud.js — placement hint (optional).** `markPlacing()` shows "Tap the field to build…" in the shop. In Walk mode the
   ghost stands in front of the walker; better text when `this.app.explore?.on` is true:
   `'Press E or click to build in front of you. Esc to cancel.'` (touch: `'Tap to build in front of you. Tap the card again to cancel.'`).
3. **menus.js — settings (optional).** A segmented control under Graphics: `View: Top-down | Walk`, calling
   `app.explore ? app.explore.set(v) : (app.profile.settings.view = v, app.save())`. The HUD button and the V key
   already cover this; the setting just makes it discoverable from the pause menu.

### integrator
* New runtime files: `www/src/ui/explore.js`, `www/src/game/render3d/explore/{index,avatar,sky}.js`,
  `www/css/explore.css`, `www/assets/models/avatar/warden.glb`. I ran `node scripts/check-release.mjs --fix`.
* `www/index.html`: one added line, the `css/explore.css` link.
* `tools/blender/avatar.py` builds the avatar (needs `pip install bpy`); then `node tools/optimize-models.mjs avatar/warden.glb`
  and `node tools/gen-manifest.mjs`. `tools/build-models.sh` (visuals/integrator) could call it too.
* docs (ARCHITECTURE.md / ASSETS.md / README controls) are yours; the module headers of the files above describe
  everything (controls, state object, camera, collision).

## What Walk mode is (for the docs)
* `Renderer3D.setView('top' | 'explore', state)`; `exploreSpot()`, `exploreFacing()`; `ctx.view`. Top view is
  unchanged (same fit, FOV 20°, near 50); the title screen's `setCinematic` overrides either view and restores it.
* Walker state (owned by `ui/explore.js`, survives graphics changes and trips to the top view):
  `{ x, y, heading, yaw, pitch, dist, visited, face, input: { fwd, side, run, lookX, lookY, zoom } }`.
* Controls: WASD/arrows (camera-relative), Shift run, drag (either button) to look, wheel zoom, E/Enter build at the
  ghost or select/close the tower you face, click a tower to select, Esc as before, V or the top-bar button to switch.
  Touch: thumb stick bottom-left (push to the rim to run), drag elsewhere to look, tap to build or select.
* Collision: towers (0.85 × TOWER_R + 7), `game.blockers`, the portal piers and the gatehouse; clamped to the field
  plus 36 px. Slimes pass through. The camera is cast against the same obstacles and the terrain, cranes up over
  anything tall right behind the walker, and hides the figure if it is ever pushed inside it.
* The walker moves in real time: the same pace at 3× game speed, and it can scout while the game is paused.
