import { config } from '../config.js';
import { log } from '../log.js';
import { transcribeLocal } from './whisper-local.js';
import { fixNames } from './names.js';
import { note } from '../analytics.js';

// Speech to text on Groq's Whisper, as the workshop Jarvis hears: its model first, then the other Groq Whisper models
// when one is rate limited. When none of them can take the line (all rate limited, or Groq failing), Whisper on this
// PC hears it (whisper-local.js), so the assistant never goes deaf. 48 kHz mono 16-bit PCM in, text out.
const MODELS = () => [...new Set([config.groq.model, 'whisper-large-v3-turbo', 'whisper-large-v3'])];
const pausedUntil = new Map();
// No prompt goes to Whisper: a prompt naming Jarvis made it invent all-caps caption lines on noise and breath
// ("JARVIS IS TALKING TO JARVIS", "JARVIS LAUGHS") and stick "JARVIS," onto lines it was never said in.

// owner: the owner's line, heard first when the local ear has a queue (whisper-local.js).
export async function hear(pcm48k, { owner = false } = {}) {
  let why = config.hearing === 'local' ? 'set to hear on this PC' : config.groq.apiKey ? '' : 'GROQ_API_KEY is empty';
  if (!why) {
    const wav = toWav(downsample16k(pcm48k), 16000);
    for (const model of MODELS()) {
      if (Date.now() < (pausedUntil.get(model) ?? 0)) continue;
      const asked = Date.now();
      try { const text = fixNames(clean(await groq(wav, model))); note('stt', { engine: 'groq', model, ms: Date.now() - asked, seconds: pcm48k.length / 96000 }); return text; }
      catch (err) {
        note('stt', { engine: 'groq', failed: true });
        if (err.retryAfterMs) { pausedUntil.set(model, Date.now() + err.retryAfterMs); log('error', { where: 'hearing', message: `${model} rate limited; trying the next one` }); continue; }
        why = err.message;
        break;
      }
    }
    why ||= 'every Groq Whisper model is rate limited';
  }
  const started = Date.now();
  try {
    const raw = await transcribeLocal(pcm48k, { owner });
    if (!raw) return ''; // a room line dropped while the local ear was behind
    const text = fixNames(clean(raw));
    log('hearing', { message: `heard on this PC (${why})`, ms: Date.now() - started });
    note('stt', { engine: 'local', ms: Date.now() - started, seconds: pcm48k.length / 96000 });
    return text;
  } catch (err) { note('stt', { engine: 'local', failed: true }); throw new Error(`Groq couldn't (${why}) and neither could local Whisper (${err.message})`); }
}

// Loads the backup ear at start, so the first line it takes isn't held up by the load.
export { loadWhisper as warmBackup } from './whisper-local.js';

async function groq(wav, model) {
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
  form.append('model', model);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  form.append('language', config.language);
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${config.groq.apiKey}` }, body: form, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`Groq ${model} answered ${res.status}: ${body.slice(0, 200)}`);
    if (res.status === 429) {
      const m = body.match(/try again in (?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i);
      const fromText = m ? ((Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0)) * 1000 : 0;
      err.retryAfterMs = Math.max(Number(res.headers.get('retry-after')) * 1000 || 0, fromText, 60_000);
    }
    throw err;
  }
  return (await res.json()).text ?? '';
}

// Whisper's fillers on noise and silence are nothing said, and so is a line in all capitals: that is Whisper in
// caption mode on noise ("JARVIS LAUGHS"), never how it writes real speech.
const FILLER = /^(thank you|thanks for watching|thank you for watching|you|bye|okay|so|uh|um|hmm)[.!?]*$/i;
export function clean(text = '') {
  const t = String(text).replace(/\[[^\]]*\]|\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  if (!t || FILLER.test(t) || !/[a-z0-9]/i.test(t)) return '';
  const letters = t.replace(/[^a-z]/gi, '');
  if (letters.length >= 6 && letters === letters.toUpperCase()) return '';
  return t;
}

export function downsample16k(pcm) {
  const samples = Math.floor(pcm.length / 6);
  const out = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const o = i * 6;
    out.writeInt16LE(Math.round((pcm.readInt16LE(o) + pcm.readInt16LE(o + 2) + pcm.readInt16LE(o + 4)) / 3), i * 2);
  }
  return out;
}

export function toWav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
