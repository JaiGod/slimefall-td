/**
 * audio.js — streamed soundtrack + synthesized sound effects.
 *
 *  • Music: real recorded tracks (see CREDITS.md / MUSIC_CREDITS), streamed with <audio> elements so a
 *    3-minute piece costs a few hundred KB of buffer instead of 60 MB of decoded PCM. Two elements take
 *    turns, which gives crossfades between moods (menu / battle / boss), a rotating battle playlist and
 *    seamless "loops" (a track crossfades into its own start). A third element plays stingers.
 *  • SFX: short synthesized one-shots (WebAudio oscillators + filtered noise) with per-sound throttling and
 *    a voice cap, so 1,000 slimes popping at once stay cheap and never clip.
 *
 * Nothing here is generated music. A track that is missing or fails to load is skipped; with no tracks at
 * all the game is simply silent apart from SFX.
 *
 * Public API (used by main.js, ui/*, and the sim through `hooks.sfx`):
 *   audio.unlock()  setMusic(on)  setSfx(on)  setVolumes(music, sfx)  setMood('menu'|'battle'|'boss', intensity 0..1)
 *   audio.sfx(name)  audio.stinger('victory'|'defeat')  audio.nowPlaying()  fields musicOn / sfxOn / musicVol / sfxVol
 * Unknown sfx names are ignored, so callers may fire hooks freely.
 */

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';
// dev pages (tools/*.html) live outside www/ and set window.__ASSET_BASE = '../www/assets/'
const BASE = (HAS_DOM && window.__ASSET_BASE) || 'assets/';

const CC0 = { license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' };
const BY3 = { license: 'CC BY 3.0', licenseUrl: 'https://creativecommons.org/licenses/by/3.0/' };
const BY4 = { license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
void BY3; void BY4; // kept for future CC-BY additions (give those an `attribution` string)

/**
 * Every shipped track, keyed by role. Only list files that really exist in assets/music/ — a listed but
 * missing file costs a failed request on first use (it is then skipped for the rest of the session).
 * CREDITS.md carries the same information with provenance; keep the two in step.
 */
export const TRACKS = {
  // `tail`: seconds before the end at which the next track starts (the length of the ring-out left in the file);
  // `lead`: fade-in when started from the top. Pieces with a written ending start crisply over the previous tail;
  // the two authored loops (no ending) get an even blend instead.
  menu:    { file: 'menu.mp3',    title: 'Medieval: The Old Tower Inn', author: 'RandomMind', ...CC0, source: 'https://opengameart.org/content/medieval-the-old-tower-inn', tail: 3.0, lead: 0.3 },
  battle1: { file: 'battle1.mp3', title: 'Medieval: Rejoicing', author: 'RandomMind', ...CC0, source: 'https://opengameart.org/content/medieval-rejoicing', tail: 2.8, lead: 0.3 },
  battle2: { file: 'battle2.mp3', title: 'Battle Theme A', author: 'cynicmusic (Alex Smith, The Cynic Project)', ...CC0, source: 'https://opengameart.org/content/battle-theme-a', tail: 2.7, lead: 0.3 },
  battle3: { file: 'battle3.mp3', title: 'Determined Pursuit (epic orchestra loop)', author: 'Emma_MA', ...CC0, source: 'https://opengameart.org/content/determined-pursuit-epic-orchestra-loop', tail: 3.0, lead: 2.2 },
  boss:    { file: 'boss.mp3',    title: 'Boss Battle Theme', author: 'Cleyton Kauffman', ...CC0, source: 'https://opengameart.org/content/boss-battle-theme', tail: 2.2, lead: 2.2,
             attribution: 'Music by Cleyton Kauffman - https://soundcloud.com/cleytonkauffman' },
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

const MUSIC_GAIN = 0.9;      // tracks are normalised to −16 LUFS; this sits them under the SFX at default volume
const MASTER = 0.8;
const XFADE = { menu: 1.6, battle: 1.4, boss: 0.9, off: 0.5 }; // mood-change crossfades, seconds
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const curve = (l) => Math.sin(l * Math.PI / 2); // equal-power fade: two complementary channels sum to constant loudness

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.musicOn = true; this.sfxOn = true;
    this.musicVol = 0.5; this.sfxVol = 0.6;
    this.mood = 'menu'; this.intensity = 0.2; this.targetIntensity = 0.2;
    this.last = {};            // sfx throttle timestamps
    this.voices = 0;           // live sfx voices (capped)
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
    if (this.ctx && this.ctx.state !== 'running' && !this.hidden) this.ctx.resume().catch(() => {});
    if (this.blocked || this.bless) { this.blocked = false; this.applyMood(); this.blessElements(); }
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
    window.addEventListener('online', () => { for (const k in TRACKS) TRACKS[k].failed = false; this.applyMood(); });
    this.hidden = document.hidden;
    this.tickAt = performance.now();
    this.timer = setInterval(() => this.tick(), 50);
    this.applyMood();
    this.blessElements();
  }

  buildElements() {
    const make = (stinger) => {
      const el = new Audio(); el.preload = 'auto'; el.loop = false;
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
    const go = () => { window.removeEventListener('pointerdown', go, true); window.removeEventListener('keydown', go, true); this.unlock(); };
    window.addEventListener('pointerdown', go, true); window.addEventListener('keydown', go, true);
  }

  // ───────────── settings ─────────────
  setMusic(on) { this.musicOn = on; if (!this.unlocked) return; if (on) this.applyMood(); else this.fadeOutAll(XFADE.off); }
  setSfx(on) { this.sfxOn = on; if (this.sfxBus) this.sfxBus.gain.setTargetAtTime(on ? this.sfxVol : 0, this.ctx.currentTime, 0.05); }
  setVolumes(m, s) { this.musicVol = m; this.sfxVol = s; this.setSfx(this.sfxOn); } // music volume is applied by tick()
  /** Called every frame by the game loop; cheap unless the mood actually changes. */
  setMood(mood, intensity) {
    if (intensity != null) this.targetIntensity = intensity;
    if (!PLAYLISTS[mood] || mood === this.mood) return;
    if (mood === 'battle' && this.mood === 'menu') { this.battleIdx = 0; this.fresh = true; } // a new run starts the playlist from the top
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
    TRACKS[key].failed = true;
    if (ch === this.active) { this.active = null; this.applyMood(); }
  }

  fadeOutAll(fade) { for (const ch of this.chans) { ch.target = 0; ch.fade = fade; } this.active = null; }

  setHidden(hidden) {
    if (hidden === this.hidden) return; this.hidden = hidden;
    if (hidden) {
      for (const ch of [...this.chans, this.sting]) { ch.wasPlaying = !ch.el.paused && !!ch.key; if (ch.wasPlaying) ch.el.pause(); }
      clearInterval(this.timer); this.timer = null;
      if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
    } else {
      if (this.ctx) this.ctx.resume().catch(() => {});
      for (const ch of this.chans) if (ch.wasPlaying && ch.target > 0 && this.musicOn) this.start(ch, ch.key, false);
      this.tickAt = performance.now(); if (!this.timer) this.timer = setInterval(() => this.tick(), 50);
      this.applyMood();
    }
  }

  /** 20 Hz housekeeping: fades, volume, intensity filter, playlist rotation, watchdog. */
  tick() {
    const now = performance.now(), dt = Math.min(0.25, (now - this.tickAt) / 1000); this.tickAt = now;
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
    if (this.graph && !this.watch.done && now - this.watch.at > 1000) this.watchdog(now);
  }

  /**
   * Some WebViews hand WebAudio a silent stream for media they consider cross-origin. If a track is
   * audibly playing by every other measure but the graph sees pure digital silence for several seconds,
   * rebuild the player on plain elements (the next tap re-arms them). Stops checking once sound is seen.
   */
  watchdog(now) {
    const w = this.watch, a = this.active; w.at = now;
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

  // ───────────── SFX synthesis ─────────────
  throttle(key, ms) { const now = performance.now(); if (this.last[key] && now - this.last[key] < ms) return false; this.last[key] = now; return true; }

  /** Pitched voice: frequency glides f0 → f1 over `dur`; `wet` also feeds the echo. */
  osc(type, f0, f1, dur, vol, at = 0, attack = 0.004, wet = false) {
    if (this.voices > 44) return;
    const c = this.ctx, s = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, s); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), s + dur);
    g.gain.setValueAtTime(0.0001, s); g.gain.linearRampToValueAtTime(vol, s + attack); g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
    o.connect(g); g.connect(this.sfxBus); if (wet) g.connect(this.echo);
    this.voices++; o.onended = () => { this.voices--; };
    o.start(s); o.stop(s + dur + 0.03);
  }

  /** Filtered noise burst: filter frequency sweeps f0 → f1. */
  hiss(ftype, f0, f1, dur, vol, at = 0, attack = 0.003, q = 0.8) {
    if (this.voices > 44) return;
    const c = this.ctx, s = c.currentTime + at, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noise; f.type = ftype; f.Q.value = q;
    f.frequency.setValueAtTime(f0, s); if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), s + dur);
    g.gain.setValueAtTime(0.0001, s); g.gain.linearRampToValueAtTime(vol, s + attack); g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
    src.connect(f); f.connect(g); g.connect(this.sfxBus);
    this.voices++; src.onended = () => { this.voices--; };
    src.start(s, Math.random() * 0.5); src.stop(s + dur + 0.03);
  }

  /** Bell-like note: fundamental plus a quieter inharmonic partial. */
  bell(f, dur, vol, at = 0, wet = true) { this.osc('sine', f, f, dur, vol, at, 0.003, wet); this.osc('sine', f * 2.76, f * 2.76, dur * 0.45, vol * 0.3, at, 0.002, false); }

  sfx(name) {
    if (!this.ctx || !this.sfxOn || this.hidden || this.ctx.state !== 'running') return;
    const def = Object.prototype.hasOwnProperty.call(SFX, name) ? SFX[name] : null;
    if (!def) return;                                   // unknown hook → ignore
    if (def.low && this.voices > 24) return;            // chatter (pops, shots) yields to the big sounds when busy
    if (def.ms && !this.throttle(def.key || name, def.ms)) return;
    def.play(this, Math.random());
  }
}

/**
 * The sound set. `ms` = minimum gap between plays, `low` = droppable when many voices are sounding.
 * Each recipe is a couple of layers at most: a pitched body, a noise transient, sometimes a sub thump.
 * `r` is a fresh random number for per-play pitch variation (identical repeats sound like a machine gun).
 */
const SFX = {
  // ── combat chatter ──
  pop:      { ms: 32, low: 1, play: (a, r) => { const f = 420 + r * 520; a.osc('sine', f, f * 0.32, 0.075, 0.12); a.hiss('highpass', 3000, 3000, 0.025, 0.035); } },
  shoot:    { ms: 55, low: 1, play: (a, r) => { a.osc('triangle', 980 + r * 240, 360, 0.055, 0.045); a.hiss('bandpass', 2600, 1200, 0.04, 0.03); } },
  zap:      { ms: 80, low: 1, play: (a, r) => { const f = 1300 + r * 900; a.osc('sawtooth', f, 190, 0.13, 0.05); a.osc('square', f * 1.5, 260, 0.07, 0.025); a.hiss('highpass', 5200, 2400, 0.09, 0.05); } },
  flame:    { ms: 150, low: 1, play: (a, r) => { a.hiss('bandpass', 520 + r * 260, 1500, 0.26, 0.085, 0, 0.06, 0.6); a.hiss('lowpass', 260, 180, 0.24, 0.06, 0, 0.05); } }, // slow attack + overlap: repeated calls blend into one roar
  crit:     { ms: 70, play: (a, r) => { const f = 1568 * (1 + r * 0.06); a.osc('square', f, f * 1.34, 0.06, 0.05); a.bell(f * 2, 0.22, 0.06, 0.015, false); a.hiss('highpass', 6500, 6500, 0.03, 0.05); } },
  freeze:   { ms: 150, play: (a, r) => { a.bell(2100 + r * 300, 0.32, 0.055, 0, true); a.osc('sine', 3300, 1500, 0.24, 0.03); a.hiss('highpass', 6000, 9000, 0.3, 0.05, 0, 0.02); } },
  // ── impacts ──
  boom:     { ms: 90, play: (a, r) => { a.osc('sine', 135 + r * 20, 38, 0.34, 0.32); a.hiss('lowpass', 1100, 140, 0.38, 0.34); } },
  explosionBig: { ms: 240, play: (a) => { a.osc('sine', 96, 26, 0.75, 0.42); a.osc('triangle', 180, 40, 0.3, 0.2); a.hiss('lowpass', 2200, 90, 0.95, 0.42); a.hiss('bandpass', 900, 300, 0.6, 0.12, 0.12, 0.05, 2.5); } },
  shockwave: { ms: 170, play: (a) => { a.hiss('bandpass', 240, 2600, 0.34, 0.2, 0, 0.05, 1.4); a.osc('sine', 78, 40, 0.4, 0.26, 0, 0.02); } },
  meteor:   { ms: 300, play: (a) => { a.osc('sine', 2100, 240, 0.55, 0.07, 0, 0.12); a.osc('sawtooth', 1050, 120, 0.55, 0.03, 0, 0.12); a.hiss('bandpass', 3000, 400, 0.6, 0.12, 0, 0.2, 1.2); } }, // the falling whistle; the impact is a separate explosionBig
  rail:     { ms: 110, play: (a, r) => { a.hiss('highpass', 3800, 3800, 0.035, 0.3); a.osc('sawtooth', 2600, 150, 0.17, 0.09); a.osc('sine', 3100 + r * 300, 2900, 0.4, 0.035, 0.01); a.osc('sine', 110, 50, 0.16, 0.2); } },
  void:     { ms: 240, play: (a) => { a.osc('sawtooth', 44, 92, 0.6, 0.12, 0, 0.42); a.osc('sine', 61, 31, 0.75, 0.26, 0, 0.3); a.hiss('bandpass', 2400, 160, 0.6, 0.12, 0, 0.45, 3); a.osc('sine', 880, 55, 0.22, 0.06, 0.55, 0.005, true); } }, // swells inwards, then snaps shut
  shield:   { ms: 90, play: (a, r) => { const f = 500 + r * 60; a.osc('sine', f, f * 0.84, 0.2, 0.1); a.osc('sine', f * 2.02, f * 1.9, 0.14, 0.05); a.hiss('bandpass', 2400, 2400, 0.04, 0.05, 0, 0.003, 4); } },
  shieldbreak: { ms: 200, play: (a) => { a.hiss('highpass', 4200, 7000, 0.3, 0.2); for (let i = 0; i < 4; i++) a.bell(2600 - i * 330, 0.2, 0.05, 0.03 + i * 0.045, i === 3); a.osc('sine', 300, 90, 0.2, 0.14); } },
  teleport: { ms: 140, play: (a) => { a.osc('sine', 320, 2500, 0.13, 0.08, 0, 0.01, true); a.osc('sine', 2400, 500, 0.16, 0.06, 0.13, 0.01, true); a.hiss('bandpass', 1000, 5000, 0.14, 0.05, 0, 0.02, 2); } },
  // ── player actions ──
  place:    { play: (a) => { a.osc('sine', 190, 85, 0.14, 0.24); a.osc('triangle', 320, 640, 0.1, 0.12, 0.01); a.hiss('lowpass', 900, 300, 0.07, 0.12); } },
  upgrade:  { play: (a) => { [523, 659, 784].forEach((f, i) => { a.osc('triangle', f, f, 0.2, 0.11, i * 0.07); a.osc('square', f * 2, f * 2, 0.1, 0.022, i * 0.07); }); } },
  levelup:  { ms: 60, play: (a) => { [523, 659, 784, 1047].forEach((f, i) => a.bell(f, 0.34, 0.085, i * 0.065, i > 1)); a.osc('triangle', 262, 523, 0.3, 0.09); a.hiss('highpass', 5000, 9000, 0.35, 0.03, 0.2, 0.08); } },
  sell:     { play: (a) => { a.osc('square', 720, 300, 0.15, 0.05); a.bell(1318, 0.12, 0.05, 0.02, false); } },
  click:    { play: (a) => { a.osc('square', 1250, 900, 0.03, 0.035); } },
  ability:  { play: (a) => { a.osc('sawtooth', 200, 1400, 0.4, 0.09, 0, 0.02, true); a.osc('sine', 100, 700, 0.4, 0.1); a.hiss('bandpass', 600, 2600, 0.5, 0.14, 0, 0.05, 1.2); } },
  coin:     { ms: 60, play: (a) => { a.osc('square', 1318, 1318, 0.06, 0.045); a.osc('square', 1760, 1760, 0.11, 0.045, 0.06); } },
  reward:   { ms: 80, play: (a, r) => { const f = 1319 * (1 + (r - 0.5) * 0.02); a.bell(f, 0.16, 0.075, 0, false); a.bell(f * 1.498, 0.42, 0.085, 0.07, true); } },
  perfect:  { ms: 500, play: (a) => { [659, 784, 988, 1319, 1568].forEach((f, i) => a.bell(f, i === 4 ? 0.8 : 0.3, 0.085, i * 0.08, i > 2)); a.osc('triangle', 330, 330, 0.7, 0.07, 0, 0.02); a.hiss('highpass', 6000, 10000, 0.6, 0.03, 0.3, 0.1); } },
  // ── game flow ──
  wave:     { play: (a) => { a.osc('triangle', 440, 880, 0.2, 0.1); a.osc('sine', 220, 440, 0.24, 0.07); } },
  leak:     { ms: 200, play: (a) => { a.osc('sawtooth', 220, 105, 0.3, 0.11); a.osc('sine', 110, 52, 0.3, 0.14); } },
  boss:     { play: (a) => { a.osc('sawtooth', 92, 44, 1.25, 0.22, 0, 0.08); a.osc('sawtooth', 138, 66, 1.1, 0.1, 0, 0.08); a.hiss('lowpass', 420, 120, 1.1, 0.3, 0, 0.1); } },
  // win / lose play the recorded stinger when one is available (boss kill and final victory can arrive
  // together, hence the guard); otherwise — or with music switched off — a short synthesized cue.
  win:      { play: (a) => { if (a.canSting('victory')) { if (a.throttle('stinger', 6000)) a.stinger('victory'); return; } [523, 659, 784, 1046].forEach((f, i) => a.bell(f, 0.55, 0.13, i * 0.14, true)); } },
  lose:     { play: (a) => { if (a.canSting('defeat')) { if (a.throttle('stinger', 6000)) a.stinger('defeat'); return; } a.osc('sawtooth', 400, 80, 1.2, 0.13); a.osc('sine', 200, 40, 1.3, 0.16); } },
  quack:    { play: (a) => { a.osc('sawtooth', 900, 500, 0.12, 0.1); a.osc('sawtooth', 800, 450, 0.12, 0.1, 0.13); } },
};
// friendlier names for the same sounds, so callers can use the FX-event vocabulary of the contract
for (const [alias, name] of Object.entries({ victory: 'win', defeat: 'lose', explosion: 'boom', shieldhit: 'shield', spawn: 'teleport', arc: 'zap', laser: 'flame', blackhole: 'void', slug: 'rail' })) SFX[alias] = { ...SFX[name], key: name };

/** Every name `audio.sfx()` understands (anything else is silently ignored). */
export const SFX_NAMES = Object.keys(SFX);

export const audio = new AudioEngine();
