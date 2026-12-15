/**
 * systems/summons.js — the Watcher Spire (`watcher`, kind `watcher`) and its summon, the Watcher: an original floating
 * cosmic eye sentinel that hovers over the road for a few seconds and fires gaze beams (docs/handoff/v22-gameplay.md §2,
 * docs/BALANCING.md "Watcher Spire"). Also the Hollowmaw's drain, which eats summons and minions.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 *
 * Cycle: the spire charges its rift for `summonCd` s (t.heat 0→1); when it is full and a slime is in reach it summons
 * the Watcher for `summonDur` s. The Watcher picks bosses, then behemoths, then elites, then the strongest slime within
 * `range × WATCHER.leash` of the spire, hovers over it and charges a gaze (`rate` s) that burns a line through the
 * target (the target takes full damage, `pierce − 1` others on the line half). Mk III+ splits extra beams, Mk IV+ the
 * gaze bursts on impact. Bosses take WATCHER.bossX of the gaze. A stunned spire freezes the Watcher's charge.
 */
import { WATCHER } from '../../config.js';
import { dist2, segDist2 } from '../../util.js';

const TMP = { x: 0, y: 0, a: 0 };
const FADE = 0.6;

export class SummonSystem {
  /** Watcher Spire upkeep (from updateTower): rift charge and summoning. The Watcher itself moves in updateSummons. */
  updateWatcherSpire(t, dt) {
    const s = t.eff;
    if (t.summon && !t.summon.dead) { t.heat = Math.max(0, t.summon.life / t.summon.max); t.angle = Math.atan2(t.summon.y - t.y, t.summon.x - t.x); return; }
    t.summon = null;
    t.riftT = Math.min(s.summonCd, (t.riftT ?? s.summonCd * 0.5) + dt);
    t.heat = t.riftT / s.summonCd;
    if (t.riftT < s.summonCd) return;
    t.cd -= dt; if (t.cd > 0) return;
    const target = this.watcherTarget(t, t.x, t.y);
    if (!target) { t.cd = 0.2; return; }
    this.summonWatcher(t, target, s.summonDur);
  }

  /** Open the rift and bring the Watcher out over `target` for `dur` seconds. */
  summonWatcher(t, target, dur) {
    const s = t.eff;
    this.pathOf(target).posAt(target.d + target.curSpeed * 0.4, TMP);
    const w = { kind: 'watcher', id: this.uid(), t, x: TMP.x, y: TMP.y, alt: WATCHER.alt, r: s.wR || 22, life: dur, max: dur, a: Math.PI / 2, charge: 0.35,
      target, state: 'rise', mk: t.vis, born: this.time, vigil: 0, seekT: 0, dead: false };
    this.summons.push(w); t.summon = w; t.riftT = 0; t.recoil = 1;
    this.session.summons = (this.session.summons || 0) + 1;
    this.fxPush({ type: 'summon', x: w.x, y: w.y, kind: 'watcher', r: w.r * 3, id: w.id }, true);
    this.rings.push({ x: w.x, y: w.y, r: 4, max: 70, life: 0.6, color: '#b69cff' });
    this.flash = Math.max(this.flash, 0.15); this.bump(3);
    this.hooks.sfx?.('summon');
    return w;
  }

  /** Best slime for the Watcher: bosses, then behemoths, then elites, then the strongest — within the spire's leash. */
  watcherTarget(t, x, y) {
    const s = t.eff, R = s.range * WATCHER.leash;
    let best = null, bv = -1;
    for (const e of this.near(t.x, t.y, R)) {
      if (e.dead || !this.onScreen(e) || (e.phase && !s.detect)) continue;
      const v = (e.boss ? 4e9 : 0) + (e.big ? 2e9 : 0) + (e.fortified ? 1e9 : 0) + e.rank * 1000 + e.hp - Math.sqrt(dist2(x, y, e.x, e.y)) * 0.01;
      if (v > bv) { bv = v; best = e; }
    }
    return best;
  }

  /** Every summon, every step (game.step): movement, gaze, Hollowmaw drain, expiry. */
  updateSummons(dt) {
    // Hollowmaws drain summons and minions within their reach
    let drains = null;
    for (const e of this.enemies) if (e.def.drain && !e.dead && this.onScreen(e)) (drains || (drains = [])).push(e);
    if (drains) for (const e of drains) { if (e.draining > 0) e.draining -= dt; }
    const S = this.summons;
    for (let i = S.length - 1; i >= 0; i--) {
      const w = S[i], t = w.t;
      if (!this.towers.includes(t)) w.life = Math.min(w.life, 0); // the spire was sold or sacrificed
      if (drains) for (const e of drains) if (dist2(e.x, e.y, w.x, w.y) <= e.def.drain.r ** 2) { w.life -= dt * e.def.drain.rate; e.draining = 0.3; e.drainTo = w; }
      w.life -= dt;
      if (w.vigil > 0) w.vigil -= dt;
      w.state = w.max - w.life < FADE ? 'rise' : w.life < FADE ? 'fade' : 'watch';
      if (w.life <= 0) { this.unsummon(w); S.splice(i, 1); continue; }
      const s = t.eff;
      // keep a target: re-pick when it dies, leaves the leash or every half second (a boss may have arrived)
      w.seekT -= dt;
      const R = s.range * WATCHER.leash;
      if (!w.target || w.target.dead || !this.onScreen(w.target) || dist2(w.target.x, w.target.y, t.x, t.y) > (R + 20) ** 2 || w.seekT <= 0) { w.target = this.watcherTarget(t, w.x, w.y); w.seekT = 0.5; }
      const tg = w.target;
      // hover over the target, a little ahead of it on the road
      if (tg) {
        const hx = tg.x, hy = tg.y - 6, dx = hx - w.x, dy = hy - w.y, d = Math.hypot(dx, dy), step = WATCHER.speed * dt;
        if (d > 1) { const k = Math.min(1, step / d); w.x += dx * k; w.y += dy * k; }
        w.a = Math.atan2(tg.y - w.y, tg.x - w.x);
        // charge the gaze (frozen while the spire is stunned; Unblinking Vigil charges faster)
        if (w.state !== 'rise' && !(t.stun > 0)) w.charge += dt / Math.max(0.15, s.rate) * (w.vigil > 0 ? 1.6 : 1);
        if (w.charge >= 1 && w.state === 'watch' && dist2(tg.x, tg.y, w.x, w.y) < WATCHER.reach ** 2) { w.charge = 0; this.gaze(w, tg); }
      } else w.charge = Math.min(w.charge, 0.8);
    }
    if (drains) for (const e of drains) {
      const r2 = e.def.drain.r ** 2;
      for (const m of this.minions) if (dist2(e.x, e.y, m.x, m.y) <= r2) { m.hp -= m.maxHp * WATCHER.minionDrain * dt * e.def.drain.rate; e.draining = 0.3; e.drainTo = m; }
    }
  }

  /** One gaze: a line from the eye through the target. */
  gaze(w, tg) {
    const t = w.t, s = t.eff, gs = this.sub(t, 'gaze');
    const a = Math.atan2(tg.y - w.y, tg.x - w.x), L = Math.sqrt(dist2(tg.x, tg.y, w.x, w.y)) + 160;
    const ex = w.x + Math.cos(a) * L, ey = w.y + Math.sin(a) * L, lw = s.lineW || 10;
    const hit = (e, mul) => this.hit(e, s.dmg * mul * (e.boss ? WATCHER.bossX : 1), gs, t);
    hit(tg, 1);
    let n = 0;
    const line = this.near((w.x + ex) / 2, (w.y + ey) / 2, L / 2 + 20).filter((e) => e !== tg && !e.dead && (!e.phase || s.detect) && segDist2(e.x, e.y, w.x, w.y, ex, ey) < (e.r + lw) ** 2);
    for (const e of line) { if (++n >= (s.pierce || 1)) break; hit(e, 0.5); }
    const wid = 5 + t.vis * 1.4;
    this.beams.push({ pts: [w.x, w.y, ex, ey], color: '#b69cff', life: 0.3, w: wid, kind: 'gaze', alt: w.alt });
    // Mk III+: the iris splits the gaze onto the next strongest slimes near the target
    if (s.split) {
      const others = this.near(tg.x, tg.y, 160).filter((e) => e !== tg && !e.dead && (!e.phase || s.detect) && this.onScreen(e)).sort((p, q) => q.rank * 1000 + q.hp - (p.rank * 1000 + p.hp));
      for (let i = 0; i < Math.min(s.split, others.length); i++) { const e = others[i]; hit(e, s.splitMul || 0.4); this.beams.push({ pts: [w.x, w.y, e.x, e.y], color: '#6ff3ff', life: 0.25, w: wid * 0.5, kind: 'gaze', alt: w.alt }); }
    }
    // Mk IV+: the gaze collapses into a burst where it lands
    if (s.gazeBurst && !tg.dead) {
      const bs = this.sub(t, 'gazeburst'); let k = 0;
      for (const e of this.near(tg.x, tg.y, s.burstR)) { if (e === tg) continue; if (k++ >= 30) break; this.hit(e, bs.dmg * (e.boss ? WATCHER.bossX : 1), bs, t); }
      this.fxPush({ type: 'explosion', x: tg.x, y: tg.y, r: s.burstR, dtype: 'magic', power: 1.4 }, true);
    }
    this.bump(1.5 + t.vis * 0.5);
    this.hooks.sfx?.('gaze');
  }

  unsummon(w) {
    w.dead = true;
    if (w.t.summon === w) { w.t.summon = null; w.t.riftT = 0; }
    this.fxPush({ type: 'unsummon', x: w.x, y: w.y, kind: 'watcher', r: w.r * 3, id: w.id }, true);
    this.rings.push({ x: w.x, y: w.y, r: 60, max: 6, life: 0.5, color: '#b69cff' });
    this.hooks.sfx?.('unsummon');
  }

  /** Remove a tower's summons at once (sold, sacrificed). */
  dropSummons(t) {
    for (let i = this.summons.length - 1; i >= 0; i--) if (this.summons[i].t === t) { this.unsummon(this.summons[i]); this.summons.splice(i, 1); }
    t.summon = null;
  }
}
