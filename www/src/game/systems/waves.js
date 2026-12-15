/**
 * systems/waves.js — wave start, wave-end payouts (clear bonus, perfect-wave bonus, streak, milestone drips) and game over.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { W, H } from '../../config.js';
import { genWave } from '../../data/waves.js';
import { WAVE_REWARD } from '../../data/meta.js';
import { PARAGON } from '../../data/paragons.js';

/** Banked cash that earns interest is capped (Honey Hive Bank path). */
const BANK_CAP = 15000;

export class WaveManager {
  // ═════════════════════════ WAVES ═════════════════════════
  /** Generator options for this game (modifiers, weather). Shared by startWave and the HUD's next-wave preview. */
  waveOpts() { return { allPhase: this.mods.has('phase'), allRegen: this.mods.has('regen'), elite: this.mods.has('elite'), phase: this.W.phase || 0 }; }
  /** What wave `n` will contain. Deterministic per seed, so the preview always matches what spawns. */
  previewWave(n) { return genWave(n, this.seed, this.waveOpts()); }

  startWave() {
    if (this.over || (this.waveActive && this.queue.length)) return false;
    this.wave++;
    const w = this.previewWave(this.wave);
    this.queue = [];
    for (const g of w.groups) for (let i = 0; i < g.count; i++) {
      const pi = g.flags.boss ? 0 : (this.altPath++) % this.paths.length;
      this.queue.push({ t: g.delay + i * g.gap, type: g.type, flags: g.flags, pi });
    }
    this.queue.sort((a, b) => b.t - a.t); // pop from the end
    this.spawnT = 0; this.waveActive = true; this.currentWave = w;
    this.waveLeak0 = this.leakedThisGame;  // a wave is PERFECT if this has not moved by the time it ends
    this.emit('wave', w);
    return true;
  }

  // ═════════════════════════ WAVE END / GAME END ═════════════════════════
  /** Pay out the wave: clear bonus + perfect bonus + streak bonus, plus small gem/XP drips on milestone waves. */
  waveReward() {
    const R = WAVE_REWARD, w = this.currentWave || {}, s = this.session, k = this.G.cashMul;
    const perfect = this.leakedThisGame === (this.waveLeak0 ?? this.leakedThisGame);
    const streak = this.perfectStreak = perfect ? (this.perfectStreak || 0) + 1 : 0;
    const base = R.base(this.wave) * (this.mods.has('poor') ? 0.5 : 1);
    const perfectBonus = perfect ? Math.round(base * R.perfect) : 0;
    const streakBonus = streak > 1 ? Math.round(base * Math.min(R.streakCap, R.streakStep * (streak - 1))) : 0;
    const total = base + perfectBonus + streakBonus;
    this.gain(total, false); if (this.cfg.coop) this.cash2 += total * k;
    const gems = (w.boss ? R.gems.boss : 0) + (w.elite ? R.gems.elite : 0) + (this.wave % 10 === 0 ? R.gems.tenth : 0);
    const xp = (perfect ? R.xp.perfect : 0) + (w.boss ? R.xp.boss : 0) + (w.elite ? R.xp.elite : 0);
    s.gems += gems; s.xp = (s.xp || 0) + xp;
    if (perfect) s.perfectWaves = (s.perfectWaves || 0) + 1;
    s.bestStreak = Math.max(s.bestStreak || 0, streak);
    // floating text where the slimes were heading (the gate): fx events for the 3D layer, particles for Classic 2D
    const end = this.paths[0].samples.at(-1), x = Math.min(W - 90, Math.max(90, end.x)), y = Math.min(H - 60, Math.max(90, end.y));
    const cash = Math.floor(total * k);
    this.fx.push({ type: 'reward', x, y, text: `+$${cash}`, color: '#ffd54f', icon: '💰' });
    this.particles.text(x, y - 10, `+$${cash}`, '#ffd54f', 18);
    if (perfect) { this.fx.push({ type: 'reward', x, y: y - 30, text: streak > 1 ? `PERFECT ×${streak}` : 'PERFECT', color: '#fff27a', icon: '✨' }); this.particles.text(x, y - 34, 'PERFECT!', '#fff27a', 15); }
    if (gems) this.fx.push({ type: 'reward', x: x + 14, y: y + 26, text: `+${gems}`, color: '#7cc8f0', icon: '💎' });
    // amounts are what actually reached the wallet (prestige multiplies cash)
    this.emit('waveReward', { wave: this.wave, base: Math.floor(base * k), perfect: Math.floor(perfectBonus * k), streak, streakBonus: Math.floor(streakBonus * k), total: cash, gems, xp, isPerfect: perfect, boss: !!w.boss, elite: !!w.elite });
  }

  /**
   * "Send next": the whole wave has spawned and the player calls the next one while slimes are still on the road.
   * The wave is closed first, so its bonus, farm income and hero XP are paid exactly as if it had been cleared;
   * anything that leaks afterwards counts against the new wave's perfect bonus.
   */
  sendNext() {
    if (this.over || !this.waveActive || this.queue.length || this.wave >= this.endWave) return false;
    this.finishWave(true);
    return true;
  }

  /** `early` = closed by sendNext() with slimes still alive: no checkpoint (it would drop them), and the next wave starts at once. */
  finishWave(early = false) {
    this.waveActive = false; this.session.waves++;
    if (!this.sandbox) this.waveReward();
    // interest: the best Bank hive of each player pays on that player's wallet (hives do not stack — before 2.1 every
    // Bank hive paid its own interest, so five of them turned $15k into $22k every wave)
    const bank = [0, 0];
    for (const t of this.towers) {
      const s = t.base;
      if (s.income) {
        const inc = s.income * (1 + this.G.farm); if (t.owner === 1) this.cash2 += inc; else this.gain(inc, false);
        this.particles.text(t.x, t.y - 20, `+$${Math.floor(inc)}`, '#ffd54f', 14);
        this.fx.push({ type: 'reward', x: t.x, y: t.y, text: `+$${Math.floor(inc)}`, color: '#ffd54f', icon: '💰' });
      }
      if (s.bank) bank[t.owner === 1 ? 1 : 0] = Math.max(bank[t.owner === 1 ? 1 : 0], s.bank);
      if (s.lifeRegen && !this.sandbox) this.lives += s.lifeRegen;
      if (t.hero) this.heroXp(t, 25 + this.wave * 6);
      // XP points (Paragons): every roster tower that fought this wave earns a service bonus
      if (t.dmgDone > (t.xpMark || 0)) { t.xpMark = t.dmgDone; this.awardXp(t, PARAGON.xpWave); }
    }
    if (bank[0]) this.gain(Math.min(this.cash, BANK_CAP) * bank[0], false);
    if (bank[1] && this.cfg.coop) this.cash2 += Math.min(this.cash2, BANK_CAP) * bank[1];
    if (this.G.piggy) this.gain(this.G.piggy * Math.floor(this.wave / 10), false);
    this.emit('waveEnd', this.wave);
    if (this.wave % 10 === 0) this.rollWeather();
    if (this.wave >= this.endWave) { this.gameOver(true); return; }
    if (early) { this.startWave(); return; }
    this.emit('checkpoint', this.serialize());
    if (this.autoStart) this.startWave();
  }

  gameOver(won) {
    if (this.over) return;
    this.over = true; this.won = won; this.waveActive = false;
    this.emit(won ? 'win' : 'lose', { wave: this.wave, perfect: this.leakedThisGame === 0 });
  }

  toast(msg) { this.emit('toast', msg); }
}
