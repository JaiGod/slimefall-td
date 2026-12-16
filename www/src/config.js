/**
 * config.js — global tuning constants. Balance numbers live here or in /data,
 * never hard-coded inside engine logic.
 */

export const VERSION = '2.2.2';
export const W = 1280;            // logical field width  (32 grid units * 40px)
export const H = 720;             // logical field height (18 grid units * 40px)
export const GRID = 40;           // map authoring unit
export const PATH_W = 44;         // visual + collision width of the slime road
export const TOWER_R = 20;        // footprint radius of a tower
export const STEP = 1 / 60;       // fixed simulation step (seconds)
export const MAX_ENEMIES = 1800;  // hard safety cap

/** Per-step budget for one-shot visual events (game.fx). A 1,000-slime wave lands hundreds of hits per step;
 *  the renderer only needs a readable sample. `step` is the overall cap; the rest are per-type caps. */
export const FX_CAP = { step: 60, hit: 22, sampled: 10, death: 14, boom: 10, wave: 8, muzzle: 10 };
/** Of the ordinary (non-crit, non-heavy) hits, 1 in HIT_SAMPLE is reported. Burn/poison ticks are summed per slime and
 *  reported every DOT_REPORT seconds as one number; 1 in DOT_SAMPLE of those totals is shown. */
export const HIT_SAMPLE = 4;
export const DOT_SAMPLE = 2;
export const DOT_REPORT = 1;
/** A hit counts as "heavy" (always reported, bigger number) at this share of a behemoth's max HP. */
export const HEAVY_HIT = 0.02;
/** Pull / knockback resistance. Flying slimes are only half-affected (contract §4.3). */
export const PULL_RESIST = { boss: 0.1, big: 0.35, fly: 0.5 };
/** Camera shake (0–16) for the big moments; ordinary hits never shake. */
export const SHAKE = { heavyHit: 1.5, critBig: 3, rail: 2.5, implosion: 7, meteor: 11, orbital: 14, boss: 16 };

/**
 * Difficulty presets (v2.1, measured with the competent bot — docs/BALANCING.md).
 *  hpX     HP of every slime layer (2.1: all layers, not only the >1 HP ones)
 *  hpWave  + this share of HP per wave after wave 12 (the threat keeps growing faster than the pop income)
 *  bossX   boss HP (replaces hpX for bosses)
 *  speedX  slime speed · costX tower prices · cash / lives at the start
 */
export const DIFFICULTIES = {
  easy:   { id: 'easy',   name: 'Sprout',  emoji: '🌱', cash: 850, lives: 200, costX: 0.85, endWave: 40,  hpX: 0.9,  hpWave: 0.006, bossX: 0.75, speedX: 0.92, gems: 15, xp: 1.0 },
  normal: { id: 'normal', name: 'Bloom',   emoji: '🌼', cash: 700, lives: 150, costX: 1.0,  endWave: 60,  hpX: 1.1,  hpWave: 0.013, bossX: 1.1, speedX: 1.0,  gems: 30, xp: 1.3 },
  hard:   { id: 'hard',   name: 'Thorn',   emoji: '🌵', cash: 650, lives: 100, costX: 1.08, endWave: 80,  hpX: 1.2,  hpWave: 0.015, bossX: 1.35, speedX: 1.06, gems: 55, xp: 1.7 },
  chaos:  { id: 'chaos',  name: 'Chaos',   emoji: '💀', cash: 650, lives: 25,  costX: 1.2,  endWave: 100, hpX: 1.4,  hpWave: 0.018, bossX: 1.6, speedX: 1.12, gems: 100, xp: 2.4 },
};

/** Crosspath rule ("Triad Attunement"): total tiers ≤ 7 and only one path may exceed tier 3.
 *  Allows 5-2-0, 4-2-1, 3-2-2, 3-3-1 … but never 4-3-x or 5-3-x. */
export const MAX_TOTAL_TIERS = 7;
export const HIGH_TIER = 3;

export const SELL_RATE = 0.7;
export const TARGET_MODES = ['first', 'last', 'strong', 'close'];

/** Tower veterancy (in-game evolution) thresholds: pops needed per star. */
export const VET_STARS = [150, 700, 2500, 9000];
export const VET_BONUS = 0.05; // +5% dmg, range and attack speed per star

/** The Watcher (Watcher Spire's summon, systems/summons.js). leash: how far from the spire it may hunt (× range);
 *  reach: how far the eye's gaze reaches; bossX: share of gaze damage a boss takes; minionDrain: share of a minion's
 *  health a Hollowmaw drains per second. */
export const WATCHER = { alt: 70, speed: 170, leash: 1.25, reach: 240, bossX: 0.7, minionDrain: 0.15 };

/** Player levels: xp needed for level n. */
export const xpForLevel = (n) => Math.floor(120 * Math.pow(n, 1.6));
export const PRESTIGE_LEVEL = 50;
