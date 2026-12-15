/**
 * render3d/enemies.js — slimes, bosses, minions and everything that rides on them (status marks, health bars).
 *
 * Slimes appear by the thousand, so nothing here is a per-slime object. Every frame the layer walks
 * `game.enemies` once and writes instance data into a handful of batches:
 *   bodies      one jelly-drop geometry for every slime (eyes baked in), opaque + a translucent twin for Phase slimes
 *   accessories what makes a type readable at a glance — armour plates, crystal spikes, wings, hood… (enemies/geo.js);
 *               a batch only costs a draw call while its type is on the field
 *   bubbles     energy shields
 *   sprites     ground decals (contact shadows, sap puddles, rings), air motes, and overlay health bars
 * Bosses are the exception: one bespoke rig each (enemies/bosses.js).
 * Hot loop rules: no allocation, matrices written straight into the instance buffers.
 */
import * as THREE from 'three';
import { gelMaterial, bubbleMaterial, spriteMaterial, disposeAtlas, CELL } from './enemies/materials.js';
import * as GEO from './enemies/geo.js';
import { BOSS_RIGS } from './enemies/bosses.js';

const MAX = 2000, TAU = Math.PI * 2;
const m4 = new THREE.Matrix4(), mL = new THREE.Matrix4(), mB = new THREE.Matrix4();
const vP = new THREE.Vector3(), vS = new THREE.Vector3(), q = new THREE.Quaternion(), eul = new THREE.Euler();
const col = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1);
const hex = (h) => new THREE.Color(h);

/** An InstancedMesh with a per-instance white-flash channel, filled from scratch each frame. */
class Batch {
  constructor(scene, geo, mat, cap, { shadow = false, order = 0 } = {}) {
    this.cap = cap; this.n = 0;
    this.glow = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1); this.glow.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aGlow', this.glow);
    const mesh = this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.setColorAt(0, WHITE); mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false; mesh.castShadow = shadow; mesh.renderOrder = order; mesh.count = 0; mesh.visible = false;
    this.mat = mesh.instanceMatrix.array; this.colr = mesh.instanceColor.array; scene.add(mesh);
  }
  add(m, c, glow = 0) {
    const i = this.n; if (i >= this.cap) return;
    m.toArray(this.mat, i * 16); this.colr[i * 3] = c.r; this.colr[i * 3 + 1] = c.g; this.colr[i * 3 + 2] = c.b; this.glow.array[i] = glow; this.n = i + 1;
  }
  end() {
    const mesh = this.mesh, n = this.n; mesh.count = n; mesh.visible = n > 0; this.n = 0;
    if (!n) return;
    for (const [a, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3], [this.glow, 1]]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * size); a.needsUpdate = true; }
  }
}

/** Instanced atlas quads with per-instance colour + alpha. `flat` lays them on the ground, otherwise they face the camera. */
class Sprites {
  constructor(scene, cap, opts, order) {
    this.cap = cap; this.n = 0;
    const geo = new THREE.PlaneGeometry(1, 1);
    this.color = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.cell = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
    this.color.setUsage(THREE.DynamicDrawUsage); this.cell.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aColor', this.color); geo.setAttribute('aCell', this.cell);
    const mesh = this.mesh = new THREE.InstancedMesh(geo, spriteMaterial(opts), cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled = false; mesh.renderOrder = order; mesh.count = 0; mesh.visible = false;
    this.mat = mesh.instanceMatrix.array; scene.add(mesh);
  }
  /** Write one quad: basis vectors (ax = local x, ay = local y, already scaled) and position. */
  put(ax, ay, az, bx, by, bz, px, py, pz, cell, c, alpha) {
    const i = this.n; if (i >= this.cap) return;
    const m = this.mat, o = i * 16;
    m[o] = ax; m[o + 1] = ay; m[o + 2] = az; m[o + 3] = 0; m[o + 4] = bx; m[o + 5] = by; m[o + 6] = bz; m[o + 7] = 0;
    m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = 1; m[o + 11] = 0; m[o + 12] = px; m[o + 13] = py; m[o + 14] = pz; m[o + 15] = 1;
    const k = this.color.array, j = i * 4; k[j] = c.r; k[j + 1] = c.g; k[j + 2] = c.b; k[j + 3] = alpha; this.cell.array[i] = cell; this.n = i + 1;
  }
  end() {
    const mesh = this.mesh, n = this.n; mesh.count = n; mesh.visible = n > 0; this.n = 0;
    if (!n) return;
    for (const [a, size] of [[mesh.instanceMatrix, 16], [this.color, 4], [this.cell, 1]]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * size); a.needsUpdate = true; }
  }
}

/**
 * How each type differs from the plain slime. acc: accessory batches that ride the body ([name, tint] — tint null = body colour);
 * sx/sy: body proportions; hop: bounce height factor; freq: bounce rate factor; brows: angry.
 */
const LOOK = {
  shell: { acc: [['carapace', '#ffffff']], hop: 0.5 },
  crystal: { acc: [['shards', '#c9a8ff']] },
  frosty: { acc: [['shards', '#bfeaff']], accScale: 0.72 },
  prism: { gem: true },
  healer: { acc: [['clover', '#ffffff']] },
  disruptor: { acc: [['antenna', '#ffffff'], ['brows', '#ffffff']] },
  ember: { flame: true },
  splitter: { seam: true },
  leaper: { sy: 1.12, hop: 1.5 },
  golden: { gold: true },
  duck: { acc: [['duck', '#ffffff']], sy: 0.8 },
  dart: { sx: 1.45, sy: 0.82, sz: 0.8, hop: 0.35, freq: 1.6, fin: true },
  wisp: { wings: true, sy: 0.9 },
  aegis: { },
  mossback: { acc: [['moss', '#ffffff']], hop: 0.45, freq: 0.7 },
  blink: { ring: true },
  necro: { acc: [['hood', '#ffffff'], ['staff', '#ffffff']], hop: 0.4, freq: 0.7 },
  gasbag: { tail: true, sx: 1.18, sy: 1.05, sz: 1.0 },
  titan: { acc: [['horns', '#ffffff'], ['brows', '#ffffff']] },
  royal: { acc: [['crown', '#ffffff'], ['brows', '#ffffff']], accY: 1.08 },
  colossus: { acc: [['horns', '#ffffff'], ['shards', '#b79cff'], ['brows', '#ffffff']] },
  hollowmaw: { acc: [['maw', '#ffffff']], sx: 1.12, sy: 0.92, hop: 0.6, freq: 0.8 },
  bulwark: { acc: [['plates', '#ffffff'], ['brows', '#ffffff']], sx: 1.22, sy: 0.8, sz: 1.18, hop: 0.3, freq: 0.6 },
};
const PLAIN = {};

export class EnemyLayer {
  constructor(ctx) {
    this.ctx = ctx; const { scene, low } = ctx;
    this.gel = gelMaterial({ rim: 0.34, inner: 0.03 });
    this.ghost = gelMaterial({ transparent: true, opacity: 0.42, rim: 0.9 });
    this.solid = gelMaterial({ rim: 0.12, inner: 0.02, roughness: 0.5, side: THREE.DoubleSide });
    this.geoHi = GEO.slimeGeo(14); this.geoLo = GEO.slimeGeo(8, true);
    this.body = new Batch(scene, this.geoHi, this.gel, MAX, { shadow: !low });
    this.geoLo.setAttribute('aGlow', this.body.glow); // both levels of detail share the batch's instance data
    this.bigBody = new Batch(scene, GEO.slimeGeo(26), this.gel, 300, { shadow: !low }); // behemoths fill the screen: they get a rounder mesh
    this.phase = new Batch(scene, GEO.slimeGeo(10, true), this.ghost, 600, { order: 2 });
    const acc = (geo, cap, shadow = false) => new Batch(scene, geo, this.solid, cap, { shadow: shadow && !low });
    this.acc = {
      carapace: acc(GEO.carapaceGeo(), 400, true), shards: acc(GEO.shardsGeo(), 500, true), gem: acc(GEO.gemGeo(), 300), clover: acc(GEO.cloverGeo(), 300),
      antenna: acc(GEO.antennaGeo(), 200), wing: acc(GEO.wingGeo(), 400, true), fin: acc(GEO.finGeo(), 400), hood: acc(GEO.hoodGeo(), 100, true),
      staff: acc(GEO.staffGeo(), 100), ring: acc(GEO.ringGeo(), 400), flame: acc(GEO.flameGeo(), 400), moss: acc(GEO.mossGeo(), 100, true),
      horns: acc(GEO.hornsGeo(), 200, true), crown: acc(GEO.crownGeo(), 100, true), brows: acc(GEO.browsGeo(), 400), duck: acc(GEO.duckGeo(), 20),
      golem: acc(GEO.golemGeo(), 200, true), maw: acc(GEO.mawGeo(), 200, true), plates: acc(GEO.plateArmorGeo(), 200, true),
    };
    // shields
    const bg = GEO.bubbleGeo(); this.bubbleParams = new THREE.InstancedBufferAttribute(new Float32Array(200 * 4), 4); this.bubbleParams.setUsage(THREE.DynamicDrawUsage);
    bg.setAttribute('aParams', this.bubbleParams);
    this.bubbleMat = bubbleMaterial(); this.bubbles = new THREE.InstancedMesh(bg, this.bubbleMat, 200);
    this.bubbles.frustumCulled = false; this.bubbles.renderOrder = 4; this.bubbles.count = 0; scene.add(this.bubbles); this.nBub = 0;
    // sprites
    this.ground = new Sprites(scene, 5000, {}, 1);
    this.air = new Sprites(scene, 1500, { additive: true }, 5);
    this.over = new Sprites(scene, 2400, { depthTest: false }, 9);
    this.col = { shadow: hex('#000000'), black: hex('#05020a'), sap: hex('#d99a1e'), ice: hex('#bfeaff'), fire: hex('#ff7a2a'), poison: hex('#9bff3d'), phase: hex('#c9c9ff'),
      fort: hex('#b0bec5'), drain: hex('#8a3dff'), regen: hex('#76ff03'), gold: hex('#ffe27a'), white: hex('#ffffff'), barBg: hex('#0b0e14'), hp: hex('#5fd35f'), hpMid: hex('#ffc93c'), hpLow: hex('#ff5a4d'),
      shield: hex('#5fd7ff'), minion: hex('#64b5f6'), void: hex('#b14dff'), rage: hex('#ff3b5c'), warp: hex('#7fdcff'), heal: hex('#8cff6b'), brass: hex('#ffffff'), cast: hex('#9dff7a') };
    this.types = new Map();      // type id → { color: THREE.Color, look, tints: [Color] }
    this.bosses = new Map();     // enemy id → rig
    this.right = new THREE.Vector3(); this.up = new THREE.Vector3();
  }

  typeInfo(e) {
    let t = this.types.get(e.type);
    if (!t) {
      const look = LOOK[e.type] || PLAIN, c = e.def.color === 'rainbow' ? '#ffffff' : e.def.color;
      t = { look, color: hex(c), rainbow: e.def.color === 'rainbow', acc: (look.acc || []).map(([name, tint]) => [this.acc[name], hex(tint)]),
        hpBar: e.def.big || e.def.hp > 3 || !!e.def.shield, wing: hex(c).lerp(WHITE, 0.45), dark: hex(c).multiplyScalar(0.6) };
      this.types.set(e.type, t);
    }
    return t;
  }

  /** Flat decal on the ground (logical x, y). Also used by boss rigs. */
  groundSprite(x, y, size, cell, c, alpha, rot = 0, h = 0.6) {
    const cr = Math.cos(rot) * size, sr = Math.sin(rot) * size;
    this.ground.put(cr, 0, sr, sr, 0, -cr, x, h, y, cell, c, alpha);
  }
  /** Camera-facing quad at a world position. */
  billboard(batch, x, h, z, w, hh, cell, c, alpha) {
    const r = this.right, u = this.up;
    batch.put(r.x * w, r.y * w, r.z * w, u.x * hh, u.y * hh, u.z * hh, x, h, z, cell, c, alpha);
  }
  /** Shield shell. hue 0 = energy, 1 = void. */
  bubble(x, h, z, radius, strength, ripple, brk, hue) {
    const i = this.nBub; if (i >= 200) return;
    m4.makeScale(radius, radius, radius).setPosition(x, h, z); m4.toArray(this.bubbles.instanceMatrix.array, i * 16);
    const p = this.bubbleParams.array; p[i * 4] = strength; p[i * 4 + 1] = ripple; p[i * 4 + 2] = brk; p[i * 4 + 3] = hue; this.nBub = i + 1;
  }
  /** Health bar above a point: dark plate, fill that drains to the left, colour by fraction. */
  bar(x, h, z, w, f, c, thick = 3.2) {
    const r = this.right;
    if (this.ctx.view === 'explore') {                 // Walk mode: bars keep a sane screen size near the camera, and vanish at it
      const p = this.ctx.camera.position, d = Math.hypot(x - p.x, h - p.y, z - p.z); if (d < 45) return;
      const k = Math.min(1, Math.max(0.2, d / 700)); w *= k; thick *= k;
    }
    this.billboard(this.over, x, h, z, w + 2.4, thick + 2.4, CELL.solid, this.col.barBg, 0.8);
    const fw = w * Math.max(0, Math.min(1, f)), off = (fw - w) / 2;
    if (fw > 0.2) this.billboard(this.over, x + r.x * off, h + r.y * off, z + r.z * off, fw, thick, CELL.solid, c, 1);
  }

  update(dt) {
    const { game: g, low, camera } = this.ctx, t = this.ctx.time, C = this.col;
    camera.updateMatrixWorld(); const cm = camera.matrixWorld.elements;
    this.right.set(cm[0], cm[1], cm[2]); this.up.set(cm[4], cm[5], cm[6]);
    const list = g.enemies, n = list.length;
    const clip = this.ctx.env?.clip;
    // level of detail and shadow strategy follow the crowd size
    const crowd = n > 420;
    const geo = crowd || low ? this.geoLo : this.geoHi; if (this.body.mesh.geometry !== geo) this.body.mesh.geometry = geo;
    const blob = low || n > 650; this.body.mesh.castShadow = !blob;
    const fancy = n < 900;        // motes, sparkles and streaks are dropped in a flood
    let seen = this.seen = (this.seen || 0) + 1;

    for (let i = 0; i < n; i++) {
      const e = list[i]; if (e.dead) continue;
      if (e.boss && BOSS_RIGS[e.type]) { this.boss(e, t, dt, seen); continue; }
      const T = this.typeInfo(e), L = T.look, r = e.r, big = e.big;
      const frozen = e.stunT > 0, hit = e.hitT > 0 ? (e.hitT / 0.12) * 0.4 : 0; // soft flash: under sustained fire a full-strength flash keeps slimes white
      // ── pose: a slime moves by bouncing; it stretches as it leaves the ground and flattens as it lands
      let born = e.bornT > 0 ? 1 - e.bornT / 0.45 : 1;
      // slimes queue up off-field and walk on past the gate: they exist for the sim, but on screen they come out of the portal and go into the gatehouse
      if (clip && !e.fly) { const cl = clip[e.pi]; if (cl) { const k = Math.min((e.d - cl.d0 + 8) / 22, (cl.d1 + 8 - e.d) / 22); if (k <= 0) continue; if (k < 1) born *= k; } }
      const rate = (big ? 3.4 : 8.5) * (L.freq || 1) * Math.min(1.5, 0.55 + e.curSpeed / 160);
      const ph = t * rate + e.wob, s1 = frozen ? 0 : Math.sin(ph), up = frozen ? 0 : Math.max(0, s1);
      let lift = up * r * 0.32 * (L.hop ?? 1) * (big ? 0.35 : 1), sy = 1 + (frozen ? 0 : (s1 > 0 ? s1 * 0.16 : s1 * 0.2) * (big ? 1.25 : 1)) - hit * 0.14;
      if (e.jump > 0) { const k = Math.sin((e.jump / 0.4) * Math.PI); lift += k * 34; sy += k * 0.25; }
      if (e.fly) { lift = e.alt + Math.sin(t * 2.2 + e.wob) * 3; sy = 1 + Math.sin(t * 4.4 + e.wob) * 0.05 - hit * 0.12; }
      if (e.castT > 0) sy += Math.sin((e.castT / 0.6) * Math.PI) * 0.22;      // Gravecaller rears up as it calls
      if (e.blinkFx > 0) sy += (e.blinkFx / 0.35) * 0.5;                        // arrives stretched tall, then settles
      const sxz = 1 / Math.sqrt(sy), sc = r * born;
      const ca = Math.cos(e.a), sa = Math.sin(e.a), X = sc * sxz * (L.sx || 1), Y = sc * sy * (L.sy || 1), Z = sc * sxz * (L.sz || 1);
      const me = mB.elements;
      me[0] = ca * X; me[1] = 0; me[2] = sa * X; me[3] = 0; me[4] = 0; me[5] = Y; me[6] = 0; me[7] = 0;
      me[8] = -sa * Z; me[9] = 0; me[10] = ca * Z; me[11] = 0; me[12] = e.x; me[13] = lift; me[14] = e.y; me[15] = 1;
      // ── colour: type colour, pushed towards whatever is afflicting it
      if (T.rainbow) col.setHSL((t * 0.35 + e.wob) % 1, 0.9, 0.58); else col.copy(T.color);
      if (frozen) col.lerp(C.ice, 0.62);
      else if (e.dotT > 0) col.lerp(e.dotType === 'fire' ? C.fire : C.poison, 0.28 + 0.1 * Math.sin(t * 9 + e.wob));
      if (e.fortified) col.multiplyScalar(0.8);
      let glow = hit;
      if (L.gold) glow = Math.max(glow, 0.1 + 0.07 * Math.sin(t * 7));
      (e.phase ? this.phase : big ? this.bigBody : this.body).add(mB, col, glow);

      // ── what the type wears
      const acc = T.acc;
      if (acc.length) {
        let m = mB;
        if (L.accScale) { m = m4.copy(mB).scale(vS.set(L.accScale, L.accScale, L.accScale)); m.elements[13] += Y * (1 - L.accScale) * 1.05; }
        if (L.accY) { m = m4.copy(mB); m.elements[13] += Y * L.accY; }
        for (let k = 0; k < acc.length; k++) acc[k][0].add(L.accY && acc[k][0] !== this.acc.crown ? mB : m, acc[k][1], hit * 0.6);
      }
      if (L.wings) for (let s = -1; s <= 1; s += 2) {
        const flap = Math.sin(t * 17 + e.wob) * 0.6 + 0.15;
        mL.compose(vP.set(-0.05, 0.8, s * 0.45), q.setFromEuler(eul.set(-s * flap, 0, 0)), vS.set(1.7, 1, s * 1.8));
        this.acc.wing.add(m4.multiplyMatrices(mB, mL), T.wing, hit * 0.6);
      }
      if (L.tail) for (let k = 0; k < 3; k++) {       // Gasbag: three tail planes like a blimp's, fluttering as they steer
        mL.compose(vP.set(-0.78, 0.62, 0), q.setFromEuler(eul.set((k * TAU) / 3 + Math.sin(t * 5 + k + e.wob) * 0.08, 0, 0)), vS.set(0.7, 0.75, 1));
        mL.multiply(m4.makeTranslation(0, 0.5, 0)); this.acc.fin.add(m4.multiplyMatrices(mB, mL), T.dark, hit * 0.6);
      }
      if (L.fin) { mL.compose(vP.set(-0.1, 0.98, 0), q.identity(), vS.set(0.85, 0.8, 1)); this.acc.fin.add(m4.multiplyMatrices(mB, mL), T.dark, hit * 0.6); }
      if (L.gem) { mL.compose(vP.set(0, 1.75 + Math.sin(t * 3 + e.wob) * 0.1, 0), q.setFromEuler(eul.set(0, t * 2, 0)), vS.set(1, 1, 1)); this.acc.gem.add(m4.multiplyMatrices(mB, mL), WHITE, 0.3); }
      if (L.flame) { const f = 1 + Math.sin(t * 23 + e.wob * 7) * 0.14; mL.compose(vP.set(-0.12, 0, 0), q.setFromEuler(eul.set(0, 0, 0.3)), vS.set(1.15, f * 1.15, 1.15)); this.acc.flame.add(m4.multiplyMatrices(mB, mL), WHITE, 0); }
      if (L.seam) { mL.compose(vP.set(0, 0.2, 0), q.identity(), vS.set(1.05, 1.08, 1)); this.acc.ring.add(m4.multiplyMatrices(mB, mL), C.fort, 0); }
      if (L.ring) {                                    // Flicker's hoop spins bright when a blink is ready and dims while it recharges
        const ready = e.blinkT <= 0;
        mL.compose(vP.set(0, 0.62, 0), q.setFromEuler(eul.set(Math.PI / 2 + 0.45, t * (ready ? 4.5 : 1.2), 0, 'YXZ')), vS.set(1.3, 1.3, 1.3));
        this.acc.ring.add(m4.multiplyMatrices(mB, mL), ready ? col : T.dark, ready ? 0.45 : 0);
      }

      // ── shadows, marks, bars
      const gx = e.x, gy = e.y;
      if (e.fly) this.groundSprite(gx, gy, r * 2.3, CELL.blob, C.shadow, 0.34);
      else if (blob) this.groundSprite(gx, gy, r * (2.5 - up * 0.5), CELL.blob, C.shadow, 0.3 - up * 0.1);
      if (e.slowF > 0 && !frozen && !e.fly) this.groundSprite(gx, gy, r * 3.0, CELL.blob, C.sap, 0.5);
      if (frozen) this.groundSprite(gx, gy, r * 3.0, CELL.spark, C.ice, 0.75, e.wob);
      if (e.phase) this.groundSprite(gx, gy, r * 2.9, CELL.dash, C.phase, 0.8, t * 1.5 + e.wob);
      if (e.fortified) this.groundSprite(gx, gy, r * 2.8, CELL.ring, C.fort, 0.85);
      if (e.capT > 0) this.groundSprite(gx, gy, r * (2.4 + (1 - e.capT / 0.25) * 1.6), CELL.ring, C.white, e.capT / 0.25);        // Bulwark: a hit was capped — a ward ripple
      if (e.draining > 0) {                                                                                                     // Hollowmaw: drinking a summon / minion's strength
        this.groundSprite(gx, gy, r * (3.2 + Math.sin(t * 9 + e.wob) * 0.4), CELL.dash, C.drain, 0.85, -t * 2);
        const dt2 = e.drainTo; if (dt2 && fancy) for (let k = 0; k < 3; k++) { const u = ((t * 1.6 + k / 3 + e.wob) % 1), x = dt2.x + (e.x - dt2.x) * u, y = dt2.y + (e.y - dt2.y) * u; this.billboard(this.air, x, 10 + (dt2.alt || 20) * (1 - u), y, 7, 7, CELL.blob, C.drain, Math.sin(u * Math.PI)); }
      }
      if (L.gold) this.groundSprite(gx, gy, r * 4.2, CELL.blob, C.gold, 0.45 + 0.15 * Math.sin(t * 7));
      const top = lift + Y * 1.25;
      if (e.regen || e.healing) this.billboard(this.over, gx + r * 0.75, top + 2, gy, r * 0.9, r * 0.9, CELL.plus, e.healing ? C.heal : C.regen, 0.75 + 0.25 * Math.sin(t * 6 + e.wob));
      if (e.castT > 0) this.groundSprite(gx, gy, r * (2 + (1 - e.castT / 0.6) * 3), CELL.ring, C.cast, e.castT / 0.6);
      if (fancy) {
        if (e.swift) this.groundSprite(gx - ca * r * 1.9, gy - sa * r * 1.9, r * 2.2, CELL.streak, C.white, 0.55, -e.a, r * 0.6);
        if (e.dotT > 0) for (let k = 0; k < 2; k++) {  // rising motes; position is a pure function of time, so no particle state
          const f = (t * 1.4 + e.wob + k * 0.5) % 1, ox = Math.sin(e.wob * 9 + k * 4) * r * 0.6;
          this.billboard(this.air, gx + ox, lift + r * (0.8 + f * 1.6), gy, r * 0.45 * (1 - f * 0.5), r * 0.45 * (1 - f * 0.5), CELL.blob, e.dotType === 'fire' ? C.fire : C.poison, 0.85 * (1 - f));
        }
        if (e.shiny || L.gold) { const f = (t * 1.7 + e.wob) % 1, a = e.wob * 5 + Math.floor(t * 1.7 + e.wob) * 2.4; this.billboard(this.air, gx + Math.cos(a) * r, lift + r * (0.6 + Math.sin(a * 1.7) * 0.5 + 0.5), gy + Math.sin(a) * r * 0.6, r * 0.9 * Math.sin(f * Math.PI), r * 0.9 * Math.sin(f * Math.PI), CELL.spark, C.gold, 1); }
      }
      if (e.shieldMax > 0 && (e.shield > 0 || e.shieldBreakT > 0)) {
        const brk = e.shield > 0 ? 0 : 1 - e.shieldBreakT / 0.45;
        this.bubble(gx, lift + Y * 0.55, gy, r * 1.42, e.shield > 0 ? e.shield / e.shieldMax : 1, Math.max(0, e.shieldFx / 0.28), brk, 0);
      }
      if (T.hpBar) {
        const w = Math.min(64, r * 1.9), hurt = e.hp < e.maxHp;
        if (hurt) { const f = e.hp / e.maxHp; this.bar(gx, top + 5, gy, w, f, f > 0.5 ? C.hp : f > 0.25 ? C.hpMid : C.hpLow, big ? 4.2 : 3.2); }
        if (e.shieldMax > 0 && (e.shield < e.shieldMax || hurt)) this.bar(gx, top + (hurt ? 11 : 5), gy, w, e.shield / e.shieldMax, C.shield, 2.4);
      }
    }

    this.minions(g, t);
    // retire rigs of bosses that are gone
    for (const [id, rig] of this.bosses) if (rig.seen !== seen) { rig.dispose(); this.bosses.delete(id); }

    this.body.end(); this.bigBody.end(); this.phase.end(); for (const k in this.acc) this.acc[k].end();
    this.ground.end(); this.air.end(); this.over.end();
    const nb = this.nBub; this.bubbles.count = nb; this.bubbles.visible = nb > 0; this.nBub = 0;
    if (nb) { this.bubbles.instanceMatrix.needsUpdate = true; this.bubbleParams.needsUpdate = true; this.bubbleMat.uniforms.uTime.value = t; }
  }

  boss(e, t, dt, seen) {
    let rig = this.bosses.get(e.id);
    if (!rig) { rig = new BOSS_RIGS[e.type](this, e); this.bosses.set(e.id, rig); }
    rig.seen = seen; rig.update(e, t, dt);
    if (this.ctx.low) this.groundSprite(e.x, e.y, e.r * 2.6, CELL.blob, this.col.shadow, 0.35);
    if (e.slowF > 0 && e.stunT <= 0) this.groundSprite(e.x, e.y, e.r * 2.8, CELL.blob, this.col.sap, 0.4);
  }

  /** Tower minions: clockwork golems marching up the road towards the slimes. */
  minions(g, t) {
    const C = this.col, batch = this.acc.golem;
    for (let i = 0; i < g.minions.length; i++) {
      const mn = g.minions[i], path = g.paths[mn.pi]; if (!path) continue;
      const s = mn.r * 0.78, a = path.segAt(Math.max(0, Math.min(path.length, mn.d))), ca = -a.ux, sa = -a.uy; // they walk against the flow
      const step = Math.sin(t * 11 + mn.d * 0.15), rock = step * 0.09;
      // waddle: rock side to side about the heading axis, with a small bob on each footfall
      mL.makeRotationX(rock); const me = mB.elements;
      me[0] = ca * s; me[1] = 0; me[2] = sa * s; me[3] = 0; me[4] = 0; me[5] = s; me[6] = 0; me[7] = 0; me[8] = -sa * s; me[9] = 0; me[10] = ca * s; me[11] = 0;
      me[12] = mn.x; me[13] = Math.abs(step) * s * 0.08; me[14] = mn.y; me[15] = 1;
      col.set(mn.t?.def?.color || '#c99a3a').lerp(WHITE, 0.35);
      batch.add(m4.multiplyMatrices(mB, mL), mn.boom ? col.lerp(C.fire, 0.35) : col, 0);
      if (this.ctx.low) this.groundSprite(mn.x, mn.y, mn.r * 2.2, CELL.blob, C.shadow, 0.3);
      if (mn.hp < mn.maxHp) this.bar(mn.x, s * 1.9 + 6, mn.y, 22, mn.hp / mn.maxHp, C.minion, 2.8);
    }
  }

  dispose() {
    for (const rig of this.bosses.values()) rig.dispose(); this.bosses.clear();
    const scene = this.ctx.scene;
    for (const b of [this.body, this.bigBody, this.phase, ...Object.values(this.acc), this.ground, this.air, this.over]) { scene.remove(b.mesh); b.mesh.geometry.dispose(); b.mesh.material.dispose?.(); b.mesh.dispose(); }
    scene.remove(this.bubbles); this.bubbles.geometry.dispose(); this.bubbleMat.dispose(); this.bubbles.dispose();
    this.geoHi.dispose(); this.geoLo.dispose(); this.gel.dispose(); this.ghost.dispose(); this.solid.dispose(); disposeAtlas();
  }
}
