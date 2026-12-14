/**
 * render3d/index.js — WebGL renderer (three.js). Same interface as the Canvas 2D Renderer.
 *
 * WORLD SPACE: 1 unit = 1 logical pixel. Logical (x, y) → world (x, 0, y); +Y is up.
 * The field is the 1280×720 rectangle on the ground plane; models are authored in
 * metres and scaled by M (22 units per metre, so a 2 m wide model slightly overhangs its 40-unit footprint).
 *
 * The frame is drawn by independent layers that all read the same Game state:
 *   EnvLayer    env.js      terrain, scenery, sky, weather, lights
 *   TowerLayer  towers.js   tower models, level evolution, aiming, range/ghost
 *   EnemyLayer  enemies.js  slimes, bosses, minions, health bars
 *   FxLayer     fx.js       projectiles, beams, explosions, particles, damage numbers
 * Each layer: constructor(ctx) · update(dt, ui) · dispose().
 */
import * as THREE from 'three';
import { W, H } from '../../config.js';
import { RoomEnvironment } from '../../../vendor/three/environments/RoomEnvironment.js';
import { Assets } from './assets.js';
import { EnvLayer } from './env.js';
import { TowerLayer } from './towers.js';
import { EnemyLayer } from './enemies.js';
import { FxLayer } from './fx.js';
import { createPost } from './post.js';

export const M = 22;                 // world units per model metre
const PITCH = (56 * Math.PI) / 180;  // camera elevation above the horizon
const FOV = 20;
/** Cinematic camera (title-screen attract mode): a slow, looped dolly across the field from the south side. */
const CINE = { fov: 30, period: 84, pitch: 29, pitchSwing: 2.5, yawSwing: 0.6, dist: 760, distSwing: 80, still: 0.085 };

export class Renderer3D {
  constructor(game, profile) {
    this.game = game; this.profile = profile; this.canvas = null; this.layers = [];
    this.is3d = true;
  }

  attach(canvas) {
    this.canvas = canvas;
    const low = this.profile?.settings?.gfx === '3d-low';
    const gl = this.gl = new THREE.WebGLRenderer({ canvas, antialias: !low, powerPreference: 'high-performance' });
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.05;
    gl.shadowMap.enabled = !low; gl.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = this.scene = new THREE.Scene();
    // neutral studio reflections so metals and crystals read correctly (EnvLayer may replace scene.environment)
    const pm = new THREE.PMREMGenerator(gl); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.35; pm.dispose();
    const camera = this.camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 50, 6000);
    this.cine = null; this.cineTarget = new THREE.Vector3();
    this.raycaster = new THREE.Raycaster(); this.ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.ctx = {
      THREE, M, W, H, scene, camera, gl, game: this.game, profile: this.profile, assets: new Assets(),
      low, time: 0, realTime: 0,
      /** logical (x, y[, height]) → THREE.Vector3 (reuses `out` if given) */
      world: (x, y, h = 0, out = new THREE.Vector3()) => out.set(x, h, y),
    };
    this.layers = [new EnvLayer(this.ctx), new TowerLayer(this.ctx), new EnemyLayer(this.ctx), new FxLayer(this.ctx)];
    this.towerLayer = this.layers[1];
    this.post = createPost(this.ctx);
    this.lastReal = performance.now();
  }

  resize(cw, ch, dpr) {
    this.gl.setPixelRatio(this.ctx.low ? Math.min(1, dpr) : dpr);
    this.gl.setSize(cw, ch, false);
    this.viewW = cw; this.viewH = ch;
    if (this.cine) this.frameCinematic(); else this.fitCamera(cw / ch);
    this.post?.setSize(cw, ch, dpr);
  }

  /**
   * Cinematic camera on/off. While on, the fixed gameplay camera is replaced by a slow looped move: the look-at point
   * drifts along the middle of the field while the camera swings ±34° around due south, about 29° above the horizon,
   * so towers stand in silhouette against the land behind them. It stays on the south side on purpose — that is the
   * side the sun lights, the scenery keeps low, and the terrain reaches far enough behind the field to fill the frame.
   *   opts.focus  [x, y] in 0..1 — where on screen the look-at point sits (so a menu can cover the rest)
   *   opts.still  true = hold one framed shot (prefers-reduced-motion)
   *   opts.shake  0..1 — how much of the simulation's camera shake to keep
   * `setCinematic(null)` restores the gameplay camera exactly; picking is only meaningful with it off.
   */
  setCinematic(opts) {
    this.cine = opts ? { focus: [0.5, 0.5], still: false, shake: 0.35, t: 0, ...opts } : null;
    if (this.cine) this.frameCinematic();
    else {
      this.camera.fov = FOV; this.camera.clearViewOffset();
      for (const v of this.towerLayer?.views?.values?.() || []) v.badgeKey = '';   // level badges come back
      if (this.viewW) this.fitCamera(this.viewW / this.viewH);
    }
  }

  /** Lens + frame offset for the cinematic camera (re-run on resize or when the focus point moves). */
  frameCinematic() {
    const cam = this.camera, c = this.cine, w = this.viewW || 16, h = this.viewH || 9;
    cam.fov = CINE.fov; cam.aspect = w / h;
    // shift the whole picture instead of re-aiming, so perspective stays that of a centred lens
    cam.setViewOffset(w, h, (0.5 - c.focus[0]) * w, (0.5 - c.focus[1]) * h, w, h);   // also updates the projection
    this.cinePose(0);
  }

  cinePose(dtReal) {
    const c = this.cine, cam = this.camera, a = cam.aspect;
    if (!c.still) c.t += dtReal;
    const u = (c.still ? CINE.still : c.t / CINE.period) * Math.PI * 2;
    // every term is a sine of the same loop angle: velocities ease in and out by themselves and the move repeats seamlessly
    const yaw = CINE.yawSwing * Math.sin(u), pitch = ((CINE.pitch + CINE.pitchSwing * Math.cos(2 * u)) * Math.PI) / 180;
    const narrow = Math.min(1.5, Math.max(1, 1.5 / a));                       // portrait screens see a narrow slice: pull back
    const dist = (CINE.dist + CINE.distSwing * Math.cos(u + 2)) * narrow;
    const tx = W / 2 + 250 * Math.sin(u + 0.9) / narrow, tz = H / 2 + 30 + 70 * Math.sin(2 * u + 0.4);
    const ch = Math.cos(pitch) * dist;
    cam.position.set(tx + Math.sin(yaw) * ch, Math.sin(pitch) * dist, tz + Math.cos(yaw) * ch);
    const floor = (this.ctx.env?.heightAt?.(cam.position.x, cam.position.z) || 0) + 90;   // never dip into a hill
    if (cam.position.y < floor) cam.position.y = floor;
    this.cineTarget.set(tx, 26, tz); cam.lookAt(this.cineTarget);
  }

  /** Place the camera so the whole field (plus tall towers on the far edge) fills the view. */
  fitCamera(aspect) {
    const cam = this.camera; cam.aspect = aspect; cam.updateProjectionMatrix();
    const dir = new THREE.Vector3(0, Math.sin(PITCH), Math.cos(PITCH));
    const target = new THREE.Vector3(W / 2, 0, H / 2);
    const pts = [[0, 0, 0], [W, 0, 0], [0, 0, H], [W, 0, H], [0, 70, 0], [W, 70, 0]].map((p) => new THREE.Vector3(...p));
    const v = new THREE.Vector3();
    const extent = (dist) => {
      cam.position.copy(target).addScaledVector(dir, dist); cam.lookAt(target); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
      let mx = 0, top = -9, bot = 9;
      for (const p of pts) { v.copy(p).project(cam); mx = Math.max(mx, Math.abs(v.x)); top = Math.max(top, v.y); bot = Math.min(bot, v.y); }
      return { mx, top, bot };
    };
    for (let it = 0; it < 4; it++) {
      let lo = 300, hi = 5000;
      for (let i = 0; i < 22; i++) { const mid = (lo + hi) / 2, e = extent(mid); if (Math.max(e.mx, e.top, -e.bot) > 0.975) lo = mid; else hi = mid; }
      const e = extent(hi);
      target.z += ((e.top + e.bot) / 2) * -0.42 * H * (hi / 1500); // recentre vertically
      this.dist = hi;
    }
    extent(this.dist);
    this.camHome = cam.position.clone(); this.camTarget = target.clone();
  }

  draw(dt, ui) {
    const now = performance.now(), real = Math.min(0.1, (now - this.lastReal) / 1000); this.lastReal = now;
    const ctx = this.ctx, g = this.game; ctx.time += dt; ctx.realTime += real; ctx.dtReal = real;
    // camera shake (simulation-driven)
    if (this.cine) this.cinePose(real); else this.camera.position.copy(this.camHome);
    if (g.shake > 0 && this.profile?.settings?.shake !== false) {
      const s = Math.min(14, g.shake) * 0.9 * (this.cine ? this.cine.shake : 1);
      this.camera.position.x += (Math.random() - 0.5) * s; this.camera.position.y += (Math.random() - 0.5) * s; this.camera.position.z += (Math.random() - 0.5) * s * 0.6;
    }
    for (const l of this.layers) l.update(dt, ui);
    if (this.cine) for (const v of this.towerLayer.views.values()) if (v.badge) v.badge.visible = false;   // HUD chips do not belong in a film shot
    if (this.post) this.post.render(dt); else this.gl.render(this.scene, this.camera);
  }

  ray(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -(((clientY - r.top) / r.height) * 2 - 1));
    this.raycaster.setFromCamera(ndc, this.camera);
    return { r, inside: clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom };
  }

  pick(clientX, clientY) {
    const { inside } = this.ray(clientX, clientY), p = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.ground, p)) return { x: -1, y: -1, inside: false };
    return { x: p.x, y: p.z, inside: inside && p.x >= 0 && p.z >= 0 && p.x <= W && p.z <= H };
  }

  /** Towers are tall, so test the pointer ray against each tower's vertical axis instead of its footprint. */
  pickTower(clientX, clientY) {
    const { inside } = this.ray(clientX, clientY); if (!inside) return null;
    const ray = this.raycaster.ray, a = new THREE.Vector3(), b = new THREE.Vector3();
    let best = null, bd = 20 * 20;
    for (const t of this.game.towers) {
      a.set(t.x, 0, t.y); b.set(t.x, 58, t.y);
      const d = ray.distanceSqToSegment(a, b);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  dispose() {
    for (const l of this.layers) l.dispose?.();
    this.post?.dispose?.();
    this.scene?.traverse((o) => {
      o.geometry?.dispose?.();
      const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of ms) { for (const k in m) if (m[k]?.isTexture) m[k].dispose(); m.dispose?.(); }
    });
    this.gl?.dispose(); this.gl?.forceContextLoss(); this.layers = []; // free the WebGL context now (switching graphics mode makes a new one)
  }
}
