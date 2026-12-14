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
    for lv in range(1, 6):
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
    ob = grp('obelisks', B, lv_min=3)
    tips = grp('tips', B, lv_min=3, lv_max=3, bob=0.04, bob_speed=2.0)
    sad = grp('saddles', B, lv_min=4)
    for i in range(4):
        a = PI / 4 + i * PI / 2; ca, sa = math.cos(a), math.sin(a); x, y = ca * 0.82, sa * 0.82
        box((0.3, 0.32, 0.6), 'basalt', bevel=0.04, taper=0.84, parent=B, loc=(x, y, 0.3), rot=(0, 0, a))
        box((0.32, 0.35, 0.08), 'brass', bevel=0, parent=B, loc=(x, y, 0.2), rot=(0, 0, a))               # strap tying the post to the plinth
        prism(4, 0.18, 0.13, 'brass', r_top=0.03, bevel=0, parent=B, loc=(x, y, 0.6), rot=(0, 0, a + PI / 4), lv_max=2, name='cap')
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
    arming_ring('ring_b', 1.36, 0.64, 1.1, 4, 0.05, lv_min=2)
    arming_ring('ring_c', 1.66, 0.4, -1.7, 3, 0.045, lv_min=3)
    m.export(OUT); return stats('arcane')


BUILDERS = {'arcane': build_arcane}

if __name__ == '__main__':
    ids = [a for a in sys.argv[1:] if a in BUILDERS] or list(BUILDERS)
    for i in ids: BUILDERS[i]()
