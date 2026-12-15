/**
 * render3d/fx/effects.js — recipes for the one-shot events in game.fx (contract §4.5) and a few
 * internal follow-ups. Each recipe is a burst of stateless particles, timed decals, a light flash and
 * (for hits) a damage number; nothing here needs per-frame upkeep.
 *
 * Design rules: bright core + quick fade (most things are gone in < 0.5 s; only flat ground marks
 * linger), size and count scale with `power` / radius, colour comes from the damage type, and anything
 * opaque (smoke, goo) stays small or thin so the slimes underneath are never hidden for long.
 * Every field is optional: a recipe must survive `{ type, x, y }` alone.
 */
import { TAU, col, elem, rnd, rnds, rr, clamp } from './core.js';
import { SHAPE } from './particles.js';
import { LINE, DECAL } from './batches.js';

const WHITE = col('#ffffff'), HOT = col('#ffc56e'), FIRE = col('#ff6a1f'), DEEP = col('#a81c05'), SMOKE0 = col('#4a433d'), SMOKE1 = col('#8a827a'), DUST = col('#b9ad98'),
  SCORCH = col('#120c07'), ICE = col('#c9f1ff'), FROSTC = col('#e6f8ff'), GOLD = col('#ffd23f'), SHIELD = col('#7fd8ff'), RED = col('#ff3b2f'), VOIDC = col('#b14dff'),
  POISON = col('#6fd61f'), POISOND = col('#2f6b12'), LEAF = col('#5fbf3a'), STATICC = col('#7fd4ff'), WARN = col('#ff7a2a'),
  SUN = col('#ffc94a'), SUNHOT = col('#fff1c2'), SUNFIRE = col('#ff8a1f'),
  GAZE = col('#3dffd2'), GAZEHOT = col('#e6fff8'), GAZEV = col('#1fb89a'), PGOLD = col('#ffd35a'), PWHITE = col('#fff6dc');
/** Where offerings burn on the Sun God Temple's altar, relative to the tower (world units; see tools/blender/towers_sun.py). */
const ALTAR_H = 26, ALTAR_DZ = 6;
const H = 13;
const num = (v, d) => (typeof v === 'number' && v === v ? v : d);

/** n particles thrown outwards and up from (x, h, y). The caller has already set shape/colour/size on ps.s. */
function spray(ps, n, x, h, y, v0, v1, up0, up1, jitter = 0) {
  const s = ps.s;
  for (let i = 0; i < n; i++) {
    const a = rnd() * TAU, v = rr(v0, v1);
    s.x = x + rnds(jitter); s.y = h + rnds(jitter * 0.5); s.z = y + rnds(jitter); s.vx = Math.cos(a) * v; s.vz = Math.sin(a) * v; s.vy = rr(up0, up1); ps.put();
  }
}
function sparks(F, n, x, h, y, c0, c1, speed, size = 2.8, life = 0.32) {
  const ps = F.ps, s = ps.begin(SHAPE.SPARK, true); ps.ramp(c0, 2.6, c1, 0.9); s.grav = 430; s.stretch = 0.032; s.s0 = size; s.s1 = 0.5;
  n = ps.n(n);
  for (let i = 0; i < n; i++) { const a = rnd() * TAU, v = speed * rr(0.45, 1); s.x = x; s.y = h; s.z = y; s.vx = Math.cos(a) * v; s.vz = Math.sin(a) * v; s.vy = speed * rr(0.15, 0.85); s.life = life * rr(0.6, 1.2); ps.put(); }
}
function flash(F, x, h, y, size, c, life = 0.12, k = 3) {
  const ps = F.ps, s = ps.begin(SHAPE.FLARE, true); ps.ramp(c, k, c, k * 0.4); s.x = x; s.y = h; s.z = y; s.life = life; s.s0 = size * 0.55; s.s1 = size; ps.put();
}
function smoke(F, n, x, h, y, r, c0 = SMOKE0, c1 = SMOKE1, alpha = 0.3, life = 0.65) {
  const ps = F.ps, s = ps.begin(SHAPE.PUFF, false); ps.ramp(c0, 1, c1, 1); s.alpha = alpha; s.drag = 2.2; s.fadeIn = 0.18; s.spin = 0.6;
  n = ps.n(n);
  for (let i = 0; i < n; i++) { const a = rnd() * TAU, d = rnd() * r * 0.4; s.x = x + Math.cos(a) * d; s.y = h + rnd() * r * 0.2; s.z = y + Math.sin(a) * d; s.vx = Math.cos(a) * r * 0.9; s.vz = Math.sin(a) * r * 0.9; s.vy = rr(30, 70);
    s.life = life * rr(0.75, 1.2); s.delay = rnd() * 0.08; s.s0 = r * 0.25; s.s1 = r * rr(0.5, 0.7); ps.put(); }
  s.delay = 0;
}
function goo(F, n, x, h, y, r, c, v0, v1, up0, up1) {
  const ps = F.ps, s = ps.begin(SHAPE.DROP, false); ps.ramp(c, 1.15, c, 0.9); s.grav = 540; s.land = true;
  n = ps.n(n);
  for (let i = 0; i < n; i++) { const a = rnd() * TAU, v = rr(v0, v1); s.x = x + Math.cos(a) * r * 0.3; s.y = Math.max(3, h + rnds(r * 0.3)); s.z = y + Math.sin(a) * r * 0.3; s.vx = Math.cos(a) * v; s.vz = Math.sin(a) * v; s.vy = rr(up0, up1);
    s.life = rr(0.6, 0.95); s.s0 = r * rr(0.28, 0.5); s.s1 = s.s0 * 0.6; ps.put(); }
}

export const EVENTS = {
  // ── a damage instance landed ──
  hit(F, e) {
    const x = e.x, y = e.y, crit = !!e.crit, c = crit ? GOLD : e.exec ? VOIDC : elem(e.dtype), h = (e.alt || 0) + Math.max(H, num(e.r, 0) * 0.9), ps = F.ps;
    if (F.numbers && !(e.dot && e.dmg < 1)) F.text.number(x, h + 8, y, num(e.dmg, 0), crit, e.dtype, e.big);   // sub-1 burn ticks would only be noise
    if (e.dot) return;                                       // burn / poison ticks: the number is enough
    if (e.exec) { flash(F, x, h, y, 34, VOIDC, 0.16, 3); F.decals.shot(DECAL.RING, x, y, 22, 3, VOIDC, 2, 1, 0.18, 1, 0, 0, 0.16); return; }   // Event Horizon execute: snuffed out, not struck
    if (F.budget.hit-- <= 0 && !crit) return;
    if (F.budget.hit < -14) return;
    flash(F, x, h, y, crit ? 30 : 13, c, crit ? 0.14 : 0.09, crit ? 3.2 : 2.4);
    sparks(F, crit ? 8 : 3, x, h, y, crit ? WHITE : c, c, crit ? 230 : 150, crit ? 3.4 : 2.5, 0.26);
    if (crit) { const s = ps.begin(SHAPE.STAR, true); ps.ramp(WHITE, 3, GOLD, 1.5); s.x = x; s.y = h; s.z = y; s.life = 0.22; s.s0 = 44; s.s1 = 14; s.spin = 3; ps.put(); F.decals.shot(DECAL.RING, x, y, 5, 26, GOLD, 1.6, 0.9, 0.2, 1, 0, 0, 0.14); }
    else if (e.dtype === 'ice') { const s = ps.begin(SHAPE.SHARD, false); ps.ramp(ICE, 1.1); s.grav = 380; s.land = true; s.spin = 9; s.life = 0.45; s.s0 = 4; s.s1 = 2.5; spray(ps, 2, x, h, y, 40, 110, 50, 130); }
    else if (e.dtype === 'poison' || e.dtype === 'nature') goo(F, 2, x, h, y, 7, e.dtype === 'poison' ? POISON : LEAF, 30, 90, 60, 130);
    else if (e.dtype === 'fire') { const s = ps.begin(SHAPE.PUFF, true); ps.ramp(HOT, 2, FIRE, 0.3); s.x = x; s.y = h; s.z = y; s.vy = 40; s.life = 0.26; s.s0 = 7; s.s1 = 13; s.alpha = 0.8; ps.put(); }
    else if (e.dtype === 'magic' || e.dtype === 'energy') { const s = ps.begin(SHAPE.STAR, true); ps.ramp(WHITE, 2.4, c, 1); s.x = x; s.y = h; s.z = y; s.life = 0.16; s.s0 = 20; s.s1 = 6; ps.put(); }
  },

  // ── blast ──
  explosion(F, e) {
    const x = e.x, y = e.y, r = clamp(num(e.r, 40), 8, 400), P = clamp(num(e.power, r / 50), 0.25, 2.5), dt = e.dtype || 'blast', c = elem(dt), ps = F.ps, D = F.decals;
    const hc = 6 + r * 0.12;
    flash(F, x, hc + 4, y, r * (0.8 + 0.2 * P), c, 0.07 + 0.02 * P, 2);
    D.shot(DECAL.GLOW, x, y, r * 0.8, r * 1.5, c, 1, 0.45, 0.22);
    D.shot(DECAL.SHOCK, x, y, r * 0.2, r * 1.12, dt === 'fire' || dt === 'blast' ? HOT : c, 1.1, 0.9, 0.26 + 0.05 * P);
    F.lights.flash(x, 24 + r * 0.2, y, c, 1500 * P, Math.max(160, r * 4.5), 0.2 + 0.05 * P);
    switch (dt) {
      case 'ice': {
        let s = ps.begin(SHAPE.SHARD, false); ps.ramp(FROSTC, 1.15, ICE, 1); s.grav = 420; s.land = true; s.spin = 10; s.life = 0.7; s.s0 = 3.5 + 2.5 * P; s.s1 = 2.5;
        spray(ps, ps.n(9 + 8 * P), x, hc, y, r * 1.6, r * 4.2, 60, 190, r * 0.15);
        s = ps.begin(SHAPE.STAR, true); ps.ramp(WHITE, 2.6, ICE, 1); s.life = 0.3; s.s0 = 16; s.s1 = 3; s.drag = 3; spray(ps, ps.n(5), x, hc, y, r, r * 2.4, 10, 70, r * 0.2);
        smoke(F, 3 + 2 * P, x, hc, y, r, FROSTC, WHITE, 0.26, 0.55);
        D.shot(DECAL.FROST, x, y, r * 0.5, r * 0.92, FROSTC, 1.25, 0.7, 1.7, 0, 0.45);
        break;
      }
      case 'magic': {
        D.shot(DECAL.RUNE, x, y, r * 0.45, r * 1.0, c, 1.9, 1, 0.5, 1, 0.3);
        D.shot(DECAL.RING, x, y, r * 0.2, r * 1.25, c, 1.4, 0.8, 0.3, 1, 0, 0.09, 0.07);
        let s = ps.begin(SHAPE.GLOW, true); ps.ramp(WHITE, 2.6, c, 1.4); s.orbit = true; s.x = x; s.z = y; s.drag = 3.6; s.grav = 46; s.stretch = 0.03; s.s1 = 1.2;      // wisps unwinding from the core
        for (let i = ps.n(10 + 6 * P); i > 0; i--) { s.y = hc + rnds(4); s.vx = r * rr(0.15, 0.3); s.vy = rnd() * TAU; s.vz = rr(5, 9) * (rnd() < 0.5 ? -1 : 1); s.life = rr(0.35, 0.55); s.s0 = rr(4, 7); ps.put(); }
        s = ps.begin(SHAPE.STAR, true); ps.ramp(WHITE, 2.6, c, 1); s.life = 0.36; s.s0 = 15; s.s1 = 3; s.drag = 2.5; spray(ps, ps.n(6 + 3 * P), x, hc, y, r * 1.2, r * 3, 20, 110, r * 0.2);
        D.shot(DECAL.GLOW, x, y, r * 0.9, r * 0.9, c, 0.8, 0.4, 0.6);
        break;
      }
      case 'energy': {
        sparks(F, 14 + 8 * P, x, hc, y, WHITE, c, r * 5.5, 3, 0.3);
        D.shot(DECAL.STATIC, x, y, r * 0.7, r, STATICC, 1.6, 1, 0.35, 1, 0.3);
        for (let i = 0, n = F.ps.n(3 + 2 * P); i < n; i++) { const a = rnd() * TAU, d = r * rr(0.6, 1); F.arc(x, hc, y, x + Math.cos(a) * d, 3, y + Math.sin(a) * d, 8, c, 1.8, rr(0.1, 0.2), LINE.ENERGY, Math.max(4, d * 0.16)); }
        break;
      }
      case 'poison': {
        smoke(F, 6 + 4 * P, x, hc, y, r, POISON, POISOND, 0.34, 1.1);
        goo(F, 6 + 3 * P, x, hc, y, r * 0.3, POISON, r * 1.2, r * 2.6, 60, 170);
        const s = ps.begin(SHAPE.BUBBLE, true); ps.ramp(POISON, 1.8); s.drag = 1.5; s.life = 0.7; s.s0 = 3; s.s1 = 7; spray(ps, ps.n(6), x, hc, y, r * 0.3, r * 1.2, 20, 70, r * 0.4);
        D.shot(DECAL.SPLAT, x, y, r * 0.5, r * 0.8, POISOND, 1.3, 0.6, 2.2, 0, 0.5);
        break;
      }
      case 'nature': case 'sharp': {
        const leaf = dt === 'nature', s = ps.begin(SHAPE.SHARD, false); ps.ramp(leaf ? LEAF : col('#d7dbe0'), 1.1); s.grav = leaf ? 190 : 430; s.drag = leaf ? 1.6 : 0; s.land = !leaf; s.spin = 8; s.life = 0.65; s.s0 = 4.5; s.s1 = 3;
        spray(ps, ps.n(8 + 6 * P), x, hc, y, r * 1.5, r * 3.6, 50, 170, r * 0.15);
        sparks(F, 6 + 4 * P, x, hc, y, WHITE, c, r * 4, 2.6, 0.26);
        smoke(F, 3 + 2 * P, x, hc, y, r, DUST, DUST, 0.26, 0.55);
        break;
      }
      default: {  // blast, fire and anything unknown: fireball → smoke, flying sparks, burn mark
        const fire = dt === 'fire';
        let s = ps.begin(SHAPE.PUFF, true); ps.ramp(HOT, 1.5, fire ? FIRE : DEEP, 0.5); s.drag = 4.5; s.spin = 1.2; s.alpha = 0.6;
        for (let i = ps.n(5 + 6 * P + (fire ? 3 : 0)); i > 0; i--) { const a = rnd() * TAU, v = r * rr(0.8, 2.4); s.x = x + rnds(r * 0.18); s.y = hc + rnd() * r * 0.2; s.z = y + rnds(r * 0.18); s.vx = Math.cos(a) * v; s.vz = Math.sin(a) * v; s.vy = rr(30, 110);
          s.life = rr(0.26, 0.48); s.s0 = r * rr(0.3, 0.45); s.s1 = r * rr(0.7, 0.95); ps.put(); }
        smoke(F, 2 + 2 * P - (fire ? 1 : 0), x, hc + 6, y, r);
        sparks(F, 8 + 9 * P, x, hc, y, HOT, FIRE, r * 5 + 60, 2.8 + 0.5 * P, 0.42);
        if (!fire) { s = ps.begin(SHAPE.SHARD, false); ps.ramp(col('#3b342d'), 1); s.grav = 520; s.land = true; s.spin = 11; s.life = 0.75; s.s0 = 3.2; s.s1 = 2.4; spray(ps, ps.n(3 + 3 * P), x, hc, y, r * 1.4, r * 3.4, 90, 220, r * 0.1); }
        else { s = ps.begin(SHAPE.DOT, true); ps.ramp(HOT, 2.4, FIRE, 0.6); s.drag = 1.4; s.grav = -30; s.life = 1; s.s0 = 2.4; s.s1 = 0.6; s.delay = 0.1; spray(ps, ps.n(5 + 3 * P), x, hc, y, r * 0.3, r * 1.3, 20, 70, r * 0.4); s.delay = 0; }
        D.shot(DECAL.SCORCH, x, y, r * 0.5, r * 0.55, SCORCH, 1, 0.3 + 0.1 * P, 2.2, 0, 0.4);
      }
    }
  },

  shockwave(F, e) {
    const r = clamp(num(e.r, 80), 10, 900), c = col(e.color, '#ffffff'), life = clamp(r / 420, 0.22, 0.5);
    F.decals.shot(DECAL.SHOCK, e.x, e.y, r * 0.12, r, c, 1.5, 1, life);
    F.decals.shot(DECAL.RING, e.x, e.y, r * 0.1, r * 0.8, WHITE, 1, 0.5, life * 1.1, 1, 0, 0.06, 0.05);
    const ps = F.ps, s = ps.begin(SHAPE.PUFF, false); ps.ramp(DUST, 1); s.alpha = 0.24; s.drag = 3.5; s.life = life * 1.3; s.s0 = 6; s.s1 = 14; s.fadeIn = 0.2;     // dust kicked up along the front
    for (let i = ps.n(8), n = i; i > 0; i--) { const a = (i / n) * TAU + rnd(); s.x = e.x + Math.cos(a) * r * 0.2; s.y = 4; s.z = e.y + Math.sin(a) * r * 0.2; s.vx = Math.cos(a) * r * 3.2; s.vz = Math.sin(a) * r * 3.2; s.vy = 14; ps.put(); }
  },

  // ── slime burst ──
  death(F, e) {
    const x = e.x, y = e.y, r = clamp(num(e.r, 12), 5, 80), c = col(e.color, '#7ed957'), h = e.fly ? (e.alt || 40) : r * 0.8, D = F.decals, ps = F.ps;
    if (e.boss) { bossFinisher(F, e, r, c); return; }
    const cheap = !e.big && F.budget.death-- <= 0;            // hundreds popping at once: keep the pop, drop the extras
    goo(F, cheap ? 2 : e.big ? 20 : 4 + r * 0.25, x, h, y, r, c, e.big ? 80 : 45, e.big ? 240 : 130, e.big ? 110 : 70, e.big ? 300 : 170);
    const s = ps.begin(SHAPE.GLOW, true); ps.ramp(c, 2, c, 0.8); s.x = x; s.y = h; s.z = y; s.life = 0.11; s.s0 = r * 1.6; s.s1 = r * 3; ps.put();
    if (cheap) return;
    D.shot(DECAL.RING, x, y, r * 0.5, r * (e.big ? 2.6 : 1.8), c, 1.1, 0.7, 0.2, 1, 0, 0, 0.12);
    if (!e.fly) D.shot(DECAL.SPLAT, x, y, r * 0.7, r * (e.big ? 1.7 : 1.15), c, 0.9, 0.78, e.big ? 2.6 : 1.5, 0, 0.5);
    if (e.big) {
      flash(F, x, h, y, r * 3.4, c, 0.14, 2.6);
      D.shot(DECAL.SHOCK, x, y, r * 0.4, r * 3, c, 1, 0.8, 0.3);
      sparks(F, 12, x, h, y, WHITE, c, 260, 3, 0.36);
      F.lights.flash(x, 30, y, c, 2200, 260, 0.22);
    }
  },
  _goo(F, e) { goo(F, e.n, e.x, e.h, e.y, e.r, e.c, e.v0, e.v1, e.u0, e.u1); flash(F, e.x, e.h, e.y, e.r * 3, e.c, 0.12, 2.4); F.decals.shot(DECAL.SPLAT, e.x, e.y, e.r * 0.6, e.r * 1.3, e.c, 0.9, 0.78, 2.4, 0, 0.5); },
  _bossEnd(F, e) {
    const { x, y, r, c } = e, h = r * 0.8, D = F.decals, ps = F.ps;
    flash(F, x, h, y, r * 7, c, 0.22, 3.6);
    goo(F, 46, x, h, y, r, c, 120, 380, 140, 420);
    goo(F, 14, x, h + 20, y, r * 0.7, c, 20, 110, 380, 520);                         // a column thrown straight up that rains back down
    sparks(F, 26, x, h, y, WHITE, c, 420, 3.6, 0.5);
    let s = ps.begin(SHAPE.STAR, true); ps.ramp(WHITE, 3, c, 1.2); s.drag = 2; s.life = 0.6; s.s0 = 24; s.s1 = 4; spray(ps, ps.n(16), x, h, y, 120, 360, 40, 220, r * 0.4);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU + rnds(0.15), d = r * rr(2.6, 4.2); F.arc(x, h, y, x + Math.cos(a) * d, h + rnds(20), y + Math.sin(a) * d, 9, WHITE, 2, rr(0.25, 0.4)); }    // light breaking out of the body
    D.shot(DECAL.SHOCK, x, y, r * 0.5, r * 5, c, 1.2, 0.9, 0.5);
    D.shot(DECAL.RING, x, y, r * 0.5, r * 7, c, 1.2, 0.6, 0.7, 1, 0, 0.1, 0.04);
    D.shot(DECAL.GLOW, x, y, r * 3, r * 6, c, 1.6, 0.9, 0.4);
    D.shot(DECAL.SPLAT, x, y, r * 1.2, r * 2.6, c, 0.9, 0.8, 4.5, 0, 0.6);
    F.lights.flash(x, 60, y, c, 9000, 700, 0.45);
  },

  muzzle(F, e) {
    if (F.budget.muzzle-- <= 0) return;
    const P = clamp(num(e.power, 1), 0.3, 2.5), c = elem(e.dtype), t = e.id != null ? F.towerById(e.id) : null, ps = F.ps;
    let x = e.x, h = 34, y = e.y;
    if (t) { const m = F.muzzle(t); x = m.x; h = m.y; y = m.z; }
    const a = num(e.a, t ? t.angle : 0), ux = Math.cos(a), uz = Math.sin(a);
    const Q = Math.min(P, 1.7);                             // siege shots are powerful, but the flash must not swallow the tower
    let s = ps.begin(SHAPE.FLASH, true); ps.ramp(c, 2.6, c, 1.3); s.x = x + ux * 4; s.y = h; s.z = y + uz * 4; s.life = 0.075; s.s0 = 11 * Q; s.s1 = 20 * Q; ps.put();
    s = ps.begin(SHAPE.SPARK, true); ps.ramp(WHITE, 2.4, c, 1); s.stretch = 0.03; s.grav = 200; s.s0 = 2.2 + P * 0.6; s.s1 = 0.5;
    for (let i = ps.n(2 + 2 * P); i > 0; i--) { const v = rr(120, 260) * (0.7 + 0.3 * P); s.x = x; s.y = h; s.z = y; s.vx = ux * v + rnds(50); s.vz = uz * v + rnds(50); s.vy = rnds(50); s.life = rr(0.1, 0.2); ps.put(); }
    if (e.dtype === 'blast' || e.dtype === 'sharp' && P >= 1.5) { s = ps.begin(SHAPE.PUFF, false); ps.ramp(SMOKE1, 1, DUST, 1); s.alpha = 0.26; s.drag = 4; s.fadeIn = 0.2; s.x = x; s.y = h; s.z = y; s.vx = ux * 70; s.vz = uz * 70; s.vy = 16; s.life = 0.45; s.s0 = 5 * P; s.s1 = 13 * P; ps.put(); }
    if (P >= 1.4) F.lights.flash(x, h, y, c, 700 * P, 170, 0.1);
  },

  meteor(F, e) {
    const r = clamp(num(e.r, 70), 15, 400), orbital = e.style === 'orbital', fire = !e.dtype || e.dtype === 'fire' || e.dtype === 'blast';
    F.meteors.push({ x: e.x, y: e.y, r, delay: Math.max(0.05, num(e.delay, 0.8)), age: 0, pt: 0, sd: rnd() * 10, sx: e.x + 150 + rnds(40), sy: 520, sz: e.y - 230 + rnds(40),
      orbital, fire: fire || e.style === 'solar', c: orbital ? col(e.color, '#5fd7ff') : e.style === 'solar' ? SUN : fire ? FIRE : col(e.color, '#a77bff') });
  },
  /** The rock arrives. The damage blast is the sim's own `explosion` event; this is the ground giving way under it. */
  _meteorLand(F, m) {
    const D = F.decals, ps = F.ps, r = m.r;
    if (m.orbital) { D.shot(DECAL.SHOCK, m.x, m.y, r * 0.2, r * 1.6, m.c, 1.6, 1, 0.36); D.shot(DECAL.SCORCH, m.x, m.y, r * 0.4, r * 0.45, SCORCH, 1, 0.7, 3.5, 0, 0.55); sparks(F, 22, m.x, 6, m.y, WHITE, m.c, r * 4 + 160, 3.2, 0.5); return; }
    const HOTC = m.fire ? HOT : WHITE, C = m.c;
    D.shot(DECAL.SHOCK, m.x, m.y, r * 0.2, r * 1.5, HOTC, 1.6, 1, 0.38);
    D.shot(DECAL.SCORCH, m.x, m.y, r * 0.55, r * 0.6, SCORCH, 1, 0.7, 3.5, 0, 0.55);
    flash(F, m.x, 12, m.y, r * 2, C, 0.16, 3.4);
    sparks(F, 18, m.x, 6, m.y, HOTC, C, r * 4 + 120, 3.2, 0.5);
    const s = ps.begin(SHAPE.SHARD, false); ps.ramp(col('#3b342d'), 1); s.grav = 520; s.land = true; s.spin = 10; s.life = 0.85; s.s0 = 4; s.s1 = 3; spray(ps, ps.n(10), m.x, 6, m.y, r * 1.2, r * 3, 120, 300, r * 0.15);
    smoke(F, 5, m.x, 10, m.y, r * 0.7, SMOKE0, SMOKE1, 0.4, 0.9);
    F.lights.flash(m.x, 40, m.y, C, 5000, Math.max(260, r * 4), 0.3);
  },

  levelup(F, e) {
    const c = col(e.color, '#ffe066'), lv = clamp(num(e.level, 2), 1, 5), top = 46 + lv * 9, ps = F.ps, D = F.decals;
    for (let i = 0; i < 3; i++) D.shot(DECAL.RING, e.x, e.y, 30 - i * 3, 24 - i * 4, c, 1.8, 0.95, 0.6, 1, 0.3, i * 0.09, 0.1, top * (1 - i * 0.18));   // hoops climbing the tower
    D.shot(DECAL.GLOW, e.x, e.y, 30, 62, c, 1.5, 0.8, 0.4);
    D.shot(DECAL.RING, e.x, e.y, 20, 58, WHITE, 1.3, 0.7, 0.35, 1, 0, 0, 0.07);
    const s = ps.begin(SHAPE.STAR, true); ps.ramp(WHITE, 2.6, c, 1.6); s.orbit = true; s.x = e.x; s.z = e.y; s.drag = 0.55; s.fadeIn = 0.1; s.s1 = 2;                 // sparkles winding upwards
    for (let i = ps.n(12 + lv * 3); i > 0; i--) { s.y = rr(2, 14); s.vx = rr(20, 28); s.vy = rnd() * TAU; s.vz = rr(5, 8); s.grav = top / rr(0.55, 0.8); s.life = rr(0.6, 0.9); s.s0 = rr(7, 12); s.delay = rnd() * 0.2; ps.put(); }
    s.delay = 0;
    F.arc(e.x, 2, e.y, e.x, top + 50, e.y, 16, c, 1.3, 0.32);
    F.lights.flash(e.x, top, e.y, c, 1600, 220, 0.3);
  },

  spawn(F, e) {
    const r = clamp(num(e.r, 12), 4, 60), c = col(e.color, '#c08bff');
    F.decals.shot(DECAL.RING, e.x, e.y, r * 0.4, r * 2, c, 1.6, 0.8, 0.3, 1, 0, 0, 0.12);
    smoke(F, 4, e.x, r * 0.6, e.y, r * 1.1, c, c, 0.3, 0.45);
    const ps = F.ps, s = ps.begin(SHAPE.GLOW, true); ps.ramp(WHITE, 2, c, 1.4); s.drag = 1; s.life = 0.5; s.s0 = 4; s.s1 = 1; spray(ps, ps.n(5), e.x, r * 0.5, e.y, 5, 30, 40, 110, r * 0.5);
  },
  teleport(F, e) {
    const r = clamp(num(e.r, 12), 4, 60), c = col(e.color, '#c08bff'), D = F.decals, x2 = num(e.x2, e.x), y2 = num(e.y2, e.y);
    D.shot(DECAL.RING, e.x, e.y, r * 2.2, r * 0.3, c, 1.6, 0.9, 0.22, 1, 0, 0, 0.14);                 // folds in here…
    D.shot(DECAL.RING, x2, y2, r * 0.3, r * 2.2, c, 1.8, 0.9, 0.28, 1, 0, 0.05, 0.12);                // …and out there
    if (x2 !== e.x || y2 !== e.y) F.arc(e.x, r, e.y, x2, r, y2, r * 1.6, c, 1.8, 0.24, LINE.TRAIL);
    flash(F, x2, r, y2, r * 3, c, 0.12, 2.6);
    const ps = F.ps, s = ps.begin(SHAPE.STAR, true); ps.ramp(WHITE, 2.4, c, 1); s.drag = 2; s.life = 0.35; s.s0 = 10; s.s1 = 2; spray(ps, ps.n(6), x2, r, y2, 30, 110, 10, 90, r * 0.4);
  },
  shieldhit(F, e) {
    const r = clamp(num(e.r, 14), 5, 80), ps = F.ps;
    let s = ps.begin(SHAPE.RING, true); ps.ramp(WHITE, 2.2, SHIELD, 1.4); s.x = e.x; s.y = r; s.z = e.y; s.life = 0.2; s.s0 = r * 2.3; s.s1 = r * 3.1; ps.put();
    s = ps.begin(SHAPE.GLOW, true); ps.ramp(SHIELD, 1.6); s.x = e.x; s.y = r; s.z = e.y; s.life = 0.12; s.s0 = r * 2.6; s.s1 = r * 3; s.alpha = 0.5; ps.put();
  },
  shieldbreak(F, e) {
    const r = clamp(num(e.r, 14), 5, 80), ps = F.ps;
    let s = ps.begin(SHAPE.SHARD, true); ps.ramp(WHITE, 2.2, SHIELD, 1.2); s.grav = 260; s.spin = 12; s.life = 0.5; s.s0 = 5; s.s1 = 2; spray(ps, ps.n(14), e.x, r, e.y, r * 3, r * 8, 30, 160, r * 0.6);
    s = ps.begin(SHAPE.RING, true); ps.ramp(WHITE, 2.6, SHIELD, 1.2); s.x = e.x; s.y = r; s.z = e.y; s.vx = s.vy = s.vz = 0; s.life = 0.28; s.s0 = r * 2.2; s.s1 = r * 5; ps.put();
    flash(F, e.x, r, e.y, r * 3.4, SHIELD, 0.12, 3);
    F.decals.shot(DECAL.SHOCK, e.x, e.y, r * 0.5, r * 2.8, SHIELD, 1.5, 0.9, 0.26);
  },

  reward(F, e) {
    F.text.reward(e.x, 30, e.y, e.text, e.color || '#ffe066', e.icon || '');
    const c = col(e.color, '#ffe066'), ps = F.ps, s = ps.begin(SHAPE.STAR, true); ps.ramp(WHITE, 2.4, c, 1.4); s.drag = 1.5; s.life = 0.6; s.s0 = 10; s.s1 = 2; spray(ps, ps.n(6), e.x, 26, e.y, 10, 50, 40, 120, 10);
  },
  leak(F, e) {
    const n = clamp(num(e.n, 1), 1, 20), D = F.decals;
    D.shot(DECAL.RING, e.x, e.y, 10, 54 + n * 2, RED, 1.9, 1, 0.4, 1, 0, 0, 0.12);
    D.shot(DECAL.RING, e.x, e.y, 10, 54 + n * 2, RED, 1.6, 0.8, 0.4, 1, 0, 0.14, 0.1);
    D.shot(DECAL.GLOW, e.x, e.y, 40, 80, RED, 1.5, 0.8, 0.45);
    sparks(F, 6, e.x, 10, e.y, WHITE, RED, 170, 2.8, 0.35);
    F.leak = Math.min(0.75, Math.max(F.leak, 0.4 + n * 0.04));
  },

  /**
   * A tower offered to the Sun God Temple (x, y = the offering, tx, ty = the temple). The offering's model dissolves in
   * the tower layer; here: a column of gold rises where it stood, its light streams in arcs to the altar, the temple flares.
   */
  sacrifice(F, e) {
    const x = e.x, y = e.y, tx = num(e.tx, x), ty = num(e.ty, y), v = clamp(num(e.value, 1500) / 4000 + 0.5, 0.5, 2), ps = F.ps, D = F.decals, c = col(e.color, '#ffb627');
    D.shot(DECAL.GLOW, x, y, 30, 60 * v, SUN, 1.6, 0.9, 1.2);
    D.shot(DECAL.RING, x, y, 8, 46 * v, SUNHOT, 1.8, 1, 0.8, 1, 0, 0, 0.08);
    D.shot(DECAL.RUNE, x, y, 26 * v, 38 * v, SUN, 1.5, 0.9, 1.3, 1, 0.3);
    F.arc(x, 0, y, x, 240, y, 56 * v, SUN, 1.7, 1.4);                                // the column of light
    F.arc(x, 0, y, x, 220, y, 20 * v, SUNHOT, 2.6, 1.2);
    flash(F, x, 30, y, 70 * v, SUN, 0.6, 3);
    F.lights.flash(x, 50, y, SUN, 3500, 260, 1.2);
    // motes: ballistic arcs that land exactly on the altar when they expire
    const s = ps.begin(SHAPE.GLOW, true); ps.ramp(SUNHOT, 3.4, c, 2.0); s.grav = 260; s.drag = 0; s.fadeIn = 0.1; s.s1 = 1.4;
    for (let i = ps.n(Math.round(36 + 26 * v)); i > 0; i--) {
      const T = rr(0.9, 1.5), sx = x + rnds(12), sz = y + rnds(12), sy = rr(6, 60), ex = tx + rnds(4), ez = ty + ALTAR_DZ + rnds(3), ey = ALTAR_H;
      s.x = sx; s.y = sy; s.z = sz; s.vx = (ex - sx) / T; s.vz = (ez - sz) / T; s.vy = (ey - sy + 0.5 * s.grav * T * T) / T; s.life = T; s.delay = rnd() * 0.45; s.s0 = rr(7, 12); ps.put();
    }
    s.delay = 0;
    F.later(1.35, { type: '_templeFlare', x: tx, y: ty, v });
  },
  _templeFlare(F, e) {
    const x = e.x, y = e.y + ALTAR_DZ, v = e.v || 1, D = F.decals;
    flash(F, x, ALTAR_H + 8, y, 70 * v, SUN, 0.5, 3.4);
    D.shot(DECAL.SHOCK, x, e.y, 14, 110 * v, SUN, 1.7, 1, 0.6);
    D.shot(DECAL.RING, x, e.y, 10, 80 * v, SUNHOT, 1.8, 1, 0.7, 1, 0, 0.1, 0.07);
    F.arc(x, ALTAR_H, y, x, ALTAR_H + 140, y, 26 * v, SUN, 1.6, 0.6);
    sparks(F, 26, x, ALTAR_H + 6, y, SUNHOT, SUN, 220, 3.2, 0.8);
    F.lights.flash(x, ALTAR_H + 30, y, SUN, 6000, 360, 0.6);
  },

  /**
   * The Watcher Spire opens a rift where the Watcher appears (x, y on the ground; it rises to its hover height):
   * a vertical slit of gaze-light tears open, light spirals into it, a ring runs out over the ground.
   */
  summon(F, e) {
    const x = e.x, y = e.y, r = clamp(num(e.r, 70) * 0.4, 12, 34), h = num(e.alt, 70), ps = F.ps, D = F.decals;     // (e.r is the rift's reach, ~3× the body)
    D.shot(DECAL.RUNE, x, y, r * 0.6, r * 2.2, GAZE, 1.5, 0.9, 1.1, 1, 0.3);
    D.shot(DECAL.RING, x, y, r * 0.3, r * 3.2, GAZEHOT, 1.8, 1, 0.55, 1, 0, 0.1, 0.08);
    D.shot(DECAL.GLOW, x, y, r, r * 2.6, GAZE, 1.4, 0.8, 0.9);
    F.arc(x, h - r * 2.2, y, x, h + r * 2.2, y, r * 1.1, GAZEV, 1.4, 0.7);            // the tear in the air: violet sheath …
    F.arc(x, h - r * 1.8, y, x, h + r * 1.8, y, r * 0.35, GAZEHOT, 2.6, 0.55);        // … white-hot slit
    flash(F, x, h, y, r * 4, GAZE, 0.35, 3);
    let s = ps.begin(SHAPE.GLOW, true); ps.ramp(GAZEHOT, 2.6, GAZE, 1.6); s.orbit = true; s.x = x; s.z = y; s.drag = 0.2; s.fadeIn = 0.1; s.s1 = 1.2;
    for (let i = ps.n(26); i > 0; i--) { s.y = h + rnds(r); s.vx = r * rr(1.6, 2.6); s.vy = rnd() * TAU; s.vz = rr(3, 6); s.grav = 0; s.life = rr(0.5, 0.8); s.s0 = rr(4, 8); s.delay = rnd() * 0.2; ps.put(); }
    s.delay = 0; s.orbit = false;
    s = ps.begin(SHAPE.SHARD, true); ps.ramp(GAZEV, 1.6, col('#2a2440'), 1); s.grav = 120; s.spin = 8; s.life = 0.7; s.s0 = 5; s.s1 = 2; spray(ps, ps.n(10), x, h, y, r * 2, r * 5, -40, 80, r * 0.3);
    F.lights.flash(x, h, y, GAZE, 4500, 320, 0.6);
  },
  /** The Watcher closes its eye and folds back into the rift: light rushes in, a last flash, a ring collapses. */
  unsummon(F, e) {
    const x = e.x, y = e.y, r = clamp(num(e.r, 70) * 0.4, 12, 34), h = num(e.alt, 70) - 14, ps = F.ps;
    let s = ps.begin(SHAPE.SPARK, true); ps.ramp(GAZE, 2.2, GAZEHOT, 2.6); s.orbit = true; s.x = x; s.y = h; s.z = y; s.grav = 0; s.stretch = 0.03; s.life = 0.3; s.s0 = 4; s.s1 = 1;
    for (let i = ps.n(18); i > 0; i--) { s.vx = r * rr(1.5, 2.4); s.vy = rnd() * TAU; s.vz = rr(5, 9); ps.put(); }
    s = ps.begin(SHAPE.FLARE, true); ps.ramp(GAZEHOT, 3.2, GAZE, 1.2); s.x = x; s.y = h; s.z = y; s.delay = 0.25; s.life = 0.22; s.s0 = r * 3; s.s1 = r * 0.3; ps.put(); s.delay = 0;
    F.decals.shot(DECAL.RING, x, y, r * 2.6, r * 0.2, GAZE, 1.8, 0.9, 0.35, 1, 0, 0, 0.1);
    F.arc(x, h - r * 1.4, y, x, h + r * 1.4, y, r * 0.5, GAZEV, 1.6, 0.3, LINE.ENERGY, 0, 0.18);
    F.lights.flash(x, h, y, GAZE, 2500, 240, 0.35);
  },

  /**
   * A tower ascends to its Paragon form (x, y = the tower). The offered towers' gold already streams in (`sacrifice`);
   * here the light gathers round it, then (1.3 s later, when the streams have arrived) a column of light, a crown of
   * rings climbing the model and a shockwave across the field. Empowering an existing Paragon gets a smaller echo.
   */
  paragon(F, e) {
    const x = e.x, y = e.y, d = clamp(num(e.degree, 30) / 100, 0, 1), c = col(e.color, '#ffd35a'), ps = F.ps, D = F.decals, emp = !!e.empower;
    D.shot(DECAL.RUNE, x, y, 70, 30 + 14 * d, PGOLD, 1.6, 1, 1.4, 1, 0.2);                      // the rune circle draws in to the tower
    D.shot(DECAL.GLOW, x, y, 20, 70, c, 1.4, 0.8, 1.3);
    const s = ps.begin(SHAPE.GLOW, true); ps.ramp(PWHITE, 2.6, PGOLD, 1.6); s.orbit = true; s.x = x; s.z = y; s.drag = 0.1; s.fadeIn = 0.15; s.s1 = 1.5;
    for (let i = ps.n(emp ? 14 : 30); i > 0; i--) { s.y = rr(4, 40); s.vx = rr(60, 90); s.vy = rnd() * TAU; s.vz = rr(2, 4); s.grav = 0; s.life = rr(0.9, 1.3); s.s0 = rr(5, 9); s.delay = rnd() * 0.3; ps.put(); }
    s.delay = 0; s.orbit = false;
    F.later(1.3, { type: '_paragonBurst', x, y, d, color: e.color, emp });
  },
  _paragonBurst(F, e) {
    const x = e.x, y = e.y, d = e.d || 0.3, c = col(e.color, '#ffd35a'), ps = F.ps, D = F.decals, k = e.emp ? 0.6 : 1;
    F.arc(x, 0, y, x, 420, y, (50 + 24 * d) * k, PGOLD, 1.15, 1.1);                             // the column of light
    F.arc(x, 0, y, x, 400, y, (16 + 8 * d) * k, PWHITE, 1.6, 0.9);
    for (let i = 0; i < 4; i++) D.shot(DECAL.RING, x, y, 34 - i * 4, 26 - i * 4, i % 2 ? c : PGOLD, 1.9, 1, 0.7, 1, 0.2, i * 0.1, 0.1, 110 * (1 - i * 0.16));   // crown of rings climbing the tower
    D.shot(DECAL.SHOCK, x, y, 20, 260 * k, PGOLD, 1.3, 1, 0.7);                               // shockwave across the field
    D.shot(DECAL.RING, x, y, 16, 220 * k, PWHITE, 1.8, 0.9, 0.6, 1, 0, 0.08, 0.05);
    D.shot(DECAL.RUNE, x, y, 40, 60, PGOLD, 1.6, 1, 1.6, 1, 0.5);
    flash(F, x, 50, y, 130 * k, PGOLD, 0.45, 2.2);
    let s = ps.begin(SHAPE.STAR, true); ps.ramp(PWHITE, 3, PGOLD, 1.4); s.drag = 1.2; s.life = 1; s.s0 = rr(10, 16); s.s1 = 2;
    spray(ps, ps.n(Math.round(30 * k)), x, 40, y, 60, 220, 40, 260, 10);
    s = ps.begin(SHAPE.SPARK, true); ps.ramp(PWHITE, 2.8, c, 1.2); s.grav = 200; s.stretch = 0.03; s.life = 0.7; s.s0 = 3.5; s.s1 = 0.6;
    spray(ps, ps.n(Math.round(24 * k)), x, 20, y, 150, 360, 80, 300);
    F.lights.flash(x, 80, y, PGOLD, 5000 * k, 480, 0.9);
  },
  /** A Paragon's signature fires: a gold glyph flares under it and a lash of light runs to the target point. */
  paragonsig(F, e) {
    const x = e.x, y = e.y, c = col(e.color, '#ffd35a'), D = F.decals;
    D.shot(DECAL.RUNE, x, y, 26, 46, PGOLD, 1.7, 1, 0.6, 1, 0.1);
    D.shot(DECAL.RING, x, y, 14, 64, c, 1.8, 0.9, 0.4, 1, 0, 0, 0.08);
    flash(F, x, 46, y, 60, PGOLD, 0.25, 3);
    if (typeof e.tx === 'number' && typeof e.ty === 'number') { F.arc(x, 60, y, e.tx, 14, e.ty, 10, PGOLD, 2, 0.3, LINE.ENERGY); D.shot(DECAL.RUNE, e.tx, e.ty, 20, Math.max(30, num(e.r, 60)), PGOLD, 1.5, 0.8, 0.5, 1, 0.1); }
  },

  // ── internal: effects derived from carriers ──
  /** Dragon-breath style cone (`aoe` + `cone`): a tongue of flame from the muzzle out to the tower's range. */
  _breath(F, t) {
    const m = F.muzzle(t), ps = F.ps, range = t.eff.range || 110, fire = (t.eff.dtype || 'fire') === 'fire', c = fire ? FIRE : elem(t.eff.dtype);
    const s = ps.begin(SHAPE.PUFF, true); ps.ramp(HOT, 2.4, c, 0.35); s.drag = 2.6; s.alpha = 0.9; s.spin = 2;
    for (let i = ps.n(7); i > 0; i--) { const a = t.angle + rnds(0.5), v = range * rr(2.4, 3.4); s.x = m.x; s.y = m.y; s.z = m.z; s.vx = Math.cos(a) * v; s.vz = Math.sin(a) * v; s.vy = (H - m.y) * 2.6 + rnds(20); s.life = rr(0.3, 0.42); s.s0 = 5; s.s1 = rr(18, 28); ps.put(); }
  },
  /** First frame of an instant beam: effects that should happen once, not every frame it is visible. */
  _beamStart(F, b, st) {
    const p = b.pts, ps = F.ps, n = p.length;
    if (st.kind === 1) {            // rail: rings of displaced air strung along the shot, opening one after another
      const ax = st.ax, ay = st.ay, az = st.az, bx = p[n - 2], bz = p[n - 1], len = Math.hypot(bx - ax, bz - az), k = Math.min(14, Math.max(2, Math.round(len / 46)));
      const s = ps.begin(SHAPE.RING, true); ps.ramp(col('#c9f3ff'), 1.5, col('#5fd7ff'), 0.9); s.vx = s.vy = s.vz = 0;
      for (let i = 1; i <= k; i++) { const q = i / (k + 1); s.x = ax + (bx - ax) * q; s.y = ay + (H - ay) * q; s.z = az + (bz - az) * q; s.delay = q * 0.07; s.life = 0.26; s.s0 = 4; s.s1 = 13 + 4 * rnd(); ps.put(); }
      s.delay = 0;
    } else if (st.kind === 5) {     // strike from the sky
      const x = p[n - 2], y = p[n - 1], c = col(b.color, '#ffffff');
      F.decals.shot(DECAL.SHOCK, x, y, 10, 90, c, 1.6, 1, 0.3); sparks(F, 16, x, 6, y, WHITE, c, 320, 3.2, 0.4); F.lights.flash(x, 40, y, c, 4500, 360, 0.25);
    } else if (st.kind === 4) sparks(F, 5, p[n - 2], H, p[n - 1], WHITE, WHITE, 190, 2.6, 0.22);
    else if (st.kind === 8) {       // the gaze lands: a seared line on the ground, sparks of gaze-light
      const x = p[n - 2], y = p[n - 1], w = num(b.w, 8);
      F.decals.shot(DECAL.SCORCH, x, y, w * 2, w * 3, SCORCH, 1, 0.55, 1.6, 0, 0.6);
      F.decals.shot(DECAL.RING, x, y, w, w * 6, GAZE, 1.8, 0.9, 0.3, 1, 0, 0, 0.1);
      sparks(F, 10, x, H, y, GAZEHOT, GAZE, 240, 3, 0.35);
      F.lights.flash(x, 30, y, GAZE, 2600, 220, 0.2);
    }
  },
};
// aliases some emitters may use
EVENTS.crit = EVENTS.hit; EVENTS.blast = EVENTS.explosion;

function bossFinisher(F, e, r, c) {
  const x = e.x, y = e.y, h = r * 0.8;
  // 1) the body convulses: a hard white flash and a first shockwave
  flash(F, x, h, y, r * 4.5, WHITE, 0.16, 3.6);
  F.decals.shot(DECAL.SHOCK, x, y, r * 0.4, r * 3.2, c, 1.2, 0.9, 0.34);
  F.lights.flash(x, 50, y, c, 4500, 500, 0.3);
  // 2) it ruptures in six places
  for (let i = 0; i < 6; i++) { const a = rnd() * TAU, d = r * rr(0.3, 0.9); F.later(0.08 + i * 0.09, { type: '_goo', x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, h: h * rr(0.6, 1.3), r: r * 0.45, c, n: 9, v0: 60, v1: 200, u0: 90, u1: 260 }); }
  // 3) and bursts
  F.later(0.68, { type: '_bossEnd', x, y, r, c });
}

/** A zone disappeared from game.zones. */
export function zoneEnd(F, st) {
  const { x, y, r } = st, ps = F.ps, D = F.decals;
  if (st.type === 'blackhole') {
    // collapse: everything snaps inward, then the stored light gets out at once
    const core = st.core || clamp(r * 0.2, 7, 40), h = 10 + core;
    D.shot(DECAL.RING, x, y, r * 1.1, r * 0.05, VOIDC, 2, 1, 0.16, 1, 0, 0, 0.1);
    let s = ps.begin(SHAPE.SPARK, true); ps.ramp(VOIDC, 2.4, WHITE, 3); s.orbit = true; s.x = x; s.y = h; s.z = y; s.grav = 0; s.drag = 0; s.stretch = 0.03; s.life = 0.16; s.s0 = 4; s.s1 = 1.5;
    for (let i = ps.n(14); i > 0; i--) { s.vx = r * rr(0.6, 1); s.vy = rnd() * TAU; s.vz = rr(4, 8); ps.put(); }
    s = ps.begin(SHAPE.FLARE, true); ps.ramp(WHITE, 3.6, VOIDC, 1.2); s.x = x; s.y = h; s.z = y; s.delay = 0.13; s.life = 0.2; s.s0 = core * 2; s.s1 = r * 2.4; ps.put();
    s = ps.begin(SHAPE.STAR, true); ps.ramp(WHITE, 3, VOIDC, 1.4); s.x = x; s.y = h; s.z = y; s.delay = 0.13; s.life = 0.26; s.s0 = r * 3.4; s.s1 = r * 0.8; ps.put();
    s = ps.begin(SHAPE.SPARK, true); ps.ramp(WHITE, 2.8, VOIDC, 1); s.delay = 0.14; s.grav = 240; s.stretch = 0.035; s.s0 = 3; s.s1 = 0.5; s.life = 0.4;
    for (let i = ps.n(16); i > 0; i--) { const a = rnd() * TAU, v = r * rr(2.5, 5.5); s.x = x; s.y = h; s.z = y; s.vx = Math.cos(a) * v; s.vz = Math.sin(a) * v; s.vy = rr(20, 160); ps.put(); }
    D.shot(DECAL.SHOCK, x, y, r * 0.1, r * 1.5, VOIDC, 1.7, 1, 0.34, 1, 0, 0.13);
    D.shot(DECAL.GLOW, x, y, r, r * 1.8, VOIDC, 1.6, 0.9, 0.3, 1, 0, 0.13);
    F.lights.flash(x, h + 10, y, VOIDC, 4000, Math.max(220, r * 4), 0.3);
  } else if (st.type === 'firepool') {
    smoke(F, 3, x, 4, y, r * 0.6, SMOKE0, SMOKE1, 0.3, 0.9); D.shot(DECAL.SCORCH, x, y, r * 0.8, r * 0.8, SCORCH, 1, 0.5, 2.5, 0, 0.4);
  } else if (st.type === 'staticfield') sparks(F, 8, x, 4, y, WHITE, STATICC, 160, 2.4, 0.25);
}
