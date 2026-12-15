/**
 * waveinfo.js — what is on the road and what comes next: the wave card (composition of the
 * current wave, preview of the next one, boss/elite warnings), its detail sheet, and the
 * compact damage meter that ranks towers by damage dealt this wave.
 */
import { h, clear, modal } from './dom.js';
import { ENEMIES, rbe } from '../data/enemies.js';
import { bossFor } from '../data/waves.js';
import { fmt } from '../util.js';

const FLAG = { phase: ['👻', 'Phase', 'Invisible to towers that cannot see Phase slimes'], regen: ['♻️', 'Regen', 'Regrows popped layers when left alone'],
  fortified: ['🛡️', 'Fortified', 'Double health'], swift: ['⏩', 'Swift', 'Moves faster'] };
export const slimeColor = (def) => (def.color === 'rainbow' ? 'linear-gradient(90deg,#f55,#ff5,#5f5,#5ff,#f5f)' : def.color);
const dot = (def, big) => h('i.sdot' + (big ? '.big' : ''), { style: { background: slimeColor(def) } });

/** One-line advice per slime: the enemies agent's `tip` when present, otherwise derived from its data. */
export function slimeTip(def) {
  if (def.tip) return def.tip;
  const out = [];
  if (def.boss) out.push('Boss: fights in phases and leaks for a huge number of lives.');
  else if (def.big) out.push('Behemoth: enormous health, then bursts into smaller slimes.');
  if (def.immune) out.push(`Immune to ${def.immune.join(' and ')} damage.`);
  if (def.armor) out.push('Armoured: weak hits are mostly absorbed unless they pierce armour.');
  if (def.ai === 'leap') out.push('Leaps ahead along the road.'); if (def.ai === 'heal') out.push('Heals slimes around it. Pop it first.'); if (def.ai === 'emp') out.push('Stuns nearby towers.');
  if (def.rare) out.push('Rare. Pays a fortune if you pop it before it escapes.');
  if (!out.length) out.push(def.children?.length > 1 ? `Splits into ${def.children.length} smaller slimes.` : def.children?.length ? `Pops into ${/^[AEIOU]/.test(ENEMIES[def.children[0]].name) ? 'an' : 'a'} ${ENEMIES[def.children[0]].name}.` : 'The smallest slime. One pop and it is gone.');
  return out.join(' ');
}

/** Collapse a generated wave into rows per slime type, strongest share first. */
export function summarize(wave) {
  const by = new Map(), tags = new Set();
  for (const g of wave.groups) {
    const def = ENEMIES[g.type]; if (!def || g.flags.boss || def.rare) continue;
    let r = by.get(g.type); if (!r) by.set(g.type, (r = { type: g.type, def, count: 0, flags: new Set() }));
    r.count += g.count;
    for (const f in FLAG) if (g.flags[f]) { r.flags.add(f); tags.add(f); }
  }
  const rows = [...by.values()].sort((a, b) => rbe(b.type) * b.count - rbe(a.type) * a.count);
  return { n: wave.n, rows, tags: [...tags], boss: wave.boss ? { ...wave.boss, def: ENEMIES[wave.boss.type] } : null, elite: wave.elite, golden: wave.golden, total: wave.groups.reduce((a, g) => a + g.count, 0) };
}

export class WaveInfo {
  constructor(hud) {
    this.hud = hud; this.key = ''; this.frame = 0;
    this.nowRow = h('div.wi-row.now'); this.nextRow = h('div.wi-row.next'); this.prog = h('i');
    this.el = h('button#waveinfo.wi-toggle', { 'aria-label': 'Wave details', onclick: () => this.details() }, this.nowRow, this.nextRow, h('div.wi-prog', this.prog));
    // damage meter
    const S = hud.profile.settings;
    this.open = S.dpsMeter ?? window.innerHeight > 500;
    this.rows = h('div.dm-rows');
    this.meterHead = h('button.dm-head', { 'aria-expanded': String(this.open), onclick: () => { this.open = !this.open; S.dpsMeter = this.open; hud.app.save(); this.meter.classList.toggle('shut', !this.open); this.meterHead.setAttribute('aria-expanded', String(this.open)); this.tickMeter(true); } },
      h('span.dm-title', 'Damage this wave'), h('span.dm-sum'), h('span.dm-caret', '▾'));
    this.meter = h('div#dpsmeter' + (this.open ? '' : '.shut'), this.meterHead, this.rows);
  }

  chips(sum, max) {
    const out = sum.rows.slice(0, max).map((r) => h('span.wchip', { title: `${r.def.name} ×${r.count}` }, dot(r.def, r.def.big), h('b', r.count)));
    if (sum.rows.length > max) out.push(h('span.wchip.more', `+${sum.rows.length - max}`));
    if (sum.boss) out.push(h('span.wtag.boss', 'Boss'));
    if (sum.elite) out.push(h('span.wtag.elite', 'Elite'));
    for (const f of sum.tags) out.push(h('span.wflag', { title: `${FLAG[f][1]}: ${FLAG[f][2]}` }, FLAG[f][0]));
    return out;
  }

  refresh() {
    const g = this.hud.game, active = g.waveActive && g.currentWave;
    const last = g.wave >= g.endWave;
    this.cur = active ? summarize(g.currentWave) : null;
    this.next = last ? null : summarize(g.previewWave(g.wave + 1));
    clear(this.nowRow); clear(this.nextRow);
    this.left = h('span.wi-left');
    if (this.cur) this.nowRow.append(h('span.wi-lab', `Wave ${g.wave}`), h('span.wi-chips', this.chips(this.cur, 4)), this.left);
    this.nowRow.classList.toggle('hidden', !this.cur);
    if (this.next) this.nextRow.append(h('span.wi-lab', this.cur ? 'Next' : `Next: wave ${this.next.n}`), h('span.wi-chips', this.chips(this.next, this.cur ? 4 : 5)));
    else this.nextRow.append(h('span.wi-lab', 'Final wave'));
    this.el.classList.toggle('warn', !!this.next?.boss); this.el.classList.toggle('idle', !this.cur);
  }

  tick() {
    const g = this.hud.game, key = `${g.wave}|${g.waveActive ? 1 : 0}|${g.weather}`;
    if (key !== this.key) { this.key = key; this.refresh(); }
    if (this.cur) {
      const left = g.queue.length + g.enemies.length;
      this.left.textContent = `${fmt(left)} left`;
      this.prog.style.width = `${Math.round((1 - g.queue.length / Math.max(1, this.cur.total)) * 100)}%`;
    } else this.prog.style.width = '0%';
    if (++this.frame % 3 === 0) this.tickMeter();
  }

  /** Top towers by damage dealt since the wave started (kept on screen between waves as "last wave"). */
  tickMeter(force) {
    const hud = this.hud, g = hud.game;
    this.meterHead.children[0].textContent = g.waveActive ? 'Damage this wave' : 'Damage last wave';
    if (!this.open && !force) return;
    const list = [];
    let sum = 0;
    for (const t of g.towers) { const k = hud.track.get(t); if (!k) continue; const d = t.dmgDone - k.wave0; if (d > 0) { list.push({ t, d, dps: k.dps }); sum += d; } }
    list.sort((a, b) => b.d - a.d);
    const top = list.slice(0, window.innerHeight > 500 ? 4 : 3), max = top[0]?.d || 1;
    this.meterHead.children[1].textContent = sum ? fmt(sum) : '';
    this.meter.classList.toggle('empty', !top.length);
    while (this.rows.children.length > top.length) this.rows.lastChild.remove();
    top.forEach((x, i) => {
      let row = this.rows.children[i];
      if (!row) { row = h('button.dm-row', { onclick: () => row._t && g.towers.includes(row._t) && hud.select(row._t) }, h('span.dm-em'), h('span.dm-bar', h('i')), h('b'), h('small')); this.rows.append(row); }
      row._t = x.t; row.title = x.t.def.name;
      row.children[0].textContent = x.t.def.emoji;
      row.children[1].firstChild.style.width = `${Math.max(4, (x.d / max) * 100)}%`; row.children[1].firstChild.style.background = x.t.def.color;
      row.children[2].textContent = fmt(x.d);
      row.children[3].textContent = g.waveActive ? `${x.dps >= 100 ? fmt(x.dps) : x.dps.toFixed(1)}/s` : `${Math.round((x.d / sum) * 100)}%`;
    });
  }

  /** Detail sheet: every slime type in the current and next wave with the advice for beating it. Pauses the game while open. */
  details() {
    const g = this.hud.game, was = g.paused; g.paused = true;
    const sheet = (sum, title) => h('section.ws',
      h('h3', title, sum.boss ? h('span.wtag.boss', 'Boss wave') : null, sum.elite ? h('span.wtag.elite', 'Elite wave') : null),
      sum.boss ? h('div.ws-row.boss', dot(sum.boss.def, true), h('div', h('b', `${sum.boss.def.name}`, h('span.ws-n', `level ${sum.boss.level} · ${fmt(g.bossHp(sum.boss.type, sum.n))} HP`)), h('p', sum.boss.def.title ? `${sum.boss.def.title} ` : '', slimeTip(sum.boss.def)))) : null,
      sum.rows.map((r) => h('div.ws-row', dot(r.def, r.def.big), h('div', h('b', r.def.name, h('span.ws-n', `×${r.count}`), [...r.flags].map((f) => h('span.wflag', { title: FLAG[f][2] }, `${FLAG[f][0]} ${FLAG[f][1]}`))), h('p', slimeTip(r.def))))),
      sum.elite ? h('p.muted', 'Elite waves: every slime is Swift and Fortified.') : null,
      sum.golden ? h('p.muted', '🪙 A Golden Slime is hiding in this wave.') : null);
    let nb = null; for (let n = g.wave + 1; n <= Math.min(g.endWave, g.wave + 40); n++) if (bossFor(n)) { nb = n; break; }
    modal('Wave scouting report', h('div.wavesheet',
      this.cur ? sheet(this.cur, `On the road: wave ${this.cur.n}`) : null,
      this.next ? sheet(this.next, `Coming next: wave ${this.next.n}`) : h('p', 'This is the final wave.'),
      nb && nb !== this.next?.n ? h('p.muted', `Next boss arrives on wave ${nb}: ${ENEMIES[bossFor(nb).type].name}.`) : null),
    [{ label: 'Back to the garden', cls: 'primary' }], { wide: true, onClose: () => { g.paused = was; } });
  }
}
