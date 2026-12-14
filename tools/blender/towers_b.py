"""
towers_b.py — models-b set, built on sfkit (bpy 5.x, headless).

    python3 tools/blender/towers_b.py                 # rebuild everything in this file
    python3 tools/blender/towers_b.py wind hawk       # rebuild only those ids
    node tools/gen-manifest.mjs
    node tools/shot.mjs "tools/preview.html?id=wind" /tmp/models-b/wind.png --size 1600x560
    node tools/shot.mjs "tools/preview.html?id=fusion:plague&view=front" /tmp/models-b/plague_f.png --size 1600x560

Towers  → www/assets/models/towers/   wind venom hawk rail mole star lantern spike blade
Fusions → www/assets/models/fusions/  plague factory lance          (only levels 3–5 are ever shown)
Heroes  → www/assets/models/heroes/   mossa vex ladle                (visual level = 1 + floor(heroLevel / 5))

Each build_* function carries its own design brief. Shared conventions of this file:
  * The game camera sits on the Blender −Y side looking down at 56°, so "front" for towers that do not aim is −Y.
  * Helper groups without tags are dissolved before export (finish → collapse) so their meshes merge with the
    parent's static mesh; only groups that carry a tag (level gate, spin, bob…) survive as nodes.
  * Parts that swap between levels are written as small local functions called once per level band.
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import sfkit
from sfkit import *

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'www', 'assets', 'models')
OUT_T, OUT_F, OUT_H = (os.path.join(ROOT, d) for d in ('towers', 'fusions', 'heroes'))
PI = math.pi
rad = math.radians


# ───────────────────────── file-local helpers ─────────────────────────
def collapse(root):
    """Dissolve untagged helper empties (keeps world transforms) so sfkit's exporter can merge their meshes."""
    bpy.context.view_layer.update()
    moves = lambda o: any(k in o for k in ('spin', 'bob', 'recoil'))        # animated in its parent's frame → that frame must survive
    keep = lambda o: (o.type != 'EMPTY' or o is root or o.name.split('.')[0] in ('base', 'turret') or o.name.startswith('muzzle')
                      or sfkit._tagged(o) or any(moves(c) for c in o.children))
    world = {o: o.matrix_world.copy() for o in [root] + list(root.children_recursive)}
    dead = [o for o in world if not keep(o)]
    for o in world:
        if o in dead or o is root: continue
        p = o.parent
        while p in dead: p = p.parent
        if p is not o.parent:
            o.parent = p; o.matrix_parent_inverse = Matrix.Identity(4); o.matrix_basis = world[p].inverted() @ world[o]
    for o in dead: bpy.data.objects.remove(o)


def finish(m, out):
    collapse(m.root)
    return m.export(out)


def band(R, z, h, material, t=0.03, segs=16, parent=None, **kw):
    """Hoop / strap around the Z axis: inner radius R, thickness t, from z to z + h (iron tyres, brass collars, string courses)."""
    return lathe([(R, z), (R + t, z + h * 0.12), (R + t, z + h * 0.88), (R, z + h)], material, segs=segs, parent=parent, cap=False, **kw)


def leaf(L, W, material, curl=0.25, cup=0.15, thick=0.03, nl=5, point=0.6, base=0.25, tipw=0.08, parent=None, loc=(0, 0, 0), rot=(0, 0, 0), name='leaf', scale=1, **tags):
    """Petal / leaf / feather: a cupped, curling blade with real thickness. Grows along +X from its origin, lies in XY,
    curls towards +Z (negative curl droops). point = where it is widest (0..1); base = width fraction at the root."""
    bm = bmesh.new(); top, bot = [], []
    for i in range(nl + 1):
        s = i / nl
        w = W * 0.5 * (base + (1 - base) * math.sin(PI * min(1, s / (2 * point)))) if s <= point else W * 0.5 * max(tipw, math.cos((s - point) / (1 - point) * PI / 2) ** 0.6)
        x = L * s; z = curl * L * s * s
        row_t, row_b = [], []
        for k in (-1, 0, 1):
            zz = z + (cup * abs(w) if k else 0.0)
            row_t.append(bm.verts.new((x, k * w, zz + thick * 0.5))); row_b.append(bm.verts.new((x, k * w, zz - thick * 0.5)))
        top.append(row_t); bot.append(row_b)
    for i in range(nl):
        for k in range(2):
            bm.faces.new((top[i][k], top[i + 1][k], top[i + 1][k + 1], top[i][k + 1]))
            if thick: bm.faces.new((bot[i][k + 1], bot[i + 1][k + 1], bot[i + 1][k], bot[i][k]))
        for k, o in ((0, 1), (2, -1)):                                   # rim walls
            if not thick: break
            a, b, c, d = top[i][k], top[i + 1][k], bot[i + 1][k], bot[i][k]
            bm.faces.new((a, d, c, b) if o > 0 else (a, b, c, d))
    for row_t, row_b in ((top[0], bot[0]), (top[-1], bot[-1])):
        for k in range(2):
            if thick: bm.faces.new((row_t[k], row_t[k + 1], row_b[k + 1], row_b[k]))
    if thick: return sfkit._finish(bm, name, material, parent, loc, rot, scale, 0, 50, tags)
    for row in bot: [bm.verts.remove(v) for v in row]
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()                # thin skin: keep the authored winding (top side lit)
    for p_ in me.polygons: p_.use_smooth = True
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob); ob.data.materials.append(mat(material))
    ob.location = loc; ob.rotation_euler = rot; ob.scale = (scale, scale, scale)
    if parent: ob.parent = parent
    return tag(ob, **tags)


def lathe_arc(profile, material, a0, a1, segs=12, thick=0.04, name='shell', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), smooth=True, **tags):
    """Part of a turned shell (angles in radians) with wall thickness — dome leaves, cowls, shields, open hoods."""
    bm = bmesh.new(); outer, inner = [], []
    for i in range(segs + 1):
        a = a0 + (a1 - a0) * i / segs; c, s = math.cos(a), math.sin(a)
        outer.append([bm.verts.new((c * r, s * r, z)) for r, z in profile])
        inner.append([bm.verts.new((c * max(0.0, r - thick), s * max(0.0, r - thick), z - (thick if r < thick else 0))) for r, z in profile])
    n = len(profile)
    for i in range(segs):
        for j in range(n - 1):
            bm.faces.new((outer[i][j], outer[i + 1][j], outer[i + 1][j + 1], outer[i][j + 1]))
            bm.faces.new((inner[i][j + 1], inner[i + 1][j + 1], inner[i + 1][j], inner[i][j]))
        bm.faces.new((outer[i][0], inner[i][0], inner[i + 1][0], outer[i + 1][0]))
        bm.faces.new((outer[i][-1], outer[i + 1][-1], inner[i + 1][-1], inner[i][-1]))
    for i in (0, segs):
        for j in range(n - 1): bm.faces.new((outer[i][j], outer[i][j + 1], inner[i][j + 1], inner[i][j]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    return sfkit._finish(bm, name, material, parent, loc, rot, 1, 0, smooth, tags)


def arc(cx, cz, R, a0, a1, n=8, y=0.0, plane='XZ'):
    """Points on a circular arc (degrees) in the XZ plane (or YZ) — for tube() hoops, crooks and cables."""
    pts = []
    for i in range(n + 1):
        a = rad(a0 + (a1 - a0) * i / n); u, v = cx + math.cos(a) * R, cz + math.sin(a) * R
        pts.append((u, y, v) if plane == 'XZ' else (y, u, v))
    return pts


def pennant(parent, loc, L=0.5, H=0.26, material='cloth_red', yaw=0.0, swallow=True, **tags):
    """Cloth pennant flying towards +X (then yawed) from a staff at loc; hangs in the XZ plane."""
    pts = [(0, 0), (L, -H * 0.25), (L * 0.72, -H * 0.5), (L, -H * 0.75), (0, -H)] if swallow else [(0, 0), (L, -H * 0.5), (0, -H)]
    return plate(pts, 0.014, material, bevel=0, parent=parent, loc=loc, rot=(PI / 2, 0, yaw), name='pennant', **tags)


def foundation(B, r=0.86, n=11, mat_a='stone', mat_b='stone_dark', h=0.28, seed=1, fill='dirt', fill_r=None):
    """Dry-stone ring with a packed fill — every tower in this set stands on one (keeps the family grounded the same way)."""
    stone_ring(r, n, mat_a, h=h, depth=0.3, parent=B, seed=seed, alt=mat_b)
    fr = fill_r or r - 0.12
    lathe([(fr, 0.0), (fr, h), (fr - 0.05, h + 0.04)], fill, segs=16, parent=B, name='fill')


# ════════════════════════════════════════ TOWERS ════════════════════════════════════════
def build_wind():
    """Gust Windmill (Elemental, accent pale wind-ice). A stone tower mill run backwards: a wind crystal in the cap
    drives the sails so they throw air instead of catching it — the gust that shoves slimes back down the road.
    Octagonal rune-cut tower on a dry-stone ring; a timber cap carries the inclined windshaft and the sails,
    which face the road camera. It never aims (radial gust), so the life is in the turning sails and fantail.
      L1  tower, shingled cap, four cloth common sails.
      L2  "Stronger Gust / Fresh Breeze": the miller's reefing gallery on brackets, a fantail behind the cap, a pennant.
      L3  "Cyclone / Updraft": a second storey — the cap is lifted half a metre and carries six longer sails.
      L4  "Hurricane / Jetstream": four brass storm-horns on the gallery vent the gust sideways; wind crystals
          break through the foundation.
      L5  "Sky Tyrant / Wind Spirit": eight crystal-tipped tempest blades in a rim hoop, and the wind spirit itself —
          a turning crown of ice shards round a bright core above the gilded cap."""
    m = Model('wind'); B = m.base
    foundation(B, 0.86, 11, 'stone', 'stone_dark', seed=4, fill='stone_dark')
    o8 = PI / 8                                                           # turn octagons so a flat face looks at the camera
    lathe([(0.7, 0.24), (0.7, 0.34), (0.62, 0.38), (0.53, 1.02), (0.57, 1.05), (0.57, 1.11), (0.51, 1.14), (0.46, 1.46), (0.5, 1.5), (0.5, 1.56)],
          'stone_light', segs=8, parent=B, rot=(0, 0, o8), name='tower')
    # door with a timber hood, facing the road
    box((0.3, 0.07, 0.5), 'wood_dark', bevel=0.02, parent=B, loc=(0, -0.6, 0.62), rot=(rad(-8), 0, 0))
    box((0.4, 0.2, 0.05), 'wood', bevel=0.012, parent=B, loc=(0, -0.66, 0.92), rot=(rad(-28), 0, 0))
    box((0.05, 0.03, 0.05), 'brass', bevel=0.008, parent=B, loc=(0.08, -0.645, 0.6))
    # rune inlays on the diagonal faces: a stave and a tick, lit by the wind crystal
    for a in (-135, -45, 45, 135):
        g = grp('rune', B, loc=(math.cos(rad(a)) * 0.51, math.sin(rad(a)) * 0.51, 0.78), rot=(0, rad(-8), rad(a)))
        box((0.03, 0.04, 0.24), 'crystal_ice', bevel=0, parent=g)
        box((0.03, 0.12, 0.04), 'crystal_ice', bevel=0, parent=g, loc=(0, 0.03, 0.05), rot=(rad(40), 0, 0))
    # a small window above the string course
    box((0.14, 0.05, 0.2), 'basalt', bevel=0.015, parent=B, loc=(0, -0.46, 1.3), rot=(rad(-8), 0, 0))

    # L2+: reefing gallery — deck on eight brackets, posts and a hand rail
    G = grp('gallery', B, lv_min=2)
    lathe([(0.5, 1.0), (0.8, 1.0), (0.8, 1.05), (0.5, 1.05)], 'wood', segs=8, parent=G, rot=(0, 0, o8), cap=False, smooth=False)
    for i in range(8):
        a = i * PI / 4; c, s = math.cos(a), math.sin(a)
        beam((c * 0.56, s * 0.56, 0.68), (c * 0.76, s * 0.76, 1.0), 0.05, 'wood_dark', parent=G, bevel=0)
        box((0.045, 0.045, 0.26), 'wood_dark', bevel=0, parent=G, loc=(c * 0.78, s * 0.78, 1.17), rot=(0, 0, a))
    torus(0.78, 0.022, 'wood_light', parent=G, loc=(0, 0, 1.3), segs=8, tube=4, rot=(0, 0, 0))

    # L3+: second storey
    S = grp('storey', B, lv_min=3)
    lathe([(0.5, 1.56), (0.46, 1.6), (0.42, 1.94), (0.47, 1.98), (0.47, 2.04)], 'stone_light', segs=8, parent=S, rot=(0, 0, o8))
    band(0.455, 1.6, 0.07, 'stone', t=0.03, segs=8, parent=S, rot=(0, 0, o8))
    box((0.13, 0.05, 0.18), 'basalt', bevel=0.015, parent=S, loc=(0, -0.41, 1.8), rot=(rad(-6), 0, 0))

    # L4+: storm horns on the gallery and crystals breaking through the foundation
    H4 = grp('horns', B, lv_min=4)
    for a in (-150, -30, 30, 150):
        c, s = math.cos(rad(a)), math.sin(rad(a))
        lathe([(0.05, 0), (0.06, 0.16), (0.09, 0.34), (0.17, 0.5), (0.25, 0.56), (0.27, 0.57), (0.2, 0.52)], 'brass', segs=10, parent=H4,
              loc=(c * 0.52, s * 0.52, 1.2), rot=(0, rad(72), rad(a)))
        band(0.062, 0.13, 0.05, 'iron', t=0.02, segs=8, parent=grp('hb', H4, loc=(c * 0.52, s * 0.52, 1.2), rot=(0, rad(72), rad(a))))
    for i, (a, h, r) in enumerate([(-100, 0.62, 0.13), (-82, 0.4, 0.09), (60, 0.7, 0.14), (78, 0.44, 0.1), (190, 0.56, 0.12), (172, 0.36, 0.085)]):
        crystal(r, h, 'crystal_ice', sides=5, parent=H4, loc=(math.cos(rad(a)) * 0.82, math.sin(rad(a)) * 0.82, 0.14),
                rot=(rad(14) * math.sin(rad(a)), -rad(14) * math.cos(rad(a)), i), waist=0.35)

    tilt = rad(12)                                                        # windshaft inclination, as on real tower mills

    def sail(S_, a, R, w, cloth, edge, tip=None):
        g = grp('sail', S_, rot=(rad(10), 0, a))                          # 10° weather (twist) so each sail catches light differently
        beam((0.06, 0, 0), (R, 0, 0), 0.06, 'wood_dark', h=0.05, parent=g, bevel=0)
        plate([(R * 0.26, -0.03), (R * 0.98, -0.03), (R * 0.98, -w), (R * 0.26, -w * 0.78)], 0.016, cloth, bevel=0, parent=g)
        for k in (0.3, 0.64, 0.97):
            beam((R * k, 0.03, 0.012), (R * k, -w - 0.02, 0.012), 0.028, edge, parent=g, bevel=0)
        beam((R * 0.26, -w * 0.8, 0.012), (R * 0.98, -w - 0.01, 0.012), 0.028, edge, parent=g, bevel=0)
        if tip: crystal(0.06, 0.24, tip, sides=4, parent=g, loc=(R * 0.95, 0, 0), rot=(0, PI / 2, 0))

    def head(z, lv_min, lv_max, rotors, fantail_min, gilded=False):
        """Cap + windshaft + rotor(s). Built pointing along +X, then yawed to face the road camera, slightly to the right."""
        Hd = grp('head', B, loc=(0, 0, z), rot=(0, 0, rad(-68)), lv_min=lv_min, lv_max=lv_max)
        lathe([(0.5, 0.0), (0.56, 0.03), (0.56, 0.08), (0.5, 0.13), (0.44, 0.3), (0.3, 0.44), (0.13, 0.52), (0.07, 0.6), (0.0, 0.62)], 'wood_dark',
              segs=12, parent=Hd, scale=(1.18, 1.0, 1.0), name='cap')
        band(0.5, 0.02, 0.07, 'gold' if gilded else 'wood_light', t=0.075, segs=12, parent=Hd, scale=(1.18, 1.0, 1.0))
        cone(0.06, 0.26, 'gold' if gilded else 'crystal_ice', parent=Hd, loc=(0, 0, 0.58), segs=6)
        hub = Vector((0.78, 0, 0.3)); ax = Vector((math.cos(tilt), 0, math.sin(tilt)))
        tube([hub - ax * 0.85, hub + ax * 0.02], 0.055, 'iron', parent=Hd, sides=8, name='windshaft')
        box((0.34, 0.3, 0.2), 'wood', bevel=0.02, parent=Hd, loc=(0.5, 0, 0.2), rot=(0, -tilt, 0))            # breast beam housing the neck bearing
        for (n, R, w, cloth, edge, tip, lo, hi) in rotors:
            O = grp('rotor_o', Hd, loc=hub, rot=(0, PI / 2 - tilt, 0), lv_min=lo, lv_max=hi)
            Rg = grp('rotor', O, spin=1.6)
            lathe([(0.13, -0.1), (0.16, -0.05), (0.16, 0.03), (0.1, 0.08), (0.05, 0.16), (0, 0.18)], 'iron', segs=10, parent=Rg, name='hub')
            for i in range(n): sail(Rg, i / n * TAU, R, w, cloth, edge, tip)
            if tip: torus(R * 0.62, 0.022, 'gold', parent=Rg, segs=24, tube=4)
        # fantail: a small crosswise rotor on a tail frame that keeps the cap facing the weather
        F = grp('fantail', Hd, lv_min=fantail_min) if fantail_min else None
        if F:
            beam((-0.3, 0.12, 0.2), (-0.86, 0.05, 0.5), 0.05, 'wood', parent=F, bevel=0); beam((-0.3, -0.12, 0.2), (-0.86, -0.05, 0.5), 0.05, 'wood', parent=F, bevel=0)
            beam((-0.5, 0, 0.08), (-0.86, 0, 0.5), 0.04, 'wood_dark', parent=F, bevel=0)
            FO = grp('fan_o', F, loc=(-0.86, 0, 0.52), rot=(PI / 2, 0, 0)); FS = grp('fan', FO, spin=5.0)
            lathe([(0.05, -0.1), (0.06, 0.0), (0.03, 0.1)], 'iron', segs=6, parent=FS)
            for i in range(6):
                plate([(0.05, -0.03), (0.3, -0.09), (0.3, 0.07), (0.05, 0.03)], 0.012, 'cloth_white', bevel=0, parent=grp('fb', FS, rot=(rad(25), 0, i / 6 * TAU)))
        return Hd

    head(1.56, 1, 2, [(4, 0.84, 0.3, 'cloth_white', 'wood_light', None, None, None)], 2)
    h2 = head(2.04, 3, 5, [(6, 1.1, 0.3, 'cloth_white', 'wood_light', None, 3, 4), (8, 1.16, 0.27, 'ice', 'steel', 'crystal_ice', 5, None)], 3)
    pennant(grp('pen12', B, lv_min=2, lv_max=2), (0, 0, 2.38), L=0.42, H=0.2, material='cloth_blue', yaw=rad(20))

    # L5: the wind spirit — a turning crown of ice shards about a bright core, above the cap
    C = grp('crown', B, loc=(0, 0, 3.12), lv_min=5, bob=0.05, bob_speed=1.3)
    sphere(0.16, 'glow_plasma', parent=C, segs=10, rings=6, glow=1.0, pulse=0.12, name='core')
    r1 = grp('ring_a', C, spin=1.9); r2 = grp('ring_b', C, loc=(0, 0, 0.2), spin=-1.3)
    ring_of(6, 0.56, lambda i, a, x, y: crystal(0.08, 0.38, 'crystal_ice', sides=4, parent=r1, loc=(x, y, -0.2), rot=(rad(28) * math.sin(a), -rad(28) * math.cos(a), a)))
    torus(0.56, 0.02, 'silver', parent=r1, segs=20, tube=4)
    ring_of(4, 0.3, lambda i, a, x, y: crystal(0.05, 0.26, 'crystal_ice', sides=4, parent=r2, loc=(x, y, 0.0), rot=(0, 0, a)))
    tube([(0, 0, 2.66), (0, 0, 2.92)], 0.02, 'gold', parent=grp('stem', B, lv_min=5), sides=5)
    return finish(m, OUT_T)


def build_venom():
    """Venom Bloom (Elemental, accent magenta with poison-green pollen). A carnivorous flower kept in a carved hexagonal
    rune-stone planter; three rune posts pin its roots. The open bloom leans towards the road and its pistil breathes
    out the poison aura, so nothing aims: the pistil pulses and spores drift round the flower.
      L1  one five-petal bloom on a short thorned stem, two ground leaves.
      L2  "Wide Petals / Bitter Pollen": a second, wider whorl of petals and two fat side buds.
      L3  "Corrosion / Seeker Spores": the stem doubles in height, the buds open into side blooms, roots spill over the planter.
      L4  "Deathcap / Briar Wall": four thorned briars rear up round the planter like claws; glowing spore sacs hang under the bloom.
      L5  "Plague Rose / World Tree Sprout": a three-whorl rose with a crystal heart on a twisted trunk, briars taller than
          the old flower, and a turning crown of spores."""
    m = Model('venom'); B = m.base
    foundation(B, 0.86, 9, 'stone', 'stone_dark', seed=7, h=0.24)
    lathe([(0.56, 0.2), (0.6, 0.26), (0.66, 0.5), (0.74, 0.58), (0.74, 0.66), (0.66, 0.68), (0.62, 0.6)], 'stone_light', segs=6, parent=B, name='planter')
    lathe([(0.63, 0.58), (0.3, 0.66), (0, 0.68)], 'dirt', segs=6, parent=B, name='soil')
    band(0.615, 0.33, 0.07, 'stone', t=0.03, segs=6, parent=B)
    for i in range(3):                                                    # rune posts at alternate corners, each capped with a rose crystal
        a = i * TAU / 3 + PI / 6; c, s_ = math.cos(a), math.sin(a)
        prism(4, 0.13, 0.72, 'stone', r_top=0.09, parent=B, loc=(c * 0.78, s_ * 0.78, 0.2), rot=(0, 0, a + PI / 4), bevel=0.02)
        crystal(0.075, 0.22, 'crystal_rose', sides=4, parent=B, loc=(c * 0.78, s_ * 0.78, 0.9))
        box((0.03, 0.05, 0.3), 'glow_poison', bevel=0, parent=B, loc=(c * 0.875, s_ * 0.875, 0.56), rot=(0, rad(3), a))
    for a in (-90, 30, 150):                                              # carved glyph on the planter faces between the posts
        g = grp('glyph', B, loc=(math.cos(rad(a)) * 0.58, math.sin(rad(a)) * 0.58, 0.44), rot=(0, rad(14), rad(a)))
        box((0.03, 0.2, 0.035), 'glow_poison', bevel=0, parent=g); box((0.03, 0.035, 0.16), 'glow_poison', bevel=0, parent=g, loc=(0, 0.05, 0))
    for a, L in ((200, 0.66), (-20, 0.6)):                                # ground leaves
        leaf(L, 0.34, 'leaf', curl=-0.28, cup=0.12, parent=B, loc=(math.cos(rad(a)) * 0.2, math.sin(rad(a)) * 0.2, 0.68), rot=(0, rad(-38), rad(a)), nl=4)

    def thorns(G, pts, n, r=0.035, h=0.13, mat_='bone'):
        for k in range(n):
            p = Vector(pts[min(len(pts) - 1, 1 + k * (len(pts) - 2) // max(1, n))]); a = k * 2.4
            cone(r, h, mat_, parent=G, loc=p, rot=(rad(70) * math.cos(a), rad(70) * math.sin(a), 0), segs=4)

    def bloom(G, z, sc, whorls, lean=22, off=(0, 0), heart='crystal_green', spadix=0.2):
        """Flower head: whorls = [(count, length, width, pitch°, curl, material, lv_min)], opened towards the camera."""
        Hd = grp('bloom', G, loc=(off[0], off[1], z), rot=(rad(lean), 0, 0))
        for wi, (n, L, W, pitch, curl, mat_, lv) in enumerate(whorls):
            Wg = grp('whorl', Hd, lv_min=lv) if lv else Hd
            for i in range(n):
                leaf(L * sc, W * sc, mat_, curl=curl, cup=0.24, thick=0 if wi or sc < 1 else 0.04 * sc, nl=3, parent=Wg, rot=(0, rad(-pitch), (i + 0.5 * wi) / n * TAU), base=0.34, point=0.56,
                     tipw=0.1 if mat_ == 'obsidian' else 0.42)
        lathe([(0.16 * sc, -0.06 * sc), (0.2 * sc, 0.0), (0.16 * sc, 0.07 * sc), (0.07 * sc, spadix * sc * 0.8), (0.0, spadix * sc)], heart, segs=8, parent=Hd, name='pistil', glow=1.0, pulse=0.08)
        ring_of(6, 0.2 * sc, lambda i, a, x, y: cone(0.045 * sc, 0.17 * sc, 'bone', parent=Hd, loc=(x, y, 0.0), rot=(rad(-24) * math.sin(a), rad(24) * math.cos(a), 0), segs=4))   # fangs round the maw
        lathe([(0.05 * sc, -0.22 * sc), (0.14 * sc, -0.1 * sc), (0.21 * sc, -0.02 * sc), (0.17 * sc, 0.02 * sc)], 'leaf_dark', segs=6, parent=Hd, name='calyx')
        return Hd

    # ── L1–2: short stem, single bloom (second whorl at L2), side buds at L2 ──
    A = grp('plant_a', B, lv_max=2)
    sa = [(0, 0, 0.62), (0.05, 0.03, 0.95), (0.0, -0.03, 1.25), (0, -0.08, 1.42)]
    tube(sa, 0.085, 'leaf_dark', parent=A, sides=6, r_end=0.06); thorns(A, sa, 3)
    bloom(A, 1.5, 1.12, [(5, 0.5, 0.46, 34, 0.22, 'petal_pink', None), (6, 0.64, 0.5, 10, -0.12, 'petal_pink', 2)], off=(0, -0.1))
    for sx in (-1, 1):
        bud = grp('bud', B, lv_min=2, lv_max=2)
        sb = [(0.06 * sx, 0, 0.66), (0.34 * sx, 0.06, 0.92), (0.52 * sx, 0.02, 1.12)]
        tube(sb, 0.045, 'leaf_dark', parent=bud, sides=5)
        lathe([(0.03, 0), (0.12, 0.08), (0.14, 0.18), (0.08, 0.3), (0.0, 0.36)], 'petal_pink', segs=6, parent=bud, loc=(0.52 * sx, 0.02, 1.1), rot=(0, rad(22) * sx, 0))
        lathe([(0.04, 0), (0.135, 0.07), (0.15, 0.14), (0.13, 0.16)], 'leaf_dark', segs=6, parent=bud, loc=(0.52 * sx, 0.02, 1.09), rot=(0, rad(22) * sx, 0))

    # ── L3–4: tall stem, two-whorl bloom, side blooms, spilling roots ──
    Bm = grp('plant_b', B, lv_min=3, lv_max=4)
    sb_ = [(0, 0, 0.62), (0.1, 0.05, 1.0), (-0.06, 0.04, 1.45), (0.0, -0.06, 1.8), (0, -0.12, 1.98)]
    tube(sb_, 0.11, 'leaf_dark', parent=Bm, sides=7, r_end=0.07); thorns(Bm, sb_, 5, r=0.04, h=0.15)
    bloom(Bm, 2.06, 1.14, [(5, 0.34, 0.32, 58, 0.3, 'crystal_rose', None), (6, 0.56, 0.48, 36, 0.22, 'petal_pink', None), (7, 0.74, 0.52, 10, -0.12, 'petal_pink', None), (7, 0.9, 0.3, -4, -0.1, 'obsidian', 4)], off=(0, -0.14), spadix=0.34)
    side = grp('side_blooms', B, lv_min=3)
    for sx, zz in ((-1, 1.28), (1, 1.12)):
        ss = [(0.06 * sx, 0, 0.66), (0.4 * sx, -0.04, 0.9), (0.62 * sx, -0.12, zz - 0.06)]
        tube(ss, 0.05, 'leaf_dark', parent=side, sides=5)
        bloom(side, zz, 0.62, [(5, 0.5, 0.48, 30, 0.2, 'petal_pink', None)], lean=30, off=(0.62 * sx, -0.14))
    for a in (-60, 70, 180, 250):                                         # roots over the rim
        c, s_ = math.cos(rad(a)), math.sin(rad(a))
        tube([(c * 0.35, s_ * 0.35, 0.64), (c * 0.68, s_ * 0.68, 0.72), (c * 0.8, s_ * 0.8, 0.5), (c * 0.86, s_ * 0.86, 0.2), (c * 1.0, s_ * 1.0, 0.03)], 0.055, 'leaf_dark', parent=side, sides=5, r_end=0.03)

    # ── L4+: briars rearing round the planter; spore sacs under the bloom (L4) ──
    def briars(G, n, h, start, r0=0.07, tip=None):
        for i in range(n):
            a = start + i * TAU / n; g = grp('briar', G, rot=(0, 0, a))
            pts = [(0.92, 0, 0.0), (1.02, 0, h * 0.3), (1.0, 0.08, h * 0.58), (0.8, 0.14, h * 0.82), (0.56, 0.1, h * 0.96), (0.4, 0.02, h * 0.9)]
            tube(pts, r0, 'wood_dark', parent=g, sides=5, r_end=0.02); thorns(g, pts, 3, r=0.045, h=0.18)
            if tip: sphere(0.06, tip, parent=g, loc=pts[-1], segs=6, rings=4)
    briars(grp('briars4', B, lv_min=4, lv_max=4), 5, 1.75, rad(54), r0=0.085)
    sacs = grp('sacs', Bm, lv_min=4, loc=(0, -0.14, 1.78), spin=0.5)
    ring_of(5, 0.42, lambda i, a, x, y: sphere(0.085, 'glow_poison', parent=sacs, loc=(x, y, 0.06 * (i % 2)), segs=7, rings=5, squash=1.25))

    # ── L5: the Plague Rose ──
    C = grp('plant_c', B, lv_min=5)
    for ph in (0, PI):                                                    # two trunks twisted round each other
        tw = [(math.cos(ph + t * 2.6) * 0.1 * (1 - t * 0.5), math.sin(ph + t * 2.6) * 0.1 * (1 - t * 0.5) - 0.14 * t * t, 0.6 + t * 1.86) for t in [k / 7 for k in range(8)]]
        tube(tw, 0.115, 'wood_dark' if ph else 'leaf_dark', parent=C, sides=6, r_end=0.075); thorns(C, tw, 5, r=0.045, h=0.17)
    bloom(C, 2.52, 1.3, [(5, 0.34, 0.32, 62, 0.3, 'crystal_rose', None), (7, 0.56, 0.46, 36, 0.22, 'petal_pink', None), (8, 0.76, 0.5, 10, -0.12, 'petal_pink', None), (8, 0.96, 0.3, -6, -0.1, 'obsidian', None)],
          off=(0, -0.2), heart='glow_poison', spadix=0.5)
    briars(C, 5, 2.5, rad(18), r0=0.1, tip='glow_poison')
    crown = grp('spores', B, loc=(0, -0.2, 2.9), lv_min=5, spin=0.9, bob=0.06)
    ring_of(7, 0.95, lambda i, a, x, y: sphere(0.07, 'glow_poison', parent=crown, loc=(x, y, 0.12 * math.sin(a * 2)), segs=6, rings=4))
    # drifting pollen for the early levels (idle life before the crown exists)
    motes = grp('motes', B, loc=(0, -0.1, 1.72), lv_max=4, spin=0.7, bob=0.04)
    ring_of(4, 0.66, lambda i, a, x, y: sphere(0.04, 'glow_poison', parent=motes, loc=(x, y, 0.1 * (i % 2)), segs=5, rings=3))
    return finish(m, OUT_T)


def _wing(G, sy, S, C, flight, covert, loc, dihedral, pitch=-14):
    """Spread mechanical wing: a plate of flight feathers (scalloped trailing edge) with a covert plate riveted on top."""
    W = grp('wing', G, loc=loc, rot=(sy * rad(dihedral), rad(pitch), 0))
    fl = [(0.5, 0.0), (0.72, 0.25), (0.64, 0.55), (0.3, 0.85), (0.0, 1.0), (-0.25, 0.9), (-0.1, 0.78), (-0.6, 0.76), (-0.35, 0.6), (-0.8, 0.56),
          (-0.5, 0.4), (-0.9, 0.34), (-0.55, 0.2), (-0.8, 0.1), (-0.5, 0.0)]
    cv = [(0.52, 0.0), (0.74, 0.25), (0.66, 0.55), (0.32, 0.82), (0.05, 0.55), (-0.05, 0.28), (-0.1, 0.0)]
    for pts, mat_, z, t in ((fl, flight, 0.0, 0.022), (cv, covert, 0.024, 0.03)):
        q = [(x * C, sy * y * S) for x, y in pts]
        plate(q if sy > 0 else q[::-1], t, mat_, bevel=0, parent=W, loc=(0, 0, z))
    return W


def _hawk(G, loc, sc, pose, body='bronze', flight='steel', covert='copper', beak='brass', eye='crystal_amber', crest=None, lunge=True, yaw=0.0, **tags):
    """Clockwork hawk gripping a perch at `loc` (origin = feet), facing +X. pose: folded | mantle | spread | displayed."""
    H = grp('hawk', G, loc=loc, rot=(0, 0, yaw), **tags)
    R = grp('hawk_body', H, recoil=-0.2 * sc) if lunge else H               # negative recoil = lunge towards the target when it strikes
    lean = rad(26); d = Vector((math.sin(lean), 0, math.cos(lean))); p0 = Vector((-0.07, 0, 0.1)) * sc
    lathe([(0.0, 0.0), (0.09, 0.03), (0.17, 0.14), (0.19, 0.28), (0.15, 0.42), (0.1, 0.5), (0.0, 0.55)], body, segs=8, parent=R, loc=p0, rot=(0, lean, 0), scale=sc, name='torso')
    band(0.155, 0.36, 0.06, covert, t=0.02, segs=8, parent=grp('gorget', R, loc=p0, rot=(0, lean, 0)), scale=sc)
    ph = p0 + d * 0.6 * sc + Vector((0.04, 0, 0)) * sc
    lathe([(0.0, -0.12), (0.09, -0.09), (0.13, 0.0), (0.1, 0.085), (0.0, 0.115)], body, segs=7, parent=R, loc=ph, rot=(0, rad(70), 0), scale=sc, name='head')
    cone(0.058 * sc, 0.2 * sc, beak, parent=R, loc=ph + Vector((0.09, 0, 0.0)) * sc, rot=(0, rad(108), 0), segs=5)
    cone(0.032 * sc, 0.1 * sc, beak, parent=R, loc=ph + Vector((0.25, 0, -0.05)) * sc, rot=(0, rad(165), 0), segs=4)       # the hook
    # one lens bar through the skull: its two ends are the eyes (a single glowing part instead of two)
    tube([ph + Vector((0.06, -0.105, 0.035)) * sc, ph + Vector((0.06, 0.105, 0.035)) * sc], 0.036 * sc, eye, parent=R, sides=5, name='eyes', **({'glow': 1.0} if lunge else {}))
    if crest:
        for k in (-1, 0, 1): leaf(0.24 * sc, 0.07 * sc, crest, curl=0.3, cup=0.1, thick=0.02, nl=2, parent=R, loc=ph + Vector((-0.04, k * 0.04, 0.07)) * sc, rot=(0, rad(-150 + abs(k) * 14), k * 0.3))
    plate([(0.0, -0.06), (-0.34, -0.15), (-0.4, 0.0), (-0.34, 0.15), (0.0, 0.06)], 0.024, flight, bevel=0, parent=R, loc=p0 + Vector((0.0, 0, 0.05)) * sc, rot=(0, rad(-40), 0)).scale = (sc, sc, sc)
    for sy in (-1, 1):                                                     # legs and the clamp-like feet on the perch
        tube([(0.0, sy * 0.07 * sc, 0.2 * sc), (0.03 * sc, sy * 0.07 * sc, 0.02 * sc)], 0.03 * sc, beak, parent=H, sides=5)
        box((0.13 * sc, 0.06 * sc, 0.05 * sc), 'dark_steel', bevel=0.012, parent=H, loc=(0.035 * sc, sy * 0.07 * sc, 0.0))
    sh = p0 + d * 0.4 * sc
    for sy in (-1, 1):
        s0 = sh + Vector((0, sy * 0.15 * sc, 0))
        if pose == 'folded':
            leaf(0.5 * sc, 0.24 * sc, flight, curl=-0.06, cup=0.25, thick=0.03, nl=3, parent=R, loc=s0, rot=(sy * rad(78), rad(128), 0), base=0.5, point=0.4, tipw=0.12)
            if lunge: leaf(0.26 * sc, 0.2 * sc, covert, curl=-0.06, cup=0.25, thick=0.03, nl=2, parent=R, loc=s0 + Vector((0.01, sy * 0.02, 0.02)), rot=(sy * rad(78), rad(128), 0), base=0.6, point=0.4, tipw=0.3)
        else:
            S, C, dih = {'mantle': (0.7, 0.3, 52), 'spread': (1.0, 0.3, 16), 'displayed': (1.0, 0.31, 27)}[pose]
            _wing(R, sy, S * sc, C * sc, flight, covert, s0, dih)
    grp('muzzle', R, loc=ph + Vector((0.26, 0, -0.02)) * sc)
    return H


def build_hawk():
    """Hawk Sniper (Precision, accent hawk-brown: bronze, leather, timber). A falconer's eyrie: a riveted steel tripod
    mast carries a turning perch deck, and on the perch sits a clockwork hawk that is flown at any slime on the map.
    The deck is the turret — hawk, perch and spotting scope swing round together and the hawk lunges when it strikes.
      L1  tripod mast, bare perch deck, a small bronze hawk with folded wings.
      L2  "Sharp Talons / Spotter": brass spotting telescope on the deck, a hand rail, a supply chest at the mast foot.
      L3  "Headhunter / Eagle Nest": the mast gains a second stage with a nest (two eggs) at the old collar; a bigger hawk mantles.
      L4  "Death Dive / Hawk Flock": the hawk spreads steel-feathered wings; a fledgling escort perches on an outrigger.
      L5  "Sky Executioner / Hawk Marshal": a golden raptor, wings displayed, obsidian flight feathers and an amber eye;
          two escorts and the marshal's standard."""
    m = Model('hawk'); B = m.base
    foundation(B, 0.84, 10, 'stone', 'stone_dark', seed=11, h=0.24, fill='stone_dark')
    legs = [(math.cos(a) * 0.6, math.sin(a) * 0.6) for a in (rad(-90), rad(30), rad(150))]
    for x, y in legs:
        box((0.24, 0.24, 0.16), 'stone_light', bevel=0.03, parent=B, loc=(x, y, 0.33), rot=(0, 0, math.atan2(y, x)))
        tube([(x, y, 0.36), (x * 0.22, y * 0.22, 1.3)], 0.055, 'steel', parent=B, sides=6)
        lathe([(0.075, 0), (0.09, 0.03), (0.09, 0.1), (0.07, 0.12)], 'brass', segs=6, parent=B, loc=(x, y, 0.38))
    for (x0, y0), (x1, y1) in zip(legs, legs[1:] + legs[:1]):             # cross-bracing between the legs
        tube([(x0 * 0.62, y0 * 0.62, 0.8), (x1 * 0.62, y1 * 0.62, 0.8)], 0.028, 'iron', parent=B, sides=5)
        tube([(x0 * 0.9, y0 * 0.9, 0.48), (x1 * 0.5, y1 * 0.5, 1.02)], 0.022, 'iron', parent=B, sides=4)
    lathe([(0.1, 1.16), (0.17, 1.2), (0.2, 1.26), (0.2, 1.36), (0.27, 1.39), (0.27, 1.44), (0.2, 1.44)], 'steel', segs=12, parent=B, name='collar')
    ring_of(8, 0.205, lambda i, a, x, y: box((0.04, 0.04, 0.04), 'brass', bevel=0, parent=B, loc=(x, y, 1.31), rot=(0, 0, a)))
    # L2+: supply chest at the foot of the mast
    ch = grp('chest', B, loc=(0.34, -0.4, 0.28), rot=(0, 0, 0.5), lv_min=2)
    box((0.34, 0.24, 0.2), 'wood', bevel=0.02, parent=ch, loc=(0, 0, 0.1)); lathe_arc([(0.12, -0.17), (0.12, 0.17)], 'wood_dark', 0, PI, segs=5, thick=0.03, parent=ch, loc=(0, 0, 0.2), rot=(PI / 2, 0, PI / 2))
    for sx in (-0.12, 0.12): box((0.04, 0.26, 0.22), 'iron', bevel=0.008, parent=ch, loc=(sx, 0, 0.11))
    # L3+: second stage of the mast, with the nest left at the old collar
    S2 = grp('stage2', B, lv_min=3)
    lathe([(0.12, 1.44), (0.1, 1.5), (0.085, 1.76), (0.11, 1.78), (0.11, 1.82), (0.2, 1.86), (0.22, 1.9), (0.16, 1.9)], 'steel', segs=10, parent=S2)
    for a in (-30, 90, 210): tube([(math.cos(rad(a)) * 0.25, math.sin(rad(a)) * 0.25, 1.44), (math.cos(rad(a)) * 0.1, math.sin(rad(a)) * 0.1, 1.74)], 0.022, 'iron', parent=S2, sides=4)
    torus(0.3, 0.075, 'wood_light', parent=S2, loc=(0, 0, 1.5), segs=9, tube=5); torus(0.36, 0.05, 'wood_dark', parent=S2, loc=(0, 0, 1.46), segs=7, tube=4, rot=(0, 0, 0.4))
    for a, r in ((200, 0.24), (245, 0.2)): lathe([(0, 0), (0.05, 0.03), (0.062, 0.08), (0.04, 0.14), (0, 0.16)], 'bone', segs=6, parent=S2, loc=(math.cos(rad(a)) * r, math.sin(rad(a)) * r, 1.47))

    T = m.make_turret(0.0)

    def deck(z, r, lo, hi, rail_min, scope_min, post):
        D = grp('deck', T, loc=(0, 0, z), lv_min=lo, lv_max=hi)
        lathe([(0.2, 0.0), (r - 0.04, 0.03), (r, 0.06), (r, 0.11), (r - 0.05, 0.13)], 'wood', segs=12, parent=D, name='deck')
        band(0.22, 0.0, 0.05, 'brass', t=0.03, segs=12, parent=D)
        tube([(0, 0, 0.1), (0, 0, post)], 0.04, 'wood_dark', parent=D, sides=6)                           # T-perch: post, leather-bound bar
        tube([(0, -0.26, post), (0, 0.26, post)], 0.038, 'leather', parent=D, sides=6)
        for sy in (-1, 1): lathe([(0.05, -0.02), (0.05, 0.02)], 'brass', segs=6, parent=D, loc=(0, sy * 0.26, post), rot=(PI / 2, 0, 0))
        Rl = grp('rail', D, lv_min=rail_min) if rail_min and rail_min > (lo or 1) else D
        if rail_min:
            for a in (70, 125, 180, 235, 290): box((0.035, 0.035, 0.24), 'iron', bevel=0, parent=Rl, loc=(math.cos(rad(a)) * (r - 0.03), math.sin(rad(a)) * (r - 0.03), 0.23))
            torus(r - 0.03, 0.02, 'brass', parent=Rl, loc=(0, 0, 0.35), segs=16, tube=4, arc=0.64, rot=(0, 0, rad(65)))
        if scope_min:                                                     # spotting telescope on a fork, sighted along the hawk's line
            Sc = grp('scope', D, lv_min=scope_min) if scope_min > (lo or 1) else D
            tube([(0.12, -r + 0.1, 0.1), (0.12, -r + 0.1, 0.3)], 0.03, 'iron', parent=Sc, sides=5)
            lathe([(0.04, 0.0), (0.05, 0.02), (0.05, 0.2), (0.064, 0.22), (0.064, 0.48), (0.08, 0.5), (0.085, 0.62), (0.07, 0.62)], 'brass', segs=8, parent=Sc,
                  loc=(-0.14, -r + 0.1, 0.33), rot=(0, rad(82), 0))
            sphere(0.066, 'glass', parent=Sc, loc=(0.46, -r + 0.1, 0.415), segs=6, rings=4, squash=0.5, rot=(0, rad(82), 0))
        return D

    d1 = deck(1.44, 0.4, None, 2, 2, 2, 0.4)
    _hawk(d1, (0, 0, 0.44), 0.95, 'folded', beak='gold')
    d2 = deck(1.9, 0.46, 3, None, 3, 3, 0.36)
    _hawk(d2, (0, 0, 0.4), 1.12, 'mantle', beak='gold', lv_max=3)
    _hawk(d2, (0, 0, 0.4), 1.22, 'spread', beak='gold', lv_min=4, lv_max=4)
    _hawk(d2, (0, 0, 0.4), 1.4, 'displayed', body='gold', flight='obsidian', covert='gold', beak='dark_steel', crest='gold', lv_min=5)
    # L4+: outrigger perch with a fledgling escort; L5: a second one and the marshal's standard
    for sy, lo in ((1, 4), (-1, 5)):
        O = grp('outrigger', d2, lv_min=lo)
        tube([(-0.1, sy * 0.3, 0.08), (-0.34, sy * 0.72, 0.2), (-0.34, sy * 0.86, 0.2)], 0.03, 'iron', parent=O, sides=5)
        tube([(-0.46, sy * 0.8, 0.22), (-0.22, sy * 0.8, 0.22)], 0.03, 'leather', parent=O, sides=5)
        _hawk(O, (-0.34, sy * 0.8, 0.25), 0.55, 'folded', lunge=False, yaw=sy * 0.35)
    St = grp('standard', d2, lv_min=5)
    tube([(-0.4, 0, 0.1), (-0.4, 0, 0.62)], 0.022, 'gold', parent=St, sides=5); cone(0.05, 0.14, 'gold', parent=St, loc=(-0.4, 0, 0.62), segs=5)
    pennant(St, (-0.4, 0, 0.6), L=0.6, H=0.32, material='cloth_red', yaw=PI)
    return finish(m, OUT_T)


BUILDERS = {}


def _register():
    for k, v in list(globals().items()):
        if k.startswith('build_') and callable(v): BUILDERS[k[6:]] = v


if __name__ == '__main__':
    _register()
    ids = [a for a in sys.argv[1:] if not a.startswith('-')] or list(BUILDERS)
    for i in ids:
        if i not in BUILDERS: print(f'[towers_b] unknown id {i!r}; known: {", ".join(BUILDERS)}'); continue
        BUILDERS[i]()
