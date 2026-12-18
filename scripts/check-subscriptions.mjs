// Subscriptions check (2026-12-16): the real engines on Travis's plans, no stand-ins.
//  1. ask() with Claude Code tried first: when it's signed out it's passed over and Codex answers.
//  2. work(): a real agent step in a scratch folder, its file checked on disk and its JSON report read.
//  3. Background thinking over the real conversation in memory.db (thinking.js, forced pass).
// Run: node scripts/check-subscriptions.mjs   (data/thinking is written: topics, thoughts, what's on their mind)
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

process.env.SUB_ORDER = 'claude,codex';
const subs = await import('../src/subscriptions.js');
const ok = (c, m) => console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`);

let t = Date.now();
const a = await subs.ask([{ role: 'system', content: 'Answer with only the number.' }, { role: 'user', content: 'What is 17 times 23?' }], { what: 'check' });
ok(a.trim() === '391', `ask: "${a.trim()}" in ${((Date.now() - t) / 1000).toFixed(1)} s; engines now: ${subs.status()}`);

const dir = path.join(os.tmpdir(), `jarvis-sub-check-${Date.now()}`);
t = Date.now();
const w = await subs.work({
  instructions: 'You are a worker doing one small step on a Windows PC. Do it, check it, report.',
  task: `YOUR STEP: in your current folder, write a Node.js script sum.js that prints the sum of the numbers 1 to 100, run it with node, and save what it printed into result.txt (just the number).`,
  cwd: dir, what: 'check step',
});
const result = existsSync(path.join(dir, 'result.txt')) ? readFileSync(path.join(dir, 'result.txt'), 'utf8').trim() : '(missing)';
ok(w.report?.outcome === 'done' && result === '5050', `work by ${w.engine} in ${((Date.now() - t) / 1000).toFixed(0)} s: report ${w.report?.outcome ?? 'none'}, result.txt "${result}"\n      summary: ${String(w.report?.summary ?? '').slice(0, 300)}`);
rmSync(dir, { recursive: true, force: true });

process.env.SUB_ORDER = 'codex,claude';
const thinking = await import('../src/thinking.js');
t = Date.now();
const out = await thinking.thinkingTool({ action: 'now' });
ok(/^Thought it over now/.test(out), `background thinking in ${((Date.now() - t) / 1000).toFixed(0)} s:\n${out}`);
console.log(`\nOn their mind for the next reply:\n${thinking.head() || '(nothing)'}`);
process.exit(0);
