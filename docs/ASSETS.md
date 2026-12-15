# 🧱 3D assets

Every tower, hero, fusion and piece of scenery in Slimefall is a **Blender model built by a Python script** and
shipped as a small GLB. Nothing is hand-edited in the Blender UI, so the whole art set can be rebuilt, restyled
or extended from the command line. Slimes are the one exception: they are built in code
(`www/src/game/render3d/enemies/`), because a thousand instanced jelly drops with a shared gel shader are not a job for GLB files.

```
tools/blender/sfkit.py          the model kit: shape helpers, the shared material palette, tagging, GLB export
tools/blender/towers_a.py       Primary + Elemental towers, fusions steam / stormlens / siege
tools/blender/towers_b.py       Gust Windmill … Bladewheel, fusions plague / factory / lance, heroes mossa / vex / ladle
tools/blender/towers_c.py       Traps, Support and Summoner towers, heroes nova / pyra / gearhart
tools/blender/towers_siege.py   the five siege towers
tools/blender/towers_sun.py     the Sun God Temple (siege, 2.1) and its sibling the Crimson Sanctum (2.2)
tools/blender/towers_watcher.py the Watcher Spire (summoner, 2.2) and the Watcher it calls (summons/watcher.glb)
tools/blender/paragon.py        the level-6 (Paragon) parts of the thirty roster towers, applied at export (2.2)
tools/blender/rework22.py       2.2 rework of the weakest level steps (beetle, tesla, rail, mole, bastion, void, mushroom, orrery, bard), applied at export before paragon.py
tools/blender/props.py          scenery (72 props: trees, rocks, crystals, portal, gate …)
tools/blender/towers_example.py a complete worked example to copy from
tools/build-models.sh           runs every script, compresses, refreshes the manifest
tools/optimize-models.mjs       weld + quantize + meshopt compression (about 60% smaller)
tools/gen-manifest.mjs          writes www/assets/models/manifest.json (the loader only fetches listed files)
tools/preview.html              a model at levels 1–5 side by side, under the game's lights and camera
tools/harness.html              a bot-played game at any wave, for looking at models in context
tools/shot.mjs                  headless screenshot of either page (software WebGL, no GPU needed)
tools/bake-sprites.mjs (+ .html) renders every model into the Classic 2D sprite atlases (www/assets/sprites/)
```

## Rebuilding

```bash
pip install bpy              # Blender as a Python module (4.2+ / 5.x); no Blender install needed
npm install                  # gltf-transform + meshoptimizer for the compression step
bash tools/build-models.sh   # every model → compress → manifest   (a few minutes)

python3 tools/blender/towers_a.py thorn crab     # or rebuild just some ids …
node tools/optimize-models.mjs towers/thorn.glb towers/crab.glb
node tools/gen-manifest.mjs                      # … and always refresh the manifest afterwards
node tools/bake-sprites.mjs thorn crab           # … and re-bake their Classic 2D sprites
npm test                                         # the release check fails if a tower or hero has no model
```

Look at what you built before you commit it:

```bash
node tools/shot.mjs "tools/preview.html?id=thorn" /tmp/thorn.png --size 1600x560           # levels 1–5 at the game camera
node tools/shot.mjs "tools/preview.html?id=thorn&view=front&levels=1,5" /tmp/thorn_f.png   # low angle, two levels
node tools/shot.mjs "tools/preview.html?id=fusion:steam" /tmp/steam.png                    # fusions: fusion:<id>, heroes: hero:<id>
node tools/shot.mjs "tools/preview.html?id=thorn" /tmp/t.png --eval "window.__info"        # height and triangle counts per level
node tools/shot.mjs "tools/harness.html?map=sprout&wave=14&place=thorn:5-0-0@300x250" /tmp/in_game.png
```

`preview.html` parameters: `id=a,b,c` (several rows; three ids per shot is the practical limit in software GL),
`levels=1,5`, `view=game|front|top|<degrees>`, `yaw=<degrees>`, `recoil=1`, `aim=0`, `bg=`, `ground=`.
`harness.html` parameters are listed in [ARCHITECTURE.md](ARCHITECTURE.md#-dev-harness-and-screenshots).

## The model contract

What the renderer (`www/src/game/render3d/towers.js`) expects from a tower GLB. `sfkit.py` enforces most of it.

**Space and size**
- Metres, **Z up**, standing on z = 0, centred on the origin. The game scales models by `M = 22` world units per metre.
- Ground footprint inside a 1.0 m radius (a tower's build footprint is 20 logical px). Parts above 1 m may overhang to 1.35 m.
- Level 1 is about 1.8–2.6 m tall; level 5 up to about 3.8 m. The camera is fixed (FOV 20°, 56° down, from the south), so a
  tower is only 45–90 screen pixels tall: **silhouette and colour blocking matter far more than fine detail, and height sells power.**

**Aiming**
- The model **aims along +X**. Everything that turns to face the target hangs under the node named `turret`
  (`m.make_turret(z)`); the rest hangs under `base`.
- Towers that do not aim (auras, pulses, farms, supports, traps, summoners, radial shooters) have no turret and get idle motion instead.
- Optional empties named `muzzle`, `muzzle2`, … mark where shots leave (`grp('muzzle', parent, loc=…)`); they may be
  level-gated like any part. Without one, shots leave from 80% of the model's height.

**Level evolution** — every model contains all five levels; parts carry custom properties that switch them:

| Tag | On | Meaning |
|---|---|---|
| `lv_min`, `lv_max` | part or group | visible only while `lv_min ≤ level ≤ lv_max` (inclusive, 1–6; 6 = Paragon) |
| `spin`, `spin_axis` | part or group | continuous rotation in rad/s about the local axis (`'Z'` = up by default) |
| `bob`, `bob_speed` | part or group | vertical float, metres |
| `recoil` | barrels, arms, strikers | kick-back distance in metres along the turret's −X when the tower fires (`t.recoil`) |
| `glow` | emissive working parts (a mesh, or a group: everything inside glows) | flares when the tower fires and follows `t.heat` (Inferno's ramp, Bastion's charge) |
| `pulse` | part or group | idle scale breathing, as a fraction (0.06 = 6%) |

**All five levels must look clearly different from the game camera.** Add or swap big masses (a second barrel, a
taller spire, a crown of crystals, armour plating, banners), not trim. Level 1 is modest but complete; level 5 is the
ultimate version of the same machine.

What "level" means in the game (`t.vis`, set in `systems/towers.js`):

| Tower kind | Visual level |
|---|---|
| Roster tower (3 paths × 5 tiers) | from its highest path tier: tier 0–1 → L1, tier 2 → L2, tier 3 → L3, tier 4 → L4, tier 5 → L5 |
| Siege tower (one track) | its Mark: Mk I → L1 … Mk V → L5 |
| Hero (levels 1–20) | 1 + ⌊level / 5⌋: 1–4 → L1, 5–9 → L2, 10–14 → L3, 15–19 → L4, 20 → L5 |
| Fusion | 3 + Ascension upgrades bought: L3, L4, L5 (levels 1–2 are never shown) |

**Materials** — only from `PALETTE` in `sfkit.py` (2.2 added `crystal_gaze` / `glow_gaze`, the Watcher's aquamarine, and `crimson` / `crimson_dark` for the Sanctum) (masonry, timber, cloth, metals, crystal, a few strongly emissive
`glow_*` entries), so every model shares one art direction. Three to five materials per tower with **one** accent or
emissive colour that says what the tower does; `glow_*` only on the working element. `props.py` has its own colour
table (`PC`) for foliage, candy and neon.

**Budget per model** — ≤ 6,000 triangles with everything visible, ≤ 30 mesh nodes after export (group static
parts with `grp()` so they merge), ≤ 400 KB before compression.

**How the game draws it.** At load every tower is *compiled* (`CompiledModel` in `render3d/towers.js`): the animated
nodes (root, `turret`, every `spin` / `bob` / `recoil` / `pulse` node) become bones, all geometry visible at a level
is merged into one skinned mesh, and each part's material is baked into vertex attributes. A tower is therefore
**one draw call** at any level, whatever its node count — triangles and the number of distinct level sets still cost
memory (about 0.3–0.7 MB per model and level on the field). Two consequences for model scripts:
- materials must stay **texture-less `PALETTE` materials** whose emission colour equals the base colour: the merge
  reads only colour, roughness, metalness and emission strength;
- a part that must animate on its own needs its own tagged node; untagged parts are free.

**No bare primitives.** A plain cylinder, cube or sphere standing in for a part is a failure. Use `lathe` profiles
with flares, lips and grooves; chamfered `box` / `prism` masonry; `stone_ring` foundations; `tube` pipes and braces;
`gear`, `plate`, `crystal`, `rivets`. Think about how the thing would actually be built and held up: foundations,
joints, braces, fasteners, a reason for every part.

**One art direction: storybook fantasy-engineering** — chunky, readable, slightly exaggerated proportions;
hand-built masonry and timber, forged iron and brass, glowing elemental cores.

| Category | Flavour |
|---|---|
| Primary | garden-militia timber and stone, some engines crewed by the garden's own creatures |
| Elemental | carved rune-stone and crystal |
| Precision | riveted steel and brass optics |
| Traps | iron-banded low engines |
| Support | marble and gold pavilions |
| Summoners | mossy shrines and workshops |
| Siege | dark basalt fortification with brass and one strong elemental core |

Siege identity colours, shared by models, effects and UI: Arcane `#a77bff`, Nexus `#fff27a` / `#5fd7ff`,
Inferno `#ff6a1f`, Bastion `#9aa3b0` steel with `#5fd7ff` rails, Void `#b14dff` on near-black. Each siege tower's
plinth has a different plan (octagon, hexagon, round hearth, star fort, triangle) so the five can be told apart from straight above.

### Things that bite
- **Merged static meshes.** On export, untagged meshes that share a parent are joined into one. `towers_a.py` and
  `towers_c.py` bake each static mesh's transform into its vertices first (`finish()`); without that the merged mesh
  inherits the first child's rotation and the runtime over-reports the model's height (the level badge floats).
- **Recoil is along the parent's X.** To make something strike *downwards* (golem fists, drum beaters), hang it
  under a parent whose X axis points down. Hawk Sniper's recoil is negative on purpose: the hawk lunges forward.
- **Thin skins** (flower petals) rely on double-sided materials.
- **One visible muzzle per level** unless you want shots to alternate between barrels.
- **Emission.** The scene is tone-mapped (ACES) and bloom only catches values above 1.25. The tower shader pushes the
  hue of emissive parts so fire stays orange and crystals violet, but it is still safer to carry the colour on a
  non-emissive neighbour (copper, coloured crystal) as well.
- **`tools/preview.html` shows day lighting only.** Night maps (cave, neon, abyss…) add a rim light in the game; check
  dark-themed towers with `tools/harness.html?map=cavern`.

## Paragons — level 6 (2.2)

A Paragon (`t.paragon` = degree 1–100, `t.vis = 6`) is the sixth form of a roster tower. Two layers make it:

1. **Model** — `tools/blender/paragon.py` adds `lv_min = 6` parts to each of the thirty roster models when it is
   exported (`sfkit.Model.export` calls `paragon.apply`), chosen per tower from its Paragon name in
   `www/src/data/paragons.js`: `twin` (the level-5 turret load-out rebuilt as a pair — pebble, beetle, crab, rail, mole),
   `pylons` (four corner pylons capped with the tower's element), `crown` (a spiked circlet and a glowing gem over the
   top), `orbit` (a turning ring of shards / planets / blades / lanterns / gears / mushroom caps), `wings`, `tendrils`,
   and on every Paragon a gold kerb (`dais`) round the footprint. Edit `RECIPES` to change one; rebuild with the tower's
   own script. A model with no level-6 parts simply shows level 5 at level 6 (`CompiledModel.has6`), so heroes,
   fusions and siege towers need nothing.
2. **Renderer apotheosis** (both views) — scaled ×1.12, a gilded edge light and a band of light climbing the model
   (tower shader `uPar`), a gold rune circle turning on the ground (wider with the degree), a halo over the crown,
   rising motes, and a winged gold plate with the degree (`◆47`) instead of the rank numeral. The ascension
   (`paragon` event) gathers light round the tower while the sacrificed towers' gold streams in, then fires a column of
   light, a crown of rings and a shockwave; `paragonsig`, `kind: 'paragon'` beams and `paragonpool` zones are drawn too.

## Summons — `www/assets/models/summons/<id>.glb`

`summons/watcher.glb` is the Watcher (key `summon:watcher`, `tools/preview.html?id=summon:watcher&lift=45&rot=-60`).
It is compiled like a tower, plus nodes named `rig_*` become bones the layer drives itself:
`rig_eye` (yaw + pitch towards the target), `rig_pupil` (scaled by the charge). Its idle motion is ordinary tags
(halo, hoops, tendrils `spin`; tendrils `pulse`). Drawn by `render3d/towers/summons.js`; Classic 2D paints it
(`render2d/summons.js`) because its eye turns in 3D.

## Adding a tower model
1. Add the tower to `www/src/data/towers.js` (its `id` is the file name).
2. Write `build_<id>()` in one of the `towers_*.py` scripts; the docstring is the design brief — what the machine is,
   how it works, and what each level adds and why. Register it in the script's build table.
3. `python3 tools/blender/<script>.py <id>` → `node tools/optimize-models.mjs towers/<id>.glb` → `node tools/gen-manifest.mjs`.
4. Check it with `tools/preview.html` at the game camera, then in a game with `tools/harness.html?place=<id>:5`.
5. `npm test`. Add a row to the table below.

## Every model

121 GLB files (plus the Walk-mode avatar): 36 towers, 7 fusions, 6 heroes and 72 props. The "what each level adds" columns are the builders' own
design briefs (the docstrings of `build_<id>()`); quoted names are the upgrades that the level stands for.

### Primary — `www/assets/models/towers/<id>.glb`

| id | Name | Script | L1 | L2 | L3 | L4 | L5 |
|---|---|---|---|---|---|---|---|
| `pebble` | Pebble Slinger | `towers_a.py` | light ash arm, rope sling, one pebble. Humble but complete | "Long Sling / Sharper Stones": iron straps at every joint, a mantlet (crew shield) on the front of the turntable, a heap of shot on the footing | "Flint Fury": heavier, longer iron-shod arm with a stone-filled counterweight crate; a shot crate | "Twin Pouch / Boulder Toss": twin arms for a double volley, swept side-shields, a brass windlass | "Pebble Monarch": obsidian shot, gilded trestle caps, a royal pennant and a slow crown of obsidian shards |
| `thorn` | Thorn Turret | `towers_a.py` | one ribbed barrel, an eight-dart hoop, a pink bud | "More Thorns / Long Thorns": two saguaro arms lift left and right, each tipped with its own spines | "Thorn Storm": the plant puts on a second, taller segment carrying a counter-turning upper hoop | "Blade Bramble": the lower darts are replaced by forged steel sickles; thorny bramble canes coil the planter | "Sunflare Core / Thorn Maelstrom": a great golden bloom opens around a blazing core, under a fast halo of thorns |
| `beetle` | Boomer Beetle | `towers_a.py` | one smooth shell disc on a light arm | "Spikier Shell": steel spikes round the disc, a brass sheath on the horn, spare shells stacked by the stump | "Glaive Shell": the disc becomes a three-bladed glaive, twice the span; a steel war-plate on the thorax | "Twin Glaives": the arm gains a crossbar carrying two glaives and a copper flywheel that winds them up | "Beetle Queen / Shell Tempest": the wing-cases open over shimmering wings, a gold crown and horn, and a third great glaive hovers overhead |
| `crab` | Cannon Crab | `towers_a.py` | a stubby pot-bombard | "Bigger / Heavy Bubbles": a longer, brass-banded gun and a glass suds tank plumbed into the breech | "Depth Charge": iron charge drums racked on the rear of the shell; spiked iron knuckles on both claws | "Bubble Barrage": twin barrels and a brass periscope ("Crab Scope") on a mast | "Kraken Shell / Leviathan Cannon": one enormous gilded bombard, a crown of pale coral spines on the shell and an admiral's pennant |
| `sap` | Sap Sprayer | `towers_a.py` | demijohn, riser and a short lance | "Splatter / Thick Sap": a copper filling hopper on the neck and a spare sap bucket on the crib | "Hose Mode": a copper pressure vessel behind the jar and a long braced lance | "Flood Sap": a second amber reservoir raised on an iron stand over the jar, twin lances | "Eternal Amber": the reservoir crystallises into a crown of glowing amber, gold hoops, orbiting sap beads |

### Elemental — `www/assets/models/towers/<id>.glb`

| id | Name | Script | L1 | L2 | L3 | L4 | L5 |
|---|---|---|---|---|---|---|---|
| `frost` | Frost Fern | `towers_a.py` | six arching fronds round a small heart crystal | "Chill Air / Wider Chill": a second, taller whorl of snow-white fronds; snow settles on the trough | "Ice Shards": the heart grows; six jagged shards break through at the corners of the trough | "Glacial Spire": the heart becomes a tall spire ringed by three hovering splinters | "Absolute Zero / Winter Monarch": a turning snowflake halo and a crown of shards above the spire |
| `ember` | Ember Shrine | `towers_a.py` | brazier of coals with a single tongue of flame | "Hotter Coals": a three-tongued blaze; two rune obelisks at the back corners channel heat into the altar | "Dragon Breath": a bronze dragon head is fitted over the pouring lip — the fireballs leave its jaws | "Inferno Shrine": four obelisks, each carrying its own flame; the blaze doubles in height | "Phoenix Altar": golden phoenix wings unfold from the brazier and a white-hot heart rides the flames |
| `tesla` | Tesla Totem | `towers_a.py` | two-head totem, coil, ball terminal with a horn | "Higher Voltage": a capacitor ring under the terminal and four earthing stakes round the foot | "Ball Lightning / Arc Network": copper thunderbird wings spread across the totem | "Thunder Totem": a second, wider ring and a lightning rod doubling the height of the terminal | "Storm Sovereign": tilted rings orbit a blazing storm core above the rod |
| `prism` | Prism Lens | `towers_a.py` | source crystal and a single objective lens | "Polished Lens": a larger gold-rimmed objective and two side crystals feeding the source | "Twin Lens / Sunbeam": the rail extends to carry a second, forward lens | "Solar Lance / Lens Array": a third condenser lens and a tall collector crystal over the source | "Heliostat / Aurora Engine": a great prism hovers above inside two turning gold rings |
| `tide` | Tidecaller | `towers_a.py` | basin, conch, a small standing wave | "Big Waves": the wave rears to twice the height with a foam crest; two water spouts flank the conch | "Undertow / Twin Waves": twin side-curls rise beside the main wave; an outer ring of sea-worn stones | "Riptide": a sea-steel trident is planted behind the conch and a second, smaller conch joins the call | "Tsunami Lord / Ocean Heart": a glowing pearl rides the trident inside a turning ring of water |
| `wind` | Gust Windmill | `towers_b.py` | tower, shingled cap, four cloth common sails | "Stronger Gust / Fresh Breeze": the miller's reefing gallery on brackets, a fantail behind the cap, a pennant | "Cyclone / Updraft": a second storey — the cap is lifted half a metre and carries six longer sails | "Hurricane / Jetstream": four brass storm-horns on the gallery vent the gust sideways; wind crystals break through the foundation | "Sky Tyrant / Wind Spirit": eight crystal-tipped tempest blades in a rim hoop, and the wind spirit itself — a turning crown of ice shards round a bright core above the gilded cap |
| `venom` | Venom Bloom | `towers_b.py` | one five-petal bloom on a short thorned stem, two ground leaves | "Wide Petals / Bitter Pollen": a second, wider whorl of petals and two fat side buds | "Corrosion / Seeker Spores": the stem doubles in height, the buds open into side blooms, roots spill over the planter | "Deathcap / Briar Wall": four thorned briars rear up round the planter like claws; glowing spore sacs hang under the bloom | "Plague Rose / World Tree Sprout": a three-whorl rose with a crystal heart on a twisted trunk, briars taller than the old flower, and a turning crown of spores |

### Precision — `www/assets/models/towers/<id>.glb`

| id | Name | Script | L1 | L2 | L3 | L4 | L5 |
|---|---|---|---|---|---|---|---|
| `hawk` | Hawk Sniper | `towers_b.py` | tripod mast, bare perch deck, a small bronze hawk with folded wings | "Sharp Talons / Spotter": brass spotting telescope on the deck, a hand rail, a supply chest at the mast foot | "Headhunter / Eagle Nest": the mast gains a second stage with a nest (two eggs) at the old collar; a bigger hawk mantles | "Death Dive / Hawk Flock": the hawk spreads steel-feathered wings; a fledgling escort perches on an outrigger | "Sky Executioner / Hawk Marshal": a golden raptor, wings displayed, obsidian flight feathers and an amber eye; two escorts and the marshal's standard |
| `rail` | Rail Gunner | `towers_b.py` | short twin-rail gun, splinter shield | "Scope / Coolant": brass telescopic sight on the breech, copper coolant tanks piped to the pedestal | "Collider / Capacitor Bank": capacitor drums flank the breech and the rails gain a braked muzzle section | "Mass Driver / Gatling Rail": the pedestal is raised and outrigged; a far longer three-rail driver replaces the gun | "Orbital Rail / Godslayer": gilded accelerator hoops charge round the muzzle and a ranging mast with a dish stands over the breech |
| `mole` | Mortar Mole | `towers_b.py` | one light mortar, battery flag | "Heavy Shells / Tremor Sense": a wider-bore tube with brass reinforcing hoops, brass goggles, ready shells on the rim | "Twin Mortar / Burning Mud": two tubes on a shared cradle; riveted steel parapet plates on the mound | "Earthquake / Artillery Line": a fat siege mortar flanked by the two light tubes; a trench periscope | "Tectonic Mole / Core Driller": a gilded great mortar with a molten bore, the mole in a plumed golden helmet, and the core drill turning behind the pit |
| `star` | Starfall Observatory | `towers_b.py` | low drum, plain dome, small refractor | "Brighter Stars / Star Chart": four buttresses, and a turning armillary on the dome crown | "Supernova / Triangulum": a second storey lifts a larger dome with a heavy banded telescope; three captive stars circle the dome | "Pulsar / Meteor Belt": a tilted brass orbit hoop carrying meteors turns round the dome | "Big Bang / Galaxy Engine": gilded ribs, and a turning spiral galaxy of star-shards over the crown |
| `lantern` | Shadow Lantern | `towers_b.py` | two-legged iron arch, one six-sided lantern | "Twin Wisps / Brighter Glow": two wisp-lamps on side brackets | "Soul Burn / Dispel": a taller four-legged gallows under a pagoda cap, a larger lantern, three wisps circling | "Will-o-Wisps / Exorcism": a second lantern tier, five wisps, paper talismans on the legs | "Lantern of Souls / Eternal Lantern": gilded lantern with a crown of soul-flame above the cap and two wisp rings |

### Traps — `www/assets/models/towers/<id>.glb`

| id | Name | Script | L1 | L2 | L3 | L4 | L5 |
|---|---|---|---|---|---|---|---|
| `spike` | Spike Weaver | `towers_b.py` | small weaver, one hexagonal loom hoop | "Barbed Silk / More Silk": barbs at every web knot and a rack of spare bobbins | "Steel Webs / Mine Weaver": a bigger weaver and a wider hoop hung with spiked web-mines | "Adamant Webs / Web Cannon": two side hoops make a triptych loom; a web-cannon rides the thorax | "Arachne / Doom Nest": the gilded spider queen under a towering crowned hoop |
| `blade` | Bladewheel | `towers_b.py` | drum, crown gear, one saw disc, caged lodestone | "Honed Edges / Third Blade": a second counter-turning disc and a ball governor | "Buzzsaw / Wide Orbit": three upright buzzsaws on brackets round the drum | "Diamond Saw / Blade Storm": a broad diamond-toothed disc, armour skirt, a gyroscope hoop round the lodestone | "Eclipse Wheel / Singularity Wheel": a black eclipse disc with a burning blue rim floats over a taller spindle |
| `golem` | Quartz Golem | `towers_c.py` | small golem, bare stone fists, a first quartz druse on one shoulder | Heavy Fists: larger fists bound with iron knuckle-bands (trap-category iron), druse on both shoulders | Fault Line: the golem itself is a size bigger, the ground around it has heaved up into jagged slabs, quartz ridge down its back | Amethyst/Seismic Core: glowing crystal heart caged in iron in the chest, tall quartz pauldrons | Titan of Quartz / Prismatic Golem: crown and back-spires of prismatic crystal, an orbiting ring of broken rock held up by the core |
| `gravity` | Gravity Well | `towers_c.py` | three short claws, one gimbal ring, a small dark core | Denser Core: larger core, second gimbal ring at right angles, brass counterweights on the hoops | Spaghettify / Time Dilation: four tall claws, a belt of captured rubble orbiting the rim | Event Horizon / Lagrange Point: great outer ring, heavy core with a bright lensing disc | Black Hole / Cosmic Anchor: the core swells, a wide accretion disc and twin polar jets (one drilling into the pit), anchor chains from the claws take the strain |

### Support — `www/assets/models/towers/<id>.glb`

| id | Name | Script | L1 | L2 | L3 | L4 | L5 |
|---|---|---|---|---|---|---|---|
| `hive` | Honey Hive | `towers_c.py` | one skep with a landing board, two bees | Busy Bees / Honey Jar: a second storey coiled on top, a glazed honey crock with dipper, clover planted round the plinth, more bees | Royal Jelly: three-storey hive with a gold finial, drawn comb frames racked beside it | Honey Empire: a ring of marble columns carries a gilded hexagonal ring-beam dripping honey; gold cap on the hive | Golden Comb: a great upright honeycomb of gold cells behind the hive with a glowing royal cell, the queen's crown on the finial, honey running from the ring-beam into gold basins |
| `beacon` | Beacon of Valor | `towers_c.py` | short shaft, cresset and fire, a single pennant | Battle Hymn / War Drums: crossbar with two long banners, a war drum on the plinth | Valor Aura: the shaft doubles in height and gains a balustraded gallery; clawed cresset, bigger fire | Heroic Presence / Overwatch: a revolving reflector yoke round the fire (lighthouse optic), three heater shields ranked on the plinth | Avatar of Valor / Grand Beacon: gilded wings spread from the gallery, a halo behind a towering fire |
| `bard` | Bard of Echoes | `towers_c.py` | dais, lyre and its resonator crystal | Sweet Melody / Sharp Notes: two gramophone horns on swan-neck stands | Anthem / Sonic Boom: a fuchsia band-shell rises behind the lyre to project the sound forward | Symphony / Shatter Chord: a rank of gilded organ pipes stands behind the shell | Maestro / Song of Ages: taller pipe rank with a crowning fanfare pair, and a slow halo of crystal notes |
| `sundial` | Chrono Sundial | `towers_c.py` | baluster, dial with hour studs, gnomon | Hourglass: a brass-framed sandglass on a swan-neck bracket behind the dial | Time Warp: a gold hour-ring turns round the dial, amber crystals at the quarters | Temporal Rift / Stasis: a second, tilted ring counter-turns; the gnomon becomes a tall amber shard | Lord of Time / Eternity: a giant hourglass floats and turns above the dial, gilt hands sweep the face |

### Summoners — `www/assets/models/towers/<id>.glb`

| id | Name | Script | L1 | L2 | L3 | L4 | L5 |
|---|---|---|---|---|---|---|---|
| `workshop` | Clockwork Workshop | `towers_c.py` | the shop: plastered walls in a timber frame, tiled gable roof, one brick stack, gear on the gable, a finished golem waiting at the door | Thicker Plating / Spring Coils: the great wind-up key on the ridge, an anvil and plate stock outside | Steam Knights / Mass Production: a tall lean-to assembly bay with its own roof and a second stack | Siege Automaton / Factory Floor: a timber jib crane swings a golem torso over the yard; taller stacks | Colossal Mech / Gigafactory: the head and shoulders of a colossal mech stand finished behind the shop, eyes lit, with its own key turning |
| `roost` | Dragonling Roost | `towers_c.py` | low crag, stick nest, one hatchling | Second Egg / Hatchling Fury: speckled eggs in the nest, a gnawed bone heap, perch post with lantern | Wyvern / Brood Mother: the crag grows a second tier; the hatchling is now a horned drake | Elder Dragon / Dragon Flight: stone horns curl up round the nest, braziers burn on the ledges | Dragon Sovereign / Endless Brood: tallest crag with a gold hoard spilling down it; a crowned, great-winged sovereign on the nest and two hatchlings wheeling overhead |
| `orrery` | Arcane Orrery | `towers_c.py` | drum, cradle, one meridian ring, small star-orb, arrow | Moon Orbs / Mana Bolts: a second ring at right angles and a moon riding an arm | Arcane Blast / Planet Ring: taller cradle, larger orb, a third outer ring, a ringed planet | Archmage / Solar System: zodiac band with amethyst studs, two more worlds, rune crystals on the drum | Cosmic Arcanist / Grand Orrery: the star-orb swells inside a great gilded sphere of rings raised high on the cradle, five worlds in orbit, a star-crown floating over the pole |
| `mushroom` | Sporecap Colony | `towers_c.py` | one stout toadstool and two buttons | Plump Caps / Fast Spores: a second, leaning toadstool and white puffballs | Toxic Bloom / Fairy Ring: the lead toadstool is now tall, a fairy ring of buttons circles the mound, green spores hang over it | Fungal Bomb / Mushroom Forest: a third, two-tiered giant; bracket fungi step up its stem | Mycelium Overmind / Endless Mycelium: one colossal three-tiered cap with glowing gills over the whole colony, pale mycelium roots breaking the mound, a turning halo of spores |
| `lumen` | Lumen Monk | `towers_c.py` | mossy stone drum, lotus seat, the monk | Halo / Focus: a ring of light behind his head; two stone lanterns | Chi Burst / Thousand Palms: a timber shrine gate over him, four chi-orbs circling | Enlightened / Monastery: he rises off the lotus on a disc of light; the halo becomes a spoked mandala; prayer flags on the gate | Ascended Master / Zen Garden: high in the air before a great flaming mandala, eight orbs in two counter-turning rings, the lotus itself alight |

### Watcher Spire (visual level = Mark) — `towers/watcher.glb`, `towers_watcher.py`

| L1 | L2 | L3 | L4 | L5 | L6 (art only) |
|---|---|---|---|---|---|
| obsidian drum on a basalt footing, three sighting stones, the closed rift lens (a hair-line of aquamarine light) | the lens grows and opens a slit; stones raised and brass-capped; a second obsidian course | the eye opens (iris, pupil); a brass armillary hoop turns round it; aquamarine lamps on the stones | obsidian horns curve round the lens; three carved plates orbit it | the largest lens, two counter-turning hoops, a halo of eight carved plates, an obsidian finial | gold horns, gold crown of rays, doubled gilded halo, four gilded stones |

### Siege (visual level = Mark) — `www/assets/models/towers/<id>.glb`

| id | Name | Script | L1 | L2 | L3 | L4 | L5 |
|---|---|---|---|---|---|---|---|
| `arcane` | Arcane Obliterator | `towers_siege.py` | single blast — plain bombard, one arming ring, two small feed crystals | wider bore — the tube is recast with a chambered breech and a wide brass-lipped bell; larger ring, larger crystals, brass rune shields bolted over the bed cheeks | double detonation — a second, counter-turning arming ring (one ring per detonation); rune obelisks rise on the four corner posts to hold the extra charge | staggering shockwave — a resonance hoop rides in forked saddles on the obelisks and circles the whole gun; a prime crystal hovers over the bed | meteor — the "meteor forge": a caged, half-molten rock held above the gun with a ring of orbiting fragments waiting to be thrown |
| `nexus` | Tesla Nexus | `towers_siege.py` | chain of 4 — one coil, one toroid, a discharge ball on a short finial | more jumps + stun — a second, smaller toroid stage on a ceramic neck; two Leyden jars for the extra charge | forked bolts — three copper discharge horns branch from the top stage, each with its own ball | standing static field — three satellite pylons on the hexagon's corners carry a charged ring that circles the spire; a third stage raises the tip | Storm Lord — the storm engine: lightning rods on the pylons and a floating charged orb in a turning cage of copper arc rods, drawing strikes out of the sky |
| `inferno` | Inferno Forge | `towers_siege.py` | single beam — one bellows, one stack, plain nozzle | hotter, faster ramp — second bellows, twin taller stacks, copper heat-sink fins on both flanks, the hearth channel fills with melt | beam splits — a brass splitter head with two lenses on the nozzle; a crown of prongs lifts a ball of melt out of the crucible | molten pools — the crucible overflows: melt runs down four spillways into the hearth channel and out of brass pouring spouts; heat-shield collar; stacks raised | Solar Lance — a small sun held over the crucible inside a turning ring of gold mirror petals, and a long three-lens lance in place of the nozzle |
| `bastion` | Railgun Bastion | `towers_siege.py` | piercing slug — short rail pack, two capacitor jars, a commander's cupola and a signal mast | higher crit — a stereoscopic rangefinder bar across the roof (wide optics = precise fire), longer rails, four jars | impact shockwave — heavy rail pack with recoil cylinders and a muzzle brake; bolted steel plate on the keep; a taller fire-control mast | damage grows with every pierce — three accelerator hoops along the rails, big capacitor drums on both flanks of the house, mast raised again | global range — the "orbital relay": a monstrous rail pack with four hoops, an armoured capacitor bustle and a relay dish with a charged focus orb that spots targets anywhere on the field |
| `sanctum` | Crimson Sanctum | `towers_sun.py` | Moon Shrine — two crimson terraces, stair, cella, the blood orb in a gold crescent on a forked stele | a third terrace; red-banner pylons at the stair foot; the orb grows | a portico; braziers of red fire; the orb rides a moon gate | four crimson obelisks with gold pyramidia; gold-bound terraces; a gold ring turns round the orb | Blood Moon — a stepped throne carries the great orb inside two counter-turning crowns of red-gold rays |
| `suntemple` | Sun God Temple | `towers_sun.py` | Shrine of the Dawn — three sandstone terraces with red-ochre friezes, the axial stair, a red cella, the altar fire, a modest disc in a stone stele | twin obelisks at the stair foot; a stepped roof crest; the disc grows and puts out twelve rays | a two-column portico; the disc rides higher in a sun gate (pylons + lintel); bronze braziers on the back corners | four gilt-capped obelisks; gold binds every terrace edge; a gold halo turns behind a larger disc | the god descends: the great disc above a gold lintel inside two counter-turning coronas; gold friezes and roof crest; a gold sun-mask in the altar |
| `void` | Void Annihilator | `towers_siege.py` | one small singularity — three claws, a small sphere, a single accretion ring | larger, stronger pull — taller claws veined with violet, a larger sphere with a second ring, heavier anchors | implosion — a brass gyroscope hoop turns round the core to trigger the collapse; three charge pylons stand between the claws; the dais cracks and glows | two at once — the core divides into a binary pair circling each other; shard talons float above the claw tips | Event Horizon — a third, larger sphere rides above the cage under a broken-reality crown of obsidian shards |

### Fusions — `www/assets/models/fusions/<id>.glb` (a fusion starts at visual level 3)

| id | Name | Script | L3 | L4 | L5 |
|---|---|---|---|---|---|
| `steam` | Steam Geyser | `towers_a.py` | vent, three ice fronds and three coal braziers alternating round the trough, a standing plume | three copper relief pipes with whistles; the plume doubles | a turning crown of alternating ice shards and flames around a towering plume |
| `stormlens` | Stormlens | `towers_a.py` | totem, coil, one great lens between two horns, charged crystal | a second forward lens on an extended rail and copper thunderbird wings on the mast | a storm core in turning gold rings above the lens |
| `siege` | Siege Titan | `towers_a.py` | keep with two mortars (the fusion always fires a pair) | an iron-plated shell rim, spiked claws and a crenellated parapet with a banner | a third, great mortar on the centre line, gilded bands and a tall command mast |
| `plague` | Plague Garden | `towers_b.py` | the dark rose on a sap-veined trunk, three corner vats | briar ribs arch over the bed and three daughter blooms open between the vats; sap sacs hang under the rose | a second, higher rose with a crystal heart grows through the first, crowned by a turning ring of spores |
| `factory` | Golden Factory | `towers_b.py` | hall with a two-bay sawtooth roof, the skep, one stack, the main drive gear on the gable | a brass honey tank on legs piped into the roof, a second taller stack, a helper on the chute | gilded roof, a turning honeycomb crest above the gable and a third stack — the whole works crowned |
| `lance` | Orbital Lance | `towers_b.py` | twin-rail lance, the hawk on the breech, ranging scope | a third rail and charging hoops lengthen the lance; a relay satellite circles overhead | gilded: a three-tine focusing crown at the muzzle round a bright core, and a second, counter-turning relay |
| `eclipse` | Eclipse Spire | `towers_b.py` | the observatory drum under an indigo skirt roof rises into a slate spire; four spirit-lamps on gallows-arms; the eclipse (a black moon over a burning disc) in a brass meridian ring | a counter-turning ring of captive stars; paper talismans; the lamps burn hotter | gilded ribs up the spire, gold lamps, a turning crown of gold rays round the corona |

### Heroes — `www/assets/models/heroes/<id>.glb` (visual level = 1 + ⌊hero level / 5⌋)

| id | Name | Script | L1 | L2 | L3 | L4 | L5 |
|---|---|---|---|---|---|---|---|
| `mossa` | Captain Mossa | `towers_b.py` | hooded ranger with a yew longbow | leaf pauldrons, a hawk-feather in the hood and a heavier recurved bow | a leaf cloak and thorn vines climbing the plinth | a gilded war-bow with a glowing thorn arrow and a captain's circlet | the Vale answers: a turning ring of leaves round her and living antlers on the hood |
| `vex` | Volt Vex | `towers_b.py` | coat, goggles, hand rod and a small copper accumulator pack | a taller pack with a spark-gap mast and insulator rings on the rod | twin Tesla coils rise from the pack over his shoulders | a charged brass hoop arcs between the coils, and a heavier forked rod | a turning halo of ball lightning and a gilded storm-rod |
| `ladle` | Sir Ladle | `towers_b.py` | chef with a wooden-handled ladle and a small iron cauldron over embers | a pot-lid buckler and a string of sausages on the cauldron; a taller toque | a bigger copper cauldron, soup boiling over, the fire built up | frying-pan pauldrons, a steel great-ladle | the golden ladle and a crowned toque, with a turning ring of soup-drops and vegetables |
| `nova` | Nova | `towers_c.py` | robe, hat, plain crystal staff | night-sky cloak; the staff grows a crescent head; a star on the hat tip | five stars circle her; rune crystals stand on the plinth | a great gold crescent rises behind her and a spell-book floats at her side | the crescent closes into a full star-ring halo, a second star orbit turns overhead and a constellation band circles the plinth |
| `pyra` | Pyra | `towers_c.py` | iron tripod brazier on the plinth, the sprite hovering in its heat | larger upper wings; a fire burning under her | a ring of flames on the brazier rim | long phoenix tail-plumes and a gold circlet | Phoenix Form: great wings of fire spread behind her, embers circling |
| `gearhart` | Gearhart | `towers_c.py` | knight, small shield, plain sword | brass pauldrons and a red helm plume | tower shield with a gilt boss; the blade is lit | crimson cape, a scout drone in orbit (Drone Swarm) | gilded crest and breastplate core, a battle standard on his back, three drones |

### Scenery — `www/assets/models/props/<id>.glb`

72 props built by `tools/blender/props.py`, placed by the environment layer at the positions in `game.decor`
(big pieces block building, so the 3D scenery stands exactly where the simulation thinks it does). Each map theme
maps its decoration emoji to props in `www/src/game/render3d/env/themes.js`.

| Props | Themes |
|---|---|
| `tree_oak`, `tree_autumn`, `tree_maple`, `tree_swamp`, `tree_pine`, `tree_pine_snow`, `tree_dead`, `palm` | meadow, ruins, autumn, swamp, tundra, spooky, desert, beach |
| `bush`, `bush_autumn`, `flowers_daisy`, `flowers_tulip`, `fern`, `reeds`, `lotus`, `mushroom_red`, `mushroom_glow`, `leaf_pile`, `log_pile` | meadow, autumn, swamp, ruins, cave |
| `rock`, `rock_sand`, `rock_dark`, `rock_basalt`, `rock_snow`, `stalagmite`, `mesa` | every theme (five palettes) |
| `cactus`, `bones` · `ice_block`, `ice_shards`, `snowman` · `shell`, `crab`, `parasol` | desert · tundra · beach |
| `candles`, `skull`, `crystal_cluster`, `crystal_orb`, `crystal_geode` · `lava_vent`, `fire_pit` | cave, crystal, abyss · volcano |
| `cloud_puff`, `balloon`, `wing_statue`, `star_shard` · `lollipop`, `candy_wrapped`, `cupcake`, `donut`, `gumdrop` | sky · candy |
| `frog` · `ruin_columns`, `statue_head` · `neon_pylon`, `neon_cube`, `neon_spark`, `neon_block` · `void_orb`, `eye_idol` | swamp · ruins · neon · abyss |
| `mug`, `paperclip`, `pencil`, `books`, `mouse`, `sticky_note`, `mug_gate` · `pumpkin`, `ghost`, `bat_post`, `gravestone` | desk (the secret map) · spooky |
| `portal`, `gate` | every map: the spawn arch and the gatehouse the slimes are heading for |

## Classic 2D sprites — `www/assets/sprites/`

The Classic 2D view draws the same Blender models, baked by `tools/bake-sprites.mjs` (headless Chrome + the game's own
tower compiler and prop baker, the meadow sun, ACES): one WebP atlas per model plus `index.json` (≈5 MB in all).

* **Projection.** An orthographic camera from the south at 60° whose vertical extent is stretched by 1/sin 60°: the
  ground maps 1:1 onto the 2D field (a tower's foot is exactly on its footprint) and height leans up the screen by
  h·cot 60°. 2.5 px per logical unit.
* **Per tower level:** a ground shadow (half resolution), the base, an additive "glow" layer of the self-lit parts (drawn at
  an idle strength and flaring with `t.recoil` / `t.heat`), and the turret separately so it can aim. Flat turrets are
  turned in 2D (mirrored for the left half); upright ones (figures, birds, masts — taller than ¾ of their width) are
  baked at 8 headings. Muzzle positions and the model's top (badge height) are recorded too.
* **Props and set pieces:** shadow + body + glow; portals and gates at 8 headings.
* Re-run the baker after any model change: `node tools/bake-sprites.mjs <ids>` (towers by id, `hero:<id>`,
  `fusion:<id>`, `prop:<key>`, `set:<key>`; `--towers`, `--props`; no argument = everything, about a minute).
