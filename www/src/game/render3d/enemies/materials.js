/**
 * render3d/enemies/materials.js — shaders shared by everything the enemy layer draws.
 *
 *  gelMaterial     MeshStandardMaterial with three additions, all driven by attributes so one draw call serves
 *                  every slime: a fresnel rim that lets the body colour glow at grazing angles (the cheap stand-in
 *                  for light scattering through jelly), a per-instance white flash (`aGlow`), and `aFix`, which
 *                  lets parts baked into the same geometry (eyes, gems) keep their own colour instead of the
 *                  instance tint (1 = fixed colour, 2 = fixed colour and self-lit).
 *  bubbleMaterial  energy shield shell: fresnel edge, a ripple band that sweeps over it when hit, and a break-up.
 *  spriteMaterial  instanced quads from one atlas: contact shadows, puddles, rings, health bars, motes.
 */
import * as THREE from 'three';

export function gelMaterial({ rim = 0.55, roughness = 0.22, metalness = 0, inner = 0.1, transparent = false, opacity = 1, side = THREE.FrontSide, vertexColors = true, color = 0xffffff, rimAdd = null } = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, vertexColors, transparent, opacity, side, depthWrite: !transparent });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGlow;\nattribute float aFix;\nvarying float vGlow;\nvarying float vFix;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n#ifdef USE_COLOR\n  vColor.rgb = mix(vColor.rgb, color.rgb, min(aFix, 1.0));\n#endif\n  vGlow = aGlow; vFix = aFix;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;\nvarying float vFix;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), vGlow * 0.85);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  {
    float ndv = saturate(dot(normalize(vViewPosition), normal));
    float body = 1.0 - step(0.5, vFix);
    // gel: light leaks out at the silhouette and a little from within
    totalEmissiveRadiance += diffuseColor.rgb * body * (pow(1.0 - ndv, 2.4) * ${rim.toFixed(3)} + ${inner.toFixed(3)});
    totalEmissiveRadiance += diffuseColor.rgb * max(vFix - 1.0, 0.0) * 1.6 + vec3(vGlow * 0.45);${rimAdd ? `
    totalEmissiveRadiance += vec3(${rimAdd.map((v) => v.toFixed(3)).join(',')}) * body * pow(1.0 - ndv, 2.0);` : ''}
  }`);
  };
  m.customProgramCacheKey = () => `gel|${rim}|${inner}|${rimAdd}`;
  return m;
}

export function bubbleMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.FrontSide, blending: THREE.NormalBlending,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#5fd7ff') }, uColor2: { value: new THREE.Color('#b14dff') } },
    vertexShader: `
      attribute vec4 aParams; // strength 0..1, ripple 0..1 (1 = just hit), break 0..1, hue (0 = energy cyan, 1 = void violet)
      varying vec3 vN; varying vec3 vV; varying vec3 vP; varying vec4 vS;
      void main() {
        vS = aParams; vP = position;
        vec3 p = position * (1.0 + aParams.z * 0.55);          // a broken shield balloons outwards as it fades
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * mat3(instanceMatrix) * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uTime; uniform vec3 uColor; uniform vec3 uColor2;
      varying vec3 vN; varying vec3 vV; varying vec3 vP; varying vec4 vS;
      void main() {
        vec3 base = mix(uColor, uColor2, vS.w);
        float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        // honeycomb-ish lattice from three sets of bands: reads as "energy field", not as glass
        vec3 q = vP * 7.0;
        float cell = smoothstep(0.82, 1.0, max(max(abs(sin(q.x + q.y)), abs(sin(q.y + q.z + 1.7))), abs(sin(q.z - q.x + 3.1))));
        float band = fract(vP.y * 0.5 + 0.5 - (1.0 - vS.y) * 1.2);    // ripple travels down from the crown
        float ripple = vS.y * smoothstep(0.0, 0.12, band) * smoothstep(0.3, 0.12, band);
        float a = (0.10 + fres * 0.75 + cell * 0.10 + ripple * 0.9) * (0.35 + 0.65 * vS.x);
        a *= 1.0 - vS.z;
        vec3 col = mix(base, vec3(1.0), ripple * 0.7 + fres * 0.25 + vS.z * 0.6);
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Atlas cells (4 × 2): 0 soft blob · 1 ring · 2 dashed ring · 3 plus · 4 speed streaks · 5 sparkle · 6 solid · 7 swirl */
export const CELL = { blob: 0, ring: 1, dash: 2, plus: 3, streak: 4, spark: 5, solid: 6, swirl: 7 };

function atlasTexture() {
  const S = 128, c = document.createElement('canvas'); c.width = S * 4; c.height = S * 2;
  const g = c.getContext('2d'), at = (i) => [(i % 4) * S + S / 2, Math.floor(i / 4) * S + S / 2];
  g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineCap = 'round';
  let [x, y] = at(0); let gr = g.createRadialGradient(x, y, 0, x, y, S / 2 - 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.55, 'rgba(255,255,255,.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(x - S / 2, y - S / 2, S, S); g.fillStyle = '#fff';
  [x, y] = at(1); g.lineWidth = 7; g.beginPath(); g.arc(x, y, 52, 0, 7); g.stroke();
  [x, y] = at(2); g.lineWidth = 6; g.setLineDash([14, 13]); g.beginPath(); g.arc(x, y, 52, 0, 7); g.stroke(); g.setLineDash([]);
  [x, y] = at(3); g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(x - 15, y - 42, 30, 84); g.fillRect(x - 42, y - 15, 84, 30); g.fillStyle = '#fff'; g.fillRect(x - 10, y - 37, 20, 74); g.fillRect(x - 37, y - 10, 74, 20);
  [x, y] = at(4); for (let i = -1; i <= 1; i++) { gr = g.createLinearGradient(x - 56, 0, x + 56, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,.95)'); g.strokeStyle = gr; g.lineWidth = 7; g.beginPath(); g.moveTo(x - 50 + Math.abs(i) * 22, y + i * 30); g.lineTo(x + 52, y + i * 30); g.stroke(); }
  g.strokeStyle = '#fff';
  [x, y] = at(5); g.beginPath(); for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, r = i % 2 ? 9 : 56; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.closePath(); g.fill();
  [x, y] = at(6); g.fillRect(x - S / 2, y - S / 2, S, S);
  [x, y] = at(7); // five spiral arms, each drawn as short strokes that thin and fade towards the rim
  for (let k = 0; k < 5; k++) for (let i = 0; i < 30; i++) {
    const t0 = i / 30, t1 = (i + 1.3) / 30, p = (t) => { const a = k * 1.2566 + t * 3.4, r = 6 + t * 52; return [x + Math.cos(a) * r, y + Math.sin(a) * r]; };
    g.globalAlpha = 0.95 * (1 - t0) ** 1.3; g.lineWidth = 11 - t0 * 7; g.beginPath(); g.moveTo(...p(t0)); g.lineTo(...p(t1)); g.stroke();
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
}

let atlas = null;
export function spriteMaterial({ depthTest = true, additive = false } = {}) {
  atlas = atlas || atlasTexture();
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: { map: { value: atlas } },
    vertexShader: `
      attribute vec4 aColor; attribute float aCell; varying vec2 vUv; varying vec4 vCol;
      void main() {
        float cx = mod(aCell, 4.0), cy = floor(aCell / 4.0);
        vec2 u = clamp(uv, 0.02, 0.98);
        vUv = vec2((cx + u.x) / 4.0, 1.0 - (cy + 1.0 - u.y) / 2.0); vCol = aColor;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D map; varying vec2 vUv; varying vec4 vCol;
      void main() {
        float a = texture2D(map, vUv).a * vCol.a; if (a < 0.01) discard;
        gl_FragColor = vec4(vCol.rgb, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export function disposeAtlas() { atlas?.dispose(); atlas = null; }
