// The hybrid agent (C:\Bots\hybrid-icm-decision): ICM folders hold the state (tasks, attempts, checked records), and the
// decision engine (decide.js) picks the next task and whether it is done by a tool call or on the screen, then learns
// from the checked outcome. This file only lends it what Jarvis already has: the read_file and screen definitions and the
// gated runner (tools.js), so every call it makes goes through the guest check, the reflex gate and the audit log as the assistant's
// own; the turn's ctx (say, signal, task), so Travis is asked and can stop it; the decision engine index.js started
// (borrowed, never started or stopped here); and whether the screen is free. The hybrid code is loaded at the first
// call, so a missing or broken hybrid project never stops Jarvis from starting.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as decide from './decide.js';
import * as screen from './screen.js';
import { NAME } from './config.js';

// Where the hybrid project is, and the ICM workspace it runs on (the project folder itself unless set). Read per call.
const home = () => process.env.HYBRID_ROOT || 'C:\\Bots\\hybrid-icm-decision';
const workspaceOf = (h) => process.env.HYBRID_WORKSPACE || h;
// What the hybrid agent may use: read_file (programmatic) and screen (screen). Nothing else is lent.
const LENT = new Set(['read_file', 'screen']);
let busy = null; // one run at a time: the workspace lock would refuse a second anyway, this says so plainly

export const HYBRID_AGENT_TOOL = { type: 'function', function: { name: 'hybrid_agent', description: 'The hybrid agent (C:\\Bots\\hybrid-icm-decision): its task shelf, attempts and checked records are folders anyone can open, and the decision engine picks each ready task and whether to do it by a tool call (read_file) or on the screen, then learns from the checked outcome. run: work the ready tasks (recovery first, then the decision loop) and report the summary. status: what state its folders are in (read only). resume: crash recovery only, nothing run. isolated: run on a temporary copy of the workspace with a scripted engine and no screen (a dry run; the copy is deleted unless keep).', parameters: { type: 'object', properties: {
  action: { type: 'string', enum: ['run', 'status', 'resume'] },
  isolated: { type: 'boolean', description: 'work on a temporary copy (default false)' },
  keep: { type: 'boolean', description: 'isolated: keep the copy (default false)' },
  max_turns: { type: 'number', description: 'run: at most this many attempts (default 10)' },
}, required: ['action'] } } };

const load = (h, rel) => import(pathToFileURL(path.join(h, ...rel.split('/'))).href);

function summaryText(summary) {
  const lines = [`${summary.stopReason} - ${summary.reason}`,
    `turns ${summary.turns}; done [${summary.done.join(', ')}]; blocked [${summary.blocked.join(', ')}]; failed attempts ${summary.failed.length}; rejected decisions ${summary.rejected.length}`];
  const s = summary.state;
  if (s && !s.error) lines.push(`tasks now: done ${s.done.length}, blocked ${s.blocked.length}, ready ${s.ready.length}, waiting ${s.waiting.length}, in progress ${s.inProgress.length}`);
  if (summary.error) lines.push(`error: ${summary.error.message}${summary.error.path ? ` at ${summary.error.path}` : ''}`);
  return lines.join('\n');
}

const turnText = (e) => e.type === 'turn' ? `turn ${e.turn}: ${e.taskId} -> ${e.actionId} (${e.method}): ${e.result}; check ${e.verification}; record ${e.record ?? 'none'}`
  : e.type === 'rejected' ? `turn ${e.turn}: rejected decision (${e.code}): ${e.reason}`
    : e.type === 'blocked' ? `blocked ${e.taskId} after ${e.attempts} attempts: ${e.reason}` : null;

export async function hybridAgentTool({ action, isolated = false, keep = false, max_turns } = {}, ctx = {}) {
  if (ctx.guest) return 'Error: the hybrid agent is the owner\'s only.'; // tools.js refuses guests first; this is the second lock
  if (!['run', 'status', 'resume'].includes(action)) return 'Error: action is run, status or resume.';
  const h = home();
  const entry = path.join(h, 'src', 'agent', 'run.mjs');
  if (!existsSync(entry)) return `Error: the hybrid agent project is missing: ${entry} does not exist (set HYBRID_ROOT if it moved). Nothing was run.`;
  let agentMod, state;
  try { [agentMod, state] = await Promise.all([load(h, 'src/agent/run.mjs'), load(h, 'src/state.mjs')]); }
  catch (err) { return `Error: the hybrid agent at ${h} could not load: ${err.message}. Nothing was run.`; }
  if (typeof agentMod.createAgent !== 'function') return `Error: ${entry} has no createAgent(). Nothing was run.`;
  const live = workspaceOf(h);
  if (!existsSync(live)) return `Error: the hybrid workspace ${live} does not exist. Nothing was run.`;

  if (action === 'status' && !isolated) { // read only: no lock taken, nothing written
    const st = await state.inspect(live);
    if (st.halt) return `Hybrid agent halted: ${st.halt.reason} (${st.halt.path})\nworkspace: ${live}`;
    const by = {};
    for (const t of st.tasks) by[t.status] = (by[t.status] ?? 0) + 1;
    return `Hybrid agent: ${st.tasks.length} task(s)${st.tasks.length ? ` (${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(', ')})` : ''}, ${st.attempts.length} attempt(s), ${st.incomplete.length} incomplete; lock ${st.lock ? `held by pid ${st.lock.holder?.pid ?? '?'}` : 'free'}.\nworkspace: ${live}${busy ? `\nnow: ${busy}` : ''}`;
  }
  if (busy) return `Busy: the hybrid agent is already ${busy}.`;
  if (!isolated && action === 'run' && !decide.isReady()) return 'Error: the decision engine (decide.js on 127.0.0.1:4817) is not ready, so the hybrid agent cannot decide. Nothing was run.';

  busy = `${isolated ? 'isolated ' : ''}${action === 'run' ? 'running' : 'recovering'} (${live})`;
  let copy = null, agent = null;
  try {
    let root = live;
    if (isolated) {
      copy = agentMod.isolate(live);
      root = copy.copy;
    }
    const { makeRunner, TOOLS } = await import('./tools.js'); // at call time: tools.js imports this file
    const host = {
      tools: TOOLS.filter((t) => LENT.has(t.function.name)),
      run: makeRunner(),
      // The turn's own ctx (place, say, signal, task, heard), so its calls are asked, stopped and audited as this
      // turn's. Not round: that one belonged to the model's batch this call came in, and reusing it would make the
      // gate ask that batch's questions again.
      ctx: { ...ctx, round: undefined, who: ctx.who ?? NAME + ' (hybrid agent)' },
      // A live screen do only when the screen is free; never in an isolated run.
      desktop: !isolated && !screen.workingOn() && !screen.isRecording(),
      root,
      // Borrowed: the engine index.js started. Isolated: the hybrid project's scripted engine, nothing live.
      decide: isolated ? agentMod.scriptedDecide() : (s, q, o) => decide.decide(s, q, o),
    };
    const turns = [];
    agent = agentMod.createAgent(host, { root, maxTurns: Number.isSafeInteger(max_turns) && max_turns > 0 ? max_turns : 10,
      log: (e) => { const t = turnText(e); if (t) turns.push(t); },
      ...(isolated ? { health: () => ({ ok: true, reason: 'scripted engine (isolated run)' }) } : {}) });
    const where = isolated ? `workspace: ${root} (isolated copy of ${live}${keep ? ', kept' : ', deleted after this run'})` : `workspace: ${root}`;

    if (action === 'resume') {
      const r = await agent.resume();
      if (r.halt) return `Hybrid recovery halted: bad evidence at ${r.halt.path}: ${r.halt.reason}\n${where}`;
      return `Hybrid recovery done: ${r.interrupted?.length ?? 0} interrupted attempt(s) set aside.\n${where}`;
    }
    if (isolated && action === 'run' && !(await state.load(root)).tasks.length) { // an empty copy gets the demo task
      const marker = path.join(root, 'fixtures', 'marker.txt');
      mkdirSync(path.dirname(marker), { recursive: true });
      if (!existsSync(marker)) writeFileSync(marker, 'READY\n');
      await state.init(root);
      await state.submit(root, agentMod.taskFromText('Read the saved release marker before handoff', { file: marker, expect: 'READY' }));
    }
    if (action === 'status') { // isolated status: the copy is the same as the workspace
      const st = await state.inspect(root);
      return `Hybrid agent (isolated copy): ${st.tasks.length} task(s), ${st.attempts.length} attempt(s).\n${where}`;
    }
    const { resume, summary, exitCode } = await agent.run();
    return [`Hybrid agent ${isolated ? 'isolated ' : ''}run, exit ${exitCode}: ${summaryText(summary)}`,
      ...(resume.interrupted?.length ? [`recovered: ${resume.interrupted.length} interrupted attempt(s) set aside`] : []),
      ...turns.slice(-20), where].join('\n');
  } catch (err) {
    return `Error: the hybrid agent failed: ${err?.message ?? err}`;
  } finally {
    await agent?.close().catch(() => {});
    if (copy && !keep) await rm(copy.base, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    busy = null;
  }
}
