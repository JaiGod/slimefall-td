/**
 * env/weather.js — things in the air: precipitation, fog bank, cloud shadows and the theme's ambient motes.
 *
 * ParticleField is one instanced quad per particle, animated entirely in the vertex shader from uTime (positions
 * wrap inside a box over the field), so a field costs one draw call and no CPU per frame. Rain is drawn as streaks
 * along its fall direction, everything else as soft discs that face the camera.
 */
import * as THREE from 'three';
import { W, H } from '../../../config.js';
import { col } from './util.js';

const VERT = /* glsl */`
  attribute vec4 aSeed; uniform float uTime, uSize, uLen, uSway, uTwinkle; uniform vec3 uVel, uMin, uBox;
  varying vec2 vUv; varying float vA, vMix;
  void main() {
    vec3 p = aSeed.xyz * uBox + uVel * uTime * (0.7 + 0.6 * aSeed.w);
    p.x += sin(uTime * 0.9 + aSeed.w * 40.0) * uSway; p.z += cos(uTime * 0.7 + aSeed.w * 31.0) * uSway; p.y += sin(uTime * 0.6 + aSeed.w * 17.0) * uSway * 0.35;
    p = mod(p, uBox) + uMin;
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    float s = uSize * (0.6 + 0.8 * fract(aSeed.w * 7.3));
    vec3 w = uLen > 0.0 ? p + right * position.x * s + normalize(uVel) * position.y * uLen : p + right * position.x * s + up * position.y * s;
    vUv = position.xy; vMix = step(0.5, fract(aSeed.w * 3.7));
    vA = mix(1.0, 0.5 + 0.5 * sin(uTime * (1.5 + aSeed.w * 2.5) + aSeed.w * 60.0), uTwinkle);
    vA *= smoothstep(0.0, 0.08, (p.y - uMin.y) / uBox.y) * smoothstep(1.0, 0.85, (p.y - uMin.y) / uBox.y);     // no popping at the wrap
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;
const FRAG = /* glsl */`
  uniform vec3 uColor, uColor2; uniform float uAlpha, uLen, uGain; varying vec2 vUv; varying float vA, vMix;
  void main() {
    float a = uLen > 0.0 ? (1.0 - abs(vUv.x)) * (1.0 - vUv.y * vUv.y) : smoothstep(1.0, 0.25, length(vUv));
    gl_FragColor = vec4(mix(uColor, uColor2, vMix) * uGain, a * vA * uAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class ParticleField {
  constructor(max, box, seed = 1) {
    const q = new THREE.InstancedBufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3)); q.setIndex([0, 1, 2, 2, 1, 3]);
    const s = new Float32Array(max * 4); let h = seed * 9301 + 49297;
    for (let i = 0; i < s.length; i++) { h = (h * 233280 + 49297) % 2147483647; s[i] = (h % 100000) / 100000; }
    q.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4)); q.instanceCount = max; this.max = max;
    this.u = { uTime: { value: 0 }, uSize: { value: 2 }, uLen: { value: 0 }, uSway: { value: 0 }, uTwinkle: { value: 0 }, uAlpha: { value: 0 }, uGain: { value: 1 },
      uVel: { value: new THREE.Vector3(0, -1, 0) }, uMin: { value: new THREE.Vector3(...box.min) }, uBox: { value: new THREE.Vector3(...box.size) }, uColor: { value: new THREE.Color() }, uColor2: { value: new THREE.Color() } };
    this.mesh = new THREE.Mesh(q, new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6; this.mesh.visible = false;
  }
  /** Reconfigure in place (no allocations). */
  set(p) {
    const u = this.u; u.uSize.value = p.size; u.uLen.value = p.len || 0; u.uSway.value = p.sway || 0; u.uTwinkle.value = p.twinkle || 0; u.uGain.value = p.gain || 1;
    u.uVel.value.set(p.vx || 0, p.vy, p.vz || 0); u.uColor.value.set(p.color); u.uColor2.value.set(p.color2 || p.color);
    this.mesh.material.blending = p.add ? THREE.AdditiveBlending : THREE.NormalBlending; this.mesh.geometry.instanceCount = Math.min(this.max, p.n || this.max);
  }
}

const PRECIP = {
  rain: { size: 1.1, len: 26, vx: -150, vy: -1050, color: '#d4e2f8', alpha: 0.3 },
  storm: { size: 1.2, len: 36, vx: -330, vy: -1250, color: '#d4e2f8', alpha: 0.4 },
  snow: { size: 2.5, vx: -22, vy: -62, sway: 14, color: '#f4f8ff', alpha: 0.8 },   // small and slightly soft: on night maps full-size white flakes read as noise over the fight
};
// ambient mote presets by kind (theme supplies colour, count, size, rise, drift)
const MOTE = {
  pollen: { sway: 16, alpha: 0.2 }, dust: { sway: 10, alpha: 0.28 }, snowdust: { sway: 20, alpha: 0.7 }, leaves: { sway: 26, alpha: 0.9 }, sprinkles: { sway: 14, alpha: 0.8 },
  spores: { sway: 12, alpha: 0.85, add: 1, twinkle: 0.6 }, fireflies: { sway: 24, alpha: 1, add: 1, twinkle: 1 }, embers: { sway: 12, alpha: 0.95, add: 1, twinkle: 0.5 }, bits: { sway: 2, alpha: 0.9, add: 1, twinkle: 0.8 },
};

export class Weather {
  constructor({ ctx, env, root, noiseTex }) {
    this.ctx = ctx; this.env = env; const low = ctx.low;
    const box = { min: [-160, 0, -160], size: [W + 320, 460, H + 320] };
    this.precip = new ParticleField(low ? 200 : 700, box, 3); this.kind = null; this.pa = 0; root.add(this.precip.mesh);
    const m = env.motes;
    if (m) {
      const f = this.motes = new ParticleField(low ? Math.ceil(m.n * 0.35) : m.n, { min: [-60, 3, -60], size: [W + 120, 150, H + 120] }, 11), k = MOTE[m.kind] || MOTE.pollen;
      f.set({ size: m.size, vy: m.rise, vx: m.drift, vz: m.drift * 0.3, sway: k.sway, twinkle: k.twinkle, color: m.color, color2: m.color2, add: k.add, gain: m.glow ? 0.7 + m.glow * 0.35 : 1 });
      f.u.uAlpha.value = this.moteA = k.alpha; f.mesh.visible = true; root.add(f.mesh);
    }
    // fog bank: two drifting sheets of cloud at knee and shoulder height of a tower, so tall things rise out of it
    this.fog = []; this.owned = [];                      // cloned noise textures (each is its own GPU texture): disposed with the layer
    for (const [y, rep, a] of [[24, 2.1, 0.34], [64, 1.3, 0.24]]) {
      const t = noiseTex.clone(); t.needsUpdate = true; t.repeat.set(rep, rep * 0.7); this.owned.push(t);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W + 1100, H + 900).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: t, color: col(env.dark ? '#8f93b0' : '#e6e9f0'), transparent: true, opacity: 0, depthWrite: false }));
      mesh.position.set(W / 2, y, H / 2); mesh.renderOrder = 5; mesh.visible = false; mesh.userData.a = a; root.add(mesh); this.fog.push(mesh);
      if (low) break;
    }
    // cloud shadows sliding over the ground on open-air maps
    if (env.cloud && !low) {
      const t = noiseTex.clone(); t.needsUpdate = true; t.repeat.set(1.1, 0.8); this.owned.push(t);
      // the sheet lies just above the field (y 0.7); out in the land the terrain rises over it, except along the flat
      // road corridors where the roads leave the field — there it showed as two dark smudges from a raised camera.
      // Fade it out (vertex alpha) beyond the field's edge so cloud shadows stay on the field and its border.
      const pg = new THREE.PlaneGeometry(W + 1400, H + 1200, 36, 30).rotateX(-Math.PI / 2), pp = pg.attributes.position, ca = new Float32Array(pp.count * 4);
      for (let i = 0; i < pp.count; i++) {
        const x = pp.getX(i) + W / 2, z = pp.getZ(i) + H / 2, dx = Math.max(0, -x, x - W), dz = Math.max(0, -z, z - H);
        ca[i * 4] = ca[i * 4 + 1] = ca[i * 4 + 2] = 1; ca[i * 4 + 3] = 1 - Math.min(1, Math.max(0, (Math.hypot(dx, dz) - 40) / 110));
      }
      pg.setAttribute('color', new THREE.BufferAttribute(ca, 4));
      const mesh = this.cloud = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ map: t, color: 0x0a1420, vertexColors: true, transparent: true, opacity: env.cloud, depthWrite: false }));
      mesh.position.set(W / 2, 0.7, H / 2); mesh.renderOrder = -4; root.add(mesh);
    }
  }

  dispose() { for (const t of this.owned) t.dispose(); this.owned.length = 0; }

  /** wx: eased weather weights { rain, snow, fog, storm, heat } owned by EnvLayer. */
  update(dt, t, wx, weather) {
    const want = PRECIP[weather] ? weather : null, p = this.precip;
    if (want !== this.kind && this.pa <= 0.01) { this.kind = want; if (want) p.set(PRECIP[want]); }
    const target = want === this.kind && want ? PRECIP[want].alpha : 0;
    this.pa += Math.sign(target - this.pa) * Math.min(Math.abs(target - this.pa), dt * 0.5);
    p.mesh.visible = this.pa > 0.01; p.u.uAlpha.value = this.pa; p.u.uTime.value = t;
    if (this.motes) { this.motes.u.uTime.value = t; this.motes.u.uAlpha.value = this.moteA * (1 - 0.7 * Math.max(wx.rain, wx.storm, wx.snow)); }
    for (let i = 0; i < this.fog.length; i++) {
      const f = this.fog[i]; f.visible = wx.fog > 0.01; f.material.opacity = wx.fog * f.userData.a;
      f.material.map.offset.set(t * (0.006 + i * 0.004), t * 0.003 * (i ? -1 : 1));
    }
    if (this.cloud) { this.cloud.material.map.offset.set(t * 0.009, t * 0.004); this.cloud.material.opacity = this.env.cloud * (1 - 0.8 * Math.max(wx.rain, wx.storm, wx.fog)); }
  }
}
