"""
towers_c.py — models-c set: trap, support and summoner towers plus three heroes.

    python3 tools/blender/towers_c.py                 # build everything
    python3 tools/blender/towers_c.py hive bard nova  # rebuild only these
    node tools/gen-manifest.mjs
    node tools/shot.mjs "tools/preview.html?id=hive" /tmp/models-c/hive.png --size 1600x560

Towers  → www/assets/models/towers/<id>.glb : golem gravity hive beacon bard sundial workshop roost orrery mushroom lumen
Heroes  → www/assets/models/heroes/<id>.glb : nova pyra gearhart

Conventions used throughout this file (on top of sfkit's):
  * The game camera looks from Blender −Y, 56° down. Towers that do not aim present their "front" to −Y.
  * Each level's additions live in one grp(lv_min=…) so they merge into a single mesh per level.
  * `glow` only works on meshes, so working lights are separate small meshes; everything else is merged.
  * slam(): the runtime's `recoil` only translates along the parent's X. A parent turned so that its X points
    down converts that into a vertical strike (golem fists, drum beaters, stamping presses).
"""
import math, os, sys, random
sys.path.insert(0, os.path.dirname(__file__))
import bpy, bmesh
from mathutils import Vector
import sfkit
from sfkit import *

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'www', 'assets', 'models')
OUT_T, OUT_H = os.path.join(ROOT, 'towers'), os.path.join(ROOT, 'heroes')
PI, HALF = math.pi, math.pi / 2
BUILDERS = {}


def model(fn):
    BUILDERS[fn.__name__[6:]] = fn
    return fn


# ───────────────────────── local helpers (not in sfkit) ─────────────────────────
def rock(size, material, seed=0, n=14, name='rock', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), bevel=0.0, **tags):
    """Hewn boulder: convex hull of points scattered on an ellipsoid. Big flat facets read as broken stone
    from the game camera, where a jittered sphere would read as a ball. size = half-extents (x, y, z)."""
    rnd = random.Random(seed * 7919 + 13); bm = bmesh.new()
    for i in range(n):                                         # stratified in z so the boulder fills its ellipsoid
        z = -1 + 2 * (i + rnd.random()) / n; a = rnd.uniform(0, TAU); r = math.sqrt(max(0, 1 - z * z)); k = rnd.uniform(0.86, 1.0)
        bm.verts.new((math.cos(a) * r * size[0] * k, math.sin(a) * r * size[1] * k, z * size[2] * k))
    for ax in range(3):                                        # and reaches its nominal size on every axis
        for sg in (-1, 1):
            v = [rnd.uniform(-0.25, 0.25) * size[j] for j in range(3)]; v[ax] = sg * size[ax] * rnd.uniform(0.92, 1.0); bm.verts.new(v)
    bmesh.ops.convex_hull(bm, input=list(bm.verts))
    return sfkit._finish(bm, name, material, parent, loc, rot, 1, bevel, False, tags)


def sweep(points, radii, material, sides=8, name='sweep', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), smooth=True, **tags):
    """Round section swept through points with a radius per point (limbs, tails, necks, curved horns).
    A radius of 0 at either end closes to a point."""
    pts = [Vector(p) for p in points]; n = len(pts); bm = bmesh.new(); rows = []
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        up = Vector((0, 0, 1)) if abs(d.z) < 0.95 else Vector((1, 0, 0))
        a = d.cross(up).normalized(); b = d.cross(a).normalized(); rr = radii[i]
        rows.append([bm.verts.new(p)] if rr <= 1e-4 else [bm.verts.new(p + a * math.cos(j / sides * TAU) * rr + b * math.sin(j / sides * TAU) * rr) for j in range(sides)])
    for a, b in zip(rows, rows[1:]):
        for j in range(sides):
            k = (j + 1) % sides
            if len(a) == 1 and len(b) == 1: continue
            if len(a) == 1: bm.faces.new((a[0], b[k], b[j]))
            elif len(b) == 1: bm.faces.new((a[j], a[k], b[0]))
            else: bm.faces.new((a[j], a[k], b[k], b[j]))
    for row, flip in ((rows[0], True), (rows[-1], False)):
        if len(row) > 2: bm.faces.new(list(reversed(row)) if flip else row)
    return sfkit._finish(bm, name, material, parent, loc, rot, 1, 0, smooth, tags)


def arc(R, a0, a1, n, plane='XZ', c=(0, 0, 0)):
    """n+1 points on a circular arc (radians) in the given plane, for tube()/sweep()."""
    out = []
    for i in range(n + 1):
        a = a0 + (a1 - a0) * i / n; u, v = math.cos(a) * R, math.sin(a) * R
        out.append({'XZ': (c[0] + u, c[1], c[2] + v), 'YZ': (c[0], c[1] + u, c[2] + v), 'XY': (c[0] + u, c[1] + v, c[2])}[plane])
    return out


def slam(name, parent, drop, loc=(0, 0, 0), **tags):
    """Group whose `recoil` moves it straight DOWN by `drop` metres when the tower fires (see header)."""
    p = grp(name + '_axis', parent, loc=loc, rot=(0, HALF, 0))
    return grp(name, p, rot=(0, -HALF, 0), recoil=-drop, **tags)


def cluster(parent, loc, spec, seed=0, lean=0.35, sides=6):
    """Crystal cluster growing from one root: spec = [(radius, height, material), ...]; the first stands
    upright, the rest lean outwards around it like a natural quartz druse."""
    rnd = random.Random(seed)
    for i, (r, h, mt) in enumerate(spec):
        a = rnd.uniform(0, TAU) if i else 0; t = lean * (0.7 + 0.6 * rnd.random()) if i else rnd.uniform(-0.08, 0.08)
        crystal(r, h, mt, sides=sides, parent=parent, loc=(loc[0] + math.cos(a) * r * 0.6 * bool(i), loc[1] + math.sin(a) * r * 0.6 * bool(i), loc[2]),
                rot=(math.sin(a) * -t, math.cos(a) * t, rnd.uniform(0, 1)), waist=0.72)


def scale(g, k):
    g.scale = (k, k, k) if isinstance(k, (int, float)) else k
    return g


def pennant(parent, base, height, length=0.5, material='cloth_red', pole='gold', yaw=0.0, drop=0.3):
    """Flag pole with a swallow-tailed pennant flying towards local +X (turned by yaw)."""
    g = grp('pennant', parent, loc=base, rot=(0, 0, yaw))
    tube([(0, 0, 0), (0, 0, height)], 0.022, pole, parent=g, sides=6)
    sphere(0.045, pole, parent=g, loc=(0, 0, height + 0.03), segs=6, rings=4)
    plate([(0, 0), (length, -drop * 0.22), (length * 0.72, -drop * 0.5), (length, -drop * 0.78), (0, -drop)], 0.014, material, parent=g,
          loc=(0.02, 0, height - 0.02), rot=(HALF, 0, 0))
    return g


def spinner(name, parent, loc=(0, 0, 0), tilt=(0, 0, 0), speed=1.0, **tags):
    """Group that spins about the Z axis of a tilted cradle. Keeping the tilt on a separate parent means the
    runtime's Euler increment is always a clean local-Z rotation, whatever the cradle's orientation."""
    return grp(name, grp(name + '_cradle', parent, loc=loc, rot=tilt), spin=speed, **tags)


def band(r, z, h, material, segs=16, t=0.03, parent=None, **kw):
    """Hoop of flat strap iron around a drum of radius r (raised lip top and bottom)."""
    return lathe([(r, z - h / 2), (r + t, z - h / 2 + 0.012), (r + t, z + h / 2 - 0.012), (r, z + h / 2)], material, segs=segs, parent=parent, cap=False, smooth=20, **kw)


def column(h, r, material='marble', cap_mat='gold', segs=6, parent=None, loc=(0, 0, 0)):
    """Classical column: moulded base, shaft with entasis, gilded capital. Origin at the foot."""
    lathe([(r * 1.5, 0), (r * 1.5, 0.05), (r * 1.15, 0.09), (r * 1.05, 0.14), (r * 1.08, h * 0.4), (r * 0.9, h - 0.14)], material, segs=segs, parent=parent, loc=loc, cap=False)
    lathe([(r * 0.9, h - 0.14), (r * 1.2, h - 0.1), (r * 1.55, h - 0.04), (r * 1.55, h)], cap_mat, segs=segs, parent=parent, loc=loc)


def hex_frame(r, w, t, material, parent=None, loc=(0, 0, 0), rot=(0, 0, 0), **tags):
    """Hexagonal ring (outer radius r, wall w, depth t) lying in XY — a comb cell wall, or a hexagonal ring-beam."""
    return lathe([(r - w, -t / 2), (r, -t / 2), (r, t / 2), (r - w, t / 2), (r - w, -t / 2)], material, segs=6, parent=parent, loc=loc, rot=rot, cap=False, smooth=False, **tags)


def bee(parent, loc, yaw, k=1.0):
    """Storybook bumblebee, nose along local +X: amber thorax, dark head and tail, two pale wings."""
    g = grp('bee', parent, loc=loc, rot=(0, 0, yaw))
    sphere(0.1 * k, 'petal_gold', parent=g, segs=6, rings=4, scale=(1.25, 1, 0.95))
    sphere(0.065 * k, 'basalt', parent=g, loc=(0.13 * k, 0, 0.01), segs=5, rings=3)
    sphere(0.075 * k, 'basalt', parent=g, loc=(-0.12 * k, 0, -0.01), segs=5, rings=3, scale=(1.2, 1, 1))
    for sg in (-1, 1):
        plate([(0, 0), (0.05 * k, 0.16 * k), (-0.04 * k, 0.24 * k), (-0.11 * k, 0.14 * k)], 0.008, 'cloth_white', bevel=0, parent=g, loc=(0, 0, 0.07 * k), rot=(sg * 0.5 + (0 if sg > 0 else PI), 0, 0))
    for o in list(g.children): o.parent = parent; o.matrix_parent_inverse.identity(); o.location = Vector(loc) + Vector(o.location).xyz @ _rz(-yaw); o.rotation_euler.z += yaw
    bpy.data.objects.remove(g)


def _rz(a):
    from mathutils import Matrix
    return Matrix.Rotation(a, 3, 'Z')


def join(objs, name, **tags):
    """Join meshes into one object (used where several parts must share one `glow`/tagged mesh node)."""
    bpy.context.view_layer.update(); bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.join()
    objs[0].name = name
    return tag(objs[0], **tags)


def flame(parent, loc, k=1.0, outer='glow_fire', inner='glow_ember', **tags):
    """Stylised fire: one tall licking tongue with two shorter ones and a brighter heart (separate meshes so
    each can carry `glow`). Breathes with `pulse`."""
    g = grp('flame', parent, loc=loc, pulse=0.07, **tags)
    R = [0.0, 0.17, 0.21, 0.15, 0.08, 0.0]
    tongue = lambda dx, dy, h, w, lean, mt, nm: sweep([(dx + lean * h * t * t, dy + 0.5 * lean * h * math.sin(t * PI), h * t) for t in (0, 0.12, 0.3, 0.55, 0.8, 1)],
                                                    [r * w * k for r in R], mt, sides=7, parent=g, name=nm)
    join([tongue(0, 0.03, 0.95 * k, 1.0, 0.12, outer, 'fire'), tongue(0.13 * k, -0.02, 0.55 * k, 0.62, 0.3, outer, 'fire_r'),
          tongue(-0.12 * k, -0.04, 0.48 * k, 0.58, -0.3, outer, 'fire_l'), tongue(0, -0.1 * k, 0.55 * k, 0.6, 0.05, inner, 'heart')], 'fire', glow=0.8)
    return g


def banner(parent, top, w, h, material='cloth_red', trim='gold', yaw=0.0, tails=2):
    """Hanging war banner facing local −Y: gilt rod, cloth with a forked foot and a contrasting chevron band."""
    g = grp('banner', parent, loc=top, rot=(0, 0, yaw))
    tube([(-w / 2 - 0.05, 0, 0), (w / 2 + 0.05, 0, 0)], 0.025, trim, parent=g, sides=5)
    pts = [(-w / 2, 0), (-w / 2, -h)] + ([(0, -h + w * 0.45)] if tails == 2 else [(0, -h - w * 0.4)]) + [(w / 2, -h), (w / 2, 0)]
    plate(pts, 0.02, material, parent=g, rot=(HALF, 0, 0), bevel=0.006)
    plate([(-w / 2, -h * 0.28), (0, -h * 0.4), (w / 2, -h * 0.28), (w / 2, -h * 0.16), (0, -h * 0.28), (-w / 2, -h * 0.16)], 0.03, trim, parent=g, rot=(HALF, 0, 0), bevel=0)
    return g


def revolve(profile, a0, a1, material, segs=10, name='shell', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), smooth=True, **tags):
    """Partial lathe: a CLOSED profile polygon [(r, z), ...] swept from angle a0 to a1 with flat end caps
    (band-shells, hoods, cowls — anything that is a slice of a turned solid and needs real thickness)."""
    bm = bmesh.new(); cols = []
    for i in range(segs + 1):
        a = a0 + (a1 - a0) * i / segs
        cols.append([bm.verts.new((math.cos(a) * r, math.sin(a) * r, z)) for r, z in profile])
    n = len(profile)
    for a, b in zip(cols, cols[1:]):
        for j in range(n): k = (j + 1) % n; bm.faces.new((a[j], a[k], b[k], b[j]))
    bm.faces.new(cols[0]); bm.faces.new(list(reversed(cols[-1])))
    return sfkit._finish(bm, name, material, parent, loc, rot, 1, 0, smooth, tags)


def horn(length, bell, material='brass', segs=10, parent=None, loc=(0, 0, 0), rot=(0, 0, 0), **tags):
    """Flared horn along local +Z with a rolled rim and a real, dark-reading throat (the profile turns back inside)."""
    L, R = length, bell
    return lathe([(R * 0.1, 0), (R * 0.13, L * 0.4), (R * 0.3, L * 0.7), (R * 0.68, L * 0.92), (R, L), (R * 1.04, L * 1.02), (R * 0.94, L * 1.0), (R * 0.5, L * 0.86), (R * 0.16, L * 0.6), (0, L * 0.5)],
                 material, segs=segs, parent=parent, loc=loc, rot=rot, **tags)


def hourglass(parent, h, r, loc=(0, 0, 0), frame='brass'):
    """Hourglass standing on local Z, centred on loc: sand-filled lower bulb, clear upper bulb, turned end plates, three posts."""
    g = grp('hourglass', parent, loc=loc)
    lathe([(r * 0.86, -h * 0.44), (r * 0.94, -h * 0.34), (r * 0.7, -h * 0.16), (0.035, 0)], 'petal_gold', segs=10, parent=g, cap=False)
    lathe([(0.035, 0), (r * 0.7, h * 0.16), (r * 0.94, h * 0.34), (r * 0.86, h * 0.44)], 'glass', segs=10, parent=g, cap=False)
    for sg in (-1, 1): lathe([(0, sg * h * 0.5), (r * 1.12, sg * h * 0.5), (r * 1.2, sg * h * 0.47), (r * 1.12, sg * h * 0.44), (0, sg * h * 0.44)], frame, segs=10, parent=g)
    ring_of(3, r * 1.04, lambda i, a, x, y: tube([(x, y, -h * 0.45), (x, y, h * 0.45)], r * 0.07, frame, parent=g, sides=5), start=HALF)
    return g


def finish(m, out):
    """Print the visible height and triangle count at each level (measured on real vertices), then export."""
    bpy.context.view_layer.update(); rows = []
    for lv in range(1, 7):
        top = 0.0; tris = 0
        for ob in bpy.context.scene.objects:
            if ob.type != 'MESH': continue
            n = ob; ok = True
            while n:
                if n.get('lv_min', 1) > lv or n.get('lv_max', 6) < lv: ok = False; break
                n = n.parent
            if not ok: continue
            top = max(top, max((ob.matrix_world @ v.co).z for v in ob.data.vertices)); tris += sum(len(p.vertices) - 2 for p in ob.data.polygons)
        rows.append(f'L{lv} {top:.2f}m/{tris}t')
    print(f'[levels] {m.id}: ' + '  '.join(rows))
    # sfkit joins untagged siblings into whichever child Blender lists first and keeps THAT child's transform; if it
    # was a leaning part, the runtime's bounding box (badge height) is inflated. Bake static transforms into the mesh.
    for ob in bpy.context.scene.objects:
        if ob.type == 'MESH' and not sfkit._tagged(ob) and not ob.children:
            ob.data.transform(ob.matrix_basis); ob.matrix_basis.identity()
    return m.export(out)


# ═════════════════════════════ TRAPS ═════════════════════════════
@model
def build_golem():
    """Quartz Golem — a quarry guardian: a hunched figure of hewn boulders standing in a ring of broken
    flagstones, fists raised. It does not aim; when it "fires" both fists slam straight down (ground-pound,
    stun). Quartz grows out of the rock wherever the magic that animates it leaks.
      L1  small golem, bare stone fists, a first quartz druse on one shoulder
      L2  Heavy Fists: larger fists bound with iron knuckle-bands (trap-category iron), druse on both shoulders
      L3  Fault Line: the golem itself is a size bigger, the ground around it has heaved up into jagged slabs,
          quartz ridge down its back
      L4  Amethyst/Seismic Core: glowing crystal heart caged in iron in the chest, tall quartz pauldrons
      L5  Titan of Quartz / Prismatic Golem: crown and back-spires of prismatic crystal, an orbiting ring of
          broken rock held up by the core
    """
    m = Model('golem'); B = m.base
    stone_ring(0.84, 10, 'stone_dark', h=0.2, depth=0.3, parent=B, seed=5, alt='stone', jitter=0.25)
    lathe([(0.72, 0.0), (0.72, 0.16), (0.5, 0.22), (0, 0.24)], 'dirt', segs=14, parent=B, name='earth')

    def body(name, k, **tags):
        g = scale(grp(name, B, loc=(0, 0.08, 0.16), **tags), k)
        R = lambda size, loc, seed, mt='stone', rot=(0, 0, 0): rock(size, mt, seed=seed, parent=g, loc=loc, rot=rot)
        for s in (-1, 1):
            R((0.3, 0.36, 0.2), (s * 0.36, -0.1, 0.2), 11 + s, 'stone_dark')                # foot slab
            R((0.27, 0.27, 0.34), (s * 0.34, 0.0, 0.56), 21 + s)                            # shin
            R((0.36, 0.36, 0.3), (s * 0.74, 0.02, 1.64), 31 + s, 'stone_light')             # shoulder boulder
            R((0.23, 0.25, 0.32), (s * 0.86, -0.1, 1.26), 41 + s, 'stone_dark')             # upper arm
        R((0.54, 0.38, 0.28), (0, 0.0, 0.88), 5, 'stone_dark')                              # pelvis
        R((0.74, 0.5, 0.5), (0, 0.02, 1.38), 6)                                             # chest
        R((0.48, 0.34, 0.24), (0, 0.2, 1.84), 7, 'stone_dark')                              # hump behind the head
        R((0.28, 0.27, 0.24), (0, -0.3, 1.86), 8, 'stone_light')                            # head, pushed forward
        box((0.46, 0.16, 0.1), 'stone_dark', bevel=0.025, parent=g, loc=(0, -0.5, 1.97), rot=(0.3, 0, 0))    # brow ridge
        eyes = grp('eyes', g)
        for s in (-1, 1): crystal(0.075, 0.14, 'crystal_rose', sides=4, parent=eyes, loc=(s * 0.12, -0.6, 1.84), rot=(HALF, 0, 0), waist=0.5)
        return g

    def fists(name, body_g, big, banded, **tags):
        f = slam(name, body_g, 0.5, **tags); r = 0.36 if big else 0.28
        for s in (-1, 1):
            rock((0.2, 0.3, 0.2), 'stone', seed=51 + s, parent=f, loc=(s * 0.86, -0.36, 1.12), rot=(0.5, 0, 0))      # forearm
            rock((r, r, r * 0.94), 'stone' if banded else 'stone_light', seed=61 + s, parent=f, loc=(s * 0.84, -0.6, 0.98))
            if banded:                                         # iron knuckle band + wrist shackle
                lathe([(r * 0.86, -0.11), (r * 1.0, -0.09), (r * 1.0, 0.09), (r * 0.86, 0.11)], 'iron', segs=10, parent=f, loc=(s * 0.84, -0.6, 0.98), rot=(HALF, 0, 0), cap=False)
                lathe([(0.2, -0.07), (0.27, -0.05), (0.27, 0.05), (0.2, 0.07)], 'iron', segs=8, parent=f, loc=(s * 0.86, -0.3, 1.16), rot=(1.1, 0, 0), cap=False)
        return f

    small = body('body_s', 0.88, lv_max=2)
    fists('fists_1', small, False, False, lv_max=1)
    fists('fists_2', small, True, True, lv_min=2)
    big = body('body_b', 1.1, lv_min=3)
    fists('fists_3', big, True, True)

    Q = [('glass', 1.0), ('crystal_rose', 0.8), ('glass', 0.7), ('crystal_rose', 0.55)]
    druse = lambda g, loc, k, seed: cluster(g, loc, [(0.085 * k * s, 0.42 * k * s, mt) for mt, s in Q], seed=seed)
    d1 = grp('druse_1', small); druse(d1, (-0.76, 0.1, 1.86), 1.0, 2)
    d2 = grp('druse_2', small, lv_min=2); druse(d2, (0.76, 0.1, 1.86), 1.15, 3)
    d3 = grp('druse_3', big); druse(d3, (-0.76, 0.1, 1.86), 1.0, 2); druse(d3, (0.76, 0.1, 1.86), 1.0, 3)
    for i, (y, z, k) in enumerate([(0.46, 1.95, 1.2), (0.5, 1.5, 0.95), (0.42, 1.1, 0.7)]):                         # ridge down the back
        crystal(0.09 * k, 0.5 * k, 'glass', parent=d3, loc=(0, y, z), rot=(-0.7, 0, 0), waist=0.7)
    # L3+: fault-line slabs heaved up around the ring
    fault = grp('fault', B, lv_min=3)
    for i, (a, h, w) in enumerate([(0.45, 0.8, 0.27), (1.3, 0.5, 0.2), (2.55, 0.9, 0.29), (3.5, 0.55, 0.22), (4.25, 0.42, 0.2), (5.6, 0.62, 0.24)]):
        prism(4, w, h, 'stone' if i % 2 else 'stone_light', r_top=w * 0.2, parent=fault, loc=(math.cos(a) * 0.9, math.sin(a) * 0.9, 0.0),
              rot=(math.sin(a) * 0.45, -math.cos(a) * 0.45, a), bevel=0.02)
    # L4+: caged heart + tall pauldron crystals
    core = grp('core', big, lv_min=4)
    lathe([(0.2, -0.05), (0.25, -0.03), (0.25, 0.03), (0.2, 0.05)], 'iron', segs=10, parent=core, loc=(0, -0.46, 1.36), rot=(HALF, 0, 0), cap=False)
    for a in (0.6, -0.6): box((0.5, 0.05, 0.05), 'iron', bevel=0.01, parent=core, loc=(0, -0.5, 1.36), rot=(0, a, 0))
    crystal(0.17, 0.3, 'crystal_rose', sides=6, parent=big, loc=(0, -0.32, 1.36), rot=(HALF, 0, 0), waist=0.5, lv_min=4, glow=1.2, pulse=0.08, name='heart')
    for s in (-1, 1):
        cluster(core, (s * 0.76, 0.05, 1.8), [(0.2, 0.98, 'glass'), (0.15, 0.78, 'crystal_rose'), (0.13, 0.62, 'glass'), (0.11, 0.55, 'crystal_ice')], seed=8 + s, lean=0.5)
    # L5: crown, back spires and the orbiting rubble
    titan = grp('titan', big, lv_min=5)
    for i in range(5):
        a = PI * (0.1 + 0.8 * i / 4); h = 0.5 + 0.25 * math.sin(i / 4 * PI)
        crystal(0.07, h, ('crystal_rose', 'crystal_ice', 'crystal_arcane')[i % 3], parent=titan, loc=(math.cos(a) * 0.24, -0.26 + math.sin(a) * 0.2, 2.0), rot=(-math.sin(a) * 0.3, math.cos(a) * 0.35, 0), waist=0.6)
    for x, y, h, r, mt in [(0, 0.42, 1.3, 0.2, 'crystal_arcane'), (-0.36, 0.38, 0.95, 0.15, 'crystal_ice'), (0.36, 0.38, 0.95, 0.15, 'crystal_rose')]:
        crystal(r, h, mt, parent=titan, loc=(x, y, 1.8), rot=(-0.28, x * 0.9, 0), waist=0.7)
    orbit = grp('orbit', B, loc=(0, 0.1, 2.75), lv_min=5, spin=0.5, bob=0.06)
    ring_of(8, 0.98, lambda i, a, x, y: rock((0.17 + 0.04 * (i % 3), 0.15, 0.13), 'stone_light' if i % 4 else 'stone', seed=70 + i, n=9, parent=orbit, loc=(x, y, 0.12 * math.sin(i * 2.2))) if i % 2 else
            crystal(0.1, 0.42, ('crystal_rose', 'crystal_ice')[i // 2 % 2], parent=orbit, loc=(x, y, -0.2)))
    return finish(m, OUT_T)


@model
def build_gravity():
    """Gravity Well — a containment engine built like a village well-head: an iron-hooped basalt drum whose
    shaft has been swapped for a funnel of bent space. Forged claws stand on the rim and hold brass gimbal
    rings; the rings keep a pea of collapsed matter hanging over the pit. Slimes that walk near are dragged
    and slowed. It does not aim. (Accent: a thin lilac ring of lensed light on grey stone, iron and brass — the
    Void Annihilator is a basalt siege gun; this is a squat field engine whose identity is the gimbal cage.)
      L1  three short claws, one gimbal ring, a small dark core
      L2  Denser Core: larger core, second gimbal ring at right angles, brass counterweights on the hoops
      L3  Spaghettify / Time Dilation: four tall claws, a belt of captured rubble orbiting the rim
      L4  Event Horizon / Lagrange Point: great outer ring, heavy core with a bright lensing disc
      L5  Black Hole / Cosmic Anchor: the core swells, a wide accretion disc and twin polar jets (one drilling
          into the pit), anchor chains from the claws take the strain
    """
    m = Model('gravity'); B = m.base
    stone_ring(0.76, 9, 'stone', h=0.5, depth=0.3, parent=B, seed=9, alt='stone_dark', jitter=0.08, name='drum')
    band(0.89, 0.1, 0.1, 'iron', segs=18, parent=B); band(0.89, 0.4, 0.1, 'iron', segs=18, parent=B)
    lathe([(0.8, 0.5), (0.84, 0.54), (0.82, 0.6), (0.66, 0.6), (0.6, 0.54)], 'iron', segs=18, parent=B, name='rim', cap=False)
    lathe([(0.62, 0.56), (0.44, 0.42), (0.28, 0.2), (0.2, 0.05), (0, 0.05)], 'void_black', segs=14, parent=B, name='funnel', cap=False)
    torus(0.36, 0.045, 'crystal_arcane', parent=B, loc=(0, 0, 0.36), segs=16, tube=5, glow=1.5, name='throat')

    def claws(name, n, pts, **tags):
        g = grp(name, B, **tags)
        for i in range(n):
            a = i / n * TAU + (PI / 6 if n == 3 else PI / 4); c, sn = math.cos(a), math.sin(a); P = lambda x, z: (x * c, x * sn, z)
            box((0.3, 0.26, 0.5), 'dark_steel', bevel=0.03, parent=g, loc=P(0.86, 0.3), rot=(0, 0, a), taper=0.8)   # shoe bolted to the drum
            sweep([P(x, z) for x, z in pts], [0.1, 0.095, 0.08, 0.065, 0.045], 'iron', sides=6, parent=g)
            x, z = pts[2]; band(0.085, 0, 0.09, 'brass', segs=6, parent=g, loc=P(x, z), t=0.02)               # collar at the knuckle
            x, z = pts[-1]; lathe([(0.045, -0.06), (0.09, 0), (0.06, 0.06), (0, 0.1)], 'brass', segs=6, parent=g, loc=P(x, z), rot=(0, -1.1, a))
        return g

    def core(name, z, r, disc, wide=False, **tags):
        g = grp(name, B, loc=(0, 0, z), bob=0.04, bob_speed=1.2, **tags)
        sphere(r, 'void_black', parent=g, segs=10, rings=7)
        sp = spinner(name + '_lens', g, tilt=(0.3, 0.15, 0), speed=2.2)
        ri, ro = r * disc, r * disc + 0.1 + 0.08 * r                 # a thin bright ring of lensed light, not a plate
        lathe([(ri, 0), ((ri + ro) / 2, 0.025), (ro, 0), ((ri + ro) / 2, -0.025), (ri, 0)], 'crystal_arcane', segs=18, parent=sp, cap=False, glow=1.2, name='lens')
        if wide:                                                     # L5: the captured rubble has ground itself into an accretion disc
            lathe([(r * 1.25, 0.012), (ri - 0.02, 0.03), (ri - 0.02, -0.03), (r * 1.25, -0.012)], 'obsidian', segs=18, parent=sp, cap=False, smooth=30)
            ring_of(6, (r * 1.25 + ri) / 2, lambda i, a, x, y: rock((0.1, 0.07, 0.05), 'stone_light', seed=50 + i, n=8, parent=sp, loc=(x, y, 0.04)))
        return g

    def gimbal(name, z, R, tilt, speed, mat='brass', t=0.04, **tags):
        sp = spinner(name, B, loc=(0, 0, z), tilt=tilt, speed=speed, **tags)
        torus(R, t, mat, parent=sp, rot=(HALF, 0, 0), segs=18, tube=4)
        for sgn in (-1, 1): lathe([(0, -0.07), (t * 2.2, -0.03), (t * 2.2, 0.03), (0, 0.07)], 'iron', segs=5, parent=sp, loc=(0, 0, sgn * R))   # pivot bosses
        return sp

    claws('claws_s', 3, [(0.9, 0.5), (1.04, 0.82), (1.02, 1.14), (0.86, 1.4), (0.66, 1.52)], lv_max=2)
    claws('claws_t', 4, [(0.9, 0.5), (1.12, 0.95), (1.14, 1.5), (0.98, 1.95), (0.7, 2.2)], lv_min=3)
    core('core_1', 1.28, 0.18, 1.5, lv_max=1)
    core('core_2', 1.28, 0.25, 1.5, lv_min=2, lv_max=2)
    core('core_3', 1.5, 0.27, 1.5, lv_min=3, lv_max=3)
    core('core_4', 1.6, 0.34, 1.6, lv_min=4, lv_max=4)
    core('core_5', 1.9, 0.44, 2.15, wide=True, lv_min=5)
    gimbal('ring_a', 1.28, 0.55, (0, 0, 0), 0.9, lv_max=2)
    gimbal('ring_b', 1.28, 0.66, (0, HALF, 0), 0.6, lv_min=2, lv_max=2)
    gimbal('ring_c', 1.5, 0.56, (0, 0, 0), 0.9, lv_min=3, lv_max=4)
    gimbal('ring_d', 1.5, 0.7, (0, HALF, 0), 0.6, lv_min=3, lv_max=4)
    gimbal('ring_e', 1.6, 0.98, (0, 0, 0.5), -0.35, 'gold', 0.055, lv_min=4, lv_max=4)
    gimbal('ring_f', 1.9, 1.08, (0, 0, 0.5), -0.35, 'gold', 0.06, lv_min=5)
    gimbal('ring_g', 1.9, 0.78, (0, HALF, 0), 0.6, lv_min=5)
    # L2+: brass counterweights hung on the upper hoop (they keep the drum from walking towards the core)
    cw = grp('weights', B, lv_min=2)
    ring_of(3, 0.96, lambda i, a, x, y: lathe([(0.05, 0.16), (0.11, 0.1), (0.12, -0.08), (0.07, -0.16), (0, -0.18)], 'brass', segs=7, parent=cw, loc=(x, y, 0.26)), start=-PI / 6)
    # L3+: belt of captured rubble sliding round the rim
    belt = grp('belt', B, loc=(0, 0, 0.86), lv_min=3, spin=-0.7, bob=0.03)
    ring_of(7, 0.62, lambda i, a, x, y: rock((0.09 + 0.03 * (i % 3), 0.08, 0.07), 'stone' if i % 2 else 'stone_light', seed=30 + i, n=8, parent=belt, loc=(x * (1 + 0.12 * (i % 2)), y, 0.1 * math.sin(i * 1.7))))
    # L5: polar jets, accretion disc and anchor chains
    jets = grp('jets', B, loc=(0, 0, 1.9), lv_min=5)
    lathe([(0.07, 0.4), (0.12, 0.75), (0.05, 1.3), (0, 1.62)], 'crystal_arcane', segs=8, parent=jets, name='jet_up', glow=1.0, cap=False)
    lathe([(0.07, -0.4), (0.11, -0.8), (0.06, -1.4), (0.03, -1.8)], 'crystal_arcane', segs=8, parent=jets, name='jet_dn', glow=1.0, cap=False)
    chains = grp('chains', B, lv_min=5)
    for i in range(4):
        a = i / 4 * TAU + PI / 4; c, sn = math.cos(a), math.sin(a)
        tube([(0.98 * c, 0.98 * sn, 1.95), (0.56 * c, 0.56 * sn, 1.3), (0.62 * c, 0.62 * sn, 0.6)], 0.03, 'iron', parent=chains, sides=5)
        box((0.14, 0.14, 0.1), 'gold', bevel=0.02, parent=chains, loc=(0.62 * c, 0.62 * sn, 0.62), rot=(0, 0, a))
    return finish(m, OUT_T)


# ═════════════════════════════ SUPPORT ═════════════════════════════
@model
def build_hive():
    """Honey Hive — an apiary shrine. A coiled-straw skep (the bell-shaped hive of every storybook) stands on
    a hexagonal marble plinth edged in gold; bees circle it and the honey they make is the tower's income.
    It does not aim; the bees orbit and the hive breathes.
      L1  one skep with a landing board, two bees
      L2  Busy Bees / Honey Jar: a second storey coiled on top, a glazed honey crock with dipper, clover
          planted round the plinth, more bees
      L3  Royal Jelly: three-storey hive with a gold finial, drawn comb frames racked beside it
      L4  Honey Empire: a ring of marble columns carries a gilded hexagonal ring-beam dripping honey; gold
          cap on the hive
      L5  Golden Comb: a great upright honeycomb of gold cells behind the hive with a glowing royal cell,
          the queen's crown on the finial, honey running from the ring-beam into gold basins
    """
    m = Model('hive'); B = m.base
    lathe([(0.98, 0), (0.98, 0.14), (0.9, 0.18), (0.9, 0.36), (0.84, 0.42)], 'marble', segs=6, parent=B, smooth=False, name='plinth')
    hex_frame(0.93, 0.06, 0.06, 'gold', parent=B, loc=(0, 0, 0.2))
    hex_frame(0.86, 0.1, 0.05, 'gold', parent=B, loc=(0, 0, 0.43))
    lathe([(0.76, 0.42), (0.72, 0.47), (0, 0.47)], 'wood_light', segs=6, parent=B, smooth=False, name='deck')
    Z0 = 0.47

    def skep(name, tiers, **tags):
        """tiers = [(radius, height, coils)], stacked; each is a dome of straw coils."""
        g = grp(name, B, **tags); z = Z0
        for ti, (R, H, n) in enumerate(tiers):
            last = ti == len(tiers) - 1; prof = [(R * 0.9, z)]
            for k in range(n):
                t0, t1 = k / n, (k + 0.5) / n; f = lambda t: R * (1 - (t * (0.96 if last else 0.72)) ** 2.4) ** 0.5
                prof += [(f(t0) * 1.04, z + H * (t0 + 0.25 / n)), (f(t1) * 0.95, z + H * (t1 + 0.25 / n))]
            prof += [(R * (0.3 if last else 0.74), z + H)] + ([(0, z + H + 0.02)] if last else [])
            lathe(prof, 'petal_gold', segs=12, parent=g, cap=False, smooth=50, name='coils')
            if not last: band(R * 0.76, z + H, 0.07, 'rope', segs=12, parent=g, t=0.03); z += H - 0.03
            else: z += H
        torus(0.07, 0.022, 'rope', parent=g, loc=(0, 0, z + 0.06), rot=(HALF, 0, 0), segs=8, tube=4)          # carrying loop
        R = tiers[0][0]
        sphere(0.15, 'wood_dark', parent=g, loc=(0, -R * 0.93, Z0 + 0.13), segs=8, rings=5, scale=(1, 0.5, 1.1))   # flight hole
        box((0.34, 0.24, 0.04), 'wood', bevel=0.012, parent=g, loc=(0, -R - 0.05, Z0 + 0.02))                  # landing board
        return z

    skep('skep_1', [(0.6, 1.22, 6)], lv_max=1)
    skep('skep_2', [(0.62, 0.95, 4), (0.46, 0.74, 4)], lv_min=2, lv_max=2)
    top = skep('skep_3', [(0.64, 0.9, 4), (0.5, 0.72, 3), (0.36, 0.6, 3)], lv_min=3)

    def swarm(name, z, R, n, speed, k=1.0, **tags):
        g = grp(name, B, loc=(0, 0, z), spin=speed, bob=0.07, bob_speed=2.3, **tags)
        for i in range(n):
            a = i / n * TAU + z; bee(g, (math.cos(a) * R, math.sin(a) * R, 0.12 * math.sin(i * 2.4)), a + HALF * (1 if speed > 0 else -1), k)
    swarm('bees_a', 1.25, 0.86, 2, 1.3)
    swarm('bees_b', 1.75, 0.7, 2, -1.0, lv_min=2)
    swarm('bees_c', 2.45, 0.8, 3, 1.1, 1.15, lv_min=4)

    # L2+: honey crock with dipper, clover round the foot
    l2 = grp('l2', B, lv_min=2)
    lathe([(0.13, 0), (0.2, 0.06), (0.21, 0.2), (0.15, 0.3), (0.16, 0.34), (0.13, 0.34)], 'clay', segs=10, parent=l2, loc=(0.6, -0.4, Z0), name='crock')
    lathe([(0.13, 0.33), (0, 0.36)], 'honey', segs=10, parent=l2, loc=(0.6, -0.4, Z0))
    tube([(0.6, -0.4, Z0 + 0.3), (0.72, -0.5, Z0 + 0.62)], 0.018, 'wood_light', parent=l2, sides=5)
    lathe([(0, 0), (0.05, 0.03), (0.05, 0.1), (0, 0.13)], 'honey', segs=6, parent=l2, loc=(0.72, -0.5, Z0 + 0.58))
    for i, a in enumerate((0.55, 2.6, 3.7, 4.72, 5.75)):
        x, y = math.cos(a) * 0.99, math.sin(a) * 0.99
        sphere(0.15, 'leaf', parent=l2, loc=(x, y, 0.05), segs=6, rings=3, squash=0.55)
        for j in range(2): sphere(0.05, 'petal_pink' if (i + j) % 2 else 'cloth_white', parent=l2, loc=(x + 0.07 * (j - 0.5) * 2 * math.sin(a), y - 0.07 * (j - 0.5) * 2 * math.cos(a), 0.14), segs=4, rings=2)
    # L3+: gold finial, comb frames on a rack
    l3 = grp('l3', B, lv_min=3)
    lathe([(0.1, 0), (0.13, 0.04), (0.05, 0.1), (0.09, 0.18), (0.03, 0.26), (0, 0.38)], 'gold', segs=8, parent=l3, loc=(0, 0, top + 0.0), name='finial')
    for i, x in enumerate((-0.7,)):
        f = grp('frame', l3, loc=(x, -0.2 + 0.06 * i, Z0), rot=(0, 0, 0.35))
        for a, b2 in (((0, -0.2, 0.03), (0, 0.2, 0.03)), ((0, -0.2, 0.5), (0, 0.2, 0.5)), ((0, -0.2, 0), (0, -0.2, 0.52)), ((0, 0.2, 0), (0, 0.2, 0.52))):
            beam(a, b2, 0.045, 'wood_light', parent=f, bevel=0)
        box((0.03, 0.36, 0.42), 'honey', bevel=0.008, parent=f, loc=(0, 0, 0.265))
    # L4+: columns, hexagonal ring-beam, gold cap
    l4 = grp('l4', B, lv_min=4)
    ring_of(6, 0.8, lambda i, a, x, y: column(1.62, 0.07, parent=l4, loc=(x, y, 0.42)), start=0)
    hex_frame(0.94, 0.2, 0.12, 'gold', parent=l4, loc=(0, 0, 2.1))
    hex_frame(0.98, 0.07, 0.05, 'marble', parent=l4, loc=(0, 0, 2.185))
    lathe([(0.4, top - 0.42), (0.34, top - 0.2), (0.2, top - 0.02), (0.12, top + 0.03)], 'gold', segs=14, parent=l4, cap=False, name='cap')
    for i in range(6):                                         # honey sagging off the ring-beam between columns
        a = (i + 0.5) / 6 * TAU; x, y = math.cos(a) * 0.74, math.sin(a) * 0.74
        sweep([(x, y, 2.06), (x, y, 1.9 - 0.08 * (i % 2)), (x, y, 1.74 - 0.14 * (i % 2))], [0.06, 0.035, 0.055], 'honey', sides=6, parent=l4)
    # L5: the Golden Comb
    l5 = grp('l5', B, lv_min=5)
    C = (0, 0.62, 2.78); cr = 0.28
    cells = [(0, 0)] + [(math.cos(i / 6 * TAU + PI / 6) * cr * 1.74, math.sin(i / 6 * TAU + PI / 6) * cr * 1.74) for i in range(6)]
    for i, (cx, cz) in enumerate(cells):
        hex_frame(cr, 0.055, 0.14, 'gold', parent=l5, loc=(C[0] + cx, C[1], C[2] + cz), rot=(HALF, 0, 0))
        if i: prism(6, cr - 0.05, 0.06, 'honey', parent=l5, loc=(C[0] + cx, C[1] + 0.03, C[2] + cz), rot=(HALF, 0, 0), bevel=0.01)
    prism(6, cr - 0.05, 0.1, 'crystal_amber', parent=B, loc=(C[0], C[1] + 0.04, C[2]), rot=(HALF, 0, 0), bevel=0.01, lv_min=5, glow=1.0, pulse=0.05, name='royal_cell')
    for sx in (-1, 1): beam((sx * 0.5, 0.62, 2.15), (sx * 0.34, 0.62, 2.42), 0.07, 'gold', parent=l5)          # comb sits on the ring-beam
    crown = grp('crown', B, loc=(0, 0, top + 0.36), lv_min=5, spin=0.6, bob=0.04)
    lathe([(0.17, 0), (0.19, 0.03), (0.17, 0.07), (0.15, 0.07), (0.15, 0)], 'gold', segs=10, parent=crown, cap=False)
    ring_of(5, 0.17, lambda i, a, x, y: crystal(0.045, 0.2, 'gold', sides=4, parent=crown, loc=(x, y, 0.02), waist=0.4))
    for i in (1, 4):                                           # two streams run from the beam into gold basins on the plinth
        a = (i + 0.5) / 6 * TAU; x, y = math.cos(a) * 0.8, math.sin(a) * 0.8
        sweep([(x, y, 2.06), (x, y, 1.2), (x, y, 0.56)], [0.05, 0.03, 0.045], 'honey', sides=6, parent=l5)
        lathe([(0.06, 0), (0.16, 0.05), (0.19, 0.13), (0.15, 0.13), (0.1, 0.08), (0, 0.08)], 'gold', segs=8, parent=l5, loc=(x, y, Z0))
    return finish(m, OUT_T)


@model
def build_beacon():
    """Beacon of Valor — a signal-fire tower. A fluted marble shaft on a stepped plinth carries a gilded
    cresset; its red fire is the rallying point that makes nearby towers fight harder. Slender and tall, hung
    with crimson war banners: the one unmistakably vertical, red-and-white piece in the set. Does not aim.
      L1  short shaft, cresset and fire, a single pennant
      L2  Battle Hymn / War Drums: crossbar with two long banners, a war drum on the plinth
      L3  Valor Aura: the shaft doubles in height and gains a balustraded gallery; clawed cresset, bigger fire
      L4  Heroic Presence / Overwatch: a revolving reflector yoke round the fire (lighthouse optic), three
          heater shields ranked on the plinth
      L5  Avatar of Valor / Grand Beacon: gilded wings spread from the gallery, a halo behind a towering fire
    """
    m = Model('beacon'); B = m.base
    lathe([(0.92, 0), (0.92, 0.16), (0.8, 0.2), (0.8, 0.36), (0.64, 0.42), (0.64, 0.5)], 'marble', segs=8, parent=B, smooth=False, name='plinth')
    band(0.8, 0.28, 0.07, 'gold', segs=8, parent=B, t=0.025)
    for i in range(4):                                         # buttress fins bracing the shaft
        a = i / 4 * TAU + PI / 4
        box((0.3, 0.16, 0.42), 'marble', bevel=0.03, parent=B, loc=(math.cos(a) * 0.48, math.sin(a) * 0.48, 0.7), rot=(0, 0, a), taper=0.45)

    def shaft(name, z1, **tags):
        g = grp(name, B, **tags)
        lathe([(0.44, 0.5), (0.46, 0.56), (0.37, 0.64), (0.3, z1 - 0.16), (0.34, z1 - 0.1), (0.42, z1 - 0.05), (0.42, z1)], 'marble', segs=10, parent=g, smooth=False)
        band(0.385, 0.66, 0.06, 'gold', segs=10, parent=g, t=0.02); band(0.31, z1 - 0.2, 0.06, 'gold', segs=10, parent=g, t=0.02)
        return g

    def cresset(g, z, k, claws=False):
        lathe([(0.12 * k, 0), (0.18 * k, 0.05), (0.2 * k, 0.1), (0.4 * k, 0.26), (0.44 * k, 0.34), (0.38 * k, 0.34), (0.2 * k, 0.2), (0, 0.2)], 'gold', segs=10, parent=g, loc=(0, 0, z), name='bowl')
        sphere(0.3 * k, 'basalt', parent=g, loc=(0, 0, z + 0.26), segs=8, rings=4, squash=0.45)               # coals
        if claws:
            for i in range(4):
                a = i / 4 * TAU + PI / 4; c, sn = math.cos(a), math.sin(a)
                sweep([(c * x, sn * x, z + dz) for x, dz in ((0.4 * k, 0.3), (0.56 * k, 0.5), (0.5 * k, 0.74), (0.36 * k, 0.9))], [0.04, 0.045, 0.035, 0.02], 'gold', sides=5, parent=g)

    s1 = shaft('shaft_1', 1.1, lv_max=1); cresset(s1, 1.1, 0.85)
    flame(B, (0, 0, 1.32), 0.72, lv_max=1)
    pennant(s1, (0.0, 0.34, 1.02), 0.9, 0.5, yaw=0.3)
    s2 = shaft('shaft_2', 1.45, lv_min=2, lv_max=2); cresset(s2, 1.45, 0.92)
    flame(B, (0, 0, 1.69), 0.85, lv_min=2, lv_max=2)
    pennant(s2, (0.0, 0.34, 1.4), 0.95, 0.5, yaw=0.3)
    s3 = shaft('shaft_t', 1.9, lv_min=3)
    lathe([(0.42, 1.9), (0.62, 1.96), (0.62, 2.02), (0.56, 2.02)], 'marble', segs=10, parent=s3, smooth=False, name='gallery')
    band(0.6, 2.17, 0.045, 'gold', segs=10, parent=s3, t=0.02)                                               # handrail
    ring_of(10, 0.6, lambda i, a, x, y: lathe([(0.025, 0), (0.04, 0.05), (0.02, 0.1), (0.035, 0.15)], 'gold', segs=5, parent=s3, loc=(x, y, 2.02)))
    cresset(s3, 2.02, 1.0, claws=True)
    flame(B, (0, 0, 2.28), 1.0, lv_min=3, lv_max=4)
    flame(B, (0, 0, 2.28), 1.4, 'glow_fire', 'glow_holy', lv_min=5)

    # L2: banners on a crossbar, war drum
    l2 = grp('l2', B, lv_min=2, lv_max=2)
    tube([(-0.8, 0, 1.3), (0.8, 0, 1.3)], 0.03, 'gold', parent=l2, sides=6)
    for sx in (-1, 1): banner(l2, (sx * 0.62, -0.02, 1.28), 0.34, 0.8)
    drum = grp('drum', B, loc=(-0.5, -0.52, 0.42), rot=(0.5, 0.25, 0), lv_min=2)
    lathe([(0.2, 0), (0.23, 0.02), (0.25, 0.14), (0.23, 0.26), (0.2, 0.28)], 'cloth_red', segs=10, parent=drum)
    for z in (0.0, 0.28): band(0.21, z, 0.04, 'gold', segs=10, parent=drum, t=0.03)
    lathe([(0.2, 0.285), (0, 0.3)], 'bone', segs=10, parent=drum)
    # L3+: long banners from the gallery
    l3 = grp('l3', B, lv_min=3)
    tube([(-0.84, 0, 1.98), (0.84, 0, 1.98)], 0.03, 'gold', parent=l3, sides=6)
    for sx in (-1, 1): banner(l3, (sx * 0.74, -0.02, 1.96), 0.34, 1.0, tails=1)
    # L4+: revolving reflector yoke and shields
    yoke = spinner('optic', B, loc=(0, 0, 2.62), speed=1.2, lv_min=4)
    torus(0.6, 0.03, 'gold', parent=yoke, rot=(HALF, 0, 0), segs=18, tube=4)
    for sx in (-1, 1):                                         # two bullseye signal lenses in gilt bezels
        lathe([(0, 0.07), (0.14, 0.04), (0.2, 0), (0.14, -0.04), (0, -0.07)], 'crystal_rose', segs=10, parent=yoke, loc=(sx * 0.6, 0, 0), rot=(0, HALF, 0), name='lens')
        torus(0.21, 0.035, 'gold', parent=yoke, loc=(sx * 0.6, 0, 0), rot=(0, HALF, 0), segs=10, tube=4)
    l4 = grp('l4', B, lv_min=4)
    for i, a in enumerate((-HALF - 0.05, -0.55, PI - 0.5)):
        sh = grp('shield', l4, loc=(math.cos(a) * 0.86, math.sin(a) * 0.86, 0.2), rot=(0.3, 0, a + HALF))
        plate([(-0.2, 0.42), (0.2, 0.42), (0.2, 0.14), (0, -0.1), (-0.2, 0.14)], 0.045, 'cloth_red', parent=sh, rot=(HALF, 0, 0), bevel=0.012)
        box((0.07, 0.03, 0.5), 'gold', bevel=0.008, parent=sh, loc=(0, -0.03, 0.17)); box((0.4, 0.03, 0.07), 'gold', bevel=0.008, parent=sh, loc=(0, -0.03, 0.28))
    # L5: wings and halo
    l5 = grp('l5', B, lv_min=5)
    for sx in (-1, 1):
        w = [(0.0, 0.0), (0.2, -0.1), (0.5, -0.02), (0.72, 0.2), (0.86, 0.52), (0.9, 0.92), (0.84, 1.42), (0.72, 1.12), (0.62, 1.2), (0.52, 0.92), (0.42, 0.98), (0.34, 0.7), (0.22, 0.74), (0.16, 0.42), (0.0, 0.4)]
        plate([(sx * x, y) for x, y in (w if sx > 0 else reversed(w))], 0.05, 'gold', parent=l5, loc=(sx * 0.46, 0.1, 2.06), rot=(HALF - 0.32, 0, 0), bevel=0.012)
        beam((sx * 0.4, 0.12, 2.0), (sx * 0.9, 0.24, 2.38), 0.07, 'gold', parent=l5)                         # wing spar bracketed to the gallery
    torus(0.62, 0.05, 'glow_holy', parent=B, loc=(0, 0.3, 2.9), rot=(HALF - 0.32, 0, 0), segs=20, tube=5, lv_min=5, glow=1.0, name='halo')
    return finish(m, OUT_T)


@model
def build_bard():
    """Bard of Echoes — an enchanted bandstand that plays itself. A marble dais carries a great gilded lyre
    whose strings are struck by a singing crystal; every chord goes out as a ring of sound that dazes slimes
    and quickens allies. Brass horns throw the sound outward. It does not aim: horns breathe, notes orbit.
      L1  dais, lyre and its resonator crystal
      L2  Sweet Melody / Sharp Notes: two gramophone horns on swan-neck stands
      L3  Anthem / Sonic Boom: a fuchsia band-shell rises behind the lyre to project the sound forward
      L4  Symphony / Shatter Chord: a rank of gilded organ pipes stands behind the shell
      L5  Maestro / Song of Ages: taller pipe rank with a crowning fanfare pair, and a slow halo of crystal notes
    """
    m = Model('bard'); B = m.base
    lathe([(0.95, 0), (0.95, 0.12), (0.88, 0.16), (0.88, 0.3), (0.8, 0.36), (0, 0.36)], 'marble', segs=12, parent=B, smooth=False, name='dais')
    band(0.88, 0.23, 0.06, 'gold', segs=12, parent=B, t=0.02)
    lathe([(0.62, 0.36), (0.6, 0.42), (0, 0.42)], 'petal_pink', segs=12, parent=B, smooth=False, name='carpet')
    # the lyre: sound box, two swept arms, yoke, strings
    box((0.56, 0.3, 0.26), 'wood', bevel=0.04, parent=B, loc=(0, -0.1, 0.55), taper=0.85)
    for sx in (-1, 1):
        sweep([(sx * 0.2, -0.1, 0.62), (sx * 0.46, -0.1, 0.95), (sx * 0.5, -0.1, 1.35), (sx * 0.34, -0.1, 1.72), (sx * 0.42, -0.1, 1.96)], [0.075, 0.07, 0.06, 0.05, 0.03], 'gold', sides=7, parent=B)
        sphere(0.06, 'gold', parent=B, loc=(sx * 0.42, -0.1, 1.98), segs=6, rings=4)
    tube([(-0.46, -0.1, 1.62), (0.46, -0.1, 1.62)], 0.045, 'gold', parent=B, sides=6, name='yoke')
    for i in range(5): tube([((i - 2) * 0.1, -0.1, 0.66), ((i - 2) * 0.13, -0.1, 1.62)], 0.014, 'silver', parent=B, sides=4)
    crystal(0.13, 0.42, 'crystal_rose', parent=B, loc=(0, -0.24, 0.92), waist=0.5, glow=1.5, bob=0.05, name='resonator')
    # L2+: gramophone horns
    l2 = grp('horns', B, lv_min=2, pulse=0.03)
    for sx in (-1, 1):
        sweep([(sx * 0.66, -0.3, 0.36), (sx * 0.66, -0.3, 0.8), (sx * 0.72, -0.36, 1.0)], [0.05, 0.035, 0.03], 'brass', sides=6, parent=l2)
        horn(0.62, 0.3, parent=l2, loc=(sx * 0.7, -0.34, 0.98), rot=(0.95, 0, sx * 0.75))
    # L3+: band-shell (a slice of a dome, open to the front) with a gilt proscenium rib
    l3 = grp('shell', B, lv_min=3)
    out = [(0.92 * math.cos(t), 0.36 + 1.95 * math.sin(t)) for t in (0, 0.3, 0.6, 0.9, 1.2, 1.5)]
    inn = [(0.84 * math.cos(t), 0.36 + 1.87 * math.sin(t)) for t in (1.5, 1.2, 0.9, 0.6, 0.3, 0)]
    revolve(out + inn, 0.25, PI - 0.25, 'petal_pink', segs=10, parent=l3)
    for a in (0.25, PI - 0.25):
        sweep([(math.cos(a) * r * 0.99, math.sin(a) * r * 0.99, z) for r, z in out], [0.05] * 6, 'gold', sides=5, parent=l3)
    sphere(0.1, 'gold', parent=l3, loc=(0, 0.04, 2.34), segs=8, rings=5)
    # L4+: organ pipes behind the shell (speaking length graded like a real rank)
    def pipes(name, hs, r, y, **tags):
        g = grp(name, B, **tags); n = len(hs)
        for i, h in enumerate(hs):
            x = (i - (n - 1) / 2) * r * 2.25; yy = y - abs(x) * 0.35
            lathe([(r, 0.2), (r, h - 0.06), (r * 1.18, h - 0.03), (r * 1.18, h), (r * 0.8, h), (r * 0.8, h - 0.12)], 'gold', segs=7, parent=g, loc=(x, yy, 0), cap=False)
            lathe([(r * 0.5, 0.0), (r, 0.2)], 'brass', segs=7, parent=g, loc=(x, yy, 0), cap=False)                # pipe foot
        box((n * r * 2.3 + 0.1, 0.3, 0.3), 'wood_dark', bevel=0.03, parent=g, loc=(0, y - 0.12, 0.15))           # wind chest
        return g
    pipes('pipes_4', [2.2, 2.6, 2.95, 3.1, 2.95, 2.6, 2.2], 0.085, 0.9, lv_min=4, lv_max=4)
    pipes('pipes_5', [2.3, 2.75, 3.15, 3.45, 3.6, 3.45, 3.15, 2.75, 2.3], 0.075, 0.9, lv_min=5)
    l5 = grp('fanfare', B, lv_min=5, pulse=0.03)
    for sx in (-1, 1): horn(0.7, 0.26, 'gold', parent=l5, loc=(sx * 0.3, 0.5, 2.5), rot=(1.15, 0, sx * 0.5))
    notes = spinner('notes', B, loc=(0, 0, 3.0), speed=0.7, lv_min=5, bob=0.08)
    parts = []
    for i in range(5):
        a = i / 5 * TAU; x, y = math.cos(a) * 0.85, math.sin(a) * 0.85; z = 0.1 * math.sin(i * 2.1)
        parts += [sphere(0.1, 'crystal_rose', parent=notes, loc=(x, y, z), segs=7, rings=4, squash=0.75),
                  tube([(x + 0.085, y, z), (x + 0.085, y, z + 0.38)], 0.022, 'crystal_rose', parent=notes, sides=4),
                  plate([(0, 0), (0.17, -0.07), (0.15, -0.18), (0, -0.1)], 0.03, 'crystal_rose', parent=notes, loc=(x + 0.085, y, z + 0.38), rot=(HALF, 0, a), bevel=0)]
    join(parts, 'notes_mesh', glow=1.0)
    return finish(m, OUT_T)


@model
def build_sundial():
    """Chrono Sundial — a garden sundial that keeps more than the hour. A turned marble baluster holds a great
    sandstone dial, tipped towards the viewer, with a gilt gnomon; where its shadow falls time runs slow for
    slimes and fast for allies. Does not aim. Its identity is the flat tilted disc and the hourglass — warm
    sand and gold, where the Orrery is a violet sphere of rings.
      L1  baluster, dial with hour studs, gnomon
      L2  Hourglass: a brass-framed sandglass on a swan-neck bracket behind the dial
      L3  Time Warp: a gold hour-ring turns round the dial, amber crystals at the quarters
      L4  Temporal Rift / Stasis: a second, tilted ring counter-turns; the gnomon becomes a tall amber shard
      L5  Lord of Time / Eternity: a giant hourglass floats and turns above the dial, gilt hands sweep the face
    """
    m = Model('sundial'); B = m.base
    lathe([(0.92, 0), (0.92, 0.12), (0.8, 0.17), (0.8, 0.3), (0.5, 0.38), (0.3, 0.58), (0.27, 0.72), (0.36, 0.9), (0.32, 1.0), (0.26, 1.05), (0.44, 1.14), (0.48, 1.2), (0, 1.2)],
          'marble', segs=12, parent=B, name='baluster')
    band(0.8, 0.235, 0.06, 'gold', segs=12, parent=B, t=0.02); band(0.3, 1.02, 0.05, 'gold', segs=12, parent=B, t=0.03)
    D = grp('dial', B, loc=(0, -0.05, 1.42), rot=(0.5, 0, 0))                                                  # face tipped towards −Y
    lathe([(0, 0.07), (0.62, 0.07), (0.66, 0.1), (0.8, 0.1), (0.84, 0.04), (0.8, -0.06), (0.3, -0.12), (0, -0.12)], 'sandstone', segs=16, parent=D, name='plate')
    lathe([(0.66, 0.1), (0.8, 0.1), (0.8, 0.125), (0.66, 0.125)], 'gold', segs=16, parent=D, cap=False, name='chapter_ring')
    ring_of(12, 0.52, lambda i, a, x, y: box((0.16 if i % 3 == 0 else 0.09, 0.05, 0.03), 'bronze', bevel=0.008, parent=D, loc=(x, y, 0.08), rot=(0, 0, a)))
    gn = grp('gnomon', D, lv_max=3)
    plate([(-0.3, 0), (0.6, 0), (-0.3, 0.8)], 0.08, 'gold', parent=gn, loc=(0, 0, 0.07), rot=(HALF, 0, -0.5), bevel=0.012)
    # L2–4: hourglass on a bracket
    l2 = grp('glass_s', B, lv_min=2, lv_max=4)
    sweep([(0, 0.3, 0.95), (0, 0.62, 1.2), (0, 0.72, 1.65), (0, 0.66, 1.98)], [0.05, 0.045, 0.04, 0.035], 'brass', sides=6, parent=l2)
    hourglass(l2, 0.6, 0.2, loc=(0, 0.66, 2.3))
    # L3+: hour ring and quarter crystals
    r3 = spinner('hour_ring', D, loc=(0, 0, 0.16), speed=0.35, lv_min=3)
    torus(0.98, 0.04, 'gold', parent=r3, segs=24, tube=5)
    ring_of(12, 0.98, lambda i, a, x, y: sphere(0.075 if i % 3 == 0 else 0.05, 'crystal_amber' if i % 3 == 0 else 'gold', parent=r3, loc=(x, y, 0), segs=6, rings=4))
    l3 = grp('quarters', B, lv_min=3)
    ring_of(4, 0.86, lambda i, a, x, y: (crystal(0.11, 0.5, 'crystal_amber', parent=l3, loc=(x, y, 0.1), waist=0.6), box((0.26, 0.26, 0.14), 'marble', bevel=0.03, parent=l3, loc=(x, y, 0.07), rot=(0, 0, a))), start=PI / 4)
    # L4+: counter-ring and the amber shard gnomon
    r4 = spinner('rift_ring', B, loc=(0, -0.05, 1.5), tilt=(-0.55, 0.5, 0), speed=-0.5, lv_min=4)
    torus(1.12, 0.035, 'brass', parent=r4, segs=24, tube=5)
    ring_of(4, 1.12, lambda i, a, x, y: crystal(0.07, 0.3, 'crystal_amber', sides=4, parent=r4, loc=(x, y, -0.15), waist=0.5))
    crystal(0.27, 1.55, 'crystal_amber', sides=4, parent=D, loc=(0, 0.02, 0.0), rot=(-0.3, 0.12, PI / 4), waist=0.22, lv_min=4, glow=1.2, name='shard')
    # L5: the great glass and sweeping hands
    hands = spinner('hands', D, loc=(0, 0, 0.14), speed=-1.6, lv_min=5)
    plate([(-0.05, -0.04), (0.5, -0.03), (0.62, 0), (0.5, 0.03), (-0.05, 0.04)], 0.03, 'gold', parent=hands)
    plate([(-0.04, -0.045), (0.3, -0.04), (0.4, 0), (0.3, 0.04), (-0.04, 0.045)], 0.03, 'gold', parent=hands, rot=(0, 0, 2.2), loc=(0, 0, 0.03))
    big = grp('glass_b', B, loc=(0, 0.3, 2.95), lv_min=5, spin=0.5, bob=0.07, bob_speed=1.1)
    hourglass(big, 1.15, 0.36, frame='gold')
    return finish(m, OUT_T)


# ═════════════════════════════ SUMMONERS ═════════════════════════════
def gable_roof(parent, w, d, h, z, material='clay', y=0.0, x=0.0):
    """Pitched roof with eaves: a triangular prism running along Y, plus a ridge beam."""
    plate([(-w / 2, 0), (w / 2, 0), (0, h)], d, material, parent=parent, loc=(x, y, z), rot=(HALF, 0, 0), bevel=0.025)
    beam((x, y - d / 2 - 0.03, z + h), (x, y + d / 2 + 0.03, z + h), 0.08, 'wood_dark', parent=parent)


def stack(parent, x, y, z0, z1, r=0.13, cap='copper'):
    """Brick chimney stack with a corbelled head and a metal cowl."""
    prism(4, r * 1.45, z1 - z0, 'clay', r_top=r * 1.2, parent=parent, loc=(x, y, z0), rot=(0, 0, PI / 4), bevel=0.02)
    prism(4, r * 1.6, 0.1, 'stone', parent=parent, loc=(x, y, z1 - 0.04), rot=(0, 0, PI / 4), bevel=0.02)
    lathe([(r * 0.8, 0.06), (r * 0.9, 0.18), (r * 1.25, 0.2), (r * 0.5, 0.34), (0, 0.36)], cap, segs=8, parent=parent, loc=(x, y, z1))


def windup_key(parent, loc, k=1.0, material='brass', **tags):
    """Butterfly wind-up key on a vertical spindle; spins about Z."""
    g = grp('key', parent, loc=loc, spin=2.0, **tags)
    tube([(0, 0, 0), (0, 0, 0.42 * k)], 0.04 * k, material, parent=g, sides=6)
    for sx in (-1, 1): torus(0.16 * k, 0.045 * k, material, parent=g, loc=(sx * 0.2 * k, 0, 0.52 * k), rot=(HALF, 0, 0), segs=10, tube=5)
    box((0.14 * k, 0.1 * k, 0.12 * k), material, bevel=0.015, parent=g, loc=(0, 0, 0.46 * k))
    return g


def automaton(parent, loc, k=1.0, body='copper', yaw=0.0):
    """Wind-up golem: barrel body, dome head with a visor slit, stub limbs, key in its back. Faces −Y."""
    g = scale(grp('bot', parent, loc=loc, rot=(0, 0, yaw)), k)
    lathe([(0.1, 0.12), (0.15, 0.16), (0.16, 0.36), (0.12, 0.42)], body, segs=8, parent=g)
    lathe([(0.11, 0.42), (0.12, 0.5), (0.08, 0.58), (0, 0.6)], 'brass', segs=8, parent=g)
    box((0.14, 0.03, 0.035), 'glow_ember', bevel=0, parent=g, loc=(0, -0.11, 0.5))
    for sx in (-1, 1):
        sweep([(sx * 0.08, 0, 0.14), (sx * 0.09, -0.02, 0)], [0.05, 0.06], 'iron', sides=5, parent=g)
        sweep([(sx * 0.17, 0, 0.36), (sx * 0.23, -0.05, 0.2)], [0.04, 0.055], 'iron', sides=5, parent=g)
    torus(0.06, 0.02, 'brass', parent=g, loc=(0, 0.2, 0.3), rot=(0, HALF, 0), segs=8, tube=4)
    return g


@model
def build_workshop():
    """Clockwork Workshop — a tinker's half-timbered shop on a mossy stone footing. Wind-up golems are built
    inside and march out of the front door onto the road. A brass drive gear turns on the gable; from L2 a
    giant butterfly key on the ridge keeps the mainspring wound. Does not aim.
      L1  the shop: plastered walls in a timber frame, tiled gable roof, one brick stack, gear on the gable,
          a finished golem waiting at the door
      L2  Thicker Plating / Spring Coils: the great wind-up key on the ridge, an anvil and plate stock outside
      L3  Steam Knights / Mass Production: a tall lean-to assembly bay with its own roof and a second stack
      L4  Siege Automaton / Factory Floor: a timber jib crane swings a golem torso over the yard; taller stacks
      L5  Colossal Mech / Gigafactory: the head and shoulders of a colossal mech stand finished behind the
          shop, eyes lit, with its own key turning
    """
    m = Model('workshop'); B = m.base
    stone_ring(0.86, 11, 'stone', h=0.24, depth=0.28, parent=B, seed=4, alt='stone_dark')
    lathe([(0.76, 0), (0.76, 0.2), (0.7, 0.24), (0, 0.24)], 'dirt', segs=12, parent=B)
    for a in (0.4, 2.2, 3.6, 5.3): sphere(0.16, 'moss', parent=B, loc=(math.cos(a) * 0.88, math.sin(a) * 0.88, 0.22), segs=6, rings=3, squash=0.5)
    W, Dp, Hw, Z = 1.0, 0.86, 0.74, 0.24; X0, Y0 = -0.14, 0.06
    box((W, Dp, Hw), 'sandstone', bevel=0.02, parent=B, loc=(X0, Y0, Z + Hw / 2))
    for sx in (-1, 1):
        for sy in (-1, 1): box((0.1, 0.1, Hw + 0.02), 'wood_dark', bevel=0.012, parent=B, loc=(X0 + sx * W / 2, Y0 + sy * Dp / 2, Z + Hw / 2))
        beam((X0 + sx * W / 2, Y0 - Dp / 2 - 0.01, Z + 0.1), (X0 + sx * 0.12, Y0 - Dp / 2 - 0.01, Z + Hw), 0.07, 'wood_dark', parent=B, bevel=0.01)
    beam((X0 - W / 2, Y0 - Dp / 2 - 0.01, Z + Hw), (X0 + W / 2, Y0 - Dp / 2 - 0.01, Z + Hw), 0.09, 'wood_dark', parent=B, bevel=0.01)
    plate([(-0.17, 0), (0.17, 0), (0.17, 0.36), (0.1, 0.48), (-0.1, 0.48), (-0.17, 0.36)], 0.06, 'wood_dark', parent=B, loc=(X0, Y0 - Dp / 2, Z), rot=(HALF, 0, 0), bevel=0.01)   # door
    gable_roof(B, W + 0.26, Dp + 0.2, 0.62, Z + Hw, 'clay', y=Y0, x=X0)
    stack(B, X0 - 0.3, Y0 + 0.2, Z + Hw + 0.2, 2.0)
    gsp = spinner('gear', B, loc=(X0, Y0 - Dp / 2 - 0.14, Z + Hw + 0.26), tilt=(HALF, 0, 0), speed=0.9)
    gear(10, 0.2, 0.07, 'brass', parent=gsp); lathe([(0.07, -0.06), (0.07, 0.06)], 'iron', segs=6, parent=gsp)
    automaton(B, (0.22, -0.6, Z), 0.9)
    # L2+: ridge key, anvil and plate stock
    windup_key(B, (X0, Y0, Z + Hw + 0.6), 1.25, lv_min=2)
    l2 = grp('yard', B, lv_min=2)
    lathe([(0.12, 0), (0.1, 0.06), (0.06, 0.12), (0.07, 0.2), (0.16, 0.24), (0.16, 0.3)], 'iron', segs=4, parent=l2, loc=(0.62, -0.38, Z), smooth=False, scale=(1.5, 0.8, 1))  # anvil
    for i in range(3): box((0.3, 0.2, 0.035), 'copper', bevel=0.008, parent=l2, loc=(0.64, 0.1, Z + 0.03 + i * 0.045), rot=(0, 0, 0.2 * i))
    # L3+: assembly bay
    l3 = grp('bay', B, lv_min=3)
    box((0.5, 0.7, 1.25), 'sandstone', bevel=0.02, parent=l3, loc=(0.56, 0.2, Z + 0.62))
    for sy in (-1, 1): box((0.09, 0.09, 1.27), 'wood_dark', bevel=0.012, parent=l3, loc=(0.8, 0.2 + sy * 0.35, Z + 0.63))
    box((0.04, 0.3, 0.3), 'glow_ember', bevel=0, parent=l3, loc=(0.82, 0.2, Z + 0.85))                           # furnace-lit window
    for dz in (0.72, 0.98): box((0.05, 0.34, 0.035), 'wood_dark', bevel=0, parent=l3, loc=(0.825, 0.2, Z + dz))
    gable_roof(l3, 0.72, 0.86, 0.42, Z + 1.25, 'copper', y=0.2, x=0.56)
    stack(l3, 0.56, 0.42, Z + 1.4, 2.72, 0.12)
    # L4+: jib crane with a torso on the hook, taller main stack
    l4 = grp('crane', B, lv_min=4)
    stack(l4, X0 - 0.3, Y0 + 0.2, 1.95, 3.0, 0.11, cap='brass')
    beam((-0.74, -0.52, Z), (-0.74, -0.52, 2.2), 0.1, 'wood', parent=l4)
    beam((-0.74, -0.52, 2.15), (0.05, -0.74, 2.5), 0.08, 'wood', parent=l4); beam((-0.74, -0.52, 1.5), (-0.3, -0.64, 2.3), 0.06, 'wood_dark', parent=l4)
    tube([(0.02, -0.73, 2.48), (0.02, -0.73, 1.95)], 0.015, 'rope', parent=l4, sides=4)
    hook = grp('load', B, loc=(0.02, -0.73, 1.5), lv_min=4, bob=0.05, bob_speed=1.0)
    automaton(hook, (0, 0, -0.1), 1.1, body='iron')
    # L5: the colossal mech behind the shop
    l5 = grp('mech', B, lv_min=5)
    lathe([(0.5, 1.3), (0.62, 1.5), (0.66, 2.3), (0.5, 2.52), (0.2, 2.6)], 'copper', segs=10, parent=l5, loc=(-0.1, 0.52, 0), scale=(1.15, 0.7, 1))       # chest
    for sx in (-1, 1):
        lathe([(0.2, -0.16), (0.3, -0.05), (0.3, 0.1), (0.2, 0.2), (0, 0.24)], 'brass', segs=8, parent=l5, loc=(-0.1 + sx * 0.78, 0.52, 2.3))            # pauldrons
        ring_of(5, 0.26, lambda i, a, x, y: sphere(0.04, 'iron', parent=l5, loc=(-0.1 + sx * 0.78 + x, 0.52 + y, 2.36), segs=4, rings=3))
    lathe([(0.22, 2.58), (0.3, 2.68), (0.32, 2.95), (0.24, 3.12), (0.1, 3.2), (0, 3.2)], 'brass', segs=10, parent=l5, loc=(-0.1, 0.5, 0))               # helm
    box((0.1, 0.34, 0.5), 'copper', bevel=0.02, parent=l5, loc=(-0.1, 0.36, 3.1), rot=(-0.3, 0, 0))                                                     # crest
    box((0.4, 0.05, 0.08), 'glow_ember', bevel=0, parent=B, loc=(-0.1, 0.19, 2.88), lv_min=5, glow=1.5, name='visor')
    windup_key(B, (-0.1, 0.7, 2.5), 1.0, 'gold', lv_min=5).parent.rotation_euler if False else None
    return finish(m, OUT_T)


def membrane(pts, material, parent):
    """A thin skin stretched through 3D points (one polygon; tower materials are double-sided)."""
    bm = bmesh.new(); vs = [bm.verts.new(p) for p in pts]; bm.faces.new(vs)
    return sfkit._finish(bm, 'membrane', material, parent, (0, 0, 0), (0, 0, 0), 1, 0, False, {})


def dragon_wing(g, sy, s, bone, skin):
    """Bat-built dragon wing, raised half-open: an arm bone to the wrist, three finger bones fanning from it, and the
    membrane stretched between them in panels whose trailing edges sag towards the wrist (scalloped, not a flat sheet).
    Every panel lies at its own angle, so the wing has camber and catches light like a real sail of skin."""
    S0 = Vector((0.02, sy * 0.14, 0.4)); Wr = Vector((0.12 * s, sy * (0.14 + 0.42 * s), 0.4 + 0.34 * s))
    tips = [Vector((0.06 * s, sy * (0.14 + 0.92 * s), 0.4 + 0.58 * s)), Vector((-0.3 * s, sy * (0.14 + 0.9 * s), 0.4 + 0.3 * s)),
            Vector((-0.58 * s, sy * (0.14 + 0.6 * s), 0.4 + 0.06 * s))]
    R = Vector((-0.42 * s, sy * 0.12, 0.3))
    sweep([S0, Wr], [0.05, 0.035], bone, sides=5, parent=g)
    for t in tips: sweep([Wr, t], [0.028, 0.008], bone, sides=4, parent=g)
    sag = lambda a, b, k=0.28: (a + b) / 2 + (Wr - (a + b) / 2) * k
    edge = [tips[0], sag(tips[0], tips[1]), tips[1], sag(tips[1], tips[2]), tips[2], sag(tips[2], R, 0.2), R]
    for i in range(0, len(edge) - 2, 2): membrane([Wr, edge[i], edge[i + 1], edge[i + 2]], skin, g)
    membrane([Wr, R, S0], skin, g)
    membrane([S0, Wr, tips[0] * 0.15 + Wr * 0.85], skin, g)


def dragon(parent, loc, k=1.0, tier=0, yaw=0.0, **tags):
    """Dragonling crouched nose-to-+X. tier 0 hatchling (stub horns, small wings), 1 drake (swept horns, back
    spines, bigger wings), 2 sovereign (gold crown-horns, gold breast-plate scales, great wings)."""
    g = scale(grp('dragon', parent, loc=loc, rot=(0, 0, yaw), **tags), k)
    skin, dark = 'leaf', 'leaf_dark'
    sweep([(-0.95, 0.12, 0.06), (-0.7, 0.2, 0.08), (-0.42, 0.1, 0.14), (-0.15, 0, 0.24), (0.12, 0, 0.3), (0.3, 0, 0.48), (0.4, 0, 0.68)], [0.0, 0.05, 0.11, 0.21, 0.2, 0.12, 0.1], skin, sides=8, parent=g)
    lathe([(0.1, -0.04), (0.15, 0.06), (0.13, 0.2), (0.085, 0.34), (0.06, 0.42), (0, 0.44)], skin, segs=8, parent=g, loc=(0.36, 0, 0.74), rot=(0, HALF + 0.15, 0), name='head')
    box((0.26, 0.13, 0.04), 'bone' if tier < 2 else 'gold', bevel=0.01, parent=g, loc=(0.6, 0, 0.64), rot=(0, 0.3, 0))          # lower jaw
    for sy in (-1, 1):
        sphere(0.04, 'glow_ember', parent=g, loc=(0.5, sy * 0.12, 0.8), segs=5, rings=3)
        cone(0.045 + 0.01 * tier, 0.16 + 0.12 * tier, 'gold' if tier == 2 else 'bone', parent=g, loc=(0.36, sy * 0.1, 0.86), rot=(0, -0.9, sy * 0.3), segs=5)
        sphere(0.13, skin, parent=g, loc=(-0.2, sy * 0.2, 0.18), segs=6, rings=4, scale=(1.2, 0.8, 1.2))                    # haunch
        sweep([(0.14, sy * 0.17, 0.2), (0.22, sy * 0.22, 0.02)], [0.06, 0.07], skin, sides=5, parent=g)
        dragon_wing(g, sy, 0.72 + 0.3 * tier, 'gold' if tier == 2 else skin, 'clay' if tier < 2 else 'cloth_red')
    if tier:
        for i in range(4): cone(0.04, 0.14 + 0.04 * tier, 'bone', parent=g, loc=(-0.5 + i * 0.2, 0.06 * (i < 1), 0.26 + 0.06 * i), rot=(0, -0.4, 0), segs=4)
    if tier == 2:
        lathe([(0.2, -0.1), (0.23, 0), (0.2, 0.12)], 'gold', segs=8, parent=g, loc=(0.2, 0, 0.36), rot=(0, 0.9, 0), cap=False)          # breast band
    sphere(0.05 + 0.015 * tier, 'glow_fire', parent=g, loc=(0.72, 0, 0.7), segs=6, rings=4, glow=2.0, name='ember')
    return g


@model
def build_roost():
    """Dragonling Roost — a mossy crag stacked into a hatching tower, with a woven nest on top. The dragon on
    the nest is the weapon: it turns to face its target (turret) and spits homing fire.
      L1  low crag, stick nest, one hatchling
      L2  Second Egg / Hatchling Fury: speckled eggs in the nest, a gnawed bone heap, perch post with lantern
      L3  Wyvern / Brood Mother: the crag grows a second tier; the hatchling is now a horned drake
      L4  Elder Dragon / Dragon Flight: stone horns curl up round the nest, braziers burn on the ledges
      L5  Dragon Sovereign / Endless Brood: tallest crag with a gold hoard spilling down it; a crowned,
          great-winged sovereign on the nest and two hatchlings wheeling overhead
    """
    m = Model('roost'); B = m.base
    stone_ring(0.84, 9, 'stone_dark', h=0.22, depth=0.3, parent=B, seed=12, alt='stone', jitter=0.25)

    def crag(name, tiers, **tags):
        g = grp(name, B, **tags); z = 0.1
        for i, (r, h) in enumerate(tiers):
            rock((r, r * 0.92, h * 0.62), 'stone' if i % 2 == 0 else 'stone_dark', seed=40 + i * 3 + len(tiers), n=16, parent=g, loc=(0.05 * (i % 2), 0, z + h * 0.5), rot=(0, 0, i * 1.3))
            sphere(r * 0.5, 'moss', parent=g, loc=(math.cos(i * 2.2 + 1) * r * 0.62, math.sin(i * 2.2 + 1) * r * 0.62, z + h * 0.72), segs=6, rings=3, squash=0.45)
            z += h * 0.86
        # nest: ring of woven sticks
        torus(0.46, 0.11, 'wood', parent=g, loc=(0, 0, z + 0.04), segs=10, tube=5)
        for i in range(9):
            a = i * 0.7; c, s_ = math.cos(a), math.sin(a)
            tube([(c * 0.3 - s_ * 0.3, s_ * 0.3 + c * 0.3, z + 0.02), (c * 0.55 + s_ * 0.25, s_ * 0.55 - c * 0.25, z + 0.14 + 0.03 * (i % 3))], 0.028, 'wood_dark' if i % 2 else 'wood_light', parent=g, sides=4)
        lathe([(0.4, z + 0.02), (0, z - 0.02)], 'rope', segs=8, parent=g)
        return z + 0.06

    z1 = crag('crag_1', [(0.74, 0.62), (0.6, 0.55)], lv_max=2)
    z3 = crag('crag_3', [(0.78, 0.62), (0.68, 0.55), (0.56, 0.5)], lv_min=3, lv_max=4)
    z5 = crag('crag_5', [(0.8, 0.62), (0.72, 0.55), (0.62, 0.52), (0.54, 0.46)], lv_min=5)
    T = m.make_turret(0.0)
    dragon(T, (0, 0, z1), 0.85, 0, lv_max=2, bob=0.02, recoil=0.08)
    dragon(T, (0, 0, z3), 1.08, 1, lv_min=3, lv_max=4, bob=0.02, recoil=0.1)
    dragon(T, (0, 0, z5), 1.3, 2, lv_min=5, bob=0.02, recoil=0.12)
    grp('muzzle', T, loc=(0.7, 0, z1 + 0.6), lv_max=2); grp('muzzle', T, loc=(0.88, 0, z3 + 0.76), lv_min=3, lv_max=4); grp('muzzle', T, loc=(1.05, 0, z5 + 0.92), lv_min=5)
    # L2: eggs, bones, lantern perch (on the low crag)
    def eggs(g, z, n):
        for i in range(n):
            a = 2.4 + i * 1.5; lathe([(0, 0), (0.09, 0.07), (0.1, 0.14), (0.06, 0.24), (0, 0.27)], ('bone', 'crystal_green', 'petal_gold')[i % 3], segs=7, parent=g, loc=(math.cos(a) * 0.42, math.sin(a) * 0.42, z + 0.04), rot=(0.3, 0, a), scale=1.5)
    l2 = grp('l2', B, lv_min=2, lv_max=2); eggs(l2, z1, 2)
    perch = grp('perch', B, lv_min=2)
    tube([(-0.8, -0.3, 0.1), (-0.82, -0.3, 1.25), (-0.6, -0.34, 1.4)], 0.04, 'wood_dark', parent=perch, sides=5)
    lathe([(0.03, 0.02), (0.09, 0), (0.1, -0.16), (0.05, -0.2)], 'iron', segs=6, parent=perch, loc=(-0.6, -0.34, 1.34))
    for i, (x, y, r) in enumerate([(0.7, -0.5, 0.0), (0.78, -0.4, 0.9), (0.62, -0.58, 2.0)]): tube([(x - 0.14 * math.cos(r), y - 0.14 * math.sin(r), 0.26), (x + 0.14 * math.cos(r), y + 0.14 * math.sin(r), 0.3)], 0.03, 'bone', parent=perch, sides=4)
    sphere(0.06, 'glow_ember', parent=B, loc=(-0.6, -0.34, 1.24), segs=5, rings=3, lv_min=2, glow=1.0, name='lantern')
    l3 = grp('l3', B, lv_min=3, lv_max=4); eggs(l3, z3, 3)
    # L4+: stone horns round the nest and ledge braziers
    def horns(name, z, **tags):
        g = grp(name, B, **tags)
        for i in range(4):
            a = i / 4 * TAU + 0.6; c, s_ = math.cos(a), math.sin(a)
            sweep([(c * x, s_ * x, z + dz) for x, dz in ((0.5, -0.3), (0.78, 0.0), (0.84, 0.4), (0.66, 0.78))], [0.13, 0.12, 0.08, 0.0], 'bone', sides=6, parent=g)
        return g
    horns('horns_4', z3, lv_min=4, lv_max=4); horns('horns_5', z5, lv_min=5)
    for i, (x, y) in enumerate([(0.74, 0.3), (-0.4, -0.72)]):
        bz = grp('brazier', B, loc=(x, y, 0.2), lv_min=4)
        lathe([(0.05, 0), (0.04, 0.3), (0.14, 0.42), (0.16, 0.48), (0.1, 0.46), (0, 0.44)], 'iron', segs=7, parent=bz)
        flame(bz, (0, 0, 0.44), 0.42)
    # L5: hoard and wheeling hatchlings
    l5 = grp('hoard', B, lv_min=5); eggs(l5, z5, 3)
    for i in range(9):
        a = -1.2 + i * 0.33; r = 0.62 + 0.035 * i; z = 1.05 - i * 0.1
        lathe([(0.1, 0), (0.1, 0.03)], 'gold', segs=7, parent=l5, loc=(math.cos(a) * r, math.sin(a) * r, max(0.24, z)), rot=(0.3 * math.sin(i), 0.3 * math.cos(i * 2), 0))
    lathe([(0.02, 0), (0.3, 0.02), (0.2, 0.16), (0, 0.22)], 'gold', segs=8, parent=l5, loc=(0.52, -0.6, 0.2))
    fl = spinner('flight', B, loc=(0, 0, z5 + 1.15), speed=1.1, lv_min=5, bob=0.08)
    for i in range(2): dragon(fl, (math.cos(i * PI) * 0.95, math.sin(i * PI) * 0.95, 0), 0.5, 0, yaw=i * PI + HALF)
    return finish(m, OUT_T)


@model
def build_orrery():
    """Arcane Orrery — an armillary sphere used as a spell-launcher. A mossy stone drum carries a brass
    cradle; in it turn the nested rings of the heavens round a violet star-orb. The sphere's polar arrow is
    the aiming part: the whole armillary swings to point it at the target (turret) and an orb leaves its tip.
      L1  drum, cradle, one meridian ring, small star-orb, arrow
      L2  Moon Orbs / Mana Bolts: a second ring at right angles and a moon riding an arm
      L3  Arcane Blast / Planet Ring: taller cradle, larger orb, a third outer ring, a ringed planet
      L4  Archmage / Solar System: zodiac band with amethyst studs, two more worlds, rune crystals on the drum
      L5  Cosmic Arcanist / Grand Orrery: the star-orb swells inside a great gilded sphere of rings raised
          high on the cradle, five worlds in orbit, a star-crown floating over the pole
    """
    m = Model('orrery'); B = m.base
    stone_ring(0.8, 9, 'stone', h=0.34, depth=0.32, parent=B, seed=21, alt='stone_dark')
    lathe([(0.7, 0), (0.7, 0.34), (0.6, 0.4), (0, 0.4)], 'stone_dark', segs=12, parent=B)
    for a in (0.3, 1.9, 3.3, 4.9): sphere(0.17, 'moss', parent=B, loc=(math.cos(a) * 0.8, math.sin(a) * 0.8, 0.3), segs=6, rings=3, squash=0.5)

    def cradle(name, zc, R, **tags):
        """Three swan-neck legs rising from the drum to a horizon ring at the sphere's equator."""
        g = grp(name, B, **tags)
        lathe([(0.3, 0.4), (0.32, 0.46), (0.16, 0.54), (0.12, zc - R - 0.22), (0.2, zc - R - 0.12), (0.1, zc - R - 0.06)], 'brass', segs=8, parent=g)
        for i in range(3):
            a = i / 3 * TAU + HALF; c, s_ = math.cos(a), math.sin(a)
            sweep([(c * x, s_ * x, z) for x, z in ((0.14, zc - R - 0.16), (R * 0.75, zc - R * 0.9), (R * 1.08, zc - R * 0.4), (R * 1.08, zc))], [0.05, 0.05, 0.045, 0.04], 'brass', sides=6, parent=g)
        torus(R * 1.08, 0.04, 'bronze', parent=g, loc=(0, 0, zc), segs=20, tube=5)
        return g

    T = m.make_turret(0.0)

    def sphere_set(name, zc, R, orb, rings, worlds, mat='brass', extra=0, **tags):
        g = grp(name, T, loc=(0, 0, zc), rot=(0, -0.42, 0), **tags)                      # polar axis tipped up along +X
        tube([(-R * 1.25, 0, 0), (R * 1.3, 0, 0)], 0.03, 'gold', parent=g, sides=5)
        cone(0.1, 0.26, 'gold', parent=g, loc=(R * 1.28, 0, 0), rot=(0, HALF, 0), segs=6)                    # arrow head
        for sg in (-1, 1): plate([(0, 0), (-0.2, 0.14), (-0.3, 0.14), (-0.14, 0)], 0.02, 'gold', parent=g, loc=(-R * 1.05, 0, 0), rot=(HALF * (1 - sg), 0, 0), bevel=0)   # fletching
        torus(R, 0.035, mat, parent=g, rot=(HALF, 0, 0), segs=18, tube=4)                                    # fixed meridian
        for i in range(rings):                                 # rings tumble about the polar axis
            sp = grp(f'{name}_ring{i}', g, spin=(0.8, -0.55)[i], spin_axis='X')
            torus(R * (0.86, 0.72)[i], 0.03, ('bronze', 'gold')[i], parent=sp, rot=(0, 0, 0) if i != 1 else (0.6, 0, 0), segs=16, tube=4)
            if rings == 2 and i == 0 and R > 0.7: torus(R * 1.14, 0.03, 'gold', parent=sp, rot=(1.0, 0, 0), segs=16, tube=4)

        def worlds_grp(nm, idx, speed, **t2):                  # worlds ride radial arms on a shared carrier
            arm = grp(nm, g, spin=speed, spin_axis='X', **t2)
            for i in idx:
                a = i * 1.3; r = R * (0.55, 0.78, 0.64, 0.92, 0.46)[i]; x = (0.1, -0.15, 0.25, -0.3, 0.0)[i] * R; y, z = -math.sin(a) * r, math.cos(a) * r
                tube([(x, 0, 0), (x, y, z)], 0.014, 'brass', parent=arm, sides=4)
                sphere((0.07, 0.1, 0.08, 0.075, 0.06)[i], ('bone', 'shell_blue', 'crystal_amber', 'crystal_green', 'shell_red')[i], parent=arm, loc=(x, y, z), segs=6, rings=4)
                if i == 1: torus(0.15, 0.018, 'gold', parent=arm, loc=(x, y, z), rot=(0.5, 0.3, 0), segs=10, tube=3)
        if worlds: worlds_grp(name + '_worlds', range(worlds), 0.9)
        if extra: worlds_grp(name + '_worlds_x', range(worlds, worlds + extra), -0.6, lv_min=4)
        sphere(orb, 'crystal_arcane', parent=g, segs=10, rings=7, glow=1.5, pulse=0.05, name=name + '_orb')
        grp('muzzle', g, loc=(R * 1.5, 0, 0))
        return g

    cradle('cradle_1', 1.32, 0.56, lv_max=2)
    sphere_set('arm_1', 1.32, 0.56, 0.17, 0, 0, lv_max=1)
    sphere_set('arm_2', 1.32, 0.56, 0.19, 1, 1, lv_min=2, lv_max=2)
    cradle('cradle_3', 1.62, 0.68, lv_min=3, lv_max=4)
    sphere_set('arm_3', 1.62, 0.68, 0.25, 2, 2, extra=2, lv_min=3, lv_max=4)
    cradle('cradle_5', 2.12, 0.8, lv_min=5)
    sphere_set('arm_5', 2.12, 0.8, 0.36, 2, 5, mat='gold', lv_min=5)
    l4 = grp('runes', B, lv_min=4)
    ring_of(4, 0.78, lambda i, a, x, y: crystal(0.1, 0.5, 'crystal_arcane', parent=l4, loc=(x, y, 0.3), rot=(math.sin(a) * -0.25, math.cos(a) * 0.25, 0), waist=0.6), start=PI / 4)
    zod = grp('zodiac', B, loc=(0, 0, 1.62), lv_min=4, lv_max=4, spin=0.25)
    lathe([(0.9, -0.06), (0.94, 0), (0.9, 0.06), (0.86, 0)], 'gold', segs=20, parent=zod, cap=False)
    ring_of(6, 0.94, lambda i, a, x, y: crystal(0.05, 0.16, 'crystal_arcane', sides=4, parent=zod, loc=(x, y, -0.08), waist=0.5))
    zod5 = grp('zodiac5', B, loc=(0, 0, 2.12), lv_min=5, spin=0.25)
    lathe([(1.06, -0.08), (1.1, 0), (1.06, 0.08), (1.02, 0)], 'gold', segs=22, parent=zod5, cap=False)
    ring_of(8, 1.1, lambda i, a, x, y: crystal(0.06, 0.2, 'crystal_arcane', sides=4, parent=zod5, loc=(x, y, -0.1), waist=0.5))
    crown = grp('star_crown', B, loc=(0, 0, 3.18), lv_min=5, spin=0.9, bob=0.06)
    join([crystal(0.1, 0.42, 'glow_arcane', sides=4, parent=crown, loc=(0, 0, -0.1), waist=0.5)] +
         [crystal(0.05, 0.24, 'glow_arcane', sides=4, parent=crown, loc=(0, 0, 0.11), rot=(HALF, 0, i * HALF), waist=0.2) for i in range(4)], 'star', glow=1.0)
    return finish(m, OUT_T)


def toadstool(parent, loc, h, R, cap='shell_red', spots=6, lean=(0, 0), seed=0, gills='bone', tiers=1):
    """Fly-agaric style mushroom: bulbous foot, tapering stem with a skirt, domed cap with a rolled rim, pale
    gills underneath and raised warts on top. Origin at the foot."""
    g = grp('shroom', parent, loc=loc, rot=(lean[0], lean[1], seed))
    s = R / 0.6
    lathe([(0.2 * s, 0), (0.24 * s, 0.08 * h), (0.14 * s, 0.25 * h), (0.11 * s, 0.6 * h), (0.2 * s, 0.66 * h), (0.1 * s, 0.7 * h), (0.09 * s, h - 0.1 * s)], 'bone', segs=8, parent=g, cap=False)
    for t in range(tiers):
        k = 1 - 0.38 * t; z = h - 0.14 * s + t * 0.42 * s
        lathe([(0.1 * s * k, z), (R * k * 0.96, z - 0.02 * s), (R * k, z + 0.03 * s)], gills, segs=12, parent=g, cap=False)
        lathe([(R * k, z + 0.03 * s), (R * k * 1.02, z + 0.1 * s), (R * k * 0.86, z + 0.3 * s * k), (R * k * 0.52, z + 0.46 * s * k), (0, z + 0.52 * s * k)], cap, segs=12, parent=g, cap=False)
    rnd = random.Random(seed); z = h - 0.14 * s + (tiers - 1) * 0.42 * s; k = 1 - 0.38 * (tiers - 1)
    for i in range(spots):
        a = i / spots * TAU + rnd.random(); t = 0.35 + 0.5 * rnd.random(); rr = R * k * t
        sphere(0.12 * s * k * (0.7 + 0.5 * rnd.random()), 'cloth_white', parent=g, loc=(math.cos(a) * rr, math.sin(a) * rr, z + s * k * (0.5 - 0.42 * t * t)), segs=5, rings=3, squash=0.5)
    return g


@model
def build_mushroom():
    """Sporecap Colony — a colony of red-capped toadstools on a mossy mound; its spores seed bouncy mushrooms
    on the road. Does not aim: caps breathe, spores drift.
      L1  one stout toadstool and two buttons
      L2  Plump Caps / Fast Spores: a second, leaning toadstool and white puffballs
      L3  Toxic Bloom / Fairy Ring: the lead toadstool is now tall, a fairy ring of buttons circles the mound,
          green spores hang over it
      L4  Fungal Bomb / Mushroom Forest: a third, two-tiered giant; bracket fungi step up its stem
      L5  Mycelium Overmind / Endless Mycelium: one colossal three-tiered cap with glowing gills over the
          whole colony, pale mycelium roots breaking the mound, a turning halo of spores
    """
    m = Model('mushroom'); B = m.base
    lathe([(0.95, 0), (0.9, 0.14), (0.6, 0.3), (0, 0.36)], 'dirt', segs=12, parent=B)
    for i, a in enumerate((0.2, 1.3, 2.5, 3.6, 4.6, 5.6)): sphere(0.3, 'moss' if i % 2 else 'leaf', parent=B, loc=(math.cos(a) * 0.66, math.sin(a) * 0.66, 0.16), segs=7, rings=4, squash=0.5)
    for a in (0.8, 3.0, 5.1): rock((0.2, 0.16, 0.14), 'stone', seed=int(a * 10), n=9, parent=B, loc=(math.cos(a) * 0.86, math.sin(a) * 0.86, 0.1))
    l12 = grp('lead_1', B, lv_max=2, pulse=0.02); toadstool(l12, (0.05, 0.1, 0.3), 1.2, 0.62, seed=1, spots=7)
    toadstool(B, (-0.55, -0.4, 0.2), 0.5, 0.24, seed=2, spots=4, lean=(0.15, -0.2)); toadstool(B, (0.62, -0.35, 0.2), 0.4, 0.2, seed=3, spots=3, lean=(0.1, 0.25))
    l2 = grp('l2', B, lv_min=2, lv_max=4); toadstool(l2, (-0.56, -0.02, 0.25), 0.95, 0.42, seed=4, lean=(0.1, -0.38))
    pf = grp('puffs', B, lv_min=2)
    for x, y, r in ((0.3, -0.7, 0.14), (0.12, -0.78, 0.1), (-0.78, 0.0, 0.12)): sphere(r, 'bone', parent=pf, loc=(x, y, 0.2 + r * 0.6), segs=7, rings=4, squash=0.85)
    l34 = grp('lead_3', B, lv_min=3, lv_max=4, pulse=0.02); toadstool(l34, (0.08, 0.12, 0.3), 1.85, 0.74, seed=5, spots=8)
    fr = grp('fairy_ring', B, lv_min=3)
    ring_of(9, 0.94, lambda i, a, x, y: (lathe([(0.04, 0), (0.035, 0.18)], 'bone', segs=5, parent=fr, loc=(x, y, 0.04), cap=False),
                                        lathe([(0.11, 0.16), (0.1, 0.22), (0, 0.3)], 'shell_red', segs=6, parent=fr, loc=(x, y, 0.04 + 0.04 * (i % 2)))), start=0.2)
    sp = grp('spores', B, loc=(0, 0, 1.2), lv_min=3, spin=0.4, bob=0.1)
    join([sphere(0.06, 'glow_poison', parent=sp, loc=(math.cos(i * 1.9) * (0.5 + 0.1 * (i % 3)), math.sin(i * 1.9) * (0.5 + 0.1 * (i % 3)), 0.35 * math.sin(i * 1.3)), segs=5, rings=3) for i in range(8)], 'motes', glow=0.8)
    l4 = grp('giant_4', B, lv_min=4, lv_max=4); toadstool(l4, (0.5, 0.4, 0.2), 2.3, 0.56, seed=6, tiers=2, lean=(-0.08, 0.12), spots=4)
    for i in range(3): lathe([(0, 0), (0.24, 0.02), (0.2, 0.08), (0, 0.1)], 'petal_gold', segs=7, parent=l4, loc=(0.48 - 0.12 * math.cos(i * 2.2), 0.4 - 0.14 * math.sin(i * 2.2) - 0.05, 0.75 + i * 0.3), scale=(1, 1, 1))
    l5 = grp('overmind', B, lv_min=5, pulse=0.015)
    toadstool(l5, (0.1, 0.18, 0.3), 2.0, 0.98, seed=7, spots=10, tiers=3, gills='crystal_green')
    roots = grp('roots', B, lv_min=5)
    for i in range(5):
        a = i * 1.26 + 0.5; c, s_ = math.cos(a), math.sin(a)
        sweep([(0.1 + c * 0.2, 0.18 + s_ * 0.2, 0.55), (c * 0.6, s_ * 0.6, 0.42), (c * 0.92, s_ * 0.92, 0.2), (c * 1.0, s_ * 1.0, 0.0)], [0.13, 0.1, 0.07, 0.04], 'bone', sides=6, parent=roots)
    halo = grp('spore_halo', B, loc=(0, 0.1, 2.05), lv_min=5, spin=-0.6, bob=0.06)
    join([sphere(0.075, 'glow_poison', parent=halo, loc=(math.cos(i / 10 * TAU) * 1.12, math.sin(i / 10 * TAU) * 1.12, 0.12 * math.sin(i * 2.0)), segs=5, rings=3) for i in range(10)], 'halo_motes', glow=0.8)
    return finish(m, OUT_T)


def monk(parent, loc, k=1.0, robe='petal_gold', sash='cloth_red', **tags):
    """Seated figure in the lotus position, facing −Y: folded legs under the robe, hands resting in the lap,
    shaven head, a sash over one shoulder and wooden prayer beads."""
    g = scale(grp('monk', parent, loc=loc, **tags), k)
    sphere(0.36, robe, parent=g, loc=(0, -0.03, 0.14), segs=8, rings=5, scale=(1.3, 1.05, 0.42))                       # folded legs
    for sx in (-1, 1): sphere(0.13, robe, parent=g, loc=(sx * 0.34, -0.18, 0.16), segs=7, rings=4, scale=(1.2, 1, 0.8)) # knees
    lathe([(0.3, 0.1), (0.29, 0.3), (0.24, 0.5), (0.2, 0.62), (0.1, 0.7), (0, 0.7)], robe, segs=8, parent=g, scale=(1, 0.8, 1))
    for sx in (-1, 1):
        sweep([(sx * 0.22, 0, 0.6), (sx * 0.31, -0.08, 0.4), (sx * 0.2, -0.26, 0.27), (sx * 0.04, -0.3, 0.27)], [0.085, 0.08, 0.07, 0.055], robe if sx < 0 else 'wood_light', sides=6, parent=g)
    sweep([(-0.24, -0.02, 0.62), (0.0, -0.2, 0.46), (0.22, -0.14, 0.28)], [0.07, 0.08, 0.07], sash, sides=5, parent=g)
    sphere(0.07, 'wood_light', parent=g, loc=(0, -0.3, 0.27), segs=6, rings=4)                                         # joined hands
    lathe([(0.07, 0.68), (0.075, 0.74)], 'wood_light', segs=6, parent=g)                                               # neck
    sphere(0.165, 'wood_light', parent=g, loc=(0, -0.01, 0.88), segs=8, rings=6, scale=(1, 1, 1.08))
    for sx in (-1, 1): sphere(0.045, 'wood_light', parent=g, loc=(sx * 0.165, 0, 0.87), segs=5, rings=3, scale=(0.5, 1, 1.4))   # ears
    torus(0.15, 0.025, 'wood_dark', parent=g, loc=(0, -0.05, 0.68), rot=(-0.5, 0, 0), segs=10, tube=4)                 # beads
    return g


@model
def build_lumen():
    """Lumen Monk — a wayside shrine with a monk in meditation on a stone lotus. Each breath sends a ring of
    radiant chi out in all directions (radial — nothing aims); the light gathers behind him as a halo.
      L1  mossy stone drum, lotus seat, the monk
      L2  Halo / Focus: a ring of light behind his head; two stone lanterns
      L3  Chi Burst / Thousand Palms: a timber shrine gate over him, four chi-orbs circling
      L4  Enlightened / Monastery: he rises off the lotus on a disc of light; the halo becomes a spoked
          mandala; prayer flags on the gate
      L5  Ascended Master / Zen Garden: high in the air before a great flaming mandala, eight orbs in two
          counter-turning rings, the lotus itself alight
    """
    m = Model('lumen'); B = m.base
    stone_ring(0.82, 10, 'stone', h=0.3, depth=0.3, parent=B, seed=31, alt='stone_light')
    lathe([(0.72, 0), (0.72, 0.3), (0.62, 0.38), (0.62, 0.5), (0.5, 0.56), (0, 0.56)], 'stone_light', segs=12, parent=B, smooth=False)
    for a in (0.9, 2.4, 4.4): sphere(0.17, 'moss', parent=B, loc=(math.cos(a) * 0.82, math.sin(a) * 0.82, 0.28), segs=6, rings=3, squash=0.5)

    def lotus(g, mat, z=0.56):
        for ring, (n, r, h, tilt) in enumerate(((8, 0.5, 0.36, 0.95), (8, 0.36, 0.4, 0.5))):
            ring_of(n, r, lambda i, a, x, y: plate([(-0.15, 0), (-0.17, h * 0.45), (0, h), (0.17, h * 0.45), (0.15, 0)], 0.05, mat if ring == 0 else 'petal_pink', parent=g, loc=(x, y, z),
                                                 rot=(HALF - tilt, 0, a + HALF), bevel=0), start=ring * PI / 8)
        lathe([(0.34, z), (0.36, z + 0.14), (0, z + 0.16)], 'petal_gold', segs=10, parent=g)
    lo = grp('lotus', B, lv_max=4); lotus(lo, 'cloth_white')
    lo5 = grp('lotus_lit', B, lv_min=5); lotus(lo5, 'glow_holy')
    monk(B, (0, 0, 0.7), 1.15, lv_max=3, bob=0.012, bob_speed=0.9)
    monk(B, (0, 0, 1.08), 1.15, lv_min=4, lv_max=4, bob=0.05, bob_speed=0.9)
    monk(B, (0, 0, 1.55), 1.2, lv_min=5, bob=0.06, bob_speed=0.9)
    for lv, z in ((1, 1.3), (4, 1.7), (5, 2.2)): grp('muzzle', B, loc=(0, 0, z), lv_min=lv, lv_max={1: 3, 4: 4, 5: 5}[lv])
    torus(0.3, 0.035, 'glow_holy', parent=B, loc=(0, 0.14, 1.76), rot=(HALF, 0, 0), segs=16, tube=5, lv_min=2, lv_max=3, glow=1.0, name='halo')
    l2 = grp('lanterns', B, lv_min=2)
    for sx in (-1, 1):
        lathe([(0.12, 0), (0.07, 0.06), (0.06, 0.4), (0.15, 0.46), (0.15, 0.5)], 'stone', segs=6, parent=l2, loc=(sx * 0.74, -0.52, 0.3), smooth=False)
        box((0.16, 0.16, 0.16), 'glow_ember', bevel=0.02, parent=l2, loc=(sx * 0.74, -0.52, 0.89))
        lathe([(0.22, 0.98), (0.1, 1.06), (0.03, 1.16), (0, 1.2)], 'stone_dark', segs=6, parent=l2, loc=(sx * 0.74, -0.52, 0), smooth=False)
    # L3+: shrine gate (two posts, tie beam, upswept lintel) behind the monk
    gate = grp('gate', B, lv_min=3)
    for sx in (-1, 1):
        lathe([(0.1, 0.3), (0.085, 0.5), (0.075, 2.3)], 'cloth_red', segs=8, parent=gate, loc=(sx * 0.7, 0.42, 0))
        box((0.26, 0.26, 0.14), 'stone_dark', bevel=0.03, parent=gate, loc=(sx * 0.7, 0.42, 0.34))
    box((1.7, 0.1, 0.12), 'cloth_red', bevel=0.02, parent=gate, loc=(0, 0.42, 2.02))
    sweep([(-1.12, 0.42, 2.5), (-0.6, 0.42, 2.36), (0, 0.42, 2.32), (0.6, 0.42, 2.36), (1.12, 0.42, 2.5)], [0.07, 0.085, 0.09, 0.085, 0.07], 'wood_dark', sides=6, parent=gate)
    box((1.5, 0.16, 0.1), 'cloth_red', bevel=0.02, parent=gate, loc=(0, 0.42, 2.24))
    orbs = grp('chi', B, loc=(0, 0, 1.35), lv_min=3, lv_max=4, spin=1.0, bob=0.05)
    join([sphere(0.1, 'glow_holy', parent=orbs, loc=(math.cos(i * HALF) * 0.78, math.sin(i * HALF) * 0.78, 0), segs=6, rings=4) for i in range(4)], 'chi_orbs', glow=1.2)

    def mandala(name, z, R, y, flames, **tags):
        sp = spinner(name, B, loc=(0, y, z), tilt=(HALF, 0, 0), speed=0.3, **tags)
        parts = [torus(R, 0.04, 'gold', parent=sp, segs=20, tube=4), torus(R * 0.62, 0.03, 'gold', parent=sp, segs=16, tube=4)]
        parts += [beam((math.cos(i / 8 * TAU) * R * 0.62, math.sin(i / 8 * TAU) * R * 0.62, 0), (math.cos(i / 8 * TAU) * R, math.sin(i / 8 * TAU) * R, 0), 0.04, 'gold', parent=sp, bevel=0) for i in range(8)]
        join(parts, name + '_frame')
        if flames:
            join([crystal(0.09, 0.36, 'glow_holy', sides=4, parent=sp, loc=(math.cos(a) * R, math.sin(a) * R, 0), rot=(0, 0, 0), waist=0.3) for a in [(i + 0.5) / 8 * TAU for i in range(8)]], name + '_rays', glow=1.0)
        return sp
    mandala('mandala_4', 2.1, 0.5, 0.3, False, lv_min=4, lv_max=4)
    disc = grp('lift', B, lv_min=4)
    lathe([(0.2, 0.74), (0.5, 0.76), (0.2, 0.8)], 'glow_holy', segs=14, parent=B, cap=False, lv_min=4, glow=1.0, pulse=0.06, name='lift_disc')
    for i, sx in enumerate((-1, 1)):
        for j in range(3): plate([(0, 0), (0.16, 0), (0.16, -0.22), (0.08, -0.28), (0, -0.22)], 0.012, ('petal_gold', 'cloth_white', 'cloth_blue')[j], parent=disc, loc=(sx * (0.12 + j * 0.2) - 0.08, 0.36, 2.0), rot=(HALF, 0, 0), bevel=0)
    mandala('mandala_5', 2.65, 0.78, 0.34, True, lv_min=5)
    for i, (R, z, sp_) in enumerate(((0.85, 1.9, 1.0), (1.05, 2.6, -0.7))):
        o = grp(f'chi5_{i}', B, loc=(0, 0, z), lv_min=5, spin=sp_, bob=0.05)
        join([sphere(0.1, 'glow_holy', parent=o, loc=(math.cos(j * HALF + i) * R, math.sin(j * HALF + i) * R, 0), segs=6, rings=4) for j in range(4)], f'chi5_orbs{i}', glow=1.2)
    return finish(m, OUT_T)


# ═════════════════════════════ HEROES ═════════════════════════════
def hero_plinth(B, trim='gold', seed=1):
    """Small dressed-stone plinth every hero stands on: block course, moulded cap, coloured trim band."""
    stone_ring(0.72, 8, 'stone', h=0.22, depth=0.3, parent=B, seed=seed, alt='stone_light')
    lathe([(0.66, 0), (0.66, 0.22), (0.7, 0.26), (0.66, 0.32), (0, 0.32)], 'stone_light', segs=10, parent=B, smooth=False)
    band(0.67, 0.27, 0.05, trim, segs=10, parent=B, t=0.045)
    return 0.32


def star(parent, loc, r, material='glow_arcane', rot=(0, 0, 0)):
    """Four-pointed star made of two crossed bipyramids (reads as a twinkle from any side)."""
    a = crystal(r * 0.34, r * 2, material, sides=4, parent=parent, loc=(loc[0], loc[1], loc[2] - r), rot=rot, waist=0.5)
    b = crystal(r * 0.3, r * 1.5, material, sides=4, parent=parent, loc=(loc[0] - r * 0.75, loc[1], loc[2]), rot=(0, HALF, 0), waist=0.5)
    return [a, b]


@model
def build_nova():
    """Nova — the stargazer mage. A small robed figure under a wide, bent-tipped hat, staff raised; she lobs
    star-shells (mortar), so she stands under the turret and turns to face her target, staff forward (+X).
      L1 (hero 1–4)   robe, hat, plain crystal staff
      L2 (5–9)        night-sky cloak; the staff grows a crescent head; a star on the hat tip
      L3 (10–14)      five stars circle her; rune crystals stand on the plinth
      L4 (15–19)      a great gold crescent rises behind her and a spell-book floats at her side
      L5 (20)         the crescent closes into a full star-ring halo, a second star orbit turns overhead and a
                      constellation band circles the plinth
    """
    m = Model('nova'); B = m.base; z0 = hero_plinth(B, 'gold', 2)
    T = m.make_turret(z0); F = scale(grp('figure', T), 1.12)
    lathe([(0.36, 0), (0.37, 0.05), (0.24, 0.58), (0.21, 0.78), (0.12, 0.86), (0, 0.86)], 'cloth_blue', segs=10, parent=F)
    band(0.365, 0.045, 0.07, 'gold', segs=10, parent=F, t=0.012); band(0.235, 0.6, 0.06, 'gold', segs=10, parent=F, t=0.02)
    sphere(0.18, 'wood_light', parent=F, loc=(0.02, 0, 1.02), segs=9, rings=6)
    sphere(0.19, 'cloth_white', parent=F, loc=(-0.06, 0, 0.98), segs=8, rings=5, scale=(0.9, 1.05, 1.25))             # silver hair down her back
    for sy in (-1, 1): sphere(0.03, 'basalt', parent=F, loc=(0.18, sy * 0.07, 1.04), segs=4, rings=3)
    lathe([(0.46, 1.1), (0.44, 1.13), (0.2, 1.2), (0, 1.2)], 'cloth_blue', segs=12, parent=F, name='brim')
    sweep([(0, 0, 1.16), (-0.03, 0, 1.45), (-0.16, 0, 1.72), (-0.36, 0, 1.8)], [0.21, 0.15, 0.08, 0.0], 'cloth_blue', sides=8, parent=F)
    band(0.205, 1.22, 0.07, 'gold', segs=10, parent=F, t=0.012)
    sweep([(0, -0.2, 0.78), (0.2, -0.3, 0.66), (0.4, -0.3, 0.84)], [0.09, 0.08, 0.06], 'cloth_blue', sides=6, parent=F)   # staff arm
    sweep([(0, 0.2, 0.78), (0.14, 0.34, 0.7), (0.3, 0.36, 0.96)], [0.09, 0.08, 0.06], 'cloth_blue', sides=6, parent=F)    # casting arm
    sphere(0.06, 'wood_light', parent=F, loc=(0.31, 0.36, 1.0), segs=5, rings=3); sphere(0.06, 'wood_light', parent=F, loc=(0.41, -0.3, 0.86), segs=5, rings=3)
    tube([(0.42, -0.3, 0.02), (0.42, -0.3, 1.62)], 0.032, 'wood_dark', parent=F, sides=6, name='staff')
    s1 = grp('head_1', F, lv_max=1); lathe([(0.03, 1.6), (0.08, 1.66), (0.03, 1.72)], 'gold', segs=6, parent=s1, loc=(0.42, -0.3, 0))
    crystal(0.09, 0.3, 'crystal_arcane', parent=F, loc=(0.42, -0.3, 1.7), waist=0.45, glow=1.5, lv_max=1, name='gem_1')
    s2 = grp('head_2', F, lv_min=2)
    tube(arc(0.2, -2.2, 0.9, 8, 'XZ', (0.42, -0.3, 1.86)), 0.035, 'gold', parent=s2, sides=5)
    sphere(0.11, 'crystal_arcane', parent=F, loc=(0.42, -0.3, 1.86), segs=8, rings=6, glow=1.5, pulse=0.06, lv_min=2, name='gem_2')
    join(star(s2, (-0.36, 0, 1.84), 0.13, 'crystal_amber'), 'hat_star')
    revolve([(0.25, 0.8), (0.46, 0.04), (0.5, 0.04), (0.29, 0.82)], HALF + 0.35, 3 * HALF - 0.35, 'obsidian', segs=8, parent=s2)   # cloak
    grp('muzzle', T, loc=(0.5, -0.34, 2.1))
    # L3+: circling stars and rune crystals
    o3 = grp('stars', B, loc=(0, 0, 1.25), lv_min=3, spin=0.9, bob=0.05)
    join([p for i in range(5) for p in star(o3, (math.cos(i / 5 * TAU) * 0.82, math.sin(i / 5 * TAU) * 0.82, 0.1 * math.sin(i * 2)), 0.11)], 'star_ring', glow=1.0)
    l3 = grp('runes', B, lv_min=3)
    ring_of(3, 0.74, lambda i, a, x, y: crystal(0.09, 0.42, 'crystal_arcane', parent=l3, loc=(x, y, 0.2), rot=(math.sin(a) * -0.3, math.cos(a) * 0.3, 0), waist=0.6), start=2.0)
    # L4: crescent and spell-book
    l4 = grp('crescent', T, lv_min=4, lv_max=4)
    pts = [(math.cos(t) * 0.62, math.sin(t) * 0.62) for t in [(-0.75 + i * 0.21) * PI for i in range(8)]] + [(math.cos(t) * 0.5 + 0.17, math.sin(t) * 0.5) for t in [(0.62 - i * 0.177) * PI for i in range(8)]]
    plate(pts, 0.06, 'gold', parent=l4, loc=(-0.5, 0, 2.2), rot=(HALF, 0, HALF), bevel=0.012)
    tube([(-0.5, 0, 0.0), (-0.5, 0, 1.6)], 0.03, 'gold', parent=l4, sides=5)
    book = grp('book', T, loc=(0.2, 0.62, 1.3), rot=(0.5, 0, 0.4), lv_min=4, bob=0.06)
    box((0.3, 0.4, 0.05), 'leather', bevel=0.012, parent=book); box((0.27, 0.36, 0.05), 'cloth_white', bevel=0.01, parent=book, loc=(0, 0, 0.04))
    # L5: halo of stars, high orbit, constellation band
    l5 = grp('halo', T, loc=(-0.5, 0, 2.2), lv_min=5)
    torus(0.72, 0.045, 'gold', parent=l5, rot=(0, HALF, 0), segs=20, tube=5)
    tube([(0, 0, -2.2), (0, 0, -0.72)], 0.03, 'gold', parent=l5, sides=5)
    join([p for i in range(6) for p in star(l5, (0, math.cos(i / 6 * TAU + 0.5) * 0.72, math.sin(i / 6 * TAU + 0.5) * 0.72), 0.14)], 'halo_stars', glow=1.0)
    o5 = grp('stars_hi', B, loc=(0, 0, 2.75), lv_min=5, spin=-0.6, bob=0.05)
    join([p for i in range(4) for p in star(o5, (math.cos(i * HALF) * 0.6, math.sin(i * HALF) * 0.6, 0), 0.13, 'crystal_amber')], 'star_ring_hi', glow=1.0)
    zb = grp('constellation', B, loc=(0, 0, 0.5), lv_min=5, spin=0.3)
    lathe([(0.9, -0.05), (0.94, 0), (0.9, 0.05), (0.86, 0)], 'gold', segs=18, parent=zb, cap=False)
    ring_of(6, 0.94, lambda i, a, x, y: crystal(0.05, 0.18, 'crystal_arcane', sides=4, parent=zb, loc=(x, y, -0.09), waist=0.5))
    return finish(m, OUT_H)


@model
def build_pyra():
    """Pyra — a fire sprite hovering over the brazier she was reborn from. Small body, flame for hair, glassy
    amber wings; she turns to face her target (turret) and throws homing fireballs from her hands.
      L1 (hero 1–4)   iron tripod brazier on the plinth, the sprite hovering in its heat
      L2 (5–9)        larger upper wings; a fire burning under her
      L3 (10–14)      a ring of flames on the brazier rim
      L4 (15–19)      long phoenix tail-plumes and a gold circlet
      L5 (20)         Phoenix Form: great wings of fire spread behind her, embers circling
    """
    m = Model('pyra'); B = m.base; z0 = hero_plinth(B, 'copper', 5)
    for i in range(3):
        a = i / 3 * TAU + HALF; c, s_ = math.cos(a), math.sin(a)
        sweep([(c * 0.5, s_ * 0.5, z0), (c * 0.36, s_ * 0.36, z0 + 0.34), (c * 0.46, s_ * 0.46, z0 + 0.62)], [0.045, 0.04, 0.035], 'iron', sides=5, parent=B)
    lathe([(0.1, z0 + 0.3), (0.3, z0 + 0.38), (0.5, z0 + 0.56), (0.54, z0 + 0.66), (0.46, z0 + 0.66), (0.28, z0 + 0.5), (0, z0 + 0.48)], 'iron', segs=10, parent=B, name='bowl')
    sphere(0.4, 'basalt', parent=B, loc=(0, 0, z0 + 0.56), segs=8, rings=4, squash=0.35)
    lathe([(0.3, z0 + 0.62), (0, z0 + 0.7)], 'glow_ember', segs=8, parent=B, glow=1.0, name='coals')
    flame(B, (0, 0, z0 + 0.62), 0.6, lv_min=2)
    l3 = grp('rim_fire', B, lv_min=3)
    ring_of(5, 0.5, lambda i, a, x, y: sweep([(x, y, z0 + 0.64), (x * 1.04, y * 1.04, z0 + 0.76), (x * 0.98, y * 0.98, z0 + 0.98), (x * 1.02, y * 1.02, z0 + 1.1)], [0.0, 0.09, 0.05, 0.0], 'glow_fire', sides=6, parent=l3), start=0.3)
    T = m.make_turret(0.0); S = scale(grp('sprite', T, loc=(0, 0, 1.5), bob=0.07, bob_speed=2.0, recoil=0.1), 1.3)
    lathe([(0, -0.34), (0.07, -0.2), (0.17, 0.0), (0.19, 0.1), (0.11, 0.3), (0.09, 0.36), (0, 0.36)], 'shell_red', segs=8, parent=S, name='dress')
    ring_of(5, 0.15, lambda i, a, x, y: crystal(0.06, 0.2, 'petal_gold', sides=4, parent=S, loc=(x, y, -0.12), rot=(math.sin(a) * 0.5, -math.cos(a) * 0.5, 0), waist=0.7))   # petal hem
    sphere(0.14, 'wood_light', parent=S, loc=(0.01, 0, 0.5), segs=8, rings=6)
    for sy in (-1, 1):
        sphere(0.025, 'basalt', parent=S, loc=(0.135, sy * 0.055, 0.51), segs=4, rings=3)
        sweep([(0, sy * 0.1, 0.3), (0.12, sy * 0.2, 0.26), (0.26, sy * 0.16, 0.34)], [0.04, 0.035, 0.03], 'wood_light', sides=5, parent=S)
        sweep([(0, sy * 0.06, -0.2), (0.04, sy * 0.07, -0.42)], [0.035, 0.02], 'wood_light', sides=5, parent=S)
    hair = flame(S, (-0.02, 0, 0.56), 0.5)
    def wings(name, k, **tags):
        """Sprite wings in the manner of a dragonfly's: amber membrane panels between copper veins, upper and lower pair."""
        ws = []; vs = []
        for sy in (-1, 1):
            o = Vector((-0.08, sy * 0.06, 0.26))
            for tip, back, lift in (((-0.36, 0.58), (-0.52, 0.34), 0.75), ((-0.46, -0.12), (-0.32, -0.36), 0.55)):
                a = Vector((tip[0] * k, sy * 0.38 * k * abs(tip[1]) / 0.58 + sy * 0.05, tip[1] * k * 0.6)) + o
                b = Vector((back[0] * k, sy * 0.3 * k, back[1] * k * 0.5)) + o
                m1 = (o + a) / 2 + Vector((0.04 * k, sy * 0.06 * k, 0.05 * k)); m2 = (a + b) / 2 + Vector((-0.06 * k, sy * 0.05 * k, 0)); m3 = (b + o) / 2 + Vector((0, sy * 0.02, -0.03 * k))
                ws.append(membrane([o, m1, a, m2, b, m3], 'honey', S))
                vs.append(sweep([o, m1, a], [0.016, 0.012, 0.005], 'copper', sides=4, parent=S)); vs.append(sweep([o, (a + b) / 2], [0.012, 0.004], 'copper', sides=4, parent=S))
        return join(ws + vs, name, glow=0.6, **tags)
    wings('wings_1', 0.62, lv_max=1); wings('wings_2', 0.85, lv_min=2, lv_max=4)
    grp('muzzle', S, loc=(0.34, 0, 0.36))
    l4 = grp('plumes', S, lv_min=4)
    for i, dy in enumerate((-0.14, 0, 0.14)):
        sweep([(-0.06, dy * 0.4, -0.1), (-0.3, dy, -0.3), (-0.5, dy * 1.6, -0.62), (-0.56, dy * 2.0, -0.9)], [0.04, 0.07, 0.06, 0.0], ('glow_ember', 'glow_fire', 'glow_ember')[i], sides=5, parent=l4)
    torus(0.12, 0.02, 'gold', parent=l4, loc=(0.0, 0, 0.6), rot=(0, 0.25, 0), segs=10, tube=4)
    ws = []
    for sy in (-1, 1):
        w = [(x * 0.82, y * 0.82) for x, y in [(0, 0), (0.1, 0.5), (0.0, 1.0), (-0.22, 0.72), (-0.34, 0.9), (-0.46, 0.56), (-0.62, 0.66), (-0.62, 0.3), (-0.78, 0.28), (-0.6, 0.02), (-0.3, -0.1)]]
        ws.append(plate(w, 0.03, 'glow_fire', parent=S, loc=(-0.14, sy * 0.1, 0.3), rot=(0.75 if sy > 0 else PI - 0.75, 0, 0.25 * sy), bevel=0))
    join(ws, 'phoenix_wings', glow=0.8, lv_min=5)
    em = grp('embers', B, loc=(0, 0, 1.5), lv_min=5, spin=1.3, bob=0.1)
    join([crystal(0.06, 0.2, 'glow_ember', sides=4, parent=em, loc=(math.cos(i * 1.05) * 0.95, math.sin(i * 1.05) * 0.95, 0.4 * math.sin(i * 1.7)), waist=0.5) for i in range(6)], 'ember_ring', glow=1.0)
    return finish(m, OUT_H)


def drone(parent, loc, yaw=0.0):
    """Scout drone: riveted brass shell, single ember eye, a spinning rotor disc read as a flat hub with two blades."""
    g = grp('drone', parent, loc=loc, rot=(0, 0, yaw))
    lathe([(0, -0.1), (0.1, -0.07), (0.13, 0.02), (0.08, 0.1), (0.03, 0.14), (0.03, 0.2)], 'brass', segs=7, parent=g)
    sphere(0.045, 'glow_ember', parent=g, loc=(0, -0.11, 0.0), segs=5, rings=3)
    box((0.5, 0.06, 0.015), 'steel', bevel=0, parent=g, loc=(0, 0, 0.2)); box((0.06, 0.5, 0.015), 'steel', bevel=0, parent=g, loc=(0, 0, 0.2))
    return g


@model
def build_gearhart():
    """Gearhart — a clockwork knight who outlived his kingdom. Barrel-chested steel body on stout greaves,
    visored helm, heater shield and broadsword, and the butterfly key in his back that still turns. He
    summons, so he does not aim: he stands guard facing the viewer while the key and chest gear run.
      L1 (hero 1–4)   knight, small shield, plain sword
      L2 (5–9)        brass pauldrons and a red helm plume
      L3 (10–14)      tower shield with a gilt boss; the blade is lit
      L4 (15–19)      crimson cape, a scout drone in orbit (Drone Swarm)
      L5 (20)         gilded crest and breastplate core, a battle standard on his back, three drones
    """
    m = Model('gearhart'); B = m.base; z0 = hero_plinth(B, 'brass', 8)
    G = scale(grp('knight', B, loc=(0, 0, z0), bob=0.012, bob_speed=1.2), 1.18)
    for sx in (-1, 1):
        box((0.2, 0.3, 0.1), 'dark_steel', bevel=0.02, parent=G, loc=(sx * 0.17, -0.04, 0.05))
        lathe([(0.09, 0.08), (0.12, 0.2), (0.1, 0.36), (0.13, 0.44), (0.11, 0.56)], 'steel', segs=7, parent=G, loc=(sx * 0.17, 0, 0))
        sphere(0.075, 'brass', parent=G, loc=(sx * 0.17, -0.09, 0.42), segs=5, rings=3)                                  # knee cop
        sweep([(sx * 0.4, 0, 1.08), (sx * 0.5, -0.04, 0.84), (sx * 0.5, -0.24, 0.68)], [0.085, 0.075, 0.08], 'iron', sides=6, parent=G)
        sphere(0.15, 'steel', parent=G, loc=(sx * 0.4, 0, 1.1), segs=7, rings=4, squash=0.8)
    lathe([(0.2, 0.5), (0.3, 0.6), (0.38, 0.92), (0.36, 1.08), (0.22, 1.2), (0.12, 1.22)], 'steel', segs=10, parent=G, scale=(1, 0.82, 1), name='torso')
    band(0.3, 0.6, 0.08, 'brass', segs=10, parent=G, t=0.02).scale = (1, 0.82, 1)
    gsp = spinner('chest_gear', G, loc=(0, -0.31, 0.9), tilt=(HALF, 0, 0), speed=1.2)
    gear(8, 0.12, 0.05, 'brass', parent=gsp)
    lathe([(0.13, 1.2), (0.19, 1.26), (0.2, 1.42), (0.14, 1.54), (0, 1.6)], 'steel', segs=9, parent=G, name='helm')
    box((0.26, 0.04, 0.045), 'glow_ember', bevel=0, parent=G, loc=(0, -0.185, 1.38), glow=1.2, name='visor')
    box((0.03, 0.05, 0.16), 'dark_steel', bevel=0, parent=G, loc=(0, -0.195, 1.33))
    kc = grp('key_cradle', G, loc=(0, 0.3, 0.95), rot=(-HALF, 0, 0)); windup_key(kc, (0, 0, 0), 0.9)
    # shield (left hand, viewer's right is +X; shield on −X) and sword
    def shield(name, k, boss, **tags):
        g = grp(name, G, loc=(-0.56, -0.34, 0.72), rot=(0.12, 0, 0.35), **tags)
        plate([(-0.22 * k, 0.3 * k), (0.22 * k, 0.3 * k), (0.22 * k, -0.05 * k), (0, -0.36 * k), (-0.22 * k, -0.05 * k)], 0.05, 'steel', parent=g, rot=(HALF, 0, 0), bevel=0.012)
        plate([(-0.16 * k, 0.24 * k), (0.16 * k, 0.24 * k), (0.16 * k, -0.03 * k), (0, -0.27 * k), (-0.16 * k, -0.03 * k)], 0.07, 'cloth_blue', parent=g, rot=(HALF, 0, 0), bevel=0.008)
        sphere(0.07 * k, boss, parent=g, loc=(0, -0.04, 0.03), segs=6, rings=4, squash=0.6)
    shield('shield_1', 1.0, 'steel', lv_max=2); shield('shield_3', 1.45, 'gold', lv_min=3)
    sw = grp('sword', G, loc=(0.5, -0.26, 0.68))
    tube([(0, 0, -0.12), (0, 0, 0.06)], 0.03, 'leather', parent=sw, sides=5); box((0.22, 0.05, 0.045), 'brass', bevel=0.01, parent=sw, loc=(0, 0, 0.08))
    plate([(-0.05, 0), (0.05, 0), (0.045, 0.8), (0, 0.92), (-0.045, 0.8)], 0.025, 'silver', parent=sw, loc=(0, 0, 0.1), rot=(HALF, 0, 0), bevel=0.008, lv_max=2, name='blade_1')
    plate([(-0.06, 0), (0.06, 0), (0.055, 0.95), (0, 1.1), (-0.055, 0.95)], 0.03, 'glow_plasma', parent=sw, loc=(0, 0, 0.1), rot=(HALF, 0, 0), bevel=0.008, lv_min=3, glow=1.0, name='blade_3')
    # L2+: pauldrons and plume
    l2 = grp('l2', G, lv_min=2)
    for sx in (-1, 1): lathe([(0.21, -0.06), (0.22, 0.02), (0.14, 0.12), (0, 0.15)], 'brass', segs=8, parent=l2, loc=(sx * 0.42, 0, 1.12), rot=(0, sx * 0.35, 0))
    sweep([(0, 0.02, 1.56), (0, 0.1, 1.86), (0, 0.3, 1.9), (0, 0.44, 1.66)], [0.04, 0.09, 0.1, 0.0], 'cloth_red', sides=6, parent=l2)
    # L4+: cape and the first drone
    l4 = grp('cape', G, lv_min=4)
    revolve([(0.36, 1.12), (0.52, 0.08), (0.56, 0.08), (0.4, 1.14)], 0.5, PI - 0.5, 'cloth_red', segs=8, parent=l4)
    d4 = grp('drones_4', B, loc=(0, 0, 2.35), lv_min=4, lv_max=4, spin=1.4, bob=0.06); drone(d4, (0.8, 0, 0))
    # L5: gilding, standard, drone flight
    l5 = grp('l5', G, lv_min=5)
    plate([(-0.02, 0), (0.3, 0.1), (0.34, 0.3), (0.12, 0.34), (-0.12, 0.2)], 0.04, 'gold', parent=l5, loc=(0, 0.04, 1.5), rot=(HALF, 0, -HALF), bevel=0.01)   # helm crest
    lathe([(0.39, 0.86), (0.405, 0.96), (0.38, 1.06)], 'gold', segs=10, parent=l5, cap=False, scale=(1, 0.82, 1))
    tube([(0.12, 0.3, 0.9), (0.12, 0.32, 2.42)], 0.025, 'gold', parent=l5, sides=5)
    banner(l5, (0.12, 0.3, 2.4), 0.44, 0.7, 'cloth_blue')
    sphere(0.075, 'glow_plasma', parent=G, loc=(0, -0.3, 1.06), segs=6, rings=4, lv_min=5, glow=1.5, pulse=0.08, name='core')
    d5 = grp('drones_5', B, loc=(0, 0, 2.5), lv_min=5, spin=1.4, bob=0.06)
    for i in range(3): drone(d5, (math.cos(i / 3 * TAU) * 0.85, math.sin(i / 3 * TAU) * 0.85, 0.1 * i), i / 3 * TAU)
    return finish(m, OUT_H)


# ═════════════════════════════ main ═════════════════════════════
if __name__ == '__main__':
    ids = [a for a in sys.argv[1:] if not a.startswith('-')] or list(BUILDERS)
    bad = [i for i in ids if i not in BUILDERS]
    if bad: sys.exit(f'unknown model id(s): {bad}; known: {list(BUILDERS)}')
    for i in ids: BUILDERS[i]()
