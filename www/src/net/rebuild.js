/**
 * net/rebuild.js — the resync primitive: replace a live game's state with a checkpoint, in place.
 *
 * The HUD, the renderer and Walk mode all hold a reference to the Game object, so it must stay the same object.
 * We build a *fresh* Game from the checkpoint's cfg, `restore()` the checkpoint into it, reseed its RNG from
 * (seed, step) and then move every own property of the fresh game onto the live one — except the things that
 * belong to the page (hooks, the cosmetic particle system, the fx queue the renderer drains). Every peer does this
 * at the same lockstep step from the same checkpoint, so every peer ends up bit-identical. Slimes, shots and zones
 * on the field are not part of a checkpoint (CheckpointSystem) and are cleared — the UI says so.
 */
import { mulberry32, hashStr } from '../util.js';

// page-owned things that survive a rebuild (integrate.js shadows included)
const KEEP = new Set(['hooks', 'particles', 'fx', 'profile', 'dmgBank', 'recorded', 'cmdRouter', 'tick', 'spawnEnemy']);

/** A checkpoint for resync: the regular serialize() plus the shared clock. */
export function takeCheckpoint(game) {
  const cp = game.serialize();
  // serialize() shares live arrays (tower tiers): a JSON copy freezes it, bit-identical to what the guest receives
  return JSON.parse(JSON.stringify({ ...cp, net: { speed: game.speed, paused: game.paused, autoStart: !!game.autoStart, time: game.time } }));
}

export function rebuildGame(live, cp, step, GameClass, simProfile) {
  cp = JSON.parse(JSON.stringify(cp));                         // restore() keeps references into its input
  const fresh = new GameClass(cp.cfg, simProfile ?? live.profile, {});
  fresh.restore(cp);
  fresh.rng = mulberry32(hashStr(`${fresh.seed}:${step}`));
  if (cp.net) { fresh.speed = cp.net.speed; fresh.paused = cp.net.paused; fresh.autoStart = cp.net.autoStart; fresh.time = cp.net.time; }
  for (const k of Object.keys(live)) if (!KEEP.has(k) && !Object.hasOwn(fresh, k)) delete live[k];
  for (const k of Object.keys(fresh)) if (!KEEP.has(k)) live[k] = fresh[k];
  live.fx.length = 0;
  return live;
}

/**
 * At the start of an online match: the App built the game with the player's own profile (research, relics,
 * prestige); swap in the state of a game built from the shared neutral profile, so every peer starts identical.
 */
export function adoptFresh(live, GameClass, cfg, simProfile) {
  const fresh = new GameClass(cfg, simProfile, {});
  for (const k of Object.keys(live)) if (!KEEP.has(k) && !Object.hasOwn(fresh, k)) delete live[k];
  for (const k of Object.keys(fresh)) if (!KEEP.has(k) || k === 'profile') live[k] = fresh[k];
  live.fx.length = 0;
  return live;
}
