# ⚖️ Balancing

All numbers live in `www/src/data/*` and `www/src/config.js`. **Never hard-code balance in engine code.**

## 💰 Economy
- Start cash: 🌱 850 · 🌼 700 · 🌵 650 · 💀 650 (+ research/relics).
- +$1 per layer popped (×0.5 after wave 50, ×0.2 after 85, ×0.1 after 100, to stop runaway late economies).
- End-of-wave bonus: `100 + wave`.
- Farms (`income`) pay at wave end; Honey Hive `bank` pays interest on banked cash (capped at $15k).
- Sell value: 70% (+ research).

## 🌊 Waves (`data/waves.js`)
- Waves 1–15 are handcrafted (tutorial curve).
- From 16 on: `budget(n)` RBE is split into 2–6 groups of unlocked types, with phase/regen/fortified/swift flags rolled by wave.
- Elite waves: wave % 10 === 5 after 20 (swift + fortified).
- Bosses every 20 waves; HP = `520 × (wave/20)^2.3 × bossRatio × difficulty`. A leaking boss costs `25 + 200 × remaining HP %` lives.
- Beyond wave 80, `endlessScale()` ramps HP and speed.

## 🤖 Balance simulator
```bash
node scripts/simulate.mjs 12 normal    # bot plays 12 maps
node scripts/simulate.mjs 20 easy
```
The bot buys random towers near the path and follows sensible upgrade plans. It is deliberately *worse* than a human. Current results / targets:

| Difficulty | Bot result | Human feel |
|---|---|---|
| 🌱 Sprout | wins ~70% of maps | relaxing |
| 🌼 Bloom | wins ~50% | fair |
| 🌵 Thorn | reaches wave 20–40 | needs a plan |
| 💀 Chaos | rarely past 20 | brutal |

If a change moves these a lot, re-tune. CI runs the simulator on every push.

## 🗼 Tower design rules of thumb
- Tier 1–2: cheap (100–500), +20–40% power each.
- Tier 3: defines the path's identity (new mechanic).
- Tier 4: ~3–7k, solves a slime type (armor, phase, behemoths).
- Tier 5: 14–50k, a game-changer, usually with an ⚡ ability.
- Every tower needs a weakness (immunity, no detection, no armor-pierce, low pierce, short range).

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
