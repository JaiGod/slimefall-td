# Handoff — enemies

## New enemy ids (data/enemies.js; all data-driven, interpreted by systems/enemies.js)

| id | Name | Unlock | Behaviour |
|---|---|---|---|
| `dart` | Dartling | 12 | Very fast (215 px/s), 1 HP, no children. Projectiles without homing tend to miss it. |
| `wisp` | Wisp | 17 | **Flying**: straight air lane spawn → exit, ignores the road. |
| `aegis` | Aegis | 23 | **Shielded**: energy shield in front of HP, recharges after 3 s without damage; energy damage drains it 2×; burn/poison ticks bypass it. |
| `mossback` | Mossback | 29 | **Regenerating tank**: heals 6% max HP per second unless a damage-over-time effect is on it. |
| `blink` | Flicker | 33 | **Blinker**: a single hit ≥ 15% of max HP teleports it 110 px forward (3 s cooldown). Cannot blink while stunned. |
| `necro` | Gravecaller | 37 | **Summoner**: raises 2 small slimes behind itself every 4.5 s, 7 times at most. Stun pauses casting. |
| `gasbag` | Gasbag | 47 | **Flying behemoth** (`big`): slow, 260 HP, bursts into 4 Wisps. |

Every one has a `tip` string. Data fields: `fly`, `alt`, `shield`, `heal`, `summon {every,n,max}`, `blink {frac,dist,cd}`,
`squad {cost,gap,max,intro}`. Exports added: `SHIELD`, `SPECIALISTS`, `summonType(wave)`.

Waves: specialists are never budget filler. `genWave` fields them as squads from a separate RNG stream (the core
layered waves are bit-identical to before), subtracts their cost from the budget, and guarantees a small introduction
on each unlock wave. `wave.intro` = type id introduced this wave (or null). Boss waves get no squads. Each specialist
carries a `cash` bounty equal to the pops its squad displaces, so income per wave is unchanged.

## New enemy fields

`alt` (px above ground, 0 for ground slimes) · `big` (see below) · `shield`, `shieldMax`, `shieldCd` ·
`shieldFx` (s, >0 while the bubble ripples) · `shieldBreakT` (s, >0 just after the shield broke) · `healing` (bool, Mossback is
regrowing right now) · `blinkT` (cooldown), `blinkFx` (s, just arrived from a blink) · `casts`, `castT` (s, Gravecaller is mid-cast) ·
`bornT` (set on summoned slimes; renderers grow them in) · `flags.summoned`.

`game.airPaths` — `Path[]`, one air lane per road with the same index, built lazily by `game.airLanes()`. `pathOf(e)` returns it for
flyers. Lanes are straight spawn → exit; where that line would barely cross the field (Honeycomb Hills: spawn and exit on the same
edge) the lane doglegs through the field centre.

## FX events emitted

`leak {x, y, n, alt}` · `spawn {x, y, color, r}` · `teleport {x, y, x2, y2, color, r}` · `shieldhit {x, y, r, alt}` (rate-limited to one
per slime per ~0.15 s) · `shieldbreak {x, y, r, alt}`. `alt` is extra (height of the slime; 0 on the ground).

## Behaviour change to know about: `e.big` is now actually set

The contract lists `e.big`, and combat/abilities/attacks read it, but `spawnEnemy` never set it (it has been undefined since before the
split). It is now `true` for every `def.big` type, bosses included. Effect: behemoths resist slow/stun/knockback as the code always
intended, and "+% vs behemoths" (`s.boss`, `G.boss`) now works. Measured alone on the bot: Easy and Hard unchanged, Normal one map
of eight changes from a win to a loss at 40.

## Requests for other owners

* **progression-ui** `www/src/ui/menus.js` (Almanac, slimes tab): show `e.tip` when present, and a trait line for
  `e.fly` (Flying), `e.shield` (Shielded), `e.heal` (Regenerates), `e.summon` (Summoner), `e.blink` (Blinks). New types deliberately do not
  use `ai`, so the existing `🧠` lookup never prints "undefined". The wave preview / wave-start banner can use `wave.intro` +
  `ENEMIES[wave.intro].tip` to announce a new slime.
* **sim-combat** `scripts/simulate.mjs`: the bot only builds beside roads. Sampling `g.airLanes()` in `spot()` now and then would let it
  answer flyers the way a player does. Not required — the numbers below are with the unchanged bot.
* **sim-combat** `systems/combat.js` `pop()`: children are spawned with the parent's `pi`/`d`, so a flyer's children must be flyers
  (true for `gasbag`). Nothing to change; just do not give a flyer ground children.
* **integrator** `www/src/game/render.js` (Classic 2D): optional — draw a ring when `e.shield > 0`, and offset flyers up by `e.alt` with a
  ground shadow. Without it they draw as ordinary slimes on their lane.

## 3D enemy layer (render3d/enemies.js)

New runtime files (add to `www/sw.js`):
`www/src/game/render3d/enemies/materials.js`, `www/src/game/render3d/enemies/geo.js`, `www/src/game/render3d/enemies/bosses.js`.
No GLBs: every enemy shape is built in code (instancing + a shared gel shader made Blender assets the wrong tool here), so
`tools/blender/enemies.py` and `www/assets/models/enemies/` were not created.

* Bodies: one instanced jelly-drop mesh (eyes baked in), a smoother one for behemoths, a translucent one for Phase slimes. Level of
  detail drops above 420 slimes; above 650 (or in `ctx.low`) real shadows give way to contact-shadow decals.
* Accessories are instanced per kind and cost a draw call only while that kind is on the field.
* Bosses are individual rigs: Hydra Bloom grows heads in pairs per phase, Chrono Slime's hourglass turns over before each time-skip
  and its clock runs faster per phase, the Abyss King stands on a void swirl and shows a violet shell while `e.half`.
* Shield bubbles are drawn here from `e.shield / shieldFx / shieldBreakT`; **fx** only needs to add sparks/shards on
  `shieldhit` / `shieldbreak` if wanted, not the bubble itself.
* Minions (`game.minions`) are instanced clockwork golems with HP bars.

Measured: `EnemyLayer.update` ≈ 0.64 ms for 553 slimes in headless Chrome (software GL machine, CPU side only).

## Balance (isolated A/B: git HEAD + only the three enemy sim files, unchanged bot)

| | Easy (4 maps, `npm test`) | Hard (4 maps, `npm test`) | Easy ×8 | Normal ×8 | Hard ×8 |
|---|---|---|---|---|---|
| before | 4/4 win, lives 166/200/200/200 | dies 20, 20, 40, 20 | 7/8 win | 4/8 win, avg wave 45.9 | avg wave 20.5 |
| after | 4/4 win, lives 187/200/200/200 | dies 20, 20, 40, 20 | 7/8 win | 5/8 win, avg wave 48.4 | avg wave 19.8 |
