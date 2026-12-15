"""
paragon.py — the Paragon (level 6) forms of the thirty roster towers (2.2; docs/ASSETS.md "Paragons").

A Paragon is the ultimate transformation of one machine, made by sacrificing others of its kind. Every roster model
gets its level-6 parts here, added to the finished level-5 model just before export (sfkit.Model.export calls
`apply(model)`), so the thirty builders in towers_a/b/c.py stay as they are and every level-6 part is in one place.

The parts are a small kit used per tower in that tower's own materials (see RECIPES — the brief for each one is its
Paragon name from www/src/data/paragons.js):
    twin       the weapon is doubled: the level-5 turret load-out is rebuilt as a pair, side by side on the same
               turntable (a battery, a broadside, twin rails) — the biggest change a firing tower can make
    pylons     four corner pylons on dressed socles, capped with the tower's working element (a second storey of
               masonry round the machine: the "citadel" of a Paragon)
    crown      a circlet over the crown of the model, spiked with the accent material, a gem of the tower's glow
    orbit      a slow ring of the tower's element turning round the upper body (shards, planets, blades, lanterns)
    wings      a pair of swept, feathered wings standing from the shoulders (the birds, the holy towers, the phoenix)
    tendrils   curved arms rising round the base (the kraken, the leviathan, the briar)
Gold appears on every Paragon (the colour of ascension, shared with the renderer's apotheosis), but only as trim:
the body keeps its own materials so a Paragon still reads as *that* tower.

Triangle cost: a recipe adds 600–2,500 triangles to the level-5 model; the merged level-6 mesh stays under ~8k.
"""
import math, bpy
from mathutils import Vector
import sfkit
from sfkit import grp, lathe, box, prism, crystal, torus, tube, plate, sphere, gear, ring_of, TAU, tag

PI = math.pi
LV_TAGS = ('lv_min', 'lv_max')


# ───────────────────────── measuring the level-5 model ─────────────────────────
def shown(ob, lv):
    while ob:
        if ob.get('lv_min', 1) > lv or ob.get('lv_max', 6) < lv: return False
        ob = ob.parent
    return True


def under(ob, node):
    while ob:
        if ob == node: return True
        ob = ob.parent
    return False


def measure(m, lv=5):
    """Top height, radius near the top, and whether the top belongs to the turret, at level `lv` (world metres)."""
    bpy.context.view_layer.update()
    top, top_ob, pts = 0.0, None, []
    for ob in bpy.context.scene.objects:
        if ob.type != 'MESH' or not shown(ob, lv): continue
        mw = ob.matrix_world
        for v in ob.data.vertices:
            w = mw @ v.co; pts.append((w, ob))
            if w.z > top: top, top_ob = w.z, ob
    near = [w for w, ob in pts if w.z > top - 0.3]
    r_top = max((math.hypot(w.x, w.y) for w in near), default=0.2)
    cx = sum(w.x for w in near) / max(1, len(near)); cy = sum(w.y for w in near) / max(1, len(near))
    in_t = bool(m.turret and top_ob and under(top_ob, m.turret))
    return {'top': top, 'r_top': r_top, 'cx': cx, 'cy': cy, 'turret_top': in_t}


# ───────────────────────── the kit ─────────────────────────
def _copy_tree(ob, parent):
    c = ob.copy()
    if ob.data is not None: c.data = ob.data.copy()
    bpy.context.scene.collection.objects.link(c); c.parent = parent
    c.matrix_parent_inverse = ob.matrix_parent_inverse.copy()
    for k in LV_TAGS:
        if k in c: del c[k]
    for ch in ob.children:
        if shown(ch, 5): _copy_tree(ch, c)
    return c


def twin(m, dy=None, scale=0.84):
    """Rebuild the level-5 turret load-out as a pair, side by side, at level 6 (the original is retired at 6)."""
    T = m.turret
    if not T: return
    kids = [c for c in T.children if shown(c, 5)]
    if not kids: return
    if dy is None:                                     # half the load-out's width across the aim, as built
        bpy.context.view_layer.update(); inv = T.matrix_world.inverted(); ys = []
        for ob in bpy.context.scene.objects:
            if ob.type == 'MESH' and under(ob, T) and shown(ob, 5):
                for v in ob.data.vertices: ys.append((inv @ (ob.matrix_world @ v.co)).y)
        w = (max(ys) - min(ys)) / 2 if ys else 0.3
        dy = min(0.5, max(0.26, w * 0.78))
    for s in (-1, 1):
        g = grp('twin_%s' % ('a' if s < 0 else 'b'), T, loc=(0, s * dy, 0), lv_min=6)
        g.scale = (scale, scale, scale)
        for c in kids: _copy_tree(c, g)
    for c in kids:                                     # the single load-out stays for levels 1–5
        if c.get('lv_max', 6) > 5: c['lv_max'] = 5


def pylons(m, mat, cap, glow=None, n=4, r=0.86, h=1.05, start=PI / 4, cap_kind='pyramid'):
    """Corner pylons on dressed socles round the machine: a tapered shaft, a cap, and a lamp of the tower's element."""
    g = grp('p_pylons', m.base, lv_min=6); lamps = []
    for i in range(n):
        a = start + i / n * TAU; x, y = math.cos(a) * r, math.sin(a) * r
        box((0.26, 0.26, 0.1), 'stone_dark', bevel=0.015, parent=g, loc=(x, y, 0.05), rot=(0, 0, a))
        box((0.2, 0.2, 0.05), 'gold', bevel=0.008, parent=g, loc=(x, y, 0.125), rot=(0, 0, a))
        prism(4, 0.145, h, mat, r_top=0.1, bevel=0.014, parent=g, loc=(x, y, 0.15), rot=(0, 0, a + PI / 4))
        band_z = 0.15 + h * 0.62
        box((0.22, 0.22, 0.06), 'gold', bevel=0.008, parent=g, loc=(x, y, band_z), rot=(0, 0, a))
        if cap_kind == 'pyramid': prism(4, 0.12, 0.2, cap, r_top=0.0, bevel=0, parent=g, loc=(x, y, 0.15 + h), rot=(0, 0, a + PI / 4))
        else: lathe([(0.11, 0.0), (0.15, 0.06), (0.12, 0.12), (0.0, 0.14)], cap, segs=8, parent=g, loc=(x, y, 0.15 + h))
        if glow: lamps.append(crystal(0.08, 0.3, glow, sides=5, parent=g, loc=(x, y, 0.15 + h + (0.17 if cap_kind == 'pyramid' else 0.12))))
    if lamps: _fuse(lamps, 'p_lamps', glow=0.9, lv_min=6)
    return g


def crown(m, mat='gold', gem=None, spikes=7, r=None, z=None, lift=0.06, h=0.3, spin=0.0):
    """A circlet over the top of the model with `spikes` tapered points and a hovering gem of the tower's glow."""
    M = measure(m)
    r = r or min(0.3, max(0.14, M['r_top'] * 0.6))
    parent = m.turret if (M['turret_top'] and m.turret) else m.base
    zc = (z if z is not None else M['top']) + lift
    if parent is m.turret: zc -= m.turret.location.z
    cx, cy = (M['cx'], M['cy']) if parent is m.base else (0, 0)
    g = grp('p_crown', parent, loc=(cx, cy, zc), lv_min=6, **({'spin': spin} if spin else {}))
    lathe([(r, 0.0), (r * 1.08, 0.03), (r * 1.08, 0.07), (r, 0.1), (r * 0.94, 0.08), (r * 0.94, 0.02), (r, 0.0)], mat, segs=max(12, spikes * 2), parent=g, smooth=25, cap=False)
    for i in range(spikes):
        a = i / spikes * TAU; tall = h * (1.0 if i % 2 == 0 else 0.62)
        prism(4, 0.05, tall, mat, r_top=0.0, bevel=0, parent=g, loc=(math.cos(a) * r * 1.02, math.sin(a) * r * 1.02, 0.08), rot=(0, 0, a + PI / 4))
    if gem: _fuse([crystal(0.1, 0.36, gem, sides=6, parent=grp('p_gem', g, bob=0.04, bob_speed=1.3), loc=(0, 0, 0.12 + h * 0.5))], 'p_gem_mesh', glow=1.0)
    return g


def orbit(m, item, mat, n=6, R=0.7, z=None, spin=0.6, size=0.12, glow=None, ring='gold'):
    """A ring of the tower's element turning round its upper body on a thin gold hoop."""
    M = measure(m); zc = z if z is not None else M['top'] * 0.66
    g = grp('p_orbit', m.base, loc=(0, 0, zc), lv_min=6, spin=spin)
    if ring: torus(R, 0.018, ring, parent=g, segs=32, tube=4)
    items = []
    for i in range(n):
        a = i / n * TAU; x, y = math.cos(a) * R, math.sin(a) * R
        if item == 'shard': items.append(crystal(size * 0.6, size * 2.6, mat, sides=5, parent=g, loc=(x, y, -size * 1.3), rot=(0, 0, a)))
        elif item == 'planet': items.append(sphere(size, mat if i % 2 else (glow or mat), parent=g, loc=(x, y, 0), segs=10, rings=6))
        elif item == 'blade': items.append(plate([(-size, -size * 0.25), (size * 1.6, 0), (-size, size * 0.25)], 0.03, mat, parent=g, loc=(x, y, 0), rot=(0, 0, a + PI / 2)))
        elif item == 'lantern':
            items.append(lathe([(0.0, -size), (size * 0.6, -size * 0.8), (size * 0.75, 0), (size * 0.6, size * 0.8), (0.0, size)], glow or mat, segs=8, parent=g, loc=(x, y, -size * 1.6)))
            tube([(x, y, 0), (x, y, -size * 0.7)], 0.01, 'iron', sides=4, parent=g)
            lathe([(size * 0.5, 0), (size * 0.7, 0.03), (0, 0.06)], mat, segs=8, parent=g, loc=(x, y, -size * 0.75))
        elif item == 'gear': items.append(gear(8, size, 0.04, mat, parent=g, loc=(x, y, 0), rot=(PI / 2, 0, a)))
        elif item == 'cap':                               # a mushroom cap on a short stalk, hanging in the ring
            lathe([(0.03, -size * 1.4), (0.035, 0)], 'bone', segs=6, parent=g, loc=(x, y, 0))
            items.append(lathe([(0.0, 0.0), (size, 0.0), (size * 0.85, size * 0.45), (0.0, size * 0.62)], glow or mat, segs=10, parent=g, loc=(x, y, 0)))
    if glow and item in ('lantern', 'cap', 'shard') and items:
        _fuse(items, 'p_orbit_glow', glow=0.8)
    return g


def wings(m, mat, trim='gold', z=None, span=0.95, feathers=5, lift=0.55, on_turret=False, y=0.12):
    """Two swept wings standing from the shoulders: a gold spar rising outwards and a fan of long feathers hanging
    from it, the outermost gilded. Built in the XZ plane (facing the camera) and swept back a little."""
    M = measure(m); parent = m.turret if (on_turret and m.turret) else m.base
    zc = z if z is not None else M['top'] * 0.62
    if parent is m.turret: zc -= m.turret.location.z
    g = grp('p_wings', parent, loc=(0, y, zc), lv_min=6)
    for s in (-1, 1):
        w = grp('wing', g, rot=(0, 0, s * 0.3))                       # swept back
        sp = [(s * 0.12, 0, 0), (s * span * 0.5, 0, 0.2 + lift * 0.2), (s * span, 0, 0.35 + lift * 0.4)]
        tube(sp, 0.03, trim, sides=5, parent=w)
        for k in range(feathers):
            t = (k + 1) / (feathers + 0.5)
            bx = s * (0.12 + (span - 0.12) * t); bz = (0.35 + lift * 0.4) * t ** 1.4
            L = 0.35 + 0.45 * math.sin(t * PI * 0.85); ang = -PI / 2 + s * (0.15 + 0.75 * t)      # hangs down, fanning outwards
            dx, dz = math.cos(ang), math.sin(ang); px, pz = -dz, dx; hw = 0.06
            pts = [(bx + px * hw, bz + pz * hw), (bx + dx * L * 0.7 + px * hw * 1.1, bz + dz * L * 0.7 + pz * hw * 1.1), (bx + dx * L, bz + dz * L),
                   (bx + dx * L * 0.7 - px * hw * 1.1, bz + dz * L * 0.7 - pz * hw * 1.1), (bx - px * hw, bz - pz * hw)]
            if s < 0: pts = pts[::-1]
            plate(pts, 0.025, trim if k == feathers - 1 else mat, bevel=0.0, parent=w, loc=(0, 0.02 * k, 0), rot=(PI / 2, 0, 0))
    return g


def tendrils(m, mat, n=6, r0=0.82, h=1.5, tip=None, curl=0.45, thick=0.1):
    """Curved arms rising round the base and curling inwards at the top (kraken arms, briars, tentacles of water)."""
    g = grp('p_tendrils', m.base, lv_min=6); tips = []
    for i in range(n):
        a = i / n * TAU + PI / n; pts = []
        for k in range(7):
            t = k / 6; r = r0 * (1 - curl * t * t) + 0.06 * math.sin(t * 5 + i)
            aa = a + 0.5 * t * t
            pts.append((math.cos(aa) * r, math.sin(aa) * r, h * (0.05 + t * (0.75 + 0.25 * (i % 2)))))
        tube(pts, thick, mat, sides=6, r_end=thick * 0.25, parent=g)
        box((0.2, 0.2, 0.08), 'stone_dark', bevel=0.012, parent=g, loc=(math.cos(a) * r0, math.sin(a) * r0, 0.04), rot=(0, 0, a))
        if tip: tips.append(crystal(0.04, 0.14, tip, sides=4, parent=g, loc=pts[-1]))
    if tips: _fuse(tips, 'p_tendril_tips', glow=0.8, lv_min=6)
    return g


def _fuse(objs, name, **tags):
    from towers_siege import fuse
    return fuse(objs, name, **tags)


# ───────────────────────── per tower ─────────────────────────
# Each brief is the Paragon's name (data/paragons.js); the parts are chosen to make that fantasy visible.
RECIPES = {
    # PRIMARY — garden militia timber and stone
    'pebble':   lambda m: (twin(m), pylons(m, 'stone', 'gold', 'crystal_amber'), crown(m, 'gold', 'crystal_amber')),             # Grand Trebuchet Battery
    'thorn':    lambda m: (tendrils(m, 'wood_dark', n=7, h=1.7, tip='crystal_green'), crown(m, 'gold', 'crystal_green', spikes=9)),  # Worldbriar Citadel
    'beetle':   lambda m: (twin(m), wings(m, 'shell_blue', span=0.9, lift=0.35), crown(m, 'gold', 'glow_electric')),                # Carapace Monarch
    'crab':     lambda m: (twin(m), tendrils(m, 'shell_red', n=6, h=1.3, curl=0.3), crown(m, 'gold', 'crystal_ice')),            # Kraken Dreadnought
    'sap':      lambda m: (pylons(m, 'wood_dark', 'gold', 'honey', cap_kind='dome'), orbit(m, 'shard', 'honey', n=8, glow='crystal_amber'), crown(m, 'gold', 'crystal_amber')),   # Amber Sea
    # ELEMENTAL — rune-stone and crystal
    'frost':    lambda m: (pylons(m, 'stone_light', 'snow', 'crystal_ice', h=1.2), orbit(m, 'shard', 'crystal_ice', n=8, glow='crystal_ice', ring='silver'), crown(m, 'silver', 'crystal_ice', spikes=9)),   # Heart of Winter
    'ember':    lambda m: (wings(m, 'glow_fire', trim='gold', span=1.05, lift=0.5), pylons(m, 'basalt', 'gold', 'glow_ember'), crown(m, 'gold', 'glow_ember')),   # Phoenix Pyre
    'tesla':    lambda m: (pylons(m, 'copper', 'brass', 'glow_electric', h=1.3, cap_kind='dome'), orbit(m, 'shard', 'glow_electric', n=6, glow='glow_electric', spin=1.4), crown(m, 'gold', 'glow_electric')),  # Thunderforge Colossus
    'prism':    lambda m: (pylons(m, 'marble', 'gold', 'crystal_arcane', h=1.55), orbit(m, 'shard', 'crystal_arcane', n=6, glow='crystal_arcane'), crown(m, 'gold', 'crystal_arcane', spikes=9)),  # Cathedral of Light
    'tide':     lambda m: (tendrils(m, 'shell_blue', n=6, h=1.6, tip='crystal_ice'), crown(m, 'gold', 'crystal_ice')),          # Leviathan Maw
    'wind':     lambda m: (pylons(m, 'stone_light', 'gold', 'crystal_ice'), orbit(m, 'blade', 'cloth_white', n=8, R=0.82, spin=2.2), crown(m, 'gold', 'crystal_ice')),   # Skyrender Gale
    'venom':    lambda m: (tendrils(m, 'leaf_dark', n=6, h=1.4, tip='glow_poison'), orbit(m, 'shard', 'crystal_green', n=6, glow='glow_poison'), crown(m, 'gold', 'glow_poison')),   # Mother of Plagues
    # PRECISION — riveted steel and brass optics
    'hawk':     lambda m: (wings(m, 'wood_light', trim='gold', span=1.0, lift=0.45), pylons(m, 'stone', 'gold', None), crown(m, 'gold', 'crystal_amber')),   # Sky Sovereign
    'rail':     lambda m: (twin(m), pylons(m, 'dark_steel', 'steel', 'glow_plasma', h=1.15)),                                    # Planetbreaker Rail
    'mole':     lambda m: (twin(m), pylons(m, 'stone_dark', 'bronze', 'crystal_amber'), crown(m, 'gold', 'crystal_amber')),     # Tectonic Engine
    'star':     lambda m: (orbit(m, 'planet', 'stone_light', n=6, R=0.85, glow='crystal_arcane', size=0.1), pylons(m, 'basalt', 'gold', 'crystal_arcane'), crown(m, 'gold', 'crystal_arcane')),   # Astral Cataclysm
    'lantern':  lambda m: (orbit(m, 'lantern', 'brass', n=8, R=0.82, glow='glow_ember', spin=0.35), pylons(m, 'wood_dark', 'gold', 'glow_ember', cap_kind='dome'), crown(m, 'gold', 'glow_ember')),   # Hall of Ten Thousand Lanterns
    # TRAPS — iron-banded low engines
    'spike':    lambda m: (pylons(m, 'iron', 'steel', 'glow_electric', n=6, h=0.9, r=0.88), crown(m, 'gold', 'crystal_ice')),     # Labyrinth Loom
    'blade':    lambda m: (orbit(m, 'blade', 'steel', n=8, R=1.08, z=1.05, spin=3.0, size=0.22), pylons(m, 'iron', 'gold', None, h=0.7)),   # Maelstrom of Blades
    'golem':    lambda m: (pylons(m, 'stone', 'stone_dark', 'crystal_rose', h=1.2), orbit(m, 'shard', 'stone_light', n=7, R=0.8), crown(m, 'gold', 'crystal_rose')),   # Mountain Colossus
    'gravity':  lambda m: (orbit(m, 'shard', 'crystal_void', n=8, R=0.78, glow='crystal_void', spin=-1.1), pylons(m, 'basalt', 'obsidian', 'glow_void', h=1.2), crown(m, 'gold', 'glow_void')),  # Collapsar
    # SUPPORT — marble and gold pavilions
    'hive':     lambda m: (pylons(m, 'wood', 'gold', 'honey', cap_kind='dome'), orbit(m, 'shard', 'honey', n=8, glow='crystal_amber', size=0.09), crown(m, 'gold', 'crystal_amber', spikes=9)),   # Golden Hive Empire
    'beacon':   lambda m: (wings(m, 'cloth_white', trim='gold', span=1.0, lift=0.55), pylons(m, 'marble', 'gold', 'glow_red'), crown(m, 'gold', 'glow_red')),   # Citadel of Valor
    'bard':     lambda m: (pylons(m, 'marble', 'gold', 'crystal_rose'), orbit(m, 'shard', 'crystal_rose', n=6, glow='crystal_rose'), crown(m, 'gold', 'crystal_rose')),   # Grand Orchestra
    'sundial':  lambda m: (orbit(m, 'gear', 'brass', n=6, R=0.82, spin=0.5, size=0.14), pylons(m, 'sandstone', 'gold', 'crystal_amber'), crown(m, 'gold', 'crystal_amber')),   # Clockwork Eternity
    # SUMMONERS — mossy shrines and workshops
    'workshop': lambda m: (pylons(m, 'iron', 'copper', 'glow_ember', h=1.3, cap_kind='dome'), orbit(m, 'gear', 'brass', n=5, R=0.8, spin=0.8, size=0.15), crown(m, 'gold', 'glow_ember')),   # Iron Legion Foundry
    'roost':    lambda m: (wings(m, 'shell_red', trim='gold', span=1.05, lift=0.5), pylons(m, 'stone', 'gold', 'glow_fire'), crown(m, 'gold', 'glow_fire')),   # Aerie of the Matriarch
    'orrery':   lambda m: (orbit(m, 'planet', 'brass', n=7, R=0.92, glow='crystal_arcane', size=0.11, spin=0.4), crown(m, 'gold', 'crystal_arcane')),   # Grand Cosmos
    'mushroom': lambda m: (orbit(m, 'cap', 'moss', n=6, R=0.78, z=0.9, glow='crystal_green', size=0.16, spin=0.25), pylons(m, 'wood_dark', 'moss', 'crystal_green', cap_kind='dome', h=0.9), crown(m, 'gold', 'crystal_green')),   # Mycelial Overmind
    'lumen':    lambda m: (wings(m, 'cloth_white', trim='gold', span=1.05, lift=0.55), pylons(m, 'marble', 'gold', 'glow_holy'), crown(m, 'gold', 'glow_holy', spikes=9)),   # Sanctum of the Ascended
}


def dais(m):
    """Every Paragon stands in a gilded kerb: a gold ring round its footprint, the first thing that reads from above."""
    g = grp('p_dais', m.base, lv_min=6)
    lathe([(0.9, 0.0), (1.0, 0.0), (1.0, 0.07), (0.97, 0.1), (0.9, 0.1), (0.9, 0.0)], 'gold', segs=28, parent=g, cap=False, smooth=20)
    return g


def apply(m):
    """Called by sfkit.Model.export: add this model's level-6 parts (roster towers only)."""
    fn = RECIPES.get(m.id)
    if fn and not getattr(m, 'paragon_done', False):
        m.paragon_done = True
        fn(m); dais(m)
