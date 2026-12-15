/**
 * systems/economy.js — cash, wallets (co-op), prices and discounts (research, nearby support, tower mastery).
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { TOWER_MAP } from '../../data/towers.js';
import { HERO_MAP } from '../../data/heroes.js';
import { masteryRank, MASTERY_DISCOUNT } from '../../data/meta.js';
import { dist2 } from '../../util.js';

export class EconomyManager {
  // ═════════════════════════ ECONOMY ═════════════════════════
  get wallet() { return this.activePlayer === 1 ? this.cash2 : this.cash; }
  spend(n) { if (!Number.isFinite(n) || n < 0) return false; if (this.sandbox) return true; if (this.wallet < n) return false; if (this.activePlayer === 1) this.cash2 -= n; else this.cash -= n; return true; }
  gain(n, split = true) {
    if (this.sandbox) return;
    n *= this.G.cashMul;
    if (this.cfg.coop && split) { this.cash += n / 2; this.cash2 += n / 2; } else this.cash += n;
    this.session.cashEarned += n;
  }
  popCashMul() {
    let m = 1 + this.G.popCash; if (this.mods.has('poor')) m *= 0.5;
    if (this.wave > 100) m *= 0.1; else if (this.wave > 85) m *= 0.2; else if (this.wave > 50) m *= 0.5;
    return m;
  }
  localDiscount(x, y) {
    let d = 0;
    for (const t of this.towers) if (t.base.discount && dist2(x, y, t.x, t.y) <= t.eff.range ** 2) d = Math.max(d, t.base.discount);
    return d;
  }
  /** Permanent perk from lifetime pops with this tower type (profile.mastery): −1% per mastery rank. */
  masteryDiscount(id) { const pops = this.profile?.mastery?.[id]; return pops ? masteryRank(pops) * MASTERY_DISCOUNT : 0; }
  /** `id` (optional tower id) adds that tower's mastery discount. */
  price(base, x, y, id) {
    const disc = this.G.discount + (x != null ? this.localDiscount(x, y) : 0) + (id ? this.masteryDiscount(id) : 0);
    return Math.max(5, Math.round((base * this.diff.costX * (1 - disc)) / 5) * 5);
  }
  towerCost(id, x, y) { return this.price(TOWER_MAP[id].cost, x, y, id); }
  heroCost(id) { return this.price(HERO_MAP[id].base.cost); }
}
