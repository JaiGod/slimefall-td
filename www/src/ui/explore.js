/**
 * ui/explore.js — Walk mode controls: the HUD toggle, keyboard / mouse / touch / gamepad input, building and
 * selecting from the ground, the on-screen prompts, the Walk options panel and the FPS readout.
 *
 * The 3D side (walker physics, follow camera, avatar, sky) is render3d/explore/. This file owns the walker's
 * persistent state (position, height, heading, camera angles) so it survives graphics changes and trips back to the
 * top view, and feeds it input every frame. It talks to the HUD only through the HUD's public behaviour:
 *   hud.ui.placing / ghostAt() / tryPlace() / select() / deselect() / cancelPlace() / play() / pauseMenu() /
 *   startPlace() / refreshShop() / resize() / fieldWrap
 *
 * Controls
 *   Keyboard + mouse  WASD / arrows move (camera-relative) · Shift run · Space jump (hold for a higher jump) ·
 *                     drag to look (or click once with "mouse lock" on; Esc releases) · wheel zoom ·
 *                     E / Enter build at the ghost or select the tower you face · G start the wave ·
 *                     V Walk / top view · C board / tilted camera (top view) · F3 FPS readout
 *   Touch             thumb stick bottom-left (push to the rim to run) · Jump and Build buttons bottom-right ·
 *                     drag anywhere else to look · pinch to zoom · tap a tower to select it
 *   Gamepad           left stick move (full tilt or L3 runs) · right stick look · A / Cross jump ·
 *                     X / Square build or select · B / Circle cancel / close · Y / Triangle start the wave ·
 *                     LB / L1 zoom in, RB / R1 zoom out (LT / RT analogue) · D-pad ◀ ▶ pick a tower in the shop,
 *                     with a tower selected ◀ ▲ ▶ upgrade path 1 / 2 / 3 · View / Share: Walk ↔ top · Menu / Options: pause
 * Settings (profile.settings, missing = default): view 'top'|'explore', lookSens (1), invertY (false),
 * mouseLock (false), fps (false), autoQuality (true), camera 'board'|'tilted' (see docs/handoff/v22-walk.md).
 */
import { h, $, modal, toast, seg } from './dom.js';
import { audio } from '../audio.js';
import { ExploreView } from '../game/render3d/explore/index.js';

const LOOK = 0.0055, LOOK_TOUCH = 0.009, LOOK_LOCK = 0.0028, DRAG = 8;   // radians per pixel; pixels before a press becomes a drag
const PAD_LOOK = 3.2, PAD_DEAD = 0.16;                                       // rad/s at full tilt; radial dead zone
const KEYS = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r' };
const ICON_WALK = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M13.5 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM10.2 7.3l3.3-.5c.6-.1 1.2.2 1.5.7l1.6 2.7 2.3.9c.5.2.8.8.6 1.3-.2.5-.8.8-1.3.6l-2.6-1a1 1 0 0 1-.5-.4l-.6-1-1 3.6 2.3 2.4c.2.2.3.4.3.7l.6 4.6a1 1 0 0 1-2 .3l-.6-4.3-2.6-2.6-.9 2.4c0 .2-.2.3-.3.4L8 21.7a1 1 0 0 1-1.5-1.3l2.4-3.2 2-6.2-1.5.3-1.2 2.4a1 1 0 0 1-1.8-.9l1.4-2.9c.2-.3.5-.5.8-.6z"/></svg>';
const ICON_TOP = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20V6.5zm2 1.3v9.1l3-1.2V6.6L5 7.8zm5-1.2v9.1l4 1.7V8.3l-4-1.7zm6 1.7v9.1l3-1.2V6.1l-3 1.2z"/></svg>';
const ICON_GEAR = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M19.4 13a7.5 7.5 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-1.7-1L15 3.5h-4l-.4 2.5a7 7 0 0 0-1.7 1l-2.4-1-2 3.4L6.6 11a7.5 7.5 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 1.7 1l.3 2.5h4l.4-2.5a7 7 0 0 0 1.7-1l2.4 1 2-3.4-2.1-1.6zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg>';

/** Radial dead zone with rescale: no drift at rest, full range at the rim, smooth in between. */
function dead(x, y, dz = PAD_DEAD) {
  const l = Math.hypot(x, y); if (!(l > dz)) return [0, 0];
  const k = Math.min(1, (l - dz) / (1 - dz)) / l; return [x * k, y * k];
}

export class Explore {
  constructor(app, game, hud, renderer) {
    this.app = app; this.game = game; this.hud = hud; this.r = renderer; this.profile = app.profile;
    this.state = null; this.on = false; this.keys = new Set(); this.stick = { id: null, x: 0, y: 0 };
    this.looks = new Map();                 // pointer id → look drag { x, y, lx, ly, moved, touch }
    this.pinch = 0; this.promptT = 0; this.helpUntil = 0; this.promptKey = ''; this.locked = false;
    this.pad = { idx: -1, prev: [], run: false, name: '', active: false }; this.fpsT = 0;
    this.build(); this.bind();
    if (this.settings.view === 'explore') this.set('explore', { quiet: true });
    if (this.settings.fps) this.fpsEl.classList.remove('hidden');
  }
  get settings() { return this.profile.settings; }
  get sens() { const s = +this.settings.lookSens; return s > 0.05 && s < 10 ? s : 1; }

  // ───────────── DOM ─────────────
  build() {
    const wrap = this.hud.fieldWrap;
    this.btn = h('button.tb.xp-btn', { 'aria-pressed': 'false', onclick: () => this.toggle() });
    this.gear = h('button.tb.xp-gear.hidden', { onclick: () => this.options(), title: 'Walk and camera options', 'aria-label': 'Walk and camera options' });
    this.gear.innerHTML = ICON_GEAR;
    const right = $('#topbar .tb-right'); right?.insertBefore(this.btn, right.lastElementChild); right?.insertBefore(this.gear, this.btn);
    this.prompt = h('div.xp-prompt.hidden', { 'aria-live': 'polite' });
    this.knob = h('div.xp-knob');
    this.stickEl = h('div.xp-stick.hidden', { 'aria-hidden': 'true' }, this.knob);
    this.jumpEl = h('button.xp-jump.hidden', { 'aria-label': 'Jump', type: 'button' }, h('span', 'Jump'));
    this.actEl = h('button.xp-act.hidden', { 'aria-label': 'Build or select', type: 'button' }, h('span', 'Build'));
    this.cross = h('div.xp-cross.hidden', { 'aria-hidden': 'true' });
    this.fpsEl = h('div.xp-fps.hidden', { 'aria-hidden': 'true' });
    wrap.append(this.prompt, this.stickEl, this.jumpEl, this.actEl, this.cross, this.fpsEl);
    this.paintButton();
  }

  paintButton() {
    const b = this.btn, on = this.on;
    b.innerHTML = `<span class="ico">${on ? ICON_TOP : ICON_WALK}</span><span class="xp-lbl">${on ? 'Top view' : 'Walk'}</span>`;
    b.title = on ? 'Back to the top-down view (V)' : 'Walk the battlefield in third person (V)';
    b.setAttribute('aria-label', on ? 'Top-down view' : 'Walk mode'); b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on);
    this.gear.classList.toggle('hidden', !on);
  }

  /** Touch-only overlays: shown in Walk on touch screens. */
  paintTouch() {
    const t = this.on && this.touch;
    this.stickEl.classList.toggle('hidden', !t); this.jumpEl.classList.toggle('hidden', !t); this.actEl.classList.toggle('hidden', !t);
  }

  // ───────────── switching ─────────────
  toggle() { this.set(this.on ? 'top' : 'explore'); }

  /** Switch view. Never restarts or pauses the game; in Classic 2D, offers to switch the graphics to 3D first. */
  set(view, { quiet = false } = {}) {
    if (view === 'explore' && !this.r?.is3d) {
      if (quiet) { this.apply('top'); return; }
      const retro = this.settings.retro;
      modal('Walk mode needs 3D', h('p', retro ? 'Walk mode is drawn in 3D. Retro pixel mode and Classic 2D draw the field flat. Switch to 3D graphics and turn retro mode off?' : 'Walk mode is drawn in 3D, and Classic 2D draws the field flat. Switch the graphics to 3D? (You can change it back in Settings, Graphics.)'),
        [{ label: 'Not now' }, { label: 'Switch to 3D', cls: 'primary', onclick: () => { if (retro) this.settings.retro = false; this.settings.view = 'explore'; this.app.setGfx('3d'); } }]);
      return;
    }
    this.settings.view = view; this.app.save();
    this.apply(view);
  }

  apply(view) {
    const r = this.r, on = view === 'explore' && !!r?.is3d;
    if (on && !this.state) this.state = ExploreView.spawn(this.game, r.ctx?.env);
    this.on = on; this.keys.clear(); this.zeroInput(); this.endDrag();
    if (!on) this.unlock();
    r?.setView?.(on ? 'explore' : 'top', this.state);
    this.hookSounds();
    if (on && !this.helpShown) this.showHelp();
    this.hud.fieldWrap.classList.toggle('explore', on);
    this.hud.resize();                                  // Walk fills the whole play area; the top view is the 16:9 field
    this.paintTouch();
    if (!on) { this.prompt.classList.add('hidden'); this.promptKey = ''; if (this.state) this.state.face = null; }
    this.paintButton();
  }

  /** Jump / land sounds (audio.js ignores names it does not have; see docs/handoff/v22-walk.md). */
  hookSounds() {
    const x = this.r?.explore; if (!x || x.onJump) return;
    x.onJump = () => audio.sfx('jump');
    x.onLand = (v) => audio.sfx(v > 9 ? 'landHard' : 'land');
    x.onClimb = () => audio.sfx('climb');
  }

  /** A new renderer was built (graphics setting changed mid-game). */
  onRenderer(r) { this.r = r; this.apply(this.settings.view === 'explore' && r.is3d ? 'explore' : 'top'); }

  showHelp() { this.helpShown = true; this.helpUntil = performance.now() + 9000; }

  // ───────────── input ─────────────
  zeroInput() {
    const i = this.state?.input;
    if (i) { i.fwd = i.side = 0; i.run = false; i.jump = false; i.jumpPress = false; }
    this.stick.id = null; this.stick.x = this.stick.y = 0; this.knob.style.transform = '';
    this.jumpEl.classList.remove('down'); this.shift = false;
  }
  blocked(e) { return !!$('.modal-wrap') || (e && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)); }
  jump(down) { const i = this.state?.input; if (!i) return; if (down && !i.jump) i.jumpPress = true; i.jump = down; }

  bind() {
    const wrap = this.hud.fieldWrap, isCanvas = (e) => e.target?.tagName === 'CANVAS' && wrap.contains(e.target);
    const L = this.listeners = [];
    const on = (t, ev, fn, opt) => { t.addEventListener(ev, fn, opt); L.push([t, ev, fn, opt]); };
    // keyboard: capture phase, so Space jumps in Walk mode instead of reaching the HUD (where it starts the wave)
    on(window, 'keydown', (e) => {
      if (e.key === 'Shift') this.shift = true;
      if (e.code === 'F3') { e.preventDefault(); this.toggleFps(); return; }
      if (this.blocked(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyV' && !e.repeat) { e.preventDefault(); this.toggle(); return; }
      if (e.code === 'KeyC' && !e.repeat && !this.on && this.r?.is3d) { e.preventDefault(); this.setCamera(this.settings.camera === 'tilted' ? 'board' : 'tilted', true); return; }
      if (!this.on) return;
      if (e.code === 'Space') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) this.jump(true); return; }
      if (e.code === 'KeyG' && !e.repeat) { e.preventDefault(); this.hud.play?.(); return; }
      if (KEYS[e.code]) { this.keys.add(KEYS[e.code]); if (e.code.startsWith('Arrow')) e.preventDefault(); }
      else if ((e.code === 'KeyE' || (e.key === 'Enter' && !['BUTTON', 'A'].includes(e.target?.tagName))) && !e.repeat) { e.preventDefault(); this.act(e.shiftKey); }
    }, true);
    on(window, 'keyup', (e) => {
      if (e.key === 'Shift') this.shift = false;
      if (KEYS[e.code]) this.keys.delete(KEYS[e.code]);
      if (e.code === 'Space') { this.jump(false); if (this.on && !this.blocked(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }   // (a focused button would also fire on Space's keyup)
    }, true);
    // focus: a key held while the window loses focus never gets its keyup; release everything
    this.onBlur = () => { this.keys.clear(); this.zeroInput(); this.endDrag(); this.unlock(); };
    on(window, 'blur', this.onBlur);
    on(document, 'visibilitychange', () => { if (document.hidden) this.onBlur(); });
    // pointer lock (optional mouse look)
    on(document, 'pointerlockchange', () => { this.locked = document.pointerLockElement === this.r?.canvas; this.cross.classList.toggle('hidden', !this.locked); });
    on(document, 'pointerlockerror', () => { this.locked = false; });
    // look: a press on the field that moves more than a few pixels is a drag; it must not also build or select,
    // so its release is swallowed before the HUD (which listens on window, bubbling) ever sees it
    on(window, 'pointerdown', (e) => {
      if (e.pointerType === 'touch') this.setTouch(true); else if (e.pointerType === 'mouse') this.setTouch(false);
      if (!this.on || !isCanvas(e)) return;
      if (this.locked) { e.stopImmediatePropagation(); return; }
      if (this.looks.size >= 2) return;
      this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, touch: e.pointerType === 'touch' });
      if (this.looks.size === 2) { this.pinch = this.pinchDist(); for (const d of this.looks.values()) d.moved = true; }
    }, true);
    on(window, 'pointermove', (e) => {
      if (this.locked && this.on) { const k = LOOK_LOCK * this.sens, inp = this.state.input; inp.lookX += (e.movementX || 0) * k; inp.lookY += (e.movementY || 0) * k * 0.8 * (this.settings.invertY ? -1 : 1); return; }
      const d = this.looks.get(e.pointerId); if (!d || !this.on) return;
      if (this.looks.size === 2) {                                       // two fingers: pinch to zoom, no look
        d.lx = e.clientX; d.ly = e.clientY; const p = this.pinchDist();
        if (this.pinch > 0 && p > 0) this.state.input.zoom += Math.max(-0.3, Math.min(0.3, Math.log(this.pinch / p)));
        this.pinch = p; return;
      }
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG) return;
      d.moved = true;
      const k = (d.touch ? LOOK_TOUCH : LOOK) * this.sens, inp = this.state.input;
      inp.lookX += (e.clientX - d.lx) * k; inp.lookY += (e.clientY - d.ly) * k * 0.8 * (this.settings.invertY ? -1 : 1);
      d.lx = e.clientX; d.ly = e.clientY;
    }, true);
    const up = (e) => {
      if (this.locked && this.on && e.type === 'pointerup' && isCanvas(e)) { e.stopImmediatePropagation(); this.lockedClick(e); return; }
      const d = this.looks.get(e.pointerId); if (!d) return;
      this.looks.delete(e.pointerId); if (this.looks.size < 2) this.pinch = 0;
      if (!this.on) return;
      if (d.moved || e.type === 'pointercancel') { e.stopImmediatePropagation(); return; }
      // a mouse click with mouse lock on: take the lock (the click itself does nothing else)
      if (!d.touch && this.settings.mouseLock && !this.hud.ui.placing) { e.stopImmediatePropagation(); this.lock(); return; }
      // touch: building takes the Build button, so a stray tap while looking around never spends cash
      if (d.touch && this.hud.ui.placing) { e.stopImmediatePropagation(); toast('Press Build to build here', ''); }
    };
    on(window, 'pointerup', up, true); on(window, 'pointercancel', up, true);
    on(wrap, 'wheel', (e) => { if (!this.on || !isCanvas(e)) return; e.preventDefault(); this.state.input.zoom += Math.max(-0.4, Math.min(0.4, e.deltaY * 0.0011)); }, { passive: false });
    on(wrap, 'contextmenu', (e) => { if (this.on && isCanvas(e)) e.preventDefault(); });
    // thumb stick: its own pointer, captured; its presses never reach the HUD (they would build at the ghost)
    const st = this.stickEl;
    const stickAt = (e) => {
      const b = st.getBoundingClientRect(), R = b.width * 0.37, cx = b.left + b.width / 2, cy = b.top + b.height / 2;
      let x = (e.clientX - cx) / R, y = (e.clientY - cy) / R; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
      this.stick.x = x; this.stick.y = y; this.knob.style.transform = `translate(${x * R}px, ${y * R}px)`;
    };
    on(st, 'pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); if (this.stick.id != null) return; this.stick.id = e.pointerId; st.setPointerCapture?.(e.pointerId); stickAt(e); });
    on(st, 'pointermove', (e) => { if (e.pointerId === this.stick.id) stickAt(e); });
    const release = (e) => { if (e.pointerId !== this.stick.id) return; e.stopPropagation(); this.stick.id = null; this.stick.x = this.stick.y = 0; this.knob.style.transform = ''; };
    on(st, 'pointerup', release); on(st, 'pointercancel', release); on(st, 'lostpointercapture', release);
    // touch buttons: their presses never reach the field (no look drag, no build from the HUD's tap)
    const btn = (el, down, upFn) => {
      on(el, 'pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); el.setPointerCapture?.(e.pointerId); el.classList.add('down'); down(); });
      const u = (e) => { e.stopPropagation(); el.classList.remove('down'); upFn?.(); };
      on(el, 'pointerup', u); on(el, 'pointercancel', u); on(el, 'lostpointercapture', u);
      on(el, 'click', (e) => e.preventDefault()); on(el, 'contextmenu', (e) => e.preventDefault());
    };
    btn(this.jumpEl, () => this.jump(true), () => this.jump(false));
    btn(this.actEl, () => this.act(false));
    // gamepads
    on(window, 'gamepadconnected', (e) => { this.pad.idx = e.gamepad.index; this.pad.prev = []; this.pad.name = e.gamepad.id; toast('🎮 Controller connected', 'good'); if (this.on) this.showHelp(); });
    on(window, 'gamepaddisconnected', (e) => { if (e.gamepad.index === this.pad.idx) { this.pad.idx = -1; this.pad.active = false; this.zeroInput(); } });
    if (window.matchMedia?.('(pointer: coarse)').matches) this.setTouch(true);
  }

  pinchDist() { const [a, b] = [...this.looks.values()]; return a && b ? Math.hypot(a.lx - b.lx, a.ly - b.ly) : 0; }
  setTouch(on) { if (this.touch === on) return; this.touch = on; this.paintTouch(); this.promptKey = ''; }
  endDrag() { this.looks.clear(); this.pinch = 0; }

  lock() { const c = this.r?.canvas; if (!c?.requestPointerLock) return; try { const p = c.requestPointerLock(); p?.catch?.(() => {}); } catch { /* not allowed here */ } }
  unlock() { if (document.pointerLockElement) document.exitPointerLock?.(); this.locked = false; this.cross.classList.add('hidden'); }
  /** Click while the mouse is locked: build at the ghost, or select the tower under the crosshair. */
  lockedClick(e) {
    if (this.hud.ui.placing) { this.act(e.shiftKey); return; }
    const c = this.r.canvas.getBoundingClientRect(), t = this.r.pickTower(c.left + c.width / 2, c.top + c.height / 2) || this.r.exploreFacing?.();
    if (!t) { if (this.hud.ui.selected) this.hud.deselect(); return; }
    if (this.hud.ui.selected === t) this.hud.deselect(); else { audio.sfx('click'); this.hud.select(t); }
  }

  /** E / Enter / X / Build: build the shop's tower at the ghost, or select (or let go of) the tower in front of the walker. */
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

  cancel() {
    const hud = this.hud;
    if (hud.ui.offering) hud.endOffering?.(); else if (hud.ui.placing) hud.cancelPlace(); else if (hud.ui.selected) hud.deselect();
  }

  // ───────────── gamepad ─────────────
  /** Poll the Gamepad API (it has no events for buttons). Xbox and PlayStation pads both report the "standard" layout. */
  pollPad(dt) {
    const P = this.pad, list = navigator.getGamepads?.(); if (!list) return null;
    let gp = P.idx >= 0 ? list[P.idx] : null;
    if (!gp?.connected) { gp = null; for (const g of list) if (g?.connected && g.buttons?.length >= 10) { gp = g; P.idx = g.index; P.prev = []; break; } }
    if (!gp) { P.active = false; return null; }
    const b = gp.buttons, v = (i) => (b[i] ? b[i].value || (b[i].pressed ? 1 : 0) : 0), pr = (i) => !!b[i]?.pressed;
    const edge = (i) => pr(i) && !P.prev[i];
    const ax = gp.axes || [];
    const [lx, ly] = dead(ax[0] || 0, ax[1] || 0), [rx, ry] = dead(ax[2] || 0, ax[3] || 0);
    let any = lx || ly || rx || ry; for (let i = 0; i < b.length; i++) if (pr(i)) { any = true; break; }
    if (any && !P.active) { P.active = true; this.promptKey = ''; }
    const hud = this.hud, blocked = this.blocked();
    if (!blocked) {
      if (edge(8)) this.toggle();                                     // View / Share / Select
      if (edge(9)) hud.pauseMenu?.();                                 // Menu / Options / Start
      if (edge(3)) hud.play?.();                                      // Y / Triangle
    } else if (edge(1)) [...document.querySelectorAll('.modal-wrap:not(.out)')].pop()?._close?.();   // B closes a dialog
    const out = { fwd: 0, side: 0, run: false };
    if (this.on && !blocked && this.state) {
      const inp = this.state.input, inv = this.settings.invertY ? -1 : 1, s = this.sens;
      out.fwd = -ly; out.side = lx;
      if (edge(10)) P.run = !P.run; if (!ly && !lx) P.run = false;     // L3 toggles running until the stick rests
      out.run = P.run || Math.hypot(lx, ly) > 0.94;
      // response curve: precise near the centre, fast at full tilt
      inp.lookX += Math.sign(rx) * rx * rx * PAD_LOOK * s * dt; inp.lookY += Math.sign(ry) * ry * ry * PAD_LOOK * 0.7 * s * dt * inv;
      inp.zoom += ((pr(5) ? 1 : 0) - (pr(4) ? 1 : 0) + v(7) - v(6)) * 1.4 * dt;
      if (edge(0)) this.jump(true); else if (!pr(0) && P.prev[0]) this.jump(false);
      if (edge(2)) this.act(false);
      if (edge(1)) this.cancel();
      const t = hud.ui.selected;
      const mine = !t || !this.app.net || (t.owner || 0) === this.app.net.me;    // online: a friend's tower is read-only
      if (t && !t.hero && mine) { for (const [btnI, path] of [[14, 0], [12, 1], [15, 2]]) if (edge(btnI) && this.game.cmd('upgrade', { tower: t.id, path, player: this.game.activePlayer })) { audio.sfx('upgrade'); hud.refreshShop?.(); } }
      else if (!t && (edge(14) || edge(15))) this.cycleShop(edge(15) ? 1 : -1);
    }
    for (let i = 0; i < b.length; i++) P.prev[i] = pr(i);
    return out;
  }

  /** D-pad: pick the previous / next tower card in the open shop tab and start placing it. */
  cycleShop(dir) {
    const cards = [...document.querySelectorAll('.card[data-id]:not([disabled])')].filter((c) => c.offsetParent);
    if (!cards.length) return;
    const ids = cards.map((c) => c.dataset.id), i = ids.indexOf(this.hud.ui.placing);
    const next = ids[(i < 0 ? (dir > 0 ? 0 : ids.length - 1) : (i + dir + ids.length) % ids.length)];
    audio.sfx('click'); this.hud.startPlace(next);
  }

  // ───────────── options ─────────────
  setCamera(style, say) {
    this.settings.camera = style; this.app.save();
    this.r?.setCameraStyle?.(style);
    if (say) toast(style === 'tilted' ? 'Camera: tilted, with the sky (C)' : 'Camera: board view (C)');
  }
  toggleFps() { this.settings.fps = !this.settings.fps; this.app.save(); this.fpsEl.classList.toggle('hidden', !this.settings.fps); }

  options() {
    const S = this.settings, row = (label, ctl, sub) => h('div.xp-opt', h('div.xp-opt-l', h('b', label), sub ? h('small', sub) : null), ctl);
    const tog = (key, def, after) => seg([{ v: 'off', label: 'Off' }, { v: 'on', label: 'On' }], (S[key] ?? def) ? 'on' : 'off', (v) => { S[key] = v === 'on'; this.app.save(); after?.(S[key]); });
    const sens = h('input', { type: 'range', min: '0.3', max: '3', step: '0.05', value: String(this.sens), 'aria-label': 'Look sensitivity',
      oninput: (e) => { S.lookSens = +e.target.value; out.textContent = (+e.target.value).toFixed(2) + '×'; this.app.save(); } });
    const out = h('span.xp-val', this.sens.toFixed(2) + '×');
    modal('Walk and camera', h('div.xp-opts',
      row('Look sensitivity', h('div.xp-range', sens, out), 'Mouse, touch and right stick'),
      row('Invert look up / down', tog('invertY', false)),
      row('Mouse lock', tog('mouseLock', false, (v) => { if (!v) this.unlock(); }), 'Click the field to capture the mouse; Esc releases it'),
      row('Gameplay camera', seg([{ v: 'board', label: 'Board' }, { v: 'tilted', label: 'Tilted + sky' }], S.camera === 'tilted' ? 'tilted' : 'board', (v) => this.setCamera(v)), 'Top view framing (C)'),
      row('Adaptive quality', tog('autoQuality', true, () => this.r?.quality?.reset?.()), 'Lowers resolution, shadows and glow when frames are slow'),
      row('FPS readout', tog('fps', false, (v) => this.fpsEl.classList.toggle('hidden', !v)), 'F3')),
    [{ label: 'Done', cls: 'primary' }], { cls: 'xp-modal' });
  }

  // ───────────── per frame ─────────────
  update(dt) {
    const pad = this.pollPad(dt);
    this.paintFps(dt);
    if (!this.on || !this.state) return;
    const inp = this.state.input, k = this.keys, hud = this.hud;
    if (this.blocked()) { inp.fwd = inp.side = 0; inp.run = false; inp.jump = false; }
    else {
      const sx = this.stick.x, sy = this.stick.y, sl = Math.hypot(sx, sy), st = sl > 0.15 ? Math.min(1, (sl - 0.15) / 0.85) / sl : 0;
      inp.fwd = (k.has('f') ? 1 : 0) - (k.has('b') ? 1 : 0) - sy * st + (pad?.fwd || 0);
      inp.side = (k.has('r') ? 1 : 0) - (k.has('l') ? 1 : 0) + sx * st + (pad?.side || 0);
      inp.run = !!(this.shift || sl > 0.92 || pad?.run);
    }
    if (hud.ui.placing) {
      const s = this.r.exploreSpot?.();
      if (s) { hud.ghostAt(s.x, s.y); this.state.face = Math.atan2(s.y - this.state.y, s.x - this.state.x); }
    } else this.state.face = null;
    this.promptT -= dt; if (this.promptT <= 0) { this.promptT = 0.12; this.paintPrompt(); }
  }

  paintFps(dt) {
    if (!this.settings.fps) return;
    this.fpsT -= dt; if (this.fpsT > 0) return; this.fpsT = 0.5;
    const p = this.r?.perf;
    this.fpsEl.textContent = p ? `${Math.round(p.fps)} fps · ${p.ms.toFixed(1)} ms · Q${p.level}${p.auto ? '' : ' (fixed)'}` : '';
  }

  /** The pill at the bottom: what E / a tap does right now, or (for the first seconds in Walk) the controls. */
  paintPrompt() {
    const hud = this.hud, p = this.prompt, mode = this.pad.active ? 'pad' : this.touch ? 'touch' : 'kb', K = (k) => h('kbd', k);
    let parts = null, bad = false, key = '';
    const act = { pad: [K('X')], touch: ['Build'], kb: [K('E'), ' or click'] }[mode];
    if (hud.ui.placing) {
      const ok = hud.ui.ghost?.ok; bad = !ok; key = 'place' + ok + mode;
      parts = ok ? (mode === 'touch' ? ['Press Build to build here'] : [...act, ' to build here']) : ['No room here: walk to open ground'];
    } else {
      const t = this.r.exploreFacing?.(), sel = t && hud.ui.selected === t;
      if (t && !(sel && mode === 'touch')) { key = 'tower' + t.id + sel + mode; parts = mode === 'touch' ? [`Tap Select or the ${t.def?.name || 'tower'} to select it`] : [mode === 'pad' ? K('X') : K('E'), ` ${sel ? 'Close' : 'Select'} ${t.def?.name || 'tower'}`]; }
      else if (performance.now() < this.helpUntil) {
        key = 'help' + mode; p.classList.add('help');
        parts = mode === 'touch' ? ['Left thumb: walk · Jump · Drag: look · Pinch: zoom · Build / Select']
          : mode === 'pad' ? [K('L'), ' move  ', K('R'), ' look  ', K('A'), ' jump  ', K('X'), ' build/select  ', K('B'), ' cancel  ', K('LB RB'), ' zoom  ', K('Y'), ' wave  ', K('View'), ' top view']
            : [K('WASD'), ' move  ', K('Shift'), ' run  ', K('Space'), ' jump  ', K('Drag'), ' look  ', K('E'), ' build/select  ', K('G'), ' wave  ', K('V'), ' top view'];
      }
    }
    if (!key.startsWith('help')) p.classList.remove('help');
    p.classList.toggle('hidden', !parts); p.classList.toggle('bad', bad);
    if (parts && key !== this.promptKey) p.replaceChildren(...parts);
    this.promptKey = parts ? key : '';
    this.actEl.firstChild.textContent = hud.ui.placing ? 'Build' : 'Select';
  }

  destroy() {
    for (const [t, ev, fn, opt] of this.listeners) t.removeEventListener(ev, fn, opt);
    this.listeners = [];
    this.unlock();
    if (this.r?.explore) { this.r.explore.onJump = this.r.explore.onLand = this.r.explore.onClimb = null; }
    for (const el of [this.btn, this.gear, this.prompt, this.stickEl, this.jumpEl, this.actEl, this.cross, this.fpsEl]) el.remove();
    this.hud.fieldWrap?.classList.remove('explore');
  }
}
