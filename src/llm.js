import { config, OWNER } from './config.js';
import { log } from './log.js';
import * as local from './local.js';

// A model set as "local:<name>" runs on this PC through Ollama (local.js); everything below is the same for both.
// OpenRouter writes every other reply, streamed: in voice the first sentence is spoken while the rest is still being
// written. Tools are called mid-reply; each one runs and the reply carries on with its result. (The streaming,
// stall clock and sentence cutting are the workshop's, src/llm.js there.)

const OPENROUTER = 'https://openrouter.ai/api/v1';
// How long a reply may go with no data: before the first piece, and between pieces.
// thinkingFirstMs: before the first piece when the model thinks first (its thinking isn't streamed, so nothing comes
// until it's done). Found 2026-12-14 on DeepSeek V4 Flash: project workers (thinking low) cut off at 20 s with 0 tool
// calls, three tries in a row, and the step was marked failed.
const STALL = { firstMs: 20_000, thinkingFirstMs: 180_000, gapMs: 30_000 };

const headers = () => ({
  Authorization: `Bearer ${config.openrouter.apiKey}`,
  'Content-Type': 'application/json',
  'HTTP-Referer': 'http://127.0.0.1',
  'X-Title': 'jarvis-fast',
});

// An empty answer: nothing written and no tool called. Found 2026-12-14: xAI's filter blocked one question about how
// attackers take a site down, sent back nothing and charged a flat $0.05; the question stayed in the history, so every
// line after it was blocked and charged the same, and the assistant went silent. Every empty answer is now an error that says
// what came back and what it cost, logged as 'blocked', and Travis is told at once (onBlocked: a DM, index.js).
const blockedListeners = [];
export function onBlocked(fn) { blockedListeners.push(fn); }
const WHY_EMPTY = {
  content_filter: 'its provider\'s content filter blocked the request',
  length: 'it ran out of room before writing anything',
};
function emptyAnswer({ model, finish, cost, where }) {
  const charged = Number(cost) > 0 ? ` and charged $${Number(cost).toFixed(4)}` : '';
  const why = WHY_EMPTY[finish] ?? `most likely its provider's content filter blocked the request (finish reason: ${finish || 'none given'})`;
  const info = { model, finish: finish ?? null, cost: Number(cost) || 0, where, message: `${model} sent back an empty answer${charged}: ${why}.` };
  log('blocked', info);
  return Object.assign(new Error(info.message), { blocked: true, info });
}
function tellBlocked(info) { for (const fn of blockedListeners) try { fn(info); } catch (err) { log('error', { where: 'blocked listener', message: err.message }); } }
// The file that called complete(), for the notice (consolidator.js, mind.js...).
const callerFile = () => (new Error().stack?.split('\n').slice(3).map((l) => l.match(/[\\/]([\w-]+\.js):\d+/)?.[1]).find((f) => f && f !== 'llm.js')) ?? 'unknown';

// messages: OpenAI-style. tools: function definitions. runTool(name, args) -> text.
// onSentence(sentence): each sentence as it's finished (voice). onTools(calls): a round of tool calls is starting.
// Returns { text, actions: [{ tool, args, result }] }. actions: the caller's own list, filled as tools finish, so what
// was done is known even when the reply is stopped partway.
// afterTools(): text to add to the end of a round's tool results before the next step (what memory found by meaning
// while the tools ran; brain.js), or ''.
// temperature: a number, or a function read at the start of every round (the pressure sets it live: mind.js), so a
// long tool-using reply follows the pressure as it moves. undefined sends none (the provider's default).
// temps: the caller's own list, filled with the temperature each round was written at.
// where: named in the notice when an answer comes back empty. blockedTold: the caller tells Travis itself (a turn: they
// hear it in the reply), so no separate notice is sent.
// A round that says it's about to do something ("Let me pull a few jokes...") and calls no tool. Found 2026-12-02:
// "Let me look at what's in the downloaded sets" and the reply ended there; Travis had to ask again.
const ANNOUNCED = /\b(let me|i'll|i will|i'm going to|i am going to|going to|i'm gonna|one (moment|sec))\b[^.?!]{0,100}\b(check|look|pull|find|sample|read|search|download|grab|open|list|run|start|see|get|fetch|make|train|compile|show)\b/i;
const NUDGE = '(You said you would do that, but no tool was called. Do it now with the tools, in this same reply. Don\'t announce it again.)';
// Added to a send-back when the answer was already said out loud: anything written now is not spoken.
const SAID_ALREADY = '(Everything you wrote above was already said out loud to ' + OWNER + '. Don\'t write it again in any words: if there\'s a step to take, take it with the tool; if not, reply with only the word DONE.)';
const ONLY_DONE = /^\W*done\W*$/i; // that answer: nothing more to say (an empty one would read as a blocked request)
// Never when the assistant is stopping or waiting, or Travis said to stop. Found 2026-12-02: "I'll stop. I won't run anything else"
// read as "I'll ... run" and the assistant was pushed to act twice right after Travis told them to stop.
const HOLD = /\b(stop|stopping|stopped|won'?t|will not|wait|waiting|hold off|no more|don'?t do|do not|nothing else|leave it|cancel)\b/i;
// A reply stuck on one sentence: the same sentence a third time in one step. Found 2026-12-02: "Let me find her persona
// and update it." about 30 times over 48 seconds, in one step, no tool called. It's cut off at the repeat, and the assistant is sent
// back to act (or say they can't).
const REPEATS = 3;
// Spoken narration between tool steps. Found 2026-12-20: "Let me..." said out loud 14 times in 5 voice replies ("Got
// Python and PIL. Let me install the spreadsheet library and build it.", "Installed. Now I'll build..."), despite the
// prompt's no-narration rule, because every sentence was spoken as it streamed, before anyone knew a tool call followed.
// Now a round's sentences are held when they announce a step (any round) or come after a tool already ran (rounds 1+);
// held ones go out when the round ends as the answer (no tool call), or once there is ANSWER_CHARS of it (a preamble
// before a step is a sentence or two, an answer is longer), and are dropped when the round calls tools.
const NARRATION = /\b(?:let me|let's (?:see|check|look|get|try|do|pull|open|build|make|find|start|run|go)|now i'll|now i will|first i'll|next i'll|i'll (?:just )?(?:go |now )?(?:check|look|pull|find|search|read|open|run|start|see|get|grab|fetch|make|build|install|write|try|draw|put|render|launch|scan|dig)|i'm going to|i am going to|i'm gonna|one (?:moment|sec(?:ond)?))\b/i;
const ANSWER_CHARS = 300;
const LOOPED = '(You were repeating the same sentence and called no tool. Stop announcing. Either call the tool that does it now, or, if you don\'t know where or how, say so plainly in one sentence.)';
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
function sentencesOf(text) { return String(text).split(/(?<=[.!?])\s+/).map(norm).filter((s) => s.split(' ').length >= 4); }
function repeating(text) {
  const count = new Map();
  for (const s of sentencesOf(text)) { const n = (count.get(s) ?? 0) + 1; if (n >= REPEATS) return true; count.set(s, n); }
  return false;
}
function untilRepeat(text) {
  const parts = String(text).split(/(?<=[.!?])\s+/);
  const seen = new Set();
  const out = [];
  for (const p of parts) { const k = norm(p); if (k.split(' ').length >= 4 && seen.has(k)) break; seen.add(k); out.push(p); }
  return out.join(' ');
}
// The same failing tool call over and over. Found 2026-12-09: one wiki save with only its title, 40 times in 75 seconds,
// the site saying each time what was missing, until the step limit. The same call failing in STUCK_CALL steps, or one
// tool giving the same error in STUCK_ERROR steps whatever it was sent, ends it: the call is not run again, and in a
// reply to Travis the tools go off and the assistant is told what failed. (A worker, own, keeps its other tools.)
const STUCK_CALL = 3, STUCK_ERROR = 4;
const STUCK = '(Stopped: this call keeps failing the same way, so your tools are off for the rest of this reply. Tell ' + OWNER + ' now, in one or two short sentences, what you were doing, that it failed, and what it needs. Don\'t apologise over and over and don\'t say you\'ll try again.)';
const STUCK_WORKER = '(Not run: this exact call has failed the same way several times. Do it a different way, or finish the step as failed and say why.)';
export function stuckWatch() {
  const calls = new Map(), errors = new Map();
  const family = (name, args) => `${name}|${args?.action ?? ''}`;
  const callKey = (name, args) => `${family(name, args)}|${JSON.stringify({ ...args, purpose: undefined })}`;
  const bump = (map, key, round) => { const e = map.get(key) ?? { n: 0, round: -1 }; if (e.round !== round) { e.n++; e.round = round; } map.set(key, e); return e.n; };
  return {
    blocked: (name, args) => (calls.get(callKey(name, args))?.n ?? 0) >= STUCK_CALL,
    // One call's result; true when it is stuck. Parallel calls in one step count once.
    saw(name, args, result, round) {
      const fam = family(name, args);
      if (!/^Error\b/.test(result)) {
        for (const map of [calls, errors]) for (const k of map.keys()) if (k.startsWith(`${fam}|`)) map.delete(k);
        return false;
      }
      const same = bump(calls, callKey(name, args), round);
      const error = bump(errors, `${fam}|${result.slice(0, 200)}`, round);
      return same >= STUCK_CALL || error >= STUCK_ERROR;
    },
  };
}
// A tool call written out as text instead of made ("[done this turn: amy_training(action=...)]", "amy_training(...)").
const WRITTEN_CALL = /\[done this turn:|\b(amy_training|amy_training_status|run_command|start_job|job_status|read_file|write_file|edit_file)\s*\(\s*\w+\s*=/;
const WRITTEN = '(You wrote a tool call out as text. That does nothing: the tool did not run. Make the actual tool call now, and never write calls as text.)';
const lastUser = (messages) => String([...messages].reverse().find((m) => m.role === 'user')?.content ?? '').slice(-600);

// A project worker (projects.js) passes its own rounds (how many tool steps it may take), effort (its reasoning on every
// step, the first included) and own: true, so its messages array keeps the whole exchange for a follow-up after.
// model: an OpenRouter model id in place of the conversation model (the first-reply slot, slots.js).
export async function reply(messages, { tools = [], runTool, onSentence, onTools, signal, actions = [], afterTools, temperature, temps = [], rounds = config.toolRounds, effort: fixedEffort, own = false, where = callerFile(), blockedTold = false, model = config.openrouter.model, turnStarted } = {}) {
  if (!own) messages = [...messages];
  // A local model that can't call tools answers in words only, and is told so.
  if (tools.length && local.isLocal(model) && !(await local.takesTools(model))) {
    tools = [];
    const i = messages.findLastIndex((m) => m.role === 'user');
    if (i >= 0) messages[i] = { ...messages[i], content: `${messages[i].content}\n\n(This answer is written without your tools: answer in words only, and don't say you did something you didn't do here.)` };
    messages = messages.filter((m) => m.role !== 'tool' && !(m.role === 'assistant' && m.tool_calls));
  }
  let full = '';
  let spoke = false;
  let nudged = 0;
  const said = new Set(); // sentences already spoken this turn: never said twice
  // A send-back (nudged below) after the assistant has answered: the model tends to write the whole answer again in other words,
  // and it was said again and posted twice. Travis, 2026-12-17: "we've been getting dual responses for a while now".
  // Found: 50 of 1,106 voice turns since Nov 29 (3:19 PM: "tell them about the email fiasco" told three times). So the
  // round after a send-back isn't spoken; its words count only when it adds a step (a tool call), and an answer
  // written again replaces the first in the text rather than following it. Speech comes back after the tools run.
  let mute = false;   // the round after a send-back, once something was said: nothing of it is spoken
  let resent = null;  // that send-back's words, kept out of `full` until the next round shows whether it's needed
  const watch = stuckWatch();
  let stuck = false;
  for (let round = 0; ; round++) {
    if (signal?.aborted) break;
    const offer = tools.length > 0 && round < rounds && !stuck;
    let content = '', pending = '', calls = [];
    const temp = typeof temperature === 'function' ? temperature() : temperature;
    if (Number.isFinite(temp)) temps.push(temp);
    // The first step answers at once; every step after a tool ran is thought through first (config.taskReasoning).
    // A local model keeps one setting for the whole reply: its thinking switch sits at the very start of what it reads,
    // so changing it partway made it read all 49,000 tokens again (11 s, measured 2026-12-19).
    const effort = fixedEffort ?? (round === 0 || local.isLocal(model) ? config.openrouter.reasoning : config.openrouter.taskReasoning);
    // The round's own stop, so a reply stuck repeating itself can be cut off mid-stream (see REPEATS).
    const roundCtrl = new AbortController();
    const onOuter = () => roundCtrl.abort();
    signal?.addEventListener('abort', onOuter, { once: true });
    let looped = false;
    // This round's speech (see NARRATION): held sentences, and whether anything of this round was said.
    const held = [];
    let heldChars = 0, holding = false, released = false, spokeRound = false;
    const sayNow = (sentence) => {
      if (!sentence || said.has(norm(sentence))) return;
      said.add(norm(sentence)); spoke = true; spokeRound = true; onSentence(sentence);
    };
    const voiceOut = (sentence) => {
      if (!sentence) return;
      if (!holding && !released && (round > 0 || NARRATION.test(sentence))) holding = true;
      if (!holding) return sayNow(sentence);
      held.push(sentence); heldChars += sentence.length;
      if (heldChars >= ANSWER_CHARS) { holding = false; released = true; for (const s of held.splice(0)) sayNow(s); }
    };
    const flushHeld = () => { for (const s of held.splice(0)) sayNow(s); };
    const dropHeld = (why) => { if (held.length) log('narration-held', { why, said: false, text: held.splice(0).join(' ').slice(0, 300) }); };
    try {
      for await (const part of stream(messages, offer ? tools : null, roundCtrl.signal, temp, effort, model, where, !own, { turnStarted, round })) {
        if (part.restart) { content = ''; calls = []; continue; } // background work on the local model, started over
        if (part.tool_calls) { calls = part.tool_calls; continue; }
        const chunk = part.content ?? '';
        if (!chunk) continue;
        content += chunk;
        if (repeating(content)) { looped = true; roundCtrl.abort(); break; }
        if (!onSentence || mute) continue;
        pending += chunk;
        let cut;
        while ((cut = findSentenceEnd(pending, !spoke)) !== -1) {
          const sentence = pending.slice(0, cut).trim();
          pending = pending.slice(cut);
          voiceOut(sentence);
        }
      }
    } catch (err) {
      if (err.blocked) { err.info.where = where; if (!blockedTold) tellBlocked(err.info); throw err; }
      if (!looped || signal?.aborted) throw err;
    } finally { signal?.removeEventListener('abort', onOuter); }
    if (looped) {
      content = untilRepeat(content);
      pending = '';
      log('loop-cut', { message: 'the reply was repeating itself with no tool called: cut off and sent back', text: content.slice(-200) });
    }
    if (onSentence && !mute && pending.trim()) voiceOut(pending.trim());
    // The round after a send-back: written again with no step taken, it was said already (voice) and stands in for the
    // first telling in the text; with a step taken, what it says before the step is said already in voice.
    if (mute && ONLY_DONE.test(content)) content = '';
    if (resent !== null) {
      const again = content.trim();
      if (!again || (mute && !calls.length)) { if (resent) full += (full ? '\n' : '') + resent; }
      else if (!mute) full += (full ? '\n' : '') + again;
      else full += (full ? '\n' : '') + resent;
      resent = null;
    } else if (content.trim() && !(calls.length && onSentence && !spokeRound)) full += (full ? '\n' : '') + content.trim();
    // (A voice round that called tools and said nothing out loud was narration: it stays out of the reply's text too,
    // so memory doesn't keep "Let me..." lines for the model to copy. The model still has it in this turn's messages.)
    // A send-back: kept out of `full` until the next round, and (once something has been said) that round isn't spoken.
    const sendBack = (note, kept = content) => {
      nudged++;
      // A second send-back of a round that wasn't spoken: the first telling is in `full` already; nothing to add back.
      resent = mute ? '' : kept.trim();
      if (full.endsWith(content.trim()) && content.trim()) full = full.slice(0, full.length - content.trim().length).replace(/\n$/, '');
      mute = Boolean(onSentence && spoke);
      messages.push({ role: 'assistant', content: kept || '' }, { role: 'user', content: mute ? `${note} ${SAID_ALREADY}` : note });
    };
    if (looped && !signal?.aborted && nudged < 2) { sendBack(LOOPED); continue; }
    if (!calls.length && offer && !signal?.aborted && nudged < 2 && WRITTEN_CALL.test(content)) {
      log('nudge', { message: 'wrote a tool call as text and called nothing: sent back to make the call', text: content.slice(-200) });
      sendBack(WRITTEN, content.replace(/\n?\[done this turn:[\s\S]*$/, ''));
      continue;
    }
    const tail = content.split(/(?<=[.!?])\s+/).slice(-3).join(' ');
    if (!calls.length && offer && !signal?.aborted && nudged < 2 && ANNOUNCED.test(tail) && !HOLD.test(tail) && !HOLD.test(lastUser(messages))) {
      log('nudge', { message: 'said it would act and called no tool: sent back to do it', text: content.slice(-200) });
      sendBack(NUDGE);
      continue;
    }
    if (calls.length) mute = false; // after this round's tools run, what the assistant says next is new: spoken
    if (!calls.length || signal?.aborted) {
      if (!signal?.aborted) flushHeld(); // the answer: what was held is said now
      if (own && content.trim()) messages.push({ role: 'assistant', content });
      return { text: full.trim(), actions };
    }
    dropHeld('tool round');
    calls = calls.map((c, i) => ({ ...c, id: c.id || `call_${round}_${i}` }));
    onTools?.(calls);
    messages.push({ role: 'assistant', content: content || null, tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: c.function })) });
    // Every call of a round runs at once: they were asked for together, and Travis is asked about them together.
    const argsOf = (call) => { try { return JSON.parse(call.function.arguments || '{}'); } catch { return {}; } };
    const together = { size: calls.filter((c) => !watch.blocked(c.function.name, argsOf(c))).length };
    const results = await Promise.all(calls.map(async (call) => {
      const args = argsOf(call);
      let result;
      if (watch.blocked(call.function.name, args)) return { call, args, result: `Error: ${STUCK_WORKER}` };
      try { result = String(await runTool(call.function.name, args, together)); }
      catch (err) { result = `Error: ${err.message}`; }
      actions.push({ tool: call.function.name, args, result });
      return { call, args, result };
    }));
    for (const { call, args, result } of results) {
      messages.push({ role: 'tool', tool_call_id: call.id, content: result });
      if (watch.saw(call.function.name, args, result, round) && !own) stuck = true;
    }
    const extra = afterTools?.();
    if (extra) messages[messages.length - 1].content += `\n\n${extra}`;
    if (stuck) {
      messages[messages.length - 1].content += `\n\n${STUCK}`;
      log('loop-cut', { message: 'the same tool call kept failing: tools off, told to say so', tool: results.at(-1)?.call.function.name, result: results.at(-1)?.result.slice(0, 200) });
    }
  }
  return { text: full.trim(), actions };
}

// Some models refuse a request with thinking turned off ("Reasoning is mandatory", Muse Ember, 2026-12-09): for those
// "none" becomes the lightest thinking there is, with room for it, so it never eats the answer. Any other model that
// answers that way is learned the first time, and asked again.
let mustThink = /muse-ember/i.test(config.openrouter.model);
const thinking = (effort) => (effort && effort !== 'none' ? { effort, exclude: true } : mustThink ? { effort: 'minimal', exclude: true } : { enabled: false });
const THINK_ROOM = 1500;
const refusedNoThinking = (status, text) => status === 400 && !mustThink && /reasoning is mandatory/i.test(text) && (mustThink = true);

// An answer with no tools and nothing streamed (the running summary, the research reports).
// temperature: as in reply() (a number or a function read now); undefined sends none.
// reasoning: an effort (low, medium, high) to think before answering (the project planner, projects.js); default none.
// model: an OpenRouter model id in place of the conversation model (the claim check's slots, slots.js).
export async function complete(messages, { maxTokens = 600, timeoutMs = 60_000, temperature, reasoning, model = config.openrouter.model, waiting = false } = {}) {
  // waiting: someone is waiting on this one, so on the local model it goes ahead of background work.
  if (local.isLocal(model)) return local.complete(messages, { model, maxTokens, temperature, effort: reasoning, waiting, where: callerFile() });
  const temp = typeof temperature === 'function' ? temperature() : temperature;
  const asked = Date.now();
  const res = await fetch(`${OPENROUTER}/chat/completions`, {
    method: 'POST', headers: headers(), signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ model, messages, max_tokens: maxTokens + (mustThink && !reasoning ? THINK_ROOM : 0), ...(Number.isFinite(temp) && { temperature: temp }), reasoning: thinking(reasoning), usage: { include: true }, ...providerFor(model) }),
  });
  if (!res.ok) {
    const why = await res.text().catch(() => '');
    if (refusedNoThinking(res.status, why)) return complete(messages, { maxTokens, timeoutMs, temperature, reasoning, model });
    throw new Error(`OpenRouter answered ${res.status}: ${why.slice(0, 300)}`);
  }
  const data = await res.json();
  if (data.error) throw new Error(`OpenRouter error: ${data.error.message ?? JSON.stringify(data.error)}`);
  // for: the part of the assistant that asked (consolidator.js, grounding.js...), so the analytics say what the money went on.
  if (data.usage) log('spend', { model, prompt: data.usage.prompt_tokens, completion: data.usage.completion_tokens, cost: data.usage.cost, where: 'complete', for: callerFile(), ms: Date.now() - asked, ...usageExtras(data.usage, data.provider) });
  const content = data.choices?.[0]?.message?.content ?? '';
  // Empty: Travis is told; callers already treat '' as nothing came back, so it's still returned, not thrown.
  if (!String(content).trim()) tellBlocked(emptyAnswer({ model, finish: data.choices?.[0]?.finish_reason, cost: data.usage?.cost, where: callerFile() }).info);
  return content;
}

// What else OpenRouter says about a call, for the analytics (analytics.js): who served it, tokens read from cache,
// tokens spent thinking.
const usageExtras = (u, provider) => ({
  ...(provider && { provider }),
  ...(u?.prompt_tokens_details?.cached_tokens > 0 && { cached: u.prompt_tokens_details.cached_tokens }),
  ...(u?.completion_tokens_details?.reasoning_tokens > 0 && { reasoning: u.completion_tokens_details.reasoning_tokens }),
});

// Which companies serve a call (config.openrouter): the main model goes to the same ones first every time, so their
// cache keeps the prompt (order); tool-using calls never go to the ones that lose tool calls (avoid).
function providerFor(model, tools) {
  const provider = {};
  if (model === config.openrouter.model && config.openrouter.order.length) Object.assign(provider, { order: config.openrouter.order, allow_fallbacks: true });
  if (tools?.length && config.openrouter.avoid.length) provider.ignore = config.openrouter.avoid;
  return Object.keys(provider).length ? { provider } : {};
}

// Yields { content } pieces, then { tool_calls } once at the end when the model called tools.
// where: what the call is for (the place of a reply, or the file that asked), kept with what it cost.
async function* stream(messages, tools, outer, temperature, effort = config.openrouter.reasoning, model = config.openrouter.model, where = '', waiting = true, turn = {}) {
  if (local.isLocal(model)) { yield* local.stream(messages, { model, tools, signal: outer, temperature, effort, waiting, where }); return; }
  if (!config.openrouter.apiKey) throw new Error('OPENROUTER_API_KEY is empty in .env');
  const body = {
    model,
    stream: true,
    messages,
    ...(Number.isFinite(temperature) && { temperature }),
    ...(tools?.length ? { tools } : {}),
    ...providerFor(model, tools),
    reasoning: thinking(effort),
    usage: { include: true },
  };
  // A stall before anything came is usually that one upstream request: it's sent once more.
  for (let attempt = 1; ; attempt++) {
    let yielded = false;
    try {
      for await (const part of watched(body, outer, where, turn)) { yielded = true; yield part; }
      return;
    } catch (err) {
      if (!err.stalled || yielded || attempt >= 2) throw err;
      log('slow', { where: 'reply', message: err.message, retry: true });
    }
  }
}

async function* watched(body, outer, where = '', turn = {}) {
  const asked = Date.now();
  let firstAt = 0, provider = '';
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  outer?.addEventListener('abort', stop, { once: true });
  let timer, stalled = 0;
  const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => { stalled = ms; ctrl.abort(); }, ms); timer.unref?.(); };
  const stallError = () => Object.assign(new Error(`OpenRouter (${body.model}) went silent for ${Math.round(stalled / 1000)} seconds`), { stalled: true });
  arm(body.reasoning?.effort ? STALL.thinkingFirstMs : STALL.firstMs);
  try {
    let res;
    try { res = await fetch(`${OPENROUTER}/chat/completions`, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: ctrl.signal }); }
    catch (err) { if (stalled) throw stallError(); throw err; }
    if (!res.ok) {
      const why = await res.text().catch(() => '');
      if (refusedNoThinking(res.status, why)) { yield* watched({ ...body, reasoning: thinking('none') }, outer, where, turn); return; }
      throw new Error(`OpenRouter answered ${res.status}: ${why.slice(0, 300)}`);
    }
    const calls = [];
    const dec = new TextDecoder();
    let buf = '';
    let wrote = false, finish = null, cost = 0;
    try {
      for await (const bytes of res.body) {
        buf += dec.decode(bytes, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue; // keep-alive comments don't reset the clock
          arm(STALL.gapMs);
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          const chunk = JSON.parse(data);
          if (chunk.error) throw new Error(`OpenRouter error: ${chunk.error.message ?? JSON.stringify(chunk.error)}`);
          const delta = chunk.choices?.[0]?.delta ?? {};
          if (chunk.choices?.[0]?.finish_reason) finish = chunk.choices[0].finish_reason;
          if (chunk.usage) cost = chunk.usage.cost;
          if (chunk.provider) provider = chunk.provider;
          if (!firstAt && (delta.content || delta.tool_calls?.length)) firstAt = Date.now();
          if (delta.content) wrote = true;
          for (const tc of delta.tool_calls ?? []) {
            const c = (calls[tc.index ?? 0] ??= { id: '', function: { name: '', arguments: '' } });
            if (tc.id) c.id = tc.id;
            if (tc.function?.name) c.function.name += tc.function.name;
            if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
          }
          if (delta.content) yield { content: delta.content };
          if (chunk.usage) log('spend', { model: body.model, prompt: chunk.usage.prompt_tokens, completion: chunk.usage.completion_tokens, cost: chunk.usage.cost, ...(turn.turnStarted != null && turn), ...(body.temperature != null && { temperature: body.temperature }), ...(where && { for: where }), ms: Date.now() - asked, ...(firstAt && { ttft: firstAt - asked }), ...usageExtras(chunk.usage, provider) });
        }
      }
    } catch (err) { if (stalled) throw stallError(); throw err; }
    if (!wrote && !calls.length) throw emptyAnswer({ model: body.model, finish, cost, where: 'reply' });
    if (calls.length) yield { tool_calls: calls.filter(Boolean) };
  } finally { clearTimeout(timer); outer?.removeEventListener('abort', stop); }
}

// Index just past the first sentence end followed by whitespace, or -1. early: the first piece spoken may end at a
// comma or dash after 20 characters, so speech starts on a short phrase.
export function findSentenceEnd(text, early = false) {
  const re = /[.!?…]+["')\]]*\s|\n+/g;
  let m;
  while ((m = re.exec(text))) if (m.index >= 12 || m[0].startsWith('\n')) return m.index + m[0].length;
  if (early) {
    const pause = /[,;:—–]\s/g;
    while ((m = pause.exec(text))) if (m.index >= 20) return m.index + m[0].length;
  }
  return -1;
}
