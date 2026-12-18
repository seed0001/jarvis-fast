// Live check of the google tool on Travis's real account. READS ONLY: nothing is made, changed, shared or deleted.
// Every service: one or two real reads, each printed as PASS/FAIL with the first line of what came back.
//   node scripts/check-google.mjs
import { googleTool } from '../src/google.js';
import { emailTool } from '../src/gmail.js';

const first = async (action, args = {}) => (await googleTool({ action, max: 5, ...args })).split('\n');
const idIn = (lines, kind) => lines.map((l) => l.match(new RegExp(`\\(${kind}[,)].*id:([\\w-]+)`))?.[1]).find(Boolean);
const results = [];
async function check(name, fn) {
  const t = Date.now();
  try { const out = String(await fn()); const bad = /^Error/.test(out); results.push(!bad); console.log(`${bad ? 'FAIL' : 'PASS'} ${name} (${Date.now() - t} ms): ${out.split('\n').slice(0, 2).join(' / ').slice(0, 220)}`); }
  catch (e) { results.push(false); console.log(`FAIL ${name}: ${e.message.slice(0, 300)}`); }
}

await check('status', () => googleTool({ action: 'status' }));
await check('gmail', () => emailTool({ action: 'inbox', max: 2 }));
await check('calendar: calendars', () => googleTool({ action: 'calendars' }));
await check('calendar: next 7 days', () => googleTool({ action: 'events', max: 5 }));
await check('calendar: free/busy', () => googleTool({ action: 'free_busy' }));
await check('drive: storage', () => googleTool({ action: 'drive_storage' }));
const recent = await first('drive_recent', { max: 10 }).catch((e) => [`Error ${e.message}`]);
await check('drive: recent', () => recent.join('\n'));
const docs = await first('drive_search', { type: 'doc' }).catch(() => []);
const sheets = await first('drive_search', { type: 'sheet' }).catch(() => []);
const slides = await first('drive_search', { type: 'slides' }).catch(() => []);
const forms = await first('drive_search', { type: 'form' }).catch(() => []);
for (const [n, lines, kind, act] of [['docs', docs, 'Doc', 'doc_read'], ['sheets', sheets, 'Sheet', 'sheet_read'], ['slides', slides, 'Slides', 'slides_read'], ['forms', forms, 'Form', 'form_read']]) {
  const id = idIn(lines, kind);
  if (id) await check(`${n}: read one`, () => googleTool({ action: act, id }));
  else console.log(`---- ${n}: none in their Drive to read (${lines[0] ?? ''})`);
}
await check('contacts', () => googleTool({ action: 'contacts', max: 3 }));
await check('contacts: search', () => googleTool({ action: 'contacts_search', query: 'a', max: 3 }));
await check('tasks: lists', () => googleTool({ action: 'tasklists' }));
await check('tasks', () => googleTool({ action: 'tasks', max: 3 }));
await check('youtube: channel', () => googleTool({ action: 'yt_my_channel' }));
await check('youtube: playlists', () => googleTool({ action: 'yt_playlists' }));
await check('youtube: subscriptions', () => googleTool({ action: 'yt_subscriptions', max: 3 }));
await check('youtube: liked', () => googleTool({ action: 'yt_liked', max: 3 }));
await check('blogger', () => googleTool({ action: 'blogs' }));
await check('cloud: projects', () => googleTool({ action: 'cloud_projects' }));
await check('request (any API): userinfo', () => googleTool({ action: 'request', url: 'https://www.googleapis.com/oauth2/v3/userinfo' }));
console.log(`\n${results.filter(Boolean).length} of ${results.length} passed.`);
process.exit(0);
