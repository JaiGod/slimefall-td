/**
 * rewards.js — the two reward ceremonies outside the HUD: the daily login calendar and the
 * end-of-game summary (rewards counting up, damage dealt by each tower type).
 */
import { h, modal, countUp, notify, bar } from './dom.js';
import { LOGIN_REWARDS } from '../data/meta.js';
import { loginState, claimLogin, checkAchievements } from '../save.js';
import { fmt } from '../util.js';
import { audio } from '../audio.js';

// ───────────── daily login ─────────────
export function loginDialog(app) {
  const p = app.profile;
  const cal = h('div.login-cal'), note = h('p.login-note'), streak = h('b');
  const btn = h('button.btn.primary.big.login-claim', { onclick: () => claim() });
  const draw = (justClaimed = -1) => {
    const st = loginState(p), weekDone = !st.claimable && st.day === 0 && p.login.streak > 0;
    const done = weekDone ? LOGIN_REWARDS.length : st.day;
    cal.replaceChildren(...LOGIN_REWARDS.map((r, i) => {
      const state = i < done ? 'done' : i === st.day && st.claimable ? 'today' : i === done ? 'next' : 'todo';
      return h('div.lday.' + state + (i === justClaimed ? '.pop' : '') + (i === LOGIN_REWARDS.length - 1 ? '.chest' : ''),
        h('small', `Day ${i + 1}`), h('span.lday-em', r.emoji), h('b', r.label), h('i', state === 'done' ? 'Claimed' : state === 'today' ? 'Today' : state === 'next' ? 'Tomorrow' : ''));
    }));
    streak.textContent = `${st.streak} day${st.streak === 1 ? '' : 's'}`;
    note.textContent = st.claimable
      ? st.saved ? 'You missed a day, but your streak held. Miss two in a row and the calendar starts over.'
        : st.lost ? 'Your last streak ended. A fresh week starts today.' : 'Come back each day: the rewards grow, and day 7 holds a relic chest.'
      : 'Claimed for today. One missed day is forgiven; two reset the calendar.';
    btn.disabled = !st.claimable; btn.textContent = st.claimable ? `Claim day ${st.day + 1}` : 'Come back tomorrow';
  };
  const claim = () => {
    const out = claimLogin(p); if (!out) return;
    audio.sfx('coin');
    notify({ icon: out.reward.emoji, title: `Day ${out.day + 1}: ${out.reward.label}`, sub: out.relic ? `${out.relic.relic.emoji} ${out.relic.relic.name}${out.relic.dupe ? ' (duplicate, turned into gems)' : ' joins your relics'}` : `Login streak: ${out.streak}`, cls: 'good' });
    for (const a of checkAchievements(p)) notify({ icon: a.emoji, title: a.name, sub: `Achievement unlocked, +${a.gems} gems`, cls: 'achieve' });
    app.save(true); draw(out.day);
    app.refreshTitle?.();
  };
  draw();
  return modal('Daily reward', h('div.login', h('p.login-streak', 'Login streak ', streak), cal, note, btn), [], { wide: true, cls: 'login-modal' });
}

// ───────────── end of game ─────────────
/**
 * data: { won, heading, sub, tiles: [[label, text]], rewards: [{ icon, label, n?, text? }], dmg: [{ name, emoji, color, dmg, pops, n }], buttons }
 */
export function gameSummary(data) {
  const total = data.dmg.reduce((a, d) => a + d.dmg, 0) || 1, top = data.dmg.filter((d) => d.dmg > 0).slice(0, 6), max = top[0]?.dmg || 1;
  const rewards = data.rewards.map((r, i) => {
    const num = r.n != null ? h('b.rw-n') : null;
    if (num) countUp(num, r.n, { ms: 900, delay: 250 + i * 180, fmt: (v) => '+' + Math.round(v).toLocaleString() });
    return h('li', { style: { '--i': i } }, h('span.rw-ic', r.icon), num, h('span', r.label || r.text));
  });
  const bars = top.map((d, i) => {
    const fill = h('i', { style: { background: d.color, width: '0%' } });
    setTimeout(() => { fill.style.width = `${Math.max(3, (d.dmg / max) * 100)}%`; }, 80 + i * 70);   // grow in after layout
    return h('div.dmg-row', h('span.dmg-em', d.emoji), h('div.dmg-main', h('div.dmg-top', h('b', d.name, d.n > 1 ? h('small', ` ×${d.n}`) : null), h('span', `${fmt(d.dmg)}  (${Math.round((d.dmg / total) * 100)}%)`)), h('div.dmg-bar', fill)));
  });
  return modal(data.heading, h('div.summary' + (data.won ? '.won' : '.lost'),
    h('p.sum-sub', data.sub),
    h('div.sum-tiles', data.tiles.map(([k, v]) => h('div.tile', h('b', v), h('small', k)))),
    h('div.sum-cols',
      rewards.length ? h('section', h('h3', 'Rewards'), h('ul.rewards', rewards)) : null,
      h('section', h('h3', 'Damage by tower'), bars.length ? h('div.dmg-list', bars) : h('p.muted', 'No tower dealt damage this game.')))),
  data.buttons, { locked: true, wide: true, cls: 'summary-modal' });
}

/** Horizontal bar list reused by the Statistics page (last game, favourite towers). */
export function barList(rows) {
  const max = Math.max(1, ...rows.map((r) => r.v));
  return h('div.dmg-list', rows.map((r) => h('div.dmg-row', h('span.dmg-em', r.emoji), h('div.dmg-main', h('div.dmg-top', h('b', r.name), h('span', r.text)), h('div.dmg-bar', h('i', { style: { background: r.color, width: `${Math.max(3, (r.v / max) * 100)}%` } }))))));
}
