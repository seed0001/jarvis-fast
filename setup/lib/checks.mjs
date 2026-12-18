// What this PC has, and what each part of Jarvis needs from it. One PowerShell call reads Windows, the processor,
// memory and every graphics card (with its real video memory from the driver's registry entry: WMI's AdapterRAM
// stops at 4 GB). Everything else is read from Node or a quick command.
import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, TOOLS } from './paths.mjs';

const run = (cmd, args, ms = 20_000) => new Promise((resolve) => {
  execFile(cmd, args, { windowsHide: true, timeout: ms, encoding: 'utf8' }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout ?? '').trim(), err: String(stderr ?? err?.message ?? '').trim() }));
});

const PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$cs = Get-CimInstance Win32_ComputerSystem
$class = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
$vram = @{}
Get-ChildItem $class | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath
  $q = $p.'HardwareInformation.qwMemorySize'
  if ($p.DriverDesc -and $q) { $vram[$p.DriverDesc] = [int64]$q }
}
$gpus = Get-CimInstance Win32_VideoController | ForEach-Object {
  $m = if ($vram.ContainsKey($_.Name)) { $vram[$_.Name] } else { [int64]$_.AdapterRAM }
  [pscustomobject]@{ name = $_.Name; vram = $m; driver = $_.DriverVersion }
}
$dotnet = @()
foreach ($d in 'C:\Program Files\dotnet\shared\Microsoft.WindowsDesktop.App') { if (Test-Path $d) { $dotnet += (Get-ChildItem $d -Directory).Name } }
[pscustomobject]@{
  os = $os.Caption; version = $os.Version; build = [int]$os.BuildNumber; arch = $env:PROCESSOR_ARCHITECTURE
  cpu = $cpu.Name.Trim(); cores = $cpu.NumberOfCores; threads = $cpu.NumberOfLogicalProcessors
  ram = [int64]$cs.TotalPhysicalMemory; gpus = @($gpus); desktopRuntimes = @($dotnet)
  admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  winget = [bool](Get-Command winget -ErrorAction SilentlyContinue)
} | ConvertTo-Json -Depth 4 -Compress
`;

const GB = 1024 ** 3;
const gb = (n) => Math.round((n / GB) * 10) / 10;

export function vendorOf(name = '') {
  if (/nvidia|geforce|rtx|quadro/i.test(name)) return 'nvidia';
  if (/amd|radeon/i.test(name)) return 'amd';
  if (/intel|arc/i.test(name)) return 'intel';
  return 'other';
}

let cached = null;
export async function machine(force = false) {
  if (cached && !force) return cached;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS], 30_000);
  let w = {};
  try { w = JSON.parse(r.out); } catch { /* reported below as unknown */ }
  const gpus = (Array.isArray(w.gpus) ? w.gpus : w.gpus ? [w.gpus] : [])
    .filter((g) => g?.name && !/basic display|remote|virtual|parsec|meta/i.test(g.name))
    .map((g) => ({ name: g.name, vram: Number(g.vram) || 0, vendor: vendorOf(g.name), driver: g.driver }))
    .sort((a, b) => b.vram - a.vram);
  let disk = null;
  try { const s = await statfs(ROOT); disk = s.bavail * s.bsize; } catch { /* unknown */ }
  const [node, git, gh, ollama, codex, claude] = await Promise.all([
    Promise.resolve(process.version),
    run('git', ['--version']), run('gh', ['--version']),
    fetch('http://127.0.0.1:11434/api/version', { signal: AbortSignal.timeout(1500) }).then((x) => x.json()).then((j) => j.version).catch(() => null),
    run('cmd.exe', ['/d', '/c', 'where codex']), run('cmd.exe', ['/d', '/c', 'where claude']),
  ]);
  const ollamaExe = [path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ollama', 'ollama.exe'), 'C:\\Program Files\\Ollama\\ollama.exe'].find((p) => existsSync(p)) ?? null;
  cached = {
    os: w.os ?? os.version(), build: w.build ?? 0, arch: w.arch ?? process.arch,
    cpu: w.cpu ?? os.cpus()[0]?.model ?? 'unknown', cores: w.cores ?? os.cpus().length, threads: w.threads ?? os.cpus().length,
    ram: w.ram ?? os.totalmem(), gpus, gpu: gpus[0] ?? null, disk, admin: Boolean(w.admin), winget: Boolean(w.winget),
    node, git: git.ok ? git.out.replace(/^git version\s*/, '') : null, gh: gh.ok ? gh.out.split('\n')[0] : null,
    ollama: ollama ? { version: ollama, running: true } : ollamaExe ? { version: null, running: false, exe: ollamaExe } : null,
    desktopRuntime9: (w.desktopRuntimes ?? []).some((v) => /^9\./.test(v)),
    codex: codex.ok, claude: claude.ok,
    edge: edgePath(),
  };
  return cached;
}

export function edgePath() {
  return [
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].find((p) => existsSync(p)) ?? null;
}

const nodeOk = (v) => { const [a, b] = v.replace(/^v/, '').split('.').map(Number); return a > 22 || (a === 22 && b >= 5); };

// The checks the PC page shows: what was found, whether it's enough, and why Jarvis needs it.
export async function requirements() {
  const m = await machine();
  const g = m.gpu;
  const out = [
    { id: 'windows', label: 'Windows', found: `${m.os} (build ${m.build}, ${m.arch})`,
      status: m.build >= 19041 && /64/.test(m.arch) ? 'ok' : 'fail',
      why: '{Assistant} is made for 64-bit Windows 10 (version 2004 or newer) and Windows 11. Their screen control, system monitor and voice all use Windows itself.' },
    { id: 'node', label: 'Node.js', found: m.node, status: nodeOk(m.node) ? 'ok' : 'fail',
      why: '{Assistant} is a Node.js program. They need 22.5 or newer for the built-in database their memory lives in.' },
    { id: 'git', label: 'Git', found: m.git ?? 'not installed', status: m.git ? 'ok' : 'warn', fix: m.git ? null : 'git',
      why: 'Git is how updates arrive cleanly: each new release is a quick, safe move forward, and your own changes are never overwritten.' },
    { id: 'ram', label: 'Memory (RAM)', found: `${gb(m.ram)} GB`, status: m.ram >= 15 * GB ? 'ok' : m.ram >= 7.5 * GB ? 'warn' : 'fail',
      why: '{Assistant} alone needs about 1 GB. The optional local parts need more: the decision engine about 4 GB, the local ear about 2 GB. 16 GB runs everything comfortably; 8 GB runs {assistant} with the cloud parts.' },
    { id: 'disk', label: 'Free disk space', found: m.disk == null ? 'unknown' : `${gb(m.disk)} GB free here`, status: m.disk == null ? 'warn' : m.disk >= 40 * GB ? 'ok' : m.disk >= 5 * GB ? 'warn' : 'fail',
      why: '{Assistant} alone is small (under 1 GB with the packages). The models you can choose later range from 1 GB to about 13 GB each; the models page shows each size before anything downloads.' },
    { id: 'gpu', label: 'Graphics card', found: g ? `${g.name}${g.vram ? ` (${gb(g.vram)} GB)` : ''}` : 'none found',
      status: !g ? 'warn' : g.vram >= 11.5 * GB ? 'ok' : 'warn',
      why: 'Not needed to talk to {assistant}: their brain runs in the cloud. The card runs the optional local models: the backup ear works on any card (or the processor), screen control wants 12 GB, music wants an NVIDIA card with 10 GB or more.' },
    { id: 'admin', label: 'Administrator', found: m.admin ? 'running as administrator' : 'not administrator now', status: m.admin ? 'ok' : 'info',
      why: '{Assistant} runs as administrator (Windows asks once at each start) so their system monitor can read every temperature, fan and drive. Setup itself does not need it.' },
    { id: 'edge', label: 'Microsoft Edge', found: m.edge ? 'installed' : 'not found', status: m.edge ? 'ok' : 'warn',
      why: 'The setup window and {assistant}\'s voice preview use Edge, which comes with Windows.' },
  ];
  // The installed application brings its own Node and updates through its installer: Git is not part of it.
  if (existsSync(path.join(ROOT, 'OpenSteward.exe'))) return { machine: m, checks: out.filter((c) => c.id !== 'git') };
  return { machine: m, checks: out };
}

// Whether a given GPU can run a model needing `need` GB of video memory.
export const fits = (m, needGb, vendor) => {
  const g = m.gpus.find((x) => !vendor || x.vendor === vendor);
  return Boolean(g && g.vram >= needGb * GB * 0.95);
};
export { GB, gb, run };
export const TOOLS_DIR = TOOLS;
