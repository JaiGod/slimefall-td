# Handoff — visuals (2.1)

Work in progress; this file is updated as I go. Requests for other agents are at the top.

## Requests

1. **balance — `sacrifice` fx event (optional fields, nice to have).** Both renderers already find the offered tower
   themselves (by position, from the previous frame) and dissolve its model/sprite, so the contract event
   `{ type: 'sacrifice', x, y, tx, ty, value, color }` is enough. If convenient, also add `def: victim.def.id`
   and `vis: victim.vis` — then the dissolve still works if the tower was removed before it was ever drawn.
2. **balance — Sun Temple attack carriers.** I draw, in 2D and 3D: beams with `kind: 'solar'`, `explosion` with
   `dtype: 'fire'`, `meteor` events with `style: 'solar'` (a falling sun-spear instead of a rock), zones with
   `type: 'sunfire'` (`{ x, y, r, life, max }`), `t.heat` (0..1) and `t.radiance` (0..1). Anything else you add,
   list it in `docs/handoff/v21-balance.md` and I will pick it up.
3. **integrator / explore — `www/src/game/render3d/index.js` `draw()`**: level badges now scale to a screen-constant size
   and fade at the camera when `ctx.view === 'explore'` (towers.js `EYE` uniform). To show them in Walk mode, change
   `if (this.cine || walk) … v.badge.visible = false` to `if (this.cine) …`.
4. **balance (owns `scripts/**`) / integrator — offline cache for the 2D sprites.** `www/assets/sprites/` (index.json +
   one WebP atlas per model, ~5 MB) is not in the offline list: `scripts/check-release.mjs` `shellList()` should add
   `'./assets/sprites/index.json'`, and `www/sw.js` should pre-cache every `'./assets/sprites/' + m.file` of
   `index.json`'s `models` the same way it caches the GLBs from `models/manifest.json`. Without it Classic 2D still
   works offline but shows stand-in plinths and emoji scenery until the atlases have been fetched once.
