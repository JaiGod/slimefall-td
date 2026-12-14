# Handoff — progression-ui

Status: complete. `npm test` passes; the game was driven end to end in headless Chrome at 1280×720 and 844×390 with no console errors.

## New runtime files (add to the offline cache list in `www/sw.js`)

- `www/css/game.css` (in-game HUD styles; linked from `www/index.html` after `css/style.css`)
- `www/src/ui/towerpanel.js` (selected-tower panel + shared tower read-outs)
- `www/src/ui/waveinfo.js` (wave card, scouting sheet, damage meter)
- `www/src/ui/rewards.js` (daily login calendar, end-of-game summary)

## New profile fields (schema 3 → 4, migration `MIGRATIONS[3]` in `save.js`)

| field | shape | meaning |
|---|---|---|
| `login` | `{ last, day, streak, best, total }` | daily login calendar: last claim (`dayKey`), next slot 0..6, consecutive claims |
| `towerStats` | `{ [towerId]: { built, dmg } }` | lifetime builds and damage per tower type |
| `records` | `{ wave: { [mode]: n } }` | furthest wave per game mode |
| `lastGame` | `{ at, mapId, map, diff, mode, wave, won, sec, pops, perfect, bestStreak, dmg: [{ id, name, emoji, color, dmg, pops, n }] }` or `null` | summary of the last finished/abandoned game |
| `settings.dpsMeter` | boolean (optional) | damage meter open/closed; unset = open on tall screens only |

New `stats` keys: `perfectWaves`, `bestStreak`, `siegeBuilt`, `masteryBest`, `loginStreak`, `games`, `dmgDealt`, `playSec`.
`settings.gfx` (`'3d' | '3d-low' | '2d'`) and `settings.dmgNumbers` already existed in the defaults; both now have UI (Settings and the pause menu).

## New events and game fields

- `game.emit('waveReward', { wave, base, perfect, streak, streakBonus, total, gems, xp, isPerfect, boss, elite })` — at wave end, before `waveEnd`. Cash amounts are what reached the wallet.
- `game.fx.push({ type: 'reward', x, y, text, color, icon })` — wave bonus, PERFECT and gem drip at the gate; farm income at each farm.
- Game fields written lazily by my systems/UI (not in the constructor, which I do not own): `game.waveLeak0`, `game.perfectStreak`, `game.dmgBank` (damage of sold/fused towers), `game.recorded`; session keys `xp`, `perfectWaves`, `bestStreak`, `siegeBuilt`, `built`.
- New methods on Game (systems/waves.js, systems/economy.js): `waveOpts()`, `previewWave(n)`, `waveReward()`, `masteryDiscount(id)`; `price(base, x, y, id?)` takes an optional tower id.
- `App.setGfx(mode)` rebuilds the renderer mid-game; `Hud.setRenderer(r)` swaps in a fresh `<canvas id="field">`.

## Balance

Wave bonus is the old `100 + wave` clear bonus, +25% when nothing leaked, +5% per further consecutive perfect wave (cap +50%).
Over a 60-wave normal game the bot received about 13k from wave bonuses (old rule: 7.8k) out of 85–100k total income. Gems: +5 boss wave, +2 elite, +1 every 10th wave.
Mastery (profile-based) does not affect `npm test`, which runs without a profile.

## Requests for other owners

1. **sim-combat — `www/src/game/systems/upgrades.js`, `upgradeInfo`**: pass the tower id to `price` so the mastery discount also applies to upgrades: `this.price(up.cost, t.x, t.y, t.def.id)`. Until then the perk is build cost only, and the UI says "Build cost −N%" accordingly (change the wording in `ui/towerpanel.js` `masteryRow` and `ui/menus.js` `towerDetail` if you apply this).
2. **integrator — `www/src/game/systems/checkpoint.js`**: add `perfectStreak` to `serialize()`/`restore()` so "Continue" keeps the perfect-wave streak (it currently restarts at 0).
3. **integrator — `www/src/game/render3d/index.js`, `dispose()`**: call `this.gl.forceContextLoss()` before `this.gl.dispose()`. Switching graphics mode creates a new WebGL context each time; browsers cap live contexts at about 16.
4. **integrator — `www/src/game/game.js`, `freshSession()`**: optionally declare `xp: 0, perfectWaves: 0, bestStreak: 0, siegeBuilt: 0, built: {}` (they are created lazily today, which works).
5. **fx**: the `reward` events above are emitted from the sim; `settings.dmgNumbers === false` should hide damage numbers (the toggle exists, the renderer has to honour it).
6. **integrator — README/store text**: `index.html` meta description still says "28 towers".

## Known gaps

- Hud "send next wave early" (existing behaviour) skips the skipped wave's end bonus, as before.
- sim-combat's UI requests are applied in `ui/towerpanel.js` (kind labels, targeting for `siegebeam`/`vortex`/`global`, Mk II–V upgrade titles, rate wording for Inferno and Void, negative behemoth bonus).
- Banned shop cards are disabled buttons, so they show no tooltip.
