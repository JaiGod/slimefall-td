/**
 * net/ui.js — the online-play interface: the Host / Join lobby (invite and reply codes, links, QR, copy / share /
 * paste), the in-game connection chip with chat, emotes, ping, shared pause and Leave, the "waiting" and
 * "connection lost" overlays, and the partner's cursor and selection drawn over the field.
 *
 * Entry points (wired by the integrator, docs/handoff/v22-net.md):
 *   openLobby(app, { mapId?, join? })   Sandbox → "Play online with a friend"
 *   handleHash(app)                     page opened with #join=<code> (invite link) or #reply=<code> (reply link)
 *
 * Peer data is only ever written with textContent / canvas fillText — never innerHTML. Touch first: every control
 * is at least 44 px, sheets fit 360 px wide portrait and 390 px tall landscape, safe-area insets respected.
 */
import { h, clear, modal, toast } from '../ui/dom.js';
import { CAMPAIGN, MAP_MAP } from '../data/maps.js';
import { TOWER_MAP } from '../data/towers.js';
import { NetSession, COLORS } from './session.js';
import { encodeQR, drawQR } from './qr.js';
import { extractCode } from './codec.js';
import { EMOTES, EMOTE_ICON, cleanName, MAX_CHAT } from './protocol.js';

const CHANNEL = 'slimefall-net';
const baseUrl = () => location.href.split('#')[0];
const linkFor = (kind, code) => `${baseUrl()}#${kind}=${code}`;
const canShare = () => typeof navigator.share === 'function';

// ───────────── small helpers ─────────────
async function copyText(text, btn) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    const ta = h('textarea', { readonly: true, style: { position: 'fixed', left: '-9999px', top: '0' } }); ta.value = text;
    document.body.append(ta); ta.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } ta.remove();
  }
  if (btn) { const old = btn.textContent; btn.textContent = ok ? 'Copied ✓' : 'Select and copy'; setTimeout(() => (btn.textContent = old), 1600); }
  return ok;
}
async function shareLink(url, text, btn) {
  try { await navigator.share({ title: 'Slimefall TD', text, url }); return true; }
  catch (e) { if (e?.name === 'AbortError') return false; return copyText(url, btn); }
}
async function pasteInto(ta) {
  try { const t = await navigator.clipboard.readText(); if (t) { ta.value = t; ta.dispatchEvent(new Event('input')); return true; } } catch { /* permission denied: let the player paste */ }
  ta.focus(); toast('Long-press (or Ctrl+V) in the box to paste'); return false;
}
const codeBox = (placeholder, readonly = false) => h('textarea.net-code', { rows: 3, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', placeholder, readonly, 'aria-label': placeholder });
const btn = (label, onclick, cls = '') => h('button.btn' + cls, { type: 'button', onclick }, label);

// ───────────── lobby ─────────────
/** Open the Host / Join sheet. Only one lobby (and one session) at a time. */
export function openLobby(app, opts = {}) {
  if (app.net && app.net.phase === 'playing') { toast('You are already in an online game.'); return null; }
  if (openLobby.current) openLobby.current.close();
  const L = new Lobby(app, opts);
  openLobby.current = L;
  return L;
}

class Lobby {
  constructor(app, opts) {
    this.app = app; this.opts = opts; this.session = null;
    const E = (this.el = {});
    E.status = h('p.net-status', { role: 'status', 'aria-live': 'polite' });
    E.name = h('input.net-name', { type: 'text', maxlength: 16, value: cleanName(app.profile?.name || '', ''), placeholder: 'Your name', 'aria-label': 'Your name', autocomplete: 'nickname' });
    E.choose = h('div.net-choose',
      h('p.net-lead', 'Build together on one sandbox map, each with your own towers. Peer to peer: no account, no server.'),
      h('label.net-field', h('span', 'Your name'), E.name),
      h('div.net-two', btn('🏠 Host a game', () => this.host(), '.primary.net-big'), btn('🔗 Join a game', () => this.join(), '.net-big')),
      h('p.net-fine', 'Works on most home and mobile networks. Some strict company or school networks block direct connections.'));
    E.body = h('div.net-lobby-body', E.choose, E.status);
    this.m = modal('🌐 Play online with a friend', E.body, [], { cls: 'net-sheet', onClose: () => this.onClose() });
    if (opts.join) this.join(opts.join);
  }

  privacy() { return h('p.net-fine.net-privacy', '🔒 Connecting directly shows your IP address to your friend and to the public STUN servers (Google, Cloudflare) that help find the route. Codes contain it too, so only share them with people you trust.'); }
  setStatus(text, kind = '') { this.el.status.textContent = text; this.el.status.className = 'net-status' + (kind ? ' ' + kind : ''); }
  newSession(role) {
    this.session?.end();
    const s = new NetSession(this.app, role, { name: cleanName(this.el.name.value, role === 'host' ? 'Host' : 'Guest'), onUpdate: (k, d) => this.onUpdate(k, d) });
    this.session = s; return s;
  }
  show(section) { const b = this.el.body; for (const c of [...b.children]) if (c !== this.el.status) c.remove(); b.prepend(section); }

  // ── host ──
  async host() {
    const s = this.newSession('host'), E = this.el;
    const maps = CAMPAIGN.filter((m) => m.paths);
    const map = h('select.net-select', { 'aria-label': 'Map' }, maps.map((m) => h('option', { value: m.id, selected: m.id === (this.opts.mapId || maps[0].id) }, m.name)));
    if (this.opts.mapId && MAP_MAP[this.opts.mapId] && !maps.some((m) => m.id === this.opts.mapId)) map.prepend(h('option', { value: this.opts.mapId, selected: true }, MAP_MAP[this.opts.mapId].name));
    const perm = (k, label) => { const c = h('input', { type: 'checkbox', checked: s.perms[k], onchange: () => (s.perms[k] = c.checked) }); return h('label.net-check', c, h('span', label)); };
    E.qr = h('canvas.net-qr', { role: 'img', 'aria-label': 'QR code of the invite link' });
    E.invite = codeBox('Invite code', true);
    E.reply = codeBox("Paste your friend's reply code here");
    E.connect = btn('Connect', () => this.acceptReply(), '.primary');
    E.start = btn('▶ Start game', () => this.start(), '.primary.net-big'); E.start.disabled = true;
    E.share = btn(canShare() ? '📤 Share invite' : '📋 Copy invite link', (e) => (canShare() ? shareLink(this.link, 'Join my Slimefall TD sandbox!', e.currentTarget) : copyText(this.link, e.currentTarget)), '.primary');
    E.inviteBox = h('div.net-invite.hidden',
      h('div.net-qrwrap', E.qr, h('small', 'Scan with your friend’s phone')),
      h('div.net-col',
        h('div.net-row', E.share, btn('Copy code', (e) => copyText(this.code, e.currentTarget))),
        E.invite, this.privacy(),
        h('ol.net-steps', h('li', 'Send the invite to your friend (message, QR or code).'), h('li', 'They open it and send you back a reply code.'), h('li', 'Paste the reply here.'))));
    E.replyBox = h('div.net-replybox.hidden', h('label.net-field', h('span', 'Reply code'), E.reply), h('div.net-row', btn('📥 Paste', () => pasteInto(E.reply)), E.connect));
    E.reply.addEventListener('input', () => { if (/^[Rr][A-Za-z0-9_-]{40,}$/.test(extractCode(E.reply.value))) this.acceptReply(); });
    const sec = h('div.net-host',
      h('div.net-row.net-wrap', h('label.net-field.net-grow', h('span', 'Map'), map)),
      h('details.net-perms', h('summary', 'What your friend may do'), perm('waves', 'Start waves'), perm('speed', 'Change game speed'), perm('pause', 'Pause the game'), perm('sandbox', 'Use the sandbox spawner and tools')),
      E.inviteBox, E.replyBox, E.start);
    this.map = map;
    this.show(sec);
    this.setStatus('Preparing your invite… (a few seconds)');
    this.listenReplies();
    try {
      this.code = await s.createInvite();
      this.link = linkFor('join', this.code);
      E.invite.value = this.code;
      try { drawQR(E.qr, encodeQR(this.link, 'M'), { px: matchMedia('(orientation: landscape) and (max-height: 500px)').matches ? 132 : 188 }); } catch { E.qr.remove(); }
      E.inviteBox.classList.remove('hidden'); E.replyBox.classList.remove('hidden');
      this.setStatus('Invite ready. Waiting for your friend’s reply code.');
    } catch (e) { this.setStatus('Could not prepare an invite: ' + (e?.message || e), 'bad'); }
  }
  async acceptReply(code) {
    const s = this.session; if (!s || this.replying) return;
    code = code || this.el.reply.value;
    this.replying = true; this.el.connect.disabled = true;
    try { await s.acceptReply(extractCode(code)); this.setStatus('Connecting…'); }
    catch (e) { this.setStatus(e?.message || String(e), 'bad'); this.el.connect.disabled = false; }
    finally { this.replying = false; }
  }
  /** A reply link opened in another tab of this browser forwards its code here. */
  listenReplies() {
    if (typeof BroadcastChannel !== 'function') return;
    this.bc?.close(); this.bc = new BroadcastChannel(CHANNEL);
    this.bc.onmessage = (e) => {
      const code = typeof e.data?.reply === 'string' ? e.data.reply.slice(0, 6000) : '';
      if (!code || !this.session || this.session.role !== 'host' || this.session.phase !== 'inviting') return;
      this.bc.postMessage({ ack: true });
      // S10.9: any page of this origin can post here, so a reply link never connects without one tap
      this.el.reply.value = code; this.setStatus('A reply code arrived from another tab. Tap Connect to use it.');
      this.el.connect.disabled = false; this.el.connect.focus();
    };
  }
  start() {
    const s = this.session; if (!s || s.phase !== 'lobby') return;
    if (!s.startMatch({ mapId: this.map.value, diff: 'easy' })) { this.setStatus('Could not start that map online.', 'bad'); return; }
    this.started = true; this.close();
  }

  // ── join ──
  async join(prefill) {
    this.newSession('guest'); const E = this.el;
    E.inviteIn = codeBox('Paste the invite code or link');
    E.joinBtn = btn('Join', () => this.answer(), '.primary');
    E.replyOut = codeBox('Your reply code', true);
    E.qr = h('canvas.net-qr', { role: 'img', 'aria-label': 'QR code of your reply link' });
    E.replyShare = btn(canShare() ? '📤 Send reply' : '📋 Copy reply', (e) => (canShare() ? shareLink(linkFor('reply', this.reply), 'My Slimefall reply code: open this, or paste it in your game.', e.currentTarget) : copyText(this.reply, e.currentTarget)), '.primary');
    E.replyBox = h('div.net-invite.hidden',
      h('div.net-qrwrap', E.qr, h('small', 'Or let the host scan this')),
      h('div.net-col', h('div.net-row', E.replyShare, btn('Copy code', (e) => copyText(this.reply, e.currentTarget))), E.replyOut, this.privacy(),
        h('p.net-fine', 'Send this reply back to the host the same way the invite came. The game starts when they paste it.')));
    E.inviteIn.addEventListener('input', () => { if (/^[Ii][A-Za-z0-9_-]{40,}$/.test(extractCode(E.inviteIn.value)) && !this.answering && !this.reply) this.answer(); });
    const sec = h('div.net-join', h('label.net-field', h('span', 'Invite from the host'), E.inviteIn), h('div.net-row', btn('📥 Paste', () => pasteInto(E.inviteIn)), E.joinBtn), E.replyBox);
    this.show(sec);
    this.setStatus('Paste the invite your friend sent you.');
    if (prefill) { E.inviteIn.value = prefill; this.answer(); }
  }
  async answer() {
    const s = this.session, E = this.el; if (!s || this.answering) return;
    this.answering = true; E.joinBtn.disabled = true;
    this.setStatus('Preparing your reply… (a few seconds)');
    try {
      this.reply = await s.acceptInvite(extractCode(E.inviteIn.value));
      E.replyOut.value = this.reply;
      try { drawQR(E.qr, encodeQR(linkFor('reply', this.reply), 'M'), { px: matchMedia('(orientation: landscape) and (max-height: 500px)').matches ? 132 : 188 }); } catch { E.qr.remove(); }
      E.replyBox.classList.remove('hidden');
      this.setStatus('Now send the reply code back to the host.');
    } catch (e) { this.setStatus(e?.message || String(e), 'bad'); E.joinBtn.disabled = false; this.reply = null; }
    finally { this.answering = false; }
  }

  // ── session events ──
  onUpdate(kind, d) {
    const s = this.session;
    if (kind === 'status') {
      const T = { connecting: 'Connecting…', handshake: 'Connected. Checking versions…', 'waiting-host': `Connected to ${s.partnerName}. Waiting for them to start the game…`,
        lobby: `${s.partnerName} is here! Pick a map and start.`, failed: 'Could not connect. One of your networks may block direct connections: try another network (for example mobile data) or another browser.',
        closed: 'The connection closed.', unstable: 'The connection is unstable…' };
      if (T[d]) this.setStatus(T[d], d === 'failed' || d === 'closed' ? 'bad' : d === 'lobby' ? 'good' : '');
      if ((d === 'closed' || d === 'failed') && this.el.start) this.el.start.disabled = true;
      if (d === 'lobby') { this.el.start.disabled = false; this.el.replyBox?.classList.add('hidden'); this.el.inviteBox?.classList.add('hidden'); }
    } else if (kind === 'error') this.setStatus(d, 'bad');
    else if (kind === 'playing') { this.started = true; this.close(); mountGame(s); }
  }
  close() { this.m?.close(); }
  onClose() {
    this.bc?.close(); this.bc = null;
    if (openLobby.current === this) openLobby.current = null;
    if (!this.started && this.session && this.session.phase !== 'playing') this.session.leave();   // tells a connected friend
  }
}

// ───────────── links ─────────────
/** The page was opened from an invite link (#join=…) or a reply link (#reply=…). */
export function handleHash(app) {
  const m = location.hash.match(/^#(join|reply)=([A-Za-z0-9_-]{20,6000})$/);
  if (!m) return false;
  history.replaceState(null, '', baseUrl());                    // the code is single-use: keep it out of history / reloads
  if (m[1] === 'join') { openLobby(app, { join: m[2] }); return true; }
  // a reply link: hand it to the host's game tab in this browser, if there is one
  let acked = false;
  if (typeof BroadcastChannel === 'function') {
    const bc = new BroadcastChannel(CHANNEL);
    bc.onmessage = (e) => { if (e.data?.ack) { acked = true; bc.close(); modal('Reply delivered', h('p', 'Your game tab has the reply and is connecting. You can close this tab.'), [{ label: 'OK', cls: 'primary' }]); } };
    bc.postMessage({ reply: m[2] });
    setTimeout(() => { if (!acked) { bc.close(); replyFallback(m[2]); } }, 700);
  } else replyFallback(m[2]);
  return true;
}
function replyFallback(code) {
  const ta = codeBox('Reply code', true); ta.value = code;
  modal('Reply code', h('div', h('p', 'This is a reply code for a game host. If you are the host, copy it and paste it into the game tab that made the invite.'), ta,
    h('div.net-row', btn('Copy code', (e) => copyText(code, e.currentTarget), '.primary'))), []);
}

// ───────────── in game ─────────────
/** Hand the session's events from the lobby to the in-game layer. */
export function mountGame(session) {
  session.netHud?.destroy();
  const nh = new NetHud(session);
  session.netHud = nh;
  session.onUpdate = (k, d) => nh.onUpdate(k, d);
  return nh;
}

/**
 * The in-game layer: connection chip (tap for chat, emotes, pause, Leave), overlays, partner cursor. Mounted by
 * session.js when play begins (`mountGame`), removed when the session ends or the HUD goes away.
 */
export class NetHud {
  constructor(session) {
    this.s = session; this.app = session.app; this.hud = this.app.hud;
    this.unread = 0; this.bubbles = [];
    const E = (this.el = {});
    E.dot = h('span.net-dot'); E.label = h('span.net-label'); E.ping = h('small.net-ping'); E.badge = h('span.net-badge.hidden');
    E.chip = h('button.net-chip', { type: 'button', 'aria-expanded': 'false', 'aria-label': 'Online game: chat and options', onclick: () => this.toggle() }, E.dot, E.label, E.ping, E.badge);
    E.log = h('div.net-log', { role: 'log', 'aria-live': 'polite' });
    E.input = h('input.net-input', { type: 'text', maxlength: MAX_CHAT, placeholder: 'Message', 'aria-label': 'Chat message', enterkeyhint: 'send', autocomplete: 'off' });
    E.input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') this.sendChat(); if (e.key === 'Escape') this.toggle(false); });
    E.emotes = h('div.net-emotes', EMOTES.map((id) => h('button.net-emote', { type: 'button', title: id, 'aria-label': `Emote ${id}`, onclick: () => this.s.sendEmote(id) }, EMOTE_ICON[id])));
    E.pause = btn('⏸ Pause', () => this.s.issue('pause', { v: !this.s.game.paused }));
    E.info = h('small.net-info');
    E.panel = h('div.net-panel.hidden', { role: 'dialog', 'aria-label': 'Online game' },
      h('div.net-head', E.info, h('button.net-x', { type: 'button', 'aria-label': 'Close', onclick: () => this.toggle(false) }, '✕')),
      h('div.net-pbody', E.log, h('div.net-ctrl', h('div.net-say', E.input, btn('Send', () => this.sendChat(), '.primary')), E.emotes,
        h('div.net-row', E.pause, btn('🚪 Leave', () => this.confirmLeave(), '.danger')))));
    E.wait = h('div.net-wait.hidden', { role: 'status' });
    E.lost = h('div.net-lost.hidden', { role: 'alertdialog', 'aria-label': 'Connection lost' });
    E.toast = h('div.net-bubble.hidden', { 'aria-hidden': 'true' });
    E.canvas = h('canvas.net-peers', { 'aria-hidden': 'true' });
    E.root = h('div.net-hud', E.chip, E.toast, E.panel, E.wait, E.lost);
    // the cursor canvas is a direct child of the field wrapper: the HUD fades every other overlay while placing
    (this.hud?.fieldWrap || document.body).append(E.canvas, E.root);
    for (const c of this.s.chat) this.addLine(c, false);
    this.onMove = (e) => this.trackPointer(e);
    window.addEventListener('pointermove', this.onMove, { passive: true });
    window.addEventListener('pointerdown', this.onMove, { passive: true });
    this.H = null; this.hT = 0;
    this.raf = requestAnimationFrame((t) => this.frame(t));
    this.refresh();
  }

  toggle(on = this.el.panel.classList.contains('hidden')) {
    this.el.panel.classList.toggle('hidden', !on); this.el.chip.setAttribute('aria-expanded', String(on));
    if (on) { this.unread = 0; this.refresh(); this.el.log.scrollTop = 1e9; }
  }
  sendChat() { if (this.s.sendChat(this.el.input.value)) this.el.input.value = ''; }
  confirmLeave() { modal('Leave the online game?', h('p', `${this.s.partnerName} can keep playing on their own.`), [{ label: 'Stay' }, { label: 'Leave', cls: 'danger', onclick: () => this.app.quitGame() }]); }

  nameOf(p) { return p === this.s.me ? 'You' : this.s.players[p]?.name || this.s.partnerName; }
  addLine(c, notify = true) {
    const who = c.p < 0 ? null : h('b', { style: { color: COLORS[c.p] || '#fff' } }, this.nameOf(c.p) + ': ');
    const line = h('div.net-line' + (c.p < 0 ? '.sys' : ''), who, c.emote ? h('span.net-em', EMOTE_ICON[c.emote] || '') : h('span', c.text));
    this.el.log.append(line); while (this.el.log.childElementCount > 60) this.el.log.firstChild.remove();
    this.el.log.scrollTop = 1e9;
    if (notify && c.p !== this.s.me && this.el.panel.classList.contains('hidden')) {
      this.unread++; this.refresh();
      const b = this.el.toast; clear(b).append(who ? who.cloneNode(true) : '', c.emote ? EMOTE_ICON[c.emote] : c.text);
      b.classList.remove('hidden'); clearTimeout(this.bT); this.bT = setTimeout(() => b.classList.add('hidden'), 4000);
    }
  }
  onUpdate(kind, d) {
    if (kind === 'chat') this.addLine(d);
    else if (kind === 'emote') this.bubbles.push({ p: d.p, e: d.e, t: performance.now() });
    else if (kind === 'rejected' && d.p === this.s.me) { /* the router already explained the common cases */ }
    else if (kind === 'ended') this.destroy();
    this.refresh();
  }
  refresh() {
    const st = this.s.status(), E = this.el;
    const color = st.solo ? 'off' : st.lost ? 'bad' : st.stalled || st.peerState === 'unstable' ? 'warn' : 'good';
    E.dot.className = 'net-dot ' + color;
    E.label.textContent = st.solo ? 'Playing alone' : st.partner;
    E.ping.textContent = st.solo ? '' : st.rtt ? `${st.rtt} ms` : '…';
    E.badge.textContent = String(this.unread); E.badge.classList.toggle('hidden', !this.unread);
    E.info.textContent = st.solo ? 'Your friend left. Your game goes on.' : `${st.partner} · ping ${st.rtt || '…'} ms · input delay ${st.delay} ms`;
    E.pause.textContent = this.s.game?.paused ? '▶ Resume' : '⏸ Pause';
    // waiting / lost overlays
    E.wait.classList.toggle('hidden', !(st.stalled && !st.lost && !st.solo));
    if (st.stalled) E.wait.textContent = `Waiting for ${st.partner}…`;
    if (st.lost && !st.solo) this.showLost(st.lost); else if (!E.lost.classList.contains('hidden')) { E.lost.classList.add('hidden'); clear(E.lost); this.lostBuilt = false; }
  }
  /** Connection dropped: a countdown, a way to reconnect with fresh codes, or carry on alone. */
  showLost(secs) {
    const E = this.el, host = this.s.role === 'host';
    if (!this.lostBuilt) {
      this.lostBuilt = true; clear(E.lost);
      E.lostT = h('p.net-lost-t');
      const code = codeBox(host ? 'New invite code' : 'Paste the new invite from the host', host);
      const out = codeBox('Your reply code', true); out.classList.add('hidden');
      const reply = codeBox('Paste the reply code', false);
      const actions = h('div.net-row');
      if (host) {
        actions.append(btn('New invite', async () => {
          code.value = 'Preparing…';
          try { const c = await this.s.createInvite(); code.value = c; this.newLink = linkFor('join', c); actions.querySelector('.net-sh')?.classList.remove('hidden'); } catch (e) { code.value = String(e?.message || e); }
        }, '.primary'), h('button.btn.net-sh.hidden', { type: 'button', onclick: (e) => (canShare() ? shareLink(this.newLink, 'Reconnect to my Slimefall game', e.currentTarget) : copyText(this.newLink, e.currentTarget)) }, canShare() ? '📤 Share' : '📋 Copy link'));
      } else {
        actions.append(btn('📥 Paste', () => pasteInto(code)), btn('Reply', async () => {
          try { const r = await this.s.acceptInvite(extractCode(code.value)); out.value = r; out.classList.remove('hidden'); } catch (e) { toast(e?.message || String(e), 'bad'); }
        }, '.primary'));
      }
      E.lost.append(h('h3', 'Connection lost'), E.lostT,
        h('p.net-fine', host ? 'If it does not come back by itself, make a new invite and send it to your friend.' : 'If it does not come back by itself, ask the host for a new invite.'),
        code, actions, out,
        host ? h('div', reply, btn('Connect', () => this.s.acceptReply(extractCode(reply.value)).catch((e) => toast(e?.message || String(e), 'bad')))) : '',
        btn('Continue alone', () => this.s.goSolo('chose')));
    }
    E.lostT.textContent = `Waiting for ${this.s.partnerName} to come back… ${secs} s`;
    E.lost.classList.remove('hidden');
  }

  // ── cursors ──
  trackPointer(e) {
    const hud = this.app.hud, c = hud?.canvas; if (!c || !this.s.game) return;
    const r = c.getBoundingClientRect();
    const over = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    let p = over ? hud.r.pick(e.clientX, e.clientY) : null;
    if (p && !(Number.isFinite(p.x) && Number.isFinite(p.y) && p.inside)) p = null;
    this.ptr = p ? { x: p.x, y: p.y } : null;
  }
  frame(now) {
    if (this.dead) return;
    this.raf = requestAnimationFrame((t) => this.frame(t));
    const hud = this.app.hud, s = this.s;
    if (!hud || hud !== this.hud) return this.destroy();
    // my cursor → the partner (session.js sends it ~10 Hz)
    const ui = hud.ui, g = ui.ghost, sel = ui.selected && s.game.towers.includes(ui.selected) ? [ui.selected.x, ui.selected.y] : null;
    const at = g && Number.isFinite(g.x) ? g : this.ptr;
    s.cursor = { x: at ? at.x : null, y: at ? at.y : null, sel, pl: ui.placing && /^[a-z0-9_:-]{1,40}$/i.test(ui.placing) ? ui.placing : null };
    // the partner → the renderers (ui.peers) and our own overlay
    const peers = [];
    for (const k in s.peerCursor) {
      const c = s.peerCursor[k], p = +k; if (s.lostAt || (now - c.at > 5000 && c.x == null)) continue;   // no ghost cursor while the link is down
      const tower = c.sel ? s.game.towers.find((t) => t.x === c.sel[0] && t.y === c.sel[1]) || null : null;
      peers.push({ p, name: s.players[p]?.name || s.partnerName, color: COLORS[p] || '#fff', x: c.x, y: c.y, sel: c.sel, tower, placing: c.pl && TOWER_MAP[c.pl] ? c.pl : null });
    }
    ui.peers = s.solo ? [] : peers;
    if (now - (this.rT || 0) > 250) { this.rT = now; this.refresh(); }
    this.draw(now, peers);
  }
  /** Fit a ground-plane homography (logical → client px) from four renderer picks; exact for the flat field. */
  fit(now) {
    const walk = !!this.app.explore?.on;
    if (this.H && !walk && now - this.hT < 500) return this.H;
    this.hT = now; this.H = null;
    const c = this.app.hud.canvas, r = c.getBoundingClientRect(); if (!r.width) return null;
    const src = [], dst = [];
    for (const [fx, fy] of [[0.2, 0.45], [0.8, 0.45], [0.2, 0.92], [0.8, 0.92]]) {
      const cx = r.left + r.width * fx, cy = r.top + r.height * fy, p = this.app.hud.r.pick(cx, cy);
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
      src.push([p.x, p.y]); dst.push([cx - r.left, cy - r.top]);
    }
    return (this.H = homography(src, dst));
  }
  draw(now, peers) {
    const cv = this.el.canvas, c = this.app.hud.canvas, r = c.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    const pr = (cv.parentElement || document.body).getBoundingClientRect();
    cv.style.left = `${r.left - pr.left}px`; cv.style.top = `${r.top - pr.top}px`; cv.style.width = `${r.width}px`; cv.style.height = `${r.height}px`;
    if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, r.width, r.height);
    if (!peers.length) return;
    const H = this.fit(now); if (!H) return;
    const P = (lx, ly) => apply(H, lx, ly);
    this.bubbles = this.bubbles.filter((b) => now - b.t < 2600);
    for (const pe of peers) {
      x.strokeStyle = pe.color; x.fillStyle = pe.color; x.lineWidth = 2.5;
      if (pe.tower) {                                              // a dashed ring around the tower they have selected
        x.setLineDash([6, 5]); x.beginPath();
        for (let i = 0; i <= 32; i++) { const a = (i / 32) * Math.PI * 2, q = P(pe.tower.x + Math.cos(a) * 30, pe.tower.y + Math.sin(a) * 30); i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]); }
        x.stroke(); x.setLineDash([]);
      }
      if (pe.x == null) continue;
      const [cx, cy] = P(pe.x, pe.y);
      if (!Number.isFinite(cx) || cx < -40 || cy < -40 || cx > r.width + 40 || cy > r.height + 40) continue;
      x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + 4, cy + 17); x.lineTo(cx + 8, cy + 11); x.lineTo(cx + 15, cy + 12); x.closePath();
      x.fill(); x.strokeStyle = 'rgba(0,0,0,.65)'; x.lineWidth = 1.2; x.stroke();
      const label = pe.placing ? `${pe.name} · ${TOWER_MAP[pe.placing].name}` : pe.name;
      x.font = '600 12px system-ui, sans-serif'; const w = x.measureText(label).width + 10;
      x.fillStyle = 'rgba(10,17,13,.82)'; x.fillRect(cx + 12, cy + 16, w, 18);
      x.fillStyle = pe.color; x.fillText(label, cx + 17, cy + 29);
      for (const b of this.bubbles) if (b.p === pe.p) { const k = (now - b.t) / 2600; x.globalAlpha = 1 - k * k; x.font = '26px system-ui, sans-serif'; x.fillText(EMOTE_ICON[b.e] || '', cx - 6, cy - 10 - k * 22); x.globalAlpha = 1; }
    }
  }
  destroy() {
    if (this.dead) return; this.dead = true;
    cancelAnimationFrame(this.raf); clearTimeout(this.bT);
    window.removeEventListener('pointermove', this.onMove); window.removeEventListener('pointerdown', this.onMove);
    if (this.hud?.ui) this.hud.ui.peers = [];
    this.el.root.remove(); this.el.canvas.remove();
  }
}

// ───────────── maths ─────────────
/** 3×3 homography mapping src[i] → dst[i] (four point pairs), as 8 numbers (h22 = 1). */
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [X, Y] = src[i], [u, v] = dst[i];
    A.push([X, Y, 1, 0, 0, 0, -u * X, -u * Y]); b.push(u);
    A.push([0, 0, 0, X, Y, 1, -v * X, -v * Y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {                                    // Gaussian elimination, partial pivoting
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; }
  }
  return b.map((v, i) => v / A[i][i]);
}
export function apply(H, X, Y) {
  const w = H[6] * X + H[7] * Y + 1;
  return [(H[0] * X + H[1] * Y + H[2]) / w, (H[3] * X + H[4] * Y + H[5]) / w];
}
