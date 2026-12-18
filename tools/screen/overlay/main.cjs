// The overlay (step 6): a see-through, click-through window over the whole screen that shows what the agent is about
// to do (a ring or box on the target, a short caption), and in teaching mode an arrow to where the user should click.
//
// It runs as its own Electron process, driven by JSON lines over a local socket (src/overlay.js listens on
// 127.0.0.1, the port comes as --port=N), so the app and the plain Node scripts use the same one. Not stdin: reading
// stdin in Electron's main process on Windows stalls its event loop (measured: the page never finished loading). Coordinates come in as real screen pixels (what eyes-hands uses) and are turned into the
// window's own units here.
//
// It never takes the focus, never gets the mouse (clicks fall through to the app under it), and is left out of
// screen captures (Windows' "exclude from capture"), so the agent's own eyes (the change-watcher, the vision model's
// pictures) never see it. --visible-to-capture turns that off, for the placement test only.
const { app, BrowserWindow, screen } = require('electron');
const path = require('node:path');
const net = require('node:net');
const readline = require('node:readline');

const visibleToCapture = process.argv.includes('--visible-to-capture');
const port = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7));
app.disableHardwareAcceleration(); // a transparent full-screen window is cheaper and steadier without the GPU here
let win = null;
const sock = net.connect(port, '127.0.0.1');
sock.on('error', () => app.quit());
sock.on('close', () => app.quit()); // the driver went away: so does the overlay
const out = (o) => { try { sock.write(JSON.stringify(o) + '\n'); } catch {} };

process.on('uncaughtException', (e) => { out({ event: 'error', message: String(e?.stack ?? e) }); });
process.on('unhandledRejection', (e) => { out({ event: 'error', message: String(e?.stack ?? e) }); });
app.whenReady().then(() => {
  const d = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    transparent: true, frame: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false,
    alwaysOnTop: true, show: false, backgroundColor: '#00000000', title: '', enableLargerThanScreen: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  if (!visibleToCapture) win.setContentProtection(true); // Windows 10 2004+: WDA_EXCLUDEFROMCAPTURE
  win.loadFile(path.join(__dirname, 'overlay.html'));
  win.webContents.once('did-finish-load', () => {
    win.showInactive();
    // Windows fits a new window into the work area (measured: 72 px short, the taskbar). Set again once shown, so the
    // overlay (and the rim round the screen) covers the whole screen, the taskbar too.
    win.setBounds(d.bounds);
    out({ event: 'ready', scale: d.scaleFactor, bounds: d.bounds, excluded_from_capture: !visibleToCapture });
  });
});

// Screen pixels -> this window's units.
function dip(p) { if (!p) return p; const q = screen.screenToDipPoint({ x: p[0], y: p[1] }); const b = win.getBounds(); return [q.x - b.x, q.y - b.y]; }
function dipBox(r) { if (!r) return r; const a = dip([r[0], r[1]]), b = dip([r[0] + r[2], r[1] + r[3]]); return [a[0], a[1], b[0] - a[0], b[1] - a[1]]; }

readline.createInterface({ input: sock }).on('line', async (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (!win) return;
  if (m.op === 'quit') { app.quit(); return; }
  if (m.op === 'snapshot') { // the overlay's own drawing, for checks (it is hidden from screen captures)
    const img = await win.webContents.capturePage();
    require('node:fs').writeFileSync(m.path, img.toPNG());
    out({ id: m.id, ok: true, path: m.path });
    return;
  }
  if (m.op === 'show') m.items = (m.items ?? []).map((it) => ({ ...it, at: dip(it.at), to: dip(it.to), box: dipBox(it.box) }));
  win.webContents.send('overlay', m);
  win.moveTop(); // stay above windows that came up since
  if (m.id) out({ id: m.id, ok: true });
});
