import path from 'node:path';
import { NAME } from './config.js';
import { reply } from './llm.js';
import { TOOLS, makeRunner } from './tools.js';
import * as local from './local.js';

// A project step done by a model on this PC (JARVIS_WORKER_MODEL; subscriptions.js work() hands it here). Codex and
// Claude Code bring their own tools; a local model gets the assistant's: commands, files, jobs, the web. It ends by
// calling finish_step. Same answer as subscriptions.js work(): { report, text, engine }.

const GIVEN = ['run_command', 'start_job', 'job_status', 'stop_job', 'read_file', 'write_file', 'edit_file', 'list_dir', 'web_search', 'read_page'];
const FINISH = { type: 'function', function: { name: 'finish_step', description: 'End your step and report. Call it once, when the step is done and checked, or can\'t be done.', parameters: { type: 'object', required: ['outcome', 'summary'], properties: {
  outcome: { type: 'string', enum: ['done', 'failed', 'blocked'] },
  summary: { type: 'string', description: 'What you did, where it is (paths), how you checked it, and what the steps after you must know. For blocked: the question for the owner.' },
  files: { type: 'array', items: { type: 'string' }, description: 'The main files or folders you made or changed, absolute paths' },
} } } };
const ROUNDS = 80;

export async function work({ model, instructions, task, cwd, signal, effort, timeoutMs, what }) {
  if (!(await local.takesTools(model))) throw new Error(`${local.label(model)} can't use tools, so it can't do project steps: pick another under Settings / Models`);
  const run = makeRunner();
  const ended = new AbortController(); // the step reported: nothing more is written
  const timer = setTimeout(() => ended.abort(), timeoutMs);
  const stop = signal ? AbortSignal.any([signal, ended.signal]) : ended.signal;
  let report = null;
  // Paths and commands are from the project folder, as they are for the other workers.
  const here = (p) => (p ? path.resolve(cwd, String(p)) : cwd);
  const runTool = async (name, args, round) => {
    if (report) return 'Not run: the step is already reported.';
    if (name === 'finish_step') {
      if (!['done', 'failed', 'blocked'].includes(args.outcome) || !String(args.summary ?? '').trim()) return 'Error: finish_step needs outcome (done, failed or blocked) and summary.';
      report = { outcome: args.outcome, summary: String(args.summary).trim(), files: Array.isArray(args.files) ? args.files.map(String) : [] };
      ended.abort();
      return 'Reported.';
    }
    if (!GIVEN.includes(name)) return `Error: no tool ${name}`;
    const a = { ...args };
    if (name === 'run_command' || name === 'start_job') a.cwd = here(a.cwd);
    else if ('path' in a || name === 'list_dir') a.path = here(a.path);
    return run(name, a, { who: `${NAME}'s worker`, signal: stop, round });
  };
  const messages = [
    { role: 'system', content: `${instructions}\n\nYour starting folder: ${cwd}\nDo the step with your tools. When it is done and checked, or can't be done, call finish_step: that is the only way to end it.` },
    { role: 'user', content: task },
  ];
  const tools = [...TOOLS.filter((t) => GIVEN.includes(t.function.name)), FINISH];
  let text = '';
  try {
    for (let ask = 0; ask < 3 && !report; ask++) {
      // It stopped without reporting: sent back to finish or report.
      if (ask) messages.push({ role: 'user', content: 'You haven\'t reported. Finish what is left of your step with the tools, then call finish_step.' });
      const out = await reply(messages, { tools, runTool, signal: stop, rounds: ROUNDS, effort, own: true, model, where: what });
      text = out.text || text;
      if (stop.aborted) break;
    }
  } catch (err) { if (!report) throw err; }
  finally { clearTimeout(timer); }
  if (signal?.aborted) throw Object.assign(new Error('stopped'), { aborted: true });
  if (!report && ended.signal.aborted) throw new Error(`timed out after ${Math.round(timeoutMs / 60_000)} min`);
  return { report, text, engine: local.label(model) };
}
