/**
 * env/layout.js — where the set pieces go: spawn portals, exit gates and the corridors where roads leave the field.
 *
 * Paths may start or end off-screen (authored at -1 / 33 grid units). paintMap clamps the gate emoji into the field;
 * here we walk along the path instead, so the portal/gate always stands ON the road, `INSET` units inside the border.
 */
import { W, H } from '../../../config.js';

const INSET = 34;
const inside = (x, y, m) => x >= m && y >= m && x <= W - m && y <= H - m;

/** First path distance (walking from `from` in direction `step`) whose position lies inside the field shrunk by m. */
function firstInside(path, from, step, m, out) {
  for (let d = from; d >= 0 && d <= path.length; d += step) { path.posAt(d, out); if (inside(out.x, out.y, m)) return d; }
  return from;
}

function merge(list, r) {
  const out = [];
  for (const e of list) {
    const o = out.find((q) => Math.hypot(q.x - e.x, q.y - e.y) < r);
    if (!o) { out.push({ ...e, n: 1, ux: Math.cos(e.a), uy: Math.sin(e.a), pis: [e.pi] }); continue; }
    o.x = (o.x * o.n + e.x) / (o.n + 1); o.y = (o.y * o.n + e.y) / (o.n + 1); o.n++; o.ux += Math.cos(e.a); o.uy += Math.sin(e.a); o.pis.push(e.pi);
  }
  for (const o of out) if (o.n > 1) o.a = Math.hypot(o.ux, o.uy) / o.n > 0.35 ? Math.atan2(o.uy, o.ux) : -Math.PI / 2;   // roads meeting head-on: face the camera's far side
  return out;
}

/**
 * @returns {{ portals: {x,y,a,d,pi}[], gates: {x,y,a,d,pi}[], exits: {x,z,dx,dz}[], clip: {d0,d1}[] }}
 *   a    — direction of travel at that point (radians, logical space)
 *   clip — per path: the stretch of path distance between portal and gate (slimes outside it are behind a set piece)
 */
export function fieldEnds(game) {
  const portals = [], gates = [], exits = [], clip = [], p = { x: 0, y: 0, a: 0 };
  game.paths.forEach((path, pi) => {
    const [sx, sy] = path.pts[0], [ex, ey] = path.pts[path.pts.length - 1];
    const d0 = inside(sx, sy, INSET) ? 0 : firstInside(path, 0, 4, INSET, p);
    path.posAt(d0, p); portals.push({ x: p.x, y: p.y, a: p.a, d: d0, pi });
    if (!inside(sx, sy, 0)) { const de = firstInside(path, 0, 4, 0, p); path.posAt(de, p); exits.push({ x: p.x, z: p.y, dx: -Math.cos(p.a), dz: -Math.sin(p.a) }); }
    const d1 = inside(ex, ey, INSET) ? path.length : firstInside(path, path.length, -4, INSET, p);
    path.posAt(d1, p); gates.push({ x: p.x, y: p.y, a: p.a, d: d1, pi });
    if (!inside(ex, ey, 0)) { const de = firstInside(path, path.length, -4, 0, p); path.posAt(de, p); exits.push({ x: p.x, z: p.y, dx: Math.cos(p.a), dz: Math.sin(p.a) }); }
    clip.push({ d0, d1 });
  });
  return { portals: merge(portals, 70), gates: merge(gates, 90), exits, clip };
}
