import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, NAME, OWNER } from './config.js';
import { log } from './log.js';
import * as db from './memory-db.js';
import * as subscriptions from './subscriptions.js';
import { settledNote, touchesRefusal } from './reflex.js';

// Background thinking (Travis, 2026-12-16: "I know you do some background stuff right now in between turns, but I would
// like you to chew over conversations, the topics that we circle, topic tracking, and not necessarily researching it,
// but seeing how you can assist, be it building, finding gaps that we're not seeing, stuff like that, really chasing
// down some rabbit holes for when there's these long periods of silence when nobody's talking").
//
// Added on top of what the assistant already does between turns (the journal, mind.js; research on a subject the room circles,
// scholar.js). When the call and the chat have gone quiet (QUIET_MS since the last line) and enough new has been said
// since the last thought (NEW_LINES), the assistant takes the recent conversation, the topics they're tracking and their earlier
// thoughts, and works out:
//   topics   what the room keeps coming back to, each with where it stands (kept in data/thinking/topics.json)
//   thoughts ways they can help: something to build, a gap nobody's seeing, a loose end, a follow-up, a risk
//   bring_up the one thought worth telling Travis, if any
// Thoughts go in data/thinking/thoughts.jsonl. bring_up goes on their mind: it rides into their next reply to Travis
// (head(), read by brain.js), where they bring it up only if it fits, and once they've replied it's spent. They never speak
// up on their own with it. Runs on Travis's subscriptions (subscriptions.js), never OpenRouter. The `thinking` tool:
// show, now, off, on.

const DIR = path.join(DATA_DIR, 'thinking');
mkdirSync(DIR, { recursive: true });
const TOPICS = path.join(DIR, 'topics.json');
const THOUGHTS = path.join(DIR, 'thoughts.jsonl');
const STATE = path.join(DIR, 'state.json');

const num = (v, d) => (Number.isFinite(Number(v)) && String(v ?? '').trim() !== '' ? Number(v) : d);
const QUIET_MS = num(process.env.THINK_QUIET_MIN, 3) * 60_000;      // quiet this long before thinking
const NEW_LINES = num(process.env.THINK_NEW_LINES, 6);               // and at least this many new lines since last time
const MIN_GAP_MS = num(process.env.THINK_GAP_MIN, 10) * 60_000;      // between two passes
const WINDOW = 120;                                                  // lines of conversation read
const CHECK_MS = 30_000;
const BRING_UP_FOR_MS = 3 * 3600_000;                                // an unspent thought stays in mind this long

const read = (f, d) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : d; } catch { return d; } };
let state = read(STATE, { off: false, lastAt: 0, lastLine: '', pending: null });
const saveState = () => writeFileSync(STATE, JSON.stringify(state, null, 1));
const topics = () => read(TOPICS, []);
function recentThoughts(n = 12) {
  if (!existsSync(THOUGHTS)) return [];
  return readFileSync(THOUGHTS, 'utf8').trim().split('\n').slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

const SYSTEM = `You are ${NAME}, ${OWNER}'s AI on their Windows PC. It has gone quiet, and you are thinking in the background about the recent conversation: privately, for yourself, not talking to anyone.

Work out:
1. topics: the subjects the conversation keeps coming back to or that are open, merged with the topics you were already tracking (keep their names when it's the same subject). For each: name (2-6 words), status (open, in progress, settled or dropped), and where it stands in one or two sentences: what was decided, what's still open.
2. thoughts: concrete ways you could help with what they're actually on. Each one is one of: build (something you or ${OWNER} could build), gap (something they aren't seeing: a missing piece, a contradiction, a step skipped), loose_end (something said and never finished), follow_up (something you said you'd do, or should check), risk (something likely to go wrong). Be specific: name the thing, the project, the file, the person. No generic advice, nothing already done, nothing you already thought of before (listed below). Zero to four thoughts; none is fine when there's nothing real.
3. bring_up: the ONE thought most worth telling ${OWNER} next time they talk to you, in one or two plain sentences as you'd say it to them. Empty when nothing is worth their time.

Only what's really in the conversation: never invent events, plans or people. ${OWNER}'s lines matter most; other people in the room count too, but you work for ${OWNER}.

Answer with ONLY a JSON object: {"topics": [{"name": "...", "status": "...", "where": "..."}], "thoughts": [{"kind": "...", "topic": "...", "text": "..."}], "bring_up": "..."}`;

const who = (r) => (r.role === 'room' ? r.who : r.role === 'user' ? (r.who || OWNER) : NAME);
const clock = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

let busy = false;
async function think({ forced = false } = {}) {
  if (busy) return 'already thinking';
  const rows = db.episodic.recent(WINDOW, ['user', 'assistant', 'room']);
  if (!rows.length) return 'nothing has been said yet';
  const last = rows.at(-1);
  const sinceLast = Date.now() - Date.parse(last.created_at);
  const fresh = state.lastLine ? rows.filter((r) => r.created_at > state.lastLine).length : rows.length;
  if (!forced) {
    if (state.off) return 'off';
    if (sinceLast < QUIET_MS || fresh < NEW_LINES || Date.now() - state.lastAt < MIN_GAP_MS) return 'not now';
  }
  busy = true;
  const started = Date.now();
  try {
    const known = topics();
    const before = recentThoughts();
    const lines = rows.map((r) => `[${clock(r.created_at)}] ${who(r)}: ${String(r.content).replace(/\s+/g, ' ').slice(0, 600)}`).join('\n');
    // What Travis turned down is settled, never something left undone to bring back up (reflex.js refusals; the payday
    // event, 2026-12-17: a thought "it never made it onto the calendar" led to it being tried again unasked).
    const settled = settledNote();
    const user = `${settled ? `${settled}\n\n` : ''}Topics you were already tracking:\n${known.length ? known.map((t) => `- ${t.name} [${t.status}]: ${t.where}`).join('\n') : '(none yet)'}\n\nWhat you already thought of before (don't repeat):\n${before.length ? before.map((t) => `- (${t.kind}) ${t.text}`).join('\n') : '(nothing yet)'}\n\nThe conversation, oldest first (the newest line was ${Math.round(sinceLast / 60_000)} min ago):\n${lines}`;
    const text = await subscriptions.ask([{ role: 'system', content: SYSTEM }, { role: 'user', content: user }], { effort: 'medium', what: 'background thinking' });
    const j = parse(text);
    const now = new Date().toISOString();
    // Topics: the new list, keeping when each was first seen.
    const firstSeen = new Map(known.map((t) => [t.name.toLowerCase(), t.since]));
    const merged = (Array.isArray(j.topics) ? j.topics : []).filter((t) => t?.name).slice(0, 40).map((t) => ({
      name: String(t.name).trim().slice(0, 80), status: String(t.status ?? 'open').trim(), where: String(t.where ?? '').trim().slice(0, 600),
      since: firstSeen.get(String(t.name).trim().toLowerCase()) ?? now, updated: now,
    }));
    // Topics the assistant was tracking that this pass left out are kept (the window moved past them), marked as not seen lately.
    for (const t of known) if (!merged.some((m) => m.name.toLowerCase() === t.name.toLowerCase())) merged.push({ ...t, status: t.status === 'open' || t.status === 'in progress' ? `${t.status} (not mentioned lately)` : t.status });
    writeFileSync(TOPICS, JSON.stringify(merged.slice(0, 60), null, 1));
    const thoughts = (Array.isArray(j.thoughts) ? j.thoughts : []).filter((t) => t?.text).slice(0, 4);
    for (const t of thoughts) appendFileSync(THOUGHTS, `${JSON.stringify({ at: now, kind: String(t.kind ?? 'thought'), topic: String(t.topic ?? ''), text: String(t.text).trim() })}\n`);
    let bring = String(j.bring_up ?? '').trim();
    if (bring && touchesRefusal(bring)) { log('thinking', { message: 'dropped a thought to bring up: the owner said no to that', text: bring.slice(0, 200) }); bring = ''; }
    if (bring) state.pending = { at: now, text: bring };
    state.lastAt = Date.now();
    state.lastLine = last.created_at;
    saveState();
    log('thinking', { message: `thought in the quiet in ${Math.round((Date.now() - started) / 1000)} s`, topics: merged.length, thoughts: thoughts.length, bringUp: bring || null, lines: rows.length });
    return { topics: merged, thoughts, bring };
  } catch (err) {
    state.lastAt = Date.now(); // a failed pass waits the gap before the next, so a broken engine isn't hammered
    saveState();
    log('error', { where: 'thinking', message: err.message });
    return `couldn't think it through: ${err.message}`;
  } finally { busy = false; }
}

function parse(text) {
  const t = String(text ?? '').replace(/```(?:json)?/gi, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('no JSON in the answer');
  return JSON.parse(t.slice(a, b + 1));
}

// ---- Into the reply ----
// What the assistant has been chewing over, for their next reply to Travis (brain.js adds it to how they are inside). Empty when nothing.
export function head() {
  const p = state.pending;
  if (!p || Date.now() - Date.parse(p.at) > BRING_UP_FOR_MS) return '';
  if (touchesRefusal(p.text)) { state.pending = null; saveState(); return ''; } // turned down since it was thought
  return `Something you worked out while it was quiet (${Math.round((Date.now() - Date.parse(p.at)) / 60_000)} min ago), thinking over the conversation: "${p.text}"\nBring it up only if it fits what ${OWNER} just said or there's a natural moment, briefly and in your own words; never force it. If it doesn't fit now, leave it.`;
}
// The assistant replied to Travis with it on their mind: it's spent either way (brought up or judged not to fit).
export function delivered() {
  if (!state.pending) return;
  state.pending = null;
  saveState();
}

// ---- The tool ----
export async function thinkingTool(a = {}) {
  const action = a.action ?? 'show';
  if (action === 'off') { state.off = true; state.pending = null; saveState(); return 'Background thinking is off. Nothing more is thought over or brought up until it is turned back on.'; }
  if (action === 'on') { state.off = false; saveState(); return 'Background thinking is on again: in quiet stretches I think the conversation over.'; }
  if (action === 'now') {
    const r = await think({ forced: true });
    if (typeof r === 'string') return r;
    return `Thought it over now.\nTopics:\n${r.topics.slice(0, 15).map((t) => `- ${t.name} [${t.status}]: ${t.where}`).join('\n') || '(none)'}\nNew thoughts:\n${r.thoughts.map((t) => `- (${t.kind}) ${t.text}`).join('\n') || '(none)'}${r.bring ? `\nWorth telling ${OWNER}: ${r.bring}` : ''}`;
  }
  const t = topics();
  const th = recentThoughts(10);
  return `Background thinking is ${state.off ? 'OFF' : 'on'}${state.lastAt ? `; last pass ${Math.round((Date.now() - state.lastAt) / 60_000)} min ago` : ''}. Engines: ${subscriptions.status()}.\nTopics tracked (${t.length}):\n${t.slice(0, 20).map((x) => `- ${x.name} [${x.status}]: ${x.where}`).join('\n') || '(none yet)'}\nRecent thoughts:\n${th.map((x) => `- ${clock(x.at)} (${x.kind}${x.topic ? `, ${x.topic}` : ''}) ${x.text}`).join('\n') || '(none yet)'}${state.pending ? `\nOn my mind to bring up: ${state.pending.text}` : ''}`;
}

// ---- As data, for the window (Mind / Thinking) ----
export function thinkingData() {
  return {
    off: Boolean(state.off), busy, lastAt: state.lastAt || null, pending: state.pending && Date.now() - Date.parse(state.pending.at) <= BRING_UP_FOR_MS ? state.pending : null,
    topics: topics(), thoughts: recentThoughts(60).reverse(), engines: subscriptions.status(),
    rules: { quietMin: QUIET_MS / 60_000, newLines: NEW_LINES, gapMin: MIN_GAP_MS / 60_000 },
  };
}

// ---- The watch ----
let timer = null;
export function start() {
  if (timer) return;
  timer = setInterval(() => { think().catch((err) => log('error', { where: 'thinking', message: err.message })); }, CHECK_MS);
  timer.unref?.();
  log('thinking', { message: `background thinking ${state.off ? 'is off' : 'started'} (after ${QUIET_MS / 60_000} min of quiet, ${NEW_LINES}+ new lines, at most every ${MIN_GAP_MS / 60_000} min)` });
}
