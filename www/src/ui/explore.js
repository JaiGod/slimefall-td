/**
 * ui/explore.js — Walk mode controls: the HUD toggle, keyboard / mouse / touch input, building and selecting
 * from the ground, and the on-screen prompts.
 *
 * The 3D side (walker, follow camera, avatar, sky) is render3d/explore/. This file owns the walker's persistent
 * state (position, heading, camera angles) so it survives graphics changes and trips back to the top view, and
 * feeds it input every frame. It talks to the HUD only through the HUD's existing public behaviour:
 *   hud.ui.placing / ghostAt() / tryPlace() / select() / deselect() / resize() / fieldWrap
 * so it works without any hook in hud.js.
 *
 * Controls (desktop): WASD or arrows move (camera-relative), Shift runs, drag with either mouse button to look,
 * wheel zooms the follow distance, E or Enter builds the shop's tower at the ghost / selects the tower you face,
 * V switches between Walk and the top-down view. Touch: a thumb stick on the left, drag anywhere else to look,
 * tap to build or select. The choice of view persists in profile.settings.view.
 */
import { h, $, modal, toast } from './dom.js';
import { audio } from '../audio.js';
import { ExploreView } from '../game/render3d/explore/index.js';

const LOOK = 0.0055, LOOK_TOUCH = 0.009, DRAG = 6;          // radians per pixel; pixels before a press becomes a drag
const KEYS = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r' };
const ICON_WALK = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M13.5 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM10.2 7.3l3.3-.5c.6-.1 1.2.2 1.5.7l1.6 2.7 2.3.9c.5.2.8.8.6 1.3-.2.5-.8.8-1.3.6l-2.6-1a1 1 0 0 1-.5-.4l-.6-1-1 3.6 2.3 2.4c.2.2.3.4.3.7l.6 4.6a1 1 0 0 1-2 .3l-.6-4.3-2.6-2.6-.9 2.4c0 .2-.2.3-.3.4L8 21.7a1 1 0 0 1-1.5-1.3l2.4-3.2 2-6.2-1.5.3-1.2 2.4a1 1 0 0 1-1.8-.9l1.4-2.9c.2-.3.5-.5.8-.6z"/></svg>';
const ICON_TOP = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20V6.5zm2 1.3v9.1l3-1.2V6.6L5 7.8zm5-1.2v9.1l4 1.7V8.3l-4-1.7zm6 1.7v9.1l3-1.2V6.1l-3 1.2z"/></svg>';

export class Explore {
  constructor(app, game, hud, renderer) {
    this.app = app; this.game = game; this.hud = hud; this.r = renderer; this.profile = app.profile;
    this.state = null; this.on = false; this.keys = new Set(); this.stick = { id: null, x: 0, y: 0 }; this.drag = null; this.promptT = 0; this.helpUntil = 0; this.promptKey = '';
    this.build(); this.bind();
    if (this.profile.settings.view === 'explore') this.set('explore', { quiet: true });
  }

  // ───────────── DOM ─────────────
  build() {
    const wrap = this.hud.fieldWrap;
    this.btn = h('button.tb.xp-btn', { 'aria-pressed': 'false', onclick: () => this.toggle() });
    const right = $('#topbar .tb-right'); right?.insertBefore(this.btn, right.lastElementChild);
    this.prompt = h('div.xp-prompt.hidden', { 'aria-live': 'polite' });
    this.knob = h('div.xp-knob');
    this.stickEl = h('div.xp-stick.hidden', { 'aria-hidden': 'true' }, this.knob);
    wrap.append(this.prompt, this.stickEl);
    this.paintButton();
  }

  paintButton() {
    const b = this.btn, on = this.on;
    b.innerHTML = `<span class="ico">${on ? ICON_TOP : ICON_WALK}</span><span class="xp-lbl">${on ? 'Top view' : 'Walk'}</span>`;
    b.title = on ? 'Back to the top-down view (V)' : 'Walk the battlefield in third person (V)';
    b.setAttribute('aria-label', on ? 'Top-down view' : 'Walk mode'); b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on);
  }

  // ───────────── switching ─────────────
  toggle() { this.set(this.on ? 'top' : 'explore'); }

  /** Switch view. Never restarts or pauses the game; in Classic 2D, offers to switch the graphics to 3D first. */
  set(view, { quiet = false } = {}) {
    if (view === 'explore' && !this.r?.is3d) {
      if (quiet) { this.apply('top'); return; }        // remembered Walk, but this session runs in 2D: start in 2D quietly
      const retro = this.profile.settings.retro;
      modal('Walk mode needs 3D', h('p', retro ? 'Walk mode is drawn in 3D. Retro pixel mode and Classic 2D draw the field flat. Switch to 3D graphics and turn retro mode off?' : 'Walk mode is drawn in 3D, and Classic 2D draws the field flat. Switch the graphics to 3D? (You can change it back in Settings, Graphics.)'),
        [{ label: 'Not now' }, { label: 'Switch to 3D', cls: 'primary', onclick: () => { if (retro) this.profile.settings.retro = false; this.profile.settings.view = 'explore'; this.app.setGfx('3d'); } }]);
      return;
    }
    this.profile.settings.view = view; this.app.save();
    this.apply(view);
  }

  apply(view) {
    const r = this.r, on = view === 'explore' && !!r?.is3d;
    if (on && !this.state) this.state = ExploreView.spawn(this.game, r.ctx?.env);
    this.on = on; this.keys.clear(); this.zeroInput();
    r?.setView?.(on ? 'explore' : 'top', this.state);
    if (on && !this.helpShown) this.showHelp();
    this.hud.fieldWrap.classList.toggle('explore', on);
    this.hud.resize();                                  // Walk fills the whole play area; the top view is the 16:9 field
    this.stickEl.classList.toggle('hidden', !(on && this.touch));
    if (!on) { this.prompt.classList.add('hidden'); this.promptKey = ''; this.endDrag(); if (this.state) this.state.face = null; }
    this.paintButton();
  }

  /** A new renderer was built (graphics setting changed mid-game). */
  onRenderer(r) { this.r = r; this.apply(this.profile.settings.view === 'explore' && r.is3d ? 'explore' : 'top'); }

  /** The controls, shown in the prompt pill for the first seconds of the first walk of a game. */
  showHelp() { this.helpShown = true; this.helpUntil = performance.now() + 8000; }

  // ───────────── input ─────────────
  zeroInput() { const i = this.state?.input; if (i) { i.fwd = i.side = 0; i.run = false; } this.stick.id = null; this.knob.style.transform = ''; }
  blocked(e) { return !!$('.modal-wrap') || (e && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)); }

  bind() {
    const wrap = this.hud.fieldWrap, isCanvas = (e) => e.target?.tagName === 'CANVAS' && wrap.contains(e.target);
    this.onKeyDown = (e) => {
      if (e.key === 'Shift') this.shift = true;
      if (this.blocked(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyV' && !e.repeat) { e.preventDefault(); this.toggle(); return; }
      if (!this.on) return;
      if (KEYS[e.code]) { this.keys.add(KEYS[e.code]); if (e.code.startsWith('Arrow')) e.preventDefault(); }
      else if ((e.code === 'KeyE' || (e.key === 'Enter' && !['BUTTON', 'A'].includes(e.target?.tagName))) && !e.repeat) { e.preventDefault(); this.act(e.shiftKey); }
    };
    this.onKeyUp = (e) => { if (e.key === 'Shift') this.shift = false; if (KEYS[e.code]) this.keys.delete(KEYS[e.code]); };
    this.onBlur = () => { this.shift = false; this.keys.clear(); this.zeroInput(); this.endDrag(); };
    // look: a press on the field that moves more than a few pixels is a drag; it must not also build or select,
    // so its release is swallowed before the HUD (which listens on window, bubbling) ever sees it
    this.onDown = (e) => {
      if (e.pointerType === 'touch') this.setTouch(true);
      if (!this.on || !isCanvas(e) || this.drag) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, touch: e.pointerType === 'touch' };
    };
    this.onMove = (e) => {
      const d = this.drag; if (!d || e.pointerId !== d.id || !this.on) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < DRAG) return;
      d.moved = true;
      const k = d.touch ? LOOK_TOUCH : LOOK, inp = this.state.input;
      inp.lookX += (e.clientX - (d.lx ?? d.x)) * k; inp.lookY += (e.clientY - (d.ly ?? d.y)) * k * 0.8;
      d.lx = e.clientX; d.ly = e.clientY;
    };
    this.onUp = (e) => {
      const d = this.drag; if (!d || e.pointerId !== d.id) return;
      this.drag = null;
      if (d.moved) { e.stopImmediatePropagation(); }
    };
    this.onWheel = (e) => { if (!this.on || !isCanvas(e)) return; e.preventDefault(); this.state.input.zoom += Math.max(-0.4, Math.min(0.4, e.deltaY * 0.0011)); };
    this.onMenu = (e) => { if (this.on && isCanvas(e)) e.preventDefault(); };
    window.addEventListener('keydown', this.onKeyDown); window.addEventListener('keyup', this.onKeyUp); window.addEventListener('blur', this.onBlur);
    window.addEventListener('pointerdown', this.onDown, true); window.addEventListener('pointermove', this.onMove, true);
    window.addEventListener('pointerup', this.onUp, true); window.addEventListener('pointercancel', this.onUp, true);
    wrap.addEventListener('wheel', this.onWheel, { passive: false }); wrap.addEventListener('contextmenu', this.onMenu);
    // thumb stick: its own pointer, captured; its presses never reach the HUD (they would build at the ghost)
    const st = this.stickEl, R = 46;
    const stickAt = (e) => {
      const b = st.getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2;
      let x = (e.clientX - cx) / R, y = (e.clientY - cy) / R; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
      this.stick.x = x; this.stick.y = y; this.knob.style.transform = `translate(${x * R}px, ${y * R}px)`;
    };
    st.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); this.stick.id = e.pointerId; st.setPointerCapture(e.pointerId); stickAt(e); });
    st.addEventListener('pointermove', (e) => { if (e.pointerId === this.stick.id) stickAt(e); });
    const release = (e) => { if (e.pointerId !== this.stick.id) return; e.stopPropagation(); this.stick.id = null; this.stick.x = this.stick.y = 0; this.knob.style.transform = ''; };
    st.addEventListener('pointerup', release); st.addEventListener('pointercancel', release);
    if (window.matchMedia?.('(pointer: coarse)').matches) this.setTouch(true);
  }

  setTouch(on) { if (this.touch === on) return; this.touch = on; this.stickEl.classList.toggle('hidden', !(on && this.on)); }
  endDrag() { this.drag = null; }

  /** E / Enter: build the shop's tower at the ghost, or select (or let go of) the tower in front of the walker. */
  act(keep) {
    const hud = this.hud;
    if (hud.ui.placing) {
      const s = this.r.exploreSpot?.(); if (!s) return;
      hud.ghostAt(s.x, s.y); hud.keepPlacing = keep; hud.tryPlace(s.x, s.y); return;
    }
    const t = this.r.exploreFacing?.();
    if (!t) { if (hud.ui.selected) hud.deselect(); else toast('Walk up to a tower to select it', ''); return; }
    if (hud.ui.selected === t) hud.deselect(); else { audio.sfx('click'); hud.select(t); }
  }

  // ───────────── per frame ─────────────
  update(dt) {
    if (!this.on || !this.state) return;
    const inp = this.state.input, k = this.keys, hud = this.hud;
    if (this.blocked()) { inp.fwd = inp.side = 0; inp.run = false; }
    else {
      const sx = this.stick.x, sy = this.stick.y, sl = Math.hypot(sx, sy);
      inp.fwd = (k.has('f') ? 1 : 0) - (k.has('b') ? 1 : 0) - (sl > 0.18 ? sy : 0);
      inp.side = (k.has('r') ? 1 : 0) - (k.has('l') ? 1 : 0) + (sl > 0.18 ? sx : 0);
      inp.run = !!(this.shift || sl > 0.92);
    }
    // building: the ghost stands in front of the walker (snapped to the nearest buildable spot), and the walker faces it
    if (hud.ui.placing) {
      const s = this.r.exploreSpot?.();
      if (s) { hud.ghostAt(s.x, s.y); this.state.face = Math.atan2(s.y - this.state.y, s.x - this.state.x); }
    } else this.state.face = null;
    this.promptT -= dt; if (this.promptT <= 0) { this.promptT = 0.12; this.paintPrompt(); }
  }

  /** The pill at the bottom: what E / a tap does right now, or (for the first seconds in Walk) the controls. */
  paintPrompt() {
    const hud = this.hud, p = this.prompt, touch = this.touch, K = (k) => h('kbd', k);
    let parts = null, bad = false, key = '';
    if (hud.ui.placing) {
      const ok = hud.ui.ghost?.ok; bad = !ok; key = 'place' + ok + touch;
      parts = ok ? (touch ? ['Tap to build here'] : [K('E'), ' or click to build here']) : ['No room here: walk to open ground'];
    } else {
      const t = this.r.exploreFacing?.(), sel = t && hud.ui.selected === t;
      if (t && !(sel && touch)) { key = 'tower' + t.id + sel + touch; parts = touch ? [`Tap the ${t.def?.name || 'tower'} to select it`] : [K('E'), ` ${sel ? 'Close' : 'Select'} ${t.def?.name || 'tower'}`]; }
      else if (performance.now() < this.helpUntil) {
        key = 'help' + touch; p.classList.add('help');
        parts = touch ? ['Left thumb: walk · Drag: look · Tap: build or select'] : [K('WASD'), ' move  ', K('Shift'), ' run  ', K('Drag'), ' look  ', K('Wheel'), ' zoom  ', K('E'), ' build or select  ', K('V'), ' top view'];
      }
    }
    if (!key.startsWith('help')) p.classList.remove('help');
    p.classList.toggle('hidden', !parts); p.classList.toggle('bad', bad);
    if (parts && key !== this.promptKey) p.replaceChildren(...parts);
    this.promptKey = parts ? key : '';
  }

  destroy() {
    window.removeEventListener('keydown', this.onKeyDown); window.removeEventListener('keyup', this.onKeyUp); window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pointerdown', this.onDown, true); window.removeEventListener('pointermove', this.onMove, true);
    window.removeEventListener('pointerup', this.onUp, true); window.removeEventListener('pointercancel', this.onUp, true);
    this.btn.remove(); this.prompt.remove(); this.stickEl.remove();
    this.hud.fieldWrap?.classList.remove('explore');
  }
}
