// Plays a saved workflow (src/workflows.js) back: each step on the window it belongs to, found again by app and title
// (it may have a new handle, be somewhere else or another size), each click on the element it was on (by its id and
// name, waited for while the window loads), or on the same spot of the window when there was no element.
// Between steps it waits for the screen to settle. The stops are on, as for any task: moving the mouse or Esc Esc ends it.
// A step that can't be done as recorded (the button is gone, the page changed) is handed to the agent, described in
// words, so the planner finds another way; if that fails too, the playback stops there and says which step.
import { EventEmitter } from 'node:events';
import { describeStep } from './workflows.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHELL = /^(explorer|StartMenuExperienceHost|SearchHost|ShellExperienceHost|SearchApp)$/i;
const words = (s) => new Set(String(s ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1));
function titleScore(a, b) { const A = words(a), B = words(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.max(A.size, B.size); }

export class Player extends EventEmitter {
  constructor({ eh, store, overlay = null, vision = null, agent = null, maxDepth = 4 }) {
    super();
    Object.assign(this, { eh, store, overlay, vision, agent, maxDepth });
    this.running = false;
    this.stopped = null;
    eh.on('took_over', () => { if (this.running && !this.secret) this.stopped = 'you moved the mouse, so it stopped'; });
    eh.on('ended', () => { if (this.running) this.stopped = 'you pressed Esc twice, so it stopped'; });
  }

  stop(why = 'stopped') { if (this.running) this.stopped = why; }

  // fill: what Travis said for each fill-in step this run ({ "message": "hey bud…" }); a type step with "ask" types that
  // instead of what was recorded (workflows.js: fillIns).
  async play(wf, { depth = 0, fill = {} } = {}) {
    const { eh } = this;
    const top = depth === 0;
    const t0 = performance.now();
    if (top) {
      this.fill = fill ?? {};
      this.stopped = null; this.running = true; this.map = new Map();
      this.startSet = new Set((await eh.windows()).map((w) => w.hwnd));
      await eh.session(true);
    }
    if (depth > this.maxDepth) throw new Error(`workflows call each other too deep (over ${this.maxDepth}); is one calling itself?`);
    const steps = wf.steps ?? [];
    const done = [];
    let failed = null;
    this.emit('start', { name: wf.name, n: steps.length, depth });
    try {
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        if (this.stopped) break;
        const what = describeStep(s);
        this.overlay?.mode('work', `Playing “${wf.name}” · step ${i + 1} of ${steps.length} · move the mouse to stop`);
        const ts = performance.now();
        let how, ok = true, note;
        try { how = await this.#step(s, depth); }
        catch (e) {
          if (this.stopped || e.stopped) { this.stopped ??= e.message; done.push({ i, what, ok: false, note: e.message }); break; }
          note = e.message;
          ok = false;
          if (this.agent && !['secret', 'run', 'wait_window', 'place', 'move'].includes(s.do)) {
            // the planner gets the step in words, on the screen as it is now
            this.emit('fallback', { i, what, why: e.message });
            const r = await this.agent.run(`This is one step of a saved routine. Do only this step, then say done: ${what}.`);
            await eh.session(true); // the agent turns the stops off when it ends
            if (r.stopped) { this.stopped = r.stopped; done.push({ i, what, ok: false, note: r.stopped }); break; }
            ok = !!r.ok; how = 'by the planner'; note = `${e.message}; ${r.ok ? 'the planner did it' : `the planner could not either: ${r.failed}`}`;
          }
        }
        const rec = { i, what, ok, how, note, ms: Math.round(performance.now() - ts) };
        done.push(rec);
        this.emit('step', { name: wf.name, n: steps.length, ...rec });
        if (!ok) { failed = `step ${i + 1} (${what}): ${note}`; break; }
        await this.#settle();
      }
    } finally {
      if (top) {
        this.running = false;
        this.overlay?.clear(); this.overlay?.mode(null);
        await eh.session(false).catch(() => {});
        if (this.agent?.unloadVision && this.vision?.loading) this.vision.stop();
      }
    }
    const ms = performance.now() - t0;
    const ok = !failed && !this.stopped && done.length === steps.length;
    return { name: wf.name, ok, stopped: this.stopped, failed, steps: done, ms };
  }

  // ---------------------------------------------------------------- one step
  async #step(s, depth) {
    const { eh } = this;
    switch (s.do) {
      case 'run': {
        const sub = this.store.get(s.workflow);
        if (!sub) throw new Error(`there is no saved workflow "${s.workflow}"`);
        const r = await this.play(sub, { depth: depth + 1, fill: this.fill });
        if (!r.ok) throw Object.assign(new Error(r.stopped ?? r.failed), { stopped: !!r.stopped });
        return `ran “${sub.name}” (${r.steps.length} steps)`;
      }
      case 'open': {
        await this.#mark({ kind: 'caption', label: `Opening ${s.app}${s.args ? ' ' + s.args : ''}` });
        const before = new Map((await eh.windows()).map((w) => [w.hwnd, w.title]));
        await eh.launch(s.app, s.args ?? '');
        for (let t = Date.now(); Date.now() - t < 10_000;) {
          await sleep(150); this.#check();
          const now = await eh.windows();
          const hit = now.find((w) => !before.has(w.hwnd)) ?? now.find((w) => before.get(w.hwnd) !== w.title);
          if (hit) return `“${hit.title}” opened`;
        }
        return 'started (no new window)';
      }
      case 'wait_window': {
        const w = await this.#win(s.win, { timeout: 20_000, preferNew: true });
        return `“${w.title}” is open`;
      }
      case 'place': {
        const w = await this.#win(s.win, { timeout: 8000 });
        await this.#mark({ kind: 'caption', label: s.maximized ? `Maximizing “${w.title}”` : `Placing “${w.title}”` });
        const r = await eh.place(w.hwnd, { rect: s.rect, maximized: !!s.maximized });
        return `now at ${r?.rect?.join(',') ?? '?'}${s.maximized ? ' (maximized)' : ''}`;
      }
      case 'focus': {
        const w = await this.#win(s.win, { timeout: 8000 });
        await eh.focus(w.hwnd);
        return `“${w.title}” in front`;
      }
      case 'click': {
        const w = await this.#ready(s.win);
        const { at, how } = await this.#point(s, w);
        await this.#mark({ kind: 'target', at, label: `${s.double ? 'Double-clicking' : s.button === 'right' ? 'Right-clicking' : 'Clicking'} ${s.el?.name ? `“${s.el.name}”` : s.target ?? ''}` });
        await eh.click(at[0], at[1], { button: s.button ?? 'left', double: !!s.double });
        return `${how} at ${at.join(',')}`;
      }
      case 'drag': {
        const w = await this.#ready(s.win);
        const from = s.fromTarget && this.vision ? await this.#see(w, s.fromTarget) : s.from ? this.#abs(s.from, w.rect) : s.absFrom;
        const to = s.toTarget && this.vision ? await this.#see(w, s.toTarget) : s.to ? this.#abs(s.to, w.rect) : s.absTo;
        await this.#mark({ kind: 'drag', at: from, to, label: 'Dragging' });
        await eh.drag(from[0], from[1], to[0], to[1], { button: s.button ?? 'left', ms: 350 });
        return `from ${from.join(',')} to ${to.join(',')}`;
      }
      case 'scroll': {
        const w = await this.#ready(s.win);
        const at = s.rel ? this.#abs(s.rel, w.rect) : s.abs ?? this.#abs([0.5, 0.5], w.rect);
        await this.#mark({ kind: 'caption', at, label: `Scrolling ${s.horizontal ? (s.clicks < 0 ? 'left' : 'right') : s.clicks < 0 ? 'down' : 'up'}` });
        await eh.scroll(s.clicks, at[0], at[1], { horizontal: !!s.horizontal });
        return `${s.clicks} at ${at.join(',')}`;
      }
      case 'move': {
        // the pointer goes along the recorded path at the recorded speed
        const t0 = performance.now();
        for (const [x, y, t] of s.path ?? []) {
          this.#check();
          const wait = t - (performance.now() - t0);
          if (wait > 0) await sleep(wait);
          await eh.move(x, y);
        }
        const end = s.path?.at(-1);
        return end ? `to ${end[0]},${end[1]}` : 'no path';
      }
      case 'type': {
        const w = await this.#ready(s.win);
        // A fill-in: Travis's words for it this run, never the text that was recorded.
        const text = s.ask ? this.fill?.[String(s.ask).trim().toLowerCase()] : s.text;
        if (s.ask && !String(text ?? '').trim()) throw Object.assign(new Error(`no words were given for “${s.ask}”`), { stopped: true });
        await this.#mark({ kind: 'caption', label: `Typing “${text.length > 50 ? text.slice(0, 49) + '…' : text}”` });
        if (s.clear) await eh.key('ctrl+a');
        return this.#typeWithMentions(text, w);
      }
      case 'key': {
        await this.#ready(s.win);
        await this.#mark({ kind: 'caption', label: 'Pressing', keys: s.keys });
        await eh.key(s.keys);
        return s.keys;
      }
      case 'secret': return this.#secret(s);
      default: throw new Error(`unknown step "${s.do}"`);
    }
  }

  // Text with mentions in it: @[Christos Solonos] is typed as "@Christos Solonos", then the person is picked from the
  // list the site pops up (Facebook, Discord, …), found by name in Windows' element list, so the mention is a real tag
  // and not plain text. If the list doesn't show them in 5 s, the step fails and says so (the planner gets it).
  async #typeWithMentions(text, w) {
    const { eh } = this;
    const parts = String(text).split(/(@\[[^\]]+\])/);
    const tagged = [];
    for (const part of parts) {
      if (!part) continue;
      const m = /^@\[([^\]]+)\]$/.exec(part);
      if (!m) { this.#check(); await eh.type(part); continue; }
      // Only the first name is typed: the site's list is searched by what's typed, and the person may be listed with a
      // middle name or initial ("Christos M. Solonos"). The pick is the entry in the list with every word given.
      const name = m[1].trim();
      const want = name.toLowerCase().split(/\s+/).filter(Boolean);
      await eh.type(`@${want.length > 1 ? name.split(/\s+/)[0] : name}`);
      const LIST = new Set(['ListItem', 'MenuItem', 'DataItem', 'Hyperlink', 'Button', 'Text', 'Group', 'Custom']);
      let hit = null;
      for (const t0 = Date.now(); !hit && Date.now() - t0 < 6000;) {
        this.#check();
        await sleep(400);
        const f = await eh.front();
        const tree = await eh.tree(f.hwnd ?? w.hwnd, 1500).catch(() => null);
        const els = (tree?.elements ?? []).filter((e) => e.name && e.w > 0 && e.h > 0 && LIST.has(e.type)
          && want.every((word) => e.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(word)));
        // the list's own entries before a name that is also on the page (a post of theirs): list items first, then the
        // smallest (an entry, not a whole post)
        els.sort((a, b) => (a.type === 'ListItem' || a.type === 'MenuItem' ? 0 : 1) - (b.type === 'ListItem' || b.type === 'MenuItem' ? 0 : 1) || a.w * a.h - b.w * b.h);
        hit = els[0] ?? null;
      }
      if (!hit) throw new Error(`the list of people to tag didn't show “${name}”`);
      await this.#mark({ kind: 'target', at: [hit.cx, hit.cy], label: `Tagging ${hit.name}` });
      await eh.click(hit.cx, hit.cy);
      await sleep(300);
      tagged.push(hit.name);
    }
    return `${String(text).length} chars${tagged.length ? `, tagged ${tagged.join(', ')}` : ''}`;
  }

  #check() { if (this.stopped) throw Object.assign(new Error(this.stopped), { stopped: true }); }

  // The live window for a recorded one. Kept for the rest of the playback once found.
  //  - titled windows: same app, then the same title, then the most alike title (titles change: "Inbox (3)"), then the
  //    top one of that app; preferNew: a window that was not open when the playback started (the one a step opened)
  //  - untitled ones (the taskbar, menus, popups): by window class
  async #win(rec, { timeout = 8000, preferNew = false } = {}) {
    const { eh } = this;
    if (!rec) return eh.front();
    const t0 = Date.now();
    for (;;) {
      this.#check();
      const list = await eh.windows();
      const mapped = this.map.get(rec.hwnd);
      if (mapped) { const w = list.find((x) => x.hwnd === mapped); if (w) return w; }
      let hit = null;
      if (rec.title) {
        const same = list.filter((w) => w.process === rec.process && (!rec.class || !w.class || w.class === rec.class));
        const pool = preferNew ? same.filter((w) => !this.startSet.has(w.hwnd)) : same;
        hit = pool.find((w) => w.title === rec.title) ?? pool.map((w) => ({ w, s: titleScore(w.title, rec.title) })).sort((a, b) => b.s - a.s)[0]?.w ?? null;
        if (!hit && preferNew && Date.now() - t0 > timeout / 2) hit = same.find((w) => w.title === rec.title) ?? null; // it was open already
        if (hit) this.map.set(rec.hwnd, hit.hwnd);
      }
      if (!hit && rec.class) {
        const c = await eh.windowByClass(rec.class, rec.title ?? '') ?? (rec.title ? null : await eh.windowByClass(rec.class));
        if (c) hit = { ...c, title: rec.title ?? '', process: rec.process, untitled: true };
      }
      if (hit) return hit;
      if (Date.now() - t0 > timeout) throw new Error(`the “${rec.title || rec.process}” window did not ${preferNew ? 'open' : 'turn up'} in ${Math.round(timeout / 1000)} s`);
      await sleep(250);
    }
  }

  // The window for a click or keys, brought to the front unless it is part of the shell (taskbar, Start, menus),
  // which are in front by themselves when they are open.
  async #ready(rec) {
    const w = await this.#win(rec);
    if (w.untitled || SHELL.test(w.process ?? '')) return w;
    const f = await this.eh.front();
    if (f.hwnd !== w.hwnd && f.owner !== w.hwnd) {
      // a popup of this app (a dialog, a menu) in front is where the input goes: leave it
      if (f.process !== w.process) await this.eh.focus(w.hwnd);
    }
    return w;
  }

  #abs(rel, r) { return [Math.round(r[0] + rel[0] * r[2]), Math.round(r[1] + rel[1] * r[3])]; }

  // Where a click goes: the element (by automation id and name, waited for up to 6 s), at the same spot on it; else by
  // the vision model (a recorded vision click: things inside pictures move); else the same spot of the window.
  async #point(s, w) {
    const { eh } = this;
    if (s.el && (s.el.name || s.el.aid)) {
      const look = async (window, exact, timeout) => (await eh.waitFor(s.el.name ?? '', { window, aid: s.el.aid || undefined, type: s.el.type, exact, timeout }).catch(() => null))?.element;
      let e = await look(w.hwnd, true, 6000);
      if (!e) { const f = await eh.front(); if (f.hwnd !== w.hwnd) e = await look(f.hwnd, true, 1500); } // it may be in a popup now
      if (!e && (s.el.name ?? '').length >= 4) e = await look(w.hwnd, false, 1000);
      // An element with no name was only found by its id, and web pages make new ids at every load (Facebook's
      // "mount_0_0_eQ", 2026-12-17): the same spot of the window is as good as it gets.
      if (!e && !s.el.name && s.rel) return { at: this.#abs(s.rel, w.rect), how: 'the same spot of the window (its element is renamed each load)' };
      if (!e) throw new Error(`“${s.el.name || s.el.aid}” (${s.el.type}) is not there`);
      const at = s.off ? [Math.round(e.x + s.off[0] * e.w), Math.round(e.y + s.off[1] * e.h)] : [e.cx, e.cy];
      return { at, how: `“${e.name}” ${e.type}` };
    }
    if (s.target && this.vision) return { at: await this.#see(w, s.target), how: `vision: ${s.target}` };
    if (s.rel) return { at: this.#abs(s.rel, w.rect), how: 'the same spot of the window' };
    if (s.abs) return { at: s.abs, how: 'the same spot of the screen' };
    throw new Error('the step has no place to click');
  }

  async #see(w, target) {
    await this.vision.start();
    const shot = await this.vision.shoot(this.eh, w.rect);
    const p = await this.vision.point(shot, target);
    return [p.x, p.y];
  }

  // A password box: never stored, so you type it. The stops are off meanwhile (your hands are on the keyboard and
  // mouse); it goes on when you press Enter, or 3 s after you stop typing.
  async #secret(s) {
    const { eh } = this;
    this.secret = true;
    await eh.session(false);
    this.overlay?.show([{ kind: 'caption', teach: true, label: 'Type your password now (it is never recorded), then press Enter' }], { ms: 0 });
    this.emit('secret', { what: describeStep(s) });
    let keys = 0, last = 0, enter = false;
    const on = (m) => { if (m.kind === 'key') { keys++; last = performance.now(); if (m.enter) enter = true; } };
    eh.on('user_input', on);
    await eh.watch(true); // says only that a key was pressed (and whether it was Enter), never which
    try {
      const t0 = performance.now();
      while (!enter && !(keys && performance.now() - last > 3000)) {
        if (this.stopped) throw Object.assign(new Error(this.stopped), { stopped: true });
        if (performance.now() - t0 > 180_000) throw new Error('no password was typed in 3 minutes');
        await sleep(100);
      }
      return `you typed it (${keys} keys)`;
    } finally {
      eh.off('user_input', on);
      await eh.watch(false).catch(() => {});
      this.overlay?.clear();
      this.secret = false;
      await eh.session(true);
    }
  }

  async #mark(item) {
    if (!this.overlay?.running) return;
    this.overlay.show([item], { ms: 1000 });
    await sleep(80);
  }

  // As the agent's: the screen still (frame diff under 0.1%) twice in a row, 150 ms to 2 s.
  async #settle() {
    const t0 = performance.now();
    await this.eh.changed();
    let quiet = 0;
    while (performance.now() - t0 < 2000) {
      await sleep(40);
      const c = await this.eh.changed();
      quiet = c.changed <= 0.001 ? quiet + 1 : 0;
      if (quiet >= 2 && performance.now() - t0 >= 150) break;
    }
  }
}
