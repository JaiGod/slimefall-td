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


def xlathe(profile, material, parent, loc=(0, 0, 0), segs=10, pitch=0.0, **kw):
    """Lathe whose axis lies along +X (profile z becomes distance along the bore); pitch° raises the far end."""
    return lathe(profile, material, segs=segs, parent=parent, loc=loc, rot=(0, rad(90 - pitch), 0), **kw)


def build_rail():
    """Rail Gunner (Precision, accent gun-grey steel with a yellow charge line). A compact field railgun on a riveted
    pintle pedestal: two steel rails clamped by brass coil yokes, a breech block, a splinter shield and a counterweight.
    The live gap between the rails glows when it fires and the whole barrel recoils in its cradle.
      L1  short twin-rail gun, splinter shield.
      L2  "Scope / Coolant": brass telescopic sight on the breech, copper coolant tanks piped to the pedestal.
      L3  "Collider / Capacitor Bank": capacitor drums flank the breech and the rails gain a braked muzzle section.
      L4  "Mass Driver / Gatling Rail": the pedestal is raised and outrigged; a far longer three-rail driver replaces the gun.
      L5  "Orbital Rail / Godslayer": gilded accelerator hoops charge round the muzzle and a ranging mast with a dish
          stands over the breech."""
    m = Model('rail'); B = m.base
    foundation(B, 0.84, 10, 'stone', 'stone_dark', seed=21, h=0.22, fill='stone_dark')
    lathe([(0.6, 0.2), (0.6, 0.3), (0.5, 0.34), (0.36, 0.5), (0.3, 0.95), (0.36, 1.0), (0.4, 1.06), (0.4, 1.14), (0.32, 1.16)], 'steel', segs=8, parent=B, rot=(0, 0, PI / 8), name='pedestal')
    ring_of(8, 0.56, lambda i, a, x, y: box((0.06, 0.06, 0.05), 'brass', bevel=0, parent=B, loc=(x, y, 0.32), rot=(0, 0, a)))
    for a in (90, 210, 330):                                              # gusset fins bracing the column
        g = grp('fin', B, rot=(0, 0, rad(a)))
        plate([(0.3, 0.3), (0.62, 0.3), (0.34, 0.92)], 0.05, 'dark_steel', bevel=0, parent=g, rot=(PI / 2, 0, 0))
    C2 = grp('coolant', B, lv_min=2)
    for sy in (-1, 1):
        lathe([(0.0, 0.0), (0.12, 0.03), (0.14, 0.1), (0.14, 0.42), (0.1, 0.5), (0.04, 0.53)], 'copper', segs=8, parent=C2, loc=(-0.46, sy * 0.3, 0.26))
        band(0.14, 0.24, 0.05, 'brass', t=0.012, segs=8, parent=grp('cb', C2, loc=(-0.46, sy * 0.3, 0.26)))
        tube([(-0.46, sy * 0.3, 0.78), (-0.4, sy * 0.24, 0.92), (-0.26, sy * 0.14, 0.96)], 0.03, 'copper', parent=C2, sides=5)
    P4 = grp('raise', B, lv_min=4)
    lathe([(0.34, 1.14), (0.3, 1.2), (0.27, 1.6), (0.34, 1.66), (0.4, 1.7), (0.4, 1.78), (0.32, 1.8)], 'steel', segs=8, parent=P4, rot=(0, 0, PI / 8))
    band(0.3, 1.3, 0.1, 'dark_steel', t=0.03, segs=8, parent=P4, rot=(0, 0, PI / 8))
    for a in (30, 150, 270):
        c, s_ = math.cos(rad(a)), math.sin(rad(a))
        beam((c * 0.3, s_ * 0.3, 1.1), (c * 0.95, s_ * 0.95, 0.12), 0.09, 'dark_steel', h=0.07, parent=P4, bevel=0)
        lathe([(0.14, 0), (0.16, 0.03), (0.1, 0.09)], 'iron', segs=6, parent=P4, loc=(c * 0.95, s_ * 0.95, 0.0))

    T = m.make_turret(0.0)

    def gun(z, L, lo, hi, big):
        G = grp('gun', T, loc=(0, 0, z), lv_min=lo, lv_max=hi); w = 1.25 if big else 1.0
        lathe([(0.3, 0.0), (0.36, 0.03), (0.36, 0.09), (0.26, 0.12)], 'dark_steel', segs=12, parent=G, name='slew')
        for sy in (-1, 1):                                                # cradle cheeks and trunnion caps
            plate([(-0.28, 0.1), (0.3, 0.1), (0.2, 0.52), (-0.16, 0.52)], 0.06, 'steel', bevel=0, parent=G, loc=(0, sy * 0.25 * w, 0), rot=(PI / 2, 0, 0))
            lathe([(0.09, -0.03), (0.09, 0.03), (0.05, 0.05)], 'brass', segs=8, parent=G, loc=(0.02, sy * (0.25 * w + 0.05), 0.4), rot=(-sy * PI / 2, 0, 0))
        # splinter shield: centre plate with the gun port, two raked wings
        sx = 0.34
        for sy in (-1, 1):
            box((0.05, 0.3 * w, 0.5 * w), 'steel', bevel=0.012, parent=G, loc=(sx - 0.07, sy * 0.36 * w, 0.42), rot=(0, rad(-12), sy * rad(28)))
            box((0.05, 0.14 * w, 0.2 * w), 'steel', bevel=0.012, parent=G, loc=(sx, sy * 0.15 * w, 0.62 * w + 0.02), rot=(0, rad(-12), 0))
        box((0.05, 0.44 * w, 0.1), 'steel', bevel=0.012, parent=G, loc=(sx + 0.03, 0, 0.2), rot=(0, rad(-12), 0))
        K = grp('barrel', G, loc=(0, 0, 0.4), recoil=0.2)
        box((0.46 * w, 0.32 * w, 0.3 * w), 'dark_steel', bevel=0.03, parent=K, loc=(-0.12, 0, 0))
        box((0.22, 0.26 * w, 0.24 * w), 'iron', bevel=0.03, parent=K, loc=(-0.5 * w, 0, -0.02))                # counterweight
        offs = [(0, 0.085), (0, -0.085)] if not big else [(0, 0.11), (-0.1, -0.07), (0.1, -0.07)]
        for oy, oz in offs: beam((0.05, oy, oz), (L, oy, oz), 0.1, 'steel', h=0.07, parent=K, bevel=0.012)
        box((L - 0.12, 0.125, 0.07), 'glow_electric', bevel=0, parent=K, loc=(L / 2 + 0.06, 0, 0.0), glow=1.2, name='charge')
        n = int((L - 0.3) / 0.27)
        for i in range(n + 1):                                            # coil yokes clamping the rails
            xlathe([(0.15 * w, -0.035), (0.17 * w, -0.02), (0.17 * w, 0.02), (0.15 * w, 0.035)], 'brass' if i % 2 == 0 else 'dark_steel', K, loc=(0.34 + i * (L - 0.44) / max(1, n), 0, 0), segs=8, cap=False)
        grp('muzzle', K, loc=(L + 0.06, 0, 0))
        return G, K

    G1, K1 = gun(1.16, 1.0, None, 3, False)
    sc = grp('scope', K1, lv_min=2)                                        # L2+: telescopic sight
    xlathe([(0.035, 0.0), (0.045, 0.02), (0.045, 0.22), (0.06, 0.25), (0.06, 0.44), (0.05, 0.44)], 'brass', sc, loc=(-0.3, 0, 0.24), segs=8)
    for x in (-0.22, 0.02): box((0.04, 0.04, 0.1), 'iron', bevel=0, parent=sc, loc=(x, 0, 0.18))
    cap = grp('caps', K1, lv_min=3)                                        # L3+: capacitor drums and a braked muzzle section
    for sy in (-1, 1):
        xlathe([(0.0, 0.0), (0.1, 0.02), (0.12, 0.06), (0.12, 0.34), (0.08, 0.4)], 'copper', cap, loc=(-0.4, sy * 0.27, 0.02), segs=8)
        xlathe([(0.125, 0.16), (0.135, 0.18), (0.135, 0.22), (0.125, 0.24)], 'glow_electric', cap, loc=(-0.4, sy * 0.27, 0.02), segs=8, cap=False)
    for oz in (0.085, -0.085): beam((1.0, 0, oz), (1.3, 0, oz), 0.1, 'steel', h=0.07, parent=cap, bevel=0.012)
    for x in (1.1, 1.26): xlathe([(0.16, -0.03), (0.2, 0.0), (0.16, 0.03)], 'dark_steel', cap, loc=(x, 0, 0), segs=8, cap=False)
    grp('muzzle', cap, loc=(1.36, 0, 0))

    G2, K2 = gun(1.8, 1.75, 4, None, True)
    xlathe([(0.045, 0.0), (0.055, 0.02), (0.055, 0.26), (0.075, 0.3), (0.075, 0.56), (0.06, 0.56)], 'brass', K2, loc=(-0.36, 0, 0.3), segs=8)
    for x in (-0.26, 0.06): box((0.05, 0.05, 0.12), 'iron', bevel=0, parent=K2, loc=(x, 0, 0.22))
    for sy in (-1, 1):
        xlathe([(0.0, 0.0), (0.12, 0.02), (0.15, 0.06), (0.15, 0.42), (0.1, 0.5)], 'copper', K2, loc=(-0.52, sy * 0.36, 0.0), segs=8)
        xlathe([(0.155, 0.2), (0.165, 0.22), (0.165, 0.28), (0.155, 0.3)], 'glow_electric', K2, loc=(-0.52, sy * 0.36, 0.0), segs=8, cap=False)
    xlathe([(0.2, -0.05), (0.26, 0.0), (0.2, 0.05)], 'dark_steel', K2, loc=(1.7, 0, 0.0), segs=8, cap=False)
    g5 = grp('godslayer', K2, lv_min=5)
    for i, x in enumerate((0.75, 1.15, 1.55)):
        xlathe([(0.27, -0.03), (0.31, 0.0), (0.27, 0.03)], 'gold', g5, loc=(x, 0, 0), segs=12, cap=False)
        xlathe([(0.24, -0.015), (0.265, 0.0), (0.24, 0.015)], 'glow_electric', g5, loc=(x, 0, 0), segs=12, cap=False)
    M5 = grp('mast', G2, lv_min=5)
    tube([(-0.5, 0, 0.5), (-0.5, 0, 1.45)], 0.03, 'steel', parent=M5, sides=6)
    for z in (0.8, 1.1): tube([(-0.62, 0, z), (-0.38, 0, z)], 0.018, 'brass', parent=M5, sides=4)
    lathe([(0.0, 0.0), (0.12, 0.02), (0.22, 0.08), (0.26, 0.16), (0.24, 0.16), (0.2, 0.1), (0.0, 0.04)], 'gold', segs=10, parent=M5, loc=(-0.5, 0, 1.42), rot=(0, rad(50), 0))
    sphere(0.05, 'glow_electric', parent=M5, loc=(-0.38, 0, 1.56), segs=6, rings=4)
    return finish(m, OUT_T)


def build_mole():
    """Mortar Mole (Precision, accent earth-brown). A dug-in mortar pit: a spoil mound shored with timber stakes, a steel
    mortar on a brass baseplate with a bipod, and the gunner — a mole in a tin helmet — behind it with a mud shell.
    Pit floor, mortar and mole turn together; the tube kicks back into the baseplate when it fires.
      L1  one light mortar, battery flag.
      L2  "Heavy Shells / Tremor Sense": a wider-bore tube with brass reinforcing hoops, brass goggles, ready shells on the rim.
      L3  "Twin Mortar / Burning Mud": two tubes on a shared cradle; riveted steel parapet plates on the mound.
      L4  "Earthquake / Artillery Line": a fat siege mortar flanked by the two light tubes; a trench periscope.
      L5  "Tectonic Mole / Core Driller": a gilded great mortar with a molten bore, the mole in a plumed golden helmet,
          and the core drill turning behind the pit."""
    m = Model('mole'); B = m.base
    stone_ring(0.88, 11, 'stone', h=0.2, depth=0.26, parent=B, seed=5, alt='stone_dark')
    lathe([(0.9, 0.0), (0.88, 0.16), (0.74, 0.44), (0.62, 0.56), (0.54, 0.56), (0.5, 0.36)], 'dirt', segs=14, parent=B, name='mound')
    for i in range(12):                                                    # timber revetment round the pit mouth
        a = i / 12 * TAU + 0.1; h = 0.3 + 0.06 * ((i * 7) % 3)
        box((0.07, 0.15, h), 'wood' if i % 2 else 'wood_dark', bevel=0.012, parent=B, loc=(math.cos(a) * 0.57, math.sin(a) * 0.57, 0.46 + h / 2 - 0.1), rot=(0, 0, a))
    tube([(-0.62, 0.5, 0.4), (-0.62, 0.5, 1.9)], 0.022, 'wood_dark', parent=B, sides=5)
    pennant(B, (-0.62, 0.5, 1.88), L=0.36, H=0.2, material='cloth_red', yaw=rad(200))
    sh = grp('shells', B, lv_min=2)
    for a, r, t in ((-50, 0.76, 0), (-28, 0.78, 0.3), (-72, 0.78, -0.2)):
        lathe([(0, 0), (0.07, 0.03), (0.1, 0.12), (0.08, 0.24), (0.03, 0.3), (0, 0.3)], 'clay', segs=7, parent=sh, loc=(math.cos(rad(a)) * r, math.sin(rad(a)) * r, 0.36), rot=(0, t, 0))
    par = grp('parapet', B, lv_min=3)
    for a in (-140, -100, -60, -20, 20, 60, 100, 140):
        c, s_ = math.cos(rad(a + 90)), math.sin(rad(a + 90))
        box((0.06, 0.34, 0.34), 'steel', bevel=0.015, parent=par, loc=(c * 0.74, s_ * 0.74, 0.56), rot=(0, rad(-22), rad(a + 90)))
        box((0.04, 0.05, 0.05), 'brass', bevel=0, parent=par, loc=(c * 0.77, s_ * 0.77, 0.62), rot=(0, rad(-22), rad(a + 90)))
    per = grp('periscope', B, lv_min=4)
    tube([(-0.5, -0.5, 0.4), (-0.5, -0.5, 1.7), (-0.38, -0.5, 1.72)], 0.04, 'brass', parent=per, sides=6)
    box((0.1, 0.12, 0.12), 'brass', bevel=0.015, parent=per, loc=(-0.4, -0.5, 1.72)); box((0.02, 0.08, 0.08), 'glass', bevel=0, parent=per, loc=(-0.345, -0.5, 1.72))
    dr = grp('drill_o', B, loc=(-0.72, 0, 0.3), lv_min=5); D = grp('drill', dr, spin=3.0)
    lathe([(0.2, 0.0), (0.24, 0.3), (0.16, 0.36), (0.22, 0.44), (0.2, 0.9), (0.13, 0.96), (0.19, 1.04), (0.16, 1.5), (0.09, 1.56), (0.14, 1.64), (0.11, 2.1), (0.05, 2.16), (0.08, 2.24), (0.0, 2.75)],
          'steel', segs=6, parent=D)
    for z, r in ((0.33, 0.2), (0.93, 0.17), (1.53, 0.13)): band(r, z, 0.06, 'gold', t=0.03, segs=6, parent=D)

    T = m.make_turret(0.0)
    lathe([(0.5, 0.34), (0.5, 0.42), (0.3, 0.44)], 'dirt', segs=12, parent=T, name='floor')
    lathe([(0.3, 0.42), (0.34, 0.45), (0.34, 0.5), (0.24, 0.52)], 'brass', segs=10, parent=T, loc=(0.16, 0, 0), name='baseplate')
    lean = 24

    def mortar(K, y, r, L, mat_='dark_steel', hoop='iron', bore='basalt', x=0.16, glow=False):
        g = grp('tube', K, loc=(x, y, 0.5), rot=(0, rad(lean), 0))
        lathe([(r * 0.7, 0.0), (r * 1.1, 0.04), (r * 1.1, L * 0.16), (r, L * 0.2), (r * 0.94, L * 0.86), (r * 1.2, L * 0.9), (r * 1.2, L), (r * 0.8, L), (r * 0.8, L - 0.12)], mat_, segs=10, parent=g)
        for f in (0.36, 0.58): band(r * 0.97, L * f, 0.07, hoop, t=0.025, segs=10, parent=g)
        lathe([(r * 0.8, L - 0.1), (0, L - 0.1)], bore, segs=10, parent=g, **({'glow': 1.5} if glow else {}))
        d = Vector((math.sin(rad(lean)), 0, math.cos(rad(lean)))); top = Vector((x, y, 0.5)) + d * L * 0.62
        for sy in (-1, 1): tube([top + Vector((0, sy * r, 0)), (x + 0.3 + L * 0.2, y + sy * (r + 0.16), 0.46)], 0.025, 'iron', parent=K, sides=4)       # bipod
        grp('muzzle', K, loc=Vector((x, y, 0.5)) + d * (L + 0.05))

    K1 = grp('m1', T, lv_max=1, recoil=0.07); mortar(K1, 0, 0.15, 1.2)
    K2 = grp('m2', T, lv_min=2, lv_max=2, recoil=0.07); mortar(K2, 0, 0.2, 1.3, hoop='brass')
    K3 = grp('m3', T, lv_min=3, lv_max=4, recoil=0.07)
    for sy in (-1, 1): mortar(K3, sy * 0.27, 0.15, 1.3, hoop='brass', x=0.1)
    box((0.16, 0.7, 0.1), 'steel', bevel=0.02, parent=K3, loc=(0.2, 0, 0.72))
    K4 = grp('m4', T, lv_min=4, lv_max=4, recoil=0.09); mortar(K4, 0, 0.27, 1.6, hoop='brass', x=0.2)
    K5 = grp('m5', T, lv_min=5, recoil=0.1); mortar(K5, 0, 0.31, 1.8, mat_='dark_steel', hoop='gold', bore='glow_fire', x=0.2, glow=True)
    for sy in (-1, 1): mortar(K5, sy * 0.4, 0.14, 1.25, hoop='gold', bore='glow_fire', x=0.02)
    band(0.3, 1.5, 0.12, 'gold', t=0.05, segs=10, parent=grp('lip', K5, loc=(0.2, 0, 0.5), rot=(0, rad(lean), 0)))

    # the gunner
    Mo = grp('mole', T, loc=(-0.3, 0, 0.36), bob=0.025, bob_speed=2.2)
    lathe([(0.0, 0.0), (0.26, 0.04), (0.3, 0.28), (0.27, 0.52), (0.2, 0.66), (0.0, 0.72)], 'leather', segs=10, parent=Mo, name='body')
    lathe([(0.0, -0.2), (0.14, -0.17), (0.2, -0.04), (0.19, 0.08), (0.12, 0.2), (0.07, 0.36), (0.0, 0.39)], 'leather', segs=9, parent=Mo, loc=(0.06, 0, 0.78), rot=(0, rad(78), 0), name='head')
    sphere(0.055, 'petal_pink', parent=Mo, loc=(0.44, 0, 0.86), segs=6, rings=4)
    for sy in (-1, 1):
        box((0.02, 0.012, 0.012), 'bone', bevel=0, parent=Mo, loc=(0.36, sy * 0.1, 0.82), rot=(0, 0, sy * 0.5)).scale = (6, 1, 1)                         # whiskers
        tube([(0.02, sy * 0.24, 0.5), (0.2, sy * 0.36, 0.42), (0.34, sy * 0.3, 0.3)], 0.07, 'leather', parent=Mo, sides=6, r_end=0.055)
        for k in (-1, 0, 1): cone(0.022, 0.13, 'bone', parent=Mo, loc=(0.36, sy * 0.3 + k * 0.045, 0.3), rot=(0, rad(115), k * 0.25), segs=4)
    def helmet(mat_, lo, hi, plume=None):
        Hh = grp('helmet', Mo, loc=(0.03, 0, 0.9), rot=(0, rad(8), 0), lv_min=lo, lv_max=hi)
        lathe([(0.27, -0.02), (0.28, 0.0), (0.21, 0.03), (0.19, 0.12), (0.1, 0.2), (0.0, 0.22)], mat_, segs=10, parent=Hh)
        if plume: leaf(0.5, 0.16, plume, curl=0.5, cup=0.2, thick=0.04, nl=4, parent=Hh, loc=(0, 0, 0.2), rot=(0, rad(-100), 0))
    helmet('steel', None, 4); helmet('gold', 5, None, 'cloth_red')
    gg = grp('goggles', Mo, lv_min=2)
    for sy in (-1, 1):
        xlathe([(0.065, 0.0), (0.075, 0.02), (0.075, 0.06), (0.06, 0.07)], 'brass', gg, loc=(0.2, sy * 0.09, 0.9), segs=7, pitch=10)
        sphere(0.055, 'glass', parent=gg, loc=(0.27, sy * 0.09, 0.91), segs=6, rings=4, squash=0.6)
    return finish(m, OUT_T)


def build_star():
    """Starfall Observatory (Precision, accent midnight indigo with star-gold). A stone drum with a brass track carries a
    turning dome; through its shutter a brass refractor ranges the sky and the stars it marks are called down.
    The dome is the turret — the shutter and telescope swing to the target.
      L1  low drum, plain dome, small refractor.
      L2  "Brighter Stars / Star Chart": four buttresses, and a turning armillary on the dome crown.
      L3  "Supernova / Triangulum": a second storey lifts a larger dome with a heavy banded telescope; three captive
          stars circle the dome.
      L4  "Pulsar / Meteor Belt": a tilted brass orbit hoop carrying meteors turns round the dome.
      L5  "Big Bang / Galaxy Engine": gilded ribs, and a turning spiral galaxy of star-shards over the crown."""
    m = Model('star'); B = m.base
    foundation(B, 0.86, 11, 'stone', 'stone_dark', seed=31, h=0.24, fill='stone_dark')
    o8 = PI / 8
    lathe([(0.7, 0.22), (0.7, 0.32), (0.62, 0.36), (0.6, 0.98), (0.66, 1.02), (0.66, 1.1), (0.56, 1.1)], 'stone_light', segs=8, parent=B, rot=(0, 0, o8), name='drum')
    band(0.6, 1.1, 0.05, 'brass', t=0.05, segs=16, parent=B)
    box((0.26, 0.06, 0.44), 'wood_dark', bevel=0.02, parent=B, loc=(0, -0.57, 0.58)); box((0.34, 0.08, 0.06), 'stone', bevel=0.015, parent=B, loc=(0, -0.58, 0.83))
    for a in (-135, -45, 45, 135):                                         # star-chart inlays on the diagonal faces
        crystal(0.07, 0.2, 'crystal_arcane', sides=4, parent=B, loc=(math.cos(rad(a)) * 0.57, math.sin(rad(a)) * 0.57, 0.62), rot=(0, 0, rad(a)), waist=0.5).scale = (0.3, 1, 1)
    b2 = grp('buttress', B, lv_min=2)
    for a in (0, 90, 180, 270):
        g = grp('bt', b2, rot=(0, 0, rad(a)))
        box((0.3, 0.22, 0.7), 'stone', bevel=0.03, parent=g, loc=(0.72, 0, 0.55), taper=0.6); box((0.2, 0.26, 0.08), 'stone_light', bevel=0.02, parent=g, loc=(0.7, 0, 0.92))
    s3 = grp('storey', B, lv_min=3)
    lathe([(0.56, 1.1), (0.56, 1.16), (0.52, 1.2), (0.52, 1.6), (0.6, 1.66), (0.7, 1.7), (0.7, 1.78), (0.6, 1.78)], 'stone_light', segs=8, parent=s3, rot=(0, 0, o8))
    band(0.64, 1.78, 0.05, 'brass', t=0.05, segs=16, parent=s3)
    for a in (-90, 0, 90, 180): box((0.12, 0.05, 0.22), 'basalt', bevel=0.015, parent=s3, loc=(math.cos(rad(a)) * 0.49, math.sin(rad(a)) * 0.49, 1.4), rot=(0, 0, rad(a) + PI / 2))

    T = m.make_turret(0.0)

    def dome(z, r, lo, hi, scope_r, scope_L, heavy):
        D = grp('dome', T, loc=(0, 0, z), lv_min=lo, lv_max=hi)
        prof = [(r * math.cos(rad(t)), r * math.sin(rad(t)) + 0.08) for t in (0, 18, 36, 54, 70, 84)]
        lathe_arc([(r, 0.0)] + prof + [(0.0, r + 0.08)], 'cloth_blue', rad(24), rad(336), segs=11, thick=0.05, parent=D)
        band(r - 0.01, 0.0, 0.09, 'brass', t=0.035, segs=16, parent=D)
        for a in (24, 90, 180, 270, 336):                                  # ribs; the two at 24/336 frame the shutter
            pts = [(math.cos(rad(a)) * (r + 0.01) * math.cos(rad(t)), math.sin(rad(a)) * (r + 0.01) * math.cos(rad(t)), (r + 0.01) * math.sin(rad(t)) + 0.08) for t in (0, 22, 45, 68, 88)]
            tube(pts, 0.028, 'brass', parent=D, sides=4)
        el = rad(48); d = Vector((math.cos(el), 0, math.sin(el))); p0 = Vector((0.0, 0, 0.14))
        K = grp('scope', D, recoil=0.06)
        pr = [(scope_r * 0.7, 0.0), (scope_r, 0.04), (scope_r, scope_L * 0.5), (scope_r * 1.25, scope_L * 0.54), (scope_r * 1.25, scope_L * 0.92), (scope_r * 1.45, scope_L * 0.95), (scope_r * 1.45, scope_L), (scope_r * 1.1, scope_L)]
        xlathe(pr, 'brass', K, loc=p0, segs=10, pitch=48)
        if heavy:
            for f in (0.3, 0.7): band(scope_r * (1.02 if f < 0.5 else 1.27), scope_L * f, 0.06, 'dark_steel', t=0.02, segs=10, parent=grp('sb', K, loc=p0, rot=(0, PI / 2 - el, 0)))
        lathe([(scope_r * 1.1, 0.0), (0.0, 0.04)], 'glow_arcane', segs=10, parent=K, loc=p0 + d * (scope_L - 0.03), rot=(0, PI / 2 - el, 0), glow=1.5, name='lens')
        grp('muzzle', K, loc=p0 + d * (scope_L + 0.1))
        return D

    d1 = dome(1.15, 0.58, None, 2, 0.1, 0.98, False)
    d2 = dome(1.83, 0.66, 3, None, 0.13, 1.2, True)
    # L2: armillary on the crown (L1–2 dome)
    ar = grp('armillary', d1, loc=(-0.12, 0, 0.9), lv_min=2)
    tube([(0, 0, -0.24), (0, 0, 0.0)], 0.03, 'brass', parent=ar, sides=5)
    a1 = grp('arm_spin', ar, loc=(0, 0, 0.2), spin=1.2)
    torus(0.2, 0.02, 'brass', parent=a1, segs=14, tube=4, rot=(PI / 2, 0, 0)); torus(0.2, 0.02, 'gold', parent=a1, segs=14, tube=4, rot=(rad(35), 0, 0))
    crystal(0.07, 0.16, 'glow_holy', sides=4, parent=a1, loc=(0, 0, -0.08), waist=0.5)
    # L3+: three captive stars circling the dome
    st = grp('stars_o', d2, loc=(0, 0, 0.5)); S = grp('stars', st, spin=0.8, bob=0.04)
    torus(0.95, 0.014, 'brass', parent=S, segs=24, tube=3)
    ring_of(3, 0.95, lambda i, a, x, y: crystal(0.1, 0.26, 'glow_holy', sides=4, parent=S, loc=(x, y, -0.13), waist=0.5))
    # L4+: tilted meteor belt
    mb = grp('belt_o', d2, loc=(0, 0, 0.42), rot=(rad(24), rad(10), 0), lv_min=4); Mb = grp('belt', mb, spin=-0.5)
    torus(1.14, 0.03, 'brass', parent=Mb, segs=28, tube=4)
    for i, a in enumerate((0.3, 1.5, 2.4, 3.9, 5.2)):
        crystal(0.09 + 0.02 * (i % 2), 0.2, 'stone_dark', sides=5, parent=Mb, loc=(math.cos(a) * 1.14, math.sin(a) * 1.14, -0.1), waist=0.5, rot=(i, i * 2, 0))
        crystal(0.04, 0.12, 'crystal_arcane', sides=4, parent=Mb, loc=(math.cos(a + 0.12) * 1.14, math.sin(a + 0.12) * 1.14, -0.02))
    # L5: gilded crown and the galaxy
    g5 = grp('gilt', d2, lv_min=5)
    band(0.66, 0.0, 0.1, 'gold', t=0.05, segs=16, parent=g5)
    lathe([(0.2, 0.7), (0.14, 0.76), (0.05, 0.8), (0.03, 1.02)], 'gold', segs=8, parent=g5)
    gx = grp('galaxy_o', d2, loc=(0, 0, 1.3), rot=(rad(-18), 0, 0), lv_min=5); Gx = grp('galaxy', gx, spin=1.1, bob=0.05)
    sphere(0.13, 'glow_holy', parent=Gx, segs=8, rings=5, squash=0.6, glow=1.0, pulse=0.1)
    for arm in range(2):
        for k in range(7):
            a = arm * PI + k * 0.55; r = 0.16 + k * 0.085
            crystal(0.075 - k * 0.006, 0.17 - k * 0.012, 'glow_arcane' if k % 2 else 'crystal_arcane', sides=4, parent=Gx, loc=(math.cos(a) * r, math.sin(a) * r, -0.06), waist=0.5)
    return finish(m, OUT_T)


def build_lantern():
    """Shadow Lantern (Precision, accent spirit-orange). A great brass spirit lantern hung by a chain from a wrought-iron
    gallows over a stone plinth. The lantern turns on its chain (it is the turret): the bullseye lens on its front
    throws the revealing beam, the captive flame inside flares when it fires. Red tassels as on a festival lantern.
      L1  two-legged iron arch, one six-sided lantern.
      L2  "Twin Wisps / Brighter Glow": two wisp-lamps on side brackets.
      L3  "Soul Burn / Dispel": a taller four-legged gallows under a pagoda cap, a larger lantern, three wisps circling.
      L4  "Will-o-Wisps / Exorcism": a second lantern tier, five wisps, paper talismans on the legs.
      L5  "Lantern of Souls / Eternal Lantern": gilded lantern with a crown of soul-flame above the cap and two wisp rings."""
    m = Model('lantern'); B = m.base
    foundation(B, 0.84, 10, 'stone', 'stone_dark', seed=41, h=0.22, fill='stone_dark')
    lathe([(0.56, 0.2), (0.56, 0.3), (0.46, 0.34), (0.42, 0.5), (0.48, 0.54), (0.48, 0.6), (0.2, 0.62)], 'stone_light', segs=6, parent=B, name='plinth')
    lathe([(0.2, 0.6), (0.24, 0.66), (0.1, 0.72), (0.0, 0.72)], 'iron', segs=8, parent=B)                    # ash pan under the lantern

    def arch(G, hx, H, r, yaw):
        g = grp('arch', G, rot=(0, 0, yaw))
        pts = [(math.cos(rad(t)) * hx, 0, 0.3 + math.sin(rad(t)) ** 0.8 * (H - 0.3)) for t in (0, 14, 30, 50, 70, 90, 110, 130, 150, 166, 180)]
        tube(pts, r, 'iron', parent=g, sides=6)
        for sx in (-1, 1):
            lathe([(r * 2.2, 0.0), (r * 2.4, 0.04), (r * 1.4, 0.14)], 'dark_steel', segs=6, parent=g, loc=(sx * hx, 0, 0.26))
            tube([(sx * hx * 0.97, 0, H * 0.55), (sx * hx * 0.72, 0, H * 0.7), (sx * hx * 0.62, 0, H * 0.86)], r * 0.55, 'iron', parent=g, sides=4)       # scroll brace
    A1 = grp('gallows_a', B, lv_max=2); arch(A1, 0.7, 2.15, 0.05, 0)
    lathe([(0.09, 0.0), (0.11, 0.04), (0.04, 0.12), (0.03, 0.26), (0.0, 0.3)], 'brass', segs=6, parent=A1, loc=(0, 0, 2.15))
    A2 = grp('gallows_b', B, lv_min=3); arch(A2, 0.72, 2.75, 0.055, rad(45)); arch(A2, 0.72, 2.75, 0.055, rad(-45))
    lathe([(0.5, 0.0), (0.52, 0.03), (0.34, 0.1), (0.2, 0.24), (0.1, 0.3), (0.06, 0.5), (0.0, 0.56)], 'clay', segs=6, parent=A2, loc=(0, 0, 2.72), name='cap')
    band(0.5, 0.0, 0.04, 'brass', t=0.03, segs=6, parent=grp('capband', A2, loc=(0, 0, 2.72)))
    w2 = grp('wisp_lamps', B, lv_min=2, lv_max=2)
    for sx in (-1, 1):
        tube([(sx * 0.66, 0, 1.3), (sx * 0.9, 0, 1.42), (sx * 0.92, 0, 1.3)], 0.022, 'iron', parent=w2, sides=4)
        lathe([(0.0, 0.0), (0.08, 0.03), (0.09, 0.16), (0.11, 0.18), (0.03, 0.26)], 'brass', segs=6, parent=w2, loc=(sx * 0.92, 0, 1.04))
        crystal(0.06, 0.16, 'glow_ember', sides=4, parent=w2, loc=(sx * 0.92, 0, 1.06))
    tal = grp('talismans', B, lv_min=4)
    for a in (45, 135, 225, 315):
        c, s_ = math.cos(rad(a)), math.sin(rad(a))
        box((0.012, 0.13, 0.34), 'cloth_white', bevel=0, parent=tal, loc=(c * 0.75, s_ * 0.75, 1.1), rot=(0, 0, rad(a)))
        box((0.016, 0.06, 0.2), 'cloth_red', bevel=0, parent=tal, loc=(c * 0.76, s_ * 0.76, 1.1), rot=(0, 0, rad(a)))

    def wisps(z, R, n, sp, lo, hi):
        O = grp('wisps', B, loc=(0, 0, z), lv_min=lo, lv_max=hi, spin=sp, bob=0.06)
        ring_of(n, R, lambda i, a, x, y: (crystal(0.085, 0.24, 'glow_ember', sides=4, parent=O, loc=(x, y, 0.08 * (i % 2)), waist=0.35),
                                          cone(0.05, 0.16, 'glow_fire', parent=O, loc=(x, y, 0.2 + 0.08 * (i % 2)), segs=4)))
    wisps(1.5, 0.98, 3, 0.9, 3, 3); wisps(1.5, 1.0, 5, 0.9, 4, None); wisps(2.5, 0.7, 4, -1.2, 5, None)

    T = m.make_turret(0.0)

    def lamp(z, sc, lo, hi, top, frame='brass', tiers=1, crown=False):
        L = grp('lamp', T, lv_min=lo, lv_max=hi, bob=0.02, bob_speed=1.1)
        tube([(0, 0, z + 0.62 * sc * tiers + 0.1 * sc), (0, 0, top)], 0.02, 'iron', parent=L, sides=4)                     # chain
        for t in range(tiers):
            zz = z + t * 0.6 * sc; k = sc * (1.0 if t == 0 else 0.78)
            lathe([(0.0, 0.0), (0.2 * k, 0.02), (0.3 * k, 0.07 * k), (0.3 * k, 0.11 * k), (0.24 * k, 0.12 * k)], frame, segs=6, parent=L, loc=(0, 0, zz))
            lathe([(0.24 * k, 0.5 * k), (0.4 * k, 0.5 * k), (0.42 * k, 0.53 * k), (0.2 * k, 0.62 * k), (0.07 * k, 0.72 * k), (0.0, 0.72 * k)], frame, segs=6, parent=L, loc=(0, 0, zz))
            ring_of(6, 0.27 * k, lambda i, a, x, y: box((0.035, 0.035, 0.4 * k), frame, bevel=0, parent=L, loc=(x, y, zz + 0.31 * k), rot=(0, 0, a)))
            lathe([(0.23 * k, 0.12 * k), (0.25 * k, 0.3 * k), (0.23 * k, 0.5 * k)], 'crystal_amber', segs=6, parent=L, loc=(0, 0, zz), cap=False, glow=1.0, name='panes')
        k = sc
        xlathe([(0.15 * k, 0.0), (0.17 * k, 0.03), (0.17 * k, 0.1), (0.14 * k, 0.12)], frame, L, loc=(0.2 * k, 0, z + 0.31 * k), segs=8)                 # bullseye lens housing
        lathe([(0.14 * k, 0.0), (0.08 * k, 0.05), (0.0, 0.07)], 'glow_fire', segs=8, parent=L, loc=(0.3 * k, 0, z + 0.31 * k), rot=(0, PI / 2, 0), glow=1.5, name='lens')
        for a in (60, 180, 300):                                           # tassels
            x, y = math.cos(rad(a)) * 0.24 * k, math.sin(rad(a)) * 0.24 * k
            lathe([(0.0, 0.0), (0.035, -0.04), (0.045, -0.2), (0.0, -0.22)], 'cloth_red', segs=5, parent=L, loc=(x, y, z + 0.02))
        if crown:
            F = grp('soulfire', L, loc=(0, 0, z + 0.62 * sc * tiers + 0.02), pulse=0.1)
            for i in range(5):
                leaf(0.5 + 0.1 * (i % 2), 0.2, 'glow_fire', curl=0.25, cup=0.3, thick=0.05, nl=3, parent=F, rot=(0, rad(-72), i / 5 * TAU), base=0.5, point=0.4, tipw=0.06)
            crystal(0.1, 0.42, 'glow_ember', sides=5, parent=F, waist=0.3)
        grp('muzzle', L, loc=(0.4 * k, 0, z + 0.31 * k))
    lamp(1.1, 1.0, None, 2, 2.2)
    lamp(1.3, 1.25, 3, 3, 2.78)
    lamp(1.05, 1.2, 4, 4, 2.78, tiers=2)
    lamp(1.0, 1.25, 5, None, 2.78, frame='gold', tiers=2)
    # L5 soul-flame stands on the pagoda cap (it does not turn with the lamp, so it lives in the base)
    F5 = grp('soulflame', B, loc=(0, 0, 3.1), lv_min=5, pulse=0.12)
    for i in range(5): leaf(0.46 + 0.1 * (i % 2), 0.2, 'glow_fire', curl=0.3, cup=0.3, thick=0.05, nl=3, parent=F5, rot=(0, rad(-68), i / 5 * TAU), base=0.5, point=0.4, tipw=0.06)
    crystal(0.11, 0.5, 'glow_ember', sides=5, parent=F5, waist=0.3)
    return finish(m, OUT_T)


def build_spike():
    """Spike Weaver (Traps, accent wire-silver with a widow-red eye). A clockwork spider crouched on an iron-banded oak
    drum, spinning barbed steel wire from the bobbin that is its abdomen and stretching it on an upright loom hoop
    before the webs are thrown onto the road. It never aims: the bobbin turns and the body breathes.
      L1  small weaver, one hexagonal loom hoop.
      L2  "Barbed Silk / More Silk": barbs at every web knot and a rack of spare bobbins.
      L3  "Steel Webs / Mine Weaver": a bigger weaver and a wider hoop hung with spiked web-mines.
      L4  "Adamant Webs / Web Cannon": two side hoops make a triptych loom; a web-cannon rides the thorax.
      L5  "Arachne / Doom Nest": the gilded spider queen under a towering crowned hoop."""
    m = Model('spike'); B = m.base
    foundation(B, 0.86, 10, 'stone', 'stone_dark', seed=51, h=0.2, fill='stone_dark')
    lathe([(0.7, 0.18), (0.74, 0.3), (0.74, 0.56), (0.68, 0.62), (0.3, 0.64)], 'wood', segs=10, parent=B, name='drum')
    for z in (0.26, 0.5): band(0.745, z, 0.08, 'iron', t=0.025, segs=10, parent=B)
    ring_of(10, 0.775, lambda i, a, x, y: box((0.04, 0.05, 0.05), 'dark_steel', bevel=0, parent=B, loc=(x, y, 0.54), rot=(0, 0, a)))

    def hoop(G, R, zc, y, yaw=0.0, barbs_min=None, lean=14, crown=False, frame='iron'):
        Hg = grp('hoop', G, loc=(0, y, 0), rot=(0, 0, yaw))
        Hp = grp('hoop_t', Hg, loc=(0, 0, zc), rot=(rad(-lean), 0, 0))
        P = [(math.cos(i / 6 * TAU + PI / 6) * R, 0, math.sin(i / 6 * TAU + PI / 6) * R) for i in range(6)]
        tube(P, 0.04, frame, parent=Hp, sides=4, closed=True)
        for i in range(6):
            tube([(0, 0, 0), P[i]], 0.014, 'silver', parent=Hp, sides=3)
            for f in (0.38, 0.7): tube([Vector(P[i]) * f, Vector(P[(i + 1) % 6]) * f], 0.012, 'silver', parent=Hp, sides=3)
        if barbs_min is not None:
            Bg = grp('barbs', Hp, lv_min=barbs_min) if barbs_min else Hp
            for i in range(6):
                for f in (0.7, 1.0): crystal(0.04, 0.14, 'silver', sides=4, parent=Bg, loc=Vector(P[i]) * f + Vector((0, -0.065, 0)), rot=(PI / 2, 0, 0), waist=0.5)
        if crown:
            for i, t in enumerate((-0.5, 0, 0.5)): cone(0.06, 0.3 - 0.06 * abs(i - 1), 'gold', parent=Hp, loc=(t * R, 0, R * (0.88 if i != 1 else 1.0)), segs=4)
        for sx in (-1, 1): tube([(sx * R * 0.62, 0.02, 0.6 - zc), P[4 if sx < 0 else 5]], 0.035, frame, parent=Hp, sides=4)                         # legs down to the drum
        return Hp

    def mine(G, p):
        sphere(0.085, 'dark_steel', parent=G, loc=p, segs=6, rings=4)
        for d in ((1, 0, 0), (-1, 0, 0), (0, 0, -1), (0, -1, 0)): cone(0.03, 0.1, 'silver', parent=G, loc=Vector(p) + Vector(d) * 0.06, rot=(rad(90) * -d[1] + (PI if d[2] < 0 else 0), rad(90) * d[0], 0), segs=4)

    def spider(z, sc, lo, hi, plate_='steel', trim='brass', cannon=False):
        Sg = grp('spider', B, loc=(0, -0.08, z), rot=(0, 0, rad(-90)), lv_min=lo, lv_max=hi)          # built facing +X, turned to face the road
        Bd = grp('body', Sg, bob=0.025, bob_speed=2.0)
        h = 0.3 * sc
        lathe([(0.0, -0.02), (0.15, 0.0), (0.2, 0.08), (0.17, 0.18), (0.08, 0.23), (0.0, 0.24)], plate_, segs=8, parent=Bd, loc=(0.16 * sc, 0, h - 0.06 * sc), scale=sc, name='thorax')
        tube([(0.31 * sc, -0.1 * sc, h + 0.06 * sc), (0.31 * sc, 0.1 * sc, h + 0.06 * sc)], 0.04 * sc, 'glow_red', parent=Bd, sides=5, glow=1.0, name='eyes')
        for sy in (-1, 1): cone(0.035 * sc, 0.16 * sc, 'silver', parent=Bd, loc=(0.32 * sc, sy * 0.06 * sc, h - 0.02 * sc), rot=(0, rad(150), 0), segs=4)      # fangs
        Ab = grp('bobbin_o', Bd, loc=(-0.5 * sc, 0, h + 0.1 * sc), rot=(0, rad(-12), 0)); Sp = grp('bobbin', Ab, spin=2.4, spin_axis='X')
        xlathe([(0.1, 0.0), (0.26, 0.02), (0.26, 0.06), (0.12, 0.07), (0.12, 0.43), (0.26, 0.44), (0.26, 0.48), (0.1, 0.5)], plate_, Sp, segs=8).scale = (sc, sc, sc)
        xlathe([(0.15, 0.07), (0.21, 0.16), (0.22, 0.25), (0.21, 0.34), (0.15, 0.43)], 'silver', Sp, segs=8, cap=False).scale = (sc, sc, sc)
        for k in range(4): box((0.05 * sc, 0.56 * sc, 0.03 * sc), trim, bevel=0, parent=Sp, loc=(0.035 * sc, 0, 0), rot=(k * PI / 4, 0, 0))
        tube([(-0.02 * sc, 0, h + 0.02 * sc), (0.02 * sc, 0, h + 0.1 * sc)], 0.05 * sc, trim, parent=Bd, sides=5)
        if cannon:
            xlathe([(0.07, 0.0), (0.09, 0.03), (0.08, 0.4), (0.12, 0.44), (0.12, 0.5), (0.07, 0.5)], 'steel', Bd, loc=(0.0, 0, h + 0.24 * sc), segs=7, pitch=24).scale = (sc, sc, sc)
        for sy in (-1, 1):                                                 # eight legs: hip → knee → foot on the drum
            for k, a in enumerate((35, 70, 110, 145)):
                c, s_ = math.cos(rad(a)), math.sin(rad(a)) * sy
                hip = Vector((0.16 * sc + c * 0.12 * sc, s_ * 0.14 * sc, h)); knee = Vector((0.12 * sc + c * 0.5 * sc, s_ * 0.5 * sc, h + (0.34 - 0.04 * k) * sc)); foot = Vector((0.1 * sc + c * 0.74 * sc, s_ * 0.74 * sc, 0.0))
                foot.x = max(-0.66, min(0.66, foot.x)); foot.y = max(-0.6, min(0.6, foot.y))
                tube([hip, knee], 0.04 * sc, plate_, parent=Sg, sides=4); tube([knee, foot], 0.035 * sc, plate_, parent=Sg, sides=4, r_end=0.012)
                box((0.08 * sc, 0.08 * sc, 0.08 * sc), trim, bevel=0, parent=Sg, loc=knee, rot=(0.6, 0.4, a))
        return Sg

    spider(0.64, 0.8, None, 2)
    h1 = hoop(grp('loom_a', B, lv_max=2), 0.52, 1.3, 0.42, barbs_min=2)
    rk = grp('rack', B, lv_min=2, loc=(0.5, -0.36, 0.64), rot=(0, 0, 0.4))
    for dx in (-0.1, 0.1):
        lathe([(0.1, 0.0), (0.1, 0.03), (0.05, 0.04), (0.075, 0.13), (0.05, 0.22), (0.1, 0.23), (0.1, 0.26)], 'silver', segs=7, parent=rk, loc=(dx, 0, 0))
    spider(0.64, 1.0, 3, 4, cannon=False)
    wc = grp('webcannon', B, lv_min=4, lv_max=4)
    xlathe([(0.07, 0.0), (0.09, 0.03), (0.08, 0.4), (0.12, 0.44), (0.12, 0.5), (0.07, 0.5)], 'steel', grp('wc_o', wc, loc=(0, -0.1, 1.2), rot=(0, 0, rad(-90))), segs=7, pitch=28)
    tube([(0, -0.1, 0.98), (0, -0.1, 1.2)], 0.04, 'brass', parent=wc, sides=5)
    L3 = grp('loom_b', B, lv_min=3, lv_max=4)
    h3 = hoop(L3, 0.68, 1.64, 0.46, barbs_min=0)
    for p_ in ((-0.34, -0.1, -0.3), (0.34, -0.1, -0.3), (0.0, -0.1, 0.36)): mine(h3, p_)
    for sx in (-1, 1): hoop(grp('loom_side', B, lv_min=4), 0.42, 1.32, 0.0, yaw=sx * rad(-58), barbs_min=0, lean=8).parent.location = (sx * 0.56, 0.36, 0)
    spider(0.64, 1.22, 5, None, plate_='obsidian', trim='gold', cannon=True)
    L5 = grp('loom_c', B, lv_min=5)
    h5 = hoop(L5, 0.86, 2.16, 0.5, barbs_min=0, crown=True, frame='gold', lean=12)
    for p_ in ((-0.44, -0.1, -0.36), (0.44, -0.1, -0.36), (0.0, -0.1, 0.5), (-0.3, -0.1, 0.3), (0.3, -0.1, 0.3)): mine(h5, p_)
    sphere(0.1, 'glow_red', parent=h5, loc=(0, -0.06, 0), segs=7, rings=5, glow=1.0, pulse=0.15, name='heart')
    return finish(m, OUT_T)


def sawdisc(teeth, r, h, material, parent=None, loc=(0, 0, 0), rot=(0, 0, 0), rake=0.5, depth=0.2, **tags):
    """Circular saw blade: raked (hooked) teeth cut into a flat disc, axis Z. Cheap enough to stack several."""
    pts = []
    for i in range(teeth):
        a0 = i / teeth * TAU; a1 = (i + rake) / teeth * TAU
        pts += [(math.cos(a0) * r * (1 + depth), math.sin(a0) * r * (1 + depth)), (math.cos(a1) * r, math.sin(a1) * r)]
    return plate(pts, h, material, bevel=0, parent=parent, loc=loc, rot=rot, name='saw', **tags)


def build_blade():
    """Bladewheel (Traps, accent slate steel with a blue lodestone). The drive engine for the orbiting blades (the blades
    themselves are drawn by the FX layer): an iron-banded oak drum houses the spring train, a brass crown gear turns a
    steel spindle, and a lodestone in the spindle head holds the blades in orbit. The saw discs on the spindle are the
    tower's own teeth and its idle life.
      L1  drum, crown gear, one saw disc, caged lodestone.
      L2  "Honed Edges / Third Blade": a second counter-turning disc and a ball governor.
      L3  "Buzzsaw / Wide Orbit": three upright buzzsaws on brackets round the drum.
      L4  "Diamond Saw / Blade Storm": a broad diamond-toothed disc, armour skirt, a gyroscope hoop round the lodestone.
      L5  "Eclipse Wheel / Singularity Wheel": a black eclipse disc with a burning blue rim floats over a taller spindle."""
    m = Model('blade'); B = m.base
    foundation(B, 0.86, 10, 'stone', 'stone_dark', seed=61, h=0.2, fill='stone_dark')
    lathe([(0.66, 0.18), (0.7, 0.3), (0.7, 0.7), (0.62, 0.76), (0.2, 0.78)], 'wood', segs=8, parent=B, rot=(0, 0, PI / 8), name='drum')
    for z in (0.28, 0.6): band(0.705, z, 0.09, 'iron', t=0.03, segs=8, parent=B, rot=(0, 0, PI / 8))
    ring_of(8, 0.7, lambda i, a, x, y: box((0.05, 0.06, 0.06), 'brass', bevel=0, parent=B, loc=(x, y, 0.645), rot=(0, 0, a)))
    gear(14, 0.5, 0.09, 'brass', parent=B, loc=(0, 0, 0.84), spin=-0.8, name='crown_gear')
    gear(6, 0.14, 0.1, 'iron', parent=grp('pin_o', B, loc=(0.62, -0.3, 0.84)), spin=2.8, name='pinion')
    lathe([(0.2, 0.78), (0.2, 0.92), (0.13, 0.96), (0.1, 1.0), (0.1, 1.5), (0.14, 1.53), (0.14, 1.58), (0.08, 1.6)], 'steel', segs=10, parent=B, name='spindle')

    def saw(z, r, teeth, sp, lo=None, hi=None, mat_='steel', tips=None):
        g = grp('saw', B, loc=(0, 0, z), lv_min=lo, lv_max=hi, spin=sp)
        sawdisc(teeth, r, 0.035, mat_, parent=g)
        lathe([(0.2, -0.04), (0.24, 0.0), (0.2, 0.04)], 'brass', segs=8, parent=g)
        ring_of(4, r * 0.55, lambda i, a, x, y: box((r * 0.42, 0.07, 0.045), 'dark_steel', bevel=0, parent=g, loc=(x, y, 0), rot=(0, 0, a)))           # lightening slots read as dark bars
        if tips: ring_of(teeth // 2, r * 1.12, lambda i, a, x, y: crystal(0.05, 0.2, tips, sides=4, parent=g, loc=(x - math.cos(a) * 0.08, y - math.sin(a) * 0.08, 0), rot=(0, PI / 2, a), waist=0.4))
    saw(1.2, 0.6, 14, 4.5, None, 3)
    saw(1.46, 0.42, 10, -6.0, 2, 3)
    # caged lodestone in the spindle head
    def lode(z, lo, hi, sc=1.0):
        g = grp('lode', B, loc=(0, 0, z), lv_min=lo, lv_max=hi)
        crystal(0.11 * sc, 0.34 * sc, 'glow_plasma', sides=6, parent=g, waist=0.5, glow=1.2, pulse=0.08, name='lodestone')
        for a in (0, 120, 240): tube([(math.cos(rad(a)) * 0.13, math.sin(rad(a)) * 0.13, 0.0), (math.cos(rad(a)) * 0.16 * sc, math.sin(rad(a)) * 0.16 * sc, 0.17 * sc), (0, 0, 0.36 * sc)], 0.018, 'brass', parent=g, sides=4)
        cone(0.05, 0.14, 'brass', parent=g, loc=(0, 0, 0.35 * sc), segs=6)
    lode(1.6, None, 1)
    gv = grp('governor_o', B, loc=(0, 0, 1.6), lv_min=2, lv_max=3)
    lode(1.6, 2, 3)
    G = grp('governor', gv, loc=(0, 0, 0.42), spin=3.2)
    for sx in (-1, 1):
        tube([(0, 0, 0.14), (sx * 0.26, 0, -0.04)], 0.018, 'steel', parent=G, sides=4); sphere(0.075, 'brass', parent=G, loc=(sx * 0.28, 0, -0.06), segs=7, rings=5)
    tube([(0, 0, -0.1), (0, 0, 0.2)], 0.025, 'steel', parent=G, sides=5)
    # L3+: three upright buzzsaws
    for a in (-90, 30, 150):
        c, s_ = math.cos(rad(a)), math.sin(rad(a))
        Bz = grp('buzz', B, lv_min=3)
        beam((c * 0.6, s_ * 0.6, 0.5), (c * 0.92, s_ * 0.92, 0.74), 0.09, 'iron', parent=Bz, bevel=0)
        O = grp('buzz_o', Bz, loc=(c * 0.95, s_ * 0.95, 0.78), rot=(PI / 2, 0, rad(a) + PI / 2))
        g = grp('buzz_s', O, spin=7.0); sawdisc(10, 0.24, 0.03, 'steel', parent=g); lathe([(0.07, -0.04), (0.07, 0.04)], 'brass', segs=6, parent=g)
    # L4+: armour skirt, taller spindle, diamond disc, gyroscope
    sk = grp('skirt', B, lv_min=4)
    for i in range(8):
        a = i * PI / 4 + PI / 8
        box((0.06, 0.42, 0.44), 'steel', bevel=0.015, parent=sk, loc=(math.cos(a) * 0.76, math.sin(a) * 0.76, 0.42), rot=(0, rad(10), a))
    lathe([(0.1, 1.56), (0.085, 1.62), (0.085, 2.05), (0.13, 2.08), (0.13, 2.14), (0.07, 2.16)], 'steel', segs=10, parent=sk)
    saw(1.25, 0.74, 16, 4.0, 4, None, mat_='silver', tips='crystal_ice')
    saw(1.62, 0.46, 10, -6.5, 4, None, mat_='steel')
    lode(2.16, 4, 4, 1.25)
    gy = grp('gyro_o', B, loc=(0, 0, 2.36), rot=(rad(28), 0, 0), lv_min=4, lv_max=4); torus(0.34, 0.028, 'brass', parent=grp('gyro', gy, spin=2.2), segs=18, tube=4)
    # L5: the eclipse wheel
    e5 = grp('eclipse_stem', B, lv_min=5)
    lathe([(0.07, 2.14), (0.06, 2.2), (0.05, 2.62), (0.09, 2.66), (0.0, 2.7)], 'gold', segs=8, parent=e5)
    for z in (1.0, 1.56, 2.08): band(0.1 if z < 2 else 0.13, z, 0.06, 'gold', t=0.03, segs=10, parent=e5)
    E = grp('eclipse_o', B, loc=(0, 0, 2.86), rot=(rad(24), 0, 0), lv_min=5); Ew = grp('eclipse', E, spin=1.6, bob=0.05)
    sawdisc(18, 0.62, 0.05, 'obsidian', parent=Ew, depth=0.16)
    torus(0.52, 0.04, 'glow_plasma', parent=Ew, segs=22, tube=5, glow=1.0, name='corona')
    crystal(0.14, 0.5, 'glow_plasma', sides=6, parent=Ew, loc=(0, 0, -0.25), waist=0.5, glow=1.2, pulse=0.08, name='lodestone')
    g2 = grp('gyro2_o', B, loc=(0, 0, 2.86), rot=(rad(62), rad(20), 0), lv_min=5); torus(0.72, 0.025, 'gold', parent=grp('gyro2', g2, spin=1.4), segs=22, tube=4)
    return finish(m, OUT_T)


# ════════════════════════════════════════ FUSIONS (levels 3–5 only) ════════════════════════════════════════
def _bloom(G, loc, sc, whorls, lean=22, heart='crystal_green', spadix=0.3):
    """Flower head shared by the fusion: whorls = [(count, length, width, pitch°, curl, material)]."""
    Hd = grp('bloom', G, loc=loc, rot=(rad(lean), 0, 0))
    for wi, (n, L, W, pitch, curl, mat_) in enumerate(whorls):
        for i in range(n):
            leaf(L * sc, W * sc, mat_, curl=curl, cup=0.24, thick=0 if wi else 0.04 * sc, nl=3, parent=Hd, rot=(0, rad(-pitch), (i + 0.5 * wi) / n * TAU), base=0.34, point=0.56,
                 tipw=0.1 if mat_ == 'obsidian' else 0.42)
    lathe([(0.16 * sc, -0.06 * sc), (0.2 * sc, 0.0), (0.16 * sc, 0.07 * sc), (0.07 * sc, spadix * sc * 0.8), (0.0, spadix * sc)], heart, segs=8, parent=Hd, name='pistil', glow=1.0, pulse=0.08)
    lathe([(0.05 * sc, -0.22 * sc), (0.14 * sc, -0.1 * sc), (0.21 * sc, -0.02 * sc), (0.17 * sc, 0.02 * sc)], 'leaf_dark', segs=6, parent=Hd, name='calyx')
    return Hd


def build_plague():
    """Plague Garden (fusion: Venom Bloom + Sap Sprayer; accent plague-violet over amber sap). The bloom has been grafted
    onto the sap works: a walled hexagonal bed whose corner vats brew amber sap, piped up the stem so the flower weeps
    sticky poison over everything in its aura. Does not aim; the vats bubble, the heart pulses, spores circle.
      L3  the dark rose on a sap-veined trunk, three corner vats.
      L4  briar ribs arch over the bed and three daughter blooms open between the vats; sap sacs hang under the rose.
      L5  a second, higher rose with a crystal heart grows through the first, crowned by a turning ring of spores."""
    m = Model('plague'); B = m.base
    foundation(B, 0.88, 11, 'stone_dark', 'basalt', seed=71, h=0.24)
    lathe([(0.6, 0.2), (0.64, 0.26), (0.7, 0.52), (0.78, 0.6), (0.78, 0.68), (0.7, 0.7), (0.66, 0.62)], 'stone', segs=6, parent=B, name='bed')
    lathe([(0.67, 0.6), (0.3, 0.68), (0, 0.7)], 'dirt', segs=6, parent=B)
    for i in range(3):                                                    # sap vats on alternate corners, lidded, piped to the stem
        a = i * TAU / 3 + PI / 6; c, s_ = math.cos(a), math.sin(a)
        lathe([(0.0, 0.0), (0.17, 0.02), (0.22, 0.14), (0.22, 0.36), (0.17, 0.44), (0.2, 0.47), (0.0, 0.5)], 'copper', segs=8, parent=B, loc=(c * 0.8, s_ * 0.8, 0.22))
        sphere(0.15, 'honey', parent=B, loc=(c * 0.8, s_ * 0.8, 0.72), segs=8, rings=5, squash=0.7, bob=0.02, bob_speed=3 + i, name='sap')
        band(0.22, 0.2, 0.06, 'iron', t=0.02, segs=8, parent=grp('vb', B, loc=(c * 0.8, s_ * 0.8, 0.22)))
        tube([(c * 0.62, s_ * 0.62, 0.6), (c * 0.4, s_ * 0.4, 0.86), (c * 0.14, s_ * 0.14, 0.9)], 0.04, 'copper', parent=B, sides=5)
        box((0.03, 0.05, 0.26), 'glow_void', bevel=0, parent=B, loc=(math.cos(a + PI / 3) * 0.61, math.sin(a + PI / 3) * 0.61, 0.44), rot=(0, rad(14), a + PI / 3))
    tr = [(0, 0, 0.64), (0.1, 0.05, 1.05), (-0.06, 0.04, 1.5), (0.0, -0.06, 1.9), (0, -0.12, 2.1)]
    tube(tr, 0.14, 'leaf_dark', parent=B, sides=7, r_end=0.09)
    tube([(p_[0] + 0.1, p_[1] - 0.08, p_[2]) for p_ in tr], 0.04, 'honey', parent=B, sides=4)                   # sap vein up the trunk
    _bloom(B, (0, -0.14, 2.18), 1.22, [(5, 0.34, 0.32, 58, 0.3, 'crystal_rose'), (6, 0.56, 0.48, 36, 0.22, 'petal_pink'), (7, 0.76, 0.5, 10, -0.12, 'petal_pink'), (7, 0.95, 0.3, -5, -0.1, 'obsidian')], spadix=0.36)
    for a in (200, -20):
        leaf(0.7, 0.36, 'leaf', curl=-0.28, cup=0.12, parent=B, loc=(math.cos(rad(a)) * 0.2, math.sin(rad(a)) * 0.2, 0.7), rot=(0, rad(-38), rad(a)), nl=4)
    motes = grp('motes', B, loc=(0, -0.14, 2.0), lv_max=4, spin=0.7, bob=0.04)
    ring_of(5, 0.8, lambda i, a, x, y: sphere(0.05, 'glow_poison', parent=motes, loc=(x, y, 0.1 * (i % 2)), segs=5, rings=3))
    # L4+
    g4 = grp('overgrowth', B, lv_min=4)
    for i in range(3):
        a = i * TAU / 3 - PI / 6; c, s_ = math.cos(a), math.sin(a)
        pts = [(c * 0.94, s_ * 0.94, 0.0), (c * 1.04, s_ * 1.04, 0.6), (c * 1.0, s_ * 1.0, 1.2), (c * 0.8, s_ * 0.8, 1.7), (c * 0.55, s_ * 0.55, 1.95)]
        tube(pts, 0.09, 'wood_dark', parent=g4, sides=5, r_end=0.02)
        for k in (1, 2, 3): cone(0.045, 0.2, 'bone', parent=g4, loc=pts[k], rot=(rad(70) * -s_, rad(70) * c, 0), segs=4)
        tube([(c * 0.3, s_ * 0.3, 0.66), (c * 0.56, s_ * 0.56, 0.95), (c * 0.6, s_ * 0.6 - 0.06, 1.12)], 0.05, 'leaf_dark', parent=g4, sides=5)
        _bloom(g4, (c * 0.6, s_ * 0.6 - 0.08, 1.2), 0.62, [(5, 0.5, 0.48, 30, 0.2, 'petal_pink')], lean=30, spadix=0.2)
    sacs = grp('sacs', B, lv_min=4, loc=(0, -0.14, 1.86), spin=0.5)
    ring_of(5, 0.46, lambda i, a, x, y: sphere(0.1, 'honey', parent=sacs, loc=(x, y, 0.06 * (i % 2)), segs=7, rings=5, squash=1.3))
    # L5
    g5 = grp('second_rose', B, lv_min=5)
    tube([(0, -0.12, 2.1), (0.06, -0.02, 2.5), (0, -0.14, 2.9), (0, -0.2, 3.02)], 0.09, 'leaf_dark', parent=g5, sides=6, r_end=0.06)
    _bloom(g5, (0, -0.22, 3.08), 0.95, [(5, 0.34, 0.32, 62, 0.3, 'crystal_arcane'), (7, 0.56, 0.46, 36, 0.22, 'petal_pink'), (8, 0.84, 0.3, 4, -0.1, 'obsidian')], heart='glow_void', spadix=0.5)
    crown = grp('spores', B, loc=(0, -0.2, 3.2), lv_min=5, spin=0.9, bob=0.06)
    ring_of(7, 0.85, lambda i, a, x, y: sphere(0.07, 'glow_void', parent=crown, loc=(x, y, 0.12 * math.sin(a * 2)), segs=6, rings=4))
    return finish(m, OUT_F)


def build_factory():
    """Golden Factory (fusion: Honey Hive + Clockwork Workshop; accent honey-gold). A saw-toothed workshop hall built
    round a great straw hive: honey is piped from the skep into the hall, where it is pressed into coin and wound into
    clockwork helpers that leave by the front chute. Summoner and farm, so nothing aims: gears turn, the stack puffs.
      L3  hall with a two-bay sawtooth roof, the skep, one stack, the main drive gear on the gable.
      L4  a brass honey tank on legs piped into the roof, a second taller stack, a helper on the chute.
      L5  gilded roof, a turning honeycomb crest above the gable and a third stack — the whole works crowned."""
    m = Model('factory'); B = m.base
    foundation(B, 0.9, 12, 'stone', 'stone_dark', seed=81, h=0.22, fill='stone_dark')
    box((1.1, 0.95, 0.9), 'sandstone', bevel=0.04, parent=B, loc=(0.08, 0.08, 0.66), name='hall')
    box((1.18, 1.03, 0.1), 'stone_light', bevel=0.03, parent=B, loc=(0.08, 0.08, 0.26))
    for bx, lo in ((-0.2, None), (0.36, None)):                           # sawtooth roof bays: glazed north lights
        g = grp('bay', B, loc=(bx, 0.08, 1.1))
        plate([(-0.28, 0.0), (0.28, 0.0), (0.28, 0.12), (-0.28, 0.48)], 1.0, 'clay', bevel=0, parent=g, rot=(PI / 2, 0, 0), lv_max=4, name='roof')
        plate([(-0.28, 0.0), (0.28, 0.0), (0.28, 0.12), (-0.28, 0.48)], 1.0, 'gold', bevel=0, parent=g, rot=(PI / 2, 0, 0), lv_min=5, name='roof_gilt')
        box((0.03, 0.84, 0.3), 'honey', bevel=0, parent=g, loc=(-0.292, 0, 0.26))
    # gable front (towards the road): door, chute, hex windows, drive gear
    box((0.34, 0.06, 0.46), 'wood_dark', bevel=0.02, parent=B, loc=(0.3, -0.41, 0.46))
    box((0.4, 0.5, 0.05), 'wood', bevel=0.012, parent=B, loc=(0.3, -0.62, 0.3), rot=(rad(-14), 0, 0))
    for hx, hz in ((-0.3, 0.86), (-0.1, 0.72), (-0.3, 0.58)):
        lathe([(0.1, 0.0), (0.1, 0.03)], 'honey', segs=6, parent=B, loc=(hx, -0.41, hz), rot=(PI / 2, 0, 0)); lathe([(0.12, 0.0), (0.12, 0.02)], 'brass', segs=6, parent=B, loc=(hx, -0.4, hz), rot=(PI / 2, 0, 0))
    gear(12, 0.26, 0.07, 'brass', parent=grp('gear_o', B, loc=(0.3, -0.44, 0.98), rot=(PI / 2, 0, 0)), spin=1.2, name='drive')
    gear(7, 0.13, 0.07, 'iron', parent=grp('gear_o2', B, loc=(0.02, -0.44, 1.02), rot=(PI / 2, 0, 0)), spin=-2.06, name='idler')
    # the skep (straw hive) on the left, with its landing board and pipe into the hall
    sk = grp('skep', B, loc=(-0.6, -0.3, 0.22))
    lathe([(0.3, 0.0), (0.33, 0.08), (0.33, 0.16), (0.31, 0.17), (0.31, 0.3), (0.28, 0.31), (0.27, 0.44), (0.23, 0.45), (0.2, 0.56), (0.15, 0.57), (0.1, 0.66), (0.0, 0.7)], 'petal_gold', segs=10, parent=sk)
    box((0.14, 0.05, 0.12), 'wood_dark', bevel=0.02, parent=sk, loc=(0, -0.31, 0.1)); box((0.24, 0.14, 0.03), 'wood', bevel=0.008, parent=sk, loc=(0, -0.36, 0.03))
    tube([(-0.6, -0.3, 0.9), (-0.6, -0.2, 1.06), (-0.44, -0.06, 1.1)], 0.045, 'brass', parent=B, sides=5)
    bees = grp('bees', B, loc=(-0.6, -0.3, 1.2), spin=2.2, bob=0.05)
    ring_of(3, 0.3, lambda i, a, x, y: sphere(0.05, 'petal_gold', parent=bees, loc=(x, y, 0.06 * i), segs=5, rings=3, squash=0.7))

    def stack(x, y, h, r, lo):
        g = grp('stack', B, lv_min=lo) if lo else B
        lathe([(r * 1.3, 0.0), (r * 1.3, 0.08), (r, 0.12), (r * 0.82, h - 0.14), (r * 1.05, h - 0.1), (r * 1.05, h), (r * 0.7, h)], 'clay', segs=8, parent=g, loc=(x, y, 1.1))
        band(r * 0.9, h * 0.6, 0.06, 'gold', t=0.02, segs=8, parent=grp('sb', g, loc=(x, y, 1.1)))
        pf = grp('puff', B, loc=(x, y, 1.1 + h + 0.12), lv_min=lo, bob=0.06, bob_speed=2.4, pulse=0.12)
        sphere(r * 1.1, 'cloth_white', parent=pf, segs=7, rings=5); sphere(r * 0.8, 'cloth_white', parent=pf, loc=(r * 0.7, 0.04, 0.16), segs=6, rings=4)
    stack(0.5, 0.42, 1.0, 0.13, None); stack(0.12, 0.46, 1.45, 0.15, 4); stack(-0.26, 0.42, 1.85, 0.16, 5)
    g4 = grp('tank', B, lv_min=4)
    lathe([(0.0, 0.0), (0.2, 0.03), (0.26, 0.12), (0.26, 0.46), (0.2, 0.56), (0.06, 0.6), (0.0, 0.6)], 'brass', segs=10, parent=g4, loc=(-0.55, 0.42, 0.95))
    lathe([(0.265, 0.2), (0.275, 0.22), (0.275, 0.36), (0.265, 0.38)], 'honey', segs=10, parent=g4, loc=(-0.55, 0.42, 0.95), cap=False)
    for a in (45, 135, 225, 315): tube([(-0.55 + math.cos(rad(a)) * 0.22, 0.42 + math.sin(rad(a)) * 0.22, 0.24), (-0.55 + math.cos(rad(a)) * 0.2, 0.42 + math.sin(rad(a)) * 0.2, 1.0)], 0.03, 'iron', parent=g4, sides=4)
    tube([(-0.55, 0.42, 1.55), (-0.5, 0.36, 1.7), (-0.3, 0.2, 1.62)], 0.04, 'brass', parent=g4, sides=5)
    hb = grp('helper', g4, loc=(0.3, -0.72, 0.3), bob=0.03, bob_speed=3.0)                                       # a wound-up helper leaving by the chute
    lathe([(0.0, 0.0), (0.1, 0.02), (0.13, 0.12), (0.11, 0.24), (0.0, 0.28)], 'gold', segs=7, parent=hb)
    sphere(0.08, 'brass', parent=hb, loc=(0, 0, 0.34), segs=6, rings=4); tube([(-0.02, 0.1, 0.18), (-0.02, 0.2, 0.18)], 0.02, 'iron', parent=hb, sides=4); box((0.02, 0.03, 0.12), 'iron', bevel=0, parent=hb, loc=(-0.02, 0.2, 0.18))
    g5 = grp('crest_post', B, lv_min=5)
    tube([(0.08, -0.38, 1.5), (0.08, -0.38, 2.25)], 0.035, 'gold', parent=g5, sides=6)
    for bx in (-0.2, 0.36): tube([(bx - 0.28, -0.42, 1.58), (bx - 0.28, 0.58, 1.58)], 0.03, 'gold', parent=g5, sides=4)
    co = grp('crest_o', B, loc=(0.08, -0.38, 2.6), lv_min=5); cr = grp('crest', co, spin=0.9)
    for (cx, cz) in ((0, 0), (0.0, 0.3), (0.0, -0.3), (0.26, 0.15), (0.26, -0.15), (-0.26, 0.15), (-0.26, -0.15)):
        lathe([(0.17, -0.04), (0.17, 0.04)], 'gold', segs=6, parent=cr, loc=(cx, 0, cz), rot=(PI / 2, 0, 0)); lathe([(0.12, -0.05), (0.12, 0.05)], 'honey', segs=6, parent=cr, loc=(cx, 0, cz), rot=(PI / 2, 0, 0))
    return finish(m, OUT_F)


def build_lance():
    """Orbital Lance (fusion: Hawk Sniper + Rail Gunner; accent pale steel with a blue beam). The hawk's eye married to
    the rail: a long rail lance raked at the sky on the rail pedestal, steered by a clockwork hawk that rides the
    breech with its wings spread as stabilising vanes. It fires along a line across the whole map.
      L3  twin-rail lance, the hawk on the breech, ranging scope.
      L4  a third rail and charging hoops lengthen the lance; a relay satellite circles overhead.
      L5  gilded: a three-tine focusing crown at the muzzle round a bright core, and a second, counter-turning relay."""
    m = Model('lance'); B = m.base
    foundation(B, 0.86, 11, 'stone', 'stone_dark', seed=91, h=0.22, fill='stone_dark')
    lathe([(0.62, 0.2), (0.62, 0.3), (0.52, 0.34), (0.38, 0.5), (0.3, 1.1), (0.36, 1.16), (0.42, 1.22), (0.42, 1.3), (0.34, 1.32)], 'steel', segs=8, parent=B, rot=(0, 0, PI / 8))
    band(0.335, 0.72, 0.1, 'dark_steel', t=0.03, segs=8, parent=B, rot=(0, 0, PI / 8))
    for a in (30, 150, 270):
        c, s_ = math.cos(rad(a)), math.sin(rad(a))
        beam((c * 0.32, s_ * 0.32, 1.0), (c * 0.92, s_ * 0.92, 0.14), 0.09, 'dark_steel', h=0.07, parent=B, bevel=0)
        lathe([(0.14, 0), (0.16, 0.03), (0.1, 0.09)], 'brass', segs=6, parent=B, loc=(c * 0.92, s_ * 0.92, 0.02))

    def relay(z, R, sp, lo, tilt):
        O = grp('relay_o', B, loc=(0, 0, z), rot=(rad(tilt), 0, 0), lv_min=lo); S = grp('relay', O, spin=sp)
        torus(R, 0.012, 'brass', parent=S, segs=24, tube=3)
        g = grp('sat', S, loc=(R, 0, 0))
        lathe([(0.0, -0.1), (0.07, -0.06), (0.08, 0.06), (0.0, 0.1)], 'silver', segs=6, parent=g)
        for sy in (-1, 1): plate([(0.0, 0.03), (0.0, 0.3), (0.12, 0.3), (0.12, 0.03)], 0.012, 'cloth_blue', bevel=0, parent=g, loc=(-0.06, sy * 0.05 - (0.33 if sy < 0 else 0), 0))
        sphere(0.035, 'glow_plasma', parent=g, loc=(0, 0, -0.12), segs=5, rings=3)
    relay(2.5, 1.12, 0.8, 4, 12); relay(2.9, 0.9, -1.1, 5, -16)

    T = m.make_turret(0.0); el = 38; G = grp('cradle', T, loc=(0, 0, 1.32))
    lathe([(0.32, 0.0), (0.38, 0.03), (0.38, 0.09), (0.28, 0.12)], 'dark_steel', segs=12, parent=G)
    for sy in (-1, 1):
        plate([(-0.3, 0.1), (0.32, 0.1), (0.16, 0.56), (-0.14, 0.56)], 0.06, 'steel', bevel=0, parent=G, loc=(0, sy * 0.27, 0), rot=(PI / 2, 0, 0))
        lathe([(0.1, -0.03), (0.1, 0.03), (0.05, 0.05)], 'brass', segs=8, parent=G, loc=(0.0, sy * 0.32, 0.44), rot=(-sy * PI / 2, 0, 0))
    E = grp('elev', G, loc=(0, 0, 0.44), rot=(0, rad(-el), 0)); K = grp('lance', E, recoil=0.22)
    box((0.5, 0.36, 0.34), 'dark_steel', bevel=0.03, parent=K, loc=(-0.14, 0, 0)); box((0.24, 0.3, 0.28), 'iron', bevel=0.03, parent=K, loc=(-0.54, 0, -0.02))

    def rails(L, offs, lo, hi, hoops, gilt=False):
        g = grp('rails', K, lv_min=lo, lv_max=hi)
        for oy, oz in offs: beam((0.05, oy, oz), (L, oy, oz), 0.1, 'silver', h=0.07, parent=g, bevel=0.012)
        box((L - 0.12, 0.13, 0.06), 'glow_plasma', bevel=0, parent=g, loc=(L / 2 + 0.06, 0, 0.0), glow=1.2, name='charge')
        n = int((L - 0.3) / 0.3)
        for i in range(n + 1): xlathe([(0.16, -0.035), (0.185, -0.02), (0.185, 0.02), (0.16, 0.035)], 'brass' if i % 2 == 0 else 'dark_steel', g, loc=(0.34 + i * (L - 0.44) / max(1, n), 0, 0), segs=8, cap=False)
        for x in hoops:
            xlathe([(0.27, -0.03), (0.31, 0.0), (0.27, 0.03)], 'gold' if gilt else 'steel', g, loc=(x, 0, 0), segs=12, cap=False)
            xlathe([(0.24, -0.015), (0.265, 0.0), (0.24, 0.015)], 'glow_plasma', g, loc=(x, 0, 0), segs=12, cap=False)
        if gilt:
            for k in range(3):
                a = k * TAU / 3 + PI / 2
                tube([(L - 0.1, math.cos(a) * 0.17, math.sin(a) * 0.17), (L + 0.2, math.cos(a) * 0.26, math.sin(a) * 0.26), (L + 0.46, math.cos(a) * 0.1, math.sin(a) * 0.1)], 0.035, 'gold', parent=g, sides=5, r_end=0.012)
            sphere(0.11, 'glow_plasma', parent=g, loc=(L + 0.22, 0, 0), segs=8, rings=5, glow=1.5, pulse=0.12, name='focus')
        grp('muzzle', g, loc=(L + (0.3 if gilt else 0.08), 0, 0))
    rails(1.7, [(0, 0.085), (0, -0.085)], None, 3, [])
    rails(2.1, [(0, 0.11), (-0.1, -0.07), (0.1, -0.07)], 4, 4, [1.3, 1.75])
    rails(2.1, [(0, 0.11), (-0.1, -0.07), (0.1, -0.07)], 5, None, [0.9, 1.3, 1.7], gilt=True)
    xlathe([(0.045, 0.0), (0.055, 0.02), (0.055, 0.26), (0.075, 0.3), (0.075, 0.5), (0.06, 0.5)], 'brass', K, loc=(0.0, -0.24, 0.12), segs=8)
    # the hawk rides the breech (it recoils with the lance, so it needs no lunge of its own)
    _hawk(K, (-0.2, 0, 0.17), 1.0, 'spread', body='silver', flight='steel', covert='cloth_blue', beak='gold', eye='glow_plasma', lunge=False, lv_max=4)
    _hawk(K, (-0.2, 0, 0.17), 1.12, 'displayed', body='gold', flight='silver', covert='gold', beak='dark_steel', eye='glow_plasma', crest='gold', lunge=False, lv_min=5)
    return finish(m, OUT_F)


# ════════════════════════════════════════ HEROES (visual level = 1 + floor(heroLevel / 5)) ════════════════════════════════════════
def _plinth(B, accent, seed):
    """Heroes stand on a low turned plinth with a band in their colour (keeps them the same footprint as a tower)."""
    stone_ring(0.8, 10, 'stone', h=0.16, depth=0.26, parent=B, seed=seed, alt='stone_dark')
    lathe([(0.7, 0.0), (0.7, 0.14), (0.56, 0.2), (0.52, 0.32), (0.58, 0.36), (0.58, 0.42), (0.3, 0.42)], 'stone_light', segs=8, parent=B, rot=(0, 0, PI / 8), name='plinth')
    band(0.535, 0.22, 0.08, accent, t=0.02, segs=8, parent=B, rot=(0, 0, PI / 8))


def _figure(G, tunic, hose, skin='sandstone', boots='leather', belt='leather', hands=None, sc=1.0, skirt=0.26):
    """Stylised storybook figure facing +X, feet at the group origin; chunky head and hands so it reads from the game camera.
    hands = ((x, y, z), (x, y, z)) for the right (−Y) and left (+Y) hand. Returns the head centre."""
    F = grp('figure', G); F.scale = (sc, sc, sc)
    for sy in (-1, 1):
        tube([(0.0, sy * 0.11, 0.78), (0.02, sy * 0.13, 0.14)], 0.095, hose, parent=F, sides=6, r_end=0.075)
        box((0.26, 0.15, 0.14), boots, bevel=0.03, parent=F, loc=(0.05, sy * 0.13, 0.07))
    lathe([(0.2, 0.6), (skirt, 0.68), (0.21, 0.86), (0.2, 0.98), (0.26, 1.2), (0.2, 1.3), (0.09, 1.34)], tunic, segs=8, parent=F, scale=(0.82, 1.0, 1.0), name='torso')
    band(0.2, 0.86, 0.08, belt, t=0.03, segs=8, parent=F, scale=(0.82, 1.0, 1.0))
    hd = Vector((0.02, 0, 1.52))
    lathe([(0.0, -0.2), (0.13, -0.17), (0.2, -0.04), (0.2, 0.06), (0.14, 0.17), (0.0, 0.21)], skin, segs=9, parent=F, loc=hd, name='head')
    box((0.04, 0.05, 0.05), skin, bevel=0.012, parent=F, loc=hd + Vector((0.2, 0, -0.03)))                         # nose
    for sy in (-1, 1): box((0.02, 0.04, 0.05), 'basalt', bevel=0, parent=F, loc=hd + Vector((0.185, sy * 0.075, 0.03)))
    hands = hands or ((0.1, -0.36, 0.8), (0.1, 0.36, 0.8))
    for sy, hp in zip((-1, 1), hands):
        sh = Vector((0.0, sy * 0.27, 1.2)); hp = Vector(hp); el = (sh + hp) / 2 + Vector((-0.06, sy * 0.06, -0.08))
        tube([sh, el, hp], 0.075, tunic, parent=F, sides=6, r_end=0.06); sphere(0.08, skin, parent=F, loc=hp, segs=6, rings=4)
        sphere(0.1, tunic, parent=F, loc=sh, segs=6, rings=4)
    return F, hd


def build_mossa():
    """Captain Mossa (hero, ranger of the Verdant Vale; accent leaf-green). An archer at full draw on her plinth: hooded
    green tunic, longbow, quiver. She turns to face her mark (the whole figure is the turret).
      L1  hooded ranger with a yew longbow.
      L2  (hero level 5, sees hidden slimes) leaf pauldrons, a hawk-feather in the hood and a heavier recurved bow.
      L3  (level 10, Overgrowth) a leaf cloak and thorn vines climbing the plinth.
      L4  (level 15) a gilded war-bow with a glowing thorn arrow and a captain's circlet.
      L5  (level 20) the Vale answers: a turning ring of leaves round her and living antlers on the hood."""
    m = Model('mossa'); B = m.base; _plinth(B, 'leaf', 3)
    v3 = grp('vines', B, lv_min=3)
    for a0 in (0, 120, 240):
        pts = [(math.cos(rad(a0 + t * 150)) * (0.72 - 0.2 * t), math.sin(rad(a0 + t * 150)) * (0.72 - 0.2 * t), 0.02 + t * 0.44) for t in (0, 0.25, 0.5, 0.75, 1)]
        tube(pts, 0.045, 'leaf_dark', parent=v3, sides=5, r_end=0.02)
        for k in (1, 3): leaf(0.2, 0.1, 'leaf', curl=0.2, thick=0.02, nl=2, parent=v3, loc=pts[k], rot=(0, rad(-40), rad(a0 + k * 60)))
    au = grp('aura', B, loc=(0, 0, 1.3), lv_min=5, spin=0.9, bob=0.06)
    ring_of(7, 0.92, lambda i, a, x, y: leaf(0.3, 0.14, 'crystal_green' if i % 2 else 'leaf', curl=0.3, thick=0.03, nl=2, parent=au, loc=(x, y, 0.25 * math.sin(a * 2)), rot=(0.5, rad(-20), a + PI / 2)))
    T = m.make_turret(0.0); G = grp('hero', T, loc=(0, 0, 0.42))
    F, hd = _figure(G, 'leaf', 'leather', hands=((0.0, -0.2, 1.26), (0.5, 0.14, 1.26)), sc=1.02)
    lathe([(0.21, -0.08), (0.23, 0.04), (0.17, 0.2), (0.06, 0.3), (0.0, 0.36)], 'leaf_dark', segs=8, parent=F, loc=hd + Vector((-0.04, 0, 0.0)), rot=(0, rad(-18), 0), name='hood')
    xlathe([(0.07, 0.0), (0.08, 0.02), (0.07, 0.5), (0.0, 0.5)], 'leather', F, loc=(-0.26, -0.1, 0.84), segs=6, pitch=62)                      # quiver
    for k in (-1, 0, 1): leaf(0.14, 0.05, 'cloth_white', thick=0.02, nl=2, parent=F, loc=(-0.02 + k * 0.03, -0.1 + k * 0.03, 1.3), rot=(0, rad(-70), 0.3 * k))

    def bow(R, mat_, lo, hi, arrow='bone', glow=False):
        Bw = grp('bow', F, lv_min=lo, lv_max=hi, recoil=0.05)
        pts = arc(0.52 - R, 1.26, R, -72, 72, n=8, y=0.14)
        tube(pts, 0.035, mat_, parent=Bw, sides=5); tube([pts[0], (0.0, -0.18, 1.26), pts[-1]], 0.008, 'cloth_white', parent=Bw, sides=3)
        xlathe([(0.012, 0.0), (0.012, 0.62)], 'wood_light', Bw, loc=(0.0, -0.18, 1.26), segs=4).rotation_euler = (0, PI / 2, math.atan2(0.32, 0.62))
        crystal(0.045, 0.16, arrow, sides=4, parent=Bw, loc=(0.6, 0.13, 1.26), rot=(0, PI / 2, 0), waist=0.3, **({'glow': 1.2} if glow else {}))
        grp('muzzle', Bw, loc=(0.78, 0.14, 1.26))
    bow(0.52, 'wood', None, 1); bow(0.62, 'wood_dark', 2, 3, arrow='steel'); bow(0.7, 'gold', 4, None, arrow='crystal_green', glow=True)
    g2 = grp('pauldrons', F, lv_min=2)
    for sy in (-1, 1): leaf(0.3, 0.24, 'leaf_dark', curl=-0.3, cup=0.3, thick=0.04, nl=3, parent=g2, loc=(0, sy * 0.2, 1.3), rot=(0, rad(-10), sy * PI / 2))
    leaf(0.4, 0.09, 'bronze', curl=0.2, thick=0.02, nl=3, parent=g2, loc=hd + Vector((-0.1, 0.14, 0.14)), rot=(0, rad(-75), 2.6))
    g3 = grp('cloak', F, lv_min=3)
    lathe_arc([(0.2, 1.3), (0.25, 1.0), (0.31, 0.55), (0.34, 0.3)], 'leaf_dark', rad(118), rad(242), segs=5, thick=0.04, parent=g3)
    g4 = grp('circlet', F, lv_min=4); band(0.2, 0.0, 0.05, 'gold', t=0.025, segs=9, parent=g4, loc=hd + Vector((0.01, 0, 0.06)))
    crystal(0.04, 0.12, 'crystal_green', sides=4, parent=g4, loc=hd + Vector((0.22, 0, 0.04)))
    g5 = grp('antlers', F, lv_min=5)
    for sy in (-1, 1):
        base = hd + Vector((-0.02, sy * 0.12, 0.26))
        tube([base, base + Vector((-0.04, sy * 0.16, 0.24)), base + Vector((0.02, sy * 0.24, 0.5))], 0.035, 'bone', parent=g5, sides=5, r_end=0.012)
        tube([base + Vector((-0.04, sy * 0.16, 0.24)), base + Vector((0.14, sy * 0.2, 0.36))], 0.025, 'bone', parent=g5, sides=4, r_end=0.01)
        tube([base + Vector((-0.02, sy * 0.1, 0.14)), base + Vector((0.12, sy * 0.1, 0.22))], 0.022, 'bone', parent=g5, sides=4, r_end=0.01)
    return finish(m, OUT_H)


def build_vex():
    """Volt Vex (hero, mad inventor; accent lightning-yellow). A wiry inventor in a white lab coat and brass goggles,
    aiming a lightning rod wired to the accumulator on his back. He turns to face his target; the rod tip flares.
      L1  coat, goggles, hand rod and a small copper accumulator pack.
      L2  (level 5) a taller pack with a spark-gap mast and insulator rings on the rod.
      L3  (level 10, Thunderdome) twin Tesla coils rise from the pack over his shoulders.
      L4  (level 15) a charged brass hoop arcs between the coils, and a heavier forked rod.
      L5  (level 20) a turning halo of ball lightning and a gilded storm-rod."""
    m = Model('vex'); B = m.base; _plinth(B, 'glow_electric', 5)
    for a in (40, 160, 280): lathe([(0.07, 0.0), (0.09, 0.03), (0.05, 0.1), (0.07, 0.13), (0.05, 0.2), (0.0, 0.22)], 'copper', segs=6, parent=B, loc=(math.cos(rad(a)) * 0.63, math.sin(rad(a)) * 0.63, 0.14))
    halo = grp('halo_o', B, loc=(0, 0, 2.75), lv_min=5); Hh = grp('halo', halo, spin=1.6, bob=0.05)
    torus(0.62, 0.02, 'gold', parent=Hh, segs=22, tube=4); ring_of(5, 0.62, lambda i, a, x, y: sphere(0.09, 'glow_electric', parent=Hh, loc=(x, y, 0), segs=6, rings=4))
    T = m.make_turret(0.0); G = grp('hero', T, loc=(0, 0, 0.42))
    F, hd = _figure(G, 'cloth_white', 'dark_steel', hands=((0.46, -0.2, 1.2), (0.3, 0.14, 1.0)), boots='basalt', belt='leather', skirt=0.3)
    lathe_arc([(0.21, 0.98), (0.26, 0.7), (0.3, 0.42)], 'cloth_white', rad(60), rad(300), segs=7, thick=0.03, parent=F, name='coat_tails')
    for k, a in enumerate((-70, -35, 0, 35, 70, 120, 180, 240)):            # wild hair
        leaf(0.22, 0.1, 'silver', curl=0.3, thick=0.03, nl=2, parent=F, loc=hd + Vector((-0.03, 0, 0.12)), rot=(0, rad(-62 + 14 * (k % 2)), rad(a + 180)))
    for sy in (-1, 1):
        xlathe([(0.06, 0.0), (0.075, 0.02), (0.075, 0.07), (0.06, 0.08)], 'brass', F, loc=hd + Vector((0.15, sy * 0.085, 0.04)), segs=7)
        sphere(0.05, 'glow_plasma', parent=F, loc=hd + Vector((0.225, sy * 0.085, 0.04)), segs=5, rings=3, squash=0.6)
    band(0.2, 0.0, 0.05, 'leather', t=0.015, segs=9, parent=F, loc=hd + Vector((0, 0, 0.015)))

    def rod(L, mat_, lo, hi, fork=False):
        R = grp('rod', F, lv_min=lo, lv_max=hi, recoil=0.06)
        p0 = Vector((0.32, -0.16, 1.02)); d = Vector((0.82, -0.12, 0.42)).normalized()
        tube([p0, p0 + d * L], 0.03, mat_, parent=R, sides=6)
        for f in (0.45, 0.6, 0.75): sphere(0.06, 'bone', parent=R, loc=p0 + d * L * f, segs=6, rings=3, squash=0.5)
        tip = p0 + d * (L + 0.06)
        if fork:
            for sz in (-1, 1): tube([p0 + d * L * 0.86, p0 + d * L + Vector((0, 0, sz * 0.14)), tip + Vector((0.08, 0, sz * 0.1))], 0.02, mat_, parent=R, sides=4)
        sphere(0.08 if not fork else 0.11, 'glow_electric', parent=R, loc=tip, segs=7, rings=5, glow=1.5, pulse=0.1, name='spark')
        grp('muzzle', R, loc=tip)
    rod(0.6, 'copper', None, 3); rod(0.78, 'brass', 4, 4, fork=True); rod(0.86, 'gold', 5, None, fork=True)
    # accumulator pack
    box((0.2, 0.36, 0.42), 'copper', bevel=0.04, parent=F, loc=(-0.26, 0, 1.06))
    for sy in (-1, 1): tube([(-0.18, sy * 0.14, 1.26), (0.04, sy * 0.2, 1.3), (0.1, sy * 0.18, 1.1)], 0.025, 'leather', parent=F, sides=4)
    tube([(-0.28, -0.12, 0.9), (-0.1, -0.34, 0.86), (0.2, -0.3, 0.98), (0.32, -0.16, 1.02)], 0.022, 'basalt', parent=F, sides=4)                       # cable to the rod
    g2 = grp('mast', F, lv_min=2)
    box((0.22, 0.4, 0.2), 'copper', bevel=0.04, parent=g2, loc=(-0.26, 0, 1.36)); tube([(-0.28, 0, 1.44), (-0.28, 0, 1.96)], 0.022, 'brass', parent=g2, sides=5)
    sphere(0.06, 'glow_electric', parent=g2, loc=(-0.28, 0, 1.98), segs=6, rings=4)
    g3 = grp('coils', F, lv_min=3)
    for sy in (-1, 1):
        lathe([(0.06, 0.0), (0.09, 0.04), (0.075, 0.08), (0.09, 0.14), (0.075, 0.2), (0.09, 0.26), (0.075, 0.32), (0.09, 0.38), (0.06, 0.44), (0.03, 0.56)], 'copper', segs=7, parent=g3, loc=(-0.3, sy * 0.3, 1.4), rot=(sy * rad(-12), 0, 0))
        torus(0.1, 0.045, 'brass', parent=g3, loc=(-0.3, sy * 0.42, 2.0), segs=10, tube=5)
        tube([(-0.28, sy * 0.16, 1.3), (-0.3, sy * 0.3, 1.4)], 0.035, 'brass', parent=g3, sides=4)
    g4 = grp('hoop', F, lv_min=4)
    tube(arc(0, 2.0, 0.42, 0, 180, n=8, y=-0.3, plane='YZ'), 0.028, 'glow_electric', parent=g4, sides=4, glow=1.0, name='arc')
    return finish(m, OUT_H)


def build_ladle():
    """Sir Ladle (hero, retired royal chef; accent stock-pot orange). A stout knight-chef beside his cauldron: tall white
    toque, apron over mail, and a ladle the size of a mace. He stuns with a slam all round him, so he does not aim —
    he stands square to the road while the soup simmers and he bobs on his heels.
      L1  chef with a wooden-handled ladle and a small iron cauldron over embers.
      L2  (level 5, income) a pot-lid buckler and a string of sausages on the cauldron; a taller toque.
      L3  (level 10, Big Stir) a bigger copper cauldron, soup boiling over, the fire built up.
      L4  (level 15) frying-pan pauldrons, a steel great-ladle.
      L5  (level 20) the golden ladle and a crowned toque, with a turning ring of soup-drops and vegetables."""
    m = Model('ladle'); B = m.base; _plinth(B, 'copper', 7)
    G = grp('hero', B, loc=(-0.16, 0.04, 0.42), rot=(0, 0, rad(-80))); Bo = grp('bobber', G, bob=0.02, bob_speed=2.4)
    F, hd = _figure(Bo, 'cloth_white', 'iron', hands=((0.26, -0.34, 1.0), (0.3, 0.3, 0.92)), boots='dark_steel', belt='clay', sc=1.0, skirt=0.33)
    F.scale = (1.0, 1.16, 1.0)
    lathe_arc([(0.215, 1.22), (0.22, 0.96), (0.3, 0.6), (0.31, 0.5)], 'clay', rad(-55), rad(55), segs=5, thick=0.02, parent=F, name='apron').scale = (0.82, 1, 1)
    leaf(0.2, 0.3, 'wood_dark', curl=-0.5, cup=-0.3, thick=0.04, nl=2, parent=F, loc=hd + Vector((0.15, 0, -0.07)), rot=(0, rad(20), 0), base=0.9, point=0.5, tipw=0.5)        # moustache

    def toque(h, lo, hi, crown=False):
        Tq = grp('toque', F, loc=hd + Vector((0, 0, 0.12)), lv_min=lo, lv_max=hi)
        lathe([(0.2, 0.0), (0.21, 0.1), (0.19, 0.12), (0.2, h * 0.5), (0.3, h * 0.75), (0.31, h * 0.9), (0.22, h), (0.0, h + 0.02)], 'cloth_white', segs=9, parent=Tq)
        if crown:
            band(0.205, 0.02, 0.09, 'gold', t=0.03, segs=9, parent=Tq)
            ring_of(5, 0.23, lambda i, a, x, y: cone(0.04, 0.14, 'gold', parent=Tq, loc=(x, y, 0.1), segs=4))
    toque(0.4, None, 1); toque(0.56, 2, 4); toque(0.6, 5, None, crown=True)

    def ladle(L, shaft, bowl, lo, hi, r=0.15):
        Lg = grp('ladle', F, lv_min=lo, lv_max=hi)
        p0 = Vector((0.24, -0.36, 0.72)); d = Vector((0.1, -0.12, 1)).normalized(); top = p0 + d * L
        tube([p0, top], 0.035, shaft, parent=Lg, sides=6)
        lathe([(0.0, -r), (r * 0.7, -r * 0.8), (r, -r * 0.2), (r * 1.05, 0.0), (r * 0.9, 0.0), (r * 0.8, -r * 0.2), (0.0, -r * 0.7)], bowl, segs=9, parent=Lg, loc=top + Vector((0.1, 0, 0.06)), rot=(0, rad(70), 0))
        band(0.036, 0.0, 0.08, bowl, t=0.015, segs=6, parent=Lg, loc=p0 + d * (L - 0.1), rot=(0, rad(6), 0))
    ladle(1.05, 'wood', 'iron', None, 3); ladle(1.3, 'steel', 'steel', 4, 4, r=0.19); ladle(1.5, 'gold', 'gold', 5, None, r=0.23)
    g2 = grp('buckler', F, lv_min=2)
    lathe([(0.0, 0.06), (0.1, 0.05), (0.26, 0.0), (0.27, -0.02), (0.0, -0.02)], 'copper', segs=10, parent=g2, loc=(0.36, 0.34, 0.94), rot=(0, rad(80), rad(30)))
    sphere(0.045, 'wood_dark', parent=g2, loc=(0.44, 0.38, 0.95), segs=5, rings=3)
    g4 = grp('pans', F, lv_min=4)
    for sy in (-1, 1):
        lathe([(0.0, 0.0), (0.16, 0.0), (0.19, 0.06), (0.17, 0.06), (0.15, 0.02), (0.0, 0.02)], 'dark_steel', segs=8, parent=g4, loc=(0, sy * 0.3, 1.3), rot=(sy * rad(-150), 0, 0))
        tube([(0, sy * 0.4, 1.36), (-0.2, sy * 0.52, 1.42)], 0.022, 'wood_dark', parent=g4, sides=4)

    def cauldron(r, mat_, lo, hi, boil=False):
        C = grp('cauldron', B, loc=(0.36, 0.08, 0.42), lv_min=lo, lv_max=hi)
        for a in (30, 150, 270): tube([(math.cos(rad(a)) * r * 0.9, math.sin(rad(a)) * r * 0.9, 0.0), (math.cos(rad(a)) * r * 0.6, math.sin(rad(a)) * r * 0.6, r * 0.5)], 0.03, 'iron', parent=C, sides=4)
        lathe([(0.0, r * 0.3), (r * 0.6, r * 0.36), (r, r * 0.8), (r * 1.02, r * 1.3), (r * 0.86, r * 1.5), (r * 0.98, r * 1.58), (r * 0.8, r * 1.58), (r * 0.8, r * 1.4)], mat_, segs=10, parent=C)
        lathe([(r * 0.82, r * 1.42), (r * 0.4, r * 1.5 if boil else r * 1.44), (0.0, r * (1.56 if boil else 1.45))], 'glow_ember', segs=10, parent=C, glow=0.6, pulse=0.03, name='soup')
        for k in range(4 if boil else 3): crystal(0.05, 0.16 + 0.05 * (k % 2), 'glow_fire', sides=4, parent=C, loc=(math.cos(k * 1.7) * r * 0.4, math.sin(k * 1.7) * r * 0.4, 0.0), waist=0.3)
        for k in range(3): box((0.07, 0.26, 0.07), 'wood_dark', bevel=0.015, parent=C, loc=(0, 0, 0.04), rot=(0, 0, k * 1.05))
        if boil:
            St = grp('steam', C, loc=(0, 0, r * 1.75), bob=0.06, bob_speed=1.8, pulse=0.1)
            sphere(0.1, 'cloth_white', parent=St, segs=6, rings=4); sphere(0.07, 'cloth_white', parent=St, loc=(0.07, 0.03, 0.14), segs=5, rings=3)
        return C
    c1 = cauldron(0.24, 'iron', None, 2); cauldron(0.3, 'copper', 3, None, boil=True)
    sg = grp('sausages', B, lv_min=2, lv_max=2)
    for k in range(4): sphere(0.05, 'shell_red', parent=sg, loc=(0.36 + math.cos(k * 0.5 - 2.2) * 0.27, 0.08 + math.sin(k * 0.5 - 2.2) * 0.27, 0.74 - 0.03 * (k % 2)), segs=5, rings=3, squash=1.5)
    au = grp('aura', B, loc=(0, 0, 1.5), lv_min=5, spin=1.0, bob=0.06)
    for i in range(6):
        a = i / 6 * TAU; x, y = math.cos(a) * 0.95, math.sin(a) * 0.95
        if i % 2: crystal(0.08, 0.2, 'glow_ember', sides=6, parent=au, loc=(x, y, 0.0), waist=0.72)                                                  # soup drop
        else: cone(0.07, 0.22, 'crystal_amber' if i % 4 else 'leaf', parent=au, loc=(x, y, 0.1), rot=(PI, 0, 0), segs=6)                            # carrot / herb
    return finish(m, OUT_H)


def build_eclipse():
    """Eclipse Spire (fusion: Starfall Observatory + Shadow Lantern; accent deep indigo with a gold corona). The
    observatory's drum rises into a slate spire; at its top an armillary cage holds the eclipse itself — a black moon
    passing over a burning sun — and the star-shards it rains on the road fall out of that corona (a mortar with four
    random shells). From the lantern it keeps the spirit-lamps, hung on iron gallows-arms round the spire: their light
    is what lets every tower near it see camouflaged slimes.
      L3  indigo-roofed drum, the octagonal spire, four lamps on gallows-arms, the eclipse in one brass meridian ring.
      L4  a second, counter-turning ring of captive stars; paper talismans on the drum; the lamps burn brighter.
      L5  gilded ribs up the spire, the corona flares into a turning crown of gold rays, gold lamps with soul-flame."""
    m = Model('eclipse'); B = m.base
    foundation(B, 0.86, 11, 'stone', 'stone_dark', seed=57, h=0.24, fill='stone_dark')
    o8 = PI / 8
    lathe([(0.7, 0.22), (0.7, 0.32), (0.62, 0.36), (0.6, 0.9), (0.66, 0.94), (0.66, 1.0), (0.56, 1.0)], 'stone_light', segs=8, parent=B, rot=(0, 0, o8), name='drum')
    lathe([(0.7, 1.0), (0.74, 1.03), (0.5, 1.22), (0.44, 1.24)], 'cloth_blue', segs=8, parent=B, rot=(0, 0, o8), name='drum_roof')       # indigo slate skirt roof
    band(0.6, 0.98, 0.05, 'brass', t=0.05, segs=16, parent=B)
    box((0.26, 0.06, 0.44), 'wood_dark', bevel=0.02, parent=B, loc=(0, -0.57, 0.58)); box((0.34, 0.08, 0.06), 'stone', bevel=0.015, parent=B, loc=(0, -0.58, 0.83))
    # the spire: an octagonal slate shaft with string courses
    lathe([(0.42, 1.2), (0.4, 1.3), (0.3, 2.3), (0.34, 2.34), (0.34, 2.4), (0.26, 2.42), (0.22, 2.6)], 'basalt', segs=8, parent=B, rot=(0, 0, o8), name='spire')
    for z, r in ((1.6, 0.37), (2.0, 0.335)): band(r, z, 0.05, 'brass', t=0.03, segs=8, parent=B, rot=(0, 0, o8))
    for a in (45, 135, 225, 315):                                          # star-chart slits on the diagonals
        crystal(0.06, 0.22, 'crystal_arcane', sides=4, parent=B, loc=(math.cos(rad(a)) * 0.35, math.sin(rad(a)) * 0.35, 1.7), rot=(0, 0, rad(a)), waist=0.5).scale = (0.3, 1, 1)
    g5 = grp('gilt_ribs', B, lv_min=5)
    for a in (0, 90, 180, 270):
        c, s_ = math.cos(rad(a)), math.sin(rad(a))
        tube([(c * 0.41, s_ * 0.41, 1.3), (c * 0.355, s_ * 0.355, 1.8), (c * 0.3, s_ * 0.3, 2.32)], 0.025, 'gold', parent=g5, sides=4)
    # gallows-arms with spirit lamps (from the Shadow Lantern)
    def lamps(lo, hi, frame, fire):
        L = grp('lamps', B, lv_min=lo, lv_max=hi); flames = []
        for a in (45, 135, 225, 315):
            c, s_ = math.cos(rad(a)), math.sin(rad(a))
            tube([(c * 0.36, s_ * 0.36, 1.55), (c * 0.62, s_ * 0.62, 1.62), (c * 0.78, s_ * 0.78, 1.52)], 0.025, 'iron', parent=L, sides=4)
            x, y = c * 0.78, s_ * 0.78
            lathe([(0.0, 1.12), (0.07, 1.14), (0.09, 1.2), (0.09, 1.36), (0.11, 1.38), (0.04, 1.46), (0.02, 1.52)], frame, segs=6, parent=L, loc=(x, y, 0))
            flames.append(crystal(0.06, 0.16, fire, sides=4, parent=L, loc=(x, y, 1.2), waist=0.4))
        return L, flames
    l3, f3 = lamps(None, 3, 'brass', 'glow_ember'); fuse_glow(f3, 'lamp_fire', 0.8)
    l4, f4 = lamps(4, 4, 'brass', 'glow_fire'); fuse_glow(f4, 'lamp_fire4', 1.0)
    l5, f5 = lamps(5, None, 'gold', 'glow_fire'); fuse_glow(f5, 'lamp_fire5', 1.0)
    tal = grp('talismans', B, lv_min=4)
    for a in (0, 90, 180, 270):
        c, s_ = math.cos(rad(a + 22.5)), math.sin(rad(a + 22.5))
        box((0.012, 0.13, 0.32), 'cloth_white', bevel=0, parent=tal, loc=(c * 0.64, s_ * 0.64, 0.62), rot=(0, 0, rad(a + 22.5)))
        box((0.016, 0.06, 0.18), 'cloth_red', bevel=0, parent=tal, loc=(c * 0.65, s_ * 0.65, 0.62), rot=(0, 0, rad(a + 22.5)))
    # the eclipse: a burning disc behind a black moon, in a brass meridian ring; the whole cage leans to face the sky (and the camera)
    zc = 3.02
    E = grp('eclipse_o', B, loc=(0, 0, zc), rot=(rad(52), 0, 0))
    torus(0.5, 0.025, 'brass', parent=E, segs=24, tube=4, rot=(PI / 2, 0, 0))                   # meridian ring, upright
    tube([(0, 0, -0.62), (0, 0, -0.5)], 0.03, 'brass', parent=E, sides=5)
    sun = lathe([(0.0, -0.03), (0.3, -0.025), (0.36, -0.01), (0.36, 0.01), (0.0, 0.015)], 'glow_holy', segs=20, parent=E, name='corona')
    torus(0.37, 0.03, 'glow_ember', parent=E, segs=24, tube=4)
    sfkit.tag(sun, glow=1.2)
    sphere(0.28, 'void_black', parent=E, loc=(0.06, 0, 0.06), segs=14, rings=8, squash=0.55)      # the moon, slightly off-centre: a crescent of sun shows
    grp('muzzle', E, loc=(0, 0, 0.1))
    ring2 = grp('stars_o', E, lv_min=4); R2 = grp('stars', ring2, spin=-0.7)
    torus(0.66, 0.018, 'brass', parent=R2, segs=24, tube=3)
    ring_of(4, 0.66, lambda i, a, x, y: crystal(0.06, 0.18, 'glow_arcane', sides=4, parent=R2, loc=(x, y, -0.09), waist=0.5))
    cr = grp('corona_crown', E, lv_min=5); C = grp('crown', cr, spin=0.4)
    rays = []
    for i in range(16):
        a = i / 16 * TAU; L = 0.8 if i % 2 else 0.62; w = 0.05 if i % 2 else 0.035
        rays.append(plate([(math.cos(a - w) * 0.4, math.sin(a - w) * 0.4), (math.cos(a) * L, math.sin(a) * L), (math.cos(a + w) * 0.4, math.sin(a + w) * 0.4)], 0.018, 'gold', bevel=0, parent=C))
    fuse(rays, 'crown_rays')
    return finish(m, OUT_F)


def fuse_glow(objs, name, glow):
    fuse(objs, name, glow=glow)


def fuse(objs, name, **tags):
    """Join meshes into one object and tag it (emissive parts that flare together)."""
    objs = [o for o in objs if o is not None]
    bpy.context.view_layer.update(); bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active; ob.name = name
    return sfkit.tag(ob, **tags)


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
