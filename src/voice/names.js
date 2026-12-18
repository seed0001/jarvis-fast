import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../config.js';
import { log } from '../log.js';

// Names Whisper mishears (2026-12-16, Travis: "it is not picking up when I'm saying your name"). config/names.json maps
// each right name to the spellings Whisper writes for it; every heard line has them rewritten, whole words only.
// No Whisper prompt is used for this: a prompt naming Jarvis made Whisper invent caption lines on noise (hearing.js).
const FILE = path.join(ROOT, 'config', 'names.json');
let loadedAt = -1;
let rules = [];

function load() {
  let stat;
  try { stat = fs.statSync(FILE); } catch { rules = []; return; }
  if (stat.mtimeMs === loadedAt) return;
  loadedAt = stat.mtimeMs;
  try {
    const map = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    rules = Object.entries(map).filter(([k, v]) => !k.startsWith('_') && Array.isArray(v) && v.length).map(([right, wrong]) => ({
      right,
      re: new RegExp(`(?<![\\w-])(?:${wrong.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?:'s)?(?![\\w-])`, 'gi'),
    }));
  } catch (err) { log('error', { where: 'names', message: `config/names.json: ${err.message}` }); }
}

export function fixNames(text) {
  if (!text) return text;
  load();
  let out = text;
  for (const { right, re } of rules) out = out.replace(re, (m) => (/'s$/i.test(m) ? `${right}'s` : right));
  return out;
}
