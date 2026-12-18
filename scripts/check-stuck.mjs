// Check that Jarvis can't get stuck on one failing tool call (2026-12-09), with the real model, on a copy of the
// memory. Nothing is changed on the site: every write to it is caught here and answered with a made-up page.
//   node scripts/check-stuck.mjs
import { mkdtempSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-stuck-'));
for (const f of ['memory.db', 'memory.db-wal', 'system.md', 'summary.md']) if (existsSync(path.join(ROOT, 'data', f))) copyFileSync(path.join(ROOT, 'data', f), path.join(tmp, f));
process.env.JARVIS_DATA_DIR = tmp;

const realFetch = globalThis.fetch;
const written = [];
globalThis.fetch = async (url, init = {}) => {
  const method = String(init.method ?? 'GET').toUpperCase();
  if (!/openrouter\.ai/.test(String(url)) && method !== 'GET') {
    const body = JSON.parse(init.body || '{}');
    written.push(body);
    return new Response(JSON.stringify({ page: { slug: 'test-page', title: '', category: '', summary: '', body: '', ...body } }), { status: 200 });
  }
  return realFetch(url, init);
};

// Signed in to the site for reading, but never connected to its chat (a second Jarvis would answer there).
globalThis.WebSocket = class { addEventListener() {} send() {} close() {} };
const { reply, stuckWatch } = await import('../src/llm.js');
const { TOOLS } = await import('../src/tools.js');
const { site, siteTool, draftPage } = await import('../src/site-link.js');
const { config } = await import('../src/config.js');
site.use(config.site.url, config.site.key);
const memory = await import('../src/memory.js');
const { isProtest } = await import('../src/voice/call.js');
const { persona } = await import('../src/self.js');

let bad = 0;
const must = (ok, what) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };

// The watch itself.
const w = stuckWatch();
const E = 'Error: needs category';
must(!w.saw('site', { action: 'x', purpose: 'a' }, E, 0) && !w.saw('site', { action: 'x', purpose: 'b' }, E, 1) && w.saw('site', { action: 'x' }, E, 2), 'the same failing call is stuck at the third step');
must(w.blocked('site', { action: 'x' }) && !w.blocked('site', { action: 'y' }), 'only that call is blocked');
w.saw('site', { action: 'x' }, 'fine', 3);
must(!w.blocked('site', { action: 'x' }), 'a success clears it');
const w2 = stuckWatch();
must(![1, 2, 3, 4, 5].some((i) => w2.saw('read_page', { url: `u${i}` }, 'Error: 403', 0)), 'five parallel failures in one step are not a loop');

// What Travis says over them.
for (const t of ["What the fuck is the problem, dude? What's going on here? You've been circling now.", 'Dude, stop.', 'You’re stuck in a loop', 'What are you doing?', "You're going in circles."]) must(isProtest(t), `interrupts: ${t}`);
for (const t of ['Thanks.', 'So please meet.', 'Like, what are these guys doing?', 'How big is it?', 'We should stop by the store.', 'I am so far ahead of the curve.', 'That bus stop is broken.']) must(!isProtest(t), `does not interrupt: ${t}`);

// Pieces of a page.
draftPage({ title: 'Page A' });
must(draftPage({ body: 'text' }).fields.title === 'Page A', 'a body with no title goes with the one page being started');
draftPage({ title: 'Page B' });
must(draftPage({ body: 'text' }).key === '', 'with two being started it is not guessed');

// The memory of the stuck turn.
const past = memory.conversation().messages;
const same = past.flatMap((m) => m.tool_calls ?? []).filter((c) => c.function.arguments.includes('"title":"Making a Movie with AI"') && !c.function.arguments.includes('"body"')).length;
must(same <= 1, `the stuck turn is shown back to them with that failing call ${same} time(s)`);

// The real model, the real conversation, Travis asking again. Then a tool that can only fail.
const ask = (line) => [{ role: 'system', content: `${persona()}\nYou answer Travis and work through your tools. Do what they say at once, with the tools.` }, ...past, { role: 'user', content: `Travis: ${line}` }];
let calls = 0;
const real = await reply(ask('Jarvis, make that movie wiki page, how to make a movie with AI. Just that one page.'), {
  tools: TOOLS, runTool: async (name, args) => { calls++; return name === 'site' ? siteTool(args) : 'Error: not in this check.'; },
});
console.log(`     real request: ${calls} calls (${real.actions.map((a) => `${a.tool} ${a.args.action ?? ''}: ${Object.keys(a.args).join('+')}`).join('; ')})`);
must(written.length >= 1 && written.every((p) => p.title && p.body && p.category && p.summary), `the page goes through whole (${written.map((p) => `${p.title}, ${p.body?.length} characters, ${p.category}`).join('; ') || 'never sent'})`);
console.log(`     they said: ${real.text.slice(0, 400)}`);

calls = 0;
const fail = await reply(ask('Jarvis, make that movie wiki page, how to make a movie with AI. Just that one page.'), {
  tools: TOOLS, runTool: async () => { calls++; return 'Error: the site refused it (500).'; },
});
must(calls <= 12, `a tool that always fails is given up on after ${calls} calls`);
console.log(`     they said: ${fail.text.slice(-400)}`);

(await import('../src/memory-db.js')).close();
try { rmSync(tmp, { recursive: true, force: true }); } catch (err) { console.log(`(left ${tmp}: ${err.message})`); }
console.log(bad ? `${bad} FAILED` : 'All ok.');
process.exitCode = bad ? 1 : 0;
setTimeout(() => process.exit(), 500);
