/**
 * titlescene.js — the living backdrop of the title screen ("attract mode").
 *
 * A real Game runs behind the menu: a hand-placed showcase defence (the five siege towers at Mk V plus the most
 * theatrical roster towers) holds Sprout Meadow against a loop of late endless waves, filmed by the 3D core's
 * cinematic camera. Nothing here is faked — it is the same simulation and renderer the player is about to use.
 *
 *   mountTitleScene(app, host)   put the backdrop into `host` (call on every title render; the scene is reused)
 *   wordmark() / dripWordmark()  the "Slimefall" lettering: set in the display serif, melted into slime by an SVG filter
 *
 * The scene looks after its own life: it stops and frees its WebGL context the moment the title leaves the screen
 * (another menu page, or a game starting — the game makes its own renderer and browsers cap live contexts), sleeps
 * while the tab is hidden, and rebuilds if the graphics setting changes. Without WebGL2, or in Classic 2D, the
 * backdrop is a still frame of the same battle. No sound hooks are passed to the Game, so the battle is silent.
 */
import { Game } from '../game/game.js';
import { W, H } from '../config.js';
import { WEATHER } from '../data/meta.js';
import { defaultProfile } from '../save.js';

// ───────────── the showcase battle ─────────────
const MAP = 'sprout', SEED = 7;
/** [tower id, x, y, tiers] in logical px. Siege towers hold the middle of the board, where the camera lingers;
 *  each stands inside a bend so its whole arc of fire covers road. Roster towers fill the flanks. */
const DEFENCE = [
  ['void', 1180, 300, [4]],       // by the last long run: its black holes are the final trap before the gate
  ['bastion', 680, 350, [4]],     // dead centre: global range, fires clean down every straight
  ['nexus', 680, 560, [4]],       // at the foot of the middle runs: chains jump from one to the other
  ['inferno', 680, 120, [4]],     // over the top connector: the lance rakes it end to end
  ['arcane', 440, 290, [4]],      // lobs shells over the first hairpin
  ['suntemple', 1040, 470, [4]],  // the gold beam sweeps the last bend; fed below so its Radiance shows
  ['roost', 440, 480, [5, 2, 0]], ['prism', 240, 240, [5, 2, 0]], ['star', 920, 620, [5, 2, 0]],
  ['ember', 200, 480, [5, 2, 0]], ['frost', 900, 110, [2, 5, 0]], ['orrery', 940, 340, [5, 2, 0]],
];
const LITE = new Set(['suntemple', 'void', 'nexus', 'inferno', 'bastion', 'arcane', 'roost', 'prism']);   // 3D (low): fewer towers, same headline acts
const WAVES = [30, 60];           // mid-game waves: the whole colourful cast in readable sizes, a boss every twentieth; looped
const SIEGE_ACTS = ['tempest', 'orbital', 'singularity', 'meltdown'];   // not Meteor Storm: its stacked impact lights wash the whole frame orange
/**
 * Staging. A maxed defence deletes these waves at the gate, which makes a dull film: one corner busy, the rest of
 * the road empty. So the battle is directed. Every slime is given plot armour and a mark — the fraction of the road
 * where its luck runs out (anywhere from the first bend to the last straight). Until then the towers'
 * hits land, flash and show their real numbers, and its health bar wears down as it marches; at the mark it is left
 * with a sliver, and the next real hit kills it with the sim's own death effects. Layers released by a pop go a few
 * steps further. The whole road stays alive, every tower works, and nothing reaches the exit.
 */
const ARMOUR = 1e9, MARK = [0.28, 0.92], EXIT = 0.972, CROWD = 520;

/** Build the battle. Pure simulation (no DOM), so it can be exercised headless. */
export function attractGame(gfx = '3d', still = false) {
  const profile = defaultProfile();                    // a neutral profile: the player's research and relics must not skew the show
  Object.assign(profile.settings, { gfx, particles: gfx === '3d-low' ? 'low' : 'high', shake: !still, dmgNumbers: true });
  const g = new Game({ mapId: MAP, diff: 'normal', mode: 'endless', seed: SEED, cash: 1e12, lives: 1e9 }, profile, {});
  const lite = gfx === '3d-low';
  for (const [id, x, y, tiers] of DEFENCE) {
    if (lite && !LITE.has(id)) continue;
    const t = g.placeTower(id, ...freeSpot(g, x, y)); if (!t) continue;
    tiers.forEach((n, p) => { for (let i = 0; i < n; i++) { g.cash = 1e12; g.upgrade(t, p); } });
    if (id === 'suntemple') { t.offerPts = t.base.offerCap; g.refreshTower(t); }   // shown fed (radiance is derived from offerPts on every refresh; setting t.radiance alone was undone 0.5 s later): a full altar is the temple at its most striking (staging only, like the plot armour below)
  }
  g.wave = WAVES[0] - 1; g.act = { t: 5, i: 0, thin: lite ? 2 : 0 };
  stepAttract(g, 1 / 60);                              // sends the first wave
  // open mid-battle: the column already stretches through the maze instead of trickling in from the gate
  const cast = g.previewWave(g.wave).groups.filter((q) => !q.flags.boss && q.count > 4), n = lite ? 80 : 170;
  for (let i = 0; i < n; i++) {                        // squads of a dozen, thinning towards the front
    const q = cast[Math.floor(i / 12) % cast.length], f = 0.86 * (1 - (i / n) ** 1.2), e = g.spawnEnemy(q.type, 0, 0, q.flags);
    if (!e) continue;
    e.d = f * g.pathOf(e).length;                      // fliers take their own, shorter lane
    stage(g, e, Math.min(MARK[1], f + 0.04 + g.rng() * (MARK[1] - f)));
  }
  for (let i = 0; i < 60 * 2.5; i++) stepAttract(g, 1 / 60);   // let the first volleys fly
  g.fx.length = 0; g.rings.length = 0;                 // drop the upgrade flourishes of the set-up
  return g;
}

const stage = (g, e, mark) => {
  const len = g.pathOf(e).length;
  e.mark = mark; e.born = e.d / len; e.hp = e.maxHp = ARMOUR;
  e.due = g.time + 4 + (3 * (mark - e.born) * len) / Math.max(30, e.baseSpeed);   // held back (black hole, frost, knockback)? time runs out instead
};

/** Scenery is laid out per seed; if a rock or tree took a planned spot, use the nearest free ground. */
function freeSpot(g, x, y) {
  for (let r = 0; r <= 90; r += 10) for (let a = 0; a < 6.28; a += 0.52) {
    const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    if (g.canPlace(px, py)) return [px, py];
    if (!r) break;
  }
  return [x, y];
}

/** One fixed step of the never-ending battle. */
export function stepAttract(g, dt) {
  const act = g.act;
  if (!g.queue.length) {                                // send the next wave as soon as the last has marched in: no lulls
    if (g.wave >= WAVES[1]) g.wave = WAVES[0] - 1;      // escalate, then start the set again
    g.startWave();
    if (act.thin) g.queue = g.queue.filter((q, i) => q.flags.boss || i % act.thin === 0);
    if (g.weather !== 'clear') { g.weather = 'clear'; g.W = WEATHER.clear.fx; g.refreshAll(); }   // the title is always a clear day
  }
  g.lives = 1e9; g.cash = 1e12;
  g.step(dt);
  if (g.over) { g.over = false; g.waveActive = true; }  // cannot happen with the lives topped up; never let the show stop

  const crowded = g.enemies.length > CROWD;
  for (const e of g.enemies) {
    const f = e.d / g.pathOf(e).length;
    if (e.mark === undefined) stage(g, e, f < 0.03                                    // through the gate: a mark of its own…
      ? (e.boss ? 0.74 : crowded ? 0.1 + g.rng() * 0.2 : MARK[0] + g.rng() * (MARK[1] - MARK[0]))
      : Math.min(0.95, f + 0.004 + g.rng() * 0.03));                                   // …released by a pop: a few steps more
    if (e.hitT > 0 && e.hitT < 0.1) e.hitT = 0;                                       // one-frame hit flash: under this much fire the cast would otherwise stay white
    if (f >= e.mark || g.time > e.due) { if (e.hp > 1) e.hp = 1; e.shield = 0; if (f > EXIT) g.damage(e, 2, null, 'energy'); }
    else if (g.time - (e.lastHit ?? -9) < 0.3) {                                      // under fire: the bar wears down on the way to the mark
      const left = ARMOUR * (1 - 0.86 * (f - e.born) / Math.max(0.02, e.mark - e.born)); if (e.hp > left) e.hp = left;
    }
  }
  // a siege ability every few seconds keeps a set-piece on screen (tempest, orbital strike, singularity, meltdown)
  if ((act.t -= dt) <= 0 && g.enemies.length > 6) {
    act.t = 7;
    for (let k = 0; k < SIEGE_ACTS.length; k++) {
      const id = SIEGE_ACTS[(act.i + k) % SIEGE_ACTS.length];
      const t = g.towers.find((x) => x.abilities.some((a) => a.id === id)), a = t?.abilities.find((x) => x.id === id);
      if (a && g.useAbility(t, a)) { act.i = (act.i + k + 1) % SIEGE_ACTS.length; break; }
    }
  }
}

// ───────────── the backdrop element ─────────────
let webgl2 = null;
const hasWebGL2 = () => {
  if (webgl2 == null) { try { const c = document.createElement('canvas'), x = c.getContext('webgl2'); webgl2 = !!x; x?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { webgl2 = false; } }
  return webgl2;
};
const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const modeOf = (profile) => { const s = profile?.settings || {}, g = s.retro ? '2d' : s.gfx || '3d'; return g !== '2d' && hasWebGL2() ? g : '2d'; };
const MAX_DPR = 1.5;                                   // the scene sits under a scrim: more pixels would only cost battery

let made = 0, scene = null;                                      // the one live backdrop (module-level so re-rendering the title reuses it)

class TitleScene {
  constructor(app) {
    this.app = app; this.mode = modeOf(app.profile); this.still = reduced(); this.id = ++made;
    this.el = document.createElement('div'); this.el.className = 'tt-scene'; this.el.setAttribute('aria-hidden', 'true');
    this.poster = document.createElement('div'); this.poster.className = 'tt-poster'; this.el.append(this.poster);
    this.game = null; this.renderer = null; this.canvas = null; this.raf = 0; this.dead = false; this.scale = 1; this.slow = 0; this.frame = 0;
    this.loop = this.loop.bind(this);
    if (this.mode !== '2d') this.start();
    // the still backdrop has no frame loop of its own: a slow poll notices a graphics-setting change or the title going away
    else this.poll = setInterval(() => { if (!this.onScreen()) this.release(); else if (modeOf(app.profile) !== '2d') remount(app); }, 1000);
  }

  /** The 3D core and its models are loaded on demand, so the menu itself paints at once over the still poster. */
  async start() {
    try {
      const { Renderer3D } = await import('../game/render3d/index.js');
      await new Promise((r) => setTimeout(r, this.still ? 0 : 700));   // building the scene blocks a moment: let the menu's entrance play first
      if (this.dead) return;
      this.game = attractGame(this.mode, this.still);
      this.canvas = document.createElement('canvas'); this.canvas.className = 'tt-canvas';
      this.canvas.addEventListener('webglcontextlost', () => this.fail(), { once: true });
      this.el.append(this.canvas);
      this.renderer = new Renderer3D(this.game, this.game.profile);
      this.renderer.attach(this.canvas);
      this.frameShot();
      this.ro = new ResizeObserver(() => this.frameShot()); this.ro.observe(this.el);
      this.last = performance.now(); this.born = this.last;
      this.raf = requestAnimationFrame(this.loop);
    } catch (e) { console.warn('title scene: 3D backdrop unavailable, using the still', e); this.fail(); }
  }

  /** Size the canvas and tell the camera where the menu leaves room for the battle. */
  frameShot() {
    if (!this.renderer || this.dead) return;
    const w = this.el.clientWidth, h = this.el.clientHeight; if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR) * this.scale;
    if (w !== this.w || h !== this.h || dpr !== this.dpr) { this.w = w; this.h = h; this.dpr = dpr; this.renderer.resize(w, h, dpr); }
    // landscape: the menu column owns the left, the battle sits right of centre; portrait: battle on top, menu below
    const focus = w / h < 0.8 ? [0.5, 0.46] : [w < 1000 ? 0.66 : 0.62, 0.5];
    this.game.profile.settings.dmgNumbers = w / h >= 0.8;   // on a narrow portrait strip the numbers would bury the fight
    this.renderer.setCinematic({ focus, still: this.still, shake: this.still ? 0 : 0.35, t: this.renderer.cine?.t || 0 });
  }

  loop(now) {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.loop);
    if (!this.onScreen()) { this.release(); return; }
    if (modeOf(this.app.profile) !== this.mode || reduced() !== this.still) { remount(this.app); return; }   // setting changed in a dialog
    if (document.hidden) { this.last = now; return; }
    if (this.mode === '3d-low' && (this.frame++ & 1)) return;                              // 30 fps is plenty for a backdrop on a weak GPU
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    const g = this.game;
    try {
      for (let i = 0, n = Math.max(1, Math.min(6, Math.round(dt * 60))); i < n; i++) stepAttract(g, 1 / 60);   // normal speed
      if (g.flash > 0.12) g.flash = 0.12;                                                  // no full-screen flashes behind a menu
      for (let i = g.fx.length - 1; i >= 0; i--) if (g.fx[i].type === 'reward') g.fx.splice(i, 1);   // cash pop-ups are HUD, not scenery
      this.renderer.draw(dt, IDLE_UI);
    } catch (e) { console.warn('title scene stopped', e); this.fail(); return; }
    // cross-fade from the poster once the models are in (or after a generous wait, so a missing file cannot hide the scene)
    const a = this.renderer.ctx.assets, since = now - this.born;
    if (!this.shown && ((since > 500 && a.pending.size > 0 && a.cache.size >= a.pending.size) || since > 8000)) { this.shown = true; this.canvas.classList.add('on'); }
    // a struggling device gets a softer picture rather than a stuttering one
    if (this.shown && this.mode === '3d') {
      this.slow = dt > 0.045 ? this.slow + 1 : Math.max(0, this.slow - 2);
      if (this.slow > 90 && this.scale > 0.6) { this.scale = this.scale > 0.8 ? 0.75 : 0.55; this.slow = 0; this.frameShot(); }
    }
  }

  /** True the first time it is asked: the title plays its entrance once per arrival, not on every re-render. */
  arrive() { const first = !this.arrived; this.arrived = true; return first; }

  /** Still mounted, and is the menu screen the one showing? */
  onScreen() { return this.el.isConnected && !!this.el.closest('.screen.active'); }

  /** 3D failed or the context was lost: keep the poster, drop the canvas. */
  fail() { this.stop3d(); this.failed = true; }

  stop3d() {
    cancelAnimationFrame(this.raf); this.raf = 0; this.ro?.disconnect(); this.ro = null;
    try { this.renderer?.dispose(); } catch { /* context already gone */ }
    this.renderer = null; this.game = null; this.canvas?.remove(); this.canvas = null;
  }

  release() { this.dead = true; clearInterval(this.poll); this.stop3d(); this.el.remove(); if (scene === this) scene = null; }
}
const IDLE_UI = { selected: null, ghost: null, placing: null };

function remount(app) { const host = scene?.el.parentNode; scene?.release(); if (host) mountTitleScene(app, host); }

/** Put the backdrop at the back of `host`. Reuses the running scene when the title is merely re-rendered. */
export function mountTitleScene(app, host) {
  if (scene && (scene.dead || (!scene.failed && scene.mode !== modeOf(app.profile)))) scene.release();
  if (!scene) scene = new TitleScene(app);
  host.prepend(scene.el);
  watch();
  return scene;
}

/** Free the scene as soon as the title is replaced (menu pages clear #screen-menu) or hidden (a game starts). */
let watcher = null;
function watch() {
  if (watcher) return;
  const check = () => { if (scene && !scene.onScreen()) scene.release(); };
  watcher = new MutationObserver(check);
  for (const s of document.querySelectorAll('.screen')) watcher.observe(s, { childList: true, attributes: true, attributeFilter: ['class'] });
}

/** For tests and the dev console (`seek` jumps the camera along its loop, in seconds). */
export const titleSceneSeek = (t) => { if (scene?.renderer?.cine) scene.renderer.cine.t = t; };
export const titleSceneInfo = () => (scene ? { id: scene.id, leaked: scene.game?.leakedThisGame, time: scene.game?.time, cineT: scene.renderer?.cine?.t, mode: scene.mode, still: scene.still, live: !!scene.renderer, shown: !!scene.shown, scale: scene.scale, wave: scene.game?.wave, enemies: scene.game?.enemies.length, calls: scene.renderer?.gl.info.render.calls, tris: scene.renderer?.gl.info.render.triangles } : null);

// ───────────── wordmark ─────────────
/**
 * "Slimefall" as live SVG text in the game's display serif, turned to slime by one filter: a blur + alpha threshold
 * fuses the letters with the drips hanging off them (the classic metaball trick) and rounds every serif into a bead;
 * a specular light then gives the gel its wet highlight, and a dark rim keeps it readable over any backdrop.
 */
const VB = [640, 236], BASE = 142, TEXT_W = 590;
export function wordmark() {
  const box = document.createElement('div'); box.className = 'tt-wordmark';
  box.innerHTML = `<svg viewBox="0 0 ${VB[0]} ${VB[1]}" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="tt-slime" gradientUnits="userSpaceOnUse" x1="0" y1="34" x2="0" y2="${VB[1] - 16}">
        <stop offset="0" stop-color="#eaffc9"/><stop offset=".3" stop-color="#9be86f"/><stop offset=".62" stop-color="#45b858"/><stop offset="1" stop-color="#1f8a45"/>
      </linearGradient>
      <filter id="tt-goo" x="-4%" y="-12%" width="108%" height="130%" color-interpolation-filters="sRGB">
        <feGaussianBlur in="SourceGraphic" stdDeviation="3.4" result="soft"/>
        <feColorMatrix in="soft" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10" result="goo"/>
        <feGaussianBlur in="goo" stdDeviation="2.6" result="dome"/>
        <feSpecularLighting in="dome" surfaceScale="6" specularConstant="1.1" specularExponent="22" lighting-color="#f6ffe6" result="spec"><feDistantLight azimuth="232" elevation="52"/></feSpecularLighting>
        <feComposite in="spec" in2="goo" operator="in" result="wet"/>
        <feMorphology in="goo" operator="dilate" radius="3.2" result="fat"/>
        <feFlood flood-color="#08200f"/><feComposite in2="fat" operator="in" result="rim"/>
        <feOffset in="rim" dy="5" result="foot"/>
        <feGaussianBlur in="foot" stdDeviation="7" result="shade"/>
        <feMerge><feMergeNode in="shade"/><feMergeNode in="foot"/><feMergeNode in="rim"/><feMergeNode in="goo"/><feMergeNode in="wet"/></feMerge>
      </filter>
    </defs>
    <g class="tt-drops"></g>
    <g filter="url(#tt-goo)" fill="url(#tt-slime)">
      <text x="${VB[0] / 2}" y="${BASE}" text-anchor="middle" textLength="${TEXT_W}" lengthAdjust="spacingAndGlyphs">Slimefall</text>
      <g class="tt-drips"></g>
    </g>
  </svg>`;
  return box;
}

/** Where slime gathers and runs: [letter index, position across the letter 0..1, length, width, falling drop?]. */
const DRIPS = [[0, 0.17, 18, 11], [1, 0.5, 62, 13], [3, 0.14, 12, 10], [3, 0.87, 20, 11], [5, 0.36, 14, 10], [7, 0.5, 18, 10], [8, 0.5, 68, 13, 1]];   // long at both ends, short in the middle: room for the plate
/** Hang the drips under the letters as they were actually set (the serif differs per platform, so measure, never assume). */
export function dripWordmark(host) {
  const text = host.querySelector('text'), g = host.querySelector('.tt-drips'), free = host.querySelector('.tt-drops'); if (!text || !g) return;
  const place = () => {
    let out = '', drops = '';
    DRIPS.forEach(([i, f, len, w, drop], k) => {
      let x0 = (VB[0] - TEXT_W) / 2 + (TEXT_W * i) / 9, cw = TEXT_W / 9;             // even spacing if the browser cannot measure
      try { const b = text.getExtentOfChar(i); if (b.width > 2) { x0 = b.x; cw = b.width; } } catch { /* not laid out */ }
      const x = x0 + cw * f, y = BASE - 22;
      out += `<g class="tt-drip" style="--k:${k}"><rect x="${(x - w / 2).toFixed(1)}" y="${y}" width="${w}" height="${len + 22}" rx="${w / 2}"/><circle cx="${x.toFixed(1)}" cy="${BASE + len}" r="${(w * 0.66).toFixed(1)}"/></g>`;
      // the falling drop is drawn outside the filtered group, so its animation never re-rasterises the filter
      if (drop) drops += `<circle class="tt-drop" cx="${x.toFixed(1)}" cy="${BASE + len + 6}" r="${(w * 0.5).toFixed(1)}"/>`;
    });
    g.innerHTML = out; free.innerHTML = drops;
  };
  place();
  document.fonts?.ready?.then(() => { if (host.isConnected) place(); });   // the display face may arrive after first layout
}
