/**
 * systems/enemies.js — spawning, movement, status effects, AI, bosses, leaks, plus the spatial grid and targeting.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { W, H, MAX_ENEMIES, TARGET_MODES } from '../../config.js';
import { ENEMIES, REGEN_PARENT, REGEN_RANK, SHIELD, rbe, summonType } from '../../data/enemies.js';
import { endlessScale } from '../../data/waves.js';
import { Path } from '../path.js';
import { dist2, TAU, clamp } from '../../util.js';
import { CELL, COLS, ROWS, BOSS_HP, BOSS_BASE, BOSS_GROWTH } from './common.js';

/**
 * Air lane for one road: a straight line from the road's spawn to its exit. When that line barely crosses the
 * field (spawn and exit on the same edge, as on Honeycomb Hills) flyers would be untargetable, so the lane
 * doglegs through the middle of the field instead.
 */
function airLane(path) {
  const a = path.pts[0], b = path.pts[path.pts.length - 1];
  const inside = ([x, y]) => x > 40 && y > 40 && x < W - 40 && y < H - 40;
  let on = 0;
  for (let i = 0; i <= 40; i++) if (inside([a[0] + (b[0] - a[0]) * (i / 40), a[1] + (b[1] - a[1]) * (i / 40)])) on++;
  const straight = Math.hypot(b[0] - a[0], b[1] - a[1]) * (on / 40);
  return new Path(straight >= 480 ? [a, b] : [a, [W / 2, H / 2], b]);
}

/** Wave from which the per-wave HP growth (`hpWave` in DIFFICULTIES) starts. */
export const HP_WAVE_FROM = 12;
/** 2.2: + `per` of HP per wave after wave `from` (docs/BALANCING.md "2.2: Paragons, the Watcher and stronger slimes"). */
export const LATE_SURGE = { from: 55, per: 0.01 };

export class EnemyManager {
  /** A boss's HP at a given wave (also used by the boss bar and the balance bot). */
  bossHp(type, wave) {
    return BOSS_BASE * Math.pow(Math.max(20, wave) / 20, BOSS_GROWTH) * (BOSS_HP[type] || 1) * (this.diff.bossX || this.diff.hpX) * (this.mods.has('tough') ? 1.5 : 1);
  }

  /**
   * HP multiplier for a non-boss slime. Since 2.1 it applies to every layer (a 1-HP layer becomes 1.2 HP: damage that
   * overflows into the next layer keeps this smooth), so difficulty and the wave number scale the threat without adding
   * layers — which would also add pop cash. `hpWave` grows it each wave after HP_WAVE_FROM.
   */
  enemyHpScale(def) {
    const es = endlessScale(this.wave).hp, D = this.diff;
    // the difficulty's HP multiplier phases in over the first HP_WAVE_FROM waves, so every difficulty opens the same way
    const base = 1 + (D.hpX - 1) * Math.min(1, this.wave / HP_WAVE_FROM);
    let s = base * (1 + (D.hpWave || 0) * Math.max(0, this.wave - HP_WAVE_FROM)) * es * (1 + this.G.enemyHp);
    if (def.big && this.mods.has('tough')) s *= 1.5;
    if (this.wave > 60 && def.big) s *= 1 + (this.wave - 60) * 0.02;
    // 2.2 late surge: Paragons and the Watcher arrive around wave 45–55, so the late waves grow a little faster
    if (this.wave > LATE_SURGE.from) s *= 1 + (this.wave - LATE_SURGE.from) * LATE_SURGE.per;
    return s;
  }

  enemySpeed(def, swift) { return def.speed * this.diff.speedX * endlessScale(this.wave).speed * (swift ? 1.45 : 1) * (this.mods.has('fast') ? 1.25 : 1); }

  spawnEnemy(type, pi, d, flags = {}, origin = null) {
    if (this.enemies.length >= MAX_ENEMIES) return null;
    const def = ENEMIES[type];
    let hp = def.hp, hpX = 1;
    if (def.boss) hp = this.bossHp(type, flags.bossWave || this.wave);
    // one-HP layers keep exactly 1 HP through the opening waves: 1.01 HP would take two hits from every 1-damage tower
    else if (!def.fragile && (def.hp > 1 || this.wave > HP_WAVE_FROM)) hp = def.hp * (hpX = this.enemyHpScale(def));
    if (flags.fortified) { hp *= 2; hpX *= 2; }
    const speed = this.enemySpeed(def, flags.swift);
    const e = { id: this.uid(), type, def, hp, maxHp: hp, d, pi, x: -100, y: -100, a: 0, r: def.r, baseSpeed: speed, curSpeed: speed,
      phase: !!flags.phase && !def.big, regen: !!flags.regen && !def.big, fortified: !!flags.fortified, swift: !!flags.swift,
      shiny: !def.big && !def.rare && this.rng() < 1 / 600, slowF: 0, slowT: 0, stunT: 0, dot: 0, dotT: 0, dotTick: 0, dotType: null, dotSrc: null,
      armor: def.armor || 0, brittle: false, shieldT: 0, half: false, phaseIdx: 0, aiT: 1 + this.rng() * 3, regenT: 0, origin: origin || type,
      dead: false, hitT: 0, fly: !!def.fly, alt: def.fly ? def.alt || 40 : 0, shield: 0, shieldMax: 0, shieldCd: 0, shieldFx: 0, shieldBreakT: 0,
      healing: false, blinkT: 0, blinkFx: 0, casts: 0, castT: 0, jump: 0, wob: this.rng() * TAU, rank: rbe(type), hk: 0, pumpkin: this.season?.id === 'spooky' && this.rng() < 0.15, flags };
    e.hk = e.id; // "hit key": layered children inherit it (combat.pop) so per-slime hit cooldowns (blades, minions) see one slime, not a fresh one per layer
    if (def.big) e.big = true;
    if (def.shield) e.shield = e.shieldMax = def.shield * hpX;
    if (def.summon) e.aiT = def.summon.every * (0.5 + this.rng() * 0.5);
    if (def.boss) { e.boss = true; this.boss = e; this.emit('boss', e); this.shake = 14; this.flash = 0.5; }
    if (e.fly) e.pi = pi % this.airLanes().length;
    this.pathOf(e).posAt(d, e);
    this.enemies.push(e); return e;
  }

  // ═════════════════════════ ENEMIES ═════════════════════════
  updateEnemies(dt) {
    const Wx = this.W || {}; const envSpeed = 1 + this.G.enemySpeed + (Wx.enemySpeed || 0);
    for (const e of this.enemies) {
      if (e.dead) continue;
      const path = this.pathOf(e);
      // status effects
      if (e.hitT > 0) e.hitT -= dt;
      if (e.stunT > 0) e.stunT -= dt;
      if (e.slowT > 0) { e.slowT -= dt; if (e.slowT <= 0) e.slowF = 0; }
      if (e.shieldT > 0) e.shieldT -= dt;
      if (e.dotT > 0) {
        e.dotT -= dt; e.dotTick += dt;
        if (e.dotTick >= 0.25) { e.dotTick = 0; if (!e.def.immune?.includes(e.dotType)) this.damage(e, e.dot * 0.25 * (e.big ? (1 + this.G.boss) : 1), e.dotSrc); if (e.dead) continue; }
      }
      // regen: regrow toward origin
      if (e.regen && REGEN_PARENT[e.type] && REGEN_RANK[e.type] < (REGEN_RANK[e.origin] ?? -1)) {
        e.regenT += dt;
        // regrow one layer: same HP scaling and speed modifiers as a freshly spawned slime of that type
        if (e.regenT > 2.2) { e.regenT = 0; e.type = REGEN_PARENT[e.type]; e.def = ENEMIES[e.type]; e.hp = e.maxHp = e.def.hp * (this.wave > HP_WAVE_FROM ? this.enemyHpScale(e.def) : 1) * (e.fortified ? 2 : 1); e.r = e.def.r; e.rank = rbe(e.type); e.baseSpeed = this.enemySpeed(e.def, e.swift); this.particles.burst(e.x, e.y, 5, { color: '#7CFC00', speed: 60 }); }
      }
      // shield: recharges once the slime has gone SHIELD.delay seconds without taking any damage (burn/poison ticks count)
      if (e.shieldFx > 0) e.shieldFx -= dt;
      if (e.shieldBreakT > 0) e.shieldBreakT -= dt;
      if (e.blinkFx > 0) e.blinkFx -= dt;
      if (e.bornT > 0) e.bornT -= dt;
      if (e.capT > 0) e.capT -= dt;
      if (e.shieldMax > 0 && e.shield < e.shieldMax) {
        if (e.shieldCd > 0) e.shieldCd -= dt;
        else if (this.time - (e.lastHit || -9) > SHIELD.delay) e.shield = Math.min(e.shieldMax, e.shield + e.shieldMax * SHIELD.rate * dt);
      }
      // self-healing tanks: fast regrowth that burning or poison shuts off
      if (e.def.heal) {
        e.healing = e.dotT <= 0 && e.hp < e.maxHp;
        if (e.healing) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * e.def.heal * dt);
      }
      if (e.blinkT > 0) e.blinkT -= dt;
      // movement
      let sp = e.baseSpeed * envSpeed;
      if (e.stunT > 0) sp = 0; else if (e.slowF > 0) sp *= 1 - e.slowF;
      e.curSpeed = sp;
      e.d += sp * dt;
      if (e.jump > 0) e.jump -= dt;
      // AI behaviours
      if (e.def.ai || e.boss) this.enemyAI(e, dt);
      if (e.def.summon) this.summonerAI(e, dt);
      if (e.d >= path.length) { this.leak(e); continue; }
      path.posAt(e.d, e);
    }
  }

  enemyAI(e, dt) {
    e.aiT -= dt;
    const ai = e.def.ai;
    if (ai === 'leap' && e.aiT <= 0 && e.stunT <= 0) { e.aiT = 3.5 + this.rng() * 2; e.d += 75; e.jump = 0.4; }
    else if (ai === 'heal' && e.aiT <= 0) {
      e.aiT = 2.5; this.rings.push({ x: e.x, y: e.y, r: 5, max: 90, life: 0.5, color: '#7CFC00' });
      for (const o of this.near(e.x, e.y, 90)) {
        if (o === e) continue;
        if (o.big && !o.boss) o.hp = Math.min(o.maxHp, o.hp + o.maxHp * 0.05);
        else if (REGEN_RANK[o.type] != null && !o.regen) { o.regen = true; o.origin = 'jelly'; }
      }
    } else if (ai === 'emp' && e.aiT <= 0) {
      e.aiT = 6; this.rings.push({ x: e.x, y: e.y, r: 5, max: 115, life: 0.6, color: '#ff4d6d' });
      for (const t of this.towers) if (dist2(t.x, t.y, e.x, e.y) < 115 ** 2) t.stun = 1.5;
    }
    if (e.boss) this.bossAI(e, dt);
  }

  /** Gravecallers: every few seconds raise small slimes on the road behind them (a limited number of times). */
  summonerAI(e, dt) {
    const sm = e.def.summon;
    if (e.castT > 0) e.castT -= dt;
    if (e.casts >= sm.max || e.stunT > 0) return; // a stunned caller cannot cast — the timer waits
    e.aiT -= dt;
    if (e.aiT > 0) return;
    e.aiT = sm.every; e.casts++; e.castT = 0.6;
    const type = summonType(this.wave);
    for (let i = 0; i < sm.n; i++) {
      const c = this.spawnEnemy(type, e.pi, Math.max(0, e.d - 24 - i * 14), { phase: e.phase, swift: e.swift, summoned: true });
      if (!c) break;
      c.bornT = 0.45; // renderers grow the slime out of the ground over this long
      this.fx.push({ type: 'spawn', x: c.x, y: c.y, color: '#8cff6b', r: c.r });
    }
    this.rings.push({ x: e.x, y: e.y, r: 5, max: 46, life: 0.45, color: '#8cff6b' });
  }

  bossAI(e, dt) {
    const frac = e.hp / e.maxHp, phases = e.def.phases;
    if (e.phaseIdx < phases.length && frac < phases[e.phaseIdx]) { e.phaseIdx++; this.bossPhase(e, e.phaseIdx); }
    if (e.type === 'chrono' && e.aiT <= 0) { e.aiT = 8; e.d += 35; this.particles.burst(e.x, e.y, 20, { color: '#4fc3f7', speed: 200 }); }
    if (e.type === 'hydra' && e.phaseIdx > 0 && this.time - (e.lastHit || 0) > 2) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.004 * dt);
    if (e.type === 'abyss' && e.phaseIdx === 1 && e.aiT <= 0) { e.aiT = 6; this.spawnEnemy('royal', e.pi, Math.max(0, e.d - 40), {}); }
  }

  bossPhase(e, idx) {
    this.shake = 12; this.flash = 0.3; this.emit('bossPhase', { e, idx });
    const behind = (type, n, flags = {}) => { for (let i = 0; i < n; i++) this.spawnEnemy(type, e.pi, Math.max(0, e.d - 30 - i * 14), flags); };
    if (e.type === 'hydra') {
      const early = this.wave < 40;
      if (idx === 1) { behind(early ? 'prism' : 'crystal', early ? 5 : 8); this.toast('🌿 The Hydra sprouts new heads!'); }
      if (idx === 2) { behind(early ? 'shell' : 'titan', early ? 6 : 2); e.baseSpeed *= 1.3; this.toast('🌿 The Hydra is enraged!'); }
    } else if (e.type === 'chrono') {
      e.shieldT = 2.5; e.d += 70;
      for (const t of this.towers) if (dist2(t.x, t.y, e.x, e.y) < 230 ** 2) t.stun = 2.5;
      behind(this.wave < 50 ? 'prism' : 'crystal', 3 * idx);
      this.toast('⏳ Chrono Slime warps time!');
    } else if (e.type === 'abyss') {
      if (idx === 1) { e.half = true; e.aiT = 2; this.toast('👑 The Abyss King raises a void shield! (-50% damage)'); }
      if (idx === 2) { e.half = false; e.baseSpeed *= 1.8; behind('colossus', 1); this.toast('👑 The Abyss King is ENRAGED!'); }
    }
  }

  leak(e) {
    e.dead = true;
    if (e.def.noLeak) { this.toast(`${e.def.name} escaped!`); return; }
    if (this.sandbox) return;
    let loss = e.boss ? Math.ceil(25 + 200 * (e.hp / e.maxHp)) : Math.ceil(rbe(e.type) * (e.hp / e.maxHp * 0.5 + 0.5));
    if (e.boss) this.boss = null;
    this.lives -= loss; this.leakedThisGame += loss; this.shake = Math.max(this.shake, 6);
    this.fx.push({ type: 'leak', x: e.x, y: e.y, n: loss, alt: e.alt });
    this.emit('leak', loss);
    if (this.lives <= 0) {
      if (this.G.revive && !this.reviveUsed) { this.reviveUsed = true; this.lives = this.G.revive; this.toast('🪶 Phoenix Feather! Revived!'); this.flash = 0.8; return; }
      this.lives = 0; this.gameOver(false);
    }
  }

  // ═════════════════════════ SPATIAL GRID ═════════════════════════
  buildGrid() {
    for (const c of this.grid) c.length = 0;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const cx = clamp(Math.floor(e.x / CELL) + 1, 0, COLS - 1), cy = clamp(Math.floor(e.y / CELL) + 1, 0, ROWS - 1);
      this.grid[cy * COLS + cx].push(e);
    }
  }
  /** Air lanes, one per road (same index), built on first use. Kept apart from `paths` so road logic (placement, traps, minions) never sees them. */
  airLanes() { return this.airPaths || (this.airPaths = this.paths.map(airLane)); }

  /** The Path an enemy travels on. Always use this instead of indexing game.paths (flying lanes live elsewhere). */
  pathOf(e) { return e.fly ? this.airLanes()[e.pi] : this.paths[e.pi]; }

  /**
   * Shield / blink hook: called by CombatSystem.hit with the final damage of one hit; returns what reaches HP.
   * Burn and poison ticks go straight to damage() and so bypass shields by design.
   */
  absorb(e, d, s /* , t */) {
    if (e.shield > 0) {
      const x = s?.dtype === 'energy' || s?.gaze ? SHIELD.energyX : 1, soak = Math.min(d, e.shield / x);
      e.shield -= soak * x; e.shieldCd = SHIELD.delay; d -= soak;
      if (e.shield <= 1e-6) {
        e.shield = 0; e.shieldBreakT = 0.45;
        this.fx.push({ type: 'shieldbreak', x: e.x, y: e.y, r: e.r + 6, alt: e.alt });
      } else if (e.shieldFx <= 0.12) { // one ripple per slime per ~0.15 s however fast it is being hit
        e.shieldFx = 0.28;
        if (this.fx.length < 300) this.fx.push({ type: 'shieldhit', x: e.x, y: e.y, r: e.r + 6, alt: e.alt });
      }
    } else if (e.shieldMax > 0) e.shieldCd = SHIELD.delay;
    const b = e.def.blink;
    if (b && d > 0 && e.blinkT <= 0 && e.stunT <= 0 && d >= e.maxHp * b.frac && d < e.hp) this.blink(e, b);
    return d;
  }

  /** Teleport forward along the path (never past the last stretch before the gate). */
  blink(e, b) {
    const path = this.pathOf(e), x = e.x, y = e.y, to = Math.min(e.d + b.dist, path.length - 30);
    e.blinkT = b.cd;
    if (to <= e.d) return;
    e.d = to; path.posAt(e.d, e); e.blinkFx = 0.35;
    this.fx.push({ type: 'teleport', x, y, x2: e.x, y2: e.y, color: e.def.color, r: e.r });
  }

  /** Enemies whose body intersects circle (x,y,r). groundOnly skips flying enemies (traps, minions, ground pounds). */
  near(x, y, r, groundOnly = false) {
    const out = [], pad = 60;
    const x0 = clamp(Math.floor((x - r - pad) / CELL) + 1, 0, COLS - 1), x1 = clamp(Math.floor((x + r + pad) / CELL) + 1, 0, COLS - 1);
    const y0 = clamp(Math.floor((y - r - pad) / CELL) + 1, 0, ROWS - 1), y1 = clamp(Math.floor((y + r + pad) / CELL) + 1, 0, ROWS - 1);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) for (const e of this.grid[cy * COLS + cx]) {
      if (!e.dead && !(groundOnly && e.fly) && dist2(x, y, e.x, e.y) <= (r + e.r) ** 2) out.push(e);
    }
    return out;
  }
  onScreen(e) { return e.x > -5 && e.y > -5 && e.x < W + 5 && e.y < H + 5; }

  pickTarget(t, list) {
    const mode = TARGET_MODES[t.target]; let best = null, bv = -Infinity;
    for (const e of list) {
      if (e.dead || (e.phase && !t.eff.detect) || !this.onScreen(e)) continue;
      const rem = this.pathOf(e).length - e.d;
      const v = mode === 'first' ? -rem : mode === 'last' ? rem : mode === 'strong' ? e.rank * 1000 + e.hp : -dist2(t.x, t.y, e.x, e.y);
      if (v > bv) { bv = v; best = e; }
    }
    return best;
  }
}
