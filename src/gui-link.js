import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, config, OWNER, NAME } from './config.js';
import { log, onLog } from './log.js';
import { turn } from './brain.js';
import * as reflex from './reflex.js';
import * as guests from './guests.js';
import * as self from './self.js';
import { current, wakes, isStop } from './voice/call.js';
import * as memory from './memory.js';
import * as screen from './screen.js';
import * as appButtons from './screen/app-buttons.js';
import { parseCron, cronMatches } from './screen/workflows.js';
import { readdirSync } from 'node:fs';
import { playing as musicPlaying, stopMusic, musicTool, libraryNow, nowPlaying, songShape, songFile, playedInWindow } from './music.js';
import { statSync, createReadStream } from 'node:fs';
import { hear } from './voice/hearing.js';
import { speak, speakable } from './voice/speech.js';
import { ChannelType } from 'discord.js';
import * as machine from './machine.js';
import * as projects from './projects.js';
import * as scholar from './scholar.js';
import { moderate, isHomeGuild, recentActions, warningsData, LOOK_ONLY } from './moderation.js';
import * as recall from './recall.js';
import * as mind from './mind.js';
import * as thinking from './thinking.js';
import * as audit from './audit.js';
import * as settings from './settings.js';
import * as subscriptions from './subscriptions.js';
import * as home from './home.js';
import { label as slotLabel } from './slots.js';
import * as updater from './updater.js';
import * as report from './analytics-report.js';
import { note } from './analytics.js';

let modelCache = null;
let neuralCache = null;

// The assistant's window (gui/) talks to them here: http://127.0.0.1:4662, this PC only. Every request carries the token in
// data/gui-token (written fresh at each start; the window's main process reads it), so no web page in a browser can
// reach them through it.
//
//   GET  /api/events?token=       live stream (server-sent events): what's logged (turns anywhere, voice lines, guests)
//                                 and the window's own turns sentence by sentence
//   GET  /api/conversations       turns from every place (Discord DMs and channels, voice, this window), newest last
//   POST /api/say {text}          Travis's line from the window: a turn (or the answer to the question waiting here)
//   POST /api/answer {decision}   yes / no to the approval question waiting in the window
//   POST /api/hear                Travis talking to the window: 48 kHz mono 16-bit PCM in the body, heard on the same
//                                 ears as the call (Groq Whisper, local Whisper behind it). Only a line that wakes
//                                 them (their name) is answered, as in the call
//   POST /api/speak {text}        one of their lines in their own voice (Fish, or the neural voice behind it): the audio
//   POST /api/stop                stops the window's turn
//   GET  /api/voice               the call, the voice, the room's last lines
//   POST /api/voice/join|leave|hush|say|set   POST /api/voice/search {query|mine}
//   GET  /api/guests              POST /api/guests/approve|deny|remove {id}   POST /api/guests/add {who}
//   GET  /api/screen              what the screen side is doing, how each way of doing a job has gone, the recent jobs
//   POST /api/screen/do {task, teach}   a job for the screen: a turn in this window, so the brain picks the way
//   POST /api/screen/stop
//   GET  /api/workflows           every saved workflow, its steps in words, its schedule and next run
//   POST /api/workflows/<action>  the workflow tool's actions (record, stop_recording, cancel_recording, save_last,
//                                 run, rename, delete, schedule, unschedule, on, off, routine); run answers at once and
//                                 its result comes on the event stream (kind "screen")
//   GET  /api/pc/now              every live reading      GET /api/pc/series?k=&k=&hours=   history of readings
//   GET  /api/pc/info             specs, alerts, events, devices, last speed test
//   GET  /api/pc/security         the last security look whole
//   POST /api/pc/<action>         top, speedtest, look (a fresh security look; sweep pings every address), name_device,
//                                 set_alert, specs (read again)
//   GET  /api/projects            every project         GET /api/projects/one?id=   one whole, with its steps
//   GET  /api/projects/step?id=&step=   a step's full report
//   POST /api/projects/<action>   the project tool's actions (plan and start with a goal answer at once; the planner's
//                                 answer comes on the event stream, kind "project")
//   GET  /api/reports             every research report and what's being worked on    GET /api/reports/one?name=
//   POST /api/research {subject, focus}   POST /api/research/watch {action: on|off, hours}
//   GET  /api/discord             the servers they're in: channels, roles, members, warnings, the moderation log
//   GET  /api/discord/messages?channel=&before=   a channel's messages, newest last
//   POST /api/discord/do {action, guild, ...}     the moderate tool's actions, as Travis's own order
//   GET  /api/memory              counts, people, working state, system.md, the change log, recall's eagerness
//   GET  /api/memory/facts?person=   GET /api/memory/search?q=&how=words|meaning
//   GET  /api/memory/map          every line and fact, short, for the brain map   GET /api/memory/line?id=  one line in full
//   POST /api/memory/add|change|delete|move|forget_working|system
//   GET  /api/thinking            the pressure, temperature, journal, and background thinking
//   POST /api/thinking {action: on|off|now}
//   GET  /api/approvals           questions waiting anywhere, learned patterns, decisions, the audit log
//   POST /api/approvals/answer {place, decision, redirect}   POST /api/approvals/forget {key}
//   POST /api/approvals/lift {id}  a refusal of Travis's lifted (reflex.js: a no sticks until then)
//   GET  /api/settings?area=      the .env settings (keys only as set / not set), persona, rules, voice
//   POST /api/settings/set {key, value}   persona {text|undo}   rules {action, text, number}   restart
//   GET  /api/settings/models     OpenRouter's models    GET /api/settings/neural   Microsoft's neural voices
//   GET  /api/music               the kept songs, the playlists, what's playing in the call   GET /api/music/now
//   GET  /api/music/shape/<id>    a song's sound in four bands, 20 a second (the player moves to it)
//   GET  /api/music/audio/<id>?token=   the song itself for the window's player (ranges answered)
//   POST /api/music/do {action, ...}    the music tool's play/queue/volume/radio/playlist actions, as Travis's click
//   POST /api/music/played {id}   a song played in the window (counted)

const PORT = 4662;
const PLACE = 'gui';
const WHERE = NAME + ' window';
const TOKEN_FILE = path.join(DATA_DIR, 'gui-token');
const LOG_FILE = path.join(DATA_DIR, 'log.jsonl');
const OLD_LOG = path.join(DATA_DIR, 'log.old.jsonl');
// What the window is told about as it's logged.
const LIVE = new Set(['turn', 'claim-check', 'heard', 'voice-join', 'voice-leave', 'voice-cut', 'voice-disconnected', 'voice-rejoin', 'voice-set', 'guests', 'reflex', 'gui-said']);

let hooks = { queueTurn: (_k, fn) => fn(), join: async () => 'Error: not ready', leave: async () => 'Error: not ready', ownerChannel: async () => null, told: async () => {} };
export function setHooks(h) { hooks = { ...hooks, ...h }; }

const clients = new Set();
function send(event) {
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(line);
}

const STARTED_AT = Date.now();

// Approval questions waiting anywhere, with the place in words (Mind / Approvals, Home's alerts).
function waitingNamed() {
  const client = hooks.discord?.();
  const placeName = (pl) => (pl === 'voice' ? 'the voice call' : pl === PLACE ? 'this window' : pl.startsWith('text:') ? (() => { const c = client?.channels.cache.get(pl.slice(5)); return c ? (c.guild ? `#${c.name}` : 'your DMs') : 'a text channel'; })() : pl);
  return reflex.pendingQuestions().map((q) => ({ ...q, placeName: placeName(q.place) }));
}
// Home's alerts, with what only the running parts know.
function alertsNow() {
  let pcActive = [];
  try { pcActive = machine.infoData().active ?? []; } catch {}
  return home.alerts({ waiting: waitingNamed(), subs: subscriptions.status(), pcActive, projects: projects.listData(), update: updater.status() });
}

// ---- the window's turns ----
let work = null; // { id, ctrl }
let nextId = 1;
function windowTurn(text) {
  const id = nextId++;
  send({ kind: 'gui', phase: 'line', id, text, at: Date.now() });
  return hooks.queueTurn('travis', async () => {
    const ctrl = new AbortController();
    work = { id, ctrl };
    send({ kind: 'gui', phase: 'start', id });
    try {
      const r = await turn({
        text, where: WHERE, place: PLACE, signal: ctrl.signal,
        onSentence: (s) => send({ kind: 'gui', phase: 'sentence', id, text: s }),
        onTools: () => send({ kind: 'gui', phase: 'tools', id }),
        say: (t) => { send({ kind: 'gui', phase: 'say', id, text: t }); setImmediate(() => send({ kind: 'gui', phase: 'waiting', id, waiting: reflex.isWaiting(PLACE) })); },
      });
      send({ kind: 'gui', phase: 'done', id, text: r.text || 'Done, sir.', tools: (r.actions ?? []).map((a) => a.tool), started: r.started });
    } catch (err) {
      send({ kind: 'gui', phase: 'error', id, text: ctrl.signal.aborted ? 'Stopped.' : `That failed: ${err.message}`, stopped: ctrl.signal.aborted });
    } finally {
      if (work?.id === id) work = null;
      send({ kind: 'gui', phase: 'waiting', id, waiting: reflex.isWaiting(PLACE) });
    }
  });
}

// ---- history: the turn rows of the log (and the one set aside), newest last, each with its claim check ----
function readTurns() {
  const rows = [];
  const checks = new Map(); // turn's started -> its 'claim-check' row (grounding.js checkTurn)
  for (const f of [OLD_LOG, LOG_FILE]) {
    if (!existsSync(f)) continue;
    let text = '';
    try { text = readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      const isTurn = line.includes('"type":"turn"'), isCheck = line.includes('"type":"claim-check"');
      if (!isTurn && !isCheck) continue;
      try {
        const r = JSON.parse(line);
        if (r.type === 'turn') rows.push(r);
        else if (r.type === 'claim-check' && r.started) checks.set(r.started, r);
      } catch {}
    }
  }
  for (const r of rows) if (r.started && checks.has(r.started)) r.claim = claimOf(checks.get(r.started));
  return rows;
}
// What the window shows of a claim check: the share, the counts, each claim with its mark, and (Revised reply on)
// the draft that went out to no one with its own check.
export const claimOf = (c) => (c ? {
  ok: !!c.ok, checkedBy: c.checkedBy ?? null, revisedBy: c.revisedBy ?? null, total: c.total ?? 0, supported: c.supported ?? 0, contradicted: c.contradicted ?? 0, missing: c.missing ?? 0, pct: c.pct ?? null, ms: c.ms ?? null,
  claims: (c.claims ?? []).map((x) => ({ claim: String(x.claim), verdict: String(x.verdict).toLowerCase() })),
  ...(c.revised && { revised: true, draft: c.draft ?? '', draftCheck: c.draftCheck ? { ...c.draftCheck, claims: (c.draftCheck.claims ?? []).map((x) => ({ claim: String(x.claim), verdict: String(x.verdict).toLowerCase() })) } : null }),
} : null);
const turnRow = (r) => ({ time: r.time, started: r.started ?? null, where: r.where ?? '', heard: r.heard ?? '', text: r.text ?? '', tools: r.tools ?? [], guest: r.guest ?? null, stopped: !!r.stopped, error: r.error ?? null, ms: r.ms ?? null, claim: r.claim ?? null });

function readRoom(limit = 80) {
  if (!existsSync(LOG_FILE)) return [];
  let text = '';
  try { text = readFileSync(LOG_FILE, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.includes('"type":"heard"') && !line.includes('"where":"voice')) continue;
    try {
      const r = JSON.parse(line);
      if (r.type === 'heard') out.push({ time: r.time, who: r.who, text: r.text, room: !!r.room });
      else if (r.type === 'turn' && String(r.where).startsWith('voice') && r.text) out.push({ time: r.time, who: NAME, text: r.text });
    } catch {}
  }
  return out.slice(-limit);
}

async function voiceState() {
  const c = current();
  const owner = await hooks.ownerChannel().catch(() => null);
  return {
    inCall: !!c,
    channel: c ? { id: c.channelId, name: c.channelName, guild: c.guild?.name ?? '' } : null,
    speaking: !!c?.speaking(),
    working: !!c?.work,
    listeningTo: c ? c.listening.size : 0,
    music: musicPlaying(),
    travisIn: owner ? { id: owner.id, name: owner.name, guild: owner.guild?.name ?? '' } : null,
    voice: self.voiceInfo(),
  };
}

// ---- the screen ----
const SCREEN_DATA = path.join(DATA_DIR, 'screen');
const TRIES = path.join(SCREEN_DATA, 'hybrid', 'tries.jsonl');
const SCREEN_LOGS = path.join(SCREEN_DATA, 'logs');
const WAYS = { command: 'By command', click: 'Click by name', replay: 'Replay of what worked', vision: 'Screen model (looks and clicks)' };

// Every try the hybrid kept (screen/hybrid.js): one job is the tries in a row for the same words.
function screenJobs() {
  const tries = [];
  if (existsSync(TRIES)) {
    for (const line of readFileSync(TRIES, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const t = JSON.parse(line); tries.push({ t: t.t, task: t.task, channel: t.channel, ok: !!t.ok, ms: t.ms }); } catch {}
    }
  }
  const ways = Object.entries(WAYS).map(([k, label]) => {
    const mine = tries.filter((t) => t.channel === k);
    const ok = mine.filter((t) => t.ok);
    return { way: k, label, tries: mine.length, worked: ok.length, avgMs: ok.length ? Math.round(ok.reduce((s, t) => s + t.ms, 0) / ok.length) : null };
  });
  const jobs = [];
  for (const t of tries) {
    const last = jobs.at(-1);
    if (last && last.kind === 'task' && last.task === t.task && t.t - last.end < 5 * 60_000 && !last.ok) { last.tried.push(t); last.ok = t.ok; last.end = t.t; last.ms += t.ms; if (t.ok) last.by = t.channel; continue; }
    jobs.push({ kind: 'task', task: t.task, time: t.t - t.ms, end: t.t, ok: t.ok, ms: t.ms, by: t.ok ? t.channel : null, tried: [t] });
  }
  for (const j of jobs) j.tried = j.tried.map((t) => ({ way: t.channel, ok: t.ok, ms: t.ms }));
  // Workflow runs (screen.js writes logs/play-<ms>.json for each)
  if (existsSync(SCREEN_LOGS)) {
    for (const f of readdirSync(SCREEN_LOGS)) {
      const m = /^play-(\d+)\.json$/.exec(f);
      if (!m) continue;
      try {
        const r = JSON.parse(readFileSync(path.join(SCREEN_LOGS, f), 'utf8'));
        jobs.push({ kind: 'workflow', task: r.name ?? 'a workflow', time: Number(m[1]) - (r.ms ?? 0), end: Number(m[1]), ok: !!r.ok, ms: r.ms ?? 0, scheduled: !!r.scheduled,
          note: r.ok ? `${(r.steps ?? []).filter((s) => s.ok).length} steps` : r.stopped ? `stopped: ${r.stopped}` : `failed at ${r.failed ?? '?'}` });
      } catch {}
    }
  }
  // Looks (screen/look.js): eyes only, read by the subscriptions; nothing was clicked.
  for (const l of looks()) jobs.push({ kind: 'look', task: l.question ?? '', time: l.time - (l.ms ?? 0), end: l.time, ok: !!l.ok, ms: l.ms ?? 0, answer: l.answer ?? '', note: l.ok ? `Looked only: ${l.pieces ?? 1} picture${(l.pieces ?? 1) > 1 ? 's' : ''} of the whole screen${l.front ? `, "${l.front}" in front` : ''}` : `Failed: ${l.error ?? '?'}` });
  jobs.sort((a, b) => b.end - a.end);
  return { ways, jobs: jobs.slice(0, 150) };
}

// The 'screen-look' rows: read from the log once, then kept up as they're logged (the page asks every 3 s).
let lookRows = null;
function looks() {
  if (!lookRows) {
    lookRows = [];
    for (const f of [OLD_LOG, LOG_FILE]) {
      if (!existsSync(f)) continue;
      let text = '';
      try { text = readFileSync(f, 'utf8'); } catch { continue; }
      for (const line of text.split('\n')) {
        if (!line.includes('"type":"screen-look"')) continue;
        try { lookRows.push(JSON.parse(line)); } catch {}
      }
    }
    onLog((row) => { if (row.type === 'screen-look') { lookRows.push(row); if (lookRows.length > 200) lookRows.shift(); } });
  }
  return lookRows.slice(-150);
}

// When a schedule next comes up: the first minute that matches, within a year.
function nextRun(cron) {
  let c; try { c = parseCron(cron); } catch { return null; }
  const d = new Date(); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) { if (cronMatches(c, d)) return d.getTime(); d.setMinutes(d.getMinutes() + 1); }
  return null;
}

let appRun = null; // the app routine running from the window (its name)
const APP_ROUTINE_ACTIONS = new Set(['start', 'save', 'cancel', 'run', 'rename', 'delete']);
let screenRun = null; // the workflow run started from the window: { names }
const WORKFLOW_ACTIONS = new Set(['record', 'stop_recording', 'cancel_recording', 'save_last', 'run', 'rename', 'delete', 'schedule', 'unschedule', 'on', 'off', 'routine', 'fill_in']);

// ---- requests ----
function body(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('the request was not JSON')); } });
    req.on('error', reject);
  });
}
function rawBody(req, max = 16e6) {
  return new Promise((resolve, reject) => {
    const parts = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > max) { req.destroy(); reject(new Error('too long')); } else parts.push(d); });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

// Travis's line from the window, typed or spoken: the answer to the question waiting here, else a new turn.
function said(text) {
  if (reflex.answer(PLACE, text)) { send({ kind: 'gui', phase: 'answered', text }); return { answered: true }; }
  windowTurn(text).catch((err) => log('error', { where: 'window turn', message: err.message }));
  return { started: true };
}

// A kept song for the window's own player: the mp3 when there is one, else its raw audio with a WAV head in front.
// Ranges are answered, so the player can jump anywhere in it.
function sendSong(req, res, id) {
  const f = songFile(id);
  if (!f) return json(res, 404, { error: 'no such song' });
  const raw = f.type === 'raw';
  const dataLen = statSync(f.file).size;
  const head = raw ? wavHead(dataLen) : null;
  const total = dataLen + (head?.length ?? 0);
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  let start = 0, end = total - 1;
  if (m) { start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2])); end = m[1] && m[2] ? Math.min(total - 1, Number(m[2])) : total - 1; }
  if (start > end || start >= total) { res.writeHead(416, { 'Content-Range': `bytes */${total}`, 'Access-Control-Allow-Origin': 'null' }); return res.end(); }
  res.writeHead(m ? 206 : 200, {
    'Content-Type': raw ? 'audio/wav' : f.type, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
    ...(m && { 'Content-Range': `bytes ${start}-${end}/${total}` }), 'Access-Control-Allow-Origin': 'null', 'Cache-Control': 'no-cache',
  });
  if (head && start < head.length) { res.write(head.subarray(start, Math.min(head.length, end + 1))); start = head.length; }
  if (start > end) return res.end();
  const off = head?.length ?? 0;
  createReadStream(f.file, { start: start - off, end: end - off }).pipe(res);
}
function wavHead(dataLen) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + dataLen, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(48000, 24);
  h.writeUInt32LE(48000 * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(dataLen, 40);
  return h;
}

const json = (res, code, data) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': 'null' }); res.end(JSON.stringify(data)); };

let token = '';
async function route(req, res) {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': 'null', 'Access-Control-Allow-Headers': 'Content-Type, X-Jarvis-Token, Range', 'Access-Control-Allow-Methods': 'GET, POST' });
    return res.end();
  }
  if ((req.headers['x-jarvis-token'] ?? url.searchParams.get('token')) !== token) return json(res, 403, { error: 'wrong token' });
  const p = url.pathname;

  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': 'null' });
    res.write(`data: ${JSON.stringify({ kind: 'hello', working: work?.id ?? null, waiting: reflex.isWaiting(PLACE) })}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
    return;
  }
  // ---- Music: the library, what's playing in the call, a song's sound shape, the song itself for the window ----
  if (req.method === 'GET' && p === '/api/music') return json(res, 200, { ...libraryNow(), player: nowPlaying() });
  if (req.method === 'GET' && p === '/api/music/now') return json(res, 200, nowPlaying());
  if (req.method === 'GET' && p.startsWith('/api/music/shape/')) {
    const s = songShape(p.slice(17));
    return s ? json(res, 200, s) : json(res, 404, { error: 'no such song' });
  }
  if (req.method === 'GET' && p.startsWith('/api/music/audio/')) return sendSong(req, res, p.slice(17));
  if (req.method === 'POST' && p === '/api/music/played') { const b = await body(req); playedInWindow(String(b.id ?? '')); return json(res, 200, { ok: true }); }
  if (req.method === 'POST' && p === '/api/music/do') {
    // The music tool's actions, as Travis's own clicks in the window (never a turn).
    const b = await body(req);
    const OK = new Set(['play', 'skip', 'stop', 'pause', 'resume', 'shuffle', 'clear_queue', 'volume', 'radio', 'playlist_create', 'playlist_add', 'playlist_remove', 'playlist_rename', 'playlist_delete']);
    if (!OK.has(b.action)) return json(res, 400, { error: 'not a music action the window does' });
    const text = await musicTool(b, { place: null, by: 'window' });
    log('music', { message: `window: ${b.action}`, text: String(text).slice(0, 200) });
    return json(res, 200, { text, player: nowPlaying(), ...(b.action.startsWith('playlist') && { library: libraryNow() }) });
  }

  if (req.method === 'GET' && p === '/api/conversations') {
    const before = Number(url.searchParams.get('before')) || Infinity;
    const limit = Math.min(500, Number(url.searchParams.get('limit')) || 100);
    const all = readTurns().filter((r) => r.time < before);
    return json(res, 200, { turns: all.slice(-limit).map(turnRow), more: all.length > limit, working: work?.id ?? null, waiting: reflex.isWaiting(PLACE) });
  }
  if (req.method === 'POST' && p === '/api/say') {
    const text = String((await body(req)).text ?? '').trim();
    if (!text) return json(res, 400, { error: 'nothing to say' });
    return json(res, 200, said(text));
  }
  if (req.method === 'POST' && p === '/api/hear') {
    const pcm = await rawBody(req);
    if (pcm.length < 9600) return json(res, 200, { text: '' }); // under 0.1 s: nothing said
    const started = Date.now();
    let text = '';
    try { text = await hear(pcm.length % 2 ? pcm.subarray(0, pcm.length - 1) : pcm); }
    catch (err) { log('error', { where: 'window hearing', message: err.message }); return json(res, 502, { error: err.message }); }
    if (!text) return json(res, 200, { text: '' });
    log('gui-heard', { text, ms: Date.now() - started, seconds: +(pcm.length / 96000).toFixed(1) });
    // The call's rules (voice/call.js): the question waiting here takes the owner's next line, name or not; "Jarvis, stop"
    // stops the assistant; a line with their name (three words or more) is a turn; every other line is only kept in the room, as
    // the call keeps what it hears, and gets no answer.
    if (reflex.answer(PLACE, text)) { send({ kind: 'gui', phase: 'answered', text }); memory.roomLine(OWNER, text, 'window'); return json(res, 200, { text, answered: true }); }
    if (isStop(text)) { work?.ctrl.abort(); return json(res, 200, { text, stop: true }); }
    if (wakes(text)) { work?.ctrl.abort(); windowTurn(text).catch((err) => log('error', { where: 'window turn', message: err.message })); return json(res, 200, { text, started: true }); }
    memory.roomLine(OWNER, text, 'window');
    return json(res, 200, { text, kept: true });
  }
  if (req.method === 'POST' && p === '/api/speak') {
    const t = speakable((await body(req)).text);
    if (!t) return json(res, 400, { error: 'nothing to say' });
    const s = speak(t);
    try {
      await s.ready;
      const clip = await s.whole;
      res.writeHead(200, { 'Content-Type': s.type === 'webm' ? 'audio/webm' : 'audio/ogg', 'Access-Control-Allow-Origin': 'null' });
      return res.end(clip);
    } catch (err) { return json(res, 502, { error: err.message }); }
  }
  if (req.method === 'POST' && p === '/api/answer') {
    const d = String((await body(req)).decision ?? '');
    const ok = reflex.answer(PLACE, d === 'yes' ? 'yes' : 'no');
    if (ok) send({ kind: 'gui', phase: 'answered', text: d === 'yes' ? 'Yes' : 'No' });
    return json(res, ok ? 200 : 409, ok ? { answered: true } : { error: 'no question is waiting' });
  }
  if (req.method === 'POST' && p === '/api/stop') {
    if (!work) return json(res, 409, { error: 'nothing is running' });
    work.ctrl.abort();
    return json(res, 200, { stopped: true });
  }

  if (req.method === 'GET' && p === '/api/voice') return json(res, 200, { ...(await voiceState()), room: readRoom() });
  if (req.method === 'POST' && p.startsWith('/api/voice/')) {
    const a = p.slice('/api/voice/'.length);
    const b = await body(req);
    if (a === 'join') return json(res, 200, { text: await hooks.join() });
    if (a === 'leave') return json(res, 200, { text: await hooks.leave() });
    if (a === 'hush') {
      const c = current();
      if (!c) return json(res, 409, { error: 'not in a call' });
      c.stopTalking('stopped from the window'); c.work?.ctrl.abort();
      if (b.music) stopMusic();
      return json(res, 200, { text: 'Stopped.' });
    }
    if (a === 'say') {
      const c = current();
      const t = String(b.text ?? '').trim();
      if (!c) return json(res, 409, { error: 'not in a call' });
      if (!t) return json(res, 400, { error: 'nothing to say' });
      c.say(t);
      // quiet: the assistant's own reply to the window, said in the call instead of the PC's speakers (no post in the text chat)
      if (!b.quiet) { c.post(`🔊 **${NAME}:** ${t}`); log('gui-said', { text: t }); }
      return json(res, 200, { text: 'Said.' });
    }
    if (a === 'set') return json(res, 200, { text: await self.voiceTool({ action: 'set', voice: b.voice }), voice: self.voiceInfo() });
    if (a === 'search') {
      try { return json(res, 200, { voices: await self.voiceList({ query: b.query, mine: !!b.mine }) }); }
      catch (err) { return json(res, 502, { error: err.message }); }
    }
  }

  if (req.method === 'GET' && p === '/api/screen') return json(res, 200, { ...screen.state(), windowRun: screenRun, ...screenJobs() });
  if (req.method === 'POST' && p === '/api/screen/do') {
    const b = await body(req);
    const task = String(b.task ?? '').trim();
    if (!task) return json(res, 400, { error: 'nothing to do' });
    const id = nextId;
    windowTurn(b.teach ? `Teach me how to do this on the screen, step by step: ${task}` : `On the screen: ${task}`).catch((err) => log('error', { where: 'window turn', message: err.message }));
    return json(res, 200, { started: true, id });
  }
  if (req.method === 'POST' && p === '/api/screen/stop') return json(res, 200, { text: await screen.screenTool({ action: 'stop' }) });
  if (req.method === 'GET' && p === '/api/workflows') {
    return json(res, 200, { ...screen.state(), windowRun: screenRun, workflows: screen.workflows().map((w) => ({ ...w, next: w.schedule?.cron && w.schedule.on ? nextRun(w.schedule.cron) : null })) });
  }
  if (req.method === 'POST' && p.startsWith('/api/workflows/')) {
    const action = p.slice('/api/workflows/'.length);
    if (!WORKFLOW_ACTIONS.has(action)) return json(res, 404, { error: 'no such action' });
    const b = await body(req);
    if (action === 'run') {
      const names = (Array.isArray(b.names) && b.names.length ? b.names : [b.name]).map((n) => String(n ?? '').trim()).filter(Boolean);
      if (!names.length) return json(res, 400, { error: 'which workflow?' });
      if (screenRun) return json(res, 409, { error: `already running ${screenRun.names.join(' then ')}` });
      screenRun = { names, started: Date.now() };
      send({ kind: 'screen', phase: 'start', names });
      screen.workflowTool({ action: 'run', names, fill: b.fill && typeof b.fill === 'object' ? b.fill : {} }).then((text) => {
        log('screen', { message: `run from the window: ${text}` });
        send({ kind: 'screen', phase: 'done', names, text, ok: !/^Error|failed|stopped/m.test(text) });
      }).catch((err) => send({ kind: 'screen', phase: 'done', names, text: `Error: ${err.message}`, ok: false }))
        .finally(() => { screenRun = null; });
      return json(res, 200, { started: true });
    }
    try {
      const text = await screen.workflowTool({ ...b, action });
      return json(res, /^Error/.test(text) ? 409 : 200, { text, ...(/^Error/.test(text) && { error: text.replace(/^Error:\s*/, '') }) });
    } catch (err) { return json(res, 409, { error: err.message }); }
  }

  // App routines: workflows built by voice (screen/app-buttons.js): the page lists them, runs, renames and deletes
  // them, and starts, saves or throws away the one being built.
  if (req.method === 'GET' && p === '/api/app-routines') return json(res, 200, { ...appButtons.pageState(), running: appRun });
  if (req.method === 'POST' && p.startsWith('/api/app-routines/')) {
    const action = p.slice('/api/app-routines/'.length);
    if (!APP_ROUTINE_ACTIONS.has(action)) return json(res, 404, { error: 'no such action' });
    const b = await body(req);
    if (action === 'run') {
      const name = String(b.name ?? '').trim();
      if (!name) return json(res, 400, { error: 'which routine?' });
      if (appRun) return json(res, 409, { error: `already running ${appRun}` });
      appRun = name;
      appButtons.appTool({ action: 'run', name }).then((text) => {
        log('screen', { message: `app routine run from the window: ${text}` });
        send({ kind: 'screen', phase: 'done', names: [name], text, ok: !/^Error|FAILED|stopped|No app routine/m.test(text) });
      }).catch((err) => send({ kind: 'screen', phase: 'done', names: [name], text: `Error: ${err.message}`, ok: false }))
        .finally(() => { appRun = null; });
      return json(res, 200, { started: true });
    }
    const text = await appButtons.appTool({ ...b, action });
    const bad = /^(Error|No app routine|No workflow|Already building|Nothing to save)/.test(text);
    return json(res, bad ? 409 : 200, { text, ...(bad && { error: text.replace(/^Error:\s*/, '') }) });
  }

  // ---- the PC ----
  if (req.method === 'GET' && p === '/api/pc/now') return json(res, 200, machine.nowData());
  if (req.method === 'GET' && p === '/api/pc/series') return json(res, 200, machine.seriesData(url.searchParams.getAll('k'), url.searchParams.get('hours')));
  if (req.method === 'GET' && p === '/api/pc/info') return json(res, 200, machine.infoData());
  if (req.method === 'GET' && p === '/api/pc/security') return json(res, 200, machine.securityData());
  if (req.method === 'POST' && p.startsWith('/api/pc/')) {
    const a = p.slice('/api/pc/'.length);
    const b = await body(req);
    try {
      if (a === 'top') return json(res, 200, { text: await machine.machineTool({ action: 'top', n: b.n ?? 15 }) });
      if (a === 'speedtest') return json(res, 200, { text: await machine.networkTool({ action: 'speedtest' }) });
      if (a === 'look') { await machine.lookNow(!!b.sweep); return json(res, 200, machine.securityData()); }
      if (a === 'name_device') return json(res, 200, { text: await machine.networkTool({ action: 'name_device', find: b.find, name: b.name }) });
      if (a === 'set_alert') return json(res, 200, { text: await machine.machineTool({ ...b, action: 'set_alert' }) });
      if (a === 'specs') return json(res, 200, { text: await machine.machineTool({ action: 'specs', refresh: true }) });
    } catch (err) { return json(res, 502, { error: err.message }); }
    return json(res, 404, { error: 'no such action' });
  }

  // ---- projects and research ----
  if (req.method === 'GET' && p === '/api/projects') return json(res, 200, { projects: projects.listData() });
  if (req.method === 'GET' && p === '/api/projects/one') {
    try { return json(res, 200, projects.projectData(url.searchParams.get('id'))); } catch (err) { return json(res, 404, { error: err.message }); }
  }
  if (req.method === 'GET' && p === '/api/projects/step') {
    try { return json(res, 200, { text: projects.stepReport(url.searchParams.get('id'), url.searchParams.get('step')) }); } catch (err) { return json(res, 404, { error: err.message }); }
  }
  if (req.method === 'POST' && p.startsWith('/api/projects/')) {
    const action = p.slice('/api/projects/'.length);
    const b = await body(req);
    if (['plan', 'start'].includes(action) && b.goal && !b.project) {
      // planning takes the planner minutes: answered at once, the result on the event stream
      const id = nextId++;
      projects.projectTool({ ...b, action }).then((text) => send({ kind: 'project', phase: 'done', id, text, ok: !/^Error/.test(text) }))
        .catch((err) => send({ kind: 'project', phase: 'done', id, text: `Error: ${err.message}`, ok: false }));
      return json(res, 200, { started: true, id });
    }
    const text = await projects.projectTool({ ...b, action });
    return json(res, /^Error/.test(text) ? 409 : 200, /^Error/.test(text) ? { error: text.replace(/^Error:\s*/, '') } : { text });
  }
  if (req.method === 'GET' && p === '/api/reports') return json(res, 200, scholar.reportsData());
  if (req.method === 'GET' && p === '/api/reports/one') {
    const text = scholar.reportText(url.searchParams.get('name'));
    return text == null ? json(res, 404, { error: 'no such report' }) : json(res, 200, { text });
  }
  if (req.method === 'POST' && p === '/api/research') {
    const b = await body(req);
    const text = scholar.researchTool({ subject: b.subject, focus: b.focus }, { place: PLACE });
    return json(res, /^Error/.test(text) ? 400 : 200, /^Error/.test(text) ? { error: text.replace(/^Error:\s*/, '') } : { text: `Researching “${String(b.subject).trim()}”. It's posted and listed here when it's done.` });
  }
  if (req.method === 'POST' && p === '/api/research/watch') {
    const b = await body(req);
    return json(res, 200, { text: scholar.researchWatchTool({ action: b.action === 'off' ? 'off' : 'on', hours: b.hours }) });
  }

  // ---- Discord ----
  if (req.method === 'GET' && p === '/api/discord') {
    const client = hooks.discord?.();
    if (!client?.isReady?.()) return json(res, 503, { error: NAME + ' isn\'t connected to Discord yet' });
    const guilds = [];
    for (const g of client.guilds.cache.values()) {
      const members = await g.members.fetch().catch(() => g.members.cache);
      const me = g.members.me;
      guilds.push({
        id: g.id, name: g.name, icon: g.iconURL({ size: 64 }), home: isHomeGuild(g), memberCount: g.memberCount, created: g.createdTimestamp,
        admin: !!me?.permissions.has('Administrator'),
        channels: [...g.channels.cache.values()].sort((a, b) => a.rawPosition - b.rawPosition).map((c) => ({
          id: c.id, name: c.name, type: c.type === ChannelType.GuildCategory ? 'category' : c.isVoiceBased?.() ? 'voice' : c.isThread?.() ? 'thread' : c.type === ChannelType.GuildForum ? 'forum' : 'text',
          parent: c.parentId ?? null, position: c.rawPosition ?? 0, topic: c.topic ?? '', viewable: !!c.viewable, readable: !!(c.isTextBased?.() && c.viewable),
          people: c.isVoiceBased?.() ? [...c.members.values()].map((m) => m.displayName) : undefined,
        })),
        roles: [...g.roles.cache.values()].filter((r) => r.id !== g.id).sort((a, b) => b.position - a.position).map((r) => ({ id: r.id, name: r.name, color: r.hexColor, members: r.members.size, managed: r.managed })),
        members: [...members.values()].sort((a, b) => a.displayName.localeCompare(b.displayName)).map((m) => ({
          id: m.id, name: m.displayName, username: m.user.username, bot: m.user.bot, avatar: m.displayAvatarURL({ size: 64 }), joined: m.joinedTimestamp,
          roles: m.roles.cache.filter((r) => r.id !== g.id).sort((a, b) => b.position - a.position).map((r) => r.name),
          voice: m.voice?.channel?.name ?? null, timeout: m.communicationDisabledUntilTimestamp > Date.now() ? m.communicationDisabledUntilTimestamp : null,
        })),
        warnings: warningsData(g.id),
      });
    }
    guilds.sort((a, b) => b.home - a.home || a.name.localeCompare(b.name));
    return json(res, 200, { me: { id: client.user.id, name: client.user.username, avatar: client.user.displayAvatarURL({ size: 64 }) }, guilds, log: recentActions(100).reverse() });
  }
  if (req.method === 'GET' && p === '/api/discord/messages') {
    const client = hooks.discord?.();
    const ch = await client?.channels.fetch(String(url.searchParams.get('channel') ?? '')).catch(() => null);
    if (!ch?.isTextBased?.()) return json(res, 404, { error: 'no such text channel' });
    const before = url.searchParams.get('before');
    try {
      const page = await ch.messages.fetch({ limit: 50, ...(before && { before }) });
      const msgs = [...page.values()].reverse().map((m) => ({
        id: m.id, time: m.createdTimestamp, edited: m.editedTimestamp, who: m.member?.displayName ?? m.author.globalName ?? m.author.username, userId: m.author.id,
        avatar: m.author.displayAvatarURL({ size: 64 }), bot: m.author.bot, me: m.author.id === client.user.id, pinned: m.pinned, text: m.content,
        files: [...m.attachments.values()].map((a) => ({ name: a.name, url: a.url, image: /^image\//.test(a.contentType ?? '') })),
        embeds: m.embeds.map((e) => [e.title, e.description].filter(Boolean).join(': ')).filter(Boolean),
      }));
      return json(res, 200, { channel: { id: ch.id, name: ch.name, guild: ch.guild?.name ?? '' }, messages: msgs, more: page.size === 50 });
    } catch (err) { return json(res, 502, { error: err.message }); }
  }
  if (req.method === 'POST' && p === '/api/discord/do') {
    const client = hooks.discord?.();
    const b = await body(req);
    const guild = client?.guilds.cache.get(String(b.guild ?? '')) ?? client?.guilds.cache.find((g) => isHomeGuild(g));
    if (!guild) return json(res, 404, { error: 'no such server' });
    if (!b.action) return json(res, 400, { error: 'which action?' });
    // the moderate tool's rule: servers Travis owns only; anywhere else, looking only
    if (!isHomeGuild(guild) && !LOOK_ONLY.has(b.action)) return json(res, 403, { error: `${guild.name} isn't your server: there it only looks.` });
    // Travis's own order from the window: it goes straight through, as a server order of theirs does in Discord.
    const text = await moderate(b, { client, guild, channel: null, speaker: { name: `${OWNER} (from the window)` } });
    return json(res, /^Error/.test(text) ? 409 : 200, /^Error/.test(text) ? { error: text.replace(/^Error:\s*/, '') } : { text });
  }

  // ---- Mind: memory ----
  if (req.method === 'GET' && p === '/api/memory') return json(res, 200, { ...memory.overview(), recall: recall.recallSettings(), recent: memory.recentLines(40).reverse() });
  if (req.method === 'GET' && p === '/api/owner') return json(res, 200, { name: OWNER, assistant: NAME }); // the name the window shows for the owner
  if (req.method === 'GET' && p === '/api/memory/map') return json(res, 200, memory.map());
  if (req.method === 'GET' && p === '/api/memory/line') return json(res, 200, { line: memory.linesById([String(url.searchParams.get('id') ?? '')])[0] ?? null });
  if (req.method === 'GET' && p === '/api/memory/facts') return json(res, 200, { facts: memory.factsOf(url.searchParams.get('person') || OWNER) });
  if (req.method === 'GET' && p === '/api/memory/search') {
    const q = String(url.searchParams.get('q') ?? '').trim();
    if (!q) return json(res, 400, { error: 'search for what?' });
    if (url.searchParams.get('how') === 'meaning') {
      try {
        const hits = await recall.searchMeaning(q, new Set(), { limit: 30, minScore: 0.3 });
        const rows = new Map(memory.linesById(hits.map((h) => h.row.id)).map((r) => [r.id, r]));
        return json(res, 200, { lines: hits.map((h) => ({ ...rows.get(h.row.id), score: h.score })).filter((r) => r.id) });
      } catch (err) { return json(res, 502, { error: `Search by meaning needs Ollama: ${err.message}` }); }
    }
    return json(res, 200, { lines: memory.searchWords(q, 60) });
  }
  if (req.method === 'POST' && p.startsWith('/api/memory/')) {
    const a = p.slice('/api/memory/'.length);
    const b = await body(req);
    try {
      if (a === 'add') { const r = memory.addFact(b.person, b.category, b.value); return json(res, 200, { text: `${r.updated ? 'Already kept; updated' : 'Kept'} in ${r.person}'s profile.` }); }
      if (a === 'change') { memory.changeFact(String(b.id ?? ''), { value: b.value, category: b.category }); return json(res, 200, { text: 'Changed.' }); }
      if (a === 'delete') { const f = memory.deleteFact(String(b.id ?? '')); return json(res, 200, { text: `Forgotten: ${f.value}` }); }
      if (a === 'move') { const f = memory.moveFact(String(b.id ?? ''), b.person); return json(res, 200, { text: `Moved to ${f.person}'s profile.` }); }
      if (a === 'forget_working') return json(res, 200, { text: memory.forgetWorking(b.key) ? `Cleared ${b.key}.` : `${b.key} wasn't there.` });
      if (a === 'system') { memory.setSystem(b.text); return json(res, 200, { text: 'Saved. They read it from their next turn.' }); }
    } catch (err) { return json(res, 400, { error: err.message }); }
  }

  // ---- Mind: thinking (the pressure, journal and background thinking) ----
  if (req.method === 'GET' && p === '/api/thinking') return json(res, 200, { mind: mind.mindData(40), thinking: thinking.thinkingData() });
  if (req.method === 'POST' && p === '/api/thinking') {
    const b = await body(req);
    if (!['on', 'off', 'now'].includes(b.action)) return json(res, 400, { error: 'on, off or now' });
    return json(res, 200, { text: await thinking.thinkingTool({ action: b.action }) });
  }

  // ---- Mind: approvals (the reflex gate) and everything they did ----
  if (req.method === 'GET' && p === '/api/approvals') {
    return json(res, 200, { waiting: waitingNamed(), ...reflex.approvalsData(), refusals: reflex.refusalsData(), audit: audit.auditData(250) });
  }

  // ---- Home: overview, activity, alerts (home.js) ----
  if (req.method === 'GET' && p === '/api/home') {
    const v = await voiceState().catch(() => null);
    const pc = (() => { try { return machine.nowData(); } catch { return null; } })();
    const pick = (re) => pc?.items?.find((i) => re.test(i.key)) ?? null;
    // RTX 3060 Ti build: upstream read the author's RX 9070 XT and Samsung 990 by name. Here: the card and the drive
    // named in .env (PC_GPU_MATCH, PC_DISK_MATCH), by default this PC's RTX 3060 Ti and its C: drive (the Samsung
    // MZVL21T0 NVMe); with no match, the first card and drive the sensors list.
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const gpuName = esc(process.env.PC_GPU_MATCH || 'RTX 3060 Ti'), diskName = esc(process.env.PC_DISK_MATCH || 'MZVL21T0');
    const gpuPick = (tail) => pick(new RegExp(`^Gpu[^|]*\\|[^|]*${gpuName}[^|]*\\|${tail}$`)) ?? pick(new RegExp(`^Gpu[^|]*\\|[^|]*\\|${tail}$`));
    const diskPick = (tail) => pick(new RegExp(`^Storage\\|[^|]*${diskName}[^|]*\\|${tail}$`)) ?? pick(new RegExp(`^Storage\\|[^|]*\\|${tail}$`));
    const projs = projects.listData();
    const m = (() => { try { return mind.mindData(1); } catch { return null; } })();
    const th = (() => { try { return thinking.thinkingData(); } catch { return null; } })();
    return json(res, 200, {
      today: home.today(),
      started: STARTED_AT,
      slots: { draft: slotLabel('draft'), check: slotLabel('check'), revise: slotLabel('revise'), revised: config.revisedReply },
      model: config.openrouter.model,
      subs: subscriptions.status(),
      voice: v && { inCall: v.inCall, channel: v.channel?.name ?? null, guild: v.channel?.guild ?? null, travisIn: v.travisIn?.name ?? null, speaking: v.speaking, working: v.working, music: v.music, voice: v.voice?.name ?? null },
      working: work ? 'a line from this window' : null,
      screen: (() => { try { const s = screen.state(); return { busy: s.busy ?? null, recording: !!s.recording }; } catch { return null; } })(),
      waiting: waitingNamed(),
      pc: pc && {
        cpu: pick(/^Cpu\|.*\|Load\|CPU Total$/)?.text ?? null,
        ram: pick(/^Memory\|Total Memory\|Load\|Memory$/)?.text ?? null, ramUsed: pick(/^Memory\|Total Memory\|Data\|Memory Used$/)?.text ?? null,
        gpu: gpuPick('Load\\|GPU Core')?.text ?? null, gpuTemp: gpuPick('Temperature\\|GPU Core')?.text ?? null,
        vram: gpuPick('SmallData\\|GPU Memory Used')?.text ?? null,
        disk: diskPick('Load\\|Used Space')?.text ?? null,
        down: pick(/^Network\|Ethernet\|Throughput\|Download Speed$/)?.text ?? null, up: pick(/^Network\|Ethernet\|Throughput\|Upload Speed$/)?.text ?? null,
      },
      projects: projs.filter((x) => x.status === 'running' || x.stuck).map((x) => ({ id: x.id, name: x.name, status: x.status, progress: x.progress, running: x.running, stuck: x.stuck })),
      projectCounts: projs.reduce((a, x) => ((a[x.status] = (a[x.status] ?? 0) + 1), a), {}),
      mind: m && { band: m.band ?? null, mood: m.mood ?? null, temperature: m.temperature?.temperature ?? null, pressure: m.temperature?.pressure ?? null, around: m.around ?? [] },
      thinking: th && { off: !!th.off, busy: !!th.busy, lastAt: th.lastAt ?? null, pending: th.pending?.text ?? null },
      alerts: alertsNow().alerts.length,
      update: (({ current, latest, available, name, notes, url, publishedAt, checkedAt, error, busy }) => ({ current, latest, available, name, notes, url, publishedAt, checkedAt, error, busy }))(updater.status()),
    });
  }
  // ---- Updates (updater.js): Travis's own button, so nothing is asked ----
  if (req.method === 'GET' && p === '/api/update') return json(res, 200, updater.status());
  if (req.method === 'POST' && p === '/api/update/check') return json(res, 200, await updater.check());
  if (req.method === 'POST' && p === '/api/update/apply') {
    const text = await updater.apply();
    return json(res, /^Error/.test(text) ? 409 : 200, /^Error/.test(text) ? { error: text.replace(/^Error:\s*/, '') } : { text });
  }
  // ---- Analytics (analytics.js counts, analytics-report.js reads back) ----
  if (req.method === 'GET' && p === '/api/analytics') {
    return json(res, 200, await report.view({ range: url.searchParams.get('range') || 'today', from: url.searchParams.get('from'), to: url.searchParams.get('to') }));
  }
  if (req.method === 'GET' && p === '/api/analytics/csv') return json(res, 200, report.csv({ range: url.searchParams.get('range') || 'today', from: url.searchParams.get('from'), to: url.searchParams.get('to') }));
  if (req.method === 'POST' && p === '/api/analytics/settings') {
    const s = report.setSettings(await body(req));
    return json(res, 200, { settings: s, text: s.kwhPrice ? `Electricity is counted at $${s.kwhPrice} a kWh.` : 'No electricity price: energy is shown in kWh only.' });
  }
  if (req.method === 'GET' && p === '/api/activity') {
    return json(res, 200, home.activity({ before: Number(url.searchParams.get('before')) || Infinity, limit: Math.min(500, Number(url.searchParams.get('limit')) || 150), cat: url.searchParams.get('cat') || '' }));
  }
  if (req.method === 'GET' && p === '/api/alerts') return json(res, 200, alertsNow());
  if (req.method === 'POST' && p === '/api/alerts/dismiss') {
    const b = await body(req);
    const ids = b.all ? alertsNow().alerts.filter((a) => !a.sticky).map((a) => a.id) : [].concat(b.id ?? []);
    if (!ids.length) return json(res, 400, { error: 'which alert?' });
    home.dismiss(ids);
    return json(res, 200, { ...alertsNow(), text: `${ids.length} alert${ids.length > 1 ? 's' : ''} put away until ${ids.length > 1 ? 'they happen' : 'it happens'} again.` });
  }
  if (req.method === 'POST' && p === '/api/approvals/answer') {
    const b = await body(req);
    if (!['approve', 'deny', 'redirect'].includes(b.decision)) return json(res, 400, { error: 'approve, deny or redirect' });
    const ok = reflex.answerFrom(String(b.place ?? ''), b.decision, b.redirect);
    if (ok) log('reflex', { message: `answered from the window: ${b.decision}${b.redirect ? ` "${b.redirect}"` : ''}`, place: b.place });
    return json(res, ok ? 200 : 409, ok ? { text: b.decision === 'approve' ? 'Go ahead given.' : b.decision === 'deny' ? 'Told no.' : 'Told what to do instead.' } : { error: 'That question isn\'t waiting any more.' });
  }
  if (req.method === 'POST' && p === '/api/approvals/lift') {
    const b = await body(req);
    const ok = reflex.liftRefusal(String(b.id ?? ''));
    return json(res, ok ? 200 : 404, ok ? { text: 'Lifted: they may ask about it again.' } : { error: 'That isn\'t standing any more.' });
  }
  if (req.method === 'POST' && p === '/api/approvals/forget') {
    const b = await body(req);
    const gone = reflex.forgetPattern(String(b.key ?? ''));
    return json(res, gone ? 200 : 404, gone ? { text: `Forgotten: ${gone.pattern}. It asks again from the start.` } : { error: 'no such pattern' });
  }

  // ---- Settings ----
  if (req.method === 'GET' && p === '/api/settings') {
    const area = url.searchParams.get('area');
    const out = { settings: settings.list(area), pending: settings.pending(), supervised: process.env.JARVIS_SUPERVISED === '1' };
    if (area === 'general') Object.assign(out, { persona: self.persona(), rules: self.rules() });
    if (area === 'models') out.engines = subscriptions.status();
    if (area === 'voice') out.voice = self.voiceInfo();
    return json(res, 200, out);
  }
  if (req.method === 'POST' && p === '/api/settings/set') {
    const b = await body(req);
    try { return json(res, 200, { text: settings.set(b.key, b.value) }); } catch (err) { return json(res, 400, { error: err.message }); }
  }
  if (req.method === 'POST' && p === '/api/settings/persona') {
    const b = await body(req);
    const text = self.personaTool(b.undo ? { action: 'undo' } : { action: 'set', text: b.text });
    return json(res, /^Error/.test(text) ? 400 : 200, /^Error/.test(text) ? { error: text.replace(/^Error:\s*/, '') } : { text: text.split('\n')[0], persona: self.persona() });
  }
  if (req.method === 'POST' && p === '/api/settings/rules') {
    const b = await body(req);
    const text = self.rulesTool({ action: b.action, text: b.text, number: b.number });
    return json(res, /^Error/.test(text) ? 400 : 200, /^Error/.test(text) ? { error: text.replace(/^Error:\s*/, '') } : { text: text.split('\n')[0], rules: self.rules() });
  }
  if (req.method === 'GET' && p === '/api/settings/models') {
    // OpenRouter's model list (free to read, no key used), cached for an hour.
    if (!modelCache || Date.now() - modelCache.at > 3600_000) {
      try {
        const r = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(20_000) });
        if (!r.ok) throw new Error(`OpenRouter answered ${r.status}`);
        const d = await r.json();
        modelCache = { at: Date.now(), models: (d.data ?? []).map((m) => ({ id: m.id, name: m.name, context: m.context_length, prompt: Number(m.pricing?.prompt ?? 0) * 1e6, completion: Number(m.pricing?.completion ?? 0) * 1e6, tools: (m.supported_parameters ?? []).includes('tools'), reasoning: (m.supported_parameters ?? []).includes('reasoning') })) };
      } catch (err) { return json(res, 502, { error: `Couldn't read OpenRouter's models: ${err.message}` }); }
    }
    return json(res, 200, { models: modelCache.models });
  }
  if (req.method === 'GET' && p === '/api/settings/neural') {
    if (!neuralCache) {
      try {
        const { createRequire } = await import('node:module');
        const { MsEdgeTTS } = createRequire(import.meta.url)('msedge-tts');
        neuralCache = (await new MsEdgeTTS().getVoices()).map((v) => ({ name: v.ShortName, gender: v.Gender, locale: v.Locale, friendly: String(v.FriendlyName ?? '').replace(/^Microsoft\s+/, '').replace(/\s+Online.*$/, '') }));
      } catch (err) { return json(res, 502, { error: `Couldn't list the neural voices: ${err.message}` }); }
    }
    return json(res, 200, { voices: neuralCache });
  }
  if (req.method === 'POST' && p === '/api/settings/restart') {
    if (!hooks.restart) return json(res, 503, { error: 'not ready' });
    const text = hooks.restart();
    return json(res, /^Error/.test(text) ? 409 : 200, /^Error/.test(text) ? { error: text.replace(/^Error:\s*/, '') } : { text });
  }

  if (req.method === 'GET' && p === '/api/guests') return json(res, 200, guests.all());
  if (req.method === 'POST' && p.startsWith('/api/guests/')) {
    const a = p.slice('/api/guests/'.length);
    const b = await body(req);
    if (a === 'add') return json(res, 200, { text: await guests.guestsTool({ action: 'approve', who: b.who }), ...guests.all() });
    const id = String(b.id ?? '');
    if (!id) return json(res, 400, { error: 'no id' });
    if (a === 'approve') { const e = guests.approve(id); await hooks.told(e).catch(() => {}); return json(res, 200, { text: `${e.name} is approved.`, ...guests.all() }); }
    if (a === 'deny') { const e = guests.deny(id); return json(res, 200, { text: `${e.name} is turned down.`, ...guests.all() }); }
    if (a === 'remove') { const e = guests.remove(id); return json(res, 200, { text: e ? `${e.name} is off every list.` : 'Not on any list.', ...guests.all() }); }
  }
  return json(res, 404, { error: 'no such thing' });
}

export function start() {
  token = randomBytes(24).toString('hex');
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(TOKEN_FILE, token);
  // Home / Activity: every row worth a line, as it happens (home.js line()).
  home.warm();
  onLog((row) => { if (!home.quiet(row.type)) { try { send({ kind: 'activity', item: home.line(row) }); } catch {} } });
  onLog((row) => { if (LIVE.has(row.type)) send({ kind: 'log', row: row.type === 'claim-check' ? { type: row.type, time: row.time, started: row.started, claim: claimOf(row) } : row }); });
  // Mind / Brain: his brain in use, as it happens. The memory says which lines and facts it just used (memory.js onUse);
  // the log says what else he is doing: a thought, a tool, a project, research, a look at the screen.
  memory.onUse((u) => { try { send({ kind: 'brain', ...u, at: Date.now() }); } catch {} });
  const BRAIN = { thought: 'think', thinking: 'think', nudge: 'think', tool: 'tool', project: 'project', 'project-plan': 'project', 'project-step': 'project', 'project-post': 'project', research: 'research', screen: 'look', hybrid: 'look', 'screen-look': 'look' };
  onLog((row) => {
    let what = BRAIN[row.type];
    if (!what) return;
    if (what === 'tool' && /search|research|web|browse|fetch|scholar|read_page/i.test(String(row.tool ?? ''))) what = 'research';
    try { send({ kind: 'brain', what, lines: [], facts: [], label: String(row.tool ?? row.project ?? row.question ?? row.message ?? row.text ?? '').replace(/\s+/g, ' ').slice(0, 60), at: row.time ?? Date.now() }); } catch {}
  });
  const server = http.createServer((req, res) => {
    // Every request from the window is counted (analytics.js), the live stream aside.
    if (!req.url.startsWith('/api/events') && req.method !== 'OPTIONS') { const t0 = Date.now(); res.on('finish', () => note('gui', { ms: Date.now() - t0, error: res.statusCode >= 500 })); }
    route(req, res).catch((err) => { log('error', { where: 'gui link', message: err.message }); if (!res.headersSent) json(res, 500, { error: err.message }); else res.end(); });
  });
  server.on('error', (err) => log('error', { where: 'gui link', message: `couldn't open port ${PORT}: ${err.message}` }));
  server.listen(PORT, '127.0.0.1', () => log('gui-link', { message: `${NAME}'s window can reach them on 127.0.0.1:${PORT}` }));
  return server;
}
