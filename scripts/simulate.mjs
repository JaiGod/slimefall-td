/**
 * simulate.mjs — headless balance & crash test.
 * A "decent player" bot builds a mix of damage towers near the path, follows
 * sensible upgrade plans (main path to 4, secondary to 2), uses abilities on
 * bosses, then plays until it wins or loses.
 *
 *   node scripts/simulate.mjs [games=8] [difficulty=normal] [--pro] [--no-drill]
 *
 * --pro plays with the competent-player bot (scripts/bot.mjs) instead: it reads the tower audit's value table, places
 * for coverage, keeps detection and anti-air up, prepares for bosses and fires abilities. Use it for difficulty
 * targets (docs/BALANCING.md); the default bot is the old, deliberately weak one, kept because it is fast and stable.
 *
 * Use it as a regression test: if a change shifts the waves the bot reaches by a
 * lot, balance has moved. It also catches crashes across every map.
 *
 * After the games it runs a siege drill: every siege tower at every Mark against a tough
 * mixed wave in a sandbox game, so `npm test` always exercises all five towers, their
 * abilities, the zone clean-up and the visual-event budget — whatever the bot happened to buy.
 */
import { Game } from '../www/src/game/game.js';
import { CAMPAIGN } from '../www/src/data/maps.js';
import { ENEMIES, UNLOCK_WAVE } from '../www/src/data/enemies.js';
import { TOWERS } from '../www/src/data/towers.js';
import { TOWER_MAP } from '../www/src/data/towers.js';
import { FX_CAP } from '../www/src/config.js';
import { mulberry32 } from '../www/src/util.js';
import { ProBot } from './bot.mjs';
import { PARAGONS as PARAGONS_DATA } from '../www/src/data/paragons.js';

const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--')), PRO = process.argv.includes('--pro'), DRILL = !process.argv.includes('--no-drill');
/** --temple: the competent bot also raises a Sun God Temple + Crimson Sanctum; --watcher: it builds a Watcher Spire; --no-paragon: it never ascends. */
const BOT_OPTS = { temple: process.argv.includes('--temple'), watcher: process.argv.includes('--watcher'), noParagon: process.argv.includes('--no-paragon') };
const N = +ARGS[0] || 8, DIFF = ARGS[1] || 'normal';
const SIEGE = ['arcane', 'nexus', 'inferno', 'bastion', 'void', 'suntemple', 'watcher', 'sanctum'];
const ROSTER = ['pebble', 'thorn', 'beetle', 'crab', 'tesla', 'ember', 'hawk', 'mole', 'prism', 'rail', 'star', 'roost', 'orrery', 'blade', 'lantern', 'frost', 'beacon', 'hive', ...SIEGE];
/** Flyers first appear one wave after this; trap layers and summoners cannot touch them, so those stay on the road. */
const AIR_FROM = UNLOCK_WAVE[Object.keys(ENEMIES).find((k) => ENEMIES[k].fly)] - 1, GROUND_ONLY = ['trap', 'summon', 'farm'];
dataCheck();
const results = [];
for (let gi = 0; gi < N; gi++) {
  const map = CAMPAIGN[(gi * 3) % CAMPAIGN.length];
  const r = mulberry32(1000 + gi);
  const g = new Game({ mapId: map.id, diff: DIFF, mode: 'campaign', seed: 42 + gi }, null, {});
  const t0 = Date.now();
  try {
    if (PRO) { const bot = new ProBot(g, gi, BOT_OPTS); bot.play(); g.botParagons = bot.paragons || 0; throw 'done'; }
    if (g.cash - g.heroCost('mossa') >= 250) g.placeHero('mossa', ...spot(g, r));
    const plan = new Map(); // tower -> [main, second]
    let built = 0;
    while (!g.over) {
      if (!g.waveActive) {
        for (let k = 0; k < 60; k++) {
          const wantMore = g.towers.length < 3 + g.wave / 2.5;
          if (wantMore && r() < 0.65) {
            const pool = ROSTER.filter((id) => (id !== 'hive' || g.wave < 30) && (id !== 'beacon' || g.towers.length > 6));
            const id = pool[Math.floor(r() * pool.length)];
            // siege towers have one upgrade track; the bot still rolls the dice so the roster towers' plans stay as they were
            // once flyers are in the waves, every fourth tower goes under an air lane, as a player would answer them
            if (g.towerCost(id) <= g.cash) { const t = g.placeTower(id, ...spot(g, r, g.wave >= AIR_FROM && ++built % 4 === 0 && !GROUND_ONLY.includes(TOWER_MAP[id].kind))); if (t) { const pl = [Math.floor(r() * 3), Math.floor(r() * 3)]; plan.set(t, t.def.levels ? [0, 0] : pl); } }
          } else {
            // cheapest available planned upgrade
            let best = null;
            for (const t of g.towers) {
              if (t.hero) continue;
              const [a, b] = plan.get(t) || [0, 1];
              for (const p of [a, b === a ? (a + 1) % 3 : b]) {
                const info = g.upgradeInfo(t, p); if (!info || info.maxed || info.locked) continue;
                if ((p === a && t.tiers[p] >= 5) || (p !== a && t.tiers[p] >= 2)) continue;
                if (!best || info.cost < best.cost) best = { t, p, cost: info.cost };
              }
            }
            if (best && best.cost <= g.cash) g.upgrade(best.t, best.p);
          }
        }
        if (!g.towers.some((t) => t.hero) && g.cash >= g.heroCost('mossa')) g.placeHero('mossa', ...spot(g, r));
        g.startWave();
      }
      g.step(1 / 60);
      if (g.boss || g.enemies.length > 120) for (const t of g.towers) for (const a of t.abilities) if (t.abilityCds[a.name] <= 0) g.useAbility(t, a);
    }
    report();
  } catch (e) {
    if (e === 'done') { report(); continue; }
    console.error('CRASH on', map.id, 'wave', g.wave, e); process.exitCode = 1; break;
  }
  function report() {
    const siege = g.towers.filter((t) => t.def.levels), all = g.towers.reduce((a, t) => a + t.dmgDone, 0) || 1;
    results.push({ map: map.id, diff: DIFF, wave: g.wave, won: g.won, towers: g.towers.length, lives: Math.floor(g.lives),
      siege: siege.map((t) => `${t.def.id}${t.vis}`).join(' ') || '-', paragons: g.towers.filter((t) => t.paragon).map((t) => `${t.def.id}°${t.paragon}`).join(' ') || '-', 'siege dmg': Math.round(100 * siege.reduce((a, t) => a + t.dmgDone, 0) / all) + '%', ms: Date.now() - t0 });
  }
}
console.table(results);
if (PRO) console.log(`${DIFF} (competent bot): won ${results.filter((r) => r.won).length} of ${results.length}, average wave ${(results.reduce((a, r) => a + r.wave, 0) / results.length).toFixed(1)}`);
if (!process.exitCode && DRILL) { siegeDrill(); paragonDrill(); }

/** Data rules the engine relies on but cannot enforce: fail fast when someone edits data/*.js into an inconsistent state. */
function dataCheck() {
  const bad = [];
  for (const [id, e] of Object.entries(ENEMIES)) {
    for (const c of e.children) { if (!ENEMIES[c]) bad.push(`${id}: unknown child ${c}`); else if (e.fly && !ENEMIES[c].fly) bad.push(`${id} flies but its child ${c} does not (children inherit the air lane)`); }
    if (!e.secret && !e.rare && !e.boss && UNLOCK_WAVE[id] == null) bad.push(`${id}: no UNLOCK_WAVE`);
    if (e.squad && !e.tip) bad.push(`${id}: specialist without a tip`);
  }
  for (const t of TOWERS) {
    if (!t.emoji || !t.color || !t.desc) bad.push(`${t.id}: missing emoji/color/desc`);
    if (t.levels ? t.paths.length !== 1 || t.paths[0].ups.length !== 4 : t.paths.length !== 3 || t.paths.some((p) => p.ups.length !== 5)) bad.push(`${t.id}: wrong upgrade layout`);
    for (const k of Object.keys(t)) if (/[a-z]X$/.test(k)) bad.push(`${t.id}: stat "${k}" ends in X (reserved for multiply mods)`);
  }
  if (bad.length) { console.error('DATA CHECK FAILED\n' + bad.join('\n')); process.exit(1); }
}

/**
 * Every siege tower at every Mark, alone against the same tough wave. Fails the run on an exception, a tower that
 * deals no damage, a step that floods the visual-event queue, zones left behind, or a checkpoint that does not round-trip.
 */
function siegeDrill() {
  const map = CAMPAIGN[0], rows = [], fails = [];
  const flyer = Object.keys(ENEMIES).find((k) => ENEMIES[k].fly), shielded = Object.keys(ENEMIES).find((k) => ENEMIES[k].shield && !ENEMIES[k].boss);
  const WAVE = [['titan', 3], ['crystal', 14], ['jelly', 30], ['shell', 8], ...(flyer ? [[flyer, 8]] : []), ...(shielded ? [[shielded, 4]] : [])];
  for (const id of SIEGE) {
    const row = { tower: TOWER_MAP[id].name };
    for (let mk = 0; mk <= 4; mk++) {
      const g = new Game({ mapId: map.id, diff: 'normal', mode: 'sandbox', seed: 7 }, null, {});
      let maxFx = 0;
      try {
        g.wave = 30; // HP scaling of a mid-game wave
        const r = mulberry32(99), [x, y] = spot(g, r);
        const t = g.placeTower(id, x, y);
        for (let i = 0; i < mk; i++) if (!g.upgrade(t, 0)) throw new Error('upgrade refused');
        if (t.vis !== mk + 1) throw new Error(`vis ${t.vis} at Mk ${mk + 1}`);
        if (id === 'sanctum') { // the bond: a temple beside the sanctum is linked, empowered, and offerings count for more
          let tp = null; for (let k = 0; k < 40 && !tp; k++) { const a = k * 0.7; tp = g.placeTower('suntemple', x + Math.cos(a) * 70, y + Math.sin(a) * 70); }
          if (!tp) throw new Error('no room for a temple beside the sanctum');
          g.refreshAll();
          if (!t.links.includes(tp.id) || !(tp.crimson > 0) || !(tp.crimsonFx?.dmg > 0)) throw new Error(`sanctum not linked: links ${t.links}, crimson ${tp.crimson}`);
          if (mk === 4) { t.abilityCds[t.abilities[0].name] = 0; if (!g.useAbility(t, t.abilities[0]) || !(tp.bloodT > 0)) throw new Error('Blood Moon did nothing'); }
          g.sell(tp); g.refreshAll();
          if (t.links.length) throw new Error('link survives selling the temple');
        }
        if (g.isTemple(t)) { // the altar: offer two towers built beside it, check Radiance, the fx event and that nothing is refunded
          const fed = [];
          for (let k = 0; k < 40 && fed.length < 2; k++) { const a = r() * Math.PI * 2, d = 45 + r() * 90, v = g.placeTower('pebble', x + Math.cos(a) * d, y + Math.sin(a) * d); if (v) { g.upgrade(v, 0); fed.push(v); } }
          const cash0 = g.cash, cands = g.offeringsFor(t).map((o) => o.t);
          if (fed.some((v) => !cands.includes(v))) throw new Error('a tower beside the temple cannot be offered');
          g.fx.length = 0;
          if (g.sacrifice(t, fed) !== fed.length) throw new Error('sacrifice refused');
          if (!(t.radiance > 0) || g.towers.some((v) => fed.includes(v)) || g.cash !== cash0) throw new Error(`sacrifice: radiance ${t.radiance}, towers left ${g.towers.length}, cash ${g.cash - cash0}`);
          if (g.fx.filter((e) => e.type === 'sacrifice').length !== fed.length) throw new Error('no sacrifice fx event');
          if (g.sacrifice(t, [t]) !== 0) throw new Error('a temple offered itself');
        }
        // checkpoint round trip (def id + tiers)
        const g2 = new Game({ mapId: map.id, diff: 'normal', mode: 'sandbox', seed: 7 }, null, {}); g2.restore(JSON.parse(JSON.stringify(g.serialize())));
        const t2 = g2.towers[0];
        if (id === 'watcher') t.riftT = t.eff.summonCd; // start charged so every Mark summons during the drill
        if (!t2 || t2.def.id !== id || t2.vis !== t.vis || t2.eff.dmg !== t.eff.dmg || t2.abilities.length !== t.abilities.length || t2.radiance !== t.radiance) throw new Error('checkpoint mismatch');
        g.waveActive = true; g.spawnT = 0;
        let k = 0; for (const [type, n] of WAVE) for (let i = 0; i < n; i++) g.queue.push({ t: 0.25 * k++, type, pi: 0, flags: {} });
        g.queue.sort((a, b) => b.t - a.t);
        for (let step = 0; step < 60 * 150 && (g.queue.length || g.enemies.length); step++) {
          g.fx.length = 0; g.step(1 / 60);
          if (g.fx.length > maxFx) maxFx = g.fx.length;
          for (const a of t.abilities) if (t.abilityCds[a.name] <= 0 && g.enemies.length > 5) g.useAbility(t, a);
        }
        for (let step = 0; step < 60 * 12; step++) g.step(1 / 60); // let holes, pools and delayed blasts play out
        const left = g.zones.filter((z) => z.type !== 'staticfield').length;
        if (!(t.dmgDone > 0)) throw new Error('dealt no damage');
        if (maxFx > FX_CAP.step + 30) throw new Error(`${maxFx} visual events in one step`);
        if (id === 'watcher' && !g.session.summons) throw new Error('the Watcher never came out');
        if (g.summons.length) throw new Error('a Watcher outlived its watch');
        if (left || t.holes || t.pools || t.fires || t.beamTo) throw new Error(`left behind: ${left} zones, ${t.holes} holes, ${t.pools} pools, ${t.fires} sun-fires, beam ${!!t.beamTo}`);
        g.sell(t); g.step(1 / 60);
        if (g.zones.length) throw new Error('zones survive selling the tower');
        row['Mk ' + (mk + 1)] = `${Math.round(t.dmgDone)} dmg · ${g.session.pops} pops`;
      } catch (e) { fails.push(`${id} Mk ${mk + 1}: ${e.stack || e}`); row['Mk ' + (mk + 1)] = 'FAIL'; }
    }
    rows.push(row);
  }
  console.log('Siege drill (each tower alone vs the same wave, sandbox):');
  console.table(rows);
  if (fails.length) { console.error('SIEGE DRILL FAILED\n' + fails.join('\n')); process.exitCode = 1; }
}

/** A free building spot beside a road — or, with `air`, under one of the flyers' lanes (they ignore the road). */
function spot(g, r, air = false) {
  const lanes = air ? g.airLanes() : g.paths;
  for (let i = 0; i < 500; i++) {
    const p = lanes[Math.floor(r() * lanes.length)];
    const s = p.samples[Math.floor(r() * p.samples.length)];
    const a = r() * Math.PI * 2, d = 45 + r() * 50;
    const x = s.x + Math.cos(a) * d, y = s.y + Math.sin(a) * d;
    if (g.canPlace(x, y)) return [x, y];
  }
  return [640, 360];
}

/**
 * Every roster tower's Paragon (degree 1 and 50), alone against the same wave: it must deal damage, fire its signature,
 * keep the visual-event budget, clean up its zones, and survive a checkpoint. One real ascension through game.cmd checks
 * the rules (cash, sacrifices, XP, the fx events) end to end.
 */
function paragonDrill() {
  const map = CAMPAIGN[0], fails = [], rows = [];
  const WAVE = [['titan', 3], ['crystal', 14], ['jelly', 30], ['shell', 8], ['wisp', 8], ['aegis', 4], ['hollowmaw', 2], ['bulwark', 2]];
  // the rules, end to end
  try {
    const g = new Game({ mapId: map.id, diff: 'normal', mode: 'campaign', seed: 7, cash: 2e6 }, null, {});
    const r = mulberry32(5), P = (id) => { const [x, y] = spot(g, r); return g.cmd('place', { id, x, y }); };
    const t = P('crab'); for (let i = 0; i < 5; i++) g.cmd('upgrade', { tower: t.id, path: 0 });
    const v = [P('crab'), P('crab')];
    if (g.cmd('ascend', { tower: t.id, victims: v.map((x) => x.id) })) throw new Error('ascended without XP');
    t.pxp = 7000; const cash0 = g.cash, cost = g.paragonCost(t);
    if (g.cmd('ascend', { tower: t.id, victims: [v[0].id] })) throw new Error('ascended with one sacrifice');
    g.fx.length = 0;
    if (!g.cmd('ascend', { tower: t.id, victims: v.map((x) => x.id) })) throw new Error('ascension refused');
    if (t.paragon < 1 || t.vis !== 6 || g.towers.length !== 1 || Math.round(cash0 - g.cash) !== cost) throw new Error(`after ascension: degree ${t.paragon}, vis ${t.vis}, towers ${g.towers.length}, paid ${cash0 - g.cash} of ${cost}`);
    if (g.fx.filter((e) => e.type === 'sacrifice').length !== 2 || !g.fx.some((e) => e.type === 'paragon')) throw new Error('missing paragon / sacrifice fx');
    const w = P('crab'); for (let i = 0; i < 5; i++) g.cmd('upgrade', { tower: w.id, path: 1 }); w.pxp = 9999;
    const x = P('crab'), y = P('crab');
    if (g.paragonPreview(w, [x, y]).can) throw new Error('two Paragons of one type');
    const d0 = t.paragon; if (!g.cmd('ascend', { tower: t.id, victims: [x.id, y.id, w.id] }) || !(t.paragon > d0)) throw new Error('empower failed');
  } catch (e) { fails.push('rules: ' + (e.stack || e)); }
  for (const def of TOWERS) {
    if (def.levels) continue;
    const row = { tower: def.id };
    for (const deg of [1, 50]) {
      try {
        const g = new Game({ mapId: map.id, diff: 'normal', mode: 'sandbox', seed: 7 }, null, {});
        g.wave = 40; const r = mulberry32(99), [x, y] = spot(g, r);
        const t = g.placeTower(def.id, x, y);
        t.ppow = 2000 * Math.pow((deg - 1) / 99, 1 / 0.6); t.paragon = deg; t.pdef = PARAGONS_DATA[def.id]; g.computeBase(t); g.refreshAll();
        if (t.vis !== 6 || !(t.eff.rate > 0)) throw new Error('bad paragon stats');
        const g2 = new Game({ mapId: map.id, diff: 'normal', mode: 'sandbox', seed: 7 }, null, {}); g2.restore(JSON.parse(JSON.stringify(g.serialize())));
        if (g2.towers[0].paragon !== deg || g2.towers[0].eff.dmg !== t.eff.dmg) throw new Error('checkpoint mismatch');
        g.waveActive = true; let k = 0, sig = 0, maxFx = 0;
        for (const [type, n] of WAVE) for (let i = 0; i < n; i++) g.queue.push({ t: 0.25 * k++, type, pi: 0, flags: {} });
        g.queue.sort((a, b) => b.t - a.t);
        for (let s = 0; s < 60 * 90 && (g.queue.length || g.enemies.length); s++) {
          g.fx.length = 0; g.step(1 / 60); maxFx = Math.max(maxFx, g.fx.length); sig += g.fx.filter((e) => e.type === 'paragonsig').length;
          for (const a of t.abilities) if (t.abilityCds[a.name] <= 0 && g.enemies.length > 5) g.useAbility(t, a);
        }
        for (let s = 0; s < 60 * 12; s++) g.step(1 / 60);
        if (!(t.dmgDone > 0) && t.eff.kind !== 'support') throw new Error('dealt no damage');
        if (!sig) throw new Error('signature never fired');
        if (maxFx > 60 + 40) throw new Error(`${maxFx} visual events in one step`);
        if (g.zones.length || t.ppools) throw new Error(`left behind: ${g.zones.length} zones, ${t.ppools} pools`);
        g.sell(t); g.step(1 / 60);
        row['°' + deg] = `${Math.round(t.dmgDone)} dmg · ${sig} sig`;
      } catch (e) { fails.push(`${def.id} paragon ${deg}: ${e.stack || e}`); row['°' + deg] = 'FAIL'; }
    }
    rows.push(row);
  }
  console.log('Paragon drill (each Paragon alone vs the same wave, sandbox):');
  console.table(rows);
  if (fails.length) { console.error('PARAGON DRILL FAILED\n' + fails.join('\n')); process.exitCode = 1; }
}
