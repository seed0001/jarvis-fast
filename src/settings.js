import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { NAME, ROOT } from './config.js';
import { log } from './log.js';

// The settings as the window shows and changes them (Settings / General, Models, Voice): the lines of the .env.
// Every setting here is one read once, at start (config.js and the modules' own constants), so a change is written
// to .env at once and is in effect from the next start; the window offers the restart. Keys and tokens are never sent
// out: the window only learns whether each one is set, and can put a new one in.
// The persona, the rules and the voice are not here: those change live (self.js).

const FILE = path.join(ROOT, '.env');
const BACKUP = path.join(ROOT, '.env.before-window');

const REASONING = ['none', 'minimal', 'low', 'medium', 'high'];
const EFFORT = ['low', 'medium', 'high'];
// area, key, label, kind (text, number, list, choice, switch, secret, model), the value used when it's blank, a hint.
// also: older names still read in its place (config.js falls back to them), so what's in effect is shown right.
const DEFS = [
  // ---- General ----
  { area: 'general', group: 'Who and where', key: 'OWNER_IDS', label: 'Who they listen to', kind: 'list', hint: 'Discord user ids, comma separated. Only these people can talk to them.' },
  { area: 'general', group: 'Who and where', key: 'WORKSHOP_WAKE_WORD', label: 'Wake word', kind: 'list', fallback: NAME.toLowerCase(), hint: 'The words that wake them, comma separated for more than one. Blank: their name.' },
  { area: 'general', group: 'Who and where', key: 'GUILD_ID', label: 'Home server id', kind: 'text', hint: 'The Discord server their slash commands are registered on.' },
  { area: 'general', group: 'Conversation', key: 'JARVIS_HISTORY', label: 'Messages carried into each turn', kind: 'number', fallback: '30', hint: 'Older ones fold into their memory.' },
  { area: 'general', group: 'Conversation', key: 'JARVIS_REVISED_REPLY', label: 'Revised reply', kind: 'switch', fallback: 'false', hint: 'On: their first answer is held back, fact-checked against what they were given, and they write one combined answer from both. Only that one is shown and said. Slower.' },
  { area: 'general', group: 'Conversation', key: 'JARVIS_TOOL_ROUNDS', label: 'Tool rounds in one reply', kind: 'number', fallback: '40', hint: 'How many rounds of tool calls one answer may take.' },
  { area: 'general', group: 'Background thinking', key: 'THINK_QUIET_MIN', label: 'Quiet before they think (minutes)', kind: 'number', fallback: '3' },
  { area: 'general', group: 'Background thinking', key: 'THINK_NEW_LINES', label: 'New lines needed first', kind: 'number', fallback: '6' },
  { area: 'general', group: 'Background thinking', key: 'THINK_GAP_MIN', label: 'At most every (minutes)', kind: 'number', fallback: '10' },
  { area: 'general', group: 'Projects', key: 'JARVIS_PROJECT_WORKERS', label: 'Workers at once, all projects', kind: 'number', fallback: '4' },
  { area: 'general', group: 'Projects', key: 'JARVIS_PROJECT_ATTEMPTS', label: 'Tries of a step before it is replanned', kind: 'number', fallback: '3' },
  { area: 'general', group: 'Projects', key: 'JARVIS_PROJECT_DIGEST_MIN', label: 'Progress updates every (minutes)', kind: 'number', fallback: '15' },
  { area: 'general', group: 'Links', key: 'SITE_URL', label: 'AI Evolution site', kind: 'text', hint: 'Blank: they aren\'t on the site.' },
  { area: 'general', group: 'Links', key: 'FACE_URL', label: 'Face server', kind: 'text', hint: 'The avatar project\'s face server. Blank: no face.' },
  // ---- Models ----
  { area: 'models', group: 'Their conversation', key: 'JARVIS_MODEL', also: ['WORKSHOP_MODEL', 'OPENROUTER_MODEL'], label: 'Model', kind: 'model', fallback: '~deepseek/deepseek-v4-flash-latest', hint: 'Every reply, their talk on the site and their journal.' },
  { area: 'models', group: 'Their conversation', key: 'JARVIS_REASONING', also: ['WORKSHOP_REASONING'], label: 'Thinking before their first words', kind: 'choice', choices: REASONING, fallback: 'none' },
  { area: 'models', group: 'Their conversation', key: 'JARVIS_TASK_REASONING', label: 'Thinking between tool steps', kind: 'choice', choices: REASONING, fallback: 'low', hint: 'For OpenRouter models. A model on this PC uses the setting above for the whole reply.' },
  { area: 'models', group: 'Their conversation', key: 'JARVIS_PROVIDER_ORDER', label: 'Providers tried first', kind: 'list', fallback: '', hint: 'Comma separated, in order. The same company every time keeps the prompt in its cache (cheaper, faster). Empty: CoreWeave then StreamLake on DeepSeek V4 Flash.' },
  { area: 'models', group: 'Their conversation', key: 'JARVIS_AVOID_PROVIDERS', label: 'Providers never used', kind: 'list', fallback: 'Relace,Cohere', hint: 'Comma separated. OpenRouter never sends their tool-using replies to these.' },
  { area: 'models', group: 'Each reply: first reply, fact check, combined reply', key: 'JARVIS_DRAFT_MODEL', label: 'First reply', kind: 'engine', fallback: '', hint: 'Blank: their conversation model above. An OpenRouter model, or codex / claude for your ChatGPT or Claude plan. On a plan they answer in words only: no tools (the plans\' command-line tools give back text, not tool calls), and nothing is said until the answer is whole.' },
  { area: 'models', group: 'Each reply: first reply, fact check, combined reply', key: 'JARVIS_CHECK_MODEL', label: 'Fact check', kind: 'engine', fallback: '', hint: 'Checks every reply\'s claims against what they were given (the % under each reply). Blank: their conversation model.' },
  { area: 'models', group: 'Each reply: first reply, fact check, combined reply', key: 'JARVIS_REVISE_MODEL', label: 'Combined reply', kind: 'engine', fallback: '', hint: 'Writes the one answer from their first reply and its check, when Revised reply is on (Settings / General). Blank: their conversation model.' },
  { area: 'models', group: 'Work behind the replies', key: 'JARVIS_BACKGROUND_MODEL', label: 'Background writing', kind: 'local', fallback: '', hint: 'Planning projects, research write-ups, memory filing, background thinking, song words. Blank: your subscriptions.' },
  { area: 'models', group: 'Work behind the replies', key: 'JARVIS_WORKER_MODEL', label: 'Project steps', kind: 'local', fallback: '', hint: 'Does the steps of a project with commands and files on this PC. Blank: your subscriptions. It needs a model that can use tools.' },
  { area: 'models', group: 'Work behind the replies', key: 'JARVIS_LOOK_MODEL', label: 'Looking at the screen', kind: 'local', fallback: '', hint: 'Reads the pictures when they look at your screen. Blank: your subscriptions. It needs a model that sees.' },
  { area: 'models', group: 'Work behind the replies', key: 'JARVIS_FEELINGS_MODEL', label: 'How each line strikes them', kind: 'local', fallback: '', hint: 'Reads every line they hear for their pressure. Blank: NVIDIA, with Groq behind it.' },
  { area: 'models', group: 'Work behind the replies', key: 'JARVIS_LOCAL_CONTEXT', label: 'Room to read in, for models on this PC (tokens)', kind: 'number', fallback: '65536', hint: 'Their instructions, tools and the conversation have to fit in it; past it, the oldest is left out. More takes more graphics memory.' },
  { area: 'models', group: 'Subscriptions (Codex and Claude)', key: 'SUB_ORDER', label: 'Order tried', kind: 'choice', choices: ['codex,claude', 'claude,codex', 'codex', 'claude'], fallback: 'codex,claude', hint: 'Project steps, planning, research write-ups, memory filing and background thinking run on these.' },
  { area: 'models', group: 'Subscriptions (Codex and Claude)', key: 'SUB_QUICK_EFFORT', label: 'Effort for written answers', kind: 'choice', choices: EFFORT, fallback: 'low' },
  { area: 'models', group: 'Subscriptions (Codex and Claude)', key: 'SUB_WORK_EFFORT', label: 'Effort for project steps', kind: 'choice', choices: EFFORT, fallback: 'medium' },
  { area: 'models', group: 'Subscriptions (Codex and Claude)', key: 'SUB_QUICK_TIMEOUT_MIN', label: 'Written answer time limit (minutes)', kind: 'number', fallback: '10' },
  { area: 'models', group: 'Subscriptions (Codex and Claude)', key: 'SUB_WORK_TIMEOUT_MIN', label: 'Project step time limit (minutes)', kind: 'number', fallback: '180' },
  { area: 'models', group: 'Hearing', key: 'STT_PROVIDER', label: 'Who hears first', kind: 'choice', choices: ['groq', 'local'], fallback: 'groq', hint: 'groq: Groq\'s Whisper, with the one on this PC behind it. local: only the Whisper on this PC.' },
  { area: 'models', group: 'Hearing', key: 'GROQ_STT_MODEL', label: 'Groq Whisper model', kind: 'text', fallback: 'whisper-large-v3-turbo' },
  { area: 'models', group: 'Hearing', key: 'WHISPER_MODEL', label: 'Local Whisper (backup ear)', kind: 'text', fallback: 'onnx-community/whisper-large-v3-turbo' },
  { area: 'models', group: 'Hearing', key: 'WHISPER_DEVICE', label: 'Local Whisper runs on', kind: 'choice', choices: ['auto', 'dml', 'cpu'], fallback: 'auto', hint: 'dml is the graphics card; auto tries it, then the processor.' },
  { area: 'models', group: 'Memory and search', key: 'OLLAMA_HOST', label: 'Ollama', kind: 'text', fallback: 'http://127.0.0.1:11434' },
  { area: 'models', group: 'Memory and search', key: 'OLLAMA_EMBED_MODEL', label: 'Search-by-meaning model', kind: 'text', fallback: 'bge-m3' },
  { area: 'models', group: 'Memory and search', key: 'TAVILY_DEPTH', label: 'Web search depth', kind: 'choice', choices: ['basic', 'advanced'], fallback: 'basic', hint: 'basic is 1 Tavily credit a search, advanced is 2.' },
  { area: 'models', group: 'Memory and search', key: 'TAVILY_MAX_RESULTS', label: 'Web search results', kind: 'number', fallback: '5' },
  { area: 'models', group: 'Keys', key: 'OPENROUTER_API_KEY', label: 'OpenRouter', kind: 'secret' },
  { area: 'models', group: 'Keys', key: 'GROQ_API_KEY', label: 'Groq', kind: 'secret' },
  { area: 'models', group: 'Keys', key: 'NVIDIA_API_KEY', label: 'NVIDIA', kind: 'secret' },
  { area: 'models', group: 'Keys', key: 'FISH_API_KEY', label: 'Fish Audio', kind: 'secret' },
  { area: 'models', group: 'Keys', key: 'TAVILY_API_KEY', label: 'Tavily', kind: 'secret' },
  { area: 'models', group: 'Keys', key: 'GITHUB_TOKEN', label: 'GitHub', kind: 'secret', hint: 'Blank: the gh login on this PC.' },
  { area: 'models', group: 'Keys', key: 'SITE_AI_KEY', label: 'AI Evolution site', kind: 'secret' },
  { area: 'models', group: 'Keys', key: 'DISCORD_TOKEN', label: 'Discord bot token', kind: 'secret' },
  // ---- Voice ----
  { area: 'voice', group: 'Speaking', key: 'FISH_TTS_MODEL', label: 'Fish Audio model', kind: 'text', fallback: 's2.1-pro-free' },
  { area: 'voice', group: 'Speaking', key: 'FISH_LANGUAGE', label: 'Language', kind: 'text', fallback: 'en' },
  { area: 'voice', group: 'Listening in the call', key: 'VOICE_SILENCE_MS', label: 'A line is over after this much silence (ms)', kind: 'number', fallback: '900' },
  { area: 'voice', group: 'Listening in the call', key: 'VOICE_MIN_UTTERANCE_MS', label: 'Shorter than this is noise (ms)', kind: 'number', fallback: '700' },
  { area: 'voice', group: 'Listening in the call', key: 'INTERRUPT_MIN_MS', label: 'Talking over them this long cuts them off (ms)', kind: 'number', fallback: '1500' },
  { area: 'voice', group: 'Listening in the call', key: 'VOICE_POST_TRANSCRIPTS', label: 'Post the call\'s transcript in its text channel', kind: 'switch', fallback: 'true' },
];
const BY_KEY = new Map(DEFS.map((d) => [d.key, d]));

// ---- .env ----
const lines = () => (existsSync(FILE) ? readFileSync(FILE, 'utf8').replace(/^﻿/, '').split(/\r?\n/) : []);
const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
function unquote(v) {
  const s = v.trim();
  if (/^".*"$/.test(s) || /^'.*'$/.test(s)) return s.slice(1, -1);
  return s.replace(/\s+#.*$/, '').trim();
}
function values() {
  const out = {};
  for (const l of lines()) { const m = LINE.exec(l); if (m) out[m[1]] = unquote(m[2]); }
  return out;
}
const startedWith = { ...process.env };
// Keys changed since the last start, so the window can say a restart is needed.
const changed = new Set();

function effective(d, env) {
  for (const k of [d.key, ...(d.also ?? [])]) if (String(env[k] ?? '').trim() !== '') return { value: env[k], from: k };
  return { value: d.fallback ?? '', from: null };
}

export function list(area) {
  const env = values();
  return DEFS.filter((d) => !area || d.area === area).map((d) => {
    const now = effective(d, startedWith);
    const file = effective(d, env);
    const base = { key: d.key, area: d.area, group: d.group, label: d.label, kind: d.kind, choices: d.choices ?? null, hint: d.hint ?? '', fallback: d.fallback ?? '', changed: changed.has(d.key) };
    if (d.kind === 'secret') return { ...base, set: Boolean(String(env[d.key] ?? '').trim()) };
    return { ...base, value: file.value, from: file.from, running: now.value };
  });
}

function clean(d, raw) {
  const v = String(raw ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (d.kind === 'number') {
    if (v === '') return '';
    if (!Number.isFinite(Number(v)) || Number(v) < 0) throw new Error(`${d.label} is a number.`);
    return String(Number(v));
  }
  if (d.kind === 'choice' && v !== '' && !d.choices.includes(v)) throw new Error(`${d.label} is one of: ${d.choices.join(', ')}.`);
  // A model on this PC: "local:<its name in Ollama>", taken by every model setting.
  if (['engine', 'model', 'local'].includes(d.kind) && /^local:/i.test(v)) {
    const name = v.slice(6).trim();
    if (!/^[\w.-]+(\/[\w.-]+)*(:[\w.-]+)?$/.test(name)) throw new Error(`${d.label}: give the model's name as Ollama lists it, like local:gemma4:12b.`);
    return `local:${name}`;
  }
  if (d.kind === 'local' && v !== '') throw new Error(`${d.label} is blank, or a model on this PC like local:gemma4:12b.`);
  if (d.kind === 'engine') {
    if (v === '' || /^(codex|claude)$/i.test(v)) return v.toLowerCase();
    if (!/^~?[\w.-]+\/[\w.:@-]+$/.test(v)) throw new Error(`${d.label} is blank, codex, claude, a model on this PC like local:gemma4:12b, or an OpenRouter model id like deepseek/deepseek-v4-flash.`);
    return v;
  }
  if (d.kind === 'switch') return /^(1|true|yes|on)$/i.test(v) ? 'true' : 'false';
  if (d.kind === 'list') return v.split(',').map((s) => s.trim()).filter(Boolean).join(',');
  if (d.kind === 'secret' && !v) throw new Error('Paste the new key first.');
  return v;
}
const quoted = (v) => (/[\s#"']/.test(v) ? `"${v.replace(/"/g, '\\"')}"` : v);

// One setting written into .env (the line replaced where it is, or added at the end). '' clears it back to its default.
export function set(key, raw) {
  const d = BY_KEY.get(String(key));
  if (!d) throw new Error(`${key} isn't a setting the window changes.`);
  const v = clean(d, raw);
  const all = lines();
  if (existsSync(FILE)) copyFileSync(FILE, BACKUP);
  const at = all.findIndex((l) => LINE.exec(l)?.[1] === d.key);
  const line = `${d.key}=${quoted(v)}`;
  if (at >= 0) all[at] = line;
  else {
    while (all.length && !all.at(-1).trim()) all.pop();
    if (!all.some((l) => /^# Set from .+'s window/.test(l))) all.push('', '# Set from ' + NAME + '\'s window');
    all.push(line);
  }
  writeFileSync(FILE, `${all.join('\n').replace(/\n+$/, '')}\n`);
  changed.add(d.key);
  log('settings', { message: `${d.key} changed from the window`, ...(d.kind !== 'secret' && { value: v }) });
  return d.kind === 'secret' ? `${d.label} key saved. It is used from the next start.` : `${d.label} is now ${v === '' ? `back to the default (${d.fallback || 'blank'})` : v}. In effect from the next start.`;
}

export const pending = () => [...changed];
