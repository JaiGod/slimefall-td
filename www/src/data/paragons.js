/**
 * paragons.js — the sixth, ultimate form of every roster tower (docs/BALANCING.md "Paragons", systems/paragon.js).
 *
 * A Paragon's stats are built from a reference tier-5 build of its tower (`from`, so every Paragon of a type is the
 * same whichever path the player took), then `mods` (the upgrade mini-language: numbers add, keys ending in X multiply,
 * anything else replaces), then the degree scaling in PARAGON below. `sig` is the signature: a periodic effect that the
 * engine fires every `every` seconds while slimes are in reach (types in systems/paragon.js):
 *   volley  n heavy shells / meteors onto the thickest pack (pick 'dense') or the strongest (pick 'strong'); mul × damage, r blast
 *   nova    a pulse round the tower: everything within r takes mul × damage (+ stun / slow / knock / dot)
 *   storm   n strikes from the sky on random slimes in range, mul × damage, r blast
 *   lance   a line across the whole map through the strongest slime: mul × damage to up to pierce slimes
 *   execute the strongest slime takes mul × damage; non-boss slimes left under `exec` of their health are erased
 *   pool    a lasting zone on the road under the strongest slime: mul × damage every 0.4 s, slow, for `life` s
 *   tide    every non-boss slime in r is thrown back `push` px and takes mul × damage
 *   vortex  a singularity on the road that drags slimes in and crushes them (mul × damage per tick)
 *   carpet  n traps laid at once on the road within range (mul × damage, `uses` hits each)
 *   army    a war machine marches down the road: hp, mul × damage per hit, explodes for boom × damage
 *   rally   every tower within r attacks `x` times as often for `dur` s (a commander's war cry)
 *   fling   n blades / shards thrown outward in a ring, mul × damage, pierce each
 * `ability` (optional) replaces the tower's tier-5 ability; its damage and cash scale with the degree.
 * Every Paragon keeps its tower's weaknesses unless its mods remove them on purpose.
 */

/** Rules shared by every Paragon (systems/paragon.js). */
export const PARAGON = {
  costX: 0.75,          // cash price = sum of the tower's three tier-5 upgrade prices × costX (then difficulty, discounts)
  minVictims: 2,       // other towers of the same type that must be sacrificed
  xpNeed: 6000,        // pooled XP (the tower + its sacrifices) consumed by the ascension
  xpPerPower: 250,     // XP above the need (and every XP a Paragon earns afterwards) → 1 power
  // power from each sacrificed tower: $ spent / 1000 + its tiers + a bonus per tier-5 path
  spendPer: 1000, tierPts: 1, tier5Pts: 8,
  // degree(power) = 1 + 99 × (power / maxPower)^curve, capped at 100
  maxPower: 2000, curve: 0.6,
  // per degree above 1
  dmg: 0.02, rate: 0.004, pierce: 0.01, boss: 0.004, income: 0.01, sigN: 25 /* +1 signature shot per 25 degrees */,
  // XP points earned by every roster tower
  xpPop: 1,            // per slime layer popped
  xpBig: 1,            // per 1% of a behemoth's or boss's health removed
  xpWave: 10,          // at the end of each wave in which the tower dealt damage
  onePerType: true,    // one Paragon of each tower type per player
};

const S = (type, o) => ({ type, ...o });

export const PARAGONS = {
  pebble: { name: 'Grand Trebuchet Battery', title: 'A hillside of slings becomes a siege line.', from: [0, 5, 2],
    desc: 'Three counterweighted trebuchets lob boulders that crack the road; the sling crews keep a stone storm in the air.',
    mods: { dmgX: 2.2, splash: 16, rateX: 0.8, ap: true, detect: true, boss: 0.5, rangeX: 1.25 },
    sig: S('volley', { every: 3.5, n: 3, mul: 10, r: 90, stun: 0.5, pick: 'dense', dtype: 'blast', color: '#c8a070', label: 'Trebuchet volley' }),
    ability: { id: 'barrage', name: 'Siege Line', cd: 45, n: 50, dmg: 120 } },
  thorn: { name: 'Worldbriar Citadel', title: 'The garden grows teeth.', from: [5, 2, 0],
    desc: 'A fortress of living briar. Thorns fly in every direction, and every few seconds the ground around it erupts in spears.',
    mods: { dmgX: 2.5, pierce: 3, ap: true, detect: true, rangeX: 1.15 },
    sig: S('nova', { every: 4, mul: 6, r: 150, dot: 6, dotT: 3, dtype: 'sharp', color: '#4f9d4a', label: 'Briar eruption' }),
    ability: { id: 'frenzy', name: 'Overgrowth', cd: 40, dur: 8, x: 0.2 } },
  beetle: { name: 'Carapace Monarch', title: 'The swarm has a queen, and she has a crown.', from: [0, 2, 5],
    desc: 'An armoured monarch whose glaives never stop spinning. On command, the brood darts out in a homing cloud.',
    mods: { dmgX: 2.4, pierce: 10, ap: true, homing: true, boss: 0.5 },
    sig: S('fling', { every: 2.5, n: 14, mul: 2, pierce: 8, color: '#3b82c4', label: 'Brood burst' }),
    ability: { id: 'barrage', name: 'Brood Storm', cd: 45, n: 60, dmg: 60 } },
  crab: { name: 'Kraken Dreadnought', title: 'A broadside from the deep.', from: [5, 2, 0],
    desc: 'A battleship of a crab. Its main gun fires depth charges; every few seconds the whole broadside walks shells down the road.',
    mods: { dmgX: 2.2, splash: 20, boss: 1, ap: true, rangeX: 1.2, detect: true },
    sig: S('volley', { every: 4, n: 6, mul: 4, r: 80, stun: 0.3, pick: 'road', dtype: 'blast', color: '#e2553a', label: 'Broadside' }),
    ability: { id: 'nuke', name: 'Kraken Wrath', cd: 60, dmg: 1500, ap: true } },
  sap: { name: 'Amber Sea', title: 'Everything that walks here stays here.', from: [2, 0, 5],
    desc: 'A cauldron of living amber. It floods the road with pools that hold slimes nearly still while acid eats them.',
    mods: { dot: 30, stun: 0.5, pierce: 6, ap: true, boss: 1 },
    sig: S('pool', { every: 5, life: 6, r: 70, mul: 2, slow: 0.7, dtype: 'poison', color: '#d99a1e', label: 'Amber flood' }),
    ability: { id: 'freeze', name: 'Amber Age', cd: 55, dur: 5 } },
  frost: { name: 'Heart of Winter', title: 'Where it breathes, the year ends.', from: [2, 0, 5],
    desc: 'A glacier with a pulse. Its ice beam chains through crowds, and a whiteout freezes the whole field around it.',
    mods: { dmgX: 2.4, chain: 6, ap: true, boss: 0.5, detect: true },
    sig: S('nova', { every: 6, mul: 5, r: 190, stun: 1.6, slow: 0.6, slowT: 3, dtype: 'ice', color: '#7fd3ff', label: 'Whiteout' }),
    ability: { id: 'freeze', name: 'Endless Winter', cd: 45, dur: 6 } },
  ember: { name: 'Phoenix Pyre', title: 'It burns down, and rises hotter.', from: [5, 2, 0],
    desc: 'A pyre that never goes out. Fireballs burn whole packs, and phoenix dives scorch the road in lines of fire.',
    mods: { dmgX: 2.2, dot: 20, pierce: 6, detect: true },
    sig: S('storm', { every: 2, n: 4, mul: 6, r: 60, dtype: 'fire', color: '#ff6b2c', label: 'Phoenix dive' }),
    ability: { id: 'meteor', name: 'Rebirth Flame', cd: 45, dmg: 4000, r: 180 } },
  tesla: { name: 'Thunderforge Colossus', title: 'A storm someone built on purpose.', from: [5, 2, 0],
    desc: 'A colossal coil whose arcs jump through half the road, and which calls lightning down on everything in reach.',
    mods: { dmgX: 2.2, chain: 10, ap: true, detect: true, stun: 0.2 },
    sig: S('storm', { every: 1.6, n: 5, mul: 5, r: 50, stun: 0.3, dtype: 'energy', color: '#ffe14d', label: 'Thunder call' }),
    ability: { id: 'nuke', name: 'Worldstorm', cd: 55, dmg: 800 } },
  prism: { name: 'Cathedral of Light', title: 'Every window a weapon.', from: [5, 2, 0],
    desc: 'A spire of lenses. Its lasers already pierce lines; every few seconds it focuses everything into a lance across the map.',
    mods: { dmgX: 2.2, pierce: 20, chain: 3, ap: true, detect: true },
    sig: S('lance', { every: 3, mul: 14, pierce: 60, w: 16, dtype: 'energy', color: '#c084fc', label: 'Cathedral lance' }),
    ability: { id: 'frenzy', name: 'High Noon', cd: 50, dur: 8, x: 0.2 } },
  tide: { name: 'Leviathan Maw', title: 'The sea comes up the road.', from: [5, 0, 2],
    desc: 'A tidal leviathan. Its waves knock slimes back; a full tide hurls the whole road back towards the portals.',
    mods: { dmgX: 2.2, pierce: 40, knock: 20, bossKnock: true, ap: true, detect: true },
    sig: S('tide', { every: 9, r: 260, push: 160, mul: 6, dtype: 'nature', color: '#2f80ed', label: 'Great tide' }),
    ability: { id: 'tsunami', name: 'Drowned World', cd: 60, push: 400 } },
  wind: { name: 'Skyrender Gale', title: 'Nothing flies here that it does not allow.', from: [5, 0, 2],
    desc: 'A storm-tower that tears flyers out of the sky and throws ground slimes back. Its gale drags slimes into a spinning wall.',
    mods: { dmgX: 3, knock: 20, ap: true, detect: true, bossKnock: true },
    sig: S('vortex', { every: 7, r: 50, pullR: 130, pull: 140, life: 3.5, mul: 2, dtype: 'nature', color: '#b6e3d4', label: 'Cyclone' }),
    ability: { id: 'tsunami', name: 'Skyrender', cd: 50, push: 380 } },
  venom: { name: 'Mother of Plagues', title: 'The garden remembers every poison.', from: [5, 2, 0],
    desc: 'A blossom the size of a house. Its aura rots everything near it, and it seeds the road with plague clouds.',
    mods: { dot: 40, pierce: 150, ap: true, detect: true, rangeX: 1.2 },
    sig: S('pool', { every: 4, life: 5, r: 80, mul: 3, slow: 0.3, dtype: 'poison', color: '#c13584', label: 'Plague cloud' }),
    ability: { id: 'nuke', name: 'Pandemic', cd: 50, dmg: 400 } },
  hawk: { name: 'Sky Sovereign', title: 'One feather, one ending.', from: [5, 2, 0],
    desc: 'The eyrie of a raptor that hunts across the whole map. Every few seconds it stoops on the strongest slime and finishes the weakened.',
    mods: { dmgX: 1.6, detect: true },  // the Talon path already gives +400% vs behemoths: no extra boss bonus here
    sig: S('execute', { every: 3, mul: 12, exec: 0.25, dtype: 'sharp', color: '#8b5e3c', label: 'Sovereign stoop' }),
    ability: { id: 'nuke', name: 'Final Talon', cd: 50, dmg: 8000, single: true } },
  rail: { name: 'Planetbreaker Rail', title: 'Aim. The planet does the rest.', from: [5, 2, 0],
    desc: 'An orbital-grade driver. Its slugs pierce armies; every few seconds it fires a full-charge shot across the whole map.',
    mods: { dmgX: 2.2, pierce: 40, detect: true, rangeX: 1.3 },
    sig: S('lance', { every: 4, mul: 20, pierce: 120, w: 14, dtype: 'energy', color: '#9aa3b0', label: 'Full-charge shot' }),
    ability: { id: 'frenzy', name: 'Overcharge', cd: 45, dur: 8, x: 0.25 } },
  mole: { name: 'Tectonic Engine', title: 'It does not dig tunnels. It moves the ground.', from: [5, 0, 2],
    desc: 'A drilling engine that shells everything in reach and every few seconds splits the road under the strongest slimes.',
    mods: { dmgX: 2.2, splash: 20, ap: true, detect: true, boss: 0.5 },
    sig: S('volley', { every: 5, n: 4, mul: 8, r: 110, stun: 0.8, pick: 'strong', dtype: 'blast', color: '#7c5a3b', label: 'Faultline' }),
    ability: { id: 'meteor', name: 'Continental Slam', cd: 50, dmg: 8000, r: 220 } },
  star: { name: 'Astral Cataclysm', title: 'It stopped watching the sky and started choosing what falls.', from: [2, 5, 0],
    desc: 'An observatory with its own constellation. Shooting stars fall without pause; a cataclysm calls a shower of comets.',
    mods: { dmgX: 2.2, count: 2, splash: 10, ap: true },
    sig: S('volley', { every: 4.5, n: 6, mul: 6, r: 90, pick: 'random', dtype: 'magic', color: '#8c7bff', label: 'Comet shower' }),
    ability: { id: 'nuke', name: 'Big Crunch', cd: 70, dmg: 2500, ap: true } },
  lantern: { name: 'Hall of Ten Thousand Lanterns', title: 'Every soul it lit still burns for it.', from: [5, 2, 0],
    desc: 'A temple of spirit-fire whose light reaches the whole field: allies see Phase slimes and lanterns fall on the wicked.',
    mods: { dmgX: 2.2, chain: 6, grantDetect: true, rangeX: 1.3, strip: true },
    sig: S('storm', { every: 2, n: 5, mul: 5, r: 55, dtype: 'magic', color: '#ff9f43', label: 'Lantern fall' }),
    ability: { id: 'buff', name: 'Festival of Souls', cd: 60, dur: 12, x: 0.5 } },
  spike: { name: 'Labyrinth Loom', title: 'The road becomes a maze of blades.', from: [5, 2, 0],
    desc: 'A weaver-engine that carpets its stretch of road with steel webs in moments.',
    mods: { dmgX: 2.2, trapPierce: 30, trapMax: 15, ap: true },
    sig: S('carpet', { every: 4, n: 8, mul: 3, uses: 30, color: '#94a3b8', label: 'Web carpet' }),
    ability: { id: 'barrage', name: 'Silk Storm', cd: 45, n: 40, dmg: 60 } },
  blade: { name: 'Maelstrom of Blades', title: 'A sawmill that hunts.', from: [5, 2, 0],
    desc: 'A hurricane of orbiting saws that hurls rings of blades down the road. Still a ground weapon: flyers pass over it.',
    mods: { dmgX: 2.4, blades: 2, orbitR: 15, range: 15, boss: 0.5 },
    sig: S('fling', { every: 2, n: 16, mul: 3, pierce: 6, color: '#cfd8dc', label: 'Blade ring' }),
    ability: { id: 'frenzy', name: 'Overspin', cd: 40, dur: 8, x: 0.3 } },
  golem: { name: 'Mountain Colossus', title: 'The mountain got up.', from: [5, 2, 0],
    desc: 'A walking mountain whose slams stun everything near it, and which brings its fists down on the strongest slime.',
    mods: { dmgX: 2.2, stun: 0.3, rangeX: 1.2, detect: true },
    sig: S('volley', { every: 4, n: 1, mul: 20, r: 120, stun: 1.2, pick: 'strong', dtype: 'blast', color: '#a1a1aa', label: 'Mountain fist' }),
    ability: { id: 'meteor', name: 'Earthshatter', cd: 45, dmg: 9000, r: 220 } },
  gravity: { name: 'Collapsar', title: 'Light leaves. Slimes do not.', from: [5, 0, 2],
    desc: 'A captive dying star. Its field crushes everything near it and it opens singularities on the road.',
    mods: { dmgX: 2.2, pierce: 100, rangeX: 1.2, detect: true },
    sig: S('vortex', { every: 6, r: 55, pullR: 140, pull: 160, life: 4, mul: 3, dtype: 'magic', color: '#7a6cff', label: 'Collapse' }),
    ability: { id: 'nuke', name: 'Collapse', cd: 55, dmg: 2400, ap: true } },
  hive: { name: 'Golden Hive Empire', title: 'Honey is just gold that learned to fly.', from: [5, 0, 2],
    desc: 'A farm Paragon: a hive-city that pays a fortune every wave and sends a golden swarm at anything that comes close.',
    mods: { income: 7000, kind: 'proj', rate: 0.4, dmg: 12, pierce: 4, speed: 520, range: 170, dtype: 'sharp', homing: true, count: 4, spread: 40, pr: 3 },
    sig: S('fling', { every: 3, n: 10, mul: 2, pierce: 4, homing: true, color: '#f5b700', label: 'Golden swarm' }),
    ability: { id: 'cash', name: 'Royal Tithe', cd: 60, cash: 12000 } },
  beacon: { name: 'Citadel of Valor', title: 'Every tower in sight stands taller.', from: [5, 2, 0],
    desc: 'A commander Paragon. Its banner makes nearby towers hit harder and faster, and its war cry sends them into a frenzy.',
    mods: { buffDmg: 3, buffRate: 0.1, buffPierce: 2, grantDetect: true, buffAp: true, rangeX: 1.3 },
    sig: S('rally', { every: 20, dur: 6, x: 0.6, r: 220, color: '#f43f5e', label: 'War cry' }),
    ability: { id: 'buff', name: 'Last Stand', cd: 60, dur: 15, x: 0.6 } },
  bard: { name: 'Grand Orchestra', title: 'The whole field keeps its time.', from: [2, 5, 0],
    desc: 'A concert hall of sound: its chords shatter slimes, its anthem speeds every tower in reach.',
    mods: { dmgX: 2.4, buffRate: 0.08, buffDmg: 2, ap: true, detect: true, grantDetect: true },
    sig: S('nova', { every: 5, mul: 6, r: 170, stun: 0.6, dtype: 'magic', color: '#e879f9', label: 'Fortissimo' }),
    ability: { id: 'buff', name: 'Grand Finale', cd: 55, dur: 12, x: 0.45 } },
  sundial: { name: 'Clockwork Eternity', title: 'It decides what time it is.', from: [5, 0, 2],
    desc: 'A support Paragon that bends time: towers near it act sooner, and every so often it rewinds the road near it.',
    mods: { buffRate: 0.06, slow: 0.15, rangeX: 1.2, dmg: 10, dot: 10, ap: true },
    sig: S('tide', { every: 12, r: 220, push: 110, mul: 3, stun: 1, dtype: 'magic', color: '#e2b04a', label: 'Rewind' }),
    ability: { id: 'buff', name: 'Stop the Clocks', cd: 60, dur: 12, x: 0.55 } },
  workshop: { name: 'Iron Legion Foundry', title: 'The assembly line marches.', from: [5, 2, 0],
    desc: 'A war factory whose golems are tanks, and which rolls out a walking siege engine every few seconds.',
    mods: { mHpX: 2, mDmgX: 2.5, mMax: 4, rateX: 0.7 },
    sig: S('army', { every: 10, hp: 3000, mul: 6, boom: 4, r: 26, color: '#b45309', label: 'Siege walker' }),
    ability: { id: 'summon', name: 'Deploy Titan', cd: 50, hp: 8000, dmg: 300 } },
  roost: { name: 'Aerie of the Matriarch', title: 'The mother of dragons is a dragon.', from: [5, 2, 0],
    desc: 'The brood\'s matriarch roosts here. Her children rain homing fire; she dives on the strongest slime with dragonfire.',
    mods: { dmgX: 2.2, splash: 20, ap: true, detect: true },
    sig: S('volley', { every: 5, n: 3, mul: 10, r: 110, pick: 'strong', dtype: 'fire', color: '#16a34a', label: 'Dragonfire dive' }),
    ability: { id: 'meteor', name: 'Matriarch\'s Fury', cd: 50, dmg: 10000, r: 220 } },
  orrery: { name: 'Grand Cosmos', title: 'A model of the universe that got the scale right.', from: [5, 2, 0],
    desc: 'An orrery of real moons: orbs hunt everything in reach, planets orbit the tower, and comets fall on the field.',
    mods: { dmgX: 2.2, orbit: true, blades: 4, ap: true, detect: true },
    sig: S('storm', { every: 2.2, n: 4, mul: 6, r: 60, dtype: 'magic', color: '#7c3aed', label: 'Comet fall' }),
    ability: { id: 'nuke', name: 'Cosmic Storm', cd: 55, dmg: 1200, ap: true } },
  mushroom: { name: 'Mycelial Overmind', title: 'Under the whole garden, one mind.', from: [5, 2, 0],
    desc: 'A grove that thinks. It carpets the road with spore mines and pays a tithe every wave.',
    mods: { dmgX: 2.2, trapMax: 12, splash: 15, income: 800, ap: true },
    sig: S('carpet', { every: 4, n: 8, mul: 3, uses: 6, color: '#ef4444', label: 'Spore bloom' }),
    ability: { id: 'barrage', name: 'Sporestorm', cd: 45, n: 40, dmg: 120 } },
  lumen: { name: 'Sanctum of the Ascended', title: 'Peace, at a terrible volume.', from: [5, 2, 0],
    desc: 'A monastery of light. Chi radiates in rings; a radiance burst sears everything near it and restores lives each wave.',
    mods: { dmgX: 2.2, count: 4, pierce: 6, lifeRegen: 10, ap: true },
    sig: S('nova', { every: 5, mul: 7, r: 180, dtype: 'magic', color: '#fde68a', label: 'Radiance' }),
    ability: { id: 'nuke', name: 'Nirvana', cd: 55, dmg: 2000, ap: true } },
};

Object.setPrototypeOf(PARAGONS, null); // no prototype keys (security S3)
