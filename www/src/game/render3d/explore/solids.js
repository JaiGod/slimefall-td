/**
 * explore/solids.js — what the walker can stand on and bump into, measured from the real models.
 *
 * A FOOTPRINT is a small height field of one model in its own local space (built once per geometry and cached):
 * every triangle is point-sampled on a grid of ~40 × 40 cells, and each cell keeps
 *   top  the height of the solid that rises from the ground in that cell (what you stand on, or the wall you walk into)
 *   ov   the underside of the lowest overhang above it (an arch, a canopy, a turret's barrel) — you walk under it,
 *        and a jump bumps your head on it
 *   ovTop the top of that overhanging solid (the walk on top of an arch) — you can stand on it
 * Samples are read bottom-up with the face direction: an underside (normal down) with head room (1.75 m) below it
 * starts an overhang; lower undersides are parts sunk into one another or a low canopy, so they count as solid; an
 * upper or side face with nothing below it is the top of a closed solid (models often have no bottom faces).
 * So a tower's plinth reads as a low ring you can step or jump onto, the body above it as a wall, the arch of the
 * portal as a doorway, a rock as a hump with its real height. Towers are not rotated by the game (only their turret
 * node turns, above head height), so the field is valid as built; scenery props are rotated per instance and the
 * query rotates the point instead.
 *
 * An OBSTACLE (pooled record, see ExploreView.gather) places a footprint in the world:
 *   { fp, cx, cz, y0, k, c, s, R, top, cr }   k = world units per local unit, c / s = cos / sin of its yaw,
 *   R = bounding radius (world), top = highest standable/wall top (world), cr = camera radius
 * or is a plain cylinder `{ fp: null, cx, cz, r, top }` (placeholders, set pieces whose model is missing).
 * Towers carry `tier` (towerTiers below) and are sampled as plinth + core instead of raw cells.
 */
import * as THREE from 'three';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _n = new THREE.Vector3(), _d = new THREE.Vector3();
const MAXN = 40;                     // cells along the longer side

/**
 * Build a footprint from meshes: list of { geo: BufferGeometry, matrix: Matrix4 (geometry → model local) }.
 * `unit` = how many local units make one metre (used for the gap and the cell size floor).
 * A generator: it yields every few hundred triangles so the caller can spread the work over frames (a big tower
 * model is ~5 k triangles; measured whole it would be a visible hitch on a phone). `buildFootprint` runs it at once.
 */
export function buildFootprint(list, unit = 1, maxN = MAXN) { const it = footprintJob(list, unit, maxN); let r; do r = it.next(); while (!r.done); return r.value; }
export function* footprintJob(list, unit = 1, maxN = MAXN) {
  // bounds
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = 0;
  for (const { geo, matrix } of list) {
    const P = geo.attributes.position;
    for (let i = 0; i < P.count; i++) {
      _a.fromBufferAttribute(P, i).applyMatrix4(matrix);
      if (_a.y < 0.04 * unit) continue;                        // sunk footings and ground decals do not count
      if (_a.x < x0) x0 = _a.x; if (_a.x > x1) x1 = _a.x; if (_a.z < z0) z0 = _a.z; if (_a.z > z1) z1 = _a.z; if (_a.y > y1) y1 = _a.y;
    }
  }
  if (!(x1 > x0)) return null;
  const span = Math.max(x1 - x0, z1 - z0), cell = Math.max(span / maxN, 0.035 * unit), step = cell * 0.7;
  x0 -= cell; z0 -= cell;
  const nx = Math.ceil((x1 - x0) / cell) + 2, nz = Math.ceil((z1 - z0) / cell) + 2, N = nx * nz;
  const cells = new Array(N);
  const push = (x, y, z, t) => {
    const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell); if (i < 0 || j < 0 || i >= nx || j >= nz) return;
    const k = j * nx + i; (cells[k] || (cells[k] = [])).push(Math.round(y * 4096) * 4 + t);   // packed integer: y (local, 1/4096 steps) and face type 0 up, 1 side, 2 down
  };
  for (const { geo, matrix } of list) {
    const P = geo.attributes.position, I = geo.index, cnt = I ? I.count : P.count, flip = matrix.determinant() < 0 ? -1 : 1;
    for (let f = 0; f + 2 < cnt; f += 3) {
      if (f % 900 === 0) yield;
      const ia = I ? I.getX(f) : f, ib = I ? I.getX(f + 1) : f + 1, ic = I ? I.getX(f + 2) : f + 2;
      _a.fromBufferAttribute(P, ia).applyMatrix4(matrix); _b.fromBufferAttribute(P, ib).applyMatrix4(matrix); _c.fromBufferAttribute(P, ic).applyMatrix4(matrix);
      if (_a.y < 0.02 * unit && _b.y < 0.02 * unit && _c.y < 0.02 * unit) continue;
      _n.subVectors(_b, _a).cross(_d.subVectors(_c, _a)); const nl = _n.length(); if (nl < 1e-12) continue;
      const ny = (_n.y / nl) * flip, t = ny > 0.35 ? 0 : ny < -0.35 ? 2 : 1;
      // samples: about one per `step` along the longest edge, but no more than the area needs (long slivers)
      const e = Math.max(_a.distanceTo(_b), _b.distanceTo(_c), _c.distanceTo(_a));
      const n = Math.max(1, Math.min(24, Math.ceil(e / step), Math.ceil(Math.sqrt(nl) / step) + 2));
      for (let u = 0; u <= n; u++) for (let v = 0; v <= n - u; v++) {
        const wa = u / n, wb = v / n, wc = 1 - wa - wb;
        push(_a.x * wa + _b.x * wb + _c.x * wc, _a.y * wa + _b.y * wb + _c.y * wc, _a.z * wa + _b.z * wb + _c.z * wc, t);
      }
    }
  }
  yield;
  const top = new Float32Array(N), ov = new Float32Array(N).fill(Infinity), ovTop = new Float32Array(N), gap = 0.3 * unit, clear = 1.75 * unit;
  let maxTop = 0;
  for (let k = 0; k < N; k++) {
    const c = cells[k]; if (!c) continue;
    c.sort((p, q) => p - q);
    let h = 0, o = -1;                                         // o: top of the overhanging solid (an arch's roof walk), once found
    for (const p of c) {
      const t = ((p % 4) + 4) % 4, y = (p - t) / 16384;
      if (o >= 0) { if (y <= o + gap || t !== 2) o = Math.max(o, y); else break; continue; }
      if (y <= h + gap) { if (t !== 2 && y > h) h = y; continue; }
      if (t === 2) { if (y - h >= clear) { ov[k] = y; o = y; } continue; }   // an underside with room to walk beneath it: overhang. Lower ones are
                                                               // interpenetrating parts (a body sunk into its plinth) or a low canopy: solid
      h = y;                                                   // an upper or side face with no underside below: closed solid
    }
    top[k] = h; if (o >= 0) ovTop[k] = o; if (h > maxTop) maxTop = h; if (o > maxTop) maxTop = o;
  }
  // camera radius: how far from the origin the tall part (over half the height) reaches
  let core = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (top[j * nx + i] > maxTop * 0.5) core = Math.max(core, Math.hypot(x0 + (i + 0.5) * cell, z0 + (j + 0.5) * cell));
  let reach = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (top[k] > 0.02 * unit || ov[k] < Infinity) reach = Math.max(reach, Math.hypot(x0 + (i + 1) * cell, z0 + (j + 1) * cell)); }
  return { x0, z0, cell, nx, nz, top, ov, ovTop, maxTop, core, reach };
}

/** Footprint of a mesh hierarchy (a GLB template), in the template root's space. */
export function footprintOfObject(root, unit = 1) { const j = objectJob(root, unit); let r; do r = j.next(); while (!r.done); return r.value; }
export function* objectJob(root, unit = 1) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), list = [];
  root.traverse((o) => { if (o.isMesh && o.geometry?.attributes?.position && !/glow|swirl|flag|shadow/i.test(o.name)) list.push({ geo: o.geometry, matrix: new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld) }); });
  return list.length ? yield* footprintJob(list, unit) : null;
}

/**
 * Towers: a footprint is turned into two tiers, the way a player reads a tower — a PLINTH (the base course you step
 * or jump onto) and a CORE (the body: a wall). Raw geometry would make a thorn's spikes or a crab's legs into a maze
 * of tiny ledges; the tiers are measured from it instead (local metres):
 *   plinthR  the outermost ring (0.05 m bins) that is at least 60 % covered
 *   baseH    the median top of the outer 0.25 m of the plinth (its base course); > 1.55 m (out of jump reach) means all core
 *   coreR    the outermost ring whose median top stands 0.45 m above baseH (at least 0.3 m, at most plinthR − 0.12 m)
 *   coreTop  the model's top if the top is FLAT (half the core within 0.15 m of the highest point: walls, pads,
 *            barricades — you can climb onto those), else Infinity (a crown, a spire, a dish: never a floor)
 */
export function towerTiers(fp) {
  const BIN = 0.05, NB = 30, occ = new Array(NB).fill(0), all = new Array(NB).fill(0), tops = Array.from({ length: NB }, () => []);
  for (let j = 0; j < fp.nz; j++) for (let i = 0; i < fp.nx; i++) {
    const r = Math.hypot(fp.x0 + (i + 0.5) * fp.cell, fp.z0 + (j + 0.5) * fp.cell), b = Math.floor(r / BIN); if (b >= NB) continue;
    const t = fp.top[j * fp.nx + i]; all[b]++; if (t > 0.05) { occ[b]++; tops[b].push(t); }
  }
  const med = (a) => { if (!a.length) return 0; const s = a.slice().sort((p, q) => p - q); return s[s.length >> 1]; };
  let pb = 0; for (let b = NB - 1; b >= 0; b--) if (all[b] && occ[b] / all[b] >= 0.6) { pb = b; break; }
  const plinthR = (pb + 1) * BIN, ring = []; for (let b = Math.max(0, pb - 4); b <= pb; b++) ring.push(...tops[b]);
  let baseH = med(ring);
  let cb = 0; for (let b = pb; b >= 0; b--) if (med(tops[b]) > baseH + 0.45) { cb = b; break; }
  let coreR = Math.max(0.3, Math.min(plinthR - 0.12, (cb + 1) * BIN));
  if (baseH > 1.55) { baseH = 0; coreR = plinthR; }                  // a base course higher than a jump reaches: the whole tower is a wall
  let n = 0, hi = 0;
  for (let j = 0; j < fp.nz; j++) for (let i = 0; i < fp.nx; i++) {
    if (Math.hypot(fp.x0 + (i + 0.5) * fp.cell, fp.z0 + (j + 0.5) * fp.cell) > coreR) continue;
    n++; if (fp.top[j * fp.nx + i] >= fp.maxTop - 0.15) hi++;
  }
  const flat = n > 0 && hi / n >= 0.5;
  return { plinthR, baseH, coreR, coreTop: flat ? fp.maxTop : Infinity, wallTop: fp.maxTop, flat };
}

const ID = new THREE.Matrix4();
/** Footprint of one merged geometry (tower models: geometry space = model space). */
export const footprintOfGeometry = (geo, unit = 1) => buildFootprint([{ geo, matrix: ID }], unit, 30);
/** Towers: only the tiers are used, so a coarser grid (30 cells) is plenty. */
export function* towerJob(geo) { const fp = yield* footprintJob([{ geo, matrix: ID }], 1, 30); if (fp) fp.tier = towerTiers(fp); return fp; }

/**
 * Sample an obstacle at world (x, z): writes out.top (world height of the solid there, or -Infinity if none),
 * out.ov (world height of an overhang's underside, or Infinity) and out.ovTop (the top of that overhang).
 */
export function sample(o, x, z, out) {
  out.top = -Infinity; out.ov = Infinity; out.ovTop = -Infinity;
  const dx = x - o.cx, dz = z - o.cz;
  const fp = o.fp;
  if (!fp) { if (dx * dx + dz * dz <= o.r * o.r) out.top = o.y0 + o.top; return out; }
  if (o.tier) {                                                  // a tower: plinth ring + core
    const d2 = dx * dx + dz * dz, T = o.tier;
    if (d2 <= (T.coreR * o.k) ** 2) out.top = T.coreTop === Infinity ? 1e5 : o.y0 + T.coreTop * o.k;
    else if (d2 <= (T.plinthR * o.k) ** 2 && T.baseH > 0) out.top = o.y0 + T.baseH * o.k;
    return out;
  }
  if (dx * dx + dz * dz > o.R * o.R) return out;
  // world → local: undo the yaw (three's rotation.y = θ maps local (x, z) to (x c + z s, −x s + z c)) and the scale
  const lx = (dx * o.c - dz * o.s) / o.k, lz = (dx * o.s + dz * o.c) / o.k;
  const i = Math.floor((lx - fp.x0) / fp.cell), j = Math.floor((lz - fp.z0) / fp.cell);
  if (i < 0 || j < 0 || i >= fp.nx || j >= fp.nz) return out;
  const k = j * fp.nx + i, t = fp.top[k], v = fp.ov[k];
  if (t > 0) out.top = o.y0 + t * o.k;
  if (v < Infinity) { out.ov = o.y0 + v * o.k; out.ovTop = o.y0 + fp.ovTop[k] * o.k; }
  return out;
}
