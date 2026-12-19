// The planner, on llama.cpp's Vulkan build, on the RX 9070 XT (Vulkan0). The engine stays loaded between tasks;
// stop() frees the card.
//
// mage (the default since 2026-12-16): Microsoft's Mage-VL-Cowork, 4.7B, Apache 2.0 (huggingface.co/microsoft/
//   Mage-VL-Cowork; GGUF from ggml-org/Mage-VL-Cowork-GGUF, Q8_0 4.7 GB + its vision file 0.35 GB). Built for hybrid
//   computer use: each turn it picks working the screen or a shell command; 66.0% on OSWorld-Verified (Microsoft's own
//   figure), ahead of 27B models at desktop control. All of it sits on the card, nothing in RAM: loads in ~3 s, a
//   round on a 1920-wide window picture ~2.7-3.5 s (measured on the live YouTube window). It is driven in its own
//   format by mage-agent.js (pictures in, computer_use / bash tool calls out), through complete() below.
// qwen4: Qwen4-35B-A3B Q4_K_M, the planner Skydive's build came with, driven by agent.js (element lists in, JSON
//   out). Its file is 36 GB: 11.7 GB on the card and 24 GB in RAM (20 layers of experts), and with RAM full the PC
//   paged and each round took 9-13 s, 45 s cold (measured 2026-12-16). Kept on disk; SCREEN_PLANNER=qwen4 puts it back.
import { spawn } from 'node:child_process';
import { openSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ENGINE, MODELS, LOGS } from './paths.js';
import * as modelsUp from '../models-up.js';
const PLANNERS = {
  // A 1920x1080 picture is ~2,000 tokens and the vision encoder takes a picture in one batch, so the batches are
  // 4096; three pictures in a round (Mage's working memory) plus text fit in 24k of context.
  mage: { model: path.join(MODELS, 'mage', 'Mage-VL-Cowork-Q8_0.gguf'),
    args: ['--mmproj', path.join(MODELS, 'mage', 'mmproj-Mage-VL-Cowork-Q8_0.gguf'), '--reasoning-format', 'none', '-t', '8', '-ub', '4096', '-b', '4096', '-c', '24576'] },
  qwen4: { model: path.join(MODELS, 'qwen4', 'Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf'), args: ['-ncmoe', '20', '-t', '8', '-ub', '1024', '-b', '1024', '-c', '16384'], env: { GGML_OP_OFFLOAD_MIN_BATCH: '512' } },
};
export const PLANNER = PLANNERS[process.env.SCREEN_PLANNER] ? process.env.SCREEN_PLANNER : 'mage';
const { model: MODEL, args: MODEL_ARGS, env: MODEL_ENV = {} } = PLANNERS[PLANNER];
const PID = path.join(LOGS, 'planner.pid');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Port 4807 (Skydive's own app uses 4797), so the two never take over each other's engine.
export class Planner {
  constructor({ port = 4807 } = {}) { this.port = port; this.url = `http://127.0.0.1:${port}`; this.proc = null; }

  async #healthy() { try { return (await fetch(`${this.url}/health`)).ok; } catch { return false; } }

  /** Starts the engine, or uses one already listening on the port. Resolves with seconds taken.
   *  An engine left running by a run that was killed hard (so it never got to stop it) is ours by its process id in
   *  logs/planner.pid: it is taken over and stopped by this run's stop(). */
  async start() {
    const t0 = Date.now();
    if (await this.#healthy()) {
      try { this.adoptedPid = Number(readFileSync(PID, 'utf8')) || null; } catch { this.adoptedPid = null; }
      // Taken over only when it runs this planner's model; one left running on another model is stopped first.
      const running = await fetch(`${this.url}/props`).then((r) => r.json()).then((j) => String(j.model_path ?? '')).catch(() => '');
      if (path.basename(running) === path.basename(MODEL)) return 0;
      this.stop();
      for (let i = 0; i < 50 && await this.#healthy(); i++) await sleep(200);
    }
    mkdirSync(LOGS, { recursive: true });
    const log = openSync(path.join(LOGS, 'planner-engine.log'), 'w');
    const args = ['-m', MODEL, '--host', '127.0.0.1', '--port', String(this.port), '-dev', 'Vulkan0', '-ngl', '99', '-fit', 'off',
      ...MODEL_ARGS, '-np', '1', '--jinja', '--prio', '1'];
    this.proc = spawn(path.join(ENGINE, 'llama-server.exe'), args, { cwd: ENGINE, windowsHide: true,
      stdio: ['ignore', log, log], env: { ...process.env, ...MODEL_ENV } });
    writeFileSync(PID, String(this.proc.pid));
    modelsUp.program('planner', this.proc.pid);
    for (;;) {
      if (this.proc.exitCode !== null) throw new Error('planner engine exited while loading (the card may be full), see data/screen/logs/planner-engine.log');
      if (await this.#healthy()) return (Date.now() - t0) / 1000;
      if (Date.now() - t0 > 600_000) throw new Error('planner engine did not load in 10 minutes');
      await sleep(500);
    }
  }

  stop() {
    if (this.proc && this.proc.exitCode === null) this.proc.kill();
    else if (this.adoptedPid) { try { process.kill(this.adoptedPid); } catch { /* already gone */ } }
    this.proc = null; this.adoptedPid = null;
    try { unlinkSync(PID); } catch { /* none */ }
  }

  /** One chat call. Returns { text, json, ms, prompt_tokens, out_tokens }. json is the parsed reply (it is asked for JSON). */
  async ask(messages, { maxTokens = 600, signal } = {}) {
    const t0 = Date.now();
    const r = await fetch(`${this.url}/v1/chat/completions`, { method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages, max_tokens: maxTokens, temperature: 0, cache_prompt: true,
        response_format: { type: 'json_object' }, chat_template_kwargs: { enable_thinking: false } }) });
    const j = await r.json();
    if (j.error) throw new Error(`planner: ${j.error.message ?? JSON.stringify(j.error)}`);
    const text = j.choices?.[0]?.message?.content ?? '';
    let json = null; try { json = JSON.parse(text); } catch { try { json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch {} }
    const t = j.timings ?? {};
    return { text, json, ms: Date.now() - t0, prompt_tokens: t.prompt_n, cached_tokens: t.cache_n, out_tokens: t.predicted_n };
  }

  /** One chat call answered as plain text, in the model's own format (Mage: <think>, Action:, <tool_call>).
   *  Messages may carry pictures ({type:'image_url'} parts). Returns { text, ms, prompt_tokens, cached_tokens, out_tokens }. */
  async complete(messages, { maxTokens = 1024, signal } = {}) {
    const t0 = Date.now();
    const r = await fetch(`${this.url}/v1/chat/completions`, { method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages, max_tokens: maxTokens, temperature: 0, cache_prompt: true }) });
    const j = await r.json();
    if (j.error) throw new Error(`planner: ${j.error.message ?? JSON.stringify(j.error)}`);
    const t = j.timings ?? {};
    return { text: String(j.choices?.[0]?.message?.content ?? ''), ms: Date.now() - t0, prompt_tokens: t.prompt_n, cached_tokens: t.cache_n, out_tokens: t.predicted_n };
  }
}
