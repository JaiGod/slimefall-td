/**
 * systems/temple.js — the Sun God Temple (`suntemple`, kind `solar`): its burning line beam, sun-fire, Corona flares,
 * sun strikes, the Wrath of the Sun ability, and the altar where the player sacrifices nearby towers for Radiance.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 *
 * Offerings (docs/BALANCING.md "Sun God Temple"):
 *  - only towers whose centre is inside the altar radius (`altarR`), never heroes or other temples, and in co-op only
 *    the temple owner's towers; the UI always asks for explicit confirmation first;
 *  - an offered tower is destroyed with no refund; it adds its full value (`t.spent`) as Radiance points, with
 *    diminishing returns: each $ counts (1 − ALTAR.diminish × current radiance);
 *  - `t.radiance` = points / the current Mark's `offerCap` (capped at 1). Damage × (1 + `radMax` × radiance).
 *    Every Mark raises the cap, so radiance drops a little on an upgrade until the altar is fed again.
 */
import { dist2, segDist2 } from '../../util.js';

export const ALTAR = { diminish: 0.5 };
/** Crimson Sanctum stacking: a temple takes its strongest sanctum in full and the second-strongest at this share; more do nothing. */
export const SANCTUM = { second: 0.25, max: 2 };
export const NO_CRIMSON = Object.freeze({ dmg: 0, rad: 0, offer: 0, trickle: 0, pierce: 0, flare: 0, n: 0 });
const STRIKE_DELAY = 0.8;              // seconds from a sun strike's warning to its impact
const SUNFIRE_TICK = 0.4, MAX_FIRES = 5;
const TMP = { x: 0, y: 0, a: 0 };

export class SunTempleSystem {
  /** Per-step upkeep: heat, Corona flares and the Wrath of the Sun ability. Called from updateTower before the cooldown check. */
  updateSolar(t, dt) {
    const s = t.eff, c = t.crimsonFx;
    if (c?.trickle && this.waveActive) t.offerPts = Math.min((t.offerPts || 0) + c.trickle * dt, (s.offerCap || 1) * 1.0001); // Ember Tithe
    if (t.bloodT > 0) { t.bloodT -= dt; if (t.bloodT <= 0) this.refreshTower(t); }
    if (t.solarT > 0) { t.solarT -= dt; t.heat = Math.min(1, t.heat + dt / 4); } else t.heat = Math.max(0, t.heat - dt / 2);
    if (s.flare) {
      t.flareT = (t.flareT ?? s.flare) - dt;
      if (t.flareT <= 0) {
        const list = this.near(t.x, t.y, s.flareR);
        if (list.length) this.solarFlare(t, list); else t.flareT = 0.25;
      }
    }
    if (t.wrathT > 0) {
      const a = s.ability; t.wrathT -= dt; t.wrathN -= dt;
      while (t.wrathN <= 0 && a) {
        t.wrathN += a.gap || 0.3;
        // the biggest slime on the field, or a random one when only small ones are left
        let best = null, bv = -1;
        for (const e of this.enemies) { if (e.dead || !this.onScreen(e)) continue; const v = e.big ? e.rank * 1e6 + e.hp + this.rng() * 1e5 : this.rng(); if (v > bv) { bv = v; best = e; } }
        if (!best) break;
        this.pathOf(best).posAt(best.d + best.curSpeed * STRIKE_DELAY, TMP);
        this.callMeteor(TMP.x, TMP.y, STRIKE_DELAY, this.sub(t, 'wrath'), t, 'solar');
      }
    }
  }

  /** The beam: burns everything standing on a line through the target (up to `pierce` slimes). */
  fireSolar(t, target) {
    const s = t.eff, len = s.range * 1.15, ca = Math.cos(t.angle), sa = Math.sin(t.angle), ex = t.x + ca * len, ey = t.y + sa * len, w = s.lineW || 12;
    const k = 1 + 0.25 * t.heat; // a temple that has been burning a while burns a quarter hotter
    const list = this.near(t.x, t.y, len).filter((e) => !e.dead && (!e.phase || s.detect) && this.onScreen(e) && segDist2(e.x, e.y, t.x, t.y, ex, ey) < (e.r + w) ** 2);
    list.sort((a, b) => dist2(a.x, a.y, t.x, t.y) - dist2(b.x, b.y, t.x, t.y));
    if (!list.includes(target)) list.unshift(target);
    const n = Math.min(list.length, s.pierce || 1);
    this.hit(target, s.dmg * k, s, t);
    for (let i = 0, m = 0; i < list.length && m < n - 1; i++) { const e = list[i]; if (e === target) continue; m++; this.hit(e, s.dmg * k * 0.75, s, t); }
    this.beams.push({ pts: [t.x, t.y, ex, ey], color: '#ffd166', life: 0.2, w: 4 + 5 * (t.radiance || 0), kind: 'solar' });
    t.solarT = s.rate + 0.4;
    if (s.sunfire && !target.fly) this.dropSunfire(t, target.x, target.y);
    if (((s.strikeEvery && ++t.shots % s.strikeEvery === 0) || t.bloodT > 0) && !target.dead) { // Blood Moon: every beam strikes
      this.pathOf(target).posAt(target.d + target.curSpeed * STRIKE_DELAY, TMP);
      this.callMeteor(TMP.x, TMP.y, STRIKE_DELAY, this.sub(t, 'sunstrike'), t, 'solar');
    }
    this.hooks.sfx?.('zap');
  }

  /** Corona (Mk IV+): a ring of solar fire bursts from the temple and hits everything close to it. */
  solarFlare(t, list) {
    const s = t.eff, fs = this.sub(t, 'flare');
    let n = 0;
    for (const e of list) { if (n++ >= 60) break; this.hit(e, fs.dmg, fs, t); }
    t.flareT = s.flare;
    this.fxPush({ type: 'explosion', x: t.x, y: t.y, r: s.flareR, dtype: 'fire', power: 1.2 }, true);
    this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: s.flareR, color: '#ffb627' }, true);
    this.rings.push({ x: t.x, y: t.y, r: 10, max: s.flareR, life: 0.45, color: '#ffb627' });
    this.particles.burst(t.x, t.y, 18, { color: '#ffb627', speed: s.flareR * 2.5, life: 0.45, size: 5 });
    this.bump(3); this.hooks.sfx?.('boom');
  }

  /** Mk III+: sun-fire left on the road where the beam's target stood (ground slimes only). */
  dropSunfire(t, x, y) {
    const s = t.eff;
    for (const z of this.zones) if (z.type === 'sunfire' && z.t === t && dist2(z.x, z.y, x, y) < (s.sunfireR * 0.8) ** 2) { z.life = z.max; return; }
    if ((t.fires || 0) >= MAX_FIRES) return;
    this.zones.push({ type: 'sunfire', x, y, r: s.sunfireR, life: 3, max: 3, t, s: this.sub(t, 'sunfire'), tick: SUNFIRE_TICK, dead: false });
    t.fires = (t.fires || 0) + 1;
  }
  tickSunfire(z, dt) {
    z.life -= dt; z.tick -= dt;
    if (z.tick <= 0) { z.tick = SUNFIRE_TICK; let n = 0; for (const e of this.near(z.x, z.y, z.r, true)) { if (n++ >= 30) break; this.hit(e, z.s.dmg, z.s, z.t); } }
  }

  // ═════════════════════════ CRIMSON SANCTUM ═════════════════════════
  isSanctum(t) { return !!t && !t.hero && !t.fusion && t.def.id === 'sanctum'; }

  /**
   * Link every Crimson Sanctum to the Sun God Temples inside its aura (refreshAll, every 0.5 s): sets `sanctum.links`
   * (temple ids, for the renderers' ley lines) and each temple's `crimsonFx` (combined effect) and `crimson` (0..1 glow).
   * Stacking: the strongest sanctum counts in full, the second at SANCTUM.second, any more not at all.
   */
  linkSanctums() {
    let any = false;
    for (const t of this.towers) { if (this.isTemple(t)) { t.crimsonList = null; } if (this.isSanctum(t)) { t.links = []; any = true; } }
    if (!any) { for (const t of this.towers) if (t.crimsonFx) { t.crimsonFx = null; t.crimson = 0; } return; }
    for (const s of this.towers) {
      if (!this.isSanctum(s)) continue;
      const r2 = (s.base.range * (1 + this.G.range)) ** 2;
      for (const t of this.towers) {
        if (!this.isTemple(t) || dist2(s.x, s.y, t.x, t.y) > r2 || (this.cfg.coop && t.owner !== s.owner)) continue;
        s.links.push(t.id); (t.crimsonList || (t.crimsonList = [])).push(s);
      }
    }
    for (const t of this.towers) {
      if (!this.isTemple(t)) continue;
      const L = t.crimsonList;
      if (!L) { t.crimsonFx = null; t.crimson = 0; continue; }
      L.sort((a, b) => b.tiers[0] - a.tiers[0] || b.id - a.id);
      const c = { dmg: 0, rad: 0, offer: 0, trickle: 0, pierce: 0, flare: 0, n: Math.min(L.length, SANCTUM.max) };
      for (let i = 0; i < c.n; i++) {
        const b = L[i].base, k = i === 0 ? 1 : SANCTUM.second;
        c.dmg += (b.sanctDmg || 0) * k; c.rad += (b.sanctRad || 0) * k; c.offer += (b.sanctOffer || 0) * k; c.trickle += (b.sanctTrickle || 0) * k;
        c.pierce += Math.round((b.sanctPierce || 0) * k); c.flare = Math.max(c.flare, (b.sanctFlare || 0) * k);
      }
      t.crimsonFx = c; t.crimson = Math.min(1, 0.35 + 0.65 * (L[0].tiers[0] / 4));
    }
  }

  /** The sanctum's own small ember bolt. */
  updateSanctum(t, dt) {
    const s = t.eff;
    t.cd -= dt; if (t.cd > 0) return;
    const target = this.pickTarget(t, this.near(t.x, t.y, s.range));
    if (!target) { t.cd = 0.1; return; }
    t.angle = Math.atan2(target.y - t.y, target.x - t.x); t.recoil = 1;
    this.hit(target, s.dmg, s, t);
    this.beams.push({ pts: [t.x, t.y, target.x, target.y], color: '#ff3b4e', life: 0.12, w: 2.5, kind: 'laser' });
    this.fxMuzzle(t);
    t.cd = s.rate;
  }

  /** Blood Moon (Mk V ability): every linked temple fires twice as fast and strikes with every beam. */
  bloodMoon(t, a) {
    let n = 0;
    for (const o of this.towers) if (t.links.includes(o.id)) { o.bloodT = a.dur; o.heat = 1; this.refreshTower(o); n++; this.fxPush({ type: 'shockwave', x: o.x, y: o.y, r: 160, color: '#c8102e' }, true); }
    this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: 400, color: '#c8102e' }, true);
    this.flash = Math.max(this.flash, 0.3); this.bump(5);
    return n;
  }

  // ═════════════════════════ ALTAR ═════════════════════════
  isTemple(t) { return !!t && !t.hero && !t.fusion && t.def.id === 'suntemple'; }

  /** Radiance (0..1) a temple would have with `pts` offering points at its current Mark. */
  radianceOf(t, pts = t.offerPts || 0) { const cap = t.base?.offerCap || 1; return Math.min(1, pts / cap); }

  /** Points a tower worth `value` adds when offered at radiance `r` (diminishing returns). */
  offerPoints(value, r, temple) { return value * (1 - ALTAR.diminish * r) * (1 + (temple?.crimsonFx?.offer || 0)); }

  /** Towers that may be offered to this temple, each with what it would add on its own. */
  offeringsFor(temple) {
    if (!this.isTemple(temple)) return [];
    const R = temple.eff.altarR || 150, r0 = this.radianceOf(temple), out = [];
    for (const t of this.towers) {
      if (t === temple || t.hero || this.isTemple(t)) continue;
      if (this.cfg.coop && t.owner !== temple.owner) continue;
      if (dist2(t.x, t.y, temple.x, temple.y) > R * R) continue;
      const pts = this.offerPoints(t.spent || 0, r0, temple);
      out.push({ t, value: t.spent || 0, gain: this.radianceOf(temple, (temple.offerPts || 0) + pts) - r0 });
    }
    return out.sort((a, b) => b.value - a.value);
  }

  /** What offering `victims` together would do: { value, radiance (after), gain }. */
  previewOffering(temple, victims) {
    let pts = temple.offerPts || 0, value = 0;
    for (const v of victims) { const r = this.radianceOf(temple, pts); pts += this.offerPoints(v.spent || 0, r, temple); value += v.spent || 0; }
    const r0 = this.radianceOf(temple), r1 = this.radianceOf(temple, pts);
    return { value, radiance: r1, gain: r1 - r0, dmg: (temple.eff.radMax || 0) * (r1 - r0) };
  }

  /**
   * Sacrifice towers on the temple's altar. Call only after the player has confirmed (the UI does). Invalid victims are
   * skipped. Returns the number of towers offered.
   */
  sacrifice(temple, victims) {
    if (!this.isTemple(temple) || !this.towers.includes(temple) || this.over) return 0;
    const ok = new Set(this.offeringsFor(temple).map((o) => o.t));
    let n = 0;
    for (const v of victims) {
      if (!ok.has(v) || !this.towers.includes(v)) continue;
      const value = v.spent || 0;
      temple.offerPts = (temple.offerPts || 0) + this.offerPoints(value, this.radianceOf(temple), temple);
      temple.offered = (temple.offered || 0) + value;
      temple.radiance = this.radianceOf(temple);
      // the tower leaves the field exactly as if sold, but nothing is paid back
      this.towers = this.towers.filter((x) => x !== v);
      this.traps = this.traps.filter((x) => x.t !== v);
      this.minions = this.minions.filter((m) => m.t !== v);
      this.dropZones(v);
      this.fxPush({ type: 'sacrifice', x: v.x, y: v.y, tx: temple.x, ty: temple.y, value, color: v.def.color, def: v.def.id, vis: v.vis, id: v.id }, true);
      this.particles.burst(v.x, v.y, 20, { color: '#ffb627', speed: 140, life: 0.7, size: 5 });
      this.rings.push({ x: temple.x, y: temple.y, r: 8, max: 70, life: 0.5, color: '#ffb627' });
      n++;
    }
    if (!n) return 0;
    this.session.sacrifices = (this.session.sacrifices || 0) + n;
    this.flash = Math.max(this.flash, 0.2); this.bump(4);
    this.hooks.sfx?.('ability');
    this.refreshAll();
    this.emit('sacrifice', { temple, n, radiance: temple.radiance });
    return n;
  }
}
