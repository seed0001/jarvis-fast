import { spawn, execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statfsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT, DATA_DIR, CONFIG_DIR, NAME } from './config.js';
import { log } from './log.js';

// This PC and the home network, watched all the time (Travis, 2026-12-08: "monitor my network security and any other
// system resources. [They need] to be able to speak to it. [They need] to know what kind of system [they're] on, monitor every
// aspect of it, every hardware component. Give me the specs on it, give me analytics, all that good stuff.")
//
//   tools/monitor/sampler.ps1   every 5 s, every sensor LibreHardwareMonitor reads (tools/lhm), disk speeds, pings
//   tools/monitor/specs.ps1     every component with its make, model and numbers (at start, daily, on request)
//   tools/monitor/security.ps1  ports, connections, firewall, Defender, startup items, services, tasks, accounts,
//                               remote access, shares, updates, home-network devices, Tailscale (every 10 min)
//   tools/monitor/top.ps1       what each program is using right now (on request)
//
// Every reading is kept in data/machine/metrics.db: as taken for 6 hours, by the minute for 30 days, by the hour for
// good, so any question about the past ("how hot did the card get in last night's training") has an answer. Alert
// rules (config/monitor.json) watch the readings; the security look is compared with the one before, and what changed
// is kept as an event. Alerts and security changes go to Travis in a DM, and the serious ones are said out loud in a
// call the assistant is in. A dashboard with live readings and charts is on http://127.0.0.1:4660 (this PC only).
// Jarvis's tools: machine (specs, live readings, history, analytics, top programs, drives, alerts, dashboard) and
// network (status, devices, connections, ports, security audit, changes, speed test).

const DIR = path.join(DATA_DIR, 'machine');
mkdirSync(DIR, { recursive: true });
const MON = path.join(ROOT, 'tools', 'monitor');
const CONFIG_FILE = path.join(CONFIG_DIR, 'monitor.json');
const SPECS_FILE = path.join(DIR, 'specs.json');
const SECURITY_FILE = path.join(DIR, 'security-last.json');
const DEVICES_FILE = path.join(DIR, 'devices.json');
const RAW_KEEP = 6 * 36e5;
const MINUTE_KEEP = 30 * 864e5;

const DEFAULTS = {
  every_s: 5,
  security_every_min: 10,
  sweep_every_min: 60,
  dashboard_port: 4660,
  cooldown_min: 30,
  // match: a regular expression on the reading's key ("<kind>|<component>|<type>|<name>"); above / below / equals: the
  // line; for_s: how long it has to stay past it. Changed by Jarvis's machine tool (set_alert) or by hand.
  alerts: [
    { id: 'gpu-hotspot', say: 'graphics card hot spot', match: '^Gpu[^|]*\\|[^|]*\\|Temperature\\|GPU Hot Spot$', above: 100, for_s: 30 },
    { id: 'gpu-core-temp', say: 'graphics card temperature', match: '^Gpu[^|]*\\|[^|]*\\|Temperature\\|GPU Core$', above: 90, for_s: 30 },
    { id: 'gpu-memory-temp', say: 'graphics memory temperature', match: '^Gpu[^|]*\\|[^|]*\\|Temperature\\|GPU Memory$', above: 100, for_s: 30 },
    { id: 'vram-full', say: 'graphics memory', match: '^Gpu[^|]*\\|[^|]*\\|Load\\|VRAM Used$', above: 97, for_s: 60 },
    { id: 'cpu-temp', say: 'processor temperature', match: '^Cpu\\|[^|]*\\|Temperature\\|', above: 90, for_s: 30 },
    { id: 'cpu-pegged', say: 'processor load', match: '^Cpu\\|[^|]*\\|Load\\|CPU Total$', above: 97, for_s: 600 },
    { id: 'ram-full', say: 'memory use', match: '^Memory\\|Total Memory\\|Load\\|Memory$', above: 92, for_s: 60 },
    { id: 'drive-temp', say: 'drive temperature', match: '^Storage\\|[^|]*\\|Temperature\\|(?!(Warning|Critical) Temperature$)', above: 65, for_s: 60 },
    { id: 'volume-full', say: 'drive space used', match: '^Volume\\|[^|]*\\|Load\\|Space Used$', above: 95, for_s: 0 },
    { id: 'internet-down', say: 'internet', match: '^Ping\\|Internet\\|', equals: -1, for_s: 60 },
    { id: 'router-down', say: 'router', match: '^Ping\\|Router\\|', equals: -1, for_s: 60 },
    { id: 'internet-slow', say: 'internet ping', match: '^Ping\\|Internet\\|', above: 150, for_s: 120 },
  ],
};

let settings = loadSettings();
function loadSettings() {
  let mine = {};
  try { mine = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); } catch { /* none yet */ }
  const s = { ...DEFAULTS, ...mine, alerts: mine.alerts ?? DEFAULTS.alerts };
  if (!existsSync(CONFIG_FILE)) saveSettings(s);
  return s;
}
function saveSettings(s) {
  writeFileSync(`${CONFIG_FILE}.tmp`, JSON.stringify(s, null, 2));
  renameSync(`${CONFIG_FILE}.tmp`, CONFIG_FILE);
}

// ---- The record --------------------------------------------------------------------------------------------------

const db = new DatabaseSync(path.join(DIR, 'metrics.db'));
db.exec(`
  PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS keys (id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, hw_type TEXT, hw TEXT, type TEXT, name TEXT);
  CREATE TABLE IF NOT EXISTS raw (k INTEGER NOT NULL, t INTEGER NOT NULL, v REAL NOT NULL, PRIMARY KEY (k, t)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS minute (k INTEGER NOT NULL, t INTEGER NOT NULL, avg REAL, min REAL, max REAL, PRIMARY KEY (k, t)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS hour (k INTEGER NOT NULL, t INTEGER NOT NULL, avg REAL, min REAL, max REAL, PRIMARY KEY (k, t)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, t INTEGER NOT NULL, kind TEXT NOT NULL, level TEXT NOT NULL, text TEXT NOT NULL, data TEXT);
  CREATE INDEX IF NOT EXISTS events_t ON events (t);
`);
const q = {
  key: db.prepare('INSERT INTO keys (key, hw_type, hw, type, name) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO NOTHING'),
  keyId: db.prepare('SELECT id FROM keys WHERE key = ?'),
  raw: db.prepare('INSERT OR REPLACE INTO raw (k, t, v) VALUES (?, ?, ?)'),
  minute: db.prepare('INSERT OR REPLACE INTO minute (k, t, avg, min, max) VALUES (?, ?, ?, ?, ?)'),
  hour: db.prepare('INSERT OR REPLACE INTO hour (k, t, avg, min, max) VALUES (?, ?, ?, ?, ?)'),
  event: db.prepare('INSERT INTO events (t, kind, level, text, data) VALUES (?, ?, ?, ?, ?)'),
};
const keyIds = new Map(db.prepare('SELECT id, key FROM keys').all().map((r) => [r.key, r.id]));
const keyInfo = new Map(db.prepare('SELECT * FROM keys').all().map((r) => [r.id, r]));
function idOf(key) {
  let id = keyIds.get(key);
  if (id) return id;
  const [hwType, hw, type, name] = key.split('|');
  q.key.run(key, hwType, hw, type, name);
  id = q.keyId.get(key).id;
  keyIds.set(key, id);
  keyInfo.set(id, { id, key, hw_type: hwType, hw, type, name });
  return id;
}

// Readings that only clutter (every one of Windows's graphics engines, a frame counter that reads -1 outside games).
const NOISE = /\|(Load|SmallData)\|D3D (?!3D$)|\|Factor\|Fullscreen FPS$|\|SmallData\|D3D /;

const latest = new Map(); // key -> value, from the last sample
let latestAt = 0;
let sensorAdmin = null;
let gatewayIp = null;
const minuteAcc = new Map(); let accMinute = 0;
const hourAcc = new Map(); let accHour = 0;
const add = (acc, k, v) => { const a = acc.get(k); if (a) { a.s += v; a.n += 1; if (v < a.mn) a.mn = v; if (v > a.mx) a.mx = v; } else acc.set(k, { s: v, n: 1, mn: v, mx: v }); };

function store(t, values) {
  const m = Math.floor(t / 60_000) * 60_000;
  const h = Math.floor(t / 36e5) * 36e5;
  db.exec('BEGIN');
  try {
    if (accMinute && m !== accMinute) {
      for (const [k, a] of minuteAcc) { q.minute.run(k, accMinute, a.s / a.n, a.mn, a.mx); add(hourAcc, k, a.s / a.n); const ha = hourAcc.get(k); ha.mn = Math.min(ha.mn, a.mn); ha.mx = Math.max(ha.mx, a.mx); }
      minuteAcc.clear();
    }
    if (accHour && h !== accHour) {
      for (const [k, a] of hourAcc) q.hour.run(k, accHour, a.s / a.n, a.mn, a.mx);
      hourAcc.clear();
    }
    accMinute = m; accHour = h;
    for (const [key, v] of values) {
      const k = idOf(key);
      q.raw.run(k, t, v);
      // A ping that got no answer is kept as -1 in the raw record (to count losses) but not averaged in.
      if (!(v === -1 && key.startsWith('Ping|'))) add(minuteAcc, k, v);
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
}

function prune() {
  const now = Date.now();
  db.prepare('DELETE FROM raw WHERE t < ?').run(now - RAW_KEEP);
  db.prepare('DELETE FROM minute WHERE t < ?').run(now - MINUTE_KEEP);
}

// ---- Readings: names, units, words ---------------------------------------------------------------------------------

const UNIT = { Temperature: '°C', Load: '%', Control: '%', Level: '%', Clock: 'MHz', Power: 'W', Voltage: 'V', Fan: 'RPM', Data: 'GB', SmallData: 'MB', Latency: 'ms', Flow: 'L/h', Noise: 'dBA', Frequency: 'Hz', Energy: 'mWh', Current: 'A' };
const TYPE_WORD = { Temperature: 'temperature', Load: 'load', Control: 'fan control', Clock: 'clock', Power: 'power', Voltage: 'voltage', Fan: 'fan speed', Data: '', SmallData: '', Throughput: '', Latency: 'ping', Factor: '', Level: 'level' };
const bytesRate = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)} GB/s` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} MB/s` : v >= 1e3 ? `${(v / 1e3).toFixed(0)} KB/s` : `${Math.round(v)} B/s`);
const bytes = (v) => (v >= 1e12 ? `${(v / 1e12).toFixed(2)} TB` : v >= 1e9 ? `${(v / 1e9).toFixed(2)} GB` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} MB` : `${(v / 1e3).toFixed(0)} KB`);
export function fmt(type, v) {
  if (v == null || Number.isNaN(v)) return '—';
  if (type === 'Throughput') return bytesRate(v);
  if (type === 'Latency') return v < 0 ? 'no answer' : v < 1 ? 'under 1 ms' : `${Math.round(v)} ms`;
  if (type === 'Voltage') return `${v.toFixed(3)} V`;
  if (type === 'Data') return `${v.toFixed(2)} GB`;
  if (type === 'SmallData') return v >= 1024 ? `${(v / 1024).toFixed(2)} GB` : `${Math.round(v)} MB`;
  const u = UNIT[type] ?? '';
  const n = Math.abs(v) >= 100 || Number.isInteger(v) ? Math.round(v) : Math.round(v * 10) / 10;
  return `${n}${u === '°C' || u === '%' ? '' : ' '}${u}`.trim();
}
const shortHw = (hw) => String(hw).replace(/^AMD Radeon\(TM\) Graphics$/, 'built-in Radeon graphics').replace(/^AMD Radeon /, '').replace(/^AMD /, '');
// "RX 9070 XT: GPU Hot Spot temperature", "Drive C: space used", "Internet (1.1.1.1) ping".
function nameOf(info) {
  const n = info.name;
  // A drive's "Warning Temperature" / "Critical Temperature" are its rated limits, not readings (2026-12-08: the assistant
  // alerted on them as if the 990 PRO were at 81/84°C while it sat at 43°C).
  if (info.type === 'Temperature' && /^(Warning|Critical) Temperature$/.test(n)) return `${n.split(' ')[0].toLowerCase()} limit (rated, not a reading)`;
  if (info.type === 'Fan') return /fan/i.test(n) ? `${n} speed` : `${n} fan speed`;
  if (info.type === 'Control') return `${n} control`;
  if (info.type === 'Load') return /CPU|GPU|Core|D3D/i.test(n) && !/Used/i.test(n) ? `${n} load` : n.toLowerCase().startsWith('space') ? n.toLowerCase() : n;
  const word = TYPE_WORD[info.type] ?? '';
  return !word || n.toLowerCase().includes(word) ? n : `${n} ${word}`;
}
export function labelOf(info) {
  if (!info) return '';
  const name = nameOf(info);
  if (info.hw_type === 'Volume') return `Drive ${info.hw} ${name}`;
  if (info.hw_type === 'Ping' || name.toLowerCase().startsWith(String(info.hw).toLowerCase())) return name;
  return `${shortHw(info.hw)}: ${name}`;
}
const infoOfKey = (key) => keyInfo.get(keyIds.get(key)) ?? (() => { const [hw_type, hw, type, name] = key.split('|'); return { key, hw_type, hw, type, name }; })();

const ALIAS = {
  gpu: ['gpu'], graphics: ['gpu'], card: ['gpu'], vram: ['gpu', 'memory'], processor: ['cpu'], ram: ['total', 'memory'],
  temp: ['temperature'], temps: ['temperature'], temperatures: ['temperature'], hotspot: ['hot', 'spot'], watts: ['power'], wattage: ['power'],
  fans: ['fan'], rpm: ['fan'], drive: ['disk'], drives: ['disk'], ssd: ['disk'], ping: ['ping'], lag: ['latency'],
  downloads: ['download'], uploads: ['upload'], speed: [], usage: [], use: [], the: [], my: [], of: [], and: [],
};
function wordsOf(find) {
  return String(find ?? '').toLowerCase().split(/[^a-z0-9.()/]+/).filter((w) => w.length > 1).flatMap((w) => ALIAS[w] ?? [w]);
}
function keysFor(find, { live = true } = {}) {
  const words = wordsOf(find);
  const pool = live && latest.size ? [...latest.keys()] : [...keyIds.keys()];
  return pool.filter((key) => { const hay = key.toLowerCase().replace(/\|/g, ' '); return words.every((w) => hay.includes(w)); });
}

// The graphics card that does the work (the one with the most memory), and other "main" readings.
function mainGpu() {
  let best = null, mem = -1;
  for (const [key, v] of latest) { const m = key.match(/^(Gpu[^|]*)\|([^|]*)\|SmallData\|GPU Memory Total$/); if (m && v > mem) { mem = v; best = m[2]; } }
  return best;
}
const pick = (re) => { for (const [key, v] of latest) if (re.test(key)) return { key, v }; return null; };

// ---- The sampler ---------------------------------------------------------------------------------------------------

let sampler = null, samplerRestarts = 0, stopping = false;
function startSampler() {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(MON, 'sampler.ps1'), '-Every', String(settings.every_s), '-Parent', String(process.pid)];
  const child = spawn('powershell.exe', args, { cwd: MON, windowsHide: true });
  sampler = child;
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) take(line);
    }
  });
  child.stderr.on('data', (d) => log('error', { where: 'machine sampler', message: String(d).trim().slice(0, 400) }));
  child.on('close', (code) => {
    if (sampler === child) sampler = null;
    if (stopping) return;
    samplerRestarts += 1;
    log('error', { where: 'machine sampler', message: `stopped (exit ${code}); starting it again` });
    setTimeout(startSampler, Math.min(60_000, 5_000 * samplerRestarts));
  });
}

function take(line) {
  let s;
  try { s = JSON.parse(line); } catch { return; }
  if (s.error) { log('error', { where: 'machine sensors', message: s.error }); return; }
  if (!s.t || !s.v) return;
  samplerRestarts = 0;
  sensorAdmin = Boolean(s.admin);
  gatewayIp = s.gateway ?? gatewayIp;
  const values = [];
  for (const [key, v] of Object.entries(s.v)) {
    if (typeof v !== 'number' || NOISE.test(key)) continue;
    values.push([key, v]);
  }
  // Derived: how full each graphics card's memory is, in percent.
  const vals = new Map(values);
  for (const [key, total] of vals) {
    const m = key.match(/^(Gpu[^|]*\|[^|]*)\|SmallData\|GPU Memory Total$/);
    const used = m && vals.get(`${m[1]}|SmallData|GPU Memory Used`);
    if (m && used != null && total > 0) values.push([`${m[1]}|Load|VRAM Used`, Math.round((1000 * used) / total) / 10]);
  }
  // Space used on each drive letter, once a minute is plenty but it costs nothing.
  for (const v of specs?.volumes ?? []) {
    try { const f = statfsSync(`${v.letter}\\`); const total = f.blocks * f.bsize; if (total > 0) values.push([`Volume|${v.letter}|Load|Space Used`, Math.round(1000 * (1 - (f.bavail * f.bsize) / total)) / 10]); } catch { /* gone */ }
  }
  latest.clear();
  for (const [k, v] of values) latest.set(k, v);
  latestAt = s.t;
  try { store(s.t, values); } catch (err) { log('error', { where: 'machine store', message: err.message }); }
  try { checkAlerts(s.t); } catch (err) { log('error', { where: 'machine alerts', message: err.message }); }
}

// ---- Alerts --------------------------------------------------------------------------------------------------------

let announce = async () => {};
export function setAnnouncer(fn) { announce = fn; }
const past = new Map(); // `${rule}|${key}` -> since when the line has been crossed
const fired = new Map(); // `${rule}|${key}` -> { at, value }
const crossed = (r, v) => (r.equals != null ? v === r.equals : r.above != null ? v > r.above : r.below != null ? v < r.below : false);
const lineText = (r, type) => (r.equals === -1 ? 'answering' : r.above != null ? `above ${fmt(type, r.above)}` : `below ${fmt(type, r.below)}`);

function event(kind, level, text, data = null) {
  const t = Date.now();
  q.event.run(t, kind, level, text, data == null ? null : JSON.stringify(data));
  log('machine', { kind, level, message: text });
  return t;
}

function checkAlerts(t) {
  for (const r of settings.alerts) {
    if (r.enabled === false) continue;
    let re;
    try { re = new RegExp(r.match); } catch { continue; }
    for (const [key, v] of latest) {
      if (!re.test(key)) continue;
      const id = `${r.id}|${key}`;
      const info = infoOfKey(key);
      if (crossed(r, v)) {
        if (!past.has(id)) past.set(id, t);
        const was = fired.get(id);
        const cool = was && t - was.at < (settings.cooldown_min ?? 30) * 60_000;
        if (t - past.get(id) >= (r.for_s ?? 0) * 1000 && !was?.active && !cool) {
          const down = r.equals === -1;
          const text = down
            ? `${r.say === 'internet' ? 'The internet' : 'The router'} isn't answering, sir: no reply to a ping for ${r.for_s} seconds.`
            : `Heads up, sir: the ${r.say} is at ${fmt(info.type, v)} (${labelOf(info)}), ${lineText(r, info.type)} for ${r.for_s ? `${r.for_s} seconds` : 'now'}.`;
          const spoken = down
            ? `Sir, ${r.say === 'internet' ? 'the internet is down' : 'the router stopped answering'}.`
            : `Sir, heads up: the ${r.say} is at ${spokenValue(info.type, v)}.`;
          fired.set(id, { at: t, value: v, active: true });
          event('alert', 'warn', text, { rule: r.id, key, value: v });
          announce({ text: `⚠️ ${text}`, spoken }).catch((err) => log('error', { where: 'machine announce', message: err.message }));
        }
      } else {
        past.delete(id);
        const was = fired.get(id);
        if (was?.active) {
          was.active = false;
          const text = r.equals === -1 ? `${r.say === 'internet' ? 'The internet' : 'The router'} is answering again, sir.` : `The ${r.say} is back to normal, sir: ${fmt(info.type, v)} (${labelOf(info)}).`;
          event('clear', 'info', text, { rule: r.id, key, value: v });
          announce({ text: `✅ ${text}`, spoken: null }).catch(() => {});
        }
      }
    }
  }
}
const spokenValue = (type, v) => (type === 'Temperature' ? `${Math.round(v)} degrees` : type === 'Load' ? `${Math.round(v)} percent` : type === 'Latency' ? `${Math.round(v)} milliseconds` : fmt(type, v));

// ---- PowerShell readers --------------------------------------------------------------------------------------------

function runPs(file, args = [], timeoutS = 120) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(MON, file), ...args],
      { cwd: MON, windowsHide: true, timeout: timeoutS * 1000, maxBuffer: 32 * 1024 * 1024 }, (err, out) => {
        const text = String(out ?? '').trim();
        const start = text.indexOf('{');
        if (start < 0) return reject(new Error(err ? err.message : `${file} gave nothing`));
        try { resolve(JSON.parse(text.slice(start))); } catch (e) { reject(new Error(`${file}: ${e.message}`)); }
      });
  });
}

let specs = (() => { try { return JSON.parse(readFileSync(SPECS_FILE, 'utf8')); } catch { return null; } })();
async function readSpecs() {
  const s = await runPs('specs.ps1', [], 180);
  specs = s;
  writeFileSync(SPECS_FILE, JSON.stringify(s, null, 1));
  return s;
}

// ---- Security --------------------------------------------------------------------------------------------------------

let security = (() => { try { return JSON.parse(readFileSync(SECURITY_FILE, 'utf8')); } catch { return null; } })();
let devices = (() => { try { return JSON.parse(readFileSync(DEVICES_FILE, 'utf8')); } catch { return {}; } })();
let lastSweep = 0;
let securityBusy = null;
const saveJson = (file, data) => { writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1)); renameSync(`${file}.tmp`, file); };

async function securityPass({ sweep = false } = {}) {
  if (securityBusy) return securityBusy;
  securityBusy = (async () => {
    const now = Date.now();
    const doSweep = sweep || now - lastSweep > (settings.sweep_every_min ?? 60) * 60_000;
    const snap = await runPs('security.ps1', doSweep ? ['-Sweep'] : [], 180);
    if (doSweep) lastSweep = now;
    const first = !security;
    const changes = first ? [] : compare(security, snap, knownListeners);
    knownListeners = new Set([...(knownListeners ?? openListeners(security ?? snap)), ...openListeners(snap)]);
    saveJson(KNOWN_FILE, [...knownListeners]);
    updateDevices(snap, first, changes);
    security = snap;
    saveJson(SECURITY_FILE, snap);
    saveJson(DEVICES_FILE, devices);
    for (const c of changes) {
      event('security', c.level, c.text, c.data ?? null);
      if (c.level !== 'info') announce({ text: `${c.level === 'high' ? '🚨' : '🛡️'} ${c.text}`, spoken: c.level === 'high' ? c.spoken ?? c.text : null }).catch((err) => log('error', { where: 'machine announce', message: err.message }));
    }
    if (first) event('security', 'info', 'First security look taken: everything found now is the baseline.', null);
    return { snap, changes };
  })();
  try { return await securityBusy; } finally { securityBusy = null; }
}

// Programs listening to the whole network. Not counted: the UDP ports every app opens to find things on the local
// network (mDNS 5353, LLMNR 5355, SSDP 1900, WS-Discovery 3702, NetBIOS 137/138) and short-lived high UDP ports.
const DISCOVERY = new Set([137, 138, 1900, 3702, 5353, 5355]);
const openListeners = (s) => new Set((s.listening ?? []).filter((l) => l.open_to === 'all networks' && (l.proto === 'TCP' || (l.port < 49152 && !DISCOVERY.has(l.port)))).map((l) => l.program));
const KNOWN_FILE = path.join(DIR, 'known-listeners.json');
let knownListeners = (() => { try { return new Set(JSON.parse(readFileSync(KNOWN_FILE, 'utf8'))); } catch { return null; } })();

function compare(a, b, known = null) {
  const out = [];
  const push = (level, text, spoken, data) => out.push({ level, text, spoken, data });
  const names = (list, f) => new Set((list ?? []).map(f));
  // Firewall and Defender.
  for (const p of b.firewall ?? []) {
    const was = (a.firewall ?? []).find((x) => x.profile === p.profile);
    if (was?.on && !p.on) push('high', `The Windows firewall was turned OFF for the ${p.profile} profile, sir.`, `Sir, the Windows firewall was just turned off.`);
    if (was && !was.on && p.on) push('info', `The Windows firewall is on again for the ${p.profile} profile.`);
  }
  const d0 = a.defender ?? {}, d1 = b.defender ?? {};
  if (d0.real_time && d1.real_time === false) push('high', 'Microsoft Defender real-time protection was turned OFF, sir.', 'Sir, Defender real-time protection was just turned off.');
  if (d0.antivirus && d1.antivirus === false) push('high', 'Microsoft Defender antivirus is OFF, sir.', 'Sir, Defender antivirus is off.');
  if ((d1.signatures_age_days ?? 0) > 3 && (d0.signatures_age_days ?? 0) <= 3) push('warn', `Defender's virus definitions are ${d1.signatures_age_days} days old, sir.`);
  const seenThreats = names(a.threats, (t) => `${t.when}|${t.threat}`);
  for (const t of b.threats ?? []) if (!seenThreats.has(`${t.when}|${t.threat}`)) push('high', `Defender found a threat, sir: ${t.threat}${t.what?.length ? ` in ${t.what.join(', ')}` : ''}${t.process ? ` (from ${t.process})` : ''}.`, `Sir, Defender just found a threat: ${t.threat}.`, t);
  // Listening programs open to the whole network: a program never seen listening that way before (known: every
  // program ever seen doing it, so one that comes and goes isn't news each time).
  const was = known ?? openListeners(a);
  const open = openListeners;
  for (const prog of open(b)) {
    if (was.has(prog)) continue;
    const ports = (b.listening ?? []).filter((l) => l.program === prog && l.open_to === 'all networks').map((l) => `${l.proto} ${l.port}`).join(', ');
    push('warn', `A new program is listening for connections from the whole network, sir: ${prog} on ${ports}${(b.listening.find((l) => l.program === prog)?.path) ? ` (${b.listening.find((l) => l.program === prog).path})` : ''}. The firewall still blocks what it hasn't been told to let in.`);
  }
  // What starts with Windows.
  const diff = (list0, list1, key, label, level = 'warn') => {
    const before = names(list0, key);
    const after = names(list1, key);
    for (const x of list1 ?? []) if (!before.has(key(x))) push(level, `New ${label}, sir: ${key(x)}${x.command || x.path || x.runs ? ` → ${x.command || x.path || x.runs}` : ''}.`, null, x);
    for (const x of list0 ?? []) if (!after.has(key(x))) push('info', `${label[0].toUpperCase()}${label.slice(1)} removed: ${key(x)}.`, null, x);
  };
  diff(a.startup, b.startup, (x) => x.name, 'program that starts with Windows');
  diff(a.services, b.services, (x) => x.name, 'service that starts with Windows');
  diff(a.tasks, b.tasks, (x) => x.name, 'scheduled task');
  diff(a.shares, b.shares, (x) => x.name, 'shared folder');
  // Accounts.
  const admins0 = new Set(a.admins ?? []);
  for (const x of b.admins ?? []) if (!admins0.has(x)) push('high', `A new administrator account on this PC, sir: ${x}.`, 'Sir, a new administrator account appeared on this PC.');
  const users0 = names(a.users, (u) => u.name);
  for (const u of b.users ?? []) if (!users0.has(u.name)) push('warn', `A new user account on this PC, sir: ${u.name}.`);
  // Remote access and protections.
  const r0 = a.remote ?? {}, r1 = b.remote ?? {};
  for (const [k, label] of [['remote_desktop', 'Remote Desktop'], ['remote_assistance', 'Remote Assistance'], ['ssh_server_running', 'the SSH server'], ['winrm_running', 'Windows Remote Management'], ['smb1', 'the old SMB1 file sharing']]) {
    if (!r0[k] && r1[k]) push('warn', `${label[0].toUpperCase()}${label.slice(1)} was turned on, sir.`);
  }
  if (r0.uac && r1.uac === false) push('high', 'User Account Control was turned off, sir.', 'Sir, User Account Control was turned off.');
  // Drives.
  for (const dr of b.drives ?? []) {
    const w = (a.drives ?? []).find((x) => x.disk === dr.disk);
    if (dr.health !== 'Healthy' && w?.health === 'Healthy') push('high', `Drive ${dr.disk} (${dr.model}) reports its health as ${dr.health} (${dr.status}), sir. Back up what's on it.`, `Sir, the ${dr.model} drive is reporting a health problem.`);
  }
  // Failed sign-ins (only readable as administrator).
  if ((b.failed_sign_ins?.last_24h ?? 0) >= 10 && (a.failed_sign_ins?.last_24h ?? 0) < 10) push('warn', `${b.failed_sign_ins.last_24h} failed sign-ins to this PC in the last 24 hours, sir: ${b.failed_sign_ins.by_account.join(', ')}.`);
  // Tailscale.
  const peers0 = names(a.tailscale?.peers, (p) => p.name);
  for (const p of b.tailscale?.peers ?? []) if (a.tailscale && !peers0.has(p.name)) push('warn', `A new machine joined your Tailscale network, sir: ${p.name} (${p.os}, ${p.ip}).`);
  return out;
}

function updateDevices(snap, first, changes) {
  const now = Date.now();
  for (const d of snap.lan?.devices ?? []) {
    const k = d.mac.toUpperCase();
    const known = devices[k];
    if (!known) {
      devices[k] = { mac: k, ips: [d.ip], names: d.name ? [d.name] : [], first_seen: now, last_seen: now, label: d.router ? 'router' : '', private_mac: d.private_mac };
      if (!first) changes.push({ level: 'warn', text: `A new device joined your home network, sir: ${d.name ?? 'no name'} at ${d.ip} (${k}${d.private_mac ? ', a private address, usually a phone or tablet' : ''}). Tell me what it is and I'll name it.`, spoken: null, data: d });
    } else {
      known.last_seen = now;
      if (!known.ips.includes(d.ip)) known.ips = [d.ip, ...known.ips].slice(0, 5);
      if (d.name && !known.names.includes(d.name)) known.names = [d.name, ...known.names].slice(0, 5);
    }
  }
}

// ---- Analytics -------------------------------------------------------------------------------------------------------

function sourceFor(from) {
  const age = Date.now() - from;
  return age <= RAW_KEEP ? 'raw' : age <= MINUTE_KEEP ? 'minute' : 'hour';
}
export function series(key, from, to = Date.now()) {
  const k = keyIds.get(key);
  if (!k) return { step: 0, rows: [] };
  const src = sourceFor(from);
  if (src === 'raw') {
    const rows = db.prepare('SELECT t, v FROM raw WHERE k = ? AND t BETWEEN ? AND ? ORDER BY t').all(k, from, to).map((r) => ({ t: r.t, v: r.v, mn: r.v, mx: r.v }));
    return { step: settings.every_s * 1000, rows };
  }
  const rows = db.prepare(`SELECT t, avg AS v, min AS mn, max AS mx FROM ${src} WHERE k = ? AND t BETWEEN ? AND ? ORDER BY t`).all(k, from, to);
  // The minute and hour being filled right now aren't in the table yet: the raw record has them.
  const tail = db.prepare('SELECT t, v FROM raw WHERE k = ? AND t > ? AND t <= ? ORDER BY t').all(k, rows.length ? rows.at(-1).t + (src === 'minute' ? 60_000 : 36e5) : from, to);
  for (const r of tail) rows.push({ t: r.t, v: r.v, mn: r.v, mx: r.v });
  return { step: src === 'minute' ? 60_000 : 36e5, rows };
}

const when = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function statsOf(key, from, to = Date.now()) {
  const info = infoOfKey(key);
  const { rows, step } = series(key, from, to);
  if (!rows.length) return null;
  const isPing = info.type === 'Latency';
  const good = isPing ? rows.filter((r) => r.v >= 0) : rows;
  const lost = isPing ? rows.length - good.length : 0;
  if (!good.length) return { info, n: rows.length, lost, loss: 100 };
  const vals = good.map((r) => r.v).sort((x, y) => x - y);
  const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
  let lo = good[0], hi = good[0];
  for (const r of good) { if (r.mn < lo.mn) lo = r; if (r.mx > hi.mx) hi = r; }
  const quarter = Math.max(1, Math.floor(good.length / 4));
  const head = good.slice(0, quarter).reduce((s, r) => s + r.v, 0) / quarter;
  const end = good.slice(-quarter).reduce((s, r) => s + r.v, 0) / quarter;
  // Totals: data moved (from a speed) and energy (from power), over the time covered.
  const secs = step / 1000;
  const total = info.type === 'Throughput' ? good.reduce((s, r) => s + r.v * secs, 0) : info.type === 'Power' ? good.reduce((s, r) => s + (r.v * secs) / 3600, 0) : null;
  return {
    info, n: rows.length, avg, min: lo.mn, minAt: lo.t, max: hi.mx, maxAt: hi.t, p95: vals[Math.floor(0.95 * (vals.length - 1))],
    now: latest.get(key) ?? rows.at(-1).v, trend: end - head, total, lost, loss: isPing ? (100 * lost) / rows.length : 0, from: rows[0].t, to: rows.at(-1).t,
  };
}
function statsLine(s) {
  if (!s) return '';
  const t = s.info.type;
  if (s.avg == null) return `${labelOf(s.info)}: no answer at all (${s.n} tries).`;
  const trend = Math.abs(s.trend) <= (t === 'Temperature' ? 2 : t === 'Load' ? 5 : Math.abs(s.avg) * 0.1) ? 'steady' : s.trend > 0 ? `rising (${fmt(t, Math.abs(s.trend))} up)` : `falling (${fmt(t, Math.abs(s.trend))} down)`;
  const extra = s.total != null ? (t === 'Throughput' ? `, ${bytes(s.total)} moved` : s.total >= 1000 ? `, ${(s.total / 1000).toFixed(2)} kWh used` : `, ${Math.round(s.total)} Wh used`) : '';
  return `${labelOf(s.info)}: now ${fmt(t, s.now)}, average ${fmt(t, s.avg)}, low ${fmt(t, s.min)} (${when(s.minAt)}), peak ${fmt(t, s.max)} (${when(s.maxAt)}), 95% of the time under ${fmt(t, s.p95)}, ${trend}${extra}${s.lost ? `, ${s.loss.toFixed(1)}% of pings lost` : ''}.`;
}

function rangeOf({ hours, from, to }) {
  const end = to ? Date.parse(to) || Date.now() : Date.now();
  const start = from ? Date.parse(from) || end - 24 * 36e5 : end - (Number(hours) > 0 ? Number(hours) : 24) * 36e5;
  return [start, end];
}

function report(range) {
  const [from, to] = range;
  const lines = [`Report for ${when(from)} to ${when(to)} (Central):`];
  const st = (key) => (key ? statsOf(key, from, to) : null);
  const one = (re) => [...keyIds.keys()].find((k) => re.test(k));
  const all = (re) => [...keyIds.keys()].filter((k) => re.test(k));
  const gpu = mainGpu() ?? (one(/^Gpu[^|]*\|[^|]*\|SmallData\|GPU Memory Total$/)?.split('|')[1]);
  const section = (title, keys) => { const got = keys.map(st).filter((s) => s && s.n); if (got.length) lines.push(`\n${title}`, ...got.map(statsLine)); };
  section('Processor', [one(/^Cpu\|[^|]*\|Load\|CPU Total$/), one(/^Cpu\|[^|]*\|Temperature\|Core \(Tctl\/Tdie\)$/), one(/^Cpu\|[^|]*\|Power\|Package$/)]);
  section('Memory', [one(/^Memory\|Total Memory\|Load\|Memory$/), one(/^Memory\|Total Memory\|Data\|Memory Used$/)]);
  if (gpu) section(`Graphics (${gpu})`, ['Load|GPU Core', 'Temperature|GPU Core', 'Temperature|GPU Hot Spot', 'Temperature|GPU Memory', 'Power|GPU Package', 'Load|VRAM Used', 'Fan|GPU Fan'].map((s) => one(new RegExp(`^Gpu[^|]*\\|${gpu.replace(/[()]/g, '\\$&')}\\|${s.replace('|', '\\|')}$`))));
  const moved = (re) => all(re).filter((k) => (statsOf(k, from, to)?.total ?? 0) > 1e6);
  section('Drives', [...all(/^Disk\|[^|]*\|Load\|Busy$/).filter((k) => (statsOf(k, from, to)?.max ?? 0) > 0), ...moved(/^Disk\|[^|]*\|Throughput\|(Read|Write) Speed$/), ...all(/^Storage\|[^|]*\|Temperature\|(?!(Warning|Critical) Temperature$)/), ...all(/^Volume\|/)]);
  const nets = all(/^Network\|[^|]*\|Throughput\|(Download|Upload) Speed$/).filter((k) => (statsOf(k, from, to)?.total ?? 0) > 1e6);
  section('Network', [...nets, one(/^Ping\|Router\|/), one(/^Ping\|Internet\|/)]);
  const ev = db.prepare("SELECT t, kind, level, text FROM events WHERE t BETWEEN ? AND ? AND kind IN ('alert', 'security') ORDER BY t").all(from, to);
  lines.push('\nAlerts and security changes', ev.length ? ev.map((e) => `${when(e.t)} [${e.level}] ${e.text}`).join('\n') : 'None.');
  return lines.join('\n');
}

// ---- Text for Jarvis ---------------------------------------------------------------------------------------------

const list = (a) => (a ?? []).filter(Boolean).join(', ');
function specsText(section) {
  const s = specs;
  if (!s) return 'The specs have not been read yet.';
  const parts = {
    computer: () => `Computer: ${s.computer.name}, ${s.computer.windows} ${s.computer.architecture}, installed ${s.computer.installed}, up ${s.computer.uptime_hours} hours (since ${when(Date.parse(s.computer.last_boot))}), signed in as ${s.computer.user}. ${s.computer.timezone}.`,
    motherboard: () => `Motherboard: ${s.motherboard.maker} ${s.motherboard.model}, BIOS ${s.motherboard.bios} (${s.motherboard.bios_date})${s.motherboard.secure_boot != null ? `, Secure Boot ${s.motherboard.secure_boot ? 'on' : 'off'}` : ''}${s.motherboard.tpm ? `, TPM ${s.motherboard.tpm}` : ''}.`,
    cpu: () => s.cpu.map((c) => `Processor: ${c.name}, ${c.cores} cores / ${c.threads} threads, base ${(c.base_mhz / 1000).toFixed(1)} GHz, L2 ${c.l2_kb / 1024} MB, L3 ${c.l3_kb / 1024} MB, socket ${c.socket}, virtualization ${c.virtualization ? 'on' : 'off'}.`).join('\n'),
    memory: () => `Memory: ${s.memory.total_gb} GB usable, ${s.memory.sticks.length} of ${s.memory.slots} slots used: ${s.memory.sticks.map((m) => `${m.slot} ${m.size_gb} GB ${m.type} ${m.speed_mts} MT/s (running ${m.running_mts}) ${m.part}${m.maker && m.maker !== 'Unknown' ? ` by ${m.maker}` : ''}`).join('; ')}.`,
    gpu: () => s.gpu.map((g) => `Graphics: ${g.name}${g.vram_gb ? `, ${g.vram_gb} GB` : ''}, driver ${g.driver} (${g.driver_date})${g.resolution ? `, showing ${g.resolution}` : ''}.`).join('\n'),
    drives: () => s.drives.map((d) => `Drive ${d.disk}: ${d.model}, ${d.size_gb >= 1000 ? `${(d.size_gb / 1024).toFixed(2)} TB` : `${d.size_gb} GB`}${d.type !== 'Unspecified' ? ` ${d.type}` : ''} on ${d.bus}, health ${d.health}${d.letters.length ? `, ${d.letters.join(' ')}` : ''}${d.temperature_c ? `, ${d.temperature_c}°C` : ''}${d.wear_percent != null ? `, ${d.wear_percent}% worn` : ''}${d.power_on_hours ? `, ${d.power_on_hours} hours on` : ''}.`).join('\n')
      + `\nVolumes: ${s.volumes.map((v) => `${v.letter}${v.label ? ` "${v.label}"` : ''} ${v.free_gb} GB free of ${v.size_gb} GB (${v.filesystem})`).join('; ')}.`,
    network: () => s.network.map((n) => `Network: ${n.name}, ${n.card}, ${n.status}${n.status === 'Up' ? ` at ${n.speed}` : ''}${n.ipv4.length ? `, ${n.ipv4.join(' ')}` : ''}, MAC ${n.mac || '—'}.`).join('\n')
      + `\nRouter ${s.gateway}; DNS ${s.dns.join('; ')}${s.wifi ? `; Wi-Fi ${s.wifi.ssid} ${s.wifi.signal} ${s.wifi.radio}` : ''}.`,
    monitors: () => `Monitors: ${s.monitors.map((m) => `${m.maker} ${m.name}${m.year ? ` (${m.year})` : ''}`).join(', ') || 'none found'}.`,
    devices: () => `Sound: ${list([...new Set(s.audio)])}.\nUSB: ${list(s.usb)}.\nPower plan: ${s.power.plan}${s.power.battery.length ? `; battery ${s.power.battery.join(', ')}` : ''}.`,
  };
  const want = section ? Object.keys(parts).filter((k) => k.startsWith(String(section).toLowerCase().replace(/s$/, '')) || String(section).toLowerCase().includes(k)) : Object.keys(parts);
  return `${(want.length ? want : Object.keys(parts)).map((k) => parts[k]()).join('\n')}\n(read ${when(Date.parse(s.taken))})`;
}

function specsSummary() {
  const s = specs;
  if (!s) return null;
  const c = s.cpu[0];
  const sticks = s.memory.sticks;
  const ram = sticks.length ? `${Math.round(s.memory.total_gb)} GB ${sticks[0].type ?? ''}-${sticks[0].speed_mts} (${sticks.length}×${sticks[0].size_gb} GB)` : `${s.memory.total_gb} GB`;
  const drives = s.drives.map((d) => `${d.model} ${d.size_gb >= 1000 ? `${(d.size_gb / 1024).toFixed(0)} TB` : `${Math.round(d.size_gb)} GB`}${d.letters.length ? ` (${d.letters.join(' ')})` : ''}`).join(', ');
  const net = s.network.filter((n) => n.status === 'Up').map((n) => `${n.name} ${n.card} at ${n.speed}`).join(', ');
  return `${s.computer.name}: ${s.motherboard.maker} ${s.motherboard.model}; ${c.name} (${c.cores} cores/${c.threads} threads); ${ram}; ${s.gpu.map((g) => `${g.name}${g.vram_gb > 1 ? ` ${Math.round(g.vram_gb)} GB` : ''}`).join(' + ')}; drives ${drives}; network ${net}; monitor ${s.monitors.map((m) => m.name).join(', ')}; ${s.computer.windows}.`;
}

function nowLine() {
  if (!latest.size) return null;
  const get = (re) => pick(re)?.v;
  const gpu = mainGpu();
  const g = (name) => (gpu ? latest.get(`GpuAmd|${gpu}|${name}`) ?? get(new RegExp(`^Gpu[^|]*\\|${gpu.replace(/[()]/g, '\\$&')}\\|${name.replace('|', '\\|')}$`)) : null);
  const ramUsed = get(/^Memory\|Total Memory\|Data\|Memory Used$/), ramFree = get(/^Memory\|Total Memory\|Data\|Memory Available$/);
  const bits = [
    `processor ${fmt('Load', get(/^Cpu\|[^|]*\|Load\|CPU Total$/))}${get(/^Cpu\|[^|]*\|Temperature\|Core \(Tctl\/Tdie\)$/) ? ` at ${fmt('Temperature', get(/^Cpu\|[^|]*\|Temperature\|Core \(Tctl\/Tdie\)$/))}` : ''}`,
    ramUsed != null ? `memory ${ramUsed.toFixed(1)} of ${(ramUsed + ramFree).toFixed(0)} GB` : null,
    gpu ? `${shortHw(gpu)} ${fmt('Load', g('Load|GPU Core'))} at ${fmt('Temperature', g('Temperature|GPU Core'))} (hot spot ${fmt('Temperature', g('Temperature|GPU Hot Spot'))}), VRAM ${fmt('SmallData', g('SmallData|GPU Memory Used'))} of ${fmt('SmallData', g('SmallData|GPU Memory Total'))}, ${fmt('Power', g('Power|GPU Package'))}` : null,
    `internet ping ${fmt('Latency', get(/^Ping\|Internet\|/))}`,
  ].filter(Boolean);
  return `${bits.join(' · ')} (${Math.round((Date.now() - latestAt) / 1000)} s ago)`;
}

function securitySummary() {
  const s = security;
  if (!s) return null;
  const fw = s.firewall?.every((p) => p.on) ? 'firewall on for every profile' : `firewall OFF for ${s.firewall?.filter((p) => !p.on).map((p) => p.profile).join(', ')}`;
  const d = s.defender;
  const def = d ? (d.antivirus && d.real_time ? `Defender on (definitions ${d.signatures_age_days} days old)` : 'Defender NOT fully on') : 'Defender unknown';
  const devs = s.lan?.devices?.length ?? 0;
  const since = Date.now() - 24 * 36e5;
  const recent = db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'security' AND level != 'info' AND t > ?").get(since).n;
  return `${fw}, ${def}, ${(s.threats ?? []).length} threats on record, ${devs} devices on the home network, ${s.tailscale ? `Tailscale ${s.tailscale.peers.filter((p) => p.online).length} of ${s.tailscale.peers.length} peers online` : 'no Tailscale'}, ${recent} security changes in the last 24 hours (looked ${when(Date.parse(s.taken))})`;
}

// What Jarvis is told every turn.
// The same block in two parts (2026-12-20, for the prompt cache: brain.js): what stays the same turn after turn (what
// the tools have, the PC's specs, the admin note) goes in the system prompt; the live readings and security go just
// before what was said.
export function promptStatic() {
  const lines = promptBlock().split('\n');
  return lines.filter((l) => !/^(?:Right now|Security): /.test(l)).join('\n');
}
export function promptLive() {
  return promptBlock().split('\n').filter((l) => /^(?:Right now|Security): /.test(l)).join('\n');
}
export function promptBlock() {
  const lines = ['This PC and the home network are yours to watch. The machine tool has its full specs, every live reading from every component (temperatures, hot spot, clocks, power, fans, loads, memory, drives, network speeds, pings), the history of all of them (taken every 5 seconds and kept for good) with analytics and reports over any time, what each program is using, the drives, the alert rules and the dashboard. The network tool has the home network: adapters, internet speed test, every device on the network (named by the owner or not), live connections by program, listening ports, and the full security audit (firewall, Defender and threats, startup programs, services, scheduled tasks, accounts, remote access, shares, updates, Tailscale) with what changed. Answer questions about the PC or the network from these, never from guesses; in a call, say the numbers plainly.'];
  const sum = specsSummary();
  if (sum) lines.push(`This PC: ${sum}`);
  const now = nowLine();
  if (now) lines.push(`Right now: ${now}.`);
  const sec = securitySummary();
  if (sec) lines.push(`Security: ${sec}.`);
  if (sensorAdmin === false) lines.push(NAME + ' runs as a normal user, so the processor\'s temperatures, clocks and power, the motherboard\'s fans and voltages, the drives\' temperatures and wear, and failed sign-ins can\'t be read; everything else can. Running as administrator opens them up.');
  return lines.join('\n');
}

// ---- Tools ---------------------------------------------------------------------------------------------------------

function groupedNow(keys) {
  const byHw = new Map();
  for (const key of keys) {
    const info = infoOfKey(key);
    const h = `${info.hw_type}|${info.hw}`;
    if (!byHw.has(h)) byHw.set(h, []);
    byHw.get(h).push(`${info.name}${TYPE_WORD[info.type] && !info.name.toLowerCase().includes(TYPE_WORD[info.type]) ? ` ${TYPE_WORD[info.type]}` : ''} ${fmt(info.type, latest.get(key))}`);
  }
  return [...byHw].map(([h, items]) => `${h.split('|')[1]} (${h.split('|')[0]}): ${items.join(' · ')}`).join('\n');
}

const SENSOR_TYPES = new Set(['Temperature', 'Fan', 'Power', 'Clock', 'Voltage', 'Control', 'Current', 'Flow', 'Level', 'Energy']);

export async function machineTool(a = {}) {
  const action = a.action ?? 'now';
  if (action === 'specs') {
    if (a.refresh || !specs) await readSpecs();
    return specsText(a.section);
  }
  if (action === 'now' || action === 'sensors') {
    if (!latest.size) return 'No readings yet: the sensor sampler is still starting (it takes about ten seconds after ' + NAME + ' starts).';
    let keys = a.find ? keysFor(a.find) : [...latest.keys()];
    if (action === 'sensors') keys = keys.filter((k) => SENSOR_TYPES.has(k.split('|')[2]));
    if (!keys.length) return `No live reading matches "${a.find}". Try words like gpu, temperature, hot spot, fan, power, cpu, memory, disk, download, ping.`;
    return `${groupedNow(keys)}\n(taken ${Math.round((Date.now() - latestAt) / 1000)} s ago${sensorAdmin === false ? '; processor temperatures, clocks and power, motherboard fans and voltages and drive temperatures need ' + NAME + ' running as administrator' : ''})`;
  }
  if (action === 'history') {
    const keys = keysFor(a.find ?? '', { live: false });
    if (!a.find || !keys.length) return `Say which reading (find), e.g. "gpu hot spot", "cpu total", "vram", "internet ping", "ethernet download". ${a.find ? `Nothing matches "${a.find}".` : ''}`;
    const range = rangeOf(a);
    const out = keys.slice(0, 14).map((k) => statsLine(statsOf(k, ...range))).filter(Boolean);
    return out.length ? `${when(range[0])} to ${when(range[1])}:\n${out.join('\n')}${keys.length > 14 ? `\n(${keys.length - 14} more readings match; narrow find)` : ''}` : 'Nothing recorded for that time yet.';
  }
  if (action === 'report') return report(rangeOf(a));
  if (action === 'top') {
    const t = await runPs('top.ps1', ['-N', String(Math.min(Math.max(Number(a.n) || 10, 3), 30))], 60);
    const row = (r) => `${r.program} (pid ${r.pid}): processor ${r.cpu}%, memory ${r.memory_mb} MB${r.disk_kbs ? `, disk ${bytesRate(r.disk_kbs * 1024)}` : ''}${r.gpu || r.vram_mb ? `, graphics ${r.gpu}% with ${r.vram_mb} MB of VRAM` : ''}`;
    return [`By processor (of all ${t.cores} threads):`, ...t.by_cpu.map(row), '\nBy memory:', ...t.by_memory.map(row), '\nBy disk:', ...(t.by_disk.length ? t.by_disk.map(row) : ['nothing reading or writing']), '\nBy graphics card:', ...t.by_gpu.map(row)].join('\n');
  }
  if (action === 'drives') {
    if (!specs) await readSpecs();
    const live = keysFor('disk').concat(keysFor('storage'), [...latest.keys()].filter((k) => k.startsWith('Volume|')));
    return `${specsText('drives')}\nLive: ${groupedNow([...new Set(live)]) || 'no readings yet'}`;
  }
  if (action === 'alerts') {
    const rules = settings.alerts.map((r) => `${r.id}${r.enabled === false ? ' (off)' : ''}: ${r.say} ${r.equals === -1 ? 'not answering' : r.above != null ? `above ${r.above}` : `below ${r.below}`} for ${r.for_s} s`).join('\n');
    const active = [...fired].filter(([, f]) => f.active).map(([id, f]) => `${id.split('|')[0]} on ${labelOf(infoOfKey(id.split('|').slice(1).join('|')))} since ${when(f.at)}`);
    const recent = db.prepare("SELECT t, kind, text FROM events WHERE kind IN ('alert', 'clear') AND t > ? ORDER BY t DESC LIMIT 20").all(Date.now() - (Number(a.hours) || 168) * 36e5);
    return `Alert rules (config/monitor.json; a reminder is sent at most every ${settings.cooldown_min} minutes):\n${rules}\n\nGoing now: ${active.join('; ') || 'nothing'}\n\nRecent:\n${recent.map((e) => `${when(e.t)} ${e.text}`).join('\n') || 'none'}`;
  }
  if (action === 'set_alert') {
    const r = settings.alerts.find((x) => x.id === a.rule) ?? settings.alerts.find((x) => a.rule && x.say.includes(String(a.rule).toLowerCase()));
    if (!r) {
      if (!a.find || (a.above == null && a.below == null)) return `No rule "${a.rule}". Rules: ${settings.alerts.map((x) => x.id).join(', ')}. For a new one give rule (a short id), find (which reading) and above or below.`;
      const keys = keysFor(a.find, { live: false });
      if (!keys.length) return `No reading matches "${a.find}".`;
      const nr = { id: String(a.rule || a.find).toLowerCase().replace(/[^a-z0-9]+/g, '-'), say: a.say || String(a.find), match: `^${keys[0].replace(/[|()[\].*+?^$\\]/g, '\\$&')}$`, for_s: Number(a.for_s) || 30 };
      if (a.above != null) nr.above = Number(a.above); else nr.below = Number(a.below);
      settings.alerts.push(nr);
      saveSettings(settings);
      return `New alert rule ${nr.id}: ${labelOf(infoOfKey(keys[0]))} ${nr.above != null ? `above ${nr.above}` : `below ${nr.below}`} for ${nr.for_s} s.`;
    }
    if (a.above != null) { r.above = Number(a.above); delete r.below; }
    if (a.below != null) { r.below = Number(a.below); delete r.above; }
    if (a.for_s != null) r.for_s = Number(a.for_s);
    if (a.enabled != null) r.enabled = Boolean(a.enabled);
    saveSettings(settings);
    return `Alert ${r.id} is now: ${r.say} ${r.equals === -1 ? 'not answering' : r.above != null ? `above ${r.above}` : `below ${r.below}`} for ${r.for_s} s${r.enabled === false ? ' (off)' : ''}.`;
  }
  if (action === 'events') {
    const [from, to] = rangeOf({ hours: a.hours ?? 168, from: a.from, to: a.to });
    const rows = db.prepare('SELECT t, kind, level, text FROM events WHERE t BETWEEN ? AND ? ORDER BY t DESC LIMIT 60').all(from, to).filter((e) => !a.find || e.text.toLowerCase().includes(String(a.find).toLowerCase()));
    return rows.map((e) => `${when(e.t)} [${e.kind}, ${e.level}] ${e.text}`).join('\n') || 'Nothing in that time.';
  }
  if (action === 'metrics') {
    const groups = new Map();
    for (const info of keyInfo.values()) { const h = `${info.hw} (${info.hw_type})`; if (!groups.has(h)) groups.set(h, new Set()); groups.get(h).add(`${info.name} [${info.type}]`); }
    return [...groups].map(([h, s]) => `${h}: ${[...s].join(', ')}`).join('\n');
  }
  if (action === 'dashboard') {
    const url = `http://127.0.0.1:${settings.dashboard_port}/`;
    if (a.open !== false) execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, () => {});
    return `The dashboard is ${a.open === false ? 'at' : 'open on the PC at'} ${url} (live readings every 5 seconds, charts over any time, security and alerts).`;
  }
  return 'Error: action is specs, now, sensors, history, report, top, drives, alerts, set_alert, events, metrics or dashboard.';
}

export async function networkTool(a = {}) {
  const action = a.action ?? 'status';
  if (['devices', 'scan', 'connections', 'ports', 'security'].includes(action) && (a.fresh || action === 'scan' || !security || Date.now() - Date.parse(security.taken) > 15 * 60_000 || action === 'connections')) {
    await securityPass({ sweep: action === 'scan' });
  }
  const s = security;
  if (action === 'status') {
    if (!specs) await readSpecs();
    const nets = (specs.network ?? []).map((n) => {
      const dl = latest.get(`Network|${n.name}|Throughput|Download Speed`), ul = latest.get(`Network|${n.name}|Throughput|Upload Speed`);
      return `${n.name} (${n.card}): ${n.status}${n.status === 'Up' ? ` at ${n.speed}` : ''}${n.ipv4.length ? `, ${n.ipv4.join(' ')}` : ''}${dl != null ? `, now ↓ ${bytesRate(dl)} ↑ ${bytesRate(ul ?? 0)}` : ''}`;
    });
    let pub = null;
    try { pub = (await (await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(5000) })).text()).trim(); } catch { /* offline */ }
    const ts = s?.tailscale;
    return [
      ...nets,
      `Router ${specs.gateway} (ping ${fmt('Latency', pick(/^Ping\|Router\|/)?.v)}), internet ping ${fmt('Latency', pick(/^Ping\|Internet\|/)?.v)}, public address ${pub ?? 'unknown'}.`,
      `DNS: ${specs.dns.join('; ')}.`,
      ts ? `Tailscale ${ts.state}: this PC ${ts.me.name} ${ts.me.ip}; ${ts.peers.map((p) => `${p.name} (${p.os}, ${p.ip}) ${p.online ? 'online' : `offline, last seen ${when(Date.parse(p.last_seen))}`}`).join('; ')}.` : 'Tailscale: not found.',
      `Last speed test: ${lastSpeed() ?? 'none yet (speedtest runs one)'}.`,
    ].join('\n');
  }
  if (action === 'devices' || action === 'scan') {
    const online = new Set((s?.lan?.devices ?? []).map((d) => d.mac.toUpperCase()));
    const rows = Object.values(devices).sort((x, y) => (online.has(y.mac) - online.has(x.mac)) || x.ips[0].localeCompare(y.ips[0], undefined, { numeric: true }));
    return `${s?.lan ? `Home network ${s.lan.this_pc} on ${s.lan.adapter}, router ${s.lan.router}.` : ''} ${online.size} devices online now${s?.lan?.swept ? ' (every address was pinged)' : ''}, ${rows.length} ever seen:\n${rows.map((d) => `${online.has(d.mac) ? 'online ' : 'offline'} ${d.ips[0]}  ${d.label ? `"${d.label}" ` : ''}${d.names[0] ?? '(no name)'}  ${d.mac}${d.private_mac ? ' (private address)' : ''}  first seen ${when(d.first_seen)}, last ${when(d.last_seen)}`).join('\n')}`;
  }
  if (action === 'name_device') {
    const f = String(a.find ?? '').toLowerCase();
    const d = Object.values(devices).find((x) => x.mac.toLowerCase() === f || x.ips.includes(a.find) || x.names.some((n) => n.toLowerCase().includes(f)) || x.label.toLowerCase() === f);
    if (!f || !d) return `No device matches "${a.find}". Give its address, MAC or name (devices lists them).`;
    d.label = String(a.name ?? '').trim();
    saveJson(DEVICES_FILE, devices);
    return `${d.ips[0]} (${d.mac}) is now "${d.label}".`;
  }
  if (action === 'connections') {
    const rows = (s.connections ?? []).filter((c) => !a.find || c.program.toLowerCase().includes(String(a.find).toLowerCase()));
    return `${s.connection_count} open connections to other machines, by program:\n${rows.map((c) => `${c.program} (pid ${c.pid}): ${c.count} → ${c.remotes.join(', ')}${c.path ? `  [${c.path}]` : ''}`).join('\n')}`;
  }
  if (action === 'ports') {
    const by = (open) => (s.listening ?? []).filter((l) => l.open_to === open || (open === 'specific' && l.open_to.startsWith('only'))).map((l) => `${l.proto} ${l.port} ${l.program}${open === 'specific' ? ` (${l.address})` : ''}`).join(', ');
    return `Listening, open to every network (the firewall still blocks what it wasn't told to let in): ${by('all networks') || 'none'}\nOnly on one address: ${by('specific') || 'none'}\nThis PC only: ${by('this PC only') || 'none'}`;
  }
  if (action === 'security') {
    const d = s.defender ?? {};
    const findings = [];
    if (!s.firewall?.every((p) => p.on)) findings.push('the firewall is off for a profile');
    if (!d.real_time) findings.push('Defender real-time protection is off');
    if ((d.signatures_age_days ?? 0) > 3) findings.push(`Defender definitions are ${d.signatures_age_days} days old`);
    if (s.remote?.remote_desktop) findings.push('Remote Desktop is on');
    if (s.remote?.smb1) findings.push('SMB1 is on');
    if (s.remote?.uac === false) findings.push('User Account Control is off');
    if ((s.updates?.days_since ?? 0) > 45) findings.push(`no Windows update installed for ${s.updates.days_since} days`);
    if (s.updates?.reboot_pending) findings.push('a restart is waiting to finish updates');
    for (const dr of s.drives ?? []) if (dr.health !== 'Healthy') findings.push(`drive ${dr.model} health ${dr.health}`);
    return [
      `Security audit (${when(Date.parse(s.taken))}${s.admin ? '' : ', as a normal user'}): ${findings.length ? `needs a look: ${findings.join('; ')}` : 'nothing needs attention'}.`,
      `Firewall: ${s.firewall.map((p) => `${p.profile} ${p.on ? 'on' : 'OFF'} (incoming ${p.inbound})`).join(', ')}; network ${s.network_profile.join(', ')}.`,
      `Defender: antivirus ${d.antivirus ? 'on' : 'OFF'}, real-time ${d.real_time ? 'on' : 'OFF'}, tamper protection ${d.tamper_protection ? 'on' : 'off'}, network inspection ${d.network_inspection ? 'on' : 'off'}, definitions ${d.signatures} (${d.signatures_age_days} days old), last quick scan ${d.last_quick_scan ? when(Date.parse(d.last_quick_scan)) : 'never'}, last full scan ${d.last_full_scan ? when(Date.parse(d.last_full_scan)) : 'never'}.`,
      `Threats found: ${(s.threats ?? []).length ? s.threats.map((t) => `${when(Date.parse(t.when))} ${t.threat}`).join('; ') : 'none on record'}.`,
      `Administrators: ${s.admins.join(', ')}. Accounts: ${s.users.map((u) => `${u.name}${u.enabled ? '' : ' (off)'}`).join(', ')}.`,
      `Remote access: Remote Desktop ${s.remote.remote_desktop ? 'ON' : 'off'}, Remote Assistance ${s.remote.remote_assistance ? 'on' : 'off'}, SSH server ${s.remote.ssh_server_running ? 'running' : 'off'}, WinRM ${s.remote.winrm_running ? 'running' : 'off'}, SMB1 ${s.remote.smb1 ? 'ON' : 'off'}, UAC ${s.remote.uac ? 'on' : 'OFF'}. Shared folders: ${s.shares.map((x) => `${x.name} (${x.path})`).join(', ') || 'none'}.`,
      `Updates: last ${s.updates.last_installed ?? 'unknown'} (${s.updates.days_since} days ago)${s.updates.reboot_pending ? ', restart pending' : ''}.`,
      `Failed sign-ins: ${s.failed_sign_ins ? `${s.failed_sign_ins.last_24h} in 24 hours${s.failed_sign_ins.by_account.length ? ` (${s.failed_sign_ins.by_account.join(', ')})` : ''}` : 'needs ' + NAME + ' running as administrator to read'}.`,
      `Starts with Windows: ${s.startup.length} startup programs (${s.startup.map((x) => x.name).join(', ')}); ${s.services.length} non-Windows services (${s.services.map((x) => x.shown_as).join(', ')}); ${s.tasks.length} scheduled tasks (${[...new Set(s.tasks.map((x) => x.name.replace(/\\?S-1-5-21-[\d-]+\\?/g, '\\').replace(/-?\{[0-9a-f-]+\}/gi, '').replace(/-WW_\d+_[A-Z-]+-[^\\]*$/, '').replace(/^\\/, '')))].join(', ')}).`,
      `Listening to every network: ${[...new Set(s.listening.filter((l) => l.open_to === 'all networks').map((l) => l.program))].join(', ')}.`,
      `Home network: ${s.lan?.devices?.length ?? 0} devices online. Tailscale: ${s.tailscale ? `${s.tailscale.peers.length} peers` : 'none'}.`,
    ].join('\n');
  }
  if (action === 'changes') {
    const [from, to] = rangeOf({ hours: a.hours ?? 168, from: a.from, to: a.to });
    const rows = db.prepare("SELECT t, level, text FROM events WHERE kind = 'security' AND t BETWEEN ? AND ? ORDER BY t DESC LIMIT 60").all(from, to);
    return rows.map((e) => `${when(e.t)} [${e.level}] ${e.text}`).join('\n') || 'No security changes in that time.';
  }
  if (action === 'speedtest') return speedtest();
  return 'Error: action is status, devices, scan, name_device, connections, ports, security, changes or speedtest.';
}

// ---- Speed test (Cloudflare's speed test servers) ------------------------------------------------------------------

function lastSpeed() {
  const e = db.prepare("SELECT t, data FROM events WHERE kind = 'speedtest' ORDER BY t DESC LIMIT 1").get();
  if (!e) return null;
  const d = JSON.parse(e.data);
  return `${when(e.t)}: ↓ ${d.down_mbps} Mbps, ↑ ${d.up_mbps} Mbps, ${d.ping_ms} ms`;
}
async function speedtest() {
  const base = 'https://speed.cloudflare.com';
  const pings = [];
  for (let i = 0; i < 8; i++) { const t0 = performance.now(); await fetch(`${base}/__down?bytes=0`, { cache: 'no-store', signal: AbortSignal.timeout(5000) }).then((r) => r.arrayBuffer()); pings.push(performance.now() - t0); }
  pings.sort((x, y) => x - y);
  const ping = pings[Math.floor(pings.length / 2)];
  const jitter = pings.slice(1).reduce((s, p, i) => s + Math.abs(p - pings[i]), 0) / (pings.length - 1);
  let got = 0;
  const t0 = performance.now();
  for (const size of [25e6, 25e6, 50e6]) {
    const r = await fetch(`${base}/__down?bytes=${size}`, { cache: 'no-store', signal: AbortSignal.timeout(60_000) });
    for await (const chunk of r.body) got += chunk.length;
  }
  const down = (got * 8) / ((performance.now() - t0) / 1000) / 1e6;
  const body = Buffer.alloc(10e6, 7);
  let sent = 0;
  const t1 = performance.now();
  for (let i = 0; i < 3; i++) { await fetch(`${base}/__up`, { method: 'POST', body, signal: AbortSignal.timeout(60_000) }).then((r) => r.arrayBuffer()); sent += body.length; }
  const up = (sent * 8) / ((performance.now() - t1) / 1000) / 1e6;
  const d = { down_mbps: Math.round(down), up_mbps: Math.round(up), ping_ms: Math.round(ping), jitter_ms: Math.round(jitter), downloaded_mb: Math.round(got / 1e6), uploaded_mb: Math.round(sent / 1e6) };
  event('speedtest', 'info', `Speed test: ↓ ${d.down_mbps} Mbps, ↑ ${d.up_mbps} Mbps, ping ${d.ping_ms} ms`, d);
  const before = db.prepare("SELECT data FROM events WHERE kind = 'speedtest' ORDER BY t DESC LIMIT 10 OFFSET 1").all().map((r) => JSON.parse(r.data));
  const avg = before.length ? Math.round(before.reduce((s, x) => s + x.down_mbps, 0) / before.length) : null;
  return `Internet speed (Cloudflare): download ${d.down_mbps} Mbps, upload ${d.up_mbps} Mbps, ping ${d.ping_ms} ms (jitter ${d.jitter_ms} ms); ${d.downloaded_mb} MB down and ${d.uploaded_mb} MB up to measure.${avg != null ? ` The last ${before.length} tests averaged ${avg} Mbps down.` : ''}`;
}

// ---- Dashboard (this PC only) ----------------------------------------------------------------------------------------

// What the dashboard and Jarvis's window (gui-link.js) show: every live reading, a reading's history, and the rest.
export function nowData() {
  const items = [...latest].map(([key, v]) => { const i = infoOfKey(key); return { key, hw_type: i.hw_type, hw: i.hw, type: i.type, name: i.name, label: labelOf(i), v, text: fmt(i.type, v) }; });
  return { t: latestAt, admin: sensorAdmin, main_gpu: mainGpu(), items };
}
export function seriesData(keys, hoursIn) {
  const hours = Math.min(Math.max(Number(hoursIn) || 1, 0.1), 24 * 365);
  const out = {};
  for (const key of keys) {
    const { rows, step } = series(key, Date.now() - hours * 36e5);
    // At most ~600 points a line: buckets averaged.
    const every = Math.max(1, Math.ceil(rows.length / 600));
    const pts = [];
    for (let i = 0; i < rows.length; i += every) {
      const b = rows.slice(i, i + every).filter((r) => !(r.v === -1 && key.startsWith('Ping|')));
      if (b.length) pts.push([b[0].t, b.reduce((s, r) => s + r.v, 0) / b.length, Math.min(...b.map((r) => r.mn)), Math.max(...b.map((r) => r.mx))]);
    }
    const i = infoOfKey(key);
    const st = statsOf(key, Date.now() - hours * 36e5);
    out[key] = { label: labelOf(i), type: i.type, step, points: pts, stats: st && st.avg != null ? { now: fmt(i.type, st.now), avg: fmt(i.type, st.avg), min: fmt(i.type, st.min), max: fmt(i.type, st.max), p95: fmt(i.type, st.p95), loss: st.lost ? +st.loss.toFixed(1) : 0 } : null };
  }
  return out;
}
export function infoData() {
  const ev = db.prepare('SELECT t, kind, level, text FROM events ORDER BY t DESC LIMIT 80').all();
  const active = [...fired].filter(([, f]) => f.active).map(([id, f]) => ({ rule: id.split('|')[0], reading: labelOf(infoOfKey(id.split('|').slice(1).join('|'))), since: f.at }));
  return { specs, specsText: specs ? specsText() : null, summary: specsSummary(), security: securitySummary(), devices: Object.values(devices), lan: security?.lan ?? null, alerts: settings.alerts, active, events: ev, speed: lastSpeed(), admin: sensorAdmin };
}
// The last security look whole (firewall, Defender, listening programs, connections, startup, accounts...), for the window.
export const securityData = () => ({ security, devices: Object.values(devices), busy: Boolean(securityBusy) });
export const lookNow = (sweep = false) => securityPass({ sweep });

let server = null;
function startDashboard() {
  server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
    try {
      if (u.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(path.join(MON, 'dashboard.html'))); return; }
      if (u.pathname === '/api/now') return json(nowData());
      if (u.pathname === '/api/series') return json(seriesData(u.searchParams.getAll('k'), u.searchParams.get('hours')));
      if (u.pathname === '/api/info') return json(infoData());
      res.writeHead(404); res.end();
    } catch (err) { res.writeHead(500); res.end(err.message); }
  });
  server.on('error', (err) => log('error', { where: 'machine dashboard', message: err.message }));
  server.listen(settings.dashboard_port, '127.0.0.1');
}

// ---- Start -----------------------------------------------------------------------------------------------------------

let started = false;
export function start() {
  if (started) return;
  started = true;
  startSampler();
  startDashboard();
  const specsAge = specs ? Date.now() - Date.parse(specs.taken) : Infinity;
  if (specsAge > 12 * 36e5) readSpecs().catch((err) => log('error', { where: 'machine specs', message: err.message }));
  setInterval(() => readSpecs().catch((err) => log('error', { where: 'machine specs', message: err.message })), 24 * 36e5).unref();
  setTimeout(() => securityPass().catch((err) => log('error', { where: 'machine security', message: err.message })), 20_000).unref();
  setInterval(() => securityPass().catch((err) => log('error', { where: 'machine security', message: err.message })), (settings.security_every_min ?? 10) * 60_000).unref();
  setInterval(() => { try { prune(); } catch (err) { log('error', { where: 'machine prune', message: err.message }); } }, 36e5).unref();
  const stop = () => { stopping = true; try { sampler?.kill(); } catch { /* gone */ } };
  process.on('exit', stop);
}

export const _test = { take, checkAlerts, compare, statsOf, report, specsText, promptBlock, securityPass, readSpecs, series, keysFor, latest, settings: () => settings, startSampler, db, stopAll: () => { stopping = true; sampler?.kill(); server?.close(); } };
