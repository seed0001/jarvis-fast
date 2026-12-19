import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR } from './config.js';
import { log } from './log.js';

// Every model the assistant has loaded outside their own process, in one list (data/models-up.json), so all of them go
// when the assistant does (Travis, 2026-12-19: models have to be unloaded when the application closes). Whatever loads
// one says so here. model-watch.js runs beside the assistant and unloads what is still on the list once they are gone,
// however that happened: closed, quit, crashed or ended from outside, when no exit handler runs.
const FILE = path.join(DATA_DIR, 'models-up.json');
const empty = () => ({ owner: process.pid, closed: false, programs: {}, music: '', ollama: {} });
let up = null;

const save = () => { try { mkdirSync(DATA_DIR, { recursive: true }); writeFileSync(FILE, JSON.stringify(up)); } catch (err) { log('error', { where: 'models list', message: err.message }); } };
/** At the assistant's start. After a restart, what the run before left loaded is this one's now. */
export function begin() {
  if (up) return;
  up = empty();
  try { const was = JSON.parse(readFileSync(FILE, 'utf8')); Object.assign(up, { programs: was.programs ?? {}, music: was.music ?? '', ollama: was.ollama ?? {} }); } catch { /* the first run */ }
  save();
  const w = spawn(process.execPath, [path.join(ROOT, 'src', 'model-watch.js'), String(process.pid), FILE], { cwd: ROOT, detached: true, windowsHide: true, stdio: 'ignore' });
  w.on('error', (err) => log('error', { where: 'model watch', message: err.message }));
  w.unref();
}
/** A program of ours with a model in it was started, or has ended (no pid). */
export function program(name, pid) { if (!pid && !up) return; begin(); if (pid) up.programs[name] = { pid, at: Date.now() }; else delete up.programs[name]; save(); }
/** The music service, at this address. */
export function music(base) { begin(); if (up.music === base) return; up.music = base; save(); }
/** A model in Ollama was asked for something. Ollama keeps it loaded by itself for a while after. */
export function ollama(host, model) { begin(); if ((up.ollama[host] ?? []).includes(model)) return; (up.ollama[host] ??= []).push(model); save(); }
/** The window was closed or the application quit: nobody is coming back, so nothing needs to be kept for them. */
export function closing() { if (up) { up.closed = true; save(); } }
