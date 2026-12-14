/**
 * optimize-models.mjs — shrink exported GLBs for shipping (≈ 60% smaller).
 *
 *   node tools/optimize-models.mjs            # every GLB under www/assets/models, in place
 *   node tools/optimize-models.mjs towers/pebble.glb …
 *
 * Welds duplicate vertices, quantizes attributes and applies meshopt compression
 * (decoded at load time by www/vendor/three/meshopt_decoder.module.js). Node names and
 * custom properties (lv_min, spin, recoil, …) are untouched. Already-compressed files are skipped,
 * so it is safe to run repeatedly; rebuild from tools/blender/*.py to get a raw file back.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, quantize, meshopt, dedup } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('..', import.meta.url)), 'www/assets/models');
const all = []; const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith('.glb')) all.push(p); } }; walk(root);
const want = process.argv.slice(2), files = want.length ? want.map((w) => join(root, w)) : all;
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
let before = 0, after = 0, done = 0;
for (const f of files) {
  const doc = await io.read(f), size = statSync(f).size;
  if (doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === 'EXT_meshopt_compression')) { before += size; after += size; continue; }
  doc.getLogger().setLevel(3); // warnings only
  await doc.transform(dedup(), weld(), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeColor: 8 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(f, doc); before += size; after += statSync(f).size; done++;
  console.log(`${relative(root, f)}  ${(size / 1024).toFixed(0)} KB → ${(statSync(f).size / 1024).toFixed(0)} KB`);
}
console.log(`optimized ${done}/${files.length} models: ${(before / 1048576).toFixed(2)} MB → ${(after / 1048576).toFixed(2)} MB`);
