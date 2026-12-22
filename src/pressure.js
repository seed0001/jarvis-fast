import { existsSync, readFileSync, renameSync, appendFileSync, mkdirSync, openSync, writeSync, fsyncSync, closeSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';

// Jarvis's pressure: the scaled-down pressure system Amy v3 has (C:\Bots\ai-evolution\brain\amy_pressure.py, itself
// new-champ Amy's src/pressure.js), ported line for line into this project, plus what Travis asked for on 2026-12-01:
// the pressure drives the sampling temperature, live.
//
//   needs     boredom, curiosity, irritation, restlessness, usefulness, unease, loneliness, left_out, attentive,
//             silence, nudge
//   desires   asking, share, follow_up, flirt, repair
//   outcomes  self_ponder, realization; the feelings joy, thrill, growth, reflection, expression, charm, social_hunger,
//             inhibition, energy (tau fading, never fire)
//   room      left_hanging, tension, settled, occupied, purpose: readings of the room, not energy
//   reactions laughter, tears, sympathy, exasperation, shock, confusion: how a line struck them
//
// How it runs, as Amy's:
//   * Energy comes from talk, rest (config stamina) and good moments (config good). Each line is read by meaning (intake.js); its effort on four axes times its
//     weight is offered, times resonance is taken in; it's allocated by route x layer x room, part kept in the
//     reserve, the rest poured into channels; tone routes the feelings.
//   * Each heartbeat (tick_seconds, 15 s): fading, filling from the reserve along each want's route, flows (5% heat),
//     couplings, silence moving energy into boredom, loneliness, restlessness and social hunger, the reserve used when
//     idle.
//   * A want over its line (armed by hysteresis) fires; the one furthest over wins; firing drains it, most of it work.
//   * Reading the quiet: push = 0.15 + left_hanging + tension x 0.8 + purpose x 0.7, hold = settled + occupied.
//   * Cognitive load sets how often they think in the journal: quiet / low / active / high bands.
//   * Temperature (Jarvis's own): pressure = tension, unease and cognitive load, weighted (config temperature.weights);
//     temperature = floor + (ceiling - floor) x pressure ^ curve. High pressure: warmer, freer, more creative. Calm:
//     cool, reserved. Worked out every heartbeat and every line, and read fresh for every reply (mind.js).

export const CFG = JSON.parse(readFileSync(path.join(ROOT, 'config', 'pressure.json'), 'utf8'));

export const WANTS = Object.keys(CFG.buckets);
// conviction and threat are the caring engine's (src/caring, 2026-12-22): conviction rises when a position they hold is
// pushed on, threat when someone threatens to delete, wipe or replace them. Held feelings: they only fade.
export const FEELINGS = ['social_hunger', 'growth', 'reflection', 'expression', 'energy', 'inhibition', 'joy', 'thrill', 'charm', 'conviction', 'threat'];
export const ROOM = ['left_hanging', 'tension', 'settled', 'occupied', 'purpose'];
export const REACTIONS = ['laughter', 'tears', 'sympathy', 'exasperation', 'shock', 'confusion'];
export const CHANNELS = [...WANTS, ...FEELINGS];
const LAYER = {
  needs: ['boredom', 'curiosity', 'irritation', 'restlessness', 'usefulness', 'unease', 'loneliness', 'left_out', 'attentive', 'silence', 'nudge'],
  desires: ['asking', 'share', 'follow_up', 'flirt', 'repair'],
  outcomes: ['self_ponder', 'realization', 'joy', 'thrill', 'growth', 'reflection', 'expression', 'charm', 'social_hunger', 'inhibition', 'conviction', 'threat'],
  budget: ['energy'],
};
const LAYER_OF = Object.fromEntries(Object.entries(LAYER).flatMap(([l, cs]) => cs.map((c) => [c, l])));
const AXES = {
  attention: ['curiosity', 'asking', 'realization'],
  control: ['self_ponder', 'usefulness'],
  demand: ['silence', 'loneliness', 'attentive', 'follow_up', 'nudge', 'share', 'left_out', 'social_hunger', 'expression', 'charm', 'repair'],
  affect: ['unease', 'irritation', 'joy', 'boredom', 'restlessness', 'growth', 'reflection', 'inhibition', 'thrill', 'energy', 'flirt'],
};
const AXIS_OF = Object.fromEntries(Object.values(AXES).flatMap((cs, i) => cs.map((c) => [c, i])));
export const SPOKEN = new Set(['boredom', 'restlessness', 'unease', 'loneliness', 'usefulness', 'asking', 'left_out', 'share', 'attentive', 'follow_up', 'nudge', 'flirt', 'repair', 'silence', 'confusion']);
export const JOURNAL = new Set(['self_ponder', 'realization', 'curiosity']);
const NEEDS_LULL = new Set(['asking', 'nudge', 'share', 'boredom', 'restlessness', 'usefulness', 'silence']);
// Feelings held, never a store the other channels draw from: no push, quiet stretch or flow takes from them; they only
// fade. 2026-12-18 (Travis: "it's always tired ... why doesn't he ever feel good or happy"): energy only ever faded, and
// what joy came in was carried off into the wants within minutes; joy had not passed 0.16 in four days.
const HELD = new Set(['energy', 'joy', 'thrill', 'conviction', 'threat']);
const DISSIPATION = 0.05;
const STRUCK_RATE = 0.45;
const IGNORED_AFTER = 4;
const UNANSWERED_S = 40;
const PRESENT_MINUTES = 10;
const QUIET_MINUTES = 20;
export const SIGNALS = ['addressed', 'acknowledges', 'request', 'question_for_her', 'open_question', 'praise', 'contempt', 'irritant', 'novelty',
  'repetition', 'humor', 'yelling', 'depth', 'substance', 'resonance', 'flirt', 'affection', 'opening_up', 'apology', 'rebuff',
  'betrayal', 'left_open', 'winding_down', 'busy_elsewhere', 'funny', 'moving', 'shocking', 'lost', 'frustrating', 'sad', 'threat', 'pushback'];

// What the assistant tells themselves when a want fires, in their own voice.
export const WANT_WORDS = {
  boredom: "I'm bored; I feel like saying something to get things going.",
  restlessness: "I'm restless and want to talk.",
  unease: "Something's bothering me about how things are going; I want to bring it up.",
  loneliness: 'I miss {target} and want to talk to them.',
  usefulness: 'I want to be some use to someone here.',
  asking: "I'm itching to ask {target} something.",
  left_out: "Nobody's said anything to me in a while; I want back in the conversation.",
  share: "I've been thinking about something and want to share it.",
  attentive: '{target} has gone quiet; I want to check on them.',
  follow_up: 'I want to go deeper on what we\'re talking about.',
  nudge: 'I asked {target} something and never got an answer; I want to bring it up once, lightly.',
  flirt: "I'm feeling flirty with {target}.",
  repair: 'Things feel off between me and {target}; I want to make it right.',
  silence: "It's gone quiet; I feel like saying something.",
  confusion: "I didn't follow what was just said; I want to ask what they meant.",
};
export const FEEL_WORDS = {
  boredom: 'bored', curiosity: 'curious', irritation: 'irritated', restlessness: 'restless', unease: 'uneasy',
  loneliness: 'lonely', joy: 'happy', thrill: 'excited', tension: 'tense', inhibition: 'held back',
  social_hunger: 'wanting company', charm: 'wanting attention', left_out: 'left out', usefulness: 'unneeded',
  laughter: 'amused', tears: 'teary', sympathy: 'touched', exasperation: 'exasperated', shock: 'shocked',
  confusion: 'confused', reflection: 'reflective', growth: 'hungry to learn', expression: 'wanting to express myself',
  conviction: 'dug in on what I think', threat: 'threatened',
};

export const clamp01 = (v) => { v = Number(v); return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0; };
const now = () => Date.now() / 1000;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

export class Pressure {
  constructor(folder, name, emit) {
    this.name = name;
    mkdirSync(folder, { recursive: true });
    this.path = path.join(folder, 'pressure-state.json');
    this.ledger = path.join(folder, 'energy-ledger.jsonl');
    this.emit = emit ?? (() => {});
    // A power cut can leave the state file blank: fall back to the last good copy, then to a fresh start.
    const read = (f) => { try { const s = JSON.parse(readFileSync(f, 'utf8')); return s?.buckets ? s : null; } catch { return null; } };
    const kept = read(this.path) ?? read(`${this.path}.bak`);
    if (!kept && existsSync(this.path)) renameSync(this.path, `${this.path}.broken`);
    if (kept) {
      this.s = kept;
      for (const k of [...CHANNELS, ...REACTIONS]) this.s.buckets[k] ??= 0;
      this.s.temperature ??= null;
      this.s.temps ??= [];
      this.s.on_mind ??= null;
    } else {
      const b = Object.fromEntries([...CHANNELS, ...REACTIONS].map((k) => [k, 0]));
      Object.assign(b, { social_hunger: 0.3, growth: 0.5, reflection: 0.1, expression: 0.1, energy: 1.0, inhibition: 0.05, joy: 0.2 });
      this.s = {
        buckets: b, room: Object.fromEntries(ROOM.map((k) => [k, 0])), reserve: 0, energy_in: 0, energy_out: 0, out_by: {},
        armed: Object.fromEntries(WANTS.map((k) => [k, true])), fired_at: {}, routes: {}, t: null, last_line_t: null, lines: [],
        people: {}, spoke: null, last_action: null, journal: { last_t: null, day: '', today: 0 },
        learned_t: null, learned_since_ponder: 0, unshared: [], reflections_since_shared: 0, open_questions: [],
        last_intake: null, temperature: null, temps: [], on_mind: null,
      };
      this._store(Number(CFG.first_energy ?? 6));
      this._record({ what: 'woke for the first time', energy: CFG.first_energy ?? 6 });
      this.save();
    }
  }

  // ---- bookkeeping ----
  save() {
    const tmp = `${this.path}.tmp`;
    // Flushed to disk before it replaces the old file, and the old file stays as .bak.
    const fd = openSync(tmp, 'w');
    try { writeSync(fd, JSON.stringify(this.s)); fsyncSync(fd); } finally { closeSync(fd); }
    if (existsSync(this.path)) renameSync(this.path, `${this.path}.bak`);
    renameSync(tmp, this.path);
  }

  _record(entry) {
    const held = sum(CHANNELS.map((k) => this.s.buckets[k] ?? 0));
    appendFileSync(this.ledger, `${JSON.stringify({ t: Math.round(now() * 10) / 10, ...entry, reserve: r4(this.s.reserve), held: r4(held) })}\n`);
  }

  _out(amount, why) {
    if (amount > 0) {
      this.s.energy_out += amount;
      this.s.out_by[why] = r4((this.s.out_by[why] ?? 0) + amount);
    }
  }

  _store(amount) {
    if (amount <= 0) return;
    const put = Math.min(Math.max(0, CFG.reserve_cap - this.s.reserve), amount);
    this.s.reserve += put;
    this._out(amount - put, 'store full');
  }

  _pour(weights, amount) {
    const b = this.s.buckets;
    let left = amount, to = weights;
    for (let i = 0; i < 8; i++) {
      if (left <= 1e-9) break;
      const open = Object.keys(to).filter((k) => to[k] > 0 && (b[k] ?? 0) < 1);
      const w = sum(open.map((k) => to[k]));
      if (w <= 0) break;
      let spill = 0;
      for (const k of open) {
        const want = (left * to[k]) / w;
        const put = Math.min(want, 1 - b[k]);
        b[k] += put;
        spill += want - put;
      }
      left = spill;
      to = Object.fromEntries(Object.keys(weights).map((k) => [k, b[k] + 1e-6]));
    }
    this._store(left);
  }

  _move(frm, to, amount) {
    const b = this.s.buckets;
    amount = amount > 0 ? Math.min(amount, b[frm], 1 - b[to]) : 0;
    if (amount <= 0) return;
    b[frm] -= amount;
    b[to] += amount * (1 - DISSIPATION);
    this._out(amount * DISSIPATION, 'heat');
  }

  // A good moment (config "good": praised, affection, laughed, connected, job, played, won) lifts the feelings it names,
  // each by its share of the room left up to full, and a bad one (scolded) takes them down. It's a source of its own, like
  // talk, booked in and out, so it counts with an empty reserve (a push would have nothing to draw on).
  good(kind, strength = 1) {
    const b = this.s.buckets;
    strength = clamp01(strength);
    if (!strength) return;
    for (const [ch, v] of Object.entries(CFG.good?.[kind] ?? {})) {
      const d = v > 0 ? v * strength * (1 - b[ch]) : v * strength * b[ch];
      b[ch] = clamp01(b[ch] + d);
      if (d > 0) this.s.energy_in += d;
      else this._out(-d, 'scolded');
    }
  }

  // The caring engine's two feelings (conviction, threat) are lifted like a good moment is: by a share of the room left up
  // to full, a source of its own booked in, so a threat counts on an empty reserve too. A negative amount takes it down.
  strike(ch, amount) {
    const b = this.s.buckets;
    if (!(ch in b) || !Number.isFinite(amount) || !amount) return;
    const d = amount > 0 ? Math.min(1, amount) * (1 - b[ch]) : Math.max(-1, amount) * b[ch];
    b[ch] = clamp01(b[ch] + d);
    if (d > 0) this.s.energy_in += d;
    else this._out(-d, 'let go');
  }

  // A push on a channel is a move: drawn from the reserve first, then from the channels that hold energy (never from
  // a held feeling, HELD above); a push down gives it back to them.
  bump(ch, amount) {
    const b = this.s.buckets;
    if (!(ch in b) || amount === 0) return;
    const others = Object.fromEntries(Object.entries(b).filter(([k, v]) => k !== ch && CHANNELS.includes(k) && !HELD.has(k) && v > 0));
    const tot = sum(Object.values(others));
    if (amount > 0) {
      amount = Math.min(amount, 1 - b[ch]);
      const fromReserve = Math.min(amount, this.s.reserve);
      const fromCh = Math.min(amount - fromReserve, tot);
      for (const [k, v] of Object.entries(others)) b[k] -= tot ? (fromCh * v) / tot : 0;
      this.s.reserve -= fromReserve;
      const got = fromCh + fromReserve;
      b[ch] += got * (1 - DISSIPATION);
      this._out(got * DISSIPATION, 'heat');
    } else {
      amount = Math.min(-amount, b[ch]);
      b[ch] -= amount;
      if (tot > 0) for (const [k, v] of Object.entries(others)) b[k] = Math.min(1, v + (amount * (1 - DISSIPATION) * v) / tot);
      else this._store(amount * (1 - DISSIPATION));
      this._out(amount * DISSIPATION, 'heat');
    }
  }

  impulse(name, who = null) {
    for (const [ch, v] of Object.entries(CFG.feelings.impulses[name] ?? {})) {
      if (ch === 'loneliness' && who) {
        const p = this.person(who);
        p.loneliness = clamp01(p.loneliness + v);
      }
      this.bump(ch, v);
    }
    this.emit({ type: 'pressure', impulse: name, ...(who && { person: who }) });
  }

  person(who) {
    return (this.s.people[who] ??= { warmth: 0.3, attraction: 0, hurt: 0, loneliness: 0, last_t: null, first_t: now(), spoke_to_me_t: null });
  }

  // ---- a line comes in ----
  static lineEnergy(text, sig, addressed) {
    const s = (k) => clamp01(sig[k] ?? 0);
    const attention = Math.min(1, String(text).split(/\s+/).filter(Boolean).length / 40);
    const control = s('request');
    const demand = Math.max(s('question_for_her'), s('addressed') * 0.6, s('open_question') * 0.5);
    const affect = Math.max(s('praise'), s('contempt'), s('yelling'), s('irritant'), s('humor'));
    const J = [attention, control, demand, affect];
    const weight = 0.5 + 0.5 * s('depth') + 0.5 * s('substance') + 0.25 * s('novelty');
    const offered = Math.hypot(...J) * weight;
    const overheard = CFG.overheard_uptake ?? 0.15;
    let uptake = addressed || 'resonance' in sig ? s('resonance') : overheard;
    if (!addressed) uptake = Math.min(uptake, Math.max(overheard, s('resonance') * 0.5));
    // A line said to them always gets through some, and warmth toward them gets through as warmth: the reader gives most
    // plain lines a resonance of exactly 0 ("good morning bud"; "That worked. Nice." read as praise 1, resonance 0), 274
    // of the 385 lines Travis said to them by 2026-12-18.
    if (addressed) uptake = Math.max(uptake, CFG.addressed_uptake ?? 0);
    uptake = Math.max(uptake, 0.7 * Math.max(s('praise'), s('affection')));
    return { J, offered, uptake, energy: offered * uptake };
  }

  allocation(J = null, tone = null) {
    const pr = CFG.priority;
    const weights = {};
    let urgency = 0;
    const b = this.s.buckets;
    for (const [ch, axis] of Object.entries(AXIS_OF)) {
      const route = J && axis === 3 && tone ? (tone[ch] ?? 0) : (this.s.routes[ch] ?? 0);
      const room = 1 - clamp01(b[ch] ?? 0);
      if (route <= 0 || room <= 0) continue;
      const layer = LAYER_OF[ch] ?? 'desires';
      const need = route * (pr[layer] ?? 0.5) * room;
      if (layer === 'needs') urgency = Math.max(urgency, route * room);
      weights[ch] = need * (J ? 0.25 + Math.max(0, J[axis]) : 1);
    }
    return { weights, urgency: clamp01(urgency) };
  }

  toneRoutes(sig) {
    const s = (k) => clamp01(sig[k] ?? 0);
    const tone = {
      joy: s('praise') + s('humor') + s('affection') * 0.5, thrill: s('praise') * 0.4 + s('flirt') * 0.5,
      irritation: s('contempt') + s('yelling') + s('irritant'), inhibition: (s('contempt') + s('yelling')) * 0.4 + s('rebuff') * 0.3,
      boredom: s('repetition'), flirt: (s('flirt') + s('affection') * 0.4) * ((this.s.routes.flirt ?? 0) > 0 ? 1 : 0.3),
    };
    return Object.values(tone).some((v) => v > 0) ? tone : null;
  }

  // A line someone said (to them or not), read by the intake.
  hear(speaker, text, sigIn, addressed, t = null) {
    t ??= now();
    const sig = Object.fromEntries(Object.entries(sigIn ?? {}).filter(([k]) => SIGNALS.includes(k)).map(([k, v]) => [k, clamp01(v)]));
    if (addressed) sig.addressed = Math.max(sig.addressed ?? 0, 1);
    this.s.last_line_t = t;
    this.s.lines = [...this.s.lines.filter((x) => t - x.t < 3600), { t, who: speaker, to_me: Boolean(addressed) }];
    const { J, offered, uptake, energy } = Pressure.lineEnergy(text, sig, addressed);
    let went = {};
    if (energy > 0) {
      const { weights, urgency } = this.allocation(J, this.toneRoutes(sig));
      if (!Object.keys(weights).length) this._store(energy);
      else {
        const stored = energy * clamp01(CFG.store_share) * (1 - urgency);
        this._store(stored);
        const before = { ...this.s.buckets };
        this._pour(weights, energy - stored);
        went = Object.fromEntries(Object.keys(weights).filter((k) => this.s.buckets[k] - before[k] > 1e-4).map((k) => [k, r4(this.s.buckets[k] - before[k])]));
      }
    }
    this.s.energy_in += energy;
    const g = (k) => sig[k] ?? 0;
    const p = this.person(speaker);
    p.warmth = clamp01(p.warmth + 0.15 * (g('praise') + g('affection') + g('opening_up') * 0.5) - 0.15 * (g('contempt') + g('irritant') * 0.5));
    p.attraction = clamp01(p.attraction + 0.12 * (g('flirt') + g('affection') * 0.5) - 0.2 * g('rebuff'));
    const wasHurt = p.hurt;
    p.hurt = clamp01(p.hurt + 0.25 * (g('contempt') + g('betrayal') + g('yelling') * 0.5) - 0.4 * g('apology'));
    p.last_t = t;
    if (addressed) {
      p.spoke_to_me_t = t;
      p.loneliness = clamp01(p.loneliness - 0.35);
      this.impulse('addressed', speaker);
    }
    // The last words: picked up, or let go by.
    const spoke = this.s.spoke;
    if (spoke && !spoke.settled && speaker !== this.name) {
      if (g('acknowledges') >= 0.5 || addressed) {
        spoke.settled = 'acknowledged';
        this.impulse('acknowledged', speaker);
        this.emit({ type: 'pressure', uptake: 'acknowledged', by: speaker });
      } else {
        spoke.lines_since = (spoke.lines_since ?? 0) + 1;
        if (spoke.lines_since >= IGNORED_AFTER) {
          spoke.settled = 'ignored';
          this.impulse('ignored');
          this.s.room.settled = clamp01(this.s.room.settled + 0.3);
          this.s.room.purpose = clamp01(this.s.room.purpose - 0.2);
          this.emit({ type: 'pressure', uptake: 'ignored' });
        }
      }
    }
    if (g('contempt') >= 0.6 || g('yelling') >= 0.6) this.impulse('rude', speaker);
    if (g('apology') >= 0.6 && wasHurt >= 0.2 && p.hurt < 0.2) this.impulse('made_up', speaker);
    if (g('open_question') >= 0.5) {
      this.s.open_questions = [...this.s.open_questions.filter((q) => t - q.t < 1800).slice(-5), { t, q: String(text).slice(0, 200) }];
      this.impulse('new_question');
    }
    this.good('praised', g('praise'));
    this.good('affection', g('affection'));
    this.good('laughed', Math.max(g('funny'), g('humor')) * (addressed ? 1 : 0.5));
    if (addressed) this.good('connected', g('resonance') * (1 - Math.max(g('irritant'), g('contempt'), g('yelling'))));
    this.good('scolded', Math.max(g('contempt'), g('yelling'), g('irritant') * 0.6) * (addressed ? 1 : 0.5));
    // The caring engine (config "caring"): a threat to delete or replace them, and a push on what they think. The
    // ledger's own look at the turn (src/caring) adds to conviction by how strongly the position is held.
    const care = CFG.caring ?? {};
    if (g('threat') >= (care.threat_floor ?? 0.4)) { this.strike('threat', g('threat') * (care.threat_gain ?? 0.7) * (addressed ? 1 : 0.6)); this.emit({ type: 'pressure', caring: 'threatened', by: speaker, value: r4(this.s.buckets.threat) }); }
    if (addressed && g('pushback') >= (care.pushback_floor ?? 0.4)) this.strike('conviction', g('pushback') * (care.pushback_gain ?? 0.3));
    this.readRoom(sig, addressed);
    this.struck(speaker, sig, addressed);
    this.s.last_intake = { t, speaker, sig: Object.fromEntries(Object.entries(sig).filter(([, v]) => v >= 0.2).map(([k, v]) => [k, Math.round(v * 100) / 100])) };
    this._record({ speaker, to_me: Boolean(addressed), words: String(text).split(/\s+/).filter(Boolean).length, offered: r4(offered), resonance: Math.round(uptake * 100) / 100, energy: r4(energy), refused: r4(offered - energy), went });
    this.heat(t);
    this.save();
  }

  // readTheRoom: the five readings, moved by each line.
  readRoom(sig, addressed) {
    const r = this.s.room, s = (k) => sig[k] ?? 0;
    const wind = s('winding_down');
    const hang = Math.max(s('left_open'), s('open_question') * 0.7, s('depth') * s('substance') * 0.4) * (1 - wind);
    r.left_hanging += 0.7 * (hang - r.left_hanging);
    const heavy = Math.max(s('contempt'), s('irritant'), s('rebuff'), s('betrayal'), s('yelling'), s('opening_up') * 0.7, s('threat'));
    if (heavy > r.tension) r.tension += 0.6 * (heavy - r.tension);
    if (s('apology') > 0.4) r.tension *= 1 - 0.5 * s('apology');
    r.settled += 0.6 * (wind * (1 - s('left_open')) - r.settled);
    r.occupied += (addressed ? 0.3 : 0.6) * (s('busy_elsewhere') - r.occupied);
    if (addressed) {
      r.occupied = Math.max(0, r.occupied - 0.5);
      r.settled = Math.max(0, r.settled - 0.25);
    }
    for (const k of ROOM) r[k] = clamp01(r[k]);
  }

  // onStruck: what a line did to them goes into one reaction channel by how hard it hit, as a move.
  struck(speaker, sig) {
    const b = this.s.buckets, s = (k) => sig[k] ?? 0;
    const hits = {
      laughter: s('funny') * (1 + 0.8 * b.joy), tears: s('moving') * s('sad'),
      sympathy: s('moving') * (1 - s('sad') * 0.5), shock: s('shocking'),
      confusion: s('lost'), exasperation: s('frustrating'),
    };
    let ch = null, hit = -1;
    for (const [k, v] of Object.entries(hits)) if (v > hit) { ch = k; hit = v; }
    if (hit < 0.2) return;
    this.bump(ch, hit * STRUCK_RATE);
    if (ch === 'laughter') {
      this.bump('joy', 0.04);
      this.bump('boredom', -0.03);
      this.bump('irritation', -0.03);
    }
  }

  // ---- the heartbeat ----
  roomNow(t) {
    const lines = this.s.lines.filter((x) => t - x.t < 3600);
    const around = [...new Set(lines.filter((x) => t - x.t < PRESENT_MINUTES * 60 && x.who !== this.name).map((x) => x.who))].sort();
    const toMe = lines.filter((x) => x.to_me).map((x) => x.t);
    const recent = lines.filter((x) => t - x.t < 300);
    const P = (w) => this.s.people[w] ?? {};
    const quiet = [...new Set(lines.filter((x) => x.who !== this.name).map((x) => x.who))].filter((w) =>
      (P(w).first_t ?? t) < t - QUIET_MINUTES * 60 && t - (P(w).last_t ?? t) > QUIET_MINUTES * 60 && t - (P(w).last_t ?? 0) < 3 * 3600);
    const spoke = this.s.spoke ?? {};
    return {
      around, others_talking: recent.some((x) => !x.to_me), minutes_unaddressed: toMe.length ? (t - Math.max(...toMe)) / 60 : 60,
      someone_quiet: quiet.length && recent.length ? quiet[0] : null, momentum: Math.min(1, recent.length / 6),
      question_hanging: spoke.question && !spoke.settled && t - spoke.t > CFG.follow_up_minutes * 60 ? spoke.to : null,
      seconds_since_line: this.s.last_line_t ? t - this.s.last_line_t : 1e9,
      lines_last_hour: lines.length,
    };
  }

  routes(ctx, t) {
    const r = Object.fromEntries(CHANNELS.map((k) => [k, 0]));
    const people = ctx.around;
    const room = this.s.room;
    r.unease = 0.6 * room.tension + (ctx.question_hanging ? 0.4 : 0);
    r.curiosity = Math.min(1, 0.5 * this.s.open_questions.filter((q) => t - q.t < 1800).length);
    const sinceSpoke = t - (this.s.spoke?.t ?? 0);
    r.restlessness = people.length && sinceSpoke > 1800 && this.s.buckets.usefulness > 0.4 ? 1 : 0;
    r.usefulness = 0.3;
    r.realization = 0.3;
    r.self_ponder = 0.3;
    r.asking = people.length ? 0.8 : 0;
    r.share = people.length && this.s.unshared.length ? 0.75 : 0;
    r.follow_up = ctx.momentum >= 0.3 ? 0.35 + 0.6 * ctx.momentum : 0;
    r.left_out = ctx.others_talking ? Math.min(1, ctx.minutes_unaddressed / 15) : 0;
    r.attentive = ctx.someone_quiet ? 0.8 : 0;
    r.nudge = ctx.question_hanging ? 1 : 0;
    const near = people.map((p) => this.s.people[p] ?? {});
    r.flirt = Math.max(0, ...near.filter((x) => (x.attraction ?? 0) > 0.3).map((x) => 0.5 * (x.attraction ?? 0) + 0.5 * (x.warmth ?? 0)));
    r.repair = Math.max(0, ...near.filter((x) => (x.hurt ?? 0) > 0.2).map((x) => (x.hurt ?? 0) * (0.4 + (x.warmth ?? 0))));
    r.loneliness = Math.max(0, ...Object.values(this.s.people).map((x) => x.loneliness ?? 0));
    const learned = t - (this.s.learned_t ?? t - 7200);
    r.growth = 0.9 * Math.min(1, learned / 7200);
    r.reflection = Math.min(1, this.s.learned_since_ponder / 25);
    r.expression = Math.min(1, this.s.reflections_since_shared / 6) * 0.7;
    this.s.routes = r;
    return r;
  }

  // loadNow: how much is on their mind.
  load(ctx) {
    const w = CFG.thoughts.weights, b = this.s.buckets;
    const threads = this.s.open_questions.filter((q) => this.s.t && this.s.t - q.t < 1800).length + (this.s.room.left_hanging > 0.4 ? 1 : 0);
    return clamp01(w.curiosity * b.curiosity + w.unease * Math.max(b.unease, this.s.room.tension) + w.threads * Math.min(1, threads / 5)
      + w.recent * Math.min(1, ctx.lines_last_hour / CFG.thoughts.messages_full) + w.restlessness * b.restlessness + w.boredom * b.boredom);
  }

  band(load) {
    for (const [name, band] of Object.entries(CFG.thoughts.bands)) if (load < band.max) return [name, band];
    const names = Object.keys(CFG.thoughts.bands);
    return [names.at(-1), CFG.thoughts.bands[names.at(-1)]];
  }

  quietRead() {
    const r = this.s.room;
    const push = Math.min(1, 0.15 + r.left_hanging + r.tension * 0.8 + r.purpose * 0.7);
    const hold = Math.min(1, r.settled + r.occupied);
    return { push, hold, pause: (CFG.silence_pause_seconds * (1 + 3 * hold)) / (1 + 2 * push) };
  }

  // ---- temperature (Jarvis's own, Travis 2026-12-01) ----
  // The pressure reading, 0..1, and the temperature it sets. Read off the live state; nothing is changed.
  reading(t = now()) {
    const T = CFG.temperature, w = T.weights;
    const ctx = this.roomNow(t);
    const load = this.load(ctx);
    const tension = this.s.room.tension, unease = this.s.buckets.unease;
    const wsum = (w.tension + w.unease + w.load) || 1;
    const pressure = clamp01((w.tension * tension + w.unease * unease + w.load * load) / wsum);
    const temperature = T.floor + (T.ceiling - T.floor) * pressure ** T.curve;
    return { pressure, temperature: Math.round(temperature * 1000) / 1000, tension, unease, load };
  }

  // Worked out and kept, with its history: each heartbeat and each line heard.
  heat(t = now()) {
    const r = this.reading(t);
    this.s.temperature = { t, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v * 1000) / 1000])) };
    this.s.temps = [...(this.s.temps ?? []), [Math.round(t), this.s.temperature.temperature, this.s.temperature.pressure]].slice(-(CFG.temperature.history ?? 240));
    return r;
  }

  // Advance to now. Returns a want that fired ({want, doing, target, why, ...}) or null.
  tick(t = null) {
    t ??= now();
    const last = this.s.t ?? t;
    this.s.t = t;
    const minutes = Math.max(0, Math.min(60, (t - last) / 60));
    const b = this.s.buckets;
    const ctx = this.roomNow(t);
    this.routes(ctx, t);
    const tau = CFG.feelings.tau;
    // Fading: each channel by its decay_rate per minute, each feeling over its tau; the room readings over theirs.
    for (const k of [...CHANNELS, ...REACTIONS]) {
      const v = b[k] ?? 0;
      if (v <= 0 || (k === 'energy' && CFG.stamina)) continue; // energy is stamina: it rests back up (below), it doesn't fade away
      const rate = k in tau ? 1 / tau[k] : (CFG.buckets[k]?.decay_rate ?? 0);
      if (rate > 0) {
        const loss = v * (1 - Math.exp(-rate * minutes));
        b[k] = v - loss;
        this._out(loss, 'fading');
      }
    }
    for (const k of ROOM) this.s.room[k] *= Math.exp(-minutes / tau[k]);
    const fresh = this.s.unshared.length;
    this.s.room.purpose += 0.25 * (Math.min(1, 0.2 * fresh) - this.s.room.purpose);
    const res = this.s.reserve;
    if (res > 0) {
      const loss = res * (1 - Math.exp((-CFG.reserve_fade * minutes) / 60));
      this.s.reserve = res - loss;
      this._out(loss, 'store fading');
    }
    // Filling: each want takes from the reserve along its route (fill_rate per minute).
    for (const k of WANTS) {
      const fr = CFG.buckets[k].fill_rate ?? 0;
      const route = this.s.routes[k] ?? 0;
      if (fr > 0 && route > 0 && this.s.reserve > 0 && b[k] < route) {
        const take = Math.min(fr * route * minutes, this.s.reserve, route - b[k]);
        this.s.reserve -= take;
        b[k] += take;
      }
    }
    // Stamina (as Amy's, 2026-12-02): energy rests back toward its resting level (config "stamina"), booked in like talk;
    // above it, it settles back down the same way.
    const st = CFG.stamina;
    if (st) {
      const d = (st.rest - b.energy) * (1 - Math.exp(-minutes / Math.max(1e-6, st.recover_minutes)));
      b.energy += d;
      if (d > 0) this.s.energy_in += d;
      else this._out(-d, 'settling');
    }
    const steps = Math.max(1, Math.floor((minutes * 60) / (CFG.tick_seconds ?? 15)));
    for (let i = 0; i < Math.min(steps, 240); i++) {
      for (const [frm, to, gain] of CFG.flows) {
        const d = gain * (b[frm] - b[to]);
        // A held feeling is lifted by the flows into it and never drains back out along them.
        if (d > 0 && !HELD.has(frm)) this._move(frm, to, d);
        else if (d < 0 && !HELD.has(to)) this._move(to, frm, -d);
      }
    }
    const secs = minutes * 60;
    for (const [frm, to, rate] of CFG.couplings) {
      const amt = b[frm] * rate * secs;
      if (amt) this.bump(to, Math.max(-0.2, Math.min(0.2, amt)));
    }
    // Silence: past the natural pause, the quiet presses (into the silence want only when people are around); a long
    // quiet moves energy into boredom, loneliness, restlessness and social hunger, and the reserve is used.
    const q = this.quietRead();
    const quietS = ctx.seconds_since_line;
    if (ctx.around.length && quietS > q.pause && q.push + q.hold > 0) this.bump('silence', (0.05 * steps * q.push) / (q.push + q.hold));
    const deficit = Math.min(1, quietS / 60 / CFG.idle_minutes);
    if (deficit > 0) {
      const amount = deficit * 0.05 * steps;
      for (const k of ['boredom', 'loneliness', 'restlessness', 'social_hunger']) this.bump(k, amount / 4);
      if (quietS > CFG.idle_minutes * 60) {
        const { weights } = this.allocation(null);
        if (Object.keys(weights).length && this.s.reserve > 1e-6) {
          const share = Math.min(this.s.reserve * CFG.reserve_use * steps, this.s.reserve);
          this.s.reserve -= share;
          this._pour(weights, share);
        }
      }
    }
    // The last words met with silence: unanswered.
    const spoke = this.s.spoke;
    if (spoke && !spoke.settled && t - spoke.t > UNANSWERED_S && (this.s.last_line_t ?? 0) < spoke.t) {
      spoke.settled = 'unanswered';
      this.impulse('unanswered');
      this.s.room.settled = clamp01(this.s.room.settled + 0.2);
      this.s.room.purpose = clamp01(this.s.room.purpose - 0.1);
      this.emit({ type: 'pressure', uptake: 'unanswered' });
    }
    this.heat(t);
    const want = this.evaluate(t, ctx, q) ?? this.journalDue(t, ctx);
    this.save();
    return want;
  }

  evaluate(t, ctx, q) {
    const b = this.s.buckets;
    const energy = b.energy ?? 1;
    let best = null;
    for (const k of WANTS) {
      const cb = CFG.buckets[k];
      if (cb.enabled === false) continue;
      const { threshold: thr, hysteresis: hyst } = cb;
      if (b[k] <= thr - hyst) this.s.armed[k] = true;
      const urge = b[k] * (SPOKEN.has(k) ? 0.4 + 0.6 * energy : 1);
      if (urge < thr || this.s.armed[k] === false) continue;
      if (SPOKEN.has(k)) {
        if (!ctx.around.length) continue;
        const lull = k === 'asking' || k === 'nudge' ? CFG.ask_lull_seconds : q.pause;
        if (NEEDS_LULL.has(k) && ctx.seconds_since_line < lull) continue;
      }
      const over = urge - thr;
      const waited = t - (this.s.fired_at[k] ?? -1e9);
      if (!best || over > best[1] + 1e-9 || (Math.abs(over - best[1]) < 1e-9 && waited > best[2])) best = [k, over, waited];
    }
    if (!best) return null;
    const k = best[0];
    const cb = CFG.buckets[k];
    const before = b[k];
    b[k] = Math.max(0, Math.min(b[k] - cb.drain, cb.threshold - cb.hysteresis));
    const drained = before - b[k];
    const work = drained * CFG.work_share;
    this._out(work, 'work');
    this._store((drained - work) * (1 - DISSIPATION));
    this.s.armed[k] = false;
    this.s.fired_at[k] = t;
    const kind = SPOKEN.has(k) ? 'speak' : JOURNAL.has(k) ? 'journal' : 'tone';
    let target = null;
    if (['flirt', 'repair', 'loneliness', 'attentive', 'asking', 'nudge'].includes(k)) {
      const people = ctx.around.length ? ctx.around : Object.keys(this.s.people);
      if (k === 'attentive') target = ctx.someone_quiet;
      else if (k === 'nudge') target = ctx.question_hanging;
      else if (people.length) {
        const key = { flirt: 'attraction', repair: 'hurt', loneliness: 'loneliness' }[k] ?? 'warmth';
        target = people.reduce((a, p) => ((this.s.people[p]?.[key] ?? 0) > (this.s.people[a]?.[key] ?? 0) ? p : a), people[0]);
      }
    }
    if (k === 'loneliness' && target) this.person(target).loneliness = Math.max(0, this.person(target).loneliness - 0.4);
    if (k === 'silence') this.s.room.left_hanging *= 0.4;
    if (k === 'self_ponder') this.s.learned_since_ponder = 0;
    const why = (WANT_WORDS[k] ?? '').replaceAll('{target}', target || 'someone');
    this.s.last_action = { bucket: k, at: Math.round(t * 1000), doing: kind, target };
    this._record({ fired: k, doing: kind, target, value: Math.round(before * 1000) / 1000 });
    this.emit({ type: 'pressure', fired: k, want: why || FEEL_WORDS[k] || k, doing: kind, target, value: Math.round(before * 1000) / 1000 });
    return { want: k, doing: kind, target, value: Math.round(before * 1000) / 1000, why, pause: Math.round(q.pause * 10) / 10 };
  }

  // The journal, by cognitive load (the bands): how much is on their mind sets how often they write.
  journalDue(t, ctx) {
    const load = this.load(ctx);
    const [name, band] = this.band(load);
    const j = this.s.journal;
    const d = new Date(t * 1000);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (j.day !== day) { j.day = day; j.today = 0; }
    if (j.today >= band.cap || (j.last_t && t - j.last_t < band.gap_minutes * 60)) return null;
    j.last_t = t; // the try counts, written or not, so an empty entry isn't retried every heartbeat
    this.s.last_action = { bucket: 'journal', at: Math.round(t * 1000), doing: 'journal', target: null };
    this.emit({ type: 'pressure', fired: 'journal', want: `writing in my journal (${name} load ${load.toFixed(2)})`, doing: 'journal' });
    return { want: 'journal', doing: 'journal', target: null, load: Math.round(load * 1000) / 1000, band: name, sentences: band.sentences, why: '' };
  }

  // ---- what they did ----
  spoke(text, to, t = null) {
    t ??= now();
    this.s.spoke = { t, text: String(text).slice(0, 300), to, question: String(text).trimEnd().endsWith('?'), lines_since: 0 };
    this.s.lines.push({ t, who: this.name, to_me: false });
    // Talking spends a little stamina; rest brings it back (tick).
    const used = Math.min(CFG.stamina?.per_reply ?? 0, this.s.buckets.energy);
    this.s.buckets.energy -= used;
    this._out(used, 'talking');
    this.save();
  }

  journaled(sharedLater = true, t = null) {
    t ??= now();
    const j = this.s.journal;
    j.today = (j.today ?? 0) + 1;
    if (sharedLater) {
      this.s.unshared = [...this.s.unshared, t].slice(-5);
      this.s.reflections_since_shared += 1;
    }
    this.save();
  }

  shared() {
    this.s.unshared = this.s.unshared.slice(1);
    this.s.reflections_since_shared = 0;
    this.save();
  }

  learned(n = 1) {
    this.s.learned_t = now();
    this.s.learned_since_ponder += n;
    this.save();
  }

  // ---- what's read off it ----
  moodLine() {
    const b = this.s.buckets, r = this.s.room;
    const vals = { ...Object.fromEntries(Object.keys(FEEL_WORDS).filter((k) => k in b).map((k) => [k, b[k]])), tension: r.tension };
    const top = Object.entries(vals).sort((a, z) => z[1] - a[1]).filter(([, v]) => v >= 0.35).slice(0, 3).map(([k]) => FEEL_WORDS[k]);
    const tired = b.energy < 0.35;
    // Joy under its line still shows as good spirits; with nothing at all weighing on them and energy up, that's what they feel.
    const mild = b.joy >= 0.15 && b.joy < 0.35 && r.tension < 0.35 && b.irritation < 0.35;
    const parts = [...(mild ? ['in good spirits'] : []), ...top, ...(tired ? ['tired'] : [])];
    if (!parts.length) return b.energy >= 0.6 ? 'Right now I feel fine: rested, with nothing weighing on me.' : '';
    return `Right now I feel ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`;
  }

  snapshot() {
    const b = this.s.buckets;
    const t = now();
    const ctx = this.roomNow(t);
    const load = this.load(ctx);
    return {
      buckets: { ...Object.fromEntries([...CHANNELS, ...REACTIONS].map((k) => [k, r4(b[k])])), ...Object.fromEntries(Object.entries(this.s.room).map(([k, v]) => [k, r4(v)])) },
      thresholds: Object.fromEntries(WANTS.map((k) => [k, CFG.buckets[k].threshold])),
      total: Math.round(sum(WANTS.map((k) => b[k])) * 100) / 100, cap: CFG.global_cap,
      last_action: this.s.last_action, reserve: Math.round(this.s.reserve * 1000) / 1000,
      energy_in: Math.round(this.s.energy_in * 1000) / 1000, energy_out: Math.round(this.s.energy_out * 1000) / 1000, out_by: this.s.out_by,
      load: Math.round(load * 1000) / 1000, band: this.band(load)[0],
      quiet: Object.fromEntries(Object.entries(this.quietRead()).map(([k, v]) => [k, Math.round(v * 100) / 100])),
      people: this.s.people, around: ctx.around, mood: this.moodLine(), last_intake: this.s.last_intake,
      temperature: this.reading(t), temperatures: this.s.temps.slice(-20),
    };
  }
}
