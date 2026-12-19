// OpenSteward, the installed application. This is what OpenSteward.exe runs (installer/shim/main.js hands over to it).
//
// One program does what start.bat, setup.bat and jarvis-gui.bat do in a source checkout:
//   - asks Windows for administrator once (the assistant's system monitor needs it; "No" still runs, with fewer readings)
//   - opens the guided setup in its own window when the assistant isn't set up yet (or with --setup, or from the tray)
//   - runs the assistant (src/index.js on the Node in runtime/) and brings them back within seconds if they stop
//   - opens their window (gui/main.js); closing it leaves them running, with an icon by the clock
//   - installs an update the assistant downloaded (the same installer, run quietly) and comes back on the new version
//
// Arguments: --setup (open setup), --hidden (no window: started with Windows), --no-elevate (don't ask for administrator).
// A path to the screen overlay's main file runs that instead (src/screen/overlay.js starts it with this same exe).
const { app, BrowserWindow, Tray, Menu, dialog, shell, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn, execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const NODE = path.join(ROOT, 'runtime', 'node.exe');
const ICON = path.join(ROOT, 'branding', 'icon.ico');
const ARGS = process.argv.slice(1);
const has = (flag) => ARGS.includes(flag);

// ---------- the screen overlay: its own small program, started with this exe ----------
const overlayDir = path.join(ROOT, 'tools', 'screen', 'overlay') + path.sep;
const overlayMain = ARGS.find((a) => !a.startsWith('--') && path.resolve(a).startsWith(overlayDir) && fs.existsSync(a));
if (overlayMain) {
  app.setName('OpenSteward overlay');
  app.setPath('userData', path.join(app.getPath('appData'), 'OpenSteward', 'overlay'));
  require(path.resolve(overlayMain));
} else main();

function main() {
  app.setName('OpenSteward');
  app.setPath('userData', path.join(app.getPath('appData'), 'OpenSteward', 'window'));
  const APP_DIR = path.join(ROOT, 'data', 'app');
  fs.mkdirSync(APP_DIR, { recursive: true });
  const APP_LOG = path.join(APP_DIR, 'app.log');
  const BOT_LOG = path.join(APP_DIR, 'assistant.log');
  const note = (line) => { try { fs.appendFileSync(APP_LOG, `${new Date().toISOString()} ${line}\n`); } catch { /* best effort */ } };

  // ---------- administrator ----------
  const isAdmin = () => { try { execFileSync('net', ['session'], { stdio: 'ignore', windowsHide: true }); return true; } catch { return false; } };
  if (!has('--no-elevate') && !isAdmin()) {
    const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;
    const list = [...ARGS.filter((a) => a !== '--no-elevate'), '--no-elevate'].map(quote).join(',');
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath ${quote(process.execPath)} -ArgumentList ${list} -Verb RunAs`], { windowsHide: true, stdio: 'ignore' });
    if (r.status === 0) { app.exit(0); return; } // the administrator copy carries on
    note('administrator was declined: running without it (the system monitor reads less)');
  }

  if (!app.requestSingleInstanceLock()) { app.exit(0); return; }

  const envText = () => { try { return fs.readFileSync(path.join(ROOT, '.env'), 'utf8'); } catch { return ''; } };
  const envValue = (key) => {
    const m = envText().match(new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*(.*)$`, 'm'));
    const raw = (m?.[1] ?? '').trim();
    const quoted = raw.match(/^(['"])(.*)\1/);
    return (quoted ? quoted[2] : raw.replace(/\s+#.*$/, '')).trim();
  };
  const assistantName = () => envValue('ASSISTANT_NAME') || 'your assistant';
  // Set up enough to run: named, a Discord login and someone to answer.
  const isSetUp = () => Boolean(envValue('ASSISTANT_NAME') && envValue('DISCORD_TOKEN') && envValue('OWNER_IDS'));

  const childEnv = (extra = {}) => {
    const env = { ...process.env, OPENSTEWARD_APP: '1', ...extra };
    delete env.ELECTRON_RUN_AS_NODE;
    const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'Path';
    env[key] = `${path.dirname(NODE)};${env[key] ?? ''}`;
    return env;
  };
  const appendLog = (file, buf) => {
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, `${file}.old`);
      fs.appendFileSync(file, buf);
    } catch { /* best effort */ }
  };

  // ---------- the assistant: started, watched, brought back ----------
  const bot = { proc: null, wanted: false, timer: null, quick: 0, state: 'stopped', startedAt: 0 };
  let quitting = false;
  let tray = null;
  let installing = false;

  function startAssistant() {
    if (bot.proc || !isSetUp()) return bot.proc ? 'started' : 'They aren\'t set up yet: open setup first.';
    bot.wanted = true;
    clearTimeout(bot.timer);
    bot.startedAt = Date.now();
    appendLog(BOT_LOG, `\n===== ${new Date().toISOString()} starting =====\n`);
    const p = spawn(NODE, ['src/index.js'], { cwd: ROOT, env: childEnv({ JARVIS_SUPERVISED: '1' }), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    bot.proc = p; bot.state = 'running';
    p.stdout.on('data', (b) => appendLog(BOT_LOG, b));
    p.stderr.on('data', (b) => appendLog(BOT_LOG, b));
    p.on('message', (m) => { if (m?.type === 'install-update' && typeof m.file === 'string') installUpdate(m.file); });
    p.on('error', (err) => { note(`the assistant couldn't be started: ${err.message}`); });
    p.on('exit', (code) => {
      bot.proc = null;
      const lived = Date.now() - bot.startedAt;
      note(`the assistant stopped (code ${code}) after ${Math.round(lived / 1000)} s`);
      if (quitting || !bot.wanted) { bot.state = 'stopped'; refreshTray(); return; }
      // Stopping is a restart (they restart themselves that way). Five stops in a row inside 20 s each means they can't start.
      bot.quick = lived < 20_000 ? bot.quick + 1 : 0;
      if (bot.quick >= 5) {
        bot.wanted = false; bot.state = 'failed'; bot.quick = 0; refreshTray();
        let tail = '';
        try { tail = fs.readFileSync(BOT_LOG, 'utf8').slice(-900).trim(); } catch { /* none */ }
        dialog.showMessageBox({ type: 'error', title: 'OpenSteward', message: `${assistantName()} keeps stopping right after starting.`, detail: `${tail}\n\nThe full log: ${BOT_LOG}`, buttons: ['Open setup', 'Close'], defaultId: 0 })
          .then((r) => { if (r.response === 0) openSetup(); });
        return;
      }
      bot.state = 'restarting'; refreshTray();
      bot.timer = setTimeout(startAssistant, 3000);
    });
    refreshTray();
    return 'started';
  }

  /** Asks the assistant to stop (they log it and tidy up), and ends them if they haven't within 6 seconds. */
  function stopAssistant() {
    bot.wanted = false;
    clearTimeout(bot.timer);
    const p = bot.proc;
    if (!p) return Promise.resolve();
    return new Promise((resolve) => {
      const hard = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, 6000);
      p.once('exit', () => { clearTimeout(hard); resolve(); });
      try { p.send({ type: 'quit', closing: quitting }); } catch { try { p.kill(); } catch { /* gone */ } }
    });
  }
  async function restartAssistant() { await stopAssistant(); bot.quick = 0; startAssistant(); }

  // ---------- setup: the guided setup's own window ----------
  const setup = { proc: null, win: null, url: '' };
  function setupWindow() {
    const url = setup.url;
    const win = new BrowserWindow({
      width: 1320, height: 900, minWidth: 960, minHeight: 640, title: 'OpenSteward setup', icon: ICON, backgroundColor: '#f6f8fb', autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, autoplayPolicy: 'no-user-gesture-required' },
    });
    setup.win = win;
    win.loadURL(url);
    // Links to the key pages, Discord's portal and the docs open in the browser, never in this window.
    const base = url.split('#')[0];
    win.webContents.setWindowOpenHandler(({ url: to }) => { if (/^https?:/i.test(to)) shell.openExternal(to); return { action: 'deny' }; });
    win.webContents.on('will-navigate', (e, to) => { if (!to.startsWith(base)) { e.preventDefault(); if (/^https?:/i.test(to)) shell.openExternal(to); } });
    // Closing the window ends setup (it carries on where it stopped next time). A download still running carries on,
    // and the icon by the clock opens the window again.
    win.on('closed', async () => {
      setup.win = null;
      if (!setup.proc) return;
      const key = (url.match(/#k=(.+)$/) ?? [])[1] ?? '';
      const jobs = await fetch(`${base}api/jobs?k=${encodeURIComponent(key)}`).then((r) => r.json()).catch(() => null);
      if (jobs && !jobs.current && !(jobs.queue ?? []).length && !setup.win) { try { setup.proc?.kill(); } catch { /* gone */ } }
    });
  }
  function openSetup() {
    if (setup.win && !setup.win.isDestroyed()) { setup.win.show(); setup.win.focus(); return; }
    if (setup.proc) { if (setup.url) setupWindow(); return; }
    const urlFile = path.join(os.tmpdir(), `opensteward-setup-${process.pid}-${Date.now()}.url`);
    const p = spawn(NODE, [path.join('setup', 'server.mjs')], { cwd: ROOT, env: childEnv({ JARVIS_SETUP_NO_WINDOW: '1', JARVIS_SETUP_URL_FILE: urlFile }), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    setup.proc = p;
    let out = '';
    p.stdout.on('data', (b) => {
      out += String(b);
      let i;
      while ((i = out.indexOf('\n')) >= 0) {
        const line = out.slice(0, i).trim(); out = out.slice(i + 1);
        // Setup finished: the assistant starts here (in a source checkout it opens start.bat instead).
        if (line === '@@start-assistant') { bot.quick = 0; startAssistant(); }
      }
    });
    p.stderr.on('data', (b) => note(`setup: ${String(b).trim()}`));
    p.on('exit', () => {
      setup.proc = null; setup.url = '';
      try { fs.rmSync(urlFile, { force: true }); } catch { /* gone */ }
      if (setup.win && !setup.win.isDestroyed()) setup.win.destroy();
      setup.win = null;
      // Setup closed: their window opens when they are set up, and the app ends when there is nothing to run.
      if (quitting) return;
      if (isSetUp()) { startAssistant(); showWindow(); } else if (!BrowserWindow.getAllWindows().length) { dialog.showMessageBoxSync({ type: 'info', title: 'OpenSteward', message: 'Setup isn\'t finished yet.', detail: 'Open OpenSteward again any time to carry on where you stopped.' }); quit(); }
    });
    const started = Date.now();
    const wait = setInterval(() => {
      if (!setup.proc) { clearInterval(wait); return; }
      let url = '';
      try { url = fs.readFileSync(urlFile, 'utf8').trim(); } catch { /* not yet */ }
      if (!url) {
        if (Date.now() - started > 30_000) { clearInterval(wait); note('setup did not come up in 30 s'); try { p.kill(); } catch { /* gone */ } dialog.showErrorBox('OpenSteward', `Setup couldn't start. See ${APP_LOG}`); }
        return;
      }
      clearInterval(wait);
      setup.url = url;
      setupWindow();
    }, 200);
  }

  // ---------- the assistant's window ----------
  let gui = null;
  function showWindow() {
    if (!gui) return;
    const w = gui.current();
    if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); } else gui.open();
  }

  // ---------- the icon by the clock ----------
  // The same registry entry the installer's "start when I sign in" box writes (installer/OpenSteward.iss).
  const LOGIN = { name: 'OpenSteward', path: process.execPath, args: ['--hidden'] };
  const startsWithWindows = () => app.getLoginItemSettings(LOGIN).openAtLogin;
  function refreshTray() {
    if (!tray) return;
    const name = assistantName();
    const label = { running: `${name} is running`, restarting: `${name} is restarting…`, failed: `${name} couldn't start`, stopped: isSetUp() ? `${name} is stopped` : 'Not set up yet' }[bot.state];
    tray.setToolTip(`OpenSteward: ${label}`);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label, enabled: false },
      { type: 'separator' },
      { label: `Open ${name}'s window`, enabled: isSetUp(), click: showWindow },
      { label: 'Setup…', click: openSetup },
      bot.proc ? { label: `Restart ${name}`, click: () => restartAssistant() } : { label: `Start ${name}`, enabled: isSetUp(), click: () => { bot.quick = 0; startAssistant(); } },
      { type: 'separator' },
      { label: 'Start with Windows', type: 'checkbox', checked: startsWithWindows(), click: (item) => app.setLoginItemSettings({ ...LOGIN, openAtLogin: item.checked }) },
      { label: 'Open their folder', click: () => shell.openPath(ROOT) },
      { type: 'separator' },
      { label: 'Quit OpenSteward', click: quit },
    ]));
  }

  async function quit() {
    if (quitting) return;
    quitting = true;
    note('quitting');
    try { setup.proc?.kill(); } catch { /* gone */ }
    await stopAssistant();
    tray?.destroy();
    app.exit(0);
  }

  // ---------- an update: the new installer, run quietly over this folder ----------
  async function installUpdate(file) {
    if (installing || !fs.existsSync(file)) return;
    installing = true;
    note(`installing the update ${file}`);
    quitting = true;
    try { setup.proc?.kill(); } catch { /* gone */ }
    await stopAssistant();
    // The installer waits for this program to end, lays the new version over the folder and starts it again.
    spawn(file, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/RELAUNCH', `/DIR=${ROOT}`], { detached: true, stdio: 'ignore', cwd: os.tmpdir() }).unref();
    tray?.destroy();
    app.exit(0);
  }

  // What gui/main.js asks of the application it runs inside.
  global.openSteward = {
    startAssistant: () => { bot.quick = 0; return startAssistant(); },
    register: (g) => { gui = g; },
  };

  app.on('second-instance', (_e, argv) => { if (argv.includes('--setup')) openSetup(); else if (isSetUp()) showWindow(); else openSetup(); });
  app.on('window-all-closed', () => { /* they keep running, with the icon by the clock */ });
  app.on('before-quit', (e) => { if (!quitting) { e.preventDefault(); quit(); } });

  require('./main.js');

  app.whenReady().then(() => {
    tray = new Tray(nativeImage.createFromPath(ICON));
    tray.on('click', () => { if (isSetUp()) showWindow(); else openSetup(); });
    refreshTray();
    setInterval(refreshTray, 30_000).unref?.();
    note(`OpenSteward started${isAdmin() ? ' as administrator' : ''} (${ARGS.join(' ') || 'no arguments'})`);
    if (!isSetUp() || has('--setup')) { openSetup(); if (isSetUp()) startAssistant(); return; }
    startAssistant();
    if (!has('--hidden')) showWindow();
  });
}
