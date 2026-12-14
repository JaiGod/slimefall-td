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

/** Material defaults shared by every transparent FX batch. */
export const FX_MAT = { transparent: true, depthWrite: false, toneMapped: false, fog: false };
/** Premultiplied "over" blending: rgb is added as-is, alpha only occludes. One batch can then mix additive (a = 0) and opaque (a = 1) instances. */
export const PREMULT = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor };
