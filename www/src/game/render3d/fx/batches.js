/**
 * render3d/fx/batches.js — two immediate-mode instanced batches, rewritten every frame:
 *
 *   LineBatch   camera-facing capsules between two world points: beams, lightning segments, tracers,
 *               projectile trails, flame jets. One draw call for all of them.
 *   DecalBatch  flat quads lying on the ground with procedural patterns: shock rings, scorch marks,
 *               target reticles, molten pools, accretion discs, goo splats… plus a small pool of
 *               timed "shots" (fire-and-forget decals) so one-off effects need no bookkeeping elsewhere.
 *
 * Both use premultiplied blending, so an instance can glow (additive) or occlude (dark scorch, void core).
 */
import * as THREE from 'three';
import { GLSL_NOISE, GLSL_GRADE, FX_GRADE, FX_MAT, PREMULT } from './core.js';

const PLANE = new THREE.PlaneGeometry(1, 1);
function instanced(data, stride, names) {
  const geo = new THREE.InstancedBufferGeometry(); geo.setIndex(PLANE.index); geo.setAttribute('position', PLANE.attributes.position);
  const ib = new THREE.InstancedInterleavedBuffer(data, stride); ib.setUsage(THREE.DynamicDrawUsage);
  names.forEach((n, i) => geo.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, i * 4)));
  geo.instanceCount = 0; return { geo, ib };
}

// ───────────────────────── lines ─────────────────────────
/** Line looks (`mode`). */
export const LINE = { ENERGY: 0, FLAME: 1, VOID: 2, TRAIL: 3 };

const L_VERT = /* glsl */`
attribute vec4 aA, aB, aC, aD;
varying vec3 vL; varying float vHw; varying vec4 vCol; varying vec3 vPar;
void main(){
  vec4 va = viewMatrix * vec4(aA.xyz, 1.0), vb = viewMatrix * vec4(aB.xyz, 1.0);
  vec2 d = vb.xy - va.xy; float len = length(d); vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  float hw = aA.w * 0.5, x = position.x + 0.5, y = position.y * 2.0;
  vec4 mv = mix(va, vb, x); mv.xy += dir * (x * 2.0 - 1.0) * hw + vec2(-dir.y, dir.x) * y * hw;
  gl_Position = projectionMatrix * mv;
  vL = vec3(x * len + (x * 2.0 - 1.0) * hw, y, len); vHw = hw;
  vCol = vec4(aC.rgb, aC.a * mix(aD.x, aD.y, x)); vPar = vec3(aB.w, aD.z, aD.w);
}`;
const L_FRAG = /* glsl */`
uniform float uTime;
varying vec3 vL; varying float vHw; varying vec4 vCol; varying vec3 vPar;
${GLSL_NOISE}${GLSL_GRADE}
void main(){
  float dx = max(max(-vL.x, vL.x - vL.z), 0.0) / vHw, d = sqrt(dx * dx + vL.y * vL.y);
  if (d >= 1.0) discard;
  float g = 1.0 - d, glow = g * g, core = vPar.y > 0.001 ? smoothstep(vPar.y, vPar.y * 0.4, d) : 0.0, occ = 0.0;   // (smoothstep with equal edges is undefined: a core of 0 used to fill the whole line)
  vec3 c;
  if (vPar.x < 0.5) c = vCol.rgb * glow * 0.8 + mix(vCol.rgb, vec3(1.0), 0.3) * core * 0.9;                        // energy: tinted halo, hotter core of the same hue
  else if (vPar.x < 1.5) {                                                                                // flame: turbulence scrolling away from the nozzle
    float n = fbm(vec2(vL.x * 0.07 - uTime * 11.0, vL.y * 1.4 + vPar.z * 9.0));
    glow *= smoothstep(0.15, 0.75, n + g * 0.6) * 1.4; core *= 0.4 + n * 0.7;
    c = vCol.rgb * glow + vec3(1.0, 0.6, 0.18) * core * 0.75;
  } else if (vPar.x < 2.5) { c = vCol.rgb * glow * (1.0 - core) * 1.6; occ = core * 0.92; }                 // void: dark heart, violet sheath
  else c = vCol.rgb * g * (0.6 + 0.4 * g);                                                                // trail: plain soft ribbon
  float a = vCol.a;
  gl_FragColor = fxOut(c * a, occ * a, 1.0);
}`;

export class LineBatch {
  constructor(ctx, cap = 2048, order = 7) {
    this.cap = cap; this.n = 0; this.data = new Float32Array(cap * 16);
    const { geo, ib } = instanced(this.data, 16, ['aA', 'aB', 'aC', 'aD']); this.geo = geo; this.ib = ib;
    this.mat = new THREE.ShaderMaterial({ ...FX_MAT, ...PREMULT, vertexShader: L_VERT, fragmentShader: L_FRAG, uniforms: { uTime: { value: 0 }, uFxG: FX_GRADE } });
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = order; ctx.scene.add(this.mesh);
  }
  begin(time) { this.n = 0; this.mat.uniforms.uTime.value = time; }
  /** Segment a→b, `w` = full width (world units, halo included), c·k colour, alpha fades a0→a1 along it, core = white-core share of the width. */
  seg(ax, ay, az, bx, by, bz, w, c, k = 1, alpha = 1, a0 = 1, a1 = 1, core = 0.3, mode = 0, seed = 0) {
    if (this.n >= this.cap) return; const d = this.data, o = this.n++ * 16;
    d[o] = ax; d[o + 1] = ay; d[o + 2] = az; d[o + 3] = w; d[o + 4] = bx; d[o + 5] = by; d[o + 6] = bz; d[o + 7] = mode;
    d[o + 8] = c.r * k; d[o + 9] = c.g * k; d[o + 10] = c.b * k; d[o + 11] = alpha; d[o + 12] = a0; d[o + 13] = a1; d[o + 14] = core; d[o + 15] = seed;
  }
  end() { this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0; if (this.n) { this.ib.addUpdateRange(0, this.n * 16); this.ib.needsUpdate = true; } }
  dispose() { this.mesh.removeFromParent(); this.geo.dispose(); this.mat.dispose(); }
}

// ───────────────────────── ground decals ─────────────────────────
/** Decal patterns (`type`). */
export const DECAL = { RING: 0, SHOCK: 1, SCORCH: 2, RETICLE: 3, DISC: 4, LAVA: 5, ACCRETION: 6, SPLAT: 7, STATIC: 8, FROST: 9, RUNE: 10, GLOW: 11, TARGET: 12 };

const D_VERT = /* glsl */`
attribute vec4 aP, aC, aT, aU;
varying vec2 vUv; varying vec4 vCol; varying vec4 vT; varying vec2 vU;
void main(){
  vec3 p = aP.xyz + vec3(position.x, 0.0, -position.y) * 2.0 * aP.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vUv = position.xy * 2.0; vCol = aC; vT = aT; vU = aU.xy;
}`;
const D_FRAG = /* glsl */`
uniform float uTime;
varying vec2 vUv; varying vec4 vCol; varying vec4 vT; varying vec2 vU;
${GLSL_NOISE}${GLSL_GRADE}
vec2 rot(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(p.x * c - p.y * s, p.x * s + p.y * c); }
void main(){
  vec2 uv = vUv; float r = length(uv); if (r > 1.0) discard;
  float an = atan(uv.y, uv.x), t = vT.x, k = vT.y, sd = vT.z, add = vT.w;
  vec3 c = vCol.rgb; float a = 0.0, occ = 0.0;   // a = how much colour, occ = how much the ground is hidden
  if (t < 0.5) { float w = max(vU.x, 0.02); a = smoothstep(w, 0.0, abs(r - (1.0 - w))); }                                   // ring
  else if (t < 1.5) {                                                                                                     // shockwave: bright lip, dark trough behind it, faint echo
    a = smoothstep(0.075, 0.0, abs(r - 0.9)) * 1.6 + smoothstep(0.05, 0.0, abs(r - 0.64)) * 0.3 + (1.0 - smoothstep(0.0, 0.9, r)) * 0.07;
    occ = smoothstep(0.13, 0.0, abs(r - 0.77)) * 0.45; add = 1.0;
  } else if (t < 2.5) { float n = fbm(uv * 2.3 + sd * 31.0), e = 0.72 + (n - 0.5) * 0.55;                                    // scorch
    occ = smoothstep(e, e * 0.3, r) * (0.6 + 0.4 * fbm(uv * 6.0 + sd)); a = occ; add = 0.0; }
  else if (t < 3.5) {                                                                                                     // warning reticle that closes in as k → 1
    float dash = step(0.45, fract(an / 6.2832 * 14.0 + uTime * 0.7));
    vec2 q = abs(uv); float tick = step(min(q.x, q.y), 0.035) * step(0.62, max(q.x, q.y)) * step(max(q.x, q.y), 0.86);
    a = smoothstep(0.05, 0.0, abs(r - 0.94)) * dash + smoothstep(0.05, 0.0, abs(r - mix(0.92, 0.1, k))) * 1.3 + tick * 0.8
      + (1.0 - smoothstep(0.0, 1.0, r)) * (0.1 + 0.3 * k * k) * (0.75 + 0.25 * sin(uTime * 22.0));
  } else if (t < 4.5) { a = (1.0 - smoothstep(0.93, 1.0, r)) * (0.2 + 0.6 * smoothstep(0.72, 0.97, r)); }                   // translucent disc with a rim
  else if (t < 5.5) {                                                                                                     // molten pool: dark crust drifting over bright melt
    float n = fbm(uv * 2.4 + sd * 13.0), e = 0.82 + (n - 0.5) * 0.36, body = smoothstep(e, e - 0.14, r);
    float m = fbm(uv * 4.2 + vec2(uTime * 0.16, -uTime * 0.11) + sd * 5.0), melt = smoothstep(0.36, 0.6, m);
    melt = max(melt, smoothstep(e - 0.34, e - 0.06, r) * 0.7);
    c = c * (0.16 + 1.9 * melt) + vec3(1.0, 0.85, 0.35) * melt * melt * 0.9;
    a = body; occ = body * 0.88; add = 0.0;
  } else if (t < 6.5) {                                                                                                   // accretion disc: spiral streaks, white-hot inner edge
    float band = smoothstep(0.3, 0.42, r) * (1.0 - smoothstep(0.62, 1.0, r));
    vec2 q = rot(uv, uTime * 5.0 + 3.2 / (r + 0.18) + sd); float n = fbm(vec2(q.x * 2.0, q.y * 7.0) + sd * 3.0);
    float n2 = fbm(rot(uv, uTime * 3.1 + 2.2 / (r + 0.25)) * 5.0);
    a = band * (0.08 + 1.5 * n * n2); c = mix(c, vec3(1.0, 0.62, 0.42), smoothstep(0.6, 0.34, r) * 0.7); add = 1.0;   // violet streaks heating to amber at the inner edge
  } else if (t < 7.5) {                                                                                                   // goo splat: lobed blob, wet highlight
    float n = fbm(uv * 1.9 + sd * 19.0), e = 0.6 + 0.26 * sin(an * 5.0 + sd * 40.0) * sin(an * 3.0 - sd * 11.0) + (n - 0.5) * 0.3;
    occ = smoothstep(e, e - 0.12, r); c *= 0.62 + 0.5 * smoothstep(e, 0.0, r); c += vec3(0.5) * smoothstep(0.2, 0.05, length(uv - vec2(-0.16, 0.2))) * occ;
    a = occ; add = 0.0;
  } else if (t < 8.5) {                                                                                                   // static field: faint disc, crawling crackle
    float fl = floor(uTime * 16.0), n = fbm(uv * 3.1 + fl * 7.31 + sd), web = pow(1.0 - abs(sin(n * 17.0)), 9.0);
    a = (1.0 - smoothstep(0.96, 1.0, r)) * (0.012 + 0.32 * smoothstep(0.9, 0.975, r)) + web * (1.0 - r * r) * 0.55; add = 1.0;
  } else if (t < 9.5) { float f = abs(cos(an * 3.0 + sd)), e = 0.4 + 0.55 * f * f * f + (fbm(uv * 5.0 + sd) - 0.5) * 0.2;        // frost star
    a = smoothstep(e, e - 0.2, r) * (0.55 + 0.45 * fbm(uv * 9.0)); occ = a * 0.35; }
  else if (t < 10.5) {                                                                                                    // arcane circle
    float tk = smoothstep(0.2, 0.0, abs(fract(an / 6.2832 * 12.0 + uTime * 0.25) - 0.5)) * step(0.72, r) * step(r, 0.9);
    a = smoothstep(0.04, 0.0, abs(r - 0.94)) + smoothstep(0.03, 0.0, abs(r - 0.68)) + tk * 0.7
      + smoothstep(0.035, 0.0, abs(r - 0.4 * (1.0 + 0.3 * cos(an * 3.0 - uTime * 1.5)))) * 0.8; add = 1.0;
  } else if (t < 11.5) { a = max(0.0, exp(-r * r * 3.2) - 0.04); add = 1.0; }                                              // ground glow
  else {                                                                                                                  // landing marker: growing shadow, closing ring
    occ = (1.0 - smoothstep(0.1 + 0.3 * k, 0.25 + 0.45 * k, r)) * 0.42;
    a = smoothstep(0.07, 0.0, abs(r - 0.92)) * 0.55 + smoothstep(0.09, 0.0, abs(r - mix(0.92, 0.2, k))) * 0.9;
    gl_FragColor = fxOut(c * a * vCol.a, occ * vCol.a, 1.0);
    return;
  }
  occ = mix(max(occ, a), occ, add);             // add = 0 → the colour is painted on (occludes), add = 1 → it only glows
  a *= vCol.a; occ *= vCol.a;
  if (a < 0.003 && occ < 0.003) discard;
  gl_FragColor = fxOut(c * a, occ, add);
}`;

const SHOT = 16, MAX_SHOTS = 256;

export class DecalBatch {
  constructor(ctx, cap = 448, order = 4) {
    this.cap = cap; this.n = 0; this.data = new Float32Array(cap * 16);
    const { geo, ib } = instanced(this.data, 16, ['aP', 'aC', 'aT', 'aU']); this.geo = geo; this.ib = ib;
    this.mat = new THREE.ShaderMaterial({ ...FX_MAT, ...PREMULT, vertexShader: D_VERT, fragmentShader: D_FRAG, uniforms: { uTime: { value: 0 }, uFxG: FX_GRADE },
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = order; ctx.scene.add(this.mesh);
    this.shots = new Float32Array(MAX_SHOTS * SHOT); this.live = 0; // packed: live shots occupy [0, live)
  }

  /** x, y: logical field coordinates. h: height above the ground. k: pattern progress 0..1. add: 1 glow / 0 paint. */
  push(type, x, y, r, c, bright = 1, alpha = 1, k = 0, add = 1, seed = 0, p1 = 0, h = 1.2) {
    if (this.n >= this.cap || alpha <= 0.003) return; const d = this.data, o = this.n++ * 16;
    d[o] = x; d[o + 1] = h; d[o + 2] = y; d[o + 3] = r; d[o + 4] = c.r * bright; d[o + 5] = c.g * bright; d[o + 6] = c.b * bright; d[o + 7] = alpha;
    d[o + 8] = type; d[o + 9] = k; d[o + 10] = seed; d[o + 11] = add; d[o + 12] = p1; d[o + 13] = 0; d[o + 14] = 0; d[o + 15] = 0;
  }

  /**
   * Fire-and-forget decal: grows r0 → r1 (ease-out) over `life` and fades. `hold` = share of the life at full
   * alpha before fading (0 = fade all the way, 0.6 = linger then fade). `delay` postpones it. `rise` lifts it (levelup rings).
   */
  shot(type, x, y, r0, r1, c, bright, alpha, life, add = 1, hold = 0, delay = 0, p1 = 0, rise = 0) {
    let i = this.live;
    if (i >= MAX_SHOTS) { i = 0; let best = -1; for (let j = 0; j < MAX_SHOTS; j++) { const kk = this.shots[j * SHOT + 9] / this.shots[j * SHOT + 8]; if (kk > best) { best = kk; i = j; } } } // full: replace the one nearest its end
    else this.live++;
    const s = this.shots, o = i * SHOT;
    s[o] = type; s[o + 1] = x; s[o + 2] = y; s[o + 3] = r0; s[o + 4] = r1; s[o + 5] = c.r * bright; s[o + 6] = c.g * bright; s[o + 7] = c.b * bright;
    s[o + 8] = life; s[o + 9] = -delay; s[o + 10] = alpha; s[o + 11] = add; s[o + 12] = hold; s[o + 13] = Math.random() * 10; s[o + 14] = p1; s[o + 15] = rise;
  }

  /** Start the frame: age the shots and write the live ones (they sit under everything pushed afterwards). */
  begin(dt, time) {
    this.n = 0; this.mat.uniforms.uTime.value = time;
    const s = this.shots, d = this.data;
    for (let i = 0; i < this.live; i++) {
      const o = i * SHOT; s[o + 9] += dt; const age = s[o + 9], life = s[o + 8];
      if (age >= life) { const l = --this.live * SHOT; if (l !== o) s.copyWithin(o, l, l + SHOT); i--; continue; }
      if (age < 0 || this.n >= this.cap) continue;
      const k = age / life, e = 1 - (1 - k) * (1 - k) * (1 - k), hold = s[o + 12], fade = k <= hold ? 1 : 1 - (k - hold) / (1 - hold);
      const q = this.n++ * 16;
      d[q] = s[o + 1]; d[q + 1] = 1.2 + s[o + 15] * e; d[q + 2] = s[o + 2]; d[q + 3] = s[o + 3] + (s[o + 4] - s[o + 3]) * e;
      d[q + 4] = s[o + 5]; d[q + 5] = s[o + 6]; d[q + 6] = s[o + 7]; d[q + 7] = s[o + 10] * fade * Math.min(1, k * 12 + 0.25);
      d[q + 8] = s[o]; d[q + 9] = k; d[q + 10] = s[o + 13]; d[q + 11] = s[o + 11]; d[q + 12] = s[o + 14]; d[q + 13] = d[q + 14] = d[q + 15] = 0;
    }
  }
  end() { this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0; if (this.n) { this.ib.addUpdateRange(0, this.n * 16); this.ib.needsUpdate = true; } }
  dispose() { this.mesh.removeFromParent(); this.geo.dispose(); this.mat.dispose(); }
}
