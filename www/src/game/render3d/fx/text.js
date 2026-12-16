/**
 * render3d/fx/text.js — floating combat text.
 *
 *   Damage numbers: one instanced batch of glyph quads cut from a small canvas atlas (digits and a few
 *   suffixes). Numbers pop in, arc up and fade; crits are bigger, gold and overshoot. Hard cap on how many
 *   are alive, and on how many may start per frame, so a 500-slime explosion cannot bury the field.
 *   Reward text (cash, gems, XP…): arbitrary strings, so each gets a row of a second, pooled canvas.
 *
 * Both draw above everything (depthTest off) and are sized in world units at their anchor, scaled up on
 * narrow screens so they stay legible on a phone.
 */
import * as THREE from 'three';
import { col, elem, rnds, clamp } from './core.js';

const GLYPHS = '0123456789.kMB+-!x', CW = 51, CH = 64, COLS = 10, AW = 512, AH = 128;
const FONT = '900 50px system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const MERGE_R2 = 24 * 24;   // hits within 24 world units of a number still in the first half of its rise join it
const MAX_NUM = 80, MAXG = 8, NF = 12, GLYPH_CAP = MAX_NUM * MAXG, ROWS = 8, RW = 512, RH = 64;

const VERT = /* glsl */`
attribute vec4 aA, aR, aUV, aC;
uniform float uEye;                    // 1 in Walk mode: size by distance so a number stays ~14–30 px tall, and drop the ones at the camera
varying vec2 vUv; varying vec4 vCol;
void main(){
  vec4 mv = viewMatrix * vec4(aA.xyz, 1.0); float d = -mv.z, k = mix(1.0, clamp(d / 900.0, 0.12, 1.0), uEye);
  mv.xy += (aR.xy + position.xy * aR.zw) * k;
  gl_Position = projectionMatrix * mv;
  vUv = aUV.xy + (position.xy + 0.5) * aUV.zw; vCol = vec4(aC.rgb, aA.w * mix(1.0, smoothstep(40.0, 70.0, d), uEye));
}`;
const FRAG = /* glsl */`
uniform sampler2D map;
varying vec2 vUv; varying vec4 vCol;
void main(){
  vec4 t = texture2D(map, vUv); float a = t.a * vCol.a; if (a < 0.01) discard;
  gl_FragColor = vec4(t.rgb * vCol.rgb, a);
  #include <colorspace_fragment>
}`;

const PLANE = new THREE.PlaneGeometry(1, 1);
const EYE = { value: 0 };              // shared by both batches; set every frame from ctx.view
function quadBatch(ctx, cap, tex, order) {
  const data = new Float32Array(cap * 16), geo = new THREE.InstancedBufferGeometry(); geo.setIndex(PLANE.index); geo.setAttribute('position', PLANE.attributes.position);
  const ib = new THREE.InstancedInterleavedBuffer(data, 16); ib.setUsage(THREE.DynamicDrawUsage);
  ['aA', 'aR', 'aUV', 'aC'].forEach((n, i) => geo.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, i * 4)));
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { map: { value: tex }, uEye: EYE }, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = order; mesh.visible = false; ctx.scene.add(mesh);
  return { data, geo, ib, mat, mesh, tex };
}
function commit(b, n, stride = 16) { b.geo.instanceCount = n; b.mesh.visible = n > 0; if (n) { b.ib.addUpdateRange(0, n * stride); b.ib.needsUpdate = true; } }

export class FloatingText {
  constructor(ctx) {
    this.ctx = ctx;
    // ── glyph atlas: white fill inside a dark outline, so the shader can tint by multiplying ──
    const c = document.createElement('canvas'); c.width = AW; c.height = AH; const g = c.getContext('2d');
    g.font = FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 10; g.strokeStyle = '#17121f';
    this.adv = new Float32Array(GLYPHS.length);
    for (let i = 0; i < GLYPHS.length; i++) {
      const ch = GLYPHS[i], x = (i % COLS) * CW + CW / 2, y = Math.floor(i / COLS) * CH + CH / 2 + 2;
      g.strokeText(ch, x, y); const gr = g.createLinearGradient(0, y - 24, 0, y + 22); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#cfcfcf'); g.fillStyle = gr; g.fillText(ch, x, y);
      this.adv[i] = clamp((g.measureText(ch).width + 3) / CH, 0.22, CW / CH);
    }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    this.num = quadBatch(ctx, GLYPH_CAP, tex, 12);
    this.f = new Float32Array(MAX_NUM * NF);          // x, y, z, age (<0 = free), life, vx, vy, size, r, g, b, crit
    this.gl = new Uint8Array(MAX_NUM * (MAXG + 1));    // [count, glyph…]
    this.val = new Float32Array(MAX_NUM);              // running total shown by each number (hits on one spot merge)
    this.ax = new Float32Array(MAX_NUM); this.az = new Float32Array(MAX_NUM);   // where the hit landed, before the random spread
    for (let i = 0; i < MAX_NUM; i++) this.f[i * NF + 3] = -1;
    this.head = 0; this.budget = 0; this.alive = 0;

    // ── reward rows ──
    const rc = this.rc = document.createElement('canvas'); rc.width = RW; rc.height = RH * ROWS; this.rg = rc.getContext('2d');
    const rt = new THREE.CanvasTexture(rc); rt.colorSpace = THREE.SRGBColorSpace;
    this.rew = quadBatch(ctx, ROWS, rt, 13);
    this.r = new Float32Array(ROWS * 6); for (let i = 0; i < ROWS; i++) this.r[i * 6 + 3] = -1;   // x, y, z, age, life, width(px)
    this.rhead = 0;
  }

  /** Damage number at world (x, y, z). Returns false if it was dropped (cap / budget).
   * Ordinary hits that land near a number still in the first half of its rise add into it, so a
   * slime under fire shows one climbing total instead of a stack of overlapping figures. Crits always get their own. */
  number(x, y, z, dmg, crit, dtype, big) {
    if (!(dmg > 0)) return false;
    const f = this.f;
    if (!crit) {
      // join the youngest ordinary number near this spot that is still in the first half of its rise
      let best = -1, bestAge = 9;
      for (let j = 0; j < MAX_NUM; j++) {
        const o = j * NF, age = f[o + 3];
        if (age < 0 || age > f[o + 4] * 0.5 || f[o + 11] || age >= bestAge) continue;
        const dx = this.ax[j] - x, dz = this.az[j] - z;
        if (dx * dx + dz * dz > MERGE_R2) continue;
        best = j; bestAge = age;
      }
      if (best < 0 && dmg < 1) return false;                                   // a lone chip under 1 is noise, not information
      if (best >= 0) {
        const j = best, o = j * NF;
        this.val[j] += dmg; this.write(j, this.val[j], false);
        f[o + 3] = Math.min(f[o + 3], 0.12);                                     // keep it up while hits keep coming
        f[o + 7] = Math.max(f[o + 7], 15 + Math.min(7, Math.log10(this.val[j] + 1) * 2.1) + (big ? 2 : 0));
        return true;
      }
    }
    if (crit ? this.budget <= -8 : this.budget < 1) return false;
    // find a slot: free, or nearly finished; a crit may also take over an ordinary hit
    let i = -1;
    for (let tries = 0; tries < 10; tries++) { const j = this.head; this.head = (j + 1) % MAX_NUM; const o = j * NF; if (f[o + 3] < 0 || f[o + 3] > f[o + 4] * 0.7 || (crit && !f[o + 11])) { i = j; break; } }
    if (i < 0) return false;
    this.budget--;
    const o = i * NF;
    this.val[i] = dmg; this.ax[i] = x; this.az[i] = z; this.write(i, dmg, crit);
    const mag = Math.min(7, Math.log10(dmg + 1) * 2.1);
    f[o] = x + rnds(crit ? 12 : 6); f[o + 1] = y + (crit ? rnds(8) : 0); f[o + 2] = z + rnds(4); f[o + 3] = 0; f[o + 4] = crit ? 1.0 : 0.72; f[o + 5] = rnds(crit ? 9 : 16); f[o + 6] = crit ? 54 : 44 + rnds(6);
    f[o + 7] = (15 + mag + (big ? 2 : 0)) * (crit ? 1.45 : 1);
    const c = crit ? col('#ffd23f') : elem(dtype), w = crit ? 0 : 0.35; f[o + 8] = c.r + (1 - c.r) * w; f[o + 9] = c.g + (1 - c.g) * w; f[o + 10] = c.b + (1 - c.b) * w; f[o + 11] = crit ? 1 : 0;
    return true;
  }
  /** Lay out the glyphs of slot i for value v: 1.5 · 37 · 842 · 1.2k · 38k · 4.1M · 2.3B (never more than five glyphs + "!"). */
  write(i, v, crit) {
    this.go = i * (MAXG + 1); this.gn = 0;
    let suf = -1;
    if (v >= 999.5) { v /= 1000; suf = 11; if (v >= 999.5) { v /= 1000; suf = 12; if (v >= 999.5) { v = Math.min(999, v / 1000); suf = 13; } } }
    if (v < 9.95 && (suf >= 0 || Math.abs(v - Math.round(v)) > 0.05)) { const t = Math.max(1, Math.round(v * 10)); this.int(Math.floor(t / 10)); if (t % 10) { this.glyph(10); this.glyph(t % 10); } }
    else this.int(Math.max(1, v));
    if (suf >= 0) this.glyph(suf);
    if (crit) this.glyph(16);
    this.gl[this.go] = this.gn;
  }
  glyph(g) { if (this.gn < MAXG) this.gl[this.go + 1 + this.gn++] = g; }
  int(v) { const s = Math.round(v); if (s >= 100) this.glyph(Math.floor(s / 100) % 10); if (s >= 10) this.glyph(Math.floor(s / 10) % 10); this.glyph(s % 10); }

  /** Floating reward line ("+$120", "+3 💎"). */
  reward(x, y, z, text, color = '#ffe066', icon = '') {
    const i = this.rhead; this.rhead = (i + 1) % ROWS; const g = this.rg, y0 = i * RH, str = (icon ? icon + ' ' : '') + (text ?? '');
    g.clearRect(0, y0, RW, RH); g.save(); g.beginPath(); g.rect(0, y0, RW, RH); g.clip();
    g.font = '800 40px system-ui, "Segoe UI", Roboto, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.lineWidth = 8; g.strokeStyle = '#17121f'; g.strokeText(str, RW / 2, y0 + RH / 2 + 2, RW - 16); g.fillStyle = color; g.fillText(str, RW / 2, y0 + RH / 2 + 2, RW - 16);
    const w = Math.min(RW, g.measureText(str).width + 20); g.restore(); this.rew.tex.needsUpdate = true;
    const r = this.r, o = i * 6; r[o] = x; r[o + 1] = y; r[o + 2] = z; r[o + 3] = 0; r[o + 4] = 1.7; r[o + 5] = w;
  }

  update(dt) {
    EYE.value = this.ctx.view === 'explore' ? 1 : 0;
    // legibility: world units are ~1 CSS px on a 1280-wide canvas; grow the text when the canvas is narrower
    const cw = this.ctx.gl.domElement.clientWidth || 1280, ui = clamp(1280 / cw, 1, 1.7);
    this.budget = Math.min(8, Math.max(this.budget, 0) + dt * 110);    // new numbers allowed: ~110 a second, in bursts of up to 8 (crits may overdraw)
    const f = this.f, d = this.num.data, gl = this.gl; let n = 0, alive = 0;
    for (let i = 0; i < MAX_NUM; i++) {
      const o = i * NF; if (f[o + 3] < 0) continue;
      const age = (f[o + 3] += dt), life = f[o + 4]; if (age >= life) { f[o + 3] = -1; continue; }
      alive++;
      const k = age / life, crit = f[o + 11] > 0;
      const pop = crit ? 1 + 0.9 * Math.exp(-age * 13) * Math.cos(age * 20) : Math.min(1, 0.55 + age * 9);   // crits slam in and ring; hits snap in
      const h = f[o + 7] * ui * pop, a = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      const ox = f[o + 5] * age, oy = 10 + f[o + 6] * age - 34 * age * age;                                  // launch up, gravity bends the arc
      const go = i * (MAXG + 1), cnt = gl[go]; let w = 0; for (let j = 0; j < cnt; j++) w += this.adv[gl[go + 1 + j]]; w *= h;
      let px = ox - w / 2;
      for (let j = 0; j < cnt; j++) {
        const gi = gl[go + 1 + j], adv = this.adv[gi] * h, q = n++ * 16;
        d[q] = f[o]; d[q + 1] = f[o + 1]; d[q + 2] = f[o + 2]; d[q + 3] = a;
        d[q + 4] = px + adv / 2; d[q + 5] = oy; d[q + 6] = h * (CW / CH); d[q + 7] = h;
        d[q + 8] = ((gi % COLS) * CW) / AW; d[q + 9] = 1 - (Math.floor(gi / COLS) + 1) * CH / AH; d[q + 10] = CW / AW; d[q + 11] = CH / AH;
        d[q + 12] = f[o + 8]; d[q + 13] = f[o + 9]; d[q + 14] = f[o + 10]; d[q + 15] = 0;
        px += adv;
      }
    }
    this.alive = alive; commit(this.num, n);

    const r = this.r, rd = this.rew.data; let m = 0;
    for (let i = 0; i < ROWS; i++) {
      const o = i * 6; if (r[o + 3] < 0) continue;
      const age = (r[o + 3] += dt), life = r[o + 4]; if (age >= life) { r[o + 3] = -1; continue; }
      const k = age / life, h = 22 * ui * Math.min(1, 0.6 + age * 8), q = m++ * 16;
      rd[q] = r[o]; rd[q + 1] = r[o + 1]; rd[q + 2] = r[o + 2]; rd[q + 3] = k < 0.65 ? 1 : 1 - (k - 0.65) / 0.35;
      rd[q + 4] = 0; rd[q + 5] = 16 + 46 * (1 - (1 - k) * (1 - k)); rd[q + 6] = h * (r[o + 5] / RH); rd[q + 7] = h;
      rd[q + 8] = (RW - r[o + 5]) / 2 / RW; rd[q + 9] = 1 - (i + 1) / ROWS; rd[q + 10] = r[o + 5] / RW; rd[q + 11] = 1 / ROWS;
      rd[q + 12] = rd[q + 13] = rd[q + 14] = 1; rd[q + 15] = 0;
    }
    commit(this.rew, m);
  }

  dispose() { for (const b of [this.num, this.rew]) { b.mesh.removeFromParent(); b.geo.dispose(); b.mat.dispose(); b.tex.dispose(); } }
}
