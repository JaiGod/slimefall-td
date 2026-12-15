/**
 * render2d/sprites.js — the baked model sprites (tools/bake-sprites.mjs → www/assets/sprites/).
 *
 * index.json: { elev, cot, s, sun, models: { <id>: { file, w, h, levels | yaws } } }
 *   id      tower id, "hero:<id>", "fusion:<id>", "prop:<key>", "set:<key>"
 *   frame   { r: [x, y, w, h] atlas pixels, o: [x, y] top-left in logical units from the anchor, s: [w, h] logical size }
 *   tower level { shadow, body, glow?, top, turret?: { body, glow?, pivot: [x, y], h }, muzzles: [{ t, o: [x, y], h }] }
 *     anchor = the tower's ground position; turret frames are relative to `pivot` and aim along +x;
 *     muzzle offsets are relative to the pivot when t = 1 (they turn with the turret), else to the anchor.
 *   prop / set piece: yaws: [{ shadow, body, glow? }] (set pieces at 8 headings, i·45°), drawn at 1 m = 22 units × scale.
 * Projection: the ground maps 1:1 onto the field; a point h units up is drawn h·cot units higher (cot ≈ 0.36).
 *
 * Atlases are plain images, loaded on first use: 2D needs no WebGL at all. Until an atlas has arrived the caller
 * draws its stand-in.
 */
const BASE = (typeof window !== 'undefined' && window.__ASSET_BASE) || 'assets/';

class SpriteStore {
  constructor() {
    this.index = null; this.images = new Map(); this.waiters = new Set();
    this.ready = typeof fetch === 'function'
      ? fetch(BASE + 'sprites/index.json').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((ix) => { this.index = ix; this.notify(); return ix; })
      : Promise.resolve(null);
  }
  get cot() { return this.index?.cot ?? 0.364; }
  get sun() { return this.index?.sun || [-0.5, 0.8, 0.34]; }
  meta(id) { return this.index?.models?.[id] || null; }
  /** { img, meta } once the atlas is decoded; null while loading or if there is no sprite (kicks off the load). */
  get(id) {
    const m = this.meta(id); if (!m) return null;
    let e = this.images.get(m.file);
    if (!e) {
      const img = new Image(); e = { img, ok: false, meta: m }; this.images.set(m.file, e);
      img.onload = () => { e.ok = true; this.notify(); }; img.onerror = () => { e.bad = true; };
      img.src = BASE + 'sprites/' + m.file;
    }
    return e.ok ? e : null;
  }
  /** Is everything in `ids` either loaded or known to be absent? (kicks off loads) */
  settled(ids) { if (!this.index) return false; for (const id of ids) { const m = this.meta(id); if (!m) continue; const e = this.images.get(m.file); this.get(id); if (!e || (!e.ok && !e.bad)) return false; } return true; }
  onChange(fn) { this.waiters.add(fn); return () => this.waiters.delete(fn); }
  notify() { for (const fn of this.waiters) fn(); }
}
export const SPRITES = new SpriteStore();

/** Draw frame `f` of `img` with its anchor at (x, y), scaled by k (k < 0 mirrors horizontally about the anchor). */
export function drawFrame(g, img, f, x, y, k = 1) {
  if (!f) return;
  const r = f.r;
  if (k >= 0) g.drawImage(img, r[0], r[1], r[2], r[3], x + f.o[0] * k, y + f.o[1] * k, f.s[0] * k, f.s[1] * k);
  else { g.save(); g.translate(x, y); g.scale(-1, 1); g.drawImage(img, r[0], r[1], r[2], r[3], f.o[0] * -k, f.o[1] * -k, f.s[0] * -k, f.s[1] * -k); g.restore(); }
}

/** Black silhouette of a frame (for turret shadows, which must turn with the turret). Cached per image+frame. */
const sil = new WeakMap();
export function silhouette(img, f) {
  let m = sil.get(img); if (!m) sil.set(img, (m = new Map()));
  const key = f.r.join(','); let c = m.get(key);
  if (!c) {
    c = document.createElement('canvas'); c.width = f.r[2]; c.height = f.r[3]; const g = c.getContext('2d');
    g.drawImage(img, f.r[0], f.r[1], f.r[2], f.r[3], 0, 0, f.r[2], f.r[3]); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    m.set(key, c);
  }
  return c;
}
