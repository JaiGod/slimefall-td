# models-b handoff

Built by `tools/blender/towers_b.py` (`python3 tools/blender/towers_b.py [ids…]`), manifest regenerated.

New runtime files (for `www/sw.js`):
- `www/assets/models/towers/{wind,venom,hawk,rail,mole,star,lantern,spike,blade}.glb`
- `www/assets/models/fusions/{plague,factory,lance}.glb`
- `www/assets/models/heroes/{mossa,vex,ladle}.glb`

## Requests / notes for the integrator
1. **File size**: venom (407 KB), hawk (430 KB), mole (410 KB) and spike (406 KB) are a little over the 400 KB
   pre-compression limit (all are ≤ 6,000 tris). They rely on your compression pass; say if you want them trimmed instead.
2. **sfkit PALETTE gaps** (optional, `tools/blender/sfkit.py`): no pale mint (wind `#b6e3d4`), no deep magenta (venom
   `#c13584`), no indigo paint (star `#4c3fa0`), no skin tone. I substituted `ice`/`crystal_ice`, `petal_pink`,
   `cloth_blue` and `sandstone`. If you add `paint_mint`, `petal_magenta`, `paint_indigo`, `skin`, a find/replace in
   towers_b.py moves the models onto the exact tower colours.
3. **Thin skins**: outer flower petals (venom, plague) are single-sided surfaces that rely on the exporter's
   `doubleSided: true` materials. If materials are ever forced to `FrontSide` at load, those petals lose their undersides.
4. **Multi-material merged meshes**: sfkit's "meshes" count is Blender objects; a merged static mesh with N materials
   becomes N draw calls in three.js. My models use 4–7 materials each; merge-by-material at load if draw calls get tight.
5. **Hawk / lance `recoil`** on the hawk body is negative on purpose (the hawk lunges towards the target when it strikes).
6. **Bladewheel**: the model is the drive hub only; FX-drawn orbit blades should orbit at about the saw-disc height
   (1.2–1.3 m ≈ 27 world units) to look attached to the machine. (For the fx owner.)
7. `tools/preview.html` times out in software GL with 9 ids × 5 levels in one page; 3 ids per shot works.
