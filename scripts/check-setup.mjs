// Checks the guided setup (setup/server.mjs) against a throwaway copy of Jarvis: nothing here touches the real .env,
// config or data, no key of yours is used, and nothing is spent (the only outside calls hand Discord and OpenRouter
// a made-up key, to see it refused).
//
//   node scripts/check-setup.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, cpSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-setup-check-'));
for (const f of ['config', 'package.json', 'README.md']) cpSync(path.join(ROOT, f), path.join(tmp, f), { recursive: true });
mkdirSync(path.join(tmp, 'docs'), { recursive: true });
cpSync(path.join(ROOT, 'docs', 'ONBOARDING.md'), path.join(tmp, 'docs', 'ONBOARDING.md'));

const PORT = 4691;
const urlFile = path.join(tmp, 'url.txt');
const child = spawn(process.execPath, [path.join(ROOT, 'setup', 'server.mjs')], {
  env: { ...process.env, JARVIS_SETUP_ROOT: tmp, JARVIS_SETUP_NO_WINDOW: '1', JARVIS_SETUP_PORT: String(PORT), JARVIS_SETUP_URL_FILE: urlFile },
  stdio: 'ignore',
});

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { if (ok) { passed++; console.log(`  ok    ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail ? `: ${detail}` : ''}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  for (let i = 0; i < 50 && !existsSync(urlFile); i++) await sleep(200);
  check('setup starts', existsSync(urlFile));
  const key = readFileSync(urlFile, 'utf8').split('#k=')[1].trim();
  const base = `http://127.0.0.1:${PORT}`;
  const api = async (p, body) => (await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'X-Setup-Key': key, ...(body && { 'Content-Type': 'application/json' }) }, body: body ? JSON.stringify(body) : undefined })).json();

  check('the page is served', (await fetch(base + '/')).status === 200);
  check('no key, no answer', (await fetch(base + '/api/overview')).status === 401);
  // A request that names another site as its Host (DNS rebinding) is turned away.
  const foreign = await new Promise((resolve) => { http.get({ host: '127.0.0.1', port: PORT, path: '/', headers: { Host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', () => resolve(0)); });
  check('another site\'s Host is refused', foreign === 403, String(foreign));

  const o = await api('/api/overview');
  check('a new install is seen as new', o.fresh === true && !o.discord.token && !o.keys.openrouter);
  const req = await api('/api/requirements');
  const list = req.checks ?? req.requirements ?? req;
  check('the PC is checked', Array.isArray(list) && list.some((c) => c.id === 'node' && c.ok !== false), JSON.stringify(list).slice(0, 200));
  const keys = await api('/api/keys');
  const kl = Array.isArray(keys) ? keys : keys.list ?? [];
  check('six key cards, two required', kl.length === 6 && kl.filter((k) => k.required).length === 2, `${kl.length}`);
  const mods = await api('/api/modules');
  const ml = mods.modules ?? mods;
  check('six local modules, each sized', ml.length === 6 && ml.every((m) => m.name && (m.size ?? m.bytes ?? m.gb)), `${ml.length}`);

  const bad = await api('/api/keys/check', { id: 'openrouter', value: `sk-or-v1-${'0'.repeat(64)}` }); // made up here, in the right shape
  check('a made-up OpenRouter key is refused', bad.ok === false, JSON.stringify(bad).slice(0, 160));
  const badBot = await api('/api/discord/check', { token: [Buffer.from('123456789012345678').toString('base64'), 'AbCdEf', 'x'.repeat(38)].join('.') }); // made up, in a bot token's shape
  check('a made-up Discord token is refused', badBot.ok === false, JSON.stringify(badBot).slice(0, 160));
  check('nothing was written for refused keys', !existsSync(path.join(tmp, '.env')) || !/OPENROUTER_API_KEY|DISCORD_TOKEN/.test(readFileSync(path.join(tmp, '.env'), 'utf8')));

  const saved = await api('/api/you', { name: 'Alex', persona: 'You are Jarvis, {name}\'s assistant.', voiceId: 'edge:en-US-GuyNeural', voiceName: 'Guy', rules: 'Ask before posting.' });
  const env = existsSync(path.join(tmp, '.env')) ? readFileSync(path.join(tmp, '.env'), 'utf8') : '';
  check('the owner\'s name is saved', saved.ok && /^OWNER_NAME=Alex\r?$/m.test(env));
  check('the persona carries the name', readFileSync(path.join(tmp, 'config', 'persona.md'), 'utf8').includes('Alex\'s assistant'));
  check('the voice is saved', JSON.parse(readFileSync(path.join(tmp, 'config', 'voice.json'), 'utf8')).voiceId === 'edge:en-US-GuyNeural');
  check('the rules are saved', readFileSync(path.join(tmp, 'config', 'rules.md'), 'utf8').includes('Ask before posting.'));
  check('nothing of the first owner\'s is left in the settings', !/Travis/.test(['persona.md', 'rules.md', 'names.json'].map((f) => readFileSync(path.join(tmp, 'config', f), 'utf8')).join('\n')));
  const ready = await api('/api/ready');
  check('finish lists what is still missing', JSON.stringify(ready).includes('Discord') || ready.ok === false);
} catch (err) {
  check('the check ran to the end', false, err.message);
} finally {
  child.kill();
  await sleep(300);
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
