/**
 * explore/index.js — Walk mode: a third-person view of the running game.
 *
 * The simulation is untouched. This module owns, for the 3D renderer:
 *   · the walker: the avatar's position and heading, moved by the player's input (camera-relative), kept inside the
 *     playable area and pushed out of towers, blocking scenery and the portal / gate set pieces (slimes pass through);
 *   · the follow camera: over the right shoulder, damped, never inside terrain, towers or scenery;
 *   · the eye-level sky (sky.js) and the avatar figure (avatar.js);
 *   · the placement spot in front of the walker, tower picking along the view ray.
 *
 * State that must outlive a renderer (the player switches graphics quality, or back to the top view and again) lives
 * in a plain object owned by ui/explore.js and passed to Renderer3D.setView('explore', state):
 *   { x, y, heading, yaw, pitch, dist, visited, input: { fwd, side, run, lookX, lookY, zoom } }
 * x / y are logical coordinates; heading and yaw are logical angles (atan2(dy, dx)); pitch > 0 looks down.
 * The walker moves in real time (so it walks at the same pace at 3× speed and can scout while the game is paused).
 */
import * as THREE from 'three';
import { W, H, TOWER_R } from '../../../config.js';
import { envOf } from '../env/themes.js';
import { Avatar } from './avatar.js';
import { Sky } from './sky.js';

export const WALK = 2.6, RUN = 6.5;            // metres per second
const MARGIN = 36;                             // how far past the field edge the walker may go (logical px)
const BODY_R = 7;                              // walker radius (≈ 0.32 m)
const EYE = 1.7;                               // camera pivot height (metres)
const SHOULDER = 1.05;                         // pivot offset to the right (metres): the walker stands left of centre, the road ahead stays clear
const DIST = { min: 34, max: 260, def: 112 };   // follow distance (world units)
const PITCH = { min: -0.32, max: 1.2 };
const REACH = 96;                              // how far E reaches for a tower (world units)
const PLACE = [74, 62, 88, 52, 102, 44];       // distances tried for the placement spot, in order (beyond the walker's silhouette)
const SIDE = [0, 16, -16, 32, -32];

const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3();
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class ExploreView {
  constructor(r) {
    this.r = r; const ctx = this.ctx = r.ctx;
    this.avatar = new Avatar(ctx);
    const envLayer = r.layers[0], env = envOf(ctx.game.map.theme);
    this.sky = new Sky(ctx, { haze: envLayer?.haze || new THREE.Color(env.haze), env, sunDir: envLayer?.sunDir });
    this.pivot = new THREE.Vector3(); this.camPos = new THREE.Vector3(); this.look = new THREE.Vector3();
    this.curDist = DIST.def; this.lift = 0; this.speed = 0; this.vx = 0; this.vy = 0; this.lastHeading = 0; this.fresh = true;
    this.obs = []; this.n = 0;                   // pooled obstacle records: { x, y, r, cr, top }
    this.spot = { x: 0, y: 0, ok: false };
  }

  /** Default state for a game: beside the road a little way up from the gate, looking up the road towards the portal. */
  static spawn(game, env) {
    const p = game.paths[0], gate = env?.gates?.[0], d1 = env?.clip?.[0]?.d1 ?? p.length, o = { x: 0, y: 0, a: 0 };
    p.posAt(Math.max(0, d1 - 150), o);
    const nx = -Math.sin(o.a), ny = Math.cos(o.a);
    let x = o.x + nx * 46, y = o.y + ny * 46;
    if (x < 30 || y < 30 || x > W - 30 || y > H - 30) { x = o.x - nx * 46; y = o.y - ny * 46; }
    const heading = wrap(o.a + Math.PI);                                                    // face back up the road
    return { x, y, heading, yaw: heading, pitch: 0.17, dist: DIST.def, visited: false, input: { fwd: 0, side: 0, run: false, lookX: 0, lookY: 0, zoom: 0 }, gate };
  }

  // ───────────── collision ─────────────
  /** Gather everything the walker and the camera bump into (towers, big scenery, the portal and gate structures). */
  gather() {
    const g = this.ctx.game, env = this.ctx.env, M = this.ctx.M, views = this.r.towerLayer?.views; this.n = 0;
    for (const t of g.towers) { const v = views?.get(t.id); this.add(t.x, t.y, TOWER_R * 0.85, TOWER_R * 1.15, v ? v.top * M * v.group.scale.y : 60); }   // cr: models overhang their footprint up high (the camera must clear that)
    for (const b of g.blockers) this.add(b.x, b.y, b.r * 0.8, 0, 120);
    if (env) {
      // portal: two stone piers either side of the road (the opening itself is walkable — slimes come out of it)
      for (const p of env.portals) { const f = p.face ?? p.a, nx = -Math.sin(f), ny = Math.cos(f), s = M * 0.8; for (const k of [-1, 1]) { this.add(p.x + nx * k * 1.55 * s, p.y + ny * k * 1.55 * s, 0.5 * s, 0, 3.9 * s); this.add(p.x + nx * k * 2.05 * s, p.y + ny * k * 2.05 * s, 0.3 * s, 0, 0.7 * s); } }
      // gate: the gatehouse block across the road and its two round towers
      for (const q of env.gates) { const f = q.face ?? q.a, nx = -Math.sin(f), ny = Math.cos(f), s = M * 0.78; this.add(q.x, q.y, 1.2 * s, 0, 2.5 * s); for (const k of [-1, 1]) this.add(q.x + nx * k * 1.42 * s, q.y + ny * k * 1.42 * s, 0.84 * s, 0, 3.9 * s); }
    }
  }
  /** Obstacle records are pooled: no allocation per frame. r = body radius, cr = camera radius (0 = same), top = height. */
  add(x, y, r, cr, top) { const b = this.obs[this.n] || (this.obs[this.n] = {}); this.n++; b.x = x; b.y = y; b.r = r; b.cr = cr || r; b.top = top; }

  /** Push a circle at (x, y) out of every obstacle; returns the corrected position in `out`. */
  resolve(x, y, r, out) {
    for (let it = 0; it < 3; it++) {
      let moved = false;
      for (let i = 0; i < this.n; i++) {
        const b = this.obs[i], dx = x - b.x, dy = y - b.y, R = b.r + r, d2 = dx * dx + dy * dy;
        if (d2 >= R * R) continue;
        const d = Math.sqrt(d2) || 1e-3, push = R - d; x += (dx / d || 1) * push; y += (dy / d) * push; moved = true;
      }
      x = Math.max(-MARGIN, Math.min(W + MARGIN, x)); y = Math.max(-MARGIN, Math.min(H + MARGIN, y));
      if (!moved) break;
    }
    out.x = x; out.y = y; return out;
  }

  // ───────────── per frame ─────────────
  update(dt, st) {
    const ctx = this.ctx, M = ctx.M, inp = st.input;
    this.gather();
    // look: mouse / touch deltas are accumulated by the UI in radians; zoom in world units
    st.yaw = wrap(st.yaw + inp.lookX); st.pitch = Math.max(PITCH.min, Math.min(PITCH.max, st.pitch + inp.lookY));
    st.dist = Math.max(DIST.min, Math.min(DIST.max, st.dist * Math.exp(inp.zoom))); inp.lookX = inp.lookY = inp.zoom = 0;
    // move: camera-relative input; ease the velocity so starts, stops and turns have weight
    const fx = Math.cos(st.yaw), fy = Math.sin(st.yaw);
    let mx = fx * inp.fwd - fy * inp.side, my = fy * inp.fwd + fx * inp.side; const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }
    const top = (inp.run ? RUN : WALK) * M, k = 1 - Math.exp(-dt * (ml > 0.05 ? 9 : 12));
    const vx0 = this.vx, vy0 = this.vy;
    this.vx += (mx * top - this.vx) * k; this.vy += (my * top - this.vy) * k;
    const p = this.resolve(st.x + this.vx * dt, st.y + this.vy * dt, BODY_R, _v);
    // what actually happened (sliding along a tower) is the speed the legs should show
    const ax = (p.x - st.x) / Math.max(dt, 1e-4), ay = (p.y - st.y) / Math.max(dt, 1e-4);
    if (dt > 0) { this.vx = ax; this.vy = ay; }
    st.x = p.x; st.y = p.y;
    const sp = Math.hypot(this.vx, this.vy);
    // heading turns towards the direction of travel; standing still while building, face the ghost
    const want = sp > 6 ? Math.atan2(this.vy, this.vx) : st.face != null ? st.face : st.heading;
    const dh = wrap(want - st.heading), turn = Math.sign(dh) * Math.min(Math.abs(dh), dt * (sp > 6 ? 10 : 6));
    st.heading = wrap(st.heading + turn);
    const accel = ((this.vx - vx0) * Math.cos(st.heading) + (this.vy - vy0) * Math.sin(st.heading)) / Math.max(dt, 1e-4);
    const gh = ctx.env?.heightAt ? ctx.env.heightAt(st.x, st.y) : 0;
    this.avatar.place(st.x, st.y, gh, st.heading);
    this.avatar.update(dt, { speed: sp, turn: turn / Math.max(dt, 1e-4), accel, walkSpeed: WALK * M, runSpeed: RUN * M });
    this.camera(dt, st, gh);
  }

  /** Over-the-shoulder follow camera with collision. */
  camera(dt, st, gh) {
    const ctx = this.ctx, M = ctx.M, cam = ctx.camera;
    // pivot: head height, offset to the right of the view; damped so the step bounce does not shake the picture
    const rx = -Math.sin(st.yaw), ry = Math.cos(st.yaw);
    _a.set(st.x, gh + EYE * M, st.y);
    // shoulder offset: in proportion to the zoom (close up, a fixed offset would push the walker out of frame) and the aspect
    let sh = Math.min(SHOULDER * M, this.curDist * 0.21) * Math.min(1, ctx.camera.aspect / 1.6);
    // …and pulled in when it would poke into something
    this.resolve(st.x + rx * sh, st.y + ry * sh, 4, _b);
    sh = Math.max(0, Math.min(sh, (_b.x - st.x) * rx + (_b.y - st.y) * ry));
    _a.x += rx * sh; _a.z += ry * sh;
    if (this.fresh) { this.pivot.copy(_a); this.curDist = st.dist; }
    else this.pivot.lerp(_a, 1 - Math.exp(-dt * 16));
    // desired camera position behind the pivot. Something tall right behind the walker (a tree, a tower) would push the
    // camera into the back of the walker's head: crane up over it instead, the way a camera operator would
    let pitch = st.pitch, hit = this.castAt(st.yaw, pitch, st.dist);
    if (hit < Math.min(st.dist, 62)) for (const lift of [0.3, 0.6, 0.95]) {
      const p2 = Math.min(PITCH.max + 0.2, st.pitch + lift), h2 = this.castAt(st.yaw, p2, st.dist);
      if (h2 > hit + 12) { pitch = p2; hit = h2; if (h2 >= Math.min(st.dist, 62)) break; }
    }
    this.lift += (pitch - st.pitch - this.lift) * (this.fresh ? 1 : 1 - Math.exp(-dt * 6));
    const pe = st.pitch + this.lift, cp = Math.cos(pe), dx = -Math.cos(st.yaw) * cp, dy = Math.sin(pe), dz = -Math.sin(st.yaw) * cp;
    hit = Math.min(hit, this.cast(this.pivot, dx, dy, dz, st.dist));
    // pull in at once (never show the inside of a wall), let out gently
    if (hit < this.curDist || this.fresh) this.curDist = hit; else this.curDist += (hit - this.curDist) * (1 - Math.exp(-dt * 4));
    const d = this.curDist;
    cam.position.set(this.pivot.x + dx * d, this.pivot.y + dy * d, this.pivot.z + dz * d);
    const floor = (ctx.env?.heightAt ? ctx.env.heightAt(cam.position.x, cam.position.z) : 0) + 6;
    if (cam.position.y < floor) cam.position.y = floor;
    // aim a little above the pivot so the walker sits low in the frame and the road ahead fills it
    this.look.set(this.pivot.x - dx * 40, this.pivot.y - dy * 40 + 12, this.pivot.z - dz * 40);
    cam.lookAt(this.look);
    this.avatar.setVisible(d > 12);
    this.fresh = false;
    this.sky.update(cam, ctx.env?.grade?.dim ?? 1);
  }

  castAt(yaw, pitch, len) { const cp = Math.cos(pitch); return this.cast(this.pivot, -Math.cos(yaw) * cp, Math.sin(pitch), -Math.sin(yaw) * cp, len); }

  /** Distance along (dx, dy, dz) from `o` before the camera (a 5-unit ball) touches an obstacle or the ground. */
  cast(o, dx, dy, dz, len) {
    const pad = 5;
    let best = len;
    for (let i = 0; i < this.n; i++) {
      const b = this.obs[i];
      // ray vs vertical cylinder in the ground plane, then check the hit height against the obstacle's top
      const ox = o.x - b.x, oz = o.z - b.y, R = b.cr + pad, A = dx * dx + dz * dz, B = 2 * (ox * dx + oz * dz), C = ox * ox + oz * oz - R * R;
      if (C < 0) continue;                                       // pivot already inside (hugging a tower): ignore that one
      const disc = B * B - 4 * A * C; if (disc < 0 || A < 1e-8) continue;
      const t = (-B - Math.sqrt(disc)) / (2 * A); if (t < 0 || t >= best) continue;
      if (o.y + dy * t > b.top + pad) continue;                  // passes over it
      best = t;
    }
    // terrain: march; the camera must stay above the land between the walker and itself
    const hAt = this.ctx.env?.heightAt;
    if (dy < 0.6 && hAt) for (let i = 1; i <= 10; i++) {
      const t = (best * i) / 10, x = o.x + dx * t, z = o.z + dz * t, y = o.y + dy * t;
      if (y < hAt(x, z) + pad) { best = Math.max(DIST.min * 0.5, t - best / 10); break; }
    }
    return Math.max(8, best - 2);
  }

  // ───────────── building and picking ─────────────
  /** Placement spot in front of the walker along the view: the nearest buildable point in a small fan, else the default spot (invalid). */
  placeSpot(st) {
    const g = this.ctx.game, fx = Math.cos(st.yaw), fy = Math.sin(st.yaw), s = this.spot;
    for (const d of PLACE) for (const o of SIDE) {
      const x = st.x + fx * d - fy * o, y = st.y + fy * d + fx * o;
      if (g.canPlace(x, y)) { s.x = x; s.y = y; s.ok = true; return s; }
    }
    s.x = st.x + fx * PLACE[0]; s.y = st.y + fy * PLACE[0]; s.ok = false; return s;
  }

  /** The tower the walker is facing within reach (for E), or null. */
  facing(st) {
    let best = null, bs = 1e9; const fx = Math.cos(st.yaw), fy = Math.sin(st.yaw);
    for (const t of this.ctx.game.towers) {
      const dx = t.x - st.x, dy = t.y - st.y, d = Math.hypot(dx, dy); if (d > REACH) continue;
      const cos = (dx * fx + dy * fy) / (d || 1); if (cos < 0.55 && d > TOWER_R + BODY_R + 6) continue;
      const score = d * (1.6 - cos); if (score < bs) { bs = score; best = t; }
    }
    return best;
  }

  /** Tower under the pointer: the nearest along the view ray whose axis (ground to model top) passes within reach of it. */
  pickTower(ray) {
    const M = this.ctx.M, views = this.r.towerLayer?.views; let best = null, bt = 1e9;
    for (const t of this.ctx.game.towers) {
      const v = views?.get(t.id), top = v ? v.top * M * v.group.scale.y : 58;
      _a.set(t.x, 0, t.y); _b.set(t.x, top, t.y);
      const d2 = ray.distanceSqToSegment(_a, _b, _v);
      if (d2 > (TOWER_R * 1.1) ** 2) continue;
      const along = _v.sub(ray.origin).dot(ray.direction); if (along > 0 && along < bt) { bt = along; best = t; }
    }
    return best;
  }

  show(on) { this.sky.mesh.visible = on; }
  dispose() { this.avatar.dispose(); this.sky.dispose(); }
}
