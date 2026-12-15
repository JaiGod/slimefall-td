/**
 * systems/abilities.js — activated tower/hero abilities and consumable powers.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 *
 * Ability ids: frenzy, nuke, freeze, cash, meteor, barrage, summon, buff, tsunami,
 * and the siege Mk V abilities meteorstorm (Arcane), tempest (Nexus), meltdown (Inferno), orbital (Bastion), singularity (Void),
 * sunwrath (Sun God Temple).
 */
import { SHAKE } from '../../config.js';

const TMP = { x: 0, y: 0, a: 0 };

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
    const s = { ...t.eff, dmg: a.dmg || 0, ap: a.ap ?? true, slow: 0, stun: 0, dot: 0, knock: 0, splash: 0, cluster: 0, frag: 0, crit: 0, echo: 0, shock: 0 };
    switch (a.id) {
      case 'frenzy': t.frenzyT = a.dur; t.frenzyX = a.x; this.refreshTower(t); this.rings.push({ x: t.x, y: t.y, r: 10, max: 80, life: 0.5, color: '#ff5252' }); this.fxWave(t.x, t.y, 80, '#ff5252'); break;
      case 'nuke':
        if (a.single) { const e = strongest(); if (e) { this.beams.push({ pts: [e.x, -20, e.x, e.y], color: '#fff', life: 0.3, w: 10, sky: true }); this.fxPush({ type: 'explosion', x: e.x, y: e.y, r: 70, dtype: s.dtype, power: 1.6 }, true); this.hit(e, a.dmg, s, t); } }
        else { for (const e of vis()) this.hit(e, a.dmg, s, t); this.flash = 0.6; this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: 900, color: t.def.color }, true); }
        this.shake = 12; break;
      case 'freeze': for (const e of this.enemies) e.stunT = Math.max(e.stunT, a.dur * (e.boss ? 0.25 : e.big ? 0.6 : 1)); this.flash = 0.3; this.hooks.sfx?.('freeze'); this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: 900, color: '#8fe1ff' }, true); break;
      case 'cash': { const c = a.cash * (a.scale ? 1 + this.wave / 15 : 1); this.gain(c); this.particles.text(t.x, t.y - 30, `+$${Math.floor(c)}`, '#ffd54f', 20); this.hooks.sfx?.('coin'); break; }
      case 'meteor': { const e = strongest(); if (e) this.callMeteor(e.x, e.y, 0.5, { ...s, splash: a.r || 120, pierce: 500, dtype: 'fire', meteor: true }, t); break; }
      case 'barrage': for (let i = 0; i < a.n; i++) this.delayed.push({ t: i * 0.05, fn: () => { const v = vis(); const e = v[Math.floor(this.rng() * v.length)]; if (e) this.explode(e.x, e.y, 34, { ...s, dmg: a.dmg }, t, 20); } }); break;
      case 'summon': { this.spawnMinion(t, { hp: a.hp, dmg: a.dmg, speed: 45, r: 22, emoji: t.hero ? '🦾' : '🤖', boom: 120, big: true }); t.minions--; this.minions[this.minions.length - 1].special = true; break; }
      case 'buff': this.globalBuffT = a.dur; this.globalBuffX = a.x; this.refreshAll(); this.flash = 0.25; this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: 600, color: t.def.color }, true); break;
      case 'tsunami': for (const e of this.enemies) e.d = Math.max(0, e.d - a.push * (e.boss ? 0.15 : e.big ? 0.4 : 1) * (e.fly ? 0.5 : 1)); this.flash = 0.3; this.shake = 8; this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: 900, color: t.def.color }, true); break;

      // ── siege ──
      case 'meteorstorm': { // Arcane Obliterator: meteors walk across the thickest packs on the field
        const ms = { ...s, dmg: a.dmg, splash: a.r, pierce: 200, dtype: 'magic', knock: 30, stun: 0.6, meteor: true };
        for (let i = 0; i < a.n; i++) this.delayed.push({ t: i * (a.dur / a.n), fn: () => {
          const v = vis(); if (!v.length) return;
          // three random candidates, keep the one standing in the biggest crowd
          let best = null, crowd = -1;
          for (let k = 0; k < 3; k++) { const e = v[Math.floor(this.rng() * v.length)], n = this.near(e.x, e.y, a.r).length; if (n > crowd) { crowd = n; best = e; } }
          this.pathOf(best).posAt(best.d + best.curSpeed * 0.7, TMP);
          this.callMeteor(TMP.x, TMP.y, 0.7, ms, t);
        } });
        this.flash = 0.2; break;
      }
      case 'tempest': t.tempestT = a.dur; t.tempestN = 0; this.flash = 0.3; this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: 500, color: '#fff27a' }, true); break;
      case 'sunwrath': t.wrathT = a.dur; t.wrathN = 0; t.heat = 1; this.flash = 0.35; this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: 500, color: '#ffb627' }, true); this.bump(6); break;
      case 'meltdown': t.meltT = a.dur; t.heat = 1; this.rings.push({ x: t.x, y: t.y, r: 10, max: 110, life: 0.5, color: '#ff6a1f' }); this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: 140, color: '#ff6a1f' }, true); this.bump(5); break;
      case 'orbital': { // Railgun Bastion: a kinetic rod from orbit on the strongest slime
        const e = strongest();
        if (!e) { t.abilityCds[a.name] = 1; this.session.abilitiesUsed--; return false; } // nothing to aim at: do not burn the cooldown
        const delay = a.delay || 0.9, big = { ...s, dmg: a.dmg * 0.3, splash: a.r, pierce: 200, dtype: 'energy', stun: 1, meteor: true };
        this.pathOf(e).posAt(e.d + e.curSpeed * delay, TMP);
        const x = TMP.x, y = TMP.y;
        this.fxPush({ type: 'meteor', x, y, r: a.r, delay, dtype: 'energy', color: '#5fd7ff', style: 'orbital' }, true);
        this.delayed.push({ t: delay, fn: () => {
          this.beams.push({ pts: [x, y - 420, x, y], color: '#5fd7ff', life: 0.35, w: 12, kind: 'rail', sky: true });
          if (!e.dead) this.hit(e, a.dmg * 0.7, { ...s, dmg: a.dmg * 0.7, dtype: 'energy' }, t); // the rod itself; the blast adds the rest
          this.explode(x, y, a.r, big, t, 200);
          this.bump(SHAKE.orbital); this.flash = Math.max(this.flash, 0.5);
        } });
        break;
      }
      case 'vigil': { // Watcher Spire Mk V: summon the Watcher now, or keep it out longer
        const w = t.summon && !t.summon.dead ? t.summon : null;
        if (w) { w.life = Math.min(w.life + a.dur, w.max + a.dur); w.max = Math.max(w.max, w.life); w.vigil = a.dur; }
        else {
          const e = this.watcherTarget(t, t.x, t.y);
          if (!e) { t.abilityCds[a.name] = 1; this.session.abilitiesUsed--; return false; }
          this.summonWatcher(t, e, t.eff.summonDur).vigil = a.dur;
        }
        this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: 300, color: '#7f5cff' }, true); break;
      }
      case 'bloodmoon': if (!this.bloodMoon(t, a)) { t.abilityCds[a.name] = 1; this.session.abilitiesUsed--; return false; } break;
      case 'singularity': { // Void Annihilator: one giant black hole on the strongest slime
        const e = strongest();
        if (!e) { t.abilityCds[a.name] = 1; this.session.abilitiesUsed--; return false; }
        const crush = { ...t.eff, dmg: t.eff.dmg * a.mul, pierce: 300 };
        this.openHole(t, e.x, e.y, { r: a.r, pullR: a.pullR, pull: a.pull, life: a.dur, s: crush, blast: { ...crush, dmg: t.eff.dmg * a.implode, stun: 0.5 }, execute: t.eff.execute || 0, big: true });
        this.fxPush({ type: 'shockwave', x: e.x, y: e.y, r: a.pullR, color: t.def.color }, true);
        this.flash = 0.3; this.bump(8); break;
      }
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
        this.callMeteor(e.x, e.y, 0.6, { dmg: 2000, dtype: 'fire', ap: true, splash: 150, pierce: 500, meteor: true }, null); break; }
      default: return false;
    }
    return true;
  }
}
