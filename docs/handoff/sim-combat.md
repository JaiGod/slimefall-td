# sim-combat handoff

Status: **in progress** — this file is updated as each piece lands. Names below are final unless marked (planned).

## New tower `kind`s (`t.eff.kind`)

| kind | used by | meaning |
|---|---|---|
| `siegebeam` | `inferno` | sustained beam: locks one target, ticks damage every `rate` s, damage scales with `t.heat` (0..1). The tower aims (`t.angle`). |
| `vortex` | `void` | opens `blackhole` zones on the road within range; no direct attack of its own. `t.angle` points at the newest hole. |

`arcane` is a `mortar`, `nexus` and `bastion` are `beam`s — existing kinds with extra stat flags.

(Sections for shapes, beam kinds, zone types, fx fields and requests follow as they are implemented.)
