/**
 * render2d/summons.js — the Watcher in the Classic 2D view (game.summons; docs/handoff/v22-gameplay.md §2).
 *
 * Painted, not baked: the 3D model's eye turns in three dimensions, which eight baked headings could not show, and a
 * flat painting can do what matters from straight above — the iris slides towards its victim, the pupil shrinks as the
 * charge builds, the halo of carved plates and the two gyroscope hoops turn, tendrils of light sway beneath it.
 * Same colours as summons/watcher.glb: obsidian, gold, the aquamarine gaze. A handful of path ops per Watcher (there is
 * rarely more than one), gradients cached per size; no per-frame allocations beyond Canvas 2D's own.
 */
import { TAU } from '../../util.js';
import { glowSprite } from './fx.js';

export const SUMMON_LIFT = 0.45;          // drawn alt × lift above its ground shadow (the same lean as flyers)
const UNIT = 21;

const grads = new Map();
/** Eyeball + iris painted once per (radius) into a canvas: radial gradients are the expensive part. */
function eyeParts(r) {
  const key = Math.round(r); let c = grads.get(key); if (c) return c;
  const s = Math.ceil(r * 2 + 4), mk = () => { const cv = document.createElement('canvas'); cv.width = cv.height = s * 2; return cv; };
  const ball = mk(), bg = ball.getContext('2d'); bg.scale(2, 2);
  let gr = bg.createRadialGradient(s / 2 - r * 0.35, s / 2 - r * 0.4, r * 0.1, s / 2, s / 2, r);
  gr.addColorStop(0, '#6c5b98'); gr.addColorStop(0.45, '#2a2440'); gr.addColorStop(1, '#0c0916'); bg.fillStyle = gr; bg.beginPath(); bg.arc(s / 2, s / 2, r, 0, TAU); bg.fill();
  const ir = r * 0.62, iris = mk(), ig = iris.getContext('2d'); ig.scale(2, 2);
  ig.fillStyle = '#d9a43a'; ig.beginPath(); ig.arc(s / 2, s / 2, ir * 1.16, 0, TAU); ig.fill();                     // gold bezel
  ig.strokeStyle = '#8a5d14'; ig.lineWidth = 1; ig.stroke();
  gr = ig.createRadialGradient(s / 2, s / 2, ir * 0.15, s / 2, s / 2, ir);
  gr.addColorStop(0, '#f2fffb'); gr.addColorStop(0.35, '#3dffd2'); gr.addColorStop(0.8, '#1aa88c'); gr.addColorStop(1, '#0b5a4c'); ig.fillStyle = gr; ig.beginPath(); ig.arc(s / 2, s / 2, ir, 0, TAU); ig.fill();
  ig.strokeStyle = 'rgba(230,255,248,.55)'; ig.lineWidth = 0.7;
  for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; ig.beginPath(); ig.moveTo(s / 2 + Math.cos(a) * ir * 0.38, s / 2 + Math.sin(a) * ir * 0.38); ig.lineTo(s / 2 + Math.cos(a) * ir * 0.92, s / 2 + Math.sin(a) * ir * 0.92); ig.stroke(); }
  c = { ball, iris, s }; grads.set(key, c); return c;
}

export class Summons2D {
  constructor(r) { this.r = r; this.eyes = new WeakMap(); }

  /** Screen position of the eye of the summon nearest (x, y), for gaze beams. */
  eyeAt(x, y, out) {
    const S = this.r.game.summons; let best = null, bd = 60 * 60;
    if (S) for (const s of S) { const d = (s.x - x) ** 2 + (s.y - y) ** 2; if (d < bd) { bd = d; best = s; } }
    if (!best) return null; out.x = best.x; out.y = best.y - (best.alt || 70) * SUMMON_LIFT; return out;
  }

  /** Ground shadows and the light the Watcher throws on the road (under towers and slimes). */
  drawGround(g) {
    const S = this.r.game.summons; if (!S || !S.length) return;
    for (const s of S) {
      if (s.kind !== 'watcher') continue; const k = this.env(s), r = (s.r || 28) * k;
      g.globalAlpha = 0.28 * k; g.fillStyle = '#05030a'; g.beginPath(); g.ellipse(s.x + 6, s.y + 3, r * 1.1, r * 0.55, 0, 0, TAU); g.fill();
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.25 * k; g.drawImage(glowSprite('#3dffd2'), s.x - r * 2, s.y - r * 2, r * 4, r * 4);
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    }
  }

  env(s) { const max = s.max || 8, life = s.life ?? max, rise = Math.min(1, (max - life) / 0.6), fade = Math.min(1, Math.max(0, life) / 0.6); return Math.max(0.001, Math.min(rise < 1 ? 1 - (1 - rise) ** 3 + Math.sin(rise * Math.PI) * 0.18 : 1, fade)); }

  /** Draw every Watcher (above slimes and towers: it floats). */
  draw(g, time, dt) {
    const S = this.r.game.summons; if (!S || !S.length) return;
    for (const s of S) if (s.kind === 'watcher') this.watcher(g, s, time, dt);
  }

  watcher(g, s, time, dt) {
    let st = this.eyes.get(s); if (!st) { st = { lx: 0, ly: 0, pup: 1, last: 0 }; this.eyes.set(s, st); }
    const k = this.env(s), R = (s.r || 28) / UNIT * 21 * k, ph = s.id || 0, ch = Math.max(0, Math.min(1, s.charge || 0));
    const x = s.x + Math.sin(time * 0.9 + ph) * 1.5, y = s.y - (s.alt || 70) * SUMMON_LIFT + Math.sin(time * 1.7 + ph) * 2;
    // where the iris looks: towards the target (eased), searching about when there is none
    let tx = Math.cos(time * 0.7 + ph) * 0.6, ty = 0.4 + Math.sin(time * 0.5 + ph) * 0.3;
    if (s.target) { const dx = s.target.x - s.x, dy = s.target.y - s.y, d = Math.hypot(dx, dy) || 1; tx = dx / d; ty = dy / d; }
    const e = Math.min(1, dt * 8); st.lx += (tx - st.lx) * e; st.ly += (ty - st.ly) * e;
    if (ch < st.last - 0.3) st.pup = 1.7; st.last = ch; st.pup += ((1 - 0.65 * ch) - st.pup) * Math.min(1, dt * 5);
    // tendrils of light
    g.lineCap = 'round'; g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU + time * 0.35, sx = x + Math.cos(a) * R * 0.35, sy = y + R * 0.4, L = R * (1.3 + 0.35 * (i % 3));
      g.globalAlpha = 0.55 * k; g.strokeStyle = '#3dffd2'; g.lineWidth = R * 0.09;
      g.beginPath(); g.moveTo(sx, sy); g.quadraticCurveTo(sx + Math.cos(a) * R * 0.7 + Math.sin(time * 2 + i) * 4, sy + L * 0.5, sx + Math.cos(a) * R * 0.5, sy + L); g.stroke();
    }
    // charge corona
    g.globalAlpha = (0.25 + 0.45 * ch) * k; const cs = R * (2.4 + 0.8 * ch); g.drawImage(glowSprite('#3dffd2'), x - cs, y - cs, cs * 2, cs * 2);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = k;
    // gyroscope hoops (ellipses turning) with rune tablets
    for (let h = 0; h < 2; h++) {
      const rr = R * (h ? 1.95 : 1.75), sq = 0.35 + 0.25 * Math.sin(time * (h ? -0.45 : 0.6) + h), rot = h ? 0.6 : -0.5;
      g.strokeStyle = '#c79a3c'; g.lineWidth = Math.max(1, R * 0.07); g.beginPath(); g.ellipse(x, y, rr, rr * Math.abs(sq), rot, 0, TAU); g.stroke();
      for (let i = 0; i < 5; i++) {
        const a = i / 5 * TAU + time * (h ? -0.45 : 0.6), px = Math.cos(a) * rr, py = Math.sin(a) * rr * Math.abs(sq), c = Math.cos(rot), sn = Math.sin(rot);
        g.fillStyle = '#2a2440'; g.fillRect(x + px * c - py * sn - R * 0.11, y + px * sn + py * c - R * 0.14, R * 0.22, R * 0.28);
        g.fillStyle = '#21c7a4'; g.fillRect(x + px * c - py * sn - R * 0.04, y + px * sn + py * c - R * 0.08, R * 0.08, R * 0.16);
      }
    }
    // halo of carved plates round the eye
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU + time * 0.55, L = i % 2 ? 0.62 : 0.45, r0 = R * 1.12, ca = Math.cos(a), sa = Math.sin(a);
      g.fillStyle = '#2a2440'; g.strokeStyle = '#f0c24a'; g.lineWidth = Math.max(0.8, R * 0.05);
      g.beginPath(); g.moveTo(x + ca * r0 - sa * R * 0.16, y + sa * r0 + ca * R * 0.16); g.lineTo(x + ca * (r0 + R * L), y + sa * (r0 + R * L)); g.lineTo(x + ca * r0 + sa * R * 0.16, y + sa * r0 - ca * R * 0.16); g.closePath(); g.fill(); g.stroke();
    }
    g.strokeStyle = '#f0c24a'; g.lineWidth = Math.max(1, R * 0.08); g.beginPath(); g.arc(x, y, R * 1.1, 0, TAU); g.stroke();
    // the eye
    const P = eyeParts(R), half = P.s / 2;
    g.drawImage(P.ball, x - half, y - half, P.s, P.s);
    const ix = x + st.lx * R * 0.28, iy = y + st.ly * R * 0.28;
    g.drawImage(P.iris, ix - half, iy - half, P.s, P.s);
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = (0.3 + 0.6 * ch) * k; const gs = R * 0.9; g.drawImage(glowSprite('#3dffd2'), ix - gs, iy - gs, gs * 2, gs * 2);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = k;
    const pr = Math.max(0.6, R * 0.2 * st.pup);
    g.fillStyle = '#05030a'; g.beginPath(); g.arc(ix + st.lx * R * 0.04, iy + st.ly * R * 0.04, pr, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(255,243,194,.9)'; g.lineWidth = 0.8; g.stroke();
    g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(ix - R * 0.2, iy - R * 0.22, R * 0.08, 0, TAU); g.fill();
    // ribbed brows above and below: the almond of the eye
    g.fillStyle = '#1c1730'; g.strokeStyle = '#f0c24a'; g.lineWidth = Math.max(0.8, R * 0.05);
    for (const sgn of [-1, 1]) {
      g.beginPath(); g.moveTo(x - R * 1.05, y + sgn * R * 0.15); g.quadraticCurveTo(x, y + sgn * R * 1.25, x + R * 1.05, y + sgn * R * 0.15);
      g.quadraticCurveTo(x, y + sgn * R * 0.78, x - R * 1.05, y + sgn * R * 0.15); g.fill(); g.stroke();
    }
    g.globalAlpha = 1; g.lineCap = 'butt';
  }
}
