/**
 * systems/attacks.js — tower attack logic and every attack carrier (projectiles, shells, traps, orbit blades, minions).
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { W, H } from '../../config.js';
import { dist2, segDist2, TAU, clamp } from '../../util.js';

export class AttackSystem {
  // ═════════════════════════ TOWERS ═════════════════════════
  updateTower(t, dt) {
    if (t.frenzyT > 0) { t.frenzyT -= dt; if (t.frenzyT <= 0) this.refreshTower(t); }
    for (const a of t.abilities) if (t.abilityCds[a.name] > 0) t.abilityCds[a.name] -= dt;
    if (t.recoil > 0) t.recoil -= dt * 4;
    if (t.stun > 0) { t.stun -= dt; return; }
    const s = t.eff;
    // orbiting blades (Bladewheel, Arcane Orrery path 2)
    if (s.kind === 'orbit' || (s.orbit && s.blades)) this.updateOrbit(t, dt);
    if (s.kind === 'orbit' || s.kind === 'support' || s.kind === 'farm') return;
    t.cd -= dt;
    if (t.cd > 0) return;
    switch (s.kind) {
      case 'proj': case 'beam': case 'mortar': {
        const list = s.range > 2000 ? this.enemies : this.near(t.x, t.y, s.range);
        const target = this.pickTarget(t, list);
        if (!target) { t.cd = 0.05; return; }
        t.angle = Math.atan2(target.y - t.y, target.x - t.x); t.recoil = 1;
        if (s.kind === 'proj') this.fireProj(t, target); else if (s.kind === 'beam') this.fireBeam(t, target); else this.fireMortar(t, target, list);
        t.cd = s.rate; break;
      }
      case 'aoe': {
        const list = this.near(t.x, t.y, s.range).filter((e) => this.onScreen(e));
        if (!list.length) { t.cd = 0.05; return; }
        let targets = list;
        if (s.cone) {
          const tg = this.pickTarget(t, list); if (!tg) { t.cd = 0.05; return; }
          t.angle = Math.atan2(tg.y - t.y, tg.x - t.x);
          targets = list.filter((e) => { let da = Math.atan2(e.y - t.y, e.x - t.x) - t.angle; da = Math.atan2(Math.sin(da), Math.cos(da)); return Math.abs(da) < 0.6; });
          for (let i = 0; i < 3; i++) this.particles.spawn(t.x, t.y, { a: t.angle + (this.rng() - 0.5) * 1.1, speed: s.range * 2.2, life: 0.4, color: i ? '#ffb347' : '#ff5722', size: 6, drag: 1 });
        } else this.rings.push({ x: t.x, y: t.y, r: 8, max: s.range, life: 0.35, color: t.def.color });
        let n = 0;
        for (const e of targets) { if (n++ >= s.pierce) break; this.hit(e, s.dmg, s, t); }
        if (s.frag) this.frag(t, t.x, t.y, s.frag);
        if (s.dtype === 'ice') this.hooks.sfx?.('freeze');
        t.cd = s.rate; t.recoil = 1; break;
      }
      case 'aura': {
        const list = this.near(t.x, t.y, s.range); let n = 0;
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
      const len = Math.min(s.range, 1600), ex = t.x + Math.cos(t.angle) * len, ey = t.y + Math.sin(t.angle) * len;
      const list = (s.range > 2000 ? this.enemies : this.near(t.x, t.y, s.range)).filter((e) => !e.dead && segDist2(e.x, e.y, t.x, t.y, ex, ey) < (e.r + 7) ** 2);
      list.sort((a, b) => dist2(a.x, a.y, t.x, t.y) - dist2(b.x, b.y, t.x, t.y));
      for (const e of list.slice(0, s.pierce)) { this.hit(e, s.dmg, s, t); hits.push(e); }
      this.beams.push({ pts: [t.x, t.y, ex, ey], color: t.def.color, life: 0.12, w: 4 });
    } else {
      this.hit(target, s.dmg, s, t); hits.push(target);
      this.beams.push({ pts: s.sniper ? [target.x, target.y - 60, target.x, target.y] : [t.x, t.y, target.x, target.y], color: s.dtype === 'energy' ? '#fff59d' : t.def.color, life: 0.1, w: s.sniper ? 3 : 2.5, zig: s.dtype === 'energy' });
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
      this.beams.push({ pts: [last.x, last.y, best.x, best.y], color: s.dtype === 'energy' ? '#fff59d' : t.def.color, life: 0.12, w: 2, zig: true });
      this.hit(best, s.dmg, s, t); last = best;
    }
    if (s.frag) this.frag(t, target.x, target.y, s.frag);
    if (s.dtype === 'energy') this.hooks.sfx?.('zap'); else this.hooks.sfx?.('shoot');
  }

  fireMortar(t, target, list) {
    const s = t.eff, n = s.count || 1;
    const vis = list.filter((e) => !e.dead && (!e.phase || s.detect) && this.onScreen(e));
    for (let i = 0; i < n; i++) {
      const tg = s.random ? vis[Math.floor(this.rng() * vis.length)] : (i === 0 ? target : vis[Math.floor(this.rng() * vis.length)]);
      if (!tg) continue;
      const p = this.pathOf(tg).posAt(tg.d + tg.curSpeed * (s.delay || 0.5), {});
      this.shells.push({ sx: t.x, sy: t.y, x: p.x + (this.rng() - 0.5) * 12, y: p.y + (this.rng() - 0.5) * 12, time: 0, delay: (s.delay || 0.5) + i * 0.06, s, t, star: s.random });
    }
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
    this.shake = Math.max(this.shake, Math.min(5, r / 18));
    this.hooks.sfx?.('boom');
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
        if (p.s.splash > 0) { this.explode(p.x, p.y, p.s.splash, p.s, p.t, Math.max(30, p.s.pierce * 8)); p.pierce--; }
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
      for (const e of this.near(bx, by, 12)) {
        const last = t.orbHits.get(e.id) || -9;
        if (this.time - last < s.rate) continue;
        t.orbHits.set(e.id, this.time); this.hit(e, s.dmg, s, t);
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
        const last = m.hits.get(e.id) || -9; if (this.time - last < 0.4) continue;
        m.hits.set(e.id, this.time);
        this.hit(e, m.dmg, m.t.eff, m.t);
        if (m.chain) { let from = e; for (let c = 0; c < m.chain; c++) { const nx = this.near(from.x, from.y, 80).find((o) => o !== from && !o.dead); if (!nx) break; this.beams.push({ pts: [from.x, from.y, nx.x, nx.y], color: '#fff59d', life: 0.1, w: 2, zig: true }); this.hit(nx, m.dmg, m.t.eff, m.t); from = nx; } }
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
  }
}
