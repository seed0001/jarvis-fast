// App buttons: voice control of any app by its buttons, the way the browser tool numbers a page's links.
// "Open Discord" -> "open stream" -> "choose screen 1" -> "go live": each step finds the app's buttons in the list
// Windows keeps for screen readers (UI Automation), shows a number beside each one on the overlay, and presses the
// one meant, by name or by number, with Windows' own action for it (press, select, toggle, open). It never moves the
// mouse, types keys, takes a screenshot or watches the keyboard, and it doesn't use eyes-hands or the screen models:
// tools/screen/app-buttons.ps1 does the Windows side (that's the whole of it, readable in one page).
//
// It is one of the two ways to make a workflow; the other is recording the owner's own mouse and keyboard
// (screen/workflows.js). The owner picks: drive it by hand, or have every button numbered and say which one.
// By voice: "start a workflow by voice" -> the steps, said one by one, the buttons numbered on the screen the whole
// time -> "save it" (no name: the assistant asks for one).
// What was done can also be saved after the fact ("save that as go live"). Either way it is an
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
// Whether the owner's mouse and keyboard are being recorded (screen.js): then no workflow is built by voice.
let recordingNow = () => false;
export function setRecording(fn) { recordingNow = fn; }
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

const BUILD_BADGE_MS = 90_000; // how long the numbers stay up while a workflow is being built (each step renews them)
function badges(buttons, ms = building ? BUILD_BADGE_MS : 15_000) {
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
// A workflow the owner is building by voice (start ... "save it"): every open, press and fill goes in it, with no
// 15-minute cut, until it is saved or thrown away. While it is being built the numbers stay on the screen: after
// each step the app's buttons are read again and numbered again (renumber), so the owner always sees what to say.
let building = null; // { name, started, steps }
const remember = (step) => {
  if (building) { building.steps.push({ ...step, t: Date.now() }); return; }
  if (steps.length && Date.now() - steps.at(-1).t > 15 * 60_000) steps = [];
  steps.push({ ...step, t: Date.now() });
};
// Building has ended (saved, thrown away, left too long): the banner and the numbers come off the screen.
const buildOver = () => { const o = overlayOf(); o?.mode(null).catch?.(() => {}); o?.clear().catch?.(() => {}); };
const BUILD_MAX_MS = 60 * 60_000; // a workflow left open an hour is thrown away
const buildingNow = () => { if (building && Date.now() - building.started > BUILD_MAX_MS) { building = null; buildOver(); } return building; };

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
  const did = `${r.how} "${b.name || `button ${m.n}`}" in ${appName(win)}${fill !== undefined ? `: "${fill}"` : ''}.`;
  return { text: buildingNow() ? `${did}${await renumber(appName(win))}` : did, button: b };
}
// While a workflow is being built: what is on the screen after a step (the app's window again, or the dialog the
// press opened in front of it), read and numbered again. Answers with a line for the tool result, '' when nothing shows.
async function renumber(app) {
  try {
    await sleep(900); // the press's own change (a dialog, a new page) has to land first
    const list = await windows();
    const want = norm(app);
    const win = list[0] && norm(appName(list[0])) !== want && list[0].pid && list.find((w) => norm(appName(w)) === want)?.pid === list[0].pid ? list[0]
      : list.find((w) => norm(appName(w)) === want) ?? list[0];
    if (!win) return '';
    const buttons = await listFor(win);
    badges(buttons);
    return `\nThe numbers on the screen are new now (${buttons.length} in ${appName(win)}): a number the owner says next is from this list.\n${listText(win, buttons)}`;
  } catch { return ''; }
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

// ---------------------------------------------------------------- saving, and "save it" by voice
// Saved with no name ("save it"), a workflow gets a dated name and the owner's next line (within a minute) is its
// real name, as with the screen recorder.
let naming = null; // { name, until }
const writeRoutine = (name, keep) => {
  mkdirSync(ROUTINES, { recursive: true });
  writeFileSync(routineFile(name), JSON.stringify({ name: String(name), steps: keep, made: new Date().toISOString() }, null, 2));
};
function saveSteps(a = {}) {
  const b = buildingNow();
  const from = b ? b.steps : steps;
  const n = Number(a.steps) || from.length;
  const keep = from.slice(-n).map(({ t, ...s }) => s);
  // "save it as X" just after a save with no name names that one
  if (!keep.length && !b && isNaming() && String(a.name ?? '').trim()) { const nm = naming; naming = null; return renameRoutine(nm.name, String(a.name).trim()); }
  if (!keep.length) return b ? 'Nothing to save yet: no app was opened and no button pressed or filled since the workflow was started. Keep going, or say "cancel".'
    : 'Nothing to save: nothing was opened, pressed or filled with the app tool in the last 15 minutes.';
  const given = String(a.name ?? '').trim() || b?.name || '';
  const name = given || `workflow ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
  const replaced = existsSync(routineFile(name));
  writeRoutine(name, keep);
  if (b) { building = null; buildOver(); }
  steps = [];
  naming = given ? null : { name, until: Date.now() + 60_000 };
  return `Saved app routine "${name}"${replaced ? ' (it replaced the one with that name)' : ''}:\n${keep.map((s, i) => `${i + 1}. ${stepText(s)}`).join('\n')}${given ? '' : '\n(It has no name of the owner\'s yet: ask what to call it, then rename (name: this one, to: theirs); the next thing they say is also taken as its name.)'}`;
}
function renameRoutine(from, to) {
  const file = routineFile(from);
  if (!existsSync(file)) return `No app routine "${from}".`;
  const r = JSON.parse(readFileSync(file, 'utf8'));
  unlinkSync(file);
  writeRoutine(to, r.steps);
  return `Renamed it to "${to}".`;
}

export const isBuilding = () => !!buildingNow();
/** For the window's Workflows page: the workflow being built (if any) and every saved app routine, steps in words. */
export function pageState() {
  const b = buildingNow();
  return {
    building: b ? { name: b.name, started: b.started, steps: b.steps.map(({ t, ...st }) => stepText(st)) } : null,
    naming: isNaming() ? naming.name : null,
    routines: routines().map((r) => ({ name: r.name, made: r.made, steps: r.steps.map(stepText) })).sort((x, y) => String(y.made).localeCompare(String(x.made))),
  };
}
export const isNaming = () => !!naming && Date.now() < naming.until;
const SAVE_IT = /^(ok(ay)?[,.]?\s+)?(save( it| that| this| the workflow| the routine)?|done|i'?m done|that'?s it|that is it|finish(ed)?)( now| please)?$/i;
const CANCEL_IT = /^(cancel|discard|scrap|forget)( (it|that|this|the workflow|the routine))?( please)?$|^never ?mind$|^don'?t save( it)?$/i;
const SAVE_AS = /^(?:ok(?:ay)?[,.]?\s+)?save (?:it|that|this|the workflow|the routine) as (.{1,60})$/i;
/** A line of the owner's, heard while a workflow is being built or named, without the assistant's name in front
 *  (called: the name and wake words, as a regex source). Returns what to say, or null when the line isn't for it. */
export async function voiceLine(text, called = '') {
  const t = String(text ?? '').replace(called ? new RegExp(`^\\W*(?:(?:${called})\\W+)?`, 'i') : /^/, '').replace(/[.!?,]+$/, '').trim();
  if (!t) return null;
  if (isNaming()) {
    const n = naming; naming = null;
    const to = t.replace(/^(call it|name it|it'?s|let'?s call it|save it as)\s+/i, '').replace(/^["“]|["”]$/g, '').trim();
    if (!to || to.split(/\s+/).length > 8) return null;
    const out = renameRoutine(n.name, to);
    return /^Renamed/.test(out) ? `Got it, it's saved as ${to}.` : out;
  }
  if (!buildingNow()) return null;
  const as = t.match(SAVE_AS);
  if (as || SAVE_IT.test(t)) {
    const out = saveSteps({ name: as?.[1]?.trim() });
    const m = out.match(/^Saved app routine "([^"]+)"/);
    if (!m) return out.split('\n')[0];
    const count = out.split('\n').filter((l) => /^\d+\. /.test(l)).length;
    return isNaming() ? `Saved, ${count} step${count === 1 ? '' : 's'}. What should I call it?` : `Saved ${m[1]}, ${count} step${count === 1 ? '' : 's'}.`;
  }
  if (CANCEL_IT.test(t)) return appTool({ action: 'cancel' });
  return null;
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
      case 'start': {
        if (buildingNow()) return `Already building ${building.name ? `"${building.name}"` : 'a workflow'} (${building.steps.length} steps so far). Say "save it" to keep it or "cancel" to throw it away.`;
        if (recordingNow()) return 'Error: the mouse and keyboard are being recorded now (workflow tool). Stop or cancel that recording first: one way at a time.';
        building = { name: a.name ? String(a.name).trim() : null, started: Date.now(), steps: [] };
        overlayOf()?.mode('work', `● Building${building.name ? ` “${building.name}”` : ' a workflow'} by voice · say a number or a button's name · “save it” when you're done`).catch?.(() => {});
        // the app in front is numbered at once, so the owner sees what there is to say
        let shown = '';
        try {
          const win = await findWindow('');
          const buttons = await listFor(win);
          if (buttons.length) { badges(buttons); shown = `\nThe app in front is numbered on the screen now:\n${listText(win, buttons)}`; }
        } catch {}
        return `Building ${building.name ? `the workflow "${building.name}"` : 'a new workflow'}. Every app opened and button pressed or filled by voice from now on is a step, until the owner says "save it" (or "cancel"). The buttons stay numbered on the screen; the owner says a number or a button's name.${shown}`;
      }
      case 'cancel': {
        if (!buildingNow()) return 'No workflow is being built.';
        const n = building.steps.length; building = null; buildOver();
        return `Workflow thrown away (${n} steps).`;
      }
      case 'save': return saveSteps(a);
      case 'rename': {
        if (!a.name || !a.to) return 'Error: rename needs name and to.';
        if (naming && slug(naming.name) === slug(a.name)) naming = null;
        return renameRoutine(String(a.name), String(a.to).trim());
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
      default: return 'Error: action is open, buttons, press, fill, windows, start, save, cancel, rename, run, list or delete.';
    }
  } catch (e) { return `Error: ${e.message}`; }
}

export const APP_TOOL = { type: 'function', function: { name: 'app', description: 'Work any app on this PC by its buttons, by voice, without the mouse, keyboard or screenshots (like numbered links in a browser, for apps). Windows lists each app\'s buttons, tabs, menu items, boxes and links by name; they are numbered on the screen and pressed with Windows\' own action. Use it whenever the owner names an app and a button in it: "open Discord" (open), "open stream" / "share screen" (press target "Share Your Screen"), "choose screen 1" (press target "Screen 1"), "go live" (press "Go Live"), "mute", "select the general channel". open: start an app (app: its name as in the Start menu, a program, file or link) and list its buttons. buttons: the numbered list of what can be pressed in an app (app: its program or a word of its window title; find: words to narrow). press: press, select, toggle or open one (app; target: the number from the last list, or the button\'s name or the owner\'s words for it). When press answers with choices, pick the one that fits the owner\'s words and press again with its number, or ask them. fill: put text in a box (app; target; text). windows: the open apps. Workflows by voice, with numbers: one of the owner\'s two ways to make a workflow. The other is the workflow tool\'s record, where they work the mouse and keyboard themselves: "record this", "watch me", "watch what I do" mean that one. When they say "start a workflow by voice", "build it by voice", "number the buttons", "show me the numbers", "I\'ll tell you what to press" or the like, do start here (name, if they gave one); when they only say "make a workflow" and it isn\'t clear which way, ask: by hand, or by voice with the numbers. After start the buttons stay numbered on the screen and every press answers with the new list; then do each step they say with open, press and fill (a number they say is the number on the screen: press with that number); when they say "save it" / "done", do save (name if they gave one; with none it gets a dated name and you ask what to call it, then rename); "cancel" throws it away. save with nothing started keeps what was opened and pressed in the last 15 minutes (name; steps: only the last N). rename (name, to). run: do a saved app routine (name). list, delete (name). A button Windows can\'t press without the mouse is reported as such: then say so; the screen tool can still click it.', parameters: { type: 'object', properties: {
  action: { type: 'string', enum: ['open', 'buttons', 'press', 'fill', 'windows', 'start', 'save', 'cancel', 'rename', 'run', 'list', 'delete'] },
  app: { type: 'string', description: 'The app: open: its Start-menu name, program, file or link; others: its program (discord, brave) or a word of its window title' },
  target: { type: 'string', description: 'press/fill: the number from the list, or the button\'s name (or the owner\'s words for it)' },
  text: { type: 'string', description: 'fill: the text to put in the box' },
  find: { type: 'string', description: 'buttons: only those whose name has these words' },
  max: { type: 'number', description: 'buttons: at most this many (default 150)' },
  name: { type: 'string', description: 'start/save/rename/run/delete: the routine\'s name' },
  to: { type: 'string', description: 'rename: the new name' },
  steps: { type: 'number', description: 'save: only the last N steps' },
}, required: ['action'] } } };
