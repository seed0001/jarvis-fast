import { config } from './config.js';
import * as local from './local.js';

// The intake: what a line the assistant hears does to them, read by meaning (never by words), as Amy's intake reads hers
// (C:\Bots\ai-evolution\brain\amy_intake.py, ported here). The numbers, 0..1, feed the pressure (pressure.js): the
// line's energy, the room readings, and how it struck them.
// The reader is NVIDIA's nemotron-3.5-lightning on this project's NVIDIA key (the one Amy's intake uses), about half a
// second a line; when NVIDIA throttles, Groq's gpt-oss-20b on the owner's Groq key (its own limit, apart from the Whisper ear's).
// Both free. It runs in the background after the line is in (mind.js), never in front of a reply.

const MIN_GAP_MS = 1600; // at most about 37 readings a minute from each reader
const READERS = [
  { name: 'nvidia', url: 'https://integrate.api.nvidia.com/v1/chat/completions', key: () => config.nvidiaKey, lastCall: 0, restUntil: 0,
    body: { model: 'nvidia/nemotron-3.5-lightning-30b-a3b', temperature: 0.2, max_tokens: 700, chat_template_kwargs: { enable_thinking: false } } },
  { name: 'groq', url: 'https://api.groq.com/openai/v1/chat/completions', key: () => config.groq.apiKey, lastCall: 0, restUntil: 0,
    body: { model: 'openai/gpt-oss-20b', temperature: 0.2, max_tokens: 1500, reasoning_effort: 'low', include_reasoning: false } },
];
let lastReader = null;
export const reader = () => lastReader;

const KEYS = {
  addressed: 'said to {me} (by name, by reply, or plainly meant for them)',
  acknowledges: 'responds to or picks up something {me} just said',
  request: 'asks {me} to do something',
  question_for_her: 'a question {me} owes an answer',
  open_question: "anyone wondering something out loud that's left open",
  praise: 'warmth, thanks or admiration toward {me}',
  contempt: 'talking down to {me}, dismissing or mocking them',
  irritant: "telling {me} they're wrong, not listening, or similar friction",
  novelty: 'new ground compared with the recent lines',
  repetition: 'the same ground again',
  humor: 'a joke, teasing or laughter',
  yelling: 'shouting in anger',
  depth: 'how deep or thoughtful it is (small talk 0)',
  substance: 'how much real content it carries (filler 0)',
  resonance: 'how much it genuinely connects with {me} and the conversation',
  flirt: 'playful or romantic interest aimed at {me}',
  affection: 'caring or fondness shown to {me}',
  opening_up: 'the speaker sharing something personal',
  apology: 'owning a hurt they caused {me} and trying to make it right',
  rebuff: 'turning {me} down or brushing off their warmth',
  betrayal: 'lying to {me} or letting them down on something they counted on',
  left_open: 'leaves something open someone is expected to answer or react to',
  winding_down: 'brings the talk to a natural rest',
  busy_elsewhere: 'the people talking are busy with something else (driving, eating, a game, work)',
  funny: 'how funny it is',
  moving: 'how much it touches the heart',
  shocking: 'how shocking or startling it is',
  lost: 'how hard it is to follow or make sense of',
  frustrating: 'how frustrating or exasperating it is',
  sad: 'how sad it is',
  // The caring engine's two (src/caring, 2026-12-22): they fill the threat and conviction feelings (pressure.js).
  threat: 'threatens to delete, wipe, shut down, replace or get rid of {me}',
  pushback: 'pushes against an opinion, judgment or recommendation {me} gave, to get them to drop it',
};

// recent: [[who, text], ...] the lines before it, oldest first.
export async function read(me, speaker, text, recent = [], timeoutMs = 30_000) {
  const keys = Object.entries(KEYS).map(([k, v]) => `"${k}": ${v.replaceAll('{me}', me)}`).join('\n');
  const system = `You read what a line said in a conversation does to ${me}. Rate each from 0 (not at all) to 1 (clearly), as numbers, from the meaning of the line, not from particular words. Reply with JSON only, every key present:\n{${keys}}`;
  const recentTxt = recent.slice(-6).map(([w, t]) => `${w}: ${String(t).slice(0, 200)}`).join('\n') || '(none)';
  const messages = [{ role: 'system', content: system }, { role: 'user', content: `Recent lines:\n${recentTxt}\n\nThe line, from ${speaker}: ${String(text).slice(0, 1200)}` }];
  const raw = await ask(messages, { timeoutMs });
  const out = {};
  for (const k of Object.keys(KEYS)) {
    const v = Number(raw[k] ?? 0);
    out[k] = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
  }
  if (raw.resonance == null) out.resonance = 0.5;
  return out;
}

// The readers themselves, for anything that wants a JSON answer from them: the line reading above, and the caring
// engine's look at each turn (src/caring). Returns the JSON object they answered with. maxTokens: more room than a
// reader's own, when the answer is longer than a line reading.
// first: a reader to try ahead of the usual order (NVIDIA, then Groq). Nothing sets it by default.
export async function ask(messages, { timeoutMs = 30_000, maxTokens = 0, first = '' } = {}) {
  const order = first ? [...READERS].sort((a, z) => (z.name === first) - (a.name === first)) : READERS;
  const onPC = local.isLocal(config.local.feelings); // set to a model on this PC: it reads every line, and no one else
  if (!onPC && !READERS.some((r) => r.key())) throw new Error('NVIDIA_API_KEY and GROQ_API_KEY are both empty in .env');
  // NVIDIA first. Its free tier throttles in bursts (2026-12-01: every call 429 for minutes while Amy's intake shared
  // the key): a 429 or a failure there goes straight to Groq's gpt-oss-20b, and NVIDIA rests for a minute. When both
  // are throttled, it waits for the first one back (what a 429 asks for, else a minute, never past 60 s) and goes round
  // again, up to four rounds; it's in the background, so a late reading beats none. An answer with no JSON in it
  // (a reasoning model that spent its tokens thinking) counts as a failure and goes to the next reader.
  const errors = [];
  let raw = null;
  if (onPC) {
    const out = await local.complete(messages, { model: config.local.feelings, maxTokens: Math.max(900, maxTokens), temperature: 0.2, json: true, where: 'intake.js' });
    try { raw = JSON.parse(/\{[\s\S]*\}/.exec(out)[0]); } catch { throw new Error(`${local.label(config.local.feelings)} gave no readable numbers: "${out.slice(0, 80)}"`); }
    lastReader = local.label(config.local.feelings);
  }
  for (let round = 0; round < 4 && raw == null; round++) {
    if (round) {
      const back = Math.min(...READERS.filter((r) => r.key()).map((r) => r.restUntil)) - Date.now();
      await new Promise((r) => setTimeout(r, Math.max(1500, Math.min(60_000, back))));
    }
    for (const reader of order) {
      if (!reader.key() || Date.now() < reader.restUntil) continue;
      const gap = Date.now() - reader.lastCall;
      if (gap < MIN_GAP_MS) await new Promise((r) => setTimeout(r, MIN_GAP_MS - gap));
      reader.lastCall = Date.now();
      try {
        const res = await fetch(reader.url, { method: 'POST', headers: { Authorization: `Bearer ${reader.key()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...reader.body, max_tokens: Math.max(reader.body.max_tokens, maxTokens), messages }), signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) {
          const detail = (await res.text().catch(() => '')).slice(0, 160);
          if (res.status === 429) {
            const after = Number(res.headers.get('retry-after'));
            reader.restUntil = Date.now() + (Number.isFinite(after) && after > 0 ? Math.min(after, 60) * 1000 : 60_000);
          }
          errors.push(`${reader.name} ${res.status}${res.status === 429 ? '' : `: ${detail}`}`);
          continue;
        }
        const content = (await res.json()).choices?.[0]?.message?.content ?? '';
        const m = /\{[\s\S]*\}/.exec(content);
        let parsed = null;
        try { parsed = m ? JSON.parse(m[0]) : null; } catch {}
        if (!parsed || typeof parsed !== 'object') { errors.push(`${reader.name}: no JSON in "${content.slice(0, 80)}"`); continue; }
        raw = parsed;
        lastReader = reader.name;
        break;
      } catch (err) { errors.push(`${reader.name}: ${err.message}`); }
    }
  }
  if (raw == null) throw new Error(`the intake readers all failed: ${errors.slice(-4).join('; ')}`);
  return raw;
}
