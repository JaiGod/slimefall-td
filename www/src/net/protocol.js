/**
 * net/protocol.js — the wire protocol of online play and the validator every peer message goes through.
 *
 * Security model (docs/MULTIPLAYER.md): everything that arrives from the other peer is hostile input. Messages are
 * JSON text frames; each is size-checked BEFORE parsing, parsed with JSON.parse (never eval), then checked against
 * a strict schema: known message type, exact field types, numeric ranges, array lengths, string lengths and
 * character sets. Anything that does not validate is dropped and counted (a peer that keeps sending garbage is
 * disconnected). Peer strings are only ever shown with textContent.
 */

import { TARGET_MODES } from '../config.js';

export const PROTO = 1;                       // bump on any incompatible wire change
export const MAX_PLAYERS = 4;                 // host = player 0, guests 1..3 (the UI offers one guest for now)
export const MAX_FRAME = 16 * 1024;           // largest single data-channel frame we send or accept
export const MAX_BIG = 2 * 1024 * 1024;       // largest reassembled message (resync checkpoints; host → guest only)
export const MAX_CMDS_PER_MSG = 32;
export const MAX_AHEAD = 60 * 10;            // S10.1: no command, horizon or hash more than 10 s of steps ahead
export const MAX_QUEUED = 4096;               // S10.1: commands queued per player
export const MAX_NAME = 16;
export const MAX_CHAT = 120;
export const FIELD = { W: 1280, H: 720 };     // logical field (config.js W, H) — cursor and placement bounds
export const EMOTES = ['wave', 'gg', 'nice', 'help', 'wow', 'lol', 'ready', 'oops'];
export const EMOTE_ICON = { wave: '👋', gg: '🤝', nice: '👍', help: '🆘', wow: '😮', lol: '😂', ready: '✅', oops: '😅' };

// ───────────── primitive checks ─────────────
export const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
export const isNum = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
export const isBool = (v) => v === true || v === false;
export const isStr = (v, max, re) => typeof v === 'string' && v.length <= max && (!re || re.test(v));
export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ID_RE = /^[a-z0-9_:-]{1,40}$/i;          // content ids: 'pebble', 'hero:sol', 'suntemple'
const HEX_RE = /^[0-9a-f]{1,16}$/;
// S10.2: never a prototype member name (these reach object lookups such as TOWER_MAP[id])
const PROTO_NAMES = /^(__proto__|constructor|prototype|toString|valueOf|hasOwnProperty|isPrototypeOf|propertyIsEnumerable|toLocaleString|__defineGetter__|__defineSetter__|__lookupGetter__|__lookupSetter__)$/;
export const isId = (v) => isStr(v, 40, ID_RE) && !PROTO_NAMES.test(v);
/** A tower is referred to by its position (ids are not stable across two pages — see docs/MULTIPLAYER.md). */
export const isRef = (v) => Array.isArray(v) && v.length === 2 && isNum(v[0], -64, FIELD.W + 64) && isNum(v[1], -64, FIELD.H + 64);
/** Only exact keys: no prototype tricks, no surprise fields. */
const onlyKeys = (o, keys) => { for (const k of Object.keys(o)) if (!keys.includes(k)) return false; return true; };

/**
 * Player names: NFKC-normalised, control / bidi-override / zero-width characters removed, collapsed spaces, a
 * conservative character set (letters and numbers of any script, space and . _ - '), at most MAX_NAME characters.
 */
export function cleanName(s, fallback = 'Friend') {
  if (typeof s !== 'string') return fallback;
  let t = s.slice(0, 64).normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯﻿]/g, '');
  t = t.replace(/[^\p{L}\p{N} ._'-]/gu, '').replace(/\s+/g, ' ').trim();
  t = [...t].slice(0, MAX_NAME).join('');
  return t || fallback;
}
/** Chat text: same idea, wider character set (punctuation, emoji), single line, MAX_CHAT code points. */
export function cleanChat(s) {
  if (typeof s !== 'string') return '';
  let t = s.slice(0, 600).normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯﻿]/g, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  return [...t].slice(0, MAX_CHAT).join('');
}

// ───────────── commands ─────────────
/**
 * Every player command, with a validator for its args. Validation here is structural (types and ranges); whether a
 * command is allowed *now* (the tower exists and belongs to the issuer, the place is free…) is decided against the
 * game state at its execution step, identically on every peer (commands.js `allowed()`).
 */
export const CMD = {
  // the same names and meanings as the game's own dispatcher (game.cmd / game.exec, systems/commands.js); towers are
  // positions `t: [x, y]` and victims `v: [[x, y], …]` instead of ids (ids are not equal on two machines)
  place:   (a) => onlyKeys(a, ['id', 'x', 'y']) && isId(a.id) && isNum(a.x, 0, FIELD.W) && isNum(a.y, 0, FIELD.H),
  hero:    (a) => onlyKeys(a, ['id', 'x', 'y']) && isId(a.id) && isNum(a.x, 0, FIELD.W) && isNum(a.y, 0, FIELD.H),
  upgrade: (a) => onlyKeys(a, ['t', 'path']) && isRef(a.t) && isInt(a.path, 0, 2),
  sell:    (a) => onlyKeys(a, ['t']) && isRef(a.t),
  target:  (a) => onlyKeys(a, ['t', 'mode']) && isRef(a.t) && isInt(a.mode, 0, TARGET_MODES.length - 1),
  ability: (a) => onlyKeys(a, ['t', 'name']) && isRef(a.t) && isStr(a.name, 40),
  fuse:    (a) => onlyKeys(a, ['t']) && isRef(a.t),
  offer:   (a) => onlyKeys(a, ['t', 'v']) && isRef(a.t) && Array.isArray(a.v) && a.v.length >= 1 && a.v.length <= 64 && a.v.every(isRef),
  ascend:  (a) => onlyKeys(a, ['t', 'v']) && isRef(a.t) && Array.isArray(a.v) && a.v.length <= 64 && a.v.every(isRef),
  power:   (a) => onlyKeys(a, ['id']) && isId(a.id),
  wave:    (a) => onlyKeys(a, []),
  next:    (a) => onlyKeys(a, []),
  auto:    (a) => onlyKeys(a, ['on']) && isBool(a.on),
  speed:   (a) => onlyKeys(a, ['v']) && isInt(a.v, 1, 5),
  pause:   (a) => onlyKeys(a, ['v']) && isBool(a.v),
  spawn:   (a) => onlyKeys(a, ['type', 'n', 'flags']) && isId(a.type) && isInt(a.n, 1, 200) && isObj(a.flags) && onlyKeys(a.flags, ['phase', 'regen', 'fortified']) && Object.values(a.flags).every(isBool),
  setWave: (a) => onlyKeys(a, ['wave']) && isInt(a.wave, 1, 500),
  clear:   (a) => onlyKeys(a, []),
  cooldowns: (a) => onlyKeys(a, []),
  duck:    (a) => onlyKeys(a, []),
  // host only (rejected from anyone else): resynchronise from a checkpoint / drop a player who left
  '$resync':  (a) => onlyKeys(a, ['id']) && isInt(a.id, 1, 2 ** 31),
  '$drop':    (a) => onlyKeys(a, ['p']) && isInt(a.p, 1, MAX_PLAYERS - 1),
};
export const HOST_ONLY = new Set(['$resync', '$drop']);
/** Commands that change the shared clock or the wave flow: allowed for guests only if the host's perms say so. */
export const GLOBAL_CMDS = { wave: 'waves', next: 'waves', auto: 'waves', speed: 'speed', pause: 'pause', spawn: 'sandbox', setWave: 'sandbox', clear: 'sandbox', cooldowns: 'sandbox', duck: 'sandbox' };
export const SANDBOX_CMDS = new Set(['spawn', 'setWave', 'clear', 'cooldowns', 'duck']);

export function validCmd(c) {
  if (!Array.isArray(c) || c.length !== 3) return false;
  const [step, type, args] = c;
  return isInt(step, 0, 2 ** 31) && typeof type === 'string' && Object.hasOwn(CMD, type) && isObj(args) && CMD[type](args);
}

// ───────────── messages ─────────────
const permsOk = (p) => isObj(p) && onlyKeys(p, ['waves', 'speed', 'pause', 'sandbox']) && Object.values(p).every(isBool);
const cursorOk = (m) => (m.x === null || isNum(m.x, -100, FIELD.W + 100)) && (m.y === null || isNum(m.y, -100, FIELD.H + 100))
  && (m.sel === null || isRef(m.sel)) && (m.pl === null || isId(m.pl));

/**
 * Message validators. `t` is the type. Big payloads (checkpoints) are only accepted from the host (session.js checks
 * the sender); cfg objects are validated field by field in session.js (`validCfg`) before a Game is built from them.
 */
export const MSG = {
  hello: (m) => onlyKeys(m, ['t', 'proto', 'ver', 'content', 'name', 'role', 'season', 'nonce']) && isInt(m.proto, 0, 1e6) && isStr(m.ver, 20, /^[0-9a-z.+-]+$/i)
    && isStr(m.content, 16, HEX_RE) && typeof m.name === 'string' && m.name.length <= 64 && (m.role === 'host' || m.role === 'guest') && isStr(m.season, 24, /^[a-z0-9_-]*$/i) && isStr(m.nonce, 32, /^[0-9a-z]+$/i),
  start: (m) => onlyKeys(m, ['t', 'cfg', 'you', 'players', 'perms', 'delay']) && isObj(m.cfg) && isInt(m.you, 1, MAX_PLAYERS - 1)
    && Array.isArray(m.players) && m.players.length >= 2 && m.players.length <= MAX_PLAYERS && m.players.every((p) => typeof p === 'string' && p.length <= 64)
    && permsOk(m.perms) && isInt(m.delay, 1, 60),
  ready: (m) => onlyKeys(m, ['t', 'h']) && isStr(m.h, 16, HEX_RE),
  in: (m) => onlyKeys(m, ['t', 'p', 'a', 'b', 's', 'c']) && isInt(m.p, 0, MAX_PLAYERS - 1) && isInt(m.a, -1, 2 ** 31) && isInt(m.b, m.a, m.a + 100000)
    && isInt(m.s, 0, 2 ** 31) && Array.isArray(m.c) && m.c.length <= MAX_CMDS_PER_MSG && m.c.every((c) => validCmd(c) && c[0] > m.a && c[0] <= m.b),
  hash: (m) => onlyKeys(m, ['t', 'p', 's', 'h']) && isInt(m.p, 0, MAX_PLAYERS - 1) && isInt(m.s, 0, 2 ** 31) && isStr(m.h, 16, HEX_RE),
  ckpt: (m) => onlyKeys(m, ['t', 'id', 'cp']) && isInt(m.id, 1, 2 ** 31) && isObj(m.cp),
  rejoin: (m) => onlyKeys(m, ['t', 'got', 's']) && isInt(m.got, -1, 2 ** 31) && isInt(m.s, 0, 2 ** 31),
  ping: (m) => onlyKeys(m, ['t', 'n', 'ts']) && isInt(m.n, 0, 2 ** 31) && isNum(m.ts, 0, 1e13),
  pong: (m) => onlyKeys(m, ['t', 'n', 'ts']) && isInt(m.n, 0, 2 ** 31) && isNum(m.ts, 0, 1e13),
  cur: (m) => onlyKeys(m, ['t', 'p', 'x', 'y', 'sel', 'pl']) && isInt(m.p, 0, MAX_PLAYERS - 1) && cursorOk(m),
  chat: (m) => onlyKeys(m, ['t', 'p', 'text']) && isInt(m.p, 0, MAX_PLAYERS - 1) && typeof m.text === 'string' && m.text.length <= 600,
  emote: (m) => onlyKeys(m, ['t', 'p', 'e']) && isInt(m.p, 0, MAX_PLAYERS - 1) && EMOTES.includes(m.e),
  bye: (m) => onlyKeys(m, ['t', 'why']) && isStr(m.why, 40, /^[a-z_]*$/),
  part: (m) => onlyKeys(m, ['t', 'id', 'i', 'n', 'd']) && isInt(m.id, 0, 2 ** 31) && isInt(m.n, 2, Math.ceil(MAX_BIG / (MAX_FRAME - 200))) && isInt(m.i, 0, m.n - 1) && isStr(m.d, MAX_FRAME),
};

/** Parse + validate one text frame. Returns the message object or null. */
export function decodeMsg(text) {
  if (typeof text !== 'string' || text.length > MAX_BIG) return null;
  let m; try { m = JSON.parse(text); } catch { return null; }
  if (!isObj(m) || typeof m.t !== 'string' || !Object.hasOwn(MSG, m.t)) return null;
  try { return MSG[m.t](m) ? m : null; } catch { return null; }
}

/** Token bucket: `rate` per second, burst `cap`. */
export class Bucket {
  constructor(rate, cap) { this.rate = rate; this.cap = cap; this.n = cap; this.t = 0; }
  take(now, k = 1) { this.n = Math.min(this.cap, this.n + ((now - this.t) / 1000) * this.rate); this.t = now; if (this.n < k) return false; this.n -= k; return true; }
}
/** Per-message-type rate limits (messages per second, burst). Exceeding them drops the message. */
export const LIMITS = { in: [240, 480], hash: [20, 40], cur: [25, 40], chat: [1, 5], emote: [2, 6], ping: [10, 20], pong: [10, 20], part: [400, 400], ckpt: [1, 3], hello: [1, 3], start: [1, 3], ready: [1, 3], rejoin: [1, 4], bye: [1, 2] };
