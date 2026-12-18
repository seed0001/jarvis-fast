// Live check of projects (src/projects.js) against the real model, in a throwaway data folder and a throwaway project
// folder. Nothing is posted on Discord: the posts are collected here and printed.
//   node scripts/check-projects.mjs
// 1. The DAG itself: steps checked (unknown dependencies, circles), pieces put under a step, a broken-down step done
//    when its pieces are.
// 2. A real project: planned by the model from a goal, started, its steps done by real workers on this PC (several at
//    once), plus a big piece added with split (broken down live when its turn comes) and a step that can't succeed
//    (tried, tried again, the doctor, then stuck and waiting on Travis). Skipping that step lets the project finish:
//    the report is written and posted. Then the built thing is run here to see it really works.
import { mkdtempSync, copyFileSync, existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-projects-'));
copyFileSync(path.join(ROOT, 'data', 'system.md'), path.join(tmp, 'system.md'));
process.env.JARVIS_DATA_DIR = tmp;
process.env.JARVIS_PROJECT_ATTEMPTS = '2'; // the failing step gets to the doctor sooner
process.env.JARVIS_PROJECT_DIGEST_MIN = '4'; // a progress note every 4 minutes, so one shows up
const work = path.join(tmp, 'converter');

const P = await import('../src/projects.js');
const results = [];
const must = (cond, msg) => { if (!cond) throw new Error(msg); };
const check = async (name, fn) => {
  const t = Date.now();
  try { results.push({ name, ok: true, ms: Date.now() - t, detail: await fn() }); }
  catch (err) { results.push({ name, ok: false, ms: Date.now() - t, detail: err.message }); }
  const r = results.at(-1);
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name} (${Math.round(r.ms / 1000)} s): ${String(r.detail).slice(0, 300)}`);
};

// ---- 1. The DAG ----
await check('steps: a dependency on a step that does not exist is refused', () => {
  try { P.checkSteps([{ id: 'a', title: 'A', brief: 'x', depends_on: ['nope'] }]); } catch (err) { must(/don't exist/.test(err.message), err.message); return err.message; }
  throw new Error('was accepted');
});
await check('steps: a circle is refused', () => {
  try { P.checkSteps([{ id: 'a', title: 'A', brief: 'x', depends_on: ['c'] }, { id: 'b', title: 'B', brief: 'x', depends_on: ['a'] }, { id: 'c', title: 'C', brief: 'x', depends_on: ['b'] }]); } catch (err) { must(/circle/.test(err.message), err.message); return err.message; }
  throw new Error('was accepted');
});
await check('steps: depends_on by title works, ids cleaned', () => {
  const s = P.checkSteps([{ id: 'Survey Code', title: 'Survey the code', brief: 'x' }, { id: 'build', title: 'Build', brief: 'y', depends_on: ['Survey the code'] }]);
  must(s[0].id === 'survey-code' && s[1].depends_on[0] === 'survey-code', JSON.stringify(s));
  return s.map((x) => `${x.id} <- [${x.depends_on}]`).join('; ');
});
await check('pieces go under their step, and it is done when they are', () => {
  const p = { steps: {}, order: [] };
  for (const id of ['a', 'big', 'z']) { p.steps[id] = { id, title: id, brief: 'x', depends_on: id === 'z' ? ['big'] : [], split: id === 'big', parent: null, depth: 0, status: id === 'a' ? 'done' : 'pending', attempts: [], result: id === 'a' ? { summary: 'ok', files: [] } : null, children: [] }; p.order.push(id); }
  const kids = P.addChildren(p, p.steps.big, [{ id: 'one', title: 'One', brief: 'x' }, { id: 'two', title: 'Two', brief: 'y', depends_on: ['one'] }]);
  must(p.order.join(',') === 'a,big,big/one,big/two,z', p.order.join(','));
  must(kids[1].depends_on[0] === 'big/one' && p.steps.big.status === 'group', 'pieces wrong');
  must(P._test.ready(p).map((s) => s.id).join() === 'big/one', `ready: ${P._test.ready(p).map((s) => s.id)}`);
  for (const k of kids) { k.status = 'done'; k.result = { summary: `${k.id} done`, files: [] }; }
  const rolled = P.rollUp(p);
  must(rolled.length === 1 && p.steps.big.status === 'done', 'not rolled up');
  must(P._test.ready(p).map((s) => s.id).join() === 'z', 'z not ready after the piece');
  return `order ${p.order.join(' > ')}; z ready after big`;
});
await check('pieces may name a step already done (met, dropped), but not one that does not exist', () => {
  const p = { steps: {}, order: [] };
  for (const id of ['cli', 'fix']) { p.steps[id] = { id, title: id, brief: 'x', depends_on: [], split: false, parent: null, depth: 0, status: id === 'cli' ? 'done' : 'planning', attempts: [], result: null, children: [] }; p.order.push(id); }
  const kids = P.addChildren(p, p.steps.fix, [{ id: 'retry', title: 'Retry', brief: 'x', depends_on: ['cli'] }, { id: 'check', title: 'Check', brief: 'y', depends_on: ['retry', 'cli'] }]);
  must(kids[0].depends_on.length === 0 && kids[1].depends_on.join() === 'fix/retry', JSON.stringify(kids.map((k) => k.depends_on)));
  try { P.addChildren(p, p.steps.cli, [{ id: 'a', title: 'A', brief: 'x', depends_on: ['ghost'] }]); } catch (err) { return `done step dropped; unknown refused (${err.message})`; }
  throw new Error('an unknown step was accepted');
});

// ---- 2. A real project ----
const posts = [];
const t0 = Date.now();
P.setDiscord({
  resolve: async (names) => names.map((asked) => (asked === 'projects' ? { asked, id: '1', name: 'projects' } : { asked })),
  post: async (p, text, opts = {}) => { posts.push({ t: Date.now(), text, ...opts }); console.log(`\n--- post at ${Math.round((Date.now() - t0) / 1000)} s${opts.file ? ` (file ${opts.file})` : ''}${opts.spoken ? ` (said: ${opts.spoken})` : ''}\n${text}\n`); },
  place: () => 'text:1',
  say: async (p, t) => { posts.push({ t: Date.now(), text: `ASKED: ${t}` }); console.log(`ASKED: ${t}`); },
});
P.start();

const GOAL = `Build a small command-line unit converter in Node.js (no npm packages, only Node's own modules) in ${work}. Separate modules for length (m, km, mile), weight (kg, lb) and temperature (C, F, K), each with its own tests using node:test. A cli.js that takes a value and two units, e.g. "node cli.js 10 km mile", prints the result to 4 decimals, and prints a clear error for unknown units. All tests must pass with "node --test".`;
let id;
await check('plan: the model breaks the goal into a DAG', async () => {
  const out = await P.projectTool({ action: 'plan', goal: GOAL, folder: work, channels: ['projects', 'no-such-channel'] });
  must(!/^Error/.test(out), out);
  must(/No channel found for: no-such-channel/.test(out), 'the missing channel was not reported');
  const p = [...P._test.projects.values()][0];
  id = p.id;
  must(Object.keys(p.steps).length >= 3, `only ${Object.keys(p.steps).length} steps`);
  must(p.channels.length === 1 && p.channels[0].name === 'projects', JSON.stringify(p.channels));
  const free = P._test.ready(p).length;
  console.log(out);
  return `${Object.keys(p.steps).length} steps, ${free} can start at once; channels ${p.channels.map((c) => c.name)}`;
});

await check('add_step: a big piece (split) and a step that cannot succeed', async () => {
  const a = await P.projectTool({ action: 'add_step', project: id, step: 'docs', title: 'Write the documentation', split: true, brief: `Document the converter in ${work}: a README.md (what it is, how to run it, every unit it knows) and a docs folder with one page per module (length, weight, temperature) with worked examples taken from really running cli.js. Check every example in the docs by running it.` });
  const b = await P.projectTool({ action: 'add_step', project: id, step: 'fetch-rates', title: 'Fetch the reference file', brief: 'Download https://reference.invalid/units-v9.json into the project folder and confirm its SHA-256 is exactly 0000000000000000000000000000000000000000000000000000000000000000. If you cannot download it or the hash differs, report failed. Never make a substitute file.' });
  must(/Added/.test(a) && /Added/.test(b), `${a} | ${b}`);
  return `${a} ${b}`;
});

await check('start: the project runs, posts the plan', async () => {
  const out = await P.projectTool({ action: 'start', project: id });
  must(/Started/.test(out), out);
  must(posts.some((x) => /Project accepted/.test(x.text)), 'no plan post');
  return out;
});

// Waits until the project is stuck on the failing step (or done), up to 40 minutes.
const p = () => P._test.projects.get(id);
const until = async (cond, mins) => { const end = Date.now() + mins * 60_000; while (Date.now() < end) { if (cond()) return true; await new Promise((r) => setTimeout(r, 5000)); } return false; };
let maxAtOnce = 0;
const watch = setInterval(() => { maxAtOnce = Math.max(maxAtOnce, P._test.steps(p()).filter((s) => s.status === 'running').length); }, 1000);

await check('the impossible step: tried, tried again, then the doctor, then stuck waiting on Travis', async () => {
  const ok = await until(() => ['stuck', 'done'].includes(p().status), 40);
  must(ok, `still ${p().status} after 40 minutes:\n${P._test.statusText(p())}`);
  must(p().status === 'stuck', `project is ${p().status}`);
  const s = P._test.steps(p()).find((x) => x.status === 'stuck');
  must(s && /fetch-rates/.test(s.id), `stuck on ${s?.id}`);
  must(posts.some((x) => /failed \(try 1 of 2\)/.test(x.text)), 'no retry post');
  must(posts.some((x) => /needs you|is stuck/.test(x.text)), 'no stuck post');
  must(posts.some((x) => /can't go further without you/.test(x.text)), 'no waiting-on-you post');
  return `stuck on ${s.id}: ${String(s.question).slice(0, 200)}; replanned first: ${posts.some((x) => /🩺/.test(x.text))}`;
});

await check('the big piece was broken down live, the rest got done', async () => {
  const docs = p().steps.docs;
  must(docs.children.length >= 2, `docs has ${docs.children.length} pieces (status ${docs.status})`);
  must(posts.some((x) => /Broke down \*\*Write the documentation/.test(x.text)), 'no break-down post');
  const left = P._test.steps(p()).filter((x) => !['done', 'skipped', 'group'].includes(x.status) && !x.id.startsWith('fetch-rates'));
  must(!left.length, `not done: ${left.map((x) => `${x.id} ${x.status}`).join(', ')}`);
  return `docs -> ${docs.children.join(', ')}; most steps at once: ${maxAtOnce}`;
});

await check('skip_step lets it finish: report written and posted', async () => {
  const out = await P.projectTool({ action: 'skip_step', project: id, step: 'fetch-rates', text: 'that file does not exist' });
  must(/Skipped/.test(out), out);
  const ok = await until(() => p().status === 'done', 15);
  must(ok, `still ${p().status}:\n${P._test.statusText(p())}`);
  const report = path.join(tmp, 'projects', id, 'report.md');
  must(existsSync(report), 'no report.md');
  must(posts.some((x) => /is done, sir/.test(x.text) && x.file === report), 'no done post with the report');
  return `${readFileSync(report, 'utf8').length} characters in the report`;
});
clearInterval(watch);

await check('what was built really works', async () => {
  const tests = execFileSync('node', ['--test', '--test-reporter=tap'], { cwd: work, encoding: 'utf8', timeout: 120_000 });
  must(/# fail 0/.test(tests) && /# pass [1-9]/.test(tests), tests.slice(-800));
  const km = execFileSync('node', ['cli.js', '10', 'km', 'mile'], { cwd: work, encoding: 'utf8' }).trim();
  must(/6\.2137/.test(km), `10 km -> ${km}`);
  let bad = '';
  try { execFileSync('node', ['cli.js', '1', 'parsec', 'm'], { cwd: work, encoding: 'utf8', stdio: 'pipe' }); bad = '(no error)'; } catch (err) { bad = `${err.stdout}${err.stderr}`.trim(); }
  must(/unknown|unsupported|invalid|not supported|cannot convert|can't convert/i.test(bad), `unknown unit gave: ${bad}`);
  must(existsSync(path.join(work, 'README.md')), 'no README.md');
  return `${tests.match(/# pass \d+/)?.[0]}, 10 km = ${km}, parsec: ${bad.split('\n')[0]}`;
});

await check('status and the audit log', async () => {
  const st = await P.projectTool({ action: 'status', project: id });
  must(/done/.test(st), st);
  const audit = readFileSync(path.join(tmp, 'audit.jsonl'), 'utf8');
  must(/worker on project/.test(audit), 'worker calls not in the audit log under the worker');
  return `${audit.split('\n').filter((l) => /worker on project/.test(l)).length} audit rows by workers`;
});

P.stop();
console.log(`\n${results.filter((r) => r.ok).length} of ${results.length} passed in ${Math.round((Date.now() - t0) / 60_000)} min. ${posts.length} posts. Data: ${tmp}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
