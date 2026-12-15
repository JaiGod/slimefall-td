/**
 * enemies.js — every slime in the game.
 *
 * Slimes are LAYERED: when one is destroyed it releases its `children`, and any
 * overflow damage carries into the first child. `hp` is per-layer health.
 *
 * Fields:
 *  hp, speed (px/s), r (radius), color, children[], immune[] (damage types),
 *  armor (flat reduction unless the hit has armor-pierce), big (behemoth), fragile (HP never scales: one hit always pops it),
 *  boss (has phases), ai (special behaviour), cash (bonus on destroy)
 *
 * Specialist slimes — each one asks the player for a different answer — are described by data
 * that systems/enemies.js interprets (no per-type code there):
 *  fly + alt     flies a straight air lane from spawn to exit at `alt` px above the ground; traps and
 *                minions cannot reach it. A flyer's children must be flyers too (they inherit its lane).
 *  shield        energy shield in front of HP (scaled like HP). Recharges after SHIELD.delay seconds
 *                without taking damage; energy hits drain it twice as fast; burn/poison tick straight through.
 *  heal          fraction of max HP regrown per second — suspended while burning or poisoned.
 *  summon        { every, n, max }: raises `n` small slimes behind itself every `every` seconds, `max` times.
 *  blink         { frac, dist, cd }: a single hit worth ≥ `frac` of max HP makes it teleport `dist` px
 *                forward (cooldown `cd`). Stunned or frozen slimes cannot blink.
 *  squad         how waves.js fields the type: { cost (wave budget per head), gap:[min,max] s, max, intro (count on its unlock wave) }.
 *                A specialist's `cash` bounty makes up for the pops its squad displaces (cost − RBE), so income per wave is unchanged.
 *  drain         { r, rate }: summons (the Watcher) within r lose `rate` extra seconds of life per second; minions lose health.
 *  hitCap        no single hit removes more than this share of its max health (a ward against one-shots).
 *  tip           one line for the Almanac / wave preview: how to counter it.
 *
 * Damage types: sharp, blast, fire, ice, energy, magic, poison, nature
 */

export const ENEMIES = {
  drip:     { name: 'Drip',      hp: 1,  speed: 62,  r: 9,  color: '#7ed957', children: [] },
  blob:     { name: 'Blob',      hp: 1,  speed: 78,  r: 10, color: '#3fc1c9', children: ['drip'] },
  glob:     { name: 'Glob',      hp: 1,  speed: 98,  r: 11, color: '#4a6cf7', children: ['blob'] },
  ooze:     { name: 'Ooze',      hp: 1,  speed: 150, r: 11, color: '#ffd23f', children: ['glob'] },
  jelly:    { name: 'Jelly',     hp: 1,  speed: 172, r: 12, color: '#ff6fb5', children: ['ooze'] },
  splitter: { name: 'Splitter',  hp: 1,  speed: 108, r: 11, color: '#3b3b52', children: ['jelly', 'jelly'], immune: ['blast'] },
  frosty:   { name: 'Frosty',    hp: 1,  speed: 112, r: 11, color: '#e6f4ff', children: ['jelly', 'jelly'], immune: ['ice'] },
  ember:    { name: 'Emberling', hp: 1,  speed: 108, r: 12, color: '#ff7a29', children: ['jelly', 'jelly'], immune: ['fire'] },
  leaper:   { name: 'Leaper',    hp: 3,  speed: 70,  r: 12, color: '#9be15d', children: ['ooze', 'ooze'], ai: 'leap' },
  shell:    { name: 'Shellback', hp: 7,  speed: 55,  r: 13, color: '#8a8f98', children: ['splitter', 'splitter'], immune: ['sharp'] },
  healer:   { name: 'Mender',    hp: 8,  speed: 60,  r: 13, color: '#a3ffb0', children: ['jelly', 'jelly', 'jelly'], ai: 'heal' },
  prism:    { name: 'Prism',     hp: 2,  speed: 120, r: 13, color: 'rainbow', children: ['splitter', 'frosty', 'ember'] },
  crystal:  { name: 'Crystal',   hp: 14, speed: 72,  r: 15, color: '#b388ff', children: ['prism', 'prism'], armor: 1, immune: ['poison'] },
  disruptor:{ name: 'Disruptor', hp: 40, speed: 50,  r: 16, color: '#ff4d6d', children: ['shell', 'shell'], ai: 'emp' },
  golden:   { name: 'Golden Slime', hp: 25, speed: 150, r: 12, color: '#ffcc00', children: [], noLeak: true, cash: 350, rare: true },
  duck:     { name: 'Rubber Duck', hp: 1, speed: 90, r: 12, color: '#ffe14d', children: [], cash: 1, secret: true },

  // ---- Specialists (fielded in squads by waves.js; see header) -----------
  dart:     { name: 'Dartling',  hp: 1,   speed: 215, r: 8,  color: '#ff5533', children: [], cash: 3, fragile: true,
              squad: { cost: 3, gap: [0.2, 0.35], max: 70, intro: 6 },
              tip: 'Far faster than anything else, but a single hit pops it. Slow it, or cover the road with long range and traps.' },
  wisp:     { name: 'Wisp',      hp: 4,   speed: 72,  r: 10, color: '#cdb4ff', children: [], fly: true, alt: 40, cash: 6,
              squad: { cost: 9, gap: [0.5, 1.0], max: 60, intro: 5 },
              tip: 'Flies straight from the gate to your base, ignoring the road. Traps and minions cannot reach it — keep towers under its lane.' },
  aegis:    { name: 'Aegis',     hp: 12,  speed: 58,  r: 14, color: '#2a9db8', children: ['jelly', 'jelly'], shield: 26, cash: 30,
              squad: { cost: 52, gap: [1.0, 1.8], max: 30, intro: 3 },
              tip: 'An energy shield soaks hits and recharges after 3 s of peace. Energy damage breaks it twice as fast; burn and poison seep through.' },
  mossback: { name: 'Mossback',  hp: 90,  speed: 44,  r: 17, color: '#6f9a3c', children: ['glob', 'glob', 'glob'], heal: 0.06, cash: 50,
              squad: { cost: 150, gap: [2.2, 3.4], max: 16, intro: 1 },
              tip: 'Regrows its health quickly whenever it is not burning or poisoned. Set it alight or poison it — or focus it down in one burst.' },
  blink:    { name: 'Flicker',   hp: 30,  speed: 80,  r: 12, color: '#e04dff', children: ['jelly', 'jelly'], blink: { frac: 0.15, dist: 110, cd: 3 }, cash: 12,
              squad: { cost: 50, gap: [0.9, 1.6], max: 30, intro: 3 },
              tip: 'A heavy hit makes it blink forward. Wear it down with rapid small hits, or stun or freeze it first — it cannot blink while held.' },
  necro:    { name: 'Gravecaller', hp: 70, speed: 40,  r: 15, color: '#4b3a6b', children: ['glob', 'glob'], summon: { every: 4.5, n: 2, max: 7 }, cash: 35,
              squad: { cost: 130, gap: [3.0, 4.5], max: 12, intro: 1 },
              tip: 'Raises fresh slimes behind itself every few seconds. Target it first (Strong) — the longer it lives, the bigger the wave.' },
  gasbag:   { name: 'Gasbag',    hp: 260, speed: 38,  r: 24, color: '#f08a6b', children: ['wisp', 'wisp', 'wisp', 'wisp'], fly: true, alt: 56, big: true, cash: 80,
              squad: { cost: 360, gap: [3.5, 5], max: 8, intro: 1 },
              tip: 'A flying behemoth: slow, tough, and it bursts into Wisps. Needs sustained anti-air — traps and minions cannot touch it.' },

  hollowmaw:{ name: 'Hollowmaw', hp: 70,  speed: 50,  r: 15, color: '#2d2a3e', children: ['glob', 'glob'], drain: { r: 130, rate: 1 }, cash: 30,
              squad: { cost: 120, gap: [2.0, 3.2], max: 14, intro: 2 },
              tip: 'Feeds on summoned things: the Watcher, golems and war machines lose their strength near it. Kill it before your summons reach it.' },
  bulwark:  { name: 'Bulwark',   hp: 180, speed: 44,  r: 18, color: '#7a6a58', children: ['shell', 'shell'], armor: 2, hitCap: 0.06, cash: 45,
              squad: { cost: 280, gap: [2.4, 3.6], max: 12, intro: 2 },
              tip: 'No single hit can take more than 6% of its health: snipers, nukes and the Watcher\'s gaze are wasted on it. Grind it down with many fast hits.' },

  // ---- Behemoths --------------------------------------------------------
  titan:    { name: 'Gloop Titan',   hp: 220,  speed: 40, r: 30, color: '#5b8c5a', children: ['crystal', 'crystal', 'crystal', 'crystal'], big: true, cash: 40 },
  royal:    { name: 'Royal Gel',     hp: 850,  speed: 30, r: 38, color: '#c9a227', children: ['titan', 'titan', 'titan'], big: true, cash: 80 },
  colossus: { name: 'Gel Colossus',  hp: 3800, speed: 22, r: 46, color: '#6a3fa0', children: ['royal', 'royal'], big: true, cash: 200 },

  // ---- Bosses (hp scaled by boss level at spawn) -----------------------
  hydra:  { name: 'Hydra Bloom',     hp: 1500, speed: 22, r: 50, color: '#2fbf71', children: ['crystal', 'crystal', 'crystal'], big: true, boss: true, cash: 500,
            phases: [0.66, 0.33], title: 'The garden itself turns against you.' },
  chrono: { name: 'Chrono Slime',    hp: 5000, speed: 20, r: 50, color: '#4fc3f7', children: ['titan', 'titan', 'titan'], big: true, boss: true, cash: 900,
            phases: [0.75, 0.5, 0.25], title: 'It has already seen how this ends.' },
  abyss:  { name: 'The Abyss King',  hp: 16000, speed: 16, r: 60, color: '#2b1645', children: ['colossus', 'colossus'], big: true, boss: true, cash: 3000,
            phases: [0.66, 0.33], title: 'The Rift opens. Its king steps through.' },
};

Object.setPrototypeOf(ENEMIES, null); // ids from saves and peers are looked up here: no prototype keys (security S3)

/** Single-child chain used by Regen slimes to regrow back toward their origin. */
export const REGEN_PARENT = { drip: 'blob', blob: 'glob', glob: 'ooze', ooze: 'jelly' };
export const REGEN_RANK = { drip: 0, blob: 1, glob: 2, ooze: 3, jelly: 4 };

/** Red-Blob-Equivalent: total layers (lives lost on leak, wave budget). Memoised. */
const rbeCache = Object.create(null);
export function rbe(type) {
  if (rbeCache[type] != null) return rbeCache[type];
  const d = ENEMIES[type];
  let total = d.hp;
  for (const c of d.children) total += rbe(c);
  return (rbeCache[type] = total);
}

/** Wave a type first appears in generated waves (campaign pacing). */
export const UNLOCK_WAVE = {
  drip: 1, blob: 2, glob: 5, ooze: 9, jelly: 13, splitter: 18, frosty: 20, ember: 22,
  leaper: 24, shell: 26, healer: 28, prism: 30, crystal: 34, titan: 38, disruptor: 44,
  royal: 55, colossus: 76,
  // specialists
  dart: 12, wisp: 17, aegis: 23, mossback: 29, blink: 33, necro: 37, hollowmaw: 41, gasbag: 47, bulwark: 52,
};

/** Shield tuning shared by every shielded type. */
export const SHIELD = { delay: 3, rate: 0.5, energyX: 2 };

/** Specialist types in unlock order (waves.js fields these as squads instead of budget filler). */
export const SPECIALISTS = Object.keys(ENEMIES).filter((t) => ENEMIES[t].squad).sort((a, b) => UNLOCK_WAVE[a] - UNLOCK_WAVE[b]);

/** What a Gravecaller raises at a given wave (small layered slimes, tougher later). */
export const summonType = (wave) => (wave < 45 ? 'blob' : wave < 65 ? 'glob' : wave < 85 ? 'ooze' : 'jelly');
