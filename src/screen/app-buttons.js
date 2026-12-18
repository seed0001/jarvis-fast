// App buttons: voice control of any app by its buttons, the way the browser tool numbers a page's links.
// "Open Discord" -> "open stream" -> "choose screen 1" -> "go live": each step finds the app's buttons in the list
// Windows keeps for screen readers (UI Automation), shows a number beside each one on the overlay, and presses the
// one meant, by name or by number, with Windows' own action for it (press, select, toggle, open). It never moves the
// mouse, types keys, takes a screenshot or watches the keyboard, and it doesn't use eyes-hands or the screen models:
// tools/screen/app-buttons.ps1 does the Windows side (that's the whole of it, readable in one page).
//
// What was done since the app was opened can be saved under a name and run again ("save that as go live"), as an
// app routine: data/app-routines/<name>.json, one step per line, each a button by its name in a window by its program.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { ROOT, DATA } from './paths.js';

const SCRIPT = path.join(ROOT, 'tools', 'screen', 'app-buttons.ps1');
const ROUTINES = path.join(path.dirname(DATA), 'app-routines');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NOT_APPS = /^(OpenSteward|claude|NVIDIA Overlay|TextInputHost|ShellExperienceHost|SearchHost|StartMenuExperienceHost)$/i;

// ---------------------------------------------------------------- the Windows side (one PowerShell, kept running)
let proc = null, ready = null, next = 1;
const waiting = new Map();
function service() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    proc = p;
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', (e) => { ready = null; reject(e); });
    p.on('exit', (code) => {
      for (const w of waiting.values()) w.reject(new Error(`the app-buttons helper stopped (${code})${err ? `: ${err.trim().slice(-300)}` : ''}`));
      waiting.clear(); proc = null; ready = null;
    });
    createInterface({ input: p.stdout }).on('line', (line) => {
      let m; try { m = JSON.parse(line.replace(/^\uFEFF/, '')); } catch { return; }
      if (m.event === 'ready') return resolve();
      const w = waiting.get(m.id); if (!w) return;
      waiting.delete(m.id); clearTimeout(w.timer);
      if (m.ok) w.resolve(m); else w.reject(new Error(m.error || 'failed'));
    });
  });
  return ready;
}
async function call(op, args = {}, timeoutMs = 30_000) {
  await service();
  const id = next++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${op} took over ${timeoutMs / 1000} s`)); }, timeoutMs);
    waiting.set(id, { resolve, reject, timer });
    proc.stdin.write(JSON.stringify({ id, op, ...args }) + '\n');
  });
}
export function stop() { try { proc?.stdin.end(); proc?.kill(); } catch {} proc = null; ready = null; }

// ---------------------------------------------------------------- windows
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
// Store apps (Calculator, Settings) all run in ApplicationFrameHost: for them the window's title is the app's name.
const appName = (w) => (/^ApplicationFrameHost$/i.test(w.process ?? '') ? w.title : w.process);
export async function windows() { return (await call('windows')).windows.filter((w) => !NOT_APPS.test(w.process ?? '') && w.title !== 'Program Manager'); }
/** The window of an app by its program or a word of its title ("discord", "brave", "settings"); none given: the top one. */
async function findWindow(app, { timeoutMs = 0 } = {}) {
  const want = norm(app);
  for (const until = Date.now() + timeoutMs; ;) {
    const list = await windows();
    const hit = !want ? list[0]
      : list.find((w) => norm(w.process) === want) ?? list.find((w) => norm(w.process).includes(want))
        ?? list.find((w) => norm(w.title).split(' ').includes(want)) ?? list.find((w) => norm(w.title).includes(want));
    if (hit) return hit;
    if (Date.now() >= until) throw new Error(want ? `no open window for "${app}" (open: ${list.slice(0, 8).map((w) => w.process).join(', ') || 'none'})` : 'no app window is open');
    await sleep(400);
  }
}

// ---------------------------------------------------------------- the buttons, numbered
let overlayOf = () => null;
export function setOverlay(fn) { overlayOf = fn; }
let last = null; // { win, buttons, at }

async function listFor(win, max = 150) {
  const raw = (await call('list', { hwnd: win.hwnd, max: 400 }, 45_000)).buttons ?? [];
  // only what can be done something with; same name and kind in the same place once
  const seen = new Set();
  const buttons = raw.filter((b) => b.can?.length && b.enabled !== false).filter((b) => {
    const k = `${b.name}|${b.kind}|${b.box.join(',')}`; if (seen.has(k)) return false; seen.add(k); return true;
  }).slice(0, max);
  last = { win, buttons, at: Date.now() };
  return buttons;
}

function badges(buttons, ms = 15_000) {
  const o = overlayOf();
  if (!o) return;
  o.show(buttons.map((b, i) => ({ kind: 'badge', box: b.box, label: String(i + 1) })), { ms }).catch(() => {});
}

const listText = (win, buttons) => `${appName(win)} ("${win.title}"), ${buttons.length} buttons:\n`
  + buttons.map((b, i) => `${i + 1}. ${b.name || '(no name)'} [${b.kind}${b.can.includes('fill') && b.kind === 'box' ? ', fill' : ''}]`).join('\n');

// Words people say for things whose button says something else.
const SAYS = [
  [/\b(stream|screen ?share|share (my |the )?screen|go live|start (a |the )?stream)\b/, 'share your screen'],
  [/\bcamera on|\bturn on (my |the )?camera|\bvideo on\b/, 'turn on camera'],
  [/\bhang up|\bleave (the )?call|\bleave voice\b/, 'disconnect'],
  [/\bsettings\b/, 'settings'],
];
/** The button meant by "target" (a number from the list, or words): { pick } when clear, else { choices }. */
export function match(target, buttons) {
  const t = String(target ?? '').trim();
  const num = t.match(/^(?:number |button |#)?(\d+)$/i);
  if (num) { const b = buttons[Number(num[1]) - 1]; return b ? { pick: b, n: Number(num[1]) } : { choices: [] }; }
  const want = norm(t).replace(/^(the|press|click|select|choose|open|hit|tap) /, '').replace(/ (button|tab|option)$/, '');
  const alias = SAYS.find(([re]) => re.test(want))?.[1];
  const words = want.split(' ').filter((w) => w.length > 1 && !['the', 'a', 'my', 'on'].includes(w));
  const score = (b) => {
    const name = norm(b.name);
    if (!name) return 0;
    if (name === want || (alias && name === alias)) return 1;
    if (alias && name.includes(alias)) return 0.92;
    if (name.startsWith(want) || name.includes(` ${want}`)) return 0.9;
    const nw = new Set(name.split(' '));
    const hit = words.filter((w) => nw.has(w) || nw.has(w.replace(/s$/, '')) || [...nw].some((x) => x.startsWith(w) && w.length >= 4)).length;
    return words.length ? 0.8 * (hit / words.length) - 0.02 * Math.max(0, nw.size - words.length) / 4 : 0;
  };
  const ranked = buttons.map((b, i) => ({ b, n: i + 1, s: score(b) })).filter((x) => x.s > 0.3).sort((x, y) => y.s - x.s);
  const [a, b] = ranked;
  if (a && (a.s >= 0.9 ? !(b && b.s >= a.s) : a.s >= 0.75 && (!b || a.s - b.s >= 0.15))) return { pick: a.b, n: a.n };
  return { choices: ranked.slice(0, 8) };
}

// ---------------------------------------------------------------- doing
let steps = []; // what was done since the app was last opened, for save
const remember = (step) => { if (steps.length && Date.now() - steps.at(-1).t > 15 * 60_000) steps = []; steps.push({ ...step, t: Date.now() }); };

async function doOpen(target) {
  const before = new Set((await windows()).map((w) => w.hwnd));
  const opened = (await call('open', { target }, 20_000)).opened;
  const want = norm(String(opened).split(/[\\/:]/).pop()).split(' ')[0];
  let win = null;
  for (const until = Date.now() + 15_000; Date.now() < until && !win;) {
    await sleep(500);
    const list = await windows();
    win = list.find((w) => !before.has(w.hwnd)) ?? list.find((w) => want && (norm(w.process).includes(want) || norm(w.title).includes(want))) ?? null;
  }
  return { opened, win };
}

async function pressIn(win, target, { fill } = {}) {
  const buttons = await listFor(win);
  const m = match(target, buttons);
  if (!m.pick) {
    badges(buttons);
    return { text: m.choices?.length
      ? `Not sure which one "${target}" is in ${appName(win)}. The closest:\n${m.choices.map((c) => `${c.n}. ${c.b.name || '(no name)'} [${c.b.kind}]`).join('\n')}\nPress again with the number, or ask which.`
      : `No button "${target}" in ${appName(win)} right now.\n${listText(win, buttons)}` };
  }
  const b = m.pick;
  overlayOf()?.show([{ kind: 'target', box: b.box, label: `${m.n}. ${b.name || ''}`.trim() }], { ms: 1500 }).catch(() => {});
  const r = fill !== undefined ? await call('fill', { n: rawIndex(b), text: fill }) : await call('press', { n: rawIndex(b) });
  remember(fill !== undefined ? { op: 'fill', app: appName(win), name: b.name, kind: b.kind, aid: b.aid, text: fill } : { op: 'press', app: appName(win), name: b.name, kind: b.kind, aid: b.aid });
  return { text: `${r.how} "${b.name || `button ${m.n}`}" in ${appName(win)}${fill !== undefined ? `: "${fill}"` : ''}.`, button: b };
}
// The service numbers every element it listed (before the filter here) and keeps that list, so a press is sent by
// the service's own number (b.n), not the number shown, which counts only what can be pressed.
const rawIndex = (b) => b.n;

// ---------------------------------------------------------------- routines
const slug = (s) => norm(s).replace(/ /g, '-').slice(0, 60) || 'routine';
const routineFile = (name) => path.join(ROUTINES, `${slug(name)}.json`);
function routines() {
  if (!existsSync(ROUTINES)) return [];
  return readdirSync(ROUTINES).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(readFileSync(path.join(ROUTINES, f), 'utf8')); } catch { return null; } }).filter(Boolean);
}
const stepText = (s) => (s.op === 'open' ? `open ${s.target}` : s.op === 'fill' ? `fill "${s.name}" in ${s.app} with "${s.text}"` : `press "${s.name}" in ${s.app}`);

async function runRoutine(r) {
  const out = [];
  let win = null;
  for (const [i, s] of r.steps.entries()) {
    try {
      if (s.op === 'open') { ({ win } = await doOpen(s.target)); out.push(`${i + 1}. opened ${s.target}`); await sleep(1500); continue; }
      win = await findWindow(s.app, { timeoutMs: 10_000 });
      // a button that comes with a dialog (a screen picker) may take a moment to be there
      let done = null;
      for (const until = Date.now() + 10_000; !done;) {
        const buttons = await listFor(win);
        const b = buttons.find((x) => x.name === s.name && x.kind === s.kind) ?? (s.aid ? buttons.find((x) => x.aid === s.aid) : null);
        if (b) {
          const res = s.op === 'fill' ? await call('fill', { n: rawIndex(b), text: s.text }) : await call('press', { n: rawIndex(b) });
          done = `${i + 1}. ${res.how} "${s.name}"`;
        } else if (Date.now() > until) throw new Error(`"${s.name}" isn't in ${s.app} now`);
        else { await sleep(600); win = await findWindow(s.app, { timeoutMs: 3000 }); }
      }
      out.push(done);
      await sleep(700);
    } catch (e) { out.push(`${i + 1}. ${stepText(s)}: FAILED, ${e.message}`); return `Routine "${r.name}" stopped at step ${i + 1}:\n${out.join('\n')}`; }
  }
  return `Routine "${r.name}" done:\n${out.join('\n')}`;
}

// ---------------------------------------------------------------- the tool
export async function appTool(a = {}) {
  const action = String(a.action ?? '');
  try {
    switch (action) {
      case 'windows': return `Open apps:\n${(await windows()).map((w) => `${appName(w)}: "${w.title}"`).join('\n')}`;
      case 'open': {
        if (!a.app) return 'Error: open needs app (a program, Start-menu app, file or link).';
        const { opened, win } = await doOpen(a.app);
        remember({ op: 'open', target: String(a.app) });
        if (!win) return `Started ${opened}; no new window showed yet.`;
        await sleep(1200);
        const buttons = await listFor(win).catch(() => []);
        badges(buttons);
        return `Opened ${opened}.\n${listText(win, buttons)}`;
      }
      case 'buttons': {
        const win = await findWindow(a.app);
        let buttons = await listFor(win, Number(a.max) || 150);
        if (a.find) { const f = norm(a.find); buttons = buttons.filter((b) => norm(b.name).includes(f)); }
        badges(buttons);
        return listText(win, buttons);
      }
      case 'press': case 'fill': {
        if (!a.target && a.target !== 0) return `Error: ${action} needs target (a number from the list, or the button's name).`;
        if (action === 'fill' && a.text === undefined) return 'Error: fill needs text.';
        // a number refers to the list just shown, in that window
        const byNumber = /^\s*(?:#|number |button )?\d+\s*$/i.test(String(a.target));
        const win = byNumber && last && (!a.app || norm(appName(last.win)).includes(norm(a.app))) ? last.win : await findWindow(a.app, { timeoutMs: 3000 });
        return (await pressIn(win, String(a.target), action === 'fill' ? { fill: String(a.text) } : {})).text;
      }
      case 'save': {
        if (!a.name) return 'Error: save needs name.';
        const n = Number(a.steps) || steps.length;
        const keep = steps.slice(-n).map(({ t, ...s }) => s);
        if (!keep.length) return 'Nothing to save: nothing was opened, pressed or filled with the app tool in the last 15 minutes.';
        mkdirSync(ROUTINES, { recursive: true });
        writeFileSync(routineFile(a.name), JSON.stringify({ name: String(a.name), steps: keep, made: new Date().toISOString() }, null, 2));
        return `Saved app routine "${a.name}":\n${keep.map((s, i) => `${i + 1}. ${stepText(s)}`).join('\n')}`;
      }
      case 'run': {
        const r = routines().find((x) => slug(x.name) === slug(a.name ?? ''));
        if (!r) return `No app routine "${a.name}". Saved: ${routines().map((x) => x.name).join(', ') || 'none'}.`;
        return await runRoutine(r);
      }
      case 'list': return routines().length ? `App routines:\n${routines().map((r) => `${r.name}: ${r.steps.map(stepText).join(' -> ')}`).join('\n')}` : 'No app routines saved yet.';
      case 'delete': {
        if (!existsSync(routineFile(a.name ?? ''))) return `No app routine "${a.name}".`;
        unlinkSync(routineFile(a.name)); return `Deleted the app routine "${a.name}".`;
      }
      default: return 'Error: action is open, buttons, press, fill, windows, save, run, list or delete.';
    }
  } catch (e) { return `Error: ${e.message}`; }
}

export const APP_TOOL = { type: 'function', function: { name: 'app', description: 'Work any app on this PC by its buttons, by voice, without the mouse, keyboard or screenshots (like numbered links in a browser, for apps). Windows lists each app\'s buttons, tabs, menu items, boxes and links by name; they are numbered on the screen and pressed with Windows\' own action. Use it whenever the owner names an app and a button in it: "open Discord" (open), "open stream" / "share screen" (press target "Share Your Screen"), "choose screen 1" (press target "Screen 1"), "go live" (press "Go Live"), "mute", "select the general channel". open: start an app (app: its name as in the Start menu, a program, file or link) and list its buttons. buttons: the numbered list of what can be pressed in an app (app: its program or a word of its window title; find: words to narrow). press: press, select, toggle or open one (app; target: the number from the last list, or the button\'s name or the owner\'s words for it). When press answers with choices, pick the one that fits the owner\'s words and press again with its number, or ask them. fill: put text in a box (app; target; text). windows: the open apps. save: keep what was opened and pressed in the last 15 minutes as an app routine (name; steps: only the last N). run: do a saved app routine (name). list, delete (name). A button Windows can\'t press without the mouse is reported as such: then say so; the screen tool can still click it.', parameters: { type: 'object', properties: {
  action: { type: 'string', enum: ['open', 'buttons', 'press', 'fill', 'windows', 'save', 'run', 'list', 'delete'] },
  app: { type: 'string', description: 'The app: open: its Start-menu name, program, file or link; others: its program (discord, brave) or a word of its window title' },
  target: { type: 'string', description: 'press/fill: the number from the list, or the button\'s name (or the owner\'s words for it)' },
  text: { type: 'string', description: 'fill: the text to put in the box' },
  find: { type: 'string', description: 'buttons: only those whose name has these words' },
  max: { type: 'number', description: 'buttons: at most this many (default 150)' },
  name: { type: 'string', description: 'save/run/delete: the routine\'s name' },
  steps: { type: 'number', description: 'save: only the last N steps' },
}, required: ['action'] } } };
