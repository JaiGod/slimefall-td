"""
towers_example.py — reference build for ONE tower (Pebble Slinger). Copy this structure.

    python3 tools/blender/towers_example.py            # writes www/assets/models/towers/pebble.glb
    node tools/gen-manifest.mjs
    node tools/shot.mjs "tools/preview.html?id=pebble" /tmp/pebble.png --size 1600x720

Design brief — Pebble Slinger: a garden militia's torsion catapult. A dry-stone ring foundation carries a
timber turntable; on it an A-frame holds a throwing arm with a leather sling pouch. It is the cheap
starter tower, so level 1 is humble timber and rope. Each level adds what a crew would really add:
  L2  iron strapping on the frame, a pebble crate beside the frame
  L3  the arm is replaced by a heavier iron-shod arm with a counterweight; pavise shield for the crew
  L4  second throwing arm (twin volley), brass gearing on the windlass
  L5  "Pebble Monarch": obsidian-tipped arms, gilded fittings, a royal pennant and a crown of floating shards
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from sfkit import *

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'www', 'assets', 'models', 'towers')


def build_pebble():
    m = Model('pebble'); B = m.base
    # ── foundation: dry-stone ring + packed earth + timber deck ──
    stone_ring(0.86, 11, 'stone', h=0.3, depth=0.3, parent=B, seed=3, alt='stone_dark')
    lathe([(0.74, 0.0), (0.74, 0.3), (0.7, 0.34)], 'dirt', segs=18, parent=B, name='earth')
    for i in range(5):                                         # deck planks across the ring
        y = -0.56 + i * 0.28
        w = 2 * math.sqrt(max(0.05, 0.72 ** 2 - y ** 2))
        box((w, 0.25, 0.07), 'wood_light' if i % 2 else 'wood', bevel=0.012, parent=B, loc=(0, y, 0.375))
    # L2+: crate of pebbles on the deck
    crate = grp('crate', B, loc=(-0.38, -0.5, 0.41), rot=(0, 0, 0.5), lv_min=2)
    box((0.34, 0.3, 0.22), 'wood_dark', bevel=0.015, parent=crate, loc=(0, 0, 0.11))
    for dx, dy, r in [(-0.07, 0.03, 0.075), (0.07, -0.04, 0.08), (0.02, 0.07, 0.06), (-0.02, -0.07, 0.065)]:
        sphere(r, 'stone_light', parent=crate, loc=(dx, dy, 0.24), segs=7, rings=5, squash=0.8)

    # ── turret: turntable + A-frame + throwing arm (aims along +X) ──
    T = m.make_turret(0.41)
    lathe([(0.5, 0.0), (0.52, 0.03), (0.52, 0.09), (0.44, 0.12)], 'wood_dark', segs=16, parent=T, name='turntable')
    for s in (-1, 1):                                          # two A-frames, one each side of the arm
        y = s * 0.27
        beam((-0.34, y, 0.1), (0.02, y, 0.95), 0.09, 'wood', parent=T)
        beam((0.36, y, 0.1), (0.02, y, 0.95), 0.09, 'wood', parent=T)
        beam((-0.2, y, 0.42), (0.22, y, 0.42), 0.06, 'wood_dark', parent=T)
        # L2+: iron straps where the timbers meet
        box((0.16, 0.11, 0.1), 'iron', bevel=0.01, parent=T, loc=(0.02, y, 0.93), lv_min=2)
        box((0.1, 0.11, 0.08), 'iron', bevel=0.01, parent=T, loc=(-0.3, y, 0.17), lv_min=2)
        box((0.1, 0.11, 0.08), 'iron', bevel=0.01, parent=T, loc=(0.32, y, 0.17), lv_min=2)
    tube([(0.02, -0.36, 0.95), (0.02, 0.36, 0.95)], 0.045, 'iron', parent=T, name='axle')
    # torsion skein (twisted rope bundle) at the axle
    for s in (-1, 1): lathe([(0.1, -0.05), (0.12, 0), (0.1, 0.05)], 'rope', segs=10, parent=T, loc=(0.02, s * 0.14, 0.95), rot=(math.pi / 2, 0, 0))

    def arm(name, y, heavy, tip_mat, **tags):
        """Throwing arm pivoting at the axle; rests cocked back (towards -X), tagged to kick on fire."""
        a = grp(name, T, loc=(0.02, y, 0.95), rot=(0, math.radians(-38), 0), recoil=-0.22, **tags)
        beam((-0.78, 0, 0), (0.3, 0, 0), 0.08 if heavy else 0.065, 'wood_dark' if heavy else 'wood_light', parent=a)
        # sling pouch + ropes at the long end, stone in the pouch
        tube([(-0.78, 0, 0), (-0.9, 0.05, -0.12), (-0.98, 0, -0.2)], 0.014, 'rope', parent=a, sides=5)
        tube([(-0.78, 0, 0), (-0.9, -0.05, -0.12), (-0.98, 0, -0.2)], 0.014, 'rope', parent=a, sides=5)
        sphere(0.1, 'leather', parent=a, loc=(-0.98, 0, -0.22), segs=8, rings=5, squash=0.55)
        sphere(0.08, tip_mat, parent=a, loc=(-0.98, 0, -0.17), segs=7, rings=5)
        if heavy:                                              # counterweight box on the short end
            box((0.2, 0.2, 0.24), 'iron', bevel=0.02, parent=a, loc=(0.34, 0, -0.1))
            box((0.1, 0.1, 0.03), 'iron', bevel=0.008, parent=a, loc=(-0.74, 0, 0.05))
        return a

    arm('arm_light', 0, False, 'stone_light', lv_max=2)                      # L1–2: single light arm
    arm('arm_heavy', 0, True, 'stone', lv_min=3, lv_max=3)                   # L3: heavy arm with counterweight
    arm('arm_twin_a', -0.11, True, 'stone', lv_min=4, lv_max=4)              # L4: twin arms
    arm('arm_twin_b', 0.11, True, 'stone', lv_min=4, lv_max=4)
    arm('arm_royal_a', -0.11, True, 'obsidian', lv_min=5)                    # L5: obsidian shot
    arm('arm_royal_b', 0.11, True, 'obsidian', lv_min=5)

    # L3+: pavise (crew shield) on the front of the turntable
    sh = grp('pavise', T, loc=(0.5, 0, 0.12), lv_min=3)
    plate([(-0.3, 0), (0.3, 0), (0.3, 0.42), (0, 0.56), (-0.3, 0.42)], 0.05, 'wood', parent=sh, rot=(math.pi / 2, 0, math.pi / 2))
    box((0.02, 0.5, 0.05), 'iron', bevel=0.006, parent=sh, loc=(0.035, 0, 0.3))
    sphere(0.06, 'brass', parent=sh, loc=(0.04, 0, 0.3), segs=8, rings=5, squash=0.6)
    # L4+: brass windlass gear on the side of the frame (turns slowly)
    gear(9, 0.15, 0.05, 'brass', parent=T, loc=(-0.3, -0.35, 0.3), rot=(math.pi / 2, 0, 0), lv_min=4, spin=1.4, spin_axis='Z', name='windlass')
    # L5: gilded caps, pennant and a slow crown of obsidian shards
    royal = grp('royal', T, lv_min=5)
    for s in (-1, 1): cone(0.07, 0.16, 'gold', parent=royal, loc=(0.02, s * 0.27, 0.99), segs=8)
    tube([(0.3, 0, 0.12), (0.3, 0, 1.45)], 0.02, 'gold', parent=royal, sides=6)
    plate([(0, 0), (0.42, -0.07), (0.3, -0.14), (0.42, -0.21), (0, -0.28)], 0.012, 'cloth_red', parent=royal, loc=(0.3, 0, 1.44), rot=(math.pi / 2, 0, math.pi))
    crown = grp('crown', royal, loc=(0, 0, 1.55), spin=0.7, bob=0.05)
    ring_of(6, 0.42, lambda i, a, x, y: crystal(0.06, 0.26, 'obsidian', sides=4, parent=crown, loc=(x, y, 0), rot=(0.25, 0, a)))
    sphere(0.07, 'crystal_amber', parent=crown, loc=(0, 0, 0.12), segs=8, rings=6, glow=1.0)
    return m.export(OUT)


if __name__ == '__main__':
    build_pebble()
