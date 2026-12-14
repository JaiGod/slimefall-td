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


def flame(parent, loc, k=1.0, outer='glow_fire', inner='glow_ember', **tags):
    """Stylised fire: one tall licking tongue with two shorter ones and a brighter heart (separate meshes so
    each can carry `glow`). Breathes with `pulse`."""
    g = grp('flame', parent, loc=loc, pulse=0.07, **tags)
    R = [0.0, 0.17, 0.21, 0.15, 0.08, 0.0]
    tongue = lambda dx, dy, h, w, lean, mt, nm: sweep([(dx + lean * h * t * t, dy + 0.5 * lean * h * math.sin(t * PI), h * t) for t in (0, 0.12, 0.3, 0.55, 0.8, 1)],
                                                    [r * w * k for r in R], mt, sides=7, parent=g, glow=0.8, name=nm)
    tongue(0, 0.03, 0.95 * k, 1.0, 0.12, outer, 'fire')
    tongue(0.13 * k, -0.02, 0.55 * k, 0.62, 0.3, outer, 'fire_r')
    tongue(-0.12 * k, -0.04, 0.48 * k, 0.58, -0.3, outer, 'fire_l')
    tongue(0, -0.1 * k, 0.55 * k, 0.6, 0.05, inner, 'heart')
    return g


def banner(parent, top, w, h, material='cloth_red', trim='gold', yaw=0.0, tails=2):
    """Hanging war banner facing local −Y: gilt rod, cloth with a forked foot and a contrasting chevron band."""
    g = grp('banner', parent, loc=top, rot=(0, 0, yaw))
    tube([(-w / 2 - 0.05, 0, 0), (w / 2 + 0.05, 0, 0)], 0.025, trim, parent=g, sides=5)
    pts = [(-w / 2, 0), (-w / 2, -h)] + ([(0, -h + w * 0.45)] if tails == 2 else [(0, -h - w * 0.4)]) + [(w / 2, -h), (w / 2, 0)]
    plate(pts, 0.02, material, parent=g, rot=(HALF, 0, 0), bevel=0.006)
    plate([(-w / 2, -h * 0.28), (0, -h * 0.4), (w / 2, -h * 0.28), (w / 2, -h * 0.16), (0, -h * 0.28), (-w / 2, -h * 0.16)], 0.03, trim, parent=g, rot=(HALF, 0, 0), bevel=0)
    return g


def finish(m, out):
    """Print the visible height and triangle count at each level (measured on real vertices), then export."""
    bpy.context.view_layer.update(); rows = []
    for lv in range(1, 6):
        top = 0.0; tris = 0
        for ob in bpy.context.scene.objects:
            if ob.type != 'MESH': continue
            n = ob; ok = True
            while n:
                if n.get('lv_min', 1) > lv or n.get('lv_max', 5) < lv: ok = False; break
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
    for sx in (-1, 1):
        lathe([(0, 0), (0.12, 0.02), (0.22, 0.08), (0.26, 0.16), (0.23, 0.16), (0.1, 0.05), (0, 0.04)], 'silver', segs=10, parent=yoke, loc=(sx * 0.66, 0, 0), rot=(0, -sx * HALF, 0), name='mirror')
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


# ═════════════════════════════ main ═════════════════════════════
if __name__ == '__main__':
    ids = [a for a in sys.argv[1:] if not a.startswith('-')] or list(BUILDERS)
    bad = [i for i in ids if i not in BUILDERS]
    if bad: sys.exit(f'unknown model id(s): {bad}; known: {list(BUILDERS)}')
    for i in ids: BUILDERS[i]()
