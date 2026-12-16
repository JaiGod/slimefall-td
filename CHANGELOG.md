# 📝 Changelog

## v2.2.2 🧹 Polish pass
### Fixed
- **Damage numbers no longer pile up.** Rapid hits on the same spot merge into one climbing number, and lone chips under 1 damage are not drawn, so a slime under fire shows "43" instead of an unreadable smear.
- **Tilted camera:** a better framing, distant hills painted along the horizon instead of blotchy land, distance fading toward the sky's colour instead of a green fog wall, and no more dark rock smears on gentle meadow slopes.
- **Online play:** your friend's cursor no longer hangs on screen while the connection is down.
- Removed dead code (unused imports and variables) found by a full static scan.

## v2.2.1 🔧 Updates that arrive whole
### Fixed
- **No music or sound for returning players.** The offline cache refilled itself through the browser's own HTTP cache, so after the 2.2 update it could store old 2.1 files under the new version. Those players kept running 2.1, which asked for music files that 2.2 had replaced, so nothing played and the settings looked broken. The service worker now always fetches a release fresh, loads code network-first (the cache is only the offline fallback), and the page reloads once when a new version takes over (mid-game it waits for the menu).

## v2.2.0 ✦ Paragons
Every tower can ascend, an eye opens over the road, the Sun God Temple gets a crimson partner, and the slimes answer.

### New
- **✦ Paragons for all 30 roster towers.** A tier-5 tower can ascend into its sixth form — a Grand Trebuchet Battery, a Thunderforge Colossus, a Sky Sovereign, a Citadel of Valor… — each with a signature attack that fires on its own (volleys, novas, lances, storms, tides, singularities, war machines, war cries). To ascend, pay cash, **sacrifice at least two other towers of the same type** (their spend, tiers and XP become power) and spend **6,000 XP points**. The result has a **degree from 1 to 100** that scales its damage, speed and pierce; a Paragon keeps earning degrees as it fights, and more sacrifices empower it. One of each type per player; persists through "Continue".
- **XP points**: every roster tower now earns XP — 1 per layer popped, 1 per 1% of a behemoth's health, +10 for every wave it fights — shown in the tower panel.
- **👁️ Watcher Spire** (Summoners): charges a rift, then summons the Watcher, a cosmic eye sentinel that hovers over the road for 8–14 s and burns the strongest slimes with gaze beams — the biggest burst in the game while it is out, nothing while the rift recharges. Prefers bosses and behemoths, hits flyers, sees Phase from Mk II, drains shields like energy. Mk V ability: Unblinking Vigil.
- **⛩️ Crimson Sanctum** (Siege): the Sun God Temple's red partner. Every temple in its aura burns hotter (+12% to +60% damage), takes more from each offering, and at Mk III+ is fed radiance every second of a wave; Mk V ability **Blood Moon** makes linked temples fire twice as fast with a sun strike on every beam. A temple takes its best sanctum in full and a second at 25%.
- **New slimes**: **Hollowmaw** (wave 41) drains summons — the Watcher, golems and war machines weaken near it; **Bulwark** (wave 52) caps every hit at 6% of its health, so snipers, nukes and the gaze are wasted on it.
- Achievements: Ascendant, Pantheon, Degree One Hundred. The Almanac shows each tower's Paragon.
- **Online-play ready simulation**: every player action is one serialisable command (`game.cmd`), ids are counted per game, a sandbox can be co-op with two wallets, and the Sandbox map sheet has *Play online with a friend*.

- **🌐 Online Sandbox with a friend**: two players over a direct WebRTC connection (no server), each with their own towers and wallet; invite by link, QR code or short code, reply code back; chat, emotes, partner cursor, shared pause, 60 s reconnect window. Strict networks may block it (no relay yet).
- **Walk mode**: jumping (short tap or full hold, coyote time, buffering), climbing onto tower bases, rocks and the gatehouse; Jump/Build touch buttons; full Xbox/PlayStation gamepad support; optional mouse lock; a Walk options panel.
- **Tilted camera** with a real sky (Settings → camera), a richer sky dome with clouds, sun and stars shared by Walk and the title screen, and an adaptive quality governor that lowers settings when the frame rate drops (phones start lower).
- **Art**: Watcher Spire and the Watcher, Crimson Sanctum with ley lines, level-6 Paragon forms for all 30 towers with an ascension effect, Hollowmaw and Bulwark models, reworked early levels for nine weaker towers.

### Security
- Strict Content Security Policy, checked in CI; Electron 45 with a hardened shell (no external protocol launching, no remote navigation, path traversal fixed); Android release publishes the signed build; GitHub Actions pinned to commits with least-privilege permissions; the service worker no longer deletes other sites' caches. Details in docs/SECURITY.md.

### Changed — balance
- Bloom and Thorn grow a little faster per wave (+1.3% / +1.5% HP per wave after wave 12, from 1.2% / 1.4%), Thorn bosses +4%, and every difficulty gets a late surge (+1% HP per wave after wave 55) to meet the Paragons and the Watcher. Measured with the competent bot (now able to ascend Paragons, build a Watcher Spire and a temple with a sanctum): Bloom 5/8 wins (2.1: 4/8), Thorn 2/8 wins, average wave 63 (2.1: 0/8, wave 54), Chaos unchanged (Paragons come too late there to matter). Details in docs/BALANCING.md.

### Fixed
- Selling, fusing or sacrificing a summoner left its minions marching (and later decremented a tower that no longer existed).
- Sun strikes could produce NaN damage when called below Mk V.
- A malformed login date locked the daily calendar for good; a relic roll with an empty rarity pool crashed.
- Saves and checkpoints from untrusted sources are validated (types, finite numbers, known ids, no prototype keys); id lookups have no prototype; `spend()` refuses non-finite amounts (security audit S1–S4, S9).

## v2.1.0 (unreleased) ⚖️ Fair fights
Balance measured instead of guessed (docs/BALANCING.md), a new siege tower, and a bug sweep.

### New
- **☀️ Sun God Temple**, a sixth siege tower: a stepped temple whose sun beam burns a line through the road (fire that even fire-immune slimes feel), with sun-fire on the road (Mk III), a solar Corona (Mk IV), sun strikes and the **Wrath of the Sun** ability (Mk V). **Offer towers on its altar**: pick them in the tower panel or by tapping them on the field, confirm, and they are consumed for good to raise its Radiance (up to double damage and beam speed). Fed, it is the second-strongest tower in the game; unfed it is merely good.
- **Balance tools**: `node scripts/audit.mjs` measures every tower at every build against six standard waves; `node scripts/simulate.mjs 8 normal --pro` plays with a competent-player bot.
- Settings → View: Top-down or Walk.
- The wave scouting sheet shows the coming boss's HP.

### Changed — balance
- **Slimes are tougher, and difficulty finally matters.** Difficulty HP now applies to every slime layer (before, Thorn and Chaos had the same layered slimes as Bloom), and HP grows a little every wave after 12, faster than the income that pays for towers. Bosses have their own HP setting per difficulty; the first Chrono Slime bursts into Crystals instead of three Gloop Titans.
- **Overpowered towers fixed at the root**: Bladewheel blades (and minions) no longer strip every layer of a slime in one pass; burn and poison no longer pass into child layers; a splash shot bursts once instead of once per point of pierce; support "+damage" can at most double a tower's own damage per hit; only the best Bank hive pays interest. Bladewheel and Quartz Golem can no longer hit flying slimes (as documented).
- Numbers: about 40 upgrades re-tuned from the audit (Bladewheel, Venom Bloom, Gravity Well, Ember Shrine, Arcane Orrery and the strongest tier-5 paths down; Tesla Totem, Hawk Sniper, Shadow Lantern, Railgun Bastion, Arcane Obliterator and Inferno Forge Mk IV–V up; Void Annihilator Mk V stays the strongest tower). Details in docs/BALANCING.md.

### Changed — interface
- The ability bar shows one button per kind of ability (with a ×N badge that fires the next ready one), so it stays a single row.
- The 3D view uses the whole play area instead of a letterboxed 16:9 box.

### Fixed
- Regenerating slimes lost their HP scaling, endless speed and the Hyper Slimes modifier when they regrew a layer.
- "Continue" forgot the leaks of the saved game (a later win could count as flawless) and dealt slimes to different roads; a checkpoint that names a removed hero, fusion or weather no longer crashes.
- Fusing two towers left their webs and mushrooms on the road.
- Co-op: Bank interest paid on player 1's wallet for player 2's hives.
- Challenge editor: an empty number field started the game with NaN cash or lives; "Max tier 0" allowed every tier.
- A damaged or hand-edited save with a missing settings, quests or records block no longer breaks the menus.

## v2.0.0 (2026-12-14) 🏰 The 3D overhaul
The whole game moves into a real 3D world. Saves from 1.0 carry over (profile schema 3 → 4).

### New
- **3D renderer** (three.js, vendored): terrain, scenery, lighting and weather for all 16 map themes; slimes by the thousand as instanced jelly drops with per-type accessories; a bespoke rig for each boss. Settings → Graphics switches between **3D**, **3D low detail** and **Classic 2D** (the original view) at any time, even mid-game.
- **Blender-built models for every tower, hero and fusion** (47 models) that visibly transform through **five visual levels**, plus 72 scenery props. Every model is a Python script; `bash tools/build-models.sh` rebuilds them all (docs/ASSETS.md).
- **Five siege towers** in a new 💥 Siege category, each with a single Mk I → Mk V track and a Mk V ability: ☄️ Arcane Obliterator (Meteor Storm), ⛈️ Tesla Nexus (Tempest), 🌋 Inferno Forge (Meltdown), 🏯 Railgun Bastion (Orbital Strike), 🌌 Void Annihilator (Singularity). 35 towers and 470 upgrades in all.
- **Seven specialist slimes**, each asking for a different answer: Dartling (wave 12), Wisp (17, flying), Aegis (23, shielded), Mossback (29, regenerating), Flicker (33, blinks), Gravecaller (37, summoner), Gasbag (47, flying behemoth). Each is announced with a tip on the wave it first appears, and the Almanac lists every slime's traits.
- **Combat you can read**: damage numbers, crits, hit flashes, shockwaves, element-specific explosions, muzzle flashes, death bursts, boss finishers, camera shake for the big moments.
- **Rewards and progression**: wave-clear bonus with a +25% perfect-wave bonus and a streak bonus (up to +50%), gem and XP drips on boss, elite and every tenth wave; a 7-day **daily login calendar**; **tower mastery** now makes that tower cheaper to build and upgrade (1% per rank); a **Statistics** page (lifetime totals, best waves, favourite towers, damage by tower for the last game); an end-of-game summary; 10 new achievements (45 in all).
- **In-game read-outs**: live damage per second, total damage, pops and share of kills on every tower; upgrade cards with before → after numbers; a damage meter; a wave card with a scouting report for the next wave.
- **A real soundtrack**: seven recorded, public-domain (CC0) tracks that crossfade between menu, battle and boss, with victory and defeat stingers. Composers are credited in Settings → Music credits and in CREDITS.md. Thirteen new synthesized sound effects.
- **A living title screen**: a real battle plays behind the menu.

### Changed
- Tower and hero level-ups, new towers and fusions get a visible flourish; expensive towers ask for a second tap before selling.
- `e.big` is now set for every behemoth and boss, so slow, stun and knockback resistance and "+% versus behemoths" work as designed.
- Tower damage statistics count health actually removed (overkill is not credited), so DPS compares fairly between a 150-damage slug and a 1-damage thorn.
- Burn and poison show one damage number per second per slime instead of invisible sub-1 ticks.
- Story cutscenes play in the Campaign (and Co-op) only; a Daily, Expedition or Challenge that visits a map first no longer uses up its chapter.
- The offline app now fetches all 3D models in the background after install and keeps each music track once it has played, so both work without a connection.
- The repository moved to <https://github.com/JaiGod/slimefall-td>; the game is played at <https://jaigod.github.io/slimefall-td/play/>. The Android application id is now `io.github.jaigod.slimefall`.

### Fixed
- A freshly placed hero had no stats and dealt no damage until its first level-up.
- Sending the next wave early forfeited the current wave's clear bonus, farm income, life regeneration and hero XP; the wave is now paid out first.
- Desktop build: the music did not play at all (the `app://` handler ignored byte ranges, and `<audio>` failed with a format error); it now plays and seeks. A missing file is answered with 404 instead of a rejected request.
- The sell confirmation was reset when the tower panel refreshed between the two taps.
- Dialogs were 2 px taller than a 390 px-high phone screen.
- An offline request for a script, model or track was answered with the app's HTML page.
- `npm run dev` served models and music without a media type and without byte ranges.

### For developers
- The simulation is split into ten system mixins (`www/src/game/systems/`); renderers share one interface (`game/renderer.js`) and read one-shot visual events from `game.fx` (docs/ARCHITECTURE.md).
- `npm test` now ends with a siege drill, a data check and a release check (`scripts/check-release.mjs`: offline list, versions, models, music, entry files). CI also builds the site bundle.
- Dev harness and headless screenshot tool: `tools/harness.html`, `tools/preview.html`, `tools/shot.mjs`.

## v1.0.0 (2026-10-22) 🎉
First release: 30 towers, 450 upgrades, 6 heroes, 22 maps, 3 bosses, Expeditions, Daily Challenge, Challenge Editor, Sandbox, local co-op, research, relics, crafting, quests, achievements, prestige, seasonal events, weather, procedural music, and PWA + Android + desktop builds.
