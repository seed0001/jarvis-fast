import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, NAME, OWNER } from './config.js';
import * as subscriptions from './subscriptions.js';
import * as memory from './memory.js';
import * as audit from './audit.js';
import { log } from './log.js';
import { CARD } from './gpu.js';
import { rulesBlock } from './self.js';

// Travis's saved rules (self.js) lead every planner, doctor and worker prompt: a project is held to them like a reply.
const withRules = (text) => (rulesBlock() ? `${rulesBlock()}\n\n${text}` : text);

// Projects (Travis, 2026-12-06: "I want my fast Jarvis here to be able to do projects and manage them with the DAG
// system. Really, really big projects [they need] to be able to manage and break them down into pieces and then
// orchestrate all the pieces. If sub-agents need to be involved, so be it. But [they need] to be able to accept the
// project and then keep us posted in side channels in Discord, whichever ones I say, about how the project is going.")
//
// The DAG is the Framework's (C:\Bots\Framework\src\agent\dag.py: steps with depends_on, a step runs once everything
// it depends on is done, "Doctor Mode" on failure), grown for projects of any size:
//   - Planning: the goal is broken into steps, each a narrow piece one worker can finish, with what it depends on.
//     Steps with no path between them run at the same time (up to `parallel` per project, WORKERS in all).
//   - Big pieces: a step marked split is a sub-project of its own. It isn't planned until its turn comes, so it is
//     broken down knowing what the steps before it found and built (a survey first, then the work it showed). Three
//     levels deep at most.
//   - Since 2026-12-16 the planner, doctor, workers and final report run on Travis's ChatGPT and Claude subscriptions
//     (subscriptions.js: Codex / Claude Code), never OpenRouter; a worker is one agent run in the project folder.
//   - Workers (the sub-agents): each step is done by its own agent run, seeing only its own brief, the
//     project's goal and folder, ${OWNER}'s notes, and what the steps it depends on reported. Travis's scalpel (2026-12-05:
//     "It only gets a narrow context window, so it's got no choice but to do exactly that... just do this little
//     section"). It ends by reporting done, failed or blocked (needs Travis) with finish_step.
//   - Failure: a failed step is tried again with why it failed (3 tries); then the doctor replans it as new steps
//     (once); then it is stuck and Travis is asked in the project's channels. Other branches carry on meanwhile.
//   - Accepting: Travis starting it is the go-ahead for the whole project: its workers' ordinary calls (commands, files,
//     jobs) run without asking them again. Workers have no tools that stop jobs, kill processes, restart Jarvis, or touch
//     Amy, the server or the site.
//   - Posting: the plan when it starts, every step done, every failure, a step broken down or replanned, a step that
//     needs them, a progress note every 15 minutes while it works, and the report at the end, in the Discord channels
//     they name (a DM when they name none). The start, the end and a step that needs them are also said in a call the assistant is in.
// Everything is kept in data/projects/<id>/project.json (and each step's full report in steps/), and a project that was
// running when Jarvis stopped carries on when the assistant is back (a step cut off by the restart is done again).

const DIR = path.join(DATA_DIR, 'projects');
mkdirSync(DIR, { recursive: true });
const num = (v, d) => (Number.isFinite(Number(v)) && String(v ?? '').trim() !== '' ? Number(v) : d);
const WORKERS = num(process.env.JARVIS_PROJECT_WORKERS, 4); // workers at once, all projects together
const ATTEMPTS = num(process.env.JARVIS_PROJECT_ATTEMPTS, 3); // tries of a step before the doctor replans it
const DIGEST_MS = num(process.env.JARVIS_PROJECT_DIGEST_MIN, 15) * 60_000;
const MAX_DEPTH = 3;
const TICK_MS = 3000;

const projects = new Map(); // id -> project
const live = new Map(); // `${project}::${step}` -> AbortController of its worker
const planning = new Set(); // `${project}::${step}` being broken down or replanned
let discord = null; // index.js: { resolve(names), post(project, text, opts), place(project), say(project, text) }
let timer = null;

export function setDiscord(d) { discord = d; }

// ---- Store ----
const projectDir = (id) => path.join(DIR, id);
function save(p) {
  p.updatedAt = Date.now();
  mkdirSync(projectDir(p.id), { recursive: true });
  const file = path.join(projectDir(p.id), 'project.json');
  writeFileSync(`${file}.tmp`, JSON.stringify(p, null, 1));
  renameSync(`${file}.tmp`, file);
}
function loadAll() {
  for (const d of readdirSync(DIR, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    try { const p = JSON.parse(readFileSync(path.join(DIR, d.name, 'project.json'), 'utf8')); projects.set(p.id, p); } catch {}
  }
}
const slug = (s, n = 40) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, n).replace(/-+$/, '') || 'step';
const one = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };
const stepFile = (p, id) => path.join(projectDir(p.id), 'steps', `${id.replace(/[\\/]/g, '__')}.md`);

// ---- The DAG ----
const SETTLED = new Set(['done', 'skipped']);
const steps = (p) => p.order.map((id) => p.steps[id]).filter(Boolean);
const leaves = (p) => steps(p).filter((s) => !s.children?.length && s.status !== 'cancelled');
const keyOf = (p, s) => `${p.id}::${s.id}`;
function ready(p) {
  return steps(p).filter((s) => s.status === 'pending' && s.depends_on.every((d) => SETTLED.has(p.steps[d]?.status)));
}
const runningIn = (p) => steps(p).filter((s) => s.status === 'running').length;
function progress(p) {
  const all = leaves(p);
  const done = all.filter((s) => SETTLED.has(s.status)).length;
  const groupsLeft = steps(p).filter((s) => s.split && !s.children?.length && !SETTLED.has(s.status)).length;
  return { done, total: all.length, groupsLeft, text: `${done}/${all.length} steps done${groupsLeft ? ` (${groupsLeft} big piece${groupsLeft > 1 ? 's' : ''} not broken down yet)` : ''}` };
}

// Checks a planned set of steps: ids unique, what they depend on exists among them (or in `outside`, already in the
// project), no cycles. Returns the steps cleaned, or throws with what's wrong (the planner is told and tries again).
export function checkSteps(raw, outside = new Set()) {
  if (!Array.isArray(raw) || !raw.length) throw new Error('no steps');
  const seen = new Set();
  const out = raw.map((s, i) => {
    let id = slug(s.id || s.title || `step-${i + 1}`);
    while (seen.has(id)) id = `${id}-${i + 1}`;
    seen.add(id);
    return { id, title: one(s.title || s.id || id, 120), brief: String(s.brief ?? s.description ?? s.title ?? '').trim(), depends_on: (Array.isArray(s.depends_on) ? s.depends_on : s.depends_on ? [s.depends_on] : []).map(String), split: Boolean(s.split), _raw: String(s.id ?? '') };
  });
  // Dependencies may name a step by its id as written, its cleaned id, or its title.
  const byName = new Map();
  for (const s of out) for (const k of [s.id, slug(s._raw), slug(s.title)]) if (k && !byName.has(k)) byName.set(k, s.id);
  const missing = [];
  for (const s of out) {
    s.depends_on = [...new Set(s.depends_on.map((d) => (outside.has(d) ? d : byName.get(slug(d)) ?? (missing.push(`${s.id} -> ${d}`), null))).filter((d) => d && d !== s.id))];
    if (!s.brief) throw new Error(`step ${s.id} has no brief`);
    delete s._raw;
  }
  if (missing.length) throw new Error(`steps depend on steps that don't exist: ${missing.join(', ')}`);
  // Kahn's sort, inside this set: whatever can't be ordered is in a cycle.
  const inside = new Set(out.map((s) => s.id));
  const indeg = new Map(out.map((s) => [s.id, s.depends_on.filter((d) => inside.has(d)).length]));
  const queue = out.filter((s) => indeg.get(s.id) === 0).map((s) => s.id);
  let sorted = 0;
  while (queue.length) {
    const id = queue.shift(); sorted++;
    for (const s of out) if (s.depends_on.includes(id)) { indeg.set(s.id, indeg.get(s.id) - 1); if (indeg.get(s.id) === 0) queue.push(s.id); }
  }
  if (sorted < out.length) throw new Error(`the steps depend on each other in a circle: ${out.filter((s) => indeg.get(s.id) > 0).map((s) => s.id).join(', ')}`);
  return out;
}

const newStep = (s, { parent = null, depth = 0 } = {}) => ({
  id: s.id, title: s.title, brief: s.brief, depends_on: s.depends_on, split: Boolean(s.split) && depth < MAX_DEPTH,
  parent, depth, status: 'pending', attempts: [], result: null, children: [], startedAt: null, endedAt: null, question: null, repaired: false,
});

// A step's pieces go in under it: their ids are "<parent>/<piece>", they depend on each other inside it, and the steps
// that depended on the parent wait for all of them (the parent is done when they all are). A piece may name a step of
// the project that is already done (the planner sees them): that is met already, so it is dropped.
const settledIds = (p) => new Set(steps(p).filter((s) => SETTLED.has(s.status)).map((s) => s.id));
export function addChildren(p, parent, planned) {
  const prefix = `${parent.id}/`;
  const done = settledIds(p);
  const local = checkSteps(planned, done);
  const ids = new Map(local.map((s) => [s.id, `${prefix}${s.id}`]));
  const kids = local.map((s) => newStep({ ...s, id: ids.get(s.id), depends_on: s.depends_on.filter((d) => !done.has(d) || ids.has(d)).map((d) => ids.get(d)) }, { parent: parent.id, depth: parent.depth + 1 }));
  // In the order: right after the parent and whatever is already under it.
  let at = p.order.indexOf(parent.id) + 1;
  while (at < p.order.length && p.order[at].startsWith(prefix)) at++;
  p.order.splice(at, 0, ...kids.map((k) => k.id));
  for (const k of kids) p.steps[k.id] = k;
  parent.children = kids.map((k) => k.id);
  parent.status = 'group';
  return kids;
}

// A broken-down step is done once all its pieces are (done or skipped); nested ones roll up in turn.
export function rollUp(p) {
  let changed = true;
  const finished = [];
  while (changed) {
    changed = false;
    for (const s of steps(p)) {
      if (s.status !== 'group' || !s.children.length || !s.children.every((c) => SETTLED.has(p.steps[c]?.status))) continue;
      s.status = 'done';
      s.endedAt = Date.now();
      s.result = { summary: s.children.map((c) => `${p.steps[c].title}: ${one(p.steps[c].result?.summary ?? p.steps[c].status, 300)}`).join('\n'), files: [...new Set(s.children.flatMap((c) => p.steps[c].result?.files ?? []))] };
      finished.push(s);
      changed = true;
    }
  }
  return finished;
}

// ---- Planning (the model, thinking first) ----
const PLAN_RULES = `How to break it down:
- Each step is ONE narrow piece of work that one worker can do and check in a single sitting (roughly up to an hour of commands and file edits). A worker sees ONLY its own step's brief, the project's goal and folder, ${OWNER}'s notes, and the reports of the steps it depends on. It cannot ask anyone anything. So every brief must stand on its own: exactly what to do, which files or folders, what done looks like, and how to check it (run it, test it, look at the output).
- depends_on: the ids of the steps that must be finished first, because this step needs their results or files. Leave a step free of others whenever it can be: steps with no dependency path between them run at the same time. Two steps that can run at the same time must never write the same files.
- split: true marks a step that is a whole sub-project in itself, too big for one worker. It is NOT planned now: when its turn comes it is broken down into its own steps, knowing what the steps before it found and built. Use it for big pieces whose details depend on earlier work. When the work is on something that already exists, start with survey steps that read it and report what's there (files, how it runs, what's missing), and make the later big pieces split steps that depend on those surveys.
- End with a step that checks the whole result against the goal (runs it end to end, tests it) and fixes small problems it finds.
- 3 to 25 steps at this level. ids are short, lowercase, with dashes.`;
const PLAN_FORMAT = 'Answer with ONLY a JSON object, no other text: {"name": "short project name", "summary": "two or three sentences: what will be built and how", "folder": "the main folder the work happens in (absolute Windows path)", "steps": [{"id": "...", "title": "short title", "brief": "the full, self-contained instructions", "depends_on": ["..."], "split": false}]}';

function parseJson(text) {
  const t = String(text ?? '').replace(/```(?:json)?/gi, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('no JSON object in the answer');
  return JSON.parse(t.slice(a, b + 1));
}
// The model is asked; an answer that doesn't parse or check out goes back to it with what was wrong, twice at most.
async function plan(messages, checkFn, what) {
  // Planner, piece planner and doctor all come through here: Travis's rules lead their instructions.
  messages = messages.map((m, i) => (i === 0 && m.role === 'system' ? { ...m, content: withRules(m.content) } : m));
  const started = Date.now();
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    // On Travis's subscriptions (subscriptions.js, 2026-12-16), not OpenRouter.
    const text = await subscriptions.ask(messages, { effort: 'medium', timeoutMs: 20 * 60_000, what });
    if (!String(text).trim()) throw new Error(`${what}: the planner sent back an empty answer`);
    try {
      const out = checkFn(parseJson(text));
      log('project-plan', { message: `${what}: planned in ${Math.round((Date.now() - started) / 1000)} s`, attempt });
      return out;
    } catch (err) {
      lastErr = err;
      log('project-plan', { message: `${what}: answer not usable (${err.message}); asking again`, attempt });
      messages = [...messages, { role: 'assistant', content: String(text).slice(0, 20_000) }, { role: 'user', content: `That can't be used: ${err.message}. Answer again with only the corrected JSON object.` }];
    }
  }
  throw new Error(`planning failed: ${lastErr?.message}`);
}
const whereThings = () => `Where things are on this PC (${OWNER}'s notes):\n${memory.system() || '(none)'}`;

async function planProject({ goal, name, folder, notes }) {
  const messages = [
    { role: 'system', content: `You are the planner for ${NAME}, who runs ${OWNER}'s Windows PC with full control (any command, any file, background jobs; an AMD RX 9070 XT for training, which never runs on the CPU). ${OWNER} hands ${NAME} a project; you break it into a DAG of steps that ${NAME}'s workers carry out on the PC.\n\n${PLAN_RULES}\n\n${whereThings()}\n\n${PLAN_FORMAT}` },
    { role: 'user', content: `The project, in ${OWNER}'s words:\n${goal}${name ? `\n\nName: ${name}` : ''}${folder ? `\n\nFolder: ${folder}` : ''}${notes ? `\n\n${OWNER}'s notes:\n${notes}` : ''}` },
  ];
  return plan(messages, (j) => ({ name: one(j.name || name || 'project', 60), summary: String(j.summary ?? '').trim(), folder: String(folder || j.folder || '').trim(), steps: checkSteps(j.steps) }), 'the project');
}

// What the steps done so far reported, for planning a big piece or replanning a failed one: what it depends on
// first, then the rest, newest first, within a budget.
function doneSoFar(p, s, budget = 12_000) {
  const deps = new Set(s.depends_on);
  const done = steps(p).filter((x) => x.status === 'done' && !x.children?.length && x.result);
  done.sort((a, b) => (deps.has(b.id) - deps.has(a.id)) || (b.endedAt - a.endedAt));
  let out = '';
  for (const x of done) { const line = `- ${x.id} (${x.title}): ${one(x.result.summary, 1200)}${x.result.files?.length ? ` [files: ${x.result.files.slice(0, 12).join(', ')}]` : ''}\n`; if (out.length + line.length > budget) break; out += line; }
  return out || '(nothing done yet)';
}
const outline = (p) => steps(p).filter((x) => x.depth === 0).map((x) => `- ${x.id}: ${x.title}${x.split ? ' (big piece)' : ''}`).join('\n');
const notesOf = (p) => (p.notes?.length ? p.notes.map((n) => `- ${n.text}`).join('\n') : '');

async function planPiece(p, s) {
  const messages = [
    { role: 'system', content: `You are the planner for ${NAME}, who runs ${OWNER}'s Windows PC with full control. A project is under way; one big piece of it has come up and must now be broken into its own steps.\n\n${PLAN_RULES}\n- These steps only cover this piece. The rest of the project is already planned; don't repeat it.\n\n${whereThings()}\n\nAnswer with ONLY a JSON object, no other text: {"steps": [{"id": "...", "title": "...", "brief": "...", "depends_on": ["..."], "split": false}]}${s.depth + 1 >= MAX_DEPTH ? '\nThis is the deepest level: no split steps here.' : ''}` },
    { role: 'user', content: `Project: ${p.name}\nGoal (${OWNER}'s words): ${p.goal}\nFolder: ${p.folder || '(none set)'}\n${notesOf(p) ? `${OWNER}'s notes:\n${notesOf(p)}\n` : ''}\nThe whole plan, top level:\n${outline(p)}\n\nThe piece to break down now: ${s.id} (${s.title})\n${s.brief}\n\nWhat the steps done so far reported:\n${doneSoFar(p, s)}` },
  ];
  return plan(messages, (j) => checkSteps(j.steps ?? j, settledIds(p)), `piece ${s.id}`);
}

// The doctor: a step failed every try. Either new steps that get the same thing done another way, or a question for
// Travis when it can't go on without them.
async function doctor(p, s) {
  const tries = s.attempts.map((a, i) => `Try ${i + 1}: ${a.outcome}. ${one(a.summary, 1500)}`).join('\n\n');
  const messages = [
    { role: 'system', content: `You are the doctor for ${NAME}'s projects on ${OWNER}'s Windows PC. ONE step of a project failed every time it was tried. Work out why from the reports, then do one of two things:\n1. Replace that one step with new steps that reach the same result another way (smaller pieces, a different method, a missing step first). The new steps replace ONLY the failed step and must get done exactly what it was for, nothing more. The rest of the project is already planned or done (listed below): never redo, rebuild or re-check any of it.\n2. Ask ${OWNER} one short question, when it can't go on without them: a decision only they can make, a login, money, something only they have, or when what the step asks for can't be had any other way (the thing it needs doesn't exist or can't be reached, its brief demands something impossible). Don't invent a substitute for it.\n\n${PLAN_RULES}\n- These steps may depend on each other, or on steps of the project that are already done (by their ids below).\n\n${whereThings()}\n\nAnswer with ONLY a JSON object, no other text: either {"steps": [{"id": "...", "title": "...", "brief": "...", "depends_on": ["..."], "split": false}]} or {"ask": "the question for ${OWNER}"}.` },
    { role: 'user', content: `Project: ${p.name}\nGoal: ${p.goal}\nFolder: ${p.folder || '(none set)'}\n${notesOf(p) ? `${OWNER}'s notes:\n${notesOf(p)}\n` : ''}\nThe whole plan, top level (not yours to redo):\n${outline(p)}\n\nThe step that failed: ${s.id} (${s.title})\n${s.brief}\n\nWhat each try reported:\n${tries}\n\nWhat the steps done so far reported:\n${doneSoFar(p, s, 6000)}` },
  ];
  return plan(messages, (j) => (j.ask && !j.steps ? { ask: String(j.ask) } : { steps: checkSteps(j.steps, settledIds(p)) }), `doctor for ${s.id}`);
}

// ---- Workers ----
// Workers run on Travis's subscriptions (subscriptions.js, 2026-12-16): each step is one Codex or Claude Code agent run
// in the project folder with full control of the PC, ending in a JSON report. Before this they were OpenRouter model
// runs with Jarvis's own tools (run_command, start_job, finish_step...).
function workerSystem(p) {
  return withRules([
    'You are one of ' + NAME + '\'s workers on ' + OWNER + '\'s Windows 11 PC, with full control of it: commands, files, the web. ' + NAME + ' is running a project for ' + OWNER + ' as a DAG of steps, and you do exactly ONE step: the one below. Do only that step. Don\'t start on other parts of the project, and don\'t change things outside what your step needs.',
    'Nobody will answer you: ' + OWNER + ' already said go ahead to this project, and nothing you do asks them first. If the step truly cannot go on without ' + OWNER + ' (a decision only they can make, a login, money, something only they have), end with outcome blocked and your question. Otherwise work it out yourself: read the files, look around the PC, search the web.',
    'Work in the project folder (your starting folder) unless your brief says where. Training runs on the ' + CARD.name + ' (cuda:0, the only graphics card; ' + CARD.vramGiB + ' GB, so keep batches small, use fp16/bf16 and gradient checkpointing when a model is big), never the CPU. Before training, check nothing else is holding the card (nvidia-smi). Read a project\'s CLAUDE.md or README before running its training or changing it. Never spend money, never use ' + OWNER + '\'s API keys for paid searches in tests, and never touch Amy, their Discord bots\' running processes, or ' + NAME + ' itself.',
    'Before you report done, check your work for real: run it, test it, look at the output or the file. Never report done for something you didn\'t do or didn\'t check.',
    'Stop everything you start before you finish. Never leave the app you are building running: to test a program that runs forever (a monitor, a server, a tray app), run it with a time limit, read its output, and stop it. Nothing you test may block, firewall or cut off this PC\'s own addresses or ' + OWNER + '\'s other machines (Tailscale 100.x addresses, the local network).',
    `The full reports of the project's finished steps are files in ${path.join(projectDir(p.id), 'steps')} (one .md per step): read one when what you're given about a step you depend on isn't enough.`,
    whereThings(),
    `Now: ${new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'full', timeStyle: 'short' })} (Central time).`,
  ].join('\n\n'));
}
function workerTask(p, s) {
  const deps = s.depends_on.map((d) => p.steps[d]).filter(Boolean);
  const depText = deps.length ? deps.map((d) => `- ${d.id} (${d.title}):\n${one(d.result?.summary ?? '(no report)', 3000)}${d.result?.files?.length ? `\n  Files: ${d.result.files.slice(0, 20).join(', ')}` : ''}`).join('\n') : '(none: this step starts from scratch)';
  const tries = s.attempts.length ? `\n\nThis step was tried before and didn't get done. Don't repeat what failed; go another way:\n${s.attempts.map((a, i) => `Try ${i + 1} (${a.outcome}): ${one(a.summary, 1500)}`).join('\n')}` : '';
  const parent = s.parent ? p.steps[s.parent] : null;
  return [
    `Project: ${p.name}\nGoal (${OWNER}'s words): ${one(p.goal, 3000)}\nProject folder: ${p.folder || '(none set: use the folder your brief names)'}`,
    notesOf(p) ? `${OWNER}'s notes for this project (they override anything below):\n${notesOf(p)}` : '',
    parent ? `Your step is part of the bigger piece "${parent.title}".` : '',
    `YOUR STEP: ${s.id} — ${s.title}\n${s.brief}`,
    `What the steps you depend on reported:\n${depText}${tries}`,
  ].filter(Boolean).join('\n\n');
}

// A worker's home is the project folder (or the project's own work folder when none is set).
async function work(p, s, signal) {
  const cwd = p.folder || path.join(projectDir(p.id), 'work');
  const did = await subscriptions.work({ instructions: workerSystem(p), task: workerTask(p, s), cwd, signal, what: `project "${p.name}" step ${s.id}` });
  log('project-step', { message: `${p.name}: ${s.id} worked by ${did.engine}`, project: p.id, step: s.id, engine: did.engine });
  return { finished: did.report, text: did.text, actions: [], engine: did.engine };
}

function writeStepReport(p, s, out) {
  mkdirSync(path.dirname(stepFile(p, s.id)), { recursive: true });
  writeFileSync(stepFile(p, s.id), `# ${s.title} (${s.id})\n\nProject: ${p.name}\nOutcome: ${out.finished?.outcome ?? 'no report'} (try ${s.attempts.length + 1})\nWorked by: ${out.engine ?? '?'} (${OWNER}'s subscription)\n\n## Brief\n${s.brief}\n\n## Report\n${out.finished?.summary ?? '(none)'}\n${out.finished?.files?.length ? `\nFiles: ${out.finished.files.join(', ')}\n` : ''}\n## Last words\n${out.text || '(none)'}\n`);
}

function runStep(p, s) {
  const ctrl = new AbortController();
  const k = keyOf(p, s);
  live.set(k, ctrl);
  s.status = 'running';
  s.startedAt = Date.now();
  save(p);
  log('project-step', { message: `${p.name}: started ${s.id}`, project: p.id, step: s.id, try: s.attempts.length + 1 });
  const did = audit.begin({ who: NAME, action: 'project_step', what: `project "${p.name}": worker started step ${s.id} (${s.title})`, approved: `${OWNER} (started the project)`, because: one(p.goal, 200) });
  work(p, s, ctrl.signal).then((out) => {
    if (ctrl.signal.aborted) return stepStopped(p, s, ctrl.signal.reason);
    writeStepReport(p, s, out);
    const f = out.finished ?? { outcome: 'failed', summary: `The worker ended without reporting. Its last words: ${one(out.text, 1500) || '(none)'}`, files: [] };
    audit.end(did, { outcome: f.outcome === 'done' ? 'done' : 'failed', result: `${f.outcome}: ${one(f.summary, 400)}` });
    return stepEnded(p, s, f, out.actions.length);
  }).catch((err) => {
    if (ctrl.signal.aborted) return stepStopped(p, s, ctrl.signal.reason);
    audit.end(did, { outcome: 'failed', result: `Error: ${err.message}` });
    // An empty answer from the model (llm.js emptyAnswer): trying again sends the same thing and is charged again, so
    // the step stops and waits for Travis.
    if (err.blocked) return stepEnded(p, s, { outcome: 'blocked', summary: `${err.message} Not retried, so it isn't charged again.`, files: [] }, 0);
    return stepEnded(p, s, { outcome: 'failed', summary: `The worker crashed: ${err.message}`, files: [] }, 0);
  }).catch((err) => log('error', { where: 'project step', message: err.message }))
    .finally(() => { live.delete(k); save(p); soon(); });
}

// A worker stopped on purpose: paused, it goes again later; skipped or cancelled, that already stands.
function stepStopped(p, s, why) {
  if (s.status !== 'running') return;
  s.status = why === 'cancel' ? 'cancelled' : 'pending';
  s.startedAt = null;
  log('project-step', { message: `${p.name}: ${s.id} stopped (${why ?? 'stopped'})`, project: p.id, step: s.id });
}

const took = (ms) => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

async function stepEnded(p, s, f, calls) {
  const mins = took(Date.now() - s.startedAt);
  log('project-step', { message: `${p.name}: ${s.id} ${f.outcome} after ${mins}, ${calls} tool calls`, project: p.id, step: s.id, outcome: f.outcome });
  if (f.outcome === 'done') {
    s.status = 'done';
    s.endedAt = Date.now();
    s.result = { summary: f.summary, files: f.files };
    for (const g of rollUp(p)) await post(p, `🧩 Big piece done: **${g.title}**`);
    const pr = progress(p);
    return post(p, `✅ **${s.title}** (${pr.done}/${pr.total}, ${mins})\n${one(f.summary, 700)}`);
  }
  if (f.outcome === 'blocked') {
    s.status = 'stuck';
    s.question = f.summary;
    s.attempts.push({ at: Date.now(), outcome: 'blocked', summary: f.summary });
    return post(p, `✋ **${s.title}** needs you, sir: ${one(f.summary, 900)}\n(Tell me in Discord: I'll pass it on and retry the step, or skip it.)`, { spoken: `Sir, the ${p.name} project needs you on ${s.title}. ${one(f.summary, 300)}`, milestone: true });
  }
  s.attempts.push({ at: Date.now(), outcome: 'failed', summary: f.summary });
  if (s.attempts.length < ATTEMPTS) {
    s.status = 'pending';
    s.startedAt = null;
    return post(p, `⚠️ **${s.title}** failed (try ${s.attempts.length} of ${ATTEMPTS}): ${one(f.summary, 500)}\nTrying again another way.`);
  }
  if (s.repaired) return stuck(p, s, `It failed ${s.attempts.length} times even after being replanned. Last: ${one(f.summary, 500)}`);
  s.status = 'planning';
  save(p);
  return replan(p, s);
}

async function replan(p, s) {
  const k = keyOf(p, s);
  planning.add(k);
  try {
    const out = await doctor(p, s);
    if (out.ask) return stuck(p, s, out.ask);
    s.repaired = true;
    s.split = false;
    const kids = addChildren(p, s, out.steps);
    await post(p, `🩺 **${s.title}** failed ${s.attempts.length} times; replanned it as ${kids.length} new step${kids.length > 1 ? 's' : ''}: ${kids.map((x) => x.title).join('; ')}`);
  } catch (err) {
    await stuck(p, s, `It failed ${s.attempts.length} times and replanning it failed too (${err.message}).`);
  } finally { planning.delete(k); save(p); soon(); }
}

async function stuck(p, s, question) {
  s.status = 'stuck';
  s.question = question;
  save(p);
  return post(p, `✋ **${s.title}** is stuck, sir: ${one(question, 900)}\nThe rest carries on where it can. Tell me what to do (retry it with new instructions, or skip it).`, { spoken: `Sir, ${s.title} on the ${p.name} project is stuck and needs you.`, milestone: true });
}

async function breakDown(p, s) {
  const k = keyOf(p, s);
  planning.add(k);
  s.status = 'planning';
  save(p);
  try {
    const planned = await planPiece(p, s);
    const kids = addChildren(p, s, planned);
    const pr = progress(p);
    await post(p, `🔀 Broke down **${s.title}** into ${kids.length} steps (${pr.text}):\n${kids.map((x) => `• ${x.title}${x.split ? ' (big piece)' : ''}`).join('\n')}`.slice(0, 1900));
  } catch (err) {
    s.status = 'pending';
    s.split = false; // planned as one step instead: a worker takes it whole
    await post(p, `⚠️ Couldn't break down **${s.title}** (${one(err.message, 200)}); a worker takes it as one step.`);
  } finally { planning.delete(k); save(p); soon(); }
}

// ---- The loop ----
let ticking = false, again = false;
const soon = () => setTimeout(tick, 200);
async function tick() {
  if (ticking) { again = true; return; }
  ticking = true;
  try {
    for (const p of projects.values()) {
      if (p.status !== 'running') continue;
      for (const g of rollUp(p)) await post(p, `🧩 Big piece done: **${g.title}**`);
      const all = steps(p);
      if (all.every((s) => SETTLED.has(s.status) || s.status === 'cancelled')) { await finish(p); continue; }
      for (const s of ready(p)) {
        if (s.split && s.depth < MAX_DEPTH) { if (!planning.has(keyOf(p, s))) breakDown(p, s); continue; }
        if (live.size >= WORKERS || runningIn(p) >= p.parallel) break;
        runStep(p, s);
      }
      const busy = runningIn(p) || all.some((s) => s.status === 'planning') || ready(p).length;
      if (!busy) {
        const stuckOnes = all.filter((s) => s.status === 'stuck');
        p.status = 'stuck';
        save(p);
        await post(p, `⏸️ **${p.name}** can't go further without you, sir (${progress(p).text}). Waiting on: ${stuckOnes.map((s) => `${s.title} — ${one(s.question, 200)}`).join('; ') || 'nothing ready (check the plan)'}`, { spoken: `Sir, the ${p.name} project is waiting on you.`, milestone: true });
        continue;
      }
      if (Date.now() - (p.lastDigest ?? p.startedAt) >= DIGEST_MS) await digest(p);
    }
  } catch (err) { log('error', { where: 'project loop', message: err.message }); }
  finally { ticking = false; if (again) { again = false; soon(); } }
}

async function digest(p) {
  p.lastDigest = Date.now();
  save(p);
  const now = steps(p).filter((s) => s.status === 'running').map((s) => `${s.title} (${Math.round((Date.now() - s.startedAt) / 60_000)} min)`);
  const next = ready(p).slice(0, 4).map((s) => s.title);
  const pl = steps(p).filter((s) => s.status === 'planning').map((s) => s.title);
  await post(p, `⏳ **${p.name}**: ${progress(p).text}, ${Math.round((Date.now() - p.startedAt) / 60_000)} min in.${now.length ? `\nWorking on: ${now.join('; ')}` : ''}${pl.length ? `\nPlanning: ${pl.join('; ')}` : ''}${next.length ? `\nUp next: ${next.join('; ')}` : ''}`);
}

async function finish(p) {
  p.status = 'done';
  p.endedAt = Date.now();
  save(p);
  const mins = Math.round((p.endedAt - p.startedAt) / 60_000);
  let report = '';
  try {
    report = (await subscriptions.ask([
      { role: 'system', content: 'Write the final report of a finished project for ' + OWNER + ', in plain words: what was built and where it is, how to run or use it, how it was checked, and anything left open or worth knowing. Short sections, markdown, no filler.' },
      { role: 'user', content: `Project: ${p.name}\nGoal: ${p.goal}\nFolder: ${p.folder}\n\nWhat every step reported:\n${leaves(p).map((s) => `- ${s.title} [${s.status}]: ${one(s.result?.summary ?? s.question ?? '', 1500)}`).join('\n')}`.slice(0, 60_000) },
    ], { what: 'project report' })).trim();
  } catch (err) { report = `(The report couldn't be written: ${err.message})`; }
  const file = path.join(projectDir(p.id), 'report.md');
  writeFileSync(file, `# ${p.name}: final report\n\nGoal: ${p.goal}\nFolder: ${p.folder}\nTook ${mins} min; ${progress(p).text}.\n\n${report}\n\n## Steps\n${leaves(p).map((s) => `- [${s.status}] ${s.title}: ${one(s.result?.summary ?? '', 400)}`).join('\n')}\n`);
  log('project', { message: `${p.name}: done in ${mins} min`, project: p.id });
  audit.event({ who: NAME, action: 'project', what: `finished project "${p.name}"`, result: `${progress(p).text}, ${mins} min; report ${file}` });
  const skipped = leaves(p).filter((s) => s.status === 'skipped').length;
  await post(p, `🏁 **${p.name}** is done, sir (${mins} min, ${progress(p).done} steps${skipped ? `, ${skipped} skipped` : ''}).\n${one(report.replace(/^#+.*$/gm, '').trim(), 1200)}`, { file, spoken: `Sir, the ${p.name} project is done. The report is in the channel.`, milestone: true });
}

// ---- Posting ----
async function post(p, text, opts = {}) {
  if (opts.milestone) memory.roomLine(`${NAME} (project "${p.name}" update)`, text, 'projects');
  log('project-post', { project: p.id, text: one(text, 300) });
  if (!discord?.post) return;
  try { await discord.post(p, `📋 **${p.name}** · ${text}`, opts); }
  catch (err) { log('error', { where: 'project post', message: err.message }); }
}

// ---- Starting, and Travis's hands on it (the project tool) ----
function projectId(name) {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  let id = `${d}-${slug(name, 30)}`, n = 2;
  while (projects.has(id) || existsSync(projectDir(id))) id = `${d}-${slug(name, 30)}-${n++}`;
  return id;
}
function findProject(which) {
  const all = [...projects.values()];
  if (!which) {
    const open = all.filter((p) => ['running', 'stuck', 'paused', 'planned'].includes(p.status));
    if (open.length === 1) return open[0];
    throw new Error(open.length ? `which project? ${open.map((p) => `${p.id} (${p.name}, ${p.status})`).join('; ')}` : 'there are no open projects');
  }
  const w = String(which).toLowerCase();
  const hit = projects.get(which) ?? all.find((p) => p.id === w) ?? all.filter((p) => p.name.toLowerCase().includes(w) || p.id.includes(slug(w))).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!hit) throw new Error(`no project "${which}"`);
  return hit;
}
function findStep(p, which) {
  const s = p.steps[which] ?? steps(p).find((x) => x.id.endsWith(`/${which}`)) ?? steps(p).find((x) => x.title.toLowerCase() === String(which).toLowerCase()) ?? steps(p).find((x) => x.title.toLowerCase().includes(String(which).toLowerCase()));
  if (!s) throw new Error(`no step "${which}" in ${p.name}`);
  return s;
}

const ICON = { pending: '·', running: '▶', done: '✓', skipped: '↷', failed: '✗', stuck: '✋', planning: '…', group: '▸', cancelled: '✗' };
function tree(p, { brief = false } = {}) {
  return steps(p).map((s) => `${'  '.repeat(s.depth)}${ICON[s.status] ?? '?'} ${s.id}: ${s.title}${s.split && !s.children.length ? ' [big piece: broken down when its turn comes]' : ''}${s.depends_on.length ? ` (after ${s.depends_on.map((d) => d.split('/').pop()).join(', ')})` : ''}${s.status === 'stuck' ? ` — STUCK: ${one(s.question, 200)}` : ''}${s.attempts.length && s.status !== 'done' ? ` [${s.attempts.length} failed tr${s.attempts.length > 1 ? 'ies' : 'y'}]` : ''}${brief ? `\n${'  '.repeat(s.depth)}    ${one(s.brief, 400)}` : ''}`).join('\n');
}
function statusText(p) {
  const pr = progress(p);
  const running = steps(p).filter((s) => s.status === 'running').map((s) => `${s.title} (${Math.round((Date.now() - s.startedAt) / 60_000)} min)`);
  const last = steps(p).filter((s) => s.status === 'done' && !s.children.length).sort((a, b) => b.endedAt - a.endedAt).slice(0, 5);
  return [
    `${p.name} [${p.id}]: ${p.status}. ${pr.text}.${p.startedAt ? ` Started ${new Date(p.startedAt).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'short', timeStyle: 'short' })}.` : ''}`,
    `Folder: ${p.folder || '(none)'}. Updates go to: ${p.channels?.length ? p.channels.map((c) => c.name).join(', ') : `${OWNER} by DM`}. Up to ${p.parallel} steps at once.`,
    running.length ? `Working on now: ${running.join('; ')}` : '',
    last.length ? `Last done:\n${last.map((s) => `- ${s.title}: ${one(s.result?.summary, 300)}`).join('\n')}` : '',
    steps(p).some((s) => s.status === 'stuck') ? `Needs ${OWNER}:\n${steps(p).filter((s) => s.status === 'stuck').map((s) => `- ${s.id} ${s.title}: ${one(s.question, 400)}`).join('\n')}` : '',
    p.notes?.length ? `${OWNER}'s notes: ${p.notes.map((n) => n.text).join(' | ')}` : '',
    `Plan:\n${tree(p)}`,
    p.status === 'done' ? `Report: ${path.join(projectDir(p.id), 'report.md')}` : '',
  ].filter(Boolean).join('\n');
}

// Every project in a few lines (what it is, how far along), for where the assistant needs to know them without the tool: the site.
export function brief() {
  if (!projects.size) loadAll(); // only reads the project files
  return [...projects.values()].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)).slice(0, 12)
    .map((p) => `- ${p.name}: ${p.status}, ${progress(p).text}. ${one(p.summary || p.goal, 300)}`).join('\n');
}

// For Jarvis's window (gui-link.js): every project in short, and one whole (its steps in plan order, with depth).
const shortOf = (p) => ({ id: p.id, name: p.name, status: p.status, summary: p.summary, goal: p.goal, folder: p.folder, progress: progress(p), createdAt: p.createdAt, startedAt: p.startedAt, endedAt: p.endedAt, updatedAt: p.updatedAt, channels: p.channels ?? [], parallel: p.parallel,
  running: steps(p).filter((s) => s.status === 'running').length, stuck: steps(p).filter((s) => s.status === 'stuck').length, planning: steps(p).some((s) => planning.has(keyOf(p, s))) });
export function listData() {
  if (!projects.size) loadAll();
  return [...projects.values()].sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt)).map(shortOf);
}
export function projectData(id) {
  const p = findProject(id);
  return {
    ...shortOf(p), notes: p.notes ?? [], report: p.status === 'done' && existsSync(path.join(projectDir(p.id), 'report.md')) ? readFileSync(path.join(projectDir(p.id), 'report.md'), 'utf8') : null,
    steps: steps(p).map((s) => ({ id: s.id, title: s.title, brief: s.brief, status: s.status, depth: s.depth, split: !!s.split, children: s.children ?? [], depends_on: s.depends_on, question: s.question ?? null,
      attempts: (s.attempts ?? []).map((a) => ({ at: a.at, outcome: a.outcome, summary: one(a.summary, 600) })), startedAt: s.startedAt ?? null, endedAt: s.endedAt ?? null,
      result: s.result ? { summary: s.result.summary, files: s.result.files ?? [] } : null, hasReport: existsSync(stepFile(p, s.id)) })),
  };
}
export function stepReport(id, step) {
  const p = findProject(id);
  const s = findStep(p, step);
  return existsSync(stepFile(p, s.id)) ? readFileSync(stepFile(p, s.id), 'utf8') : null;
}

async function setChannels(p, names) {
  const list = (Array.isArray(names) ? names : String(names ?? '').split(/[,;\s]+/)).map((s) => String(s).trim()).filter(Boolean);
  if (!list.length) { p.channels = []; return ''; }
  if (!discord?.resolve) { p.channels = list.map((n) => ({ name: n, id: null })); return ''; }
  const found = await discord.resolve(list);
  p.channels = found.filter((c) => c.id).map((c) => ({ id: c.id, name: c.name }));
  const missing = found.filter((c) => !c.id).map((c) => c.asked);
  return missing.length ? `No channel found for: ${missing.join(', ')} (make it with moderate create_channel, then set channels again). ` : '';
}

async function create({ goal, name, folder, channels, notes, parallel }) {
  if (!String(goal ?? '').trim()) throw new Error('what is the project? (goal)');
  const planned = await planProject({ goal, name, folder, notes });
  const p = {
    id: projectId(planned.name), name: planned.name, goal: String(goal).trim(), summary: planned.summary, folder: planned.folder,
    status: 'planned', parallel: Math.min(Math.max(Number(parallel) || 3, 1), 8), channels: [], notes: notes ? [{ at: Date.now(), text: String(notes) }] : [],
    steps: {}, order: [], createdAt: Date.now(), startedAt: null, endedAt: null, lastDigest: null,
  };
  for (const s of planned.steps) { p.steps[s.id] = newStep(s); p.order.push(s.id); }
  const warn = await setChannels(p, channels);
  projects.set(p.id, p);
  save(p);
  audit.event({ who: NAME, action: 'project', what: `planned project "${p.name}" (${planned.steps.length} steps)`, result: p.id, because: one(goal, 300) });
  return { p, warn };
}

async function begin(p) {
  if (p.status === 'running') return `${p.name} is already running.`;
  if (p.status === 'done') return `${p.name} is already done.`;
  p.status = 'running';
  p.startedAt ??= Date.now();
  p.lastDigest = Date.now();
  save(p);
  audit.event({ who: NAME, action: 'project', what: `started project "${p.name}"`, result: progress(p).text });
  await post(p, `🚀 Project accepted, sir. ${p.summary}\nFolder: ${p.folder || '(none)'} · up to ${p.parallel} steps at once\n\n**Plan**\n${steps(p).filter((s) => s.depth === 0).map((s, i) => `${i + 1}. ${s.title}${s.split ? ' *(big piece: broken down when its turn comes)*' : ''}${s.depends_on.length ? ` ← ${s.depends_on.join(', ')}` : ''}`).join('\n')}`.slice(0, 3800), { spoken: `Project ${p.name} is under way, sir. I'll keep you posted.`, milestone: true });
  soon();
  return `Started ${p.name} [${p.id}]: ${progress(p).text}. Updates go to ${p.channels.length ? p.channels.map((c) => `#${c.name}`).join(', ') : `${OWNER} by DM`}.`;
}

export async function projectTool(a = {}) {
  const action = a.action ?? 'list';
  try {
    switch (action) {
      case 'plan': {
        const { p, warn } = await create(a);
        return `${warn}Planned "${p.name}" [${p.id}], not started yet: ${p.summary}\nFolder: ${p.folder}\nUpdates will go to: ${p.channels.length ? p.channels.map((c) => `#${c.name}`).join(', ') : `${OWNER} by DM`}.\n\n${tree(p, { brief: true })}\n\nShow ${OWNER} the plan in a few lines; start it (project start) when they accept.`;
      }
      case 'start': {
        if (a.goal && !a.project) { const { p, warn } = await create(a); return `${warn}${await begin(p)}\n\nPlan:\n${tree(p)}`; }
        const p = findProject(a.project);
        if (a.channels) await setChannels(p, a.channels);
        return begin(p);
      }
      case 'list': {
        const all = [...projects.values()].sort((x, y) => y.createdAt - x.createdAt);
        return all.map((p) => `${p.id}: ${p.name} — ${p.status}, ${progress(p).text}`).join('\n') || 'No projects yet.';
      }
      case 'status': return statusText(findProject(a.project));
      case 'show': {
        const p = findProject(a.project);
        if (a.step) { const s = findStep(p, a.step); const file = stepFile(p, s.id); return existsSync(file) ? readFileSync(file, 'utf8').slice(0, 20_000) : `${s.id} (${s.status}): ${s.title}\n${s.brief}${s.question ? `\nQuestion: ${s.question}` : ''}${s.attempts.length ? `\nTries:\n${s.attempts.map((t) => `- ${t.outcome}: ${one(t.summary, 600)}`).join('\n')}` : ''}`; }
        return `${p.name} [${p.id}], ${p.status}: ${p.summary}\n\n${tree(p, { brief: true })}`;
      }
      case 'steer': {
        const p = findProject(a.project);
        if (!a.text) return 'Error: what should the workers know? (text)';
        (p.notes ??= []).push({ at: Date.now(), text: String(a.text) });
        save(p);
        await post(p, `📝 Noted for every step from here: ${one(a.text, 500)}`);
        return `Noted on ${p.name}: every step from now on sees it.`;
      }
      case 'retry_step': {
        const p = findProject(a.project);
        const s = findStep(p, a.step);
        if (s.status === 'running') return `${s.title} is running right now.`;
        if (s.children.length) return `${s.title} was broken down; retry one of its pieces: ${s.children.join(', ')}`;
        if (a.brief) s.brief = `${a.brief}`;
        if (a.answer) s.brief += `\n\n${OWNER}'s answer to "${one(s.question, 300)}": ${a.answer}`;
        s.status = 'pending'; s.attempts = []; s.question = null; s.repaired = false;
        if (p.status === 'stuck') p.status = 'running';
        save(p); soon();
        await post(p, `🔁 Retrying **${s.title}**${a.answer ? ` with your answer: ${one(a.answer, 300)}` : a.brief ? ' with new instructions' : ''}.`);
        return `${s.title} goes again${p.status === 'running' ? '' : ` (the project is ${p.status}: resume it to run)`}.`;
      }
      case 'skip_step': {
        const p = findProject(a.project);
        const s = findStep(p, a.step);
        live.get(keyOf(p, s))?.abort('cancel');
        const under = steps(p).filter((x) => x.id.startsWith(`${s.id}/`));
        for (const x of [s, ...under]) { if (!SETTLED.has(x.status)) { x.status = 'skipped'; x.endedAt = Date.now(); x.result ??= { summary: `Skipped at ${OWNER}'s word${a.text ? `: ${a.text}` : ''}.`, files: [] }; } live.get(keyOf(p, x))?.abort('cancel'); }
        if (p.status === 'stuck') p.status = 'running';
        save(p); soon();
        await post(p, `↷ Skipped **${s.title}**${a.text ? `: ${one(a.text, 300)}` : ''}.`);
        return `Skipped ${s.title}; what waited on it goes ahead.`;
      }
      case 'add_step': {
        const p = findProject(a.project);
        if (!a.title || !a.brief) return 'Error: a new step needs a title and a brief.';
        const [s] = checkSteps([{ id: a.step || a.title, title: a.title, brief: a.brief, depends_on: a.depends_on ?? [], split: a.split }], new Set(Object.keys(p.steps)));
        if (p.steps[s.id]) s.id = `${s.id}-${Date.now().toString(36).slice(-4)}`;
        p.steps[s.id] = newStep(s);
        p.order.push(s.id);
        // Steps that should wait for this one (only ones not started yet).
        for (const b of [].concat(a.blocks ?? [])) { const t = findStep(p, b); if (t.status === 'pending') t.depends_on.push(s.id); }
        if (['stuck', 'done'].includes(p.status)) p.status = 'running';
        save(p); soon();
        await post(p, `➕ Added a step: **${s.title}**${s.depends_on.length ? ` (after ${s.depends_on.join(', ')})` : ''}.`);
        return `Added ${s.id} to ${p.name}.`;
      }
      case 'pause': {
        const p = findProject(a.project);
        p.status = 'paused';
        save(p);
        const running = steps(p).filter((s) => s.status === 'running');
        if (a.now) for (const s of running) live.get(keyOf(p, s))?.abort('pause');
        await post(p, `⏸️ Paused at your word${running.length ? (a.now ? `; stopped ${running.length} running step(s), they go again on resume` : `; ${running.length} running step(s) finish first`) : ''}.`);
        return `Paused ${p.name}.`;
      }
      case 'resume': {
        const p = findProject(a.project);
        if (!['paused', 'stuck', 'planned'].includes(p.status)) return `${p.name} is ${p.status}.`;
        if (p.status === 'planned') return begin(p);
        p.status = 'running';
        save(p); soon();
        await post(p, `▶️ Resumed (${progress(p).text}).`);
        return `Resumed ${p.name}.`;
      }
      case 'cancel': {
        const p = findProject(a.project);
        for (const s of steps(p)) { live.get(keyOf(p, s))?.abort('cancel'); if (!SETTLED.has(s.status) && s.status !== 'group') s.status = 'cancelled'; }
        p.status = 'cancelled';
        p.endedAt = Date.now();
        save(p);
        audit.event({ who: NAME, action: 'project', what: `cancelled project "${p.name}"`, result: progress(p).text });
        await post(p, `🛑 Cancelled at your word (${progress(p).text}). What was done stays where it is.`, { milestone: true });
        return `Cancelled ${p.name}. Background jobs its steps started keep running: job_status lists them.`;
      }
      case 'channels': {
        const p = findProject(a.project);
        const warn = await setChannels(p, a.channels);
        save(p);
        return `${warn}${p.name} updates go to ${p.channels.length ? p.channels.map((c) => `#${c.name}`).join(', ') : `${OWNER} by DM`}.`;
      }
      case 'parallel': {
        const p = findProject(a.project);
        p.parallel = Math.min(Math.max(Number(a.parallel) || 3, 1), 8);
        save(p); soon();
        return `${p.name} runs up to ${p.parallel} steps at once.`;
      }
      default: return 'Error: action is plan, start, list, status, show, steer, retry_step, skip_step, add_step, pause, resume, cancel, channels or parallel.';
    }
  } catch (err) { return `Error: ${err.message}`; }
}

// Loaded at start: a project that was running carries on (a step a restart cut off is done again).
export function start() {
  loadAll();
  for (const p of projects.values()) {
    let cut = 0;
    for (const s of steps(p)) {
      if (s.status === 'running') { s.status = 'pending'; s.startedAt = null; s.attempts.push({ at: Date.now(), outcome: 'interrupted', summary: NAME + ' restarted while this step was being done; whatever it finished may already be in place (check before redoing it), and any background job it started may still be running (job_status).' }); cut++; }
      if (s.status === 'planning') s.status = s.repaired || s.attempts.length >= ATTEMPTS ? 'stuck' : 'pending';
    }
    if (cut || p.status === 'running') save(p);
    if (p.status === 'running') log('project', { message: `${p.name}: carrying on after a restart${cut ? ` (${cut} step(s) cut off, done again)` : ''}`, project: p.id });
  }
  clearInterval(timer);
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  soon();
}
export function stop() { clearInterval(timer); for (const c of live.values()) c.abort('pause'); }

export const _test = { projects, steps, ready, progress, tree, statusText, setDiscordForTest: setDiscord, live };
