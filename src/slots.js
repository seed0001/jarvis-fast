import { config } from './config.js';
import { complete } from './llm.js';
import { askWho } from './subscriptions.js';
import { log } from './log.js';
import * as local from './local.js';

// The three slots of a reply (Travis, 2026-12-17): the first reply ('draft'), the fact check of it ('check'), and the
// combined reply written from both when Revised reply is on ('revise'). Each slot's setting (config.slots, .env
// JARVIS_DRAFT_MODEL / JARVIS_CHECK_MODEL / JARVIS_REVISE_MODEL) is one of:
//   blank          the conversation model on OpenRouter (JARVIS_MODEL)
//   a model id     that model on OpenRouter ("anthropic/claude-sonnet-4.5", "~deepseek/...")
//   local:<name>   a model on this PC, in Ollama (local.js), with the tools when it can use them
//   codex          the ChatGPT plan (Codex CLI), Claude's plan taking it when ChatGPT's can't
//   claude         the Claude plan (Claude Code), ChatGPT's plan taking it when Claude's can't
//
// A subscription in a slot: a written answer, no tools, no temperature, nothing streamed (the CLIs only give back
// the finished text), and some seconds of start-up per call. When neither plan can take it right now (both at their
// limit, signed out, failing), the slot falls back to the conversation model on OpenRouter for that one call, so a
// reply is never left waiting hours on a plan coming back; it's logged ('slot').

export const SUBS = { codex: 'ChatGPT plan', claude: 'Claude plan' };
const SUB_TIMEOUT_MS = 3 * 60_000;

/** What a slot runs on: { sub: 'codex'|'claude' } or { model: '<OpenRouter id>' }. */
export function slot(name) {
  const v = String(config.slots?.[name] ?? '').trim();
  if (SUBS[v.toLowerCase()]) return { sub: v.toLowerCase() };
  return { model: v || config.openrouter.model };
}

/** The slot in words, for logs and the window. */
export function label(name) {
  const s = slot(name);
  return s.sub ? SUBS[s.sub] : local.label(s.model);
}

/** A written answer from the slot (no tools). opts as for llm.js complete(); signal stops a subscription. */
export async function write(name, messages, opts = {}) {
  return (await writeWho(name, messages, opts)).text;
}

/** The same, with who really answered: { text, by } (the other plan, or the conversation model, when the slot's
 *  own plan couldn't take it). */
export async function writeWho(name, messages, { maxTokens, timeoutMs, temperature, signal } = {}) {
  const s = slot(name);
  const waiting = name !== 'check'; // the check runs after the reply is out; the other two, someone is waiting on
  if (!s.sub) return { text: await complete(messages, { maxTokens, timeoutMs, temperature, model: s.model, waiting }), by: local.label(s.model) };
  const started = Date.now();
  try {
    const { text, engine } = await askWho(messages, { engine: s.sub, wait: false, signal, timeoutMs: SUB_TIMEOUT_MS, what: `reply slot: ${name}` });
    log('slot', { slot: name, set: SUBS[s.sub], by: SUBS[engine], ms: Date.now() - started, ...(engine !== s.sub && { message: `${SUBS[s.sub]} couldn't take it: ${SUBS[engine]} did` }) });
    return { text, by: SUBS[engine] };
  } catch (err) {
    if (err.aborted || signal?.aborted) throw err;
    log('slot', { slot: name, set: SUBS[s.sub], by: config.openrouter.model, message: `neither plan could take it (${err.message.slice(0, 200)}): the conversation model answered instead` });
    return { text: await complete(messages, { maxTokens, timeoutMs, temperature, waiting }), by: local.label(config.openrouter.model) };
  }
}
