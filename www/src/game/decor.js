/**
 * decor.js — deterministic scenery layout for a map (trees, rocks, ruins…).
 *
 * Pure logic (no DOM) so the headless simulator, the 2D renderer and the 3D
 * renderer all agree on where scenery stands. Large pieces block tower placement.
 *
 * Returns [{ x, y, size, big, emoji, kind, rot, scale }] and fills game.blockers.
 *   kind — index into the theme's `deco` list (renderers map it to a sprite or a 3D prop)
 */
import { W, H, PATH_W } from '../config.js';
import { THEMES } from '../data/maps.js';
import { mulberry32, hashStr, dist2 } from '../util.js';

export function layoutDecor(game) {
  const th = THEMES[game.map.theme], rng = mulberry32(hashStr('decor:' + game.map.id));
  const out = [], n = Math.floor(26 * (game.map.blockers || 1));
  game.blockers.length = 0;
  for (let i = 0, tries = 0; i < n && tries < 600; tries++) {
    const x = 20 + rng() * (W - 40), y = 20 + rng() * (H - 40);
    if (game.paths.some((p) => p.distTo2(x, y) < (PATH_W + 18) ** 2)) continue;
    if (game.blockers.some((b) => dist2(b.x, b.y, x, y) < 50 ** 2)) continue;
    if (out.some((d) => dist2(d.x, d.y, x, y) < 26 ** 2)) continue;
    const big = rng() < 0.35, size = big ? 38 : 22, kind = Math.floor(rng() * th.deco.length);
    out.push({ x, y, size, big, kind, emoji: th.deco[kind], rot: rng() * Math.PI * 2, scale: 0.85 + rng() * 0.3 });
    if (big) game.blockers.push({ x, y, r: size * 0.42 });
    i++;
  }
  return out;
}
