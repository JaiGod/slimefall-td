# Handoff — title (title screen / attract mode)

## What exists now
* `www/src/ui/titlescene.js` — live 3D battle behind the title (`mountTitleScene(app, host)`), the slime wordmark (`wordmark()`, `dripWordmark()`), and test helpers (`titleSceneInfo()`, `titleSceneSeek(sec)`, `attractGame(gfx)`, `stepAttract(game, dt)` — the last two are DOM-free and run in Node).
* `www/css/title.css` — all title styles (`.tt-*`). Linked from `www/index.html` after `game.css`.
* `www/assets/title/backdrop.jpg` (170 KB) — still frame of the attract battle: the poster while models load, and the whole backdrop in Classic 2D / without WebGL2.
* `Renderer3D.setCinematic(opts | null)` in `render3d/index.js` — cinematic camera; `null` restores the gameplay camera exactly. The gameplay path is unchanged when it is off.

## Requests
1. **integrator — `www/sw.js`**: add to the offline cache list: `./css/title.css`, `./src/ui/titlescene.js`, `./assets/title/backdrop.jpg`.
2. **qa-docs — `www/css/style.css`**: the old "title" block (`.logo*`, `.menu-main`, `.menu-btn*`, `.mb-*`, `.menu-icons`, `.icon-btn*`, `.foot`, and the `.title`/`.title-top` rules) is dead now; `.season` and `.btn.daily` are still used. Safe to delete; `title.css` overrides what remains.
3. **qa-docs — Playwright scripts**: the title's buttons are now `.tt-cta` (primary), `.tt-mode` (modes), `.tt-link` (dock). `data-act="login"` / `"settings"` are unchanged and "Campaign" is still an exact visible text (`getByText('Campaign', { exact: true })`). With a checkpoint the primary button reads "Continue" and Campaign is the first entry of the mode list. Under software WebGL allow long action timeouts on the title (a frame can take > 1 s).
4. **integrator — `www/src/game/renderer.js`**: `hasWebGL2()` probes with a throw-away canvas and never releases that context, so one extra live WebGL context exists for the whole session (seen as a detached canvas in my context count). Suggest `gl.getExtension('WEBGL_lose_context')?.loseContext()` after the probe.
5. **polish (fx) — Meteor Storm**: the Arcane Mk V ability stacks impact lights until the whole frame goes orange-red for a few tenths of a second (seen from the cinematic camera; likely the same in play). I left that ability out of the attract rotation for this reason. Worth capping the summed flash-light intensity.
6. **polish (enemies/fx) — optional**: slimes under continuous fire stay near-white from the hit flash; the attract mode shortens `e.hitT` to one frame to keep their colours. A shorter or weaker flash for rapid repeated hits would help in play too.

## Notes for whoever touches this later
* The attract battle is directed, not balanced: every slime gets a huge HP pool and a "mark" (fraction of the road where it becomes killable); towers' real hits do the killing. See the `Staging` comment in `titlescene.js`. No sound hooks are passed to that `Game`, and it uses its own `defaultProfile()`, so nothing reaches the player's save.
* The scene frees itself (MutationObserver on `.screen`) when the title is replaced or a game starts; `title(app)` only calls `mountTitleScene` and never needs to dispose anything.
