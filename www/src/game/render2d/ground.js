/**
 * render2d/ground.js — the static layer of the Classic 2D view: ground, roads, scenery and set pieces.
 *
 * The ground is painted by the very painter the 3D renderer uses (render3d/env/ground.js), so roads, kerbs, ruts and
 * surface detail match the 3D view exactly. On top of that flat albedo this module adds what the 3D lights would:
 *   relief    the painter's height layer turned into sun-side light / far-side shade (sunken road beds, kerbs, mounds)
 *   glow      the emissive layer (lava cracks, neon kerbs) added as light
 *   scenery   the Blender props, baked to sprites, standing exactly on game.decor with their ground shadows
 *   set pieces spawn portals and exit gates, turned to the nearest of eight baked headings
 * It is painted once into one canvas (and again when the prop sprites arrive); per frame it is a single drawImage.
 */
import { W, H } from '../../config.js';
import { THEMES } from '../../data/maps.js';
import { envOf } from '../render3d/env/themes.js';
import { fieldEnds } from '../render3d/env/layout.js';
import { paintGround } from '../render3d/env/ground.js';
import { hash2 } from '../render3d/env/util.js';
import { SPRITES, drawFrame } from './sprites.js';

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
/** composeStatic re-runs every few hundred ms while prop sprites stream in; its full-field scratch canvases (several MB
 *  each at 2× on a phone) are reused instead of re-allocated each time. */
const scratch = {};
function reuse(name, w, h) {
  let c = scratch[name];
  if (!c || c.width !== w || c.height !== h) c = scratch[name] = canvas(w, h);
  const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, w, h);
  return c;
}

/** Set pieces as 3D stands them (env/props.js layoutSetPieces): portal arch facing the camera side, gatehouse across the road. */
export function setPieces(game, env) {
  const ends = fieldEnds(game), out = [];
  const face = (a) => { let d = Math.PI / 2 - a; d = Math.atan2(Math.sin(d), Math.cos(d)); return a + Math.max(-0.62, Math.min(0.62, d)); };
  for (const p of ends.portals) { const f = face(Math.sin(p.a) >= 0 ? p.a : p.a + Math.PI); out.push({ kind: 'portal', key: 'portal', x: p.x, y: p.y, face: f, k: 0.8 }); }
  for (const g of ends.gates) { const f = face(g.a + Math.PI) - Math.PI; out.push({ kind: 'gate', key: env.gate || 'gate', x: g.x, y: g.y, face: f, k: env.gate ? 1 : 0.78 }); }
  return { ends, pieces: out };
}
/** Baked heading (0..7, i·45° of three.js Y rotation) closest to a set piece's rotation (-face). */
export const yawIndex = (face) => { const a = ((-face % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2); return Math.round(a / (Math.PI / 4)) % 8; };

/** The ground alone (roads, surface, relief, glow) at S pixels per logical unit — the slow part, painted once. */
export function paintGroundLayer(game, S) {
  const th = THEMES[game.map.theme] || THEMES.meadow, env = envOf(game.map.theme);
  const { ends } = setPieces(game, env);
  const painted = paintGround(game, th, env, S, [...ends.portals.map((e) => ({ ...e, kind: 'portal' })), ...ends.gates.map((e) => ({ ...e, kind: 'gate' }))]);
  const c = canvas(W * S, H * S), g = c.getContext('2d');
  g.drawImage(painted.map, 0, 0, c.width, c.height);

  // ── relief from the height layer (the 3D renderer feeds it to a bump map) ──
  const b = painted.bump, bg = b.getContext('2d', { willReadFrequently: true }), src = bg.getImageData(0, 0, b.width, b.height).data;
  const rel = canvas(b.width, b.height), rg = rel.getContext('2d'), img = rg.createImageData(b.width, b.height), d = img.data, bw = b.width, bh = b.height;
  const [sx, , sz] = SPRITES.sun, gain = env.dark ? 2.2 : 3.2;
  for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) {
    const i = (y * bw + x) * 4, hx = src[i + 4] - src[i - 4], hy = src[i + bw * 4] - src[i - bw * 4];
    // a slope rising towards the sun (−x, +y = south) faces it: lit; the far bank is in shade
    const v = 128 + (-sx * hx * 0.5 - sz * hy * 0.5) * gain;
    d[i] = d[i + 1] = d[i + 2] = v < 0 ? 0 : v > 255 ? 255 : v; d[i + 3] = 255;
  }
  rg.putImageData(img, 0, 0);
  g.save(); g.globalCompositeOperation = 'overlay'; g.globalAlpha = 0.85; g.imageSmoothingQuality = 'high'; g.drawImage(rel, 0, 0, c.width, c.height); g.restore();
  // ── self-lit ground (lava, neon) ──
  if (painted.emissive) { g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.9; g.drawImage(painted.emissive, 0, 0, c.width, c.height); g.restore(); }
  c.S = S; return c;
}

/**
 * The static layer: the ground plus scenery and set pieces (cheap: re-run while prop sprites are still arriving).
 * @returns {{ canvas, complete: boolean }}  complete = every prop sprite was available
 */
export function composeStatic(game, ground) {
  const env = envOf(game.map.theme), S = ground.S, { pieces } = setPieces(game, env);
  const c = canvas(ground.width, ground.height), g = c.getContext('2d');      // (the result is kept by the renderer: always a fresh canvas)
  g.drawImage(ground, 0, 0);

  // ── scenery and set pieces ──
  g.scale(S, S);
  const list = Object.values(env.deco), items = [], keys = new Set();
  game.decor.forEach((dd, i) => {
    const spec = env.deco[dd.emoji] || list[dd.kind % list.length], id = 'prop:' + spec.p; keys.add(id);
    items.push({ id, x: dd.x, y: dd.y, k: (dd.size / 38) * dd.scale * (spec.s || 1) * (hash2(i, 3, 11) < 0.5 ? -1 : 1), yaw: 0, emoji: dd.emoji, size: dd.size, lift: spec.bob ? spec.bob * 0.6 : 0 });
  });
  for (const p of pieces) { const id = 'set:' + p.key; keys.add(id); items.push({ id, x: p.x, y: p.y, k: p.k, yaw: yawIndex(p.face), set: true, lift: 0 }); }
  let complete = SPRITES.settled(keys);
  // shadows first, in one layer, so where two overlap the ground does not go doubly dark
  const sh = reuse('shadow', c.width, c.height), shg = sh.getContext('2d'); shg.scale(S, S);
  for (const it of items) { const e = SPRITES.get(it.id); if (e) { const y = e.meta.yaws[Math.min(it.yaw, e.meta.yaws.length - 1)]; drawFrame(shg, e.img, y.shadow, it.x, it.y, it.k); } }
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = env.dark ? 0.5 : 0.4; g.drawImage(sh, 0, 0); g.restore();
  // bodies, back to front; the baked props were lit by a day sun, night maps take them down to their own light
  items.sort((a, b2) => a.y - b2.y);
  const night = env.dark ? 0.62 : 1;
  const body = reuse('body', c.width, c.height), bdg = body.getContext('2d'); bdg.scale(S, S);
  for (const it of items) {
    const e = SPRITES.get(it.id);
    if (!e) { if (!it.set && SPRITES.index && !SPRITES.meta(it.id)) emojiProp(bdg, it); continue; }
    const y = e.meta.yaws[Math.min(it.yaw, e.meta.yaws.length - 1)];
    drawFrame(bdg, e.img, y.body, it.x, it.y - it.lift, it.k);
  }
  if (night < 1) { bdg.save(); bdg.setTransform(1, 0, 0, 1, 0, 0); bdg.globalCompositeOperation = 'source-atop'; bdg.fillStyle = mulTint(env); bdg.globalAlpha = 1 - night; bdg.fillRect(0, 0, c.width, c.height); bdg.restore(); }
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(body, 0, 0); g.restore();
  // lit parts of props (crystals, lava vents, neon) glow on top, unaffected by the night grade
  g.save(); g.globalCompositeOperation = 'lighter';
  for (const it of items) { const e = SPRITES.get(it.id); if (!e) continue; const y = e.meta.yaws[Math.min(it.yaw, e.meta.yaws.length - 1)]; if (y.glow) { g.globalAlpha = 0.55; drawFrame(g, e.img, y.glow, it.x, it.y - it.lift, it.k); } }
  g.restore();
  return { canvas: c, complete };
}

/** Night shade for baked scenery: a deep tone of the theme's ground bounce colour, laid over the day-lit sprites. */
function mulTint(env) {
  let hx = (env.hemi?.ground || '#1a1a2e').slice(1); if (hx.length === 3) hx = hx.replace(/./g, '$&$&');   // '#abc' → 'aabbcc'
  const n = parseInt(hx, 16) || 0x1a1a2e, k = 0.35;
  const ch = (v) => Math.round(v * k);
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

/** Last resort if a prop has no sprite at all (a new theme before the baker has been re-run). */
function emojiProp(g, it) {
  g.save(); g.font = `${Math.round(it.size)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(it.emoji, it.x, it.y); g.restore();
}
