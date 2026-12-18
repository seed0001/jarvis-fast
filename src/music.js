import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, renameSync, createReadStream, readdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { ROOT, DATA_DIR, OWNER } from './config.js';
import { log } from './log.js';
import { CARD, claimCard, releaseCard } from './gpu.js';
import { ask as complete } from './subscriptions.js'; // Travis's subscriptions, not OpenRouter (2026-12-16)

// Jarvis's music (Travis's order, 2026-12-12: "wire it up so Jarvis can use it ... play the songs, compile playlists,
// take requests, all that stuff"). Requests come from Travis only, like every other order.
//
// The music model is ACE Music V1 Flash (github.com/ACE-Music/ACE-Music-V1-Flash): text and lyrics to a whole song,
// 48 kHz stereo, up to 10 minutes. It lives whole inside this bot's folder, tools/ace-music: the acemusic program
// (bin/acemusic.exe), the Python runtime ACE sets up for itself on an NVIDIA card (runtime/), the models (models/) and
// the song library (songs/). Its service holds the models on the card and answers HTTP on this PC only; it is started
// when a song or the library is wanted and stopped after IDLE_MS with nothing made or played, so the card is free for
// everything else.
//
// What the assistant does with it (the music tool):
//   make       a song from a description, with lyrics they write or none (instrumental). In a call it starts playing
//              while it is still being written; done, the mp3 is posted in the channel where Travis asked.
//   play       songs from the library or whole playlists into the voice call, as a queue: skip, stop, pause, resume,
//              volume (down to a few percent, for music low in the background). The music keeps playing while they
//              talk: the speech is laid over it (voice/mixer.js). A volume change is heard at once.
//              A finished song is kept as raw audio in data/music (<id>.s16) and played from there, so playing
//              doesn't need the music model on the card; only a song still being written streams from the service.
//   radio      the library (or one playlist) played nonstop in the background, shuffled, round and round; songs made
//              while it plays join it as soon as they're done. Ends with stop (Travis, 2026-12-12: "play music
//              constantly in the background and still chat").
//   generate   songs made one after another in the background from the styles Travis gives, each with its own
//              title, caption and lyrics written for it, kept in the library, until stopped or a count is reached
//              ("generating them continuously and saving them ... until we've got a nice fat library that we can
//              cycle through"). Survives a restart.
//   playlists  made, filled, renamed, deleted and played; songs they make can go straight into one.
//   library    every song made, searched by words; rated, renamed, posted as a file.

const ACE = path.join(ROOT, 'tools', 'ace-music');
const EXE = path.join(ACE, 'bin', 'acemusic.exe');
const PYTHON = path.join(ACE, '.venv', 'Scripts', 'python.exe');
const MODELS = path.join(ACE, 'models');
const SONGS = path.join(ACE, 'songs');
const PORT = 23771;               // this bot's own service (the standalone C:\Bots\ace-music uses 23765)
const BASE = `http://127.0.0.1:${PORT}`;
// RTX 3060 Ti build: upstream pointed ACE at the second AMD card (HIP_VISIBLE_DEVICES=1) and told it the card had
// 16 GB. This PC has one NVIDIA card (no integrated graphics), which ACE finds and sizes by itself, so nothing is
// forced; on 8 GB its plan makes a song one part at a time. On the 8 GB card the service takes turns with the screen
// planner and vision model (gpu.js): starting it stops them, and while a song is being made they wait for it.
const IDLE_MS = 20 * 60_000;      // service stopped after this long with nothing made or streamed from it
// A song plays in the call while it is still being written only where it is written faster than it plays (the 16 GB
// 9070 XT: a 40 s song in 19 s). On 8 GB it is made part by part, slower than real time, so a live song would stall
// mid-play: here it plays once it is finished. MUSIC_LIVE=true turns streaming back on.
const LIVE = process.env.MUSIC_LIVE ? /^(1|true|on|yes)$/i.test(process.env.MUSIC_LIVE) : CARD.vramGiB >= 12;
const START_TIMEOUT_MS = 15 * 60_000;
const DONE = new Set(['complete', 'stopped', 'failed']);
const RATE = 48000;
const CHUNK = RATE * 20;          // frames per PCM request (the API allows 32 s)
const FILES = path.join(DATA_DIR, 'music');
const STATE = path.join(DATA_DIR, 'music.json');
mkdirSync(FILES, { recursive: true });

// index.js gives these: the voice call now, and posting a message (with a file) where Travis asked.
let hooks = { call: () => null, post: async () => {} };
export function setHooks(h) { hooks = { ...hooks, ...h }; resume(); }

// ---- State: songs being made (kept through a restart) ----
function load() { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return { making: [], volume: 0.6 }; } }
const state = load();
state.making ??= []; state.volume ??= 0.6;
// kept: finished songs whose audio is in data/music (id -> { title, caption, seconds }); lists: the playlists as the
// library last gave them (name -> ids). Playing those by name needs no service.
state.kept ??= {}; state.lists ??= {};
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));

// ---- The service ----
let lastUse = Date.now();
let starting = null;
const touch = () => { lastUse = Date.now(); };

async function api(p, body, { raw = false, timeoutMs = 30_000 } = {}) {
  touch();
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

// Two ways it is installed. A Python made by hand in tools/ace-music/.venv (the ROCm build, for the Radeon): that
// Python, card 1 and the card's real size are handed over. Otherwise the runtime ACE Music set up for itself (setup's
// music install, NVIDIA): only where that runtime is.
const env = () => (existsSync(PYTHON)
  ? { ...process.env, ACEMUSIC_PYTHON: PYTHON }
  : { ...process.env, ACEMUSIC_RUNTIME_DIR: path.join(ACE, 'runtime') });

// While a song is being made or a live one is playing, the screen models wait rather than stop it.
const cardClaim = () => claimCard('music', { stop: () => shutdown('the screen models needed the card'), busy: () => state.making.length > 0 || Boolean(player.now?.live) });

// Up and ready, starting it when it isn't. The first start of a session loads and warms the models (a few minutes the
// very first time, while its GPU kernels are compiled; about a minute after that).
async function ensure() {
  const now = await readiness();
  if (now === 'ready') { await cardClaim(); return touch(); }
  if (now === 'other') throw new Error(`another program holds port ${PORT}`);
  if (now === 'failed') throw new Error('the music service failed to load its models; its logs are in tools/ace-music/songs/logs');
  if (!existsSync(EXE)) throw new Error(`the music program isn't installed (${EXE})`);
  starting ??= (async () => {
    await cardClaim();
    if (now === 'down') {
      log('music', { message: 'starting the music service' });
      await new Promise((resolve, reject) => execFile(EXE, ['service', 'start', '--models', MODELS, '--out', SONGS, '--port', String(PORT), '--json', '-q'],
        { cwd: ACE, env: env(), windowsHide: true, timeout: START_TIMEOUT_MS }, (err, stdout, stderr) => (err ? reject(new Error(`the music service didn't start: ${(stderr || err.message).trim().slice(-400)}`)) : resolve(stdout))));
    }
    const until = Date.now() + START_TIMEOUT_MS;
    for (;;) {
      const r = await readiness();
      if (r === 'ready') break;
      if (r === 'failed') throw new Error('the music service failed to load its models; its logs are in tools/ace-music/songs/logs');
      if (Date.now() > until) throw new Error('the music service didn\'t get ready in 15 minutes');
      await sleep(2000);
    }
    log('music', { message: 'music service ready' });
    touch();
  })().finally(() => { starting = null; });
  return starting;
}

async function shutdown(why) {
  releaseCard('music');
  if ((await readiness()) === 'down') return false;
  await fetch(`${BASE}/api/shutdown`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => {});
  log('music', { message: `stopped the music service (${why})` });
  return true;
}

// Stopped when nothing has been made or played for IDLE_MS.
setInterval(async () => {
  if (Date.now() - lastUse < IDLE_MS || state.making.length || player.now?.live) return;
  if ((await readiness()) !== 'ready') return;
  const info = await api('/api/info').catch(() => null);
  if (info?.busy || info?.queued?.length) return touch();
  await shutdown('idle');
}, 60_000).unref();

// ---- A song's progress, from its events ----
const trackers = new Map(); // id -> { seq, end, status, error, meta }
async function progress(id) {
  const t = trackers.get(id) ?? { seq: 0, end: 0, status: 'created' };
  for (;;) {
    const page = await api(`/api/sessions/${id}/events?since=${t.seq}`);
    for (const e of page.events) {
      t.seq = e.seq;
      if (e.event === 'audio') t.end = Math.max(t.end, e.end);
      else if (e.event === 'error') t.error = e.message;
      else if (e.event === 'metadata') t.meta = e.metadata;
    }
    t.status = page.status;
    if (page.events.length < 256) break;
  }
  trackers.set(id, t);
  return t;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (id) => String(id).slice(0, 8);
const secs = (s) => (Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '?');
const slug = (s) => String(s || 'song').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'song';

// ---- Making a song ----
async function make(a, ctx) {
  const caption = String(a.caption ?? '').trim();
  if (!caption) return 'Error: no caption (what the song should sound like).';
  const lyrics = a.instrumental ? '' : String(a.lyrics ?? '').trim();
  const call = hooks.call();
  const play = a.play ?? Boolean(call);
  const count = Math.max(1, Math.min(4, Math.round(Number(a.count) || 1)));
  // In the background: the service may have to start first.
  begin({ ...a, caption, lyrics, count, play }, ctx.place ?? null).catch(async (err) => {
    log('error', { where: 'music make', message: err.message });
    await hooks.post({ place: ctx.place, content: `🎵 The song "${a.title ?? caption.slice(0, 60)}" couldn't be started: ${err.message}` }).catch(() => {});
  });
  const warm = (await readiness()) === 'ready' ? '' : ' The music model is loading first (about a minute; longer on its very first start).';
  return `Making ${count > 1 ? `${count} songs` : 'the song'} "${a.title ?? caption.slice(0, 80)}" in the background${lyrics ? ' with your lyrics' : ' (instrumental)'}.${warm} ${play && call ? 'It starts playing in the call as soon as its first audio is ready.' : 'It is posted in the channel when done.'} Tell ${OWNER} it's under way; don't wait for it.`;
}

// Starts a song (or count takes of it) on the service; resolves to the watches of each, which end when it's done.
// a: caption, lyrics, title, duration, seed, count, play, playlist; gen: made by the generator (posted as a line, not
// a file, so a long run doesn't fill the channel with mp3s).
async function begin(a, place, { gen = false } = {}) {
  await ensure();
  const count = a.count ?? 1;
  const body = { caption: a.caption, lyrics: a.lyrics, ...(Number(a.duration) > 0 && { duration: Math.min(600, Number(a.duration)) }), ...(Number.isInteger(a.seed) && { seed: a.seed }), ...(count > 1 && { batch: count }) };
  const started = await api('/api/sessions', body);
  const ids = started.batch?.length ? started.batch : [started.id];
  const watches = [];
  for (const [i, id] of ids.entries()) {
    const title = a.title ? (ids.length > 1 ? `${a.title} (${i + 1})` : a.title) : null;
    if (title) await api(`/api/sessions/${id}/song`, { title }).catch(() => {});
    const live = Boolean(a.play && LIVE && hooks.call());
    const job = { id, title: title ?? started.song?.title ?? a.caption.slice(0, 60), caption: a.caption, place, playlist: a.playlist ?? null, play: a.play && !LIVE, gen, live, at: Date.now() };
    state.making.push(job); save();
    if (live) enqueue([{ id, title: job.title }]);
    watches.push(watch(job));
  }
  log('music', { message: 'song started', ids, caption: a.caption.slice(0, 120), lyrics: a.lyrics.length, ...(gen && { gen: true }) });
  return watches;
}

// Follows a song to its end, then saves the mp3, posts it, and puts it in its playlist. Resolves to whether it was
// made.
async function watch(job) {
  try {
    let t;
    for (;;) {
      t = await progress(job.id);
      if (DONE.has(t.status)) break;
      await sleep(2000);
    }
    if (t.status === 'failed') throw new Error(t.error ?? 'the music model failed');
    const info = await api(`/api/sessions/${job.id}`);
    const title = info.song?.title || job.title;
    const file = path.join(FILES, `${slug(title)}-${short(job.id)}.mp3`);
    await writeFile(file, await api(`/api/sessions/${job.id}/mp3`, undefined, { raw: true, timeoutMs: 120_000 }));
    await keepRaw(job.id, { title, caption: job.caption, seconds: t.end / RATE }).catch((err) => log('error', { where: 'music keep', id: job.id, message: err.message }));
    if (job.play && hooks.call()) enqueue([{ id: job.id, title }]);
    let inList = '';
    if (job.playlist) {
      try { const pl = await playlistNamed(job.playlist, true); await libDo({ action: 'add_song', id: pl.id, song: job.id }); inList = ` Added to the playlist "${pl.name}".`; }
      catch (err) { inList = ` (Couldn't add it to the playlist "${job.playlist}": ${err.message})`; }
    }
    const length = t.end / RATE;
    const line = `🎵 **${title}** (${secs(length)})${t.meta?.bpm ? ` · ${t.meta.bpm} BPM` : ''}${t.meta?.keyscale ? ` · ${t.meta.keyscale}` : ''}${t.status === 'stopped' ? ' · stopped early' : ''}`;
    if (job.gen) await hooks.post({ place: job.place, content: `${line} · made for the library (${state.gen?.done + 1 || '?'}${state.gen?.count ? ` of ${state.gen.count}` : ''})${inList}` }).catch(() => {});
    else await post(job.place, `${line}\n${job.caption.slice(0, 300)}${inList}`, file);
    // The radio takes it in at once.
    if (radio.on && !job.live && !job.play && hooks.call() && existsSync(rawFile(job.id)) && (!radio.playlist || job.playlist?.toLowerCase() === radio.playlist.toLowerCase())) enqueue([{ id: job.id, title }]);
    log('music', { message: 'song done', id: job.id, title, seconds: Math.round(length), status: t.status });
    return true;
  } catch (err) {
    log('error', { where: 'music song', id: job.id, message: err.message });
    await hooks.post({ place: job.place, content: `🎵 The song "${job.title}" failed: ${err.message}` }).catch(() => {});
    return false;
  } finally {
    state.making = state.making.filter((j) => j.id !== job.id); save();
  }
}

// Posted with the file; a file too big for the server is posted as where it is on this PC.
async function post(place, content, file) {
  try { await hooks.post({ place, content, file, name: path.basename(file) }); }
  catch (err) {
    const mb = (statSync(file).size / 1048576).toFixed(1);
    log('music', { message: 'posting the file failed; posted its place instead', error: err.message });
    await hooks.post({ place, content: `${content}\n(The file is ${mb} MB, too big to post here: ${file})` }).catch(() => {});
  }
}

// After a restart: songs that were being made are followed again.
let resumed = false;
function resume() {
  if (resumed) return;
  resumed = true;
  for (const job of state.making) watch(job);
  if (state.gen?.on) generate();
}

// ---- The library ----
async function songs({ find, n = 15, sort = 'newest' } = {}) {
  const out = [];
  for (let offset = 0; out.length < n; offset += 20) {
    const page = await api(`/api/sessions?${new URLSearchParams({ q: find ?? '', sort, offset: String(offset) })}`);
    out.push(...page.sessions);
    if (!page.more) break;
  }
  note(out);
  return out.slice(0, n);
}
const songLine = (s) => `${s.title || s.caption?.slice(0, 60)} (${secs(s.seconds)}${s.rating === 1 ? ', liked' : s.rating === -1 ? ', disliked' : ''}${s.status !== 'complete' ? `, ${s.status}` : ''}) [${short(s.id)}]`;

// A song by its id (or the first 8 characters of it) or by words of its title or description.
async function songNamed(words) {
  const w = String(words ?? '').trim();
  if (!w) throw new Error('no song named');
  if (/^[0-9a-f]{8,32}$/i.test(w)) {
    const hit = (await songs({ n: 400 })).find((s) => s.id.startsWith(w.toLowerCase()));
    if (hit) return hit;
  }
  const hits = await songs({ find: w, n: 5 });
  if (!hits.length) throw new Error(`no song matches "${w}"`);
  return hits[0];
}

// ---- Playlists ----
const library = async () => { const lib = await api('/api/library'); note([], lib.playlists); return lib; };
const libDo = async (body) => { const lib = await api('/api/library', body); note([], lib.playlists); return lib; };
async function playlistNamed(name, create = false) {
  const n = String(name ?? '').trim();
  if (!n) throw new Error('no playlist named');
  const lists = (await library()).playlists;
  const hit = lists.find((p) => p.id === n) ?? lists.find((p) => p.name.toLowerCase() === n.toLowerCase()) ?? lists.find((p) => p.name.toLowerCase().includes(n.toLowerCase()));
  if (hit) return hit;
  if (!create) throw new Error(`no playlist named "${n}" (there are: ${lists.map((p) => p.name).join(', ') || 'none'})`);
  const after = await libDo({ action: 'create_playlist', name: n });
  return after.playlists.find((p) => p.name === n);
}
async function titlesOf(ids) {
  const out = [];
  for (const id of ids) {
    const s = await api(`/api/sessions/${id}`).catch(() => null);
    out.push({ id, title: s?.song?.title || s?.options?.caption?.slice(0, 60) || short(id) });
  }
  return out;
}

// ---- The player in the voice call ----
// One queue. A song is streamed from the service as raw PCM (float in, 16-bit out) into its own audio player in the
// call (call.js music()), so a song still being written plays as its audio arrives.
const player = { now: null, next: [], pumping: false };

function enqueue(items, { front = false } = {}) {
  if (front) player.next.unshift(...items); else player.next.push(...items);
  pump();
}

async function* pcm(id, item) {
  let pos = 0;
  for (;;) {
    if (item.skipped) return;
    const t = await progress(id);
    if (pos < t.end) {
      const end = Math.min(t.end, pos + CHUNK);
      const f32 = await api(`/api/sessions/${id}/pcm?start=${pos}&end=${end}`, undefined, { raw: true, timeoutMs: 60_000 });
      const floats = new Float32Array(f32.buffer, f32.byteOffset, Math.floor(f32.length / 4));
      const out = Buffer.alloc(floats.length * 2);
      for (let i = 0; i < floats.length; i++) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, floats[i])) * 32767), i * 2);
      pos = end;
      yield out;
      continue;
    }
    if (DONE.has(t.status)) return;
    await sleep(1000);
  }
}

// A finished song kept as raw 16-bit audio, to play without the service.
const rawFile = (id) => path.join(FILES, `${id}.s16`);
async function keepRaw(id, meta) {
  const file = rawFile(id);
  if (!existsSync(file)) {
    const parts = [];
    for await (const b of pcm(id, {})) parts.push(b);
    await writeFile(`${file}.part`, Buffer.concat(parts));
    renameSync(`${file}.part`, file);
  }
  if (meta) { state.kept[id] = { ...state.kept[id], ...meta }; save(); }
  return file;
}

// A kept song by id or by words of its title or description (every word in it), newest first.
function keptSong(words) {
  const w = String(words ?? '').trim().toLowerCase();
  if (!w) return null;
  const all = Object.entries(state.kept).filter(([id]) => existsSync(rawFile(id))).reverse();
  const byId = all.find(([id]) => /^[0-9a-f]{8,32}$/.test(w) && id.startsWith(w));
  if (byId) return { id: byId[0], ...byId[1] };
  const terms = w.split(/\s+/);
  const hit = all.find(([, m]) => terms.every((t) => `${m.title} ${m.caption}`.toLowerCase().includes(t)));
  return hit ? { id: hit[0], ...hit[1] } : null;
}
// What the library says, kept: titles of kept songs and every playlist's songs.
function note(list = [], lists) {
  let changed = false;
  for (const s of list) if (state.kept[s.id] && s.title && state.kept[s.id].title !== s.title) { state.kept[s.id].title = s.title; changed = true; }
  if (lists) { state.lists = Object.fromEntries(lists.map((p) => [p.name, p.songs])); changed = true; }
  if (changed) save();
}

async function pump() {
  if (player.pumping) return;
  player.pumping = true;
  let call = null;
  try {
    for (;;) {
      call = hooks.call();
      if (!call) { player.next = []; radio.on = false; break; }
      // The radio: the queue run out, the library goes round again.
      if (!player.next.length && radio.on) player.next = radioRound(player.last);
      if (!player.next.length) break;
      const item = player.next.shift();
      player.now = item;
      try { await playOne(call, item); }
      catch (err) { log('error', { where: 'music play', id: item.id, message: err.message }); call.post?.(`🎵 Couldn't play "${item.title}": ${err.message}`); }
      player.last = item.id;
      player.now = null;
    }
  } finally {
    player.pumping = false;
    call?.music().close();
  }
}

async function playOne(call, item) {
  const mx = call.music();
  const kept = rawFile(item.id);
  item.live = !existsSync(kept);
  if (item.live) await ensure();
  if (item.skipped) return;
  const stream = item.live ? Readable.from(pcm(item.id, item), { objectMode: false }) : createReadStream(kept);
  mx.volume = state.volume;
  if (!radio.on || !radio.quiet) call.post?.(`🎵 Now playing: **${item.title}**`);
  countPlay(item.id);
  log('music', { message: 'playing', id: item.id, title: item.title, ...(radio.on && { radio: true }) });
  const gone = setInterval(() => { if (call.gone) mx.endSong(); else if (item.live) touch(); }, 1000);
  const played = mx.playSong(stream);
  call.showMusic();
  await played;
  clearInterval(gone);
  if (item.live && !item.skipped) keepRaw(item.id).catch(() => {});
}

function skip() {
  if (!player.now) return 'Nothing is playing.';
  const was = player.now.title;
  player.now.skipped = true;
  hooks.call()?.music().endSong();
  if (!player.next.length && radio.on) return `Skipped "${was}"; the radio plays on.`;
  return `Skipped "${was}".${player.next.length ? ` Next: "${player.next[0].title}".` : ' The queue is empty.'}`;
}

export function stopMusic() {
  const had = Boolean(player.now) || player.next.length > 0 || radio.on;
  player.next = [];
  radio.on = false;
  if (player.now) { player.now.skipped = true; hooks.call()?.music().endSong(); }
  return had;
}

// ---- The radio ----
// The library (or one playlist), every kept song, shuffled; the song that just played doesn't come first again.
const radio = { on: false, playlist: null, quiet: false };
function radioPool(playlist) {
  const ids = playlist ? (Object.entries(state.lists).find(([n]) => n.toLowerCase() === playlist.toLowerCase())?.[1] ?? []) : Object.keys(state.kept);
  return ids.filter((id) => state.kept[id] && existsSync(rawFile(id))).map((id) => ({ id, title: state.kept[id].title }));
}
function radioRound(last) {
  const round = shuffled(radioPool(radio.playlist));
  if (round.length > 1 && round[0].id === last) round.push(round.shift());
  return round;
}
function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---- The generator ----
// state.gen: { on, styles, count (0: until stopped), done, playlist, instrumental, duration, place, titles, fails }.
// One song at a time: the model writes its title, caption and lyrics for the next style (round the styles in turn),
// the song is made and kept, then the next. Three failures in a row stop it and say why.
const WRITE_SONG = 'You write songs for a music model that makes whole songs from a caption and lyrics. Given a style, write one new original song in it. '
  + 'Answer with JSON only: {"title": "...", "caption": "...", "lyrics": "..."}. '
  + 'caption: what it sounds like, as a comma-separated list: genre and subgenre, mood, the instruments, the voice (male/female, kind of singing), tempo in BPM. Under 300 characters. '
  + 'lyrics: the full words, with section tags on their own lines ([Verse 1], [Chorus], [Verse 2], [Bridge], [Outro]), real verses and a chorus that repeats; for an instrumental, "" . '
  + 'title: short and fitting. Every song different from the ones already made: a new title, a new subject, a new angle.';

async function writeSong(style, g) {
  const ask = `Style: ${style}\n${g.instrumental ? 'Instrumental: no singing, lyrics "".' : 'With singing.'}\nAlready made (don't repeat these titles or subjects): ${g.titles.slice(-40).join('; ') || 'none yet'}`;
  const text = await complete([{ role: 'system', content: WRITE_SONG }, { role: 'user', content: ask }], { maxTokens: 1500, timeoutMs: 120_000, temperature: 1 });
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('the song writer gave no JSON');
  const s = JSON.parse(m[0]);
  if (!s.caption?.trim()) throw new Error('the song writer gave no caption');
  return { title: String(s.title ?? '').trim().slice(0, 80) || null, caption: String(s.caption).trim().slice(0, 500), lyrics: g.instrumental ? '' : String(s.lyrics ?? '').trim() };
}

let generating = null;
function generate() {
  generating ??= (async () => {
    // After a restart, the song it was on is followed by resume(); the next starts once it's done.
    while (state.making.some((j) => j.gen)) await sleep(5000);
    // state.gen is read each time round: generate given again (new styles, or after a stop) carries on here.
    for (;;) {
      const g = state.gen;
      if (!g?.on || (g.count && g.done >= g.count)) break;
      const style = g.styles[g.done % g.styles.length];
      try {
        const song = await writeSong(style, g);
        if (!g.on) break;
        const watches = await begin({ ...song, play: false, playlist: g.playlist, duration: g.duration }, g.place, { gen: true });
        const made = (await Promise.all(watches)).every(Boolean);
        if (!made) throw new Error(`"${song.title ?? song.caption.slice(0, 40)}" failed`);
        g.done++; g.fails = 0; g.titles.push(song.title ?? song.caption.slice(0, 40)); g.titles = g.titles.slice(-200);
        save();
      } catch (err) {
        g.fails = (g.fails ?? 0) + 1; save();
        log('error', { where: 'music generate', style, message: err.message, fails: g.fails });
        if (g.fails >= 3) {
          g.on = false; save();
          await hooks.post({ place: g.place, content: `🎵 Stopped making songs for the library after 3 failures in a row (${g.done} made). Last: ${err.message}` }).catch(() => {});
          break;
        }
        await sleep(15_000);
      }
    }
    const g = state.gen;
    if (g?.on) { g.on = false; save(); await hooks.post({ place: g.place, content: `🎵 Done making songs for the library: ${g.done} made.` }).catch(() => {}); }
    log('music', { message: 'generator ended', done: g?.done });
  })().catch((err) => log('error', { where: 'music generate', message: err.message })).finally(() => { generating = null; });
  return generating;
}

// ---- For the window (gui-link.js): the library, what's playing in the call, each song's sound ----
// Travis, 2026-12-17: "a nice music library for all the songs we've done, along with a player in there that ... it's
// animated whenever we're listening to music". The library is the kept songs (their audio is in data/music, so none
// of this needs the music service on the card); plays are counted from here on, in the call and in the window.
state.plays ??= {};
function countPlay(id) {
  const p = state.plays[id] ?? { n: 0, last: 0 };
  state.plays[id] = { n: p.n + 1, last: Date.now() };
  save();
}
export function playedInWindow(id) { if (state.kept[id]) countPlay(id); }

const mp3Of = (id) => {
  const end = `-${short(id)}.mp3`;
  const f = readdirSync(FILES).find((n) => n.endsWith(end));
  return f ? path.join(FILES, f) : null;
};
export function songFile(id) {
  if (!/^[0-9a-f]{32}$/.test(String(id)) || !state.kept[id]) return null;
  const mp3 = mp3Of(id);
  if (mp3) return { file: mp3, type: 'audio/mpeg' };
  return existsSync(rawFile(id)) ? { file: rawFile(id), type: 'raw' } : null;
}

export function libraryNow() {
  const list = Object.entries(state.kept).filter(([id]) => existsSync(rawFile(id))).map(([id, m]) => ({
    id, title: m.title || short(id), caption: m.caption ?? '', seconds: m.seconds ?? statSync(rawFile(id)).size / (RATE * 4),
    made: statSync(rawFile(id)).mtimeMs, plays: state.plays[id]?.n ?? 0, lastPlayed: state.plays[id]?.last ?? null,
    lists: Object.entries(state.lists).filter(([, ids]) => ids.includes(id)).map(([n]) => n),
  })).sort((a, b) => b.made - a.made);
  return {
    songs: list,
    playlists: Object.entries(state.lists).map(([name, ids]) => ({ name, songs: ids.filter((id) => state.kept[id]) })),
  };
}

export function nowPlaying() {
  const call = hooks.call();
  const mx = call?.music();
  const n = player.now;
  const m = n && state.kept[n.id];
  return {
    inCall: Boolean(call),
    now: n ? { id: n.id, title: n.title, caption: m?.caption ?? '', seconds: m?.seconds ?? null, pos: mx ? (mx.songPos ?? 0) / (RATE * 4) : 0, paused: Boolean(mx?.paused), live: Boolean(n.live) } : null,
    next: player.next.slice(0, 40).map((i) => ({ id: i.id, title: i.title })),
    more: Math.max(0, player.next.length - 40),
    radio: radio.on ? { playlist: radio.playlist } : null,
    volume: Math.round(state.volume * 100),
    making: state.making.map((j) => ({ id: j.id, title: j.title, at: j.at })),
    generating: state.gen?.on ? { done: state.gen.done, count: state.gen.count, styles: state.gen.styles } : null,
  };
}

// A song's sound, 20 times a second, in four bands (low, low-mid, high-mid, high), 0 to 255 each: the window's player
// moves to it while the song plays in the call (where the window can't hear it). Worked out once from the kept audio.
const shapes = new Map();
export function songShape(id) {
  if (!state.kept[id] || !existsSync(rawFile(id))) return null;
  if (shapes.has(id)) return shapes.get(id);
  const buf = readFileSync(rawFile(id));
  const frames = Math.floor(buf.length / 4);
  const STEP = RATE / 20;
  const n = Math.ceil(frames / STEP);
  const bands = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  // Three one-pole low-passes split the sound: under ~150 Hz, ~150-800, ~800-3000, above.
  const k = (hz) => 1 - Math.exp((-2 * Math.PI * hz) / RATE);
  const k1 = k(150), k2 = k(800), k3 = k(3000);
  let l1 = 0, l2 = 0, l3 = 0;
  const acc = [0, 0, 0, 0];
  for (let f = 0, slot = 0, inSlot = 0; f < frames; f++) {
    const x = (buf.readInt16LE(f * 4) + buf.readInt16LE(f * 4 + 2)) / 65536;
    l1 += k1 * (x - l1); l2 += k2 * (x - l2); l3 += k3 * (x - l3);
    const b0 = l1, b1 = l2 - l1, b2 = l3 - l2, b3 = x - l3;
    acc[0] += b0 * b0; acc[1] += b1 * b1; acc[2] += b2 * b2; acc[3] += b3 * b3;
    if (++inSlot === STEP || f === frames - 1) {
      for (let b = 0; b < 4; b++) { bands[b][slot] = Math.sqrt(acc[b] / inSlot); acc[b] = 0; }
      slot++; inSlot = 0;
    }
  }
  // Each band scaled to its own loud parts (its 98th percentile), so quiet highs still move.
  const out = bands.map((arr) => {
    const top = [...arr].sort((a, b) => a - b)[Math.floor(arr.length * 0.98)] || 1;
    return Buffer.from(Uint8Array.from(arr, (v) => Math.min(255, Math.round((v / top) * 230)))).toString('base64');
  });
  const shape = { perSecond: 20, bands: out };
  if (shapes.size > 40) shapes.delete(shapes.keys().next().value);
  shapes.set(id, shape);
  return shape;
}

// Travis saying "stop" in the call while Jarvis isn't talking stops the music (call.js).
export function playing() { return Boolean(player.now); }
// The music's volume now, in percent (voice/call.js turns it up or down from here).
export function volumeNow() { return Math.round(state.volume * 100); }

// ---- The tool ----
export async function musicTool(a = {}, ctx = {}) {
  const action = a.action;
  try {
    switch (action) {
      case 'make': return await make(a, ctx);
      case 'making': {
        const lines = [];
        for (const j of state.making) {
          const t = await progress(j.id).catch(() => null);
          lines.push(`"${j.title}" [${short(j.id)}]: ${t ? `${t.status}, ${secs(t.end / RATE)} of audio so far` : 'waiting for the service'}`);
        }
        return lines.join('\n') || 'No song is being made.';
      }
      case 'songs': {
        await ensure();
        const list = await songs({ find: a.find, n: Math.min(100, Number(a.n) || 15), sort: a.sort ?? 'newest' });
        return list.map(songLine).join('\n') || (a.find ? `No song matches "${a.find}".` : 'The library is empty.');
      }
      case 'play': {
        const call = hooks.call();
        if (!call) return 'Not in a voice call: join ' + OWNER + '\'s call with the voice tool first, then play.';
        let items;
        // Kept songs and known playlists play straight from data/music; anything else asks the library first.
        const knownList = a.playlist && Object.entries(state.lists).find(([name]) => name.toLowerCase() === String(a.playlist).toLowerCase());
        const kept = a.song && keptSong(a.song);
        if (knownList && knownList[1].length && knownList[1].every((id) => state.kept[id] && existsSync(rawFile(id)))) {
          items = knownList[1].map((id) => ({ id, title: state.kept[id].title }));
          if (a.shuffle) items.sort(() => Math.random() - 0.5);
        } else if (kept) {
          items = [{ id: kept.id, title: kept.title }];
        } else if (a.playlist) {
          await ensure();
          const pl = await playlistNamed(a.playlist);
          if (!pl.songs.length) return `The playlist "${pl.name}" is empty.`;
          items = await titlesOf(pl.songs);
          if (a.shuffle) items.sort(() => Math.random() - 0.5);
        } else if (a.song) {
          await ensure();
          const s = await songNamed(a.song);
          items = [{ id: s.id, title: s.title || s.caption?.slice(0, 60) }];
        } else if (a.liked) {
          await ensure();
          items = (await songs({ sort: 'liked', n: 100 })).filter((s) => s.rating === 1).map((s) => ({ id: s.id, title: s.title }));
          if (!items.length) return 'No liked songs yet.';
          if (a.shuffle) items.sort(() => Math.random() - 0.5);
        } else return 'Error: say which song (song), playlist (playlist), or liked: true.';
        const busy = Boolean(player.now);
        if (a.now && busy) { enqueue(items, { front: true }); skip(); }
        else enqueue(items, { front: Boolean(a.next) });
        return `${a.now || !busy ? 'Playing' : a.next ? 'Up next' : 'Queued'}: ${items.map((i) => `"${i.title}"`).slice(0, 10).join(', ')}${items.length > 10 ? ` and ${items.length - 10} more` : ''}.`;
      }
      case 'queue':
        return [player.now ? `Now playing: "${player.now.title}"${hooks.call()?.music().paused ? ' (paused)' : ''}` : 'Nothing is playing.',
          ...player.next.slice(0, 25).map((i, n) => `${n + 1}. "${i.title}"`), player.next.length > 25 ? `…and ${player.next.length - 25} more` : '',
          radio.on ? `The radio is on (${radio.playlist ? `the playlist "${radio.playlist}"` : 'the whole library'}, ${radioPool(radio.playlist).length} songs, round and round).` : '',
          `Volume ${Math.round(state.volume * 100)}%.`].filter(Boolean).join('\n');
      case 'skip': return skip();
      case 'stop': return stopMusic() ? 'Stopped the music and cleared the queue.' : 'Nothing was playing.';
      case 'pause': if (!player.now) return 'Nothing is playing.'; hooks.call()?.music().pause(); return `Paused "${player.now.title}".`;
      case 'resume': if (!player.now) return 'Nothing is playing.'; hooks.call()?.music().resume(); return `Playing "${player.now.title}" again.`;
      case 'shuffle': player.next = shuffled(player.next); return `Shuffled the queue (${player.next.length} songs).`;
      case 'clear_queue': { const n = player.next.length; player.next = []; return `Cleared ${n} songs from the queue${player.now ? `; "${player.now.title}" plays on` : ''}.`; }
      case 'volume': {
        const v = Number(a.volume);
        if (!Number.isFinite(v)) return `Volume is ${Math.round(state.volume * 100)}%.`;
        state.volume = Math.max(0, Math.min(150, v)) / 100; save();
        const mx = hooks.call()?.music();
        if (mx) mx.volume = state.volume;
        return `Volume ${Math.round(state.volume * 100)}%${player.now ? '' : ' (for the next song played)'}.`;
      }
      case 'radio': {
        const call = hooks.call();
        if (!call) return 'Not in a voice call: join ' + OWNER + '\'s call with the voice tool first, then start the radio.';
        let playlist = null;
        if (a.playlist) {
          playlist = Object.keys(state.lists).find((n) => n.toLowerCase() === String(a.playlist).toLowerCase()) ?? Object.keys(state.lists).find((n) => n.toLowerCase().includes(String(a.playlist).toLowerCase()));
          if (!playlist) return `No playlist named "${a.playlist}" (there are: ${Object.keys(state.lists).join(', ') || 'none'}).`;
        }
        const pool = radioPool(playlist);
        if (!pool.length && !state.gen?.on) return `${playlist ? `The playlist "${playlist}" has` : 'The library has'} no finished songs to play yet.`;
        if (Number.isFinite(Number(a.volume))) { state.volume = Math.max(0, Math.min(150, Number(a.volume))) / 100; save(); call.music().volume = state.volume; }
        Object.assign(radio, { on: true, playlist, quiet: a.quiet ?? true });
        // What was queued gives way to the radio; a song playing now finishes first unless now: true.
        player.next = radioRound(player.now?.id);
        if (a.now && player.now) skip(); else pump();
        return `The radio is on: ${playlist ? `the playlist "${playlist}"` : 'the whole library'}, ${pool.length} songs shuffled, round and round${state.gen?.on ? ', and every new song joins it as it\'s made' : ''}, at ${Math.round(state.volume * 100)}% volume. It plays until stop.${!pool.length ? ' It starts with the first song the generator finishes.' : ''}`;
      }
      case 'generate': {
        const styles = (Array.isArray(a.styles) ? a.styles : a.style ? [a.style] : []).map((s) => String(s).trim()).filter(Boolean);
        if (!styles.length) return 'Error: give styles (genres, moods, kinds of song) to make songs in.';
        const g = state.gen?.on ? state.gen : { titles: Object.values(state.kept).map((k) => k.title).filter(Boolean), done: 0 };
        const n = Math.max(0, Math.round(Number(a.count) || 0));
        const was = state.gen === g && Boolean(generating);
        Object.assign(g, { on: true, styles, count: n ? g.done + n : 0, playlist: a.playlist ?? null, instrumental: Boolean(a.instrumental), duration: Number(a.duration) > 0 ? Math.min(600, Number(a.duration)) : null, place: ctx.place ?? g.place ?? null, fails: 0 });
        state.gen = g; save();
        generate();
        return `${was ? 'Changed the song making' : 'Making songs for the library'} in the background, one after another: ${styles.join('; ')}${g.instrumental ? ' (instrumental)' : ''}, ${g.count ? `${g.count - g.done} more` : 'until told to stop'}${g.playlist ? `, each put in the playlist "${g.playlist}"` : ''}. Each one is kept in the library and a line is posted when it's done${radio.on ? '; the radio takes each in as it\'s made' : ''}. Tell ${OWNER} it's going; don't wait for it.`;
      }
      case 'generating': {
        const g = state.gen;
        if (!g) return 'No songs have been made for the library this way yet.';
        const now = state.making.find((j) => j.gen);
        return `${g.on ? 'Making songs for the library' : 'Not making songs now'}: ${g.done} made${g.count ? ` of ${g.count}` : ''}. Styles: ${g.styles.join('; ')}.${now ? ` On now: "${now.title}".` : ''}${g.titles.length ? ` Latest: ${g.titles.slice(-5).map((t) => `"${t}"`).join(', ')}.` : ''}`;
      }
      case 'stop_generating': {
        if (!state.gen?.on) return 'Not making songs for the library.';
        state.gen.on = false; save();
        const now = state.making.find((j) => j.gen);
        return `Stopped making songs for the library (${state.gen.done} made).${now ? ` "${now.title}" is still being finished and kept; stop_making stops it now.` : ''}`;
      }
      case 'playlists': {
        await ensure();
        const lists = (await library()).playlists;
        return lists.map((p) => `${p.name}: ${p.songs.length} songs`).join('\n') || 'No playlists yet.';
      }
      case 'playlist': {
        await ensure();
        const pl = await playlistNamed(a.playlist);
        const items = await titlesOf(pl.songs);
        return `${pl.name} (${items.length} songs):\n${items.map((i, n) => `${n + 1}. ${i.title} [${short(i.id)}]`).join('\n')}`;
      }
      case 'playlist_create': case 'playlist_add': case 'playlist_remove': {
        await ensure();
        const pl = await playlistNamed(a.playlist, action !== 'playlist_remove');
        const names = (Array.isArray(a.songs) ? a.songs : a.song ? [a.song] : []).map(String);
        const done = [], missed = [];
        for (const w of names) {
          try {
            const s = await songNamed(w);
            if (action === 'playlist_remove') { if (pl.songs.includes(s.id)) { await libDo({ action: 'remove_song', id: pl.id, song: s.id }); done.push(s.title); } else missed.push(`${s.title} (not in it)`); }
            else if (pl.songs.includes(s.id)) missed.push(`${s.title} (already in it)`);
            else { await libDo({ action: 'add_song', id: pl.id, song: s.id }); pl.songs.push(s.id); done.push(s.title); }
          } catch (err) { missed.push(`${w} (${err.message})`); }
        }
        const verb = action === 'playlist_remove' ? 'Removed from' : 'Added to';
        return `${action === 'playlist_create' ? `Playlist "${pl.name}" is there. ` : ''}${done.length ? `${verb} "${pl.name}": ${done.map((t) => `"${t}"`).join(', ')}.` : ''}${missed.length ? ` Not done: ${missed.join('; ')}.` : ''}`.trim();
      }
      case 'playlist_rename': {
        await ensure();
        const pl = await playlistNamed(a.playlist);
        if (!a.name) return 'Error: no new name.';
        await libDo({ action: 'rename_playlist', id: pl.id, name: String(a.name) });
        return `Renamed the playlist "${pl.name}" to "${a.name}".`;
      }
      case 'playlist_delete': {
        await ensure();
        const pl = await playlistNamed(a.playlist);
        await libDo({ action: 'delete_playlist', id: pl.id });
        return `Deleted the playlist "${pl.name}" (its songs stay in the library).`;
      }
      case 'rate': case 'rename': {
        await ensure();
        const s = await songNamed(a.song);
        const body = action === 'rate' ? { rating: a.rating === 'like' ? 1 : a.rating === 'dislike' ? -1 : 0 } : { title: String(a.name ?? '').trim() };
        if (action === 'rename' && !body.title) return 'Error: no new name.';
        await api(`/api/sessions/${s.id}/song`, body);
        return action === 'rate' ? `"${s.title}" is now ${a.rating === 'like' ? 'liked' : a.rating === 'dislike' ? 'disliked' : 'unrated'}.` : `Renamed "${s.title}" to "${body.title}".`;
      }
      case 'post': {
        await ensure();
        const s = await songNamed(a.song);
        const file = path.join(FILES, `${slug(s.title)}-${short(s.id)}.mp3`);
        if (!existsSync(file)) await writeFile(file, await api(`/api/sessions/${s.id}/mp3`, undefined, { raw: true, timeoutMs: 120_000 }));
        await post(ctx.place, `🎵 **${s.title}** (${secs(s.seconds)})`, file);
        return `Posted "${s.title}".`;
      }
      case 'stop_making': {
        const s = a.song ? await songNamed(a.song) : null;
        const ids = s ? [s.id] : state.making.map((j) => j.id);
        if (!ids.length) return 'No song is being made.';
        for (const id of ids) await api(`/api/sessions/${id}/stop`, {}).catch(() => {});
        return `Stopped making ${ids.length} song${ids.length > 1 ? 's' : ''}; what was written is kept.`;
      }
      case 'service': {
        if (a.state === 'stop') { stopMusic(); return (await shutdown('asked')) ? 'Stopped the music service; the card is free.' : 'The music service wasn\'t running.'; }
        if (a.state === 'start') {
          if ((await readiness()) === 'ready') { touch(); return 'The music service is up and ready.'; }
          // Loading takes a minute or more: done in the background so the reply isn't held, posted here when ready.
          ensure().then(
            () => hooks.post({ place: ctx.place, content: '🎵 The music model is loaded and ready.' }),
            (err) => { log('error', { where: 'music start', message: err.message }); return hooks.post({ place: ctx.place, content: `🎵 The music model didn't start: ${err.message}` }); },
          ).catch(() => {});
          return 'Loading the music model now in the background (about a minute and a half; longer on its very first start). A note is posted in the channel when it is ready. Tell ' + OWNER + ' it is loading; don\'t wait for it and don\'t call start again.';
        }
        const r = await readiness();
        if (r !== 'ready') return `The music service is ${r}.`;
        const info = await api('/api/info');
        return `The music service is ready: language model ${info.lm_backend} ${info.flash_precision}, audio ${info.audio_backend} on ${info.audio_device}; ${info.busy ? 'making a song now' : 'idle'}${info.queued?.length ? `, ${info.queued.length} waiting` : ''}. It stops by itself after ${IDLE_MS / 60_000} minutes with nothing made or played.`;
      }
      default: return 'Error: unknown action.';
    }
  } catch (err) {
    return `Error: ${err.message}`;
  }
}

const Sx = (description) => ({ type: 'string', description });
export const MUSIC_TOOL = {
  type: 'function',
  function: {
    name: 'music',
    description: 'Your music: songs made on this PC by the music model (ACE Music, whole songs with singing in 30 languages or instrumental, up to 10 minutes), played in the voice call, kept in a library with playlists. Requests come from ' + OWNER + '. '
      + 'make: a new song (caption: what it sounds like, as a list of genre, mood, instruments, voice, tempo, e.g. "dark synthwave, driving bass, breathy female vocal, 100 BPM"; lyrics: the words, which you write yourself when they want singing, with section tags [Verse] [Chorus] [Bridge] [Outro] on their own lines; leave lyrics out or instrumental: true for no singing; duration in seconds (leave out to let the model decide); title; playlist: put it in this playlist when done (made if missing); count: up to 4 takes at once; play: false to not play it in the call). It runs in the background: in a call it starts playing while still being written; when done it is posted in the channel as an mp3. '
      + 'making: songs being made now. songs: the library (find: words; sort newest, oldest or liked). '
      + 'play: into the voice call (song: words of its title or its id; or playlist; or liked: true; shuffle; next: true to put it next; now: true to play it right away). The music keeps playing while you talk: your voice goes over it. queue, skip, stop (stop the music, the radio and the queue), pause, resume, shuffle (the queue), clear_queue, volume (0 to 150, percent; heard at once; 5 to 10 is quiet background music under the talk). '
      + 'radio: the library played nonstop in the background, shuffled, round and round, until stop (playlist: just that playlist; volume: set it at the same time, e.g. 8; now: true to start right away instead of after the song playing). Songs made while it\'s on join it as they finish. '
      + 'generate: make songs for the library nonstop in the background, one after another (styles: the genres/moods/kinds of song ' + OWNER + ' wants, taken in turn; count: how many, left out for until stopped; instrumental: true for no singing; playlist: put each in it; duration). Each song gets its own title, caption and lyrics written for it; each is kept and a line is posted when done. Given again while running, it changes the styles. generating: how it\'s going. stop_generating: stop after the song being made. '
      + 'playlists: every playlist. playlist: one playlist\'s songs. playlist_create (playlist: its name; songs: songs to put in it), playlist_add, playlist_remove (playlist, songs or song), playlist_rename (playlist, name), playlist_delete (the songs stay). '
      + 'rate (song; rating like, dislike or none), rename (song, name), post (song: posts its mp3 here), stop_making (song, or all being made). service: the music model\'s state (state start or stop to load it or free the card; it stops by itself when idle).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['make', 'making', 'songs', 'play', 'queue', 'skip', 'stop', 'pause', 'resume', 'shuffle', 'clear_queue', 'volume', 'radio', 'generate', 'generating', 'stop_generating', 'playlists', 'playlist', 'playlist_create', 'playlist_add', 'playlist_remove', 'playlist_rename', 'playlist_delete', 'rate', 'rename', 'post', 'stop_making', 'service'] },
        caption: Sx('make: what the song sounds like'),
        lyrics: Sx('make: the words with [Verse]/[Chorus] tags; empty or left out for an instrumental'),
        instrumental: { type: 'boolean', description: 'make: no singing' },
        duration: { type: 'number', description: 'make: length in seconds, up to 600' },
        title: Sx('make: the song\'s title'),
        count: { type: 'number', description: 'make: how many takes, 1 to 4; generate: how many songs (left out: until stopped)' },
        seed: { type: 'number', description: 'make: a seed to repeat a take' },
        play: { type: 'boolean', description: 'make: play it in the call (default: yes when in a call)' },
        song: Sx('play/rate/rename/post/stop_making/playlist_add/playlist_remove: words of a song\'s title or description, or its id'),
        songs: { type: 'array', items: { type: 'string' }, description: 'playlist_create/add/remove: several songs, each words or an id' },
        playlist: Sx('the playlist\'s name (make/generate: the playlist to put new songs in; radio: play just this one)'),
        styles: { type: 'array', items: { type: 'string' }, description: 'generate: the styles to make songs in, e.g. ["chill lo-fi hip hop", "dark synthwave", "acoustic folk ballad"]' },
        quiet: { type: 'boolean', description: 'radio: don\'t post "Now playing" for every song (default true)' },
        liked: { type: 'boolean', description: 'play: every liked song' },
        shuffle: { type: 'boolean', description: 'play: in random order' },
        next: { type: 'boolean', description: 'play: put it next in the queue' },
        now: { type: 'boolean', description: 'play/radio: right away, skipping the one playing' },
        find: Sx('songs: words to search for'),
        sort: { type: 'string', enum: ['newest', 'oldest', 'liked'] },
        n: { type: 'number', description: 'songs: how many (default 15)' },
        volume: { type: 'number', description: 'volume/radio: percent, 0 to 150' },
        rating: { type: 'string', enum: ['like', 'dislike', 'none'] },
        name: Sx('rename/playlist_rename: the new name'),
        state: { type: 'string', enum: ['status', 'start', 'stop'], description: 'service' },
      },
      required: ['action'],
    },
  },
};

export const _test = { pcm, songNamed, writeSong, radioPool };
