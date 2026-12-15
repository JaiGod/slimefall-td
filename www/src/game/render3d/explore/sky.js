/**
 * explore/sky.js — a sky for eye level.
 *
 * The top-down camera never sees a horizon, so the environment has no sky: the terrain ring dissolves into the
 * theme's haze colour and a haze-coloured backdrop fills the rest. From the ground the player looks up, so Walk
 * mode adds a dome: haze exactly at and below the horizon (it meets the far terrain and the backdrop seamlessly,
 * and follows the weather because it shares the EnvLayer's haze colour instance), rising into the theme's sky
 * colour overhead, with a soft glow around the sun. Drawn first, without depth, centred on the camera.
 */
import * as THREE from 'three';

const FRAG = /* glsl */`
  uniform vec3 uHaze, uTop, uHor, uSun, uSunC; uniform float uDark; uniform vec2 uBand; varying vec3 vD;
  void main() {
    vec3 d = normalize(vD);
    float up = max(d.y, 0.0);
    // haze band hugging the horizon, then the theme's horizon tint, then its zenith colour
    vec3 sky = mix(uHor, uTop, pow(smoothstep(0.0, 1.0, up), 0.6));
    vec3 c = mix(uHaze, sky, smoothstep(uBand.x, uBand.y, up));      // pure haze up to the far ridges' elevation: their silhouette melts into it
    float s = max(dot(d, uSun), 0.0);
    c += uSunC * (pow(s, 900.0) * 6.0 + pow(s, 24.0) * 0.35) * (1.0 - uDark) * smoothstep(-0.02, 0.05, d.y);
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class Sky {
  constructor(ctx, { haze, env, sunDir }) {
    const col = (h) => new THREE.Color(h);
    this.uniforms = { uHaze: { value: haze }, uTop: { value: col(env.sky[0]) }, uHor: { value: col(env.sky[1]).lerp(haze, 0.35) }, uSun: { value: (sunDir || new THREE.Vector3(-0.5, 1, 0.4)).clone().normalize() },
      uSunC: { value: col(env.sun?.color || '#fff0d0') }, uDark: { value: env.dark ? 1 : 0 },
      // the terrain ring ends ~1000 units out; its highest ridges sit this far above the horizon seen from the field
      uBand: { value: new THREE.Vector2(0.4, 1.5).multiplyScalar(Math.max(0.12, Math.min(0.32, Math.max(env.terrain?.north || 0, env.terrain?.side || 0) / 900))) } };
    // night and cave themes: the zenith stays near the haze so the "sky" reads as darkness, not a coloured ceiling
    if (env.dark) this.uniforms.uTop.value.lerp(haze, 0.5);
    this.dim = this.uniforms.uTop.value.clone(); this.dimH = this.uniforms.uHor.value.clone();
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: FRAG });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), mat);
    this.mesh.renderOrder = -100; this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.name = 'explore:sky';
    ctx.scene.add(this.mesh);
  }
  /** Follow the camera; `dim` (0..1+) is the weather's light level, so storms darken the sky like they darken the land. */
  update(camera, dim = 1) {
    this.mesh.position.copy(camera.position);
    this.uniforms.uTop.value.copy(this.dim).multiplyScalar(Math.min(1.1, dim));
    this.uniforms.uHor.value.copy(this.dimH).multiplyScalar(Math.min(1.1, dim));
  }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
