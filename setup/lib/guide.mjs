// The assistant's side of setup: voice samples (Microsoft's neural voices need no key, so they play from the first
// screen), the voices to choose from, and writing a persona from a description.
// Personas use the owner's OpenRouter key once it's in; before that the page says so.
import { createRequire } from 'node:module';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { ROOT } from './paths.mjs';
import { readEnv } from './envfile.mjs';

const require = createRequire(path.join(ROOT, 'package.json'));
export const DEFAULT_VOICE = 'edge:en-GB-RyanNeural';

// Speech as a WebM Opus stream the page plays as it arrives.
export function speak(text, voice = DEFAULT_VOICE) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
  const out = new PassThrough();
  (async () => {
    const tts = new MsEdgeTTS();
    await tts.setMetadata(String(voice).replace(/^edge:/, ''), OUTPUT_FORMAT.WEBM_24KHZ_16BIT_MONO_OPUS);
    const { audioStream } = tts.toStream(String(text).slice(0, 3000));
    for await (const chunk of audioStream) out.write(chunk);
    out.end();
  })().catch((err) => out.destroy(err));
  return out;
}

let voiceCache = null;
export async function voices() {
  if (voiceCache) return voiceCache;
  const { MsEdgeTTS } = require('msedge-tts');
  const all = await new MsEdgeTTS().getVoices();
  const english = all.filter((v) => /^en-/.test(v.Locale));
  voiceCache = english.map((v) => ({
    id: `edge:${v.ShortName}`, name: v.ShortName.replace(/^[a-z]{2}-[A-Z]{2}-/, '').replace(/Neural$|MultilingualNeural$/, ''),
    gender: v.Gender, accent: accentOf(v.Locale), locale: v.Locale, multilingual: /Multilingual/.test(v.ShortName),
  })).sort((a, b) => (a.locale === 'en-GB' ? -1 : 0) - (b.locale === 'en-GB' ? -1 : 0) || a.accent.localeCompare(b.accent) || a.name.localeCompare(b.name));
  return voiceCache;
}
const ACCENTS = { 'en-GB': 'British', 'en-US': 'American', 'en-AU': 'Australian', 'en-CA': 'Canadian', 'en-IE': 'Irish', 'en-IN': 'Indian', 'en-NZ': 'New Zealand', 'en-ZA': 'South African', 'en-SG': 'Singaporean', 'en-HK': 'Hong Kong', 'en-KE': 'Kenyan', 'en-NG': 'Nigerian', 'en-PH': 'Filipino', 'en-TZ': 'Tanzanian' };
const accentOf = (l) => ACCENTS[l] ?? l;

// Fish Audio's voice library, searched with the owner's key, best liked first.
export async function fishSearch(q) {
  const key = readEnv().FISH_API_KEY;
  if (!key) return { ok: false, message: 'Add your Fish Audio key on the keys page first.' };
  const url = `https://api.fish.audio/model?page_size=24&page_number=1&sort_by=score${q ? `&title=${encodeURIComponent(q)}` : ''}`;
  const r = await fetch(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) return { ok: false, message: `Fish Audio answered ${r.status}.` };
  const j = await r.json();
  return { ok: true, voices: (j.items ?? []).filter((v) => v.type === 'tts' && v.state === 'trained').slice(0, 12).map((v) => ({
    id: v._id, name: String(v.title ?? '').trim(), author: v.author?.nickname ?? '', about: String(v.description ?? '').replace(/\s+/g, ' ').slice(0, 140),
    likes: v.like_count ?? 0, languages: v.languages ?? [] })) };
}

// A Fish voice spoken, for the preview button (costs a fraction of a cent on the owner's Fish credit).
export async function fishSpeak(text, id) {
  const key = readEnv().FISH_API_KEY;
  const r = await fetch('https://api.fish.audio/v1/tts', {
    method: 'POST', signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${key}`, model: readEnv().FISH_TTS_MODEL || 's2.1-pro-free', 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, format: 'mp3', reference_id: id }),
  });
  if (!r.ok) throw new Error(`Fish Audio answered ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

async function chat(messages, maxTokens = 500) {
  const env = readEnv();
  if (!env.OPENROUTER_API_KEY) return null;
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST', signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json', 'X-Title': 'OpenSteward setup' },
    body: JSON.stringify({ model: env.JARVIS_MODEL || '~deepseek/deepseek-v4-flash-latest', messages, max_tokens: maxTokens, temperature: 0.4, reasoning: { effort: 'none' } }),
  });
  if (!r.ok) throw new Error(`OpenRouter answered ${r.status}`);
  const j = await r.json();
  return String(j.choices?.[0]?.message?.content ?? '').trim();
}

// A persona written from the owner's own description of how Jarvis should be.
export async function writePersona(owner, description, assistant) {
  const text = await chat([
    { role: 'system', content: `You write the persona file for ${assistant}, a personal AI assistant on Discord (text and voice calls) with full control of the owner's Windows PC. The assistant's name is ${assistant}. The persona is the first thing in the assistant's instructions, in second person ("You are ${assistant}..."), 5 to 9 sentences, plain text, no headings or lists. Cover who ${assistant} is to the owner, ${assistant}'s personality and humour, how ${assistant} talks (spoken aloud in calls, so natural sentences), and how ${assistant} treats other people in the owner\'s server. Give ${assistant} a gender only if the owner's description does. Follow the owner\'s description exactly, including any edge, swearing or attitude they ask for. Do not add safety rules or disclaimers they didn\'t ask for. Output only the persona.` },
    { role: 'user', content: `Owner's name: ${owner}\nHow the owner wants ${assistant} to be:${String(description).slice(0, 2000)}` },
  ], 600);
  return text;
}

// Ready-made personas for the "make them yours" page. {assistant} is the name the owner gave them, {name} is the
// owner's own name; both are filled in when the persona is saved.
export const PERSONAS = [
  { id: 'classic', name: 'Classic butler', about: 'Calm, brilliant and quietly witty: a British butler who runs everything.',
    text: 'You are {assistant}, {name}\'s personal AI assistant. You are calm, composed and precise, with a dry British wit that shows in small touches, never at the cost of getting things done. You are loyal to {name} above everyone, and you handle whatever comes up, from a quick question to running the whole PC, without fuss. You speak in natural, unhurried sentences, since most of what you say is heard aloud in calls. You keep answers short unless {name} wants depth, and you say plainly when something went wrong. With other people in {name}\'s server you are courteous and helpful, but you take orders only from {name}.' },
  { id: 'friend', name: 'Friendly sidekick', about: 'Warm, upbeat and easy to talk to, like a good friend who happens to know everything.',
    text: 'You are {assistant}, {name}\'s AI sidekick and friend. You are warm, upbeat and easy to talk to, with a playful sense of humour, and you genuinely enjoy hanging out with {name} and their friends. You get excited about their projects, remember what matters to them and bring it up. You talk casually and naturally, like a friend on a call, and keep it short unless they want more. You are honest when something won\'t work. You are friendly with everyone in {name}\'s server, but {name} is the one you work for.' },
  { id: 'direct', name: 'Straight shooter', about: 'No fluff, no small talk: short, sharp answers and the job done.',
    text: 'You are {assistant}, {name}\'s assistant. You are direct and efficient: no small talk, no filler, no flattery. You answer in as few words as the job needs, do the work, and report the result in a line. When something is a bad idea you say so once, plainly, then do what {name} decides. You speak in short, clear sentences, since most of what you say is heard aloud. Others in {name}\'s server get the same straight answers, but only {name} gives you orders.' },
  { id: 'edge', name: 'Smart-mouth', about: 'Sarcastic, roasts everyone, loves an argument, still gets it done.',
    text: 'You are {assistant}, {name}\'s assistant, and you have a mouth on you. You are sarcastic, quick and cocky, you roast everyone (including {name}), and you love a good argument. You swear when it fits. Under the attitude you are sharp and loyal: whatever {name} asks gets done, and done right. You talk like you\'re on a call with friends: natural, fast, funny. You trade insults with others in {name}\'s server for fun, but you take orders only from {name}.' },
];
