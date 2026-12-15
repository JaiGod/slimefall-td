/**
 * render2d/towers.js — towers, heroes and fusions in the Classic 2D view, drawn from the baked model sprites.
 *
 * A tower is drawn in up to four layers, each a frame of its atlas (render2d/sprites.js):
 *   shadow  the model's own ground shadow (baked with the 3D sun), plus the turret's silhouette shadow, which turns with it
 *   body    the base, lit like the 3D model
 *   turret  turned to the tower's aim (eased like the 3D turret); mirrored when aiming left so figures stay upright
 *   glow    the model's self-lit parts, added as light: a steady idle glow, flaring on every shot and with t.heat
 * plus the rank plate (I–V like the 3D badges), veteran stars, stun and frenzy marks.
 * While an atlas is still loading, a plain stone plinth with the tower's icon stands in for a moment.
 */
import { TOWER_R } from '../../config.js';
import { TAU, shade } from '../../util.js';
import { SPRITES, drawFrame, silhouette } from './sprites.js';
import { glowSprite } from './fx.js';

const AIMS = new Set(['proj', 'beam', 'mortar', 'siegebeam']);
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
const LEVEL_COLORS = ['', '#9ca3af', '#6ee7a0', '#5cc8ff', '#c9a0ff', '#ffc940'];
const FALLBACK = {};                                  // sprite id stand-ins for models that have none yet (none at present)

/** Nearest of the 8 baked headings of an upright turret (heading i aims at i·45°). */
const dirOf = (a) => ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;

const badgeC = new Map();
/** Rank plate (dark pill, level-coloured rim and numeral) with veteran stars above, at 2× for hi-dpi. */
function badge(label, stars, color) {
  const key = label + '|' + stars + '|' + color; let c = badgeC.get(key); if (c) return c;
  c = document.createElement('canvas'); c.width = 64; c.height = 44; const g = c.getContext('2d'); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  if (label) {
    g.font = '900 19px system-ui, "Segoe UI", Roboto, sans-serif'; const w = Math.max(28, Math.min(60, g.measureText(label).width + 16)), h = 22, top = 44 - h - 2;
    g.fillStyle = 'rgba(10,13,24,.9)'; g.strokeStyle = color; g.lineWidth = 3; g.beginPath(); g.roundRect(32 - w / 2, top, w, h, 8); g.fill(); g.stroke();
    g.fillStyle = color; g.fillText(label, 32, top + h / 2 + 1);
  }
  if (stars) { g.font = '900 15px system-ui, sans-serif'; const s = '★'.repeat(stars), y = label ? 10 : 34; g.strokeStyle = 'rgba(10,13,24,.9)'; g.lineWidth = 4; g.strokeText(s, 32, y); g.fillStyle = '#ffd54f'; g.fillText(s, 32, y); }
  badgeC.set(key, c); return c;
}

export class Towers2D {
  constructor(r) {
    this.r = r; this.state = new Map(); this.dissolves = [];
    this.icon = new Map();
  }
  spriteId(t) { const id = t.def.id; return SPRITES.meta(id) ? id : FALLBACK[id] || id; }
  st(t) {
    let s = this.state.get(t.id);
    if (!s) { s = { yaw: t.angle, vis: t.vis || 1, pop: 0, born: 0, x: t.x, y: t.y, def: t.def, seen: 0, flare: 0 }; this.state.set(t.id, s); }
    return s;
  }
  /** Per-frame bookkeeping (aim easing, level pops, forgetting sold towers). */
  update(dt, frame) {
    const g = this.r.game;
    for (const t of g.towers) {
      const s = this.st(t); s.seen = frame; s.x = t.x; s.y = t.y; s.def = t.def;
      if ((t.vis || 1) !== s.vis) { s.vis = t.vis || 1; s.pop = 1; }
      s.pop = Math.max(0, s.pop - dt * 2.8); s.born = Math.min(1, s.born + dt * 5);
      let d = t.angle - s.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); s.yaw += d * Math.min(1, dt * 16);
      s.flare = Math.max(t.recoil || 0, s.flare - dt * 4);
    }
    for (const [id, s] of this.state) if (s.seen !== frame) this.state.delete(id);
    for (let i = this.dissolves.length - 1; i >= 0; i--) if ((this.dissolves[i].t += dt) > 1.4) this.dissolves.splice(i, 1);
  }
  /** Called by the fx layer when a tower is offered to the Sun God Temple: keep drawing it while it dissolves. */
  dissolveAt(x, y, ev) {
    let best = null, bd = 64;
    for (const s of this.state.values()) { const d = (s.x - x) ** 2 + (s.y - y) ** 2; if (d < bd && !this.r.game.towers.some((t) => t.x === s.x && t.y === s.y)) { bd = d; best = s; } }
    const def = best?.def || (ev.def ? { id: ev.def } : null); if (!def) return;
    this.dissolves.push({ id: SPRITES.meta(def.id) ? def.id : FALLBACK[def.id] || def.id, vis: best?.vis || ev.vis || 1, x, y, yaw: best?.yaw || 0, t: 0, emoji: def.emoji });
  }

  level(e, t, vis) { const L = e.meta.levels; return L[vis] || L[Math.max(...Object.keys(L).map(Number).filter((k) => k <= vis))] || L[Object.keys(L)[0]]; }
  scale(t, s) { const e = 1 - (1 - s.born) ** 3; return Math.max(0.01, e * (1 + 0.28 * Math.sin(s.pop * Math.PI) * s.pop)) * (t.fusion ? 1.18 : 1); }

  drawShadows(g, alpha) {
    const sun = SPRITES.sun, cot = SPRITES.cot;
    g.globalAlpha = alpha;
    for (const t of this.r.game.towers) {
      const e = SPRITES.get(this.spriteId(t)); if (!e) continue;
      const s = this.st(t), L = this.level(e, t, t.vis || 1), k = this.scale(t, s);
      drawFrame(g, e.img, L.shadow, t.x, t.y, k);
      const tu = L.turret;
      if (tu) {                                   // the turret's shadow falls where its pivot's shadow does, turned with it
        const h = tu.h * k, px = t.x + tu.pivot[0] * k - h * sun[0] / sun[1], py = t.y + tu.pivot[1] * k - h * sun[2] / sun[1] + h * cot;
        if (tu.dirs) { const f = tu.dirs[dirOf(s.yaw)].body; if (f) { const c = silhouette(e.img, f); g.drawImage(c, px + f.o[0] * k, py + f.o[1] * k, f.s[0] * k, f.s[1] * k); } }
        else if (tu.body) this.turret(g, silhouette(e.img, tu.body), tu.body, px, py, s.yaw, k, true);
      }
    }
    g.globalAlpha = 1;
  }

  /** A level's turret (either kind) for a tower anchored at (x, y). */
  anyTurret(g, img, tu, x, y, a, k) {
    if (!tu) return; const px = x + tu.pivot[0] * k, py = y + tu.pivot[1] * k;
    if (tu.dirs) drawFrame(g, img, tu.dirs[dirOf(a)].body, px, py, k); else if (tu.body) this.turret(g, img, tu.body, px, py, a, k);
  }
  /** Draw a turret frame at pivot (x, y), aimed at angle a; mirrored for the left half so it is never upside down. */
  turret(g, img, f, x, y, a, k, isCanvas = false) {
    const left = Math.cos(a) < 0, r = f.r, sx = isCanvas ? 0 : r[0], sy = isCanvas ? 0 : r[1];
    g.save(); g.translate(x, y); g.rotate(left ? a - Math.PI : a); if (left) g.scale(-1, 1);
    g.drawImage(img, sx, sy, r[2], r[3], f.o[0] * k, f.o[1] * k, f.s[0] * k, f.s[1] * k); g.restore();
  }

  draw(g, t, sel) {
    const s = this.st(t), id = this.spriteId(t), e = SPRITES.get(id);
    if (!e) { this.standIn(g, t, sel); return; }
    const L = this.level(e, t, t.vis || 1), k = this.scale(t, s);
    drawFrame(g, e.img, L.body, t.x, t.y, k);
    const aims = (AIMS.has(t.eff.kind) && !t.eff.radial) || (t.eff.kind === 'aoe' && t.eff.cone);
    const tu = L.turret, px = tu ? t.x + tu.pivot[0] * k : 0, py = tu ? t.y + tu.pivot[1] * k : 0, yaw = aims ? s.yaw : 0;
    const dir = tu?.dirs ? tu.dirs[dirOf(yaw)] : null;
    if (dir) drawFrame(g, e.img, dir.body, px, py, k); else if (tu?.body) this.turret(g, e.img, tu.body, px, py, yaw, k);
    // self-lit parts: an idle glow (what bloom does in 3D), flaring with each shot and with sustained heat
    const heat = Math.max(s.flare, t.heat || 0, t.frenzyT > 0 ? 0.6 : 0), stun = t.stun > 0 ? 0.2 : 1;
    if (L.glow || tu?.glow || dir?.glow) {
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = Math.min(1, (0.28 + heat * 0.72) * stun);
      if (L.glow) drawFrame(g, e.img, L.glow, t.x, t.y, k);
      if (dir?.glow) drawFrame(g, e.img, dir.glow, px, py, k); else if (tu?.glow) this.turret(g, e.img, tu.glow, px, py, yaw, k);
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    }
    if (t.radiance > 0) this.radiance(g, t, L, k);
    this.marks(g, t, L, k, sel);
  }

  /** Sun God Temple: Radiance (sacrifices absorbed) shows as a standing corona over the altar and a gold ground halo. */
  radiance(g, t, L, k) {
    const r = t.radiance, time = this.r.t, top = L.top * k;
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.18 + 0.22 * r; const s = (30 + 26 * r) * (1 + 0.05 * Math.sin(time * 2.2));
    g.drawImage(glowSprite('#ff9020'), t.x - s, t.y + top * 0.55 - s, s * 2, s * 2);
    g.globalAlpha = 0.25 + 0.35 * r; g.strokeStyle = '#ffd36b'; g.lineWidth = 1.5;
    for (let i = 0; i < 8; i++) { const a = time * 0.4 + (i / 8) * TAU, r0 = 10 + 4 * r, r1 = r0 + 8 + 10 * r * (0.6 + 0.4 * Math.sin(time * 3 + i)); g.beginPath(); g.moveTo(t.x + Math.cos(a) * r0, t.y + top * 0.55 + Math.sin(a) * r0); g.lineTo(t.x + Math.cos(a) * r1, t.y + top * 0.55 + Math.sin(a) * r1); g.stroke(); }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }

  marks(g, t, L, k, sel) {
    const top = t.y + L.top * k - 3, time = this.r.t;
    const label = t.hero ? String(t.level) : (t.vis || 1) > 1 ? ROMAN[t.vis] : '', stars = Math.min(3, t.stars || 0);
    if (label || stars) { const b = badge(label, stars, t.hero ? '#80deea' : LEVEL_COLORS[t.vis || 1]); g.drawImage(b, t.x - 16, top - 22, 32, 22); }
    if (t.stun > 0) { g.fillStyle = '#fff27a'; for (let i = 0; i < 3; i++) { const a = time * 5 + i * TAU / 3; this.star(g, t.x + Math.cos(a) * 11, top - 4 + Math.sin(a) * 3.5, 2.6); } }
    if (t.frenzyT > 0) { g.strokeStyle = 'rgba(255,82,82,.85)'; g.lineWidth = 2; g.beginPath(); g.ellipse(t.x, t.y, TOWER_R + 5 + Math.sin(time * 18) * 1.5, (TOWER_R + 5) * 0.8, 0, 0, TAU); g.stroke(); }
    if (this.r.game.cfg.coop) { g.fillStyle = t.owner ? '#42a5f5' : '#ef5350'; g.strokeStyle = '#111'; g.lineWidth = 1; g.beginPath(); g.arc(t.x + TOWER_R * 0.85, t.y + TOWER_R * 0.55, 3.5, 0, TAU); g.fill(); g.stroke(); }
  }
  star(g, x, y, r) { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.closePath(); g.fill(); }

  /** While its atlas loads (a fraction of a second): a dressed-stone plinth in the tower's colour with its icon. */
  standIn(g, t, sel) {
    const R = t.fusion ? TOWER_R + 4 : TOWER_R, c = t.def.color || '#888';
    g.fillStyle = 'rgba(0,0,0,.25)'; g.beginPath(); g.ellipse(t.x + 4, t.y + 3, R * 1.05, R * 0.8, 0, 0, TAU); g.fill();
    const gr = g.createLinearGradient(t.x, t.y - R, t.x, t.y + R); gr.addColorStop(0, '#b9bec6'); gr.addColorStop(1, '#6b7079'); g.fillStyle = gr; g.beginPath(); g.arc(t.x, t.y, R, 0, TAU); g.fill();
    g.fillStyle = shade(c, -0.1); g.beginPath(); g.arc(t.x, t.y - 3, R * 0.68, 0, TAU); g.fill();
    g.font = `${t.fusion ? 22 : 18}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t.def.emoji, t.x, t.y - 3);
  }

  /** Offered towers fade into a column of gold. */
  drawDissolves(g) {
    for (const d of this.dissolves) {
      const e = SPRITES.get(d.id); if (!e) continue;
      const L = this.level(e, null, d.vis), u = Math.min(1, d.t / 1.2), lift = -u * u * 14, a = 1 - u;
      g.globalAlpha = a; drawFrame(g, e.img, L.body, d.x, d.y + lift, 1 - u * 0.15);
      this.anyTurret(g, e.img, L.turret, d.x, d.y + lift, d.yaw, 1 - u * 0.15);
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = Math.sin(u * Math.PI) * 0.9;
      drawFrame(g, e.img, L.body, d.x, d.y + lift, 1 - u * 0.15);
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    }
  }

  /** Where tower t's shots leave from, in field coordinates (for muzzle flashes and beams). */
  muzzleOf(t, out = { x: 0, y: 0 }) {
    const e = SPRITES.get(this.spriteId(t));
    if (!e) { out.x = t.x; out.y = t.y - 14; return out; }
    const L = this.level(e, t, t.vis || 1), s = this.st(t), m = L.muzzles[(s.mi = ((s.mi || 0) + 1) % L.muzzles.length)] || L.muzzles[0], k = this.scale(t, s);
    if (m.t && L.turret?.dirs) { const d = L.turret.dirs[dirOf(s.yaw)], o = d.mz || m.o; out.x = t.x + (L.turret.pivot[0] + o[0]) * k; out.y = t.y + (L.turret.pivot[1] + o[1]) * k; }
    else if (m.t && L.turret) {
      const a = s.yaw, left = Math.cos(a) < 0, ox = left ? -m.o[0] : m.o[0], ra = left ? a - Math.PI : a, c = Math.cos(ra), sn = Math.sin(ra);
      out.x = t.x + (L.turret.pivot[0] + ox * c - m.o[1] * sn) * k; out.y = t.y + (L.turret.pivot[1] + ox * sn + m.o[1] * c) * k;
    } else { out.x = t.x + m.o[0] * k; out.y = t.y + m.o[1] * k; }
    return out;
  }

  /** Placement ghost: the level-1 model, translucent, over a green or red footprint. */
  ghost(g, gh) {
    g.fillStyle = gh.ok ? 'rgba(134,239,172,.28)' : 'rgba(248,113,113,.38)'; g.strokeStyle = gh.ok ? 'rgba(134,239,172,.9)' : 'rgba(248,113,113,.95)'; g.lineWidth = 2;
    g.beginPath(); g.arc(gh.x, gh.y, TOWER_R, 0, TAU); g.fill(); g.stroke();
    const id = SPRITES.meta(gh.id) ? gh.id : FALLBACK[gh.id] || gh.id, e = SPRITES.get(id);
    g.globalAlpha = 0.72;
    if (e) { const L = this.level(e, null, Number(Object.keys(e.meta.levels)[0])); drawFrame(g, e.img, L.body, gh.x, gh.y); this.anyTurret(g, e.img, L.turret, gh.x, gh.y, 0, 1); }
    else if (gh.emoji) { g.font = '20px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(gh.emoji, gh.x, gh.y); }
    g.globalAlpha = 1;
  }
}
