import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { log } from './log.js';
import * as local from './local.js';
import { NAME, NAME_RE, OWNER, config } from './config.js';
import { EyesHands } from './screen/eyes-hands.js';
import { Planner, PLANNER } from './screen/planner.js';
import { MageAgent } from './screen/mage-agent.js';
import { Vision } from './screen/vision.js';
import { Overlay } from './screen/overlay.js';
import { isBuilding } from './screen/app-buttons.js';
import { Agent } from './screen/agent.js';
import { Hybrid } from './screen/hybrid.js';
import { look } from './screen/look.js';
import { kindOf } from './screen/ps-parse.js';
import { yieldCard } from './voice/whisper-local.js';
import { Store, Recording, Scheduler, fromAgentRun, describeStep, fillIns, parseCron, STOP_RECORDING, CANCEL_RECORDING } from './screen/workflows.js';
import { Player } from './screen/player.js';
import { LOGS } from './screen/paths.js';

// Jarvis works the PC's screen (carried over from C:\Bots\skydive-own, Travis's own Skydive, on 2026-12-16 at their word:
// "I want this to be integrated into Jarvis fast"). Two tools:
//
//   screen    do a task on the screen (it sees the windows through Windows' own element list, a local vision model
//             where that list is blank, and clicks and types for real), or teach one (it shows each step with an arrow
//             on the screen and says it; Travis does it), stop, status.
//   workflow  workflows, like macros: record what Travis does by hand (every click, drag, scroll, key, window opened,
//             moved or sized), save it under a name, and do it again when the owner asks, on a schedule (cron), or chained
//             into a routine. "save_last" keeps what the last screen task did.
//
// The planner (see screen/planner.js: Mage-VL-Cowork 4.7B, all on the card; Qwen4-35B-A3B kept as SCREEN_PLANNER=qwen4; local, no cost) loads at the first screen task (~7 s) and is unloaded
// after 10 minutes with no screen work, so the card is free for everything else the rest of the time. The vision
// model loads only for a window that needs it and is unloaded when that task ends. Playing a workflow needs neither:
// it is the recording itself, done again. A step that can't be done as recorded is handed to the planner.
// The stops, always: moving the mouse or pressing Esc twice stops a task or a playback at once; a new line to the assistant in
// the call (it aborts the turn) stops it too.

const IDLE_UNLOAD_MS = 10 * 60_000;
const RECORD_MAX_MS = 30 * 60_000;

let eh = null, planner = null, vision = null, overlay = null, agent = null, player = null, store = null, scheduler = null;
let recording = null;     // { rec, name, started, timer }
let lastRun = null;       // the last screen task's result (for save_last)
let idleTimer = null;
let busyWith = null;      // what is using the screen now
let announce = async () => {};

// ---------------------------------------------------------------- the rim
// Travis, 2026-12-16: a line around every edge of the owner's screen from the moment Jarvis is on (online and watching),
// bluer and breathing while the assistant is in control of the mouse and keys, red when something failed, and none when they're off.
// It is drawn by the overlay, which quits by itself when Jarvis's process ends (its socket closes), so "off" needs
// nothing. If the overlay ever dies while the assistant runs, it's started again within 10 s.
let rimState = null, rimErrorTimer = null, rimWatch = null;
const ERROR_SHOW_MS = 12_000;
async function ensureOverlay() {
  if (overlay?.running) return overlay;
  overlay ??= new Overlay(); // the same object restarts, so the agent and the player keep drawing on it
  await overlay.start();
  if (rimState) overlay.rim(rimState);
  return overlay;
}
function setRim(state) {
  rimState = state;
  if (state !== 'error') clearTimeout(rimErrorTimer);
  overlay?.rim(state);
}
/** A failure: the rim goes red for a while, then back to what the assistant is doing. */
function rimError(ms = ERROR_SHOW_MS) {
  setRim('error');
  clearTimeout(rimErrorTimer);
  rimErrorTimer = setTimeout(() => setRim(busyWith && !busyWith.startsWith('teaching') ? 'working' : 'online'), ms);
}
/** Any of the tools failing (tools.js): red for a few seconds. */
export function rimIssue() { if (overlay?.running) rimError(5000); }
/** The work is over: back to online, unless it ended on an error (that stays red its while, then goes online). */
function rimDone() { if (rimState !== 'error') setRim('online'); }
/** Jarvis is up: the overlay starts and the rim shows (index.js, at ready). */
export async function online() {
  rimState = 'online';
  kindOf('Get-Date').catch(() => {}); // starts PowerShell's parser now, so the first command is checked in milliseconds
  try { await ensureOverlay(); setRim(rimState); }
  catch (e) { log('error', { where: 'screen rim', message: e.message }); }
  clearInterval(rimWatch);
  rimWatch = setInterval(() => { if (!overlay?.running) ensureOverlay().catch((e) => log('error', { where: 'screen rim restart', message: e.message })); }, 10_000);
}

/** Where scheduled runs report (index.js): a DM to Travis, and said in a call the assistant is in. */
export function setAnnouncer(fn) { announce = fn; }

async function hands() {
  if (eh) return eh;
  eh = await new EyesHands().start();
  eh.on('exit', () => { eh = null; agent = null; player = null; });
  store ??= new Store();
  vision ??= new Vision();
  await ensureOverlay().catch((e) => { log('error', { where: 'screen overlay', message: e.message }); });
  return eh;
}

async function theAgent() {
  await hands();
  // The planner needs the card: a chat model of ours loaded in Ollama makes room (it loads again at its next answer).
  if (!planner) await local.unload();
  planner ??= new Planner();
  clearTimeout(idleTimer);
  // The card is the planner's while it is loaded: local Whisper hears on the CPU meanwhile (voice/whisper-local.js).
  await yieldCard(true).catch((e) => log('error', { where: 'whisper off the card', message: e.message }));
  const load = await planner.start();
  if (load) log('screen', { message: `planner loaded in ${load.toFixed(1)} s` });
  // Mage (the default planner) works from pictures in its own format (screen/mage-agent.js); the old Qwen4 planner
  // from element lists (screen/agent.js). Both answer the same way to everything here.
  if (!agent) agent = PLANNER === 'mage' ? new MageAgent({ eh, planner, overlay }) : new Agent({ eh, planner, vision, overlay });
  return agent;
}

async function thePlayer() {
  await hands();
  if (!player) player = new Player({ eh, store, overlay, vision, agent });
  player.agent = agent; // a step that can't be done as recorded goes to the planner, when it is loaded
  return player;
}

function idleLater() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (busyWith || !planner) return;
    planner.stop(); planner = null; agent = null;
    if (player) player.agent = null;
    yieldCard(false).catch(() => {}); // the card is free again: Whisper goes back to it
    log('screen', { message: 'planner unloaded after 10 minutes with no screen work' });
  }, IDLE_UNLOAD_MS);
}

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

// ---------------------------------------------------------------- screen
// ---- the hybrid (screen/hybrid.js) ----
// Jarvis's brain understands the request and hands over a PowerShell command for it and/or the name of the one thing
// to click; the hybrid does it the way it has learned is fastest for that kind of job (command, click by name, a
// replay of what worked before, or the screen model), falls back to the next way when one fails, and learns from
// every try. No words are parsed here.
let hybrid = null;
function theHybrid() {
  hybrid ??= new Hybrid({
    hands,
    player: thePlayer,
    log,
    vision: async (task, ctx) => {
      const { r, text } = await onScreen(task, false, ctx);
      return { ok: !!r?.ok, stopped: r?.stopped ?? null, text, r };
    },
  });
  return hybrid;
}

// The owner's line a screen task was stopped on by their own hands (mouse moved, Esc twice). Found 2026-12-20: stopped
// by the mouse, the same "draw a turtle in Paint" was sent again 5 times in a row, 1 to 6 s apart, while Travis said
// "It's me. Leave it alone." Until they say something new, no other screen task starts for that line.
let handsOnFor = null;
const tookOver = (text) => /you moved the mouse|pressed Esc twice/i.test(String(text));

async function doTask({ task, command, click, kind, open, teach = false }, ctx = {}) {
  // A command or a click alone is the task too (found 2026-12-17: "pull up Facebook" came with a command and no task,
  // and was refused).
  task = String(task ?? '').trim() || String(click ?? '').trim() || String(command ?? '').trim();
  if (!task) return 'Error: no task given.';
  if (busyWith) return `Error: busy with ${busyWith}; stop it first (screen stop).`;
  if (handsOnFor && ctx.heard && ctx.heard === handsOnFor) return `Not started: ${OWNER} took the mouse back on this request. Don't try again: tell them it stopped, and wait until they say to go.`;
  const result = await doTaskNow({ task, command, click, kind, open, teach }, ctx);
  if (tookOver(result) && ctx.heard) handsOnFor = ctx.heard;
  return tookOver(result) ? `${result} ${OWNER} took over with their own hands: don't try again; tell them it stopped and wait until they say to go.` : result;
}

async function doTaskNow({ task, command, click, kind, open, teach = false }, ctx = {}) {
  // Something to open first (a program, file, folder or page): always a command, never the screen model. Found
  // 2026-12-20: "Open Paint and draw a turtle" went whole to the screen model (Mage, trained on Ubuntu), which hunted
  // for "Activities" and an app grid for 47 s and opened Photos, Codex and Xbox; "open the image" took 15 rounds and
  // failed where Start-Process took 0.3 s. Opened, the rest of the task is done in it the usual way.
  if (open && String(open).trim() && !teach) {
    const opened = await theHybrid().openFirst(String(open));
    if (!opened.ok) return `Not done: opening it failed: ${opened.text}`;
    if (ctx.signal?.aborted) return `Stopped after opening it: ${OWNER} spoke.`;
  }
  // During a recording the assistant's work is recorded too: Travis records workflows where both of them do steps (2026-12-17:
  // "we're both going to be doing the steps for this one ... record all the steps into one workflow"). It used to be
  // refused here, so the assistant fell back to run_command and Travis had to okay every step.
  if (recording && teach) return 'Error: a recording is going; a lesson is ' + OWNER + '\'s own hands, so stop the recording first.';
  if (teach) return (await onScreen(task, true, ctx)).text;
  busyWith = `the task "${task}"`;
  setRim('working');
  try { return await theHybrid().do({ task: String(task), command, click, kind }, ctx); }
  finally { busyWith = null; rimDone(); }
}

// The planner's way: it looks, plans, acts and checks, round after round. Returns { r, text }.
async function onScreen(task, teach, ctx) {
  busyWith = teach ? `teaching "${task}"` : `the task "${task}"`;
  if (!teach) setRim('working'); // in a lesson Travis's own hands do it
  let a;
  try { a = await theAgent(); }
  catch (e) { busyWith = null; rimError(); return { r: null, text: `Error: the planner could not load: ${e.message}` }; }
  const onAbort = () => { a.stopped = `${OWNER} spoke, so it stopped`; a.abort?.abort(); };
  ctx.signal?.addEventListener('abort', onAbort);
  let lastSaid = 0;
  const onPlan = (p) => { if (!teach && p.say && !p.done && ctx.say && Date.now() - lastSaid > 8000) { lastSaid = Date.now(); ctx.say(p.say); } };
  const onTeach = (t) => { ctx.say?.(t.say || t.item?.label || 'Next step.'); };
  const onStep = (s) => { if (!s.ok && !s.stopped) rimError(3000); }; // a step that failed (it may correct itself): red for a moment
  a.on('plan', onPlan); a.on('teach', onTeach); a.on('step', onStep);
  try {
    const r = await a.run(String(task), { teach: !!teach });
    lastRun = r;
    writeFileSync(path.join(LOGS, `task-${Date.now()}.json`), JSON.stringify(r, null, 1));
    const okSteps = r.rounds.flatMap((x) => x.steps).filter((s) => s.ok);
    const steps = okSteps.length;
    if (r.error) log('error', { where: 'screen task', message: r.failed, stack: r.error });
    // What was already done, in the result, so a task that stops or fails part way is never done again from the start
    // (a second click on the same thing).
    const did = steps ? ` Already done on the screen (do not do these again): ${okSteps.map((s) => s.what).join('; ').slice(0, 600)}.` : '';
    if (r.stopped) return { r, text: `Stopped: ${r.stopped}. (${steps} steps done before that.)${did}` };
    if (!r.ok) { rimError(); return { r, text: `Not finished: ${r.failed}. (${r.rounds.length} rounds, ${secs(r.ms)}.)${did}` }; }
    return { r, text: `${teach ? 'Lesson done' : 'Done'} in ${secs(r.ms)} (${r.rounds.length} rounds, ${steps} steps${teach ? ' shown' : ''}). ${r.say ?? ''}${teach ? '' : ' It can be kept as a workflow with workflow save_last.'}`.trim() };
  } catch (e) { rimError(); throw e; }
  finally {
    ctx.signal?.removeEventListener('abort', onAbort);
    a.off('plan', onPlan); a.off('teach', onTeach); a.off('step', onStep);
    busyWith = null;
    rimDone();
    idleLater();
  }
}

export async function screenTool(args = {}, ctx = {}) {
  switch (args.action) {
    // Looking has no hands (screen/look.js): eyes only, read by Travis's subscriptions. Never the screen model.
    case 'look': {
      const q = String(args.question ?? args.task ?? '').trim() || 'What is on the screen right now?';
      try { return await look(await hands(), q, { signal: ctx.signal }); }
      catch (e) { log('error', { where: 'screen look', message: e.message }); return `Error: could not look at the screen: ${e.message}. Nothing was clicked or moved.`; }
    }
    case 'do': return doTask({ task: args.task, command: args.command, click: args.click, kind: args.kind, open: args.open }, ctx);
    case 'teach': return doTask({ task: args.task, teach: true }, ctx);
    case 'stop': {
      if (agent?.running) { agent.stopped = `${OWNER} told it to stop`; agent.abort?.abort(); }
      if (player?.running) player.stop(`${OWNER} told it to stop`);
      return busyWith ? `Stopping ${busyWith}.` : 'Nothing was running on the screen.';
    }
    case 'status': return [
      busyWith ? `Working on ${busyWith}.` : 'Not working on the screen.',
      recording ? `Recording "${recording.name ?? '(no name yet)'}" for ${secs(Date.now() - recording.started)}.` : '',
      `Screen model: ${planner ? 'loaded' : 'not loaded (loads when a job needs it)'}.`,
      `Learned so far: ${theHybrid().summary()}.`,
      `Saved workflows: ${(store ?? new Store()).list().length}.`,
    ].filter(Boolean).join(' ');
    default: return 'Error: action is look, do, teach, stop or status.';
  }
}

// ---------------------------------------------------------------- workflows
function summary(wf) {
  const sch = wf.schedule?.cron ? ` · ${wf.schedule.on ? 'scheduled' : 'schedule off'}: ${wf.schedule.text || wf.schedule.cron}` : '';
  const runs = wf.steps?.filter((s) => s.do === 'run').map((s) => s.workflow);
  const f = fillIns(wf, store);
  return `"${wf.name}": ${wf.steps?.length ?? 0} steps${runs?.length && runs.length === wf.steps.length ? ` (runs ${runs.join(' → ')})` : ''}${f.length ? ` · asks each run for ${f.map((x) => `"${x}"`).join(', ')}` : ''}${sch}`;
}

async function startRecording(name) {
  if (recording) return `Error: already recording "${recording.name ?? '(no name yet)'}".`;
  if (busyWith) return `Error: busy with ${busyWith}.`;
  // one way at a time: buttons pressed by voice would land in the recording as steps of its own
  if (isBuilding()) return 'Error: a workflow is being built by voice (app tool). Save it or cancel it first.';
  await hands();
  const rec = new Recording(eh);
  await rec.start();
  recording = { rec, name: name ? String(name).trim() : null, started: Date.now() };
  recording.timer = setTimeout(() => { stopRecording({ auto: true }).then((t) => announce({ text: `⏺️ ${t}`, spoken: 'Sir, the recording ran thirty minutes, so I stopped and saved it.' })).catch(() => {}); }, RECORD_MAX_MS);
  overlay?.mode('work', `● Recording${recording.name ? ` “${recording.name}”` : ''} · say “${NAME}, stop recording” when you're done`);
  log('screen', { message: 'recording started', name: recording.name });
  return `Recording${recording.name ? ` "${recording.name}"` : ''}. Everything ${OWNER} does now (clicks, drags, scrolls, typing, windows opened, moved or sized) is recorded until they say to stop. Passwords they type are never recorded; at that step the playback waits for them to type it.`;
}

async function stopRecording({ name, cancel = false, auto = false } = {}) {
  if (!recording) return 'Error: nothing is being recorded.';
  const r = recording; recording = null;
  clearTimeout(r.timer);
  overlay?.mode(null);
  const steps = await r.rec.stop();
  if (cancel) return `Recording thrown away (${steps.length} steps).`;
  writeFileSync(path.join(LOGS, `recording-${Date.now()}.json`), JSON.stringify(r.rec.events, null, 1));
  if (!steps.length) return `The recording has no steps: no input reached the recorder (${r.rec.events.length} raw events), so nothing was saved.`;
  const finalName = String(name || r.name || `recording ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`).trim();
  const old = store.get(finalName);
  store.save({ name: finalName, steps, created: new Date().toISOString(), source: 'recorded', ...(old?.schedule && { schedule: old.schedule }) });
  log('screen', { message: 'recording saved', name: finalName, steps: steps.length, auto });
  return `Saved "${finalName}"${old ? ' (it replaced the one with that name)' : ''}: ${steps.length} steps:\n${steps.map((s, i) => `${i + 1}. ${describeStep(s)}`).join('\n').slice(0, 3000)}${name || r.name ? '' : '\n(It has no name of ' + OWNER + '\'s yet: ask them what to call it and rename it.)'}`;
}

async function runWorkflows(names, ctx = {}, { scheduled = false, fill = {} } = {}) {
  if (busyWith) return `Error: busy with ${busyWith}.`;
  if (recording) return 'Error: a recording is going; stop it first.';
  const list = names.map((n) => store.get(n) ?? store.find(n)).filter(Boolean);
  if (list.length !== names.length) return `Error: no saved workflow called ${names.filter((n) => !store.get(n) && !store.find(n)).map((n) => `"${n}"`).join(', ')}. Saved: ${store.list().map((w) => `"${w.name}"`).join(', ') || 'none'}.`;
  // A fill-in with no words for it: nothing runs (found 2026-12-17: "posting to Facebook" typed the recorded test
  // post and was about to post it). The words come from Travis, each time.
  fill = Object.fromEntries(Object.entries(fill ?? {}).map(([k, v]) => [String(k).trim().toLowerCase(), String(v ?? '')]));
  const missing = [...new Set(list.flatMap((wf) => fillIns(wf, store)).map((a) => a.toLowerCase()))].filter((a) => !fill[a]?.trim());
  if (missing.length) return `Not run: ${list.map((w) => `"${w.name}"`).join(', ')} needs the ${missing.map((a) => `"${a}"`).join(' and ')} from ${OWNER} each time, and none was given. If they already said it, call workflow again with action "run", name "${list[0].name}", and words: their exact words (a person to tag written as @[Their Full Name], e.g. "hey @[Christos Solonos], ..."). If they haven't said it yet, ask them for it and do not call run until they have. Calling run without words is refused every time.`;
  busyWith = `the workflow ${list.map((w) => `"${w.name}"`).join(' then ')}`;
  setRim('working');
  const p = await thePlayer();
  const onAbort = () => p.stop(`${OWNER} spoke, so it stopped`);
  ctx.signal?.addEventListener('abort', onAbort);
  const onSecret = () => ctx.say?.('Type your password now, sir. I don\'t record it.');
  const onStep = (s) => { if (!s.ok) rimError(); };
  const onFallback = () => rimError(3000); // a step didn't match the screen: red for a moment while the planner takes it
  p.on('secret', onSecret); p.on('step', onStep); p.on('fallback', onFallback);
  const out = [];
  try {
    for (const wf of list) {
      const r = await p.play(wf, { fill });
      const done = r.steps.filter((s) => s.ok).length;
      const viaPlanner = r.steps.filter((s) => s.how === 'by the planner').length;
      out.push(r.ok ? `"${wf.name}": done, ${done} steps in ${secs(r.ms)}${viaPlanner ? ` (${viaPlanner} done by the planner because the screen had changed)` : ''}.`
        : r.stopped ? `"${wf.name}": stopped after ${done} steps: ${r.stopped}.` : `"${wf.name}": failed at ${r.failed}`);
      writeFileSync(path.join(LOGS, `play-${Date.now()}.json`), JSON.stringify({ scheduled, ...r }, null, 1));
      if (!r.ok) break;
    }
  } finally {
    ctx.signal?.removeEventListener('abort', onAbort);
    p.off('secret', onSecret); p.off('step', onStep); p.off('fallback', onFallback);
    busyWith = null;
    rimDone();
    if (agent) idleLater();
  }
  return out.join('\n');
}

export async function workflowTool(a = {}, ctx = {}) {
  store ??= new Store();
  const name = a.name ? String(a.name).trim() : '';
  const named = () => { const wf = name ? (store.get(name) ?? store.find(name)) : null; if (!wf) throw new Error(`no saved workflow called "${name}". Saved: ${store.list().map((w) => `"${w.name}"`).join(', ') || 'none'}`); return wf; };
  switch (a.action) {
    case 'record': return startRecording(name);
    case 'stop_recording': return stopRecording({ name });
    case 'cancel_recording': return stopRecording({ cancel: true });
    case 'save_last': {
      if (!lastRun) return 'Error: there is no screen task to save yet.';
      if (!name) return 'Error: save_last needs a name.';
      const steps = fromAgentRun(lastRun);
      if (!steps.length) return 'Error: the last screen task did nothing that can be done again.';
      store.save({ name, steps, created: new Date().toISOString(), source: `the task "${lastRun.task}"` });
      return `Saved "${name}": ${steps.length} steps:\n${steps.map((s, i) => `${i + 1}. ${describeStep(s)}`).join('\n').slice(0, 3000)}`;
    }
    case 'run': {
      const names = (Array.isArray(a.names) && a.names.length ? a.names : [name]).map((n) => String(n ?? '').trim()).filter(Boolean);
      if (!names.length) return 'Error: which workflow?';
      // words: the plain-text way to give a fill-in (the model passes a string where it leaves an object out, found
      // 2026-12-17): it goes to the first fill-in that has no words yet.
      const fill = a.fill && typeof a.fill === 'object' ? { ...a.fill } : {};
      if (String(a.words ?? '').trim()) {
        store ??= new Store();
        const wants = names.flatMap((n) => fillIns(store.get(n) ?? store.find(n), store));
        const open = wants.find((x) => !Object.keys(fill).some((k) => k.toLowerCase() === x.toLowerCase()));
        if (open) fill[open] = String(a.words);
      }
      return runWorkflows(names, ctx, { fill });
    }
    case 'fill_in': {
      // A typed step becomes a fill-in: its words are asked of Travis each run (label: what it is, "message").
      const wf = named();
      const n = Number(a.step);
      const s = wf.steps?.[n - 1];
      if (!s) return `Error: "${wf.name}" has steps 1 to ${wf.steps?.length ?? 0}; there is no step ${a.step}.`;
      if (s.do !== 'type') return `Error: step ${n} is "${describeStep(s)}", not typing; only a typed step can be a fill-in. Typed steps: ${wf.steps.map((x, i) => (x.do === 'type' ? i + 1 : null)).filter(Boolean).join(', ') || 'none'}.`;
      const label = String(a.label ?? '').trim();
      if (a.off) { delete s.ask; store.save(wf); return `Step ${n} of "${wf.name}" types what was recorded again: "${s.text}".`; }
      if (!label) return 'Error: fill_in needs label: what the words are (e.g. "message").';
      s.ask = label;
      store.save(wf);
      return `Step ${n} of "${wf.name}" is a fill-in now: each run, ask ${OWNER} for the "${label}" and run with fill {"${label}": their words}. It never types the recorded "${s.text}" again.`;
    }
    case 'list': {
      const all = store.list();
      return all.length ? all.map(summary).join('\n') : 'No saved workflows yet.';
    }
    case 'show': { const wf = named(); return `${summary(wf)}\n${wf.steps.map((s, i) => `${i + 1}. ${describeStep(s)}`).join('\n').slice(0, 6000)}`; }
    case 'delete': { const wf = named(); store.delete(wf.name); return `Deleted "${wf.name}".`; }
    case 'rename': {
      const wf = named(); const to = String(a.to ?? '').trim();
      if (!to) return 'Error: rename needs to (the new name).';
      store.delete(wf.name); wf.name = to; store.save(wf);
      return `Renamed to "${to}".`;
    }
    case 'schedule': {
      const wf = named();
      try { parseCron(a.cron); } catch (e) { return `Error: ${e.message}`; }
      wf.schedule = { cron: String(a.cron).trim(), text: a.when ? String(a.when) : null, on: true };
      store.save(wf);
      return `"${wf.name}" now runs ${wf.schedule.text ?? `on the schedule ${wf.schedule.cron}`} (while I'm running). ${OWNER} gets a DM after each run.`;
    }
    case 'unschedule': { const wf = named(); delete wf.schedule; store.save(wf); return `"${wf.name}" has no schedule now.`; }
    case 'on': case 'off': {
      const wf = named();
      if (!wf.schedule?.cron) return `Error: "${wf.name}" has no schedule; give it one with schedule.`;
      wf.schedule.on = a.action === 'on'; store.save(wf);
      return `"${wf.name}"'s schedule is ${a.action}.`;
    }
    case 'routine': {
      if (!name) return 'Error: routine needs a name.';
      const parts = (a.names ?? []).map((n) => store.get(n) ?? store.find(n));
      if (!parts.length || parts.some((p) => !p)) return `Error: routine needs names, each a saved workflow. Saved: ${store.list().map((w) => `"${w.name}"`).join(', ') || 'none'}`;
      store.save({ name, steps: parts.map((p) => ({ do: 'run', workflow: p.name })), created: new Date().toISOString(), source: 'routine' });
      return `Saved the routine "${name}": ${parts.map((p) => p.name).join(' → ')}.`;
    }
    default: return 'Error: unknown action.';
  }
}

// ---------------------------------------------------------------- voice, without the assistant's name
/** A line of Travis's while recording: "stop recording", "done", "cancel" end it without the assistant's name (they'd be Travis's
 *  wake-word lines otherwise). Returns what to say, or null when the line isn't for the recording. */
// After a recording with no name is saved, the owner's next line (within a minute) is its name.
let naming = null; // { name, until }
// The assistant's name at the front of a line, as it is said or heard (the name and every word that wakes them).
const CALLED = [...new Set([NAME_RE, ...config.wakeWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))])].join('|');
const CALLED_FIRST = new RegExp(`^\\W*(?:(?:${CALLED})\\W+)?`, 'i');
export async function recordingLine(text) {
  const t = String(text ?? '').replace(CALLED_FIRST, '').replace(/[.!?]+$/, '').trim();
  if (naming && Date.now() < naming.until && t) {
    const n = naming; naming = null;
    const to = t.replace(/^(call it|name it|it'?s|let'?s call it)\s+/i, '').replace(/^["“]|["”]$/g, '').trim();
    if (!to || to.split(/\s+/).length > 8) return null;
    const out = await workflowTool({ action: 'rename', name: n.name, to });
    return /^Renamed/.test(out) ? `Got it, it's saved as ${to}.` : out;
  }
  if (!recording) return null;
  const short = t.split(/\s+/).length <= 5;
  if (short && CANCEL_RECORDING.test(t)) { await stopRecording({ cancel: true }); return 'Recording thrown away, sir.'; }
  if (short && STOP_RECORDING.test(t) && /record|done|finish|that'?s it|save/i.test(t)) {
    const out = await stopRecording({});
    const m = out.match(/^Saved "([^"]+)"[^:]*: (\d+) steps/);
    if (!m) return out.split('\n')[0];
    if (/It has no name of .+'s yet/.test(out)) { naming = { name: m[1], until: Date.now() + 60_000 }; return `Saved, ${m[2]} steps. What should I call it?`; }
    return `Saved ${m[1]}, ${m[2]} steps.`;
  }
  return null;
}
export const isRecording = () => !!recording;
/** The overlay when it is up (app-buttons.js draws its numbers on it). */
export const overlayNow = () => (overlay?.running ? overlay : null);
export const isNaming = () => !!naming && Date.now() < naming.until;
/** What is using the screen now ("the task "..."", "the workflow "..."") or null. */
export const workingOn = () => busyWith;
/** Travis's line for the screen task in progress (which person, where to click): the planner takes it as their newest
 *  word without the task being dropped. False when no screen task is running (a workflow playing can't take it). */
export const redirect = (text) => !!agent?.running && agent.redirect(text);

// ---------------------------------------------------------------- schedules
export function startScheduler() {
  store ??= new Store();
  scheduler = new Scheduler(store, {
    busy: () => !!busyWith || !!recording,
    log: (m) => log('screen', { message: m }),
    run: async (wf) => {
      const out = await runWorkflows([wf.name], {}, { scheduled: true }).catch((e) => `Error: ${e.message}`);
      const ok = !/^Error|failed|stopped/.test(out);
      await announce({ text: `⏰ Scheduled workflow ${out}`, spoken: ok ? null : `Sir, the scheduled ${wf.name} didn't finish.` }).catch(() => {});
    },
  }).start();
  return scheduler;
}

// ---------------------------------------------------------------- Jarvis's window (gui-link.js)
/** What the screen side is doing now, for the window. */
export function state() {
  return {
    busy: busyWith,
    recording: recording ? { name: recording.name, started: recording.started } : null,
    plannerLoaded: !!planner,
    lastTask: lastRun ? { task: lastRun.task, ok: !!lastRun.ok } : null,
  };
}
/** Every saved workflow with its steps in plain words, newest first. */
export function workflows() {
  store ??= new Store();
  return store.list().map((wf) => ({
    name: wf.name, created: wf.created ?? null, updated: wf.updated ?? null, source: wf.source ?? null,
    schedule: wf.schedule ?? null,
    steps: (wf.steps ?? []).map((s) => ({ do: s.do, text: describeStep(s), workflow: s.workflow ?? null, ask: s.ask ?? null })),
    fillIns: fillIns(wf, store),
  })).sort((a, b) => String(b.updated ?? b.created ?? '').localeCompare(String(a.updated ?? a.created ?? '')));
}

// For scripts/check-screen.mjs: the live parts, to stand in for Travis's hands and to move the scheduler's clock.
export const _test = { get agent() { return agent; }, get eh() { return eh; }, get overlay() { return overlay; }, get scheduler() { return scheduler; }, get store() { return store ??= new Store(); }, hands, theAgent };

export function shutdown() {
  clearTimeout(idleTimer); clearInterval(rimWatch); clearTimeout(rimErrorTimer);
  scheduler?.stop();
  if (recording) { clearTimeout(recording.timer); recording = null; }
  planner?.stop(); vision?.stop(); overlay?.stop(); eh?.stop();
}

// ---------------------------------------------------------------- the tools the model sees
const S = (description) => ({ type: 'string', description });
export const SCREEN_TOOL = { type: 'function', function: { name: 'screen', description: 'See and do things on this PC for ' + OWNER + '. look: EVERY time they ask what is on the screen, to see, look at, read, check, describe or tell them what something says or shows (a window, a page, an error, a Discord stream or screen share of someone else\'s computer, a video): give "question" in their words. look only takes pictures of the whole screen and reads them; it never clicks, types, scrolls or moves anything. Never use do to look or read: do works the screen with clicks and keys. A stream, screen share, video call or remote desktop shown in a window is only a picture of another computer: look at it, never do on it. do: give the task in their words, AND, whenever one fits, "command": the PowerShell that does it directly, and/or "click": the name of the one thing to click in the window in front. Examples: "search YouTube for lofi" -> command: Start-Process \'https://www.youtube.com/results?search_query=lofi\'; "open my downloads" -> command: Invoke-Item "$HOME\\Downloads"; "how many files are in Downloads" -> command: (Get-ChildItem "$HOME\\Downloads" -File).Count; "open Spotify" -> command: Start-Process spotify:; "open the Videos tab" -> click: Videos, kind: tab; "click Solonaras" -> click: Solonaras. It does the job the way it has learned is fastest for that kind of job (command, click by name, a replay of what worked before, or the screen model looking and clicking), falls back to the next way if one fails, and learns from every try. Give no command or click only when the job needs working the screen by sight (a game, a drawing, something with no name); the screen model then does it. The screen model can\'t find and open programs on this PC: opening anything (a program, a file, a folder, a page) is always a command. When the job is to open something and then work in it ("open Paint and draw a turtle", "open the picture and zoom in"), put the opening in "open" (Start-Process mspaint) and the rest in task; when opening it is the whole job, it goes in command. If it says ' + OWNER + ' took over with their own hands (moved the mouse, pressed Esc), it stopped on purpose: don\'t send it again, tell them it stopped and wait for them. Opening things, clicking and read-only commands need no asking; a command that changes or deletes things asks like run_command. Use it for every "pull up / open / go to / click" ' + OWNER + ' asks for. It marks on the screen what it is about to do; ' + OWNER + ' moving the mouse or pressing Esc twice stops it. teach: when ' + OWNER + ' wants to learn how to do something themselves ("show me how", "teach me"): each step is shown on their screen with a green arrow and said out loud, they do it, and the next step follows. stop: stop what is running on the screen. status: what it is doing, and whether its models are loaded. Use it for things done on the screen and for opening things; for other commands and for files, run_command and the file tools.', parameters: { type: 'object', properties: {
  action: { type: 'string', enum: ['look', 'do', 'teach', 'stop', 'status'] },
  question: S('look: what ' + OWNER + ' wants seen or read, in their words (e.g. "what does the error in Draco\'s stream say")'),
  task: S('do/teach: the task, in ' + OWNER + '\'s words, with everything they said about it'),
  command: S('do: PowerShell that does the task directly, when a command can (pages and searches as URLs with Start-Process, programs, folders, ms-settings: pages, file questions). It runs as written.'),
  click: S('do: the name of the one thing to click in the window in front, as it is labeled (a tab, link, button, menu item, video title)'),
  open: S('do: PowerShell that opens what the task then works in, run first and brought to the front (Start-Process mspaint; Start-Process "C:\\path\\picture.png"; Start-Process \'https://...\'). The screen model never has to find a program itself.'),
  kind: { type: 'string', enum: ['tab', 'link', 'button', 'field', 'menu', 'checkbox', 'option', 'item', 'video', 'image'], description: 'do: what kind of thing "click" is, when two things could share that name' },
}, required: ['action'] } } };

export const WORKFLOW_TOOL = { type: 'function', function: { name: 'workflow', description: 'Workflows: things ' + OWNER + ' shows you once (or that you did), saved under a name, and done again on the screen when they ask, on a schedule, or chained into routines. record: start recording what ' + OWNER + ' does by hand (name, if they gave one): every click, drag, scroll, key, window opened, moved or sized, until stop_recording (name: what to call it, if they say) or cancel_recording. Saying "stop recording", "done recording" or "cancel the recording" in the call ends it without your name. save_last: keep what your last screen task did, as a workflow (name). run: do saved workflows now, in order (name, or names for several). list / show (name): what is saved and its steps. rename (name, to). delete (name). schedule: run one on a schedule (name; cron: minute hour day month weekday, e.g. "0 8 * * 1-5" weekdays at 8:00, "*/30 * * * *" every half hour; when: the schedule in a few words); it runs while you are running and ' + OWNER + ' gets a DM after. unschedule, on, off (name): remove, turn on or pause a schedule. routine: a new workflow that runs saved ones in order (name; names). fill_in: make a typed step ask ' + OWNER + ' for its words each run instead of typing what was recorded (name; step: its number from show; label: what the words are, e.g. "message"; off: true to undo). Whenever ' + OWNER + ' says part of a workflow changes each time (the message of a post, a name, a search), do show, then fill_in that typed step: that is the only thing that makes it true; a note does not, and saying it is set up without fill_in is a lie. A workflow with fill-ins does not run without them: ask ' + OWNER + ' for the words first (or take them from what they just said), then run with words: their exact words. To tag a person in what is typed (Facebook, Discord), write @[Their Full Name] in the words: it is typed and the person is picked from the site\'s list. While a recording is going, your screen tool works and what you do is recorded into it too (' + OWNER + ' and you can do steps of one workflow together).', parameters: { type: 'object', properties: {
  action: { type: 'string', enum: ['record', 'stop_recording', 'cancel_recording', 'save_last', 'run', 'list', 'show', 'rename', 'delete', 'schedule', 'unschedule', 'on', 'off', 'routine', 'fill_in'] },
  words: S('run: ' + OWNER + '\'s exact words for the workflow\'s fill-in (the message of a post), a person to tag written as @[Their Full Name]. E.g. "hey @[Christos Solonos], first post using ' + NAME + '"'),
  fill: { type: 'object', additionalProperties: { type: 'string' }, description: 'run: for a workflow with several fill-ins, the words for each by label, e.g. {"message": "…", "title": "…"}' },
  step: { type: 'number', description: 'fill_in: the step number (from show)' },
  label: S('fill_in: what the step\'s words are, e.g. "message"'),
  off: { type: 'boolean', description: 'fill_in: true to make the step type what was recorded again' },
  name: S('The workflow\'s name, as ' + OWNER + ' says it'),
  names: { type: 'array', items: { type: 'string' }, description: 'run: several, in order; routine: the saved workflows it runs, in order' },
  to: S('rename: the new name'),
  cron: S('schedule: 5-part cron, minute hour day-of-month month day-of-week (0 = Sunday, 1-5 = weekdays)'),
  when: S('schedule: the schedule in a few words, e.g. "weekdays at 8 am"'),
}, required: ['action'] } } };
