// Vision fallback (step 5): UI-TARS-1.5-7B (Q4_K_M + its vision file) on llama.cpp (CUDA on this PC's RTX 3060 Ti).
// RTX 3060 Ti build: on the 8 GB card it can't sit beside the planner, so loading it takes the card (gpu.js) and
// the planner reloads by itself at its next call. It uses the 8-bit vision file (0.86 GB, not 1.35) when that is on
// disk, flash attention and an 8-bit KV cache: ~6 GB in all.
// Used only where Windows' element list has nothing to offer: canvases, games, pictures, remote desktops.
//
// The speed test (bench/RESULTS.md) measured it at 0.78 s a look and 3 of 3 targets within 8 px.
//
// Pictures: only the window in front is photographed (more detail per token than the whole wide screen), scaled so
// both sides are multiples of 28 and the picture is about 1,300 picture-tokens. Qwen2.5-VL (UI-TARS's base) works in
// 28-pixel tiles and answers points in the pixels of the picture it got, so with sides already on 28 there is no
// hidden resize and a point maps straight back to the screen. The model's maker asks for at least 1,024 picture-tokens
// for pointing (its engine warns about it), so small windows are scaled up to that.
import { spawn } from 'node:child_process';
import { existsSync, openSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ENGINE, MODELS, LOGS, DEVICE, LEAN_KV } from './paths.js';
import { CPU_THREADS, claimCard, releaseCard } from '../gpu.js';
const DIR = path.join(MODELS, 'ui-tars');
const MMPROJ = ['UI-TARS-1.5-7B.mmproj-Q8_0.gguf', 'UI-TARS-1.5-7B.mmproj-f16.gguf'].map((f) => path.join(DIR, f)).find((f) => existsSync(f))
  ?? path.join(DIR, 'UI-TARS-1.5-7B.mmproj-f16.gguf');
const PID = path.join(LOGS, 'vision.pid');
const SHOT = path.join(LOGS, 'vision-shot.png');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TOKENS = 1300, MIN_TOKENS = 1024, TILE = 28;

/** The picture size for a w×h region: sides in multiples of 28, about 1,300 tiles' worth, never under 1,024. */
export function shotSize(w, h) {
  const s = Math.sqrt((TOKENS * TILE * TILE) / (w * h));
  let W = Math.max(TILE, Math.round((w * s) / TILE) * TILE), H = Math.max(TILE, Math.round((h * s) / TILE) * TILE);
  while ((W / TILE) * (H / TILE) < MIN_TOKENS) { if (W / w <= H / h) W += TILE; else H += TILE; }
  return { W, H };
}

export class Vision {
  // port 4808: Skydive's own app uses 4798
  constructor({ port = 4808 } = {}) { this.port = port; this.url = `http://127.0.0.1:${port}`; this.proc = null; this.adoptedPid = null; this.loading = null; }

  async #healthy() { try { return (await fetch(`${this.url}/health`)).ok; } catch { return false; } }

  /** Loads the engine (about 3 s), or takes over one already on the port (see Planner.start). Seconds taken. */
  start() {
    this.loading ??= (async () => {
      const t0 = Date.now();
      await claimCard('vision', { stop: () => this.stop() });
      if (await this.#healthy()) {
        try { this.adoptedPid = Number(readFileSync(PID, 'utf8')) || null; } catch { this.adoptedPid = null; }
        return 0;
      }
      mkdirSync(LOGS, { recursive: true });
      const log = openSync(path.join(LOGS, 'vision-engine.log'), 'w');
      const args = ['-m', path.join(DIR, 'UI-TARS-1.5-7B.Q4_K_M.gguf'), '--mmproj', MMPROJ,
        '--host', '127.0.0.1', '--port', String(this.port), '-dev', DEVICE, '-ngl', '99', '-fit', 'off', '-c', '8192', '-np', '1',
        '-t', String(CPU_THREADS), ...LEAN_KV, '--jinja', '--prio', '1'];
      this.proc = spawn(path.join(ENGINE, 'llama-server.exe'), args, { cwd: ENGINE, windowsHide: true, stdio: ['ignore', log, log] });
      writeFileSync(PID, String(this.proc.pid));
      for (;;) {
        if (this.proc.exitCode !== null) { releaseCard('vision'); throw new Error('vision engine exited while loading, see data/screen/logs/vision-engine.log'); }
        if (await this.#healthy()) return (Date.now() - t0) / 1000;
        if (Date.now() - t0 > 300_000) throw new Error('vision engine did not load in 5 minutes');
        await sleep(300);
      }
    })().catch((e) => { this.loading = null; throw e; });
    return this.loading;
  }

  stop() {
    if (this.proc && this.proc.exitCode === null) this.proc.kill();
    else if (this.adoptedPid) { try { process.kill(this.adoptedPid); } catch { /* already gone */ } }
    this.proc = null; this.adoptedPid = null; this.loading = null;
    try { unlinkSync(PID); } catch { /* none */ }
    releaseCard('vision');
  }

  /** Photographs a part of the screen (rect [x,y,w,h], normally the window in front) for the model. */
  async shoot(eh, rect) {
    // A maximized window hangs a few pixels over the screen's edges: cut it to the screen first.
    const sw = eh.screen?.width ?? Infinity, sh = eh.screen?.height ?? Infinity;
    const x0 = Math.max(0, rect[0]), y0 = Math.max(0, rect[1]), x1 = Math.min(sw, rect[0] + rect[2]), y1 = Math.min(sh, rect[1] + rect[3]);
    if (x1 - x0 < 8 || y1 - y0 < 8) throw new Error('the window in front is off screen');
    const region = [x0, y0, x1 - x0, y1 - y0];
    const { W, H } = shotSize(region[2], region[3]);
    const t0 = Date.now();
    await eh.capture(SHOT, 0, { region, outW: W, outH: H });
    return { file: SHOT, region, W, H, ms: Date.now() - t0, data: readFileSync(SHOT).toString('base64') };
  }

  async #chat(shot, text, maxTokens, signal) {
    await this.start();
    const t0 = Date.now();
    const r = await fetch(`${this.url}/v1/chat/completions`, { method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ max_tokens: maxTokens, temperature: 0, cache_prompt: true, messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: `data:image/png;base64,${shot.data}` } }, { type: 'text', text }] }] }) });
    const j = await r.json();
    if (j.error) throw new Error(`vision: ${j.error.message ?? JSON.stringify(j.error)}`);
    const t = j.timings ?? {};
    return { text: (j.choices?.[0]?.message?.content ?? '').trim(), ms: Date.now() - t0, prompt_tokens: t.prompt_n, out_tokens: t.predicted_n };
  }

  /** Where on screen is the thing described? Returns { x, y, raw, ms } in screen pixels, or throws when it gives no point.
   *  Two looks when eh is given: the whole window, then a close-up around the first answer (a third of the window,
   *  at least 360 px a side) shown at the same picture size, so small things are seen two to three times larger. The
   *  close-up answer is used when it lands inside the close-up; otherwise the first one stands.
   *  Measured 2026-12-16 on 30 Shape Game targets: one look 30/30, with the close-up 26/30 (it took the "drop zone"
   *  label for the box) at twice the time. So the agent uses one look; the close-up is here for trying on other apps. */
  async point(shot, target, { signal, eh = null } = {}) {
    const t0 = Date.now();
    const first = await this.#pointOnce(shot, target, signal);
    if (!eh) return { ...first, ms: Date.now() - t0 };
    const [rx, ry, rw, rh] = shot.region;
    const cw = Math.min(rw, Math.max(360, Math.round(rw / 3))), ch = Math.min(rh, Math.max(360, Math.round(rh / 3)));
    const cx = Math.min(Math.max(first.x - cw / 2, rx), rx + rw - cw), cy = Math.min(Math.max(first.y - ch / 2, ry), ry + rh - ch);
    if (cw >= rw * 0.9 && ch >= rh * 0.9) return { ...first, ms: Date.now() - t0 }; // a small window: a close-up adds nothing
    try {
      const close = await this.shoot(eh, [Math.round(cx), Math.round(cy), cw, ch]);
      const second = await this.#pointOnce(close, target, signal);
      const [qx, qy, qw, qh] = close.region;
      const inside = second.x > qx + 2 && second.y > qy + 2 && second.x < qx + qw - 2 && second.y < qy + qh - 2;
      if (inside) return { x: second.x, y: second.y, raw: `${first.raw} then close-up ${second.raw}`, first: [first.x, first.y], ms: Date.now() - t0 };
    } catch (e) { if (signal?.aborted) throw e; }
    return { ...first, ms: Date.now() - t0 };
  }

  async #pointOnce(shot, target, signal) {
    const a = await this.#chat(shot, `Output only the coordinate of one point in your response. What element matches the following task: click ${target}`, 40, signal);
    const m = a.text.match(/(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/);
    if (!m) throw new Error(`the vision model gave no point for "${target}" (it said ${JSON.stringify(a.text.slice(0, 80))})`);
    const px = +m[1], py = +m[2];
    if (px > shot.W + TILE || py > shot.H + TILE) throw new Error(`the vision model's point (${px},${py}) is outside the picture`);
    const [rx, ry, rw, rh] = shot.region;
    const x = Math.round(rx + (Math.min(px, shot.W - 1) + 0.5) * rw / shot.W), y = Math.round(ry + (Math.min(py, shot.H - 1) + 0.5) * rh / shot.H);
    return { x, y, raw: a.text, ms: a.ms };
  }

  /** A plain answer about what the picture shows. */
  async ask(shot, question, { maxTokens = 200, signal } = {}) {
    return this.#chat(shot, question, maxTokens, signal);
  }
}
