# Slimefall TD 2.2 — shared plan for the agents working in parallel

Branch `v2.2-jump-polish`, one working tree, several agents at once. This file is the only coordination between
you. Also read `docs/OVERHAUL_CONTRACT.md` §3–§6 (coordinates, fx event queue, renderer and model contracts),
`docs/ARCHITECTURE.md`, `docs/ASSETS.md`, `docs/BALANCING.md` and `docs/V21_PLAN.md` (how 2.1 was split).

## What the owner asked for (his words, lightly edited)

1. "Spend the rest of the time debugging … then debug every single file."
2. "Add the jump feature with all the platforms you have" (Walk mode: jump, and land on things you can stand on);
   "it might be laggy — make it game-ready, professional."
3. "Different music and powerful sound effects — make it realistic."
4. "Make a Paragon for each tower, with sacrifice and XP points."
5. "One tower that summons an eye-like figure and does insane damage — BUT make it balanced, with powerful slimes."
   (He named a creature from a published novel series. We do not reproduce someone else's creature: build an
   **original** eye-like cosmic sentinel of our own design — no names, terms or signature traits from that series.)
6. "A Temple Mk — a red tower for the temple — that supports each yellow (Sun God) temple."
7. "Use ideas from Cube Defense and TDS (Tower Defense Simulator) on Roblox to make cool tower design."
   Take the *qualities* those games are liked for — bold, instantly readable silhouettes; chunky mechanical parts that
   visibly move; strong team colours and glowing accents; satisfying upgrade transformations; clear roles (farms,
   commanders/buffers, DPS, anti-air, slow/control). Never copy a specific tower, name, model or art from them.

Standing preferences: no "AI slop" (every shape has a purpose; realistic proportions and materials); music must be
real recorded/composed work with a verified licence, never generated; the game stays playable on GitHub Pages.

## Hard rules
1. Only edit files you own (table below). Requests for other owners go in `docs/handoff/v22-<your-name>.md`.
2. No git commands that change state. Reading is fine.
3. No new npm dependencies; no runtime network loads; everything works offline from `www/`.
4. `npm test` passes when you finish (balance bots + siege drill + release check). After adding runtime files run
   `node scripts/check-release.mjs --fix` (regenerates the offline list in `www/sw.js`).
5. 2 shared CPU cores, software WebGL (a screenshot takes 15–60 s). Batch checks. Use your own `/tmp/<name>/`.
   Tools: `tools/shot.mjs` + `tools/harness.html` / `tools/preview.html` (contract §5–§6); Playwright UI scripts that
   drive the real game: `/tmp/balance/qa/qa1.mjs … qa6.mjs` (+ `lib.mjs`), `/tmp/explore/x1.mjs … x4.mjs`.
6. Save work to files as you go (usage limits have interrupted agents mid-task before).
7. **Debug every file you own**: read each one top to bottom looking for real defects (wrong maths, state not reset,
   leaks, NaN paths, dead code, races, missing cleanup, mobile/touch issues) and fix them. List what you found.
8. Finish with an honest report: what you built, files touched, what you verified and how, what is unfinished.

## Ownership

| Agent | Owns |
|---|---|
| **gameplay** | `www/src/data/**`, `www/src/config.js`, `www/src/game/systems/**`, `www/src/game/game.js`, `www/src/game/decor.js`, `www/src/game/path.js`, `www/src/game/particles.js`, `www/src/save.js`, `www/src/util.js`, `www/src/ui/**` except `ui/explore.js`, `www/css/style.css`, `www/css/game.css`, `www/css/title.css`, `scripts/**`, `docs/BALANCING.md`, `CHANGELOG.md` |
| **art** | `www/src/game/render.js`, `www/src/game/render2d/**`, `www/src/game/renderer.js`, `www/src/game/render3d/{towers,assets,fx,post,env,enemies}.js` + their folders, `tools/blender/**` except `avatar.py`, `tools/*.mjs`, `tools/*.html`, `www/assets/models/**` except `avatar/`, `www/assets/sprites/**`, `docs/ASSETS.md` |
| **walk** | `www/src/main.js`, `www/src/ui/explore.js`, `www/src/game/render3d/index.js`, `www/src/game/render3d/explore/**`, `www/css/explore.css`, `tools/blender/avatar.py`, `www/assets/models/avatar/**`, `electron/**`, `capacitor.config.json` |
| **audio** | `www/src/audio.js`, `www/assets/music/**`, `www/assets/sfx/**`, `CREDITS.md` |
| integrator | everything else (`README.md`, `docs/ARCHITECTURE.md`, `package.json`, `.github/**`, `www/index.html`, `www/sw.js` via `--fix`), merging |

## Contracts between you

### Paragons (gameplay designs and builds the system; art draws them)
* Every roster tower (the 30 three-path towers) gets a Paragon: a sixth, ultimate form. Siege towers, the Sun God
  Temple and the new towers below may get one too if it makes design sense (gameplay decides; document it).
* Requirements (exact numbers are gameplay's call, documented in `docs/BALANCING.md`): the tower has a tier-5
  upgrade; the player pays cash, **sacrifices** other towers of the same type on the map (their tiers and spend add
  to the Paragon's power), and spends **XP points**. XP points: a resource earned by towers from pops/damage
  (per-tower XP and/or a per-game pool — gameplay designs it; show it in the tower panel). The result has a
  **degree** (e.g. 1–100) that scales its stats.
* Ascension is an explicit, confirmed action in the tower panel (like the temple's offering), listing what will be
  consumed. Offered towers emit the existing `sacrifice` fx event (`{ type:'sacrifice', x, y, tx, ty, value, color, def, vis, id }`).
* Sim state for renderers: `t.paragon` = degree (0 = not a paragon), and **`t.vis = 6`** for a paragon. One-shot fx
  event on ascension: `{ type: 'paragon', x, y, degree, color, def }` (marked "must"). Each Paragon gets a signature
  attack/ability; any new carrier fields go in the gameplay handoff early.

### The Watcher (original eye-like summoner) and the Crimson Sanctum
* **Watcher Spire** — id `watcher`, category `summon` (or `siege` if it fits better), one path or three (gameplay's
  call). It opens a rift and summons **the Watcher**: an original floating cosmic eye sentinel (art designs it —
  our own creature: e.g. a great iris ringed by rotating stone/obsidian plates and trailing tendrils of light),
  which hovers over the road and fires devastating gaze beams for a limited time. "Insane damage" — the highest
  burst in the game while active — but balanced by cost, cooldown and duration, and by stronger slimes.
  Sim: the summoned entity lives in `game.minions` (or a new `game.summons` array — gameplay decides and documents
  it) with `{ kind: 'watcher', x, y, alt, life, max, a /* gaze angle */, charge /* 0..1 */, target }`; its beams use
  `game.beams` with `kind: 'gaze'`; summon/expire fx events `{ type: 'summon', x, y, kind, r }` / `{ type: 'unsummon', … }`.
* **Crimson Sanctum** — id `sanctum`, the red temple (`#c8102e` crimson with gold): a support tower that empowers
  every Sun God Temple in its aura (e.g. Radiance cap and gain, beam damage, offering efficiency) and does little on
  its own. Stacking rules documented. Sim exposes `t.links = [templeId, …]` so renderers can draw the bond
  (a red-gold ley line from sanctum to temple).

### Stronger slimes
Gameplay rebalances so the new power (paragons, Watcher) is matched: tougher late waves, new or upgraded slime
threats if needed, bosses that remain real fights. Use `scripts/audit.mjs` and the competent bot (`simulate.mjs --pro`).

### Walk mode: jump and standing on things
* Space (keyboard), a jump button (touch), A/Cross (gamepad via the Gamepad API — add full gamepad support for
  Walk mode: left stick move, right stick look, triggers/bumpers zoom, buttons build/select/jump/toggle view).
* Real vertical physics: gravity, jump arc, coyote time, jump buffering, landing squash on the avatar, fall into
  place. The player can land on and walk across **platforms**: tower plinths/bases (a tower's footprint top),
  big rocks and scenery blockers, the portal and gate structures, terrain height (`ctx.env.heightAt`). Each
  obstacle gets a standable top height; walking into a low top lets you step up (small step height), a high one is
  a wall unless you jump onto it. Camera follows height smoothly.
* Performance ("it might be laggy"): profile the real game in Walk and top view with many slimes and towers, find
  the hot spots (CPU per frame in each layer, draw calls, shadow cost at eye level, post-processing resolution,
  pixel ratio) and fix them — an adaptive quality governor (drop pixel ratio / shadows / post when frame time is
  high, restore when headroom returns) is expected. Requests for other owners' files go via the handoff.
