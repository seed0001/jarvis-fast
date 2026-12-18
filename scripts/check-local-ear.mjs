// Local ear check: the same spoken lines through each local Whisper build, timed, with the names checked.
// Lines are spoken by Microsoft neural voices (free), decoded to the call's 48 kHz mono 16-bit PCM, and also played
// with room noise mixed in. Run: node scripts/check-local-ear.mjs [model ...]
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pipeline, env } from '@huggingface/transformers';
import { ROOT } from '../src/config.js';
import { modelOptions } from '../src/voice/whisper-worker-options.js';
import { clean } from '../src/voice/hearing.js';
import { fixNames } from '../src/voice/names.js';

const require = createRequire(import.meta.url);
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
env.cacheDir = path.join(ROOT, 'models');
env.allowRemoteModels = false;

const LINES = [
  { say: 'Jarvis, turn the volume down to five percent.', want: ['jarvis', 'volume', 'five|5'] },
  { say: 'Hey Jarvis, what is Pritrix working on today?', want: ['jarvis', 'pritrix'] },
  { say: 'Alright Jarvis, post the repo link in projects in progress.', want: ['jarvis', 'repo', 'projects'] },
  { say: 'Okay Jarvis, ask Eski about the website profile page.', want: ['jarvis', 'eski', 'website'] },
  { say: 'Jarvis, Synfinite and Draco are joining the call later.', want: ['jarvis', 'synfinite', 'draco'] },
  { say: 'Go ahead and give us a rundown on what the OpenAI version does, Jarvis.', want: ['jarvis', 'rundown', 'openai|open ai'] },
];
const VOICES = ['en-US-GuyNeural', 'en-US-AndrewNeural', 'en-US-BrianNeural'];
const MODELS = process.argv.slice(2).length ? process.argv.slice(2) : ['Xenova/whisper-base.en', 'onnx-community/whisper-large-v3-turbo'];

async function tts(text, voice) {
  for (let i = 1; ; i++) {
    try { return await ttsOnce(text, voice); }
    catch (err) { if (i >= 4) throw err; console.log(`  (${voice}: ${err.message.slice(0, 60)}; again)`); await new Promise((r) => setTimeout(r, 800 * i)); }
  }
}

async function ttsOnce(text, voice) {
  const t = new MsEdgeTTS();
  await t.setMetadata(voice, OUTPUT_FORMAT.WEBM_24KHZ_16BIT_MONO_OPUS);
  const { audioStream } = t.toStream(text);
  const parts = [];
  for await (const c of audioStream) parts.push(c);
  const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ac', '1', '-ar', '48000', 'pipe:1'], { input: Buffer.concat(parts), maxBuffer: 1 << 28 });
  if (r.status) throw new Error(String(r.stderr));
  return r.stdout;
}

// Room noise: steady hiss plus a low hum, about -26 dB under the speech.
function noisy(pcm) {
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length / 2; i++) {
    const n = (Math.random() * 2 - 1) * 1400 + Math.sin(i / 48000 * 2 * Math.PI * 120) * 900;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i * 2) + n))), i * 2);
  }
  return out;
}

function toFloat16k(pcm) {
  const samples = Math.floor(pcm.length / 6);
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) { const o = i * 6; out[i] = (pcm.readInt16LE(o) + pcm.readInt16LE(o + 2) + pcm.readInt16LE(o + 4)) / (3 * 32768); }
  return out;
}

const clips = [];
for (const line of LINES) for (const voice of VOICES) {
  const pcm = await tts(line.say, voice);
  clips.push({ ...line, voice, kind: 'clean', pcm }, { ...line, voice, kind: 'noisy', pcm: noisy(pcm) });
}
console.log(`${clips.length} clips ready (${LINES.length} lines x ${VOICES.length} voices x clean/noisy)\n`);

for (const model of MODELS) {
  const t0 = Date.now();
  const asr = await pipeline('automatic-speech-recognition', model, { device: 'dml', ...modelOptions(model, 'dml', env.cacheDir) });
  console.log(`== ${model}: loaded on dml in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await asr(toFloat16k(clips[0].pcm), model.endsWith('.en') ? {} : { language: 'en', task: 'transcribe' }); // warm-up
  let wordsOk = 0, wordsAll = 0, jarvisOk = 0, ms = [];
  for (const c of clips) {
    const s = Date.now();
    const raw = (await asr(toFloat16k(c.pcm), model.endsWith('.en') ? {} : { language: 'en', task: 'transcribe' })).text;
    ms.push(Date.now() - s);
    const text = fixNames(clean(raw)); // what the assistant actually reads: hearing.js's clean-up and name fixes
    const low = String(text).toLowerCase();
    const hits = c.want.map((w) => new RegExp(`\\b(${w})\\b`).test(low));
    wordsOk += hits.filter(Boolean).length; wordsAll += hits.length;
    if (hits[0]) jarvisOk++;
    if (hits.includes(false)) console.log(`  miss [${c.voice.slice(6, -6)} ${c.kind}] "${String(text).trim()}"`);
  }
  ms.sort((a, b) => a - b);
  console.log(`  "Jarvis" heard: ${jarvisOk}/${clips.length}   key words: ${wordsOk}/${wordsAll}   per line: median ${ms[ms.length >> 1]} ms, worst ${ms.at(-1)} ms\n`);
  await asr.dispose?.();
}
