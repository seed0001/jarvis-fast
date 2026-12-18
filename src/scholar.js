import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, NAME, OWNER } from './config.js';
import { ask as complete } from './subscriptions.js'; // Travis's subscriptions, not OpenRouter (2026-12-16)
import * as research from './research.js';
import * as db from './memory-db.js';
import * as memory from './memory.js';
import { log } from './log.js';
import * as audit from './audit.js';

// Jarvis's research desk (Travis's order, 2026-12-01). Two ways in:
//   on their own The assistant follows the conversation (every line in the call, every turn). Every few lines they ask themselves
//                whether the room is circling a subject it doesn't really know: one that keeps coming up while people
//                guess, wonder or say they don't know. When it is, they research it in the background, compile a
//                detailed report, and speaks up when the room goes quiet: "Hey guys, I compiled this for you about...".
//   on command   Travis names a subject (the research_report tool); the same research runs in the background and the assistant
//                says when it's ready, where Travis asked.
// The research: the model plans the searches; the web (Tavily), the papers (arXiv, OpenAlex, Semantic Scholar) and
// the best pages read in full; then the report, written only from what was found, with its sources. Every report is
// kept in data/reports (a .md file each, and index.json), posted in the channel as a file, and noted in the assistant's memory.

export const REPORTS = path.join(DATA_DIR, 'reports');
mkdirSync(REPORTS, { recursive: true });
const INDEX = path.join(REPORTS, 'index.json');

const WATCH = {
  everyLines: 8,             // the conversation is looked at after this many new lines
  minGapMs: 90_000,          // and no more often than this
  window: 60,                // lines looked at
  cooldownMs: 8 * 60_000,    // between reports started on their own
  repeatHours: 24,           // a subject isn't researched again on their own within this
};
const PAGES = 4;               // pages read in full per report
const MATERIAL_MAX = 80_000;   // characters of material the report is written from

// 2026-12-08, Travis ("Jarvis, dude, knock it off, bro ... you don't have any control over it. It's a framework
// change"): in one DayZ session the assistant researched the same subject three times under new names and spoke each one up,
// after the room said "I don't need that again". Two fixes: a subject that shares its key words with one researched
// in the last day counts as the same subject (code decides, not the watcher's say-so), and the watch has a switch the assistant
// controls (research_watch): told to stop, they turn it off, drop what they started on their own, and say nothing more.
const WATCH_FILE = path.join(REPORTS, 'watch.json');
let watch = (() => { try { return existsSync(WATCH_FILE) ? JSON.parse(readFileSync(WATCH_FILE, 'utf8')) : {}; } catch { return {}; } })();
const saveWatch = () => writeFileSync(WATCH_FILE, JSON.stringify(watch, null, 1));
export function watching() {
  if (!watch.off) return true;
  if (watch.until && Date.now() > watch.until) { watch = {}; saveWatch(); log('research-watch', { message: 'back on (the pause ran out)' }); return true; }
  return false;
}
const STOP = new Set('the and for with how what why when does are was were his her its from into about that this those these server game test settings setting mechanics mechanic system systems guide basics work works working'.split(' '));
const keyWords = (s) => new Set(String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter((w) => w.length >= 3 && !STOP.has(w)).map((w) => w.replace(/(ies)$/, 'y').replace(/([^s])s$/, '$1')));
export function sameSubject(a, b) {
  const x = keyWords(a), y = keyWords(b);
  if (!x.size || !y.size) return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared >= 2 || shared >= Math.min(x.size, y.size);
}

const index = () => { try { return existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, 'utf8')) : []; } catch { return []; } };
const saveIndex = (list) => writeFileSync(INDEX, JSON.stringify(list, null, 1));
const clock = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'short', timeStyle: 'short' });
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'report';
const json = (text) => { const m = /\{[\s\S]*\}/.exec(String(text ?? '')); if (!m) throw new Error(`no JSON in: ${String(text).slice(0, 200)}`); return JSON.parse(m[0]); };

// How a finished report is brought up (index.js gives it: the call, the channel).
let announcer = null;
export function setAnnouncer(fn) { announcer = fn; }

// ---- One report ----

const PLAN = `You plan research for a report. Given the subject and the open questions, reply with JSON only:
{"web": ["3 or 4 web search queries that together cover the subject and every open question"], "papers": "a research-paper search query, or \\"\\" when papers wouldn't help (news, products, people, everyday how-tos)"}`;

const WRITE = `You are ${NAME}, compiling a research report for ${OWNER} and the people they're talking with. Write it in Markdown, from the material below only: never add facts that aren't in it, and say plainly where the material doesn't settle something.
Structure:
# <the subject>
**In short:** 3 to 5 sentences: the answer to what they were wondering.
## sections: one per open question or part of the subject, detailed: what it is, how it works, the numbers, dates, names, and what's well established versus disputed or unknown.
## What's still open (only if something is)
## Sources: numbered, title and address of each source you used; cite them in the text as [1], [2].
No preamble, no closing remarks.`;

const SPEAK = (topic, asked) => `Write what ${NAME} says out loud to bring this report up${asked ? ` to ${OWNER}, who asked for it` : ' to the room, on their own'}. ${asked ? `Start with "Sir, the report on ${topic} is ready."` : `Start with "Hey guys, I compiled this for you about ${topic}."`} Then the three or four findings that matter most, in plain spoken sentences: no lists, no markdown, no addresses, numbers said plainly. End by saying the full report is in the channel. About 80 to 120 words. Reply with only what ${NAME} says.`;

async function compile({ topic, questions = [], why = '', asked = false }) {
  const started = Date.now();
  const ask = `Subject: ${topic}${why ? `\nWhy: ${why}` : ''}${questions.length ? `\nOpen questions:\n${questions.map((q) => `- ${q}`).join('\n')}` : ''}`;

  let plan;
  try { plan = json(await complete([{ role: 'system', content: PLAN }, { role: 'user', content: ask }], { maxTokens: 300 })); }
  catch (err) { log('error', { where: 'research plan', message: err.message }); plan = {}; }
  const web = (Array.isArray(plan.web) && plan.web.length ? plan.web : [topic, ...questions]).map(String).filter(Boolean).slice(0, 4);
  const papers = typeof plan.papers === 'string' ? plan.papers.trim() : '';

  // Searches all at once; a source that fails is named in the material and the rest still count.
  const searched = await Promise.allSettled([
    ...web.map((q) => research.webSearch({ query: q, max_results: 6 })),
    ...(papers ? [research.paperSearch({ query: papers, max_results: 5 })] : []),
  ]);
  const material = [];
  searched.forEach((s, i) => {
    const label = i < web.length ? `Web search "${web[i]}"` : `Research papers "${papers}"`;
    material.push(`=== ${label} ===\n${s.status === 'fulfilled' ? s.value : `(failed: ${s.reason?.message})`}`);
  });

  // The best pages, read in full: the addresses the searches ranked first, each once.
  const urls = [];
  for (const s of searched.slice(0, web.length)) {
    if (s.status !== 'fulfilled') continue;
    for (const m of s.value.matchAll(/^\s{3}(https?:\/\/\S+)/gm)) if (!urls.includes(m[1]) && !/youtube\.com|youtu\.be|reddit\.com\/r\/\w+\/?$/i.test(m[1])) { urls.push(m[1]); break; }
  }
  for (const s of searched.slice(0, web.length)) {
    if (s.status !== 'fulfilled' || urls.length >= PAGES) continue;
    for (const m of s.value.matchAll(/^\s{3}(https?:\/\/\S+)/gm)) if (urls.length < PAGES && !urls.includes(m[1]) && !/youtube\.com|youtu\.be/i.test(m[1])) urls.push(m[1]);
  }
  const pages = await Promise.allSettled(urls.slice(0, PAGES).map((url) => research.readPage({ url })));
  pages.forEach((p, i) => { if (p.status === 'fulfilled') material.push(`=== Page read in full: ${urls[i]} ===\n${p.value.slice(0, 14_000)}`); });

  const found = material.join('\n\n').slice(0, MATERIAL_MAX);
  const report = (await complete([{ role: 'system', content: WRITE }, { role: 'user', content: `${ask}\n\nMATERIAL:\n\n${found}` }], { maxTokens: 6000, timeoutMs: 240_000 })).trim();
  if (report.length < 200) throw new Error(`the report came back empty (${report.length} characters)`);
  const spoken = (await complete([{ role: 'system', content: SPEAK(topic, asked) }, { role: 'user', content: report }], { maxTokens: 400 })).trim();

  const at = new Date();
  const stamp = at.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const name = `${stamp}-${slug(topic)}.md`;
  const file = path.join(REPORTS, name);
  const header = `<!-- ${asked ? `asked for by ${OWNER}` : 'compiled on their own from the conversation'}, ${clock(at.toISOString())}; ${web.length} web searches${papers ? ', papers' : ''}, ${pages.filter((p) => p.status === 'fulfilled').length} pages read in full -->\n\n`;
  writeFileSync(file, header + report + '\n');
  const short = (/\*\*In short:?\*\*:?\s*([\s\S]*?)(\n#|\n\n)/.exec(report)?.[1] ?? report.slice(0, 600)).trim();
  saveIndex([...index(), { topic, file, name, at: at.toISOString(), by: asked ? 'asked' : 'auto', why, questions, short }]);

  // In the assistant's memory as what they said, in order with the room, so "tell me more about that" finds it.
  db.sessions.touch(memory.session);
  db.episodic.insert({ session: memory.session, role: 'room', who: `${NAME} (their research report, said aloud)`, content: `${spoken}\n[Report "${topic}" saved at ${file}. In short: ${short}]`, source: 'research', importance: 0.8, metadata: { report: file } });
  log('research', { topic, by: asked ? 'asked' : 'auto', file, ms: Date.now() - started, searches: web.length, papers: Boolean(papers), pagesRead: pages.filter((p) => p.status === 'fulfilled').length });
  return { topic, file, name, report, spoken, short };
}

// One at a time; what Travis asks for goes ahead of what the assistant starts on their own.
const queue = [];
let running = null;
function enqueue(job) {
  if (job.asked) queue.unshift(job); else queue.push(job);
  pump();
}
async function pump() {
  if (running || !queue.length) return;
  running = queue.shift();
  const job = running;
  try {
    const done = await compile(job);
    await announcer?.({ ...done, asked: job.asked, place: job.place, quiet: Boolean(job.quiet || (!job.asked && !watching())) }).catch((err) => log('error', { where: 'research announce', message: err.message }));
  } catch (err) {
    log('error', { where: 'research', topic: job.topic, message: err.message });
    if (job.asked) await announcer?.({ topic: job.topic, failed: err.message, asked: true, place: job.place }).catch(() => {});
  } finally { running = null; pump(); }
}

// ---- On command (the research_report tool) ----

export function researchTool({ subject, focus }, ctx = {}) {
  const topic = String(subject ?? '').trim();
  if (!topic) return 'Error: no subject given.';
  const questions = String(focus ?? '').split(/\n|;/).map((s) => s.trim()).filter(Boolean);
  enqueue({ topic, questions, asked: true, place: ctx.place });
  const ahead = (running ? 1 : 0) + queue.length - 1;
  return `Started researching "${topic}" in the background${ahead ? ` (${ahead} ahead of it)` : ''}. It takes a minute or two; the report is brought up and posted in the channel when it's done. Tell ${OWNER} it's under way; don't wait for it.`;
}

// Past reports: list them, or read one.
export function reportsTool({ action = 'list', find = '' }) {
  const list = index();
  if (action === 'read') {
    const f = String(find).toLowerCase();
    const hit = [...list].reverse().find((r) => r.topic.toLowerCase().includes(f) || r.name.includes(f));
    if (!hit) return `No report matches "${find}".`;
    try { return readFileSync(hit.file, 'utf8'); } catch (err) { return `Error: ${err.message}`; }
  }
  const working = [running, ...queue].filter(Boolean).map((j) => `- working on: ${j.topic}${j.asked ? ' (asked)' : ''}`);
  return [...working, ...list.slice(-20).reverse().map((r) => `- ${clock(r.at)} ${r.topic} (${r.by === 'asked' ? 'asked for' : 'on their own'}): ${r.short.slice(0, 200)}`)].join('\n') || 'No reports yet.';
}

// For Jarvis's window (gui-link.js): every report, newest first, what's being worked on, and one report whole.
export function reportsData() {
  return {
    working: [running, ...queue].filter(Boolean).map((j, i) => ({ topic: j.topic, asked: !!j.asked, now: i === 0 && !!running, questions: j.questions ?? [] })),
    reports: [...index()].reverse().map((r) => ({ topic: r.topic, name: r.name, at: r.at, by: r.by, why: r.why ?? '', questions: r.questions ?? [], short: r.short })),
    watching: watching(), watch,
  };
}
export function reportText(name) {
  const hit = index().find((r) => r.name === name);
  if (!hit) return null;
  try { return readFileSync(hit.file, 'utf8').replace(/^<!--[\s\S]*?-->\s*/, ''); } catch { return null; }
}

// ---- On their own: following the conversation ----

const WATCHER = `You follow a conversation: ${OWNER}, their assistant ${NAME}, and anyone else in the voice call. Decide whether the people are circling a subject they don't really know about: one that has come up across several lines while they guess, wonder, ask each other, half-remember or say they don't know, and that outside sources can answer (science, history, technology, health, nature, news, how something works, a product, a public figure, a method or a field of research).
Not: plans, personal matters, banter, opinions and feelings, their own projects or files on this PC, something already settled in the conversation, or something ${NAME} already answered in full.
Reply with JSON only: {"topic": null} or {"topic": "short name of the subject", "why": "what they're unsure about, one sentence", "questions": ["the specific open questions, 2 to 5"]}`;

let newLines = 0, lastLook = 0, lastAuto = 0, looking = false;
export function lineAdded() {
  newLines++;
  if (!watching()) return;
  if (looking || newLines < WATCH.everyLines || Date.now() - lastLook < WATCH.minGapMs) return;
  if (Date.now() - lastAuto < WATCH.cooldownMs || running?.asked === false || queue.some((j) => !j.asked)) return;
  look().catch((err) => log('error', { where: 'research watch', message: err.message }));
}

async function look() {
  looking = true;
  newLines = 0;
  lastLook = Date.now();
  try {
    const rows = db.episodic.recent(WATCH.window, ['user', 'assistant', 'room']);
    if (rows.length < 6) return;
    const lines = rows.map((r) => `[${clock(r.created_at)}] ${r.role === 'room' ? r.who : r.role === 'user' ? OWNER : NAME}: ${r.content.replace(/\s+/g, ' ').slice(0, 500)}`).join('\n');
    const since = Date.now() - WATCH.repeatHours * 3600_000;
    const done = index().filter((r) => Date.parse(r.at) > since).map((r) => r.topic);
    const busy = [running, ...queue].filter(Boolean).map((j) => j.topic);
    const already = [...done, ...busy];
    const got = json(await complete([
      { role: 'system', content: WATCHER },
      { role: 'user', content: `${already.length ? `Already researched or being researched (never pick these, or the same subject in other words): ${already.join('; ')}\n\n` : ''}The conversation, oldest first:\n${lines}` },
    ], { maxTokens: 300 }));
    if (!got?.topic) { log('research-watch', { message: 'nothing being circled' }); return; }
    const topic = String(got.topic).trim();
    const twin = already.find((t) => sameSubject(t, topic));
    if (twin) { log('research-watch', { message: 'same subject as one already researched; leaving it', topic, already: twin }); return; }
    if (!watching()) return;
    lastAuto = Date.now();
    log('research-watch', { message: 'circling a subject; researching it', topic, why: got.why, questions: got.questions });
    audit.event({ who: `${NAME} (on their own: the room kept circling it)`, action: 'research_report', what: `started a research report on their own: ${topic}`, outcome: 'started', result: String(got.why ?? '') });
    enqueue({ topic, why: String(got.why ?? ''), questions: (Array.isArray(got.questions) ? got.questions : []).map(String).slice(0, 5), asked: false });
  } finally { looking = false; }
}

// The switch for following the room (research_watch). Off: no more reports on their own, and the ones started on
// their own and not yet brought up are dropped (one already being written is posted in the channel only, never said).
// What Travis asks for (research_report) is never affected.
export function researchWatchTool({ action = 'status', hours } = {}) {
  if (action === 'off') {
    const h = Number(hours) > 0 ? Number(hours) : 0;
    watch = { off: true, at: new Date().toISOString(), until: h ? Date.now() + h * 3600_000 : null };
    saveWatch();
    const dropped = queue.filter((j) => !j.asked).map((j) => j.topic);
    for (let i = queue.length - 1; i >= 0; i--) if (!queue[i].asked) queue.splice(i, 1);
    if (running && !running.asked) running.quiet = true;
    log('research-watch', { message: 'turned off', hours: h || null, dropped });
    audit.event({ who: NAME, action: 'research_watch', what: `stopped researching on their own${h ? ` for ${h} hours` : ' until turned back on'}`, outcome: 'done', result: dropped.length ? `dropped: ${dropped.join('; ')}` : '' });
    return `Off${h ? ` for ${h} hours` : ` until ${OWNER} turns it back on`}: no more reports on your own and nothing said about them.${dropped.length ? ` Dropped: ${dropped.join('; ')}.` : ''}${running && !running.asked ? ` The one being written now (${running.topic}) goes to the channel only, not out loud.` : ''} Reports ${OWNER} asks for still work.`;
  }
  if (action === 'on') {
    watch = {};
    saveWatch();
    log('research-watch', { message: 'turned on' });
    return 'On: you follow the room again and research a subject on your own when it keeps circling one.';
  }
  return watching() ? 'On: you research on your own when the room circles a subject.' : `Off${watch.until ? ` until ${clock(new Date(watch.until).toISOString())}` : ` until ${OWNER} turns it back on`} (since ${clock(watch.at)}).`;
}

export const _test = { compile, look };
