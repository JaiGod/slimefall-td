/**
 * env/ground.js — paints the play field (and the tile the surrounding terrain is textured with).
 *
 * The 2D painter (render.js paintMap) stays the source of truth for WHERE things are: roads are stroked along
 * `game.paths` with the same PATH_W and the same theme colours, so 2D and 3D agree. This painter works at 2× the
 * logical resolution and adds what a top-down 3D view needs to read as ground instead of a flat fill:
 *   • a tileable base (TILE units square) shared with the terrain, so the field edge has no seam
 *   • road construction: darkened verge, kerb, sunken bed with a cast shadow on the sun side, ruts / planks / slabs
 *   • contact shading under scenery and paved pads under portals and gates
 *   • optional emissive layer (glowing kerbs, grid lines, lava cracks) for the dark themes
 *   • a height layer used as a bump map (sunken road, raised kerb)
 */
import { W, H, PATH_W } from '../../../config.js';
import { mulberry32, hashStr, TAU, shade } from '../../../util.js';
import { canvas } from './util.js';

export const TILE = 480;          // world units covered by one repeat of the base tile (12 grid cells)
const TP = TILE * 2;              // tile size in pixels (2 px per unit)

// ───────────────────────── helpers ─────────────────────────
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };

/** Run `fn` at every wrapped copy of (x, y) that can touch the tile, so drawing tiles seamlessly. */
function wrapped(g, x, y, r, fn) {
  for (let ox = -TP; ox <= TP; ox += TP) for (let oy = -TP; oy <= TP; oy += TP) {
    if (x + ox + r < 0 || x + ox - r > TP || y + oy + r < 0 || y + oy - r > TP) continue;
    g.save(); g.translate(x + ox, y + oy); fn(); g.restore();
  }
}
function blotches(g, rng, n, cols, alpha, rMin = 40, rMax = 130) {
  for (let i = 0; i < n; i++) {
    const x = rng() * TP, y = rng() * TP, rx = rMin + rng() * (rMax - rMin), ry = rx * (0.45 + rng() * 0.4), rot = rng() * 3.14, c = cols[i % cols.length];
    g.fillStyle = c; g.globalAlpha = alpha;
    wrapped(g, x, y, rx, () => { g.beginPath(); g.ellipse(0, 0, rx, ry, rot, 0, TAU); g.fill(); });
  }
  g.globalAlpha = 1;
}
function strokes(g, rng, n, cols, alpha, len, width, angle = null, spread = 0.5) {
  g.lineCap = 'round';
  for (const c of cols) {
    g.strokeStyle = c; g.globalAlpha = alpha; g.lineWidth = width; g.beginPath();
    for (let i = 0; i < n / cols.length; i++) {
      const x = rng() * TP, y = rng() * TP, a = angle == null ? rng() * TAU : angle + (rng() - 0.5) * spread, l = len * (0.6 + rng() * 0.8);
      for (let ox = -TP; ox <= TP; ox += TP) for (let oy = -TP; oy <= TP; oy += TP) {
        if (x + ox < -l || x + ox > TP + l || y + oy < -l || y + oy > TP + l) continue;
        g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
      }
    }
    g.stroke();
  }
  g.globalAlpha = 1;
}
function dots(g, rng, n, cols, alpha, rMin, rMax) {
  for (let i = 0; i < n; i++) {
    const x = rng() * TP, y = rng() * TP, r = rMin + rng() * (rMax - rMin);
    g.fillStyle = cols[i % cols.length]; g.globalAlpha = alpha * (0.5 + rng() * 0.5);
    wrapped(g, x, y, r, () => { g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); });
  }
  g.globalAlpha = 1;
}
function cracks(g, rng, n, colr, alpha, width = 1.6, seg = 26) {
  g.strokeStyle = colr; g.globalAlpha = alpha; g.lineWidth = width; g.lineCap = 'round'; g.lineJoin = 'round';
  for (let i = 0; i < n; i++) {
    let x = rng() * TP, y = rng() * TP, a = rng() * TAU; const pts = [[0, 0]];
    for (let k = 0, m = 3 + Math.floor(rng() * 5); k < m; k++) { a += (rng() - 0.5) * 1.3; pts.push([pts[k][0] + Math.cos(a) * seg * (0.5 + rng()), pts[k][1] + Math.sin(a) * seg * (0.5 + rng())]); }
    wrapped(g, x, y, seg * 8, () => { g.beginPath(); pts.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py))); g.stroke(); });
  }
  g.globalAlpha = 1;
}

// ───────────────────────── base tiles (one per surface recipe) ─────────────────────────
const SURFACES = {
  grass(g, rng, th) {
    blotches(g, rng, 70, [th.grass2, shade(th.grass, 0.07), shade(th.grass, -0.06)], 0.36);
    blotches(g, rng, 26, [shade(th.grass, 0.12), shade(th.grass2, -0.1)], 0.16, 12, 40);
    strokes(g, rng, 5200, [shade(th.grass, -0.16), shade(th.grass, 0.14), shade(th.grass2, -0.22)], 0.3, 6, 1.4, -1.45, 0.9);   // blades lean with the wind
    dots(g, rng, 140, [shade(th.grass, 0.25)], 0.3, 1, 2.2);
  },
  deadgrass(g, rng, th) {
    blotches(g, rng, 70, [th.grass2, shade(th.grass, 0.06), shade(th.grass, -0.12)], 0.4);
    blotches(g, rng, 24, ['#3d3a24', '#1f2a1f'], 0.2, 14, 50);
    strokes(g, rng, 3600, [shade(th.grass, -0.22), shade(th.grass, 0.16), '#5a5a34'], 0.3, 6, 1.4, -1.3, 1.2);
    dots(g, rng, 90, ['#8a5a22', '#6a3f1a', '#a8742a'], 0.55, 1.6, 3.2);        // fallen leaves
  },
  mud(g, rng, th) {
    blotches(g, rng, 60, [th.grass2, shade(th.grass, 0.07), shade(th.grass, -0.08)], 0.38);
    for (let i = 0; i < 9; i++) {                                               // standing water between the tussocks
      const x = rng() * TP, y = rng() * TP, rx = 26 + rng() * 60, ry = rx * (0.4 + rng() * 0.3), rot = rng() * 3;
      wrapped(g, x, y, rx + 6, () => {
        g.fillStyle = '#4a5a30'; g.globalAlpha = 0.3; g.beginPath(); g.ellipse(0, 0, rx + 5, ry + 5, rot, 0, TAU); g.fill();
        g.fillStyle = '#3a5440'; g.globalAlpha = 0.45; g.beginPath(); g.ellipse(0, 0, rx, ry, rot, 0, TAU); g.fill();
        g.strokeStyle = '#9fc4a0'; g.globalAlpha = 0.25; g.lineWidth = 1.5; g.beginPath(); g.ellipse(-rx * 0.15, -ry * 0.2, rx * 0.5, ry * 0.4, rot, 3.4, 5.2); g.stroke();
      });
    }
    g.globalAlpha = 1;
    strokes(g, rng, 3800, [shade(th.grass, -0.18), shade(th.grass, 0.14), '#6f8a3a'], 0.3, 7, 1.5, -1.5, 0.8);
  },
  sand(g, rng, th) {
    const dry = th.water ? shade(th.grass, -0.07) : th.grass2;                  // beach: grass2 is the sea colour, not sand
    blotches(g, rng, 60, [dry, shade(th.grass, 0.06), shade(th.grass, -0.05)], 0.34);
    g.lineCap = 'round';                                                        // wind ripples: families of parallel wavy lines
    for (let i = 0; i < 46; i++) {
      const x = rng() * TP, y = rng() * TP, L = 70 + rng() * 130, n = 3 + Math.floor(rng() * 4), a = -0.25 + (rng() - 0.5) * 0.3;
      wrapped(g, x, y, L, () => {
        g.rotate(a);
        for (let k = 0; k < n; k++) {
          g.strokeStyle = k % 2 ? shade(th.grass, 0.1) : shade(th.grass, -0.13); g.globalAlpha = 0.3; g.lineWidth = 1.8;
          g.beginPath(); for (let t = 0; t <= 1.001; t += 0.1) { const px = (t - 0.5) * L, py = k * 6 + Math.sin(t * 9 + k) * 2.2; t ? g.lineTo(px, py) : g.moveTo(px, py); } g.stroke();
        }
      });
    }
    g.globalAlpha = 1;
    dots(g, rng, 900, [shade(th.grass, -0.2), shade(th.grass, 0.14)], 0.32, 0.6, 1.5);
  },
  snow(g, rng, th) {
    blotches(g, rng, 60, [th.grass2, '#ffffff', shade(th.grass2, -0.05)], 0.4);
    g.lineCap = 'round';                                                        // drift crests, lit on top and shaded below
    for (let i = 0; i < 30; i++) {
      const x = rng() * TP, y = rng() * TP, L = 80 + rng() * 150, a = -0.2 + (rng() - 0.5) * 0.4, bend = 14 + rng() * 22;
      wrapped(g, x, y, L, () => {
        g.rotate(a);
        g.strokeStyle = '#a9c4dc'; g.globalAlpha = 0.3; g.lineWidth = 4; g.beginPath(); g.moveTo(-L / 2, 3); g.quadraticCurveTo(0, -bend + 3, L / 2, 3); g.stroke();
        g.strokeStyle = '#ffffff'; g.globalAlpha = 0.75; g.lineWidth = 2.4; g.beginPath(); g.moveTo(-L / 2, 0); g.quadraticCurveTo(0, -bend, L / 2, 0); g.stroke();
      });
    }
    g.globalAlpha = 1;
    dots(g, rng, 500, ['#ffffff'], 0.8, 0.6, 1.3);
    dots(g, rng, 200, ['#b4cbe0'], 0.4, 0.8, 1.8);
  },
  stone(g, rng, th) {
    blotches(g, rng, 70, [th.grass2, shade(th.grass, 0.08), shade(th.grass, -0.08)], 0.4, 30, 110);
    cracks(g, rng, 60, shade(th.grass, -0.35), 0.5, 1.8, 30);
    cracks(g, rng, 30, shade(th.grass, 0.2), 0.22, 1.2, 22);
    dots(g, rng, 200, [shade(th.grass, 0.1), shade(th.grass, -0.25)], 0.3, 1.2, 4);
  },
  basalt(g, rng, th) {
    blotches(g, rng, 70, [th.grass2, shade(th.grass, 0.07), shade(th.grass, -0.1)], 0.42, 30, 110);
    cracks(g, rng, 80, '#170c0a', 0.6, 2, 32);
    dots(g, rng, 420, ['#7a5a50', '#2a1a16'], 0.35, 0.8, 2.6);                  // ash and cinders
  },
  cloudstone(g, rng, th) {
    blotches(g, rng, 50, [th.grass2, shade(th.grass, -0.08), '#d6efff'], 0.36, 50, 150);
    for (let i = 0; i < 40; i++) {                                              // cumulus cells: a bright cap with a blue-grey underside
      const x = rng() * TP, y = rng() * TP, r = 24 + rng() * 44;
      wrapped(g, x, y, r + 6, () => {
        g.fillStyle = 'rgba(110,160,210,.22)'; g.beginPath(); g.arc(3, 5, r, 0, TAU); g.fill();
        const gr = g.createRadialGradient(-r * 0.2, -r * 0.25, 0, 0, 0, r); gr.addColorStop(0, 'rgba(255,255,255,.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill();
      });
    }
    cracks(g, rng, 22, '#7fa8d0', 0.3, 1.2, 40);
  },
  frosting(g, rng, th) {
    blotches(g, rng, 56, [th.grass2, '#ffe0f2', shade(th.grass, -0.04)], 0.4, 40, 120);
    g.lineCap = 'round';                                                        // piped icing swirls
    for (let i = 0; i < 26; i++) {
      const x = rng() * TP, y = rng() * TP, r = 16 + rng() * 26;
      wrapped(g, x, y, r + 4, () => { g.strokeStyle = '#fff2fa'; g.globalAlpha = 0.5; g.lineWidth = 3; g.beginPath(); for (let t = 0; t < 9; t += 0.3) { const rr = r * t / 9; t ? g.lineTo(Math.cos(t) * rr, Math.sin(t) * rr) : g.moveTo(0, 0); } g.stroke(); });
    }
    g.globalAlpha = 1;
    strokes(g, rng, 520, ['#ff6fae', '#7ad0ff', '#ffe066', '#9be07a', '#ffffff'], 0.85, 5, 2.2);    // sprinkles
  },
  grid(g, rng, th) {
    blotches(g, rng, 40, [th.grass2, shade(th.grass, 0.08)], 0.5, 50, 140);
    g.strokeStyle = 'rgba(0,229,255,.2)'; g.lineWidth = 1.6; g.beginPath();     // 40-unit cells, same lattice the maps are authored on
    for (let i = 0; i <= TP; i += 80) { g.moveTo(i, 0); g.lineTo(i, TP); g.moveTo(0, i); g.lineTo(TP, i); }
    g.stroke();
    g.fillStyle = 'rgba(0,229,255,.28)'; for (let i = 0; i < TP; i += 80) for (let j = 0; j < TP; j += 80) g.fillRect(i - 2.5, j - 2.5, 5, 5);    // solder points at the crossings
  },
  facet(g, rng, th) {
    blotches(g, rng, 60, [th.grass2, shade(th.grass, 0.08), shade(th.grass, -0.1)], 0.42, 30, 110);
    for (let i = 0; i < 90; i++) {                                              // cleaved crystal plates
      const x = rng() * TP, y = rng() * TP, r = 18 + rng() * 44, a0 = rng() * TAU, n = 3 + Math.floor(rng() * 3);
      wrapped(g, x, y, r, () => { g.fillStyle = i % 2 ? '#8f8fe0' : '#16183a'; g.globalAlpha = 0.14; g.beginPath(); for (let k = 0; k < n; k++) { const a = a0 + k / n * TAU, rr = r * (0.6 + ((k * 7 + i) % 5) * 0.1); k ? g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : g.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); } g.closePath(); g.fill(); });
    }
    g.globalAlpha = 1;
    cracks(g, rng, 40, '#c4b5fd', 0.22, 1.2, 26);
    dots(g, rng, 160, ['#e6dcff'], 0.6, 0.7, 1.6);
  },
  voidstone(g, rng, th) {
    blotches(g, rng, 70, [th.grass2, shade(th.grass, 0.1), '#0e071c'], 0.45, 30, 110);
    cracks(g, rng, 70, '#07030f', 0.7, 2.2, 30);
    cracks(g, rng, 26, '#7a3fd0', 0.3, 1.3, 24);
    dots(g, rng, 200, ['#5a3a9a'], 0.4, 0.7, 1.8);
  },
  wood(g, rng, th) {
    const PL = 120;                                                             // plank width in tile px (60 units)
    for (let p = 0; p < TP / PL; p++) {
      const y0 = p * PL; g.fillStyle = shade(th.grass, (rng() - 0.5) * 0.12); g.fillRect(0, y0, TP, PL);
      for (let k = 0; k < 16; k++) {                                            // grain: whole-period sine so it wraps in x
        const y = y0 + 4 + rng() * (PL - 8), amp = 1 + rng() * 3, per = 1 + Math.floor(rng() * 3), ph = rng() * TAU;
        g.strokeStyle = k % 3 ? shade(th.grass, -0.16) : shade(th.grass, 0.1); g.globalAlpha = 0.3; g.lineWidth = 1 + rng() * 1.4;
        g.beginPath(); for (let x = 0; x <= TP; x += 16) { const py = y + Math.sin((x / TP) * TAU * per + ph) * amp; x ? g.lineTo(x, py) : g.moveTo(x, py); } g.stroke();
      }
      g.globalAlpha = 0.6; g.fillStyle = shade(th.grass, -0.4); g.fillRect(0, y0, TP, 2.2);
      g.globalAlpha = 0.25; g.fillStyle = '#fff2dc'; g.fillRect(0, y0 + 2.2, TP, 1.4);
      const bx = rng() * TP; g.globalAlpha = 0.5; g.fillStyle = shade(th.grass, -0.4); g.fillRect(bx, y0, 2, PL);       // butt joint
    }
    g.globalAlpha = 1;
  },
};

/** Tileable base texture for a theme (TP × TP px). */
export function paintTile(th, env, seed) {
  const c = canvas(TP, TP), g = c.getContext('2d'), rng = mulberry32(seed);
  g.fillStyle = th.grass; g.fillRect(0, 0, TP, TP);
  (SURFACES[env.surface] || SURFACES.grass)(g, rng, th);
  return c;
}

// ───────────────────────── field ─────────────────────────
function pathLine(g, game) {
  g.beginPath();
  for (const p of game.paths) p.pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
}
function stroke(g, game, w, style, dash, cap = 'round') {
  pathLine(g, game); g.lineWidth = w; g.strokeStyle = style; g.lineJoin = 'round'; g.lineCap = cap; g.setLineDash(dash || []); g.stroke(); g.setLineDash([]);
}
const onRoad = (game, x, y, pad) => game.paths.some((p) => p.distTo2(x, y) < (PATH_W / 2 + pad) ** 2);

/**
 * Paint everything for one map.
 * @param ends  [{ x, y, a, kind: 'portal' | 'gate' }] set pieces that get a paved pad
 * @returns { map, emissive (or null), bump, tile } canvases
 */
export function paintGround(game, th, env, S, ends) {
  const seed = hashStr('ground:' + game.map.id), rng = mulberry32(seed);
  const tile = paintTile(th, env, hashStr('tile:' + game.map.theme));
  const c = canvas(W * S, H * S), g = c.getContext('2d');
  const pat = g.createPattern(tile, 'repeat'); pat.setTransform(new DOMMatrix().scale(S / 2));
  g.fillStyle = pat; g.fillRect(0, 0, c.width, c.height);
  g.scale(S, S);
  const tmp = canvas(W * S, H * S), t = tmp.getContext('2d'); t.scale(S, S);
  /** Paint `fn` on a scratch layer, keep only what falls on the road (width w), then composite onto the field. */
  const onRoadLayer = (w, alpha, fn) => {
    t.save(); t.setTransform(1, 0, 0, 1, 0, 0); t.clearRect(0, 0, tmp.width, tmp.height); t.restore();
    t.globalCompositeOperation = 'source-over'; t.globalAlpha = 1; fn(t);
    t.globalAlpha = 1; t.globalCompositeOperation = 'destination-in'; stroke(t, game, w, '#000'); t.globalCompositeOperation = 'source-over';
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = alpha; g.drawImage(tmp, 0, 0); g.restore();
  };
  const fieldRect = (x) => { x.fillRect(-4, -4, W + 8, H + 8); };

  // ── large-scale variation that must not touch the border (the terrain continues the plain tile there) ──
  const dark = env.dark;
  for (let i = 0; i < 16; i++) {
    const r = 90 + rng() * 170, x = r + 30 + rng() * (W - 2 * r - 60), y = r * 0.6 + 30 + rng() * (H - 1.2 * r - 60);
    const gr = g.createRadialGradient(x, y, 0, x, y, r); const cc = i % 2 ? shade(th.grass, dark ? 0.1 : 0.09) : shade(th.grass, -0.1);
    gr.addColorStop(0, rgba(cc, 0.3)); gr.addColorStop(1, rgba(cc, 0));
    g.save(); g.translate(x, y); g.scale(1, 0.6); g.translate(-x, -y); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); g.restore();
  }
  FIELD[env.surface]?.(g, rng, th, game);

  // ── contact shading under scenery (so props sit in the ground instead of on it) ──
  for (const d of game.decor) {
    const r = d.size * (d.big ? 0.78 : 0.62), gr = g.createRadialGradient(d.x, d.y, r * 0.2, d.x, d.y, r);
    gr.addColorStop(0, `rgba(0,0,0,${dark ? 0.34 : 0.26})`); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(d.x - r, d.y - r, 2 * r, 2 * r);
  }

  // ── roads ──
  const road = ROADS[env.road] || ROADS.dirt;
  road({ g, t, rng, th, game, env, stroke: (w, style, dash, cap) => stroke(g, game, w, style, dash, cap), onRoadLayer, fieldRect });
  // cast shadow of the bank/kerb on the sunken road bed (sun is front-left, so the shadow hugs the left/near edge)
  onRoadLayer(PATH_W - 1, dark ? 0.3 : 0.24, (x) => {
    x.fillStyle = '#000'; fieldRect(x); x.globalCompositeOperation = 'destination-out';
    x.save(); x.translate(3.2, -2.2); stroke(x, game, PATH_W - 1, '#000'); x.restore();
  });

  // ── paved pads under the set pieces ──
  for (const e of ends) pad(g, e, th, rng);

  // ── emissive layer ──
  let emissive = null;
  if (EMISSIVE[env.road] || EMISSIVE_FIELD[env.surface]) {
    emissive = canvas(W, H); const m = emissive.getContext('2d'); m.fillStyle = '#000'; m.fillRect(0, 0, W, H);
    EMISSIVE_FIELD[env.surface]?.(m, mulberry32(seed + 5), th, game);
    EMISSIVE[env.road]?.(m, th, game);
  }

  // ── height layer: mid-grey ground, sunken road bed, raised kerb where the recipe has one ──
  const bump = canvas(W, H), b = bump.getContext('2d');
  b.fillStyle = '#808080'; b.fillRect(0, 0, W, H);
  b.shadowColor = '#585858'; b.shadowBlur = 7; stroke(b, game, PATH_W + 2, '#5c5c5c'); b.shadowBlur = 0;
  if (KERBED.has(env.road)) { stroke(b, game, PATH_W + 7, '#9a9a9a'); stroke(b, game, PATH_W - 1, '#505050'); }
  else stroke(b, game, PATH_W - 6, '#4c4c4c');
  for (const d of game.decor) { const r = d.size * 0.7, gr = b.createRadialGradient(d.x, d.y, 0, d.x, d.y, r); gr.addColorStop(0, 'rgba(176,176,176,.9)'); gr.addColorStop(1, 'rgba(128,128,128,0)'); b.fillStyle = gr; b.fillRect(d.x - r, d.y - r, 2 * r, 2 * r); }
  return { map: c, emissive, bump, tile };
}

// ── field-only surface detail (never repeated, so the eye finds no tiling) ──
const scatter = (rng, game, n, pad, fn) => { for (let i = 0; i < n; i++) { const x = 14 + rng() * (W - 28), y = 14 + rng() * (H - 28); if (!onRoad(game, x, y, pad)) fn(x, y, i); } };
const FIELD = {
  grass(g, rng, th, game) {
    // wildflower drifts: a few loose clusters rather than an even sprinkle
    const kinds = [['#ffffff', '#ffe066'], ['#ffd84a', '#c98a1a'], ['#f29ad0', '#ffe9f5'], ['#b7a4ff', '#fff6c2']];
    for (let k = 0; k < 20; k++) {
      const cx = 40 + rng() * (W - 80), cy = 40 + rng() * (H - 80), [petal, eye] = kinds[k % kinds.length], n = 7 + Math.floor(rng() * 12), sp = 18 + rng() * 34;
      for (let i = 0; i < n; i++) {
        const a = rng() * TAU, d = Math.sqrt(rng()) * sp, x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.7; if (onRoad(game, x, y, 5)) continue;
        g.fillStyle = 'rgba(0,0,0,.16)'; g.beginPath(); g.ellipse(x + 0.8, y + 0.9, 1.7, 1.1, 0, 0, TAU); g.fill();
        g.fillStyle = petal; g.beginPath(); g.arc(x, y, 1.5 + rng() * 0.6, 0, TAU); g.fill();
        g.fillStyle = eye; g.beginPath(); g.arc(x, y, 0.55, 0, TAU); g.fill();
      }
    }
    tufts(g, rng, th, game, 520);
  },
  deadgrass(g, rng, th, game) {
    scatter(rng, game, 320, 2, (x, y, i) => { g.fillStyle = ['#a8642a', '#7a4a1e', '#c98a2a', '#5a3a1a'][i % 4]; g.globalAlpha = 0.75; g.beginPath(); g.ellipse(x, y, 2.4, 1.2, rng() * 3, 0, TAU); g.fill(); });
    g.globalAlpha = 1; tufts(g, rng, th, game, 360);
  },
  mud(g, rng, th, game) {
    scatter(rng, game, 60, 6, (x, y) => {                                      // lily pads on the wet patches
      g.fillStyle = 'rgba(0,0,0,.18)'; g.beginPath(); g.ellipse(x + 1, y + 1.2, 4.4, 3, 0, 0, TAU); g.fill();
      g.fillStyle = '#6fa84a'; const a = rng() * TAU; g.beginPath(); g.moveTo(x, y); g.arc(x, y, 4, a, a + 5.5); g.closePath(); g.fill();
    });
    tufts(g, rng, th, game, 460);
  },
  sand(g, rng, th, game) {
    if (th.water) {                                                             // shallows along the southern third, as in the 2D map
      const gr = g.createLinearGradient(0, H * 0.68, 0, H); gr.addColorStop(0, 'rgba(79,195,247,0)'); gr.addColorStop(0.35, 'rgba(79,195,247,.3)'); gr.addColorStop(1, 'rgba(41,170,236,.72)');
      g.fillStyle = gr; g.fillRect(0, H * 0.68, W, H * 0.32);
      g.lineCap = 'round';
      for (let k = 0; k < 4; k++) {                                             // swash lines left by retreating waves
        const y0 = H * (0.7 + k * 0.07); g.strokeStyle = `rgba(255,255,255,${0.5 - k * 0.07})`; g.lineWidth = 2.6 - k * 0.3; g.beginPath();
        for (let x = 0; x <= W; x += 16) { const y = y0 + Math.sin(x * 0.012 + k * 2) * 9 + Math.sin(x * 0.041 + k) * 4; x ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
      }
      scatter(rng, game, 90, 4, (x, y) => { if (y > H * 0.66) return; g.fillStyle = ['#fff6e6', '#f2b8a0', '#e8d2b0'][Math.floor(rng() * 3)]; g.beginPath(); g.ellipse(x, y, 2.2, 1.5, rng() * 3, 0, TAU); g.fill(); });
    } else {
      scatter(rng, game, 150, 3, (x, y) => {                                    // stones with a tiny lee shadow
        const r = 1.4 + rng() * 2.4; g.fillStyle = 'rgba(60,40,10,.25)'; g.beginPath(); g.ellipse(x + r * 0.6, y - r * 0.3, r * 1.2, r * 0.7, 0, 0, TAU); g.fill();
        g.fillStyle = shade(th.edge, 0.1 + rng() * 0.2); g.beginPath(); g.ellipse(x, y, r, r * 0.75, rng() * 3, 0, TAU); g.fill();
      });
      for (let i = 0; i < 26; i++) {                                            // dried mud cracks in the hollows
        const x = 60 + rng() * (W - 120), y = 60 + rng() * (H - 120); if (onRoad(game, x, y, 20)) continue;
        g.strokeStyle = rgba(shade(th.grass, -0.3), 0.3); g.lineWidth = 1; g.beginPath();
        for (let k = 0; k < 5; k++) { const a = rng() * TAU, l = 8 + rng() * 16; g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.lineTo(x + Math.cos(a + 0.6) * l * 1.6, y + Math.sin(a + 0.6) * l * 1.6); }
        g.stroke();
      }
    }
  },
  snow(g, rng, th, game) {
    for (let i = 0; i < 9; i++) {                                               // wind-polished ice showing through the snow
      const x = 100 + rng() * (W - 200), y = 80 + rng() * (H - 160), rx = 30 + rng() * 50, ry = rx * 0.5, rot = rng() * 3; if (onRoad(game, x, y, rx)) continue;
      g.save(); g.translate(x, y); g.rotate(rot);
      g.fillStyle = 'rgba(150,196,228,.5)'; g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 2; g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, TAU); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(-rx * 0.5, -ry * 0.2); g.lineTo(rx * 0.1, ry * 0.3); g.moveTo(-rx * 0.2, -ry * 0.45); g.lineTo(rx * 0.45, ry * 0.1); g.stroke();
      g.restore();
    }
    scatter(rng, game, 150, 3, (x, y) => { g.fillStyle = 'rgba(120,150,180,.3)'; g.beginPath(); g.ellipse(x, y, 3 + rng() * 5, 1.6 + rng() * 2, -0.3, 0, TAU); g.fill(); });
  },
  stone(g, rng, th, game) {
    for (let i = 0; i < 22; i++) {                                              // moss where water collects
      const x = 60 + rng() * (W - 120), y = 60 + rng() * (H - 120), r = 14 + rng() * 30; if (onRoad(game, x, y, r * 0.5)) continue;
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(92,140,96,.5)'); gr.addColorStop(1, 'rgba(92,140,96,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    scatter(rng, game, 220, 3, (x, y) => { const r = 1.2 + rng() * 2.6; g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(x + r * 0.5, y - r * 0.3, r, r * 0.6, 0, 0, TAU); g.fill(); g.fillStyle = shade(th.grass, 0.12 + rng() * 0.2); g.beginPath(); g.ellipse(x, y, r, r * 0.75, rng() * 3, 0, TAU); g.fill(); });
  },
  basalt(g, rng, th, game) {
    scatter(rng, game, 200, 3, (x, y) => { const r = 1.2 + rng() * 2.8; g.fillStyle = shade(th.grass, -0.25 + rng() * 0.3); g.beginPath(); g.ellipse(x, y, r, r * 0.7, rng() * 3, 0, TAU); g.fill(); });
  },
  cloudstone() {},
  frosting(g, rng, th, game) {
    scatter(rng, game, 46, 8, (x, y, i) => {                                    // sugar pearls
      const r = 2.2 + rng() * 1.6; g.fillStyle = 'rgba(160,60,120,.22)'; g.beginPath(); g.ellipse(x + 1.2, y - 0.8, r, r * 0.7, 0, 0, TAU); g.fill();
      g.fillStyle = ['#ffffff', '#fff0a8', '#c8f0ff'][i % 3]; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(x - r * 0.3, y + r * 0.3, r * 0.3, 0, TAU); g.fill();
    });
  },
  grid(g, rng, th, game) {
    for (let i = 0; i < 40; i++) {                                              // a few lit cells, like status LEDs on a board
      const cx = Math.floor(rng() * 32) * 40, cy = Math.floor(rng() * 18) * 40; if (onRoad(game, cx + 20, cy + 20, 22)) continue;
      g.fillStyle = i % 3 ? 'rgba(0,229,255,.07)' : 'rgba(255,58,192,.08)'; g.fillRect(cx + 2, cy + 2, 36, 36);
    }
  },
  facet() {}, voidstone() {},
  wood(g, rng, th, game) {
    for (let i = 0; i < 3; i++) {                                               // coffee rings
      const x = 160 + rng() * (W - 320), y = 120 + rng() * (H - 240), r = 26 + rng() * 8; if (onRoad(game, x, y, r)) continue;
      g.strokeStyle = 'rgba(92,52,24,.28)'; g.lineWidth = 3.2; g.beginPath(); g.arc(x, y, r, rng() * 2, 5.2 + rng()); g.stroke();
      g.strokeStyle = 'rgba(92,52,24,.14)'; g.lineWidth = 1.2; g.beginPath(); g.arc(x + 2, y + 1, r - 4, 0, TAU); g.stroke();
    }
    scatter(rng, game, 14, 10, (x, y) => { g.strokeStyle = 'rgba(70,70,80,.3)'; g.lineWidth = 0.9; g.beginPath(); const a = rng() * TAU, l = 14 + rng() * 30; g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a + 0.4) * l * 0.5, y + Math.sin(a + 0.4) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); });
  },
};

/** Clumps of longer grass; denser along the road banks where nobody walks or mows. */
function tufts(g, rng, th, game, n) {
  const cols = [shade(th.grass, -0.26), shade(th.grass, 0.16)];
  const blade = (x, y, s) => { for (let k = -1; k <= 1; k++) { g.moveTo(x + k * 1.2 * s, y); g.quadraticCurveTo(x + k * 2.2 * s, y - 2.5 * s, x + k * 3.2 * s + 0.8, y - 4.6 * s); } };
  for (let c = 0; c < 2; c++) {
    g.strokeStyle = cols[c]; g.globalAlpha = c ? 0.5 : 0.6; g.lineWidth = 1.05; g.lineCap = 'round'; g.beginPath();
    for (let i = 0; i < n; i++) { const x = 8 + rng() * (W - 16), y = 10 + rng() * (H - 16); if (!onRoad(game, x, y, 2)) blade(x, y + c, 0.8 + rng() * 0.7); }
    for (const p of game.paths) for (let d = 0; d < p.length; d += 7) {         // bank tufts
      if (rng() < 0.45) continue; const s = p.posAt(d), side = rng() < 0.5 ? -1 : 1, off = PATH_W / 2 + 2.5 + rng() * 6;
      const x = s.x - Math.sin(s.a) * off * side, y = s.y + Math.cos(s.a) * off * side;
      if (x > 4 && y > 6 && x < W - 4 && y < H - 4 && !onRoad(game, x, y, 1)) blade(x, y + c, 0.9 + rng() * 0.6);
    }
    g.stroke();
  }
  g.globalAlpha = 1;
}

// ── road recipes ──
const KERBED = new Set(['cobble', 'flagstone', 'marble', 'wafer', 'boardwalk', 'paper', 'glass']);
const verge = (R, a = 0.13) => { R.stroke(PATH_W + 26, `rgba(0,0,0,${a * 0.45})`); R.stroke(PATH_W + 16, `rgba(0,0,0,${a})`); };
const pebbles = (R, n, light, darkc) => R.onRoadLayer(PATH_W - 6, 1, (x) => {
  for (const p of R.game.paths) for (const s of p.samples) for (let k = 0; k < n; k++) {
    if (R.rng() < 0.6) continue; const px = s.x + (R.rng() - 0.5) * PATH_W, py = s.y + (R.rng() - 0.5) * PATH_W, r = 0.7 + R.rng() * 1.6;
    x.fillStyle = R.rng() < 0.5 ? light : darkc; x.beginPath(); x.ellipse(px, py, r, r * 0.75, R.rng() * 3, 0, TAU); x.fill();
  }
});
const ruts = (R, colr, alpha) => R.onRoadLayer(PATH_W - 2, alpha, (x) => {     // two wheel tracks: a wide band with its middle removed
  stroke(x, R.game, 25, colr); x.globalCompositeOperation = 'destination-out'; stroke(x, R.game, 14, '#000');
});
const ROADS = {
  dirt(R) {
    const { th } = R; verge(R);
    R.stroke(PATH_W + 7, th.edge); R.stroke(PATH_W + 2.5, shade(th.edge, 0.14)); R.stroke(PATH_W - 1, th.path);
    R.stroke(PATH_W * 0.5, rgba(shade(th.path, 0.2), 0.3));                    // crown, bleached where it drains
    ruts(R, shade(th.path, -0.35), 0.2);
    pebbles(R, 2, rgba(shade(th.path, 0.3), 0.7), rgba(shade(th.path, -0.45), 0.5));
  },
  packed(R) {
    const { th, g, rng, game } = R; verge(R, 0.1);
    R.stroke(PATH_W + 7, th.edge); R.stroke(PATH_W - 1, th.path);
    R.stroke(PATH_W * 0.5, rgba(shade(th.path, 0.16), 0.3));
    ruts(R, shade(th.path, -0.35), 0.2);
    pebbles(R, 2, rgba(shade(th.path, 0.3), 0.6), rgba(shade(th.path, -0.4), 0.5));
    for (const p of game.paths) for (let d = 0; d < p.length; d += 26) {        // sand blown across the edge
      if (rng() < 0.5) continue; const s = p.posAt(d), side = rng() < 0.5 ? -1 : 1, off = PATH_W / 2 + 2, r = 8 + rng() * 12;
      const x = s.x - Math.sin(s.a) * off * side, y = s.y + Math.cos(s.a) * off * side, gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, rgba(th.grass, 0.85)); gr.addColorStop(1, rgba(th.grass, 0)); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  },
  boardwalk(R) {
    const { th } = R; verge(R, 0.16);
    R.stroke(PATH_W + 7, shade(th.edge, -0.25)); R.stroke(PATH_W + 3, th.edge); R.stroke(PATH_W - 3, th.path);
    R.onRoadLayer(PATH_W - 3, 1, (x) => {                                       // planks laid across the walk: gap, then a lit arris
      stroke(x, R.game, PATH_W, rgba(shade(th.path, -0.5), 0.75), [1.3, 9.7], 'butt');
      x.save(); x.translate(1.2, 0.6); stroke(x, R.game, PATH_W, rgba(shade(th.path, 0.3), 0.5), [1, 10], 'butt'); x.restore();
      stroke(x, R.game, PATH_W, rgba(shade(th.path, -0.2), 0.25), [11, 22], 'butt');             // every third plank weathered darker
    });
    R.stroke(1.6, rgba(shade(th.path, -0.45), 0.35), [2, 20], 'butt');          // nail heads along the centre stringer
  },
  ice(R) {
    const { th, rng, game } = R;
    R.stroke(PATH_W + 22, 'rgba(255,255,255,.5)'); R.stroke(PATH_W + 12, 'rgba(255,255,255,.9)');     // ploughed snow banks
    R.stroke(PATH_W + 5, th.edge); R.stroke(PATH_W - 1, th.path);
    R.stroke(PATH_W * 0.45, rgba(shade(th.path, 0.25), 0.35));
    R.onRoadLayer(PATH_W - 3, 1, (x) => {
      x.lineCap = 'round';
      for (const p of game.paths) for (let d = 0; d < p.length; d += 9) {       // skate-like scratches and trapped fractures
        const s = p.posAt(d), px = s.x + (rng() - 0.5) * PATH_W, py = s.y + (rng() - 0.5) * PATH_W, a = s.a + (rng() - 0.5) * 0.8, l = 5 + rng() * 14;
        x.strokeStyle = rng() < 0.7 ? 'rgba(255,255,255,.5)' : rgba(shade(th.path, -0.35), 0.4); x.lineWidth = 0.9 + rng() * 0.8;
        x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke();
      }
    });
    ruts(R, shade(th.path, -0.3), 0.18);
  },
  cobble(R) {
    const { th, rng, game } = R; verge(R, 0.2);
    R.stroke(PATH_W + 7, shade(th.edge, -0.35)); R.stroke(PATH_W + 7, th.edge, [8.5, 1.5], 'butt'); R.stroke(PATH_W - 1, shade(th.path, -0.32));
    R.onRoadLayer(PATH_W - 2, 1, (x) => {
      for (const p of game.paths) for (let d = 0; d < p.length; d += 6.5) {     // courses of setts across the road, jittered so no two rows match
        const s = p.posAt(d), nx = -Math.sin(s.a), ny = Math.cos(s.a), sh = (Math.floor(d / 6.5) % 2) * 3.2;
        for (let o = -PATH_W / 2 + sh; o < PATH_W / 2 + 4; o += 6.6) {
          const px = s.x + nx * o + (rng() - 0.5) * 1.2, py = s.y + ny * o + (rng() - 0.5) * 1.2;
          x.fillStyle = shade(th.path, -0.12 + rng() * 0.3); x.beginPath(); x.ellipse(px, py, 3.1, 2.6, s.a, 0, TAU); x.fill();
          x.fillStyle = 'rgba(255,255,255,.16)'; x.beginPath(); x.ellipse(px - 0.7, py + 0.7, 1.4, 1, s.a, 0, TAU); x.fill();
        }
      }
    });
    ruts(R, '#000000', 0.12);
  },
  flagstone(R) {
    const { th, rng, game } = R; verge(R, 0.16);
    R.stroke(PATH_W + 7, shade(th.edge, -0.3)); R.stroke(PATH_W + 7, th.edge, [12, 1.6], 'butt'); R.stroke(PATH_W - 1, th.path);
    R.onRoadLayer(PATH_W - 1, 1, (x) => {
      for (const p of game.paths) for (let d = 0; d < p.length; d += 15) {      // slabs: tone varies per stone, joints are dark and mossy
        const s = p.posAt(d + 7.5), nx = -Math.sin(s.a), ny = Math.cos(s.a), split = (rng() - 0.5) * 10;
        for (const [o0, o1] of [[-PATH_W / 2, split], [split, PATH_W / 2]]) {
          x.save(); x.translate(s.x + nx * (o0 + o1) / 2, s.y + ny * (o0 + o1) / 2); x.rotate(s.a);
          x.fillStyle = shade(th.path, -0.1 + rng() * 0.18); x.fillRect(-6.9, -(o1 - o0) / 2 + 0.6, 13.8, o1 - o0 - 1.2);
          x.fillStyle = 'rgba(255,255,255,.12)'; x.fillRect(-6.9, (o1 - o0) / 2 - 2.4, 13.8, 1.4);
          x.restore();
        }
      }
      x.globalAlpha = 0.32; stroke(x, game, PATH_W, '#5f7a3c', [1.2, 13.8], 'butt'); x.globalAlpha = 1;
    });
    R.onRoadLayer(PATH_W - 1, 0.5, (x) => {                                     // moss creeping in from the kerbs
      stroke(x, game, PATH_W, '#6c8a48'); x.globalCompositeOperation = 'destination-out'; stroke(x, game, PATH_W - 9, '#000', [14, 9]); stroke(x, game, PATH_W - 4, '#000', [5, 13]);
    });
  },
  obsidian(R) {
    const { th, rng, game } = R; verge(R, 0.3);
    R.stroke(PATH_W + 7, shade(th.edge, -0.1)); R.stroke(PATH_W + 3, '#ffb347'); R.stroke(PATH_W - 1, th.path);     // molten seam where the flow meets the bank
    R.stroke(PATH_W * 0.6, rgba(shade(th.path, 0.25), 0.4));
    R.onRoadLayer(PATH_W - 2, 1, (x) => {
      x.lineCap = 'round';
      for (const p of game.paths) for (let d = 0; d < p.length; d += 11) {      // ropy pahoehoe wrinkles, bowed downstream
        const s = p.posAt(d), nx = -Math.sin(s.a), ny = Math.cos(s.a), ux = Math.cos(s.a), uy = Math.sin(s.a), w = PATH_W * (0.25 + rng() * 0.2), b = 5 + rng() * 4;
        x.strokeStyle = rng() < 0.5 ? 'rgba(120,96,96,.5)' : 'rgba(0,0,0,.5)'; x.lineWidth = 1.3;
        x.beginPath(); x.moveTo(s.x - nx * w, s.y - ny * w); x.quadraticCurveTo(s.x + ux * b, s.y + uy * b, s.x + nx * w, s.y + ny * w); x.stroke();
      }
    });
  },
  marble(R) {
    const { th, rng, game } = R; verge(R, 0.26);
    R.stroke(PATH_W + 9, '#6f8fb4'); R.stroke(PATH_W + 6, shade(th.edge, -0.1), [14, 1.4], 'butt'); R.stroke(PATH_W - 1, shade(th.path, -0.04));
    R.onRoadLayer(PATH_W - 1, 1, (x) => {
      stroke(x, game, PATH_W, 'rgba(150,170,200,.5)', [1.1, 20.9], 'butt');      // slab joints
      stroke(x, game, 1.1, 'rgba(150,170,200,.4)');
      x.lineCap = 'round';
      for (const p of game.paths) for (let d = 0; d < p.length; d += 16) {      // grey veining
        const s = p.posAt(d), px = s.x + (rng() - 0.5) * PATH_W, py = s.y + (rng() - 0.5) * PATH_W, a = rng() * TAU, l = 6 + rng() * 12;
        x.strokeStyle = 'rgba(140,160,190,.35)'; x.lineWidth = 0.9; x.beginPath(); x.moveTo(px, py); x.quadraticCurveTo(px + Math.cos(a + 0.7) * l * 0.6, py + Math.sin(a + 0.7) * l * 0.6, px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke();
      }
    });
    R.stroke(PATH_W - 9, 'rgba(240,190,70,.55)', null); R.stroke(PATH_W - 11.5, th.path);                      // inlaid gold fillet
    R.onRoadLayer(PATH_W - 12, 1, (x) => { stroke(x, game, PATH_W, 'rgba(150,170,200,.4)', [1.1, 20.9], 'butt'); });
  },
  wafer(R) {
    const { th, game } = R; verge(R, 0.14);
    R.stroke(PATH_W + 7, shade(th.edge, -0.2)); R.stroke(PATH_W + 3.5, th.edge); R.stroke(PATH_W - 2, th.path);
    R.onRoadLayer(PATH_W - 2, 1, (x) => {                                       // waffle iron pattern: cross ribs and three long ribs
      stroke(x, game, PATH_W, rgba(shade(th.path, -0.3), 0.55), [1.8, 8.2], 'butt');
      for (const w of [24, 8]) { stroke(x, game, w + 1.6, rgba(shade(th.path, -0.3), 0.55)); stroke(x, game, w - 1.6, th.path); stroke(x, game, w - 1.6, rgba(shade(th.path, -0.3), 0.55), [1.8, 8.2], 'butt'); }
    });
    R.stroke(PATH_W + 3.5, 'rgba(255,255,255,.75)', [3, 9], 'round');          // icing dots piped along the edge
    R.stroke(PATH_W - 2, th.path, null); R.onRoadLayer(PATH_W - 2, 1, (x) => { stroke(x, game, PATH_W, rgba(shade(th.path, -0.3), 0.5), [1.8, 8.2], 'butt'); stroke(x, game, 17, rgba(shade(th.path, -0.3), 0.5)); x.globalCompositeOperation = 'destination-out'; stroke(x, game, 14, '#000'); });
  },
  circuit(R) {
    const { th } = R; verge(R, 0.3);
    R.stroke(PATH_W + 7, '#0a0a22'); R.stroke(PATH_W + 3.5, th.edge); R.stroke(PATH_W - 1, th.path);
    R.stroke(PATH_W * 0.62, rgba(shade(th.path, 0.3), 0.35));
    R.stroke(PATH_W - 12, 'rgba(0,229,255,.16)', [2, 6], 'butt'); R.stroke(PATH_W - 15, th.path);                 // etched bus lines either side
    R.stroke(3, 'rgba(0,229,255,.5)', [9, 21], 'butt');                         // data pulses down the centre trace
  },
  glass(R) {
    const { th, rng, game } = R; verge(R, 0.26);
    R.stroke(PATH_W + 7, shade(th.edge, -0.35)); R.stroke(PATH_W + 7, th.edge, [10, 1.5], 'butt'); R.stroke(PATH_W - 1, th.path);
    R.stroke(PATH_W * 0.55, rgba(shade(th.path, 0.3), 0.35));
    R.onRoadLayer(PATH_W - 2, 1, (x) => {
      for (const p of game.paths) for (let d = 0; d < p.length; d += 13) {      // cleavage planes catching the light
        const s = p.posAt(d), px = s.x + (rng() - 0.5) * PATH_W, py = s.y + (rng() - 0.5) * PATH_W, a = 0.9 + (rng() - 0.5) * 0.5, l = 8 + rng() * 14;
        x.fillStyle = rng() < 0.6 ? 'rgba(220,210,255,.3)' : 'rgba(30,20,80,.3)';
        x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.lineTo(px + Math.cos(a + 0.5) * l * 0.7, py + Math.sin(a + 0.5) * l * 0.7); x.fill();
      }
    });
  },
  voidroad(R) {
    const { th, rng, game } = R; verge(R, 0.34);
    R.stroke(PATH_W + 7, '#0a0416'); R.stroke(PATH_W + 3.5, th.edge); R.stroke(PATH_W - 1, th.path);
    R.stroke(PATH_W * 0.6, rgba(shade(th.path, 0.3), 0.4));
    R.onRoadLayer(PATH_W - 3, 1, (x) => {
      for (const p of game.paths) for (let d = 12; d < p.length; d += 30) {     // waymark glyphs set into the slabs
        const s = p.posAt(d); x.save(); x.translate(s.x, s.y); x.rotate(s.a); x.strokeStyle = 'rgba(200,150,255,.55)'; x.lineWidth = 1.2;
        const k = Math.floor(rng() * 3); x.beginPath();
        if (k === 0) { x.moveTo(-4, -5); x.lineTo(4, 0); x.lineTo(-4, 5); } else if (k === 1) { x.arc(0, 0, 4.5, 0, TAU); x.moveTo(0, -7); x.lineTo(0, 7); } else { x.moveTo(-5, 0); x.lineTo(0, -5); x.lineTo(5, 0); x.lineTo(0, 5); x.closePath(); }
        x.stroke(); x.restore();
      }
      stroke(x, game, PATH_W, 'rgba(0,0,0,.4)', [1.2, 28.8], 'butt');
    });
  },
  paper(R) {
    const { th, game } = R; verge(R, 0.2);
    R.stroke(PATH_W + 3, 'rgba(0,0,0,.14)'); R.stroke(PATH_W + 1.5, th.edge); R.stroke(PATH_W - 1, th.path);         // strip of ruled paper taped to the desk
    R.onRoadLayer(PATH_W - 1, 1, (x) => {
      stroke(x, game, PATH_W, 'rgba(96,150,220,.35)', [0.9, 7.1], 'butt');       // feint rules
      stroke(x, game, 31.6, 'rgba(230,80,80,.45)'); x.globalCompositeOperation = 'destination-out'; stroke(x, game, 30, '#000');   // red margins
    });
    R.stroke(1.5, 'rgba(60,60,70,.55)', [7, 6], 'butt');                         // pencilled route down the middle
  },
};

// ── emissive recipes (drawn at 1× on a black canvas) ──
function glowEdges(m, game, colr, core = '#ffffff', w = PATH_W) {
  const tmp = canvas(W, H), x = tmp.getContext('2d');
  stroke(x, game, w + 6, colr); x.globalCompositeOperation = 'destination-out'; stroke(x, game, w, '#000');
  m.save(); m.shadowColor = colr; m.shadowBlur = 14; m.globalAlpha = 0.9; m.drawImage(tmp, 0, 0); m.restore();
  x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, W, H); stroke(x, game, w + 3.6, core); x.globalCompositeOperation = 'destination-out'; stroke(x, game, w + 1.6, '#000');
  m.globalAlpha = 0.5; m.drawImage(tmp, 0, 0); m.globalAlpha = 1;
}
const EMISSIVE = {
  obsidian(m, th, game) { glowEdges(m, game, th.edge, '#ffd36b'); },
  circuit(m, th, game) { glowEdges(m, game, th.edge); stroke(m, game, 3, 'rgba(0,229,255,.6)', [9, 21], 'butt'); },
  glass(m, th, game) { glowEdges(m, game, '#8f7cf0', '#e6dcff'); },
  voidroad(m, th, game) { glowEdges(m, game, th.edge, '#e6c8ff'); },
  dirt: null,
};
const EMISSIVE_FIELD = {
  basalt(m, rng, th, game) {                                                    // lava showing through fractures in the crust
    m.lineCap = 'round'; m.lineJoin = 'round';
    for (let i = 0; i < 34; i++) {
      let x = 40 + rng() * (W - 80), y = 40 + rng() * (H - 80), a = rng() * TAU; if (onRoad(game, x, y, 14)) continue;
      m.beginPath(); m.moveTo(x, y);
      for (let k = 0; k < 4 + rng() * 4; k++) { a += (rng() - 0.5) * 1.4; x += Math.cos(a) * (10 + rng() * 16); y += Math.sin(a) * (10 + rng() * 16); if (onRoad(game, x, y, 8)) break; m.lineTo(x, y); }
      m.shadowColor = '#ff5a1f'; m.shadowBlur = 8; m.strokeStyle = '#ff7a2a'; m.lineWidth = 2.2; m.stroke(); m.shadowBlur = 0; m.strokeStyle = '#ffd36b'; m.lineWidth = 0.8; m.stroke();
    }
  },
  grid(m, rng, th, game) {
    m.strokeStyle = 'rgba(0,229,255,.55)'; m.lineWidth = 0.8; m.beginPath();
    for (let i = 0; i <= W; i += 40) { m.moveTo(i, 0); m.lineTo(i, H); } for (let j = 0; j <= H; j += 40) { m.moveTo(0, j); m.lineTo(W, j); } m.stroke();
    stroke(m, game, PATH_W + 8, '#000');
  },
  facet(m, rng, th, game) {
    for (let i = 0; i < 160; i++) { const x = rng() * W, y = rng() * H; if (onRoad(game, x, y, 4)) continue; m.fillStyle = i % 3 ? '#b9a4ff' : '#ff9fe0'; m.globalAlpha = 0.5 + rng() * 0.5; m.beginPath(); m.arc(x, y, 0.8 + rng() * 1.2, 0, TAU); m.fill(); }
    m.globalAlpha = 1;
  },
  voidstone(m, rng, th, game) {
    m.lineCap = 'round';
    for (let i = 0; i < 26; i++) {
      let x = 40 + rng() * (W - 80), y = 40 + rng() * (H - 80), a = rng() * TAU; if (onRoad(game, x, y, 14)) continue;
      m.beginPath(); m.moveTo(x, y);
      for (let k = 0; k < 3 + rng() * 4; k++) { a += (rng() - 0.5) * 1.5; x += Math.cos(a) * (10 + rng() * 14); y += Math.sin(a) * (10 + rng() * 14); if (onRoad(game, x, y, 8)) break; m.lineTo(x, y); }
      m.shadowColor = '#a855f7'; m.shadowBlur = 8; m.strokeStyle = '#9a4cf0'; m.lineWidth = 1.6; m.stroke(); m.shadowBlur = 0;
    }
  },
};

/** Round paved threshold under a portal or gate: ring of wedge stones around a centre slab. */
function pad(g, e, th, rng) {
  const r = e.kind === 'gate' ? 40 : 31, n = e.kind === 'gate' ? 14 : 11, stone = shade(th.edge, 0.12);
  g.save(); g.translate(e.x, e.y); g.rotate(e.a);
  const gr = g.createRadialGradient(0, 0, r * 0.7, 0, 0, r + 9); gr.addColorStop(0, 'rgba(0,0,0,.3)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r + 9, 0, TAU); g.fill();
  g.fillStyle = shade(th.edge, -0.35); g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill();
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * TAU + 0.035, a1 = ((i + 1) / n) * TAU - 0.035;
    g.fillStyle = shade(stone, (rng() - 0.5) * 0.16); g.beginPath(); g.arc(0, 0, r - 1.2, a0, a1); g.arc(0, 0, r * 0.56, a1, a0, true); g.closePath(); g.fill();
  }
  g.fillStyle = shade(stone, 0.1); g.beginPath(); g.arc(0, 0, r * 0.5, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 1.2; g.beginPath(); g.arc(0, 0, r * 0.5 - 1.2, 2.2, 4.6); g.stroke();
  g.restore();
}
