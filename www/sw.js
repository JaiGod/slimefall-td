/**
 * sw.js — offline support. Cache-first for the app shell so the game works
 * with no connection after the first visit (and installs as a PWA).
 * Bump CACHE when releasing to force clients onto the new version.
 */
const CACHE = 'slimefall-v2.2.2';
// App shell: code, styles and the 3D engine — every file under src/, css/ and vendor/. This list is GENERATED:
// run `node scripts/check-release.mjs --fix` after adding or removing a file (`npm test` fails when it is stale).
// Models are fetched into the cache in the background after install; music is cached the first time a track plays.
const SHELL = [
  './', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './assets/title/backdrop.jpg',
  './src/audio.js', './src/config.js', './src/data/enemies.js', './src/data/heroes.js', './src/data/maps.js', './src/data/meta.js',
  './src/data/paragons.js', './src/data/towers.js', './src/data/waves.js', './src/game/decor.js', './src/game/game.js', './src/game/particles.js',
  './src/game/path.js', './src/game/render.js', './src/game/render2d/carriers.js', './src/game/render2d/fx.js', './src/game/render2d/ground.js',
  './src/game/render2d/slimes.js', './src/game/render2d/sprites.js', './src/game/render2d/summons.js', './src/game/render2d/towers.js',
  './src/game/render3d/assets.js', './src/game/render3d/enemies/bosses.js', './src/game/render3d/enemies/geo.js',
  './src/game/render3d/enemies/materials.js', './src/game/render3d/enemies.js', './src/game/render3d/env/ground.js',
  './src/game/render3d/env/layout.js', './src/game/render3d/env/props.js', './src/game/render3d/env/terrain.js', './src/game/render3d/env/themes.js',
  './src/game/render3d/env/util.js', './src/game/render3d/env/weather.js', './src/game/render3d/env.js', './src/game/render3d/explore/avatar.js',
  './src/game/render3d/explore/index.js', './src/game/render3d/explore/sky.js', './src/game/render3d/explore/solids.js',
  './src/game/render3d/fx/batches.js', './src/game/render3d/fx/core.js', './src/game/render3d/fx/effects.js', './src/game/render3d/fx/meshes.js',
  './src/game/render3d/fx/particles.js', './src/game/render3d/fx/text.js', './src/game/render3d/fx.js', './src/game/render3d/index.js',
  './src/game/render3d/post.js', './src/game/render3d/towers/summons.js', './src/game/render3d/towers.js', './src/game/renderer.js',
  './src/game/systems/abilities.js', './src/game/systems/attacks.js', './src/game/systems/checkpoint.js', './src/game/systems/combat.js',
  './src/game/systems/commands.js', './src/game/systems/common.js', './src/game/systems/economy.js', './src/game/systems/enemies.js',
  './src/game/systems/paragon.js', './src/game/systems/summons.js', './src/game/systems/temple.js', './src/game/systems/towers.js',
  './src/game/systems/upgrades.js', './src/game/systems/waves.js', './src/game/systems/world.js', './src/main.js', './src/net/codec.js',
  './src/net/commands.js', './src/net/hash.js', './src/net/integrate.js', './src/net/lockstep.js', './src/net/protocol.js', './src/net/qr.js',
  './src/net/rebuild.js', './src/net/session.js', './src/net/transport.js', './src/net/ui.js', './src/save.js', './src/ui/dom.js',
  './src/ui/explore.js', './src/ui/hud.js', './src/ui/menus.js', './src/ui/rewards.js', './src/ui/titlescene.js', './src/ui/towerpanel.js',
  './src/ui/waveinfo.js', './src/util.js', './css/explore.css', './css/game.css', './css/net.css', './css/style.css', './css/title.css',
  './vendor/three/environments/RoomEnvironment.js', './vendor/three/loaders/GLTFLoader.js', './vendor/three/meshopt_decoder.module.js',
  './vendor/three/postprocessing/EffectComposer.js', './vendor/three/postprocessing/MaskPass.js', './vendor/three/postprocessing/OutputPass.js',
  './vendor/three/postprocessing/Pass.js', './vendor/three/postprocessing/RenderPass.js', './vendor/three/postprocessing/ShaderPass.js',
  './vendor/three/postprocessing/UnrealBloomPass.js', './vendor/three/shaders/CopyShader.js', './vendor/three/shaders/LuminosityHighPassShader.js',
  './vendor/three/shaders/OutputShader.js', './vendor/three/three.module.min.js', './vendor/three/utils/BufferGeometryUtils.js',
  './vendor/three/utils/SkeletonUtils.js', './assets/models/manifest.json',
];
// cache: 'reload' skips the browser's HTTP cache, so a release never stores a stale copy of a file next to fresh ones (mixed versions break the game)
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('slimefall-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
  warmModels(); // not awaited: the game is playable at once, the models arrive behind it
});

/** Fetch every 3D model and 2D sprite atlas into the cache, a few at a time, so towers and scenery the player has not met yet still appear offline. */
async function warmModels() {
  try {
    const cache = await caches.open(CACHE), list = (await (await fetch('./assets/models/manifest.json')).json()).files.map((f) => './assets/models/' + f);
    // Classic 2D's sprite atlases too, so the top-down view is complete offline (index.json lists one atlas per model)
    const sprites = await (await fetch('./assets/sprites/index.json')).json().catch(() => null);
    if (sprites) { await cache.add('./assets/sprites/index.json').catch(() => {}); for (const m of Object.values(sprites.models || {})) if (m.file) list.push('./assets/sprites/' + m.file); }
    let i = 0;
    const next = async () => { while (i < list.length) { const url = list[i++]; if (!(await cache.match(url))) await cache.add(new Request(url, { cache: 'reload' })).catch(() => {}); } };
    await Promise.all([next(), next(), next()]);
  } catch { /* offline or interrupted: models are still cached one by one as the game loads them */ }
}

/**
 * Media elements ask for byte ranges, and a ranged (206) answer cannot be stored in the cache. So the first time a
 * track plays the network answers it while the whole file is fetched into the cache behind it; from then on ranges
 * are cut from the cached copy, which is what makes the music work offline (and seek correctly in Safari).
 */
async function ranged(req) {
  const cache = await caches.open(CACHE), full = await cache.match(req.url);
  if (!full) { cache.add(req.url).catch(() => {}); return fetch(req); }
  const buf = await full.arrayBuffer(), size = buf.byteLength, m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range')) || [];
  const start = m[1] ? +m[1] : Math.max(0, size - (+m[2] || 0)), end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(buf.slice(start, end + 1), { status: 206, headers: { 'Content-Type': full.headers.get('Content-Type') || 'audio/mpeg', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1) } });
}

/** Code, styles and pages go network-first (an update arrives in one piece the moment it is deployed; the cache is the offline
 * fallback). Models, sprites, the 3D engine and sounds rarely change and are large, so they stay cache-first. */
const FRESH = /\/(src|css)\/|\.(html|js|css|json|webmanifest)$|\/$/;
const STATIC = /\/(assets|vendor)\//;
async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok && res.status === 200) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') { const shell = await cache.match('./index.html'); if (shell) return shell; }
    return Response.error();
  }
}
async function cacheFirst(req) {
  const cache = await caches.open(CACHE), hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.status === 200) cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;   // never touch other sites' requests
  if (e.request.headers.has('range')) { if (url.pathname.includes('/assets/music/')) e.respondWith(ranged(e.request).catch(() => fetch(e.request))); return; }
  const fresh = e.request.mode === 'navigate' || (FRESH.test(url.pathname) && !STATIC.test(url.pathname)) || url.pathname.endsWith('/assets/models/manifest.json') || url.pathname.endsWith('/assets/sprites/index.json');
  e.respondWith((fresh ? networkFirst : cacheFirst)(e.request).catch(() => Response.error()));
});
