/**
 * net/codec.js — invite and reply codes: a WebRTC session description squeezed into a short, copyable string.
 *
 * A data-channel-only SDP carries very little real information: ICE credentials, the DTLS certificate fingerprint,
 * the DTLS role and the ICE candidates. Everything else is boilerplate, so we pack just those into bytes and rebuild
 * a canonical SDP on the other side:
 *
 *   'I' (invite) or 'R' (reply), then base64url of
 *   [ver=1] [setup] [ufrag len][ufrag] [pwd len][pwd] [hash alg][fingerprint bytes] [n]
 *   n × ( [type] [priority u32] [port u16] [addr kind] [addr bytes] ) [crc8]
 *
 * About 150 characters for three candidates — small enough for a clean QR code and a chat message. If an SDP does
 * not fit the compact form (an unusual browser), the whole SDP is deflated instead: 'i' / 'r' + base64url.
 *
 * Decoding is hostile-input parsing: lengths are bounded, every field is checked against a strict pattern, and the
 * SDP is rebuilt from the checked fields only, so a crafted code cannot inject SDP lines.
 */
const SETUP = ['actpass', 'active', 'passive'];
const TYPES = ['host', 'srflx', 'prflx', 'relay'];
const ALGS = { 'sha-256': [1, 32], 'sha-384': [2, 48], 'sha-512': [3, 64] };
const ALG_BY = { 1: ['sha-256', 32], 2: ['sha-384', 48], 3: ['sha-512', 64] };
const ICE_RE = /^[A-Za-z0-9+/]+$/;
const MDNS_RE = /^[a-z0-9-]{1,63}\.local$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.local$/;
const MAX_CODE = 6000;

// ───────────── base64url / crc ─────────────
export function b64u(bytes) {
  let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  if (!/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('bad characters');
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
  const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export function crc8(bytes, n = bytes.length) {
  let c = 0;
  for (let i = 0; i < n; i++) { c ^= bytes[i]; for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff; }
  return c;
}

// ───────────── SDP → fields ─────────────
/** Pull the essentials out of a data-channel SDP. Returns null if it is not the simple shape we can rebuild. */
export function parseSdp(sdp) {
  const lines = String(sdp).split(/\r?\n/);
  if (lines.filter((l) => l.startsWith('m=')).length !== 1 || !lines.some((l) => l.startsWith('m=application'))) return null;
  const val = (p) => { const l = lines.find((x) => x.startsWith(p)); return l ? l.slice(p.length).trim() : null; };
  const ufrag = val('a=ice-ufrag:'), pwd = val('a=ice-pwd:'), fp = val('a=fingerprint:'), setup = val('a=setup:');
  if (!ufrag || !pwd || !fp || !setup || !SETUP.includes(setup)) return null;
  const [alg, hex] = fp.split(' ');
  if (!ALGS[alg.toLowerCase()] || !/^[0-9A-Fa-f:]+$/.test(hex || '')) return null;
  const cands = [];
  for (const l of lines) {
    if (!l.startsWith('a=candidate:')) continue;
    const f = l.slice(12).split(' ');
    if (f.length < 8 || f[1] !== '1' || f[2].toLowerCase() !== 'udp' || f[6] !== 'typ') continue;
    const type = f[7]; if (!TYPES.includes(type)) continue;
    cands.push({ type, prio: +f[3] >>> 0, addr: f[4], port: +f[5] });
  }
  return { ufrag, pwd, alg: alg.toLowerCase(), fp: hex.split(':').map((x) => parseInt(x, 16)), setup, cands: cands.slice(0, 12) };
}

/** Rebuild a canonical data-channel SDP from checked fields. */
export function buildSdp(f) {
  const L = ['v=0', `o=- ${f.sid || '4611731400430051336'} 2 IN IP4 127.0.0.1`, 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=msid-semantic: WMS',
    `m=application ${f.cands[0]?.port || 9} UDP/DTLS/SCTP webrtc-datachannel`, 'c=IN IP4 0.0.0.0'];
  f.cands.forEach((c, i) => L.push(`a=candidate:${i + 1} 1 udp ${c.prio} ${c.addr} ${c.port} typ ${c.type}${c.type === 'host' ? '' : ' raddr 0.0.0.0 rport 0'} generation 0`));
  L.push(`a=ice-ufrag:${f.ufrag}`, `a=ice-pwd:${f.pwd}`, 'a=ice-options:trickle',
    `a=fingerprint:${f.alg} ${f.fp.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(':')}`,
    `a=setup:${f.setup}`, 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144');
  return L.join('\r\n') + '\r\n';
}

// ───────────── fields ↔ bytes ─────────────
function ipBytes(addr) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(addr)) { const p = addr.split('.').map(Number); return p.every((x) => x <= 255) ? [4, ...p] : null; }
  if (addr.includes(':') && /^[0-9a-f:]+$/i.test(addr)) {
    const [head, tail] = addr.split('::'); const hp = head ? head.split(':') : [], tp = tail !== undefined && tail ? tail.split(':') : [];
    const parts = tail === undefined ? hp : [...hp, ...Array(8 - hp.length - tp.length).fill('0'), ...tp];
    if (parts.length !== 8) return null;
    const out = [6]; for (const x of parts) { const v = parseInt(x || '0', 16); out.push(v >> 8, v & 255); }
    return out;
  }
  if (UUID_RE.test(addr)) { const hex = addr.slice(0, 36).replace(/-/g, ''); const out = [5]; for (let i = 0; i < 32; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16)); return out; }
  if (MDNS_RE.test(addr)) { const b = [...addr].map((c) => c.charCodeAt(0)); return [0, b.length, ...b]; }
  return null;
}

export function packFields(f) {
  const b = [1, SETUP.indexOf(f.setup)];
  const str = (s) => { if (s.length > 255 || !ICE_RE.test(s)) throw new Error('ice'); b.push(s.length, ...[...s].map((c) => c.charCodeAt(0))); };
  str(f.ufrag); str(f.pwd);
  const [code, n] = ALGS[f.alg]; if (f.fp.length !== n) throw new Error('fp'); b.push(code, ...f.fp);
  const cs = [];
  for (const c of f.cands) { const a = ipBytes(c.addr); if (!a || !(c.port > 0 && c.port < 65536)) continue; cs.push([TYPES.indexOf(c.type), (c.prio >>> 24) & 255, (c.prio >>> 16) & 255, (c.prio >>> 8) & 255, c.prio & 255, c.port >> 8, c.port & 255, ...a]); }
  b.push(cs.length); for (const c of cs) b.push(...c);
  const out = new Uint8Array(b.length + 1); out.set(b); out[b.length] = crc8(out, b.length);
  return out;
}

export function unpackFields(u) {
  if (u.length < 8 || u.length > 2000 || crc8(u, u.length - 1) !== u[u.length - 1]) throw new Error('This code is damaged or incomplete.');
  let i = 0; const need = (n) => { if (i + n > u.length - 1) throw new Error('short'); };
  const byte = () => { need(1); return u[i++]; };
  const str = (min, max) => { const n = byte(); need(n); const s = String.fromCharCode(...u.slice(i, i + n)); i += n; if (n < min || n > max || !ICE_RE.test(s)) throw new Error('ice'); return s; };
  if (byte() !== 1) throw new Error('This code is from a different version of the game.');
  const setup = SETUP[byte()]; if (!setup) throw new Error('setup');
  const ufrag = str(4, 256), pwd = str(22, 256);
  const alg = ALG_BY[byte()]; if (!alg) throw new Error('alg');
  need(alg[1]); const fp = [...u.slice(i, i + alg[1])]; i += alg[1];
  const n = byte(); if (n > 12) throw new Error('cands');
  const cands = [];
  for (let k = 0; k < n; k++) {
    const type = TYPES[byte()]; if (!type) throw new Error('type');
    need(6); const prio = ((u[i] << 24) | (u[i + 1] << 16) | (u[i + 2] << 8) | u[i + 3]) >>> 0, port = (u[i + 4] << 8) | u[i + 5]; i += 6;
    const kind = byte(); let addr;
    if (kind === 4) { need(4); addr = [...u.slice(i, i + 4)].join('.'); i += 4; }
    else if (kind === 6) { need(16); const p = []; for (let j = 0; j < 16; j += 2) p.push(((u[i + j] << 8) | u[i + j + 1]).toString(16)); addr = p.join(':'); i += 16; }
    else if (kind === 5) { need(16); const h = [...u.slice(i, i + 16)].map((b) => b.toString(16).padStart(2, '0')).join(''); i += 16; addr = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`; }
    else if (kind === 0) { const len = byte(); need(len); addr = String.fromCharCode(...u.slice(i, i + len)); i += len; if (!MDNS_RE.test(addr)) throw new Error('mdns'); }
    else throw new Error('addr');
    if (!port) throw new Error('port');
    cands.push({ type, prio, addr, port });
  }
  if (i !== u.length - 1) throw new Error('trailing');
  return { ufrag, pwd, alg: alg[0], fp, setup, cands };
}

// ───────────── deflate fallback ─────────────
async function deflate(text) {
  const cs = new CompressionStream('deflate-raw'); const w = cs.writable.getWriter(); w.write(new TextEncoder().encode(text)); w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}
async function inflate(bytes) {
  const ds = new DecompressionStream('deflate-raw'); const w = ds.writable.getWriter(); w.write(bytes); w.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  if (buf.byteLength > 20000) throw new Error('too big');
  return new TextDecoder().decode(buf);
}

// ───────────── public API ─────────────
/** SDP → code. kind 'offer' → 'I…', 'answer' → 'R…'. */
export async function encodeSdp(sdp, kind) {
  const f = parseSdp(sdp);
  if (f) { try { return (kind === 'offer' ? 'I' : 'R') + b64u(packFields(f)); } catch { /* fall through */ } }
  const z = await deflate(sdp), withCrc = new Uint8Array(z.length + 1); withCrc.set(z); withCrc[z.length] = crc8(z);
  return (kind === 'offer' ? 'i' : 'r') + b64u(withCrc);
}

/** Pull a code out of whatever the user pasted: the bare code, a #join= link, or a message around it. */
export function extractCode(text) {
  const s = String(text || '').slice(0, MAX_CODE * 2);
  const m = s.match(/#(?:join|reply)=([A-Za-z0-9_-]+)/) || s.match(/\b([IRir][A-Za-z0-9_-]{40,})\b/);
  return m ? m[1] : s.trim();
}

/** code → { kind: 'offer' | 'answer', sdp }. Throws an Error with a player-readable message on bad input. */
export async function decodeCode(code) {
  code = extractCode(code);
  if (!code || code.length > MAX_CODE || !/^[IRir][A-Za-z0-9_-]+$/.test(code)) throw new Error("That doesn't look like a game code.");
  const kind = 'Ii'.includes(code[0]) ? 'offer' : 'answer';
  let bytes; try { bytes = unb64u(code.slice(1)); } catch { throw new Error('This code is damaged or incomplete.'); }
  if (code[0] === 'I' || code[0] === 'R') {
    let f; try { f = unpackFields(bytes); } catch (e) { throw new Error(/version|damaged/.test(e.message) ? e.message : 'This code is damaged or incomplete.'); }
    return { kind, sdp: buildSdp({ ...f, sid: String(Date.now()) }), fields: f };
  }
  const z = bytes.subarray(0, bytes.length - 1);
  if (crc8(z) !== bytes[bytes.length - 1]) throw new Error('This code is damaged or incomplete.');
  const sdp = await inflate(z);
  if (!parseSdp(sdp)) throw new Error("That code isn't a Slimefall game.");
  return { kind, sdp: buildSdp({ ...parseSdp(sdp), sid: String(Date.now()) }) };   // rebuilt from checked fields
}
