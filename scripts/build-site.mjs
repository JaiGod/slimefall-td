/**
 * build-site.mjs — assembles the GitHub Pages site into _site/:
 *   _site/         ← landing page (site/)
 *   _site/play/    ← the game (www/ exactly as it is: code, css, vendor/three, assets/models, assets/music)
 *   _site/assets/  ← README / landing images (assets/: banner, gameplay.gif, screenshots/)
 *
 * The game has no build step, so this is a copy — followed by a check that everything the game loads at
 * run time really is in the bundle (a missing folder would only show up as a blank page after deploying).
 */
import { cp, rm, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

await rm('_site', { recursive: true, force: true });
await mkdir('_site', { recursive: true });
await cp('site', '_site', { recursive: true });
await cp('www', '_site/play', { recursive: true });
await cp('assets', '_site/assets', { recursive: true });

const play = '_site/play', missing = [];
const need = async (f) => { try { await stat(join(play, f)); } catch { missing.push(f); } };
const html = await readFile(join(play, 'index.html'), 'utf8');
for (const m of html.matchAll(/(?:src|href)="([^"#?]+)"/g)) if (!/^(https?:|data:)/.test(m[1])) await need(m[1]);
for (const f of ['sw.js', 'vendor/three/three.module.min.js', 'vendor/three/loaders/GLTFLoader.js', 'vendor/three/meshopt_decoder.module.js', 'assets/models/manifest.json']) await need(f);
const models = JSON.parse(await readFile(join(play, 'assets/models/manifest.json'), 'utf8')).files;
for (const f of models) await need('assets/models/' + f);
const { TRACKS } = await import('../www/src/audio.js');
for (const t of Object.values(TRACKS)) await need('assets/music/' + t.file);
for (const f of ['index.html', 'assets/banner.png', 'assets/screenshots/gameplay.png']) { try { await stat(join('_site', f)); } catch { missing.push('../' + f); } }
if (missing.length) { console.error('❌ Site bundle is incomplete:\n  ' + missing.join('\n  ')); process.exit(1); }

const size = async (dir) => { let n = 0; for (const e of await readdir(dir, { withFileTypes: true })) n += e.isDirectory() ? await size(join(dir, e.name)) : (await stat(join(dir, e.name))).size; return n; };
console.log(`✅ Site built in _site/  (landing at /, game at /play/): ${models.length} models, ${Object.keys(TRACKS).length} music tracks, ${((await size('_site')) / 1048576).toFixed(1)} MB`);
