import { appendFileSync, existsSync, readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, OWNER, NAME } from './config.js';
import { readOnlyCommand } from './reflex.js';

// The audit log (Travis, 2026-12-03: "[they don't] know the actions [they've] completed. [They need] an audit log... Every action
// that is performed and who performed it, so that [they] can go back and look at little bullshit like this").
// Found that morning: told "switch her back over to the base model", Jarvis called amy_training use; the desk switched
// Amy and restarted her at 07:25:56, but the call never came back (her new windows held its output pipe open), so the
// tool was never logged, the turn never ended and nothing went into the memory. Two minutes later the assistant told Travis they
// hadn't changed her.
//
// So every action is written down the moment it STARTS, and again when it ends: one that never ends shows as still
// running, never as nothing. data/audit.jsonl, one row each:
//   { id, phase: 'start', t, who, action, what, args, approved, because }   who did it, what, who let it run, for which line
//   { id, phase: 'end', t, outcome: done|failed|refused, result, ms }
//   { id, phase: 'event', t, who, action, what, outcome, result }           something done in one go (a decision, an event)
// Beside it, Amy's training desk keeps its own (C:\Bots\ai-evolution\brain\desk\audit.jsonl, written by amy_desk.py with
// who ran it), so a change to Amy by anyone, Jarvis or not, is in front of the assistant too.

const FILE = path.join(DATA_DIR, 'audit.jsonl');
export const DESK_AUDIT = path.join(process.env.AIEVO_DIR || 'C:\\Bots\\ai-evolution', 'brain', 'desk', 'audit.jsonl');
const BOOT = `${Date.now().toString(36)}`; // this run of the bot: a start row from another run with no end never finished
let seq = 0;

const clipArgs = (args = {}) => {
  const out = {};
  for (const [k, v] of Object.entries(args ?? {})) {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    out[k] = s.length > 400 ? `${s.slice(0, 400)}… (${s.length} characters)` : v;
  }
  return out;
};
const one = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };

function write(row) {
  try { appendFileSync(FILE, JSON.stringify(row) + '\n'); } catch {}
}

// An action begins. who: who is doing it ('Jarvis'). approved: who let it run. because: the line of Travis's it's for.
export function begin({ who = NAME, action, what, args, approved, because }) {
  const id = `${BOOT}-${++seq}`;
  write({ id, boot: BOOT, phase: 'start', t: Date.now(), who, action, what: one(what, 300), args: clipArgs(args), approved, because: one(because, 300) });
  return { id, t: Date.now() };
}
export function end(started, { outcome = 'done', result = '' } = {}) {
  if (!started?.id) return;
  write({ id: started.id, phase: 'end', t: Date.now(), outcome, result: one(result, 500), ms: Date.now() - started.t });
}
// Something done in one go: a decision of Travis's at the gate, a report the assistant compiled on their own, a training event.
export function event({ who, action, what, outcome = 'done', result = '', because }) {
  write({ id: `${BOOT}-${++seq}`, boot: BOOT, phase: 'event', t: Date.now(), who, action, what: one(what, 300), outcome, result: one(result, 500), because: one(because, 300) });
}

// The last part of a big file, as rows.
function rows(file, maxBytes = 4 * 1024 * 1024) {
  if (!existsSync(file)) return [];
  let text;
  try {
    const size = statSync(file).size;
    if (size <= maxBytes) text = readFileSync(file, 'utf8');
    else {
      const fd = openSync(file, 'r');
      try { const buf = Buffer.alloc(maxBytes); readSync(fd, buf, 0, maxBytes, size - maxBytes); text = buf.toString('utf8').split('\n').slice(1).join('\n'); } finally { closeSync(fd); }
    }
  } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) { if (!line.trim()) continue; try { out.push(JSON.parse(line)); } catch {} }
  return out;
}

// Both logs, one entry per action: { at, endedAt, who, action, what, approved, because, outcome, result, ms, from }.
// outcome 'running': started in this run of the bot and not over yet; 'never finished': started before a restart and
// no end was written.
export function entries() {
  const map = new Map();
  const list = [];
  for (const r of rows(FILE)) {
    if (r.phase === 'start' || r.phase === 'event') {
      const e = { id: r.id, at: r.t, who: r.who, action: r.action, what: r.what, args: r.args, approved: r.approved, because: r.because,
        outcome: r.phase === 'event' ? r.outcome : (r.boot === BOOT ? 'running' : 'never finished'), result: r.result ?? '', from: 'jarvis' };
      map.set(r.id, e); list.push(e);
    } else if (r.phase === 'end' && map.has(r.id)) Object.assign(map.get(r.id), { endedAt: r.t, outcome: r.outcome, result: r.result, ms: r.ms });
  }
  // Amy's desk: what someone other than Jarvis did to her (the assistant's own desk calls are already above, as tool calls).
  const desk = new Map();
  for (const r of rows(DESK_AUDIT, 1024 * 1024)) {
    if (r.phase === 'start') {
      const by = String(r.by ?? '');
      const t = Math.round(Number(r.t) * 1000);
      const e = { id: `desk-${r.id}`, at: t, who: by, action: `Amy's desk: ${r.action}`, what: deskWhat(r), outcome: 'running', result: '', from: 'desk', jarvis: by === NAME };
      desk.set(r.id, e);
    } else if (r.phase === 'end' && desk.has(r.id)) Object.assign(desk.get(r.id), { endedAt: Math.round(Number(r.t) * 1000), outcome: r.outcome, result: r.result });
  }
  for (const e of desk.values()) if (!e.jarvis) list.push(e);
  return list.sort((a, b) => a.at - b.at);
}
function deskWhat(r) {
  const d = r.detail ?? {};
  const was = r.amy_was_on ? ` (she was on ${r.amy_was_on})` : '';
  switch (r.action) {
    case 'use': return `put Amy on ${d.version}${was}`;
    case 'wipe': return `wiped Amy's memory and restarted her${was}`;
    case 'restart': return `restarted Amy${was}`;
    case 'stop': return `stopped Amy's training${was}`;
    case 'train': return `trained Amy: run ${d.run}${was}`;
    case 'talk': return `changed how much Amy says: ${JSON.stringify(d)}`;
    case 'compile': return `compiled run ${d.run} from ${d.use}`;
    default: return `${r.action} ${JSON.stringify(d)}`;
  }
}

// Calls that only look; everything else changed something (amy_training's compile, make and the rest are changes too).
const LOOKS = new Set(['read_file', 'list_dir', 'processes', 'system_status', 'job_status', 'web_search', 'read_page', 'paper_search',
  'read_paper', 'github', 'reports', 'recall', 'mind', 'amy_training_status', 'audit_log', 'knowledge']);
const isLook = (e) => e.from !== 'desk' && (LOOKS.has(e.action)
  || (e.action === 'run_command' && readOnlyCommand(e.args?.command))
  || (e.action === 'profile' && (e.args?.action === 'list' || e.args?.action === 'people'))
  || (e.action === 'working' && (e.args?.action ?? 'show') === 'show')
  || (e.action === 'reflex' && e.args?.action !== 'reset'));
const CHANGE = (e) => !isLook(e);

const clock = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
const dur = (ms) => (ms == null ? '' : ms < 1000 ? `${ms} ms` : ms < 90_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`);
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`; };

// As data, newest first, for the window (Mind / Approvals): each with change true when it changed something.
export function auditData(limit = 200) {
  return entries().slice(-limit).reverse().map((e) => ({ at: e.at, endedAt: e.endedAt ?? null, who: e.who, action: e.action, what: e.what, approved: e.approved ?? '', because: e.because ?? '', outcome: e.outcome, result: one(e.result, 400), ms: e.ms ?? null, from: e.from, change: CHANGE(e) }));
}

export function line(e) {
  const state = e.outcome === 'running' ? `STILL RUNNING, no answer back yet (${ago(e.at)} so far)`
    : e.outcome === 'never finished' ? 'NEVER FINISHED: no end was written (it hung, or I was restarted while it ran); check what it did'
    : `${e.outcome}${e.ms != null ? ` in ${dur(e.ms)}` : ''}`;
  const parts = [`[${clock(e.at)}] ${e.who}: ${e.outcome === 'refused' ? 'was going to (NOT DONE): ' : ''}${e.what || e.action}`];
  if (e.from !== 'desk' && e.what && e.action && !String(e.what).includes(e.action)) parts.push(`(${e.action})`);
  if (e.approved) parts.push(`- let run by: ${e.approved}`);
  if (e.because) parts.push(`- for ${OWNER}'s line: "${e.because}"`);
  parts.push(`- ${state}`);
  if (e.result) parts.push(`- result: ${one(e.result, 450)}`);
  return parts.join(' ');
}

// What goes in front of the assistant every turn: what they and anyone else changed lately, and what they just looked at.
export function recentBlock({ changes = 25, changeHours = 48, looks = 6, lookMinutes = 60 } = {}) {
  const all = entries();
  const now = Date.now();
  const ch = all.filter((e) => CHANGE(e) && now - e.at < changeHours * 3600_000).slice(-changes);
  const lk = all.filter((e) => !CHANGE(e) && now - e.at < lookMinutes * 60_000).slice(-looks);
  const parts = [];
  parts.push(ch.length ? ch.map(line).join('\n') : '(nothing changed in the last 48 hours)');
  if (lk.length) parts.push(`What you looked at in the last hour:\n${lk.map(line).join('\n')}`);
  return parts.join('\n\n');
}

// The audit_log tool: search it.
export function promptSummary() {
  const cutoff = Date.now() - 48 * 3600_000;
  const recent = entries().filter((entry) => CHANGE(entry) && entry.at >= cutoff);
  const latest = recent.slice(-6);
  const lines = latest.map((entry) =>
    `[${clock(entry.at)}] ${one(entry.who, 48)} · ${one(entry.action, 64)} · ${entry.outcome} · ${one(entry.what, 100)}`);
  return [`${recent.length} recorded changes or attempts in the last 48 hours. Showing ${latest.length}.`, ...lines].join('\n');
}

export function auditTool({ find = '', who = '', hours, limit = 30, only = 'all' } = {}) {
  let all = entries();
  if (hours) all = all.filter((e) => Date.now() - e.at < Number(hours) * 3600_000);
  if (only === 'changes') all = all.filter(CHANGE);
  if (only === 'unfinished') all = all.filter((e) => e.outcome === 'running' || e.outcome === 'never finished');
  if (who) all = all.filter((e) => String(e.who).toLowerCase().includes(String(who).toLowerCase()) || String(e.approved ?? '').toLowerCase().includes(String(who).toLowerCase()));
  if (find) {
    const words = String(find).toLowerCase().split(/\s+/).filter(Boolean);
    all = all.filter((e) => { const s = `${e.action} ${e.what} ${JSON.stringify(e.args ?? {})} ${e.because} ${e.result}`.toLowerCase(); return words.every((w) => s.includes(w)); });
  }
  const n = Math.max(1, Math.min(Number(limit) || 30, 200));
  const shown = all.slice(-n);
  if (!shown.length) return 'Nothing in the audit log matches that.';
  return `${all.length > n ? `The last ${n} of ${all.length} matching actions` : `${all.length} matching action(s)`}, oldest first:\n${shown.map(line).join('\n')}`;
}

export const _test = { FILE, entries, rows };
