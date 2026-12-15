/**
 * systems/paragon.js — Paragons: the sixth, ultimate form of every roster tower (data/paragons.js,
 * docs/BALANCING.md "Paragons", docs/handoff/v22-gameplay.md §1). Mixed into Game.prototype by game.js.
 *
 * Ascension (an explicit, confirmed action in the tower panel):
 *  - the tower has a tier-5 upgrade, there is no other Paragon of its type for this player, and the player
 *  - pays cash (sum of the type's three tier-5 prices × PARAGON.costX, with difficulty and discounts),
 *  - sacrifices at least PARAGON.minVictims other towers of the same type (anywhere on the map, same owner),
 *  - and spends PARAGON.xpNeed XP points, pooled from the tower and its sacrifices.
 * Power = Σ sacrifices (spent / 1000 + tiers + 8 per tier-5 path) + surplus XP / 250. Degree 1–100 = f(power).
 * A Paragon keeps earning XP (→ power → degree) and can be empowered with further sacrifices (no cash, no XP).
 *
 * XP points (every roster tower, `t.pxp`): 1 per layer popped, 1 per 1% of a behemoth's or boss's health removed,
 * +10 at the end of every wave in which the tower dealt damage — towers that fight all game earn the most.
 */
import { PARAGON, PARAGONS } from '../../data/paragons.js';
import { DEFAULTS, applyMods } from './common.js';
import { dist2, segDist2, TAU } from '../../util.js';
import { PULL_RESIST, SHAKE } from '../../config.js';
import { EXECUTE } from './combat.js';

const TMP = { x: 0, y: 0, a: 0 };
const POOL_TICK = 0.4, MAX_PPOOLS = 3;

/** Degree reached with `power` (1..100). */
export function degreeOf(power) {
  const P = PARAGON; return Math.max(1, Math.min(100, 1 + Math.floor(99 * Math.pow(Math.max(0, power) / P.maxPower, P.curve))));
}
/** Power needed for degree `d`. */
export function powerFor(d) { const P = PARAGON; return d <= 1 ? 0 : P.maxPower * Math.pow((d - 1) / 99, 1 / P.curve); }

export class ParagonSystem {
  /** Can this kind of tower ever become a Paragon? (roster towers only) */
  hasParagon(t) { return !!t && !t.hero && !t.fusion && !t.def.levels && !!PARAGONS[t.def.id]; }

  /** XP points: every roster tower earns them (systems/combat.js calls this). A Paragon turns them into power. */
  awardXp(t, n) {
    if (!t || t.hero || t.fusion || t.def.levels || !(n > 0)) return;
    t.pxp = (t.pxp || 0) + n;
    if (t.paragon > 0) {
      t.ppow += n / PARAGON.xpPerPower;
      const d = degreeOf(t.ppow);
      if (d > t.paragon) { t.paragon = d; t.pxp = 0; this.computeBase(t); this.refreshTower(t); this.fxPush({ type: 'levelup', x: t.x, y: t.y, level: 6, color: t.def.color }, true); }
    }
  }

  /** Cash price of an ascension (before it is paid). */
  paragonCost(t) {
    let sum = 0; for (const p of t.def.paths) sum += p.ups[p.ups.length - 1].cost;
    return this.price(sum * PARAGON.costX, t.x, t.y, t.def.id);
  }

  /** Towers that may be sacrificed into `t`: same type, same owner, not heroes/fusions/Paragons. */
  paragonCandidates(t) {
    if (!this.hasParagon(t)) return [];
    return this.towers.filter((o) => o !== t && o.def === t.def && !o.paragon && !o.hero && !o.fusion && (!this.cfg.coop || o.owner === t.owner))
      .sort((a, b) => (b.spent || 0) - (a.spent || 0));
  }

  /** Power one sacrificed tower adds. */
  victimPower(v) {
    const P = PARAGON;
    return (v.spent || 0) / P.spendPer + v.tiers.reduce((a, b) => a + b, 0) * P.tierPts + v.tiers.filter((x) => x >= 5).length * P.tier5Pts;
  }

  /**
   * Requirement checklist and preview for ascending (or empowering) `t` with `victims`:
   * { can, empower, cost, xp, need, degree, power, checks: [{ ok, label, detail }] }.
   */
  paragonPreview(t, victims = []) {
    const P = PARAGON, empower = t.paragon > 0, cands = new Set(this.paragonCandidates(t));
    const vs = victims.filter((v) => cands.has(v));
    const xp = (t.pxp || 0) + vs.reduce((a, v) => a + (v.pxp || 0), 0);
    const cost = empower ? 0 : this.paragonCost(t);
    let power = empower ? t.ppow : 0;
    for (const v of vs) power += this.victimPower(v);
    if (!empower) power += Math.max(0, xp - P.xpNeed) / P.xpPerPower;
    else power += vs.reduce((a, v) => a + (v.pxp || 0), 0) / P.xpPerPower;
    const degree = degreeOf(power), checks = [];
    if (!empower) {
      const t5 = t.tiers.some((x) => x >= 5);
      checks.push({ ok: t5, label: 'A tier-5 upgrade', detail: t5 ? 'Done' : `Highest tier ${Math.max(...t.tiers)}` });
      const other = P.onePerType && this.towers.some((o) => o !== t && o.paragon && o.def === t.def && (!this.cfg.coop || o.owner === t.owner));
      checks.push({ ok: !other, label: 'One Paragon of each type', detail: other ? 'You already have this Paragon' : 'None yet' });
      checks.push({ ok: vs.length >= P.minVictims, label: `Sacrifice ${P.minVictims} ${t.def.name}s`, detail: `${vs.length} chosen of ${cands.size} on the map` });
      checks.push({ ok: xp >= P.xpNeed, label: `${P.xpNeed.toLocaleString()} XP points`, detail: `${Math.floor(xp).toLocaleString()} pooled` });
      const cash = this.sandbox || this.walletOf(t.owner) >= cost;
      checks.push({ ok: cash, label: `$${cost.toLocaleString()}`, detail: cash ? 'Affordable' : `$${Math.ceil(cost - this.walletOf(t.owner)).toLocaleString()} short` });
      if (this.cfg.noParagon) checks.push({ ok: false, label: 'Allowed in this game', detail: 'Paragons are banned here' });
    } else {
      checks.push({ ok: vs.length >= 1, label: `Sacrifice ${t.def.name}s`, detail: `${vs.length} chosen of ${cands.size}` });
      checks.push({ ok: t.paragon < 100, label: 'Below degree 100', detail: `Degree ${t.paragon}` });
    }
    return { can: !this.over && checks.every((c) => c.ok), empower, cost, xp, need: P.xpNeed, power, degree, victims: vs, checks };
  }

  walletOf(owner) { return owner === 1 ? this.cash2 : this.cash; }

  /**
   * Ascend `t` into its Paragon (or empower an existing Paragon), consuming `victims`. Call only after the player
   * confirmed. Returns true on success. Deterministic: depends only on game state and the arguments.
   */
  ascend(t, victims) {
    if (!this.towers.includes(t) || !this.hasParagon(t)) return false;
    const pv = this.paragonPreview(t, victims);
    if (!pv.can) return false;
    if (!pv.empower) {
      const prev = this.activePlayer; this.activePlayer = t.owner === 1 ? 1 : 0;
      const paid = this.spend(pv.cost); this.activePlayer = prev;
      if (!paid) return false;
      t.spent = (t.spent || 0) + pv.cost;
    }
    for (const v of pv.victims) {
      this.towers = this.towers.filter((x) => x !== v);
      this.traps = this.traps.filter((x) => x.t !== v);
      this.minions = this.minions.filter((m) => m.t !== v);
      this.dropZones(v);
      this.fxPush({ type: 'sacrifice', x: v.x, y: v.y, tx: t.x, ty: t.y, value: v.spent || 0, color: v.def.color, def: v.def.id, vis: v.vis, id: v.id }, true);
      this.particles.burst(v.x, v.y, 20, { color: '#ffe9a8', speed: 140, life: 0.7, size: 5 });
    }
    const first = !pv.empower;
    t.ppow = pv.power; t.paragon = pv.degree; t.pxp = 0;
    t.pdef = PARAGONS[t.def.id]; t.sigT = 1.5; t.sacrificed = (t.sacrificed || 0) + pv.victims.length;
    t.abilityCds = {};
    this.computeBase(t); this.refreshAll();
    this.session.paragons = (this.session.paragons || 0) + (first ? 1 : 0);
    this.session.paragonBest = Math.max(this.session.paragonBest || 0, t.paragon);
    this.session.sacrifices = (this.session.sacrifices || 0) + pv.victims.length;
    this.fxPush({ type: 'paragon', x: t.x, y: t.y, degree: t.paragon, color: t.def.color, def: t.def.id, id: t.id, name: t.pdef.name, ...(first ? {} : { empower: true }) }, true);
    this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: 260, color: '#ffe9a8' }, true);
    this.rings.push({ x: t.x, y: t.y, r: 10, max: 140, life: 0.7, color: '#ffe9a8' });
    this.particles.burst(t.x, t.y, 60, { color: t.def.color, speed: 260, life: 0.9, shape: 'square' });
    this.shake = Math.max(this.shake, 9); this.flash = Math.max(this.flash, 0.45);
    this.hooks.sfx?.('paragon');
    this.emit('paragon', { t, degree: t.paragon, empower: !first });
    this.toast(first ? `${t.def.emoji} ${t.pdef.name} ascends! Degree ${t.paragon}` : `${t.def.emoji} ${t.pdef.name} empowered: degree ${t.paragon}`);
    return true;
  }

  /** The Paragon's static stats: reference build → Paragon mods → degree scaling (called from computeBase). */
  paragonBase(t) {
    const d = t.def, pd = PARAGONS[d.id], P = PARAGON, deg = Math.max(1, t.paragon), k = deg - 1, s = { ...DEFAULTS };
    for (const key of Object.keys(d)) if (!['paths', 'name', 'emoji', 'desc', 'cat', 'id', 'cost', 'color', 'levels', 'aim'].includes(key)) s[key] = d[key];
    for (let p = 0; p < 3; p++) for (let i = 0; i < pd.from[p]; i++) applyMods(s, d.paths[p].ups[i].mods);
    applyMods(s, pd.mods);
    s.dmg *= 1 + P.dmg * k; if (s.dot) s.dot *= 1 + P.dmg * k; if (s.mDmg) s.mDmg *= 1 + P.dmg * k;
    s.rate /= 1 + P.rate * k; s.pierce = Math.round(s.pierce * (1 + P.pierce * k));
    s.boss = (s.boss || 0) + P.boss * k;
    if (s.income) s.income *= 1 + P.income * k;
    s.ability = pd.ability ? scaleAbility(pd.ability, 1 + P.dmg * k) : s.ability;
    return s;
  }

  // ═════════════════════════ SIGNATURES ═════════════════════════
  /** Damage basis for a signature: the Paragon's hit damage, or its damage over time for DoT-only Paragons. */
  sigBasis(t) { const e = t.eff; return e.dmg > 0 ? e.dmg : e.dot > 0 ? e.dot : e.mDmg || 10; }

  /** Per-step: count down and fire the signature (called from updateTower). */
  updateParagon(t, dt) {
    const sg = t.pdef?.sig; if (!sg) return;
    t.sigT = (t.sigT ?? sg.every) - dt;
    if (t.sigT > 0) return;
    t.sigT = this.fireSig(t, sg) ? sg.every : 0.25;
  }

  /** Visible slimes within `r` of the tower that this Paragon can see. */
  sigTargets(t, r, ground = false) {
    const list = r > 2000 ? this.enemies : this.near(t.x, t.y, r, ground);
    return list.filter((e) => !e.dead && this.onScreen(e) && (!e.phase || t.eff.detect));
  }

  strongestOf(list) { let b = null, bv = -1; for (const e of list) { const v = (e.boss ? 1e9 : 0) + e.rank * 1000 + e.hp; if (v > bv) { bv = v; b = e; } } return b; }

  /** Fire one signature. Returns false when there was nothing to fire at (try again shortly). */
  fireSig(t, sg) {
    const s = t.eff, deg = t.paragon || 1, n = (sg.n || 1) + Math.floor((deg - 1) / PARAGON.sigN), dmg = this.sigBasis(t) * (sg.mul || 1);
    const st = { ...s, dmg, dtype: sg.dtype || s.dtype, stun: sg.stun || 0, slow: sg.slow || 0, slowT: sg.slowT || 1.5, dot: sg.dot || 0, dotT: sg.dotT || 2, knock: 0, splash: 0, cluster: 0, frag: 0, echo: 0, shock: 0, crit: 0, ap: true };
    const color = sg.color || t.def.color, reach = Math.max(s.range || 0, sg.r || 0);
    const ev = (extra) => this.fxPush({ type: 'paragonsig', x: t.x, y: t.y, def: t.def.id, id: t.id, sig: sg.type, r: sg.r || reach, color, ...extra });
    switch (sg.type) {
      case 'volley': {
        const list = this.sigTargets(t, reach); if (!list.length) return false;
        const shell = { ...st, splash: sg.r, pierce: 120, meteor: true };
        const picks = this.pickVolley(list, n, sg.pick);
        picks.forEach((e, i) => { this.pathOf(e).posAt(e.d + e.curSpeed * 0.8, TMP); this.callMeteor(TMP.x, TMP.y, 0.8 + i * 0.12, shell, t, 'paragon'); });
        ev({ tx: picks[0].x, ty: picks[0].y }); break;
      }
      case 'nova': {
        const list = this.sigTargets(t, sg.r); if (!list.length) return false;
        let k = 0; for (const e of list) { if (k++ >= 250) break; if (sg.knock && (!e.big || s.bossKnock)) e.d = Math.max(0, e.d - sg.knock); this.hit(e, dmg, st, t); }
        this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: sg.r, color }, true);
        this.fxPush({ type: 'explosion', x: t.x, y: t.y, r: sg.r * 0.6, dtype: st.dtype, power: 1.3 }, true);
        this.rings.push({ x: t.x, y: t.y, r: 10, max: sg.r, life: 0.5, color });
        this.bump(5); this.hooks.sfx?.('boom'); ev(); break;
      }
      case 'storm': {
        const list = this.sigTargets(t, reach); if (!list.length) return false;
        const bs = { ...st, splash: 0 };
        for (let i = 0; i < n; i++) {
          const e = list[Math.floor(this.rng() * list.length)];
          let k = 0; for (const o of this.near(e.x, e.y, sg.r)) { if (k++ >= 25) break; this.hit(o, dmg, bs, t); }
          this.beams.push({ pts: [e.x - 20, e.y - 340, e.x, e.y], color, life: 0.18, w: 5, zig: st.dtype === 'energy', kind: st.dtype === 'energy' ? 'arc' : 'paragon', sky: true });
          this.rings.push({ x: e.x, y: e.y, r: 4, max: sg.r, life: 0.25, color });
          this.fxBoom(e.x, e.y, sg.r, st.dtype, 0.8);
        }
        this.hooks.sfx?.(st.dtype === 'energy' ? 'zap' : 'boom'); ev(); break;
      }
      case 'lance': {
        const list = this.sigTargets(t, reach), e = this.strongestOf(list); if (!e) return false;
        const a = Math.atan2(e.y - t.y, e.x - t.x), L = 1600, ex = t.x + Math.cos(a) * L, ey = t.y + Math.sin(a) * L, w = sg.w || 12;
        const line = this.enemies.filter((o) => !o.dead && this.onScreen(o) && (!o.phase || s.detect) && segDist2(o.x, o.y, t.x, t.y, ex, ey) < (o.r + w) ** 2)
          .sort((p, q) => dist2(p.x, p.y, t.x, t.y) - dist2(q.x, q.y, t.x, t.y));
        let k = 0; for (const o of line) { if (k++ >= (sg.pierce || 40)) break; this.hit(o, dmg, st, t); }
        t.angle = a; t.recoil = 1;
        this.beams.push({ pts: [t.x, t.y, ex, ey], color, life: 0.35, w: 10, kind: 'paragon' });
        this.bump(SHAKE.rail + 1); this.hooks.sfx?.('zap'); ev({ tx: e.x, ty: e.y }); break;
      }
      case 'execute': {
        const e = this.strongestOf(this.sigTargets(t, reach)); if (!e) return false;
        this.beams.push({ pts: [e.x, e.y - 260, e.x, e.y], color, life: 0.3, w: 8, kind: 'paragon', sky: true });
        this.fxPush({ type: 'explosion', x: e.x, y: e.y, r: 50, dtype: st.dtype, power: 1.4 }, true);
        const landed = this.hit(e, dmg, st, t);
        if (landed && !e.dead && !e.boss && sg.exec && !(e.shield > 0) && e.hp <= e.maxHp * sg.exec) this.damage(e, e.hp, t, st.dtype, EXECUTE);
        this.bump(3); ev({ tx: e.x, ty: e.y }); break;
      }
      case 'pool': {
        const e = this.strongestOf(this.sigTargets(t, reach, true)); if (!e) return false;
        if ((t.ppools || 0) >= MAX_PPOOLS) return true;
        this.zones.push({ type: 'paragonpool', x: e.x, y: e.y, r: sg.r, life: sg.life, max: sg.life, t, s: { ...st, slowT: 0.6 }, tick: POOL_TICK, color, dtype: st.dtype, dead: false });
        t.ppools = (t.ppools || 0) + 1;
        this.rings.push({ x: e.x, y: e.y, r: 4, max: sg.r, life: 0.4, color }); ev({ tx: e.x, ty: e.y }); break;
      }
      case 'tide': {
        const list = this.sigTargets(t, sg.r); if (!list.length) return false;
        for (const e of list) {
          if (!e.boss) e.d = Math.max(0, e.d - sg.push * (e.big ? PULL_RESIST.big : 1) * (e.fly ? PULL_RESIST.fly : 1));
          this.hit(e, dmg, st, t);
        }
        this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: sg.r, color }, true);
        this.flash = Math.max(this.flash, 0.2); this.bump(6); ev(); break;
      }
      case 'vortex': {
        const e = this.strongestOf(this.sigTargets(t, reach)); if (!e) return false;
        const path = this.pathOf(e); path.posAt(Math.min(path.length, e.d + e.curSpeed * 0.3), TMP);
        this.openHole(t, TMP.x, TMP.y, { r: sg.r, pullR: sg.pullR, pull: sg.pull, life: sg.life, s: { ...st, pierce: 80, crushRate: 0.25 }, big: true, execute: 0 });
        ev({ tx: TMP.x, ty: TMP.y }); break;
      }
      case 'carpet': {
        if (!this.sigTargets(t, reach, true).length) return false;
        const r2 = s.range * s.range, cand = t.pathSamples.filter((p) => dist2(p.x, p.y, t.x, t.y) <= r2);
        if (!cand.length) return true;
        const ts = { ...st, splash: t.base.splash ? Math.min(60, t.base.splash) : 0 };
        for (let i = 0; i < n; i++) {
          const p = cand[Math.floor(this.rng() * cand.length)];
          this.traps.push({ x: p.x + (this.rng() - 0.5) * 16, y: p.y + (this.rng() - 0.5) * 16, uses: sg.uses || 10, t, s: ts, hit: new Set(), life: 30, born: this.time });
          t.traps++;
        }
        ev(); break;
      }
      case 'army': {
        if (!this.sigTargets(t, 2400, true).length || !this.paths.length) return false;
        const k = 1 + PARAGON.dmg * (deg - 1);
        this.spawnMinion(t, { hp: (sg.hp || 1000) * k, dmg, speed: 42, r: sg.r || 24, emoji: '🛡️', boom: 130, big: true });
        t.minions--; this.minions[this.minions.length - 1].special = true;
        this.fxPush({ type: 'spawn', x: t.x, y: t.y, color, r: sg.r || 24 }, true); ev(); break;
      }
      case 'rally': {
        if (!this.enemies.some((e) => !e.dead && this.onScreen(e))) return false;
        for (const o of this.towers) if (o !== t && dist2(o.x, o.y, t.x, t.y) <= sg.r * sg.r && !(o.frenzyT > 0)) { o.frenzyT = sg.dur; o.frenzyX = sg.x; this.refreshTower(o); }
        this.fxPush({ type: 'shockwave', x: t.x, y: t.y, r: sg.r, color }, true);
        this.rings.push({ x: t.x, y: t.y, r: 10, max: sg.r, life: 0.6, color }); this.hooks.sfx?.('ability'); ev(); break;
      }
      case 'fling': {
        const list = this.sigTargets(t, reach); if (!list.length) return false;
        const ps = { ...st, splash: 0, homing: !!sg.homing };
        const life = (reach * 1.3) / 480 + 0.1;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU + this.rng() * 0.2, tg = sg.homing ? list[i % list.length] : null;
          this.projectiles.push({ x: t.x + Math.cos(a) * 16, y: t.y + Math.sin(a) * 16, vx: Math.cos(a) * 480, vy: Math.sin(a) * 480, a, dmg, pierce: sg.pierce || 4, s: ps, t, life, r: 6, hit: [], target: tg, ret: -1, travel: 0, maxTravel: 999, shape: 'shard', color });
        }
        this.hooks.sfx?.('shoot'); ev(); break;
      }
      default: return true;
    }
    return true;
  }

  /** Targets for a volley: the thickest pack, the strongest, random, or spread down the road. */
  pickVolley(list, n, mode) {
    const out = [];
    if (mode === 'strong') { const s = list.slice().sort((a, b) => (b.boss ? 1e9 : 0) + b.rank * 1000 + b.hp - ((a.boss ? 1e9 : 0) + a.rank * 1000 + a.hp)); for (let i = 0; i < n; i++) out.push(s[i % s.length]); }
    else if (mode === 'road') { const s = list.slice().sort((a, b) => b.d - a.d); for (let i = 0; i < n; i++) out.push(s[Math.floor((i / n) * s.length)]); }
    else if (mode === 'random') { for (let i = 0; i < n; i++) out.push(list[Math.floor(this.rng() * list.length)]); }
    else for (let i = 0; i < n; i++) { // dense: of four random slimes, the one with the most neighbours
      let best = null, crowd = -1;
      for (let k = 0; k < 4; k++) { const e = list[Math.floor(this.rng() * list.length)], c = this.near(e.x, e.y, 70).length; if (c > crowd) { crowd = c; best = e; } }
      out.push(best);
    }
    return out;
  }

  /** Paragon pools tick from updateZones. */
  tickParagonPool(z, dt) {
    z.life -= dt; z.tick -= dt;
    if (z.tick <= 0) { z.tick = POOL_TICK; let n = 0; for (const e of this.near(z.x, z.y, z.r, true)) { if (n++ >= 40) break; this.hit(e, z.s.dmg, z.s, z.t); } }
  }
}

/** A copy of an ability with its damage / cash / hp scaled by `k`. */
function scaleAbility(a, k) {
  const o = { ...a };
  for (const key of ['dmg', 'cash', 'hp']) if (typeof o[key] === 'number') o[key] = Math.round(o[key] * k);
  return o;
}
