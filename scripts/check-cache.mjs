// Live check that a voice turn's prompt is read from the provider's cache (2026-12-20): on a copy of the real memory,
// four turns in a row through brain.turn with the real model, then what OpenRouter said it read from cache on the
// first step of each. Before this, round 0 of every voice reply read 0 tokens from cache.
//   node scripts/check-cache.mjs
import { mkdtempSync, copyFileSync, existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-cache-'));
for (const f of ['memory.db', 'memory.db-wal', 'memory.db-shm', 'system.md', 'summary.md', 'notes.md']) if (existsSync(path.join(ROOT, 'data', f))) copyFileSync(path.join(ROOT, 'data', f), path.join(tmp, f));
process.env.JARVIS_DATA_DIR = tmp;

const { turn } = await import('../src/brain.js');
const { config } = await import('../src/config.js');
const lines = [
  'Jarvis, quick one, what is a good name for a pet turtle?',
  'Jarvis, and why do turtles live so long, in a sentence or two?',
  'Jarvis, what was the first name you suggested?',
  'Jarvis, give me one more turtle name, something funny.',
];
let bad = 0;
const must = (ok, what) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };
const starts = [];
for (const text of lines) {
  const r = await turn({ text, where: 'voice', voice: true, onSentence: () => {}, place: 'voice', say: () => {} });
  starts.push(r.started);
  console.log(`> ${text}\n  ${String(r.text).slice(0, 140)}`);
}
// The claim checks run after each reply: give the last one a moment to log.
await new Promise((r) => setTimeout(r, 4000));
const rows = readFileSync(path.join(tmp, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const first = starts.map((s) => rows.find((r) => r.type === 'spend' && r.turnStarted === s && r.round === 0));
first.forEach((r, i) => console.log(`turn ${i + 1}, first step: ${r?.prompt} in, ${r?.cached ?? 0} from cache (${r ? Math.round((100 * (r.cached ?? 0)) / r.prompt) : 0}%), ${r?.provider}`));
console.log(`providers tried first: ${config.openrouter.order.join(', ') || 'none'}`);
const later = first.slice(1).filter(Boolean);
must(later.length === 3, 'every turn logged its first step');
must(later.every((r) => (r.cached ?? 0) / r.prompt >= 0.7), 'turns 2 to 4: at least 70% of the first step read from cache');
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
