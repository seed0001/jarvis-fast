import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { DATA_DIR, OWNER } from './config.js';
import { onLog } from './log.js';

// The analytics (Travis, 2026-12-18: "add analytics to his GUI and to his system. I want every single angle covered").
//
// The log (data/log.jsonl) is set aside at 20 MB and the one before it is lost, so it can't be the record. Here every
// row that is logged is counted as it happens into hour buckets, one file per day in data/analytics/<day>.json, kept
// for good. The first start reads what the log still holds (back to 2026-11-29), so the history is there from day one.
// Things too frequent for the log are counted straight in with note(): every sentence spoken (voice engine, characters,
// time to first sound), every line heard (ear, seconds of sound, time), every request from the window, and once a
// minute the assistant's own process (memory, processor time, how long the event loop froze) and its time online.
//
// A bucket is plain nested counters, so any range is the sum of its buckets (merge()):
//   talk     replies: by place, by person, by exact place, words in and out, tools used, reply time and time to first
//            sentence (histograms), stopped, failed, the model that wrote them
//   cost     OpenRouter: dollars, calls, tokens in and out, per model (with time and time to first token), per purpose
//            (replies, project workers, memory upkeep, the claim check...), per provider, money lost on empty answers
//   tools    every tool: calls, errors, stopped at the gate, time; acts: tool:action
//   gate     the approval gate: asked, approved, denied, went ahead unanswered, by tool
//   voice    lines heard and from whom, the ears (Groq, this PC, rate limits), time in calls, cut-offs, drops, speech
//            (per engine: sentences, characters, time to first sound, fallbacks), the window's mic
//   quality  claim checks (claims backed, contradicted, missing), revised replies, send-backs, loops cut, empty
//            answers, slow answers
//   mind     heartbeats, feelings fired, thoughts, background thinking, memory searches and upkeep, temperature
//   work     project steps, research reports, screen jobs, songs, plan (subscription) calls, the site, moderation
//   system   time online, starts, stops, crashes, errors by place, the PC watch, what was changed
//   proc     the assistant's own process: memory, processor time, event-loop freezes
//   rows     how many rows of each type were logged
// Histograms have fixed edges (EDGES, ms), so they add up too and a median or 95th percentile comes out of any range.
// Keys starting _max / _min keep the highest / lowest, _last the newest.

const DIR = path.join(DATA_DIR, 'analytics');
const STATE = path.join(DIR, 'state.json');
const LOG = path.join(DATA_DIR, 'log.jsonl');
const OLD_LOG = path.join(DATA_DIR, 'log.old.jsonl');
export const EDGES = [50, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 30000, 45000, 60000, 120000, 300000, 600000];

const p2 = (n) => String(n).padStart(2, '0');
export const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
export const dayStart = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const hourEnd = (t) => { const d = new Date(t); d.setMinutes(60, 0, 0); return d.getTime(); };
const file = (day) => path.join(DIR, `${day}.json`);
const key = (k) => String(k ?? '?').replace(/^_+/, '').slice(0, 90) || '?';
const clip = (s, n = 200) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const words = (s) => String(s ?? '').match(/\S+/g)?.length ?? 0;
export const placeKind = (w = '') => (/window/i.test(w) ? 'window' : /^voice/i.test(w) ? 'voice' : 'discord');

// ---- the store ----
const days = new Map(); // day -> { day, h: { hour: bucket } }
const dirty = new Set();
let state = { through: 0, spans: 0 }; // through: the newest logged row counted; spans: time online counted up to here
let started = false;

function loadDay(day) {
  let d = days.get(day);
  if (d) return d;
  try { d = JSON.parse(readFileSync(file(day), 'utf8')); } catch { d = null; }
  if (!d || typeof d.h !== 'object') d = { day, h: {} };
  days.set(day, d);
  return d;
}
function bucket(t) {
  const day = dayOf(t);
  dirty.add(day);
  return (loadDay(day).h[new Date(t).getHours()] ??= {});
}
const S = (o, k) => (o[k] ??= {});
const inc = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + (Number(n) || 0); };
const hi = (o, k, v) => { if (Number.isFinite(v) && (o[k] == null || v > o[k])) o[k] = v; };
const lo = (o, k, v) => { if (Number.isFinite(v) && (o[k] == null || v < o[k])) o[k] = v; };
function hist(o, k, v) {
  v = Number(v);
  if (!Number.isFinite(v) || v < 0) return;
  const h = (o[k] ??= { h: new Array(EDGES.length + 1).fill(0), n: 0, sum: 0 });
  let i = EDGES.findIndex((e) => v < e);
  if (i < 0) i = EDGES.length;
  h.h[i] = (h.h[i] ?? 0) + 1; h.n++; h.sum += v;
}
// A percentile out of a histogram (p: 0.5 the median, 0.95...), in ms; null when it's empty.
export function pct(h, p) {
  if (!h?.n) return null;
  const target = h.n * p;
  let seen = 0;
  for (let i = 0; i < h.h.length; i++) {
    const c = h.h[i] ?? 0;
    if (c && seen + c >= target) { const a = i ? EDGES[i - 1] : 0, b = EDGES[i] ?? a * 2; return Math.round(a + (b - a) * ((target - seen) / c)); }
    seen += c;
  }
  return null;
}
// b added into a (a is changed and returned).
export function merge(a, b) {
  for (const [k, v] of Object.entries(b ?? {})) {
    if (typeof v === 'number') {
      if (k.startsWith('_max')) hi(a, k, v); else if (k.startsWith('_min')) lo(a, k, v); else a[k] = (a[k] ?? 0) + v;
    } else if (Array.isArray(v)) { const t = (a[k] ??= []); for (let i = 0; i < v.length; i++) t[i] = (t[i] ?? 0) + (v[i] ?? 0); }
    else if (v && typeof v === 'object') {
      if (k === '_last') { if (!a._last || (v.t ?? 0) >= (a._last.t ?? 0)) a._last = v; } else merge((a[k] ??= {}), v);
    }
  }
  return a;
}

// Time that runs across hours (online, in a call): each hour gets its share.
function addSpan(sec, k, from, to) {
  if (!(to > from) || to - from > 40 * 864e5) return;
  for (let t = from; t < to;) { const end = Math.min(to, hourEnd(t)); inc(S(bucket(t), sec), k, end - t); t = end; }
}
const open = { up: null, call: null }; // since when the assistant has been online / in a call, not yet counted
let lastSeen = 0;
function close(what, at) {
  if (open[what] == null) return;
  if (what === 'up') addSpan('system', 'upMs', open.up, at); else addSpan('voice', 'callMs', open.call, at);
  open[what] = null;
}
// The rows that start and end those spans, followed without counting (rows already counted before a restart).
function follow(r) {
  if (r.type === 'ready') { open.up = r.time; open.call = null; }
  else if (r.type === 'exit') { open.up = null; open.call = null; }
  else if (r.type === 'voice-join' || r.type === 'voice-rejoin') open.call = r.time;
  else if (r.type === 'voice-leave' || r.type === 'voice-disconnected') open.call = null;
}

// What a model call was for: a reply, or the part of the assistant that asked (llm.js names the file).
const purpose = (r) => (r.for ? (/\.js$/.test(r.for) ? r.for.replace(/\.js$/, '') : 'reply') : r.where === 'complete' ? 'background' : 'reply');

// ---- one logged row into its hour ----
function ingest(r) {
  if (!r || typeof r.time !== 'number' || !r.type) return;
  const b = bucket(r.time);
  inc(S(b, 'rows'), key(r.type));
  const m = String(r.message ?? '');
  switch (r.type) {
    case 'turn': {
      const t = S(b, 'talk'), place = placeKind(r.where);
      inc(t, 'turns'); inc(S(t, 'place'), place); inc(S(t, 'who'), key(r.guest ?? OWNER)); inc(S(t, 'where'), key(r.where));
      if (r.guest) inc(t, 'guest');
      if (r.stopped) inc(t, 'stopped'); else if (r.error) inc(t, 'failed');
      inc(t, 'wordsIn', words(r.heard)); inc(t, 'wordsOut', words(r.text));
      const n = r.tools?.length ?? 0;
      if (n) { inc(t, 'withTools'); inc(t, 'toolCalls', n); }
      if (r.ms) { hist(t, 'ms', r.ms); hist(S(t, 'msBy'), place, r.ms); hi(t, '_maxMs', r.ms); }
      if (r.firstSentenceMs) hist(t, 'first', r.firstSentenceMs);
      if (r.model) inc(S(t, 'model'), key(r.model));
      for (const x of [].concat(r.temperature ?? [])) { const mi = S(b, 'mind'); inc(mi, 'tempN'); inc(mi, 'tempSum', x); hi(mi, '_maxTemp', x); lo(mi, '_minTemp', x); }
      break;
    }
    case 'claim-check': {
      const q = S(b, 'quality');
      if (!r.ok) { inc(q, 'checksFailed'); break; }
      if (!r.total) { inc(q, 'noClaims'); break; }
      inc(q, 'checks'); inc(q, 'claims', r.total); inc(q, 'supported', r.supported); inc(q, 'contradicted', r.contradicted); inc(q, 'missing', r.missing);
      inc(q, 'pctSum', r.pct); if (r.pct >= 80) inc(q, 'high'); else if (r.pct < 50) inc(q, 'low');
      if (r.contradicted) inc(q, 'repliesContradicted');
      if (r.revised) inc(q, 'revised');
      if (r.ms) hist(q, 'checkMs', r.ms);
      if (r.checkedBy) inc(S(q, 'checkedBy'), key(r.checkedBy));
      break;
    }
    case 'grounding': inc(S(b, 'quality'), 'revisions'); break;
    case 'nudge': inc(S(b, 'quality'), 'nudges'); break;
    case 'loop-cut': inc(S(b, 'quality'), 'loopCuts'); break;
    case 'slow': inc(S(b, 'quality'), 'slow'); break;
    case 'interrupted': inc(S(b, 'quality'), 'interrupted'); break;
    case 'blocked': inc(S(b, 'quality'), 'blocked'); inc(S(b, 'cost'), 'blockedUsd', r.cost); break;
    case 'spend': {
      const c = S(b, 'cost'), usd = Number(r.cost) || 0;
      inc(c, 'usd', usd); inc(c, 'calls'); inc(c, 'prompt', r.prompt); inc(c, 'completion', r.completion);
      const md = S(S(c, 'model'), key(r.model));
      inc(md, 'calls'); inc(md, 'usd', usd); inc(md, 'prompt', r.prompt); inc(md, 'completion', r.completion);
      if (r.cached) { inc(md, 'cached', r.cached); inc(c, 'cached', r.cached); }
      if (r.reasoning) { inc(md, 'reasoning', r.reasoning); inc(c, 'reasoning', r.reasoning); }
      if (r.ms) hist(md, 'ms', r.ms);
      if (r.ttft) hist(md, 'ttft', r.ttft);
      const w = S(S(c, 'for'), key(purpose(r)));
      inc(w, 'calls'); inc(w, 'usd', usd); inc(w, 'prompt', r.prompt); inc(w, 'completion', r.completion);
      if (r.cached) inc(w, 'cached', r.cached); // per purpose too: the voice replies' own cache rate (2026-12-20)
      if (r.provider) { const p = S(S(c, 'provider'), key(r.provider)); inc(p, 'calls'); inc(p, 'usd', usd); }
      break;
    }
    case 'tool': {
      const t = S(S(b, 'tools'), key(r.tool));
      inc(t, 'calls');
      if (r.gated) inc(t, 'gated');
      else {
        if (r.error || /^Error\b/.test(String(r.text ?? ''))) inc(t, 'errors');
        if (r.ms != null) { inc(t, 'ms', r.ms); inc(t, 'timed'); hi(t, '_maxMs', r.ms); }
      }
      if (r.guest) inc(t, 'guest');
      if (r.args?.action) inc(S(b, 'acts'), key(`${r.tool}:${r.args.action}`));
      break;
    }
    case 'reflex': {
      const g = S(b, 'gate');
      const what = /^asked:/.test(m) ? 'asked' : /^approve \(no answer/.test(m) ? 'timedOut' : /^approve/.test(m) ? 'approved' : /^den/.test(m) ? 'denied' : /^(redirect|instead)/.test(m) ? 'redirected' : /^answered from the window/.test(m) ? 'fromWindow' : 'other';
      inc(g, what);
      if (r.tool && (what === 'approved' || what === 'denied')) inc(S(S(g, 'tool'), key(r.tool)), what);
      break;
    }
    case 'decide': if (!/^decision engine/.test(m)) inc(S(b, 'gate'), 'decisions'); break;
    case 'heard': {
      const v = S(b, 'voice');
      inc(v, 'heard'); inc(S(v, 'who'), key(r.who)); inc(v, 'words', words(r.text));
      if (r.sttMs) hist(v, 'stt', r.sttMs);
      if (r.room) inc(v, 'room');
      if (r.stopped) inc(v, 'stops');
      if (r.music) inc(v, 'musicLines');
      break;
    }
    case 'hearing': { const v = S(b, 'voice'); if (/^heard on this PC/.test(m)) { inc(v, 'local'); hist(v, 'localMs', r.ms); } else inc(v, 'earMoves'); break; }
    case 'first-sentence': hist(S(b, 'voice'), 'first', r.ms); break;
    case 'gui-heard': { const v = S(b, 'voice'); inc(v, 'windowHeard'); inc(v, 'windowSeconds', r.seconds); if (r.ms) hist(v, 'stt', r.ms); break; }
    case 'gui-said': inc(S(b, 'voice'), 'windowSaid'); break;
    case 'voice-cut': inc(S(b, 'voice'), 'cuts'); break;
    case 'voice-cut-skipped': inc(S(b, 'voice'), 'cutsSkipped'); break;
    case 'voice-join': inc(S(b, 'voice'), 'joins'); if (r.channel) inc(S(S(b, 'voice'), 'channel'), key(r.channel)); close('call', r.time); open.call = r.time; break;
    case 'voice-leave': inc(S(b, 'voice'), 'leaves'); close('call', r.time); break;
    case 'voice-disconnected': inc(S(b, 'voice'), 'drops'); close('call', r.time); break;
    case 'voice-rejoin': inc(S(b, 'voice'), 'rejoins'); close('call', r.time); open.call = r.time; break;
    case 'tts-fallback': inc(S(b, 'voice'), 'ttsFallbacks'); break;
    case 'error': {
      const w = key(r.where ?? 'somewhere');
      // A Groq ear at its limit handing the line to the next one is counted with the ears, not as an error.
      if (w === 'hearing' && /rate limited/.test(m)) { inc(S(b, 'voice'), 'rateLimited'); break; }
      const s = S(b, 'system');
      inc(s, 'errors'); inc(S(s, 'errWhere'), w);
      S(S(s, 'errLast'), w)._last = { t: r.time, message: clip(m) };
      break;
    }
    case 'pressure': {
      const mi = S(b, 'mind');
      inc(mi, 'beats');
      if (r.fired) inc(S(mi, 'fired'), key(r.fired));
      if (r.uptake) inc(S(mi, 'uptake'), key(r.uptake));
      break;
    }
    case 'thought': { const mi = S(b, 'mind'); inc(mi, 'thoughts'); inc(S(mi, 'thoughtKind'), key(r.want ?? 'thought')); if (Number.isFinite(r.temperature)) { inc(mi, 'tempN'); inc(mi, 'tempSum', r.temperature); hi(mi, '_maxTemp', r.temperature); lo(mi, '_minTemp', r.temperature); } break; }
    case 'thinking': { const mi = S(b, 'mind'); if (r.thoughts != null) { inc(mi, 'passes'); inc(mi, 'passThoughts', r.thoughts); if (r.bringUp) inc(mi, 'bringUps'); } break; }
    case 'recall': {
      const mi = S(b, 'mind');
      const f = /searched by meaning in (\d+) ms: (\d+) kept/.exec(m);
      if (f) { inc(mi, 'searches'); hist(mi, 'searchMs', Number(f[1])); inc(mi, 'kept', Number(f[2])); if (Number(f[2])) inc(mi, 'searchesHit'); }
      else if (/^follow-up/.test(m)) inc(mi, 'followUps');
      break;
    }
    case 'memory': {
      const mi = S(b, 'mind');
      const f = /^consolidator pass in ([\d.]+)s: (\{.*\})/.exec(m);
      if (f) {
        inc(mi, 'upkeep'); inc(mi, 'upkeepMs', Number(f[1]) * 1000);
        try { const j = JSON.parse(f[2]); inc(mi, 'factsAdded', j.facts?.added); inc(mi, 'factsReinforced', j.facts?.reinforced); inc(mi, 'decayed', j.decay?.decayed); inc(mi, 'pruned', j.decay?.pruned); inc(mi, 'embedded', j.embeddings); } catch {}
      } else { const g = /^folded (\d+) messages/.exec(m); if (g) inc(mi, 'folded', Number(g[1])); }
      break;
    }
    case 'research-watch': inc(S(b, 'work'), 'watch'); break;
    case 'research': {
      const w = S(b, 'work');
      if (r.file) { inc(w, 'reports'); inc(w, 'reportMs', r.ms); inc(w, 'searches', r.searches); inc(w, 'papers', r.papers); inc(w, 'pages', r.pagesRead); inc(S(w, 'reportBy'), key(r.by ?? '?')); }
      else if (/spoke up/.test(m)) inc(w, 'spokeUp');
      break;
    }
    case 'subscription': {
      const e = S(S(S(b, 'work'), 'subs'), key(r.engine ?? '?'));
      if (r.ms != null) { inc(e, 'calls'); inc(e, 'ms', r.ms); inc(e, 'chars', r.chars); inc(S(e, 'for'), key(String(r.what ?? '?').replace(/\.js$/, ''))); }
      if (r.failures || /fail|couldn't|limit|waiting/i.test(m)) inc(e, 'trouble');
      break;
    }
    case 'slot': inc(S(S(b, 'work'), 'slot'), key(`${r.slot}: ${r.by ?? r.set ?? '?'}`)); break;
    case 'project-step': {
      const w = S(b, 'work');
      inc(S(w, 'steps'), r.outcome ? key(r.outcome) : /: started /.test(m) ? 'started' : 'other');
      if (r.outcome && r.project) inc(S(S(w, 'project'), key(r.project)), key(r.outcome));
      const f = / after (\d+) (min|s)\b/.exec(m);
      if (r.outcome === 'done' && f) inc(w, 'stepMs', Number(f[1]) * (f[2] === 'min' ? 60_000 : 1000));
      if (r.engine) inc(S(w, 'stepEngine'), key(r.engine));
      break;
    }
    case 'project-plan': inc(S(b, 'work'), 'plans'); break;
    case 'project-post': inc(S(b, 'work'), 'posts'); break;
    case 'screen': inc(S(b, 'work'), 'screen'); break;
    case 'hybrid': inc(S(b, 'work'), 'screenTries'); break;
    case 'screen-look': inc(S(b, 'work'), r.ok ? 'looks' : 'looksFailed'); break;
    case 'job-started': inc(S(b, 'work'), 'jobs'); break;
    case 'music': { const w = S(b, 'work'); if (m === 'song done') { inc(w, 'songs'); inc(w, 'songSeconds', r.seconds); } else if (m === 'playing') inc(w, 'plays'); else if (/^window:/.test(m)) inc(w, 'musicClicks'); break; }
    case 'site': { const w = S(b, 'work'); inc(w, 'site'); if (r.heard || r.said) inc(w, 'siteTalk'); if (r.game) inc(w, 'siteGames'); break; }
    case 'desk': inc(S(b, 'work'), 'desk'); break;
    case 'moderation': inc(S(S(b, 'work'), 'mod'), key(r.action ?? '?')); break;
    case 'guests': inc(S(S(b, 'work'), 'guests'), key(m || '?')); break;
    case 'machine': inc(S(S(b, 'system'), 'pc'), key(`${r.kind ?? '?'}: ${r.level ?? '?'}`)); break;
    case 'gateway': inc(S(b, 'system'), 'gateway'); break;
    case 'ready': inc(S(b, 'system'), 'starts'); close('up', lastSeen || r.time); close('call', lastSeen || r.time); open.up = r.time; break;
    case 'exit': {
      const s = S(b, 'system');
      if (r.why === 'process ended') { inc(s, 'stops'); if (r.code) inc(s, 'crashes'); }
      else if (/^SIGHUP/.test(String(r.why))) inc(s, 'windowClosed');
      close('up', r.time); close('call', r.time);
      break;
    }
    case 'restart': inc(S(b, 'system'), 'restarts'); break;
    case 'update': if (r.installed || r.to) inc(S(b, 'system'), 'updates'); break;
    case 'settings': case 'rules': case 'persona': case 'voice-set': inc(S(S(b, 'system'), 'changed'), key(r.type)); break;
  }
  if (r.time > lastSeen) lastSeen = r.time;
  if (r.time > state.through) state.through = r.time;
}

// ---- what the log doesn't hold: counted straight in ----
//   tts  { engine: 'fish' | 'edge', chars, bytes, ms (to first sound), failed }
//   stt  { engine: 'groq' | 'local', model, ms, seconds, failed }
//   gui  { ms, error }   a request from the window
export function note(kind, f = {}) {
  if (!started) return;
  try {
    const b = bucket(Date.now());
    if (kind === 'tts') {
      const e = S(S(S(b, 'voice'), 'tts'), key(f.engine));
      if (f.failed) { inc(e, 'failed'); return; }
      inc(e, 'n'); inc(e, 'chars', f.chars); inc(e, 'bytes', f.bytes);
      if (f.ms != null) hist(e, 'first', f.ms);
    } else if (kind === 'stt') {
      const e = S(S(S(b, 'voice'), 'ear'), key(f.engine));
      if (f.failed) { inc(e, 'failed'); return; }
      inc(e, 'n'); inc(e, 'seconds', f.seconds);
      if (f.ms != null) hist(e, 'ms', f.ms);
      if (f.model) inc(S(e, 'model'), key(f.model));
    } else if (kind === 'gui') {
      const w = S(S(b, 'system'), 'window');
      inc(w, 'requests'); if (f.error) inc(w, 'errors'); if (f.ms != null) { inc(w, 'ms', f.ms); hi(w, '_maxMs', f.ms); }
    }
  } catch {}
}

// ---- once a minute: time online and in the call so far, and the assistant's own process ----
let loop = null, lastCpu = null;
function tick() {
  const now = Date.now();
  if (open.up != null) { addSpan('system', 'upMs', open.up, now); open.up = now; }
  if (open.call != null) { addSpan('voice', 'callMs', open.call, now); open.call = now; }
  state.spans = now;
  try {
    const p = S(bucket(now), 'proc'), mem = process.memoryUsage(), cpu = process.cpuUsage(lastCpu ?? undefined);
    lastCpu = process.cpuUsage();
    inc(p, 'n'); inc(p, 'rss', mem.rss); hi(p, '_maxRss', mem.rss); inc(p, 'heap', mem.heapUsed); hi(p, '_maxHeap', mem.heapUsed);
    inc(p, 'cpuMs', (cpu.user + cpu.system) / 1000);
    if (loop) {
      // How long the event loop was held up: its worst freeze this minute (Discord voice needs it every 20 ms).
      const worst = loop.max / 1e6, mean = loop.mean / 1e6;
      if (Number.isFinite(worst)) { hist(p, 'lag', worst); hi(p, '_maxLag', worst); inc(p, 'lagMean', Number.isFinite(mean) ? mean : 0); if (worst >= 100) inc(p, 'freezes'); }
      loop.reset();
    }
  } catch {}
}

function flush() {
  if (!dirty.size) return;
  try {
    mkdirSync(DIR, { recursive: true });
    for (const day of [...dirty]) {
      const d = days.get(day);
      if (!d) continue;
      const tmp = `${file(day)}.tmp`;
      writeFileSync(tmp, JSON.stringify(d));
      renameSync(tmp, file(day));
    }
    dirty.clear();
    writeFileSync(STATE, JSON.stringify(state));
  } catch {}
  // Days read for a long range are let go again; the last weeks stay in memory.
  if (days.size > 160) { const keep = dayOf(Date.now() - 45 * 864e5); for (const k of [...days.keys()]) if (k < keep && !dirty.has(k)) days.delete(k); }
}

// The log as it stands, read once at start: rows newer than the last one counted go in; older ones are only followed
// for the spans they open. The first start counts everything the log still holds.
function catchUp() {
  for (const f of [OLD_LOG, LOG]) {
    if (!existsSync(f)) continue;
    let text = '';
    try { text = readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line) continue;
      const t = /"time":(\d+)/.exec(line.slice(0, 90));
      const old = t && Number(t[1]) <= state.through;
      if (old && !/"type":"(ready|exit|voice-(join|leave|rejoin|disconnected))"/.test(line.slice(0, 40))) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (r.time <= state.through) { follow(r); if (r.time > lastSeen) lastSeen = r.time; } else ingest(r);
    }
  }
  // Time already counted by the last run's minute ticks isn't counted again.
  const counted = Math.max(state.spans, 0);
  for (const k of ['up', 'call']) if (open[k] != null && open[k] < counted) open[k] = counted;
}

/** Starts the counting. Called once, before anything else is logged (index.js). */
export function start() {
  if (started) return;
  started = true;
  try { mkdirSync(DIR, { recursive: true }); } catch {}
  try { state = { through: 0, spans: 0, ...JSON.parse(readFileSync(STATE, 'utf8')) }; } catch {}
  try { catchUp(); } catch {}
  // The run before this one is over (this process is the new one): what it left open ends at its last row.
  close('up', lastSeen); close('call', lastSeen);
  open.up = Date.now();
  onLog((row) => { try { ingest(row); } catch {} });
  try { loop = monitorEventLoopDelay({ resolution: 10 }); loop.enable(); } catch {}
  lastCpu = process.cpuUsage();
  setInterval(tick, 60_000).unref();
  setInterval(flush, 15_000).unref();
  process.on('exit', () => { try { tick(); flush(); } catch {} });
  flush();
}

// ---- reading it back ----
/** The days that have anything, oldest first. */
export function daysKept() {
  const out = new Set(days.keys());
  try { for (const f of readdirSync(DIR)) { const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f); if (m) out.add(m[1]); } } catch {}
  return [...out].filter((d) => Object.keys(loadDay(d).h).length).sort();
}
const nextDay = (day) => dayOf(dayStart(day) + 30 * 3600_000);
/** from, to: days ('2026-12-18'), both included. -> { total, days: [{ day, total, hours: { h: bucket } }] } */
export function range(from, to) {
  const out = { total: {}, days: [] };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return out;
  for (let day = from, i = 0; day <= to && i < 3700; day = nextDay(day), i++) {
    const cached = days.get(day);
    if (!cached && !existsSync(file(day))) { out.days.push({ day, total: {}, hours: {} }); continue; }
    const d = loadDay(day);
    const total = {};
    for (const h of Object.values(d.h)) merge(total, h);
    merge(out.total, total);
    out.days.push({ day, total, hours: d.h });
  }
  return out;
}
export const startedAt = Date.now();
export const _test = { ingest, merge, flush, catchUp, state: () => state };
