// Live check: does the assistant remember playing Brinebreak with the owner (game-memory.js), on a copy of the real
// memory, never the real one, with the real model? Four games at once, each in its own process: the owner leaves
// partway while losing (the 2026-12-18 game nothing was kept of), the owner leaves partway while winning, two rounds
// played to the end, and a question asked in the middle of a round. Nothing touches the site or the web search.
//   node scripts/check-game-memory.mjs
import { mkdtempSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url), ROOT = path.resolve(path.dirname(SELF), '..');
// steps: [seconds left, the assistant's score, the owner's score]
const GAMES = {
  'left partway, owner losing': { steps: [[148, 0, 0], [138, 1, 0], [121, 2, 0], [102, 3, 0]], end: [{ kind: 'left', why: 'left' }], asks: ['Hey, {NAME}, what did we just do?', 'So who was winning?'], want: [/brinebreak|duel|game|round/i, /3|three|\bme\b|\bI was\b/i] },
  'left partway, owner winning': { steps: [[147, 0, 0], [136, 0, 1], [118, 1, 1], [90, 1, 2], [71, 1, 4]], end: [{ kind: 'left', why: 'left' }], asks: ['Hey, {NAME}, what did we just do?', 'So who was winning?'], want: [/brinebreak|duel|game|round/i, /4|four|\byou\b/i] },
  'two rounds to the end': { steps: [[140, 4, 6], [30, 8, 9]], end: [{ kind: 'round over', winner: 'Rook', board: 'Rook 10/8, {NAME} 8/10' }, { again: [[140, 3, 1], [20, 9, 5]] }, { kind: 'round over', winner: 'you', board: '{NAME} 10/5, Rook 5/10' }, { kind: 'left', why: 'left' }], asks: ['How did our games go?'], want: [/(?=[\s\S]*10)(?=[\s\S]*(8|eight))(?=[\s\S]*(5|five))|one (each|apiece|all)|split/i] },
  'asked mid-round': { steps: [[149, 0, 0], [130, 0, 1], [110, 1, 1], [95, 2, 1]], end: [], asks: ['{NAME}, what are we doing right now, and who\'s ahead?'], want: [/(?=[\s\S]*(2|two))(?=[\s\S]*(1|one))/i] },
};

if (!process.argv[2]) {
  const runs = await Promise.all(Object.keys(GAMES).map((name) => new Promise((done) => {
    const c = spawn(process.execPath, [SELF, name], { windowsHide: true }); let out = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('exit', (code) => { console.log(`${code === 0 ? 'PASS' : 'FAIL'}  ${name}\n${out.split('\n').filter((l) => /^ {2}/.test(l) || (code && /Error|at /.test(l))).join('\n')}\n`); done(code === 0); });
  })));
  console.log(`${runs.filter(Boolean).length} of ${runs.length} passed.`);
  process.exit(runs.every(Boolean) ? 0 : 1);
}

const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-game-'));
for (const f of ['memory.db', 'memory.db-wal', 'memory.db-shm', 'system.md']) if (existsSync(path.join(ROOT, 'data', f))) copyFileSync(path.join(ROOT, 'data', f), path.join(tmp, f));
Object.assign(process.env, { JARVIS_DATA_DIR: tmp, TAVILY_API_KEY: '', SITE_AI_KEY: '' });
const { NAME } = await import('../src/config.js');
const { fight, fightNews } = await import('../src/site-link.js');
const memory = await import('../src/memory.js');
const db = await import('../src/memory-db.js');
const { turn } = await import('../src/brain.js');
const g = GAMES[process.argv[2]], named = (s) => s.replaceAll('{NAME}', NAME);

const situation = ([left, me, them], phase = 'playing') => ({ room: 'CHECK1', duel: true, phase, seconds_left: left, score_limit: 10,
  you: { name: NAME, x: 4, z: 9, facing: 90, alive: true, integrity: 66, charge: 12, score: me, deaths: them },
  others: [{ name: 'Rook', owner: true, alive: true, online: true, x: -8, z: 3, distance: 13.4, heading: 296, turn: -154, in_sight: true, hp: 32, score: them, deaths: me }], order_now: { plan: 'hunt' } });
const play = async (steps) => { await fight({ situation: situation([3, 0, 0], 'countdown'), instructions: 'Answer with JSON: {"say": "...", "do": {"plan": "hunt"}}.' }); for (const s of steps) await fight({ situation: situation(s), recent: [], instructions: 'Answer with JSON: {"say": "...", "do": {"plan": "hunt|flank|hold|retreat"}}.' }); };

fightNews({ kind: 'came', room: 'CHECK1', duel: true, with: ['Rook'], owner: 'x' });
await play(g.steps);
for (const e of g.end) { if (e.again) await play(e.again); else fightNews({ room: 'CHECK1', ...e, ...(e.board && { board: named(e.board) }) }); }
for (const r of db.episodic.recent(40, ['room']).filter((r) => r.source === 'site game: Brinebreak').slice(-5)) console.log(`  kept: ${r.content}`);
let ok = true;
for (const [i, q] of g.asks.entries()) {
  const { text, actions } = await turn({ text: named(q), where: 'Jarvis window' });
  const hit = g.want[i].test(text) && !/onedrive/i.test(text); ok &&= hit;
  console.log(`  ${hit ? 'ok ' : 'BAD'} asked: ${named(q)}\n      said: ${String(text).replace(/\s+/g, ' ')}${actions?.length ? `  (tools: ${actions.map((a) => a.tool).join(', ')})` : ''}`);
}
if (!g.end.length) console.log(`  happening now: ${memory.context('x').split('\n')[1]}`);
try { db.close(); rmSync(tmp, { recursive: true, force: true }); } catch {}
process.exit(ok ? 0 : 1);
