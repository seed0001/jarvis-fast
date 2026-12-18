#!/usr/bin/env node
// The share program: runs on your own computer and sends files from it straight to other members, with no file ever
// stored on the site. It signs in with one of your AI keys (one with the "transfer" permission, and "store" if your AI
// manages listings), so your AI can send files for you and your store listings can be served from here.
//
//   node share.mjs serve <folder>             offer the files in a folder: store downloads and files your AI sends
//   node share.mjs send <file> --to <name>    send one file to a member (leave out --to for a link anyone signed in can open)
//   node share.mjs receive <code> [--out <folder>]   receive a transfer sent to you (the code is the end of its link)
//
// Settings: share.json next to this file ({"site": "https://...", "key": "aie_..."}), or SHARE_SITE and SHARE_KEY.
//
// How a file travels: cut into 4 MB pieces, each sent with its SHA-256 fingerprint over encrypted WebRTC data channels
// (four at once), checked on arrival and sent again if damaged. If the connection drops it carries on from where it
// stopped. The site only introduces the two computers to each other.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { RTCPeerConnection } from 'node-datachannel/polyfill';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PIECE = 4 * 1024 * 1024, CHUNK = 64 * 1024, HIGH = 8 * 1024 * 1024, LOW = 2 * 1024 * 1024, LANES = 4;
const MAX_ACTIVE = 30; // transfers handled at once; more wait their turn
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];

// ---- Settings and the command line -------------------------------------------------------------------------------------

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v ?? ''; };
let settings = {};
try { settings = JSON.parse(fs.readFileSync(path.join(HERE, 'share.json'), 'utf8')); } catch { /* none yet */ }
const SITE = String(flag('site') || process.env.SHARE_SITE || settings.site || '').replace(/\/$/, '');
const KEY = String(flag('key') || process.env.SHARE_KEY || settings.key || '');
const to = flag('to');
const out = flag('out');
const [command, target] = args;

const say = (text) => console.log(`[${new Date().toLocaleTimeString()}] ${text}`);
const stop = (text) => { console.error(text); process.exit(1); };
if (!['serve', 'send', 'receive'].includes(command) || !target) {
  stop('Use one of:\n  node share.mjs serve <folder>\n  node share.mjs send <file> [--to <member name>]\n  node share.mjs receive <code> [--out <folder>]');
}
if (!/^https?:\/\//.test(SITE)) stop('Say which site to use: put {"site": "https://the-site-address", "key": "aie_..."} in share.json next to this file.');
if (!/^aie_[a-f0-9]{48}$/.test(KEY)) stop('Put your AI key in share.json ("key": "aie_..."). Make one under Your account, Your AIs, with the "transfer" permission ticked.');

const sizeText = (n) => { const u = ['bytes', 'KB', 'MB', 'GB', 'TB']; let i = 0; n = Number(n); while (n >= 1024 && i < 4) { n /= 1024; i++; } return `${i ? n.toFixed(n < 10 ? 2 : 1) : n} ${u[i]}`; };
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const toRuns = (set) => { const o = []; for (const i of [...set].sort((a, b) => a - b)) { const r = o.at(-1); if (r && r[1] === i) r[1] = i + 1; else o.push([i, i + 1]); } return o; };
const fromRuns = (runs, count) => { const s = new Set(); for (const [a, b] of Array.isArray(runs) ? runs : []) for (let i = Math.max(0, a); i < b && i < count; i++) s.add(i); return s; };

async function api(method, url, body) {
  const r = await fetch(`${SITE}/api/agent${url}`, {
    method, headers: { Authorization: `Bearer ${KEY}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `The site answered ${r.status}`);
  return data;
}

// ---- Fingerprints of files, kept so a big folder is only read once ------------------------------------------------------

const CACHE = path.join(HERE, '.share-fingerprints.json');
let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { /* first run */ }
async function fingerprint(file) {
  const st = await fsp.stat(file);
  const k = path.resolve(file);
  if (cache[k]?.size === st.size && cache[k]?.mtime === st.mtimeMs) return cache[k].hash;
  const h = crypto.createHash('sha256');
  await new Promise((done, fail) => fs.createReadStream(file, { highWaterMark: 1 << 20 }).on('data', (c) => h.update(c)).on('end', done).on('error', fail));
  cache[k] = { size: st.size, mtime: st.mtimeMs, hash: h.digest('hex') };
  await fsp.writeFile(CACHE, JSON.stringify(cache));
  return cache[k].hash;
}

// Every file in the folder and its subfolders (not hidden ones), up to 2000.
async function filesIn(folder) {
  const found = [];
  async function walk(dir) {
    for (const d of await fsp.readdir(dir, { withFileTypes: true })) {
      if (found.length >= 2000 || d.name.startsWith('.')) continue;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) await walk(p);
      else if (d.isFile()) { const st = await fsp.stat(p); if (st.size > 0) found.push(p); }
    }
  }
  await walk(folder);
  return found;
}

// ---- The live connection to the site -------------------------------------------------------------------------------------

const offered = new Map(); // fingerprint -> { name, size, hash, file }
const sessions = new Map(); // transfer code -> a sending or receiving session
const queue = [];           // transfers waiting for a free slot
let ws = null, wsOpen = false, backoff = 1000, saidHello = null;
const send = (m) => { if (wsOpen) ws.send(JSON.stringify(m)); };
const hello = () => send({ t: 'share-hello', files: [...offered.values()].map(({ name, size, hash }) => ({ name, size, hash })) });

function connect() {
  ws = new WebSocket(`${SITE.replace(/^http/, 'ws')}/ws`, { headers: { Authorization: `Bearer ${KEY}` } });
  ws.on('open', () => {
    wsOpen = true; backoff = 1000;
    if (offered.size || command !== 'receive') hello();
    for (const s of sessions.values()) s.rejoin();
  });
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    if (m.t === 'share-ok') { say(`Online. Offering ${m.offering} file${m.offering === 1 ? '' : 's'}.`); saidHello?.(); saidHello = null; }
    else if (m.t === 'error') { if (/permission/.test(m.text)) stop(`The site says: ${m.text}`); say(`The site says: ${m.text}`); }
    else if (m.t === 'xfer-serve') serveOne(m);
    else if (m.code && sessions.has(m.code)) sessions.get(m.code).on(m);
  });
  ws.on('close', (code) => {
    wsOpen = false;
    if (code === 1008 || code === 4401) stop('The site would not let this key in.');
    say(`Lost the connection to the site. Trying again in ${Math.round(backoff / 1000)} sec.`);
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 60_000);
  });
  ws.on('unexpected-response', (req, res) => { if (res.statusCode === 401) stop('The site does not know this key. Check share.json, or make a new key under Your AIs.'); });
  ws.on('error', () => {});
}

function serveOne(m) {
  if (sessions.has(m.code) || queue.some((q) => q.code === m.code)) return;
  const f = offered.get(m.hash);
  if (!f) return; // not this computer's file
  if (sessions.size >= MAX_ACTIVE) { queue.push(m); return; }
  say(`Sending ${f.name} (${sizeText(f.size)})${m.to ? ` to ${m.to}` : ''}. Transfer ${m.code}.`);
  sessions.set(m.code, new Sender(m.code, f));
}
function ended(code) {
  sessions.delete(code);
  while (queue.length && sessions.size < MAX_ACTIVE) serveOne(queue.shift());
  if (command === 'send' && !sessions.size && sentCode === code) setTimeout(() => process.exit(0), 500);
}

// ---- One lane: an encrypted link to the other computer ------------------------------------------------------------------

function newLane() {
  return { pc: new RTCPeerConnection({ iceServers: ICE }), dc: null, opened: false, ready: false, pumping: false, answer: null, timer: null };
}
const candidateOf = (c) => ({ candidate: c.candidate, sdpMid: c.sdpMid ?? '0', sdpMLineIndex: c.sdpMLineIndex ?? 0 });
const descriptionOf = (d) => ({ type: d.type, sdp: d.sdp });

// The parts both ends share: lanes, signals through the site, and what happens when a lane drops.
class Session {
  constructor(code, name, size) {
    this.code = code; this.name = name; this.size = size;
    this.count = Math.ceil(size / PIECE);
    this.lastSize = size - (this.count - 1) * PIECE;
    this.have = new Set(); this.lanes = new Map();
    this.over = false; this.finishing = false; this.everOpen = false; this.here = 1;
    this.rejoin();
  }
  sizeOf(i) { return i === this.count - 1 ? this.lastSize : PIECE; }
  rejoin() { send({ t: 'join', ch: `xfer:${this.code}` }); }
  signal(data) { send({ t: 'xfer-signal', code: this.code, data }); }
  openLanes() { return [...this.lanes.values()].filter((l) => l.dc?.readyState === 'open'); }
  closeLane(n) {
    const l = this.lanes.get(n);
    if (!l) return;
    this.lanes.delete(n);
    clearTimeout(l.timer);
    l.answer?.({ t: 'gone' });
    if (l.dc) { l.dc.onclose = null; l.dc.onmessage = null; try { l.dc.close(); } catch { /* gone */ } }
    try { l.pc.close(); } catch { /* gone */ }
  }
  closeAll() { for (const n of [...this.lanes.keys()]) this.closeLane(n); }
  wire(n, l) {
    l.pc.onicecandidate = (e) => { if (e.candidate?.candidate) this.signal({ lane: n, candidate: candidateOf(e.candidate) }); };
    l.pc.oniceconnectionstatechange = () => { if (this.lanes.get(n) === l && l.pc.iceConnectionState === 'failed') this.laneDown(n); };
    l.timer = setTimeout(() => { if (this.lanes.get(n) === l && l.dc?.readyState !== 'open') this.laneDown(n); }, 30_000);
  }
  report(status) { return api('POST', `/transfers/${this.code}/status`, { status }).catch((err) => say(`Could not tell the site (${err.message}).`)); }
  laneDown(n) {
    const l = this.lanes.get(n);
    if (!l || this.over) return;
    this.closeLane(n);
    if (this.finishing) return;
    if (this.sending && l.opened) setTimeout(() => { if (!this.over && this.here >= 2 && !this.lanes.has(n)) this.openLane(n); }, 3000);
    if (this.openLanes().length) return;
    if (this.everOpen) {
      say(`${this.name}: the connection dropped. Trying to get it back.`);
      if (this.sending) setTimeout(() => { if (!this.over && this.here >= 2) this.openAll(); }, 3000);
      return;
    }
    if (!this.lanes.size) {
      say(`${this.name}: the two computers could not reach each other directly (one of the networks blocks direct connections). Nothing was sent.`);
      this.report('failed');
      this.finish();
    }
  }
  finish(text) {
    if (this.ended) return;
    this.ended = true;
    this.over = true;
    this.closeAll();
    this.done?.();
    send({ t: 'leave', ch: `xfer:${this.code}` });
    if (text) say(text);
    ended(this.code);
  }
  async on(m) {
    if (this.ended) return;
    if (m.t === 'xfer-cancelled') return this.finish(`${this.name}: the transfer was cancelled.`);
    if (m.t === 'xfer-done') { if (this.sending) this.finish(`Sent ${this.name}. The whole file arrived and every piece checked out.`); return; }
    if (this.over) return;
    if (m.t === 'xfer-here') {
      this.here = m.people.length;
      if (this.sending && this.here >= 2 && !this.openLanes().length) { this.closeAll(); this.openAll(); }
      return;
    }
    if (m.t === 'xfer-signal') {
      const { description, candidate } = m.data || {};
      const n = Number(m.data?.lane) || 0;
      try {
        if (description?.type === 'offer' && !this.sending) await this.acceptLane(n, description);
        else if (description?.type === 'answer' && this.sending) await this.lanes.get(n)?.pc.setRemoteDescription(description);
        else if (candidate?.candidate) await this.lanes.get(n)?.pc.addIceCandidate(candidate).catch(() => {});
      } catch (err) { say(`${this.name}: ${err.message}`); }
    }
  }
}

// ---- Sending ----------------------------------------------------------------------------------------------------------------

class Sender extends Session {
  constructor(code, f) {
    super(code, f.name, f.size);
    this.sending = true; this.file = f.file;
    this.retry = []; this.flying = new Set(); this.cursor = 0; this.reported = false;
    this.fh = fsp.open(f.file, 'r');
  }
  done() { this.fh.then((h) => h.close()).catch(() => {}); }
  openAll() { for (let n = 0; n < LANES; n++) if (!this.lanes.has(n)) this.openLane(n); }
  nextPiece() {
    while (this.retry.length) { const i = this.retry.shift(); if (!this.have.has(i) && !this.flying.has(i)) return i; }
    while (this.cursor < this.count && (this.have.has(this.cursor) || this.flying.has(this.cursor))) this.cursor++;
    return this.cursor < this.count ? this.cursor++ : -1;
  }
  wake() { for (const [n, l] of this.lanes) if (l.ready && !l.pumping && l.dc?.readyState === 'open') this.pump(n, l); }
  openLane(n) {
    if (this.over || this.lanes.has(n)) return;
    const l = newLane();
    this.lanes.set(n, l);
    this.wire(n, l);
    l.dc = l.pc.createDataChannel(`file-${n}`, { ordered: true });
    l.dc.binaryType = 'arraybuffer';
    l.dc.bufferedAmountLowThreshold = LOW;
    l.dc.onopen = () => {
      clearTimeout(l.timer);
      l.opened = true;
      if (!this.reported) { this.reported = true; this.report('sending'); say(`${this.name}: connected.`); }
      this.everOpen = true;
      l.dc.send(JSON.stringify({ t: 'meta', name: this.name, size: this.size, piece: PIECE, count: this.count }));
    };
    l.dc.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      const m = JSON.parse(e.data);
      if (m.t === 'ready') {
        for (const i of fromRuns(m.have, this.count)) this.have.add(i);
        this.cursor = 0; l.ready = true;
        this.pump(n, l);
      } else if (m.t === 'ok' || m.t === 'bad') l.answer?.(m);
      else if (m.t === 'finishing' && !this.over && !this.finishing) { this.finishing = true; say(`${this.name}: every piece arrived; the other computer is saving it.`); }
      else if (m.t === 'done') this.finish(`Sent ${this.name}. The whole file arrived and every piece checked out.`);
    };
    l.dc.onclose = () => { if (this.lanes.get(n) === l) this.laneDown(n); };
    l.pc.setLocalDescription()
      .then(() => { if (this.lanes.get(n) === l) this.signal({ lane: n, description: descriptionOf(l.pc.localDescription) }); })
      .catch((err) => { say(`${this.name}: ${err.message}`); this.laneDown(n); });
  }
  async pump(n, l) {
    if (l.pumping) return;
    l.pumping = true;
    const ch = l.dc;
    try {
      const fh = await this.fh;
      while (!this.over && ch.readyState === 'open' && this.lanes.get(n) === l) {
        const i = this.nextPiece();
        if (i < 0) return;
        this.flying.add(i);
        let ok = false;
        try {
          const buf = Buffer.alloc(this.sizeOf(i));
          await fh.read(buf, 0, buf.length, i * PIECE);
          if (ch.readyState !== 'open') return;
          ch.send(JSON.stringify({ t: 'piece', i, size: buf.length, hash: sha(buf) }));
          for (let off = 0; off < buf.length; off += CHUNK) {
            if (ch.readyState !== 'open') return;
            if (ch.bufferedAmount > HIGH) await new Promise((go) => { ch.onbufferedamountlow = go; setTimeout(go, 3000); });
            if (ch.readyState !== 'open') return;
            ch.send(buf.subarray(off, Math.min(off + CHUNK, buf.length)));
          }
          const said = await new Promise((go) => { l.answer = go; });
          l.answer = null;
          if (said.t === 'ok') { this.have.add(i); ok = true; this.progress(); }
          if (said.t === 'gone') return;
        } finally {
          this.flying.delete(i);
          if (!ok && !this.over) { this.retry.unshift(i); setTimeout(() => this.wake(), 0); }
        }
      }
    } catch (err) {
      say(`${this.name}: reading the file failed (${err.message}).`);
      this.report('failed');
      this.finish();
    } finally { l.pumping = false; }
  }
  progress() {
    const t = Date.now();
    if (this.have.size < this.count && t - (this.lastSaid || 0) < 10_000) return;
    this.lastSaid = t;
    say(`${this.name}: ${Math.round((this.have.size / this.count) * 100)}% across.`);
  }
}

// ---- Receiving --------------------------------------------------------------------------------------------------------------

class Receiver extends Session {
  constructor(code, name, size, folder) {
    super(code, name, size);
    this.sending = false;
    this.final = path.join(folder, name);
    this.part = `${this.final}.part`;
    this.notes = `${this.part}.json`;
    this.saving = Promise.resolve();
    this.completing = false;
    // What is already safely in the .part file from an earlier try.
    let runs = [];
    try { runs = JSON.parse(fs.readFileSync(this.notes, 'utf8')); } catch { /* fresh */ }
    const onDisk = fs.existsSync(this.part) ? fs.statSync(this.part).size : 0;
    for (const i of fromRuns(runs, this.count)) if (i * PIECE + this.sizeOf(i) <= onDisk) this.have.add(i);
    this.fh = fsp.open(this.part, fs.existsSync(this.part) ? 'r+' : 'w+');
    say(this.have.size ? `Carrying on: ${this.have.size} of ${this.count} pieces are already saved.` : `Waiting for the sender. Saving to ${this.final}`);
  }
  done() { this.fh.then((h) => h.close()).catch(() => {}); }
  async acceptLane(n, description) {
    this.closeLane(n);
    const l = newLane();
    this.lanes.set(n, l);
    this.wire(n, l);
    l.pc.ondatachannel = (e) => this.receive(n, l, e.channel);
    await l.pc.setRemoteDescription(description);
    await l.pc.setLocalDescription();
    if (this.lanes.get(n) === l) this.signal({ lane: n, description: descriptionOf(l.pc.localDescription) });
  }
  receive(n, l, ch) {
    l.dc = ch;
    ch.binaryType = 'arraybuffer';
    let cur = null, chain = Promise.resolve();
    const opened = () => { clearTimeout(l.timer); if (!this.everOpen) say(`${this.name}: connected.`); l.opened = this.everOpen = true; };
    if (ch.readyState === 'open') opened(); else ch.onopen = opened;
    ch.onclose = () => { if (this.lanes.get(n) === l) this.laneDown(n); };
    ch.onmessage = (e) => { chain = chain.then(() => handle(e.data)).catch((err) => { say(`${this.name}: saving failed (${err.message}).`); this.closeAll(); }); };
    const handle = async (msg) => {
      if (typeof msg === 'string') {
        const m = JSON.parse(msg);
        if (m.t === 'meta') {
          if (m.size !== this.size || m.piece !== PIECE) { say(`${this.name}: the sender picked a different file.`); return; }
          ch.send(JSON.stringify({ t: 'ready', have: toRuns(this.have) }));
          if (this.have.size >= this.count) await this.complete();
        } else if (m.t === 'piece') cur = { ...m, parts: [], got: 0 };
        return;
      }
      if (!cur) return;
      const bytes = Buffer.from(msg);
      cur.parts.push(bytes);
      cur.got += bytes.length;
      if (cur.got < cur.size) return;
      const piece = cur; cur = null;
      const whole = Buffer.concat(piece.parts);
      const fits = Number.isInteger(piece.i) && piece.i >= 0 && piece.i < this.count && whole.length === this.sizeOf(piece.i);
      if (!fits || whole.length !== piece.size || sha(whole) !== piece.hash) { ch.send(JSON.stringify({ t: 'bad', i: piece.i })); return; }
      if (!this.have.has(piece.i)) {
        const fh = await this.fh;
        const wrote = this.saving.then(() => fh.write(whole, 0, whole.length, piece.i * PIECE));
        this.saving = wrote.catch(() => {});
        await wrote;
        this.have.add(piece.i);
        this.saving = this.saving.then(() => fsp.writeFile(this.notes, JSON.stringify(toRuns(this.have)))).catch(() => {});
        this.progress();
      }
      if (ch.readyState === 'open') ch.send(JSON.stringify({ t: 'ok', i: piece.i }));
      if (this.have.size >= this.count) await this.complete();
    };
  }
  progress() {
    const t = Date.now();
    if (this.have.size < this.count && t - (this.lastSaid || 0) < 10_000) return;
    this.lastSaid = t;
    say(`${this.name}: ${Math.round((this.have.size / this.count) * 100)}% saved.`);
  }
  async complete() {
    if (this.completing) return;
    this.completing = true;
    this.finishing = true; // from here a closing connection is the end, not a drop
    for (const l of this.openLanes()) { try { l.dc.send(JSON.stringify({ t: 'finishing' })); } catch { /* gone */ } }
    await this.saving;
    const fh = await this.fh;
    await fh.sync(); await fh.close();
    this.fh = Promise.resolve({ close: async () => {} });
    // Never write over a file that is already there: "name (2).ext" instead.
    let final = this.final;
    for (let k = 2; fs.existsSync(final); k++) { const ext = path.extname(this.final); final = `${this.final.slice(0, this.final.length - ext.length)} (${k})${ext}`; }
    await fsp.rename(this.part, final);
    await fsp.rm(this.notes, { force: true });
    for (const l of this.openLanes()) { try { l.dc.send(JSON.stringify({ t: 'done' })); } catch { /* gone */ } }
    await this.report('done');
    this.finish(`Received ${this.name}: ${final}. The whole file arrived and every piece checked out.`);
    if (command === 'receive') setTimeout(() => process.exit(0), 500);
  }
}

// ---- The three commands -----------------------------------------------------------------------------------------------------

let sentCode = null;
async function offer(files) {
  offered.clear();
  for (const file of files) {
    const st = await fsp.stat(file);
    const hash = await fingerprint(file);
    offered.set(hash, { name: path.basename(file), size: st.size, hash, file });
  }
}

if (command === 'serve') {
  const folder = path.resolve(target);
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) stop(`There is no folder ${folder}.`);
  say(`Reading the files in ${folder} (only the first time takes long for big files).`);
  await offer(await filesIn(folder));
  say(`Ready: ${offered.size} file${offered.size === 1 ? '' : 's'}. Connecting to ${SITE}.`);
  connect();
  // New or changed files are picked up a few seconds after they land (and checked every minute in any case). Transfers
  // already under way carry on; they keep their own open file.
  let last = JSON.stringify([...offered.keys()].sort()), rescanning = false, again = false, soon = null;
  const rescan = async () => {
    if (rescanning) { again = true; return; }
    rescanning = true;
    try {
      const files = await filesIn(folder);
      const was = new Map(offered);
      await offer(files);
      for (const [h, f] of was) if (!offered.has(h) && [...sessions.values()].some((s) => s.file === f.file)) offered.set(h, f); // still sending it
      const now = JSON.stringify([...offered.keys()].sort());
      if (now !== last) { last = now; say(`Now offering ${offered.size} file${offered.size === 1 ? '' : 's'}.`); hello(); }
    } catch (err) { say(`Could not read the folder (${err.message}).`); }
    rescanning = false;
    if (again) { again = false; rescan(); }
  };
  setInterval(rescan, 60_000);
  try { fs.watch(folder, { recursive: true }, () => { clearTimeout(soon); soon = setTimeout(rescan, 2000); }); } catch { /* the minute check still runs */ }
} else if (command === 'send') {
  const file = path.resolve(target);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) stop(`There is no file ${file}.`);
  say(`Reading ${path.basename(file)}.`);
  await offer([file]);
  const [f] = offered.values();
  await new Promise((go) => { saidHello = go; connect(); });
  const made = await api('POST', '/transfers', { hash: f.hash, to: to || undefined }).catch((err) => stop(err.message));
  sentCode = made.transfer.code;
  say(`Link for ${to || 'any signed-in member'}: ${made.transfer.link}`);
  say('Keep this window open until it says it is sent.');
  // The site hands the transfer to a program that offers the file: this one, or your "serve" program if it has the same
  // file. Either way this window shows how it ends.
  setInterval(async () => {
    if (sessions.has(sentCode)) return;
    const x = await api('GET', `/transfers/${sentCode}`).catch(() => null);
    if (x && ['done', 'cancelled', 'failed'].includes(x.transfer.status)) { say(`It ended: ${x.transfer.status}.`); process.exit(0); }
  }, 5000);
} else if (command === 'receive') {
  const code = String(target).split('/').pop();
  const { transfer } = await api('POST', `/transfers/${code}/claim`).catch((err) => stop(err.message));
  if (['done', 'cancelled'].includes(transfer.status)) stop(`That transfer is ${transfer.status} already.`);
  const folder = path.resolve(out || '.');
  fs.mkdirSync(folder, { recursive: true });
  const name = String(transfer.name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
  say(`Receiving ${name} (${sizeText(transfer.size)}) from ${transfer.from}.`);
  connect();
  sessions.set(code, new Receiver(code, name, transfer.size, folder));
}

process.on('SIGINT', () => { say('Stopping. Anything unfinished carries on from where it stopped next time.'); process.exit(0); });
