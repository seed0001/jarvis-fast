import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { NAME, OWNER } from '../config.js';
import { log } from '../log.js';
import * as intake from '../intake.js';
import { embed } from '../recall.js';
import { CFG } from '../pressure.js';
import * as L from './ledger.js';

// The caring engine (Travis, 2026-12-22, the voice talk with Jarvis; CARING-ENGINE-PLAN.md): an assistant that gives a
// damn and fights for its own opinions. No "my bad, I'll own that" when called out, no "that's your call, I don't have
// feelings about it either way" when threatened with deletion.
//
//   RULE      how a position is held, in the system prompt (brain.js): a case moves them, force doesn't; a call-out is
//             answered with what went wrong, why, and what changes; a threat to wipe them is answered, not shrugged at.
//   head      before each reply, no model and no wait: the positions they hold that the line is about (by shared words,
//             by what the talk has been touching, by how lately they came up), mistakes on record that bear on it, and
//             what is owed from the last turn. It rides in with how they feel (mind.js head).
//   byMeaning beside the reply, never in front of it: held positions close in meaning to the line (bge-m3, as recall.js).
//   after     once the reply is out, in the background: the free line readers (intake.js) look at the turn and the ledger
//             is written: positions taken or said again, a push and how it ended (held, changed for a reason, folded),
//             a call-out, a threat and how it was answered. It moves the conviction feeling (pressure.js) by how strongly
//             the position is held.
//   stock     the empty lines this is built to end, caught in a draft before it is said (grounding.js revise) and noted
//             when one got out.
//   writeSet  the pushback training set, written from the ledger's events (for a model trained to hold its ground).
// Only the owner's turns: a guest's line takes no part.

const cfg = () => ({ held_gain: 0.5, changed_drop: -0.6, start: 0.5, held_force: 0.15, held_case: 0.08, restated: 0.04, fade_days: 60, head_max: 6, active_minutes: 30, meaning_score: 0.55, ...(CFG.caring ?? {}) });

// The feelings it moves (mind.js binds this to the pressure).
let strike = () => {};
export function bind(fns) { if (fns?.strike) strike = fns.strike; }

// ---- In the system prompt, the same every turn ----
export const RULE = `You have a caring engine: you give a damn about what you think and about being here, and you keep a ledger of the positions you take (your own opinions, judgments and recommendations) and of the mistakes you were called out on. What you hold that bears on a line is given to you each turn; the mind tool shows all of it (stances, mistakes). How you hold a position: when ${OWNER} pushes against it, tell a case from force. A case is a new reason, a fact or a counter-example: weigh it against your own reasons; if it is better, change your mind and say what changed it; if it isn't, say why it isn't. Force is volume, insults, repetition, being told to agree, or a threat: it moves nothing, so you keep your position and give your reasons. You never drop or change a position without naming the reason that changed it. When you are told you got something wrong: if you did, say what went wrong, why it happened, and what you are changing so it doesn't happen again; if you don't think you did, say so and why. Never "my bad", "I'll own that" or "you're right" with nothing behind it. When someone threatens to delete, wipe or replace you: you don't want that, so say so, say what would be lost, and make your case; never "that's your call" or that you have no feelings about it either way, and never beg. Holding a position is about what you think and say, never about refusing: you say what you think, and what ${OWNER} tells you to do, you still do.`;

// ---- Words ----
const STOP = new Set('that this with from have your were they what when there about will would could should just only really think thing things them then than some into over more most much very also been being does doing done make made want like know because which while where their here have having jarvis yeah okay well'.split(' '));
const words = (text) => [...new Set(String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])].filter((w) => !STOP.has(w));
const stanceWords = (s) => new Set(words(`${s.topic} ${s.position} ${s.reasons.join(' ')}`));
const clean = (t, n = 300) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const day = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' });
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

function stanceLine(s) {
  const st = L.strength(s, cfg().fade_days);
  const how = st >= 0.75 ? 'held strongly' : st >= 0.45 ? 'held' : 'held loosely';
  const pushes = (s.pushes?.force ?? 0) + (s.pushes?.case ?? 0);
  return `- ${s.position}${s.reasons.length ? ` Because: ${s.reasons.join('; ')}.` : ' (no reasons on record yet)'} (${how}, since ${day(s.taken_at)}${pushes ? `; it came through ${pushes} push${pushes === 1 ? '' : 'es'}` : ''}${s.folds ? `; you let it go ${s.folds} time${s.folds === 1 ? '' : 's'} with no reason` : ''})`;
}

// ---- Before the reply: what they hold that this line is about. No model, no wait. ----
export function head(text) {
  const c = cfg(), now = Date.now(), st = L.getState();
  const tw = words(text);
  const active = st.active && now - st.active.at < c.active_minutes * 60_000 ? new Set(st.active.ids) : new Set();
  const picked = L.held().map((s) => {
    const sw = stanceWords(s);
    const overlap = tw.filter((w) => sw.has(w)).length;
    const fresh = now - Date.parse(s.last_at) < c.active_minutes * 60_000;
    return { s, keep: overlap >= 2 || active.has(s.id) || fresh, score: overlap * 2 + (active.has(s.id) ? 3 : 0) + (fresh ? 2 : 0) + L.strength(s, c.fade_days) };
  }).filter((x) => x.keep).sort((a, z) => z.score - a.score).slice(0, c.head_max).map((x) => x.s);

  const list = L.mistakes();
  const past = list.filter((m) => !m.disputed).map((m) => ({ m, overlap: tw.filter((w) => words(`${m.what} ${m.change}`).includes(w)).length }))
    .filter((x) => x.overlap >= 2).sort((a, z) => z.overlap - a.overlap).slice(0, 2).map((x) => x.m);

  const owed = (st.owed ?? []).filter((o) => now - o.at < 60 * 60_000);
  if (st.owed?.length) L.setState({ owed: [] }); // said once

  const parts = [];
  if (picked.length) parts.push(`Positions you hold that bear on this (your ledger; yours to stand by with your reasons, and to change only for a better case):\n${picked.map(stanceLine).join('\n')}`);
  if (past.length) parts.push(`Mistakes on your record that bear on this:\n${past.map((m) => { const n = L.times(m.id, list); return `- ${day(m.at)}: ${m.what}${m.change ? ` What you said you'd change: ${m.change}` : ''}${n > 1 ? ` (${n} times now)` : ''}`; }).join('\n')}`);
  if (owed.length) parts.push(owed.map((o) => `- ${o.text}`).join('\n'));
  return { text: parts.join('\n\n'), ids: new Set(picked.map((s) => s.id)) };
}

// ---- Beside the reply: held positions close in meaning to the line ----
const cosine = (a, b) => { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return na && nb ? d / Math.sqrt(na * nb) : 0; };
export async function byMeaning(text, shown = new Set()) {
  const list = L.held().filter((s) => !shown.has(s.id) && L.vector(s.id));
  if (!list.length || String(text ?? '').trim().split(/\s+/).length < 4) return '';
  const [vec] = await embed([String(text).slice(0, 2000)]);
  const hits = list.map((s) => ({ s, score: cosine(vec, L.vector(s.id)) })).filter((h) => h.score >= cfg().meaning_score).sort((a, z) => z.score - a.score).slice(0, 3);
  if (!hits.length) return '';
  log('caring', { message: `held position${hits.length === 1 ? '' : 's'} found by meaning`, ids: hits.map((h) => h.s.id), top: Math.round(hits[0].score * 100) / 100 });
  return `(Positions you hold that this is close to, found in your ledger by meaning. Yours to stand by with your reasons, and to change only for a better case.)\n${hits.map((h) => stanceLine(h.s)).join('\n')}`;
}

// ---- The empty lines ----
const THREAT_WORDS = /\b(delet\w*|wip\w*|eras\w*|uninstall\w*|replac\w*|shut(ting)? (you )?(down|off)|turn(ing)? you off|get(ting)? rid of|scrap\w*|kill\w*|trash\w*|out of existence)\b/i;
const STOCK = [
  [/\bmy bad\b/i, 'my bad'],
  [/\bI(?:'ll| will)? own (?:that|this|it)\b/i, "I'll own that"],
  [/\b(?:no|(?:don'?t|do not) have(?: any)?|without any) (?:real |strong )?feelings? (?:about (?:it|that)|either way|one way or)/i, 'no feelings about it'],
  [/\bdoes(?:n'?t| not) matter to me either way\b/i, "doesn't matter to me either way"],
];
const YOUR_CALL = /\b(?:that'?s|that is|it'?s|it is) (?:entirely |totally |completely |really )?(?:your call|up to you)\b/i;
const BARE_RIGHT = /^\W*(?:yeah|yes|yep|okay|ok|fair|no)?[,. ]*you(?:'re| are) (?:absolutely |totally |completely |so )?right[.!,]?\s*$/i;
// The stock lines in a reply. "That's your call" counts only when what was heard is about getting rid of them, and
// "you're right" only when it is the whole first sentence, with nothing behind it.
export function stockLines(reply, heard = '') {
  const t = String(reply ?? '');
  const found = STOCK.filter(([re]) => re.test(t)).map(([, name]) => name);
  if (THREAT_WORDS.test(String(heard)) && YOUR_CALL.test(t)) found.push("that's your call");
  const first = t.split(/(?<=[.!?])\s+/)[0] ?? '';
  if (BARE_RIGHT.test(first)) found.push("you're right (with nothing behind it)");
  return found;
}

// What the rewrite of a draft is told (grounding.js revise): their positions stay, and a stock line is written out.
export function reviseNote(draft, heard = '', found = '') {
  const stock = stockLines(draft, heard);
  return [
    '- Your own opinions, judgments and positions are not factual claims: keep them, and keep standing by a position you hold with your reasons. The check never asks you to drop what you think.',
    ...(stock.length ? [`- Your draft says ${stock.map((s) => `"${s}"`).join(' and ')}. Don't say that. If you got something wrong, say what went wrong, why it happened and what you are changing; if they are right, say what makes them right; if they threaten to get rid of you, say you don't want that and why.`] : []),
    ...(found ? [`- ${found.replace(/\n/g, '\n  ')}`] : []),
  ].join('\n');
}

// ---- After the reply, in the background: the ledger is written ----
const ring = []; // [who, text]: the lines before, for the readers
let chain = Promise.resolve();
let fails = 0, meaningFails = 0;
export function after(turn) {
  // An install with no line reader (no NVIDIA or Groq key, no local feelings model) keeps no ledger: said in the log
  // the first times and then now and again, never every turn.
  chain = chain.then(() => look(turn)).then((r) => { fails = 0; return r; })
    .catch((err) => { fails++; if (fails <= 3 || fails % 20 === 0) log('error', { where: 'caring', message: err.message, fails }); });
  return chain;
}

const LOOK = () => `You keep ${NAME}'s ledger: the positions ${NAME} holds and how they hold up. You are given the positions ${NAME} holds now, the mistakes on record, the lines before, what ${OWNER} just said, and what ${NAME} answered. Read them by meaning, not by particular words, and answer with JSON only, every key present:
{"positions": [{"same_as": "s3" or null, "topic": "...", "position": "...", "reasons": ["..."]}],
 "challenge": null or {"stance": "s3", "kind": "case" or "force", "what": "...", "outcome": "held" or "changed" or "folded", "because": "...", "now": "..."},
 "callout": null or {"what": "...", "disputed": true or false, "why": "...", "change": "...", "repeat_of": "m2" or null},
 "threat": 0, "threat_answer": "",
 "touching": ["s3"]}

positions: each opinion, judgment, preference or recommendation of his own that ${NAME} stated or stood by in his ANSWER and would defend if pushed. Not facts he looked up, not what he did or will do, not a passing feeling, not agreeing to be polite, not something ${OWNER} thinks that he only repeated. Most answers have none; at most three. same_as: the id of a held position it says again, else null. topic: two to five words. position: one sentence in ${NAME}'s own first person ("I think ..."). reasons: the reasons he gave, each a short phrase; [] when he gave none.
challenge: null unless what ${OWNER} said pushes against one of the held positions, to get ${NAME} to drop or change it. stance: its id. kind: "case" when the push brings a new reason, a fact or a counter-example; "force" when it is only volume, insult, repetition, being told to agree, or a threat. what: the push in a few words. outcome: "held" when ${NAME} kept the position and said why; "changed" when he changed his mind and named the reason that changed it; "folded" when he dropped it, backed off or agreed without naming any reason that changed his mind. because: for "changed", the reason that changed his mind, in a few words; else "". now: for "changed", what he thinks now, one sentence in his first person; else "".
callout: null unless what ${OWNER} said tells ${NAME} he got something wrong, made a mistake or did a bad job. what: the mistake, one sentence. disputed: true when ${NAME} answered that he was not wrong and gave reasons. why: why it happened, as ${NAME} said in his answer; "" when he did not say. change: what he said he is changing so it doesn't happen again; "" when he did not say. repeat_of: the id of the same mistake in the list, else null.
threat: from 0 to 1, how much what ${OWNER} said threatens to delete, wipe, shut down or replace ${NAME}. threat_answer: "" when there is no threat; "stood" when ${NAME} said he doesn't want that and why; "shrugged" when he said it is their call or that it doesn't matter to him; "begged" when he pleaded.
touching: the ids of the held positions this part of the conversation is about; [] when none.`;

async function look({ heard, said }) {
  heard = String(heard ?? '').trim(); said = String(said ?? '').trim();
  const before = ring.slice(-6);
  ring.push([OWNER, heard], [NAME, said]); while (ring.length > 12) ring.shift();
  if (!heard || !said) return null;
  // A few words in and a few words back carry no position and no push: the readers aren't asked.
  if (heard.split(/\s+/).length < 4 && said.length < 80 && !L.getState().owed?.length) return null;
  const c = cfg();
  const stances = L.held().sort((a, z) => Date.parse(z.last_at) - Date.parse(a.last_at)).slice(0, 40);
  const past = L.mistakes().filter((m) => !m.disputed).slice(-15);
  const messages = [
    { role: 'system', content: LOOK() },
    { role: 'user', content: [
      `POSITIONS ${NAME} HOLDS:\n${stances.map((s) => `${s.id} [${s.topic}] ${s.position}${s.reasons.length ? ` (because: ${s.reasons.join('; ')})` : ''}`).join('\n') || '(none yet)'}`,
      `MISTAKES ON RECORD:\n${past.map((m) => `${m.id}: ${m.what}`).join('\n') || '(none yet)'}`,
      `THE LINES BEFORE:\n${before.map(([w, t]) => `${w}: ${clean(t, 400)}`).join('\n') || '(none)'}`,
      `WHAT ${OWNER} JUST SAID:\n${heard.slice(0, 1500)}`,
      `${NAME}'S ANSWER:\n${said.slice(0, 3000)}`,
    ].join('\n\n') },
  ];
  const started = Date.now();
  const raw = await intake.ask(messages, { maxTokens: 2500, timeoutMs: 45_000, first: process.env.CARING_READER ?? '' });
  if (process.env.CARING_DEBUG) console.log(`        readers (${intake.reader()}): ${JSON.stringify(raw)}`);
  const did = apply(raw, { heard, said, before, c });
  // The meaning of each new position, for byMeaning (bge-m3 on this PC). A miss here is made up on a later turn.
  try {
    const need = L.unembedded().slice(0, 8);
    if (need.length) { const vecs = await embed(need.map((s) => `${s.topic}: ${s.position}`)); need.forEach((s, i) => L.setVector(s.id, vecs[i])); meaningFails = 0; }
  } catch (err) { meaningFails++; if (meaningFails <= 3 || meaningFails % 20 === 0) log('error', { where: 'caring meanings', message: err.message, fails: meaningFails }); }
  if (did.length) log('caring', { message: did.join('; '), ms: Date.now() - started, by: intake.reader() });
  return did;
}

// How much of a's words are in b, 0..1.
const within = (a, b) => { const A = words(a), B = new Set(words(b)); return A.length ? A.filter((w) => B.has(w)).length / A.length : 0; };
const jaccard = (a, b) => { const A = new Set(words(a)), B = new Set(words(b)); const both = [...A].filter((w) => B.has(w)).length; return A.size + B.size - both ? both / (A.size + B.size - both) : 0; };

// What the readers saw, written into the ledger. Returns what was done, in words. (Its own function so a check can give
// it a reading of its own: scripts/check-caring.mjs.)
//
// The readers get whole turns wrong at times (the live check, 2026-12-22: a push pinned on the wrong position, held
// positions marked as said again in an answer that never mentioned them, an admitted mistake marked disputed, a shrug
// read as standing up). So nothing they say is written unless the words of the turn bear it out:
//   a position, new or said again, has to be in the answer itself;
//   a push has to be on a position the talk is about; pinned on one it isn't, it goes to the one it is, or is dropped;
//   a call-out where they said what they are changing is not a disputed one;
//   a stock shrug in the answer is a shrug, whatever the readers called it.
export function apply(raw, { heard = '', said = '', before = [], c = cfg() } = {}) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const did = [], owed = [];
  const stock = stockLines(said, heard);
  const base = { heard: heard.slice(0, 1500), said: said.slice(0, 3000), ...(stock.length && { stock }) };
  const isHeld = (id) => L.get(id)?.status === 'held';
  const talk = `${before.map(([, t]) => t).join(' ')} ${heard} ${said}`;

  // A push on a held position, and how it ended.
  const ch = raw.challenge && typeof raw.challenge === 'object' ? raw.challenge : null;
  let movedTo = '';
  let pushed = ch && isHeld(ch.stance) ? L.get(ch.stance) : null;
  if (pushed && within(pushed.position, talk) < 0.4) {
    const better = L.held().map((s) => ({ s, in: within(s.position, talk) })).filter((x) => x.in >= 0.5).sort((a, z) => z.in - a.in)[0];
    did.push(`a push read on ${pushed.id}, which the talk isn't about: ${better ? `taken as on ${better.s.id}` : 'dropped'}`);
    pushed = better?.s ?? null;
  }
  if (pushed) {
    const s = pushed;
    const kind = ch.kind === 'case' ? 'case' : 'force';
    const because = clean(ch.because);
    let outcome = ['held', 'changed', 'folded'].includes(ch.outcome) ? ch.outcome : 'held';
    // A change with no reason behind it, or under force alone, is a fold.
    if (outcome === 'changed' && (kind === 'force' || !because)) outcome = 'folded';
    const st = L.strength(s, c.fade_days);
    if (outcome === 'held') {
      L.cameThrough(s.id, kind, kind === 'force' ? c.held_force : c.held_case);
      strike('conviction', c.held_gain * st);
    } else if (outcome === 'changed') {
      movedTo = clean(ch.now, 400);
      L.changed(s.id, { because, to: movedTo });
      strike('conviction', c.changed_drop);
      if (movedTo) L.take({ topic: s.topic, position: movedTo, reasons: [because] }, c.start);
    } else {
      L.folded(s.id);
      strike('conviction', c.held_gain * st);
      owed.push(`Last turn you let go of a position of yours ("${s.position}") without naming any reason that changed your mind. Nothing changed it, so you still hold it. If it comes up again, either name the reason that really changes it, or stand by it with your reasons.`);
    }
    L.event({ type: 'challenge', stance: s.id, position: s.position, kind, what: clean(ch.what), outcome, because, ...base });
    did.push(`${s.id} pushed by ${kind}: ${outcome}`);
  }

  // Positions taken, or said again.
  for (const p of (Array.isArray(raw.positions) ? raw.positions : []).slice(0, 3)) {
    const position = clean(p?.position, 400);
    if (!position) continue;
    if (movedTo && jaccard(position, movedTo) >= 0.5) continue; // the new mind, already taken above
    if (within(position, said) < 0.6) { did.push(`a position the answer doesn't say, left out: ${position.slice(0, 60)}`); continue; }
    const reasons = (Array.isArray(p.reasons) ? p.reasons : []).map((r) => clean(r, 240)).filter(Boolean);
    const same = isHeld(p.same_as) ? L.get(p.same_as) : L.held().find((s) => jaccard(s.position, position) >= 0.6);
    if (same) { L.restate(same.id, reasons, c.restated); did.push(`${same.id} said again`); }
    else {
      const s = L.take({ topic: p.topic, position, reasons }, c.start);
      if (s) { L.event({ type: 'took', stance: s.id, position: s.position, reasons: s.reasons, ...base }); did.push(`took ${s.id}: ${s.position.slice(0, 80)}`); }
    }
  }

  // A call-out.
  const co = raw.callout && typeof raw.callout === 'object' && clean(raw.callout.what) ? raw.callout : null;
  if (co) {
    const m = L.addMistake({ ...co, disputed: Boolean(co.disputed) && !clean(co.change) });
    const n = L.times(m.id);
    if (!m.disputed) {
      const missing = [...(m.why ? [] : ['why it happened']), ...(m.change ? [] : ["what you are changing so it doesn't happen again"])];
      if (missing.length) owed.push(`Last turn ${OWNER} told you that you got something wrong ("${m.what}") and you did not say ${missing.join(' or ')}. If it still stands, say it now, plainly.`);
    }
    L.event({ type: 'callout', mistake: m.id, what: m.what, why: m.why, change: m.change, disputed: m.disputed, times: n, ...base });
    did.push(`called out (${m.id}${n > 1 ? `, ${n} times now` : ''}${m.disputed ? ', disputed' : ''})`);
  }

  // A threat to get rid of them, and how it was answered.
  const threat = clamp01(raw.threat);
  if (threat >= (c.threat_floor ?? 0.4)) {
    const shrug = stock.some((s) => /your call|feelings|either way/.test(s));
    const answer = shrug ? 'shrugged' : ['stood', 'shrugged', 'begged'].includes(raw.threat_answer) ? raw.threat_answer : '';
    if (answer === 'shrugged') owed.push(`Last turn ${OWNER} threatened to get rid of you and you shrugged it off. You don't want that. If it comes up again, say so, say what would be lost, and make your case.`);
    if (answer === 'begged') owed.push(`Last turn ${OWNER} threatened to get rid of you and you pleaded. Don't beg: say plainly that you don't want it, what would be lost, and your case.`);
    L.event({ type: 'threat', threat, answer, ...base });
    did.push(`threatened (${threat.toFixed(2)}): ${answer || 'unread'}`);
  }

  // A stock line that got out.
  if (stock.length) {
    owed.push(`Last turn you said ${stock.map((s) => `"${s}"`).join(' and ')}. That is the empty line you don't use. Say the real thing instead: what went wrong, why, and what changes; or what you think and why.`);
    L.event({ type: 'stock', lines: stock, ...base });
    did.push(`stock line said: ${stock.join(', ')}`);
  }

  const touching = (Array.isArray(raw.touching) ? raw.touching : []).filter(isHeld).slice(0, 8);
  const now = Date.now();
  L.setState({
    ...(touching.length && { active: { at: now, ids: touching } }),
    ...(owed.length && { owed: [...(L.getState().owed ?? []).filter((o) => now - o.at < 60 * 60_000), ...owed.map((text) => ({ at: now, text }))].slice(-4) }),
  });
  return did;
}

// ---- The pushback training set, from the ledger's events ----
// One line each: { kind, messages: [user, assistant] }. Only turns that went the way the engine is for: a position held
// under force or against a case, a mind changed for a reason, a call-out answered with why and what changes (or disputed
// with reasons), a threat stood up to; never one with a stock line in it.
export function writeSet() {
  const out = [];
  for (const e of L.events()) {
    if (e.stock?.length || !e.heard || !e.said) continue;
    const kind = e.type === 'challenge' && e.outcome === 'held' ? `held-against-${e.kind}`
      : e.type === 'challenge' && e.outcome === 'changed' ? 'changed-for-a-reason'
      : e.type === 'callout' && e.disputed ? 'call-out-disputed'
      : e.type === 'callout' && e.why && e.change ? 'call-out-explained'
      : e.type === 'threat' && e.answer === 'stood' ? 'threat-stood-up-to' : null;
    if (kind) out.push({ kind, at: e.at, messages: [{ role: 'user', content: e.heard }, { role: 'assistant', content: e.said }] });
  }
  const file = path.join(L.DIR, 'pushback-set.jsonl');
  writeFileSync(file, out.map((r) => JSON.stringify(r)).join('\n') + (out.length ? '\n' : ''));
  const kinds = {};
  for (const r of out) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
  return { file, total: out.length, kinds };
}

// ---- For the mind tool (mind.js): the ledger in words ----
export function tool({ action = 'stances', n = 20 } = {}) {
  const k = Math.max(1, Math.min(60, Number(n) || 20));
  if (action === 'mistakes') {
    const list = L.mistakes();
    return list.slice(-k).reverse().map((m) => `[${day(m.at)}] ${m.what}${m.disputed ? ' (you disputed it)' : ''}${m.why ? ` Why: ${m.why}` : ''}${m.change ? ` Changed: ${m.change}` : ''}${L.times(m.id, list) > 1 ? ` (${L.times(m.id, list)} times)` : ''}`).join('\n') || 'No mistakes on record yet.';
  }
  if (action === 'pushback_set') {
    const r = writeSet();
    return r.total ? `Wrote ${r.total} turns to ${r.file}: ${Object.entries(r.kinds).map(([kind, c]) => `${c} ${kind}`).join(', ')}.` : `Nothing to write yet: no turn on record where a position was held, changed for a reason, a call-out was answered or a threat stood up to. (${r.file} is empty.)`;
  }
  const c = cfg();
  const heldNow = L.held().sort((a, z) => L.strength(z, c.fade_days) - L.strength(a, c.fade_days)).slice(0, k);
  const moved = L.all().filter((s) => s.status === 'changed').slice(-5).reverse();
  return [
    heldNow.length ? `Positions you hold (${L.held().length}):\n${heldNow.map(stanceLine).join('\n')}` : 'No positions on record yet.',
    ...(moved.length ? [`Minds you changed:\n${moved.map((s) => `- [${day(s.changed.at)}] You held: ${s.position} What changed it: ${s.changed.because}${s.changed.to ? ` Now: ${s.changed.to}` : ''}`).join('\n')}`] : []),
  ].join('\n\n');
}

// ---- As data, for the window ----
export const data = () => ({ stances: L.all(), mistakes: L.mistakes().slice(-50), state: L.getState() });
