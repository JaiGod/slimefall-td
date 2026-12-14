/**
 * renderer.js — picks the renderer for a game session.
 *
 * Both renderers expose the same interface, so the HUD and main loop never care which is live:
 *   attach(canvas) · resize(cssW, cssH, dpr, scale) · draw(dt, ui) · pick(clientX, clientY)
 *   pickTower(clientX, clientY) · dispose()
 *
 * 3D (WebGL2, three.js) is the default; the Canvas 2D renderer remains as the
 * "Classic 2D" setting and as the automatic fallback when WebGL2 is unavailable.
 */
import { Renderer } from './render.js';
import { Renderer3D } from './render3d/index.js';

let webgl2 = null;
export function hasWebGL2() {
  if (webgl2 == null) {
    // release the probe's context straight away: browsers cap live WebGL contexts, and the game and the title scene each need one
    try { const gl = document.createElement('canvas').getContext('webgl2'); webgl2 = !!gl; gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { webgl2 = false; }
  }
  return webgl2;
}

export function createRenderer(game, profile) {
  const want3d = (profile?.settings?.gfx || '3d') !== '2d' && !profile?.settings?.retro;
  if (want3d && hasWebGL2()) {
    try { return new Renderer3D(game, profile); } catch (e) { console.warn('3D renderer failed, falling back to 2D', e); }
  }
  return new Renderer(game, profile);
}
