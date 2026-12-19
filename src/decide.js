// The decision engine: laya (github.com/NandhaKishorM/laya, Apache 2.0) on the CPU, in tools/laya (serve.py, its own
// Python venv). Quick typed calls (pick one, yes/no) that the big models were making badly or not at all, in tens of
// milliseconds, each with how sure it is. Travis, 2026-12-16: "we want the decision model to make [their] decisions".
//   lineDuringWork: Travis speaks while Jarvis is working: carry on, guidance for the task, stop, or something new.
//   routeStep: each step of a screen task: a direct command (open a site, app, folder or window, close one) or the
//              screen. Travis, 2026-12-16: "[They've] got to know what is faster ... navigate the screen or just issue the
//              command."
// Every call is kept in data/decisions.jsonl (what it was asked, what it answered, and later what turned out right),
// the rows it will be taught from. Not loaded, slow or unsure: the answer is null and the old behaviour stands.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, openSync, statSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ROOT, OWNER, NAME } from './config.js';
import { log } from './log.js';
import * as modelsUp from './models-up.js';
import { killTree as killTreeAsync, killTreeSync } from './proc-tree.js';

const DIR = path.join(ROOT, 'tools', 'laya');
const PY = path.join(DIR, 'venv', 'Scripts', 'python.exe');
const PORT = 4817; // the planner is 4807
const URL = `http://127.0.0.1:${PORT}`;
const FILE = path.join(DATA_DIR, 'decisions.jsonl');
const ENGINE = process.env.LAYA_ENGINE || 'vega';

let proc = null;
let ready = false;

async function health() { try { const r = await fetch(`${URL}/health`, { signal: AbortSignal.timeout(1000) }); return r.ok ? await r.json().catch(() => ({ ok: true })) : null; } catch { return null; } }
async function healthy() { return !!(await health()); }
// The time of the teaching on disk (teach.py writes heads/manifest.json); serve.py reports the one it loaded.
// serve.py's own time counts too (as serve.py reports it), so a changed server is replaced as well.
function headsStamp() { try { return Math.floor(Math.max(statSync(path.join(DIR, 'heads', 'manifest.json')).mtimeMs, statSync(path.join(DIR, 'serve.py')).mtimeMs) / 1000); } catch { return null; } }
// The engine as a whole tree: the venv's python.exe is a launcher that runs the real interpreter as its child, so
// killing the launcher alone can leave the engine running (and answering on the port with old teaching).
// Through proc-tree.js (children started after their parent only), never taskkill /T: see proc-tree.js for why.
function killTree(pid) { return killTreeAsync(pid).catch(() => {}); }
function listenerPid() {
  return new Promise((r) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`],
    { windowsHide: true, timeout: 15_000 }, (err, out) => r(Number(String(out).trim()) || null)));
}

/** Starts the engine in the background (or uses one already listening, when it runs on the teaching on disk).
 *  Loading takes a minute or so on the CPU; until then every decision is null. */
export async function start() {
  if (!existsSync(PY)) { log('decide', { message: 'decision engine not installed (tools/laya/venv)' }); return; }
  const h = await health();
  if (h && h.heads != null && h.heads === headsStamp()) { ready = true; return; }
  if (h) { // an engine left running from before (or from before the last teach.py): replaced, so the new teaching is used
    const pid = h.pid ?? await listenerPid();
    log('decide', { message: `an engine on older teaching was still running (pid ${pid ?? '?'}): replacing it` });
    if (pid) await killTree(pid);
    for (let i = 0; i < 50 && await healthy(); i++) await new Promise((r) => setTimeout(r, 200));
  }
  const out = openSync(path.join(DIR, 'serve.log'), 'w');
  proc = spawn(PY, ['-I', path.join(DIR, 'serve.py')], { cwd: DIR, windowsHide: true, stdio: ['ignore', out, out],
    env: { ...process.env, LAYA_PORT: String(PORT), LAYA_ENGINE: ENGINE, HF_HUB_DISABLE_TELEMETRY: '1' } });
  modelsUp.program('decisions', proc.pid);
  proc.on('exit', (code) => { ready = false; proc = null; modelsUp.program('decisions'); log('decide', { message: `decision engine exited (${code}), see tools/laya/serve.log` }); });
  const t0 = Date.now();
  while (proc && Date.now() - t0 < 600_000) {
    if (await healthy()) { ready = true; log('decide', { message: `decision engine (${ENGINE}) ready in ${((Date.now() - t0) / 1000).toFixed(0)} s` }); return; }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// Called on exit (index.js), where only synchronous work runs: the whole tree, at once.
export function stop() {
  if (proc && proc.exitCode === null) { try { killTreeSync([proc.pid]); } catch { proc.kill(); } }
  proc = null; ready = false;
}
export const isReady = () => ready;

function keep(row) { try { appendFileSync(FILE, JSON.stringify({ at: new Date().toISOString(), engine: ENGINE, ...row }) + '\n'); } catch {} }

/** One call to the engine: laya's answers, or null (not loaded, too slow, or it failed). */
export async function decide(state, questions, { timeoutMs = 1500 } = {}) {
  if (!ready) return null;
  try {
    const r = await fetch(`${URL}/decide`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ state, questions }), signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json();
    if (j.error) throw new Error(j.error);
    return j;
  } catch (err) { log('decide', { message: `decision failed: ${err.message}` }); return null; }
}

// An answer is taken only when the engine routes it auto: its conformal set holds that one answer and it doesn't
// abstain. Never on the confidence number (laya's README: a fitted head can say 1.000 and be wrong; route stays right).
// 2026-12-16, untaught: every answer came back review. Taught on 74 rows (tools/laya/teach.py): 15 of 18 lines it never
// saw right, 15 routed auto, 13 of those right, and the two misses were stop<->guide (both fall back to the old way).
const taken = (a) => a?.route === 'auto';

const LINE_Q = { line: { type: 'choice',
  instructions: NAME + ' is in the middle of doing a task for ' + OWNER + '. What does ' + OWNER + '\'s new line mean for that task?',
  criteria: {
    keep_going: 'they tell ' + NAME + ' to carry on: yes, go ahead, do it, that\'s right, there you go, approving or encouraging what it is doing',
    guide: 'they add information or a correction for the task in progress: which person, which item, where it is, what to pick',
    stop: 'they want the work stopped, or complain that it is going wrong, circling or doing the wrong thing',
    new: 'they ask for something different, a new request or a question that is not about the task in progress',
  } } };

// How a screen step is done: a direct command (fast, no looking) or the screen (the planner looks and clicks). Read on
// the step's words alone. tools/laya/teach/route_step.jsonl teaches it; data/decisions.jsonl rows with a "gold" (what
// the outcome showed was right) teach it more each time teach.py runs. src/screen/direct.js does the direct ones.
export const ROUTE_Q = { route: { type: 'choice',
  instructions: NAME + ' is asked to do this one step on the PC. What is the fastest way to do it: one direct command, or working the screen (looking at it and clicking inside a page or program)?',
  criteria: {
    open_web: 'open a website, web page, link or online account in the browser, or search the web or a site for something (YouTube, Gmail, Facebook, Google, a .com address, "search YouTube for", "look up X on Amazon")',
    open_app: 'start or bring up a program on this PC (Notepad, Chrome, Spotify, Calculator, Steam, Discord, Word, Paint, the terminal)',
    open_place: 'open a folder, a file or a Windows settings page (downloads, documents, the bots folder, wifi settings, sound settings)',
    switch_window: 'bring a window that is already open to the front, switch or go back to it',
    close_window: 'close a program or window',
    screen: 'needs looking at what is on the screen and working inside a page or program: clicking a post, a button, a video or a link on it, liking, commenting, typing into it, filling a form, reading or checking what it shows, scrolling, drawing, playing a game',
  } } };
export const routeState = (step) => `Step: "${step}"`;

/** How to do one screen step: { choice, sure, confidence, ms } or null (engine not loaded, slow or failed). */
export async function routeStep(step) {
  const state = routeState(step);
  // ~0.4 s on the CPU (serve.py's thread count); 1.5 s leaves room for a busy CPU before the rules take over.
  const j = await decide(state, ROUTE_Q, { timeoutMs: 1500 });
  const a = j?.answers?.route;
  if (!a) return null;
  const out = { choice: a.choice, sure: taken(a), confidence: a.answer_confidence, route: a.route, ms: j.ms };
  keep({ kind: 'route_step', state, answer: out });
  log('decide', { message: `step "${step.slice(0, 60)}": ${out.choice}${out.sure ? '' : ' (unsure, not used)'}`, ...out });
  return out;
}

/** What the outcome showed was the right way for a step (taught from at the next teach.py). how: what was done and
 *  how long it took, kept beside it so "what is faster" can be read back. */
export function routeOutcome(step, gold, how = {}) { keep({ kind: 'route_step', state: routeState(step), gold, how }); }

/** Travis spoke while Jarvis works on `task`. Returns { choice, sure, ms } or null; choice is keep_going, guide,
 *  stop or new, and only counts when sure is true. */
export async function lineDuringWork(task, line) {
  const state = `Task in progress: ${task}\n${OWNER} just said: "${line}"`;
  const j = await decide(state, LINE_Q, { timeoutMs: 1200 });
  const a = j?.answers?.line;
  if (!a) return null;
  const out = { choice: a.choice, sure: taken(a), confidence: a.answer_confidence, route: a.route, ms: j.ms };
  keep({ kind: 'line_during_work', state, answer: out });
  log('decide', { message: `"${line.slice(0, 60)}" during work: ${out.choice}${out.sure ? '' : ' (unsure, not used)'}`, ...out });
  return out;
}
