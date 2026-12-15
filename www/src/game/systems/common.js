/**
 * systems/common.js — constants and pure helpers shared by every game system.
 */
import { W, H } from '../../config.js';
import { RELICS, FUSIONS } from '../../data/meta.js';
import { prestigeBonus } from '../../save.js';

let NEXT_ID = 1;
/** Unique id for towers and enemies (stable within a page session). */
export const nextId = () => NEXT_ID++;
export const CELL = 80;
export const COLS = Math.ceil(W / CELL) + 2;
export const ROWS = Math.ceil(H / CELL) + 2;
// lookups that take ids from saves or peers have no prototype (security S3): FUSION_MAP['constructor'] is undefined
export const RELIC_MAP = Object.assign(Object.create(null), Object.fromEntries(RELICS.map((r) => [r.id, r])));
export const FUSION_MAP = Object.assign(Object.create(null), Object.fromEntries(FUSIONS.map((f) => [f.id, f])));
export const FUSION_PATH = { name: 'Ascension', ups: [
  { name: 'Resonance', cost: 3000, mods: { dmgX: 1.5, rangeX: 1.1 }, desc: '+50% damage, +10% range' },
  { name: 'Harmonic Core', cost: 9000, mods: { dmgX: 1.6, rateX: 0.8 }, desc: '+60% damage, faster attacks' },
  { name: 'Transcendence', cost: 28000, mods: { dmgX: 2, rateX: 0.7, pierceX: 1.5 }, desc: 'Double damage, much faster, +50% pierce' },
] };
export const BOSS_HP = { hydra: 1, chrono: 1.05, abyss: 2.2 };
/** Boss HP = BOSS_BASE × (wave / 20)^BOSS_GROWTH × BOSS_HP[type] × difficulty bossX (enemies.js bossHp). */
export const BOSS_BASE = 520, BOSS_GROWTH = 2.3;
export const DEFAULTS = { range: 120, rate: 1, dmg: 0, pierce: 1, speed: 400, count: 1, spread: 0, dtype: 'sharp', pr: 5, splash: 0, chain: 0, chainR: 80 };
export const SUPPORT_KEYS = ['buffRate', 'buffDmg', 'buffRange', 'buffPierce', 'grantDetect', 'buffAp', 'discount', 'bounty'];

/** Apply an upgrade's mod object to a stat block (see towers.js header for the mini-language). */
export function applyMods(s, m) {
  const replace = m.kind !== undefined; // a kind change redefines core numbers
  for (const k in m) {
    const v = m[k];
    if (k.endsWith('X') && typeof v === 'number') { const key = k.slice(0, -1); s[key] = (s[key] ?? DEFAULTS[key] ?? 0) * v; }
    else if (typeof v === 'number' && !replace && typeof s[k] === 'number') s[k] += v;
    else s[k] = v;
  }
}

/** Fold research + relics + prestige into one global effect block. */
export function computeGlobals(profile, relicIds = []) {
  const G = { popCash: 0, startCash: 0, startLives: 0, range: 0, rate: 0, dmg: 0, boss: 0, enemySpeed: 0, enemyHp: 0, abilityCd: 0, sharpPierce: 0,
    crit: 0, discount: 0, sell: 0, heroXp: 0, projSpeed: 0, farm: 0, loot: 0, revive: 0, piggy: 0, detectAll: false, dmgMul: 1, cashMul: 1 };
  const R = profile?.researchLv || {};
  G.startCash += 60 * (R.cash || 0); G.startLives += 8 * (R.lives || 0); G.discount += 0.01 * (R.discount || 0); G.sell += 0.03 * (R.sell || 0);
  G.heroXp += 0.08 * (R.heroxp || 0); G.projSpeed += 0.05 * (R.speed || 0); G.crit += 0.01 * (R.crit || 0); G.farm += 0.04 * (R.farm || 0);
  G.abilityCd += 0.03 * (R.ability || 0); G.boss += 0.05 * (R.boss || 0); G.loot += 0.1 * (R.loot || 0);
  for (const id of relicIds) {
    const fx = RELIC_MAP[id]?.fx; if (!fx) continue;
    for (const k in fx) { if (typeof fx[k] === 'boolean') G[k] = G[k] || fx[k]; else G[k] = (G[k] || 0) + fx[k]; }
  }
  if (profile) { const pb = prestigeBonus(profile); G.cashMul += pb.cash; G.dmgMul += pb.dmg; }
  return G;
}

/** Copy every method/getter of the given system classes onto a target class. */
export function mixin(target, ...systems) {
  for (const s of systems) for (const k of Object.getOwnPropertyNames(s.prototype)) {
    if (k !== 'constructor') Object.defineProperty(target.prototype, k, Object.getOwnPropertyDescriptor(s.prototype, k));
  }
}
