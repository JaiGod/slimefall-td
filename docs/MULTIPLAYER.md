# 🌐 Online multiplayer

Play **Sandbox with a friend over the internet**, each with your own towers, on the same map. The game is a static
site (GitHub Pages) with no server of ours, so the two browsers talk **directly** (WebRTC data channel) and the
"signalling" — getting the connection details from one browser to the other — is done by the players themselves
with an **invite code** and a **reply code** (or a link / QR code that carries them).

Code: `www/src/net/` (+ `www/css/net.css`). Tests: `/tmp/net/*.mjs` during development (see "Tests").

## How a game starts

```
 Host                                         Guest
 ────                                         ─────
 Sandbox → Play online → Host a game
 creates an RTCPeerConnection + offer,
 gathers ICE candidates (≤ 3.5 s)
 → invite code  "I…"  (≈110–200 chars)  ──►  opens the #join=… link (or scans the QR, or pastes the code)
                                              → reply code "R…"
 pastes the reply  ◄──────────────────────── sends it back (share sheet / copy)
 ── data channel opens ──────────────────────────────────────────────────────────
 hello {proto, version, content hash, name}  ⇄  hello                (versions must match exactly)
 picks the map, Start → start {cfg, perms}  ──►  builds the same Game
 both: Game(cfg, neutral profile) ── ready {hash of step 0} ◄── 
 ── lockstep runs ────────────────────────────────────────────────────────────────
```

* **Codes** (`codec.js`): a data-channel SDP only carries ICE credentials, the DTLS fingerprint, the DTLS role and
  the candidates. Those are packed into bytes (IPv4 4 bytes, IPv6 16, Chrome's mDNS UUID hostnames 16, priority 4,
  port 2…) with a CRC-8, base64url'd, and prefixed `I` (invite) or `R` (reply). The receiver rebuilds a canonical SDP
  from the checked fields only. Fallback for an SDP that does not fit the compact form: deflate-raw of the whole SDP
  (`i` / `r` prefix). Links: `…/play/#join=<code>` and `…/play/#reply=<code>`; the hash is removed from the address bar
  at once (codes are single-use). A reply link opened in another tab of the host's browser is forwarded to the host
  tab over `BroadcastChannel` and needs one tap on **Connect** (never automatic: any page of the same origin can post
  on that channel).
* **QR** (`qr.js`): our own encoder (ISO/IEC 18004 byte mode, versions 1–40, EC L/M/Q/H, mask selection by
  penalty). Verified by decoding generated codes with OpenCV at versions 4–39.
* **ICE**: public STUN only — `stun:stun.l.google.com:19302`, `stun:stun.cloudflare.com:3478`. No TURN.

## Lockstep (`lockstep.js`)

The simulation is deterministic (fixed 60 Hz step, seeded RNG, no `Math.random`/clock in game logic), so peers
exchange **commands, never state**.

* Every UI action already goes through `game.cmd(type, args)` (gameplay's dispatcher). Online, `game.cmdRouter` sends
  it to `net/integrate.js → route()`, which translates it to wire form, pre-checks it, and queues it in the lockstep
  with an **execution step** `s + delay` (delay ≈ RTT/2 + 2·jitter + 1 frame, clamped 50–400 ms, rises at once and
  falls slowly; in steps it scales with game speed). At that step every peer runs `game.exec(type, args)` — the same
  code a solo game runs.
* Input travels as contiguous **segments** per player: `in {p, a, b, c}` = "player p's commands for steps (a, b] are
  exactly c". Step n runs only when every active player's horizon ≥ n. Out-of-order segments wait for the gap,
  duplicates are ignored, overlapping resends contribute only what is new — so it is correct over the reliable
  WebRTC channel and over the lossy/reordering fake transport of the test.
* Within a step: commands in player order, then issue order. **Speed, pause and auto-start are commands**; the
  lockstep owns the shared clock and re-applies it every step, so a local UI that pokes `game.paused`/`speed`
  (pause menu, scouting sheet) cannot desync anything.
* Towers travel as **positions** `[x, y]` (exact doubles; JSON round-trips them exactly) because tower ids come from a
  page-wide counter and differ between two browsers. A new tower's `owner` is the issuing player.
* **Pacing**: the wall clock owes `dt × 60 × speed` steps; a peer that is ahead of the other (estimated from the step
  number in their messages + RTT) runs at 85 %, one behind at 120 %; a stall is not fast-forwarded by more than 0.1 s.
  Stalled > 1.5 s → "Waiting for <name>…".
* **Desync detection**: every 30 steps each peer hashes key sim fields (`hash.js`: exact float bits of time, wave,
  lives, cash, every tower's type/position/tiers/owner/target/cooldowns/damage/XP, every slime's type/distance/HP/
  shield, carrier counts; never ids or cosmetics) and sends `hash {s, h}`.
* **Resync**: on a mismatch the host sends `ckpt {id, cp}` (its `serialize()` + the shared clock, JSON-frozen) and
  puts the host-only command `$resync {id}` into its own input stream. At that step every peer (host included)
  rebuilds in place (`rebuild.js`: a fresh `Game` restores the checkpoint, its RNG is reseeded from (seed, step), its
  state is moved onto the live object that the HUD and renderer hold). Slimes on the field are cleared (a checkpoint
  has none) — the chat says so. More than 3 resyncs in a minute → "Your games keep drifting apart. Continuing alone."
* **Disconnect**: ICE `disconnected` (phone backgrounded, Wi-Fi hop) usually recovers by itself — the game just
  waits. A closed/failed channel opens a **60 s reconnect window**: the host can make a new invite, the guest answers
  it, the session nonce identifies the same partner, both send `rejoin {got}` and resend the input the other missed
  (honoured once per new connection). Otherwise "Continue alone" or the timeout drops the partner; their towers stay.
* **Tab hidden**: `requestAnimationFrame` stops, so the session drives the lockstep from a 100 ms timer and on every
  incoming message; the App's "pause when hidden" menu is suppressed online.
* **Leaving**: Leave / Quit sends `bye`; the other side continues alone.

## Message protocol (`protocol.js`)

JSON text frames, ≤ 16 KB each; larger messages (only `ckpt`, host → guest) are split into `part` frames and
reassembled with a 2 MB cap.

| type | fields | from |
|---|---|---|
| `hello` | `proto, ver, content, name, role, season, nonce` | both, on open |
| `start` | `cfg, you, players[], perms{waves,speed,pause,sandbox}, delay` | host |
| `ready` | `h` (hash of step 0) | guest |
| `in` | `p, a, b, s, c: [[step, type, args], …]` (≤ 32) | both |
| `hash` | `p, s, h` | both |
| `ckpt` | `id, cp` | host |
| `rejoin` | `got, s` | both, after a reconnect |
| `ping` / `pong` | `n, ts` | both, 1 Hz |
| `cur` | `p, x, y, sel, pl` (cursor, selected tower, tower being placed) | both, ≤ 10 Hz |
| `chat` | `p, text` (≤ 120 code points after cleaning) | both |
| `emote` | `p, e` (one of 8 ids) | both |
| `bye` | `why` | both |
| `part` | `id, i, n, d` | host (checkpoints) |

Commands (same names as `game.cmd`): `place, hero, upgrade, sell, target, ability, fuse, offer, ascend, power, wave,
next, auto, spawn, setWave, clear, cooldowns` + net's own `speed, pause, duck` and host-only `$resync, $drop`.

## Security model

Everything from the peer is hostile input.

* **Parsing**: size check before `JSON.parse` (never eval — the page's CSP forbids it anyway); exact-key schemas
  (`onlyKeys`, so `__proto__` and extra fields are rejected), integer/number ranges, string lengths and character sets,
  ids never a prototype member name (`constructor`, `__proto__`, …); unknown message or command types dropped.
* **Rate limits** per message type (token buckets, `LIMITS`); more than 20 invalid frames → disconnect.
* **Memory bounds**: no command or horizon more than 600 steps (10 s) ahead; ≤ 4,096 queued commands per player;
  hashes outside a window are not stored; resend history ~10 s. Violations → the peer is dropped. (The audit's
  proof — 460,800 far-future commands, +186 MB heap in a minute — now leaves the heap +2 MB and the queue at 4,096.)
* **Sender binding**: `in`, `hash`, `cur`, `chat`, `emote` must name the partner's player index; `ckpt` only from the
  host and only after `validCheckpoint`; `start` only during the guest's handshake; a `hello` with a different
  session nonce mid-game is refused.
* **Ownership**: at the execution step every peer checks (deterministically, so all agree) that tower commands target
  the issuer's own towers, host-only commands come from the host, and guests only drive waves / speed / pause /
  sandbox tools if the host allowed it (sandbox tools are **off** for guests by default). `spawn` is refused while
  3,000 slimes are queued.
* **Strings**: names NFKC-normalised, control / bidi-override / zero-width characters stripped, letters, digits and
  ` ._'-` only, ≤ 16; chat single-line, ≤ 120. Peer text is only ever written with `textContent` or canvas
  `fillText`.
* **Versions**: both must run the same protocol, `VERSION` and **content hash** (towers, slimes, heroes, maps,
  modifiers and the source of every `Game` method), or they are told to reload.
* **Codes** cannot inject SDP: the SDP is rebuilt from validated fields.
* **Privacy** (shown in the lobby): a direct connection reveals each player's IP address to the other and to the
  STUN servers; codes contain it.

## Limits

* **NAT**: STUN-only works on most home and mobile networks; symmetric NATs on both sides (some corporate, school and
  carrier-grade networks) fail to connect. The lobby says so after a failure. Fix: a TURN relay (below).
* **Players**: 2 (host + one guest). The engine, protocol and validation take player indices 0–3; 3–4 players need
  a host relay of `in`/`hash`/`cur` between guests (star topology) and per-guest perms in the lobby.
* **Mode**: Sandbox only (`validCfg`). Campaign/co-op online need per-player wallets in the UI (`game.walletOf`),
  rewards policy, and the hooks in the handoff (season in cfg, per-game id counter).
* **Resync** clears slimes on the field; a checkpoint is towers, wave and cash.
* **Latency**: actions show up one input delay later (≈ 60–150 ms on a good link, up to 400 ms).
* Mobile Safari may suspend a backgrounded tab completely; the 60 s window covers a short switch to a messaging app.

## Adding a signalling server later (room codes)

`transport.js` defines the seam `NetSignal` (`ManualSignal` is the shipped one):

```js
host:  await signal.publishOffer(code) ; const answer = await signal.waitAnswer()
guest: const offer = await signal.fetchOffer(roomOrCode) ; await signal.publishAnswer(code)
```

A tiny Cloudflare Worker + Durable Object (or any KV with a TTL) is enough: `POST /room` stores the offer under a
6-letter room code and returns it; `GET /room/:code` returns the offer; `POST /room/:code/answer` stores the answer;
the host long-polls or holds a WebSocket for the answer. Implement `HttpSignal` with those calls and pass it to
`NetSession` instead of `ManualSignal`; the lobby then shows a room code instead of the long codes. Add the worker's
origin to `connect-src` in `www/index.html`'s CSP. The same worker can relay trickle ICE for faster connects.
**TURN**: add `{ urls: 'turn:…', username, credential }` to `ICE_SERVERS` (short-lived credentials from the worker;
never ship a static TURN password in the client).

## Tests

* `node /tmp/net/lockstep.test.mjs [steps] [seed]` — two `Game`s through the lockstep over a fake transport with
  60 ± 45 ms latency (reordering), 2 % duplicates, random 250 ms lag spikes, a 3 s outage with rejoin/resend, one
  deliberately injected desync (must be detected and resynced), random command streams from both players through the
  real `fromGame` translation (place, upgrade, sell — including the other player's towers — target, ability, waves,
  spawns, speed, pause, powers, auto, ascend, setWave), forged messages that must not validate, and a peer poking the
  clock locally. Passes for 8 seeds × 8,000 steps with identical final hashes. `DEBUG=1` hashes every step and prints
  a field diff at the first mismatch.
* `node /tmp/net/flood.test.mjs` — the security audit's flood proof, prototype ids, spawn flood, default perms.
* `node /tmp/net/codec.test.mjs`, `qr.test.mjs` / `qr2.mjs` (+ OpenCV decode) — codes and QR.
* `node /tmp/net/browser.test.mjs [2d|3d-low] [w] [h]` — two Chrome pages (desktop host, touch-phone guest) connect over
  real WebRTC on localhost with the real lobby, play, chat, compare hashes, reconnect, continue alone, leave.
  Screenshots in `/tmp/net/shots-<w>x<h>/`.
