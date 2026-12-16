/**
 * explore/sky.js — the sky dome, for every camera that can see a horizon (Walk mode, the tilted gameplay camera,
 * the title screen's film shot).
 *
 * The board camera never sees a horizon, so the environment has no sky of its own: the terrain ring dissolves into
 * the theme's haze colour. This dome is one mesh drawn first, without depth, centred on the camera:
 *   · haze exactly at and below the horizon, up to the elevation of the far ridges, so the terrain's outer edge melts
 *     into it (it shares the EnvLayer's haze colour instance, so it follows the weather); the tilted view adds smooth
 *     far country and two ranges of distant hills, lighter and bluer with distance;
 *   · the theme's horizon and zenith colours above, tinted by the time of day the sun's elevation implies (dawn / dusk
 *     warm the horizon, a high sun clears it); dark themes are night: a deep zenith with stars;
 *   · a sun disc and glow placed along the EnvLayer's sun direction, so the light on the towers comes from it;
 *   · two layers of drifting clouds (procedural value noise, no textures): a broken cumulus deck lit from the sun's
 *     side with shaded bellies, and thin high streaks; both thin out towards the horizon into the haze.
 * Cost: one sphere, one fragment shader of ~6 noise octaves where sky is visible (3 in low quality); no textures.
 */
import * as THREE from 'three';

const _t = new THREE.Vector3();

const FRAG = /* glsl */`
  uniform vec3 uHaze, uTop, uHor, uSun, uSunC, uCloud, uShade, uLand; uniform float uDark, uTime, uCover, uDim, uLandOn, uEdge, uSpan; uniform vec2 uBand; varying vec3 vD;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < OCT; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
  void main() {
    vec3 d = normalize(vD);
    float up = max(d.y, 0.0);
    vec3 sky = mix(uHor, uTop, pow(smoothstep(0.0, uSpan, up), 0.7));   // pale horizon → the theme's blue by the top of the frame (or 25°)
    float s = max(dot(d, uSun), 0.0);
    // sun: a soft-edged disc, a tight glow and a wide warm halo (none at night)
    float day = 1.0 - uDark;
    sky += uSunC * (smoothstep(0.9993, 0.9997, s) * 7.0 + pow(s, 280.0) * 1.2 + pow(s, 12.0) * 0.28) * day;
    // stars at night: sparse cells, each lit by a hash, twinkling slowly
    if (uDark > 0.5 && d.y > 0.0) { vec2 c = d.xz / (d.y + 0.35) * 160.0; vec2 ci = floor(c); float h = hash(ci);
      float st = step(0.985, h) * smoothstep(0.42, 0.0, length(fract(c) - 0.5)) * (0.6 + 0.4 * sin(uTime * (1.0 + 3.0 * h) + h * 40.0));
      sky += vec3(0.85, 0.9, 1.0) * st * smoothstep(0.04, 0.25, d.y) * 1.4; }
    // clouds: project the view ray onto a cloud deck; low layer = puffy cumulus, high layer = thin streaks
    if (d.y > 0.0) {
      vec2 p = d.xz / (d.y + 0.06);
      vec2 w = vec2(uTime * 0.006, uTime * 0.0025);
      float n = fbm(p * 1.6 + w);
      float cov = smoothstep(0.66 - 0.45 * uCover, 0.8 - 0.35 * uCover, n);   // fbm of value noise sits around 0.48 ± 0.11
      float thick = fbm(p * 3.1 + w * 1.7 + 4.0);
      float lit = clamp(0.55 + 0.6 * dot(normalize(vec3(d.x, 0.0, d.z) + 1e-4), normalize(vec3(uSun.x, 0.0, uSun.z) + 1e-4)) * 0.5 + pow(s, 6.0) * 0.6, 0.0, 1.3);
      vec3 cc = mix(uShade, uCloud, clamp(lit * (0.55 + 0.6 * thick), 0.0, 1.2));
      float fade = smoothstep(0.0, 0.12, d.y);
      sky = mix(sky, cc, cov * fade * 0.92);
      float hi = smoothstep(0.62, 0.9, fbm(vec2(p.x * 0.7, p.y * 2.6) * 0.8 - w * 1.8 + 9.0));
      sky = mix(sky, uCloud * 1.05, hi * 0.35 * fade * (1.0 - cov));
    }
    vec3 c = mix(uHaze, sky * uDim, smoothstep(uBand.x, uBand.y, up));    // pure haze up to the far ridges' elevation
    // a raised camera (tilted view) sees past the terrain ring's edge. Fill it the way a painted backdrop does:
    // smooth country that pales into the haze, and two ranges of distant hills along the horizon, the farther one
    // lighter and bluer (aerial perspective). No texture noise on the land: at this distance it only reads as smudges.
    if (uLandOn > 0.0) {
      float az = atan(d.z, d.x);
      float r1 = 0.010 + 0.034 * fbm(vec2(az * 2.2, 7.3)) * smoothstep(0.15, 0.7, fbm(vec2(az * 0.9, 2.1)) + 0.25);   // far range
      float r2 = 0.002 + 0.026 * fbm(vec2(az * 3.6 + 40.0, 1.7)) - 0.006;                                              // nearer, lower range
      vec3 hor = mix(uHor, uHaze, 0.5) * uDim;
      vec3 farHill = mix(mix(uLand, uTop, 0.35), hor, 0.62);
      vec3 nearHill = mix(uLand * 0.82, hor, 0.38);
      if (d.y < r1) c = mix(c, farHill, uLandOn * smoothstep(r1, r1 - 0.0025, d.y));
      if (d.y < r2) c = mix(c, nearHill, uLandOn * smoothstep(r2, r2 - 0.0025, d.y));
      if (d.y < 0.0) {
        vec3 land = mix(uLand, nearHill, smoothstep(uEdge * 0.6, 0.0, d.y));                    // the ground pales and cools with distance
        c = mix(c, mix(land, hor, 0.25 * smoothstep(uEdge, 0.0, d.y)), uLandOn * smoothstep(0.0, -0.004, d.y - min(r2, 0.0)));
      }
    }
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class Sky {
  constructor(ctx, { haze, env, sunDir }) {
    const col = (h) => new THREE.Color(h), sun = (sunDir || new THREE.Vector3(-0.5, 1, 0.4)).clone().normalize();
    // time of day from the sun's elevation: low sun = dawn / dusk (warm, hazy horizon), high = midday
    const elev = Math.asin(Math.max(-1, Math.min(1, sun.y))), low = 1 - Math.max(0, Math.min(1, (elev - 0.45) / 0.5));
    const dark = env.dark ? 1 : 0, top = col(env.sky[0]), hor = col(env.sky[1]).lerp(haze, 0.2);
    if (!dark) hor.lerp(col(env.sun?.color || '#fff0d0'), 0.18 * low);
    if (dark) { top.lerp(haze, 0.5).multiplyScalar(0.55); hor.lerp(haze, 0.4); }
    this.land0 = col(env.sky[2] || env.haze).multiplyScalar(1.6); this.landK = 0.8;   // ×1.6: the unlit dome must match sunlit terrain
    this.ridge = Math.max(120, Math.min(290, Math.max(env.terrain?.north || 0, env.terrain?.side || 0)));
    this.tod = dark ? 'night' : low > 0.55 ? (sun.x < 0 ? 'dawn' : 'dusk') : 'day';
    const cloud = dark ? col('#8c90b0').multiplyScalar(0.5) : col('#ffffff').lerp(col(env.sun?.color || '#fff'), 0.25 + 0.3 * low);
    const shade = dark ? col('#20222e') : col(env.sky[0]).lerp(col('#7d8596'), 0.55).lerp(haze, 0.25);
    this.uniforms = {
      uHaze: { value: haze }, uTop: { value: top }, uHor: { value: hor }, uSun: { value: sun },
      uSunC: { value: col(env.sun?.color || '#fff0d0') }, uDark: { value: dark }, uTime: { value: 0 }, uDim: { value: 1 },
      uCloud: { value: cloud }, uShade: { value: shade }, uCover: { value: (this.cover0 = dark ? 0.32 : env.clouds ?? 0.42) },
      // uBand: the terrain ring ends ~1000 units out; set per frame from the camera height (update)
      uBand: { value: new THREE.Vector2() },
      uLand: { value: new THREE.Color() }, uLandOn: { value: 0 }, uEdge: { value: -0.2 }, uSpan: { value: 0.42 },
    };
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, defines: { OCT: ctx.low ? 3 : 5 },
      vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: FRAG });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), mat);
    this.mesh.renderOrder = -100; this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.name = 'sky';
    ctx.scene.add(this.mesh);
  }
  /** Follow the camera; `dim` (0..1+) is the weather's light level; storms also close the cloud deck. */
  /** Tilted view: draw far land below the horizon (on), from the ring's edge at elevation `edge` (d.y < 0), hazed `k`. */
  setLand(on, edge = -0.2, k = 0.8) { const u = this.uniforms; u.uLandOn.value = on ? 1 : 0; u.uEdge.value = Math.min(-0.005, edge); this.landK = k; }
  update(camera, dim = 1, time = 0, storm = 0) {
    if (this.uniforms.uLandOn.value) this.uniforms.uLand.value.copy(this.land0).multiplyScalar(Math.min(1.1, dim)).lerp(this.uniforms.uHaze.value, Math.min(0.35, this.landK));   // the shader pales it with distance itself
    this.mesh.position.copy(camera.position);
    // how high the frame reaches above the horizon: a raised camera only sees a slice of sky, which must still run
    // from a pale horizon to a real blue, not stay horizon-white
    _t.set(0, 1, 0.5).unproject(camera).sub(camera.position).normalize();
    this.uniforms.uSpan.value = Math.max(0.1, Math.min(0.42, _t.y * 1.15));
    // haze band: up to the elevation the far ridges have as seen from this camera (high above the field they sit
    // below the horizon, so the band shrinks to a thin horizon haze and the sky opens up)
    const e = (this.ridge - camera.position.y) / 900 + 0.03, lo = Math.max(-0.02, 0.4 * e);
    this.uniforms.uBand.value.set(lo, Math.max(lo + 0.06, 1.5 * e));
    const u = this.uniforms; u.uDim.value = Math.min(1.1, dim); u.uTime.value = time;
    u.uCover.value += (Math.min(0.95, this.cover0 + storm * 0.5) - u.uCover.value) * 0.02;
  }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
