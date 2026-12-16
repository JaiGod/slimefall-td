/**
 * env/terrain.js — the land (or sea, lava, cloud) around the play field.
 *
 * One grid mesh with a hole where the field is. Its inner edge sits exactly on the field rectangle at height 0 and
 * uses the same base tile as the field texture, so there is no visible border. From there it follows a per-theme
 * height function: flat for a `margin`, then hills / dunes / peaks / cavern walls / a shore dropping under a liquid
 * plane / an island cliff falling away. Vertex colours tint the tile towards rock on slopes and towards a summit
 * colour up high; a per-vertex haze factor dissolves everything into the theme's distance colour BEFORE tone
 * mapping, so the result is identical with and without the post-processing chain (scene.fog is applied after tone
 * mapping when drawing straight to the canvas and would shift colour between the two paths).
 *
 * The camera looks down at 56°, so there is never a horizon: this ring, the liquid plane and the backdrop are the
 * whole "sky" of the game.
 */
import * as THREE from 'three';
import { W, H, PATH_W } from '../../../config.js';
import { TILE } from './ground.js';
import { smooth, fbm, ridged, noise2, clamp01, mix, col, canvas } from './util.js';

const CELL = 40;
export const EXT = { w: 1000, n: 880, s: 560 };     // how far the terrain reaches beyond the field (west/east, north, south)

/** Height function for a theme. `exits` are road corridors that must stay level: [{ x, z, dx, dz }] on the field border. */
/** 0 on a road leaving the field, 1 away from it (the level corridors cut through the hills). */
export function corridorOf(exits) {
  return (x, z) => {
    let f = 1;
    for (const e of exits) {
      const px = x - e.x, pz = z - e.z, along = Math.max(0, Math.min(300, px * e.dx + pz * e.dz));
      const d = Math.hypot(px - e.dx * along, pz - e.dz * along);
      f = Math.min(f, smooth(34, 210, d + smooth(200, 300, along) * 180));   // wide, gentle banks
    }
    return f;
  };
}

export function makeHeight(T, seed, exits) {
  const sc = T.scale || 360, type = T.type;
  const corridor = corridorOf(exits);
  return (x, z) => {
    const dx = x < 0 ? -x : x > W ? x - W : 0, dn = z < 0 ? -z : 0, ds = z > H ? z - H : 0, d = Math.hypot(dx, dn + ds);
    if (d <= 0.001) return 0;
    const wn = (dn / d) ** 2, ws = (ds / d) ** 2, we = 1 - wn - ws;
    if (type === 'flat' || type === 'gridplane') return 0;
    if (type === 'island') {
      const rag = (fbm(x / 90, z / 90, seed + 3) - 0.5) * 60 + (noise2(x / 23, z / 23, seed + 4) - 0.5) * 14;
      const s = smooth(T.margin, T.margin + T.ramp, d + rag);
      const hK = s * s * T.drop * (0.9 + 0.2 * fbm(x / 60, z / 60, seed + 8));
      return -hK * corridor(x, z);
    }
    const amp = T.north * wn + T.south * ws + T.side * we, t = smooth(T.margin, T.margin + T.ramp, d), far = Math.max(0, d - T.margin);
    let n;
    if (type === 'dunes') n = ridged(x / sc * 0.55 + z / sc * 0.3, z / sc * 1.5, seed) * 0.8 + fbm(x / sc * 2, z / sc * 2, seed + 2) * 0.3;
    else if (type === 'peaks') n = Math.pow(ridged(x / sc, z / sc, seed), 1.4) * 0.85 + fbm(x / sc * 2.4, z / sc * 2.4, seed + 2) * 0.35;
    else if (type === 'cavern') n = 0.55 + fbm(x / sc * 1.6, z / sc * 1.6, seed) * 0.7 + Math.floor(fbm(x / sc * 0.9, z / sc * 0.9, seed + 6) * 4) * 0.06;
    else if (type === 'marsh') n = (fbm(x / sc * 1.8, z / sc * 1.8, seed) - 0.42) * 2.2;
    else n = 0.3 + fbm(x / sc, z / sc, seed) * 0.95;
    let h = t * (amp * n + (amp > 0 ? T.rise * far : 0));
    if (amp < 0) h = t * amp * (0.6 + 0.6 * fbm(x / sc * 1.5, z / sc * 1.5, seed + 5));     // shores and southern falls: smooth, always downhill
    return h * corridor(x, z);
  };
}

/**
 * Build the terrain ring.
 * @returns {{ mesh, heightAt, haze: THREE.Color (uniform value, scale it to dim the distance), extra: Object3D[] }}
 */
export function buildTerrain({ env, th, tileTex, exits, seed, low, emissiveTile }) {
  const T = env.terrain, heightAt = makeHeight(T, seed, exits);
  const x0 = -EXT.w, x1 = W + EXT.w, z0 = -EXT.n, z1 = H + EXT.s, nx = Math.round((x1 - x0) / CELL), nz = Math.round((z1 - z0) / CELL);
  const vx = nx + 1, vz = nz + 1, pos = new Float32Array(vx * vz * 3), uv = new Float32Array(vx * vz * 2), colr = new Float32Array(vx * vz * 3), haze = new Float32Array(vx * vz);
  const hs = new Float32Array(vx * vz);
  for (let j = 0; j < vz; j++) for (let i = 0; i < vx; i++) {
    const k = j * vx + i, x = x0 + i * CELL, z = z0 + j * CELL, h = heightAt(x, z);
    hs[k] = h; pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z; uv[k * 2] = x / TILE; uv[k * 2 + 1] = 1 - z / TILE;
  }
  const idx = [], island = T.type === 'island';
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * CELL, z = z0 + j * CELL;
    if (x >= 0 && x + CELL <= W && z >= 0 && z + CELL <= H) continue;            // the field itself is a separate, textured plane
    const a = j * vx + i, b = a + 1, c = a + vx, d = c + 1;
    if (island && Math.max(hs[a], hs[b], hs[c], hs[d]) < -T.drop * 0.8) continue;   // nothing below the cliff: open air
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx); geo.computeVertexNormals();
  // tints are relative to the tile's base colour (the tile already carries th.grass)
  const base = col(th.grass), slope = col(env.slope), high = col(env.high), deep = env.liquid ? col(env.liquid.deep) : null;
  const rel = (c) => [Math.min(4, c.r / Math.max(0.004, base.r)), Math.min(4, c.g / Math.max(0.004, base.g)), Math.min(4, c.b / Math.max(0.004, base.b))];
  const rShal = th.water ? rel(col('#35b4f0')) : null, rSlope = rel(slope), rHigh = rel(high), rDeep = deep ? rel(deep) : null, nrm = geo.attributes.normal.array;
  const top = Math.max(60, Math.abs(T.north || 0) * 1.15), liqY = env.liquid ? env.liquid.y : -1e9, cor = corridorOf(exits || []);
  for (let k = 0; k < vx * vz; k++) {
    const x = pos[k * 3], h = pos[k * 3 + 1], z = pos[k * 3 + 2], ny = nrm[k * 3 + 1];
    const dx = x < 0 ? -x : x > W ? x - W : 0, dz = z < 0 ? -z : z > H ? z - H : 0, d = Math.hypot(dx, dz), away = smooth(0, 90, d);
    let r = 1, g = 1, b = 1;
    const v = 1 + (fbm(x / 210, z / 210, seed + 11) - 0.5) * 0.34 * away; r *= v; g *= v; b *= v;      // broad light/dark patches
    // the banks of the road corridors are cut earth, not cliffs: keep them grassy (as rock they read as two dark
    // smudges either side of the field from a raised camera)
    const rock = island ? smooth(4, 40, -h) : smooth(0.84, 0.6, ny) * away * cor(x, z) ** 2;   // only real slopes: a gentle rise in grass country stays grass (rock there read as a dark smear from the tilted camera)
    r = mix(r, rSlope[0], rock); g = mix(g, rSlope[1], rock); b = mix(b, rSlope[2], rock);
    if (island) { const band = 0.78 + 0.3 * noise2(x / 300, h / 26, seed + 2) + 0.1 * Math.sin(h / 9); const k2 = smooth(20, 60, -h); r *= mix(1, band, k2); g *= mix(1, band, k2); b *= mix(1, band, k2); }  // strata
    else { const up = smooth(top * 0.45, top, h) * (0.4 + 0.6 * ny); r = mix(r, rHigh[0], up); g = mix(g, rHigh[1], up); b = mix(b, rHigh[2], up); }
    if (rDeep) { const wet = smooth(liqY + 3, liqY - 16, h); r = mix(r, rDeep[0], wet * 0.8); g = mix(g, rDeep[1], wet * 0.8); b = mix(b, rDeep[2], wet * 0.8); }
    if (rShal && z > H * 0.68) {                       // continue the field's painted shallows out to where the real sea takes over
      const u = (z - H * 0.68) / (H * 0.32), a = u >= 1 ? 0.72 : u < 0.35 ? (u / 0.35) * 0.3 : 0.3 + ((u - 0.35) / 0.65) * 0.42;
      r = mix(r, rShal[0], a); g = mix(g, rShal[1], a); b = mix(b, rShal[2], a);
    }
    colr[k * 3] = r; colr[k * 3 + 1] = g; colr[k * 3 + 2] = b;
    haze[k] = island ? smooth(60, T.drop * 0.9, -h) * 0.85 : smooth(env.hazeFrom, env.hazeTo, d);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colr, 3)); geo.setAttribute('aHaze', new THREE.BufferAttribute(haze, 1));
  const mat = new THREE.MeshStandardMaterial({ map: tileTex, vertexColors: true, roughness: 1, metalness: 0 });
  if (emissiveTile) { mat.emissiveMap = emissiveTile; mat.emissive.set('#ffffff'); mat.emissiveIntensity = 1.2; }
  const hazeColor = col(env.haze);
  hazePatch(mat, hazeColor);
  const mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = 'env:terrain';
  return { mesh, heightAt, haze: hazeColor };
}

/**
 * How distance haze is measured (shared uniforms; written by the renderer, render3d/index.js):
 *   mode 0  the per-vertex `aHaze` (distance from the field: right for the board camera and at eye level)
 *   mode 1  the same factor raised to the power uHazeRange.z (4): the tilted gameplay camera looks across the
 *           whole terrain ring, so the land stays clear much further out and only its outer edge (where the world
 *           ends, still ≥ half hazed) melts into the haze at the horizon — no wall of fog in front of the sky
 */
export const HAZE_VIEW = { uHazeMode: { value: 0 }, uHazeRange: { value: new THREE.Vector3(0, 0, 4) } };
/** GLSL: the haze factor for a fragment (needs vHaze). */
export const HAZE_GLSL = 'mix(vHaze, pow(clamp(vHaze, 0.0, 1.0), uHazeRange.z), uHazeMode)';   // clamp: pow of a negative is NaN, and bloom spreads a NaN over the frame

/** Make a lit material fade to `color` by the per-vertex `aHaze` attribute, in linear space, before tone mapping. */
export function hazePatch(mat, color) {
  mat.onBeforeCompile = (s) => {
    s.uniforms.uHaze = { value: color }; Object.assign(s.uniforms, HAZE_VIEW);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aHaze; varying float vHaze;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHaze = aHaze;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uHaze; uniform float uHazeMode; uniform vec3 uHazeRange; varying float vHaze;')
      .replace('#include <tonemapping_fragment>', `gl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, ${HAZE_GLSL});\n#include <tonemapping_fragment>`);
  };
  mat.customProgramCacheKey = () => 'env-haze';
}

/** Roads that leave the field carry on across the margin and fade out, so a wide screen never shows a road cut off at the border. */
export function buildAprons(exits, th, env) {
  if (!exits.length) return null;
  const c = canvas(64, 128), g = c.getContext('2d'), k = 64 / (PATH_W + 16);
  g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(0, 0, 64, 128);
  g.fillStyle = th.edge; g.fillRect(4.5 * k, 0, 64 - 9 * k, 128); g.fillStyle = th.path; g.fillRect(8.5 * k, 0, 64 - 17 * k, 128);
  g.globalCompositeOperation = 'destination-in'; const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.45, 'rgba(0,0,0,.85)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 128);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const pos = [], uv = [], idx = [], L = 190, hw = (PATH_W + 16) / 2;
  exits.forEach((e, i) => {
    const nx = -e.dz, nz = e.dx, o = i * 4;
    pos.push(e.x - nx * hw, 0.25, e.z - nz * hw, e.x + nx * hw, 0.25, e.z + nz * hw, e.x - nx * hw + e.dx * L, 0.25, e.z - nz * hw + e.dz * L, e.x + nx * hw + e.dx * L, 0.25, e.z + nz * hw + e.dz * L);
    uv.push(0, 1, 1, 1, 0, 0, 1, 0); idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
  });
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 1, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  mesh.receiveShadow = true; mesh.renderOrder = -5; mesh.name = 'env:aprons';
  return mesh;
}

const LIQUID_VERT = /* glsl */`
  attribute float aShore; varying float vShore; varying vec3 vW;
  void main() { vShore = aShore; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const LIQUID_FRAG = /* glsl */`
  uniform sampler2D uNoise; uniform float uTime, uLava, uDim; uniform vec3 uColor, uDeep, uFoam, uHaze; uniform vec2 uCentre; uniform vec2 uFade;
  varying float vShore; varying vec3 vW;
  void main() {
    vec2 p = vW.xz / 620.0;
    float a = texture2D(uNoise, p + vec2(uTime * 0.011, uTime * 0.006)).a, b = texture2D(uNoise, p * 2.3 - vec2(uTime * 0.016, -uTime * 0.009)).a;
    float n = a * 0.6 + b * 0.4;
    vec3 c;
    if (uLava > 0.5) {                                             // cooled crust plates drifting on a bright melt
      float crust = smoothstep(0.16, 0.42, n), seam = smoothstep(0.2, 0.0, abs(n - 0.3));
      c = mix(uColor * 1.5 + uFoam * seam * 0.9, uDeep * 0.45, crust);
      c += uFoam * 1.1 * smoothstep(0.35, 1.0, vShore) * (0.7 + 0.3 * sin(uTime * 1.7 + vW.x * 0.05));
    } else {
      c = mix(uDeep, uColor, smoothstep(0.08, 0.5, n) * 0.75 + vShore * 0.5);
      float glint = smoothstep(0.52, 0.6, a * b * 3.2);            // sun glitter where two swells cross
      c += uFoam * glint * 0.22;
      float wash = smoothstep(0.55, 1.0, vShore + (b - 0.3) * 0.5 + sin(uTime * 0.9 + vW.x * 0.03 + vW.z * 0.02) * 0.08);
      c = mix(c, uFoam, wash * 0.85);
    }
    c *= uDim;
    float far = smoothstep(uFade.x, uFade.y, distance(vW.xz, uCentre));
    gl_FragColor = vec4(mix(c, uHaze, far), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** Water / lava / bog plane. `shore` (per vertex) rises to 1 where the terrain meets the surface, for foam or glow. */
export function buildLiquid({ env, heightAt, noiseTex, haze }) {
  const L = env.liquid, x0 = -EXT.w, x1 = W + EXT.w, z0 = -EXT.n, z1 = H + EXT.s, nx = Math.round((x1 - x0) / CELL), nz = Math.round((z1 - z0) / CELL);
  const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0, nx, nz).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, L.y, (z0 + z1) / 2);
  const p = geo.attributes.position, shore = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) shore[i] = smooth(-26, 1, heightAt(p.getX(i), p.getZ(i)) - L.y);
  geo.setAttribute('aShore', new THREE.BufferAttribute(shore, 1));
  const uniforms = { uNoise: { value: noiseTex }, uTime: { value: 0 }, uLava: { value: L.kind === 'lava' ? 1 : 0 }, uDim: { value: 1 }, uColor: { value: col(L.color) }, uDeep: { value: col(L.deep) }, uFoam: { value: col(L.foam) },
    uHaze: { value: haze }, uCentre: { value: new THREE.Vector2(W / 2, H / 2) }, uFade: { value: new THREE.Vector2(env.hazeFrom + 640, env.hazeTo + 640) } };
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms, vertexShader: LIQUID_VERT, fragmentShader: LIQUID_FRAG }));
  mesh.frustumCulled = false; mesh.name = 'env:liquid';
  return { mesh, uniforms };
}

const BELOW_FRAG = /* glsl */`
  uniform sampler2D uNoise; uniform float uTime, uStars, uDim; uniform vec3 uTop, uLow, uCloud; uniform vec2 uCentre;
  varying vec3 vW;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main() {
    float r = distance(vW.xz, uCentre) / 2600.0;
    vec3 c = mix(uLow, uTop, smoothstep(0.0, 1.0, r));
    vec2 p = vW.xz / 2100.0;
    float a = texture2D(uNoise, p + vec2(uTime * 0.004, 0.0)).a, b = texture2D(uNoise, p * 2.7 + vec2(-uTime * 0.007, uTime * 0.003)).a;
    float cl = smoothstep(0.1, 0.55, a * 0.65 + b * 0.5);
    c = mix(c, uCloud, cl * (uStars > 0.5 ? 0.55 : 0.92));
    c += uCloud * smoothstep(0.5, 0.9, a * b * 2.4) * (uStars > 0.5 ? 0.9 : 0.12);    // lit cloud tops / nebula cores
    if (uStars > 0.5) { vec2 g = floor(vW.xz / 26.0); float h = hash(g); c += vec3(0.9, 0.8, 1.0) * step(0.985, h) * (0.6 + 0.4 * sin(uTime * 2.0 + h * 90.0)) * (1.0 - cl); }
    gl_FragColor = vec4(c * uDim, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** What you see past the edge of a floating island: a sea of cloud far below, or a starlit nebula. */
export function buildBelow({ env, noiseTex }) {
  const B = env.below, stars = B.kind === 'nebula';
  const uniforms = { uNoise: { value: noiseTex }, uTime: { value: 0 }, uStars: { value: stars ? 1 : 0 }, uDim: { value: 1 }, uTop: { value: col(env.haze) }, uLow: { value: col(env.sky[stars ? 0 : 1]) }, uCloud: { value: col(B.color) }, uCentre: { value: new THREE.Vector2(W / 2, H / 2 + 300) } };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000).rotateX(-Math.PI / 2).translate(W / 2, B.y, H / 2),
    new THREE.ShaderMaterial({ uniforms, vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }', fragmentShader: BELOW_FRAG }));
  mesh.frustumCulled = false; mesh.name = 'env:below';
  return { mesh, uniforms };
}

/** Plain distance backdrop under everything, in the haze colour (tone-mapped like the terrain it meets). */
export function buildBackdrop(haze, y) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(20000, 20000).rotateX(-Math.PI / 2).translate(W / 2, y, H / 2), new THREE.MeshBasicMaterial({ color: haze }));
  mesh.material.color = haze;                        // share the instance so dimming the haze dims the backdrop too
  mesh.frustumCulled = false; mesh.name = 'env:backdrop';
  return mesh;
}

export { clamp01 };
