import http from 'node:http';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { log } from './log.js';
import * as modelsUp from './models-up.js';

// Models on this PC, through Ollama (2026-12-19, Travis: "wire in local model selection to all of them"). Any model
// setting can be "local:<name in Ollama>". A local choice stays local: when it can't answer, that is an error, never
// a quiet switch to something that costs money.
//
// Ollama's own /api/chat is used, not its OpenAI-style one: only there can the context size be set, and its default on
// this card (4,096) would silently cut a turn of about 44,000 tokens down to nothing.
//
// One card: whatever someone is waiting on (front) goes first. Background work takes turns, one at a time, waits while
// a front answer is being written, and is stopped and started over when one comes in.

const PREFIX = /^local:/i;
export const isLocal = (v) => /^local:\S/i.test(String(v ?? '').trim());
export const nameOf = (v) => String(v ?? '').trim().replace(PREFIX, '');
export const label = (v) => (isLocal(v) ? `${nameOf(v)} (this PC)` : String(v ?? ''));

const FIRST_MS = 10 * 60_000; // loading a big model and reading a long conversation
const GAP_MS = 2 * 60_000;
const ANSWER_MAX = 6000;      // tokens one step may write
const THINK_ROOM = 4000;      // more on top when it thinks first
const KEEP = '30m';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Talking to Ollama ----
// node:http, not fetch: fetch gives up after 5 minutes without an answer, and a first load can be slow.
function request(method, route, body, signal) {
  const url = new URL(route, `${config.ollama.host.replace(/\/+$/, '')}/`);
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(url, { method, signal, headers: { 'Content-Type': 'application/json' } }, resolve);
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
async function text(res) { let s = ''; res.setEncoding('utf8'); for await (const c of res) s += c; return s; }

// Ollama not running on this PC: its app is started and waited for.
let starting = null;
function startOllama() {
  starting ??= (async () => {
    const exe = ['ollama app.exe', 'ollama.exe'].map((f) => path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ollama', f)).find((p) => existsSync(p));
    if (!exe || !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(config.ollama.host).hostname)) throw new Error(`Ollama isn't answering at ${config.ollama.host}`);
    spawn(exe, exe.endsWith('ollama.exe') ? ['serve'] : [], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
    log('local-model', { message: 'Ollama was not running: started it' });
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      try { const r = await request('GET', 'api/version', null, AbortSignal.timeout(2000)); r.resume(); if (r.statusCode === 200) return; } catch {}
    }
    throw new Error('Ollama was started but isn\'t answering');
  })().finally(() => { starting = null; });
  return starting;
}
async function call(method, route, body, signal) {
  let res;
  try { res = await request(method, route, body, signal); }
  catch (err) {
    if (err.code !== 'ECONNREFUSED' || signal?.aborted) throw err;
    await startOllama();
    res = await request(method, route, body, signal);
  }
  if (res.statusCode !== 200) {
    const raw = await text(res);
    let why = raw;
    try { why = JSON.parse(raw).error ?? raw; } catch {}
    throw new Error(`Ollama answered ${res.statusCode}: ${String(why).slice(0, 300)}`);
  }
  return res;
}

// ---- What's on this PC ----
let cache = { at: 0, models: [] };
/** Every model in Ollama that can write: [{ id, name, size, params, context, tools, reasoning, vision }], biggest first. */
export async function list(fresh = false) {
  if (!fresh && Date.now() - cache.at < 60_000) return cache.models;
  const all = JSON.parse(await text(await call('GET', 'api/tags', null, AbortSignal.timeout(40_000)))).models ?? [];
  const models = all.filter((m) => !m.capabilities || m.capabilities.includes('completion')).map((m) => {
    const can = (c) => Boolean(m.capabilities?.includes(c));
    const name = m.name.replace(/:latest$/, '');
    return { id: `local:${name}`, name, size: m.size, params: m.details?.parameter_size ?? '', context: m.details?.context_length ?? 0, tools: can('tools'), reasoning: can('thinking'), vision: can('vision') };
  }).sort((a, b) => b.size - a.size);
  cache = { at: Date.now(), models };
  return models;
}
async function info(model) {
  const want = nameOf(model).replace(/:latest$/, '').toLowerCase();
  const find = (l) => l.find((m) => m.name.toLowerCase() === want);
  const m = find(await list()) ?? find(await list(true));
  if (!m) throw new Error(`the local model ${nameOf(model)} isn't in Ollama's list`);
  return m;
}
export const takesTools = async (model) => (await info(model)).tools;

/** Frees the card for something else that needs it (the screen's own model). Nothing to do when none is loaded. */
export async function unload() {
  try {
    const { models = [] } = JSON.parse(await text(await request('GET', 'api/ps', null, AbortSignal.timeout(3000))));
    const ours = new Set(used);
    await Promise.all(models.filter((m) => ours.has(m.name.replace(/:latest$/, ''))).map(async (m) => { (await request('POST', 'api/generate', { model: m.name, keep_alive: 0 }, AbortSignal.timeout(15_000))).resume(); }));
  } catch (err) { log('local-model', { message: `couldn't free the card: ${err.message}` }); }
}
const used = new Set(); // the models this program loaded: only those are ever unloaded

// ---- The request ----
// OpenAI-style messages as Ollama takes them: call arguments as objects, tool results by tool name.
function convert(messages, images) {
  const names = new Map();
  const out = messages.map((m) => {
    const content = typeof m.content === 'string' ? m.content : m.content == null ? '' : JSON.stringify(m.content);
    if (m.role === 'tool') return { role: 'tool', content, tool_name: names.get(m.tool_call_id) ?? '' };
    if (!m.tool_calls) return { role: m.role, content };
    return { role: m.role, content, tool_calls: m.tool_calls.map((c) => {
      names.set(c.id, c.function.name);
      let args = {};
      try { args = JSON.parse(c.function.arguments || '{}'); } catch {}
      return { function: { name: c.function.name, arguments: args && typeof args === 'object' ? args : {} } };
    }) };
  });
  if (images?.length) out.findLast((m) => m.role === 'user').images = images;
  return out;
}

// Keeps a request inside the context: long old tool results are shortened first, then the oldest exchanges go, then the
// longest message is cut in the middle. (Ollama would cut it by itself, anywhere, and say nothing.)
// perToken: characters a token holds, as last measured on that model (three until then, counted low).
const measured = new Map();
export function fit(messages, tools, context, answer, perToken = 3) {
  const out = messages.map((m) => ({ ...m }));
  const max = (context - answer - 500) * perToken;
  const extra = tools?.length ? JSON.stringify(tools).length : 0;
  const size = () => extra + out.reduce((n, m) => n + m.content.length + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0) + 20, 0);
  let cut = false;
  for (let i = 0; i < out.length - 2 && size() > max; i++) {
    if (out[i].role !== 'tool' || out[i].content.length <= 600) continue;
    out[i].content = `${out[i].content.slice(0, 500)}\n… [cut: too long ago]`; cut = true;
  }
  const first = out[0]?.role === 'system' ? 1 : 0;
  while (size() > max) {
    // From the oldest message up to the next thing a person said; the last thing said always stays.
    const next = out.findIndex((m, i) => i > first && m.role === 'user');
    if (next < 0) break;
    out.splice(first, next - first); cut = true;
  }
  for (let i = 0; i < 4 && size() > max; i++) {
    const m = out.reduce((a, b) => (b.content.length > a.content.length ? b : a));
    const keep = Math.max(1000, m.content.length - (size() - max) - 100);
    if (keep >= m.content.length) break;
    m.content = `${m.content.slice(0, Math.floor(keep * 0.6))}\n… [cut to fit] …\n${m.content.slice(-Math.floor(keep * 0.4))}`; cut = true;
  }
  return { messages: out, cut };
}

// ---- Whose turn it is ----
let front = 0;
const back = new Set();  // background requests running now
let line = Promise.resolve();
async function inTurn(signal) {
  let done;
  const before = line;
  line = new Promise((r) => { done = r; });
  await before;
  if (signal?.aborted) { done(); throw signal.reason ?? new Error('stopped'); }
  return done;
}

/** Yields { content } pieces, then { tool_calls } when tools were called. { restart: true }: background work was cut
 *  off for someone waiting and starts over, so what came before it is thrown away. */
export async function* stream(messages, { model, tools, signal, temperature, effort = 'none', maxTokens = ANSWER_MAX, waiting = true, images, json = false, where = '' }) {
  const m = await info(model);
  const think = m.reasoning && Boolean(effort) && effort !== 'none';
  const context = Math.min(config.local.context, m.context || config.local.context);
  const room = Math.min(maxTokens + (think ? THINK_ROOM : 0), Math.floor(context / 2));
  const offer = m.tools && tools?.length ? tools : null;
  const fitted = fit(convert(messages, images), offer, context, room, measured.get(m.name));
  if (fitted.cut) log('local-model', { message: `${m.name}: the conversation was longer than its ${context} tokens; the oldest of it was left out`, for: where });
  const body = {
    model: m.name, messages: fitted.messages, stream: true, keep_alive: KEEP,
    ...(offer && { tools: offer }), ...(m.reasoning && { think }), ...(json && { format: 'json' }),
    options: { num_ctx: context, num_predict: room, ...(Number.isFinite(temperature) && { temperature }) },
  };
  used.add(m.name);
  modelsUp.ollama(config.ollama.host, m.name); // unloaded when the assistant closes, not KEEP later
  if (waiting) {
    front++;
    for (const c of back) c.abort();
    try { await readAhead(body, signal); yield* run(body, signal, where); } finally { front--; }
    return;
  }
  const done = await inTurn(signal);
  try {
    for (;;) {
      while (front > 0) { signal?.throwIfAborted(); await sleep(100); }
      const ctrl = new AbortController();
      back.add(ctrl);
      try { yield* run(body, signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal, where); return; }
      catch (err) {
        if (!ctrl.signal.aborted || signal?.aborted) throw err;
        yield { restart: true };
      } finally { back.delete(ctrl); }
    }
  } finally { done(); }
}

// The instructions and tools are the same from reply to reply (about 24,000 tokens, half of a turn), but most models can
// only go back to a point Ollama saved, and it saves only at the end of what it was sent. So they are read once on
// their own: that end is saved, and every reply after starts from there. Found 2026-12-19 in Ollama's log: "forcing
// full prompt re-processing" on every reply. Again after the model was unloaded (run() clears it) or they change.
const ahead = new Map(); // model -> the instructions and tools it has read
async function readAhead(body, signal) {
  if (!body.tools || body.messages[0]?.role !== 'system') return;
  const key = body.messages[0].content + JSON.stringify(body.tools);
  if (key.length < 20_000 || ahead.get(body.model) === key) return;
  const res = await call('POST', 'api/chat', { ...body, stream: false, messages: [body.messages[0], { role: 'user', content: '.' }], options: { ...body.options, num_predict: 1 } }, signal);
  await text(res);
  ahead.set(body.model, key);
}

async function* run(body, outer, where) {
  const asked = Date.now();
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  if (outer?.aborted) stop();
  outer?.addEventListener('abort', stop, { once: true });
  let timer, stalled = 0, first = 0, wrote = false, end = null;
  const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => { stalled = ms; ctrl.abort(); }, ms); timer.unref?.(); };
  arm(FIRST_MS);
  const calls = [];
  try {
    const res = await call('POST', 'api/chat', body, ctrl.signal);
    res.setEncoding('utf8');
    let buf = '';
    for await (const piece of res) {
      buf += piece;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const row = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!row) continue;
        arm(GAP_MS);
        const d = JSON.parse(row);
        if (d.error) throw new Error(`${body.model}: ${d.error}`);
        for (const c of d.message?.tool_calls ?? []) calls.push({ id: c.id ?? '', function: { name: c.function.name, arguments: JSON.stringify(c.function.arguments ?? {}) } });
        if (!first && (d.message?.content || calls.length)) first = Date.now();
        if (d.message?.content) { if (d.message.content.trim()) wrote = true; yield { content: d.message.content }; }
        if (d.done) end = d;
      }
    }
  } catch (err) {
    if (stalled) throw new Error(`${body.model} on this PC went silent for ${Math.round(stalled / 1000)} seconds`);
    throw err;
  } finally { clearTimeout(timer); outer?.removeEventListener('abort', stop); ctrl.abort(); }
  if (!end) throw new Error(`${body.model} on this PC stopped partway`);
  if (end.load_duration > 1e9) ahead.delete(body.model); // it had been unloaded: what it had read is gone
  if (end.prompt_eval_count > 5000) measured.set(body.model, (JSON.stringify(body.messages).length + (body.tools ? JSON.stringify(body.tools).length : 0)) / end.prompt_eval_count * 0.92);
  // The same row OpenRouter calls log, at no cost, so the analytics count local answers too.
  log('spend', { model: `local:${body.model}`, provider: 'This PC', prompt: end.prompt_eval_count, completion: end.eval_count, cost: 0, ...(where && { for: where }), ms: Date.now() - asked, ...(first && { ttft: first - asked }), loadMs: Math.round((end.load_duration ?? 0) / 1e6), readMs: Math.round((end.prompt_eval_duration ?? 0) / 1e6) });
  if (!wrote && !calls.length) throw new Error(`${body.model} on this PC wrote nothing${end.done_reason === 'length' ? ' (it used all its room thinking)' : ''}`);
  if (calls.length) yield { tool_calls: calls };
}

/** One whole answer, no tools. Background unless waiting. */
export async function complete(messages, { model, maxTokens = 600, temperature, effort = 'none', signal, waiting = false, images, json, where } = {}) {
  let out = '';
  for await (const part of stream(messages, { model, maxTokens, temperature: typeof temperature === 'function' ? temperature() : temperature, effort, signal, waiting, images, json, where })) {
    if (part.restart) out = '';
    else if (part.content) out += part.content;
  }
  return out;
}
