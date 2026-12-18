import { appendFileSync, existsSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';

// One line per event in data/log.jsonl, and the same on the console. Past 20 MB the file is set aside as log.old.jsonl.
const FILE = path.join(DATA_DIR, 'log.jsonl');
const MAX = 20 * 1024 * 1024;

// Listeners get every row as it's logged (gui-link.js streams them to Jarvis's window).
const listeners = new Set();
export function onLog(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function log(type, details = {}) {
  const row = { type, time: Date.now(), ...details };
  for (const fn of listeners) { try { fn(row); } catch {} }
  try {
    if (existsSync(FILE) && statSync(FILE).size > MAX) renameSync(FILE, FILE.replace(/\.jsonl$/, '.old.jsonl'));
    appendFileSync(FILE, JSON.stringify(row) + '\n');
  } catch {}
  const text = details.message ?? details.text ?? '';
  console.log(`[${new Date().toLocaleTimeString()}] ${type}${text ? `: ${String(text).slice(0, 200)}` : ''}`);
}
