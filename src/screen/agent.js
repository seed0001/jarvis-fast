// The loop (step 3): a typed task goes to the planner with what is on screen; the planner answers with a batch of
// actions; the hands run them; the eyes look again; the planner checks the result and corrects or says done.
//
// What the planner sees each round: the task, a short record of every earlier round (what it said, each action and
// whether it worked), the open windows, and the elements of the window in front as "[n] Type "Name" @x,y".
//
// Batches: every action the planner can already see goes in one batch. The batch stops early when an action fails,
// or when another window comes to the front and a later action still points at an element number from the old list
// (actions by name, typing and keys carry on, so "open Notepad, type a line" is one round).
//
// Stops: the session is on for the whole task, so a real mouse move or Esc Esc stops it at once (eyes-hands refuses
// every hand command after either).
import { EventEmitter } from 'node:events';
import { nameHints } from './names.js';

export const SYSTEM = `You operate a Windows 11 PC for the user by sending actions.
Each turn you get the task, what you already did, the open windows, and the elements of the window in front as lines:
[n] Type "Name" @x,y   (screen pixels; "(disabled)" when greyed out)

Reply with ONLY a JSON object:
{"say": "<a few words on what you are doing>", "actions": [ ... ], "done": false}

Actions:
{"do":"click","id":n,"name":"One"}           click element n of the list; ALWAYS give its name exactly as listed, so the click is checked ("double":true double-clicks, "button":"right" right-clicks)
{"do":"click","name":"Save as"}              click an element by name, for things not in the list yet (menu items, dialog buttons that appear after a click); "type":"MenuItem" narrows it
{"do":"type","text":"...","clear":true}      type text where the keyboard focus is ("\\n" presses Enter); "clear":true first selects everything there so your text replaces it
{"do":"key","keys":"ctrl+s"}                 press keys; several in a row: "ctrl+a, delete"
{"do":"open","app":"notepad","args":""}      start an app, or open a file, folder or ms-settings: page, as you would in the Run box
{"do":"focus","window":"part of a title"}    bring an open window to the front
{"do":"wait_for","name":"...","type":"..."}  wait up to 5 s for an element to appear
{"do":"scroll","clicks":-5,"id":n}           scroll over element n (negative = down)
{"do":"click_at","target":"the green Play button"}   click something by how it looks, where the list has nothing for it; a vision model finds it on the window in front ("double":true, "button":"right" as for click)
{"do":"drag","from":"...","to":"..."}        press, move and let go (drawing, dragging pieces or sliders); each end is a description for the vision model, or [x,y] screen pixels
{"do":"look","question":"..."}               ask the vision model about the window in front; its answer comes back with the result

Rules:
- Some windows, or parts of them, are pictures to Windows (games, canvases, drawings, video, remote desktops): the list marks them PICTURE ONLY and says what the vision model sees there. For things inside them use click_at, drag and look. Anything that is in the list is surer and faster by "id" or "name".
- click_at and drag find their target on the screen at the moment they run, so a row of them goes in ONE batch. "Click the red one, then the blue one, then drag the dot into the box" is one reply:
  {"say":"Clicking them.","actions":[{"do":"click_at","target":"the red circle"},{"do":"click_at","target":"the blue square"},{"do":"drag","from":"the dot","to":"the box"}],"done":false}
  Split a batch only when the next step depends on something you cannot see yet (a screen that appears only after a click).
- Describe targets by how they look ("the orange dot", "the dashed box labelled drop zone"). Add where it is only to tell apart two that look alike: a wrong "where" makes it miss. Never ask the vision model for coordinates; it cannot give screen pixels.
- Do not "look" to find where things are: click_at and drag find them. "look" is for questions the PICTURE ONLY note does not answer. Never send the same look twice: if it did not help, act, or try another way.
- After a click_at or drag you are told whether the screen changed. A message on screen like "missed", or no change, means it did not land: try again, describing the target more exactly.
- To draw or drag inside a picture area by position, give [x,y] screen pixels at least 30 px inside its edges (its corners are in the list). Its very edges are often handles that resize it.
- Put every action you can already see how to do in one batch, in order. Fewer rounds is faster.
- Element numbers belong to the current list only. For anything that appears after a click, use "name".
- Click into a text field before typing, unless it surely has the focus already.
- A field may already hold text (a file name box, a search box). When it should hold only your text, use "clear":true.
- When you check, compare names, titles and text letter by letter with what the task asked. A title or name that is close but not the same is a mistake to correct.
- Use keyboard shortcuts when they are surer than clicks.
- Numbers and text go in by typing, not by clicking digit or letter buttons: in Calculator type "1234*56=" (after "key":"esc" to clear it).
- After a batch you get the new state. Check it. If something went wrong, correct it.
- Set "done": true with no actions only when the element list itself shows the task is complete (the right page, the right text, the right result). A window that has only just opened may still be drawing: if its list is short, look again before saying done. If it cannot be done: {"done": true, "failed": "why"}.
- The user may speak while you work ("THE USER SAID"). Their newest words come first: they may change, correct, add to or cancel the task. When they cancel ("stop", "never mind"), reply {"done": true, "say": "Stopped."} with no actions. When they give a different task, do that one instead.
- Listening is always on, so some lines are not requests to do anything on the PC ("thank you", "all right", talk to someone else). For those, reply {"done": true, "say": "<a very short reply, or empty>", "actions": []}.
- Before you send a click on a button by number, check that its name matches what you mean (the "Six" button, not "Zero").
- "say" is spoken aloud to the user: keep it short and plain, like a person working next to them ("Opening Notepad.", "Done, it's saved.").`;

// A task said or typed like this is taught, not done.
export const TEACH_RE = /^(please\s+)?(show me how|teach me|how do i|how can i|how would i|walk me through)\b/i;

const TEACH_NOTE = `TEACHING MODE: the user wants to learn this, so THEY do every step and you only show them. Reply with ONLY the one next action (it is drawn on their screen as an arrow to the target, with your "say" as the caption, and spoken). Make "say" the instruction, a few plain words: "Click Save.", "Type the file name, then press Enter.", "Press Ctrl+S.". After they do it you get the new state: check it, and show the next step, or show the same one again if they did something else. Use done only when the element list shows the task is complete; then "say" a short well done.`;

export class Agent extends EventEmitter {
  // vision: a Vision (src/vision.js) for windows with no element list; without it those actions fail with a note.
  //   It loads the first time a task needs it (~3-4 s) and is unloaded when that task ends (unloadVision), because
  //   sitting loaded next to the planner on the 16 GB card made the planner ~50% slower on ordinary tasks (measured
  //   2026-12-16: 116 s against 77 s of planner time over the five step-3 tasks).
  // overlay: an Overlay (src/overlay.js). Before each action its target is marked on the screen (a ring or box and a
  //   caption), leadMs before the action, so you see what it is about to do. In teaching mode the overlay is how the
  //   agent shows you each step (see run).
  constructor({ eh, planner, vision = null, overlay = null, maxRounds = 10, maxElements = 150, unloadVision = true,
    leadMs = 80, teachWaitMs = 120_000 }) {
    super();
    Object.assign(this, { eh, planner, vision, overlay, maxRounds, maxElements, unloadVision, leadMs, teachWaitMs });
    this.stopped = null;
    this.running = false;
    this.heard = [];      // lines the user said while a task runs, not yet given to the planner
    this.abort = null;    // cancels the planner call in progress
    eh.on('took_over', () => { this.stopped = 'you moved the mouse, so it stopped'; this.abort?.abort(); });
    eh.on('ended', () => { this.stopped = 'you pressed Esc twice, so it stopped'; this.abort?.abort(); });
  }

  /** A new line from the user while a task runs: it stops the batch before its next action, cancels the planner call
   *  in progress, and is the planner's newest word (it may change, correct, add to or cancel the task).
   *  Returns false when no task is running (then the line is a new task). */
  redirect(text) {
    if (!this.running) return false;
    this.heard.push(String(text));
    this.abort?.abort();
    this.emit('redirect', { text });
    return true;
  }

  /** Runs a task. Teaching mode ({teach: true}, or a task that starts "show me how", "teach me", "how do I",
   *  "walk me through"): the agent does nothing itself. Each round it shows the next step on the screen (an arrow to
   *  the target and what to do) and says it, waits for you to do it (the screen changes, then goes still), looks
   *  again, and shows the next step, until the element list shows the task is done. Your hands are expected on the
   *  mouse, so moving it does not stop anything; say or type "stop" to end it. */
  async run(task, { teach } = {}) {
    const { eh } = this;
    const t0 = performance.now();
    this.stopped = null;
    this.heard = [];
    this.running = true;
    this.teach = teach ?? TEACH_RE.test(String(task).trim());
    if (!this.teach) await eh.session(true);
    this.overlay?.mode(this.teach ? 'teach' : 'work', this.teach ? 'Teaching: do each step yourself · say "stop" to end' : 'Working · move the mouse to take over · Esc Esc ends');
    const history = [];
    const rounds = [];
    let result = null;
    let limit = this.teach ? Math.max(this.maxRounds, 30) : this.maxRounds; // a lesson is one step a round
    try {
      for (let n = 1; n <= limit && !result; n++) {
        if (this.stopped) { result = { ok: false, stopped: this.stopped }; break; }
        if (this.heard.length) {
          for (const said of this.heard.splice(0)) history.push({ n, said });
          limit = Math.max(limit, n + this.maxRounds - 1); // a redirect gets a full set of rounds of its own
        }
        const tl = performance.now();
        const obs = await this.#observe(task);
        const look_ms = performance.now() - tl;
        this.abort = new AbortController();
        let reply;
        try {
          reply = await this.planner.ask([{ role: 'system', content: SYSTEM }, { role: 'user', content: this.#prompt(task, history, obs) }], { signal: this.abort.signal });
        } catch (e) {
          if (this.stopped) { result = { ok: false, stopped: this.stopped }; break; }
          if (this.heard.length) { this.emit('plan', { n, say: '(you spoke, so that thought was dropped)', actions: [], ms: performance.now() - tl, look_ms }); continue; }
          throw e;
        } finally { this.abort = null; }
        if (this.stopped) { result = { ok: false, stopped: this.stopped }; break; }
        if (this.heard.length) continue; // spoke just as the answer came: plan again with the new line
        const round = { n, look_ms, front: obs.front.title, elements: obs.count, picture: obs.picture ?? null, planner_ms: reply.ms, prompt_tokens: reply.prompt_tokens,
          cached_tokens: reply.cached_tokens, out_tokens: reply.out_tokens, reply: reply.json ?? reply.text, steps: [] };
        rounds.push(round);
        if (!reply.json) {
          this.emit('plan', { n, say: '(reply was not JSON)', actions: [], ms: reply.ms, look_ms });
          history.push({ n, say: '(your reply was not valid JSON; answer with the JSON object only)', steps: [] });
          continue;
        }
        const { say = '', actions = [], done = false, failed = null } = reply.json;
        this.emit('plan', { n, say, actions, ms: reply.ms, look_ms, done, failed, teach: this.teach });
        if (say && !done && !this.teach) this.overlay?.mode('work', say);
        // Done with nothing left to do: no actions, or only waits (a "done" that waits for what it already sees is not
        // worth another round).
        if (done && (!Array.isArray(actions) || actions.every((a) => a?.do === 'wait_for'))) {
          result = failed ? { ok: false, failed } : { ok: true, say };
          break;
        }
        if (this.teach) {
          round.steps = await this.#teachStep(Array.isArray(actions) ? actions : [], obs, say);
          history.push({ n, say, steps: round.steps });
          const gaveUp = round.steps.find((s) => s.gaveUp);
          if (gaveUp) result = { ok: false, failed: gaveUp.note };
          continue;
        }
        round.steps = await this.#act(Array.isArray(actions) ? actions : [], obs);
        round.settle = await this.#settle();
        history.push({ n, say, steps: round.steps });
        if (round.steps.some((s) => s.stopped)) result = { ok: false, stopped: this.stopped ?? round.steps.find((s) => s.stopped).note };
      }
      if (!result) result = { ok: false, failed: `not finished after ${limit} rounds` };
    } catch (e) {
      // An error between the planner's rounds (looking, settling, the hands' helper) ends the task as a failure that
      // keeps its rounds, so what was already done is reported and not done again. Found 2026-12-16: one threw with an
      // empty message right after the click Travis asked for; the tool only said "error", so the model ran the task
      // again and clicked it a second time.
      result = this.stopped ? { ok: false, stopped: this.stopped }
        : { ok: false, failed: `an error: ${e?.message || e?.name || String(e) || 'with no message'}`, error: String(e?.stack ?? e).slice(0, 1200) };
    } finally {
      this.running = false;
      this.overlay?.clear(); this.overlay?.mode(null);
      if (this.unloadVision && this.vision?.loading) { this.vision.stop(); this.emit('vision', { loaded: false }); }
      await eh.session(false).catch(() => {});
    }
    const ms = performance.now() - t0;
    const actions = rounds.reduce((a, r) => a + r.steps.length, 0);
    const redirects = history.filter((h) => h.said).map((h) => h.said);
    return { task, teach: this.teach, ...result, ms, rounds, actions, redirects };
  }

  // ---------------- eyes ----------------
  // After a batch, wait for the screen to stop moving (menus fade in, windows draw, pages load) before looking again,
  // so the planner never judges a half-drawn window. Uses the frame-diff watcher: a 160-px-wide grey thumbnail of the
  // whole screen; under 0.1% of it changing (a blinking caret) counts as still. At least 150 ms, at most 2 s.
  async #settle() {
    const t0 = performance.now();
    await this.eh.changed(); // baseline
    let quiet = 0, samples = 0;
    while (performance.now() - t0 < 2000) {
      await new Promise((r) => setTimeout(r, 40));
      const c = await this.eh.changed(); samples++;
      quiet = c.changed <= 0.001 ? quiet + 1 : 0;
      if (quiet >= 2 && performance.now() - t0 >= 150) break;
    }
    const ms = performance.now() - t0;
    this.emit('settle', { ms, still: quiet >= 2 });
    return { ms, still: quiet >= 2, samples };
  }

  async #observe(task) {
    const { eh } = this;
    this.lastShot = null; // a picture is only reused within the batch that follows the look it was taken for
    this.pictureRects = [];
    const front = await eh.front();
    const wins = await eh.windows();
    let lines = 'Open windows:\n' + (wins.slice(0, 25).map((w) => `- "${w.title}" (${w.process})${w.minimized ? ' minimized' : ''}${w.hwnd === front.hwnd || w.hwnd === front.owner ? ' <- in front' : ''}`).join('\n') || '- none');
    const t = await eh.tree(front.hwnd, this.maxElements);
    const ownerNote = front.owner && front.owner !== front.hwnd ? ` (a popup of "${wins.find((w) => w.hwnd === front.owner)?.title ?? '?'}")` : '';
    lines += `\n\nIn front: "${t.window.title || front.title}" (${front.process})${ownerNote}, ${t.count} elements${t.count >= this.maxElements ? ' (list cut short)' : ''}:\n${t.text}`;
    const picture = pictureAreas(front, t);
    if (picture) {
      this.pictureRects = picture.rects;
      lines += `\n\nPICTURE ONLY: ${picture.what}.`;
      if (this.vision) {
        try {
          const tv = performance.now();
          const fresh = !this.vision.loading;
          if (fresh) this.emit('vision', { loaded: 'loading' });
          const load = await this.vision.start();
          if (fresh) { picture.load_s = load; this.emit('vision', { loaded: true, s: load }); }
          const shot = await this.vision.shoot(eh, front.rect);
          this.lastShot = { shot, hwnd: front.hwnd, rect: front.rect.join(',') }; this.drift = 0;
          const d = await this.vision.ask(shot, `This is the window in front on a Windows PC. The user's task: "${task}". In under 45 words: first copy any score, status or message text on it word for word, in quotes; then the things on it the task needs, with where they are. Say only what you can see.`, { maxTokens: 75 });
          picture.seen = d.text; picture.ms = Math.round(performance.now() - tv);
          lines += ` What the vision model sees on the window: ${d.text}`;
          this.emit('look', { auto: true, text: d.text, ms: picture.ms });
        } catch (e) { lines += ` (The vision model could not look: ${e.message})`; }
      } else lines += ' There is no vision model in this run, so things inside it cannot be found.';
    }
    const names = nameHints(task, lines); // a name heard misspelled, and the screen's spelled close to it (names.js)
    if (names.length) lines += '\n\n' + names.join('\n');
    return { front, count: t.count, elements: t.elements, text: lines, picture };
  }

  #prompt(task, history, obs) {
    let s = `Task: ${task}\n\n`;
    if (history.length) {
      s += 'Done so far:\n';
      for (const h of history) {
        if (h.said) { s += `THE USER SAID, while you worked: "${h.said}"\n`; continue; }
        s += `Round ${h.n}: ${h.say}\n`;
        for (const st of h.steps) s += `  - ${st.what}: ${st.ok ? 'ok' : 'FAILED'}${st.note ? ` (${st.note})` : ''}\n`;
      }
      s += '\n';
    } else s += 'Nothing done yet.\n\n';
    return (this.teach ? TEACH_NOTE + '\n\n' : '') + s + 'Now:\n' + obs.text;
  }

  // ---------------- hands ----------------
  async #act(actions, obs) {
    const steps = [];
    let windowChanged = false;
    for (let i = 0; i < actions.length; i++) {
      const a = actions[i] ?? {};
      const what = describe(a, obs);
      if (this.stopped) { steps.push({ what, ok: false, stopped: true, note: this.stopped }); break; }
      if (this.heard.length) { steps.push({ what, ok: false, note: 'not done: the user spoke, so the rest of this batch was dropped' }); break; }
      if (windowChanged && a.id != null) { steps.push({ what, ok: false, note: 'skipped: the window in front changed, so element numbers are old' }); break; }
      const s = performance.now();
      try {
        this.exec = null;
        const note = await this.#one(a, obs);
        // exec: the action as a workflow step (src/workflows.js), so "save that" can replay what was done
        steps.push({ what, ok: true, ms: performance.now() - s, note, ...(this.exec ? { exec: this.exec } : {}) });
        this.emit('step', steps.at(-1));
      } catch (e) {
        steps.push({ what, ok: false, ms: performance.now() - s, note: e.message, stopped: !!e.stopped });
        this.emit('step', steps.at(-1));
        break;
      }
      if (!windowChanged) {
        const f = await this.eh.front();
        if (f.hwnd !== obs.front.hwnd) windowChanged = true;
      }
    }
    return steps;
  }

  async #frontIsSafe() {
    return this.eh.front();
  }

  async #one(a, obs) {
    const { eh } = this;
    const opts = { double: !!a.double, button: a.button === 'right' ? 'right' : 'left' };
    switch (a.do) {
      case 'click': {
        const f = await this.#frontIsSafe();
        if (a.id != null) {
          const { id, el, fixed } = this.#resolveId(a, obs);
          await this.#mark({ kind: 'target', at: [el.cx, el.cy], box: [el.x, el.y, el.w, el.h], label: `${clickWord(a)} “${el.name || el.type}”` });
          const r = await eh.clickEl(undefined, { el: id, ...opts });
          if (r.at) this.lastAt = r.at;
          this.exec = execClick(f, el, r.at, opts);
          return `at ${r.at?.join(',') ?? '?'}${fixed ? `; ${fixed}` : ''}`;
        }
        if (!a.name) throw new Error('click needs "id" or "name"');
        const w = await eh.waitFor(a.name, { type: a.type, timeout: 2500 });
        const e = w.element;
        if (e) await this.#mark({ kind: 'target', at: [e.cx, e.cy], box: [e.x, e.y, e.w, e.h], label: `${clickWord(a)} “${e.name}”` });
        const r = await eh.clickEl(a.name, { type: a.type, ...opts });
        if (r.at) this.lastAt = r.at;
        this.exec = execClick(await eh.front().catch(() => f), r.element, r.at, opts);
        return `"${r.element.name}" ${r.element.type} at ${r.at?.join(',') ?? '?'}`;
      }
      case 'type': {
        const f = await this.#frontIsSafe();
        await this.#mark({ kind: 'caption', at: this.lastAt, label: `Typing “${clip(String(a.text ?? ''), 60)}”` });
        if (a.clear) await eh.key('ctrl+a');
        const r = await eh.type(String(a.text ?? ''));
        this.exec = { do: 'type', win: winOf(f), text: String(a.text ?? ''), ...(a.clear ? { clear: true } : {}) };
        return `${r.chars} chars${a.clear ? ', after select-all' : ''}`;
      }
      case 'key': {
        const f = await this.#frontIsSafe();
        await this.#mark({ kind: 'caption', label: 'Pressing', keys: String(a.keys ?? '') });
        await eh.key(String(a.keys ?? ''));
        this.exec = { do: 'key', win: winOf(f), keys: String(a.keys ?? '') };
        return null;
      }
      case 'open':
        await this.#mark({ kind: 'caption', label: `Opening ${clip(String(a.app ?? ''), 50)}${a.args ? ' ' + clip(String(a.args), 60) : ''}` });
        this.exec = { do: 'open', app: String(a.app ?? ''), args: String(a.args ?? '') };
        return this.#open(String(a.app ?? ''), String(a.args ?? ''));
      case 'focus': {
        const want = String(a.window ?? '').toLowerCase();
        const w = (await eh.windows()).find((x) => x.title.toLowerCase().includes(want));
        if (!w) throw new Error(`no open window with "${a.window}" in its title`);
        await this.#mark({ kind: 'caption', label: `Switching to “${clip(w.title, 60)}”` });
        await eh.focus(w.hwnd);
        this.exec = { do: 'focus', win: winOf(w) };
        return `"${w.title}"`;
      }
      case 'wait_for': {
        const r = await eh.waitFor(String(a.name ?? ''), { type: a.type, timeout: 5000 });
        return `after ${r.waited_ms} ms`;
      }
      case 'scroll': {
        await this.#frontIsSafe();
        const el = a.id != null ? obs.elements[a.id - 1] : null;
        await this.#mark({ kind: 'caption', at: el ? [el.cx, el.cy] : null, label: `Scrolling ${Number(a.clicks ?? -3) < 0 ? 'down' : 'up'}` });
        const f = await eh.front();
        await eh.scroll(Number(a.clicks ?? -3), el?.cx, el?.cy);
        this.exec = { do: 'scroll', win: winOf(f), clicks: Number(a.clicks ?? -3), rel: el ? relIn([el.cx, el.cy], f.rect) : [0.5, 0.5] };
        return null;
      }
      case 'click_at': {
        const f = await this.#frontIsSafe();
        const p = this.#offEdges(await this.#see(f, String(a.target ?? '')));
        await this.#mark({ kind: 'target', at: [p.x, p.y], label: `${clickWord(a)} ${clip(String(a.target ?? ''), 60)}` });
        const seen = await this.#watch(() => eh.click(p.x, p.y, opts));
        this.lastAt = [p.x, p.y];
        // replayed by the same description when vision is there (things in a picture move), else the same spot
        this.exec = { do: 'click', button: opts.button, ...(opts.double ? { double: true } : {}), win: winOf(f), el: null, target: String(a.target ?? ''), rel: relIn([p.x, p.y], f.rect) };
        return `vision put it at ${p.x},${p.y} (${p.ms} ms)${p.moved ? `, ${p.moved}` : ''}; ${seen}`;
      }
      case 'drag': {
        const f = await this.#frontIsSafe();
        const from = this.#offEdges(asPoint(a.from) ?? await this.#see(f, String(a.from ?? '')));
        const to = this.#offEdges(asPoint(a.to) ?? await this.#see(f, String(a.to ?? '')));
        if (![from.x, from.y, to.x, to.y].every(Number.isFinite)) throw new Error('drag needs "from" and "to"');
        await this.#mark({ kind: 'drag', at: [from.x, from.y], to: [to.x, to.y], label: 'Dragging' });
        this.exec = { do: 'drag', button: opts.button, win: winOf(f), el: null, from: relIn([from.x, from.y], f.rect), to: relIn([to.x, to.y], f.rect),
          ...(asPoint(a.from) ? {} : { fromTarget: String(a.from) }), ...(asPoint(a.to) ? {} : { toTarget: String(a.to) }) };
        const seen = await this.#watch(() => eh.drag(from.x, from.y, to.x, to.y, { button: opts.button, ms: Number(a.ms ?? 300) }));
        const moved = [from.moved, to.moved].filter(Boolean).join(', ');
        return `from ${from.x},${from.y} to ${to.x},${to.y}${moved ? ` (${moved})` : ''}; ${seen}`;
      }
      case 'look': {
        if (!this.vision) throw new Error('there is no vision model in this run');
        const f = await this.#frontIsSafe();
        await this.#mark({ kind: 'caption', label: 'Looking…' }, 0);
        const shot = await this.vision.shoot(eh, f.rect);
        this.lastShot = { shot, hwnd: f.hwnd, rect: f.rect.join(',') }; this.drift = 0;
        const d = await this.vision.ask(shot, `This is the window in front on a Windows PC. ${String(a.question ?? 'What does it show?')} Answer in at most four short sentences, only what you can see.`, { maxTokens: 160 });
        this.emit('look', { auto: false, question: a.question, text: d.text, ms: d.ms });
        return `the vision model says: ${d.text}`;
      }
      default: throw new Error(`unknown action "${a.do}"`);
    }
  }

  // ---------------- overlay ----------------
  // Marks what is about to happen, then waits leadMs so the mark is on screen before the action.
  async #mark(item, lead = this.leadMs) {
    if (!this.overlay?.running || this.teach) return;
    this.overlay.show([item], { ms: 1100 });
    if (lead > 0) await new Promise((r) => setTimeout(r, lead));
  }

  // An element number checked against the name the planner meant. A mismatch (it misread the list) is put right by the
  // name, when exactly one element in the list has it; otherwise it throws and nothing is done.
  #resolveId(a, obs) {
    let id = a.id, fixed = '';
    const el = obs.elements[id - 1];
    const want = norm(a.name);
    if (want && (!el || !sameName(el, want))) {
      const same = obs.elements.filter((e) => sameName(e, want) && (!a.type || e.type === a.type));
      if (same.length !== 1) throw new Error(`element ${a.id} is ${el ? `${el.type} "${el.name}"` : 'not in the list'}, not "${a.name}", and the list has ${same.length} elements named "${a.name}", so nothing was clicked`);
      id = same[0].i;
      fixed = `[${a.id}] was "${el?.name ?? '?'}", so it used [${id}] "${same[0].name}" by name`;
    }
    if (!obs.elements[id - 1]) throw new Error(`there is no element ${id} in the list`);
    return { id, el: obs.elements[id - 1], fixed };
  }

  // ---------------- teaching ----------------
  // One step: the planner's first action is shown (never done), then it waits for the user to do something.
  async #teachStep(actions, obs, say) {
    const a = actions.find((x) => x && x.do !== 'wait_for');
    if (!a) return [{ what: '(no step)', ok: false, note: 'you gave no step to show; give the one next action' }];
    const what = `show the user: ${describe(a, obs)}`;
    if (a.do === 'look') { // looking is the agent's own job, not the user's
      try { return [{ what: describe(a, obs), ok: true, note: await this.#one(a, obs) }]; }
      catch (e) { return [{ what: describe(a, obs), ok: false, note: e.message }]; }
    }
    let item;
    try { item = await this.#target(a, obs, say); }
    catch (e) { return [{ what, ok: false, note: `could not show it: ${e.message}` }]; }
    this.overlay?.show([item], { ms: 0 });
    this.emit('teach', { action: a, item, say });
    const r = await this.#awaitUser(obs);
    this.overlay?.clear();
    if (r.stopped) return [{ what, ok: false, note: 'the user spoke before doing it' }];
    if (r.timeout) return [{ what, ok: false, gaveUp: true, note: `nothing was done for ${Math.round(this.teachWaitMs / 1000)} s, so the lesson stopped` }];
    return [{ what, ok: true, note: `shown; the user then ${r.inputs} (${r.clicks} click${r.clicks === 1 ? '' : 's'}, ${r.keys} key press${r.keys === 1 ? '' : 'es'}) and the screen settled; check the new state` }];
  }

  // What to draw for an action, without doing it. The planner's "say" is the caption (it is the instruction).
  async #target(a, obs, say) {
    const label = say || describe(a, obs);
    switch (a.do) {
      case 'click': {
        if (a.id != null) { const { el } = this.#resolveId(a, obs); return { kind: 'target', teach: true, at: [el.cx, el.cy], box: [el.x, el.y, el.w, el.h], label }; }
        const e = await this.eh.find(String(a.name ?? ''), { type: a.type }).catch(() => null);
        return e ? { kind: 'target', teach: true, at: [e.cx, e.cy], box: [e.x, e.y, e.w, e.h], label } : { kind: 'caption', teach: true, label };
      }
      case 'click_at': {
        const f = await this.eh.front();
        const p = this.#offEdges(await this.#see(f, String(a.target ?? '')));
        return { kind: 'target', teach: true, at: [p.x, p.y], label };
      }
      case 'drag': {
        const f = await this.eh.front();
        const from = this.#offEdges(asPoint(a.from) ?? await this.#see(f, String(a.from ?? '')));
        const to = this.#offEdges(asPoint(a.to) ?? await this.#see(f, String(a.to ?? '')));
        return { kind: 'drag', teach: true, at: [from.x, from.y], to: [to.x, to.y], label };
      }
      case 'scroll': { const el = a.id != null ? obs.elements[a.id - 1] : null; return { kind: 'caption', teach: true, at: el ? [el.cx, el.cy] : null, label }; }
      case 'key': return { kind: 'caption', teach: true, label: say || 'Press', keys: say ? undefined : String(a.keys ?? '') };
      default: return { kind: 'caption', teach: true, at: a.do === 'type' ? this.lastAt : null, label };
    }
  }

  // Waits for the user to do the step: a click, wheel turn or key press (from eyes-hands' input hook, so a hover or a
  // clock ticking elsewhere doesn't count), then for the screen to go still for 1.2 s (they may click twice, or type a
  // whole word). Gives up after teachWaitMs with nothing done. A spoken line ends the wait at once.
  async #awaitUser(obs) {
    const { eh } = this;
    let clicks = 0, keys = 0, last = 0;
    const on = (m) => { if (m.kind === 'key') keys++; else clicks++; last = performance.now(); if (m.at) this.lastAt = m.at; };
    eh.on('user_input', on);
    await eh.watch(true);
    try {
      const t0 = performance.now();
      while (!last) {
        if (this.heard.length || this.stopped) return { stopped: true };
        if (performance.now() - t0 > this.teachWaitMs) return { timeout: true };
        await new Promise((r) => setTimeout(r, 100));
      }
      // Done when there has been no input for 1.2 s and the screen is still (at most 20 s more).
      await eh.changed();
      const t1 = performance.now();
      let still = 0;
      while (performance.now() - t1 < 20_000) {
        if (this.heard.length || this.stopped) return { stopped: true };
        await new Promise((r) => setTimeout(r, 150));
        const c = await eh.changed();
        still = c.changed <= 0.001 ? still + 1 : 0;
        if (performance.now() - last >= 1200 && still >= 3) break;
      }
      const inputs = clicks && keys ? 'clicked and typed' : clicks ? 'clicked' : 'pressed keys';
      return { did: true, clicks, keys, inputs };
    } finally {
      eh.off('user_input', on);
      await eh.watch(false).catch(() => {});
    }
  }

  // A point on or just outside the edge of a picture area (a canvas, a game window) is moved 24 px inside it. The
  // edges are where canvases and windows have their resize handles: twice a drag "from the left edge of the canvas"
  // landed 7 px outside Paint's canvas and resized it instead of drawing (2026-12-16). Points well away are left alone.
  #offEdges(p) {
    if (!p) return p;
    const M = 24;
    for (const [x, y, w, h] of this.pictureRects ?? []) {
      if (w < 4 * M || h < 4 * M) continue;
      if (p.x < x - M || p.x > x + w + M || p.y < y - M || p.y > y + h + M) continue; // not near this area
      const nx = Math.min(Math.max(p.x, x + M), x + w - M), ny = Math.min(Math.max(p.y, y + M), y + h - M);
      if (nx !== p.x || ny !== p.y) return { ...p, x: nx, y: ny, moved: `moved from ${p.x},${p.y} to ${M} px inside the picture area's edge` };
      return p;
    }
    return p;
  }

  // What a vision click or drag did to the screen, from the change-watcher: nothing at all usually means it missed.
  // (The watcher compares 160-px-wide thumbnails, so very small changes may not show.)
  async #watch(fn) {
    await this.eh.changed(); // baseline
    await fn();
    await new Promise((r) => setTimeout(r, 250));
    const c = await this.eh.changed();
    this.drift = (this.drift ?? 0) + (Number(c.changed) || 0);
    if (c.changed <= 0.0002) return 'the screen did not change, so it probably missed';
    const b = c.box;
    return `the screen changed (${(c.changed * 100).toFixed(1)}% of it${b ? `, around ${b[0]},${b[1]} to ${b[0] + b[2]},${b[1] + b[3]}` : ''})`;
  }

  // Finds a described thing on the window in front with the vision model. A point outside the window is refused.
  async #see(front, target) {
    if (!this.vision) throw new Error('there is no vision model in this run');
    if (!target) throw new Error('nothing to look for was given');
    // Reuse the last picture of this window while the screen has barely changed since (under 2% of it in all, by the
    // change-watcher after each vision action; a shape changing colour is ~0.4%): the model has already read that
    // picture, so a point takes ~0.15 s instead of reading a new one (~1.9 s while the planner shares the card).
    // Anything bigger (a new page, a dialog) means a new picture; things that appear only after a click are in the
    // next round anyway (the planner splits its batch there), and every round starts with a new picture.
    const key = front.rect.join(',');
    const reuse = this.lastShot && this.lastShot.hwnd === front.hwnd && this.lastShot.rect === key && (this.drift ?? 0) < 0.02;
    const shot = reuse ? this.lastShot.shot : await this.vision.shoot(this.eh, front.rect);
    if (!reuse) { this.lastShot = { shot, hwnd: front.hwnd, rect: key }; this.drift = 0; }
    // One look on the whole window. (The close-up second look was measured worse: 26/30 against 30/30, see STEP-5-VISION.md.)
    const p = await this.vision.point(shot, target);
    const [rx, ry, rw, rh] = shot.region;
    if (p.x < rx || p.y < ry || p.x >= rx + rw || p.y >= ry + rh) throw new Error(`the vision model pointed outside the window for "${target}"`);
    return p;
  }

  // Starts something, then waits (up to 8 s) for a new window, or an open window whose title changed (Notepad opens
  // files as tabs in its one window), and brings it to the front.
  async #open(app, args) {
    const { eh } = this;
    if (!app) throw new Error('open needs "app"');
    const before = new Map((await eh.windows()).map((w) => [w.hwnd, w.title]));
    await eh.launch(app, args);
    const t0 = Date.now();
    while (Date.now() - t0 < 8000) {
      if (this.stopped) throw Object.assign(new Error(this.stopped), { stopped: true });
      await new Promise((r) => setTimeout(r, 100));
      const now = await eh.windows();
      const hit = now.find((w) => !before.has(w.hwnd)) ?? now.find((w) => before.get(w.hwnd) !== w.title);
      if (hit) { await eh.focus(hit.hwnd); return `"${hit.title}" is in front after ${Date.now() - t0} ms`; }
    }
    throw new Error(`started "${app}" but no new window appeared in 8 s`);
  }
}

// Names as the planner writes them back: any case, quotes or not, sometimes with the type in front
// ('Edit "File name:"'). Longer names may be shortened ("Save as" for "Save as..."); short ones must match exactly,
// so "One" is never taken for "Done".
// ---- workflow steps from what the agent did (same shape as src/workflows.js records) ----
function winOf(w) { return w ? { hwnd: w.hwnd, process: w.process, title: w.title, class: w.class, rect: w.rect } : null; }
function relIn(at, r) { return at && r && r[2] > 0 && r[3] > 0 ? [+((at[0] - r[0]) / r[2]).toFixed(4), +((at[1] - r[1]) / r[3]).toFixed(4)] : null; }
function execClick(f, el, at, opts) {
  const s = { do: 'click', button: opts.button, ...(opts.double ? { double: true } : {}), win: winOf(f), el: el ? { name: el.name ?? '', type: el.type, aid: el.aid ?? '', w: el.w, h: el.h } : null, rel: relIn(at ?? (el ? [el.cx, el.cy] : null), f?.rect) };
  if (el && at && el.w > 0 && el.h > 0) s.off = [+((at[0] - el.x) / el.w).toFixed(3), +((at[1] - el.y) / el.h).toFixed(3)];
  return s;
}

function clickWord(a) { return `${a.double ? 'Double-clicking' : a.button === 'right' ? 'Right-clicking' : 'Clicking'}`; }
function clip(s, n) { s = String(s ?? '').replace(/\n/g, '⏎'); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function norm(s) { return String(s ?? '').toLowerCase().replace(/["“”'‘’]/g, '').replace(/\s+/g, ' ').trim(); }

// A drag end given as screen pixels: [x,y], {x,y} or "x,y". Anything else is a description for the vision model.
function asPoint(v) {
  if (Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(+n))) return { x: Math.round(+v[0]), y: Math.round(+v[1]) };
  if (v && typeof v === 'object' && Number.isFinite(+v.x) && Number.isFinite(+v.y)) return { x: Math.round(+v.x), y: Math.round(+v.y) };
  const m = typeof v === 'string' && v.trim().match(/^\(?\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)?$/);
  return m ? { x: Math.round(+m[1]), y: Math.round(+m[2]) } : null;
}
function sameName(el, want) {
  const name = norm(el.name), typed = `${norm(el.type)} ${name}`;
  if (want === name || want === typed) return true;
  return want.length >= 4 && name.length >= 4 && (name.startsWith(want) || want.startsWith(name));
}

// Where Windows' element list has nothing: the whole window when it lists almost nothing (a game, an app drawn on
// its own), or a large area (a third of the window or more) that is a pane, picture, group or custom control with
// no listed element inside it (a canvas, a video, a remote desktop). Null when the list covers the window.
function pictureAreas(front, t) {
  const r = front.rect; if (!r) return null;
  const area = r[2] * r[3];
  if (t.count < 6) return { whole: true, rects: [r], what: `this window lists only ${t.count} element${t.count === 1 ? '' : 's'}; it is ${r[2]}x${r[3]} at ${r[0]},${r[1]}` };
  const inside = (o, e) => o.cx >= e.x && o.cx <= e.x + e.w && o.cy >= e.y && o.cy <= e.y + e.h;
  // Not "Document": a text document (Notepad's editor) lists nothing inside either, but its text is readable and typed
  // into by keyboard, so it is no picture (measured: Notepad set it off in the step-3 tasks).
  const blank = t.elements.filter((e) => /^(Pane|Custom|Image|Group)$/.test(e.type) && e.w * e.h >= area / 3
    && !t.elements.some((o) => o !== e && inside(o, e)));
  if (!blank.length) return null;
  return { whole: false, areas: blank.map((e) => e.i), rects: blank.map((e) => [e.x, e.y, e.w, e.h]), what: blank.map((e) => `[${e.i}] ${e.type} "${e.name}" from ${e.x},${e.y} to ${e.x + e.w},${e.y + e.h} has no elements inside it`).join('; ') };
}

function describe(a, obs) {
  switch (a.do) {
    case 'click': {
      const how = `${a.double ? 'double-' : ''}${a.button === 'right' ? 'right-' : ''}click`;
      if (a.id != null) { const e = obs.elements[a.id - 1]; return `${how} [${a.id}]${e ? ` ${e.type} "${e.name}"` : ''}`; }
      return `${how} "${a.name}"${a.type ? ` ${a.type}` : ''}`;
    }
    case 'type': return `type ${JSON.stringify(String(a.text ?? '')).slice(0, 80)}`;
    case 'key': return `key ${a.keys}`;
    case 'open': return `open ${a.app}${a.args ? ' ' + a.args : ''}`;
    case 'focus': return `focus "${a.window}"`;
    case 'wait_for': return `wait for "${a.name}"`;
    case 'scroll': return `scroll ${a.clicks}${a.id != null ? ` over [${a.id}]` : ''}`;
    case 'click_at': return `${a.double ? 'double-' : ''}${a.button === 'right' ? 'right-' : ''}click_at "${a.target}"`;
    case 'drag': return `drag ${JSON.stringify(a.from)} to ${JSON.stringify(a.to)}`;
    case 'look': return `look: ${a.question}`;
    default: return JSON.stringify(a).slice(0, 80);
  }
}
