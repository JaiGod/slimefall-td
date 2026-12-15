/**
 * env/props.js — scenery props, spawn portals and exit gates.
 *
 * Props are Blender-built GLBs (tools/blender/props.py). Each one is baked on load into at most three geometries —
 * "solid" (colours baked to vertices), "glow" (emissive parts) and "flag" (cloth) — and drawn as InstancedMesh, so a
 * prop kind costs 1–3 draw calls however many copies stand on the map.
 *
 *   • game.decor  → one instance exactly at every decor spot (big ones block building, so position is gameplay)
 *   • dressing    → the same kit scattered on the terrain outside the field, thinned and hazed with distance;
 *                   nothing tall goes directly south of the field, where it would stand between camera and board
 *   • set pieces  → portal arch + animated membrane at each path start, gatehouse with waving banners at each end
 *
 * Wind sway, hover and cloth are done in the vertex shader from one shared uTime: nothing is updated per instance.
 */
import * as THREE from 'three';
import { mergeGeometries } from '../../../../vendor/three/utils/BufferGeometryUtils.js';
import { W, H } from '../../../config.js';
import { mulberry32 } from '../../../util.js';
import { smooth, fbm, hash2, col } from './util.js';
import { EXT, HAZE_VIEW, HAZE_GLSL } from './terrain.js';
import { EYE } from '../towers.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color(), _n = new THREE.Matrix3();

/** GLB scene → { solid, glow, flag } merged geometries (position, normal, colour), or null per empty bucket. */
export function bake(template) {
  const buckets = { solid: [], glow: [], flag: [] };
  template.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(template.matrixWorld).invert();
  template.traverse((o) => {
    if (!o.isMesh) return;
    const mat = o.material, src = o.geometry, g = new THREE.BufferGeometry(), n = src.attributes.position.count;
    _m.multiplyMatrices(inv, o.matrixWorld); _n.getNormalMatrix(_m);
    g.setAttribute('position', src.attributes.position.clone().applyMatrix4(_m));
    g.setAttribute('normal', src.attributes.normal.clone().applyNormalMatrix(_n));
    const lit = mat.emissive && mat.emissiveIntensity > 0 && (mat.emissive.r + mat.emissive.g + mat.emissive.b) > 0.01;
    const flag = (mat.name || '').startsWith('pf_flag'), base = lit ? mat.emissive : mat.color, k = lit ? Math.min(1.6, 0.45 + mat.emissiveIntensity * 0.22) : 1;
    const c0 = src.attributes.color, out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const sh = c0 ? c0.getX(i) : 1; out[i * 3] = base.r * sh * k; out[i * 3 + 1] = base.g * sh * k; out[i * 3 + 2] = base.b * sh * k; }
    g.setAttribute('color', new THREE.BufferAttribute(out, 3));
    g.setIndex(src.index ? src.index.clone() : [...Array(n).keys()]);
    buckets[flag ? 'flag' : lit ? 'glow' : 'solid'].push(g);
  });
  const res = {};
  for (const k in buckets) { res[k] = buckets[k].length ? mergeGeometries(buckets[k]) : null; for (const g of buckets[k]) g.dispose(); }
  return res;
}

/** Shared lit material for baked props. kind: 'solid' | 'glow' | 'flag'. Uniform objects are shared so one write animates all. */
function propMaterial(kind, U, opt = {}) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: kind === 'glow' ? 0.25 : 0.86, metalness: 0, side: kind === 'flag' ? THREE.DoubleSide : THREE.FrontSide });
  if (opt.color) mat.color.copy(opt.color);
  const sway = { value: opt.sway || 0 }, bob = { value: opt.bob || 0 }, glow = { value: opt.glow ?? 1.5 };
  mat.userData.glow = glow;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uTime: U.time, uHaze: U.haze, uSway: sway, uBob: bob, uGlow: glow, uWind: U.wind, uEye: EYE }, HAZE_VIEW);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uSway, uBob, uWind; attribute float aHaze; varying float vHaze;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vHaze = aHaze;
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x * 0.021 + instanceMatrix[3].z * 0.017;
          transformed.y += uBob * sin(uTime * 1.3 + ph * 7.0);
          float bend = uSway * uWind * transformed.y * transformed.y * 0.022;
          transformed.x += bend * (sin(uTime * 1.6 + ph) + 0.5 * sin(uTime * 3.7 + ph * 2.3));
          transformed.z += bend * 0.6 * sin(uTime * 1.1 + ph * 1.7);
        #endif
        ${kind === 'flag' ? 'transformed += normal * sin(uTime * 5.0 + position.y * 4.0 + position.x * 5.0 + position.z * 5.0) * 0.07 * uWind;' : ''}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uHaze; uniform float uGlow, uEye, uHazeMode; uniform vec3 uHazeRange; varying float vHaze;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (uEye > 0.0 && fract(dot(floor(gl_FragCoord.xy), vec2(0.5, 0.25)) + 0.125) > smoothstep(14.0, 34.0, length(vViewPosition))) discard;   // Walk mode: screen-door fade right at the camera`)
      .replace('#include <emissivemap_fragment>', kind === 'glow' ? 'totalEmissiveRadiance = diffuseColor.rgb * uGlow;' : '')
      .replace('#include <tonemapping_fragment>', `gl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, ${HAZE_GLSL});\n#include <tonemapping_fragment>`);
  };
  mat.customProgramCacheKey = () => 'env-prop-' + kind;
  return mat;
}

const SWIRL_FRAG = /* glsl */`
  uniform float uTime; uniform vec3 uColor; varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0; p.y *= 1.12; float r = length(p), a = atan(p.y, p.x);
    float arms = 0.5 + 0.5 * sin(a * 3.0 + r * 8.0 - uTime * 2.6), fine = 0.5 + 0.5 * sin(a * 7.0 - r * 14.0 + uTime * 4.1);
    float body = smoothstep(1.0, 0.8, r), core = pow(max(0.0, 1.0 - r), 2.2);
    vec3 c = uColor * (0.5 + 1.5 * arms * (0.6 + 0.4 * fine)) + vec3(1.0) * core * 2.4;
    gl_FragColor = vec4(c, body * (0.5 + 0.4 * arms + core));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class Scenery {
  /**
   * @param o { ctx, env, root, ends, heightAt, seed, haze: THREE.Color }
   */
  constructor(o) {
    Object.assign(this, o);
    const { ctx, env } = o;
    this.U = { time: { value: 0 }, haze: { value: o.haze }, wind: { value: 1 } };
    this.glowMats = []; this.swirls = [];
    this.kinds = new Map();                     // prop key → { spec, items: [{ x, y, z, rot, s, tint, haze }] }
    this.layoutDecor(); if (env.dress) this.layoutDressing(); this.layoutSetPieces();
    for (const [key, k] of this.kinds) ctx.assets.load(`props/${key}.glb`).then((tpl) => { if (tpl && !this.dead) this.spawn(key, k, tpl); });
  }

  add(key, spec, item) { let k = this.kinds.get(key); if (!k) this.kinds.set(key, (k = { spec: { ...spec }, items: [] })); else { k.spec.sway = Math.max(k.spec.sway || 0, spec.sway || 0); k.spec.bob = Math.max(k.spec.bob || 0, spec.bob || 0); } k.items.push(item); }

  layoutDecor() {
    const { ctx, env } = this, g = ctx.game, list = Object.values(env.deco);
    g.decor.forEach((d, i) => {
      const spec = env.deco[d.emoji] || list[d.kind % list.length], tints = spec.tint;
      this.add(spec.p, spec, { x: d.x, y: 0, z: d.y, rot: d.rot, s: ctx.M * (d.size / 38) * d.scale * (spec.s || 1), tint: tints ? tints[Math.floor(hash2(i, 7, this.seed) * tints.length)] : null, haze: 0 });
    });
  }

  layoutDressing() {
    const { ctx, env, heightAt, ends } = this, rng = mulberry32(this.seed ^ 0x5f3759df), T = env.terrain, liq = env.liquid ? env.liquid.y + 2 : -1e9;
    const total = env.dress.reduce((a, d) => a + d[1], 0), want = ctx.low ? 50 : 170, island = T.type === 'island';
    for (let n = 0, tries = 0; n < want && tries < want * 14; tries++) {
      const x = -EXT.w * 0.7 + rng() * (W + EXT.w * 1.4), z = -EXT.n * 0.75 + rng() * (H + EXT.n * 0.75 + EXT.s * 0.6);
      const dx = x < 0 ? -x : x > W ? x - W : 0, dz = z < 0 ? -z : z > H ? z - H : 0, d = Math.hypot(dx, dz);
      if (d < 30 || d > (island ? 120 : 620)) continue;
      if (rng() > 1.15 - d / 700) continue;                                                    // thin out with distance
      if (fbm(x / 170, z / 170, this.seed + 21) < 0.4 && rng() < 0.8) continue;               // gather into belts and clumps, leave clearings
      if (ends.exits.some((e) => { const px = x - e.x, pz = z - e.z, al = Math.max(0, px * e.dx + pz * e.dz); return Math.hypot(px - e.dx * al, pz - e.dz * al) < 46; })) continue;
      const y = heightAt(x, z); if (y < liq || (island && y < -2.5)) continue;
      let r = rng() * total, pick = env.dress[0]; for (const dd of env.dress) { r -= dd[1]; if (r <= 0) { pick = dd; break; } }
      if (pick[2] && z > H && z - H < 230) { pick = env.dress.find((dd) => !dd[2]); if (!pick) continue; }   // keep the camera's side low
      const spec = Object.values(env.deco).find((s) => s.p === pick[0]) || { p: pick[0] }, tints = pick[3] || spec.tint;
      const big = pick[2] ? 0.95 + rng() * 0.55 + Math.min(0.35, d / 900) : 0.6 + rng() * 0.5;
      this.add(pick[0], spec, { x, y: y - 0.6, z, rot: rng() * 6.283, s: ctx.M * big * (spec.s || 1), tint: tints ? tints[Math.floor(rng() * tints.length)] : null, haze: smooth(env.hazeFrom * 0.7, env.hazeTo * 0.8, d) * 0.85 });
      n++;
    }
  }

  layoutSetPieces() {
    const { ctx, env, ends } = this, M = ctx.M;
    // A gate square across an east–west road would be edge-on to a camera in the south. Stage-turn each piece up to
    // ~35° so its face is offered to the viewer while it still plainly straddles the road.
    const face = (a) => { let d = Math.PI / 2 - a; d = Math.atan2(Math.sin(d), Math.cos(d)); return a + Math.max(-0.62, Math.min(0.62, d)); };
    for (const p of ends.portals) { p.face = face(Math.sin(p.a) >= 0 ? p.a : p.a + Math.PI); this.add('portal', { glow: 1.8 }, { x: p.x, y: 0, z: p.y, rot: -p.face, s: M * 0.8, tint: env.stone, haze: 0 }); }
    for (const g of ends.gates) { g.face = face(g.a + Math.PI) - Math.PI; this.add(env.gate || 'gate', { flagColor: env.banner }, { x: g.x, y: 0, z: g.y, rot: -g.face, s: M * (env.gate ? 1 : 0.78), tint: env.gate ? null : env.stone, haze: 0 }); }
    for (const p of ends.portals) {                                               // the membrane inside the arch
      const u = { uTime: this.U.time, uColor: { value: col(env.swirl) } };
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.5 * M * 0.8, 3.3 * M * 0.8), new THREE.ShaderMaterial({ uniforms: u, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: SWIRL_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      mesh.position.set(p.x, 1.62 * M * 0.8, p.y); mesh.rotation.y = -p.face + Math.PI / 2; mesh.renderOrder = 2; mesh.name = 'env:portal-swirl';
      this.root.add(mesh); this.swirls.push(mesh);
    }
  }

  spawn(key, k, tpl) {
    const geo = bake(tpl), { ctx, U } = this;
    // two batches: the props on (or right beside) the field cast shadows into the sun's shadow map, which only covers
    // the field (EnvLayer.fitSun); the dressing out in the land does not (it would only cost shadow-pass triangles).
    // Both are frustum-culled against their instances' real bounds, so a camera looking away does not draw them.
    const inField = (it) => it.x > -90 && it.x < W + 90 && it.z > -90 && it.z < H + 90;
    const near = k.items.filter(inField), far = k.items.filter((it) => !inField(it));
    for (const [items, shadow] of [[near, true], [far, false]]) {
      const n = items.length; if (!n) continue;
      const hz = new Float32Array(n); items.forEach((it, i) => { hz[i] = it.haze; });
      for (const kind of ['solid', 'glow', 'flag']) {
        const g0 = geo[kind]; if (!g0) continue;
        const g = shadow && far.length ? g0.clone() : g0;       // the aHaze attribute differs per batch
        g.setAttribute('aHaze', new THREE.InstancedBufferAttribute(hz, 1));
        const mat = propMaterial(kind, U, { sway: k.spec.sway, bob: (k.spec.bob || 0) / ctx.M, glow: k.spec.glow, color: kind === 'flag' && k.spec.flagColor ? col(k.spec.flagColor) : null });
        if (kind === 'glow') this.glowMats.push(mat);
        const mesh = new THREE.InstancedMesh(g, mat, n); mesh.name = `env:prop:${key}:${kind}${shadow ? '' : ':far'}`;
        items.forEach((it, i) => {
          _e.set(0, it.rot, 0); _q.setFromEuler(_e); _p.set(it.x, it.y, it.z); _s.setScalar(it.s); mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
          mesh.setColorAt(i, kind === 'flag' || !it.tint ? _c.setRGB(1, 1, 1) : _c.set(it.tint));
        });
        mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
        mesh.castShadow = shadow && !ctx.low && kind !== 'glow'; mesh.receiveShadow = kind === 'solid';
        mesh.computeBoundingSphere(); if (mesh.boundingSphere) mesh.boundingSphere.radius += ctx.M * 0.6;   // sway / bob headroom
        this.root.add(mesh);
      }
    }
  }

  /** t: sim time; wind: 0.3 calm … 2 storm; pulse: 0..1 night-glow breathing */
  update(t, wind) { this.U.time.value = t; this.U.wind.value = wind; }
  dispose() { this.dead = true; }
}
