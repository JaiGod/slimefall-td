/**
 * net/transport.js — one WebRTC peer connection with one data channel, plus the signalling seam.
 *
 * Signalling (getting the offer to the friend and the answer back) has no server: the invite code *is* the offer
 * and the reply code *is* the answer (codec.js). ICE candidates are gathered up front (no trickle) so each code is
 * complete. STUN only; no TURN — see docs/MULTIPLAYER.md for strict NATs and for plugging in a TURN server or a
 * signalling worker through `NetSignal`.
 *
 * Wire safety: frames larger than MAX_FRAME are split into `part` messages and reassembled with a hard total cap;
 * every received frame is size-checked, parsed and schema-validated (protocol.js) and rate-limited per message
 * type before anyone sees it. A peer that sends too much garbage is disconnected.
 */
import { decodeMsg, MAX_FRAME, MAX_BIG, LIMITS, Bucket } from './protocol.js';
import { encodeSdp, decodeCode } from './codec.js';

export const ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const GATHER_MS = 3500;

/**
 * NetSignal — how an offer reaches the other side and how the answer comes back. The game ships `ManualSignal`
 * (the player copies codes). A server-backed signal (room codes) implements the same three methods; see
 * docs/MULTIPLAYER.md "Adding a signalling server".
 *   host:  await signal.publishOffer(code) → (shows it)   ;  await signal.waitAnswer() → answer code
 *   guest: await signal.fetchOffer(roomOrCode) → offer code ;  await signal.publishAnswer(code)
 */
export class ManualSignal {
  constructor() { this.answerWaiters = []; }
  async publishOffer(code) { this.offer = code; return code; }
  /** Resolves when the host pastes the reply (`provideAnswer`). */
  waitAnswer() { return new Promise((res) => this.answerWaiters.push(res)); }
  provideAnswer(code) { const w = this.answerWaiters.splice(0); for (const f of w) f(code); return w.length > 0; }
  async fetchOffer(code) { return code; }
  async publishAnswer(code) { this.answer = code; return code; }
}

export class Peer {
  /**
   * @param o.iceServers  defaults to public STUN
   * @param o.onMessage   (msg) → void   validated messages only
   * @param o.onState     (state) → void 'connecting' | 'open' | 'unstable' | 'closed' | 'failed'
   * @param o.bigFrom     true if this side may receive big (checkpoint) messages from the other (guest ← host)
   */
  constructor(o = {}) {
    this.o = o; this.state = 'new';
    this.pc = new RTCPeerConnection({ iceServers: o.iceServers || ICE_SERVERS });
    // negotiated channel: both sides create it with the same id, nobody waits for ondatachannel
    this.dc = this.pc.createDataChannel('slimefall', { negotiated: true, id: 0, ordered: true });
    this.dc.onopen = () => this.setState('open');
    this.dc.onclose = () => this.setState('closed');
    this.dc.onmessage = (e) => this.onFrame(e.data);
    this.pc.oniceconnectionstatechange = () => {
      const s = this.pc.iceConnectionState;
      if (s === 'disconnected') this.setState('unstable');           // often recovers by itself (phone backgrounded, Wi-Fi hop)
      else if ((s === 'connected' || s === 'completed') && this.state === 'unstable') this.setState('open');
      else if (s === 'failed') this.setState('failed');
    };
    this.buckets = {}; this.bad = 0; this.parts = null; this.partId = 1;
    this.rx = 0; this.tx = 0;
  }
  setState(s) { if (this.state === s || this.state === 'closed') return; this.state = s; this.o.onState?.(s); }

  async gather() {
    if (this.pc.iceGatheringState === 'complete') return;
    await new Promise((res) => {
      const t = setTimeout(res, GATHER_MS);
      this.pc.addEventListener('icegatheringstatechange', () => { if (this.pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
    });
  }
  /** Host: make the invite code. */
  async createInvite() {
    this.setState('connecting');
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await this.gather();
    return encodeSdp(this.pc.localDescription.sdp, 'offer');
  }
  /** Guest: take the invite code, return the reply code. Throws with a readable message. */
  async acceptInvite(code) {
    const d = await decodeCode(code);
    if (d.kind !== 'offer') throw new Error('That is a reply code. Paste the invite code from the host.');
    this.setState('connecting');
    await this.pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await this.gather();
    return encodeSdp(this.pc.localDescription.sdp, 'answer');
  }
  /** Host: take the reply code. */
  async acceptReply(code) {
    const d = await decodeCode(code);
    if (d.kind !== 'answer') throw new Error('That is an invite code. Paste the reply code your friend sent back.');
    if (this.pc.signalingState !== 'have-local-offer') throw new Error('This invite was already used. Make a new one.');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
  }

  // ───────────── sending ─────────────
  send(msg) {
    if (this.dc.readyState !== 'open') return false;
    const text = JSON.stringify(msg);
    try {
      if (text.length <= MAX_FRAME) { this.dc.send(text); this.tx += text.length; return true; }
      if (text.length > MAX_BIG) return false;
      const step = MAX_FRAME - 200, n = Math.ceil(text.length / step), id = this.partId++;
      for (let i = 0; i < n; i++) this.dc.send(JSON.stringify({ t: 'part', id, i, n, d: text.slice(i * step, (i + 1) * step) }));
      this.tx += text.length; return true;
    } catch { return false; }
  }
  get buffered() { return this.dc.bufferedAmount || 0; }

  // ───────────── receiving ─────────────
  onFrame(data) {
    if (typeof data !== 'string' || data.length > MAX_FRAME) return this.strike('frame');
    this.rx += data.length;
    const m = decodeMsg(data); if (!m) return this.strike('invalid');
    if (!this.allow(m.t)) return;                                   // over the rate limit: silently dropped
    if (m.t === 'part') return this.onPart(m);
    this.o.onMessage?.(m);
  }
  allow(t) { const L = LIMITS[t]; if (!L) return false; const b = (this.buckets[t] ||= new Bucket(L[0], L[1])); return b.take(performance.now()); }
  onPart(m) {
    if (!this.o.bigFrom) return this.strike('part');
    let P = this.parts;
    if (!P || P.id !== m.id) { if (m.i !== 0) return; P = this.parts = { id: m.id, n: m.n, got: [], len: 0 }; }
    if (m.n !== P.n || m.i !== P.got.length) { this.parts = null; return this.strike('part'); }
    P.got.push(m.d); P.len += m.d.length;
    if (P.len > MAX_BIG) { this.parts = null; return this.strike('big'); }
    if (P.got.length === P.n) {
      this.parts = null;
      const big = decodeMsg(P.got.join(''));
      if (big && big.t !== 'part') this.o.onMessage?.(big); else this.strike('invalid');
    }
  }
  /** Too many bad frames: this is not our game (or someone is poking at us) — hang up. */
  strike(why) { if (++this.bad > 20) { this.o.onState?.('kicked'); this.close(); } }

  close() { try { this.dc.close(); } catch { /* already closed */ } try { this.pc.close(); } catch { /* already closed */ } this.setState('closed'); }
}
