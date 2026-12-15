"""
rework22.py — 2.2 rework of the level steps the modellers flagged as weakest (beetle L1–L4, tesla L1–L3, rail L1–L3,
mole L1–L3, bastion L1→L2, void L2→L3, mushroom / orrery / bard L1→L2).

Each upgrade gets one big, purposeful mass that reads from the game camera (45–90 px tall towers), in the tower's
own materials — the satisfying "it got bigger and meaner" step of a good tower-defense upgrade, never a copy of any
game's tower. Applied at export like paragon.py (sfkit.Model.export → `apply(model)`), before the Paragon parts, so
the builders in towers_a/b/c/siege.py keep their own design and these steps live in one reviewable place:

  beetle   L2 iron-banded stump collar · L3 blue shell armour leaning on the stump · L4 a rack of spare glaives
  tesla    L2 three Leyden jars wired to the totem · L3 four tall jars on a copper bus ring with spark-gap rods
  rail     L2 two charge cells on the pedestal · L3 a radiator bank with coolant pipes behind the gun
  mole     L2 a sandbag wall round the pit front · L3 two ammunition carts loaded with shells
  bastion  L2 four corner bartizans with brass-capped roofs and lit loopholes
  void     L3 three obsidian monoliths at the triangle's corners, rifts of void light at their tips
  mushroom L2 two spotted side mushrooms and a ring of glowing pinheads
  orrery   L2 a raised stone drum and a moon on a turning brass arm
  bard     L2 four bell-posts round the stage (the bells the music rings)
"""
import math, bpy
from sfkit import grp, lathe, box, prism, crystal, torus, tube, plate, sphere, gear, TAU
from paragon import shown, _fuse

PI = math.pi


def rim_z(lv, r0, r1, zmax=0.65):
    """Highest surface between radius r0 and r1 (and below zmax: the footing, not the machine overhanging it) at level lv."""
    bpy.context.view_layer.update(); z = 0.0
    for ob in bpy.context.scene.objects:
        if ob.type != 'MESH' or not shown(ob, lv): continue
        mw = ob.matrix_world
        for v in ob.data.vertices:
            w = mw @ v.co; r = math.hypot(w.x, w.y)
            if r0 <= r <= r1 and w.z < zmax: z = max(z, w.z)
    return z


def socle(g, x, y, z, w=0.2):
    box((w, w, 0.07), 'stone_dark', bevel=0.012, parent=g, loc=(x, y, z + 0.035))


def beetle(m):
    B = m.base
    c = grp('rw_collar', B, lv_min=2)                                    # L2: the stump is bound with iron against the launcher's kick
    for z in (0.3, 0.5): lathe([(0.8, z), (0.84, z + 0.02), (0.84, z + 0.07), (0.8, z + 0.09)], 'iron', segs=16, parent=c, cap=False)
    a3 = grp('rw_armour', B, lv_min=3)                                   # L3: cast-off wing-cases of earlier beetles, bolted round the stump as shields
    for i in range(3):
        a = -PI / 2 + (i - 1) * 0.95; ca, sa = math.cos(a), math.sin(a)
        p = grp('shield', a3, loc=(ca * 0.86, sa * 0.86, 0.06), rot=(0, -0.22, a))       # stands on the ground, leaning back on the stump
        plate([(-0.3, 0.0), (0.3, 0.0), (0.34, 0.36), (0.18, 0.58), (-0.18, 0.58), (-0.34, 0.36)], 0.07, 'shell_blue', parent=p, rot=(PI / 2, 0, PI / 2))
        box((0.05, 0.06, 0.6), 'steel', bevel=0.008, parent=p, loc=(0.045, 0, 0.3))
        sphere(0.05, 'brass', parent=p, loc=(0.06, 0, 0.42), segs=6, rings=4)
    r4 = grp('rw_rack', B, lv_min=4, loc=(0, 0.78, 0))                    # L4: a rack of spare glaives behind the stump (the twin arm eats them)
    for sx in (-1, 1): box((0.07, 0.07, 0.95), 'wood_dark', bevel=0.012, parent=r4, loc=(sx * 0.36, 0, 0.48))
    box((0.82, 0.08, 0.08), 'wood_dark', bevel=0.012, parent=r4, loc=(0, 0, 0.92))
    for sx in (-0.18, 0.18):
        for i in range(3):
            a = i / 3 * TAU
            plate([(0.04, -0.02), (0.22, 0.03), (0.3, 0.12), (0.06, 0.04)], 0.025, 'silver', parent=r4, loc=(sx, -0.03, 0.62), rot=(PI / 2, a, 0))
        lathe([(0.0, -0.03), (0.08, -0.02), (0.08, 0.02), (0.0, 0.03)], 'brass', segs=8, parent=r4, loc=(sx, -0.03, 0.62), rot=(PI / 2, 0, 0))


def tesla(m):
    B = m.base; z0 = rim_z(1, 0.55, 0.85)
    def jar(g, x, y, r, h, lit):
        lathe([(r * 0.9, 0), (r, 0.04), (r, h * 0.85), (r * 0.7, h), (r * 0.25, h * 1.02)], 'glass', segs=8, parent=g, loc=(x, y, z0))
        lathe([(r * 1.02, h * 0.05), (r * 1.06, h * 0.08), (r * 1.06, h * 0.5), (r * 1.02, h * 0.53)], 'copper', segs=8, parent=g, loc=(x, y, z0), cap=False)   # foil sleeve
        tube([(x, y, z0 + h), (x, y, z0 + h + 0.12)], 0.02, 'brass', sides=4, parent=g)
        sphere(0.045, 'brass', parent=g, loc=(x, y, z0 + h + 0.14), segs=6, rings=4)
        lit.append(crystal(r * 0.45, h * 0.7, 'glow_electric', sides=5, parent=g, loc=(x, y, z0 + h * 0.08)))
    j2 = grp('rw_jars2', B, lv_min=2, lv_max=2); lit2 = []
    for i in range(3):
        a = PI * 1.5 + (i - 1) * 0.9; jar(j2, math.cos(a) * 0.66, math.sin(a) * 0.66, 0.11, 0.36, lit2)
        tube([(math.cos(a) * 0.66, math.sin(a) * 0.66, z0 + 0.5), (math.cos(a) * 0.3, math.sin(a) * 0.3, 1.0)], 0.018, 'copper', sides=4, parent=j2)
    _fuse(lit2, 'rw_jar_glow2', glow=0.9, lv_min=2, lv_max=2)
    j3 = grp('rw_jars3', B, lv_min=3); lit3 = []
    for i in range(4):
        a = i / 4 * TAU + PI / 4; x, y = math.cos(a) * 0.68, math.sin(a) * 0.68
        jar(j3, x, y, 0.14, 0.52, lit3)
        tube([(x, y, z0 + 0.66), (x * 0.45, y * 0.45, 1.25)], 0.02, 'copper', sides=4, parent=j3)       # leads up to the coil
    torus(0.68, 0.03, 'copper', parent=j3, loc=(0, 0, z0 + 0.05), segs=24, tube=4)                    # bus ring joining the jars
    _fuse(lit3, 'rw_jar_glow3', glow=0.9, lv_min=3)


def rail(m):
    B = m.base; z0 = rim_z(1, 0.45, 0.75, 0.45)
    c2 = grp('rw_cells', B, lv_min=2); lit = []
    for s in (-1, 1):                                                    # L2: charge cells strapped to the pedestal flanks
        x, y = 0.0, s * 0.56
        box((0.34, 0.24, 0.5), 'dark_steel', bevel=0.03, parent=c2, loc=(x, y, z0 + 0.25))
        for dz in (0.12, 0.38): box((0.37, 0.27, 0.04), 'brass', bevel=0.006, parent=c2, loc=(x, y, z0 + dz))
        lit.append(box((0.04, 0.2, 0.3), 'glow_plasma', bevel=0.004, parent=c2, loc=(x + 0.17, y, z0 + 0.26)))
        tube([(x - 0.1, y, z0 + 0.5), (x - 0.1, y * 0.5, z0 + 0.75), (-0.1, 0, 0.98)], 0.025, 'copper', sides=4, parent=c2)
    _fuse(lit, 'rw_cell_glow', glow=0.8, lv_min=2)
    r3 = grp('rw_radiator', B, lv_min=3, loc=(-0.66, 0, z0))              # L3: a radiator bank dumps the rails' heat behind the gun
    box((0.18, 0.7, 0.1), 'iron', bevel=0.012, parent=r3, loc=(0, 0, 0.05))
    for k in range(6): box((0.2, 0.03, 0.62), 'steel', bevel=0.004, parent=r3, loc=(0, -0.3 + k * 0.12, 0.4))
    box((0.24, 0.72, 0.06), 'brass', bevel=0.008, parent=r3, loc=(0, 0, 0.74))
    for s in (-1, 1): tube([(0.05, s * 0.3, 0.7), (0.3, s * 0.2, 0.85), (0.55, s * 0.12, 0.98 - z0)], 0.03, 'copper', sides=5, parent=r3)


def mole(m):
    B = m.base; z0 = 0.16
    s2 = grp('rw_sandbags', B, lv_min=2)                                 # L2: a sandbag wall round the pit's firing side
    for row in range(2):
        n = 9 - row
        for i in range(n):
            a = -PI * 0.62 + (i + 0.5 * row) / 9 * PI * 1.24
            x, y = math.cos(a) * 0.9, math.sin(a) * 0.9
            sphere(0.1, 'rope', parent=s2, loc=(x, y, z0 + 0.06 + row * 0.11), segs=8, rings=4, squash=0.55, rot=(0, 0, a), scale=(1.0, 1.5, 1.0))
    c3 = grp('rw_carts', B, lv_min=3)                                    # L3: two ammunition carts behind the pit
    for s in (-1, 1):
        cg = grp('cart', c3, loc=(-0.62, s * 0.5, 0.0), rot=(0, 0, s * 0.5))
        box((0.42, 0.3, 0.16), 'wood', bevel=0.015, parent=cg, loc=(0, 0, 0.26))
        for sx in (-0.13, 0.13): lathe([(0.0, -0.025), (0.12, -0.02), (0.12, 0.02), (0.0, 0.025)], 'wood_dark', segs=10, parent=cg, loc=(sx, 0.17, 0.13), rot=(PI / 2, 0, 0))
        for i in range(3): lathe([(0.0, 0.0), (0.06, 0.0), (0.06, 0.14), (0.0, 0.24)], 'iron', segs=8, parent=cg, loc=(-0.12 + i * 0.12, 0, 0.34))


def bastion(m):
    B = m.base; z0 = rim_z(1, 0.6, 1.0, 0.7); lit = []
    g = grp('rw_bartizans', B, lv_min=2)                                 # L2: corner bartizans (watch turrets) on the bastion's star points
    for i in range(4):
        a = i / 4 * TAU + PI / 4; x, y = math.cos(a) * 0.74, math.sin(a) * 0.74
        prism(8, 0.13, 0.42, 'basalt', r_top=0.15, bevel=0.012, parent=g, loc=(x, y, z0))
        lathe([(0.17, 0.0), (0.18, 0.04), (0.0, 0.26)], 'brass', segs=8, parent=g, loc=(x, y, z0 + 0.42))
        lit.append(box((0.03, 0.06, 0.12), 'glow_plasma', bevel=0, parent=g, loc=(x + math.cos(a) * 0.14, y + math.sin(a) * 0.14, z0 + 0.25), rot=(0, 0, a)))
    _fuse(lit, 'rw_loopholes', glow=0.8, lv_min=2)


def void(m):
    B = m.base; z0 = rim_z(2, 0.55, 0.95); tips = []
    g = grp('rw_monoliths', B, lv_min=3)                                 # L3: monoliths at the triangle's points, rifts of void light at the tips
    for i in range(3):
        a = i / 3 * TAU + PI / 2; x, y = math.cos(a) * 0.78, math.sin(a) * 0.78
        prism(3, 0.13, 1.25, 'obsidian', r_top=0.06, bevel=0.012, parent=g, loc=(x, y, z0 - 0.05), rot=(0, 0, a))
        box((0.2, 0.2, 0.06), 'brass', bevel=0.008, parent=g, loc=(x, y, z0 + 0.4), rot=(0, 0, a))
        tips.append(crystal(0.06, 0.32, 'glow_void', sides=4, parent=g, loc=(x, y, z0 + 1.2)))
    _fuse(tips, 'rw_rifts', glow=1.0, lv_min=3, pulse=0.08)


def mushroom(m):
    B = m.base; z0 = rim_z(1, 0.45, 0.8, 0.5); lit = []
    g = grp('rw_sidecaps', B, lv_min=2)                                  # L2: two spotted side mushrooms push up through the moss
    for s, h, r in ((-1, 0.55, 0.22), (1, 0.42, 0.18)):
        x, y = s * 0.55, 0.32
        lathe([(0.06, 0.0), (0.05, h * 0.5), (0.055, h)], 'bone', segs=8, parent=g, loc=(x, y, z0))
        lathe([(0.0, h - 0.02), (r, h - 0.01), (r * 0.95, h + r * 0.3), (r * 0.6, h + r * 0.6), (0.0, h + r * 0.68)], 'shell_red', segs=12, parent=g, loc=(x, y, z0))
        for k in range(5):
            a = k / 5 * TAU; sphere(r * 0.13, 'bone', parent=g, loc=(x + math.cos(a) * r * 0.6, y + math.sin(a) * r * 0.6, z0 + h + r * 0.4), segs=6, rings=3, squash=0.5)
    for k in range(7):                                                   # pinheads that glow at night: the spore field
        a = k / 7 * TAU + 0.4; x, y = math.cos(a) * 0.72, math.sin(a) * 0.72
        lathe([(0.015, 0), (0.015, 0.1)], 'bone', segs=5, parent=g, loc=(x, y, z0))
        lit.append(lathe([(0.0, 0.08), (0.05, 0.09), (0.0, 0.14)], 'crystal_green', segs=6, parent=g, loc=(x, y, z0)))
    _fuse(lit, 'rw_pinheads', glow=0.6, lv_min=2)


def orrery(m):
    B = m.base; z0 = rim_z(1, 0.0, 0.5)
    g = grp('rw_moon', B, lv_min=2, loc=(0, 0, 0))                       # L2: a moon on a turning brass arm round the instrument
    arm = grp('moon_arm', g, loc=(0, 0, max(0.6, z0 * 0.55)), spin=0.7)
    tube([(0.0, 0.0, 0.0), (0.5, 0.0, 0.1), (0.86, 0.0, 0.12)], 0.025, 'brass', sides=5, parent=arm)
    sphere(0.19, 'stone_light', parent=arm, loc=(0.9, 0, 0.18), segs=12, rings=8)
    torus(0.22, 0.014, 'brass', parent=arm, loc=(0.9, 0, 0.18), rot=(0.4, 0, 0), segs=16, tube=4)
    lathe([(0.12, -0.05), (0.14, 0.0), (0.14, 0.05), (0.1, 0.08)], 'brass', segs=10, parent=arm)
    drum = grp('rw_drum', B, lv_min=2)                                   # and the stone drum it all stands on is raised a course
    lathe([(0.62, 0.18), (0.62, 0.3), (0.56, 0.34), (0.0, 0.34)], 'stone_light', segs=12, parent=drum)


def bard(m):
    B = m.base; z0 = rim_z(1, 0.55, 0.9, 0.5)
    g = grp('rw_bells', B, lv_min=2)                                     # L2: four bell-posts round the stage — the bells the music rings
    for i in range(4):
        a = i / 4 * TAU + PI / 4; x, y = math.cos(a) * 0.82, math.sin(a) * 0.82
        socle(g, x, y, z0 - 0.04)
        lathe([(0.04, 0.0), (0.035, 0.7), (0.05, 0.74)], 'gold', segs=6, parent=g, loc=(x, y, z0))
        beam_end = (x - math.cos(a) * 0.14, y - math.sin(a) * 0.14, z0 + 0.72)
        tube([(x, y, z0 + 0.72), beam_end], 0.02, 'gold', sides=4, parent=g)
        lathe([(0.0, 0.0), (0.04, -0.02), (0.08, -0.1), (0.1, -0.16), (0.0, -0.15)], 'brass', segs=10, parent=g, loc=(beam_end[0], beam_end[1], beam_end[2] - 0.01))
        sphere(0.06, 'crystal_rose', parent=g, loc=(x, y, z0 + 0.8), segs=6, rings=4)


HOOKS = {'beetle': beetle, 'tesla': tesla, 'rail': rail, 'mole': mole, 'bastion': bastion, 'void': void,
         'mushroom': mushroom, 'orrery': orrery, 'bard': bard}


def apply(m):
    fn = HOOKS.get(m.id)
    if fn and not getattr(m, 'rework_done', False):
        m.rework_done = True; fn(m)
