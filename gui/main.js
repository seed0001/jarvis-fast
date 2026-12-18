// Jarvis's window (gui/). Runs on the Electron in tools/screen/electron; start it with jarvis-gui.bat.
// The page is gui/index.html: the areas down the left, the pages of the area across the top, the page itself in the
// center. It talks to Jarvis through gui-link.js (127.0.0.1:4662) with the token Jarvis writes to data/gui-token,
// read here fresh on every ask (it changes each time the assistant starts).
const { app, BrowserWindow, Menu, ipcMain, shell, protocol, net } = require('electron');
// draw on the RX 9070 XT, not the built-in graphics chip
app.commandLine.appendSwitch('force_high_performance_gpu');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const TOKEN_FILE = path.join(ROOT, 'data', 'gui-token');

// The water view's scenes (gui/scenes) and the libraries they draw with load as scene://app/<path>: a page opened from
// a file may not fetch files or import modules from other files, and these need both. Only these folders are served.
protocol.registerSchemesAsPrivileged([{ scheme: 'scene', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
const SERVED = ['scenes', 'node_modules/three', 'node_modules/@dgreenheck/ez-tree'].map((p) => path.join(__dirname, p) + path.sep);
function serveScene(request) {
  const rel = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(__dirname, rel));
  if (!SERVED.some((dir) => file.startsWith(dir))) return new Response('not served', { status: 404 });
  return net.fetch(pathToFileURL(file).href).then((r) => {
    if (!r.ok) return r;
    const headers = new Headers(r.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    if (file.endsWith('.js')) headers.set('Content-Type', 'text/javascript');
    return new Response(r.body, { status: r.status, headers });
  }, () => new Response('missing', { status: 404 }));
}

// The name the owner gave the assistant in setup (ASSISTANT_NAME in the project's .env): the window's title, and the name its
// notices come under. Only that one line is taken from the file.
function assistantName() {
  try {
    const m = fs.readFileSync(path.join(ROOT, '.env'), 'utf8').match(/^[ \t]*ASSISTANT_NAME[ \t]*=[ \t]*(.*)$/m);
    const raw = (m?.[1] ?? '').trim();
    const quoted = raw.match(/^(['"])(.*)\1/);
    return (quoted ? quoted[2] : raw.replace(/\s+#.*$/, '')).trim() || 'Assistant';
  } catch { return 'Assistant'; }
}
const NAME = assistantName();

Menu.setApplicationMenu(null);
// Windows shows an app's notices under its id: Home's alert notices come from "Jarvis".
app.setAppUserModelId(NAME);

ipcMain.handle('jarvis:token', () => { try { return fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch { return ''; } });
// Inside the installed application (gui/desktop.js) the application runs the assistant and decides when this window
// opens; in a source checkout this file is the whole program and start.bat runs the assistant.
const host = global.openSteward ?? null;
// Starting the assistant: the application does it, or their own start.bat (it asks Windows for administrator).
ipcMain.handle('jarvis:start', async () => {
  if (host) return host.startAssistant();
  const err = await shell.openPath(path.join(ROOT, 'start.bat')); return err || 'started';
});

let current = null;
function open() {
  if (current && !current.isDestroyed()) { current.show(); current.focus(); return; }
  // The name as it is now: in the installed application this file loads before setup has asked for it.
  const name = assistantName();
  app.setAppUserModelId(name);
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: name,
    icon: path.join(__dirname, '..', 'branding', 'icon.ico'),
    backgroundColor: '#f6f8fb',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') },
  });
  // The mic is the assistant's ears in this window, and desktop notices are Home's alerts (Home / Alerts turns them off): the page
  // may always have those two, and nothing else it asks for.
  const ses = win.webContents.session;
  const allowed = (p) => p === 'media' || p === 'notifications';
  ses.setPermissionRequestHandler((_wc, permission, done) => done(allowed(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed(permission));
  // A file the page saves (Analytics' spreadsheet) goes straight into Downloads, and the folder opens on it once it is there.
  ses.on('will-download', (_e, item) => {
    const to = path.join(app.getPath('downloads'), item.getFilename());
    item.setSavePath(to);
    item.once('done', (_d, state) => { if (state === 'completed') shell.showItemInFolder(to); });
  });
  current = win;
  win.on('closed', () => { if (current === win) current = null; });
  win.loadFile(path.join(__dirname, 'index.html'));
  // Links in the replies open in the browser, never inside this window.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
}

app.whenReady().then(() => {
  protocol.handle('scene', serveScene);
  if (!host) open();
});
if (host) host.register({ open, current: () => (current && !current.isDestroyed() ? current : null) });
else app.on('window-all-closed', () => app.quit());
