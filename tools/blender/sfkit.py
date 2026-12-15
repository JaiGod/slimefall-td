"""
sfkit.py — Slimefall model kit for Blender (bpy 4.2+/5.x, runs headless: `python3 towers_x.py`).

Every tower/prop in the game is built by a Python script on top of this kit and exported as a
GLB that the 3D renderer animates through custom properties (see docs/ASSETS.md):

    lv_min / lv_max   part is visible only while lv_min <= level <= lv_max (1..6; 6 = the Paragon form)
    spin, spin_axis   continuous rotation, rad/s, about the part's local axis ('Z' = up, default)
    bob, bob_speed    vertical float (metres)
    recoil            kick-back distance (metres) along the turret's -X when the tower fires
    glow              emissive boost when the tower fires
    pulse             idle scale breathing (fraction, e.g. 0.06)

CONVENTIONS
    * Units are metres. Z is up. The tower stands on z = 0, centred on the origin.
    * Footprint: everything on the ground fits inside radius 1.0 m. Overhangs above 1 m may reach 1.35 m.
    * Height: level 1 about 1.6–2.4 m; level 5 up to about 3.8 m.
    * The model AIMS ALONG +X. Anything that should turn towards the target goes under the
      "turret" node (make_turret); everything else goes under "base".
    * Build parts with the helpers below, group them with grp() and put tags on the group.
      On export, untagged meshes that share a parent are merged (few draw calls in game).
    * Materials come from PALETTE only, so every model shares one art direction.
"""
import bpy, bmesh, math, os, random
from mathutils import Vector, Matrix, Euler

TAU = math.tau

# name: (hex colour, metallic, roughness, emission strength)
PALETTE = {
    # masonry & earth
    'stone':        ('#8d8f98', 0.0, 0.92, 0), 'stone_dark':  ('#5b5e69', 0.0, 0.95, 0), 'stone_light': ('#b9bcc4', 0.0, 0.9, 0),
    'basalt':       ('#2f3240', 0.0, 0.85, 0), 'marble':      ('#e8e4da', 0.0, 0.45, 0), 'sandstone':   ('#c9a877', 0.0, 0.9, 0),
    'moss':         ('#5e8f48', 0.0, 1.0, 0),  'dirt':        ('#7d5c43', 0.0, 1.0, 0),  'clay':        ('#b5654a', 0.0, 0.85, 0),
    # timber & organic
    'wood':         ('#8a5a35', 0.0, 0.8, 0),  'wood_dark':   ('#6e4628', 0.0, 0.85, 0), 'wood_light':  ('#b98a55', 0.0, 0.8, 0),
    'rope':         ('#c8b48a', 0.0, 1.0, 0),  'leather':     ('#7a4b2e', 0.0, 0.7, 0),  'cloth_red':   ('#d23a42', 0.0, 0.9, 0),
    'cloth_blue':   ('#2f5fb3', 0.0, 0.9, 0),  'cloth_white': ('#ece7dc', 0.0, 0.9, 0),  'leaf':        ('#4f9d4a', 0.0, 0.8, 0),
    'leaf_dark':    ('#2f6b34', 0.0, 0.85, 0), 'petal_pink':  ('#e0559a', 0.0, 0.6, 0),  'petal_gold':  ('#f2b632', 0.0, 0.6, 0),
    'bone':         ('#e6dcc3', 0.0, 0.7, 0),  'shell_red':   ('#d94b34', 0.0, 0.4, 0),  'shell_blue':  ('#3b82c4', 0.1, 0.35, 0),
    'honey':        ('#e9a21b', 0.0, 0.25, 0.15), 'ice':      ('#a9defa', 0.0, 0.12, 0.25), 'snow':     ('#f4f8fc', 0.0, 0.8, 0),
    # metals
    'iron':         ('#4a4f5a', 0.9, 0.5, 0),  'steel':       ('#9aa3b0', 0.95, 0.32, 0), 'dark_steel': ('#2b2f38', 0.9, 0.42, 0),
    'brass':        ('#c79a3c', 1.0, 0.3, 0),  'gold':        ('#f0c24a', 1.0, 0.22, 0), 'copper':      ('#c26b3d', 1.0, 0.35, 0),
    'bronze':       ('#8c6a3a', 1.0, 0.45, 0), 'silver':      ('#d5dbe3', 1.0, 0.2, 0),
    # glass & crystal (emissive)
    'crystal_arcane': ('#a77bff', 0.0, 0.1, 1.07), 'crystal_void': ('#7a2cff', 0.0, 0.1, 1.26), 'crystal_ice': ('#8fe1ff', 0.0, 0.08, 0.81),
    'crystal_amber':  ('#ffb23f', 0.0, 0.1, 0.94), 'crystal_green': ('#6dff8c', 0.0, 0.1, 0.88), 'crystal_rose': ('#ff6fb5', 0.0, 0.1, 0.88),
    'glass':          ('#cfe9f5', 0.0, 0.05, 0.2), 'obsidian':    ('#2a2440', 0.3, 0.15, 0),
    # energy (strongly emissive — use sparingly, for the working element of the tower)
    'glow_fire':    ('#ff5a14', 0.0, 0.4, 1.3), 'glow_ember':   ('#ffab2e', 0.0, 0.4, 1.2), 'glow_electric': ('#fff27a', 0.0, 0.3, 1.6),
    'glow_plasma':  ('#5fd7ff', 0.0, 0.3, 1.6), 'glow_arcane':  ('#c08bff', 0.0, 0.3, 1.6), 'glow_void':     ('#b14dff', 0.0, 0.3, 1.6),
    'glow_poison':  ('#9bff3d', 0.0, 0.3, 1.42), 'glow_holy':    ('#fff3c2', 0.0, 0.3, 1.58), 'glow_red':      ('#ff3b4e', 0.0, 0.3, 1.6),
    'void_black':   ('#05030a', 0.0, 0.6, 0),
    # 2.2: the Watcher's gaze (aquamarine — no other tower uses it) and the Crimson Sanctum's red stone
    'crystal_gaze': ('#16a88a', 0.0, 0.1, 0.7), 'glow_gaze':    ('#2ef0c4', 0.0, 0.3, 1.05),
    'crimson':      ('#c8102e', 0.0, 0.8, 0),  'crimson_dark': ('#7a1420', 0.0, 0.88, 0),
}

_mats = {}


def _hex(h):
    h = h.lstrip('#'); r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    lin = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin(r), lin(g), lin(b), 1.0)


def mat(name):
    """Shared material from PALETTE (created once per scene)."""
    if name in _mats and _mats[name].name in bpy.data.materials: return _mats[name]
    hx, metal, rough, emit = PALETTE[name]
    m = bpy.data.materials.new('sf_' + name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']; col = _hex(hx)
    b.inputs['Base Color'].default_value = col; b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    if emit > 0:
        b.inputs['Emission Color'].default_value = col; b.inputs['Emission Strength'].default_value = emit
    _mats[name] = m
    return m


# ───────────────────────── scene / hierarchy ─────────────────────────
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()


def tag(obj, **tags):
    """Attach renderer tags (lv_min, lv_max, spin, spin_axis, bob, bob_speed, recoil, glow, pulse)."""
    for k, v in tags.items():
        if v is not None: obj[k] = v
    return obj


def grp(name, parent=None, loc=(0, 0, 0), rot=(0, 0, 0), **tags):
    """Empty used to group parts. Tags on a group apply to everything inside it."""
    e = bpy.data.objects.new(name, None); bpy.context.scene.collection.objects.link(e)
    e.location = loc; e.rotation_euler = rot
    if parent: e.parent = parent
    return tag(e, **tags)


def _finish(bm, name, material, parent, loc, rot, scale, bevel, smooth, tags):
    if bevel and bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    if smooth:
        for p in me.polygons: p.use_smooth = True
        me.set_sharp_from_angle(angle=math.radians(smooth if smooth is not True else 38))
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(mat(material) if isinstance(material, str) else material)
    ob.location = loc; ob.rotation_euler = rot
    ob.scale = (scale, scale, scale) if isinstance(scale, (int, float)) else scale
    if parent: ob.parent = parent
    return tag(ob, **tags)


# ───────────────────────── primitives ─────────────────────────
def lathe(profile, material, segs=20, name='lathe', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), scale=1, smooth=True, cap=True, **tags):
    """Spin a profile [(radius, z), ...] around Z. The workhorse for turned shapes: plinths, barrels, urns, domes.
    Give the profile several points (flares, lips, grooves) so it never reads as a plain cylinder."""
    bm = bmesh.new(); rings = []
    for r, z in profile:
        if r <= 1e-5: rings.append([bm.verts.new((0, 0, z))])
        else: rings.append([bm.verts.new((math.cos(i / segs * TAU) * r, math.sin(i / segs * TAU) * r, z)) for i in range(segs)])
    for a, b in zip(rings, rings[1:]):
        if len(a) == 1 and len(b) == 1: continue
        for i in range(segs):
            j = (i + 1) % segs
            if len(a) == 1: bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1: bm.faces.new((a[i], a[j], b[0]))
            else: bm.faces.new((a[i], a[j], b[j], b[i]))
    if cap:
        for ring in (rings[0], rings[-1]):
            if len(ring) > 2:
                try: bm.faces.new(ring)
                except ValueError: pass
    return _finish(bm, name, material, parent, loc, rot, scale, 0, smooth, tags)


def box(size, material, bevel=0.03, name='box', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), taper=1.0, scale=1, **tags):
    """Chamfered block. size=(x, y, z); taper<1 narrows the top (buttresses, keystones, wedges). Origin at centre."""
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        k = taper if v.co.z > 0 else 1.0
        v.co = Vector((v.co.x * size[0] * k, v.co.y * size[1] * k, v.co.z * size[2]))
    return _finish(bm, name, material, parent, loc, rot, scale, bevel, False, tags)


def prism(n, r, h, material, r_top=None, bevel=0.03, name='prism', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), twist=0.0, scale=1, **tags):
    """n-sided (3..12) tapered prism with hard, chamfered edges — hexagonal plinths, octagonal drums, obelisks. Origin at the bottom centre."""
    r_top = r if r_top is None else r_top; bm = bmesh.new()
    lo = [bm.verts.new((math.cos(i / n * TAU) * r, math.sin(i / n * TAU) * r, 0)) for i in range(n)]
    hi = [bm.verts.new((math.cos(i / n * TAU + twist) * r_top, math.sin(i / n * TAU + twist) * r_top, h)) for i in range(n)]
    for i in range(n): j = (i + 1) % n; bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
    bm.faces.new(list(reversed(lo))); bm.faces.new(hi)
    return _finish(bm, name, material, parent, loc, rot, scale, bevel, False, tags)


def crystal(r, h, material, sides=6, name='crystal', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), waist=0.3, scale=1, **tags):
    """Faceted gem: pointed at both ends, widest at `waist` (0..1) of its height. Origin at the bottom tip."""
    bm = bmesh.new(); bot = bm.verts.new((0, 0, 0)); top = bm.verts.new((0, 0, h))
    ring = [bm.verts.new((math.cos(i / sides * TAU) * r, math.sin(i / sides * TAU) * r, h * waist)) for i in range(sides)]
    for i in range(sides): j = (i + 1) % sides; bm.faces.new((bot, ring[j], ring[i])); bm.faces.new((ring[i], ring[j], top))
    return _finish(bm, name, material, parent, loc, rot, scale, 0, False, tags)


def sphere(r, material, name='sphere', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), segs=16, rings=10, squash=1.0, scale=1, **tags):
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=r)
    for v in bm.verts: v.co.z *= squash
    return _finish(bm, name, material, parent, loc, rot, scale, 0, True, tags)


def torus(R, r, material, name='torus', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), segs=28, tube=8, arc=1.0, scale=1, **tags):
    """Ring of major radius R and tube radius r lying in the XY plane. arc<1 gives an open band (C-shape)."""
    bm = bmesh.new(); n = max(3, int(segs * arc)); rows = []
    for i in range(n + (0 if arc >= 1 else 1)):
        a = i / segs * TAU
        rows.append([bm.verts.new(((R + math.cos(j / tube * TAU) * r) * math.cos(a), (R + math.cos(j / tube * TAU) * r) * math.sin(a), math.sin(j / tube * TAU) * r)) for j in range(tube)])
    for i in range(len(rows) - (0 if arc >= 1 else 1)):
        a, b = rows[i], rows[(i + 1) % len(rows)]
        for j in range(tube): k = (j + 1) % tube; bm.faces.new((a[j], b[j], b[k], a[k]))
    return _finish(bm, name, material, parent, loc, rot, scale, 0, True, tags)


def tube(points, r, material, name='tube', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), sides=8, r_end=None, closed=False, scale=1, **tags):
    """Round bar swept through 3D points (pipes, cables, struts, horns). r_end tapers it."""
    pts = [Vector(p) for p in points]; n = len(pts); bm = bmesh.new(); rows = []
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]) if not closed else (pts[(i + 1) % n] - pts[i - 1])
        d.normalize(); up = Vector((0, 0, 1)) if abs(d.z) < 0.95 else Vector((1, 0, 0))
        a = d.cross(up).normalized(); b = d.cross(a).normalized()
        rr = r if r_end is None else r + (r_end - r) * (i / max(1, n - 1))
        rows.append([bm.verts.new(p + a * math.cos(j / sides * TAU) * rr + b * math.sin(j / sides * TAU) * rr) for j in range(sides)])
    for i in range(n if closed else n - 1):
        a, b = rows[i], rows[(i + 1) % n]
        for j in range(sides): k = (j + 1) % sides; bm.faces.new((a[j], a[k], b[k], b[j]))
    if not closed:
        bm.faces.new(list(reversed(rows[0]))); bm.faces.new(rows[-1])
    return _finish(bm, name, material, parent, loc, rot, scale, 0, True, tags)


def beam(p0, p1, w, material, h=None, bevel=0.02, name='beam', parent=None, **tags):
    """Rectangular timber/girder from p0 to p1 (w × h cross-section) — braces, struts, arms."""
    p0, p1 = Vector(p0), Vector(p1); d = p1 - p0; L = d.length; h = w if h is None else h
    ob = box((L, w, h), material, bevel=bevel, name=name, parent=parent, **tags)
    ob.location = (p0 + p1) / 2; ob.rotation_euler = d.to_track_quat('X', 'Z').to_euler()
    return ob


def gear(teeth, r, h, material, name='gear', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), tooth=0.18, hole=0.0, **tags):
    """Spur gear in the XY plane (axis Z), origin at centre. tooth = tooth depth as a fraction of r."""
    bm = bmesh.new(); n = teeth * 4; lo = []; hi = []
    for i in range(n):
        a = (i - 0.5) / n * TAU; rr = r * (1 + tooth) if i % 4 in (0, 1) else r
        lo.append(bm.verts.new((math.cos(a) * rr, math.sin(a) * rr, -h / 2))); hi.append(bm.verts.new((math.cos(a) * rr, math.sin(a) * rr, h / 2)))
    for i in range(n): j = (i + 1) % n; bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
    bm.faces.new(list(reversed(lo))); bm.faces.new(hi)
    return _finish(bm, name, material, parent, loc, rot, 1, 0.012, False, tags)


def cone(r, h, material, name='cone', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), segs=16, r_top=0.0, **tags):
    """Cone / frustum, origin at the base centre (spikes, roofs, nozzles)."""
    return lathe([(r, 0), (r_top, h)] if r_top > 0 else [(r, 0), (0, h)], material, segs=segs, name=name, parent=parent, loc=loc, rot=rot, **tags)


def plate(points, thickness, material, bevel=0.015, name='plate', parent=None, loc=(0, 0, 0), rot=(0, 0, 0), **tags):
    """Extruded flat polygon in the XY plane (fins, blades, banners, armour plates). points=[(x, y), ...] counter-clockwise."""
    bm = bmesh.new(); lo = [bm.verts.new((x, y, -thickness / 2)) for x, y in points]; hi = [bm.verts.new((x, y, thickness / 2)) for x, y in points]
    n = len(points)
    for i in range(n): j = (i + 1) % n; bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
    bm.faces.new(list(reversed(lo))); bm.faces.new(hi)
    return _finish(bm, name, material, parent, loc, rot, 1, bevel, False, tags)


def ring_of(n, radius, fn, start=0.0):
    """Call fn(i, angle, x, y) for n positions evenly spaced on a circle. Returns the list of results."""
    return [fn(i, start + i / n * TAU, math.cos(start + i / n * TAU) * radius, math.sin(start + i / n * TAU) * radius) for i in range(n)]


def stone_ring(radius, n, material='stone', h=0.28, depth=0.32, parent=None, z=0.0, seed=1, jitter=0.12, name='stones', alt=None):
    """Foundation course of individually cut, slightly irregular blocks (reads as masonry, not a disc)."""
    rnd = random.Random(seed); g = grp(name, parent)
    w = TAU * radius / n * 0.94
    for i in range(n):
        a = i / n * TAU
        box((depth * (1 + rnd.uniform(-jitter, jitter)), w, h * (1 + rnd.uniform(-jitter, jitter))), alt if (alt and i % 2) else material, bevel=0.035,
            parent=g, loc=(math.cos(a) * radius, math.sin(a) * radius, z + h / 2), rot=(0, 0, a + rnd.uniform(-0.04, 0.04)))
    return g


def rivets(n, radius, z, material='brass', r=0.035, parent=None, axis='Z', name='rivets'):
    """Ring of rivet heads (domes) around the Z axis at height z."""
    g = grp(name, parent)
    ring_of(n, radius, lambda i, a, x, y: sphere(r, material, parent=g, loc=(x, y, z), segs=6, rings=4))
    return g


# ───────────────────────── tower scaffold + export ─────────────────────────
class Model:
    """A model with a static `base` node and an optional aiming `turret` node."""

    def __init__(self, model_id):
        reset(); self.id = model_id
        self.root = grp(model_id)
        self.base = grp('base', self.root)
        self.turret = None

    def make_turret(self, z, **tags):
        """Create the node that yaws to face the target; z = pivot height. Parts under it aim along +X."""
        self.turret = grp('turret', self.root, loc=(0, 0, z), **tags)
        return self.turret

    def export(self, out_dir):
        os.makedirs(out_dir, exist_ok=True)
        if os.path.basename(os.path.normpath(out_dir)) == 'towers':      # towers: the 2.2 level-step rework (rework22.py), then the Paragon parts (paragon.py)
            import rework22, paragon; rework22.apply(self); paragon.apply(self)
        # bake static mesh transforms into vertices first: joined meshes take the first child's frame, and a tilted
        # frame would inflate the runtime bounding box (badge height, fallback muzzle). Animated nodes keep their pivots.
        for ob in list(bpy.context.scene.objects):
            if ob.type == 'MESH' and not _tagged(ob) and not ob.children:
                ob.data.transform(ob.matrix_basis); ob.matrix_basis = Matrix.Identity(4)
        _merge_static(self.root)
        for ob in bpy.context.scene.objects:
            if ob.type == 'MESH': _shade(ob)
        tris = sum(len(p.vertices) - 2 for ob in bpy.context.scene.objects if ob.type == 'MESH' for p in ob.data.polygons)
        meshes = sum(1 for ob in bpy.context.scene.objects if ob.type == 'MESH')
        path = os.path.join(out_dir, self.id + '.glb')
        bpy.ops.object.select_all(action='SELECT')
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_extras=True, export_apply=True, export_yup=True,
                                  export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True, export_animations=False,
                                  export_cameras=False, export_lights=False, export_texcoords=False, export_materials='EXPORT')
        print(f'[sfkit] {self.id}: {tris} tris, {meshes} meshes, {os.path.getsize(path) / 1024:.0f} KB -> {path}')
        def shown(ob, lv):
            while ob:
                if ob.get('lv_min', 1) > lv or ob.get('lv_max', 6) < lv: return False
                ob = ob.parent
            return True
        per = [sum(len(p.vertices) - 2 for ob in bpy.context.scene.objects if ob.type == 'MESH' and shown(ob, lv) for p in ob.data.polygons) for lv in range(1, 7)]
        print(f'[levels] {self.id}: ' + ' '.join(f'L{i + 1}={n}' for i, n in enumerate(per)))
        return path


_TAGS = ('lv_min', 'lv_max', 'spin', 'bob', 'recoil', 'glow', 'pulse')


def _tagged(ob): return any(k in ob for k in _TAGS)


def _merge_static(node):
    """Join untagged, childless mesh siblings into one mesh per parent (keeps draw calls low)."""
    for c in list(node.children): _merge_static(c)
    kids = [c for c in node.children if c.type == 'MESH' and not _tagged(c) and not c.children]
    if len(kids) < 2: return
    bpy.ops.object.select_all(action='DESELECT')
    for k in kids: k.select_set(True)
    bpy.context.view_layer.objects.active = kids[0]
    bpy.ops.object.join()
    kids[0].name = node.name + '_mesh'


def _shade(ob):
    """Bake a soft top-lit gradient + contact darkening into vertex colours so no surface reads as a flat colour."""
    me = ob.data
    if not me.polygons: return
    attr = me.color_attributes.get('Col') or me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')   # FLOAT = linear values, exported as-is
    mw = ob.matrix_world; zs = [(mw @ v.co).z for v in me.vertices]; lo, hi = min(zs), max(zs); span = max(hi - lo, 1e-4)
    nm = mw.to_3x3()
    for poly in me.polygons:
        n = (nm @ poly.normal).normalized(); facing = 0.5 + 0.5 * n.z
        for li in poly.loop_indices:
            z = zs[me.loops[li].vertex_index]; t = (z - lo) / span
            ground = min(1.0, z / 0.6)                       # darken where the model meets the ground
            v = (0.80 + 0.20 * t) * (0.84 + 0.16 * facing) * (0.86 + 0.14 * ground)
            attr.data[li].color = (v, v, v, 1.0)
    me.color_attributes.active_color = attr; me.color_attributes.render_color_index = me.color_attributes.find('Col')
