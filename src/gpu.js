// This PC's graphics card, and who has it (the RTX 3060 Ti build).
//
// Tuned for: Intel Core i5-12400F (6 cores / 12 threads, no integrated graphics), 16 GB of RAM and an NVIDIA GeForce
// RTX 3060 Ti with 8 GB. Upstream was written on a 16 GB Radeon RX 9070 XT, where the screen planner, the vision model
// and Whisper all sat on the card together. On 8 GB only one big local model fits at a time, so here the big ones take
// turns: the screen planner, the screen vision model and the music service each claim the card, and claiming it
// stops whichever of the others holds it. Whatever holds the card, local Whisper hears on the processor and Ollama's
// embeddings run on the processor, so neither squeezes the model that is working.
//
// Every number here can be changed in .env without touching code (docs/CONFIGURATION.md, "This PC's profile").
import { config } from './config.js';
import { log } from './log.js';
import { yieldCard } from './voice/whisper-local.js';

const num = (v, d) => (Number(v) > 0 ? Number(v) : d);

export const CARD = {
  name: process.env.GPU_NAME || 'NVIDIA GeForce RTX 3060 Ti',
  vramGiB: num(process.env.GPU_VRAM_GIB, 8),
};
// One big model on the card at a time. On by itself under 12 GB; GPU_EXCLUSIVE=false turns it off on a bigger card.
export const EXCLUSIVE = process.env.GPU_EXCLUSIVE ? !/^(0|false|off|no)$/i.test(process.env.GPU_EXCLUSIVE) : CARD.vramGiB < 12;
// The i5-12400F has 6 real cores: CPU-side threads for llama.cpp are set to those, not to the 12 logical ones (the
// second thread on a core adds nothing to matrix maths and makes the cores fight over cache).
export const CPU_THREADS = num(process.env.CPU_THREADS, 6);

const holders = new Map(); // name -> { stop, busy }
export const cardHolder = () => [...holders.keys()][0] ?? null;
export const cardHeld = () => holders.size > 0;

/** Takes the card for `name` (screen planner, vision, music). On an exclusive card whatever else holds it is stopped
 *  first, unless it says it is busy (a song still being made), which refuses the claim with a plain reason.
 *  stop: frees the card (it may call releaseCard itself). busy: optional, true while stopping it would lose work. */
export async function claimCard(name, { stop, busy = () => false } = {}) {
  if (holders.has(name)) { holders.set(name, { stop, busy }); return; }
  if (EXCLUSIVE) {
    for (const [other, h] of holders) {
      if (await h.busy()) throw new Error(`the graphics card is in use by ${other} and it's in the middle of something; try again when it's done (or stop it first)`);
    }
    for (const [other, h] of [...holders]) {
      holders.delete(other); // gone before stop() runs, so its own releaseCard doesn't hand the card back to Whisper
      log('gpu', { message: `${other} stopped: ${name} needs the ${CARD.vramGiB} GB card` });
      try { await h.stop(); } catch (e) { log('error', { where: `gpu: stopping ${other}`, message: e.message }); }
    }
  }
  holders.set(name, { stop, busy });
  unloadEmbedder();
  await yieldCard(true).catch((e) => log('error', { where: 'whisper off the card', message: e.message }));
}

/** `name` let the card go. When nothing holds it, Whisper goes back to it. */
export function releaseCard(name) {
  if (!holders.delete(name)) return;
  if (!holders.size) yieldCard(false).catch(() => {});
}

// Ollama keeps bge-m3 on the card for 5 minutes after each search (~0.7 GB). It is sent off the card as soon as a big
// model claims it; recall.js runs its searches on the processor until the card is free again (embedOptions below).
function unloadEmbedder() {
  fetch(`${config.ollama.host}/api/embed`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ model: config.ollama.embedModel, input: [], keep_alive: 0 }),
  }).catch(() => {});
}

/** Extra Ollama options for an embedding: on the processor while a big model has the card. bge-m3 on the 12400F
 *  embeds a line in well under a second, so memory search stays usable meanwhile. */
export const embedOptions = () => (cardHeld() ? { options: { num_gpu: 0 }, keep_alive: '1m' } : {});
