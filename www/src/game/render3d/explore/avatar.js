/**
 * explore/avatar.js — the Slime Warden, the player's avatar in Walk mode.
 *
 * The model (tools/blender/avatar.py → assets/models/avatar/warden.glb) is a rigid-segment figure: one node per body
 * segment with its pivot at the joint. Nothing is skinned; idle, walk and run are posed here every frame.
 *
 * DRAW CALLS. As exported, the warden is 18 mesh nodes with up to 5 materials each. On load every segment's meshes are
 * merged into ONE geometry with the material baked into vertex attributes (colour × baked shading, roughness,
 * metalness, emission), drawn by one shared shader: 15 draw calls for the whole figure, plus the shadow pass.
 *
 * AXES. glTF is Y-up: the figure faces +X, its left side is −Z. Pitching a limb forward is +rotation.z, bending a
 * knee is −rotation.z, swinging an arm out to the side is ±rotation.x.
 */
import * as THREE from 'three';

const KEY = 'avatar/warden.glb';
const JOINTS = ['warden', 'hips', 'coattails', 'thigh_L', 'thigh_R', 'shin_L', 'shin_R', 'foot_L', 'foot_R', 'spine', 'head', 'arm_L', 'arm_R', 'fore_L', 'fore_R', 'staff', 'lantern'];
const TAU = Math.PI * 2;
export const AVATAR_H = 1.75;          // metres

const lerp = (a, b, t) => a + (b - a) * t;

/** One shared material for every segment: per-vertex roughness / metalness / emission (aPbr), like the towers. */
function avatarMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aPbr; varying vec3 vPbr;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = aPbr;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPbr;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= vPbr.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= vPbr.y;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vPbr.z * 2.5;');
  };
  m.customProgramCacheKey = () => 'sf-avatar';
  return m;
}

/** Soft dark disc under the feet: grounds the figure even where the sun's shadow falls behind it (and in low quality). */
function contactShadow() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,.55)'); gr.addColorStop(0.55, 'rgba(0,0,0,.28)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  m.renderOrder = 2; m.name = 'avatar:shadow';
  return m;
}

/** Merge every mesh that hangs from one joint into a single geometry in that joint's space. */
function mergeSegment(list, jointInv) {
  let nv = 0, ni = 0;
  for (const o of list) { const g = o.geometry; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), colr = new Float32Array(nv * 3), pbr = new Float32Array(nv * 3), idx = new Uint32Array(ni);
  const m4 = new THREE.Matrix4(), m3 = new THREE.Matrix3(), v = new THREE.Vector3(), n = new THREE.Vector3();
  let v0 = 0, i0 = 0;
  for (const o of list) {
    const g = o.geometry, P = g.attributes.position, N = g.attributes.normal, C = g.attributes.color, mat = Array.isArray(o.material) ? o.material[0] : o.material;
    m4.multiplyMatrices(jointInv, o.matrixWorld); m3.getNormalMatrix(m4);
    const base = mat.color, em = mat.emissive ? Math.max(mat.emissive.r, mat.emissive.g, mat.emissive.b) * (mat.emissiveIntensity ?? 1) / Math.max(0.02, base.r, base.g, base.b) : 0;
    for (let i = 0; i < P.count; i++) {
      const k = (v0 + i) * 3;
      v.fromBufferAttribute(P, i).applyMatrix4(m4); pos[k] = v.x; pos[k + 1] = v.y; pos[k + 2] = v.z;
      if (N) { n.fromBufferAttribute(N, i).applyMatrix3(m3).normalize(); nor[k] = n.x; nor[k + 1] = n.y; nor[k + 2] = n.z; } else nor[k + 1] = 1;
      const s = C ? C.getX(i) : 1;           // baked shading is grey: one channel is enough
      colr[k] = base.r * s; colr[k + 1] = base.g * s; colr[k + 2] = base.b * s;
      pbr[k] = mat.roughness ?? 1; pbr[k + 1] = mat.metalness ?? 0; pbr[k + 2] = Math.min(4, em);
    }
    const I = g.index, cnt = I ? I.count : P.count;
    for (let i = 0; i < cnt; i++) idx[i0 + i] = v0 + (I ? I.getX(i) : i);
    v0 += P.count; i0 += cnt;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colr, 3)); geo.setAttribute('aPbr', new THREE.BufferAttribute(pbr, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1)); geo.computeBoundingSphere();
  return geo;
}

export class Avatar {
  constructor(ctx) {
    this.ctx = ctx; this.root = new THREE.Group(); this.root.name = 'avatar'; ctx.scene.add(this.root);
    this.body = new THREE.Group(); this.root.add(this.body);           // posed figure (the root carries position + heading)
    this.shadow = contactShadow(); this.shadow.scale.setScalar(0.95 * ctx.M); this.root.add(this.shadow);
    this.j = null; this.rest = {}; this.mat = null; this.geos = [];
    this.phase = 0; this.move = 0; this.run = 0; this.t = Math.random() * 10; this.lean = 0;
    this.swing = 0; this.swingV = 0;        // lantern pendulum
    this.airK = 0; this.squash = 0; this.squashV = 0;   // jump / fall pose blend; landing squash spring (+ = squashed)
    ctx.assets.load(KEY).then((tpl) => { if (tpl && !this.disposed) this.build(tpl); });
  }

  build(tpl) {
    tpl.updateMatrixWorld(true);
    const joints = new Map(), lists = new Map();
    tpl.traverse((o) => { if (JOINTS.includes(o.name) && !o.isMesh && !joints.has(o.name)) joints.set(o.name, o); });
    const owner = (o) => { for (let p = o.parent; p; p = p.parent) if (joints.get(p.name) === p) return p.name; return 'warden'; };
    tpl.traverse((o) => { if (o.isMesh) { const k = owner(o); (lists.get(k) || lists.set(k, []).get(k)).push(o); } });
    this.mat = avatarMaterial();
    const made = {}, inv = new THREE.Matrix4(), rel = new THREE.Matrix4();
    for (const name of JOINTS) {
      const src = joints.get(name); if (!src) continue;
      const parentName = name === 'warden' ? null : owner(src);
      const o = new THREE.Object3D(); o.name = name;
      if (parentName) { rel.copy(joints.get(parentName).matrixWorld).invert().multiply(src.matrixWorld); rel.decompose(o.position, o.quaternion, o.scale); made[parentName].add(o); }
      else this.body.add(o);
      made[name] = o; this.rest[name] = { p: o.position.clone(), q: o.quaternion.clone() };
      const list = lists.get(name);
      if (list?.length) {
        inv.copy(src.matrixWorld).invert();
        const geo = mergeSegment(list, inv); this.geos.push(geo);
        const mesh = new THREE.Mesh(geo, this.mat); mesh.castShadow = !this.ctx.low; mesh.receiveShadow = !this.ctx.low; mesh.name = 'avatar:' + name; o.add(mesh);
      }
    }
    // a joint missing from the model (an older export) must not crash the pose code: give it an empty stand-in
    for (const name of JOINTS) if (!made[name]) { const o = new THREE.Object3D(); o.name = name; (made.hips || this.body).add(o); made[name] = o; this.rest[name] = { p: o.position.clone(), q: o.quaternion.clone() }; }
    this.body.scale.setScalar(this.ctx.M);
    this.j = made;
  }

  /**
   * Pose the figure. dt real seconds; s = { speed (world units/s), runK (0 walk … 1 run), turn (rad/s of heading change),
   * accel (world units/s² along the heading), walkSpeed, runSpeed }.
   */
  update(dt, s) {
    this.t += dt;
    const j = this.j; if (!j) return;
    const M = this.ctx.M, speedM = s.speed / M;                                   // metres per second
    // gait blends: `move` 0 idle … 1 striding, `run` 0 walk … 1 run (both eased so starts and stops are not instant)
    const tgtMove = Math.min(1, s.speed / (s.walkSpeed * 0.6)), tgtRun = Math.max(0, Math.min(1, (s.speed - s.walkSpeed) / (s.runSpeed - s.walkSpeed)));
    this.move += (tgtMove - this.move) * Math.min(1, dt * 10); this.run += (tgtRun - this.run) * Math.min(1, dt * 6);
    const a = this.move, b = this.run;
    const cycle = lerp(1.45, 2.5, b);                                              // metres per full stride (two steps)
    this.phase = (this.phase + (speedM / cycle) * TAU * dt) % TAU;
    const ph = this.phase, sn = Math.sin(ph), cs = Math.cos(ph), sn2 = Math.sin(ph + Math.PI), cs2 = Math.cos(ph + Math.PI);
    const t = this.t, breathe = Math.sin(t * 1.7), idle = 1 - a;

    // legs: thigh swing, knee folds while the leg swings through, foot stays near level
    const legAmp = a * lerp(0.42, 0.78, b);
    const leg = (thigh, shin, foot, s1, c1) => {
      const th = legAmp * s1, kn = a * (lerp(0.12, 0.3, b) + Math.max(0, c1) * lerp(0.55, 1.45, b)) + idle * 0.03;
      j[thigh].rotation.set(0, 0, th + b * a * 0.12); j[shin].rotation.set(0, 0, -kn); j[foot].rotation.set(0, 0, -(th + b * a * 0.12 - kn) * 0.65 + a * 0.12 * Math.max(0, -s1));
    };
    leg('thigh_L', 'shin_L', 'foot_L', sn, cs); leg('thigh_R', 'shin_R', 'foot_R', sn2, cs2);
    // the legs splay a touch at rest so the figure stands, not hangs
    j.thigh_L.rotation.x = 0.03 * idle; j.thigh_R.rotation.x = -0.03 * idle;

    // hips: bob twice per stride (high when the feet pass, low when they are apart), sink into a run, twist with the step
    const hp = this.rest.hips.p;
    j.hips.position.set(hp.x, hp.y + (a * lerp(0.025, 0.05, b) * Math.cos(2 * ph) - b * a * 0.045 + idle * 0.004 * breathe) , hp.z);
    j.hips.rotation.set(a * 0.05 * sn, a * 0.12 * sn, 0);
    // lean into acceleration and into a run; turning banks the body a little
    const lean = a * lerp(0.05, 0.24, b) + Math.max(-0.12, Math.min(0.12, (s.accel || 0) / M * 0.012));
    this.lean += (lean - this.lean) * Math.min(1, dt * 6);
    j.spine.rotation.set(-a * 0.035 * sn - Math.max(-0.2, Math.min(0.2, (s.turn || 0) * 0.04)) * a, -a * 0.2 * sn, -this.lean + idle * 0.012 * breathe);
    j.head.rotation.set(0, a * 0.12 * sn, this.lean * 0.55 + idle * (0.03 * Math.sin(t * 0.37) - 0.02));

    // arms: counter-swing; the right hand carries the crook, so that arm swings less and stays bent
    const armAmp = a * lerp(0.32, 0.62, b);
    j.arm_L.rotation.set(0.07 + b * a * 0.05, 0, -armAmp * sn + idle * 0.02 * breathe);
    j.fore_L.rotation.set(0, 0, lerp(0.22, 1.35, b * a) + a * 0.25 * Math.max(0, -sn));
    const armR = -armAmp * 0.35 * sn2 + 0.12 + b * a * 0.15, foreR = lerp(0.95, 1.4, b * a);
    j.arm_R.rotation.set(-0.12, 0, armR); j.fore_R.rotation.set(0, -0.15, foreR);
    // keep the crook nearly upright in the world: undo the arm's pitch and the body's lean, then let it rock with the step
    j.staff.rotation.set(0.1, 0.15, -(armR + foreR) + this.lean + a * 0.1 * sn2 - 0.04);

    // coat tails flap with the stride and lift behind a runner
    j.coattails.rotation.set(0, 0, -(a * (0.05 * Math.abs(Math.sin(2 * ph)) + 0.32 * b)));

    // lantern: a damped pendulum driven by the walker's acceleration and the bounce of the step
    const drive = -(s.accel || 0) / M * 0.05 + a * 2.2 * Math.sin(2 * ph);
    this.swingV += (drive - this.swing * 38 - this.swingV * 3.2) * dt; this.swing += this.swingV * dt;
    this.swing = Math.max(-0.7, Math.min(0.7, this.swing));
    j.lantern.rotation.set(0, 0, this.swing - (a * 0.1 * sn2 - 0.04));          // hang plumb: cancel the staff's own rock
    this.airPose(dt, s);
  }

  /**
   * Jump, fall and land. s.air (bool), s.vz (m/s, + up), s.land (impact speed in m/s on the frame of landing).
   * Rising: knees tucked, the free arm thrown up; falling: legs reach down for the ground, arm out for balance;
   * landing: a squash (knees and hips give, body compresses) that springs back in ~0.25 s, deeper for harder landings.
   */
  airPose(dt, s) {
    const j = this.j, air = s.air ? 1 : 0;
    this.airK += (air - this.airK) * Math.min(1, dt * (air ? 14 : 18));
    if (s.land > 0) this.squashV -= Math.min(9, 1.2 + s.land * 0.55);          // impulse: harder landings squash more
    // critically damped-ish spring back to rest
    this.squashV += (-this.squash * 260 - this.squashV * 22) * dt; this.squash += this.squashV * dt;
    this.squash = Math.max(-0.35, Math.min(0.2, this.squash));
    const k = this.airK, q = -this.squash;                                     // q > 0: compressed
    if (k > 0.001) {
      const up = Math.max(-1, Math.min(1, (s.vz || 0) / 5)), rise = Math.max(0, up), fall = Math.max(0, -up);
      const tuck = k * (0.35 + 0.55 * rise), reach = k * fall;
      for (const [th, sh, ft, side] of [['thigh_L', 'shin_L', 'foot_L', 1], ['thigh_R', 'shin_R', 'foot_R', -1]]) {
        const lead = side > 0 ? 1 : 0.55;                                       // one leg leads: reads as a leap, not a hop
        j[th].rotation.z = lerp(j[th].rotation.z, (0.55 * lead) * tuck + 0.15 * reach * lead, k);
        j[sh].rotation.z = lerp(j[sh].rotation.z, -(1.1 * tuck * lead + 0.2 * reach), k);
        j[ft].rotation.z = lerp(j[ft].rotation.z, 0.3 * tuck - 0.2 * reach, k);
        j[th].rotation.x = side * 0.06 * reach * k;
      }
      j.arm_L.rotation.x = lerp(j.arm_L.rotation.x, 0.3 + 0.5 * fall, k);
      j.arm_L.rotation.z = lerp(j.arm_L.rotation.z, 1.4 * rise + 0.5 * fall, k);
      j.fore_L.rotation.z = lerp(j.fore_L.rotation.z, 0.5 * rise + 0.2, k);
      j.spine.rotation.z = lerp(j.spine.rotation.z, -0.12 * rise + 0.1 * fall, k);
      j.head.rotation.z = lerp(j.head.rotation.z, 0.1 * rise - 0.12 * fall, k);
      j.coattails.rotation.z = lerp(j.coattails.rotation.z, -0.25 - 0.5 * fall, k);
    }
    if (Math.abs(q) > 0.002) {
      // landing: hips sink and the knees fold; the figure compresses a touch (squash) and widens (stretch keeps volume)
      const hp = this.rest.hips.p, c = Math.max(0, q);
      j.hips.position.y -= c * 0.32;
      for (const n of ['thigh_L', 'thigh_R']) j[n].rotation.z += c * 1.1;
      for (const n of ['shin_L', 'shin_R']) j[n].rotation.z -= c * 2.0;
      for (const n of ['foot_L', 'foot_R']) j[n].rotation.z += c * 0.9;
      j.spine.rotation.z -= c * 0.4;
      void hp;
    }
    this.body.scale.set(this.ctx.M * (1 + q * 0.12), this.ctx.M * (1 - q * 0.18), this.ctx.M * (1 + q * 0.12));
  }

  /** Put the contact shadow on the floor under the walker (it shrinks and fades as the walker rises above it). */
  ground(floorY) {
    const M = this.ctx.M, dh = Math.max(0, this.root.position.y - floorY) / M, k = Math.max(0.25, 1 - dh / 3);
    this.shadow.position.y = floorY - this.root.position.y + 0.4;
    this.shadow.scale.setScalar(0.95 * M * (0.55 + 0.45 * k)); this.shadow.material.opacity = k;
  }

  /** Place the figure: world x/z, ground height, heading (radians, logical atan2(dy, dx)). */
  place(x, y, h, heading) { this.root.position.set(x, h, y); this.body.rotation.y = -heading; }

  /** Hide the figure when the camera is pushed into it (a wall behind the player), so we never look out through the head. */
  setVisible(on) { this.body.visible = on; }

  dispose() {
    this.disposed = true; this.root.removeFromParent();
    for (const g of this.geos) g.dispose(); this.mat?.dispose();
    this.shadow.geometry.dispose(); this.shadow.material.map.dispose(); this.shadow.material.dispose();
  }
}
