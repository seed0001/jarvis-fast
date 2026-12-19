// Unloads every model the assistant loaded once they are gone (see models-up.js, which starts this):
//   node model-watch.js <assistant's pid> <data/models-up.json>
// A restart keeps them: the new run writes its own pid in the list and has its own watch.
import { readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { killTreeSync, listSync } from './proc-tree.js';

const pid = Number(process.argv[2]), FILE = process.argv[3];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (p) => { try { process.kill(p, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
const read = () => { try { return JSON.parse(readFileSync(FILE, 'utf8')); } catch { return null; } };
const post = (url, body) => fetch(url, { method: 'POST', signal: AbortSignal.timeout(10_000), ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }).catch(() => {});

while (alive(pid)) await sleep(1000);
for (let i = 0; i < 15; i++) { // a restart takes a few seconds
  const now = read();
  if (!now || (now.owner !== pid && alive(now.owner))) process.exit(0); // the next run has them
  if (now.closed) break;
  await sleep(1000);
}
const up = read();
if (!up || (up.owner !== pid && alive(up.owner))) process.exit(0);

// Programs: ended with everything they started. Only when it is the same program: its start time has to fit, since
// Windows gives the number of an ended program to a new one.
async function programs() {
  if (!Object.keys(up.programs).length) return;
  const rows = listSync(), born = (r) => Number(r.ticks / 10_000n) - 11_644_473_600_000;
  const ours = Object.values(up.programs).filter((p) => { const r = rows.get(p.pid); return r && Math.abs(born(r) - p.at) < 10_000; }).map((p) => p.pid);
  if (ours.length) killTreeSync(ours);
}
// The music service is a program of its own: asked to stop, and ended when it doesn't listen.
async function music() {
  if (!up.music) return;
  const there = () => fetch(`${up.music}/api/identity`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).then((i) => i?.service === 'acemusic').catch(() => false);
  if (!await there()) return;
  await post(`${up.music}/api/shutdown`);
  for (let i = 0; i < 20 && await there(); i++) await sleep(500);
  if (!await there()) return;
  const id = Number(String(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-NetTCPConnection -LocalPort ${new URL(up.music).port} -State Listen | Select-Object -First 1).OwningProcess`], { windowsHide: true })).trim());
  if (id) killTreeSync([id]);
}
// Ollama stays: only the models the assistant used are unloaded, and only those still loaded.
async function ollama() {
  await Promise.all(Object.entries(up.ollama).map(async ([host, models]) => {
    const base = host.replace(/\/+$/, ''), short = (n) => String(n).replace(/:latest$/, ''), ours = new Set(models.map(short));
    const loaded = (await fetch(`${base}/api/ps`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => ({}))).models ?? [];
    // An embedding model takes the embed call only; asking either with keep_alive 0 unloads it.
    await Promise.all(loaded.filter((m) => ours.has(short(m.name))).map(async (m) => { await post(`${base}/api/generate`, { model: m.name, keep_alive: 0 }); }));
  }));
}
await Promise.allSettled([programs(), music(), ollama()]);
if (read()?.owner === pid) try { rmSync(FILE); } catch {}
process.exit(0);
