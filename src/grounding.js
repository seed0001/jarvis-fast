import { writeWho } from './slots.js';
import { OWNER } from './config.js';
import { log } from './log.js';

// The claim check (Travis, 2026-12-17): how much of a reply came from what Jarvis was given, and how much the model
// filled in on its own. After a reply goes out, a second call to the same model splits the reply into its factual
// claims and marks each one against everything that went into the turn (system prompt with memory and pressure, the
// conversation, the recall hits, the tool results): backed by it, contradicting it, or not in it. The footer under
// the reply gives the share. It can't be an exact "% hallucinated": a claim that isn't in the context may still come
// from what the model learned in training (true or false), and the checker is a model too.

const JUDGE = `You check one reply against the context it was written from. Split the REPLY into its atomic factual claims: each separate statement of fact (about the world, the user, the past, what was done, what a tool or file showed, numbers, names, dates). Leave out greetings, questions, offers, opinions, feelings and plans for what the speaker will do next; they aren't claims.

Mark each claim against the CONTEXT only (not your own knowledge):
- "supported": the CONTEXT states it or directly implies it.
- "contradicted": the CONTEXT says otherwise.
- "missing": the CONTEXT says nothing that backs it (the writer filled it in).

Answer with JSON only, no other text: {"claims":[{"claim":"...","verdict":"supported|contradicted|missing"}]}. A reply with no factual claims: {"claims":[]}.`;

// The turn's context as plain text, everything the model had in front of it.
function contextText({ messages = [], actions = [], extras = [] }) {
  const parts = [];
  for (const m of messages) {
    if (m.role === 'assistant' && m.tool_calls) {
      parts.push(`[assistant called tools] ${m.tool_calls.map((c) => `${c.function.name}(${c.function.arguments || ''})`).join('; ')}`);
      if (m.content) parts.push(`[assistant] ${m.content}`);
    } else if (m.content) {
      const text = Array.isArray(m.content) ? m.content.map((p) => p.text ?? '').join(' ') : String(m.content);
      parts.push(`[${m.role}] ${text}`);
    }
  }
  for (const a of actions) parts.push(`[tool ${a.tool} this turn] args: ${JSON.stringify(a.args ?? {})}\nresult: ${String(a.result ?? '')}`);
  for (const e of extras) parts.push(`[memory found this turn] ${e}`);
  return parts.join('\n\n');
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
    // The fact-check slot (slots.js): his conversation model, another OpenRouter model, or one of his subscriptions.
    const { text: raw, by } = await writeWho('check', [
      { role: 'system', content: JUDGE },
      { role: 'user', content: `CONTEXT:\n${contextText(grounds)}\n\n----------\n\nREPLY:\n${reply}` },
    ], { maxTokens: 1500, timeoutMs: 90_000, temperature: 0 });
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

// Revised reply (config.revisedReply): his first answer and its claim check, looked over together, and one combined
// answer written from both. The draft went out to no one. Same persona and context as the draft (the system prompt and
// the conversation), with this turn's tool results and memory hits laid out, since the rewrite is a plain call with no
// tools. Returns the combined answer, or the draft as it was when the check or the rewrite failed.
const REVISE = (speaker, voice) => `Above is the conversation. Below is the answer you drafted to ${speaker}'s last line, which nobody has seen or heard yet, and a fact check of it: each factual claim in your draft, marked against everything you were given this turn (your memory, the conversation, what your tools returned, what your memory search found). "supported" means what you were given backs it, "contradicted" means it says otherwise, "missing" means nothing you were given backs it and you filled it in.

Look over your draft and the check together, then write the one answer ${speaker} will get, in your own voice, as a reply to ${speaker} (not about the check):
- Keep what's backed.
- Fix anything contradicted to match what you were given.
- For anything missing: keep it only if it's plain general knowledge you're sure of; otherwise drop it, or say plainly that you don't know or aren't sure, or say how you'd find out. Never invent details to fill a gap.
- Keep everything the draft did or said it did that the tool results back.
${voice ? '- This is spoken out loud in a voice call: plain speech, no lists, no markdown.\n' : ''}Write only the answer itself: no notes about the draft or the check.`;

export async function revise(grounds, draft, { speaker = OWNER, voice = false, temperature } = {}) {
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
      { role: 'user', content: `${REVISE(speaker, voice)}\n\n${thisTurn ? `WHAT YOUR TOOLS AND MEMORY GAVE YOU THIS TURN:\n${thisTurn}\n\n` : ''}YOUR DRAFT:\n${draft}\n\nFACT CHECK OF THE DRAFT:\n${claims}` },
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
  return `-# ${r.pct}% from context · ${filled}% filled in by the model (${r.supported} of ${r.total} claims backed${r.contradicted ? `, ${r.contradicted} ${r.contradicted === 1 ? 'contradicts' : 'contradict'} it` : ''})`;
}

// Puts the footer under a reply already sent: edits the last message when it fits, else sends it under it.
// claim: the turn's own check (brain.js turn → checkTurn), awaited here, not run again.
export async function addFooter(last, channel, claim) {
  const line = footer(await claim);
  const content = `${last?.content ?? ''}\n${line}`;
  if (last && content.length <= 2000) await last.edit({ content, allowedMentions: { parse: [] } });
  else await channel.send({ content: line, allowedMentions: { parse: [] } });
}
