/**
 * systems/upgrades.js — upgrade rules (crosspathing), selling and tower fusion.
 * Mixed into Game.prototype by game.js, so `this` is always the Game instance.
 */
import { MAX_TOTAL_TIERS, HIGH_TIER, SELL_RATE } from '../../config.js';
import { FUSIONS } from '../../data/meta.js';
import { dist2 } from '../../util.js';
import { FUSION_PATH } from './common.js';

export class UpgradeManager {
  // ═════════════════════════ UPGRADES / SELL / FUSION ═════════════════════════
  upgradeInfo(t, p) {
    if (t.hero) return null;
    const path = t.fusion ? (p === 0 ? FUSION_PATH : null) : t.def.paths[p];
    if (!path) return null;
    const next = t.tiers[p];
    if (next >= path.ups.length) return { maxed: true, path };
    const up = path.ups[next];
    const tiers = t.tiers.slice(); tiers[p]++;
    let locked = null;
    if (!t.fusion) {
      if (tiers.reduce((a, b) => a + b, 0) > MAX_TOTAL_TIERS) locked = 'Tier limit (7 total)';
      else if (tiers.filter((x) => x >= HIGH_TIER).length > 1) locked = 'Only one path can reach tier 3+';
      if (this.mods.has('tier3') && tiers[p] > 3) locked = 'Capped at tier 3';
      if (this.cfg.maxTier != null && tiers[p] > this.cfg.maxTier) locked = this.cfg.maxTier ? `Capped at tier ${this.cfg.maxTier}` : 'No upgrades in this challenge';
    }
    return { up, tier: next + 1, cost: this.price(up.cost, t.x, t.y, t.def.id), locked, path };
  }

  upgrade(t, p) {
    const info = this.upgradeInfo(t, p);
    if (!info || info.maxed || info.locked) return false;
    if (!this.spend(info.cost)) return false;
    t.tiers[p]++; t.spent += info.cost; this.session.upgrades++;
    this.computeBase(t); this.refreshAll();
    // Mk V of a siege tower counts as a "tier 5" for quests and stats, like tier 5 of a roster path
    if (info.tier === 5 || (t.def.levels && info.tier === info.path.ups.length)) this.session.tier5++;
    this.particles.burst(t.x, t.y, 24, { color: '#ffe066', speed: 160, life: 0.6, shape: 'square' });
    this.rings.push({ x: t.x, y: t.y, r: 10, max: 60, life: 0.4, color: '#ffe066' });
    this.fxPush({ type: 'levelup', x: t.x, y: t.y, level: t.vis, color: t.def.color }, true);
    if (t.vis === 5) this.shake = Math.max(this.shake, 4);
    return true;
  }

  sellValue(t) { return this.sandbox ? t.spent : Math.floor(t.spent * (SELL_RATE + this.G.sell)); }
  sell(t) {
    if (this.mods.has('nosell') && !this.sandbox) return false;
    const v = this.sellValue(t);
    if (t.owner === 1) this.cash2 += v; else this.cash += v;
    this.towers = this.towers.filter((x) => x !== t);
    this.traps = this.traps.filter((x) => x.t !== t);
    this.minions = this.minions.filter((m) => m.t !== t); // its golems go with it (they would keep using a tower that is gone)
    this.dropZones(t);
    this.particles.burst(t.x, t.y, 12, { color: '#ffd700', speed: 100 });
    this.refreshAll(); return true;
  }

  fusionFor(t) {
    if (t.hero || t.fusion) return null;
    for (const f of FUSIONS) {
      if (t.def.id !== f.a && t.def.id !== f.b) continue;
      const other = t.def.id === f.a ? f.b : f.a;
      const partner = this.towers.find((o) => o !== t && !o.fusion && o.def.id === other && dist2(o.x, o.y, t.x, t.y) < 110 ** 2);
      if (partner && Math.max(...t.tiers, ...partner.tiers) >= 3) return { recipe: f, partner, cost: this.price(f.cost) };
    }
    return null;
  }
  fuse(t) {
    const info = this.fusionFor(t); if (!info || !this.spend(info.cost)) return null;
    const { recipe: f, partner } = info;
    this.towers = this.towers.filter((x) => x !== t && x !== partner);
    this.traps = this.traps.filter((x) => x.t !== t && x.t !== partner); // their webs and mushrooms go with them, as on a sale
    this.minions = this.minions.filter((m) => m.t !== t && m.t !== partner);
    this.dropZones(t); this.dropZones(partner);
    const def = { id: 'fusion:' + f.id, name: f.name, emoji: f.emoji, color: f.color, kind: f.stats.kind, paths: [FUSION_PATH], desc: 'A fused tower of immense power.' };
    const nt = this.makeTower(def, (t.x + partner.x) / 2, (t.y + partner.y) / 2);
    nt.fusion = f; nt.spent = t.spent + partner.spent + info.cost; nt.pops = t.pops + partner.pops; this.computeBase(nt);
    this.towers.push(nt); this.session.fusions++;
    this.particles.burst(nt.x, nt.y, 60, { color: f.color, speed: 260, life: 0.9, shape: 'square' });
    this.shake = Math.max(this.shake, 8); this.flash = 0.4; this.refreshAll();
    this.fxPush({ type: 'levelup', x: nt.x, y: nt.y, level: nt.vis, color: f.color }, true);
    this.fxPush({ type: 'shockwave', x: nt.x, y: nt.y, r: 120, color: f.color }, true);
    return nt;
  }
}
