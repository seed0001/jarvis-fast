import { parentPort, workerData } from 'node:worker_threads';
import { pipeline, env } from '@huggingface/transformers';
import { modelOptions } from './whisper-worker-options.js';

// Local Whisper's own thread (whisper-local.js starts it). A line heard here froze the bot's main thread for ~170 ms
// (measured 2026-12-14), and the main thread is what sends his voice to Discord every 20 ms: each line heard locally
// cut his speech out. On this thread it can take as long as it likes and his voice never skips.
const { cacheDir, model, device, language } = workerData;
env.cacheDir = cacheDir;
env.allowRemoteModels = false; // only the model in ./models; never a download in the middle of a call

let loading = null;
function load() {
  loading ??= (async () => {
    const started = Date.now();
    const devices = device === 'auto' ? ['dml', 'cpu'] : [device];
    const failed = [];
    for (const d of devices) {
      try {
        const asr = await pipeline('automatic-speech-recognition', model, { device: d, ...modelOptions(model, d, cacheDir) });
        parentPort.postMessage({ type: 'log', kind: 'hearing', message: `local Whisper ${model} ready on ${d} in ${((Date.now() - started) / 1000).toFixed(1)}s` });
        return asr;
      } catch (err) { failed.push(`${d}: ${err.message}`); parentPort.postMessage({ type: 'log', kind: 'error', message: `${d}: ${err.message}` }); }
    }
    loading = null; // the next line tries again
    throw new Error(`local Whisper couldn't load: ${failed.at(-1)}`);
  })();
  return loading;
}

// One job at a time (the main thread queues them), so overlapping speakers don't fight over the GPU.
parentPort.on('message', async ({ id, pcm }) => {
  try {
    const asr = await load();
    if (!pcm) return parentPort.postMessage({ id, text: '' }); // a load request
    const options = model.endsWith('.en') ? {} : { language, task: 'transcribe' };
    const { text } = await asr(toFloat16k(Buffer.from(pcm)), options);
    parentPort.postMessage({ id, text: text ?? '' });
  } catch (err) { parentPort.postMessage({ id, error: err.message }); }
});

// 48 kHz int16 -> 16 kHz float32, averaging each group of 3 samples.
function toFloat16k(pcm) {
  const samples = Math.floor(pcm.length / 6);
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const o = i * 6;
    out[i] = (pcm.readInt16LE(o) + pcm.readInt16LE(o + 2) + pcm.readInt16LE(o + 4)) / (3 * 32768);
  }
  return out;
}
