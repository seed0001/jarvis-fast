// The setup app's installing tools: a resumable, checked download; unpacking; winget; and running a program with its
// output read for progress. Each reports through ctx.progress({ label, done, total }) and ctx.note(text).
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, readdirSync, cpSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DOWNLOADS } from './paths.mjs';

export class Stopped extends Error { constructor() { super('Stopped.'); } }

export async function sha256(file) {
  const h = createHash('sha256');
  await pipeline(createReadStream(file), h);
  return h.digest('hex');
}

// Downloads url to dest. A file already there with the right size (and hash, when one is known) is kept. A half-done
// download carries on from where it stopped. The hash is checked before the file takes its real name.
export async function download(ctx, { url, dest, size = null, sha = null, label }) {
  mkdirSync(path.dirname(dest), { recursive: true });
  const want = sha ? String(sha).replace(/^sha256:/, '').toLowerCase() : null;
  if (existsSync(dest) && (!size || statSync(dest).size === size)) {
    if (!want) return dest;
    ctx.progress({ label: `Checking ${label}`, done: 0, total: 0 });
    if ((await sha256(dest)) === want) return dest;
    rmSync(dest, { force: true });
  }
  const part = `${dest}.part`;
  for (let attempt = 1; ; attempt++) {
    if (ctx.stopped()) throw new Stopped();
    const have = existsSync(part) ? statSync(part).size : 0;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'jarvis-setup', ...(have ? { Range: `bytes=${have}-` } : {}) }, signal: ctx.signal });
      if (res.status === 416 && size && have === size) break; // already whole
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      const resumed = res.status === 206;
      const length = Number(res.headers.get('content-length'));
      const total = size ?? (Number.isFinite(length) && length > 0 ? length + (resumed ? have : 0) : 0);
      let done = resumed ? have : 0;
      const out = createWriteStream(part, { flags: resumed ? 'a' : 'w' });
      let last = 0; const t0 = Date.now(); const start = done;
      const body = Readable.fromWeb(res.body);
      body.on('data', (c) => {
        done += c.length;
        const now = Date.now();
        if (now - last > 250) { last = now; ctx.progress({ label, done, total, rate: (done - start) / Math.max(0.001, (now - t0) / 1000) }); }
      });
      await pipeline(body, out);
      ctx.progress({ label, done, total });
      if (size && statSync(part).size !== size) throw new Error(`got ${statSync(part).size} bytes, expected ${size}`);
      break;
    } catch (err) {
      if (ctx.stopped() || err.name === 'AbortError') throw new Stopped();
      if (attempt >= 4) throw new Error(`Downloading ${label} failed: ${err.message}`);
      ctx.note(`${label}: ${err.message}. Trying again (${attempt} of 3)...`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  if (want) {
    ctx.progress({ label: `Checking ${label}`, done: 0, total: 0 });
    const got = await sha256(part);
    if (got !== want) { rmSync(part, { force: true }); throw new Error(`${label} arrived damaged (its checksum doesn't match). Run it again to download it fresh.`); }
  }
  rmSync(dest, { force: true });
  renameSync(part, dest);
  return dest;
}

// Runs a program, passing each output line to onLine. Resolves with the exit code; ctx.stop kills it.
export function runProgram(ctx, cmd, args, { cwd, env, onLine, shell = false } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, windowsHide: true, shell });
    const kill = () => { try { spawn('taskkill', ['/pid', String(p.pid), '/t', '/f'], { windowsHide: true }); } catch { /* gone */ } };
    ctx.signal?.addEventListener('abort', kill, { once: true });
    let tail = '';
    const feed = (buf) => {
      const text = String(buf).replace(/\r(?!\n)/g, '\n');
      for (const line of text.split('\n')) { const l = line.trim(); if (l) { tail = `${tail}\n${l}`.slice(-2000); onLine?.(l); } }
    };
    p.stdout.on('data', feed); p.stderr.on('data', feed);
    p.on('error', reject);
    p.on('close', (code) => { ctx.signal?.removeEventListener('abort', kill); if (ctx.stopped()) reject(new Stopped()); else resolve({ code, tail }); });
  });
}

// Unpacks a zip into dir with Windows' own tar (bsdtar reads zip). strip: a single top folder in the zip is dropped.
export async function unzip(ctx, zip, dir, { strip = false } = {}) {
  ctx.progress({ label: `Unpacking ${path.basename(zip)}`, done: 0, total: 0 });
  const tmp = `${dir}.unpack`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const r = await runProgram(ctx, path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', tmp]);
  if (r.code !== 0) throw new Error(`Unpacking ${path.basename(zip)} failed: ${r.tail.slice(-300)}`);
  let from = tmp;
  const top = readdirSync(tmp);
  if (strip && top.length === 1 && statSync(path.join(tmp, top[0])).isDirectory()) from = path.join(tmp, top[0]);
  mkdirSync(dir, { recursive: true });
  cpSync(from, dir, { recursive: true, force: true });
  rmSync(tmp, { recursive: true, force: true });
}

// Installs a winget package (silently, agreeing to its terms on the owner's word on the page). Already installed
// counts as done.
const WINGET_OK = new Set([0, -1978335189, -1978335135, 0x8A15002B]);
export async function winget(ctx, id, label) {
  ctx.progress({ label: `Installing ${label}`, done: 0, total: 0 });
  ctx.note(`Installing ${label} with Windows' package manager (winget)...`);
  const r = await runProgram(ctx, 'winget', ['install', '--id', id, '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'], {
    onLine: (l) => { const m = l.match(/(\d+(?:\.\d+)?)\s*(?:MB|GB|KB)\s*\/\s*(\d+(?:\.\d+)?)\s*(MB|GB|KB)/); if (m) ctx.progress({ label: `Installing ${label}`, done: Number(m[1]), total: Number(m[2]), unit: m[3] }); },
  });
  const code = r.code > 0x7fffffff ? r.code - 0x100000000 : r.code;
  if (!WINGET_OK.has(code) && !/already installed|No newer package|No available upgrade/i.test(r.tail)) {
    throw new Error(`Installing ${label} failed (winget ${code}). ${r.tail.split('\n').slice(-3).join(' ')}`);
  }
}

// Asks GitHub for a release's asset (its size and sha256, which GitHub publishes for every asset).
export async function githubAsset(repo, tag, name) {
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/${tag === 'latest' ? 'latest' : `tags/${tag}`}`, { headers: { 'User-Agent': 'jarvis-setup', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${repo} ${tag}`);
  const rel = await r.json();
  const a = (rel.assets ?? []).find((x) => (name instanceof RegExp ? name.test(x.name) : x.name === name));
  if (!a) throw new Error(`${repo} ${tag} has no file ${name}`);
  return { url: a.browser_download_url, size: a.size, sha: a.digest ?? null, name: a.name, tag: rel.tag_name };
}

// A Hugging Face repository's files with their sizes and checksums.
export async function hfFiles(repo, paths) {
  const r = await fetch(`https://huggingface.co/api/models/${repo}/tree/main?recursive=1`, { headers: { 'User-Agent': 'jarvis-setup' }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`Hugging Face answered ${r.status} for ${repo}`);
  const tree = await r.json();
  return paths.map((p) => {
    const f = tree.find((x) => x.path === p);
    if (!f) throw new Error(`${repo} has no file ${p}`);
    return { path: p, url: `https://huggingface.co/${repo}/resolve/main/${p}`, size: f.size, sha: f.lfs?.oid ?? null };
  });
}

export const tmpFile = (name) => path.join(DOWNLOADS, name);
