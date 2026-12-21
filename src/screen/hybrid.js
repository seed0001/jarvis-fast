// The hybrid: every job on the PC can be done more than one way, and Jarvis learns which way is faster for which kind
// of job (Travis's design, 2026-12-16: "a combination of PowerShell and Vision ... it learns which is faster, which
// one it has to use for the different situations", plus the recorder).
//
// The ways ("channels"):
//   command  PowerShell that Jarvis's brain wrote for the job (open a page or search, a program, a folder, a settings
//            page; count, list, find, read). Runs in well under a second.
//   click    one thing in the window in front, by its own name in Windows' element list ("Solonaras", the "Home" tab).
//            The brain gives the name; Windows finds it and clicks it. ~0.1 s.
//   replay   what the screen did the last time it was asked for the same job, done again step by step (no looking).
//   vision   the screen model (Mage, mage-agent.js): looks at the window and clicks/types until done. Seconds; it can
//            do anything that has no command and no name.
//
// Learning: every try is kept (data/screen/hybrid.jsonl): the job's meaning (a bge-m3 embedding), the channel, whether
// it worked, how long it took. For a new job, the tries of the closest past jobs (by meaning) give, per channel, how
// often it worked and how long it took; the channel with the lowest expected time goes first (a failure costs its time
// plus the next channel's). Before there is any experience, each channel starts from a prior (PRIOR). When a channel
// fails, the next one is tried, and that failure is learned from too.
//
// Nothing here reads Travis's words with patterns: the brain understands them and hands over a command or a name;
// PowerShell's own parser says what a command does (ps-parse.js); Windows' element list says what is on the window.
import { spawn } from 'node:child_process';
import { readFileSync, appendFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DATA } from './paths.js';
import { kindOf } from './ps-parse.js';
import { embed } from '../recall.js';
import { fromAgentRun } from './workflows.js';

const DIR = path.join(DATA, 'hybrid');
const TRIES = path.join(DIR, 'tries.jsonl');
const REPLAYS = path.join(DIR, 'replays.json');
// Before any experience: how often each way works and how long it takes (ms), from today's measurements: commands and
// clicks by name ran in 0.1-0.5 s; Mage took 8-70 s a task.
const PRIOR = { command: { p: 0.85, ms: 800 }, click: { p: 0.85, ms: 300 }, replay: { p: 0.75, ms: 3000 }, vision: { p: 0.7, ms: 20000 } };
const PRIOR_WEIGHT = 1;      // the prior counts as one past try
const NEAR = 0.8;            // past jobs at least this close in meaning teach about this one
const SAME_JOB = 0.97;       // a replay is used only for (almost) the same words
const FAIL_EXTRA = 15000;    // a failed way also costs going on to the next one
const COMMAND_TIMEOUT = 60_000;
const UIA_TYPES = { tab: ['TabItem'], link: ['Hyperlink'], button: ['Button', 'SplitButton'], field: ['Edit', 'ComboBox'],
  box: ['Edit', 'ComboBox', 'CheckBox'], menu: ['MenuItem'], checkbox: ['CheckBox'], option: ['RadioButton', 'ListItem', 'MenuItem'],
  item: ['ListItem', 'TreeItem', 'DataItem', 'MenuItem'], video: ['Hyperlink'], image: ['Image', 'Hyperlink'] };
const CLICKABLE = new Set(['Button', 'SplitButton', 'Hyperlink', 'TabItem', 'MenuItem', 'ListItem', 'TreeItem', 'DataItem',
  'CheckBox', 'RadioButton', 'ComboBox', 'Edit', 'Image', 'Text']);

export class Hybrid {
  // hands(): the eyes-hands helper; vision(task, ctx): runs the screen model, { ok, text, r }; player(): the workflow
  // player (for replays); log(kind, obj).
  constructor({ hands, vision, player, log = () => {} }) {
    Object.assign(this, { hands, vision, player, log });
    mkdirSync(DIR, { recursive: true });
    this.tries = [];
    try { for (const line of readFileSync(TRIES, 'utf8').split('\n')) if (line.trim()) this.tries.push(JSON.parse(line)); } catch { /* none yet */ }
    try { this.replays = JSON.parse(readFileSync(REPLAYS, 'utf8')); } catch { this.replays = []; }
  }

  /** Does a job: { task, command?, click?, kind? } -> the result text for the brain. */
  async do({ task, command, click, kind }, ctx = {}) {
    const t0 = performance.now();
    const vec = await embed([String(task)]).then((v) => v[0]).catch((e) => { this.log('hybrid', { message: `no embedding (${e.message}); priors only` }); return null; });
    const replay = vec ? this.#replayFor(vec) : null;
    const ways = [];
    if (command && String(command).trim()) ways.push('command');
    if (click && String(click).trim()) ways.push('click');
    if (replay) ways.push('replay');
    ways.push('vision');
    const ranked = ways.map((w) => ({ w, ...this.#estimate(vec, w) })).sort((a, b) => a.cost - b.cost);
    this.log('hybrid', { message: `"${String(task).slice(0, 80)}": ${ranked.map((x) => `${x.w} ~${(x.cost / 1000).toFixed(1)} s (${x.n ? `${x.n} past` : 'prior'})`).join(', ')}` });

    const notes = [];
    for (const { w } of ranked) {
      if (ctx.signal?.aborted) { notes.push('stopped: the owner spoke'); break; }
      const ts = performance.now();
      let r;
      try {
        r = w === 'command' ? await this.#command(String(command))
          : w === 'click' ? await this.#click(String(click), kind)
          : w === 'replay' ? await this.#replay(replay)
          : await this.vision(notes.length ? `${task} (already tried: ${notes.join('; ')})` : String(task), ctx);
      } catch (e) { r = { ok: false, text: e.message }; }
      const ms = Math.round(performance.now() - ts);
      this.#learn({ task, vec, channel: w, ok: !!r.ok, ms });
      if (r.ok) {
        if (w === 'vision' && vec) this.#keepReplay(task, vec, r.r, ms);
        const all = Math.round(performance.now() - t0);
        return `${r.text} (${w === 'vision' ? 'by the screen model' : w === 'replay' ? 'by replaying what worked before' : w === 'click' ? 'clicked by name' : 'by command'}, ${(ms / 1000).toFixed(1)} s${all - ms > 300 ? `, ${(all / 1000).toFixed(1)} s in all` : ''}.${notes.length ? ` First tried: ${notes.join('; ')}.` : ''})`;
      }
      notes.push(`${w}: ${r.text}`);
      if (r.stopped) break; // Travis took over: nothing more is tried
    }
    return `Not done. ${notes.join(' | ')}`;
  }

  /** Opens something by command before the rest of a task (screen.js doTask "open"): { ok, text }. */
  async openFirst(command) {
    const ts = performance.now();
    let r;
    try { r = await this.#command(String(command)); } catch (e) { r = { ok: false, text: e.message }; }
    this.log('hybrid', { message: `opened first by command in ${((performance.now() - ts) / 1000).toFixed(1)} s: ${r.ok ? 'ok' : r.text}` });
    return r;
  }

  // ---------------- learning ----------------
  #estimate(vec, channel) {
    const prior = PRIOR[channel];
    let w = PRIOR_WEIGHT, okW = PRIOR_WEIGHT * prior.p, msW = PRIOR_WEIGHT * prior.ms, msN = PRIOR_WEIGHT, n = 0;
    if (vec) {
      const near = [];
      for (const t of this.tries) {
        if (t.channel !== channel || !t.vec) continue;
        const c = cosine(vec, t.vec);
        if (c >= NEAR) near.push([c, t]);
      }
      near.sort((a, b) => b[0] - a[0]);
      for (const [c, t] of near.slice(0, 12)) {
        const k = (c - NEAR) / (1 - NEAR) * 2 + 0.5; // closer jobs count more
        w += k; okW += k * (t.ok ? 1 : 0); n++;
        msW += k * t.ms; msN += k;
      }
    }
    const p = okW / w, ms = msW / msN;
    return { p, ms, n, cost: ms + (1 - p) * FAIL_EXTRA };
  }

  #learn({ task, vec, channel, ok, ms }) {
    const row = { t: Date.now(), task: String(task).slice(0, 300), channel, ok, ms, vec: vec ? vec.map((x) => Math.round(x * 1e4) / 1e4) : null };
    this.tries.push(row);
    try { appendFileSync(TRIES, JSON.stringify(row) + '\n'); } catch (e) { this.log('error', { where: 'hybrid learn', message: e.message }); }
  }

  /** What has been learned, for status: per channel, tries and how often they worked. */
  summary() {
    const by = {};
    for (const t of this.tries) { const b = (by[t.channel] ??= { n: 0, ok: 0, ms: 0 }); b.n++; b.ok += t.ok ? 1 : 0; b.ms += t.ms; }
    return Object.entries(by).map(([c, b]) => `${c}: ${b.n} tries, ${b.ok} worked, ${(b.ms / b.n / 1000).toFixed(1)} s on average`).join('; ') || 'nothing tried yet';
  }

  // ---------------- command ----------------
  // PowerShell, stopping at its first error (so a failure is a failure, not a warning and exit 0). When it opens
  // something, the new window (or the one whose title changed: a page in a browser that was already open) is brought
  // to the front.
  async #command(command) {
    const k = await kindOf(command);
    const eh = k.kind === 'open' ? await this.hands() : null;
    const before = eh ? new Map((await eh.windows()).map((w) => [w.hwnd, w.title])) : null;
    const r = await runPs(command);
    if (!r.ok) return { ok: false, text: `the command failed${r.code != null ? ` (exit ${r.code})` : ''}: ${r.out.trim().slice(0, 600) || 'no output'}` };
    let shown = '';
    if (eh) {
      const t0 = Date.now();
      while (Date.now() - t0 < 5000) {
        await sleep(100);
        const now = await eh.windows();
        const hit = now.find((w) => !before.has(w.hwnd)) ?? now.find((w) => before.get(w.hwnd) !== w.title);
        if (hit) { await eh.focus(hit.hwnd).catch(() => {}); shown = ` "${hit.title}" is in front.`; break; }
      }
    }
    const out = r.out.trim();
    return { ok: true, text: `Done.${shown}${out ? ` Output:\n${out.length > 4000 ? out.slice(0, 4000) + '\n[cut]' : out}` : ''}` };
  }

  // ---------------- click by name ----------------
  // The one element in the window in front whose name is the one given (letters and digits compared, any case; a
  // shortened or slightly misheard name is matched when only one fits). Two or more distinct things with that name:
  // nothing is clicked, and their names and kinds go back so it can be said more exactly.
  async #click(name, kind) {
    const eh = await this.hands();
    const front = await eh.front();
    if (!front?.hwnd) return { ok: false, text: 'no window is in front' };
    const tree = await eh.tree(front.hwnd, 600);
    const types = kind ? UIA_TYPES[String(kind).toLowerCase()] ?? null : null;
    const want = squash(name);
    if (!want) return { ok: false, text: 'no name to click' };
    const seen = new Set();
    const els = tree.elements.filter((e) => e.name && e.enabled !== false && e.w > 0 && e.h > 0 && CLICKABLE.has(e.type) && (!types || types.includes(e.type)))
      .filter((e) => { const key = `${squash(e.name)}|${e.cx}|${e.cy}`; if (seen.has(key)) return false; seen.add(key); return true; });
    const pick = (list) => {
      const spots = new Map();
      for (const e of list) spots.set(`${Math.round(e.cx / 8)},${Math.round(e.cy / 8)}`, e);
      return [...spots.values()];
    };
    let hits = pick(els.filter((e) => squash(e.name) === want));
    if (!hits.length) hits = pick(els.filter((e) => { const n = squash(e.name); return want.length >= 4 && (n.startsWith(want) || want.startsWith(n) && n.length >= 4); }));
    if (!hits.length) hits = pick(els.filter((e) => { const n = squash(e.name); return near(n, want, want.length >= 8 ? 2 : 1); }));
    // The same name as a link and as its row/text: the most clickable kind wins.
    if (hits.length > 1) { const best = hits.filter((e) => e.type !== 'Text'); if (best.length) hits = best; }
    if (hits.length > 1) {
      const byType = new Map(); for (const e of hits) byType.set(e.type, [...(byType.get(e.type) ?? []), e]);
      if (byType.size > 1 && !types) return { ok: false, text: `"${name}" is ${hits.length} things in "${front.title}": ${hits.slice(0, 6).map((e) => `${e.type} "${e.name.slice(0, 50)}"`).join(', ')}; nothing clicked` };
      if (hits.length > 1) return { ok: false, text: `there are ${hits.length} things called "${name}" in "${front.title}"; nothing clicked` };
    }
    if (!hits.length) return { ok: false, text: `nothing called "${name}" in "${front.title}"` };
    const e = hits[0];
    await eh.clickEl(undefined, { el: e.i });
    return { ok: true, text: `Clicked ${e.type} "${e.name.slice(0, 80)}" in "${front.title}".` };
  }

  // ---------------- replay ----------------
  #replayFor(vec) {
    let best = null, bc = 0;
    for (const r of this.replays) { const c = cosine(vec, r.vec); if (c > bc) { bc = c; best = r; } }
    return bc >= SAME_JOB ? best : null;
  }

  async #replay(rep) {
    const p = await this.player();
    const r = await p.play({ name: `what worked for "${rep.task}"`, steps: rep.steps });
    rep.uses = (rep.uses ?? 0) + 1;
    if (!r.ok) {
      if (!r.stopped) { this.replays = this.replays.filter((x) => x !== rep); this.#saveReplays(); } // the screen changed: it's learned anew
      return { ok: false, stopped: r.stopped, text: r.stopped ?? `the replay stopped at a step: ${r.failed ?? '?'}` };
    }
    this.#saveReplays();
    return { ok: true, text: `Done the way it worked before (${rep.steps.length} steps).` };
  }

  #keepReplay(task, vec, run, ms) {
    const steps = run ? fromAgentRun(run) : [];
    if (!steps.length) return;
    this.replays = this.replays.filter((r) => cosine(vec, r.vec) < SAME_JOB);
    this.replays.push({ task: String(task).slice(0, 300), vec: vec.map((x) => Math.round(x * 1e4) / 1e4), steps, ms, saved: new Date().toISOString() });
    this.#saveReplays();
  }

  #saveReplays() { try { writeFileSync(REPLAYS, JSON.stringify(this.replays)); } catch (e) { this.log('error', { where: 'hybrid replays', message: e.message }); } }
}

// ---------------- helpers ----------------
function runPs(command) {
  return new Promise((resolve) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; ${command}`],
    { windowsHide: true, cwd: process.env.USERPROFILE });
    let out = '';
    const add = (d) => { if (out.length < 400_000) out += d; };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const timer = setTimeout(() => { p.kill(); out += '\n[stopped after 60 s]'; }, COMMAND_TIMEOUT);
    p.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, code, out }); });
    p.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, code: null, out: e.message }); });
  });
}

// Letters and digits only, lower case: "Solonaras. New content available." -> "solonarasnewcontentavailable".
function squash(s) {
  let o = '';
  for (const ch of String(s ?? '').toLowerCase()) if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch.charCodeAt(0) > 127) o += ch;
  return o;
}

// Edit distance at most `max` (a misheard letter or two).
function near(a, b, max) {
  if (Math.abs(a.length - b.length) > max || a.length < 4) return false;
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length] <= max;
}

function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let s = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? s / Math.sqrt(na * nb) : 0;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
