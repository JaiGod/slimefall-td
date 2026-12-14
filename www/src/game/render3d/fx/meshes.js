/**
 * render3d/fx/meshes.js — the few solid shapes the FX layer needs (projectile bodies, traps), each drawn
 * as one InstancedMesh with a shared, light-free toon-ish shader (a fixed sun direction, rim and a small
 * highlight). They are 6–20 px on screen, so the shading only has to give volume and a readable colour;
 * skipping the scene's light loop keeps hundreds of them essentially free.
 *
 * Unit conventions: geometries are about radius 1 and "fly along +X"; instances scale them to logical px.
 */
import * as THREE from 'three';
import { mergeGeometries } from '../../../../vendor/three/utils/BufferGeometryUtils.js';

const C = new THREE.Color();
/** Give a geometry per-vertex colours: `fn(x, y, z)` returns a CSS colour / hex, or pass a constant. */
function paint(geo, fn) {
  const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, a = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { C.set(typeof fn === 'function' ? fn(p.getX(i), p.getY(i), p.getZ(i)) : fn); a[i * 3] = C.r; a[i * 3 + 1] = C.g; a[i * 3 + 2] = C.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g;
}

/** Sling stone: a knapped, slightly flattened pebble (jittered icosahedron, flat-shaded facets). */
function rockGeo() {
  const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), j = 0.82 + 0.3 * Math.abs(Math.sin(x * 12.9 + y * 78.2 + z * 37.7)); p.setXYZ(i, x * j * 1.12, y * j * 0.8, z * j); }
  g.computeVertexNormals(); return paint(g, (x, y) => (y > 0.2 ? '#ffffff' : '#c9c9c9'));
}

/** Glaive: four swept blades around a hub, a plate thin enough to read as a blade when it banks. */
function glaiveGeo() {
  const s = new THREE.Shape(), n = 4;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2, pt = (da, r) => [Math.cos(a + da) * r, Math.sin(a + da) * r];
    const tip = pt(0, 1), belly = pt(0.42, 0.6), root = pt(0.95, 0.3), back = pt(1.25, 0.42);
    if (k === 0) s.moveTo(...tip); else s.lineTo(...tip);
    s.quadraticCurveTo(...belly, ...root); s.lineTo(...back);   // cutting edge sweeps back to the root, then a notch before the next blade
  }
  s.closePath();
  const blade = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.06, bevelSegments: 1, curveSegments: 5 });
  blade.translate(0, 0, -0.06); blade.rotateX(-Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.22, 0.22, 0.3, 8);
  return mergeGeometries([paint(blade, (x, y, z) => (Math.hypot(x, z) > 0.55 ? '#ffffff' : '#aab4c0')), paint(hub, '#5a6472')]);
}

/** Splinter / bolt: an elongated octahedron pointing along +X. */
function shardGeo() { const g = new THREE.OctahedronGeometry(1, 0); g.scale(1.7, 0.42, 0.42); return paint(g, (x) => (x > 0.2 ? '#ffffff' : '#bfc7d1')); }

/** Rolling wave crest: a crescent ridge with a steep front lip, foam on top, tapering to nothing at both ends. */
function waveGeo() {
  const segs = 14, prof = [[0.45, 0, '#2b7fc4'], [0.82, 0.55, '#58b4ec'], [1.02, 0.95, '#f4fbff'], [1.12, 0.62, '#e8f7ff'], [1.06, 0, '#3d97d8']]; // [radius, height, colour] back foot → crest → curling lip → front foot
  const pos = [], colr = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs, th = (u - 0.5) * 2.1, taper = Math.sin(u * Math.PI) ** 0.6;
    for (const [r, h, c] of prof) { const rr = 1 + (r - 1) * (0.35 + 0.65 * taper); pos.push(-1 + Math.cos(th) * rr, h * taper, Math.sin(th) * rr); C.set(c); colr.push(C.r, C.g, C.b); }
  }
  const m = prof.length;
  for (let i = 0; i < segs; i++) for (let j = 0; j < m - 1; j++) { const a = i * m + j, b = a + m; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.setIndex(idx);
  g.computeVertexNormals(); return g;
}

/** Spike web: silk strands pegged to the road with a ring of forged spikes — what a slime actually rolls over. */
function webGeo() {
  const parts = [], silk = '#eef2f6', iron = '#5d6773', strand = (x0, z0, x1, z1, w = 0.07) => {
    const len = Math.hypot(x1 - x0, z1 - z0), g = new THREE.BoxGeometry(len, 0.05, w); g.rotateY(-Math.atan2(z1 - z0, x1 - x0)); g.translate((x0 + x1) / 2, 0.06, (z0 + z1) / 2); parts.push(paint(g, silk));
  };
  const P = (i, r) => [Math.cos((i / 6) * Math.PI * 2) * r, Math.sin((i / 6) * Math.PI * 2) * r];
  for (let i = 0; i < 3; i++) strand(...P(i, 1.05), ...P(i + 3, 1.05));                                  // three spokes through the centre
  for (const r of [0.48, 0.9]) for (let i = 0; i < 6; i++) strand(...P(i, r), ...P(i + 1, r), 0.055);    // two hexagonal rounds
  const spike = (x, z, h, lean) => { const g = new THREE.ConeGeometry(0.13, h, 5); g.translate(0, h / 2, 0); g.rotateZ(-lean * x); g.rotateX(lean * z); g.translate(x, 0.04, z); parts.push(paint(g, (px, py) => (py > h * 0.55 ? '#e8edf2' : iron))); };
  spike(0, 0, 0.75, 0); for (let i = 0; i < 6; i++) { const [x, z] = P(i, 0.48); spike(x, z, 0.55, 0.5); }
  for (let i = 0; i < 6; i++) { const [x, z] = P(i + 0.5, 0.86); spike(x, z, 0.36, 0.45); }
  return mergeGeometries(parts);
}

/** Toadstool: flared stem, domed cap with a rolled lip, pale warts. */
function mushroomGeo() {
  const V = (r, y) => new THREE.Vector2(r, y), parts = [];
  parts.push(paint(new THREE.LatheGeometry([V(0, 0), V(0.42, 0), V(0.36, 0.12), V(0.24, 0.4), V(0.22, 0.78), V(0, 0.78)], 10), (x, y) => (y < 0.1 ? '#cdbf9c' : '#f3ead2')));
  parts.push(paint(new THREE.LatheGeometry([V(0.2, 0.7), V(0.92, 0.62), V(1.0, 0.74), V(0.9, 1.02), V(0.6, 1.3), V(0.25, 1.44), V(0, 1.47)], 14), (x, y) => (y < 0.72 ? '#f1dfc4' : '#e53935')));
  for (const [a, r, y, s] of [[0.3, 0.55, 1.26, 0.17], [2.2, 0.7, 1.1, 0.14], [4.1, 0.5, 1.3, 0.15], [5.4, 0.78, 1.0, 0.12], [1.2, 0.2, 1.43, 0.13], [3.3, 0.8, 0.98, 0.11]]) {
    const g = new THREE.SphereGeometry(s, 6, 4); g.scale(1, 0.5, 1); g.translate(Math.cos(a) * r, y, Math.sin(a) * r); parts.push(paint(g, '#fffdf3'));
  }
  return mergeGeometries(parts);
}

const VERT = /* glsl */`
attribute float aGlow;
varying vec3 vN, vC, vV; varying float vG;
void main(){
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vN = mat3(instanceMatrix) * normal; vC = color * instanceColor; vG = aGlow; vV = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const FRAG = /* glsl */`
uniform vec3 uSun;
varying vec3 vN, vC, vV; varying float vG;
void main(){
  vec3 n = normalize(vN), v = normalize(vV); float d = dot(n, uSun) * 0.5 + 0.5, rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  float spec = pow(max(dot(reflect(-uSun, n), v), 0.0), 20.0);
  vec3 lit = vC * (0.3 + 1.0 * d * d) + vec3(0.9, 0.95, 1.0) * (rim * 0.22 + spec * 0.45);
  gl_FragColor = vec4(mix(lit, vC * (1.9 + rim), vG), 1.0);   // vG: 0 = lit solid, 1 = self-lit (fireball cores, arcane orbs)
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YZX'), V3 = new THREE.Vector3(), S3 = new THREE.Vector3();

export class MeshBatch {
  constructor(ctx, geo, cap, mat) {
    this.cap = cap; this.n = 0;
    this.glow = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1); this.glow.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aGlow', this.glow);
    const m = this.mesh = new THREE.InstancedMesh(geo, mat, cap); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, C.set('#fff')); m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; m.count = 0; m.visible = false; ctx.scene.add(m);
  }
  begin() { this.n = 0; }
  /** yaw about +Y (0 = +X, towards +Z positive), pitch = nose up, roll about the flight axis. c·k colour, glow 0..1. */
  push(x, y, z, sx, sy, sz, yaw, pitch, roll, c, k = 1, glow = 0) {
    if (this.n >= this.cap) return; const i = this.n++, m = this.mesh;
    E.set(roll, -yaw, pitch); Q.setFromEuler(E); M.compose(V3.set(x, y, z), Q, S3.set(sx, sy, sz)); M.toArray(m.instanceMatrix.array, i * 16);
    const a = m.instanceColor.array; a[i * 3] = c.r * k; a[i * 3 + 1] = c.g * k; a[i * 3 + 2] = c.b * k; this.glow.array[i] = glow;
  }
  end() {
    const m = this.mesh; m.count = this.n; m.visible = this.n > 0; if (!this.n) return;
    m.instanceMatrix.addUpdateRange(0, this.n * 16); m.instanceMatrix.needsUpdate = true;
    m.instanceColor.addUpdateRange(0, this.n * 3); m.instanceColor.needsUpdate = true;
    this.glow.addUpdateRange(0, this.n); this.glow.needsUpdate = true;
  }
}

/** All solid FX batches. */
export function createMeshes(ctx) {
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, vertexColors: true, uniforms: { uSun: { value: new THREE.Vector3(-0.41, 0.87, -0.25).normalize() } } });
  const sphere = paint(new THREE.SphereGeometry(1, 12, 8), '#ffffff');
  return {
    mat,
    rock: new MeshBatch(ctx, rockGeo(), 700, mat), glaive: new MeshBatch(ctx, glaiveGeo(), 260, mat), sphere: new MeshBatch(ctx, sphere, 500, mat),
    shard: new MeshBatch(ctx, shardGeo(), 900, mat), wave: new MeshBatch(ctx, waveGeo(), 120, mat),
    web: new MeshBatch(ctx, webGeo(), 320, mat), mushroom: new MeshBatch(ctx, mushroomGeo(), 200, mat),
  };
}
export const MESH_KEYS = ['rock', 'glaive', 'sphere', 'shard', 'wave', 'web', 'mushroom'];
