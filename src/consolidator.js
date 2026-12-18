import * as db from './memory-db.js';
import { ask as complete } from './subscriptions.js'; // Travis's subscriptions, not OpenRouter (2026-12-16)
import { embed, EMBED_MODEL } from './recall.js';
import { log } from './log.js';
import * as mind from './mind.js';
import { OWNER, NAME, NAME_RE } from './config.js';

// The Framework's consolidator (C:\Bots\Framework\src\agent\memory_consolidator.py) for Jarvis's memory, in the
// background every 8-18 minutes and never on the reply path. Each pass:
//   importance  lines older than 5 minutes get a 0-1 score (DeepSeek on OpenRouter), 20 at a time
//   facts       conversations finished more than a day ago, with 4+ lines: up to 8 lasting facts drawn out, each into
//               the profile of the person it is about (confidence 0.7, they decay unless used); a fact already known
//               is reinforced instead
//   decay       facts not used for a day lose confidence on a 30-day half-life; under 0.25 they're removed
//   embeddings  lines without one get their meaning stored (bge-m3 on Ollama), for search by meaning
// Its numbers are the Framework's, except where Jarvis's room (every line anyone says) needs more per pass.

const CFG = {
  sleepMin: 8 * 60_000, sleepMax: 18 * 60_000, firstAfter: 60_000,
  importanceBatch: 20, importanceCallsPerPass: 5, importanceMinAgeMinutes: 5,
  consolidateAfterDays: 1, minSessionLines: 4, maxSessionLines: 60, maxFacts: 8, // 8 across everyone (5 when it was Travis alone)
  embedPerPass: 300, embedBatch: 32,
};

const IMPORTANCE = `You rate the long-term importance of conversation lines for an assistant's memory. The assistant is ${NAME}; the person they work for is ${OWNER}. Lines from other people in the room are rated the same way.

Each line gets a score 0.0-1.0:
- 0.0-0.2: noise (greetings, acknowledgements, "ok", "thanks")
- 0.3-0.5: ordinary banter, small clarifications, passing state
- 0.6-0.8: meaningful: lasting information about ${OWNER}, decisions made, plans, problems being worked through
- 0.9-1.0: pivotal: names, identity, big decisions, irreversible commitments

Return strictly a JSON object mapping each line's id to its score: {"id-1": 0.4, "id-2": 0.85}
No prose, no fences. If you can't rate one, leave it out.`;

// Each fact is filed under the person it is about (memory-db.js profiles). Until 2026-12-16 this asked for facts about
// Travis only, and it gave them the room's stories: ultrahal's prison years and Michael Lynn's avatar preference.
const EXTRACT = `You are a quiet observer that draws lasting facts about the people in a conversation transcript. ${OWNER} owns the assistant ${NAME}; other people talk in the same Discord calls and channels. Every line starts with the name of the person who said it. Lines from ${NAME.toUpperCase()} are the assistant, NOTE lines are reports and updates: no facts about either.

Every fact belongs to exactly one person: the one it is about. Each person has their own profile, and a fact filed under the wrong person is the worst mistake you can make here. So:
- Look at who said each line. When someone talks about their own life, work, past or likes, the fact is theirs, never ${OWNER}'s, however much ${OWNER} is talking that day.
- "I", "me", "my" in a line mean the speaker of that line.
- Something one person says about another person who is a speaker here may be taken for that other person only when it is said plainly.
- If you can't tell for sure whose fact it is, leave it out. A missing fact costs nothing.
- The person must be one of the speakers named in the transcript, spelled exactly as the line labels it.

Find facts likely to stay TRUE beyond this conversation:
- background (where they live, identity, life context)
- work (what they do, projects they're building, skills, tools, their setup)
- preferences (likes, dislikes, how they want things done)
- personal (relationships, family, hobbies, values)
- other (anything else lasting that doesn't fit above)

Skip:
- One-off requests or passing state ("wants lunch", "tired tonight")
- Anything not grounded in something said in the transcript

Output strictly a JSON array. Each element is {"person": "...", "category": "...", "fact": "..."}.
- "fact" is one concrete statement in the third person about that person (e.g. "Trains Pythia models on an RX 9070 XT").
- At most {max} facts in all. If nothing lasting is there, output exactly: []
- No code fences, no commentary.`;

const json = (raw, open, close) => {
  const t = String(raw ?? '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  const i = t.indexOf(open), j = t.lastIndexOf(close);
  if (i < 0 || j <= i) return null;
  try { return JSON.parse(t.slice(i, j + 1)); } catch { return null; }
};

async function importancePass() {
  let scored = 0;
  for (let call = 0; call < CFG.importanceCallsPerPass; call++) {
    const lines = db.episodic.unscored(CFG.importanceBatch, CFG.importanceMinAgeMinutes);
    if (!lines.length) break;
    const prompt = `Rate each of these lines. Return a JSON object id -> score.\n\n${lines.map((l) => `${l.id} | ${l.role === 'room' ? l.who : l.role === 'user' ? (l.who || OWNER) : NAME}: ${l.content.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')}`;
    const scores = json(await complete([{ role: 'system', content: IMPORTANCE }, { role: 'user', content: prompt }], { maxTokens: 1500 }), '{', '}') ?? {};
    const valid = Object.fromEntries(Object.entries(scores).filter(([id, s]) => lines.some((l) => l.id === id) && Number.isFinite(Number(s))).map(([id, s]) => [id, Number(s)]));
    db.episodic.setImportance(valid);
    // Lines it didn't rate are marked scored at the default 0.5, so the same ones aren't sent again and again.
    db.episodic.markScored(lines.filter((l) => !(l.id in valid)).map((l) => l.id));
    scored += Object.keys(valid).length;
  }
  return scored;
}

async function factsPass() {
  const since = db.working.get('_facts_until') ?? '1970-01-01T00:00:00.000Z';
  const until = new Date(Date.now() - CFG.consolidateAfterDays * 86400_000).toISOString();
  const settled = db.episodic.settledSessions(since, until, CFG.minSessionLines);
  let added = 0, reinforced = 0;
  for (const s of settled) {
    const r = await factsFromSession(s.session_id);
    added += r.added; reinforced += r.reinforced;
    db.working.set('_facts_until', s.last);
  }
  mind.learned(added); // new facts are things the assistant learned (their pressure: growth, reflection)
  return { sessions: settled.length, added, reinforced };
}

// One conversation's facts, each into the profile of the person it is about (scripts/check-profiles.mjs runs this).
export async function factsFromSession(sessionId) {
  let added = 0, reinforced = 0;
  const kept = [], dropped = [];
  {
    const lines = db.episodic.bySession(sessionId, CFG.maxSessionLines);
    let transcript = '', used = 0;
    const speakers = new Map(); // lower-case name -> the name as labelled
    for (const l of lines) {
      // Every line under the person who said it (a guest's text line is theirs too, guests.js); Jarvis and the notes
      // posted under the assistant's name are nobody's.
      const person = l.role === 'assistant' ? null : l.role === 'user' ? db.personOf(l.who || db.OWNER) : db.personOf(l.who);
      const label = person ?? (l.role === 'assistant' || new RegExp(`^${NAME_RE}$`, 'i').test(String(l.who ?? '').trim()) ? NAME.toUpperCase() : 'NOTE');
      const t = `${label}: ${l.content.replace(/\s+/g, ' ').trim()}`;
      if (used + t.length > 8000) break;
      if (person) speakers.set(person.toLowerCase(), person);
      transcript += `${t}\n`; used += t.length + 1;
    }
    const names = [...speakers.values()];
    // The model now and then sends back nothing (seen 2026-12-16): asked again, up to 3 times, before the conversation
    // is passed over (audited), so one empty answer doesn't lose its facts for good.
    const ask = [{ role: 'system', content: EXTRACT.replace('{max}', CFG.maxFacts) }, { role: 'user', content: `Speakers: ${names.join(', ') || '(none)'}\n\nConversation transcript:\n\n${transcript}\nDraw out at most ${CFG.maxFacts} lasting facts, each filed under the person it is about. JSON only.` }];
    let facts = null;
    for (let tries = 0; tries < 3 && !Array.isArray(facts); tries++) facts = json(await complete(ask, { maxTokens: 1200 }), '[', ']');
    if (!Array.isArray(facts)) { db.audit('facts_failed', 'sessions', sessionId, { reason: 'no JSON array in 3 answers' }); facts = []; }
    for (const f of facts.slice(0, CFG.maxFacts)) {
      const fact = String(f?.fact ?? '').trim();
      // Only a speaker of this conversation gets a fact; one with no person, or a name nobody here has, is dropped.
      const person = speakers.get(String(f?.person ?? '').trim().toLowerCase());
      if (!fact || !person) { if (fact) { dropped.push({ person: f?.person ?? null, fact }); db.audit('fact_dropped', 'profile_facts', null, { person: f?.person ?? null, fact }); } continue; }
      const cat = db.PROFILE.categories.includes(f.category) ? f.category : 'other';
      const key = db.factKey(cat, fact, person);
      if (db.profile.get(key)) { db.profile.reinforce([key]); reinforced++; }
      else { db.profile.set(key, fact, { category: cat, source: 'extracted', person }); added++; }
      kept.push({ person, category: cat, fact });
    }
    db.audit('consolidate', 'sessions', sessionId, { lines: lines.length, facts: facts.length });
  }
  return { added, reinforced, kept, dropped };
}

async function embedPass() {
  let done = 0;
  while (done < CFG.embedPerPass) {
    const lines = db.episodic.unembedded(CFG.embedBatch).filter((l) => l.content.trim());
    if (!lines.length) break;
    const vectors = await embed(lines.map((l) => l.content.slice(0, 4000)));
    lines.forEach((l, i) => db.embeddings.add(l.id, vectors[i], EMBED_MODEL));
    done += lines.length;
  }
  return done;
}

let running = false;
export async function pass() {
  if (running) return null;
  running = true;
  const started = Date.now();
  const stats = {};
  // Each part on its own: one failing (OpenRouter or Ollama down) doesn't stop the others.
  for (const [name, fn] of [['importance', importancePass], ['facts', factsPass], ['decay', async () => db.profile.decay()], ['embeddings', embedPass]]) {
    try { stats[name] = await fn(); }
    catch (err) { stats[name] = `failed: ${err.message}`; log('error', { where: `memory ${name}`, message: err.message }); }
  }
  running = false;
  log('memory', { message: `consolidator pass in ${((Date.now() - started) / 1000).toFixed(1)}s: ${JSON.stringify(stats)}` });
  return stats;
}

export function start() {
  const next = (ms) => setTimeout(async () => { await pass(); next(CFG.sleepMin + Math.random() * (CFG.sleepMax - CFG.sleepMin)); }, ms).unref?.();
  next(CFG.firstAfter);
}
