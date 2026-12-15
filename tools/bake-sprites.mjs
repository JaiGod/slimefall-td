/**
 * bake-sprites.mjs — renders the Blender models into sprite atlases for the Classic 2D renderer.
 *
 *   node tools/bake-sprites.mjs                      every tower, fusion, hero, prop and set piece
 *   node tools/bake-sprites.mjs pebble hero:mossa    only some (towers by id, hero:<id>, fusion:<id>, prop:<key>, set:<key>)
 *   node tools/bake-sprites.mjs --towers | --props   one group
 *
 * Re-run it after a model changes (after optimize-models + gen-manifest). It drives tools/bake-sprites.html in headless
 * Chrome (software WebGL): the game's own tower compiler (render3d/towers.js) and prop baker (render3d/env/props.js),
 * the meadow sun and sky, ACES tone mapping — so the 2D sprites are lit exactly like the 3D models.
 *
 * Output (www/assets/sprites/):
 *   towers/<id>.webp  heroes/<id>.webp  fusions/<id>.webp  props/<key>.webp  sets/<key>.webp   one atlas per model
 *   index.json        projection + per-model frame records (see render2d/sprites.js for the format)
 * Roster towers whose model has Paragon parts (lv_min 6) get a level 6 as well; the others draw level 5 for a Paragon.
 * Each tower level has a ground shadow (half resolution), a body, an emissive "glow" layer if the model has lit parts,
 * and — for towers that aim — the turret as its own body/glow so the 2D renderer can turn it.
 */
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url)), OUT = join(root, 'www/assets/sprites');
let args = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(join(root, 'www/assets/models/manifest.json'), 'utf8')).files;
const SETS = ['portal', 'gate', 'mug_gate'];
const towerItems = manifest.filter((f) => /^(towers|heroes|fusions)\//.test(f)).map((f) => { const [dir, file] = f.split('/'), id = file.replace('.glb', ''); return dir === 'towers' ? id : `${dir === 'heroes' ? 'hero' : 'fusion'}:${id}`; });
const propItems = manifest.filter((f) => f.startsWith('props/')).map((f) => f.slice(6, -4)).map((k) => (SETS.includes(k) ? `set:${k}` : `prop:${k}`));
let items = [];
if (args.includes('--towers')) items.push(...towerItems);
if (args.includes('--props')) items.push(...propItems);
args = args.filter((a) => !a.startsWith('--'));
items.push(...args);
if (!items.length) items = [...towerItems, ...propItems];

const fileOf = (id) => {
  if (id.startsWith('hero:')) return `heroes/${id.slice(5)}.webp`;
  if (id.startsWith('fusion:')) return `fusions/${id.slice(7)}.webp`;
  if (id.startsWith('prop:')) return `props/${id.slice(5)}.webp`;
  if (id.startsWith('set:')) return `sets/${id.slice(4)}.webp`;
  return `towers/${id}.webp`;
};

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm' };
const server = createServer(async (req, res) => {
  try { const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, ''); const data = await readFile(join(root, p)); res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(data); }
  catch { res.writeHead(404); res.end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--disable-dev-shm-usage'] });
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 600 }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(`[${m.type()}]`, m.text()); });
  page.on('pageerror', (e) => { failed = true; console.log('[pageerror]', e.stack || e.message); });
  await page.goto(`http://127.0.0.1:${server.address().port}/tools/bake-sprites.html`, { waitUntil: 'load' });
  await page.waitForFunction('window.__ready === true', null, { timeout: 60000 });
  const info = await page.evaluate('window.__info');
  const idxPath = join(OUT, 'index.json');
  const index = existsSync(idxPath) ? JSON.parse(readFileSync(idxPath, 'utf8')) : {};
  Object.assign(index, { v: 1, elev: info.E, cot: info.cot, s: info.s, sun: info.sun });
  index.models ||= {};
  for (let i = 0; i < items.length; i += 4) {               // a few per call keeps each evaluate well inside the timeout
    const batch = items.slice(i, i + 4);
    const res = await page.evaluate((b) => window.__bake(b), batch);
    for (const r of res) {
      if (r.missing) { console.log('missing model:', r.id); continue; }
      const file = fileOf(r.id), abs = join(OUT, file);
      await mkdir(join(abs, '..'), { recursive: true });
      await writeFile(abs, Buffer.from(r.data.split(',')[1], 'base64'));
      index.models[r.id] = { file, w: r.w, h: r.h, ...r.meta };
      console.log(`${r.id.padEnd(18)} ${String(r.w).padStart(4)}×${String(r.h).padEnd(4)} ${(statSync(abs).size / 1024).toFixed(1).padStart(6)} KB  ${r.ms} ms`);
    }
  }
  index.models = Object.fromEntries(Object.entries(index.models).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(idxPath, JSON.stringify(index) + '\n');
  console.log('index:', Object.keys(index.models).length, 'models');
} catch (e) { failed = true; console.error(String(e.stack || e)); }
await browser.close(); server.close();
process.exit(failed ? 1 : 0);
