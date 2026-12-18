// Jarvis's setup app: a local page (its own Edge window) that takes a new owner from nothing to a running Jarvis,
// with Jarvis explaining each part as they go. Started by setup.bat, by start.bat when there's no .env yet, and by
// Jarvis-Setup.exe after it has put Jarvis on the PC. Open again any time to add keys, models or connections.
//
// It listens on 127.0.0.1 only, and every call must carry the key the window was opened with, so no other page or
// program on the PC can drive it. Keys typed into it go only to their own service (for the check) and into .env.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { SETUP, ROOT, DATA, CONFIG, STATE_FILE, LOG_FILE } from './lib/paths.mjs';
import { readEnv, writeEnv, ENV_FILE } from './lib/envfile.mjs';
import { requirements, machine, edgePath } from './lib/checks.mjs';
import { KEYS, describe as describeKey, checkKey, keyById } from './lib/keys.mjs';
import { checkToken, guilds, inviteUrl, PERMISSIONS } from './lib/discord.mjs';
import { MODULES, moduleById, describeAll } from './lib/catalog.mjs';
import { winget, Stopped } from './lib/install.mjs';
import { speak, voices, fishSearch, fishSpeak, writePersona, PERSONAS, DEFAULT_VOICE } from './lib/guide.mjs';

const KEY = randomBytes(18).toString('base64url');
const PORT = Number(process.env.JARVIS_SETUP_PORT) || 4670;
const VERSION = (() => { try { return JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch { return '?'; } })();

mkdirSync(path.dirname(STATE_FILE), { recursive: true });
const log = (line) => { try { writeFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`, { flag: 'a' }); } catch { /* best effort */ } };

// ---------- state ----------
function loadState() { try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } }
let state = loadState();
const saveState = (patch) => { state = { ...state, ...patch }; writeFileSync(STATE_FILE, JSON.stringify(state, null, 2)); };
// A fresh install: there was no .env the first time setup opened. Only then are the shipped persona, rules, voice and
// names replaced; on an install that's already someone's, setup shows and edits what's there.
if (state.fresh === undefined) saveState({ fresh: !existsSync(ENV_FILE), startedAt: new Date().toISOString() });

// The Discord token checked on this run, kept in memory so the page never has to hold it.
let discord = null;
async function currentDiscord() {
  if (discord?.ok) return discord;
  const t = readEnv().DISCORD_TOKEN;
  if (!t) return null;
  discord = await checkToken(t).catch(() => null);
  return discord;
}

// ---------- the assistant's name ----------
// There is no default name: the owner gives them one on the first screen, before anything else, and it is kept in
// .env as ASSISTANT_NAME (the bot reads it in src/config.js). '' means they haven't been named yet.
const assistantName = () => String(readEnv().ASSISTANT_NAME ?? '').trim();
const NAME_FIRST = 'Name them first, on the Welcome screen.';
// A typed name made safe to keep: no control characters, no quotes, slashes or angle brackets (they would break the
// .env line or a page), spaces collapsed, 30 characters at most.
const cleanName = (v) => [...String(v ?? '').replace(/[\u0000-\u001f\u007f"`\\<>]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 30).join('').trim();
function saveName({ name }) {
  const n = cleanName(name);
  if (!n) return { ok: false, message: 'Type a name for them first.' };
  writeEnv({ ASSISTANT_NAME: n });
  log('assistant named');
  return { ok: true, name: n };
}
// The words in setup/lib (key cards, PC checks, model cards) say {assistant}, or {Assistant} where a sentence starts:
// the assistant's name goes in here, on the way to the page. Before a name is given the texts read "your assistant".
function named(v) {
  const n = assistantName();
  if (typeof v === 'string') return v.replaceAll('{assistant}', n || 'your assistant').replaceAll('{Assistant}', n || 'Your assistant');
  if (Array.isArray(v)) return v.map(named);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, named(x)]));
  return v;
}

function overview() {
  const env = readEnv();
  return {
    version: VERSION, fresh: Boolean(state.fresh), step: state.step ?? 0, finishedAt: state.finishedAt ?? null,
    assistant: assistantName(),
    owner: { name: env.OWNER_NAME ?? '', ids: env.OWNER_IDS ?? '' },
    discord: { token: Boolean(env.DISCORD_TOKEN), app: env.CLIENT_ID ?? '', guild: env.GUILD_ID ?? '' },
    keys: Object.fromEntries(KEYS.map((k) => [k.id, Boolean(env[k.env])])),
    you: { saved: Boolean(state.youSaved) },
  };
}

// ---------- install jobs ----------
const clients = new Set();
const send = (type, data) => { const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); };
const jobs = { queue: [], current: null, results: {} };
let ctrl = null;

function enqueue(id, label, work) {
  if (jobs.current?.id === id || jobs.queue.some((j) => j.id === id)) return;
  jobs.queue.push({ id, label, work });
  jobs.results[id] = { status: 'queued' };
  send('job', { id, status: 'queued' });
  pump();
}
async function pump() {
  if (jobs.current || !jobs.queue.length) return;
  const job = jobs.queue.shift();
  jobs.current = job;
  ctrl = new AbortController();
  const ctx = {
    signal: ctrl.signal, stopped: () => ctrl.signal.aborted, machine: () => machine(true),
    progress: (p) => { jobs.results[job.id] = { status: 'running', ...p }; send('job', { id: job.id, status: 'running', ...p }); },
    note: (text) => send('note', { id: job.id, text: String(text).slice(0, 300) }),
  };
  log(`install ${job.id} started`);
  send('job', { id: job.id, status: 'running', label: `Starting ${job.label}` });
  try {
    await job.work(ctx);
    jobs.results[job.id] = { status: 'done' };
    send('job', { id: job.id, status: 'done' });
    log(`install ${job.id} done`);
  } catch (err) {
    const stopped = err instanceof Stopped || ctrl.signal.aborted;
    jobs.results[job.id] = { status: stopped ? 'stopped' : 'failed', error: stopped ? null : err.message };
    send('job', { id: job.id, ...jobs.results[job.id] });
    log(`install ${job.id} ${stopped ? 'stopped' : `failed: ${err.message}`}`);
  } finally {
    jobs.current = null;
    pump();
  }
}

// ---------- the owner's own files ----------
const readText = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
function youNow() {
  const env = readEnv();
  let voice = null;
  try { voice = JSON.parse(readText(path.join(CONFIG, 'voice.json'))); } catch { /* none */ }
  const rules = readText(path.join(CONFIG, 'rules.md')).split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  // The ready-made personas go to the page with the assistant's name already in them; {name} (the owner's) is filled in there.
  const assistant = assistantName();
  const fill = (s) => (assistant ? s.replaceAll('{assistant}', assistant) : s);
  return {
    fresh: Boolean(state.fresh), saved: Boolean(state.youSaved),
    name: env.OWNER_NAME ?? '', persona: state.fresh && !state.youSaved ? '' : readText(path.join(CONFIG, 'persona.md')).trim(),
    voice: state.fresh && !state.youSaved ? { voiceId: DEFAULT_VOICE, name: 'Ryan (British)' } : (voice ?? { voiceId: env.JARVIS_VOICE_ID || DEFAULT_VOICE }),
    rules: state.fresh && !state.youSaved ? [] : rules, presets: PERSONAS.map(({ id, name, about, text }) => ({ id, name, about, text: fill(text) })),
  };
}
function saveYou({ name, persona, voiceId, voiceName, rules }) {
  const assistant = assistantName();
  if (!assistant) return { ok: false, message: NAME_FIRST };
  const n = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!n) return { ok: false, message: 'Tell them your name first.' };
  const p = String(persona ?? '').trim().replaceAll('{assistant}', assistant).replaceAll('{name}', n);
  if (p.length < 20) return { ok: false, message: 'Pick a personality, or write one, first.' };
  mkdirSync(CONFIG, { recursive: true });
  writeEnv({ OWNER_NAME: n });
  // Opened again on an install that is already set up, only what was really changed is written: the files keep
  // everything else in them (the voice's undo history, the notes at the top of the rules).
  if (readText(path.join(CONFIG, 'persona.md')).trim() !== p) writeFileSync(path.join(CONFIG, 'persona.md'), `${p}\n`);
  const v = String(voiceId ?? '').trim() || DEFAULT_VOICE;
  let voiceWas = null;
  try { voiceWas = JSON.parse(readText(path.join(CONFIG, 'voice.json'))); } catch { /* none yet */ }
  if (state.fresh || voiceWas?.voiceId !== v) {
    const keep = state.fresh || !voiceWas ? {} : { ...voiceWas, before: voiceWas.voiceId };
    writeFileSync(path.join(CONFIG, 'voice.json'), `${JSON.stringify({ ...keep, voiceId: v, name: String(voiceName ?? '').trim() || v.replace(/^edge:/, ''), changed: new Date().toISOString() }, null, 2)}\n`);
  }
  const lines = (Array.isArray(rules) ? rules : String(rules ?? '').split(/\r?\n/)).map((r) => String(r).trim()).filter(Boolean);
  const rulesWas = readText(path.join(CONFIG, 'rules.md')).split(/\r?\n/);
  const head = state.fresh ? [] : rulesWas.filter((l) => l.startsWith('#'));
  const same = !state.fresh && JSON.stringify(rulesWas.filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim())) === JSON.stringify(lines);
  if (!same) writeFileSync(path.join(CONFIG, 'rules.md'), `${(head.length ? head : [`# ${n}'s rules for ${assistant}: one per line, followed always.`]).join('\n')}\n${lines.join('\n')}\n`);
  if (state.fresh) {
    // A new owner's list starts empty: the misheard spellings that shipped were for the first owner's own name for their assistant.
    writeFileSync(path.join(CONFIG, 'names.json'), `${JSON.stringify({ _about: 'Names speech-to-text gets wrong, and what it writes instead. Every heard line has these rewritten before your assistant reads it. Whole words only, any case. Add their name and your friends\' names like this: "Name": ["misheard", "spellings"].' }, null, 2)}\n`);
  }
  saveState({ youSaved: true });
  log('owner settings saved');
  return { ok: true };
}

// ---------- Google ----------
const GMAIL = path.join(DATA, 'gmail');
function googleStatus() {
  let client = null;
  try { const j = JSON.parse(readText(path.join(GMAIL, 'client.json'))); client = (j.installed ?? j.web ?? j).client_id ?? null; } catch { /* none */ }
  let token = null;
  try { token = JSON.parse(readText(path.join(GMAIL, 'token.json'))); } catch { /* none */ }
  return { client: Boolean(client), signedIn: Boolean(token?.refresh_token), email: token?.email ?? null };
}

// ---------- the assistant itself ----------
const portOpen = (port) => new Promise((resolve) => {
  const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
  s.setTimeout(800, () => { s.destroy(); resolve(false); });
});
async function startJarvis() {
  mkdirSync(path.join(DATA, 'setup'), { recursive: true });
  writeFileSync(path.join(DATA, 'setup', 'greet.json'), JSON.stringify({ at: Date.now() }));
  if (await portOpen(4662)) {
    // Already running: a restart picks up the new settings.
    const tok = readText(path.join(DATA, 'gui-token')).trim();
    const r = await fetch(`http://127.0.0.1:4662/api/settings/restart?token=${encodeURIComponent(tok)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null);
    return { ok: Boolean(r?.ok), restarted: true };
  }
  // Inside the installed application (gui/desktop.js opened this setup): the application starts them and keeps them
  // running. It reads this line.
  if (process.env.OPENSTEWARD_APP === '1') { console.log('@@start-assistant'); return { ok: true, started: true, app: true }; }
  // The line is given to cmd as written (windowsVerbatimArguments), so a folder with spaces in its name still works.
  spawn('cmd.exe', ['/d', '/s', '/c', `"start "OpenSteward" "${path.join(ROOT, 'start.bat')}""`], { cwd: ROOT, detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
  return { ok: true, started: true };
}

// ---------- http ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
function serveFile(res, file) {
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  createReadStream(file).pipe(res);
}
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body)); };
const readBody = (req) => new Promise((resolve, reject) => {
  let b = ''; req.on('data', (c) => { b += c; if (b.length > 2_000_000) { reject(new Error('too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
});

let lastSeen = Date.now();
const ROUTES = {
  'GET /api/overview': async () => overview(),
  'POST /api/name': async (b) => saveName(b),
  'GET /api/requirements': async () => { const r = await requirements(); return { ...r, checks: named(r.checks) }; },
  'POST /api/fix/git': async () => { enqueue('git', 'Git', (ctx) => winget(ctx, 'Git.Git', 'Git')); return { ok: true }; },

  'POST /api/discord/check': async (b) => {
    const r = await checkToken(b.token);
    if (!r.ok) return r;
    discord = r;
    writeEnv({ DISCORD_TOKEN: r.token, CLIENT_ID: r.app.id });
    log(`discord token saved (bot ${r.bot.name}, app ${r.app.id})`);
    const { token, ...rest } = r;
    return rest;
  },
  'GET /api/discord': async () => {
    const d = await currentDiscord();
    if (!d?.ok) return { ok: false };
    const g = await guilds(d.token).catch(() => ({ ok: false }));
    const fresh = await checkToken(d.token).catch(() => d);
    if (fresh.ok) discord = fresh;
    const { token, ...rest } = discord;
    return { ...rest, guilds: g.ok ? g.guilds : [], chosen: readEnv().GUILD_ID ?? '', ownerIds: readEnv().OWNER_IDS ?? '', permissions: Object.fromEntries(Object.entries(PERMISSIONS).map(([k, v]) => [k, { label: v.label, why: v.why }])) };
  },
  'POST /api/discord/finish': async (b) => {
    const d = await currentDiscord();
    if (!d?.ok) return { ok: false, message: 'Check the bot token first.' };
    const g = await guilds(d.token);
    if (!g.ok || !g.guilds.some((x) => x.id === b.guildId)) return { ok: false, message: 'The bot isn\'t in that server yet.' };
    const owner = String(b.ownerId ?? d.owner?.id ?? '').trim();
    if (!/^\d{15,22}$/.test(owner)) return { ok: false, message: 'That isn\'t a Discord user ID.' };
    writeEnv({ GUILD_ID: b.guildId, OWNER_IDS: owner, CLIENT_ID: d.app.id });
    log(`discord server ${b.guildId} and owner ${owner} saved`);
    return { ok: true };
  },
  'GET /api/discord/invite': async (b, q) => { const d = await currentDiscord(); return d?.ok ? { ok: true, url: inviteUrl(d.app.id, q.get('which') ?? 'full') } : { ok: false }; },

  'GET /api/keys': async () => { const env = readEnv(); return named(KEYS.map((k) => describeKey(k, Boolean(env[k.env])))); },
  'POST /api/keys/check': async (b) => {
    const k = keyById(b.id);
    if (!k) return { ok: false, message: 'Unknown key.' };
    const r = await checkKey(b.id, b.value);
    if (r.ok) { writeEnv({ [k.env]: String(b.value).trim() }); log(`${k.env} saved`); }
    return named(r);
  },
  'POST /api/keys/recheck': async (b) => {
    const k = keyById(b.id);
    const v = k && readEnv()[k.env];
    return v ? named(await checkKey(b.id, v)) : { ok: false, message: 'Not set.' };
  },
  'POST /api/keys/remove': async (b) => { const k = keyById(b.id); if (k && !k.required) { writeEnv({ [k.env]: null }); log(`${k.env} removed`); } return { ok: true }; },

  'GET /api/you': async () => youNow(),
  'POST /api/you': async (b) => saveYou(b),
  'POST /api/persona/write': async (b) => {
    const assistant = assistantName();
    if (!assistant) return { ok: false, message: NAME_FIRST };
    const t = await writePersona(String(b.name ?? 'the owner'), b.description, assistant).catch((err) => { throw new Error(`Writing it failed: ${err.message}`); });
    return t ? { ok: true, text: t } : { ok: false, message: 'Writing a persona needs the OpenRouter key from the keys step.' };
  },
  'GET /api/voices': async () => voices(),
  'GET /api/fish': async (b, q) => fishSearch(q.get('q') ?? ''),

  'GET /api/modules': async () => named(await describeAll(await machine())),
  'POST /api/modules/install': async (b) => {
    const ids = Array.isArray(b.ids) ? b.ids : [];
    const order = MODULES.map((m) => m.id).filter((id) => ids.includes(id));
    for (const id of order) { const m = moduleById(id); enqueue(id, m.name, (ctx) => m.install(ctx)); }
    return { ok: true, queued: order };
  },
  'POST /api/modules/stop': async () => { const dropped = jobs.queue.splice(0).map((j) => j.id); for (const id of dropped) { jobs.results[id] = { status: 'stopped' }; send('job', { id, status: 'stopped' }); } ctrl?.abort(); return { ok: true }; },
  'GET /api/jobs': async () => ({ current: jobs.current?.id ?? null, queue: jobs.queue.map((j) => j.id), results: jobs.results }),

  'GET /api/google': async () => googleStatus(),
  'POST /api/google/client': async (b) => {
    let j;
    try { j = typeof b.json === 'string' ? JSON.parse(b.json) : b.json; } catch { return { ok: false, message: 'That file isn\'t valid JSON. Download the client file again from Google Cloud.' }; }
    const c = j?.installed ?? j?.web;
    if (!c?.client_id || !c?.client_secret) return { ok: false, message: 'That isn\'t an OAuth client file. It should be the JSON you download from Credentials → your Desktop client.' };
    if (!j.installed) return { ok: false, message: 'That client is a "Web application". Make a "Desktop app" client instead (Create credentials → OAuth client ID → Desktop app).' };
    mkdirSync(GMAIL, { recursive: true });
    writeFileSync(path.join(GMAIL, 'client.json'), JSON.stringify(j, null, 2));
    log('google client saved');
    return { ok: true };
  },
  'POST /api/google/signin': async () => {
    const { signIn, granted, enableApis } = await import(pathToFileURL(path.join(ROOT, 'src', 'gmail.js')).href);
    const open = (url) => spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
    const email = await signIn(open);
    const { missing } = granted();
    let apis = null;
    try { apis = await enableApis(); } catch (err) { log(`google apis: ${err.message}`); }
    log(`google signed in (${missing.length} scopes missing)`);
    return { ok: true, email, missing, apis: apis?.apis?.length ?? 0 };
  },

  'GET /api/connections': async () => {
    const m = await machine();
    return { gh: m.gh, codex: m.codex, claude: m.claude, github: Boolean(readEnv().GITHUB_TOKEN), google: googleStatus() };
  },

  'POST /api/step': async (b) => { saveState({ step: Number(b.step) || 0 }); return { ok: true }; },
  'GET /api/ready': async () => {
    const env = readEnv();
    const missing = [];
    if (!assistantName()) missing.push('their name');
    if (!env.DISCORD_TOKEN) missing.push('the Discord bot token');
    if (!env.GUILD_ID) missing.push('your Discord server');
    if (!env.OWNER_IDS) missing.push('you as their owner');
    if (!env.OPENROUTER_API_KEY) missing.push('the OpenRouter key');
    if (!env.GROQ_API_KEY) missing.push('the Groq key');
    if (!state.youSaved && state.fresh) missing.push('your name and their personality');
    return { ready: !missing.length, missing, running: await portOpen(4662) };
  },
  'POST /api/finish': async () => {
    if (!assistantName()) return { ok: false, message: NAME_FIRST };
    saveState({ finishedAt: new Date().toISOString() });
    const r = await startJarvis();
    log(`finished; assistant ${r.restarted ? 'restarted' : 'started'}`);
    return r;
  },
  'POST /api/quit': async () => { setTimeout(() => process.exit(0), 300); return { ok: true }; },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  // Only this PC, only this window: the Host must be ours (no DNS rebinding) and API calls must carry the key.
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) { res.writeHead(403).end(); return; }
  if (url.pathname === '/' || url.pathname === '/index.html') { serveFile(res, path.join(SETUP, 'ui', 'index.html')); return; }
  if (url.pathname.startsWith('/ui/')) { const f = path.normalize(path.join(SETUP, 'ui', url.pathname.slice(4))); if (f.startsWith(path.join(SETUP, 'ui'))) serveFile(res, f); else res.writeHead(404).end(); return; }
  if (url.pathname.startsWith('/fonts/')) { const f = path.normalize(path.join(ROOT, 'gui', 'fonts', url.pathname.slice(7))); if (f.startsWith(path.join(ROOT, 'gui', 'fonts'))) serveFile(res, f); else res.writeHead(404).end(); return; }
  if (!url.pathname.startsWith('/api/')) { res.writeHead(404).end(); return; }
  if ((req.headers['x-setup-key'] ?? url.searchParams.get('k')) !== KEY) { json(res, 401, { error: 'no key' }); return; }
  lastSeen = Date.now();

  try {
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(`event: hello\ndata: ${JSON.stringify({ jobs: jobs.results, current: jobs.current?.id ?? null })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); lastSeen = Date.now(); });
      return;
    }
    if (url.pathname === '/api/say') {
      const text = url.searchParams.get('text') ?? '';
      const voice = url.searchParams.get('voice') || DEFAULT_VOICE;
      if (/^[0-9a-f]{32}$/.test(voice)) {
        const buf = await fishSpeak(text, voice);
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' }).end(buf);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'audio/webm', 'Cache-Control': 'no-store' });
      speak(text, voice).on('error', () => res.end()).pipe(res);
      return;
    }
    const route = ROUTES[`${req.method} ${url.pathname}`];
    if (!route) { json(res, 404, { error: 'not found' }); return; }
    const body = req.method === 'POST' ? await readBody(req) : {};
    json(res, 200, await route(body, url.searchParams));
  } catch (err) {
    log(`error ${url.pathname}: ${err.message}`);
    json(res, 200, { ok: false, message: err.message });
  }
});

// The window closed and nothing is installing: setup ends on its own.
setInterval(() => {
  if (!clients.size && !jobs.current && !jobs.queue.length && Date.now() - lastSeen > 90_000) { log('window closed; exiting'); process.exit(0); }
}, 10_000).unref();

function openWindow(url) {
  const edge = edgePath();
  if (edge && !process.env.JARVIS_SETUP_NO_WINDOW) {
    const profile = path.join(DATA, 'setup', 'window');
    mkdirSync(profile, { recursive: true });
    spawn(edge, [`--app=${url}`, `--user-data-dir=${profile}`, '--window-size=1320,900', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--disable-features=Translate'], { detached: true, stdio: 'ignore' }).unref();
  } else if (!process.env.JARVIS_SETUP_NO_WINDOW) {
    spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
  }
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && !process.env.JARVIS_SETUP_PORT) { server.listen(0, '127.0.0.1'); return; }
  console.error(`[!] Setup couldn't start: ${err.message}`);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/#k=${KEY}`;
  console.log(`[*] OpenSteward setup is open in its own window. If it didn't open, go to:\n    ${url}`);
  if (process.env.JARVIS_SETUP_URL_FILE) writeFileSync(process.env.JARVIS_SETUP_URL_FILE, url);
  log(`setup ${VERSION} listening on ${port}${state.fresh ? ' (fresh install)' : ''}`);
  openWindow(url);
});
