/**
 * render3d/towers/summons.js — creatures that towers call onto the field (game.summons; docs/handoff/v22-gameplay.md §2).
 *
 * The Watcher (summons/watcher.glb, tools/blender/towers_watcher.py) is drawn with the tower machinery (TowerView:
 * one skinned draw call, idle spin of its halo, hoops and tendrils) plus what only a summon does:
 *   · it hovers at s.alt with a slow bob and sway, scaled by its body radius s.r;
 *   · it opens out of the rift (state 'rise': unfolds from a point with an overshoot) and folds away ('fade');
 *   · rig_eye tracks the target — yaw to the gaze angle s.a, pitch down to the target's height — eased, so the eye
 *     visibly swings from one victim to the next; with no target it looks about, and down at the camera's side;
 *   · rig_pupil contracts to a pinpoint as s.charge rises and blows wide the moment a gaze fires;
 *   · the iris, veins and tendrils glow with the charge (the tower shader's `heat`).
 * Per frame: no allocations (views are made once per summon and reused through a Map keyed by the summon object).
 */
import * as THREE from 'three';
import { TowerView } from '../towers.js';

const UNIT = 21;
const CAM_BIAS = 0.62;                  // share of the camera direction in the eye's look (0 = looks straight at its target)                        // body radius (logical px) at which the model is drawn at its authored size
const _v = new THREE.Vector3();

export class SummonViews {
  constructor(ctx, root) { this.ctx = ctx; this.root = root; this.views = new Map(); this.seen = new Set(); }

  update(dt, g) {
    const S = g.summons, seen = this.seen; seen.clear();
    if (S) for (let i = 0; i < S.length; i++) {
      const s = S[i]; if (!s || s.kind !== 'watcher') continue;
      seen.add(s);
      let v = this.views.get(s);
      if (!v) {
        v = new TowerView(this.ctx, 'summon:watcher', '#3dffd2', '👁️'); v.born = 1; v.yaw = -(s.a || 0); v.pitch = 0.6; v.pup = 1; v.lastCharge = 0; v.t0 = this.ctx.time;
        v.eye = null; this.views.set(s, v); this.root.add(v.group);
      }
      this.pose(v, s, dt);
    }
    for (const [s, v] of this.views) if (!seen.has(s)) { v.dispose(); this.views.delete(s); }
  }

  pose(v, s, dt) {
    const ctx = this.ctx, time = ctx.time, charge = Math.max(0, Math.min(1, s.charge || 0));
    v.animate(dt, time, { angle: 0, recoil: 0, aims: false, heat: 0.1 + charge * 0.9 });
    if (v.model && !v.eye) v.model.traverse((o) => { if (o.name === 'rig_eye') v.eye = o; else if (o.name === 'rig_pupil') v.pupil = o; });
    // rise / fade envelope (also from life, so a summon first seen mid-life is not re-born)
    const max = s.max || 8, life = s.life ?? max, age = max - life;
    const rise = Math.min(1, age / 0.6), fade = Math.min(1, Math.max(0, life) / 0.6), k = Math.min(rise, fade);
    const pop = rise < 1 ? 1 - (1 - rise) ** 3 + Math.sin(rise * Math.PI) * 0.18 : 1;
    const sc = Math.max(0.001, (s.r || UNIT) / UNIT * (fade < 1 ? fade * fade * (3 - 2 * fade) : pop));
    v.group.scale.setScalar(sc);
    const ph = s.id || 0, bob = Math.sin(time * 1.7 + ph) * 3 + Math.sin(time * 0.6 + ph) * 1.5;
    v.group.position.set(s.x + Math.sin(time * 0.9 + ph) * 2, (s.alt || 70) + bob - (1 - k) * 18, s.y);
    v.group.rotation.z = Math.sin(time * 1.1 + ph) * 0.05;
    // eye tracking: the look direction is the target direction blended with the direction to the camera, so the eye
    // visibly swings from victim to victim while the glowing iris stays turned up at the player (from straight above a
    // pure "look at the slime" would show only the back of the eyeball)
    const tg = s.target, alt = s.alt || 70, ex = v.group.position.x, ey = v.group.position.y, ez = v.group.position.z;
    let tx, ty, tz;
    if (tg && tg.hp !== 0) { tx = tg.x - ex; ty = (tg.fly ? (tg.alt || 40) : 13) - ey; tz = tg.y - ez; }
    else { const a = (s.a || 0) + Math.sin(time * 0.7 + ph) * 0.9; tx = Math.cos(a) * 100; ty = -40 + Math.sin(time * 0.43 + ph) * 15; tz = Math.sin(a) * 100; }   // searching
    let tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    const cam = ctx.camera; let cx = 0, cy = 1, cz = 0;
    if (cam) { cx = cam.position.x - ex; cy = cam.position.y - ey; cz = cam.position.z - ez; const cl = Math.hypot(cx, cy, cz) || 1; cx /= cl; cy /= cl; cz /= cl; }
    const W = CAM_BIAS; let lx = tx * (1 - W) + cx * W, ly = ty * (1 - W) + cy * W, lz = tz * (1 - W) + cz * W;
    const yaw = -Math.atan2(lz, lx), pitch = Math.atan2(ly, Math.hypot(lx, lz));      // pitch > 0 looks up
    let d = yaw - v.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); v.yaw += d * Math.min(1, dt * 7);
    v.pitch += (pitch - v.pitch) * Math.min(1, dt * 7);
    if (v.eye) { v.eye.rotation.order = 'YZX'; v.eye.rotation.set(0, v.yaw, v.pitch); }
    // pupil: contracts with the charge, blown wide for an instant after each gaze, shut while rising / folding
    if (charge < v.lastCharge - 0.3) v.pup = 1.7;
    v.lastCharge = charge;
    v.pup += ((1 - 0.65 * charge) - v.pup) * Math.min(1, dt * 5);
    if (v.pupil) v.pupil.scale.setScalar(Math.max(0.05, v.pup * (0.3 + 0.7 * k)));
  }

  /** World position of the eye (pupil) of the summon nearest to logical (x, y), for gaze beams; null if none is drawn. */
  gazeFrom(x, y, out) {
    let best = null, bd = 60 * 60;
    for (const [s, v] of this.views) { const d = (s.x - x) ** 2 + (s.y - y) ** 2; if (d < bd) { bd = d; best = v; } }
    if (!best || !best.muzzles.length) return null;
    best.group.updateMatrixWorld(true); return best.muzzles[0].getWorldPosition(out || _v);
  }

  stats() { let calls = 0, tris = 0; for (const v of this.views.values()) { calls += v.mesh ? 1 : 3; tris += v.tris || 0; } return { calls, tris }; }
  dispose() { for (const v of this.views.values()) v.dispose(); this.views.clear(); }
}
