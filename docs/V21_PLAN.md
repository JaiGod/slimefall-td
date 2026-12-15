# Slimefall TD 2.1 — shared plan for the three agents working in parallel

Branch `v2.1-balance-explore`, one working tree, three agents at once. This file is the only coordination
between you. `docs/OVERHAUL_CONTRACT.md` (§3–§6) still describes coordinates, the fx event queue, the renderer
and the model contract — read it too. `docs/ARCHITECTURE.md` and `docs/ASSETS.md` describe the current code.

## What the owner asked for (his words, lightly edited)

> Some of the towers are too overpowered and the slimes are weak, as well as many bugs to be fixed; go through
> the code and fix any bugs and errors to balance out the fairness of the game for the players (playtest it).
> Make sure no bugs are there and that all modes (2D top-down and 3D) look high quality and NO AI slop.
> Add another mode where the player is able to move around in the environment (like Roblox instead of the BTD6
> version) and see the towers at large full scale (half to full to twice the size of the player or more), move
> through the map and see the slimes coming through — and each mode can be switched back.
> Add a Sun God Temple — the most powerful tower besides the black hole in the game — that sacrifices towers
> nearby, with just one upgrade path.

Standing preferences of the owner: no "AI slop" (every shape has a purpose; realistic proportions and
materials); never generated music; the game must stay playable on his GitHub Pages site.

## Hard rules

1. Only edit files you own (table below). Need something in another agent's file? Write the exact request in
   `docs/handoff/v21-<your-name>.md`; the integrator applies it.
2. No git commands that change state (no commit/add/stash/checkout/reset/restore/clean). Reading is fine.
3. No new npm dependencies, no runtime network loads; everything works offline from `www/`.
4. `npm test` must pass when you finish (balance bot + siege drill + data checks + release check).
   `node scripts/check-release.mjs --fix` regenerates the offline file list in `www/sw.js` after you add runtime files.
5. 2 shared CPU cores, software WebGL in headless Chrome (a screenshot takes 15–60 s). Batch your checks.
   Use your own `/tmp/<name>/` folder. `tools/shot.mjs` + `tools/harness.html` / `tools/preview.html` work as
   documented in the contract §5–§6; `/tmp/qa/*.mjs` are working Playwright scripts that drive the real game UI.
6. Save work to files as you go (usage limits have interrupted agents mid-task before).
7. Finish with an honest report: what you built, files touched, what you verified and how, what is unfinished.

## Ownership

| Agent | Owns |
|---|---|
| **balance** | `www/src/data/**`, `www/src/config.js`, `www/src/game/systems/**`, `www/src/game/game.js`, `www/src/save.js`, `www/src/ui/**` **except** `ui/explore.js`, `www/css/style.css`, `www/css/game.css`, `scripts/**`, `docs/BALANCING.md`, `CHANGELOG.md` |
| **explore** | `www/src/main.js`, `www/src/ui/explore.js` (new), `www/src/game/render3d/index.js`, `www/src/game/render3d/explore/**` (new), `www/css/explore.css` (new; add its `<link>` to `www/index.html` — only that line), `tools/blender/avatar.py` (new), `www/assets/models/avatar/**` |
| **visuals** | `www/src/game/render.js`, `www/src/game/render2d/**` (new), `www/src/game/render3d/{towers,assets,fx,post,env,enemies}.js` and their folders, `tools/blender/{sfkit,towers_*,props,enemies}.py`, `tools/*.mjs`, `tools/*.html`, `www/assets/models/**` except avatar, `www/assets/sprites/**` (new), `docs/ASSETS.md` |
| integrator | everything else (`www/sw.js` via `check-release --fix` is fine for anyone), merging |

## Contracts between you

### Sun God Temple (balance builds the gameplay, visuals builds the model + effects)
* id **`suntemple`**, name **Sun God Temple**, category `siege`, `levels: true`, ONE path of 4 upgrades (Mk II–V), emoji ☀️, colour `#ffb627` (gold) with `#ff6a1f` fire.
* Power: at Mk V it is the second-strongest tower in the game, below only the Void Annihilator at Mk V, at
  comparable total spend — and only when it has been fed. Unfed it is merely good.
* **Sacrifice**: the temple consumes friendly towers in its altar radius (not heroes, not other temples, never
  without the player's explicit confirmation in the UI). Each offering permanently empowers the temple
  ("Radiance" stacks) in proportion to the offered tower's value; the offered tower is removed (no sell refund).
  Exact rules (when sacrifice can happen — e.g. an "Offering" button on the temple's panel, or as the cost of
  each Mark upgrade — caps, diminishing returns) are balance's design call; document them in `docs/BALANCING.md`.
* Sim state for renderers: `t.radiance` (0..1, fraction of the cap reached) and `t.heat` (0..1 while firing).
  One-shot fx event on each offering: `{ type: 'sacrifice', x, y /* victim */, tx, ty /* temple */, value, color }`.
  Attacks use existing carriers where they fit (beams with `kind: 'solar'`, `explosion` events with `dtype: 'fire'`,
  `shockwave`, `meteor`-style sun strikes with `style: 'solar'`, zones `type: 'sunfire'` if needed). Any new carrier
  field is listed in `docs/handoff/v21-balance.md` early, so visuals can draw it.
* Model `www/assets/models/towers/suntemple.glb`: a stepped solar temple (think Mesoamerican / Egyptian sun
  temples: stepped platform, stair, sanctuary, obelisks, a sun disc), five levels growing in mass and gold,
  an altar slab where offerings burn; `glow` on the sun disc so it responds to `t.heat`; `pulse`/`spin` idle life.

### Explore mode ("walk mode")
* A third view of the same running game: the player walks an avatar around the battlefield in third person
  (WASD/arrows + mouse-drag or pointer-lock look on desktop; on-screen stick + drag-to-look on touch), camera
  behind the shoulder, world at true scale. The avatar is about 1.75 m tall in model metres, so towers
  (2–3.8 m) stand ~1–2× the player's height, slimes (r 9–16 units ≈ 0.4–0.7 m) are knee-to-waist high,
  behemoths and bosses tower over the player.
* The simulation is untouched; only the view and controls change. The 3D renderer gets a camera controller
  (`Renderer3D.setView('top' | 'explore')`); towers, enemies, fx and env layers draw as they already do.
* Switching: a clearly visible HUD button and the **V** key toggle between Top-down 3D and Walk; Classic 2D
  stays in Settings → Graphics. The choice persists in `profile.settings.view`. Switching never restarts or
  pauses the game unexpectedly.
* While walking, the player can still play: the shop places the selected tower at the spot in front of the
  avatar (ghost shown there), clicking a tower selects it (panel as usual), abilities work.
* Collision: the avatar cannot walk through towers or blocking scenery and stays inside the map; slimes do
  not hurt the player.

### 2D quality (visuals)
Classic 2D currently draws towers and scenery as emoji on discs, which reads as placeholder art. Make 2D a
handsome top-down view of the same game: e.g. sprites baked offline from the Blender models (top-down
orthographic renders per tower per level into `www/assets/sprites/`) and the same ground painter as 3D.
2D must keep working without WebGL.
