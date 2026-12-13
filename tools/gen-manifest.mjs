/** gen-manifest.mjs — lists every GLB under www/assets/models into manifest.json (run after exporting models). */
import { readdirSync, writeFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(fileURLToPath(new URL('..', import.meta.url)), 'www/assets/models');
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith('.glb')) files.push(relative(root, p).replace(/\\/g, '/')); } };
walk(root); files.sort();
writeFileSync(join(root, 'manifest.json'), JSON.stringify({ files }, null, 0) + '\n');
console.log(`manifest: ${files.length} models`);
