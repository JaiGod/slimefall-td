/**
 * sw.js — offline support. Cache-first for the app shell so the game works
 * with no connection after the first visit (and installs as a PWA).
 * Bump CACHE when releasing to force clients onto the new version.
 */
const CACHE = 'slimefall-v2.0.0';
// App shell: code, styles and the 3D engine. Models and music are cached on demand the first time they load
// (generated list — every file under src/, css/ and vendor/).
const SHELL = [
  './', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './src/audio.js',
  './src/config.js', './src/data/enemies.js', './src/data/heroes.js', './src/data/maps.js', './src/data/meta.js', './src/data/towers.js',
  './src/data/waves.js', './src/game/decor.js', './src/game/game.js', './src/game/particles.js', './src/game/path.js', './src/game/render.js',
  './src/game/render3d/assets.js', './src/game/render3d/enemies.js', './src/game/render3d/enemies/bosses.js', './src/game/render3d/enemies/geo.js',
  './src/game/render3d/enemies/materials.js', './src/game/render3d/env.js', './src/game/render3d/env/ground.js', './src/game/render3d/env/layout.js',
  './src/game/render3d/env/props.js', './src/game/render3d/env/terrain.js', './src/game/render3d/env/themes.js', './src/game/render3d/env/util.js',
  './src/game/render3d/env/weather.js', './src/game/render3d/fx.js', './src/game/render3d/fx/batches.js', './src/game/render3d/fx/core.js',
  './src/game/render3d/fx/effects.js', './src/game/render3d/fx/meshes.js', './src/game/render3d/fx/particles.js', './src/game/render3d/fx/text.js',
  './src/game/render3d/index.js', './src/game/render3d/post.js', './src/game/render3d/towers.js', './src/game/renderer.js',
  './src/game/systems/abilities.js', './src/game/systems/attacks.js', './src/game/systems/checkpoint.js', './src/game/systems/combat.js',
  './src/game/systems/common.js', './src/game/systems/economy.js', './src/game/systems/enemies.js', './src/game/systems/towers.js',
  './src/game/systems/upgrades.js', './src/game/systems/waves.js', './src/game/systems/world.js', './src/main.js', './src/save.js',
  './src/ui/dom.js', './src/ui/hud.js', './src/ui/menus.js', './src/ui/rewards.js', './src/ui/towerpanel.js', './src/ui/waveinfo.js',
  './src/util.js', './css/game.css', './css/style.css', './vendor/three/three.module.min.js', './vendor/three/meshopt_decoder.module.js',
  './vendor/three/environments/RoomEnvironment.js', './vendor/three/loaders/GLTFLoader.js', './vendor/three/postprocessing/EffectComposer.js',
  './vendor/three/postprocessing/MaskPass.js', './vendor/three/postprocessing/OutputPass.js', './vendor/three/postprocessing/Pass.js',
  './vendor/three/postprocessing/RenderPass.js', './vendor/three/postprocessing/ShaderPass.js', './vendor/three/postprocessing/UnrealBloomPass.js',
  './vendor/three/shaders/CopyShader.js', './vendor/three/shaders/LuminosityHighPassShader.js', './vendor/three/shaders/OutputShader.js',
  './vendor/three/utils/BufferGeometryUtils.js', './vendor/three/utils/SkeletonUtils.js', './assets/models/manifest.json',
];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // Media elements ask for byte ranges; a cached full response would break playback in Safari, and 206s cannot be cached.
  if (e.request.headers.has('range')) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
    if (res.ok && new URL(e.request.url).origin === location.origin) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match('./index.html'))));
});
