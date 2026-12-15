"""
towers_siege.py — the five SIEGE towers (contract §4.2): arcane, bastion, nexus, inferno, void.

    python3 tools/blender/towers_siege.py                 # build all five
    python3 tools/blender/towers_siege.py arcane void     # rebuild only some
    node tools/gen-manifest.mjs
    node tools/shot.mjs "tools/preview.html?id=arcane&h=560" /tmp/models-siege/arcane.png --size 1600x560

Family art direction — "dark basalt fortification, brass, one elemental core". Every siege tower stands on a
two-course basalt plinth (a stone_dark footing under a battered basalt block) whose PLAN differs per tower so
the five can be told apart from straight above: octagon (arcane), star fort (bastion), hexagon (nexus),
round hearth (inferno), triangle with cut corners (void). Brass marks what is engineered (bands, races,
clamps); the single emissive colour marks what does the damage. Parts are sized to read at ~22 px per metre:
nothing smaller than a fist-sized bolt is modelled.

Each build_* docstring is the design brief: what the machine is, how it works, what every Mark adds and why.
After every build a table of triangles / mesh nodes / height per level is printed (see stats()).
"""
import math, os, sys, random
sys.path.insert(0, os.path.dirname(__file__))
import bpy, bmesh
from mathutils import Vector, Matrix, Euler
import sfkit
from sfkit import *

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'www', 'assets', 'models', 'towers')
PI = math.pi
rad = math.radians


# ───────────────────────── local helpers (sfkit is integrator-owned; these only build on it) ─────────────────────────
def xlathe(profile, material, **kw):
    """lathe() whose axis is +X instead of +Z: profile = [(radius, x), ...]. For barrels, sleeves, nozzles, rings round a bore."""
    return lathe(profile, material, rot=(0, PI / 2, 0), **kw)


def band(r_in, r_out, z0, z1, material, segs=14, inner=False, **kw):
    """Rectangular-section hoop round Z (reinforcing bands, races, collars). The inner face is only built on
    request (free-hanging rings) — on a band shrunk onto a barrel it can never be seen."""
    return lathe([(r_in, z0), (r_out, z0), (r_out, z1), (r_in, z1)] + ([(r_in, z0)] if inner else []), material, segs=segs, cap=False, smooth=30, **kw)


def xband(r_in, r_out, x0, x1, material, segs=14, inner=False, **kw):
    return xlathe([(r_in, x0), (r_out, x0), (r_out, x1), (r_in, x1)] + ([(r_in, x0)] if inner else []), material, segs=segs, cap=False, smooth=30, **kw)


def fuse(objs, name, **tags):
    """Join meshes into ONE object and tag it. The renderer only flares `glow` on mesh nodes, and every tagged
    mesh is a draw call, so emissive bits that light up together are fused instead of exported one by one."""
    objs = [o for o in objs if o is not None]
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active; ob.name = name
    return tag(ob, **tags)


def fang(pts, widths, thicks, material, name='fang', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), **tags):
    """Faceted blade swept along pts [(x, z), ...] in the local XZ plane; width across local Y, thickness in-plane.
    Hexagonal section, hard edges — knapped obsidian claws, horns, buttress ribs. A zero width closes to a point."""
    bm = bmesh.new(); rows = []; n = len(pts)
    for i, (x, z) in enumerate(pts):
        ax, az = pts[max(i - 1, 0)]; bx, bz = pts[min(i + 1, n - 1)]
        dx, dz = bx - ax, bz - az; L = math.hypot(dx, dz) or 1; nx, nz = -dz / L, dx / L
        w, t = widths[i] / 2, thicks[i] / 2
        if w < 1e-4 or t < 1e-4: rows.append([bm.verts.new((x, 0, z))]); continue
        sec = [(w, 0), (w * 0.45, t), (-w * 0.45, t), (-w, 0), (-w * 0.45, -t), (w * 0.45, -t)]
        rows.append([bm.verts.new((x + nx * q, s, z + nz * q)) for s, q in sec])
    for a, b in zip(rows, rows[1:]):
        if len(a) == 1 and len(b) == 1: continue
        for i in range(6):
            j = (i + 1) % 6
            if len(a) == 1: bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1: bm.faces.new((a[i], a[j], b[0]))
            else: bm.faces.new((a[i], a[j], b[j], b[i]))
    for r in (rows[0], rows[-1]):
        if len(r) > 2: bm.faces.new(r)
    return sfkit._finish(bm, name, material, parent, loc, rot, 1, 0, False, tags)


def rock(r, material, seed=0, sub=1, lo=0.72, hi=1.18, squash=(1, 1, 1), name='rock', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), **tags):
    """Broken stone: an icosphere with every vertex pushed in or out, flat-shaded."""
    rnd = random.Random(seed); bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    for v in bm.verts:
        k = rnd.uniform(lo, hi); v.co = Vector((v.co.x * k * squash[0], v.co.y * k * squash[1], v.co.z * k * squash[2]))
    return sfkit._finish(bm, name, material, parent, loc, rot, 1, 0, False, tags)


def arc_pts(R, a0, a1, n, z=0.0, cx=0.0, cy=0.0):
    return [(cx + math.cos(a0 + (a1 - a0) * i / n) * R, cy + math.sin(a0 + (a1 - a0) * i / n) * R, z) for i in range(n + 1)]


def ridges(r, z0, z1, n, depth, lip=0.5):
    """Profile points for n evenly spaced ridges between z0 and z1 (coil windings, insulator sheds, cooling fins)."""
    out = []; step = (z1 - z0) / n
    for i in range(n):
        z = z0 + i * step
        out += [(r, z), (r + depth, z + step * lip * 0.5), (r + depth, z + step * lip), (r, z + step * 0.96)]
    return out


# rune strokes on a unit square (y right, z up) — angular, chisel-cut shapes
RUNES = [
    [((0, -1), (0, 1)), ((0, 1), (0.6, 0.45)), ((0, 0.25), (0.6, -0.3))],
    [((-0.55, 0), (0, 1)), ((0, 1), (0.55, 0)), ((0.55, 0), (0, -1)), ((0, -1), (-0.55, 0))],
    [((0, -1), (0, 1)), ((-0.6, 0.35), (0, 1)), ((0.6, 0.35), (0, 1))],
    [((-0.45, 1), (0.45, 0.3)), ((0.45, 0.3), (-0.45, -0.3)), ((-0.45, -0.3), (0.45, -1))],
]


def rune(idx, size, parent, loc, rot, material='glow_arcane', w=0.04):
    """One inlaid rune: strokes lie in the local YZ plane of (loc, rot). Returns the stroke meshes (fuse them)."""
    mtx = Matrix.Translation(loc) @ Euler(rot).to_matrix().to_4x4(); out = []
    for (y0, z0), (y1, z1) in RUNES[idx % len(RUNES)]:
        out.append(beam(mtx @ Vector((0, y0 * size, z0 * size)), mtx @ Vector((0, y1 * size, z1 * size)), w, material, bevel=0, parent=parent))
    return out


def bolts(n, radius, z, parent, material='brass', r=0.05, h=0.05, start=0.0):
    """Ring of hex bolt heads standing on a horizontal face."""
    return ring_of(n, radius, lambda i, a, x, y: prism(6, r, h, material, bevel=0, parent=parent, loc=(x, y, z)), start=start)


def stats(model_id):
    """Per-level triangles / mesh nodes / draw primitives / height / reach, measured on the merged scene after export."""
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']

    def shown(ob, lv):
        while ob:
            if 'lv_min' in ob and lv < ob['lv_min']: return False
            if 'lv_max' in ob and lv > ob['lv_max']: return False
            ob = ob.parent
        return True
    rows = []
    for lv in range(1, 7):
        tris = nodes = prims = 0; top = low_r = high_r = 0.0
        for o in meshes:
            if not shown(o, lv): continue
            nodes += 1; prims += len({p.material_index for p in o.data.polygons}); tris += sum(len(p.vertices) - 2 for p in o.data.polygons)
            for v in o.data.vertices:
                w = o.matrix_world @ v.co; top = max(top, w.z); r = math.hypot(w.x, w.y)
                if w.z < 1.0: low_r = max(low_r, r)
                else: high_r = max(high_r, r)
        rows.append((lv, tris, nodes, prims, top, low_r, high_r))
    total = sum(len(p.vertices) - 2 for o in meshes for p in o.data.polygons)
    print(f'[stats] {model_id}: total {total} tris, {len(meshes)} mesh nodes, {sum(len(o.material_slots) for o in meshes)} primitives')
    for lv, tris, nodes, prims, top, lo, hi in rows:
        print(f'[stats]   L{lv}: {tris:5d} tris  {nodes:2d} nodes  {prims:2d} prims  height {top:.2f} m  reach <1m {lo:.2f}  >1m {hi:.2f}')
    return rows


# ═════════════════════════ ARCANE OBLITERATOR ═════════════════════════
def build_arcane():
    """Arcane Obliterator — a rune-carved siege mortar.

    What it is: a short, fat bronze bombard hung by its breech trunnions in a rune-cut stone bed, on an
    octagonal basalt gun platform. It lobs unstable arcane shells, so the tube is fixed at a steep 58° and only
    the bed traverses (on a brass roller race). The tube slides in a trunnion sleeve against two brass recoil
    cylinders; a screw jack under the sleeve sets the elevation. Power is not powder: crystals hover over
    sockets on the trunnion blocks and feed the chamber through the trunnions, and a rune ring hanging in
    front of the muzzle arms each shell as it passes through (you can see the next shell glowing in the bore).

      L1  single blast — plain bombard, one arming ring, two small feed crystals
      L2  wider bore — the tube is recast with a chambered breech and a wide brass-lipped bell; larger ring,
          larger crystals, brass rune shields bolted over the bed cheeks
      L3  double detonation — a second, counter-turning arming ring (one ring per detonation); rune obelisks
          rise on the four corner posts to hold the extra charge
      L4  staggering shockwave — a resonance hoop rides in forked saddles on the obelisks and circles the whole
          gun; a prime crystal hovers over the bed
      L5  meteor — the "meteor forge": a caged, half-molten rock held above the gun with a ring of orbiting
          fragments waiting to be thrown
    """
    m = Model('arcane'); B = m.base
    e = rad(58); ce, se = math.cos(e), math.sin(e)

    # ── platform: footing course, battered octagon, four corner posts, roller race ──
    prism(8, 1.0, 0.16, 'stone_dark', r_top=0.98, parent=B, rot=(0, 0, PI / 8))
    prism(8, 0.94, 0.36, 'basalt', r_top=0.84, bevel=0.04, parent=B, loc=(0, 0, 0.14), rot=(0, 0, PI / 8))
    band(0.57, 0.66, 0.49, 0.535, 'brass', segs=18, parent=B, name='race')
    glows = [lathe([(0.69, 0.505), (0.76, 0.505)], 'crystal_void', segs=18, cap=False, parent=B)]          # charge circle let into the platform
    for i in range(4):                                         # one rune on each face between the posts
        a = i * PI / 2
        glows += rune(i, 0.115, B, (math.cos(a) * 0.835, math.sin(a) * 0.835, 0.32), (0, -0.245, a), material='crystal_void', w=0.045)
    fuse(glows, 'runes', glow=0.9)
    caps = grp('caps', B, lv_max=2)
    ob = grp('obelisks', B, lv_min=3)
    tips = grp('tips', B, lv_min=3, lv_max=3, bob=0.04, bob_speed=2.0)
    sad = grp('saddles', B, lv_min=4)
    for i in range(4):
        a = PI / 4 + i * PI / 2; ca, sa = math.cos(a), math.sin(a); x, y = ca * 0.82, sa * 0.82
        box((0.3, 0.32, 0.6), 'basalt', bevel=0.04, taper=0.84, parent=B, loc=(x, y, 0.3), rot=(0, 0, a))
        box((0.32, 0.35, 0.08), 'brass', bevel=0, parent=B, loc=(x, y, 0.2), rot=(0, 0, a))               # strap tying the post to the plinth
        prism(4, 0.18, 0.13, 'brass', r_top=0.03, bevel=0, parent=caps, loc=(x, y, 0.6), rot=(0, 0, a + PI / 4))
        # L3+: rune obelisk with a violet charge seam, a crystal hovering at its tip
        prism(4, 0.18, 0.08, 'brass', r_top=0.16, bevel=0, parent=ob, loc=(x, y, 0.6), rot=(0, 0, a + PI / 4))
        prism(4, 0.15, 0.56, 'basalt', r_top=0.08, bevel=0.015, parent=ob, loc=(x, y, 0.68), rot=(0, 0, a + PI / 4))
        box((0.03, 0.06, 0.36), 'crystal_void', bevel=0, parent=ob, loc=(ca * 0.728, sa * 0.728, 0.95), rot=(0, 0.1, a + PI))
        crystal(0.09, 0.3, 'crystal_arcane', sides=4, parent=tips, loc=(x, y, 1.27), rot=(0, 0, a))
        # L4+: brass fork on the tip — the saddle the resonance hoop turns in
        for s in (-1, 1): beam((x, y, 1.22), (ca * (0.82 + s * 0.1), sa * (0.82 + s * 0.1), 1.43), 0.05, 'brass', bevel=0, parent=sad)
        prism(4, 0.1, 0.05, 'brass', r_top=0.08, bevel=0, parent=sad, loc=(x, y, 1.215), rot=(0, 0, a + PI / 4))
    hoop = grp('hoop', B, loc=(0, 0, 1.33), lv_min=4, spin=0.55)
    torus(0.82, 0.055, 'brass', segs=24, tube=5, parent=hoop)
    for i in range(8):                                         # crystals and brass tuning weights alternate round the hoop
        a = i * TAU / 8 + 0.2; x, y = math.cos(a) * 0.82, math.sin(a) * 0.82
        if i % 2: box((0.14, 0.2, 0.15), 'brass', bevel=0.02, parent=hoop, loc=(x, y, 0), rot=(0, 0, a))
        else: crystal(0.09, 0.36, 'crystal_arcane', sides=4, parent=hoop, loc=(x, y, -0.05), rot=(0, 0, a))
    # L5: meteor forge — a caged meteor over the gun, fragments in orbit
    crown = grp('crown', B, loc=(0, 0, 3.12), lv_min=5)
    met = grp('meteor', crown, bob=0.06, bob_speed=1.2, spin=0.35)
    rock(0.4, 'basalt', seed=11, sub=2, lo=0.74, hi=1.2, parent=met, name='meteor_rock')
    sphere(0.36, 'glow_arcane', segs=10, rings=6, parent=met, name='meteor_core', glow=0.8)                 # shows through wherever the crust has sunk
    cage = grp('cage', crown, rot=(rad(24), rad(10), 0))
    cg = grp('cage_spin', cage, spin=-0.9)
    torus(0.58, 0.04, 'brass', segs=22, tube=5, parent=cg)
    torus(0.58, 0.04, 'brass', segs=22, tube=5, parent=cg, rot=(PI / 2, 0, 0), arc=0.5)
    for s in (-1, 1): cone(0.08, 0.2, 'brass', segs=6, parent=cg, loc=(0, 0, s * 0.56), rot=(0 if s > 0 else PI, 0, 0))
    frag = grp('fragments', crown, spin=0.5, bob=0.05)
    for i in range(6):
        a = i * TAU / 6; R = 0.98 + 0.08 * (i % 2); z = (-0.14, 0.1, 0.0, 0.18, -0.06, 0.1)[i]
        rock(0.13 + 0.04 * (i % 3), 'basalt', seed=20 + i, parent=frag, loc=(math.cos(a) * R, math.sin(a) * R, z), squash=(1, 0.8, 1.2))
        crystal(0.07, 0.3, 'crystal_void', sides=4, parent=frag, loc=(math.cos(a) * R, math.sin(a) * R, z - 0.02), rot=(0.4, 0, a))

    # ── bed (traverses): turntable, stone cheeks, trunnion sleeve, jack ──
    T = m.make_turret(0.50); pz = 0.70                         # pz = trunnion height above the turntable seat
    lathe([(0.55, 0.0), (0.58, 0.03), (0.58, 0.1), (0.5, 0.14), (0.2, 0.16)], 'bronze', segs=16, parent=T, name='turntable')
    cheek = [(-0.5, 0.1), (0.44, 0.1), (0.44, 0.3), (0.19, 0.76), (0.08, 0.88), (-0.08, 0.88), (-0.19, 0.76), (-0.5, 0.36)]
    cglow = []
    for s in (-1, 1):
        plate(cheek, 0.12, 'stone_dark', bevel=0.025, parent=T, loc=(0, s * 0.45, 0), rot=(PI / 2, 0, 0))
        lathe([(0.17, 0), (0.18, 0.03), (0.13, 0.07), (0.06, 0.08)], 'brass', segs=8, parent=T, loc=(0, s * 0.51, pz), rot=(-s * PI / 2, 0, 0))   # trunnion cap
        lathe([(0.1, 0), (0.12, 0.03), (0.07, 0.06), (0.11, 0.13), (0.08, 0.14)], 'brass', segs=8, parent=T, loc=(-0.02, s * 0.46, 0.88))        # crystal socket
        cglow += rune(2 if s > 0 else 0, 0.1, T, (-0.2, s * 0.512, 0.36), (0, 0, s * PI / 2), material='crystal_void', w=0.04)
    fuse(cglow, 'cheek_runes', glow=0.9, lv_max=1)
    tube([(0, -0.5, pz), (0, 0.5, pz)], 0.075, 'bronze', parent=T, sides=8, name='trunnion')
    box((0.12, 0.8, 0.14), 'stone_dark', bevel=0, parent=T, loc=(-0.44, 0, 0.2))                           # rear transom
    for lo, hi, r, h in ((1, 1, 0.1, 0.32), (2, 5, 0.13, 0.46)):                                           # feed crystals over the sockets
        g = grp('feed', T, lv_min=lo, lv_max=hi, bob=0.045, bob_speed=1.8)
        for s in (-1, 1): crystal(r, h, 'crystal_arcane', sides=5, parent=g, loc=(-0.02, s * 0.46, 1.07))
    sh = grp('shields', T, lv_min=2)                           # L2+: brass rune shields over the cheeks
    for s in (-1, 1):
        plate([(-0.42, 0.13), (0.38, 0.13), (0.38, 0.33), (0.02, 0.6), (-0.42, 0.42)], 0.05, 'brass', bevel=0.012, parent=sh, loc=(0, s * 0.53, 0), rot=(PI / 2, 0, 0))
        for o in rune(1, 0.1, sh, (-0.1, s * 0.56, 0.32), (0, 0, s * PI / 2), material='crystal_void', w=0.04): pass
    pr = grp('prime', T, loc=(-0.2, 0, 2.0), lv_min=4, lv_max=4, bob=0.07, bob_speed=1.3)                   # L4: prime crystal (the L5 meteor takes its place)
    ps = grp('prime_spin', pr, spin=0.8)
    crystal(0.22, 0.72, 'crystal_arcane', sides=6, parent=ps, loc=(0, 0, -0.28), waist=0.4)
    for i in range(3):
        a = i * TAU / 3
        crystal(0.07, 0.26, 'crystal_void', sides=4, parent=ps, loc=(math.cos(a) * 0.38, math.sin(a) * 0.38, -0.05 + 0.08 * i), rot=(0.3, 0, a))

    # elevating frame: +X is the bore axis
    E = grp('elev', T, loc=(0, 0, pz), rot=(0, -e, 0))
    xlathe([(0.355, -0.08), (0.4, -0.06), (0.4, 0.24), (0.355, 0.26)], 'bronze', segs=14, cap=False, parent=E, name='sleeve')
    xband(0.39, 0.425, -0.03, 0.04, 'brass', parent=E); xband(0.39, 0.425, 0.15, 0.22, 'brass', parent=E)
    for s in (-1, 1):                                          # recoil cylinders on top of the sleeve
        xlathe([(0.0, -0.1), (0.065, -0.08), (0.07, 0.3), (0.045, 0.32)], 'brass', segs=8, parent=E, loc=(0, s * 0.2, 0.41))
    jx, jz = 0.2 * ce + 0.42 * se, pz + 0.2 * se - 0.42 * ce   # screw jack: turntable → lug under the sleeve (turret space)
    tube([(0.4, 0, 0.13), (jx, 0, jz)], 0.05, 'brass', parent=T, sides=6, name='jack')
    lathe([(0.11, 0), (0.12, 0.05), (0.07, 0.09)], 'bronze', segs=8, parent=T, loc=(0.4, 0, 0.13))

    def gun(name, prof, bands, shell, rod_x, recoil, **lv):
        """One casting of the tube: bronze body, brass reinforcing bands, the shell seated in the bore, piston rods."""
        g = grp(name, E, recoil=recoil, **lv)
        xlathe(prof, 'bronze', segs=14, parent=g, name=name + '_tube')
        for r0, r1, x0, x1 in bands: xband(r0, r1, x0, x1, 'brass', parent=g)
        for s in (-1, 1):                                      # piston rods from the recoil cylinders to a lug on the chase
            tube([(0.28, s * 0.2, 0.41), (rod_x, s * 0.2, 0.41)], 0.03, 'steel', parent=g, sides=5)
            box((0.08, 0.11, 0.18), 'brass', bevel=0, parent=g, loc=(rod_x, s * 0.2, 0.36))
        r, x0 = shell                                          # the next shell: a glowing ogive low in the bore
        xlathe([(r, x0), (r * 0.94, x0 + 0.1), (r * 0.6, x0 + 0.24), (0, x0 + 0.3)], 'glow_arcane', segs=10, parent=g, name=name + '_shell', glow=1.0)
        return g

    gun('gun_a', [(0, -0.34), (0.08, -0.33), (0.11, -0.28), (0.07, -0.24), (0.2, -0.22), (0.3, -0.14), (0.345, -0.02), (0.345, 0.3), (0.31, 0.34),
                  (0.29, 0.66), (0.37, 0.76), (0.37, 0.86), (0.33, 0.89), (0.25, 0.89), (0.23, 0.42)],
        [(0.3, 0.345, 0.44, 0.52), (0.36, 0.395, 0.78, 0.86)], (0.23, 0.44), 0.48, 0.2, lv_max=1)
    gun('gun_b', [(0, -0.34), (0.09, -0.33), (0.12, -0.27), (0.08, -0.23), (0.2, -0.21), (0.3, -0.13), (0.345, -0.02), (0.345, 0.27), (0.44, 0.34),
                  (0.45, 0.46), (0.42, 0.5), (0.41, 0.84), (0.44, 0.88), (0.53, 0.98), (0.53, 1.08), (0.48, 1.11), (0.38, 1.11), (0.36, 0.56)],
        [(0.44, 0.48, 0.37, 0.47), (0.415, 0.445, 0.64, 0.71), (0.51, 0.555, 0.99, 1.08)], (0.36, 0.58), 0.6, 0.24, lv_min=2)
    grp('muzzle_a', E, loc=(0.95, 0, 0), lv_max=1); grp('muzzle_b', E, loc=(1.2, 0, 0), lv_min=2)

    def arming_ring(name, x, R, spin, n, w, **lv):
        """Rune ring hanging in front of the muzzle, turning about the bore axis; its violet keys flare as a shell passes."""
        g = grp(name, E, loc=(x, 0, 0), spin=spin, spin_axis='X', **lv)
        xband(R - w, R + w, -0.04, 0.04, 'brass', segs=18, inner=True, parent=g)
        keys = []
        for i in range(n):
            a = i * TAU / n
            keys.append(box((0.1, 0.13, 0.12), 'crystal_void', bevel=0, parent=g, loc=(0, math.cos(a) * (R + w + 0.03), math.sin(a) * (R + w + 0.03)), rot=(a - PI / 2, 0, 0)))
        fuse(keys, name + '_keys', glow=0.8)
        return g

    arming_ring('ring_a', 1.16, 0.5, 1.1, 4, 0.045, lv_max=1)
    arming_ring('ring_b', 1.32, 0.58, 1.1, 4, 0.05, lv_min=2)
    arming_ring('ring_c', 1.66, 0.4, -1.7, 3, 0.045, lv_min=3)
    m.export(OUT); return stats('arcane')


# ═════════════════════════ RAILGUN BASTION ═════════════════════════
def build_bastion():
    """Railgun Bastion — a fortress-mounted kinetic cannon.

    What it is: a small star fort (square basalt keep, four arrowhead corner bastions) carrying an armoured
    barbette; on its roller race turns a steel gun house with the weapon: two parallel rails clamped in brass
    yokes, the cyan arc gap glowing between them. There is no powder — capacitor jars on the roof dump their
    charge into the rails, the slug leaves flat and fast, and the whole rail pack slides back in the house.
    The back of the house overhangs as a counterweight, as on any real turret.

      L1  piercing slug — short rail pack, two capacitor jars, a commander's cupola and a signal mast
      L2  higher crit — a stereoscopic rangefinder bar across the roof (wide optics = precise fire), longer rails,
          four jars
      L3  impact shockwave — heavy rail pack with recoil cylinders and a muzzle brake; bolted steel plate on
          the keep; a taller fire-control mast
      L4  damage grows with every pierce — three accelerator hoops along the rails, big capacitor drums on
          both flanks of the house, mast raised again
      L5  global range — the "orbital relay": a monstrous rail pack with four hoops, an armoured capacitor
          bustle and a relay dish with a charged focus orb that spots targets anywhere on the field
    """
    m = Model('bastion'); B = m.base
    prism(4, 0.97, 0.16, 'stone_dark', r_top=0.95, parent=B, rot=(0, 0, PI / 4))
    prism(4, 0.9, 0.38, 'basalt', r_top=0.8, bevel=0.04, parent=B, loc=(0, 0, 0.14), rot=(0, 0, PI / 4))
    for i in range(4):                                         # arrowhead corner bastions with brass caps
        a = PI / 4 + i * PI / 2; x, y = math.cos(a) * 0.73, math.sin(a) * 0.73
        prism(4, 0.27, 0.68, 'basalt', r_top=0.21, bevel=0.03, parent=B, loc=(x, y, 0), rot=(0, 0, PI / 4))
        prism(4, 0.23, 0.07, 'brass', r_top=0.21, bevel=0, parent=B, loc=(x, y, 0.68), rot=(0, 0, PI / 4))
        prism(4, 0.17, 0.14, 'stone_dark', r_top=0.04, bevel=0, parent=B, loc=(x, y, 0.75), rot=(0, 0, PI / 4))
    prism(8, 0.63, 0.52, 'basalt', r_top=0.57, bevel=0.03, parent=B, loc=(0, 0, 0.5), rot=(0, 0, PI / 8), name='barbette')
    band(0.6, 0.64, 0.7, 0.79, 'brass', segs=8, parent=B, rot=(0, 0, PI / 8))
    band(0.48, 0.6, 1.0, 1.06, 'steel', segs=16, parent=B, name='race')
    arm = grp('keep_armour', B, lv_min=3)                      # L3+: plate bolted over the keep walls
    for i in range(4):
        a = i * PI / 2; ca, sa = math.cos(a), math.sin(a)
        box((0.07, 0.62, 0.34), 'steel', bevel=0.015, parent=arm, loc=(ca * 0.625, sa * 0.625, 0.33), rot=(0, -0.25, a))
        for dy in (-0.22, 0.22): prism(6, 0.05, 0.04, 'brass', bevel=0, parent=arm, loc=(ca * 0.665 - sa * dy, sa * 0.665 + ca * dy, 0.36), rot=(0, PI / 2 - 0.25, a))

    T = m.make_turret(1.06)
    house = [(-0.78, 0.0), (0.2, 0.0), (0.34, 0.2), (0.1, 0.66), (-0.62, 0.66), (-0.78, 0.44)]
    plate(house, 0.82, 'steel', bevel=0.035, parent=T, rot=(PI / 2, 0, 0), name='house')
    box((0.12, 0.46, 0.36), 'dark_steel', bevel=0.02, parent=T, loc=(0.25, 0, 0.36), rot=(0, 0.48, 0))        # mantlet
    for s in (-1, 1):                                          # brass edge strips: the house is plate riveted to a frame
        beam((0.34, s * 0.415, 0.2), (0.1, s * 0.415, 0.66), 0.05, 'brass', bevel=0, parent=T)
        beam((0.1, s * 0.415, 0.665), (-0.62, s * 0.415, 0.665), 0.05, 'brass', bevel=0, parent=T)
    lathe([(0.19, 0), (0.2, 0.08), (0.15, 0.17), (0.05, 0.2)], 'brass', segs=10, parent=T, loc=(-0.1, -0.17, 0.66), name='cupola')
    box((0.1, 0.16, 0.05), 'glow_plasma', bevel=0, parent=T, loc=(0.06, -0.17, 0.75), name='vision_slit')

    def jar(x, y, parent, k=1.0):
        lathe([(0.1 * k, 0), (0.11 * k, 0.04), (0.11 * k, 0.24 * k), (0.07 * k, 0.29 * k), (0.035, 0.31 * k), (0.035, 0.37 * k)], 'shell_blue', segs=8, parent=parent, loc=(x, y, 0.66))
        band(0.105 * k, 0.125 * k, 0.1 * k, 0.15 * k, 'brass', segs=8, parent=parent, loc=(x, y, 0.66))
        return sphere(0.055, 'glow_plasma', segs=6, rings=4, parent=parent, loc=(x, y, 0.66 + 0.4 * k))
    tops = [jar(-0.45, s * 0.28, T) for s in (-1, 1)]
    fuse(tops, 'jar_tops_1', glow=1.0)
    j2 = grp('jars2', T, lv_min=2)
    fuse([jar(-0.45, s * 0.095, j2) for s in (-1, 1)], 'jar_tops_2', glow=1.0)
    rf = grp('rangefinder', T, lv_min=2)                       # L2+: stereoscopic rangefinder
    tube([(0.0, -0.66, 0.82), (0.0, 0.66, 0.82)], 0.07, 'steel', parent=rf, sides=8)
    box((0.16, 0.2, 0.12), 'steel', bevel=0.015, parent=rf, loc=(0.0, 0.1, 0.72))
    for s in (-1, 1):
        box((0.2, 0.14, 0.18), 'brass', bevel=0.02, parent=rf, loc=(0.02, s * 0.66, 0.82))
        box((0.03, 0.09, 0.1), 'glow_plasma', bevel=0, parent=rf, loc=(0.125, s * 0.66, 0.82))
    # masts: signal mast (L1–2), fire-control mast with yards (L3–4), raised again at L4
    ma = grp('mast_a', T, lv_max=2)
    tube([(-0.2, 0.26, 0.66), (-0.2, 0.26, 1.2)], 0.03, 'steel', parent=ma, sides=5, r_end=0.02)
    crystal(0.05, 0.14, 'brass', sides=4, parent=ma, loc=(-0.2, 0.26, 1.18))
    mb = grp('mast_b', T, lv_min=3, lv_max=4)
    tube([(-0.2, 0.26, 0.66), (-0.2, 0.26, 1.62)], 0.04, 'steel', parent=mb, sides=6, r_end=0.025)
    tube([(-0.2, 0.0, 1.3), (-0.2, 0.52, 1.3)], 0.025, 'steel', parent=mb, sides=5)
    lathe([(0.1, 0), (0.12, 0.03), (0.12, 0.1), (0.05, 0.14)], 'brass', segs=8, parent=mb, loc=(-0.2, 0.26, 1.42))     # crow's-nest director
    fuse([sphere(0.05, 'glow_plasma', segs=6, rings=4, parent=mb, loc=(-0.2, y, 1.3)) for y in (0.0, 0.52)], 'yard_lamps', glow=0.6)
    mc = grp('mast_c', T, lv_min=4, lv_max=4)
    tube([(-0.2, 0.26, 1.6), (-0.2, 0.26, 1.98)], 0.025, 'steel', parent=mc, sides=5)
    tube([(-0.2, 0.08, 1.78), (-0.2, 0.44, 1.78)], 0.02, 'steel', parent=mc, sides=5)
    crystal(0.05, 0.16, 'brass', sides=4, parent=mc, loc=(-0.2, 0.26, 1.94))
    # L4+: capacitor drums slung on both flanks
    fl = grp('flank_caps', T, lv_min=4); bands = []
    for s in (-1, 1):
        xlathe([(0.0, -0.68), (0.13, -0.66), (0.17, -0.6), (0.17, -0.12), (0.13, -0.06), (0.0, -0.04)], 'shell_blue', segs=10, parent=fl, loc=(0, s * 0.56, 0.3))
        for x in (-0.58, -0.14): xband(0.165, 0.19, x - 0.03, x + 0.03, 'brass', segs=10, parent=fl, loc=(0, s * 0.56, 0.3))
        bands.append(xband(0.165, 0.185, -0.4, -0.32, 'glow_plasma', segs=10, parent=fl, loc=(0, s * 0.56, 0.3)))
        box((0.3, 0.1, 0.08), 'steel', bevel=0, parent=fl, loc=(-0.36, s * 0.43, 0.4))
    fuse(bands, 'drum_glow', glow=1.0)
    # L5: orbital relay — armoured bustle, lattice mast, dish and focus orb
    rl = grp('relay', T, lv_min=5)
    box((0.4, 0.6, 0.46), 'steel', bevel=0.04, parent=rl, loc=(-0.94, 0, 0.3))
    box((0.42, 0.2, 0.1), 'brass', bevel=0.01, parent=rl, loc=(-0.94, 0, 0.55))
    for s in (-1, 1): tube([(-0.9, s * 0.24, 0.5), (-0.5, 0, 1.7)], 0.03, 'steel', parent=rl, sides=5)
    tube([(-0.2, 0.26, 0.66), (-0.5, 0, 1.7)], 0.03, 'steel', parent=rl, sides=5)
    tube([(-0.5, 0, 1.6), (-0.5, 0, 1.95)], 0.05, 'steel', parent=rl, sides=6)
    dish = grp('dish', rl, loc=(-0.5, 0, 1.95), rot=(0, rad(-22), 0))
    lathe([(0.0, 0.02), (0.22, 0.05), (0.4, 0.14), (0.52, 0.28), (0.55, 0.28), (0.42, 0.1), (0.22, 0.0), (0.0, -0.03)], 'steel', segs=14, parent=dish)
    band(0.52, 0.57, 0.26, 0.3, 'brass', segs=14, parent=dish)
    for i in range(3):
        a = i * TAU / 3; tube([(math.cos(a) * 0.45, math.sin(a) * 0.45, 0.22), (0, 0, 0.62)], 0.018, 'brass', parent=dish, sides=4)
    orb = grp('orb', dish, loc=(0, 0, 0.72), bob=0.04, bob_speed=2.2)
    sphere(0.15, 'glow_plasma', segs=10, rings=7, parent=orb, glow=1.0, pulse=0.1, name='focus_orb')
    oring = grp('orb_ring', orb, spin=2.0); torus(0.24, 0.022, 'brass', segs=14, tube=4, parent=oring, arc=0.8)

    E = grp('elev', T, loc=(0.2, 0, 0.36), rot=(0, rad(-5), 0))

    def gun(name, L, wy, hz, gz, clamps, recoil, heavy=0, hoops=0, **lv):
        """Rail pack: two steel rails, the glowing arc gap between them, brass yokes; +X is the line of fire."""
        g = grp(name, E, recoil=recoil, **lv)
        for s in (-1, 1): box((L, wy, hz), 'steel', bevel=0.015, parent=g, loc=(L / 2, 0, s * gz))
        box((0.12, wy * 0.8, hz * 0.8), 'dark_steel', bevel=0, parent=g, loc=(L + 0.04, 0, gz), rot=(0, 0.5, 0))    # flared rail tips
        box((0.12, wy * 0.8, hz * 0.8), 'dark_steel', bevel=0, parent=g, loc=(L + 0.04, 0, -gz), rot=(0, -0.5, 0))
        for i in range(clamps):
            x = 0.16 + (L - 0.3) * i / max(1, clamps - 1)
            box((0.08, wy + 0.1, 2 * gz + hz + 0.08), 'brass', bevel=0.012, parent=g, loc=(x, 0, 0))
        if heavy:
            for s in (-1, 1):                                  # recoil cylinders + muzzle-brake cheeks
                tube([(-0.05, s * (wy / 2 + 0.09), 0), (L * 0.5, s * (wy / 2 + 0.09), 0)], 0.05 * heavy, 'steel', parent=g, sides=6)
                box((0.24, 0.045, 2 * gz + hz + 0.1), 'dark_steel', bevel=0.01, parent=g, loc=(L - 0.08, s * (wy / 2 + 0.05), 0))
        gl = [box((L - 0.06, wy * 0.42, 2 * gz - hz + 0.01), 'glow_plasma', bevel=0, parent=g, loc=(L / 2, 0, 0))]
        R = gz + hz + 0.07
        for i in range(hoops): gl.append(torus(R, 0.032, 'glow_plasma', segs=12, tube=4, parent=g, loc=(0.32 + (L - 0.5) * i / max(1, hoops - 1), 0, 0), rot=(0, PI / 2, 0)))
        fuse(gl, name + '_arc', glow=1.0)
        grp('muzzle_' + name[-1], E, loc=(L + 0.1, 0, 0), **lv)
        return g

    gun('gun_a', 0.74, 0.11, 0.07, 0.085, 2, 0.2, lv_max=1)
    gun('gun_b', 0.94, 0.11, 0.07, 0.085, 3, 0.22, lv_min=2, lv_max=2)
    gun('gun_c', 1.04, 0.15, 0.09, 0.11, 3, 0.26, heavy=1, lv_min=3, lv_max=3)
    gun('gun_d', 1.04, 0.15, 0.09, 0.11, 3, 0.26, heavy=1, hoops=3, lv_min=4, lv_max=4)
    gun('gun_e', 1.06, 0.2, 0.12, 0.15, 4, 0.34, heavy=1.4, hoops=4, lv_min=5)
    m.export(OUT); return stats('bastion')


# ═════════════════════════ TESLA NEXUS ═════════════════════════
def build_nexus():
    """Tesla Nexus — a capacitor spire.

    What it is: a resonant transformer built like the real thing. A fat copper primary spiral sits on ceramic
    stand-offs round the foot of a fluted ceramic insulator; above it the tightly wound copper secondary rises
    to a spun-brass toroid that stores the charge until it jumps. A Jacob's ladder on the front and a rotary
    spark gap on the flank are the switchgear — they are what you see working between shots. It does not aim:
    the bolt leaves the top electrode in whatever direction the nearest slime is.

      L1  chain of 4 — one coil, one toroid, a discharge ball on a short finial
      L2  more jumps + stun — a second, smaller toroid stage on a ceramic neck; two Leyden jars for the extra charge
      L3  forked bolts — three copper discharge horns branch from the top stage, each with its own ball
      L4  standing static field — three satellite pylons on the hexagon's corners carry a charged ring that
          circles the spire; a third stage raises the tip
      L5  Storm Lord — the storm engine: lightning rods on the pylons and a floating charged orb in a turning
          cage of copper arc rods, drawing strikes out of the sky
    """
    m = Model('nexus'); B = m.base
    prism(6, 1.0, 0.16, 'stone_dark', r_top=0.98, parent=B)
    prism(6, 0.93, 0.36, 'basalt', r_top=0.8, bevel=0.04, parent=B, loc=(0, 0, 0.14))
    band(0.3, 0.42, 0.5, 0.56, 'brass', segs=12, parent=B)
    # primary: 2.5 turns of heavy copper bar on three ceramic stand-offs
    n = 20; tube([(math.cos(t / 8 * TAU) * (0.68 - 0.17 * t / n), math.sin(t / 10 * TAU) * (0.68 - 0.17 * t / n), 0.6 + 0.2 * t / n) for t in range(n + 1)], 0.05, 'copper', parent=B, sides=4, name='primary')
    for i in range(3):
        a = i * TAU / 3 + 0.5; lathe([(0.07, 0.5), (0.09, 0.53), (0.05, 0.6), (0.07, 0.66), (0.04, 0.74)], 'marble', segs=6, parent=B, loc=(math.cos(a) * 0.6, math.sin(a) * 0.6, 0))
    # insulator, secondary, first toroid
    lathe([(0.3, 0.5), (0.3, 0.56)] + ridges(0.17, 0.56, 1.08, 4, 0.11) + [(0.19, 1.08), (0.19, 1.12)], 'marble', segs=10, parent=B, name='insulator')
    lathe([(0.2, 1.12), (0.2, 1.17)] + ridges(0.15, 1.17, 1.74, 7, 0.03, lip=0.9) + [(0.2, 1.74), (0.2, 1.8), (0.1, 1.84)], 'copper', segs=10, parent=B, name='secondary')
    band(0.19, 0.22, 1.1, 1.18, 'brass', segs=12, parent=B); band(0.19, 0.22, 1.73, 1.81, 'brass', segs=12, parent=B)
    torus(0.4, 0.13, 'brass', segs=16, tube=6, parent=B, loc=(0, 0, 1.92), name='toroid')
    lathe([(0.3, 1.9), (0.1, 1.98), (0.1, 2.0)], 'brass', segs=10, parent=B, cap=False)                      # spun dish closing the toroid
    f1 = grp('finial', B, lv_max=1)
    lathe([(0.1, 1.98), (0.06, 2.05), (0.035, 2.25)], 'brass', segs=8, parent=f1)
    sphere(0.1, 'glow_electric', segs=8, rings=6, parent=f1, loc=(0, 0, 2.32), glow=1.0, pulse=0.1, name='ball_1')
    grp('muzzle_1', B, loc=(0, 0, 2.32), lv_max=1)
    # Jacob's ladder on the front (-Y faces the camera): the arc climbs the horns
    jl = grp('ladder', B, loc=(0, -0.78, 0.5))
    for s in (-1, 1):
        lathe([(0.07, 0), (0.08, 0.04), (0.05, 0.12), (0.07, 0.16)], 'marble', segs=6, parent=jl, loc=(s * 0.1, 0, 0))
        tube([(s * 0.1, 0, 0.16), (s * 0.07, 0, 0.36), (s * 0.12, 0, 0.6), (s * 0.27, 0, 0.84)], 0.028, 'copper', parent=jl, sides=5)
    tube([(-0.1, 0, 0.5), (-0.04, 0, 0.55), (0.02, 0, 0.47), (0.1, 0, 0.52)], 0.03, 'glow_electric', parent=jl, sides=4, name='arc', glow=1.0, bob=0.1, bob_speed=5.0)
    # rotary spark gap on the flank: studded brass rotor between two fixed electrodes
    rg = grp('rotary', B, loc=(-0.74, 0.3, 0.5), rot=(0, 0, rad(158)))
    box((0.2, 0.16, 0.12), 'basalt', bevel=0.02, parent=rg, loc=(0, 0, 0.06))
    for s in (-1, 1): box((0.05, 0.05, 0.3), 'brass', bevel=0, parent=rg, loc=(0, s * 0.1, 0.25))
    rot = grp('rotor', rg, loc=(0, 0, 0.33), spin=7.0, spin_axis='Y')
    gear(6, 0.15, 0.04, 'brass', parent=rot, rot=(PI / 2, 0, 0), tooth=0.3)
    # L2+: second stage and Leyden jars
    s2 = grp('stage2', B, lv_min=2)
    lathe([(0.1, 1.98)] + ridges(0.08, 2.0, 2.3, 2, 0.07) + [(0.1, 2.3), (0.1, 2.34)], 'marble', segs=8, parent=s2)
    torus(0.29, 0.1, 'brass', segs=14, tube=5, parent=s2, loc=(0, 0, 2.42))
    lathe([(0.2, 2.4), (0.08, 2.48), (0.05, 2.56), (0.03, 2.72)], 'brass', segs=8, parent=s2)
    for a in (rad(30), rad(150)):
        x, y = math.cos(a) * 0.72, math.sin(a) * 0.72
        lathe([(0.13, 0.5), (0.14, 0.54), (0.14, 0.82), (0.09, 0.9), (0.05, 0.92), (0.05, 1.0)], 'glass', segs=8, parent=s2, loc=(x, y, 0))
        band(0.135, 0.155, 0.56, 0.74, 'brass', segs=8, parent=s2, loc=(x, y, 0))
        sphere(0.07, 'brass', segs=6, rings=4, parent=s2, loc=(x, y, 1.03))
        tube([(x, y, 1.03), (x * 0.6, y * 0.6, 1.2), (x * 0.28, y * 0.28, 1.14)], 0.02, 'copper', parent=s2, sides=4)
    b2 = grp('ball2', B, lv_min=2, lv_max=3)
    sphere(0.1, 'glow_electric', segs=8, rings=6, parent=b2, loc=(0, 0, 2.78), glow=1.0, pulse=0.1, name='ball_2')
    grp('muzzle_2', B, loc=(0, 0, 2.78), lv_min=2, lv_max=3)
    # L3+: three forked discharge horns
    fk = grp('fork', B, lv_min=3); balls = []
    for i in range(3):
        a = rad(30) + i * TAU / 3; ca, sa = math.cos(a), math.sin(a)
        tube([(ca * r, sa * r, z) for r, z in ((0.3, 2.44), (0.6, 2.42), (0.84, 2.6), (0.9, 2.9))], 0.045, 'copper', parent=fk, sides=5, r_end=0.025)
        balls.append(sphere(0.075, 'glow_electric', segs=6, rings=4, parent=fk, loc=(ca * 0.9, sa * 0.9, 2.95)))
    fuse(balls, 'fork_balls', glow=1.0)
    # L4+: satellite pylons, field ring, third stage
    py = grp('pylons', B, lv_min=4)
    for i in range(3):
        a = rad(90) + i * TAU / 3; x, y = math.cos(a) * 0.76, math.sin(a) * 0.76
        lathe([(0.13, 0.5), (0.13, 0.55)] + ridges(0.07, 0.55, 1.2, 3, 0.06) + [(0.08, 1.2), (0.08, 1.26)], 'marble', segs=6, parent=py, loc=(x, y, 0))
        sphere(0.11, 'brass', segs=6, rings=4, parent=py, loc=(x, y, 1.34))
    fr = grp('field_ring', B, loc=(0, 0, 1.56), lv_min=4, spin=1.3)
    parts = [torus(0.78, 0.032, 'glow_plasma', segs=20, tube=3, parent=fr)]
    for i in range(6): a = i * TAU / 6; parts.append(sphere(0.075, 'glow_plasma', segs=6, rings=4, parent=fr, loc=(math.cos(a) * 0.78, math.sin(a) * 0.78, 0)))
    fuse(parts, 'field', glow=0.8)
    s3 = grp('stage3', B, lv_min=4)
    torus(0.2, 0.075, 'brass', segs=10, tube=5, parent=s3, loc=(0, 0, 2.84))
    lathe([(0.1, 2.84), (0.05, 2.92), (0.03, 3.04)], 'brass', segs=8, parent=s3)
    b3 = grp('ball3', B, lv_min=4, lv_max=4)
    sphere(0.11, 'glow_electric', segs=8, rings=6, parent=b3, loc=(0, 0, 3.1), glow=1.0, pulse=0.1, name='ball_3')
    grp('muzzle_3', B, loc=(0, 0, 3.1), lv_min=4, lv_max=4)
    # L5: storm engine
    st = grp('storm', B, lv_min=5); tips = []
    for i in range(3):
        a = rad(90) + i * TAU / 3; x, y = math.cos(a) * 0.76, math.sin(a) * 0.76
        tube([(x, y, 1.4), (x, y, 2.25)], 0.03, 'copper', parent=st, sides=5, r_end=0.015)
        tips.append(crystal(0.05, 0.2, 'glow_electric', sides=4, parent=st, loc=(x, y, 2.2)))
    fuse(tips, 'rod_tips', glow=1.0)
    orb = grp('orb', B, loc=(0, 0, 3.32), lv_min=5, bob=0.05, bob_speed=2.0)
    sphere(0.25, 'glow_electric', segs=12, rings=8, parent=orb, glow=1.0, pulse=0.09, name='storm_orb')
    cg = grp('cage', orb, spin=1.6)
    for i in range(3):
        a = i * TAU / 3
        tube([(math.cos(a) * 0.42 * math.cos(t), math.sin(a) * 0.42 * math.cos(t), 0.42 * math.sin(t)) for t in (-1.2, -0.6, 0, 0.6, 1.2)], 0.028, 'copper', parent=cg, sides=4)
    torus(0.42, 0.025, 'glow_plasma', segs=16, tube=4, parent=cg, glow=0.8, name='cage_ring')
    grp('muzzle_5', B, loc=(0, 0, 3.32), lv_min=5)
    m.export(OUT); return stats('nexus')


# ═════════════════════════ INFERNO FORGE ═════════════════════════
def build_inferno():
    """Inferno Forge — a furnace that throws its fire as a beam.

    What it is: a round basalt hearth with leather bellows forcing air in at the foot; on it turns the furnace
    itself, an iron-hooped drum with an open crucible mouth on top (you look straight down into the melt from
    the game camera). The heat leaves through a copper focusing nozzle carried in a brass yoke on the front;
    the exhaust leaves through stacks on the back, which is also what balances the nozzle. Copper is used
    wherever the machine runs hot.

      L1  single beam — one bellows, one stack, plain nozzle
      L2  hotter, faster ramp — second bellows, twin taller stacks, copper heat-sink fins on both flanks, the
          hearth channel fills with melt
      L3  beam splits — a brass splitter head with two lenses on the nozzle; a crown of prongs lifts a ball of
          melt out of the crucible
      L4  molten pools — the crucible overflows: melt runs down four spillways into the hearth channel and out
          of brass pouring spouts; heat-shield collar; stacks raised
      L5  Solar Lance — a small sun held over the crucible inside a turning ring of gold mirror petals, and a
          long three-lens lance in place of the nozzle
    """
    m = Model('inferno'); B = m.base
    prism(12, 1.0, 0.16, 'stone_dark', r_top=0.98, bevel=0.02, parent=B)
    prism(12, 0.94, 0.32, 'basalt', r_top=0.87, bevel=0.03, parent=B, loc=(0, 0, 0.14))
    band(0.66, 0.8, 0.44, 0.475, 'iron', segs=18, parent=B, lv_max=1, name='channel_cold')
    band(0.66, 0.8, 0.44, 0.485, 'glow_fire', segs=18, parent=B, lv_min=2, name='channel_melt', glow=0.6)

    def bellows(a, **lv):
        """Wedge bellows: two boards, pleated leather, brass tuyère into the hearth. Breathes (pulse) about its nozzle."""
        g = grp('bellows', B, loc=(math.cos(a) * 0.76 + math.sin(a) * 0.2, math.sin(a) * 0.76 - math.cos(a) * 0.2, 0.5), rot=(0, 0, a + PI / 2), pulse=0.07, **lv)
        box((0.4, 0.26, 0.04), 'wood_dark', bevel=0.01, parent=g, loc=(0.22, 0, 0.0))
        box((0.42, 0.26, 0.04), 'wood_dark', bevel=0.01, parent=g, loc=(0.22, 0, 0.2), rot=(0, -0.3, 0))
        for i in range(3): box((0.36 - 0.05 * i, 0.22 + 0.03 * (i % 2), 0.05), 'leather', bevel=0, parent=g, loc=(0.23, 0, 0.045 + 0.05 * i), rot=(0, -0.1 * (i + 1) + 0.03, 0))
        tube([(0.04, 0, 0.05), (-0.06, 0, 0.05), (-0.1, 0.14, 0.05)], 0.05, 'brass', parent=g, sides=5)   # tuyère elbow into the hearth
        return g
    bellows(rad(232)); bellows(rad(308), lv_min=2)
    sp = grp('spouts', B, lv_min=4); pours = []                # L4+: pouring spouts and the melt running out of them
    for a in (rad(180), rad(270), rad(0)):
        ca, sa = math.cos(a), math.sin(a)
        box((0.22, 0.16, 0.1), 'brass', bevel=0.015, parent=sp, loc=(ca * 0.86, sa * 0.86, 0.44), rot=(0, 0.25, a))
        pours.append(box((0.07, 0.08, 0.4), 'glow_fire', bevel=0, parent=sp, loc=(ca * 0.955, sa * 0.955, 0.22), rot=(0, 0, a)))

    T = m.make_turret(0.46)
    lathe([(0.58, 0.0), (0.6, 0.05), (0.56, 0.1), (0.53, 0.62), (0.57, 0.66), (0.57, 0.76), (0.48, 0.9), (0.38, 0.98), (0.38, 1.04), (0.3, 1.04), (0.27, 0.86)],
          'basalt', segs=16, parent=T, name='drum')
    band(0.545, 0.585, 0.26, 0.34, 'brass', segs=16, parent=T); band(0.56, 0.6, 0.66, 0.76, 'brass', segs=16, parent=T)
    band(0.29, 0.4, 1.0, 1.06, 'brass', segs=14, parent=T, name='mouth_rim')
    lathe([(0.0, 0.9), (0.29, 0.88)], 'glow_fire', segs=14, parent=T, cap=False, name='melt', glow=1.0)
    # fire door on the camera-side flank is pointless on a turning drum; instead a door on the back under the stacks
    box((0.08, 0.3, 0.3), 'iron', bevel=0.02, parent=T, loc=(-0.54, 0, 0.36))
    box((0.03, 0.16, 0.12), 'glow_fire', bevel=0, parent=T, loc=(-0.585, 0, 0.36))

    def stack(g, y, top):
        """Exhaust stack with a flared cap; the embers at its mouth are the only light on the back of the furnace."""
        lathe([(0.13, 0.5), (0.13, 0.7), (0.11, top - 0.16), (0.15, top - 0.12), (0.15, top), (0.1, top), (0.09, top - 0.1)], 'iron', segs=8, parent=g, loc=(-0.4, y, 0))
        band(0.115, 0.14, 0.95, 1.02, 'brass', segs=8, parent=g, loc=(-0.4, y, 0))
        lathe([(0.0, top - 0.04), (0.1, top - 0.05)], 'glow_ember', segs=8, cap=False, parent=g, loc=(-0.4, y, 0))
    stack(grp('stack_1', T, lv_max=1), 0.0, 1.86)
    for top, lo, hi in ((2.08, 2, 2), (2.36, 3, 3), (2.62, 4, 5)):                                           # twin stacks, raised with every Mark
        g = grp('stacks_%d' % lo, T, lv_min=lo, lv_max=hi)
        for sy in (-1, 1): stack(g, sy * 0.2, top)
    # L2+: copper heat-sink fins on both flanks
    hs = grp('heatsinks', T, lv_min=2)
    for s in (-1, 1):
        box((0.3, 0.1, 0.52), 'iron', bevel=0.01, parent=hs, loc=(-0.02, s * 0.56, 0.4))
        for i in range(5): box((0.38, 0.2, 0.045), 'copper', bevel=0, parent=hs, loc=(-0.02, s * 0.66, 0.2 + i * 0.1))
    # nozzle yoke (brass fork from the drum) and the nozzle, tipped a little down at the road
    for s in (-1, 1): beam((0.36, s * 0.3, 0.5), (0.7, s * 0.27, 0.7), 0.09, 'brass', bevel=0.015, parent=T)
    tube([(0.68, -0.3, 0.7), (0.68, 0.3, 0.7)], 0.05, 'iron', parent=T, sides=6)
    N = grp('nozzle', T, loc=(0.68, 0, 0.7), rot=(0, rad(7), 0))
    xlathe([(0.0, -0.3), (0.17, -0.28), (0.24, -0.16), (0.24, 0.02), (0.2, 0.1)], 'copper', segs=12, parent=N, name='breech')
    xband(0.235, 0.265, -0.1, -0.02, 'brass', segs=12, parent=N)
    na = grp('nozzle_a', N, lv_max=2, recoil=0.05)
    xlathe([(0.2, 0.08), (0.13, 0.36), (0.16, 0.4), (0.16, 0.5), (0.11, 0.52)], 'copper', segs=12, parent=na)
    xband(0.15, 0.18, 0.4, 0.48, 'brass', segs=12, parent=na)
    xlathe([(0.11, 0.5), (0.07, 0.56), (0.0, 0.58)], 'glow_fire', segs=10, parent=na, name='lens_a', glow=1.2)
    grp('muzzle_a', N, loc=(0.58, 0, 0), lv_max=2)
    nb = grp('nozzle_b', N, lv_min=3, lv_max=4, recoil=0.05)   # L3–4: splitter head, two lenses on a brass fork
    xlathe([(0.2, 0.08), (0.14, 0.3), (0.17, 0.34), (0.17, 0.4), (0.1, 0.42)], 'copper', segs=12, parent=nb)
    lens = []
    for s in (-1, 1):
        tube([(0.38, 0, 0), (0.48, s * 0.16, 0), (0.56, s * 0.17, 0)], 0.05, 'brass', parent=nb, sides=5)
        xband(0.08, 0.115, 0.5, 0.57, 'brass', segs=8, parent=nb, loc=(0, s * 0.17, 0))
        lens.append(xlathe([(0.085, 0.53), (0.05, 0.6), (0.0, 0.62)], 'glow_fire', segs=8, parent=nb, loc=(0, s * 0.17, 0)))
    fuse(lens, 'lens_b', glow=1.2)
    grp('muzzle_b', N, loc=(0.62, 0, 0), lv_min=3, lv_max=4)
    nc = grp('nozzle_c', N, lv_min=5, recoil=0.06)             # L5: the lance — three stepped lens rings
    xlathe([(0.2, 0.08), (0.15, 0.3), (0.12, 0.56), (0.08, 0.58)], 'copper', segs=12, parent=nc)
    rings = []
    for i, (x, r) in enumerate(((0.22, 0.22), (0.39, 0.19), (0.56, 0.16))):
        xband(r - 0.04, r, x - 0.035, x + 0.035, 'gold', segs=12, inner=True, parent=nc)
        rings.append(xlathe([(r - 0.04, x), (0.0, x + 0.01)] if i < 2 else [(r - 0.04, x), (0.06, x + 0.07), (0.0, x + 0.09)], 'glow_fire', segs=10, cap=False, parent=nc))
    fuse(rings, 'lens_c', glow=1.2)
    grp('muzzle_c', N, loc=(0.66, 0, 0), lv_min=5)
    # L3+: crucible crown — prongs lifting a ball of melt (L5 replaces the ball with the sun)
    cr = grp('crown', T, lv_min=3)
    for i in range(4):
        a = PI / 4 + i * PI / 2; ca, sa = math.cos(a), math.sin(a)
        tube([(ca * 0.36, sa * 0.36, 1.04), (ca * 0.44, sa * 0.44, 1.3), (ca * 0.3, sa * 0.3, 1.5)], 0.04, 'brass', parent=cr, sides=5, r_end=0.02)
    core = grp('core', T, loc=(0, 0, 1.42), lv_min=3, lv_max=4, bob=0.04, bob_speed=2.0)
    sphere(0.2, 'glow_ember', segs=10, rings=7, parent=core, glow=1.0, pulse=0.07, name='melt_ball')
    # L4+: overflow spillways down the drum and a heat-shield collar
    ov = grp('overflow', T, lv_min=4); runs = []
    for i in range(4):
        a = i * PI / 2 + 0.6; ca, sa = math.cos(a), math.sin(a)
        runs.append(tube([(ca * r, sa * r, z) for r, z in ((0.36, 1.05), (0.5, 0.92), (0.585, 0.76), (0.56, 0.3), (0.62, 0.04))], 0.04, 'glow_fire', parent=ov, sides=4))
    fuse(runs, 'spill', glow=0.7)
    for i in range(6):
        a = i * TAU / 6 + 0.1
        box((0.05, 0.34, 0.3), 'copper', bevel=0.012, parent=ov, loc=(math.cos(a) * 0.66, math.sin(a) * 0.66, 0.82), rot=(0, 0.35, a))
    # L5: solar array — sun, gold mirror petals turning round it
    so = grp('solar', T, loc=(0, 0, 2.62), lv_min=5)
    sun = grp('sun', so, bob=0.05, bob_speed=1.5)
    sphere(0.32, 'glow_ember', segs=12, rings=8, parent=sun, glow=1.0, pulse=0.06, name='sun')
    cor = grp('corona', sun, spin=1.2)
    fuse([cone(0.07, 0.2, 'glow_fire', segs=4, parent=cor, loc=(math.cos(i * TAU / 8) * 0.33, math.sin(i * TAU / 8) * 0.33, 0), rot=(0, PI / 2, i * TAU / 8)) for i in range(8)], 'flares', glow=1.0)
    pet = grp('petals', so, spin=-0.5)
    torus(0.54, 0.035, 'brass', segs=20, tube=4, parent=pet, loc=(0, 0, -0.3))
    for i in range(6):
        a = i * TAU / 6; ca, sa = math.cos(a), math.sin(a)
        plate([(-0.17, 0), (0.17, 0), (0.22, 0.34), (0, 0.5), (-0.22, 0.34)], 0.03, 'gold', bevel=0.008, parent=pet, loc=(ca * 0.54, sa * 0.54, -0.3), rot=(rad(62), 0, a - PI / 2))
    for i in range(4):                                          # struts carrying the petal ring from the crown prongs
        a = PI / 4 + i * PI / 2; tube([(math.cos(a) * 0.3, math.sin(a) * 0.3, -1.12), (math.cos(a) * 0.5, math.sin(a) * 0.5, -0.32)], 0.035, 'brass', parent=so, sides=4)
    m.export(OUT); return stats('inferno')


# ═════════════════════════ VOID ANNIHILATOR ═════════════════════════
def build_void():
    """Void Annihilator — a containment engine for something that should not be held.

    What it is: three knapped-obsidian claws rise from the corners of a triangular basalt dais and hook inward
    over a suspended black sphere; the bright ring turning round it is matter falling in. Nothing touches the
    sphere — the claws only define the cage. Brass gravity anchors clamp each claw to the dais, because the
    thing in the middle pulls. It does not aim: singularities are opened at a distance.

      L1  one small singularity — three claws, a small sphere, a single accretion ring
      L2  larger, stronger pull — taller claws veined with violet, a larger sphere with a second ring, heavier anchors
      L3  implosion — a brass gyroscope hoop turns round the core to trigger the collapse; three charge
          pylons stand between the claws; the dais cracks and glows
      L4  two at once — the core divides into a binary pair circling each other; shard talons float above the claw tips
      L5  Event Horizon — a third, larger sphere rides above the cage under a broken-reality crown of
          obsidian shards
    """
    m = Model('void'); B = m.base

    def tri(r, cut):
        return [(math.cos(rad(90 + 120 * k + s * cut)) * r, math.sin(rad(90 + 120 * k + s * cut)) * r) for k in range(3) for s in (-1, 1)]
    plate(tri(0.98, 17), 0.16, 'stone_dark', bevel=0.02, parent=B, loc=(0, 0, 0.08))
    plate(tri(0.93, 19), 0.3, 'basalt', bevel=0.04, parent=B, loc=(0, 0, 0.29))
    plate(tri(0.62, 30), 0.06, 'obsidian', bevel=0.015, parent=B, loc=(0, 0, 0.47), name='mirror')         # polished slab under the core
    band(0.3, 0.38, 0.49, 0.52, 'brass', segs=14, parent=B)
    cracks = []                                                # L3+: the dais splits under the load
    for i in range(6):
        a = rad(30 + 60 * i); r0, r1 = 0.4, (0.66 if i % 2 == 0 else 0.56)
        mid = (math.cos(a + 0.12) * (r0 + r1) / 2, math.sin(a + 0.12) * (r0 + r1) / 2, 0.505)
        cracks.append(beam((math.cos(a) * r0, math.sin(a) * r0, 0.505), mid, 0.04, 'crystal_void', bevel=0, parent=B))
        cracks.append(beam(mid, (math.cos(a - 0.05) * r1, math.sin(a - 0.05) * r1, 0.505), 0.03, 'crystal_void', bevel=0, parent=B))
    fuse(cracks, 'cracks', glow=0.8, lv_min=3)

    def claws(name, k, veins, **lv):
        """The three claws at scale k. Local +X of each claw points at the axis."""
        g = grp(name, B, **lv); vs = []
        path = [(0.0, 0.0), (-0.13, 0.5), (-0.12, 1.0), (0.06, 1.45), (0.36, 1.78), (0.56, 1.86)]
        wd = [0.44, 0.38, 0.3, 0.24, 0.15, 0.0]; th = [0.34, 0.28, 0.24, 0.19, 0.1, 0.0]
        for i in range(3):
            a = rad(90 + 120 * i); c = grp('claw', g, loc=(math.cos(a) * 0.71, math.sin(a) * 0.71, 0.42), rot=(0, 0, a + PI))
            fang([(x * k, z * k) for x, z in path], wd, th, 'obsidian', parent=c)
            box((0.44, 0.52, 0.2), 'brass', bevel=0.03, parent=c, loc=(-0.02, 0, 0.1))                         # gravity anchor
            box((0.3, 0.36, 0.09), 'brass', bevel=0.015, parent=c, loc=(-0.125 * k, 0, 0.8 * k), rot=(0, 0.03, 0))   # mid clamp
            if veins:
                vs.append(fang([(x * k + 0.13 - 0.02 * j, z * k) for j, (x, z) in enumerate(path[1:5])], [0.07] * 4, [0.06] * 4, 'crystal_void', parent=c))
                box((0.5, 0.2, 0.14), 'brass', bevel=0.02, parent=c, loc=(0.16, 0, 0.07))
        if vs: fuse(vs, name + '_veins', glow=0.8)
        return g
    claws('claws_1', 1.0, False, lv_max=1)
    claws('claws_2', 1.2, True, lv_min=2)

    def singularity(parent, r, R, tilt, spin, two=False, name='core'):
        """Black sphere + accretion ring (a broken bright band, so its turning shows)."""
        sphere(r, 'void_black', segs=12, rings=8, parent=parent, name=name + '_hole')
        tg = grp(name + '_tilt', parent, rot=tilt); sg = grp(name + '_disc', tg, spin=spin)
        parts = [torus(R, 0.045, 'glow_void', segs=20, tube=4, parent=sg, arc=0.86), sphere(0.07, 'glow_void', segs=6, rings=4, parent=sg, loc=(R, 0, 0))]
        if two: parts.append(lathe([(r * 1.12, 0.0), (R * 0.86, 0.0)], 'glow_void', segs=16, cap=False, parent=sg))
        return fuse(parts, name + '_ring', glow=1.0)

    c1 = grp('core_1', B, loc=(0, 0, 1.5), lv_max=1, bob=0.04, bob_speed=1.4)
    singularity(c1, 0.2, 0.36, (rad(22), rad(8), 0), 2.2)
    c2 = grp('core_2', B, loc=(0, 0, 1.62), lv_min=2, lv_max=3, bob=0.05, bob_speed=1.4)
    singularity(c2, 0.3, 0.52, (rad(22), rad(8), 0), 2.2, two=True)
    grp('muzzle_1', B, loc=(0, 0, 1.5), lv_max=1); grp('muzzle_2', B, loc=(0, 0, 1.62), lv_min=2)
    # L3+: gyroscope hoop and charge pylons
    gy = grp('gyro_tilt', B, loc=(0, 0, 1.62), rot=(rad(-58), rad(20), 0), lv_min=3)
    gs = grp('gyro', gy, spin=-1.1)
    torus(0.7, 0.04, 'brass', segs=24, tube=5, parent=gs)
    for i in range(4): a = i * PI / 2; box((0.12, 0.16, 0.12), 'brass', bevel=0.015, parent=gs, loc=(math.cos(a) * 0.7, math.sin(a) * 0.7, 0), rot=(0, 0, a))
    pyl = grp('pylons', B, lv_min=3)
    for i in range(3):
        a = rad(30 + 120 * i); x, y = math.cos(a) * 0.5, math.sin(a) * 0.5
        prism(4, 0.12, 0.5, 'obsidian', r_top=0.06, bevel=0.012, parent=pyl, loc=(x, y, 0.44), rot=(0, 0, a))
        prism(4, 0.14, 0.07, 'brass', bevel=0, parent=pyl, loc=(x, y, 0.44), rot=(0, 0, a))
        crystal(0.06, 0.22, 'crystal_void', sides=4, parent=pyl, loc=(x, y, 0.97))
    # L4+: binary pair in place of the single core
    bi = grp('binary', B, loc=(0, 0, 1.62), lv_min=4, spin=0.9)
    for s in (-1, 1):
        h = grp('half', bi, loc=(s * 0.3, 0, s * 0.07))
        singularity(h, 0.21, 0.36, (rad(30 * s), rad(12), 0), 2.6 * s, name='bin%d' % (s + 1))
    tal = grp('talons', B, lv_min=4, bob=0.05, bob_speed=1.1)
    for i in range(3):
        a = rad(90 + 120 * i); c = grp('talon', tal, loc=(math.cos(a) * 0.34, math.sin(a) * 0.34, 2.74), rot=(0, 0, a + PI))
        fang([(-0.1, 0.0), (-0.16, 0.22), (0.02, 0.48)], [0.0, 0.2, 0.0], [0.0, 0.15, 0.0], 'obsidian', parent=c)
        crystal(0.05, 0.16, 'crystal_void', sides=4, parent=c, loc=(-0.12, 0, -0.14))
    # L5: event horizon + broken-reality crown
    eh = grp('horizon', B, loc=(0, 0, 3.12), lv_min=5, bob=0.05, bob_speed=0.9)
    singularity(eh, 0.3, 0.52, (rad(-14), rad(10), 0), -1.8, two=True, name='eh')
    cw = grp('crown', eh, spin=0.4)
    for i in range(7):
        a = i * TAU / 7 + (0.2 if i % 2 else 0); R = 0.78 + 0.07 * (i % 3); h = 0.34 + 0.12 * (i % 3)
        fang([(0.0, -h * 0.35), (0.05, 0.0), (-0.02, h * 0.65)], [0.0, 0.17, 0.0], [0.0, 0.1, 0.0], 'obsidian', parent=cw, loc=(math.cos(a) * R, math.sin(a) * R, 0.12 + 0.07 * (i % 2)), rot=(0, 0.25, a + PI))
    fuse([crystal(0.045, 0.2, 'crystal_void', sides=4, parent=cw, loc=(math.cos(i * TAU / 7 + 0.45) * 0.72, math.sin(i * TAU / 7 + 0.45) * 0.72, -0.12)) for i in range(7)], 'crown_sparks', glow=0.6)
    m.export(OUT); return stats('void')


BUILDERS = {'arcane': build_arcane, 'bastion': build_bastion, 'nexus': build_nexus, 'inferno': build_inferno, 'void': build_void}

if __name__ == '__main__':
    ids = [a for a in sys.argv[1:] if a in BUILDERS] or list(BUILDERS)
    for i in ids: BUILDERS[i]()
