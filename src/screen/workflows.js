// Workflows: things you show it once, save under a name, and have it do again: by voice, on a schedule, or chained
// into a routine.
//
//   Recording   you do it yourself while it watches (eyes-hands' "record": every click, drag, wheel turn and key press,
//               with the button, link or box it landed on and the window), plus a watch on the windows every 300 ms
//               (what opened, what was moved, resized or maximized). Stopping turns all that into steps.
//   Save that   what the agent itself just did for a task can be saved the same way.
//   Steps       click (the element by its id and name, so it still works when the window is somewhere else or another
//               size; where there is no element, the same spot in the window), drag, scroll, type, secret (a password:
//               never stored, you type it when it gets there), key, open, focus, wait_window (a window that opened),
//               place (a window moved, sized or maximized), run (another workflow: that is how routines chain).
//   Storage     workflows/<name>.json in this project, one file each, readable and editable.
//   Schedules   a cron line per workflow ("0 8 * * 1-5" = weekdays at 8:00), turned on and off by voice. They run
//               while the app is running.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, unlinkSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { WORKFLOWS } from './paths.js';
export const DIR = WORKFLOWS;

// ---------------------------------------------------------------- names
const FILLER = new Set(['the', 'my', 'a', 'an', 'routine', 'workflow', 'macro', 'please', 'one']);
export function words(s) { return String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !FILLER.has(w)); }
export function slug(name) { return words(name).join('-').slice(0, 60) || 'workflow'; }
/** How well a saved name is said in a line: the share of the name's words in it (1 = all of them). */
export function nameScore(name, text) {
  const n = words(name), t = new Set(words(text));
  if (!n.length) return 0;
  return n.filter((w) => t.has(w) || t.has(w.replace(/s$/, '')) || t.has(w + 's')).length / n.length;
}

// ---------------------------------------------------------------- the store
export class Store {
  constructor(dir = DIR) { this.dir = dir; mkdirSync(dir, { recursive: true }); }
  file(name) { return path.join(this.dir, slug(name) + '.json'); }
  list() {
    return readdirSync(this.dir).filter((f) => f.endsWith('.json')).map((f) => {
      try { return JSON.parse(readFileSync(path.join(this.dir, f), 'utf8')); } catch { return null; }
    }).filter(Boolean);
  }
  get(name) { const f = this.file(name); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; }
  save(wf) { wf.updated = new Date().toISOString(); writeFileSync(this.file(wf.name), JSON.stringify(wf, null, 2)); return wf; }
  delete(name) { const f = this.file(name); if (existsSync(f)) { unlinkSync(f); return true; } return false; }
  /** The saved workflow a line names (all of its words said, or the best over 3/4 of them), or null. */
  find(text) {
    let best = null, score = 0;
    for (const wf of this.list()) {
      const s = Math.max(nameScore(wf.name, text), ...(wf.say ?? []).map((p) => nameScore(p, text)));
      if (s > score || (s === score && best && words(wf.name).length > words(best.name).length)) { best = wf; score = s; }
    }
    return score >= 0.75 ? best : null;
  }
}

// ---------------------------------------------------------------- recording
// rel: a point as a share of a window's width and height, so it lands on the same spot when the window has moved or
// changed size.
const rel = (at, r) => r && r[2] > 0 && r[3] > 0 ? [+((at[0] - r[0]) / r[2]).toFixed(4), +((at[1] - r[1]) / r[3]).toFixed(4)] : null;
const winRef = (w) => w ? { hwnd: w.hwnd, process: w.process, title: w.title, class: w.class, rect: w.rect } : null;
const elRef = (e) => e && (e.name || e.aid) ? { name: e.name ?? '', type: e.type, aid: e.aid ?? '', w: e.w, h: e.h } : null;

// Everything is recorded, in every app (Discord, games, the taskbar, Jarvis's own windows): nothing is left out.
export class Recording {
  constructor(eh) { this.eh = eh; this.events = []; this.snaps = []; }

  async start() {
    const { eh } = this;
    this.t0 = performance.now();
    this.onRec = (e) => { e.jt = performance.now() - this.t0; this.events.push(e); };
    eh.on('rec', this.onRec);
    this.snaps.push({ jt: 0, windows: await eh.windows() });
    await eh.record(true);
    this.timer = setInterval(async () => {
      if (this.polling) return; this.polling = true;
      try { this.snaps.push({ jt: performance.now() - this.t0, windows: await this.eh.windows() }); } catch {}
      this.polling = false;
    }, 300);
  }

  async stop() {
    clearInterval(this.timer);
    await this.eh.record(false).catch(() => {});
    await new Promise((r) => setTimeout(r, 150)); // the last events still on their way
    this.eh.off('rec', this.onRec);
    this.snaps.push({ jt: performance.now() - this.t0, windows: await this.eh.windows().catch(() => []) });
    return compile(this.events, this.snaps);
  }
}

/** Raw events and window snapshots -> steps. Exported for tests. */
export function compile(events, snaps) {
  const steps = [];
  const out = (s, jt) => { s.jt = Math.round(jt); steps.push(s); };
  // window changes between two times, from the snapshots
  const rectAt = (hwnd, jt) => { let r = null; for (const s of snaps) { if (s.jt > jt) break; r = s.windows.find((w) => w.hwnd === hwnd)?.rect ?? r; } return r; };
  const sameRect = (a, b) => a && b && a.every((v, i) => Math.abs(v - b[i]) <= 2);

  // ---- input events, in order ----
  let down = null, typed = null, wheel = null, lastClick = null, path = null;
  const flushTyped = () => { if (typed) { out(typed.secret ? { do: 'secret', win: typed.win } : { do: 'type', win: typed.win, text: typed.text }, typed.jt); typed = null; } };
  const flushWheel = () => { if (wheel) { out({ do: 'scroll', win: wheel.win, clicks: wheel.clicks, rel: wheel.rel, abs: wheel.abs, ...(wheel.horizontal && { horizontal: true }) }, wheel.jt); wheel = null; } };
  // mouse movement: screen points with their time from the start of the move, played back at the same speed
  const flushPath = () => { if (path) { out({ do: 'move', win: path.win, path: path.pts }, path.jt); path = null; } };
  const moves = []; // drags that moved or sized a window (the window watch makes the step)
  for (const e of events) {
    const win = winRef(e.win);
    if (e.kind === 'move') {
      if (down) continue; // the pointer moving with a button held is the drag itself
      path ??= { win, pts: [], jt: e.jt };
      path.pts.push([e.at[0], e.at[1], Math.round(e.jt - path.jt)]);
      continue;
    }
    flushPath();
    // Win+ shortcuts (Win+R, Win+E, Win+D...) go to Windows itself, not the window in front
    const global = e.kind === 'combo' && /(^|\+)win\+/.test(e.keys) || e.kind === 'key' && e.keys === 'win';
    if (global) { flushWheel(); flushTyped(); out({ do: 'key', win: null, keys: e.keys }, e.jt); continue; }
    if (e.kind !== 'wheel' && e.kind !== 'hwheel') flushWheel();
    if (e.kind === 'char' || e.kind === 'secret') {
      if (typed && (typed.win?.hwnd !== win?.hwnd || typed.secret !== (e.kind === 'secret'))) flushTyped();
      typed ??= { win, text: '', secret: e.kind === 'secret', jt: e.jt };
      if (e.kind === 'char') typed.text += e.text;
      continue;
    }
    if (e.kind === 'key' && e.keys === 'backspace' && typed && !typed.secret && typed.text) { typed.text = typed.text.slice(0, -1); continue; }
    flushTyped();
    if (e.kind === 'key' || e.kind === 'combo') { out({ do: 'key', win, keys: e.keys }, e.jt); continue; }
    if (e.kind === 'wheel' || e.kind === 'hwheel') {
      const horizontal = e.kind === 'hwheel';
      if (wheel && wheel.win?.hwnd === win?.hwnd && wheel.horizontal === horizontal && e.jt - wheel.last < 700) { wheel.clicks += e.delta; wheel.last = e.jt; }
      else { flushWheel(); wheel = { win, horizontal, clicks: e.delta, rel: rel(e.at, e.win?.rect), abs: e.at, jt: e.jt, last: e.jt }; }
      continue;
    }
    if (e.kind === 'down') { down = e; continue; }
    if (e.kind === 'up' && down && down.button === e.button) {
      const d = down; down = null;
      const dist = Math.hypot(e.at[0] - d.at[0], e.at[1] - d.at[1]);
      const dwin = winRef(d.win);
      if (dist < 8) {
        if (lastClick && lastClick.button === d.button && d.jt - lastClick.jt < 500 && Math.hypot(d.at[0] - lastClick.at[0], d.at[1] - lastClick.at[1]) < 8) {
          lastClick.step.double = true; lastClick = null; continue;
        }
        const el = elRef(d.el);
        const s = { do: 'click', button: d.button, win: dwin, el, rel: rel(d.at, d.win?.rect), abs: d.at };
        if (el && d.el.w > 0 && d.el.h > 0) s.off = [+((d.at[0] - d.el.x) / d.el.w).toFixed(3), +((d.at[1] - d.el.y) / d.el.h).toFixed(3)];
        out(s, d.jt);
        lastClick = { step: s, button: d.button, jt: d.jt, at: d.at };
      } else {
        // a drag; when the window it started on moved or changed size meanwhile, it was the window being moved/sized
        const before = d.win && rectAt(d.win.hwnd, d.jt), after = d.win && rectAt(d.win.hwnd, e.jt + 400);
        if (before && after && !sameRect(before, after)) { moves.push(d.win.hwnd); continue; }
        out({ do: 'drag', button: d.button, win: dwin, el: elRef(d.el), from: rel(d.at, d.win?.rect), to: rel(e.at, d.win?.rect), absFrom: d.at, absTo: e.at }, d.jt);
      }
    }
  }
  flushPath(); flushTyped(); flushWheel();

  // ---- windows that opened, and windows moved, sized or maximized ----
  const opened = new Map(); // hwnd -> jt
  for (let i = 1; i < snaps.length; i++) {
    const prev = new Map(snaps[i - 1].windows.map((w) => [w.hwnd, w]));
    for (const w of snaps[i].windows) {
      const p = prev.get(w.hwnd);
      if (!p) { if (!opened.has(w.hwnd)) { opened.set(w.hwnd, snaps[i].jt); out({ do: 'wait_window', win: winRef(w) }, snaps[i].jt - 150); } continue; }
      if (w.minimized || p.minimized) continue;
      if (sameRect(p.rect, w.rect) && !!p.maximized === !!w.maximized) continue;
      if (opened.has(w.hwnd) && snaps[i].jt - opened.get(w.hwnd) < 1500) continue; // the app placing its own new window
      // a click on its own Maximize / Restore button already does this
      const byButton = steps.some((s) => s.do === 'click' && s.win?.hwnd === w.hwnd && /^(maximize|restore|minimize)$/i.test(s.el?.name ?? '') && snaps[i].jt - s.jt < 1500 && snaps[i].jt >= s.jt);
      if (byButton) continue;
      // keep only the last change of a run of changes (a drag reports many)
      const last = steps.findLast((s) => s.do === 'place' && s.win.hwnd === w.hwnd);
      if (last && snaps[i].jt - last.jt < 1200) { last.rect = w.rect; last.maximized = !!w.maximized; last.jt = Math.round(snaps[i].jt); continue; }
      out({ do: 'place', win: winRef(w), rect: w.rect, maximized: !!w.maximized }, snaps[i].jt);
    }
  }
  steps.sort((a, b) => a.jt - b.jt);
  return steps;
}

/** What the agent itself did for a task (its rounds), as steps, so "save that as ..." keeps it. */
export function fromAgentRun(r) {
  const steps = [];
  for (const round of r.rounds ?? []) for (const s of round.steps ?? []) if (s.ok && s.exec) steps.push(s.exec);
  return steps;
}

/** A step in plain words (for the overlay, the log, and the planner when a step can't be done as recorded). */
export function describeStep(s) {
  const where = s.win ? ` in “${s.win.title || s.win.process}”` : '';
  switch (s.do) {
    case 'click': return `${s.double ? 'double-click' : s.button === 'right' ? 'right-click' : s.button === 'middle' ? 'middle-click' : s.button === 'x1' ? 'back-button click' : s.button === 'x2' ? 'forward-button click' : 'click'} ${s.el?.name ? `“${s.el.name}” (${s.el.type})` : s.target ? s.target : `the spot ${Math.round((s.rel?.[0] ?? 0) * 100)}% across, ${Math.round((s.rel?.[1] ?? 0) * 100)}% down`}${where}`;
    case 'drag': return `drag from ${pct(s.from)} to ${pct(s.to)}${where}`;
    case 'scroll': return `scroll ${s.horizontal ? (s.clicks < 0 ? 'left' : 'right') : s.clicks < 0 ? 'down' : 'up'} ${Math.abs(s.clicks)}${where}`;
    case 'move': { const a = s.path?.[0], b = s.path?.at(-1); return `move the mouse from ${a?.[0]},${a?.[1]} to ${b?.[0]},${b?.[1]}${where}`; }
    case 'type': return s.ask ? `type what the owner says for “${s.ask}” (asked each time; recorded as “${s.text.length > 40 ? s.text.slice(0, 37) + '…' : s.text}”)${where}` : `type “${s.text.length > 60 ? s.text.slice(0, 57) + '…' : s.text}”${where}`;
    case 'secret': return `you type your password${where}`;
    case 'key': return `press ${s.keys}${where}`;
    case 'open': return `open ${s.app}${s.args ? ' ' + s.args : ''}`;
    case 'focus': return `switch to “${s.win?.title || s.win?.process}”`;
    case 'wait_window': return `wait for the “${s.win.title || s.win.process || s.win.class}” window`;
    case 'place': return s.maximized ? `maximize “${s.win.title || s.win.process || s.win.class}”` : `put “${s.win.title || s.win.process || s.win.class}” at ${s.rect.slice(0, 2).join(',')}, ${s.rect[2]}×${s.rect[3]}`;
    case 'run': return `run the “${s.workflow}” workflow`;
    default: return JSON.stringify(s).slice(0, 80);
  }
}
/** The fill-ins a workflow asks for each run (its own and those of the workflows it runs), in order: ["message"]. */
export function fillIns(wf, store, seen = new Set()) {
  if (!wf || seen.has(wf.name)) return [];
  seen.add(wf.name);
  const out = [];
  for (const s of wf.steps ?? []) {
    if (s.do === 'type' && s.ask && !out.includes(s.ask)) out.push(s.ask);
    if (s.do === 'run' && store) for (const a of fillIns(store.get(s.workflow), store, seen)) if (!out.includes(a)) out.push(a);
  }
  return out;
}
const pct = (p) => p ?`${Math.round(p[0] * 100)}%,${Math.round(p[1] * 100)}%` : '?';

// ---------------------------------------------------------------- schedules (cron: minute hour day-of-month month day-of-week)
const DOW = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
function field(spec, lo, hi, names) {
  const set = new Set();
  for (let part of String(spec).toLowerCase().split(',')) {
    let step = 1; [part, step = 1] = part.split('/'); step = +step;
    let a, b;
    if (part === '*') { a = lo; b = hi; }
    else { [a, b = a] = part.split('-').map((x) => names && x in names ? names[x] : +x); if (String(spec).includes('/') && !part.includes('-')) b = hi; }
    if (![a, b, step].every(Number.isFinite) || step < 1) throw new Error(`bad schedule part "${spec}"`);
    for (let v = a; v <= b; v += step) set.add(v === 7 && names === DOW ? 0 : v);
  }
  return set;
}
export function parseCron(cron) {
  const f = String(cron).trim().split(/\s+/);
  if (f.length !== 5) throw new Error(`a schedule needs 5 parts (minute hour day month weekday), got "${cron}"`);
  return { min: field(f[0], 0, 59), hour: field(f[1], 0, 23), dom: field(f[2], 1, 31), mon: field(f[3], 1, 12), dow: field(f[4], 0, 7, DOW), domAny: f[2] === '*', dowAny: f[4] === '*' };
}
export function cronMatches(cron, d = new Date()) {
  const c = typeof cron === 'string' ? parseCron(cron) : cron;
  if (!c.min.has(d.getMinutes()) || !c.hour.has(d.getHours()) || !c.mon.has(d.getMonth() + 1)) return false;
  const dom = c.dom.has(d.getDate()), dow = c.dow.has(d.getDay());
  return c.domAny && c.dowAny ? true : c.domAny ? dow : c.dowAny ? dom : dom || dow; // cron's rule: either day field
}

/** Runs workflows when their schedule comes up (checked every 15 s). run(wf) is called when one is due; while it
 *  says it is busy, due ones wait their turn (in order) rather than being dropped. */
export class Scheduler {
  constructor(store, { run, busy = () => false, log = () => {} }) { Object.assign(this, { store, run, busy, log }); this.queue = []; }
  start() { this.timer = setInterval(() => this.tick().catch((e) => this.log(`schedule: ${e.message}`)), 15_000); this.tick().catch(() => {}); return this; }
  stop() { clearInterval(this.timer); }
  async tick(now = new Date()) {
    const minute = Math.floor(now.getTime() / 60000);
    for (const wf of this.store.list()) {
      if (!wf.schedule?.cron || !wf.schedule.on) continue;
      let due = false; try { due = cronMatches(wf.schedule.cron, now); } catch (e) { this.log(`schedule of "${wf.name}": ${e.message}`); continue; }
      if (!due || wf.schedule.lastMinute === minute || this.queue.includes(wf.name)) continue;
      wf.schedule.lastMinute = minute; wf.schedule.lastRun = now.toISOString(); this.store.save(wf);
      this.queue.push(wf.name);
      this.log(`schedule: "${wf.name}" is due (${wf.schedule.text ?? wf.schedule.cron})`);
    }
    while (this.queue.length && !this.busy()) {
      const name = this.queue.shift(); const wf = this.store.get(name);
      if (wf) await this.run(wf, { scheduled: true });
    }
  }
}

// ---------------------------------------------------------------- what you say
// Recording on and off is matched by words (fast, and must never miss). The rest only goes to the planner (to read
// names, lists and times) when a line plainly is about workflows or names a saved one, so ordinary tasks pay nothing.
export const STOP_RECORDING = /^(ok(ay)?[,.]?\s+)?(stop|end|finish|done|that'?s it|that is it|save( it| that| this)?)( recording| it| now)?\b/i;
export const CANCEL_RECORDING = /^(cancel|discard|scrap|forget)( (it|that|this|the recording))?\b|^never ?mind\b|^don'?t save\b/i;
const ABOUT = /\b(record|recording|watch me|workflows?|routines?|macros?|save (that|this|it)|remember (that|this|how)|schedul\w*|every (day|morning|evening|night|week\w*|hour|minute|mon\w*|tue\w*|wed\w*|thu\w*|fri\w*|sat\w*|sun\w*)|each (day|morning)|turn (on|off)|switch (on|off)|enable|disable)\b/i;

const ROUTER = `You read one line the user said to a PC assistant and decide if it is about saved workflows (recorded routines it can replay). Reply with ONLY a JSON object:
{"intent": "...", "name": "...", "names": [...], "cron": "...", "when": "..."}
intents:
- "record": start recording a new workflow while the user shows it ("watch me", "record this", "learn how I ..."). "name" if they gave one.
- "save_last": save what the assistant just did as a workflow ("save that as X", "remember that as X"). "name" required.
- "run": run saved workflows now ("run X", "do my X", "start X then Y"). "names": the saved names, in order.
- "list": say which workflows exist.
- "delete": delete one. "name".
- "schedule": run one on a schedule ("every weekday at 8 run X", "run X every 30 minutes"). "name", "cron" (5-field cron: minute hour day month weekday; weekdays 1-5), "when" (the schedule in a few words).
- "unschedule": remove a schedule. "name".
- "on" / "off": turn a workflow's schedule on or off ("turn on X", "pause X"). "name".
- "routine": make a new workflow that runs others in order ("make a routine called M that does X then Y"). "name" (the new one), "names" (the saved ones, in order).
- "none": anything else (an ordinary task for the PC, small talk).
Saved workflows: NAMES
Use saved names exactly as listed. If the line asks for a saved workflow that is not in the list, use "none".`;

export async function route(text, { store, planner }) {
  text = String(text ?? '').trim();
  const named = store.find(text);
  if (!ABOUT.test(text) && !named) return { intent: 'none' };
  const names = store.list().map((w) => w.name);
  const r = await planner.ask([{ role: 'system', content: ROUTER.replace('NAMES', names.length ? names.map((n) => `"${n}"`).join(', ') : '(none yet)') }, { role: 'user', content: text }], { maxTokens: 160 });
  const j = r.json ?? { intent: 'none' };
  j.ms = r.ms;
  // names must be real saved ones (by the same word match), except a new name for record/save_last/routine
  const real = (n) => store.find(n)?.name ?? null;
  if (['run'].includes(j.intent)) { j.names = (j.names?.length ? j.names : [j.name]).map(real).filter(Boolean); if (!j.names.length) return { intent: 'none', ms: j.ms }; }
  if (['delete', 'schedule', 'unschedule', 'on', 'off'].includes(j.intent)) { j.name = real(j.name ?? text); if (!j.name) return { intent: 'unknown_name', said: text, ms: j.ms }; }
  if (j.intent === 'routine') j.names = (j.names ?? []).map(real).filter(Boolean);
  if (j.intent === 'schedule') { try { parseCron(j.cron); } catch (e) { return { intent: 'bad_schedule', name: j.name, error: e.message, ms: j.ms }; } }
  return j;
}
