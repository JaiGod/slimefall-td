/**
 * dom.js — tiny DOM toolkit (hyperscript, modals, toasts, notifications, count-up numbers,
 * segmented controls). No framework needed: keeps the bundle small and boot fast on low-end Android WebViews.
 */
import { audio } from '../audio.js';

/** h('div.card#id', {onclick, style}, ...children) */
export function h(sel, attrs, ...kids) {
  if (attrs == null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs)) { kids.unshift(attrs); attrs = {}; }
  const m = sel.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m[1] || 'div');
  (m[2].match(/[.#][\w-]+/g) || []).forEach((t) => (t[0] === '.' ? el.classList.add(t.slice(1)) : (el.id = t.slice(1))));
  for (const k in attrs) {
    const v = attrs[k];
    if (k.startsWith('on')) el.addEventListener(k.slice(2), k === 'onclick' ? (e) => { audio.sfx('click'); v(e); } : v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'trustedHtml') el.innerHTML = v; // compile-time constants only (icons, the world-map SVG) — never data from a save, a peer or the player
    else if ((k === 'href' || k === 'src') && /^\s*(javascript|data|vbscript):/i.test(String(v))) continue;
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c instanceof Node ? c : document.createTextNode(String(c))); };
  kids.forEach(add);
  return el;
}
export const $ = (s, r = document) => r.querySelector(s);
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };

/** Modal with a title, body and button row. Returns { el, close }. Esc closes the top-most unlocked modal. */
export function modal(title, body, buttons = [], opts = {}) {
  const root = $('#modal-root');
  let closed = false;
  const close = () => { if (closed) return; closed = true; wrap.classList.add('out'); setTimeout(() => wrap.remove(), 160); opts.onClose?.(); };
  const wrap = h('div.modal-wrap', { onpointerdown: (e) => { if (e.target === wrap && !opts.locked) close(); } },
    h('div.modal' + (opts.wide ? '.wide' : '') + (opts.cls ? '.' + opts.cls : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-label': typeof title === 'string' ? title : '' },
      h('div.modal-head', h('h2', title), opts.locked ? null : h('button.x', { onclick: close, 'aria-label': 'Close' }, '✕')),
      h('div.modal-body', body),
      buttons.length ? h('div.modal-foot', buttons.map((b) => h('button.btn' + (b.cls ? '.' + b.cls : ''), { onclick: () => { if (b.onclick?.() !== false) close(); }, disabled: b.disabled }, b.label))) : null));
  wrap._close = opts.locked ? null : close;
  root.append(wrap);
  return { el: wrap, close };
}
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const open = [...document.querySelectorAll('.modal-wrap:not(.out)')].pop();
  open?._close?.();
});

export function toast(msg, cls = '') {
  const t = h('div.toast' + (cls ? '.' + cls : ''), msg);
  $('#toasts').append(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3000);
}

/** Progress bar element. */
export const bar = (f, color = '#4ade80') => h('div.bar', h('div.bar-fill', { style: { width: `${Math.max(0, Math.min(1, f)) * 100}%`, background: color } }));

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Rich notification (level-ups, achievements, relics): icon tile, title and one supporting line. */
export function notify({ icon = '⭐', title, sub = '', cls = '', ms = 3800 }) {
  const t = h('div.toast.note' + (cls ? '.' + cls : ''), { role: 'status' }, h('span.note-icon', icon), h('span.note-txt', h('b', title), sub ? h('small', sub) : null));
  $('#toasts').append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}

/** Count a number up inside `el` (rewards). `fmt` turns the running value into text. */
export function countUp(el, to, { ms = 900, from = 0, fmt = (v) => Math.round(v).toLocaleString(), delay = 0 } = {}) {
  if (reducedMotion() || ms <= 0) { el.textContent = fmt(to); return; }
  el.textContent = fmt(from);
  let t0 = null;
  const step = (now) => {
    if (!el.isConnected) return;
    t0 ??= now + delay; const k = Math.min(1, Math.max(0, (now - t0) / ms)), e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Segmented control. options: [{ v, label, title? }]. Calls onpick(v) and moves the highlight. */
export function seg(options, value, onpick, cls = '') {
  const box = h('div.seg' + (cls ? '.' + cls : ''), { role: 'radiogroup' }, options.map((o) => h('button.seg-b' + (o.v === value ? '.on' : ''), { role: 'radio', 'aria-checked': String(o.v === value), title: o.title || '', 'data-v': String(o.v),
    onclick: (e) => { for (const b of box.children) { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); } onpick(o.v); } }, o.label)));
  return box;
}
