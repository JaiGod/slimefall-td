/**
 * systems/waves.js — wave start, wave-end payouts and game over.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { genWave } from '../../data/waves.js';

export class WaveManager {
  // ═════════════════════════ WAVES ═════════════════════════
  startWave() {
    if (this.over || (this.waveActive && this.queue.length)) return false;
    this.wave++;
    const w = genWave(this.wave, this.seed, { allPhase: this.mods.has('phase'), allRegen: this.mods.has('regen'), elite: this.mods.has('elite'), phase: this.W.phase || 0 });
    this.queue = [];
    for (const g of w.groups) for (let i = 0; i < g.count; i++) {
      const pi = g.flags.boss ? 0 : (this.altPath++) % this.paths.length;
      this.queue.push({ t: g.delay + i * g.gap, type: g.type, flags: g.flags, pi });
    }
    this.queue.sort((a, b) => b.t - a.t); // pop from the end
    this.spawnT = 0; this.waveActive = true; this.currentWave = w;
    this.emit('wave', w);
    return true;
  }

  // ═════════════════════════ WAVE END / GAME END ═════════════════════════
  finishWave() {
    this.waveActive = false; this.session.waves++;
    const bonus = (100 + this.wave) * (this.mods.has('poor') ? 0.5 : 1);
    if (!this.sandbox) { this.gain(bonus, false); if (this.cfg.coop) this.cash2 += bonus; }
    for (const t of this.towers) {
      const s = t.base;
      if (s.income) { const inc = s.income * (1 + this.G.farm); if (t.owner === 1) this.cash2 += inc; else this.gain(inc, false); this.particles.text(t.x, t.y - 20, `+$${Math.floor(inc)}`, '#ffd54f', 14); }
      if (s.bank) { const b = Math.min(this.cash, 15000) * s.bank; this.gain(b, false); }
      if (s.lifeRegen && !this.sandbox) this.lives += s.lifeRegen;
      if (t.hero) this.heroXp(t, 25 + this.wave * 6);
    }
    if (this.G.piggy) this.gain(this.G.piggy * Math.floor(this.wave / 10), false);
    this.emit('waveEnd', this.wave);
    if (this.wave % 10 === 0) this.rollWeather();
    if (this.wave >= this.endWave) { this.gameOver(true); return; }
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
