/**
 * systems/towers.js — placement, tower construction, the stats pipeline (def → base → eff) and hero XP.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { W, H, PATH_W, TOWER_R, VET_BONUS, TARGET_MODES } from '../../config.js';
import { TOWER_MAP } from '../../data/towers.js';
import { HERO_MAP, heroXpFor } from '../../data/heroes.js';
import { dist2 } from '../../util.js';
import { NO_CRIMSON } from './temple.js';
import { DEFAULTS, SUPPORT_KEYS, FUSION_PATH, applyMods } from './common.js';

export class TowerManager {
  // ═════════════════════════ PLACEMENT ═════════════════════════
  canPlace(x, y, ignore = null) {
    if (x < 16 || y < 16 || x > W - 16 || y > H - 16) return false;
    const minPath = (PATH_W / 2 + TOWER_R - 6) ** 2;
    for (const p of this.paths) if (p.distTo2(x, y) < minPath) return false;
    for (const t of this.towers) if (t !== ignore && dist2(x, y, t.x, t.y) < (TOWER_R * 2 - 4) ** 2) return false;
    for (const b of this.blockers) if (dist2(x, y, b.x, b.y) < (b.r + TOWER_R - 4) ** 2) return false;
    return true;
  }

  isBanned(id) {
    if (this.cfg.banned?.includes(id)) return true;
    if (this.mods.has('nofarm') && (id === 'hive' || TOWER_MAP[id]?.kind === 'farm')) return true;
    if (this.cfg.allowed && !this.cfg.allowed.includes(id)) return true;
    return false;
  }

  placeTower(id, x, y) {
    const def = TOWER_MAP[id]; if (!def || this.isBanned(id) || !this.canPlace(x, y)) return null;
    const cost = this.towerCost(id, x, y);
    if (!this.spend(cost)) return null;
    const t = this.makeTower(def, x, y); t.spent = cost;
    this.towers.push(t); this.session.towersPlaced++;
    this.particles.burst(x, y, 14, { color: def.color, speed: 120, life: 0.5 });
    this.fxPush({ type: 'levelup', x, y, level: 1, color: def.color }, true); // a new tower gets the same flourish as an upgrade
    this.refreshAll(); return t;
  }

  placeHero(id, x, y) {
    if (this.mods.has('nohero') || this.cfg.heroAllowed === false) return null;
    if (this.towers.some((t) => t.hero)) return null;
    const h = HERO_MAP[id]; if (!h || !this.canPlace(x, y)) return null;
    const cost = this.heroCost(id); if (!this.spend(cost)) return null;
    const def = { id: 'hero:' + id, name: h.name, emoji: h.emoji, color: h.color, kind: h.base.kind, paths: [], desc: h.lore };
    const t = this.makeTower(def, x, y); t.hero = h; t.level = 1; t.xp = 0; t.spent = cost;
    this.computeBase(t); // makeTower() computed stats before it knew this was a hero: without this the hero stands idle (0 damage) until its first level-up
    this.towers.push(t); this.session.towersPlaced++;
    this.particles.burst(x, y, 14, { color: def.color, speed: 120, life: 0.5 });
    this.fxPush({ type: 'levelup', x, y, level: 1, color: def.color }, true);
    this.refreshAll(); return t;
  }

  makeTower(def, x, y) {
    const t = { id: this.uid(), def, x, y, tiers: [0, 0, 0], target: Math.max(0, TARGET_MODES.indexOf(def.aim)) /* def.aim: default targeting mode */, cd: 0.3, angle: -Math.PI / 2, pops: 0, stars: 0, dmgDone: 0, stun: 0, owner: this.activePlayer,
      frenzyT: 0, frenzyX: 1, abilityCds: {}, orbA: 0, orbHits: new Map(), minions: 0, traps: 0, recoil: 0, base: null, eff: null, buffs: {},
      // siege state: sustained-fire intensity, sustained beam end points, shot counter, open singularities, molten pools, ability timers
      heat: 0, beamTo: null, shots: 0, holes: 0, pools: 0, meltT: 0, tempestT: 0,
      // sun temple: radiance 0..1 (offerings), offering points and $ offered, firing window, sun-fires, Wrath timers
      radiance: 0, offerPts: 0, offered: 0, solarT: 0, fires: 0, wrathT: 0, wrathN: 0,
      // paragons (systems/paragon.js): degree (0 = not a paragon), power, XP points, signature timer
      paragon: 0, ppow: 0, pxp: 0, pdef: null, sigT: 0, ppools: 0,
      // watcher spire (systems/summons.js) and crimson sanctum: the active summon, linked temples
      summon: null, links: [] };
    this.computeBase(t);
    t.pathSamples = [];
    for (let pi = 0; pi < this.paths.length; pi++) for (const s of this.paths[pi].samples) {
      if (s.x > 0 && s.y > 0 && s.x < W && s.y < H) t.pathSamples.push({ ...s, pi });
    }
    return t;
  }

  /** Recompute static stats from def + tiers (+ hero level). */
  computeBase(t) {
    let s;
    if (t.hero) {
      s = { ...DEFAULTS, ...t.hero.base };
      for (let l = 2; l <= t.level; l++) { applyMods(s, t.hero.grow); if (t.hero.milestones[l]) applyMods(s, t.hero.milestones[l]); }
    } else if (t.fusion) {
      s = { ...DEFAULTS, ...t.fusion.stats };
      for (let i = 0; i < t.tiers[0]; i++) applyMods(s, FUSION_PATH.ups[i].mods);
    } else if (t.paragon > 0) {
      s = this.paragonBase(t);
    } else {
      const d = t.def; s = { ...DEFAULTS };
      for (const k of Object.keys(d)) if (!['paths', 'name', 'emoji', 'desc', 'cat', 'id', 'cost', 'color', 'levels', 'aim'].includes(k)) s[k] = d[k];
      // siege towers have a single path, so walk the paths that exist rather than assuming three
      for (let p = 0; p < d.paths.length; p++) for (let i = 0; i < Math.min(t.tiers[p], d.paths[p].ups.length); i++) applyMods(s, d.paths[p].ups[i].mods);
    }
    if (s.dtype === 'sharp') s.pierce += this.G.sharpPierce;
    t.base = s;
    // visual level 1..5 — drives model evolution in the renderers (see docs/ASSETS.md)
    t.vis = t.paragon > 0 ? 6 : t.hero ? Math.min(5, 1 + Math.floor(t.level / 5)) : t.fusion ? Math.min(5, 3 + t.tiers[0])
      : t.def.levels ? Math.min(5, 1 + t.tiers[0]) : [1, 1, 2, 3, 4, 5][Math.max(...t.tiers)];
    // abilities (tier-5 + hero)
    t.abilities = [];
    if (s.ability) t.abilities.push(s.ability);
    if (t.hero) for (const a of t.hero.abilities) if (t.level >= a.lvl) t.abilities.push(a);
    for (const a of t.abilities) if (t.abilityCds[a.name] == null) t.abilityCds[a.name] = a.cd * 0.35;
    this.refreshTower(t);
  }

  /** Dynamic stats = base × globals × weather × veterancy × support buffs × abilities. */
  refreshTower(t) {
    const s = t.base, b = t.buffs, Wx = this.W || {}, vet = t.stars * VET_BONUS;
    const e = { ...s };
    const rateBoost = 1 + this.G.rate + (Wx.rate || 0) + vet + (b.rate || 0) + (this.globalBuffT > 0 ? this.globalBuffX : 0);
    e.rate = s.rate / rateBoost * (t.frenzyT > 0 ? t.frenzyX : 1);
    e.range = s.range * Math.max(0.5, 1 + this.G.range + (Wx.range || 0) + vet + (b.range || 0));
    if (s.sniper || s.global) e.range = 9999;
    // flat damage from supports and relics can at most double a tower's own damage per hit: before 2.1 a +7 Avatar of
    // Valor turned 1-damage rapid towers (and every Inferno tick) into 8× towers
    const flat = this.G.dmg + (b.dmg || 0);
    e.dmg = s.dmg > 0 ? s.dmg + Math.min(flat, s.dmg) : s.dmg;
    if (s.mDmg) e.mDmg = s.mDmg + Math.min(b.dmg || 0, s.mDmg);
    e.pierce = s.pierce + (b.pierce || 0);
    e.trapPierce = (s.trapPierce || 0) + (b.pierce || 0) * 2;
    e.detect = s.detect || b.detect || this.G.detectAll;
    e.ap = s.ap || b.ap;
    e.speed = s.speed * (1 + this.G.projSpeed);
    e.crit = (s.crit || 0) + this.G.crit; e.critMul = s.critMul || 2;
    e.dmgMul = (1 + vet) * this.G.dmgMul;
    if (s.kind === 'solar') { // Sun God Temple: offerings make the whole beam stronger, faster and wider (systems/temple.js)
      const c = t.crimsonFx || NO_CRIMSON; // Crimson Sanctum links (refreshAll → linkSanctums)
      const R = (t.radiance = Math.min(1, (t.offerPts || 0) / (s.offerCap || 1))), k = 1 + ((s.radMax || 0) + c.rad) * R;
      e.dmgMul *= k * (1 + c.dmg); e.rate /= k; e.pierce += Math.round(12 * R) + c.pierce; e.lineW = (s.lineW || 12) + 6 * R;
      e.radMax = (s.radMax || 0) + c.rad;
      if (s.flare && c.flare) e.flare = s.flare * (1 - c.flare);
      if (t.bloodT > 0) e.rate /= 2;
    }
    t.eff = e;
  }

  refreshAll() {
    // support buffs: take the strongest of each buff type in range (no infinite stacking)
    for (const t of this.towers) t.buffs = {};
    for (const s of this.towers) {
      const B = s.base; if (!SUPPORT_KEYS.some((k) => B[k])) continue;
      const r2 = (B.range * (1 + this.G.range)) ** 2;
      for (const t of this.towers) {
        if (t === s || dist2(s.x, s.y, t.x, t.y) > r2) continue;
        const b = t.buffs;
        if (B.buffRate) b.rate = Math.max(b.rate || 0, B.buffRate);
        if (B.buffDmg) b.dmg = Math.max(b.dmg || 0, B.buffDmg);
        if (B.buffRange) b.range = Math.max(b.range || 0, B.buffRange);
        if (B.buffPierce) b.pierce = Math.max(b.pierce || 0, B.buffPierce);
        if (B.grantDetect) b.detect = true;
        if (B.buffAp) b.ap = true;
        if (B.bounty) b.bounty = Math.max(b.bounty || 0, B.bounty);
      }
    }
    this.linkSanctums();
    for (const t of this.towers) this.refreshTower(t);
  }

  // ═════════════════════════ HERO ═════════════════════════
  heroXp(t, amount) {
    if (t.level >= 20) return;
    t.xp += amount * (1 + this.G.heroXp);
    while (t.level < 20 && t.xp >= heroXpFor(t.level)) {
      t.xp -= heroXpFor(t.level); t.level++;
      this.computeBase(t); this.particles.text(t.x, t.y - 30, `LEVEL ${t.level}!`, '#80deea', 16);
      this.fxPush({ type: 'levelup', x: t.x, y: t.y, level: t.vis, color: t.def.color }, true);
      this.particles.burst(t.x, t.y, 20, { color: t.def.color, speed: 150 });
    }
  }
}
