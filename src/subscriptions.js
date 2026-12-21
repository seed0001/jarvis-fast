import { spawn, execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config, DATA_DIR } from './config.js';
import { log } from './log.js';
import * as local from './local.js';
import { list as listProcs, descendantsOf, killTreeSync } from './proc-tree.js';

// Travis's subscriptions do the work (2026-12-16, Travis: "we want to utilize my ChatGPT subscription and my Claude
// subscription for project work... whenever you're doing projects or subagents or stuff like that, it's coming from my
// subscription service. It's not coming through OpenRouter. The only thing I want to come through OpenRouter is your
// conversation.")
//
// Two engines, both the official command-line tools, signed in with the owner's own accounts (never an API key):
//   codex   the Codex CLI that ships inside the Codex app (ChatGPT plan; `codex exec`)
//   claude  Claude Code (Claude plan; `claude -p`)
// SUB_ORDER (.env, default "codex,claude") is the order they're tried. One at its plan's limit, signed out or failing is
// passed over until it's back, and the other takes the job. Both at their limit: the job waits for the first one back
// (never OpenRouter). API keys are taken out of their environment so they can only use the owner's sign-in.
//
// ask(messages)  a written answer, no tools (planning, research write-ups, memory filing, song writing, background
//                thinking). Effort SUB_QUICK_EFFORT (low).
// work(...)      a full agent run in a folder with full control of the PC (a project step). Effort SUB_WORK_EFFORT
//                (medium). It ends with a JSON report { outcome, summary, files }.
// On OpenRouter still: the conversation (brain.js), the talk on the site (site-link.js) and the journal (mind.js:
// its temperature comes from the pressure system, and neither CLI takes a temperature).

const env = process.env;
const ORDER = String(env.SUB_ORDER || 'codex,claude').split(',').map((s) => s.trim().toLowerCase()).filter((s) => s === 'codex' || s === 'claude');
const QUICK_EFFORT = env.SUB_QUICK_EFFORT || 'low';
const WORK_EFFORT = env.SUB_WORK_EFFORT || 'medium';
const QUICK_MS = Number(env.SUB_QUICK_TIMEOUT_MIN || 10) * 60_000;
const WORK_MS = Number(env.SUB_WORK_TIMEOUT_MIN || 180) * 60_000;
const TMP = path.join(DATA_DIR, 'cache', 'subscriptions');
mkdirSync(TMP, { recursive: true });

const state = { codex: { downUntil: 0, why: '' }, claude: { downUntil: 0, why: '' } };
const LIMIT = /usage limit|rate.?limit|limit reached|hit your (?:usage )?limit|quota|too many requests|\b429\b|out of (?:credits|messages)|weekly limit|5-hour limit/i;
const SIGNED_OUT = /not logged in|log ?in again|failed to authenticate|oauth|unauthori[sz]ed|\b401\b|please run .*login|session expired/i;

// ---- Where the tools are ----
let codexPath = null;
function findCodex() {
  if (env.CODEX_PATH && existsSync(env.CODEX_PATH)) return env.CODEX_PATH;
  if (codexPath && existsSync(codexPath)) return codexPath;
  try {
    // The app's folder carries its version, so it moves on every update: asked of Windows each time it's gone.
    const dir = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation'], { encoding: 'utf8', timeout: 20_000 }).trim();
    const exe = path.join(dir, 'app', 'resources', 'codex.exe');
    if (dir && existsSync(exe)) return (codexPath = exe);
  } catch {}
  return null;
}
function findClaude() {
  if (env.CLAUDE_PATH && existsSync(env.CLAUDE_PATH)) return env.CLAUDE_PATH;
  const local = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
  return existsSync(local) ? local : 'claude';
}

// The child gets no API keys: with one set, either tool would bill it instead of using the owner's plan.
function childEnv() {
  const e = { ...process.env };
  for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CODEX_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) delete e[k];
  return e;
}

// ---- Running one ----
// Every worker running now. When Jarvis stops (the window closed, a restart, a crash), killAll() takes each one down
// with everything it started (its shell and the scripts it ran). Found 2026-12-17: the window closed mid-project and
// two of the email-cleanup step's node scripts carried on alone, still working on the owner's Gmail.
// A worker's scripts can outlive the worker: found 2026-12-17, a worker started a looping shell and ended, so the
// shell was no longer under anything of Jarvis's and taskkill /T missed it; it kept working on the owner's Gmail. So while
// workers run, everything under them is noted every 10 s (pid and start time), and killAll ends every noted one still
// alive (the start time makes sure it is the same process, not a new one with a reused pid).
const live = new Set();
const seen = new Map(); // pid -> start time
let watchTimer = null;
// Children are found by proc-tree.js's rule (started after the parent): parent ids alone once took in Explorer and the
// whole desktop through a reused id, and the exit sweep ended them all (2026-12-17).
function noteDescendants() {
  if (!live.size && !seen.size) { clearInterval(watchTimer); watchTimer = null; return; } // an orphan noted is watched on
  listProcs().then((rows) => {
    for (const [p, t] of [...seen]) if (rows.get(p)?.born !== t) seen.delete(p); // ended (or the pid is someone else's now)
    const roots = [...live].map((c) => c.pid).filter(Boolean);
    for (const p of seen.keys()) roots.push(p); // orphans already noted: their children too
    for (const k of descendantsOf(rows, roots)) if (!seen.has(k)) seen.set(k, rows.get(k).born);
  }, () => {});
}
function watchWorkers() { if (!watchTimer) { watchTimer = setInterval(noteDescendants, 10_000); watchTimer.unref?.(); } }

// The workers, their real descendants, and the noted ones still alive as the same process: one process list, then
// each ended by id. Synchronous: it runs in the exit handler.
export function killAll() {
  const roots = [...live].map((c) => c.pid).filter(Boolean);
  if (roots.length || seen.size) { try { killTreeSync(roots, [...seen]); } catch {} }
  live.clear(); seen.clear();
}

function run(exe, args, { cwd, input, signal, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd, env: childEnv(), windowsHide: true });
    live.add(child);
    watchWorkers();
    child.on('exit', () => live.delete(child));
    let out = '', err = '', done = false;
    const kill = () => { try { killTreeSync([child.pid]); } catch { child.kill(); } };
    const timer = setTimeout(() => { if (!done) { kill(); finish(Object.assign(new Error(`timed out after ${Math.round(timeoutMs / 60_000)} min`), { timeout: true })); } }, timeoutMs);
    const onAbort = () => { if (!done) { kill(); finish(Object.assign(new Error('stopped'), { aborted: true })); } };
    signal?.addEventListener('abort', onAbort, { once: true });
    function finish(e, v) { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); e ? reject(e) : resolve(v); }
    child.stdout.on('data', (d) => { out += d; if (out.length > 4_000_000) out = out.slice(-2_000_000); });
    child.stderr.on('data', (d) => { err += d; if (err.length > 400_000) err = err.slice(-200_000); });
    child.on('error', (e) => finish(e));
    child.on('close', (code) => finish(null, { code, out, err }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// One flat prompt from chat messages: the first system message leads as instructions, then the turns in order.
function flatten(messages) {
  const parts = [];
  for (const m of messages) {
    const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
    if (m.role === 'system') parts.push(`INSTRUCTIONS:\n${text}`);
    else if (m.role === 'assistant') parts.push(`YOUR EARLIER ANSWER:\n${text}`);
    else parts.push(parts.length > 1 ? `FOLLOW-UP:\n${text}` : text);
  }
  return parts.join('\n\n---\n\n');
}

function failure(engine, text, code) {
  const t = String(text ?? '');
  const e = new Error(`${engine}: ${t.trim().split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 400) || `exit ${code}`}`);
  if (LIMIT.test(t)) e.limit = retryAfter(t);
  else if (SIGNED_OUT.test(t)) e.signedOut = true;
  return e;
}
// "try again in 2h 13m", "resets in 45 minutes", "try again at 3:10 PM": else 30 minutes.
function retryAfter(t) {
  const m = /(?:try again|resets?|available again)[^.\n]*?in\s+(?:(\d+)\s*h(?:ours?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?\s*(?:(\d+)\s*s(?:ec(?:onds?)?)?)?/i.exec(t);
  const ms = m ? ((Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0)) * 1000 : 0;
  const at = /(?:try again|resets?)[^.\n]*?at\s+(\d{1,2}):(\d{2})\s*([ap]m)?/i.exec(t);
  if (!ms && at) {
    const d = new Date();
    const h = at[3] ? (Number(at[1]) % 12) + (/p/i.test(at[3]) ? 12 : 0) : Number(at[1]);
    d.setHours(h, Number(at[2]), 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1);
    return d - Date.now();
  }
  return ms || 30 * 60_000;
}

async function codex({ prompt, cwd, effort, signal, timeoutMs, agent, schema, images = [] }) {
  const exe = findCodex();
  if (!exe) throw Object.assign(new Error('codex: the Codex app isn\'t installed (no codex.exe found)'), { missing: true });
  const id = randomUUID();
  const last = path.join(TMP, `${id}.txt`);
  const args = ['exec', '--skip-git-repo-check', '--color', 'never', '-c', `model_reasoning_effort=${effort}`, '-o', last];
  if (agent) args.push('--dangerously-bypass-approvals-and-sandbox', '-C', cwd);
  else args.push('--ephemeral', '-s', 'read-only');
  // Pictures go with the prompt (the screen's look, screen/look.js). One --image= each: the option takes a list, so the
  // "=" form keeps the "-" (prompt from stdin) from being read as one more picture.
  for (const f of images) args.push(`--image=${f}`);
  let schemaFile = null;
  if (schema) { schemaFile = path.join(TMP, `${id}.schema.json`); writeFileSync(schemaFile, JSON.stringify(schema)); args.push('--output-schema', schemaFile); }
  args.push('-');
  try {
    const r = await run(exe, args, { cwd: agent ? cwd : TMP, input: prompt, signal, timeoutMs });
    const text = existsSync(last) ? readFileSync(last, 'utf8') : '';
    if (r.code !== 0 || !text.trim()) throw failure('codex', `${r.err}\n${r.out}`, r.code);
    return text.trim();
  } finally { rmSync(last, { force: true }); if (schemaFile) rmSync(schemaFile, { force: true }); }
}

async function claude({ prompt, cwd, effort, signal, timeoutMs, agent, images = [] }) {
  const args = ['-p', '--output-format', 'json', '--effort', effort, '--no-session-persistence'];
  if (agent) args.push('--permission-mode', 'bypassPermissions');
  // Pictures: Claude Code opens them with its Read tool, the only tool it gets, confined to the folders they are in.
  else if (images.length) {
    args.push('--tools', 'Read', '--allowedTools', 'Read');
    for (const d of new Set(images.map((f) => path.dirname(f)))) args.push('--add-dir', d);
    prompt = `First open each of these picture files with the Read tool, in order:\n${images.map((f, i) => `${i + 1}. ${f}`).join('\n')}\n\n${prompt}`;
  } else args.push('--tools', '');
  const r = await run(findClaude(), args, { cwd: agent ? cwd : TMP, input: prompt, signal, timeoutMs });
  let j = null;
  try { j = JSON.parse(r.out.trim().split('\n').filter((l) => l.startsWith('{')).at(-1)); } catch {}
  if (!j || j.is_error || r.code !== 0 || !String(j.result ?? '').trim()) throw failure('claude', `${j?.result ?? ''}\n${r.err}\n${j ? '' : r.out}`, r.code);
  return String(j.result).trim();
}
const ENGINES = { codex, claude };

// ---- Picking one ----
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('stopped'), { aborted: true })); }, { once: true });
});

// order: the engines to try, in turn (default SUB_ORDER). wait: false fails at once when all are at their limit
// instead of waiting for one to come back (a reply's slot, slots.js: someone is waiting on it).
async function withEngine(job, what, { order = ORDER, wait = true } = {}) {
  const started = Date.now();
  for (;;) {
    const failures = [];
    for (const name of order) {
      if (Date.now() < state[name].downUntil) { failures.push(`${name}: ${state[name].why}`); continue; }
      try {
        const text = await ENGINES[name](job);
        log('subscription', { engine: name, what, ms: Date.now() - started, chars: text.length });
        return { text, engine: name };
      } catch (err) {
        if (err.aborted) throw err;
        if (err.limit) { state[name] = { downUntil: Date.now() + err.limit, why: `at its plan's limit until ${new Date(Date.now() + err.limit).toLocaleTimeString('en-US')}` }; }
        else if (err.signedOut || err.missing) { state[name] = { downUntil: Date.now() + 10 * 60_000, why: err.missing ? 'not installed' : 'signed out (the owner needs to log in once)' }; }
        else if (!err.timeout) { state[name] = { downUntil: Date.now() + 60_000, why: `failing (${err.message.slice(0, 160)})` }; }
        log('error', { where: 'subscription', engine: name, what, message: err.message });
        failures.push(`${name}: ${state[name].why || err.message}`);
      }
    }
    // Both out. At a limit: the job waits for the first one back. Otherwise (signed out, broken) it fails.
    const limited = order.filter((n) => /limit/.test(state[n].why) && Date.now() < state[n].downUntil);
    if (!wait && limited.length) throw new Error(`no subscription could take it now (${failures.join('; ')})`);
    if (!limited.length) throw new Error(`neither subscription could take it (${failures.join('; ')})`);
    const pause = Math.max(30_000, Math.min(...limited.map((n) => state[n].downUntil - Date.now())));
    log('subscription', { what, message: `both subscriptions busy or at their limit; waiting ${Math.round(pause / 60_000)} min`, failures });
    await sleep(pause, job.signal);
  }
}

// A written answer from the subscriptions: no tools. messages as for OpenRouter. images: picture files (absolute
// paths) the answer is about; both plans read pictures.
// engine: 'codex' or 'claude' to go to that plan first (the other one takes it when it can't); wait: as withEngine.
export async function ask(messages, opts = {}) {
  return (await askWho(messages, { what: callerFile(), ...opts })).text;
}
// The same, with which plan answered: { text, engine }.
export async function askWho(messages, { effort = QUICK_EFFORT, signal, timeoutMs = QUICK_MS, what = callerFile(), images = [], engine, wait = true } = {}) {
  // Set to a model on this PC (Settings / Models): background writing, or the screen looks, go there instead. A reply
  // slot names its plan (engine) and is never sent here.
  const model = images.length ? config.local.look : config.local.background;
  if (!engine && local.isLocal(model)) {
    const text = await local.complete(messages, {
      model, signal, maxTokens: 8000, effort: effort === 'low' ? 'none' : effort, where: what,
      ...(images.length && { images: images.map((f) => readFileSync(f).toString('base64')), waiting: true }),
    });
    return { text: text.trim(), engine: local.label(model) };
  }
  const order = engine && ENGINES[engine] ? [engine, ...Object.keys(ENGINES).filter((n) => n !== engine)] : ORDER;
  return withEngine({ prompt: flatten(messages), effort, signal, timeoutMs, agent: false, images }, what, { order, wait });
}

const REPORT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['outcome', 'summary', 'files'],
  properties: { outcome: { type: 'string', enum: ['done', 'failed', 'blocked'] }, summary: { type: 'string' }, files: { type: 'array', items: { type: 'string' } } },
};
const REPORT_RULE = 'When you finish, your FINAL message must be ONLY this JSON object and nothing else: {"outcome": "done" | "failed" | "blocked", "summary": "what you did, where it is (paths), how you checked it, and anything the steps after you must know; for blocked, the question for the owner", "files": ["the main files or folders you made or changed, absolute paths"]}';

// A full agent run in a folder: the step's instructions and task, with full control of the PC. Returns the report
// ({ outcome, summary, files }, or null when it wrote none), the last words, and which engine did it.
export async function work({ instructions, task, cwd, signal, effort = WORK_EFFORT, timeoutMs = WORK_MS, what = 'project step' }) {
  mkdirSync(cwd, { recursive: true });
  if (local.isLocal(config.local.worker)) return (await import('./local-worker.js')).work({ model: config.local.worker, instructions, task, cwd, signal, effort, timeoutMs, what });
  const prompt = `INSTRUCTIONS:\n${instructions}\n\n${REPORT_RULE}\n\n---\n\n${task}`;
  const { text, engine } = await withEngine({ prompt, cwd, effort, signal, timeoutMs, agent: true, schema: REPORT_SCHEMA }, what);
  return { report: readReport(text), text, engine };
}

function readReport(text) {
  const t = String(text ?? '').replace(/```(?:json)?/gi, '');
  for (let b = t.lastIndexOf('}'); b > 0; b = t.lastIndexOf('}', b - 1)) {
    for (let a = t.lastIndexOf('{', b); a >= 0; a = t.lastIndexOf('{', a - 1)) {
      try {
        const j = JSON.parse(t.slice(a, b + 1));
        if (j && ['done', 'failed', 'blocked'].includes(j.outcome)) return { outcome: j.outcome, summary: String(j.summary ?? '').trim(), files: Array.isArray(j.files) ? j.files.map(String) : [] };
      } catch {}
    }
  }
  return null;
}

// What each engine is up to, for Jarvis to answer "how are the subscriptions doing".
export function status() {
  return ORDER.map((n) => `${n}: ${Date.now() < state[n].downUntil ? state[n].why : 'ready'}`).join('; ');
}

function callerFile() {
  const line = new Error().stack.split('\n').slice(3).find((l) => !l.includes('subscriptions.js')) ?? '';
  return /[\\/]([\w.-]+\.js)/.exec(line)?.[1] ?? 'unknown';
}
