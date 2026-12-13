/**
 * systems/world.js — weather rolls and storm lightning.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { WEATHER } from '../../data/meta.js';
import { pick } from '../../util.js';

export class WeatherSystem {
  // ═════════════════════════ WEATHER ═════════════════════════
  rollWeather() {
    let pool = this.map.weather || ['clear'];
    if (this.mods.has('storm')) pool = ['storm'];
    else if (this.season?.fx?.snow && this.rng() < 0.5) pool = ['snow'];
    const w = this.wave < 3 ? 'clear' : pick(pool, this.rng);
    if (w !== this.weather) { this.weather = w; this.emit('weather', WEATHER[w]); }
    this.W = WEATHER[this.weather].fx;
    this.refreshAll();
  }

  updateWeather(dt) {
    if (!this.W?.lightning || !this.waveActive) return;
    this.lightningT -= dt;
    if (this.lightningT <= 0) {
      this.lightningT = 2.5 + this.rng() * 3;
      const vis = this.enemies.filter((e) => this.onScreen(e)); if (!vis.length) return;
      const e = vis[Math.floor(this.rng() * vis.length)];
      this.beams.push({ pts: [e.x + 30, -10, e.x - 10, e.y * 0.5, e.x, e.y], color: '#fffde7', life: 0.18, w: 4, zig: true });
      this.flash = Math.max(this.flash, 0.25);
      this.explode(e.x, e.y, 40, { dmg: 3 + this.wave * 0.4, dtype: 'energy', ap: true }, null, 20);
    }
  }
}
