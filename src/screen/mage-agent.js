// The loop for Mage-VL-Cowork (planner.js "mage"), in the model's own format, as Microsoft's harness drives it
// (github.com/microsoft/Mage, mage_vl_cowork/osworld_eval/mm_agents/mage_hybrid_agent.py, read 2026-12-16):
//   - the system prompt is theirs, word for word (mage-system.txt);
//   - each round the model gets a picture of the screen and the instruction, and answers
//       <think>...</think>  Action: one sentence  <tool_call>{"name":"computer_use"|"bash","arguments":{...}}</tool_call>
//     with coordinates in 0-999 across and down the picture;
//   - a computer_use answer is followed by a new picture, a bash answer by the command's output (cut at 5,000 chars);
//   - working memory: the last 3 rounds in full with at most 3 pictures (older pictures "collapsed"), every round
//     before that as its one-line "Action:" in "Previous actions".
// Two things are Jarvis's own:
//   - The picture is the window in front (scaled to fit 1920x1080, what Mage was trained on), not the whole screen:
//     the 5120x1440 screen squeezed to 1920 wide was too small to read (tested 2026-12-16). Clicks are mapped back
//     onto that window.
//   - Mage was trained to open every task with a "take a screenshot" step (tested: it did, on every task). That step
//     is filled in already, with the picture as its answer, so the first round is a real action (~3 s saved).
// Mage's own bash tool is not run here: commands are the hybrid's command channel (hybrid.js), written by Jarvis's
// brain and checked by PowerShell's parser. A bash call gets that answer back as its output, and Mage goes on on
// the screen.
//
// Same outside as agent.js (screen.js and player.js use either): run(task, {teach}), redirect(text), stopped/abort,
// events plan/step/teach/settle/redirect, and a result { task, teach, ok, say|failed|stopped, ms, rounds, actions,
// redirects } whose ok steps carry "exec" for workflows.js.
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOGS } from './paths.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MAGE_SYSTEM = readFileSync(path.join(HERE, 'mage-system.txt'), 'utf8');
const SHOT = path.join(LOGS, 'mage-shot.png');
const FIRST = '<think>\nI am at the first step and need to see the current screen before acting.\n</think>\n\nAction: Take a screenshot of the current screen.\n\n<tool_call>\n{"name": "computer_use", "arguments": {"action": "screenshot"}}\n</tool_call>';
const CLICKS = new Set(['click', 'double_click', 'triple_click']);
const CONTAINERS = new Set(['Document', 'Pane', 'Window', 'Group', 'Custom']); // too big to name what was clicked
const NO_BASH ='Not run: on this PC commands are done before the screen is used. Do this on the screen, or terminate.';
// Mage was trained on Ubuntu desktops: without this it pressed Ctrl+Alt+T for a terminal and clicked for a GNOME top
// bar, which minimized Chrome (tested 2026-12-16).
// The rest (2026-12-17): asked to look or read, it clicked and pressed keys to "look"; and a Discord stream of Draco's
// Ubuntu desktop on Travis's screen was worked as if it were this PC (the Windows key, "Activities"). Looking has its
// own way with no hands now (look.js); this is the net for a look that still reaches the screen model.
// A window gone under the helper (closed, or Windows' Search shutting after a pick): see #look.
const GONE_WINDOW = /handle is invalid|invalid window handle|window (?:is )?(?:gone|closed)/i;
// (2026-12-20: with the old note it still hunted for "Activities" and an app grid, pressed alt+F2 and opened Photos'
// Edit, Codex and Xbox looking for Paint: how a program is opened on Windows is now said outright.)
const WINDOWS_NOTE = 'This is a Windows 11 PC, not Ubuntu: there is no Ctrl+Alt+T shortcut, no top bar menu, no Activities button, no app grid and no alt+F2. To open a program, press the Windows key (key super), type its name, wait a moment, then press Enter. Only the window in the picture is shown. If the task only asks to look, see, read, check or describe, do not click, type, scroll or press keys: terminate at once with what you see in msg_to_user. A window showing another computer\'s screen (a Discord stream or screen share, a video call, a remote desktop, a video) is only a picture of that computer: never click, type or press keys on it to work that computer.';
const KEYS = { arrowdown: 'down', arrowup: 'up', arrowleft: 'left', arrowright: 'right', control: 'ctrl', return: 'enter', escape: 'esc',
  cmd: 'win', command: 'win', meta: 'win', super: 'win', option: 'alt', del: 'delete', pgdn: 'pagedown', pgup: 'pageup' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class MageAgent extends EventEmitter {
  // historyN / imagesToKeep: Microsoft's settings for the hybrid agent (3 and 3).
  constructor({ eh, planner, overlay = null, maxRounds = 15, leadMs = 80, teachWaitMs = 120_000, historyN = 3, imagesToKeep = 3 }) {
    super();
    Object.assign(this, { eh, planner, overlay, maxRounds, leadMs, teachWaitMs, historyN, imagesToKeep });
    this.stopped = null;
    this.running = false;
    this.heard = [];
    this.abort = null;
    eh.on('took_over', () => { this.stopped = 'you moved the mouse, so it stopped'; this.abort?.abort(); });
    eh.on('ended', () => { this.stopped = 'you pressed Esc twice, so it stopped'; this.abort?.abort(); });
  }

  redirect(text) {
    if (!this.running) return false;
    this.heard.push(String(text));
    this.abort?.abort();
    this.emit('redirect', { text });
    return true;
  }

  async run(task, { teach } = {}) {
    const { eh } = this;
    const t0 = performance.now();
    this.stopped = null;
    this.heard = [];
    this.running = true;
    this.teach = !!teach; // the brain says teach (the screen tool's "teach" action)
    if (!this.teach) await eh.session(true);
    this.overlay?.mode(this.teach ? 'teach' : 'work', this.teach ? 'Teaching: do each step yourself · say "stop" to end' : 'Working · move the mouse to take over · Esc Esc ends');
    // Mage's memory: its replies, their one-line actions, and what each round was given (a picture or bash output).
    this.responses = [FIRST];
    this.summaries = ['Take a screenshot of the current screen.'];
    this.inputs = [{ kind: 'none' }];
    this.lastTool = 'computer_use';
    this.bashOut = '';
    this.note = null;
    this.startTitle = null;
    this.lastSpot = null; // the last round's click points (in 16-px cells), so a click is never repeated by accident
    const said = [];
    const rounds = [];
    let result = null, empty = 0;
    let limit = this.teach ? Math.max(this.maxRounds, 30) : this.maxRounds;
    try {
      for (let n = 1; n <= limit && !result; n++) {
        if (this.stopped) { result = { ok: false, stopped: this.stopped }; break; }
        if (this.heard.length) { said.push(...this.heard.splice(0)); limit = Math.max(limit, n + this.maxRounds - 1); }
        const tl = performance.now();
        const input = this.lastTool === 'bash' ? { kind: 'bash', data: this.bashOut } : await this.#look();
        // The window the task started on is named in the instruction, so "this channel", "this page" have something to
        // point at (tested 2026-12-16: "the Home tab of this channel" on News24's page went to Travis's own channel).
        // Named once, from the first picture, so the instruction stays the same all task and the engine's cache holds.
        this.startTitle ??= input.title || null;
        const instruction = this.#instruction(task, said);
        if (this.note && input.kind === 'image') input.note = this.note;
        this.note = null;
        const look_ms = performance.now() - tl;
        const messages = this.#messages(instruction, input);
        this.abort = new AbortController();
        let reply;
        try { reply = await this.planner.complete(messages, { maxTokens: 1024, signal: this.abort.signal }); }
        catch (e) {
          if (this.stopped) { result = { ok: false, stopped: this.stopped }; break; }
          if (this.heard.length) { this.emit('plan', { n, say: '(you spoke, so that thought was dropped)', actions: [], ms: performance.now() - tl, look_ms }); n--; continue; }
          throw e;
        } finally { this.abort = null; }
        if (this.stopped) { result = { ok: false, stopped: this.stopped }; break; }
        if (this.heard.length) { n--; continue; } // spoke just as the answer came: look again with the new line

        const action = actionLine(reply.text);
        const calls = toolCalls(reply.text);
        const names = new Set(calls.map((c) => c.name));
        const round = { n, look_ms, front: input.title ?? null, picture: input.region ?? null, planner_ms: reply.ms, prompt_tokens: reply.prompt_tokens,
          cached_tokens: reply.cached_tokens, out_tokens: reply.out_tokens, reply: { action, calls }, steps: [] };
        rounds.push(round);
        this.responses.push(reply.text);
        this.summaries.push(action || (calls.length ? summarize(calls) : 'No executable action'));
        this.inputs.push(input);

        const done = calls.find((c) => c.name === 'computer_use' && c.arguments?.action === 'terminate');
        if (done) {
          const a = done.arguments;
          this.emit('plan', { n, say: a.msg_to_user ?? action, actions: [], ms: reply.ms, look_ms, done: true, failed: a.status === 'failure' ? (a.msg_to_user || action) : null, teach: this.teach });
          result = a.status === 'failure' ? { ok: false, failed: a.msg_to_user || action || 'it could not be done' } : { ok: true, say: a.msg_to_user || '' };
          break;
        }
        if (!calls.length || names.size !== 1 || ![...names].every((x) => x === 'computer_use' || x === 'bash')) {
          this.emit('plan', { n, say: '(no action in the reply)', actions: [], ms: reply.ms, look_ms });
          this.lastTool = 'computer_use';
          if (++empty >= 3) { result = { ok: false, failed: 'the model gave no action three times in a row' }; break; }
          continue;
        }
        empty = 0;
        this.emit('plan', { n, say: action, actions: calls.map((c) => c.arguments), ms: reply.ms, look_ms, teach: this.teach });
        if (action && !this.teach) this.overlay?.mode('work', action);

        if (names.has('bash')) {
          this.lastTool = 'bash';
          this.bashOut = NO_BASH;
          round.steps.push({ what: `bash, not run: ${String(calls[0].arguments?.command ?? '').slice(0, 120)}`, ok: false, skipped: true });
          continue;
        }

        this.lastTool = 'computer_use';
        if (this.teach) {
          round.steps = await this.#teachStep(calls[0].arguments ?? {}, input, action);
          if (round.steps.some((s) => s.gaveUp)) result = { ok: false, failed: round.steps.find((s) => s.gaveUp).note };
          continue;
        }
        for (const c of calls.slice(0, 15)) {
          const a = c.arguments ?? {};
          if (this.stopped) { round.steps.push({ what: describe(a, input), ok: false, stopped: true, note: this.stopped }); break; }
          // Never the same click twice by accident: Mage checks its work by clicking what it just clicked again
          // ("Mark the task complete" with a click on Solonaras a second time, tested 2026-12-16). A click on the
          // spot clicked last round (within 16 px) is not done; Mage is told so with its next picture.
          if (CLICKS.has(String(a.action)) && this.lastSpot?.length) {
            let cell = null; try { cell = this.#px(a.coordinate, input).map((v) => Math.round(v / 16)); } catch { /* no point: #one reports it */ }
            if (cell && this.lastSpot.some(([x, y]) => Math.abs(x - cell[0]) <= 1 && Math.abs(y - cell[1]) <= 1)) {
              round.steps.push({ what: `${describe(a, input)} (not done: the same spot was clicked last step)`, ok: false, skipped: true });
              this.note = 'That spot was already clicked in the previous step, so it was not clicked again. If the task is done, terminate; if not, do something else.';
              continue;
            }
          }
          if (this.heard.length) { round.steps.push({ what: describe(a, input), ok: false, note: 'not done: the user spoke, so the rest was dropped' }); break; }
          const s = performance.now();
          try {
            this.exec = null; this.what = null; this.clickAt = null;
            const note = await this.#one(a, input, action);
            round.steps.push({ what: this.what ?? describe(a, input), ok: true, ms: performance.now() - s, note, ...(this.clickAt ? { at: this.clickAt } : {}), ...(this.exec ? { exec: this.exec } : {}) });
          } catch (e) {
            round.steps.push({ what: this.what ?? describe(a, input), ok: false, ms: performance.now() - s, note: e.message, stopped: !!e.stopped });
            this.emit('step', round.steps.at(-1));
            break;
          }
          this.emit('step', round.steps.at(-1));
        }
        round.settle = await this.#settle().catch((e) => { if (GONE_WINDOW.test(String(e?.message))) return { moved: true, gone: true }; throw e; });
        if (round.steps.some((s) => s.stopped)) { result = { ok: false, stopped: this.stopped ?? round.steps.find((s) => s.stopped).note }; break; }
        // Going round in circles: tested 2026-12-16, "open the Home tab" clicked one spot four rounds running with
        // nothing to show for it. A round that changed nothing on the screen is told so with its next picture. A click
        // repeated from the round before is not done (above); asked for again in the next round too, the task ends
        // (what was clicked is in the result, so it is reported as done, not done again).
        this.lastSpot = round.steps.filter((s) => s.ok && s.at).map((s) => s.at.map((v) => Math.round(v / 16)));
        if (!round.settle.moved && !this.note) this.note = 'Nothing on the screen changed after that action.';
        round.repeated = round.steps.some((s) => s.skipped);
        if (round.repeated && round.steps.every((s) => s.skipped || !s.ok)) {
          if (rounds.at(-2)?.repeated) { result = { ok: false, failed: 'it kept asking to click again what it had already clicked, so it stopped there rather than click it twice' }; break; }
          this.lastSpot = rounds.at(-2)?.steps.filter((s) => s.ok && s.at).map((s) => s.at.map((v) => Math.round(v / 16))) ?? null; // still the same spot next round
        }
      }
      if (!result) result = { ok: false, failed: `not finished after ${limit} rounds` };
    } catch (e) {
      // An error between rounds ends the task as a failure that keeps its rounds, so what was done is reported and
      // not done again (agent.js has the story).
      result = this.stopped ? { ok: false, stopped: this.stopped }
        : { ok: false, failed: `an error: ${e?.message || e?.name || String(e) || 'with no message'}`, error: String(e?.stack ?? e).slice(0, 1200) };
    } finally {
      this.running = false;
      this.overlay?.clear(); this.overlay?.mode(null);
      await eh.session(false).catch(() => {});
    }
    const ms = performance.now() - t0;
    const actions = rounds.reduce((a, r) => a + r.steps.length, 0);
    return { task, teach: this.teach, planner: 'mage', ...result, ms, rounds, actions, redirects: said };
  }

  #instruction(task, said) {
    let s = String(task);
    for (const line of said) s += `\nThe user then said: "${line}" (their newest words come last: they may change, correct, add to or cancel the task; to cancel, terminate).`;
    if (this.teach) s += '\nTeaching: the user does every step; each reply is the one next step to show them.';
    if (this.startTitle) s += `\n(When the task started, the window in the picture was “${this.startTitle}”; "this" in the task means what is on it.)`;
    return `${s}\n(${WINDOWS_NOTE})`;
  }

  // ---------------- eyes ----------------
  // A picture of the window in front, scaled to fit 1920x1080. When nothing usable is in front (the desktop, a tiny
  // window), the whole screen.
  // A window that closes while it is being looked at (Windows' Search, which shuts the moment an app is picked from it)
  // answers "The handle is invalid." Found 2026-12-20: that ended a whole task as an error right after the click that
  // opened Paint. Now it looks again a moment later, and at the whole screen if the window in front still can't be read.
  async #look() {
    try { return await this.#lookOnce(); }
    catch (e) {
      if (!GONE_WINDOW.test(String(e?.message))) throw e;
      await new Promise((r) => setTimeout(r, 400));
      try { return await this.#lookOnce(); }
      catch (e2) { if (!GONE_WINDOW.test(String(e2?.message))) throw e2; return this.#lookOnce(true); }
    }
  }

  async #lookOnce(wholeScreen = false) {
    const { eh } = this;
    const front = wholeScreen ? null : await eh.front();
    let region = front?.rect ? clip(front.rect, await this.#screen()) : null;
    if (!region || region[2] < 200 || region[3] < 150) region = await this.#screen();
    const [, , w, h] = region;
    const s = Math.min(1, 1920 / w, 1080 / h);
    await eh.capture(SHOT, 0, { region, outW: Math.round(w * s), outH: Math.round(h * s) });
    return { kind: 'image', data: readFileSync(SHOT).toString('base64'), region, hwnd: front?.hwnd ?? null, title: front?.title ?? '', win: front };
  }

  async #screen() {
    if (this.screenRect) return this.screenRect;
    // eyes-hands answers { width, height, virtual: [x, y, w, h] } (the whole desktop across monitors)
    const s = (await this.eh.call('screen')).screen ?? {};
    const v = Array.isArray(s.virtual) && s.virtual.length === 4 ? s.virtual : [0, 0, s.width ?? 1920, s.height ?? 1080];
    return (this.screenRect = v.map(Number));
  }

  // After actions: first wait for the screen to start changing (a page fetching its next view stays still for a moment
  // after the click; looking then showed the old page and Mage clicked the same tab twice, tested 2026-12-16), at most
  // 1.2 s, then for it to go still (as agent.js), at most 2 s more.
  async #settle() {
    const t0 = performance.now();
    await this.eh.changed();
    let moved = false;
    while (performance.now() - t0 < 1200) {
      await sleep(40);
      if ((await this.eh.changed()).changed > 0.001) { moved = true; break; }
    }
    const t1 = performance.now();
    let quiet = 0;
    while (performance.now() - t1 < 2000) {
      await sleep(40);
      const c = await this.eh.changed();
      quiet = c.changed <= 0.001 ? quiet + 1 : 0;
      if (quiet >= (moved ? 4 : 2) && performance.now() - t0 >= 150) break; // a page that moved gets 160 ms of stillness
    }
    const ms = performance.now() - t0;
    this.emit('settle', { ms, moved, still: quiet >= 2 });
    return { ms, moved, still: quiet >= 2 };
  }

  // ---------------- what Mage reads ----------------
  // As MAGEHybridAgent._build_messages: the last historyN rounds in full, pictures only for the last imagesToKeep
  // rounds that had one, earlier rounds as "Step n: <action>".
  #messages(instruction, current) {
    const cur = this.responses.length + 1;
    const all = [...this.inputs, current];
    const start = Math.max(1, cur - this.historyN);
    const prev = this.summaries.slice(0, start - 1).map((s, i) => `Step ${i + 1}: ${s}`).join('\n') || 'None';
    const imageSteps = [];
    for (let k = start; k <= cur; k++) if (all[k - 1].kind === 'image') imageSteps.push(k);
    const keep = new Set(imageSteps.slice(-this.imagesToKeep));
    const img = (b64) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${b64}` } });
    const first = all[start - 1];
    const lead = (tool) => `Please generate the next move according to the ${tool === 'bash' ? 'tool output' : 'UI screenshot'}, instruction and previous actions.\n\nInstruction: ${instruction}\n\nPrevious actions:\n${prev}`;
    let firstContent;
    if (first.kind === 'bash') firstContent = `${lead('bash')}\n\n<tool_response>\n${first.data}\n</tool_response>`;
    else if (first.kind === 'image' && keep.has(start)) firstContent = [img(first.data), { type: 'text', text: '\n' + lead('computer_use') }];
    else firstContent = '[This screenshot has been collapsed.]\n' + lead('computer_use');
    const messages = [{ role: 'system', content: MAGE_SYSTEM }, { role: 'user', content: firstContent }];
    for (let k = start; k < cur; k++) {
      messages.push({ role: 'assistant', content: this.responses[k - 1] });
      const inp = all[k];
      if (inp.kind === 'bash') messages.push({ role: 'user', content: `<tool_response>\n${inp.data}\n</tool_response>` });
      else if (keep.has(k + 1)) messages.push({ role: 'user', content: [{ type: 'text', text: '<tool_response>\n' }, img(inp.data), { type: 'text', text: `\n${inp.note ? inp.note + '\n' : ''}</tool_response>` }] });
      else messages.push({ role: 'user', content: '<tool_response>\n[This screenshot has been collapsed.]\n</tool_response>' });
    }
    return messages;
  }

  // ---------------- hands ----------------
  // A 0-999 point on the picture, as a screen pixel (as Microsoft's _norm_to_px, onto the window's own pixels).
  #px(c, input) {
    if (!Array.isArray(c) || c.length !== 2 || !c.every((v) => Number.isFinite(+v))) throw new Error('the action has no point');
    const [x, y, w, h] = input.region;
    const cx = Math.max(0, Math.min(999, +c[0])), cy = Math.max(0, Math.min(999, +c[1]));
    return [Math.round(x + cx / 999 * (w - 1)), Math.round(y + cy / 999 * (h - 1))];
  }

  // The element of the window's own list under a point (smallest one), for the log, the overlay and workflows.
  async #elementAt(at, input) {
    if (!input.hwnd) return null;
    try {
      const t = await this.eh.tree(input.hwnd, 400);
      const hits = t.elements.filter((e) => e.w > 0 && e.h > 0 && at[0] >= e.x && at[0] <= e.x + e.w && at[1] >= e.y && at[1] <= e.y + e.h
        && !CONTAINERS.has(e.type));
      return hits.sort((a, b) => a.w * a.h - b.w * b.h)[0] ?? null;
    } catch { return null; }
  }

  async #one(a, input, action) {
    const { eh } = this;
    const win = winOf(input.win);
    switch (a.action) {
      case 'click': case 'double_click': case 'triple_click': {
        const at = this.#px(a.coordinate, input);
        this.clickAt = at;
        const button = a.button === 'right' ? 'right' : a.button === 'middle' ? 'middle' : 'left';
        const el = await this.#elementAt(at, input);
        const how = a.action === 'double_click' ? 'double-click' : a.action === 'triple_click' ? 'triple-click' : button === 'right' ? 'right-click' : 'click';
        this.what = el?.name ? `${how} ${el.type} "${el.name.slice(0, 80)}"` : `${how} at ${at.join(',')}${action ? ` (${action})` : ''}`;
        await this.#mark({ kind: 'target', at, ...(el ? { box: [el.x, el.y, el.w, el.h] } : {}), label: action || this.what });
        if (a.action === 'triple_click') { await eh.click(at[0], at[1]); await eh.click(at[0], at[1], { double: true }); }
        else await eh.click(at[0], at[1], { button, double: a.action === 'double_click' });
        this.exec = { do: 'click', button, ...(a.action === 'double_click' ? { double: true } : {}), win,
          el: el?.name ? { name: el.name, type: el.type, aid: el.aid ?? '', w: el.w, h: el.h } : null,
          ...(el?.name ? {} : { target: action || null }), rel: relIn(at, input.win?.rect ?? input.region) };
        return el ? `${el.type} "${el.name}" at ${at.join(',')}` : `at ${at.join(',')}`;
      }
      case 'move': { // hovering: the pointer is moved there (a scroll of 0 moves it and turns nothing)
        const at = this.#px(a.coordinate, input);
        await eh.scroll(0, at[0], at[1]);
        return `pointer at ${at.join(',')}`;
      }
      case 'drag': {
        const from = this.#px(a.start, input), to = this.#px(a.end, input);
        await this.#mark({ kind: 'drag', at: from, to, label: action || 'Dragging' });
        await eh.drag(from[0], from[1], to[0], to[1], { ms: 500 });
        this.exec = { do: 'drag', button: 'left', win, el: null, from: relIn(from, input.win?.rect ?? input.region), to: relIn(to, input.win?.rect ?? input.region) };
        return `from ${from.join(',')} to ${to.join(',')}`;
      }
      case 'type': {
        const text = String(a.text ?? '');
        await this.#mark({ kind: 'caption', label: `Typing “${clip60(text)}”` });
        const r = await eh.type(text);
        this.exec = { do: 'type', win, text };
        return `${r?.chars ?? text.length} chars`;
      }
      case 'keypress': {
        let keys = a.keys ?? a.key ?? [];
        if (!Array.isArray(keys)) keys = String(keys).split('+');
        keys = keys.map((k) => String(k).trim().toLowerCase()).filter(Boolean).map((k) => KEYS[k] ?? k);
        if (!keys.length) throw new Error('keypress with no keys');
        const combo = keys.join('+');
        await this.#mark({ kind: 'caption', label: 'Pressing', keys: combo });
        await eh.key(combo);
        this.exec = { do: 'key', win, keys: combo };
        return combo;
      }
      case 'scroll': {
        const at = a.coordinate ? this.#px(a.coordinate, input) : [input.region[0] + Math.round(input.region[2] / 2), input.region[1] + Math.round(input.region[3] / 2)];
        const notches = (v) => { const c = Math.round(v / 100); return c || (v > 0 ? 1 : -1); }; // Microsoft's: 100 per notch
        const sy = Math.round(+a.scroll_y || 0), sx = Math.round(+a.scroll_x || 0);
        if (!sy && !sx) throw new Error('scroll with no amount');
        await this.#mark({ kind: 'caption', at, label: action || `Scrolling ${sy < 0 ? 'down' : 'up'}` });
        if (sy) await eh.scroll(notches(sy), at[0], at[1]);
        // sideways (scroll_x): the hands have no sideways wheel, so it is reported back as not done
        if (sy) this.exec = { do: 'scroll', win, clicks: notches(sy), rel: relIn(at, input.win?.rect ?? input.region) };
        return `${sy ? `${notches(sy)} notches` : ''}${sx ? `${sy ? '; ' : ''}sideways scroll is not supported, not done` : ''} at ${at.join(',')}`;
      }
      case 'wait': { const s = Math.min(5, Math.max(0.1, +a.time || 1)); await sleep(s * 1000); return `${s} s`; }
      case 'screenshot': return 'looked';
      default: throw new Error(`unknown action "${a.action}"`);
    }
  }

  async #mark(item, lead = this.leadMs) {
    if (!this.overlay?.running || this.teach) return;
    this.overlay.show([item], { ms: 1100 });
    if (lead > 0) await sleep(lead);
  }

  // ---------------- teaching ----------------
  // The step is shown (an arrow to the spot, Mage's Action line as the caption and spoken), never done; then it waits
  // for the user to do something and the screen to go still, and looks again.
  async #teachStep(a, input, action) {
    const label = action || describe(a, input);
    let item;
    try {
      if (['click', 'double_click', 'triple_click', 'move'].includes(a.action)) {
        const at = this.#px(a.coordinate, input);
        const el = await this.#elementAt(at, input);
        item = { kind: 'target', teach: true, at, ...(el ? { box: [el.x, el.y, el.w, el.h] } : {}), label };
      } else if (a.action === 'drag') item = { kind: 'drag', teach: true, at: this.#px(a.start, input), to: this.#px(a.end, input), label };
      else item = { kind: 'caption', teach: true, label };
    } catch (e) { return [{ what: `show the user: ${label}`, ok: false, note: `could not show it: ${e.message}` }]; }
    this.overlay?.show([item], { ms: 0 });
    this.emit('teach', { action: a, item, say: label });
    const r = await this.#awaitUser();
    this.overlay?.clear();
    if (r.stopped) return [{ what: `show the user: ${label}`, ok: false, note: 'the user spoke before doing it' }];
    if (r.timeout) return [{ what: `show the user: ${label}`, ok: false, gaveUp: true, note: `nothing was done for ${Math.round(this.teachWaitMs / 1000)} s, so the lesson stopped` }];
    return [{ what: `show the user: ${label}`, ok: true, note: `shown; the user then ${r.inputs}` }];
  }

  async #awaitUser() {
    const { eh } = this;
    let clicks = 0, keys = 0, last = 0;
    const on = (m) => { if (m.kind === 'key') keys++; else clicks++; last = performance.now(); };
    eh.on('user_input', on);
    await eh.watch(true);
    try {
      const t0 = performance.now();
      while (!last) {
        if (this.heard.length || this.stopped) return { stopped: true };
        if (performance.now() - t0 > this.teachWaitMs) return { timeout: true };
        await sleep(100);
      }
      await eh.changed();
      const t1 = performance.now();
      let still = 0;
      while (performance.now() - t1 < 20_000) {
        if (this.heard.length || this.stopped) return { stopped: true };
        await sleep(150);
        const c = await eh.changed();
        still = c.changed <= 0.001 ? still + 1 : 0;
        if (performance.now() - last >= 1200 && still >= 3) break;
      }
      return { did: true, inputs: clicks && keys ? 'clicked and typed' : clicks ? 'clicked' : 'pressed keys' };
    } finally {
      eh.off('user_input', on);
      await eh.watch(false).catch(() => {});
    }
  }
}

// <tool_call>{...}</tool_call> blocks, or bare JSON lines naming a tool (as Microsoft's _extract_hybrid_tool_calls).
export function toolCalls(text) {
  const calls = [];
  const s = String(text);
  for (let from = 0; ;) {
    const a = s.indexOf('<tool_call>', from);
    if (a < 0) break;
    const b = s.indexOf('</tool_call>', a);
    if (b < 0) break;
    try { const o = JSON.parse(s.slice(a + '<tool_call>'.length, b).trim()); if (o && typeof o === 'object') calls.push(o); } catch { /* skipped */ }
    from = b + '</tool_call>'.length;
  }
  if (!calls.length) for (const line of s.split('\n')) {
    const l = line.trim();
    if (l.startsWith('{') && l.endsWith('}')) { try { const o = JSON.parse(l); if (o?.name === 'computer_use' || o?.name === 'bash') calls.push(o); } catch { /* skipped */ } }
  }
  return calls;
}

function summarize(calls) {
  const c = calls[0];
  if (c.name === 'bash') return 'Run the requested shell command.';
  const a = c.arguments?.action ?? '';
  return CLICKS.has(a) ? 'Click the target element.' : a === 'type' ? 'Type the requested text.' : a === 'keypress' ? 'Press the requested key(s).' : a === 'scroll' ? 'Scroll the page.' : 'Perform the action.';
}

function describe(a, input) {
  switch (a.action) {
    case 'click': case 'double_click': case 'triple_click': case 'move': return `${a.action.replace('_', '-')} at ${JSON.stringify(a.coordinate)} on "${input.title ?? ''}"`;
    case 'type': return `type ${JSON.stringify(String(a.text ?? '')).slice(0, 80)}`;
    case 'keypress': return `key ${[].concat(a.keys ?? a.key ?? []).join('+')}`;
    case 'scroll': return `scroll ${a.scroll_y ?? 0}`;
    case 'drag': return `drag ${JSON.stringify(a.start)} to ${JSON.stringify(a.end)}`;
    default: return JSON.stringify(a).slice(0, 80);
  }
}

function clip(r, s) {
  const x = Math.max(r[0], s[0]), y = Math.max(r[1], s[1]);
  const x2 = Math.min(r[0] + r[2], s[0] + s[2]), y2 = Math.min(r[1] + r[3], s[1] + s[3]);
  return x2 > x && y2 > y ? [x, y, x2 - x, y2 - y] : null;
}
function winOf(w) { return w ? { hwnd: w.hwnd, process: w.process, title: w.title, class: w.class, rect: w.rect } : null; }
function relIn(at, r) { return at && r && r[2] > 0 && r[3] > 0 ? [+((at[0] - r[0]) / r[2]).toFixed(4), +((at[1] - r[1]) / r[3]).toFixed(4)] : null; }
function clip60(s) { s = String(s ?? '').split('\n').join('⏎'); return s.length > 60 ? s.slice(0, 59) + '…' : s; }

// The one-sentence "Action: ..." line of a Mage reply.
function actionLine(text) {
  for (const line of String(text).split('\n')) {
    const l = line.trim();
    if (l.toLowerCase().startsWith('action:')) return l.slice('action:'.length).trim();
  }
  return '';
}
