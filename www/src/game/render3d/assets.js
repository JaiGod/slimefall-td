/**
 * render3d/assets.js — GLB model cache.
 *
 * Models are authored in Blender (see tools/blender/) and listed in
 * assets/models/manifest.json. `instance(key)` returns a fresh clone when the
 * model is loaded, or null while it is loading / when it does not exist
 * (callers show a placeholder until then).
 */
import { GLTFLoader } from '../../../vendor/three/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../../../vendor/three/meshopt_decoder.module.js';

const BASE = (typeof window !== 'undefined' && window.__ASSET_BASE) || 'assets/';

export class Assets {
  constructor() {
    this.loader = new GLTFLoader(); this.loader.setMeshoptDecoder(MeshoptDecoder); // release GLBs are meshopt-compressed (tools/optimize-models.mjs)
    this.cache = new Map();     // key -> THREE.Object3D (template) | null (missing)
    this.pending = new Map();   // key -> Promise
    this.known = null;          // Set of keys in the manifest (null until loaded)
    this.ready = fetch(BASE + 'models/manifest.json').then((r) => (r.ok ? r.json() : { files: [] })).catch(() => ({ files: [] }))
      .then((m) => { this.known = new Set(m.files); });
  }

  has(key) { return !this.known || this.known.has(key); }

  /** Promise for the template scene of `key` (e.g. "towers/pebble.glb"); resolves null if missing. */
  load(key) {
    if (this.cache.has(key)) return Promise.resolve(this.cache.get(key));
    if (this.pending.has(key)) return this.pending.get(key);
    const p = this.ready.then(() => {
      if (!this.has(key)) { this.cache.set(key, null); return null; }
      return new Promise((res) => this.loader.load(BASE + 'models/' + key, (g) => { prep(g.scene); this.cache.set(key, g.scene); res(g.scene); },
        undefined, () => { this.cache.set(key, null); res(null); }));
    });
    this.pending.set(key, p);
    return p;
  }

  /** Loaded template or undefined (not loaded yet) or null (missing). Kicks off loading. */
  peek(key) { if (!this.cache.has(key)) { this.load(key); return undefined; } return this.cache.get(key); }

  /** Clone of a loaded model (shares geometry + materials), or null. */
  instance(key) { const t = this.peek(key); return t ? t.clone(true) : null; }
}

function prep(scene) {
  scene.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
  });
}
