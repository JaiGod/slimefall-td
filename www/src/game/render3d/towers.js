/**
 * render3d/towers.js — tower models.
 *
 * Each tower is a Blender-authored GLB (tools/blender/, docs/ASSETS.md) whose nodes carry
 * custom properties that this layer animates:
 *   lv_min / lv_max  node is visible only while lv_min <= level <= lv_max  (level evolution)
 *   spin, spin_axis  continuous rotation (rad/s) about the node's Blender-local axis (default Z = up)
 *   bob, bob_speed   vertical float (metres)
 *   recoil           kick-back distance (metres, along the turret's -X) when the tower fires
 *   glow             emissive boost when the tower fires / heats up (on a mesh or on a group: applies to everything inside)
 *   pulse            idle scale breathing (fraction)
 * A node named "turret" yaws to face the tower's target (models aim along +X).
 * Until a model has loaded (or if none exists) a neutral plinth + icon stands in.
 *
 * DRAW CALLS. A GLB is 15–30 mesh nodes with several materials each; drawn as authored, twenty towers cost
 * 400+ calls (twice that with the shadow pass). Instead every model is *compiled* once (CompiledModel):
 *   · the animated nodes (model root, turret, every spin/bob/recoil/pulse node) become the bones of a skeleton;
 *   · all geometry visible at a level is merged into ONE skinned geometry, each vertex bound rigidly to the bone it
 *     hangs from, with the material baked into vertex attributes (colour, roughness, metalness, emission, glow);
 *   · one shared shader draws it (towerMaterial).
 * A tower is therefore one draw call (plus one in the shadow pass) at any level, with every animation intact.
 * Merged geometries are shared by all towers of the same kind and level and freed when the last one leaves.
 */
import * as THREE from 'three';
import { TOWER_R } from '../../config.js';
import { TOWER_MAP } from '../../data/towers.js';
import { HERO_MAP } from '../../data/heroes.js';
import { THEMES } from '../../data/maps.js';
import { SummonViews } from './towers/summons.js';
import { paragonPlate } from '../render2d/towers.js';

const AIMS = new Set(['proj', 'beam', 'mortar', 'siegebeam']);
const TAU = Math.PI * 2;
const GLOW_GAIN = 1.5;                    // emission of a glow = 1 part at full heat: × (1 + GLOW_GAIN)
const EM_SCALE = 4, GLOW_SCALE = 4;      // ranges of the emission / glow tags packed into 8-bit vertex attributes

/** GLB key for a tower definition id ("pebble", "hero:mossa", "fusion:steam"). */
export function modelKey(defId) {
  if (defId.startsWith('hero:')) return `heroes/${defId.slice(5)}.glb`;
  if (defId.startsWith('fusion:')) return `fusions/${defId.slice(7)}.glb`;
  if (defId.startsWith('summon:')) return `summons/${defId.slice(7)}.glb`;
  return `towers/${defId}.glb`;
}

// ───────────────────────── compiled models ─────────────────────────
/** Darkness of the current map (0 day … 1 night), shared by every tower material: dark maps get a rim light so dark towers keep a silhouette. */
const RIM = { value: 0 };
/** Shared clock for the Paragon shimmer (seconds, sim-scaled). */
const PTIME = { value: 0 };
/** 1 in Walk mode: tower fragments very close to the camera are screen-door faded, and level badges keep a screen-constant size. */
export const EYE = { value: 0 };

/**
 * One shader for every tower. Vertex attributes replace per-part materials:
 *   color (rgb)   base colour × baked shading          aPbr.x roughness   aPbr.y metalness
 *   aPbr.z        emission strength (× base colour)     aPbr.w glow tag (how strongly the part flares when firing)
 * uFx = (heat 0..~1.6, emission dimmer for stunned towers).
 */
function towerMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, side: THREE.DoubleSide, shadowSide: THREE.FrontSide });
  m.userData.uFx = { value: new THREE.Vector2(0, 1) }; m.userData.uDis = { value: 0 }; m.userData.uPar = { value: new THREE.Vector2(0, 2.4) };
  m.onBeforeCompile = function (sh) {
    sh.uniforms.uFx = this.userData.uFx; sh.uniforms.uRim = RIM; sh.uniforms.uDis = this.userData.uDis; sh.uniforms.uEye = EYE; sh.uniforms.uPar = this.userData.uPar; sh.uniforms.uTime = PTIME;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aPbr; varying vec4 vPbr; varying float vObjY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = aPbr; vObjY = position.y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vPbr; varying float vObjY; uniform vec2 uFx, uPar; uniform float uRim, uDis, uEye, uTime;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= vPbr.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= vPbr.y;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float sfEm = vPbr.z * ${EM_SCALE.toFixed(1)};                                              // self-lit parts: push the hue, and take most of the
        vec3 sfHue = max(mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 1.3), 0.0);   // reflected light away, or light + glow sum to white
        totalEmissiveRadiance += sfHue * sfEm * (1.0 + vPbr.w * ${GLOW_SCALE.toFixed(1)} * uFx.x) * uFx.y;
        diffuseColor.rgb *= 1.0 - 0.6 * saturate(sfEm);
        if (uEye > 0.0) {                                                                       // Walk mode: a crown right at the camera dissolves (screen door) instead of filling the frame
          float sfD = length(vViewPosition), sfB = fract(dot(floor(gl_FragCoord.xy), vec2(0.5, 0.25)) + 0.125);
          if (sfB > smoothstep(14.0, 34.0, sfD)) discard;
        }
        if (uDis > 0.0) {                                                                       // offered to the Sun God Temple: burns away into gold light
          float sfN = fract(sin(dot(floor(gl_FragCoord.xy * 0.5), vec2(12.9898, 78.233))) * 43758.5453);
          if (sfN < uDis) discard;
          totalEmissiveRadiance += vec3(1.0, 0.7, 0.26) * (uDis * 2.2 + (1.0 - smoothstep(0.0, 0.14, sfN - uDis)) * 5.0);
        }`)
      .replace('#include <opaque_fragment>', `
        float sfRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);          // cool edge light: separates dark towers from dark ground
        outgoingLight += (diffuseColor.rgb * 0.6 + vec3(0.05, 0.06, 0.09)) * sfRim * uRim * 2.2;
        outgoingLight += diffuseColor.rgb * (0.16 + 0.22 * saturate(normal.y * 0.5 + 0.5)) * uRim;   // night maps: a soft key-side fill, so basalt and iron keep their colour against dark ground
        if (uPar.x > 0.0) {                                                                     // Paragon apotheosis: a gilded edge light and a band of light climbing the model
          float pf = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.5);
          float band = 1.0 - smoothstep(0.0, 0.16, abs(vObjY - mod(uTime * 0.9, uPar.y + 1.2) + 0.4));
          outgoingLight += vec3(1.0, 0.72, 0.28) * (pf * 0.35 + band * 0.3) * uPar.x;
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'sf-tower';
  return m;
}

const compiled = new WeakMap();           // template scene → CompiledModel
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color(), _m4 = new THREE.Matrix4(), _m3 = new THREE.Matrix3();

class CompiledModel {
  constructor(template) {
    template.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(template.matrixWorld).invert();
    this.nodes = []; this.bones = []; this.meshes = []; this.geos = new Map();
    const walk = (o, parent, bone, lo, hi, glow) => {
      const u = o.userData || {};
      if (u.lv_min != null) lo = Math.max(lo, u.lv_min); if (u.lv_max != null) hi = Math.min(hi, u.lv_max);
      if (u.glow) glow = u.glow;
      const moves = o === template || o.name === 'turret' || o.name.startsWith('rig_') || !!(u.spin || u.bob || u.recoil || u.pulse);   // rig_*: driven by layer code (the Watcher's eye)
      const i = this.nodes.length, n = { o, parent, bone: -1, keep: moves || o.name.startsWith('muzzle') }; this.nodes.push(n);
      if (moves) { n.bone = bone = this.bones.length; this.bones.push(i); }
      if (o.isMesh && o.geometry?.attributes?.position) this.meshes.push({ o, bone, lo, hi, glow, rel: new THREE.Matrix4().multiplyMatrices(rootInv, o.matrixWorld) });
      for (const c of o.children) walk(c, i, bone, lo, hi, glow);
    };
    walk(template, -1, 0, 1, 6, 0);              // levels 1–5, 6 = the Paragon form
    // a model without Paragon parts of its own shows its level-5 form at level 6 (the renderer adds the apotheosis)
    this.has6 = this.meshes.some((m) => m.lo >= 6);
    for (let i = this.nodes.length - 1; i > 0; i--) if (this.nodes[i].keep) this.nodes[this.nodes[i].parent].keep = true;   // a kept node needs its whole chain of parents
    this.inverses = this.bones.map((i) => new THREE.Matrix4().multiplyMatrices(rootInv, this.nodes[i].o.matrixWorld).invert());
  }

  /** Skeleton of one tower: plain Object3Ds mirroring the animated nodes (and the muzzles) of the template. */
  instance() {
    const made = new Array(this.nodes.length), bones = [];
    this.nodes.forEach((n, i) => {
      if (!n.keep) return;
      const o = new THREE.Object3D(); o.name = n.o.name; o.userData = n.o.userData; o.position.copy(n.o.position); o.quaternion.copy(n.o.quaternion); o.scale.copy(n.o.scale);
      made[i] = o; if (n.parent >= 0) made[n.parent].add(o); if (n.bone >= 0) bones[n.bone] = o;
    });
    return { root: made[0], bones };
  }

  /** Merged geometry of everything visible at `level` (cached; identical levels share one). Call release() when done with it. */
  acquire(level) {
    if (level > 5 && !this.has6) level = 5;
    let sig = ''; for (let i = 0; i < this.meshes.length; i++) { const m = this.meshes[i]; if (level >= m.lo && level <= m.hi) sig += i + ','; }
    let g = this.geos.get(sig);
    if (!g) { g = this.build(level); g.userData.sig = sig; g.userData.refs = 0; this.geos.set(sig, g); }
    g.userData.refs++; return g;
  }
  release(g) { if (g && --g.userData.refs <= 0) { this.geos.delete(g.userData.sig); g.dispose(); } }

  build(level) {
    if (level > 5 && !this.has6) level = 5;
    const list = this.meshes.filter((m) => level >= m.lo && level <= m.hi);
    let nv = 0, ni = 0; for (const m of list) { const g = m.o.geometry; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
    const pos = new Float32Array(nv * 3), nor = new Int8Array(nv * 4), colr = new Uint16Array(nv * 4), pbr = new Uint8Array(nv * 4), si = new Uint8Array(nv * 4), sw = new Uint8Array(nv * 4);
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let v0 = 0, i0 = 0, top = 0;
    for (const m of list) {
      const g = m.o.geometry, P = g.attributes.position, N = g.attributes.normal, C = g.attributes.color, mat = Array.isArray(m.o.material) ? m.o.material[0] : m.o.material;
      const base = mat?.color || _c.set(0xffffff), rough = mat?.roughness ?? 1, metal = mat?.metalness ?? 0;
      // sfkit materials emit their own base colour; keep only the strength
      const em = mat?.emissive ? Math.max(mat.emissive.r, mat.emissive.g, mat.emissive.b) * (mat.emissiveIntensity ?? 1) / Math.max(0.02, Math.max(base.r, base.g, base.b)) : 0;
      const br = base.r, bg = base.g, bb = base.b, flip = m.rel.determinant() < 0; _m3.getNormalMatrix(m.rel);
      const q = [Math.round(Math.min(1, rough) * 255), Math.round(Math.min(1, metal) * 255), Math.round(Math.min(1, em / EM_SCALE) * 255), Math.round(Math.min(1, (em > 0 ? m.glow : 0) / GLOW_SCALE) * 255)];
      for (let i = 0, n = P.count; i < n; i++) {
        const o3 = (v0 + i) * 3, o4 = (v0 + i) * 4;
        _v.fromBufferAttribute(P, i).applyMatrix4(m.rel); pos[o3] = _v.x; pos[o3 + 1] = _v.y; pos[o3 + 2] = _v.z; if (_v.y > top) top = _v.y;
        if (N) { _n.fromBufferAttribute(N, i).applyMatrix3(_m3).normalize(); nor[o4] = Math.round(_n.x * 127); nor[o4 + 1] = Math.round(_n.y * 127); nor[o4 + 2] = Math.round(_n.z * 127); } else nor[o4 + 1] = 127;
        let r = br, gg = bg, b = bb; if (C) { r *= C.getX(i); gg *= C.getY(i); b *= C.getZ(i); }
        colr[o4] = Math.round(Math.min(1, r) * 65535); colr[o4 + 1] = Math.round(Math.min(1, gg) * 65535); colr[o4 + 2] = Math.round(Math.min(1, b) * 65535); colr[o4 + 3] = 65535;
        pbr[o4] = q[0]; pbr[o4 + 1] = q[1]; pbr[o4 + 2] = q[2]; pbr[o4 + 3] = q[3];
        si[o4] = m.bone; sw[o4] = 255;
      }
      const I = g.index, n = I ? I.count : P.count;
      for (let i = 0; i < n; i += 3) {
        const a = I ? I.getX(i) : i, b = I ? I.getX(i + 1) : i + 1, c = I ? I.getX(i + 2) : i + 2;
        idx[i0 + i] = v0 + a; idx[i0 + i + 1] = v0 + (flip ? c : b); idx[i0 + i + 2] = v0 + (flip ? b : c);
      }
      v0 += P.count; i0 += n;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    geo.setAttribute('color', new THREE.BufferAttribute(colr, 4, true)); geo.setAttribute('aPbr', new THREE.BufferAttribute(pbr, 4, true));
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4, true));
    geo.setIndex(new THREE.BufferAttribute(idx, 1)); geo.userData.top = top || 2.4; geo.userData.tris = ni / 3;
    return geo;
  }
}

// ───────────────────────── overlays ─────────────────────────
const iconCache = new Map();
function iconTexture(emoji) {
  let t = iconCache.get(emoji);
  if (!t) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    g.font = '96px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(emoji, 64, 70);
    t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; iconCache.set(emoji, t);
  }
  return t;
}

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];
const LEVEL_COLORS = ['', '#9ca3af', '#6ee7a0', '#5cc8ff', '#c9a0ff', '#ffc940', '#fff1b8'];
export const PARAGON_GOLD = '#ffd35a';
/** Badge text of a tower: hero level, Paragon degree ("◆47"), or the roman rank II–V (rank I has no plate). */
export function badgeLabel(t) { return t.hero ? String(t.level) : t.paragon > 0 ? '◆' + Math.round(t.paragon) : (t.vis || 1) > 1 ? ROMAN[Math.min(5, t.vis)] : ''; }
const CELL_W = 96, CELL_H = 64, COLS = 8, ROWS = 16;     // badge atlas: 128 cells — level × stars combinations, hero levels and Paragon degrees
const BADGE_W = 30, BADGE_H = 20;                         // world units of one cell

/**
 * Level badges for every tower in one draw call: an instanced billboard batch over a small canvas atlas.
 * A badge is a rank plate — dark pill, level-coloured rim and numeral — with veteran stars above it. It is
 * drawn at a fixed world size, so it stays the same few pixels wherever the tower stands.
 */
class Badges {
  constructor(ctx, cap = 160) {
    this.cap = cap; this.n = 0; this.cells = new Map();
    const c = this.canvas = document.createElement('canvas'); c.width = CELL_W * COLS; c.height = CELL_H * ROWS; this.g = c.getContext('2d');
    this.tex = new THREE.CanvasTexture(c); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.generateMipmaps = false; this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.data = new Float32Array(cap * 4);
    const plane = new THREE.PlaneGeometry(1, 1), geo = this.geo = new THREE.InstancedBufferGeometry(); geo.setIndex(plane.index); geo.setAttribute('position', plane.attributes.position); geo.setAttribute('uv', plane.attributes.uv);
    this.attr = new THREE.InstancedBufferAttribute(this.data, 4); this.attr.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aB', this.attr); geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false, uniforms: { map: { value: this.tex }, uEye: EYE },
      vertexShader: `attribute vec4 aB; uniform float uEye; varying vec2 vUv; varying float vA;
        void main(){ vec4 mv = viewMatrix * vec4(aB.xyz, 1.0); float k = mix(1.0, clamp(-mv.z / 800.0, 0.12, 1.0), uEye);   // Walk mode: screen-constant plates
          mv.xy += (position.xy * vec2(${BADGE_W.toFixed(1)}, ${BADGE_H.toFixed(1)}) + vec2(0.0, ${(BADGE_H / 2).toFixed(1)})) * k - vec2(0.0, ${(BADGE_H / 2).toFixed(1)}); vA = mix(1.0, smoothstep(40.0, 80.0, -mv.z), uEye);
          gl_Position = projectionMatrix * mv; float cx = mod(aB.w, ${COLS}.0), cy = floor(aB.w / ${COLS}.0);
          vUv = (vec2(cx, ${ROWS - 1}.0 - cy) + uv) / vec2(${COLS}.0, ${ROWS}.0); }`,
      fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying float vA;
        void main(){ vec4 t = texture2D(map, vUv); t.a *= vA; if (t.a < 0.02) discard; gl_FragColor = t;
          #include <colorspace_fragment>
        }` });
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 12; this.mesh.visible = false; ctx.scene.add(this.mesh);
  }
  /** Atlas cell for a badge look (painted on first use). */
  cell(label, stars, color) {
    const key = label + '|' + stars + '|' + color; let i = this.cells.get(key);
    if (i == null) {
      if (this.cells.size >= COLS * ROWS) return 0;
      i = this.cells.size; this.cells.set(key, i);
      const g = this.g, x = (i % COLS) * CELL_W, y = Math.floor(i / COLS) * CELL_H, cx = x + CELL_W / 2;
      g.save(); g.beginPath(); g.rect(x, y, CELL_W, CELL_H); g.clip(); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      if (label && color === PARAGON_GOLD) paragonPlate(g, label, cx, y + CELL_H - 3, CELL_W - 6);
      else if (label) {
        g.font = '900 30px system-ui, "Segoe UI", Roboto, sans-serif';
        const w = Math.max(40, Math.min(CELL_W - 8, g.measureText(label).width + 24)), h = 34, top = y + CELL_H - h - 3;
        g.fillStyle = 'rgba(10,13,24,.9)'; g.strokeStyle = color; g.lineWidth = 4;
        g.beginPath(); g.roundRect(cx - w / 2, top, w, h, 11); g.fill(); g.stroke();
        g.fillStyle = color; g.fillText(label, cx, top + h / 2 + 2);
      }
      if (stars) { g.font = '900 24px system-ui, sans-serif'; const s = '★'.repeat(stars), sy = label ? y + 13 : y + CELL_H - 18; g.strokeStyle = 'rgba(10,13,24,.9)'; g.lineWidth = 5; g.strokeText(s, cx, sy); g.fillStyle = '#ffd54f'; g.fillText(s, cx, sy); }
      g.restore(); this.tex.needsUpdate = true;
    }
    return i;
  }
  begin() { this.n = 0; }
  /** Badge whose bottom edge sits at world (x, y, z). */
  push(x, y, z, cell) { if (this.n >= this.cap) return; const o = this.n++ * 4, d = this.data; d[o] = x; d[o + 1] = y + BADGE_H / 2; d[o + 2] = z; d[o + 3] = cell; }
  end() { this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0; if (this.n) { this.attr.clearUpdateRanges(); this.attr.addUpdateRange(0, this.n * 4); this.attr.needsUpdate = true; } }
  dispose() { this.mesh.removeFromParent(); this.geo.dispose(); this.mat.dispose(); this.tex.dispose(); }
}

/**
 * Ground marker: a flat disc with a crisp bright line just inside its edge and a dark keyline around it, so it reads on
 * snow as well as on basalt. Used for range (faint fill) and, dashed and turning, for the selection ring.
 */
function markerMesh(fill, dashes) {
  const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, toneMapped: false, fog: false,
    uniforms: { uColor: { value: new THREE.Color(0xffffff) }, uR: { value: 100 }, uFill: { value: fill }, uDash: { value: dashes }, uLine: { value: 2.6 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uColor; uniform float uR, uFill, uDash, uLine; varying vec2 vUv;
      void main(){ float d = (1.0 - length(vUv)) * uR;                                   // world units in from the edge
        float line = smoothstep(0.0, 1.0, d - 1.6) * (1.0 - smoothstep(0.0, 1.0, d - 1.6 - uLine));
        float key = smoothstep(0.0, 1.2, d) * (1.0 - smoothstep(0.0, 1.6, d - 2.4 - uLine)) * 0.5;
        if (uDash > 0.0) { float s = smoothstep(0.12, 0.2, abs(fract(atan(vUv.y, vUv.x) / 6.2832 * uDash) - 0.5)); line *= s; key *= s; }
        float fillA = step(0.0, d) * uFill * (0.4 + 0.6 * smoothstep(uR * 0.45, 0.0, d));     // fill gathers towards the rim, the middle stays clear
        float lit = max(line * 0.92, fillA), a = max(lit, key); if (a < 0.004) discard;
        gl_FragColor = vec4(uColor * (line * 0.92 >= fillA ? lit / a : 0.5), a);       // keyline falls to black; the fill is a darker tint, so it shows on snow too                                     // where only the keyline covers, the colour falls to black
        #include <colorspace_fragment>
      }` });
  const m = new THREE.Mesh(MARKER_GEO, mat); m.renderOrder = 3; m.visible = false; return m;
}
const MARKER_GEO = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);

// ───────────────────────── one tower ─────────────────────────
/** Scene-graph wrapper for one tower (also used for the placement ghost and the model preview page). */
export class TowerView {
  constructor(ctx, defId, color, emoji) {
    this.ctx = ctx; this.defId = defId; this.color = color; this.emoji = emoji;
    this.group = new THREE.Group(); this.key = modelKey(defId);
    this.model = null; this.level = 0; this.yaw = 0; this.pop = 0; this.born = 0; this.top = 2.4;
    this.gated = []; this.spins = []; this.bobs = []; this.recoils = []; this.pulses = []; this.muzzles = []; this.turret = null; this.muzzleI = 0;
    this.setPlaceholder();
  }

  setPlaceholder() {
    const g = new THREE.Group(), M = this.ctx.M, col = new THREE.Color(this.color || '#888');
    const stone = new THREE.MeshStandardMaterial({ color: 0x8a8f98, roughness: 0.9 });
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1, 0.35, 8), stone); plinth.position.y = 0.175;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.62, 1.1, 8), new THREE.MeshStandardMaterial({ color: col, roughness: 0.6 })); post.position.y = 0.9;
    const icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(this.emoji || '❔'), depthWrite: false })); icon.scale.set(1.7, 1.7, 1); icon.position.y = 2.1;
    for (const m of [plinth, post]) { m.castShadow = true; m.receiveShadow = true; }
    g.add(plinth, post, icon); g.scale.setScalar(M); this.placeholder = g; this.group.add(g);
  }

  /** Swap in the real model once loaded. */
  tryLoad() {
    if (this.model || this.missing) return;
    const tpl = this.ctx.assets.peek(this.key);
    if (tpl === null) { this.missing = true; return; }
    if (!tpl) return;
    let cm = compiled.get(tpl); if (!cm) compiled.set(tpl, cm = new CompiledModel(tpl));
    this.cm = cm;
    this.group.remove(this.placeholder); this.placeholder.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); this.placeholder = null;
    const { root, bones } = cm.instance(); root.scale.multiplyScalar(this.ctx.M); this.model = root; this.group.add(root);
    this.mat = towerMaterial(); this.fx = this.mat.userData.uFx.value;
    const rigid = bones.length < 2, mesh = this.mesh = rigid ? new THREE.Mesh(EMPTY_GEO, this.mat) : new THREE.SkinnedMesh(EMPTY_GEO, this.mat);
    mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; root.add(mesh);
    if (!rigid) { root.updateMatrixWorld(true); mesh.bind(new THREE.Skeleton(bones, cm.inverses), IDENTITY); }
    root.traverse((o) => {
      const u = o.userData || {};
      if (o.name === 'turret') this.turret = o;
      if (o.name.startsWith('muzzle')) this.muzzles.push(o);
      if (u.lv_min != null || u.lv_max != null) this.gated.push(o);
      if (u.spin) this.spins.push({ o, v: u.spin, axis: (u.spin_axis || 'Z').toUpperCase() });
      if (u.bob) this.bobs.push({ o, amp: u.bob, sp: u.bob_speed || 1.6, y: o.position.y, ph: Math.random() * TAU });
      if (u.recoil) this.recoils.push({ o, d: u.recoil, x: o.position.x });
      if (u.pulse) this.pulses.push({ o, amp: u.pulse, s: o.scale.x, ph: Math.random() * TAU });
    });
    const lv = this.level; this.level = 0; this.setLevel(lv || 1, true);
    if (this.ghostOk !== undefined) { const ok = this.ghostOk; this.ghostOk = undefined; this.setGhost(ok); }
  }

  setLevel(level, silent) {
    if (level === this.level) return;
    if (!silent && this.level) this.pop = 1;
    this.level = level;
    for (const o of this.gated) { const u = o.userData; o.visible = (u.lv_min == null || level >= u.lv_min) && (u.lv_max == null || level <= u.lv_max); }
    if (this.mesh) {
      const old = this.geo; this.geo = this.cm.acquire(level); this.mesh.geometry = this.geo; this.cm.release(old);
      this.top = this.geo.userData.top; this.tris = this.geo.userData.tris;
    }
  }

  setGhost(ok) {
    const tint = ok ? 0x9dffb0 : 0xff6b6b;
    if (this.ghostOk === ok) return; this.ghostOk = ok;
    this.group.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.userData._ghost && o !== this.mesh) { o.material = o.material.clone(); }
      o.userData._ghost = true; o.castShadow = false;
      const m = o.material; m.transparent = true; m.opacity = 0.62; m.depthWrite = false; if (m.emissive) { m.emissive.setHex(tint); m.emissiveIntensity = 0.35; }
    });
  }

  /** s: { angle, recoil, aims, heat, frenzy, stun } */
  animate(dt, time, s) {
    this.tryLoad();
    this.born = Math.min(1, this.born + dt * 5);
    this.pop = Math.max(0, this.pop - dt * 2.8);
    const e = 1 - (1 - this.born) ** 3, sc = e * (1 + 0.28 * Math.sin(this.pop * Math.PI) * this.pop);
    this.group.scale.setScalar(Math.max(0.001, sc));
    if (this.turret && s.aims) {
      let d = -s.angle - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * 16); this.turret.rotation.y = this.yaw;
    }
    const rc = Math.max(0, s.recoil || 0), kick = rc * rc;
    for (const r of this.recoils) r.o.position.x = r.x - r.d * kick;
    const still = s.stun > 0 ? 0 : 1, fast = s.frenzy > 0 ? 2.2 : 1;
    for (const p of this.spins) { const a = p.v * dt * still * fast; if (p.axis === 'X') p.o.rotation.x += a; else if (p.axis === 'Y') p.o.rotation.z -= a; else p.o.rotation.y += a; }
    for (const b of this.bobs) b.o.position.y = b.y + Math.sin(time * b.sp + b.ph) * b.amp * still;
    for (const p of this.pulses) p.o.scale.setScalar(p.s * (1 + Math.sin(time * 2.4 + p.ph) * p.amp));
    if (this.fx) this.fx.set(Math.min(1.6, Math.max(rc, s.heat || 0) + (s.frenzy > 0 ? 0.6 : 0)) * GLOW_GAIN, s.stun > 0 ? 0.15 : 1);
  }

  dispose() {
    if (this.cm) this.cm.release(this.geo); this.geo = null;
    this.mesh?.skeleton?.dispose(); this.mat?.dispose();
    this.placeholder?.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    this.group.removeFromParent();
  }
}
const EMPTY_GEO = new THREE.BufferGeometry(), IDENTITY = new THREE.Matrix4();

function isShown(o) { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true; }

// ───────────────────────── the layer ─────────────────────────
export class TowerLayer {
  constructor(ctx) {
    this.ctx = ctx;
    /** World position an attack leaves this tower from (a visible "muzzle*" node, else near the top of the model). */
    ctx.muzzleOf = (t, out = new THREE.Vector3()) => {
      const v = this.views.get(t.id);
      if (v) {
        const ms = v.muzzles; let n = 0; for (let i = 0; i < ms.length; i++) if (isShown(ms[i])) n++;
        if (n) { let k = v.muzzleI++ % n; for (let i = 0; i < ms.length; i++) if (isShown(ms[i]) && k-- === 0) return ms[i].getWorldPosition(out); }
        return out.set(t.x, v.top * ctx.M * 0.8, t.y);
      }
      return out.set(t.x, 34, t.y);
    };
    this.views = new Map(); this.dying = []; this.root = new THREE.Group(); ctx.scene.add(this.root);
    this.summons = new SummonViews(ctx, this.root);
    /** World position of the eye of the summon nearest logical (x, y) (gaze beams leave from it), or null. */
    ctx.gazeFrom = (x, y, out) => this.summons.gazeFrom(x, y, out);
    /** Height (world units) of a tower's drawn model, for effects that sit on top of it (Paragon halo, ley lines). */
    ctx.towerTop = (t) => { const v = this.views.get(t.id); return v ? v.top * ctx.M * v.group.scale.x : 50; };
    this.badges = new Badges(ctx);
    this.range = markerMesh(0.1, 0); this.selRing = markerMesh(0, 10); this.selRing.material.uniforms.uLine.value = 3.2; this.root.add(this.range, this.selRing);
    // Sun Temple offering: the altar's reach (dashed gold) and a ring on every tower that may be offered — gold when
    // eligible, pulsing fire-red when ticked for sacrifice (ui.offering, see docs/handoff/v21-balance.md)
    this.altarRing = markerMesh(0.05, 24); this.altarRing.material.uniforms.uColor.value.set(0xffc145); this.root.add(this.altarRing);
    this.offerRings = [];
    this.ghost = null;
    // night maps (cave, neon, abyss…): towers get a rim light, or basalt and iron vanish into the ground
    const th = THEMES?.[ctx.game?.map?.theme], g = th ? new THREE.Color(th.grass) : null, lum = g ? 0.2126 * g.r + 0.7152 * g.g + 0.0722 * g.b : 1;
    RIM.value = Math.max(0, Math.min(1, (0.09 - lum) / 0.07));
  }

  showRange(x, y, r, color) {
    const m = this.range, on = r < 2000; m.visible = on; if (!on) return;
    m.position.set(x, 1, y); m.scale.set(r, 1, r); m.material.uniforms.uR.value = r; m.material.uniforms.uColor.value.set(color);
  }

  update(dt, ui) {
    const { game: g, time } = this.ctx, seen = this.seen || (this.seen = new Set()); seen.clear();
    PTIME.value = time;
    EYE.value = this.ctx.view === 'explore' ? 1 : 0;
    this.badges.begin();
    for (const t of g.towers) {
      seen.add(t.id);
      let v = this.views.get(t.id);
      if (!v) {
        v = new TowerView(this.ctx, t.def.id, t.def.color, t.def.emoji); v.group.position.set(t.x, 0, t.y);
        if (t.fusion) v.big = 1.18;
        v.yaw = -t.angle; v.badge = { visible: true }; v.badgeKey = ''; this.views.set(t.id, v); this.root.add(v.group);
      }
      v.setLevel(t.vis || 1);
      const s = t.eff;
      const A = ANIM; A.angle = t.angle; A.recoil = t.recoil; A.aims = (AIMS.has(s.kind) && !s.radial) || (s.kind === 'aoe' && s.cone); A.heat = t.heat; A.frenzy = t.frenzyT; A.stun = t.stun;
      v.animate(dt, time + t.id, A);
      if (v.big) v.group.scale.multiplyScalar(v.big);
      // Paragon: a little larger, gilded edge light and a climbing band of light (strength grows with the degree)
      const par = t.paragon > 0 ? 0.55 + 0.45 * Math.min(1, t.paragon / 100) : 0;
      if (par) v.group.scale.multiplyScalar(1.12);
      if (v.mat) v.mat.userData.uPar.value.set(par, v.top);
      // rank plate above the model's real top (heroes show their level; roster towers II–V; Paragons their degree; level I needs no plate)
      if (v.badgeKey === '') { v.badgeKey = 'on'; v.badge.visible = true; }        // (the cinematic camera in index.js hides plates through these two fields)
      const bk = (t.hero ? 1000 + t.level : t.paragon > 0 ? 2000 + Math.round(t.paragon) : t.vis || 1) * 4 + Math.min(3, t.stars || 0);   // badge look, as a number: no strings per frame
      if (bk !== v.bkey) { v.bkey = bk; const label = badgeLabel(t); v.bcell = label || t.stars ? this.badges.cell(label, Math.min(3, t.stars || 0), t.hero ? '#80deea' : par ? PARAGON_GOLD : LEVEL_COLORS[Math.min(5, t.vis || 1)]) : -1; }
      if (v.badge.visible && v.bcell >= 0) this.badges.push(t.x, v.top * this.ctx.M * v.group.scale.x + 8, t.y, v.bcell);
      if (t.frenzyT > 0) this.frenzyRing(v, time); else if (v.frenzy) v.frenzy.visible = false;
    }
    // towers offered to the Sun God Temple are not dropped at once: they burn away into gold light over ~1.3 s
    const q = g.fx; let sac = null;
    if (q) for (let i = 0; i < q.length; i++) if (q[i].type === 'sacrifice') (sac || (sac = [])).push(q[i]);
    for (const [id, v] of this.views) if (!seen.has(id)) {
      this.views.delete(id);
      const p = v.group.position, ev = sac?.find((e) => (e.x - p.x) ** 2 + (e.y - p.z) ** 2 < 36);
      if (ev && v.mesh) { this.dying.push({ v, t: 0 }); v.badge.visible = false; } else v.dispose();
    }
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i], v = d.v; d.t += dt; const u = Math.min(1, d.t / 1.3);
      v.mat.userData.uDis.value = 0.04 + 0.96 * u * u * (3 - 2 * u); v.mesh.castShadow = u < 0.5;
      v.animate(dt, time, { angle: -v.yaw, recoil: 0, aims: false, heat: 1.2 });
      v.group.position.y = u * u * 12; if (v.big) v.group.scale.multiplyScalar(v.big);
      if (u >= 1) { v.dispose(); this.dying.splice(i, 1); }
    }
    this.badges.end();
    this.summons.update(dt, g);

    // selection + range
    this.range.visible = this.selRing.visible = false;
    const sel = ui?.selected;
    if (sel) {
      this.showRange(sel.x, sel.y, sel.eff.range, 0xffffff);
      const r = TOWER_R * 1.75, m = this.selRing; m.visible = true; m.position.set(sel.x, 1.4, sel.y); m.scale.set(r, 1, r); m.material.uniforms.uR.value = r; m.rotation.y = time * 0.9;
    }
    // Sun Temple offering selection
    this.altarRing.visible = false; let oi = 0;
    const off = ui?.offering, asc = ui?.ascension;
    if (asc?.tower) {               // Paragon ascension: gold rings on every tower that may be sacrificed, fire-red on the chosen (anywhere on the map: no reach ring)
      for (const c of asc.candidates || []) {
        let m = this.offerRings[oi];
        if (!m) { m = markerMesh(0, 0); m.material.uniforms.uLine.value = 3; this.offerRings.push(m); this.root.add(m); }
        const chosen = asc.chosen?.includes(c), r = TOWER_R * (chosen ? 1.5 + 0.12 * Math.sin(time * 7) : 1.45);
        m.visible = true; m.position.set(c.x, 1.3, c.y); m.scale.set(r, 1, r); m.material.uniforms.uR.value = r;
        m.material.uniforms.uColor.value.set(chosen ? 0xff3d2e : 0xffd166); oi++;
      }
    }
    if (off?.temple) {
      const a = this.altarRing; a.visible = true; a.position.set(off.temple.x, 1.1, off.temple.y); a.scale.set(off.r, 1, off.r); a.material.uniforms.uR.value = off.r; a.rotation.y = -time * 0.25;
      for (const c of off.candidates || []) {
        let m = this.offerRings[oi];
        if (!m) { m = markerMesh(0, 0); m.material.uniforms.uLine.value = 3; this.offerRings.push(m); this.root.add(m); }
        const chosen = off.chosen?.includes(c), r = TOWER_R * (chosen ? 1.5 + 0.12 * Math.sin(time * 7) : 1.45);
        m.visible = true; m.position.set(c.x, 1.3, c.y); m.scale.set(r, 1, r); m.material.uniforms.uR.value = r;
        m.material.uniforms.uColor.value.set(chosen ? 0xff3d2e : 0xffd166); oi++;
      }
    }
    for (; oi < this.offerRings.length; oi++) this.offerRings[oi].visible = false;
    // placement ghost
    const gh = ui?.ghost;
    if (gh) {
      if (!this.ghost || this.ghost.defId !== gh.id) {
        if (this.ghost) this.ghost.dispose();
        const hero = gh.id?.startsWith('hero:'), def = hero ? HERO_MAP[gh.id.slice(5)] : TOWER_MAP[gh.id];
        this.ghost = new TowerView(this.ctx, gh.id || 'ghost', def?.color, gh.emoji); this.ghost.born = 1; this.root.add(this.ghost.group);
      }
      const v = this.ghost; v.group.visible = true; v.group.position.set(gh.x, 0, gh.y);
      v.setLevel(1, true); v.animate(dt, time, { angle: 0, recoil: 0, aims: false });
      v.setGhost(gh.ok);
      this.showRange(gh.x, gh.y, gh.range, gh.ok ? 0x86efac : 0xf87171);
    } else if (this.ghost) this.ghost.group.visible = false;
  }

  /** Red halo bobbing round a tower in a frenzy (rare, so the mesh is made on demand). */
  frenzyRing(v, time) {
    if (!v.frenzy) { v.frenzy = new THREE.Mesh(FRENZY_GEO, FRENZY_MAT); v.group.add(v.frenzy); }
    v.frenzy.visible = true; v.frenzy.position.y = 6 + Math.sin(time * 9) * 3;
  }

  /** Draw calls and triangles the towers submit to the colour pass right now. */
  stats() {
    let calls = 0, tris = 0;
    for (const v of this.views.values()) { if (v.mesh) { calls++; tris += v.tris || 0; } else calls += 3; if (v.frenzy?.visible) calls++; }
    const sm = this.summons.stats(); calls += sm.calls; tris += sm.tris;
    if (this.badges.mesh.visible) calls++; if (this.range.visible) calls++; if (this.selRing.visible) calls++;
    return { calls, tris: Math.round(tris), towers: this.views.size };
  }

  dispose() {
    for (const v of this.views.values()) v.dispose(); this.views.clear(); this.ghost?.dispose();
    for (const d of this.dying) d.v.dispose(); this.dying.length = 0; this.summons.dispose();
    this.badges.dispose(); for (const m of [this.range, this.selRing, this.altarRing, ...this.offerRings]) { m.material.dispose(); }
    this.ctx.scene.remove(this.root);
  }
}
const ANIM = { angle: 0, recoil: 0, aims: false, heat: 0, frenzy: 0, stun: 0 };     // reused every frame for every tower (no allocation)
const FRENZY_GEO = new THREE.TorusGeometry(TOWER_R * 1.25, 1.4, 6, 40).rotateX(Math.PI / 2), FRENZY_MAT = new THREE.MeshBasicMaterial({ color: 0xff5252, transparent: true, opacity: 0.85 });
