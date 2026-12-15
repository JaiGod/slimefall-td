/**
 * net/session.js — an online game with friends: connection, handshake, the lockstep engine and everything around
 * it (ping, adaptive input delay, partner cursors, chat, disconnect / reconnect, leaving).
 *
 * Roles: the host is player 0 and owns the game settings; each guest is player 1..3 (the lobby offers one guest for
 * now). Everything here is UI-agnostic; ui.js draws it and calls the methods. The App reaches the session through
 * `app.net` (hooks in docs/handoff/v22-net.md):
 *   app.startGame(cfg, null, { net: session, simProfile })   builds the shared game
 *   main loop: app.net ? app.net.tick(dt) : game.tick(dt)
 *   HUD commands: app.net.issue(type, args)                  instead of calling the game directly
 */
import { Game } from '../game/game.js';
import { VERSION, DIFFICULTIES } from '../config.js';
import { MAP_MAP } from '../data/maps.js';
import { TOWERS } from '../data/towers.js';
import { ENEMIES } from '../data/enemies.js';
import { HEROES, HERO_MAP } from '../data/heroes.js';
import { MODIFIERS, currentSeason } from '../data/meta.js';
import { PROTO, MAX_PLAYERS, cleanName, cleanChat, isInt, isNum, isObj, isId, isStr, Bucket, EMOTES } from './protocol.js';
import { Peer, ManualSignal } from './transport.js';
import { Lockstep } from './lockstep.js';
import { stateHash, contentHash, codeFingerprint } from './hash.js';
import { takeCheckpoint, rebuildGame } from './rebuild.js';
import { DEFAULT_PERMS, refOf } from './commands.js';
import { attach, detach } from './integrate.js';

export const COLORS = ['#ff6b5b', '#4fb3ff', '#6ee77a', '#ffc94a'];   // player 1..4 (host red, guest blue — as local co-op)
const RECONNECT_S = 60;            // how long a dropped partner may come back before we carry on alone
const UNSTABLE_PAUSE_S = 1.5;      // stalled this long → show "waiting for …"

let CONTENT = null;
/** Both peers must run the same version, the same data and the same simulation code. */
export function content() {
  return (CONTENT ||= contentHash([VERSION, TOWERS, ENEMIES, HEROES, Object.keys(MAP_MAP), MODIFIERS, codeFingerprint(Game)]));
}
const seasonId = () => currentSeason()?.id || '';
const rand = () => Math.random().toString(36).slice(2, 12);

/** The sim profile every peer uses: neutral (no research, relics, prestige or mastery) so both games are identical. */
export function simProfile(local) { return { researchLv: {}, mastery: {}, prestige: 0, powers: {}, settings: { particles: local?.settings?.particles || 'high' } }; }

/** Strict check of a game config received from the host. Returns a clean copy or null. */
export function validCfg(c) {
  if (!isObj(c)) return null;
  if (!isId(c.mapId) || !Object.hasOwn(MAP_MAP, c.mapId)) return null;
  if (!Object.hasOwn(DIFFICULTIES, c.diff)) return null;
  if (c.mode !== 'sandbox') return null;                                         // online: sandbox only for now
  if (!isInt(c.seed, 0, 2 ** 32)) return null;
  const mods = Array.isArray(c.modifiers) ? c.modifiers : [];
  if (mods.length > 8 || !mods.every((m) => MODIFIERS.some((x) => x.id === m))) return null;
  if (c.heroId != null && !Object.hasOwn(HERO_MAP, c.heroId)) return null;
  if (c.season != null && !isStr(c.season, 24, /^[a-z0-9_-]*$/i)) return null;
  return { mapId: c.mapId, diff: c.diff, mode: 'sandbox', seed: c.seed, modifiers: mods.slice(), relics: [], heroId: c.heroId ?? null, season: c.season ?? '', net: true };
}

/** Strict check of a resync checkpoint from the host (it is fed to Game.restore, which trusts its input). */
export function validCheckpoint(cp) {
  if (!isObj(cp) || !validCfg(cp.cfg)) return false;
  if (!isInt(cp.wave, 0, 100000) || !isNum(cp.cash, -1e15, 1e15) || !isNum(cp.cash2 || 0, -1e15, 1e15) || !isNum(cp.lives, -1e12, 1e12)) return false;
  if (!Array.isArray(cp.towers) || cp.towers.length > 600) return false;
  for (const t of cp.towers) {
    if (!isObj(t) || !isId(t.id) || !isNum(t.x, -64, 1344) || !isNum(t.y, -64, 784)) return false;
    if (!Array.isArray(t.tiers) || t.tiers.length !== 3 || !t.tiers.every((v) => isInt(v, 0, 9))) return false;
    for (const k in t) {
      const v = t[k];
      if (k === 'tiers') continue;
      if (v == null || typeof v === 'boolean') continue;
      if (typeof v === 'number') { if (!Number.isFinite(v) || Math.abs(v) > 1e15) return false; continue; }
      if (typeof v === 'string') { if (v.length > 40) return false; continue; }
      if (Array.isArray(v)) { if (v.length > 64 || !v.every((x) => typeof x === 'number' || typeof x === 'string')) return false; continue; }
      return false;                                              // nested objects: not expected in a checkpoint tower
    }
    if (!isInt(t.owner || 0, 0, MAX_PLAYERS - 1)) return false;
  }
  if (cp.net && (!isObj(cp.net) || !isInt(cp.net.speed, 1, 5) || typeof cp.net.paused !== 'boolean')) return false;
  return true;
}

export class NetSession {
  /**
   * @param app   the App (main.js) — or a stub in tests
   * @param role  'host' | 'guest'
   * @param o     { name, onUpdate(kind, data) } — onUpdate drives ui.js
   */
  constructor(app, role, o = {}) {
    this.app = app; this.role = role; this.me = role === 'host' ? 0 : -1;
    this.name = cleanName(o.name || app?.profile?.name || '', role === 'host' ? 'Host' : 'Guest');
    this.onUpdate = o.onUpdate || (() => {});
    this.nonce = rand(); this.signal = new ManualSignal();
    this.players = role === 'host' ? { 0: { name: this.name } } : {};   // the guest learns its index from `start`
    this.perms = { ...DEFAULT_PERMS };
    this.peer = null; this.ls = null; this.game = null;
    this.phase = 'idle';      // idle → inviting / answering → handshake → lobby (host: ready to start) → playing → ended
    this.rtt = 0; this.jitter = 0; this.pingN = 0; this.pingT = 0; this.pings = new Map();
    this.peerCursor = {}; this.lastCur = ''; this.curT = 0;
    this.chat = []; this.chatOut = new Bucket(1, 5);
    this.lostAt = 0; this.solo = false; this.lastTick = 0; this.violations = 0; this.rejoinOk = false;
    this.hiddenDriver = null;
    this.onVis = () => this.syncDriver();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVis);
  }

  get partner() { return this.me === 0 ? 1 : 0; }
  get partnerName() { return this.players[this.partner]?.name || (this.me === 0 ? 'Guest' : 'Host'); }
  emit(kind, data) { try { this.onUpdate(kind, data); } catch (e) { console.warn('[net] ui', e); } }

  // ───────────── connecting ─────────────
  newPeer() {
    this.peer?.close();
    // callbacks from a replaced (old) connection are ignored
    const p = new Peer({ bigFrom: this.role === 'guest', onMessage: (m) => { if (this.peer === p) this.onMessage(m); }, onState: (s) => { if (this.peer === p) this.onPeerState(s); } });
    this.peer = p; return p;
  }
  /** Host: make an invite code (also for reconnecting). */
  async createInvite() {
    this.phase = this.phase === 'playing' ? 'playing' : 'inviting';
    const code = await this.newPeer().createInvite();
    await this.signal.publishOffer(code);
    this.inviteCode = code;
    return code;
  }
  /** Host: the friend's reply code arrived. */
  async acceptReply(code) { await this.peer.acceptReply(code); this.emit('status', 'connecting'); }
  /** Guest: take the host's invite code, produce the reply code. */
  async acceptInvite(code) {
    this.phase = this.phase === 'playing' ? 'playing' : 'answering';
    const reply = await this.newPeer().acceptInvite(code);
    await this.signal.publishAnswer(reply);
    this.replyCode = reply;
    return reply;
  }

  onPeerState(s) {
    if (s === 'open') {
      this.send({ t: 'hello', proto: PROTO, ver: VERSION, content: content(), name: this.name, role: this.role, season: seasonId(), nonce: this.nonce });
      if (this.lostAt) this.emit('status', 'rejoining');
      else this.emit('status', 'handshake');
      return;
    }
    if (s === 'unstable') { this.emit('status', 'unstable'); return; }
    if (s === 'kicked') { this.fail('The other side sent data this game does not understand. Disconnected.'); return; }
    if (s === 'closed' || s === 'failed') {
      if (this.phase === 'playing' && !this.solo) { this.lostAt = performance.now(); this.emit('status', 'lost'); }
      else if (this.phase !== 'ended' && this.phase !== 'playing') { if (this.phase === 'lobby') this.phase = 'inviting'; this.emit('status', s === 'failed' ? 'failed' : 'closed'); }
    }
  }

  send(m) { return this.peer?.send(m) || false; }

  // ───────────── messages ─────────────
  onMessage(m) {
    const now = performance.now();
    switch (m.t) {
      case 'hello': return this.onHello(m);
      case 'start': if (this.role === 'guest' && this.phase === 'handshake') this.onStart(m); return;
      case 'ready': if (this.role === 'host' && this.phase === 'starting') this.onReady(m); return;
      // S10.10: a resend is honoured once per new connection, only right after a reconnect
      case 'rejoin': if (this.ls && this.rejoinOk) { this.rejoinOk = false; if (!this.ls.resendFrom(m.got) && this.me === 0 && m.got < this.ls.horizon[0]) this.ls.requestResync(performance.now()); } return;
      case 'in': if (this.ls && m.p === this.partner) { this.ls.receiveInput(m, now); if (this.hidden) this.pump(); } return;
      case 'hash': if (this.ls && m.p === this.partner) this.ls.receiveHash(m.p, m.s, m.h); return;
      case 'ckpt': if (this.ls && this.role === 'guest' && validCheckpoint(m.cp)) this.ls.receiveCheckpoint(m.id, m.cp); return;
      case 'ping': this.send({ t: 'pong', n: m.n, ts: m.ts }); return;
      case 'pong': return this.onPong(m, now);
      case 'cur': if (m.p === this.partner) { this.peerCursor[m.p] = { x: m.x, y: m.y, sel: m.sel, pl: m.pl, at: now }; } return;
      case 'chat': if (m.p === this.partner) { const text = cleanChat(m.text); if (text) this.addChat(m.p, text); } return;
      case 'emote': if (m.p === this.partner) { this.addChat(m.p, null, m.e); this.emit('emote', { p: m.p, e: m.e }); } return;
      case 'bye': this.onBye(m.why); return;
    }
  }

  onHello(m) {
    const why = m.proto !== PROTO || m.ver !== VERSION ? `You are on version ${VERSION}, your friend on ${m.ver}. Both of you need the same version: reload the page (and update the app).`
      : m.content !== content() ? 'Your games have different content (one of you has an older or modified copy). Reload both pages and try again.'
      : m.role === this.role ? (this.role === 'host' ? 'That code came from another host. Your friend must use "Join".' : 'Both of you pressed Join. One of you must host.')
      : '';
    if (why) { this.send({ t: 'bye', why: 'version' }); return this.fail(why); }
    const name = cleanName(m.name, this.role === 'host' ? 'Guest' : 'Host');
    // a reconnect: the same partner (same session nonce) comes back while we are playing
    if (this.phase === 'playing') {
      if (m.nonce !== this.partnerNonce) { this.send({ t: 'bye', why: 'busy' }); return; }
      this.lostAt = 0; this.rejoinOk = true;
      this.send(this.ls.rejoinMsg());
      this.emit('status', 'open'); this.addChat(-1, `${this.partnerName} is back.`);
      return;
    }
    this.partnerNonce = m.nonce;
    if (this.role === 'host') { this.players[1] = { name }; this.phase = 'lobby'; this.emit('status', 'lobby'); }
    else { this.players[0] = { name }; this.phase = 'handshake'; this.emit('status', 'waiting-host'); }
    if (m.season !== seasonId()) this.seasonMismatch = true;
  }

  // ───────────── starting ─────────────
  /** Host: start the shared game. cfg: { mapId, diff? }. */
  startMatch(cfg) {
    if (this.role !== 'host' || this.phase !== 'lobby') return false;
    const full = validCfg({ mapId: cfg.mapId, diff: cfg.diff || 'easy', mode: 'sandbox', seed: (Math.random() * 2 ** 31) | 0, modifiers: [], heroId: cfg.heroId ?? this.app?.profile?.hero ?? null, season: seasonId() });
    if (!full) return false;
    this.cfg = full; this.phase = 'starting';
    this.send({ t: 'start', cfg: full, you: 1, players: [this.name, this.players[1].name], perms: this.perms, delay: 6 });
    this.buildGame();
    return true;
  }
  onStart(m) {
    const cfg = validCfg(m.cfg);
    if (!cfg) { this.send({ t: 'bye', why: 'bad_cfg' }); return this.fail('The host sent game settings this version does not support.'); }
    this.me = m.you; this.cfg = cfg;
    this.players = { 0: { name: cleanName(m.players[0], 'Host') }, [m.you]: { name: this.name } };
    this.perms = { ...DEFAULT_PERMS, ...m.perms };
    this.phase = 'starting';
    this.buildGame();
    this.send({ t: 'ready', h: this.startHash });
    this.beginPlay();
  }
  onReady(m) {
    if (m.h !== this.startHash) this.addChat(-1, 'Your games started differently; re-synchronising…');
    this.beginPlay();
    if (m.h !== this.startHash) this.ls.requestResync(performance.now());
  }

  buildGame() {
    this.sim = simProfile(this.app?.profile);
    this.app.startGame({ ...this.cfg }, null, { net: this, simProfile: this.sim });
    this.game = this.app.game;
    this.app.net = this;
    attach(this);
    this.startHash = stateHash(this.game, 0);
  }

  beginPlay() {
    const players = [0, this.me === 0 ? 1 : this.me].sort((a, b) => a - b);
    this.ls = new Lockstep({ game: this.game, me: this.me, players, perms: this.perms,
      send: (msg) => this.send(msg),
      snapshot: () => takeCheckpoint(this.game),
      rebuild: (cp, step) => { rebuildGame(this.game, cp, step, Game, this.sim); this.emit('rebuilt', { step }); },
      onEvent: (t, d) => this.onLockstep(t, d) });
    this.phase = 'playing'; this.lastTick = performance.now();
    this.emit('status', 'open'); this.emit('playing');
    this.addChat(-1, this.me === 0 ? `${this.partnerName} joined. Have fun!` : `Connected to ${this.partnerName}.`);
    this.syncDriver();
  }

  onLockstep(t, d) {
    if (t === 'desync') { this.emit('desync', d); if (this.me === 0) this.ls.requestResync(performance.now()); }
    else if (t === 'resynced') this.addChat(-1, 'Games re-synchronised (slimes on the field were cleared).');
    else if (t === 'fatal') { this.addChat(-1, 'Your games keep drifting apart. Continuing alone.'); this.emit('fatal', d); this.goSolo('desync'); }
    else if (t === 'cmd' && !d.ok && d.p === this.me) this.emit('rejected', d);
    else if (t === 'violation') {                        // S10.1: far-future or flooding input: drop the peer
      if (++this.violations > 3) { this.send({ t: 'bye', why: 'protocol' }); this.addChat(-1, `${this.partnerName} sent invalid game data and was disconnected.`); this.goSolo('protocol'); }
    }
  }

  // ───────────── running ─────────────
  /** Called by the App's frame loop instead of game.tick(dt) (and by our own timer while the tab is hidden). */
  tick() {
    const now = performance.now(), dt = Math.min(0.25, Math.max(0, (now - (this.lastTick || now)) / 1000)); this.lastTick = now;
    if (!this.ls || this.phase !== 'playing') return;
    // pings (RTT drives the input delay)
    if (!this.solo && now - this.pingT > 1000) { this.pingT = now; const n = ++this.pingN; this.pings.set(n, now); this.send({ t: 'ping', n, ts: now }); }
    // a lost partner gets RECONNECT_S seconds to come back
    if (this.lostAt && now - this.lostAt > RECONNECT_S * 1000) this.goSolo('timeout');
    this.ls.advance(dt, now);
    this.sendCursor(now);
    const stalled = this.ls.stallT > UNSTABLE_PAUSE_S;
    if (stalled !== this.stalled) { this.stalled = stalled; this.emit('stall', stalled); }
    if (this.game?.over && !this.overSeen) { this.overSeen = true; this.emit('over'); }
  }
  /** Run catch-up work right away (hidden tab: rAF is stopped, messages still arrive). */
  pump() { this.tick(); }
  get hidden() { return typeof document !== 'undefined' && document.hidden; }
  /** While the tab is hidden the App's rAF loop stops: keep the lockstep (and the partner) going with a timer. */
  syncDriver() {
    if (this.hidden && this.phase === 'playing' && !this.hiddenDriver) this.hiddenDriver = setInterval(() => this.tick(), 100);
    else if (!this.hidden && this.hiddenDriver) { clearInterval(this.hiddenDriver); this.hiddenDriver = null; this.lastTick = performance.now(); }
  }

  onPong(m, now) {
    if (!this.pings.has(m.n)) return;
    this.pings.delete(m.n); for (const k of this.pings.keys()) if (k < m.n - 10) this.pings.delete(k);
    const r = now - m.ts; if (!(r >= 0 && r < 30000)) return;
    this.jitter = this.rtt ? this.jitter * 0.8 + Math.abs(r - this.rtt) * 0.2 : 0;
    this.rtt = this.rtt ? this.rtt * 0.8 + r * 0.2 : r;
    // input delay: half the round trip plus two jitters plus a frame, 50–400 ms; it rises at once, falls slowly
    if (this.ls) {
      const want = Math.max(50, Math.min(400, this.rtt / 2 + 2 * this.jitter + 17));
      this.ls.delayMs = want > this.ls.delayMs ? want : this.ls.delayMs * 0.9 + want * 0.1;
    }
    this.emit('ping', Math.round(this.rtt));
  }

  // ───────────── player actions ─────────────
  /** A command from my HUD. Returns the step it runs at (≥ 0) or -1. The effect shows up ~delay later on every screen. */
  issue(type, args = {}) {
    if (!this.ls || this.phase !== 'playing') return -1;
    const at = this.ls.issue(type, args);
    if (at >= 0 && this.hidden) this.pump();
    return at;
  }
  /** Helpers for the HUD hooks: towers travel as positions. */
  ref(t) { return refOf(t); }

  /** My cursor / selection, ~10 Hz while it changes. `state` is set by ui.js from pointer input. */
  sendCursor(now) {
    if (this.solo || now - this.curT < 100 || !this.cursor) return;
    const c = this.cursor, key = `${c.x | 0},${c.y | 0},${c.sel},${c.pl}`;
    if (key === this.lastCur && now - this.curT < 1000) return;
    this.lastCur = key; this.curT = now;
    this.send({ t: 'cur', p: this.me, x: c.x == null ? null : Math.round(c.x), y: c.y == null ? null : Math.round(c.y), sel: c.sel || null, pl: c.pl || null });
  }

  sendChat(text) {
    const t = cleanChat(text); if (!t) return false;
    if (!this.chatOut.take(performance.now())) { this.addChat(-1, 'Slow down a little.'); return false; }
    this.send({ t: 'chat', p: this.me, text: t }); this.addChat(this.me, t); return true;
  }
  sendEmote(e) {
    if (!EMOTES.includes(e) || !this.chatOut.take(performance.now())) return false;
    this.send({ t: 'emote', p: this.me, e }); this.addChat(this.me, null, e); this.emit('emote', { p: this.me, e }); return true;
  }
  addChat(p, text, emote = null) {
    this.chat.push({ p, text, emote, at: Date.now() }); if (this.chat.length > 60) this.chat.shift();
    this.emit('chat', this.chat[this.chat.length - 1]);
  }

  // ───────────── leaving ─────────────
  onBye(why) {
    if (this.phase === 'playing') { this.addChat(-1, `${this.partnerName} left the game.`); this.goSolo('left'); }
    else this.fail(why === 'busy' ? 'That game is already full.' : why === 'version' ? 'Your friend is on a different version of the game.' : 'Your friend closed the connection.');
  }
  /** Carry on alone: every permission is mine now, the partner's towers stay. */
  goSolo(why) {
    if (this.solo || !this.ls) return;
    this.solo = true; this.lostAt = 0;
    this.ls.goSolo(); this.ls.perms = { waves: true, speed: true, pause: true, sandbox: true };
    this.ls.host = this.me;                                   // no one left to defer to
    this.peer?.close();
    this.emit('status', 'solo'); this.emit('solo', why);
  }
  fail(msg) { this.error = msg; this.emit('error', msg); }
  /** Leave the match (Leave button or quitting the game). */
  leave() {
    if (this.phase === 'ended') return;
    this.send({ t: 'bye', why: 'left' });
    this.end();
  }
  end() {
    this.phase = 'ended';
    this.ls?.stop();
    setTimeout(() => this.peer?.close(), 150);                 // let the bye go out
    if (this.hiddenDriver) clearInterval(this.hiddenDriver); this.hiddenDriver = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVis);
    detach(this);
    if (this.app?.net === this) this.app.net = null;
    this.emit('ended');
  }

  /** For the HUD status chip. */
  status() {
    return { phase: this.phase, solo: this.solo, rtt: Math.round(this.rtt), delay: Math.round(this.ls?.delayMs || 0), stalled: !!this.stalled,
      lost: this.lostAt ? Math.max(0, Math.ceil(RECONNECT_S - (performance.now() - this.lostAt) / 1000)) : 0, partner: this.partnerName,
      peerState: this.peer?.state || 'none', step: this.ls?.s || 0, waiting: this.ls?.waiting?.slice() || [] };
  }
}
