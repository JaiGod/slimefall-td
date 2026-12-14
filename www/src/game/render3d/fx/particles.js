/**
 * render3d/fx/particles.js — the particle core of the FX layer.
 *
 * Particles are STATELESS on the CPU: a spawn writes one 24-float record (start position, velocity,
 * birth time, life, start/end colour and size, gravity, drag, shape…) into a ring buffer and the vertex
 * shader integrates the motion from `uTime`. Nothing is simulated per frame in JS, nothing is allocated,
 * and a paused game (dt = 0 → uTime stands still) freezes every particle in place.
 *
 * Two instanced batches share one shader: `alpha` (smoke, goo, debris — drawn first) and `add`
 * (fire, sparks, glows — drawn on top). Hard caps; when full the oldest records are overwritten.
 *
 * SpriteBatch is the immediate-mode sibling: camera-facing quads rewritten every frame for things that
 * follow simulation objects (projectile halos, beam ends, black-hole discs).
 */
import * as THREE from 'three';
import { GLSL_NOISE, GLSL_GRADE, FX_GRADE, FX_MAT, PREMULT } from './core.js';

/** Particle / sprite shapes (the `type` field). */
export const SHAPE = { GLOW: 0, SPARK: 1, PUFF: 2, SHARD: 3, DROP: 4, RING: 5, STAR: 6, HEART: 7, DOT: 8, BUBBLE: 9, FLARE: 10, FLASH: 11 };

/** GLSL: coverage of a shape in a -1..1 quad. `k` = life fraction, may tint `c`. */
export const GLSL_SHAPES = GLSL_NOISE + /* glsl */`
float fxShape(float t, vec2 uv, float sd, float k, inout vec3 c){
  float r = length(uv), a;
  if (t < 0.5) { a = max(0.0, exp(-r * r * 3.6) - 0.027); }                                             // soft glow
  else if (t < 1.5) { float w = 1.0 - smoothstep(0.0, 1.0, abs(uv.y)); float l = 1.0 - smoothstep(0.2, 1.0, abs(uv.x));  // spark: hot streak
    a = w * w * l; c += (c * 0.5 + 0.25) * w * w * w * l; }
  else if (t < 2.5) { float n = fbm(uv * 1.6 + sd * 23.0 + vec2(0.0, -k * 0.9)); a = smoothstep(1.0, 0.2, r + (n - 0.5) * 0.9); a *= a; // billowing puff
    c *= 0.7 + n * 0.6; }
  else if (t < 3.5) { float d = abs(uv.x) * 1.9 + abs(uv.y); a = step(d, 1.0); c *= uv.x * (uv.y + 0.3) > 0.0 ? 1.25 : 0.6; }    // faceted shard
  else if (t < 4.5) { a = smoothstep(1.0, 0.8, r); c *= mix(1.1, 0.5, smoothstep(0.35, 1.0, r));           // glossy droplet
    c += vec3(0.85) * smoothstep(0.3, 0.08, length(uv - vec2(-0.3, 0.38))); }
  else if (t < 5.5) { a = smoothstep(0.16, 0.0, abs(r - 0.82)); }                                         // thin ring
  else if (t < 6.5) { vec2 q = abs(uv); float g = max(0.0, 1.0 - r); a = min(1.0, g * g * 0.09 / (q.x * q.y * 9.0 + 0.045)); } // 4-point glint
  else if (t < 7.5) { vec2 p = uv * 1.3; p.y += 0.25; float x2 = p.x * p.x, h = x2 + p.y * p.y - 1.0;      // heart
    a = step(h * h * h - x2 * p.y * p.y * p.y, 0.0); }
  else if (t < 8.5) { a = smoothstep(1.0, 0.55, r); }                                                     // crisp dot
  else if (t < 9.5) { a = smoothstep(0.17, 0.0, abs(r - 0.8)) * 0.9 + (1.0 - smoothstep(0.0, 0.8, r)) * 0.16 // bubble: rim + sheen
    + smoothstep(0.26, 0.06, length(uv - vec2(-0.34, 0.4))) * 0.85; a = min(a, 1.0) * step(r, 1.0); }
  else if (t < 10.5) { float g = max(0.0, 1.0 - r); a = g * g * (0.3 + 0.14 / (r + 0.16)); c += (c * 0.6 + 0.22) * smoothstep(0.22, 0.0, r) * 0.6; } // flare: glow with a small hot centre in its own hue
  else { float an = atan(uv.y, uv.x); float ray = 0.55 + 0.45 * sin(an * 6.0 + sd * 40.0) * sin(an * 9.0 - sd * 17.0); // muzzle / impact flash: ragged star
    float g = max(0.0, 1.0 - r / (0.45 + 0.55 * ray)); a = g * g; c += (c * 0.6 + 0.3) * g * g * g; }
  return a;
}`;

const STRIDE = 24;

const VERT = /* glsl */`
attribute vec4 aP, aV, aC0, aC1, aM, aN;
uniform float uTime;
varying vec2 vUv; varying vec4 vCol; varying vec3 vPar;
vec3 ballistic(float age){ float d = aM.y; float f = d > 0.001 ? (1.0 - exp(-d * age)) / d : age; vec3 p = aP.xyz + aV.xyz * f; p.y -= 0.5 * aM.x * age * age; return p; }
vec3 orbital(float age){ float k = clamp(age / aV.w, 0.0, 1.0); float r = aV.x * mix(1.0, aM.y, k * k); float a = aV.y + aV.z * age * (1.0 + 1.5 * k * k * (1.0 - min(aM.y, 1.0)));
  return aP.xyz + vec3(cos(a) * r, aM.x * age, sin(a) * r); }
void main(){
  float age = uTime - aP.w, k = age / aV.w;
  vUv = vec2(0.0); vCol = vec4(0.0); vPar = vec3(0.0);
  if (k < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float code = aM.z, orb = step(31.5, code); code -= 32.0 * orb; float land = step(15.5, code); code -= 16.0 * land;
  float landed = 0.0, e = 0.016; vec3 p, pp;
  if (orb > 0.5) { p = orbital(age); pp = orbital(age - e); }
  else {
    float t = age;
    if (land > 0.5) { float g = max(aM.x, 1.0), h = max(aP.y - 1.0, 0.0), tl = (aV.y + sqrt(aV.y * aV.y + 2.0 * g * h)) / g; if (age > tl) { t = tl; landed = 1.0; } }
    p = ballistic(t); pp = ballistic(t - e);
  }
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float size = mix(aC0.w, aC1.w, 1.0 - (1.0 - k) * (1.0 - k));
  vec2 c = position.xy * 2.0, off;
  if (aN.x > 0.0 && landed < 0.5) {            // stretch along the on-screen velocity
    vec2 d = mv.xy - (viewMatrix * vec4(pp, 1.0)).xy; float l = length(d); vec2 dir = l > 1e-5 ? d / l : vec2(0.0, 1.0);
    float len = size + min(l / e * aN.x, size * 14.0);
    off = dir * c.x * len * 0.5 + vec2(-dir.y, dir.x) * c.y * size * 0.5;
  } else {
    vec2 q = c * size * 0.5; float a = aN.w * 6.2832 + aN.y * age;
    if (landed > 0.5) { q *= vec2(1.5, 0.55); a = 0.0; }   // splat flat on the ground
    float cs = cos(a), sn = sin(a); off = vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
  }
  mv.xy += off; gl_Position = projectionMatrix * mv;
  vUv = c;
  float fin = aN.z > 0.0 ? smoothstep(0.0, aN.z, k) : 1.0;
  vCol = vec4(mix(aC0.rgb, aC1.rgb, k), aM.w * fin * (1.0 - smoothstep(0.4, 1.0, k)));
  vPar = vec3(code, aN.w, k);
}`;

const FRAG = /* glsl */`
uniform float uAdd;
varying vec2 vUv; varying vec4 vCol; varying vec3 vPar;
${GLSL_SHAPES}${GLSL_GRADE}
void main(){
  vec3 c = vCol.rgb; float a = fxShape(vPar.x, vUv, vPar.y, vPar.z, c) * vCol.a;
  if (a < 0.004) discard;
  gl_FragColor = fxOut(c * a, a * (1.0 - uAdd), uAdd);
}`;

class Batch {
  constructor(ctx, cap, additive, order) {
    this.cap = cap; this.head = 0; this.d0 = -1; this.d1 = -1; this.wrapped = false; this.until = -1;
    this.data = new Float32Array(cap * STRIDE);
    const geo = new THREE.InstancedBufferGeometry(); geo.setIndex(PLANE.index); geo.setAttribute('position', PLANE.attributes.position);
    const ib = this.ib = new THREE.InstancedInterleavedBuffer(this.data, STRIDE); ib.setUsage(THREE.DynamicDrawUsage);
    ['aP', 'aV', 'aC0', 'aC1', 'aM', 'aN'].forEach((n, i) => geo.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, i * 4)));
    geo.instanceCount = cap;
    this.mat = new THREE.ShaderMaterial({ ...FX_MAT, ...PREMULT, vertexShader: VERT, fragmentShader: FRAG, uniforms: { uTime: { value: 0 }, uAdd: { value: additive ? 1 : 0 }, uFxG: FX_GRADE } });
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = order; this.mesh.visible = false;
    ctx.scene.add(this.mesh);
  }
  slot() {
    const i = this.head; this.head = (i + 1) % this.cap;
    if (this.d0 < 0) this.d0 = i; else if (i < this.d0) this.wrapped = true;
    this.d1 = i; return i * STRIDE;
  }
  flush(time) {
    this.mat.uniforms.uTime.value = time;
    if (this.d0 >= 0) {
      if (this.wrapped) { this.ib.addUpdateRange(this.d0 * STRIDE, (this.cap - this.d0) * STRIDE); this.ib.addUpdateRange(0, (this.d1 + 1) * STRIDE); }
      else this.ib.addUpdateRange(this.d0 * STRIDE, (this.d1 - this.d0 + 1) * STRIDE);
      this.ib.needsUpdate = true; this.d0 = this.d1 = -1; this.wrapped = false;
    }
    this.mesh.visible = time < this.until; // nothing alive → no draw call
  }
}

const PLANE = new THREE.PlaneGeometry(1, 1);

export class Particles {
  /** @param cap total particle budget, split 60/40 between the additive and the alpha batch */
  constructor(ctx, cap = 4000) {
    this.ctx = ctx; this.time = 0; this.load = 0; this.cap = cap;
    this.alpha = new Batch(ctx, Math.round(cap * 0.4), false, 6);
    this.add = new Batch(ctx, cap - this.alpha.cap, true, 8);
    this.quality = ctx.low ? 0.5 : 1; this.scale = this.quality;
    /** Reusable spawn record — set the fields you need, then call put(). Fields keep their values between puts. */
    this.s = { add: true, type: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0.4, delay: 0, s0: 4, s1: 4, r0: 1, g0: 1, b0: 1, r1: 1, g1: 1, b1: 1,
      alpha: 1, grav: 0, drag: 0, stretch: 0, spin: 0, fadeIn: 0, land: false, orbit: false };
  }

  /** Start a new recipe: defaults + shape + blend mode. Returns the spawn record. */
  begin(type = 0, add = true) {
    const s = this.s; s.add = add; s.type = type; s.vx = s.vy = s.vz = 0; s.life = 0.4; s.delay = 0; s.s0 = s.s1 = 4; s.alpha = 1; s.grav = 0; s.drag = 0; s.stretch = 0; s.spin = 0; s.fadeIn = 0;
    s.land = false; s.orbit = false; s.r0 = s.g0 = s.b0 = s.r1 = s.g1 = s.b1 = 1; return s;
  }
  /** Colour ramp from THREE.Color a·ka to b·kb (k > 1 = HDR, clips towards white). */
  ramp(a, ka = 1, b = a, kb = ka) { const s = this.s; s.r0 = a.r * ka; s.g0 = a.g * ka; s.b0 = a.b * ka; s.r1 = b.r * kb; s.g1 = b.g * kb; s.b1 = b.b * kb; return s; }
  /** How many particles to actually spawn for a nominal count (quality setting + back-pressure). */
  n(count) { return Math.max(1, Math.round(count * this.scale)); }

  put() {
    const s = this.s, b = s.add ? this.add : this.alpha, d = b.data, o = b.slot(), birth = this.time + s.delay;
    d[o] = s.x; d[o + 1] = s.y; d[o + 2] = s.z; d[o + 3] = birth;
    d[o + 4] = s.vx; d[o + 5] = s.vy; d[o + 6] = s.vz; d[o + 7] = s.life;
    d[o + 8] = s.r0; d[o + 9] = s.g0; d[o + 10] = s.b0; d[o + 11] = s.s0;
    d[o + 12] = s.r1; d[o + 13] = s.g1; d[o + 14] = s.b1; d[o + 15] = s.s1;
    d[o + 16] = s.grav; d[o + 17] = s.drag; d[o + 18] = s.type + (s.land ? 16 : 0) + (s.orbit ? 32 : 0); d[o + 19] = s.alpha;
    d[o + 20] = s.stretch; d[o + 21] = s.spin; d[o + 22] = s.fadeIn; d[o + 23] = Math.random();
    if (birth + s.life > b.until) b.until = birth + s.life;
    this.load++;
  }

  update(dt, time) {
    this.time = time;
    // back-pressure: when a lot was spawned recently, recipes get fewer particles instead of thrashing the ring
    this.load *= Math.exp(-dt / 0.35);
    this.scale = this.quality * (this.load < this.cap * 0.35 ? 1 : this.load < this.cap * 0.7 ? 0.6 : 0.3);
    this.alpha.flush(time); this.add.flush(time);
  }
  dispose() { for (const b of [this.alpha, this.add]) { b.mesh.removeFromParent(); b.mesh.geometry.dispose(); b.mat.dispose(); } }
}

// ───────────────────────── immediate sprites ─────────────────────────
const S_VERT = /* glsl */`
attribute vec4 aP, aC, aT;
varying vec2 vUv; varying vec4 vCol; varying vec3 vPar; varying float vAdd;
void main(){
  vec4 mv = viewMatrix * vec4(aP.xyz, 1.0);
  vec2 q = position.xy * aP.w * vec2(aT.z, 1.0); float cs = cos(aT.y), sn = sin(aT.y);
  mv.xy += vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
  gl_Position = projectionMatrix * mv;
  float add = fract(aT.w); vAdd = add > 0.25 ? 1.0 : 0.0;
  vUv = position.xy * 2.0; vCol = aC; vPar = vec3(aT.x, floor(aT.w) * 0.137, 0.3);
}`;
const S_FRAG = /* glsl */`
varying vec2 vUv; varying vec4 vCol; varying vec3 vPar; varying float vAdd;
${GLSL_SHAPES}${GLSL_GRADE}
void main(){
  vec3 c = vCol.rgb; float a = fxShape(vPar.x, vUv, vPar.y, vPar.z, c) * vCol.a;
  if (a < 0.004) discard;
  gl_FragColor = fxOut(c * a, a * (1.0 - vAdd), vAdd);
}`;

export class SpriteBatch {
  constructor(ctx, cap = 1024, order = 9) {
    this.cap = cap; this.n = 0; this.data = new Float32Array(cap * 12);
    const geo = new THREE.InstancedBufferGeometry(); geo.setIndex(PLANE.index); geo.setAttribute('position', PLANE.attributes.position);
    const ib = this.ib = new THREE.InstancedInterleavedBuffer(this.data, 12); ib.setUsage(THREE.DynamicDrawUsage);
    ['aP', 'aC', 'aT'].forEach((n, i) => geo.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, i * 4)));
    this.geo = geo; this.mat = new THREE.ShaderMaterial({ ...FX_MAT, ...PREMULT, vertexShader: S_VERT, fragmentShader: S_FRAG, uniforms: { uFxG: FX_GRADE } });
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = order; ctx.scene.add(this.mesh);
  }
  begin() { this.n = 0; }
  /** size = full width in world units; c = THREE.Color, k = brightness; aspect stretches x; add=false → occluding. */
  push(x, y, z, size, c, k, alpha, type = 0, rot = 0, aspect = 1, add = true, seed = 0) {
    if (this.n >= this.cap) return; const d = this.data, o = this.n++ * 12;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = size; d[o + 4] = c.r * k; d[o + 5] = c.g * k; d[o + 6] = c.b * k; d[o + 7] = alpha;
    d[o + 8] = type; d[o + 9] = rot; d[o + 10] = aspect; d[o + 11] = (seed | 0) + (add ? 0.5 : 0);
  }
  end() {
    this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0;
    if (this.n) { this.ib.addUpdateRange(0, this.n * 12); this.ib.needsUpdate = true; }
  }
  dispose() { this.mesh.removeFromParent(); this.geo.dispose(); this.mat.dispose(); }
}
