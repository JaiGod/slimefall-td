# Handoff — security (2.2)

Status: **audit complete for the files present on 2026-12-15 ~01:00; online play re-reviewed as net files land.**
The security agent owns only `www/index.html`, `site/**`, `.github/**`, `docs/SECURITY.md`, `SECURITY.md`.
Everything below is a request for the file's owner / the integrator, with the exact change. Evidence scripts are in
`/tmp/security/` (`p1-challenge.mjs` … `p5-protoids.mjs`, `eapp/probe.cjs`); each finding says which one proves it.

Severity scale: **High** = remote attacker gets code execution or a persistent break with no user action beyond
opening a link; **Medium** = a crafted file/code/peer breaks the game persistently or a defence is missing that the
platform documents as required; **Low** = defence in depth, needs another bug first, or the attacker only hurts
themselves.

Already done in my own files (no action needed): strict CSP + referrer policy in `www/index.html` and
`site/index.html`; CI guard `.github/scripts/check-csp.mjs`; workflows pinned to commit SHAs with least-privilege
`permissions:`; Dependabot for actions; Android keystore cleanup; docs. See the end of this file for the list.

---------------------------------------------------------------------------------------------------------------------
## S1 (Medium) — a crafted save code / localStorage bricks the game on every launch  → **gameplay** (`save.js`, `ui/menus.js`)

Proof (`/tmp/security/p2-save.mjs`, `p3-raw.mjs`): `migrate()` only fills *missing* keys; it never checks types.
* `checkpoint: { cfg: { mapId: 'nope' } }` (or a checkpoint without `cfg`) → `menus.js` `title()` throws
  `Cannot read properties of undefined (reading 'name')` inside `new App()` → **black screen on every launch** until
  the player clears site data. Reached by pasting a "free gems" save code from the internet (Settings → Import).
* `stats: "x"` → `addStat` throws `Cannot create property 'pops' on string 'x'` at the end of every wave.
* `leaderboard: { "daily:x": 5 }` → Leaderboards page throws (`lb[b].map is not a function`).
* `rogue: { allowed: ['nope'], relics: ['nope'], curses: ['nope'], maps: ['nope'] }` → Expedition page throws.
* `gems: 1e999` (valid JSON, parses to `Infinity`) → infinite gems; `level: 1e999` → Infinity level. Strings are kept
  as strings (`gems: "100"` → `p.gems += 500` concatenates).
* An imported code with an own `"__proto__"` key: `Object.assign(p, importSave(code))` (menus.js Settings → Import)
  **replaces the profile object's prototype** (proved: `Object.getPrototypeOf(app.profile) !== Object.prototype`,
  inherited `isAdmin: true`). Not global pollution, but every `for…in` over the profile now walks attacker keys.
* A 2 MB name is accepted (the input's `maxlength` does not apply to imported values).

### Request S1a — `www/src/util.js`: a hardened JSON decoder
```js
// BEFORE
export function decode(str) {
  str = str.trim().replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return JSON.parse(decodeURIComponent(escape(atob(str))));
}
// AFTER
/** JSON.parse that drops prototype-chain keys (a crafted save/challenge/peer message cannot reach __proto__). */
export const safeParse = (text) => JSON.parse(text, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
export const MAX_CODE = 4 * 1024 * 1024;   // a real save code is 2–60 KB; refuse anything absurd before decoding
export function decode(str) {
  if (typeof str !== 'string' || str.length > MAX_CODE) throw new Error('code too long');
  str = str.trim().replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return safeParse(decodeURIComponent(escape(atob(str))));
}
```

### Request S1b — `www/src/save.js`: `loadProfile` uses `safeParse`, and `migrate` validates types
```js
// loadProfile — BEFORE
  try { const raw = localStorage.getItem(KEY); if (raw) return migrate(JSON.parse(raw)); } catch (e) { … }
// AFTER (import safeParse from './util.js')
  try { const raw = localStorage.getItem(KEY); if (raw) return migrate(safeParse(raw)); } catch (e) { … }
```
In `migrate(p)`, first line, and after the existing default-filling (append before `return p;`):
```js
export function migrate(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return defaultProfile();
  if (!Number.isInteger(p.schema) || p.schema < 1 || p.schema > SCHEMA) p.schema = Number.isInteger(p.schema) && p.schema > SCHEMA ? SCHEMA : 1;
  while (p.schema < SCHEMA) p = MIGRATIONS[p.schema](p);
  … existing code …
  sanitize(p, d);
  return p;
}

const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v, lo, hi, def) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
/** Make a profile from an untrusted source safe for every page: right types, finite numbers, bounded strings. */
function sanitize(p, d) {
  for (const k of ['level', 'xp', 'prestige', 'gems', 'research', 'candy']) p[k] = finite(p[k], 0, 1e12, d[k]);
  p.level = Math.max(1, Math.floor(p.level));
  p.name = typeof p.name === 'string' ? p.name.slice(0, 16) : d.name;
  for (const k of ['hero', 'skin', 'trail']) if (typeof p[k] !== 'string' || p[k].length > 40) p[k] = d[k];
  for (const k of ['relics', 'equipped', 'heroes', 'skins', 'trails']) p[k] = p[k].filter((x) => typeof x === 'string' && x.length <= 40).slice(0, 500);
  // id → number maps (stats, mastery, research levels): plain object, finite numbers only
  for (const k of ['stats', 'mastery', 'researchLv']) { const o = plain(p[k]) ? p[k] : {}; for (const j of Object.keys(o)) if (typeof o[j] !== 'number' || !Number.isFinite(o[j])) delete o[j]; p[k] = o; }
  for (const k of ['medals', 'achievements', 'seen', 'towerStats', 'leaderboard']) if (!plain(p[k])) p[k] = {};
  for (const j of Object.keys(p.leaderboard)) { const l = p.leaderboard[j]; p.leaderboard[j] = Array.isArray(l) ? l.filter((e) => plain(e) && Number.isFinite(e.score)).slice(0, 10).map((e) => ({ score: e.score, name: String(e.name ?? '').slice(0, 16), at: Number.isFinite(e.at) ? e.at : 0 })) : []; }
  for (const k of ['resources', 'powers']) for (const j of Object.keys(p[k])) p[k][j] = finite(p[k][j], 0, 1e12, 0);
  for (const k of ['musicVol', 'sfxVol']) p.settings[k] = finite(p.settings[k], 0, 1, d.settings[k]);
  if (p.checkpoint != null && !(plain(p.checkpoint) && plain(p.checkpoint.cfg) && typeof p.checkpoint.cfg.mapId === 'string' && Array.isArray(p.checkpoint.towers))) p.checkpoint = null;
  if (p.rogue != null && !(plain(p.rogue) && ['allowed', 'relics', 'curses', 'maps'].every((k) => Array.isArray(p.rogue[k])))) p.rogue = null;
}
```
(Unknown *ids* inside valid shapes — a checkpoint map that does not exist, a relic id that is not in RELICS — are
handled where the data is used: S1c.)

### Request S1c — `www/src/ui/menus.js`: guards where ids from the profile are looked up
```js
// title(): BEFORE
        cp ? cta('Continue', `${MAP_MAP[cp.cfg.mapId].name} · wave ${cp.wave}`, () => app.startGame(cp.cfg, cp)) : cta(...campaign),
// AFTER — and compute cp as:  const cp = p.checkpoint && MAP_MAP[p.checkpoint.cfg?.mapId] ? p.checkpoint : null;
        cp ? cta('Continue', `${MAP_MAP[cp.cfg.mapId].name} · wave ${cp.wave}`, () => app.startGame(cp.cfg, cp)) : cta(...campaign),
```
(the same `cp` guard in `mapDialog`, which also offers "Continue").
```js
// leaderboard(): BEFORE
      return h('div.board', h('h3', label), h('ol', lb[b].map((e) => …
// AFTER
      return h('div.board', h('h3', label), h('ol', (Array.isArray(lb[b]) ? lb[b] : []).map((e) => …
// expedition(): BEFORE   run.allowed.map((id) => TOWER_MAP[id].emoji)   RELICS.find(…).emoji   MODIFIERS.find(…).emoji   MAP_MAP[run.maps[run.stage]].name
// AFTER                  run.allowed.map((id) => TOWER_MAP[id]?.emoji ?? '❔')  RELICS.find(…)?.emoji ?? '❔'  MODIFIERS.find(…)?.emoji ?? '❔'  MAP_MAP[run.maps[run.stage]]?.name ?? '?'
//   and if MAP_MAP[run.maps[run.stage]] is missing, treat the run as corrupt:  p.rogue = null
// settings → Import: BEFORE
        try { Object.assign(p, importSave(ta.value)); …
// AFTER  (replace the profile's own keys instead of assigning through the setter chain)
        try { const np = importSave(ta.value); for (const k of Object.keys(p)) delete p[k]; for (const k of Object.keys(np)) p[k] = np[k]; …
```
Also `dailyDialog`: `MODIFIERS.find(…)` → `?.` (it is fed by our own daily config today, but cheap).

## S2 (Medium) — checkpoint restore trusts its input → **gameplay** (`game/systems/checkpoint.js`)
Proof (`p5-protoids.mjs`): `cp.towers = { … }` → `cp.towers is not iterable`; `tiers: 7` → spread throws;
`id: 'constructor'` passes `TOWER_MAP[d.id]` (see S3) and throws. The checkpoint comes from localStorage (save codes)
and, in online play, from the host (`ckpt`, `rebuild.js`). Request — at the top of `restore(cp)`:
```js
    const fin = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    if (!Array.isArray(cp?.towers)) throw new Error('bad checkpoint');
    this.wave = Math.max(0, Math.min(500, fin(cp.wave) | 0)); this.cash = fin(cp.cash); this.cash2 = fin(cp.cash2); this.lives = fin(cp.lives, 1);
```
and per tower: `if (!Object.hasOwn(TOWER_MAP, d.id) …` (hero/fusion: `Object.hasOwn(HERO_MAP, d.hero)`,
`Object.hasOwn(FUSION_MAP, d.fusion)`), `if (!Number.isFinite(d.x) || !Number.isFinite(d.y)) continue;`,
`tiers: Array.isArray(d.tiers) && d.tiers.length === 3 && d.tiers.every((n) => Number.isInteger(n) && n >= 0 && n <= 5) ? d.tiers : [0, 0, 0]`,
`target: Number.isInteger(d.target) && d.target >= 0 && d.target < TARGET_MODES.length ? d.target : 0`,
numbers through `fin()`. `main.js startGame(cfg, checkpoint)` should wrap `game.restore(checkpoint)` in try/catch →
on failure drop `profile.checkpoint`, toast "That saved game could not be restored", start fresh.

## S3 (Medium for online play) — prototype-chain ids reach the sim and turn a wallet into NaN → **gameplay** (`data/*.js` maps, `systems/economy.js`)
Proof (`p5-protoids.mjs`): `game.cmd('place', { id: 'constructor', x, y })` (also `__proto__`, `toString`,
`valueOf`, `hasOwnProperty`) — `TOWER_MAP['constructor']` is `Object`, truthy, so `placeTower` runs,
`towerCost` returns NaN, `spend(NaN)` passes (`wallet < NaN` is false) and **`cash` becomes NaN for the rest of the
game**, then `makeTower` throws. The net protocol's `isId` regex accepts these names, so a guest can do it to the
wallet it plays with; a crafted checkpoint can too. Requests:
1. `data/towers.js`, `data/heroes.js`, `data/maps.js` (and any other `*_MAP = Object.fromEntries(…)`):
   ```js
   // BEFORE
   export const TOWER_MAP = Object.fromEntries(TOWERS.map((t) => [t.id, t]));
   // AFTER — no prototype: TOWER_MAP['constructor'] is undefined
   export const TOWER_MAP = Object.assign(Object.create(null), Object.fromEntries(TOWERS.map((t) => [t.id, t])));
   ```
   (same for `HERO_MAP`, `MAP_MAP`, `FUSION_MAP` in systems/common.js, `PARAGONS`, `ENEMIES` if it is a literal
   object used as a lookup — or use `Object.hasOwn(MAP, id)` at each lookup that takes outside input.)
2. `systems/economy.js` `spend(n)`: `if (!Number.isFinite(n) || n < 0) return false;` as the first statement.

## S4 (Low) — `h()` has an `html` attribute that writes `innerHTML` → **gameplay** (`ui/dom.js`)
Audit result: **no data from outside the code reaches any HTML sink today.** All 5 `innerHTML` writes (`dom.js` via
`html:` — used by `hud.js` icons and the world-map SVG; `titlescene.js` ×3; `explore.js` ×1) take compile-time
constants or numbers. Every user/peer/profile string goes through `document.createTextNode` / `setAttribute` /
`textContent`. XSS payloads in the player name, challenge name, leaderboard names, last-game summary, hero/skin ids
and challenge modifier ids rendered as text (proved: `p1-challenge.mjs`, `p2-save.mjs` — no `img[src=x]` in the DOM,
no handler fired). Request (defence in depth, so a future `h('p', { html: someName })` cannot happen by accident):
rename the option to `trustedHtml` in `h()` and its two callers, with a comment "compile-time constants only". Also,
in `h()`, refuse dangerous URLs in attributes:
```js
    else if ((k === 'href' || k === 'src') && /^\s*(javascript|data|vbscript):/i.test(String(v))) continue;
```

## S5 (Medium; High on Windows once any script injection exists) — Electron shell → **walk** (`electron/main.cjs`)
Proof (`/tmp/security/eapp/probe.cjs`, run with the real Electron 31 under xvfb, loading a copy of `main.cjs`):
| test | today | with the patch below |
|---|---|---|
| `window.open('smb://attacker/share')` | **passed to `shell.openExternal`** (on Windows this opens a remote share: NTLM hash leak / launches files) | dropped; only `https:` opens |
| `location.href = 'https://…'` (top-level navigation) | **window navigates to the remote page** | cancelled, opened in the browser |
| `fetch('app://game/..%2Fwww-secret/secret.txt')` (sibling folder whose name starts with `www`) | **200, file served** (`startsWith(WWW)` prefix bug) | 403 |
| `fetch('app://game/%')` | handler throws (URIError) | 400 |
| `Notification.requestPermission()` | **granted** (no permission handler: Electron grants everything) | denied |
| `app://evil/…` | served the same files (host ignored) | 404 (and CSP blocks it anyway) |
| game boots with the CSP | — | yes (`booted with CSP`, no CSP errors) |
Already fine: `contextIsolation: true`, `sandbox: true`, `nodeIntegration` false (default), `webSecurity` true,
no preload, no remote content, no auto-updater, `..` and `%2e%2e%2f` traversal already rejected (403/404).

Patch (tested; full diff in `/tmp/security/electron-main.diff`, patched file `/tmp/security/eapp/electron/main.cjs`):
```js
const { app, BrowserWindow, protocol, net, shell, Menu, session } = require('electron');
…
/** Only https:// links leave the app, and only to the system browser (never file:, smb:, custom schemes: on Windows
 *  shell.openExternal hands those to the OS, which can run programs or leak credentials). */
function openExternalSafe(url) {
  let u; try { u = new URL(url); } catch { return; }
  if (u.protocol === 'https:' && !u.username && !u.password) shell.openExternal(u.href);
}
const isGameUrl = (url) => { try { const u = new URL(url); return u.protocol === 'app:' && u.host === 'game'; } catch { return false; } };
/** Deny every permission the game does not use (default Electron behaviour is to grant them all). */
const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write']);

function createWindow() {
  const win = new BrowserWindow({ …,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, webviewTag: false, navigateOnDragDrop: false, spellcheck: false },
  });
  win.loadURL('app://game/index.html');
  win.webContents.setWindowOpenHandler(({ url }) => { openExternalSafe(url); return { action: 'deny' }; });
  // the window only ever shows the game: any other navigation (a link without target=_blank, a redirect, script) is
  // cancelled, and a web link goes to the real browser instead
  const stay = (e, url) => { if (!isGameUrl(url)) { e.preventDefault(); openExternalSafe(url); } };
  win.webContents.on('will-navigate', stay);
  win.webContents.on('will-redirect', stay);
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  …
}

app.whenReady().then(() => {
  const allow = (wc, permission) => ALLOWED_PERMISSIONS.has(permission) && isGameUrl(wc?.getURL?.() || '');
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(allow(wc, permission)));
  session.defaultSession.setPermissionCheckHandler((wc, permission) => allow(wc, permission));
  protocol.handle('app', (req) => {
    const { host, pathname } = new URL(req.url);
    if (host !== 'game') return new Response('Not found', { status: 404 });
    let rel; try { rel = decodeURIComponent(pathname); } catch { return new Response('Bad request', { status: 400 }); }
    const file = path.resolve(WWW, '.' + path.sep + rel);
    // path.relative, not startsWith: '/x/www-other' starts with '/x/www' but is outside it
    const inside = path.relative(WWW, file);
    if (rel.includes('\0') || inside.startsWith('..') || path.isAbsolute(inside)) return new Response('Forbidden', { status: 403 });
    … (range + net.fetch unchanged)
```
If Walk mode uses the Gamepad API: it needs no permission. If online play ever needs the microphone, add `'media'`
deliberately.

## S6 (High for the desktop build) — Electron 31 is end-of-life → **integrator** (`package.json`), done in `.github/workflows/desktop.yml`
Electron 31 (Chromium 126) stopped receiving security fixes in early 2025. `npm audit` (2026-12-15) lists **45
Electron advisories** for `<45`, including "Custom protocol with `supportFetchAPI` but not `corsEnabled` allows
cross-origin reads" (`<39.8.10` — this app's `app://` scheme is exactly that), "Context isolation bypass via
Function.prototype.bind hijack" (`<39.8.9`), and several use-after-frees; plus every Chromium CVE since 126.
I changed the release workflow to build with `electron@45` / `electron-builder@26` (APIs used — `protocol.handle`,
`registerSchemesAsPrivileged`, `net.fetch`, `setWindowOpenHandler` — are unchanged since Electron 25).
**Request:** `package.json` devDependencies `"electron": "^45.7.0"`, `"electron-builder": "^26.18.0"`, then
`npm install` to refresh the lock, and run the desktop build once on a real machine (not testable headlessly here
beyond the probe above, which used the installed Electron 31).
`npm audit` also flags `tar`/`glob`/`rimraf` inside `@capacitor/cli@6` and `electron-builder@25` (build-time tools
only, never shipped to players: Low). `@capacitor/cli` fix is a major bump (8.x) — optional.

## S7 (Low) — Capacitor config: make the safe defaults explicit → **walk** (`capacitor.config.json`)
Audit: `androidScheme: https`, no `server.url`, no `allowNavigation`, no `cleartext` → good. Request (explicit, so a
later edit cannot silently weaken it):
```json
  "server": { "androidScheme": "https", "cleartext": false },
  "android": { "backgroundColor": "#0f1a14", "allowMixedContent": false, "webContentsDebuggingEnabled": false, "captureInput": false },
```
The CI-built APK attached to Releases was the **debug** build (debuggable, WebView remotely inspectable, signed with a
throw-away per-run key). I changed `android.yml`: when signing secrets exist the published
`Slimefall-TD-android.apk` is the signed release build; the debug APK is only a workflow artifact.

## S8 (Medium) — the service worker deletes other apps' caches; GitHub Pages origin is shared → **integrator** (`www/sw.js`)
`activate` deletes **every** cache whose name is not `CACHE`. The game is served from `jaigod.github.io/slimefall-td/`,
an origin shared with every other JaiGod GitHub Pages site, and CacheStorage is per-origin — so installing the game
wipes the other sites' offline caches (and any of them doing the same wipes ours). Request:
```js
// BEFORE
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
// AFTER
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('slimefall-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
```
Rest of the SW audit — fine: only `GET`; runtime caching only for same-origin `200` (`res.ok && status === 200 &&
same origin`) so opaque/error/redirected responses are never stored; ranged answers only for same-origin music;
offline fallback only for navigations; scope is the game folder. The shared origin itself is a residual risk (see
docs/SECURITY.md §6): any script on any `jaigod.github.io/*` page can read/write `localStorage['slimefall.profile']`
and the `slimefall-*` caches. Real fix = a custom domain for the game (GitHub Pages supports one per repo).

## S9 (Low) — CSP hash must follow the import map → **gameplay** (`scripts/check-release.mjs`), optional
`www/index.html` allows its inline import map by SHA-256. CI now runs `.github/scripts/check-csp.mjs`, which fails
with the correct hash if the import map changes. Optional: also run it from `npm test`
(`"test": "… && node scripts/check-release.mjs && node .github/scripts/check-csp.mjs"` — `package.json`, integrator).

## S10 — online play (net agent) → **net** (`www/src/net/*`, its UI)
Reviewed `protocol.js`, `commands.js`, `lockstep.js`, `codec.js`, `hash.js`, `rebuild.js` (session.js / UI not yet
present). The design is good: size check before `JSON.parse`, exact-key schemas (`onlyKeys` rejects `__proto__`),
numeric ranges, per-type token buckets, owner checks at execution time on every peer, host-only `$resync`/`$drop`,
SDP rebuilt from validated fields (no SDP-line injection), names NFKC-normalised and bidi/zero-width stripped, peer
text only via `textContent`. Findings:
1. **(Medium) unbounded future commands → memory exhaustion of the other peer.** `in` accepts `b` up to `a+100000`
   and `take()` stores every command with `c[0] > h`. Proof (`/tmp/security/p8-lockstep.mjs`, real `decodeMsg` +
   `Lockstep`): one minute of messages **within the rate limit** (240/s × 32 commands) → 14,400 messages accepted,
   **460,800 commands queued** for steps up to 1.44 × 10⁹, **+186 MB heap** (and each one is a 200-slime `spawn`).
   Request in `lockstep.js`:
   ```js
   const MAX_AHEAD = 60 * 10;          // steps: nobody legitimately schedules a command 10 s ahead
   // receiveInput(m): after the duplicate check
   if (m.b > this.s + MAX_AHEAD || m.c.some((c) => c[0] > this.s + MAX_AHEAD)) { this.onEvent('rejected', { p, why: 'ahead' }); return; }
   // and in addCmd for other players: cap queued commands per player (e.g. 4096) and treat overflow as a protocol violation
   ```
   Same for `receiveHash(p, s, h)`: ignore `s > this.s + MAX_AHEAD` (today future hash entries are never pruned).
2. **(Medium) `isId` lets `constructor` / `__proto__` / `toString` through** → S3 (NaN wallet). Besides the gameplay
   fix, tighten `ID_RE` to refuse them: `const isId = (v) => isStr(v, 40, ID_RE) && !/^(__proto__|constructor|prototype|toString|valueOf|hasOwnProperty)$/.test(v);`
3. **Sender binding — verified OK** (session.js, 01:00 version): `in`, `hash`, `cur`, `chat`, `emote` are only
   accepted when `m.p === this.partner`; `ckpt` only on the guest side and only after `validCheckpoint`; `start` only
   in the guest's handshake phase; `hello` from a different nonce while playing → `bye busy`. Good.
   Remaining gap: `validCheckpoint` accepts any `isId` tower id, so a hostile host can send `id: 'constructor'` and
   crash the guest's rebuild (→ S3 / item 2 fixes it). Low (the guest chose to join that host).
4. **(Medium — online play is sandbox-only, so this is reachable in every online game) sandbox spam**: `spawn`
   runs gameplay's `sandboxSpawn`: 200 slimes per command, 32 commands per message, 240 messages/s, `perms.sandbox`
   true by default → a guest can push ~1.5 M entries/s into the host's `game.queue`, and every command re-sorts the
   whole queue → the host's tab freezes. Requests: **gameplay** `systems/commands.js sandboxSpawn`:
   `n = Math.min(n, Math.max(0, 3000 - this.queue.length)); if (!n) return false;` and **net**: let the host choose
   `perms.sandbox` in the lobby (default off for guests).
5. **(Low)** `target.mode` is validated as 0–15 but `TARGET_MODES.length` is 4. Gameplay's `exec` rejects ≥ 4, so it
   is harmless while `exec` is used; if net's fallback `apply()` ever writes it directly, `pickTarget` gets
   `mode === undefined`. Bound it by `TARGET_MODES.length` in `protocol.js` too. (The earlier arg-name mismatch is
   fixed in the 00:55 version: net now uses gameplay's names.)
6. **(Low) inflate is checked after decompression** (`codec.js`): input ≤ 6000 chars bounds the output to ~4.6 MB,
   so it is not a real bomb; fine as is.
7. **Privacy (document in the UI)**: a WebRTC connection tells the other player your public IP address (srflx
   candidates), and `transport.js` asks Google's and Cloudflare's public STUN servers for it (they see the IP too,
   only when online play is used). Invite and reply codes contain it. Say so in one line next to "Copy invite" /
   "Send reply". Opening a `#join=` link only prepares a reply (nothing is sent until the player sends the reply
   back) — fine.
9. **(Low) reply links are auto-accepted through `BroadcastChannel('slimefall-net')`** (`ui.js listenReplies`):
   any page of the same origin can post `{ reply }` and the inviting host tab connects without a click. On
   `jaigod.github.io` every GitHub Pages site of the account is the same origin. The host still sees the guest's name
   in the lobby and must press Start, so the impact is a wrong guest in the lobby. Request: show "A reply arrived —
   Connect?" (one tap) instead of calling `acceptReply` directly.
10. **(Low) `rejoin` resend amplification**: `rejoin { got: -1 }` makes the peer resend its entire command
    `history` (unbounded) every time; the bucket allows 1/s (burst 4). Request: only honour `rejoin` while the link is
    in the "lost/reconnecting" state, and trim `history` to the last ~10 s of steps (`c[0] > this.s - 600`).
8. CSP: WebRTC is not governed by CSP and the invite codes need no signalling server, so `connect-src 'self'` stays.
   If a public STUN server is configured, nothing in the CSP needs to change; if a WebSocket signalling server is ever
   added, its `wss://` origin must be added to `connect-src` in `www/index.html` (security/integrator).

---------------------------------------------------------------------------------------------------------------------
## Done in my own files
* `www/index.html` — CSP meta (`default-src 'self'`; scripts: self + the import map's SHA-256 + `'wasm-unsafe-eval'`
  for the meshopt decoder; no `unsafe-inline`/`unsafe-eval` scripts; `object-src 'none'`, `frame-src 'none'`,
  `base-uri 'self'`, `form-action 'none'`; `connect-src 'self' data: blob:` for embedded GLB textures; `media-src` adds
  `blob:` for the generated silence clip), `referrer: no-referrer`. Verified (`/tmp/security/p4-csp.mjs`): title 3D
  scene renders, campaign → map → place a tower through the HUD → wave runs, music + silence blob load, 3D models
  decode (WASM), **0 CSP violations, 0 console errors**; Electron build boots under the same CSP. With the CSP an
  injected `<img onerror>`, `javascript:` link, inline `<script>`, `data:` script, and — from page code — `eval`,
  `new Function` and `setTimeout(string)` are all refused, and `fetch('https://…')` is blocked (`p6-cspblock.mjs`,
  `p7-eval.mjs`).
* `www/index.html` also links `css/net.css` (the net agent's new stylesheet was not loaded anywhere; a static
  `<link>` is the CSP-friendly way — please don't inject it from JS as well).
* `site/index.html` — CSP `default-src 'none'; style-src 'unsafe-inline'; img-src 'self'` (the page has no script),
  `referrer: strict-origin-when-cross-origin`.
* `.github/scripts/check-csp.mjs` — CI guard (policy strictness + inline script hashes + no inline handlers).
* `.github/workflows/*` — every action pinned to a full commit SHA (the same major versions as before, comment shows
  the tag); `permissions:` least privilege per workflow/job; Node 22; Android: lock-file install with
  `--ignore-scripts`, `@capacitor/assets` pinned, keystore written to `$RUNNER_TEMP` and shredded in an `always()` step,
  release APK published instead of the debug APK when signing secrets exist; desktop: Electron 45.
* `.github/dependabot.yml` — weekly updates for GitHub Actions (keeps SHA pins fresh) and npm.
* `docs/SECURITY.md`, `SECURITY.md`.
