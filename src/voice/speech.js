import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import { config } from '../config.js';
import { log } from '../log.js';
import { voiceId as currentVoice } from '../self.js';

// Text to speech for the call, one sentence at a time. edge:<name> is a Microsoft neural voice (Jarvis's Ryan), streamed
// as WebM Opus that the call plays as it arrives. A 32-character id is a Fish Audio voice, streamed as Ogg Opus; when
// Fish fails before any sound, the line goes to the fallback neural voice instead.
// Returns { body, type: 'webm' | 'ogg', whole: Promise<Buffer>, cancel }. type and body are known once `ready` settles.

const require = createRequire(import.meta.url);

function edge(text, name) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
  const body = new PassThrough();
  body.on('error', () => {});
  const parts = [];
  const whole = (async () => {
    const tts = new MsEdgeTTS();
    await tts.setMetadata(name, OUTPUT_FORMAT.WEBM_24KHZ_16BIT_MONO_OPUS);
    const { audioStream } = tts.toStream(String(text));
    for await (const chunk of audioStream) { parts.push(chunk); if (!body.destroyed) body.write(chunk); }
    if (!body.destroyed) body.end();
    const clip = Buffer.concat(parts);
    if (!clip.length) throw new Error(`the neural voice ${name} sent no sound`);
    return clip;
  })();
  whole.catch((err) => body.destroy(err));
  return { body, type: 'webm', whole, ready: Promise.resolve(), cancel: () => body.destroy() };
}

function fish(text, voiceId) {
  const ctrl = new AbortController();
  const out = { body: null, type: 'ogg', cancelled: false, cancel: () => { out.cancelled = true; ctrl.abort(); out.body?.destroy?.(); } };
  let settle;
  out.ready = new Promise((r) => { settle = r; });
  out.whole = (async () => {
    const quiet = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch('https://api.fish.audio/v1/tts', {
        method: 'POST', signal: ctrl.signal,
        headers: { Authorization: `Bearer ${config.fish.apiKey}`, model: config.fish.model, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, format: 'opus', latency: 'balanced', reference_id: voiceId }),
      });
      if (!res.ok) throw new Error(`Fish Audio answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
      const body = new PassThrough();
      body.on('error', () => {});
      out.body = body;
      settle();
      const parts = [];
      for await (const chunk of res.body) { clearTimeout(quiet); const b = Buffer.from(chunk); parts.push(b); if (!body.destroyed) body.write(b); }
      if (!body.destroyed) body.end();
      return Buffer.concat(parts);
    } catch (err) {
      clearTimeout(quiet);
      if (out.body || out.cancelled) throw err;
      // Nothing played yet: the neural voice takes the line.
      log('tts-fallback', { message: `Fish failed (${err.message}); spoken in ${config.fallbackVoiceId}` });
      const e = edge(text, config.fallbackVoiceId.slice(5));
      out.body = e.body; out.type = 'webm';
      settle();
      return e.whole;
    } finally { clearTimeout(quiet); }
  })();
  out.whole.catch(() => {});
  return out;
}

// The voice is read for every sentence (self.js: config/voice.json), so a change is heard at once.
export function speak(text, voiceId = currentVoice()) {
  if (String(voiceId).startsWith('edge:')) return edge(text, voiceId.slice(5));
  if (!config.fish.apiKey) return edge(text, config.fallbackVoiceId.slice(5));
  return fish(text, voiceId);
}

// Markdown and code never get spoken: what's said is the words.
export function speakable(text) {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*|__|[*_#>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
