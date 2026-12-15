/**
 * main.js — application entry point & session controller.
 *
 * Owns the profile, switches screens, runs the render/sim loop, and turns game
 * results into rewards (XP, gems, research points, medals, relics, resources),
 * statistics (per-tower damage, records) and the end-of-game summary.
 */
import { Game } from './game/game.js';
import { createRenderer } from './game/renderer.js';
import { Hud } from './ui/hud.js';
import { Explore } from './ui/explore.js';
import { h, $, modal, toast, notify } from './ui/dom.js';
import * as Menus from './ui/menus.js';
import { loginDialog, gameSummary } from './ui/rewards.js';
import { audio } from './audio.js';
import { loadProfile, saveProfile, addStat, maxStat, addXp, checkAchievements, refreshQuests, rollRelic, loginState } from './save.js';
import { DIFFICULTIES, VERSION } from './config.js';
import { MAP_MAP, CAMPAIGN, TIER_INFO } from './data/maps.js';
import { STORY, ENDING, MODIFIERS, currentSeason } from './data/meta.js';
import { TOWERS, TOWER_MAP } from './data/towers.js';
import { ENEMIES } from './data/enemies.js';
import { HEROES } from './data/heroes.js';
import { mulberry32, hashStr, dayKey, decode, fmt } from './util.js';

class App {
  constructor() {
    this.profile = loadProfile();
    refreshQuests(this.profile);
    this.game = null; this.hud = null; this.renderer = null; this.lastCfg = null;
    this.season = currentSeason();
    const params = new URLSearchParams(location.search);
    if (params.get('music') === 'off') this.profile.settings.music = false;
    if (params.get('music') === 'on') this.profile.settings.music = true;
    audio.musicOn = this.profile.settings.music; audio.sfxOn = this.profile.settings.sfx;
    audio.musicVol = this.profile.settings.musicVol; audio.sfxVol = this.profile.settings.sfxVol;
    // first user gesture unlocks WebAudio (autoplay policy)
    const unlock = () => { audio.unlock(); window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
    window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock);
    this.bindSecrets();
    this.loop = this.loop.bind(this); this.last = performance.now(); requestAnimationFrame(this.loop);
    document.addEventListener('visibilitychange', () => { if (document.hidden) { this.save(true); if (this.game && !this.game.over && !this.net && !$('.modal-wrap')) this.hud?.pauseMenu(); } });
    // phones and the desktop shell can kill a hidden page without another event: write the (debounced) profile now
    window.addEventListener('pagehide', () => this.save(true));
    const ch = params.get('challenge');
    this.show('title');
    // online play: an invite (#join=…) or a reply (#reply=…) link opens the lobby (src/net, loaded only when needed)
    if (/^#(join|reply)=/.test(location.hash)) import('./net/ui.js').then((n) => n.handleHash(this)).catch((e) => console.warn('Online play unavailable', e));
    // returning players are greeted by the daily reward (new players meet the game first; the title badge is enough)
    if (!ch && this.profile.stats.waves && loginState(this.profile).claimable) loginDialog(this);
    if (ch) { try { Menus.challengeEditor(this, decode(ch)); } catch { toast('Invalid challenge link', 'bad'); } }
  }

  save(now = false) { saveProfile(this.profile, now); }
  setMusic(on) { this.profile.settings.music = on; audio.setMusic(on); this.save(); }
  setSfx(on) { this.profile.settings.sfx = on; audio.setSfx(on); this.save(); }
  /** Graphics mode: '3d' | '3d-low' | '2d'. Mid-game the renderer is rebuilt on a fresh canvas
   *  (a canvas can never switch between a 2d and a webgl context). */
  setGfx(mode) {
    this.profile.settings.gfx = mode; this.save();
    if (!this.game || !this.hud) return;
    this.renderer?.dispose();
    this.renderer = createRenderer(this.game, this.profile);
    this.hud.setRenderer(this.renderer);
    this.explore?.onRenderer(this.renderer);          // Walk mode carries over to the new renderer (or explains why it cannot)
  }

  /** Switch top-level screen ('title' | 'world' | 'game' | 'page'). */
  show(name, ...args) {
    if (this.pendingUpdate && name !== 'game') { this.save?.(true); location.reload(); return; }   // a new version arrived during a game
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + (name === 'game' ? 'game' : 'menu')));
    if (name !== 'game') { audio.setMood('menu', 0.35); Menus[name](this, ...args); }
  }

  // ───────────── game sessions ─────────────
  /** cfg: { mapId, diff, mode, modifiers, relics, ... }; opts (online play): { net, simProfile } */
  startGame(cfg, checkpoint = null, opts = {}) {
    const p = this.profile;
    cfg = { relics: p.equipped.slice(), heroId: p.hero, ...cfg };
    const story = STORY[cfg.mapId];
    // the story belongs to the campaign: a Daily, Expedition or Challenge that happens to visit a map first must not play (and use up) its chapter
    if (!checkpoint && story && !p.seen[cfg.mapId] && ['campaign', 'coop', undefined].includes(cfg.mode)) {
      p.seen[cfg.mapId] = true; this.save();
      return Menus.cutscene(this, story, () => this.startGame(cfg, null, opts));
    }
    this.lastCfg = cfg;
    this.recordGame(false);
    this.teardown();
    this.run = { pops: 0, waves: 0, perfect: 0, bestStreak: 0, gems: 0, xp: 0, levels: 0 };  // whole-game tally (the session resets every wave)
    this.net = opts.net || null;
    const game = new Game(cfg, opts.simProfile || p, { onEvent: (t, d) => this.onGameEvent(t, d), sfx: (n) => audio.sfx(n) });
    this.game = game;
    this.renderer = createRenderer(game, p);
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-game'));
    this.hud = new Hud(this, game, this.renderer);
    this.explore = new Explore(this, game, this.hud, this.renderer);   // Walk mode: HUD button, V key, ground-level controls
    document.body.classList.add('ingame');
    if (checkpoint) { game.restore(checkpoint); toast(`▶ Resumed at wave ${game.wave}`); }
    game.autoStart = p.settings.autoStart;
    audio.setMood('battle', 0.3);
    const m = MAP_MAP[cfg.mapId];
    this.hud.banner(`${m.name}`, cfg.mode === 'sandbox' ? '🧪 Sandbox' : `${game.diff.emoji} ${game.diff.name}${cfg.mode !== 'campaign' ? ' · ' + this.modeName(cfg.mode) : ''}`);
    if (game.mods.size) setTimeout(() => toast('Modifiers: ' + [...game.mods].map((id) => MODIFIERS.find((x) => x.id === id)?.emoji).join(' ')), 600);
  }
  modeName(m) { return { endless: '♾️ Endless', daily: '📅 Daily', challenge: '🏁 Challenge', rogue: '🧭 Expedition', coop: '🤝 Co-op', sandbox: '🧪 Sandbox' }[m] || m; }

  restart() { const cfg = this.lastCfg; this.profile.checkpoint = null; this.startGame({ ...cfg }); }
  quitGame() { this.flushSession(); this.recordGame(false); this.teardown(); this.show('title'); }
  teardown() { document.body.classList.remove('ingame'); this.explore?.destroy(); this.explore = null; this.hud?.destroy(); this.renderer?.dispose(); this.hud = null; this.game = null; this.renderer = null; }

  loop(now) {
    requestAnimationFrame(this.loop);   // first: one frame that throws must not stop the game for good
    const dt = Math.max(0, Math.min(0.1, (now - this.last) / 1000)); this.last = now;
    const g = this.game;
    if (g && this.hud) {
      if (this.net) this.net.tick(dt); else g.tick(dt);   // online: the lockstep session advances the sim
      this.fxSounds(g);   // before draw(): the renderer empties the event queue
      this.explore?.update(dt);   // Walk mode input → walker state, ghost in front of the walker (moves in real time, also while paused)
      this.renderer.draw(g.paused ? 0 : dt * g.speed, this.hud.ui);
      this.hud.update(dt);
      // dynamic music intensity follows the action
      const inten = g.boss ? 1 : g.waveActive ? Math.min(0.95, 0.45 + g.enemies.length / 250 + g.wave / 200) : 0.25;
      audio.setMood(g.boss ? 'boss' : 'battle', inten);
    }
  }

  /** Every sound a game frame makes (fx events, per-tower launch sounds, beam loops, Watcher gaze), read from the same one-shot event queue the renderer draws. */
  fxSounds(g) { audio.gameFrame(g); }

  onGameEvent(type, d) {
    const g = this.game, hud = this.hud; if (!hud) return;
    switch (type) {
      case 'wave': audio.sfx('wave'); hud.onWave(); if (d.boss) hud.banner('⚠️ BOSS WAVE', `Wave ${d.n}`, 'boss'); else if (d.elite) hud.banner('😈 ELITE WAVE', `Wave ${d.n} — swift & fortified`, 'elite');
        // a specialist slime's first appearance: say what it does and how to answer it (the same tip the Almanac shows)
        if (d.intro && ENEMIES[d.intro]) notify({ icon: '🆕', title: `New slime: ${ENEMIES[d.intro].name}`, sub: ENEMIES[d.intro].tip || '', cls: 'intro', ms: 9000 });
        break;
      case 'boss': audio.sfx('boss'); hud.banner(`👑 ${d.def.name}`, d.def.title, 'boss'); break;
      case 'bossDefeated': audio.sfx('win'); if (Math.random() < 0.35) { const r = rollRelic(this.profile, Math.random() < 0.2 ? 'epic' : 'rare'); toast(`🏺 Relic found: ${r.relic.emoji} ${r.relic.name}${r.dupe ? ' (duplicate → gems)' : ''}`, 'good'); } break;
      case 'toast': toast(d); break;
      case 'weather': if (g.wave > 1) toast(`${d.emoji} Weather: ${d.name} — ${d.desc}`); break;
      case 'leak': audio.sfx('leak'); hud.el.lives.classList.remove('hurt'); void hud.el.lives.offsetWidth; hud.el.lives.classList.add('hurt'); break;
      case 'waveReward': hud.waveClear(d); audio.sfx(d.isPerfect ? 'perfect' : 'reward'); break;
      case 'waveEnd': this.flushSession(); break;
      case 'checkpoint': if (['campaign', 'endless'].includes(g.mode) && !g.cfg.coop) { this.profile.checkpoint = d; this.save(); } break;
      case 'win': this.endGame(true, d); break;
      case 'lose': this.endGame(false, d); break;
    }
  }

  /** Move per-session counters into the profile (quests/achievements read from stats). */
  flushSession() {
    const g = this.game; if (!g || g.sandbox) { if (g) g.session = g.freshSession(); return; }
    const s = g.session, p = this.profile, run = this.run;
    for (const k of ['pops', 'cashEarned', 'behemoths', 'bosses', 'abyssKills', 'abilitiesUsed', 'towersPlaced', 'upgrades', 'tier5', 'fusions', 'goldens', 'shinies', 'ducks', 'waves', 'perfectWaves', 'siegeBuilt', 'sacrifices', 'paragons', 'summons']) if (s[k]) addStat(p, k, Math.floor(s[k]));
    if (s.bestStreak) maxStat(p, 'bestStreak', s.bestStreak);
    for (const r in s.res) if (s.res[r]) { p.resources[r] = (p.resources[r] || 0) + s.res[r]; if (r === 'gel') addStat(p, 'gel', s.res[r]); }
    for (const id in s.mastery) p.mastery[id] = (p.mastery[id] || 0) + s.mastery[id];
    for (const id in s.built || {}) (p.towerStats[id] ||= { built: 0, dmg: 0 }).built += s.built[id];
    p.gems += s.gems;
    if (g.towers.some((t) => t.stars >= 4)) maxStat(p, 'vet4', 1);
    const xp = s.pops * 0.02 + s.waves * 8 + (s.xp || 0), lv = addXp(p, xp);
    run.pops += s.pops; run.waves += s.waves; run.perfect += s.perfectWaves || 0; run.bestStreak = Math.max(run.bestStreak, s.bestStreak || 0); run.gems += s.gems; run.xp += Math.floor(xp); run.levels += lv;
    g.session = g.freshSession();
    if (lv) { notify({ icon: '⭐', title: `Level ${p.level}`, sub: `${lv} research point${lv > 1 ? 's' : ''} to spend in the Research tree`, cls: 'level' }); audio.sfx('levelup'); }
    for (const a of checkAchievements(p)) notify({ icon: a.emoji, title: a.name, sub: `Achievement unlocked, +${a.gems} gems`, cls: 'achieve' });
    this.save();
  }

  /** Damage per tower type for this game: towers still standing plus those sold or fused (banked by the HUD). */
  collectDamage(g) {
    const by = {};
    const add = (d, dmg, pops, n) => { const o = (by[d.id] ||= { id: d.id, name: d.name, emoji: d.emoji, color: d.color, dmg: 0, pops: 0, n: 0 }); o.dmg += dmg; o.pops += pops; o.n += n; };
    for (const t of g.towers) add(t.def, t.dmgDone, t.pops, 1);
    for (const id in g.dmgBank || {}) { const b = g.dmgBank[id]; add(b, b.dmg, b.pops, b.n); }
    return Object.values(by).map((o) => ({ ...o, dmg: Math.round(o.dmg) })).sort((a, b) => b.dmg - a.dmg);
  }

  /** Write a finished (or abandoned) game into the lifetime statistics, once. Returns its damage table. */
  recordGame(won) {
    const g = this.game, p = this.profile; if (!g || g.recorded || g.sandbox || !g.wave) return null;
    g.recorded = true;
    const dmg = this.collectDamage(g);
    for (const d of dmg) if (TOWER_MAP[d.id]) (p.towerStats[d.id] ||= { built: 0, dmg: 0 }).dmg += d.dmg;
    addStat(p, 'games'); addStat(p, 'dmgDealt', dmg.reduce((a, d) => a + d.dmg, 0)); addStat(p, 'playSec', Math.round(g.time));
    p.records.wave[g.mode] = Math.max(p.records.wave[g.mode] || 0, g.wave);
    p.lastGame = { at: Date.now(), mapId: g.cfg.mapId, map: g.map.name, diff: g.cfg.diff || 'normal', mode: g.mode, wave: g.wave, won, sec: Math.round(g.time), pops: this.run.pops, perfect: this.run.perfect, bestStreak: this.run.bestStreak, dmg: dmg.slice(0, 12) };
    this.save();
    return dmg;
  }

  endGame(won, d) {
    const g = this.game, p = this.profile, cfg = g.cfg, run = this.run;
    this.flushSession();
    const dmg = this.recordGame(won) || [];
    audio.sfx(won ? 'victory' : 'defeat');
    p.checkpoint = null;
    const rewards = [];
    if (!g.sandbox) {
      const tierMult = TIER_INFO[g.map.tier].mult;
      const xp = (g.wave * 25) * g.diff.xp * tierMult * (won ? 1.5 : 0.6) * (this.season?.fx?.xp || 1);
      const lv = addXp(p, xp) + run.levels; rewards.push({ icon: '⭐', label: 'XP', n: Math.floor(xp) + run.xp });
      if (lv) rewards.push({ icon: '🔬', text: `Level ${p.level} reached: ${lv} research point${lv > 1 ? 's' : ''}` });
      let gems = run.gems;
      if (cfg.mode === 'endless') {
        const best = p.medals[cfg.mapId]?.endless || 0;
        p.medals[cfg.mapId] = { ...(p.medals[cfg.mapId] || {}), endless: Math.max(best, g.wave) };
        maxStat(p, 'endlessBest', g.wave);
        this.recordScore(`endless:${cfg.mapId}`, g.wave);
        const eg = Math.floor(g.wave / 2); p.gems += eg; gems += eg;
        if (g.wave > best && best) rewards.push({ icon: '♾️', text: `New endless record: wave ${g.wave}` });
      }
      if (won) {
        addStat(p, 'wins');
        let wg = Math.floor(g.diff.gems * tierMult * (this.season?.fx?.gems || 1));
        if (cfg.mode === 'campaign' || cfg.mode === 'coop') {
          const first = !p.medals[cfg.mapId]?.[cfg.diff];
          p.medals[cfg.mapId] = { ...(p.medals[cfg.mapId] || {}), [cfg.diff]: true };
          if (first) { wg *= 2; rewards.push({ icon: '🏅', text: 'New medal: a first clear doubles the gems' }); }
          p.stats.mapsWon = CAMPAIGN.filter((m) => p.medals[m.id] && ['easy', 'normal', 'hard', 'chaos'].some((k) => p.medals[m.id][k])).length;
          if (cfg.mapId === 'desk') maxStat(p, 'deskWins', 1);
          if (cfg.coop) addStat(p, 'coopWins');
          if (cfg.diff === 'chaos') addStat(p, 'chaosWins');
        }
        if (d.perfect) { addStat(p, 'perfectWins'); rewards.push({ icon: '🛡️', text: 'Flawless: not a single life lost' }); }
        if (cfg.mode === 'daily') { addStat(p, 'dailyWins'); wg += 40; p.daily.streak = p.daily.last === dayKey(new Date(Date.now() - 864e5)) ? p.daily.streak + 1 : 1; p.daily.last = dayKey(); this.recordScore('daily:' + dayKey(), Math.floor(g.lives)); }
        p.gems += wg; gems += wg;
        if (Math.random() < 0.25 + (cfg.diff === 'chaos' ? 0.5 : 0)) { const r = rollRelic(p, cfg.diff === 'chaos' ? 'epic' : null); rewards.push({ icon: r.relic.emoji, text: `Relic found: ${r.relic.name}${r.dupe ? ' (duplicate, turned into gems)' : ''}` }); }
      }
      if (gems) rewards.splice(1, 0, { icon: '💎', label: 'gems', n: gems });
      for (const a of checkAchievements(p)) rewards.push({ icon: a.emoji, text: `Achievement: ${a.name}` });
    }
    this.save(true);
    // Expedition (roguelike) flow
    if (cfg.mode === 'rogue') return Menus.rogueStageEnd(this, won, g.wave);
    const ending = won && g.boss === null && g.wave >= 100 && cfg.mapId === 'gate' && !p.seen.__ending;
    const mins = Math.floor(g.time / 60), total = dmg.reduce((a, x) => a + x.dmg, 0);
    const showResult = () => gameSummary({ won, heading: won ? 'Victory' : 'Defeat',
      sub: `${g.map.name}, ${g.diff.name}${cfg.mode !== 'campaign' ? ', ' + this.modeName(cfg.mode).replace(/^\S+ /, '') : ''}: ${won ? 'held to' : 'fell on'} wave ${g.wave}`,
      tiles: [['Slimes popped', fmt(run.pops)], ['Damage dealt', fmt(total)], ['Perfect waves', `${run.perfect} of ${run.waves}`], ['Best streak', String(run.bestStreak)], ['Game time', `${mins}:${String(Math.floor(g.time % 60)).padStart(2, '0')}`]],
      rewards, dmg,
      buttons: [{ label: 'Play again', onclick: () => this.restart() }, { label: 'Back to menu', cls: 'primary', onclick: () => this.quitGame() }] });
    if (ending) { p.seen.__ending = true; this.save(); Menus.cutscene(this, ENDING, showResult); } else showResult();
  }

  recordScore(board, score) {
    const lb = (this.profile.leaderboard[board] ||= []);
    lb.push({ score, name: this.profile.name, at: Date.now() }); lb.sort((a, b) => b.score - a.score); lb.length = Math.min(lb.length, 10);
  }

  /** Daily challenge config, identical for every player on a given date. */
  dailyCfg() {
    const key = dayKey(), r = mulberry32(hashStr('daily' + key));
    const maps = CAMPAIGN.filter((m) => m.tier !== 'expert');
    const mods = MODIFIERS.filter((m) => !['onelife', 'nohero'].includes(m.id));
    const picked = [];
    while (picked.length < 2) { const m = mods[Math.floor(r() * mods.length)].id; if (!picked.includes(m)) picked.push(m); }
    return { mapId: maps[Math.floor(r() * maps.length)].id, diff: 'normal', mode: 'daily', modifiers: picked, endWave: 40, seed: hashStr(key), heroId: HEROES[Math.floor(r() * HEROES.length)].id, key };
  }

  // ───────────── secrets ─────────────
  bindSecrets() {
    const code = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a']; let i = 0;
    window.addEventListener('keydown', (e) => {
      i = e.key === code[i] ? i + 1 : e.key === code[0] ? 1 : 0;
      if (i === code.length) {
        i = 0; const p = this.profile;
        if (!p.stats.konami) { p.stats.konami = 1; p.gems += 100; toast("🕹️ Secret unlocked: Developer's Desk map + retro mode!", 'good'); }
        p.settings.retro = !p.settings.retro; this.hud?.resize(); checkAchievements(p); this.save();
      }
    });
  }
}

// boot
window.addEventListener('DOMContentLoaded', () => {
  window.app = new App();
  $('#version').textContent = 'v' + VERSION;
  $('#loading')?.remove();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !location.hostname.match(/^(localhost|127\.)/) && !/(^|\.)itch\.(zone|io)$/.test(location.hostname)) {
    // A returning player's page may have been served by the previous version's worker. When the new one takes over,
    // reload once so every file comes from the same release (old and new modules must never run together).
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return; reloaded = true;
      try { window.app?.save?.(true); } catch { /* best effort */ }
      if (!window.app?.game || window.app.game.over) location.reload();
      else window.app.pendingUpdate = true;    // mid-game: the reload waits for the menu (see show())
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update?.()).catch(() => {});
  }
});
// keep for debugging in console
export { App, TOWERS, DIFFICULTIES };
