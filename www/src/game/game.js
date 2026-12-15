/**
 * game.js — the simulation core. Pure logic: no DOM, no canvas. (The renderers draw it,
 * ui/*.js talks to it.) Runs on a fixed 60Hz step so results are deterministic
 * per seed and identical across devices; speed-up just runs more steps per frame.
 *
 * The Game class owns the world state and the main loop. Behaviour lives in
 * focused systems under ./systems/ that are mixed into Game.prototype:
 *
 *   TowerManager    placement, stats pipeline, hero XP       systems/towers.js
 *   UpgradeManager  upgrades, selling, fusion                systems/upgrades.js
 *   AttackSystem    tower attacks + projectiles/shells/…     systems/attacks.js
 *   EnemyManager    spawning, movement, AI, spatial grid     systems/enemies.js
 *   CombatSystem    hit → damage → pop                       systems/combat.js
 *   WaveManager     wave start / end, game over              systems/waves.js
 *   EconomyManager  cash, prices                             systems/economy.js
 *   AbilitySystem   abilities and powers                     systems/abilities.js
 *   WeatherSystem   weather                                  systems/world.js
 *   CheckpointSystem mid-game save/restore                   systems/checkpoint.js
 *   SunTempleSystem  Sun God Temple attacks + altar offerings, Crimson Sanctum   systems/temple.js
 *   ParagonSystem   Paragon ascension, XP points, signatures systems/paragon.js
 *   SummonSystem    Watcher Spire and the Watcher            systems/summons.js
 *   CommandSystem   game.cmd(type, args): every player action systems/commands.js
 */
import { STEP, DIFFICULTIES } from '../config.js';
import { MAP_MAP, TIER_INFO } from '../data/maps.js';
import { RESEARCH, SEASONS, currentSeason } from '../data/meta.js';
import { Path } from './path.js';
import { Particles } from './particles.js';
import { layoutDecor } from './decor.js';
import { mulberry32, hashStr } from '../util.js';
import { COLS, ROWS, FUSION_PATH, applyMods, computeGlobals, mixin } from './systems/common.js';
import { TowerManager } from './systems/towers.js';
import { UpgradeManager } from './systems/upgrades.js';
import { AttackSystem } from './systems/attacks.js';
import { EnemyManager } from './systems/enemies.js';
import { CombatSystem } from './systems/combat.js';
import { WaveManager } from './systems/waves.js';
import { EconomyManager } from './systems/economy.js';
import { AbilitySystem } from './systems/abilities.js';
import { WeatherSystem } from './systems/world.js';
import { CheckpointSystem } from './systems/checkpoint.js';
import { SunTempleSystem } from './systems/temple.js';
import { ParagonSystem } from './systems/paragon.js';
import { SummonSystem } from './systems/summons.js';
import { CommandSystem } from './systems/commands.js';

export class Game {
  /**
   * @param cfg   { mapId, diff, mode, modifiers[], heroId, relics[], seed, startWave, endWave, cash, lives, banned[], coop }
   * @param profile player profile (read-only here; rewards are reported via hooks)
   * @param hooks { onEvent(type, data) }
   */
  constructor(cfg, profile, hooks = {}) {
    this.cfg = cfg; this.profile = profile; this.hooks = hooks; this._uid = 0;
    this.map = MAP_MAP[cfg.mapId];
    this.paths = this.map.paths.map((p) => new Path(p));
    this.diff = DIFFICULTIES[cfg.diff || 'normal'];
    this.mods = new Set(cfg.modifiers || []);
    this.mode = cfg.mode || 'campaign';
    this.sandbox = this.mode === 'sandbox';
    this.seed = cfg.seed ?? hashStr(cfg.mapId + (cfg.diff || ''));
    this.rng = mulberry32(this.seed);
    this.G = computeGlobals(profile, cfg.relics || []);
    // online peers must agree on the season (it changes weather rolls and drops): the host sends it in cfg.season
    this.season = cfg.season !== undefined ? (SEASONS.find((s) => s.id === cfg.season) || null) : currentSeason();

    this.enemies = []; this.towers = []; this.projectiles = []; this.shells = []; this.traps = []; this.minions = []; this.beams = []; this.rings = []; this.delayed = [];
    this.summons = [];                // the Watcher (systems/summons.js; docs/handoff/v22-gameplay.md)
    this.particles = new Particles(); this.particles.setQuality(profile?.settings?.particles || 'high');
    this.grid = Array.from({ length: COLS * ROWS }, () => []);

    this.cash = cfg.cash ?? (this.diff.cash + this.G.startCash);
    this.cash2 = cfg.coop ? this.cash : 0; this.activePlayer = 0;
    this.lives = cfg.lives ?? (this.diff.lives + this.G.startLives);
    if (this.mods.has('onelife')) this.lives = 1;
    this.startLives = this.lives;
    this.wave = (cfg.startWave || 1) - 1;
    this.endWave = cfg.endWave ?? (this.mode === 'endless' ? Infinity : this.diff.endWave);
    this.waveActive = false; this.queue = []; this.spawnT = 0; this.altPath = 0;
    this.time = 0; this.speed = 1; this.paused = false; this.over = false; this.won = false;
    this.shake = 0; this.flash = 0; this.reviveUsed = false; this.globalBuffT = 0; this.globalBuffX = 0;
    this.boss = null; this.buffT = 0; this.lightningT = 3; this.leakedThisGame = 0;
    this.session = this.freshSession();
    this.weather = 'clear'; this.rollWeather();
    this.zones = [];                  // persistent area effects: black holes, fire pools (see docs/ARCHITECTURE.md)
    this.fx = [];                     // one-shot visual events for the renderer (see docs/ARCHITECTURE.md)
    this.blockers = [];               // scenery that blocks tower placement
    this.decor = layoutDecor(this);   // deterministic scenery layout (also fills blockers)
    if (this.sandbox) { this.cash = 1e9; this.lives = 1e9; if (cfg.coop) this.cash2 = 1e9; } // a sandbox may be co-op (online friends: player 2 = cash2)
  }

  freshSession() { return { pops: 0, cashEarned: 0, behemoths: 0, bosses: 0, abyssKills: 0, abilitiesUsed: 0, towersPlaced: 0, upgrades: 0, tier5: 0, fusions: 0, goldens: 0, shinies: 0, ducks: 0, waves: 0, gems: 0, xp: 0, perfectWaves: 0, bestStreak: 0, siegeBuilt: 0, paragons: 0, paragonBest: 0, summons: 0, built: {}, res: { gel: 0, crystal: 0, ember: 0, star: 0, candy: 0 }, mastery: {} }; }
  /** Ids for towers, slimes and summons, counted per game so two machines replaying the same commands agree (lockstep). */
  uid() { return ++this._uid; }
  emit(type, data) { this.hooks.onEvent?.(type, data); }

  // ═════════════════════════ MAIN LOOP ═════════════════════════
  /** Advance by real elapsed time; runs fixed steps. */
  tick(realDt) {
    if (this.paused || this.over) return;
    const steps = Math.min(12, Math.round((realDt / STEP) * this.speed)) || (this.speed > 0 ? 1 : 0);
    for (let i = 0; i < steps && !this.over; i++) this.step(STEP);
  }

  step(dt) {
    this.time += dt;
    // spawning
    if (this.waveActive) {
      this.spawnT += dt;
      while (this.queue.length && this.queue[this.queue.length - 1].t <= this.spawnT) {
        const q = this.queue.pop(); this.spawnEnemy(q.type, q.pi, 0, q.flags.boss ? { ...q.flags, bossWave: this.wave } : q.flags);
      }
    }
    this.updateEnemies(dt);
    this.buildGrid();
    this.buffT -= dt; if (this.buffT <= 0) { this.buffT = 0.5; this.refreshAll(); }
    if (this.globalBuffT > 0) { this.globalBuffT -= dt; if (this.globalBuffT <= 0) this.refreshAll(); }
    for (const t of this.towers) this.updateTower(t, dt);
    this.updateProjectiles(dt);
    this.updateShells(dt);
    this.updateTraps(dt);
    this.updateMinions(dt);
    this.updateSummons(dt);
    this.updateDelayed(dt);
    this.updateWeather(dt);
    // cleanup
    if (this.enemies.some((e) => e.dead)) this.enemies = this.enemies.filter((e) => !e.dead);
    for (let i = this.beams.length - 1; i >= 0; i--) if ((this.beams[i].life -= dt) <= 0) this.beams.splice(i, 1);
    for (let i = this.rings.length - 1; i >= 0; i--) { const r = this.rings[i]; r.life -= dt; r.r += (r.max - r.r) * Math.min(1, dt * 10); if (r.life <= 0) this.rings.splice(i, 1); }
    this.particles.update(dt);
    if (this.fx.length > 400) this.fx.splice(0, this.fx.length - 400); // nobody is drawing (headless) — don't leak
    this.shake = Math.max(0, this.shake - dt * 30); this.flash = Math.max(0, this.flash - dt * 2);
    // wave end
    if (this.waveActive && !this.queue.length && !this.enemies.length) this.finishWave();
  }
}

mixin(Game, TowerManager, UpgradeManager, AttackSystem, EnemyManager, CombatSystem, WaveManager, EconomyManager, AbilitySystem, WeatherSystem, CheckpointSystem, SunTempleSystem, ParagonSystem, SummonSystem, CommandSystem);

export { FUSION_PATH, TIER_INFO, RESEARCH, applyMods, computeGlobals };
