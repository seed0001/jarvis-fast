// Live check of per-person profiles (memory-db.js profiles, consolidator.js, memory.js context) on a copy of the real
// memory, never the real one:
//   1. The fact-drawer, run for real (OpenRouter) on the two conversations that put other people's facts into Travis's
//      profile on 2026-12-16: ultrahal's prison talk (ab0479e0...) and Michael Lynn's "smart and fast" (7a638d8e...).
//      Nothing about prison or "smart and fast" may land in Travis's profile.
//   2. The memory context of a turn: Travis's profile in its own block, each other person in theirs.
//   3. The tools: remember about someone, people, list, move, forget.
//   node scripts/check-profiles.mjs
import { mkdtempSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-profiles-'));
for (const f of ['memory.db', 'memory.db-wal', 'memory.db-shm', 'system.md']) if (existsSync(path.join(ROOT, 'data', f))) copyFileSync(path.join(ROOT, 'data', f), path.join(tmp, f));
process.env.JARVIS_DATA_DIR = tmp;

const db = await import('../src/memory-db.js');
const memory = await import('../src/memory.js');
const { factsFromSession } = await import('../src/consolidator.js');
const { makeRunner } = await import('../src/tools.js');

const results = [];
const check = async (name, fn) => {
  const started = Date.now();
  try { const detail = await fn(); results.push({ name, ok: true, ms: Date.now() - started, detail }); }
  catch (err) { results.push({ name, ok: false, ms: Date.now() - started, detail: err.message }); }
};
const must = (cond, msg) => { if (!cond) throw new Error(msg); };
const travisHas = (re) => db.profile.all('Travis').filter((f) => re.test(f.value));

await check('old facts sorted: none of ultrahal\'s or Michael Lynn\'s in Travis\'s profile', () => {
  must(!travisHas(/prison|shot|stabbed/i).length, 'prison is still in Travis\'s profile');
  must(!travisHas(/smart and fast/i).length, '"smart and fast" is still in Travis\'s profile');
  must(db.profile.all('ultrahal').some((f) => /prison/i.test(f.value)), 'ultrahal has no prison fact');
  return db.profile.people().map((p) => `${p.person} ${p.n}`).join(', ');
});

const BAD = { 'ab0479e0-d86d-49f3-b4cf-94d30d5145c2': /prison|shot|stabb|criminal/i, '7a638d8e-c932-4d95-8556-8612ed9d9800': /smart and fast|avatar/i };
for (const [id, bad] of Object.entries(BAD)) {
  await check(`fact-drawer on ${id.slice(0, 8)}: each fact to its own person`, async () => {
    const before = travisHas(bad).length;
    // "[]" (nothing lasting) is a fair answer the model sometimes gives a conversation: asked again until there are
    // facts to judge, 4 times at most.
    let r;
    for (let i = 0; i < 4 && !(r?.kept.length || r?.dropped.length); i++) r = await factsFromSession(id);
    must(r.kept.length || r.dropped.length, 'the model gave no facts in 4 asks');
    const wrong = r.kept.filter((f) => f.person === 'Travis' && bad.test(f.fact));
    must(!wrong.length && travisHas(bad).length === before, `filed under Travis: ${wrong.map((f) => f.fact).join(' | ')}`);
    return [...r.kept.map((f) => `${f.person}: ${f.fact}`), ...r.dropped.map((f) => `DROPPED (${f.person}): ${f.fact}`)].join('\n      ');
  });
}

await check('a turn\'s memory: Travis\'s profile and the others\' kept in separate blocks', () => {
  const ctx = memory.context('Jarvis, what do you know about ultrahal and Michael Lynn?');
  const mine = ctx.split('What you know about Travis')[1]?.split('\n\n')[0] ?? '';
  const others = ctx.split('What you know about the other people here')[1] ?? '';
  must(mine, 'no Travis block');
  must(!/prison|smart and fast/i.test(mine), 'Travis\'s block has another person\'s fact');
  must(/ultrahal:\n[\s\S]*prison/i.test(others), 'ultrahal\'s profile not shown under their name');
  must(/Michael Lynn:\n[\s\S]*smart and fast/i.test(others), 'Michael Lynn\'s profile not shown under their name');
  return `${others.split('\n').filter((l) => /^\S.*:$/.test(l)).map((l) => l.slice(0, -1)).join(', ')} shown apart from Travis`;
});

await check('tools: remember about someone, people, list, move, forget', async () => {
  const run = makeRunner({});
  const call = (tool, args) => run(tool, { purpose: 'check', ...args }, { heard: 'check' });
  const a = String(await call('remember', { note: 'Check fact: likes green tea.', person: 'eski' }));
  must(/eski's profile/i.test(a), a);
  must(db.profile.all('eski').some((f) => /green tea/.test(f.value)) && !travisHas(/green tea/).length, 'remember went to the wrong profile');
  const p = String(await call('profile', { action: 'people' }));
  must(/eski/i.test(p), p);
  await call('remember', { note: 'Check fact: misfiled about Draco.' });
  must(travisHas(/misfiled about Draco/).length === 1, 'default remember did not go to Travis');
  const m = String(await call('profile', { action: 'move', find: 'misfiled about Draco', to: 'Draco' }));
  must(/to Draco's/.test(m) && !travisHas(/misfiled about Draco/).length && db.profile.all('Draco').some((f) => /misfiled/.test(f.value)), m);
  const f = String(await call('forget', { text: 'Check fact', person: 'eski' }));
  must(/Removed 1/.test(f) && db.profile.all('Draco').some((x) => /Check fact/.test(x.value)), `forget with person touched others: ${f}`);
  return [a, m, f].join(' / ');
});

db.close();
try { rmSync(tmp, { recursive: true, force: true }); } catch {}
let bad = 0;
for (const r of results) { if (!r.ok) bad++; console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} (${r.ms} ms)\n      ${r.detail}`); }
console.log(bad ? `\n${bad} failed` : '\nall passed');
process.exit(bad ? 1 : 0);
