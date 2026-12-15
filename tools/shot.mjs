/**
 * shot.mjs — headless screenshot of a dev page (software WebGL, so it works without a GPU).
 *
 *   node tools/shot.mjs "tools/harness.html?map=sprout&wave=12" out.png
 *   node tools/shot.mjs "tools/preview.html?id=pebble" out.png --size 1600x720
 *   node tools/shot.mjs "tools/harness.html?wave=20" out.png --frames 4 --step 0.4   → out-0.png … out-3.png
 *   --eval "JS expression"   runs in the page after it is ready; the result is printed as JSON
 *   --port N                 use a specific port (default: random free port, so parallel runs never clash)
 *
 * Pages signal readiness by setting window.__ready = true. Console errors are printed.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2), flag = (n, d) => { const i = args.indexOf('--' + n); return i < 0 ? d : args.splice(i, 2)[1]; };
const size = flag('size', '1280x720').split('x').map(Number), frames = +flag('frames', 1), stepSec = +flag('step', 0.5), evalJs = flag('eval', null), port = +flag('port', 0), timeout = +flag('timeout', 180) * 1000;
const [page_, out = 'shot.png'] = args;
if (!page_) { console.error('usage: node tools/shot.mjs <page?query> <out.png> [--size WxH] [--frames N --step sec] [--eval js]'); process.exit(2); }
const root = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (req, res) => {
  try { const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, ''); const data = await readFile(join(root, p)); res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(data); }
  catch { res.writeHead(404); res.end('not found'); }
});
await new Promise((r) => server.listen(port, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(`[${m.type()}]`, m.text()); });
  page.on('pageerror', (e) => { failed = true; console.log('[pageerror]', e.stack || e.message); });
  await page.goto(base + page_, { waitUntil: 'load' });
  await page.waitForFunction('window.__ready === true', null, { timeout });
  if (evalJs) console.log(JSON.stringify(await page.evaluate(evalJs)));
  for (let i = 0; i < frames; i++) {
    if (i) await page.evaluate((s) => window.__step && window.__step(s), stepSec);
    const file = frames > 1 ? out.replace(/(\.\w+)$/, `-${i}$1`) : out;
    // software GL can keep the compositor busy for a long time after a heavy frame: retry with a longer wait instead of failing
    for (let k = 0; ; k++) { try { await page.screenshot({ path: file, timeout: 90000 }); break; } catch (e) { if (k >= 2) throw e; console.log('screenshot retry', k + 1); } }
    console.log('saved', file);
  }
} catch (e) { failed = true; console.error(String(e.stack || e)); }
await browser.close(); server.close();
process.exit(failed ? 1 : 0);
