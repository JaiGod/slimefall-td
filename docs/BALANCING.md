# ⚖️ Balancing

All numbers live in `www/src/data/*` and `www/src/config.js`. **Never hard-code balance in engine code.**

## 💰 Economy
- Start cash: 🌱 850 · 🌼 700 · 🌵 650 · 💀 650 (+ research/relics).
- +$1 per layer popped (×0.5 after wave 50, ×0.2 after 85, ×0.1 after 100, to stop runaway late economies).
- End-of-wave bonus (`WAVE_REWARD` in `data/meta.js`): `100 + wave`, **+25% if nothing leaked** (a perfect wave), **+5% for each further perfect wave in a row** up to +50%. Halved by the "poor" modifier. Over a 60-wave Bloom game the bot earns about $13k this way out of $85–100k total.
- Gem and XP drips at wave end: +5 💎 on a boss wave, +2 on an elite wave, +1 every tenth wave; +4 XP for a perfect wave, +15 elite, +40 boss.
- Farms (`income`) pay at wave end; Honey Hive `bank` pays interest on banked cash (capped at $15k).
- Sell value: 70% (+ research).
- **Tower mastery** (lifetime pops with a tower type, kept in the profile): Apprentice 500 · Journeyman 2,500 · Adept 10,000 · Expert 40,000 · Master 120,000 · Grandmaster 350,000. Each rank takes 1% off that tower's build and upgrade prices (`MASTERY_DISCOUNT`), so at most 6%. The balance bot plays without a profile, so mastery never moves `npm test`.
- Daily login calendar (`LOGIN_REWARDS`): 25 💎 · Cash Drop · 40 💎 · Freeze Bomb + Life Potion · 60 💎 · a research point · relic chest + 100 💎. One missed day is forgiven; two restart the week.

## 🌊 Waves (`data/waves.js`)
- Waves 1–15 are handcrafted (tutorial curve).
- From 16 on: `budget(n)` RBE is split into 2–6 groups of unlocked layered types, with phase/regen/fortified/swift flags rolled by wave.
- **Specialists are never budget filler.** They arrive as squads drawn from a separate RNG stream (`squadsFor`), and what a squad costs is taken out of the wave's budget, so the difficulty curve stays where it was. Boss waves get no squads.
- Elite waves: wave % 10 === 5 after 20 (swift + fortified).
- Bosses every 20 waves; HP = `520 × (wave/20)^2.3 × bossRatio × difficulty`. A leaking boss costs `25 + 200 × remaining HP %` lives.
- Beyond wave 80, `endlessScale()` ramps HP and speed.

## 🤖 Balance simulator
```bash
node scripts/simulate.mjs 12 normal    # bot plays 12 maps
node scripts/simulate.mjs 20 easy
```
The bot buys random towers beside the road and follows sensible upgrade plans; once flyers are in the waves (wave 16 on) every fourth tower goes under an air lane instead, as a player would answer them. It is deliberately *worse* than a human. Results at 2.0.0 (`node scripts/simulate.mjs 8 <difficulty>`, eight maps from Sprout Meadow to The Core):

| Difficulty | Bot result (8 maps) | Target | Human feel |
|---|---|---|---|
| 🌱 Sprout | wins 8 of 8 | wins most maps | relaxing |
| 🌼 Bloom | wins 3 of 8, average wave 45 of 60 | wins about half | fair |
| 🌵 Thorn | falls to the wave-20 boss on 5 maps, reaches 40 on one, wins one | reaches wave 20–40 | needs a plan |
| 💀 Chaos | never past wave 20 | rarely past 20 | brutal |

Crystal Hollow (Expert, two short roads) kills the bot by wave 7 on Bloom; that is the map, not a regression.
Which maps the bot wins moves with any change to its dice (the same sources before the air-lane rule: 4 of 8 on Bloom,
average wave 44.5), so read the average, not single maps. If a change moves these a lot, re-tune. CI runs the simulator on every push.

`npm test` also runs a **data check** (every flyer's children fly, every wave-eligible slime has an unlock wave, every
specialist has a tip, every tower has the right number of upgrades and no stat name ending in a capital `X`).

## 🗼 Tower design rules of thumb
- Tier 1–2: cheap (100–500), +20–40% power each.
- Tier 3: defines the path's identity (new mechanic).
- Tier 4: ~3–7k, solves a slime type (armor, phase, behemoths).
- Tier 5: 14–50k, a game-changer, usually with an ⚡ ability.
- Every tower needs a weakness (immunity, no detection, no armor-pierce, low pierce, short range).

## 🆕 Specialist slimes (`squad` entries in `data/enemies.js`)
Each one asks for a different answer; all behaviour is data that `systems/enemies.js` interprets.

| Slime | From wave | HP · speed | What it does | Answers | Squad cost · bounty |
|---|---|---|---|---|---|
| ⚡ Dartling `dart` | 12 | 1 · 215 px/s | 2.5× faster than a Jelly; one hit pops it, no children | slows, long range, traps, homing shots; slow projectiles miss it | 3 · $3 |
| 🪽 Wisp `wisp` | 17 | 4 · 72 | **flies** a straight air lane from spawn to exit, ignoring the road | towers under the lane; traps and minions cannot touch it, pull and knockback are halved | 9 · $6 |
| 🛡️ Aegis `aegis` | 23 | 12 + shield 26 · 58 | energy shield in front of its health, recharging (50%/s) after 3 s without damage | energy damage drains the shield twice as fast; burn and poison tick straight through | 52 · $30 |
| 🌿 Mossback `mossback` | 29 | 90 · 44 | regrows 6% of max health per second | any burn or poison switches the healing off; or burst it down | 150 · $50 |
| ✨ Flicker `blink` | 33 | 30 · 80 | a single hit for ≥ 15% of its health teleports it 110 px forward (3 s cooldown) | many small hits; stun or freeze first, it cannot blink while held | 50 · $12 |
| 💀 Gravecaller `necro` | 37 | 70 · 40 | raises 2 small slimes behind itself every 4.5 s, up to 7 times | target Strong and kill it first; a stun pauses the casting | 130 · $35 |
| 🎈 Gasbag `gasbag` | 47 | 260 · 38 | a **flying behemoth** that bursts into 4 Wisps | sustained anti-air; behemoth resistances apply | 360 · $80 |

- HP and shield scale like every non-boss slime (difficulty, modifiers, endless scaling).
- A squad's cost comes out of the wave budget and the `cash` bounty makes up for the pops the squad displaces, so a wave pays about what it did before specialists existed.
- Each specialist is guaranteed a small squad on its unlock wave (`squad.intro`), announced in game with its `tip`.
- `e.big` is set for every behemoth and boss (it was read everywhere but never set before 2.0): they resist slow, stun and knockback as always intended and "+% versus behemoths" works.
- A flyer's children must be flyers (they inherit the air lane); the data check enforces it.

## 💥 Siege towers (`cat: 'siege'`, `levels: true`)
One upgrade track each (Mk I–V, no crosspaths), so every one is lopsided on purpose. Costs: base $1.4k–4.8k, Mk V $24k–42k
(full build $39k–77k — a roster tier-5 with crosspath is $34k–52k). Numbers were tuned with one tower alone against fixed
swarm / mixed / behemoth / boss scenarios and compared with roster towers at the same total spend (Mole, Tesla, Rail, Hawk, Gravity Well).

| Tower | Best against | Worst against | Why |
|---|---|---|---|
| ☄️ Arcane Obliterator | dense packs, anything it can shove back down the road | behemoths and bosses, fast loners | 0.7 s shell flight; −35% vs behemoths; knockback does not move behemoths; no Phase detection |
| ⛈️ Tesla Nexus | long streams of small and medium slimes (chains, forks, stun, slow field) | armor, single giants | low damage per bolt, no armor pierce, −30% vs behemoths, stuns barely hold bosses |
| 🌋 Inferno Forge | one huge target: behemoths, bosses (heat ramps to 5–6×, +50–150% vs behemoths, pierces armor) | swarms, Emberlings (fire-immune), flyers over its pools | losing a target costs 60% of the heat plus a 0.3 s re-aim; short range; pools only burn ground slimes |
| 🏯 Railgun Bastion | long straights, shields (energy), armored lines; crits; global at Mk V | swarms that are not lined up, anything during the 2.5–3 s reload | one shot per reload; overkill on small slimes is wasted |
| 🌌 Void Annihilator | crowd control: holds and crushes everything slower than its pull; executes weakened behemoths at Mk V | bosses (10% pull, never executed), flyers (half pull), gaps between singularities | most expensive tower; needs road inside its 190 range |

Rules that keep them honest:
- Pull / knockback resistance lives in `PULL_RESIST` (config.js): boss ×0.1, behemoth ×0.35, flying ×0.5. A singularity only helps slimes *towards* it at half strength, so it is never a shortcut.
- Inferno ticks every 0.2 s; flat damage buffs apply per tick, as they do for every fast roster tower.
- `t.dmgDone` now counts HP actually removed (overkill is not credited), so DPS read-outs compare fairly between a 150-damage slug and a 1-damage thorn.
- `npm test` ends with a **siege drill**: each siege tower at each Mark alone against the same wave. The pops column is the quick balance read; a Mark that does not improve on the previous one (before the wave is fully cleared) is a bug.

### Outlier checks at 2.0.0
Two results looked too strong in play-testing and were measured against every roster tower at the same spend
(one tower alone on Sprout Meadow, Bloom, best of its upgrade paths within the budget, lives lost per wave). Neither
needed a change.

| Claim | Measurement | Verdict |
|---|---|---|
| "Void Annihilator Mk II ($9,000) clears a wave alone" | At $9k, alone on waves 20 / 24 / 27 / 30 it loses 275 / 50 / 169 / 14 lives: **24th of 33** towers. Sixteen roster builds at $4.5k–8.8k lose nothing at all on waves 24 and 30 (Hawk 2-4-0, Venom 4-0-2, Lantern 4-0-2, Pebble 4-2-0 …). Those waves are streams of small slimes that most $9k builds clear. | in line |
| "Tesla Nexus Mk V ($43,500) + Tempest kills the wave-40 boss alone" | It does (boss 2,689 HP) and still leaks 158 lives of escorts: **7th of 33**. Rail 0-5-2 ($36.3k), Starfall 5-1-0 and Workshop 5-0-2 kill the same boss and lose nothing; Hawk 2-5-0 ($27.5k) and Beetle 2-0-5 kill it too. Tempest is 60 strikes × 62.5 = 3,750 before the Nexus's −30% versus behemoths; Golem's Earthshatter is 3,000 and Hawk's Executioner 4,000 at about the same price. | in line |

The pattern behind both: a single $40k tower is most of a player's income by wave 40, and the wave-40 boss
(`520 × 2^2.3 × 1.05`) is sized for a whole defence of that value. If bosses should demand more, raise `BOSS_HP`
in `systems/common.js` rather than weakening one tower.

