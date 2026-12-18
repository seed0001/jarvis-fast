// Everything optional Jarvis can have, as the models page shows it: what it does, what it downloads and how big,
// what hardware it needs and whether this PC has it, whether it's already here, and how to install it. Every source
// is pinned to the exact build Jarvis is developed and tested with, and every file is checked against its published
// checksum.
import { existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT, TOOLS, MODELS, UV_DIR, DATA } from './paths.mjs';
import { GB, fits } from './checks.mjs';
import { download, unzip, winget, runProgram, githubAsset, hfFiles, tmpFile } from './install.mjs';

const has = (...p) => existsSync(path.join(...p));
const nonEmpty = (p) => existsSync(p) && readdirSync(p).length > 0;
const mark = (name) => path.join(DATA, 'setup', `${name}.done`);
const done = (name) => { mkdirSync(path.dirname(mark(name)), { recursive: true }); writeFileSync(mark(name), new Date().toISOString()); };

const WHISPER = 'onnx-community/whisper-large-v3-turbo';
const WHISPER_FILES = ['added_tokens.json', 'config.json', 'generation_config.json', 'merges.txt', 'normalizer.json', 'preprocessor_config.json',
  'special_tokens_map.json', 'tokenizer.json', 'tokenizer_config.json', 'vocab.json',
  'onnx/encoder_model_fp16.onnx', 'onnx/decoder_model_merged_fp16.onnx', 'onnx/encoder_model_q4.onnx', 'onnx/decoder_model_merged_q4.onnx'];
const LLAMA = { repo: 'ggml-org/llama.cpp', tag: 'b12973', file: 'llama-b12973-bin-win-vulkan-x64.zip' };
// RTX 3060 Ti build: on an NVIDIA card the CUDA build of the same llama.cpp release, with its CUDA runtime. It reads
// the planner's pictures much faster than Vulkan on Ampere. CUDA 13.5 needs a driver from 2026 or later (this PC has
// 610.60); SCREEN_ENGINE=vulkan in .env keeps the Vulkan build.
const LLAMA_CUDA = { repo: 'ggml-org/llama.cpp', tag: 'b12973', files: ['llama-b12973-bin-win-cuda-13.5-x64.zip', 'cudart-llama-bin-win-cuda-13.5-x64.zip'] };
const ELECTRON = { repo: 'electron/electron', tag: 'v45.7.0', file: 'electron-v45.7.0-win32-x64.zip' };
const UV = { repo: 'astral-sh/uv', tag: '0.14.0', file: 'uv-x86_64-pc-windows-msvc.zip' };
const MAGE = { repo: 'ggml-org/Mage-VL-Cowork-GGUF', files: ['Mage-VL-Cowork-Q8_0.gguf', 'mmproj-Mage-VL-Cowork-Q8_0.gguf'] };
const TARS = { repo: 'mradermacher/UI-TARS-1.5-7B-GGUF', files: ['UI-TARS-1.5-7B.Q4_K_M.gguf', 'UI-TARS-1.5-7B.mmproj-f16.gguf'] };
// Under 12 GB (this PC's 8 GB RTX 3060 Ti): the planner as Q4_K_M (2.7 GB, not 4.7) and the vision model's 8-bit
// vision file (0.86 GB, not 1.35), so each fits on the card on its own with its context (src/gpu.js: they take turns).
const MAGE_SMALL = { repo: MAGE.repo, files: ['Mage-VL-Cowork-Q4_K_M.gguf', 'mmproj-Mage-VL-Cowork-Q8_0.gguf'] };
const TARS_SMALL = { repo: TARS.repo, files: ['UI-TARS-1.5-7B.Q4_K_M.gguf', 'UI-TARS-1.5-7B.mmproj-Q8_0.gguf'] };
const vramGb = (m) => Math.max(0, ...(m.gpus ?? []).map((g) => g.vram / GB));
const screenSet = (m) => (vramGb(m) >= 11.5 ? { mage: MAGE, tars: TARS } : { mage: MAGE_SMALL, tars: TARS_SMALL });
const useCuda = (m) => !/^vulkan$/i.test(process.env.SCREEN_ENGINE ?? '') && (m.gpus ?? []).some((g) => g.vendor === 'nvidia');
const ACE = path.join(TOOLS, 'ace-music');

async function hfInto(ctx, repo, files, dir, what) {
  const list = await hfFiles(repo, files);
  const total = list.reduce((s, f) => s + f.size, 0);
  let before = 0;
  for (const f of list) {
    const base = before;
    await download({ ...ctx, progress: (p) => ctx.progress({ ...p, label: `${what}: ${path.basename(f.path)}`, done: base + (p.done ?? 0), total }) },
      { url: f.url, dest: path.join(dir, ...f.path.split('/')), size: f.size, sha: f.sha, label: path.basename(f.path) });
    before += f.size;
  }
}

async function ensureElectron(ctx) {
  const dir = path.join(TOOLS, 'screen', 'electron');
  // The installed application is Electron itself (OpenSteward.exe) and comes with the window's packages.
  if (has(ROOT, 'OpenSteward.exe')) return;
  if (!has(dir, 'electron.exe')) {
    const a = await githubAsset(ELECTRON.repo, ELECTRON.tag, ELECTRON.file);
    const zip = await download(ctx, { url: a.url, dest: tmpFile(a.name), size: a.size, sha: a.sha, label: 'Electron 45.7.0' });
    await unzip(ctx, zip, dir);
  }
  if (!has(ROOT, 'gui', 'node_modules', 'three')) {
    ctx.progress({ label: 'Installing the window\'s 3D packages', done: 0, total: 0 });
    const r = await runProgram(ctx, 'cmd.exe', ['/d', '/c', 'npm install --omit=dev --no-audit --no-fund'], { cwd: path.join(ROOT, 'gui'), onLine: (l) => ctx.note(l) });
    if (r.code !== 0) throw new Error(`npm install in gui failed: ${r.tail.slice(-300)}`);
  }
}

async function ensureUv(ctx) {
  const exe = path.join(UV_DIR, 'uv.exe');
  if (existsSync(exe)) return exe;
  const a = await githubAsset(UV.repo, UV.tag, UV.file);
  const zip = await download(ctx, { url: a.url, dest: tmpFile(a.name), size: a.size, sha: a.sha, label: 'uv (Python installer)' });
  await unzip(ctx, zip, UV_DIR);
  return exe;
}
const uvEnv = () => ({ UV_PYTHON_INSTALL_DIR: path.join(UV_DIR, 'python'), UV_CACHE_DIR: path.join(UV_DIR, 'cache'), UV_NO_PROGRESS: '1' });

async function ollamaUp() {
  try { const r = await fetch('http://127.0.0.1:11434/api/version', { signal: AbortSignal.timeout(1500) }); return r.ok; } catch { return false; }
}
async function ollamaHasModel(name) {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(2500) });
    const j = await r.json();
    return (j.models ?? []).some((m) => m.name === name || m.name === `${name}:latest` || m.model?.startsWith(`${name}:`));
  } catch { return false; }
}

export const MODULES = [
  {
    id: 'ear', name: 'Local backup ear', icon: 'ear', recommended: true,
    tagline: 'Whisper large-v3-turbo on your own PC, for when Groq is busy.',
    what: 'Groq hears for them in calls. Its free tier runs out after about two hours of talking in an hour; when it does, or when Groq is down, this model hears instead, on your graphics card (or your processor). It never sends audio anywhere.',
    downloads: 'Whisper large-v3-turbo, two builds: fp16 for graphics cards and 4-bit for processors (from Hugging Face, onnx-community).',
    size: 2.27 * GB, needs: 'Any graphics card with 2 GB (DirectX 12), or just the processor (slower).',
    fit: () => ({ level: 'ok', text: 'Runs on any PC.' }),
    installed: () => has(MODELS, WHISPER, 'onnx', 'encoder_model_fp16.onnx') && has(MODELS, WHISPER, 'onnx', 'decoder_model_merged_q4.onnx'),
    install: (ctx) => hfInto(ctx, WHISPER, WHISPER_FILES, path.join(MODELS, ...WHISPER.split('/')), 'Whisper'),
  },
  {
    id: 'memory', name: 'Memory search by meaning', icon: 'brain', recommended: true,
    tagline: 'Find past conversations by what they meant, not just the words.',
    what: '{Assistant} remembers every conversation in a database on your PC. With this, "what did we decide about the server?" finds the talk even if it never used those words. It uses the bge-m3 model on Ollama, a small local model runner. Without it, memory still works, by matching words.',
    downloads: 'Ollama (if it isn\'t installed) and the bge-m3 embedding model.',
    size: 1.2 * GB, needs: 'About 1.5 GB of memory while it works. Any PC.',
    fit: () => ({ level: 'ok', text: 'Runs on any PC.' }),
    installed: () => ollamaHasModel('bge-m3'),
    async install(ctx) {
      if (!(await ollamaUp())) {
        const exe = [path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ollama', 'ollama.exe'), 'C:\\Program Files\\Ollama\\ollama.exe'].find((p) => existsSync(p));
        if (!exe) await winget(ctx, 'Ollama.Ollama', 'Ollama');
        const found = [path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ollama', 'ollama.exe'), 'C:\\Program Files\\Ollama\\ollama.exe'].find((p) => existsSync(p));
        for (let i = 0; i < 30 && !(await ollamaUp()); i++) {
          if (i === 3 && found) { const { spawn } = await import('node:child_process'); spawn(found, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); }
          await new Promise((r) => setTimeout(r, 1000));
        }
        if (!(await ollamaUp())) throw new Error('Ollama is installed but didn\'t start. Open Ollama from the Start menu, then try again.');
      }
      const res = await fetch('http://127.0.0.1:11434/api/pull', { method: 'POST', body: JSON.stringify({ model: 'bge-m3', stream: true }), signal: ctx.signal });
      if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
      let buf = '';
      for await (const chunk of res.body) {
        buf += Buffer.from(chunk).toString();
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (!line.trim()) continue;
          const j = JSON.parse(line);
          if (j.error) throw new Error(`Ollama: ${j.error}`);
          ctx.progress({ label: `bge-m3: ${j.status}`, done: j.completed ?? 0, total: j.total ?? 0 });
        }
      }
      if (!(await ollamaHasModel('bge-m3'))) throw new Error('Ollama finished, but bge-m3 isn\'t in its list.');
    },
  },
  {
    id: 'window', name: 'Desktop window', icon: 'window', recommended: true,
    tagline: '{Assistant}\'s own window: home, talk, music, PC readings, projects and more.',
    what: 'A full window over animated 3D scenes: talk to them by voice or text, see their day and alerts, play their music, read every sensor in your PC, run projects and screen tasks, read their memory and change their settings. It opens when you start OpenSteward.',
    downloads: 'Electron 45.7.0 (the engine the window runs in) and its 3D packages.',
    size: 0.2 * GB, needs: 'Any PC.',
    fit: () => ({ level: 'ok', text: 'Runs on any PC.' }),
    installed: () => (has(ROOT, 'OpenSteward.exe') || has(TOOLS, 'screen', 'electron', 'electron.exe')) && has(ROOT, 'gui', 'node_modules', 'three'),
    install: ensureElectron,
  },
  {
    id: 'screen', name: 'Screen control', icon: 'cursor', requires: ['window'],
    tagline: 'They work your mouse and keyboard to do things in any app.',
    what: '"{Assistant}, open Spotify and play my liked songs." They read the window through Windows itself, plan each step with the Mage-VL model, and when a window can\'t be read they look at it with the UI-TARS vision model. Both run on your graphics card, so nothing on your screen leaves the PC. They can also learn workflows you show them once. On a card under 12 GB the two take turns on it.',
    downloads: 'llama.cpp b12973 (the CUDA build on NVIDIA cards, Vulkan otherwise), Mage-VL-Cowork 4.7B, UI-TARS-1.5 7B (Q4) with their vision files, and Microsoft\'s .NET 9 Desktop Runtime. Under 12 GB of video memory the planner is the 4-bit build and the vision file the 8-bit one.',
    size: 9.3 * GB, needs: 'A graphics card with 8 GB of video memory. Under 12 GB the planner and the vision model take turns on the card instead of sharing it.',
    fit: (m) => fits(m, 12) ? { level: 'ok', text: `Your ${m.gpu.name} has room for both models.` }
      : fits(m, 7.5) ? { level: 'ok', text: `Your ${m.gpu?.name} has ${Math.round((m.gpu?.vram ?? 0) / GB)} GB: the 4-bit planner and the vision model each fit, and take turns on the card.${useCuda(m) ? ' The engine is the CUDA build.' : ''}` }
        : { level: 'no', text: m.gpu ? `Your ${m.gpu.name} has too little video memory (needs 8 GB at least).` : 'No graphics card was found.' },
    installed: () => has(TOOLS, 'screen', 'engine', 'llama-server.exe') && [MAGE, MAGE_SMALL].some((s) => s.files.every((f) => has(MODELS, 'screen', 'mage', f)))
      && [TARS, TARS_SMALL].some((s) => s.files.every((f) => has(MODELS, 'screen', 'ui-tars', f))) && existsSync(mark('screen')),
    async install(ctx) {
      await ensureElectron(ctx);
      const m = await ctx.machine();
      const engine = path.join(TOOLS, 'screen', 'engine');
      const cuda = useCuda(m);
      // A Vulkan engine from before is replaced by the CUDA one on an NVIDIA card (paths.js picks CUDA0 by ggml-cuda.dll).
      if (cuda ? !has(engine, 'ggml-cuda.dll') : !has(engine, 'llama-server.exe')) {
        for (const file of cuda ? LLAMA_CUDA.files : [LLAMA.file]) {
          const a = await githubAsset(LLAMA.repo, LLAMA.tag, file);
          const zip = await download(ctx, { url: a.url, dest: tmpFile(a.name), size: a.size, sha: a.sha, label: `${file.startsWith('cudart') ? 'CUDA runtime' : 'llama.cpp b12973'} (${cuda ? 'CUDA 13.5' : 'Vulkan'})` });
          await unzip(ctx, zip, engine, { strip: true });
        }
      }
      const set = screenSet(m);
      await hfInto(ctx, set.mage.repo, set.mage.files, path.join(MODELS, 'screen', 'mage'), 'Mage-VL planner');
      await hfInto(ctx, set.tars.repo, set.tars.files, path.join(MODELS, 'screen', 'ui-tars'), 'UI-TARS vision');
      if (!m.desktopRuntime9) await winget(ctx, 'Microsoft.DotNet.DesktopRuntime.9', '.NET 9 Desktop Runtime');
      done('screen');
    },
  },
  {
    id: 'decide', name: 'Decision engine', icon: 'bolt',
    tagline: 'Split-second calls while they work, on your processor.',
    what: 'While they\'re busy on a task and you say something, they have to decide in a blink: is that a new order, a "stop", or just talk? Laya\'s vega model makes those calls in about half a second on your processor, taught on real examples. Without it, the big model decides, which is slower.',
    downloads: 'uv and Python 3.12 (kept inside {assistant}\'s folder), PyTorch for processors, laya 0.6.0 and vegaml 0.20.8, and the vega models (from Hugging Face).',
    size: 1.7 * GB, needs: 'About 4 GB of memory while they run. Any processor.',
    fit: (m) => m.ram >= 12 * GB ? { level: 'ok', text: 'Your PC has the memory for it.' } : { level: 'warn', text: `It takes about 4 GB of your ${Math.round(m.ram / GB)} GB.` },
    installed: () => has(TOOLS, 'laya', 'venv', 'Scripts', 'python.exe') && existsSync(mark('decide')),
    async install(ctx) {
      const uv = await ensureUv(ctx);
      const venv = path.join(TOOLS, 'laya', 'venv');
      const py = path.join(venv, 'Scripts', 'python.exe');
      const step = async (label, args) => {
        ctx.progress({ label, done: 0, total: 0 });
        const r = await runProgram(ctx, uv, args, { env: uvEnv(), onLine: (l) => ctx.note(l) });
        if (r.code !== 0) throw new Error(`${label} failed: ${r.tail.slice(-400)}`);
      };
      if (!existsSync(py)) await step('Getting Python 3.12 and making its environment', ['venv', '--python', '3.12', venv]);
      await step('Installing PyTorch for processors', ['pip', 'install', '--python', py, 'torch', '--index-url', 'https://download.pytorch.org/whl/cpu']);
      await step('Installing laya and vegaml', ['pip', 'install', '--python', py, 'laya==0.6.0', 'vegaml==0.20.8']);
      ctx.progress({ label: 'Downloading the vega models and loading them once', done: 0, total: 0 });
      const r = await runProgram(ctx, py, ['-I', '-c', 'import laya; laya.Agent(vegaml=True); print("ready")'], { cwd: path.join(TOOLS, 'laya'), env: { HF_HUB_DISABLE_TELEMETRY: '1' }, onLine: (l) => ctx.note(l) });
      if (r.code !== 0 || !/ready/.test(r.tail)) throw new Error(`Loading the decision models failed: ${r.tail.slice(-400)}`);
      done('decide');
    },
  },
  {
    id: 'music', name: 'Music studio', icon: 'music',
    tagline: 'They write and make whole songs, with vocals, on your PC.',
    what: '"{Assistant}, make me a slow blues song about the rain." They write the lyrics and style, and ACE Music V1 Flash makes the song: up to 10 minutes, 48 kHz stereo, with singing. It plays in the window and in calls, and they keep a library. On an 8 GB card it takes the card while it works (screen control waits for a song to finish) and a song plays once it is made.',
    downloads: 'ACE Music V1 Flash (its program, Python environment and about 13 GB of models).',
    size: 18 * GB, needs: 'An NVIDIA graphics card with 10 GB or more (8 GB works, more slowly). AMD Radeon cards on Windows need a hand-built environment, which ACE Music\'s makers don\'t set up automatically.',
    fit: (m) => fits(m, 9.5, 'nvidia') ? { level: 'ok', text: `Your ${m.gpus.find((g) => g.vendor === 'nvidia').name} can run it.` }
      : fits(m, 7.5, 'nvidia') ? { level: 'warn', text: 'Your NVIDIA card has 8 GB: songs are made one part at a time, more slowly.' }
        : m.gpus.some((g) => g.vendor === 'amd') ? { level: 'no', text: 'ACE Music sets itself up automatically only on NVIDIA cards. On a Radeon it needs the ROCm build of PyTorch made by hand: see tools/ace-music/README.md.' }
          : { level: 'no', text: 'It needs an NVIDIA graphics card with 8 GB or more.' },
    installed: () => has(ACE, 'bin', 'acemusic.exe') && (has(ACE, '.venv', 'Scripts', 'python.exe') || existsSync(mark('music'))),
    async install(ctx) {
      const bin = path.join(ACE, 'bin');
      if (!has(bin, 'acemusic.exe')) {
        const a = await githubAsset('ACE-Music/ACE-Music-V1-Flash', 'latest', 'acemusic-windows-amd64.zip');
        const zip = await download(ctx, { url: a.url, dest: tmpFile(a.name), size: a.size, sha: a.sha, label: 'ACE Music program' });
        await unzip(ctx, zip, bin);
      }
      const exe = path.join(bin, 'acemusic.exe');
      const env = { ACEMUSIC_RUNTIME_DIR: path.join(ACE, 'runtime') };
      const progressLine = (label) => (l) => { ctx.note(l); const m = l.match(/(\d{1,3})%/); if (m) ctx.progress({ label, done: Number(m[1]), total: 100 }); };
      ctx.progress({ label: 'Preparing ACE Music\'s Python environment', done: 0, total: 0 });
      let r = await runProgram(ctx, exe, ['setup'], { cwd: ACE, env, onLine: progressLine('Preparing ACE Music\'s Python environment') });
      if (r.code !== 0) throw new Error(`ACE Music setup failed: ${r.tail.slice(-400)}`);
      r = await runProgram(ctx, exe, ['download', '--models', path.join(ACE, 'models')], { cwd: ACE, env, onLine: progressLine('Downloading the music models') });
      if (r.code !== 0) throw new Error(`Downloading the music models failed: ${r.tail.slice(-400)}`);
      done('music');
    },
  },
];

export const moduleById = (id) => MODULES.find((x) => x.id === id);

export async function describeAll(m) {
  return Promise.all(MODULES.map(async (x) => ({
    id: x.id, name: x.name, icon: x.icon, tagline: x.tagline, what: x.what, downloads: x.downloads, size: x.size, needs: x.needs,
    recommended: Boolean(x.recommended), requires: x.requires ?? [], fit: x.fit(m), installed: Boolean(await x.installed()),
  })));
}
