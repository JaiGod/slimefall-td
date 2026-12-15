/**
 * systems/combat.js — damage resolution: immunities, statuses, crits, armor, pops, loot and layered children,
 * plus the "combat impact" event stream (game.fx) the 3D renderer turns into damage numbers, sparks and bursts.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { VET_STARS, FX_CAP, HIT_SAMPLE, DOT_SAMPLE, DOT_REPORT, HEAVY_HIT, PULL_RESIST, SHAKE } from '../../config.js';
import { ENEMIES, REGEN_RANK } from '../../data/enemies.js';
import { PARAGON } from '../../data/paragons.js';

/** What a boss bursts into before its own (behemoth) children are fair: by wave (pop). */
const BOSS_KIDS = { early: ['prism', 'prism', 'prism'], mid: ['crystal', 'crystal', 'crystal', 'crystal'] };

/** damage() flags */
export const CRIT = 1, EXECUTE = 2;

export class CombatSystem {
  // ═════════════════════════ VISUAL EVENTS (game.fx) ═════════════════════════
  /** This step's event budget. Counters reset the first time they are touched in a new step. */
  fxBudget() {
    const b = this._fxB || (this._fxB = { at: -1, n: 0, hit: 0, sampled: 0, death: 0, boom: 0, wave: 0, muzzle: 0 });
    if (b.at !== this.time) { b.at = this.time; b.n = b.hit = b.sampled = b.death = b.boom = b.wave = b.muzzle = 0; }
    return b;
  }
  /** Reserve room for one event of a capped kind; callers only build the event object when this returns true. */
  fxTry(kind) {
    const b = this.fxBudget();
    if (b.n >= FX_CAP.step || b[kind] >= FX_CAP[kind]) return false;
    b.n++; b[kind]++; return true;
  }
  /** Queue an event. `must` events (meteors, level-ups, boss deaths) are rare and never dropped. */
  fxPush(ev, must = false) {
    const b = this.fxBudget();
    if (!must && b.n >= FX_CAP.step) return false;
    b.n++; this.fx.push(ev); return true;
  }
  fxBoom(x, y, r, dtype, power) { if (this.fxTry('boom')) this.fx.push({ type: 'explosion', x, y, r, dtype, power }); }
  fxWave(x, y, r, color) { if (this.fxTry('wave')) this.fx.push({ type: 'shockwave', x, y, r, color }); }
  /** Muzzle flash. Power 0.3 (a pebble) … 2 (a Mk V siege gun); siege towers start where roster towers peak. */
  fxMuzzle(t, boost = 0) {
    if (!this.fxTry('muzzle')) return;
    this.fx.push({ type: 'muzzle', x: t.x, y: t.y, a: t.angle, dtype: t.eff.dtype, id: t.id, def: t.def.id, power: Math.min(2, (t.def.levels ? 0.7 : 0.25) + t.vis * 0.2 + boost) });
  }
  bump(v) { if (v > this.shake) this.shake = Math.min(16, v); }

  // ═════════════════════════ DAMAGE ═════════════════════════
  /** A hit from a tower's attack: immunity, crits, armor, statuses, then damage. */
  hit(e, dmg, s, t, x, y) {
    if (e.dead) return false;
    // `pure` (Sun God Temple): sun-fire burns even what fire cannot
    if (e.def.immune?.includes(s.dtype) && !s.pure) { if (this.rng() < 0.05) this.particles.text(e.x, e.y - 12, 'IMMUNE', '#bbb', 11); return false; }
    if (e.shieldT > 0) { if (this.rng() < 0.1) this.particles.text(e.x, e.y - 20, 'WARPED', '#4fc3f7', 12); return false; }
    // statuses
    if (s.slow) { const f = e.boss ? (s.bossSlow ? 0.5 : 0.2) : e.big ? (s.bossSlow ? 0.8 : 0.5) : 1; e.slowF = Math.max(e.slowF, Math.min(0.9, s.slow) * f); e.slowT = Math.max(e.slowT, s.slowT || 1); }
    if (s.stun) { const f = e.boss ? 0.12 : e.big ? 0.4 : 1; e.stunT = Math.max(e.stunT, s.stun * f); }
    if (s.dot) { if (s.dot >= e.dot || e.dotT <= 0) { e.dot = s.dot * (t?.eff?.dmgMul || 1); e.dotType = s.dtype; e.dotSrc = t; } e.dotT = Math.max(e.dotT, s.dotT || 2); }
    if (s.knock && (!e.big || s.bossKnock)) e.d = Math.max(0, e.d - s.knock * (e.boss ? 0.2 : e.big ? 0.5 : 1) * (e.fly ? PULL_RESIST.fly : 1));
    if (s.shred && e.armor > 0) e.armor = Math.max(0, e.armor - s.shred);
    if (s.brittle) e.brittle = true;
    if (s.strip) { e.phase = false; e.regen = false; }
    if (dmg <= 0) return true;
    let d = dmg * (s.dmgMul || 1), crit = 0;
    if (s.crit && this.rng() < s.crit) { d *= s.critMul || 2; crit = CRIT; if (this.rng() < 0.3) this.particles.text(e.x, e.y - 14, 'CRIT!', '#ffeb3b', 13); }
    const Wx = this.W || {}; d *= 1 + (this.G[s.dtype] || 0) + (Wx[s.dtype] || 0);
    if (e.big) d *= 1 + (s.boss || 0) + this.G.boss;
    if (e.brittle) d += 1;
    if (e.armor > 0 && !s.ap) { const raw = d; d = Math.max(raw * 0.25, raw - e.armor * 1.5); if (d < raw * 0.3 && this.rng() < 0.04) this.particles.text(e.x, e.y - 12, 'ARMOR', '#ccc', 11); }
    if (e.half) d *= 0.5;
    d = this.absorb(e, d, s, t); // enemy shields (EnemyManager)
    if (d <= 0) return true;
    // Bulwark (`hitCap`): no single hit removes more than this share of its health — huge one-shots are wasted on it
    const cap = e.def.hitCap; if (cap && d > e.maxHp * cap) { d = e.maxHp * cap; e.capT = 0.25; }
    this.damage(e, d, t, s.dtype, crit);
    return true;
  }

  /**
   * Apply final damage. `dtype` is the element of a direct hit; callers that omit it (burn / poison ticks in
   * EnemyManager) are reported as damage-over-time. `flags`: CRIT | EXECUTE.
   */
  damage(e, d, t, dtype, flags = 0) {
    if (e.dead) return;
    // credit the tower with the HP actually removed: overkill is not damage (any overflow is credited when it lands on the child layer)
    const removed = d < e.hp ? d : e.hp;
    if (t) { t.dmgDone += removed; if (e.big && removed > 0) this.awardXp(t, (removed / e.maxHp) * 100 * PARAGON.xpBig); }
    e.hp -= d; e.regenT = 0; e.lastHit = this.time; e.hitT = 0.12;
    const kill = e.hp <= 1e-6;
    this.reportHit(e, d, dtype, flags, kill);
    if (kill) this.pop(e, -e.hp, t, dtype);
  }

  /**
   * `hit` event for the renderer. Always reported: crits, executions and heavy hits (≥ 2% of a behemoth's max HP).
   * Everything else is sampled by a plain counter — not the RNG, so drawing less never changes the simulation.
   */
  reportHit(e, d, dtype, flags, kill) {
    const dot = dtype === undefined;
    if (dot) {
      // A burn or poison tick is a fraction of a point four times a second: far too small to read (the number display
      // hides anything under 1). Bank the ticks on the slime and report the running total about once a second instead.
      if (e.dotAt === undefined) e.dotAt = this.time;
      e.dotSum = (e.dotSum || 0) + d;
      if (!kill && this.time - e.dotAt < DOT_REPORT) return;
      d = e.dotSum; e.dotSum = 0; e.dotAt = this.time;
      if (d < 1) return;
    }
    const heavy = !!e.big && d >= e.maxHp * HEAVY_HIT;
    if (flags || heavy) { if (!this.fxTry('hit')) return; }
    else {
      this._hitSeq = (this._hitSeq || 0) + 1;
      if (this._hitSeq % (dot ? DOT_SAMPLE : HIT_SAMPLE) !== 0 || !this.fxTry('sampled')) return;
    }
    const crit = (flags & CRIT) !== 0;
    this.fx.push({ type: 'hit', x: e.x, y: e.y, dmg: d, crit, dtype: dtype || e.dotType || 'sharp', big: heavy, kill, exec: (flags & EXECUTE) !== 0, dot, r: e.r, alt: e.fly ? e.alt || 40 : 0 });
    // only single blows shake the camera; a beam or a burn grinding a boss down must not make it jitter
    if (heavy && !dot) { if (crit) this.bump(SHAKE.critBig); else if (d >= e.maxHp * HEAVY_HIT * 4) this.bump(SHAKE.heavyHit); }
  }

  pop(e, overflow, t, dtype) {
    e.dead = true;
    const def = e.def, s = this.session;
    // cash
    let cash = (def.cash || 1) * this.popCashMul() * (1 + (t?.buffs?.bounty || 0));
    if (def.rare) { cash = def.cash * (1 + this.wave / 30); s.goldens++; this.toast(`🪙 Golden Slime popped! +$${Math.floor(cash)}`); }
    this.gain(cash); s.pops++;
    if (def.secret) { s.ducks++; this.hooks.sfx?.('quack'); }
    if (t) {
      t.pops++; this.awardXp(t, PARAGON.xpPop); s.mastery[t.def.id] = (s.mastery[t.def.id] || 0) + 1;
      if (t.stars < VET_STARS.length && t.pops >= VET_STARS[t.stars]) { t.stars++; this.refreshTower(t); this.particles.text(t.x, t.y - 26, '★'.repeat(t.stars), '#ffd54f', 16); }
      if (t.hero) this.heroXp(t, 1);
      if (t.base.gemChance && this.rng() < t.base.gemChance) { s.gems++; this.particles.text(e.x, e.y, '💎', '#fff', 16); }
    }
    // loot
    const loot = 1 + this.G.loot;
    if (this.rng() < 0.012 * loot * (this.season?.fx?.gel || 1)) s.res.gel++;
    if ((e.type === 'crystal' || e.type === 'prism') && this.rng() < 0.05 * loot) s.res.crystal++;
    if (e.type === 'ember' && this.rng() < 0.05 * loot) s.res.ember++;
    if ((e.pumpkin || this.season?.fx?.candy) && this.rng() < (e.pumpkin ? 0.3 : 0.003)) s.res.candy++;
    if (e.shiny) { s.shinies++; s.gems += 5; this.particles.text(e.x, e.y - 10, '✨ +5💎', '#fff59d', 15); }
    if (def.big) { s.behemoths++; this.bump(def.boss ? SHAKE.boss : 4); this.hooks.sfx?.('boom'); }
    if (def.boss) {
      s.bosses++; s.res.star += 5 + Math.floor(this.wave / 10); if (e.type === 'abyss') s.abyssKills++;
      this.boss = null; this.flash = 0.8; this.emit('bossDefeated', e); this.toast(`🏆 ${def.name} defeated!`);
    }
    // visuals
    const col = def.color === 'rainbow' ? `hsl(${(this.time * 300) % 360},90%,60%)` : def.color;
    this.particles.burst(e.x, e.y, def.big ? 26 : 5, { color: col, speed: def.big ? 220 : 110, life: def.big ? 0.8 : 0.35, size: def.big ? 7 : 3.5 });
    if (def.big || this.fxTry('death')) {
      const ev = { type: 'death', x: e.x, y: e.y, r: e.r, color: col, big: !!def.big, boss: !!def.boss, fly: !!e.fly, alt: e.fly ? e.alt || 40 : 0 };
      if (def.big) this.fxPush(ev, true); else this.fx.push(ev);
      if (def.boss) this.fxPush({ type: 'shockwave', x: e.x, y: e.y, r: 260, color: col }, true);
    }
    this.hooks.sfx?.('pop');
    // children (layered slimes)
    let first = true;
    // a boss bursts into what its wave can take: Prisms early, Crystals until the behemoths are established, then its own children
    const kids = def.boss && this.wave <= 25 ? BOSS_KIDS.early : def.boss && this.wave <= 45 ? BOSS_KIDS.mid : def.children;
    // a child normally continues from its parent's spot; if it travels a different lane (a flyer bursting into ground
    // slimes, should data ever ask for that) it starts at the same share of the way along its own road
    const lane = this.pathOf(e);
    for (let i = 0; i < kids.length; i++) {
      const same = !!ENEMIES[kids[i]].fly === !!e.fly, at = same ? e.d : (e.d / lane.length) * this.paths[e.pi % this.paths.length].length;
      const c = this.spawnEnemy(kids[i], e.pi, Math.max(0, at - i * 7), { phase: e.phase, regen: e.regen, fortified: e.fortified && ENEMIES[kids[i]].big, swift: e.swift }, REGEN_RANK[e.origin] != null ? e.origin : kids[i]);
      if (!c) break;
      c.slowF = e.slowF; c.slowT = e.slowT; c.dotSum = e.dotSum; c.dotAt = e.dotAt; c.dot = 0; c.dotT = 0; /* a burn or poison does not pass to the layers inside: one tick would otherwise eat a whole layered family (v2.1 balance) */ c.brittle = e.brittle; c.hk = e.hk;
      if (first && overflow > 0) { first = false; this.damage(c, overflow, t, dtype ?? e.dotType ?? 'sharp'); }
    }
  }
}
