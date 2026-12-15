/**
 * hud.js — in-game interface: top bar, tower shop (category rail + cards + tooltip), the
 * selected-tower panel, wave card and damage meter, abilities, powers, boss bar, reward
 * banners, sandbox tools, and pointer/touch/keyboard input.
 *
 * The HUD talks to the renderer only through attach / resize / pick / pickTower (and main.js
 * calls dispose), so the 3D and Classic 2D renderers are interchangeable — even mid-game.
 */
import { h, $, clear, toast, bar, modal, countUp } from './dom.js';
import { addStat, maxStat } from '../save.js';
import { PARAGON } from '../data/paragons.js';
import { W, H, TARGET_MODES } from '../config.js';
import { TOWERS, TOWER_MAP, CATEGORIES } from '../data/towers.js';
import { HERO_MAP } from '../data/heroes.js';
import { ENEMIES } from '../data/enemies.js';
import { WEATHER, POWERS } from '../data/meta.js';
import { fmt } from '../util.js';
import { audio } from '../audio.js';
import { TowerPanel, kindLabel, dtypeChip, statRows, matchups, masteryRow } from './towerpanel.js';
import { WaveInfo } from './waveinfo.js';
import { settingsBody } from './menus.js';

// chrome icons are drawn, not emoji: they must look the same on every platform
const SVG = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="${d}" fill="currentColor"/></svg>`;
const ICON = {
  play: SVG('M7 4.5v15a1 1 0 0 0 1.5.86l13-7.5a1 1 0 0 0 0-1.72l-13-7.5A1 1 0 0 0 7 4.5z'),
  next: SVG('M4 5v14a1 1 0 0 0 1.55.83L15 13.5V19a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v5.5L5.55 4.17A1 1 0 0 0 4 5z'),
  wait: SVG('M6 3h12v4.2a4 4 0 0 1-1.6 3.2L14.3 12l2.1 1.6A4 4 0 0 1 18 16.8V21H6v-4.2a4 4 0 0 1 1.6-3.2L9.7 12l-2.1-1.6A4 4 0 0 1 6 7.2V3zm2 2v2.2a2 2 0 0 0 .8 1.6L12 11.2l3.2-2.4a2 2 0 0 0 .8-1.6V5H8z'),
  pause: SVG('M6 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm8 0h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z'),
  auto: SVG('M12 4a8 8 0 0 1 7.75 6h-2.1A6 6 0 0 0 7.3 8.3L9.5 10.5H4V5l1.87 1.87A8 8 0 0 1 12 4zm0 16a8 8 0 0 1-7.75-6h2.1a6 6 0 0 0 10.35 1.7L14.5 13.5H20V19l-1.87-1.87A8 8 0 0 1 12 20z'),
};
const ico = (name) => h('span.ico', { trustedHtml: ICON[name] });

export class Hud {
  constructor(app, game, renderer) {
    this.app = app; this.game = game; this.r = renderer; this.profile = app.profile;
    // offering: Sun Temple altar choice (docs/handoff/v21-balance.md); ascension: Paragon sacrifice choice (docs/handoff/v22-gameplay.md)
    this.ui = { placing: null, ghost: null, selected: null, offering: null, ascension: null };
    this.cat = CATEGORIES[0].id; this.uiT = 0; this.typed = '';
    this.track = new WeakMap();           // tower → { s: [time, dmg, …] ring over ~3 s, dps, wave0 }
    this.panel = new TowerPanel(this);
    this.build();
    this.bindInput();
  }

  // ───────────── layout ─────────────
  build() {
    const g = this.game, root = clear($('#screen-game')), E = (this.el = {});
    const stat = (cls, icon, title) => { const n = h('b', '0'), el = h('span.stat.' + cls, { title }, h('i', icon), n); el.num = n; return el; };
    E.lives = stat('lives', '❤️', 'Lives'); E.cash = stat('cash', '💰', 'Cash'); E.wave = stat('wave', '🌊', 'Wave');
    E.streak = stat('streak', '🔥', 'Perfect waves in a row'); E.streak.classList.add('hidden');
    E.weather = h('span.stat.weather', { title: '' }, '☀️');
    E.auto = h('button.tb', { onclick: () => this.toggleAuto(), title: 'Start waves automatically', 'aria-label': 'Auto-start waves' }, ico('auto'));
    E.speed = h('button.tb.speed', { onclick: () => this.cycleSpeed(), title: 'Game speed (F)', 'aria-label': 'Game speed' }, '1×');
    E.play = h('button#btn-play.tb.play', { onclick: () => this.play(), title: 'Start wave (Space)', 'aria-label': 'Start wave' }, ico('play'));
    E.menu = h('button.tb', { onclick: () => this.pauseMenu(), title: 'Pause and settings (Esc)', 'aria-label': 'Pause' }, ico('pause'));
    E.coop = g.cfg.coop && !g.cfg.online ? h('button.tb.coop', { onclick: () => { g.activePlayer ^= 1; this.refreshShop(); } }, 'P1') : null;
    const top = h('div#topbar', h('div.tb-left', E.lives, E.cash, E.coop, E.wave, E.streak, E.weather), h('div.tb-right', E.auto, E.speed, E.play, E.menu));

    this.canvas = h('canvas#field');
    this.waves = new WaveInfo(this);
    E.boss = h('div#bossbar.hidden', h('div.boss-name'), bar(1, 'var(--ember)'));
    E.abilities = h('div#abilities');
    E.powers = h('div#powers');
    E.banner = h('div#banner.hidden');
    E.clear = h('div#waveclear', { role: 'status' });
    const fieldWrap = h('div#fieldwrap', this.canvas, this.waves.el, this.waves.meter, E.boss, E.abilities, E.powers, E.banner, E.clear);

    E.rail = h('nav.rail', { 'aria-label': 'Tower categories' }); E.body = h('div.side-body');
    E.side = h('aside#side', E.rail, E.body);
    E.tip = h('div#tip.hidden', { role: 'tooltip' });
    root.append(top, h('div#gamemain', fieldWrap, E.side), E.tip);
    this.r.attach(this.canvas);
    this.fieldWrap = fieldWrap;
    this.resize();
    this.refreshShop();
    this.refreshPowers();
  }

  /** Swap in a new renderer (graphics mode changed): it needs a brand-new canvas element. */
  setRenderer(r) {
    const c = h('canvas#field');
    this.canvas.replaceWith(c); this.canvas = c; this.r = r;
    r.attach(c); this.resize();
  }

  resize() {
    const wrap = this.fieldWrap; if (!wrap) return;
    const bw = wrap.clientWidth, bh = wrap.clientHeight;
    const scale = Math.min(bw / W, bh / H);
    // both renderers take the whole play area: 3D fits the field into the frame with the land beyond it, Classic 2D
    // centres the 16:9 field at a fixed scale and continues the ground, dimmed, into the margins (no black bars)
    const fills = true;   // 3D frames the field in its own land; Classic 2D centres the field and dims the land around it
    const cw = fills ? bw : Math.floor(W * scale), ch = fills ? bh : Math.floor(H * scale);
    wrap.classList.toggle('fills', fills);
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * (this.profile.settings.retro ? 0.35 : 1);
    this.canvas.style.width = cw + 'px'; this.canvas.style.height = ch + 'px';
    this.r.resize(cw, ch, dpr, scale);
    this.canvas.style.imageRendering = this.profile.settings.retro ? 'pixelated' : 'auto';
    this.scale = scale; this.dpr = dpr;
  }

  // ───────────── shop ─────────────
  refreshShop() {
    const g = this.game, E = this.el, t = this.ui.selected;
    this.hideTip();
    E.side.classList.toggle('has-tower', !!t);
    clear(E.body);
    if (t) { this.panel.render(t, E.body); this.updateAfford(); return; }
    this.panel.refs = null;
    // category rail: only categories that actually contain towers, so new ones appear on their own
    const cats = CATEGORIES.filter((c) => TOWERS.some((x) => x.cat === c.id));
    if (this.cat !== 'sandbox' && !cats.some((c) => c.id === this.cat)) this.cat = cats[0].id;
    const tab = (id, emoji, name) => h('button.cat' + (this.cat === id ? '.on' : ''), { title: name, 'aria-pressed': String(this.cat === id), onclick: () => { this.cat = id; this.refreshShop(); } }, h('span', emoji), h('small', name));
    clear(E.rail).append(...cats.map((c) => tab(c.id, c.emoji, c.name)), g.sandbox ? tab('sandbox', '🧪', 'Sandbox') : '');
    if (this.cat === 'sandbox') { E.body.append(this.sandboxPanel()); return; }

    const grid = h('div.shop');
    const heroId = g.cfg.heroId || this.profile.hero;
    if (!g.towers.some((x) => x.hero) && !g.mods.has('nohero') && g.cfg.heroAllowed !== false && this.cat === cats[0].id && HERO_MAP[heroId]) {
      const hd = HERO_MAP[heroId];
      grid.append(this.card('hero:' + heroId, { ...hd.base, name: hd.name, emoji: hd.emoji, color: hd.color, desc: hd.lore, hero: true }, g.heroCost(heroId)));
    }
    TOWERS.filter((x) => x.cat === this.cat).forEach((def, i) => grid.append(this.card(def.id, def, g.towerCost(def.id), g.isBanned(def.id), i < 9 ? i + 1 : null)));
    E.hint = h('p.hint');
    E.body.append(h('div.shop-head', CATEGORIES.find((c) => c.id === this.cat).name), grid, E.hint);
    this.markPlacing(); this.updateAfford();
  }

  card(id, def, cost, banned = false, key = null) {
    const el = h('button.card' + (def.hero ? '.hero' : '') + (banned ? '.banned' : ''), { 'data-cost': cost, 'data-id': id, disabled: banned, style: { '--tc': def.color },
      'aria-label': `${def.name}, $${cost}`,
      onpointerdown: (e) => this.cardDown(el, id, def, e),
      onpointerenter: (e) => { if (e.pointerType === 'mouse') this.showTip(el, def, cost); }, onpointerleave: () => this.hideTip(),
      onpointerup: () => clearTimeout(this.tipT), onpointercancel: () => this.hideTip(),
      onfocus: () => { if (el.matches(':focus-visible')) this.showTip(el, def, cost); }, onblur: () => this.hideTip(),
      onkeydown: (e) => { if (e.key === 'Enter') this.startPlace(id); } },
      h('span.em', def.emoji), h('span.nm', def.name), h('span.pr', banned ? 'Banned' : '$' + fmt(cost)), key ? h('kbd', String(key)) : null);
    return el;
  }
  cardDown(el, id, def, e) {
    audio.sfx('click'); this.startPlace(id, e);
    // touch has no hover: a long press brings up the tooltip instead
    if (e.pointerType !== 'mouse') { clearTimeout(this.tipT); this.tipT = setTimeout(() => this.showTip(el, def, +el.dataset.cost), 450); }
  }

  /** Tooltip for a shop card: role, damage type, numbers, what it is good and bad against. */
  showTip(el, def, cost) {
    const g = this.game, tip = clear(this.el.tip), m = matchups(def), short = cost - (g.sandbox ? cost : g.wallet);
    const cat = def.hero ? 'Hero' : CATEGORIES.find((c) => c.id === def.cat)?.name;
    tip.append(...[
      h('div.tip-head', h('span.tip-em', { style: { '--tc': def.color } }, def.emoji), h('div', h('b', def.name), h('small', cat, h('span', kindLabel(def.kind)))), h('span.tip-cost' + (short > 0 ? '.poor' : ''), '$' + fmt(cost))),
      h('p', def.desc),
      h('div.tip-stats', statRows(def, 4).map(([k, v]) => h('div.st', h('span', k), h('b', v)))),
      h('div.tags', dtypeChip(def.dtype), def.detect ? h('span.tag', 'Sees Phase') : null, def.ap ? h('span.tag', 'Pierces armour') : null, def.levels ? h('span.tag', 'Five marks, one track') : null),
      m.good.length ? h('p.tip-line.good', h('b', 'Good against '), m.good.join(', ')) : null,
      m.weak.length ? h('p.tip-line.weak', h('b', 'Struggles with '), m.weak.join(', ')) : null,
      def.hero ? null : masteryRow(this.profile, def.id, g.session.mastery[def.id] || 0),
      short > 0 ? h('p.tip-line.need', `$${fmt(short)} short`) : null].filter(Boolean));
    tip.classList.remove('hidden');
    const r = el.getBoundingClientRect(), s = this.el.side.getBoundingClientRect();
    tip.style.right = `${window.innerWidth - s.left + 8}px`;
    tip.style.top = `${Math.max(8, Math.min(r.top - 6, window.innerHeight - tip.offsetHeight - 8))}px`;
  }
  hideTip() { clearTimeout(this.tipT); this.el.tip?.classList.add('hidden'); }

  updateAfford() {
    const cash = this.game.sandbox ? Infinity : this.game.wallet;
    for (const c of this.el.body.querySelectorAll('[data-cost]')) c.classList.toggle('poor', +c.dataset.cost > cash);
  }
  markPlacing() {
    const id = this.ui.placing;
    for (const c of this.el.body.querySelectorAll('.card')) c.classList.toggle('placing', c.dataset.id === id);
    const walk = !!this.app.explore?.on, touch = matchMedia?.('(pointer: coarse)').matches;
    if (this.el.hint) this.el.hint.textContent = id
      ? (walk ? (touch ? 'Tap to build in front of you. Tap the card again to cancel.' : 'Press E or click to build in front of you. Esc to cancel.') : 'Tap the field to build. Esc or tap the card again to cancel.')
      : 'Pick a tower, then tap the field. Hold a card for details.';
    this.fieldWrap.classList.toggle('placing', !!id);
  }

  sandboxPanel() {
    const g = this.game;
    const sel = h('select', Object.keys(ENEMIES).map((k) => h('option', { value: k }, ENEMIES[k].name)));
    const cnt = h('input', { type: 'number', value: 10, min: 1, max: 200 });
    const phase = h('input', { type: 'checkbox' }), regen = h('input', { type: 'checkbox' }), fort = h('input', { type: 'checkbox' });
    const spawn = () => g.cmd('spawn', { type: sel.value, n: Math.min(200, +cnt.value || 1), flags: { phase: phase.checked, regen: regen.checked, fortified: fort.checked } });
    const waveIn = h('input', { type: 'number', value: g.wave + 1, min: 1, max: 500 });
    return h('div.sandbox',
      h('div.shop-head', 'Sandbox tools'), h('label', 'Slime', sel), h('label', 'Count', cnt),
      h('div.row', h('label.ck', phase, ' Phase'), h('label.ck', regen, ' Regen'), h('label.ck', fort, ' Fortified')),
      h('button.btn', { onclick: spawn }, 'Spawn'),
      h('label', 'Jump to wave', waveIn), h('button.btn', { onclick: () => { if (g.cmd('setWave', { wave: +waveIn.value || 1 })) toast(`Next wave: ${(+waveIn.value || 1)}`); } }, 'Set wave'),
      h('button.btn', { onclick: () => g.cmd('clear') }, 'Clear slimes'),
      h('button.btn', { onclick: () => g.cmd('cooldowns') }, 'Reset cooldowns'));
  }

  // ───────────── selected tower ─────────────
  select(t) { if (this.ui.offering && this.ui.offering.temple !== t) this.ui.offering = null; if (this.ui.ascension && this.ui.ascension.tower !== t) this.ui.ascension = null; this.ui.selected = t; this.ui.placing = null; this.ui.ghost = null; this.fieldWrap.classList.remove('placing'); this.refreshShop(); }
  deselect() { this.ui.selected = null; this.ui.offering = null; this.ui.ascension = null; this.refreshShop(); }

  // ───────────── Paragon ascension ─────────────
  /** Open the ascension choice: renderers highlight `ui.ascension.candidates` / `.chosen` on the field (no radius: any spot on the map). */
  startAscension(t) {
    const g = this.game; if (!g.hasParagon(t)) return;
    const candidates = g.paragonCandidates(t);
    // pre-tick the cheapest towers that meet the minimum, so one tap is enough for the common case
    const chosen = t.paragon ? [] : candidates.slice().sort((a, b) => (a.spent || 0) - (b.spent || 0)).slice(0, PARAGON.minVictims);
    this.ui.ascension = { tower: t, candidates, chosen, degree: 0 };
    this.ui.offering = null; this.ui.placing = null; this.ui.ghost = null; this.markPlacing?.();
    this.syncAscension(); this.refreshShop();
    this.el.body.querySelector('.paragon-box')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  toggleAscension(v) {
    const as = this.ui.ascension; if (!as || !as.candidates.includes(v)) return false;
    const i = as.chosen.indexOf(v); if (i >= 0) as.chosen.splice(i, 1); else as.chosen.push(v);
    this.syncAscension(); audio.sfx('click'); this.refreshShop(); return true;
  }
  endAscension() { this.ui.ascension = null; this.refreshShop(); }
  syncAscension() {
    const as = this.ui.ascension, g = this.game; if (!as) return;
    if (!g.towers.includes(as.tower) || this.ui.selected !== as.tower) { this.ui.ascension = null; return; }
    as.candidates = g.paragonCandidates(as.tower);
    as.chosen = as.chosen.filter((v) => as.candidates.includes(v));
    as.degree = g.paragonPreview(as.tower, as.chosen).degree;
  }
  /** Lifetime records for the achievements (the sim never touches the profile; sandbox games do not count). */
  recordParagon(t) {
    if (this.game.sandbox) return;
    const p = this.profile; addStat(p, 'paragonsMade'); maxStat(p, 'paragonBest', t.paragon); this.app.save();
  }

  // ───────────── Sun Temple offering ─────────────
  /** Open the altar's offering choice: renderers highlight `ui.offering.candidates` / `.chosen` on the field. */
  startOffering(t) {
    const g = this.game; if (!g.isTemple(t)) return;
    this.ui.offering = { temple: t, r: t.eff.altarR || 150, candidates: g.offeringsFor(t).map((o) => o.t), chosen: [] };
    this.ui.placing = null; this.ui.ghost = null; this.markPlacing?.();
    this.refreshShop();
  }
  toggleOffering(v) {
    const off = this.ui.offering; if (!off || !off.candidates.includes(v)) return false;
    const i = off.chosen.indexOf(v); if (i >= 0) off.chosen.splice(i, 1); else off.chosen.push(v);
    audio.sfx('click'); this.refreshShop(); return true;
  }
  endOffering() { this.ui.offering = null; this.refreshShop(); }
  /** Keep the offering choice in step with the field (towers sold, the temple gone, new towers in reach). */
  syncOffering() {
    const off = this.ui.offering, g = this.game; if (!off) return;
    if (!g.towers.includes(off.temple) || this.ui.selected !== off.temple) { this.ui.offering = null; return; }
    off.r = off.temple.eff.altarR || 150;
    off.candidates = g.offeringsFor(off.temple).map((o) => o.t);
    off.chosen = off.chosen.filter((v) => off.candidates.includes(v));
  }

  /** Live damage per second: change in `t.dmgDone` over the last ~3 s of game time. */
  dpsOf(t) { return this.track.get(t)?.dps || 0; }
  trackDamage() {
    const now = this.game.time;
    for (const t of this.game.towers) {
      let k = this.track.get(t); if (!k) this.track.set(t, (k = { s: [], dps: 0, wave0: t.dmgDone }));
      k.s.push(now, t.dmgDone);
      while (k.s.length > 2 && now - k.s[0] > 3) k.s.splice(0, 2);
      const dt = now - k.s[0]; k.dps = dt > 0.25 ? (t.dmgDone - k.s[1]) / dt : k.dps;
    }
  }
  /** A new wave starts: the damage meter counts from here. */
  onWave() { for (const t of this.game.towers) { const k = this.track.get(t); if (k) k.wave0 = t.dmgDone; } }
  /** A tower is about to leave the field (sold, fused): keep its damage for the end-of-game breakdown. */
  bankDamage(t, pops = true) {
    const b = ((this.game.dmgBank ||= {})[t.def.id] ||= { id: t.def.id, name: t.def.name, emoji: t.def.emoji, color: t.def.color, dmg: 0, pops: 0, n: 0 });
    b.dmg += t.dmgDone; if (pops) b.pops += t.pops; b.n++;
  }

  // ───────────── powers & abilities ─────────────
  refreshPowers() {
    const P = this.profile.powers, box = clear(this.el.powers);
    for (const id in POWERS) {
      if (!P[id]) continue;
      box.append(h('button.power', { title: `${POWERS[id].name}: ${POWERS[id].desc}`, 'aria-label': `${POWERS[id].name}, ${P[id]} left`, onclick: () => { if (P[id] > 0 && this.game.cmd('power', { id, player: this.game.activePlayer })) { P[id]--; this.app.save(); audio.sfx('ability'); this.refreshPowers(); } } }, POWERS[id].emoji, h('small', P[id])));
    }
  }
  /**
   * One button per kind of ability (same tower type + ability), not per tower: ten Rockslide pebbles make one button
   * with a ×10 badge that fires the next ready one, so the bar stays a single row however big the defence gets.
   */
  refreshAbilities() {
    const list = this.game.abilityList(), box = this.el.abilities, groups = new Map();
    for (const x of list) { const k = x.t.def.id + '|' + x.a.name; let gr = groups.get(k); if (!gr) groups.set(k, (gr = [])); gr.push(x); }
    const key = [...groups].map(([k, gr]) => k + ':' + gr.length).join();
    if (key !== this.abKey) {
      this.abKey = key; clear(box);
      for (const gr of groups.values()) {
        const x0 = gr[0], n = gr.length;
        const b = h('button.ab', { title: `${x0.a.name} (${x0.t.def.name}${n > 1 ? ` ×${n}` : ''})`, 'aria-label': x0.a.name + (n > 1 ? `, ${n} towers` : ''), onclick: () => this.fireAbility(b._g) },
          h('span', x0.t.def.emoji), n > 1 ? h('small.ab-n', '×' + n) : null);
        b._g = gr; box.append(b);
      }
    }
    for (const b of box.children) {
      let best = 0, ready = 0;
      for (const x of b._g) { const cd = Math.max(0, x.t.abilityCds[x.a.name]); if (cd <= 0) ready++; best = Math.max(best, cd <= 0 ? 1 : 1 - cd / x.max); }
      b.classList.toggle('ready', ready > 0); b.style.setProperty('--p', String(best));
    }
  }
  /** Fire the first ready ability of a group. */
  fireAbility(gr) { for (const x of gr) if (x.t.abilityCds[x.a.name] <= 0 && this.game.towers.includes(x.t)) { this.game.cmd('ability', { tower: x.t.id, name: x.a.name }); return true; } return false; }

  // ───────────── controls ─────────────
  play() {
    const g = this.game; audio.unlock();
    if (g.over) return;
    if (!g.waveActive) { g.cmd('wave'); return; }
    // already active: start the next wave early ("send next"); the wave being left is paid out first
    g.cmd('next');
  }
  cycleSpeed() { const g = this.game, max = g.sandbox ? 5 : 3; g.cmd('speed', { v: g.speed >= max ? 1 : g.speed + 1 }); }
  toggleAuto() { const on = !this.game.autoStart; this.game.cmd('auto', { on }); this.profile.settings.autoStart = on; this.app.save(); this.el.auto.classList.toggle('on', on); }

  pauseMenu() {
    const g = this.game; g.cmd('pause', { v: true });
    modal('Paused', h('div.pause',
      h('p.muted', `${g.map.name}, ${g.diff.name}, wave ${g.wave}`),
      settingsBody(this.app, { ingame: true })),
    [{ label: 'Quit to menu', cls: 'danger', onclick: () => this.app.quitGame() }, { label: 'Restart', onclick: () => this.app.restart() }, { label: 'Resume', cls: 'primary' }],
    { onClose: () => { g.cmd('pause', { v: false }); } });
  }

  startPlace(id, e) {
    audio.unlock();
    this.ui.placing = this.ui.placing === id ? null : id;
    if (!this.ui.placing) this.ui.ghost = null;
    this.dragFromShop = e?.pointerType === 'touch' || e?.pointerType === 'mouse';
    // the cards stay in the DOM (a rebuild would drop the pointer that is pressing one)
    if (this.ui.selected) { this.ui.selected = null; this.refreshShop(); } else this.markPlacing();
  }
  cancelPlace() { this.ui.placing = null; this.ui.ghost = null; this.markPlacing(); }

  toLogical(e) { return this.r.pick(e.clientX, e.clientY); }

  ghostAt(x, y) {
    const id = this.ui.placing, g = this.game;
    const isHero = id.startsWith('hero:');
    const def = isHero ? HERO_MAP[id.slice(5)] : TOWER_MAP[id];
    const range = isHero ? def.base.range : def.range;
    this.ui.ghost = { x, y, ok: g.canPlace(x, y), range: range * (1 + g.G.range + (g.W.range || 0)), emoji: def.emoji, id };
  }

  tryPlace(x, y) {
    const id = this.ui.placing, g = this.game;
    // lifetime statistics (builds per type, siege towers) are counted by the 'place' command itself
    const t = id.startsWith('hero:') ? g.cmd('hero', { id: id.slice(5), x, y, player: g.activePlayer }) : g.cmd('place', { id, x, y, player: g.activePlayer });
    if (t) {
      audio.sfx('place');
      if (!this.keepPlacing || t.hero) { this.ui.placing = null; this.ui.ghost = null; }
      if (t.hero) this.refreshShop(); else { this.markPlacing(); this.updateAfford(); }
      return true;
    }
    if (!g.canPlace(x, y)) toast("Can't build there", 'bad'); else toast('Not enough cash', 'bad');
    audio.sfx('leak'); return false;
  }

  bindInput() {
    this.onMove = (e) => {
      if (!this.ui.placing) return;
      const p = this.toLogical(e);
      if (p.inside) this.ghostAt(p.x, p.y); else this.ui.ghost = null;
    };
    this.onUp = (e) => {
      if ($('.modal-wrap')) return;
      const p = this.toLogical(e);
      if (this.ui.placing && p.inside) { this.keepPlacing = e.shiftKey; this.tryPlace(p.x, p.y); return; }
      if (!p.inside || e.target !== this.canvas) return;
      const t = this.r.pickTower(e.clientX, e.clientY);
      // while the altar (or a Paragon ascension) is open, tapping towers ticks them instead of selecting them
      if (this.ui.offering) { if (t && t !== this.ui.offering.temple) this.toggleOffering(t); return; }
      if (this.ui.ascension) { if (t && t !== this.ui.ascension.tower) this.toggleAscension(t); return; }
      if (t) { audio.sfx('click'); this.select(t); } else if (this.ui.selected) this.deselect();
    };
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    this.onKey = (e) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || $('.modal-wrap')) return;
      const k = e.key || '', t = this.ui.selected, g = this.game;   // Chrome's autofill fires keydown events without a key
      // easter egg: type "quack"
      this.typed = (this.typed + k.toLowerCase()).slice(-5);
      if (this.typed === 'quack' && g.waveActive && g.cmd('duck')) { toast('🦆 Quack!'); audio.sfx('quack'); }
      if (k === ' ') { e.preventDefault(); this.play(); }
      else if (k === 'Escape') { if (this.ui.offering) this.endOffering(); else if (this.ui.ascension) this.endAscension(); else if (this.ui.placing) this.cancelPlace(); else if (t) this.deselect(); else this.pauseMenu(); }
      else if (k === 'f' || k === 'F') this.cycleSpeed();
      else if (t && ['1', '2', '3'].includes(k) && !t.hero) { if (g.cmd('upgrade', { tower: t.id, path: +k - 1, player: g.activePlayer })) { audio.sfx('upgrade'); this.refreshShop(); } }
      else if (t && k === 'Tab') { e.preventDefault(); g.cmd('target', { tower: t.id, mode: (t.target + 1) % TARGET_MODES.length }); this.refreshShop(); }
      else if (t && (k === 'Delete' || k === 'Backspace')) this.panel.sell(t);
      else if (!t && /^[1-9]$/.test(k)) { const list = TOWERS.filter((x) => x.cat === this.cat); if (list[+k - 1] && !g.isBanned(list[+k - 1].id)) this.startPlace(list[+k - 1].id); }
    };
    window.addEventListener('keydown', this.onKey);
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
  }

  // ───────────── per-frame ─────────────
  update(dt) {
    const g = this.game, E = this.el;
    this.uiT -= dt;
    if (this.uiT > 0) return;
    this.uiT = 0.12;
    E.lives.num.textContent = g.sandbox ? '∞' : fmt(g.lives);
    E.cash.num.textContent = g.sandbox ? '∞' : g.cfg.coop ? `${fmt(g.cash)} | ${fmt(g.cash2)}` : fmt(g.cash);
    if (E.coop) { E.coop.textContent = g.activePlayer ? 'P2 🔵' : 'P1 🔴'; }
    E.wave.num.textContent = g.endWave === Infinity ? `${g.wave}` : `${g.wave}/${g.endWave}`;
    const streak = g.perfectStreak || 0;
    E.streak.classList.toggle('hidden', streak < 2); E.streak.num.textContent = '×' + streak;
    const w = WEATHER[g.weather]; E.weather.textContent = w.emoji; E.weather.title = `${w.name}: ${w.desc}`;
    E.speed.textContent = g.speed + '×';
    // play button: start / spawning (wait) / send the next wave early
    const mode = !g.waveActive ? 'play' : g.queue.length || g.wave >= g.endWave ? 'wait' : 'next';
    if (mode !== this.playMode) { this.playMode = mode; E.play.replaceChildren(ico(mode)); E.play.title = mode === 'play' ? 'Start wave (Space)' : mode === 'next' ? 'Send the next wave now (Space)' : 'Slimes are still arriving'; E.play.setAttribute('aria-label', E.play.title); }
    E.play.classList.toggle('pulse', mode === 'play' && !g.over); E.play.classList.toggle('busy', mode === 'wait');
    E.auto.classList.toggle('on', !!g.autoStart);
    if (g.boss && !g.boss.dead) { E.boss.classList.remove('hidden'); E.boss.firstChild.textContent = `${g.boss.def.name}${g.boss.half ? ' (shielded)' : ''}`; E.boss.lastChild.firstChild.style.width = `${(g.boss.hp / g.boss.maxHp) * 100}%`; }
    else E.boss.classList.add('hidden');
    this.trackDamage();
    this.refreshAbilities();
    this.waves.tick();
    this.syncOffering(); this.syncAscension();
    // a Paragon's degree also rises with the XP it earns: keep the best degree in the records
    if (!g.sandbox) for (const p of g.towers) if (p.paragon > (this.profile.stats.paragonBest || 0)) { maxStat(this.profile, 'paragonBest', p.paragon); }
    const t = this.ui.selected;
    if (t) { if (!g.towers.includes(t)) this.deselect(); else if (this.panel.refs?.sig !== this.panel.sig(t)) this.refreshShop(); else this.panel.tick(); }
    this.updateAfford();
  }

  banner(text, sub = '', cls = '') {
    const b = this.el.banner; clear(b); b.className = cls; b.append(h('div.b-title', text), sub ? h('div.b-sub', sub) : null);
    clearTimeout(this.bannerT); this.bannerT = setTimeout(() => b.classList.add('hidden'), 2600);
  }

  /** Wave-clear banner: bonus breakdown, the PERFECT flourish, streak, and the total counting up. */
  waveClear(d) {
    const box = clear(this.el.clear), total = h('b.wc-total');
    const rows = [['Wave cleared', d.base]];
    if (d.perfect) rows.push(['No leaks', d.perfect]);
    if (d.streakBonus) rows.push([`${d.streak} perfect in a row`, d.streakBonus]);
    box.className = ''; void box.offsetWidth;   // restart the entrance animation when waves end back to back
    box.className = 'show' + (d.isPerfect ? ' perfect' : '');
    box.append(
      h('div.wc-title', d.isPerfect ? 'Perfect wave' : `Wave ${d.wave} cleared`),
      d.isPerfect ? h('div.wc-sub', d.streak > 1 ? `Wave ${d.wave}, ${d.streak} in a row` : `Wave ${d.wave}, nothing got through`) : null,
      h('div.wc-rows', rows.map(([k, v]) => h('div', h('span', k), h('b', '+$' + fmt(v))))),
      h('div.wc-sum', total, d.gems ? h('span.wc-chip.gem', `+${d.gems} 💎`) : null, d.xp ? h('span.wc-chip', `+${d.xp} XP`) : null));
    countUp(total, d.total, { ms: 650, fmt: (v) => '+$' + Math.round(v).toLocaleString() });
    clearTimeout(this.clearT); this.clearT = setTimeout(() => box.classList.remove('show'), 3200);
    this.floatGain('+$' + fmt(d.total));
  }

  /** A small "+$120" that lifts off the cash counter. */
  floatGain(text) {
    const f = h('span.float-gain', text);
    this.el.cash.append(f); setTimeout(() => f.remove(), 1100);
  }

  destroy() {
    window.removeEventListener('pointermove', this.onMove); window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('keydown', this.onKey); window.removeEventListener('resize', this.onResize);
    clearTimeout(this.tipT); clearTimeout(this.bannerT); clearTimeout(this.clearT);
  }
}
