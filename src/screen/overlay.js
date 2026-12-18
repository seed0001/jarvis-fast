// Node side of the overlay (app/overlay): starts it as its own Electron process and sends it what to draw.
// Positions are real screen pixels, as eyes-hands gives them. Everything here is best-effort: if the overlay is not
// running, nothing fails, the agent just works without it.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ELECTRON, OVERLAY_MAIN } from './paths.js';

export class Overlay {
  #proc = null; #sock = null; #server = null; #ready = null; #next = 1; #waiting = new Map();
  info = null;

  /** visibleToCapture: let screen captures see it (only for the placement test). */
  start({ visibleToCapture = false } = {}) {
    if (this.#ready) return this.#ready;
    this.#ready = new Promise((resolve, reject) => {
      const t = setTimeout(() => { reject(new Error('the overlay did not start in 20 s')); this.stop(); }, 20000);
      // It talks over a local socket (stdin stalls Electron's main process on Windows): listen, then start it.
      const server = createServer((sock) => {
        this.#sock = sock;
        sock.on('error', () => {});
        createInterface({ input: sock }).on('line', (line) => {
          let m; try { m = JSON.parse(line); } catch { return; }
          if (m.event === 'ready') { clearTimeout(t); this.info = m; resolve(this); return; }
          if (m.event === 'error') { this.lastError = m.message; return; }
          const w = this.#waiting.get(m.id); if (w) { this.#waiting.delete(m.id); w(m); }
        });
      });
      this.#server = server;
      server.on('error', (e) => { clearTimeout(t); reject(e); });
      server.listen(0, '127.0.0.1', () => {
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
        const args = [OVERLAY_MAIN, `--port=${server.address().port}`];
        if (visibleToCapture) args.push('--visible-to-capture');
        const p = spawn(ELECTRON, args, { stdio: 'ignore', windowsHide: true, env });
        this.#proc = p;
        p.on('error', (e) => { clearTimeout(t); reject(e); });
        p.on('exit', () => {
          this.#proc = null; this.#sock = null; this.#ready = null; this.info = null;
          for (const w of this.#waiting.values()) w(null); this.#waiting.clear();
          try { server.close(); } catch {}
        });
      });
    });
    return this.#ready;
  }

  get running() { return !!this.#proc && !!this.info; }
  get pid() { return this.#proc?.pid ?? null; }

  #send(m, wait = false) {
    if (!this.#sock) return Promise.resolve(null);
    const id = wait ? this.#next++ : undefined;
    const done = wait ? new Promise((r) => this.#waiting.set(id, r)) : Promise.resolve(null);
    try { this.#sock.write(JSON.stringify({ ...m, id }) + '\n'); } catch { return Promise.resolve(null); }
    return done;
  }

  /** items: [{kind:'target'|'drag'|'caption', at:[x,y], to, box:[x,y,w,h], label, keys, teach}]; ms: fade after (0 = stays). */
  show(items, { ms = 900, wait = false } = {}) { return this.#send({ op: 'show', items, ms }, wait); }
  clear() { return this.#send({ op: 'clear' }); }
  /** The banner at the top: 'work', 'teach' or null (none). */
  mode(mode, text = '') { return this.#send({ op: 'mode', mode, text }); }
  /** The rim around the screen's edges: 'online', 'working', 'error', or null (none). */
  rim(state) { this.rimState = state; return this.#send({ op: 'rim', state }); }
  /** The overlay's own drawing as a PNG (it is hidden from screen captures, so this is how a test sees it). */
  snapshot(file) { return this.#send({ op: 'snapshot', path: file }, true); }
  stop() {
    const p = this.#proc;
    try { this.#sock?.write(JSON.stringify({ op: 'quit' }) + '\n'); this.#sock?.end(); } catch {}
    try { this.#server?.close(); } catch {}
    if (p) setTimeout(() => { if (p.exitCode === null) { try { p.kill(); } catch {} } }, 1500).unref?.();
  }
}
