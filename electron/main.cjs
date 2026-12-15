/**
 * Electron shell for Windows / macOS / Linux builds.
 *
 * The game uses ES modules, which Chromium refuses to load from file:// URLs,
 * so we register a privileged `app://` protocol that serves the www/ folder.
 */
const { app, BrowserWindow, protocol, net, shell, Menu, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const { pathToFileURL } = require('node:url');

const WWW = path.join(__dirname, '..', 'www');
// `stream` is Electron's privilege for <audio>/<video> on a custom scheme (the soundtrack is streamed, not decoded up front)
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const TYPES = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.glb': 'model/gltf-binary' };
/**
 * Answer a byte-range request from disk. net.fetch() on a file:// URL ignores the Range header and returns the whole
 * file with status 200. Measured in Electron 31: <audio> then fails with "Format error", so without this handler the
 * desktop build has no music at all; with it tracks play and seek (the battle track resumes after a boss). `m` is the match of /^bytes=(\d*)-(\d*)$/.
 */
function serveRange(file, m) {
  let size;
  try { size = fs.statSync(file).size; } catch { return new Response('Not found', { status: 404 }); }
  const start = m[1] ? +m[1] : Math.max(0, size - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status: 206, headers: {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes',
    'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
}

/** Only https:// links leave the app, and only to the system browser (never file:, smb:, custom schemes: on Windows
 *  shell.openExternal hands those to the OS, which can run programs or leak credentials). */
function openExternalSafe(url) {
  let u; try { u = new URL(url); } catch { return; }
  if (u.protocol === 'https:' && !u.username && !u.password) shell.openExternal(u.href);
}
const isGameUrl = (url) => { try { const u = new URL(url); return u.protocol === 'app:' && u.host === 'game'; } catch { return false; } };
/** Deny every permission the game does not use (default Electron behaviour is to grant them all). */
const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write']);

/**
 * Window state: size, position, maximised and full screen survive a restart (userData/window-state.json). A saved
 * position that is no longer on any display (a monitor was unplugged) is dropped so the window never opens off-screen.
 */
const STATE = () => path.join(app.getPath('userData'), 'window-state.json');
function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE(), 'utf8'));
    const ok = (v) => Number.isFinite(v);
    if (!ok(s.width) || !ok(s.height)) return {};
    const out = { width: Math.max(900, Math.min(10000, s.width)), height: Math.max(520, Math.min(10000, s.height)), maximized: !!s.maximized, fullscreen: !!s.fullscreen };
    if (ok(s.x) && ok(s.y)) {
      const { screen } = require('electron');
      const visible = screen.getAllDisplays().some(({ workArea: a }) => s.x + 80 > a.x && s.y + 40 > a.y && s.x + 80 < a.x + a.width && s.y < a.y + a.height - 40);
      if (visible) { out.x = s.x; out.y = s.y; }
    }
    return out;
  } catch { return {}; }
}
function keepState(win) {
  let t = null;
  const save = () => {
    if (win.isDestroyed()) return;
    const b = win.isMaximized() || win.isFullScreen() ? win.getNormalBounds() : win.getBounds();
    try { fs.writeFileSync(STATE(), JSON.stringify({ ...b, maximized: win.isMaximized(), fullscreen: win.isFullScreen() })); } catch { /* read-only profile: not fatal */ }
  };
  const soon = () => { clearTimeout(t); t = setTimeout(save, 400); };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, soon);
  win.on('close', () => { clearTimeout(t); save(); });
}

function createWindow() {
  const st = loadState();
  const win = new BrowserWindow({
    width: st.width || 1440, height: st.height || 860, x: st.x, y: st.y, minWidth: 900, minHeight: 520, show: false,
    backgroundColor: '#0f1a14', title: 'Slimefall TD', autoHideMenuBar: true,
    icon: path.join(WWW, 'icons', 'icon-512.png'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, webviewTag: false, navigateOnDragDrop: false, spellcheck: false },
  });
  if (st.maximized) win.maximize();
  if (st.fullscreen) win.setFullScreen(true);
  win.once('ready-to-show', () => win.show());          // no white flash before the first frame
  setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) win.show(); }, 4000);   // …but never stay hidden
  keepState(win);
  win.loadURL('app://game/index.html');
  // open external links (GitHub etc.) in the real browser
  win.webContents.setWindowOpenHandler(({ url }) => { openExternalSafe(url); return { action: 'deny' }; });
  // the window only ever shows the game: any other navigation (a link without target=_blank, a redirect, script) is
  // cancelled, and a web link goes to the real browser instead
  const stay = (e, url) => { if (!isGameUrl(url)) { e.preventDefault(); openExternalSafe(url); } };
  win.webContents.on('will-navigate', stay);
  win.webContents.on('will-redirect', stay);
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  win.on('enter-full-screen', () => win.setMenuBarVisibility(false));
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
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');
    if (range && (range[1] || range[2])) return serveRange(file, range);
    // a missing file must be an ordinary 404, not a rejected handler (the game treats absent models and tracks as optional)
    return net.fetch(pathToFileURL(file).toString()).catch(() => new Response('Not found', { status: 404 }));
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Game', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'quit' }] },
    { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'toggleDevTools' }] },
  ]));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
