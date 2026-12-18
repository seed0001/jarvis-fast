// A song made for the phone (Travis, 2026-12-15: the assistant on their phone "is pretty much going to call this
// computer, make my song, and then stream it back over my phone"). The phone's assistant writes the request (caption,
// lyrics, title, duration) into data/phone-songs/<id>.json through Bridge Node and starts this as a Bridge Node job:
//
//   node scripts\phone-song.mjs data\phone-songs\<id>.json
//
// It makes the song on the same ACE music service Jarvis uses (tools/ace-music, port 23771, the 9070 XT), so it lands in
// the assistant's library too and they can play it in the call. The mp3 is saved in data/music beside theirs, named the way they name
// them (<Title>-<first 8 of the id>.mp3), and the phone streams it from there. Progress goes to stdout (the job's log);
// the last line is the result as JSON: {"song":{...}} or {"error":"..."}. The request file gets the result written
// into it too ({..., "result": {...}}), so the phone can read it after a restart.
//
// If this started the music service and nothing else is using it when the song is done, it is stopped again, so it
// doesn't hold the card's memory with nobody around (the assistant starts it again when they need it).
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ACE = path.join(ROOT, 'tools', 'ace-music');
const EXE = path.join(ACE, 'bin', 'acemusic.exe');
const PYTHON = path.join(ACE, '.venv', 'Scripts', 'python.exe');
const MODELS = path.join(ACE, 'models');
const SONGS = path.join(ACE, 'songs');
const PORT = 23771; // Jarvis's own service (src/music.js)
const BASE = `http://127.0.0.1:${PORT}`;
const FILES = path.join(ROOT, 'data', 'music');
const RATE = 48000;
const START_TIMEOUT_MS = 15 * 60_000;
const DONE = new Set(['complete', 'stopped', 'failed']);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (line) => console.log(`[${new Date().toLocaleTimeString()}] ${line}`);
const slug = (s) => String(s || 'song').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'song';

async function api(p, body, { raw = false, timeoutMs = 30_000 } = {}) {
  const res = await fetch(BASE + p, {
    method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(timeoutMs),
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`the music service answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
  return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
}

async function readiness() {
  try {
    const id = await fetch(`${BASE}/api/identity`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json());
    if (id?.service !== 'acemusic') return 'other';
    return (await fetch(`${BASE}/api/info`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json())).readiness;
  } catch { return 'down'; }
}

// Up and ready (started the way Jarvis starts it). Says whether this started it.
async function ensure() {
  const now = await readiness();
  if (now === 'ready') return false;
  if (now === 'other') throw new Error(`another program holds port ${PORT}`);
  if (now === 'failed') throw new Error('the music service failed to load its models; its logs are in tools/ace-music/songs/logs');
  if (!existsSync(EXE)) throw new Error(`the music program isn't installed (${EXE})`);
  let started = false;
  if (now === 'down') {
    say('starting the music service (about a minute)');
    const env = { ...process.env, ACEMUSIC_PYTHON: PYTHON, HIP_VISIBLE_DEVICES: '1', ACEMUSIC_SIMULATE_VRAM_GIB: '16' };
    await new Promise((resolve, reject) => execFile(EXE, ['service', 'start', '--models', MODELS, '--out', SONGS, '--port', String(PORT), '--json', '-q'],
      { cwd: ACE, env, windowsHide: true, timeout: START_TIMEOUT_MS }, (err, stdout, stderr) => (err ? reject(new Error(`the music service didn't start: ${(stderr || err.message).trim().slice(-400)}`)) : resolve(stdout))));
    started = true;
  } else say(`the music service is ${now}; waiting for it`);
  const until = Date.now() + START_TIMEOUT_MS;
  for (;;) {
    const r = await readiness();
    if (r === 'ready') break;
    if (r === 'failed') throw new Error('the music service failed to load its models; its logs are in tools/ace-music/songs/logs');
    if (Date.now() > until) throw new Error('the music service didn\'t get ready in 15 minutes');
    await sleep(2000);
  }
  say('music service ready');
  return started;
}

async function make(req) {
  const caption = String(req.caption ?? '').trim();
  if (!caption) throw new Error('no caption (what the song should sound like)');
  const lyrics = req.instrumental ? '' : String(req.lyrics ?? '').trim();
  const body = { caption, lyrics, ...(Number(req.duration) > 0 && { duration: Math.min(600, Number(req.duration)) }), ...(Number.isInteger(req.seed) && { seed: req.seed }) };
  const started = await api('/api/sessions', body);
  const id = started.id;
  if (req.title) await api(`/api/sessions/${id}/song`, { title: String(req.title) }).catch(() => {});
  say(`making "${req.title || started.song?.title || caption.slice(0, 60)}" (${id})${lyrics ? ' with lyrics' : ' (instrumental)'}`);
  let seq = 0, end = 0, status = 'created', error = null, meta = null, told = 0;
  for (;;) {
    for (;;) {
      const page = await api(`/api/sessions/${id}/events?since=${seq}`);
      for (const e of page.events) {
        seq = e.seq;
        if (e.event === 'audio') end = Math.max(end, e.end);
        else if (e.event === 'error') error = e.message;
        else if (e.event === 'metadata') meta = e.metadata;
      }
      status = page.status;
      if (page.events.length < 256) break;
    }
    if (DONE.has(status)) break;
    if (end / RATE - told >= 30) { told = Math.floor(end / RATE); say(`${told} s of audio written`); }
    await sleep(2000);
  }
  if (status === 'failed') throw new Error(error ?? 'the music model failed');
  const info = await api(`/api/sessions/${id}`);
  const title = info.song?.title || req.title || caption.slice(0, 60);
  mkdirSync(FILES, { recursive: true });
  const file = path.join(FILES, `${slug(title)}-${id.slice(0, 8)}.mp3`);
  const mp3 = await api(`/api/sessions/${id}/mp3`, undefined, { raw: true, timeoutMs: 120_000 });
  writeFileSync(`${file}.part`, mp3);
  renameSync(`${file}.part`, file);
  return { id, title, file, bytes: mp3.length, seconds: Math.round((end / RATE) * 10) / 10, bpm: meta?.bpm ?? null, key: meta?.keyscale ?? null, stopped_early: status === 'stopped', caption };
}

const reqFile = path.resolve(ROOT, process.argv[2] ?? '');
let req = null;
let startedHere = false;
let out;
try {
  if (!process.argv[2] || !existsSync(reqFile)) throw new Error(`no request file (${process.argv[2] ?? 'none given'})`);
  req = JSON.parse(readFileSync(reqFile, 'utf8'));
  startedHere = await ensure();
  out = { song: await make(req) };
  say(`done: ${out.song.file} (${out.song.seconds} s)`);
} catch (err) {
  out = { error: err.message };
  say(`failed: ${err.message}`);
}
if (req) { try { writeFileSync(reqFile, JSON.stringify({ ...req, result: out }, null, 2)); } catch {} }
if (startedHere) {
  // Left up if anything else is using it now (Jarvis making or playing a song).
  const info = await api('/api/info').catch(() => null);
  if (info && !info.busy && !info.queued?.length) {
    await fetch(`${BASE}/api/shutdown`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => {});
    say('stopped the music service (this started it, nothing else is using it)');
  }
}
console.log(JSON.stringify(out));
process.exit(out.error ? 1 : 0);
