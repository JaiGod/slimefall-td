/**
 * systems/checkpoint.js — mid-game save/restore (the "Continue" button).
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { TOWER_MAP } from '../../data/towers.js';
import { HERO_MAP } from '../../data/heroes.js';
import { WEATHER } from '../../data/meta.js';
import { FUSION_MAP, FUSION_PATH } from './common.js';
import { PARAGONS } from '../../data/paragons.js';
import { TARGET_MODES, VET_STARS } from '../../config.js';

export class CheckpointSystem {
  // ═════════════════════════ SAVE / LOAD (checkpoint) ═════════════════════════
  serialize() {
    return { cfg: this.cfg, wave: this.wave, cash: this.cash, cash2: this.cash2, lives: this.lives, weather: this.weather, reviveUsed: this.reviveUsed, perfectStreak: this.perfectStreak || 0,
      leaked: this.leakedThisGame, altPath: this.altPath, startLives: this.startLives,
      towers: this.towers.map((t) => ({ id: t.def.id, x: t.x, y: t.y, tiers: t.tiers.slice(), target: t.target, pops: t.pops, stars: t.stars, spent: t.spent, owner: t.owner, level: t.level, xp: t.xp, hero: t.hero?.id, fusion: t.fusion?.id, ...(t.offerPts ? { offerPts: t.offerPts, offered: t.offered } : {}),
        ...(t.pxp ? { pxp: Math.round(t.pxp * 10) / 10 } : {}), ...(t.paragon ? { paragon: t.paragon, ppow: t.ppow, sacrificed: t.sacrificed || 0 } : {}) })) };
  }
  /** Restore a checkpoint. It comes from localStorage (save codes) or, online, from the host: every field is validated (security S2). Throws on a malformed checkpoint. */
  restore(cp) {
    const fin = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    if (!cp || typeof cp !== 'object' || !Array.isArray(cp.towers)) throw new Error('bad checkpoint');
    this.wave = Math.max(0, Math.min(500, fin(cp.wave) | 0)); this.cash = fin(cp.cash); this.cash2 = fin(cp.cash2); this.lives = fin(cp.lives, 1);
    this.reviveUsed = !!cp.reviveUsed; this.perfectStreak = Math.max(0, fin(cp.perfectStreak) | 0);
    // without these a continued game forgot its leaks (a "perfect game" after any leak) and dealt slimes to other roads
    this.leakedThisGame = fin(cp.leaked); this.altPath = Math.max(0, fin(cp.altPath) | 0); if (fin(cp.startLives) > 0) this.startLives = cp.startLives;
    this.weather = typeof cp.weather === 'string' && Object.hasOwn(WEATHER, cp.weather) ? cp.weather : 'clear'; this.W = WEATHER[this.weather].fx;
    for (const d of cp.towers.slice(0, 400)) {
      if (!d || typeof d !== 'object' || !Number.isFinite(d.x) || !Number.isFinite(d.y)) continue;
      let t;
      if (d.hero) { if (!Object.hasOwn(HERO_MAP, d.hero)) continue; const h = HERO_MAP[d.hero]; const def = { id: 'hero:' + h.id, name: h.name, emoji: h.emoji, color: h.color, kind: h.base.kind, paths: [], desc: h.lore }; t = this.makeTower(def, d.x, d.y); t.hero = h; t.level = d.level; t.xp = d.xp; }
      else if (d.fusion) { if (!Object.hasOwn(FUSION_MAP, d.fusion)) continue; const f = FUSION_MAP[d.fusion]; const def = { id: 'fusion:' + f.id, name: f.name, emoji: f.emoji, color: f.color, kind: f.stats.kind, paths: [FUSION_PATH], desc: '' }; t = this.makeTower(def, d.x, d.y); t.fusion = f; }
      else { if (!Object.hasOwn(TOWER_MAP, d.id)) continue; t = this.makeTower(TOWER_MAP[d.id], d.x, d.y); }
      const tiers = Array.isArray(d.tiers) && d.tiers.length === 3 && d.tiers.every((n) => Number.isInteger(n) && n >= 0 && n <= 5) ? d.tiers.slice() : [0, 0, 0];
      Object.assign(t, { tiers, target: Number.isInteger(d.target) && d.target >= 0 && d.target < TARGET_MODES.length ? d.target : 0,
        pops: Math.max(0, fin(d.pops)), stars: Math.max(0, Math.min(VET_STARS.length, fin(d.stars) | 0)), spent: Math.max(0, fin(d.spent)), owner: d.owner === 1 ? 1 : 0,
        offerPts: Math.max(0, fin(d.offerPts)), offered: Math.max(0, fin(d.offered)), pxp: Math.max(0, fin(d.pxp)) });
      if (t.hero) { t.level = Math.max(1, Math.min(20, fin(d.level, 1) | 0)); t.xp = Math.max(0, fin(d.xp)); }
      if (fin(d.paragon) > 0 && Object.hasOwn(PARAGONS, t.def.id) && !t.hero && !t.fusion && !t.def.levels) { t.paragon = Math.max(1, Math.min(100, d.paragon | 0)); t.ppow = Math.max(0, fin(d.ppow)); t.pdef = PARAGONS[t.def.id]; t.sigT = 1.5; t.sacrificed = d.sacrificed || 0; }
      t.xpMark = t.dmgDone;
      this.computeBase(t); this.towers.push(t);
    }
    this.refreshAll();
  }
}
