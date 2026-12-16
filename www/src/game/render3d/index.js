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
 *
 * CAMERAS. Three ways to film the same scene:
 *   top       the gameplay camera, fitted to the field — the default. Two styles (profile.settings.camera,
 *             setCameraStyle()): 'board' (FOV 20°, 56° down from the south: the classic board) and 'tilted'
 *             (a lower, longer lens: the whole field still fills the lower part of the frame, the land, the horizon
 *             and the sky with its sun and clouds fill the top). Picking is exact in both (the ray uses the lens).
 *   explore   Walk mode: third-person follow camera behind an avatar on the ground (explore/index.js), set with
 *             setView('explore', state); setView('top') restores the gameplay camera exactly
 *   cinematic the title screen's slow dolly (setCinematic); it overrides either view while on
 *
 * SKY. One dome (explore/sky.js) is drawn whenever the camera can see a horizon: Walk, tilted, cinematic.
 *
 * QUALITY. An adaptive governor (Quality below) watches the smoothed frame time and steps the cost down when frames
 * are slow (pixel ratio → bloom resolution → shadow refresh / MSAA → shadow map size → post-processing off → lower
 * pixel ratio) and back up when there is headroom, with hysteresis and a back-off so it never oscillates. Phones
 * start a few steps down and earn their way up. `renderer.perf` = { fps, ms, cpu, level, auto, calls, tris } feeds
 * the optional FPS readout (ui/explore.js, F3). profile.settings.autoQuality === false pins level 0.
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
import { ExploreView } from './explore/index.js';
import { Sky } from './explore/sky.js';
import { envOf } from './env/themes.js';
import { HAZE_VIEW, EXT } from './env/terrain.js';

export const M = 22;                 // world units per model metre
const FOV = 20;
/** Cinematic camera (title-screen attract mode): a slow, looped dolly across the field from the south side. */
/** Walk-mode lens: a normal field of view at eye level; the near plane comes in so the avatar and nearby towers never clip. */
const XCAM = { fov: 58, near: 3, far: 7000 };
const CINE = { fov: 34, period: 84, pitch: 17, pitchSwing: 2.5, yawSwing: 0.6, dist: 820, distSwing: 80, still: 0.085, lens: 0.55 };
/** Tilted gameplay camera: elevation of the lens axis, field of view, and where the horizon sits on screen (NDC y). */
const TILT = { pitch: 24, fov: 50, horizon: 0.7 };


/**
 * Adaptive quality governor. Levels are cumulative; each costs less than the one before:
 *   0 full · 1 pixel ratio ≤ 1.5 · 2 bloom at half resolution · 3 shadows refreshed every other frame, no MSAA ·
 *   4 pixel ratio ≤ 1, 1024² shadow map · 5 post-processing off · 6 pixel ratio 0.8, shadows every third frame · 7 pixel ratio 0.65
 * Down: the smoothed frame time stays above SLOW for 1.2 s. Up: it stays below FAST for a while (5 s, doubled each
 * time that level was tried and failed within 12 s, up to 80 s), so it settles instead of see-sawing. Frames longer
 * than 250 ms (tab switches, shader compiles) are ignored, and so are the 2.5 s after any change.
 */
const SLOW = 1000 / 47, FAST = 1000 / 57, MAXQ = 7;
const PR_CAP = [2, 1.5, 1.5, 1.5, 1, 1, 0.8, 0.65];
class Quality {
  constructor(r) {
    this.r = r; this.ema = 16.7; this.cpu = 0; this.slowT = 0; this.goodT = 0; this.hold = 2.5; this.fails = new Array(MAXQ + 1).fill(0); this.upAt = new Array(MAXQ + 1).fill(-1e9); this.t = 0;
    this.base = Quality.phone() ? 4 : 0;           // phones: start at pixel ratio 1 with cheap shadows, earn the rest
    this.level = this.auto ? this.base : 0;
  }
  static phone() { return !!(globalThis.matchMedia?.('(pointer: coarse)').matches && Math.min(screen?.width || 9e9, screen?.height || 9e9) < 820); }
  get auto() { return this.r.profile?.settings?.autoQuality !== false; }
  reset() { this.level = this.auto ? this.base : 0; this.slowT = this.goodT = 0; this.hold = 2.5; this.fails.fill(0); this.r.applyQuality(); }
  /** Feed one frame: real interval and CPU time of draw(), milliseconds. */
  frame(ms, cpu, dt) {
    this.t += dt;
    // a single long frame (a tab switch, a shader compile) counts as at most 400 ms, so it nudges but cannot decide;
    // a device that is really slow (a few fps) still pulls the average down within a second or two
    if (ms > 0) { this.ema += (Math.min(400, ms) - this.ema) * 0.06; this.cpu += (cpu - this.cpu) * 0.06; }
    if (!this.auto) { if (this.level !== 0) { this.level = 0; this.r.applyQuality(); } return; }
    if (this.hold > 0) { this.hold -= dt; this.slowT = this.goodT = 0; return; }
    if (this.ema > SLOW) { this.slowT += dt; this.goodT = 0; } else if (this.ema < FAST) { this.goodT += dt; this.slowT = 0; } else { this.slowT = Math.max(0, this.slowT - dt); this.goodT = 0; }
    if (this.slowT > 1.2 && this.level < MAXQ) {
      if (this.t - this.upAt[this.level] < 12) this.fails[this.level]++;   // we came up to this level recently and it did not hold
      this.set(this.level + 1);
    } else if (this.level > 0 && this.goodT > Math.min(80, 5 * 2 ** this.fails[this.level - 1])) { this.upAt[this.level - 1] = this.t; this.set(this.level - 1); }
  }
  set(l) { this.level = l; this.slowT = this.goodT = 0; this.hold = 2.5; this.r.applyQuality(); }
}

export class Renderer3D {
  constructor(game, profile) {
    this.game = game; this.profile = profile; this.canvas = null; this.layers = [];
    this.is3d = true; this.view = 'top'; this.explore = null; this.xstate = null; this.lastUi = null;
    this.style = profile?.settings?.camera === 'tilted' ? 'tilted' : 'board';
    this.perf = { fps: 60, ms: 16.7, cpu: 0, level: 0, auto: true, calls: 0, tris: 0 };
    this.frameN = 0; this.dpr = 1;
  }

  attach(canvas) {
    this.canvas = canvas;
    const low = this.profile?.settings?.gfx === '3d-low';
    const gl = this.gl = new THREE.WebGLRenderer({ canvas, antialias: !low, powerPreference: 'high-performance' });
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.05;
    gl.shadowMap.enabled = !low; gl.shadowMap.type = THREE.PCFSoftShadowMap;
    gl.info.autoReset = false;          // count the whole frame (shadow pass + scene + post), reset in draw()
    const scene = this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(gl); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.35; pm.dispose();
    const camera = this.camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 50, 6000);
    this.cine = null; this.cineTarget = new THREE.Vector3();
    this.raycaster = new THREE.Raycaster(); this.ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.ctx = {
      THREE, M, W, H, scene, camera, gl, game: this.game, profile: this.profile, assets: new Assets(),
      low, time: 0, realTime: 0, view: 'top',
      /** logical (x, y[, height]) → THREE.Vector3 (reuses `out` if given) */
      world: (x, y, h = 0, out = new THREE.Vector3()) => out.set(x, h, y),
    };
    this.layers = [new EnvLayer(this.ctx), new TowerLayer(this.ctx), new EnemyLayer(this.ctx), new FxLayer(this.ctx)];
    this.towerLayer = this.layers[1];
    this.post = createPost(this.ctx);
    const envLayer = this.layers[0], env = envOf(this.game.map.theme);
    this.sky = new Sky(this.ctx, { haze: envLayer?.haze || new THREE.Color(env.haze), env, sunDir: envLayer?.sunDir });
    this.quality = new Quality(this);
    this.lastReal = performance.now();
  }

  resize(cw, ch, dpr) {
    this.dpr = dpr || 1;
    if (this.view === 'explore' && this.canvas?.clientWidth) { cw = this.canvas.clientWidth; ch = this.canvas.clientHeight; }   // Walk mode fills the whole play area (css/explore.css)
    this.viewW = Math.max(1, cw); this.viewH = Math.max(1, ch);
    this.applyQuality(true);
    if (this.cine) this.frameCinematic(); else if (this.view === 'explore') { this.camera.clearViewOffset(); this.camera.aspect = this.viewW / this.viewH; this.camera.updateProjectionMatrix(); } else this.fitCamera(this.viewW / this.viewH);
  }

  /** Apply the governor's level: pixel ratio, bloom size, MSAA, shadow map size and refresh, post on/off. */
  applyQuality(sizeOnly) {
    if (!this.gl || !this.viewW) return;
    const q = this.quality?.level || 0, low = this.ctx.low, w = this.viewW, h = this.viewH;
    const pr = Math.max(0.5, Math.min(this.dpr, low ? 1 : 2, PR_CAP[q]));
    this.gl.setPixelRatio(pr); this.gl.setSize(w, h, false);
    this.shadowEvery = q >= 6 ? 3 : q >= 3 ? 2 : 1;
    this.postOff = q >= 5;
    const post = this.post;
    if (post) {
      post.setSize(w, h, pr);
      if (q >= 2) post.bloom.setSize(Math.round((w * pr) / 2), Math.round((h * pr) / 2));
      const samples = q >= 3 ? 0 : Math.min(4, this.gl.capabilities.maxSamples || 0);
      for (const t of [post.composer.renderTarget1, post.composer.renderTarget2]) if (t && t.samples !== samples) { t.samples = samples; t.dispose(); }
    }
    const sun = this.layers[0]?.sun, size = q >= 4 ? 1024 : 2048;
    if (sun?.castShadow && sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    this.gl.shadowMap.autoUpdate = this.shadowEvery === 1;
    this.gl.shadowMap.needsUpdate = true;
    if (!sizeOnly) this.perf.level = q;
  }

  /** Gameplay camera style: 'board' (classic) or 'tilted' (sky along the top). Stored by the caller in profile.settings.camera. */
  setCameraStyle(style) {
    this.style = style === 'tilted' ? 'tilted' : 'board';
    if (!this.cine && this.view === 'top' && this.viewW) this.fitCamera(this.viewW / this.viewH);
  }

  setCinematic(opts) {
    this.cine = opts ? { focus: [0.5, 0.5], still: false, shake: 0.35, t: 0, ...opts } : null;
    if (this.cine) this.frameCinematic();
    else {
      this.camera.clearViewOffset();
      for (const v of this.towerLayer?.views?.values?.() || []) v.badgeKey = '';   // level badges come back
      this.setView(this.view, this.xstate);
    }
  }

  /**
   * Switch between the gameplay camera ('top') and Walk mode ('explore'). Instant; the game is not touched.
   * `state` (explore only) is the walker's persistent state, owned by ui/explore.js (see explore/index.js).
   * After switching, call resize() again: Walk mode draws into the whole play area.
   */
  setView(view, state) {
    if (view === 'explore' && state) {
      this.explore ||= new ExploreView(this);
      this.xstate = state; state.visited = true; this.explore.fresh = true;
    }
    if (view !== 'explore' || !this.explore) view = 'top';
    this.view = this.ctx.view = view;
    if (this.quality) this.quality.hold = 2.5;                 // new shaders and a new camera: let the frame time settle first
    if (this.cine) return;
    const cam = this.camera;
    if (view === 'explore') { cam.clearViewOffset(); cam.fov = XCAM.fov; cam.near = XCAM.near; cam.far = XCAM.far; cam.updateProjectionMatrix(); }
    else { for (const v of this.towerLayer?.views?.values?.() || []) v.badgeKey = ''; if (this.viewW) this.fitCamera(this.viewW / this.viewH); }
  }

  exploreSpot() { return this.view === 'explore' && this.explore ? this.explore.placeSpot(this.xstate) : null; }
  exploreFacing() { return this.view === 'explore' && this.explore ? this.explore.facing(this.xstate) : null; }

  /** Lens + frame offset for the cinematic camera (re-run on resize or when the focus point moves). */
  frameCinematic() {
    const cam = this.camera, c = this.cine, w = this.viewW || 16, h = this.viewH || 9;
    cam.fov = CINE.fov; cam.near = 50; cam.far = 6000; cam.aspect = w / h;
    // shift the whole picture instead of re-aiming (a centred lens's perspective), and lift it so the sky shows
    cam.setViewOffset(w, h, (0.5 - c.focus[0]) * w, (0.5 - c.focus[1]) * h - (CINE.lens / 2) * h, w, h);
    this.cinePose(0);
  }

  cinePose(dtReal) {
    const c = this.cine, cam = this.camera, a = cam.aspect;
    if (!c.still) c.t += dtReal;
    const u = (c.still ? CINE.still : c.t / CINE.period) * Math.PI * 2;
    const yaw = CINE.yawSwing * Math.sin(u), pitch = ((CINE.pitch + CINE.pitchSwing * Math.cos(2 * u)) * Math.PI) / 180;
    const narrow = Math.min(1.5, Math.max(1, 1.5 / a));
    const dist = (CINE.dist + CINE.distSwing * Math.cos(u + 2)) * narrow;
    const tx = W / 2 + 250 * Math.sin(u + 0.9) / narrow, tz = H / 2 + 30 + 70 * Math.sin(2 * u + 0.4);
    const ch = Math.cos(pitch) * dist;
    cam.position.set(tx + Math.sin(yaw) * ch, Math.sin(pitch) * dist, tz + Math.cos(yaw) * ch);
    const floor = (this.ctx.env?.heightAt?.(cam.position.x, cam.position.z) || 0) + 90;
    if (cam.position.y < floor) cam.position.y = floor;
    this.cineTarget.set(tx, 26, tz); cam.lookAt(this.cineTarget);
  }

  /**
   * Place the gameplay camera so the whole field (plus tall towers on the far edge) fills the view.
   * Tilted: a lower lens axis, shifted (view offset) so the horizon sits at TILT.horizon and the field fills the frame
   * below the band of land and sky. The shift is a lens shift, not a re-aim: verticals stay vertical.
   */
  fitCamera(aspect) {
    const cam = this.camera, tilted = this.style === 'tilted';
    const pitch = ((tilted ? TILT.pitch : 56) * Math.PI) / 180, fov = tilted ? TILT.fov : FOV;
    cam.fov = fov; cam.near = tilted ? 20 : 50; cam.far = tilted ? 9000 : 6000; cam.aspect = aspect;
    let yTop = 0.975; const want = 0;
    if (tilted) {
      const shift = Math.tan(pitch) / Math.tan((fov * Math.PI) / 360) - TILT.horizon;      // NDC the frame moves up by
      const w = this.viewW || 16, h = this.viewH || 9;
      cam.setViewOffset(w, h, 0, -(shift / 2) * h, w, h);
      yTop = TILT.horizon - 0.14;                                                          // a band of land under the horizon
    } else cam.clearViewOffset();
    cam.updateProjectionMatrix();
    const dir = new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch));
    const target = new THREE.Vector3(W / 2, 0, H / 2);
    const pts = [[0, 0, 0], [W, 0, 0], [0, 0, H], [W, 0, H], [0, 70, 0], [W, 70, 0], [W / 2, 0, H], [0, 50, H], [W, 50, H]].map((p) => new THREE.Vector3(...p));
    const v = new THREE.Vector3();
    const extent = (dist) => {
      cam.position.copy(target).addScaledVector(dir, dist); cam.lookAt(target); cam.updateMatrixWorld();
      let mx = 0, top = -9, bot = 9;
      for (const p of pts) { v.copy(p).project(cam); mx = Math.max(mx, Math.abs(v.x)); top = Math.max(top, v.y); bot = Math.min(bot, v.y); }
      return { mx, top, bot };
    };
    // for a given look-at point, the closest distance at which everything fits
    const fit = (z) => {
      target.z = z; let lo = 150, hi = 8000;
      for (let i = 0; i < 26; i++) { const mid = (lo + hi) / 2, e = extent(mid); if (e.mx > 0.975 || e.top > yTop || e.bot < -0.975) lo = mid; else hi = mid; }
      const e = extent(hi); this.dist = hi; return tilted ? e.bot + 0.955 : (e.top + e.bot) / 2 - want;   // tilted: the near edge on the bottom of the frame, land and sky above
    };
    // then slide the look-at point along the field's depth until the field sits where it should (bisection: the
    // projected position changes monotonically with it)
    let z0 = H / 2 - 900, z1 = H / 2 + 900, f0 = fit(z0);
    for (let i = 0; i < 28; i++) { const zm = (z0 + z1) / 2, fm = fit(zm); if (Math.sign(fm) === Math.sign(f0)) { z0 = zm; f0 = fm; } else z1 = zm; }
    fit((z0 + z1) / 2);
    extent(this.dist);
    this.camHome = cam.position.clone(); this.camTarget = target.clone();
    if (tilted) this.measureHaze(); else this.hazeEdge = null;
  }

  /**
   * Tilted view: where the world ends on screen. Samples the terrain ring's outer edge inside the frame and keeps the
   * highest elevation of it seen from the camera (d.y < 0): the sky dome continues the land from there to the horizon.
   * Distance haze becomes vHaze^3 (env/terrain.js HAZE_VIEW): clear land far out, a thin haze line at the horizon.
   */
  measureHaze() {
    const cam = this.camera, hAt = this.ctx.env?.heightAt || (() => 0), v = new THREE.Vector3(), d = new THREE.Vector3();
    cam.updateMatrixWorld(); let edge = 0, seen = false;
    const x0 = -EXT.w, x1 = W + EXT.w, z0 = -EXT.n, pts = [];
    for (let i = 0; i <= 32; i++) pts.push([x0 + (x1 - x0) * (i / 32), z0]);
    for (const [x, z] of pts) {
      v.set(x, hAt(x, z), z); v.project(cam); if (v.z > 1 || Math.abs(v.x) > 1.05) continue;
      d.set(x, hAt(x, z), z).sub(cam.position).normalize(); edge = seen ? Math.max(edge, d.y) : d.y; seen = true;
    }
    const th = envOf(this.game.map.theme), sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    this.hazeEdge = { edge: seen ? edge : -0.15, k: Math.pow(sm(th.hazeFrom ?? 420, th.hazeTo ?? 1050, EXT.n), HAZE_VIEW.uHazeRange.value.z) };
  }

  draw(dt, ui) {
    const t0 = performance.now(), now = t0, raw = now - this.lastReal, real = Math.min(0.1, raw / 1000); this.lastReal = now;
    const ctx = this.ctx, g = this.game; ctx.time += dt; ctx.realTime += real; ctx.dtReal = real;
    this.lastUi = ui; this.gl.info.reset();
    const walk = !this.cine && this.view === 'explore';
    if (this.cine) this.cinePose(real); else if (walk) this.explore.update(real, this.xstate); else this.camera.position.copy(this.camHome);
    // the warden stays where the player left them (idling, settling onto whatever is under them) when the top view comes back
    if (!walk && this.explore) { const a = this.explore.avatar, st = this.xstate; a.root.visible = !this.cine && !!st?.visited; if (a.root.visible) this.explore.idle(real, st); }
    else if (walk) this.explore.avatar.root.visible = true;
    if (g.shake > 0 && this.profile?.settings?.shake !== false) {
      const s = Math.min(14, g.shake) * 0.9 * (this.cine ? this.cine.shake : walk ? 0.35 : 1);
      this.camera.position.x += (Math.random() - 0.5) * s; this.camera.position.y += (Math.random() - 0.5) * s; this.camera.position.z += (Math.random() - 0.5) * s * 0.6;
    }
    for (const l of this.layers) l.update(dt, ui);
    if (this.cine) for (const v of this.towerLayer.views.values()) if (v.badge) v.badge.visible = false;   // HUD chips do not belong in a film shot
    // the sky: wherever a horizon can be seen
    const sky = this.sky, skyOn = !!this.cine || walk || this.style === 'tilted';
    sky.mesh.visible = skyOn;
    // haze: the tilted camera measures it from the camera (see measureHaze); board, Walk and film keep the theme's
    const tilt = !this.cine && !walk && this.style === 'tilted' && !!this.hazeEdge;
    HAZE_VIEW.uHazeMode.value = tilt ? 1 : 0;
    ctx.hazeTilt = tilt ? sky.uniforms.uHor.value : null;            // read by the environment layer next frame
    sky.setLand(tilt, tilt ? this.hazeEdge.edge : 0, tilt ? this.hazeEdge.k : 0.8);
    (this.backdrop ||= this.scene.getObjectByName('env:backdrop') || { visible: true }).visible = !tilt;   // the dome draws the far land instead
    if (skyOn) sky.update(this.camera, ctx.env?.grade?.dim ?? 1, ctx.realTime, ctx.env?.wx?.storm || 0);
    if (this.shadowEvery > 1) this.gl.shadowMap.needsUpdate = this.frameN % this.shadowEvery === 0;
    this.frameN++;
    if (this.post && !this.postOff) this.post.render(dt); else this.gl.render(this.scene, this.camera);
    const cpu = performance.now() - t0, inf = this.gl.info.render, p = this.perf;
    this.quality.frame(raw, cpu, Math.min(0.5, raw / 1000));   // wall-clock seconds: a slow device must not slow the governor down too
    p.ms = this.quality.ema; p.fps = 1000 / Math.max(1, p.ms); p.cpu = this.quality.cpu; p.level = this.quality.level; p.auto = this.quality.auto; p.calls = inf.calls; p.tris = inf.triangles;
  }

  ray(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = (this._ndc ||= new THREE.Vector2()).set(((clientX - r.left) / r.width) * 2 - 1, -(((clientY - r.top) / r.height) * 2 - 1));
    this.raycaster.setFromCamera(ndc, this.camera);
    return { r, inside: clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom };
  }

  pick(clientX, clientY) {
    const { inside } = this.ray(clientX, clientY), p = new THREE.Vector3();
    if (this.view === 'explore' && this.explore && !this.cine) {
      if (this.lastUi?.placing) { const s = this.explore.placeSpot(this.xstate); return { x: s.x, y: s.y, inside }; }
      if (this.raycaster.ray.intersectPlane(this.ground, p)) return { x: p.x, y: p.z, inside };
      return { x: -1, y: -1, inside };
    }
    if (!this.raycaster.ray.intersectPlane(this.ground, p)) return { x: -1, y: -1, inside: false };
    return { x: p.x, y: p.z, inside: inside && p.x >= 0 && p.z >= 0 && p.x <= W && p.z <= H };
  }

  /** Towers are tall, so test the pointer ray against each tower's vertical axis instead of its footprint. */
  pickTower(clientX, clientY) {
    const { inside } = this.ray(clientX, clientY); if (!inside) return null;
    if (this.view === 'explore' && this.explore && !this.cine) return this.explore.pickTower(this.raycaster.ray);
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
    if (this.disposed) return; this.disposed = true;
    this.explore?.dispose(); this.explore = null;
    this.sky?.dispose(); this.sky = null;
    for (const l of this.layers) l.dispose?.();
    this.post?.dispose?.(); this.post = null;
    this.scene?.traverse((o) => {
      o.geometry?.dispose?.();
      const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of ms) { for (const k in m) if (m[k]?.isTexture) m[k].dispose(); m.dispose?.(); }
    });
    this.scene?.environment?.dispose?.();
    this.layers[0]?.sun?.shadow?.map?.dispose?.();
    this.gl?.renderLists?.dispose?.();
    this.gl?.dispose(); this.gl?.forceContextLoss(); this.layers = []; // free the WebGL context now (switching graphics mode makes a new one)
  }
}
