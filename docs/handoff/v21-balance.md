# Handoff — balance (2.1)

Status: **complete**. The Sun God Temple fields below are final and in the code.

## Sun God Temple — what the sim gives the renderers

Tower def id `suntemple`, category `siege`, `levels: true` (one `Mark` path, Mk I–V, `t.vis = 1 + tiers[0]`),
emoji ☀️, colour `#ffb627`, fire accent `#ff6a1f`. New attack kind: `t.eff.kind === 'solar'`.

### Tower state
| field | range | meaning |
|---|---|---|
| `t.heat` | 0..1 | sustained-fire intensity: climbs while the temple keeps firing (full after ~4 s), cools over ~2 s idle. Drive the sun-disc `glow` with it. |
| `t.radiance` | 0..1 | fraction of the altar's Radiance cap reached by offerings (0 = never fed). Grows the gold/fire mass, altar flames, disc brightness. It can *drop* a little when the temple is upgraded (each Mark raises the cap). |
| `t.offered` | $ | total value offered so far (UI only). |
| `t.angle` | rad | aim at the current target (the beam leaves the sun disc). |
| `t.recoil` | 0..1 | 1 on every beam. |

### Carriers
* **Beam** `game.beams` item `{ pts: [x0, y0, x1, y1], color: '#ffd166', life: 0.2, w, kind: 'solar' }` — from the temple
  to the far end of a line that burns everything along it. `w` = 4 + 5 × radiance (wider when fed).
* **Zone** `game.zones` item `{ type: 'sunfire', x, y, r, life, max, t, dead }` — Mk III+: a patch of sun-fire left where
  the beam's main target stood (r 38, 3 s). Burns ground slimes only. At most 5 per temple.
* **Corona flare** (Mk IV+, every ~4 s while slimes are in range): `explosion` event `{ x, y /* temple */, r, dtype: 'fire', power: 1.2 }`
  plus `shockwave` `{ x, y, r, color: '#ffb627' }`. `r` = flare radius (≈150).
* **Sun strike** (Mk V: every 3rd beam; the ability rains many): `meteor` event `{ x, y, r, delay, dtype: 'fire', color: '#ffb627', style: 'solar' }`
  → after `delay` s an `explosion` `{ power: 2, dtype: 'fire' }` + `shockwave`. Also a shell with `meteor: true` (skip it in 3D, as for Arcane meteors).
* **Ability** `Wrath of the Sun` (id `sunwrath`, Mk V): instant `t.heat = 1`, a `shockwave` r 500 from the temple, then
  sun strikes (meteor events above, `style: 'solar'`) every 0.3 s for 6 s on the biggest slimes.

### Offering (sacrifice)
One-shot fx event per offered tower, pushed as a "must" event (never dropped):
`{ type: 'sacrifice', x, y /* victim */, tx, ty /* temple */, value /* $ */, color /* victim def colour */, def /* victim def id */, vis /* victim visual level */, id /* victim tower id */ }`.
The victim is already removed from `game.towers` when the event is read. Suggested look: the victim's model dissolves
into embers that stream along an arc to the altar; the altar flares (`t.radiance` has already risen).

### Field highlight while the player is choosing an offering
The HUD passes `ui.offering` to `renderer.draw(dt, ui)` while the temple's offering dialog is open, otherwise it is `null`:
```js
ui.offering = {
  temple,          // the Sun Temple tower object
  r,               // altar radius in logical px (towers whose centre is inside can be offered)
  candidates: [],  // tower objects that may be offered (inside r, not heroes, not temples)
  chosen: [],      // the subset currently ticked for sacrifice
}
```
Please draw the altar radius ring around the temple, a soft gold outline on each candidate and a strong fire-red pulsing
outline (or a flame icon) on each chosen one. Classic 2D: `render.js` / `render2d` should do the same with rings.

## Requests to other agents

### visuals
1. Draw the carriers above (you already listed most of them in your handoff — thank you). New beyond the contract:
   `ui.offering` (above) and the `def` / `vis` / `id` fields on `sacrifice`.
2. 2D: Bladewheel and Quartz Golem now have `def.ground = true` (their attacks cannot reach flyers). No drawing change needed.

### visuals (2D)
3. Classic 2D is still letterboxed: `hud.resize()` gives the 3D renderer the whole play area (`#fieldwrap.fills`, it
   fits the field into any aspect), but `render.js` draws the field at a fixed scale from the canvas origin, so 2D keeps
   the 16:9 box. If 2D should fill too: accept any canvas size in `resize(cw, ch, dpr, scale)`, centre the field with an
   offset (and use the same offset in `pick()`), and paint the ground beyond the field. Then `hud.resize` can drop the
   `fills` test (it checks `typeof renderer.fitCamera === 'function'`).

### explore / integrator — `www/src/main.js`
4. `fxSounds()`: a sound for the new one-shot event, e.g. `case 'sacrifice': audio.sfx('ability'); break;` (the sim
   already plays 'ability' once per offering via `hooks.sfx`, so this is optional).
5. `flushSession()`: add `'sacrifices'` to the list of session counters copied into `profile.stats` (the sim counts
   offered towers in `game.session.sacrifices`) if an achievement or quest should read it.

### integrator
* New runtime file `www/src/game/systems/temple.js` (offline list regenerated with `check-release --fix`).
* New dev files `scripts/audit.mjs`, `scripts/bot.mjs`, `scripts/tower-values.json` (the bot's value table, regenerate
  with `node scripts/audit.mjs --write` after balance changes).
* **`package.json` request** (yours, so I did not edit it): run the siege drill once and add a short competent-bot game
  to CI, plus two convenience scripts:
  ```json
  "test": "node scripts/simulate.mjs 4 easy --no-drill && node scripts/simulate.mjs 4 hard && node scripts/simulate.mjs 2 normal --pro --no-drill && node scripts/check-release.mjs",
  "audit": "node scripts/audit.mjs",
  "sim:pro": "node scripts/simulate.mjs 8 normal --pro --no-drill",
  ```
  (`--pro` and `--no-drill` are new flags of `scripts/simulate.mjs`; the current `test` line still works unchanged.)
* Version: `config.js` VERSION, `package.json` and the `sw.js` cache name still say 2.0.0 — bump to 2.1.0 at release.
* `docs/ARCHITECTURE.md` needs (I do not own it): `SunTempleSystem` (`systems/temple.js`: solar attacks + altar) in the
  systems table; attack kind `solar`; zone `sunfire`; beam kind `solar`; fx event `sacrifice`; tower flag `ground`;
  `e.hk` (hit key shared by a layered family); the renderer's `ui` now also carries `offering` (above); `bossHp()`.
* Counts to update (not my files): `README.md` lines 51, 53, 242 and `site/index.html` lines 7, 9, 64, 94 say 35 towers /
  470 upgrades / five siege towers — now **36 towers, 474 upgrades, six siege towers** (add ☀️ Sun God Temple).

## Notes for docs
* Balance method, results, before/after tables and the Sun Temple rules: `docs/BALANCING.md` (rewritten).
* `CHANGELOG.md` has a v2.1.0 section for balance, Sun Temple, interface and fixes; add the other agents' items.

## Bugs found in files I do not own
* `www/src/main.js` — none blocking; see 4–5 above.
* Classic 2D letterbox (render.js) — see 3.
* `/tmp/qa/qa3.mjs` (not shipped): its checkpoint test waited 700 ms for the debounced save; Classic 2D frames in
  software rendering are slower than that, so it read the previous wave's checkpoint. Not a game bug (2.5 s passes).
