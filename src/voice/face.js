import prism from 'prism-media';
import OpusScript from 'opusscript';
import { config } from '../config.js';
import { log } from '../log.js';

// The face (Travis, 2026-12-04: "connect fast Jarvis to the J animated model"). The face is Jay, drawn frame by frame by
// the avatar project's server (C:\Bots\avatar, chat/server.py, its page /stream). Jarvis stays their own brain, hearing
// and voice; that server only draws. While someone has the face page open, each sentence spoken in a call is sent
// there as sound; it lays the mouth shapes over the face and answers with the moment they start, and the call starts
// the sentence's sound at that moment (call.js), so mouth and voice begin together.
// The face server not running, or nobody looking at the page: the assistant speaks exactly as before, nothing held back.
// FACE_URL in .env (blank turns it off).

const URL_ = config.face.url;
const RATE = 48000;
const STATE_MS = 2000;        // how long "is anyone looking" is believed
const DOWN_MS = 15_000;       // after the server didn't answer, it isn't asked again for this long
const GAP_MS = 120;           // a breath between one sentence's mouth and the next
export const VOICE_EARLY_MS = 120;  // Discord takes about this long to carry the voice to the listener

let state = { at: 0, on: false, wait: STATE_MS };

// Is the face being looked at right now?
export async function watching() {
  if (!URL_) return false;
  if (Date.now() - state.at < state.wait) return state.on;
  const was = state.on;
  try {
    const res = await fetch(`${URL_}/face`, { signal: AbortSignal.timeout(700) });
    const d = await res.json();
    state = { at: Date.now(), on: res.ok && d.pages > 0, wait: STATE_MS };
  } catch { state = { at: Date.now(), on: false, wait: DOWN_MS }; }
  if (state.on !== was) log('face', { message: state.on ? 'the face is being watched: sentences wait for their mouth' : 'nobody is watching the face: speaking straight' });
  return state.on;
}

// One spoken sentence (the whole clip, Ogg Opus or WebM Opus) onto the face, not before `after` (ms, the sentence
// before it ending). Returns { at, end } (ms: when its mouth starts and ends), or null when it isn't being drawn.
export async function lay(clip, type, after = 0) {
  if (!URL_) return null;
  const wav = await toWav(clip, type);
  const res = await fetch(`${URL_}/face/say?after=${Math.round(after ? after + GAP_MS : 0)}`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav, signal: AbortSignal.timeout(20_000) });
  const d = await res.json();
  if (!res.ok) throw new Error(d.error || `the face server answered ${res.status}`);
  if (!d.watching) { state = { at: Date.now(), on: false, wait: STATE_MS }; return null; }
  return { at: d.at, end: d.end };
}

// The assistant was cut off: the mouth eases shut and nothing waiting is said.
export function hush() {
  if (!URL_ || !state.on) return;
  fetch(`${URL_}/face/stop`, { method: 'POST', signal: AbortSignal.timeout(2000) }).catch(() => {});
}

// The clip's Opus packets decoded to a 48 kHz mono 16-bit wav (what the face's lip reader takes).
function toWav(clip, type) {
  return new Promise((resolve, reject) => {
    const demux = type === 'webm' ? new prism.opus.WebmDemuxer() : new prism.opus.OggDemuxer();
    const decoder = new OpusScript(RATE, 2, OpusScript.Application.AUDIO);
    const parts = [];
    const done = (err) => { try { decoder.delete(); } catch {} if (err) reject(err); else resolve(wavOf(Buffer.concat(parts))); };
    demux.on('data', (packet) => {
      let stereo;
      try { stereo = Buffer.from(decoder.decode(packet)); } catch { return; }
      const mono = Buffer.alloc(stereo.length / 2);
      for (let i = 0, o = 0; i + 3 < stereo.length; i += 4, o += 2) mono.writeInt16LE((stereo.readInt16LE(i) + stereo.readInt16LE(i + 2)) >> 1, o);
      parts.push(mono);
    });
    demux.once('end', () => done());
    demux.once('error', done);
    demux.end(clip);
  });
}

function wavOf(pcm) {
  if (!pcm.length) throw new Error('the sentence decoded to no sound');
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export const _test = { toWav };
