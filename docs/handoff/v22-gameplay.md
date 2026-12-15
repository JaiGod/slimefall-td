# Handoff — gameplay (2.2)

Status: **complete** — everything below is in the code and exercised by `npm test` (siege drill incl. the Watcher Spire
and the Crimson Sanctum, the new Paragon drill) and by the headless-Chrome UI test (`/tmp/gameplay/qa-new.mjs`).

All coordinates are logical px (1280 × 720, +y down), as everywhere else.

---------------------------------------------------------------------------------------------------------------------
## 1. Paragons (`systems/paragon.js`, data in `data/paragons.js`)

Every one of the **30 roster towers** (the three-path towers) has a Paragon: a sixth, ultimate form.
**Siege towers, the Sun God Temple, the Watcher Spire and the Crimson Sanctum have no Paragon** (they already are
single-track ultimates; the temple has its own altar).

### Tower state (on the same tower object; the def does not change)
| field | type | meaning |
|---|---|---|
| `t.paragon` | int 0–100 | degree. **0 = not a Paragon.** |
| `t.vis` | 6 | visual level of a Paragon (1–5 as before otherwise) |
| `t.pdef` | object | the Paragon's data: `{ name, emoji, title, desc, sig: { type, … }, ability? }` (see `data/paragons.js`) |
| `t.ppow` | number | Paragon power (UI only) |
| `t.pxp` | number | XP points this tower has earned (every roster tower, not only Paragons) |
| `t.sigT` | number | seconds until the signature fires again (0..sig.every) — a "charge" read-out: `1 - t.sigT / t.pdef.sig.every` |
| `t.ppools` | int | open Paragon pools of this tower |
| `t.def.id` | | unchanged (`'pebble'` etc.): draw the Paragon variant of that model at `vis === 6` |

### fx events
* **Ascension** (must, one per ascension): `{ type: 'paragon', x, y, degree, color, def, id, name }`
  (`color` = the tower's def colour, `def` = def id, `id` = tower id, `name` = Paragon name).
  Also pushed when an existing Paragon is *empowered* (more sacrifices) — then with `empower: true`.
* **Sacrifice** — the existing event, unchanged: `{ type: 'sacrifice', x, y, tx, ty, value, color, def, vis, id }`, with
  `tx, ty` = the Paragon-to-be. One per consumed tower; the victim is already gone from `game.towers`. The 3D tower
  layer's dissolve already keys off this event, so victims dissolve today.
* **Signature** (one per firing): `{ type: 'paragonsig', x, y, def, id, sig, r, color, tx?, ty? }` — `sig` is one of
  `volley | nova | storm | lance | execute | pool | tide | vortex | carpet | army | rally | fling` (what fires, see
  §1.3); `x, y` = the tower, `r` = the effect radius, `tx, ty` = the main target point when there is one. The sim
  ALSO pushes the ordinary events for each effect (meteor, explosion, shockwave, beams), so the signature already reads
  without bespoke art — `paragonsig` is for an extra flourish (a model animation, a glyph, a flash).
* Paragon beams in `game.beams` use `kind: 'paragon'` (lance signature: `{ pts, color, life, w: 10, kind: 'paragon' }`).
* Paragon zones (`pool` signature) in `game.zones`: `{ type: 'paragonpool', x, y, r, life, max, t, color, dtype, dead }`.

### UI state while the player is choosing an ascension (`hud.ui.ascension`, passed in `renderer.draw(dt, ui)`)
```js
ui.ascension = {
  tower,            // the tier-5 tower being ascended (or the Paragon being empowered)
  candidates: [],   // towers that may be sacrificed: same type, same owner, not a Paragon — anywhere on the map
  chosen: [],       // the subset currently ticked
  degree,           // the degree the Paragon would reach with `chosen` (preview)
}
```
`null` otherwise. Please draw it like `ui.offering`: a gold ring on every candidate, a pulsing fire-red ring on each
chosen one, and (suggestion) a thin line from each chosen tower to `tower`. **No radius ring** (sacrifices may come
from anywhere on the map). Request to **art** (render.js + render3d/towers.js): draw `ui.ascension`.

### What art needs to make
* A `vis 6` Paragon form for each of the 30 roster models (or a generic "ascended" treatment over the vis-5 model:
  gold/white trim, a halo, scaled ×1.15 — your call). Names and fantasies are in `data/paragons.js` (`name`, `title`).
* The `paragon` ascension flourish and the `paragonsig` flourish.

---------------------------------------------------------------------------------------------------------------------
## 2. Watcher Spire and the Watcher

Tower def id **`watcher`**, category **`summon`**, `levels: true` (one `Mark` path, Mk I–V, `t.vis = 1 + tiers[0]`),
colour **`#7f5cff`** (violet iris) with a cyan accent `#6ff3ff`. Attack kind `t.eff.kind === 'watcher'`.
The spire itself does not attack: it charges a rift, then summons the Watcher, which hovers over the road for a few
seconds and fires gaze beams; then the rift recharges.

### Spire state
| field | range | meaning |
|---|---|---|
| `t.heat` | 0..1 | rift charge (1 = ready to summon). While the Watcher is out it shows the Watcher's remaining life instead. |
| `t.summon` | object/null | the active Watcher (same object as in `game.summons`), or null |
| `t.angle` | rad | towards the Watcher while it is out |

### The Watcher — `game.summons` (new array, drawn by the renderers; empty most of the time)
```js
{ kind: 'watcher', id, t /* the spire */, x, y, alt /* px above the ground, ≈ 70 */, r /* body radius, 22–34 by Mark */,
  life, max /* seconds left / total */, a /* gaze angle, rad, logical space */, charge /* 0..1 next gaze */,
  target /* enemy or null */, state /* 'rise' (first 0.6 s) | 'watch' | 'fade' (last 0.6 s) */, mk /* 1..5 */ }
```
It is our own creature (no names, terms or traits from any published series): a great iris ringed by rotating
obsidian plates, trailing tendrils of light. `charge` → the iris brightening before each gaze; `state` → open/close.

### Carriers and events
* **Gaze beam** — `game.beams` item `{ pts: [x0, y0, x1, y1], color: '#b69cff', life: 0.3, w, kind: 'gaze', alt }`:
  from the eye (`x0, y0` at height `alt`) to the far end of the line it burns (ground level). `w` 6–12 by Mark.
  Mk III+ also splits: extra thinner gaze beams to secondary targets (same kind, `w` × 0.5).
* **Summon** (must): `{ type: 'summon', x, y, kind: 'watcher', r, id }` — the rift opens (x, y = where the Watcher appears).
* **Unsummon** (must): `{ type: 'unsummon', x, y, kind: 'watcher', r, id }` — it closes its eye and folds away
  (also when Hollowmaws drain it, see §4).
* Mk IV+ gaze impact: an `explosion` event `{ r, dtype: 'magic', power: 1.4 }` at the target.

### Rules (balance in docs/BALANCING.md)
* Targets: prefers bosses, then behemoths, then elites (fortified), then the strongest; within `range × 1.25` of the
  spire. Hits **flyers** at full damage (it floats). Sees **Phase** slimes from Mk II. Gaze is magic damage that
  drains **shields** twice as fast (like energy). 
* A stunned spire (Disruptor EMP, Chrono warp) freezes the Watcher's charge for as long as the stun lasts. Bosses take 70% (`WATCHER.bossX` in config.js).

---------------------------------------------------------------------------------------------------------------------
## 3. Crimson Sanctum

Tower def id **`sanctum`**, category **`siege`** (beside the temple in the shop), `levels: true` (Mk I–V),
colour **`#c8102e`** crimson with gold `#e8b84a`. Kind `t.eff.kind === 'sanctum'`.
A support tower that empowers every Sun God Temple inside its aura; on its own it only throws a small ember bolt.

| field | meaning |
|---|---|
| `t.links` | `[templeId, …]` — ids of the Sun God Temples it empowers right now (refreshed every 0.5 s). Draw a red-gold ley line from the sanctum to each. |
| `t.eff.range` | aura radius (a temple whose centre is inside is linked) |
| temple `t.crimson` | 0..1 — how strongly that temple is empowered (0 = no sanctum). Suggest a crimson tint on the sun disc. |
| `t.angle`, `t.recoil` | its small ember bolt (a `laser` beam, colour `#ff3b4e`) |

Mk V ability **Blood Moon** (`id: 'bloodmoon'`): `shockwave` from the sanctum, and every linked temple gets
`temple.bloodT > 0` (seconds left) — its beam fires twice as fast and every beam calls a sun strike. Suggest the disc
turns crimson while `bloodT > 0`.

---------------------------------------------------------------------------------------------------------------------
## 4. New slimes

| id | name | what renderers may want | fields |
|---|---|---|---|
| `hollowmaw` | Hollowmaw | a dark, wide-mouthed slime; while it drains something `e.draining > 0` (seconds, suggest a dark tether from `e` to `e.drainTo` `{x, y}`) | `drain: { r, rate }` |
| `bulwark` | Bulwark | a squat armoured slime; when a hit is capped `e.capT > 0` (0.25 s: a flash/ward ripple) | `hitCap` (share of max HP one hit may remove), `armor` |

Both are ordinary ground slimes otherwise (layered, children, `tip`), fielded as specialist squads.

---------------------------------------------------------------------------------------------------------------------
## 5. Player commands — `game.cmd(type, args)` (for online play; `systems/commands.js`)

Every player action goes through one dispatcher with plain JSON arguments. The HUD and the tower panel only call
`game.cmd`. A network layer either sets `game.cmdRouter = (type, args) => …` (then the UI's commands go to it, and it
runs them on every peer at the agreed step with `game.exec(type, args)`), or calls `game.cmd` itself.
`game.cmdTypes` is the Set of types below (`net/commands.js` already reads it).

* Towers are named by **`id`**, which is now a **per-game counter** (`game.uid()`, starting at 1 for every new Game), so
  two peers that build the same game and replay the same commands at the same steps give every tower the same id.
  (Position refs, as `net/commands.js` uses today, also still work: towers never overlap.)
* `player` (optional, 0 or 1) = whose wallet pays. Without it: the tower's owner, or `game.activePlayer`.
* Commands depend only on game state and their arguments (no `Math.random`, no UI state); all randomness is `game.rng`.
* Return value: the new tower (place/hero/fuse), a count (offer/spawn), or `true`/`false`.

| type | args | notes |
|---|---|---|
| `place` | `{ id, x, y, player? }` | tower def id; also counts `session.built` / `siegeBuilt` |
| `hero` | `{ id, x, y, player? }` | hero id |
| `upgrade` | `{ tower, path: 0\|1\|2, player? }` | siege towers: path 0 |
| `sell` | `{ tower }` | |
| `target` | `{ tower, mode: 0..3 }` | `TARGET_MODES` index (first, last, strong, close) |
| `ability` | `{ tower, name }` | ability `name` as in `t.abilities` |
| `power` | `{ id, player? }` | consumable power (`POWERS`); the HUD decrements the profile's stock itself |
| `fuse` | `{ tower, player? }` | |
| `offer` | `{ tower /* temple */, victims: [id…] }` | Sun God Temple offering |
| `ascend` (alias `paragon`) | `{ tower, victims: [id…] }` | Paragon ascension / empowering (§1) |
| `wave` | `{}` | start the next wave |
| `next` | `{}` | send the next wave early |
| `auto` | `{ on: bool }` | auto-start waves (it changes the simulation, so it is a command) |
| `spawn` *(sandbox)* | `{ type, n, flags: { phase, regen, fortified } }` | |
| `setWave` *(sandbox)* | `{ wave }` | the next wave number |
| `clear` *(sandbox)* | `{}` | remove every slime |
| `cooldowns` *(sandbox)* | `{}` | reset every ability |
| `cash` *(sandbox)* | `{}` | no-op (sandbox wallets are unlimited) |

Game speed and pause stay local UI state (the lockstep layer decides how many steps run).

**Co-op sandbox:** `new Game({ mode: 'sandbox', coop: true, online: true, … })` gives two unlimited wallets
(`cash`, `cash2`); towers carry `owner` 0/1; with `cfg.online` the HUD hides the local P1/P2 wallet switch (the
net layer sets `game.activePlayer` to the local player instead).

---------------------------------------------------------------------------------------------------------------------
## Requests to other agents

### art
1. Watcher Spire model (`watcher`, Mk I–V) and the Watcher creature (summon entity above), the `gaze` beam, `summon` /
   `unsummon` events. 2D: the same in `render2d`.
2. Crimson Sanctum model (`sanctum`, Mk I–V), the ley lines from `t.links`, the crimson tint from `temple.crimson`.
3. Paragon `vis 6` forms, the `paragon` / `paragonsig` events, `ui.ascension` highlight (§1).
4. New slimes `hollowmaw`, `bulwark` (§4).
5. Classic 2D sprites: `tools/bake-sprites.mjs watcher sanctum` once the models exist.

### walk (`www/src/ui/explore.js`)
* Line ~297 (gamepad upgrade buttons) calls `this.game.upgrade(t, path)` directly. For online play please use
  `this.game.cmd('upgrade', { tower: t.id, path, player: this.game.activePlayer })` (same return value).

### walk (`www/src/main.js`)
* `flushSession()`: add `'paragons'`, `'summons'` to the list of session counters copied into `profile.stats` *(the
  tower panel already records the ascension achievements directly, so this is optional)*.
* `fxSounds()`: optional sounds for `paragon` (`audio.sfx('ability')` or a new one), `summon`, `unsummon`, `paragonsig`.

### audio
* Suggested new SFX names the sim will call through `hooks.sfx(name)`: `'paragon'` (ascension), `'summon'`,
  `'unsummon'`, `'gaze'` (each gaze beam). Unknown names are ignored, so add them whenever convenient.

### integrator
* New runtime files: `www/src/data/paragons.js`, `www/src/game/systems/paragon.js`, `www/src/game/systems/summons.js`
  (offline list: `node scripts/check-release.mjs --fix`).
* `docs/ARCHITECTURE.md`: systems table + `ParagonSystem`, `SummonSystem`; `game.summons`; beam kinds `gaze`,
  `paragon`; zone `paragonpool`; fx `paragon`, `paragonsig`, `summon`, `unsummon`; `ui.ascension`; attack kinds
  `watcher`, `sanctum`.
* Counts for README/site: 38 towers (30 roster + 6 siege + Watcher Spire + Crimson Sanctum), 30 Paragons.

---------------------------------------------------------------------------------------------------------------------
## Bugs / notes for other owners (found while testing)
* **art** — `ui.ascension`, `paragon` / `paragonsig` and the `paragon` beam are now drawn by both renderers (seen in the code at hand-off; my UI screenshots predate it).
* **walk** — `ui/explore.js` ~line 297 calls `game.upgrade` directly (see above); gamepad upgrades bypass online play.
* **integrator** — portrait (390 × 844) shows the existing "Rotate your device" screen in game, so the in-game
  Paragon / Watcher / Sanctum panels are landscape-only by design; the menus (Almanac Paragon box) work in portrait.
* **integrator** — `/tmp/balance/qa/qa1.mjs` expects 36 tower cards; there are 38 now.
