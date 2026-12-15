/**
 * audit.mjs — tower power audit (docs/BALANCING.md "Measuring balance").
 *
 * Every tower at every audited build (roster: each path 1–5 alone plus 5-2-0 / 5-0-2 style crosspaths;
 * siege: Mk I–V) stands alone beside a straight test road and faces six saturating test waves for 20 s:
 * swarm (layered Prisms), armour (Crystals + Shellbacks), behemoth (Gloop Titans), boss (wave-60 Chrono Slimes),
 * flyers (Wisps + Gasbags) and shields (Aegis). The number is damage per second (HP actually removed), so
 * throughput per dollar is directly comparable across towers. Abilities are fired whenever ready.
 *
 *   node scripts/audit.mjs                  # print the outlier table (fits DPS ≈ a·cost^b per test)
 *   node scripts/audit.mjs --write          # also write scripts/tower-values.json for the competent bot
 *   node scripts/audit.mjs --only=void,nexus
 * Runs on two worker processes; about 5–8 minutes for the whole roster.
 */
import { fork } from 'child_process';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { Game } from '../www/src/game/game.js';
import { MAP_MAP } from '../www/src/data/maps.js';
import { TOWERS } from '../www/src/data/towers.js';
import { ENEMIES, rbe } from '../www/src/data/enemies.js';
import { PARAGONS } from '../www/src/data/paragons.js';
import { powerFor } from '../www/src/game/systems/paragon.js';

const AUDIT_PARAGONS = !process.argv.includes('--no-paragons');

MAP_MAP.__road = { id: '__road', name: 'Test Road', theme: 'meadow', tier: 'beginner', region: 'vale', world: { x: 0, y: 0 }, blockers: 0,
  paths: [[[-40, 360], [1320, 360]]], weather: ['clear'] };

export const TESTS = {
  swarm: [['prism', 1000, 0.02]],
  armour: [['crystal', 150, 0.13], ['shell', 150, 0.13]],
  behemoth: [['titan', 60, 0.33]],
  boss: [['chrono', 3, 6]],
  flyers: [['wisp', 2500, 0.008], ['gasbag', 20, 1]],
  shields: [['aegis', 300, 0.066]],
};
export const WEIGHTS = { swarm: 0.3, armour: 0.15, behemoth: 0.15, boss: 0.15, flyers: 0.15, shields: 0.1 };
export const SPOT = { x: 640, y: 312 };

/** One tower group beside the test road against one wave. build: [{ id, tiers, x, y, measure? }]. */
export function scenario({ build, wave, waveN = 40, diff = 'normal', dur = 20, abilities = true, seed = 7, extra = null, mult = 1 }) {
  const g = new Game({ mapId: '__road', diff, mode: 'sandbox', seed }, null, {});
  g.wave = waveN;
  const towers = [];
  for (const b of build) {
    const t = b.hero ? g.placeHero(b.hero, b.x, b.y) : g.placeTower(b.id, b.x, b.y);
    if (!t) throw new Error('cannot place ' + b.id);
    if (b.tiers) for (let p = 0; p < 3; p++) for (let i = 0; i < b.tiers[p]; i++) if (!g.upgrade(t, p)) throw new Error(`upgrade refused ${b.id} ${b.tiers}`);
    if (b.paragon) { // a Paragon of this degree (2.2): its cash price counts, the sacrifices it consumed do not
      t.ppow = powerFor(b.paragon); t.paragon = b.paragon; t.pdef = PARAGONS[b.id]; t.sigT = 0.5; t.spent += g.paragonCost(t);
      g.computeBase(t); g.refreshAll();
    }
    // the Watcher Spire is measured over one whole rift cycle, starting charged (see `cycle` below)
    if (t.eff.kind === 'watcher') t.riftT = t.eff.summonCd;
    t.measure = b.measure !== false; towers.push(t);
  }
  extra?.(g, towers);
  const sched = [];
  for (const [type, n0, gap0] of wave) for (let i = 0, n = Math.round(n0 * mult), gap = gap0 / mult; i < n; i++) {
    const def = ENEMIES[type];
    sched.push({ t: 0.25 + i * gap, type, flags: def.boss ? { boss: 2, bossWave: Math.max(60, waveN) } : {}, d: def.speed <= 40 ? 440 : 0 });
  }
  sched.sort((a, b) => b.t - a.t);
  const steps = Math.round(dur * 60);
  let s = 0, time = 0;
  for (; s < steps && (sched.length || g.enemies.length); s++) {
    time += 1 / 60;
    while (sched.length && sched[sched.length - 1].t <= time) { const q = sched.pop(); g.spawnEnemy(q.type, 0, q.d, q.flags); }
    g.fx.length = 0; g.step(1 / 60);
    if (abilities) for (const t of towers) for (const a of t.abilities) if (t.abilityCds[a.name] <= 0 && (g.enemies.length > 5 || g.boss)) g.useAbility(t, a);
  }
  const dmg = towers.filter((t) => t.measure).reduce((a, t) => a + t.dmgDone, 0);
  // a Watcher deals all its damage in one short watch, then nothing for summonCd seconds: average it over the cycle
  const w = towers.find((t) => t.eff.kind === 'watcher'), cycle = w ? w.eff.summonCd + w.eff.summonDur : 0;
  const dps = w ? dmg / cycle : dmg / Math.max(1, s / 60);
  return { cost: towers.reduce((a, t) => a + t.spent, 0), dmg, dps, burst: w ? dmg / w.eff.summonDur : dps, towers, g };
}

export function buildsFor(def) {
  if (def.levels) return [0, 1, 2, 3, 4].map((k) => [k, 0, 0]);
  const out = [[0, 0, 0]];
  for (let p = 0; p < 3; p++) {
    for (let k = 1; k <= 5; k++) { const t = [0, 0, 0]; t[p] = k; out.push(t); }
    for (let q = 0; q < 3; q++) if (q !== p) { const t = [0, 0, 0]; t[p] = 5; t[q] = 2; out.push(t); }
  }
  return out;
}

function auditTowers(ids) {
  const out = [];
  for (const def of TOWERS.filter((d) => ids.includes(d.id))) {
    for (const tiers of buildsFor(def)) {
      const row = { id: def.id, cat: def.cat, build: tiers.join('-') };
      for (const [name, wave] of Object.entries(TESTS)) {
        const r = scenario({ build: [{ id: def.id, tiers, ...SPOT }], wave, dur: def.kind === 'watcher' ? 30 : 20 });
        row.cost = r.cost; row[name] = Math.round(r.dps * 10) / 10; row.detect = !!r.towers[0].eff.detect;
        if (def.kind === 'watcher') row['burst ' + name] = Math.round(r.burst);
      }
      out.push(row);
    }
    // Paragons at two degrees (key 'P<degree>'): the competent bot reads them to decide when an ascension pays
    if (PARAGONS[def.id] && !def.levels && AUDIT_PARAGONS) for (const d of [1, 25]) {
      const row = { id: def.id, cat: def.cat, build: 'P' + d };
      for (const [name, wave] of Object.entries(TESTS)) {
        const r = scenario({ build: [{ id: def.id, tiers: [0, 0, 0], paragon: d, ...SPOT }], wave });
        row.cost = r.cost; row[name] = Math.round(r.dps * 10) / 10; row.detect = !!r.towers[0].eff.detect;
      }
      out.push(row);
    }
  }
  return out;
}

/** Fit log(dps) = a + b·log(cost) per test over every damage-dealing build; score = weighted mean of dps / fit. */
export function score(rows) {
  const dmg = rows.filter((r) => r.cost && r.swarm != null), fit = {};
  for (const k of Object.keys(TESTS)) {
    const pts = dmg.filter((r) => r[k] > 0.5 && !r.build.startsWith('P')).map((r) => [Math.log(r.cost), Math.log(r[k])]);
    const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
    const b = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
    fit[k] = { a: my - b * mx, b };
  }
  for (const r of dmg) r.score = Math.round(100 * Object.keys(TESTS).reduce((a, k) => a + WEIGHTS[k] * (r[k] || 0) / Math.exp(fit[k].a + fit[k].b * Math.log(r.cost)), 0)) / 100;
  return { rows: dmg, fit };
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain && process.argv[2] === '--worker') {
  process.on('message', (ids) => { process.send(auditTowers(ids)); process.exit(0); });
} else if (isMain) {
  const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
  const ids = TOWERS.map((t) => t.id).filter((id) => !only.length || only.includes(id));
  const NW = 2, shards = Array.from({ length: NW }, (_, k) => ids.filter((_, i) => i % NW === k));
  const parts = await Promise.all(shards.map((sh) => new Promise((res, rej) => {
    const w = fork(fileURLToPath(import.meta.url), ['--worker']); w.on('message', res); w.on('error', rej); w.send(sh);
  })));
  const rows = parts.flat();
  const { rows: scored } = score(rows);
  scored.sort((a, b) => b.score - a.score);
  if (process.argv.includes('--table')) { console.table(scored.filter((r) => !only.length || only.includes(r.id)).map((r) => ({ id: r.id, build: r.build, cost: r.cost, score: r.score, swarm: r.swarm, armour: r.armour, behemoth: r.behemoth, boss: r.boss, flyers: r.flyers, shields: r.shields }))); }
  console.table(scored.slice(0, 25).map((r) => ({ id: r.id, build: r.build, cost: r.cost, score: r.score, swarm: r.swarm, armour: r.armour, behemoth: r.behemoth, boss: r.boss, flyers: r.flyers, shields: r.shields })));
  if (process.argv.includes('--write')) {
    const V = {};
    for (const r of rows) { (V[r.id] = V[r.id] || {})[r.build] = { cost: r.cost, swarm: r.swarm, armour: r.armour, behemoth: r.behemoth, boss: r.boss, flyers: r.flyers, shields: r.shields, detect: r.detect }; }
    writeFileSync(new URL('./tower-values.json', import.meta.url), JSON.stringify(V));
    console.log('wrote scripts/tower-values.json');
  }
  if (process.argv.includes('--json')) writeFileSync(process.env.AUDIT_OUT || '/tmp/audit-rows.json', JSON.stringify(rows));
}
