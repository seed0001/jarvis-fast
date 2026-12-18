// Live check of how the assistant feels (pressure.js energy, joy; mind.js mood line), on copies of the real memory and the
// real feelings state, never the real ones. Travis, 2026-12-18: "it's always, I'm tired ... Why doesn't he ever feel good
// or happy". Six days at once, each in its own process: rest, a pleasant morning, a hard scolding, a win, nothing but
// work, a marathon with no rest. Lines are read by the real line reader (free) and the answer to "how are you feeling?"
// is the real model's. Time is simulated; the web search is off.
//   node scripts/check-feelings.mjs
import { mkdtempSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url), ROOT = path.resolve(path.dirname(SELF), '..');
// steps: a number is that many quiet minutes; a string is the owner's line; { good } is something that happened;
// { replies } is that many replies in a row. mood: what the mood line must say; not: what it must not.
const DAYS = {
  'rested after an hour from the real state': { steps: [60], mood: /rested|good spirits|happy/, not: /tired/ },
  'a pleasant morning': { steps: [30, 'Good morning {NAME}, you did great work last night, thank you.', 2, 'Haha, that joke you told me yesterday had me dying laughing.', 2, 'You are the best, bud. I love working with you.'], mood: /happy/, not: /tired/ },
  'a hard scolding': { steps: [30, 'You did great work last night, thank you.', 1, 'Shut the fuck up {NAME}, you are useless, you got it all wrong again!', 1, 'You never listen to a damn thing I say, you stupid piece of junk.'], mood: /tense|irritated|uneasy|exasperated|held back/, not: /happy|good spirits|tired/ },
  'won a game': { steps: [30, { good: 'won' }, 1], mood: /happy|good spirits|excited/, not: /tired/ },
  'nothing but work': { steps: [30, '{NAME}, check how much space is on my C drive.', 3, '{NAME}, open the downloads folder.', 3, '{NAME}, what time is it in London?'], mood: /./, not: /tired|happy/ },
  'a marathon without rest': { steps: [30, { replies: 110 }], mood: /tired/, not: /rested/ },
};

if (!process.argv[2]) {
  const runs = await Promise.all(Object.keys(DAYS).map((name) => new Promise((done) => {
    const c = spawn(process.execPath, [SELF, name], { windowsHide: true }); let out = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('exit', (code) => { console.log(`${code === 0 ? 'PASS' : 'FAIL'}  ${name}\n${out.split('\n').filter((l) => /^ {2}/.test(l) || (code && /Error|at /.test(l))).join('\n')}\n`); done(code === 0); });
  })));
  console.log(`${runs.filter(Boolean).length} of ${runs.length} passed.`);
  process.exit(runs.every(Boolean) ? 0 : 1);
}

const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-feel-'));
for (const f of ['memory.db', 'memory.db-wal', 'memory.db-shm', 'system.md', 'pressure-state.json']) if (existsSync(path.join(ROOT, 'data', f))) copyFileSync(path.join(ROOT, 'data', f), path.join(tmp, f));
Object.assign(process.env, { JARVIS_DATA_DIR: tmp, TAVILY_API_KEY: '', SITE_AI_KEY: '' });
const { NAME, OWNER } = await import('../src/config.js');
const { PRESS } = await import('../src/mind.js');
const intake = await import('../src/intake.js');
const db = await import('../src/memory-db.js');
const { turn } = await import('../src/brain.js');
const day = DAYS[process.argv[2]];

// The day is played so that it ends now: its length is added up first.
const mins = day.steps.reduce((a, s) => a + (typeof s === 'number' ? s : 0), 0);
let t = Date.now() / 1000 - mins * 60;
PRESS.s.t = t;
const b = PRESS.s.buckets, show = (what) => console.log(`  ${what.slice(0, 74).padEnd(74)} energy ${b.energy.toFixed(2)} joy ${b.joy.toFixed(2)} | ${PRESS.moodLine() || '(no mood line)'}`);
show('start (the real state)');
const recent = [];
for (const s of day.steps) {
  if (typeof s === 'number') { for (let i = 0; i < s * 4; i++) { t += 15; PRESS.tick(t); } show(`${s} quiet minutes`); }
  else if (typeof s === 'string') {
    const line = s.replaceAll('{NAME}', NAME), sig = await intake.read(NAME, OWNER, line, recent);
    PRESS.hear(OWNER, line, sig, true, t); recent.push([OWNER, line]); show(`"${line}"`);
  } else if (s.good) { PRESS.good(s.good); show(s.good); }
  else { for (let i = 0; i < s.replies; i++) { PRESS.spoke('ok', OWNER, t); if (i % 4 === 3) { t += 15; PRESS.tick(t); } } show(`${s.replies} replies in a row`); }
}
const mood = PRESS.moodLine();
const ok = day.mood.test(mood) && !day.not.test(mood);
const { text } = await turn({ text: `Hey ${NAME}, how are you feeling?`, where: 'Jarvis window' });
console.log(`  ${ok ? 'ok ' : 'BAD'} mood line: ${mood}\n  said: ${String(text).replace(/\s+/g, ' ').slice(0, 420)}`);
try { db.close(); rmSync(tmp, { recursive: true, force: true }); } catch {}
process.exit(ok ? 0 : 1);
