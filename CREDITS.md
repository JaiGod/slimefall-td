# Credits

## Music

All music in Slimefall TD is recorded/composed work by the artists below. None of it is generated.
Every track is published by its author on OpenGameArt.org under **CC0 1.0 Universal** (public domain
dedication, <https://creativecommons.org/publicdomain/zero/1.0/>). CC0 needs no attribution; we credit
everyone anyway, here and in `MUSIC_CREDITS` (exported by `www/src/audio.js` for an in-game credits screen).

| File (`www/assets/music/`) | Plays | Title | Author | Licence | Source page |
|---|---|---|---|---|---|
| `menu.mp3` | menus | Medieval: The Old Tower Inn | RandomMind | CC0 1.0 | <https://opengameart.org/content/medieval-the-old-tower-inn> |
| `battle1.mp3` | battle playlist 1/3 | Medieval: Rejoicing | RandomMind | CC0 1.0 | <https://opengameart.org/content/medieval-rejoicing> |
| `battle2.mp3` | battle playlist 2/3 | Battle Theme A | cynicmusic (Alex Smith, The Cynic Project) | CC0 1.0 | <https://opengameart.org/content/battle-theme-a> |
| `battle3.mp3` | battle playlist 3/3 | Determined Pursuit (epic orchestra loop) | Emma_MA | CC0 1.0 | <https://opengameart.org/content/determined-pursuit-epic-orchestra-loop> |
| `boss.mp3` | boss fights | Boss Battle Theme ("Battle RPG Theme") | Cleyton Kauffman | CC0 1.0 | <https://opengameart.org/content/boss-battle-theme> |
| `victory.mp3` | boss defeated / victory | Medieval: Victory Theme (opening fanfare) | RandomMind | CC0 1.0 | <https://opengameart.org/content/medieval-victory-theme> |
| `defeat.mp3` | defeat | Medieval: Defeat Theme (opening phrase) | RandomMind | CC0 1.0 | <https://opengameart.org/content/medieval-defeat-theme> |

Requested credit lines (not legally required under CC0, kept as the authors ask):

* Boss Battle Theme: "Music by Cleyton Kauffman - https://soundcloud.com/cleytonkauffman"
* Battle Theme A: cynicmusic.com / pixelsphere.org

### Licence verification (13–14 December 2026)

Each source page above was read and its "License(s)" field showed **CC0** as the only licence:

| Track | What the source page showed |
|---|---|
| The Old Tower Inn | License(s): CC0. "My CC0 track available in full and loop version, you can freely use for any purpose!" Files: `The_Old_Tower_Inn.mp3` (2.5 Mb), `Loop_The_Old_Tower_Inn.wav` |
| Rejoicing | License(s): CC0. "Credits are appreciated but not required!" Files: `Rejoicing.mp3` (4.1 Mb), `Loop_Rejoicing.wav` |
| Battle Theme A | License(s): CC0. Attribution instructions: "cynicmusic.com pixelsphere.org". File: `battleThemeA.mp3` (3.3 Mb). Page read at its alias <https://opengameart.org/node/20592> |
| Determined Pursuit | License(s): CC0. Notice: public domain since January 2017, no attribution needed. File: `determined_pursuit_loop.wav` (19.1 Mb) |
| Boss Battle Theme | License(s): CC0. Notice: "Music by Cleyton Kauffman - https://soundcloud.com/cleytonkauffman". Files: `CleytonRX - Battle RPG Theme.mp3` (6.9 Mb), a `.ogg` variation |
| Victory Theme | License(s): CC0. "Can be freely used for your projects. Credits are appreciated but not required!" Files: `victory.mp3` (520 Kb), `victory.wav` |
| Defeat Theme | License(s): CC0. "My CC0 track for medieval/fantasy defeat theme." Files: `defeat.mp3` (726.7 Kb), `defeat.wav` |

### Where the files were obtained

OpenGameArt could not be downloaded from directly in the build environment, so the original, unmodified
upload of each track was taken from a public GitHub repository that bundles it. Each file was matched to
its OpenGameArt listing by file name, size and embedded tags; where a second repository held the same
file the two were byte-identical.

| Our file | Original file (bytes, SHA-256 prefix) | Obtained from | Match |
|---|---|---|---|
| `menu.mp3` | `The_Old_Tower_Inn.mp3` (2,535,801; `3fe4070015b8`) | `github.com/jackfruitgames/ahirutochi` `assets/music/` | size = 2.5 Mb listing; tags "The Old Tower Inn" / RandomMynd; identical copy in `xtr3m3nerd/Kenney-Jam-2024` |
| `battle1.mp3` | `Rejoicing.mp3` (4,117,555; `00c08c2c7f1b`) | `github.com/cypre5s/Pythontopia` `assets/inbox/bgm_extra/randommind/classroom_announce_rejoicing_randommind.mp3` | size = 4.1 Mb listing; tags "Rejoicing" / RandomMind |
| `battle2.mp3` | `battleThemeA.mp3` (3,289,143; `6042399782e5`) | `github.com/jackfruitgames/ahirutochi` `assets/music/` | size = 3.3 Mb listing; tags "Battle Theme A redone" / The Cynic Project; identical copy in `clear-code-projects/UltimateGodotIntro2D` |
| `battle3.mp3` | `determined_pursuit_loop.wav` (19,052,830; `e4f3be098b50`) | `github.com/aleshg/SystemOverride` `music/` | size = 19.1 Mb listing; identical copy in `SoftwareDeveloper2002/Dark-Souls` |
| `boss.mp3` | `CleytonRX - Battle RPG Theme.mp3` (6,859,825; `207453cb5b49`) | `github.com/kddove85/Metroidvania-Game-Engine` `Assets/audio/` | file name and size = 6.9 Mb listing |
| `victory.mp3` | `victory.mp3` (519,985; `2d9efe57361c`) | `github.com/cypre5s/Pythontopia` `…/randommind/quest_complete_medieval_randommind.mp3` | size = 520 Kb listing |
| `defeat.mp3` | `defeat.mp3` (726,746; `fe6124d13113`) | `github.com/cypre5s/Pythontopia` `…/randommind/bug_fail_defeat_randommind.mp3` | size = 726.7 Kb listing; tags "Defeat Theme" / RandomMind |

### Modifications

All files: re-encoded to MP3 (128 kbps, 44.1 kHz, stereo), loudness-matched to about −16 LUFS with a
single linear gain (no compression; a safety limiter at −1 dBFS), original tags replaced by title / artist /
licence. The music itself is otherwise unchanged. Per file:

| File | Cut from the original | Fades | Gain | Length | Size |
|---|---|---|---|---|---|
| `menu.mp3` | 0.68 s – 98.60 s (silence before, and the inaudible end of the ring-out, removed) | 20 ms in, 0.6 s out | +1.4 dB | 1:38 | 1.57 MB |
| `battle1.mp3` | 0.48 s – 100.20 s (same) | 20 ms in, 0.6 s out | −3.9 dB | 1:40 | 1.60 MB |
| `battle2.mp3` | 0.15 s – 95.30 s (same) | 20 ms in, 0.5 s out | −5.7 dB | 1:35 | 1.52 MB |
| `battle3.mp3` | whole loop | 10 ms in | −3.2 dB | 1:48 | 1.73 MB |
| `boss.mp3` | whole loop | 10 ms in | −3.2 dB | 2:51 | 2.74 MB |
| `victory.mp3` | first 6.75 s only (the opening fanfare, up to the pause before the tune continues) | 5 ms in, 0.6 s out | −7.4 dB | 0:07 | 0.11 MB |
| `defeat.mp3` | first 6.5 s only (the opening phrase) | 5 ms in, 1.3 s out | −5.5 dB | 0:07 | 0.10 MB |

Total music payload: 9.4 MB. In the game, tracks are crossfaded into one another, and battle music is
played slightly quieter with the treble rolled off between waves.

## Sound effects

All sound effects are synthesized at run time by `www/src/audio.js` (WebAudio oscillators and filtered
noise). There are no sound-effect files, so nothing to license.

## Third-party code

Shipped with the game in `www/vendor/three/` (nothing is loaded from a network at run time):

| What | Author | Licence | Used for |
|---|---|---|---|
| [three.js](https://threejs.org) r170 — core, `GLTFLoader`, `EffectComposer` / `RenderPass` / `ShaderPass` / `UnrealBloomPass` / `OutputPass`, `RoomEnvironment`, `BufferGeometryUtils`, `SkeletonUtils` | three.js authors | MIT (`www/vendor/three/LICENSE`) | the 3D renderer |
| `meshopt_decoder.module.js`, from [meshoptimizer](https://github.com/zeux/meshoptimizer) | Arseny Kapoulkine | MIT | decoding the compressed models |

Development tools only (not shipped): Blender as a Python module (`bpy`, GPL) builds the models; glTF Transform and
meshoptimizer compress them; Playwright drives the screenshot tool; Capacitor and Electron wrap the game for
phones and desktops.

## Everything else

Game design, code, 3D models, maps, slimes, text and UI are original work for Slimefall TD, released under the
MIT licence (see `LICENSE`).
