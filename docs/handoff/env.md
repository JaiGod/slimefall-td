# Handoff — env agent (world, lighting, weather, post)

Status: IN PROGRESS (this file is updated as pieces land).

## Runtime files (add to `www/sw.js` cache list)
- `www/src/game/render3d/env.js` — EnvLayer (orchestrates everything below)
- `www/src/game/render3d/env/*.js` — themes, ground painter, terrain, props, gates, weather
- `www/src/game/render3d/post.js` — bloom + output pass
- `www/assets/models/props/*.glb` — scenery props (listed in manifest.json by `node tools/gen-manifest.mjs`)

## Requests for other owners
(none yet)
