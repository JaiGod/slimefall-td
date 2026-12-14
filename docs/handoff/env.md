# Handoff — env agent (world, lighting, weather, post)

Status: complete for all 16 themes; open items listed at the bottom.

## Runtime files (add to the `www/sw.js` cache list)
- `www/src/game/render3d/env.js` — EnvLayer: orchestration, lights, sky bake, weather blend
- `www/src/game/render3d/env/themes.js` — per-theme art direction (lights, terrain, emoji → prop map, dressing, motes)
- `www/src/game/render3d/env/ground.js` — 2× field painter (roads on `game.paths`), tile, emissive + bump layers
- `www/src/game/render3d/env/terrain.js` — terrain ring, haze, road aprons, water/lava/bog plane, cloud sea / nebula, backdrop
- `www/src/game/render3d/env/props.js` — GLB → baked instanced props at `game.decor`, outside dressing, portals, gates
- `www/src/game/render3d/env/weather.js` — GPU particle field (rain/snow/motes), fog bank, cloud shadows
- `www/src/game/render3d/env/layout.js` — portal / gate / road-exit positions
- `www/src/game/render3d/env/util.js` — noise + colour helpers
- `www/src/game/render3d/post.js` — bloom + OutputPass (vignette, heat shimmer); returns null when `ctx.low`
- `www/assets/models/props/*.glb` — 72 files, 2.2 MB total (built by `python3 tools/blender/props.py`, ~6 s; then `node tools/gen-manifest.mjs`)

Measured (no post, env only, shadows on): 21–28 draw calls, 60–100k triangles including the shadow pass.

## Shared state: `ctx.env` (set by EnvLayer, read-only for other layers)
- `portals`, `gates` — `[{ x, y, a, d, pi, face }]` logical position, travel direction, path distance
- `clip` — per path `{ d0, d1 }`: path distance of the portal and of the gate
- `heightAt(x, z)` — terrain height outside the field (0 inside)
- `wx` — `{ rain, snow, fog, storm, heat }` eased 0..1 weather blend
- `grade` — `{ dim, heat }` used by post.js

## Props (file → what → themes; "dress" = only used outside the field)
| GLB | What it is | Themes |
|---|---|---|
| tree_oak, tree_autumn, tree_maple, tree_swamp | round-crowned broadleaf in four palettes | meadow, ruins / autumn / autumn / swamp (dress) |
| tree_pine, tree_pine_snow | spruce, plain and snow-laden | meadow / tundra |
| tree_dead | bare tree with an orb web (🕸️) | spooky |
| palm | coconut palm | desert, beach |
| bush, bush_autumn | shrub clumps | dress: meadow, beach, ruins / autumn |
| flowers_daisy, flowers_tulip | flower clumps (🌼 🌷) | meadow |
| fern, reeds, lotus | fern (🌿), cattails (dress), lotus on pads (🪷) | swamp, ruins |
| mushroom_red, mushroom_glow | toadstools, plain and bioluminescent (🍄) | autumn, swamp / cave |
| cactus, bones, mesa | saguaro (🌵), carcass (🦴), butte (dress) | desert |
| leaf_pile, log_pile | raked leaves (🍂), cordwood (🪵) | autumn |
| rock, rock_sand, rock_dark, rock_basalt, rock_snow | boulder group in five palettes (🪨) | meadow, ruins, sky / desert, beach / cave, crystal, abyss, spooky / volcano / tundra |
| stalagmite | stalagmite group (cave 🪨) | cave, crystal |
| ice_block, ice_shards, snowman | 🧊 ❄️ ⛄ | tundra |
| shell, crab, parasol | 🐚 🦀 ⛱️ | beach |
| candles, skull | 🕯️ 💀 | cave, abyss / volcano, abyss |
| crystal_cluster, crystal_orb, crystal_geode | 💎 (tinted per instance), 🔮, ✨ | cave, crystal |
| lava_vent, fire_pit | 🌋 spatter cone, 🔥 fire ring | volcano |
| cloud_puff, balloon, wing_statue, star_shard | ☁️ 🎈 🪽 ⭐ | sky |
| lollipop, candy_wrapped, cupcake, donut, gumdrop | 🍭 🍬 🧁 🍩 + dress | candy |
| frog | frog on a lily pad (🐸) | swamp |
| ruin_columns, statue_head | 🏛️ 🗿 | ruins |
| neon_pylon, neon_cube, neon_spark, neon_block | 💠 🔷 ✨ + skyline monolith (dress) | neon |
| void_orb, eye_idol | 🌑 👁️ | abyss |
| mug, paperclip, pencil, books, mouse, sticky_note, mug_gate | ☕ 📎 ✏️ 📚 🖱️ + dress; the desk's exit "gate" is a mug on its side | desk |
| pumpkin, ghost, bat_post, gravestone | 🎃 👻 🦇 🪦 | spooky |
| portal, gate | spawn arch (membrane drawn in a shader), gatehouse with waving banners | all |

## Requests for other owners
1. **enemies** (`render3d/enemies.js`): slimes spawn 40 units off-field and leak 40 units past it, so on wide screens they are visible
   walking up behind the portal and out of the back of the gate. Please hide or scale-in a slime while
   `e.d < ctx.env.clip[e.pi].d0` and scale-out once `e.d > ctx.env.clip[e.pi].d1` (guard for `ctx.env` being null; flying lanes excepted).
2. **all render layers**: please do not set `scene.fog` or rely on `scene.background`. three applies them after tone mapping
   on the canvas path but before it in the post chain, so they change colour between `3d` and `3d-low`. The world's haze is done in the env materials.
3. **fx**: bloom threshold is 1.25 (linear, before tone mapping), strength 0.42. Anything meant to glow needs colour > 1.25
   (e.g. `MeshBasicMaterial` colour × 2–4); ordinary lit surfaces will not bloom.
4. **integrator**: `tools/blender/props.py` uses its own prop colour table (`PC`) because sfkit's `PALETTE` has no foliage / candy / neon
   colours; nothing in sfkit needed changing. Add the files above to `sw.js`.

## Known gaps
- Outside-the-field dressing casts real shadows only inside the sun's shadow frustum (field + 64 units); beyond that props have no shadow.
- Heat-wave look (warm light + shimmer in the output pass) is implemented but was not screenshot-verified; rain, storm, snow and fog were.
- The December season forces snow on many maps in the harness, so several "clear" checks were made by forcing `game.weather` in `--eval`.
- Not checked by screenshot: maps `brook, twins, ring, labyrinth, bridge, gate` (their themes were checked on other maps). `gate` merges three path ends into one gatehouse — worth a look.
- Wind sway / hover are vertex-shader displacements; the shadow pass uses the undisplaced mesh (difference is under 2 units).
