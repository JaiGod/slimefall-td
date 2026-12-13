/**
 * render3d/towers.js — tower models.
 *
 * Each tower is a Blender-authored GLB (tools/blender/, docs/ASSETS.md) whose nodes carry
 * custom properties that this layer animates:
 *   lv_min / lv_max  node is visible only while lv_min <= level <= lv_max  (level evolution)
 *   spin, spin_axis  continuous rotation (rad/s) about the node's Blender-local axis (default Z = up)
 *   bob, bob_speed   vertical float (metres)
 *   recoil           kick-back distance (metres, along the turret's -X) when the tower fires
 *   glow             emissive boost when the tower fires / heats up
 *   pulse            idle scale breathing (fraction)
 * A node named "turret" yaws to face the tower's target (models aim along +X).
 * Until a model has loaded (or if none exists) a neutral plinth + icon stands in.
 */
import * as THREE from 'three';
import { TOWER_R } from '../../config.js';
import { TOWER_MAP } from '../../data/towers.js';
import { HERO_MAP } from '../../data/heroes.js';

const AIMS = new Set(['proj', 'beam', 'mortar']);
const TAU = Math.PI * 2;

/** GLB key for a tower definition id ("pebble", "hero:mossa", "fusion:steam"). */
export function modelKey(defId) {
  if (defId.startsWith('hero:')) return `heroes/${defId.slice(5)}.glb`;
  if (defId.startsWith('fusion:')) return `fusions/${defId.slice(7)}.glb`;
  return `towers/${defId}.glb`;
}

const iconCache = new Map();
function iconTexture(emoji) {
  let t = iconCache.get(emoji);
  if (!t) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    g.font = '96px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(emoji, 64, 70);
    t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; iconCache.set(emoji, t);
  }
  return t;
}
const badgeCache = new Map();
function badgeTexture(label, stars, color) {
  const key = label + '|' + stars + '|' + color; let t = badgeCache.get(key);
  if (!t) {
    const c = document.createElement('canvas'); c.width = 160; c.height = 96; const g = c.getContext('2d');
    if (label) {
      g.fillStyle = 'rgba(12,16,28,.82)'; g.strokeStyle = color; g.lineWidth = 5;
      g.beginPath(); g.roundRect(44, 34, 72, 46, 12); g.fill(); g.stroke();
      g.font = '800 34px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText(label, 80, 59);
    }
    if (stars) { g.font = '26px system-ui, sans-serif'; g.textAlign = 'center'; g.fillStyle = '#ffd54f'; g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 4; const s = '★'.repeat(stars); g.strokeText(s, 80, 24); g.fillText(s, 80, 24); }
    t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; badgeCache.set(key, t);
  }
  return t;
}
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
const LEVEL_COLORS = ['', '#9ca3af', '#4ade80', '#38bdf8', '#c084fc', '#fbbf24'];

/** Scene-graph wrapper for one tower (also used for the placement ghost and UI previews). */
export class TowerView {
  constructor(ctx, defId, color, emoji) {
    this.ctx = ctx; this.defId = defId; this.color = color; this.emoji = emoji;
    this.group = new THREE.Group(); this.key = modelKey(defId);
    this.model = null; this.level = 0; this.yaw = 0; this.pop = 0; this.born = 0; this.top = 2.4;
    this.gated = []; this.spins = []; this.bobs = []; this.recoils = []; this.glows = []; this.pulses = []; this.muzzles = []; this.turret = null; this.muzzleI = 0;
    this.setPlaceholder();
  }

  setPlaceholder() {
    const g = new THREE.Group(), M = this.ctx.M, col = new THREE.Color(this.color || '#888');
    const stone = new THREE.MeshStandardMaterial({ color: 0x8a8f98, roughness: 0.9 });
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1, 0.35, 8), stone); plinth.position.y = 0.175;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.62, 1.1, 8), new THREE.MeshStandardMaterial({ color: col, roughness: 0.6 })); post.position.y = 0.9;
    const icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(this.emoji || '❔'), depthWrite: false })); icon.scale.set(1.7, 1.7, 1); icon.position.y = 2.1;
    for (const m of [plinth, post]) { m.castShadow = true; m.receiveShadow = true; }
    g.add(plinth, post, icon); g.scale.setScalar(M); this.placeholder = g; this.group.add(g);
  }

  /** Swap in the real model once loaded. */
  tryLoad() {
    if (this.model || this.missing) return;
    const inst = this.ctx.assets.instance(this.key);
    if (inst === null && this.ctx.assets.cache.get(this.key) === null) { this.missing = true; return; }
    if (!inst) return;
    this.group.remove(this.placeholder); this.placeholder = null;
    inst.scale.setScalar(this.ctx.M); this.model = inst; this.group.add(inst);
    inst.traverse((o) => {
      const u = o.userData || {};
      if (o.name === 'turret') this.turret = o;
      if (o.name.startsWith('muzzle')) this.muzzles.push(o);
      if (u.lv_min != null || u.lv_max != null) this.gated.push(o);
      if (u.spin) this.spins.push({ o, v: u.spin, axis: (u.spin_axis || 'Z').toUpperCase() });
      if (u.bob) this.bobs.push({ o, amp: u.bob, sp: u.bob_speed || 1.6, y: o.position.y, ph: Math.random() * TAU });
      if (u.recoil) this.recoils.push({ o, d: u.recoil, x: o.position.x });
      if (u.pulse) this.pulses.push({ o, amp: u.pulse, s: o.scale.x, ph: Math.random() * TAU });
      if (u.glow && o.isMesh) {
        o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
        for (const m of [].concat(o.material)) if (m.emissive) this.glows.push({ m, base: m.emissiveIntensity, k: u.glow });
      }
    });
    const lv = this.level; this.level = 0; this.setLevel(lv || 1, true);
  }

  setLevel(level, silent) {
    if (level === this.level) return;
    if (!silent && this.level) this.pop = 1;
    this.level = level;
    for (const o of this.gated) { const u = o.userData; o.visible = (u.lv_min == null || level >= u.lv_min) && (u.lv_max == null || level <= u.lv_max); }
    if (this.model) this.top = visibleTop(this.model);
  }

  setGhost(ok) {
    const tint = ok ? 0x9dffb0 : 0xff6b6b;
    if (this.ghostOk === ok) return; this.ghostOk = ok;
    this.group.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.userData._ghost) { o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone(); o.userData._ghost = true; o.castShadow = false; }
      for (const m of [].concat(o.material)) { m.transparent = true; m.opacity = 0.62; m.depthWrite = false; if (m.emissive) { m.emissive.setHex(tint); m.emissiveIntensity = 0.35; } }
    });
  }

  /** s: { angle, recoil, aims, heat, frenzy, stun } */
  animate(dt, time, s) {
    this.tryLoad();
    this.born = Math.min(1, this.born + dt * 5);
    this.pop = Math.max(0, this.pop - dt * 2.8);
    const e = 1 - (1 - this.born) ** 3, sc = e * (1 + 0.28 * Math.sin(this.pop * Math.PI) * this.pop);
    this.group.scale.setScalar(Math.max(0.001, sc));
    if (this.turret && s.aims) {
      let d = -s.angle - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * 16); this.turret.rotation.y = this.yaw;
    }
    const rc = Math.max(0, s.recoil || 0), kick = rc * rc;
    for (const r of this.recoils) r.o.position.x = r.x - r.d * kick;
    const still = s.stun > 0 ? 0 : 1, fast = s.frenzy > 0 ? 2.2 : 1;
    for (const p of this.spins) { const a = p.v * dt * still * fast; if (p.axis === 'X') p.o.rotation.x += a; else if (p.axis === 'Y') p.o.rotation.z -= a; else p.o.rotation.y += a; }
    for (const b of this.bobs) b.o.position.y = b.y + Math.sin(time * b.sp + b.ph) * b.amp * still;
    for (const p of this.pulses) p.o.scale.setScalar(p.s * (1 + Math.sin(time * 2.4 + p.ph) * p.amp));
    const hot = Math.max(rc, s.heat || 0) + (s.frenzy > 0 ? 0.6 : 0);
    for (const g of this.glows) g.m.emissiveIntensity = g.base * (1 + g.k * hot * 2.5) * (s.stun > 0 ? 0.15 : 1);
  }
}

function isShown(o) { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true; }

function visibleTop(root) {
  const box = new THREE.Box3(), tmp = new THREE.Box3(); let any = false;
  root.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), m = new THREE.Matrix4();
  const walk = (o) => {
    if (!o.visible) return;
    if (o.isMesh) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); m.multiplyMatrices(inv, o.matrixWorld); tmp.copy(o.geometry.boundingBox).applyMatrix4(m); box.union(tmp); any = true; }
    for (const c of o.children) walk(c);
  };
  walk(root);
  return any ? box.max.y : 2.4;
}

export class TowerLayer {
  constructor(ctx) {
    this.ctx = ctx;
    /** World position an attack leaves this tower from (a visible "muzzle*" node, else near the top of the model). */
    ctx.muzzleOf = (t, out = new THREE.Vector3()) => {
      const v = this.views.get(t.id);
      if (v) { const ms = v.muzzles.filter(isShown); if (ms.length) return ms[v.muzzleI++ % ms.length].getWorldPosition(out); return out.set(t.x, v.top * ctx.M * 0.8, t.y); }
      return out.set(t.x, 34, t.y);
    }; this.views = new Map(); this.root = new THREE.Group(); ctx.scene.add(this.root);
    // selection ring + range disc (shared, re-scaled per use)
    const ringG = new THREE.RingGeometry(0.985, 1, 96); ringG.rotateX(-Math.PI / 2);
    const discG = new THREE.CircleGeometry(1, 96); discG.rotateX(-Math.PI / 2);
    const mk = (geo, color, opacity) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false })); m.renderOrder = 3; m.visible = false; this.root.add(m); return m; };
    this.rangeRing = mk(ringG, 0xffffff, 0.75); this.rangeDisc = mk(discG, 0xffffff, 0.1);
    this.selRing = mk(new THREE.RingGeometry(TOWER_R * 1.15, TOWER_R * 1.38, 48).rotateX(-Math.PI / 2), 0xffffff, 0.9);
    this.ghost = null;
  }

  showRange(x, y, r, color) {
    const on = r < 2000;
    for (const m of [this.rangeRing, this.rangeDisc]) { m.visible = on; m.position.set(x, m === this.rangeRing ? 1.2 : 1, y); m.scale.set(r, 1, r); m.material.color.set(color); }
  }

  update(dt, ui) {
    const { game: g, time } = this.ctx, seen = new Set();
    for (const t of g.towers) {
      seen.add(t.id);
      let v = this.views.get(t.id);
      if (!v) {
        v = new TowerView(this.ctx, t.def.id, t.def.color, t.def.emoji); v.group.position.set(t.x, 0, t.y);
        if (t.fusion) v.group.userData.big = 1.18;
        v.yaw = -t.angle; this.views.set(t.id, v); this.root.add(v.group); this.addExtras(v, t);
      }
      v.setLevel(t.vis || 1);
      const s = t.eff;
      v.animate(dt, time + t.id, { angle: t.angle, recoil: t.recoil, aims: AIMS.has(s.kind) && !s.radial || (s.kind === 'aoe' && s.cone) || s.kind === 'siegebeam', heat: t.heat, frenzy: t.frenzyT, stun: t.stun });
      if (v.group.userData.big) v.group.scale.multiplyScalar(v.group.userData.big);
      this.updateExtras(v, t, time);
    }
    for (const [id, v] of this.views) if (!seen.has(id)) { this.root.remove(v.group); this.views.delete(id); }

    // selection + range
    this.rangeRing.visible = this.rangeDisc.visible = this.selRing.visible = false;
    const sel = ui?.selected;
    if (sel) { this.showRange(sel.x, sel.y, sel.eff.range, 0xffffff); this.selRing.visible = true; this.selRing.position.set(sel.x, 1.4, sel.y); this.selRing.rotation.y = time * 1.5; }
    // placement ghost
    const gh = ui?.ghost;
    if (gh) {
      if (!this.ghost || this.ghost.defId !== gh.id) {
        if (this.ghost) this.root.remove(this.ghost.group);
        const hero = gh.id?.startsWith('hero:'), def = hero ? HERO_MAP[gh.id.slice(5)] : TOWER_MAP[gh.id];
        this.ghost = new TowerView(this.ctx, gh.id || 'ghost', def?.color, gh.emoji); this.ghost.born = 1; this.ghost.ghostOk = undefined; this.root.add(this.ghost.group);
      }
      const v = this.ghost; v.group.visible = true; v.group.position.set(gh.x, 0, gh.y);
      v.setLevel(1, true); v.animate(dt, time, { angle: 0, recoil: 0, aims: false });
      v.ghostOk = undefined; v.setGhost(gh.ok);
      this.showRange(gh.x, gh.y, gh.range, gh.ok ? 0x86efac : 0xf87171);
    } else if (this.ghost) this.ghost.group.visible = false;
  }

  /** Per-tower overlays: level badge, veteran stars, aura field, frenzy/stun markers. */
  addExtras(v, t) {
    const badge = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false })); badge.renderOrder = 6; badge.visible = false;
    badge.scale.set(34, 20.4, 1); v.group.add(badge); v.badge = badge; v.badgeKey = '';
    if (t.eff.kind === 'aura') {
      const d = new THREE.Mesh(new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: t.def.color, transparent: true, opacity: 0.1, depthWrite: false }));
      d.position.y = 0.8; d.renderOrder = 2; v.group.add(d); v.aura = d;
    }
    const fr = new THREE.Mesh(new THREE.TorusGeometry(TOWER_R * 1.25, 1.4, 6, 40).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff5252, transparent: true, opacity: 0.85 }));
    fr.visible = false; v.group.add(fr); v.frenzy = fr;
  }

  updateExtras(v, t, time) {
    const inv = 1 / Math.max(0.001, v.group.scale.x);
    const label = t.hero ? String(t.level) : (t.vis || 1) > 1 ? ROMAN[t.vis] : '';
    const key = label + '|' + (t.stars || 0);
    if (key !== v.badgeKey) {
      v.badgeKey = key; v.badge.visible = !!(label || t.stars);
      if (v.badge.visible) { v.badge.material.map = badgeTexture(label, t.stars || 0, t.hero ? '#80deea' : LEVEL_COLORS[t.vis || 1]); v.badge.material.needsUpdate = true; }
    }
    v.badge.position.y = (v.top * this.ctx.M + 14) * (v.group.userData.big || 1) * inv * v.group.scale.x; v.badge.scale.set(34 * inv, 20.4 * inv, 1);
    if (v.aura) { const r = t.eff.range * inv; v.aura.scale.set(r, 1, r); v.aura.material.opacity = 0.08 + Math.sin(time * 3) * 0.025; }
    v.frenzy.visible = t.frenzyT > 0; if (v.frenzy.visible) { v.frenzy.position.y = 6 + Math.sin(time * 9) * 3; }
  }

  dispose() { this.ctx.scene.remove(this.root); this.views.clear(); }
}
