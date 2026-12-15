/**
 * audio.js — streamed soundtrack + recorded sound effects (with a synthesized fallback).
 *
 *  • Music: real recorded orchestral tracks (see CREDITS.md / MUSIC_CREDITS), streamed with <audio> elements so a
 *    3-minute piece costs a few hundred KB of buffer instead of 60 MB of decoded PCM. Two elements take turns,
 *    which gives crossfades between moods (menu / battle / boss), a rotating battle playlist and seamless
 *    "loops" (a track crossfades into its own start). A third element plays stingers.
 *  • SFX: short recorded one-shots (assets/sfx/*.mp3, all CC0 — see SFX_CREDITS) decoded once into AudioBuffers
 *    after the first user gesture, played with a little random pitch / level variation so repeats never sound
 *    like a machine gun. Until a sample has loaded — or if it fails to load — the old synthesized voice for that
 *    name plays instead. Per-name throttling and a voice cap keep 1,000 slimes popping at once cheap and clean.
 *
 * Nothing here is generated music. A track that is missing or fails to load is skipped; with no tracks at
 * all the game is simply silent apart from SFX.
 *
 * Public API (used by main.js, ui/*, and the sim through `hooks.sfx`):
 *   audio.unlock()  setMusic(on)  setSfx(on)  setVolumes(music, sfx)  setMood('menu'|'battle'|'boss', intensity 0..1)
 *   audio.sfx(name)  audio.stinger('victory'|'defeat')  audio.nowPlaying()  fields musicOn / sfxOn / musicVol / sfxVol
 *   audio.fx(ev)        one sim fx event → the right sound (muzzle per tower, big deaths, summons, paragons, …)
 *   audio.gameFrame(g)  all of a frame's fx events + continuous beams (Inferno roar loop, Watcher gaze) in one call
 *   audio.sampleState() { total, loaded, failed } — for tests and the settings screen
 * Unknown sfx names are ignored, so callers may fire hooks freely.
 */

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';
// dev pages (tools/*.html) live outside www/ and set window.__ASSET_BASE = '../www/assets/'
const BASE = (HAS_DOM && window.__ASSET_BASE) || 'assets/';

const CC0 = { license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' };
const BY4 = { license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
/** The credit line incompetech asks for, word for word. */
const macleod = (title) => `"${title}" Kevin MacLeod (incompetech.com) Licensed under Creative Commons: By Attribution 4.0 License http://creativecommons.org/licenses/by/4.0/`;
const incompetech = (isrc) => `https://incompetech.com/music/royalty-free/index.html?isrc=${isrc}`;

/**
 * Every shipped track, keyed by role. Only list files that really exist in assets/music/ — a listed but
 * missing file costs a failed request on first use (it is then skipped for the rest of the session).
 * CREDITS.md carries the same information with provenance; keep the two in step.
 *  `tail`: seconds before the end at which the next track starts (the ring-out left in the file);
 *  `lead`: fade-in when started from the top.
 */
export const TRACKS = {
  menu:    { file: 'menu-lost-frontier.mp3', title: 'Lost Frontier', author: 'Kevin MacLeod', ...BY4, source: incompetech('USUAN1300039'), tail: 2.5, lead: 1.5, attribution: macleod('Lost Frontier') },
  battle1: { file: 'battle-the-descent.mp3', title: 'The Descent', author: 'Kevin MacLeod', ...BY4, source: incompetech('USUAN1200094'), tail: 5.0, lead: 0.3, attribution: macleod('The Descent') },
  battle2: { file: 'battle-death-and-axes.mp3', title: 'Death and Axes', author: 'Kevin MacLeod', ...BY4, source: incompetech('USUAN1700049'), tail: 3.0, lead: 0.3, attribution: macleod('Death and Axes') },
  battle3: { file: 'battle-volatile-reaction.mp3', title: 'Volatile Reaction', author: 'Kevin MacLeod', ...BY4, source: incompetech('USUAN1400039'), tail: 4.0, lead: 0.3, attribution: macleod('Volatile Reaction') },
  boss:    { file: 'boss-unholy-knight.mp3', title: 'Unholy Knight', author: 'Kevin MacLeod', ...BY4, source: incompetech('USUAN1700052'), tail: 2.0, lead: 0.5, attribution: macleod('Unholy Knight') },
  victory: { file: 'victory.mp3', title: 'Medieval: Victory Theme (opening fanfare)', author: 'RandomMind', ...CC0, source: 'https://opengameart.org/content/medieval-victory-theme' },
  defeat:  { file: 'defeat.mp3',  title: 'Medieval: Defeat Theme (opening phrase)', author: 'RandomMind', ...CC0, source: 'https://opengameart.org/content/medieval-defeat-theme' },
};

/** Which tracks each mood may play, in order. Battle rotates through its list, calmest first. */
export const PLAYLISTS = { menu: ['menu'], battle: ['battle1', 'battle2', 'battle3'], boss: ['boss'] };
const STINGERS = { victory: 'victory', defeat: 'defeat' };

/** For an in-game credits screen: [{ role, title, author, license, licenseUrl, source, attribution }] */
export const MUSIC_CREDITS = Object.entries(TRACKS).map(([role, t]) => ({
  role, title: t.title, author: t.author, license: t.license, licenseUrl: t.licenseUrl, source: t.source,
  attribution: t.attribution || `"${t.title}" by ${t.author} — ${t.license}`,
}));

/** Sound-effect sources (all CC0; credit is courtesy). Per-file provenance is in CREDITS.md. */
export const SFX_CREDITS = [
  { what: 'Slime, splash, coin, spell, fire, creature, glass, explosion and bang recordings', author: 'rubberduck (OpenGameArt)', ...CC0, source: 'https://opengameart.org/content/40-cc0-water-splash-slime-sfx' },
  { what: 'Impact, footstep, metal, sci-fi explosion/thruster, interface and foley sounds', author: 'Kenney (kenney.nl)', ...CC0, source: 'https://kenney.nl' },
  { what: 'Electric bolt and rocket explosion', author: 'Caine, Team Forbidden LLC (Warfork)', ...CC0, source: 'https://github.com/TeamForbiddenLLC/warfork-free-soundpacks' },
  { what: 'French horn and tuba (wave horn)', author: 'Versilian Studios — VS Chamber Orchestra 2 CE', ...CC0, source: 'https://github.com/sgossner/VSCO-2-CE' },
  { what: 'Gong, anvil, timpani and siren whistle', author: 'Versilian Studios — Versilian Community Sample Library', ...CC0, source: 'https://github.com/sgossner/VCSL' },
];

const MUSIC_GAIN = 0.9;      // tracks are normalised to −16 LUFS; this sits them under the SFX at default volume
const MASTER = 0.8;
const XFADE = { menu: 1.6, battle: 1.4, boss: 0.9, off: 0.5 }; // mood-change crossfades, seconds
const VOICE_CAP = 44, CHATTER_CAP = 24;
const LOOP_HOLD = 0.35;      // a beam loop keeps sounding this long after its last call
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const curve = (l) => Math.sin(l * Math.PI / 2); // equal-power fade: two complementary channels sum to constant loudness
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Every file in assets/sfx/ (key = file name without .mp3). Keep in step with that folder and CREDITS.md. */
export const SAMPLE_KEYS = [
  'pop_1', 'pop_2', 'pop_3', 'pop_4', 'splat_1', 'splat_2', 'splat_3', 'splash_1', 'splash_2', 'splash_3',
  'woosh_1', 'woosh_2', 'woosh_3', 'woosh_soft', 'woosh_long', 'cannon_1', 'cannon_2', 'mortar_1',
  'boom_1', 'boom_2', 'boom_3', 'bigboom_1', 'bigboom_2', 'thump', 'implode', 'zap_1', 'zap_2', 'lightning',
  'fire_1', 'fire_2', 'fire_3', 'flameloop', 'ice_1', 'ice_2', 'ice_3', 'shatter', 'clang_1', 'clang_2', 'clang_3', 'anvil',
  'punch_1', 'punch_2', 'thud_1', 'thud_2', 'thud_3', 'step_1', 'step_2', 'step_3', 'step_4', 'slam',
  'roar_1', 'roar_2', 'roar_3', 'coin_1', 'coin_2', 'cash', 'coinpour', 'click_1', 'click_2', 'bell', 'siren',
  'gong', 'gongbig', 'swell', 'timpani', 'spell_1', 'spell_2', 'beam', 'hum', 'crack_1', 'crack_2', 'shot_1', 'shot_2', 'horn',
];

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.musicOn = true; this.sfxOn = true;
    this.musicVol = 0.5; this.sfxVol = 0.6;
    this.mood = 'menu'; this.intensity = 0.2; this.targetIntensity = 0.2;
    this.last = {};            // sfx throttle timestamps
    this.voices = 0;           // live sfx voices (capped)
    // samples
    this.buf = {}; this.bad = {}; this.loading = false; this.lastVar = {}; this.loops = {};
    this.muzzleAt = -1e9; this.seenBeams = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
    // music state
    this.unlocked = false; this.blocked = false; this.hidden = false; this.graph = false;
    this.chans = []; this.active = null; this.sting = null;
    this.battleIdx = 0; this.fresh = false;
    this.duck = 1; this.swell = 1; this.timer = null; this.tickAt = 0;
    this.watch = { ok: 0, bad: 0, at: 0, pos: 0, done: false };
  }

  // ───────────── setup ─────────────
  /** Must be called from a user gesture (autoplay policy). Safe to call on every tap. */
  unlock() {
    if (!HAS_DOM) return;
    if (!this.unlocked) this.init();
    this.kick();
    if (this.blocked || this.bless) { this.blocked = false; this.applyMood(); this.blessElements(); }
  }

  /** Resume a suspended / iOS-"interrupted" context. Only works inside a gesture, so it runs on every tap. */
  kick() {
    const c = this.ctx; if (!c || this.hidden || c.state === 'running' || c.state === 'closed') return;
    c.resume().catch(() => {});
    // old iOS Safari only really starts output once a buffer is started inside the gesture
    try { const s = c.createBufferSource(); s.buffer = c.createBuffer(1, 1, c.sampleRate); s.connect(c.destination); s.start(0); } catch { /* ignore */ }
  }

  init() {
    this.unlocked = true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      try {
        const c = this.ctx = new AC();
        this.master = c.createGain(); this.master.gain.value = MASTER; this.master.connect(c.destination);
        // gentle compressor keeps 300 simultaneous pops from clipping (music bypasses it, so SFX never pump the score)
        this.comp = c.createDynamicsCompressor(); this.comp.threshold.value = -18; this.comp.ratio.value = 6; this.comp.connect(this.master);
        this.sfxBus = c.createGain(); this.sfxBus.gain.value = this.sfxOn ? this.sfxVol : 0; this.sfxBus.connect(this.comp);
        // short filtered echo for the "magical" one-shots (level-up, rewards, teleports)
        this.echo = c.createDelay(0.5); this.echo.delayTime.value = 0.17;
        const fb = c.createGain(); fb.gain.value = 0.32; const damp = c.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 3200;
        this.echo.connect(damp); damp.connect(fb); fb.connect(this.echo); damp.connect(this.sfxBus);
        const len = c.sampleRate; this.noise = c.createBuffer(1, len, c.sampleRate);
        const d = this.noise.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        // music: channels → mix (tapped by the watchdog) → low-pass (intensity) → bus (volume) → master
        this.musicMix = c.createGain();
        this.musicLP = c.createBiquadFilter(); this.musicLP.type = 'lowpass'; this.musicLP.frequency.value = 20000; this.musicLP.Q.value = 0.4;
        this.musicBus = c.createGain(); this.musicBus.gain.value = 0;
        this.musicMix.connect(this.musicLP); this.musicLP.connect(this.musicBus); this.musicBus.connect(this.master);
        this.tap = c.createAnalyser(); this.tap.fftSize = 256; this.tapBuf = new Uint8Array(256); this.musicMix.connect(this.tap);
      } catch { this.ctx = null; }
    }
    // Routing the elements through WebAudio is what makes volume and fades work on iOS (which ignores
    // element.volume). file:// pages cannot do it (Chromium outputs silence for "cross-origin" media),
    // so there — and wherever WebAudio is missing — we fall back to plain element volume.
    this.graph = !!this.ctx && location.protocol !== 'file:' && !/[?&]audiograph=off\b/.test(location.search);
    this.buildElements();
    document.addEventListener('visibilitychange', () => this.setHidden(document.hidden));
    window.addEventListener('pagehide', () => this.setHidden(true));
    window.addEventListener('pageshow', () => this.setHidden(document.hidden));
    window.addEventListener('online', () => { for (const k in TRACKS) TRACKS[k].failed = false; this.bad = {}; this.applyMood(); this.loadSamples(); });
    // iOS suspends ("interrupts") the context after a call, Siri or the lock screen, and only a gesture may resume it
    const kick = () => this.kick();
    for (const ev of ['touchend', 'pointerup', 'keydown', 'click']) window.addEventListener(ev, kick, { capture: true, passive: true });
    this.hidden = document.hidden;
    this.tickAt = now();
    this.timer = setInterval(() => this.tick(), 50);
    this.applyMood();
    this.blessElements();
    this.loadSamples();
  }

  // ───────────── samples ─────────────
  /** Fetch + decode every sound effect once, three at a time (keeps the main thread smooth on phones). */
  loadSamples() {
    if (!this.ctx || this.loading) return;
    const queue = SAMPLE_KEYS.filter((k) => !this.buf[k] && !this.bad[k]);
    if (!queue.length) return;
    this.loading = true; let running = 0;
    const next = () => {
      if (!queue.length) { if (!running) this.loading = false; return; }
      const k = queue.shift(); running++;
      this.fetchBuf(BASE + 'sfx/' + k + '.mp3').then((ab) => this.decode(ab)).then((b) => { this.buf[k] = b; }, () => { this.bad[k] = true; })
        .then(() => { running--; next(); });
    };
    for (let i = 0; i < 3; i++) next();
  }

  fetchBuf(url) {
    const xhr = () => new Promise((res, rej) => { // file:// pages (and very old WebViews) have no fetch for local files
      try { const x = new XMLHttpRequest(); x.open('GET', url); x.responseType = 'arraybuffer'; x.onload = () => (x.status === 200 || (x.status === 0 && x.response && x.response.byteLength) ? res(x.response) : rej(new Error('http ' + x.status))); x.onerror = () => rej(new Error('xhr')); x.send(); } catch (e) { rej(e); }
    });
    if (typeof fetch !== 'function' || location.protocol === 'file:') return xhr();
    return fetch(url).then((r) => { if (!r.ok) throw new Error('http ' + r.status); const ct = r.headers.get('content-type') || ''; if (/text\/html/.test(ct)) throw new Error('html fallback'); return r.arrayBuffer(); });
  }

  /** decodeAudioData in both its forms (old Safari only knows the callback one and never returns a promise). */
  decode(ab) {
    return new Promise((res, rej) => {
      try { const p = this.ctx.decodeAudioData(ab, res, rej); if (p && typeof p.then === 'function') p.then(res, rej); } catch (e) { rej(e); }
    });
  }

  sampleState() { return { total: SAMPLE_KEYS.length, loaded: Object.keys(this.buf).length, failed: Object.keys(this.bad).length }; }

  /** Pick one loaded variant of a group (never the same one twice in a row). */
  pickVar(keys, slot) {
    let n = 0; for (const k of keys) if (this.buf[k]) n++;
    if (!n) return null;
    let i = Math.floor(Math.random() * n);
    if (n > 1 && i === this.lastVar[slot]) i = (i + 1) % n;
    this.lastVar[slot] = i;
    for (const k of keys) if (this.buf[k] && i-- === 0) return k;
    return null;
  }

  /**
   * Play one sample. o = { vol, rate, pitch (± fraction), vary (level ± fraction), at (s delay), wet (echo send), lp (low-pass Hz) }
   * Returns false when nothing of that group has loaded (the caller then plays the synth voice).
   */
  sample(keys, o = {}, slot = keys[0]) {
    if (this.voices > VOICE_CAP) return true; // busy: drop it, but do not fall back to the synth either
    const k = this.pickVar(keys, slot); if (!k) return false;
    const c = this.ctx, s = c.currentTime + (o.at || 0), src = c.createBufferSource(), g = c.createGain();
    src.buffer = this.buf[k];
    const p = o.pitch == null ? 0.06 : o.pitch, v = o.vary == null ? 0.15 : o.vary;
    src.playbackRate.value = (o.rate || 1) * (1 + (Math.random() * 2 - 1) * p);
    g.gain.value = (o.vol == null ? 0.5 : o.vol) * (1 - Math.random() * v);
    let out = src;
    if (o.lp) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; src.connect(f); out = f; }
    out.connect(g); g.connect(this.sfxBus); if (o.wet) g.connect(this.echo);
    this.voices++; src.onended = () => { this.voices--; try { g.disconnect(); } catch { /* ignore */ } };
    src.start(s);
    return true;
  }

  /** Start (or keep alive) a looping sample; tick() fades it out LOOP_HOLD seconds after the last call. */
  loop(key, vol) {
    let L = this.loops[key];
    if (L && L.stopping) L = null;
    if (L) { L.seen = now(); return true; }
    if (!this.buf[key]) return false;
    const c = this.ctx, src = c.createBufferSource(), g = c.createGain(), t = c.currentTime;
    src.buffer = this.buf[key]; src.loop = true;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.12);
    src.connect(g); g.connect(this.sfxBus); src.start(t, Math.random() * Math.max(0, this.buf[key].duration - 0.1));
    this.loops[key] = { src, g, seen: now(), stopping: false };
    return true;
  }

  stopLoop(k, fade = 0.25) {
    const L = this.loops[k]; if (!L || L.stopping || !this.ctx) return;
    L.stopping = true; const t = this.ctx.currentTime;
    L.src.onended = () => { try { L.g.disconnect(); } catch { /* ignore */ } if (this.loops[k] === L) delete this.loops[k]; };
    try { L.g.gain.cancelScheduledValues(t); L.g.gain.setValueAtTime(Math.max(0.0001, L.g.gain.value), t); L.g.gain.linearRampToValueAtTime(0.0001, t + fade); L.src.stop(t + fade + 0.05); }
    catch { delete this.loops[k]; } // already stopped
  }
  stopLoops(fade = 0.25) { for (const k of Object.keys(this.loops)) this.stopLoop(k, fade); }

  // ───────────── settings ─────────────
  /** Mobile browsers only let an <audio> element start from a user gesture — see blessElements(). */
  buildElements() {
    const make = (stinger) => {
      const el = new Audio(); el.preload = 'auto'; el.loop = false;
      el.setAttribute('playsinline', ''); // iOS: never take over the screen
      const ch = { el, key: null, level: 0, target: 0, fade: 1, gain: null, stinger };
      if (this.graph) {
        try { ch.gain = this.ctx.createGain(); ch.gain.gain.value = 0; this.ctx.createMediaElementSource(el).connect(ch.gain); ch.gain.connect(stinger ? this.master : this.musicMix); }
        catch { ch.gain = null; this.graph = false; }
      }
      el.addEventListener('error', () => { if (ch.key && el.error) this.trackFailed(ch); });
      el.addEventListener('ended', () => { if (!stinger && ch === this.active && ch.target === 1) this.advance(); });
      return ch;
    };
    this.chans = [make(false), make(false)]; this.sting = make(true);
    if (!this.graph) for (const ch of [...this.chans, this.sting]) ch.gain = null;
    this.active = null; this.bless = true;
  }

  /**
   * Mobile browsers only let an <audio> element start from a user gesture — but once an element has been
   * started that way it may be re-used freely. So every element is started once, inside the unlock
   * gesture, with a few milliseconds of silence.
   */
  blessElements() {
    if (!this.bless) return; this.bless = false;
    if (!this.silence) {
      const n = 441, b = new Uint8Array(44 + n), v = new DataView(b.buffer); // 10 ms of 8-bit mono silence in a WAV header
      const str = (o, s) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
      str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, 44100, true); v.setUint32(28, 44100, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, 'data'); v.setUint32(40, n, true); b.fill(128, 44);
      try { this.silence = URL.createObjectURL(new Blob([b], { type: 'audio/wav' })); } catch { return; }
    }
    for (const ch of [...this.chans, this.sting]) {
      if (ch.key) continue; // already started with a real track inside this gesture
      ch.el.src = this.silence;
      const p = ch.el.play(); if (p) p.then(() => { if (!ch.key) ch.el.pause(); }, () => {});
    }
  }

  /** Music could not start without a gesture: try again on the next tap or key press (main.js only listens for the first one). */
  rearm() {
    if (this.blocked) return; this.blocked = true;
    const evs = ['pointerdown', 'touchend', 'keydown'];
    const go = () => { for (const e of evs) window.removeEventListener(e, go, true); this.unlock(); };
    for (const e of evs) window.addEventListener(e, go, true);
  }

  setMusic(on) { this.musicOn = on; if (!this.unlocked) return; if (on) this.applyMood(); else this.fadeOutAll(XFADE.off); }
  setSfx(on) {
    this.sfxOn = on;
    if (this.sfxBus) this.sfxBus.gain.setTargetAtTime(on ? this.sfxVol : 0, this.ctx.currentTime, 0.05);
    if (!on) this.stopLoops(0.1);
  }
  setVolumes(m, s) { this.musicVol = m; this.sfxVol = s; this.setSfx(this.sfxOn); } // music volume is applied by tick()
  /** Called every frame by the game loop; cheap unless the mood actually changes. */
  setMood(mood, intensity) {
    if (intensity != null && isFinite(intensity)) this.targetIntensity = clamp01(intensity);
    if (!PLAYLISTS[mood] || mood === this.mood) return;
    if (mood === 'battle' && this.mood === 'menu') { this.battleIdx = 0; this.fresh = true; } // a new run starts the playlist from the top
    if (mood === 'menu') this.stopLoops();
    this.mood = mood; this.applyMood();
  }
  /** { mood, role, title, author } of the track that is playing, or null — for a "now playing" line in the UI. */
  nowPlaying() { const a = this.active, t = a && TRACKS[a.key]; return t && this.musicOn ? { mood: this.mood, role: a.key, title: t.title, author: t.author } : null; }

  // ───────────── music player ─────────────
  pick(mood) {
    const ok = (k) => TRACKS[k] && !TRACKS[k].failed;
    const battle = PLAYLISTS.battle.filter(ok);
    if (mood === 'battle') return battle.length ? battle[this.battleIdx % battle.length] : null;
    if (mood === 'boss') return PLAYLISTS.boss.find(ok) || battle[battle.length - 1] || null; // no boss track → the fiercest battle track
    return PLAYLISTS.menu.find(ok) || null;
  }

  applyMood() {
    if (!this.unlocked || !this.musicOn || this.hidden) return;
    const key = this.pick(this.mood), a = this.active;
    if (!key) return this.fadeOutAll(1);
    if (a && a.key === key && a.target === 1) { if (a.el.paused) this.start(a, key, false); return; }
    const fresh = this.fresh; this.fresh = false;
    this.crossTo(key, a ? XFADE[this.mood] : 0.8, fresh);
  }

  /** Fade the playing channel out and `key` in on the other one. A track left paused there resumes where it stopped (battle music after a boss). */
  crossTo(key, fade, restart, fadeIn = fade) {
    const from = this.active, to = this.chans.find((c) => c !== from && c.key === key) || this.chans.find((c) => c !== from);
    if (from) { from.target = 0; from.fade = fade; }
    to.target = 1; to.fade = fadeIn; this.active = to;
    this.start(to, key, restart || to.el.ended);
  }

  start(ch, key, restart) {
    const el = ch.el;
    if (ch.key !== key) { ch.key = key; ch.level = 0; el.src = BASE + 'music/' + TRACKS[key].file; } // a new track always fades up from silence
    else if (restart) { try { el.currentTime = 0; } catch { /* not seekable yet */ } }
    const p = el.play();
    if (p) p.catch((e) => { if (e && e.name === 'NotAllowedError') this.rearm(); }); // autoplay refused → retried on the next tap
  }

  /** End of a track: next in the battle playlist, or the same track again (crossfading its tail into its start). */
  advance() {
    if (this.mood === 'battle') this.battleIdx++;
    const from = this.active && TRACKS[this.active.key], key = this.pick(this.mood);
    if (key) this.crossTo(key, (from && from.tail) || 3, true, TRACKS[key].lead || 0.3);
  }

  trackFailed(ch) {
    const key = ch.key; ch.key = null; ch.level = ch.target = 0;
    if (ch.stinger) { if (TRACKS[STINGERS[key]]) TRACKS[STINGERS[key]].failed = true; return; }
    if (TRACKS[key]) TRACKS[key].failed = true;
    if (ch === this.active) { this.active = null; this.applyMood(); }
  }

  fadeOutAll(fade) { for (const ch of this.chans) { ch.target = 0; ch.fade = fade; } this.active = null; }

  setHidden(hidden) {
    if (hidden === this.hidden || !this.unlocked) { this.hidden = hidden; return; }
    this.hidden = hidden;
    if (hidden) {
      for (const ch of [...this.chans, this.sting]) { ch.wasPlaying = !ch.el.paused && !!ch.key; if (ch.wasPlaying) ch.el.pause(); }
      clearInterval(this.timer); this.timer = null;
      this.stopLoops(0.02);
      if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
    } else {
      if (this.ctx && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
      for (const ch of this.chans) if (ch.wasPlaying && ch.target > 0 && this.musicOn) this.start(ch, ch.key, false);
      for (const ch of [...this.chans, this.sting]) ch.wasPlaying = false;
      this.tickAt = now(); if (!this.timer) this.timer = setInterval(() => this.tick(), 50);
      this.applyMood();
    }
  }

  /** 20 Hz housekeeping: fades, volume, intensity filter, playlist rotation, beam loops, watchdog. */
  tick() {
    const t0 = now(), dt = Math.min(0.25, (t0 - this.tickAt) / 1000); this.tickAt = t0;
    // Intensity shapes the battle music instead of layering it: between waves the score sits back
    // (quieter, treble rolled off); as the field fills up it opens out to full brightness.
    this.intensity += (this.targetIntensity - this.intensity) * Math.min(1, dt * 1.2);
    const open = this.mood === 'battle' ? clamp01((this.intensity - 0.25) / 0.45) : 1;
    const swell = this.mood === 'menu' ? 0.92 : 0.74 + 0.26 * open;
    this.swell += (swell - this.swell) * Math.min(1, dt * 2);
    const stinging = !this.sting.el.paused && !!this.sting.key;
    this.duck += ((stinging ? 0.18 : 1) - this.duck) * Math.min(1, dt * (stinging ? 8 : 1.2));
    const bus = (this.musicOn ? this.musicVol : 0) * MUSIC_GAIN * this.swell * this.duck;
    const t = this.ctx ? this.ctx.currentTime : 0;
    if (this.graph) {
      this.musicBus.gain.setTargetAtTime(bus, t, 0.05);
      this.musicLP.frequency.setTargetAtTime(3600 * Math.pow(20000 / 3600, open), t, 0.3);
    }
    for (const ch of this.chans) {
      if (ch.level !== ch.target) {
        const step = dt / Math.max(0.05, ch.fade);
        ch.level = ch.target > ch.level ? Math.min(ch.target, ch.level + step) : Math.max(ch.target, ch.level - step);
        if (ch.level === 0 && ch.target === 0 && !ch.el.paused) ch.el.pause(); // keeps its position for a later resume
      }
      if (ch.gain) ch.gain.gain.setTargetAtTime(curve(ch.level), t, 0.03);
      else ch.el.volume = clamp01(curve(ch.level) * bus * MASTER);
    }
    if (!this.sting.gain) this.sting.el.volume = clamp01((this.musicOn ? this.musicVol : 0) * MUSIC_GAIN * MASTER);
    else this.sting.gain.gain.setTargetAtTime((this.musicOn ? this.musicVol : 0) * MUSIC_GAIN, t, 0.03);
    // rotate a little before the end so the tail crossfades into the next track
    const a = this.active;
    if (a && a.key && a.target === 1 && a.level === 1) {
      const d = a.el.duration;
      if (isFinite(d) && d > 12 && a.el.currentTime > d - (TRACKS[a.key].tail || 3)) this.advance();
    }
    // beam loops die out a moment after the beam stops asking for them
    for (const k of Object.keys(this.loops)) if (t0 - this.loops[k].seen > LOOP_HOLD * 1000) this.stopLoop(k, 0.3);
    if (this.graph && !this.watch.done && t0 - this.watch.at > 1000) this.watchdog(t0);
  }

  /**
   * Some WebViews hand WebAudio a silent stream for media they consider cross-origin. If a track is
   * audibly playing by every other measure but the graph sees pure digital silence for several seconds,
   * rebuild the player on plain elements (the next tap re-arms them). Stops checking once sound is seen.
   */
  watchdog(t0) {
    const w = this.watch, a = this.active; w.at = t0;
    if (!a || !a.key || a.level < 1 || a.el.paused || this.ctx.state !== 'running' || a.el.currentTime < 4 || a.el.currentTime === w.pos) { w.bad = 0; return; }
    w.pos = a.el.currentTime;
    this.tap.getByteTimeDomainData(this.tapBuf);
    let silent = true; for (let i = 0; i < this.tapBuf.length; i++) if (this.tapBuf[i] !== 128) { silent = false; break; }
    if (!silent) { w.bad = 0; if (++w.ok >= 3) w.done = true; return; }
    if (++w.bad < 5) return;
    w.done = true;
    for (const ch of [...this.chans, this.sting]) { ch.el.pause(); ch.el.removeAttribute('src'); ch.key = null; }
    this.graph = false; this.buildElements(); this.rearm(); // rebuilt elements need a gesture before they may play
  }

  /** Is there a playable stinger of that name right now? (Stingers are music: they follow the music switch.) */
  canSting(name) { const tr = TRACKS[STINGERS[name]]; return !!tr && !tr.failed && this.unlocked && this.musicOn && !this.hidden; }
  /** One-shot musical sting over ducked music. Returns false if there is no such track (caller may fall back). */
  stinger(name) {
    if (!this.canSting(name)) return false;
    const ch = this.sting, el = ch.el, tr = TRACKS[STINGERS[name]];
    if (ch.key !== name) { ch.key = name; el.src = BASE + 'music/' + tr.file; } else { try { el.currentTime = 0; } catch { /* not seekable yet */ } }
    const p = el.play(); if (p) p.catch(() => {});
    return true;
  }

  // ───────────── SFX: synthesized fallback voices ─────────────
  throttle(key, ms) { const t = now(); if (this.last[key] && t - this.last[key] < ms) return false; this.last[key] = t; return true; }

  /** Pitched voice: frequency glides f0 → f1 over `dur`; `wet` also feeds the echo. */
  osc(type, f0, f1, dur, vol, at = 0, attack = 0.004, wet = false) {
    if (this.voices > VOICE_CAP) return;
    const c = this.ctx, s = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
    attack = Math.min(attack, dur * 0.5);
    o.type = type; o.frequency.setValueAtTime(f0, s); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), s + dur);
    g.gain.setValueAtTime(0.0001, s); g.gain.linearRampToValueAtTime(vol, s + attack); g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
    o.connect(g); g.connect(this.sfxBus); if (wet) g.connect(this.echo);
    this.voices++; o.onended = () => { this.voices--; try { g.disconnect(); } catch { /* ignore */ } };
    o.start(s); o.stop(s + dur + 0.03);
  }

  /** Filtered noise burst: filter frequency sweeps f0 → f1. */
  hiss(ftype, f0, f1, dur, vol, at = 0, attack = 0.003, q = 0.8) {
    if (this.voices > VOICE_CAP) return;
    const c = this.ctx, s = c.currentTime + at, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    attack = Math.min(attack, dur * 0.5);
    src.buffer = this.noise; src.loop = true; // the noise buffer is 1 s; long hisses started at a random offset must not run off its end
    f.type = ftype; f.Q.value = q;
    f.frequency.setValueAtTime(f0, s); if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), s + dur);
    g.gain.setValueAtTime(0.0001, s); g.gain.linearRampToValueAtTime(vol, s + attack); g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
    src.connect(f); f.connect(g); g.connect(this.sfxBus);
    this.voices++; src.onended = () => { this.voices--; try { g.disconnect(); } catch { /* ignore */ } };
    src.start(s, Math.random() * 0.5); src.stop(s + dur + 0.03);
  }

  /** Bell-like note: fundamental plus a quieter inharmonic partial. */
  bell(f, dur, vol, at = 0, wet = true) { this.osc('sine', f, f, dur, vol, at, 0.003, wet); this.osc('sine', f * 2.76, f * 2.76, dur * 0.45, vol * 0.3, at, 0.002, false); }

  // ───────────── SFX: entry points ─────────────
  sfx(name) {
    if (!this.ctx || !this.sfxOn || this.hidden || this.ctx.state !== 'running') return;
    const def = typeof name === 'string' && Object.prototype.hasOwnProperty.call(SFX, name) ? SFX[name] : null;
    if (!def) return;                                   // unknown hook → ignore
    if (def.loop && this.loop(def.loop, def.vol)) return; // a running loop must be kept alive even when the mix is busy
    if (def.low && this.voices > CHATTER_CAP) return;   // chatter (pops, shots) yields to the big sounds when busy
    if (def.generic && now() - this.muzzleAt < 1000) return; // per-tower muzzle sounds (gameFrame) replace the generic shot
    if (def.ms && !this.throttle(def.key || name, def.ms)) return;
    const r = Math.random();
    if (def.s && this.sample(def.s, def, def.key || name)) {
      if (def.extra) for (const x of def.extra) this.sample(x.s, x, x.s[0]);
      if (def.layer) def.layer(this, r);
      return;
    }
    if (def.play) def.play(this, r);
  }

  /** One sim fx event → its sound. Cheap; every name is throttled. */
  fx(ev) {
    if (!ev || !this.ctx || !this.sfxOn) return;
    switch (ev.type) {
      case 'hit': if (ev.crit) this.sfx('crit'); break;
      case 'explosion': if (ev.implode) this.sfx('void'); else if (ev.power >= 1) this.sfx('explosionBig'); break;
      case 'shockwave': if (ev.r >= 100) this.sfx('shockwave'); break;
      case 'meteor': this.sfx('meteor'); break;
      case 'muzzle': { const n = Object.prototype.hasOwnProperty.call(MUZZLE, ev.def) ? MUZZLE[ev.def] : DTYPE[ev.dtype]; if (n) { this.muzzleAt = now(); this.sfx(n); } break; }
      case 'shieldhit': this.sfx('shield'); break;
      case 'shieldbreak': this.sfx('shieldbreak'); break;
      case 'teleport': this.sfx('teleport'); break;
      case 'death': if (ev.boss) this.sfx('bossdeath'); else if (ev.big) this.sfx('splat'); break;
      case 'sacrifice': this.sfx('sacrifice'); break;
      case 'paragon': this.sfx('paragon'); break;
      case 'paragonsig': this.sfx('paragonsig'); break;
      case 'summon': this.sfx('summon'); break;
      case 'unsummon': this.sfx('unsummon'); break;
      case 'blackhole': this.sfx('void'); break;
    }
  }

  /** Everything a game frame sounds like: its fx events, the Inferno-style beam loop and new Watcher gaze beams. Call before the renderer empties g.fx. */
  gameFrame(g) {
    if (!g || !this.ctx || !this.sfxOn) return;
    if (g.fx) for (const ev of g.fx) this.fx(ev);
    if (g.paused) return;
    if (g.towers) for (const t of g.towers) if (t.beamTo) { this.sfx('flame'); break; }
    if (g.beams && this.seenBeams) for (const b of g.beams) if (b && b.kind === 'gaze' && !this.seenBeams.has(b)) { this.seenBeams.add(b); this.sfx('gaze'); }
  }
}

/** Muzzle flash → launch sound, by tower id (null = silent: auras, traps, beams that have their own loop). */
const MUZZLE = {
  pebble: 'arrow', thorn: 'arrow', beetle: 'arrow', crab: 'cannon', sap: 'splash', frost: 'freeze', ember: 'fire', tesla: 'zap',
  prism: 'beam', tide: 'splash', wind: 'gust', venom: null, hawk: 'snipe', rail: 'rail', mole: 'mortar', star: 'magic', lantern: 'fire',
  spike: null, blade: null, golem: 'slam', gravity: null, hive: null, beacon: null, bard: 'magic', sundial: null, workshop: 'catapult',
  roost: 'fire', orrery: 'magic', mushroom: 'splash', lumen: 'magic', watcher: null, arcane: 'mortar', nexus: 'lightning', inferno: null,
  bastion: 'rail', void: 'void', suntemple: null, sanctum: null,
};
/** …and by damage type for towers added later. */
const DTYPE = { sharp: 'arrow', blast: 'cannon', fire: 'fire', ice: 'freeze', energy: 'zap', magic: 'magic', nature: 'splash' };

const POP = ['pop_1', 'pop_2', 'pop_3', 'pop_4'], WOOSH = ['woosh_1', 'woosh_2', 'woosh_3'];
const STEP = ['step_1', 'step_2', 'step_3', 'step_4'];

/**
 * The sound set. `s` = sample group (one variant picked at random), `vol`, `rate`, `pitch` (± random
 * fraction), `vary` (± level), `extra` = more samples layered on top, `layer` = a synth flourish on top of
 * the sample, `play` = the synthesized voice used when no sample of the group is loaded. `ms` = minimum gap
 * between plays, `low` = droppable when many voices are sounding, `generic` = yields to per-tower muzzle sounds.
 * `r` is a fresh random number for per-play variation.
 */
const SFX = {
  // ── combat chatter ──
  pop:      { ms: 32, low: 1, s: POP, vol: 0.28, pitch: 0.14, vary: 0.3, play: (a, r) => { const f = 420 + r * 520; a.osc('sine', f, f * 0.32, 0.075, 0.12); a.hiss('highpass', 3000, 3000, 0.025, 0.035); } },
  splat:    { ms: 90, s: ['splat_1', 'splat_2', 'splat_3'], vol: 0.75, pitch: 0.1, extra: [{ s: ['thud_1', 'thud_2'], vol: 0.45, rate: 0.8 }],
              play: (a) => { a.osc('sine', 150, 45, 0.3, 0.3); a.hiss('lowpass', 900, 200, 0.3, 0.25); } },
  shoot:    { ms: 55, low: 1, generic: 1, s: WOOSH, vol: 0.2, pitch: 0.15, play: (a, r) => { a.osc('triangle', 980 + r * 240, 360, 0.055, 0.045); a.hiss('bandpass', 2600, 1200, 0.04, 0.03); } },
  arrow:    { ms: 45, low: 1, s: WOOSH, vol: 0.24, rate: 1.15, pitch: 0.15, play: (a, r) => { a.hiss('bandpass', 3400 + r * 800, 1400, 0.07, 0.05); } },
  gust:     { ms: 150, low: 1, s: ['woosh_long'], vol: 0.32, pitch: 0.12, play: (a) => { a.hiss('bandpass', 500, 1800, 0.4, 0.08, 0, 0.1, 0.7); } },
  cannon:   { ms: 90, s: ['cannon_1', 'cannon_2'], vol: 0.5, pitch: 0.1, play: (a, r) => { a.osc('sine', 120 + r * 20, 45, 0.25, 0.25); a.hiss('lowpass', 1500, 200, 0.25, 0.2); } },
  mortar:   { ms: 110, s: ['mortar_1'], vol: 0.6, rate: 0.85, pitch: 0.08, extra: [{ s: ['woosh_long'], vol: 0.18, rate: 0.7, at: 0.05 }], play: (a) => { a.osc('sine', 90, 38, 0.3, 0.3); a.hiss('lowpass', 800, 150, 0.3, 0.2); } },
  catapult: { ms: 120, s: ['thud_3'], vol: 0.45, pitch: 0.1, extra: [{ s: ['woosh_long'], vol: 0.3, rate: 0.85, at: 0.03 }], play: (a) => { a.osc('sine', 160, 70, 0.12, 0.2); a.hiss('bandpass', 700, 1800, 0.3, 0.08, 0.04, 0.05); } },
  snipe:    { ms: 80, s: ['shot_1', 'shot_2'], vol: 0.45, pitch: 0.08, play: (a) => { a.hiss('highpass', 2500, 2500, 0.05, 0.2); a.osc('sine', 160, 60, 0.12, 0.15); } },
  zap:      { ms: 80, low: 1, s: ['zap_1'], vol: 0.3, pitch: 0.18, extra: [{ s: ['zap_2'], vol: 0.35, pitch: 0.2 }],
              play: (a, r) => { const f = 1300 + r * 900; a.osc('sawtooth', f, 190, 0.13, 0.05); a.osc('square', f * 1.5, 260, 0.07, 0.025); a.hiss('highpass', 5200, 2400, 0.09, 0.05); } },
  lightning: { ms: 200, s: ['lightning'], vol: 0.6, pitch: 0.1, extra: [{ s: ['thump'], vol: 0.45, rate: 1.2 }],
              play: (a) => { a.hiss('highpass', 4000, 1500, 0.3, 0.2); a.osc('sine', 100, 40, 0.4, 0.25); } },
  beam:     { ms: 90, low: 1, s: ['beam'], vol: 0.3, rate: 1.4, pitch: 0.08, play: (a, r) => { a.osc('sawtooth', 1800 + r * 300, 700, 0.12, 0.04); } },
  flame:    { ms: 150, low: 1, loop: 'flameloop', vol: 0.4, // a continuous roar while any beam burns; synth bursts until the loop has loaded
              play: (a, r) => { a.hiss('bandpass', 520 + r * 260, 1500, 0.26, 0.085, 0, 0.06, 0.6); a.hiss('lowpass', 260, 180, 0.24, 0.06, 0, 0.05); } },
  fire:     { ms: 90, low: 1, s: ['fire_1', 'fire_2', 'fire_3'], vol: 0.4, pitch: 0.1, play: (a, r) => { a.hiss('bandpass', 600 + r * 300, 1800, 0.3, 0.1, 0, 0.05, 0.7); } },
  crit:     { ms: 70, s: ['punch_1', 'punch_2'], vol: 0.45, pitch: 0.1, layer: (a, r) => { a.bell(3136 * (1 + r * 0.06), 0.18, 0.025, 0.01, false); },
              play: (a, r) => { const f = 1568 * (1 + r * 0.06); a.osc('square', f, f * 1.34, 0.06, 0.05); a.bell(f * 2, 0.22, 0.06, 0.015, false); a.hiss('highpass', 6500, 6500, 0.03, 0.05); } },
  freeze:   { ms: 150, s: ['ice_1', 'ice_2', 'ice_3'], vol: 0.42, pitch: 0.1, layer: (a, r) => { a.bell(2100 + r * 300, 0.3, 0.025, 0.02, true); },
              play: (a, r) => { a.bell(2100 + r * 300, 0.32, 0.055, 0, true); a.osc('sine', 3300, 1500, 0.24, 0.03); a.hiss('highpass', 6000, 9000, 0.3, 0.05, 0, 0.02); } },
  splash:   { ms: 90, low: 1, s: ['splash_1', 'splash_2', 'splash_3'], vol: 0.4, pitch: 0.12, play: (a) => { a.hiss('bandpass', 1200, 400, 0.25, 0.1, 0, 0.01, 0.8); } },
  clang:    { ms: 70, s: ['clang_1', 'clang_2', 'clang_3'], vol: 0.45, pitch: 0.08, play: (a, r) => { a.bell(820 + r * 80, 0.3, 0.08, 0, false); } },
  punch:    { ms: 60, low: 1, s: ['punch_1', 'punch_2'], vol: 0.4, pitch: 0.12, play: (a) => { a.osc('sine', 140, 50, 0.12, 0.2); } },
  // ── impacts ──
  boom:     { ms: 90, s: ['boom_1', 'boom_2', 'boom_3'], vol: 0.55, pitch: 0.12, play: (a, r) => { a.osc('sine', 135 + r * 20, 38, 0.34, 0.32); a.hiss('lowpass', 1100, 140, 0.38, 0.34); } },
  explosionBig: { ms: 240, s: ['bigboom_1', 'bigboom_2'], vol: 0.85, pitch: 0.08, extra: [{ s: ['thump'], vol: 0.5, rate: 0.9 }],
              play: (a) => { a.osc('sine', 96, 26, 0.75, 0.42); a.osc('triangle', 180, 40, 0.3, 0.2); a.hiss('lowpass', 2200, 90, 0.95, 0.42); a.hiss('bandpass', 900, 300, 0.6, 0.12, 0.12, 0.05, 2.5); } },
  shockwave: { ms: 170, s: ['thump'], vol: 0.6, rate: 0.85, pitch: 0.08, layer: (a) => { a.hiss('bandpass', 240, 2600, 0.34, 0.12, 0, 0.05, 1.4); },
              play: (a) => { a.hiss('bandpass', 240, 2600, 0.34, 0.2, 0, 0.05, 1.4); a.osc('sine', 78, 40, 0.4, 0.26, 0, 0.02); } },
  meteor:   { ms: 300, play: (a) => { a.osc('sine', 2100, 240, 0.55, 0.07, 0, 0.12); a.osc('sawtooth', 1050, 120, 0.55, 0.03, 0, 0.12); a.hiss('bandpass', 3000, 400, 0.6, 0.12, 0, 0.2, 1.2); } }, // the falling whistle; the impact is a separate explosionBig
  rail:     { ms: 110, s: ['crack_1', 'crack_2'], vol: 0.65, pitch: 0.06, layer: (a, r) => { a.osc('sine', 3100 + r * 300, 2900, 0.35, 0.02, 0.01); a.osc('sawtooth', 2600, 150, 0.15, 0.04); },
              play: (a, r) => { a.hiss('highpass', 3800, 3800, 0.035, 0.3); a.osc('sawtooth', 2600, 150, 0.17, 0.09); a.osc('sine', 3100 + r * 300, 2900, 0.4, 0.035, 0.01); a.osc('sine', 110, 50, 0.16, 0.2); } },
  void:     { ms: 240, s: ['implode'], vol: 0.7, pitch: 0.06, layer: (a) => { a.osc('sine', 61, 31, 1.2, 0.18, 0, 0.6); },
              play: (a) => { a.osc('sawtooth', 44, 92, 0.6, 0.12, 0, 0.42); a.osc('sine', 61, 31, 0.75, 0.26, 0, 0.3); a.hiss('bandpass', 2400, 160, 0.6, 0.12, 0, 0.45, 3); a.osc('sine', 880, 55, 0.22, 0.06, 0.55, 0.005, true); } }, // swells inwards, then snaps shut
  shield:   { ms: 90, s: ['clang_2', 'clang_3'], vol: 0.3, rate: 1.35, pitch: 0.08, play: (a, r) => { const f = 500 + r * 60; a.osc('sine', f, f * 0.84, 0.2, 0.1); a.osc('sine', f * 2.02, f * 1.9, 0.14, 0.05); a.hiss('bandpass', 2400, 2400, 0.04, 0.05, 0, 0.003, 4); } },
  shieldbreak: { ms: 200, s: ['shatter'], vol: 0.6, pitch: 0.08, play: (a) => { a.hiss('highpass', 4200, 7000, 0.3, 0.2); for (let i = 0; i < 4; i++) a.bell(2600 - i * 330, 0.2, 0.05, 0.03 + i * 0.045, i === 3); a.osc('sine', 300, 90, 0.2, 0.14); } },
  slam:     { ms: 120, s: ['slam'], vol: 0.55, pitch: 0.08, extra: [{ s: ['thump'], vol: 0.3, rate: 1.1 }], play: (a) => { a.osc('sine', 110, 40, 0.3, 0.3); a.hiss('lowpass', 700, 120, 0.3, 0.2); } },
  teleport: { ms: 140, play: (a) => { a.osc('sine', 320, 2500, 0.13, 0.08, 0, 0.01, true); a.osc('sine', 2400, 500, 0.16, 0.06, 0.13, 0.01, true); a.hiss('bandpass', 1000, 5000, 0.14, 0.05, 0, 0.02, 2); } },
  magic:    { ms: 90, low: 1, s: ['spell_1', 'spell_2'], vol: 0.3, pitch: 0.12, play: (a, r) => { a.bell(1200 + r * 600, 0.2, 0.04, 0, true); } },
  // ── the Watcher, paragons, offerings ──
  summon:   { ms: 1000, s: ['swell'], vol: 0.6, pitch: 0.02, extra: [{ s: ['hum'], vol: 0.3, rate: 0.6 }, { s: ['thump'], vol: 0.55, rate: 0.8, at: 2.2 }],
              play: (a) => { a.osc('sawtooth', 60, 240, 1.6, 0.08, 0, 1.2); a.hiss('bandpass', 300, 3000, 1.6, 0.1, 0, 1.2, 2); a.osc('sine', 90, 40, 0.6, 0.3, 1.6); } },
  unsummon: { ms: 600, s: ['hum'], vol: 0.4, rate: 0.5, pitch: 0.03, layer: (a) => { a.osc('sine', 600, 80, 0.7, 0.06, 0, 0.02, true); },
              play: (a) => { a.osc('sine', 600, 80, 0.7, 0.1, 0, 0.02, true); a.hiss('bandpass', 3000, 300, 0.6, 0.08); } },
  gaze:     { ms: 120, s: ['beam'], vol: 0.45, rate: 0.75, pitch: 0.06, extra: [{ s: ['zap_2'], vol: 0.3, rate: 0.7 }],
              play: (a, r) => { a.osc('sawtooth', 220 + r * 30, 110, 0.35, 0.1); a.osc('sine', 880, 440, 0.35, 0.05, 0, 0.01, true); } },
  sacrifice: { ms: 400, s: ['gong'], vol: 0.55, pitch: 0.04, play: (a) => { a.bell(196, 1.6, 0.14, 0, true); a.bell(294, 1.4, 0.06, 0.02, true); } },
  paragon:  { ms: 1500, s: ['gongbig'], vol: 0.7, pitch: 0.02, extra: [{ s: ['timpani'], vol: 0.6, rate: 0.9 }],
              layer: (a) => { [523, 659, 784, 1047, 1319].forEach((f, i) => a.bell(f, 0.7, 0.04, 0.25 + i * 0.09, true)); },
              play: (a) => { a.bell(131, 2.2, 0.16, 0, true); [523, 659, 784, 1047, 1319].forEach((f, i) => a.bell(f, 0.7, 0.07, 0.2 + i * 0.09, true)); } },
  // ── player actions ──
  place:    { s: ['thud_3', 'thud_1'], vol: 0.55, pitch: 0.08, extra: [{ s: ['clang_3'], vol: 0.15, rate: 0.8, at: 0.02 }],
              play: (a) => { a.osc('sine', 190, 85, 0.14, 0.24); a.osc('triangle', 320, 640, 0.1, 0.12, 0.01); a.hiss('lowpass', 900, 300, 0.07, 0.12); } },
  upgrade:  { s: ['anvil'], vol: 0.38, pitch: 0.05, layer: (a) => { [523, 659, 784].forEach((f, i) => a.osc('triangle', f, f, 0.18, 0.05, 0.05 + i * 0.07)); },
              play: (a) => { [523, 659, 784].forEach((f, i) => { a.osc('triangle', f, f, 0.2, 0.11, i * 0.07); a.osc('square', f * 2, f * 2, 0.1, 0.022, i * 0.07); }); } },
  levelup:  { ms: 60, s: ['bell'], vol: 0.5, pitch: 0.02, layer: (a) => { [523, 659, 784, 1047].forEach((f, i) => a.bell(f, 0.34, 0.05, 0.08 + i * 0.065, i > 1)); },
              play: (a) => { [523, 659, 784, 1047].forEach((f, i) => a.bell(f, 0.34, 0.085, i * 0.065, i > 1)); a.osc('triangle', 262, 523, 0.3, 0.09); a.hiss('highpass', 5000, 9000, 0.35, 0.03, 0.2, 0.08); } },
  sell:     { s: ['cash'], vol: 0.5, pitch: 0.06, play: (a) => { a.osc('square', 720, 300, 0.15, 0.05); a.bell(1318, 0.12, 0.05, 0.02, false); } },
  click:    { ms: 25, s: ['click_1', 'click_2'], vol: 0.35, pitch: 0.05, play: (a) => { a.osc('square', 1250, 900, 0.03, 0.035); } },
  ability:  { s: ['spell_1'], vol: 0.55, pitch: 0.05, layer: (a) => { a.osc('sawtooth', 200, 1400, 0.4, 0.04, 0, 0.02, true); },
              play: (a) => { a.osc('sawtooth', 200, 1400, 0.4, 0.09, 0, 0.02, true); a.osc('sine', 100, 700, 0.4, 0.1); a.hiss('bandpass', 600, 2600, 0.5, 0.14, 0, 0.05, 1.2); } },
  coin:     { ms: 60, s: ['coin_1', 'coin_2'], vol: 0.4, pitch: 0.08, play: (a) => { a.osc('square', 1318, 1318, 0.06, 0.045); a.osc('square', 1760, 1760, 0.11, 0.045, 0.06); } },
  cash:     { ms: 120, s: ['cash'], vol: 0.45, pitch: 0.06, play: (a) => { a.osc('square', 1318, 1318, 0.06, 0.045); a.osc('square', 1760, 1760, 0.11, 0.045, 0.06); } },
  reward:   { ms: 80, s: ['coinpour'], vol: 0.4, pitch: 0.04, layer: (a, r) => { a.bell(1319 * (1 + (r - 0.5) * 0.02) * 1.498, 0.42, 0.04, 0.07, true); },
              play: (a, r) => { const f = 1319 * (1 + (r - 0.5) * 0.02); a.bell(f, 0.16, 0.075, 0, false); a.bell(f * 1.498, 0.42, 0.085, 0.07, true); } },
  perfect:  { ms: 500, s: ['coinpour'], vol: 0.45, extra: [{ s: ['bell'], vol: 0.4, rate: 1.5, at: 0.05 }],
              layer: (a) => { [659, 784, 988, 1319, 1568].forEach((f, i) => a.bell(f, i === 4 ? 0.8 : 0.3, 0.05, i * 0.08, i > 2)); },
              play: (a) => { [659, 784, 988, 1319, 1568].forEach((f, i) => a.bell(f, i === 4 ? 0.8 : 0.3, 0.085, i * 0.08, i > 2)); a.osc('triangle', 330, 330, 0.7, 0.07, 0, 0.02); a.hiss('highpass', 6000, 10000, 0.6, 0.03, 0.3, 0.1); } },
  // ── Walk mode ──
  jump:     { ms: 120, s: ['woosh_soft'], vol: 0.3, pitch: 0.1, play: (a) => { a.hiss('bandpass', 600, 1600, 0.18, 0.06, 0, 0.03, 0.8); } },
  land:     { ms: 120, s: ['thud_1', 'thud_2'], vol: 0.45, pitch: 0.08, extra: [{ s: STEP, vol: 0.35 }], play: (a) => { a.osc('sine', 120, 50, 0.12, 0.2); a.hiss('lowpass', 900, 200, 0.1, 0.1); } },
  step:     { ms: 140, s: STEP, vol: 0.28, pitch: 0.08, vary: 0.25, play: (a, r) => { a.hiss('lowpass', 700 + r * 300, 250, 0.07, 0.06); } },
  // ── game flow ──
  wave:     { ms: 1500, s: ['horn'], vol: 0.6, pitch: 0.01, vary: 0.05, extra: [{ s: ['timpani'], vol: 0.45, pitch: 0.02 }],
              play: (a) => { a.osc('triangle', 440, 880, 0.2, 0.1); a.osc('sine', 220, 440, 0.24, 0.07); } },
  leak:     { ms: 600, s: ['siren'], vol: 0.35, pitch: 0.03, extra: [{ s: ['thud_2'], vol: 0.35 }],
              play: (a) => { a.osc('sawtooth', 220, 105, 0.3, 0.11); a.osc('sine', 110, 52, 0.3, 0.14); } },
  boss:     { ms: 1500, s: ['roar_1', 'roar_2'], vol: 0.9, rate: 0.85, pitch: 0.04, extra: [{ s: ['timpani'], vol: 0.7, rate: 0.85 }, { s: ['thump'], vol: 0.5, rate: 0.7, at: 0.05 }],
              play: (a) => { a.osc('sawtooth', 92, 44, 1.25, 0.22, 0, 0.08); a.osc('sawtooth', 138, 66, 1.1, 0.1, 0, 0.08); a.hiss('lowpass', 420, 120, 1.1, 0.3, 0, 0.1); } },
  bossdeath: { ms: 1000, s: ['roar_3'], vol: 0.85, rate: 0.7, pitch: 0.03, extra: [{ s: ['bigboom_1'], vol: 0.75, at: 0.12 }, { s: ['splat_2'], vol: 0.7, rate: 0.6, at: 0.1 }],
              play: (a) => { a.osc('sawtooth', 120, 30, 1.2, 0.2, 0, 0.05); a.hiss('lowpass', 1600, 80, 1.3, 0.35, 0.1); } },
  // win / lose play the recorded stinger when one is available (boss kill and final victory can arrive
  // together, hence the guard); otherwise — or with music switched off — a short synthesized cue.
  win:      { play: (a) => { if (a.canSting('victory')) { if (a.throttle('stinger', 6000)) a.stinger('victory'); return; } [523, 659, 784, 1046].forEach((f, i) => a.bell(f, 0.55, 0.13, i * 0.14, true)); } },
  lose:     { play: (a) => { if (a.canSting('defeat')) { if (a.throttle('stinger', 6000)) a.stinger('defeat'); return; } a.osc('sawtooth', 400, 80, 1.2, 0.13); a.osc('sine', 200, 40, 1.3, 0.16); } },
  quack:    { play: (a) => { a.osc('sawtooth', 900, 500, 0.12, 0.1); a.osc('sawtooth', 800, 450, 0.12, 0.1, 0.13); } },
};
// friendlier names for the same sounds, so callers can use the FX-event vocabulary of the contract
for (const [alias, name] of Object.entries({
  victory: 'win', defeat: 'lose', explosion: 'boom', shieldhit: 'shield', spawn: 'teleport', arc: 'zap', laser: 'flame', blackhole: 'void', slug: 'rail',
  implode: 'void', thwip: 'arrow', fireball: 'fire', ice: 'freeze', alarm: 'leak', horn: 'wave', ascend: 'paragon', ascension: 'paragon',
  metal: 'clang', impact: 'punch', squish: 'pop', roar: 'boss', footstep: 'step', water: 'splash', gong: 'sacrifice',
  paragonsig: 'shockwave', landHard: 'slam', climb: 'step',
})) SFX[alias] = { ...SFX[name], key: name };

/** Every name `audio.sfx()` understands (anything else is silently ignored). */
export const SFX_NAMES = Object.keys(SFX);

export const audio = new AudioEngine();
