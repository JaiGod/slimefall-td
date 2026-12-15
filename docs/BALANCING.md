# ⚖️ Balancing

All numbers live in `www/src/data/*` and `www/src/config.js`. **Never hard-code balance in engine code.**

## 📏 Measuring balance (v2.1)
Balance is measured, not guessed. Two tools in `scripts/`:

```bash
node scripts/audit.mjs                     # every tower × build × test wave → DPS table + outliers
node scripts/audit.mjs --write             # … and refresh scripts/tower-values.json (the competent bot's knowledge)
node scripts/simulate.mjs 8 normal --pro   # the competent-player bot on 8 maps
node scripts/simulate.mjs 8 normal         # the old, deliberately weak bot (fast; part of npm test)
```

**Tower audit** (`scripts/audit.mjs`). Each tower stands alone beside a straight test road at every audited build
(roster: each path 1–5 on its own, plus the 5-2-0 / 5-0-2 style crosspaths; siege: Mk I–V) and faces six saturating
waves for 20 s: *swarm* (layered Prisms), *armour* (Crystals + Shellbacks), *behemoth* (Gloop Titans), *boss*
(wave-60 Chrono Slimes), *flyers* (Wisps + Gasbags) and *shields* (Aegis). The number is damage per second, counting
only HP actually removed, so a 1-damage thorn and a 150-damage slug compare fairly. Abilities fire when ready. A curve
`DPS ≈ a·cost^b` is fitted per test over every build; a build's **value score** is its weighted DPS relative to that
curve (swarm 30%, armour, behemoth, boss and flyers 15% each, shields 10%). Score 1 = on the curve.

**Competent bot** (`scripts/bot.mjs`, `--pro`). It plays like a reasonable human, not a random clicker: it reads the
audit table, values each purchase by how much the coming waves still need of each test category (diminishing
returns, so it diversifies), places every tower where its range covers the most road (and air lanes once flyers come),
keeps Phase detection up from wave 23, opens with cheap long-range shooters, spreads out before upgrading, prepares
single-target damage for each boss (boss HP plus its children against the damage it can deal along the whole road),
stops saving and spends everything when a boss is near or slimes leak, buys a farm on Normal+, and fires abilities on
bosses, behemoths and near-leaks. It keeps to 40 towers, as a player would on most maps. It never builds siege towers
on its own (they are rarely the best value per dollar) — a real player who does is stronger than the bot.

`npm test` runs the old bot (crash test, fast), the siege drill and the release check (2.1 proposes adding a 2-map
competent-bot game: `docs/handoff/v21-balance.md`).

## 🔎 What the 2.1 measurements found
Measured on 2.0.0 with the tools above (`audit` on the 2.0 code, value score against 2.0's own curve):

**1. Mechanics that multiplied damage** (fixed in the engine — these were the "overpowered towers"):

| Mechanic | Effect in 2.0 | Fix (2.1) |
|---|---|---|
| Bladewheel / Orrery orbit and minions remembered hits per slime *id*; every layered child is a new id | a $520 Bladewheel stripped **every layer** of every slime it touched: 980 swarm DPS, **38×** the curve | per-slime cooldowns are keyed to the layered family (`e.hk`, inherited by children) |
| Burn and poison were copied into every child layer | one Venom tick ate a whole Prism family: Venom 2-0-0 ($1,170) 1,108 swarm DPS, **24×** | a child layer starts without the parent's burn/poison |
| A splash projectile burst once **per point of pierce** | Pebble Avalanche + Ricochet (pierce 6) = 6 blasts per stone; Rail Shatter Rounds, Orrery, Ember Wildfire likewise | a splash shot bursts once; its pierce widens the blast (20 + 2 × pierce targets) |
| Flat support damage (+N per hit) stacked on fast, low-damage hits | Avatar of Valor made a Pebble 3-0-0 **9×** stronger, an Inferno tick 3.5× | flat bonuses (supports + Eye of the Rift) at most double a tower's own damage per hit |
| "Ground pounds cannot reach flyers" was documented but Golem and Bladewheel hit them anyway; minion chain lightning jumped to flyers | anti-air for free | `ground: true` on Bladewheel and Quartz Golem; minion chains stay on the ground |
| Several Bank hives each paid interest on the same wallet | five hives turned $15k into $22.5k every wave | only the best Bank hive per player pays |

**2. Data outliers** (value score, one curve for both versions; full table: `node scripts/audit.mjs`):

| Build | Cost 2.0 → 2.1 | Swarm DPS | Behemoth DPS | Boss DPS | Value score |
|---|---|---|---|---|---|
| Bladewheel 0-0-0 | $520 → $600 | 980 → 62 | 17 → 11 | 2 → 1 | 37.9 → 2.5 |
| Bladewheel 3-0-0 | $2,870 → $3,150 | 1266 → 381 | 88 → 59 | 12 → 6 | 15.7 → 3.7 |
| Venom Bloom 2-0-0 | $1,170 → $1,220 | 1108 → 50 | 38 → 30 | 4 → 3 | 24.2 → 3.7 |
| Ember Shrine 2-0-0 | $1,080 → $1,080 | 479 → 50 | 33 → 20 | 3 → 3 | 12.5 → 3.8 |
| Arcane Orrery 0-2-0 | $1,650 | 744 → 39 | 12 → 12 | 2 → 2 | 10.3 → 1.7 |
| Arcane Orrery 4-0-0 | $10,800 | 1304 → 725 | 1286 → 242 | 70 → 36 | 8.3 → 4.3 |
| Gravity Well 2-0-0 | $1,950 | 215 → 62 | 129 → 55 | 13 → 7 | 7.4 → 2.5 |
| Pebble Slinger 0-5-2 | $12,930 | 1468 → 881 | 1046 → 480 | 129 → 50 | 7.2 → 4.5 |
| Boomer Beetle 5-2-0 | $19,780 | 1439 → 765 | 1648 → 775 | 220 → 102 | 5.4 → 3.3 |
| Pebble Slinger 5-2-0 | $22,490 | 1418 → 805 | 1668 → 854 | 278 → 131 | 5.0 → 3.4 |
| Void Annihilator Mk I | $4,800 | 350 → 120 | 113 → 75 | 10 → 7 | 4.2 → 1.8 |
| Tesla Totem 1-0-0 (was weak) | $950 | 7 → 13 | 8 → 14 | 2 → 3 | 0.6 → 1.1 |
| Hawk Sniper 3-0-0 (was weak) | $3,500 | 4 → 9 | 15 → 22 | 18 → 26 | 0.7 → 1.0 |
| Void Annihilator Mk V | $77,000 | 1387 → 2044 | 1599 → 2328 | 225 → 361 | 1.6 → 2.3 |
| Tesla Nexus Mk V | $43,500 | 931 → 1358 | 1397 → 1898 | 131 → 135 | 2.2 → 3.1 |
| Arcane Obliterator Mk V | $39,300 | 351 → 535 | 601 → 926 | 96 → 178 | 1.1 → 1.7 |
| Railgun Bastion Mk V | $54,600 | 288 → 508 | 526 → 834 | 235 → 452 | 0.8 → 1.4 |

Spread of the **best** build per tower against the **median** tower in each price band (value score):

| Price band | < $1.5k | $1.5–5k | $5–15k | $15–35k | > $35k |
|---|---|---|---|---|---|
| 2.0 best / median | 37.9 / 1.3 | 15.7 / 2.3 | 9.6 / 2.2 | 5.4 / 2.5 | 3.8 / 2.4 |
| 2.1 best / median | 3.8 / 1.3 | 3.7 / 1.6 | 4.6 / 2.1 | 4.7 / 2.9 | 4.5 / 2.9 |

The "siege towers are overpowered" report did not hold up per dollar: in 2.0 every siege tower at Mk IV–V was *below*
the curve (Bastion 0.8, Arcane 1.1, Void 1.6); what felt overpowered was the one-tower absolute power of Void and Tesla
Nexus's Tempest, plus the mechanic exploits above. 2.1 lifts the weak siege Marks (Bastion, Arcane, Inferno Mk IV–V)
so each costs what it is worth, and keeps **Void Mk V the strongest single tower in the game** (weighted DPS 2,083 vs
2,027 for the best roster tier 5, Orrery 5-2-0, measured with doubled test waves in `/tmp`-style power runs).

Other data changes: Pebble base rate 0.95 → 0.8 s; Tesla Totem rate 0.75 s and chain 5; Hawk base rate 1.4 s, faster
Talon tiers; Lantern base damage 2, stronger Spirit tiers; Bastion rate 2.4 s and Mk IV/V damage 70 / 220; Arcane Mk IV/V
damage 32 / 60 and a meteor every 3rd shell; Inferno Mk IV/V damage 3.5 / 8; Void base pierce 30 (+10 Mk II, +20 Mk IV, +20 Mk V),
Mk V damage 34; Nexus rate 0.85 s; Venom and Sundial aura pierce 12 / 16; Gravity Well rate 0.6 s, pierce 16, gentler Crush
path; Bladewheel $600, rate 0.55 s, gentler Edge path; tier-5 trims for Pebble, Thorn, Beetle, Orrery, Star, Tesla,
Rail, Mole and Lumen; Arcane Storm 400.

### Roles (every category has one)
- **Primary** (Pebble, Thorn, Beetle, Crab, Sap): cheap openers and dependable tier-5 workhorses; Sap is control.
- **Elemental** (Frost, Ember, Tesla, Prism, Tide, Wind, Venom): area damage over time, chains, lines, knockback; DoT ignores shields.
- **Precision** (Hawk, Rail, Mole, Star, Lantern): single-target and boss damage (Hawk, Rail), artillery, detection.
- **Traps & melee** (Spike, Bladewheel, Golem, Gravity): cheap, efficient close-range ground control; cannot touch flyers.
- **Support** (Hive, Beacon, Bard, Sundial): income and buffs (capped so they multiply good towers, not cheap spam).
- **Summoners** (Workshop, Roost, Orrery, Sporecap, Lumen): minions, homing fire, orbit blades, auras.
- **Siege**: expensive, lopsided centrepieces with Mk V abilities; the Sun God Temple and Void Annihilator top the game.

## 🌊 Threat (v2.1)
In 2.0 the difficulty's `hpX` only touched slimes with more than 1 HP per layer, so **Thorn and Chaos had the same
layered slimes as Bloom**, and wave HP grew no faster than the pop income that pays for towers. A competent player
stopped being threatened after the first few waves: with the competent bot every game that passed the wave-40 boss
finished at **full lives** on Bloom and Thorn.

2.1 (`DIFFICULTIES` in `config.js`, `enemyHpScale` in `systems/enemies.js`):
- `hpX` applies to **every layer** (a 1-HP layer becomes 1.1 HP; damage that overflows into the next layer keeps it smooth).
  It phases in over the first 12 waves, and 1-HP layers stay at exactly 1 HP until wave 12, so the opening plays the same everywhere.
- `hpWave`: + this share of HP per wave after wave 12 — the threat now grows faster than the income.
- `bossX`: boss HP. A boss bursts into Prisms until wave 25 and **four Crystals until wave 45** (no longer three Gloop
  Titans the very first time Titans exist), then its own behemoth children.
- Dartlings are `fragile` (never scaled: one hit always pops them).

| | Cash · lives · prices | hpX | hpWave | bossX | speed |
|---|---|---|---|---|---|
| 🌱 Sprout | 850 · 200 · ×0.85 | 0.9 | 0.006 | 0.75 | ×0.92 |
| 🌼 Bloom | 700 · 150 · ×1.0 | 1.1 | 0.012 | 1.1 | ×1.0 |
| 🌵 Thorn | 650 · 100 · ×1.08 | 1.2 | 0.014 | 1.3 | ×1.06 |
| 💀 Chaos | 650 · 25 · ×1.2 | 1.4 | 0.018 | 1.6 | ×1.12 |

Effective wave HP (non-boss slimes, in thousands) against cumulative income by that wave (Sprout Meadow, seed 42):

| Wave | 20 | 40 | 60 | 80 |
|---|---|---|---|---|
| 2.0 Bloom = Thorn ±8% | 1.0k / $7k | 4.8k / $35k | 11.2k / $84k | 22k / $153k |
| 2.1 Bloom | 1.2k / $7k | 6.2k / $35k | 15.3k / $84k | 33.4k / $153k |
| 2.1 Thorn | 1.4k / $7k | 7.2k / $35k | 17.9k / $84k | 39.3k / $152k |
| 2.1 Chaos | 1.7k / $7k | 9.0k / $35k | 22.7k / $84k | 50.5k / $152k |

### Difficulty results with the competent bot (8 maps, Sprout Meadow … Pebble Brook)

| Difficulty | 2.0.0 | 2.1 | Target |
|---|---|---|---|
| 🌱 Sprout | 8 / 8, average lives left 200 | 8 / 8 (one leak, on Crystal Hollow's boss) | a beginner wins |
| 🌼 Bloom | 4 / 8; every win at full lives (no leaks at all) | 4 / 8; losses at the wave-40 boss and the wave-55 elite wave, one win with 117 lives | a competent player wins with effort and some leaks |
| 🌵 Thorn | 3 / 8, every win at full lives | 0 / 8, average wave 54 (reaches 65–75 on three maps) | needs good builds and abilities |
| 💀 Chaos | 0 / 8, average wave 36 | 0 / 8, average wave 28 | brutal |

Read the averages, not single maps: the bot's games swing several waves with any change to its dice. The bot never
builds siege towers or the Sun Temple and does not sell, so a good human player does better than these numbers —
Thorn is meant to be won by that player, not by the bot.

## 💰 Economy
- Start cash: 🌱 850 · 🌼 700 · 🌵 650 · 💀 650 (+ research/relics).
- +$1 per layer popped (×0.5 after wave 50, ×0.2 after 85, ×0.1 after 100, to stop runaway late economies).
- End-of-wave bonus (`WAVE_REWARD` in `data/meta.js`): `100 + wave`, **+25% if nothing leaked** (a perfect wave), **+5% for each further perfect wave in a row** up to +50%. Halved by the "poor" modifier.
- Gem and XP drips at wave end: +5 💎 on a boss wave, +2 on an elite wave, +1 every tenth wave; +4 XP for a perfect wave, +15 elite, +40 boss.
- Farms (`income`) pay at wave end; Honey Hive `bank` pays interest on banked cash (capped at $15k). **Only the best Bank hive of each player pays** (2.1).
- Sell value: 70% (+ research).
- **Tower mastery** (lifetime pops with a tower type, kept in the profile): Apprentice 500 · Journeyman 2,500 · Adept 10,000 · Expert 40,000 · Master 120,000 · Grandmaster 350,000. Each rank takes 1% off that tower's build and upgrade prices (`MASTERY_DISCOUNT`), so at most 6%. The bots play without a profile, so mastery never moves `npm test`.
- Support and relic flat damage (+N per hit) is capped at the tower's own damage per hit (2.1).
- Daily login calendar (`LOGIN_REWARDS`): 25 💎 · Cash Drop · 40 💎 · Freeze Bomb + Life Potion · 60 💎 · a research point · relic chest + 100 💎. One missed day is forgiven; two restart the week.

## 🌊 Waves (`data/waves.js`)
- Waves 1–15 are handcrafted (tutorial curve).
- From 16 on: `budget(n)` RBE is split into 2–6 groups of unlocked layered types, with phase/regen/fortified/swift flags rolled by wave.
- **Specialists are never budget filler.** They arrive as squads drawn from a separate RNG stream (`squadsFor`), and what a squad costs is taken out of the wave's budget, so the difficulty curve stays where it was. Boss waves get no squads.
- Elite waves: wave % 10 === 5 after 20 (swift + fortified: double HP).
- Bosses every 20 waves; HP = `BOSS_BASE 520 × (wave/20)^2.3 × BOSS_HP[type] × bossX` (`bossHp()` in `systems/enemies.js`; the wave scouting sheet shows it). A leaking boss costs `25 + 200 × remaining HP %` lives.
- Beyond wave 80, `endlessScale()` ramps HP and speed.

## 🗼 Tower design rules of thumb
- Tier 1–2: cheap (100–500), +20–40% power each.
- Tier 3: defines the path's identity (new mechanic).
- Tier 4: ~3–7k, solves a slime type (armor, phase, behemoths).
- Tier 5: 14–50k, a game-changer, usually with an ⚡ ability.
- Every tower needs a weakness (immunity, no detection, no armor-pierce, low pierce, short range, ground only).
- Check a change with `node scripts/audit.mjs --only=<id>`: no build should sit above ~1.8× the median of its price band.

## 🆕 Specialist slimes (`squad` entries in `data/enemies.js`)
Each one asks for a different answer; all behaviour is data that `systems/enemies.js` interprets.

| Slime | From wave | HP · speed | What it does | Answers | Squad cost · bounty |
|---|---|---|---|---|---|
| ⚡ Dartling `dart` | 12 | 1 (fragile) · 215 px/s | 2.5× faster than a Jelly; one hit pops it, no children | slows, long range, traps, homing shots; slow projectiles miss it | 3 · $3 |
| 🪽 Wisp `wisp` | 17 | 4 · 72 | **flies** a straight air lane from spawn to exit, ignoring the road | towers under the lane; traps, minions, Bladewheel and Golem cannot touch it, pull and knockback are halved | 9 · $6 |
| 🛡️ Aegis `aegis` | 23 | 12 + shield 26 · 58 | energy shield in front of its health, recharging (50%/s) after 3 s without damage | energy damage drains the shield twice as fast; burn and poison tick straight through | 52 · $30 |
| 🌿 Mossback `mossback` | 29 | 90 · 44 | regrows 6% of max health per second | any burn or poison switches the healing off; or burst it down | 150 · $50 |
| ✨ Flicker `blink` | 33 | 30 · 80 | a single hit for ≥ 15% of its health teleports it 110 px forward (3 s cooldown) | many small hits; stun or freeze first, it cannot blink while held | 50 · $12 |
| 💀 Gravecaller `necro` | 37 | 70 · 40 | raises 2 small slimes behind itself every 4.5 s, up to 7 times | target Strong and kill it first; a stun pauses the casting | 130 · $35 |
| 🎈 Gasbag `gasbag` | 47 | 260 · 38 | a **flying behemoth** that bursts into 4 Wisps | sustained anti-air; behemoth resistances apply | 360 · $80 |

- HP and shield scale like every non-boss slime (difficulty, per-wave growth, modifiers, endless scaling).
- A squad's cost comes out of the wave budget and the `cash` bounty makes up for the pops the squad displaces.
- Each specialist is guaranteed a small squad on its unlock wave (`squad.intro`), announced in game with its `tip`.
- A flyer's children must be flyers (they inherit the air lane); the data check enforces it.

## 💥 Siege towers (`cat: 'siege'`, `levels: true`)
One upgrade track each (Mk I–V, no crosspaths), so every one is lopsided on purpose.

| Tower | Best against | Worst against | Why |
|---|---|---|---|
| ☄️ Arcane Obliterator | dense packs, anything it can shove back down the road | behemoths and bosses, fast loners | 0.7 s shell flight; −35% vs behemoths; knockback does not move behemoths; no Phase detection |
| ⛈️ Tesla Nexus | long streams of small and medium slimes (chains, forks, stun, slow field) | armor, single giants | low damage per bolt, no armor pierce, −30% vs behemoths, stuns barely hold bosses |
| 🌋 Inferno Forge | one huge target: behemoths, bosses (heat ramps to 5–6×, +50–150% vs behemoths, pierces armor) | swarms, Emberlings (fire-immune), flyers over its pools | losing a target costs 60% of the heat plus a 0.3 s re-aim; short range; pools only burn ground slimes |
| 🏯 Railgun Bastion | long straights, shields (energy), armored lines; crits; global at Mk V | swarms that are not lined up, anything during the 2.4 s reload | one shot per reload; overkill on small slimes is wasted |
| 🌌 Void Annihilator | crowd control: holds and crushes everything slower than its pull; executes weakened behemoths at Mk V | bosses (10% pull, never executed), flyers (half pull), gaps between singularities | most expensive tower; needs road inside its 190 range |
| ☀️ Sun God Temple | lines of slimes, behemoths and bosses once fed; sun-fire ignores fire immunity | swarms while unfed, flyers (sun-fire stays on the ground) | expensive; only as strong as what it has been offered |

Rules that keep them honest:
- Pull / knockback resistance lives in `PULL_RESIST` (config.js): boss ×0.1, behemoth ×0.35, flying ×0.5. A singularity only helps slimes *towards* it at half strength, so it is never a shortcut.
- Inferno ticks every 0.2 s; flat damage buffs apply per tick but at most double its own damage.
- `t.dmgDone` counts HP actually removed (overkill is not credited).
- `npm test` ends with a **siege drill**: each siege tower at each Mark alone against the same wave (the Sun Temple also makes an offering). A Mark that does not improve on the previous one (before the wave is fully cleared) is a bug.

## ☀️ Sun God Temple (`suntemple`, kind `solar`, `systems/temple.js`)
**Attack.** A sun beam every 1.2 s burns a line through its target (target 100%, up to `pierce` others on the line
75%), fire damage that **ignores fire immunity** (`pure`). Mk II: +damage, faster, +10% range, sees Phase. Mk III:
sun-fire on the road where the target stood (40% damage every 0.4 s, 3 s, ground only). Mk IV: Corona — every 3 s a
flare of 2.5× damage hits everything within 150 px of the temple. Mk V: every 3rd beam calls a sun strike from the sky
(4× damage, r 110); ability **Wrath of the Sun** (70 s): sun strikes on the biggest slimes every 0.3 s for 6 s. A
temple that keeps firing heats up (+25% damage at full heat).

**Offering (the sacrifice).** Tower panel → *Make an offering…* → tick towers (in the list or by tapping them on the
field, which are highlighted) → *Sacrifice N…* → a confirmation dialog names every tower and the Radiance gained →
*Sacrifice*. Rules:
- Only towers whose centre is inside the **altar radius (150 px)**; never heroes or other temples; in co-op only the temple owner's towers.
- The offered tower is destroyed **with no refund**; its full value (`spent`) becomes Radiance points, with
  diminishing returns: each $ counts × (1 − 0.5 × current radiance), so filling an altar from empty costs about 1.4× its capacity.
- **Radiance** = points ÷ the current Mark's capacity (`offerCap`: $6k, $12k, $24k, $40k, $60k at Mk I–V), capped at
  100%. Upgrading raises the capacity, so radiance drops until the altar is fed again; points are never lost while the temple stands.
- At radiance R: damage and beam speed × (1 + R), pierce + 12R, beam width + 6R.

**Place in the balance** (weighted DPS of one tower against doubled audit waves):

| Tower | Spend | Weighted DPS |
|---|---|---|
| Void Annihilator Mk V | $77,000 | 2,083 (strongest) |
| Arcane Orrery 5-2-0 (best roster tier 5) | $43,700 | 2,027 |
| Sun God Temple Mk V, full radiance | $82,200 + about $83k offered | 1,651 |
| Starfall 2-5-0 / Tesla 5-2-0 / Rail 0-5-2 | $36–37k | 1,525–1,624 |
| Sun God Temple Mk V, never fed | $82,200 | 1,208 ("merely good") |

Fed, it is the strongest tower in the game against bosses (881 boss DPS at full radiance vs Void's 361) and the
second-strongest overall; unfed it is a solid tier-5. In the value audit (per dollar) the unfed temple scores 2.7 /
4.2 / 2.8 at Mk I / III / V — on the curve, never above it.

## 🐞 Notes on things that are *not* bugs
- Crystal Hollow (Expert, two short roads) is the hardest map at every difficulty; the bot loses there first.
- The old bot's results in `npm test` are a crash test, not a balance target.
