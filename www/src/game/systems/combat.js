/**
 * systems/combat.js — damage resolution: immunities, statuses, crits, armor, pops, loot and layered children.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { VET_STARS } from '../../config.js';
import { ENEMIES, REGEN_RANK } from '../../data/enemies.js';

export class CombatSystem {
  // ═════════════════════════ DAMAGE ═════════════════════════
  /** A hit from a tower's attack: immunity, crits, armor, statuses, then damage. */
  hit(e, dmg, s, t, x, y) {
    if (e.dead) return false;
    if (e.def.immune?.includes(s.dtype)) { if (this.rng() < 0.05) this.particles.text(e.x, e.y - 12, 'IMMUNE', '#bbb', 11); return false; }
    if (e.shieldT > 0) { if (this.rng() < 0.1) this.particles.text(e.x, e.y - 20, 'WARPED', '#4fc3f7', 12); return false; }
    // statuses
    if (s.slow) { const f = e.boss ? (s.bossSlow ? 0.5 : 0.2) : e.big ? (s.bossSlow ? 0.8 : 0.5) : 1; e.slowF = Math.max(e.slowF, Math.min(0.9, s.slow) * f); e.slowT = Math.max(e.slowT, s.slowT || 1); }
    if (s.stun) { const f = e.boss ? 0.12 : e.big ? 0.4 : 1; e.stunT = Math.max(e.stunT, s.stun * f); }
    if (s.dot) { if (s.dot >= e.dot || e.dotT <= 0) { e.dot = s.dot * (t?.eff?.dmgMul || 1); e.dotType = s.dtype; e.dotSrc = t; } e.dotT = Math.max(e.dotT, s.dotT || 2); }
    if (s.knock && (!e.big || s.bossKnock)) e.d = Math.max(0, e.d - s.knock * (e.boss ? 0.2 : e.big ? 0.5 : 1));
    if (s.shred && e.armor > 0) e.armor = Math.max(0, e.armor - s.shred);
    if (s.brittle) e.brittle = true;
    if (s.strip) { e.phase = false; e.regen = false; }
    if (dmg <= 0) return true;
    let d = dmg * (s.dmgMul || 1);
    if (s.crit && this.rng() < s.crit) { d *= s.critMul || 2; if (this.rng() < 0.3) this.particles.text(e.x, e.y - 14, 'CRIT!', '#ffeb3b', 13); }
    const Wx = this.W || {}; d *= 1 + (this.G[s.dtype] || 0) + (Wx[s.dtype] || 0);
    if (e.big) d *= 1 + (s.boss || 0) + this.G.boss;
    if (e.brittle) d += 1;
    if (e.armor > 0 && !s.ap) { const raw = d; d = Math.max(raw * 0.25, raw - e.armor * 1.5); if (d < raw * 0.3 && this.rng() < 0.04) this.particles.text(e.x, e.y - 12, 'ARMOR', '#ccc', 11); }
    if (e.half) d *= 0.5;
    d = this.absorb(e, d, s, t); // enemy shields (EnemyManager)
    if (d <= 0) return true;
    this.damage(e, d, t);
    return true;
  }

  damage(e, d, t) {
    if (e.dead) return;
    e.hp -= d; e.regenT = 0; e.lastHit = this.time; e.hitT = 0.12;
    if (t) t.dmgDone += d;
    if (e.hp <= 1e-6) this.pop(e, -e.hp, t);
  }

  pop(e, overflow, t) {
    e.dead = true;
    const def = e.def, s = this.session;
    // cash
    let cash = (def.cash || 1) * this.popCashMul() * (1 + (t?.buffs?.bounty || 0));
    if (def.rare) { cash = def.cash * (1 + this.wave / 30); s.goldens++; this.toast(`🪙 Golden Slime popped! +$${Math.floor(cash)}`); }
    this.gain(cash); s.pops++;
    if (def.secret) { s.ducks++; this.hooks.sfx?.('quack'); }
    if (t) {
      t.pops++; s.mastery[t.def.id] = (s.mastery[t.def.id] || 0) + 1;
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
    if (def.big) { s.behemoths++; this.shake = Math.max(this.shake, def.boss ? 16 : 4); this.hooks.sfx?.('boom'); }
    if (def.boss) {
      s.bosses++; s.res.star += 5 + Math.floor(this.wave / 10); if (e.type === 'abyss') s.abyssKills++;
      this.boss = null; this.flash = 0.8; this.emit('bossDefeated', e); this.toast(`🏆 ${def.name} defeated!`);
    }
    // visuals
    const col = def.color === 'rainbow' ? `hsl(${(this.time * 300) % 360},90%,60%)` : def.color;
    this.particles.burst(e.x, e.y, def.big ? 26 : 5, { color: col, speed: def.big ? 220 : 110, life: def.big ? 0.8 : 0.35, size: def.big ? 7 : 3.5 });
    this.hooks.sfx?.('pop');
    // children (layered slimes)
    let first = true;
    const kids = def.boss && this.wave <= 25 ? ['prism', 'prism', 'prism'] : def.children;
    for (let i = 0; i < kids.length; i++) {
      const c = this.spawnEnemy(kids[i], e.pi, Math.max(0, e.d - i * 7), { phase: e.phase, regen: e.regen, fortified: e.fortified && ENEMIES[kids[i]].big, swift: e.swift }, REGEN_RANK[e.origin] != null ? e.origin : kids[i]);
      if (!c) break;
      c.slowF = e.slowF; c.slowT = e.slowT; c.dot = e.dot; c.dotT = e.dotT; c.dotType = e.dotType; c.dotSrc = e.dotSrc; c.brittle = e.brittle;
      if (first && overflow > 0) { first = false; this.damage(c, overflow, t); }
    }
  }
}
