/**
 * render2d/carriers.js — attack carriers of the Classic 2D view (contract §4.4): projectiles, lobbed shells, beams,
 * sustained beams, rings, persistent zones (black holes, fire pools, static fields, sunfire), traps and orbit blades.
 *
 * Each carrier keeps the look it has in 3D, reduced to what reads from straight above: a glaive is a spinning
 * three-bladed disc, a rail slug a needle of light with a long streak, a black hole a dark core inside a turning
 * accretion disc, a Sun God beam a gold shaft with a white-hot core. Hot paths reuse cached gradients/sprites;
 * per-object render state lives in WeakMaps, never on the sim objects.
 */
import { TAU, shade } from '../../util.js';
import { TOWER_R } from '../../config.js';
import { glowSprite, elemColor } from './fx.js';

const stateOf = new WeakMap();
const rnd = Math.random;
let seedV = 1; const srnd = () => ((seedV = (seedV * 16807) % 2147483647) / 2147483647);

/** Pre-painted bodies for the common projectile shapes (2× resolution). */
const bodyC = new Map();
function body(key, size, paint) {
  let c = bodyC.get(key); if (c) return c;
  c = document.createElement('canvas'); c.width = c.height = Math.ceil(size * 4); const g = c.getContext('2d'); g.scale(2, 2); g.translate(size, size); paint(g, size); bodyC.set(key, c); return c;
}
const pebble = (col, r) => body('peb' + col + r, r * 1.6, (g) => {
  const gr = g.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r); gr.addColorStop(0, shade(col, 0.45)); gr.addColorStop(1, shade(col, -0.35));
  g.fillStyle = gr; g.beginPath(); for (let i = 0; i < 7; i++) { const a = i / 7 * TAU, q = r * (0.85 + 0.15 * Math.sin(i * 2.3)); g.lineTo(Math.cos(a) * q, Math.sin(a) * q); } g.closePath(); g.fill();
  g.strokeStyle = shade(col, -0.55); g.lineWidth = 0.8; g.stroke();
});
const glaive = (col, r) => body('gla' + col + r, r * 1.3, (g) => {   // Boomer Beetle's shell glaive: three curved blades round a boss
  for (let i = 0; i < 3; i++) { g.rotate(TAU / 3); g.fillStyle = shade(col, 0.15); g.strokeStyle = shade(col, -0.5); g.lineWidth = 0.8; g.beginPath(); g.moveTo(0, -r * 0.25); g.quadraticCurveTo(r * 0.9, -r * 0.6, r * 1.1, 0); g.quadraticCurveTo(r * 0.6, -r * 0.1, r * 0.2, r * 0.2); g.closePath(); g.fill(); g.stroke(); }
  g.fillStyle = shade(col, -0.3); g.beginPath(); g.arc(0, 0, r * 0.32, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,.6)'; g.beginPath(); g.arc(-r * 0.08, -r * 0.1, r * 0.12, 0, TAU); g.fill();
});
const bubble = (r) => body('bub' + r, r * 1.3, (g) => {              // Cannon Crab's bubble: thin film with a sheen and a highlight
  const gr = g.createRadialGradient(0, 0, r * 0.5, 0, 0, r); gr.addColorStop(0, 'rgba(200,240,255,.15)'); gr.addColorStop(0.85, 'rgba(160,220,255,.45)'); gr.addColorStop(1, 'rgba(90,180,240,.9)');
  g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill();
  const sh = g.createLinearGradient(-r, -r, r, r); sh.addColorStop(0.2, 'rgba(255,120,200,.25)'); sh.addColorStop(0.5, 'rgba(120,255,200,.2)'); sh.addColorStop(0.8, 'rgba(120,160,255,.25)'); g.strokeStyle = sh; g.lineWidth = r * 0.18; g.beginPath(); g.arc(0, 0, r * 0.82, 0, TAU); g.stroke();
  g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.ellipse(-r * 0.38, -r * 0.42, r * 0.26, r * 0.14, -0.6, 0, TAU); g.fill();
});

export class Carriers2D {
  constructor(r) { this.r = r; this.tmp = { x: 0, y: 0 }; }

  // ─────────── ground layer: zones, traps, aura fields, rings ───────────
  drawGround(g, time) {
    const G = this.r.game;
    for (const z of G.zones) { if (!z.dead) ZONE[z.type] ? ZONE[z.type](g, z, time) : ZONE.default(g, z, time); }
    for (const tr of G.traps) this.trap(g, tr, time);
    for (const t of G.towers) {
      const s = t.eff;
      if (s.kind === 'aura' && s.range < 2000) {     // aura: a faint field that gathers at its edge, breathing slowly
        g.globalAlpha = 0.6 + 0.15 * Math.sin(time * 2 + t.id);
        g.strokeStyle = t.def.color; g.lineWidth = 1.5; g.setLineDash([2, 6]); g.beginPath(); g.arc(t.x, t.y, s.range, 0, TAU); g.stroke(); g.setLineDash([]);
        g.globalAlpha = 0.07; g.fillStyle = t.def.color; g.beginPath(); g.arc(t.x, t.y, s.range, 0, TAU); g.fill(); g.globalAlpha = 1;
      }
    }
    for (const t of G.towers) {
      if (t.paragon > 0) this.paragonGround(g, t, time);
      if (t.links && t.links.length) this.leyLines(g, t, time);
    }
    for (const r of G.rings) { g.globalAlpha = Math.max(0, Math.min(1, r.life * 2.5)); g.strokeStyle = r.color; g.lineWidth = 3; g.beginPath(); g.arc(r.x, r.y, Math.max(0.5, r.r), 0, TAU); g.stroke(); }
    g.globalAlpha = 1;
  }

  /** A Paragon's rune circle, turning on the ground under it (wider and brighter with the degree). */
  paragonGround(g, t, time) {
    const d = Math.min(1, t.paragon / 100), r = TOWER_R + 8 + 10 * d, a = time * 0.25;
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.18 + 0.12 * d; g.drawImage(glowSprite('#ff9a2a'), t.x - r * 1.4, t.y - r * 1.4, r * 2.8, r * 2.8);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 0.85; g.strokeStyle = '#ffd35a'; g.lineWidth = 1.6;
    g.beginPath(); g.arc(t.x, t.y, r, 0, TAU); g.stroke(); g.lineWidth = 1; g.beginPath(); g.arc(t.x, t.y, r - 4, 0, TAU); g.stroke();
    for (let i = 0; i < 8; i++) { const b = a + i / 8 * TAU, c = Math.cos(b), sn = Math.sin(b); g.beginPath(); g.moveTo(t.x + c * (r - 4), t.y + sn * (r - 4)); g.lineTo(t.x + c * (r + 3), t.y + sn * (r + 3)); g.stroke(); }
    g.globalAlpha = 1;
  }

  /** Crimson Sanctum → the temples it empowers: a red-gold ley line arching from crown to crown, pulses running along it. */
  leyLines(g, t, time) {
    const T = this.r.towers, m0 = T.muzzleOf(t, this.tmp), ax = m0.x, ay = m0.y;
    for (const id of t.links) {
      const tp = this.r.game.towers.find((o) => o.id === id); if (!tp) continue;
      const m1 = T.muzzleOf(tp, this.tmp), bx = m1.x, by = m1.y + 6, cx = (ax + bx) / 2, cy = Math.min(ay, by) - 24 - Math.hypot(bx - ax, by - ay) * 0.08;
      g.lineCap = 'round'; g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.45; g.strokeStyle = '#c8102e'; g.lineWidth = 6; g.beginPath(); g.moveTo(ax, ay); g.quadraticCurveTo(cx, cy, bx, by); g.stroke();
      g.globalAlpha = 0.9; g.strokeStyle = '#ffcf5a'; g.lineWidth = 1.8; g.stroke();
      for (let p = 0; p < 2; p++) {
        const u = (time * 0.45 + p * 0.5 + t.id * 0.13) % 1, m = 1 - u, x = m * m * ax + 2 * m * u * cx + u * u * bx, y = m * m * ay + 2 * m * u * cy + u * u * by;
        g.globalAlpha = Math.sin(u * Math.PI); g.drawImage(glowSprite('#ffd35a'), x - 7, y - 7, 14, 14);
      }
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.lineCap = 'butt';
    }
  }

  trap(g, tr, time) {
    const k = 0.55 + 0.45 * Math.min(1, tr.uses / 4), x = tr.x, y = tr.y;
    g.globalAlpha = k;
    if (tr.t?.def?.id === 'mushroom') {                // spore patch: a ring of small caps round a puff of spores
      for (let i = 0; i < 5; i++) { const a = i * 1.26 + 0.3, px = x + Math.cos(a) * 6, py = y + Math.sin(a) * 5; g.fillStyle = '#efe3cc'; g.fillRect(px - 1, py, 2, 3); g.fillStyle = i % 2 ? '#c0392b' : '#8e44ad'; g.beginPath(); g.ellipse(px, py, 3.6, 2.4, 0, Math.PI, TAU); g.fill(); }
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.25 * k; const s = 10 + Math.sin(time * 3 + x) * 1.5; g.drawImage(glowSprite('#9bff3d'), x - s, y - s, s * 2, s * 2); g.globalCompositeOperation = 'source-over';
    } else {                                           // web: eight radial threads and a spiral, pegged at the rim
      const R = tr.s?.splash ? 13 : 11; g.strokeStyle = 'rgba(245,245,255,.85)'; g.lineWidth = 0.9; g.beginPath();
      for (let i = 0; i < 8; i++) { const a = i * TAU / 8; g.moveTo(x, y); g.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R); }
      for (let i = 0; i <= 24; i++) { const a = i * TAU / 8, q = R * (0.25 + i / 24 * 0.7); i ? g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q) : g.moveTo(x + Math.cos(a) * q, y + Math.sin(a) * q); }
      g.stroke(); g.fillStyle = '#6b5a4a'; for (let i = 0; i < 4; i++) { const a = i * TAU / 4 + 0.4; g.beginPath(); g.arc(x + Math.cos(a) * R, y + Math.sin(a) * R, 1.3, 0, TAU); g.fill(); }
    }
    g.globalAlpha = 1;
  }

  // ─────────── air layer: projectiles, shells, beams, orbit blades ───────────
  drawAir(g, time, dt) {
    const G = this.r.game;
    for (const t of G.towers) if (t.eff.kind === 'orbit' || (t.eff.orbit && t.eff.blades)) this.orbit(g, t, time);
    for (const p of G.projectiles) this.proj(g, p, time, dt);
    for (const sh of G.shells) this.shell(g, sh, time);
    for (const t of G.towers) if (t.beamTo) this.sustained(g, t, time);
    for (const b of G.beams) this.beam(g, b, time);
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  orbit(g, t, time) {
    const n = t.eff.blades || 1, R = t.eff.orbitR || 50;
    for (let i = 0; i < n; i++) {
      const a = t.orbA + (i / n) * TAU, x = t.x + Math.cos(a) * R, y = t.y + Math.sin(a) * R;
      g.fillStyle = 'rgba(0,0,0,.22)'; g.beginPath(); g.ellipse(x + 4, y + 3, 9, 6, 0, 0, TAU); g.fill();
      if (t.eff.orbit) { g.globalCompositeOperation = 'lighter'; g.drawImage(glowSprite('#b388ff'), x - 12, y - 16, 24, 24); g.globalCompositeOperation = 'source-over'; g.fillStyle = '#ede4ff'; g.beginPath(); g.arc(x, y - 4, 3.5, 0, TAU); g.fill(); continue; }
      // a forged saw disc: hub, toothed rim, a motion-blur ring
      g.save(); g.translate(x, y - 4); g.rotate(a * 4 + time * 12);
      g.strokeStyle = 'rgba(220,230,240,.35)'; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 11, 0, TAU); g.stroke();
      g.fillStyle = '#cfd8dc'; g.strokeStyle = '#455a64'; g.lineWidth = 1; g.beginPath();
      for (let k = 0; k < 12; k++) { const aa = k * TAU / 12; g.lineTo(Math.cos(aa) * 10, Math.sin(aa) * 10); g.lineTo(Math.cos(aa + 0.26) * 7.5, Math.sin(aa + 0.26) * 7.5); }
      g.closePath(); g.fill(); g.stroke(); g.fillStyle = '#7a8a94'; g.beginPath(); g.arc(0, 0, 3, 0, TAU); g.fill(); g.restore();
    }
  }

  proj(g, p, time, dt) {
    const a = Math.atan2(p.vy, p.vx), r = p.r || 4, col = p.color || '#ccc';
    // a soft shadow a little behind and below: projectiles fly at chest height
    g.fillStyle = 'rgba(0,0,0,.18)'; g.beginPath(); g.ellipse(p.x + 5, p.y + 6, r * 0.9, r * 0.6, 0, 0, TAU); g.fill();
    switch (p.shape) {
      case 'disc': { const c = glaive(col, Math.max(5, p.r)); g.save(); g.translate(p.x, p.y); g.rotate(time * 22); g.drawImage(c, -c.width / 4, -c.height / 4, c.width / 2, c.height / 2); g.restore(); break; }
      case 'bomb': { const c = bubble(Math.max(5, Math.round(r))), w = Math.sin(time * 14 + p.x * 0.1) * 0.06; g.save(); g.translate(p.x, p.y); g.scale(1 + w, 1 - w); g.drawImage(c, -c.width / 4, -c.height / 4, c.width / 2, c.height / 2); g.restore(); break; }
      case 'fireball': this.trail(g, p, '#ff7a2a', r * 1.4, 26); this.light(g, p.x, p.y, r * 2.4, '#ff8a2a', 0.9); this.light(g, p.x, p.y, r * 1.1, '#ffe7a8', 1); break;
      case 'orb': this.light(g, p.x, p.y, r * 2.6, '#b388ff', 0.85); g.fillStyle = '#efe6ff'; g.beginPath(); g.arc(p.x, p.y, r * 0.6, 0, TAU); g.fill(); { const sa = time * 9; g.fillStyle = '#d9c4ff'; g.beginPath(); g.arc(p.x + Math.cos(sa) * r * 1.3, p.y + Math.sin(sa) * r * 1.3, 1.3, 0, TAU); g.fill(); } break;
      case 'goo': { g.save(); g.translate(p.x, p.y); g.rotate(a); const gr = g.createRadialGradient(-r * 0.3, -r * 0.3, 0, 0, 0, r * 1.2); gr.addColorStop(0, '#ffe08a'); gr.addColorStop(1, '#d48a00'); g.fillStyle = gr; g.beginPath(); g.ellipse(0, 0, r * 1.25, r * 0.8, 0, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.ellipse(-r * 0.2, -r * 0.3, r * 0.35, r * 0.15, 0, 0, TAU); g.fill(); g.restore(); break; }
      case 'wave': { // a rolling crest: foam lip over a blue body, spray off the ends
        g.save(); g.translate(p.x, p.y); g.rotate(a);
        g.fillStyle = 'rgba(60,150,220,.55)'; g.beginPath(); g.arc(-r, 0, r * 1.05, -1.15, 1.15); g.arc(-r * 1.5, 0, r * 0.9, 1.0, -1.0, true); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(235,250,255,.95)'; g.lineWidth = 3; g.beginPath(); g.arc(-r, 0, r, -1.1, 1.1); g.stroke(); g.restore(); break;
      }
      case 'slug': { // rail slug: a needle of light dragging a long streak
        const L = 34; g.globalCompositeOperation = 'lighter'; const gr = g.createLinearGradient(p.x, p.y, p.x - Math.cos(a) * L, p.y - Math.sin(a) * L); gr.addColorStop(0, 'rgba(200,250,255,1)'); gr.addColorStop(1, 'rgba(95,215,255,0)');
        g.strokeStyle = gr; g.lineWidth = 3; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - Math.cos(a) * L, p.y - Math.sin(a) * L); g.stroke(); this.light(g, p.x, p.y, 7, '#5fd7ff', 1); g.globalCompositeOperation = 'source-over'; break;
      }
      case 'shard': g.save(); g.translate(p.x, p.y); g.rotate(a + time * 10); g.fillStyle = col; g.beginPath(); g.moveTo(-4, 0); g.lineTo(0, -1.6); g.lineTo(4, 0); g.lineTo(0, 1.6); g.closePath(); g.fill(); g.restore(); break;
      default: {
        const c = pebble(col, Math.max(2.5, Math.round(r * 2) / 2)); g.drawImage(c, p.x - c.width / 4, p.y - c.height / 4, c.width / 2, c.height / 2);
        if (p.color && p.color !== '#9e9e9e' && p.r >= 5) this.light(g, p.x, p.y, r * 1.6, col, 0.35);
      }
    }
  }
  light(g, x, y, s, col, a) { const op = g.globalCompositeOperation; g.globalCompositeOperation = 'lighter'; g.globalAlpha = a; g.drawImage(glowSprite(col), x - s, y - s, s * 2, s * 2); g.globalAlpha = 1; g.globalCompositeOperation = op; }
  trail(g, p, col, w, L) {
    const sp = Math.hypot(p.vx, p.vy) || 1, ex = p.x - p.vx / sp * L, ey = p.y - p.vy / sp * L, gr = g.createLinearGradient(p.x, p.y, ex, ey);
    gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(255,90,20,0)'); g.globalCompositeOperation = 'lighter'; g.strokeStyle = gr; g.lineWidth = w; g.lineCap = 'round';
    g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(ex, ey); g.stroke(); g.globalCompositeOperation = 'source-over'; g.lineCap = 'butt';
  }

  shell(g, sh, time) {
    const k = Math.min(1, sh.time / sh.delay), H = sh.star ? 0 : 90;
    let px = sh.sx + (sh.x - sh.sx) * k, py = sh.sy + (sh.y - sh.sy) * k - Math.sin(k * Math.PI) * H;
    // landing marker: the shadow grows and sharpens as the shell comes down
    g.fillStyle = `rgba(0,0,0,${0.12 + 0.2 * k})`; g.beginPath(); g.ellipse(sh.x, sh.y, 5 + 6 * k, 3 + 3.5 * k, 0, 0, TAU); g.fill();
    if (sh.star) {                                       // a falling star: from high up-left, a burning streak
      const fx = sh.x - (1 - k) * 160, fy = sh.y - (1 - k) * 360; px = fx; py = fy;
      g.globalCompositeOperation = 'lighter'; g.strokeStyle = 'rgba(255,240,200,.7)'; g.lineWidth = 3; g.beginPath(); g.moveTo(fx, fy); g.lineTo(fx - 30, fy - 68); g.stroke();
      this.light(g, fx, fy, 12, '#fff1a8', 1); g.globalCompositeOperation = 'source-over';
      return;
    }
    g.save(); g.translate(px, py); g.rotate(time * 6 + sh.sx);
    const gr = g.createRadialGradient(-2, -2, 0.5, 0, 0, 6); gr.addColorStop(0, '#8d8a84'); gr.addColorStop(1, '#2e2b28'); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 5.5, 0, TAU); g.fill();
    g.strokeStyle = '#b08d57'; g.lineWidth = 1.2; g.beginPath(); g.arc(0, 0, 5.5, -0.5, 0.5); g.stroke(); g.restore();
    if (k > 0.05) this.light(g, px, py, 5, '#ffb347', 0.6);   // the lit fuse
  }

  /** Inferno's continuous beam (and any other tower with t.beamTo), widening and whitening with heat. */
  sustained(g, t, time) {
    const m = this.r.towers.muzzleOf(t, this.tmp), h = t.heat || 0, w = 3 + h * 7, solar = t.def.id === 'suntemple';
    for (const b of t.beamTo) {
      g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
      const fl = 0.85 + 0.15 * Math.sin(time * 40 + b.x);
      g.globalAlpha = 0.45; g.strokeStyle = solar ? '#ff8a1f' : '#ff6a1f'; g.lineWidth = w * 2.6 * fl; this.line(g, m.x, m.y, b.x, b.y);
      g.globalAlpha = 0.9; g.strokeStyle = solar ? '#ffe9a8' : '#ffb347'; g.lineWidth = w * fl; this.line(g, m.x, m.y, b.x, b.y);
      g.strokeStyle = '#fff6dc'; g.lineWidth = w * 0.35; this.line(g, m.x, m.y, b.x, b.y);
      this.light(g, b.x, b.y, 10 + h * 12, '#ff8a2a', 0.9);
      g.globalCompositeOperation = 'source-over'; g.lineCap = 'butt';
    }
    g.globalAlpha = 1;
  }
  line(g, ax, ay, bx, by) { g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); }

  beam(g, b, time) {
    let st = stateOf.get(b);
    if (!st) {                                          // beams that leave a tower start at its muzzle, not its feet
      st = { sx: b.pts[0], sy: b.pts[1], sd: Math.floor(rnd() * 1e6) + 1 };
      if (b.kind === 'gaze') { const e = this.r.summons?.eyeAt(b.pts[0], b.pts[1], this.tmp); if (e) { st.sx = e.x; st.sy = e.y; } else st.sy -= (b.alt || 70) * 0.45; }
      else if (!b.sky) for (const t of this.r.game.towers) if (Math.abs(t.x - b.pts[0]) < 1 && Math.abs(t.y - b.pts[1]) < 1) { const m = this.r.towers.muzzleOf(t, this.tmp); st.sx = m.x; st.sy = m.y; break; }
      stateOf.set(b, st);
    }
    const a = Math.min(1, b.life * 10), w = b.w || 3, col = b.color || '#fff', kind = b.kind || (b.zig ? 'arc' : '');
    g.globalCompositeOperation = 'lighter'; g.lineCap = 'round'; g.lineJoin = 'round';
    const path = (amp) => {
      g.beginPath(); g.moveTo(st.sx, st.sy);
      for (let i = 2; i < b.pts.length; i += 2) {
        const px = i === 2 ? st.sx : b.pts[i - 2], py = i === 2 ? st.sy : b.pts[i - 1], qx = b.pts[i], qy = b.pts[i + 1];
        if (amp) { seedV = st.sd + Math.floor(time * 30) * 7919 + i; const n = Math.max(3, Math.min(12, Math.round(Math.hypot(qx - px, qy - py) / 14))); for (let k = 1; k < n; k++) g.lineTo(px + (qx - px) * k / n + (srnd() - 0.5) * amp, py + (qy - py) * k / n + (srnd() - 0.5) * amp); }
        g.lineTo(qx, qy);
      }
    };
    if (kind === 'arc') {                                // lightning: wide halo, coloured body, white-hot core, re-rolled 30×/s
      g.globalAlpha = 0.35 * a; g.strokeStyle = col; g.lineWidth = w * 4; path(12); g.stroke();
      g.globalAlpha = a; g.lineWidth = w * 1.2; g.stroke(); g.strokeStyle = '#ffffff'; g.lineWidth = Math.max(0.8, w * 0.4); g.stroke();
    } else if (kind === 'rail' || kind === 'solar') {    // a hard shaft: halo, coloured body, white core, flare where it lands
      const solar = kind === 'solar', c1 = solar ? '#ff8a1f' : col;
      g.globalAlpha = 0.4 * a; g.strokeStyle = c1; g.lineWidth = w * 3.2; path(0); g.stroke();
      if (solar) g.globalCompositeOperation = 'source-over';                     // gold is painted (added on grass it turns lime)
      g.globalAlpha = 0.9 * a; g.strokeStyle = solar ? '#ffc23a' : col; g.lineWidth = w * 1.3; g.stroke();
      if (solar) g.globalCompositeOperation = 'lighter';
      g.strokeStyle = solar ? '#fff6dc' : '#eaffff'; g.lineWidth = Math.max(1, w * 0.45); g.stroke();
      const ex = b.pts[b.pts.length - 2], ey = b.pts[b.pts.length - 1]; this.light(g, ex, ey, w * (solar ? 5 : 3.5), c1, a);
      if (solar) { this.light(g, st.sx, st.sy, w * 3, '#ff9a2a', a); }
    } else if (kind === 'gaze') {                       // the Watcher's gaze: deep-teal sheath, aquamarine body, white heart; seared light where it lands
      g.globalAlpha = 0.45 * a; g.strokeStyle = '#1fb89a'; g.lineWidth = w * 2.4; path(0); g.stroke();
      g.globalCompositeOperation = 'source-over';                                 // painted, not added (added on grass, aquamarine turns lime)
      g.globalAlpha = 0.95 * a; g.strokeStyle = '#2ee6c0'; g.lineWidth = w * 1.1; g.stroke();
      g.strokeStyle = '#f2fffb'; g.lineWidth = Math.max(1, w * 0.4); g.stroke(); g.globalCompositeOperation = 'lighter';
      const ex = b.pts[b.pts.length - 2], ey = b.pts[b.pts.length - 1]; this.light(g, ex, ey, w * 4, '#3dffd2', a); this.light(g, st.sx, st.sy, w * 2.5, '#e6fff8', a);
    } else if (kind === 'paragon') {                    // a Paragon's lance: painted gold with a white heart
      g.globalAlpha = 0.45 * a; g.strokeStyle = '#ffb627'; g.lineWidth = w * 2.4; path(0); g.stroke();
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 0.9 * a; g.strokeStyle = '#ffd35a'; g.lineWidth = w; g.stroke();
      g.globalCompositeOperation = 'lighter'; g.strokeStyle = '#fff6dc'; g.lineWidth = Math.max(1, w * 0.35); g.stroke();
      this.light(g, b.pts[b.pts.length - 2], b.pts[b.pts.length - 1], w * 4, '#ffc94a', a);
    } else if (kind === 'void') {
      g.globalAlpha = 0.5 * a; g.strokeStyle = '#b14dff'; g.lineWidth = w * 3; path(0); g.stroke();
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 0.8 * a; g.strokeStyle = '#1a0830'; g.lineWidth = w; g.stroke();
    } else if (kind === 'flame') {
      g.globalAlpha = 0.5 * a; g.strokeStyle = '#ff6a1f'; g.lineWidth = w * 3; path(4); g.stroke(); g.globalAlpha = a; g.strokeStyle = '#ffd28a'; g.lineWidth = w; g.stroke();
    } else {                                             // laser / plain
      g.globalAlpha = 0.35 * a; g.strokeStyle = col; g.lineWidth = w * 3; path(0); g.stroke();
      g.globalAlpha = a; g.lineWidth = w; g.stroke(); g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = Math.max(0.7, w * 0.35); g.stroke();
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.lineCap = 'butt';
  }
}

// ─────────── persistent zones ───────────
const life = (z) => Math.min(1, z.life / Math.max(0.01, z.max) * 3);
const ZONE = {
  /** a dark core inside a turning accretion disc, a faint violet pull field around it */
  blackhole(g, z, time) {
    const k = life(z), R = z.pullR || z.r * 2;
    g.globalAlpha = 0.14 * k; g.fillStyle = '#b14dff'; g.beginPath(); g.arc(z.x, z.y, R, 0, TAU); g.fill();
    g.globalAlpha = 0.35 * k; g.strokeStyle = '#d9a6ff'; g.lineWidth = 1; g.setLineDash([3, 9]); g.lineDashOffset = time * 30; g.beginPath(); g.arc(z.x, z.y, R, 0, TAU); g.stroke(); g.setLineDash([]);
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {                        // disc: three counter-sheared arcs of infalling light
      g.globalAlpha = (0.55 - i * 0.12) * k; g.strokeStyle = i ? '#b14dff' : '#f0d4ff'; g.lineWidth = 3 - i * 0.6;
      g.beginPath(); g.ellipse(z.x, z.y, z.r * (1.25 + i * 0.32), z.r * (0.5 + i * 0.14), 0.25, time * (2.6 - i * 0.6) + i, time * (2.6 - i * 0.6) + i + 4.2); g.stroke();
    }
    const s = z.r * 2.4; g.globalAlpha = 0.6 * k; g.drawImage(glowSprite('#b14dff'), z.x - s, z.y - s, s * 2, s * 2);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = k; g.fillStyle = '#05030a'; g.beginPath(); g.arc(z.x, z.y, z.r * 0.82, 0, TAU); g.fill();
    g.strokeStyle = '#e8c8ff'; g.lineWidth = 1.2; g.beginPath(); g.arc(z.x, z.y, z.r * 0.85, 0, TAU); g.stroke(); g.globalAlpha = 1;
  },
  /** molten pool: crusting rim, glowing body, slow bubbles */
  firepool(g, z, time) {
    const k = life(z), r = z.r;
    g.globalAlpha = 0.75 * k; g.fillStyle = '#3a1a0c'; g.beginPath(); g.arc(z.x, z.y, r * 1.05, 0, TAU); g.fill();
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.85 * k; g.drawImage(glowSprite('#ff6a1f'), z.x - r * 1.25, z.y - r * 1.25, r * 2.5, r * 2.5);
    for (let i = 0; i < 4; i++) { const ph = (time * 0.9 + i * 0.37 + z.x * 0.01) % 1, a = i * 1.9 + z.y, d = r * 0.5 * ((i * 0.37) % 1 + 0.2); g.globalAlpha = (1 - ph) * 0.8 * k; g.strokeStyle = '#ffd28a'; g.lineWidth = 1; g.beginPath(); g.arc(z.x + Math.cos(a) * d, z.y + Math.sin(a) * d, 1.5 + ph * 4, 0, TAU); g.stroke(); }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  },
  /** the Tesla Nexus' standing field: a dashed charged rim and a few crawling arcs inside */
  staticfield(g, z, time) {
    if (z.on === false || !(z.r > 0)) return;
    g.globalAlpha = 0.1; g.fillStyle = '#5fd7ff'; g.beginPath(); g.arc(z.x, z.y, z.r, 0, TAU); g.fill();
    g.globalAlpha = 0.6; g.strokeStyle = '#fff27a'; g.lineWidth = 1.5; g.setLineDash([6, 8]); g.lineDashOffset = -time * 40; g.beginPath(); g.arc(z.x, z.y, z.r, 0, TAU); g.stroke(); g.setLineDash([]);
    g.globalCompositeOperation = 'lighter'; g.strokeStyle = '#9fe6ff'; g.lineWidth = 1.1; g.globalAlpha = 0.7;
    seedV = Math.floor(time * 14) * 131 + Math.round(z.x);
    for (let i = 0; i < 3; i++) { const a = srnd() * TAU, d0 = z.r * (0.2 + srnd() * 0.4); let x = z.x + Math.cos(a) * d0, y = z.y + Math.sin(a) * d0; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (srnd() - 0.5) * 22; y += (srnd() - 0.5) * 22; g.lineTo(x, y); } g.stroke(); }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  },
  /** Sun God Temple's sunfire: sun-scorched ground ringed with gold, flames licking up from it, slow radiant rays */
  sunfire(g, z, time) {
    const k = life(z), r = z.r;
    { const gr = g.createRadialGradient(z.x, z.y, r * 0.2, z.x, z.y, r * 1.05); gr.addColorStop(0, 'rgba(70,28,6,.55)'); gr.addColorStop(0.75, 'rgba(60,24,6,.35)'); gr.addColorStop(1, 'rgba(60,24,6,0)');
      g.globalAlpha = k; g.fillStyle = gr; g.beginPath(); g.arc(z.x, z.y, r * 1.05, 0, TAU); g.fill(); }
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.75 * k; g.drawImage(glowSprite('#ff8a1f'), z.x - r * 1.15, z.y - r * 1.15, r * 2.3, r * 2.3);
    g.globalAlpha = 0.6 * k; g.drawImage(glowSprite('#ffd36b'), z.x - r * 0.55, z.y - r * 0.55, r * 1.1, r * 1.1);
    g.strokeStyle = '#ffcf5a'; g.lineWidth = 1.4;
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU + time * 0.35, r0 = r * 0.35, r1 = r * (0.75 + 0.2 * Math.sin(time * 4 + i * 1.7)); g.globalAlpha = 0.45 * k; g.beginPath(); g.moveTo(z.x + Math.cos(a) * r0, z.y + Math.sin(a) * r0); g.lineTo(z.x + Math.cos(a) * r1, z.y + Math.sin(a) * r1); g.stroke(); }
    for (let i = 0; i < 6; i++) { const ph = (time * 1.3 + i / 6) % 1, a = i * 2.4 + z.x, d = r * (0.3 + 0.5 * ((i * 0.61) % 1)); const x = z.x + Math.cos(a) * d, y = z.y + Math.sin(a) * d - ph * 16; g.globalAlpha = (1 - ph) * 0.9 * k; g.drawImage(glowSprite('#ff9a3c'), x - 4, y - 6, 8, 12); }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 0.35 * k; g.strokeStyle = '#ffb627'; g.lineWidth = 1.5; g.setLineDash([4, 7]); g.lineDashOffset = -time * 12; g.beginPath(); g.arc(z.x, z.y, r * 0.96, 0, TAU); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
  },
  /** a Paragon's signature pool: molten light in its colour inside a turning gold rune ring */
  paragonpool(g, z, time) {
    const k = life(z), r = z.r, c = z.color || '#ffd35a';
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.6 * k; g.drawImage(glowSprite(c), z.x - r * 1.1, z.y - r * 1.1, r * 2.2, r * 2.2);
    g.globalAlpha = 0.4 * k; g.drawImage(glowSprite('#fff1c2'), z.x - r * 0.5, z.y - r * 0.5, r, r);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 0.8 * k; g.strokeStyle = '#ffd35a'; g.lineWidth = 1.8; g.setLineDash([6, 5]); g.lineDashOffset = -time * 14;
    g.beginPath(); g.arc(z.x, z.y, r * 0.95, 0, TAU); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
  },
  default(g, z) { const k = life(z), c = z.color || elemColor(z.dtype) || '#ffffff'; g.globalAlpha = 0.2 * k; g.fillStyle = c; g.beginPath(); g.arc(z.x, z.y, z.r || 30, 0, TAU); g.fill(); g.globalAlpha = 0.6 * k; g.strokeStyle = c; g.lineWidth = 2; g.stroke(); g.globalAlpha = 1; },
};
