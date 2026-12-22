import { writeWho } from './slots.js';
import { OWNER } from './config.js';
import { log } from './log.js';
import { episodic } from './memory-db.js';

// The claim check (Travis, 2026-12-17): how much of a reply came from what Jarvis was given, and how much the model
// filled in on its own. After a reply goes out, a second call to the same model splits the reply into its factual
// claims and marks each one against everything that went into the turn (system prompt with memory and pressure, the
// conversation, the recall hits, the tool results): backed by it, contradicting it, or not in it. The footer under
// the reply gives the share. It can't be an exact "% hallucinated": a claim that isn't in the context may still come
// from what the model learned in training (true or false), and the checker is a model too.

const JUDGE = `You check one reply against the context it was written from. Split the REPLY into its atomic factual claims: each separate statement of fact (about the world, the user, the past, what was done, what a tool or file showed, numbers, names, dates). Leave out greetings, questions, offers, opinions, feelings and plans for what the speaker will do next; they aren't claims.

Keep attribution intact. When the reply says what somebody told you, check that they said it. Use quoted statements as evidence of what was said and system instructions as evidence of how the assistant is instructed to behave. Prior assistant replies do not independently prove their own claims.

Mark each claim against the supplied evidence only:
- "supported": the CONTEXT states it or directly implies it.
- "contradicted": the CONTEXT says otherwise.
- "missing": the supplied evidence does not establish it.

Answer with JSON only, no other text: {"claims":[{"claim":"...","verdict":"supported|contradicted|missing"}]}. A reply with no factual claims: {"claims":[]}.`;

function excerpt(text, limit) {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  return text.slice(0, half) + '\n[excerpt omitted]\n' + text.slice(-half);
}

const OMIT = new Set('that this with from have your were they what when there about will please factual sentence asked earlier comparison token while into same just only would something works answer'.split(' '));
const words = (text) => [...new Set(String(text).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])].filter((term) => !OMIT.has(term));

function nearbyEvidence({ system, started, speaker }, request, reply) {
  const terms = words(`${request ?? ''} ${reply}`);
  if (!terms.length) return [];
  const excerpts = (system ?? '').split('\n\n').slice(0, 35)
    .map((line) => ({ line, score: words(line).filter((word) => terms.includes(word)).length }))
    .filter(({ score }) => score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map(({ line }) => `[matching draft instruction] ${excerpt(line, 520)}`);
  if (!speaker || !started) return excerpts;
  const quotes = episodic.words(terms.slice(0, 24), 5, [], 0, { speaker, before: new Date(started).toISOString() });
  return [...excerpts, ...quotes.map((row) =>
    `[earlier statement by ${speaker}, ${row.created_at}] ${excerpt(row.content, 380)}`)];
}

function contextText({ messages = [], actions = [], extras = [], memoryContext = '', request, pendingRoom }, reply) {
  const latest = messages.at(-1);
  const terms = new Set((`${request ?? latest?.content ?? ''} ${reply}`.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])
    .filter((term) => !['that', 'this', 'with', 'from', 'have', 'your', 'were', 'they', 'what', 'when', 'there', 'about', 'will'].includes(term)));
  const rows = messages.slice(1, -1)
    .filter((message) => message.role !== 'system' && typeof message.content === 'string' && message.content)
    .map((message) => `[${message.role}] ${message.content}`);
  const recent = rows.slice(-4);
  const older = rows.slice(0, -4).map((line, index) => {
    const words = new Set(line.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
    return { line, index, score: [...terms].filter((term) => words.has(term)).length };
  }).filter(({ score }) => score >= 2).sort((a, b) => b.score - a.score || b.index - a.index)
    .slice(0, 3).sort((a, b) => a.index - b.index);
  const toolEvidence = actions.map((action) => `[tool ${action.tool} this turn] args: ${excerpt(JSON.stringify(action.args ?? {}), 600)}\nresult: ${excerpt(String(action.result ?? ''), 2200)}`);
  return [
    request && `[request] ${request}`,
    pendingRoom && excerpt(`[recent room] ${pendingRoom}`, 1800),
    request == null && latest?.role === 'user' && excerpt(`[latest message] ${latest.content}`, 1800),
    ...older.map(({ line }) => excerpt(line, 950)),
    ...recent.map((line) => excerpt(line, 950)),
    memoryContext && `[memory supplied to the draft] ${excerpt(memoryContext, 2000)}`,
    ...extras.map((extra) => `[memory found this turn] ${excerpt(extra, 2200)}`),
    toolEvidence.length && excerpt(toolEvidence.join('\n\n'), 7800),
  ].filter(Boolean).join('\n\n');
}

function parse(raw) {
  const s = String(raw);
  const start = s.indexOf('{'), end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const j = JSON.parse(s.slice(start, end + 1));
    return Array.isArray(j.claims) ? j.claims.filter((c) => c && typeof c.claim === 'string') : null;
  } catch { return null; }
}

// { total, supported, contradicted, missing, pct, ms } or null when the check itself failed.
export async function check(grounds, reply) {
  if (!grounds || !String(reply ?? '').trim()) return null;
  const started = Date.now();
  try {
    // The fact-check slot (slots.js): the conversation model, another OpenRouter model, or one of the subscriptions.
    const retrieved = nearbyEvidence(grounds, grounds.request, reply);
    const checkMessages = [
      { role: 'system', content: JUDGE },
      { role: 'user', content: `SELECTED EVIDENCE:\n${contextText(grounds, reply)}${retrieved.length ? '\n\nMATCHING EXCERPTS:\n' + retrieved.join('\n') : ''}\n\n----------\n\nREPLY:\n${reply}` },
    ];
    log('prompt-size', { started: grounds.started, stage: 'claim-check', retrieved: retrieved.length, messageBytes: Buffer.byteLength(JSON.stringify(checkMessages)) });
    const { text: raw, by } = await writeWho('check', checkMessages, { maxTokens: 1500, timeoutMs: 90_000, temperature: 0 });
    const claims = parse(raw);
    if (!claims) { log('grounding', { message: 'checker answer could not be read', raw: String(raw).slice(0, 300) }); return null; }
    const count = (v) => claims.filter((c) => String(c.verdict).toLowerCase() === v).length;
    const supported = count('supported'), contradicted = count('contradicted');
    const total = claims.length;
    return { total, supported, contradicted, missing: total - supported - contradicted, pct: total ? Math.round((supported / total) * 100) : null, ms: Date.now() - started, claims, by };
  } catch (err) {
    log('error', { where: 'grounding check', message: err.message });
    return null;
  }
}

// The check of the reply that went out, logged as a 'claim-check' row the window shows under the reply (Talk /
// Conversations; gui-link.js). started is the turn's start (its 'turn' row carries the same), how the two are matched.
// revised: { draft, check } when the reply was a revised one. Never throws: null when the check failed.
export async function checkTurn(grounds, reply, { started, where, revised = null } = {}) {
  const r = await check(grounds, reply);
  log('claim-check', {
    message: r ? (r.total ? `${r.pct}% from context (${r.supported} of ${r.total} claims)` : 'no factual claims') : 'check failed',
    started, where, ok: Boolean(r), checkedBy: r?.by ?? null, ...(revised?.by && { revisedBy: revised.by }), ...(r ?? {}),
    ...(revised && { revised: true, draft: revised.draft, draftCheck: revised.check && { pct: revised.check.pct, total: revised.check.total, supported: revised.check.supported, contradicted: revised.check.contradicted, missing: revised.check.missing, claims: revised.check.claims } }),
  });
  return r;
}

// Revised reply (config.revisedReply): the first answer and its claim check, looked over together, and one combined
// answer written from both. The draft went out to no one. Same persona and context as the draft (the system prompt and
// the conversation), with this turn's tool results and memory hits laid out, since the rewrite is a plain call with no
// tools. Returns the combined answer, or the draft as it was when the check or the rewrite failed.
const REVISE = (speaker, voice, keep = '') => `Above is the conversation. Below is the answer you drafted to ${speaker}'s last line, which nobody has seen or heard yet, and a fact check of it: each factual claim in your draft, marked against everything you were given this turn (your memory, the conversation, what your tools returned, what your memory search found). "supported" means what you were given backs it, "contradicted" means it says otherwise, "missing" means nothing you were given backs it and you filled it in.

Look over your draft and the check together, then write the one answer ${speaker} will get, in your own voice, as a reply to ${speaker} (not about the check):
- Keep what's backed.
- Fix anything contradicted to match what you were given.
- For anything missing: keep it only if it's plain general knowledge you're sure of; otherwise drop it, or say plainly that you don't know or aren't sure, or say how you'd find out. Never invent details to fill a gap.
- Keep everything the draft did or said it did that the tool results back.
${keep ? `${keep}\n` : ''}${voice ? '- This is spoken out loud in a voice call: plain speech, no lists, no markdown.\n' : ''}Write only the answer itself: no notes about the draft or the check.`;

// keep: more lines for the list above, from the caring engine (src/caring reviseNote): their positions stay, and a
// stock line in the draft is written out.
export async function revise(grounds, draft, { speaker = OWNER, voice = false, temperature, keep = '' } = {}) {
  if (!grounds || !String(draft ?? '').trim()) return { text: draft, check: null };
  const checked = await check(grounds, draft);
  if (!checked) return { text: draft, check: null };
  const started = Date.now();
  // No tools are offered for the rewrite, so the history goes without its tool calls and results; this turn's are
  // given in the last message instead.
  const plain = grounds.messages.filter((m) => m.role !== 'tool' && !(m.role === 'assistant' && m.tool_calls));
  const thisTurn = [
    ...grounds.actions.map((a) => `[tool ${a.tool}] args: ${JSON.stringify(a.args ?? {})}\nresult: ${String(a.result ?? '')}`),
    ...grounds.extras.map((e) => `[memory found] ${e}`),
  ].join('\n\n');
  const claims = checked.claims.length ? checked.claims.map((c) => `- [${String(c.verdict).toLowerCase()}] ${c.claim}`).join('\n') : '(no factual claims in the draft)';
  try {
    // The combined-reply slot (slots.js).
    const w = await writeWho('revise', [
      ...plain,
      { role: 'user', content: `${REVISE(speaker, voice, keep)}\n\n${thisTurn ? `WHAT YOUR TOOLS AND MEMORY GAVE YOU THIS TURN:\n${thisTurn}\n\n` : ''}YOUR DRAFT:\n${draft}\n\nFACT CHECK OF THE DRAFT:\n${claims}` },
    ], { maxTokens: 2000, timeoutMs: 90_000, temperature });
    const text = String(w.text).trim();
    log('grounding', { message: 'revised reply', ms: Date.now() - started, by: w.by, draft, text });
    return { text: text || draft, check: checked, by: text ? w.by : null };
  } catch (err) {
    log('error', { where: 'revised reply', message: err.message });
    return { text: draft, check: checked };
  }
}

// The line under the reply, in Discord's small grey text.
export function footer(r) {
  if (!r) return '-# Claim check failed for this reply.';
  if (!r.total) return '-# No factual claims to check.';
  const filled = 100 - r.pct;
  return `-# ${r.pct}% backed by checked evidence · ${filled}% unbacked (${r.supported} of ${r.total} claims backed${r.contradicted ? `, ${r.contradicted} contradicted` : ''})`;
}

// Puts the footer under a reply already sent: edits the last message when it fits, else sends it under it.
// claim: the turn's own check (brain.js turn → checkTurn), awaited here, not run again.
export async function addFooter(last, channel, claim) {
  const line = footer(await claim);
  const content = `${last?.content ?? ''}\n${line}`;
  if (last && content.length <= 2000) await last.edit({ content, allowedMentions: { parse: [] } });
  else await channel.send({ content: line, allowedMentions: { parse: [] } });
}
