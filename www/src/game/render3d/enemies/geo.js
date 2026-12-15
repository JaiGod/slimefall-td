/**
 * render3d/enemies/geo.js — every enemy shape, built in code.
 *
 * Unit convention: a slime body has radius 1 at its lip and stands on y = 0 facing +X; instances are scaled by
 * the enemy's radius. Accessories are modelled in that same body space, so most of them ride the body's matrix
 * unchanged (and squash with it). Each part carries a vertex colour and `aFix` (see materials.js): 0 = take the
 * instance tint, 1 = keep own colour, 2 = keep own colour and glow.
 */
import * as THREE from 'three';
import { mergeGeometries } from '../../../../vendor/three/utils/BufferGeometryUtils.js';

const C = new THREE.Color();
/** Tag a geometry with colour + fix and make it mergeable. `flat` gives faceted shading (crystals, armour). */
export function part(geo, color = '#ffffff', fix = 0, flat = false) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (flat) g.computeVertexNormals();
  g.deleteAttribute('uv');
  const n = g.attributes.position.count, col = new Float32Array(n * 3), fx = new Float32Array(n).fill(fix);
  C.set(color); for (let i = 0; i < n; i++) C.toArray(col, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('aFix', new THREE.BufferAttribute(fx, 1));
  return g;
}
export const merge = (parts) => mergeGeometries(parts, false);
const at = (g, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) => { g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(...s))); return g; };

/**
 * The slime: a drop of jelly sagging under its own weight. The foot flares into a lip where it meets the ground,
 * there is a slight waist above it, and the crown is a soft dome — not a sphere. Eyes sit high on the front so the
 * steep game camera sees them whichever way the slime is heading.
 */
export function slimeGeo(seg = 14, lod = false) {
  const prof = lod
    ? [[0, 0], [0.9, 0], [1.05, 0.13], [0.96, 0.42], [0.82, 0.8], [0.5, 1.08], [0, 1.2]]
    : [[0, 0], [0.86, 0], [1.0, 0.03], [1.06, 0.13], [1.02, 0.26], [0.96, 0.42], [0.92, 0.62], [0.8, 0.84], [0.6, 1.03], [0.32, 1.15], [0, 1.2]];
  const body = part(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg), '#ffffff', 0);
  const parts = [body];
  for (const s of [-1, 1]) {
    const eye = lod ? new THREE.IcosahedronGeometry(0.2, 0) : new THREE.SphereGeometry(0.2, 7, 5);
    parts.push(part(at(eye, 0.64, 0.8, s * 0.33, 0, 0, 0, [0.8, 1.05, 1]), '#ffffff', 1));
    const pupil = lod ? new THREE.OctahedronGeometry(0.11, 0) : new THREE.SphereGeometry(0.115, 6, 4);
    parts.push(part(at(pupil, 0.75, 0.88, s * 0.345), '#14141c', 1));
  }
  return merge(parts);
}

/** Shellback armour: three overlapping arched plates over the back, like a pill-bug; the face stays open. */
export function carapaceGeo() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const r = 1.13 - i * 0.035, plate = new THREE.SphereGeometry(r, 9, 3, Math.PI * 1.22, Math.PI * 1.56, 0.12 + i * 0.36, 0.52);
    parts.push(part(at(plate, -0.02, 0.2 - i * 0.02, 0, 0, 0, 0, [1, 0.98, 1]), ['#c3c8d0', '#9aa0aa', '#7b818c'][i], 0, true));
  }
  for (const s of [-1, 1]) parts.push(part(at(new THREE.SphereGeometry(0.07, 5, 3), -0.1, 1.08, s * 0.5), '#3d4048', 1)); // rivets on the top plate
  return merge(parts);
}

/** Crystal growth: a cluster of five-sided spikes leaning out of the back; tips are lighter than the roots. */
export function shardsGeo() {
  const spec = [[-0.15, 1.0, 0, 0.75, 0, 0.25], [-0.5, 0.8, 0.3, 0.55, 0.5, 0.7], [-0.5, 0.8, -0.3, 0.55, -0.5, 0.7], [0, 0.95, 0.5, 0.45, 0.75, 0.1], [0, 0.95, -0.5, 0.45, -0.75, 0.1], [-0.75, 0.5, 0, 0.5, 0, 1.0]];
  return merge(spec.map(([x, y, z, h, rx, rz]) => {
    const g = part(at(new THREE.ConeGeometry(0.2 + h * 0.08, h * 1.35, 5).translate(0, h * 0.5, 0), x, y, z, rx, 0, rz), '#ffffff', 0, true);
    const p = g.attributes.position, c = g.attributes.color;
    for (let i = 0; i < p.count; i++) { const k = 0.55 + 0.45 * Math.min(1, Math.max(0, (p.getY(i) - y) / h + 0.2)); c.setXYZ(i, k, k, k); }
    return g;
  }));
}

/** Prism's lens: an elongated octahedron that floats above it (self-lit, white — the body does the rainbow). */
export const gemGeo = () => part(new THREE.OctahedronGeometry(0.42, 0).scale(0.8, 1.4, 0.8), '#ffffff', 2, true);

/** Mender's bloom: four broad petals in a cross on the crown — a flower that reads as a medic's plus from above. */
export function cloverGeo() {
  const parts = [part(at(new THREE.SphereGeometry(0.15, 6, 4), 0, 1.24, 0, 0, 0, 0, [1, 0.6, 1]), '#ffe066', 2)];
  for (let i = 0; i < 4; i++) parts.push(part(at(new THREE.SphereGeometry(0.26, 7, 4).scale(1.25, 0.22, 0.8).translate(0.34, 0, 0), 0, 1.2, 0, 0, (i * Math.PI) / 2, 0.18), '#f4fff0', 1));
  return merge(parts);
}

/** Disruptor's emitter: a coil collar and two prongs that end in charged beads. */
export function antennaGeo() {
  const parts = [];
  for (const s of [-1, 1]) {
    parts.push(part(at(new THREE.CylinderGeometry(0.045, 0.07, 0.75, 5).translate(0, 0.375, 0), -0.05, 1.08, s * 0.2, s * 0.55, 0, 0), '#2e1a26', 1));
    parts.push(part(at(new THREE.CylinderGeometry(0.11, 0.11, 0.07, 6).translate(0, 0.3, 0), -0.05, 1.08, s * 0.2, s * 0.55, 0, 0), '#f1e6ea', 1));
    parts.push(part(at(new THREE.SphereGeometry(0.15, 6, 4), -0.05, 1.76, s * 0.62), '#ff8aa3', 2));
  }
  return merge(parts);
}

/**
 * One membrane wing (root at the origin, spanning +Z); drawn twice per flyer, mirrored and flapping.
 * Dragonfly plan: a long fore lobe and a shorter hind lobe from the same root, cambered so it catches the light.
 */
export function wingGeo() {
  const lobe = (len, w, sweep) => { const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.bezierCurveTo(w * 0.9, len * 0.15, w * 1.1 + sweep, len * 0.8, sweep, len); sh.bezierCurveTo(sweep - w * 0.75, len * 0.85, -w * 0.5, len * 0.3, 0, 0); return sh; };
  const g = new THREE.ShapeGeometry([lobe(1.25, 0.42, 0.1), lobe(0.85, 0.34, -0.55)], 7).rotateX(Math.PI / 2); // shape y → +Z (span), shape x → +X (chord)
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const z = p.getZ(i); p.setY(i, Math.sin(Math.min(1, z / 1.25) * Math.PI) * 0.16 + z * 0.12); }
  g.computeVertexNormals();
  const out = part(g, '#ffffff', 0), c = out.attributes.color, q = out.attributes.position;
  for (let i = 0; i < q.count; i++) { const k = 0.72 + 0.28 * Math.min(1, q.getZ(i) / 1.1); c.setXYZ(i, k, k, k); } // darker at the root, pale at the tip
  return out;
}

/** A swept fin: Dartling's crest and the Gasbag's tail planes. Root along X at the origin, rising in +Y. */
export function finGeo() {
  const sh = new THREE.Shape(); sh.moveTo(0.5, 0); sh.quadraticCurveTo(0.1, 0.5, -0.75, 0.72); sh.quadraticCurveTo(-0.45, 0.3, -0.5, 0); sh.closePath();
  return part(new THREE.ExtrudeGeometry(sh, { depth: 0.09, bevelEnabled: false, curveSegments: 5 }).translate(0, 0, -0.045), '#ffffff', 0, true);
}

/** Gravecaller's cowl: a hood drawn over the crown and back with a drooping point, open at the face. */
export function hoodGeo() {
  const g = new THREE.SphereGeometry(1, 12, 6, Math.PI * 1.12, Math.PI * 1.76, 0, 1.75);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), up = Math.max(0, y);
    // pull the crown up and back into a point; flare the hem slightly so it reads as cloth, not a helmet
    p.setXYZ(i, x * (1.13 + (1 - up) * 0.06) - up * up * 0.42, y * 1.0 + up * up * up * 0.55, z * (1.13 + (1 - up) * 0.06));
  }
  g.computeVertexNormals();
  return part(at(g, 0, 0.42, 0), '#2a1d3f', 1);
}

/** Gravecaller's crook: a bent staff carried at its side with a caged soul-light at the top. */
export function staffGeo() {
  const curve = new THREE.CatmullRomCurve3([[0, 0, 0], [0.04, 0.9, 0], [0, 1.65, 0], [0.16, 1.95, 0], [0.38, 1.9, 0], [0.4, 1.7, 0]].map((v) => new THREE.Vector3(...v)));
  return at(merge([
    part(new THREE.TubeGeometry(curve, 12, 0.055, 5), '#5b4030', 1),
    part(new THREE.IcosahedronGeometry(0.17, 0).translate(0.26, 1.62, 0), '#9dff7a', 2, true),
  ]), 0.25, 0, 0.98, 0, -0.3, 0.08);
}

/** A hoop: Flicker's portal ring (tilted, spinning) and Splitter's seam (upright). */
export const ringGeo = () => part(new THREE.TorusGeometry(1, 0.06, 5, 22), '#ffffff', 0);

/** Emberling's flame: a teardrop that leans back as it moves. */
export function flameGeo() {
  const prof = [[0, 0], [0.26, 0.08], [0.34, 0.3], [0.24, 0.6], [0.1, 0.9], [0, 1.15]];
  return part(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 6).translate(0, 1.08, 0), '#ffd166', 2);
}

/** Mossback's overgrowth: a moss cap over the crown with three toadstools rooted in it. */
export function mossGeo() {
  const cap = new THREE.SphereGeometry(1, 10, 4, 0, Math.PI * 2, 0, 1.02), p = cap.attributes.position;
  for (let i = 0; i < p.count; i++) { const k = 1 + 0.07 * Math.sin(p.getX(i) * 9) * Math.cos(p.getZ(i) * 8); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); } // lumpy, hand-laid turf
  cap.computeVertexNormals();
  const parts = [part(at(cap, -0.06, 0.34, 0, 0, 0, 0.14, [1.0, 0.96, 1.0]), '#3f6b2a', 1)];
  for (const [x, y, z, s, rz] of [[-0.25, 1.24, 0.2, 1, 0.2], [-0.6, 1.02, -0.3, 0.75, 0.55], [0.05, 1.22, -0.35, 0.6, -0.1]]) {
    parts.push(part(at(new THREE.CylinderGeometry(0.06, 0.08, 0.3, 5).translate(0, 0.15, 0), x, y, z, 0, 0, rz, s), '#f3ead2', 1));
    parts.push(part(at(new THREE.SphereGeometry(0.22, 7, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.75, 1).translate(0, 0.28, 0), x, y, z, 0, 0, rz, s), '#c9472e', 1));
  }
  return merge(parts);
}

/** Behemoth horns: two blunt, forward-curving horns of bone. */
export function hornsGeo() {
  return merge([-1, 1].map((s) => {
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0.1, 0.95, s * 0.5), new THREE.Vector3(0.1, 1.45, s * 0.95), new THREE.Vector3(0.5, 1.55, s * 0.8));
    const g = new THREE.TubeGeometry(curve, 6, 0.15, 6), p = g.attributes.position, rings = 7, per = p.count / rings;
    for (let i = 0; i < p.count; i++) { // taper the tube to a blunt tip
      const ring = Math.floor(i / per), c = curve.getPoint(ring / (rings - 1)), k = 1 - 0.75 * (ring / (rings - 1));
      p.setXYZ(i, c.x + (p.getX(i) - c.x) * k, c.y + (p.getY(i) - c.y) * k, c.z + (p.getZ(i) - c.z) * k);
    }
    g.computeVertexNormals();
    return part(g, '#efe4c8', 1);
  }));
}

/** A crown: band, five points with beads, and gems in the band. `metal`/`gem` let the Abyss King wear a dark one. */
export function crownGeo(metal = '#f2c230', gem = '#ff4d6d', spike = 0.34) {
  const parts = [part(new THREE.CylinderGeometry(0.52, 0.46, 0.2, 10, 1, true).translate(0, 0.1, 0), metal, 1, true)];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2, x = Math.cos(a) * 0.5, z = Math.sin(a) * 0.5;
    parts.push(part(at(new THREE.ConeGeometry(0.15, spike, 4).translate(0, spike / 2, 0), x, 0.18, z, 0, -a, -0.14), metal, 1, true));
    parts.push(part(at(new THREE.SphereGeometry(0.06, 5, 3), x * 1.07, 0.2 + spike, z * 1.07), metal, 1));
    const b = a + Math.PI / 5;
    parts.push(part(at(new THREE.OctahedronGeometry(0.075, 0), Math.cos(b) * 0.5, 0.1, Math.sin(b) * 0.5), gem, 2, true));
  }
  return merge(parts);
}

/** Angry brows: two dark wedges slanting down towards the nose. */
export function browsGeo() {
  return merge([-1, 1].map((s) => part(at(new THREE.BoxGeometry(0.1, 0.09, 0.36), 0.66, 1.03, s * 0.33, s * -0.5, s * 0.25, -0.55), '#17171f', 1)));
}

/** The secret Rubber Duck: head, bill and a tail flick on a slime-shaped body. */
export function duckGeo() {
  return merge([
    part(at(new THREE.SphereGeometry(0.5, 9, 6), 0.42, 1.28, 0), '#ffe14d', 1),
    part(at(new THREE.SphereGeometry(0.2, 6, 4).scale(1.5, 0.45, 1.1), 0.92, 1.2, 0), '#ff8c1a', 1),
    part(at(new THREE.SphereGeometry(0.075, 5, 3), 0.76, 1.42, 0.24), '#14141c', 1), part(at(new THREE.SphereGeometry(0.075, 5, 3), 0.76, 1.42, -0.24), '#14141c', 1),
    part(at(new THREE.ConeGeometry(0.28, 0.5, 5), -0.85, 0.85, 0, 0, 0, 0.9), '#ffe14d', 1),
  ]);
}

/** Hollowmaw: a wide, dark maw across its front, ringed with pale fangs, and two small violet eyes above it. */
export function mawGeo() {
  const parts = [part(at(new THREE.SphereGeometry(1, 12, 8), 0.8, 0.5, 0, 0, 0, 0, [0.22, 0.36, 0.6]), '#07030c', 1)];
  for (const [z, up] of [[-0.42, 1], [-0.14, 1], [0.14, 1], [0.42, 1], [-0.28, -1], [0, -1], [0.28, -1]]) {
    parts.push(part(at(new THREE.ConeGeometry(0.07, 0.24, 4), 0.95, 0.5 + up * 0.2, z, up > 0 ? Math.PI : 0, 0, 0), '#efe4c8', 1, true));
  }
  for (const s of [-1, 1]) parts.push(part(at(new THREE.SphereGeometry(0.09, 6, 4), 0.74, 1.0, s * 0.26), '#c77dff', 2));
  return merge(parts);
}

/** Bulwark: an iron-banded shield-plate armour over its back and brow (pairs with the carapace). */
export function plateArmorGeo() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const a = -0.6 + i * 0.6;
    parts.push(part(at(new THREE.BoxGeometry(0.62, 0.12, 1.25), -0.15 + i * 0.32, 1.0 - Math.abs(a) * 0.25, 0, 0, 0, -a * 0.55), '#8a929e', 1, true));
    parts.push(part(at(new THREE.BoxGeometry(0.66, 0.05, 1.3), -0.15 + i * 0.32, 1.07 - Math.abs(a) * 0.25, 0, 0, 0, -a * 0.55), '#3a3f48', 1, true));
  }
  for (const s of [-1, 1]) parts.push(part(at(new THREE.SphereGeometry(0.08, 5, 3), 0.3, 1.0, s * 0.5), '#c79a3c', 1));
  return merge(parts);
}

/** Shield shell. */
export const bubbleGeo = () => new THREE.SphereGeometry(1, 20, 12);

/**
 * Clockwork golem (tower minion): a squat brass automaton — barrel chest with a viewing port, riveted shoulders,
 * stub legs, and the wind-up key in its back that explains why it only walks so far.
 */
export function golemGeo() {
  const brass = '#c99a3a', steel = '#6c7480', dark = '#2c3038';
  const chest = new THREE.LatheGeometry([[0, 0.42], [0.5, 0.42], [0.62, 0.6], [0.66, 0.95], [0.58, 1.25], [0.4, 1.38], [0, 1.4]].map(([r, y]) => new THREE.Vector2(r, y)), 8);
  const parts = [part(chest, brass, 0, true)];
  parts.push(part(at(new THREE.CylinderGeometry(0.3, 0.34, 0.34, 8), 0, 1.57, 0), steel, 1, true));               // head drum
  parts.push(part(at(new THREE.BoxGeometry(0.1, 0.1, 0.4), 0.3, 1.6, 0), '#7df9ff', 2));                          // eye slit
  parts.push(part(at(new THREE.CylinderGeometry(0.2, 0.2, 0.06, 8), 0.63, 0.95, 0, 0, 0, Math.PI / 2), dark, 1));   // chest port
  for (const s of [-1, 1]) {
    parts.push(part(at(new THREE.BoxGeometry(0.3, 0.45, 0.28), 0.02, 0.22, s * 0.3), steel, 1, true));            // legs
    parts.push(part(at(new THREE.SphereGeometry(0.22, 6, 4), 0, 1.2, s * 0.72), steel, 1, true));                 // shoulders
    parts.push(part(at(new THREE.BoxGeometry(0.22, 0.6, 0.22), 0.1, 0.78, s * 0.8, 0, 0, 0.25), brass, 0, true)); // arms
    parts.push(part(at(new THREE.BoxGeometry(0.3, 0.24, 0.3), 0.22, 0.42, s * 0.8), dark, 1, true));              // fists
  }
  parts.push(part(at(new THREE.CylinderGeometry(0.045, 0.045, 0.4, 5), -0.75, 1.0, 0, 0, 0, Math.PI / 2), dark, 1));
  parts.push(part(at(new THREE.TorusGeometry(0.2, 0.05, 4, 8), -1.0, 1.0, 0, 0, Math.PI / 2, 0, [1, 1.3, 1]), dark, 1)); // wind-up key
  return merge(parts);
}
