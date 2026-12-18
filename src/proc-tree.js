// Process trees, done safely. Windows keeps a process's parent id after the parent has ended, and hands that id to the
// next new process. So "every process whose parent id is X" can include processes X never started.
// Found 2026-12-17 (twice that day): Explorer's parent (id 1500) had ended long ago. When a Claude worker's script got
// id 1500, Explorer looked like that script's child. Jarvis's exit sweep then ended Explorer and everything under it:
// the taskbar, the Claude app, Chrome, the bot's own start window. The rule here: a child is only a child if it was started
// after its parent. Nothing older than the root is ever taken, so the window, Explorer and the desktop stay.
// taskkill /T is not used for this: it walks parent ids the same way.
import { execFile, execFileSync } from 'node:child_process';

// One line per process: id, parent id, start time ('o', to tell a process from a later one with its id), start time
// in FILETIME ticks (for "started after").
const LIST = 'Get-CimInstance Win32_Process | ForEach-Object { if ($_.CreationDate) { "$($_.ProcessId),$($_.ParentProcessId),$($_.CreationDate.ToString(\'o\')),$($_.CreationDate.ToFileTimeUtc())" } }';

export function parseList(out) {
  const rows = new Map(); // pid -> { pid, ppid, born, ticks }
  for (const line of String(out).split(/\r?\n/)) {
    const [pid, ppid, born, ticks] = line.trim().split(',');
    if (!pid || !ticks) continue;
    rows.set(+pid, { pid: +pid, ppid: +ppid, born, ticks: BigInt(ticks) });
  }
  return rows;
}

/** Every real descendant of roots (pids), roots not included. A process counts as a child of P only when its parent
 *  id is P and it started no earlier than P did. */
export function descendantsOf(rows, roots) {
  const kids = new Map();
  for (const r of rows.values()) {
    const parent = rows.get(r.ppid);
    if (!parent || r.pid === r.ppid || r.ticks < parent.ticks) continue; // parent id left over from an ended process
    if (!kids.has(r.ppid)) kids.set(r.ppid, []);
    kids.get(r.ppid).push(r.pid);
  }
  const found = []; const done = new Set(roots.map(Number));
  const todo = [...done];
  while (todo.length) {
    const p = todo.pop();
    for (const k of kids.get(p) ?? []) { if (done.has(k)) continue; done.add(k); found.push(k); todo.push(k); }
  }
  return found;
}

export function listSync() {
  return parseList(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', LIST], { windowsHide: true, timeout: 20_000, maxBuffer: 8 << 20 }));
}
export function list() {
  return new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', LIST],
    { windowsHide: true, timeout: 20_000, maxBuffer: 8 << 20 }, (err, out) => err ? reject(err) : resolve(parseList(out))));
}

// Never ended, whatever a list says: this process and the ones above it (the start window and what opened it).
function protectedPids(rows) {
  const keep = new Set([process.pid]);
  for (let p = rows.get(process.pid); p && !keep.has(p.ppid) && rows.get(p.ppid)?.ticks <= p.ticks; p = rows.get(p.ppid)) keep.add(p.ppid);
  return keep;
}

// What to end: the roots and their real descendants, plus noted processes [pid, born] still alive as the same process.
// Deepest first, so nothing is left to be re-parented while its parent goes.
function targets(rows, roots, noted = []) {
  const keep = protectedPids(rows);
  const live = roots.map(Number).filter((p) => rows.has(p));
  const order = [...descendantsOf(rows, live).reverse(), ...live];
  for (const [pid, born] of noted) if (rows.get(+pid)?.born === born && !order.includes(+pid)) order.unshift(+pid);
  return order.filter((p) => !keep.has(p));
}

function end(pids) {
  const ended = []; const failed = [];
  for (const p of pids) { try { process.kill(p, 'SIGKILL'); ended.push(p); } catch (err) { if (err.code !== 'ESRCH') failed.push(`${p} (${err.code})`); } }
  return { ended, failed };
}

/** Ends roots with everything they really started, at once (fine in an exit handler). noted: [pid, born] pairs. */
export function killTreeSync(roots, noted = []) {
  let rows;
  try { rows = listSync(); } catch { return end(roots.map(Number)); } // no list: the roots alone, never a guess at more
  return end(targets(rows, roots, noted));
}

/** Same, without blocking. Resolves with a line saying what was ended. */
export async function killTree(roots) {
  roots = [roots].flat().map(Number).filter(Boolean);
  let rows;
  try { rows = await list(); } catch { const r = end(roots); return summary(r); }
  if (!roots.some((p) => rows.has(p))) return `No process with id ${roots.join(', ')} is running.`;
  return summary(end(targets(rows, roots)));
}
const summary = ({ ended, failed }) => `${ended.length ? `Ended ${ended.length} process${ended.length === 1 ? '' : 'es'} (${ended.join(', ')}).` : 'Nothing was ended.'}${failed.length ? ` Could not end: ${failed.join(', ')}.` : ''}`;
