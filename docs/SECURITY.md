# Slimefall TD — security design

How to report a problem: [SECURITY.md](../SECURITY.md). This document is the threat model and the list of
defences, with where each one lives. Last full audit: 2.2 (December 2026). The audit's findings and the change
requests that came out of it are in `docs/handoff/v22-security.md`.

## 1. What there is to protect

| Asset | Where it lives | What an attacker would want |
|---|---|---|
| The player's browser / device | — | run script in the game's origin (steal or wreck saves, phish), escape the Electron or Android sandbox |
| Progress (profile) | `localStorage['slimefall.profile']`, exported as a save code | wipe it, or brick the game so it no longer starts |
| Online games | WebRTC data channel between two players | crash or freeze the other player's game, grief their towers or wallet, impersonate them |
| The release pipeline | GitHub Actions, Android signing key (repo secrets) | ship a modified game to every player, steal the signing key |
| Player privacy | — | learn a player's IP address, track them |

There are no accounts, passwords, payments or servers. The game never loads code or data from the network at run
time (everything ships in `www/`).

## 2. Who the attacker is and how they reach the game

1. **A link.** Challenge links (`?challenge=<code>`), `?music=on|off`, and online-play invite links (`#join=<code>`).
   Anyone can send one. → §3, §4.
2. **A code the player pastes.** Save codes ("free gems save, paste this!"), challenge codes, invite/reply codes.
3. **localStorage contents.** Treated as hostile: whatever a save code puts there, the next launch reads.
4. **The other player in online play.** A modified client can send any bytes on the data channel. → §7.
5. **Another site on the same origin.** The web build is served from `jaigod.github.io/slimefall-td/`; every
   GitHub Pages site of the same account shares that origin. → §6 (residual risk).
6. **The supply chain.** npm packages (build tools only), third-party GitHub Actions, vendored three.js. → §5.

## 3. The web game (`www/`)

### No HTML from data
Every piece of text that can come from outside the code (player name, challenge name, leaderboard names, the
last-game summary, peer names and chat) is put in the page with `document.createTextNode` / `textContent` /
`setAttribute` through the `h()` helper in `www/src/ui/dom.js`. The few `innerHTML` writes in the code base
(`h(…, { html })` for icon SVGs and the world-map lines, the title wordmark, the Walk button) use compile-time
constants only. There is no `eval`, `new Function`, `document.write`, or `setTimeout(string)` in the game code.
Verified with payloads such as `<img src=x onerror=…>` in every string field of a save and a challenge link — they
render as text (audit scripts `p1-challenge.mjs`, `p2-save.mjs`).

### Content Security Policy (`www/index.html`, meta tag)
```
default-src 'self';
script-src 'self' 'sha256-<import map>' 'wasm-unsafe-eval';
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:;   media-src 'self' data: blob:;   connect-src 'self' data: blob:;
font-src 'self' data:;   worker-src 'self';   manifest-src 'self';
object-src 'none';   frame-src 'none';   base-uri 'self';   form-action 'none'
```
* Scripts: only the game's own files. The single inline script, the import map that maps `three` to the vendored
  copy, is allowed by its SHA-256 hash. **If you edit the import map, update the hash** — CI
  (`.github/scripts/check-csp.mjs`) fails and prints the right value. `'wasm-unsafe-eval'` lets the meshopt
  decoder compile WebAssembly for the compressed 3D models; it does not allow JavaScript `eval`.
* So even if a future bug put attacker HTML in the page, inline scripts, event-handler attributes and
  `javascript:` URLs would not run, and nothing could be loaded from or sent to another origin.
* `connect-src data: blob:` is for textures embedded in `.glb` files (GLTFLoader fetches them through blob URLs);
  `media-src blob:` for the silent clip the audio engine generates to unlock playback on iOS.
* `style-src 'unsafe-inline'` is needed for style attributes (positions, colours). No data reaches CSS text.
* WebRTC is not governed by CSP. Online play exchanges its invite codes by hand, so no signalling server needs to be
  allowed; a future WebSocket signalling server would have to be added to `connect-src` explicitly.
* Limits of a meta-tag CSP (GitHub Pages cannot send headers): no `frame-ancestors` (clickjacking protection) and no
  violation reporting. The game has no one-click dangerous action, so framing is a low risk.
* Referrer policy `no-referrer`: outbound links (credits, GitHub) never carry the page URL (which can hold a
  challenge code).

The landing page (`site/index.html`) runs no script at all: `default-src 'none'; style-src 'unsafe-inline';
img-src 'self'`.

### Service worker (`www/sw.js`)
Scope is the game folder. Only `GET` requests are handled; only **same-origin, status-200** responses are cached at
run time (never opaque, error or redirected ones); ranged requests are only served from cache for the game's own
music; the offline fallback to `index.html` is only for page navigations, never for scripts or assets. The cache is
versioned (`slimefall-vX.Y.Z`) and old versions are dropped on activate.

## 4. Untrusted data the game parses

| Input | Parser | Defences |
|---|---|---|
| Challenge link / code | `util.decode` → `menus.challengeEditor` | Never auto-plays: it opens the editor, and Play builds a fresh config from the form fields — numbers clamped (`cash` 0–10 M, `lives` 1–10 000, waves 1–300, tier 0–5), map and difficulty from `<select>`s of known ids. Garbage → "Invalid challenge link". |
| Save code / localStorage | `save.migrate` | Missing blocks are filled from defaults. 2.2 adds (request S1): prototype-key stripping in JSON parsing, type and range checks for every field, size limit, safe import. |
| Checkpoint ("Continue", online resync) | `CheckpointSystem.restore` | 2.2 request S2: validates every field and id, falls back to a fresh game. |
| Online-play messages | `net/protocol.js` | §7. |

Lookups by id use maps without a prototype (request S3), so ids such as `constructor` or `__proto__` find nothing.

## 5. Build and release

* **GitHub Actions**: every action pinned to a full commit SHA (the tag is in a comment); Dependabot
  (`.github/dependabot.yml`) proposes updates weekly. `permissions:` are least privilege: CI and builds get
  `contents: read`; only the job that attaches files to a Release gets `contents: write`; Pages gets
  `pages: write` + `id-token: write`. No `pull_request_target`; checkouts don't keep the token
  (`persist-credentials: false`). Pull-request CI runs with a read-only token and no secrets.
* **Android signing key**: only the signing step sees the secrets; the keystore is written to the runner's temp
  folder with `umask 077`, passwords are passed through environment variables (never on a command line or in a
  log), and the keystore is deleted in an `always()` step. When a key is configured the published APK is the signed
  release build; the debuggable build is only a workflow artifact.
* **Dependencies**: the game itself has no npm runtime dependencies — three.js is vendored in `www/vendor/three`.
  npm packages are build tools (Capacitor CLI, Electron, electron-builder, glTF tools). The Android job installs them
  from the lock file with `--ignore-scripts`. `npm audit` findings in build-only tools are tracked in the handoff.
* **Licences** of third-party assets (music, three.js) are documented in `CREDITS.md` and `docs/ASSETS.md`.

## 6. Platforms

**Web (GitHub Pages).** HTTPS only. *Residual risk — shared origin:* `jaigod.github.io` is shared by every
GitHub Pages site of the account, and the browser isolates storage per origin, not per path. Script on any of those
pages can read and write the game's `localStorage` and service-worker caches. Every such site is the owner's own,
but a bug in any of them becomes a bug in this game. The fix is a custom domain for the game (GitHub Pages: repo
Settings → Pages → Custom domain), which gives it its own origin. Until then the service worker only touches caches
named `slimefall-*` (request S8) so the sites don't wipe each other's offline data.

**Desktop (Electron, `electron/main.cjs`).** The window loads only `app://game/…`, served from the packaged `www/`
folder. `contextIsolation`, `sandbox`, no Node in the page, no preload, `webSecurity` on, no remote content, no
auto-updater. 2.2 (request S5): the `app://` handler rejects anything outside `www/` (checked with
`path.relative`) and any host other than `game`; navigation away from the game is cancelled; only `https:` links
are opened, and only in the system browser; every permission except fullscreen, pointer lock and clipboard write is
denied. Electron must be kept on a supported major version (request S6: 31 → 45).

**Android / iOS (Capacitor).** The game is served from `https://localhost` inside the app (`androidScheme:
https`), with no remote `server.url`, no `allowNavigation`, no cleartext traffic and no mixed content. WebView
debugging is off in release builds. The only exported component is the launcher activity.

## 7. Online play (`www/src/net/`, design in `docs/MULTIPLAYER.md`)

Two players connect peer-to-peer over a WebRTC data channel (DTLS-encrypted). Invite and reply codes carry only the
ICE credentials, the DTLS fingerprint and the candidate addresses; the receiving side rebuilds the session
description from those checked fields, so a crafted code cannot inject anything else.

Every message from the other peer is hostile input:
* size-checked before parsing (16 KB per frame, 2 MB for a reassembled resync checkpoint, host → guest only);
  parsed with `JSON.parse`, never `eval`;
* validated against a strict schema: known type, exactly the expected keys (so `__proto__` is rejected), integer
  and number ranges, array lengths, string lengths and character sets;
* rate-limited per message type (token buckets); a peer that keeps sending invalid data is disconnected;
* commands are checked at the step they run, from the game state, identically on both machines: the tower must
  exist and belong to the sender, host-only commands (`$resync`, `$drop`) are refused from guests, and the host's
  permissions decide whether a guest may change the wave flow, the speed or use sandbox tools;
* names are NFKC-normalised with control, zero-width and bidi-override characters removed, limited to letters,
  digits and a few punctuation marks, 16 characters; chat is 120 characters; both are shown with `textContent`;
* the game state is hashed every half second; a mismatch triggers a resync from the host, and repeated desyncs end
  the session rather than let it drift.

Privacy: a direct connection reveals each player's IP address to the other (that is how peer-to-peer works), and
to find its public address the game asks a public STUN server (Google's or Cloudflare's), which sees it too — only
while online play is being set up. Invite and reply codes contain the address. Only play online with people you
trust with that, the same as any voice chat or P2P game.

## 8. Things deliberately not defended

* **Cheating in your own offline game.** Editing your own save (gems, levels) is your business; the sanitiser only
  makes sure a save cannot crash the game or reach the page as code.
* **Online cheating that only changes what both players can see.** Lockstep runs the same simulation on both
  machines and compares hashes; a modified client can still play "perfectly" (aim-bot style), which is a social
  problem between friends, not a security one.
* **Anyone with physical access to an unlocked device.**

## 9. Checklist for changes

* Text from a save, link, code or peer → `h()` children / `textContent`, never `innerHTML` or `html:`.
* A new inline `<script>` → don't; put it in a file. Editing the import map → update the CSP hash.
* A new kind of file loaded at run time from somewhere other than the game folder → it will be blocked by the CSP
  (that is the point); ship it in `www/` instead.
* Looking something up by an id from outside → `Object.hasOwn(MAP, id)` or a prototype-less map.
* Numbers from outside → `Number.isFinite` and a range clamp (JSON can encode `1e999`, which parses to `Infinity`).
* A new GitHub Action → pin it to a commit SHA, give the job the smallest `permissions:`.
* A new Electron feature → keep `contextIsolation` and `sandbox`, no `nodeIntegration`, no remote URLs.
