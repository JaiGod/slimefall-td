/**
 * render3d/fx.js — everything that makes combat readable and feel powerful.
 *
 * FxLayer draws, from Game state only (docs/OVERHAUL_CONTRACT.md §4.4–4.5):
 *   carriers   game.projectiles / shells / beams / rings / traps, orbit blades, sustained beams (t.beamTo), zones
 *   events     game.fx one-shots: hit (+ damage numbers), explosion, shockwave, death, muzzle, meteor, levelup,
 *              spawn, teleport, shieldhit, shieldbreak, reward, leak   → recipes in fx/effects.js
 *   overlays   game.flash, leak pulse
 *
 * Building blocks (fx/*.js), ~15 draw calls in total however much is going on:
 *   Particles   stateless GPU particles, alpha + additive batch        fx/particles.js
 *   SpriteBatch per-frame billboards (halos, cores)                    fx/particles.js
 *   LineBatch   beams, lightning, trails                               fx/batches.js
 *   DecalBatch  ground patterns + timed "shots"                        fx/batches.js
 *   MeshBatch   solid projectile bodies and traps (instanced)          fx/meshes.js
 *   FloatingText damage numbers and reward text                        fx/text.js
 *   Lights      four pooled point lights for blast flashes
 *
 * Rules kept throughout: all motion is driven by the sim-scaled `dt` / ctx.time (paused = frozen), no
 * allocations in per-frame loops (render state for sim objects lives in WeakMaps, created once per object),
 * unknown event/zone/shape names fall back to something neutral, missing fields get defaults.
 */
import * as THREE from 'three';
import { TAU, col, elem, rnd, rnds, rr, seed, srnd, srnds, clamp, smooth, FX_GRADE } from './fx/core.js';
import { Particles, SpriteBatch, SHAPE } from './fx/particles.js';
import { LineBatch, DecalBatch, LINE, DECAL } from './fx/batches.js';
import { createMeshes, MESH_KEYS } from './fx/meshes.js';
import { FloatingText } from './fx/text.js';
import { EVENTS, zoneEnd } from './fx/effects.js';

const V = new THREE.Vector3();
const WHITE = col('#ffffff'), STEEL = col('#cfd8dc'), IRON = col('#3a3d44'), AMBER = col('#ffb300'), BUBBLE = col('#bfe9ff'), RAILC = col('#8fe6ff'),
  FIRE = col('#ff6a1f'), FIREHOT = col('#ffbe5c'), ARCANE = col('#b388ff'), VOIDC = col('#b14dff'), EMBER = col('#ff8a3d'), WARN = col('#ff7a2a'),
  WATER = col('#dff4ff'), GOLD = col('#ffe066'), PINK = col('#ff6fb5'), STATICC = col('#7fd4ff'), DARK = col('#000000'), SILK = col('#ffffff'),
  SUN = col('#ffc94a'), SUNFIRE = col('#ff8a1f'), SUNHOT = col('#fff1c2'),
  GAZE = col('#3dffd2'), GAZEHOT = col('#e6fff8'), GAZEV = col('#1fb89a'), CRIMSON = col('#ff2a3d'), BLOOD = col('#c8102e'), PGOLD = col('#ffd35a'), PWHITE = col('#fff6dc');
const V2 = new THREE.Vector3();
const GROUND_H = 13;            // height at which attacks meet ground slimes (their centres sit at about their radius)

/** Up to `n` pooled point lights. They stay in the scene at intensity 0 so the light count (and every lit shader) never changes. */
class Lights {
  constructor(ctx, n) {
    this.l = []; this.life = new Float32Array(n); this.dur = new Float32Array(n); this.peak = new Float32Array(n); this.tag = new Int32Array(n);
    for (let i = 0; i < n; i++) { const p = new THREE.PointLight(0xffffff, 0, 300, 2); p.position.set(0, -500, 0); ctx.scene.add(p); this.l.push(p); }
  }
  /** Flash at world (x, y, z). `tag` ≠ 0 re-uses the light that carries the same tag (sustained beams). */
  flash(x, y, z, c, intensity, dist, dur = 0.2, tag = 0) {
    intensity *= 0.5;                                                   // a flash tints the ground and the slimes around it; it must not bleach them
    const n = this.l.length; if (!n) return; let best = -1, bv = Infinity;
    for (let i = 0; i < n; i++) { if (tag && this.tag[i] === tag && this.life[i] > 0) { best = i; break; } const v = this.life[i] > 0 ? this.peak[i] * (this.life[i] / this.dur[i]) : -1; if (v < bv) { bv = v; best = i; } }
    if (bv > intensity && !(tag && this.tag[best] === tag)) return;     // every light is busy with something brighter
    const p = this.l[best]; p.position.set(x, y, z); p.color.copy(c); p.distance = dist; this.life[best] = this.dur[best] = dur; this.peak[best] = intensity; this.tag[best] = tag;
  }
  update(dt) {
    for (let i = 0; i < this.l.length; i++) {
      if (this.life[i] <= 0) continue; this.life[i] -= dt; const k = Math.max(0, this.life[i] / this.dur[i]);
      this.l[i].intensity = this.peak[i] * k * k; if (k <= 0) { this.l[i].intensity = 0; this.tag[i] = 0; }
    }
  }
  dispose() { for (const p of this.l) p.removeFromParent(); }
}

const O_VERT = 'varying vec2 vUv; void main(){ vUv = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const O_FRAG = /* glsl */`
uniform float uFlash, uLeak; varying vec2 vUv;
void main(){
  float v = smoothstep(0.55, 1.25, length(vUv * vec2(1.0, 0.85))) * uLeak;      // leak: red pressure from the screen edges, centre stays clear
  gl_FragColor = vec4(vec3(1.0) * uFlash + vec3(0.9, 0.05, 0.03) * v, min(1.0, uFlash + v * 0.8));
  #include <colorspace_fragment>
}`;

const ARC = 16, MAX_ARCS = 96;   // transient lines owned by the layer (teleport streaks, energy crackle, boss rays)
const COSMETIC = { sparkle: 1, hearts: 2, fire: 3 };

export class FxLayer {
  constructor(ctx) {
    this.ctx = ctx; this.game = ctx.game; this.frame = 0;
    FX_GRADE.value.set(ctx.low ? 0.9 : 0.85, ctx.low ? 1.3 : 2.0, ctx.low ? 1 : 0);     // post chain on → bloom + ACES follow, so less light goes in (fx/core.js)
    this.decals = new DecalBatch(ctx);
    this.meshes = createMeshes(ctx);
    this.ps = new Particles(ctx, ctx.low ? 2000 : 4000);
    this.lines = new LineBatch(ctx);
    this.sprites = new SpriteBatch(ctx);
    this.text = new FloatingText(ctx);
    this.lights = new Lights(ctx, ctx.low ? 0 : 4);
    this.overlay = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: O_VERT, fragmentShader: O_FRAG, uniforms: { uFlash: { value: 0 }, uLeak: { value: 0 } },
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
    this.overlay.frustumCulled = false; this.overlay.renderOrder = 30; this.overlay.visible = false; ctx.scene.add(this.overlay);
    this.leak = 0;
    // render-side state for simulation objects (never written onto the objects themselves)
    this.pstate = new WeakMap(); this.sstate = new WeakMap(); this.bstate = new WeakMap(); this.tstate = new WeakMap(); this.zstate = new WeakMap();
    this.zlist = [];                                   // zone states seen last frame (to notice a zone ending)
    this.arcs = new Float32Array(MAX_ARCS * ARC); this.arcN = 0;
    this.meteors = []; this.timers = [];               // small, rare: plain arrays
    this.budget = { hit: 0, death: 0, muzzle: 0 };
    this.trail = COSMETIC[ctx.profile?.trail] || 0;
  }

  // ───────────────────────── helpers used by the recipes ─────────────────────────
  /** Where the current shot of tower `t` leaves from. One position per tower per frame, so a muzzle flash and its projectile agree. */
  muzzle(t, out = V) {
    let s = this.tstate.get(t); if (!s) { s = { rec: 0, stamp: -1, x: 0, y: 0, z: 0, mr: 0, mh: 34, mT: -1, vis: 0, sparkT: 0 }; this.tstate.set(t, s); }
    if (s.stamp !== this.frame) {
      if (this.ctx.muzzleOf) this.ctx.muzzleOf(t, out); else out.set(t.x, 34, t.y);
      s.stamp = this.frame; s.x = out.x; s.y = out.y; s.z = out.z; s.mr = Math.hypot(out.x - t.x, out.z - t.y); s.mh = out.y; s.mT = this.ctx.time; s.vis = t.vis;
    }
    out.set(s.x, s.y, s.z); return s;
  }
  /** Muzzle of a tower aiming at logical (tx, ty): stable from frame to frame (used by beams, which must not hop between barrels). */
  muzzleToward(t, tx, ty, out = V) {
    let s = this.tstate.get(t);
    if (!s || s.vis !== t.vis || this.ctx.time - s.mT > 0.75) s = this.muzzle(t, out);
    const dx = tx - t.x, dy = ty - t.y, d = Math.hypot(dx, dy) || 1;
    return out.set(t.x + (dx / d) * s.mr, s.mh, t.y + (dy / d) * s.mr);
  }
  towerById(id) { const ts = this.game.towers; for (let i = 0; i < ts.length; i++) if (ts[i].id === id) return ts[i]; return null; }

  /** A line that lives `life` seconds. zig > 0 → lightning with that amplitude. */
  arc(ax, ay, az, bx, by, bz, w, c, k, life, mode = LINE.ENERGY, zig = 0, delay = 0) {
    let i = this.arcN; if (i >= MAX_ARCS) i = Math.floor(rnd() * MAX_ARCS); else this.arcN++;
    const a = this.arcs, o = i * ARC;
    a[o] = ax; a[o + 1] = ay; a[o + 2] = az; a[o + 3] = bx; a[o + 4] = by; a[o + 5] = bz; a[o + 6] = w; a[o + 7] = life; a[o + 8] = -delay;
    a[o + 9] = c.r * k; a[o + 10] = c.g * k; a[o + 11] = c.b * k; a[o + 12] = mode; a[o + 13] = zig; a[o + 14] = rnd() * 1000; a[o + 15] = 0;
  }
  /** Re-dispatch an event object after `t` sim seconds (multi-stage effects). */
  later(t, ev) { this.timers.push({ t, ev }); }
  dispatch(ev) { const fn = EVENTS[ev?.type]; if (fn) fn(this, ev); }

  /** Jagged bolt a→b, re-rolled ~30×/s from `sd` (so it freezes when the game is paused). */
  bolt(ax, ay, az, bx, by, bz, w, c, k, alpha, sd, amp = -1, fork = 0.4) {
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz); if (len < 1) return;
    const L = this.lines, n = clamp(Math.round(len / 15), 2, 11), hl = Math.hypot(dx, dz) || 1, px = -dz / hl, pz = dx / hl;
    if (amp < 0) amp = Math.min(11, len * 0.13);
    seed(sd + Math.floor(this.ctx.time * 30) * 7919);
    let lx = ax, ly = ay, lz = az;
    for (let i = 1; i <= n; i++) {
      const t = i / n, env = i < n ? Math.sqrt(Math.sin(t * Math.PI)) : 0, o = srnds(amp) * env;
      const x = ax + dx * t + px * o, y = Math.max(2, ay + dy * t + srnds(amp * 0.7) * env), z = az + dz * t + pz * o;
      L.seg(lx, ly, lz, x, y, z, w, c, k, alpha, 1, 1, 0.26);
      if (i < n && srnd() < fork) {                       // a short dying fork off this vertex
        const fl = len * (0.1 + srnd() * 0.14), s1 = srnds(1), fx = x + (dx / len) * fl * 0.6 + px * fl * s1, fz = z + (dz / len) * fl * 0.6 + pz * fl * s1, fy = Math.max(2, y + srnds(fl * 0.5));
        L.seg(x, y, z, fx, fy, fz, w * 0.6, c, k * 0.8, alpha, 0.8, 0.05, 0.2);
      }
      lx = x; ly = y; lz = z;
    }
  }

  // ───────────────────────── frame ─────────────────────────
  update(dt, ui) {
    const ctx = this.ctx, g = this.game = ctx.game, time = ctx.time; this.frame++;
    this.ps.time = time;
    this.decals.begin(dt, time); this.lines.begin(time); this.sprites.begin();
    for (let i = 0; i < MESH_KEYS.length; i++) this.meshes[MESH_KEYS[i]].begin();
    this.budget.hit = 26; this.budget.death = 18; this.budget.muzzle = 28;
    this.numbers = ctx.profile?.settings?.dmgNumbers !== false;

    // one-shot events (drained here; the sim only ever appends)
    const q = g.fx;
    if (q) { for (let i = 0; i < q.length; i++) this.dispatch(q[i]); q.length = 0; }
    for (let i = this.timers.length - 1; i >= 0; i--) { const tm = this.timers[i]; if ((tm.t -= dt) <= 0) { this.timers.splice(i, 1); this.dispatch(tm.ev); } }

    this.drawZones(g, dt, time);
    this.drawRings(g);
    this.drawTraps(g, time);
    this.drawTowers(g, dt, time);
    this.drawProjectiles(g, dt, time);
    this.drawShells(g, dt, time);
    this.drawSummons(g, dt, time);
    this.drawBeams(g, time);
    this.drawMeteors(dt, time);
    this.drawArcs(dt);

    this.decals.end(); this.lines.end(); this.sprites.end();
    for (let i = 0; i < MESH_KEYS.length; i++) this.meshes[MESH_KEYS[i]].end();
    this.ps.update(dt, time); this.text.update(dt); this.lights.update(dt);

    // full-screen: white flash (kept gentle — it tints, it never whites out) and the red leak pulse
    this.leak = Math.max(0, this.leak - dt * 2.2);
    const u = this.overlay.material.uniforms; u.uFlash.value = Math.min(1, g.flash || 0) * 0.3; u.uLeak.value = this.leak;
    this.overlay.visible = u.uFlash.value > 0.004 || this.leak > 0.004;
  }

  // ───────────────────────── carriers ─────────────────────────
  drawRings(g) {
    const R = g.rings, D = this.decals;
    for (let i = 0; i < R.length; i++) { const r = R[i]; if (!(r.r > 0)) continue; D.push(DECAL.RING, r.x, r.y, r.r, col(r.color), 1.4, Math.min(1, r.life * 2.5) * 0.85, 0, 1, 0, clamp(3.2 / r.r, 0.03, 0.4)); }
  }

  drawTraps(g, time) {
    const T = g.traps, M = this.meshes;
    for (let i = 0; i < T.length; i++) {
      const tr = T[i], age = g.time - (tr.born ?? -9), grow = age < 0.25 ? 1 + 0.35 * Math.sin((age / 0.25) * Math.PI) - (1 - age / 0.25) * 0.9 : 1;   // pops out of the ground with a little overshoot
      const worn = 0.62 + 0.38 * Math.min(1, (tr.uses ?? 4) / 4), fade = tr.life < 1.5 ? Math.max(0.05, tr.life / 1.5) : 1, s = Math.max(0.05, grow) * worn * fade;
      const h = (tr.x * 12.9898 + tr.y * 78.233) % TAU;
      if (tr.t?.def?.id === 'mushroom') {
        const bob = 1 + Math.sin(time * 4.2 + h) * 0.06;
        M.mushroom.push(tr.x, 0, tr.y, 8.5 * s / Math.sqrt(bob), 8.5 * s * bob, 8.5 * s / Math.sqrt(bob), h, 0, 0, WHITE, 1, 0);
      } else {
        const mine = tr.s?.splash > 0, poison = tr.s?.dtype === 'poison';
        M.web.push(tr.x, 0.3, tr.y, 11.5 * s, 11.5 * s, 11.5 * s, h, 0, 0, poison ? col('#d6ffb0') : mine ? col('#ffd9b8') : SILK, 1, 0);
        if (mine) this.sprites.push(tr.x, 9 * s, tr.y, 7 + 3 * Math.sin(time * 7 + h), EMBER, 2.2, 0.55 + 0.45 * Math.sin(time * 7 + h), SHAPE.GLOW);   // armed: the centre spike glows and pulses
      }
    }
  }

  /** Things that hang off towers: orbit blades, aura pulses, sustained beams, breath cones. */
  drawTowers(g, dt, time) {
    const T = g.towers, D = this.decals, L = this.lines, S = this.sprites, M = this.meshes, ps = this.ps;
    for (let i = 0; i < T.length; i++) {
      const t = T[i], e = t.eff; if (!e) continue;
      // orbiting blades / arcane orbs (same positions as the simulation: angle t.orbA + i/n·2π, radius eff.orbitR)
      if (e.kind === 'orbit' || (e.orbit && e.blades)) {
        const n = e.blades || 1, R = e.orbitR || 50, moving = !(t.stun > 0), hot = e.dtype === 'fire';
        for (let b = 0; b < n; b++) {
          const a = (t.orbA || 0) + (b / n) * TAU, x = t.x + Math.cos(a) * R, z = t.y + Math.sin(a) * R, c = e.orbit ? ARCANE : hot ? EMBER : STEEL;
          if (e.orbit) { S.push(x, 16, z, 26, ARCANE, 2.2, 0.9, SHAPE.FLARE); M.sphere.push(x, 16, z, 4.5, 4.5, 4.5, 0, 0, 0, col('#e9dcff'), 1, 1); }
          else M.glaive.push(x, 14, z, 11, 11, 11, a * 3, 0.12, 0.2, hot ? col('#ffb38a') : STEEL, 1, hot ? 0.35 : 0);
          if (moving) for (let j = 0; j < 4; j++) {     // motion-blur arc behind the blade
            const a0 = a - j * 0.13, a1 = a - (j + 1) * 0.13, f0 = 1 - j / 4, f1 = 1 - (j + 1) / 4;
            L.seg(t.x + Math.cos(a0) * R, 14, t.y + Math.sin(a0) * R, t.x + Math.cos(a1) * R, 14, t.y + Math.sin(a1) * R, e.orbit ? 9 : 12, c, e.orbit ? 1.6 : 0.9, e.orbit ? 0.7 : 0.4, f0, f1, 0.2, LINE.TRAIL);
          }
        }
      }
      // auras breathe: a slow ring rolls out to the edge of the field
      if (e.kind === 'aura' && e.range < 2000) {
        const ph = (time * 0.7 + t.id * 0.37) % 1;
        D.push(DECAL.DISC, t.x, t.y, e.range, col(t.def.color), 1, 0.15, 0, 1);                       // the field itself: barely-there fill, soft rim
        D.push(DECAL.RING, t.x, t.y, e.range * (0.2 + 0.8 * ph), col(t.def.color), 1.2, (1 - ph) * 0.34, 0, 1, 0, 0.05);
      }
      // Sun God Temple's Radiance (offerings absorbed, 0..1): a standing corona round the disc, a gold halo on the ground, motes rising off the altar
      if (t.radiance > 0) this.radiance(t, dt, time);
      if (t.crimson > 0 || t.bloodT > 0) this.crimson(t, time);
      if (t.links && t.links.length) this.leyLines(t, time);
      if (t.paragon > 0) this.paragonAura(t, dt, time);
      if (e.kind === 'watcher' && t.summon) this.tether(t, t.summon, time);
      // sustained beams (Inferno Forge): t.beamTo = [{ x, y }, …] while firing
      const bt = t.beamTo;
      if (bt && bt.length) for (let b = 0; b < bt.length; b++) { const p = bt[b]; if (p && p.x === p.x) this.sustained(t, p, b, dt, time); }
      // breath cones (Dragon Breath) have no carrier: watch the recoil kick
      if (e.kind === 'aoe' && e.cone) {
        let s = this.tstate.get(t); if (!s) s = this.muzzle(t);
        if ((t.recoil || 0) > s.rec + 0.01) EVENTS._breath(this, t);
        s.rec = t.recoil || 0;
      }
    }
  }

  radiance(t, dt, time) {
    const r = clamp(t.radiance, 0, 1), m = this.muzzle(t, V), S = this.sprites, breathe = 0.85 + 0.15 * Math.sin(time * 2.2 + t.id);
    S.push(m.x, m.y, m.z, (34 + 46 * r) * breathe, SUN, 1.4 + r, 0.35 + 0.4 * r, SHAPE.GLOW);
    S.push(m.x, m.y, m.z, (26 + 30 * r) * breathe, SUNHOT, 1.6, 0.25 + 0.35 * r, SHAPE.RING, time * 0.4, 1);
    this.decals.push(DECAL.GLOW, t.x, t.y, 40 + 34 * r, SUN, 1.1, 0.18 + 0.3 * r);
    this.decals.push(DECAL.RUNE, t.x, t.y, 34 + 14 * r, SUN, 1.3, 0.2 + 0.45 * r, time * 0.15, 1, t.id);
    const s = this.tstate.get(t); s.sparkT = (s.sparkT || 0) + dt * (2 + 10 * r);
    while (s.sparkT >= 1) {
      s.sparkT -= 1; const f = this.ps.begin(SHAPE.GLOW, true); this.ps.ramp(SUNHOT, 2.2, SUN, 1);
      f.x = t.x + rnds(10); f.y = 24; f.z = t.y + 6 + rnds(4); f.vx = rnds(6); f.vz = rnds(6); f.vy = rr(30, 60); f.drag = 0.4; f.life = rr(0.8, 1.4); f.s0 = rr(2, 3.5); f.s1 = 0.6; f.fadeIn = 0.2; this.ps.put();
    }
  }

  /** Crimson Sanctum's bond on a Sun God Temple: a red corona round the disc (blood-red and larger during Blood Moon). */
  crimson(t, time) {
    const m = this.muzzle(t, V), k = clamp(t.crimson || 0, 0, 1), blood = t.bloodT > 0 ? 1 : 0, br = 0.85 + 0.15 * Math.sin(time * 3.1 + t.id);
    this.sprites.push(m.x, m.y, m.z, (30 + 22 * k + 30 * blood) * br, blood ? BLOOD : CRIMSON, 1.5 + blood, 0.25 + 0.3 * k + 0.35 * blood, SHAPE.GLOW);
    if (blood) this.sprites.push(m.x, m.y, m.z, 48 * br, CRIMSON, 2, 0.6, SHAPE.RING, -time * 0.6, 1);
  }

  /** Crimson Sanctum → each empowered temple (t.links): a red-gold ley line arching between their crowns, pulses running along it. */
  leyLines(t, time) {
    const L = this.lines, S = this.sprites, h0 = Math.min(90, (this.ctx.towerTop?.(t) ?? 60) * 0.8);
    for (let i = 0; i < t.links.length; i++) {
      const tp = this.towerById(t.links[i]); if (!tp) continue;
      const h1 = Math.min(90, (this.ctx.towerTop?.(tp) ?? 60) * 0.6), dx = tp.x - t.x, dz = tp.y - t.y, len = Math.hypot(dx, dz); if (len < 4) continue;
      const lift = Math.min(70, 18 + len * 0.15), n = 8, ph = t.id * 0.7 + i;
      let lx = t.x, ly = h0, lz = t.y;
      for (let k = 1; k <= n; k++) {
        const u = k / n, x = t.x + dx * u, z = t.y + dz * u, y = h0 + (h1 - h0) * u + 4 * lift * u * (1 - u) + Math.sin(time * 2.2 + u * 9 + ph) * 1.2;
        L.seg(lx, ly, lz, x, y, z, 15, BLOOD, 1.0, 0.8, 1, 1, 0.0, LINE.ENERGY);
        L.seg(lx, ly, lz, x, y, z, 4, PGOLD, 1.3, 0.9, 1, 1, 0.5, LINE.ENERGY);
        lx = x; ly = y; lz = z;
      }
      for (let p = 0; p < 2; p++) {                    // two pulses of power travelling sanctum → temple
        const u = (time * 0.45 + p * 0.5 + ph * 0.13) % 1, x = t.x + dx * u, z = t.y + dz * u, y = h0 + (h1 - h0) * u + 4 * lift * u * (1 - u);
        S.push(x, y, z, 14, PGOLD, 2.2, Math.sin(u * Math.PI), SHAPE.FLARE);
      }
      this.decals.push(DECAL.RUNE, tp.x, tp.y, 30, CRIMSON, 1.2, 0.35, -time * 0.2, 1, tp.id);
    }
  }

  /** Every Paragon: a gold rune circle turning under it (wider with the degree), a halo over its crown, motes of light rising. */
  paragonAura(t, dt, time) {
    const d = clamp(t.paragon / 100, 0, 1), top = (this.ctx.towerTop?.(t) ?? 60), S = this.sprites, D = this.decals, br = 0.85 + 0.15 * Math.sin(time * 2 + t.id);
    D.push(DECAL.RUNE, t.x, t.y, 28 + 16 * d, PGOLD, 0.9, (0.3 + 0.3 * d) * br, time * 0.25, 1, t.id);
    D.push(DECAL.GLOW, t.x, t.y, 30 + 16 * d, PGOLD, 0.7, 0.15 + 0.12 * d);
    S.push(t.x, top + 3, t.y, 24 + 8 * d, PGOLD, 1.0 + 0.4 * d, 0.55, SHAPE.RING, time * 0.5, 0.34);
    const s = this.tstate.get(t) || this.muzzle(t); s.pmT = (s.pmT || 0) + dt * (2.5 + 6 * d) * (this.ctx.low ? 0.5 : 1);
    while (s.pmT >= 1) {
      s.pmT -= 1; const f = this.ps.begin(SHAPE.STAR, true); this.ps.ramp(PWHITE, 2.4, PGOLD, 1.2);
      const a = rnd() * TAU, r = rr(8, 20); f.x = t.x + Math.cos(a) * r; f.y = rr(4, top * 0.7); f.z = t.y + Math.sin(a) * r; f.vy = rr(18, 40); f.vx = rnds(4); f.vz = rnds(4);
      f.life = rr(0.8, 1.3); f.s0 = rr(4, 7); f.s1 = 1; f.fadeIn = 0.2; this.ps.put();
    }
  }

  /** The Watcher's aura: a cold corona behind the eye that swells with the charge; at the top of the charge light is drawn into the pupil. */
  drawSummons(g, dt, time) {
    const SM = g.summons; if (!SM || !SM.length) return;
    for (let i = 0; i < SM.length; i++) {
      const sm = SM[i]; if (!sm || sm.kind !== 'watcher') continue;
      const e = this.ctx.gazeFrom?.(sm.x, sm.y, V); if (!e) continue;
      const ch = clamp(sm.charge || 0, 0, 1), k = clamp(Math.min((sm.max || 8) - (sm.life ?? 8), sm.life ?? 8) / 0.6, 0, 1), r = sm.r || 28;
      this.sprites.push(e.x, e.y - r * 0.3, e.z - r * 0.6, r * (2.8 + 0.8 * ch), GAZE, 0.6 + 0.6 * ch, (0.14 + 0.26 * ch) * k, SHAPE.GLOW);     // corona, set behind the eye
      if (ch > 0.55) this.sprites.push(e.x, e.y, e.z, r * (0.3 + 0.5 * ch), GAZEHOT, 1.2 + ch, (ch - 0.55) * 2 * k, SHAPE.FLARE);   // the pupil kindles just before it fires
      this.decals.push(DECAL.GLOW, sm.x, sm.y, r * 2.2, GAZE, 0.8, 0.25 * k);                 // its light on the road below
      if (ch > 0.6 && dt > 0) {
        let st = this.tstate.get(sm); if (!st) { st = { pt: 0 }; this.tstate.set(sm, st); }
        st.pt += dt * 40 * (ch - 0.6) * (this.ctx.low ? 0.5 : 1);
        while (st.pt >= 1) {
          st.pt -= 1; const f = this.ps.begin(SHAPE.SPARK, true); this.ps.ramp(GAZE, 1.8, GAZEHOT, 2.4);
          const a = rnd() * TAU, b = rnds(1.2), d = r * rr(1.4, 2.2), T = 0.28;
          f.x = e.x + Math.cos(a) * Math.cos(b) * d; f.y = e.y + Math.sin(b) * d; f.z = e.z + Math.sin(a) * Math.cos(b) * d;
          f.vx = (e.x - f.x) / T; f.vy = (e.y - f.y) / T; f.vz = (e.z - f.z) / T; f.life = T; f.s0 = 3; f.s1 = 1; f.stretch = 0.02; this.ps.put();
        }
      }
    }
  }

  /** Watcher Spire → its Watcher: a thin thread of gaze-light from the lens to the eye while it is out. */
  tether(t, sm, time) {
    const m = this.muzzle(t, V), e = this.ctx.gazeFrom?.(sm.x, sm.y, V2); if (!e) return;
    const a = 0.25 + 0.15 * Math.sin(time * 5 + t.id);
    this.lines.seg(m.x, m.y, m.z, e.x, e.y - 10, e.z, 5, GAZE, 1.4, a, 1, 0.3, 0.3, LINE.ENERGY);
    this.sprites.push(m.x, m.y, m.z, 18, GAZE, 2, 0.7, SHAPE.FLARE);
  }

  /** Continuous flame lance from a tower to (p.x, p.y); grows with t.heat. */
  sustained(t, p, idx, dt, time) {
    const L = this.lines, S = this.sprites, ps = this.ps, heat = clamp(t.heat ?? 0.5, 0, 1), c = t.def?.id === 'inferno' || !t.def?.color ? FIRE : col(t.def.color);
    const m = this.muzzleToward(t, p.x, p.y, V), ax = m.x, ay = m.y, az = m.z, bx = p.x, by = GROUND_H, bz = p.y;
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz); if (len < 2) return;
    const n = clamp(Math.round(len / 24), 2, 12), hl = Math.hypot(dx, dz) || 1, px = -dz / hl, pz = dx / hl, amp = 0.5 + heat * 2.4, w = 7 + heat * 11, ph = t.id * 1.7 + idx * 2.3;
    let lx = ax, ly = ay, lz = az;
    for (let i = 1; i <= n; i++) {                      // outer flame: turbulent, thicker with heat
      const k = i / n, env = i < n ? Math.sin(k * Math.PI) : 0, o = (Math.sin(time * 37 + i * 2.1 + ph) + 0.6 * Math.sin(time * 23 - i * 1.3 + ph)) * amp * env;
      const x = ax + dx * k + px * o, y = ay + dy * k + Math.sin(time * 29 + i * 1.7 + ph) * amp * 0.6 * env, z = az + dz * k + pz * o;
      L.seg(lx, ly, lz, x, y, z, w, c, 1.1 + heat * 0.7, 0.95, 1, 1, 0.3, LINE.FLAME, ph + i);
      lx = x; ly = y; lz = z;
    }
    L.seg(ax, ay, az, bx, by, bz, 2.4 + heat * 3.6, FIREHOT, 1.2 + heat * 0.5, 1, 1, 1, 0.5);   // inner lance: straight and white-hot
    const fl = 0.8 + 0.2 * Math.sin(time * 61 + ph);
    S.push(ax, ay, az, (11 + heat * 12) * fl, c, 2.2, 0.9, SHAPE.FLARE);
    S.push(bx, by, bz, (18 + heat * 24) * fl, c, 1.8, 1, SHAPE.FLARE);
    S.push(bx, by, bz, (22 + heat * 26) * fl, FIRE, 1.4, 0.8, SHAPE.FLASH, time * 9 + ph, 1, true, Math.floor(time * 24));
    this.decals.push(DECAL.GLOW, bx, bz, 26 + heat * 30, c, 1.4, 0.5 + heat * 0.4);
    this.lights.flash(bx, 22, bz, c, 700 + heat * 2000, 190, 0.12, 1000 + (t.id | 0) * 4 + idx);
    // impact spray + flecks tearing off the beam (time-based, so the amount is the same at any frame rate)
    const s = this.tstate.get(t); s.sparkT += dt * (22 + heat * 70);
    while (s.sparkT >= 1) {
      s.sparkT -= 1;
      const sp = ps.begin(SHAPE.SPARK, true); ps.ramp(FIREHOT, 2.6, FIRE, 0.8);
      const a = rnd() * TAU, v = rr(60, 190); sp.x = bx; sp.y = by; sp.z = bz; sp.vx = Math.cos(a) * v - (dx / len) * 60; sp.vz = Math.sin(a) * v - (dz / len) * 60; sp.vy = rr(40, 190);
      sp.grav = 420; sp.life = rr(0.2, 0.42); sp.s0 = 2.6 + heat * 1.6; sp.s1 = 0.5; sp.stretch = 0.035; ps.put();
      if (rnd() < 0.45) {
        const k = rnd(), f = ps.begin(SHAPE.PUFF, true); ps.ramp(FIREHOT, 1.6, FIRE, 0.3);
        f.x = ax + dx * k; f.y = ay + dy * k; f.z = az + dz * k; f.vx = rnds(14); f.vz = rnds(14); f.vy = rr(18, 50); f.life = rr(0.22, 0.4); f.s0 = 4 + heat * 5; f.s1 = 1.5; f.alpha = 0.8; ps.put();
      }
    }
  }

  drawProjectiles(g, dt, time) {
    const P = g.projectiles, M = this.meshes, L = this.lines, S = this.sprites, ps = this.ps, n = Math.min(P.length, 1500);
    for (let i = 0; i < n; i++) {
      const p = P[i]; let st = this.pstate.get(p);
      if (!st) {
        // first sight: start at the muzzle of the tower that fired it (fragments and flung blades start where they are)
        st = { ox: 0, oz: 0, h0: GROUND_H, x0: p.x, y0: p.y, k: 0, ease: clamp((p.s?.range || 130) * 0.5, 45, 140), sd: rnd() * 100, pt: 0 };
        const t = p.t;
        if (t && p.shape !== 'shard' && (p.x - t.x) ** 2 + (p.y - t.y) ** 2 < 34 * 34) { this.muzzle(t, V); st.ox = V.x - p.x; st.oz = V.z - p.y; st.h0 = V.y; }
        this.pstate.set(p, st);
      }
      const k = st.k = Math.max(st.k, Math.min(1, Math.hypot(p.x - st.x0, p.y - st.y0) / st.ease)), e = smooth(k), tgt = p.target, h1 = tgt && tgt.fly ? (tgt.alt || 40) : GROUND_H;
      const x = p.x + st.ox * (1 - e), z = p.y + st.oz * (1 - e), y = st.h0 + (h1 - st.h0) * e;
      const sp = Math.hypot(p.vx, p.vy) || 1, ux = p.vx / sp, uz = p.vy / sp, yaw = Math.atan2(p.vy, p.vx), slope = ((h1 - st.h0) / st.ease) * 6 * k * (1 - k), pitch = Math.atan(slope);
      const r = p.r || 5, c = col(p.color);
      // tail point `len` behind the head, following the descent
      const tail = (len, w, cc, kk, a, mode = LINE.TRAIL, core = 0.2) => L.seg(x, y, z, x - ux * len, y - slope * len, z - uz * len, w, cc, kk, a, 1, 0, core, mode, st.sd);
      switch (p.shape) {
        case 'disc':       // glaive: banked, spinning plate with a blur ring
          M.glaive.push(x, y, z, r * 1.55, r * 1.55, r * 1.55, p.a, 0.2, 0.3, c, 1.25, 0);
          S.push(x, y, z, r * 3.6, WHITE, 1, 0.22, SHAPE.RING);
          tail(Math.min(30, sp * 0.06), r * 1.7, WHITE, 0.9, 0.35); break;
        case 'bomb': {     // Cannon Crab's bubble: wobbling film, sheen, a few stray bubbles
          const wob = 1 + Math.sin(time * 16 + st.sd) * 0.07;
          S.push(x, y + Math.sin(k * Math.PI) * 5, z, r * 2.9 * wob, BUBBLE, 1.5, 0.95, SHAPE.BUBBLE, 0, 1 / (wob * wob));
          if ((st.pt += dt * 14) >= 1) { st.pt -= 1; const b = ps.begin(SHAPE.BUBBLE, true); ps.ramp(BUBBLE, 1.3); b.x = x + rnds(3); b.y = y + rnds(3); b.z = z + rnds(3); b.vy = rr(8, 26); b.life = 0.35; b.s0 = rr(2.5, 4.5); b.s1 = b.s0 * 1.3; b.alpha = 0.8; ps.put(); }
          break;
        }
        case 'fireball': { // white-hot core, flame tail, embers
          M.sphere.push(x, y, z, r * 0.8, r * 0.8, r * 0.8, 0, 0, 0, FIREHOT, 1.2, 1);
          S.push(x, y, z, r * 4.4, FIRE, 2.4, 0.95, SHAPE.FLARE);
          tail(Math.min(48, sp * 0.11), r * 2.7, FIRE, 1.9, 0.95, LINE.FLAME, 0.25);
          if ((st.pt += dt * 26) >= 1) { st.pt -= 1; const f = ps.begin(SHAPE.PUFF, true); ps.ramp(FIREHOT, 1.8, FIRE, 0.25); f.x = x + rnds(2); f.y = y + rnds(2); f.z = z + rnds(2); f.vx = -ux * 30 + rnds(12); f.vz = -uz * 30 + rnds(12); f.vy = rr(10, 36); f.life = rr(0.2, 0.36); f.s0 = r * 1.3; f.s1 = r * 0.4; f.alpha = 0.85; ps.put(); }
          break;
        }
        case 'orb': {      // arcane orb: lit bead in a halo with an orbiting spark ring
          M.sphere.push(x, y, z, r * 0.62, r * 0.62, r * 0.62, 0, 0, 0, col('#f0e6ff'), 1, 1);
          S.push(x, y, z, r * 3.8, c, 2.3, 0.9, SHAPE.FLARE);
          S.push(x, y, z, r * 2.7, c, 1.8, 0.7, SHAPE.RING, 0, 0.55 + 0.4 * Math.sin(time * 9 + st.sd));
          tail(Math.min(34, sp * 0.1), r * 1.9, c, 1.5, 0.7);
          if ((st.pt += dt * 12) >= 1) { st.pt -= 1; const f = ps.begin(SHAPE.STAR, true); ps.ramp(c, 2.4, c, 1); f.x = x + rnds(3); f.y = y + rnds(3); f.z = z + rnds(3); f.vy = rr(-8, 14); f.life = 0.32; f.s0 = rr(5, 8); f.s1 = 1; ps.put(); }
          break;
        }
        case 'goo':        // sap glob: stretched along its flight, wobbling
          M.sphere.push(x, y + Math.sin(k * Math.PI) * 4, z, r * 1.5 * (1 + Math.sin(time * 22 + st.sd) * 0.12), r * 0.95, r * 0.95, yaw, pitch, 0, AMBER, 1.1, 0.12);
          tail(Math.min(20, sp * 0.04), r * 1.3, AMBER, 1, 0.45);
          if ((st.pt += dt * 9) >= 1) { st.pt -= 1; const f = ps.begin(SHAPE.DROP, false); ps.ramp(AMBER, 1); f.x = x; f.y = y; f.z = z; f.vx = rnds(18); f.vz = rnds(18); f.vy = rr(0, 30); f.grav = 380; f.land = true; f.life = 0.55; f.s0 = r * 0.6; f.s1 = r * 0.35; ps.put(); }
          break;
        case 'wave': {     // rolling crest hugging the road, throwing spray off the lip
          const grow = Math.min(1, 0.35 + k * 2.2), fadeOut = Math.min(1, (p.life ?? 1) * 5), s = r * 1.15 * grow * fadeOut;
          M.wave.push(p.x, 0.4, p.y, s, s * 0.95, s, yaw, 0, 0, WHITE, 1, 0.1);
          if ((st.pt += dt * 34) >= 1) {
            st.pt -= 1; const side = rnds(0.85), f = ps.begin(rnd() < 0.3 ? SHAPE.BUBBLE : SHAPE.DOT, false); ps.ramp(WATER, 1.05);
            f.x = p.x - uz * side * r; f.z = p.y + ux * side * r; f.y = s * 0.8; f.vx = ux * sp * 0.35 + rnds(26); f.vz = uz * sp * 0.35 + rnds(26); f.vy = rr(34, 96); f.grav = 420; f.land = true;
            f.life = rr(0.3, 0.5); f.s0 = rr(2.2, 4.2); f.s1 = 1.2; f.alpha = 0.9; ps.put();
          }
          break;
        }
        case 'slug':       // rail slug: a needle of light dragging a long streak
          M.shard.push(x, y, z, 5.2, 2.6, 2.6, yaw, pitch, 0, col('#e9fbff'), 1, 1);
          tail(Math.min(96, sp * 0.055), 6.5, RAILC, 2.3, 0.95, LINE.ENERGY, 0.34);
          S.push(x, y, z, 17, RAILC, 2.4, 0.9, SHAPE.FLARE); break;
        case 'shard':      // splinters and flung blades: small, fast, tumbling
          M.shard.push(x, y, z, r * 1.25, r * 1.25, r * 1.25, yaw, 0, time * 22 + st.sd, c, 1.25, 0.25);
          tail(Math.min(18, sp * 0.035), r * 1.5, c, 1.1, 0.45); break;
        default:           // pebbles, thorns, stingers: a tumbling stone in the tower's colour
          M.rock.push(x, y, z, r * 1.2, r * 1.2, r * 1.2, yaw, time * 13 + st.sd, time * 9, c, 1.2, 0.1);
          tail(Math.min(26, sp * 0.045), r * 1.7, c, 1.5, 0.42);
      }
      // cosmetic trails bought in the shop
      if (this.trail && dt > 0 && rnd() < dt * 15) {
        const tr = this.trail, f = ps.begin(tr === 2 ? SHAPE.HEART : tr === 3 ? SHAPE.PUFF : SHAPE.STAR, true);
        if (tr === 1) ps.ramp(GOLD, 2.2, GOLD, 1); else if (tr === 2) ps.ramp(PINK, 1.8, PINK, 1); else ps.ramp(FIREHOT, 1.8, FIRE, 0.4);
        f.x = x + rnds(3); f.y = y + rnds(3); f.z = z + rnds(3); f.vx = rnds(8); f.vz = rnds(8); f.vy = rr(4, 16); f.life = 0.36; f.s0 = tr === 2 ? 8 : 6; f.s1 = tr === 2 ? 5 : 1.5; ps.put();
      }
    }
  }

  drawShells(g, dt, time) {
    const SH = g.shells, M = this.meshes, L = this.lines, S = this.sprites, D = this.decals, ps = this.ps;
    for (let i = 0; i < SH.length; i++) {
      const sh = SH[i]; if (sh.meteor) continue;      // already drawn by its `meteor` event
      const dtype = sh.s?.dtype || 'blast', splash = sh.s?.splash || 40, k = clamp(sh.time / (sh.delay || 0.5), 0, 1), c = elem(dtype), magic = dtype !== 'blast' && dtype !== 'sharp';
      let st = this.sstate.get(sh);
      if (!st) {
        st = { x: sh.sx, y: 34, z: sh.sy, pt: 0, sd: rnd() * 100 };
        if (sh.star) { st.x = sh.x + 130 + rnds(40); st.y = 430; st.z = sh.y - 190 + rnds(40); }             // out of the sky, from behind the field so it streaks down the screen
        else if (sh.t && (sh.sx - sh.t.x) ** 2 + (sh.sy - sh.t.y) ** 2 < 4) { this.muzzle(sh.t, V); st.x = V.x; st.y = V.y; st.z = V.z; }
        this.sstate.set(sh, st);
      }
      if (sh.star) {
        const big = clamp(splash / 40, 0.8, 3.2), q = k * k * (0.4 + 0.6 * k), x = st.x + (sh.x - st.x) * q, y = st.y * (1 - q) + 2, z = st.z + (sh.y - st.z) * q;       // accelerating fall
        const dx = st.x - sh.x, dy = st.y, dz = st.z - sh.y, dl = Math.hypot(dx, dy, dz) || 1, tl = 60 + 40 * big, fire = dtype === 'fire' || dtype === 'blast';
        D.push(DECAL.RETICLE, sh.x, sh.y, splash * 0.8, fire ? WARN : c, 1.1, 0.85, k, 1, st.sd);
        L.seg(x, y, z, x + (dx / dl) * tl, y + (dy / dl) * tl, z + (dz / dl) * tl, 7 * big, fire ? FIRE : c, 2.2, 0.95, 1, 0, 0.3, fire ? LINE.FLAME : LINE.ENERGY, st.sd);
        if (fire) M.rock.push(x, y, z, 4.5 * big, 4.5 * big, 4.5 * big, 0, time * 7, time * 5, col('#ffb070'), 1, 0.75);
        S.push(x, y, z, 20 * big, fire ? FIRE : c, 2.6, 1, SHAPE.FLARE);
        if (!fire) S.push(x, y, z, 30 * big, WHITE, 2, 0.9, SHAPE.STAR, time * 6);
        if ((st.pt += dt * 46) >= 1) {
          st.pt -= 1; const f = ps.begin(fire ? SHAPE.PUFF : SHAPE.STAR, true); if (fire) ps.ramp(FIREHOT, 2, FIRE, 0.25); else ps.ramp(c, 2.4, c, 0.8);
          f.x = x + rnds(3 * big); f.y = y + rnds(3 * big); f.z = z + rnds(3 * big); f.vx = rnds(16); f.vz = rnds(16); f.vy = rr(0, 26); f.life = rr(0.25, 0.45); f.s0 = (fire ? 7 : 6) * big; f.s1 = 1.5; ps.put();
        }
      } else {
        // lobbed shell: true parabola from the muzzle to the landing point; apex height grows with the distance
        const dx = sh.x - st.x, dz = sh.y - st.z, dist = Math.hypot(dx, dz), apex = clamp(dist * 0.42, 34, 130);
        const at = (kk, out) => out.set(st.x + dx * kk, st.y + (4 - st.y) * kk + 4 * apex * kk * (1 - kk), st.z + dz * kk);
        at(k, V); const x = V.x, y = V.y, z = V.z; at(Math.max(0, k - 0.07), V);
        D.push(DECAL.TARGET, sh.x, sh.y, clamp(splash * 0.55, 12, 44), c, 1.5, 0.9, k, 1, st.sd);
        if (magic) { M.sphere.push(x, y, z, 3.6, 3.6, 3.6, 0, 0, 0, col('#f0e6ff'), 1, 1); S.push(x, y, z, 22, c, 2.4, 0.95, SHAPE.FLARE); L.seg(x, y, z, V.x, V.y, V.z, 8, c, 1.7, 0.8, 1, 0, 0.25, LINE.TRAIL); }
        else { M.sphere.push(x, y, z, 5, 5, 5, 0, 0, 0, IRON, 1, 0); S.push(x, y + 3, z, 7, EMBER, 2.2, 0.9, SHAPE.GLOW); L.seg(x, y, z, V.x, V.y, V.z, 6, col('#d8d2c8'), 0.8, 0.4, 1, 0, 0.2, LINE.TRAIL); }
        if ((st.pt += dt * 30) >= 1) {
          st.pt -= 1; const f = ps.begin(magic ? SHAPE.STAR : SHAPE.PUFF, magic);
          if (magic) { ps.ramp(c, 2.4, c, 0.8); f.s0 = rr(4, 7); f.s1 = 1; f.alpha = 1; } else { ps.ramp(col('#6b6660'), 1, col('#a39d94'), 1); f.s0 = 3.5; f.s1 = 8; f.alpha = 0.32; f.fadeIn = 0.2; }
          f.x = x + rnds(1.5); f.y = y + rnds(1.5); f.z = z + rnds(1.5); f.vy = rr(4, 14); f.life = rr(0.3, 0.5); ps.put();
        }
      }
    }
  }

  drawBeams(g, time) {
    const B = g.beams, L = this.lines, S = this.sprites, T = g.towers;
    for (let i = 0; i < B.length; i++) {
      const b = B[i], pts = b.pts; if (!pts || pts.length < 4) continue;
      let st = this.bstate.get(b);
      if (!st) {
        // first sight: classify, and lift the start of the line to where the shot really leaves from
        st = { ax: pts[0], ay: GROUND_H, az: pts[1], kind: 0, sky: false, sd: Math.floor(rnd() * 9999), life0: Math.max(0.05, b.life || 0.1) };
        const drop = pts.length === 4 && pts[0] === pts[2] && pts[1] < pts[3] - 20;     // the 2D game draws "from above" as a vertical line
        let src = null;
        if (b.sky) { const hgt = Math.max(200, pts[3] - pts[1]); st.sky = true; st.ax = pts[0]; st.ay = hgt * 1.5; st.az = pts[3] - hgt * 0.45; }   // falls out of the sky onto the last point
        else if (drop) {
          if (pts[1] < 0 || (b.w || 0) >= 8) { st.kind = 5; st.ax = pts[2]; st.ay = 900; st.az = pts[3] - 60; }        // orbital / sky strike
          else {                                                                                                    // sniper: find the tower that just fired at this point
            st.kind = 4; st.ax = pts[2] + 60; st.ay = 330; st.az = pts[3] - 120;
            for (let j = 0; j < T.length; j++) { const t = T[j]; if (t.eff?.sniper && t.recoil > 0.6 && Math.abs(Math.atan2(pts[3] - t.y, pts[2] - t.x) - t.angle) < 1e-6) { src = t; break; } }
          }
        } else if (!st.sky) for (let j = 0; j < T.length; j++) if (T[j].x === pts[0] && T[j].y === pts[1]) { src = T[j]; break; }
        if (src) { this.muzzleToward(src, pts[2], pts[3], V); st.ax = V.x; st.ay = V.y; st.az = V.z; }
        if (b.kind === 'gaze') { st.kind = 8; const e = this.ctx.gazeFrom?.(pts[0], pts[1], V); if (e) { st.ax = e.x; st.ay = e.y; st.az = e.z; } else { st.ay = b.alt || 70; } st.sky = false; }
        else if (b.kind === 'paragon') st.kind = 9;
        else if (st.sky && b.kind === 'rail') st.kind = 5; else if (b.kind === 'solar') st.kind = 7;
        else if (!st.kind) st.kind = b.kind === 'rail' ? 1 : b.kind === 'flame' ? 2 : b.kind === 'void' ? 3 : b.zig || b.kind === 'arc' ? 6 : 0;
        this.bstate.set(b, st);
        EVENTS._beamStart(this, b, st);
      }
      const c = col(b.color), a = Math.min(1, (b.life || 0) * 10), w = b.w || 2.5, last = pts.length - 2;
      let ax = st.ax, ay = st.ay, az = st.az;
      for (let j = st.sky ? last : 2; j <= last; j += 2) {
        const bx = pts[j], by = st.sky ? 2 : GROUND_H, bz = pts[j + 1];
        switch (st.kind) {
          case 6: this.bolt(ax, ay, az, bx, by, bz, w * 3.6, c, 1.35, a, st.sd + j); break;                                    // lightning
          case 1: L.seg(ax, ay, az, bx, by, bz, w * 1.7, RAILC, 1.0, a * a * 0.3, 1, 1, 0.0); L.seg(ax, ay, az, bx, by, bz, Math.max(4.2, w * 0.8), RAILC, 2.0, a, 1, 1, 0.32); break;   // rail: hair-thin cyan core in a faint sheath that is gone first
          case 2: L.seg(ax, ay, az, bx, by, bz, w * 4, c, 2, a, 1, 1, 0.3, LINE.FLAME, st.sd); break;
          case 3: L.seg(ax, ay, az, bx, by, bz, w * 4, c.r + c.g + c.b > 0.3 ? c : VOIDC, 2, a, 1, 1, 0.42, LINE.VOID); break;
          case 4: L.seg(ax, ay, az, bx, by, bz, w * 2.2, WHITE, 1.6, a, 0.15, 1, 0.4); break;                                   // sniper tracer: brightest where it lands
          case 5: L.seg(ax, ay, az, bx, 0, bz, w * 3.2, c, 1.5, a, 0.3, 1, 0.45); S.push(bx, 6, bz, w * 7, c, 1.8, a, SHAPE.FLARE); this.decals.push(DECAL.GLOW, bx, bz, w * 8, c, 1.1, a * 0.8); break;
          case 7:                                                                                                               // Sun God Temple: a shaft of sunlight with a heat-shimmer sheath
            L.seg(ax, ay, az, bx, by, bz, w * 5.5, SUNFIRE, 1.4, a * 0.75, 1, 1, 0.22, LINE.FLAME, st.sd);
            L.seg(ax, ay, az, bx, by, bz, w * 2.2, SUN, 2.3, a, 1, 1, 0.5);
            this.decals.push(DECAL.GLOW, bx, bz, w * 9, SUN, 1.3, a * 0.7); break;
          case 8: {                                                                                                             // the Watcher's gaze: deep-teal sheath, aquamarine core, white-hot heart
            const fl = 0.85 + 0.15 * Math.sin(time * 47 + st.sd);
            L.seg(ax, ay, az, bx, by, bz, w * 3.2 * fl, GAZEV, 0.9, a * 0.55, 0.7, 1, 0.0, LINE.ENERGY);
            L.seg(ax, ay, az, bx, by, bz, w * 1.5, GAZE, 1.4, a, 1, 1, 0.35, LINE.ENERGY);
            L.seg(ax, ay, az, bx, by, bz, w * 0.45, GAZEHOT, 1.6, a, 1, 1, 0.6, LINE.ENERGY);
            S.push(bx, by, bz, w * 5 * fl, GAZE, 1.6, a, SHAPE.FLASH, time * 7, 1, true, Math.floor(time * 24));
            this.decals.push(DECAL.GLOW, bx, bz, w * 5, GAZE, 1.0, a * 0.7);
            this.decals.push(DECAL.RING, bx, bz, w * 4 * (1.2 - a * 0.4), GAZEHOT, 1.6, a * 0.7, 0, 1, 0, 0.08);
            break;
          }
          case 9:                                                                                                               // Paragon lance: white-gold
            L.seg(ax, ay, az, bx, by, bz, w * 4.5, PGOLD, 1.4, a * 0.7, 1, 1, 0.2);
            L.seg(ax, ay, az, bx, by, bz, w * 1.6, PWHITE, 2.4, a, 1, 1, 0.6);
            this.decals.push(DECAL.GLOW, bx, bz, w * 6, PGOLD, 1.3, a * 0.7); break;
          default: L.seg(ax, ay, az, bx, by, bz, w * 3.4, c, 1.4, a, 1, 1, 0.3);                                               // laser
        }
        if (st.kind !== 5 && st.kind !== 4 && st.kind !== 8) S.push(bx, by, bz, w * (st.kind === 6 ? 5 : st.kind === 7 ? 7 : 4.2), st.kind === 7 ? SUN : st.kind === 9 ? PGOLD : c, 2.2, a * 0.9, SHAPE.FLARE);    // hot spot where it lands
        ax = bx; ay = by; az = bz;
      }
      if (st.kind !== 5 && st.kind !== 4) S.push(st.ax, st.ay, st.az, w * (st.kind === 7 ? 6 : st.kind === 8 ? 5 : 4), st.kind === 7 ? SUN : st.kind === 8 ? GAZEHOT : st.kind === 9 ? PWHITE : c, 2, a * 0.8, SHAPE.FLARE);   // and where it leaves
    }
  }

  drawMeteors(dt, time) {
    const Ms = this.meteors, L = this.lines, S = this.sprites, D = this.decals, ps = this.ps;
    for (let i = Ms.length - 1; i >= 0; i--) {
      const m = Ms[i]; m.age += dt;
      if (m.age >= m.delay) { Ms.splice(i, 1); EVENTS._meteorLand(this, m); continue; }
      const k = m.age / m.delay, fall = Math.min(m.delay, 0.6), kf = (m.age - (m.delay - fall)) / fall;
      const C = m.c || FIRE, fire = m.fire !== false;
      D.push(DECAL.RETICLE, m.x, m.y, m.r * (0.55 + 0.45 * smooth(k * 3)), m.orbital || !fire ? C : WARN, 1.15, 0.95, k, 1, m.sd);   // grows in, then the inner ring closes on the impact point
      if (m.orbital) {     // a rod from orbit: only the targeting beam is visible until the strike itself (a sky `rail` beam) arrives
        L.seg(m.x, 900, m.y - 400, m.x, 0, m.y, 2 + 5 * k * k, C, 1.6, 0.25 + 0.6 * k * k, 0.2, 1, 0.4);
        S.push(m.x, 3, m.y, 14 + 26 * k, C, 2.2, 0.5 + 0.5 * k, SHAPE.FLARE);
        continue;
      }
      if (kf <= 0) continue;
      const q = kf * kf, x = m.sx + (m.x - m.sx) * q, y = m.sy * (1 - q) + 3, z = m.sz + (m.y - m.sz) * q, big = clamp(m.r / 60, 0.7, 2.4);
      const dx = m.sx - m.x, dy = m.sy, dz = m.sz - m.y, dl = Math.hypot(dx, dy, dz) || 1, tl = 120 * big;
      L.seg(x, y, z, x + (dx / dl) * tl, y + (dy / dl) * tl, z + (dz / dl) * tl, 15 * big, C, 2.2, 1, 1, 0, 0.3, fire ? LINE.FLAME : LINE.ENERGY, m.sd);
      this.meshes.rock.push(x, y, z, 8 * big, 8 * big, 8 * big, 0, time * 5, time * 4, fire ? col('#ffa060') : C, 1, 0.7);
      S.push(x, y, z, 44 * big, C, 2.6, 1, SHAPE.FLARE);
      m.pt += dt * 70;
      while (m.pt >= 1) {
        m.pt -= 1; const smoke = fire && rnd() < 0.35, f = ps.begin(fire ? SHAPE.PUFF : SHAPE.STAR, !smoke); if (smoke) { ps.ramp(col('#3a3230'), 1, col('#6c6460'), 1); f.alpha = 0.4; f.fadeIn = 0.2; } else if (fire) { ps.ramp(FIREHOT, 2.2, FIRE, 0.25); f.alpha = 0.9; } else ps.ramp(WHITE, 2.6, C, 1);
        f.x = x + rnds(5 * big); f.y = y + rnds(5 * big); f.z = z + rnds(5 * big); f.vx = rnds(20); f.vz = rnds(20); f.vy = rr(0, 30); f.life = smoke ? rr(0.5, 0.8) : rr(0.25, 0.45); f.s0 = 10 * big; f.s1 = smoke ? 22 * big : 3; ps.put();
      }
    }
  }

  drawArcs(dt) {
    const a = this.arcs, L = this.lines;
    for (let i = 0; i < this.arcN; i++) {
      const o = i * ARC; a[o + 8] += dt; const age = a[o + 8], life = a[o + 7];
      if (age >= life) { const l = --this.arcN * ARC; if (l !== o) a.copyWithin(o, l, l + ARC); i--; continue; }
      if (age < 0) continue;
      const k = age / life, al = 1 - k * k; V.set(a[o + 9], a[o + 10], a[o + 11]);
      if (a[o + 13] > 0) this.bolt(a[o], a[o + 1], a[o + 2], a[o + 3], a[o + 4], a[o + 5], a[o + 6], ARCCOL.setRGB(V.x, V.y, V.z), 1, al, a[o + 14] | 0, a[o + 13], 0.3);
      else L.seg(a[o], a[o + 1], a[o + 2], a[o + 3], a[o + 4], a[o + 5], a[o + 6] * (1 - k * 0.5), ARCCOL.setRGB(V.x, V.y, V.z), 1, al, 1, 1, 0.3, a[o + 12]);
    }
  }

  // ───────────────────────── zones ─────────────────────────
  drawZones(g, dt, time) {
    const Z = g.zones, D = this.decals, S = this.sprites, ps = this.ps, list = this.zlist;
    if (Z) for (let i = 0; i < Z.length; i++) {
      const z = Z[i]; if (!z || z.dead || !(z.r > 0)) continue;
      let st = this.zstate.get(z);
      if (!st) { st = { type: z.type, x: z.x, y: z.y, r: z.r, stamp: 0, pt: 0, sd: rnd() * 100, age: 0, tid: z.t?.id || 0 }; this.zstate.set(z, st); list.push(st); }
      st.stamp = this.frame; st.x = z.x; st.y = z.y; st.r = z.r; st.age += dt;
      const max = z.max || 4, life = z.life ?? max, inK = smooth(Math.min(1, st.age / 0.3)), outK = Math.min(1, Math.max(0, life) / 0.3);
      const vis = Math.min(inK, outK) * (z.on === false ? 0.3 : 1); let r = z.r;
      switch (z.type) {
        case 'blackhole': {
          // sim: z.r = crush core, z.pullR = reach of the pull. The horizon breathes slowly and swells as the hole nears collapse.
          const R = z.pullR || r * 2.2, pulse = 1 + 0.05 * Math.sin(time * 5 + st.sd) + 0.16 * (1 - Math.min(1, life / max)), core = clamp(r * 0.42, 7, 40) * vis * pulse, h = 26 + core, c = VOIDC;   // floats above the slimes it is crushing
          st.r = R; st.core = core;
          D.push(DECAL.DISC, z.x, z.y, R * vis, col('#12021f'), 1, 0.4, 0, 0);           // gravity well: the ground inside the pull radius darkens
          D.push(DECAL.ACCRETION, z.x, z.y, Math.max(r * 1.5, R * 0.62) * vis, c, 1.15, 0.8 * vis, 0, 1, st.sd);
          S.push(z.x, h, z.y, core * 4.2, c, 1.0, 0.3 * vis, SHAPE.GLOW);                 // lensed halo
          S.push(z.x, h, z.y, core * 3.4, col('#ff9a3d'), 1.5, 0.9 * vis, SHAPE.RING, 0, 0.36);   // accretion ring seen edge-on, tilted like the camera sees a flat disc
          S.push(z.x, h, z.y, core * 2.0, DARK, 1, 1, SHAPE.DOT, 0, 1, false);            // the hole itself: truly black
          S.push(z.x, h, z.y, core * 2.3, col('#c27dff'), 1.5, 0.9 * vis, SHAPE.RING);  // photon ring hugging the horizon
          r = R;
          st.pt += dt * (26 + r * 0.25);
          while (st.pt >= 1) {                                                            // matter spiralling in from the rim
            st.pt -= 1; const f = ps.begin(rnd() < 0.3 ? SHAPE.SPARK : SHAPE.GLOW, true); ps.ramp(c, 1.9, col('#ffa35c'), 1.8);
            f.orbit = true; f.x = z.x; f.y = rr(3, 9); f.z = z.y; f.vx = r * rr(0.75, 1.02); f.vy = rnd() * TAU; f.vz = rr(2.6, 4.2); f.grav = (h - 6) / 0.85; f.drag = 0.08;
            f.life = rr(0.7, 1.0); f.s0 = rr(3, 5.5); f.s1 = 1.2; f.stretch = 0.02; f.fadeIn = 0.15; ps.put();
          }
          break;
        }
        case 'firepool': {
          D.push(DECAL.LAVA, z.x, z.y, r * (0.55 + 0.45 * inK), FIRE, 1.25, vis, 0, 0, st.sd);
          D.push(DECAL.GLOW, z.x, z.y, r * 1.25, FIRE, 1.1, 0.3 * vis * (0.85 + 0.15 * Math.sin(time * 6 + st.sd)));
          st.pt += dt * (5 + r * 0.14) * vis;
          while (st.pt >= 1) {
            st.pt -= 1; const a = rnd() * TAU, d = Math.sqrt(rnd()) * r * 0.8, flame = rnd() < 0.4, f = ps.begin(flame ? SHAPE.PUFF : SHAPE.DOT, true); ps.ramp(FIREHOT, 2.2, FIRE, 0.4);
            f.x = z.x + Math.cos(a) * d; f.y = 2; f.z = z.y + Math.sin(a) * d; f.vx = rnds(8); f.vz = rnds(8); f.vy = flame ? rr(16, 34) : rr(26, 70); f.drag = 0.8;
            f.life = flame ? rr(0.3, 0.5) : rr(0.6, 1.1); f.s0 = flame ? rr(6, 10) : rr(1.6, 2.8); f.s1 = flame ? 2 : 0.6; f.alpha = flame ? 0.7 : 1; ps.put();
          }
          break;
        }
        case 'staticfield': {
          D.push(DECAL.STATIC, z.x, z.y, r * vis, STATICC, 1.15, 0.75 * vis, 0, 1, st.sd);
          // two or three arcs crawling over the ground between random points of the field
          seed((st.sd * 100 | 0) + Math.floor(time * 14) * 31);
          const n = r > 70 ? 3 : 2;
          for (let k = 0; k < n; k++) {
            const a0 = srnd() * TAU, a1 = a0 + 1.2 + srnd() * 2.6, d0 = (0.3 + srnd() * 0.65) * r, d1 = (0.3 + srnd() * 0.65) * r;
            this.bolt(z.x + Math.cos(a0) * d0, 3, z.y + Math.sin(a0) * d0, z.x + Math.cos(a1) * d1, 3, z.y + Math.sin(a1) * d1, 5, STATICC, 1.3, 0.8 * vis, (st.sd * 77 | 0) + k * 13, 7, 0.25);
          }
          if ((st.pt += dt * 9 * vis) >= 1) { st.pt -= 1; const a = rnd() * TAU, d = Math.sqrt(rnd()) * r, f = ps.begin(SHAPE.SPARK, true); ps.ramp(WHITE, 2.4, STATICC, 1); f.x = z.x + Math.cos(a) * d; f.y = 3; f.z = z.y + Math.sin(a) * d; f.vx = rnds(40); f.vz = rnds(40); f.vy = rr(50, 120); f.grav = 300; f.life = 0.25; f.s0 = 2.4; f.s1 = 0.5; f.stretch = 0.04; ps.put(); }
          break;
        }
        case 'sunfire': {     // Sun God Temple: ground set ablaze by sunlight — molten gold-white heart, a ring of flame, rising sun-motes
          D.push(DECAL.SCORCH, z.x, z.y, r * 0.95, col('#1a0c04'), 1, 0.5 * vis, 0, 0.6);
          D.push(DECAL.LAVA, z.x, z.y, r * (0.5 + 0.35 * inK), SUN, 1.4, 0.85 * vis, 0, 0, st.sd);
          D.push(DECAL.GLOW, z.x, z.y, r * 1.3, SUNFIRE, 1.2, 0.35 * vis * (0.85 + 0.15 * Math.sin(time * 5 + st.sd)));
          D.push(DECAL.RING, z.x, z.y, r, SUN, 1.5, 0.6 * vis, 0, 1, 0, 0.06);
          st.pt += dt * (8 + r * 0.18) * vis;
          while (st.pt >= 1) {
            st.pt -= 1; const a = rnd() * TAU, d = Math.sqrt(rnd()) * r * 0.9, flame = rnd() < 0.55, f = ps.begin(flame ? SHAPE.PUFF : SHAPE.GLOW, true); ps.ramp(SUNHOT, 2.4, SUNFIRE, 0.5);
            f.x = z.x + Math.cos(a) * d; f.y = 2; f.z = z.y + Math.sin(a) * d; f.vx = rnds(10); f.vz = rnds(10); f.vy = flame ? rr(24, 50) : rr(40, 90); f.drag = 0.6;
            f.life = flame ? rr(0.3, 0.55) : rr(0.7, 1.2); f.s0 = flame ? rr(7, 12) : rr(2, 3.4); f.s1 = flame ? 2 : 0.6; f.alpha = flame ? 0.75 : 1; ps.put();
          }
          break;
        }
        case 'paragonpool': {   // a Paragon's signature pool: molten light in the tower's colour, ringed in gold
          const c = z.color ? col(z.color) : PGOLD;
          D.push(DECAL.LAVA, z.x, z.y, r * (0.55 + 0.4 * inK), c, 1.35, 0.8 * vis, 0, 0, st.sd);
          D.push(DECAL.RUNE, z.x, z.y, r, PGOLD, 1.4, 0.6 * vis, time * 0.3, 1, st.sd);
          D.push(DECAL.GLOW, z.x, z.y, r * 1.25, c, 1.1, 0.3 * vis);
          st.pt += dt * (4 + r * 0.08) * vis * (this.ctx.low ? 0.5 : 1);
          while (st.pt >= 1) {
            st.pt -= 1; const a = rnd() * TAU, d = Math.sqrt(rnd()) * r * 0.85, f = ps.begin(SHAPE.GLOW, true); ps.ramp(PWHITE, 2.2, c, 0.8);
            f.x = z.x + Math.cos(a) * d; f.y = 2; f.z = z.y + Math.sin(a) * d; f.vy = rr(20, 50); f.life = rr(0.5, 0.9); f.s0 = rr(3, 5); f.s1 = 1; ps.put();
          }
          break;
        }
        default:
          D.push(DECAL.DISC, z.x, z.y, r * vis, z.color ? col(z.color) : WHITE, 1, 0.5 * vis, 0, 1);
      }
    }
    // zones that were here last frame and are gone now have ended → collapse / fizzle
    for (let i = list.length - 1; i >= 0; i--) if (list[i].stamp !== this.frame) { const st = list[i]; list[i] = list[list.length - 1]; list.pop(); if (dt > 0) zoneEnd(this, st); }
  }

  /** Draw calls / triangles this layer submits right now (every batch is exactly one call when visible). */
  stats() {
    let calls = 0, tris = 0; const add = (m, n) => { if (m.visible && n > 0) { calls++; tris += n; } };
    add(this.decals.mesh, this.decals.n * 2); add(this.lines.mesh, this.lines.n * 2); add(this.sprites.mesh, this.sprites.n * 2);
    add(this.ps.alpha.mesh, this.ps.alpha.cap * 2); add(this.ps.add.mesh, this.ps.add.cap * 2);
    add(this.text.num.mesh, this.text.num.geo.instanceCount * 2); add(this.text.rew.mesh, this.text.rew.geo.instanceCount * 2); add(this.overlay, 2);
    for (const k of MESH_KEYS) { const b = this.meshes[k], g = b.mesh.geometry; add(b.mesh, b.n * (g.index ? g.index.count : g.attributes.position.count) / 3); }
    return { calls, tris: Math.round(tris), numbers: this.text.alive, lights: this.lights.l.length };
  }

  dispose() {
    this.ps.dispose(); this.sprites.dispose(); this.lines.dispose(); this.decals.dispose(); this.text.dispose(); this.lights.dispose();
    for (const k of MESH_KEYS) { const m = this.meshes[k].mesh; m.removeFromParent(); m.geometry.dispose(); }
    this.meshes.mat.dispose(); this.overlay.removeFromParent(); this.overlay.geometry.dispose(); this.overlay.material.dispose();
  }
}
const ARCCOL = new THREE.Color();
