/**
 * systems/abilities.js — activated tower/hero abilities and consumable powers.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */


export class AbilitySystem {
  // ═════════════════════════ ABILITIES ═════════════════════════
  /** All ready/charging abilities on the field (for the HUD). */
  abilityList() {
    const out = [];
    for (const t of this.towers) for (const a of t.abilities) out.push({ t, a, cd: Math.max(0, t.abilityCds[a.name]), max: a.cd * (1 - this.G.abilityCd) });
    return out;
  }

  useAbility(t, a) {
    if (t.abilityCds[a.name] > 0 || this.over) return false;
    t.abilityCds[a.name] = a.cd * (1 - this.G.abilityCd);
    this.session.abilitiesUsed++; this.hooks.sfx?.('ability');
    const vis = () => this.enemies.filter((e) => !e.dead && this.onScreen(e));
    const strongest = () => vis().sort((a, b) => b.rank * 1e6 + b.hp - (a.rank * 1e6 + a.hp))[0];
    const s = { ...t.eff, dmg: a.dmg || 0, ap: a.ap ?? true, slow: 0, stun: 0, dot: 0, knock: 0, splash: 0, cluster: 0, frag: 0, crit: 0 };
    switch (a.id) {
      case 'frenzy': t.frenzyT = a.dur; t.frenzyX = a.x; this.refreshTower(t); this.rings.push({ x: t.x, y: t.y, r: 10, max: 80, life: 0.5, color: '#ff5252' }); break;
      case 'nuke':
        if (a.single) { const e = strongest(); if (e) { this.beams.push({ pts: [e.x, -20, e.x, e.y], color: '#fff', life: 0.3, w: 10 }); this.hit(e, a.dmg, s, t); } }
        else { for (const e of vis()) this.hit(e, a.dmg, s, t); this.flash = 0.6; }
        this.shake = 12; break;
      case 'freeze': for (const e of this.enemies) e.stunT = Math.max(e.stunT, a.dur * (e.boss ? 0.25 : e.big ? 0.6 : 1)); this.flash = 0.3; this.hooks.sfx?.('freeze'); break;
      case 'cash': { const c = a.cash * (a.scale ? 1 + this.wave / 15 : 1); this.gain(c); this.particles.text(t.x, t.y - 30, `+$${Math.floor(c)}`, '#ffd54f', 20); this.hooks.sfx?.('coin'); break; }
      case 'meteor': { const e = strongest(); if (e) { this.shells.push({ sx: e.x, sy: -40, x: e.x, y: e.y, time: 0, delay: 0.5, s: { ...s, splash: a.r || 120, pierce: 500, dtype: 'fire' }, t, star: true }); } break; }
      case 'barrage': for (let i = 0; i < a.n; i++) this.delayed.push({ t: i * 0.05, fn: () => { const v = vis(); const e = v[Math.floor(this.rng() * v.length)]; if (e) this.explode(e.x, e.y, 34, { ...s, dmg: a.dmg }, t, 20); } }); break;
      case 'summon': { this.spawnMinion(t, { hp: a.hp, dmg: a.dmg, speed: 45, r: 22, emoji: t.hero ? '🦾' : '🤖', boom: 120, big: true }); t.minions--; this.minions[this.minions.length - 1].special = true; break; }
      case 'buff': this.globalBuffT = a.dur; this.globalBuffX = a.x; this.refreshAll(); this.flash = 0.25; break;
      case 'tsunami': for (const e of this.enemies) e.d = Math.max(0, e.d - a.push * (e.boss ? 0.15 : e.big ? 0.4 : 1)); this.flash = 0.3; this.shake = 8; break;
    }
    return true;
  }

  /** Consumable powers crafted in the Workshop. */
  usePower(id) {
    switch (id) {
      case 'cashdrop': this.gain(1000, false); break;
      case 'freezebomb': for (const e of this.enemies) e.stunT = Math.max(e.stunT, e.boss ? 1 : 4); this.flash = 0.4; break;
      case 'lifepotion': this.lives += 25; break;
      case 'meteor': { const e = this.enemies.filter((x) => this.onScreen(x)).sort((a, b) => b.rank - a.rank)[0]; if (!e) return false;
        this.shells.push({ sx: e.x, sy: -40, x: e.x, y: e.y, time: 0, delay: 0.6, s: { dmg: 2000, dtype: 'fire', ap: true, splash: 150, pierce: 500 }, t: null, star: true }); break; }
      default: return false;
    }
    return true;
  }
}
