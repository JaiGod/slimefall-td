/**
 * render2d/fx.js — one-shot effects of the Classic 2D view (the game.fx event queue, contract §4.5).
 *
 * The same events the 3D FxLayer turns into fireballs and goo splashes become, here, pooled 2D particles:
 *   glow / spark / ember   additive light (cached radial sprites per colour), drawn in one 'lighter' pass
 *   smoke / drop / shard   painted matter with a little height (z) so it arcs and lands
 *   ring                   ground rings (shockwaves, spawn puffs, level-up)
 *   text                   damage numbers, cached as small canvases
 *   decals                 scorch marks, goo splats, frost and sun-scars that stay on the ground for a few seconds
 * Pools are fixed-size and recycled; nothing is allocated per frame once warm.
 */
import { TAU } from '../../util.js';

const ELEM = { sharp: '#e5e7eb', blast: '#ffb347', fire: '#ff6a1f', ice: '#8fe1ff', energy: '#fff27a', magic: '#c08bff', poison: '#9bff3d', nature: '#7ed957' };
export const elemColor = (d) => ELEM[d] || '#ffffff';
const K = { GLOW: 1, SPARK: 2, EMBER: 3, SMOKE: 4, DROP: 5, SHARD: 6, RING: 7, TEXT: 8, MOTE: 9, BEAM: 10 };
const ADDITIVE = new Set([K.GLOW, K.SPARK, K.EMBER, K.MOTE]);   // (light is added; on bright grass a gold light turns lime, so gold effects add in orange and paint their gold)
const rnd = Math.random, rr = (a, b) => a + (b - a) * rnd();

// ── cached images ──
const glowC = new Map(), smokeC = new Map(), textC = new Map(), decalC = new Map();
const cv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
function hexRgb(h) { if (h[0] !== '#') return [255, 255, 255]; const n = parseInt(h.length === 4 ? h.slice(1).split('').map((c) => c + c).join('') : h.slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
/** Light blob: hot (paler) core, full hue in the body, soft fall-off. */
export function glowSprite(col) {
  let c = glowC.get(col); if (c) return c;
  c = cv(64, 64); const g = c.getContext('2d'), [r, gg, b] = hexRgb(col), hot = `rgba(${Math.min(255, r + 90)},${Math.min(255, gg + 90)},${Math.min(255, b + 90)},`;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, hot + '1)'); gr.addColorStop(0.22, `rgba(${r},${gg},${b},.85)`); gr.addColorStop(0.55, `rgba(${r},${gg},${b},.28)`); gr.addColorStop(1, `rgba(${r},${gg},${b},0)`);
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); glowC.set(col, c); return c;
}
function smokeSprite(col) {
  let c = smokeC.get(col); if (c) return c;
  c = cv(64, 64); const g = c.getContext('2d'), [r, gg, b] = hexRgb(col);
  for (let i = 0; i < 5; i++) { const x = 32 + Math.cos(i * 1.3) * 9, y = 32 + Math.sin(i * 1.7) * 7, gr = g.createRadialGradient(x, y, 0, x, y, 20); gr.addColorStop(0, `rgba(${r},${gg},${b},.42)`); gr.addColorStop(1, `rgba(${r},${gg},${b},0)`); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }
  smokeC.set(col, c); return c;
}
/** Outlined number/word, rendered once (2× for crisp hi-dpi). */
function textSprite(s, col, size) {
  const key = s + '|' + col + '|' + size; let c = textC.get(key); if (c) return c;
  if (textC.size > 500) textC.clear();
  const font = `900 ${size * 2}px system-ui, "Segoe UI", Roboto, sans-serif`, m = cv(4, 4).getContext('2d'); m.font = font;
  const w = Math.ceil(m.measureText(s).width + size * 1.2), h = Math.ceil(size * 2.9);
  c = cv(w, h); const g = c.getContext('2d'); g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  g.lineWidth = size * 0.5; g.strokeStyle = 'rgba(12,10,20,.85)'; g.strokeText(s, w / 2, h / 2); g.fillStyle = col; g.fillText(s, w / 2, h / 2);
  textC.set(key, c); return c;
}
/** Ground marks. kind: scorch | splat | frost | sun */
function decalSprite(kind, col) {
  const key = kind + col; let c = decalC.get(key); if (c) return c;
  c = cv(96, 96); const g = c.getContext('2d'), [r, gg, b] = hexRgb(col);
  if (kind === 'scorch') {
    const gr = g.createRadialGradient(48, 48, 6, 48, 48, 46); gr.addColorStop(0, 'rgba(20,14,10,.75)'); gr.addColorStop(0.55, 'rgba(30,22,16,.45)'); gr.addColorStop(1, 'rgba(30,22,16,0)'); g.fillStyle = gr; g.fillRect(0, 0, 96, 96);
    g.strokeStyle = 'rgba(15,10,8,.5)'; g.lineWidth = 2; for (let i = 0; i < 9; i++) { const a = i * 0.7 + rnd() * 0.4, l = 26 + rnd() * 18; g.beginPath(); g.moveTo(48 + Math.cos(a) * 10, 48 + Math.sin(a) * 10); g.lineTo(48 + Math.cos(a) * l, 48 + Math.sin(a) * l); g.stroke(); }
  } else if (kind === 'splat') {
    g.fillStyle = `rgba(${r},${gg},${b},.8)`; g.beginPath(); g.arc(48, 48, 20, 0, TAU); g.fill();
    for (let i = 0; i < 10; i++) { const a = i * 0.63 + rnd() * 0.3, d = 18 + rnd() * 20, s = 4 + rnd() * 7; g.beginPath(); g.arc(48 + Math.cos(a) * d, 48 + Math.sin(a) * d, s, 0, TAU); g.fill(); g.beginPath(); g.moveTo(48 + Math.cos(a - 0.15) * 14, 48 + Math.sin(a - 0.15) * 14); g.lineTo(48 + Math.cos(a) * d, 48 + Math.sin(a) * d); g.lineTo(48 + Math.cos(a + 0.15) * 14, 48 + Math.sin(a + 0.15) * 14); g.fill(); }
    g.fillStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.ellipse(42, 42, 8, 4, -0.5, 0, TAU); g.fill();
  } else if (kind === 'frost') {
    const gr = g.createRadialGradient(48, 48, 4, 48, 48, 46); gr.addColorStop(0, 'rgba(235,250,255,.75)'); gr.addColorStop(0.6, 'rgba(160,225,255,.35)'); gr.addColorStop(1, 'rgba(160,225,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 96, 96);
    g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1.5; for (let i = 0; i < 6; i++) { const a = i * TAU / 6; g.beginPath(); g.moveTo(48, 48); g.lineTo(48 + Math.cos(a) * 36, 48 + Math.sin(a) * 36); for (const k of [14, 24]) { g.moveTo(48 + Math.cos(a) * k, 48 + Math.sin(a) * k); g.lineTo(48 + Math.cos(a + 0.35) * (k + 8), 48 + Math.sin(a + 0.35) * (k + 8)); } g.stroke(); }
  } else {                                   // sun-scar: glassy, gold-rimmed burn where solar fire landed
    const gr = g.createRadialGradient(48, 48, 2, 48, 48, 46); gr.addColorStop(0, 'rgba(255,240,180,.55)'); gr.addColorStop(0.3, 'rgba(255,150,40,.45)'); gr.addColorStop(0.65, 'rgba(60,30,10,.45)'); gr.addColorStop(1, 'rgba(40,20,8,0)'); g.fillStyle = gr; g.fillRect(0, 0, 96, 96);
  }
  decalC.set(key, c); return c;
}

export class Fx2D {
  constructor(renderer) {
    this.r = renderer; this.cap = 1400; this.n = 0;
    this.p = Array.from({ length: this.cap }, () => ({ k: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 1, grow: 0, col: '#fff', rot: 0, spin: 0, a: 1, img: null, sx: 0, sy: 0, tx: 0, ty: 0, cx: 0, cy: 0, w: 0, drag: 0, grav: 0 }));
    this.decals = Array.from({ length: 90 }, () => ({ on: false, x: 0, y: 0, s: 0, life: 0, max: 1, img: null, rot: 0, a: 1 })); this.di = 0;
    this.meteors = []; this.timers = [];
    this.budget = { num: 0 }; this.leak = 0;
  }

  // ── pool ──
  add(k, x, y, life, size, col) {
    let q; if (this.n < this.cap) q = this.p[this.n++]; else q = this.p[Math.floor(rnd() * this.cap)];
    q.k = k; q.x = x; q.y = y; q.z = 0; q.vx = q.vy = q.vz = 0; q.life = q.max = life; q.size = size; q.grow = 0; q.col = col; q.rot = 0; q.spin = 0; q.a = 1; q.img = null; q.drag = 0; q.grav = 0; q.w = 0;
    return q;
  }
  glow(x, y, size, col, life = 0.25, a = 1) { const q = this.add(K.GLOW, x, y, life, size, col); q.img = glowSprite(col); q.a = a; return q; }
  burst(k, x, y, n, speed, col, life, size, o = {}) {
    for (let i = 0; i < n; i++) {
      const ang = o.a != null ? o.a + (rnd() - 0.5) * (o.spread ?? 1) : rnd() * TAU, sp = speed * rr(0.35, 1);
      const q = this.add(k, x + (o.jit ? rr(-o.jit, o.jit) : 0), y + (o.jit ? rr(-o.jit, o.jit) : 0), life * rr(0.6, 1.2), size * rr(0.6, 1.3), col);
      q.vx = Math.cos(ang) * sp; q.vy = Math.sin(ang) * sp; q.vz = o.up ? o.up * rr(0.5, 1.2) : 0; q.drag = o.drag ?? 3; q.grav = o.grav ?? 0; q.spin = rr(-8, 8); q.rot = rnd() * TAU; q.z = o.z || 0;
      if (k === K.GLOW || k === K.EMBER) q.img = glowSprite(col); if (k === K.SMOKE) { q.img = smokeSprite(col); q.grow = size * 1.5; }
    }
  }
  ring(x, y, r0, r1, col, life, w = 3, a = 1) { const q = this.add(K.RING, x, y, life, r0, col); q.grow = r1; q.w = w; q.a = a; return q; }
  text(x, y, s, col, size, life = 0.85) { const q = this.add(K.TEXT, x, y, life, size, col); q.img = textSprite(s, col, size); q.vy = -46; q.drag = 2.2; return q; }
  decal(kind, x, y, s, col = '#000000', life = 5, a = 1) {
    const d = this.decals[this.di]; this.di = (this.di + 1) % this.decals.length;
    d.on = true; d.x = x; d.y = y; d.s = s; d.life = d.max = life; d.img = decalSprite(kind, col); d.rot = rnd() * TAU; d.a = a;
  }

  // ── events ──
  dispatch(ev) { const f = EV[ev.type]; if (f) f(this, ev); }

  update(dt) {
    if (dt <= 0) return;
    const P = this.p;
    for (let i = this.n - 1; i >= 0; i--) {
      const q = P[i]; q.life -= dt;
      if (q.life <= 0) { const last = P[--this.n]; P[this.n] = q; P[i] = last; continue; }
      const k = Math.max(0, 1 - q.drag * dt); q.vx *= k; q.vy *= k;
      q.x += q.vx * dt; q.y += q.vy * dt; q.rot += q.spin * dt;
      if (q.grav) { q.vz -= q.grav * dt; q.z += q.vz * dt; if (q.z < 0) { q.z = 0; if (q.k === K.DROP) { q.life = Math.min(q.life, 0.05); if (rnd() < 0.5) this.decal('splat', q.x, q.y, q.size * 2.2, q.col, 2.5, 0.8); } else { q.vz *= -0.3; } } }
      else if (q.vz) q.z += q.vz * dt;
    }
    for (const d of this.decals) if (d.on && (d.life -= dt) <= 0) d.on = false;
    for (const m of this.meteors) m.t += dt;
    for (let i = this.timers.length - 1; i >= 0; i--) { const t = this.timers[i]; if ((t.t -= dt) <= 0) { this.timers.splice(i, 1); this.dispatch(t.ev); } }
    this.leak = Math.max(0, this.leak - dt * 1.6);
  }

  /** Ground marks: drawn right after the static layer, under everything. */
  drawDecals(g) {
    for (const d of this.decals) {
      if (!d.on) continue; const t = d.life / d.max; g.globalAlpha = d.a * Math.min(1, t * 2.5);
      g.save(); g.translate(d.x, d.y); g.rotate(d.rot); g.drawImage(d.img, -d.s, -d.s, d.s * 2, d.s * 2); g.restore();
    }
    g.globalAlpha = 1;
  }

  /** Matter (smoke, droplets, shards, rings, text) then light, in two passes so the blend mode changes once. */
  draw(g, cot) {
    const P = this.p, n = this.n;
    for (let i = 0; i < n; i++) {
      const q = P[i]; if (ADDITIVE.has(q.k)) continue; const t = q.life / q.max;
      switch (q.k) {
        case K.SMOKE: { const s = q.size + q.grow * (1 - t); g.globalAlpha = q.a * Math.min(1, t * 1.6) * 0.9; g.drawImage(q.img, q.x - s, q.y - q.z * cot - s, s * 2, s * 2); break; }
        case K.DROP: { g.globalAlpha = 1; g.fillStyle = q.col; const y = q.y - q.z * cot; g.beginPath(); g.arc(q.x, y, q.size, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.arc(q.x - q.size * 0.3, y - q.size * 0.35, q.size * 0.35, 0, TAU); g.fill(); break; }
        case K.SHARD: { g.globalAlpha = Math.min(1, t * 2); g.save(); g.translate(q.x, q.y - q.z * cot); g.rotate(q.rot); g.fillStyle = q.col; g.beginPath(); g.moveTo(-q.size, 0); g.lineTo(0, -q.size * 0.45); g.lineTo(q.size, 0); g.lineTo(0, q.size * 0.45); g.closePath(); g.fill(); g.restore(); break; }
        case K.RING: { const r = q.size + (q.grow - q.size) * (1 - t * t); g.globalAlpha = q.a * t; g.strokeStyle = q.col; g.lineWidth = q.w * (0.4 + t); g.beginPath(); g.arc(q.x, q.y, Math.max(0.5, r), 0, TAU); g.stroke(); break; }
        case K.BEAM: {                       // vertical shaft of light (sacrifice): painted gold with a white heart
          const h = q.grow, w = q.size * (0.6 + 0.4 * t); g.globalAlpha = q.a * Math.min(1, t * 2.5) * 0.85;
          const aq = q.col === '#3dffd2', gr = g.createLinearGradient(q.x, q.y - h, q.x, q.y);       // (the Watcher's rift is the one aquamarine shaft)
          gr.addColorStop(0, aq ? 'rgba(61,255,210,0)' : 'rgba(255,200,90,0)'); gr.addColorStop(0.55, aq ? 'rgba(61,255,210,.8)' : 'rgba(255,196,80,.8)'); gr.addColorStop(1, aq ? '#e6fff8' : '#fff6d8');
          g.fillStyle = gr; g.fillRect(q.x - w / 2, q.y - h, w, h); g.fillStyle = 'rgba(255,255,240,.8)'; g.fillRect(q.x - w * 0.15, q.y - h * 0.8, w * 0.3, h * 0.8); break;
        }
        case K.TEXT: { const age = q.max - q.life, pop = age < 0.12 ? 0.6 + age / 0.12 * 0.55 : 1.15 - Math.min(0.15, (age - 0.12)); g.globalAlpha = Math.min(1, t * 2.2); const w = q.img.width / 2 * pop * q.size / q.size, h = q.img.height / 2 * pop; g.drawImage(q.img, q.x - w / 2, q.y - h / 2, w, h); break; }
      }
    }
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i++) {
      const q = P[i]; if (!ADDITIVE.has(q.k)) continue; const t = q.life / q.max;
      switch (q.k) {
        case K.GLOW: { const s = q.size * (1 + (1 - t) * 0.4); g.globalAlpha = q.a * t; g.drawImage(q.img, q.x - s, q.y - q.z * cot - s, s * 2, s * 2); break; }
        case K.EMBER: { const s = q.size; g.globalAlpha = q.a * Math.min(1, t * 1.8); g.drawImage(q.img, q.x - s, q.y - q.z * cot - s, s * 2, s * 2); break; }
        case K.SPARK: { g.globalAlpha = Math.min(1, t * 2); g.strokeStyle = q.col; g.lineWidth = q.size; g.beginPath(); g.moveTo(q.x, q.y - q.z * cot); g.lineTo(q.x - q.vx * 0.045, q.y - q.vy * 0.045 - q.z * cot); g.stroke(); break; }
        case K.MOTE: {                       // follows a quadratic curve from (sx,sy) to (tx,ty) over its life, rising through (cx,cy)
          const u = 1 - t, e = u * u * (3 - 2 * u), m = 1 - e, x = m * m * q.sx + 2 * m * e * q.cx + e * e * q.tx, y = m * m * q.sy + 2 * m * e * q.cy + e * e * q.ty;
          g.globalAlpha = Math.min(1, u * 5) * Math.min(1, t * 6); g.drawImage(q.img, x - q.size, y - q.size, q.size * 2, q.size * 2); break;
        }
      }
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }
}

// ── recipes ──
const num = (d) => (d >= 1e6 ? (d / 1e6).toFixed(1) + 'M' : d >= 1e4 ? Math.round(d / 1e3) + 'k' : d >= 1000 ? (d / 1e3).toFixed(1) + 'k' : d >= 10 ? String(Math.round(d)) : d >= 1 ? d.toFixed(d % 1 ? 1 : 0) : d.toFixed(1));
const EV = {
  hit(f, e) {
    const y = e.y - (e.alt || 0) * 0.45, col = elemColor(e.dtype);
    if (rnd() < 0.5 || e.crit) f.burst(K.SPARK, e.x, y, e.crit ? 5 : 2, 160, col, 0.18, 1.4);
    // numbers: every crit and heavy hit, a sample of the rest (the 3D layer keeps the same rhythm)
    if (f.budget.num > 5 || (!e.crit && !e.big && !e.kill && rnd() > 0.22) || e.dot) return;
    f.budget.num++;
    const s = num(e.dmg); if (s === '0.0') return;
    const q = f.text(e.x + rr(-6, 6), y - (e.r || 10) - 4, e.crit ? s + '!' : s, e.crit ? '#ffe14d' : e.exec ? '#ff5a8a' : e.big ? '#ffffff' : col, e.crit ? 15 : e.big ? 13 : 10.5, e.crit ? 1 : 0.7);
    q.vx = rr(-14, 14);
  },
  explosion(f, e) {
    const r = e.r || 40, p = Math.max(0.3, e.power ?? 1), col = elemColor(e.dtype || 'blast'), d = e.dtype || 'blast';
    f.glow(e.x, e.y, r * 1.3, d === 'fire' || d === 'blast' ? '#ff9a3c' : col, 0.3, 0.95);
    f.glow(e.x, e.y, r * 0.6, '#fff2c8', 0.16, 0.9);
    f.ring(e.x, e.y, r * 0.3, r * 1.05, d === 'blast' || d === 'fire' ? 'rgba(255,220,170,.8)' : col, 0.32, 3 + p * 2);
    if (d === 'ice') { f.burst(K.SHARD, e.x, e.y, 8 + p * 6, r * 3, '#d8f6ff', 0.6, 4, { up: 120, grav: 400, drag: 2 }); f.decal('frost', e.x, e.y, r * 0.9, '#000', 4); return; }
    if (d === 'poison' || d === 'nature') { f.burst(K.SMOKE, e.x, e.y, 5 + p * 4, r * 1.2, d === 'poison' ? '#7bd13a' : '#6aa84f', 1.1, r * 0.35, { drag: 2.5 }); return; }
    if (d === 'magic' || d === 'energy') { f.burst(K.EMBER, e.x, e.y, 8 + p * 8, r * 3.2, col, 0.45, 3.5, { drag: 4 }); f.ring(e.x, e.y, r * 0.2, r * 1.3, col, 0.45, 2); return; }
    f.burst(K.EMBER, e.x, e.y, 6 + p * 8, r * 3.5, '#ffb347', 0.5, 3, { drag: 3.5, up: 60 });
    f.burst(K.SPARK, e.x, e.y, 5 + p * 5, r * 6, '#ffd28a', 0.25, 1.6);
    f.burst(K.SMOKE, e.x, e.y, 3 + p * 3, r * 0.9, '#4a423c', 1.2, r * 0.3, { drag: 2.2, up: 30 });
    if (p >= 0.6) f.decal(e.style === 'solar' ? 'sun' : 'scorch', e.x, e.y, r * 0.75, '#000', 6, 0.85);
  },
  shockwave(f, e) { const r = e.r || 80, c = e.color || '#ffffff'; f.ring(e.x, e.y, 6, r, c, 0.4, 5, 0.9); f.ring(e.x, e.y, 2, r * 0.75, 'rgba(255,255,255,.7)', 0.3, 2); },
  muzzle(f, e) {
    const t = f.r.towerById(e.id), m = t ? f.r.muzzleOf(t) : null, x = m ? m.x : e.x, y = m ? m.y : e.y - 14, col = elemColor(e.dtype), p = e.power ?? 0.5;
    f.glow(x, y, 7 + p * 9, col, 0.1, 0.9);
    if (p > 0.6) f.burst(K.SPARK, x, y, 3, 140, col, 0.12, 1.3, { a: e.a, spread: 0.6 });
  },
  death(f, e) {
    const r = e.r || 10, col = e.color && e.color !== 'rainbow' ? e.color : '#ff6fb5', y = e.y - (e.fly ? 18 : 0);
    f.burst(K.DROP, e.x, y, e.big ? 16 : 6, r * 7, col, 0.6, Math.max(1.6, r * 0.18), { up: 150, grav: 520, drag: 1.5, z: r * 0.6 });
    f.glow(e.x, y, r * 1.6, col, 0.22, 0.6);
    if (!e.fly) f.decal('splat', e.x, e.y, r * 1.25, col, e.big ? 6 : 3.5, 0.75);
    if (e.big) f.ring(e.x, e.y, r * 0.5, r * 2.2, col, 0.5, 4);
    if (e.boss) { f.ring(e.x, e.y, r, r * 4, '#ffffff', 0.8, 6); f.burst(K.EMBER, e.x, e.y, 30, r * 5, col, 1, 5, { drag: 2 }); f.r.shakeKick?.(8); }
  },
  meteor(f, e) { f.meteors.push({ x: e.x, y: e.y, r: e.r || 80, t: 0, d: e.delay || 0.8, solar: e.style === 'solar' }); },
  levelup(f, e) {
    const col = e.color || '#ffe066';
    f.ring(e.x, e.y, 8, 46, col, 0.7, 4); f.ring(e.x, e.y, 4, 30, '#ffffff', 0.5, 2);
    for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU, q = f.add(K.EMBER, e.x + Math.cos(a) * 18, e.y + Math.sin(a) * 10, rr(0.6, 1), rr(2, 3.5), col); q.img = glowSprite(col); q.vz = rr(40, 90); q.drag = 1; }
  },
  spawn(f, e) { const c = e.color || '#8cff6b'; f.ring(e.x, e.y, 2, (e.r || 10) * 2.2, c, 0.4, 2.5); f.burst(K.EMBER, e.x, e.y, 6, 60, c, 0.5, 2.5, { up: 30 }); },
  teleport(f, e) {
    const c = e.color || '#e04dff';
    f.glow(e.x, e.y, (e.r || 12) * 1.8, c, 0.3); f.glow(e.x2 ?? e.x, e.y2 ?? e.y, (e.r || 12) * 2, c, 0.35);
    if (e.x2 != null) for (let i = 0; i < 10; i++) { const k = i / 9, q = f.glow(e.x + (e.x2 - e.x) * k, e.y + (e.y2 - e.y) * k, 3.5, c, 0.25 + k * 0.15, 0.7); q.vx = rr(-10, 10); }
  },
  shieldhit(f, e) { const y = e.y - (e.alt || 0) * 0.45; f.ring(e.x, y, (e.r || 14) * 0.9, (e.r || 14) * 1.15, 'rgba(127,224,255,.9)', 0.2, 2); },
  shieldbreak(f, e) { const y = e.y - (e.alt || 0) * 0.45, r = e.r || 16; f.burst(K.SHARD, e.x, y, 12, r * 6, '#aeeeff', 0.5, 3.5, { drag: 3 }); f.glow(e.x, y, r * 1.6, '#5fd7ff', 0.25); f.ring(e.x, y, r, r * 1.8, '#bff3ff', 0.3, 3); },
  leak(f) { f.leak = Math.min(1, f.leak + 0.6); },
  /** A tower offered to the Sun God Temple: a column of gold rises where it stood, its light streams to the altar, the temple flares. */
  sacrifice(f, e) {
    const col = e.color || '#ffb627', v = Math.max(0.4, Math.min(2, (e.value || 1000) / 4000 + 0.5));
    f.r.dissolveAt?.(e.x, e.y, e);
    const b = f.add(K.BEAM, e.x, e.y, 1.6, 22 * v, 'rgba(255,190,70,.85)'); b.grow = 170;
    f.glow(e.x, e.y, 40 * v, '#ff9a2a', 0.9, 0.8); f.ring(e.x, e.y, 8, 40 * v, '#ffd36b', 0.7, 3);
    const n = Math.round(22 + 18 * v), ay = (e.ty ?? e.y) - 8;
    for (let i = 0; i < n; i++) {
      const q = f.add(K.MOTE, e.x, e.y, rr(0.9, 1.6) + i * 0.012, rr(2.2, 4), i % 3 ? '#ffa23a' : '#ffe0a0'); q.img = glowSprite(q.col);
      q.sx = e.x + rr(-12, 12); q.sy = e.y + rr(-14, 6); q.tx = (e.tx ?? e.x) + rr(-5, 5); q.ty = ay + rr(-3, 3);
      q.cx = (q.sx + q.tx) / 2 + rr(-30, 30); q.cy = Math.min(q.sy, q.ty) - rr(50, 110);
    }
    f.timers.push({ t: 1.25, ev: { type: 'templeflare', x: e.tx ?? e.x, y: e.ty ?? e.y, v } });
  },
  /** The rift opens where the Watcher appears: a slit of gaze-light, light drawn in, a ring over the ground. */
  summon(f, e) {
    const r = Math.max(12, Math.min(34, (e.r || 70) * 0.4)), y = e.y - (e.alt || 70) * 0.45;
    const b = f.add(K.BEAM, e.x, y + r * 1.6, 0.7, r * 0.5, '#3dffd2'); b.grow = r * 3.2; b.a = 0.9;
    f.glow(e.x, y, r * 2.4, '#3dffd2', 0.7, 0.9); f.glow(e.x, y, r, '#e6fff8', 0.4, 1);
    f.ring(e.x, e.y, 4, r * 2.4, '#3dffd2', 0.6, 4); f.ring(e.x, y, r * 2.2, r * 0.4, '#1fb89a', 0.5, 3);
    for (let i = 0; i < 18; i++) {                         // light drawn into the rift
      const a = rnd() * TAU, d = r * rr(1.8, 2.8), q = f.add(K.MOTE, e.x, y, rr(0.35, 0.6), rr(2, 3.5), i % 2 ? '#3dffd2' : '#e6fff8'); q.img = glowSprite(q.col);
      q.sx = e.x + Math.cos(a) * d; q.sy = y + Math.sin(a) * d; q.tx = e.x; q.ty = y; q.cx = (q.sx + q.tx) / 2 + Math.sin(a) * r; q.cy = (q.sy + q.ty) / 2 - Math.cos(a) * r;
    }
  },
  /** The Watcher folds back into the rift. */
  unsummon(f, e) {
    const r = Math.max(12, Math.min(34, (e.r || 70) * 0.4)), y = e.y - (e.alt || 70) * 0.45;
    f.ring(e.x, y, r * 2.4, r * 0.2, '#3dffd2', 0.35, 3); f.glow(e.x, y, r * 1.6, '#3dffd2', 0.45, 0.9);
    f.burst(K.SPARK, e.x, y, 12, r * 5, '#e6fff8', 0.35, 1.6, { drag: 2 });
  },
  /** A tower ascends to its Paragon form: the light gathers (the sacrifices' gold is already streaming in), then a column of light and a shockwave. */
  paragon(f, e) {
    const d = Math.min(1, (e.degree || 30) / 100), emp = !!e.empower;
    f.ring(e.x, e.y, 60, 22, '#ffd35a', 1.2, 3, 0.9); f.glow(e.x, e.y - 10, 40, '#ffc94a', 1.2, 0.6);
    f.timers.push({ t: 1.3, ev: { type: 'paragonburst', x: e.x, y: e.y, d, emp, color: e.color } });
  },
  paragonburst(f, e) {
    const k = e.emp ? 0.6 : 1, b = f.add(K.BEAM, e.x, e.y, 1.4, (30 + 14 * e.d) * k, 'rgba(255,211,90,.9)'); b.grow = 260 * k;
    f.glow(e.x, e.y - 20, 90 * k, '#ffc94a', 0.9, 1); f.glow(e.x, e.y - 20, 36 * k, '#fff6dc', 0.5, 1);
    f.ring(e.x, e.y, 12, 200 * k, '#ffd35a', 0.8, 6); f.ring(e.x, e.y, 8, 140 * k, '#fff6dc', 0.6, 3); f.ring(e.x, e.y, 6, 90 * k, e.color || '#ffd35a', 0.7, 3);
    f.burst(K.EMBER, e.x, e.y - 16, Math.round(34 * k), 220, '#ffe9a6', 1.1, 3.5, { up: 120, drag: 1.4 });
    f.burst(K.SPARK, e.x, e.y - 10, Math.round(20 * k), 320, '#fff6dc', 0.5, 1.8, { drag: 2 });
  },
  /** A Paragon's signature fires: a gold glyph flash at the tower and a lash of light to its target point. */
  paragonsig(f, e) {
    f.ring(e.x, e.y, 10, 46, '#ffd35a', 0.45, 3); f.glow(e.x, e.y - 18, 30, '#ffc94a', 0.3, 0.9);
    if (typeof e.tx === 'number') { f.ring(e.tx, e.ty, 6, Math.max(26, (e.r || 60) * 0.7), '#ffd35a', 0.5, 3); f.glow(e.tx, e.ty, 30, '#ffe9a6', 0.35, 0.8); }
  },
  templeflare(f, e) {
    f.glow(e.x, e.y - 18, 70 * e.v, '#ff9020', 0.8, 0.95); f.glow(e.x, e.y - 18, 30 * e.v, '#ffe4b0', 0.5, 1);
    f.ring(e.x, e.y, 10, 90 * e.v, '#ffd36b', 0.8, 5); f.ring(e.x, e.y, 6, 60 * e.v, '#ff6a1f', 0.6, 3);
    f.burst(K.EMBER, e.x, e.y - 14, 26, 140, '#ffa23a', 1.2, 3.5, { up: 90, drag: 1.5 });
  },
};
