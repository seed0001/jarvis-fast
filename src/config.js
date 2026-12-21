import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync } from 'node:fs';
import dotenv from 'dotenv';

// Everything this bot needs is in this folder: its .env (the same keys and Discord login as Jarvis in the workshop),
// its data/ (history, notes, jobs, log) and its node_modules.
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The installed application (OpenSteward.exe in this folder, put there by its installer; gui/desktop.js): the
// application starts the assistant, brings them back, opens setup and installs updates. Without it this is a source
// checkout or an older folder copy, run by start.bat, setup.bat and jarvis-gui.bat.
export const INSTALLED = existsSync(path.join(ROOT, 'OpenSteward.exe'));
// JARVIS_DATA_DIR: a throwaway data folder (scripts/check.mjs), so a check never writes into the real thread.
export const DATA_DIR = process.env.JARVIS_DATA_DIR || path.join(ROOT, 'data');
mkdirSync(DATA_DIR, { recursive: true });
// The persona and voice (self.js): config/persona.md and config/voice.json. JARVIS_CONFIG_DIR: a throwaway for checks.
export const CONFIG_DIR = process.env.JARVIS_CONFIG_DIR || path.join(ROOT, 'config');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

const env = process.env;
const list = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// The owner's name: what the assistant calls the person they work for, everywhere they talk about them (the instructions,
// replies, memory). The setup app asks for it; an install from before setup existed keeps the original owner's.
export const OWNER = String(env.OWNER_NAME ?? '').trim() || 'Owner';
// The assistant's own name: whatever the owner calls them. There is no default name: the setup app makes the owner
// name them before anything else, and they don't start without one ("Assistant" is only what the code falls back to
// if the setting is ever emptied by hand). Everything they say, hear as their name, or are called uses this.
export const NAME = String(env.ASSISTANT_NAME ?? '').trim() || 'Assistant';
// The name as it sits inside a regular expression, for matching it in what people say or type.
export const NAME_RE = NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Spellings speech-to-text gives a name by ear. Those spellings wake the assistant too, only when that is their name.
const HEARD_AS = { jarvis: ['jervis', 'jarvas', 'jarves', 'jarvus', 'javis', 'jarbis', 'jarvath', 'garvis', 'garbus', 'gervin', 'garbeth', 'garber'] };
const num = (v, d) => (Number.isFinite(Number(v)) && String(v ?? '').trim() !== '' ? Number(v) : d);

export const config = {
  token: env.DISCORD_TOKEN ?? '',
  guildId: env.GUILD_ID ?? '',
  // The only person the assistant listens to, in text and in voice.
  ownerIds: list(env.OWNER_IDS),
  // Their name wakes them (or the wake words set by hand), plus the spellings Whisper gives that name by ear.
  wakeWords: [...new Set(list(env.WORKSHOP_WAKE_WORD || NAME).map((w) => w.toLowerCase()).flatMap((w) => [w, ...(HEARD_AS[w] ?? [])]))],
  openrouter: {
    apiKey: env.OPENROUTER_API_KEY ?? '',
    model: env.JARVIS_MODEL || env.WORKSHOP_MODEL || env.OPENROUTER_MODEL || '~deepseek/deepseek-v4-flash-latest',
    reasoning: env.JARVIS_REASONING || env.WORKSHOP_REASONING || 'none',
    // Once they're working (every step after a tool ran), they think before the next step at this effort. With none they
    // planned out loud one step at a time (2026-12-02: 61 tool calls over 44 model rounds in the 7 longest requests,
    // "Let me..." said 94 times). The first step of every reply stays at `reasoning` above, so the first words come as
    // fast as before.
    taskReasoning: env.JARVIS_TASK_REASONING || 'low',
    // Companies OpenRouter must not send the tool-using replies to. Relace loses parts of a tool call (2026-12-09: the
    // same wiki save, 5 of 5 came back with only the title from Relace; Cohere and DigitalOcean, 10 of 10 whole).
    // The wiki loop that day was this.
    // Cohere too since 2026-12-20: the same wiki check came back from Cohere 5 of 5 times without the page's category
    // and summary (and once without its body), and 2 of 2 whole from CoreWeave and StreamLake.
    avoid: (env.JARVIS_AVOID_PROVIDERS ?? 'Relace,Cohere').split(',').map((s) => s.trim()).filter(Boolean),
    // Companies OpenRouter tries first, in order (others only when these can't take it). Each company keeps its own
    // cache: found 2026-12-20, one call went to Cohere, the next to CoreWeave, then DeepInfra, DigitalOcean, StreamLake,
    // and each change read the whole prompt at full price again. DeepSeek V4 Flash: CoreWeave then StreamLake, both whole
    // tool calls and an unchanged prompt read 96-98% from cache in that day's tests.
    order: (env.JARVIS_PROVIDER_ORDER || (/deepseek-v4-flash/i.test(env.JARVIS_MODEL || env.WORKSHOP_MODEL || env.OPENROUTER_MODEL || '~deepseek/deepseek-v4-flash-latest') ? 'CoreWeave,StreamLake' : '')).split(',').map((s) => s.trim()).filter(Boolean),
  },
  // Revised reply (Travis, 2026-12-17): on, the first answer isn't shown or said; it goes through the claim check
  // (grounding.js) and the assistant writes one combined answer from the two, and only that one goes out. Slower, by a check and
  // a rewrite.
  revisedReply: /^(1|true|yes|on)$/i.test(String(env.JARVIS_REVISED_REPLY ?? '').trim()),
  // The three slots of a reply (Travis, 2026-12-17: "3 model selections ... select between my subscriptions to
  // utilize them in any one of those slots"): the first reply, the fact check of it, and the combined reply. Each is
  // blank (the conversation model above), an OpenRouter model id, or codex / claude for the owner's ChatGPT or Claude plan
  // (slots.js). A subscription in the first-reply slot answers without the tools: the CLIs give back text only.
  slots: {
    draft: (env.JARVIS_DRAFT_MODEL ?? '').trim(),
    check: (env.JARVIS_CHECK_MODEL ?? '').trim(),
    revise: (env.JARVIS_REVISE_MODEL ?? '').trim(),
  },
  // Every model setting also takes "local:<name>", a model on this PC in Ollama (local.js). These four are the jobs
  // that had no model setting of their own: blank is what they always ran on (the subscriptions; for feelings, NVIDIA
  // then Groq). context: how many tokens a local model is given to read in.
  local: {
    context: Math.max(4096, num(env.JARVIS_LOCAL_CONTEXT, 65_536)),
    background: (env.JARVIS_BACKGROUND_MODEL ?? '').trim(),
    worker: (env.JARVIS_WORKER_MODEL ?? '').trim(),
    look: (env.JARVIS_LOOK_MODEL ?? '').trim(),
    feelings: (env.JARVIS_FEELINGS_MODEL ?? '').trim(),
  },
  // Whose Whisper hears first: groq, or local (the one on this PC, and then nothing goes to Groq).
  hearing: /^local$/i.test(String(env.STT_PROVIDER ?? '').trim()) ? 'local' : 'groq',
  groq: { apiKey: env.GROQ_API_KEY ?? '', model: env.GROQ_STT_MODEL || 'whisper-large-v3-turbo' },
  // The pressure's intake reads each line on NVIDIA (intake.js).
  nvidiaKey: env.NVIDIA_API_KEY ?? '',
  // The backup ear when Groq can't take a line: Whisper on this PC (voice/whisper-local.js), the workshop's settings.
  whisper: { model: env.WHISPER_MODEL || 'onnx-community/whisper-large-v3-turbo', device: env.WHISPER_DEVICE || 'auto' },
  fish: { apiKey: env.FISH_API_KEY ?? '', model: env.FISH_TTS_MODEL || 's2.1-pro-free' },
  // Web search and page reading (the owner's Tavily key and settings, the same as the workshop's).
  tavily: { apiKey: env.TAVILY_API_KEY ?? '', depth: env.TAVILY_DEPTH || 'basic', maxResults: num(env.TAVILY_MAX_RESULTS, 5) },
  // Memory's search by meaning: embeddings on the PC's Ollama (the same settings as the workshop's).
  ollama: { host: env.OLLAMA_HOST || 'http://127.0.0.1:11434', embedModel: env.OLLAMA_EMBED_MODEL || 'bge-m3' },
  // GitHub: GITHUB_TOKEN when set, otherwise the login of the gh CLI on this PC (read at start, never written anywhere).
  githubToken: env.GITHUB_TOKEN ?? '',
  language: env.FISH_LANGUAGE || 'en',
  // The voice: Ryan (Microsoft neural), the workshop Jarvis's. (LuxTTS was tried on 2026-12-02 and taken out the same
  // day at Travis's word.) A 32-character id is a Fish Audio voice, edge:<name> a Microsoft neural voice. Fish failing
  // falls back to Ryan. This is the voice when config/voice.json names none: the voice in use is self.js voiceId().
  voiceId: env.JARVIS_VOICE_ID || 'edge:en-GB-RyanNeural',
  fallbackVoiceId: 'edge:en-GB-RyanNeural',
  voice: {
    silenceMs: num(env.VOICE_SILENCE_MS, 900),
    minUtteranceMs: num(env.VOICE_MIN_UTTERANCE_MS, 700),
    // Travis talking over the assistant this long, in real words (two or more), cuts them off (voice/call.js).
    cutMs: num(env.INTERRUPT_MIN_MS, 1500),
    postTranscripts: !/^(0|false|no|off)$/i.test(env.VOICE_POST_TRANSCRIPTS ?? 'true'),
  },
  // The face: the avatar project's face server (Jay, C:\Bots\avatar chat/server.py). Blank: no face (voice/face.js).
  face: { url: String(env.FACE_URL ?? '').trim().replace(/\/+$/, '') },
  // The AI Evolution site, where the assistant is Travis's AI (site.js, site-link.js). No key: not on the site.
  site: { url: String(env.SITE_URL ?? '').trim().replace(/\/+$/, ''), key: String(env.SITE_AI_KEY ?? '').trim() },
  // How many past messages ride along with every turn; older ones fold into the running summary.
  historyKeep: num(env.JARVIS_HISTORY, 30),
  toolRounds: num(env.JARVIS_TOOL_ROUNDS, 40),
};

export const isOwner = (userId) => config.ownerIds.includes(String(userId));
