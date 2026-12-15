/**
 * systems/checkpoint.js — mid-game save/restore (the "Continue" button).
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { TOWER_MAP } from '../../data/towers.js';
import { HERO_MAP } from '../../data/heroes.js';
import { WEATHER } from '../../data/meta.js';
import { FUSION_MAP, FUSION_PATH } from './common.js';

export class CheckpointSystem {
  // ═════════════════════════ SAVE / LOAD (checkpoint) ═════════════════════════
  serialize() {
    return { cfg: this.cfg, wave: this.wave, cash: this.cash, cash2: this.cash2, lives: this.lives, weather: this.weather, reviveUsed: this.reviveUsed, perfectStreak: this.perfectStreak || 0,
      leaked: this.leakedThisGame, altPath: this.altPath, startLives: this.startLives,
      towers: this.towers.map((t) => ({ id: t.def.id, x: t.x, y: t.y, tiers: t.tiers, target: t.target, pops: t.pops, stars: t.stars, spent: t.spent, owner: t.owner, level: t.level, xp: t.xp, hero: t.hero?.id, fusion: t.fusion?.id, ...(t.offerPts ? { offerPts: t.offerPts, offered: t.offered } : {}) })) };
  }
  restore(cp) {
    this.wave = cp.wave; this.cash = cp.cash; this.cash2 = cp.cash2 || 0; this.lives = cp.lives; this.reviveUsed = cp.reviveUsed; this.perfectStreak = cp.perfectStreak || 0;
    // without these a continued game forgot its leaks (a "perfect game" after any leak) and dealt slimes to other roads
    this.leakedThisGame = cp.leaked || 0; this.altPath = cp.altPath || 0; if (cp.startLives) this.startLives = cp.startLives;
    this.weather = WEATHER[cp.weather] ? cp.weather : 'clear'; this.W = WEATHER[this.weather].fx;
    for (const d of cp.towers) {
      let t;
      if (d.hero) { const h = HERO_MAP[d.hero]; if (!h) continue; const def = { id: 'hero:' + h.id, name: h.name, emoji: h.emoji, color: h.color, kind: h.base.kind, paths: [], desc: h.lore }; t = this.makeTower(def, d.x, d.y); t.hero = h; t.level = d.level; t.xp = d.xp; }
      else if (d.fusion) { const f = FUSION_MAP[d.fusion]; if (!f) continue; const def = { id: 'fusion:' + f.id, name: f.name, emoji: f.emoji, color: f.color, kind: f.stats.kind, paths: [FUSION_PATH], desc: '' }; t = this.makeTower(def, d.x, d.y); t.fusion = f; }
      else { const def = TOWER_MAP[d.id]; if (!def) continue; t = this.makeTower(def, d.x, d.y); }
      Object.assign(t, { tiers: d.tiers, target: d.target, pops: d.pops, stars: d.stars, spent: d.spent, owner: d.owner || 0, offerPts: d.offerPts || 0, offered: d.offered || 0 });
      this.computeBase(t); this.towers.push(t);
    }
    this.refreshAll();
  }
}
