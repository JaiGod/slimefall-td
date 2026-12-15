"""
avatar.py — the player's avatar for Walk mode: the Slime Warden.

    python3 tools/blender/avatar.py                 # writes www/assets/models/avatar/warden.glb
    node tools/optimize-models.mjs avatar/warden.glb
    node tools/gen-manifest.mjs

Design brief. The warden is the person who keeps the roads: a field ranger of the slime country, not a soldier.
1.75 m adult, real proportions (about 7.5 heads), dressed for long days outdoors in wet weather:
  * wide-brimmed felt hat (keeps rain off; its brim is also what makes the figure readable from the top-down camera)
  * waxed-canvas frock coat in warden green with a split back (two tails, so the legs can stride), shoulder cape
    over it, cream shirt collar at the neck
  * moleskin trousers, tall leather boots with a heel and a welted sole
  * belt with a brass buckle; a leather satchel on the left hip (field notes, sample jars) on a strap across the chest
  * in the right hand a warden's crook: an ash staff with an iron ferrule, a forged crook at the top and a small
    brass storm lantern hanging from it (light on dark roads; it is the one emissive part)

RIG. No skinning: every body segment is its own node with its pivot at the joint, and the renderer animates
idle / walk / run procedurally (www/src/game/render3d/explore/avatar.js). Nodes (all rest pose = standing straight,
arms hanging, facing +X like every model in the game; left = +Y):

    warden
      hips                     pelvis, belt, satchel
        coattails              the two back tails of the coat (sway with the stride)
        thigh_L / thigh_R      hip joints
          shin_L / shin_R      knees
            foot_L / foot_R    ankles
        spine                  coat body, cape, strap
          head                 neck base: neck, head, hair, hat
          arm_L / arm_R        shoulders
            fore_L / fore_R    elbows (forearm + gloved hand)
              staff            (under fore_R) the crook, pivot in the hand, so the renderer can keep it upright
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from sfkit import *
import sfkit

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'www', 'assets', 'models', 'avatar')

# Cloth and skin are not in the shared tower palette (towers wear no clothes); they are added here, for this model only.
PALETTE.update({
    'skin':        ('#c68a63', 0.0, 0.62, 0),
    'hair':        ('#3b271b', 0.0, 0.8, 0),
    'coat':        ('#3e5c43', 0.0, 0.78, 0),   # waxed canvas: a little sheen
    'coat_dark':   ('#2d4433', 0.0, 0.85, 0),
    'shirt':       ('#dcd0b2', 0.0, 0.92, 0),
    'trousers':    ('#6b5a45', 0.0, 0.95, 0),   # moleskin
    'boot':        ('#4b2f1e', 0.0, 0.55, 0),
    'sole':        ('#2a1d15', 0.0, 0.9, 0),
    'felt':        ('#5c4029', 0.0, 0.95, 0),
    'hatband':     ('#7a2f2a', 0.0, 0.85, 0),
})


def ell(sx=1.0, sy=1.0):
    """Scale tuple that turns a lathe's round section into an ellipse (bodies are wider than they are deep)."""
    return (sx, sy, 1.0)


def leg(side, H):
    """One leg; pivots at the hip, knee and ankle. side = +1 left, -1 right."""
    y = side * 0.095
    thigh = grp('thigh_' + ('L' if side > 0 else 'R'), H, loc=(0, y, -0.04))             # hip joint, world z 0.92
    # thigh: full at the top, tapering to the knee; moleskin
    lathe([(0.0, 0.02), (0.075, 0.015), (0.086, -0.04), (0.083, -0.16), (0.072, -0.32), (0.06, -0.42), (0.058, -0.45)], 'trousers', segs=12, parent=thigh, scale=ell(1.0, 0.92))
    shin = grp('shin_' + ('L' if side > 0 else 'R'), thigh, loc=(0, 0, -0.44))           # knee, world z 0.48
    # knee and calf in trousers, then the boot shaft from mid-calf (folded top cuff)
    lathe([(0.0, 0.03), (0.058, 0.02), (0.06, -0.04), (0.062, -0.12), (0.055, -0.16)], 'trousers', segs=12, parent=shin)
    lathe([(0.064, -0.13), (0.07, -0.15), (0.068, -0.2), (0.062, -0.24), (0.05, -0.33), (0.047, -0.38), (0.05, -0.41), (0.0, -0.41)], 'boot', segs=12, parent=shin, name='shaft')
    torus(0.066, 0.009, 'leather', parent=shin, loc=(0, 0, -0.145), segs=14, tube=5)    # turned-down cuff of the boot top
    box((0.012, 0.03, 0.05), 'brass', bevel=0.004, parent=shin, loc=(0.0, side * 0.066, -0.3))   # side buckle of the boot strap
    torus(0.051, 0.006, 'leather', parent=shin, loc=(0, 0, -0.3), segs=12, tube=4)
    foot = grp('foot_' + ('L' if side > 0 else 'R'), shin, loc=(0, 0, -0.40))            # ankle, world z 0.08
    # boot foot: tapered vamp from the heel to a rounded toe, welted sole and a stacked heel
    box((0.24, 0.088, 0.075), 'boot', bevel=0.022, parent=foot, loc=(0.065, 0, -0.035), taper=0.8)
    sphere(0.046, 'boot', parent=foot, loc=(0.175, 0, -0.045), segs=10, rings=6, squash=0.75)
    box((0.29, 0.098, 0.02), 'sole', bevel=0.008, parent=foot, loc=(0.07, 0, -0.072))
    box((0.07, 0.085, 0.03), 'sole', bevel=0.006, parent=foot, loc=(-0.035, 0, -0.06))
    return thigh


def arm(side, S):
    """One arm; pivots at the shoulder and elbow. Sleeves are coat, the hand is a leather work glove."""
    nm = 'L' if side > 0 else 'R'
    up = grp('arm_' + nm, S, loc=(0, side * 0.2, 0.41))                                   # shoulder joint, world z 1.43
    lathe([(0.0, 0.04), (0.058, 0.03), (0.062, -0.02), (0.056, -0.15), (0.05, -0.27), (0.049, -0.3)], 'coat', segs=10, parent=up, scale=ell(0.95, 0.9))
    fore = grp('fore_' + nm, up, loc=(0, 0, -0.29))                                       # elbow, world z 1.14
    lathe([(0.0, 0.02), (0.05, 0.015), (0.05, -0.08), (0.046, -0.18), (0.052, -0.2), (0.05, -0.215)], 'coat', segs=10, parent=fore)   # sleeve with a turned cuff
    lathe([(0.038, -0.2), (0.042, -0.22), (0.04, -0.245), (0.0, -0.245)], 'leather', segs=10, parent=fore, cap=False)                  # glove gauntlet
    # gloved hand: palm block, four fingers curled (a hand that grips), thumb
    box((0.075, 0.03, 0.085), 'leather', bevel=0.012, parent=fore, loc=(0.008, 0, -0.29))
    box((0.04, 0.032, 0.05), 'leather', bevel=0.012, parent=fore, loc=(0.03, 0, -0.335), rot=(0, 0.5, 0))
    box((0.022, 0.026, 0.05), 'leather', bevel=0.009, parent=fore, loc=(0.045, -side * 0.012, -0.27), rot=(0.3 * side, 0.6, 0))
    return up, fore


def build_warden():
    m = Model('warden'); bpy.data.objects.remove(m.base, do_unlink=True)
    R = m.root
    # ── hips: pelvis, belt, satchel ──
    H = grp('hips', R, loc=(0, 0, 0.96))
    lathe([(0.0, -0.1), (0.12, -0.095), (0.16, -0.05), (0.165, 0.0), (0.155, 0.06), (0.0, 0.065)], 'trousers', segs=16, parent=H, scale=ell(0.68, 1.0), name='pelvis')
    torus(0.163, 0.022, 'leather', parent=H, loc=(0, 0, 0.055), segs=24, tube=6, scale=ell(0.7, 1.0))     # belt
    box((0.02, 0.07, 0.055), 'brass', bevel=0.006, parent=H, loc=(0.122, 0, 0.055))                     # buckle frame
    box((0.012, 0.04, 0.03), 'leather', bevel=0.004, parent=H, loc=(0.13, 0, 0.055))
    # satchel on the left hip: body, rounded flap, buckle, side gusset
    sat = grp('satchel', H, loc=(-0.02, 0.215, -0.07))
    box((0.24, 0.085, 0.19), 'leather', bevel=0.022, parent=sat)
    box((0.25, 0.092, 0.11), 'boot', bevel=0.02, parent=sat, loc=(0, 0.004, 0.05))                     # flap
    box((0.035, 0.012, 0.045), 'brass', bevel=0.004, parent=sat, loc=(0, 0.052, 0.0))
    box((0.012, 0.012, 0.07), 'leather', bevel=0.003, parent=sat, loc=(0, 0.05, 0.035))
    for s in (-1, 1): tube([(s * 0.12, 0.0, 0.09), (s * 0.08, -0.01, 0.2)], 0.012, 'leather', parent=sat, sides=5)
    # coat tails: two panels hanging from the belt at the back, split at the spine, flared at the hem
    tails = grp('coattails', H, loc=(-0.06, 0, 0.04))
    for s in (-1, 1):
        plate([(0.0, 0.0), (0.0, s * 0.17), (-0.06, s * 0.2), (-0.08, s * 0.01)], 0.02, 'coat', parent=tails, rot=(0, -math.pi / 2 + 0.12, 0), loc=(-0.035, 0, -0.27), bevel=0.006)
    # side skirts of the coat (front stays open so the thighs can swing through)
    for s in (-1, 1):
        plate([(0.0, 0.0), (0.12, 0.0), (0.14, -0.31), (-0.02, -0.33)], 0.018, 'coat', parent=tails, loc=(0.05, s * 0.165, 0.02), rot=(math.pi / 2, 0, 0), bevel=0.005)
    leg(1, H); leg(-1, H)

    # ── spine: coat body, collar, cape, strap ──
    S = grp('spine', H, loc=(0, 0, 0.06))                                                                 # lower back, world z 1.02
    lathe([(0.15, -0.02), (0.152, 0.06), (0.17, 0.2), (0.185, 0.3), (0.19, 0.37), (0.17, 0.43), (0.1, 0.48), (0.065, 0.5), (0.0, 0.5)], 'coat', segs=18, parent=S, scale=ell(0.62, 1.0), name='torso')
    # coat front: lapels (two darker plates meeting at the buttons) and a column of brass buttons
    for s in (-1, 1):
        plate([(0.0, 0.0), (s * 0.075, 0.0), (s * 0.03, -0.24), (0.0, -0.25)], 0.012, 'coat_dark', parent=S, loc=(0.104, 0, 0.44), rot=(math.pi / 2, 0, math.pi / 2 + 0.25 * 0), bevel=0.003)
    for i in range(4): sphere(0.011, 'brass', parent=S, loc=(0.112, 0, 0.12 + i * 0.07), segs=6, rings=4, squash=0.6)
    lathe([(0.075, 0.46), (0.07, 0.5), (0.062, 0.53), (0.058, 0.54)], 'shirt', segs=14, parent=S, cap=False, scale=ell(0.9, 1.0), name='collar')
    # shoulder cape: a short cone of darker waxed canvas over the shoulders, hood folded down at the back
    lathe([(0.075, 0.53), (0.13, 0.5), (0.22, 0.43), (0.255, 0.34), (0.265, 0.3)], 'coat_dark', segs=20, parent=S, cap=False, scale=ell(0.72, 1.0), name='cape')
    torus(0.07, 0.03, 'coat_dark', parent=S, loc=(-0.09, 0, 0.47), rot=(0, 1.2, 0), segs=14, tube=6, scale=ell(1.0, 1.2))     # folded hood
    # satchel strap: right shoulder, diagonally across the chest to the left hip
    tube([(0.0, -0.17, 0.5), (0.11, -0.1, 0.38), (0.12, 0.05, 0.18), (0.08, 0.17, -0.02), (0.0, 0.21, -0.07)], 0.014, 'leather', parent=S, sides=5, name='strap')
    tube([(0.0, -0.17, 0.5), (-0.1, -0.1, 0.38), (-0.11, 0.06, 0.16), (-0.06, 0.18, -0.03)], 0.014, 'leather', parent=S, sides=5, name='strap_b')

    # ── head ──
    Hd = grp('head', S, loc=(0, 0, 0.46))                                                                 # neck base, world z 1.48
    lathe([(0.052, 0.0), (0.05, 0.06), (0.048, 0.1), (0.0, 0.1)], 'skin', segs=10, parent=Hd, name='neck')
    sphere(0.1, 'skin', parent=Hd, loc=(0.005, 0, 0.155), segs=18, rings=12, squash=1.12, scale=(0.95, 0.9, 1.0), name='skull')
    sphere(0.05, 'skin', parent=Hd, loc=(0.05, 0, 0.1), segs=10, rings=6, squash=0.8, scale=(1.0, 1.3, 1.0), name='jaw')
    cone(0.017, 0.04, 'skin', parent=Hd, loc=(0.088, 0, 0.152), rot=(0, math.pi / 2 + 0.25, 0), segs=6)   # nose
    for s in (-1, 1):
        sphere(0.022, 'skin', parent=Hd, loc=(0.0, s * 0.09, 0.155), segs=8, rings=5, scale=(0.6, 0.35, 1.0))   # ears
        sphere(0.009, 'sole', parent=Hd, loc=(0.083, s * 0.033, 0.178), segs=6, rings=4)                       # eyes
        box((0.012, 0.035, 0.008), 'hair', bevel=0.003, parent=Hd, loc=(0.085, s * 0.033, 0.198))           # brows
    # hair: a tied-back crop showing below the hat at the back and sides, and a short beard along the jaw
    sphere(0.103, 'hair', parent=Hd, loc=(-0.022, 0, 0.168), segs=14, rings=9, squash=1.0, scale=(0.95, 0.92, 0.9))
    sphere(0.028, 'hair', parent=Hd, loc=(-0.1, 0, 0.12), segs=8, rings=5)                                # tied knot
    lathe([(0.0, 0.07), (0.05, 0.075), (0.055, 0.1), (0.05, 0.13), (0.0, 0.1)], 'hair', segs=12, parent=Hd, loc=(0.045, 0, 0.0), scale=ell(0.9, 1.25), name='beard')
    # hat: wide brim with a slight droop at the edge, pinched crown, red band with a brass buckle, a feather
    hat = grp('hat', Hd, loc=(0.0, 0, 0.225), rot=(0, -0.08, 0))
    lathe([(0.0, 0.006), (0.1, 0.006), (0.18, 0.0), (0.215, -0.016), (0.22, -0.024), (0.212, -0.02), (0.17, -0.01), (0.1, -0.008), (0.0, -0.008)], 'felt', segs=24, parent=hat, scale=ell(1.08, 1.0), name='brim')
    lathe([(0.108, 0.0), (0.104, 0.05), (0.098, 0.09), (0.085, 0.115), (0.04, 0.123), (0.0, 0.112)], 'felt', segs=18, parent=hat, scale=ell(1.12, 1.0), name='crown')
    lathe([(0.109, 0.004), (0.107, 0.035), (0.0, 0.035)], 'hatband', segs=18, parent=hat, scale=ell(1.12, 1.0), cap=False, name='band')
    box((0.012, 0.03, 0.026), 'brass', bevel=0.004, parent=hat, loc=(0.0, 0.103, 0.02))
    plate([(0.0, 0.0), (0.03, 0.02), (0.1, 0.1), (0.04, 0.03)], 0.006, 'leaf_dark', parent=hat, loc=(-0.03, 0.105, 0.02), rot=(math.pi / 2, 0, -0.2), bevel=0.001)

    # ── arms + the crook ──
    arm(1, S)
    _, foreR = arm(-1, S)
    st = grp('staff', foreR, loc=(0.03, 0, -0.29))                                                       # in the right fist
    tube([(0, 0, -0.84), (0, 0, 0.78)], 0.017, 'wood_dark', parent=st, sides=8, name='shaft')
    lathe([(0.0, -0.9), (0.012, -0.9), (0.021, -0.86), (0.021, -0.8), (0.018, -0.79)], 'iron', segs=8, parent=st, name='ferrule')
    for z in (0.12, -0.06): torus(0.02, 0.005, 'leather', parent=st, loc=(0, 0, z), segs=10, tube=4)  # grip binding
    # forged crook: an iron collar, then the hook curling forward (+X) over the walker's head
    lathe([(0.023, 0.76), (0.025, 0.8), (0.02, 0.84)], 'iron', segs=8, parent=st, name='collar')
    tube([(0, 0, 0.82), (0.01, 0, 0.94), (0.06, 0, 1.0), (0.12, 0, 0.99), (0.15, 0, 0.94), (0.14, 0, 0.89)], 0.013, 'iron', parent=st, sides=6, name='crook')
    # storm lantern hanging from the hook on a short chain: brass base and cap, glass chimney with the flame inside
    lan = grp('lantern', st, loc=(0.14, 0, 0.86))
    tube([(0, 0, 0.0), (0, 0, -0.05)], 0.004, 'iron', parent=lan, sides=4)
    lathe([(0.0, -0.05), (0.02, -0.05), (0.034, -0.065), (0.03, -0.075), (0.0, -0.075)], 'brass', segs=10, parent=lan, name='cap')
    lathe([(0.026, -0.075), (0.032, -0.1), (0.03, -0.13), (0.026, -0.14)], 'glass', segs=10, parent=lan, cap=False, name='chimney')
    sphere(0.016, 'glow_ember', parent=lan, loc=(0, 0, -0.11), segs=8, rings=6, squash=1.4, name='flame')
    lathe([(0.0, -0.14), (0.036, -0.14), (0.04, -0.155), (0.036, -0.17), (0.0, -0.17)], 'brass', segs=10, parent=lan, name='font')
    for i in range(4):
        a = i / 4 * TAU + 0.4
        tube([(math.cos(a) * 0.033, math.sin(a) * 0.033, -0.075), (math.cos(a) * 0.036, math.sin(a) * 0.036, -0.14)], 0.003, 'brass', parent=lan, sides=4)
    return m.export(OUT)


if __name__ == '__main__':
    build_warden()
