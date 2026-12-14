# sim-combat handoff

Status: **complete**. All names below are final and in the code.

## New tower `kind`s (`t.eff.kind`)

| kind | used by | meaning |
|---|---|---|
| `siegebeam` | `inferno` | sustained beam: locks a target, ticks damage every `rate` s, damage × (1 + `ramp` × `t.heat`). The tower aims (`t.angle`). |
| `vortex` | `void` | opens `blackhole` zones on the road within range; no direct attack. `t.angle` points at the newest hole; `rate` = seconds between holes. |

`arcane` is a `mortar`; `nexus` and `bastion` are `beam`s (bastion: `line: true, rail: true`) — existing kinds plus stat flags (listed in the header of `data/towers.js`).

## Tower state for renderers
- `t.heat` 0..1 — inferno: beam heat. bastion (`eff.rail`): capacitor charge, 0 right after a shot → 1 when ready. void: 1 while a singularity is open, fades after. Other towers: 0.
- `t.beamTo` — inferno only: `null`, or an array of 1–2 points `{ x, y, id, lance }` (objects are reused every step; do not keep references). `id` = enemy id. `lance: true` (Mk V) on point 0 means x,y is the far END of a piercing line, not the target.
- `t.meltT > 0` — Meltdown active (inferno); `t.tempestT > 0` — Tempest active (nexus); `t.holes`, `t.pools` — open singularities / molten pools.
- `def.aim` (new, optional) — default targeting mode of a new tower (`inferno` starts on `strong`).

## Attack carriers
- **Projectile `shape`s:** none new.
- **Shells:** new optional fields `color` (tower colour) and `meteor: true`. A shell with `meteor: true` is already announced by a `meteor` fx event — the 3D layer should draw the event and **skip that shell** (the shell exists so the Classic 2D renderer shows a falling star). Arcane shells: `sh.t.def.id === 'arcane'`.
- **Beam `kind`s:** `'rail'` (bastion slug, colour `#5fd7ff`, w 6, life 0.22; also the Orbital Strike column), `'arc'` (all lightning: tesla, chains, nexus forks in `#5fd7ff`, sky strikes), `'laser'` (non-lightning hitscan and line beams), `'void'` (tower → newly opened singularity). `'flame'` is not used.
- **Beam `sky: true`** (new): the strike comes down from the sky onto the LAST point (`pts[2], pts[3]`); the first point is only a 2D hint. Used by hawk/lance snipers, single-target nukes, nexus Storm Lord / Tempest strikes, Orbital Strike.
- **Zone `type`s** (`game.zones`, all have `x, y, r, life, max, t, dead`):
  - `blackhole` — `r` = crush core, plus `pullR` (pull radius), `pull` (px/s), `big` (true = Singularity ability, 2–3× size). Collapses when `life` hits 0; with Mk III+ that emits an `explosion` with `implode: true` + a `shockwave`.
  - `firepool` — molten slag on the road (inferno Mk IV+), `r` 34, 4 s; burns ground slimes only.
  - `staticfield` — nexus Mk IV+, centred on the tower, `r` follows range. Permanent: `life === max` always; `on: false` while the tower is stunned.
  - Zones of any other type are only aged (`life -= dt`) and removed at 0.
  - Zones tick from `updateDelayed()` (attacks.js) because `game.step` has no zone call; `updateZones` is guarded, so an explicit call in `step` is harmless.

## fx events (`game.fx`) — what is emitted, and extra fields
Budget per step (config.js `FX_CAP`): 60 total; hits 22 (crit/heavy/execute) + 10 (sampled), deaths 14, explosions 10, shockwaves 8, muzzles 10. "Must" events bypass the cap: meteors, level-ups, behemoth/boss deaths, meteor/implosion blasts, ability shockwaves. Measured worst case in the siege tests: 56 events in one step.

| type | fields (contract + extras) | notes |
|---|---|---|
| `hit` | `dmg, crit, dtype, big, kill` + `exec, dot, r, alt` | `big` = heavy hit (≥ 2% of a behemoth's max HP) → bigger number. `exec` = Event Horizon execution. `dot` = burn/poison tick. `r` = enemy radius, `alt` = height of a flyer (0 on the ground). Ordinary hits: 1 in 4; DoT ticks: 1 in 8 (plain counter, not the RNG). `dmg` is the raw hit, overkill included. |
| `explosion` | `r, dtype, power` + `implode` | `implode: true` = singularity collapse (draw it pulling inward). Meteors/orbital strikes: `power: 2`. |
| `shockwave` | `r, color` | AoE pulses, arcane Mk IV stagger ring, rail impacts, boss deaths (r 260), ability casts (r up to 900 = whole field). |
| `muzzle` | `a, dtype, id, power` + `def` | `id` = tower instance id (`t.id`), `def` = tower def id. Inferno emits one per new lock, not per tick. Void emits one per hole opened. |
| `death` | `r, color, big, boss, fly` + `alt` | `color` may be an `hsl()` string (rainbow slimes). |
| `meteor` | `r, delay` + `dtype, color, style` | `style: 'orbital'` = Bastion's Orbital Strike (a rod/column, colour `#5fd7ff`) instead of a rock. Emitted for arcane Mk V meteors, Meteor Storm, every existing "meteor" ability and the Meteor power. |
| `levelup` | `level, color` | on upgrade (`level` = new `t.vis`), hero level-up, fusion, and tower placement (`level: 1`). |

`game.shake`: explosions ≤ 5, crit on a behemoth 3, rail shot 2.8–4, implosion 7, meteor 11, Orbital Strike 14, boss death 16 (`SHAKE` in config.js). Ordinary hits never shake.

## Abilities (new ids in `systems/abilities.js`)
`meteorstorm` (Arcane · Meteor Storm), `tempest` (Nexus · Tempest), `meltdown` (Inferno · Meltdown), `orbital` (Bastion · Orbital Strike), `singularity` (Void · Singularity). `orbital` and `singularity` return `false` and keep the cooldown when there is no slime on the field.

## Requests for other owners
- **progression-ui (`ui/hud.js` / tower panel)**
  - `KIND_LABEL`: add `siegebeam: 'Sustained beam'`, `vortex: 'Singularity'`.
  - Targeting button: the kind list `['proj','beam','mortar','aoe']` should also include `siegebeam` and `vortex` (both use the target mode). Bastion at Mk V has `range >= 2000` and `!sniper`, so the existing `s.range < 2000 || s.sniper` test hides its button — use `|| s.global`.
  - Upgrade label: siege towers (`t.def.levels`) should read `Mk II`…`Mk V` (`['II','III','IV','V'][info.tier - 1]`) instead of `T1`…`T4`; only path 0 exists (`upgradeInfo(t, 1)` is `null`).
  - "Speed" stat is misleading for `siegebeam` (tick rate) and `vortex` (hole cooldown): suggest "Heat ×(1 + eff.ramp)" and "Singularity every {rate}s".
  - `eff.boss` can now be negative (arcane −35%, nexus −30%) if you show a behemoth-damage tag.
- **fx**: draw `blackhole` / `firepool` / `staticfield` zones, `t.beamTo` (scale with `t.heat`; `lance` point = line end), skip shells with `meteor: true`, honour beam `sky: true`.
- **integrator**
  - Classic 2D renderer (`game/render.js`) draws neither `game.zones` nor `t.beamTo`. The sim leaves 2D hints (a closing ring when a hole opens, a ring on collapse/pool, contact sparks for the forge), but a minimal circle per zone and a line per `beamTo` point there would make Inferno and Void readable in 2D.
  - Optional: call `this.updateZones(dt)` explicitly in `Game.step` after `updateDelayed` (currently chained from `updateDelayed`).
  - `README`/`ARCHITECTURE`: tower count is now 35 (30 roster + 5 siege); `towers.js` header still says "28 towers".
- **audio**: sim calls only existing sfx ids (`shoot`, `zap`, `boom`). Dedicated sounds could key off fx events instead: `meteor`, `explosion` with `implode`, `muzzle` with `def` in the siege ids.

No new runtime files were added.
