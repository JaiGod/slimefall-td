# Handoff — audio

## What changed
`www/src/audio.js` was rewritten. The generative sequencer is gone; music is now seven real CC0 tracks
streamed through `<audio>` elements (two alternating channels + one stinger channel), routed through the
WebAudio graph where possible (needed for volume/fades on iOS) with automatic fallback to plain element
volume. SFX remain synthesized, with new hooks. The public API is unchanged, so no other file *needs* to change.

Exports: `audio`, `AudioEngine`, `TRACKS`, `PLAYLISTS`, `MUSIC_CREDITS`, `SFX_NAMES`.
Extra methods: `audio.nowPlaying()` → `{ mood, role, title, author } | null`, `audio.stinger('victory'|'defeat')`.

Behaviour: menu ↔ battle ↔ boss crossfade (0.9–1.6 s); battle rotates battle1 → battle2 → battle3 → …, restarting
from battle1 on each new run; after a boss the battle track resumes where it stopped; `intensity` drives a
low-pass (3.6 kHz → open) and a volume swell in battle; `sfx('win')` / `sfx('lose')` play the recorded stinger over
ducked music (synth cue if music is off); everything pauses while the tab is hidden; a missing/broken file is skipped.

## New runtime files (for `www/sw.js`)
```
assets/music/menu.mp3      1.57 MB     assets/music/boss.mp3      2.74 MB
assets/music/battle1.mp3   1.60 MB     assets/music/victory.mp3   0.11 MB
assets/music/battle2.mp3   1.52 MB     assets/music/defeat.mp3    0.10 MB
assets/music/battle3.mp3   1.73 MB                         total  9.4 MB
```
No files in `assets/sfx/` (all SFX are synthesized). `CREDITS.md` (repo root) is new.

**Do not put the music in `SHELL`** (9.4 MB would block install). Cache on demand, and note two things in the
current fetch handler:

1. Media elements send `Range` requests. `cache.put()` rejects 206 responses, and Safari will not play media
   from a service worker that answers a Range request with a full 200. Simplest correct fix — let the browser
   handle ranged requests itself, add at the top of the fetch listener:
   `if (e.request.headers.has('range')) return;`
   (music then relies on the HTTP cache; to make it truly offline, fetch the whole file once with
   `cache.add('./assets/music/x.mp3')` after first play and answer Range requests by slicing the cached blob into a 206).
2. The offline fallback `.catch(() => caches.match('./index.html'))` hands HTML to a failed audio request. The
   player survives it (the track is marked failed and retried on the `online` event) but it is better to
   return the fallback only for `e.request.mode === 'navigate'`.

## Requests for other owners
* **progression-ui (`main.js`)** — optional: `endGame` could call `audio.sfx(won ? 'victory' : 'defeat')` (aliases of
  win/lose, same behaviour today). Fire `audio.sfx('reward')` on wave rewards, `audio.sfx('perfect')` on perfect
  waves, `audio.sfx('levelup')` on player level-up / mastery.
* **progression-ui (`ui/menus.js`)** — a Credits section in Settings can render `MUSIC_CREDITS` from `../audio.js`
  (`{ role, title, author, license, licenseUrl, source, attribution }`); `audio.nowPlaying()` gives a "♪ title — author" line.
* **sim-combat / enemies** — call through the existing hook, e.g. `this.hooks.sfx?.('crit')`. Suggested mapping to fx
  events: `hit` with `crit` → `crit`; `explosion` power ≥ 1 → `explosionBig` (else `boom`); `shockwave` → `shockwave`;
  `meteor` → `meteor` (then `explosionBig` on impact); Bastion shot → `rail`; Inferno beam → `flame` every tick it
  fires (throttled to one burst per 150 ms, bursts overlap into a roar); black hole open/collapse → `void`;
  `levelup` → `levelup`; `shieldhit` → `shield`; `shieldbreak` → `shieldbreak`; `teleport`/`spawn` → `teleport`.
* **integrator (`electron/main.cjs`)** — the `app://` handler ignores the `Range` header (`net.fetch(fileUrl)`), so
  seeking inside a track may not work in the desktop build; pass the request headers through
  (`net.fetch(url, { headers: req.headers })`) and test that battle music resumes after a boss. Not tested by me.
* **integrator (README / store listing)** — link `CREDITS.md`.

## SFX names (`audio.sfx(name)`; unknown names are ignored)
Existing: `pop shoot boom zap freeze place upgrade sell leak click ability boss coin win lose wave quack`
New: `crit explosionBig shockwave meteor rail flame void levelup reward perfect shield shieldbreak teleport`
Aliases: `victory`=win, `defeat`=lose, `explosion`=boom, `shieldhit`=shield, `spawn`=teleport, `arc`=zap,
`laser`=flame, `blackhole`=void, `slug`=rail
Throttles (ms): pop 32, shoot 55, zap 80, crit 70, shield 90, boom 90, rail 110, teleport 140, flame 150, freeze 150,
shockwave 170, leak 200, shieldbreak 200, explosionBig 240, void 240, meteor 300, perfect 500. `pop/shoot/zap/flame`
are dropped when more than 24 voices are sounding; hard cap 44 voices.

## Not done / uncertain
* Nothing was listened to by a human: tracks were chosen from their descriptions, tags and measured tempo /
  brightness / loudness. Please play each mood once and judge the fit (especially `battle1`, a festive piece).
* Not tested on real iOS/Android WebViews or Electron. The silent-graph watchdog and plain-volume fallback were
  exercised only in headless Chrome.
* Candidate left out because its OpenGameArt page could not be opened for verification:
  "Medieval: Battle" by RandomMind (https://opengameart.org/content/medieval-battle, listed as CC0 by several
  projects). If the owner confirms CC0 on that page it would slot in well as a mid-energy battle track.
