"""
towers_a.py — Primary + Elemental roster towers (set A) and three fusion towers.

    python3 tools/blender/towers_a.py                # build everything in this file
    python3 tools/blender/towers_a.py thorn crab     # rebuild only these
    node tools/gen-manifest.mjs
    node tools/shot.mjs "tools/preview.html?id=thorn" /tmp/models-a/thorn.png --size 1600x560

Towers  → www/assets/models/towers/<id>.glb    pebble thorn beetle crab sap frost ember tesla prism tide
Fusions → www/assets/models/fusions/<id>.glb   steam stormlens siege

Art direction (docs/OVERHAUL_CONTRACT.md §6): storybook fantasy-engineering. Primary towers are a garden
militia's timber-and-stone engines, some of them crewed by the garden's own creatures; Elemental towers are
carved rune-stone and crystal. Every tower has ONE accent family (its `color` in data/towers.js) and its own
footprint shape, so the set stays readable from the fixed, high game camera: silhouette first, detail second.

Each build_*() docstring is the design brief: what the thing is, how it works, what each level adds and why.
"""
import math, os, sys, random
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sfkit import *
from sfkit import _finish

_HERE = os.path.dirname(os.path.abspath(__file__))
OUT_T = os.path.join(_HERE, '..', '..', 'www', 'assets', 'models', 'towers')
OUT_F = os.path.join(_HERE, '..', '..', 'www', 'assets', 'models', 'fusions')
PI = math.pi
rad = math.radians


# ───────────────────────── local helpers (sfkit is integrator-owned; extras live here) ─────────────────────────
def G(name, parent, lo=None, hi=None, loc=(0, 0, 0), rot=(0, 0, 0), **tags):
    """Group visible on levels lo..hi. Untagged meshes inside merge into one draw call on export."""
    return grp(name, parent, loc=loc, rot=rot, lv_min=lo, lv_max=hi, **tags)


def aim(direction):
    """Euler that points a part's local +Z along `direction` (thorns, spikes, nozzles, horns)."""
    return Vector(direction).normalized().to_track_quat('Z', 'Y').to_euler()


def spike(r, h, material, direction=(0, 0, 1), segs=5, r_top=0.0, **kw):
    """Tapered thorn/spine/tooth growing along `direction` from its base centre."""
    return cone(r, h, material, segs=segs, r_top=r_top, rot=aim(direction), **kw)


def ribbon(points, widths, material, thick=0.04, side=None, cup=0.0, name='ribbon', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), smooth=False, **tags):
    """Leaf / blade / fin / wing: a diamond-section strip swept through 3D points. widths[i] is the span at point i
    (≈0 makes a pointed tip). `side` fixes the span direction (default: horizontal, across the direction of travel).
    cup > 0 lifts both edges (a V-shaped leaf with a mid-rib); cup < 0 droops them."""
    pts = [Vector(p) for p in points]; n = len(pts); bm = bmesh.new(); rows = []
    ws = [widths] * n if isinstance(widths, (int, float)) else list(widths); wmax = max(ws)
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        s = Vector(side) if side else d.cross(Vector((0, 0, 1)))
        if s.length < 1e-4: s = Vector((0, 1, 0))
        s.normalize(); nrm = s.cross(d).normalized(); w = max(ws[i], 0.006); t = thick * (0.3 + 0.7 * w / wmax)
        rows.append([bm.verts.new(p - s * w / 2 + nrm * cup * w), bm.verts.new(p + nrm * t / 2), bm.verts.new(p + s * w / 2 + nrm * cup * w), bm.verts.new(p - nrm * t / 2)])
    for a, b in zip(rows, rows[1:]):
        for j in range(4): k = (j + 1) % 4; bm.faces.new((a[j], a[k], b[k], b[j]))
    bm.faces.new(list(reversed(rows[0]))); bm.faces.new(rows[-1])
    return _finish(bm, name, material, parent, loc, rot, 1, 0, smooth, tags)


def lobed(profile, material, lobes=8, depth=0.16, sub=2, twist=0.0, name='lobed', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), smooth=False, **tags):
    """Lathe whose radius is fluted into `lobes` ridges (cactus ribs, gourds, shells, fluted columns, scalloped bowls).
    twist (radians per metre of height) spirals the ridges."""
    segs = lobes * sub; bm = bmesh.new(); rings = []
    for r, z in profile:
        if r <= 1e-5: rings.append([bm.verts.new((0, 0, z))]); continue
        ring = []
        for i in range(segs):
            a = i / segs * TAU + twist * z; ph = (i % sub) / sub
            k = 1 - depth * (0.5 - 0.5 * math.cos(ph * TAU))
            ring.append(bm.verts.new((math.cos(a) * r * k, math.sin(a) * r * k, z)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        if len(a) == 1 and len(b) == 1: continue
        for i in range(segs):
            j = (i + 1) % segs
            if len(a) == 1: bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1: bm.faces.new((a[i], a[j], b[0]))
            else: bm.faces.new((a[i], a[j], b[j], b[i]))
    for ring in (rings[0], rings[-1]):
        if len(ring) > 2:
            try: bm.faces.new(ring)
            except ValueError: pass
    return _finish(bm, name, material, parent, loc, rot, 1, 0, smooth, tags)


def rock(r, material, seed=1, squash=0.8, jitter=0.2, subdiv=1, stretch=(1, 1), name='rock', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), **tags):
    """Irregular faceted boulder / hewn lump (field stones, coral heads, coal, ice chunks). Origin at its centre."""
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=r); rnd = random.Random(seed)
    for v in bm.verts:
        v.co *= 1 + rnd.uniform(-jitter, jitter); v.co.x *= stretch[0]; v.co.y *= stretch[1]; v.co.z *= squash
    return _finish(bm, name, material, parent, loc, rot, 1, 0, False, tags)


def dome(r, h, material, segs=14, rings=4, z0=0.0, lip=0.0, **kw):
    """Half-ellipsoid cap (shell backs, helmets, boiler ends). lip adds a short vertical skirt below it."""
    prof = [(r, z0 - lip)] if lip else []
    prof += [(r * math.cos(i / rings * PI / 2), z0 + h * math.sin(i / rings * PI / 2)) for i in range(rings)] + [(0, z0 + h)]
    return lathe(prof, material, segs=segs, **kw)


def flame(r, h, material='glow_fire', segs=6, lean=(0.0, 0.0), **kw):
    """Tongue of fire: a teardrop that leans as it rises. Origin at its base."""
    ob = lathe([(r * 0.35, 0), (r * 0.8, h * 0.1), (r, h * 0.28), (r * 0.8, h * 0.5), (r * 0.42, h * 0.74), (0, h)], material, segs=segs, cap=False, **kw)
    for v in ob.data.vertices:
        t = v.co.z / h; v.co.x += lean[0] * t * t; v.co.y += lean[1] * t * t
    return ob


def band(r, z, h, material, t=0.03, segs=16, **kw):
    """Flat hoop (barrel hoops, barrel-cannon reinforcing rings, collars) around Z at height z."""
    return lathe([(r, z), (r + t, z + h * 0.15), (r + t, z + h * 0.85), (r, z + h)], material, segs=segs, cap=False, **kw)


def helix(R, z0, z1, turns, per=10, R1=None, start=0.0):
    """Points of a helix around Z (coils, vines, springs)."""
    n = max(2, int(turns * per)); R1 = R if R1 is None else R1
    return [(math.cos(start + i / n * turns * TAU) * (R + (R1 - R) * i / n), math.sin(start + i / n * turns * TAU) * (R + (R1 - R) * i / n), z0 + (z1 - z0) * i / n) for i in range(n + 1)]


def arc(R, a0, a1, n, c=(0, 0, 0), plane='XZ'):
    """n+1 points on a circular arc (degrees) in the XZ, YZ or XY plane, centred on c."""
    out = []
    for i in range(n + 1):
        a = rad(a0 + (a1 - a0) * i / n); u, v = math.cos(a) * R, math.sin(a) * R
        out.append((c[0] + u, c[1], c[2] + v) if plane == 'XZ' else (c[0], c[1] + u, c[2] + v) if plane == 'YZ' else (c[0] + u, c[1] + v, c[2]))
    return out


def pennant(parent, base, top, material='cloth_red', length=0.5, drop=0.26, pole='wood_dark', finial='brass'):
    """Pole with a swallow-tailed pennant streaming towards -X (downwind of the aim direction) and a turned finial."""
    bx, by, bz = base
    tube([base, (bx, by, top)], 0.022, pole, parent=parent, sides=5)
    sphere(0.045, finial, parent=parent, loc=(bx, by, top + 0.03), segs=6, rings=4)
    plate([(0, 0), (-length, -drop * 0.25), (-length * 0.72, -drop * 0.5), (-length, -drop * 0.75), (0, -drop)], 0.014, material, bevel=0, parent=parent, loc=(bx, by, top - 0.02), rot=(PI / 2, 0, 0))


def ellipsoid(rx, ry, rz, material, segs=12, rings=7, **kw):
    """Ellipsoid body mass (carapaces, abdomens, claw palms). Origin at its centre."""
    return sphere(1.0, material, segs=segs, rings=rings, scale=(rx, ry, rz), **kw)


def shell_half(rx, ry, rz, material, side=1, nu=6, nv=4, name='shell_half', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), **tags):
    """One wing-case: the +Y (side=1) or -Y half of the upper half of an ellipsoid. Origin at the ellipsoid centre."""
    bm = bmesh.new(); rows = []
    for j in range(nv):
        e = j / nv * PI / 2
        rows.append([bm.verts.new((rx * math.cos(e) * math.cos(i / nu * PI), side * ry * math.cos(e) * math.sin(i / nu * PI), rz * math.sin(e))) for i in range(nu + 1)])
    top = bm.verts.new((0, 0, rz))
    for a, b in zip(rows, rows[1:]):
        for i in range(nu): bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]))
    for i in range(nu): bm.faces.new((rows[-1][i], rows[-1][i + 1], top))
    return _finish(bm, name, material, parent, loc, rot, 1, 0, True, tags)


def along_x(profile, material, **kw):
    """Lathe a profile [(radius, distance)] around the local +X axis (barrels, nozzles, lances)."""
    return lathe(profile, material, rot=(0, PI / 2, 0), **kw)


def rz(points, a):
    """Rotate points about Z by a radians (build radial parts without a group per part, so they merge)."""
    c, n = math.cos(a), math.sin(a)
    return [(x * c - y * n, x * n + y * c, z) for x, y, z in points]


def finish(m, out):
    """Bake the transform of every static mesh into its vertices, then export. sfkit joins static siblings into the
    first one's local frame; if that frame is tilted the runtime's bounding box (level badge height, fallback muzzle)
    comes out far too tall. Tagged (animated) nodes keep their own pivots."""
    from sfkit import _tagged
    for ob in list(bpy.context.scene.objects):
        if ob.type == 'MESH' and not _tagged(ob) and not ob.children:
            ob.data.transform(ob.matrix_basis); ob.matrix_basis = Matrix.Identity(4)
    return m.export(out)


# ───────────────────────── PRIMARY: garden-militia timber and stone ─────────────────────────
def build_pebble():
    """Pebble Slinger — the garden militia's staff-sling engine (starter tower; accent: warm timber brown).

    A dry-stone footing and plank deck carry a timber turntable. Two A-frame trestles hold an iron axle wrapped in
    a twisted-rope torsion skein; the long throwing arm rests raised and whips forward on release, the sling pouch
    at its tip opening to let the pebble fly. Seen from above it is a long needle on a round table — the arm is the
    silhouette, so it is what grows.
      L1  light ash arm, rope sling, one pebble. Humble but complete.
      L2  "Long Sling / Sharper Stones": iron straps at every joint, a mantlet (crew shield) on the front of the
          turntable, a heap of shot on the footing.
      L3  "Flint Fury": heavier, longer iron-shod arm with a stone-filled counterweight crate; a shot crate.
      L4  "Twin Pouch / Boulder Toss": twin arms for a double volley, swept side-shields, a brass windlass.
      L5  "Pebble Monarch": obsidian shot, gilded trestle caps, a royal pennant and a slow crown of obsidian shards.
    """
    m = Model('pebble'); B = m.base
    stone_ring(0.82, 9, 'stone', h=0.28, depth=0.3, parent=B, seed=3, alt='stone_dark')
    lathe([(0.7, 0.0), (0.7, 0.27), (0.62, 0.31)], 'dirt', segs=12, parent=B, name='earth')
    for i in range(4):                                         # plank deck bedded on the packed earth
        y = -0.42 + i * 0.28; w = 2 * math.sqrt(0.67 ** 2 - y ** 2)
        box((w, 0.26, 0.08), 'wood_light' if i % 2 else 'wood', bevel=0.012, parent=B, loc=(0, y, 0.35))
    shot = G('shot_heap', B, 2, loc=(-0.5, -0.6, 0.28))        # L2+: ready shot stacked on the footing
    for dx, dy, dz, r, s in [(0, 0, 0.05, 0.11, 1), (0.17, 0.06, 0.04, 0.1, 2), (0.07, -0.13, 0.04, 0.095, 3), (0.08, -0.02, 0.17, 0.09, 4)]:
        rock(r, 'stone_light', seed=s, parent=shot, loc=(dx, dy, dz))
    crate = G('shot_crate', B, 3, loc=(0.56, -0.56, 0.28), rot=(0, 0, 0.6))   # L3+: a proper crate of flints
    box((0.36, 0.3, 0.24), 'wood_dark', bevel=0.015, parent=crate, loc=(0, 0, 0.12))
    for dx, dy, s in [(-0.08, 0.04, 5), (0.08, -0.04, 6), (0.0, 0.0, 7)]: rock(0.085, 'stone_dark', seed=s, parent=crate, loc=(dx, dy, 0.26))

    T = m.make_turret(0.39); PZ = 1.2                          # PZ = axle height above the turntable
    lathe([(0.52, 0.0), (0.55, 0.03), (0.55, 0.1), (0.47, 0.13)], 'wood_dark', segs=14, parent=T, name='turntable')
    for s in (-1, 1):                                          # A-frame trestles either side of the arm
        y = s * 0.31
        beam((-0.4, y, 0.1), (0.0, y, PZ + 0.04), 0.12, 'wood', parent=T)
        beam((0.4, y, 0.1), (0.0, y, PZ + 0.04), 0.12, 'wood', parent=T)
        beam((-0.25, y, 0.52), (0.25, y, 0.52), 0.08, 'wood_dark', parent=T)
    beam((0.22, -0.31, 0.72), (0.22, 0.31, 0.72), 0.09, 'wood_dark', parent=T)       # padded stop-beam the arm slams into
    lathe([(0.075, -0.2), (0.09, 0), (0.075, 0.2)], 'rope', segs=8, parent=T, loc=(0.22, 0, 0.72), rot=(PI / 2, 0, 0))
    tube([(0, -0.42, PZ), (0, 0.42, PZ)], 0.05, 'iron', parent=T, name='axle', sides=6)
    for s in (-1, 1): lathe([(0.11, -0.06), (0.14, 0), (0.11, 0.06)], 'rope', segs=8, parent=T, loc=(0, s * 0.17, PZ), rot=(PI / 2, 0, 0))
    st = G('straps', T, 2)                                     # L2+: forged straps where timbers meet
    for s in (-1, 1):
        y = s * 0.31
        box((0.2, 0.15, 0.13), 'iron', bevel=0, parent=st, loc=(0, y, PZ))
        for x in (-0.36, 0.36): box((0.13, 0.15, 0.1), 'iron', bevel=0, parent=st, loc=(x, y, 0.18))

    def arm(name, y, length, thick, timber, shot_mat, counter, lo, hi):
        """Throwing arm on the axle, at rest raised and leaning back; kicks forward when the tower fires."""
        a = grp(name, T, loc=(0, y, PZ), rot=(0, rad(56), 0), lv_min=lo, lv_max=hi, recoil=-0.28)
        beam((-length, 0, 0), (0.36, 0, 0), thick, timber, h=thick * 1.25, parent=a)
        box((0.14, thick + 0.03, thick * 1.25 + 0.03), 'iron', bevel=0, parent=a, loc=(0, 0, 0))            # axle shoe
        tip = (-length, 0, 0); pouch = (-length + 0.02, 0, -0.34)
        for dy in (-0.07, 0.07): tube([tip, (pouch[0] - 0.06, dy, pouch[2] * 0.5), pouch], 0.016, 'rope', parent=a, sides=4)
        sphere(0.13, 'leather', parent=a, loc=pouch, segs=8, rings=5, squash=0.6)
        rock(0.1, shot_mat, seed=3, parent=a, loc=(pouch[0], 0, pouch[2] + 0.06))
        if counter:                                            # stone-filled counterweight crate, iron-bound, on the short end
            box((0.14, thick + 0.04, thick * 1.25 + 0.04), 'iron', bevel=0, parent=a, loc=(-length + 0.1, 0, 0))
            box((0.36, counter, 0.36), 'stone_light', bevel=0.04, parent=a, loc=(0.44, 0, -0.04))             # dressed stone block
            box((0.39, counter + 0.03, 0.08), 'iron', bevel=0.01, parent=a, loc=(0.44, 0, -0.04))
            box((0.08, counter + 0.03, 0.39), 'iron', bevel=0.01, parent=a, loc=(0.44, 0, -0.04))
        return a

    arm('arm_light', 0, 1.0, 0.075, 'wood_light', 'stone_light', 0, None, 2)
    arm('arm_heavy', 0, 1.25, 0.11, 'wood_dark', 'stone', 0.36, 3, 3)
    arm('arm_twin_a', -0.135, 1.25, 0.09, 'wood_dark', 'stone', 0.22, 4, 4)
    arm('arm_twin_b', 0.135, 1.25, 0.09, 'wood_dark', 'stone', 0.22, 4, 4)
    arm('arm_royal_a', -0.135, 1.32, 0.09, 'wood_dark', 'obsidian', 0.22, 5, None)
    arm('arm_royal_b', 0.135, 1.32, 0.09, 'wood_dark', 'obsidian', 0.22, 5, None)

    mant = G('mantlet', T, 2, loc=(0.6, 0, 0.1), rot=(0, rad(-14), 0))     # L2+: crew shield, leaning back on its prop
    plate([(-0.46, 0), (0.46, 0), (0.46, 0.54), (0, 0.8), (-0.46, 0.54)], 0.08, 'wood_light', parent=mant, rot=(PI / 2, 0, PI / 2))
    for z in (0.14, 0.46): box((0.11, 0.96, 0.08), 'iron', bevel=0.008, parent=mant, loc=(0, 0, z))        # straps wrap the planks
    dome(0.1, 0.07, 'iron', segs=8, rings=2, parent=mant, loc=(0.045, 0, 0.3), rot=(0, PI / 2, 0))
    beam((-0.04, 0, 0.5), (-0.34, 0, 0.04), 0.06, 'wood_dark', parent=mant)                                  # prop holding it up
    wings = G('wing_shields', T, 4)                             # L4+: swept side-shields → arrowhead plan
    for s in (-1, 1):
        w = grp('w', wings, loc=(0.42, s * 0.56, 0.1), rot=(0, rad(-10), s * rad(52)))
        plate([(-0.34, 0), (0.34, 0), (0.34, 0.46), (0, 0.66), (-0.34, 0.46)], 0.07, 'wood_light', parent=w, rot=(PI / 2, 0, PI / 2))
        box((0.1, 0.72, 0.08), 'iron', bevel=0.008, parent=w, loc=(0, 0, 0.3))
    for s in (-1, 1):                                          # L4+: brass windlass wheels that re-cock the arms
        gear(8, 0.22, 0.06, 'brass', parent=T, loc=(-0.3, s * 0.44, 0.44), rot=(PI / 2, 0, 0), lv_min=4, spin=1.4 * s, name='windlass')
    royal = G('royal', T, 5)
    for s in (-1, 1):
        spike(0.11, 0.3, 'gold', parent=royal, loc=(0, s * 0.31, PZ + 0.08), segs=6)
        box((0.22, 0.17, 0.15), 'gold', bevel=0.012, parent=royal, loc=(0, s * 0.31, PZ))
    dome(0.17, 0.1, 'gold', segs=8, rings=2, parent=royal, loc=(0.6 + 0.05, 0, 0.1 + 0.3), rot=(0, PI / 2 - rad(14), 0))     # gilded boss on the mantlet
    pennant(royal, (-0.42, 0, 0.1), 2.55, 'cloth_red', length=0.62, drop=0.34, finial='gold')
    crown = grp('crown', T, loc=(-0.2, 0, 2.72), lv_min=5, spin=0.8, bob=0.05)
    ring_of(6, 0.34, lambda i, a, x, y: crystal(0.075, 0.3, 'obsidian', sides=4, parent=crown, loc=(x, y, 0), rot=(0.3, 0, a)))
    crystal(0.09, 0.26, 'crystal_amber', sides=5, parent=crown, loc=(0, 0, 0.02), glow=1.0)
    grp('muzzle', T, loc=(0.3, 0, PZ + 1.0))
    return finish(m, OUT_T)


def build_thorn():
    """Thorn Turret — a cultivated barrel-cactus that the militia has harnessed as a thorn engine (accent: leaf green).

    It does not aim: it sprays a ring of thorns in every direction. The plant grows in an iron-hooped half-barrel
    planter. A hoop riding on the cactus' ribs is loaded with long dart-thorns and slowly turns between volleys, so
    the tower is a spiked wheel from above. Short thorns stud every rib; a bloom crowns it.
      L1  one ribbed barrel, an eight-dart hoop, a pink bud.
      L2  "More Thorns / Long Thorns": two saguaro arms lift left and right, each tipped with its own spines.
      L3  "Thorn Storm": the plant puts on a second, taller segment carrying a counter-turning upper hoop.
      L4  "Blade Bramble": the lower darts are replaced by forged steel sickles; thorny bramble canes coil the planter.
      L5  "Sunflare Core / Thorn Maelstrom": a great golden bloom opens around a blazing core, under a fast halo of thorns.
    """
    m = Model('thorn'); B = m.base
    stone_ring(0.88, 10, 'stone', h=0.15, depth=0.24, parent=B, seed=5, alt='stone_dark')
    lobed([(0.66, 0.02), (0.78, 0.3), (0.8, 0.56), (0.74, 0.58)], 'wood', lobes=12, depth=0.05, parent=B, name='planter')   # staved half-barrel
    band(0.72, 0.12, 0.08, 'iron', t=0.025, parent=B); band(0.785, 0.42, 0.08, 'iron', t=0.025, parent=B)
    lathe([(0.74, 0.5), (0.5, 0.6), (0.0, 0.62)], 'dirt', segs=12, parent=B, name='soil')
    lobed([(0.34, 0.55), (0.52, 0.8), (0.58, 1.15), (0.52, 1.5), (0.36, 1.74), (0.14, 1.86), (0, 1.88)], 'leaf', lobes=8, depth=0.2, parent=B, name='barrel')
    ribs = G('rib_thorns', B)
    for i in range(8):
        a = i / 8 * TAU; ca, sa = math.cos(a), math.sin(a)
        for z, r in ((0.8, 0.5), (1.4, 0.53), (1.68, 0.4)):
            spike(0.04, 0.24, 'bone', (ca, sa, 0.45), segs=4, parent=ribs, loc=(ca * r, sa * r, z))

    def bud(parent, z, k=1.0, x=0.0):
        lobed([(0.08 * k, 0), (0.2 * k, 0.08 * k), (0.24 * k, 0.2 * k), (0.13 * k, 0.3 * k)], 'petal_pink', lobes=6, depth=0.3, parent=parent, loc=(x, 0, z))
        sphere(0.11 * k, 'petal_gold', parent=parent, loc=(x, 0, z + 0.22 * k), segs=6, rings=4)
    bud(G('bud_low', B, None, 2), 1.82)

    def hoop(name, z, R, n, spin, lo, hi, dart):
        """A turning hoop loaded with outward darts — the weapon. It rides on three leather-padded shoes."""
        h = grp(name, B, loc=(0, 0, z), lv_min=lo, lv_max=hi, spin=spin)
        torus(R, 0.05, 'wood_dark' if dart == 'bone' else 'iron', parent=h, segs=16, tube=5)
        for i in range(n):
            a = i / n * TAU; ca, sa = math.cos(a), math.sin(a)
            if dart == 'bone':
                spike(0.065, 0.46, 'bone', (ca, sa, 0.12), segs=5, parent=h, loc=(ca * R, sa * R, 0))
                band(0.06, -0.04, 0.08, 'iron', t=0.02, segs=6, parent=h, loc=(ca * (R + 0.03), sa * (R + 0.03), 0), rot=aim((ca, sa, 0.12)))
            else:                                              # forged sickle blade, swept back against the spin
                ribbon([(R - 0.02, 0, 0), (R + 0.22, 0.05, 0.03), (R + 0.42, 0.2, 0.05), (R + 0.5, 0.42, 0.06)], [0.3, 0.32, 0.22, 0.0], 'silver', thick=0.06,
                       parent=h) if False else ribbon(rz([(R - 0.02, 0, 0), (R + 0.22, 0.05, 0.03), (R + 0.42, 0.2, 0.05), (R + 0.5, 0.42, 0.06)], a), [0.3, 0.32, 0.22, 0.0], 'silver', thick=0.06, parent=h)
        return h
    hoop('hoop_darts', 1.08, 0.62, 8, 0.7, None, 3, 'bone')
    hoop('hoop_blades', 1.08, 0.62, 8, 1.1, 4, None, 'steel')

    arms = G('arms', B, 2)                                     # L2+: saguaro arms
    for s in (-1, 1):
        tube([(s * 0.4, 0, 1.42), (s * 0.72, 0, 1.42), (s * 0.86, 0, 1.56), (s * 0.88, 0, 1.78), (s * 0.88, 0, 2.02)], 0.17, 'leaf', parent=arms, sides=8)
        dome(0.17, 0.14, 'leaf', segs=8, rings=2, parent=arms, loc=(s * 0.88, 0, 2.02))
        for dx, dy in ((0.9, 0), (-0.5, 0.8), (-0.5, -0.8)): spike(0.035, 0.22, 'bone', (dx * 0.6, dy * 0.6, 0.7), segs=4, parent=arms, loc=(s * 0.88 + dx * 0.08, dy * 0.08, 2.1))
        for z in (1.62, 1.86): spike(0.035, 0.22, 'bone', (s, 0, 0.3), segs=4, parent=arms, loc=(s * 1.02, 0, z))

    up = G('upper', B, 3)                                      # L3+: second growth segment and its hoop
    lobed([(0.3, 1.78), (0.42, 1.98), (0.44, 2.3), (0.34, 2.56), (0.14, 2.7), (0, 2.72)], 'leaf', lobes=8, depth=0.2, parent=up)
    for i in range(8):
        a = (i + 0.5) / 8 * TAU; ca, sa = math.cos(a), math.sin(a)
        spike(0.035, 0.2, 'bone', (ca, sa, 0.5), segs=4, parent=up, loc=(ca * 0.36, sa * 0.36, 2.52))
    bud(G('bud_high', B, 3, 4), 2.66)
    hu = grp('hoop_upper', B, loc=(0, 0, 2.2), lv_min=3, spin=-1.0)
    torus(0.49, 0.045, 'wood_dark', parent=hu, segs=14, tube=5)
    ring_of(6, 0.49, lambda i, a, x, y: spike(0.055, 0.4, 'bone', (x, y, 0.1), segs=5, parent=hu, loc=(x, y, 0)))

    canes = G('bramble', B, 4)                                 # L4+: bramble canes coil up the planter
    for st in (0.3, 0.3 + TAU / 3, 0.3 + 2 * TAU / 3):
        pts = helix(0.94, 0.04, 0.86, 0.62, per=13, R1=0.8, start=st)
        tube(pts, 0.085, 'leaf_dark', parent=canes, sides=5, r_end=0.04)
        for j in (1, 3, 5, 7):
            x, y, z = pts[j]; k = 1 / math.hypot(x, y)
            spike(0.05, 0.26, 'cloth_red', (x * k, y * k, 0.5), segs=4, parent=canes, loc=(x, y, z))
    for s in (-1, 1): bud(canes, 2.12, 0.7, s * 0.88)                          # the arms flower too

    bloom = G('sunflare', B, 5, loc=(0, 0, 2.68))              # L5: the great bloom
    for i in range(9):
        a = i / 9 * TAU; ca, sa = math.cos(a), math.sin(a)
        ribbon([(ca * 0.1, sa * 0.1, 0), (ca * 0.42, sa * 0.42, 0.16), (ca * 0.72, sa * 0.72, 0.2), (ca * 0.9, sa * 0.9, 0.08)], [0.16, 0.36, 0.3, 0.0], 'petal_gold', thick=0.05, cup=0.12, parent=bloom)
    for i in range(6):
        a = (i + 0.5) / 6 * TAU; ca, sa = math.cos(a), math.sin(a)
        ribbon([(ca * 0.08, sa * 0.08, 0.06), (ca * 0.3, sa * 0.3, 0.3), (ca * 0.42, sa * 0.42, 0.52)], [0.14, 0.26, 0.0], 'petal_pink', thick=0.05, cup=0.15, parent=bloom)
    sphere(0.2, 'glow_ember', parent=B, loc=(0, 0, 2.94), segs=8, rings=6, lv_min=5, glow=1.0, pulse=0.08, name='core')
    halo = grp('halo', B, loc=(0, 0, 3.42), lv_min=5, spin=2.4, bob=0.05)
    ring_of(8, 0.3, lambda i, a, x, y: spike(0.045, 0.3, 'bone', (x, y, 0.25), segs=4, parent=halo, loc=(x, y, 0)))
    grp('muzzle', B, loc=(0, 0, 1.1))
    return finish(m, OUT_T)


def build_beetle():
    """Boomer Beetle — a tame rhinoceros beetle that carries the militia's shell-thrower (accent: glossy beetle blue).

    The beetle perches on an old tree stump and turns to face the enemy. Strapped to its back is a timber mast with
    a sprung throwing arm; on the arm's spindle spins a scallop-edged shell disc that is flung out and curves home.
    From above: a blue wing-case oval with a whirling disc over its head.
      L1  one smooth shell disc on a light arm.
      L2  "Spikier Shell": steel spikes round the disc, a brass sheath on the horn, spare shells stacked by the stump.
      L3  "Glaive Shell": the disc becomes a three-bladed glaive, twice the span; a steel war-plate on the thorax.
      L4  "Twin Glaives": the arm gains a crossbar carrying two glaives and a copper flywheel that winds them up.
      L5  "Beetle Queen / Shell Tempest": the wing-cases open over shimmering wings, a gold crown and horn,
          and a third great glaive hovers overhead.
    """
    m = Model('beetle'); B = m.base
    lobed([(0.95, 0.0), (0.8, 0.08), (0.7, 0.24), (0.68, 0.52), (0.72, 0.6)], 'wood', lobes=7, depth=0.16, sub=4, parent=B, name='stump')   # bark with root flares
    lathe([(0.7, 0.58), (0.45, 0.62), (0, 0.62)], 'wood_light', segs=14, parent=B, name='cut_face')
    torus(0.3, 0.02, 'wood', parent=B, loc=(0, 0, 0.615), segs=12, tube=4)                                    # growth ring
    for a, r, sd in ((0.6, 0.78, 1), (2.5, 0.8, 2), (4.4, 0.76, 3)):
        rock(0.2, 'moss', seed=sd, squash=0.45, parent=B, loc=(math.cos(a) * r, math.sin(a) * r, 0.14))
    spare = G('spare_shells', B, 2, loc=(0.1, -0.86, 0.0))      # L2+: spare shells leaning on the stump
    for i, (dx, tilt) in enumerate(((-0.2, 0.5), (0.05, 0.62), (0.3, 0.5))):
        lobed([(0, -0.04), (0.2, -0.03), (0.27, 0), (0.2, 0.03), (0, 0.04)], 'shell_blue', lobes=8, depth=0.14, parent=spare, loc=(dx, 0.02 * i, 0.26), rot=(rad(90) - tilt, 0, 0.2 * (i - 1)))

    T = m.make_turret(0.62)
    bug = grp('bug', T, loc=(0, 0, 0.36), rot=(0, rad(-13), 0))                                               # head carried high
    ellipsoid(0.6, 0.42, 0.3, 'dark_steel', segs=10, rings=6, parent=bug, loc=(-0.25, 0, -0.02), name='abdomen')
    closed = G('elytra_closed', bug, None, 4, loc=(-0.25, 0, 0))
    for sd in (-1, 1): shell_half(0.68, 0.52, 0.42, 'shell_blue', side=sd, parent=closed, loc=(0, sd * 0.012, 0))
    tube([(-0.25 + 0.68 * math.cos(rad(t)), 0, 0.42 * math.sin(rad(t)) + 0.015) for t in (15, 40, 65, 90, 115, 140, 165)], 0.028, 'dark_steel', parent=closed, sides=4)
    ellipsoid(0.3, 0.42, 0.27, 'dark_steel', segs=10, rings=6, parent=bug, loc=(0.52, 0, 0.02), name='thorax')
    ellipsoid(0.2, 0.22, 0.17, 'dark_steel', segs=8, rings=5, parent=bug, loc=(0.84, 0, -0.03), name='head')
    for sd in (-1, 1): sphere(0.07, 'crystal_amber', parent=bug, loc=(0.92, sd * 0.17, 0.04), segs=6, rings=4)
    horn = [(0.92, 0, 0.02), (1.12, 0, 0.08), (1.25, 0, 0.28), (1.24, 0, 0.5)]
    tube(horn, 0.085, 'dark_steel', parent=bug, sides=6, r_end=0.055)
    for sd in (-1, 1): tube([(1.24, 0, 0.48), (1.22, sd * 0.1, 0.6), (1.16, sd * 0.17, 0.72)], 0.05, 'dark_steel', parent=bug, sides=5, r_end=0.02)
    tube([(0.62, 0, 0.22), (0.8, 0, 0.36), (0.98, 0, 0.4)], 0.06, 'dark_steel', parent=bug, sides=5, r_end=0.02)   # thorax horn
    legs = G('legs', T)
    for sd in (-1, 1):
        for x0, xk, xf in ((0.5, 0.62, 0.52), (0.05, 0.05, 0.05), (-0.4, -0.56, -0.5)):
            hz = 0.34 + x0 * 0.22
            tube([(x0, sd * 0.3, hz), (xk, sd * 0.66, hz + 0.16), (xf, sd * 0.6, 0.03)], 0.07, 'dark_steel', parent=legs, sides=5, r_end=0.03)

    # harness + mast: how the launcher is carried
    for x in (-0.02, -0.5):
        k = math.sqrt(max(0.05, 1 - ((x + 0.25) / 0.68) ** 2))
        tube([(x, 0.54 * k * math.cos(rad(t)), 0.44 * k * math.sin(rad(t)) + 0.01) for t in (-8, 30, 60, 90, 120, 150, 188)], 0.035, 'leather', parent=closed, sides=4)
    mast = G('mast', bug)
    box((0.5, 0.3, 0.08), 'leather', bevel=0.02, parent=mast, loc=(-0.26, 0, 0.42))                           # saddle pad
    beam((-0.26, 0, 0.42), (-0.26, 0, 0.92), 0.11, 'wood', parent=mast)
    beam((-0.58, 0, 0.42), (-0.28, 0, 0.8), 0.07, 'wood_dark', parent=mast)
    beam((0.06, 0, 0.42), (-0.24, 0, 0.8), 0.07, 'wood_dark', parent=mast)
    lathe([(0.08, -0.09), (0.1, 0), (0.08, 0.09)], 'iron', segs=8, parent=mast, loc=(-0.26, 0, 0.92), rot=(PI / 2, 0, 0))

    def scallop(parent, R, hub='brass'):
        lobed([(0, -0.05), (R * 0.72, -0.045), (R, 0), (R * 0.72, 0.045), (0, 0.05)], 'shell_blue', lobes=8, depth=0.16, parent=parent)
        dome(R * 0.3, 0.07, hub, segs=8, rings=2, parent=parent, z0=0.03)

    def glaive(parent, R, hub='brass', blade='silver'):
        scallop(parent, R * 0.48, hub)
        for i in range(3):
            a = i / 3 * TAU
            ribbon(rz([(R * 0.3, 0, 0), (R * 0.62, R * 0.06, 0), (R * 0.9, R * 0.26, 0), (R, R * 0.56, 0)], a), [R * 0.36, R * 0.42, R * 0.3, 0.0], blade, thick=0.06, parent=parent)

    arm = grp('arm', bug, loc=(-0.26, 0, 0.92), recoil=-0.3)    # throwing arm: kicks forward on release
    tip = (0.72, 0, 0.36)
    beam((-0.16, 0, -0.08), tip, 0.085, 'wood_light', parent=arm)
    box((0.14, 0.12, 0.12), 'iron', bevel=0, parent=arm, loc=(0.02, 0, 0.0))
    one = G('single', arm, None, 3)
    tube([tip, (tip[0], 0, tip[2] + 0.2)], 0.035, 'iron', parent=one, sides=5)
    d1 = grp('disc', one, loc=(tip[0], 0, tip[2] + 0.2), lv_max=2, spin=7.0); scallop(d1, 0.42)
    sp = G('disc_spikes', d1, 2)
    ring_of(8, 0.36, lambda i, a, x, y: spike(0.06, 0.24, 'silver', (x, y, 0), segs=4, parent=sp, loc=(x, y, 0)), start=TAU / 16)
    d3 = grp('glaive', one, loc=(tip[0], 0, tip[2] + 0.2), lv_min=3, spin=8.0); glaive(d3, 0.66)
    two = G('twin', arm, 4)
    beam((tip[0], -0.6, tip[2]), (tip[0], 0.6, tip[2]), 0.085, 'wood_light', parent=two)
    for sd in (-1, 1):
        box((0.12, 0.1, 0.12), 'iron', bevel=0, parent=two, loc=(tip[0], sd * 0.6, tip[2]))
        tube([(tip[0], sd * 0.6, tip[2]), (tip[0], sd * 0.6, tip[2] + 0.2)], 0.035, 'iron', parent=two, sides=5)
        glaive(grp('glaive_' + 'lr'[sd > 0], two, loc=(tip[0], sd * 0.6, tip[2] + 0.2), spin=8.0 * sd), 0.56)

    horn2 = G('horn_sheath', bug, 2, 4)                         # L2–4: brass-sheathed horn
    tube(horn[1:], 0.1, 'brass', parent=horn2, sides=6, r_end=0.07)
    for sd in (-1, 1): spike(0.06, 0.26, 'brass', (-0.2, sd * 0.6, 1), segs=5, parent=horn2, loc=(1.22, sd * 0.1, 0.6))
    plate3 = G('war_plate', bug, 3)                             # L3+: steel war-plate over the thorax
    for sd in (-1, 1): shell_half(0.33, 0.46, 0.31, 'steel', side=sd, nu=5, nv=3, parent=plate3, loc=(0.52, 0, 0.02))
    ring_of(5, 0.3, lambda i, a, x, y: sphere(0.045, 'brass', parent=plate3, loc=(0.52 + x * 0.6, y * 1.1, 0.26 - abs(y) * 0.2), segs=5, rings=3), start=0.3)
    gear(8, 0.2, 0.06, 'copper', parent=bug, loc=(-0.26, 0.11, 0.92), rot=(PI / 2, 0, 0), lv_min=4, spin=3.0, name='flywheel')

    queen = G('queen', bug, 5)                                  # L5: opened wing-cases, wings, crown
    for sd in (-1, 1):
        hinge = grp('hinge', queen, loc=(0.38, 0, 0.05), rot=(0, rad(16), -sd * rad(36)))                    # cases swing out and up from the shoulder
        shell_half(0.68, 0.52, 0.42, 'shell_blue', side=sd, parent=hinge, loc=(-0.63, 0, -0.05))
        ribbon([(0.2, sd * 0.1, 0.24), (-0.3, sd * 0.22, 0.32), (-0.8, sd * 0.3, 0.3), (-1.2, sd * 0.26, 0.22)], [0.14, 0.3, 0.26, 0.0], 'ice', thick=0.02, parent=queen)
    tube(horn[1:], 0.1, 'gold', parent=queen, sides=6, r_end=0.07)
    for sd in (-1, 1): spike(0.065, 0.3, 'gold', (-0.2, sd * 0.6, 1), segs=5, parent=queen, loc=(1.22, sd * 0.1, 0.6))
    band(0.15, 0.0, 0.07, 'gold', t=0.02, segs=8, parent=queen, loc=(0.82, 0, 0.12))
    ring_of(5, 0.16, lambda i, a, x, y: spike(0.04, 0.16, 'gold', (x * 0.3, y * 0.3, 1), segs=4, parent=queen, loc=(0.82 + x, y, 0.17)))
    g3 = grp('glaive_royal', T, loc=(0.1, 0, 2.5), lv_min=5, spin=-5.0, bob=0.06); glaive(g3, 0.6, hub='gold', blade='gold')
    crystal(0.1, 0.34, 'crystal_ice', sides=5, parent=T, loc=(0.1, 0, 2.38), lv_min=5, glow=1.0, bob=0.06, name='royal_core')
    grp('muzzle', T, loc=(0.6, 0, 1.75))
    return finish(m, OUT_T)


def build_crab():
    """Cannon Crab — a big shore crab the militia has fitted with a bubble-bombard (accent: boiled-crab red).

    The crab squats on a pile of pond boulders and sidles round to face the target. A timber cradle is strapped to
    its shell; in it sits a short iron bombard that lobs explosive soap-bubbles — one is always swelling at the muzzle.
    From above: a wide red shell with two raised claws and a dark barrel between them.
      L1  a stubby pot-bombard.
      L2  "Bigger / Heavy Bubbles": a longer, brass-banded gun and a glass suds tank plumbed into the breech.
      L3  "Depth Charge": iron charge drums racked on the rear of the shell; spiked iron knuckles on both claws.
      L4  "Bubble Barrage": twin barrels and a brass periscope ("Crab Scope") on a mast.
      L5  "Kraken Shell / Leviathan Cannon": one enormous gilded bombard, a crown of pale coral spines on the
          shell and an admiral's pennant.
    """
    m = Model('crab'); B = m.base
    rock(0.92, 'stone', seed=11, squash=0.5, jitter=0.1, subdiv=2, parent=B, loc=(0, 0, 0.12))
    for a, r, sz, sd in ((0.4, 0.82, 0.3, 1), (1.9, 0.86, 0.26, 2), (3.3, 0.8, 0.32, 3), (4.5, 0.86, 0.28, 4), (5.5, 0.84, 0.24, 5)):
        rock(sz, 'stone_dark' if sd % 2 else 'stone_light', seed=sd + 20, squash=0.7, parent=B, loc=(math.cos(a) * r, math.sin(a) * r, sz * 0.45))
    for a, r in ((1.2, 0.9), (2.7, 0.92), (5.0, 0.93)):       # barnacles
        for d in (0, 0.14): cone(0.05, 0.08, 'bone', parent=B, loc=(math.cos(a + d) * r, math.sin(a + d) * r, 0.3), segs=5, r_top=0.02)
    rock(0.3, 'moss', seed=8, squash=0.3, parent=B, loc=(-0.5, -0.62, 0.36))

    T = m.make_turret(0.5)
    ellipsoid(0.46, 0.68, 0.16, 'bone', segs=10, rings=5, parent=T, loc=(0, 0, 0.3), name='belly')
    ellipsoid(0.52, 0.76, 0.3, 'shell_red', segs=12, rings=6, parent=T, loc=(0, 0, 0.42), name='carapace')
    for y in (-0.52, -0.3, 0.3, 0.52):                         # rim teeth along the front of the shell
        spike(0.06, 0.16, 'shell_red', (1, y * 0.5, 0.2), segs=4, parent=T, loc=(0.5 * math.sqrt(1 - (y / 0.76) ** 2) - 0.03, y, 0.44))
    for sd in (-1, 1):
        tube([(0.4, sd * 0.16, 0.5), (0.5, sd * 0.19, 0.7), (0.52, sd * 0.2, 0.86)], 0.04, 'shell_red', parent=T, sides=5)             # eye stalk
        sphere(0.085, 'obsidian', parent=T, loc=(0.53, sd * 0.2, 0.9), segs=7, rings=5)
        tube([(0.22, sd * 0.6, 0.38), (0.46, sd * 0.9, 0.5), (0.62, sd * 0.82, 0.62)], 0.1, 'shell_red', parent=T, sides=6)            # claw arm
        ellipsoid(0.27, 0.19, 0.22, 'shell_red', segs=8, rings=5, parent=T, loc=(0.78, sd * 0.76, 0.68), rot=(0, rad(-12), -sd * 0.25))  # palm
        spike(0.11, 0.42, 'bone', (1, -sd * 0.2, 0.3), segs=5, parent=T, loc=(0.9, sd * 0.72, 0.76))                                   # fixed finger
        spike(0.08, 0.34, 'bone', (1, -sd * 0.12, -0.12), segs=5, parent=T, loc=(0.92, sd * 0.72, 0.6))                                # thumb
        for k, x0 in enumerate((0.02, -0.2, -0.4)):            # walking legs
            tube([(x0, sd * 0.6, 0.36), (x0 - 0.06 * k, sd * 0.92, 0.52), (x0 - 0.1 * k, sd * 0.9, 0.0)], 0.065, 'shell_red', parent=T, sides=5, r_end=0.025)

    # gun cradle strapped over the shell
    box((0.56, 0.52, 0.14), 'wood', bevel=0.02, parent=T, loc=(-0.06, 0, 0.76))
    for sd in (-1, 1):
        plate([(-0.24, 0), (0.24, 0), (0.1, 0.34), (-0.1, 0.34)], 0.08, 'wood_dark', parent=T, loc=(-0.06, sd * 0.3, 0.8), rot=(PI / 2, 0, 0))
        tube([(-0.06, sd * 0.3, 0.8), (-0.06, sd * 0.66, 0.6), (-0.06, sd * 0.76, 0.4)], 0.035, 'leather', parent=T, sides=4)
    PV = (-0.06, 0, 1.06)

    def gun(name, lo, hi, L, R, pitch, ys=(0,), metal='iron', trim='brass', bubble=0.16):
        """Muzzle-loading bombard on trunnions, pitched up; a soap bubble swells at the muzzle."""
        g = grp(name, T, loc=PV, rot=(0, rad(-pitch), 0), lv_min=lo, lv_max=hi, recoil=0.16)
        for i, y in enumerate(ys):
            along_x([(0, -L * 0.42), (R * 0.7, -L * 0.42), (R * 1.25, -L * 0.34), (R * 1.3, -L * 0.1), (R * 1.05, 0), (R, L * 0.5), (R * 1.25, L * 0.53), (R * 1.3, L * 0.6), (R * 0.9, L * 0.6), (R * 0.8, L * 0.4)],
                    metal, segs=12, parent=g, loc=(0, y, 0), cap=False)
            for z in (-L * 0.2, L * 0.22): along_x([(R * 1.12, 0), (R * 1.34, 0.02), (R * 1.34, 0.07), (R * 1.12, 0.09)], trim, segs=12, parent=g, loc=(z, y, 0), cap=False)
            sphere(R * 0.34, trim, parent=g, loc=(-L * 0.46, y, 0), segs=6, rings=4)                         # cascabel knob
            sphere(bubble, 'glass', parent=g, loc=(L * 0.6 + bubble * 0.55, y, 0), segs=9, rings=6, pulse=0.1, glow=0.8, name='bubble')
            grp('muzzle' if i == 0 else 'muzzle2', g, loc=(L * 0.62, y, 0))
        tube([(0, -R * 1.5 - abs(ys[0]) - 0.1, 0), (0, R * 1.5 + abs(ys[0]) + 0.1, 0)], 0.05, 'iron', parent=g, sides=6)   # trunnion
        return g
    gun('gun_pot', None, 1, 0.74, 0.16, 36)
    gun('gun_long', 2, 3, 0.98, 0.19, 38, bubble=0.2)
    gun('gun_twin', 4, 4, 0.98, 0.16, 40, ys=(-0.19, 0.19), bubble=0.17)
    gun('gun_leviathan', 5, None, 1.3, 0.28, 44, metal='dark_steel', trim='gold', bubble=0.3)

    tank = G('suds_tank', T, 2, loc=(-0.56, 0, 0.72))           # L2+: suds tank feeding the breech
    lathe([(0.16, 0), (0.2, 0.03), (0.2, 0.09), (0.12, 0.12)], 'brass', segs=10, parent=tank)
    sphere(0.25, 'glass', parent=tank, loc=(0, 0, 0.32), segs=10, rings=7)
    torus(0.255, 0.028, 'brass', parent=tank, loc=(0, 0, 0.32), segs=12, tube=4)
    torus(0.255, 0.028, 'brass', parent=tank, loc=(0, 0, 0.32), rot=(PI / 2, 0, 0), segs=12, tube=4)
    tube([(0.1, 0, 0.5), (0.3, 0, 0.56), (0.42, 0, 0.42)], 0.04, 'copper', parent=tank, sides=5)
    dc = G('charges', T, 3)                                     # L3+: depth-charge drums + iron knuckles
    for sd in (-1, 1):
        for dx in (0.0, -0.26):
            lathe([(0.1, -0.15), (0.13, -0.13), (0.13, -0.05), (0.14, -0.03), (0.14, 0.03), (0.13, 0.05), (0.13, 0.13), (0.1, 0.15)], 'iron', segs=8, parent=dc,
                  loc=(-0.42 + dx * 0.4, sd * (0.42 - dx * 0.5), 0.68 + dx * 0.3), rot=(PI / 2, 0, sd * 0.5))
        for i in range(3):
            spike(0.07, 0.2, 'steel', (0.2 + 0.2 * i, sd * 0.3, 1), segs=4, parent=dc, loc=(0.64 + 0.13 * i, sd * 0.78, 0.84))
        band(0.105, 0, 0.1, 'iron', t=0.03, segs=8, parent=dc, loc=(0.5, sd * 0.88, 0.53), rot=aim((0.16, -sd * 0.08, 0.12)))
    scope = G('scope', T, 4)                                    # L4+: periscope
    tube([(-0.3, 0.42, 0.68), (-0.3, 0.42, 1.78), (-0.16, 0.42, 1.9)], 0.05, 'brass', parent=scope, sides=6)
    along_x([(0.07, 0), (0.1, 0.03), (0.1, 0.16), (0.08, 0.18)], 'brass', segs=8, parent=scope, loc=(-0.18, 0.42, 1.9))
    sphere(0.075, 'crystal_ice', parent=scope, loc=(0.0, 0.42, 1.9), segs=6, rings=4)
    band(0.05, 0.95, 0.08, 'copper', t=0.02, segs=6, parent=scope, loc=(-0.3, 0.42, 0))
    kr = G('kraken', T, 5)                                      # L5: coral crown + pennant
    for a in (115, 150, 180, 210, 245, 80, 280):
        ca, sa = math.cos(rad(a)), math.sin(rad(a))
        spike(0.09, 0.46, 'bone', (ca * 0.5, sa * 0.5, 1), segs=5, parent=kr, loc=(ca * 0.44, sa * 0.66, 0.6))
        spike(0.05, 0.2, 'gold', (ca * 0.5, sa * 0.5, 1), segs=5, parent=kr, loc=(ca * (0.44 + 0.2), sa * (0.66 + 0.26), 1.0))
    pennant(kr, (-0.3, -0.42, 0.68), 2.7, 'cloth_red', length=0.7, drop=0.36, pole='brass', finial='gold')
    return finish(m, OUT_T)


def build_sap():
    """Sap Sprayer — a tree-sap still on a timber crib, with a pump lance that hoses slimes in glue (accent: amber).

    A log-cabin crib of crossed sleepers on four corner stones carries a turntable. On it stands a great glass
    demijohn of amber sap in a hooped stave cage; a copper riser feeds a brass lance from which a bead of sap
    always hangs. The tower is the only square-footed one in the Primary set, and its mass is one glowing amber jar.
      L1  demijohn, riser and a short lance.
      L2  "Splatter / Thick Sap": a copper filling hopper on the neck and a spare sap bucket on the crib.
      L3  "Hose Mode": a copper pressure vessel behind the jar and a long braced lance.
      L4  "Flood Sap": a second amber reservoir raised on an iron stand over the jar, twin lances.
      L5  "Eternal Amber": the reservoir crystallises into a crown of glowing amber, gold hoops, orbiting sap beads.
    """
    m = Model('sap'); B = m.base
    for i, (sx, sy) in enumerate(((1, 1), (1, -1), (-1, -1), (-1, 1))):
        box((0.38, 0.38, 0.24), 'stone' if i % 2 else 'stone_dark', bevel=0.04, parent=B, loc=(sx * 0.5, sy * 0.5, 0.12), rot=(0, 0, 0.06 * (i - 1.5)))
    for sd in (-1, 1):
        beam((-0.72, sd * 0.5, 0.31), (0.72, sd * 0.5, 0.31), 0.17, 'wood_dark', parent=B)
        beam((sd * 0.46, -0.7, 0.44), (sd * 0.46, 0.7, 0.44), 0.16, 'wood', parent=B)
    for i in range(3): box((0.76, 0.3, 0.07), 'wood_light' if i % 2 else 'wood', bevel=0.012, parent=B, loc=(0, -0.31 + i * 0.31, 0.47))
    rock(0.2, 'honey', seed=4, squash=0.25, parent=B, loc=(0.52, -0.5, 0.25))                                 # a spill that never quite dries
    bucket = G('bucket', B, 2, loc=(-0.54, -0.54, 0.24))
    lobed([(0.13, 0), (0.17, 0.26), (0.15, 0.26), (0.12, 0.05)], 'wood_light', lobes=8, depth=0.06, parent=bucket)
    lathe([(0.15, 0.22), (0, 0.23)], 'honey', segs=8, parent=bucket)
    tube(arc(0.16, 0, 180, 5, c=(0, 0, 0.24), plane='YZ'), 0.015, 'iron', parent=bucket, sides=4)

    T = m.make_turret(0.5)
    lathe([(0.5, 0.0), (0.53, 0.03), (0.53, 0.09), (0.45, 0.12)], 'wood_dark', segs=14, parent=T, name='turntable')
    JX = -0.12
    jar = [(0.3, 0.1), (0.52, 0.2), (0.6, 0.5), (0.54, 0.82), (0.32, 1.04), (0.2, 1.1)]
    lathe(jar, 'honey', segs=12, parent=T, loc=(JX, 0, 0), glow=0.7, name='demijohn')
    lathe([(0.2, 1.1), (0.25, 1.12), (0.25, 1.22), (0.19, 1.26)], 'wood_dark', segs=10, parent=T, loc=(JX, 0, 0), name='bung')
    cage = G('cage', T, loc=(JX, 0, 0))
    for i in range(6):
        a = (i + 0.5) / 6 * TAU; ca, sa = math.cos(a), math.sin(a)
        tube([(ca * (r + 0.03), sa * (r + 0.03), z) for r, z in ((0.34, 0.1), (0.54, 0.22), (0.62, 0.5), (0.56, 0.82), (0.36, 1.03))], 0.04, 'wood', parent=cage, sides=4)
    band(0.63, 0.44, 0.1, 'iron', t=0.03, segs=12, parent=cage); band(0.47, 0.88, 0.08, 'iron', t=0.03, segs=12, parent=cage)
    tube([(JX + 0.4, 0, 0.26), (0.5, 0, 0.26), (0.58, 0, 0.4), (0.58, 0, 0.84)], 0.055, 'copper', parent=T, sides=6)   # riser
    lathe([(0.08, 0), (0.11, 0.03), (0.11, 0.16), (0.08, 0.2)], 'copper', segs=8, parent=T, loc=(0.58, 0, 0.8))        # pump body

    def lance(name, lo, hi, L, ys=(0,), flare=0.11):
        g = grp(name, T, loc=(0.58, 0, 0.94), rot=(0, rad(-10), 0), lv_min=lo, lv_max=hi, recoil=0.1)
        for i, y in enumerate(ys):
            along_x([(0.085, -0.12), (0.1, -0.06), (0.1, 0.05), (0.055, 0.12), (0.05, L - 0.16), (flare, L - 0.03), (flare + 0.01, L), (flare * 0.6, L), (0.04, L - 0.12)], 'brass', segs=8, parent=g, loc=(0, y, 0), cap=False)
            sphere(flare * 0.85, 'honey', parent=g, loc=(L + flare * 0.5, y, -0.03), segs=7, rings=5, pulse=0.12, glow=1.0, name='bead')
            grp('muzzle' if i == 0 else 'muzzle2', g, loc=(L, y, 0))
        if len(ys) > 1: box((0.12, 0.5, 0.1), 'copper', bevel=0.015, parent=g, loc=(0, 0, 0))
        if L > 0.7:                                            # the long lance needs a prop
            for y in ys: tube([(L * 0.55, y, -0.03), (0.02, y, -0.36)], 0.022, 'iron', parent=g, sides=4)
        return g
    lance('lance_short', None, 2, 0.56)
    lance('lance_long', 3, 3, 0.86, flare=0.12)
    lance('lance_twin', 4, None, 0.86, ys=(-0.17, 0.17), flare=0.12)

    hop = G('hopper', T, 2, 3, loc=(JX, 0, 0))                  # L2–3: filling hopper
    lathe([(0.17, 1.24), (0.2, 1.3), (0.44, 1.56), (0.46, 1.6), (0.42, 1.6), (0.15, 1.32)], 'copper', segs=10, parent=hop, cap=False)
    lathe([(0.36, 1.52), (0, 1.53)], 'honey', segs=10, parent=hop)
    pv = G('pressure', T, 3, loc=(-0.68, 0, 0.08))              # L3+: pressure vessel with safety valve and feed pipe
    lathe([(0.2, 0), (0.24, 0.04), (0.24, 0.5), (0.2, 0.62), (0.1, 0.7), (0.05, 0.72), (0.05, 0.8), (0.09, 0.82), (0.09, 0.86), (0, 0.87)], 'copper', segs=10, parent=pv)
    band(0.24, 0.24, 0.07, 'brass', t=0.02, segs=10, parent=pv)
    tube([(0, 0.16, 0.56), (0.05, 0.4, 0.7), (0.3, 0.52, 0.62), (0.52, 0.5, 0.3)], 0.04, 'copper', parent=pv, sides=5)
    up = G('reservoir', T, 4, loc=(JX, 0, 0))                   # L4+: raised second reservoir on an iron stand
    for i in range(3):
        a = i / 3 * TAU + 0.5; ca, sa = math.cos(a), math.sin(a)
        tube([(ca * 0.5, sa * 0.5, 0.95), (ca * 0.4, sa * 0.4, 1.4), (ca * 0.36, sa * 0.36, 1.62)], 0.035, 'iron', parent=up, sides=4)
    band(0.36, 1.56, 0.09, 'iron', t=0.03, segs=12, parent=up)
    lathe([(0.1, 1.24), (0.1, 1.42), (0.34, 1.56), (0.44, 1.8), (0.38, 2.06), (0.2, 2.2), (0.14, 2.22)], 'honey', segs=10, parent=T, loc=(JX, 0, 0), lv_min=4, glow=0.7, name='reservoir_glass')
    lathe([(0.14, 2.22), (0.19, 2.24), (0.19, 2.32), (0.12, 2.36)], 'wood_dark', segs=8, parent=G('bung2', T, 4, 4, loc=(JX, 0, 0)))
    et = G('eternal', T, 5, loc=(JX, 0, 0))                     # L5: gold hoops; the sap crystallises
    band(0.64, 0.42, 0.14, 'gold', t=0.03, segs=12, parent=et); band(0.48, 0.86, 0.12, 'gold', t=0.03, segs=12, parent=et); band(0.37, 1.54, 0.13, 'gold', t=0.03, segs=12, parent=et)
    for i, (a, tilt, h, r) in enumerate(((0, 0, 0.72, 0.17), (0.5, 0.5, 0.5, 0.13), (2.6, 0.55, 0.52, 0.13), (4.4, 0.5, 0.46, 0.12), (1.6, 0.85, 0.36, 0.1), (3.5, 0.85, 0.38, 0.1))):
        crystal(r, h, 'crystal_amber', sides=5, parent=T, loc=(JX + math.cos(a) * 0.1 * (i > 0), math.sin(a) * 0.1 * (i > 0), 2.14), rot=(0, tilt, a), lv_min=5, glow=1.0, name='amber')
    beads = grp('beads', T, loc=(JX, 0, 1.86), lv_min=5, spin=1.6, bob=0.05)
    ring_of(4, 0.72, lambda i, a, x, y: sphere(0.09, 'honey', parent=beads, loc=(x, y, 0.08 * (i % 2)), segs=6, rings=4))
    return finish(m, OUT_T)


# ───────────────────────── ELEMENTAL: carved rune-stone and crystal ─────────────────────────
def rune_eye(parent, loc, face, w=0.2, h=0.07, material='glow_electric', **tags):
    """Glowing slot cut into a stone face (totem eyes, rune strips). face = outward normal 'x', '-x', 'y' or '-y'."""
    size = (0.04, w, h) if 'x' in face else (w, 0.04, h)
    return box(size, material, bevel=0, parent=parent, loc=loc, **tags)


def build_frost():
    """Frost Fern — a fern of living ice rooted in a hexagonal rune-stone trough (accent: pale ice blue).

    It never aims: the crystal heart at the centre of the rosette beats, and each beat sends a freezing pulse along
    the fronds. From above it is a six-pointed ice rosette — the only star-shaped plan in the set.
      L1  six arching fronds round a small heart crystal.
      L2  "Chill Air / Wider Chill": a second, taller whorl of snow-white fronds; snow settles on the trough.
      L3  "Ice Shards": the heart grows; six jagged shards break through at the corners of the trough.
      L4  "Glacial Spire": the heart becomes a tall spire ringed by three hovering splinters.
      L5  "Absolute Zero / Winter Monarch": a turning snowflake halo and a crown of shards above the spire.
    """
    m = Model('frost'); B = m.base
    prism(6, 0.92, 0.2, 'stone_dark', r_top=0.88, bevel=0.03, parent=B)
    prism(6, 0.8, 0.22, 'stone', r_top=0.72, bevel=0.04, parent=B, loc=(0, 0, 0.2), rot=(0, 0, TAU / 12))
    lathe([(0.6, 0.4), (0.3, 0.46), (0, 0.47)], 'snow', segs=6, parent=B)
    for i in range(6):
        a = i / 6 * TAU + TAU / 12
        rune_eye(B, (math.cos(a) * 0.9 * 0.87, math.sin(a) * 0.9 * 0.87, 0.1), 'x', w=0.3, h=0.06, material='crystal_ice').rotation_euler = (0, 0, a)

    def frond(parent, a, pts, ws, material, cup=0.14):
        ribbon(rz(pts, a), ws, material, thick=0.06, cup=cup, parent=parent)
        ribbon(rz([pts[0], pts[1], pts[2]], a), 0.05, 'crystal_ice', thick=0.07, parent=parent)             # mid-rib
    low = G('fronds', B)
    for i in range(6): frond(low, i / 6 * TAU, [(0.1, 0, 0.42), (0.42, 0, 0.98), (0.8, 0, 1.2), (1.14, 0, 0.92)], [0.14, 0.4, 0.36, 0.0], 'ice')
    high = G('fronds_high', B, 2)
    for i in range(6): frond(high, (i + 0.5) / 6 * TAU, [(0.06, 0, 0.5), (0.26, 0, 1.2), (0.52, 0, 1.72), (0.8, 0, 1.78)], [0.12, 0.32, 0.28, 0.0], 'snow')
    for i in range(6):
        a = (i + 0.5) / 6 * TAU; rock(0.16, 'snow', seed=i, squash=0.4, parent=high, loc=(math.cos(a) * 0.76, math.sin(a) * 0.76, 0.42))
    crystal(0.2, 1.2, 'crystal_ice', sides=6, parent=B, loc=(0, 0, 0.44), lv_max=2, glow=1.0, pulse=0.05, name='heart')
    crystal(0.28, 1.9, 'crystal_ice', sides=6, parent=B, loc=(0, 0, 0.44), lv_min=3, lv_max=3, glow=1.0, pulse=0.04, name='heart_big')
    sh = G('shards', B, 3)
    for i in range(6):
        a = i / 6 * TAU + TAU / 12; ca, sa = math.cos(a), math.sin(a)
        crystal(0.15, 0.8, 'ice', sides=5, parent=sh, loc=(ca * 0.78, sa * 0.78, 0.2), rot=aim((ca * 0.45, sa * 0.45, 1)))
        crystal(0.09, 0.46, 'snow', sides=4, parent=sh, loc=(math.cos(a + 0.3) * 0.84, math.sin(a + 0.3) * 0.84, 0.2), rot=aim((ca * 0.7, sa * 0.7, 1)))
    crystal(0.32, 2.5, 'crystal_ice', sides=6, parent=B, loc=(0, 0, 0.44), lv_min=4, glow=1.0, pulse=0.03, waist=0.22, name='spire')
    spl = grp('splinters', B, loc=(0, 0, 1.9), lv_min=4, spin=0.6, bob=0.06)
    ring_of(3, 0.56, lambda i, a, x, y: crystal(0.1, 0.62, 'ice', sides=4, parent=spl, loc=(x, y, 0)))
    halo = grp('snowflake', B, loc=(0, 0, 2.62), lv_min=5, spin=-0.9)
    for i in range(6):
        a = i / 6 * TAU
        ribbon(rz([(0.38, 0, 0), (0.75, 0, 0), (1.05, 0, 0)], a), [0.1, 0.16, 0.0], 'snow', thick=0.05, parent=halo)
        for sd in (-1, 1): ribbon(rz([(0.66, 0, 0), (0.86, sd * 0.2, 0)], a), [0.08, 0.0], 'snow', thick=0.04, parent=halo)
    torus(0.38, 0.035, 'crystal_ice', parent=halo, segs=12, tube=4)
    crown = grp('crown', B, loc=(0, 0, 3.12), lv_min=5, spin=1.4, bob=0.05)
    ring_of(5, 0.3, lambda i, a, x, y: crystal(0.08, 0.42, 'crystal_ice', sides=4, parent=crown, loc=(x, y, 0), rot=aim((x * 0.5, y * 0.5, 1))))
    grp('muzzle', B, loc=(0, 0, 1.3))
    return finish(m, OUT_T)


def build_ember():
    """Ember Shrine — a fire altar: a bronze brazier on a square, stepped rune-stone plinth (accent: fire orange).

    The brazier turns on its stone pedestal to pitch fireballs from its pouring lip. Square plan, dark stone, one
    bright fire — it reads as a lit hearth from above.
      L1  brazier of coals with a single tongue of flame.
      L2  "Hotter Coals": a three-tongued blaze; two rune obelisks at the back corners channel heat into the altar.
      L3  "Dragon Breath": a bronze dragon head is fitted over the pouring lip — the fireballs leave its jaws.
      L4  "Inferno Shrine": four obelisks, each carrying its own flame; the blaze doubles in height.
      L5  "Phoenix Altar": golden phoenix wings unfold from the brazier and a white-hot heart rides the flames.
    """
    m = Model('ember'); B = m.base
    box((1.62, 1.62, 0.2), 'stone_dark', bevel=0.04, parent=B, loc=(0, 0, 0.1))
    box((1.3, 1.3, 0.2), 'stone', bevel=0.04, parent=B, loc=(0, 0, 0.3))
    for a in range(4):
        ca, sa = round(math.cos(a * PI / 2)), round(math.sin(a * PI / 2))
        rune_eye(B, (ca * 0.65, sa * 0.65, 0.3), 'x' if ca else 'y', w=0.5, h=0.06, material='glow_fire')
    prism(8, 0.36, 0.5, 'stone_dark', r_top=0.28, bevel=0.03, parent=B, loc=(0, 0, 0.4))

    def obelisk(parent, x, y, h, fire):
        box((0.3, 0.3, h), 'stone_dark', bevel=0.035, taper=0.7, parent=parent, loc=(x, y, 0.4 + h / 2))
        rune_eye(parent, (x, y - 0.13, 0.4 + h * 0.5), 'y', w=0.07, h=h * 0.5, material='glow_fire')
        if fire:
            lathe([(0.1, 0), (0.17, 0.05), (0.17, 0.1), (0.1, 0.12)], 'bronze', segs=6, parent=parent, loc=(x, y, 0.4 + h))
            flame(0.11, 0.36, 'glow_fire', segs=5, parent=parent, loc=(x, y, 0.5 + h))
    ob2 = G('obelisks', B, 2, 3)
    for sx in (-1, 1): obelisk(ob2, sx * 0.64, 0.64, 0.9, False)
    ob4 = G('obelisks4', B, 4)
    for sx in (-1, 1):
        for sy in (-1, 1): obelisk(ob4, sx * 0.64, sy * 0.64, 1.3 if sy > 0 else 0.8, True)

    T = m.make_turret(0.9)
    lobed([(0.2, 0), (0.3, 0.04), (0.56, 0.28), (0.62, 0.42), (0.56, 0.44), (0.4, 0.26), (0, 0.22)], 'bronze', lobes=8, depth=0.08, sub=2, parent=T, name='brazier')
    plate([(-0.16, 0), (0.16, 0), (0.07, 0.3), (-0.07, 0.3)], 0.06, 'bronze', parent=T, loc=(0.5, 0, 0.38), rot=(0, rad(-20), -PI / 2))    # pouring lip
    band(0.3, 0.02, 0.07, 'gold', t=0.03, segs=8, parent=T)
    for i, (x, y, r) in enumerate(((0, 0, 0.2), (0.24, 0.1, 0.15), (-0.2, 0.18, 0.15), (-0.12, -0.24, 0.16), (0.2, -0.2, 0.13))):
        rock(r, 'glow_fire' if i % 2 == 0 else 'basalt', seed=i + 3, squash=0.6, parent=T, loc=(x, y, 0.36))
    flame(0.22, 0.9, 'crystal_amber', parent=T, loc=(0, 0, 0.38), lean=(-0.12, 0), lv_max=1, glow=0.8, pulse=0.07, name='flame1')
    f2 = grp('blaze', T, loc=(0, 0, 0.38), lv_min=2, lv_max=3, pulse=0.06)
    flame(0.26, 1.15, 'crystal_amber', parent=f2, lean=(-0.14, 0), glow=0.8)
    flame(0.16, 0.7, 'glow_fire', parent=f2, loc=(0.2, 0.14, 0), lean=(0.05, 0.1), glow=0.8)
    flame(0.16, 0.76, 'glow_fire', parent=f2, loc=(-0.1, -0.22, 0), lean=(-0.1, -0.08), glow=0.8)
    f4 = grp('inferno', T, loc=(0, 0, 0.38), lv_min=4, pulse=0.05)
    flame(0.34, 1.7, 'crystal_amber', parent=f4, lean=(-0.2, 0), glow=0.8)
    flame(0.2, 1.1, 'glow_fire', parent=f4, loc=(0.22, 0.16, 0), lean=(0.06, 0.12), glow=0.8)
    flame(0.2, 1.16, 'glow_fire', parent=f4, loc=(-0.14, -0.24, 0), lean=(-0.12, -0.1), glow=0.8)
    flame(0.17, 0.9, 'crystal_amber', parent=f4, loc=(-0.26, 0.14, 0), lean=(-0.16, 0.1), glow=0.8)
    dr = grp('dragon', T, loc=(0.6, 0, 0.42), rot=(0, rad(-12), 0), lv_min=3, recoil=0.12)       # L3+: dragon-head spout
    box((0.5, 0.36, 0.2), 'bronze', bevel=0.04, taper=0.8, parent=dr, loc=(0.2, 0, 0.14))        # skull + upper jaw
    box((0.3, 0.26, 0.14), 'bronze', bevel=0.03, taper=0.8, parent=dr, loc=(0.52, 0, 0.11))      # snout
    box((0.5, 0.26, 0.08), 'bronze', bevel=0.02, parent=dr, loc=(0.32, 0, -0.08), rot=(0, rad(14), 0))   # lower jaw, open
    for sd in (-1, 1):
        tube([(0.02, sd * 0.14, 0.22), (-0.16, sd * 0.22, 0.4), (-0.3, sd * 0.2, 0.62)], 0.055, 'gold', parent=dr, sides=5, r_end=0.015)   # horns
        sphere(0.05, 'glow_ember', parent=dr, loc=(0.24, sd * 0.17, 0.2), segs=5, rings=3)
        for x in (0.42, 0.56): spike(0.03, 0.09, 'bone', (0, 0, -1), segs=4, parent=dr, loc=(x, sd * 0.09, 0.05))
    sphere(0.11, 'glow_fire', parent=dr, loc=(0.4, 0, 0.0), segs=6, rings=4, glow=1.0, pulse=0.15, name='fireball')
    ph = G('phoenix', T, 5)                                      # L5: the phoenix itself rises behind the fire — two whole wings, neck and head
    wing = [(0, 0), (0.3, -0.12), (0.42, 0.1), (0.62, 0.0), (0.72, 0.28), (0.92, 0.22), (0.98, 0.55), (1.16, 0.56), (1.14, 0.9), (1.3, 1.45), (0.8, 1.05), (0.35, 0.72), (0.02, 0.4)]
    for sd in (-1, 1):                                           # one plate per wing with scalloped primaries, so it reads as a wing and not as loose feathers
        # the wing plane holds "sideways" and "towards the tip" (almost straight up: from the high camera a wing that reaches towards the viewer looks like it droops)
        e1 = Vector((-0.25, sd, 0)).normalized(); tip = Vector((-0.25, sd * 0.3, 1.0)).normalized(); e2 = (tip - e1 * tip.dot(e1)).normalized()
        phi = math.atan2(tip.dot(e2), tip.dot(e1)) - math.atan2(1.45, 1.3)                       # the outline's own tip sits 48 degrees off its x axis
        S = e1 * math.cos(phi) + e2 * math.sin(phi); U = e2 * math.cos(phi) - e1 * math.sin(phi); N = S.cross(U)
        rot = Matrix((S, U, N)).transposed().to_euler(); root = Vector((-0.28, sd * 0.4, 0.5))
        plate([(x * 1.2, y * 1.2) for x, y in wing], 0.06, 'gold', parent=ph, loc=root, rot=rot, name='wing')
        plate([(x * 0.74 + 0.06, y * 0.74 + 0.14) for x, y in wing], 0.05, 'glow_ember', parent=ph, loc=root + N * sd * 0.05, rot=rot, name='coverts')   # burning inner feathers
    tube([(-0.48, 0, 0.2), (-0.64, 0, 0.9), (-0.48, 0, 1.6), (-0.2, 0, 2.02)], 0.14, 'gold', parent=ph, sides=6, r_end=0.09, name='neck')
    ellipsoid(0.24, 0.17, 0.18, 'gold', segs=8, rings=5, parent=ph, loc=(-0.06, 0, 2.1))
    spike(0.09, 0.34, 'bronze', (1, 0, -0.35), segs=4, parent=ph, loc=(0.12, 0, 2.08))                                  # beak
    for i, (dx, dz, h) in enumerate(((-0.5, 1, 0.5), (-0.9, 0.7, 0.42), (-1, 0.25, 0.34))):
        spike(0.08, h, 'glow_fire', (dx, 0, dz), segs=4, parent=ph, loc=(-0.14 - 0.06 * i, 0, 2.2 - 0.05 * i))          # crest of flame
    for sd in (-1, 1): sphere(0.05, 'glow_holy', parent=ph, loc=(0.02, sd * 0.14, 2.16), segs=5, rings=3)
    sphere(0.2, 'glow_holy', parent=T, loc=(-0.06, 0, 1.3), segs=8, rings=6, lv_min=5, glow=1.0, bob=0.08, pulse=0.1, name='heart')
    grp('muzzle', T, loc=(0.9, 0, 0.5))
    return finish(m, OUT_T)


def build_tesla():
    """Tesla Totem — a carved storm totem wound with copper, crowned by a discharge horn (accent: electric yellow).

    Stacked rune-stone heads with glowing eye-slots form the mast; a copper coil climbs it to a brass terminal.
    Only the terminal turns: its forked horn points at the slime the first arc will hit. Tall and narrow, with a
    cross-bar of wings from L3 — a cross from above.
      L1  two-head totem, coil, ball terminal with a horn.
      L2  "Higher Voltage": a capacitor ring under the terminal and four earthing stakes round the foot.
      L3  "Ball Lightning / Arc Network": copper thunderbird wings spread across the totem.
      L4  "Thunder Totem": a second, wider ring and a lightning rod doubling the height of the terminal.
      L5  "Storm Sovereign": tilted rings orbit a blazing storm core above the rod.
    """
    m = Model('tesla'); B = m.base
    stone_ring(0.78, 8, 'stone_dark', h=0.22, depth=0.3, parent=B, seed=8, alt='stone')
    lathe([(0.66, 0), (0.66, 0.2), (0.5, 0.3), (0.44, 0.32)], 'stone', segs=8, parent=B)
    for i, (w, h, mt) in enumerate(((0.74, 0.56, 'stone_dark'), (0.62, 0.52, 'stone'))):
        z = 0.3 + (0 if i == 0 else 0.56)
        box((w, w, h), mt, bevel=0.05, taper=0.86, parent=B, loc=(0, 0, z + h / 2))
        box((w * 0.5, w + 0.06, 0.1), mt, bevel=0.02, parent=B, loc=(0, 0, z + h * 0.34))          # brow / beak ridge
        box((w + 0.06, w * 0.5, 0.1), mt, bevel=0.02, parent=B, loc=(0, 0, z + h * 0.34))
        for sd in (-1, 1):
            for face, (fx, fy) in (('y', (0, -1)), ('x', (1, 0)), ('y', (0, 1)), ('x', (-1, 0))):
                d = w * 0.47
                loc = (fx * d + (sd * w * 0.2 if fy else 0), fy * d + (sd * w * 0.2 if fx else 0), z + h * 0.66)
                rune_eye(B, loc, face, w=w * 0.22, h=0.1)
    lathe([(0.26, 1.38), (0.2, 1.42), (0.17, 1.74), (0.24, 1.78)], 'stone_dark', segs=8, parent=B, name='neck')
    tube(helix(0.25, 1.4, 1.76, 3.5, per=8), 0.04, 'copper', parent=B, sides=4)
    tube(helix(0.5, 0.36, 1.38, 1.5, per=8, R1=0.3), 0.035, 'copper', parent=B, sides=4)
    st = G('stakes', B, 2)
    for i in range(4):
        a = i / 4 * TAU + TAU / 8; x, y = math.cos(a) * 0.8, math.sin(a) * 0.8
        tube([(x, y, 0.1), (x, y, 0.75)], 0.035, 'iron', parent=st, sides=5)
        lathe([(0.05, 0), (0.09, 0.04), (0.09, 0.1), (0.05, 0.14)], 'crystal_amber', segs=6, parent=st, loc=(x, y, 0.62))
        sphere(0.06, 'brass', parent=st, loc=(x, y, 0.8), segs=6, rings=4)
    wings = G('wings', B, 3)
    for sd in (-1, 1):
        for k, (ez, L) in enumerate(((0.5, 1.05), (0.2, 1.0), (-0.12, 0.84))):
            ribbon([(sd * 0.28, 0, 1.12), (sd * (0.3 + L * 0.55), 0, 1.16 + ez * 0.6), (sd * (0.3 + L), 0, 1.1 + ez)], [0.26, 0.3, 0.0], 'copper', thick=0.05, side=(0, 0.25, 1), parent=wings)
        sphere(0.07, 'glow_electric', parent=wings, loc=(sd * 1.32, 0, 1.62), segs=6, rings=4)
    box((0.7, 0.16, 0.2), 'copper', bevel=0.03, parent=wings, loc=(0, 0, 1.12))

    T = m.make_turret(1.78)
    lathe([(0.2, 0), (0.26, 0.03), (0.26, 0.08), (0.12, 0.14), (0.1, 0.3)], 'brass', segs=10, parent=T)
    sphere(0.24, 'brass', parent=T, loc=(0, 0, 0.44), segs=10, rings=7, name='terminal')
    horn = grp('horn', T, loc=(0.16, 0, 0.44), recoil=0.08)
    for sd in (-1, 1): tube([(0, sd * 0.08, 0), (0.3, sd * 0.2, 0.04), (0.56, sd * 0.1, 0.0)], 0.04, 'copper', parent=horn, sides=5, r_end=0.02)
    sphere(0.07, 'glow_electric', parent=horn, loc=(0.56, 0, 0), segs=6, rings=4, glow=1.0, pulse=0.2, name='spark')
    grp('muzzle', T, loc=(0.74, 0, 0.44))
    torus(0.4, 0.075, 'brass', parent=T, loc=(0, 0, 0.2), segs=14, tube=6, lv_min=2, name='ring1')
    r4 = G('thunder', T, 4)
    torus(0.56, 0.085, 'copper', parent=r4, loc=(0, 0, 0.02), segs=16, tube=6)
    for i in range(4):
        a = i / 4 * TAU + TAU / 8; tube([(math.cos(a) * 0.16, math.sin(a) * 0.16, 0.06), (math.cos(a) * 0.5, math.sin(a) * 0.5, 0.03)], 0.03, 'brass', parent=r4, sides=4)
    tube([(0, 0, 0.6), (0, 0, 1.24)], 0.045, 'iron', parent=r4, sides=6, r_end=0.02)
    for z, r in ((0.8, 0.14), (0.98, 0.1)): lathe([(0.03, 0), (r, 0.02), (r, 0.05), (0.03, 0.08)], 'crystal_amber', segs=8, parent=r4, loc=(0, 0, z))
    sphere(0.16, 'glow_electric', parent=T, loc=(0, 0, 1.42), segs=8, rings=6, lv_min=5, glow=1.0, pulse=0.12, name='storm_core')
    for i, (tilt, sp) in enumerate(((0.5, 1.6), (-0.6, -1.2))):
        holder = grp('orbit%d' % i, T, loc=(0, 0, 1.42), rot=(tilt, 0, i * 1.2), lv_min=5)
        torus(0.42 + 0.1 * i, 0.035, 'gold', parent=holder, segs=16, tube=4, spin=sp, name='ring')
    return finish(m, OUT_T)


def build_prism():
    """Prism Lens — a light-engine: a charged crystal behind a train of brass-ringed lenses (accent: violet).

    A hexagonal marble pedestal carries a brass yoke. The source crystal glows at the back of the yoke; its light
    is gathered through lenses set along the aiming rail and leaves as one piercing line. From above: a row of
    rings pointing at the target, like a telescope laid open.
      L1  source crystal and a single objective lens.
      L2  "Polished Lens": a larger gold-rimmed objective and two side crystals feeding the source.
      L3  "Twin Lens / Sunbeam": the rail extends to carry a second, forward lens.
      L4  "Solar Lance / Lens Array": a third condenser lens and a tall collector crystal over the source.
      L5  "Heliostat / Aurora Engine": a great prism hovers above inside two turning gold rings.
    """
    m = Model('prism'); B = m.base
    prism(6, 0.9, 0.18, 'stone', r_top=0.86, bevel=0.03, parent=B)
    prism(6, 0.7, 0.22, 'marble', r_top=0.62, bevel=0.04, parent=B, loc=(0, 0, 0.18))
    lobed([(0.4, 0.4), (0.3, 0.46), (0.26, 0.74), (0.36, 0.8)], 'marble', lobes=6, depth=0.12, parent=B, name='column')
    band(0.36, 0.78, 0.07, 'gold', t=0.03, segs=6, parent=B)
    for i in range(6):
        a = i / 6 * TAU; crystal(0.07, 0.24, 'crystal_arcane', sides=4, parent=B, loc=(math.cos(a) * 0.74, math.sin(a) * 0.74, 0.36))

    T = m.make_turret(0.85)
    lathe([(0.36, 0), (0.38, 0.03), (0.38, 0.08), (0.2, 0.12)], 'brass', segs=10, parent=T)
    beam((-0.5, 0, 0.14), (0.52, 0, 0.14), 0.12, 'brass', h=0.07, parent=T)                       # aiming rail

    def lens(parent, x, R, rim='brass'):
        """Lens in a rim on a post standing on the rail."""
        along_x([(R, -0.035), (R + 0.06, -0.02), (R + 0.06, 0.02), (R, 0.035)], rim, segs=14, parent=parent, loc=(x, 0, 0.3 + R), cap=False)
        along_x([(0, -0.05), (R * 0.7, -0.035), (R, 0), (R * 0.7, 0.035), (0, 0.05)], 'glass', segs=12, parent=parent, loc=(x, 0, 0.3 + R))
        box((0.07, 0.1, 0.28), rim, bevel=0.012, parent=parent, loc=(x, 0, 0.26))
    lens(G('lens1', T, None, 1), 0.36, 0.3)
    lens(G('lens1_big', T, 2), 0.36, 0.4, rim='gold')
    crystal(0.2, 0.86, 'crystal_arcane', sides=6, parent=T, loc=(-0.3, 0, 0.14), lv_max=3, glow=1.0, pulse=0.05, name='source')
    side = G('feeders', T, 2)
    for sd in (-1, 1): crystal(0.11, 0.5, 'crystal_rose', sides=5, parent=side, loc=(-0.36, sd * 0.24, 0.12), rot=(sd * -0.5, 0, 0))
    ext = G('rail_ext', T, 3)
    beam((0.5, 0, 0.14), (1.02, 0, 0.14), 0.1, 'brass', h=0.06, parent=ext)
    tube([(0.3, 0, 0.1), (0.9, 0, 0.14)], 0.025, 'iron', parent=ext, sides=4)
    lens(ext, 0.92, 0.26)
    l4 = G('condenser', T, 4)
    lens(l4, 0.0, 0.3, rim='gold')
    crystal(0.26, 1.5, 'crystal_arcane', sides=6, parent=T, loc=(-0.36, 0, 0.14), lv_min=4, glow=1.0, pulse=0.04, waist=0.25, name='collector')
    for sd in (-1, 1): tube([(-0.36, sd * 0.1, 0.2), (-0.36, sd * 0.34, 0.7), (-0.36, sd * 0.22, 1.1)], 0.03, 'gold', parent=l4, sides=4)
    hov = grp('heliostat', T, loc=(0.1, 0, 2.1), lv_min=5, bob=0.07)
    crystal(0.3, 0.9, 'crystal_arcane', sides=3, parent=hov, loc=(0, 0, -0.45), waist=0.5, glow=1.0, spin=1.2, name='great_prism')
    for i, (tilt, sp) in enumerate(((0.45, 1.0), (-0.7, -0.8))):
        torus(0.56 + 0.1 * i, 0.035, 'gold', parent=grp('gimbal%d' % i, hov, rot=(tilt, 0.2 * i, 0)), segs=18, tube=4, spin=sp, name='ring')
    grp('muzzle', T, loc=(0.6, 0, 0.66)); grp('muzzle', G('mz3', T, 3), loc=(1.1, 0, 0.56))
    return finish(m, OUT_T)


def build_tide():
    """Tidecaller — a stone tide-font whose great conch horn calls up waves that shove slimes back (accent: deep sea blue).

    A round basin of sea water stands on a carved foot. A conch as big as a barrel rests on a coral cradle in the
    basin and swings towards the road; behind it the water is always heaped into a curling wave about to break.
      L1  basin, conch, a small standing wave.
      L2  "Big Waves": the wave rears to twice the height with a foam crest; two water spouts flank the conch.
      L3  "Undertow / Twin Waves": twin side-curls rise beside the main wave; an outer ring of sea-worn stones.
      L4  "Riptide": a sea-steel trident is planted behind the conch and a second, smaller conch joins the call.
      L5  "Tsunami Lord / Ocean Heart": a glowing pearl rides the trident inside a turning ring of water.
    """
    m = Model('tide'); B = m.base
    lobed([(0.6, 0), (0.5, 0.12), (0.56, 0.2), (0.9, 0.4), (0.94, 0.52), (0.84, 0.52), (0.8, 0.42)], 'stone_light', lobes=10, depth=0.06, parent=B, name='basin')
    lathe([(0.82, 0.46), (0, 0.47)], 'shell_blue', segs=14, parent=B, name='water')
    torus(0.74, 0.03, 'snow', parent=B, loc=(0, 0, 0.475), segs=14, tube=4)
    st = G('sea_stones', B, 3)
    for i in range(7):
        a = i / 7 * TAU + 0.2; rock(0.17, 'stone_dark' if i % 2 else 'stone', seed=i + 30, squash=0.6, parent=st, loc=(math.cos(a) * 0.92, math.sin(a) * 0.92, 0.08))

    T = m.make_turret(0.47)
    for a, r, h in ((0.5, 0.3, 0.34), (2.4, 0.3, 0.3), (4.2, 0.32, 0.3)):                       # coral cradle
        tube([(math.cos(a) * r, math.sin(a) * r, 0), (math.cos(a) * r * 0.7, math.sin(a) * r * 0.7, h * 0.6), (math.cos(a) * r * 1.1, math.sin(a) * r * 0.5, h)], 0.06, 'shell_red', parent=T, sides=5, r_end=0.03)

    def conch(parent, loc, k, pitch=-16):
        g = grp('conch', parent, loc=loc, rot=(0, rad(pitch), 0))
        lobed([(0.02, -0.62), (0.1, -0.48), (0.22, -0.3), (0.34, -0.06), (0.36, 0.14), (0.3, 0.34), (0.4, 0.5), (0.47, 0.56), (0.3, 0.5), (0.2, 0.2)], 'sandstone', lobes=7, depth=0.14, twist=1.8,
              parent=g, rot=(0, PI / 2, 0)).scale = (k, k, k)
        torus(0.45 * k, 0.045 * k, 'gold', parent=g, loc=(0.54 * k, 0, 0), rot=(0, PI / 2, 0), segs=12, tube=5)      # banded mouth: it is an instrument
        along_x([(0.3 * k, 0.49 * k), (0.2 * k, 0.24 * k), (0, 0.2 * k)], 'petal_pink', segs=10, parent=g)
        for i, z in enumerate((-0.28, -0.08, 0.12)): 
            spike(0.05 * k, 0.16 * k, 'bone', (0, 0.3, 1), segs=4, parent=g, loc=(z * k, 0, (0.28 + 0.05 * i) * k))
        return g
    c1 = conch(T, (0.22, 0, 0.6), 1.15); tag(c1, recoil=0.1)
    grp('muzzle', T, loc=(0.95, 0, 0.82))

    def curl(parent, x0, y, H, W, a=0.0):
        """Standing wave: rises from the basin behind the conch and curls forward over it, foam at the lip."""
        pts = [(x0, y, 0), (x0 - 0.06 * H, y, H * 0.5), (x0 + 0.08 * H, y, H * 0.86), (x0 + 0.32 * H, y, H), (x0 + 0.5 * H, y, H * 0.84)]
        if a: pts = rz(pts, a)
        ribbon(pts, [W, W * 0.94, W * 0.8, W * 0.6, W * 0.3], 'shell_blue', thick=0.12, side=(-math.sin(a), math.cos(a), 0), cup=-0.08, parent=parent)
        ribbon(pts[3:], [W * 0.66, W * 0.36], 'snow', thick=0.18, side=(-math.sin(a), math.cos(a), 0), parent=parent)
    curl(G('wave1', T, None, 1), -0.6, 0, 1.15, 0.5)
    w2 = G('wave2', T, 2); curl(w2, -0.64, 0, 1.75, 0.62)
    for sd in (-1, 1):
        flame(0.1, 0.6, 'ice', segs=5, parent=w2, loc=(0.34, sd * 0.56, 0), lean=(0.1, sd * 0.1))
    w3 = G('side_waves', T, 3)
    for sd in (-1, 1): curl(w3, -0.56, 0, 1.2, 0.4, a=sd * 1.3)
    tr = G('trident', T, 4)
    tube([(-0.62, 0, 0), (-0.62, 0, 2.1)], 0.045, 'steel', parent=tr, sides=6)
    tube([(-0.62, -0.3, 2.62), (-0.62, -0.3, 2.2), (-0.62, 0, 2.08), (-0.62, 0.3, 2.2), (-0.62, 0.3, 2.62)], 0.04, 'steel', parent=tr, sides=5)
    for y, h in ((-0.3, 2.6), (0, 2.5), (0.3, 2.6)): spike(0.07, 0.3, 'silver', parent=tr, loc=(-0.62, y, h), segs=4)
    tube([(-0.62, 0, 2.08), (-0.62, 0, 2.5)], 0.04, 'steel', parent=tr, sides=5)
    band(0.045, 1.9, 0.12, 'gold', t=0.03, segs=6, parent=tr, loc=(-0.62, 0, 0))
    c2 = conch(T, (0.2, 0.5, 0.4), 0.55, pitch=-24); tag(c2, lv_min=4, recoil=0.08)
    sphere(0.2, 'glow_plasma', parent=T, loc=(-0.62, 0, 3.08), segs=8, rings=6, lv_min=5, glow=1.0, bob=0.06, pulse=0.1, name='ocean_heart')
    ring = grp('water_ring', T, loc=(-0.62, 0, 3.08), rot=(0.3, 0, 0), lv_min=5)
    wr = grp('wr', ring, spin=1.5)
    torus(0.5, 0.06, 'shell_blue', parent=wr, segs=16, tube=5)
    ring_of(4, 0.5, lambda i, a, x, y: sphere(0.09, 'snow', parent=wr, loc=(x, y, 0), segs=5, rings=3))
    return finish(m, OUT_T)


# ───────────────────────── FUSIONS (only ever shown at levels 3–5) ─────────────────────────
def build_steam():
    """Steam Geyser (Frost Fern + Ember Shrine) — a rune-stone vent where the shrine's fire boils the fern's meltwater.

    It does not aim; it scalds and chills everything around it. A fluted stone cone stands on the Frost Fern's hexagonal
    trough: fire-runes glow round its foot, ice fronds still ring it, and a copper collar caps the throat from which
    a column of steam billows. Pale steam-white is the accent, with both parents' colours kept low.
      L3  vent, three ice fronds and three coal braziers alternating round the trough, a standing plume.
      L4  three copper relief pipes with whistles; the plume doubles.
      L5  a turning crown of alternating ice shards and flames around a towering plume.
    """
    m = Model('steam'); B = m.base
    prism(6, 0.94, 0.2, 'stone_dark', r_top=0.9, bevel=0.03, parent=B)
    prism(6, 0.82, 0.2, 'stone', r_top=0.76, bevel=0.04, parent=B, loc=(0, 0, 0.2), rot=(0, 0, TAU / 12))
    lobed([(0.66, 0.4), (0.5, 0.7), (0.4, 1.2), (0.36, 1.5), (0.42, 1.56), (0.3, 1.56), (0.26, 1.3)], 'stone_light', lobes=6, depth=0.14, parent=B, name='cone')
    band(0.36, 1.46, 0.14, 'copper', t=0.05, segs=12, parent=B)
    for i in range(6):
        a = i / 6 * TAU; ca, sa = math.cos(a), math.sin(a)
        rune_eye(B, (ca * 0.5, sa * 0.5, 0.74), 'x', w=0.16, h=0.3, material='glow_fire').rotation_euler = (0, -0.3, a)
        if i % 2 == 0:
            ribbon(rz([(0.5, 0, 0.4), (0.8, 0, 0.86), (1.06, 0, 1.0), (1.26, 0, 0.8)], a), [0.14, 0.36, 0.3, 0.0], 'ice', thick=0.06, cup=0.14, parent=B)
        else:
            lobed([(0.1, 0), (0.2, 0.1), (0.24, 0.2), (0.2, 0.2), (0, 0.14)], 'bronze', lobes=6, depth=0.08, parent=B, loc=(ca * 0.72, sa * 0.72, 0.4))
            flame(0.13, 0.44, 'crystal_amber', segs=5, parent=B, loc=(ca * 0.72, sa * 0.72, 0.56))

    def puff(parent, z, r, sd): rock(r, 'snow', seed=sd, squash=0.85, jitter=0.12, subdiv=2, parent=parent, loc=(0.08 * math.sin(sd), 0.08 * math.cos(sd), z))
    p3 = grp('plume', B, loc=(0, 0, 1.6), pulse=0.06, bob=0.04); puff(p3, 0.1, 0.34, 1); puff(p3, 0.5, 0.42, 2); puff(p3, 0.95, 0.3, 3)
    p4 = grp('plume_high', B, loc=(0, 0, 2.7), lv_min=4, pulse=0.07, bob=0.06, bob_speed=1.1); puff(p4, 0.1, 0.4, 4); puff(p4, 0.5, 0.26, 5)
    pipes = G('pipes', B, 4)
    for i in range(3):
        a = (i + 0.5) / 3 * TAU; ca, sa = math.cos(a), math.sin(a)
        tube([(ca * 0.42, sa * 0.42, 1.0), (ca * 0.74, sa * 0.74, 1.1), (ca * 0.8, sa * 0.8, 1.5), (ca * 0.8, sa * 0.8, 2.0)], 0.07, 'copper', parent=pipes, sides=6)
        lathe([(0.07, 0), (0.13, 0.05), (0.13, 0.16), (0.09, 0.2)], 'brass', segs=8, parent=pipes, loc=(ca * 0.8, sa * 0.8, 1.96))
        rock(0.15, 'snow', seed=i + 9, subdiv=1, parent=pipes, loc=(ca * 0.8, sa * 0.8, 2.3))
    crown = grp('crown', B, loc=(0, 0, 2.5), lv_min=5, spin=0.9)
    for i in range(6):
        a = i / 6 * TAU; x, y = math.cos(a) * 0.95, math.sin(a) * 0.95
        if i % 2: crystal(0.11, 0.6, 'crystal_ice', sides=5, parent=crown, loc=(x, y, -0.2))
        else: flame(0.13, 0.56, 'glow_fire', segs=5, parent=crown, loc=(x, y, -0.2))
    p5 = grp('plume_top', B, loc=(0, 0, 3.3), lv_min=5, pulse=0.08, bob=0.07); puff(p5, 0.0, 0.3, 6); puff(p5, 0.3, 0.18, 7)
    grp('muzzle', B, loc=(0, 0, 1.6))
    return finish(m, OUT_F)


def build_stormlens():
    """Stormlens (Tesla Totem + Prism Lens) — the totem's lightning focused through the prism's lens train.

    The carved totem head and its copper coil remain as the mast; on top turns a gold ring-lens flanked by twin
    discharge horns, with a storm-charged crystal behind it. The bolt is gathered through the lens and then chains.
      L3  totem, coil, one great lens between two horns, charged crystal.
      L4  a second forward lens on an extended rail and copper thunderbird wings on the mast.
      L5  a storm core in turning gold rings above the lens.
    """
    m = Model('stormlens'); B = m.base
    prism(6, 0.92, 0.2, 'stone_dark', r_top=0.88, bevel=0.03, parent=B)
    prism(6, 0.72, 0.16, 'marble', r_top=0.66, bevel=0.03, parent=B, loc=(0, 0, 0.2))
    for i, (w, h, mt) in enumerate(((0.78, 0.6, 'stone_dark'), (0.64, 0.54, 'stone'))):
        z = 0.36 + (0 if i == 0 else 0.6)
        box((w, w, h), mt, bevel=0.05, taper=0.86, parent=B, loc=(0, 0, z + h / 2))
        for sd in (-1, 1):
            rune_eye(B, (sd * w * 0.2, -w * 0.47, z + h * 0.64), 'y', w=w * 0.22, h=0.1)
            rune_eye(B, (w * 0.47 * sd, sd * w * 0.2, z + h * 0.64), 'x', w=w * 0.22, h=0.1); rune_eye(B, (w * 0.47 * sd, -sd * w * 0.2, z + h * 0.64), 'x', w=w * 0.22, h=0.1)
    tube(helix(0.52, 0.42, 1.5, 2.0, per=8, R1=0.34), 0.04, 'copper', parent=B, sides=4)
    for i in range(6):
        a = i / 6 * TAU; crystal(0.08, 0.3, 'crystal_arcane', sides=4, parent=B, loc=(math.cos(a) * 0.78, math.sin(a) * 0.78, 0.2))
    wings = G('wings', B, 4)
    for sd in (-1, 1):
        for ez, L in ((0.5, 1.0), (0.2, 0.96), (-0.1, 0.8)):
            ribbon([(sd * 0.3, 0, 1.2), (sd * (0.3 + L * 0.55), 0, 1.24 + ez * 0.6), (sd * (0.3 + L), 0, 1.2 + ez)], [0.26, 0.3, 0.0], 'copper', thick=0.05, side=(0, 0.25, 1), parent=wings)

    T = m.make_turret(1.5)
    lathe([(0.3, 0), (0.36, 0.03), (0.36, 0.1), (0.2, 0.14)], 'brass', segs=10, parent=T)
    beam((-0.5, 0, 0.16), (0.5, 0, 0.16), 0.14, 'brass', h=0.08, parent=T)

    def lens(parent, x, R):
        along_x([(R, -0.04), (R + 0.07, -0.025), (R + 0.07, 0.025), (R, 0.04)], 'gold', segs=14, parent=parent, loc=(x, 0, 0.3 + R), cap=False)
        along_x([(0, -0.06), (R * 0.7, -0.04), (R, 0), (R * 0.7, 0.04), (0, 0.06)], 'glass', segs=12, parent=parent, loc=(x, 0, 0.3 + R))
        box((0.08, 0.12, 0.26), 'brass', bevel=0.012, parent=parent, loc=(x, 0, 0.25))
    lens(T, 0.3, 0.44)
    crystal(0.22, 1.0, 'crystal_arcane', sides=6, parent=T, loc=(-0.36, 0, 0.16), glow=1.0, pulse=0.05, name='source')
    horns = grp('horns', T, loc=(0.3, 0, 0.74), recoil=0.08)
    for sd in (-1, 1):
        tube([(-0.3, sd * 0.3, -0.5), (-0.1, sd * 0.62, -0.1), (0.3, sd * 0.56, 0.0), (0.56, sd * 0.3, 0.0)], 0.05, 'copper', parent=horns, sides=5, r_end=0.025)
        sphere(0.08, 'glow_electric', parent=horns, loc=(0.56, sd * 0.3, 0), segs=6, rings=4, glow=1.0, pulse=0.2, name='spark')
    grp('muzzle', T, loc=(0.7, 0, 0.74))
    ext = G('rail_ext', T, 4)
    beam((0.5, 0, 0.16), (1.0, 0, 0.16), 0.1, 'brass', h=0.06, parent=ext); lens(ext, 0.92, 0.28)
    torus(0.5, 0.07, 'copper', parent=ext, loc=(-0.36, 0, 0.3), segs=14, tube=5)
    sphere(0.17, 'glow_electric', parent=T, loc=(0, 0, 1.9), segs=8, rings=6, lv_min=5, glow=1.0, pulse=0.12, bob=0.05, name='storm_core')
    for i, (tilt, sp) in enumerate(((0.5, 1.6), (-0.6, -1.2))):
        torus(0.44 + 0.1 * i, 0.035, 'gold', parent=grp('orbit%d' % i, T, loc=(0, 0, 1.9), rot=(tilt, 0, i * 1.2), lv_min=5), segs=16, tube=4, spin=sp, name='ring')
    return finish(m, OUT_F)


def build_siege():
    """Siege Titan (Cannon Crab + Mortar Mole) — a titan crab carrying a stone gun-tower on its shell.

    The crab is half as big again as the Cannon Crab and wears earth-brown siege gear: on its shell stands a round
    masonry keep with a timber hoarding, and out of the keep rise heavy iron mortars pitched high for plunging fire.
      L3  keep with two mortars (the fusion always fires a pair).
      L4  an iron-plated shell rim, spiked claws and a crenellated parapet with a banner.
      L5  a third, great mortar on the centre line, gilded bands and a tall command mast.
    """
    m = Model('siege'); B = m.base
    rock(0.95, 'dirt', seed=14, squash=0.42, jitter=0.1, subdiv=2, parent=B, loc=(0, 0, 0.1))
    for a, r, sz, sd in ((0.5, 0.84, 0.3, 1), (2.0, 0.86, 0.28, 2), (3.5, 0.82, 0.32, 3), (5.0, 0.86, 0.28, 4)):
        rock(sz, 'stone_dark' if sd % 2 else 'stone', seed=sd + 40, squash=0.7, parent=B, loc=(math.cos(a) * r, math.sin(a) * r, sz * 0.4))
    T = m.make_turret(0.42)
    ellipsoid(0.52, 0.76, 0.18, 'bone', segs=10, rings=5, parent=T, loc=(0, 0, 0.32))
    ellipsoid(0.6, 0.86, 0.34, 'shell_red', segs=12, rings=6, parent=T, loc=(0, 0, 0.46), name='carapace')
    for sd in (-1, 1):
        tube([(0.46, sd * 0.18, 0.56), (0.58, sd * 0.22, 0.8), (0.6, sd * 0.22, 0.96)], 0.045, 'shell_red', parent=T, sides=5)
        sphere(0.09, 'obsidian', parent=T, loc=(0.61, sd * 0.22, 1.0), segs=7, rings=5)
        tube([(0.26, sd * 0.68, 0.42), (0.5, sd * 0.98, 0.56), (0.66, sd * 0.9, 0.7)], 0.12, 'shell_red', parent=T, sides=6)
        ellipsoid(0.3, 0.22, 0.25, 'shell_red', segs=8, rings=5, parent=T, loc=(0.8, sd * 0.84, 0.76), rot=(0, rad(-12), -sd * 0.25))
        spike(0.12, 0.42, 'bone', (1, -sd * 0.2, 0.3), segs=5, parent=T, loc=(0.9, sd * 0.8, 0.84))
        spike(0.09, 0.34, 'bone', (1, -sd * 0.12, -0.12), segs=5, parent=T, loc=(0.92, sd * 0.8, 0.66))
        for k, x0 in enumerate((0.02, -0.22, -0.44)):
            tube([(x0, sd * 0.68, 0.4), (x0 - 0.06 * k, sd * 0.98, 0.58), (x0 - 0.1 * k, sd * 0.94, 0.0)], 0.075, 'shell_red', parent=T, sides=5, r_end=0.03)
    # the keep
    lobed([(0.5, 0.66), (0.46, 0.76), (0.44, 1.3), (0.5, 1.36)], 'sandstone', lobes=8, depth=0.05, parent=T, loc=(-0.08, 0, 0), name='keep')
    for i in range(8):
        a = i / 8 * TAU
        box((0.2, 0.16, 0.14), 'stone_dark', bevel=0.02, parent=T, loc=(-0.08 + math.cos(a) * 0.46, math.sin(a) * 0.46, 0.9 + 0.2 * (i % 2)), rot=(0, 0, a))
    lathe([(0.5, 1.34), (0.58, 1.38), (0.58, 1.48), (0.5, 1.5), (0.42, 1.44), (0, 1.42)], 'wood_dark', segs=12, parent=T, loc=(-0.08, 0, 0), name='hoarding')
    for sd in (-1, 1): tube([(-0.08, sd * 0.5, 1.0), (-0.08, sd * 0.84, 0.7), (-0.08, sd * 0.88, 0.5)], 0.04, 'leather', parent=T, sides=4)

    def mortar(name, y, L, R, lo, hi=None, trim='brass'):
        g = grp(name, T, loc=(-0.08, y, 1.46), rot=(0, rad(-62), 0), lv_min=lo, lv_max=hi, recoil=0.14)
        along_x([(0, -L * 0.3), (R * 1.1, -L * 0.3), (R * 1.4, -L * 0.2), (R * 1.4, 0), (R * 1.1, L * 0.1), (R, L * 0.6), (R * 1.25, L * 0.63), (R * 1.3, L * 0.7), (R * 0.9, L * 0.7), (R * 0.8, L * 0.4)], 'dark_steel', segs=12, parent=g, cap=False)
        along_x([(R * 1.12, 0), (R * 1.4, 0.02), (R * 1.4, 0.09), (R * 1.12, 0.11)], trim, segs=12, parent=g, loc=(L * 0.3, 0, 0), cap=False)
        sphere(R * 0.7, 'glow_ember', parent=g, loc=(L * 0.6, 0, 0), segs=6, rings=4, glow=1.0, name='charge')
        grp('muzzle', g, loc=(L * 0.72, 0, 0))
    mortar('mortar_l', -0.24, 0.9, 0.17, 3); mortar('mortar_r', 0.24, 0.9, 0.17, 3)
    a4 = G('armour', T, 4)
    for i in range(7):
        a = rad(-75 + i * 25); box((0.14, 0.3, 0.16), 'iron', bevel=0.02, parent=a4, loc=(math.cos(a) * 0.58, math.sin(a) * 0.84, 0.5), rot=(0, 0, a))
    for i in range(8):
        a = (i + 0.5) / 8 * TAU; box((0.16, 0.2, 0.16), 'stone_light', bevel=0.025, parent=a4, loc=(-0.08 + math.cos(a) * 0.54, math.sin(a) * 0.54, 1.57), rot=(0, 0, a))
    for sd in (-1, 1):
        for i in range(3): spike(0.07, 0.2, 'steel', (0.2 * i, sd * 0.3, 1), segs=4, parent=a4, loc=(0.68 + 0.13 * i, sd * 0.86, 0.96))
    pennant(a4, (-0.56, 0, 1.4), 2.7, 'cloth_red', length=0.6, drop=0.32)
    mortar('mortar_great', 0.0, 1.3, 0.24, 5, trim='gold')
    a5 = G('command', T, 5)
    tube([(-0.56, 0, 2.7), (-0.56, 0, 3.2)], 0.022, 'wood_dark', parent=a5, sides=5)
    lathe([(0.03, 0), (0.2, 0.04), (0.2, 0.1), (0.03, 0.14)], 'wood', segs=8, parent=a5, loc=(-0.56, 0, 2.86))       # crow's nest
    crystal(0.08, 0.26, 'crystal_amber', sides=5, parent=a5, loc=(-0.56, 0, 3.18))
    band(0.5, 1.28, 0.1, 'gold', t=0.03, segs=12, parent=a5, loc=(-0.08, 0, 0))
    return finish(m, OUT_F)


BUILDERS = {
    'pebble': build_pebble, 'thorn': build_thorn, 'beetle': build_beetle, 'crab': build_crab, 'sap': build_sap,
    'frost': build_frost, 'ember': build_ember, 'tesla': build_tesla, 'prism': build_prism, 'tide': build_tide,
    'steam': build_steam, 'stormlens': build_stormlens, 'siege': build_siege,
}

if __name__ == '__main__':
    ids = [a for a in sys.argv[1:] if not a.startswith('-')] or list(BUILDERS)
    unknown = [i for i in ids if i not in BUILDERS]
    if unknown: sys.exit(f'unknown model id(s): {unknown}; known: {list(BUILDERS)}')
    for i in ids: BUILDERS[i]()
