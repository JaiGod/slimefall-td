/**
 * env/util.js — small maths helpers shared by the environment modules (deterministic noise, colour mixing).
 */
import * as THREE from 'three';

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;

/** Integer lattice hash → 0..1 (stable across platforms; no tables). */
export function hash2(ix, iy, seed = 0) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise, 0..1. */
export function noise2(x, y, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed), c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Fractal noise, 0..1 (three octaves is plenty for terrain seen from far away). */
export function fbm(x, y, seed = 0, oct = 3) {
  let s = 0, amp = 0.5, tot = 0;
  for (let i = 0; i < oct; i++) { s += noise2(x, y, seed + i * 17) * amp; tot += amp; x *= 2.03; y *= 2.03; amp *= 0.5; }
  return s / tot;
}

/** Ridged noise, 0..1 with sharp crests (dunes, mountain spines). */
export function ridged(x, y, seed = 0) {
  const n = 1 - Math.abs(noise2(x, y, seed) * 2 - 1), m = 1 - Math.abs(noise2(x * 2.1, y * 2.1, seed + 9) * 2 - 1);
  return n * n * 0.7 + m * m * 0.3;
}

const _c = new THREE.Color();
/** '#rrggbb' → linear-working-space THREE.Color (new instance). */
export const col = (hex) => new THREE.Color(hex);
/** Writes the linear rgb of `hex` into `out[o..o+2]`, optionally multiplied. */
export function putColor(out, o, hex, k = 1) { _c.set(hex); out[o] = _c.r * k; out[o + 1] = _c.g * k; out[o + 2] = _c.b * k; }

/** Soft round blob as a canvas (white, alpha falls off) — shared by particle-less glows and fog planes. */
export function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/** Tileable cloudy alpha texture (used for fog banks, cloud shadows and cloud seas). */
export function cloudTexture(size = 256, seed = 3, contrast = 1.6) {
  const c = canvas(size, size), g = c.getContext('2d'), img = g.createImageData(size, size), d = img.data, P = 4;
  // periodic fbm: sample noise on a torus by blending four shifted copies
  const per = (x, y) => {
    const u = x / size, v = y / size, n = (ox, oy) => fbm((u + ox) * P, (v + oy) * P, seed, 4);
    return n(0, 0) * (1 - u) * (1 - v) + n(-1, 0) * u * (1 - v) + n(0, -1) * (1 - u) * v + n(-1, -1) * u * v;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const a = clamp01((per(x, y) - 0.5) * contrast + 0.5), i = (y * size + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.round(a * a * 255);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
