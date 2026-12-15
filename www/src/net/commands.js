/**
 * net/commands.js — player commands between the game's dispatcher and the wire.
 *
 * The game funnels every player action through `game.cmd(type, args)` (systems/commands.js). Online, session.js
 * sets `game.cmdRouter`, so those calls arrive here (`fromGame`) instead of running: we translate them to wire form,
 * check them, and hand them to the lockstep, which stamps them with a future step. At that step every peer runs
 * `execute()`, which translates back and calls `game.exec(type, args)` — the very same code a solo game runs.
 *
 * Wire form differs from the game's in one way: towers travel as positions `[x, y]` (exact doubles; JSON round-trips
 * them exactly) because tower ids come from a page-wide counter and are not equal on two machines.
 *
 * `allowed()` decides from the game state *at the execution step* whether this player may do this: the tower
 * exists and is theirs, the command is host-only, the host's permissions allow guests to drive the clock / waves /
 * sandbox tools. Every peer has the same state, so every peer reaches the same verdict — a hacked guest that sends
 * "sell the host's tower" is rejected by the host's game and by its own.
 */
import { HOST_ONLY, GLOBAL_CMDS, SANDBOX_CMDS, CMD } from './protocol.js';

// guests may not use the sandbox spawner unless the host ticks it in the lobby (S10.4: it is the heaviest command)
export const DEFAULT_PERMS = Object.freeze({ waves: true, speed: true, pause: true, sandbox: false });
export const MAX_SPAWN_QUEUE = 3000;            // S10.4: slimes waiting to spawn, beyond which `spawn` is refused

/** The tower standing exactly at `ref` (towers never overlap, so a position is a unique key). */
export function towerAt(game, ref) {
  if (!Array.isArray(ref)) return null;
  const [x, y] = ref;
  for (const t of game.towers) if (t.x === x && t.y === y) return t;
  return null;
}
export const refOf = (t) => [t.x, t.y];
/** Placement coordinates are rounded so refs stay short on the wire (and identical everywhere). */
export const roundPos = (v) => Math.round(v * 100) / 100;

const TOWER_CMDS = new Set(['upgrade', 'sell', 'target', 'ability', 'fuse', 'offer', 'ascend']);

/** Deterministic permission check (same answer on every peer). Returns '' when allowed, else a reason. */
export function allowed(game, player, type, args, perms = DEFAULT_PERMS, hostPlayer = 0) {
  if (HOST_ONLY.has(type)) return player === hostPlayer ? '' : 'host-only';
  if (game.over && type !== 'pause' && type !== 'speed') return 'over';
  const g = GLOBAL_CMDS[type];
  if (g && player !== hostPlayer && !perms[g]) return 'perm';
  if (SANDBOX_CMDS.has(type) && !game.sandbox) return 'not-sandbox';
  if (type === 'spawn' && game.queue.length >= MAX_SPAWN_QUEUE) return 'flood';
  if (TOWER_CMDS.has(type)) {
    const t = towerAt(game, args.t);
    if (!t) return 'no-tower';
    if ((t.owner || 0) !== player) return 'not-owner';
    if (args.v) for (const ref of args.v) { const v = towerAt(game, ref); if (!v || (v.owner || 0) !== player) return 'not-owner'; }
  }
  return '';
}

/**
 * UI → wire. `a` are the game's own command args (tower ids). Returns [type, wireArgs] or null when the command
 * cannot be expressed (unknown tower, unknown type, bad numbers).
 */
export function fromGame(game, type, a = {}) {
  a = a || {};
  const ref = (id) => { const t = game.towers.find((x) => x.id === id); return t ? refOf(t) : null; };
  let w;
  switch (type) {
    case 'place': case 'hero': w = { id: String(a.id), x: roundPos(+a.x), y: roundPos(+a.y) }; break;
    case 'upgrade': w = { t: ref(a.tower), path: a.path }; break;
    case 'sell': case 'fuse': w = { t: ref(a.tower) }; break;
    case 'target': w = { t: ref(a.tower), mode: a.mode }; break;
    case 'ability': w = { t: ref(a.tower), name: String(a.name) }; break;
    case 'offer': case 'ascend': case 'paragon': type = type === 'paragon' ? 'ascend' : type; w = { t: ref(a.tower), v: (a.victims || []).map(ref) }; break;
    case 'power': w = { id: String(a.id) }; break;
    case 'wave': case 'next': case 'clear': case 'cooldowns': case 'duck': w = {}; break;
    case 'auto': w = { on: !!a.on }; break;
    case 'speed': w = { v: a.v }; break;
    case 'pause': w = { v: !!a.v }; break;
    case 'spawn': w = { type: String(a.type), n: Math.max(1, Math.min(200, Math.floor(+a.n || 1))), flags: { phase: !!a.flags?.phase, regen: !!a.flags?.regen, fortified: !!a.flags?.fortified } }; break;
    case 'setWave': w = { wave: Math.max(1, Math.min(500, Math.floor(+a.wave || 1))) }; break;
    default: return null;
  }
  return Object.hasOwn(CMD, type) && CMD[type](w) ? [type, w] : null;
}

/** Wire → the game's args (this peer's tower ids). */
function toGame(game, a, player) {
  const o = { ...a, player };
  if (a.t) { o.tower = towerAt(game, a.t)?.id; delete o.t; }
  if (a.v) { o.victims = a.v.map((r) => towerAt(game, r)?.id); delete o.v; }
  return o;
}

/**
 * Apply one command for `player`. Returns the action's result (falsy if it did nothing). Never throws: both peers
 * run the same code on the same state, so a throw would happen on both — but it must not kill the network loop.
 */
export function execute(game, player, type, args, perms = DEFAULT_PERMS, hostPlayer = 0) {
  if (allowed(game, player, type, args, perms, hostPlayer)) return false;
  const prev = game.activePlayer;
  game.activePlayer = game.cfg?.coop ? player : 0;
  try {
    let r;
    if (type === 'speed') { game.speed = args.v; r = true; }
    else if (type === 'pause') { game.paused = args.v; r = true; }
    else if (type === 'duck') { r = game.waveActive ? (game.spawnEnemy('duck', 0, 0, {}), true) : false; }
    else if (typeof game.exec === 'function' && game.cmdTypes?.has?.(type)) r = game.exec(type, toGame(game, args, player));
    else r = legacy(game, type, args);
    // a new tower belongs to whoever built it (the game itself only tracks owners in local co-op)
    if (r && typeof r === 'object' && (type === 'place' || type === 'hero' || type === 'fuse')) r.owner = player;
    return r;
  } catch (err) {
    console.warn('[net] command failed', type, err);
    return false;
  } finally { game.activePlayer = prev; }
}

/** Direct system calls, for a game build without the `exec` dispatcher. */
function legacy(game, type, a) {
  const t = a.t ? towerAt(game, a.t) : null, vs = () => a.v.map((r) => towerAt(game, r)).filter(Boolean);
  switch (type) {
    case 'place': return game.placeTower(a.id, a.x, a.y);
    case 'hero': return game.placeHero(a.id, a.x, a.y);
    case 'upgrade': return game.upgrade(t, a.path);
    case 'sell': return game.sell(t);
    case 'target': t.target = a.mode; return true;
    case 'ability': { const ab = t.abilities?.find((x) => x.name === a.name); return ab ? game.useAbility(t, ab) : false; }
    case 'fuse': return game.fuse(t);
    case 'offer': return game.sacrifice(t, vs());
    case 'ascend': return typeof game.ascend === 'function' ? game.ascend(t, vs()) : false;
    case 'power': return game.usePower(a.id);
    case 'wave': return game.startWave();
    case 'next': return game.sendNext();
    case 'auto': game.autoStart = a.on; if (a.on && !game.waveActive && !game.over) game.startWave(); return true;
    case 'clear': game.enemies.forEach((e) => (e.dead = true)); game.queue = []; return true;
    case 'cooldowns': game.towers.forEach((x) => Object.keys(x.abilityCds).forEach((k) => (x.abilityCds[k] = 0))); return true;
    case 'setWave': game.wave = a.wave - 1; return true;
    default: return false;
  }
}
