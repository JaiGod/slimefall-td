/**
 * render3d/env.js — the world the game is played in.
 *
 * EnvLayer owns everything that is not a tower, a slime or an effect:
 *   ground     env/ground.js    painted field (roads exactly on game.paths) + bump + emissive layers
 *   terrain    env/terrain.js   land / sea / lava / cloud beyond the field, haze, backdrop
 *   scenery    env/props.js     Blender props instanced at game.decor (they block building) and scattered outside
 *   set pieces env/gates.js     spawn portals and the exit gate
 *   weather    env/weather.js   rain, snow, fog bank, heat, storm light, ambient motes
 *   lights                      one shadow-casting sun + hemisphere fill + a baked sky for reflections
 * Per-theme art direction lives in env/themes.js.
 *
 * Shared with the other layers through ctx.env (read-only for them):
 *   portals / gates   [{ x, y, a, d, pi }] where the set pieces stand (logical coords; a = travel direction)
 *   clip              per path { d0, d1 }: path distance of its portal and gate
 *   heightAt(x, z)    terrain height outside the field (0 inside)
 *   wx                { rain, snow, fog, heat, storm } current weather blend, 0..1 each
 *   grade             { dim, heat } read by post.js
 */
import * as THREE from 'three';
import { W, H } from '../../config.js';
import { THEMES } from '../../data/maps.js';
import { hashStr } from '../../util.js';
import { envOf } from './env/themes.js';
import { fieldEnds } from './env/layout.js';
import { paintGround } from './env/ground.js';
import { buildTerrain, buildAprons, buildLiquid, buildBelow, buildBackdrop } from './env/terrain.js';
import { cloudTexture, col } from './env/util.js';
import { Scenery } from './env/props.js';
import { Weather } from './env/weather.js';

export class EnvLayer {
  constructor(ctx) {
    this.ctx = ctx; const { scene, game, low, gl } = ctx;
    const th = this.th = THEMES[game.map.theme] || THEMES.meadow, env = this.env = envOf(game.map.theme);
    const seed = this.seed = hashStr('env:' + game.map.id);
    this.root = new THREE.Group(); this.root.name = 'env'; scene.add(this.root);
    this.owned = [];                                   // textures we created (disposed with the layer)
    const ends = this.ends = fieldEnds(game);
    const share = ctx.env = { portals: ends.portals, gates: ends.gates, clip: ends.clip, heightAt: () => 0, wx: { rain: 0, snow: 0, fog: 0, heat: 0, storm: 0 }, grade: { dim: 1, heat: 0 } };

    // ── ground ──
    const S = low ? 1 : 2, painted = paintGround(game, th, env, S, [...ends.portals.map((e) => ({ ...e, kind: 'portal' })), ...ends.gates.map((e) => ({ ...e, kind: 'gate' }))]);
    const aniso = Math.min(8, gl.capabilities.getMaxAnisotropy());
    const tex = (c, srgb = true) => { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; this.owned.push(t); return t; };
    const gmat = this.groundMat = new THREE.MeshStandardMaterial({ map: tex(painted.map), roughness: 0.97, metalness: 0 });
    if (!low) { gmat.bumpMap = tex(painted.bump, false); gmat.bumpScale = 2.4; }
    if (painted.emissive) { gmat.emissiveMap = tex(painted.emissive); gmat.emissive.set('#ffffff'); gmat.emissiveIntensity = this.glow0 = 1.5; }
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W, H).rotateX(-Math.PI / 2), gmat);
    ground.position.set(W / 2, 0, H / 2); ground.receiveShadow = true; ground.name = 'env:ground'; this.root.add(ground);

    // ── beyond the field ──
    const tileTex = tex(painted.tile); tileTex.wrapS = tileTex.wrapT = THREE.RepeatWrapping;
    const noiseTex = this.noiseTex = cloudTexture(256, 5); this.owned.push(noiseTex);
    const terr = this.terrain = buildTerrain({ env, th, tileTex, exits: ends.exits, seed, low });
    share.heightAt = terr.heightAt; this.haze = terr.haze; this.haze0 = terr.haze.clone(); this.root.add(terr.mesh);
    const aprons = buildAprons(ends.exits, th, env); if (aprons) { this.root.add(aprons); if (aprons.material?.map) this.owned.push(aprons.material.map); }   // (its canvas texture was never freed)
    this.anim = [];                                    // shader uniform blocks with uTime / uDim
    if (env.liquid) { const l = buildLiquid({ env, heightAt: terr.heightAt, noiseTex, haze: terr.haze }); this.root.add(l.mesh); this.anim.push(l.uniforms); }
    if (env.below) { const b = buildBelow({ env, noiseTex }); this.root.add(b.mesh); this.anim.push(b.uniforms); }
    else this.root.add(buildBackdrop(terr.haze, env.liquid ? env.liquid.y - 40 : -60));
    scene.background = this.haze0.clone();             // never seen (the backdrop covers the view); kept sane for safety

    // ── light ──
    const hemi = this.hemi = new THREE.HemisphereLight(col(env.hemi.sky), col(env.hemi.ground), env.hemi.i);
    const sun = this.sun = new THREE.DirectionalLight(col(env.sun.color), env.sun.i);
    this.sunDir = new THREE.Vector3(...env.sun.dir).normalize(); this.fitSun();
    if (!low) { sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 1.1; }
    this.root.add(hemi, sun, sun.target);
    this.sun0 = sun.color.clone(); this.cool = col('#9fb4d8'); this.warm = col('#ffb070'); this.fogTint = col(env.dark ? '#3a3e52' : '#c9ced8');
    this.bakeSky();

    // ── scenery, set pieces, air ──
    this.scenery = new Scenery({ ctx, env, root: this.root, ends, heightAt: terr.heightAt, seed, haze: terr.haze });
    this.weather = new Weather({ ctx, env, root: this.root, noiseTex });
    this.flashT = 3; this.flash = 0;
    if (game.weather in share.wx) share.wx[game.weather] = 1;      // a game resumed mid-storm starts in the storm, not fading into it
  }

  /** Aim the sun and wrap its shadow frustum tightly around the field (tight = crisp tower and slime shadows). */
  fitSun() {
    const sun = this.sun, dir = this.sunDir, c = new THREE.Vector3(W / 2, 0, H / 2), cam = sun.shadow.camera, m = 64;
    sun.target.position.copy(c); sun.position.copy(c).addScaledVector(dir, 1700);
    const z = dir.clone(), x = new THREE.Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x), v = new THREE.Vector3();
    let l = 1e9, r = -1e9, b = 1e9, t = -1e9, n = 1e9, f = -1e9;
    for (const px of [-m, W + m]) for (const py of [0, 130]) for (const pz of [-m, H + m]) {
      v.set(px, py, pz).sub(sun.position); const a = v.dot(x), e = v.dot(y), d = -v.dot(z);
      l = Math.min(l, a); r = Math.max(r, a); b = Math.min(b, e); t = Math.max(t, e); n = Math.min(n, d); f = Math.max(f, d);
    }
    cam.left = l; cam.right = r; cam.bottom = b; cam.top = t; cam.near = Math.max(10, n - 80); cam.far = f + 80; cam.updateProjectionMatrix();
  }

  /** Bake the theme's sky gradient (plus a sun blob) into scene.environment so metal and crystal reflect the right world. */
  bakeSky() {
    const { scene, gl } = this.ctx, env = this.env, s = new THREE.Scene();
    const mat = new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { uTop: { value: col(env.sky[0]) }, uHor: { value: col(env.sky[1]) }, uLow: { value: col(env.sky[2]) }, uSun: { value: this.sunDir }, uSunC: { value: col(env.sun.color).multiplyScalar(env.dark ? 3 : 7) } },
      vertexShader: 'varying vec3 vD; void main() { vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 uTop, uHor, uLow, uSun, uSunC; varying vec3 vD; void main() { vec3 d = normalize(vD); vec3 c = d.y > 0.0 ? mix(uHor, uTop, pow(d.y, 0.55)) : mix(uHor, uLow, pow(-d.y, 0.4)); c += uSunC * pow(max(dot(d, normalize(uSun)), 0.0), 60.0); gl_FragColor = vec4(c, 1.0); }' });
    s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 24, 12), mat));
    const pm = new THREE.PMREMGenerator(gl), rt = pm.fromScene(s, 0.02);
    scene.environment?.dispose?.(); scene.environment = rt.texture; scene.environmentIntensity = env.envI ?? 0.5; this.envRT = rt;
    pm.dispose(); mat.dispose(); s.children[0].geometry.dispose();
  }

  update(dt) {
    const { ctx, env } = this, g = ctx.game, t = ctx.time, real = ctx.dtReal || 0, wx = ctx.env.wx, w = g.weather;
    // ease the weather blend so a change of weather rolls in over a few seconds instead of snapping
    const k = Math.min(1, real * 0.45);
    wx.rain += ((w === 'rain' ? 1 : 0) - wx.rain) * k; wx.storm += ((w === 'storm' ? 1 : 0) - wx.storm) * k; wx.snow += ((w === 'snow' ? 1 : 0) - wx.snow) * k;
    wx.fog += ((w === 'fog' ? 1 : 0) - wx.fog) * k; wx.heat += ((w === 'heat' ? 1 : 0) - wx.heat) * k;
    // storm: sheet lightning somewhere beyond the hills lifts the fill light for a few frames (bolts are the fx layer's)
    if (wx.storm > 0.5) { this.flashT -= real; if (this.flashT <= 0) { this.flashT = 3 + Math.random() * 6; this.flash = 1; } }
    this.flash = Math.max(0, this.flash - real * 5);
    const flick = this.flash * (0.6 + 0.4 * Math.sin(t * 90));
    const dim = 1 - 0.22 * wx.rain - 0.5 * wx.storm - 0.1 * wx.fog - 0.08 * wx.snow + 0.06 * wx.heat;
    this.sun.intensity = env.sun.i * dim * (1 - 0.35 * wx.fog - 0.25 * wx.storm);
    this.sun.color.copy(this.sun0).lerp(this.cool, 0.55 * Math.max(wx.rain, wx.storm, wx.snow * 0.5)).lerp(this.warm, 0.4 * wx.heat);
    this.hemi.intensity = env.hemi.i * (1 - 0.1 * wx.rain - 0.22 * wx.storm + 0.12 * wx.fog) + flick * 1.6;
    this.haze.copy(this.haze0).lerp(this.fogTint, 0.5 * wx.fog);
    if (this.ctx.hazeTilt) this.haze.lerp(this.ctx.hazeTilt, 0.6 * (1 - wx.fog));   // tilted camera: distance fades to the sky's horizon (aerial perspective), not a coloured fog
    this.haze.multiplyScalar(dim + flick * 0.5);
    if (this.glow0) this.groundMat.emissiveIntensity = this.glow0 * (0.86 + 0.14 * Math.sin(t * 1.7));
    for (const u of this.anim) { u.uTime.value = t; u.uDim.value = dim; }
    const gr = ctx.env.grade; gr.dim = dim; gr.heat = wx.heat;
    this.scenery.update(t, 0.6 + 0.5 * wx.rain + 1.3 * wx.storm + 0.3 * wx.snow);
    this.weather.update(real, t, wx, w);
  }

  dispose() {
    this.scenery.dispose(); this.weather.dispose();
    this.ctx.scene.remove(this.root);
    this.root.traverse((o) => { o.geometry?.dispose?.(); for (const m of [].concat(o.material || [])) m.dispose?.(); });
    for (const t of this.owned) t.dispose();
    this.envRT?.dispose(); if (this.ctx.scene.environment === this.envRT?.texture) this.ctx.scene.environment = null;
    this.ctx.env = null;
  }
}
