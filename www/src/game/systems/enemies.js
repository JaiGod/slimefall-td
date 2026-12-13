/**
 * systems/enemies.js — spawning, movement, status effects, AI, bosses, leaks, plus the spatial grid and targeting.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { W, H, MAX_ENEMIES, TARGET_MODES } from '../../config.js';
import { ENEMIES, REGEN_PARENT, REGEN_RANK, rbe } from '../../data/enemies.js';
import { endlessScale } from '../../data/waves.js';
import { dist2, TAU, clamp } from '../../util.js';
import { nextId, CELL, COLS, ROWS, BOSS_HP } from './common.js';

export class EnemyManager {
  enemyHpScale(def) {
    const es = endlessScale(this.wave).hp;
    let s = this.diff.hpX * es * (1 + this.G.enemyHp);
    if (def.big && this.mods.has('tough')) s *= 1.5;
    if (this.wave > 60 && def.big) s *= 1 + (this.wave - 60) * 0.02;
    return s;
  }

  spawnEnemy(type, pi, d, flags = {}, origin = null) {
    if (this.enemies.length >= MAX_ENEMIES) return null;
    const def = ENEMIES[type];
    let hp = def.hp;
    if (def.boss) hp = 520 * Math.pow(Math.max(20, flags.bossWave || this.wave) / 20, 2.3) * (BOSS_HP[type] || 1) * this.diff.hpX * (this.mods.has('tough') ? 1.5 : 1);
    else if (def.hp > 1) hp = def.hp * this.enemyHpScale(def);
    if (flags.fortified) hp *= 2;
    let speed = def.speed * this.diff.speedX * endlessScale(this.wave).speed * (flags.swift ? 1.45 : 1) * (this.mods.has('fast') ? 1.25 : 1);
    const e = { id: nextId(), type, def, hp, maxHp: hp, d, pi, x: -100, y: -100, a: 0, r: def.r, baseSpeed: speed, curSpeed: speed,
      phase: !!flags.phase && !def.big, regen: !!flags.regen && !def.big, fortified: !!flags.fortified, swift: !!flags.swift,
      shiny: !def.big && !def.rare && this.rng() < 1 / 600, slowF: 0, slowT: 0, stunT: 0, dot: 0, dotT: 0, dotTick: 0, dotType: null, dotSrc: null,
      armor: def.armor || 0, brittle: false, shieldT: 0, half: false, phaseIdx: 0, aiT: 1 + this.rng() * 3, regenT: 0, origin: origin || type,
      dead: false, hitT: 0, fly: !!def.fly, shield: 0, shieldMax: 0, jump: 0, wob: this.rng() * TAU, rank: rbe(type), pumpkin: this.season?.id === 'spooky' && this.rng() < 0.15, flags };
    if (def.boss) { e.boss = true; this.boss = e; this.emit('boss', e); this.shake = 14; this.flash = 0.5; }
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
        if (e.regenT > 2.2) { e.regenT = 0; e.type = REGEN_PARENT[e.type]; e.def = ENEMIES[e.type]; e.hp = e.maxHp = e.def.hp; e.r = e.def.r; e.rank = rbe(e.type); e.baseSpeed = e.def.speed * this.diff.speedX * (e.swift ? 1.45 : 1); this.particles.burst(e.x, e.y, 5, { color: '#7CFC00', speed: 60 }); }
      }
      // movement
      let sp = e.baseSpeed * envSpeed;
      if (e.stunT > 0) sp = 0; else if (e.slowF > 0) sp *= 1 - e.slowF;
      e.curSpeed = sp;
      e.d += sp * dt;
      if (e.jump > 0) e.jump -= dt;
      // AI behaviours
      if (e.def.ai || e.boss) this.enemyAI(e, dt);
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
  /** The Path an enemy travels on. Always use this instead of indexing game.paths (flying lanes live elsewhere). */
  pathOf(e) { return this.paths[e.pi]; }

  /** Shield hook: called by CombatSystem.hit with the final damage; returns the damage that reaches the enemy's HP. */
  absorb(e, d /* , s, t */) { return d; }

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
