// Node side of eyes-hands (bin/eyes-hands/eyes-hands.exe, source in eyes-hands/). Starts the helper, sends it
// commands, and hands back each answer as a promise. Events it raises on its own come out as:
//   'took_over'  a real mouse move or click while a session is on   (every hand command fails until session(true))
//   'ended'      two real Esc presses while a session is on
//   'exit'       the helper stopped
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXE } from './paths.js';
export { EXE };

export class EyesHands extends EventEmitter {
  #proc = null; #next = 1; #waiting = new Map(); #ready = null;
  screen = null;

  start() {
    if (this.#ready) return this.#ready;
    this.#ready = new Promise((resolve, reject) => {
      const p = spawn(EXE, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      this.#proc = p;
      p.on('error', reject);
      p.stderr.on('data', (d) => this.emit('stderr', d.toString()));
      p.on('exit', (code) => {
        for (const { reject: rj } of this.#waiting.values()) rj(new Error(`eyes-hands exited (${code})`));
        this.#waiting.clear(); this.#proc = null; this.#ready = null;
        this.emit('exit', code);
      });
      createInterface({ input: p.stdout }).on('line', (line) => {
        let m; try { m = JSON.parse(line); } catch { return; }
        if (m.event === 'ready') { this.screen = m.screen; resolve(this); return; }
        if (m.event === 'user_took_over') { this.emit('took_over', m); return; }
        if (m.event === 'end_session') { this.emit('ended', m); return; }
        if (m.event) { this.emit(m.event, m); return; }
        const w = this.#waiting.get(m.id); if (!w) return;
        this.#waiting.delete(m.id);
        if (m.ok) w.resolve(m);
        else { const e = new Error(m.error); e.ms = m.ms; e.stopped = /^stopped:/.test(m.error); w.reject(e); }
      });
    });
    return this.#ready;
  }

  call(op, args = {}) {
    if (!this.#proc) return Promise.reject(new Error('eyes-hands is not running (call start() first)'));
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      this.#proc.stdin.write(JSON.stringify({ id, op, ...args }) + '\n');
    });
  }

  stop() { if (this.#proc) { this.#proc.stdin.end(); this.#proc.kill(); } }

  // ---- stops ----
  session(on = true) { return this.call('session', { on }); }
  status() { return this.call('status'); }
  /** Teaching mode: report the user's clicks, wheel turns and key presses as 'user_input' events ({kind, at}). */
  watch(on = true) { return this.call('watch', { on }); }
  /** Workflows: report every click, wheel turn and key press, with what it landed on, as 'rec' events. */
  record(on = true) { return this.call('record', { on }); }
  /** Move and size a window (rect [x,y,w,h]), or maximize it. */
  place(window, { rect, maximized = false } = {}) { return this.call('place', { window, rect, maximized }).then((r) => r.window); }

  // ---- eyes ----
  windows() { return this.call('windows').then((r) => r.windows); }
  /** A visible top window by class (and exact title): untitled ones too, like the taskbar ("Shell_TrayWnd"). Null if none. */
  windowByClass(cls, title = '') { return this.call('window_by_class', { class: cls, title }).then((r) => r.window); }
  /** The window in front (a popup or menu too): { hwnd, owner, title, process, pid }. */
  front() { return this.call('foreground').then((r) => r.window); }
  waitWindow(title, timeout = 10000) { return this.call('wait_window', { title, timeout }).then((r) => r.window); }
  /** The visible elements of a window (default: the one in front). r.text is the planner's list. */
  tree(window, max = 400) { return this.call('tree', { window, max }); }
  find(name, { type, window, exact, aid } = {}) { return this.call('find', { name, type, window, exact, aid }).then((r) => r.element); }
  waitFor(name, { type, window, exact, aid, timeout = 5000 } = {}) { return this.call('wait_for', { name, type, window, exact, aid, timeout }); }
  /** Saves the screen. region [x,y,w,h]: only that part. outW/outH: scale to exactly that size. */
  capture(file, maxWidth = 0, { region, outW, outH } = {}) { return this.call('capture', { path: file, max_width: maxWidth, region, out_w: outW, out_h: outH }); }
  changed() { return this.call('changed'); }

  // ---- hands ----
  launch(file, args = '') { return this.call('launch', { path: file, args }); }
  focus(window) { return this.call('focus', { window }); }
  click(x, y, { button = 'left', double = false } = {}) { return this.call('click', { x, y, button, double }); }
  /** Click an element by name (or by its number in the last tree: { el: n }). invoke: press it without the mouse. */
  clickEl(name, { type, window, exact, el, button = 'left', double = false, invoke = false } = {}) {
    return this.call('click_el', { name, type, window, exact, el, button, double, invoke });
  }
  /** delay: ms between characters (default 12; the new Notepad garbles under 8, a plain text box takes 0). */
  type(text, delay) { return this.call('type', { text, delay }); }
  key(keys) { return this.call('key', { keys }); }
  scroll(clicks, x, y, { horizontal = false } = {}) { return this.call('scroll', { clicks, x, y, horizontal }); }
  /** Move the mouse pointer to a screen point (no button). */
  move(x, y) { return this.call('move', { x, y }); }
  /** Press at x1,y1, move to x2,y2 over ms milliseconds, release. */
  drag(x1, y1, x2, y2, { button = 'left', ms = 300 } = {}) { return this.call('drag', { x1, y1, x2, y2, button, ms }); }
}
