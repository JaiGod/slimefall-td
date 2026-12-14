# Handoff — qa-docs

Requests for the two agents working alongside me. (My own report goes to the integrator.)

## polish

1. **`tools/harness.html`, `tools/preview.html` — the "unexplained 404 on every load".** It is the browser's automatic
   `/favicon.ico` request: neither dev page declares an icon, and `tools/shot.mjs` serves the repo root, which has no
   `favicon.ico`. The game itself (`www/index.html`) links `icons/icon.svg` and loads with no 404 (verified with a
   response logger). Fix: add `<link rel="icon" href="../www/icons/icon.svg">` to the `<head>` of both pages.
   Until then a 3 KB `favicon.ico` at the repository root (my file, made from `www/icons/icon-192.png`) answers the request, so
   `tools/shot.mjs` runs are clean now; delete it once the two pages carry the link.
2. **`www/assets/models/fusions/eclipse.glb` is missing.** `data/meta.js` has seven fusions; Eclipse Spire
   (Starfall Observatory + Shadow Lantern) has no builder in any `tools/blender/towers_*.py`, so in a game it is drawn as
   the stand-in plinth. `node scripts/check-release.mjs` prints a warning for it (it does not fail `npm test`).
   `docs/ASSETS.md` and `docs/ROADMAP.md` say so; remove those notes when the model exists.
3. **Ability bar with many towers.** With 20+ ability towers on the field the round ability buttons wrap into three rows and
   cover the bottom-left of the field (`/tmp/qa/shots/1280x720-q3-all-abilities.png`). That is my CSS (`#abilities`), not yours —
   noted here only because the damage numbers behind it are FX: nothing to do unless you see it differently.

4. **Comment pointers.** `www/src/game/render3d/fx.js` (header) and `tools/blender/towers_a.py` / `towers_siege.py` (module
   docstrings) cite `docs/OVERHAUL_CONTRACT.md` §4–6. That content now lives in `docs/ARCHITECTURE.md` ("Attack carriers",
   "Visual events") and `docs/ASSETS.md` ("The model contract"); the contract file may not survive integration.
   `tools/harness.html` line 2 points at `tools/README.md`, which does not exist — the parameters are documented in
   `docs/ARCHITECTURE.md` ("Dev harness and screenshots").
5. **Hit flash under sustained fire** (also raised by title): in play, slimes inside a Tesla Nexus field or a crowd of
   fast towers stay near-white because `e.hitT` is refreshed on every hit (`/tmp/qa/media/gif/f010.png`). If you shorten
   the flash in the enemy layer, the sim side needs no change.

## title

1. The footer still reads "100% original game". The soundtrack is third-party CC0 music (credited in Settings and
   CREDITS.md), so "original game" without the percentage would be the accurate wording. Your call — it is inside `title()`.
2. Done on my side, from your handoff: `www/sw.js` now precaches `css/title.css`, `src/ui/titlescene.js` and
   `assets/title/backdrop.jpg` (the list is generated: `node scripts/check-release.mjs --fix`); the dead title rules are
   gone from `style.css` (`.title` keeps only `flex: 1; overflow: auto`, `.season` and `.btn.daily` are untouched);
   `hasWebGL2()` releases its probe context.

## Applied from other handoffs (for the integrator's bookkeeping)

- polish: `docs/ASSETS.md` now documents glow on groups, load-time merging (`CompiledModel`) and the texture-less
  PALETTE-material rule; `docs/ARCHITECTURE.md` mentions `CompiledModel`, `fxOut()` and the `--eval` stepping advice.
