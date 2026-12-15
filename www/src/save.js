/**
 * save.js — player profile persistence.
 *
 *  • Versioned schema with forward migrations (never lose a player's save).
 *  • localStorage by default (works on Web, Capacitor WebView and Electron).
 *  • Export / import as a share code (manual cloud save, device transfer).
 *  • CloudAdapter interface: plug in Firebase / Supabase / PlayFab later
 *    without touching game code (see docs/BACKEND.md).
 */
import { encode, decode, safeParse, dayKey, weekKey, mulberry32, hashStr } from './util.js';
import { ACHIEVEMENTS, QUEST_POOL, RELICS, LOGIN_REWARDS, masteryRank } from './data/meta.js';
import { xpForLevel, PRESTIGE_LEVEL } from './config.js';

const KEY = 'slimefall.profile';
const SCHEMA = 4;

export function defaultProfile() {
  return {
    schema: SCHEMA, created: Date.now(), name: 'Gardener',
    level: 1, xp: 0, prestige: 0, gems: 150, research: 0, candy: 0,
    researchLv: {}, relics: [], equipped: [], heroes: ['mossa'], hero: 'mossa',
    skins: ['default'], skin: 'default', trails: ['none'], trail: 'none',
    resources: { gel: 0, crystal: 0, ember: 0, star: 0, candy: 0 }, powers: { cashdrop: 1, freezebomb: 1, lifepotion: 0, meteor: 0 },
    medals: {},         // mapId -> { easy:true, normal:true, hard:true, chaos:true, endless: bestWave }
    mastery: {},        // towerId -> pops
    stats: {},          // lifetime counters (achievements & quests read these)
    achievements: {},   // id -> timestamp
    quests: { day: null, week: null, daily: [], weekly: [] },
    seen: {},           // story cutscenes shown
    leaderboard: {},    // local best scores
    daily: { last: null, streak: 0 },
    login: { last: null, day: 0, streak: 0, best: 0, total: 0 },   // daily login calendar: last claim (dayKey), next calendar slot 0..6, consecutive claims
    towerStats: {},     // towerId -> { built, dmg } lifetime (Statistics page)
    records: { wave: {} },  // best wave reached per mode
    lastGame: null,     // summary of the most recent finished game (damage by tower etc.)
    settings: { music: true, sfx: true, musicVol: 0.5, sfxVol: 0.6, shake: true, particles: 'high', autoStart: false, showRange: true, retro: false, gfx: '3d', dmgNumbers: true, view: 'top' },
    checkpoint: null,   // resumable mid-game state
  };
}

/** Migrations: each takes profile at version n and returns version n+1. */
const MIGRATIONS = {
  1: (p) => ({ ...p, resources: p.resources || { gel: 0, crystal: 0, ember: 0, star: 0 }, schema: 2 }),
  2: (p) => ({ ...p, trails: p.trails || ['none'], trail: p.trail || 'none', candy: p.candy || 0, schema: 3 }),
  // 4: daily login calendar, per-tower lifetime stats, records and the last-game summary
  3: (p) => ({ ...p, login: p.login || { last: null, day: 0, streak: 0, best: 0, total: 0 }, towerStats: p.towerStats || {},
    records: p.records || { wave: p.stats?.endlessBest ? { endless: p.stats.endlessBest } : {} }, lastGame: p.lastGame || null, schema: 4 }),
};

export function migrate(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return defaultProfile();
  if (!Number.isInteger(p.schema) || p.schema < 1 || p.schema > SCHEMA) p.schema = Number.isInteger(p.schema) && p.schema > SCHEMA ? SCHEMA : 1;
  while (p.schema < SCHEMA) p = MIGRATIONS[p.schema](p);
  // fill any missing keys from defaults (defensive)
  const d = defaultProfile();
  for (const k in d) if (p[k] === undefined || (p[k] === null && d[k] !== null)) p[k] = d[k];
  // nested blocks too: a hand-edited or half-written save must not crash the menus (p.settings.x on a null settings)
  for (const k of ['settings', 'resources', 'login', 'powers', 'quests', 'daily', 'records']) {
    if (!p[k] || typeof p[k] !== 'object' || Array.isArray(p[k])) p[k] = d[k];
    for (const j in d[k]) if (p[k][j] === undefined) p[k][j] = d[k][j];
  }
  for (const k of ['relics', 'equipped', 'heroes', 'skins', 'trails']) if (!Array.isArray(p[k])) p[k] = d[k];
  // plain-object maps that the menus index into (a hand-edited save could hold an array or a number here)
  for (const k of ['stats', 'mastery', 'achievements', 'medals', 'towerStats', 'researchLv', 'seen', 'leaderboard']) if (!p[k] || typeof p[k] !== 'object' || Array.isArray(p[k])) p[k] = {};
  if (!Array.isArray(p.quests.daily)) p.quests.daily = []; if (!Array.isArray(p.quests.weekly)) p.quests.weekly = [];
  if (!p.records.wave || typeof p.records.wave !== 'object') p.records.wave = {};
  sanitize(p, d);
  return p;
}

const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v, lo, hi, def) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
/** Make a profile from an untrusted source safe for every page: right types, finite numbers, bounded strings (docs/handoff/v22-security.md S1). */
function sanitize(p, d) {
  for (const k of ['level', 'xp', 'prestige', 'gems', 'research', 'candy']) p[k] = finite(p[k], 0, 1e12, d[k]);
  p.level = Math.max(1, Math.floor(p.level));
  p.name = typeof p.name === 'string' ? p.name.slice(0, 16) : d.name;
  for (const k of ['hero', 'skin', 'trail']) if (typeof p[k] !== 'string' || p[k].length > 40) p[k] = d[k];
  for (const k of ['relics', 'equipped', 'heroes', 'skins', 'trails']) p[k] = p[k].filter((x) => typeof x === 'string' && x.length <= 40).slice(0, 500);
  for (const k of ['stats', 'mastery', 'researchLv']) { const o = plain(p[k]) ? p[k] : {}; for (const j of Object.keys(o)) if (typeof o[j] !== 'number' || !Number.isFinite(o[j])) delete o[j]; p[k] = o; }
  for (const k of ['medals', 'achievements', 'seen', 'towerStats', 'leaderboard']) if (!plain(p[k])) p[k] = {};
  for (const j of Object.keys(p.leaderboard)) { const l = p.leaderboard[j]; p.leaderboard[j] = Array.isArray(l) ? l.filter((e) => plain(e) && Number.isFinite(e.score)).slice(0, 10).map((e) => ({ score: e.score, name: String(e.name ?? '').slice(0, 16), at: Number.isFinite(e.at) ? e.at : 0 })) : []; }
  for (const k of ['resources', 'powers']) for (const j of Object.keys(p[k])) p[k][j] = finite(p[k][j], 0, 1e12, 0);
  for (const k of ['musicVol', 'sfxVol']) p.settings[k] = finite(p.settings[k], 0, 1, d.settings[k]);
  if (p.checkpoint != null && !(plain(p.checkpoint) && plain(p.checkpoint.cfg) && typeof p.checkpoint.cfg.mapId === 'string' && Array.isArray(p.checkpoint.towers))) p.checkpoint = null;
  if (p.rogue != null && !(plain(p.rogue) && ['allowed', 'relics', 'curses', 'maps'].every((k) => Array.isArray(p.rogue[k])))) p.rogue = null;
}

export function loadProfile() {
  try { const raw = localStorage.getItem(KEY); if (raw) return migrate(safeParse(raw)); } catch (e) { console.warn('Save load failed, starting fresh', e); }
  return defaultProfile();
}
let saveTimer = null;
export function saveProfile(p, immediate = false) {
  const write = () => { try { localStorage.setItem(KEY, JSON.stringify(p)); cloud.push(p); } catch (e) { console.warn('Save failed', e); } };
  if (immediate) { clearTimeout(saveTimer); write(); return; }
  clearTimeout(saveTimer); saveTimer = setTimeout(write, 400);
}
export const exportSave = (p) => encode({ v: SCHEMA, p });
export function importSave(code) { const o = decode(code); if (!o || !o.p || typeof o.p !== 'object' || Array.isArray(o.p)) throw new Error('Invalid save code'); return migrate(o.p); }

// ───────────── Cloud adapter (no-op by default) ─────────────
export const cloud = {
  provider: null,
  /** provider = { push(profile):Promise, pull():Promise<profile>, submitScore(board, score, name):Promise, top(board):Promise<[]> } */
  use(provider) { this.provider = provider; },
  push(p) { if (this.provider) this.provider.push(p).catch(() => {}); },
  async pull() { return this.provider ? this.provider.pull() : null; },
  async submitScore(board, score, name) { return this.provider ? this.provider.submitScore(board, score, name) : null; },
  async top(board) { return this.provider ? this.provider.top(board) : null; },
};

// ───────────── Progression helpers ─────────────
export function addStat(p, key, n = 1) { p.stats[key] = (p.stats[key] || 0) + n; bumpQuests(p, key, n); }
export function maxStat(p, key, v) { if ((p.stats[key] || 0) < v) p.stats[key] = v; }

/** Grant player XP; returns number of levels gained. Each level = +1 research point. */
export function addXp(p, amount) {
  p.xp += Math.floor(amount); let gained = 0;
  while (p.xp >= xpForLevel(p.level)) { p.xp -= xpForLevel(p.level); p.level++; p.research++; gained++; }
  maxStat(p, 'level', p.level);
  return gained;
}
export function canPrestige(p) { return p.level >= PRESTIGE_LEVEL; }
export function doPrestige(p) {
  if (!canPrestige(p)) return false;
  p.prestige++; p.level = 1; p.xp = 0; p.gems += 500; p.stats.prestige = p.prestige; return true;
}
/** Prestige gives +2% cash and +1% damage per star, forever. */
export const prestigeBonus = (p) => ({ cash: 0.02 * p.prestige, dmg: 0.01 * p.prestige });

/** Check achievements; returns newly unlocked ones. */
export function checkAchievements(p) {
  p.stats.relicsOwned = new Set(p.relics).size; p.stats.heroesOwned = p.heroes.length;
  p.stats.masteryBest = Math.max(0, ...Object.values(p.mastery).map((n) => masteryRank(n)));
  const out = [];
  for (const a of ACHIEVEMENTS) {
    if (p.achievements[a.id]) continue;
    if ((p.stats[a.stat] || 0) >= a.n) { p.achievements[a.id] = Date.now(); p.gems += a.gems; out.push(a); }
  }
  return out;
}

// ───────────── Daily & weekly quests ─────────────
function rollQuests(seedStr, count, tierBias) {
  const r = mulberry32(hashStr(seedStr)); const pool = QUEST_POOL.slice(); const out = [];
  for (let i = 0; i < count && pool.length; i++) {
    const q = pool.splice(Math.floor(r() * pool.length), 1)[0];
    const tier = Math.min(2, Math.floor(r() * 2) + tierBias);
    out.push({ id: q.id, text: q.text.replace('{n}', q.n[tier].toLocaleString()), stat: q.stat, goal: q.n[tier], gems: q.gems[tier] * (tierBias ? 3 : 1), progress: 0, claimed: false });
  }
  return out;
}
export function refreshQuests(p) {
  const d = dayKey(), w = weekKey();
  if (p.quests.day !== d) { p.quests.day = d; p.quests.daily = rollQuests('d' + d, 3, 0); }
  if (p.quests.week !== w) { p.quests.week = w; p.quests.weekly = rollQuests('w' + w, 3, 1); }
}
function bumpQuests(p, stat, n) {
  for (const q of [...p.quests.daily, ...p.quests.weekly]) if (q.stat === stat && !q.claimed) q.progress = Math.min(q.goal, q.progress + n);
}
export function claimQuest(p, q) {
  if (q.claimed || q.progress < q.goal) return false;
  q.claimed = true; p.gems += q.gems; addStat(p, 'questsDone'); return true;
}

// ───────────── Relic drops ─────────────
export function rollRelic(p, rarity, r = Math.random) {
  let pool = RELICS.filter((x) => !rarity || x.rarity === rarity);
  if (!pool.length) pool = RELICS;
  const relic = pool[Math.floor(r() * pool.length)];
  if (p.relics.includes(relic.id)) { p.gems += { common: 20, rare: 50, epic: 120, legendary: 300 }[relic.rarity]; return { relic, dupe: true }; }
  p.relics.push(relic.id); return { relic, dupe: false };
}

// ───────────── Daily login calendar ─────────────
const dayNum = (key) => { const [y, m, d] = key.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
/** Where the player stands today. The streak survives ONE missed day (gap of 2); a longer absence restarts the calendar. */
export function loginState(p, now = new Date()) {
  const L = p.login, today = dayKey(now), g0 = L.last ? dayNum(today) - dayNum(String(L.last)) : Infinity;
  const gap = Number.isFinite(g0) ? g0 : Infinity; // a malformed date must not lock the calendar for good (NaN > 0 is false)
  const kept = gap <= 2;
  return { today, claimable: gap > 0, day: kept ? L.day % LOGIN_REWARDS.length : 0, streak: kept ? L.streak : 0, saved: gap === 2 && L.streak > 0, lost: !kept && L.streak > 0 };
}
/** Claim today's reward. Returns { day, reward, streak, relic? } or null if already claimed today. */
export function claimLogin(p, now = new Date(), r = Math.random) {
  const st = loginState(p, now); if (!st.claimable) return null;
  const reward = LOGIN_REWARDS[st.day], g = reward.grant, out = { day: st.day, reward, streak: st.streak + 1 };
  if (g.gems) p.gems += g.gems;
  if (g.research) p.research += g.research;
  for (const id in g.powers || {}) p.powers[id] = (p.powers[id] || 0) + g.powers[id];
  if (g.relic) out.relic = rollRelic(p, r() < 0.25 ? 'epic' : g.relic, r);
  p.login = { last: st.today, day: (st.day + 1) % LOGIN_REWARDS.length, streak: out.streak, best: Math.max(p.login.best || 0, out.streak), total: (p.login.total || 0) + 1 };
  maxStat(p, 'loginStreak', out.streak);
  return out;
}
