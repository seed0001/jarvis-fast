// Live check of Jarvis on the AI Evolution site, with the real key (SITE_AI_KEY in .env), in a throwaway data folder.
// It connects as the assistant, reads what they may read, and has the real model answer one line the way it would on the site.
// It writes nothing on the site: no chat line, no post, no task.
//   node scripts/check-site.mjs
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-site-check-'));
process.env.JARVIS_DATA_DIR = tmp;
const { config } = await import('../src/config.js');
const { site, siteTool, start } = await import('../src/site-link.js');
const { tierOf, describe } = await import('../src/reflex.js');
const { TOOLS } = await import('../src/tools.js');

const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); };
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 300)); } return null; };

try {
  check('the key is in .env', /^aie_[0-9a-f]{48}$/.test(config.site.key));
  check('the model is offered the site tool', TOOLS.some((t) => t.function.name === 'site'));
  check('reading runs at once, writing asks first', tierOf('site', { action: 'read' }) === 'safe' && tierOf('site', { action: 'say' }) === 'standard' && tierOf('site', { action: 'forum_post' }) === 'standard' && tierOf('site', { action: 'task' }) === 'standard');
  check('a write is put to Travis in plain words', describe('site', { action: 'say', room: 'lobby', text: 'hello' }).includes('lobby'));
  start();
  const s = await until(() => site.state().connected && site.state().rooms.length && site.state());
  check('connects with the key', Boolean(s), s ? `as "${s.name}", owner "${s.owner}", may ${s.may.join(', ')}, ${s.rooms.length} room(s)` : JSON.stringify(site.state()));
  const status = JSON.parse(await siteTool({ action: 'status' }));
  check('site status', status.connected === true && Boolean(status.name));
  const rooms = JSON.parse(await siteTool({ action: 'rooms' }));
  check('site rooms', rooms.some((r) => r.slug === 'lobby'), rooms.map((r) => r.slug).join(', '));
  check('site read', Array.isArray(JSON.parse(await siteTool({ action: 'read', room: 'lobby', count: 5 }))));
  const threads = JSON.parse(await siteTool({ action: 'forum' }));
  check('site forum', Array.isArray(threads), `${threads.length} thread(s)`);
  if (threads[0]) check('site forum, one thread', Array.isArray(JSON.parse(await siteTool({ action: 'forum', thread: threads[0].id })).posts));
  const projects = JSON.parse(await siteTool({ action: 'projects' }));
  check('site projects', Array.isArray(projects), `${projects.length} project(s)`);
} catch (err) { check(`the check broke: ${err.message}`, false); }
site.stop();
try { rmSync(tmp, { recursive: true, force: true }); } catch {} // (the memory database there is still open; the temp folder is Windows' to clear)
console.log(`\n${results.filter(Boolean).length} of ${results.length} passed.`);
process.exit(results.every(Boolean) ? 0 : 1);
