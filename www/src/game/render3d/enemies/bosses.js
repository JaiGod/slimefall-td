/**
 * render3d/enemies/bosses.js — the three bosses. One of each at most, so these are ordinary scene-graph rigs
 * (not instanced) with bespoke parts that follow the fight:
 *   Hydra Bloom   a flower-collared bulb whose vine heads sprout in pairs as each phase breaks
 *   Chrono Slime  a living clock: brass bezel, a dial with running hands, flank gears, and an hourglass that turns
 *                 over each time it skips forward
 *   Abyss King    crowned, ringed by orbiting obsidian, standing on a turning void
 * Rigs are built in body space (radius 1, facing +X) and scaled by the boss radius.
 */
import * as THREE from 'three';
import { gelMaterial } from './materials.js';
import { slimeGeo, part, merge, crownGeo, browsGeo } from './geo.js';

const V = new THREE.Vector3();
/** Body geometry with the gel colour baked in (eyes keep theirs), so material.emissive is free for the hit flash. */
function bodyGeo(color) {
  const g = slimeGeo(30), c = g.attributes.color, f = g.attributes.aFix, col = new THREE.Color(color);
  for (let i = 0; i < c.count; i++) if (f.getX(i) < 0.5) c.setXYZ(i, col.r, col.g, col.b);
  return g;
}
const solid = (o = {}) => gelMaterial({ rim: 0.12, inner: 0.02, roughness: 0.55, side: THREE.DoubleSide, ...o });
const mesh = (g, m, shadow = true) => { const o = new THREE.Mesh(g, m); o.castShadow = shadow; return o; };

class BossRig {
  constructor(layer, e, color, gel = {}) {
    this.layer = layer; this.group = new THREE.Group(); this.sway = new THREE.Group(); this.group.add(this.sway);
    this.bodyMat = gelMaterial({ rim: 0.7, inner: 0.12, roughness: 0.18, ...gel });
    this.body = mesh(bodyGeo(color), this.bodyMat, !layer.ctx.low); this.sway.add(this.body);
    this.solid = solid(); this.metal = solid({ metalness: 0.75, roughness: 0.32, rim: 0.05 });
    this.sway.add(mesh(browsGeo(), this.solid, false));
    this.flash = new THREE.Color();
    layer.ctx.scene.add(this.group);
  }
  /** Shared motion: slow heavy breathing, facing, hit flash. Returns the breathing phase. */
  base(e, t) {
    const g = this.group, w = Math.sin(t * 3.2 + e.wob), hit = Math.max(0, e.hitT / 0.12) * 0.4;
    g.position.set(e.x, 0, e.y); g.rotation.y = -e.a; g.scale.setScalar(e.r);
    const sy = 1 + w * 0.045 - hit * 0.05, sx = 1 / Math.sqrt(sy);
    this.sway.scale.set(sx, sy, sx);
    const k = hit * 0.55; this.bodyMat.emissive.setRGB(k, k, k);
    if (e.stunT > 0) this.bodyMat.emissive.setRGB(0.12, 0.3, 0.42);
    return w;
  }
  dispose() {
    this.layer.ctx.scene.remove(this.group);
    this.group.traverse((o) => { o.geometry?.dispose(); }); for (const m of new Set([this.bodyMat, this.solid, this.metal, ...(this.extraMats || [])])) m.dispose();
  }
}

// ───────────────────────────── Hydra Bloom ─────────────────────────────
function hydraHeadGeo() {
  const curve = new THREE.CatmullRomCurve3([[0, 0, 0], [0.1, 0.45, 0], [0.34, 0.85, 0], [0.62, 1.08, 0]].map((v) => new THREE.Vector3(...v)));
  const neck = part(new THREE.TubeGeometry(curve, 10, 0.11, 6), '#1f7f4c', 1);
  const head = slimeGeo(10, true), c = head.attributes.color, f = head.attributes.aFix, col = new THREE.Color('#3fd98a');
  for (let i = 0; i < c.count; i++) if (f.getX(i) < 0.5) { c.setXYZ(i, col.r, col.g, col.b); f.setX(i, 1); }
  head.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(0.62, 0.98, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -0.35)), new THREE.Vector3(0.34, 0.34, 0.34)));
  const sepals = [0, 1, 2, 3].map((i) => part(new THREE.ConeGeometry(0.1, 0.3, 4).rotateZ(Math.PI).translate(0, -0.1, 0).rotateX(0.9).rotateY((i * Math.PI) / 2).translate(0.6, 1.02, 0), '#ff6fa8', 1, true));
  return merge([neck, head, ...sepals]);
}
function petalsGeo() {
  const parts = [];
  for (let i = 0; i < 10; i++) {
    // a petal: widest a third of the way out, drawn to a point, cupped upwards, with a raised midrib
    const g = new THREE.SphereGeometry(1, 12, 6).scale(0.6, 0.06, 0.34), p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), z = p.getZ(k), t = Math.min(1, Math.max(0, (x + 0.6) / 1.2)), w = Math.pow(Math.max(0, Math.sin(Math.pow(t, 0.7) * Math.PI)), 0.75) * (1 - t * 0.35);
      p.setXYZ(k, x + 0.6, p.getY(k) + t * t * 0.34 - Math.abs(z) * 0.25, z * (0.25 + 1.5 * w));
    }
    g.computeVertexNormals();
    g.applyMatrix4(new THREE.Matrix4().makeRotationY((i / 10) * Math.PI * 2).multiply(new THREE.Matrix4().makeTranslation(0.8, 0.06 + (i % 2) * 0.05, 0)).multiply(new THREE.Matrix4().makeScale(i % 2 ? 0.85 : 1, 1, i % 2 ? 0.85 : 1)));
    parts.push(part(g, i % 2 ? '#ff4f97' : '#ff8fc2', 1));
  }
  return merge(parts);
}
const HEAD_SLOTS = [[0.9, 0.5], [-0.9, 0.5], [2.0, 0.55], [-2.0, 0.55], [2.75, 0.4], [-2.75, 0.4]]; // [azimuth from the face, lean]

export class HydraRig extends BossRig {
  constructor(layer, e) {
    super(layer, e, '#2fbf71');
    this.sway.add(mesh(petalsGeo(), this.solid, false));
    const hg = hydraHeadGeo(); this.heads = [];
    for (const [az, lean] of HEAD_SLOTS) {
      const pivot = new THREE.Group(); pivot.position.set(Math.cos(az) * 0.55, 0.72, Math.sin(az) * 0.55); pivot.rotation.y = -az; pivot.scale.setScalar(0.001);
      pivot.add(mesh(hg, this.solid)); this.sway.add(pivot); this.heads.push({ pivot, az, lean, grow: 0 });
    }
  }
  update(e, t, dt) {
    this.base(e, t);
    const want = 2 + 2 * e.phaseIdx;
    this.heads.forEach((h, i) => {
      h.grow += ((i < want ? 1 : 0) - h.grow) * Math.min(1, dt * 3.5 + 0.002);
      const s = Math.max(0.001, h.grow) * (1.15 + (e.phaseIdx === 2 ? 0.15 : 0));
      h.pivot.scale.setScalar(s); h.pivot.visible = h.grow > 0.01;
      h.pivot.rotation.z = -h.lean * 0.35 + Math.sin(t * 2.1 + i * 1.9) * 0.16;      // heads weave like stalks in wind
      h.pivot.rotation.y = -h.az + Math.sin(t * 1.3 + i) * 0.25;
    });
  }
}

// ───────────────────────────── Chrono Slime ─────────────────────────────
function gearGeo(r = 0.4, teeth = 10) {
  const sh = new THREE.Shape();
  for (let i = 0; i < teeth * 4; i++) { const a = (i / (teeth * 4)) * Math.PI * 2, k = i % 4 < 2 ? r : r * 0.78; sh[i ? 'lineTo' : 'moveTo'](Math.cos(a) * k, Math.sin(a) * k); }
  sh.closePath(); const hole = new THREE.Path(); hole.absarc(0, 0, r * 0.3, 0, Math.PI * 2, true); sh.holes.push(hole);
  return part(new THREE.ExtrudeGeometry(sh, { depth: 0.12, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -0.06), '#d9a441', 1, true);
}
function bezelGeo() {
  const parts = [part(new THREE.TorusGeometry(1.0, 0.075, 6, 32).rotateX(Math.PI / 2).translate(0, 0.5, 0), '#d9a441', 1)];
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2, big = i % 3 === 0; parts.push(part(new THREE.BoxGeometry(0.07, big ? 0.3 : 0.18, 0.1).translate(1.02, 0.5, 0).applyMatrix4(new THREE.Matrix4().makeRotationY(a)), '#f6e7b4', 1, true)); }
  return merge(parts);
}
function dialGeo() {
  const parts = [part(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 20), '#f7f0dc', 1), part(new THREE.TorusGeometry(0.5, 0.05, 5, 20).rotateX(Math.PI / 2), '#d9a441', 1)];
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; parts.push(part(new THREE.BoxGeometry(i % 3 ? 0.06 : 0.12, 0.02, 0.03).translate(0.4, 0.035, 0).applyMatrix4(new THREE.Matrix4().makeRotationY(a)), '#2b2b33', 1)); }
  return merge(parts);
}
function hourglassGeo() {
  const glass = [[0, 0], [0.28, 0.02], [0.3, 0.12], [0.06, 0.5], [0.3, 0.88], [0.28, 0.98], [0, 1.0]].map(([r, y]) => new THREE.Vector2(r, y - 0.5));
  const frame = [part(new THREE.CylinderGeometry(0.36, 0.36, 0.07, 10).translate(0, 0.53, 0), '#d9a441', 1, true), part(new THREE.CylinderGeometry(0.36, 0.36, 0.07, 10).translate(0, -0.53, 0), '#d9a441', 1, true)];
  for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; frame.push(part(new THREE.CylinderGeometry(0.03, 0.03, 1.0, 5).translate(Math.cos(a) * 0.32, 0, Math.sin(a) * 0.32), '#a8792a', 1)); }
  return { frame: merge(frame), glass: new THREE.LatheGeometry(glass, 10), sand: part(new THREE.ConeGeometry(0.2, 0.26, 8).translate(0, -0.36, 0), '#ffd76a', 2) };
}

export class ChronoRig extends BossRig {
  constructor(layer, e) {
    super(layer, e, '#4fc3f7');
    this.sway.add(mesh(bezelGeo(), this.metal));
    this.gears = [-1, 1].map((s) => { const g = mesh(gearGeo(), this.metal); g.position.set(-0.15, 0.62, s * 0.98); this.sway.add(g); return g; });
    this.dial = new THREE.Group(); this.dial.position.set(0.12, 1.2, 0); this.dial.rotation.z = -0.3; this.sway.add(this.dial);
    this.dial.add(mesh(dialGeo(), this.solid, false));
    const hand = (len, w) => { const h = mesh(part(new THREE.BoxGeometry(len, 0.03, w).translate(len / 2 - 0.04, 0.06, 0), '#1c1c24', 1), this.solid, false); this.dial.add(h); return h; };
    this.minute = hand(0.42, 0.05); this.hour = hand(0.28, 0.07);
    const hg = hourglassGeo(); this.glassMat = new THREE.MeshStandardMaterial({ color: 0xcfefff, transparent: true, opacity: 0.38, roughness: 0.05, depthWrite: false });
    this.extraMats = [this.glassMat];
    this.glass = new THREE.Group(); this.glass.position.set(-0.1, 2.15, 0); this.glass.scale.setScalar(0.8);
    this.glass.add(mesh(hg.frame, this.metal), mesh(hg.glass, this.glassMat, false), mesh(hg.sand, this.solid, false)); this.sway.add(this.glass);
    this.flip = 0; this.armed = false;
  }
  update(e, t, dt) {
    this.base(e, t);
    const haste = 1 + e.phaseIdx * 0.8;                       // its clock runs faster as it is hurt
    this.minute.rotation.y = -t * 1.6 * haste; this.hour.rotation.y = -t * 0.14 * haste;
    this.gears[0].rotation.z = t * 1.1 * haste; this.gears[1].rotation.z = -t * 1.1 * haste;
    // the glass turns over in the last half second before each time-skip (aiT counts down to it)
    const k = e.aiT < 0.5 ? 1 - Math.max(0, e.aiT) / 0.5 : 0;
    if (e.aiT > 7 && this.armed) { this.flip++; this.armed = false; } else if (e.aiT < 0.5) this.armed = true;
    this.glass.rotation.z = (this.flip + (this.armed ? k * k * (3 - 2 * k) : 0)) * Math.PI;
    this.glass.position.y = 2.15 + Math.sin(t * 1.7) * 0.06;
    if (e.shieldT > 0) {                                      // time-warp: untouchable for a moment
      this.layer.bubble(e.x, e.r * 0.9, e.y, e.r * 1.5, 1, 0.5 + 0.5 * Math.sin(t * 20), 0, 0);
      this.layer.groundSprite(e.x, e.y, e.r * 3.4, 2, this.layer.col.warp, 0.9, t * 3);
    }
  }
}

// ───────────────────────────── The Abyss King ─────────────────────────────
function orbitGeo() {
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2, s = 0.75 + (i % 3) * 0.18;
    const g = new THREE.OctahedronGeometry(0.17, 0).scale(0.7, 1.9 * s, 0.7).rotateZ(0.25 * (i % 2 ? 1 : -1)).translate(Math.cos(a) * 1.55, 0.25 * (i % 2), Math.sin(a) * 1.55);
    parts.push(part(g, i % 2 ? '#7a3cff' : '#1c1030', i % 2 ? 2 : 1, true));
  }
  return merge(parts);
}

export class AbyssRig extends BossRig {
  constructor(layer, e) {
    super(layer, e, '#2b1645', { rim: 0.15, inner: 0.0, rimAdd: [0.16, 0.04, 0.36] });
    const crown = mesh(crownGeo('#c8a030', '#b14dff', 0.62), this.metal); crown.position.set(-0.04, 1.08, 0); crown.scale.setScalar(1.25); this.sway.add(crown);
    this.orbit = mesh(orbitGeo(), this.solid); this.orbit.position.y = 0.95; this.group.add(this.orbit);
    this.eyeMat = new THREE.MeshBasicMaterial({ color: 0xb14dff }); this.extraMats = [this.eyeMat];
    for (const s of [-1, 1]) { const g = mesh(new THREE.SphereGeometry(0.1, 6, 4), this.eyeMat, false); g.position.set(0.77, 0.9, s * 0.345); this.sway.add(g); }
  }
  update(e, t) {
    this.base(e, t);
    const rage = e.phaseIdx >= 2;
    this.orbit.rotation.y = t * (rage ? 2.6 : 0.9); this.orbit.position.y = 0.95 + Math.sin(t * 1.4) * 0.12;
    this.eyeMat.color.set(rage ? 0xff3b3b : 0xb14dff);
    const L = this.layer;
    // the ground under him is a hole: a dark well with a slow violet swirl turning in it
    L.groundSprite(e.x, e.y, e.r * 4.2, 0, L.col.black, 0.9, 0);
    L.groundSprite(e.x, e.y, e.r * (rage ? 4.4 : 3.8), 7, rage ? L.col.rage : L.col.void, 0.75, -t * (rage ? 2.2 : 0.8));
    if (e.half) L.bubble(e.x, e.r * 0.85, e.y, e.r * 1.45, 0.3, 0.2 + 0.35 * Math.sin(t * 5), 0, 1);
  }
}

export const BOSS_RIGS = { hydra: HydraRig, chrono: ChronoRig, abyss: AbyssRig };
