#!/usr/bin/env bash
# Rebuild every 3D model from its Blender script, compress, and refresh the manifest.
#   pip install bpy    (Blender as a Python module, 4.2+/5.x)     npm install
set -euo pipefail
cd "$(dirname "$0")/.."
for f in tools/blender/towers_*.py tools/blender/props.py tools/blender/enemies.py; do
  [ -f "$f" ] && [ "$(basename "$f")" != towers_example.py ] && { echo "== $f"; python3 "$f" | grep '^\[sfkit\]' || true; }
done
node tools/optimize-models.mjs
node tools/gen-manifest.mjs
