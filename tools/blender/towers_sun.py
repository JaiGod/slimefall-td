"""
towers_sun.py — the Sun God Temple (`suntemple`, siege category, one Mark path; docs/V21_PLAN.md).

    python3 tools/blender/towers_sun.py
    node tools/optimize-models.mjs towers/suntemple.glb && node tools/gen-manifest.mjs
    node tools/shot.mjs "tools/preview.html?id=suntemple" /tmp/visuals/suntemple.png --size 1600x560

Art direction. A stepped solar temple in the line of the Mesoamerican platform temples (Teotihuacan, Chichén Itzá)
and the Egyptian sun cult (obelisks, the gilded disc): dressed sandstone terraces climbed by one axial stair, a
small sanctuary on the summit, and the god himself shown as a gilded sun disc raised above it. Limestone trims
every arris and stair; gold marks what is sacred (the disc, obelisk caps, the roof crest); the one emissive colour
is the sun's amber fire — on the disc face (tagged `glow`, it follows `t.heat` while the temple fires) and on the
altar where offerings burn. The plan is a square — the siege family's sixth plan after octagon, star fort,
hexagon, round hearth and triangle — so it can be told apart from straight above.

Orientation: the stair and the altar face −Y, which is the camera's side (south) in the game, so the player looks
up the stair at the altar fire and the disc. The temple does not aim (it has no turret); the disc carries the
`muzzle` the solar beam leaves from.

  L1  Shrine of the Dawn — three terraces, the stair, a plain cella, the altar with a small fire, a modest disc
      on a gilt mast over the roof
  L2  two obelisks flank the foot of the stair; the cella gains a stepped roof crest; the disc grows and puts out
      twelve rays
  L3  a portico of two columns before the cella; the disc is raised on a sun gate (two pylons and a lintel) and a
      bronze brazier burns on each back corner of the summit
  L4  four obelisks with gilded pyramidia; gold binds the edge of every terrace; the gate gives way to a stepped sun
      throne on the cella roof, and the disc, larger, sits on it on the temple's axis inside a turning gold halo
  L5  the god descends: the throne gains a fourth, gold course and the great disc blazes on it inside two
      counter-turning crowns of long rays; the friezes are sheathed in gold and a sun-mask is set in the altar's face

Budget: ≤ 6,000 triangles with every level's parts counted, ≤ 30 mesh nodes after export.
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import sfkit
from sfkit import *
from towers_siege import fuse, band, fang, stats

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'www', 'assets', 'models', 'towers')
PI = math.pi
rad = math.radians

# terrace heights and half-widths (square plan; corners stay inside the 1.0 m footprint radius)
T1, T2, T3 = 0.30, 0.56, 0.78          # tops of the three terraces
W1, W2, W3 = 0.68, 0.54, 0.42          # half-widths
FRONT = -1                              # stair side: −Y faces the game camera
TILT = rad(52)                          # the disc leans back 38° from upright: it faces the sun's path, and from the game
                                        # camera (56° up) and the 2D view (60°) it reads as a nearly round disc


def terrace(parent, friezes, hw, z0, z1, mat='sandstone'):
    """One battered terrace: a slightly tapered block with a projecting frieze under its walkway — red-ochre
    stucco, as the Mesoamerican temples were painted, and sheathed in gold once the god has come (L5)."""
    h = z1 - z0
    box((hw * 2, hw * 2, h), mat, bevel=0.02, parent=parent, loc=(0, 0, z0 + h / 2), taper=0.96)
    for f, m_ in zip(friezes, ('clay', 'gold')):
        box((hw * 2 * 0.975 + 0.03, hw * 2 * 0.975 + 0.03, 0.07), m_, bevel=0.01, parent=f, loc=(0, 0, z1 - 0.075))


def stair(parent):
    """The axial stair: ten risers from the ground to the summit, between sloping balustrades (alfardas)
    capped in limestone. Steps are cut into the terraces, so only the treads that stand proud are modelled."""
    g = grp('stair', parent)
    n, y0, y1, w = 10, FRONT * (W1 + 0.2), FRONT * (W3 - 0.02), 0.34
    for i in range(n):                                       # each step is a block from the ground to its tread, buried in the terraces behind
        z = T3 * (i + 1) / n; yf = y0 + (y1 - y0) * i / n
        box((w, abs(y1 - yf), z), 'sandstone' if i % 2 else 'stone_light', bevel=0, parent=g, loc=(0, (yf + y1) / 2, z / 2))
    for s in (-1, 1):                                        # balustrades: a sloped ramp on each side of the flight
        beam((s * (w / 2 + 0.05), y0 + FRONT * -0.02, 0.06), (s * (w / 2 + 0.05), y1, T3 + 0.06), 0.1, 'sandstone', h=0.14, bevel=0.015, parent=g)
        beam((s * (w / 2 + 0.05), y0 + FRONT * -0.02, 0.14), (s * (w / 2 + 0.05), y1, T3 + 0.14), 0.11, 'clay', h=0.03, bevel=0.008, parent=g)
    return g


def obelisk(parent, x, y, h, cap_mat, **tags):
    """Monolithic obelisk on a two-step socle: a tapered square shaft and a pyramidion (gilded from L4)."""
    g = parent; x0 = (x, y)
    def at(dz): return (x0[0], x0[1], dz)
    box((0.26, 0.26, 0.1), 'stone_light', bevel=0.012, parent=g, loc=at(0.05))
    prism(4, 0.13, h, 'sandstone', r_top=0.085, bevel=0.01, parent=g, loc=at(0.1), rot=(0, 0, PI / 4))
    prism(4, 0.088, 0.15, cap_mat, r_top=0.0, bevel=0, parent=g, loc=at(0.1 + h), rot=(0, 0, PI / 4))
    return g


def sun_disc(parent, r, z, y, rays=0, ray_len=0.0, name='disc', **tags):
    """The god's disc, standing upright and facing the camera: a gold rim round an amber face that glows with
    the temple's heat, and (optionally) a fixed crown of straight rays cut from gold sheet."""
    g = grp(name, parent, loc=(0, y, z), rot=(TILT, 0, 0), **tags)          # local Z points out of the disc: south and up, at the camera
    parts = [lathe([(r * 0.86, -0.03), (r, -0.02), (r * 1.04, 0.0), (r, 0.03), (r * 0.86, 0.04)], 'gold', segs=20, parent=g),
             lathe([(0.0, 0.05), (r * 0.5, 0.045), (r * 0.86, 0.03)], 'glow_ember', segs=20, parent=g, cap=False),
             lathe([(0.0, -0.035), (r * 0.9, -0.03)], 'gold', segs=12, parent=g, cap=False)]
    for i in range(rays):
        a = i / rays * TAU + PI / rays; w = 0.12 if i % 2 else 0.07; L = ray_len * (1.0 if i % 2 else 0.7)
        parts.append(plate([(math.cos(a - w) * r * 0.98, math.sin(a - w) * r * 0.98), (math.cos(a) * (r + L), math.sin(a) * (r + L)), (math.cos(a + w) * r * 0.98, math.sin(a + w) * r * 0.98)],
                           0.02, 'gold', bevel=0, parent=g))
    # one mesh: `glow` only brightens the emissive face, so the gold may share the node
    return g, fuse(parts, name + '_mesh', glow=1.0)


def crown(parent, r0, r1, n, z, y, spin, name, **tags):
    """A free-turning crown of long, tapering rays round the disc (the corona). Spins about the disc's own axis."""
    holder = grp(name + '_axis', parent, loc=(0, y, z), rot=(TILT, 0, 0), **tags)
    c = grp(name, holder, spin=spin)
    rays = []
    for i in range(n):
        a = i / n * TAU; w = 0.05 if i % 2 else 0.035; L = r1 if i % 2 else r0 + (r1 - r0) * 0.6
        rays.append(plate([(math.cos(a - w) * r0, math.sin(a - w) * r0), (math.cos(a) * L, math.sin(a) * L), (math.cos(a + w) * r0, math.sin(a + w) * r0)], 0.018, 'gold', bevel=0, parent=c))
    fuse(rays, name + '_rays')
    return c


def build_suntemple():
    """Sun God Temple — the stepped solar temple that consumes offerings (see module docstring for every level)."""
    m = Model('suntemple'); B = m.base
    # ── the platform: three dressed terraces on a footing course ──
    box((W1 * 2 + 0.06, W1 * 2 + 0.06, 0.06), 'stone_dark', bevel=0.015, parent=B, loc=(0, 0, 0.03))
    fr = (grp('frieze', B, lv_max=4), grp('frieze_gold', B, lv_min=5))
    terrace(B, fr, W1, 0.0, T1); terrace(B, fr, W2, T1, T2); terrace(B, fr, W3, T2, T3)
    stair(B)
    gilt = grp('gilt_edges', B, lv_min=4)                    # L4+: gold binding on every terrace arris
    for hw, z in ((W1, T1), (W2, T2), (W3, T3)):
        for s in (-1, 1):
            box((hw * 2 + 0.05, 0.03, 0.03), 'gold', bevel=0, parent=gilt, loc=(0, s * (hw + 0.02), z + 0.02))
            box((0.03, hw * 2 + 0.05, 0.03), 'gold', bevel=0, parent=gilt, loc=(s * (hw + 0.02), 0, z + 0.02))

    # ── the sanctuary (cella) on the summit, set back so the altar has room before it ──
    S = grp('sanctuary', B, loc=(0, 0.1, T3))
    box((0.5, 0.42, 0.46), 'clay', bevel=0.02, parent=S, loc=(0, 0, 0.23), taper=0.94)                 # cella walls in red-ochre stucco
    box((0.2, 0.04, 0.3), 'basalt', bevel=0.008, parent=S, loc=(0, -0.205, 0.16))                    # dark doorway
    box((0.28, 0.06, 0.05), 'stone_light', bevel=0.01, parent=S, loc=(0, -0.21, 0.33))                 # lintel
    box((0.58, 0.5, 0.07), 'stone_light', bevel=0.015, parent=S, loc=(0, 0, 0.495))                    # roof slab
    for lo, hi, mat_ in ((2, 3, 'sandstone'),):                                          # L2+: stepped roof comb (solid gold at L5)
        crest = grp('crest', S, loc=(0, 0.06, 0.53), lv_min=lo, lv_max=hi)
        for i, (w, h) in enumerate(((0.44, 0.1), (0.32, 0.1), (0.2, 0.1))): box((w, 0.12, h), mat_, bevel=0.012, parent=crest, loc=(0, 0, 0.05 + i * h))
    portico = grp('portico', S, lv_min=3)                                                                # L3+: two columns before the door
    for s in (-1, 1):
        lathe([(0.055, 0.0), (0.05, 0.03), (0.042, 0.06), (0.038, 0.38), (0.05, 0.41), (0.058, 0.44)], 'stone_light', segs=8, parent=portico, loc=(s * 0.16, -0.3, 0))
        box((0.13, 0.13, 0.03), 'gold', bevel=0.006, parent=portico, loc=(s * 0.16, -0.3, 0.455))
    box((0.46, 0.14, 0.06), 'sandstone', bevel=0.012, parent=portico, loc=(0, -0.28, 0.5))

    # ── the altar: a slab on a socle at the head of the stair, a bronze fire bowl on it ──
    A = grp('altar', B, loc=(0, FRONT * 0.26, T3))
    box((0.36, 0.2, 0.08), 'stone_light', bevel=0.012, parent=A, loc=(0, 0, 0.04))
    box((0.3, 0.16, 0.12), 'sandstone', bevel=0.012, parent=A, loc=(0, 0, 0.14), taper=1.08)
    box((0.4, 0.24, 0.04), 'stone_light', bevel=0.01, parent=A, loc=(0, 0, 0.22))                     # the offering slab
    lathe([(0.0, 0.24), (0.07, 0.245), (0.11, 0.28), (0.12, 0.31), (0.1, 0.305)], 'bronze', segs=12, parent=A, name='bowl')
    flame = grp('flame', A, loc=(0, 0, 0.3), pulse=0.12)
    coals = lambda: lathe([(0.0, 0.0), (0.095, 0.0)], 'glow_fire', segs=12, parent=flame, cap=False)
    fuse([coals(), crystal(0.055, 0.24, 'glow_ember', sides=5, parent=flame),
          crystal(0.035, 0.16, 'glow_fire', sides=5, parent=flame, loc=(0.04, 0.0, 0.0), rot=(0, 0.25, 0))], 'flame_small', glow=1.0, lv_max=2)
    fuse([coals(), crystal(0.08, 0.36, 'glow_ember', sides=6, parent=flame),
          crystal(0.05, 0.24, 'glow_fire', sides=5, parent=flame, loc=(0.06, 0.0, 0.0), rot=(0, 0.3, 0)),
          crystal(0.05, 0.22, 'glow_fire', sides=5, parent=flame, loc=(-0.06, 0.02, 0.0), rot=(0, -0.3, 0))], 'flame_big', glow=1.0, lv_min=3)
    mask = grp('sunmask', A, loc=(0, -0.085, 0.14), rot=(PI / 2, 0, 0), lv_min=5)                    # L5: gold sun-mask in the altar face
    lathe([(0.0, 0.03), (0.05, 0.025), (0.065, 0.0)], 'gold', segs=12, parent=mask)
    for i in range(8): a = i * TAU / 8; plate([(math.cos(a - 0.3) * 0.06, math.sin(a - 0.3) * 0.06), (math.cos(a) * 0.1, math.sin(a) * 0.1), (math.cos(a + 0.3) * 0.06, math.sin(a + 0.3) * 0.06)], 0.015, 'gold', bevel=0, parent=mask)

    # ── obelisks: two at the foot of the stair (L2+), two more at the back corners (L4+) ──
    o23 = grp('obelisks_23', B, lv_min=2, lv_max=3); o45 = grp('obelisks_45', B, lv_min=4)
    for s in (-1, 1):
        obelisk(o23, s * 0.4, FRONT * 0.8, 0.95, 'sandstone')
        obelisk(o45, s * 0.4, FRONT * 0.8, 1.05, 'gold')
        obelisk(o45, s * 0.6, -FRONT * 0.6, 1.2, 'gold')

    # ── braziers on the back corners of the summit (L3+) ──
    br = grp('braziers', B, loc=(0, 0, T3), lv_min=3); fires = []
    for s in (-1, 1):
        lathe([(0.05, 0.0), (0.03, 0.08), (0.03, 0.2), (0.08, 0.26), (0.1, 0.3), (0.085, 0.3)], 'bronze', segs=8, parent=br, loc=(s * 0.3, -FRONT * 0.3, 0))
        fires.append(crystal(0.06, 0.2, 'glow_ember', sides=5, parent=br, loc=(s * 0.3, -FRONT * 0.3, 0.27)))
    fuse(fires, 'brazier_fire', glow=0.8)

    # ── the god: the disc, its mount, its rays, per level ──
    # L1–2: a gilt mast standing on the roof; L3+: the sun gate (two pylons and a lintel) carries a larger disc higher
    # heights per level (summit at T3 = 0.78): L1 ≈ 2.1 m, L2 ≈ 2.6, L3 ≈ 2.95, L4 ≈ 3.3, L5 ≈ 3.8
    # L1–2: the disc stands in a forked stone stele on the roof; L3+: a sun gate (two pylons and a lintel) carries it higher
    for lv, r_, zc in ((1, 0.24, 0.53 + 0.33), (2, 0.3, 0.53 + 0.61)):
        st = grp('stele%d' % lv, S, lv_min=lv, lv_max=lv)
        box((0.2, 0.14, 0.1), 'sandstone', bevel=0.012, parent=st, loc=(0, -0.02, 0.58))
        for sx in (-1, 1): beam((sx * 0.06, -0.02, 0.62), (sx * (r_ + 0.04), -0.02, zc), 0.07, 'sandstone', bevel=0.01, parent=st)
    for lv, ph, lint in ((3, 1.95, 'stone_light'),):
        gate = grp('sungate%d' % lv, B, loc=(0, 0.17, T3), lv_min=lv, lv_max=lv)
        for s in (-1, 1):                                    # battered pylons, a red-ochre capital band under the lintel
            box((0.27, 0.27, ph), 'sandstone', bevel=0.02, parent=gate, loc=(s * 0.42, 0, ph / 2), taper=0.84)
            box((0.25, 0.25, 0.09), 'gold' if lv == 5 else 'clay', bevel=0.012, parent=gate, loc=(s * 0.42, 0, ph - 0.06))
        box((1.08, 0.22, 0.12), lint, bevel=0.015, parent=gate, loc=(0, 0, ph + 0.04))
        box((0.2, 0.06, 0.06), 'gold', bevel=0.01, parent=gate, loc=(0, -0.09, ph + 0.03))                 # keystone plaque
    # L4+: the gate gives way to a sun throne — a stepped stone pedestal rising from the cella roof on the temple's axis —
    # so the disc crowns the temple as its largest, central element (gold capstone at L5)
    for lv, steps in ((4, 3), (5, 4)):
        th = grp('throne%d' % lv, S, lv_min=lv, lv_max=lv)
        for i in range(steps):
            w = 0.5 - 0.07 * i; mat_ = 'gold' if (lv == 5 and i == steps - 1) else ('clay' if i % 2 else 'sandstone')
            box((w, w * 0.8, 0.35), mat_, bevel=0.015, parent=th, loc=(0, 0, 0.53 + 0.175 + i * 0.35), taper=0.9)
    zs = {1: T3 + 0.1 + 0.53 + 0.33, 2: T3 + 0.1 + 0.53 + 0.61, 3: T3 + 1.55, 4: T3 + 0.53 + 1.05 + 0.33, 5: T3 + 0.53 + 1.4 + 0.38}
    sun_disc(B, 0.24, zs[1], 0.06, lv_max=1, name='disc1')
    sun_disc(B, 0.3, zs[2], 0.06, rays=12, ray_len=0.13, lv_min=2, lv_max=2, name='disc2')
    sun_disc(B, 0.34, zs[3], 0.06, rays=12, ray_len=0.15, lv_min=3, lv_max=3, name='disc3')
    sun_disc(B, 0.38, zs[4], 0.08, rays=16, ray_len=0.17, lv_min=4, lv_max=4, name='disc4')
    sun_disc(B, 0.44, zs[5], 0.08, lv_min=5, name='disc5')
    halo = grp('halo_axis', B, loc=(0, 0.12, zs[4]), rot=(TILT, 0, 0), lv_min=4, lv_max=4)
    torus(0.56, 0.022, 'gold', parent=grp('halo', halo, spin=0.5), segs=24, tube=4)
    crown(B, 0.48, 0.72, 16, zs[5], 0.1, 0.35, 'corona', lv_min=5)
    crown(B, 0.5, 0.62, 12, zs[5], 0.13, -0.55, 'corona2', lv_min=5)
    # the solar beam leaves from the disc's face (exactly one muzzle per level)
    for lv in range(1, 6): grp('muzzle', B, loc=(0, -0.05, zs[lv]), lv_min=lv, lv_max=lv)

    m.export(OUT); return stats('suntemple')


BUILDERS = {'suntemple': build_suntemple}

if __name__ == '__main__':
    ids = [a for a in sys.argv[1:] if a in BUILDERS] or list(BUILDERS)
    for i in ids: BUILDERS[i]()
