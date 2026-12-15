/**
 * net/lockstep.js — deterministic lockstep over any message transport.
 *
 * Every peer runs the same Game from the same seed and config. Players never send state, only *commands*, each
 * stamped with the step at which it executes: a few steps in the future (the input delay, ~100 ms, adaptive to the
 * round-trip time), so it reaches every peer before anyone needs it.
 *
 * Inputs flow as a stream of contiguous segments per player: `{ t: 'in', p, a, b, s, c }` says "player p's commands
 * for every step in (a, b] are exactly c" (c may be empty — that is the common case: it just moves p's horizon).
 * Step n may run only when every active player's horizon is ≥ n. Segments that arrive out of order wait until the
 * gap before them is filled; duplicates are ignored; an overlapping resend (after a reconnect) contributes only
 * what is past the horizon. So the engine is correct over reliable-ordered channels (WebRTC) and over the
 * lossy-latency-reordering fake transport the Node test uses.
 *
 * Within a step, commands run in player order, then in the order the player issued them — the same on every peer.
 * Pause and game speed are commands too, so the shared clock is part of the deterministic state.
 *
 * Every `hashEvery` steps each peer hashes its state (hash.js) and sends it; a mismatch is a desync. The host then
 * resynchronises: it sends a checkpoint (`ckpt`) and issues the host-only command `$resync` into its own input
 * stream; at that step every peer (host included) rebuilds its game from the checkpoint. Because the rebuild is
 * itself a step of the lockstep, all peers rebuild at exactly the same point and continue identically.
 */
import { CMD, HOST_ONLY, MAX_CMDS_PER_MSG, MAX_AHEAD, MAX_QUEUED } from './protocol.js';
import { stateHash } from './hash.js';
import { execute } from './commands.js';

export const STEP = 1 / 60;
const PER_STEP = MAX_CMDS_PER_MSG / 2;

export class Lockstep {
  /**
   * @param o.game       the Game (same seed / cfg on every peer)
   * @param o.me         my player index (host = 0)
   * @param o.players    active player indices, e.g. [0, 1]
   * @param o.send       (msg) → void: deliver to every other peer (session.js relays through the host for 3+)
   * @param o.perms      what guests may do (commands.js DEFAULT_PERMS)
   * @param o.snapshot   () → checkpoint object (host only; default: game.serialize())
   * @param o.rebuild    (cp, step) → void: replace the game state with the checkpoint (session.js / the test)
   * @param o.onEvent    (type, data) → void: 'desync', 'resynced', 'fatal', 'drop', 'rejected', 'cmd'
   */
  constructor(o) {
    this.game = o.game; this.me = o.me; this.host = 0;
    this.players = [...o.players].sort((a, b) => a - b);
    this.send = o.send; this.perms = o.perms; this.onEvent = o.onEvent || (() => {});
    this.snapshot = o.snapshot || (() => this.game.serialize());
    this.rebuild = o.rebuild || null;
    this.hashEvery = o.hashEvery || 30;
    this.delayMs = o.delayMs ?? 100;
    this.maxCatchup = o.maxCatchup || 0.1;          // seconds of backlog we are willing to fast-forward
    this.s = 0;                                      // steps executed so far; the next step to run has index s
    this.acc = 0;                                    // fractional steps owed by the wall clock
    this.horizon = {}; this.segs = {}; this.lastS = {}; this.lastT = {};
    for (const p of this.players) { this.horizon[p] = -1; this.segs[p] = new Map(); this.lastS[p] = 0; this.lastT[p] = 0; }
    this.cmds = new Map();                           // step → [[player, type, args], …] in arrival order
    this.queued = {};                                // player → commands waiting (bounded, S10.1)
    this.pending = [];                               // my commands not yet sent
    this.history = [];                               // every command I sent (for resends after a reconnect)
    this.hashes = new Map();                         // step → { [player]: hash }
    this.ckpts = new Map();                          // resync id → checkpoint
    this.resyncs = []; this.nextResync = 1 + ((Math.random() * 1e6) | 0);
    this.stallT = 0; this.waiting = [];              // who we are waiting for (UI)
    this.stats = { stepped: 0, rejected: 0, desyncs: 0, resyncs: 0, maxBehind: 0 };
    this.dead = false;
    // the shared clock lives here, not on the game: anything local that pokes game.paused / speed / autoStart (a
    // pause menu, a scouting sheet, an old key binding) is undone at the next step, so it cannot cause a desync
    this.clock = { speed: this.game.speed || 1, paused: !!this.game.paused, auto: !!this.game.autoStart };
  }

  get rate() { return this.clock.paused || this.game.over ? 1 : this.clock.speed || 1; }
  /** Input delay in steps at the current game speed (a faster game needs more steps for the same milliseconds). */
  get delay() { return Math.max(2, Math.ceil((this.delayMs * 60 * this.rate) / 1000)); }

  // ───────────── my input ─────────────
  /** Queue a command of mine. Returns the step it will execute at, or -1 if it is malformed / not mine to give. */
  issue(type, args = {}) {
    if (this.dead || !Object.hasOwn(CMD, type) || !CMD[type](args)) return -1;
    if (HOST_ONLY.has(type) && this.me !== this.host) return -1;
    const last = this.pending.length ? this.pending[this.pending.length - 1][0] : 0;
    let at = Math.max(this.s + this.delay, this.horizon[this.me] + 1, last);
    // at most PER_STEP commands share a step, so a message boundary can always fall between two steps
    if (at === last && this.pending.filter((c) => c[0] === last).length >= PER_STEP) at++;
    this.pending.push([at, type, args]);
    this.flush();
    return at;
  }

  /** Announce my inputs up to `s + delay - 1` (and any queued commands). Cheap; called every frame and on issue. */
  flush() {
    if (this.dead) return;
    const me = this.me, a = this.horizon[me];
    const target = Math.max(a, this.s + this.delay - 1);
    if (target === a && !this.pending.length) return;
    const list = this.pending; this.pending = [];
    for (const c of list) { this.addCmd(c[0], me, c[1], c[2]); this.history.push(c); }
    // S10.10: keep ~10 s of my own history. While the link is down the lockstep stalls within one input delay, so a
    // rejoin never needs more; anything older is recovered by a checkpoint resync instead
    if (this.history.length > 64 && this.history[0][0] < this.s - MAX_AHEAD) this.history = this.history.filter((c) => c[0] >= this.s - MAX_AHEAD);
    this.horizon[me] = Math.max(target, list.length ? list[list.length - 1][0] : a);
    this.emitRange(a, this.horizon[me], list);
  }

  /** Send `list` (sorted by step, all in (a, top]) as contiguous `in` messages of ≤ MAX_CMDS_PER_MSG commands. */
  emitRange(a, top, list) {
    let i = 0;
    do {
      let chunk = list.slice(i, i + MAX_CMDS_PER_MSG), b = top;
      if (i + chunk.length < list.length) {
        const last = chunk[chunk.length - 1][0];
        if (list[i + chunk.length][0] === last) { chunk = chunk.filter((c) => c[0] !== last); b = last - 1; } else b = last;
      }
      i += chunk.length;
      this.send({ t: 'in', p: this.me, a, b, s: this.s, c: chunk });
      a = b;
    } while (a < top || i < list.length);
  }

  addCmd(step, p, type, args) {
    let l = this.cmds.get(step); if (!l) this.cmds.set(step, (l = []));
    l.push([p, type, args]);
  }

  // ───────────── their input ─────────────
  /** A validated `in` message whose sender session.js has already checked may speak for player m.p. */
  receiveInput(m, now = 0) {
    const p = m.p;
    if (this.dead || p === this.me || !(p in this.horizon)) return;
    this.lastS[p] = m.s; this.lastT[p] = now;
    const h = this.horizon[p];
    if (m.b <= h) return;                                     // duplicate
    // S10.1: nobody legitimately schedules (or announces) more than MAX_AHEAD steps ahead; a flood of far-future
    // commands would otherwise sit in memory forever
    if (m.b > this.s + MAX_AHEAD + 60 || m.c.some((c) => c[0] > this.s + MAX_AHEAD)) { this.onEvent('violation', { p, why: 'ahead' }); return; }
    if (m.a > h) {                                            // a gap before it: keep for later (bounded)
      if (this.segs[p].size < 1024) this.segs[p].set(m.a, m);
      return;
    }
    this.take(p, m);
    // drain segments that now connect
    for (let next = this.segs[p].get(this.horizon[p]); next; next = this.segs[p].get(this.horizon[p])) {
      this.segs[p].delete(next.a); this.take(p, next);
    }
    for (const [a, sm] of this.segs[p]) if (sm.b <= this.horizon[p]) this.segs[p].delete(a);
  }
  take(p, m) {
    const h = this.horizon[p];
    for (const c of m.c) if (c[0] > h && c[0] > this.s - 1) {
      if ((this.queued[p] = (this.queued[p] || 0) + 1) > MAX_QUEUED) { this.onEvent('violation', { p, why: 'queue' }); continue; }
      this.addCmd(c[0], p, c[1], c[2]);
    }
    this.horizon[p] = Math.max(h, m.b);
  }

  /** A checkpoint from the host (session.js only passes these on from the host). */
  receiveCheckpoint(id, cp) { if (this.ckpts.size > 4) this.ckpts.delete(this.ckpts.keys().next().value); this.ckpts.set(id, cp); }

  receiveHash(p, s, h) {
    if (!(p in this.horizon) || p === this.me || s > this.s + MAX_AHEAD || s < this.s - 60 * this.hashEvery) return;   // S10.1: never stored far ahead
    let o = this.hashes.get(s); if (!o) this.hashes.set(s, (o = {}));
    o[p] = h; this.checkHash(s);
  }
  checkHash(s) {
    const o = this.hashes.get(s), mine = o?.[this.me]; if (!mine) return;
    for (const p of this.players) {
      if (p === this.me || o[p] === undefined) continue;
      if (o[p] !== mine) { o.bad = true; this.stats.desyncs++; this.onEvent('desync', { s, p, mine, theirs: o[p] }); return; }
    }
  }

  // ───────────── reconnect ─────────────
  /** After a new channel opens: tell the others how far I have their input; they resend from there. */
  rejoinMsg() { const o = this.players.find((p) => p !== this.me); return { t: 'rejoin', got: o === undefined ? -1 : this.horizon[o], s: this.s }; }
  /** The peer says it has my input up to `got`: resend everything after that as one contiguous range. */
  resendFrom(got) {
    if (this.resyncPending && this.ckpts.has(this.resyncPending)) this.send({ t: 'ckpt', id: this.resyncPending, cp: this.ckpts.get(this.resyncPending) });
    const top = this.horizon[this.me]; if (got >= top || got < -1) return false;
    if (got < this.s - MAX_AHEAD && this.s > MAX_AHEAD) return false;   // too old to replay: the caller resyncs
    this.emitRange(got, top, this.history.filter((c) => c[0] > got));
    return true;
  }

  // ───────────── running ─────────────
  /** Can step `n` run? (every active player's input is in, and a checkpoint it needs has arrived) */
  ready(n) {
    this.waiting.length = 0;
    for (const p of this.players) if (this.horizon[p] < n) this.waiting.push(p);
    if (this.waiting.length) return false;
    const l = this.cmds.get(n);
    if (l) for (const c of l) if (c[1] === '$resync' && c[0] === this.host && !this.ckpts.has(c[2].id)) { this.waiting.push(this.host); return false; }
    return true;
  }

  /** Run step `s` (commands, then the simulation). Returns false if it cannot run yet. */
  stepOnce() {
    const n = this.s;
    if (this.dead || !this.ready(n)) return false;
    this.inSim = true;
    try { this.runStep(n); } finally { this.inSim = false; }
    return true;
  }
  runStep(n) {
    const ck = this.clock; let g = this.game;
    g.speed = ck.speed; g.paused = ck.paused; g.autoStart = ck.auto;
    const l = this.cmds.get(n);
    if (l) {
      this.cmds.delete(n);
      l.sort((x, y) => x[0] - y[0]);                 // stable: player order, then issue order
      for (const [p, type, args] of l) {
        if (this.queued[p]) this.queued[p]--;
        if (!this.players.includes(p)) continue;   // a player dropped earlier
        if (type === '$resync') { if (p === this.host) this.applyResync(args.id, n); continue; }
        if (type === '$drop') { if (p === this.host) this.dropPlayer(args.p); continue; }
        const ok = execute(this.game, p, type, args, this.perms, this.host);
        if (!ok) this.stats.rejected++;
        this.onEvent('cmd', { p, type, args, ok, step: n });
      }
    }
    ck.speed = g.speed; ck.paused = g.paused; ck.auto = !!g.autoStart;     // only commands (and resync) change it
    if (!g.paused && !g.over) g.step(STEP);
    this.s = n + 1; this.stats.stepped++;
    if (this.s % this.hashEvery === 0) {
      const h = stateHash(g, this.s);
      let o = this.hashes.get(this.s); if (!o) this.hashes.set(this.s, (o = {}));
      o[this.me] = h;
      this.send({ t: 'hash', p: this.me, s: this.s, h });
      this.checkHash(this.s);
      for (const k of this.hashes.keys()) if (k < this.s - 60 * this.hashEvery) this.hashes.delete(k);
    }
  }

  /**
   * Advance by wall-clock time: owes `dt × 60 × speed` steps, runs as many as the inputs allow (at most `cap`).
   * Gently slows down when ahead of the others and speeds up when behind, so neither side keeps stalling.
   */
  advance(dt, now = 0) {
    if (this.dead) return 0;
    let f = 1;
    const ahead = this.aheadBy(now);
    if (ahead > 3) f = 0.85; else if (ahead < -3) f = 1.2;
    this.acc += dt * 60 * this.rate * f;
    const cap = Math.ceil(this.maxCatchup * 60 * this.rate) + 2;
    if (this.acc > cap) this.acc = cap;              // a long stall is not fast-forwarded; the game just lost time
    let ran = 0;
    while (this.acc >= 1 && ran < cap) { if (!this.stepOnce()) break; this.acc -= 1; ran++; }
    if (this.acc >= 1 && !ran) this.stallT += dt; else if (ran) this.stallT = 0;
    this.flush();
    return ran;
  }

  /** How many steps I am ahead of the slowest other player (estimated from their last report). */
  aheadBy(now) {
    let worst = 0, any = false;
    for (const p of this.players) {
      if (p === this.me || !this.lastT[p]) continue;
      const est = this.lastS[p] + Math.max(0, (now - this.lastT[p]) / 1000) * 60 * this.rate;
      const d = this.s - est; if (!any || d > worst) worst = d; any = true;
    }
    return any ? worst : 0;
  }

  // ───────────── resync / players ─────────────
  /** Host: start a resync. Returns its id, or 0 if not the host or a resync is already pending. */
  requestResync(now = 0) {
    if (this.me !== this.host || this.dead || this.resyncPending) return 0;
    this.resyncs = this.resyncs.filter((t) => now - t < 60000);
    this.resyncs.push(now);
    if (this.resyncs.length > 3) { this.onEvent('fatal', { why: 'desync' }); return 0; }
    const id = this.nextResync++;
    const cp = this.snapshot();
    this.ckpts.set(id, cp);
    this.send({ t: 'ckpt', id, cp });
    this.resyncPending = id;
    this.issue('$resync', { id });
    return id;
  }
  applyResync(id, n) {
    const cp = this.ckpts.get(id); if (!cp || !this.rebuild) return;
    this.rebuild(cp, n);
    this.hashes.clear(); this.ckpts.delete(id); this.stats.resyncs++;
    if (this.resyncPending === id) this.resyncPending = 0;
    this.onEvent('resynced', { id, step: n });
  }

  /** Remove a player from the lockstep (they left). Called via `$drop` (host decides) or directly when alone. */
  dropPlayer(p) {
    if (p === this.me) return;
    this.players = this.players.filter((x) => x !== p);
    delete this.horizon[p]; delete this.segs[p];
    this.onEvent('drop', { p });
  }
  /** The host vanished (guest side) or every guest did: carry on alone. */
  goSolo() { for (const p of [...this.players]) if (p !== this.me) this.dropPlayer(p); }

  stop() { this.dead = true; this.pending = []; }
}
