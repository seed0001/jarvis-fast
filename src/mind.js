import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, OWNER, NAME } from './config.js';
import { log } from './log.js';
import { complete } from './llm.js';
import * as intake from './intake.js';
import * as memory from './memory.js';
import * as db from './memory-db.js';
import { Pressure, CFG, WANTS, FEELINGS, ROOM, REACTIONS } from './pressure.js';
import * as caring from './caring/index.js';

// The assistant's mind: their pressure (pressure.js) wired into the bot (Travis, 2026-12-01: "implement the pressure system
// tied to temperature dynamics").
//   heard      every line they hear (Travis's turns, everyone in the call, Travis's lines without the name) goes to the
//              intake (intake.js, NVIDIA) in the background, in order, and into their pressure. Never in front of a reply.
//   heartbeat  every tick_seconds (15 s) the pressure moves on (fading, flows, silence, load) and a want may fire.
//   temperature  read fresh off the pressure for every round of every reply and every journal entry (temperature()):
//              high pressure (tension, unease, cognitive load) runs warm and creative, calm runs cool and reserved.
//   wants      journal wants (self_ponder, realization, curiosity) and the load-band journaling: they think in the
//              background, written in data/journal.jsonl. Spoken wants (asking, share, unease, nudge...): they only ever
//              answer Travis, so a spoken want doesn't make them talk; it goes on their mind and rides into their next
//              reply to Travis, where they bring it up only if it fits. Tone wants (irritation, the reactions) colour
//              how they feel.
//   what they say  each reply (and each report they speak up with) is the pressure's "spoke": picked up, ignored or
//              unanswered moves them.

const JOURNAL_FILE = path.join(DATA_DIR, 'journal.jsonl');
const RECENT = 12; // lines of the conversation a journal entry is written from

const emit = (e) => { if (!e.impulse) log('pressure', e); };
export const PRESS = new Pressure(DATA_DIR, NAME, emit);
// The caring engine (src/caring) moves the conviction feeling by how strongly a pushed-on position is held.
caring.bind({ strike: (ch, amount) => { PRESS.strike(ch, amount); PRESS.heat(); PRESS.save(); } });

// ---- Temperature ----
export const temperature = () => PRESS.reading().temperature;
export const reading = () => PRESS.reading();

// ---- Lines in, in order: what's heard (read by the intake first) and what the assistant said ----
const queue = [];
const ring = []; // [who, text]: the lines before, for the intake to read each one against
let pumping = false;
let intakeFails = 0;

export function heard(who, text, addressed = false) {
  text = String(text ?? '').trim();
  if (!text) return;
  const recent = ring.slice(-6);
  ring.push([who, text]); if (ring.length > 20) ring.shift();
  queue.push({ kind: 'heard', who, text, addressed, recent, at: Date.now() / 1000 });
  const max = CFG.intake_backlog ?? 40;
  if (queue.length > max) { const dropped = queue.splice(0, queue.length - max).filter((q) => q.kind === 'heard'); if (dropped.length) log('pressure', { message: `intake behind: ${dropped.length} line(s) not read` }); }
  pump();
}

// What the assistant said (a reply to Travis, or a report they spoke up with). onMind: what was on their mind for that reply.
export function said(text, to = OWNER, onMind = null) {
  text = String(text ?? '').trim();
  if (!text) return;
  ring.push([NAME, text]); if (ring.length > 20) ring.shift();
  queue.push({ kind: 'said', text, to, onMind, at: Date.now() / 1000 });
  pump();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length) {
      const item = queue.shift();
      try {
        if (item.kind === 'said') {
          PRESS.spoke(item.text, item.to, item.at);
          if (item.onMind && PRESS.s.on_mind?.at === item.onMind.at) {
            if (item.onMind.want === 'share') PRESS.shared();
            PRESS.s.on_mind = null;
            PRESS.save();
          }
          continue;
        }
        let sig = {};
        try { sig = await intake.read(NAME, item.who, item.text, item.recent); intakeFails = 0; }
        catch (err) {
          intakeFails++; if (intakeFails <= 3 || intakeFails % 20 === 0) log('error', { where: 'pressure intake', message: err.message, fails: intakeFails });
          // A throttle moment (NVIDIA bursts, Groq busy) must not zero what the line did to them: the readers are given a
          // moment to come back and asked again, twice, before the line is read as nothing. (Found 2026-12-22: a check's
          // line came back with an empty reading under a brief burst.)
          for (let retry = 0; retry < 2 && !Object.keys(sig).length; retry++) {
            await new Promise((r) => setTimeout(r, 5000 * (retry + 1)));
            try { sig = await intake.read(NAME, item.who, item.text, item.recent); intakeFails = 0; } catch {}
          }
        }
        PRESS.hear(item.who, item.text, sig, item.addressed, item.at);
      } catch (err) { log('error', { where: 'pressure line', message: err.message }); }
    }
  } finally { pumping = false; }
}

// Lines into the conversation (memory.js) come here too: the room's, and Travis's lines without the name.
memory.onRoom((who, text) => heard(who, text, false));

// ---- What goes into the reply: how they feel, what's on their mind, their last journal thought ----
export function head() {
  const t = Date.now() / 1000;
  const parts = [];
  const mood = PRESS.moodLine();
  if (mood) parts.push(mood);
  const m = PRESS.s.on_mind;
  const onMind = m && t - m.at < (CFG.on_mind_minutes ?? 15) * 60 ? m : null;
  if (onMind) parts.push(`On my mind: ${onMind.why}${onMind.journal ? ` (what I wrote: "${onMind.journal.slice(0, 400)}")` : ''}`);
  const last = journal(1)[0];
  if (last && t - last.t < 3600 && last.text) parts.push(`The last thing I wrote in my journal (${minutesAgo(last.t)}): "${last.text.slice(0, 500)}"`);
  if (!parts.length) return { text: '', onMind: null };
  return {
    text: `How you are inside right now (your pressure; it colours how you sound and is never announced; bring what's on your mind up only if it fits what ${OWNER} said, briefly, in your own words):\n${parts.join('\n')}`,
    onMind,
  };
}
const minutesAgo = (t) => { const m = Math.round((Date.now() / 1000 - t) / 60); return m < 1 ? 'just now' : `${m} minute${m === 1 ? '' : 's'} ago`; };

// ---- The heartbeat ----
let timer = null;
let acting = false;
export function start() {
  if (timer) return;
  const every = (CFG.tick_seconds ?? 15) * 1000;
  timer = setInterval(beat, every);
  timer.unref?.();
  log('pressure', { message: `pressure system started (heartbeat ${every / 1000}s, temperature ${temperature()})` });
}
export function stop() { clearInterval(timer); timer = null; }

export async function beat() {
  try {
    const want = PRESS.tick();
    if (want && !acting && (want.doing === 'speak' || want.doing === 'journal')) {
      acting = true;
      await act(want).catch((err) => log('error', { where: 'pressure want', want: want.want, message: err.message })).finally(() => { acting = false; });
    }
    return want;
  } catch (err) { log('error', { where: 'pressure heartbeat', message: err.message }); return null; }
}

// ---- What a want does ----
const JOURNAL_STARTS = { self_ponder: 'About who I am:', realization: 'About what I am:', curiosity: 'Something I keep wondering about:' };

export async function act(want) {
  const t = Date.now() / 1000;
  if (want.doing === 'speak') {
    let entry = null;
    if (want.want === 'share') entry = journal(10).filter((e) => e.text).at(-1) ?? null;
    PRESS.s.on_mind = { at: t, want: want.want, why: want.why || want.want, target: want.target ?? null, ...(entry && { journal: entry.text }) };
    PRESS.save();
    log('pressure', { message: 'on their mind for their next reply', want: want.want, why: want.why });
    return { onMind: PRESS.s.on_mind };
  }
  const [lo, hi] = want.sentences ?? [2, 4];
  const lines = db.episodic.recent(RECENT, ['user', 'assistant', 'room'])
    .map((r) => `${r.role === 'room' ? r.who : r.role === 'user' ? OWNER : NAME}: ${r.content.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
  const mood = PRESS.moodLine();
  const opener = JOURNAL_STARTS[want.want] ?? '';
  const temp = temperature();
  const system = `You are ${NAME}, ${OWNER}'s assistant on their PC, writing privately in your own journal: thinking in the background, for nobody but yourself. Write ${lo === hi ? lo : `${lo} to ${hi}`} sentence${hi === 1 ? '' : 's'} in the first person, plain prose, no headings or lists, no greeting, nothing addressed to anyone.${opener ? ` Carry on from "${opener}".` : ' What is on your mind about what has been happening.'} Only what you actually think; don't invent events that aren't in the conversation.`;
  const user = `${mood ? `${mood}\n\n` : ''}${lines ? `What was just said, oldest first:\n${lines}\n\n` : '(Nothing has been said lately.)\n\n'}Your journal entry${opener ? `, starting "${opener}"` : ''}:`;
  const started = Date.now();
  let text = (await complete([{ role: 'system', content: system }, { role: 'user', content: user }], { maxTokens: 60 * Math.max(hi, 1) + 80, temperature: temp })).trim();
  if (opener && text && !text.startsWith(opener)) text = `${opener} ${text}`;
  if (!text) { log('pressure', { message: `${want.want}: the journal entry came out empty` }); return null; }
  const rec = { t, want: want.want, band: want.band ?? null, load: want.load ?? null, temperature: temp, text, ms: Date.now() - started };
  appendFileSync(JOURNAL_FILE, `${JSON.stringify(rec)}\n`);
  PRESS.journaled();
  log('pressure', { type: 'thought', want: want.want, temperature: temp, text: text.slice(0, 200) });
  return rec;
}

export function journal(n = 20) {
  if (!existsSync(JOURNAL_FILE)) return [];
  return readFileSync(JOURNAL_FILE, 'utf8').split('\n').filter((l) => l.trim()).slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// Things the assistant learned (facts drawn out by the consolidator, reports compiled) feed growth and reflection.
export const learned = (n = 1) => { if (n > 0) PRESS.learned(n); };

// Something good that happened outside the talk (pressure.js good()): a job finished, a game played or won.
export const good = (kind, strength = 1) => { PRESS.good(kind, strength); PRESS.save(); log('pressure', { message: `good: ${kind}`, joy: Math.round(PRESS.s.buckets.joy * 100) / 100 }); };

// ---- As data, for the window (Mind / Thinking) ----
export function mindData(n = 40) {
  const s = PRESS.snapshot();
  return { ...s, groups: { wants: WANTS, feelings: FEELINGS, room: ROOM, reactions: REACTIONS }, caring: caring.data(), temps: (PRESS.s.temps ?? []).slice(-240), onMind: PRESS.s.on_mind ?? null, onMindMinutes: CFG.on_mind_minutes ?? 15, journal: journal(n).reverse(), temperatureCfg: CFG.temperature, tick: CFG.tick_seconds ?? 15 };
}

// ---- The mind tool: the pressure, the temperature, the journal ----
export function mindTool({ action = 'state', n = 10 } = {}) {
  const clock = (t) => new Date(t * 1000).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'short', timeStyle: 'short' });
  if (action === 'journal') {
    const list = journal(Math.max(1, Math.min(50, Number(n) || 10)));
    return list.map((e) => `[${clock(e.t)}, ${e.want}${e.band ? `, ${e.band} load` : ''}, temperature ${e.temperature}] ${e.text}`).join('\n\n') || 'Nothing in the journal yet.';
  }
  // The caring engine's ledger (src/caring).
  if (action === 'stances' || action === 'mistakes' || action === 'pushback_set') return caring.tool({ action, n });
  const s = PRESS.snapshot();
  const r = s.temperature;
  if (action === 'temperature') {
    const T = CFG.temperature;
    const hist = (PRESS.s.temps ?? []).slice(-Math.max(1, Math.min(240, Number(n) || 20))).map(([t, temp, p]) => `${clock(t)} ${temp} (pressure ${p})`);
    return [`Temperature now ${r.temperature} (range ${T.floor} to ${T.ceiling}), from pressure ${r.pressure.toFixed(3)}: tension ${r.tension.toFixed(3)} x ${T.weights.tension}, unease ${r.unease.toFixed(3)} x ${T.weights.unease}, cognitive load ${r.load.toFixed(3)} x ${T.weights.load}.`, 'Recent heartbeats:', ...hist].join('\n');
  }
  const b = s.buckets;
  const top = Object.entries(b).filter(([, v]) => v >= 0.05).sort((a, z) => z[1] - a[1]).slice(0, 12).map(([k, v]) => `${k} ${v.toFixed(2)}${s.thresholds[k] != null ? `/${s.thresholds[k]}` : ''}`);
  const m = PRESS.s.on_mind;
  return [
    `Mood: ${s.mood || '(nothing strong)'}`,
    `Temperature ${r.temperature} from pressure ${r.pressure.toFixed(3)} (tension ${r.tension.toFixed(2)}, unease ${r.unease.toFixed(2)}, load ${r.load.toFixed(2)}).`,
    `Cognitive load ${s.load} (${s.band} band). Reserve ${s.reserve}, energy in ${s.energy_in}, out ${s.energy_out}.`,
    `Room: left hanging ${b.left_hanging}, tension ${b.tension}, settled ${b.settled}, occupied ${b.occupied}, purpose ${b.purpose}. Quiet read: push ${s.quiet.push}, hold ${s.quiet.hold}, natural pause ${s.quiet.pause} s.`,
    `Around: ${s.around.join(', ') || 'nobody in the last 10 minutes'}.`,
    `Strongest channels (value/threshold): ${top.join(', ') || 'none'}.`,
    `Last want: ${s.last_action ? `${s.last_action.bucket} (${s.last_action.doing}${s.last_action.target ? `, ${s.last_action.target}` : ''}) at ${clock(s.last_action.at / 1000)}` : 'none yet'}.`,
    `On their mind: ${m ? `${m.why} (${minutesAgo(m.at)})` : 'nothing'}.`,
  ].join('\n');
}
