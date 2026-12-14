/**
 * render3d/fx/core.js — shared bits of the FX layer: element palette, a tiny allocation-free
 * PRNG, colour parsing with a cache, and the GLSL snippets every FX shader uses.
 *
 * COLOUR: all FX shaders work in linear colour and end with <colorspace_fragment>, so they are
 * correct both when drawing straight to the canvas and into a post-processing chain. They are
 * NOT tone-mapped (toneMapped: false): values above 1 clip to white, which is exactly the
 * "white-hot core" an additive effect wants, and bloom (if post.js adds it) picks them up.
 */
import * as THREE from 'three';

export const TAU = Math.PI * 2;

/** Element colours (contract §4.5). */
export const ELEMENT = {
  sharp: '#e5e7eb', blast: '#ffb347', fire: '#ff6a1f', ice: '#8fe1ff', energy: '#fff27a', magic: '#c08bff', poison: '#9bff3d', nature: '#7ed957',
};

const colorCache = new Map();
/** CSS colour → cached linear THREE.Color (never mutate the result). Unknown/empty → fallback. */
export function col(css, fallback = '#ffffff') {
  const key = css || fallback; let c = colorCache.get(key);
  if (!c) {
    c = new THREE.Color();
    try { c.set(key); } catch { c.set(fallback); }
    if (colorCache.size > 512) colorCache.clear(); // rainbow slimes emit a new hsl() every frame
    colorCache.set(key, c);
  }
  return c;
}
export const elem = (dtype) => col(ELEMENT[dtype] || ELEMENT.sharp);

/** xorshift PRNG without allocations. `rnd()` is free-running; `seeded(n)` restarts a reproducible stream. */
let s = 0x9e3779b9;
export function rnd() { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }
export const rnds = (a = 1) => (rnd() * 2 - 1) * a;                    // symmetric
export const rr = (a, b) => a + rnd() * (b - a);                       // range
let q = 1;
export function seed(n) { q = (Math.imul(n | 0, 0x45d9f3b) ^ 0x2545f491) | 1; srnd(); srnd(); }
export function srnd() { q ^= q << 13; q ^= q >>> 17; q ^= q << 5; return (q >>> 0) / 4294967296; }
export const srnds = (a = 1) => (srnd() * 2 - 1) * a;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const smooth = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };

/** GLSL: hash + value noise + fbm (cheap; two octaves is plenty at these sizes). */
export const GLSL_NOISE = /* glsl */`
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p){ return vnoise(p) * 0.62 + vnoise(p * 2.13 + 7.1) * 0.38; }
`;

/**
 * Output stage shared by every FX shader: uFxG = (gain of additive light, soft limit of the brightest channel, 1 = canvas).
 *
 * Effects are authored as HDR light, premultiplied: rgb is added, `occ` hides what is behind. Two things used to bleach them:
 *  · Inside the post chain the values also feed bloom and then ACES, which turns anything bright to cream. So there the
 *    additive light is turned down, and in both modes the brightest channel is limited softly with the channel ratios
 *    kept: a stack of sprites saturates to its own hue first and only whitens where many overlap.
 *  · Without post the canvas blends *encoded* values. Encoding a faint glow before adding it (the stock
 *    <colorspace_fragment>) lifts it enormously — 0.01 becomes 0.10 — so every soft halo turned into a milky disc.
 *    There, additive light is added as-is (close to a linear add over mid-tones) and only painted colour is encoded.
 */
export const FX_GRADE = { value: new THREE.Vector3(1, 3, 0) };
export const GLSL_GRADE = /* glsl */`
uniform vec3 uFxG;
vec4 fxOut(vec3 rgb, float occ, float add){
  rgb *= mix(1.0, uFxG.x, add);
  float m = max(rgb.r, max(rgb.g, rgb.b)), k = uFxG.y * 0.55;
  if (m > k) rgb *= (k + (uFxG.y - k) * (1.0 - exp(-(m - k) / (uFxG.y - k)))) / m;
  if (uFxG.z > 0.5 && add < 0.5) rgb = pow(rgb / max(occ, 1e-3), vec3(0.4545)) * occ;
  return vec4(rgb, occ);
}`;

/** Material defaults shared by every transparent FX batch. */
export const FX_MAT = { transparent: true, depthWrite: false, toneMapped: false, fog: false };
/** Premultiplied "over" blending: rgb is added as-is, alpha only occludes. One batch can then mix additive (a = 0) and opaque (a = 1) instances. */
export const PREMULT = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor };
