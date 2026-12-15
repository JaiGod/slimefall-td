/**
 * render2d/slimes.js — slimes, minions and their status marks for the Classic 2D view.
 *
 * Every slime type keeps the identity it has in 3D (render3d/enemies.js LOOK): the jelly drop with its eyes, plus the
 * one feature that tells the player what it is — Shellback's armour plates, Crystal's spikes, Mender's bloom, the
 * Gravecaller's hood and crook, the Gasbag's tail fins, a Royal's crown… Bodies are painted once per (type, radius)
 * into a cache at 2× resolution and blitted; what changes every frame (shield bubble, hit flash, stun stars, slow
 * puddle, health bar) is drawn on top with a handful of cheap primitives.
 */
import { TAU, shade } from '../../util.js';

const RS = 2;                                  // cache resolution (pixels per logical unit)
const cache = new Map();
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.ceil(w * RS); c.height = Math.ceil(h * RS); const g = c.getContext('2d'); g.scale(RS, RS); return [c, g]; };
const RAINBOW = ['#ff5252', '#ffb13b', '#ffeb3b', '#69f0ae', '#40c4ff', '#b388ff', '#e040fb'];

/** body proportions per type (3D LOOK sx/sy) */
const SHAPE = { leaper: [0.94, 1.1], dart: [1.4, 0.78], wisp: [1, 0.92], gasbag: [1.16, 1.04], duck: [1.05, 0.86], mossback: [1.06, 0.95], necro: [1, 0.98], hollowmaw: [1.1, 0.92], bulwark: [1.22, 0.82] };

/** Painted body of one slime type at radius r. Returns { c, w, h, ox, oy } (logical size and anchor offset). */
export function slimeBody(type, def, r) {
  const key = type + ':' + r; let s = cache.get(key); if (s) return s;
  const [sx, sy] = SHAPE[type] || [1, 1], pad = r * 0.9 + 6, w = r * 2 * sx + pad * 2, h = r * 2 * sy + pad * 2.2;
  const [c, g] = mk(w, h), cx = w / 2, cy = pad * 1.3 + r * sy;
  const base = def.color === 'rainbow' ? null : type === 'golden' ? '#ffcc00' : def.color;
  const back = () => { if (BACK[type]) BACK[type](g, cx, cy, r, base); };
  back();
  // body: a jelly dome, lit from the front-left (where the 3D sun stands), darker and denser towards the far rim
  const rx = r * sx, ry = r * 0.92 * sy;
  g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, TAU);
  if (base) {
    const gr = g.createRadialGradient(cx - rx * 0.35, cy - ry * 0.45, r * 0.08, cx, cy, r * 1.1);
    gr.addColorStop(0, shade(base, 0.5)); gr.addColorStop(0.45, shade(base, 0.12)); gr.addColorStop(0.85, base); gr.addColorStop(1, shade(base, -0.32)); g.fillStyle = gr;
  } else { const gr = g.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry); RAINBOW.forEach((col, i) => gr.addColorStop(i / (RAINBOW.length - 1), col)); g.fillStyle = gr; }
  g.fill();
  if (type === 'golden') { g.save(); g.clip(); g.globalCompositeOperation = 'lighter'; const gl = g.createLinearGradient(cx - rx, cy - ry, cx + rx * 0.4, cy + ry); gl.addColorStop(0.3, 'rgba(255,255,255,0)'); gl.addColorStop(0.45, 'rgba(255,250,200,.55)'); gl.addColorStop(0.6, 'rgba(255,255,255,0)'); g.fillStyle = gl; g.fillRect(cx - rx, cy - ry, rx * 2, ry * 2); g.restore(); }
  // gel: a denser core shows through, the rim catches sky light
  if (base) { g.save(); g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, TAU); g.clip(); g.fillStyle = shade(base, -0.18); g.globalAlpha = 0.35; g.beginPath(); g.ellipse(cx + rx * 0.15, cy + ry * 0.25, rx * 0.55, ry * 0.45, 0, 0, TAU); g.fill(); g.restore(); }
  g.lineWidth = Math.max(1.2, r * 0.08); g.strokeStyle = base ? shade(base, -0.55) : 'rgba(40,30,60,.7)'; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, TAU); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = Math.max(0.8, r * 0.05); g.beginPath(); g.ellipse(cx, cy, rx * 0.9, ry * 0.88, 0, Math.PI * 0.55, Math.PI * 1.15); g.stroke();
  // specular: one soft window highlight plus a pin-point
  g.fillStyle = 'rgba(255,255,255,.6)'; g.beginPath(); g.ellipse(cx - rx * 0.38, cy - ry * 0.45, r * 0.3, r * 0.15, -0.5, 0, TAU); g.fill();
  g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(cx - rx * 0.55, cy - ry * 0.2, Math.max(0.8, r * 0.06), 0, TAU); g.fill();
  if (FRONT_BODY[type]) FRONT_BODY[type](g, cx, cy, r, base, rx, ry);
  face(g, cx + rx * 0.12, cy - ry * 0.02, r, ANGRY.has(type), type);
  if (FRONT[type]) FRONT[type](g, cx, cy, r, base, rx, ry);
  s = { c, w, h, ox: cx, oy: cy }; cache.set(key, s); return s;
}

const ANGRY = new Set(['bulwark', 'disruptor', 'titan', 'royal', 'colossus', 'hydra', 'chrono', 'abyss', 'necro']);
function face(g, x, y, r, angry, type) {
  if (type === 'duck') return;
  const er = Math.max(1.5, r * 0.19), ex = r * 0.3;
  for (const s of [-1, 1]) {
    g.fillStyle = '#fff'; g.beginPath(); g.ellipse(x + s * ex, y, er, er * 1.22, 0, 0, TAU); g.fill();
    g.fillStyle = type === 'abyss' ? '#b14dff' : '#16161c'; g.beginPath(); g.arc(x + s * ex + er * 0.32, y + er * 0.18, er * 0.56, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(x + s * ex + er * 0.12, y - er * 0.2, er * 0.2, 0, TAU); g.fill();
  }
  g.strokeStyle = '#16161c'; g.lineCap = 'round';
  if (angry) { g.lineWidth = Math.max(1.4, r * 0.09); for (const s of [-1, 1]) { g.beginPath(); g.moveTo(x + s * ex * 1.75, y - er * 1.85); g.lineTo(x + s * ex * 0.35, y - er * 1.05); g.stroke(); } }
  g.lineWidth = Math.max(1, r * 0.065); g.strokeStyle = 'rgba(0,0,0,.6)'; g.beginPath();
  if (angry) { g.moveTo(x - r * 0.2, y + r * 0.4); g.quadraticCurveTo(x, y + r * 0.3, x + r * 0.25, y + r * 0.38); } else g.arc(x, y + r * 0.27, r * 0.15, 0.25, Math.PI - 0.25);
  g.stroke(); g.lineCap = 'butt';
}

// ── features drawn behind the body ──
const BACK = {
  wisp(g, cx, cy, r) {                       // gossamer wings, veined, raised behind the body
    for (const s of [-1, 1]) {
      g.save(); g.translate(cx + s * r * 0.45, cy - r * 0.35); g.rotate(s * -0.55);
      const gr = g.createLinearGradient(0, 0, s * r * 1.5, -r * 0.6); gr.addColorStop(0, 'rgba(235,225,255,.85)'); gr.addColorStop(1, 'rgba(205,180,255,.25)');
      g.fillStyle = gr; g.strokeStyle = 'rgba(150,120,220,.75)'; g.lineWidth = Math.max(0.8, r * 0.05);
      g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(s * r * 0.5, -r * 1.2, s * r * 1.6, -r * 1.0, s * r * 1.45, -r * 0.25); g.bezierCurveTo(s * r * 1.1, r * 0.1, s * r * 0.5, r * 0.15, 0, 0); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(0, 0); g.lineTo(s * r * 1.2, -r * 0.6); g.moveTo(s * r * 0.3, -r * 0.1); g.lineTo(s * r * 0.9, -r * 0.05); g.stroke(); g.restore();
    }
  },
  gasbag(g, cx, cy, r, base) {               // tail planes at the back of the envelope (it flies tail-first away from the gate)
    g.fillStyle = shade(base, -0.25); g.strokeStyle = shade(base, -0.55); g.lineWidth = Math.max(1, r * 0.05);
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(cx - r * 0.7, cy + s * r * 0.1); g.lineTo(cx - r * 1.45, cy + s * r * 0.75); g.lineTo(cx - r * 1.2, cy + s * r * 0.08); g.closePath(); g.fill(); g.stroke(); }
    g.beginPath(); g.moveTo(cx - r * 0.75, cy - r * 0.2); g.lineTo(cx - r * 1.3, cy - r * 0.95); g.lineTo(cx - r * 1.05, cy - r * 0.15); g.closePath(); g.fill(); g.stroke();
  },
  necro(g, cx, cy, r) {                      // crook carried at its side, a caged soul-light at the top
    g.strokeStyle = '#4a3b2a'; g.lineWidth = Math.max(1.4, r * 0.11); g.lineCap = 'round';
    g.beginPath(); g.moveTo(cx - r * 0.95, cy + r * 0.7); g.lineTo(cx - r * 1.05, cy - r * 1.05); g.arc(cx - r * 0.82, cy - r * 1.05, r * 0.23, Math.PI, 0); g.stroke(); g.lineCap = 'butt';
    const gl = g.createRadialGradient(cx - r * 0.6, cy - r * 0.95, 0, cx - r * 0.6, cy - r * 0.95, r * 0.4); gl.addColorStop(0, '#eaffd0'); gl.addColorStop(0.4, '#9dff7a'); gl.addColorStop(1, 'rgba(157,255,122,0)');
    g.fillStyle = gl; g.beginPath(); g.arc(cx - r * 0.6, cy - r * 0.95, r * 0.4, 0, TAU); g.fill();
  },
  hydra(g, cx, cy, r, base) { heads(g, cx, cy, r, base, 3); },
};
function heads(g, cx, cy, r, base, n) {     // Hydra Bloom: leafy necks rising behind the body, each ending in a bud-head
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i - (n - 1) / 2) * 0.75, hx = cx + Math.cos(a) * r * 1.15, hy = cy + Math.sin(a) * r * 1.05 - r * 0.15;
    g.strokeStyle = shade(base, -0.3); g.lineWidth = r * 0.22; g.lineCap = 'round'; g.beginPath(); g.moveTo(cx + Math.cos(a) * r * 0.3, cy - r * 0.1); g.quadraticCurveTo(cx + Math.cos(a) * r * 0.9, cy - r * 0.2, hx, hy); g.stroke();
    const gr = g.createRadialGradient(hx - r * 0.08, hy - r * 0.1, 0, hx, hy, r * 0.3); gr.addColorStop(0, shade(base, 0.45)); gr.addColorStop(1, shade(base, -0.2));
    g.fillStyle = gr; g.beginPath(); g.ellipse(hx, hy, r * 0.3, r * 0.26, a, 0, TAU); g.fill(); g.strokeStyle = shade(base, -0.55); g.lineWidth = 1.2; g.stroke();
    g.fillStyle = '#ff5a8a'; for (const s of [-1, 1]) { g.beginPath(); g.ellipse(hx + Math.cos(a + s * 1.2) * r * 0.24, hy + Math.sin(a + s * 1.2) * r * 0.24, r * 0.12, r * 0.06, a + s, 0, TAU); g.fill(); }
  }
  g.lineCap = 'butt';
}

// ── features over the body, under the face ──
const FRONT_BODY = {
  splitter(g, cx, cy, r) {                   // the seam it will split along, stitched
    g.strokeStyle = 'rgba(15,15,25,.55)'; g.lineWidth = Math.max(1, r * 0.07); g.beginPath(); g.moveTo(cx - r * 0.05, cy - r * 0.9); g.quadraticCurveTo(cx + r * 0.08, cy, cx - r * 0.05, cy + r * 0.88); g.stroke();
    g.strokeStyle = 'rgba(220,220,235,.6)'; g.lineWidth = Math.max(0.8, r * 0.04); for (let k = -3; k <= 3; k++) { const y = cy + k * r * 0.24; g.beginPath(); g.moveTo(cx - r * 0.13, y); g.lineTo(cx + r * 0.1, y + r * 0.04); g.stroke(); }
  },
  dart(g, cx, cy, r) { g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = Math.max(0.8, r * 0.06); for (let k = 0; k < 3; k++) { g.beginPath(); g.moveTo(cx - r * (1.1 + k * 0.05), cy - r * 0.3 + k * r * 0.3); g.lineTo(cx - r * 0.6, cy - r * 0.3 + k * r * 0.3); g.stroke(); } },
  chrono(g, cx, cy, r) {                     // a clock face set into the gel
    g.strokeStyle = 'rgba(230,250,255,.75)'; g.lineWidth = r * 0.05; g.beginPath(); g.arc(cx - r * 0.1, cy + r * 0.2, r * 0.55, 0, TAU); g.stroke();
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU, k = i % 3 ? 0.88 : 0.78; g.beginPath(); g.moveTo(cx - r * 0.1 + Math.cos(a) * r * 0.55 * k, cy + r * 0.2 + Math.sin(a) * r * 0.55 * k); g.lineTo(cx - r * 0.1 + Math.cos(a) * r * 0.55, cy + r * 0.2 + Math.sin(a) * r * 0.55); g.stroke(); }
  },
};

// ── features over the face ──
const FRONT = {
  shell(g, cx, cy, r) {                      // three overlapping arched plates over the back, like a pill-bug
    for (let i = 2; i >= 0; i--) {
      const y = cy - r * (0.42 - i * 0.2), w = r * (0.98 - i * 0.08);
      const gr = g.createLinearGradient(cx, y - r * 0.35, cx, y + r * 0.2); gr.addColorStop(0, '#d7dbe2'); gr.addColorStop(1, '#5e6470');
      g.fillStyle = gr; g.strokeStyle = '#2f333b'; g.lineWidth = Math.max(1, r * 0.06);
      g.beginPath(); g.ellipse(cx - r * 0.05, y, w, r * 0.34, 0, Math.PI, TAU); g.closePath(); g.fill(); g.stroke();
    }
  },
  crystal(g, cx, cy, r) { shards(g, cx, cy, r, '#c9a8ff', 5, 1); },
  frosty(g, cx, cy, r) { shards(g, cx, cy, r, '#bfeaff', 4, 0.7); },
  colossus(g, cx, cy, r) { shards(g, cx, cy, r, '#b79cff', 4, 0.6); horns(g, cx, cy, r); },
  titan(g, cx, cy, r) { horns(g, cx, cy, r); },
  royal(g, cx, cy, r) { crown(g, cx, cy - r * 0.95, r * 0.62, '#f2c230', '#ff4d6d'); },
  abyss(g, cx, cy, r) { crown(g, cx, cy - r * 0.95, r * 0.58, '#3a2a55', '#b14dff', 1.4); },
  prism(g, cx, cy, r) {                      // its lens: an octahedron floating above (self-lit, white)
    const x = cx, y = cy - r * 1.35, s = r * 0.42;
    g.fillStyle = 'rgba(255,255,255,.95)'; g.strokeStyle = 'rgba(120,110,180,.8)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y - s * 1.3); g.lineTo(x + s * 0.7, y); g.lineTo(x, y + s * 1.3); g.lineTo(x - s * 0.7, y); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = 'rgba(180,200,255,.6)'; g.beginPath(); g.moveTo(x, y - s * 1.3); g.lineTo(x + s * 0.7, y); g.lineTo(x, y + s * 1.3); g.closePath(); g.fill();
  },
  healer(g, cx, cy, r) {                     // four broad petals in a cross on the crown: a flower that reads as a medic's plus
    const x = cx - r * 0.05, y = cy - r * 0.72;
    for (let i = 0; i < 4; i++) { g.save(); g.translate(x, y); g.rotate(i * Math.PI / 2); g.fillStyle = '#ffffff'; g.strokeStyle = '#5fbf6a'; g.lineWidth = 1; g.beginPath(); g.ellipse(0, -r * 0.22, r * 0.15, r * 0.24, 0, 0, TAU); g.fill(); g.stroke(); g.restore(); }
    g.fillStyle = '#ffd54f'; g.beginPath(); g.arc(x, y, r * 0.1, 0, TAU); g.fill();
  },
  disruptor(g, cx, cy, r) {                  // coil collar and two prongs ending in charged beads
    g.strokeStyle = '#3a3d44'; g.lineWidth = Math.max(1.2, r * 0.08);
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(cx + s * r * 0.2, cy - r * 0.75); g.lineTo(cx + s * r * 0.45, cy - r * 1.35); g.stroke(); g.fillStyle = '#fff27a'; g.beginPath(); g.arc(cx + s * r * 0.45, cy - r * 1.4, r * 0.13, 0, TAU); g.fill(); }
    g.strokeStyle = '#c47a3a'; g.lineWidth = Math.max(1, r * 0.06); for (let k = 0; k < 3; k++) { g.beginPath(); g.ellipse(cx, cy - r * (0.78 + k * 0.08), r * 0.32, r * 0.08, 0, 0, TAU); g.stroke(); }
  },
  ember(g, cx, cy, r) {                      // a teardrop of flame leaning back from the crown
    const x = cx - r * 0.15, y = cy - r * 0.75, gr = g.createLinearGradient(x, y + r * 0.2, x - r * 0.3, y - r * 1.1);
    gr.addColorStop(0, '#ffe066'); gr.addColorStop(0.5, '#ff8a2a'); gr.addColorStop(1, 'rgba(255,70,20,0)'); g.fillStyle = gr;
    g.beginPath(); g.moveTo(x - r * 0.35, y + r * 0.15); g.quadraticCurveTo(x - r * 0.45, y - r * 0.6, x - r * 0.55, y - r * 1.05); g.quadraticCurveTo(x + r * 0.15, y - r * 0.5, x + r * 0.35, y + r * 0.1); g.closePath(); g.fill();
  },
  mossback(g, cx, cy, r) {                   // a moss cap over the crown with toadstools rooted in it
    g.fillStyle = '#4f7a2c'; g.beginPath(); g.ellipse(cx - r * 0.05, cy - r * 0.55, r * 0.85, r * 0.42, 0, Math.PI, TAU); g.closePath(); g.fill();
    g.fillStyle = '#6e9c3c'; for (let i = 0; i < 7; i++) { g.beginPath(); g.arc(cx - r * 0.75 + i * r * 0.24, cy - r * 0.6 - Math.sin(i) * r * 0.08, r * 0.14, 0, TAU); g.fill(); }
    for (const [dx, s] of [[-0.4, 0.22], [0.05, 0.3], [0.45, 0.18]]) {
      const x = cx + dx * r, y = cy - r * 0.9 - s * r * 0.6; g.fillStyle = '#f3ead8'; g.fillRect(x - s * r * 0.18, y, s * r * 0.36, s * r * 1.1);
      g.fillStyle = '#d23a42'; g.beginPath(); g.ellipse(x, y, s * r, s * r * 0.55, 0, Math.PI, TAU); g.closePath(); g.fill();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(x - s * r * 0.35, y - s * r * 0.25, s * r * 0.12, 0, TAU); g.arc(x + s * r * 0.3, y - s * r * 0.3, s * r * 0.1, 0, TAU); g.fill();
    }
  },
  hollowmaw(g, cx, cy, r) {                  // a wide black maw across its front, ringed with pale fangs, two violet eyes above
    g.fillStyle = '#07030c'; g.beginPath(); g.ellipse(cx + r * 0.05, cy + r * 0.25, r * 0.66, r * 0.36, 0, 0, TAU); g.fill();
    g.fillStyle = '#efe4c8';
    for (let i = 0; i < 5; i++) { const x = cx - r * 0.45 + i * r * 0.25; g.beginPath(); g.moveTo(x - r * 0.07, cy + r * 0.0); g.lineTo(x + r * 0.07, cy + r * 0.0); g.lineTo(x, cy + r * 0.2); g.closePath(); g.fill(); }
    for (let i = 0; i < 4; i++) { const x = cx - r * 0.33 + i * r * 0.25; g.beginPath(); g.moveTo(x - r * 0.06, cy + r * 0.52); g.lineTo(x + r * 0.06, cy + r * 0.52); g.lineTo(x, cy + r * 0.34); g.closePath(); g.fill(); }
    g.fillStyle = '#c77dff'; for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * r * 0.3, cy - r * 0.35, r * 0.1, 0, TAU); g.fill(); }
  },
  bulwark(g, cx, cy, r) {                    // iron-banded shield plates over the back and a riveted brow band
    for (let i = 2; i >= 0; i--) {
      const y = cy - r * (0.5 - i * 0.22), w = r * (1.02 - i * 0.06);
      g.fillStyle = i % 2 ? '#7f8792' : '#9aa3b0'; g.strokeStyle = '#2b2f38'; g.lineWidth = Math.max(1, r * 0.07);
      g.beginPath(); g.rect(cx - w, y - r * 0.2, w * 2, r * 0.3); g.fill(); g.stroke();
    }
    g.fillStyle = '#c79a3c'; for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * r * 0.75, cy - r * 0.4, r * 0.08, 0, TAU); g.fill(); }
  },
  necro(g, cx, cy, r) {                      // cowl drawn over the crown and back, open at the face
    g.fillStyle = '#2b2238'; g.strokeStyle = '#120d1a'; g.lineWidth = Math.max(1, r * 0.06);
    g.beginPath(); g.moveTo(cx - r * 0.98, cy + r * 0.15); g.quadraticCurveTo(cx - r * 1.05, cy - r * 1.05, cx - r * 0.2, cy - r * 1.2); g.quadraticCurveTo(cx - r * 0.6, cy - r * 1.5, cx - r * 0.9, cy - r * 1.55);
    g.quadraticCurveTo(cx + r * 0.6, cy - r * 1.3, cx + r * 0.95, cy - r * 0.2); g.quadraticCurveTo(cx + r * 0.7, cy - r * 0.55, cx + r * 0.15, cy - r * 0.6); g.quadraticCurveTo(cx - r * 0.55, cy - r * 0.55, cx - r * 0.98, cy + r * 0.15); g.fill(); g.stroke();
  },
  gasbag(g, cx, cy, r) {                     // envelope seams and a rigging band
    g.strokeStyle = 'rgba(80,40,30,.35)'; g.lineWidth = Math.max(1, r * 0.04); for (const k of [-0.45, 0, 0.45]) { g.beginPath(); g.ellipse(cx, cy, r * 1.16 * Math.cos(k * 1.4) , r * 0.92, 0, -Math.PI * 0.5, Math.PI * 0.5, k < 0); g.stroke(); }
    g.strokeStyle = '#5a3a2a'; g.lineWidth = Math.max(1.4, r * 0.07); g.beginPath(); g.ellipse(cx, cy + r * 0.5, r * 0.95, r * 0.22, 0, 0, Math.PI); g.stroke();
  },
  dart(g, cx, cy, r) { g.fillStyle = '#ffd0c4'; g.strokeStyle = '#9a2a1a'; g.lineWidth = 1; g.beginPath(); g.moveTo(cx - r * 0.5, cy - r * 0.62); g.lineTo(cx - r * 1.15, cy - r * 1.15); g.lineTo(cx + r * 0.25, cy - r * 0.72); g.closePath(); g.fill(); g.stroke(); },
  duck(g, cx, cy, r) {                       // the secret Rubber Duck: head, bill, a tail flick
    g.fillStyle = '#ffe14d'; g.strokeStyle = '#b8901a'; g.lineWidth = 1.2;
    g.beginPath(); g.arc(cx + r * 0.45, cy - r * 0.6, r * 0.48, 0, TAU); g.fill(); g.stroke();
    g.fillStyle = '#ff8c1a'; g.beginPath(); g.ellipse(cx + r * 0.98, cy - r * 0.5, r * 0.32, r * 0.13, 0.1, 0, TAU); g.fill();
    g.fillStyle = '#16161c'; g.beginPath(); g.arc(cx + r * 0.6, cy - r * 0.72, r * 0.09, 0, TAU); g.fill();
    g.fillStyle = '#ffe14d'; g.beginPath(); g.moveTo(cx - r * 0.85, cy - r * 0.15); g.lineTo(cx - r * 1.25, cy - r * 0.55); g.lineTo(cx - r * 0.7, cy - r * 0.4); g.fill();
  },
  chrono(g, cx, cy, r) {                     // an hourglass riding on its crown
    const x = cx, y = cy - r * 1.15, s = r * 0.3;
    g.fillStyle = '#c9a227'; g.fillRect(x - s, y - s * 1.6, s * 2, s * 0.25); g.fillRect(x - s, y + s * 1.35, s * 2, s * 0.25);
    g.fillStyle = 'rgba(220,245,255,.85)'; g.beginPath(); g.moveTo(x - s * 0.8, y - s * 1.35); g.lineTo(x + s * 0.8, y - s * 1.35); g.lineTo(x + s * 0.1, y); g.lineTo(x + s * 0.8, y + s * 1.35); g.lineTo(x - s * 0.8, y + s * 1.35); g.lineTo(x - s * 0.1, y); g.closePath(); g.fill();
    g.fillStyle = '#ffd166'; g.beginPath(); g.moveTo(x - s * 0.55, y + s * 1.3); g.lineTo(x + s * 0.55, y + s * 1.3); g.lineTo(x, y + s * 0.55); g.fill();
  },
};
function shards(g, cx, cy, r, col, n, k) {   // a cluster of five-sided spikes leaning out of the back; tips lighter than the roots
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i - (n - 1) / 2) * 0.5, x = cx - r * 0.1 + Math.cos(a) * r * 0.45, y = cy - r * 0.3 + Math.sin(a) * r * 0.45, L = r * (0.55 + (i % 2) * 0.25) * k, w = r * 0.16 * k;
    const tx = x + Math.cos(a) * L, ty = y + Math.sin(a) * L, px = -Math.sin(a) * w, py = Math.cos(a) * w;
    const gr = g.createLinearGradient(x, y, tx, ty); gr.addColorStop(0, shade(col, -0.25)); gr.addColorStop(1, shade(col, 0.45));
    g.fillStyle = gr; g.strokeStyle = shade(col, -0.5); g.lineWidth = 1;
    g.beginPath(); g.moveTo(x - px, y - py); g.lineTo(x + Math.cos(a) * L * 0.75 - px * 0.9, y + Math.sin(a) * L * 0.75 - py * 0.9); g.lineTo(tx, ty); g.lineTo(x + Math.cos(a) * L * 0.75 + px * 0.9, y + Math.sin(a) * L * 0.75 + py * 0.9); g.lineTo(x + px, y + py); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.6)'; g.beginPath(); g.moveTo(x, y); g.lineTo(tx, ty); g.stroke();
  }
}
function horns(g, cx, cy, r) {               // two blunt, forward-curving horns of bone
  for (const s of [-1, 1]) {
    const x = cx + s * r * 0.5, y = cy - r * 0.7, gr = g.createLinearGradient(x, y, x + s * r * 0.4, y - r * 0.6); gr.addColorStop(0, '#cdbb98'); gr.addColorStop(1, '#fff6e0');
    g.fillStyle = gr; g.strokeStyle = '#6b5a3a'; g.lineWidth = Math.max(1, r * 0.04);
    g.beginPath(); g.moveTo(x - s * r * 0.15, y + r * 0.05); g.quadraticCurveTo(x + s * r * 0.15, y - r * 0.7, x + s * r * 0.55, y - r * 0.55); g.quadraticCurveTo(x + s * r * 0.2, y - r * 0.35, x + s * r * 0.18, y + r * 0.1); g.closePath(); g.fill(); g.stroke();
  }
}
function crown(g, x, y, s, metal, gem, spike = 1) {   // band, five points with beads, gems in the band
  const gr = g.createLinearGradient(x, y - s, x, y + s * 0.4); gr.addColorStop(0, shade(metal, 0.4)); gr.addColorStop(1, shade(metal, -0.25));
  g.fillStyle = gr; g.strokeStyle = shade(metal, -0.6); g.lineWidth = Math.max(1, s * 0.07);
  g.beginPath(); g.moveTo(x - s, y + s * 0.35); g.lineTo(x - s, y - s * 0.1);
  for (let i = 0; i < 5; i++) { const px = x - s + (i + 0.5) * (s * 2 / 5); g.lineTo(px - s * 0.12, y - s * 0.1); g.lineTo(px, y - s * 0.75 * spike); g.lineTo(px + s * 0.12, y - s * 0.1); }
  g.lineTo(x + s, y - s * 0.1); g.lineTo(x + s, y + s * 0.35); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = gem; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(x - s * 0.55 + i * s * 0.55, y + s * 0.12, s * 0.12, 0, TAU); g.fill(); }
  g.fillStyle = shade(metal, 0.5); for (let i = 0; i < 5; i++) { const px = x - s + (i + 0.5) * (s * 2 / 5); g.beginPath(); g.arc(px, y - s * 0.75 * spike, s * 0.08, 0, TAU); g.fill(); }
}

/** Soft ground shadow (one shared image, scaled). */
let shadowImg = null;
export function blobShadow() {
  if (!shadowImg) {
    shadowImg = document.createElement('canvas'); shadowImg.width = shadowImg.height = 64; const g = shadowImg.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 4, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,.55)'); gr.addColorStop(0.6, 'rgba(0,0,0,.3)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  }
  return shadowImg;
}

/** Clockwork golem (the Workshop's and Golden Factory's minions; heroes' shield-bearers): a riveted brass walker. */
export function minionBody(kind, r) {
  const key = 'minion:' + kind + ':' + r; let s = cache.get(key); if (s) return s;
  const w = r * 3, h = r * 3.4, [c, g] = mk(w, h), cx = w / 2, cy = h * 0.58;
  const metal = kind === '🛡️' ? '#9aa3b0' : kind === '🦾' ? '#e8b730' : '#c98a3a';
  // legs
  g.fillStyle = shade(metal, -0.45); for (const sx of [-1, 1]) g.fillRect(cx + sx * r * 0.35 - r * 0.15, cy + r * 0.3, r * 0.3, r * 0.55);
  // body: a riveted boiler drum
  const gr = g.createLinearGradient(cx - r, cy, cx + r, cy); gr.addColorStop(0, shade(metal, 0.35)); gr.addColorStop(0.6, metal); gr.addColorStop(1, shade(metal, -0.4));
  g.fillStyle = gr; g.strokeStyle = shade(metal, -0.6); g.lineWidth = 1.2; g.beginPath(); g.roundRect(cx - r * 0.75, cy - r * 0.55, r * 1.5, r * 1.0, r * 0.3); g.fill(); g.stroke();
  g.fillStyle = shade(metal, -0.5); for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(cx - r * 0.55 + i * r * 0.27, cy + r * 0.32, r * 0.05, 0, TAU); g.fill(); }
  // head with a lit visor
  g.fillStyle = shade(metal, 0.1); g.beginPath(); g.roundRect(cx - r * 0.42, cy - r * 1.15, r * 0.84, r * 0.6, r * 0.18); g.fill(); g.stroke();
  g.fillStyle = '#7fe8ff'; g.fillRect(cx - r * 0.3, cy - r * 0.95, r * 0.6, r * 0.15);
  // arms (a shield for the hero's bearers)
  if (kind === '🛡️') { g.fillStyle = '#3b6ea8'; g.strokeStyle = '#c9a227'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(cx + r * 0.6, cy - r * 0.6); g.lineTo(cx + r * 1.2, cy - r * 0.5); g.lineTo(cx + r * 1.15, cy + r * 0.2); g.lineTo(cx + r * 0.88, cy + r * 0.5); g.lineTo(cx + r * 0.62, cy + r * 0.2); g.closePath(); g.fill(); g.stroke(); }
  else { g.fillStyle = shade(metal, -0.3); for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(cx + sx * r * 0.95, cy - r * 0.1, r * 0.22, r * 0.4, sx * 0.3, 0, TAU); g.fill(); g.stroke(); } }
  // a wind-up key on its back
  g.strokeStyle = shade(metal, -0.55); g.lineWidth = 1.4; g.beginPath(); g.moveTo(cx - r * 0.75, cy - r * 0.1); g.lineTo(cx - r * 1.1, cy - r * 0.1); g.stroke(); g.beginPath(); g.ellipse(cx - r * 1.2, cy - r * 0.1, r * 0.12, r * 0.25, 0, 0, TAU); g.stroke();
  s = { c, w, h, ox: cx, oy: cy }; cache.set(key, s); return s;
}

export const SLIME_RS = RS;
