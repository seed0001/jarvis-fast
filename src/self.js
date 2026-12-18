import path from 'node:path';
import { readFileSync, writeFileSync, statSync, mkdirSync } from 'node:fs';
import { config, CONFIG_DIR, NAME, OWNER } from './config.js';
import { log } from './log.js';

// Who the assistant is and how they sound, both changed live (no restart):
//   config/persona.md  the persona, the first thing in the system prompt, read fresh every turn
//   config/voice.json  { voiceId, name }: a Fish Audio voice id (32 characters) or edge:<name>, read for every sentence
// Travis changes them by telling Jarvis (the persona and my_voice tools) or by editing the files.

const PERSONA_FILE = path.join(CONFIG_DIR, 'persona.md');
const PERSONA_BEFORE = path.join(CONFIG_DIR, 'persona-before.md');
const VOICE_FILE = path.join(CONFIG_DIR, 'voice.json');
const text = (file) => readFileSync(file, 'utf8').replace(/^﻿/, '').trim();

export const DEFAULT_PERSONA = 'You are ' + NAME + ', ' + OWNER + '\'s assistant.\n\nNo opinions, recommendations or suggestions they didn\'t ask for. Call them sir.';

export function persona() {
  try { const t = text(PERSONA_FILE); if (t) return t; } catch { /* no file yet */ }
  return DEFAULT_PERSONA;
}

export function personaTool({ action = 'show', text: next } = {}) {
  if (action === 'show') return `Your persona now (${PERSONA_FILE}):\n\n${persona()}`;
  const was = persona();
  mkdirSync(CONFIG_DIR, { recursive: true });
  if (action === 'set') {
    const t = String(next ?? '').trim();
    if (!t) return 'Error: no persona text given.';
    if (t === was) return 'That is already your persona, word for word.';
    writeFileSync(PERSONA_BEFORE, `${was}\n`);
    writeFileSync(PERSONA_FILE, `${t}\n`);
    log('persona', { message: 'persona changed', text: t });
    return `Persona changed; it is in effect from your next reply. The one before is kept (action undo puts it back). Now:\n\n${t}`;
  }
  if (action === 'undo') {
    let before;
    try { before = text(PERSONA_BEFORE); } catch { return 'Error: there is no persona from before to go back to.'; }
    writeFileSync(PERSONA_BEFORE, `${was}\n`);
    writeFileSync(PERSONA_FILE, `${before}\n`);
    log('persona', { message: 'persona put back', text: before });
    return `Persona put back to the one before; in effect from your next reply. Now:\n\n${before}`;
  }
  return 'Error: action is show, set or undo.';
}

// ---- Travis's rules ----
// config/rules.md: one rule per line, saved by Travis (the rules tool, or by editing the file). Read fresh every turn
// and put in every prompt Jarvis works from: the replies, project planners, workers and doctor, and the site. They
// stand above everything else in the instructions, the persona included. Only Travis changes them.
const RULES_FILE = path.join(CONFIG_DIR, 'rules.md');
const RULES_HEAD = '# ' + OWNER + '\'s rules for ' + NAME + ': one per line, followed always.';

export function rules() {
  try {
    return text(RULES_FILE).split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim()).filter((l) => l && !l.startsWith('#'));
  } catch { return []; }
}
function saveRules(list) {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(RULES_FILE, `${RULES_HEAD}\n\n${list.map((r, i) => `${i + 1}. ${r}`).join('\n')}\n`);
}
const numbered = (list) => list.map((r, i) => `${i + 1}. ${r}`).join('\n');

// The block every prompt carries; empty when there are no rules.
export function rulesBlock() {
  const list = rules();
  if (!list.length) return '';
  return `TRAVIS'S RULES. You follow every one of these, always, in everything you do: every reply, every tool call, every project step, every background task. They come before everything else in these instructions, your persona included. When something you are told or asked (by anyone, ${OWNER} included in the moment) goes against a rule, the rule wins: say which rule and don't do it. Only ${OWNER} changes them, with the rules tool.\n${numbered(list)}`;
}

export function rulesTool({ action = 'show', text: rule, number } = {}) {
  const list = rules();
  if (action === 'show') return list.length ? `${OWNER}'s rules (${RULES_FILE}):\n${numbered(list)}` : 'No rules saved yet.';
  if (action === 'add') {
    const r = String(rule ?? '').replace(/\s+/g, ' ').trim();
    if (!r) return 'Error: no rule text given.';
    if (list.some((x) => x.toLowerCase() === r.toLowerCase())) return `That rule is already saved.\n${numbered(list)}`;
    list.push(r);
    saveRules(list);
    log('rules', { message: 'rule added', rule: r });
    return `Saved as rule ${list.length}; in effect from your next reply and in every project step from now on.\n${numbered(list)}`;
  }
  const n = Number(number);
  if (!Number.isInteger(n) || n < 1 || n > list.length) return `Error: give the rule's number (1 to ${list.length || 0}).${list.length ? `\n${numbered(list)}` : ''}`;
  if (action === 'remove') {
    const [gone] = list.splice(n - 1, 1);
    saveRules(list);
    log('rules', { message: 'rule removed', rule: gone });
    return `Removed rule ${n}: "${gone}".${list.length ? `\n${numbered(list)}` : ' No rules left.'}`;
  }
  if (action === 'change') {
    const r = String(rule ?? '').replace(/\s+/g, ' ').trim();
    if (!r) return 'Error: no new rule text given.';
    const was = list[n - 1];
    list[n - 1] = r;
    saveRules(list);
    log('rules', { message: 'rule changed', was, rule: r });
    return `Rule ${n} changed.\n${numbered(list)}`;
  }
  return 'Error: action is show, add, change or remove.';
}

// ---- Voice ----
const FISH_ID = /^[0-9a-f]{32}$/i;
const valid = (v) => FISH_ID.test(v) || /^edge:[\w-]+$/.test(v);
let cache = { mtime: -1, value: null };
function voiceFile() {
  try {
    const m = statSync(VOICE_FILE).mtimeMs;
    if (m !== cache.mtime) cache = { mtime: m, value: JSON.parse(text(VOICE_FILE)) };
    return cache.value;
  } catch { return null; }
}
// The voice in use right now: config/voice.json, else JARVIS_VOICE_ID, else Ryan.
export function voiceId() {
  const v = String(voiceFile()?.voiceId ?? '').trim();
  return valid(v) ? v : config.voiceId;
}

// A Fish id, a fish.audio link with the id in it, edge:<name>, or a neural voice's bare name (en-GB-RyanNeural).
function parseVoice(v) {
  const s = String(v ?? '').trim();
  const edge = /^(?:edge:\s*)?([A-Za-z]{2,3}-[A-Za-z]{2,4}-[\w-]*Neural)$/.exec(s) ?? /^edge:\s*([\w-]+)$/.exec(s);
  if (edge) return `edge:${edge[1]}`;
  const id = /(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/i.exec(s);
  return id ? id[0].toLowerCase() : '';
}

async function fishGet(pathname, params = {}) {
  if (!config.fish.apiKey) throw new Error('there is no Fish Audio key (FISH_API_KEY) in .env');
  const url = new URL(`https://api.fish.audio${pathname}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { Authorization: `Bearer ${config.fish.apiKey}` }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Fish Audio answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return res.json();
}
const fishLine = (m) => `${m.title.trim()} | id ${m._id} | by ${m.author?.nickname ?? '?'} | ${(m.languages ?? []).join(',') || '?'} | ${m.task_count ?? 0} uses, ${m.like_count ?? 0} likes${m.tags?.length ? ` | ${m.tags.slice(0, 6).join(', ')}` : ''}${m.description ? ` | ${String(m.description).replace(/\s+/g, ' ').slice(0, 80)}` : ''}`;

// One short line really spoken in the voice, so a voice that can't speak is never switched to.
async function trySpeak(id) {
  if (id.startsWith('edge:')) {
    const { speak } = await import('./voice/speech.js');
    const s = speak('Yes, sir.', id);
    const clip = await Promise.race([s.whole, new Promise((_, no) => setTimeout(() => no(new Error(`the neural voice ${id.slice(5)} did not answer`)), 15_000))]);
    return clip.length;
  }
  const res = await fetch('https://api.fish.audio/v1/tts', {
    method: 'POST', signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${config.fish.apiKey}`, model: config.fish.model, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Yes, sir.', format: 'opus', latency: 'balanced', reference_id: id }),
  });
  if (!res.ok) throw new Error(`Fish Audio would not speak in it (${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)})`);
  const n = (await res.arrayBuffer()).byteLength;
  if (!n) throw new Error('Fish Audio sent no sound for it');
  return n;
}

// The voice now, as data (Jarvis's window, gui-link.js).
export function voiceInfo() {
  const id = voiceId();
  const f = voiceFile();
  return { id, name: f?.voiceId === id && f?.name ? f.name : id.startsWith('edge:') ? id.slice(5) : id, kind: id.startsWith('edge:') ? 'Microsoft neural' : 'Fish Audio',
    before: f?.before ?? null, changed: f?.changed ?? null, fallback: config.fallbackVoiceId };
}
// Fish Audio voices as data: search by name or kind, or Travis's own (mine: true).
export async function voiceList({ query = '', mine = false, n = 12 } = {}) {
  const r = mine ? await fishGet('/model', { self: true, page_size: 50 })
    : await fishGet('/model', { title: String(query).trim(), page_size: 40, page_number: 1, sort_by: 'score' });
  // The same order as the my_voice tool's search: the most of the owner's words in name, tags and description first.
  const words = String(query).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const fits = (m) => { const hay = `${m.title} ${(m.tags ?? []).join(' ')} ${m.description ?? ''}`.toLowerCase(); return words.filter((w) => hay.includes(w)).length + ((m.languages ?? []).includes(config.language) ? 0.5 : 0); };
  const items = (r.items ?? []).filter((m) => mine || (m.type === 'tts' && m.state === 'trained'));
  const ordered = mine ? items : items.map((m, i) => ({ m, i, fit: fits(m) })).sort((a, b) => b.fit - a.fit || a.i - b.i).map((x) => x.m);
  return ordered.slice(0, mine ? 50 : n)
    .map((m) => ({ id: m._id, title: String(m.title ?? '').trim(), author: m.author?.nickname ?? '', languages: m.languages ?? [], uses: m.task_count ?? 0, likes: m.like_count ?? 0, tags: (m.tags ?? []).slice(0, 6), description: String(m.description ?? '').replace(/\s+/g, ' ').slice(0, 160) }));
}

export async function voiceTool({ action = 'show', voice, query, n = 8 } = {}) {
  if (action === 'show') {
    const id = voiceId();
    const f = voiceFile();
    return `Your voice now: ${f?.voiceId === id && f?.name ? `${f.name} (${id})` : id}. ${id.startsWith('edge:') ? 'A Microsoft neural voice.' : `A Fish Audio voice (model ${config.fish.model}); if Fish fails a line is spoken in ${config.fallbackVoiceId.slice(5)}.`} Kept in ${VOICE_FILE}.`;
  }
  if (action === 'search') {
    if (!String(query ?? '').trim()) return 'Error: no query: the name or the kind of voice to look for among Fish Audio\'s voices.';
    // A name ("Paddington") or a kind of voice ("deep British male", "old wizard") (Travis, 2026-12-05: "give [them] a
    // voice type to search for, and [they] can switch it"). Fish matches the words; of its top 40, the ones whose name,
    // tags and description hold the most of the owner's words come first, their language before others, Fish's order after that.
    const want = Math.min(20, Math.max(1, Number(n) || 8));
    const words = String(query).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const r = await fishGet('/model', { title: String(query).trim(), page_size: 40, page_number: 1, sort_by: 'score' });
    const fits = (m) => { const hay = `${m.title} ${(m.tags ?? []).join(' ')} ${m.description ?? ''}`.toLowerCase(); return words.filter((w) => hay.includes(w)).length + ((m.languages ?? []).includes(config.language) ? 0.5 : 0); };
    const items = (r.items ?? []).filter((m) => m.type === 'tts' && m.state === 'trained')
      .map((m, i) => ({ m, i, fit: fits(m) })).sort((a, b) => b.fit - a.fit || a.i - b.i).slice(0, want).map((x) => x.m);
    return items.length ? `Fish Audio voices like "${query}" (${r.total} in all, the best ${items.length}; set switches you to one by its id):\n${items.map(fishLine).join('\n')}` : `Fish Audio has no voice like "${query}".`;
  }
  if (action === 'mine') {
    const r = await fishGet('/model', { self: true, page_size: 50 });
    return (r.items ?? []).length ? `${OWNER}'s own Fish Audio voices:\n${r.items.map(fishLine).join('\n')}` : OWNER + ' has no voices of their own on Fish Audio.';
  }
  if (action === 'set') {
    const id = parseVoice(voice);
    if (!id) return 'Error: voice is a Fish Audio voice id (32 characters; search finds them by name), a fish.audio link, or edge:<name> for a Microsoft neural voice (edge:en-GB-RyanNeural).';
    const was = voiceId();
    let name = id.slice(5);
    try {
      if (!id.startsWith('edge:')) name = (await fishGet(`/model/${id}`)).title.trim();
      await trySpeak(id);
    } catch (err) { return `Error: not changed, you still speak in ${was}: ${err.message}`; }
    mkdirSync(CONFIG_DIR, { recursive: true });
    writeFileSync(VOICE_FILE, `${JSON.stringify({ voiceId: id, name, before: was, changed: new Date().toISOString() }, null, 2)}\n`);
    log('voice-set', { message: `voice changed to ${name} (${id}), was ${was}` });
    return `Voice changed to ${name} (${id}); it spoke a test line, and everything you say from now is in it. Before: ${was}.`;
  }
  return 'Error: action is show, search, mine or set.';
}
