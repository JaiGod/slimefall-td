/**
 * render.js — the Classic 2D renderer (Canvas 2D, no WebGL needed).
 *
 * A top-down view of the same game the 3D renderer shows, built from the same sources:
 *   static layer   render2d/ground.js — the 3D ground painter's roads and terrain, relief light from its height layer,
 *                  the Blender scenery baked to sprites (tools/bake-sprites.mjs); painted once, one drawImage per frame
 *   towers         render2d/towers.js — baked model sprites per level, turrets that turn, baked shadows, glow, rank plates
 *   slimes         render2d/slimes.js — painted jelly bodies with each type's feature, cached per type and size
 *   carriers       render2d/carriers.js — projectiles, shells, beams, zones, traps, orbit blades
 *   effects        render2d/fx.js — the game.fx event queue (hits, blasts, deaths, sacrifices…), pooled
 * The projection (render2d/sprites.js): the ground maps 1:1 onto the logical field; things with height lean up the
 * screen a little, so a tower's foot stands exactly on its footprint. Towers and slimes are drawn back to front.
 *
 * Performance: one static image, cached sprites, pooled particles, a reused sort array — no per-frame allocations in
 * the hot loops. Everything is drawn in logical 1280×720 units; the canvas transform handles DPI and scale.
 */
import { W, H, TOWER_R } from '../config.js';
import { THEMES } from '../data/maps.js';
import { mulberry32, hashStr, TAU, shade } from '../util.js';
import { envOf } from './render3d/env/themes.js';
import { SPRITES } from './render2d/sprites.js';
import { paintGroundLayer, composeStatic, setPieces } from './render2d/ground.js';
import { slimeBody, minionBody, blobShadow, SLIME_RS } from './render2d/slimes.js';
import { Towers2D } from './render2d/towers.js';
import { Carriers2D } from './render2d/carriers.js';
import { Fx2D, glowSprite } from './render2d/fx.js';
import { Summons2D } from './render2d/summons.js';

const spriteCache = new Map();
function sprite(key, w, h, draw) {
  let c = spriteCache.get(key);
  if (!c) { c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); spriteCache.set(key, c); }
  return c;
}
export function emojiSprite(emoji, size) {
  return sprite('e' + emoji + size, size * 1.4, size * 1.4, (g, w, h) => {
    g.font = `${size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(emoji, w / 2, h / 2 + size * 0.06);
  });
}

/**
 * Simple flat painting of the map (grass, roads, optional emoji scenery). Kept for tools and thumbnails; the game's
 * own 2D view uses render2d/ground.js and the 3D view render3d/env/ground.js.
 */
export function paintMap(g, opts = {}) {
  opts = { decor: true, gates: true, ...opts };
  const th = THEMES[g.map.theme], c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), rng = mulberry32(hashStr(g.map.id));
  x.fillStyle = th.grass; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 220; i++) { x.fillStyle = i % 2 ? th.grass2 : shade(th.grass, 0.06); x.globalAlpha = 0.35; x.beginPath(); x.ellipse(rng() * W, rng() * H, 20 + rng() * 60, 12 + rng() * 30, rng() * 3, 0, TAU); x.fill(); }
  x.globalAlpha = 1;
  const stroke = (w, col, dash) => { for (const p of g.paths) { x.beginPath(); p.pts.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py))); x.lineWidth = w; x.strokeStyle = col; x.lineJoin = 'round'; x.lineCap = 'round'; x.setLineDash(dash || []); x.stroke(); } x.setLineDash([]); };
  stroke(50, 'rgba(0,0,0,.18)'); stroke(46, th.edge); stroke(40, th.path);
  if (opts.decor) for (const d of g.decor) x.drawImage(emojiSprite(d.emoji, d.size), d.x - d.size * 0.7, d.y - d.size * 0.7);
  return c;
}

const TRAIL_FX = {
  sparkle: { size: 2.5, shape: 'circle', color: () => `hsl(${50 + Math.random() * 20},100%,${70 + Math.random() * 25}%)` },
  hearts: { size: 9, shape: 'text', text: '♥', color: () => '#ff6fb5' },
  fire: { size: 3.5, shape: 'circle', color: () => (Math.random() < 0.5 ? '#ff7043' : '#ffca28') },
};
const byY = (a, b) => a.y - b.y;
const FLY_LIFT = 0.45;              // a flyer at altitude `alt` is drawn alt × FLY_LIFT above its ground shadow

export class Renderer {
  constructor(game, profile) {
    this.game = game; this.profile = profile; this.canvas = null; this.ctx = null; this.scale = 1; this.dpr = 1;
    this.theme = THEMES[game.map.theme]; this.env = envOf(game.map.theme);
    this.weatherParts = Array.from({ length: 120 }, () => ({ x: Math.random() * W, y: Math.random() * H, s: Math.random() }));
    this.t = 0; this.frame = 0;
    this.towers = new Towers2D(this); this.carriers = new Carriers2D(this); this.fx = new Fx2D(this); this.summons = new Summons2D(this);
    this.order = []; this.m = { x: 0, y: 0 };
    this.bg = null; this.bgS = 0; this.bgDirty = true; this.bgAt = -1;
    this.pieces = setPieces(game, this.env).pieces;
    this.off = SPRITES.onChange(() => { if (!this.bgComplete) this.bgDirty = true; });
  }

  // ───────────── renderer interface (shared with Renderer3D) ─────────────
  attach(canvas) { this.canvas = canvas; this.ctx = canvas.getContext('2d'); }
  /** cw/ch: CSS size of the canvas; dpr: backing-store ratio; scale: CSS px per logical px. */
  resize(cw, ch, dpr, scale) {
    this.scale = scale; this.dpr = dpr;
    this.ox = Math.max(0, (cw - W * scale) / 2); this.oy = Math.max(0, (ch - H * scale) / 2);   // field centred in the play area
    this.canvas.width = Math.floor(cw * dpr); this.canvas.height = Math.floor(ch * dpr);
    const S = scale * dpr > 1.3 ? 2 : 1; if (S !== this.bgS) { this.bgS = S; this.bgDirty = true; }
  }
  /** Client (mouse/touch) coordinates → logical field coordinates. */
  pick(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const px = (clientX - r.left - (this.ox || 0)) / this.scale, py = (clientY - r.top - (this.oy || 0)) / this.scale;
    return { x: px, y: py, inside: px >= 0 && py >= 0 && px <= W && py <= H && clientX <= r.right && clientY <= r.bottom };
  }
  pickTower(clientX, clientY) {
    const p = this.pick(clientX, clientY); if (!p.inside) return null;
    return this.game.towers.find((t) => (t.x - p.x) ** 2 + (t.y - p.y) ** 2 < 26 ** 2) || null;
  }
  dispose() { this.off?.(); this.bg = null; }

  // hooks used by the effect and carrier modules
  towerById(id) { for (const t of this.game.towers) if (t.id === id) return t; return null; }
  muzzleOf(t) { return this.towers.muzzleOf(t, this.m); }
  dissolveAt(x, y, ev) { this.towers.dissolveAt(x, y, ev); }

  /** (Re)compose the static layer: the ground is painted once per resolution; scenery is re-laid (at most every 0.3 s) while its sprites arrive. */
  ensureStatic() {
    const S = this.bgS || 1;
    if (!this.ground || this.ground.S !== S) { this.ground = paintGroundLayer(this.game, S); this.bgDirty = true; this.bgAt = -1e9; }
    if (!this.bgDirty) return;
    const now = performance.now(); if (this.bg && now - this.bgAt < 300) return;
    const r = composeStatic(this.game, this.ground);
    this.bg = r.canvas; this.bgComplete = r.complete; this.bgDirty = !r.complete; this.bgAt = now;
  }
  /** Everything visible has its sprites (the dev harness waits for this before taking a screenshot). */
  isReady() {
    this.ensureStatic();
    return !!SPRITES.index && this.bgComplete && SPRITES.settled(this.game.towers.map((t) => this.towers.spriteId(t)));
  }

  // ───────────── frame ─────────────
  draw(dt, ui) {
    const g = this.game, x = this.ctx; this.t += dt; this.frame++;
    this.ensureStatic();
    const k = this.scale * this.dpr, ox = (this.ox || 0) * this.dpr, oy = (this.oy || 0) * this.dpr;
    if (ox > 0 || oy > 0) {   // the frame is wider/taller than 16:9: continue the land beyond the field, dimmed, instead of black bars
      const cw = this.canvas.width, ch = this.canvas.height, s = Math.max(cw / W, ch / H);
      x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.imageSmoothingEnabled = true;
      x.drawImage(this.bg, (cw - W * s) / 2, (ch - H * s) / 2, W * s, H * s);
      x.fillStyle = 'rgba(8,12,10,.55)'; x.fillRect(0, 0, cw, ch);
    }
    x.setTransform(k, 0, 0, k, ox, oy);
    if (ox > 0 || oy > 0) { x.fillStyle = 'rgba(0,0,0,.35)'; x.fillRect(-4, -4, W + 8, H + 8); }   // soft edge so the field reads as the board
    x.save();
    if (g.shake > 0 && this.profile.settings.shake) x.translate((Math.random() - 0.5) * g.shake, (Math.random() - 0.5) * g.shake);
    x.imageSmoothingEnabled = true;
    const bt = x.getTransform(); this.bt = bt;           // the field's transform (scale, DPI, shake): slimes are drawn by composing onto it (no save/restore per slime)
    x.drawImage(this.bg, 0, 0, W, H);
    for (const ev of g.fx) this.fx.dispatch(ev);
    this.fx.budget.num = 0;
    this.fx.update(dt); this.towers.update(dt, this.frame);
    const cot = SPRITES.cot;

    this.portals();
    this.fx.drawDecals(x);
    this.meteorMarks();
    this.carriers.drawGround(x, this.t);
    this.summons.drawGround(x);

    // range of the selected tower / of the tower being placed
    if (ui.selected) { this.marker(ui.selected.x, ui.selected.y, ui.selected.eff.range, '#ffffff', 0.1); this.selRing(ui.selected); }
    if (ui.ghost) this.marker(ui.ghost.x, ui.ghost.y, ui.ghost.range, ui.ghost.ok ? '#86efac' : '#f87171', 0.12);
    const off = ui.offering, asc = ui.ascension;
    if (asc?.tower) {    // Paragon ascension: every tower that may be sacrificed in gold, the ticked ones pulsing fire-red and tied to the tower by a thread of light
      for (const c of asc.candidates || []) {
        const chosen = asc.chosen?.includes(c), r = TOWER_R * (chosen ? 1.45 + 0.12 * Math.sin(this.t * 7) : 1.4);
        if (chosen) { x.save(); x.setLineDash([6, 6]); x.lineDashOffset = -this.t * 20; x.strokeStyle = 'rgba(255,211,90,.75)'; x.lineWidth = 2; x.beginPath(); x.moveTo(c.x, c.y); x.lineTo(asc.tower.x, asc.tower.y); x.stroke(); x.restore(); }
        x.strokeStyle = 'rgba(11,13,20,.5)'; x.lineWidth = 4.5; x.beginPath(); x.arc(c.x, c.y, r, 0, TAU); x.stroke();
        x.strokeStyle = chosen ? '#ff3d2e' : '#ffd166'; x.lineWidth = chosen ? 3 : 2.2; x.stroke();
      }
      x.strokeStyle = '#ffd35a'; x.lineWidth = 3; x.beginPath(); x.arc(asc.tower.x, asc.tower.y, TOWER_R * (1.6 + 0.1 * Math.sin(this.t * 4)), 0, TAU); x.stroke();
    }
    if (off?.temple) {   // Sun Temple offering: altar reach, eligible towers in gold, ticked ones pulsing fire-red
      x.save(); x.setLineDash([10, 7]); x.lineDashOffset = -this.t * 14;
      x.strokeStyle = 'rgba(11,13,20,.5)'; x.lineWidth = 4.5; x.beginPath(); x.arc(off.temple.x, off.temple.y, off.r, 0, TAU); x.stroke();
      x.strokeStyle = '#ffc145'; x.lineWidth = 2.2; x.stroke(); x.restore();
      for (const c of off.candidates || []) {
        const chosen = off.chosen?.includes(c), r = TOWER_R * (chosen ? 1.45 + 0.12 * Math.sin(this.t * 7) : 1.4);
        x.strokeStyle = 'rgba(11,13,20,.5)'; x.lineWidth = 4.5; x.beginPath(); x.arc(c.x, c.y, r, 0, TAU); x.stroke();
        x.strokeStyle = chosen ? '#ff3d2e' : '#ffd166'; x.lineWidth = chosen ? 3 : 2.2; x.stroke();
      }
    }

    // shadows, then towers and ground slimes back to front, then flyers above everything that stands on the ground
    this.towers.drawShadows(x, this.env.dark ? 0.5 : 0.42);
    const ord = this.order; ord.length = 0;
    for (const t of g.towers) ord.push(t);
    for (const e of g.enemies) if (!e.fly) ord.push(e);
    for (const m of g.minions) ord.push(m);
    ord.sort(byY);
    for (const o of ord) { if (o.tiers) this.towers.draw(x, o, ui.selected === o); else if (o.type !== undefined) this.drawEnemy(o); else this.drawMinion(o); }
    this.towers.drawDissolves(x);
    for (const e of g.enemies) if (e.fly) this.drawEnemy(e);
    this.summons.draw(x, this.t, dt);

    // projectiles (+ cosmetic trails from the shop), shells, beams
    const trail = TRAIL_FX[this.profile.trail];
    if (trail && dt > 0) for (const p of g.projectiles) if (Math.random() < 0.25) g.particles.spawn(p.x, p.y, { speed: 8, life: 0.35, size: trail.size, color: trail.color(), shape: trail.shape, text: trail.text });
    this.carriers.drawAir(x, this.t, dt);

    g.particles.draw(x);
    this.fx.draw(x, cot);
    this.meteorsAir();
    for (const e of g.enemies) this.healthBar(e);
    if (ui.ghost) this.towers.ghost(x, ui.ghost);
    this.drawWeather(dt);
    x.restore();
    if (g.flash > 0) { x.fillStyle = `rgba(255,255,255,${g.flash * 0.5})`; x.fillRect(0, 0, W, H); }
    if (this.fx.leak > 0.01) this.vignette(this.fx.leak);
    g.fx.length = 0;
  }

  /** Range marker as in 3D: faint fill gathering at the rim, a bright line with a dark keyline (reads on snow and basalt). */
  marker(cx, cy, r, col, fill) {
    const x = this.ctx; if (r > 2000) return;
    const gr = x.createRadialGradient(cx, cy, r * 0.45, cx, cy, r); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, col);
    x.globalAlpha = fill; x.fillStyle = gr; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill();
    x.globalAlpha = 0.5; x.strokeStyle = '#0b0d14'; x.lineWidth = 4.5; x.stroke();
    x.globalAlpha = 0.92; x.strokeStyle = col; x.lineWidth = 2.2; x.stroke(); x.globalAlpha = 1;
  }
  selRing(t) {
    const x = this.ctx, r = TOWER_R * 1.6;
    x.save(); x.translate(t.x, t.y); x.rotate(this.t * 0.9); x.setLineDash([7, 5]);
    x.strokeStyle = 'rgba(11,13,20,.55)'; x.lineWidth = 4; x.beginPath(); x.arc(0, 0, r, 0, TAU); x.stroke();
    x.strokeStyle = '#ffffff'; x.lineWidth = 2; x.stroke(); x.restore();
  }

  /** Spawn portals' membranes (the arches themselves are in the static layer): a turning swirl inside each arch. */
  portals() {
    const x = this.ctx, cot = SPRITES.cot, col = this.env.swirl || '#7de3ff';
    for (const p of this.pieces) {
      if (p.kind !== 'portal') continue;
      // the membrane is a vertical disc across the road; from above it is a thin ellipse leaning up the screen
      const ux = Math.cos(p.face + Math.PI / 2), uy = Math.sin(p.face + Math.PI / 2), h = 1.62 * 22 * 0.8;
      x.save(); x.setTransform(x.getTransform().multiply(new DOMMatrix([ux, uy, 0, -cot, p.x, p.y - h * cot])));
      x.globalCompositeOperation = 'lighter';
      const w = 2.5 * 22 * 0.8 / 2, hh = 3.3 * 22 * 0.8 / 2;
      x.globalAlpha = 0.85; x.drawImage(glowSprite(col), -w * 1.1, -hh * 1.1, w * 2.2, hh * 2.2);
      x.strokeStyle = col; x.lineWidth = 2.2;
      for (let i = 0; i < 3; i++) { const a = this.t * 2.6 + i * TAU / 3; x.globalAlpha = 0.7; x.beginPath(); x.ellipse(0, 0, w * (0.35 + i * 0.2), hh * (0.35 + i * 0.2), 0, a, a + 2.2); x.stroke(); }
      x.restore();
    }
  }

  meteorMarks() {
    const x = this.ctx, F = this.fx;
    for (let i = F.meteors.length - 1; i >= 0; i--) {
      const m = F.meteors[i]; const k = Math.min(1, m.t / m.d);
      if (m.t > m.d + 0.08) { F.meteors.splice(i, 1); continue; }
      const col = m.solar ? '#ffb627' : '#ff5a3c', pulse = 0.6 + 0.4 * Math.sin(this.t * 14);
      x.globalAlpha = 0.25 + 0.5 * k; x.strokeStyle = col; x.lineWidth = 2; x.setLineDash([10, 6]); x.lineDashOffset = this.t * 30;
      x.beginPath(); x.arc(m.x, m.y, m.r * (1.2 - 0.2 * k), 0, TAU); x.stroke(); x.setLineDash([]);
      x.globalAlpha = (0.12 + 0.2 * k) * pulse; x.fillStyle = col; x.fill();
      x.globalAlpha = 0.8; x.lineWidth = 1.5; x.beginPath(); for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) { x.moveTo(m.x + Math.cos(a) * m.r * 0.25, m.y + Math.sin(a) * m.r * 0.25); x.lineTo(m.x + Math.cos(a) * m.r * 0.6, m.y + Math.sin(a) * m.r * 0.6); } x.stroke();
      x.globalAlpha = 1;
    }
  }
  meteorsAir() {
    const x = this.ctx;
    for (const m of this.fx.meteors) {
      const k = Math.min(1, m.t / m.d); if (k >= 1) continue;
      const e = k * k, px = m.x - (1 - e) * 170, py = m.y - (1 - e) * 420, col = m.solar ? '#ffcf5a' : '#ff7a2a';
      x.globalCompositeOperation = 'lighter';
      const gr = x.createLinearGradient(px, py, px - 50, py - 120); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(255,120,40,0)');
      x.strokeStyle = gr; x.lineWidth = m.solar ? 9 : 12; x.lineCap = 'round'; x.beginPath(); x.moveTo(px, py); x.lineTo(px - 50, py - 120); x.stroke(); x.lineCap = 'butt';
      const s = m.solar ? 18 : 22; x.drawImage(glowSprite(col), px - s, py - s, s * 2, s * 2); x.globalCompositeOperation = 'source-over';
      if (!m.solar) { x.fillStyle = '#3a2a22'; x.beginPath(); x.arc(px, py, 7, 0, TAU); x.fill(); x.fillStyle = '#ff9a4a'; x.beginPath(); x.arc(px + 2, py + 2, 3, 0, TAU); x.fill(); }
      else { x.fillStyle = '#fff6dc'; x.beginPath(); x.arc(px, py, 4.5, 0, TAU); x.fill(); }
    }
  }

  drawEnemy(e) {
    const x = this.ctx, d = e.def, r = e.r || d.r, spr = slimeBody(e.type, d, r);
    const big = d.big, wob = Math.sin(this.t * (big ? 5 : 11) + e.wob) * (e.stunT > 0 ? 0 : 0.07);
    const jumpY = e.jump > 0 ? -Math.sin((e.jump / 0.4) * Math.PI) * 30 : 0;
    const flip = Math.cos(e.a) < -0.1 ? -1 : 1, lift = e.fly ? (e.alt || 40) * FLY_LIFT : 0;
    const sh = blobShadow(), sw = r * (e.fly ? 1.5 : 2.1), shh = sw * 0.62;
    x.globalAlpha = e.fly ? 0.55 : 0.85; x.drawImage(sh, e.x - sw / 2 + (e.fly ? lift * 0.35 : 2), e.y + r * 0.55 - shh / 2 + (e.fly ? r * 0.2 : 0), sw, shh); x.globalAlpha = 1;
    if (e.slowF > 0 && e.stunT <= 0 && !e.fly) { x.fillStyle = 'rgba(214,150,30,.45)'; x.beginPath(); x.ellipse(e.x, e.y + r * 0.6, r * 1.05, r * 0.42, 0, 0, TAU); x.fill(); }
    const cy = e.y + jumpY - lift, bt = this.bt, sx = flip * (1 + wob), sy = 1 - wob;
    if (bt) x.setTransform(bt.a * sx, 0, 0, bt.d * sy, bt.e + bt.a * e.x, bt.f + bt.d * cy); else { x.save(); x.translate(e.x, cy); x.scale(sx, sy); }
    if (e.phase) x.globalAlpha = 0.45;
    x.drawImage(spr.c, -spr.ox, -spr.oy, spr.c.width / SLIME_RS, spr.c.height / SLIME_RS);
    if (e.hitT > 0) { x.globalCompositeOperation = 'lighter'; x.globalAlpha = Math.min(0.7, e.hitT * 6); x.drawImage(spr.c, -spr.ox, -spr.oy, spr.c.width / SLIME_RS, spr.c.height / SLIME_RS); x.globalCompositeOperation = 'source-over'; }
    if (bt) x.setTransform(bt); else x.restore(); x.globalAlpha = 1;
    if (e.draining > 0 && e.drainTo) {     // Hollowmaw drinking a summon's or minion's strength: a dark, crawling tether
      const to = e.drainTo, ty = to.y - (to.alt || 0) * 0.45; x.save(); x.setLineDash([4, 5]); x.lineDashOffset = this.t * 30;
      x.strokeStyle = 'rgba(138,61,255,.85)'; x.lineWidth = 2.2; x.beginPath(); x.moveTo(e.x, cy); x.lineTo(to.x, ty); x.stroke(); x.restore();
    }
    if (e.capT > 0) { x.strokeStyle = `rgba(255,255,255,${(e.capT / 0.25).toFixed(2)})`; x.lineWidth = 2.5; x.beginPath(); x.arc(e.x, cy, r + 3 + (1 - e.capT / 0.25) * 8, 0, TAU); x.stroke(); }   // Bulwark: a capped hit ripples off its ward
    // what changes every frame
    if (e.shield > 0 || e.shieldBreakT > 0) this.shield(e.x, cy, r, e.shield / Math.max(1, e.shieldMax));
    if (e.type === 'blink') { x.strokeStyle = '#f2a6ff'; x.lineWidth = 1.6; x.globalAlpha = 0.8; x.beginPath(); x.ellipse(e.x, cy - r * 0.1, r * 1.25, r * 0.4, this.t * 2.5, 0, TAU); x.stroke(); x.globalAlpha = 1; }
    if (e.phase) { x.strokeStyle = 'rgba(200,200,255,.6)'; x.setLineDash([3, 3]); x.lineWidth = 1.5; x.beginPath(); x.arc(e.x, cy, r + 3, 0, TAU); x.stroke(); x.setLineDash([]); }
    if (e.fortified) { x.strokeStyle = '#90a4ae'; x.lineWidth = 3; x.beginPath(); x.arc(e.x, cy, r + 1, Math.PI * 1.05, Math.PI * 1.95); x.stroke(); }
    if (e.regen || d.heal) { const p = (this.t * 1.2 + e.wob) % 1; x.globalAlpha = 1 - p; x.fillStyle = '#76ff03'; x.fillRect(e.x + r * 0.7 - 1.2, cy - r * 0.6 - p * 10 - 3.5, 2.4, 7); x.fillRect(e.x + r * 0.7 - 3.5, cy - r * 0.6 - p * 10 - 1.2, 7, 2.4); x.globalAlpha = 1; }
    if (e.swift) { x.strokeStyle = 'rgba(255,255,255,.65)'; x.lineWidth = 1.5; for (let i = -1; i <= 1; i++) { x.beginPath(); x.moveTo(e.x - (r + 4) * flip, cy + i * 4); x.lineTo(e.x - (r + 13) * flip, cy + i * 4); x.stroke(); } }
    if (e.stunT > 0) { x.fillStyle = '#fff27a'; for (let i = 0; i < 3; i++) { const a = this.t * 6 + i * TAU / 3; this.towers.star(x, e.x + Math.cos(a) * r * 0.8, cy - r - 2 + Math.sin(a) * r * 0.25, 2.4); } x.fillStyle = 'rgba(160,220,255,.25)'; x.beginPath(); x.arc(e.x, cy, r + 2, 0, TAU); x.fill(); }
    if (e.dotT > 0 && Math.random() < 0.15) this.game.particles.spawn(e.x, cy - r * 0.5, { a: -Math.PI / 2, speed: 30, life: 0.4, size: 3, color: e.dotType === 'fire' ? '#ff7043' : '#ab47bc' });
    if (e.shiny && Math.random() < 0.2) this.game.particles.spawn(e.x + (Math.random() - 0.5) * r * 2, cy + (Math.random() - 0.5) * r * 2, { speed: 10, life: 0.5, size: 3, color: '#fff59d' });
    if (e.pumpkin) x.drawImage(emojiSprite('🎃', Math.round(r * 1.1)), e.x - r * 0.75, cy - r * 1.75);
    if (e.type === 'golden') { x.strokeStyle = `rgba(255,236,130,${0.5 + Math.sin(this.t * 10) * 0.3})`; x.lineWidth = 2.5; x.beginPath(); x.arc(e.x, cy, r + 4, 0, TAU); x.stroke(); }
    if (e.half || e.shieldT > 0) { x.strokeStyle = e.half ? 'rgba(168,85,247,.8)' : 'rgba(79,195,247,.9)'; x.lineWidth = 3; x.beginPath(); x.arc(e.x, cy, r + 6 + Math.sin(this.t * 6) * 2, 0, TAU); x.stroke(); }
    if (d.boss) { x.globalCompositeOperation = 'lighter'; x.globalAlpha = 0.25 + 0.1 * Math.sin(this.t * 3); const s = r * 1.9; x.drawImage(glowSprite(e.type === 'abyss' ? '#b14dff' : d.color), e.x - s, cy - s, s * 2, s * 2); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; }
  }

  /** Energy shield: a hex-cell bubble whose strength shows in its opacity. */
  shield(cx, cy, r, f) {
    const x = this.ctx, R = r + 5;
    x.globalAlpha = 0.18 + 0.3 * f; x.fillStyle = '#5fd7ff'; x.beginPath(); x.arc(cx, cy, R, 0, TAU); x.fill();
    x.globalAlpha = 0.45 + 0.45 * f; x.strokeStyle = '#bff3ff'; x.lineWidth = 1.6; x.stroke();
    x.globalAlpha = 0.35 * f; x.lineWidth = 0.8; x.beginPath();
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + this.t * 0.6, q = R * 0.55; x.moveTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q); x.lineTo(cx + Math.cos(a + Math.PI / 3) * q, cy + Math.sin(a + Math.PI / 3) * q); x.moveTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q); x.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); }
    x.stroke(); x.globalAlpha = 0.8; x.fillStyle = '#ffffff'; x.beginPath(); x.ellipse(cx - R * 0.45, cy - R * 0.5, R * 0.22, R * 0.1, -0.6, 0, TAU); x.fill(); x.globalAlpha = 1;
  }

  drawMinion(m) {
    const x = this.ctx, r = m.r || 10, b = minionBody(m.emoji, r), bob = Math.abs(Math.sin(this.t * 12 + m.d)) * 1.8;
    const sh = blobShadow(); x.globalAlpha = 0.8; x.drawImage(sh, m.x - r, m.y + r * 0.4 - r * 0.35, r * 2, r * 0.7); x.globalAlpha = 1;
    x.drawImage(b.c, m.x - b.ox, m.y - b.oy - bob, b.c.width / SLIME_RS, b.c.height / SLIME_RS);
    if (m.hp < m.maxHp) { x.fillStyle = 'rgba(10,12,20,.75)'; x.fillRect(m.x - 11.5, m.y - r * 1.4 - 1.5, 23, 5); x.fillStyle = '#64b5f6'; x.fillRect(m.x - 10, m.y - r * 1.4, 20 * Math.max(0, m.hp / m.maxHp), 2.5); }
  }

  healthBar(e) {
    const d = e.def; if (!((d.big || d.hp > 3) && e.hp < e.maxHp)) return;
    const x = this.ctx, r = e.r || d.r, w = Math.min(70, r * 1.6), cy = e.y - (e.fly ? (e.alt || 40) * FLY_LIFT : 0) - r - 10, f = Math.max(0, e.hp / e.maxHp);
    x.fillStyle = 'rgba(10,12,20,.75)'; x.beginPath(); x.roundRect(e.x - w / 2 - 1.5, cy - 1.5, w + 3, 6, 3); x.fill();
    x.fillStyle = d.boss ? '#ef5350' : f > 0.5 ? '#66bb6a' : f > 0.25 ? '#ffca28' : '#ff7043'; x.beginPath(); x.roundRect(e.x - w / 2, cy, w * f, 3, 1.5); x.fill();
    if (e.shieldMax > 0 && e.shield > 0) { x.fillStyle = '#7fe0ff'; x.fillRect(e.x - w / 2, cy + 3.2, w * e.shield / e.shieldMax, 1.3); }
  }

  vignette(k) {
    const x = this.ctx, gr = x.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.7);
    gr.addColorStop(0, 'rgba(230,20,10,0)'); gr.addColorStop(1, `rgba(230,20,10,${0.45 * k})`); x.fillStyle = gr; x.fillRect(0, 0, W, H);
  }

  drawWeather(dt) {
    const x = this.ctx, w = this.game.weather;
    if (w === 'rain' || w === 'storm') {
      x.strokeStyle = 'rgba(190,210,240,.38)'; x.lineWidth = 1.2; x.beginPath();
      for (const p of this.weatherParts) { p.y += (700 + p.s * 400) * dt; p.x -= 120 * dt; if (p.y > H) { p.y = -10; p.x = Math.random() * (W + 200); } x.moveTo(p.x, p.y); x.lineTo(p.x - 4, p.y + 14); }
      x.stroke(); x.fillStyle = w === 'storm' ? 'rgba(15,18,40,.22)' : 'rgba(30,40,60,.08)'; x.fillRect(0, 0, W, H);
    } else if (w === 'snow') {
      x.fillStyle = 'rgba(255,255,255,.85)';
      for (const p of this.weatherParts) { p.y += (40 + p.s * 50) * dt; p.x += Math.sin(this.t + p.s * 10) * 20 * dt; if (p.y > H) { p.y = -5; p.x = Math.random() * W; } x.beginPath(); x.arc(p.x, p.y, 1.2 + p.s * 1.6, 0, TAU); x.fill(); }
    } else if (w === 'fog') {
      const g = x.createRadialGradient(W / 2, H / 2, 150, W / 2, H / 2, 800); g.addColorStop(0, 'rgba(230,230,240,0.05)'); g.addColorStop(1, 'rgba(230,230,240,0.55)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    } else if (w === 'heat') {
      x.fillStyle = `rgba(255,150,50,${0.06 + Math.sin(this.t * 2) * 0.02})`; x.fillRect(0, 0, W, H);
    }
  }
}
