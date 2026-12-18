import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, NAME } from './config.js';
import { onLog } from './log.js';

// The window's Home area (Travis, 2026-12-17: "add the home view and overview, activity alerts, all that stuff"):
//   overview  what the assistant is, what they're on, and today in numbers, from the log
//   activity  everything they do, one readable line each, newest first, live
//   alerts    what needs Travis: worked out from the log and the assistant's parts, each dismissable until it happens again
//
// The log (data/log.jsonl, ~20 MB before it's set aside) is read once, the last two days of it, and kept up from then
// on as rows are logged (log.js onLog), so the page asking every few seconds costs nothing.

const FILE = path.join(DATA_DIR, 'log.jsonl');
const OLD = path.join(DATA_DIR, 'log.old.jsonl');
const DISMISSED = path.join(DATA_DIR, 'alerts-dismissed.json');
const KEEP_MS = 48 * 3600_000;
const DAY_MS = 24 * 3600_000;

// ---- the rows ----
let rows = null;
function all() {
  if (rows) return rows;
  rows = [];
  const cut = Date.now() - KEEP_MS;
  for (const f of [OLD, FILE]) {
    if (!existsSync(f)) continue;
    let text = '';
    try { text = readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line) continue;
      // the time is near the front of every row: rows older than two days are skipped without parsing them
      const m = /"time":(\d+)/.exec(line.slice(0, 80));
      if (m && Number(m[1]) < cut) continue;
      try { rows.push(JSON.parse(line)); } catch {}
    }
  }
  onLog((row) => {
    rows.push(row);
    if (rows.length % 500 === 0) { const c = Date.now() - KEEP_MS; const i = rows.findIndex((r) => r.time >= c); if (i > 0) rows.splice(0, i); }
  });
  return rows;
}
export function warm() { all(); }

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const clip = (s, n = 180) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const placeKind = (w = '') => (/window/i.test(w) ? 'window' : /^voice/i.test(w) ? 'voice' : 'discord');

// ---- one readable line per row (Activity) ----
// Rows that are only the machinery's own ticking are left out of the feed (their sums are on the Overview).
const QUIET = new Set(['pressure', 'hearing', 'first-sentence', 'research-watch', 'voice-cut-skipped', 'face-sentence', 'spend', 'recall', 'heard', 'gui-heard', 'decide', 'memory', 'tts-fallback', 'face']);
export const CATS = { talk: 'Talk', tools: 'Tools', screen: 'Screen', projects: 'Projects', pc: 'PC', discord: 'Discord and voice', mind: 'Mind', models: 'Models', system: NAME + ' (system)' };

export function line(r) {
  const t = r.time;
  switch (r.type) {
    case 'turn': return { t, cat: 'talk', level: r.error ? 'bad' : r.stopped ? 'warn' : 'info', title: `${r.guest ? `${r.guest} talked to them` : 'You talked to them'} · ${r.where}`, text: `“${clip(r.heard, 120)}” → ${r.text ? clip(r.text, 200) : r.stopped ? '(stopped)' : r.error ? `failed: ${clip(r.error, 120)}` : '(no words)'}`, extra: r.tools?.length ? r.tools.join(', ') : '' };
    case 'claim-check': return { t, cat: 'talk', level: r.contradicted ? 'warn' : 'info', title: 'Claim check', text: r.ok ? (r.total ? `${r.pct}% from context (${r.supported} of ${r.total} backed${r.contradicted ? `, ${r.contradicted} contradicted` : ''})` : 'no factual claims') : 'the check failed', extra: r.checkedBy ?? '' };
    case 'tool': return { t, cat: 'tools', level: /^Error/.test(String(r.text ?? '')) ? 'warn' : 'info', title: r.tool, text: clip(r.args?.purpose ?? r.args?.command ?? r.args?.action ?? JSON.stringify(r.args ?? {}), 160), extra: r.ms != null ? `${(r.ms / 1000).toFixed(1)} s` : '' };
    case 'screen': case 'hybrid': case 'job-started': return { t, cat: 'screen', level: 'info', title: r.type === 'job-started' ? 'Background job started' : 'Screen', text: clip(r.message ?? r.task ?? r.text) };
    case 'screen-look': return { t, cat: 'screen', level: r.ok ? 'info' : 'warn', title: 'Looked at the screen (no clicks)', text: clip(r.question), extra: r.ok ? `${((r.ms ?? 0) / 1000).toFixed(1)} s` : `failed: ${clip(r.error, 80)}` };
    case 'project': case 'project-plan': case 'project-step': case 'project-post': return { t, cat: 'projects', level: /fail|stuck|blocked/i.test(`${r.message ?? ''} ${r.outcome ?? ''}`) ? 'warn' : 'info', title: r.type === 'project-step' ? `Project step${r.outcome ? ` ${r.outcome}` : ''}` : r.type === 'project-post' ? 'Project update posted' : 'Project', text: clip(r.message ?? r.text ?? `${r.project ?? ''} ${r.step ?? ''}`) };
    case 'machine': return { t, cat: 'pc', level: r.level === 'high' ? 'bad' : r.level === 'warn' ? 'warn' : 'info', title: r.kind === 'security' ? 'Security' : 'PC', text: clip(r.message) };
    case 'moderation': case 'guests': return { t, cat: 'discord', level: 'info', title: r.type === 'guests' ? 'Guests' : 'Moderation', text: clip(r.message ?? r.text ?? r.action) };
    case 'voice-join': return { t, cat: 'discord', level: 'info', title: 'Joined the call', text: r.channel ?? '' };
    case 'voice-leave': return { t, cat: 'discord', level: 'info', title: 'Left the call', text: r.channel ?? r.message ?? '' };
    case 'voice-cut': return { t, cat: 'discord', level: 'info', title: 'Cut off in the call', text: clip(r.message ?? r.text ?? 'you spoke over them') };
    case 'voice-disconnected': case 'voice-rejoin': case 'voice': case 'voice-set': case 'music': case 'gateway': return { t, cat: 'discord', level: r.type === 'voice-disconnected' ? 'warn' : 'info', title: { 'voice-disconnected': 'Dropped from the call', 'voice-rejoin': 'Back in the call', voice: 'Voice', 'voice-set': 'Voice changed', music: 'Music', gateway: 'Discord connection' }[r.type], text: clip(r.message ?? r.text ?? r.name ?? '') };
    case 'thought': case 'thinking': case 'nudge': return { t, cat: 'mind', level: 'info', title: r.type === 'nudge' ? 'Spoke up on their own' : 'Thinking', text: clip(r.text ?? r.message) };
    case 'subscription': case 'slot': case 'grounding': return { t, cat: 'models', level: r.message && /couldn't|neither|waiting/i.test(r.message) ? 'warn' : 'info', title: r.type === 'slot' ? `Reply slot: ${r.slot}` : r.type === 'grounding' ? 'Revised reply' : `Subscription · ${r.engine ?? ''}`, text: clip(r.message ?? r.what ?? ''), extra: r.by ? `by ${r.by}` : r.ms != null ? `${(r.ms / 1000).toFixed(1)} s` : '' };
    case 'error': return { t, cat: 'system', level: 'bad', title: `Error · ${r.where ?? 'somewhere'}`, text: clip(r.message, 240) };
    case 'blocked': return { t, cat: 'system', level: 'warn', title: 'Empty answer from the model', text: clip(r.message) };
    case 'loop-cut': case 'slow': return { t, cat: 'system', level: 'warn', title: r.type === 'slow' ? 'Slow' : 'Stopped a loop', text: clip(r.message) };
    case 'ready': return { t, cat: 'system', level: 'info', title: 'Online', text: clip(r.message) };
    case 'exit': return { t, cat: 'system', level: r.code && r.code !== 0 ? 'bad' : 'info', title: 'Stopped', text: clip(r.why) };
    case 'restart': return { t, cat: 'system', level: 'info', title: 'Restarting', text: clip(r.message ?? r.why) };
    default: {
      const NAMES = { site: 'AI Evolution site', 'gui-link': 'Their window', settings: 'Settings changed', rules: 'Your rules', interrupted: 'You cut in', desk: 'Amy\'s training desk', 'coder-note': 'Note', gmail: 'Gmail', research: 'Research', reflex: 'Approval', thinking: 'Thinking' };
      return { t, cat: r.type === 'research' ? 'projects' : r.type === 'reflex' ? 'mind' : 'system', level: 'info', title: NAMES[r.type] ?? r.type, text: clip(r.message ?? r.text ?? '') };
    }
  }
}

export function activity({ before = Infinity, limit = 150, cat = '' } = {}) {
  const out = [];
  const list = all();
  for (let i = list.length - 1; i >= 0 && out.length < limit; i--) {
    const r = list[i];
    if (r.time >= before || QUIET.has(r.type)) continue;
    const l = line(r);
    if (cat && l.cat !== cat) continue;
    out.push(l);
  }
  return { items: out, more: out.length === limit };
}
export const quiet = (type) => QUIET.has(type);

// ---- today in numbers (Overview) ----
export function today() {
  const from = startOfToday();
  const hours = Array.from({ length: 24 }, () => ({ replies: 0, spend: 0 }));
  const s = { replies: 0, byPlace: { discord: 0, voice: 0, window: 0 }, guests: 0, stopped: 0, failed: 0, tools: 0, toolsByName: {}, looks: 0, screenJobs: 0, errors: 0, spend: 0, spendBy: {}, checks: 0, checkPctSum: 0, contradicted: 0, heard: 0, projectSteps: 0, subs: 0, ms: [] };
  const recent = [];
  let online = null;
  for (const r of all()) {
    if (r.type === 'ready') online = r.time;
    if (r.time < from) continue;
    const h = new Date(r.time).getHours();
    switch (r.type) {
      case 'turn':
        s.replies++; s.byPlace[placeKind(r.where)]++; hours[h].replies++;
        if (r.guest) s.guests++; if (r.stopped) s.stopped++; else if (r.error) s.failed++;
        if (r.ms) s.ms.push(r.ms);
        recent.push(r);
        break;
      case 'tool': s.tools++; s.toolsByName[r.tool] = (s.toolsByName[r.tool] ?? 0) + 1; break;
      case 'screen-look': s.looks++; break;
      case 'error': s.errors++; break;
      case 'spend': { const c = Number(r.cost) || 0; s.spend += c; hours[h].spend += c; s.spendBy[r.model ?? '?'] = (s.spendBy[r.model ?? '?'] ?? 0) + c; break; }
      case 'claim-check': if (r.ok && r.total) { s.checks++; s.checkPctSum += r.pct; if (r.contradicted) s.contradicted++; } break;
      case 'heard': s.heard++; break;
      case 'project-step': s.projectSteps++; break;
      case 'subscription': if (r.engine) s.subs++; break;
    }
  }
  // the claim checks matched to the last replies
  const checks = new Map();
  for (const r of all()) if (r.type === 'claim-check' && r.started) checks.set(r.started, r);
  const ms = s.ms.sort((a, b) => a - b);
  return {
    online,
    replies: s.replies, byPlace: s.byPlace, guests: s.guests, stopped: s.stopped, failed: s.failed,
    medianMs: ms.length ? ms[Math.floor(ms.length / 2)] : null,
    tools: s.tools, topTools: Object.entries(s.toolsByName).sort((a, b) => b[1] - a[1]).slice(0, 6),
    looks: s.looks, errors: s.errors, heard: s.heard, projectSteps: s.projectSteps, subs: s.subs,
    spend: s.spend, spendBy: Object.entries(s.spendBy).sort((a, b) => b[1] - a[1]).slice(0, 5),
    checks: s.checks, checkPct: s.checks ? Math.round(s.checkPctSum / s.checks) : null, contradicted: s.contradicted,
    hours,
    recent: recent.slice(-6).reverse().map((r) => { const c = r.started ? checks.get(r.started) : null; return { time: r.time, where: r.where, heard: clip(r.heard, 140), text: clip(r.text, 220), guest: r.guest ?? null, stopped: !!r.stopped, error: r.error ?? null, pct: c?.ok && c.total ? c.pct : null }; }),
  };
}

// ---- alerts ----
function dismissed() { try { return JSON.parse(readFileSync(DISMISSED, 'utf8')); } catch { return {}; } }
export function dismiss(ids) {
  const d = dismissed();
  for (const id of [].concat(ids)) d[id] = Date.now();
  writeFileSync(DISMISSED, JSON.stringify(d, null, 1));
}

/** What needs Travis. parts: live state the log doesn't hold (gui-link.js passes it in):
 *  { waiting: [approval questions], subs: 'codex: …; claude: …', pcActive: [machine alerts firing], projects: [listData],
 *    voice: { inCall, travisIn } } */
export function alerts(parts = {}) {
  const now = Date.now(), since = now - DAY_MS;
  const out = [];
  const add = (a) => out.push(a);

  for (const q of parts.waiting ?? []) add({ id: `approval:${q.place}:${q.at ?? ''}`, level: 'high', title: 'Waiting for your go-ahead', text: `${clip(q.text ?? 'a change', 200)}${q.placeName ? ` (asked in ${q.placeName})` : ''}${q.timeoutAt ? ` · on its own at ${new Date(q.timeoutAt).toLocaleTimeString('en-US')}: ${q.onTimeout ?? ''}` : ''}`, time: q.at ?? now, go: 'Mind/Approvals', sticky: true });

  for (const part of String(parts.subs ?? '').split(';').map((x) => x.trim()).filter(Boolean)) {
    const [name, ...rest] = part.split(':'); const st = rest.join(':').trim();
    if (st && st !== 'ready') add({ id: `sub:${name}:${st.replace(/\d/g, '')}`, level: 'warn', title: `${name === 'codex' ? 'ChatGPT plan' : name === 'claude' ? 'Claude plan' : name} isn't taking work`, text: st, time: now, go: 'Settings/Models', live: true });
  }

  for (const a of parts.pcActive ?? []) add({ id: `pc:${a.rule}:${a.since}`, level: 'high', title: `PC: ${a.rule}`, text: `${a.reading} has been past its limit since ${new Date(a.since).toLocaleTimeString('en-US')}`, time: a.since, go: 'PC/Readings' });

  for (const p of parts.projects ?? []) {
    if (p.stuck > 0 || /stuck|failed|blocked/.test(p.status)) add({ id: `project:${p.id}:${p.status}:${p.stuck}`, level: 'warn', title: `Project ${p.name} is ${p.stuck ? 'stuck' : p.status}`, text: clip(p.progress?.text ?? p.summary ?? '', 200), time: p.updatedAt ?? now, go: 'Projects/Projects' });
  }

  const u = parts.update;
  if (u?.available) add({ id: `update:${u.latest}`, level: 'info', title: `Update ${u.latest} is ready`, text: `You're on ${u.current}. ${clip(u.notes || u.name || '', 200)}`, time: u.publishedAt ? Date.parse(u.publishedAt) : now, go: 'Home/Overview', live: true });

  // From the log, the last 24 hours, grouped.
  const groups = new Map();
  const group = (id, base, r) => { const g = groups.get(id) ?? { ...base, id, count: 0, time: 0, first: r.time }; g.count++; if (r.time > g.time) { g.time = r.time; g.last = base.text; } groups.set(id, g); };
  for (const r of all()) {
    if (r.time < since) continue;
    if (r.type === 'error') group(`errors:${r.where ?? '?'}`, { level: 'warn', title: `Errors: ${r.where ?? 'somewhere'}`, text: clip(r.message, 220), go: 'Home/Activity' }, r);
    else if (r.type === 'machine' && (r.level === 'warn' || r.level === 'high')) group(`pcevent:${r.kind}:${r.level}`, { level: r.level === 'high' ? 'high' : 'warn', title: r.kind === 'security' ? 'Security changes on the PC' : 'PC readings', text: clip(r.message, 220), go: r.kind === 'security' ? 'PC/Security' : 'PC/Readings' }, r);
    else if (r.type === 'claim-check' && r.contradicted) group('claims:contradicted', { level: 'warn', title: 'Replies that went against what they were given', text: `${r.contradicted} contradicted claim${r.contradicted > 1 ? 's' : ''} in a reply (${r.where ?? ''})`, go: 'Talk/Conversations' }, r);
    else if (r.type === 'blocked') group('blocked', { level: 'warn', title: 'Empty answers from the model', text: clip(r.message, 220), go: 'Home/Activity' }, r);
    else if (r.type === 'loop-cut') group('loop-cut', { level: 'info', title: 'Got stuck in a loop and was stopped', text: clip(r.message, 220), go: 'Home/Activity' }, r);
    else if (r.type === 'voice-disconnected') group('voice-disconnected', { level: 'info', title: 'Dropped from the voice call', text: clip(r.message ?? r.channel ?? '', 220), go: 'Talk/Voice' }, r);
    else if (r.type === 'exit' && r.code && r.code !== 0) group('crash', { level: 'high', title: NAME + ' crashed', text: clip(r.why ?? r.message, 220), go: 'Home/Activity' }, r);
    else if (r.type === 'turn' && r.error && !r.stopped) group('turn-failed', { level: 'warn', title: 'Replies that failed', text: clip(r.error, 220), go: 'Talk/Conversations' }, r);
    else if (r.type === 'slot' && /neither/.test(r.message ?? '')) group('slot-fallback', { level: 'info', title: 'A reply slot fell back to their model', text: clip(r.message, 220), go: 'Settings/Models' }, r);
  }
  for (const g of groups.values()) add({ ...g, text: g.count > 1 ? `${g.count} times in the last day. Last: ${g.last}` : g.last });

  // Dismissed: hidden until it happens again (a newer time). Live ones (a plan at its limit) stay hidden until they
  // clear and come back, by their id.
  const d = dismissed();
  const ORDER = { high: 0, warn: 1, info: 2 };
  const shown = out.filter((a) => a.sticky || !(d[a.id] && d[a.id] >= (a.live ? 0 : a.time)));
  shown.sort((a, b) => ORDER[a.level] - ORDER[b.level] || b.time - a.time);
  return { alerts: shown, hidden: out.length - shown.length };
}
