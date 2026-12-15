# Credits

## Music

All music in Slimefall TD is recorded/composed work by the artists below. None of it is generated.
The in-game copies of the same credits are exported by `www/src/audio.js` (`MUSIC_CREDITS`, `SFX_CREDITS`).

| File (`www/assets/music/`) | Plays | Title | Author | Licence | Source page |
|---|---|---|---|---|---|
| `menu-lost-frontier.mp3` | menus | Lost Frontier | Kevin MacLeod | CC BY 4.0 | <https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1300039> |
| `battle-the-descent.mp3` | battle playlist 1/3 | The Descent | Kevin MacLeod | CC BY 4.0 | <https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1200094> |
| `battle-death-and-axes.mp3` | battle playlist 2/3 | Death and Axes | Kevin MacLeod | CC BY 4.0 | <https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1700049> |
| `battle-volatile-reaction.mp3` | battle playlist 3/3 | Volatile Reaction | Kevin MacLeod | CC BY 4.0 | <https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400039> |
| `boss-unholy-knight.mp3` | boss fights | Unholy Knight | Kevin MacLeod | CC BY 4.0 | <https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1700052> |
| `victory.mp3` | boss defeated / victory | Medieval: Victory Theme (opening fanfare) | RandomMind | CC0 1.0 | <https://opengameart.org/content/medieval-victory-theme> |
| `defeat.mp3` | defeat | Medieval: Defeat Theme (opening phrase) | RandomMind | CC0 1.0 | <https://opengameart.org/content/medieval-defeat-theme> |

### Required attribution (CC BY 4.0)

"Lost Frontier" Kevin MacLeod (incompetech.com) Licensed under Creative Commons: By Attribution 4.0 License http://creativecommons.org/licenses/by/4.0/

"The Descent" Kevin MacLeod (incompetech.com) Licensed under Creative Commons: By Attribution 4.0 License http://creativecommons.org/licenses/by/4.0/

"Death and Axes" Kevin MacLeod (incompetech.com) Licensed under Creative Commons: By Attribution 4.0 License http://creativecommons.org/licenses/by/4.0/

"Volatile Reaction" Kevin MacLeod (incompetech.com) Licensed under Creative Commons: By Attribution 4.0 License http://creativecommons.org/licenses/by/4.0/

"Unholy Knight" Kevin MacLeod (incompetech.com) Licensed under Creative Commons: By Attribution 4.0 License http://creativecommons.org/licenses/by/4.0/

The two stingers are CC0 (no attribution required); RandomMind is credited anyway.

### Licence verification (15 December 2026)

* incompetech's FAQ (<https://incompetech.com/music/royalty-free/faq.html>) states the free licence is Creative Commons
  Attribution 4.0 and gives the credit form used above ("Title" Kevin MacLeod (incompetech.com) / Licensed under Creative
  Commons: By Attribution 4.0 / creativecommons.org/licenses/by/4.0/). The licences page
  (<https://incompetech.com/music/royalty-free/licenses/>) offers the free Creative Commons option with credit, or a paid
  licence without.
* Each track page (`index.html?isrc=…`) is drawn from incompetech's catalogue file
  <https://incompetech.com/music/royalty-free/pieces.json>; the record for each track was read there:

| Track | ISRC | Catalogue record (feel · instruments · bpm · length · description) |
|---|---|---|
| Lost Frontier | USUAN1300039 | Eerie, Mysterious, Somber, Suspenseful · violins, cellos, basses, choir, French horn, percussion · — · 4:25 · slow-moving, flautando violins as a bed |
| The Descent | USUAN1200094 | Action, Dark, Driving, Epic, Intense · French horns, trombones, tuba, violins, trumpet, percussion · 103 · 3:12 · a driving piece without an overpowering melody |
| Death and Axes | USUAN1700049 | Action, Driving, Dark · percussion, brass, woodwinds, strings, chimes · 140 · 2:48 · "Holy epic action." |
| Volatile Reaction | USUAN1400039 | Action, Aggressive, Dark, Intense · brass, woodwinds, strings, percussion · 155 · 2:45 · 7/4, blasting brass and pounding percussion |
| Unholy Knight | USUAN1700052 | Action, Bouncy, Mystical · organ, choir, strings, brass, woodwinds, percussion · 140 · 2:34 · dense orchestral writing; ends on woodwinds alone |

Chosen from those records and from measurement (tempo, loudness, loudness range, spectral brightness), not by ear:
the battle playlist climbs in tempo (103 → 140 → 155 bpm) and the boss track adds organ and choir to the full orchestra.
The stingers' verification is unchanged from 13–14 December 2026: their OpenGameArt pages list **CC0** as the only licence.

### Where the files were obtained

incompetech cannot be reached from the build environment, so each original incompetech MP3 was taken from a public
GitHub repository that bundles it unmodified, and matched to the catalogue by embedded tags (title, "Kevin MacLeod")
and length (to the second).

| Our file | Original file (bytes, SHA-256 prefix) | Obtained from |
|---|---|---|
| `menu-lost-frontier.mp3` | `Lost Frontier.mp3` (10,599,561; `aa26ceb895a6`) | `github.com/ashwinmahesh/CurseOfStrahd` `art/sourced/kevin_macleod/` (Git LFS) |
| `battle-the-descent.mp3` | `The Descent.mp3` (7,672,813; `f097d51700b9`) | `github.com/NathanCoit/4GP6Capstone` `UnityProject/Assets/Audio/BGMs/Forks (stern)/` (Git LFS) |
| `battle-death-and-axes.mp3` | `Death and Axes.mp3` (5,380,558; `b4b59a0942ca`) | `github.com/ashwinmahesh/CurseOfStrahd` `art/sourced/kevin_macleod/` (Git LFS) |
| `battle-volatile-reaction.mp3` | `Volatile Reaction.mp3` (5,293,585; `ced1148df201`; tag spells it "Volitile") | `github.com/ashwinmahesh/CurseOfStrahd` `art/sourced/kevin_macleod/` (Git LFS) |
| `boss-unholy-knight.mp3` | `Unholy Knight.mp3` (4,941,701; `f78d4a61bcbb`) | `github.com/ashwinmahesh/CurseOfStrahd` `art/sourced/kevin_macleod/` |
| `victory.mp3` | `victory.mp3` (519,985; `2d9efe57361c`) | `github.com/cypre5s/Pythontopia` `…/randommind/quest_complete_medieval_randommind.mp3` |
| `defeat.mp3` | `defeat.mp3` (726,746; `fe6124d13113`) | `github.com/cypre5s/Pythontopia` `…/randommind/bug_fail_defeat_randommind.mp3` |

### Modifications

Kevin MacLeod tracks: leading silence and the inaudible end of the ring-out trimmed, short fades, re-encoded to MP3
(128 kbps CBR, 44.1 kHz, stereo), loudness-matched to about −16 LUFS with one linear gain plus a −1 dBFS safety limiter
(no compression), original tags replaced by title / artist / licence. The music is otherwise unchanged.

| File | Cut from the original | Fades | Gain | Length | Size |
|---|---|---|---|---|---|
| `menu-lost-frontier.mp3` | 1.25 s – 264.0 s | 0.4 s in, 1.5 s out | +10.9 dB | 4:23 | 4.21 MB |
| `battle-the-descent.mp3` | 0.55 s – 189.5 s | 20 ms in, 1.0 s out | −2.2 dB | 3:09 | 3.02 MB |
| `battle-death-and-axes.mp3` | 0 – 166.4 s | 10 ms in, 0.6 s out | −6.6 dB | 2:46 | 2.66 MB |
| `battle-volatile-reaction.mp3` | 0 – 164.4 s | 10 ms in, 0.6 s out | −8.1 dB | 2:44 | 2.63 MB |
| `boss-unholy-knight.mp3` | 0 – 150.5 s | 10 ms in, 0.6 s out | −5.2 dB | 2:31 | 2.41 MB |
| `victory.mp3` | first 6.75 s only (the opening fanfare) | 5 ms in, 0.6 s out | −7.4 dB | 0:07 | 0.11 MB |
| `defeat.mp3` | first 6.5 s only (the opening phrase) | 5 ms in, 1.3 s out | −5.5 dB | 0:07 | 0.10 MB |

Total music payload: 15.1 MB (the previous soundtrack — RandomMind's "The Old Tower Inn" and "Rejoicing", cynicmusic's
"Battle Theme A", Emma_MA's "Determined Pursuit" and Cleyton Kauffman's "Boss Battle Theme" — was removed in 2.2).
In the game, tracks are crossfaded into one another, and battle music is played slightly quieter with the treble
rolled off between waves.

## Sound effects

The sound effects are **recordings** released under **CC0 1.0** (public domain dedication,
<https://creativecommons.org/publicdomain/zero/1.0/>). CC0 needs no attribution; every source is credited anyway.
A few sounds still have no recording and are synthesized at run time by `www/src/audio.js` (meteor whistle,
teleport, the duck's quack), and every recorded sound has a synthesized stand-in that plays until the files have
loaded or if one fails to load. Some recorded sounds get a small synthesized flourish layered on top (sparkle on
level-up/upgrade/perfect wave, a rail-gun whine, a crit "ting").

### Sources and licence verification (15 December 2026)

| Source | Author | Licence, and where it was read |
|---|---|---|
| 40 CC0 water/splash/slime SFX | rubberduck | OpenGameArt page <https://opengameart.org/content/40-cc0-water-splash-slime-sfx>: License(s) CC0 ("slime sounds partly recorded from real slime") |
| 80 CC0 RPG SFX | rubberduck | <https://opengameart.org/content/80-cc0-rpg-sfx>: CC0 |
| 80 CC0 creature SFX | rubberduck | <https://opengameart.org/content/80-cc0-creature-sfx>: CC0 (mostly voice, processed) |
| 75 CC0 breaking/falling/hit SFX | rubberduck | <https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx>: CC0 |
| 100 CC0 SFX | rubberduck | <https://opengameart.org/content/100-cc0-sfx> (node 85570): CC0, recorded on an Android device |
| 25 CC0 bang/firework SFX | rubberduck | <https://opengameart.org/node/92774>: CC0, recorded from fireworks |
| Impact Sounds, Sci-Fi Sounds, Interface Sounds, RPG Audio, Foley Sounds | Kenney (kenney.nl) | each pack's own `License.txt`: "License: (Creative Commons Zero, CC0)"; <https://kenney.nl/support>: "all game assets on the asset pages are public domain licensed (CC0)" |
| Warfork free soundpack, `cc0/` folder | Caine, Team Forbidden LLC | README of <https://github.com/TeamForbiddenLLC/warfork-free-soundpacks>: "cc0 — Creative Commons CC0 1.0 Universal (Public Domain) by Caine and MaxCarnage" (only the `cc0/` folder was used; the CC BY-SA folders were not) |
| VS Chamber Orchestra 2 Community Edition | Versilian Studios (Sam Gossner, Simon Dalzell) | `LICENSE` of <https://github.com/sgossner/VSCO-2-CE>: CC0 1.0 Universal |
| Versilian Community Sample Library | Versilian Studios (Sam Gossner) | `LICENSE` of <https://github.com/sgossner/VCSL>: CC0 1.0 Universal |

Where the files were obtained: the rubberduck and Kenney (except Foley) files from
`github.com/Robj1925/free-sfx-library` (`sounds/lavender-cc0-sounds/<pack>/…`, a CC0 collection that keeps the packs'
original file names; its own licence notes were cross-checked against the pages above); Kenney Foley "Woosh" from
`github.com/series-ai/jam-ready-assets` (`kenney-foley-sounds/audio/Audio/Woosh/`, with the pack's License.txt); the
Warfork, VSCO and VCSL files from the official repositories above. Kenney's own site could not be opened by the build
tools (robots), so the Kenney licence rests on the bundled License.txt files and kenney.nl/support.

### Files (`www/assets/sfx/`, 74 files, 0.66 MB)

Every file: mono, 44.1 kHz, MP3 80 kbps; cut and faded as listed; levelled so its loudest 50 ms sit at about −12 dBFS
RMS with peaks at or below −1 dBFS (the "gain" column). "reversed" = played backwards (an implosion from an explosion,
a swelling gong from a struck one).

| File | Source pack | Original file | Original SHA-256 prefix | Modifications |
|---|---|---|---|---|
| `pop_1.mp3` | rubberduck — 40 CC0 water/splash/slime SFX | `slime_04.ogg` | `56f914928bf8` | 0–0.26 s, -3.4 dB |
| `pop_2.mp3` | rubberduck — 40 CC0 water/splash/slime SFX | `slime_13.ogg` | `d6e64612d1b5` | 0–0.22 s, -3.0 dB |
| `pop_3.mp3` | rubberduck — 40 CC0 water/splash/slime SFX | `slime_16.ogg` | `9f50f3732420` | 0–0.24 s, -2.2 dB |
| `pop_4.mp3` | rubberduck — 40 CC0 water/splash/slime SFX | `slime_02.ogg` | `a4ba1530c081` | 0–0.24 s, -2.7 dB |
| `splat_1.mp3` | rubberduck — 40 CC0 water/splash/slime SFX | `slime_10.ogg` | `162ef7a48c30` | 0–0.5 s, -3.1 dB |
| `splat_2.mp3` | rubberduck — 80 CC0 RPG SFX | `creature_slime_02.ogg` | `8c26b6607675` | 0–0.62 s, -1.2 dB |
| `splat_3.mp3` | rubberduck — 40 CC0 water/splash/slime SFX | `slime_09.ogg` | `a3e04bf95587` | 0–0.65 s, -4.0 dB |
| `splash_1.mp3` | rubberduck — 40 CC0 water/splash/slime SFX | `splash_14.ogg` | `018984c8e034` | 0–0.56 s, -1.9 dB |
| `splash_2.mp3` | rubberduck — 40 CC0 water/splash/slime SFX | `splash_03.ogg` | `ae2cff9a4793` | 0–0.6 s, -3.1 dB |
| `splash_3.mp3` | rubberduck — 40 CC0 water/splash/slime SFX | `splash_02.ogg` | `eab0bb4bc013` | 0–0.7 s, -2.1 dB |
| `woosh_1.mp3` | Kenney — Foley Sounds (Woosh) | `woosh6.ogg` | `5efcb2b81dfa` | 0.05–0.3 s, -3.3 dB |
| `woosh_2.mp3` | Kenney — Foley Sounds (Woosh) | `woosh4.ogg` | `b850161c99a7` | 0.1–0.35 s, -3.7 dB |
| `woosh_3.mp3` | Kenney — Foley Sounds (Woosh) | `woosh1.ogg` | `bcdde3410691` | 0.05–0.35 s, -1.4 dB |
| `woosh_soft.mp3` | Kenney — Foley Sounds (Woosh) | `woosh5.ogg` | `585f8bc125b5` | 0.04–0.38 s, -2.0 dB |
| `woosh_long.mp3` | Kenney — Foley Sounds (Woosh) | `woosh7.ogg` | `f0a5cc4da701` | 0–0.9 s, -1.8 dB |
| `cannon_1.mp3` | rubberduck — 25 CC0 bang/firework SFX | `cannon_02.ogg` | `716392af61b2` | 0–1 s, -5.7 dB |
| `cannon_2.mp3` | rubberduck — 25 CC0 bang/firework SFX | `cannon_04.ogg` | `58714ef1d8c7` | 0–0.8 s, -4.2 dB |
| `mortar_1.mp3` | rubberduck — 25 CC0 bang/firework SFX | `bang_03.ogg` | `b823f53557ca` | 0–0.9 s, -4.1 dB |
| `boom_1.mp3` | rubberduck — 25 CC0 bang/firework SFX | `bang_01.ogg` | `5f4c32527a74` | 0–0.8 s, -4.1 dB |
| `boom_2.mp3` | Kenney — Sci-Fi Sounds | `explosionCrunch_000.ogg` | `4b597d658d0a` | 0–0.78 s, -2.4 dB |
| `boom_3.mp3` | rubberduck — 100 CC0 SFX | `explosion.ogg` | `f31e12359b96` | 0–0.56 s, -3.0 dB |
| `bigboom_1.mp3` | Caine / Team Forbidden — Warfork CC0 soundpack | `rocket_strong_explosion.ogg` | `3e993793ea88` | 0–1.8 s, -5.5 dB |
| `bigboom_2.mp3` | Kenney — Sci-Fi Sounds | `explosionCrunch_003.ogg` | `8c7197bb3a1c` | 0–1.55 s, -1.4 dB |
| `thump.mp3` | Kenney — Sci-Fi Sounds | `lowFrequency_explosion_001.ogg` | `cdda50600a49` | 0–1 s, -8.0 dB |
| `implode.mp3` | Kenney — Sci-Fi Sounds | `explosionCrunch_001.ogg` | `fdd04d6f0032` | reversed, 0–1.3 s, -2.5 dB |
| `zap_1.mp3` | Caine / Team Forbidden — Warfork CC0 soundpack | `electrobolt_strong.ogg` | `f7a6dca520c5` | 0–0.55 s, -5.3 dB |
| `zap_2.mp3` | Caine / Team Forbidden — Warfork CC0 soundpack | `electrobolt_hit.ogg` | `1d54030f5db3` | 0–0.088 s, +9.5 dB |
| `lightning.mp3` | Caine / Team Forbidden — Warfork CC0 soundpack | `electrobolt_strong.ogg` | `f7a6dca520c5` | 0–1.2 s, -5.3 dB |
| `fire_1.mp3` | rubberduck — 80 CC0 RPG SFX | `spell_fire_06.ogg` | `66fa753e8033` | 0–1 s, +7.6 dB |
| `fire_2.mp3` | rubberduck — 80 CC0 RPG SFX | `spell_fire_04.ogg` | `64d653cd0cc6` | 0–1 s, +11.2 dB |
| `fire_3.mp3` | rubberduck — 80 CC0 RPG SFX | `spell_fire_07.ogg` | `bb13cef9c0b0` | 0–0.65 s, +11.2 dB |
| `flameloop.mp3` | Kenney — Sci-Fi Sounds | `thrusterFire_000.ogg` | `0fdc474d93f2` | 1–4 s made seamless (0.5 s end→start crossfade), +3.5 dB |
| `ice_1.mp3` | rubberduck — 75 CC0 breaking/falling/hit SFX | `bfh1_glass_breaking_02.ogg` | `35dcb1dc6933` | 0–0.39 s, -0.7 dB |
| `ice_2.mp3` | rubberduck — 75 CC0 breaking/falling/hit SFX | `bfh1_glass_breaking_05.ogg` | `9e788240282b` | 0–0.44 s, -2.1 dB |
| `ice_3.mp3` | Kenney — Impact Sounds | `impactGlass_heavy_003.ogg` | `aed07b154f24` | 0–0.17 s, -2.6 dB |
| `shatter.mp3` | rubberduck — 75 CC0 breaking/falling/hit SFX | `bfh1_glass_breaking_04.ogg` | `b5038806325f` | 0–0.76 s, -2.1 dB |
| `clang_1.mp3` | Kenney — Impact Sounds | `impactMetal_heavy_001.ogg` | `83554049f81f` | 0–0.36 s, -2.9 dB |
| `clang_2.mp3` | Kenney — Impact Sounds | `impactMetal_heavy_003.ogg` | `b0f2ba4dabde` | 0–0.2 s, -3.0 dB |
| `clang_3.mp3` | Kenney — Impact Sounds | `impactMetal_heavy_000.ogg` | `e07045693e4a` | 0–0.16 s, -3.1 dB |
| `anvil.mp3` | Versilian Community Sample Library | `Anvil_Hit1_v3_rr1_Mid.wav` | `f832799b7cab` | 0–1.3 s, +9.1 dB |
| `punch_1.mp3` | Kenney — Impact Sounds | `impactPunch_heavy_001.ogg` | `f92f5cb6ba4f` | 0–0.4 s, -6.8 dB |
| `punch_2.mp3` | Kenney — Impact Sounds | `impactPunch_heavy_002.ogg` | `7993dd4c156b` | 0–0.4 s, -7.3 dB |
| `thud_1.mp3` | Kenney — Impact Sounds | `impactSoft_heavy_000.ogg` | `49e7ca88743f` | 0–0.4 s, -7.0 dB |
| `thud_2.mp3` | Kenney — Impact Sounds | `impactSoft_heavy_002.ogg` | `d130ae541951` | 0–0.4 s, -7.4 dB |
| `thud_3.mp3` | Kenney — Impact Sounds | `impactPlate_heavy_001.ogg` | `142fd6c77f13` | 0–0.35 s, -4.9 dB |
| `step_1.mp3` | Kenney — Impact Sounds | `footstep_grass_000.ogg` | `9d4949777740` | 0–0.28 s, +2.3 dB |
| `step_2.mp3` | Kenney — Impact Sounds | `footstep_grass_001.ogg` | `fb28781bd22b` | 0–0.28 s, +2.7 dB |
| `step_3.mp3` | Kenney — Impact Sounds | `footstep_grass_002.ogg` | `73a520139f5b` | 0–0.28 s, +1.6 dB |
| `step_4.mp3` | Kenney — Impact Sounds | `footstep_grass_003.ogg` | `0546e1d8ab2d` | 0–0.28 s, +2.2 dB |
| `slam.mp3` | Kenney — Impact Sounds | `impactMining_000.ogg` | `36b4ea107222` | 0–0.8 s, -6.1 dB |
| `roar_1.mp3` | rubberduck — 80 CC0 RPG SFX | `creature_roar_03.ogg` | `3571f6372012` | 0–1.16 s, -7.8 dB |
| `roar_2.mp3` | rubberduck — 80 CC0 creature SFX | `monster_07.ogg` | `5f7d40c4899f` | 0–1.13 s, -9.1 dB |
| `roar_3.mp3` | rubberduck — 80 CC0 creature SFX | `roar_02.ogg` | `ceb532ee0fe7` | 0–0.9 s, -5.6 dB |
| `coin_1.mp3` | rubberduck — 80 CC0 RPG SFX | `item_coins_01.ogg` | `4e701b281a4f` | 0–0.41 s, -4.4 dB |
| `coin_2.mp3` | rubberduck — 80 CC0 RPG SFX | `item_coins_03.ogg` | `cd89cae2221a` | 0–0.48 s, -2.5 dB |
| `cash.mp3` | Kenney — RPG Audio | `handleCoins.ogg` | `8a91f969e932` | 0–0.85 s, -4.2 dB |
| `coinpour.mp3` | rubberduck — 80 CC0 RPG SFX | `item_coins_04.ogg` | `122b633be3e6` | 0–1.5 s, -4.2 dB |
| `click_1.mp3` | Kenney — Interface Sounds | `click_001.ogg` | `ccfb7fa0cccd` | 0–0.1 s, +0.4 dB |
| `click_2.mp3` | Kenney — Interface Sounds | `select_001.ogg` | `aec0c31ea934` | 0–0.04 s, -2.9 dB |
| `bell.mp3` | Kenney — Impact Sounds | `impactBell_heavy_000.ogg` | `94b8bb5f2d43` | 0–1.48 s, -2.9 dB |
| `siren.mp3` | Versilian Community Sample Library | `Main_SirenWhistle-002.wav` | `884e9acc5e06` | 0–1.5 s, +23.1 dB |
| `gong.mp3` | Versilian Community Sample Library | `gong_f.wav` | `348226a7acee` | 0–3.8 s, +2.8 dB |
| `gongbig.mp3` | Versilian Community Sample Library | `gong_fff.wav` | `998b27e21ee1` | 0–4.5 s, +0.9 dB |
| `swell.mp3` | Versilian Community Sample Library | `gong_fff.wav` | `998b27e21ee1` | reversed, 0–2.4 s, +0.9 dB |
| `timpani.mp3` | Versilian Community Sample Library | `Timpani1_Hit_v4_rr1_Sum.wav` | `b51d81444425` | 0–2.2 s, +8.1 dB |
| `spell_1.mp3` | rubberduck — 80 CC0 RPG SFX | `spell_01.ogg` | `09821a53c418` | 0–0.63 s, -4.4 dB |
| `spell_2.mp3` | rubberduck — 80 CC0 RPG SFX | `spell_02.ogg` | `bf9c48b76921` | 0–0.55 s, -3.4 dB |
| `beam.mp3` | Kenney — Sci-Fi Sounds | `laserLarge_002.ogg` | `e5e0b6ccc4d5` | 0–0.74 s, -3.7 dB |
| `hum.mp3` | Kenney — Sci-Fi Sounds | `forceField_000.ogg` | `c2916f2a062c` | 0–0.95 s, -8.0 dB |
| `crack_1.mp3` | rubberduck — 25 CC0 bang/firework SFX | `shot_01.ogg` | `a846eefebbb0` | 0–0.46 s, -1.6 dB |
| `crack_2.mp3` | rubberduck — 100 CC0 SFX | `shot_01.ogg` | `f293bc079a18` | 0–0.45 s, -3.0 dB |
| `shot_1.mp3` | rubberduck — 25 CC0 bang/firework SFX | `shot_02.ogg` | `4b9b62ff7f43` | 0–0.37 s, -3.9 dB |
| `shot_2.mp3` | rubberduck — 25 CC0 bang/firework SFX | `shot_03.ogg` | `f3cfbf0af36a` | 0–0.26 s, +1.1 dB |
| `horn.mp3` | VS Chamber Orchestra 2 CE | `F Horn/sus/MOHorn_sus_D2_v4_1.wav` + `MOHorn_sus_A2_v3_1.wav` (+0.12 s) + `Tuba/sus/Tuba3_sus_D2_v3_rr1_Mid.wav`, mixed | — | first 2.6 s, 0.9 s fade-out, peak −1 dBFS |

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
