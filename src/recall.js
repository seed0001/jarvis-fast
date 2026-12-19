import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config, DATA_DIR, NAME, OWNER } from './config.js';
import { log } from './log.js';
import * as db from './memory-db.js';
import * as modelsUp from './models-up.js';

// Search by meaning, judged per question (Jarvis's design, 2026-11-30; PLAN-reflex-gate-and-memory-tier.md):
//   1. Every line Travis gives the assistant is read for anchors: words that point back to something earlier. A word check, no
//      model, no wait.
//   2. Enough anchors: the search by meaning starts beside the reply (brain.js), never in front of it: the line is
//      embedded on bge-m3 and compared with every line in memory.
//   3. What's found goes into the next step, or a short follow-up line (brain.js).
//   4. It tunes itself: Travis saying Jarvis remembered wrong makes it search on fewer anchors and keep more of what it
//      finds; Travis confirming eases it back. data/recall.json; every change is logged.

export const EMBED_MODEL = config.ollama.embedModel;
export async function embed(texts) {
  modelsUp.ollama(config.ollama.host, EMBED_MODEL);
  const res = await fetch(`${config.ollama.host}/api/embed`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60_000),
    body: JSON.stringify({ model: EMBED_MODEL, input: texts }),
  });
  if (!res.ok) throw new Error(`Ollama (${EMBED_MODEL}) answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const data = await res.json();
  if (!Array.isArray(data.embeddings) || data.embeddings.length !== texts.length) throw new Error(`Ollama (${EMBED_MODEL}) gave no embeddings`);
  return data.embeddings;
}

// ---- The settings it tunes: eagerness 0-1 ----
// Searching: any strong anchor, or enough weak ones (3 at eagerness under 0.33, 2 under 0.66, 1 above).
// Keeping: a line must be at least this close in meaning (cosine): 0.62 at eagerness 0, 0.42 at 1.
// The follow-up line: only when the best one is 0.08 closer still.
const FILE = path.join(DATA_DIR, 'recall.json');
const START = { eagerness: 0.5, changes: [] };
let settings = (() => { try { return existsSync(FILE) ? { ...START, ...JSON.parse(readFileSync(FILE, 'utf8')) } : { ...START }; } catch { return { ...START }; } })();
export const thresholds = (e = settings.eagerness) => ({ weakNeeded: e >= 0.66 ? 1 : e >= 0.33 ? 2 : 3, minScore: 0.62 - 0.2 * e, followScore: 0.62 - 0.2 * e + 0.08 });

// How eager the search by meaning is now, and how it got there (the window, Mind / Memory).
export const recallSettings = () => ({ eagerness: settings.eagerness, ...thresholds(), changes: (settings.changes ?? []).slice(-20).reverse() });

// ---- Anchors ----
const STRONG = [
  /\bagain\b/i, /\blast (time|night|week|month|year)\b/i, /\byesterday\b/i, /\bearlier\b/i, /\bbefore\b/i, /\bprevious(ly)?\b/i,
  /\bremember\b/i, /\brecall\b/i, /\bforgot\b/i, /\bwe (did|talked|discussed|said|built|made|decided|tried)\b/i,
  /\bi (told|said|mentioned|asked)\b/i, /\byou (said|told|did|found|built|made|mentioned)\b/i,
  /\bthe (thing|one|project|file|repo|plan|idea|problem|issue|bug) (we|i|you|that)\b/i, /\blike (last time|before)\b/i,
  /\bthat (project|plan|repo|file|idea|thing|issue|problem)\b/i, /\bwhat (happened|was) (with|to)\b/i, /\bstill\b/i, /\bago\b/i,
];
const WEAK = /\b(that|those|it|he|she|they|him|her|them|we|our|us|this one|the one|then|there)\b/gi;
let names = null, namesAt = 0;
// Names worth anchoring on: the owner's project folders in C:\Bots and everyone heard in the room.
function knownNames() {
  if (names && Date.now() - namesAt < 10 * 60_000) return names;
  const set = new Set();
  try { for (const d of readdirSync('C:\\Bots', { withFileTypes: true })) if (d.isDirectory() && !d.name.startsWith('.')) set.add(d.name.toLowerCase().replace(/[-_]+/g, ' ')); } catch {}
  try { for (const r of db.open().prepare("SELECT DISTINCT who FROM episodic_memory WHERE role = 'room' AND who IS NOT NULL").all()) set.add(String(r.who).toLowerCase()); } catch {}
  for (const n of ['adam', 'amy', 'seed', 'andrew', 'pythia', 'emma', 'framework']) set.add(n);
  names = [...set].filter((n) => n.length >= 3);
  namesAt = Date.now();
  return names;
}
export function judge(text) {
  const t = String(text ?? '');
  const low = t.toLowerCase();
  const strong = STRONG.filter((re) => re.test(t)).map((re) => re.source);
  const named = knownNames().filter((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(low));
  const weak = (t.match(WEAK) ?? []).length;
  const { weakNeeded } = thresholds();
  const search = strong.length > 0 || named.length > 0 || weak >= weakNeeded;
  return { search, strong, named, weak, weakNeeded };
}

// ---- Tuning from Travis's own words ----
const MISSED = /\b(no,? i meant|that'?s not what i (said|meant|was talking about)|you'?re not remembering|you forgot|you don'?t remember|not that one|wrong one|i already told you|i told you (that|this) (already|before)|we already (talked|went over|did) (about )?(that|this))\b/i;
const HIT = /^\s*(exactly|that'?s it|that'?s right|right,? that'?s it|yes,? exactly|perfect|bingo)\b/i;
export function feedback(text) {
  const t = String(text ?? '');
  const step = MISSED.test(t) ? 0.1 : HIT.test(t) ? -0.05 : 0;
  if (!step) return;
  const before = settings.eagerness;
  settings.eagerness = Math.max(0, Math.min(1, Math.round((before + step) * 100) / 100));
  if (settings.eagerness === before) return;
  settings.changes = [...(settings.changes ?? []), { at: new Date().toISOString(), from: before, to: settings.eagerness, because: t.slice(0, 160) }].slice(-100);
  try { writeFileSync(FILE, JSON.stringify(settings, null, 1)); } catch {}
  log('recall', { message: `eagerness ${before} -> ${settings.eagerness} (${step > 0 ? 'they said I remembered wrong' : 'they confirmed'}): "${t.slice(0, 80)}"`, ...thresholds() });
}

// ---- The search ----
// Lines closest in meaning to `text`, not counting ones already in front of the assistant: [{ row, score }].
export async function searchMeaning(text, excludeIds = new Set(), { limit = 6, minScore = thresholds().minScore } = {}) {
  const started = Date.now();
  const [vec] = await embed([text]);
  const hits = db.embeddings.search(vec, limit * 3, excludeIds).filter((h) => h.score >= minScore).slice(0, limit);
  const rows = new Map(db.episodic.get(hits.map((h) => h.sourceId)).map((r) => [r.id, r]));
  const out = hits.map((h) => ({ row: rows.get(h.sourceId), score: h.score })).filter((h) => h.row);
  log('recall', { message: `searched by meaning in ${Date.now() - started} ms: ${out.length} kept of ${db.embeddings.count()} lines`, top: out[0]?.score });
  return out;
}

const clock = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'short', timeStyle: 'short' });
const who = (r) => (r.role === 'room' ? r.who : r.role === 'user' ? (r.who || OWNER) : r.role === 'assistant' ? `You (${NAME})` : 'Note');
export const format = (hits) => hits.map((h) => `- [${clock(h.row.created_at)}] ${who(h.row)}${h.score != null ? ` (closeness ${h.score.toFixed(2)})` : ''}: ${h.row.content.replace(/\s+/g, ' ').slice(0, 500)}`).join('\n');

// The recall tool: the assistant searching their own memory, by meaning, by words, or both, over any time.
export async function recallTool({ query, mode = 'both', days = 0, limit = 8 }) {
  const qtext = String(query ?? '').trim();
  if (!qtext) return 'Error: nothing to search for.';
  const n = Math.max(1, Math.min(25, Number(limit) || 8));
  const parts = [];
  if (mode !== 'words') {
    try {
      let hits = await searchMeaning(qtext, new Set(), { limit: n, minScore: 0.3 });
      if (days > 0) hits = hits.filter((h) => Date.parse(h.row.created_at) >= Date.now() - days * 86400_000);
      parts.push(`By meaning:\n${format(hits) || '(nothing close)'}`);
    } catch (err) { parts.push(`By meaning: couldn't search (${err.message}).`); }
  }
  if (mode !== 'meaning') {
    const { terms } = await import('./memory.js');
    const rows = db.episodic.words(terms(qtext), n, [], Number(days) || 0);
    parts.push(`By words:\n${format(rows.map((row) => ({ row }))) || '(no line shares those words)'}`);
  }
  return parts.join('\n\n');
}
