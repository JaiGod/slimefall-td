/**
 * bot.mjs — a "competent player" bot for balance measurements (scripts/simulate.mjs --pro, scripts/audit.mjs).
 *
 * It plays the way a reasonable human does, not the way a random clicker does:
 *  - knows what each build is worth: a value table (scripts/tower-values.json, made by `node scripts/audit.mjs`)
 *    gives every audited build's damage per second against standard test waves; the bot buys whatever adds the
 *    most value per dollar for the waves coming next, with a diversity penalty so it does not spam one tower;
 *  - places each tower where its range covers the most road (and the air lanes, once flyers are in the waves);
 *  - keeps Phase detection near the road once Phase slimes appear and anti-air under the lanes once flyers do;
 *  - builds a farm early on and upgrades it while the economy is the bottleneck;
 *  - spends between waves AND during them (upgrades as soon as it can afford the next one);
 *  - fires abilities on bosses, behemoth packs and when slimes are about to leak;
 *  - (2.2) ascends a Paragon when one is worth its price: it builds the cheap same-type towers it must sacrifice and
 *    ascends once the XP is there (values 'P1' / 'P25' in the audit table), and with `opts.temple` it also raises a
 *    Sun God Temple with a Crimson Sanctum beside it. The Watcher Spire is just another option in the value table.
 * Everything is deterministic for a given seed (its own RNG, never game.rng).
 */
import { readFileSync, existsSync } from 'fs';
import { TOWER_MAP, TOWERS } from '../www/src/data/towers.js';
import { ENEMIES, UNLOCK_WAVE, rbe } from '../www/src/data/enemies.js';
import { bossFor, budget } from '../www/src/data/waves.js';
import { mulberry32 } from '../www/src/util.js';
import { PARAGON, PARAGONS } from '../www/src/data/paragons.js';

const VALUES_FILE = new URL('./tower-values.json', import.meta.url);
let VALUES = null;
/** { [id]: { [build 'a-b-c']: { cost, swarm, armour, behemoth, boss, flyers, shields, detect } } } */
export function values() {
  if (VALUES) return VALUES;
  VALUES = existsSync(VALUES_FILE) ? JSON.parse(readFileSync(VALUES_FILE, 'utf8')) : {};
  return VALUES;
}
export function setValues(v) { VALUES = v; }

const AIR_FROM = UNLOCK_WAVE[Object.keys(ENEMIES).find((k) => ENEMIES[k].fly)];
const PHASE_FROM = 24;

const TESTS = ['swarm', 'armour', 'behemoth', 'boss', 'flyers', 'shields'];

/** Upgrade order for a plan: main path to 5, then a crosspath to 2 (siege: Mk II..V). */
function planSteps(def, main, cross) {
  if (def.levels) return [0, 0, 0, 0];
  return [main, main, main, main, main, cross, cross];
}
const key = (tiers) => (typeof tiers === 'string' ? tiers : tiers.join('-'));

export class ProBot {
  constructor(game, seed = 1, opts = {}) {
    this.g = game; this.r = mulberry32(seed * 7717 + 3); this.opts = opts;
    this.plans = new Map(); // tower -> { steps, i }
    this.cov = new Map();   // range bucket -> spot list with coverage
    this.spots = null;
    this.V = values();
    this.farmed = 0;
  }

  /**
   * What the coming waves demand of each test category (damage per second the defence should have) and what it has.
   * The value of more damage in a category falls off as the defence covers it: m = 1 / (1 + have/need)².
   */
  margins() {
    const g = this.g, wave = g.wave + 1;
    if (this.mAt === g.towers.length + wave * 1000 + (this.ups || 0)) return this.m;
    this.mAt = g.towers.length + wave * 1000 + (this.ups || 0);
    const sw = budget(Math.max(wave, 3)) / 25 * 2.5 * g.diff.hpX;
    // behemoths: Titans join the waves at 38 and arrive with the wave-40 boss, so the defence must be ready a few waves early
    const need = { swarm: sw, armour: wave >= 26 ? sw * 0.35 : sw * 0.05, behemoth: wave >= 34 ? sw * 0.6 : wave >= 18 ? sw * 0.2 : sw * 0.03,
      boss: this.bossNeed(), flyers: wave >= AIR_FROM - 2 ? sw * 0.3 : 0, shields: wave >= 22 ? sw * 0.2 : 0 };
    const have = { swarm: 0, armour: 0, behemoth: 0, boss: 0, flyers: 0, shields: 0 };
    for (const t of g.towers) {
      if (t.hero) continue; const row = this.V[t.def.id]?.[t.paragon ? (t.paragon >= 25 ? 'P25' : 'P1') : key(t.tiers)]; if (!row) continue; const c = this.cover(t);
      for (const k of TESTS) have[k] += (row[k] || 0) * c * (k === 'flyers' && !this.airMatters(t.def) ? 0 : 1);
      // the boss is fought along the whole road: damage it takes = DPS × the time it spends in this tower's range
      have.boss += (row.boss || 0) * (t.covN * 8 / this.bossSpeed) - (row.boss || 0) * c;
    }
    const m = {};
    for (const k of TESTS) m[k] = need[k] > 0 ? 1 / (1 + have[k] / need[k]) ** 2 : 0;
    this.need = need; this.have = have;
    return (this.m = m);
  }

  /** Damage per second the next boss (within 5 waves) asks for: its HP over about half its walk. */
  bossNeed() {
    const g = this.g;
    let n = g.wave + 1; while (n <= g.wave + 5 && !bossFor(n)) n++;
    const b = bossFor(n);
    this.bossSpeed = 20;
    if (!b || n > g.endWave) return 0;
    const hp = g.bossHp ? g.bossHp(b.type, n) : 520 * Math.pow(n / 20, 2.3) * g.diff.hpX; // (bossHp: 2.1+)
    this.bossSpeed = ENEMIES[b.type].speed * g.diff.speedX;
    // total damage to deal while it walks: the boss with a margin for its phase adds, plus the behemoths it bursts into
    const kids = n <= 25 ? 0 : ENEMIES[b.type].children.reduce((a, c) => a + rbe(c), 0) * g.diff.hpX;
    return hp * 2 + kids;
  }

  /** Extra value of boss damage, which counts for the whole time the boss is in range (covN road samples). */
  bossExtra(id, tiers, covN) {
    const row = this.V[id]?.[key(tiers)]; if (!row || !row.boss) return 0;
    const m = this.margins(); return m.boss * row.boss * Math.max(0, covN * 8 / this.bossSpeed - 1) * (this.need.swarm / Math.max(1, this.need.boss));
  }

  /** Value of a build for the coming waves: its test DPS weighted by how much each category is still needed. */
  worth(id, tiers, wave) {
    const row = this.V[id]?.[key(tiers)];
    if (!row) return 0;
    const m = this.margins(); let v = 0;
    for (const k of TESTS) v += m[k] * (row[k] || 0) * (k === 'flyers' && !this.airMatters(TOWER_MAP[id]) ? 0 : 1);
    if (wave >= PHASE_FROM && !row.detect) v *= 0.85;
    return v;
  }

  /** Every option with its value per dollar: new towers (at their best free spot) and each tower's next planned step. */
  options() {
    const g = this.g, wave = Math.max(1, g.wave + 1), out = [];
    const count = {};
    for (const t of g.towers) if (!t.hero) count[t.def.id] = (count[t.def.id] || 0) + 1;
    for (const t of g.towers) {
      const pl = this.plans.get(t); if (!pl || pl.farm || pl.sanct || t.paragon || pl.i >= pl.steps.length) continue;
      const p = pl.steps[pl.i], info = g.upgradeInfo(t, p);
      if (!info || info.maxed || info.locked) { pl.i++; continue; }
      const next = t.tiers.slice(); next[p]++;
      // a step the audit did not measure (5-1-0) is worth half of the measured step after it (5-2-0)
      let gain;
      if (this.V[t.def.id]?.[key(next)]) gain = this.worth(t.def.id, next, wave) - this.worthNear(t.def.id, t.tiers, wave);
      else { const n2 = next.slice(); n2[p]++; const nx = this.g.upgradeInfo({ ...t, tiers: next }, p); gain = this.V[t.def.id]?.[key(n2)] && nx && !nx.locked ? (this.worth(t.def.id, n2, wave) - this.worthNear(t.def.id, t.tiers, wave)) * info.cost / (info.cost + nx.cost) : 0; }
      gain *= this.cover(t);
      if (t === this.pTarget) gain *= 2.5; // working towards a Paragon: its tier-5 comes first
      if (this.V[t.def.id]?.[key(next)]) gain += this.bossExtra(t.def.id, next, t.covN) - this.bossExtra(t.def.id, t.tiers, t.covN);
      out.push({ kind: 'up', t, p, cost: info.cost, score: gain / info.cost });
    }
    if (g.towers.length < (this.opts.maxTowers || 40)) for (const def of TOWERS) {
      if (g.isBanned(def.id) || !this.V[def.id] || def.kind === 'farm' || def.kind === 'support' || def.kind === 'sanctum') continue;
      const spot = this.bestSpot(def); if (!spot) continue;
      const cost = g.towerCost(def.id, spot[0], spot[1]);
      const v = (this.worth(def.id, [0, 0, 0], wave) + this.bossExtra(def.id, [0, 0, 0], spot[3])) * Math.pow(0.92, count[def.id] || 0) * this.covFactor(spot[2], def);
      out.push({ kind: 'new', id: def.id, spot, cost, score: v / cost });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  /** The option to take now, or null to save up. */
  decide(leaking = false) {
    const opts = this.options(), cash = this.g.wallet - (leaking ? 0 : this.reserve || 0); // reserve: saving for a Paragon's tier 5
    if (!opts.length) return null;
    // early on a player spreads out before upgrading: a few towers covering the road beat one tower upgraded twice
    const g = this.g, n = g.towers.filter((t) => !t.hero).length;
    // opening: the first waves are a thin stream; cheap long-reach shooters at the best bends hold it on every difficulty
    if (g.wave <= 4 && n < 3 && !g.isBanned('pebble')) { const o = opts.find((x) => x.kind === 'new' && x.id === 'pebble'); if (o && o.cost <= cash) return o; }
    if (g.wave <= 20 && n < 2 + Math.floor(g.wave / 4)) { const nw = opts.find((o) => o.kind === 'new' && o.cost <= cash); if (nw) return nw; if (opts.some((o) => o.kind === 'new' && o.cost <= cash + 150)) return null; }
    // a boss is coming and the defence cannot kill it yet: no saving up, spend on whatever adds the most now
    if (this.margins().boss > 0.25) leaking = true;
    // slimes are getting through: buy whatever helps most right now
    if (leaking) { const now = opts.find((o) => o.cost <= cash && o.score > 0); if (now && (opts[0].cost > cash)) return now; }
    const best = opts[0];
    if (best.cost <= cash) return best;
    // the best thing is out of reach: save for it only if about one wave's income gets there; otherwise buy the best
    // affordable option that is still worth something (much sooner if slimes are getting through)
    const income = 100 + this.g.wave * 1.2 + budget(this.g.wave + 1) * 0.55 * this.g.popCashMul();
    if (!leaking && best.cost - cash < income) { const k = 0.7; return opts.find((o) => o.cost <= cash && o.score >= best.score * k) || null; }
    return opts.find((o) => o.cost <= cash && o.score >= best.score * 0.15) || null;
  }

  worthNear(id, tiers, wave) {
    const t = tiers.slice();
    for (let k = 0; k < 8; k++) {
      if (this.V[id]?.[key(t)]) return this.worth(id, t, wave);
      // drop the smallest non-zero crosspath tier, then the main path
      const nz = t.map((x, i) => [x, i]).filter(([x]) => x > 0).sort((a, b) => a[0] - b[0]);
      if (!nz.length) break;
      t[nz[0][1]]--;
    }
    return this.worth(id, [0, 0, 0], wave);
  }

  /** How much of the road (and lanes) a tower actually covers, relative to the straight test road the audit used. */
  covFactor(c, def) { const r = Math.min(def.range || 120, 400); return Math.min(1.6, Math.max(0.3, c / (2 * r / 8))); }
  cover(t) {
    if (t.covR !== t.eff.range) { t.covR = t.eff.range; t.covN = this.coverage(t.x, t.y, Math.min(t.eff.range, 1400), false); t.covF = this.covFactor(this.coverage(t.x, t.y, t.eff.range, this.airMatters(t.def)), { range: t.eff.range }); }
    return t.covF;
  }
  airMatters(def) { return def.kind !== 'trap' && def.kind !== 'summon' && !def.ground; }

  /** Road samples within range (+ air-lane samples at half weight once flyers are near). */
  coverage(x, y, range, air) {
    const g = this.g, r2 = range * range; let n = 0;
    for (const p of g.paths) for (const s of p.samples) if ((s.x - x) ** 2 + (s.y - y) ** 2 <= r2 && s.x > 0 && s.y > 0 && s.x < 1280 && s.y < 720) n++;
    if (air && g.wave >= AIR_FROM - 3) for (const p of g.airLanes()) for (const s of p.samples) if ((s.x - x) ** 2 + (s.y - y) ** 2 <= r2) n += 0.5;
    return n;
  }

  /** Best free spot for a tower type: [x, y, coverage]. Coverage per spot is cached per range bucket. */
  bestSpot(def) {
    const g = this.g;
    if (!this.spots) { this.spots = []; for (let y = 24; y < 700; y += 18) for (let x = 24; x < 1260; x += 18) this.spots.push([x, y, this.r()]); }
    const range = Math.round(Math.min(def.range || 120, 420) / 10) * 10, air = this.airMatters(def) && g.wave >= AIR_FROM - 3;
    const ck = range + (air ? 'a' : 'g');
    let cov = this.cov.get(ck);
    if (!cov) { cov = this.spots.map(([x, y, j]) => this.coverage(x, y, range, air) * (1 + 0.12 * j)); this.cov.set(ck, cov); }
    if (this.placeGen !== g.towers.length) { this.placeGen = g.towers.length; this.free = this.spots.map(([x, y]) => g.canPlace(x, y)); }
    let bi = -1, bv = 0;
    for (let i = 0; i < cov.length; i++) if (this.free[i] && cov[i] > bv) { bv = cov[i]; bi = i; }
    return bi < 0 ? null : [this.spots[bi][0], this.spots[bi][1], bv, this.coverage(this.spots[bi][0], this.spots[bi][1], Math.min(def.range || 120, 1400), false)];
  }

  buy(id, at) {
    const g = this.g, def = TOWER_MAP[id]; at = at || this.bestSpot(def);
    if (!at) return null;
    const t = g.placeTower(id, at[0], at[1]);
    if (!t) return null;
    // plan: the main path with the best measured tier-5 value, then the better of the other two as a crosspath
    let main = 0, cross = 1;
    if (!def.levels) {
      let bv = -1;
      for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) if (q !== p) {
        const tiers = [0, 0, 0]; tiers[p] = 5; tiers[q] = 2;
        const row = this.V[id]?.[key(tiers)], w = row ? this.worth(id, tiers, 60) / row.cost : 0;
        // and the early tiers matter: a path that is useless until tier 5 is not what a player buys
        const t3 = [0, 0, 0]; t3[p] = 3; const r3 = this.V[id]?.[key(t3)], w3 = r3 ? this.worth(id, t3, 30) / r3.cost : 0;
        const v = w + w3 * 0.7 + this.r() * 1e-4;
        if (v > bv) { bv = v; main = p; cross = q; }
      }
    }
    this.plans.set(t, { steps: planSteps(def, main, cross), i: 0 });
    if (def.aim) t.target = Math.max(0, ['first', 'last', 'strong', 'close'].indexOf(def.aim));
    return t;
  }

  /** Detection near the road once Phase slimes come; anti-air under the lanes once flyers come. */
  duties() {
    const g = this.g, wave = g.wave + 1;
    if (wave >= PHASE_FROM - 1) {
      const seers = g.towers.filter((t) => t.eff.detect && !t.hero && t.def.kind !== 'farm').length;
      if (seers < 2) {
        // cheapest way to see Phase: a tower whose base or first upgrades detect
        for (const id of ['lantern', 'star', 'lumen']) {
          if (g.isBanned(id)) continue;
          if (g.towerCost(id) <= g.wallet) { const t = this.buy(id); if (t) return true; }
          return false; // save for it
        }
      }
    }
    return false;
  }

  /** Spend money. `between`: between waves (may buy towers); otherwise only cheap upgrades mid-wave. */
  spend(between) {
    const g = this.g;
    if (!this.opts.noHero && !g.towers.some((t) => t.hero) && g.wave >= 1 && g.wallet >= g.heroCost('mossa') + 150) {
      const at = this.bestSpot({ range: 160, kind: 'proj' }); if (at) g.placeHero('mossa', at[0], at[1]); this.placeGen = -1;
    }
    // an early farm on Normal and harder (a player reads the economy); upgrade its income path later
    if (!this.opts.noFarm && between && !g.isBanned('hive') && g.wave >= 6 && g.wave <= 30 && this.farmed < (g.diff.id === 'easy' ? 0 : 1) && g.wallet >= g.towerCost('hive') + 300) {
      const at = this.farmSpot(); if (at) { const t = g.placeTower('hive', at[0], at[1]); if (t) { this.farmed++; this.plans.set(t, { steps: [0, 0, 0, 2, 2], i: 0, farm: true }); } }
    }
    if (between && !this.opts.noParagon) this.paragon();
    if (between && this.opts.temple) this.temple();
    if (between && this.opts.watcher && g.wave >= 28 && !g.isBanned('watcher') && !g.towers.some((t) => t.def.id === 'watcher') && g.wallet >= g.towerCost('watcher')) this.buy('watcher');
    for (let k = 0; k < 40; k++) {
      if (between && this.duties()) continue;
      const farm = this.nextFarmUp();
      if (farm && farm.cost <= g.wallet) { g.upgrade(farm.t, farm.p); farm.pl.i++; continue; }
      const d = this.decide(this.leaking);
      if (!d) break;
      if (d.kind === 'up') { if (!g.upgrade(d.t, d.p)) break; this.plans.get(d.t).i++; this.ups = (this.ups || 0) + 1; }
      else if (!this.buy(d.id, d.spot)) break;
    }
  }

  /**
   * Paragons: pick the tier-5 tower whose Paragon adds the most value per dollar (victims included); build the cheapest
   * towers of its type to sacrifice, then ascend as soon as the XP and cash are there. One ascension in progress at a time.
   */
  paragon() {
    const g = this.g, wave = g.wave + 1;
    if (wave < 28) return;
    // choose a Paragon to work towards: the type whose Paragon adds the most per dollar, among towers already well
    // upgraded (main path 3+); the bot then favours that tower's upgrades (options()) until it reaches tier 5
    if (!this.pTarget || !g.towers.includes(this.pTarget) || this.pTarget.paragon) {
      this.pTarget = null; let best = 0;
      for (const t of g.towers) {
        if (t.paragon || !g.hasParagon(t) || Math.max(...t.tiers) < 3 || g.towers.some((o) => o.paragon && o.def === t.def)) continue;
        if (!this.V[t.def.id]?.P1) continue;
        const gain = (this.worth(t.def.id, 'P1', wave) - this.worthNear(t.def.id, t.tiers, wave)) * this.cover(t) / (g.paragonCost(t) + 20000) * (1 + (t.pxp || 0) / PARAGON.xpNeed);
        if (gain > best) { best = gain; this.pTarget = t; }
      }
      if (!this.pTarget) return;
    }
    const t = this.pTarget;
    this.reserve = 0;
    // a sensible player does not starve the defence for a Paragon right before a boss
    let bossSoon = false; for (let n = wave; n <= wave + 3; n++) if (bossFor(n)) bossSoon = true;
    if (bossSoon || this.margins().boss > 0.1 || wave < 41) return;
    if (!t.tiers.some((x) => x >= 5)) {
      // push it to tier 5: buy the next step of its main path now, or keep that much cash back from other purchases
      const pl = this.plans.get(t); const p = pl ? pl.steps[Math.min(pl.i, 4)] : t.tiers.indexOf(Math.max(...t.tiers));
      const info = g.upgradeInfo(t, p); if (!info || info.maxed || info.locked) return;
      if (g.wallet >= info.cost) { if (g.upgrade(t, p) && pl) pl.i++; this.mAt = -1; } else this.reserve = Math.min(info.cost, g.wallet * 0.8 + 400 * wave);
      return;
    }
    const have = g.paragonCandidates(t);
    // the XP comes from using the tower: wait for it before spending anything on the sacrifices
    if ((t.pxp || 0) + have.reduce((a, v) => a + (v.pxp || 0), 0) < PARAGON.xpNeed) return;
    const missing = Math.max(0, PARAGON.minVictims - have.length), each = g.towerCost(t.def.id), cost = g.paragonCost(t);
    if (g.wallet < cost + missing * each) { this.reserve = Math.min(cost + missing * each, g.wallet * 0.85 + 300 * wave); return; }
    for (let i = 0; i < missing; i++) { const at = this.bestSpot(t.def); if (!at || !g.placeTower(t.def.id, at[0], at[1])) return; this.placeGen = -1; }
    // sacrifice the cheap copies (all of them: their XP and tiers add power), never a copy that is itself tier 4+
    const now = g.paragonCandidates(t), cheap = now.filter((v) => Math.max(...v.tiers) <= 3);
    const victims = cheap.length >= PARAGON.minVictims ? cheap : now.slice().sort((a, b) => a.spent - b.spent).slice(0, PARAGON.minVictims);
    if (g.paragonPreview(t, victims).can && g.cmd('ascend', { tower: t.id, victims: victims.map((v) => v.id) })) { this.paragons = (this.paragons || 0) + 1; this.saving = 0; this.mAt = -1; this.pTarget = null; }
  }

  /** With opts.temple: a Sun God Temple beside the road, a Crimson Sanctum beside it, both upgraded over time. */
  temple() {
    const g = this.g; if (g.wave < 26 || g.isBanned('suntemple')) return;
    let tp = g.towers.find((t) => t.def.id === 'suntemple');
    if (!tp) { if (g.wallet < g.towerCost('suntemple') + 500) return; const at = this.bestSpot(TOWER_MAP.suntemple); if (!at) return; tp = g.placeTower('suntemple', at[0], at[1]); if (tp) { tp.target = 2; this.plans.set(tp, { steps: [0, 0, 0, 0], i: 0 }); } this.placeGen = -1; return; }
    if (!g.towers.some((t) => t.def.id === 'sanctum') && g.wallet >= g.towerCost('sanctum')) {
      for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2, x = tp.x + Math.cos(a) * 60, y = tp.y + Math.sin(a) * 60; if (g.canPlace(x, y)) { const s = g.placeTower('sanctum', x, y); if (s) { this.plans.set(s, { steps: [0, 0, 0, 0], i: 0, sanct: true }); this.placeGen = -1; } break; } }
    }
    for (const t of [tp, g.towers.find((o) => o.def.id === 'sanctum')]) { if (!t) continue; const info = g.upgradeInfo(t, 0); if (info && !info.maxed && !info.locked && g.wallet >= info.cost + 2000 && g.wave >= 30 + t.tiers[0] * 6) g.upgrade(t, 0); }
  }

  nextFarmUp() {
    const g = this.g;
    for (const [t, pl] of this.plans) {
      if (!pl.farm || pl.i >= pl.steps.length || !g.towers.includes(t)) continue;
      const info = g.upgradeInfo(t, pl.steps[pl.i]);
      if (!info || info.maxed || info.locked) { pl.i++; continue; }
      const gain = (info.up.mods.income || 0) * (1 + g.G.farm);
      if (gain * Math.max(0, g.endWave - g.wave - 2) > info.cost * 1.6 && g.endWave - g.wave > 10) return { t, p: pl.steps[pl.i], cost: info.cost, pl };
    }
    return null;
  }

  farmSpot() {
    const g = this.g; if (!this.spots) this.bestSpot({ range: 100 }); this.placeGen = -1;
    for (let i = 0; i < 400; i++) { const [x, y] = this.spots[Math.floor(this.r() * this.spots.length)]; if (g.canPlace(x, y) && this.coverage(x, y, 120, false) < 3) return [x, y]; }
    return null;
  }

  /** Abilities: on bosses, behemoths, big crowds, or when something is about to leak. */
  abilities() {
    const g = this.g;
    let danger = g.boss != null || g.enemies.length > 80;
    if (!danger) for (const e of g.enemies) { if (e.big) { danger = true; break; } const p = g.pathOf(e); if (e.d > p.length * 0.85) { danger = true; break; } }
    if (!danger) return;
    for (const t of g.towers) for (const a of t.abilities) {
      if (t.abilityCds[a.name] > 0) continue;
      if (a.id === 'cash') { g.useAbility(t, a); continue; }
      g.useAbility(t, a);
    }
  }

  /** Play one whole game. Returns a summary. */
  play(maxSteps = 60 * 60 * 120) {
    const g = this.g;
    let steps = 0;
    while (!g.over && steps < maxSteps) {
      if (!g.waveActive) { this.leaking = g.lives < this.lives0; this.lives0 = g.lives; this.spend(true); g.startWave(); }
      g.step(1 / 60); steps++;
      if (steps % 30 === 0) { this.spend(false); this.abilities(); }
      for (const t of g.towers) for (const a of t.abilities) if (a.id === 'cash' && t.abilityCds[a.name] <= 0) g.useAbility(t, a);
    }
    return { wave: g.wave, won: g.won, lives: Math.floor(g.lives), towers: g.towers.length };
  }
}
