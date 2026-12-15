# Handoff — net (online multiplayer, 2.2)

Status: **done** (Sandbox, 2 players). Design, protocol, security model, limits: [docs/MULTIPLAYER.md](../MULTIPLAYER.md).

Files (all new, owned by net): `www/src/net/{protocol,codec,qr,transport,commands,hash,lockstep,rebuild,integrate,session,ui}.js`,
`www/css/net.css`, `docs/MULTIPLAYER.md`. Tests in `/tmp/net/`.

Online play attaches itself to the running App through `game.cmdRouter` (gameplay's seam) and *instance-level*
shadows that `detach()` removes (`net/integrate.js`), so **only three small hooks are required**. Everything in
"Optional" makes it cleaner or prettier.

## Required hooks (integrator)

1. **`www/index.html`** — load the stylesheet (after `game.css`):
   ```html
   <link rel="stylesheet" href="css/net.css">
   ```
2. **`www/src/ui/menus.js`** — the Sandbox map sheet (the modal whose primary button is "🧪 Start Sandbox", ~line 130):
   add a second button, shown only for `mode === 'sandbox'`:
   ```js
   mode === 'sandbox' ? { label: '🌐 Play online with a friend', onclick: () => { import('../net/ui.js').then((n) => n.openLobby(app, { mapId: m.id })); } } : null,
   ```
   (the `.filter(Boolean)` already on that array drops the null). Optionally the same `openLobby(app)` from the
   Sandbox mode tile.
3. **`www/src/main.js`** (walk owns it) — `App` constructor, after `this.show('title')`:
   ```js
   if (/^#(join|reply)=/.test(location.hash)) import('./net/ui.js').then((n) => n.handleHash(this));
   ```
4. Run `node scripts/check-release.mjs --fix` (new files under `src/net/` and `css/`).

## Optional — cleaner integration (each shadow in integrate.js steps aside when present)

| where | change | why |
|---|---|---|
| `main.js startGame(cfg, checkpoint, opts = {})` | `new Game(cfg, opts.simProfile \|\| p, …)` and `this.net = opts.net \|\| null` | saves `adoptFresh()` re-building the game from the neutral profile |
| `main.js loop` | `if (this.net) this.net.tick(dt); else g.tick(dt);` | today `game.tick` is shadowed |
| `main.js visibilitychange` | skip `pauseMenu()` when `this.net` | today `hud.pauseMenu` is shadowed |
| `hud.js cycleSpeed` / pause button | `this.game.cmd('speed', { v })`, `this.game.cmd('pause', { v })` and add `speed`, `pause` to gameplay's `CMD_TYPES`/`exec` | today `hud.cycleSpeed` is shadowed; net already routes `speed` / `pause` |
| `hud.js` quack egg | `g.cmd('duck')` instead of `g.spawnEnemy('duck', …)` (+ `duck` in `exec`) | today `game.spawnEnemy` is shadowed |
| `towerpanel.js` | when `app.net && (t.owner \|\| 0) !== app.net.me`: show "Built by <name>", hide upgrade/sell/ability/target controls | the router already refuses with a toast; this avoids offering them |
| `hud.js tryPlace` | treat a result with `pending: true` as success (it is already truthy) | no change needed, documented |

## Requests to other owners

* **gameplay**
  - `game.js`: honour `cfg.season` (`this.season = cfg.season !== undefined ? (SEASONS.find((s) => s.id === cfg.season) || null) : currentSeason()`).
    The season changes RNG use in the constructor (weather) and drops; two players on either side of a season change
    (or time zones around midnight on the 1st) would otherwise start desynced. The host sends its season in `cfg`.
  - `systems/common.js`: a **per-game** id counter (`game.nextId()`), so ids match across machines (net works without it
    by sending positions; ids would make future modes simpler and make `checkpoint/restore` ids stable).
  - `systems/commands.js sandboxSpawn` (security S10.4): `n = Math.min(n, Math.max(0, 3000 - this.queue.length)); if (!n) return false;`
    (net also refuses `spawn` above 3,000 queued, deterministically on both peers).
  - `asPlayer()`: consider `this.cfg.coop || this.cfg.net` for the owner/wallet (net sets `owner` itself today).
  - `serialize()` returns tower `tiers` arrays by reference — harmless for the Continue button, but it was a real
    resync bug for net (fixed on our side by JSON-freezing checkpoints). Worth a `tiers: [...t.tiers]`.
* **art** (renderers) — `hud.ui.peers` is set every frame online:
  `[{ p, name, color, x, y /* logical, or null */, sel /* [x, y] or null */, tower /* selected tower object or null */, placing /* tower id or null */ }]`.
  net already draws cursors, name tags and a dashed selection ring on its own overlay canvas (a ground-plane
  homography fitted from `renderer.pick`, so it works in 3D perspective and 2D). In-world drawing (a coloured ring on
  `tower`, a ghost of `placing` at `x, y`) would look better, especially in Walk mode. Colours: `#ff6b5b` host,
  `#4fb3ff` guest.
* **security/integrator** — CSP: nothing net does needs a change (no fetch; WebRTC and STUN are not governed by
  `connect-src`). A future signalling server's origin must be added to `connect-src`.

## Security audit S10 — applied

1. Future-step bound: no command / horizon > 600 steps ahead (`MAX_AHEAD`), ≤ 4,096 queued commands per player,
   far-future hashes ignored, violations → peer dropped. Regression: `/tmp/net/flood.test.mjs` (the audit's 460,800-command
   proof now: all 14,400 messages rejected, queue capped at 4,096, heap +2.2 MB instead of +186 MB).
2. `isId` refuses prototype member names (`constructor`, `__proto__`, `prototype`, `toString`, …).
4. Spawn flood: `spawn` refused while ≥ 3,000 slimes are queued; guests' sandbox tools **off by default** (host ticks
   "Use the sandbox spawner and tools" in the lobby).
5. `target.mode` bounded by `TARGET_MODES.length`.
7. Privacy line in the lobby next to the invite and the reply.
9. Reply links forwarded over `BroadcastChannel` fill the box and wait for a tap on **Connect**.
10. `rejoin` honoured once per new connection after a reconnect; resend history ~10 s; an older `got` → host resync.

## Verified
* Node lockstep test: 8 seeds × 8,000 steps, identical final hashes; only the injected desync fires and one resync
  fixes it; 3 s outage + rejoin; clock tampering; forged messages rejected.
* Real WebRTC (Playwright, two Chrome pages): 2D at desktop 1280×720 + phone 390×844→844×390 (touch), and `3d-low`
  at 844×390: connect via invite/reply, identical towers, 19–20/20 identical hash checkpoints, 0 desyncs, the guest's
  attempt to sell the host's tower refused on both machines, forged wire input ignored, chat injection inert,
  cursors both ways, hidden-tab driver, reconnect with new codes (hashes identical afterwards), continue alone, leave.
  Lobby fits 360×740 and 844×390 (sheet 382 px tall), no horizontal page scroll, controls ≥ 44 px.
