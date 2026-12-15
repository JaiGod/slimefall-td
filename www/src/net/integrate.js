/**
 * net/integrate.js — attach an online session to the running App, and detach it again.
 *
 * Everything is done with *instance-level* shadows (an own property on the app / hud / game object that hides the
 * class method) and the game's own `cmdRouter` seam, so no other module has to change for online play to work, and
 * `detach()` restores the originals by deleting the shadows. The cleaner, permanent hooks that make these shadows
 * unnecessary are listed in docs/handoff/v22-net.md; when the App implements them, each shadow below notices and
 * steps aside.
 *
 *   game.cmdRouter            every HUD / panel / Walk-mode action becomes a lockstep command
 *   game.tick                 the App's frame loop drives the lockstep instead of the free-running sim
 *   game.spawnEnemy           the "quack" easter egg (a direct sim call) becomes the `duck` command
 *   hud.cycleSpeed            speed is a shared command
 *   hud.pauseMenu             the menu opens without pausing the shared game (and never on a hidden tab)
 *   app.restart / quitGame    no local restart online; quitting leaves the match
 */
import { Game } from '../game/game.js';
import { TOWER_MAP } from '../data/towers.js';
import { HERO_MAP } from '../data/heroes.js';
import { toast } from '../ui/dom.js';
import { fromGame, allowed, refOf } from './commands.js';
import { adoptFresh } from './rebuild.js';

const REASON = { 'not-owner': (s) => `That tower is ${s.partnerName}'s.`, perm: () => 'The host keeps that control.', 'no-tower': () => 'That tower is gone.', over: () => 'The game is over.' };

/** Called by session.buildGame() right after app.startGame() made the game, HUD and renderer. */
export function attach(session) {
  const app = session.app, game = app.game, hud = app.hud;
  // the game must be built from the shared neutral profile; if the App ignored opts.simProfile, adopt one now
  if (game.profile !== session.sim) adoptFresh(game, Game, game.cfg, session.sim);
  game.autoStart = false;

  game.cmdRouter = (type, args) => route(session, type, args);
  game.tick = () => session.tick();
  const spawn = Game.prototype.spawnEnemy;
  game.spawnEnemy = function (type, ...rest) {
    if (type === 'duck' && !session.ls?.inSim) { session.issue('duck', {}); return null; }
    return spawn.call(this, type, ...rest);
  };

  if (hud) {
    hud.cycleSpeed = () => { const max = game.sandbox ? 5 : 3, v = game.speed >= max ? 1 : game.speed + 1; session.issue('speed', { v }); };
    hud.pauseMenu = () => { if (typeof document !== 'undefined' && document.hidden) return; session.menuPause = true; Object.getPrototypeOf(hud).pauseMenu.call(hud); };
  }
  app.restart = () => toast('Restart is not available online. Leave the match first.', 'bad');
  app.quitGame = () => { session.leave(); delete app.quitGame; delete app.restart; app.quitGame(); };
  session.attached = { app, game, hud };
}

export function detach(session) {
  const a = session.attached; if (!a) return;
  session.attached = null;
  for (const k of ['cmdRouter', 'tick', 'spawnEnemy']) delete a.game[k];
  if (a.hud) { delete a.hud.cycleSpeed; delete a.hud.pauseMenu; }
  if (a.app.restart !== Object.getPrototypeOf(a.app).restart) delete a.app.restart;
  if (a.app.quitGame !== Object.getPrototypeOf(a.app).quitGame) delete a.app.quitGame;
}

/**
 * game.cmd(type, args) online. Returns what the HUD expects from a successful action — a placeholder tower for a
 * placement, `true`, a count — when the command was queued, or a falsy value (and a short reason toast) when it
 * cannot succeed. The real effect arrives one input delay later, on every screen at the same step.
 */
export function route(session, type, args = {}) {
  const game = session.game;
  if (session.ls?.inSim) return game.exec(type, args);           // a command issued by the sim itself (never expected)
  // the pause menu's own pause/unpause: online the menu opens without pausing the shared game (shared pause is in the chip)
  if (type === 'pause' && session.menuPause) { if (!args.v) session.menuPause = false; return true; }
  const w = fromGame(game, type, args);
  if (!w) return false;
  const [wt, wa] = w, why = allowed(game, session.me, wt, wa, session.perms, 0);
  if (why && !session.solo) { const f = REASON[why]; if (f) toast(f(session), 'bad'); return false; }
  // cheap local pre-checks so the HUD's own error messages ("Can't build there", "Not enough cash") still work
  if (wt === 'place' && (!game.canPlace(wa.x, wa.y) || !TOWER_MAP[wa.id])) return null;
  if (wt === 'hero' && (!game.canPlace(wa.x, wa.y) || !HERO_MAP[wa.id] || game.towers.some((t) => t.hero))) return null;
  if (wt === 'upgrade') { const t = game.towers.find((x) => x.id === args.tower), info = t && game.upgradeInfo(t, wa.path); if (!info || info.maxed || info.locked || (!game.sandbox && game.walletOf?.(t.owner || 0) < info.cost)) return false; }
  if (session.issue(wt, wa) < 0) return false;
  switch (wt) {
    case 'place': return { pending: true, def: TOWER_MAP[wa.id], hero: null, x: wa.x, y: wa.y, ref: [wa.x, wa.y] };
    case 'hero': return { pending: true, def: { id: 'hero:' + wa.id }, hero: HERO_MAP[wa.id], x: wa.x, y: wa.y };
    case 'fuse': return null;                                     // the fused tower does not exist yet: nothing to select
    case 'offer': return wa.v.length;
    default: return true;
  }
}

export { refOf };
