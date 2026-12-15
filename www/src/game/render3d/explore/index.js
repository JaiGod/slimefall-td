/**
 * explore/index.js — Walk mode: a third-person view of the running game.
 *
 * The simulation is untouched. This module owns, for the 3D renderer:
 *   · the walker: position, heading and real vertical physics (gravity, a variable-height jump, coyote time, jump
 *     buffering, air control, step-up, landing), moved by the player's input (camera-relative);
 *   · what the walker stands on and bumps into, measured from the models themselves (solids.js): tower plinths and
 *     bases, big rocks and scenery, the spawn portal and the gatehouse, the terrain. Slimes pass through;
 *   · the follow camera: over the right shoulder, damped, never inside terrain, towers or scenery, following height
 *     smoothly (it does not bob with every jump; it rises when you land on something higher);
 *   · the avatar figure (avatar.js) (the sky dome is the renderer's: sky.js, shared with the tilted and film cameras);
 *   · the placement spot in front of the walker, tower picking along the view ray.
 *
 * PLATFORMS (decided in 2.2, see docs/handoff/v22-walk.md). Every obstacle's standable top is its real geometry:
 *   towers     the plinth / base course is a ledge you step onto (≤ STEP) or jump onto; the body above it is a wall.
 *              Flat-topped low towers (walls, barricades, pads) can be stood on at their real top.
 *   scenery    rocks, stumps, ice blocks… at their real height; trees are walls (trunk) with a canopy you walk under.
 *   set pieces the portal's piers and plinths, the gatehouse's steps, blocks and towers — whatever the model has.
 * A top within STEP of your feet is stepped onto while walking; a higher one is a wall unless you jump high enough
 * (a jump clears about JUMP_H, plus AIR_STEP of ledge forgiveness at the apex). Near the apex, pushing into a ledge
 * up to MANTLE above the feet with room to stand on top (nothing around the body higher than a step) climbs onto it:
 * big rocks, the gatehouse's wall, a flat-topped tower. Spiky or domed tower crowns are walls (solids.js towerTiers).
 *
 * State that must outlive a renderer lives in a plain object owned by ui/explore.js, passed to setView('explore', st):
 *   { x, y, z, vz, grounded, heading, yaw, pitch, dist, visited,
 *     input: { fwd, side, run, lookX, lookY, zoom, jump (held), jumpPress (edge, consumed here) } }
 * x / y are logical coordinates, z is the feet height in world units; heading and yaw are logical angles
 * (atan2(dy, dx)); pitch > 0 looks down. The walker moves in real time (same pace at 3× speed, also while paused).
 */
import * as THREE from 'three';
import { W, H, TOWER_R } from '../../../config.js';
import { envOf } from '../env/themes.js';
import { Avatar } from './avatar.js';
import { towerJob, objectJob, sample } from './solids.js';

export const WALK = 2.6, RUN = 6.5;            // metres per second
const MARGIN = 36;                             // how far past the field edge the walker may go (logical px)
const BODY_R = 7;                              // walker radius (≈ 0.32 m)
const EYE = 1.7;                               // camera pivot height above the feet (metres)
const SHOULDER = 1.05;                         // pivot offset to the right (metres)
const DIST = { min: 34, max: 260, def: 112 };  // follow distance (world units)
const PITCH = { min: -0.32, max: 1.2 };
const REACH = 96;                              // how far E reaches for a tower (world units)
const PLACE = [74, 62, 88, 52, 102, 44];
const SIDE = [0, 16, -16, 32, -32];
// vertical physics, in metres and seconds (× M for world units)
export const PHYS = {
  GRAV: 26,           // m/s² while rising with the button held (a game jump: snappier than 9.8, same arc shape)
  JUMP_H: 1.35,       // apex of a full jump (feet), metres
  CUT: 3.0,           // gravity × this while rising after the button is released (a tap ≈ 0.45 m)
  FALL: 1.45,         // gravity × this while falling (a weightier descent)
  TERM: 28,           // terminal fall speed, m/s
  STEP: 0.42,         // walk up a ledge this high without jumping
  AIR_STEP: 0.28,     // ledge forgiveness near the apex: a ledge this far above the feet still catches you
  SNAP: 0.45,         // walking down: stay glued to the ground over drops this small
  COYOTE: 0.11,       // seconds after walking off an edge in which a jump still works
  BUFFER: 0.14,       // seconds a jump press is remembered before landing
  BODY_H: 1.7,        // head clearance (overhangs lower than this above the feet are walls)
  AIR_CTRL: 0.3,      // fraction of ground acceleration while airborne
  MANTLE: 1.2,        // near the apex, pushing into a ledge up to this far above the feet (chest height) climbs onto it
  MANTLE_T: 0.34,     // seconds the climb takes
};
const JUMP_V = Math.sqrt(2 * PHYS.GRAV * PHYS.JUMP_H);

const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _s = { top: 0, ov: 0, ovTop: 0 };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// probes: centre + inner ring (support) and outer ring (walls), as unit offsets
const INNER = [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]];
const RING = []; for (let i = 0; i < 8; i++) RING.push([Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);
const fpGeo = new WeakMap(), fpObj = new WeakMap();      // footprint caches: tower geometry / prop template → footprint (or null)

export class ExploreView {
  constructor(r) {
    this.r = r; const ctx = this.ctx = r.ctx;
    this.avatar = new Avatar(ctx);
    this.theme = envOf(ctx.game.map.theme);
    this.pivot = new THREE.Vector3(); this.look = new THREE.Vector3();
    this.curDist = DIST.def; this.lift = 0; this.vx = 0; this.vy = 0; this.fresh = true;
    this.vis = 0; this.camZ = 0; this.lastGround = 0; this.coyote = 0; this.buffer = 0; this.land = 0; this.floorH = 0; this.edge = 0;
    this.obs = []; this.n = 0; this.near = []; this.nn = 0;   // pooled obstacle records and the ones near the walker
    this.spot = { x: 0, y: 0, ok: false };
    this.pending = new Set();                                  // footprints waiting to be measured (one per frame)
    this.props = this.mapProps();
    this.stats = { obstacles: 0, near: 0, ms: 0, fpBuilt: 0 };
  }

  /** Default state for a game: beside the road a little way up from the gate, looking up the road towards the portal. */
  static spawn(game, env) {
    const p = game.paths[0], gate = env?.gates?.[0], d1 = env?.clip?.[0]?.d1 ?? p.length, o = { x: 0, y: 0, a: 0 };
    p.posAt(Math.max(0, d1 - 150), o);
    const nx = -Math.sin(o.a), ny = Math.cos(o.a);
    let x = o.x + nx * 46, y = o.y + ny * 46;
    if (x < 30 || y < 30 || x > W - 30 || y > H - 30) { x = o.x - nx * 46; y = o.y - ny * 46; }
    const heading = wrap(o.a + Math.PI);
    return { x, y, z: 0, vz: 0, grounded: true, heading, yaw: heading, pitch: 0.17, dist: DIST.def, visited: false,
      input: { fwd: 0, side: 0, run: false, lookX: 0, lookY: 0, zoom: 0, jump: false, jumpPress: false }, gate };
  }

  // ───────────── obstacles ─────────────
  /** Scenery that blocks building (game.blockers) → the prop drawn there (same mapping as env/props.js layoutDecor). */
  mapProps() {
    const g = this.ctx.game, env = this.theme, list = Object.values(env.deco || {}), M = this.ctx.M, out = [];
    for (const b of g.blockers) {
      const d = g.decor?.find((q) => q.x === b.x && q.y === b.y); if (!d) { out.push({ b, key: null }); continue; }
      const spec = env.deco?.[d.emoji] || list[d.kind % Math.max(1, list.length)];
      out.push({ b, key: spec ? `props/${spec.p}.glb` : null, s: M * (d.size / 38) * d.scale * (spec?.s || 1), rot: d.rot });
    }
    return out;
  }

  /** Footprint of a prop template, or undefined while loading / not yet measured, null if none. */
  propFp(key) {
    if (!key) return null;
    const tpl = this.ctx.assets.peek(key);
    if (tpl === null) return null; if (!tpl) return undefined;
    if (fpObj.has(tpl)) return fpObj.get(tpl);
    if (this.job?.k !== tpl) this.pending.add(tpl); return undefined;
  }
  towerFp(geo) {
    if (fpGeo.has(geo)) return fpGeo.get(geo);
    if (this.job?.k !== geo) this.pending.add(geo); return undefined;
  }
  /**
   * Measure pending footprints in slices of at most BUDGET ms per frame (a model is a few ms on a desktop, tens on a
   * phone: whole, it would be a visible hitch). Until measured, an obstacle is a plain cylinder.
   */
  measure(budget = 2.5) {
    const t0 = performance.now();
    while (performance.now() - t0 < budget) {
      if (!this.job) {
        const k = this.pending.values().next().value; if (!k) return;
        this.pending.delete(k);
        if ((k.isBufferGeometry ? fpGeo : fpObj).has(k)) continue;
        this.job = { k, it: k.isBufferGeometry ? towerJob(k) : objectJob(k) };
      }
      const r = this.job.it.next();
      if (r.done) { (this.job.k.isBufferGeometry ? fpGeo : fpObj).set(this.job.k, r.value); this.job = null; this.stats.fpBuilt++; }
    }
  }

  /** Gather everything the walker and the camera bump into. Records are pooled (no allocation per frame). */
  gather() {
    const g = this.ctx.game, env = this.ctx.env, M = this.ctx.M, views = this.r.towerLayer?.views; this.n = 0;
    for (const t of g.towers) {
      const v = views?.get(t.id), sc = v ? v.group.scale.x : 1;
      const fp = v?.geo && v.model ? this.towerFp(v.geo) : null;
      if (fp) { this.addFp(fp, t.x, t.y, 0, sc * v.model.scale.x, 0); const b = this.obs[this.n - 1]; b.tier = fp.tier; b.R = fp.tier.plinthR * b.k + 2; }
      // placeholder (model still loading) or no footprint: the old stone plinth (0.35 m) with the post on it
      else { const top = v ? v.top * M * sc : 60; this.addCyl(t.x, t.y, TOWER_R * 0.95 * sc, 0.35 * M * sc, top, TOWER_R * 1.15); this.addCyl(t.x, t.y, 0.62 * M * sc, top, top, 0); }
    }
    for (const p of this.props) {
      const fp = this.propFp(p.key);
      if (fp) this.addFp(fp, p.b.x, p.b.y, 0, p.s, p.rot);
      else if (fp === null || !p.key) this.addCyl(p.b.x, p.b.y, p.b.r * 0.8, 120, 120, 0);
      else this.addCyl(p.b.x, p.b.y, p.b.r * 0.8, 120, 120, 0);          // loading: a wall until measured
    }
    if (env) {
      for (const p of env.portals) this.setPiece('props/portal.glb', p, M * 0.8, (f, nx, ny, s) => { for (const k of [-1, 1]) { this.addCyl(p.x + nx * k * 1.55 * s, p.y + ny * k * 1.55 * s, 0.5 * s, 3.9 * s, 3.9 * s, 0); this.addCyl(p.x + nx * k * 2.05 * s, p.y + ny * k * 2.05 * s, 0.3 * s, 0.7 * s, 0.7 * s, 0); } });
      const gk = this.theme.gate ? `props/${this.theme.gate}.glb` : 'props/gate.glb', gs = M * (this.theme.gate ? 1 : 0.78);
      for (const q of env.gates) this.setPiece(gk, q, gs, (f, nx, ny, s) => { this.addCyl(q.x, q.y, 1.2 * s, 2.5 * s, 2.5 * s, 0); for (const k of [-1, 1]) this.addCyl(q.x + nx * k * 1.42 * s, q.y + ny * k * 1.42 * s, 0.84 * s, 3.9 * s, 3.9 * s, 0); });
    }
    this.stats.obstacles = this.n;
  }
  /** A portal or gate: measured from its model (rotated like env/props.js places it), else hand-made primitives. */
  setPiece(key, p, s, fallback) {
    const f = p.face ?? p.a, fp = this.propFp(key);
    if (fp) this.addFp(fp, p.x, p.y, 0, s, -f);
    else fallback(f, -Math.sin(f), Math.cos(f), s);
  }
  rec() { const b = this.obs[this.n] || (this.obs[this.n] = { fp: null }); this.n++; b.tier = null; return b; }
  addFp(fp, x, y, y0, k, rot) {
    const b = this.rec(); b.fp = fp; b.cx = x; b.cz = y; b.y0 = y0; b.k = k; b.c = Math.cos(rot); b.s = Math.sin(rot);
    b.R = fp.reach * k * 1.42 + 2; b.top = y0 + fp.maxTop * k; b.cr = Math.max(4, fp.core * k); b.r = b.R;
  }
  /** Cylinder: r = body radius, top = standable/wall height, ctop = height the camera clears, cr = camera radius. */
  addCyl(x, y, r, top, ctop, cr) { const b = this.rec(); b.fp = null; b.cx = x; b.cz = y; b.y0 = 0; b.r = b.R = r; b.top = top; b.ctop = ctop; b.cr = cr || r; }

  /** The obstacles within reach of the walker this frame. */
  collectNear(x, y, pad) {
    this.nn = 0;
    for (let i = 0; i < this.n; i++) { const b = this.obs[i], dx = x - b.cx, dy = y - b.cz, R = b.R + pad; if (dx * dx + dy * dy < R * R) this.near[this.nn++] = b; }
    this.stats.near = this.nn;
  }

  ground(x, y) { const hAt = this.ctx.env?.heightAt; return hAt ? hAt(x, y) : 0; }

  /** Highest surface under the walker's soles that is at most `limit` (world y). Also records which way support lies. */
  support(x, y, limit) {
    let best = this.ground(x, y), sx = 0, sy = 0, centre = best; const rr = BODY_R * 0.5;
    for (let p = 0; p < INNER.length; p++) {
      const px = x + INNER[p][0] * rr, py = y + INNER[p][1] * rr;
      for (let i = 0; i < this.nn; i++) {
        sample(this.near[i], px, py, _s);
        const t = _s.ovTop <= limit ? Math.max(_s.top, _s.ovTop) : _s.top;     // standing on an arch's roof counts too
        if (t <= limit && t > best + 0.01) { best = t; sx = 0; sy = 0; }
        if (t <= limit && t >= best - 0.5) { sx += INNER[p][0]; sy += INNER[p][1]; if (p === 0) centre = Math.max(centre, t); }
      }
    }
    this.supX = sx; this.supY = sy; this.supCentre = centre;
    return best;
  }

  /** Is the body blocked at (x, y) with feet at `feet`, stepping up to `step`? Sets this.nx / ny (away from the wall). */
  blocked(x, y, feet, step) {
    let hit = false, nx = 0, ny = 0; const lim = feet + step, head = feet + PHYS.BODY_H * this.ctx.M;
    for (let p = -1; p < RING.length; p++) {
      const ox = p < 0 ? 0 : RING[p][0], oy = p < 0 ? 0 : RING[p][1], px = x + ox * BODY_R, py = y + oy * BODY_R;
      for (let i = 0; i < this.nn; i++) {
        sample(this.near[i], px, py, _s);
        if (_s.top > lim || (_s.ov < head && _s.ovTop > lim)) { hit = true; nx -= ox; ny -= oy; break; }
      }
    }
    this.nx = nx; this.ny = ny; return hit;
  }

  /** Lowest overhang above the head at (x, y), or Infinity. */
  ceiling(x, y, feet) {
    let c = Infinity;
    for (let i = 0; i < this.nn; i++) { sample(this.near[i], x, y, _s); if (_s.ov < c && _s.ov > feet + 0.5 * this.ctx.M) c = _s.ov; }
    return c;
  }

  // ───────────── per frame ─────────────
  update(dt, st) {
    const t0 = performance.now();
    this.measure(); this.gather();
    const ctx = this.ctx, M = ctx.M, inp = st.input;
    if (!(st.z >= -1e5)) st.z = 0; if (!(st.vz > -1e5)) st.vz = 0; if (st.grounded === undefined) st.grounded = true;
    // look: mouse / touch / pad deltas are accumulated by the UI in radians; zoom in log units
    st.yaw = wrap(st.yaw + (inp.lookX || 0)); st.pitch = Math.max(PITCH.min, Math.min(PITCH.max, st.pitch + (inp.lookY || 0)));
    st.dist = Math.max(DIST.min, Math.min(DIST.max, st.dist * Math.exp(inp.zoom || 0))); inp.lookX = inp.lookY = inp.zoom = 0;
    if (inp.jumpPress) { this.buffer = PHYS.BUFFER; inp.jumpPress = false; }
    const vx0 = this.vx, vy0 = this.vy, h0 = st.heading;
    // fixed sub-steps: the physics is the same at 30 and 144 fps, and a 100 ms hitch cannot tunnel through a plinth
    const n = Math.max(1, Math.ceil(dt / (1 / 90))), h = dt / n;
    for (let i = 0; i < n; i++) this.step(h, st, inp, true);
    const sp = Math.hypot(this.vx, this.vy);
    // heading turns towards the direction of travel; standing still while building, face the ghost
    const want = sp > 6 ? Math.atan2(this.vy, this.vx) : st.face != null ? st.face : st.heading;
    const dh = wrap(want - st.heading), turn = Math.sign(dh) * Math.min(Math.abs(dh), dt * (sp > 6 ? 10 : 6) * (st.grounded ? 1 : 0.5));
    st.heading = wrap(st.heading + turn);
    const idt = dt > 0 ? 1 / dt : 0;
    const accel = ((this.vx - vx0) * Math.cos(st.heading) + (this.vy - vy0) * Math.sin(st.heading)) * idt;
    this.visual(dt, st);
    this.avatar.place(st.x, st.y, this.vis, st.heading);
    this.avatar.ground(this.floorH);
    this.avatar.update(dt, { speed: st.grounded ? sp : sp * 0.25, turn: wrap(st.heading - h0) * idt, accel, walkSpeed: WALK * M, runSpeed: RUN * M,
      air: !st.grounded, vz: st.vz / M, land: this.land });
    this.land = 0;
    this.camera(dt, st);
    this.stats.ms = performance.now() - t0;
  }

  /** The figure stays where it was left while the top view is on: it still falls into place and is pushed out of a tower built on it. */
  idle(dt, st) {
    if (!st) return;
    this.measure(); this.gather();
    const inp = st.input; inp.fwd = inp.side = 0; inp.jumpPress = false; this.buffer = 0;
    const n = Math.max(1, Math.ceil(dt / (1 / 60))), h = dt / n;
    for (let i = 0; i < n; i++) this.step(h, st, inp, false);
    this.visual(dt, st);
    this.avatar.place(st.x, st.y, this.vis, st.heading); this.avatar.ground(this.floorH);
    this.avatar.update(dt, { speed: 0, turn: 0, accel: 0, walkSpeed: WALK * this.ctx.M, runSpeed: RUN * this.ctx.M, air: !st.grounded, vz: st.vz / this.ctx.M, land: this.land });
    this.land = 0;
  }

  /** One physics sub-step: horizontal move with wall sliding, then gravity, jump, step-up and landing. */
  step(dt, st, inp, live) {
    const M = this.ctx.M, P = PHYS;
    this.collectNear(st.x, st.y, BODY_R + 30);
    if (this.climb) { this.climbStep(dt, st); return; }
    this.unstick(st);
    // ── horizontal: camera-relative input, eased velocity (weight on starts, stops and turns; little control in the air)
    const fx = Math.cos(st.yaw), fy = Math.sin(st.yaw);
    let mx = fx * inp.fwd - fy * inp.side, my = fy * inp.fwd + fx * inp.side; const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }
    const top = (inp.run ? RUN : WALK) * M, rate = (ml > 0.05 ? 9 : 12) * (st.grounded ? 1 : P.AIR_CTRL), k = 1 - Math.exp(-dt * rate);
    this.vx += (mx * top - this.vx) * k; this.vy += (my * top - this.vy) * k;
    // standing on the very lip of a ledge (only the edge of the soles on it): ease off it instead of hovering there
    if (st.grounded && this.edge > 0) { this.vx += this.edgeX * 420 * dt; this.vy += this.edgeY * 420 * dt; }
    const stepH = (st.grounded ? P.STEP : st.vz < 2.5 * M ? P.AIR_STEP : 0.03) * M;
    let tx = st.x + this.vx * dt, ty = st.y + this.vy * dt;
    if ((tx !== st.x || ty !== st.y) && this.blocked(tx, ty, st.z, stepH)) {
      // slide: remove the part of the velocity that goes into the wall, then try again; then each axis alone
      const nl = Math.hypot(this.nx, this.ny);
      let ok = false;
      if (nl > 0.01) {
        const nx = this.nx / nl, ny = this.ny / nl, vn = this.vx * nx + this.vy * ny;
        if (vn < 0) { const sx = this.vx - vn * nx, sy = this.vy - vn * ny; tx = st.x + sx * dt; ty = st.y + sy * dt; if (!this.blocked(tx, ty, st.z, stepH)) { this.vx = sx; this.vy = sy; ok = true; } }
      }
      if (!ok && !this.blocked(st.x + this.vx * dt, st.y, st.z, stepH)) { tx = st.x + this.vx * dt; ty = st.y; this.vy = 0; ok = true; }
      if (!ok && !this.blocked(st.x, st.y + this.vy * dt, st.z, stepH)) { tx = st.x; ty = st.y + this.vy * dt; this.vx = 0; ok = true; }
      if (!ok) { if (live && !st.grounded && ml > 0.3 && st.vz < 1.5 * M && this.tryClimb(st, mx / ml, my / ml)) return; tx = st.x; ty = st.y; this.vx = this.vy = 0; }
    }
    const cx = Math.max(-MARGIN, Math.min(W + MARGIN, tx)), cy = Math.max(-MARGIN, Math.min(H + MARGIN, ty));
    if (cx !== tx) this.vx = 0; if (cy !== ty) this.vy = 0;
    st.x = cx; st.y = cy;
    // ── vertical
    if (this.buffer > 0) this.buffer -= dt;
    if (st.grounded) {
      const sup = this.support(st.x, st.y, st.z + P.STEP * M);
      if (sup < st.z - P.SNAP * M) { st.grounded = false; st.vz = 0; this.coyote = P.COYOTE; }    // walked off an edge
      else { st.z = sup; st.vz = 0; this.lastGround = sup; }
      this.edgeCheck(st);
    }
    if (live && this.buffer > 0 && (st.grounded || this.coyote > 0) && this.ceiling(st.x, st.y, st.z) > st.z + (P.BODY_H + 0.15) * M) {
      st.vz = JUMP_V * M; st.grounded = false; this.coyote = 0; this.buffer = 0; this.jumped = true; this.onJump?.();
    }
    if (!st.grounded) {
      this.coyote -= dt;
      const g = P.GRAV * M * (st.vz > 0 ? (inp.jump && this.jumped ? 1 : P.CUT) : P.FALL);
      st.vz = Math.max(-P.TERM * M, st.vz - g * dt);
      const z0 = st.z; st.z += st.vz * dt;
      if (st.vz > 0) { const c = this.ceiling(st.x, st.y, z0); if (st.z + P.BODY_H * M > c) { st.z = Math.max(z0, c - P.BODY_H * M); st.vz = 0; } }   // head bump
      const reach = st.vz <= 2.5 * M ? P.AIR_STEP * M : 0.02 * M;
      const sup = this.support(st.x, st.y, Math.max(st.z, z0) + reach);
      if (st.z <= sup && st.vz <= 2.5 * M) {
        this.land = Math.max(0, -st.vz / M);  // impact speed, m/s
        st.z = sup; st.vz = 0; st.grounded = true; this.jumped = false; this.lastGround = sup;
        if (this.land > 2.5) this.onLand?.(this.land);
      }
    }
    this.floorH = st.grounded ? st.z : this.support(st.x, st.y, st.z);
  }

  /** Mantle: a ledge ahead, at most MANTLE above the feet, with room to stand on it → climb (true). Towers' crowns
   *  are never ledges (their core is a wall to any height unless its top is flat: solids.js towerTiers). */
  tryClimb(st, dx, dy) {
    const M = this.ctx.M, r = BODY_R;
    for (const d of [r + 5, r + 9]) {
      const px = st.x + dx * d, py = st.y + dy * d;
      let ledge = -Infinity; for (let i = 0; i < this.nn; i++) { sample(this.near[i], px, py, _s); ledge = Math.max(ledge, _s.top, _s.ovTop); }
      const up = ledge - st.z; if (!(up > PHYS.AIR_STEP * M * 0.5 && up <= PHYS.MANTLE * M)) continue;
      // room to stand up there: the soles find the ledge and nothing around the body is higher than a step
      const cx = st.x + dx * (d + r * 0.6), cy = st.y + dy * (d + r * 0.6);
      this.collectNear(cx, cy, BODY_R + 30);
      const z = this.support(cx, cy, ledge + 0.12 * M), flat = z > st.z + PHYS.AIR_STEP * M * 0.5;
      if (flat && !this.blocked(cx, cy, z, PHYS.STEP * M)) {
        this.climb = { t: 0, x0: st.x, y0: st.y, z0: st.z, x1: cx, y1: cy, z1: z };
        st.vz = 0; this.vx = this.vy = 0; this.onClimb?.(); return true;
      }
      this.collectNear(st.x, st.y, BODY_R + 30);
    }
    return false;
  }
  climbStep(dt, st) {
    const c = this.climb; c.t += dt / PHYS.MANTLE_T;
    const k = Math.min(1, c.t), up = 1 - (1 - Math.min(1, k / 0.7)) ** 2, fwd = Math.max(0, (k - 0.45) / 0.55);
    st.z = c.z0 + (c.z1 - c.z0) * up; st.x = c.x0 + (c.x1 - c.x0) * fwd * fwd * (3 - 2 * fwd); st.y = c.y0 + (c.y1 - c.y0) * fwd * fwd * (3 - 2 * fwd);
    st.vz = k < 0.7 ? 3 * this.ctx.M : 0;                 // the avatar reads it as rising (tucked legs)
    if (k >= 1) { st.z = c.z1; st.vz = 0; st.grounded = true; this.lastGround = c.z1; this.climb = null; this.land = 1.5; }
    this.floorH = st.z;
  }

  /** On a lip with the centre of the soles over a drop: remember which way the drop is (step() eases the walker off). */
  edgeCheck(st) {
    const M = this.ctx.M, l = Math.hypot(this.supX, this.supY);
    this.edge = 0;
    if (this.supCentre < st.z - 0.2 * M && l > 0.01) { this.edge = 1; this.edgeX = -this.supX / l; this.edgeY = -this.supY / l; }
  }

  /** A tower built on the walker, or a spawn inside scenery: climb on top if it is low, else step out to free ground. */
  unstick(st) {
    const M = this.ctx.M;
    if (!this.blocked(st.x, st.y, st.z, PHYS.STEP * M)) return;
    // the centre column: if the solid there is low (a plinth, a rock), pop up onto it
    let top = -Infinity; for (let i = 0; i < this.nn; i++) { sample(this.near[i], st.x, st.y, _s); if (_s.top > top) top = _s.top; }
    if (top > st.z && top < st.z + 1.2 * M && !this.blocked(st.x, st.y, top, PHYS.STEP * M)) { st.z = top; st.vz = 0; st.grounded = true; return; }
    for (let r = BODY_R; r < 160; r += 6) for (let a = 0; a < 16; a++) {
      const x = st.x + Math.cos((a * Math.PI) / 8) * r, y = st.y + Math.sin((a * Math.PI) / 8) * r;
      this.collectNear(x, y, BODY_R + 30);
      const z = this.support(x, y, st.z + PHYS.STEP * M);
      if (!this.blocked(x, y, z, PHYS.STEP * M)) { st.x = x; st.y = y; st.z = z; st.grounded = true; st.vz = 0; this.collectNear(x, y, BODY_R + 30); return; }
    }
  }

  /** Smoothed heights for the figure (a step-up eases in) and the camera (does not bob with every jump). */
  visual(dt, st) {
    const M = this.ctx.M;
    if (this.fresh || Math.abs(this.vis - st.z) > 2 * M || !st.grounded) this.vis = st.z;
    else this.vis += (st.z - this.vis) * (1 - Math.exp(-dt * 22));
    const base = this.lastGround, want = st.grounded ? this.vis : st.z < base ? st.z : base + (st.z - base) * 0.35;
    if (this.fresh) this.camZ = want; else this.camZ += (want - this.camZ) * (1 - Math.exp(-dt * (st.grounded ? 9 : 6)));
  }

  /** Over-the-shoulder follow camera with collision. */
  camera(dt, st) {
    const ctx = this.ctx, M = ctx.M, cam = ctx.camera;
    const rx = -Math.sin(st.yaw), ry = Math.cos(st.yaw);
    _a.set(st.x, this.camZ + EYE * M, st.y);
    let sh = Math.min(SHOULDER * M, this.curDist * 0.21) * Math.min(1, cam.aspect / 1.6);
    // pull the shoulder offset in when it would poke into something
    this.collectNear(st.x, st.y, sh + 10);
    for (let f = 1; f > 0; f -= 0.25) { if (!this.blocked(st.x + rx * sh * f, st.y + ry * sh * f, this.camZ + 0.6 * M, 0.5 * M)) { sh *= f; break; } if (f <= 0.25) sh = 0; }
    _a.x += rx * sh; _a.z += ry * sh;
    if (this.fresh) { this.pivot.copy(_a); this.curDist = st.dist; }
    else { const k = 1 - Math.exp(-dt * 16); this.pivot.x += (_a.x - this.pivot.x) * k; this.pivot.z += (_a.z - this.pivot.z) * k; this.pivot.y = _a.y; }
    // something tall right behind the walker: crane up over it instead of pushing into the back of their head
    let pitch = st.pitch, hit = this.castAt(st.yaw, pitch, st.dist);
    if (hit < Math.min(st.dist, 62)) for (const lift of [0.3, 0.6, 0.95]) {
      const p2 = Math.min(PITCH.max + 0.2, st.pitch + lift), h2 = this.castAt(st.yaw, p2, st.dist);
      if (h2 > hit + 12) { pitch = p2; hit = h2; if (h2 >= Math.min(st.dist, 62)) break; }
    }
    this.lift += (pitch - st.pitch - this.lift) * (this.fresh ? 1 : 1 - Math.exp(-dt * 6));
    const pe = st.pitch + this.lift, cp = Math.cos(pe), dx = -Math.cos(st.yaw) * cp, dy = Math.sin(pe), dz = -Math.sin(st.yaw) * cp;
    hit = Math.min(hit, this.cast(this.pivot, dx, dy, dz, st.dist));
    if (hit < this.curDist || this.fresh) this.curDist = hit; else this.curDist += (hit - this.curDist) * (1 - Math.exp(-dt * 4));
    const d = this.curDist;
    cam.position.set(this.pivot.x + dx * d, this.pivot.y + dy * d, this.pivot.z + dz * d);
    const floor = this.ground(cam.position.x, cam.position.z) + 6;
    if (cam.position.y < floor) cam.position.y = floor;
    this.look.set(this.pivot.x - dx * 40, this.pivot.y - dy * 40 + 12, this.pivot.z - dz * 40);
    cam.lookAt(this.look);
    this.avatar.setVisible(d > 12);
    this.fresh = false;
  }

  castAt(yaw, pitch, len) { const cp = Math.cos(pitch); return this.cast(this.pivot, -Math.cos(yaw) * cp, Math.sin(pitch), -Math.sin(yaw) * cp, len); }

  /** Distance along (dx, dy, dz) from `o` before the camera (a 5-unit ball) touches an obstacle or the ground. */
  cast(o, dx, dy, dz, len) {
    const pad = 5;
    let best = len;
    for (let i = 0; i < this.n; i++) {
      const b = this.obs[i], top = b.fp ? b.top : b.ctop;
      if (top < 2) continue;
      const ox = o.x - b.cx, oz = o.z - b.cz, R = b.cr + pad, A = dx * dx + dz * dz, B = 2 * (ox * dx + oz * dz), C = ox * ox + oz * oz - R * R;
      if (C < 0) continue;                                       // pivot already inside (standing on or hugging it): ignore that one
      const disc = B * B - 4 * A * C; if (disc < 0 || A < 1e-8) continue;
      const t = (-B - Math.sqrt(disc)) / (2 * A); if (t < 0 || t >= best) continue;
      if (o.y + dy * t > top + pad) continue;                    // passes over it
      best = t;
    }
    const hAt = this.ctx.env?.heightAt;
    if (dy < 0.6 && hAt) for (let i = 1; i <= 10; i++) {
      const t = (best * i) / 10, x = o.x + dx * t, z = o.z + dz * t, y = o.y + dy * t;
      if (y < hAt(x, z) + pad) { best = Math.max(DIST.min * 0.5, t - best / 10); break; }
    }
    return Math.max(8, best - 2);
  }

  // ───────────── building and picking ─────────────
  placeSpot(st) {
    const g = this.ctx.game, fx = Math.cos(st.yaw), fy = Math.sin(st.yaw), s = this.spot;
    for (const d of PLACE) for (const o of SIDE) {
      const x = st.x + fx * d - fy * o, y = st.y + fy * d + fx * o;
      if (g.canPlace(x, y)) { s.x = x; s.y = y; s.ok = true; return s; }
    }
    s.x = st.x + fx * PLACE[0]; s.y = st.y + fy * PLACE[0]; s.ok = false; return s;
  }

  facing(st) {
    let best = null, bs = 1e9; const fx = Math.cos(st.yaw), fy = Math.sin(st.yaw);
    for (const t of this.ctx.game.towers) {
      const dx = t.x - st.x, dy = t.y - st.y, d = Math.hypot(dx, dy); if (d > REACH) continue;
      const cos = (dx * fx + dy * fy) / (d || 1); if (cos < 0.55 && d > TOWER_R + BODY_R + 6) continue;
      const score = d * (1.6 - cos); if (score < bs) { bs = score; best = t; }
    }
    return best;
  }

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

  dispose() { this.avatar.dispose(); this.pending.clear(); this.job = null; }
}
