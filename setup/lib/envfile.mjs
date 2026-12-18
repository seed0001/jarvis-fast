// Reads and writes Jarvis's .env for the setup app. A value is changed where its line already is; new ones go at the
// end under a dated note. Comments, blank lines and every other line are kept as they were. Values are never logged.
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './paths.mjs';

export const ENV_FILE = path.join(ROOT, '.env');

const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

function unquote(v) {
  const s = v.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  return s.replace(/\s+#.*$/, '');
}

export function readEnv() {
  const out = {};
  if (!existsSync(ENV_FILE)) return out;
  for (const line of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(LINE);
    if (m) out[m[1]] = unquote(m[2]);
  }
  return out;
}

// A value needs quotes when it has spaces, a # or quotes of its own; dotenv reads both forms the same.
function format(v) {
  const s = String(v ?? '');
  if (/^[^\s#"'`]*$/.test(s)) return s;
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// values: { KEY: 'value' } sets; { KEY: null } removes the line.
export function writeEnv(values) {
  const lines = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8').split(/\r?\n/) : [];
  const todo = new Map(Object.entries(values));
  const kept = [];
  for (const line of lines) {
    const m = line.match(LINE);
    if (m && todo.has(m[1])) {
      const v = todo.get(m[1]);
      todo.delete(m[1]);
      if (v !== null && v !== undefined) kept.push(`${m[1]}=${format(v)}`);
      continue;
    }
    kept.push(line);
  }
  while (kept.length && kept[kept.length - 1].trim() === '') kept.pop();
  const added = [...todo].filter(([, v]) => v !== null && v !== undefined);
  if (added.length) {
    if (kept.length) kept.push('');
    if (!lines.length) kept.push('# OpenSteward settings. Written by the setup app (setup.bat); safe to edit by hand.');
    for (const [k, v] of added) kept.push(`${k}=${format(v)}`);
  }
  const tmp = `${ENV_FILE}.tmp`;
  writeFileSync(tmp, `${kept.join('\r\n')}\r\n`);
  renameSync(tmp, ENV_FILE);
}
