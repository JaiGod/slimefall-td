/**
 * systems/commands.js — every player action as one serialisable command: `game.cmd(type, args)`.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 *
 * The HUD never calls the action methods directly; it calls `game.cmd`. Arguments are plain JSON (towers are named by
 * `id`, a per-game counter, so two machines replaying the same commands at the same step agree). A lockstep network
 * layer can set `game.cmdRouter = (type, args) => …` to queue commands for a later step and then run them with
 * `game.exec(type, args)` on every peer. Commands use only game state and their arguments (never Math.random or UI
 * state). The full list and argument shapes: docs/handoff/v22-gameplay.md §5.
 *
 * `player` (0 or 1) is whose wallet pays: in co-op (local or online) player 1 is the second wallet `cash2`.
 */
import { TOWER_MAP } from '../../data/towers.js';
import { ENEMIES } from '../../data/enemies.js';
import { HERO_MAP } from '../../data/heroes.js';
import { TARGET_MODES, W, H } from '../../config.js';

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const SANDBOX_ONLY = new Set(['spawn', 'setWave', 'clear', 'cooldowns', 'cash']);
/** Every command type `exec` understands (net/commands.js reads `game.cmdTypes`). 'paragon' is an alias of 'ascend'. */
export const CMD_TYPES = new Set(['place', 'hero', 'upgrade', 'sell', 'target', 'ability', 'power', 'fuse', 'offer', 'ascend', 'paragon', 'wave', 'next', 'auto', 'speed', 'pause', 'duck', ...SANDBOX_ONLY]);

export class CommandSystem {
  /** Entry point for the UI. Routed through `cmdRouter` when a network layer is attached. */
  cmd(type, args = {}) { return this.cmdRouter ? this.cmdRouter(type, args) : this.exec(type, args); }

  get cmdTypes() { return CMD_TYPES; }

  towerById(id) { return this.towers.find((t) => t.id === id) || null; }

  /** Run `fn` with `player`'s wallet active (co-op). */
  asPlayer(player, fn) {
    const prev = this.activePlayer; this.activePlayer = player === 1 && (this.cfg.coop || this.cfg.net || this.cfg.online) ? 1 : 0;
    try { return fn(); } finally { this.activePlayer = prev; }
  }

  /** Validate and perform one command. Returns the action's result (a tower, true/false, a number) or false if invalid. */
  exec(type, a = {}) {
    if (!a || typeof a !== 'object') return false;
    if (SANDBOX_ONLY.has(type) && !this.sandbox) return false;
    const T = (k = 'tower') => this.towerById(a[k]);
    const P = num(a.player) ? a.player : null;
    switch (type) {
      case 'place': {
        if (!TOWER_MAP[a.id] || !num(a.x) || !num(a.y) || a.x < 0 || a.y < 0 || a.x > W || a.y > H) return false;
        const t = this.asPlayer(P ?? this.activePlayer, () => this.placeTower(a.id, a.x, a.y));
        if (t) { const s = this.session; (s.built ||= {})[t.def.id] = (s.built[t.def.id] || 0) + 1; if (t.def.cat === 'siege') s.siegeBuilt = (s.siegeBuilt || 0) + 1; }
        return t;
      }
      case 'hero': if (!HERO_MAP[a.id] || !num(a.x) || !num(a.y)) return false; return this.asPlayer(P ?? this.activePlayer, () => this.placeHero(a.id, a.x, a.y));
      case 'upgrade': { const t = T(); if (!t || ![0, 1, 2].includes(a.path)) return false; return this.asPlayer(P ?? t.owner, () => this.upgrade(t, a.path)); }
      case 'sell': { const t = T(); return t ? this.sell(t) : false; }
      case 'target': { const t = T(); if (!t || !Number.isInteger(a.mode) || a.mode < 0 || a.mode >= TARGET_MODES.length) return false; t.target = a.mode; return true; }
      case 'ability': { const t = T(), ab = t?.abilities.find((x) => x.name === a.name); return ab ? this.useAbility(t, ab) : false; }
      case 'power': return typeof a.id === 'string' ? this.asPlayer(P ?? 0, () => this.usePower(a.id)) : false;
      case 'fuse': { const t = T(); return t ? this.asPlayer(P ?? t.owner, () => this.fuse(t)) : false; }
      case 'offer': { const t = T(), v = this.idList(a.victims); return t && v ? this.sacrifice(t, v) : false; }
      case 'paragon': case 'ascend': { const t = T(), v = this.idList(a.victims); return t && v ? this.ascend(t, v) : false; }
      case 'wave': return this.startWave();
      case 'next': return this.sendNext();
      case 'speed': if (!Number.isInteger(a.v) || a.v < 1 || a.v > (this.sandbox ? 5 : 3)) return false; this.speed = a.v; return true;
      case 'pause': this.paused = !!a.v; return true;
      case 'duck': return this.waveActive ? !!this.spawnEnemy('duck', 0, 0, {}) : false; // the "quack" easter egg
      case 'auto': this.autoStart = !!a.on; if (this.autoStart && !this.waveActive && !this.over) this.startWave(); return true;
      // ── sandbox ──
      case 'spawn': return this.sandboxSpawn(a.type, a.n, a.flags);
      case 'setWave': if (!num(a.wave)) return false; this.wave = Math.max(0, Math.min(499, Math.floor(a.wave) - 1)); return true;
      case 'clear': for (const e of this.enemies) e.dead = true; this.queue = []; return true;
      case 'cooldowns': for (const t of this.towers) for (const k of Object.keys(t.abilityCds)) t.abilityCds[k] = 0; return true;
      case 'cash': return true; // sandbox wallets are unlimited; kept so a peer can send it without error
      default: return false;
    }
  }

  /** Tower ids → towers (all must exist and be distinct), or null. */
  idList(ids) {
    if (!Array.isArray(ids) || ids.length > 200) return null;
    const out = [];
    for (const id of ids) { const t = this.towerById(id); if (!t || out.includes(t)) return null; out.push(t); }
    return out;
  }

  /** Sandbox: queue `n` slimes of `type` on alternating roads. */
  sandboxSpawn(type, n, flags = {}) {
    const def = ENEMIES[type]; if (!def || !num(n)) return false;
    // at most 200 per command and 3,000 queued in all: a peer cannot freeze the host by flooding the queue (security S10.4)
    n = Math.min(Math.max(1, Math.min(200, Math.floor(n))), Math.max(0, 3000 - this.queue.length)); if (!n) return false;
    const f = { phase: !!flags?.phase, regen: !!flags?.regen, fortified: !!flags?.fortified, bossWave: this.wave || 20 };
    for (let i = 0; i < n; i++) this.queue.unshift({ t: this.spawnT + i * 0.15, type, flags: f, pi: i % this.paths.length });
    this.queue.sort((p, q) => q.t - p.t); this.waveActive = true;
    return n;
  }
}
