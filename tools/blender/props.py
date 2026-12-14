"""
props.py — scenery props, spawn portal and exit gate for the 3D world (env agent).

    python3 tools/blender/props.py                 # build everything -> www/assets/models/props/*.glb
    python3 tools/blender/props.py tree_oak rock   # rebuild only some
    node tools/gen-manifest.mjs

Conventions (same kit as the towers, see sfkit.py): metres, Z up, standing on z = 0, centred on the origin.
A prop marks a `game.decor` spot. "Big" decor blocks building with a 16-unit radius (0.73 m), so the mass that
touches the ground stays inside ~0.8 m while crowns may overhang. Props are seen from above at 56 degrees and are
40-60 px tall on screen: silhouette and two or three flat colour masses are what reads, so they are low-poly and
flat-shaded on purpose (30-700 triangles).

The renderer (render3d/env/props.js) bakes each GLB into at most three instanced meshes, by material:
    emissive materials  -> "glow" mesh (candle flames, crystals, lava, neon)
    material 'pf_flag*' -> "flag" mesh (cloth that waves; tinted per theme)
    everything else     -> "solid" mesh, colours baked to vertices
so a prop costs 1-3 draw calls however many copies stand on the map.
"""
import math, os, sys, random
sys.path.insert(0, os.path.dirname(__file__))
from sfkit import *
import sfkit

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'www', 'assets', 'models', 'props')

# Prop colours that the tower PALETTE has no reason to carry: name -> (hex, roughness, emission)
PC = {
    'bark': ('#6b4a2f', .9, 0), 'bark_dark': ('#4a3424', .95, 0), 'bark_pale': ('#9a8468', .9, 0), 'bark_dead': ('#3d3530', .95, 0),
    'leaf_a': ('#4f9d4a', .85, 0), 'leaf_b': ('#3d8440', .85, 0), 'leaf_c': ('#6fb556', .85, 0), 'pine_a': ('#2f6b45', .9, 0), 'pine_b': ('#24573a', .9, 0),
    'aut_a': ('#e08a2c', .85, 0), 'aut_b': ('#c9682a', .85, 0), 'aut_c': ('#f0b43c', .85, 0), 'maple_a': ('#c93a2c', .85, 0), 'maple_b': ('#a02a26', .85, 0), 'maple_c': ('#e2603a', .85, 0),
    'swamp_a': ('#55703a', .9, 0), 'swamp_b': ('#3f5a30', .9, 0), 'swamp_c': ('#74884a', .9, 0), 'palm_a': ('#4fa050', .8, 0), 'palm_b': ('#3a8444', .8, 0), 'coconut': ('#5a3d26', .8, 0),
    'stem': ('#4c8a3c', .8, 0), 'white': ('#f6f4ec', .7, 0), 'yolk': ('#f4c430', .6, 0), 'tulip_r': ('#e0443c', .6, 0), 'tulip_p': ('#f08ab8', .6, 0), 'tulip_y': ('#f6cf4a', .6, 0),
    'rock_a': ('#8d8f98', .95, 0), 'rock_b': ('#74767f', .95, 0), 'sand_a': ('#c9a56c', .95, 0), 'sand_b': ('#b08650', .95, 0), 'dark_a': ('#4a4858', .95, 0), 'dark_b': ('#383646', .95, 0),
    'basalt_a': ('#3a3234', .9, 0), 'basalt_b': ('#2a2426', .9, 0), 'snow': ('#f4f8fc', .85, 0), 'ice_a': ('#a9defa', .15, 0), 'ice_b': ('#7fc4ec', .15, 0),
    'cactus_a': ('#5a9a52', .8, 0), 'cactus_b': ('#487f46', .8, 0), 'bloom': ('#f06a9a', .6, 0), 'bone': ('#e6dcc3', .75, 0), 'bone_d': ('#b8ac90', .8, 0),
    'shell_a': ('#f2c8b0', .5, 0), 'shell_b': ('#e89a80', .5, 0), 'crab': ('#d9482f', .5, 0), 'crab_d': ('#a8301f', .5, 0), 'black': ('#1c1a20', .5, 0),
    'red': ('#d8403a', .7, 0), 'blue': ('#3b82c4', .7, 0), 'pole': ('#d8d2c4', .5, 0), 'carrot': ('#f08a2c', .7, 0), 'coal': ('#26242a', .8, 0), 'scarf': ('#c93a3a', .9, 0),
    'wax': ('#ece4d0', .6, 0), 'flame': ('#ffc24a', .4, 5.0), 'flame_hot': ('#ff7a2a', .4, 5.0), 'lava': ('#ff6a1f', .4, 4.5), 'lava_hot': ('#ffd36b', .4, 5.0),
    'xtal': ('#f2f2ff', .1, 2.2), 'xtal_dim': ('#c8c8e6', .12, 1.1), 'cap_red': ('#d23a34', .6, 0), 'cap_glow': ('#6ff0d8', .4, 2.6), 'gill': ('#efe6d2', .8, 0), 'spot_glow': ('#d8fff6', .4, 4.0),
    'cloud': ('#ffffff', .9, 0), 'cloud_s': ('#d6e6f6', .9, 0), 'balloon': ('#f0f0f0', .35, 0), 'string': ('#e8e0d0', .9, 0), 'marble': ('#e8e4da', .5, 0), 'marble_d': ('#c4beb0', .6, 0),
    'gold': ('#f0c24a', .3, 0), 'star': ('#fff0a0', .3, 3.2), 'candy_w': ('#fff6f2', .4, 0), 'candy_r': ('#f0508a', .4, 0), 'candy_b': ('#6fc8f0', .4, 0), 'candy_y': ('#ffd84a', .4, 0),
    'choc': ('#6a4028', .5, 0), 'cake': ('#e8c08a', .8, 0), 'icing': ('#ff9ac8', .4, 0), 'dough': ('#e0a860', .7, 0), 'gum_g': ('#8fe07a', .35, 0), 'cherry': ('#d8203a', .3, 0),
    'frog': ('#6fb040', .5, 0), 'frog_b': ('#d8e8a0', .6, 0), 'pad': ('#4f8f3c', .7, 0), 'lotus': ('#f4a8cc', .6, 0), 'lotus_c': ('#ffe07a', .6, 0), 'reed': ('#6a8a3c', .8, 0), 'cattail': ('#5a3a22', .9, 0),
    'ruin': ('#cfc8b0', .9, 0), 'ruin_d': ('#a8a088', .95, 0), 'moss': ('#5e8f48', 1, 0), 'moai': ('#8a8478', .95, 0), 'moai_d': ('#6c675c', .95, 0),
    'neon_body': ('#1c1c3c', .4, 0), 'neon_c': ('#00e5ff', .3, 5.0), 'neon_m': ('#ff3ac0', .3, 5.0), 'neon_w': ('#e6f6ff', .3, 4.0),
    'void': ('#0a0612', .35, 0), 'void_rim': ('#b14dff', .3, 4.5), 'idol': ('#3a2e52', .85, 0), 'eye_w': ('#efe8ff', .3, 1.2), 'eye_i': ('#b14dff', .3, 5.0),
    'mug': ('#e9e4da', .3, 0), 'mug_band': ('#3b6ea8', .35, 0), 'coffee': ('#3a2416', .2, 0), 'steel': ('#aab2bd', .3, 0), 'pencil': ('#f2c230', .5, 0), 'eraser': ('#e88a9a', .8, 0),
    'graphite': ('#3a3a40', .5, 0), 'wood_p': ('#e0b888', .8, 0), 'book_r': ('#b03a3a', .7, 0), 'book_b': ('#2f5f9a', .7, 0), 'book_g': ('#3f8a5a', .7, 0), 'page': ('#f4f0e4', .9, 0),
    'plastic': ('#2c2e36', .35, 0), 'plastic_l': ('#4a4e5a', .35, 0), 'note': ('#ffe56a', .9, 0), 'note_p': ('#ff9ac0', .9, 0),
    'pumpkin': ('#e8782a', .6, 0), 'pumpkin_d': ('#c25a1c', .6, 0), 'jack': ('#ffc24a', .4, 5.0), 'ghost': ('#eef2fa', .6, 0.35), 'grave': ('#80848c', .95, 0), 'grave_d': ('#5e626a', .95, 0),
    'web': ('#e6e8ee', .8, 0), 'bat': ('#2a2430', .7, 0), 'iron': ('#4a4f5a', .5, 0), 'wood': ('#8a5a35', .85, 0), 'wood_d': ('#6e4628', .9, 0), 'stone_l': ('#b9bcc4', .9, 0),
    'stone': ('#9a9ca6', .92, 0), 'stone_d': ('#70727c', .95, 0), 'roof': ('#5a6a8a', .8, 0), 'swirl_core': ('#ffffff', .3, 3.0),
}
_pm = {}


def P(name):
    """Prop material (created once per scene). Names starting with 'flag' become 'pf_flag…' so the renderer waves them."""
    key = name
    if key in _pm and _pm[key].name in bpy.data.materials: return _pm[key]
    if name.startswith('flag'): hx, rough, emit = ('#ffffff', .9, 0)
    else: hx, rough, emit = PC[name]
    m = bpy.data.materials.new(('pf_' if name.startswith('flag') else 'p_') + name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']; c = sfkit._hex(hx)
    b.inputs['Base Color'].default_value = c; b.inputs['Roughness'].default_value = rough
    if emit > 0: b.inputs['Emission Color'].default_value = c; b.inputs['Emission Strength'].default_value = emit
    _pm[key] = m
    return m


def new(name):
    _pm.clear(); m = Model(name); return m, m.base


def blob(r, material, loc=(0, 0, 0), sc=(1, 1, 1), sub=1, jit=0.16, seed=1, parent=None, flat_bottom=None, rot=(0, 0, 0)):
    """Irregular faceted lump (foliage mass, boulder, snow mound): a jittered icosphere, flat-shaded.
    flat_bottom cuts it level at that local height so it sits on the ground instead of resting on a point."""
    rnd = random.Random(seed); bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    for v in bm.verts:
        k = 1 + rnd.uniform(-jit, jit); v.co = Vector((v.co.x * k * sc[0], v.co.y * k * sc[1], v.co.z * k * sc[2]))
        if flat_bottom is not None and v.co.z < flat_bottom: v.co.z = flat_bottom
    return sfkit._finish(bm, 'blob', P(material), parent, loc, rot, 1, 0, False, {})


def L(profile, material, segs=10, **kw): return lathe(profile, P(material), segs=segs, **kw)
def Bx(size, material, **kw): return box(size, P(material), **kw)
def Tb(points, r, material, **kw): return tube(points, r, P(material), **kw)
def Pr(n, r, h, material, **kw): return prism(n, r, h, P(material), **kw)
def Cr(r, h, material, **kw): return crystal(r, h, P(material), **kw)
def Sp(r, material, **kw): return sphere(r, P(material), **kw)
def Pl(points, th, material, **kw): return plate(points, th, P(material), **kw)
def Cn(r, h, material, **kw): return cone(r, h, P(material), **kw)


def trunk(B, h, r, material, lean=0.08, seed=1, roots=True):
    """Tapered trunk with a slight lean and a flared root collar. Returns the top point."""
    rnd = random.Random(seed); lx, ly = rnd.uniform(-lean, lean), rnd.uniform(-lean, lean)
    Tb([(0, 0, 0), (lx * .4, ly * .4, h * .5), (lx, ly, h)], r, material, r_end=r * .55, sides=7, parent=B)
    if roots: L([(r * 1.9, 0), (r * 1.25, r * .9), (r * .98, r * 2.4)], material, segs=7, parent=B, smooth=False)
    return (lx, ly, h)


# ───────────────────────── trees & plants ─────────────────────────
def broadleaf(name, cols, bark='bark', h=1.15, crown=0.78, seed=1):
    """Round-crowned tree: short trunk, crown built from five overlapping leaf masses (dark underneath, light on top)."""
    m, B = new(name); x, y, z = trunk(B, h, 0.16, bark, seed=seed)
    Tb([(x * .6, y * .6, h * .7), (0.42, 0.1, h + .15)], 0.06, bark, r_end=0.035, sides=5, parent=B)       # a limb showing under the crown
    for i, (dx, dy, dz, r, c) in enumerate([(0, 0, .5, 1.0, 1), (.5, .2, .15, .72, 0), (-.45, .3, .2, .7, 1), (-.1, -.5, .12, .68, 0), (.15, .05, .98, .62, 2)]):
        blob(crown * r, cols[c], loc=(x + dx * crown, y + dy * crown, z + dz * crown + .1), sc=(1, 1, .82), jit=.14, seed=seed * 7 + i, parent=B)
    return m.export(OUT)


def conifer(name, cols, snowy=False, seed=1):
    """Spruce: four stacked skirts of boughs, each a 9-point drooping star so the outline is toothed, not a cone."""
    m, B = new(name); trunk(B, .7, .12, 'bark_dark', lean=.03, seed=seed, roots=False)
    z = .42
    for i, (r, hh) in enumerate([(.82, .62), (.66, .58), (.5, .54), (.33, .58)]):
        prof = [(r, 0), (r * .62, hh * .22), (r * .2, hh * .8), (0, hh)]
        L(prof, cols[i % 2], segs=9, parent=B, loc=(0, 0, z), rot=(0, 0, i * .4), smooth=False)
        if snowy: L([(r * .66, hh * .2), (r * .22, hh * .78), (0, hh + .01)], 'snow', segs=9, parent=B, loc=(0, 0, z + .03), rot=(0, 0, i * .4), smooth=False)
        z += hh * .62
    return m.export(OUT)


def build_tree_dead():
    """Leafless tree: forked limbs and an orb web strung in the main fork."""
    m, B = new('tree_dead'); trunk(B, 1.0, .15, 'bark_dead', lean=.12, seed=4)
    for a, l, z0, up in [(.3, .95, .9, .9), (2.4, .8, .8, .8), (4.2, .7, 1.0, 1.0), (5.4, .55, .6, .5)]:
        ex, ey = math.cos(a) * l, math.sin(a) * l
        Tb([(0, 0, z0), (ex * .5, ey * .5, z0 + up * .55), (ex, ey, z0 + up)], .07, 'bark_dead', r_end=.025, sides=5, parent=B)
        Tb([(ex * .5, ey * .5, z0 + up * .55), (ex * .5 - ey * .35, ey * .5 + ex * .35, z0 + up * .95)], .04, 'bark_dead', r_end=.015, sides=4, parent=B)
    web = grp('web', B, loc=(.32, .25, 1.55), rot=(math.radians(70), 0, .6))
    for i in range(4): Tb([(-.34 * math.cos(i * .785), -.34 * math.sin(i * .785), 0), (.34 * math.cos(i * .785), .34 * math.sin(i * .785), 0)], .008, 'web', sides=3, parent=web)
    for r in (.12, .22, .32): torus(r, .007, P('web'), parent=web, segs=8, tube=3)
    return m.export(OUT)


def build_palm():
    """Coconut palm: curved ringed trunk, crown of seven arched fronds, coconuts under the crown."""
    m, B = new('palm'); pts = [(0, 0, 0), (.1, 0, .7), (.28, 0, 1.4), (.52, 0, 2.05)]
    Tb(pts, .13, 'bark_pale', r_end=.085, sides=7, parent=B)
    for i in range(1, 6): t = i / 6; torus(.135 - t * .04, .02, P('bark'), parent=B, loc=(.05 + .46 * t * t, 0, 2.05 * t), segs=7, tube=3, rot=(0, .18 * t, 0))
    top = (.52, 0, 2.05)
    for i in range(7):
        a = i / 7 * TAU + .2; c, s = math.cos(a), math.sin(a); f = grp('frond', B, loc=top, rot=(0, 0, a))
        Pl([(0, -.06), (.35, -.17), (.8, -.13), (1.12, 0), (.8, .13), (.35, .17), (0, .06)], .02, 'palm_a' if i % 2 else 'palm_b', parent=f, rot=(0, math.radians(18), 0), loc=(0, 0, .05), bevel=0)
        Pl([(0, -.1), (.42, -.12), (.62, 0), (.42, .12), (0, .1)], .02, 'palm_b' if i % 2 else 'palm_a', parent=f, rot=(0, math.radians(58), 0), loc=(.98, 0, -.25), bevel=0)   # drooping tip
    for a in (0.5, 2.6, 4.4): Sp(.1, 'coconut', parent=B, loc=(top[0] + math.cos(a) * .12, math.sin(a) * .12, top[2] - .12), segs=6, rings=4)
    return m.export(OUT)


def build_bush(name, cols):
    m, B = new(name)
    for i, (x, y, r, c) in enumerate([(0, 0, .5, 0), (.38, .12, .36, 1), (-.34, .2, .38, 2), (0, -.34, .34, 1)]):
        blob(r, cols[c], loc=(x, y, r * .62), sc=(1, 1, .8), jit=.15, seed=30 + i, parent=B, flat_bottom=-r * .6)
    return m.export(OUT)


def flowers(name, heads):
    """Clump of garden flowers: leaf rosette at the base, stems of different heights. heads = builder(parent, top)."""
    m, B = new(name); rnd = random.Random(5)
    for i in range(7): a = i / 7 * TAU; Pl([(0, -.05), (.3, -.09), (.52, 0), (.3, .09), (0, .05)], .015, 'stem', parent=B, rot=(0, math.radians(-28), a), loc=(0, 0, .03), bevel=0)
    for i in range(6):
        a = i / 6 * TAU + .3; r = .14 + rnd.random() * .3; h = .5 + rnd.random() * .4; top = (math.cos(a) * r * 1.3, math.sin(a) * r * 1.3, h)
        Tb([(math.cos(a) * r * .5, math.sin(a) * r * .5, 0), top], .022, 'stem', sides=4, parent=B); heads(B, top, i)
    return m.export(OUT)


def daisy(B, top, i):
    L([(.17, 0), (.15, .03), (.06, .045)], 'white', segs=8, parent=B, loc=top, smooth=False)
    Sp(.065, 'yolk', parent=B, loc=(top[0], top[1], top[2] + .04), segs=6, rings=4, squash=.7)


def tulip(B, top, i):
    L([(.03, 0), (.11, .08), (.12, .2), (.07, .3)], ('tulip_r', 'tulip_p', 'tulip_y')[i % 3], segs=6, parent=B, loc=top, smooth=False)


def build_fern():
    m, B = new('fern')
    for i in range(9):
        a = i / 9 * TAU; lift = 38 if i % 2 else 58; ln = .95 if i % 2 else .7
        f = grp('f', B, rot=(0, 0, a))
        Pl([(0, -.04), (ln * .3, -.17), (ln * .65, -.12), (ln, 0), (ln * .65, .12), (ln * .3, .17), (0, .04)], .015, 'leaf_b' if i % 2 else 'leaf_c', parent=f, rot=(0, math.radians(-lift), 0), loc=(.04, 0, .04), bevel=0)
        if i % 2: Pl([(0, -.1), (.3, -.07), (.42, 0), (.3, .07), (0, .1)], .015, 'leaf_a', parent=f, rot=(0, math.radians(20), 0), loc=(ln * .76, 0, ln * .6), bevel=0)   # tip curls over
    return m.export(OUT)


def build_reeds():
    m, B = new('reeds'); rnd = random.Random(8)
    for i in range(9):
        a = rnd.random() * TAU; r = rnd.random() * .3; h = .9 + rnd.random() * .7; x, y = math.cos(a) * r, math.sin(a) * r; lx, ly = x + math.cos(a) * .18, y + math.sin(a) * .18
        Tb([(x, y, 0), (lx, ly, h)], .02, 'reed', r_end=.01, sides=4, parent=B)
        if i % 3 == 0: L([(.02, 0), (.05, .03), (.05, .22), (.015, .26)], 'cattail', segs=6, parent=B, loc=(lx, ly, h - .1))
    return m.export(OUT)


def build_lotus():
    m, B = new('lotus')
    for x, y, r, a in [(-.3, .1, .42, .4), (.38, -.2, .34, 2.2), (.1, .45, .26, 4)]:
        pts = [(math.cos(t / 12 * 5.6 + a) * r, math.sin(t / 12 * 5.6 + a) * r) for t in range(13)] + [(0, 0)]
        Pl(pts, .025, 'pad', parent=B, loc=(x, y, .02), bevel=0)
    for ring, n, r, tilt, hh in [(0, 8, .3, 62, .3), (1, 6, .2, 35, .34)]:
        for i in range(n):
            a = i / n * TAU + ring * .3
            Pl([(0, -.05), (hh * .5, -.1), (hh, 0), (hh * .5, .1), (0, .05)], .02, 'lotus', parent=grp('p', B, rot=(0, 0, a)), rot=(0, math.radians(-(90 - tilt)), 0), loc=(.05, 0, .08), bevel=0)
    Sp(.08, 'lotus_c', parent=B, loc=(0, 0, .16), segs=6, rings=4)
    return m.export(OUT)


def mushrooms(name, cap, glow=False):
    """Three toadstools of different ages: domed caps with a lip, pale gills, ringed stems."""
    m, B = new(name)
    for x, y, s, lean in [(0, 0, 1.0, .0), (.42, .18, .62, .18), (-.3, .34, .45, -.2)]:
        g = grp('m', B, loc=(x, y, 0), rot=(lean, lean * .5, 0))
        L([(.13 * s, 0), (.1 * s, .12 * s), (.085 * s, .62 * s)], 'gill', segs=7, parent=g)
        L([(.12 * s, .4 * s), (.15 * s, .42 * s), (.1 * s, .46 * s)], 'gill', segs=7, parent=g)                      # ring
        L([(.1 * s, .58 * s), (.5 * s, .6 * s), (.52 * s, .66 * s), (.4 * s, .84 * s), (.2 * s, .96 * s), (0, 1.0 * s)], cap, segs=9, parent=g)
        for i in range(5):
            a = i * 1.26 + x * 3; Sp(.05 * s, 'spot_glow' if glow else 'white', parent=g, loc=(math.cos(a) * .3 * s, math.sin(a) * .3 * s, .84 * s), segs=5, rings=3, squash=.5)
    return m.export(OUT)


def build_cactus():
    """Saguaro: ribbed column, two arms that leave the trunk level and turn up, a flower on the crown."""
    m, B = new('cactus'); rib = lambda r, z: (r, z)
    L([rib(.24, 0), rib(.27, .3), rib(.27, 1.7), rib(.2, 1.98), (0, 2.08)], 'cactus_a', segs=8, parent=B, smooth=False)
    Tb([(.2, 0, .9), (.62, 0, .92), (.66, 0, 1.2), (.66, 0, 1.62)], .14, 'cactus_b', sides=6, parent=B)
    Tb([(-.2, .05, .62), (-.56, .1, .64), (-.6, .1, .9), (-.6, .1, 1.2)], .12, 'cactus_b', sides=6, parent=B)
    L([(.05, 0), (.13, .04), (.08, .1)], 'bloom', segs=6, parent=B, loc=(0, 0, 2.05), smooth=False)
    L([(.04, 0), (.1, .04), (.06, .09)], 'bloom', segs=6, parent=B, loc=(.66, 0, 1.68), smooth=False)
    return m.export(OUT)


def build_leaf_pile():
    m, B = new('leaf_pile')
    blob(.62, 'aut_b', loc=(0, 0, .2), sc=(1.1, 1, .5), sub=2, jit=.14, seed=3, parent=B, flat_bottom=-.2)
    blob(.4, 'aut_a', loc=(.2, .1, .34), sc=(1, 1, .5), jit=.2, seed=4, parent=B)
    rnd = random.Random(2)
    for i in range(10):
        a = rnd.random() * TAU; r = .3 + rnd.random() * .5
        Pl([(0, -.07), (.1, -.1), (.2, 0), (.1, .1), (0, .07)], .012, ('aut_c', 'maple_a', 'aut_a')[i % 3], parent=B, loc=(math.cos(a) * r, math.sin(a) * r, .03 + (.8 - r) * .5), rot=(rnd.uniform(-.5, .5), rnd.uniform(-.5, .5), a), bevel=0)
    Tb([(-.5, -.3, .02), (.3, .5, .5)], .025, 'wood_d', sides=4, parent=B)     # rake handle left in the pile
    return m.export(OUT)


def build_log_pile():
    """Cordwood: three logs on the ground, two on top, with pale end grain and an axe-split piece leaning on it."""
    m, B = new('log_pile')
    for x, z, r in [(-.36, .19, .19), (0, .2, .2), (.37, .18, .18), (-.18, .52, .17), (.19, .53, .18)]:
        g = grp('log', B, loc=(0, x, z), rot=(0, math.pi / 2, 0))
        L([(r, -.62), (r, .62)], 'bark', segs=8, parent=g, smooth=False)
        for e in (-.625, .625): L([(0, 0), (r * .92, 0)], 'wood_p', segs=8, parent=g, loc=(0, 0, e), cap=False)
    Bx((.14, .5, .12), 'wood_p', parent=B, loc=(.2, -.72, .22), rot=(.9, 0, .3), bevel=.01)
    return m.export(OUT)


# ───────────────────────── rock, ice, bone ─────────────────────────
def rocks(name, a, b, snow=False):
    """Boulder group: one dominant stone, a leaning second, rubble at the foot."""
    m, B = new(name)
    blob(.6, a, loc=(-.08, .05, .36), sc=(1, .85, .9), jit=.2, seed=11, parent=B, flat_bottom=-.36, rot=(0, 0, .4))
    blob(.36, b, loc=(.48, -.18, .2), sc=(1, 1, .8), jit=.22, seed=12, parent=B, flat_bottom=-.2)
    blob(.2, a, loc=(-.5, -.42, .1), jit=.25, seed=13, parent=B, flat_bottom=-.1); blob(.14, b, loc=(.2, .56, .08), jit=.25, seed=14, parent=B, flat_bottom=-.08)
    if snow:
        blob(.5, 'snow', loc=(-.08, .05, .68), sc=(1, .85, .35), jit=.12, seed=15, parent=B); blob(.28, 'snow', loc=(.48, -.18, .4), sc=(1, 1, .35), jit=.12, seed=16, parent=B)
    return m.export(OUT)


def build_stalagmite():
    m, B = new('stalagmite')
    for x, y, r, h, s in [(0, 0, .34, 1.9, 1), (.42, .2, .22, 1.1, 2), (-.36, .3, .2, .8, 3), (.05, -.46, .16, .55, 4)]:
        L([(r * 1.3, 0), (r, h * .12), (r * .74, h * .4), (r * .62, h * .45), (r * .36, h * .75), (0, h)], 'dark_a' if s % 2 else 'dark_b', segs=6, parent=B, loc=(x, y, 0), rot=(0, 0, s), smooth=False)
    return m.export(OUT)


def build_mesa():
    """Sandstone butte for the desert horizon: stepped strata with a harder cap."""
    m, B = new('mesa')
    for i, (r, z, h, c) in enumerate([(1.3, 0, .7, 'sand_b'), (1.05, .7, .8, 'sand_a'), (.9, 1.5, .5, 'sand_b'), (.95, 2.0, .3, 'sand_a')]):
        Pr(7, r, h, c, r_top=r * .9, parent=B, loc=(0, 0, z), rot=(0, 0, i * .5), bevel=.04)
    return m.export(OUT)


def build_ice_block():
    m, B = new('ice_block')
    Bx((1.0, .86, .8), 'ice_a', parent=B, loc=(0, 0, .4), rot=(0, 0, .25), bevel=.07)
    Bx((.6, .56, .46), 'ice_b', parent=B, loc=(.12, -.05, 1.0), rot=(0, 0, .7), bevel=.06)
    blob(.36, 'snow', loc=(.12, -.05, 1.25), sc=(1, 1, .3), jit=.1, seed=2, parent=B); blob(.3, 'snow', loc=(-.5, .35, .08), sc=(1, 1, .4), jit=.1, seed=3, parent=B)
    return m.export(OUT)


def build_ice_shards():
    m, B = new('ice_shards')
    for x, y, r, h, tx, ty in [(0, 0, .26, 1.5, .08, 0), (.34, .1, .18, 1.0, -.1, .3), (-.3, .2, .16, .85, .3, -.25), (.05, -.36, .14, .7, .35, .1), (-.2, -.2, .12, .5, -.3, -.3)]:
        Cr(r, h, 'ice_a' if h > .8 else 'ice_b', sides=5, waist=.22, parent=B, loc=(x, y, -.06), rot=(tx, ty, x * 5))
    blob(.5, 'snow', loc=(0, 0, .02), sc=(1.2, 1.1, .22), jit=.1, seed=6, parent=B)
    return m.export(OUT)


def skull_at(B, loc, rot=(0, 0, 0), s=1.0):
    g = grp('skull', B, loc=loc, rot=rot)
    Sp(.26 * s, 'bone', parent=g, loc=(0, 0, .3 * s), segs=8, rings=6, squash=.9)
    Bx((.26 * s, .3 * s, .16 * s), 'bone', parent=g, loc=(.14 * s, 0, .12 * s), bevel=.03 * s)                           # jaw block
    for y in (-.1, .1): Sp(.07 * s, 'black', parent=g, loc=(.21 * s, y * s, .3 * s), segs=6, rings=4)
    Bx((.03 * s, .05 * s, .07 * s), 'black', parent=g, loc=(.26 * s, 0, .2 * s), bevel=.005)
    return g


def build_bones():
    """Sun-bleached carcass: spine, five pairs of ribs arching out of the sand, skull at one end."""
    m, B = new('bones')
    Tb([(-.6, 0, .1), (0, 0, .2), (.5, 0, .12)], .045, 'bone', sides=5, parent=B)
    for i in range(5):
        x = -.45 + i * .2; h = .5 - abs(i - 2) * .07
        for s in (-1, 1): Tb([(x, 0, .16), (x, s * .3, h), (x + .04, s * .4, h * .45), (x + .06, s * .34, .02)], .028, 'bone' if i % 2 else 'bone_d', sides=4, parent=B)
    skull_at(B, (.72, 0, 0), s=.8)
    return m.export(OUT)


def build_skull():
    m, B = new('skull'); skull_at(B, (0, 0, .12), rot=(0, -.12, -.5), s=1.5)
    for a, l in [(2.2, .7), (3.6, .6)]:
        g = grp('b', B, loc=(math.cos(a) * .45, math.sin(a) * .45, .06), rot=(0, 0, a + 1.3))
        Tb([(-l / 2, 0, 0), (l / 2, 0, 0)], .045, 'bone_d', sides=5, parent=g)
        for e in (-1, 1):
            for k in (-1, 1): Sp(.065, 'bone_d', parent=g, loc=(e * l / 2, k * .045, 0), segs=5, rings=3)
    return m.export(OUT)


# ───────────────────────── beach & tundra ─────────────────────────
def build_shell():
    """Conch on the sand: spiral whorls shrinking to the apex, flared pink lip."""
    m, B = new('shell'); g = grp('s', B, loc=(0, 0, .3), rot=(0, math.radians(72), .5))
    L([(0, -.1), (.2, 0), (.38, .22), (.42, .4), (.3, .62), (.22, .68), (.2, .84), (.12, .9), (.1, 1.02), (0, 1.12)], 'shell_a', segs=9, parent=g, smooth=False)
    Pl([(0, -.3), (.34, -.2), (.42, .1), (.3, .36), (0, .3)], .04, 'shell_b', parent=g, loc=(.26, 0, .3), rot=(math.pi / 2, 0, 0), bevel=.01)
    return m.export(OUT)


def build_crab():
    m, B = new('crab')
    blob(.34, 'sand_a', loc=(0, 0, .12), sc=(1.5, 1.3, .5), jit=.15, seed=3, parent=B, flat_bottom=-.12)                 # the rock it suns on
    c = grp('crab', B, loc=(0, 0, .3))
    Sp(.32, 'crab', parent=c, loc=(0, 0, .12), segs=9, rings=6, squash=.5)
    for s in (-1, 1):
        for i in range(3):
            a = s * (.9 + i * .5); Tb([(math.cos(a) * .2, math.sin(a) * .26, .1), (math.cos(a) * .44, math.sin(a) * .5, .2), (math.cos(a) * .56, math.sin(a) * .62, -.05)], .03, 'crab_d', sides=4, parent=c)
        Tb([(.2, s * .2, .12), (.42, s * .34, .2), (.52, s * .2, .26)], .045, 'crab_d', sides=5, parent=c)
        Sp(.12, 'crab', parent=c, loc=(.6, s * .16, .28), segs=6, rings=4, squash=.7)                                       # claw
        Tb([(.24, s * .09, .2), (.26, s * .09, .34)], .015, 'crab_d', sides=4, parent=c); Sp(.035, 'black', parent=c, loc=(.26, s * .09, .36), segs=5, rings=3)
    return m.export(OUT)


def build_parasol():
    """Beach umbrella planted at a slant: eight-gore canopy in alternating colours, pole, a towel at its foot."""
    m, B = new('parasol'); g = grp('p', B, rot=(0, .2, 0))
    Tb([(0, 0, 0), (0, 0, 1.9)], .03, 'pole', sides=6, parent=g)
    for i in range(8):
        a0, a1 = i / 8 * TAU, (i + 1) / 8 * TAU; R = .95
        bm = bmesh.new(); vs = [bm.verts.new(p) for p in [(0, 0, 1.92), (math.cos(a0) * R, math.sin(a0) * R, 1.52), (math.cos(a1) * R, math.sin(a1) * R, 1.52)]]; bm.faces.new(vs)
        sfkit._finish(bm, 'gore', P('red' if i % 2 else 'white'), g, (0, 0, 0), (0, 0, 0), 1, 0, False, {})
    Sp(.05, 'pole', parent=g, loc=(0, 0, 1.94), segs=6, rings=4)
    Bx((.9, .5, .03), 'blue', parent=B, loc=(.35, -.5, .02), rot=(0, 0, .5), bevel=.005)
    return m.export(OUT)


def build_snowman():
    m, B = new('snowman')
    blob(.5, 'snow', loc=(0, 0, .42), sc=(1, 1, .9), sub=2, jit=.04, seed=1, parent=B, flat_bottom=-.4)
    blob(.36, 'snow', loc=(0, 0, 1.06), sub=2, jit=.04, seed=2, parent=B); blob(.26, 'snow', loc=(0, 0, 1.56), sub=2, jit=.04, seed=3, parent=B)
    Cn(.05, .26, 'carrot', parent=B, loc=(.22, 0, 1.56), rot=(0, math.pi / 2, 0), segs=6)
    for y in (-.09, .09): Sp(.035, 'coal', parent=B, loc=(.22, y, 1.66), segs=5, rings=3)
    for z in (.9, 1.08, 1.24): Sp(.035, 'coal', parent=B, loc=(.35 if z < 1.2 else .3, 0, z), segs=5, rings=3)
    torus(.25, .06, P('scarf'), parent=B, loc=(0, 0, 1.34), segs=10, tube=5); Bx((.1, .04, .34), 'scarf', parent=B, loc=(.2, .17, 1.18), rot=(.2, 0, 0), bevel=.01)
    L([(.3, 0), (.3, .03), (.19, .04), (.18, .3), (0, .31)], 'coal', segs=9, parent=B, loc=(0, 0, 1.76), rot=(.1, 0, 0))
    for s in (-1, 1): Tb([(0, s * .3, 1.1), (.1, s * .68, 1.34), (.12, s * .82, 1.3)], .022, 'bark_dark', sides=4, parent=B); Tb([(.1, s * .68, 1.34), (.06, s * .76, 1.5)], .016, 'bark_dark', sides=4, parent=B)
    return m.export(OUT)


# ───────────────────────── cave, volcano, crystal ─────────────────────────
def build_candles():
    """Votive candles melted onto a flat rock: three heights, wax runs, teardrop flames."""
    m, B = new('candles')
    blob(.5, 'dark_a', loc=(0, 0, .12), sc=(1.2, 1.1, .4), jit=.15, seed=5, parent=B, flat_bottom=-.1)
    for x, y, h, r in [(0, 0, .8, .1), (.28, .12, .5, .085), (-.2, .24, .34, .09), (-.05, -.3, .22, .08)]:
        L([(r * 1.6, 0), (r * 1.05, .04), (r, h - .03), (r * 1.15, h), (r * .5, h + .01)], 'wax', segs=7, parent=B, loc=(x, y, .2))
        L([(0, 0), (.045, .05), (.035, .11), (0, .2)], 'flame', segs=6, parent=B, loc=(x, y, .2 + h + .03))
    return m.export(OUT)


def build_crystal_cluster():
    """Quartz-habit cluster on a matrix rock: hexagonal prisms with pointed terminations, one dominant."""
    m, B = new('crystal_cluster')
    blob(.5, 'dark_b', loc=(0, 0, .1), sc=(1.25, 1.1, .4), jit=.2, seed=9, parent=B, flat_bottom=-.1)
    for x, y, r, h, tx, ty, mt in [(0, 0, .22, 1.7, .05, .08, 'xtal'), (.3, .12, .15, 1.1, -.2, .38, 'xtal'), (-.28, .14, .14, .95, .3, -.36, 'xtal_dim'), (.02, -.32, .12, .75, .42, .08, 'xtal'), (-.16, -.2, .1, .55, .3, -.5, 'xtal_dim'), (.26, -.2, .09, .5, .5, .5, 'xtal_dim')]:
        g = grp('c', B, loc=(x, y, .1), rot=(tx, ty, x * 4))
        Pr(6, r, h * .8, mt, r_top=r * .92, parent=g, bevel=0); Cn(r * .92, h * .2, mt, parent=g, loc=(0, 0, h * .8), segs=6)
    return m.export(OUT)


def build_crystal_orb():
    """Scrying sphere on a carved plinth with three claw prongs."""
    m, B = new('crystal_orb')
    L([(.5, 0), (.5, .1), (.4, .16), (.26, .22), (.22, .62), (.3, .7), (.34, .78), (.28, .82)], 'dark_a', segs=8, parent=B, smooth=False)
    for i in range(3): a = i / 3 * TAU; Tb([(math.cos(a) * .3, math.sin(a) * .3, .76), (math.cos(a) * .46, math.sin(a) * .46, 1.1), (math.cos(a) * .3, math.sin(a) * .3, 1.42)], .04, 'gold', sides=4, parent=B, r_end=.015)
    Sp(.36, 'xtal', parent=B, loc=(0, 0, 1.14), segs=10, rings=7); Sp(.16, 'swirl_core', parent=B, loc=(0, 0, 1.14), segs=6, rings=4)
    return m.export(OUT)


def build_crystal_geode():
    """Split geode: dull rind, hollow lined with small bright points."""
    m, B = new('crystal_geode')
    L([(.0, 0), (.5, .08), (.68, .34), (.64, .56), (.5, .62), (.44, .5), (.36, .26), (0, .16)], 'dark_a', segs=9, parent=B, smooth=False, cap=False)
    for i in range(9):
        a = i / 9 * TAU; r = .3 if i % 2 else .14
        Cr(.07, .3 if i % 2 else .38, 'xtal' if i % 3 else 'xtal_dim', sides=5, waist=.3, parent=B, loc=(math.cos(a) * r, math.sin(a) * r, .2), rot=(math.sin(a) * -.5, math.cos(a) * .5, 0))
    return m.export(OUT)


def build_lava_vent():
    """Spatter cone: ragged basalt rim, lava pooled in the throat and one runnel down the flank."""
    m, B = new('lava_vent')
    L([(.85, 0), (.74, .18), (.52, .62), (.36, .98), (.3, 1.04), (.24, .9)], 'basalt_a', segs=9, parent=B, smooth=False, cap=False)
    for i in range(5): a = i * 1.3; blob(.13, 'basalt_b', loc=(math.cos(a) * .31, math.sin(a) * .31, 1.04), jit=.3, seed=20 + i, parent=B)
    L([(0, .9), (.25, .9)], 'lava_hot', segs=9, parent=B, cap=False)
    Tb([(.3, .05, 1.0), (.5, .1, .62), (.72, .2, .2), (.86, .3, .02)], .06, 'lava', sides=5, parent=B, r_end=.09)
    return m.export(OUT)


def build_fire_pit():
    """Fire burning in a ring of basalt blocks: crossed logs, three flame tongues."""
    m, B = new('fire_pit')
    for i in range(8): a = i / 8 * TAU; blob(.17, 'basalt_a' if i % 2 else 'basalt_b', loc=(math.cos(a) * .55, math.sin(a) * .55, .1), sc=(1, 1, .8), jit=.2, seed=40 + i, parent=B, flat_bottom=-.1)
    for a in (0, 1.05, 2.1): Tb([(math.cos(a) * -.4, math.sin(a) * -.4, .08), (math.cos(a) * .4, math.sin(a) * .4, .3)], .07, 'coal', sides=5, parent=B)
    L([(0, 0), (.4, 0)], 'lava', segs=8, parent=B, loc=(0, 0, .05), cap=False)
    for x, y, s, c in [(0, 0, 1, 'flame'), (.14, .1, .7, 'flame_hot'), (-.12, .08, .6, 'flame_hot'), (0, -.14, .5, 'flame')]:
        L([(0, 0), (.2 * s, .16 * s), (.16 * s, .5 * s), (.05 * s, .9 * s), (0, 1.15 * s)], c, segs=6, parent=B, loc=(x, y, .16), smooth=False)
    return m.export(OUT)


# ───────────────────────── sky & candy ─────────────────────────
def build_cloud_puff():
    m, B = new('cloud_puff')
    for i, (x, y, z, r) in enumerate([(0, 0, .55, .52), (.5, .05, .45, .4), (-.48, .1, .42, .38), (.1, -.3, .4, .36), (.12, .1, .88, .36)]):
        blob(r, 'cloud' if z > .43 else 'cloud_s', loc=(x, y, z), sc=(1, 1, .78), sub=2, jit=.05, seed=i, parent=B)
    return m.export(OUT)


def build_balloon():
    """Balloon moored to a stone weight: pear-shaped envelope with a knot, string with slack."""
    m, B = new('balloon')
    blob(.2, 'rock_a', loc=(0, 0, .1), sc=(1.2, 1, .7), jit=.2, seed=3, parent=B, flat_bottom=-.1)
    Tb([(0, 0, .16), (.06, .02, .7), (-.02, 0, 1.25), (.04, 0, 1.6)], .012, 'string', sides=3, parent=B)
    L([(0, 0), (.05, .02), (.03, .06), (.2, .26), (.42, .62), (.46, .9), (.36, 1.18), (.16, 1.32), (0, 1.36)], 'balloon', segs=10, parent=B, loc=(.04, 0, 1.58))
    return m.export(OUT)


def build_wing_statue():
    """Marble wing on a stepped plinth: three ranks of feathers fanning from a shoulder scroll."""
    m, B = new('wing_statue')
    Pr(8, .62, .16, 'marble_d', parent=B, bevel=.02); Pr(8, .48, .3, 'marble', r_top=.4, parent=B, loc=(0, 0, .16), bevel=.02)
    w = grp('w', B, loc=(0, 0, .46), rot=(math.pi / 2, 0, .5))
    for k, (n, l0, mt) in enumerate([(6, 1.5, 'marble'), (5, 1.05, 'marble_d'), (4, .7, 'marble')]):
        for i in range(n):
            a = math.radians(96 - i * (58 / n) - k * 4); l = l0 * (1 - i * .09)
            Pl([(0, -.07), (l * .8, -.1), (l, 0), (l * .8, .1), (0, .07)], .05, mt, parent=w, loc=(-.05 + k * .03, .05, k * .05 - .05), rot=(0, 0, a), bevel=.01)
    Sp(.16, 'marble', parent=w, loc=(0, .12, 0), segs=7, rings=5)
    return m.export(OUT)


def build_star_shard():
    """Fallen star: a five-pointed prism of light half-buried, with the splash of cloudstone it threw up."""
    m, B = new('star_shard')
    for i in range(6): a = i / 6 * TAU; blob(.16, 'cloud_s', loc=(math.cos(a) * .5, math.sin(a) * .5, .07), jit=.2, seed=50 + i, parent=B, flat_bottom=-.07)
    pts = [(math.cos(i / 10 * TAU + math.pi / 2) * (.62 if i % 2 == 0 else .27), math.sin(i / 10 * TAU + math.pi / 2) * (.62 if i % 2 == 0 else .27)) for i in range(10)]
    Pl(pts, .2, 'star', parent=B, loc=(0, 0, .66), rot=(math.radians(74), 0, .5), bevel=.04)
    return m.export(OUT)


def build_lollipop():
    m, B = new('lollipop')
    Tb([(0, 0, 0), (0, 0, 1.35)], .045, 'candy_w', sides=6, parent=B)
    g = grp('d', B, loc=(0, 0, 1.75), rot=(math.pi / 2, 0, .5))
    L([(0, -.09), (.44, -.09), (.52, 0), (.44, .09), (0, .09)], 'candy_w', segs=14, parent=g)
    pts = [(math.cos(t * .55) * (.06 + t * .017), math.sin(t * .55) * (.06 + t * .017), 0) for t in range(26)]              # the swirl, proud of both faces
    for z in (-.1, .1): Tb([(x, y, z) for x, y, _ in pts], .032, 'candy_r', sides=4, parent=g)
    L([(.1, 0), (.07, .05), (.1, .1)], 'candy_b', segs=6, parent=B, loc=(0, 0, 1.2))
    return m.export(OUT)


def build_candy_wrapped():
    """Boiled sweet in a twisted wrapper, lying on its side: striped barrel body and two pleated fans."""
    m, B = new('candy_wrapped'); g = grp('c', B, loc=(0, 0, .34), rot=(0, math.pi / 2, .5))
    L([(.12, -.4), (.3, -.3), (.34, 0), (.3, .3), (.12, .4)], 'candy_r', segs=10, parent=g)
    for z in (-.16, 0, .16): L([(.335, -.035), (.345, 0), (.335, .035)], 'candy_w', segs=10, parent=g, loc=(0, 0, z), cap=False)
    for s in (-1, 1): L([(.1, 0), (.36, s * .34)], 'candy_w', segs=8, parent=g, loc=(0, 0, s * .4), smooth=False, cap=False)
    return m.export(OUT)


def build_cupcake():
    m, B = new('cupcake')
    L([(.42, 0), (.58, .56), (.54, .58)], 'candy_b', segs=12, parent=B, smooth=False)                                       # pleated paper case
    L([(.56, .56), (.66, .66), (.62, .8)], 'cake', segs=10, parent=B)
    for i, (r, z) in enumerate([(.58, .78), (.46, .98), (.32, 1.16), (.17, 1.32)]): torus(r * .62, r * .36, P('icing'), parent=B, loc=(0, 0, z), segs=10, tube=5)
    Sp(.13, 'cherry', parent=B, loc=(0, 0, 1.52), segs=7, rings=5); Tb([(0, 0, 1.62), (.06, 0, 1.78)], .012, 'bark_dark', sides=3, parent=B)
    return m.export(OUT)


def build_donut():
    """Glazed ring doughnut leaning on a sugar cube, with sprinkles on the glaze."""
    m, B = new('donut'); g = grp('d', B, loc=(0, 0, .62), rot=(math.radians(66), 0, .4))
    torus(.46, .24, P('dough'), parent=g, segs=14, tube=7)
    L([(.25, .1), (.3, .2), (.46, .25), (.62, .2), (.68, .08)], 'icing', segs=14, parent=g, cap=False)
    rnd = random.Random(4)
    for i in range(12):
        a = rnd.random() * TAU; r = .36 + rnd.random() * .2
        Bx((.09, .025, .025), ('candy_w', 'candy_b', 'candy_y')[i % 3], parent=g, loc=(math.cos(a) * r, math.sin(a) * r, .25), rot=(0, 0, rnd.random() * 3), bevel=0)
    Bx((.32, .32, .32), 'candy_w', parent=B, loc=(-.3, .46, .16), rot=(0, 0, .3), bevel=.03)
    return m.export(OUT)


def build_gumdrop():
    m, B = new('gumdrop')
    for x, y, s, c in [(0, 0, 1, 'gum_g'), (.5, .2, .7, 'candy_r'), (-.36, .4, .6, 'candy_y')]:
        L([(.36 * s, 0), (.38 * s, .1 * s), (.3 * s, .42 * s), (.16 * s, .58 * s), (0, .62 * s)], c, segs=9, parent=B, loc=(x, y, 0))
    return m.export(OUT)


# ───────────────────────── swamp & ruins ─────────────────────────
def build_frog():
    """Frog squatting on a lily pad: wedge body, folded hind legs, eyes on top of the head."""
    m, B = new('frog')
    pts = [(math.cos(t / 12 * 5.6) * .72, math.sin(t / 12 * 5.6) * .72) for t in range(13)] + [(0, 0)]
    Pl(pts, .03, 'pad', parent=B, loc=(0, 0, .02), bevel=0)
    blob(.32, 'frog', loc=(0, 0, .26), sc=(1.25, 1, .72), sub=2, jit=.04, seed=2, parent=B, rot=(0, -.25, 0))
    Sp(.2, 'frog_b', parent=B, loc=(.2, 0, .2), segs=7, rings=5, squash=.7)
    for s in (-1, 1):
        Sp(.085, 'frog', parent=B, loc=(.24, s * .15, .5), segs=6, rings=4); Sp(.04, 'black', parent=B, loc=(.3, s * .16, .52), segs=5, rings=3)
        Tb([(-.2, s * .2, .2), (-.05, s * .42, .3), (-.3, s * .44, .08), (-.02, s * .5, .05)], .06, 'frog', sides=5, parent=B, r_end=.035)
        Tb([(.26, s * .2, .2), (.36, s * .3, .05)], .04, 'frog', sides=4, parent=B)
    return m.export(OUT)


def build_ruin_columns():
    """Two Doric columns on a shared stylobate: one standing with its capital, one broken with a fallen drum."""
    m, B = new('ruin_columns')
    Bx((1.5, .8, .14), 'ruin_d', parent=B, loc=(0, 0, .07), bevel=.02); Bx((1.36, .66, .1), 'ruin', parent=B, loc=(0, 0, .19), bevel=.02)

    def shaft(x, h, cap):
        for i in range(int(h / .42)):
            z = .24 + i * .42; L([(.21 - i * .008, 0), (.205 - i * .008, .4)], 'ruin' if i % 2 else 'ruin_d', segs=10, parent=B, loc=(x, 0, z), smooth=False)
        top = .24 + int(h / .42) * .42
        if cap: L([(.19, 0), (.3, .1), (.3, .14)], 'ruin', segs=10, parent=B, loc=(x, 0, top)); Bx((.66, .66, .12), 'ruin', parent=B, loc=(x, 0, top + .2), bevel=.02)
    shaft(-.42, 2.1, True); shaft(.42, .9, False)
    L([(.2, 0), (.2, .4)], 'ruin_d', segs=10, parent=B, loc=(.5, -.62, .2), rot=(math.pi / 2, 0, .5), smooth=False)
    blob(.24, 'moss', loc=(.42, 0, 1.06), sc=(1, 1, .35), jit=.15, seed=3, parent=B); blob(.2, 'moss', loc=(-.6, .3, .26), sc=(1, 1, .4), jit=.15, seed=4, parent=B)
    return m.export(OUT)


def build_statue_head():
    """Moai: long head with heavy brow, straight nose, jutting chin; sunk to the shoulders and leaning a little."""
    m, B = new('statue_head'); g = grp('h', B, rot=(0, .1, .3))
    Bx((.62, .78, .5), 'moai_d', parent=g, loc=(0, 0, .25), bevel=.07)
    Bx((.56, .62, 1.3), 'moai', parent=g, loc=(.02, 0, 1.1), taper=.86, bevel=.08)
    Bx((.2, .7, .16), 'moai_d', parent=g, loc=(.28, 0, 1.44), bevel=.03)                                                    # brow
    Bx((.2, .16, .5), 'moai', parent=g, loc=(.34, 0, 1.14), taper=.6, bevel=.03, rot=(0, .14, 0))                           # nose
    Bx((.16, .36, .08), 'moai_d', parent=g, loc=(.3, 0, .8), bevel=.02); Bx((.2, .42, .2), 'moai', parent=g, loc=(.26, 0, .62), bevel=.04)
    for s in (-1, 1): Bx((.14, .06, .56), 'moai_d', parent=g, loc=(0, s * .34, 1.1), bevel=.02)                              # long ears
    blob(.22, 'moss', loc=(-.05, .1, 1.76), sc=(1, 1, .3), jit=.15, seed=5, parent=g)
    return m.export(OUT)


# ───────────────────────── neon, abyss ─────────────────────────
def build_neon_pylon():
    """Signal pylon: tapered four-sided mast with lit seams, a floating diamond beacon on top."""
    m, B = new('neon_pylon')
    Pr(4, .5, .18, 'neon_body', parent=B, rot=(0, 0, .785), bevel=.02); Pr(4, .3, 1.5, 'neon_body', r_top=.16, parent=B, loc=(0, 0, .18), rot=(0, 0, .785), bevel=.015)
    for i in range(4): a = i / 4 * TAU; Tb([(math.cos(a) * .3, math.sin(a) * .3, .2), (math.cos(a) * .165, math.sin(a) * .165, 1.66)], .018, 'neon_c', sides=4, parent=B)
    Bx((.52, .52, .03), 'neon_c', parent=B, loc=(0, 0, .19), bevel=0)
    Cr(.24, .62, 'neon_w', sides=4, waist=.5, parent=B, loc=(0, 0, 1.78))
    return m.export(OUT)


def build_neon_cube():
    m, B = new('neon_cube')
    Pr(4, .46, .12, 'neon_body', parent=B, rot=(0, 0, .785), bevel=.02); L([(0, 0), (.3, 0)], 'neon_m', segs=4, parent=B, loc=(0, 0, .125), rot=(0, 0, .785), cap=False)
    g = grp('c', B, loc=(0, 0, .95), rot=(.62, .62, 0)); Bx((.62, .62, .62), 'neon_body', parent=g, bevel=.03)
    for a in ((.31, 0, 0), (-.31, 0, 0), (0, .31, 0), (0, -.31, 0), (0, 0, .31), (0, 0, -.31)):
        sz = [.34 if c == 0 else .012 for c in a]; Bx(tuple(sz), 'neon_c', parent=g, loc=tuple(c * 1.02 for c in a), bevel=0)
    return m.export(OUT)


def build_neon_spark():
    """Emitter node: low hexagonal socket with three thin light rods of different heights."""
    m, B = new('neon_spark')
    Pr(6, .42, .16, 'neon_body', parent=B, bevel=.02); Pr(6, .3, .08, 'neon_body', parent=B, loc=(0, 0, .16), bevel=.01)
    for i, h in enumerate((1.3, .9, .6)):
        a = i / 3 * TAU; x, y = math.cos(a) * .14, math.sin(a) * .14
        Tb([(x, y, .22), (x, y, .22 + h)], .03, ('neon_w', 'neon_c', 'neon_m')[i], sides=5, parent=B)
        Cr(.07, .16, ('neon_w', 'neon_c', 'neon_m')[i], sides=4, waist=.5, parent=B, loc=(x, y, .26 + h))
    return m.export(OUT)


def build_neon_block():
    """Server monolith for the horizon of the grid: dark slab, rows of lit windows, a bright cap line."""
    m, B = new('neon_block')
    Bx((1.1, .9, 3.0), 'neon_body', parent=B, loc=(0, 0, 1.5), bevel=.03)
    for i in range(6): Bx((.8, .02, .05), 'neon_c' if i % 3 else 'neon_m', parent=B, loc=(0, -.455, .5 + i * .42), bevel=0)
    for i in range(6): Bx((.02, .6, .05), 'neon_c' if i % 2 else 'neon_w', parent=B, loc=(-.555, 0, .5 + i * .42), bevel=0)
    Bx((1.0, .8, .03), 'neon_c', parent=B, loc=(0, 0, 3.01), bevel=0)
    return m.export(OUT)


def build_void_orb():
    """Black sphere held over a ritual dish, with a thin lit accretion ring."""
    m, B = new('void_orb')
    L([(.58, 0), (.6, .08), (.44, .14), (.2, .18), (.16, .3), (.3, .36)], 'idol', segs=8, parent=B, smooth=False)
    Sp(.44, 'void', parent=B, loc=(0, 0, 1.1), segs=12, rings=8)
    torus(.62, .022, P('void_rim'), parent=B, loc=(0, 0, 1.1), rot=(.35, .2, 0), segs=20, tube=4)
    return m.export(OUT)


def build_eye_idol():
    """Watcher: a slit-pupilled eye set in a carved lid of dark stone, raised on a neck of stacked vertebrae."""
    m, B = new('eye_idol')
    Pr(6, .46, .16, 'idol', parent=B, bevel=.02)
    for i in range(4): L([(.2 - i * .02, 0), (.24 - i * .02, .1), (.18 - i * .02, .2)], 'idol', segs=7, parent=B, loc=(0, 0, .16 + i * .2), smooth=False)
    g = grp('e', B, loc=(0, 0, 1.36))
    L([(0, -.46), (.34, -.3), (.46, 0), (.34, .3), (0, .46)], 'idol', segs=10, parent=g, rot=(0, math.pi / 2, 0), scale=(1, 1, .55))
    Sp(.3, 'eye_w', parent=g, loc=(.14, 0, 0), segs=9, rings=6); Sp(.15, 'eye_i', parent=g, loc=(.34, 0, 0), segs=7, rings=5, squash=1.5)
    Bx((.04, .05, .3), 'void', parent=g, loc=(.47, 0, 0), bevel=.01)
    return m.export(OUT)


# ───────────────────────── desk ─────────────────────────
def mug(name, s=1.0, gate=False):
    """Stoneware mug: glazed band, D handle, coffee to just under the rim. The gate version is larger and lies on its
    side with the mouth towards the road, so the slimes march into it."""
    m, B = new(name); g = grp('mug', B, loc=(0, 0, .86 * s) if gate else (0, 0, 0), rot=(0, math.radians(-90), 0) if gate else (0, 0, 0))
    R = .62 * s; h = 1.5 * s
    L([(R * .9, 0), (R, .05 * s), (R, h), (R * .97, h + .02), (R * .9, h), (R * .9, h * .12), (0, h * .1)] if gate else [(R * .9, 0), (R, .05 * s), (R, h), (R * .97, h + .02), (R * .9, h), (R * .9, h * .82)], 'mug', segs=16, parent=g, cap=False)
    L([(R * 1.005, h * .3), (R * 1.012, h * .5), (R * 1.005, h * .7)], 'mug_band', segs=16, parent=g, cap=False)
    if gate: L([(0, h * .1), (R * .9, h * .12)], 'coffee', segs=16, parent=g, cap=False)
    else: L([(0, h * .82), (R * .9, h * .82)], 'coffee', segs=16, parent=g, cap=False); L([(0, 0), (R * .9, 0)], 'mug', segs=16, parent=g, cap=False)
    Tb([(R * .95, 0, h * .78), (R * 1.55, 0, h * .72), (R * 1.6, 0, h * .4), (R * .95, 0, h * .24)], .085 * s, 'mug', sides=6, parent=g)
    return m.export(OUT)


def build_paperclip():
    m, B = new('paperclip'); g = grp('c', B, loc=(0, 0, .05), rot=(0, -.1, .4))
    pts = [(.5, .2, 0), (-.6, .2, 0), (-.74, .1, 0), (-.74, -.14, 0), (-.6, -.24, 0), (.66, -.24, 0), (.8, -.1, 0), (.8, .3, .02), (.66, .4, .02), (-.3, .4, .02), (-.44, .3, .02), (-.44, .06, .02)]
    Tb(pts, .045, 'steel', sides=5, parent=g)
    return m.export(OUT)


def build_pencil():
    """Pencil propped on an eraser block: hexagonal barrel, ferrule, sharpened cone with graphite point."""
    m, B = new('pencil')
    Bx((.5, .3, .22), 'eraser', parent=B, loc=(-.35, 0, .11), bevel=.03, rot=(0, 0, .2))
    g = grp('p', B, loc=(-.9, 0, .06), rot=(0, math.radians(-90 + 12), 0))
    Pr(6, .1, 1.3, 'pencil', parent=g, loc=(0, 0, .26), bevel=0); L([(.105, .12), (.105, .26)], 'steel', segs=6, parent=g, smooth=False); L([(.095, 0), (.095, .12)], 'eraser', segs=6, parent=g)
    Cn(.1, .26, 'wood_p', parent=g, loc=(0, 0, 1.56), segs=6); Cn(.035, .09, 'graphite', parent=g, loc=(0, 0, 1.73), segs=6)
    return m.export(OUT)


def build_books():
    m, B = new('books'); z = 0
    for i, (w, d, h, c, a) in enumerate([(1.3, .95, .22, 'book_b', .1), (1.2, .9, .26, 'book_r', -.15), (1.0, .8, .18, 'book_g', .3)]):
        g = grp('b', B, loc=(0, 0, z), rot=(0, 0, a))
        Bx((w, d, h), c, parent=g, loc=(0, 0, h / 2), bevel=.02); Bx((w - .06, d - .04, h - .07), 'page', parent=g, loc=(.03, 0, h / 2), bevel=0)
        Bx((.02, d * .5, .03), 'gold', parent=g, loc=(-w / 2 - .005, 0, h / 2), bevel=0); z += h
    return m.export(OUT)


def build_mouse():
    """Computer mouse: arched shell split into two buttons with a scroll wheel, cable leaving the front."""
    m, B = new('mouse')
    blob(.5, 'plastic', loc=(0, 0, .1), sc=(1.35, .82, .52), sub=2, jit=.02, seed=1, parent=B, flat_bottom=-.1)
    blob(.3, 'plastic_l', loc=(.3, 0, .2), sc=(1.1, 1.1, .42), sub=2, jit=.02, seed=2, parent=B)
    Bx((.5, .015, .02), 'black', parent=B, loc=(.36, 0, .33), bevel=0)
    L([(.06, -.03), (.07, 0), (.06, .03)], 'steel', segs=8, parent=B, loc=(.4, 0, .33), rot=(math.pi / 2, 0, 0))
    Tb([(.66, 0, .1), (.9, .05, .04), (1.1, -.1, .03), (1.3, .05, .03)], .025, 'black', sides=4, parent=B)
    return m.export(OUT)


def build_sticky_note():
    m, B = new('sticky_note')
    for i, (c, a, x) in enumerate([('note', .1, 0), ('note_p', -.4, .5)]):
        Bx((.8, .8, .02), c, parent=B, loc=(x, x * .4, .012 + i * .02), rot=(0, 0, a), bevel=0)
        Bx((.26, .78, .02), c, parent=B, loc=(x + .34 * math.cos(a), x * .4 + .34 * math.sin(a), .05 + i * .02), rot=(0, -.3, a), bevel=0)     # curled edge
    return m.export(OUT)


# ───────────────────────── spooky ─────────────────────────
def build_pumpkin():
    """Jack-o'-lantern: ribbed gourd, crooked stem, face cut through to the candle inside."""
    m, B = new('pumpkin')
    for i in range(8):
        a = i / 8 * TAU; Sp(.34, 'pumpkin' if i % 2 else 'pumpkin_d', parent=B, loc=(math.cos(a) * .3, math.sin(a) * .3, .44), segs=7, rings=6, squash=1.28)
    Tb([(0, 0, .84), (.03, 0, .98), (.14, .03, 1.06)], .06, 'bark_dark', sides=5, parent=B, r_end=.04)
    for y in (-.2, .2): Pl([(-.1, 0), (.1, 0), (0, .17)], .06, 'jack', parent=B, loc=(.6, y, .5), rot=(math.pi / 2, 0, math.pi / 2), bevel=0)
    Pl([(-.26, .1), (-.14, .02), (-.05, .09), (.05, .02), (.14, .09), (.26, .1), (.15, -.08), (-.15, -.08)], .06, 'jack', parent=B, loc=(.62, 0, .3), rot=(math.pi / 2, 0, math.pi / 2), bevel=0)
    return m.export(OUT)


def build_ghost():
    """Bedsheet ghost: domed head, body flaring to a scalloped hem that clears the ground, hollow eyes and mouth."""
    m, B = new('ghost'); n = 12; bm = bmesh.new(); rings = []
    prof = [(.0, 1.7), (.22, 1.64), (.36, 1.46), (.4, 1.2), (.42, .8), (.5, .45), (.6, .3)]
    for k, (r, z) in enumerate(prof):
        if r == 0: rings.append([bm.verts.new((0, 0, z))]); continue
        last = k == len(prof) - 1
        rings.append([bm.verts.new((math.cos(i / n * TAU) * r, math.sin(i / n * TAU) * r, z - (.14 if last and i % 2 else 0))) for i in range(n)])
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            if len(a) == 1: bm.faces.new((a[0], b[i], b[j]))
            else: bm.faces.new((a[i], b[i], b[j], a[j]))
    sfkit._finish(bm, 'sheet', P('ghost'), B, (0, 0, 0), (0, 0, 0), 1, 0, True, {})
    for y in (-.14, .14): Sp(.07, 'black', parent=B, loc=(.36, y, 1.38), segs=6, rings=4, squash=1.4)
    Sp(.06, 'black', parent=B, loc=(.4, 0, 1.16), segs=6, rings=4, squash=1.6)
    for s in (-1, 1): Tb([(.1, s * .36, 1.1), (.3, s * .56, 1.0), (.42, s * .6, 1.1)], .08, 'ghost', sides=5, parent=B, r_end=.05)
    return m.export(OUT)


def build_bat_post():
    """Crooked signpost with a bat hanging from the arm, wings folded."""
    m, B = new('bat_post')
    Tb([(0, 0, 0), (.06, 0, 1.0), (0, 0, 1.9)], .08, 'wood_d', sides=5, parent=B, r_end=.06)
    Bx((1.0, .06, .26), 'wood', parent=B, loc=(.3, 0, 1.55), rot=(0, -.1, 0), bevel=.015); Pl([(0, -.13), (.2, 0), (0, .13)], .06, 'wood', parent=B, loc=(.8, 0, 1.6), rot=(math.pi / 2, .1, 0), bevel=0)
    blob(.2, 'bark_dead', loc=(0, 0, .08), sc=(1.4, 1.3, .5), jit=.2, seed=3, parent=B, flat_bottom=-.08)
    b = grp('bat', B, loc=(.5, 0, 1.4))
    L([(0, 0), (.09, -.08), (.11, -.26), (.07, -.4), (0, -.46)], 'bat', segs=6, parent=b)
    for s in (-1, 1): Pl([(0, 0), (.16, -.05), (.2, -.36), (.1, -.3), (.04, -.4), (0, -.3)], .02, 'bat', parent=b, loc=(0, s * .07, -.04), rot=(math.pi / 2, 0, s * .5 + math.pi / 2), bevel=0)
    for s in (-1, 1): Cn(.03, .08, 'bat', parent=b, loc=(0, s * .04, -.5), rot=(math.pi, 0, 0), segs=4)
    return m.export(OUT)


def build_gravestone():
    """Leaning headstone with a rounded top and a carved cross, grave mound in front, a smaller marker beside it."""
    m, B = new('gravestone'); g = grp('s', B, rot=(0, -.1, .15))
    pts = [(-.36, 0), (.36, 0), (.36, .8)] + [(math.cos(t / 6 * math.pi) * .36, .8 + math.sin(t / 6 * math.pi) * .3) for t in range(1, 6)] + [(-.36, .8)]
    Pl(pts, .2, 'grave', parent=g, rot=(math.pi / 2, 0, math.pi / 2), bevel=.02)
    Bx((.03, .08, .44), 'grave_d', parent=g, loc=(.105, 0, .72), bevel=0); Bx((.03, .3, .08), 'grave_d', parent=g, loc=(.105, 0, .8), bevel=0)
    Bx((.3, .9, .12), 'grave_d', parent=B, loc=(0, 0, .06), bevel=.02)
    blob(.5, 'bark_dead', loc=(.66, 0, .04), sc=(1.3, .8, .3), jit=.12, seed=2, parent=B, flat_bottom=-.03)
    Bx((.14, .4, .5), 'grave_d', parent=B, loc=(-.1, .72, .22), rot=(.1, .1, -.3), taper=.8, bevel=.03)
    return m.export(OUT)


# ───────────────────────── set pieces ─────────────────────────
def build_portal():
    """Spawn portal: a free-standing arch the slimes walk out of. The opening (along X, 2.6 m wide) clears the 2 m road.
    Piers of coursed blocks on plinths, nine voussoirs with a projecting keystone that holds a crystal, and two
    buttress stones each side. The swirling membrane is drawn by the renderer inside the opening."""
    m, B = new('portal'); rnd = random.Random(3)
    for s in (-1, 1):
        y = s * 1.55
        Bx((.86, .78, .22), 'stone_d', parent=B, loc=(0, y, .11), bevel=.03)
        for i in range(4): Bx((.64 + rnd.uniform(-.03, .03), .58, .4), 'stone' if i % 2 else 'stone_l', parent=B, loc=(rnd.uniform(-.02, .02), y, .42 + i * .41), bevel=.035)
        Bx((.74, .68, .14), 'stone_d', parent=B, loc=(0, y, 1.92), bevel=.025)                                               # impost
        Bx((.5, .5, .7), 'stone_d', parent=B, loc=(0, y + s * .5, .35), taper=.6, bevel=.04)                                 # buttress
    for i in range(9):
        a = math.radians(8 + i * 20.5); key = i == 4
        Bx((.7 if key else .62, .56, .56 if key else .44), 'stone_l' if key else ('stone' if i % 2 else 'stone_d'), parent=B, loc=(0, math.cos(a) * 1.55, 2.0 + math.sin(a) * 1.5 + (.06 if key else 0)), rot=(a - math.pi / 2, 0, 0), bevel=.035, taper=.9)
    Cr(.2, .62, 'xtal', sides=6, waist=.4, parent=B, loc=(0, 0, 3.72))
    for s in (-1, 1): Cr(.1, .36, 'xtal_dim', sides=5, waist=.4, parent=B, loc=(0, s * 1.55, 2.0))
    return m.export(OUT)


def build_gate():
    """Exit gate the slimes march into: a gatehouse across the road end. Front (facing -X, where the slimes come from)
    has the archway with a raised portcullis; two round flanking towers with battlements and conical roofs; banners
    hang either side of the arch and a pennant flies from each roof (material 'flag' = waves, tinted per theme)."""
    m, B = new('gate'); rnd = random.Random(7)
    Bx((1.7, 2.3, 2.3), 'stone', parent=B, loc=(.1, 0, 1.15), bevel=.04)                                                      # gate passage block
    Bx((.2, 1.5, 1.2), 'black', parent=B, loc=(-.72, 0, .6), bevel=0)                                                         # dark throat of the arch
    for i in range(7):
        a = math.radians(i * 30); Bx((.3, .34, .3), 'stone_l' if i % 2 else 'stone_d', parent=B, loc=(-.78, math.cos(a) * .82, 1.2 + math.sin(a) * .62), rot=(a - math.pi / 2, 0, 0), bevel=.03, taper=.88)
    for s in (-1, 1): Bx((.3, .3, 1.2), 'stone_l', parent=B, loc=(-.78, s * .86, .6), bevel=.03)
    for y in (-.5, -.25, 0, .25, .5): Tb([(-.74, y, 1.3), (-.74, y, 1.78 - abs(y) * .5)], .03, 'iron', sides=4, parent=B)     # portcullis teeth
    Tb([(-.74, -.62, 1.42), (-.74, .62, 1.42)], .03, 'iron', sides=4, parent=B)
    for i in range(5): Bx((.34, .3, .26), 'stone_l', parent=B, loc=(-.72, -.8 + i * .4, 2.44), bevel=.03)                      # merlons over the arch
    Bx((1.8, 2.36, .14), 'stone_d', parent=B, loc=(.1, 0, 2.26), bevel=.025)
    for s in (-1, 1):
        y = s * 1.42; t = grp('tower', B, loc=(.05, y, 0))
        L([(.82, 0), (.78, .2), (.7, .3), (.66, 2.5), (.8, 2.66), (.8, 2.86)], 'stone', segs=12, parent=t, smooth=False)
        for z in (.9, 1.7): L([(.672, 0), (.69, .04), (.672, .08)], 'stone_d', segs=12, parent=t, loc=(0, 0, z), cap=False)     # string courses
        for i in range(8): a = i / 8 * TAU; Bx((.26, .3, .28), 'stone_l', parent=t, loc=(math.cos(a) * .7, math.sin(a) * .7, 3.0), rot=(0, 0, a), bevel=.03)
        L([(.62, 2.86), (0, 3.9)], 'roof', segs=10, parent=t, smooth=False, cap=False)
        Tb([(0, 0, 3.86), (0, 0, 4.5)], .025, 'iron', sides=4, parent=t)
        Pl([(0, 0), (.6, -.08), (.44, -.17), (.6, -.26), (0, -.34)], .014, 'flag', parent=t, loc=(0, 0, 4.48), rot=(math.pi / 2, 0, 0), bevel=0)
        Bx((.04, .1, .34), 'black', parent=t, loc=(-.67, 0, 1.9), bevel=0)                                                    # arrow loop
    for s in (-1, 1):                                                                                                          # banners on the tower fronts
        Tb([(-.7, s * 1.42 - .3, 2.36), (-.7, s * 1.42 + .3, 2.36)], .025, 'wood_d', sides=4, parent=B)
        Pl([(-.24, 0), (.24, 0), (.24, -.86), (0, -1.08), (-.24, -.86)], .014, 'flag', parent=B, loc=(-.71, s * 1.42, 2.34), rot=(math.pi / 2, 0, -math.pi / 2), bevel=0)
    return m.export(OUT)


BUILD = {
    'tree_oak': lambda: broadleaf('tree_oak', ('leaf_b', 'leaf_a', 'leaf_c'), seed=1), 'tree_autumn': lambda: broadleaf('tree_autumn', ('aut_b', 'aut_a', 'aut_c'), seed=2),
    'tree_maple': lambda: broadleaf('tree_maple', ('maple_b', 'maple_a', 'maple_c'), bark='bark_dark', h=1.0, crown=.7, seed=3),
    'tree_swamp': lambda: broadleaf('tree_swamp', ('swamp_b', 'swamp_a', 'swamp_c'), bark='bark_dead', h=1.25, crown=.74, seed=5),
    'tree_pine': lambda: conifer('tree_pine', ('pine_a', 'pine_b')), 'tree_pine_snow': lambda: conifer('tree_pine_snow', ('pine_b', 'pine_a'), snowy=True),
    'tree_dead': build_tree_dead, 'palm': build_palm, 'bush': lambda: build_bush('bush', ('leaf_b', 'leaf_a', 'leaf_c')), 'bush_autumn': lambda: build_bush('bush_autumn', ('aut_b', 'maple_a', 'aut_c')),
    'flowers_daisy': lambda: flowers('flowers_daisy', daisy), 'flowers_tulip': lambda: flowers('flowers_tulip', tulip), 'fern': build_fern, 'reeds': build_reeds, 'lotus': build_lotus,
    'mushroom_red': lambda: mushrooms('mushroom_red', 'cap_red'), 'mushroom_glow': lambda: mushrooms('mushroom_glow', 'cap_glow', glow=True), 'cactus': build_cactus,
    'leaf_pile': build_leaf_pile, 'log_pile': build_log_pile,
    'rock': lambda: rocks('rock', 'rock_a', 'rock_b'), 'rock_sand': lambda: rocks('rock_sand', 'sand_a', 'sand_b'), 'rock_dark': lambda: rocks('rock_dark', 'dark_a', 'dark_b'),
    'rock_basalt': lambda: rocks('rock_basalt', 'basalt_a', 'basalt_b'), 'rock_snow': lambda: rocks('rock_snow', 'rock_a', 'rock_b', snow=True),
    'stalagmite': build_stalagmite, 'mesa': build_mesa, 'ice_block': build_ice_block, 'ice_shards': build_ice_shards, 'bones': build_bones, 'skull': build_skull,
    'shell': build_shell, 'crab': build_crab, 'parasol': build_parasol, 'snowman': build_snowman, 'candles': build_candles,
    'crystal_cluster': build_crystal_cluster, 'crystal_orb': build_crystal_orb, 'crystal_geode': build_crystal_geode, 'lava_vent': build_lava_vent, 'fire_pit': build_fire_pit,
    'cloud_puff': build_cloud_puff, 'balloon': build_balloon, 'wing_statue': build_wing_statue, 'star_shard': build_star_shard,
    'lollipop': build_lollipop, 'candy_wrapped': build_candy_wrapped, 'cupcake': build_cupcake, 'donut': build_donut, 'gumdrop': build_gumdrop,
    'frog': build_frog, 'ruin_columns': build_ruin_columns, 'statue_head': build_statue_head,
    'neon_pylon': build_neon_pylon, 'neon_cube': build_neon_cube, 'neon_spark': build_neon_spark, 'neon_block': build_neon_block, 'void_orb': build_void_orb, 'eye_idol': build_eye_idol,
    'mug': lambda: mug('mug'), 'mug_gate': lambda: mug('mug_gate', s=1.5, gate=True), 'paperclip': build_paperclip, 'pencil': build_pencil, 'books': build_books, 'mouse': build_mouse, 'sticky_note': build_sticky_note,
    'pumpkin': build_pumpkin, 'ghost': build_ghost, 'bat_post': build_bat_post, 'gravestone': build_gravestone, 'portal': build_portal, 'gate': build_gate,
}

if __name__ == '__main__':
    ids = [a for a in sys.argv[1:] if a in BUILD] or list(BUILD)
    failed = []
    for i in ids:
        try: BUILD[i]()
        except Exception as e:                                   # keep going: one bad prop must not block the rest
            import traceback; traceback.print_exc(); failed.append(i)
    print('[props] built', len(ids) - len(failed), 'failed', failed)
