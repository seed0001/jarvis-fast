import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, openSync, writeSync, fsyncSync, closeSync, renameSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, OWNER, NAME } from './config.js';
import { log } from './log.js';
import * as audit from './audit.js';

// Amy's training desk (Travis, 2026-12-02: "[They need] to orchestrate the whole training process... coming up with new
// training data sets... downloading some... compile it all, feed it into her training, start the training, let me know
// when it's done, check on all the progress, all of it"). The desk itself is AI Evolution's brain/amy_desk.py, which
// does the work and keeps the state (her sets, the runs, a live status file per run); this is Jarvis's hands on it:
//   amy_training_status  (safe) sets, show, status, runs, versions
//   amy_training         make, download, import, compile, train, stop, use (the long ones run as background jobs)
// and the watcher, which reads the desk's status files every 20 s and tells Travis, in a DM (and out loud in a call,
// at a quiet moment, for the ends): a run started, each quarter of it, done (with the new version tried on three lines
// and Amy back online) or failed (and Amy back on her old version), and a set made or downloaded.

export const AIEVO = process.env.AIEVO_DIR || 'C:\\Bots\\ai-evolution';
const PY = path.join(AIEVO, '.venv-gpu', 'Scripts', 'python.exe');
const DESK = path.join(AIEVO, 'brain', 'amy_desk.py');
const RUNS = path.join(AIEVO, 'brain', 'desk', 'runs');
const WORK = path.join(AIEVO, 'brain', 'desk', 'work');
const ACTIVE = path.join(AIEVO, 'brain', 'desk', 'active.json');
const SEEN = path.join(DATA_DIR, 'desk-watch.json');
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const readJson = (f, d = null) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };

// The desk is waited on until it EXITS, never until its output pipe closes. Found 2026-12-03: use, wipe and restart
// start Amy's windows (start-amy.bat), which inherit that pipe and hold it open for as long as she runs, so the call
// never came back: put on the base model at 07:25, Amy switched and restarted, and Jarvis never heard, never logged it,
// and told Travis two minutes later they hadn't touched her. AMY_DESK_BY: the desk's own audit log says Jarvis did it.
const BY = { AMY_DESK_BY: NAME };
function desk(args, timeoutS = 600) {
  return new Promise((resolve) => {
    const child = spawn(PY, [DESK, ...args], { cwd: AIEVO, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...BY } });
    let out = '', errOut = '', timedOut = false, done = false;
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { errOut += d; });
    const timer = setTimeout(() => { timedOut = true; execFile('taskkill', ['/PID', String(child.pid), '/F'], { windowsHide: true }, () => {}); }, timeoutS * 1000);
    const finish = (code, err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // Let what's already written arrive, then let go of the pipes (Amy's windows may still hold them).
      setTimeout(() => {
        child.stdout.destroy(); child.stderr.destroy();
        const text = `${out.trim()}${errOut.trim() ? `\n${errOut.trim().split('\n').slice(-15).join('\n')}` : ''}`.trim();
        if (err) return resolve(`Error: ${err.message}`);
        if (timedOut) return resolve(`Error: the desk was stopped after ${timeoutS} s.${text ? `\n${text}` : ''}`);
        resolve(code && !text ? `Error: the desk exited with code ${code}` : (text || '(no output)'));
      }, 200);
    };
    child.on('error', (err) => finish(null, err));
    child.on('exit', (code) => finish(code));
  });
}

const landing = (name) => path.join(AIEVO, 'brain', 'data', 'desk', `${name}.jsonl`);
const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');

export async function statusTool({ action = 'status', set, run, n }) {
  switch (action) {
    case 'sets': return desk(['sets'], 120);
    case 'show': if (!set) return 'Error: which set (set)?'; return desk(['show', set, '--n', String(Math.min(Number(n) || 3, 10))], 120);
    case 'status': return desk(run ? ['status', slug(run)] : ['status'], 120);
    case 'runs': return desk(['runs'], 60);
    case 'versions': return desk(['versions'], 60);
    case 'writers': return desk(['writers'], 60);
    case 'where': return desk(['where'], 60);
    case 'persona': return desk(['persona'], 60);
    default: return 'Error: action is sets, show, status, runs, versions, writers, where or persona.';
  }
}

// startJob comes from tools.js (the background jobs: they outlive restarts).
export async function trainingTool(a, startJob) {
  const job = async (name, args) => {
    const started = await startJob({ name, cwd: AIEVO, command: `$env:AMY_DESK_BY = ${q(NAME)}; &${q(PY)} ${q(DESK)} ${args.map((x) => q(x)).join(' ')}` });
    return `${started}\nI'll tell ${OWNER} when it's done (the desk watcher), and job_status or amy_training_status shows it as it goes.`;
  };
  switch (a.action) {
    case 'make': {
      if (!a.name || !a.brief) return 'Error: make needs name and brief.';
      const args = ['make', slug(a.name), '--brief', String(a.brief), '--n', String(Math.max(1, Math.min(Number(a.n) || 100, 2000)))];
      if (a.who) args.push('--who', String(a.who));
      if (a.turns) args.push('--turns', String(a.turns));
      if (a.writer) args.push('--writer', String(a.writer));
      if (a.persona) args.push('--persona', String(a.persona));
      return `${await job(`make set ${slug(a.name)}`, args)}\nIt lands as the set desk/${slug(a.name)}: ${landing(slug(a.name))}, with ${landing(slug(a.name)).replace(/\.jsonl$/, '.md')} to read.`;
    }
    case 'download': {
      if (!a.repo) return 'Error: download needs repo (owner/name on Hugging Face).';
      const args = ['download', String(a.repo)];
      const name = slug(a.name || String(a.repo).split('/').pop());
      args.push('--name', name);
      for (const [k, f] of [['config', '--config'], ['split', '--split'], ['limit', '--limit'], ['user_role', '--user-role'], ['amy_role', '--amy-role'], ['text_column', '--text-column'], ['ask', '--ask']]) if (a[k]) args.push(f, String(a[k]));
      return `${await job(`download ${a.repo}`, args)}\nIt lands as the set desk/${name}: ${landing(name)}; the raw files in ${path.join(AIEVO, 'brain', 'data', 'imported', 'hf', String(a.repo).replace('/', '__'))}.`;
    }
    case 'import': {
      if (!a.path || !a.name) return 'Error: import needs path and name.';
      const args = ['import', String(a.path), '--name', slug(a.name)];
      for (const [k, f] of [['limit', '--limit'], ['user_role', '--user-role'], ['amy_role', '--amy-role'], ['text_column', '--text-column'], ['ask', '--ask']]) if (a[k]) args.push(f, String(a[k]));
      return `${await job(`import ${slug(a.name)}`, args)}\nIt lands as the set desk/${slug(a.name)}: ${landing(slug(a.name))}.`;
    }
    case 'compile': {
      if (!a.run || !a.use) return 'Error: compile needs run (a name for it) and use ("set:N,set:all").';
      const args = ['compile', slug(a.run), '--use', String(a.use), '--from', String(a.from || 'current'), '--passes', String(a.passes || 3), '--lr', String(a.lr || 1e-5)];
      if (a.replay != null) args.push('--replay', String(a.replay));
      if (a.note) args.push('--note', String(a.note));
      return desk(args, 300);
    }
    case 'train': {
      if (!a.run) return 'Error: which run (compile it first)?';
      const run = slug(a.run);
      if (!existsSync(path.join(RUNS, `${run}.json`))) return `Error: there's no run ${run}; compile it first.`;
      if (existsSync(path.join(RUNS, `${run}.status.json`))) return `Error: run ${run} was already started; compile a new one.`;
      const act = readJson(ACTIVE);
      if (act) return `Error: run ${act.run} is training now (amy_training_status status). One at a time.`;
      return job(`train Amy: run ${run}`, ['train', run]);
    }
    case 'stop': return desk(['stop'], 600);
    case 'use': if (!a.version) return 'Error: which version?'; return desk(['use', String(a.version)], 600);
    case 'set_talk': {
      if (!a.say && a.least == null && a.paragraphs == null) return 'Error: set_talk needs say, least or paragraphs.';
      const args = ['talk', '--band', String(a.band || 'all')];
      if (a.say) args.push('--say', String(a.say));
      if (a.least != null) args.push('--least', String(Math.max(0, Math.round(Number(a.least)))));
      if (a.paragraphs != null) args.push('--paragraphs', String(Math.max(1, Math.round(Number(a.paragraphs)))));
      return desk(args, 600);
    }
    case 'wipe_memory': return desk(['wipe'], 600);
    case 'restart': return desk(['restart'], 600);
    default: return 'Error: action is make, download, import, compile, train, stop, use, set_talk, wipe_memory or restart.';
  }
}

// ---- the watcher ----------------------------------------------------------------------------------------------------
let announce = async () => {};
export function setAnnouncer(fn) { announce = fn; }

const ago = (s) => { s = Math.round(s); return s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`; };
const files = (dir, test) => { try { return readdirSync(dir).filter(test).map((f) => path.join(dir, f)); } catch { return []; } };

function runNews(st, seen) {
  const key = `run:${st.run}`;
  const was = seen[key] ?? { phase: null, quarter: 0 };
  const out = [];
  if (st.phase === 'training' && was.phase !== 'training' && !['done', 'failed'].includes(was.phase)) {
    out.push({ text: `Amy's training started, sir: run ${st.run}, ${st.version} on top of ${st.from}, ${st.steps} steps, about ${ago(st.estimate_s ?? 0)}. Amy is offline until it's done.`, spoken: null });
  }
  if (st.phase === 'training' && st.step && st.steps) {
    const quarter = Math.floor((4 * st.step) / st.steps);
    if (quarter > (was.quarter ?? 0) && quarter < 4) {
      out.push({ text: `Amy's training is ${quarter * 25}% through, sir: step ${st.step} of ${st.steps}, loss ${st.loss_first} → ${st.loss}${st.eta_s ? `, about ${ago(st.eta_s)} left` : ''}.`, spoken: null });
      was.quarter = quarter;
    }
  }
  if (st.phase === 'done' && was.phase !== 'done') {
    const tried = (st.samples ?? []).map((s) => `${OWNER}: ${s.travis}\nAmy: ${s.amy}`).join('\n');
    out.push({
      text: `Amy's training is done, sir: ${st.version} (run ${st.run}), loss ${st.loss_first} → ${st.loss}, ${ago(st.train_seconds ?? 0)} on the card. She's back online on it.${tried ? `\nTried on three lines:\n${tried}` : ''}`,
      spoken: `Sir, Amy's training is done. She's back online on ${st.version.replace(/-/g, ' ')}, and her loss went from ${st.loss_first} to ${st.loss}.`,
    });
  }
  if (st.phase === 'failed' && was.phase !== 'failed') {
    out.push({ text: `Amy's training failed, sir (run ${st.run}): ${st.error}${st.restored ? `\n${st.restored}.` : ''}`, spoken: `Sir, Amy's training failed: ${String(st.error).split('\n')[0]}. ${st.restored ?? ''}` });
  }
  seen[key] = { phase: st.phase, quarter: st.phase === 'training' ? (was.quarter ?? 0) : 0 };
  return out;
}

function workNews(w, seen) {
  const key = `work:${w.set}:${w.started}`;
  if (seen[key] === w.state || w.state === 'running') return [];
  seen[key] = w.state;
  if (w.state === 'done') {
    const how = w.kind === 'make' ? `made ${w.kept} conversations to your brief` : `${w.kind} ${w.kept} conversations${w.source ? ` from ${w.source}` : ''}${w.left_out ? ` (${w.left_out} rows left out)` : ''}`;
    return [{ text: `The training set ${w.set} is ready, sir: ${how}.\nFile: ${w.file}${w.read ? `\nTo read: ${w.read}` : ''}${w.raw ? `\nRaw download: ${w.raw}` : ''}`, spoken: `Sir, the training set ${w.set.replace(/^desk\//, '')} is ready.` }];
  }
  return [{ text: `The training set ${w.set} failed, sir: ${w.error}`, spoken: `Sir, the training set ${w.set.replace(/^desk\//, '')} failed.` }];
}

function tick(silent = false) {
  const seen = readJson(SEEN, {}) ?? {};
  const news = [];
  for (const f of files(RUNS, (x) => x.endsWith('.status.json'))) { const st = readJson(f); if (st?.run) news.push(...runNews(st, seen)); }
  for (const f of files(WORK, (x) => x.endsWith('.json'))) { const w = readJson(f); if (w?.set) news.push(...workNews(w, seen)); }
  // Flushed to disk before it replaces the old list, so a power cut can't leave it blank.
  const fd = openSync(`${SEEN}.tmp`, 'w');
  try { writeSync(fd, JSON.stringify(seen, null, 1)); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(`${SEEN}.tmp`, SEEN);
  if (silent) return;
  for (const n of news) {
    log('desk', { message: n.text.split('\n')[0] });
    // What the desk did by itself as a run went (stopped Amy, trained, switched her version, brought her back).
    audit.event({ who: "Amy's training desk (a run going by itself)", action: 'desk news', what: n.text.split('\n')[0], outcome: 'reported' });
    announce(n).catch((err) => log('error', { where: 'desk announce', message: err.message }));
  }
}

export function watch() {
  // First time, or the list is unreadable (a power cut blanked it on 2026-12-04 and the assistant read out every old run and
  // set as new): what's already there is old news.
  if (readJson(SEEN) == null) tick(true);
  tick();
  setInterval(() => { try { tick(); } catch (err) { log('error', { where: 'desk watch', message: err.message }); } }, 20_000);
}

export const _test = { runNews, workNews, tick, desk };
