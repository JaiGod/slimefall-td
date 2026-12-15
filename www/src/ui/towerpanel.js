/**
 * towerpanel.js — everything the UI says about a tower: the selected-tower panel (level, live DPS,
 * upgrade cards with before → after numbers, abilities, mastery, sell) and the shared read-outs
 * used by the shop tooltip and the Almanac (role, damage type, what it is good and bad against).
 */
import { h, bar, seg, toast, modal } from './dom.js';
import { TARGET_MODES, WATCHER } from '../config.js';
import { CATEGORIES, describeMods } from '../data/towers.js';
import { ENEMIES } from '../data/enemies.js';
import { heroXpFor } from '../data/heroes.js';
import { masteryInfo, MASTERY_RANKS } from '../data/meta.js';
import { applyMods } from '../game/game.js';
import { PARAGON, PARAGONS } from '../data/paragons.js';
import { powerFor } from '../game/systems/paragon.js';
import { fmt } from '../util.js';
import { audio } from '../audio.js';

const KIND_LABEL = { proj: 'Projectile', beam: 'Beam', aoe: 'Pulse', aura: 'Aura', trap: 'Trap layer', orbit: 'Orbiting blades', support: 'Support', farm: 'Income',
  summon: 'Summoner', watcher: 'Summons the Watcher', sanctum: 'Temple support', mortar: 'Artillery', siegebeam: 'Sustained beam', vortex: 'Singularity', solar: 'Solar beam' };
export const kindLabel = (k) => KIND_LABEL[k] || (k ? k[0].toUpperCase() + k.slice(1) : '');
/** Damage types: label + the element colour shared with models and FX (docs/ARCHITECTURE.md, "Visual events"). */
export const DTYPE = { sharp: ['Sharp', '#e5e7eb'], blast: ['Blast', '#ffb347'], fire: ['Fire', '#ff6a1f'], ice: ['Ice', '#8fe1ff'], energy: ['Energy', '#fff27a'],
  magic: ['Magic', '#c08bff'], poison: ['Poison', '#9bff3d'], nature: ['Nature', '#7ed957'] };
export const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
export const dtypeChip = (d) => (DTYPE[d] ? h('span.tag.dt', h('i', { style: { background: DTYPE[d][1] } }), DTYPE[d][0]) : null);
export const stars = (n, max = 5) => h('span.stars', { 'aria-label': `Level ${n} of ${max}` }, Array.from({ length: max }, (_, i) => h('i' + (i < n ? '.on' : ''), '★')));
const short = (v) => (v >= 1e4 ? fmt(v) : v >= 100 ? String(Math.round(v)) : String(+v.toFixed(1)));

const pct = (v) => Math.round(v * 100) + '%', plusPct = (v) => (v < 0 ? '−' + pct(-v) : '+' + pct(v)), int = (v) => String(Math.round(v)), dec = (v) => String(+v.toFixed(1)), sec = (v) => +v.toFixed(1) + 's';
/** [stat key, label, formatter] in display priority. `rate` is seconds between attacks, shown as attacks per second. */
const STATS = [
  ['dmg', 'Damage', dec], ['rate', 'Attacks per second', (v) => (1 / v).toFixed(2)], ['range', 'Range', (v) => (v >= 2000 ? 'Whole map' : int(v))], ['pierce', 'Pierce', int],
  ['count', 'Shots', int], ['splash', 'Blast radius', int], ['chain', 'Chain jumps', int], ['dot', 'Damage over time', (v) => dec(v) + '/s'],
  ['slow', 'Slow', pct], ['stun', 'Stun', sec], ['knock', 'Knockback', int], ['crit', 'Crit chance', pct], ['boss', 'Versus behemoths', plusPct],
  ['income', 'Income per wave', (v) => '$' + fmt(v)], ['bank', 'Interest', pct], ['lifeRegen', 'Lives per wave', int],
  ['buffRate', 'Ally attack speed', plusPct], ['buffDmg', 'Ally damage', (v) => '+' + dec(v)], ['buffRange', 'Ally range', plusPct], ['buffPierce', 'Ally pierce', (v) => '+' + int(v)],
  ['discount', 'Discount nearby', pct], ['bounty', 'Pop cash nearby', plusPct],
  ['blades', 'Blades', int], ['mMax', 'Minions', int], ['mDmg', 'Minion damage', dec], ['mHp', 'Minion health', int], ['trapMax', 'Traps', int], ['trapPierce', 'Trap uses', int],
  // siege towers (data/towers.js header)
  ['echo', 'Second blast', pct], ['shock', 'Stagger', sec], ['fork', 'Forked bolts', int], ['beams', 'Targets held', int], ['ramp', 'Bonus at full heat', (v) => '×' + dec(1 + v)],
  ['holes', 'Singularities', int], ['pull', 'Pull strength', int], ['impact', 'Impact shockwave', pct], ['execute', 'Executes below', pct],
  ['summonDur', 'Watcher stays', sec], ['summonCd', 'Rift recharge', sec], ['split', 'Split beams', int],
  ['radMax', 'Power at full radiance', plusPct], ['offerCap', 'Altar holds', (v) => '$' + fmt(v)], ['flare', 'Corona every', sec], ['strikeEvery', 'Sun strike every', (v) => int(v) + ' beams'],
];
const NO_RATE = ['farm', 'support'];
/** For these kinds `rate` is not an attack speed: a damage tick (Inferno) or the pause between singularities (Void). */
const RATE_AS = { watcher: (v) => ['Gaze every', sec(v)], siegebeam: (v) => ['Damage ticks per second', (1 / v).toFixed(1)], vortex: (v) => ['Singularity every', sec(v)] };
const FLAGS = { detect: 'Sees Phase slimes', ap: 'Pierces armour', homing: 'Homing shots', brittle: 'Makes targets brittle', strip: 'Strips Phase and Regen', bossSlow: 'Slows behemoths',
  bossKnock: 'Pushes behemoths', grantDetect: 'Allies see Phase slimes', buffAp: 'Allies pierce armour', global: 'Reaches the whole map', mBoom: 'Minions explode', sniper: 'Reaches the whole map', line: 'Hits everything in a line',
  sunfire: 'Leaves sun-fire on the road' };

/** Stat rows worth showing for a stat block (effective or base). */
export function statRows(s, max = 6) {
  const out = [];
  for (const [k, label, f] of STATS) {
    const v = s[k]; if (typeof v !== 'number' || !v) continue;
    if (k === 'rate' && NO_RATE.includes(s.kind)) continue;
    if (k === 'rate' && RATE_AS[s.kind]) { out.push(RATE_AS[s.kind](v)); continue; }
    if (k === 'range' && (s.sniper || s.global)) { out.push([label, 'Whole map']); continue; }
    if (k === 'pierce' && (v <= 1 || NO_RATE.includes(s.kind))) continue;
    if (k === 'count' && v <= 1) continue;
    out.push([label, f(v)]); if (out.length >= max) break;
  }
  return out;
}

/** What an upgrade changes: apply its mods to a copy of the tower's base stats and diff. */
export function upgradeDeltas(base, mods) {
  const after = { ...base }; applyMods(after, mods);
  const nums = [], flags = [];
  for (const [k, label, f] of STATS) {
    const a = base[k] || 0, b = after[k] || 0;
    if (a === b || typeof b !== 'number' || typeof a !== 'number') continue;
    if (k === 'rate' && (NO_RATE.includes(after.kind) || !a || !b)) continue;
    const ra = k === 'rate' && RATE_AS[after.kind];
    nums.push({ label: ra ? ra(b)[0] : label, from: a ? (ra ? ra(a)[1] : f(a)) : null, to: ra ? ra(b)[1] : f(b), better: k === 'rate' ? b < a : b > a });
  }
  if (after.dtype !== base.dtype && DTYPE[after.dtype]) flags.push(`${DTYPE[after.dtype][0]} damage`);
  if (after.kind !== base.kind) flags.push(`Becomes: ${kindLabel(after.kind)}`);
  for (const k in FLAGS) if (after[k] && !base[k]) flags.push(FLAGS[k]);
  if (mods.ability) flags.push(`Ability: ${mods.ability.name}`);
  return { nums, flags };
}

/** Good-against / weak-against lines derived from the stat block, so new towers describe themselves. */
export function matchups(def) {
  const good = [], weak = [], k = def.kind;
  if (def.splash || def.chain || ['aoe', 'aura', 'mortar', 'orbit', 'vortex'].includes(k) || def.radial || (def.pierce || 1) >= 5) good.push('crowds');
  if (def.boss > 0 || def.sniper || def.rail || (def.dmg || 0) >= 4 || k === 'siegebeam') good.push('behemoths and bosses');
  if (k === 'solar') good.push('lines of slimes', 'anything, once its altar is fed');
  if (k === 'watcher') good.push('bosses, behemoths and elites, in bursts', 'flyers');
  if (k === 'sanctum') good.push('Sun God Temples in its aura');
  if (def.slow || def.stun || def.knock) good.push('fast slimes');
  if (def.detect) good.push('Phase slimes');
  if (def.ap) good.push('armoured slimes');
  if (k === 'farm' || def.income) good.push('your wallet');
  if (k === 'support') good.push('every tower in its reach');
  if (k === 'trap') good.push('stragglers near the gate');
  const immune = Object.values(ENEMIES).filter((e) => e.immune?.includes(def.dtype) && !e.secret).map((e) => e.name);
  if (immune.length && (def.dmg || def.dot)) weak.push(`${immune.slice(0, 3).join(', ')} (immune to ${def.dtype})`);
  if (['trap', 'summon'].includes(k) || def.ground) weak.push('flying slimes');
  if (def.boss < 0) weak.push(`behemoths (${Math.round(def.boss * 100)}% damage)`);
  if (k === 'solar') weak.push('swarms while unfed (it needs offerings to shine)');
  if (k === 'watcher') weak.push('anything while the rift recharges', 'Hollowmaws (they drain it)', 'Bulwarks (huge hits are capped)');
  if (k === 'sanctum') weak.push('everything, without a temple nearby');
  if (!def.detect && !['support', 'farm'].includes(k)) weak.push('Phase slimes until upgraded');
  return { good, weak };
}

/** Lifetime mastery line for a tower type; `extra` = pops from the running game not yet in the profile. */
export function masteryRow(profile, id, extra = 0) {
  const m = masteryInfo((profile.mastery[id] || 0) + extra);
  return h('div.mastery', { title: m.next ? `${m.pops.toLocaleString()} of ${m.next.toLocaleString()} pops to ${MASTERY_RANKS[m.rank + 1].name}` : `${m.pops.toLocaleString()} pops — highest rank` },
    h('span.m-badge.r' + m.rank, m.rank ? ROMAN[m.rank] || 'VI' : '–'),
    h('div.m-txt', h('b', `${m.name} mastery`), h('small', m.rank ? `Build and upgrade cost −${Math.round(m.discount * 100)}%` : `${fmt(MASTERY_RANKS[1].pops - m.pops)} pops to the first perk`), bar(m.f, 'var(--brass)')));
}

const SELL_CONFIRM = 1500; // towers worth at least this much ask before selling

export class TowerPanel {
  constructor(hud) { this.hud = hud; this.refs = null; }

  /** Re-render only when something structural changed; numbers are updated in place by tick(). */
  sig(t) {
    const g = this.hud.game, off = this.hud.ui.offering, as = this.hud.ui.ascension;
    const altar = g.isTemple(t) ? `|${g.offeringsFor(t).length}|${off?.temple === t ? off.chosen.length : -1}|${t.radiance.toFixed(3)}|${t.crimson || 0}` : '';
    // Paragon: the checklist changes with cash and XP, so they are part of the signature (coarsely, to avoid churn)
    let para = '';
    if (g.hasParagon(t)) {
      const ready = t.tiers.some((x) => x >= 5) || t.paragon;
      para = `|p${t.paragon}|${as?.tower === t ? as.chosen.length + ':' + as.candidates.length : '-'}|${ready ? g.paragonCandidates(t).length + ':' + (g.paragonPreview(t, as?.tower === t ? as.chosen : []).checks.map((c) => +c.ok).join('')) : ''}`;
    }
    const links = t.links?.length ? `|l${t.links.join(',')}` : '';
    return `${t.id}|${t.tiers}|${t.level}|${t.stars}|${t.target}|${t.vis}|${t.abilities.length}|${g.fusionFor(t) ? 1 : 0}${altar}${para}${links}`;
  }

  render(t, side) {
    const hud = this.hud, g = hud.game, s = t.eff, def = t.def, roster = !t.hero && !t.fusion;
    // online play: a friend's tower can be inspected but not changed (the net router would refuse anyway)
    const net = hud.app?.net, foreign = !!net && (t.owner || 0) !== net.me;
    const R = (this.refs = { t, abil: [], sig: this.sig(t) });
    const para = t.paragon > 0;
    const lvl = t.hero ? `Level ${t.level}` : para ? `Paragon · degree ${t.paragon}` : def.levels ? `Mk ${ROMAN[t.vis]}` : `Level ${t.vis}`;
    const cat = t.hero ? 'Hero' : t.fusion ? 'Fusion' : para ? `Paragon of the ${def.name}` : CATEGORIES.find((c) => c.id === def.cat)?.name || '';
    side.append(h('div.tp-head' + (para ? '.paragon' : ''), { style: { '--tc': def.color } },
      h('div.tp-em', def.emoji),
      h('div.tp-id', h('div.tp-name', para ? t.pdef.name : def.name), h('div.tp-sub', cat, h('span', kindLabel(s.kind))), h('div.tp-level', h('b', lvl), para ? null : stars(t.vis))),
      h('button.x', { onclick: () => hud.deselect(), 'aria-label': 'Close tower panel' }, '✕')));

    // live combat read-out (income/support towers have nothing to measure)
    const fights = !NO_RATE.includes(s.kind);
    if (fights) {
      const tile = (label, ref) => h('div.tile', ref, h('small', label));
      side.append(h('div.tp-live', tile('Damage per second', (R.dps = h('b.hot', '0'))), tile('Total damage', (R.total = h('b', '0'))), tile('Pops', (R.pops = h('b', '0'))), tile('Share of kills', (R.share = h('b', '0%')))));
    }
    side.append(h('div.tp-stats', statRows(s).map(([k, v]) => h('div.st', h('span', k), h('b', v))),
      h('div.tags', dtypeChip(s.dtype), s.detect ? h('span.tag', 'Sees Phase') : null, s.ap ? h('span.tag', 'Pierces armour') : null,
        t.stars ? h('span.tag.vet', { title: 'Veterancy: +5% damage, range and speed per chevron, earned from pops this game' }, 'Veteran ' + '▲'.repeat(t.stars)) : null)));
    if (roster) side.append(masteryRow(hud.profile, def.id, g.session.mastery[def.id] || 0));
    if (s.kind === 'watcher') side.append(this.rift(t));
    // the Paragon box sits above the upgrade cards: a tier-5 tower's next step is the ascension
    if (g.hasParagon(t) && !foreign) { const box = this.paragonBox(t); if (box) side.append(box); }
    if (g.isSanctum?.(t)) side.append(this.sanctum(t));
    if (t.hero) side.append(h('div.hero-xp', h('span', `Hero XP ${Math.floor(t.xp)} / ${heroXpFor(t.level)}`), bar(t.level >= 20 ? 1 : t.xp / heroXpFor(t.level), '#80deea')), h('p.hint', t.hero.lore));

    if (foreign) { side.append(h('p.hint.foreign', `Built by ${net.nameOf?.(t.owner) || 'your friend'}. Only they can change it.`)); this.tick(); return; }
    if ((['proj', 'beam', 'mortar', 'aoe', 'siegebeam', 'vortex', 'solar', 'sanctum'].includes(s.kind) && s.range < 2000) || s.sniper || s.global) {
      side.append(h('div.field', h('label', 'Targets'), seg(TARGET_MODES.map((m, i) => ({ v: i, label: m[0].toUpperCase() + m.slice(1) })), t.target, (v) => { g.cmd('target', { tower: t.id, mode: v }); R.sig = this.sig(t); }, 'target')));
    }

    // upgrades: one card per path (siege towers have a single "Mark" path)
    if (!t.hero && !para) {
      const n = t.fusion ? 1 : def.paths.length, paths = h('div.paths');
      for (let p = 0; p < n; p++) {
        const info = g.upgradeInfo(t, p); if (!info) continue;
        const pips = h('span.pips', info.path.ups.map((u, i) => h('i.pip' + (i < t.tiers[p] ? '.on' : ''), { title: u.name })));
        let body;
        if (info.maxed) body = h('div.up-max', def.levels ? 'Mk V — fully upgraded' : 'Path complete');
        else {
          const d = upgradeDeltas(t.base, info.up.mods), desc = (info.up.desc || describeMods(info.up.mods)).replace(/^Mk [IV]+ · /, '');
          const title = def.levels ? `Mk ${ROMAN[info.tier + 1]}: ${info.up.name}` : info.up.name;
          body = h('button.up' + (info.locked ? '.locked' : ''), { 'data-cost': info.locked ? 1e12 : info.cost, disabled: !!info.locked,
            onclick: () => { if (g.cmd('upgrade', { tower: t.id, path: p, player: g.activePlayer })) { audio.sfx('upgrade'); hud.refreshShop(); } else { audio.sfx('leak'); toast('Not enough cash', 'bad'); } } },
            h('div.up-top', h('span.up-name', title), h('span.up-cost', info.locked ? 'Locked' : '$' + fmt(info.cost))),
            info.locked ? h('div.up-desc', info.locked) : [
              d.nums.length ? h('div.deltas', d.nums.slice(0, 4).map((x) => h('div.delta' + (x.better ? '' : '.worse'), h('span', x.label), x.from == null ? h('b', h('em', 'new'), x.to) : h('b', h('s', x.from), h('i', '→'), x.to)))) : null,
              d.flags.length ? h('div.tags', d.flags.map((f) => h('span.tag.gain', f))) : null,
              !d.nums.length || def.levels || d.nums.length > 4 ? h('div.up-desc', desc) : null]);
        }
        paths.append(h('div.path.p' + p + (def.levels ? '.mark' : ''), h('div.path-name', h('span', def.levels ? 'Next mark' : info.path.name, n > 1 ? h('kbd', String(p + 1)) : null), pips), body));
      }
      side.append(paths);
    }

    if (g.isTemple(t)) side.append(this.altar(t));

    for (const a of t.abilities) {
      const small = h('small', ''), btn = h('button.ability', { onclick: () => g.cmd('ability', { tower: t.id, name: a.name }) }, h('span.ring', h('span', '⚡')), h('span.ab-txt', h('b', a.name), small));
      R.abil.push({ a, btn, small }); side.append(btn);
    }

    const fu = g.fusionFor(t);
    if (fu) side.append(h('button.btn.fuse', { 'data-cost': fu.cost, onclick: () => { hud.bankDamage(t); hud.bankDamage(fu.partner); const nt = g.cmd('fuse', { tower: t.id, player: g.activePlayer }); if (nt) { toast(`Fused into ${fu.recipe.emoji} ${fu.recipe.name}`, 'good'); audio.sfx('ability'); hud.select(nt); } } },
      `Fuse into ${fu.recipe.emoji} ${fu.recipe.name}`, h('b', '$' + fmt(fu.cost))));

    const nosell = g.mods.has('nosell') && !g.sandbox, value = g.sellValue(t);
    // the "tap again" state lives on the panel, not on this render: the panel is rebuilt whenever the tower changes
    // (a veterancy star mid-fight, say) and the second tap must still sell
    const armed = this.armed(t);
    R.sell = h('button.btn.sell' + (armed ? '.armed' : ''), { disabled: nosell, onclick: () => this.sell(t) }, nosell ? 'No refunds this game' : [armed ? 'Tap again to sell' : 'Sell', h('b', '$' + fmt(value))]);
    side.append(R.sell);
    this.tick();
  }

  /**
   * The Sun Temple's altar: Radiance read-out and the offering flow. Offering is two explicit steps — tick the towers
   * (in the list or by tapping them on the field, where `hud.ui.offering` highlights them), then confirm in a dialog that
   * names every tower that will be destroyed and what it gives.
   */
  altar(t) {
    const hud = this.hud, g = hud.game, off = hud.ui.offering?.temple === t ? hud.ui.offering : null, cands = g.offeringsFor(t);
    const pc = (v) => (v > 0 && v < 0.0995 ? (v * 100).toFixed(1) : Math.round(v * 100)) + '%'; // a $200 offering to a Mk V altar is 0.3%, not 0%
    const box = h('div.altar',
      h('div.altar-head', h('b', '☀️ Altar of the Sun'), h('span', `Radiance ${pc(t.radiance)}`)),
      bar(t.radiance, '#ffb627'),
      t.crimson ? h('small.altar-sub.crimson', `⛩️ Crimson Sanctum: damage +${pc(t.crimsonFx?.dmg || 0)}, offerings +${pc(t.crimsonFx?.offer || 0)}${t.crimsonFx?.trickle ? `, +$${Math.round(t.crimsonFx.trickle)} radiance/s in waves` : ''}`) : null,
      h('small.altar-sub', `Damage and beam speed +${pc((t.eff.radMax || 0) * t.radiance)}, pierce +${Math.round(12 * t.radiance)} · $${fmt(t.offered || 0)} offered · this Mark's altar holds $${fmt(t.base.offerCap || 0)}`));
    if (!off) {
      box.append(h('button.btn.offer', { disabled: !cands.length, onclick: () => hud.startOffering(t) },
        cands.length ? `Make an offering… (${cands.length} tower${cands.length > 1 ? 's' : ''} in reach)` : 'Build towers beside the temple to offer them'));
      return box;
    }
    const chosen = new Set(off.chosen), pv = g.previewOffering(t, off.chosen);
    box.append(h('p.altar-hint', 'Tick the towers to sacrifice, here or by tapping them on the field. Offered towers are destroyed, with no refund.'),
      h('div.offer-list', cands.map((o) => h('label.offer-row' + (chosen.has(o.t) ? '.on' : ''),
        h('input', { type: 'checkbox', checked: chosen.has(o.t), onchange: () => hud.toggleOffering(o.t) }),
        h('span.o-em', { style: { '--tc': o.t.def.color } }, o.t.def.emoji),
        h('span.o-name', o.t.def.name, h('small', o.t.def.levels ? `Mk ${ROMAN[o.t.vis]}` : o.t.fusion ? 'Fusion' : o.t.tiers.join('-'))),
        h('span.o-val', '$' + fmt(o.value), h('small', `+${pc(o.gain)}`))))),
      h('div.offer-sum', off.chosen.length ? `${off.chosen.length} chosen, worth $${fmt(pv.value)}: Radiance ${pc(t.radiance)} → ${pc(pv.radiance)}` : 'Nothing chosen yet'),
      h('div.offer-btns',
        h('button.btn', { onclick: () => hud.endOffering() }, 'Cancel'),
        h('button.btn.danger', { disabled: !off.chosen.length, onclick: () => this.confirmOffering(t) }, off.chosen.length ? `Sacrifice ${off.chosen.length}…` : 'Sacrifice…')));
    return box;
  }

  confirmOffering(t) {
    const hud = this.hud, g = hud.game, off = hud.ui.offering; if (!off || off.temple !== t || !off.chosen.length) return;
    const victims = off.chosen.slice(), pv = g.previewOffering(t, victims), pc = (v) => (v > 0 && v < 0.0995 ? (v * 100).toFixed(1) : Math.round(v * 100)) + '%';
    modal('Sacrifice to the Sun God?', h('div.offer-confirm',
      h('p', `${victims.length === 1 ? 'This tower is' : `These ${victims.length} towers are`} destroyed for good. Nothing is refunded.`),
      h('ul', victims.map((v) => h('li', h('span', v.def.emoji + ' ' + v.def.name), h('b', '$' + fmt(v.spent || 0))))),
      h('p', h('b', `Radiance ${pc(t.radiance)} → ${pc(pv.radiance)}`), ` (damage and beam speed +${pc((t.eff.radMax || 0) * t.radiance)} → +${pc((t.eff.radMax || 0) * pv.radiance)})`)),
    [{ label: 'Keep them' },
      { label: `Sacrifice ${victims.length}`, cls: 'danger', onclick: () => {
        for (const v of victims) hud.bankDamage(v);
        const n = g.cmd('offer', { tower: t.id, victims: victims.map((v) => v.id) });
        hud.endOffering();
        if (n) { audio.sfx('ability'); toast(`☀️ ${n} tower${n > 1 ? 's' : ''} offered. Radiance ${pc(t.radiance)}`, 'good'); }
      } }]);
  }


  /** Watcher Spire: the rift's charge, or the Watcher's remaining watch. */
  rift(t) {
    const w = t.summon && !t.summon.dead ? t.summon : null, s = t.eff;
    const R = this.refs; R.rift = bar(w ? w.life / w.max : t.heat, w ? '#b69cff' : '#6ff3ff'); R.riftTxt = h('span', '');
    return h('div.rift', h('div.altar-head', h('b', '👁️ The rift'), R.riftTxt), R.rift,
      h('small.altar-sub', `Every ${Math.round(s.summonCd)}s the Watcher comes out for ${Math.round(s.summonDur)}s: gaze ${fmt(s.dmg * (s.dmgMul || 1))} every ${(+s.rate).toFixed(1)}s. Bosses take ${Math.round(WATCHER.bossX * 100)}%. Hollowmaws drain it.`));
  }

  /** Crimson Sanctum: which temples it feeds and what it gives them. */
  sanctum(t) {
    const g = this.hud.game, b = t.base, n = t.links?.length || 0, pc = (v) => Math.round(v * 100) + '%';
    const parts = [`+${pc(b.sanctDmg || 0)} damage`, `offerings +${pc(b.sanctOffer || 0)}`];
    if (b.sanctRad) parts.push(`+${pc(b.sanctRad)} at full radiance`);
    if (b.sanctTrickle) parts.push(`+$${b.sanctTrickle} radiance/s in waves`);
    if (b.sanctPierce) parts.push(`+${b.sanctPierce} pierce`);
    if (b.sanctFlare) parts.push(`coronas ${pc(b.sanctFlare)} sooner`);
    return h('div.altar.crimson', h('div.altar-head', h('b', '⛩️ Crimson bond'), h('span', n ? `${n} temple${n > 1 ? 's' : ''} linked` : 'No temple in reach')),
      h('small.altar-sub', `Every Sun God Temple inside its aura: ${parts.join(', ')}.`),
      h('small.altar-sub', 'A temple takes its strongest sanctum in full and a second one at 25%; more do nothing.'),
      !n && !g.towers.some((o) => g.isTemple(o)) ? h('small.altar-sub', 'Build a Sun God Temple nearby: alone, the sanctum only throws embers.') : null);
  }

  /**
   * Paragon box for a roster tower: XP points always; for a tier-5 tower the ascension (requirement checklist, a
   * preview of the degree and of what will be consumed, explicit confirmation); for a Paragon its degree, power,
   * signature and "Empower".
   */
  paragonBox(t) {
    const hud = this.hud, g = hud.game, P = PARAGON, pd = PARAGONS[t.def.id], as = hud.ui.ascension?.tower === t ? hud.ui.ascension : null;
    const ready = t.tiers.some((x) => x >= 5);
    if (!t.paragon && !ready) {
      return h('div.pxp', { title: `XP points: ${P.xpPop} per layer popped, ${P.xpBig} per 1% of a behemoth's health, +${P.xpWave} for each wave it fights. A tier-5 tower spends them to become a Paragon.` },
        h('span', '✦ XP points'), h('b', fmt(t.pxp || 0)), h('small', `Paragon at tier 5 · needs ${fmt(P.xpNeed)} with its sacrifices`));
    }
    const box = h('div.paragon-box', { style: { '--tc': t.def.color } });
    if (t.paragon) {
      const next = Math.min(100, t.paragon + 1), p0 = powerFor(t.paragon), p1 = powerFor(next), f = t.paragon >= 100 ? 1 : (t.ppow - p0) / Math.max(1e-6, p1 - p0);
      box.append(h('div.altar-head', h('b', `✦ ${pd.name}`), h('span', `Degree ${t.paragon}`)), bar(f, '#ffe9a8'),
        h('small.altar-sub', t.paragon >= 100 ? 'The highest degree.' : `${fmt(t.ppow)} power · degree ${next} at ${fmt(p1)}. It earns 1 power per ${P.xpPerPower} XP, or sacrifice more ${t.def.name}s.`),
        h('p.p-title', pd.title), h('small.altar-sub', h('b', `Signature — ${pd.sig.label}: `), sigText(pd.sig)));
    } else {
      box.append(h('div.altar-head', h('b', `✦ Paragon: ${pd.name}`), h('span', `${fmt(t.pxp || 0)} XP`)), h('p.p-title', pd.title), h('small.altar-sub', pd.desc));
    }
    if (!as) {
      const pv = g.paragonPreview(t, []), cands = g.paragonCandidates(t).length;
      if (!t.paragon) box.append(h('ul.p-checks', pv.checks.filter((c) => !/Sacrifice/.test(c.label)).map((c) => h('li' + (c.ok ? '.ok' : ''), h('i', c.ok ? '✓' : '✗'), h('span', c.label), h('small', c.detail)))));
      box.append(h('button.btn.ascend', { disabled: !cands || t.paragon >= 100, onclick: () => hud.startAscension(t) },
        t.paragon ? (cands ? `Empower… (${cands} ${t.def.name}${cands > 1 ? 's' : ''} on the map)` : `Build more ${t.def.name}s to empower it`)
          : cands ? `Ascend… (${cands} ${t.def.name}${cands > 1 ? 's' : ''} to sacrifice)` : `Build ${P.minVictims} more ${t.def.name}s to sacrifice`));
      return box;
    }
    const chosen = new Set(as.chosen), pv = g.paragonPreview(t, as.chosen);
    box.append(h('p.altar-hint', `Tick the ${t.def.name}s to sacrifice — here or by tapping them on the field. They are destroyed with no refund; their spend, tiers and XP become the Paragon's power.`),
      h('div.offer-list', as.candidates.map((v) => h('label.offer-row' + (chosen.has(v) ? '.on' : ''),
        h('input', { type: 'checkbox', checked: chosen.has(v), onchange: () => hud.toggleAscension(v) }),
        h('span.o-em', { style: { '--tc': v.def.color } }, v.def.emoji),
        h('span.o-name', v.def.name, h('small', `${v.tiers.join('-')} · ${fmt(v.pxp || 0)} XP`)),
        h('span.o-val', '$' + fmt(v.spent || 0), h('small', `+${g.victimPower(v).toFixed(0)} power`))))),
      h('ul.p-checks', pv.checks.map((c) => h('li' + (c.ok ? '.ok' : ''), h('i', c.ok ? '✓' : '✗'), h('span', c.label), h('small', c.detail)))),
      h('div.offer-sum', `${t.paragon ? `Degree ${t.paragon} → ` : 'Reaches '}degree ${pv.degree}` + (as.chosen.length ? ` · consumes ${as.chosen.length} tower${as.chosen.length > 1 ? 's' : ''} ($${fmt(as.chosen.reduce((a, v) => a + (v.spent || 0), 0))})` : '')),
      h('div.offer-btns',
        h('button.btn', { onclick: () => hud.endAscension() }, 'Cancel'),
        h('button.btn.danger', { disabled: !pv.can, onclick: () => this.confirmAscension(t) }, t.paragon ? 'Empower…' : 'Ascend…')));
    return box;
  }

  confirmAscension(t) {
    const hud = this.hud, g = hud.game, as = hud.ui.ascension; if (!as || as.tower !== t) return;
    const victims = as.chosen.slice(), pv = g.paragonPreview(t, victims), pd = PARAGONS[t.def.id];
    if (!pv.can) return;
    modal(t.paragon ? `Empower ${pd.name}?` : `Ascend to ${pd.name}?`, h('div.offer-confirm',
      h('p', `${victims.length === 1 ? 'This tower is' : `These ${victims.length} towers are`} destroyed for good. Nothing is refunded.`),
      h('ul', victims.map((v) => h('li', h('span', `${v.def.emoji} ${v.def.name} ${v.tiers.join('-')}`), h('b', '$' + fmt(v.spent || 0))))),
      h('p', h('b', t.paragon ? `Degree ${t.paragon} → ${pv.degree}` : `Degree ${pv.degree}`),
        t.paragon ? '' : ` · costs $${fmt(pv.cost)} and ${fmt(PARAGON.xpNeed)} of ${fmt(pv.xp)} XP points`)),
    [{ label: 'Keep them' },
      { label: t.paragon ? 'Empower' : 'Ascend', cls: 'danger', onclick: () => {
        for (const v of victims) hud.bankDamage(v);
        const ok = g.cmd('ascend', { tower: t.id, victims: victims.map((v) => v.id) });
        hud.endAscension();
        if (ok) { audio.sfx('ability'); hud.recordParagon(t); } // the game announces it (toast event)
        else toast('The ascension failed: something changed', 'bad');
      } }]);
  }

  armed(t) { return !!this.arm && this.arm.t === t && performance.now() < this.arm.until; }

  /** Expensive towers need a second tap within 3 s — a mis-tap on a phone should not cost a Mk V. */
  sell(t) {
    const hud = this.hud, g = hud.game, R = this.refs, value = g.sellValue(t);
    if (value >= SELL_CONFIRM && !g.sandbox && !this.armed(t)) {
      this.arm = { t, until: performance.now() + 3000 };
      R.sell.classList.add('armed'); R.sell.replaceChildren('Tap again to sell', h('b', '$' + fmt(value)));
      clearTimeout(this.armT); this.armT = setTimeout(() => { const now = this.refs; if (now?.t === t && now.sell.isConnected) { now.sell.classList.remove('armed'); now.sell.replaceChildren('Sell', h('b', '$' + fmt(g.sellValue(t)))); } }, 3000);
      return;
    }
    this.arm = null;
    hud.bankDamage(t);
    if (g.cmd('sell', { tower: t.id })) { audio.sfx('sell'); hud.floatGain(`+$${fmt(value)}`); hud.deselect(); }
  }

  tick() {
    const R = this.refs; if (!R) return;
    const t = R.t, g = this.hud.game;
    if (R.dps) {
      R.dps.textContent = short(this.hud.dpsOf(t)); R.total.textContent = fmt(t.dmgDone); R.pops.textContent = fmt(t.pops);
      let all = 0; for (const o of g.towers) all += o.pops;
      R.share.textContent = all ? Math.round((t.pops / all) * 100) + '%' : '–';
    }
    if (R.rift) {
      const w = t.summon && !t.summon.dead ? t.summon : null, f = w ? w.life / w.max : t.heat;
      R.rift.firstChild.style.width = `${Math.max(0, Math.min(1, f)) * 100}%`; R.rift.firstChild.style.background = w ? '#b69cff' : '#6ff3ff';
      R.riftTxt.textContent = w ? `Watching · ${Math.ceil(w.life)}s` : f >= 1 ? 'Ready — waiting for a slime' : `Charging · ${Math.ceil((1 - f) * t.eff.summonCd)}s`;
    }
    for (const x of R.abil) {
      const cd = Math.max(0, t.abilityCds[x.a.name] || 0), ready = cd <= 0;
      x.btn.classList.toggle('ready', ready); x.btn.disabled = !ready;
      x.btn.style.setProperty('--p', String(ready ? 1 : Math.max(0, 1 - cd / (x.a.cd || 1))));
      x.small.textContent = ready ? 'Ready' : `${Math.ceil(cd)}s`;
    }
  }
}

/** One line for a Paragon signature. */
function sigText(sg) {
  const n = sg.n > 1 ? `${sg.n} ` : '';
  switch (sg.type) {
    case 'volley': return `every ${sg.every}s, ${n}heavy shell${sg.n > 1 ? 's' : ''} (${sg.mul}× damage) on ${sg.pick === 'strong' ? 'the strongest slimes' : sg.pick === 'road' ? 'the road' : sg.pick === 'random' ? 'random slimes' : 'the thickest pack'}.`;
    case 'nova': return `every ${sg.every}s, a pulse of ${sg.mul}× damage around it${sg.stun ? ', stunning' : ''}.`;
    case 'storm': return `every ${sg.every}s, ${n}strikes from the sky (${sg.mul}× damage).`;
    case 'lance': return `every ${sg.every}s, a lance across the map through the strongest slime (${sg.mul}×).`;
    case 'execute': return `every ${sg.every}s, it hits the strongest slime for ${sg.mul}× and erases a non-boss left under ${Math.round(sg.exec * 100)}%.`;
    case 'pool': return `every ${sg.every}s, a pool on the road that burns and slows for ${sg.life}s.`;
    case 'tide': return `every ${sg.every}s, slimes near it are thrown back ${sg.push}px (not bosses).`;
    case 'vortex': return `every ${sg.every}s, a singularity drags slimes together and crushes them.`;
    case 'carpet': return `every ${sg.every}s, ${n}traps laid on the road at once.`;
    case 'army': return `every ${sg.every}s, a war machine marches down the road and explodes.`;
    case 'rally': return `every ${sg.every}s in a wave, towers within ${sg.r}px attack ${Math.round((1 / sg.x - 1) * 100)}% faster for ${sg.dur}s.`;
    case 'fling': return `every ${sg.every}s, a ring of ${n}blades.`;
    default: return '';
  }
}
