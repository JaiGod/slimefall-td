# Handoff — audio (v2.2)

Supersedes the file list and SFX notes in `docs/handoff/audio.md` (2.1). Nothing here has been listened to by a person.

## What changed
* **Music** (all Kevin MacLeod, incompetech.com, CC BY 4.0, attribution in `CREDITS.md` and `MUSIC_CREDITS`):
  menu `menu-lost-frontier.mp3` (Lost Frontier) · battle playlist `battle-the-descent.mp3` → `battle-death-and-axes.mp3`
  → `battle-volatile-reaction.mp3` (103 → 140 → 155 bpm) · boss `boss-unholy-knight.mp3`. Stingers unchanged
  (`victory.mp3`, `defeat.mp3`, RandomMind, CC0). The five old tracks were deleted. New file names on purpose, so no
  cache serves the old music. Music total 15.1 MB.
* **SFX**: 74 recorded CC0 one-shots in `www/assets/sfx/` (0.66 MB, mono MP3), decoded once into AudioBuffers after the
  first gesture; random pitch/level per play; per-name throttles and the voice cap as before; synth fallback per name
  until loaded / if a file fails. All old names work; new names below.
* **CC BY 4.0 obligation**: the five MacLeod credit lines must be shown to players somewhere (credits screen, store
  listing, README). `MUSIC_CREDITS[i].attribution` holds the exact line.

## New API in `www/src/audio.js`
* `audio.gameFrame(g)` — call once per frame **before the renderer empties `g.fx`**. Plays every fx event's sound
  (per-tower muzzle sounds, big-slime splats, boss death, sacrifice gong, paragon, Watcher summon/unsummon, black holes,
  crits, meteors, shields, teleports), keeps the Inferno/Sun-temple beam roar loop alive while any `t.beamTo` exists,
  and plays `gaze` once per new Watcher gaze beam (`g.beams[].kind === 'gaze'`).
* `audio.fx(ev)` — the same for one event. `audio.sampleState()` → `{ total, loaded, failed }`.
* Exports added: `SFX_CREDITS` (for a credits screen), `SAMPLE_KEYS`.

## Requests
* **walk (`www/src/main.js`)** — replace the body of `fxSounds(g)` with `audio.gameFrame(g);` (keep the call where it is,
  before `renderer.draw`). Today's mapping still works, but it misses the muzzle, death, summon, paragon and gaze sounds.
* **walk (`www/src/ui/explore.js` / walker)** — fire `audio.sfx('jump')` on take-off, `audio.sfx('land')` on touchdown
  (only after a real fall, e.g. > 0.25 s airborne) and `audio.sfx('step')` on each footfall while walking on the ground
  (the name is throttled to one per 140 ms, so calling it at every stride is fine).
* **gameplay (`ui/towerpanel.js`)** — Paragon ascension already gets its gong via the `paragon` fx event once
  `gameFrame` is used. Optional: `audio.sfx('cash')` on big cash gains, `audio.sfx('coin')` stays for small ones.
* **gameplay (`ui/menus.js`)** — the Settings credits section should list `MUSIC_CREDITS` (with `attribution`) and
  `SFX_CREDITS`.
* **integrator (`www/sw.js` / `scripts/check-release.mjs`)** — optional: precache `assets/sfx/*.mp3` (0.66 MB) in the
  shell or in `warmModels()`, so effects work offline even on a first offline launch (today they are cached the first
  time they are fetched, which happens right after the first tap). README / store listing: link `CREDITS.md`, which
  now carries CC BY attributions.

## Not done / uncertain
* Nobody has listened to any of it. Tracks were picked from incompetech's catalogue tags and measured tempo/loudness/
  brightness; SFX from pack names and measured spectra/envelopes. Please play a run with sound on and judge levels
  (music vs SFX, horn and siren loudness, the pop chatter).
* Not tested on real iOS/Android WebViews or Electron; headless Chrome only (default autoplay policy).
* No choir recording was found under CC0 with a verifiable page, so sacrifice/ascension use a real gong (VCSL), with
  the summon using the same gong reversed as a swell.
