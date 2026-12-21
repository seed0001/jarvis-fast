import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { ROOT, config } from '../config.js';
import { log } from '../log.js';

// The backup ear (2026-12-01): Whisper on this PC, for when Groq can't take a line (every Groq Whisper model rate
// limited, or Groq down). The same as the workshop's local Whisper (its src/voice/whisper.js), kept in this folder:
// the model is in ./models and runs offline, on the GPU through DirectML when it can, otherwise on the CPU.
// It runs on its own thread (whisper-worker.js): on the main thread each line froze the voice for ~170 ms, and with
// Groq rate limited every line in the room went through it, so the speech kept cutting out (2026-12-14).

let worker = null;
let nextId = 0;
const waiting = new Map(); // id -> { resolve, reject }
let queue = Promise.resolve();
// 'cpu' while the screen planner holds the graphics card (yieldCard): found 2026-12-16, Whisper on the card (2.4 GB)
// next to the planner (10.4 GB) overfilled the 16 GB card, and the planner read 3x slower (~240 tokens/s, not ~700),
// so every look-and-click round of a screen task took ~13 s.
let override = null;

function thread() {
  if (worker) return worker;
  worker = new Worker(new URL('./whisper-worker.js', import.meta.url), {
    workerData: { cacheDir: path.join(ROOT, 'models'), model: config.whisper.model, device: override ?? config.whisper.device, language: config.language },
  });
  worker.unref(); // idle, it never keeps the bot alive on its own (ask() holds it while a line is out)
  worker.on('message', (m) => {
    if (m.type === 'log') return log(m.kind, m.kind === 'error' ? { where: 'local whisper', message: m.message } : { message: m.message });
    const job = waiting.get(m.id);
    if (!job) return;
    waiting.delete(m.id);
    if (!waiting.size) worker?.unref();
    if (m.error) job.reject(new Error(m.error)); else job.resolve(m.text);
  });
  const down = (why) => {
    log('error', { where: 'local whisper', message: `its thread stopped: ${why}` });
    for (const job of waiting.values()) job.reject(new Error(`local Whisper's thread stopped: ${why}`));
    waiting.clear();
    worker = null; // the next line starts a new one
  };
  worker.on('error', (err) => down(err.message));
  worker.on('exit', (code) => { if (worker) down(`exit ${code}`); });
  return worker;
}

function ask(pcm) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    // The line's bytes are copied over (a Buffer may share its memory with others, so it isn't handed off).
    const w = thread();
    w.ref();
    w.postMessage({ id, pcm: pcm ? new Uint8Array(pcm) : null });
  });
}

// Loads the model on its thread (at start, so the first line it takes isn't held up by the load).
export function loadWhisper() { return ask(null); }

/** on: the screen planner is loading, so Whisper leaves the graphics card and hears on the CPU; off: the planner is
 *  gone, so it goes back to its own device. Done between lines (in the queue), so no line is lost; resolves once the
 *  old one is gone (its memory freed). The new one loads at once if one was loaded before. */
export function yieldCard(on) {
  const want = on ? 'cpu' : null;
  if (want === override) return queue;
  override = want;
  const job = queue.then(async () => {
    const w = worker;
    if (!w) return;
    worker = null; // so its exit isn't taken for a crash
    await w.terminate().catch(() => {});
    log('hearing', { message: `local Whisper moved to ${override ?? config.whisper.device}${on ? ' while the screen planner has the graphics card' : ''}` });
    ask(null).catch(() => {}); // load it again on its new device, ahead of the next line
  });
  queue = job.catch(() => {});
  return job;
}

// 48 kHz mono 16-bit PCM -> the raw transcript. One at a time, so overlapping speakers don't fight over the GPU.
// The owner's lines go ahead of the room's, and a room line that has waited ROOM_STALE_MS is dropped (resolves ''):
// found 2026-12-20, with Groq rate limited the whole call and Whisper moved to the CPU while the screen planner held the
// card, the lines queued up one behind another and were heard 3 to 15 s late; Travis's "Okay, just stop" reached the
// assistant 8 s after he said it. Each line still takes its turn on the thread, so yieldCard still goes between lines.
const ROOM_STALE_MS = 12_000;
const lines = []; // { pcm, owner, at, resolve, reject }
let draining = false, dropped = 0;
export function transcribeLocal(pcm48k, { owner = false } = {}) {
  return new Promise((resolve, reject) => {
    const item = { pcm: pcm48k, owner, at: Date.now(), resolve, reject };
    const firstRoom = owner ? lines.findIndex((l) => !l.owner) : -1;
    if (firstRoom >= 0) lines.splice(firstRoom, 0, item); else lines.push(item);
    drain();
  });
}
function drain() {
  if (draining || !lines.length) return;
  draining = true;
  const job = queue.then(async () => {
    let it = lines.shift();
    while (it && !it.owner && Date.now() - it.at > ROOM_STALE_MS) {
      it.resolve('');
      if (++dropped % 5 === 1) log('hearing', { message: `local Whisper is behind: dropped a room line that waited over ${ROOM_STALE_MS / 1000} s (${dropped} so far)` });
      it = lines.shift();
    }
    if (!it) return;
    try { it.resolve(await ask(it.pcm)); } catch (err) { it.reject(err); }
  });
  queue = job.catch(() => {});
  queue.then(() => { draining = false; drain(); });
}
