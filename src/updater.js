import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ROOT, DATA_DIR, config } from './config.js';
import { log } from './log.js';

// Updates (Travis, 2026-12-17: "make this a release that can receive updates whenever we push updates to it. So they
// can download it and then it'll get notified that there's an update available. They can update it.")
//
// A release is a GitHub release on the repository (scripts/release.mjs makes one: version bumped, tagged, pushed,
// published). Every copy of Jarvis asks GitHub for the latest release a minute after it starts and every few hours
// after; when it's newer than its own version (package.json), Travis is told once per version, in a DM and in the
// window (Home: the status card and an alert). Updating is the owner's call: the window's "Update now" button, or telling
// Jarvis (the `update` tool, asked through the reflex gate like any change to themselves).
//
// How a copy is updated depends on how it was installed:
//   git clone   the release's tag is fetched and fast-forwarded to. Local changes to tracked files stop it (nothing
//               of anyone's work is ever overwritten); so does a checkout that has gone its own way.
//   download    the release's source zip is downloaded and laid over this folder. What is the user's own is never
//               touched: .env, data/, models/, installed packages and tools, and config/ files that already exist
//               (persona, voice, rules...: only new ones are added). Files the last update put here that the new
//               release no longer has are removed (data/update-manifest.json keeps that list).
// Either way, packages are installed again when a package.json changed, and the assistant restarts into the new version.

const REPO = (process.env.JARVIS_UPDATE_REPO || readPkg(ROOT).repository?.url || 'seed0001/jarvis-fast')
  .replace(/^git\+/, '').replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '');
const EVERY_H = Number(process.env.JARVIS_UPDATE_HOURS) > 0 ? Number(process.env.JARVIS_UPDATE_HOURS) : 6;
const STATE = path.join(DATA_DIR, 'update.json');
const MANIFEST = 'update-manifest.json';

// Never written, never removed by an update (forward slashes, relative to the folder).
const KEEP_DIRS = ['.git/', 'data/', 'models/', 'node_modules/', 'gui/node_modules/', 'tools/share/node_modules/',
  'tools/ace-music/models/', 'tools/ace-music/songs/', 'tools/ace-music/.venv/', 'tools/ace-music/bin/',
  'tools/laya/venv/', 'tools/screen/electron/', 'tools/screen/engine/', 'tools/screen/eyes-hands/', 'tools/lhm/'];
const isEnv = (rel) => /^\.env(\.|$)/.test(rel);
const kept = (rel) => isEnv(rel) || KEEP_DIRS.some((d) => rel.startsWith(d));
const usersOwn = (rel) => rel.startsWith('config/'); // kept when it exists, added when it's new
const PACKAGE_DIRS = ['', 'gui/', 'tools/share/'];

let state = { current: version(), latest: null, available: false, name: null, notes: null, url: null, publishedAt: null, checkedAt: null, error: null, busy: null };
let hooks = { notify: async () => {}, restart: () => 'Error: not ready' };
let timer = null;

export function setHooks(h) { hooks = { ...hooks, ...h }; }
export const repo = () => REPO;
export const status = () => ({ ...state, current: version(), repo: REPO, method: existsSync(path.join(ROOT, '.git')) ? 'git' : 'download' });

function readPkg(root) { try { return JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return {}; } }
export function version(root = ROOT) { return String(readPkg(root).version ?? '0.0.0'); }

/** -1, 0 or 1. "v1.2.3" and "1.2.3" read the same; anything after a "-" is ignored. */
export function compare(a, b) {
  const p = (v) => String(v ?? '').trim().replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length, 3); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

const run = (cmd, args, opts = {}) => new Promise((resolve, reject) => {
  execFile(cmd, args, { windowsHide: true, timeout: opts.timeout ?? 120_000, maxBuffer: 32 * 1024 * 1024, cwd: opts.cwd, shell: opts.shell ?? false }, (err, stdout, stderr) => {
    if (err) { err.message = `${err.message.split('\n')[0]}${stderr ? `: ${String(stderr).trim().slice(0, 600)}` : ''}`; reject(err); } else resolve(String(stdout));
  });
});

// GitHub: GITHUB_TOKEN when set, else the gh CLI's login on this PC, else none (a public repository needs none).
let token = null;
async function auth() {
  if (token !== null) return token;
  token = config.githubToken || (await run('gh', ['auth', 'token'], { timeout: 10_000 }).then((s) => s.trim()).catch(() => '')) || '';
  return token;
}
async function gh(url, opts = {}) {
  const t = await auth();
  return fetch(url.startsWith('http') ? url : `https://api.github.com${url}`, {
    signal: AbortSignal.timeout(opts.timeout ?? 30_000),
    headers: { accept: opts.accept ?? 'application/vnd.github+json', 'user-agent': 'jarvis-updater', 'x-github-api-version': '2022-11-28', ...(t && { authorization: `Bearer ${t}` }) },
  });
}

function saved() { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return {}; } }
function save(s) { writeFileSync(STATE, JSON.stringify({ ...saved(), ...s }, null, 1)); }

/** Asks GitHub for the latest release. Tells Travis once per new version when notify is set. */
export async function check({ notify = false } = {}) {
  const current = version();
  try {
    const r = await gh(`/repos/${REPO}/releases/latest`);
    if (r.status === 404) throw new Error(`no release found on ${REPO} (none published yet, or this copy can't see a private repository)`);
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const rel = await r.json();
    const latest = String(rel.tag_name ?? '').replace(/^v/i, '');
    Object.assign(state, { current, latest, tag: rel.tag_name, available: compare(latest, current) > 0, name: rel.name || rel.tag_name, notes: String(rel.body ?? '').trim(), url: rel.html_url, publishedAt: rel.published_at, checkedAt: Date.now(), error: null });
    log('update', { message: state.available ? `update ${latest} available (running ${current})` : `up to date (${current}; latest release ${latest})`, latest, current });
    if (notify && state.available && saved().notified !== latest) {
      save({ notified: latest });
      await hooks.notify({ ...status() }).catch((err) => log('error', { where: 'update notice', message: err.message }));
    }
  } catch (err) {
    Object.assign(state, { current, checkedAt: Date.now(), error: err.message });
    log('update', { message: `check failed: ${err.message}` });
  }
  return status();
}

export function start() {
  if (timer) return;
  setTimeout(() => check({ notify: true }), 60_000);
  timer = setInterval(() => check({ notify: true }), EVERY_H * 3600_000);
  timer.unref?.();
}

// ---- applying an update ----
const hashOf = (file) => { try { return createHash('sha1').update(readFileSync(file)).digest('hex'); } catch { return null; } };
const packageHashes = (root) => Object.fromEntries(PACKAGE_DIRS.map((d) => [d, `${hashOf(path.join(root, d, 'package.json'))}|${hashOf(path.join(root, d, 'package-lock.json'))}`]));

function walk(dir, base = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out); else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

async function download(tag, dest) {
  const r = await gh(`/repos/${REPO}/zipball/${encodeURIComponent(tag)}`, { timeout: 30 * 60_000, accept: 'application/vnd.github+json' });
  if (!r.ok) throw new Error(`downloading ${tag}: GitHub answered ${r.status}`);
  await pipeline(Readable.fromWeb(r.body), createWriteStream(dest));
}

/** Lays an unpacked release (src) over root. Returns what it did. */
export function layOver(src, root) {
  const files = walk(src);
  const did = { written: 0, added: 0, keptConfig: [], removed: [] };
  for (const rel of files) {
    if (kept(rel)) continue;
    const to = path.join(root, ...rel.split('/'));
    const exists = existsSync(to);
    if (exists && usersOwn(rel)) { if (hashOf(to) !== hashOf(path.join(src, rel))) did.keptConfig.push(rel); continue; }
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(path.join(src, rel), to);
    exists ? did.written++ : did.added++;
  }
  // What the last update put here that this release no longer has.
  const mf = path.join(root, 'data', MANIFEST);
  let before = [];
  try { before = JSON.parse(readFileSync(mf, 'utf8')).files ?? []; } catch {}
  const now = new Set(files);
  for (const rel of before) {
    if (now.has(rel) || kept(rel) || usersOwn(rel)) continue;
    const f = path.join(root, ...rel.split('/'));
    if (existsSync(f) && statSync(f).isFile()) { rmSync(f, { force: true }); did.removed.push(rel); }
  }
  mkdirSync(path.dirname(mf), { recursive: true });
  writeFileSync(mf, JSON.stringify({ version: version(root), at: new Date().toISOString(), files }, null, 1));
  return did;
}

async function npmInstall(root, before) {
  const after = packageHashes(root), done = [];
  for (const d of PACKAGE_DIRS) {
    if (before[d] === after[d] || !existsSync(path.join(root, d, 'package.json'))) continue;
    await run('npm', ['install', '--no-audit', '--no-fund'], { cwd: path.join(root, d), shell: true, timeout: 15 * 60_000 });
    done.push(d || '.');
  }
  return done;
}

/** Updates the copy at root to the latest release. opts.install: npm install where packages changed (default on).
 *  opts.restart: restart into it (default on, only for this running copy). */
export async function apply({ root = ROOT, install = true, restart = root === ROOT } = {}) {
  if (state.busy) return `Error: already ${state.busy}.`;
  state.busy = 'updating';
  try {
    const st = await check();
    if (st.error) return `Error: couldn't reach the releases: ${st.error}`;
    const from = version(root);
    if (compare(st.latest, from) <= 0) return `Already up to date: ${from} (latest release ${st.latest}).`;
    const before = packageHashes(root);
    let how;
    if (existsSync(path.join(root, '.git'))) {
      const dirty = (await run('git', ['-C', root, 'status', '--porcelain', '--untracked-files=no'])).trim();
      if (dirty) return `Error: not updated: this copy has changes of its own to files the update would change. Commit or put them aside first:\n${dirty.split('\n').slice(0, 15).join('\n')}`;
      await run('git', ['-C', root, 'fetch', 'origin', '--tags', '--force'], { timeout: 10 * 60_000 });
      try { await run('git', ['-C', root, 'merge', '--ff-only', `refs/tags/${st.tag}`]); }
      catch (err) { return `Error: not updated: this copy has commits the release doesn't, so it can't simply move ahead to ${st.tag} (${err.message}). Merge it by hand.`; }
      how = `moved the git checkout ahead to ${st.tag}`;
    } else {
      const tmp = await mkdtemp(path.join(os.tmpdir(), 'jarvis-update-'));
      try {
        const zip = path.join(tmp, 'release.zip');
        await download(st.tag, zip);
        const out = path.join(tmp, 'x');
        await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${out.replace(/'/g, "''")}' -Force`], { timeout: 10 * 60_000 });
        const top = readdirSync(out, { withFileTypes: true }).filter((e) => e.isDirectory());
        if (top.length !== 1) throw new Error('the release zip is not laid out as expected');
        const did = layOver(path.join(out, top[0].name), root);
        how = `laid the release over this folder: ${did.written} files changed, ${did.added} new, ${did.removed.length} removed${did.keptConfig.length ? `; your own ${did.keptConfig.join(', ')} kept as they are (the release has different defaults)` : ''}`;
      } finally { rmSync(tmp, { recursive: true, force: true }); }
    }
    const to = version(root);
    const installed = install ? await npmInstall(root, before) : [];
    log('update', { message: `updated ${from} → ${to}: ${how}`, from, to, installed });
    state.available = compare(st.latest, to) > 0;
    let line = `Updated from ${from} to ${to}: ${how}.${installed.length ? ` Packages installed again in ${installed.join(', ')}.` : ''}`;
    if (restart) {
      const r = hooks.restart();
      line += /^Error/.test(r) ? ` Restart me by hand to run it (${r.replace(/^Error:\s*/, '')})` : ` ${r}`;
    }
    return line;
  } catch (err) {
    log('update', { message: `update failed: ${err.message}` });
    return `Error: the update failed: ${err.message}`;
  } finally { state.busy = null; }
}

// ---- the tool ----
export const UPDATE_TOOL = {
  type: 'function',
  function: {
    name: 'update',
    description: 'Your own updates from GitHub releases. status: your version and the latest release, as last checked. check: ask GitHub now (what\'s new in the latest release, and whether it is newer). apply: update yourself to the latest release and restart into it (only when the owner says to update).',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['status', 'check', 'apply'] } }, required: ['action'] },
  },
};
const describeState = (s) => (s.error ? `Running ${s.current}. Couldn't check for updates: ${s.error}`
  : !s.latest ? `Running ${s.current}. Not checked yet.`
  : s.available ? `Running ${s.current}. Update ${s.latest} is available (${s.name}, published ${String(s.publishedAt ?? '').slice(0, 10)}).${s.notes ? `\nWhat's new:\n${s.notes.slice(0, 3000)}` : ''}\n${s.url}`
  : `Running ${s.current}, the latest release.`);
export async function updateTool({ action }) {
  if (action === 'apply') return apply();
  if (action === 'check') return describeState(await check());
  return describeState(status());
}
