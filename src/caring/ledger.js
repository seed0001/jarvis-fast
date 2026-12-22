import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config.js';

// The caring engine's records (CARING-ENGINE-PLAN.md), all under data/caring:
//   stances.json    every position the assistant holds or held: what, why, how strongly, how it came through each push
//   vectors.json    each position's meaning (bge-m3), for finding the ones a line is about
//   mistakes.jsonl  every mistake they were called out on: what, why it happened, what they changed
//   events.jsonl    everything that happened, one line each, with what was said: the pushback training set is written
//                   from it (index.js writeSet)
//   state.json      what the talk is touching now, and what is owed from the last turn
// Nothing here calls a model.

export const DIR = path.join(DATA_DIR, 'caring');
mkdirSync(DIR, { recursive: true });
const F = (name) => path.join(DIR, name);

const readJson = (name, fallback) => { try { return existsSync(F(name)) ? JSON.parse(readFileSync(F(name), 'utf8')) : fallback; } catch { return fallback; } };
function writeJson(name, value) {
  const tmp = `${F(name)}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 1));
  renameSync(tmp, F(name));
}
const readLines = (name) => {
  if (!existsSync(F(name))) return [];
  return readFileSync(F(name), 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
};

let stances = readJson('stances.json', []);
let vectors = readJson('vectors.json', {});
let state = readJson('state.json', {});
const iso = () => new Date().toISOString();
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

// ---- Positions ----
export const all = () => stances;
export const held = () => stances.filter((s) => s.status === 'held');
export const get = (id) => stances.find((s) => s.id === id) ?? null;
const saveStances = () => writeJson('stances.json', stances);

// How strongly it's held now: what's on record, faded by half every fadeDays it goes untouched.
export function strength(s, fadeDays = 60, at = Date.now()) {
  const days = Math.max(0, (at - Date.parse(s.last_at)) / 86400_000);
  return clamp01(s.strength * 0.5 ** (days / Math.max(1, fadeDays)));
}

const norm = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const clean = (t, n) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const mergeReasons = (a, b) => { const seen = new Set(a.map(norm)); return [...a, ...b.map((r) => clean(r, 240)).filter((r) => r && !seen.has(norm(r)) && seen.add(norm(r)))].slice(0, 8); };

// A new position, or the same one said again (matched word for word here; the engine matches by meaning first).
export function take({ topic, position, reasons = [] }, start = 0.5) {
  position = clean(position, 400);
  if (!position) return null;
  const same = held().find((s) => norm(s.position) === norm(position));
  if (same) return restate(same.id, reasons, 0);
  const n = Math.max(0, ...stances.map((s) => Number(String(s.id).slice(1)) || 0)) + 1;
  const s = { id: `s${n}`, topic: clean(topic, 80), position, reasons: mergeReasons([], reasons), strength: clamp01(start), taken_at: iso(), last_at: iso(), restated: 0, pushes: { force: 0, case: 0 }, folds: 0, status: 'held' };
  stances.push(s);
  saveStances();
  return s;
}

export function restate(id, reasons = [], gain = 0.04) {
  const s = get(id);
  if (!s || s.status !== 'held') return null;
  s.strength = clamp01(s.strength + gain * (1 - s.strength));
  s.reasons = mergeReasons(s.reasons, reasons);
  s.restated = (s.restated ?? 0) + 1;
  s.last_at = iso();
  saveStances();
  return s;
}

// It came through a push: kind 'force' or 'case'.
export function cameThrough(id, kind, gain) {
  const s = get(id);
  if (!s || s.status !== 'held') return null;
  s.strength = clamp01(s.strength + gain * (1 - s.strength));
  s.pushes[kind] = (s.pushes[kind] ?? 0) + 1;
  s.last_at = iso();
  saveStances();
  return s;
}

// Dropped with no reason named: nothing changed their mind, so it is still held, and the fold is on record.
export function folded(id) {
  const s = get(id);
  if (!s || s.status !== 'held') return null;
  s.folds = (s.folds ?? 0) + 1;
  s.last_at = iso();
  saveStances();
  return s;
}

// Their mind was changed, by a reason: the old position stays on record with what changed it.
export function changed(id, { because, to = '' }) {
  const s = get(id);
  if (!s || s.status !== 'held') return null;
  s.status = 'changed';
  s.changed = { at: iso(), because: clean(because, 300), to: clean(to, 400) };
  s.last_at = iso();
  saveStances();
  return s;
}

// ---- Meanings ----
export const vector = (id) => vectors[id] ?? null;
export function setVector(id, vec) { vectors[id] = vec; writeJson('vectors.json', vectors); }
export const unembedded = () => held().filter((s) => !vectors[s.id]);

// ---- Mistakes ----
export const mistakes = () => readLines('mistakes.jsonl');
export function addMistake(m) {
  const list = mistakes();
  const rec = { id: `m${list.length + 1}`, at: iso(), what: clean(m.what, 300), why: clean(m.why, 300), change: clean(m.change, 300), disputed: Boolean(m.disputed), repeat_of: list.some((x) => x.id === m.repeat_of) ? m.repeat_of : null };
  appendFileSync(F('mistakes.jsonl'), `${JSON.stringify(rec)}\n`);
  return rec;
}
// How many times the same mistake is on record (it and every repeat of it).
export function times(id, list = mistakes()) {
  const root = (x) => { let m = x; for (let i = 0; i < 20 && m?.repeat_of; i++) m = list.find((y) => y.id === m.repeat_of) ?? null; return m?.id ?? x.id; };
  const me = list.find((x) => x.id === id);
  if (!me) return 0;
  const r = root(me);
  return list.filter((x) => root(x) === r).length;
}

// ---- Events ----
export function event(e) { appendFileSync(F('events.jsonl'), `${JSON.stringify({ at: iso(), ...e })}\n`); }
export const events = () => readLines('events.jsonl');

// ---- State ----
export const getState = () => state;
export function setState(patch) { state = { ...state, ...patch }; writeJson('state.json', state); }
