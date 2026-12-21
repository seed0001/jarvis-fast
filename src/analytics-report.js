import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, OWNER, NAME, config } from './config.js';
import * as a from './analytics.js';
import * as machine from './machine.js';

// The analytics read back (analytics.js counts them): view() is what the window's Analytics area draws, analyticsTool()
// is the same numbers in words for the assistant itself, csv() is the day-by-day table to save. On top of the counted
// buckets it adds what only exists live: the OpenRouter balance (asked of OpenRouter, kept five minutes), the PC's
// power draw from the sensors' history (machine.js), and how big the records are on disk.

const DIR = path.join(DATA_DIR, 'analytics');
const SETTINGS = path.join(DIR, 'settings.json');

// kwhPrice: what a kilowatt-hour costs the owner, in dollars; none until they give it (then energy is shown in money too).
export function settings() { try { return { kwhPrice: null, ...JSON.parse(readFileSync(SETTINGS, 'utf8')) }; } catch { return { kwhPrice: null }; } }
export function setSettings(s = {}) {
  const now = settings();
  if ('kwhPrice' in s) { const p = Number(s.kwhPrice); now.kwhPrice = s.kwhPrice === null || s.kwhPrice === '' || !Number.isFinite(p) || p <= 0 ? null : p; }
  mkdirSync(DIR, { recursive: true });
  writeFileSync(SETTINGS, JSON.stringify(now, null, 1));
  return now;
}

// ---- ranges ----
const shift = (day, n) => { const [y, m, d] = day.split('-').map(Number); return a.dayOf(new Date(y, m - 1, d + n).getTime()); };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const NAMES = { today: 'today', yesterday: 'yesterday', week: 'the last 7 days', month: 'the last 30 days', quarter: 'the last 90 days', all: 'all time' };
export function resolve({ range = 'today', from, to } = {}) {
  const today = a.dayOf(Date.now());
  if (DAY.test(String(from ?? ''))) {
    const end = DAY.test(String(to ?? '')) ? to : from;
    return from <= end ? { name: 'custom', from, to: end, label: from === end ? from : `${from} to ${end}` } : { name: 'custom', from: end, to: from, label: `${end} to ${from}` };
  }
  switch (range) {
    case 'yesterday': return { name: 'yesterday', from: shift(today, -1), to: shift(today, -1), label: NAMES.yesterday };
    case 'week': return { name: 'week', from: shift(today, -6), to: today, label: NAMES.week };
    case 'month': return { name: 'month', from: shift(today, -29), to: today, label: NAMES.month };
    case 'quarter': return { name: 'quarter', from: shift(today, -89), to: today, label: NAMES.quarter };
    case 'all': { const first = a.daysKept()[0] ?? today; return { name: 'all', from: first, to: today, label: `all time (since ${first})` }; }
    default: return { name: 'today', from: today, to: today, label: NAMES.today };
  }
}

// ---- the OpenRouter balance ----
let creditCache = null, creditAsk = null;
async function credits(waitMs = 2500) {
  if (!config.openrouter.apiKey) return null;
  if (creditCache && Date.now() - creditCache.at < 5 * 60_000) return creditCache.v;
  creditAsk ??= (async () => {
    let v;
    try {
      const r = await fetch('https://openrouter.ai/api/v1/credits', { headers: { Authorization: `Bearer ${config.openrouter.apiKey}` }, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`OpenRouter answered ${r.status}`);
      const d = (await r.json()).data ?? {};
      const total = Number(d.total_credits), used = Number(d.total_usage);
      if (!Number.isFinite(total) || !Number.isFinite(used)) throw new Error('OpenRouter sent no balance');
      v = { total, used, left: total - used, at: Date.now() };
    } catch (err) { v = { error: err.message, at: Date.now() }; }
    creditCache = { at: Date.now(), v };
    creditAsk = null;
    return v;
  })();
  return Promise.race([creditAsk, new Promise((r) => setTimeout(() => r(creditCache?.v ?? null), waitMs))]);
}

// ---- the PC's power, from the sensors' history ----
// Only what the sensors read: the graphics card's whole draw and the processor's (when it can be read). Not the
// monitors, drives, fans or what the power supply loses, so the wall draws more than this. The PC's history starts
// when its watch did (machine.js), and covers the PC whatever it was doing, not only the assistant.
const WHOLE = /\|Power\|(GPU Package|Package)$/;
function power(from, to, hourly) {
  let items;
  try { items = machine.nowData().items.filter((i) => i.type === 'Power' && WHOLE.test(i.key)); } catch { return null; }
  const parts = [], unread = [], by = new Map();
  let first = Infinity;
  for (const i of items) {
    let rows, step;
    try { ({ rows, step } = machine.series(i.key, from, to)); } catch { continue; }
    if (!rows.length) continue;
    let wh = 0, peak = 0, sum = 0, covered = 0;
    const mine = new Map();
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      // Each reading stands for the time until the next one, never more than its own step (the PC off leaves a gap).
      const dt = k + 1 < rows.length ? Math.min(rows[k + 1].t - r.t, step) : 0;
      const e = (r.v * dt) / 3.6e6;
      wh += e; sum += r.v * dt; covered += dt;
      if ((r.mx ?? r.v) > peak) peak = r.mx ?? r.v;
      const slot = hourly ? Math.floor(r.t / 36e5) * 36e5 : a.dayStart(a.dayOf(r.t));
      mine.set(slot, (mine.get(slot) ?? 0) + e);
    }
    if (!(wh > 0)) { unread.push(i.label); continue; }
    if (rows[0].t < first) first = rows[0].t;
    for (const [s, e] of mine) by.set(s, (by.get(s) ?? 0) + e);
    parts.push({ label: i.hw, wh, avgW: covered ? sum / covered : 0, peakW: peak, hours: covered / 36e5 });
  }
  if (!parts.length && !unread.length) return null;
  const wh = parts.reduce((s, p) => s + p.wh, 0);
  const price = settings().kwhPrice;
  return { wh, parts, unread, since: Number.isFinite(first) ? first : null, by: [...by].sort((x, y) => x[0] - y[0]), cost: price ? (wh / 1000) * price : null, price };
}

// ---- how big the records are ----
const size = (f) => { try { return statSync(f).size; } catch { return 0; } };
function store() {
  let files = 0, bytes = 0;
  try { for (const f of readdirSync(DIR)) { files++; bytes += size(path.join(DIR, f)); } } catch {}
  return { days: a.daysKept().length, analyticsBytes: bytes, logBytes: size(path.join(DATA_DIR, 'log.jsonl')), oldLogBytes: size(path.join(DATA_DIR, 'log.old.jsonl')), memoryBytes: size(path.join(DATA_DIR, 'memory.db')), auditBytes: size(path.join(DATA_DIR, 'audit.jsonl')), pcBytes: size(path.join(DATA_DIR, 'machine', 'metrics.db')) };
}

// ---- what the window draws ----
export async function view(q = {}) {
  const r = resolve(q);
  const cur = a.range(r.from, r.to);
  const n = cur.days.length;
  const prev = r.name === 'all' ? null : a.range(shift(r.from, -n), shift(r.from, -1)).total;
  const hourly = n <= 2;
  const per = hourly ? 'hour' : n > 120 ? 'week' : 'day';
  const series = [];
  if (hourly) for (const d of cur.days) for (let h = 0; h < 24; h++) series.push({ t: a.dayStart(d.day) + h * 36e5, b: d.hours[h] ?? {} });
  else if (per === 'day') for (const d of cur.days) series.push({ t: a.dayStart(d.day), b: d.total });
  else for (let i = 0; i < n; i += 7) { const b = {}; for (const d of cur.days.slice(i, i + 7)) a.merge(b, d.total); series.push({ t: a.dayStart(cur.days[i].day), b }); }
  // When in the week things happen: replies and lines heard, weekday by hour.
  const heat = { turns: Array.from({ length: 7 }, () => new Array(24).fill(0)), heard: Array.from({ length: 7 }, () => new Array(24).fill(0)), usd: Array.from({ length: 7 }, () => new Array(24).fill(0)) };
  for (const d of cur.days) {
    const wd = new Date(a.dayStart(d.day)).getDay();
    for (const [h, b] of Object.entries(d.hours)) { heat.turns[wd][h] += b.talk?.turns ?? 0; heat.heard[wd][h] += b.voice?.heard ?? 0; heat.usd[wd][h] += b.cost?.usd ?? 0; }
  }
  const from = a.dayStart(r.from), to = Math.min(Date.now(), a.dayStart(shift(r.to, 1)));
  const mem = process.memoryUsage();
  return {
    range: { ...r, days: n, fromMs: from, toMs: to }, per, total: cur.total, prev, series, heat, edges: a.EDGES,
    power: power(from, to, hourly), credits: await credits(), settings: settings(), first: a.daysKept()[0] ?? null,
    now: { started: a.startedAt, rss: mem.rss, heap: mem.heapUsed, model: config.openrouter.model, owner: OWNER, name: NAME },
    store: store(),
  };
}

// ---- the same in words (the assistant's own tool) ----
const money = (n) => (!n ? '$0' : n >= 1 ? `$${n.toFixed(2)}` : n >= 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(4)}`);
const num = (n) => Math.round(n ?? 0).toLocaleString('en-US');
const secs = (ms) => (ms == null ? 'no data' : ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 60_000).toFixed(1)} min`);
const dur = (ms) => { const m = Math.round((ms ?? 0) / 60_000); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${(m / 1440).toFixed(1)} days`; };
const top = (o, n = 8, f = (v) => v) => Object.entries(o ?? {}).sort((x, y) => f(y[1]) - f(x[1])).slice(0, n);
const share = (x, of) => (of ? `${Math.round((x / of) * 100)}%` : '0%');
const short = (m) => String(m).replace(/^~/, '');
const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);
const list = (rows) => rows.join('; ') || 'none';
const FOR = { reply: 'replies', background: 'background work (not itemised before 2026-12-18)', brain: 'follow-up lines from memory', grounding: 'the claim check and revised replies', consolidator: 'memory upkeep', mind: 'the pressure and journal', intake: 'reading the room', scholar: 'research reports', projects: 'project workers', thinking: 'background thinking', slots: 'reply slots', 'site-link': 'the AI Evolution site', music: 'writing songs', memory: 'the running summary', desk: 'Amy\'s desk', screen: 'the screen', guests: 'guests', moderation: 'the server', recall: 'memory search' };
export const purposeName = (k) => FOR[k] ?? k;

const SECTIONS = {
  cost(t, v) {
    const c = t.cost ?? {}, turns = t.talk?.turns ?? 0, out = [];
    out.push(`OpenRouter, ${v.range.label}: ${money(c.usd)} over ${num(c.calls)} model calls. Tokens: ${num(c.prompt)} in, ${num(c.completion)} out${c.cached ? `, ${num(c.cached)} read from cache (${Math.round((100 * c.cached) / Math.max(1, c.prompt))}% of what went in)` : ''}${c.reasoning ? `, ${num(c.reasoning)} spent thinking` : ''}.`);
    if (v.prev) out.push(`The same length of time before that: ${money(v.prev.cost?.usd)} over ${num(v.prev.cost?.calls)} calls.`);
    if (v.range.days > 1) out.push(`That is ${money((c.usd ?? 0) / v.range.days)} a day on average.`);
    if (turns) out.push(`Per reply: ${money((c.usd ?? 0) / turns)} (everything spent, over ${num(turns)} replies).`);
    out.push(`By model: ${list(top(c.model, 8, (m) => m.usd).map(([k, m]) => `${short(k)} ${money(m.usd)} (${num(m.calls)} calls, ${num(m.prompt)} in / ${num(m.completion)} out${m.ms ? `, median ${secs(a.pct(m.ms, 0.5))}` : ''})`))}.`);
    out.push(`What it went on: ${list(top(c.for, 12, (m) => m.usd).map(([k, m]) => `${purposeName(k)} ${money(m.usd)} (${num(m.calls)} calls${m.cached ? `, ${Math.round((100 * m.cached) / Math.max(1, m.prompt))}% from cache` : ''})`))}.`);
    if (c.provider) out.push(`By provider: ${list(top(c.provider, 8, (m) => m.usd).map(([k, m]) => `${k} ${money(m.usd)} (${num(m.calls)})`))}.`);
    if (c.blockedUsd) out.push(`Charged for empty answers: ${money(c.blockedUsd)} (${num(t.quality?.blocked)} of them).`);
    const cr = v.credits;
    out.push(cr?.left != null ? `OpenRouter balance right now: ${money(cr.left)} left of ${money(cr.total)} bought (${money(cr.used)} used on the whole account, by everything that uses this key).` : `OpenRouter balance: couldn't be read${cr?.error ? ` (${cr.error})` : ''}.`);
    if (v.range.days > 1 && v.range.days <= 45) out.push(`Day by day: ${list(v.series.filter((s) => s.b.cost?.usd).map((s) => `${a.dayOf(s.t)} ${money(s.b.cost.usd)}`))}.`);
    const searches = (t.tools?.web_search?.calls ?? 0) + (t.work?.searches ?? 0);
    out.push(`Other paid or limited services: ${num(searches)} web searches (Tavily: ${num(t.tools?.web_search?.calls)} asked for, ${num(t.work?.searches)} inside research reports); ${list(Object.entries(t.voice?.tts ?? {}).map(([e, x]) => `${e === 'fish' ? 'Fish Audio' : 'the neural voice (free)'} spoke ${num(x.n)} sentences, ${num(x.chars)} characters`))}; plan calls (ChatGPT / Claude subscriptions, no per-call charge): ${list(Object.entries(t.work?.subs ?? {}).map(([e, x]) => `${e} ${num(x.calls)}`))}.`);
    out.push(SECTIONS.power(t, v));
    return out.join('\n');
  },
  power(t, v) {
    const p = v.power;
    if (!p) return 'The PC\'s power: no readings for this time.';
    return `The PC's power over that time, from its sensors (${list(p.parts.map((x) => `${x.label} ${(x.wh / 1000).toFixed(2)} kWh, average ${Math.round(x.avgW)} W, peak ${Math.round(x.peakW)} W`))}): ${(p.wh / 1000).toFixed(2)} kWh${p.cost != null ? `, ${money(p.cost)} at $${p.price} a kWh` : ' (no electricity price is set, so no dollar figure: analytics set_power_price sets it)'}.${p.unread.length ? ` Can't be read: ${p.unread.join(', ')}.` : ''} This is the whole PC's graphics card and processor whatever they were doing, not the wall draw and not only me${p.since && p.since > v.range.fromMs + 36e5 ? `; the PC's readings only go back to ${new Date(p.since).toLocaleString('en-US')}` : ''}.`;
  },
  talk(t, v) {
    const k = t.talk ?? {};
    if (!k.turns) return `Replies, ${v.range.label}: none.`;
    return [
      `Replies, ${v.range.label}: ${num(k.turns)}${v.prev ? ` (${num(v.prev.talk?.turns)} in the time before)` : ''}. By place: ${list(top(k.place).map(([p, n]) => `${p} ${num(n)}`))}. To whom: ${list(top(k.who).map(([p, n]) => `${p} ${num(n)}`))}.`,
      `Where exactly: ${list(top(k.where, 10).map(([p, n]) => `${p} ${num(n)}`))}.`,
      `Words: ${num(k.wordsIn)} said to me, ${num(k.wordsOut)} said back (${Math.round((k.wordsOut ?? 0) / k.turns)} a reply).`,
      `Reply time: median ${secs(a.pct(k.ms, 0.5))}, 95% under ${secs(a.pct(k.ms, 0.95))}, slowest ${secs(k._maxMs)}; first sentence after ${secs(a.pct(k.first, 0.5))} (median).${k.msBy ? ` By place: ${list(Object.entries(k.msBy).map(([p, h]) => `${p} ${secs(a.pct(h, 0.5))}`))}.` : ''}`,
      `${num(k.withTools)} replies used tools (${num(k.toolCalls)} calls); ${num(k.stopped)} were stopped partway, ${num(k.failed)} failed.`,
      `Written by: ${list(top(k.model).map(([m, n]) => `${short(m)} ${num(n)}`))}.`,
    ].join('\n');
  },
  tools(t, v) {
    const all = Object.entries(t.tools ?? {});
    if (!all.length) return `Tools, ${v.range.label}: none called.`;
    const calls = all.reduce((s, [, x]) => s + x.calls, 0), errs = all.reduce((s, [, x]) => s + (x.errors ?? 0), 0), gated = all.reduce((s, [, x]) => s + (x.gated ?? 0), 0);
    const g = t.gate ?? {};
    return [
      `Tools, ${v.range.label}: ${num(calls)} calls across ${all.length} tools; ${num(errs)} ended in an error (${share(errs, calls)}), ${num(gated)} were stopped before running.`,
      `Most used: ${list(top(t.tools, 15, (x) => x.calls).map(([k, x]) => `${k} ${num(x.calls)}${x.errors ? ` (${num(x.errors)} errors)` : ''}${x.timed ? `, avg ${secs(x.ms / x.timed)}` : ''}`))}.`,
      `Most errors: ${list(top(t.tools, 6, (x) => x.errors ?? 0).filter(([, x]) => x.errors).map(([k, x]) => `${k} ${num(x.errors)} of ${num(x.calls)}`))}.`,
      `Slowest on average: ${list(all.filter(([, x]) => x.timed).sort((x, y) => y[1].ms / y[1].timed - x[1].ms / x[1].timed).slice(0, 6).map(([k, x]) => `${k} ${secs(x.ms / x.timed)} (longest ${secs(x._maxMs)})`))}.`,
      `Most used actions: ${list(top(t.acts, 12).map(([k, n]) => `${k} ${num(n)}`))}.`,
      `The approval gate: asked ${OWNER} ${num(g.asked)} times; ${num(g.approved)} approved, ${num(g.denied)} denied, ${num(g.timedOut)} went ahead with no answer in time.`,
    ].join('\n');
  },
  voice(t, v) {
    const x = t.voice ?? {};
    const tts = Object.entries(x.tts ?? {}), ear = Object.entries(x.ear ?? {});
    return [
      `Voice, ${v.range.label}: ${dur(x.callMs)} in calls (${num(x.joins)} joins, ${num(x.drops)} drops); ${num(x.heard)} lines heard, ${num(x.words)} words. From: ${list(top(x.who, 10).map(([p, n]) => `${p} ${num(n)}`))}.`,
      `Hearing: median ${secs(a.pct(x.stt, 0.5))} a line, 95% under ${secs(a.pct(x.stt, 0.95))}. ${num(x.local)} lines were heard on this PC because Groq couldn't (${share(x.local, x.heard)}); Groq said it was at its limit ${num(x.rateLimited)} times.${ear.length ? ` Since 2026-12-18 by ear: ${list(ear.map(([e, y]) => `${e} ${num(y.n)} lines, ${dur((y.seconds ?? 0) * 1000)} of sound, median ${secs(a.pct(y.ms, 0.5))}${y.failed ? `, ${num(y.failed)} failed` : ''}`))}.` : ''}`,
      `First sentence spoken ${secs(a.pct(x.first, 0.5))} after ${OWNER} stopped talking (median; 95% under ${secs(a.pct(x.first, 0.95))}).`,
      `Speaking: ${tts.length ? list(tts.map(([e, y]) => `${e === 'fish' ? 'Fish Audio' : 'the neural voice'} ${num(y.n)} sentences, ${num(y.chars)} characters, first sound after ${secs(a.pct(y.first, 0.5))}${y.failed ? `, ${num(y.failed)} failed` : ''}`)) : 'counted from 2026-12-18 on'}; fell back from Fish to the neural voice ${num(x.ttsFallbacks)} times.`,
      `Cut off ${num(x.cuts)} times by someone talking over me (${num(x.cutsSkipped)} more left alone); the window's mic heard ${num(x.windowHeard)} lines.`,
    ].join('\n');
  },
  quality(t, v) {
    const q = t.quality ?? {};
    return [
      `Quality, ${v.range.label}: ${num(q.checks)} replies claim-checked, ${q.checks ? Math.round(q.pctSum / q.checks) : 0}% of their claims backed by what I was given on average (${num(q.supported)} of ${num(q.claims)} claims backed, ${num(q.contradicted)} contradicted, ${num(q.missing)} not in what I was given).`,
      `${num(q.high)} replies were 80% backed or better, ${num(q.low)} under 50%, ${num(q.repliesContradicted)} had a contradicted claim; ${num(q.revised)} were revised before being said.`,
      `Sent back to act instead of announcing: ${num(q.nudges)}; loops cut: ${num(q.loopCuts)}; empty answers from the model: ${num(q.blocked)}; answers that went silent and were retried: ${num(q.slow)}.`,
      `Replies stopped partway: ${num(t.talk?.stopped)}; failed: ${num(t.talk?.failed)}; errors logged: ${num(t.system?.errors)}.`,
    ].join('\n');
  },
  mind(t, v) {
    const m = t.mind ?? {};
    return [
      `Mind, ${v.range.label}: temperature averaged ${m.tempN ? (m.tempSum / m.tempN).toFixed(2) : 'no data'} (from ${m._minTemp?.toFixed(2) ?? '?'} to ${m._maxTemp?.toFixed(2) ?? '?'}).`,
      `Feelings that fired: ${list(top(m.fired, 10).map(([k, n]) => `${k} ${num(n)}`))}.`,
      `${num(m.thoughts)} journal thoughts; ${num(m.passes)} background thinking passes (${num(m.passThoughts)} thoughts, ${num(m.bringUps)} things to bring up).`,
      `Memory: ${num(m.searches)} searches by meaning (median ${secs(a.pct(m.searchMs, 0.5))}, ${num(m.searchesHit)} found something), ${num(m.followUps)} follow-up lines from them; ${num(m.upkeep)} upkeep passes: ${num(m.factsAdded)} facts added, ${num(m.factsReinforced)} reinforced, ${num(m.pruned)} pruned, ${num(m.embedded)} lines indexed.`,
    ].join('\n');
  },
  work(t, v) {
    const w = t.work ?? {}, st = w.steps ?? {};
    return [
      `Work, ${v.range.label}: project steps ${num(st.done)} done, ${num(st.failed)} failed, ${num(st.started)} started (${dur(w.stepMs)} of worker time on finished steps); ${num(w.plans)} plans, ${num(w.posts)} updates posted. By project: ${list(top(w.project, 8, (x) => (x.done ?? 0) + (x.failed ?? 0)).map(([k, x]) => `${k} ${num(x.done)} done${x.failed ? `, ${num(x.failed)} failed` : ''}`))}.`,
      `Research: ${num(w.reports)} reports (${num(w.searches)} searches, ${num(w.papers)} papers, ${num(w.pages)} pages read, ${dur(w.reportMs)} of work); the room was weighed for a subject ${num(w.watch)} times.`,
      `Screen: ${num(w.screen)} screen events, ${num(w.looks)} looks (${num(w.looksFailed)} failed), ${num(w.jobs)} background jobs started.`,
      `Music: ${num(w.songs)} songs made (${dur((w.songSeconds ?? 0) * 1000)} of music), ${num(w.plays)} plays.`,
      `Plan calls: ${list(Object.entries(w.subs ?? {}).map(([e, x]) => `${e} ${num(x.calls)} (${dur(x.ms)}, ${num(x.trouble)} with trouble)`))}.`,
      `The site: ${num(w.site)} events (${num(w.siteTalk)} talk, ${num(w.siteGames)} games). Server: ${list(top(w.mod, 8).map(([k, n]) => `${k} ${num(n)}`))}. Guests: ${list(top(w.guests, 6).map(([k, n]) => `${k} ${num(n)}`))}.`,
    ].join('\n');
  },
  system(t, v) {
    const s = t.system ?? {}, p = t.proc ?? {}, span = v.range.toMs - v.range.fromMs;
    return [
      `System, ${v.range.label}: online ${dur(s.upMs)} of ${dur(span)} (${share(s.upMs ?? 0, span)}); ${num(s.starts)} starts, ${num(s.restarts)} asked-for restarts, ${num(s.crashes)} crashes, ${num(s.gateway)} Discord reconnects.`,
      `Errors: ${num(s.errors)}. By place: ${list(top(s.errWhere, 10).map(([k, n]) => `${k} ${num(n)}`))}.`,
      p.n ? `My own process: memory ${bytes(p.rss / p.n)} on average (peak ${bytes(p._maxRss)}), ${dur(p.cpuMs)} of processor time, worst freeze ${secs(p._maxLag)}, ${num(p.freezes)} minutes with a freeze over 100 ms.` : 'My own process is measured from 2026-12-18 on.',
      `The PC watch noted: ${list(top(s.pc, 8).map(([k, n]) => `${k} ${num(n)}`))}. Changed: ${list(top(s.changed, 6).map(([k, n]) => `${k} ${num(n)}`))}.`,
      `Records: ${v.store.days} days of analytics (${bytes(v.store.analyticsBytes)}), the log ${bytes(v.store.logBytes)}, memory ${bytes(v.store.memoryBytes)}, the audit log ${bytes(v.store.auditBytes)}, the PC's history ${bytes(v.store.pcBytes)}.`,
    ].join('\n');
  },
};

export const ANALYTICS_TOOL = { type: 'function', function: {
  name: 'analytics',
  description: `Your analytics: the counted record of everything you do, kept by the hour for good (data/analytics; the same numbers ${OWNER} sees in your window's Analytics area). cost: what you cost on OpenRouter in dollars (by model, by what it was spent on, per reply, day by day, the balance left), the other paid services, and the PC's power. talk: replies by place and person, words, reply times. tools: every tool's calls, errors and time, and the approval gate. voice: time in calls, lines heard and from whom, the ears, speaking. quality: the claim checks, send-backs, loops, empty answers. mind: temperature, feelings fired, thinking, memory. work: projects, research, screen, music, plan calls, the site, the server. system: time online, restarts, crashes, errors, your own process, how big the records are. summary: the main numbers of all of them. days: one line per day. set_power_price: what a kilowatt-hour costs ${OWNER} (price), so the PC's power is given in dollars. When ${OWNER} asks what you cost, how much you were used, how fast or how reliable you are, or anything else that is a number about you, call this and say what it says; never estimate or make a figure up.`,
  parameters: { type: 'object', properties: {
    action: { type: 'string', enum: ['summary', 'cost', 'talk', 'tools', 'voice', 'quality', 'mind', 'work', 'system', 'power', 'days', 'set_power_price'] },
    range: { type: 'string', enum: ['today', 'yesterday', 'week', 'month', 'quarter', 'all'], description: 'The time (default today). week, month, quarter: the last 7, 30, 90 days including today.' },
    from: { type: 'string', description: 'Instead of range: the first day, as 2026-12-17' },
    to: { type: 'string', description: 'With from: the last day (default: the same day)' },
    price: { type: 'number', description: 'set_power_price: dollars per kilowatt-hour, e.g. 0.14' },
  }, required: ['action'] },
} };

export async function analyticsTool({ action = 'summary', range, from, to, price } = {}) {
  if (action === 'set_power_price') {
    const s = setSettings({ kwhPrice: price });
    return s.kwhPrice ? `Electricity is now counted at $${s.kwhPrice} a kilowatt-hour.` : 'Error: give price, dollars per kilowatt-hour (e.g. 0.14).';
  }
  const v = await view({ range, from, to });
  const t = v.total;
  if (!Object.keys(t).length) return `Nothing is recorded for ${v.range.label}. The record starts ${v.first ?? 'today'}.`;
  if (action === 'days') {
    const rows = a.range(v.range.from, v.range.to).days.slice(-62).map((d) => `${d.day}: ${num(d.total.talk?.turns)} replies, ${money(d.total.cost?.usd)}, ${num(d.total.voice?.heard)} lines heard, ${dur(d.total.voice?.callMs)} in calls, ${num(Object.values(d.total.tools ?? {}).reduce((s, x) => s + x.calls, 0))} tool calls, ${num(d.total.system?.errors)} errors, online ${dur(d.total.system?.upMs)}`);
    return `Day by day, ${v.range.label}:\n${rows.join('\n')}`;
  }
  if (action === 'summary') {
    const c = t.cost ?? {}, k = t.talk ?? {}, q = t.quality ?? {}, s = t.system ?? {}, x = t.voice ?? {};
    const calls = Object.values(t.tools ?? {}).reduce((n, y) => n + y.calls, 0);
    return [
      `Summary, ${v.range.label} (${v.range.from}${v.range.to !== v.range.from ? ` to ${v.range.to}` : ''}):`,
      `Cost: ${money(c.usd)} on OpenRouter over ${num(c.calls)} model calls${k.turns ? `, ${money((c.usd ?? 0) / k.turns)} a reply` : ''}.${v.credits?.left != null ? ` Balance left: ${money(v.credits.left)}.` : ''}`,
      `Replies: ${num(k.turns)} (${list(top(k.place).map(([p, n]) => `${p} ${num(n)}`))}); median ${secs(a.pct(k.ms, 0.5))}, 95% under ${secs(a.pct(k.ms, 0.95))}; ${num(k.stopped)} stopped, ${num(k.failed)} failed.`,
      `Voice: ${dur(x.callMs)} in calls, ${num(x.heard)} lines heard.`,
      `Tools: ${num(calls)} calls. Most used: ${list(top(t.tools, 5, (y) => y.calls).map(([n, y]) => `${n} ${num(y.calls)}`))}.`,
      `Claim checks: ${num(q.checks)} replies, ${q.checks ? Math.round(q.pctSum / q.checks) : 0}% backed on average, ${num(q.contradicted)} contradicted claims.`,
      `Online ${dur(s.upMs)}; ${num(s.starts)} starts, ${num(s.crashes)} crashes, ${num(s.errors)} errors.`,
      v.power ? SECTIONS.power(t, v) : '',
      '(cost, talk, tools, voice, quality, mind, work and system each give the full breakdown.)',
    ].filter(Boolean).join('\n');
  }
  const f = SECTIONS[action];
  return f ? f(t, v) : 'Error: action is summary, cost, talk, tools, voice, quality, mind, work, system, power, days or set_power_price.';
}

// ---- the day-by-day table, to save ----
export function csv(q = {}) {
  const r = resolve(q);
  const head = ['day', 'replies', 'replies_discord', 'replies_voice', 'replies_window', 'replies_stopped', 'replies_failed', 'reply_ms_median', 'reply_ms_p95', 'words_in', 'words_out', 'openrouter_usd', 'model_calls', 'tokens_in', 'tokens_out', 'tool_calls', 'tool_errors', 'lines_heard', 'call_minutes', 'heard_on_this_pc', 'claim_checks', 'claims_backed_pct', 'claims_contradicted', 'project_steps_done', 'reports', 'songs', 'errors', 'online_minutes', 'starts', 'crashes'];
  const rows = a.range(r.from, r.to).days.map(({ day, total: t }) => {
    const k = t.talk ?? {}, c = t.cost ?? {}, x = t.voice ?? {}, q2 = t.quality ?? {}, s = t.system ?? {}, w = t.work ?? {}, tl = Object.values(t.tools ?? {});
    return [day, k.turns ?? 0, k.place?.discord ?? 0, k.place?.voice ?? 0, k.place?.window ?? 0, k.stopped ?? 0, k.failed ?? 0, a.pct(k.ms, 0.5) ?? '', a.pct(k.ms, 0.95) ?? '', k.wordsIn ?? 0, k.wordsOut ?? 0, (c.usd ?? 0).toFixed(6), c.calls ?? 0, c.prompt ?? 0, c.completion ?? 0,
      tl.reduce((n, y) => n + y.calls, 0), tl.reduce((n, y) => n + (y.errors ?? 0), 0), x.heard ?? 0, Math.round((x.callMs ?? 0) / 60_000), x.local ?? 0, q2.checks ?? 0, q2.checks ? Math.round(q2.pctSum / q2.checks) : '', q2.contradicted ?? 0,
      w.steps?.done ?? 0, w.reports ?? 0, w.songs ?? 0, s.errors ?? 0, Math.round((s.upMs ?? 0) / 60_000), s.starts ?? 0, s.crashes ?? 0].join(',');
  });
  return { name: `${NAME.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-analytics-${r.from}-to-${r.to}.csv`, csv: [head.join(','), ...rows].join('\r\n') };
}
