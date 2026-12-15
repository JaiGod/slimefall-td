"""
towers_watcher.py — the Watcher Spire (`watcher`, summoner) and the Watcher it calls (`summons/watcher.glb`).

    python3 tools/blender/towers_watcher.py                 # both
    python3 tools/blender/towers_watcher.py watcher eye     # or one of them
    node tools/optimize-models.mjs towers/watcher.glb summons/watcher.glb && node tools/gen-manifest.mjs
    node tools/shot.mjs "tools/preview.html?id=watcher&levels=1,2,3,4,5,6" /tmp/art/watcher.png --size 1800x560

ART DIRECTION
The spire is an observatory-shrine: a drum of polished obsidian on a basalt footing, bound in brass, with standing
stones round it like the sighting stones of a megalithic observatory. On a column in the middle stands the *rift
lens* — an almond-shaped brass frame holding a membrane of nothing (void black). The lens is an eye that has not
opened yet: at L1 a hair-thin line of aquamarine light, at L2 a slit, from L3 an open eye with an iris that looks
at you. Brass armillary hoops (the observatory's instruments) turn round it from L3; obsidian horns rise round it
from L4; at L5 a halo of carved plates — the same plates the Watcher wears — turns behind it. The single working
colour is the gaze's aquamarine (`glow_gaze`), shared by the Watcher, its beam and every effect of the tower.

  L1  Sighting Shrine — drum, three sighting stones, the closed lens on a short column
  L2  the lens grows and opens a slit; the stones are raised and capped in brass; a second obsidian course
  L3  the eye opens (iris and pupil); an armillary hoop turns round the lens; aquamarine lamps on the stones
  L4  obsidian horns curve up round the lens; three carved plates orbit it in its own plane
  L5  the full rift: the largest lens, two counter-turning hoops, a halo of eight plates behind, an obsidian finial
  L6  Paragon — the Eye Ascendant: the horns are sheathed in gold, a gold crown of rays stands over the lens, the
      halo is gilded and doubled, and four gilded sighting stones ring the shrine

THE WATCHER (summons/watcher.glb) — an original cosmic sentinel, part creature, part construct: a great eye of
glossy obsidian whose iris is aquamarine light round a black pupil, held in a gold bezel; armoured brow plates
above and below make the almond of the eye; a halo of carved obsidian plates edged in gold turns round the eye's
axis; two gyroscope hoops hung with rune tablets turn round the whole body; tendrils of light trail beneath it.
Nodes the renderer drives (render3d/towers/summons.js):
    rig_eye     the eye, its brows and halo: yawed and pitched to track the target (looks along +X)
    rig_pupil   the pupil: scaled by the charge (it contracts to a point before the gaze fires)
    iris        glow mesh (flares with the charge)        halo / hoop_a / hoop_b / tendrils   idle spin
    muzzle      on the pupil, where the gaze beam leaves
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import sfkit
from sfkit import *
from towers_siege import fuse, band, fang, stats

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'www', 'assets', 'models')
OUT = os.path.join(ROOT, 'towers')
PI = math.pi
UPRIGHT = (PI / 2, 0, 0)            # plate() lies in XY; this stands it up in the XZ plane, facing −Y (the camera)


def almond(w, h, n=20):
    """Outline of a lens (vesica) of half-width w and half-height h, pointed at top and bottom, in the XY plane
    (y up), counter-clockwise."""
    pts = []
    for i in range(n):
        a = i / n * TAU; s = math.sin(a)
        pts.append((-w * s * abs(s) ** 0.35, h * math.cos(a)))
    return pts


def lens(parent, w, h, z, opening, name, **tags):
    """The rift lens: brass frame round a void membrane. opening 0 = a hair-line of light, 0.35 = a slit,
    1 = an open eye with iris and pupil. Faces −Y (the camera). Returns the group and the glow mesh."""
    g = grp(name, parent, loc=(0, 0, z), **tags)
    ring = [(x, 0.0, y) for x, y in almond(w + 0.04, h + 0.055, 16)]
    tube(ring, 0.05, 'brass', sides=6, closed=True, parent=g)                                           # the frame
    plate(almond(w, h, 16), 0.04, 'void_black', bevel=0, parent=g, rot=UPRIGHT)                        # the membrane: nothing
    for s in (-1, 1):                                                                                  # tip clasps top and bottom
        prism(6, 0.06, 0.1, 'brass', r_top=0.035, bevel=0.01, parent=g, loc=(0, -0.03, s * (h + 0.05)), rot=(0 if s > 0 else PI, 0, 0))
    lit = []
    if opening < 1:
        lit.append(plate(almond(max(0.012, w * opening), h * (0.72 + 0.2 * opening), 16), 0.02, 'glow_gaze', bevel=0, parent=g, loc=(0, -0.025, 0), rot=UPRIGHT))
    else:
        ir = min(w, h) * 0.78
        eye = grp(name + '_iris', g, loc=(0, -0.03, 0), rot=UPRIGHT)                                   # local Z now points out of the lens, at the camera
        lit.append(lathe([(ir, 0.0), (ir, 0.02), (ir * 0.8, 0.03)], 'crystal_gaze', segs=16, parent=eye, cap=False))
        lit.append(lathe([(ir * 0.8, 0.03), (ir * 0.42, 0.04)], 'glow_gaze', segs=16, parent=eye, cap=False))
        lathe([(ir * 0.42, 0.04), (ir * 0.36, 0.046), (0.0, 0.05)], 'void_black', segs=14, parent=eye, cap=False)   # pupil (towards the camera)
    return g, fuse(lit, name + '_glow', glow=1.0)


def sighting_stone(parent, a, r, h, cap=None, lamp=False, lean=0.07, lamps=None, socle=None):
    """A standing stone of dressed obsidian on a basalt socle, leaning slightly in towards the lens."""
    x, y = math.cos(a) * r, math.sin(a) * r
    if socle is not None: box((0.24, 0.24, 0.08), 'basalt', bevel=0.015, parent=socle, loc=(x, y, 0.26), rot=(0, 0, a))
    prism(4, 0.13, h, 'obsidian', r_top=0.08, bevel=0.012, parent=parent, loc=(x, y, 0.3), rot=(-math.sin(a) * lean, math.cos(a) * -lean, a + PI / 4))
    top = (x - math.cos(a) * h * lean, y - math.sin(a) * h * lean, 0.3 + h)
    if cap: prism(4, 0.09, 0.1, cap, r_top=0.0, bevel=0, parent=parent, loc=top, rot=(0, 0, a + PI / 4))
    if lamp and lamps is not None: lamps.append(crystal(0.05, 0.16, 'glow_gaze', sides=5, parent=parent, loc=(top[0], top[1], top[2] + (0.08 if cap else 0.0))))


def build_watcher():
    """Watcher Spire — the observatory-shrine that opens a rift and calls the Watcher (see the module docstring)."""
    m = Model('watcher'); B = m.base
    # ── footing and drum ──
    stone_ring(0.8, 10, 'basalt', h=0.24, depth=0.3, parent=B, seed=7, alt='stone_dark')
    lathe([(0.0, 0.2), (0.72, 0.2), (0.72, 0.25), (0.0, 0.25)], 'stone_dark', segs=12, parent=B)
    lathe([(0.6, 0.24), (0.6, 0.3), (0.55, 0.34), (0.53, 0.66), (0.58, 0.7), (0.58, 0.76), (0.0, 0.76)], 'obsidian', segs=10, parent=B, smooth=20)
    band(0.535, 0.565, 0.5, 0.56, 'brass', segs=10, parent=B)
    c2 = grp('course2', B, lv_min=2)                                                                  # L2+: a second, narrower obsidian course
    lathe([(0.46, 0.76), (0.46, 0.8), (0.42, 0.82), (0.41, 1.0), (0.45, 1.03), (0.45, 1.08), (0.0, 1.08)], 'obsidian', segs=10, parent=c2, smooth=20)
    band(0.445, 0.47, 1.02, 1.07, 'brass', segs=10, parent=c2)
    # ── sighting stones: three at L1, raised and capped from L2, lamps from L3, gilded ring of four at L6 ──
    s1 = grp('stones1', B, lv_max=1); s2 = grp('stones2', B, lv_min=2, lv_max=5); s6 = grp('stones6', B, lv_min=6); soc = grp('socles', B, lv_max=5)
    lamps3, lamps6 = [], []
    for i, a in enumerate((PI * 0.5, PI * 0.5 + TAU / 3, PI * 0.5 - TAU / 3)):     # one behind the lens, two forward-left/right (the lens stays in view)
        sighting_stone(s1, a, 0.74, 0.7, socle=soc)
        sighting_stone(s2, a, 0.74, 1.0, cap='brass', lamp=True, lamps=lamps3)
    for a in (PI * 0.25, PI * 0.75, -PI * 0.25, -PI * 0.75):
        sighting_stone(s6, a, 0.78, 1.25, cap='gold', lamp=True, lamps=lamps6, socle=s6)
    fuse(lamps3, 'lamps3', glow=0.8, lv_min=3, lv_max=5); fuse(lamps6, 'lamps6', glow=0.8, lv_min=6)

    # ── the column and the lens, per level: (w, h, centre z, opening, column top) ──
    LV = {1: (0.2, 0.36, 1.36, 0.0, 0.76), 2: (0.26, 0.46, 1.62, 0.35, 1.08), 3: (0.31, 0.54, 1.86, 1.0, 1.08),
          5: (0.36, 0.64, 2.18, 1.0, 1.08), 6: (0.4, 0.7, 2.36, 1.0, 1.08)}
    spans = {1: (1, 1), 2: (2, 2), 3: (3, 4), 5: (5, 5), 6: (6, 6)}
    for lv, (w, h, zc, op, ztop) in LV.items():
        lo, hi = spans[lv]
        col = grp('column%d' % lv, B, lv_min=lo, lv_max=hi)
        zb = zc - h - 0.08                                                                             # lens bottom (the clasp sits on the column)
        lathe([(0.16, ztop), (0.13, ztop + 0.05), (0.1, ztop + 0.1), (0.085, zb - 0.06), (0.12, zb - 0.02), (0.13, zb + 0.02), (0.0, zb + 0.02)], 'obsidian', segs=8, parent=col)
        band(0.084, 0.11, (ztop + zb) / 2 - 0.03, (ztop + zb) / 2 + 0.03, 'brass', segs=8, parent=col)
        for s in (-1, 1):                                                                              # forked brass stays hold the lens by its sides
            tube([(s * 0.1, 0.0, zb - 0.02), (s * (w + 0.12), 0.0, zc - h * 0.45), (s * (w + 0.05), -0.01, zc)], 0.03, 'brass', sides=5, parent=col)
        lens(B, w, h, zc, op, 'lens%d' % lv, lv_min=lo, lv_max=hi)
        grp('muzzle', B, loc=(0, -0.06, zc), lv_min=lo, lv_max=hi)

    # ── L3+: armillary hoops turning round the lens ──
    for lv0, lv1, R, zc, sp, tilt in ((3, 4, 0.64, 1.86, 0.7, 0.0), (5, 5, 0.76, 2.18, 0.7, 0.0), (5, 5, 0.66, 2.18, -1.0, 0.5),
                                      (6, 6, 0.84, 2.36, 0.7, 0.0), (6, 6, 0.72, 2.36, -1.0, 0.5)):
        ax = grp('armil_axis', B, loc=(0, 0, zc), rot=(0, tilt, 0), lv_min=lv0, lv_max=lv1)
        hoop = grp('armil', ax, spin=sp)
        torus(R, 0.022, 'gold' if lv0 == 6 else 'brass', parent=hoop, rot=(PI / 2, 0, 0), segs=20, tube=4)
        for s in (-1, 1): sphere(0.04, 'brass', parent=hoop, loc=(0, 0, s * R), segs=6, rings=4)       # pivot bosses top and bottom

    # ── L4+: obsidian horns curving up round the lens (gold-sheathed on the Paragon) ──
    for lv0, lv1, zc, hh, mat_ in ((4, 5, 1.86, 0.54, 'obsidian'), (6, 6, 2.36, 0.7, 'gold')):
        horns = grp('horns%d' % lv0, B, lv_min=lv0, lv_max=lv1)
        for s in (-1, 1):
            pts = [(s * 0.5, 0.72), (s * 0.66, zc - hh * 0.6), (s * 0.62, zc + hh * 0.4), (s * 0.3, zc + hh + 0.42)]
            fang(pts, [0.2, 0.18, 0.12, 0.0], [0.16, 0.14, 0.1, 0.0], mat_, parent=horns, loc=(0, 0.06, 0))
            box((0.24, 0.24, 0.07), 'brass', bevel=0.012, parent=horns, loc=(s * 0.53, 0.06, 0.78))          # horn shoe on the drum
    # three carved plates orbiting the lens in its own plane (L4), eight in a halo behind it (L5), gilded and doubled (L6)
    def plates_ring(name, n, R, zc, y, size, mat_, sp, lo, hi, trim='gold'):
        ax = grp(name + '_axis', B, loc=(0, y, zc), rot=UPRIGHT, lv_min=lo, lv_max=hi)
        g = grp(name, ax, spin=sp)
        for i in range(n):
            a = i / n * TAU; ca, sa = math.cos(a), math.sin(a)
            # a kite-shaped tablet pointing outwards, with a gold rib down its middle
            pts = [(-size * 0.3, 0.0), (0.0, -size * 0.32), (size, 0.0), (0.0, size * 0.32)]
            rot_pts = [((R + px) * ca - py * sa, (R + px) * sa + py * ca) for px, py in pts]
            plate(rot_pts, 0.05, mat_, bevel=0, parent=g)
            beam(((R - size * 0.15) * ca, (R - size * 0.15) * sa, 0.03), ((R + size * 0.85) * ca, (R + size * 0.85) * sa, 0.03), 0.03, trim, bevel=0, parent=g)
        return g
    plates_ring('orbit4', 3, 0.74, 1.86, -0.02, 0.2, 'obsidian', 0.9, 4, 4)
    plates_ring('halo5', 8, 0.82, 2.18, 0.18, 0.24, 'obsidian', 0.35, 5, 5)
    plates_ring('halo6', 10, 0.9, 2.36, 0.2, 0.26, 'obsidian', 0.35, 6, 6)
    plates_ring('halo6b', 6, 1.12, 2.36, 0.24, 0.2, 'gold', -0.5, 6, 6, trim='brass')
    # ── finial over the lens: obsidian spike (L5), a gold crown of rays (L6) ──
    fin = grp('finial5', B, lv_min=5, lv_max=5)
    lathe([(0.07, 2.9), (0.05, 2.95), (0.05, 3.05), (0.09, 3.1), (0.0, 3.12)], 'brass', segs=8, parent=fin)
    crystal(0.09, 0.55, 'obsidian', sides=5, parent=fin, loc=(0, 0, 3.08), waist=0.3)
    crown = grp('crown6', B, lv_min=6)
    lathe([(0.12, 3.12), (0.16, 3.16), (0.16, 3.22), (0.12, 3.26), (0.0, 3.26)], 'gold', segs=10, parent=crown)
    for i in range(7):
        a = PI / 2 + (i - 3) * 0.32; L = 0.55 if i == 3 else 0.42 - abs(i - 3) * 0.05
        fang([(0.0, 0.0), (L * 0.5, 0.0), (L, 0.0)], [0.07, 0.05, 0.0], [0.04, 0.03, 0.0], 'gold', parent=crown, loc=(math.cos(a) * 0.14, 0, 3.2 + math.sin(a) * 0.1), rot=(0, -a, 0))
    crystal(0.11, 0.5, 'glow_gaze', sides=6, parent=grp('crown_gem', crown, glow=1.0, bob=0.04, bob_speed=1.4), loc=(0, 0, 3.32))
    m.export(OUT); return stats('watcher')


def build_eye():
    """The Watcher — the summoned cosmic eye sentinel (see the module docstring). Centred on its eye, looks along +X."""
    m = Model('watcher'); R = m.root
    E = grp('rig_eye', R)                                     # yaw + pitch from the renderer
    ax = grp('eye_axis', E, rot=(0, PI / 2, 0))               # local Z → +X: lathes below are built along the eye's axis
    r = 0.56
    # the eyeball: glossy obsidian, open at the front where the bezel and iris sit
    prof = [(0.0, -r)] + [(r * math.sin(a), -r * math.cos(a)) for a in [i / 9 * PI * 0.8 for i in range(1, 10)]]
    lathe(prof + [(r * 0.62, r * 0.74)], 'obsidian', segs=20, parent=ax, cap=False)
    # gold bezel: a toothed crown round the iris (the construct half of the creature)
    lathe([(r * 0.6, r * 0.72), (r * 0.74, r * 0.76), (r * 0.74, r * 0.84), (r * 0.66, r * 0.88), (r * 0.6, r * 0.84)], 'gold', segs=20, parent=ax, smooth=25)
    for i in range(10):
        a = i / 10 * TAU
        prism(3, 0.06, 0.08, 'gold', r_top=0.0, bevel=0, parent=ax, loc=(math.cos(a) * r * 0.74, math.sin(a) * r * 0.74, r * 0.8), rot=(0, PI / 2, a))
    # veins of light running back over the eyeball from the bezel
    veins = []
    for i in range(6):
        a = i / 6 * TAU + 0.3; pts = []
        for k in range(5):
            t = k / 4; ph = 0.35 + t * 1.6                          # polar angle from the front
            rr_ = r * 1.004; tw = a + 0.25 * math.sin(t * 5 + i)
            pts.append((math.sin(ph) * rr_ * math.cos(tw), math.sin(ph) * rr_ * math.sin(tw), math.cos(ph) * rr_))
        veins.append(tube(pts, 0.016, 'glow_gaze', sides=4, r_end=0.006, parent=ax))
    fuse(veins, 'veins', glow=0.5)
    # the iris: a dished disc of aquamarine light, striated, round the pupil
    iris = [lathe([(r * 0.6, r * 0.8), (r * 0.42, r * 0.86), (r * 0.2, r * 0.88)], 'crystal_gaze', segs=20, parent=ax, cap=False),
            lathe([(r * 0.44, r * 0.865), (r * 0.3, r * 0.885), (r * 0.18, r * 0.89)], 'glow_gaze', segs=20, parent=ax, cap=False)]
    for i in range(16):
        a = i / 16 * TAU
        iris.append(beam((math.cos(a) * r * 0.22, math.sin(a) * r * 0.22, r * 0.895), (math.cos(a) * r * 0.55, math.sin(a) * r * 0.55, r * 0.84), 0.018, 'glow_gaze', h=0.008, bevel=0, parent=ax))
    fuse(iris, 'iris', glow=1.0)
    P = grp('rig_pupil', ax, loc=(0, 0, r * 0.9))           # scaled by the charge
    lathe([(0.0, -0.01), (r * 0.2, 0.0), (r * 0.21, 0.012), (0.0, 0.02)], 'void_black', segs=16, parent=P)
    fuse([torus(r * 0.205, 0.008, 'glow_holy', parent=P, loc=(0, 0, 0.012), segs=20, tube=4)], 'pupil_ring', glow=1.0)
    grp('muzzle', ax, loc=(0, 0, r * 1.02))
    # brow plates over and under the eye: ribbed armour that follows the eyeball and makes the almond (and the menace)
    for s in (1, -1):
        for k, th in enumerate((-0.55, 0.0, 0.55)):
            rib = grp('brow', E, rot=(th * s, 0, 0))
            pts = [(-0.4, s * 0.52), (-0.05, s * 0.66), (0.3, s * 0.6), (0.56, s * 0.36)]
            fang(pts, [0.16, 0.3, 0.26, 0.06], [0.07, 0.1, 0.08, 0.03], 'obsidian', parent=rib)
            if k == 1: tube([(x + 0.02, 0, z + s * 0.045) for x, z in pts[1:]], 0.022, 'gold', sides=5, parent=rib)
        for sy in (-1, 1):                                    # barbs at the corners of the eye
            fang([(0.0, 0.0), (0.18, s * 0.06), (0.36, s * 0.2)], [0.1, 0.06, 0.0], [0.08, 0.05, 0.0], 'obsidian', parent=E, loc=(0.25, sy * 0.38, s * 0.46), rot=(0, 0, sy * 0.4))
    # the halo: eight carved plates edged in gold, turning round the eye's axis behind the bezel
    hax = grp('halo_axis', E, loc=(-0.12, 0, 0), rot=(0, PI / 2, 0))
    halo = grp('halo', hax, spin=0.55)
    for i in range(8):
        a = i / 8 * TAU + PI / 8; ca, sa = math.cos(a), math.sin(a); R0 = 0.78; L = 0.42 if i % 2 else 0.3
        pts = [(-0.06, 0.0), (L * 0.35, -0.13), (L, 0.0), (L * 0.35, 0.13)]
        plate([((R0 + px) * ca - py * sa, (R0 + px) * sa + py * ca) for px, py in pts], 0.06, 'obsidian', bevel=0.012, parent=halo)
        beam(((R0 - 0.02) * ca, (R0 - 0.02) * sa, -0.04), ((R0 + L * 0.8) * ca, (R0 + L * 0.8) * sa, -0.04), 0.035, 'gold', bevel=0, parent=halo)
    torus(0.74, 0.03, 'gold', parent=halo, segs=28, tube=5)
    # two gyroscope hoops hung with rune tablets, turning round the whole body
    for name, Rh, tilt, yaw, sp in (('hoop_a', 1.12, 0.55, 0.0, 0.6), ('hoop_b', 1.28, -0.5, PI / 2, -0.45)):
        hx = grp(name + '_axis', R, rot=(tilt, 0, yaw))
        h = grp(name, hx, spin=sp)
        torus(Rh, 0.03, 'brass', parent=h, segs=32, tube=5)
        for i in range(5):
            a = i / 5 * TAU; x, y = math.cos(a) * Rh, math.sin(a) * Rh
            box((0.1, 0.2, 0.26), 'obsidian', bevel=0.02, parent=h, loc=(x, y, 0), rot=(0, 0, a), taper=0.8)
            box((0.03, 0.1, 0.14), 'crystal_gaze', bevel=0.005, parent=h, loc=(x * 1.045, y * 1.045, 0), rot=(0, 0, a))
    # tendrils of light trailing beneath, slowly swirling
    tz = grp('tendrils', R, spin=0.35)
    td = []
    for i in range(7):
        a = i / 7 * TAU; L = 1.3 + 0.35 * (i % 3)
        pts = [(math.cos(a) * 0.3, math.sin(a) * 0.3, -0.4)]
        for k in range(1, 6):
            t = k / 5; tw = a + 0.9 * t
            pts.append((math.cos(tw) * (0.3 + 0.35 * t), math.sin(tw) * (0.3 + 0.35 * t), -0.4 - L * t + 0.1 * math.sin(t * 6 + i)))
        td.append(tube(pts, 0.05, 'glow_gaze', sides=5, r_end=0.008, parent=tz))
    fuse(td, 'tendril_light', glow=0.6, pulse=0.05)
    # three obsidian shards hanging in the tendrils (the body's ballast)
    sh = grp('shards', R, spin=-0.5)
    for i in range(3):
        a = i / 3 * TAU + 0.5
        crystal(0.09, 0.42, 'obsidian', sides=5, parent=sh, loc=(math.cos(a) * 0.5, math.sin(a) * 0.5, -1.05), rot=(PI, 0, a), waist=0.35)
    m.id = 'watcher'
    path = m.export(os.path.join(ROOT, 'summons'))
    return stats('summon:watcher')


BUILDERS = {'watcher': build_watcher, 'eye': build_eye}

if __name__ == '__main__':
    ids = [a for a in sys.argv[1:] if a in BUILDERS] or list(BUILDERS)
    for i in ids: BUILDERS[i]()
