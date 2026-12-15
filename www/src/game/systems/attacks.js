/**
 * systems/attacks.js — tower attack logic and every attack carrier (projectiles, shells, traps, orbit blades, minions).
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { W, H, PULL_RESIST, SHAKE } from '../../config.js';
import { dist2, segDist2, TAU, clamp } from '../../util.js';
import { EXECUTE } from './combat.js';

const TMP = { x: 0, y: 0, a: 0 };      // scratch for Path.posAt
const METEOR_DELAY = 0.9;              // seconds between the warning reticle and the impact
const HEAT_KEEP = 0.4;                 // share of heat an Inferno Forge keeps when its beam has to move to a new target
const RELOCK = 0.3;                    // seconds a forge needs to swing its beam onto the next target
const HEAT_COOL = 1.5;                 // seconds for an idle forge to cool from full heat
const SPLIT_SHARE = 0.6;               // power of a forge's second beam
const POOL_TICK = 0.4, FIELD_TICK = 0.5;
const MAX_POOLS = 6;

/**
 * Stat blocks for a tower's secondary effects, derived from its current stats `s`.
 * Built on demand by AttackSystem.sub() and cached until the tower's stats change.
 */
const SUB = {
  // arcane
  echo: (s) => ({ ...s, dmg: s.dmg * s.echo, knock: s.knock * 0.5, echo: 0, shock: 0, cluster: 0, frag: 0 }),
  shock: (s) => ({ dtype: s.dtype, stun: s.shock, knock: s.knock * 0.5 }),
  meteor: (s) => ({ ...s, dmg: s.dmg * s.meteorMul, splash: s.meteorR, pierce: 200, knock: s.knock * 2, stun: 0.8, echo: 0, shock: 0, meteor: true }),
  // nexus
  fork: (s) => ({ ...s, dmg: s.dmg * 0.5 }),
  field: (s) => ({ ...s, dmg: s.dmg * s.field, stun: 0, slow: 0.3, slowT: 0.8 }),
  storm: (s) => ({ ...s, dmg: s.dmg * s.storm, splash: 46, stun: Math.max(s.stun || 0, 0.4) }),
  tempest: (s) => ({ ...s, dmg: s.dmg * (s.ability?.mul || 4), splash: 56, stun: 0.5 }),
  // inferno
  pool: (s) => ({ ...s, dmg: s.dmg * 2 }),
  // bastion: the shockwave is the slug's energy bleeding sideways — no crits of its own
  impact: (s) => ({ ...s, dmg: s.dmg * s.impact, crit: 0 }),
  // void
  crush: (s) => ({ ...s }),
  implode: (s) => ({ ...s, dmg: s.dmg * s.implode, stun: 0.3 }),
  // sun temple (systems/temple.js)
  sunfire: (s) => ({ ...s, dmg: s.dmg * s.sunfire, stun: 0, slow: 0, knock: 0 }),
  flare: (s) => ({ ...s, dmg: s.dmg * (s.flareMul || 1), knock: 12 }),
  sunstrike: (s) => ({ ...s, dmg: s.dmg * (s.strikeMul || 3), splash: s.strikeR || 90, pierce: 200, meteor: true }), // (Blood Moon calls strikes below Mk V)
  // watcher (systems/summons.js): the gaze drains shields like energy; Mk IV+ bursts on impact
  gaze: (s) => ({ ...s, gaze: true }),
  gazeburst: (s) => ({ ...s, dmg: s.dmg * (s.gazeBurst || 0), gaze: true, crit: 0 }),
  wrath: (s) => ({ ...s, dmg: s.dmg * (s.ability?.mul || 5), splash: s.ability?.r || 110, pierce: 200, meteor: true, stun: 0.4 }),
};

export class AttackSystem {
  /** Cached derived stats for a tower's secondary effect (see SUB). `t.eff` is replaced on every refresh, which invalidates the cache. */
  sub(t, key) {
    if (t.subOf !== t.eff) { t.subOf = t.eff; t.subs = {}; }
    return t.subs[key] || (t.subs[key] = SUB[key](t.eff));
  }

  // ═════════════════════════ TOWERS ═════════════════════════
  updateTower(t, dt) {
    if (t.frenzyT > 0) { t.frenzyT -= dt; if (t.frenzyT <= 0) this.refreshTower(t); }
    for (const a of t.abilities) if (t.abilityCds[a.name] > 0) t.abilityCds[a.name] -= dt;
    if (t.recoil > 0) t.recoil -= dt * 4;
    if (t.stun > 0) { t.stun -= dt; if (t.beamTo) { t.beamTo = null; t.lock = t.lock2 = null; } if (t.heat > 0) t.heat = Math.max(0, t.heat - dt / HEAT_COOL); return; }
    const s = t.eff;
    if (t.paragon > 0) this.updateParagon(t, dt);
    if (s.kind === 'watcher') { this.updateWatcherSpire(t, dt); return; }
    if (s.kind === 'sanctum') { this.updateSanctum(t, dt); return; }
    // orbiting blades (Bladewheel, Arcane Orrery path 2)
    if (s.kind === 'orbit' || (s.orbit && s.blades)) this.updateOrbit(t, dt);
    if (s.kind === 'orbit' || s.kind === 'support' || s.kind === 'farm') return;
    if (s.kind === 'siegebeam') { this.updateSiegeBeam(t, dt); return; }
    if (s.field || s.storm || t.tempestT > 0) this.updateNexus(t, dt);
    if (s.kind === 'solar') this.updateSolar(t, dt);
    t.cd -= dt;
    // t.heat doubles as a "charge" read-out for the models: rails glow as the capacitors refill, the void core while a hole is open
    if (s.rail) t.heat = t.cd > 0 ? 1 - Math.min(1, t.cd / s.rate) : 1;
    else if (s.kind === 'vortex') t.heat = t.holes > 0 ? Math.min(1, t.heat + dt * 3) : Math.max(0, t.heat - dt * 1.5);
    if (t.cd > 0) return;
    switch (s.kind) {
      case 'proj': case 'beam': case 'mortar': {
        const list = s.range > 2000 ? this.enemies : this.near(t.x, t.y, s.range);
        const target = this.pickTarget(t, list);
        if (!target) { t.cd = 0.05; return; }
        t.angle = Math.atan2(target.y - t.y, target.x - t.x); t.recoil = 1;
        if (s.kind === 'proj') this.fireProj(t, target); else if (s.kind === 'beam') this.fireBeam(t, target); else this.fireMortar(t, target, list);
        this.fxMuzzle(t);
        t.cd = s.rate; break;
      }
      case 'aoe': {
        const list = this.near(t.x, t.y, s.range, !!s.ground).filter((e) => this.onScreen(e)); // `ground`: a ground pound cannot reach flyers
        if (!list.length) { t.cd = 0.05; return; }
        let targets = list;
        if (s.cone) {
          const tg = this.pickTarget(t, list); if (!tg) { t.cd = 0.05; return; }
          t.angle = Math.atan2(tg.y - t.y, tg.x - t.x);
          targets = list.filter((e) => { let da = Math.atan2(e.y - t.y, e.x - t.x) - t.angle; da = Math.atan2(Math.sin(da), Math.cos(da)); return Math.abs(da) < 0.6; });
          for (let i = 0; i < 3; i++) this.particles.spawn(t.x, t.y, { a: t.angle + (this.rng() - 0.5) * 1.1, speed: s.range * 2.2, life: 0.4, color: i ? '#ffb347' : '#ff5722', size: 6, drag: 1 });
          this.fxMuzzle(t);
        } else { this.rings.push({ x: t.x, y: t.y, r: 8, max: s.range, life: 0.35, color: t.def.color }); this.fxWave(t.x, t.y, s.range, t.def.color); }
        let n = 0;
        for (const e of targets) { if (n++ >= s.pierce) break; this.hit(e, s.dmg, s, t); }
        if (s.frag) this.frag(t, t.x, t.y, s.frag);
        if (s.dtype === 'ice') this.hooks.sfx?.('freeze');
        t.cd = s.rate; t.recoil = 1; break;
      }
      case 'aura': {
        const list = this.near(t.x, t.y, s.range, !!s.ground); let n = 0;
        for (const e of list) { if (n++ >= s.pierce) break; this.hit(e, s.dmg, s, t); }
        t.cd = s.rate; break;
      }
      case 'trap': {
        if (t.traps < (s.trapMax || 10) && t.pathSamples.length) {
          const r2 = s.range * s.range, cand = t.pathSamples.filter((p) => dist2(p.x, p.y, t.x, t.y) <= r2);
          if (cand.length) {
            const p = cand[Math.floor(this.rng() * cand.length)];
            this.traps.push({ x: p.x + (this.rng() - 0.5) * 16, y: p.y + (this.rng() - 0.5) * 16, uses: s.trapPierce || s.pierce, t, s, hit: new Set(), life: 90, born: this.time });
            t.traps++;
          }
        }
        t.cd = s.rate; break;
      }
      case 'summon': {
        if (t.minions < s.mMax) this.spawnMinion(t, { hp: s.mHp, dmg: s.mDmg, speed: s.mSpeed, r: s.mR, emoji: s.mEmoji || '🤖', boom: s.mBoom, chain: s.mChain });
        t.cd = s.rate; break;
      }
      case 'solar': { // Sun God Temple (systems/temple.js)
        const target = this.pickTarget(t, this.near(t.x, t.y, s.range));
        if (!target) { t.cd = 0.05; return; }
        t.angle = Math.atan2(target.y - t.y, target.x - t.x); t.recoil = 1;
        this.fireSolar(t, target); this.fxMuzzle(t);
        t.cd = s.rate; break;
      }
      case 'vortex': {
        if (t.holes >= (s.holes || 1)) { t.cd = 0.1; return; }
        let list = this.near(t.x, t.y, s.range);
        // a second singularity goes to slimes the first is not already holding
        if (t.holes > 0) list = list.filter((e) => !this.heldBy(t, e));
        const target = this.pickTarget(t, list);
        if (!target) { t.cd = 0.1; return; }
        // open it just ahead of the target so the slimes behind are dragged into the same spot
        const path = this.pathOf(target);
        path.posAt(Math.min(path.length, target.d + target.curSpeed * 0.25), TMP);
        t.angle = Math.atan2(TMP.y - t.y, TMP.x - t.x); t.recoil = 1;
        this.openHole(t, TMP.x, TMP.y, { r: s.holeR, pullR: s.pullR, pull: s.pull, life: s.holeLife, s: this.sub(t, 'crush'), blast: s.implode ? this.sub(t, 'implode') : null, execute: s.execute || 0 });
        this.fxMuzzle(t);
        t.cd = s.rate; break;
      }
    }
  }

  fireProj(t, target) {
    const s = t.eff, n = s.count || 1;
        for (let i = 0; i < n; i++) {
      // spread = total arc in degrees across all projectiles
      const arc = ((s.spread || 6 * (n - 1)) * Math.PI) / 180;
      const a = s.radial ? t.angle + (i / n) * TAU : t.angle + (n > 1 ? (i / (n - 1) - 0.5) * arc : 0);
      const life = s.returning ? 3 : (s.range * 1.35) / s.speed + 0.1;
      this.projectiles.push({ x: t.x + Math.cos(a) * 16, y: t.y + Math.sin(a) * 16, vx: Math.cos(a) * s.speed, vy: Math.sin(a) * s.speed, a,
        dmg: s.dmg, pierce: s.pierce, s, t, life, r: s.pr || 5, hit: [], target: s.homing ? target : null, ret: s.returning ? 0 : -1, travel: 0, maxTravel: s.range * 1.05, shape: s.shape, color: t.def.color });
    }
    this.hooks.sfx?.('shoot');
  }

  fireBeam(t, target) {
    const s = t.eff;
    const hits = [];
    if (s.line) {
      const len = Math.min(s.range, 1600), ex = t.x + Math.cos(t.angle) * len, ey = t.y + Math.sin(t.angle) * len, w = s.lineW || 7;
      const list = (s.range > 2000 ? this.enemies : this.near(t.x, t.y, s.range)).filter((e) => !e.dead && segDist2(e.x, e.y, t.x, t.y, ex, ey) < (e.r + w) ** 2);
      list.sort((a, b) => dist2(a.x, a.y, t.x, t.y) - dist2(b.x, b.y, t.x, t.y));
      const n = Math.min(list.length, s.pierce);
      for (let i = 0; i < n; i++) {
        const e = list[i], hx = e.x, hy = e.y;
        // Momentum Rails: the slug hits harder for every slime it has already gone through
        const dmg = s.pierceRamp ? s.dmg * (1 + Math.min(s.pierceRampCap || 1, s.pierceRamp * i)) : s.dmg;
        this.hit(e, dmg, s, t); hits.push(e);
        if (s.impact && i < 8) this.railImpact(t, e, hx, hy, dmg);
      }
      if (s.rail) {
        this.beams.push({ pts: [t.x, t.y, ex, ey], color: '#5fd7ff', life: 0.22, w: 6, kind: 'rail' });
        this.bump(SHAKE.rail + t.vis * 0.3);
      } else this.beams.push({ pts: [t.x, t.y, ex, ey], color: t.def.color, life: 0.12, w: 4, kind: 'laser' });
    } else {
      const bolt = s.dtype === 'energy';
      this.hit(target, s.dmg, s, t); hits.push(target);
      // `sky`: the strike comes down on the last point instead of travelling along the ground
      if (s.sniper) this.beams.push({ pts: [target.x, target.y - 60, target.x, target.y], color: bolt ? '#fff59d' : t.def.color, life: 0.1, w: 3, zig: bolt, sky: true });
      else this.beams.push({ pts: [t.x, t.y, target.x, target.y], color: bolt ? '#fff59d' : t.def.color, life: 0.1, w: s.fork ? 3.5 : 2.5, zig: bolt, kind: bolt ? 'arc' : 'laser' });
      if (s.sniper) this.particles.burst(target.x, target.y, 4, { color: '#fff', speed: 140, shape: 'spark', life: 0.2 });
    }
    // chain lightning
    let last = hits[hits.length - 1] || target;
    const chained = new Set(hits.map((h) => h.id));
    for (let c = 0; c < (s.chain || 0) && last; c++) {
      let best = null, bd = (s.chainR || 80) ** 2;
      for (const e of this.near(last.x, last.y, s.chainR || 80)) { if (chained.has(e.id) || e.dead) continue; const d = dist2(e.x, e.y, last.x, last.y); if (d < bd) { bd = d; best = e; } }
      if (!best) break;
      chained.add(best.id);
      this.beams.push({ pts: [last.x, last.y, best.x, best.y], color: s.dtype === 'energy' ? '#fff59d' : t.def.color, life: 0.12, w: 2, zig: true, kind: 'arc' });
      this.hit(best, s.dmg, s, t); last = best;
      if (s.fork) hits.push(best);
    }
    // forked bolts (Tesla Nexus): every slime the main bolt struck throws side-arcs into neighbours the chain missed
    if (s.fork) {
      const fs = this.sub(t, 'fork'), R = (s.chainR || 80) * 0.85;
      let left = 24; // hard cap per shot, however long the chain
      for (let i = 0; i < hits.length && left > 0; i++) {
        const h = hits[i]; let n = 0;
        for (const e of this.near(h.x, h.y, R)) {
          if (n >= s.fork || left <= 0) break;
          if (chained.has(e.id) || e.dead) continue;
          chained.add(e.id); n++; left--;
          this.beams.push({ pts: [h.x, h.y, e.x, e.y], color: '#5fd7ff', life: 0.1, w: 1.5, zig: true, kind: 'arc' });
          this.hit(e, fs.dmg, fs, t);
        }
      }
    }
    if (s.frag) this.frag(t, target.x, target.y, s.frag);
    if (s.dtype === 'energy') this.hooks.sfx?.('zap'); else this.hooks.sfx?.('shoot');
  }

  /** Impact Driver: the slug's passage bursts outward from each slime it pierces. */
  railImpact(t, e, x, y, dmg) {
    const s = t.eff, is = this.sub(t, 'impact');
    let n = 0;
    for (const o of this.near(x, y, s.impactR)) { if (o === e) continue; if (n++ >= 8) break; this.hit(o, dmg * s.impact, is, t); }
    this.rings.push({ x, y, r: 4, max: s.impactR, life: 0.25, color: '#5fd7ff' });
    this.fxWave(x, y, s.impactR, '#5fd7ff');
  }

  fireMortar(t, target, list) {
    const s = t.eff, n = s.count || 1;
    const vis = list.filter((e) => !e.dead && (!e.phase || s.detect) && this.onScreen(e));
    for (let i = 0; i < n; i++) {
      const tg = s.random ? vis[Math.floor(this.rng() * vis.length)] : (i === 0 ? target : vis[Math.floor(this.rng() * vis.length)]);
      if (!tg) continue;
      const p = this.pathOf(tg).posAt(tg.d + tg.curSpeed * (s.delay || 0.5), {});
      this.shells.push({ sx: t.x, sy: t.y, x: p.x + (this.rng() - 0.5) * 12, y: p.y + (this.rng() - 0.5) * 12, time: 0, delay: (s.delay || 0.5) + i * 0.06, s, t, star: s.random, color: t.def.color });
    }
    // Cataclysm: every Nth shot of an Arcane Obliterator also calls a meteor onto where the target will be
    if (s.meteorEvery && ++t.shots % s.meteorEvery === 0 && !target.dead) {
      this.pathOf(target).posAt(target.d + target.curSpeed * METEOR_DELAY, TMP);
      this.callMeteor(TMP.x, TMP.y, METEOR_DELAY, this.sub(t, 'meteor'), t);
    }
  }

  /**
   * A meteor: the renderer gets a `meteor` event now (warning reticle, then the fall) and the blast lands after `delay`.
   * It rides the shell list so the Classic 2D renderer still shows a falling star; `meteor: true` tells the 3D layer
   * the shell is already drawn by the event. `s.splash` is the blast radius.
   */
  callMeteor(x, y, delay, s, t, style) {
    this.shells.push({ sx: x, sy: -40, x, y, time: 0, delay, s, t, star: true, meteor: true, color: t?.def.color });
    this.fxPush({ type: 'meteor', x, y, r: s.splash, delay, dtype: s.dtype, color: t?.def.color, style }, true);
  }

  frag(t, x, y, n) {
    const s = { ...t.eff, dmg: Math.max(1, Math.floor(t.eff.dmg / 2)), splash: 0, dot: 0, homing: false };
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + this.rng() * 0.3;
      this.projectiles.push({ x, y, vx: Math.cos(a) * 420, vy: Math.sin(a) * 420, a, dmg: s.dmg, pierce: 1, s, t, life: 0.25, r: 3, hit: [], target: null, ret: -1, travel: 0, maxTravel: 999, shape: 'shard', color: '#ddd' });
    }
  }

  explode(x, y, r, s, t, pierce = 40) {
    let n = 0;
    for (const e of this.near(x, y, r)) { if (n++ >= pierce) break; this.hit(e, s.dmg, s, t); }
    this.rings.push({ x, y, r: 4, max: r, life: 0.3, color: s.dtype === 'fire' ? '#ff7043' : s.dtype === 'magic' ? '#b39ddb' : '#ffcc80' });
    this.particles.burst(x, y, 8, { color: s.dtype === 'fire' ? '#ff7043' : '#ffcc80', speed: r * 3, life: 0.35, size: 5 });
    if (s.meteor) { // meteors and orbital strikes are the biggest hits in the game and must feel like it
      this.fxPush({ type: 'explosion', x, y, r, dtype: s.dtype, power: 2 }, true);
      this.fxPush({ type: 'shockwave', x, y, r: r * 1.4, color: t?.def.color || '#ffb347' }, true);
      this.bump(SHAKE.meteor); this.flash = Math.max(this.flash, 0.25);
    } else {
      this.fxBoom(x, y, r, s.dtype, clamp(r / 70, 0.3, 1.6));
      this.bump(Math.min(5, r / 18));
    }
    this.hooks.sfx?.('boom');
    if (t && s.echo) this.delayed.push({ t: 0.32, fn: () => this.explode(x, y, r * 1.35, this.sub(t, 'echo'), t, pierce) });
    if (t && s.shock) { // staggering shockwave: no damage, reaches past the blast
      const R = r * 1.6, ss = this.sub(t, 'shock');
      for (const e of this.near(x, y, R)) this.hit(e, 0, ss, t);
      this.rings.push({ x, y, r: r * 0.5, max: R, life: 0.45, color: '#e3d4ff' });
      this.fxWave(x, y, R, t.def.color);
    }
    if (s.cluster) for (let i = 0; i < s.cluster; i++) {
      const a = this.rng() * TAU, d = r * (0.6 + this.rng() * 0.8);
      this.delayed.push({ t: 0.15 + this.rng() * 0.2, fn: () => this.explode(x + Math.cos(a) * d, y + Math.sin(a) * d, r * 0.55, { ...s, cluster: 0, frag: 0 }, t, 12) });
    }
    if (s.frag) this.frag(t, x, y, s.frag);
  }

  updateProjectiles(dt) {
    const P = this.projectiles;
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i]; p.life -= dt;
      // homing
      if (p.target) {
        if (p.target.dead) { const near = this.near(p.x, p.y, 220).filter((e) => !e.phase || p.s.detect); p.target = near[0] || null; }
        if (p.target) {
          const want = Math.atan2(p.target.y - p.y, p.target.x - p.x), cur = Math.atan2(p.vy, p.vx);
          let da = want - cur; da = Math.atan2(Math.sin(da), Math.cos(da));
          const na = cur + clamp(da, -9 * dt, 9 * dt), sp = Math.hypot(p.vx, p.vy);
          p.vx = Math.cos(na) * sp; p.vy = Math.sin(na) * sp;
        }
      }
      // boomerang
      if (p.ret === 0) { p.travel += Math.hypot(p.vx, p.vy) * dt; if (p.travel >= p.maxTravel) { p.ret = 1; p.hit.length = 0; } }
      else if (p.ret === 1) {
        const want = Math.atan2(p.t.y - p.y, p.t.x - p.x), sp = Math.hypot(p.vx, p.vy), cur = Math.atan2(p.vy, p.vx);
        let da = want - cur; da = Math.atan2(Math.sin(da), Math.cos(da)); const na = cur + clamp(da, -7 * dt, 7 * dt);
        p.vx = Math.cos(na) * sp; p.vy = Math.sin(na) * sp;
        if (dist2(p.x, p.y, p.t.x, p.t.y) < 400) p.life = 0;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.a += dt * 14;
      if (p.life <= 0 || p.x < -60 || p.y < -60 || p.x > W + 60 || p.y > H + 60) { this.killProj(i); continue; }
      // collision
      const list = this.near(p.x, p.y, p.r);
      for (const e of list) {
        if (p.hit.includes(e.id)) continue;
        p.hit.push(e.id);
        // a splash shot bursts once on impact (its pierce widens the blast instead): before 2.1 it burst once per point of pierce
        if (p.s.splash > 0) { this.explode(p.x, p.y, p.s.splash, p.s, p.t, 20 + p.s.pierce * 2); p.pierce = 0; break; }
        else { this.hit(e, p.dmg, p.s, p.t); p.pierce--; }
        if (p.pierce <= 0) break;
      }
      if (p.pierce <= 0) this.killProj(i);
    }
  }
  killProj(i) { const P = this.projectiles; P[i] = P[P.length - 1]; P.pop(); }

  updateShells(dt) {
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const sh = this.shells[i]; sh.time += dt;
      if (sh.time >= sh.delay) { this.explode(sh.x, sh.y, sh.s.splash, sh.s, sh.t, sh.s.pierce); this.shells.splice(i, 1); }
    }
  }

  updateTraps(dt) {
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const tr = this.traps[i]; tr.life -= dt;
      if (tr.uses > 0) for (const e of this.near(tr.x, tr.y, 14, true)) {
        if (tr.hit.has(e.id)) continue; tr.hit.add(e.id);
        if (tr.s.splash) { this.explode(tr.x, tr.y, tr.s.splash, tr.s, tr.t, 30); tr.uses = 0; break; }
        this.hit(e, tr.s.dmg, tr.s, tr.t); if (--tr.uses <= 0) break;
      }
      if (tr.uses <= 0 || tr.life <= 0) { tr.t.traps--; this.traps.splice(i, 1); }
    }
  }

  updateOrbit(t, dt) {
    const s = t.eff, n = s.blades || 1, R = s.orbitR || 50;
    t.orbA += (s.spin || 3) * dt * (t.frenzyT > 0 ? 2 : 1);
    t.flingT = (t.flingT || 0) - dt;
    for (let i = 0; i < n; i++) {
      const a = t.orbA + (i / n) * TAU, bx = t.x + Math.cos(a) * R, by = t.y + Math.sin(a) * R;
      for (const e of this.near(bx, by, 12, !!s.ground)) { // Bladewheel blades spin at ground level (`ground`)
        const last = t.orbHits.get(e.hk) || -9; // keyed by the layered family (hk), so a blade cannot strip every layer in one pass
        if (this.time - last < s.rate) continue;
        t.orbHits.set(e.hk, this.time); this.hit(e, s.dmg, s, t);
      }
      if (s.fling && t.flingT <= 0 && i < s.fling) {
        this.projectiles.push({ x: bx, y: by, vx: Math.cos(a + Math.PI / 2) * 450, vy: Math.sin(a + Math.PI / 2) * 450, a, dmg: s.dmg, pierce: 2, s: { ...s, splash: 0 }, t, life: 0.5, r: 4, hit: [], target: null, ret: -1, travel: 0, maxTravel: 999, shape: 'shard', color: '#cfd8dc' });
      }
    }
    if (s.fling && t.flingT <= 0) t.flingT = 1.2;
    if (t.orbHits.size > 400) t.orbHits.clear();
  }

  spawnMinion(t, o) {
    const pi = Math.floor(this.rng() * this.paths.length), path = this.paths[pi];
    this.minions.push({ t, pi, d: path.length, x: 0, y: 0, hp: o.hp, maxHp: o.hp, dmg: o.dmg, speed: o.speed, r: o.r || 12, emoji: o.emoji, boom: o.boom, chain: o.chain, hits: new Map(), big: o.big });
    t.minions++;
  }
  updateMinions(dt) {
    for (let i = this.minions.length - 1; i >= 0; i--) {
      const m = this.minions[i], path = this.paths[m.pi];
      m.d -= m.speed * dt; path.posAt(m.d, m);
      for (const e of this.near(m.x, m.y, m.r, true)) {
        const last = m.hits.get(e.hk) || -9; if (this.time - last < 0.4) continue;
        m.hits.set(e.hk, this.time);
        this.hit(e, m.dmg, m.t.eff, m.t);
        if (m.chain) { let from = e; for (let c = 0; c < m.chain; c++) { const nx = this.near(from.x, from.y, 80, true).find((o) => o !== from && !o.dead); if (!nx) break; this.beams.push({ pts: [from.x, from.y, nx.x, nx.y], color: '#fff59d', life: 0.1, w: 2, zig: true }); this.hit(nx, m.dmg, m.t.eff, m.t); from = nx; } }
        m.hp -= e.boss ? 25 : e.big ? 6 : 1;
        if (m.hp <= 0) break;
      }
      if (m.hp <= 0 || m.d <= 0) {
        if (m.boom) this.explode(m.x, m.y, m.boom, { ...m.t.eff, dmg: m.dmg * 3, cluster: 0, frag: 0 }, m.t, 60);
        else this.particles.burst(m.x, m.y, 8, { color: '#bdbdbd', speed: 100 });
        if (!m.special) m.t.minions--;
        this.minions.splice(i, 1);
      }
    }
  }

  updateDelayed(dt) {
    for (let i = this.delayed.length - 1; i >= 0; i--) { const d = this.delayed[i]; d.t -= dt; if (d.t <= 0) { this.delayed.splice(i, 1); d.fn(); } }
    this.updateZones(dt); // zones tick once per step from here (game.step has no zone call of its own; updateZones guards against a second one)
  }

  // ═════════════════════════ TESLA NEXUS ═════════════════════════
  /** Per-step upkeep for the Nexus extras: the standing static field, Storm Lord sky strikes and the Tempest ability. */
  updateNexus(t, dt) {
    const s = t.eff;
    if (s.field) {
      let z = t.fieldZone;
      if (!z || z.dead) { z = t.fieldZone = { type: 'staticfield', x: t.x, y: t.y, r: 0, life: 1, max: 1, t, tick: FIELD_TICK, on: true, dead: false }; this.zones.push(z); }
      z.r = s.range * s.fieldR;
    }
    if (s.storm) {
      t.stormT = (t.stormT || 0) - dt;
      if (t.stormT <= 0) {
        const list = this.near(t.x, t.y, s.range), e = list.length ? list[Math.floor(this.rng() * list.length)] : null;
        if (e && this.onScreen(e) && !(e.phase && !s.detect)) { this.skyStrike(e.x, e.y, this.sub(t, 'storm'), t); t.stormT = s.stormRate; }
        else t.stormT = 0.15;
      }
    }
    if (t.tempestT > 0) {
      t.tempestT -= dt; t.tempestN = (t.tempestN || 0) - dt;
      const gap = s.ability?.rate || 0.1;
      while (t.tempestN <= 0) {
        t.tempestN += gap;
        const E = this.enemies, e = E.length ? E[Math.floor(this.rng() * E.length)] : null;
        if (e && !e.dead && this.onScreen(e)) this.skyStrike(e.x, e.y, this.sub(t, 'tempest'), t);
      }
    }
  }

  /** A bolt from the sky: small blast with the given stats. */
  skyStrike(x, y, s, t) {
    let n = 0;
    for (const e of this.near(x, y, s.splash)) { if (n++ >= 20) break; this.hit(e, s.dmg, s, t); }
    this.beams.push({ pts: [x - 24, y - 340, x, y], color: '#fff27a', life: 0.16, w: 5, zig: true, kind: 'arc', sky: true });
    this.rings.push({ x, y, r: 4, max: s.splash, life: 0.25, color: '#fff27a' });
    this.fxBoom(x, y, s.splash, 'energy', 0.6);
    this.hooks.sfx?.('zap');
  }

  // ═════════════════════════ INFERNO FORGE (sustained beam) ═════════════════════════
  lockValid(t, e, range) {
    return !e.dead && (!e.phase || t.eff.detect) && this.onScreen(e) && dist2(t.x, t.y, e.x, e.y) <= (range + e.r) ** 2;
  }

  /** The second stream takes the toughest slime in range that the main beam is not already on. */
  pickSecond(t, main, range) {
    let best = null, bv = -1;
    for (const e of this.near(t.x, t.y, range)) {
      if (e === main || !this.lockValid(t, e, range)) continue;
      const v = e.rank * 1000 + e.hp; if (v > bv) { bv = v; best = e; }
    }
    return best;
  }

  /**
   * Inferno Forge: holds a beam on one target. Heat (0..1) builds while the lock holds and multiplies damage by
   * up to 1 + ramp; losing the target (it died or left range) throws most of the heat away, which is why the
   * forge melts behemoths and bosses but is outnumbered by swarms.
   */
  updateSiegeBeam(t, dt) {
    const s = t.eff, melt = t.meltT > 0;
    if (melt) t.meltT -= dt;
    t.seekT = (t.seekT || 0) - dt;
    let tg = t.lock, sought = false;
    if (tg && !this.lockValid(t, tg, s.range)) tg = null;
    // a lock was just lost: the nozzle has to swing round before it can burn again (Meltdown skips the wait)
    if (!tg && t.lock && !t.relocking) { t.relocking = true; t.seekT = melt ? 0.05 : RELOCK; t.heat *= HEAT_KEEP; }
    if (!tg && t.seekT <= 0) { // looking for a target is throttled like every other tower's idle scan
      t.seekT = 0.05; sought = true; t.relocking = false;
      tg = this.pickTarget(t, this.near(t.x, t.y, s.range));
      if (tg) { if (!t.lock) this.hooks.sfx?.('shoot'); this.fxMuzzle(t); }
    }
    if (!tg) {
      t.beamTo = null;
      if (sought) t.lock = t.lock2 = null;
      // heat only bleeds away once there is truly nothing left to burn
      if (!t.lock) t.heat = melt ? 1 : Math.max(0, t.heat - dt / HEAT_COOL);
      return;
    }
    t.lock = tg;
    t.angle = Math.atan2(tg.y - t.y, tg.x - t.x);
    t.heat = melt ? 1 : Math.min(1, t.heat + dt / Math.max(0.5, s.rampT));
    // second stream
    let tg2 = null;
    if ((s.beams || 1) > 1) {
      tg2 = t.lock2;
      if (tg2 && (tg2 === tg || !this.lockValid(t, tg2, s.range))) tg2 = null;
      if (!tg2 && t.seekT <= 0) { t.seekT = 0.05; tg2 = this.pickSecond(t, tg, s.range); }
      t.lock2 = tg2;
    }
    // beam end points for the renderer (objects are reused; the array length is the number of live beams)
    const L = s.range * 1.5, ca = Math.cos(t.angle), sa = Math.sin(t.angle), lx = t.x + ca * L, ly = t.y + sa * L;
    const B = t.beamBuf || (t.beamBuf = [[{ x: 0, y: 0, id: 0, lance: false }], [{ x: 0, y: 0, id: 0, lance: false }, { x: 0, y: 0, id: 0, lance: false }]]);
    const pts = B[tg2 ? 1 : 0], p0 = pts[0];
    p0.id = tg.id; p0.lance = !!s.lance;
    if (s.lance) { p0.x = lx; p0.y = ly; } else { p0.x = tg.x; p0.y = tg.y; }
    if (tg2) { B[1][1].x = tg2.x; B[1][1].y = tg2.y; B[1][1].id = tg2.id; }
    t.beamTo = pts;
    // damage ticks
    t.cd -= dt;
    if (t.cd > 0) return;
    t.cd = s.rate;
    const d = s.dmg * (1 + s.ramp * t.heat) * (melt ? s.ability?.mul || 2 : 1);
    const tx = tg.x, ty = tg.y, grounded = !tg.fly;
    this.hit(tg, d, s, t);
    if (tg2) this.hit(tg2, d * SPLIT_SHARE, s, t);
    if (s.lance) { // Solar Lance: everything else standing in the line burns too
      let n = 0;
      for (const e of this.near(t.x, t.y, L)) {
        if (e === tg || e === tg2 || segDist2(e.x, e.y, t.x, t.y, lx, ly) >= (e.r + 9) ** 2) continue;
        if (n++ >= 40) break;
        this.hit(e, d * s.lance, s, t);
      }
    }
    if (s.pool) {
      t.poolT = (t.poolT || 0) - s.rate;
      if (t.poolT <= 0 && grounded) { this.dropPool(t, tx, ty); t.poolT = melt ? s.pool * 0.4 : s.pool; }
    }
    // sparks at the contact point (this is all the Classic 2D renderer shows of the beam)
    this.particles.spawn(tx, ty, { a: t.angle + Math.PI + (t.heat - 0.5), speed: 90 + 120 * t.heat, life: 0.25, color: t.heat > 0.7 ? '#fff1c1' : '#ff6a1f', size: 3 + 3 * t.heat, drag: 2 });
  }

  /** Slag Tap: a molten pool on the road. A pool poured on top of a live one just reheats it. */
  dropPool(t, x, y) {
    const s = t.eff;
    for (const z of this.zones) if (z.type === 'firepool' && z.t === t && dist2(z.x, z.y, x, y) < (s.poolR * 0.7) ** 2) { z.life = z.max; return; }
    if (t.pools >= MAX_POOLS) return;
    this.zones.push({ type: 'firepool', x, y, r: s.poolR, life: s.poolLife, max: s.poolLife, t, s: this.sub(t, 'pool'), tick: POOL_TICK, dead: false });
    t.pools++;
    this.rings.push({ x, y, r: 4, max: s.poolR, life: 0.3, color: '#ff6a1f' });
  }

  // ═════════════════════════ VOID ANNIHILATOR (singularities) ═════════════════════════
  /** Is this slime already in (or about to fall into) the core of a singularity this tower has open? */
  heldBy(t, e) {
    for (const z of this.zones) if (z.type === 'blackhole' && z.t === t && dist2(z.x, z.y, e.x, e.y) < (z.r * 1.6) ** 2) return true;
    return false;
  }

  /**
   * Open a singularity. o: { r (crush core), pullR, pull (px/s), life, s (crush stats), blast (implosion stats or null),
   * execute (HP share, 0 = off), big (ability-sized: does not use one of the tower's hole slots, grips bosses harder) }
   */
  openHole(t, x, y, o) {
    const z = { type: 'blackhole', x, y, r: o.r, pullR: o.pullR, pull: o.pull, life: o.life, max: o.life, t, s: o.s, blast: o.blast || null, execute: o.execute || 0,
      big: !!o.big, tick: 0.15, pd: new Map(), dead: false };
    this.zones.push(z);
    if (!z.big) t.holes++;
    this.beams.push({ pts: [t.x, t.y, x, y], color: t.def.color, life: 0.25, w: 3, kind: 'void' });
    this.rings.push({ x, y, r: o.pullR, max: o.r * 0.4, life: 0.5, color: t.def.color }); // closes inward
    this.hooks.sfx?.('shoot');
    return z;
  }

  /** Distance along `path` of its point nearest the hole, or -1 when that road does not pass through the pull radius. */
  holeD(z, path) {
    let d = z.pd.get(path);
    if (d !== undefined) return d;
    d = -1;
    let best = z.pullR * z.pullR;
    for (const p of path.samples || []) { const q = dist2(p.x, p.y, z.x, z.y); if (q < best) { best = q; d = p.d; } }
    z.pd.set(path, d);
    return d;
  }

  updateHole(z, dt) {
    z.life -= dt;
    const list = this.near(z.x, z.y, z.pullR);
    // pull: slimes are dragged along their own road towards the point nearest the hole. Slimes that have not reached
    // it yet are only helped along at half strength, so a well never works as a shortcut.
    for (const e of list) {
      const hd = this.holeD(z, this.pathOf(e));
      if (hd < 0) continue;
      const diff = hd - e.d;
      if (diff > z.pullR * 1.5 || diff < -z.pullR * 1.5) continue; // a later bend of the same road passing nearby
      const res = (e.boss ? PULL_RESIST.boss * (z.big ? 2.5 : 1) : e.big ? PULL_RESIST.big : 1) * (e.fly ? PULL_RESIST.fly : 1);
      const k = z.pull * dt * res * (0.45 + 0.55 * Math.max(0, 1 - Math.sqrt(dist2(e.x, e.y, z.x, z.y)) / z.pullR));
      if (diff > 0) e.d += Math.min(diff, k * 0.5); else e.d = Math.max(hd, e.d - k);
    }
    // crush
    z.tick -= dt;
    if (z.tick <= 0) {
      z.tick = z.s.crushRate || 0.25;
      let n = 0;
      for (const e of list) {
        if (e.dead || dist2(e.x, e.y, z.x, z.y) > (z.r + e.r) ** 2) continue;
        if (n++ >= z.s.pierce) break;
        const landed = this.hit(e, z.s.dmg, z.s, z.t);
        // Event Horizon: a weakened slime that is not a boss (and has no shield left) is simply erased
        if (landed && z.execute && !e.dead && !e.boss && e.maxHp > 1 && !(e.shield > 0) && e.hp <= e.maxHp * z.execute) this.damage(e, e.hp, z.t, z.s.dtype, EXECUTE);
      }
    }
    if (z.life <= 0) this.collapseHole(z);
  }

  collapseHole(z) {
    if (z.blast) {
      const R = z.pullR * 0.85; let n = 0;
      for (const e of this.near(z.x, z.y, R)) { if (n++ >= 80) break; this.hit(e, z.blast.dmg, z.blast, z.t); }
      this.fxPush({ type: 'explosion', x: z.x, y: z.y, r: R, dtype: z.s.dtype, power: z.big ? 2 : 1.2, implode: true }, true);
      this.fxPush({ type: 'shockwave', x: z.x, y: z.y, r: R * 1.2, color: z.t.def.color }, true);
      this.rings.push({ x: z.x, y: z.y, r: 6, max: R, life: 0.35, color: z.t.def.color });
      this.particles.burst(z.x, z.y, 14, { color: z.t.def.color, speed: R * 3, life: 0.4, size: 5 });
      this.bump(z.big ? SHAKE.meteor : SHAKE.implosion); if (z.big) this.flash = Math.max(this.flash, 0.3);
      this.hooks.sfx?.('boom');
    } else this.fxWave(z.x, z.y, z.r, z.t.def.color);
  }

  // ═════════════════════════ ZONES ═════════════════════════
  /** Persistent area effects: singularities, molten pools, static fields. Dead zones are dropped without a finisher. */
  updateZones(dt) {
    if (this._zoneAt === this.time) return; // already ticked this step
    this._zoneAt = this.time;
    const Z = this.zones;
    for (let i = Z.length - 1; i >= 0; i--) {
      const z = Z[i];
      if (!z.dead) {
        if (z.type === 'blackhole') this.updateHole(z, dt);
        else if (z.type === 'firepool') {
          z.life -= dt; z.tick -= dt;
          if (z.tick <= 0) { z.tick = POOL_TICK; let n = 0; for (const e of this.near(z.x, z.y, z.r, true)) { if (n++ >= 30) break; this.hit(e, z.s.dmg, z.s, z.t); } }
        } else if (z.type === 'sunfire') this.tickSunfire(z, dt);
        else if (z.type === 'paragonpool') this.tickParagonPool(z, dt);
        else if (z.type === 'staticfield') {
          const t = z.t; z.on = !(t.stun > 0); z.life = z.max; // lives exactly as long as its spire
          z.tick -= dt;
          if (z.tick <= 0) { z.tick = FIELD_TICK; if (z.on) { const fs = this.sub(t, 'field'); let n = 0; for (const e of this.near(z.x, z.y, z.r)) { if (n++ >= 40) break; this.hit(e, fs.dmg, fs, t); } } }
        } else z.life -= dt; // a type this system does not know: just age it
      }
      if (z.dead || z.life <= 0) {
        if (z.type === 'blackhole' && !z.big && z.t.holes > 0) z.t.holes--;
        else if (z.type === 'firepool' && z.t.pools > 0) z.t.pools--;
        else if (z.type === 'sunfire' && z.t.fires > 0) z.t.fires--;
        else if (z.type === 'paragonpool' && z.t.ppools > 0) z.t.ppools--;
        z.dead = true; Z.splice(i, 1);
      }
    }
  }

  /** Remove everything a tower left on the field (called when it is sold or fused). */
  dropZones(t) {
    for (const z of this.zones) if (z.t === t) z.dead = true;
    t.beamTo = null; t.lock = t.lock2 = null; t.fieldZone = null;
    if (t.summon || this.summons.some((w) => w.t === t)) this.dropSummons(t);
  }
}
