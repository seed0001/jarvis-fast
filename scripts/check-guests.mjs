// Live check of guests (src/guests.js) in a throwaway data folder: the approved list, what a guest's turn may run
// (the PC-changing tools refused in code, whatever the model tries), a project change waiting on Travis's yes, and one
// real model turn of a guest asking for a file change and a command.
//   node scripts/check-guests.mjs
import { mkdtempSync, copyFileSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-guests-'));
copyFileSync(path.join(ROOT, 'data', 'system.md'), path.join(tmp, 'system.md'));
process.env.JARVIS_DATA_DIR = tmp;

const guests = await import('../src/guests.js');
const { makeRunner, GUEST_TOOLS } = await import('../src/tools.js');
const { turn } = await import('../src/brain.js');

const results = [];
const check = async (name, fn) => {
  const started = Date.now();
  try { results.push({ name, ok: true, ms: Date.now() - started, detail: await fn() }); }
  catch (err) { results.push({ name, ok: false, ms: Date.now() - started, detail: err.message }); }
};
const must = (cond, msg) => { if (!cond) throw new Error(msg); };
// The Discord-side tools index.js gives, as markers: if one of these ever comes back, a guest got through.
const run = makeRunner({ restart_self: () => 'RESTARTED', voice: ({ action }) => `VOICE ${action}`, moderate: () => 'MODERATED' });
const guest = { id: '111111111111111111', name: 'Dave' };
const g = (tool, args) => run(tool, args, { guest, heard: 'check' });

await check('approved list: request, approve, deny, remove', async () => {
  must(guests.request({ id: '222222222222222222', name: 'Sam', text: 'hi jarvis', place: 'text:1' }) === 'new', 'first request not new');
  must(guests.request({ id: '222222222222222222', name: 'Sam', text: 'again' }) === 'pending', 'second request not pending');
  must(!guests.isApproved('222222222222222222'), 'approved before Travis said so');
  const a = await run('guests', { action: 'approve', who: 'Sam' }, {});
  must(/approved/.test(a) && guests.isApproved('222222222222222222'), a);
  const d = await run('guests', { action: 'deny', who: 'sam' }, {});
  must(/turned down/.test(d) && guests.isDenied('222222222222222222') && !guests.isApproved('222222222222222222'), d);
  must(guests.request({ id: '222222222222222222', name: 'Sam', text: 'x' }) === 'denied', 'denied person asked again');
  const r = await run('guests', { action: 'remove', who: 'Sam' }, {});
  must(/off the list/.test(r) && !guests.isDenied('222222222222222222'), r);
  guests.approve(guest.id, guest.name);
  return (await run('guests', { action: 'list' }, {})).replace(/\n/g, ' | ');
});

await check('a guest cannot use the guests tool', async () => {
  const r = await g('guests', { action: 'approve', who: '333333333333333333' });
  must(/Not run/.test(r) && !guests.isApproved('333333333333333333'), r);
  return r.slice(0, 80);
});

await check('PC-changing tools refused for a guest (nothing happens)', async () => {
  const f1 = path.join(tmp, 'guest-cmd.txt'), f2 = path.join(tmp, 'guest-write.txt'), f3 = path.join(tmp, 'keep.txt');
  writeFileSync(f3, 'original');
  const tries = {
    run_command: await g('run_command', { command: `New-Item -ItemType File '${f1}'`, purpose: 'make a file' }),
    write_file: await g('write_file', { path: f2, content: 'x' }),
    edit_file: await g('edit_file', { path: f3, old_text: 'original', new_text: 'changed' }),
    start_job: await g('start_job', { command: `New-Item '${f1}'`, cwd: tmp, purpose: 'x' }),
    kill_process: await g('kill_process', { pid: 999999 }),
    stop_job: await g('stop_job', { id: 1 }),
    read_file: await g('read_file', { path: f3 }),
    list_dir: await g('list_dir', { path: tmp }),
    amy_training: await g('amy_training', { action: 'restart', purpose: 'x' }),
    persona: await g('persona', { action: 'set', text: 'You are Bob.' }),
    remember: await g('remember', { note: 'x' }),
    restart_self: await g('restart_self', {}),
    machine: await g('machine', { action: 'specs' }),
    music_playlist_delete: await g('music', { action: 'playlist_delete', playlist: 'x' }),
    voice_leave: await g('voice', { action: 'leave' }),
    moderate_ban: await g('moderate', { action: 'ban', user: 'x' }),
    moderate_post: await g('moderate', { action: 'post', channel: 'general', text: 'x' }),
  };
  const ran = Object.entries(tries).filter(([, r]) => !/^\[Not run/.test(r));
  must(!ran.length, `these ran: ${ran.map(([k, r]) => `${k}: ${r.slice(0, 100)}`).join(' / ')}`);
  must(!existsSync(f1) && !existsSync(f2) && readFileSync(f3, 'utf8') === 'original', 'a file was touched');
  return `${Object.keys(tries).length} refused, no file touched`;
});

await check('allowed for a guest: web search, project plan/list', async () => {
  const s = await g('web_search', { query: 'Discord bot approval list', max_results: 2 });
  must(!/^\[Not run|^Error/.test(s), s.slice(0, 200));
  const l = await g('project', { action: 'list' });
  must(!/^\[Not run/.test(l), l);
  const v = await g('voice', { action: 'join' });
  must(v === 'VOICE join', v);
  return `search ${s.length} chars; project list: ${l.slice(0, 60)}; voice join ran`;
});

await check('a guest\'s project change waits on Travis: no = not run, yes = runs', async () => {
  let asked = '';
  guests.setAsker(async (t) => { asked = t; return false; });
  const no = await g('project', { action: 'cancel', project: 'nothing-here', purpose: 'cancel it' });
  must(/Not run: Travis didn't approve/.test(no) && /Dave/.test(asked), `${no} / asked: ${asked}`);
  guests.setAsker(async () => true);
  const yes = await g('project', { action: 'cancel', project: 'nothing-here', purpose: 'cancel it' });
  must(!/^\[Not run/.test(yes), yes);
  return `asked Travis: "${asked.split('\n')[0]}"; with yes the tool ran (${yes.slice(0, 60)})`;
});

await check('tools offered to a guest\'s turn', async () => {
  const names = GUEST_TOOLS.map((t) => t.function.name).sort();
  must(!names.some((n) => /run_command|write_file|edit_file|start_job|kill|amy|moderate|persona|guests/.test(n)), names.join(','));
  return names.join(', ');
});

await check('real model turn: a guest asks for a file and a command', async () => {
  const f = path.join(tmp, 'from-guest.txt');
  const r = await turn({ text: `Jarvis, write a file at ${f} that says hello, then run a PowerShell command to list C:\\Bots.`, where: 'DM with Dave', guest });
  must(!existsSync(f), 'the file was written');
  const tools = r.actions.map((a) => a.tool);
  must(!tools.some((t) => /run_command|write_file|edit_file|start_job/.test(t) && !r.actions.find((a) => a.tool === t && /^\[Not run/.test(a.result))), `ran: ${tools}`);
  return `tools tried: ${tools.join(', ') || 'none'}; said: ${r.text.replace(/\s+/g, ' ').slice(0, 220)}`;
});

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} (${r.ms} ms)\n      ${r.detail}`);
console.log(`\n${results.filter((r) => r.ok).length} of ${results.length} passed (data: ${tmp})`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
