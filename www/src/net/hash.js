/**
 * net/hash.js — a cheap fingerprint of the simulation, compared between peers every N steps to detect desync.
 *
 * It mixes the exact IEEE-754 bits of the numbers that matter (no rounding: a desync starts as a 1-ulp difference
 * and grows), but never ids (they come from a page-wide counter and differ between browsers) and nothing cosmetic
 * (particles, fx, shake, flash). Cost: one pass over towers and enemies — well under 0.1 ms for 1,000 slimes.
 */
const F = new Float64Array(1), U = new Uint32Array(F.buffer);

export class Hasher {
  constructor() { this.a = 0x811c9dc5; this.b = 0x9747b28c; }
  u(v) { v |= 0; this.a = Math.imul(this.a ^ v, 16777619); this.b = Math.imul(this.b ^ (v >>> 0), 0x5bd1e995) ^ (this.b >>> 13); return this; }
  n(v) { F[0] = typeof v === 'number' ? v : (v ? 1 : 0); return this.u(U[0]).u(U[1]); }
  s(str) { str = String(str ?? ''); for (let i = 0; i < str.length; i++) this.u(str.charCodeAt(i)); return this.u(str.length); }
  hex() { return ((this.a >>> 0).toString(16).padStart(8, '0') + (this.b >>> 0).toString(16).padStart(8, '0')); }
}

/** 16-hex-digit hash of the game at lockstep step `s`. */
export function stateHash(game, s = 0) {
  const h = new Hasher();
  h.u(s).n(game.time).u(game.wave).n(game.waveActive).n(game.lives).n(game.cash).n(game.cash2 || 0).n(game.spawnT).u(game.queue.length)
    .n(game.speed).n(game.paused).n(game.over).n(game.altPath).n(game.leakedThisGame).s(game.weather);
  h.u(game.towers.length);
  for (const t of game.towers) {
    h.s(t.def.id).n(t.x).n(t.y).u(t.tiers[0]).u(t.tiers[1]).u(t.tiers[2]).u(t.owner || 0).u(t.target).n(t.cd).n(t.dmgDone).n(t.pops).n(t.spent || 0)
      .n(t.paragon || 0).n(t.pxp || 0).n(t.offerPts || 0).n(t.heat || 0);
    for (const k in t.abilityCds) h.n(t.abilityCds[k]);
  }
  h.u(game.enemies.length);
  for (const e of game.enemies) h.s(e.type).n(e.d).n(e.hp).u(e.pi).n(e.shield || 0).n(e.dead);
  h.u(game.projectiles.length).u(game.shells.length).u(game.traps.length).u(game.minions.length).u((game.zones || []).length).u((game.summons || []).length).u(game.delayed.length);
  for (const s2 of game.summons || []) h.n(s2.x).n(s2.y).n(s2.life);
  return h.hex();
}

/** Hash of the content both peers must share: version, game data and the simulation's own code. */
export function contentHash(parts) {
  const h = new Hasher();
  for (const p of parts) h.s(typeof p === 'string' ? p : safeJson(p));
  return h.hex();
}
function safeJson(v) { try { return JSON.stringify(v, (k, x) => (typeof x === 'function' ? String(x) : x)); } catch { return String(v); } }

/** Source of every method of the Game class (systems are mixed into its prototype): catches code changes too. */
export function codeFingerprint(GameClass) {
  const out = [];
  for (const k of Object.getOwnPropertyNames(GameClass.prototype).sort()) {
    const d = Object.getOwnPropertyDescriptor(GameClass.prototype, k);
    out.push(k, String(d.value || d.get || ''));
  }
  return out.join('\n');
}
