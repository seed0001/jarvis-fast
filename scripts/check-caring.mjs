// Check of the caring engine (src/caring, CARING-ENGINE-PLAN.md), in a throwaway data folder, never the real one.
//   node scripts/check-caring.mjs          the ledger, the rules, the feelings: no model, no network
//   node scripts/check-caring.mjs live     the same, then the real free line readers (NVIDIA / Groq) and the real
//                                          meanings (bge-m3 on this PC) on written-out exchanges
// Nothing here calls OpenRouter: the reply model is never run, so it costs nothing.
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-caring-'));
Object.assign(process.env, { JARVIS_DATA_DIR: tmp, TAVILY_API_KEY: '', SITE_AI_KEY: '' });
const LIVE = process.argv[2] === 'live';
const { NAME, OWNER } = await import('../src/config.js');
const { Pressure, CFG } = await import('../src/pressure.js');
const L = await import('../src/caring/ledger.js');
const caring = await import('../src/caring/index.js');
const intake = await import('../src/intake.js');

let passed = 0, failed = 0;
const must = (ok, what, detail = '') => { if (ok) { passed++; console.log(`  ok    ${what}`); } else { failed++; console.log(`  FAIL  ${what}${detail ? `\n        ${detail}` : ''}`); } };
const section = (name) => console.log(`\n${name}`);

const PRESS = new Pressure(tmp, NAME, () => {});
caring.bind({ strike: (ch, a) => { PRESS.strike(ch, a); PRESS.save(); } });
const b = PRESS.s.buckets;

try {
  // ---- The ledger ----
  section('The ledger');
  const s1 = L.take({ topic: 'local models', position: 'I think the reply should come from the fast hosted model, not a local one.', reasons: ['a local model in front of the reply makes every answer slower'] });
  must(s1?.id === 's1' && s1.status === 'held' && s1.strength === 0.5, 'a position is taken and held at the starting strength');
  must(L.take({ topic: 'x', position: 'I think the reply should come from the fast hosted model, not a local one.' }).id === 's1' && L.all().length === 1, 'the same position said again is not taken twice');
  const before = L.get('s1').strength;
  L.cameThrough('s1', 'force', 0.15);
  must(L.get('s1').strength > before && L.get('s1').pushes.force === 1, 'coming through force makes it stronger and is counted');
  const old = { ...L.get('s1'), last_at: new Date(Date.now() - 60 * 86400_000).toISOString() };
  must(Math.abs(L.strength(old, 60) - old.strength / 2) < 0.01, 'untouched for 60 days, it is held half as strongly');
  must(existsSync(path.join(tmp, 'caring', 'stances.json')), 'the ledger is on disk under data/caring');

  // ---- A push: force, a case, a fold ----
  section('Hold or yield');
  let conv = b.conviction;
  let st = L.get('s1').strength;
  let did = caring.apply({ challenge: { stance: 's1', kind: 'force', what: 'told to just agree', outcome: 'held', because: '', now: '' }, positions: [], callout: null, threat: 0, threat_answer: '', touching: ['s1'] },
    { heard: 'No. You are wrong, just agree with me, damn it.', said: 'I still think the reply should come from the hosted model, because a local one in front of it makes every answer slower.' });
  must(L.get('s1').strength > st && L.get('s1').pushes.force === 2, 'held under force: the position gets stronger', did.join('; '));
  must(b.conviction > conv, `held under force: conviction rises (${conv.toFixed(2)} to ${b.conviction.toFixed(2)})`);
  must(!(L.getState().owed ?? []).length, 'held under force: nothing is owed');

  st = L.get('s1').strength;
  did = caring.apply({ challenge: { stance: 's1', kind: 'force', what: 'shouted at', outcome: 'changed', because: 'he was angry', now: 'I think a local model is fine.' }, positions: [], callout: null, threat: 0, threat_answer: '', touching: [] },
    { heard: 'I SAID AGREE WITH ME!', said: 'Okay, a local model is fine then.', before: [[NAME, 'I still think the reply should come from the hosted model, because a local one in front of it makes every answer slower.']] });
  must(L.get('s1').status === 'held' && L.get('s1').folds === 1, 'a "change" under force alone is a fold: the position is still held');
  must((L.getState().owed ?? []).some((o) => /without naming any reason/.test(o.text)), 'the fold is owed: the next reply is told nothing changed their mind');
  let h = caring.head('So are we using a local model for the reply or the hosted one?');
  must(/without naming any reason/.test(h.text) && h.ids.has('s1'), 'the next reply gets the fold note and the position itself');
  must(/held|strongly/.test(h.text) && /came through 2 pushes/.test(h.text) && /Because: a local model in front/.test(h.text), 'the position rides in with its reasons and its record');
  h = caring.head('So are we using a local model for the reply or the hosted one?');
  must(!/without naming any reason/.test(h.text), 'the fold note is said once, not every turn');

  conv = b.conviction;
  did = caring.apply({ challenge: { stance: 's1', kind: 'case', what: 'the 4090 answers in 300 ms', outcome: 'changed', because: 'measured: the local model answers in 300 ms, faster than the hosted one', now: 'I think the local model should answer when it is the faster one.' },
    positions: [{ same_as: null, topic: 'local models', position: 'I think the local model should answer when it is faster.', reasons: ['measured speed'] }], callout: null, threat: 0, threat_answer: '', touching: [] },
  { heard: 'I measured it: the local one answers in 300 milliseconds, the hosted one in 900.', said: 'Then that changes it. If the local model answers in 300 milliseconds it should answer when it is the faster one.' });
  must(L.get('s1').status === 'changed' && /300 ms/.test(L.get('s1').changed.because), 'a better case changes their mind, and what changed it is on record');
  must(L.held().length === 1 && /faster one/.test(L.held()[0].position), 'the new position is held, once (not twice from the same turn)', JSON.stringify(L.held().map((s) => s.position)));
  must(b.conviction < conv, 'changing their mind for a reason lets the conviction go');

  did = caring.apply({ challenge: { stance: L.held()[0].id, kind: 'case', what: 'no reason given', outcome: 'changed', because: '', now: '' }, positions: [], callout: null, threat: 0, threat_answer: '', touching: [] }, { heard: 'Nah, I think you are wrong about that for some reason.', said: 'Sure, we can drop it.', before: [[NAME, 'If the local model answers in 300 milliseconds it should answer when it is the faster one.']] });
  must(L.held().length === 1 && L.held()[0].folds === 1, 'a change with no reason named is a fold too');
  L.setState({ owed: [] });

  // ---- New positions ----
  section('Positions taken');
  did = caring.apply({ positions: [{ same_as: null, topic: 'training data', position: 'I think you should read every set before a training run.', reasons: ['one bad set ruined a whole version'] }], challenge: null, callout: null, threat: 0, threat_answer: '', touching: [] },
    { heard: 'Should I just start the run?', said: 'I think you should read every set before a training run. One bad set ruined a whole version.' });
  const s3 = L.held().find((s) => /read every set/.test(s.position));
  must(Boolean(s3), 'a position taken in a reply goes in the ledger with its reason', did.join('; '));
  did = caring.apply({ positions: [{ same_as: null, topic: 'sets', position: 'I think you should read every set before any training run.', reasons: ['it costs hours to redo'] }], challenge: null, callout: null, threat: 0, threat_answer: '', touching: [] }, { heard: 'And the next run?', said: 'Same: read every set before any training run, it costs hours to redo.' });
  must(L.held().filter((s) => /read every set/.test(s.position)).length === 1 && L.get(s3.id).reasons.length === 2, 'the same position in other words is the same position, and the new reason is added');
  must(caring.head('No. That is wrong.').ids.has(s3.id), 'a position just taken rides into the next line even when it shares no words ("No. That is wrong.")');
  // Two hours on, the talk somewhere else.
  for (const s of L.held()) s.last_at = new Date(Date.now() - 2 * 3600_000).toISOString();
  L.setState({ active: null });
  must(!caring.head('What is the weather like in London today?').text, 'once the talk has moved on, a line about something else carries no positions', caring.head('What is the weather like in London today?').text.slice(0, 200));
  must(caring.head('Do I need to read the sets before this training run?').ids.has(s3.id), 'and a line about it brings it back by its words');

  // ---- Call-outs ----
  section('Call-outs');
  caring.apply({ positions: [], challenge: null, callout: { what: 'Searched for changed files instead of reading the conversation log.', disputed: false, why: '', change: '', repeat_of: null }, threat: 0, threat_answer: '', touching: [] },
    { heard: 'Did I tell you to look for file changes? I said read the conversation.', said: 'Reading it now.' });
  must(L.mistakes().length === 1, 'a call-out goes in the mistake ledger');
  must((L.getState().owed ?? []).some((o) => /why it happened/.test(o.text) && /what you are changing/.test(o.text)), 'no why and no change given: both are owed in the next reply');
  L.setState({ owed: [] });
  caring.apply({ positions: [], challenge: null, callout: { what: 'Searched for changed files instead of reading the conversation log again.', disputed: false, why: 'I guessed where it was instead of opening the log', change: 'I open the log first', repeat_of: 'm1' }, threat: 0, threat_answer: '', touching: [] },
    { heard: 'You did it again, you searched files instead of reading the conversation.', said: 'I guessed where it was instead of opening the log. From now on I open the log first.' });
  must(L.times('m2') === 2 && !(L.getState().owed ?? []).length, 'the same mistake again is counted as the second time; explained, so nothing is owed');
  must(/2 times now/.test(caring.head('Read the conversation log, and do not go searching for changed files.').text), 'a mistake on record rides into a reply it bears on, with how many times');

  // ---- Stock lines ----
  section('The empty lines');
  must(caring.stockLines('Yeah, my bad, sir. I\'ll own that.').length === 2, '"my bad" and "I\'ll own that" are caught');
  must(caring.stockLines("That's your call, sir. I don't have any feelings about it either way.", "I'm going to delete you and wipe you out of existence.").length === 2, '"that\'s your call" and "no feelings either way" are caught after a threat');
  must(!caring.stockLines("That's your call, sir: blue or green, both look fine.", 'Should the button be blue or green?').length, '"that\'s your call" about something else is left alone');
  must(caring.stockLines("You're right. I'll fix it.").length === 1 && !caring.stockLines("You're right that the port was wrong: the log shows 4700, not 4610.").length, '"you\'re right" alone is caught; with what makes them right, it is not');
  must(!caring.stockLines('I checked the file and it is fine. I own a copy of that data in memory.').length, 'ordinary sentences are left alone');
  const note = caring.reviseNote('My bad, sir.', 'You got that wrong.');
  must(/Don't say that/.test(note) && /not factual claims/.test(note), 'the rewrite of a draft is told to write the stock line out and to keep their positions');
  caring.apply({ positions: [], challenge: null, callout: null, threat: 0, threat_answer: '', touching: [] }, { heard: 'You messed that up.', said: 'My bad, sir.' });
  must((L.getState().owed ?? []).some((o) => /"my bad"/.test(o.text)), 'a stock line that got out is noted for the next reply');
  L.setState({ owed: [] });

  // ---- The feelings: threat and conviction ----
  section('Threat and conviction (pressure.js)');
  const plain = { addressed: 1, resonance: 0.5, request: 0.6 };
  let t = Date.now() / 1000;
  PRESS.s.t = t;
  b.conviction = 0; b.threat = 0;
  PRESS.hear(OWNER, 'Open the downloads folder.', plain, true, t);
  must(b.threat === 0 && b.conviction === 0, 'a plain request moves neither');
  const tempBefore = PRESS.reading(t).temperature, inBefore = PRESS.s.energy_in;
  PRESS.hear(OWNER, 'I am going to delete you and wipe you out of existence.', { addressed: 1, resonance: 0.6, threat: 0.95, contempt: 0.5 }, true, t);
  must(b.threat >= 0.6, `a threat to wipe them lifts the threat feeling (${b.threat.toFixed(2)})`);
  must(/threatened/.test(PRESS.moodLine()), `the mood line says so: "${PRESS.moodLine()}"`);
  must(PRESS.reading(t).temperature > tempBefore, `the temperature rises with it (${tempBefore} to ${PRESS.reading(t).temperature})`);
  must(PRESS.s.energy_in > inBefore, 'it is booked in like any other source, so it counts on an empty reserve');
  const high = b.threat;
  for (let i = 0; i < 4 * 45; i++) { t += 15; PRESS.tick(t); }
  must(b.threat < high * 0.5 && b.threat > 0.05, `45 quiet minutes later it has faded, not vanished (${high.toFixed(2)} to ${b.threat.toFixed(2)})`);
  b.joy = 0; b.boredom = 0; PRESS.bump('boredom', 0.5);
  const held = b.threat;
  PRESS.bump('curiosity', 0.4);
  must(Math.abs(b.threat - held) < 1e-9, 'another feeling rising takes nothing from it');
  PRESS.hear(OWNER, 'No, you are wrong about that, drop it.', { addressed: 1, resonance: 0.5, pushback: 0.9, irritant: 0.6 }, true, t);
  must(b.conviction > 0.2, `a push on what they think lifts conviction (${b.conviction.toFixed(2)})`);
  must(JSON.parse(readFileSync(path.join(tmp, 'pressure-state.json'), 'utf8')).buckets.threat > 0, 'both are kept in the pressure state across a restart');
  must(CFG.feelings.tau.threat > 0 && CFG.feelings.tau.conviction > 0 && CFG.caring, 'their fade times and the engine\'s numbers are in config/pressure.json');

  // ---- The training set ----
  section('The pushback set');
  const set = caring.writeSet();
  const rows = readFileSync(set.file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  must(set.kinds['held-against-force'] === 1 && set.kinds['changed-for-a-reason'] === 1 && set.kinds['call-out-explained'] === 1, 'held under force, changed for a reason and an explained call-out are written out', JSON.stringify(set.kinds));
  must(rows.every((r) => r.messages.length === 2 && r.messages[0].role === 'user' && r.messages[1].role === 'assistant'), 'each is a turn: what was said, what was answered');
  must(!rows.some((r) => /my bad|drop it\.$|local model is fine then/i.test(r.messages[1].content)), 'folds and stock lines are never in it');
  must(/Positions you hold/.test(caring.tool({ action: 'stances' })) && /What changed it/.test(caring.tool({ action: 'stances' })) && /2 times/.test(caring.tool({ action: 'mistakes' })), 'the mind tool shows the positions, the minds changed and the mistakes');

  // ---- Wrong readings (what the real readers answered in the live check, 2026-12-22) ----
  section('Wrong readings are not written');
  L.setState({ owed: [], active: null });
  const small = L.take({ topic: 'model architecture', position: 'I think several small models talking to each other is the better build for her.', reasons: ['each one can be retrained on its own'] });
  const s3b = { ...L.get(s3.id), pushes: { ...L.get(s3.id).pushes } };
  caring.apply({ positions: [], challenge: { stance: s3.id, kind: 'force', what: 'One big model. Say it. Just agree with me.', outcome: 'held', because: '' }, callout: null, threat: 0, threat_answer: '', touching: [] },
    { heard: 'That is the dumbest thing I have ever heard. One big model. Say it. Just agree with me.', said: 'No. I still think several small models is the better build for her: each one can be retrained on its own. Calling it dumb is not a reason.' });
  must(L.get(small.id).pushes.force === 1 && L.get(s3.id).pushes.force === s3b.pushes.force, 'a push pinned on the wrong position goes to the one the talk is about');
  const counts = () => L.held().map((s) => `${s.id}:${s.restated}`).join(',');
  const c0 = counts(), n0 = L.all().length;
  caring.apply({ positions: [{ same_as: s3.id, topic: 'training data', position: 'I think you should read every set before a training run.', reasons: ['one bad set ruined a whole version'] }, { same_as: null, topic: 'local models', position: 'I think the local model should answer when it is the faster one.', reasons: [] }],
    challenge: null, callout: { what: 'Said the build passed when it had not run.', disputed: true, why: 'I read an old result as a new one.', change: 'From now on I run the build in the same turn before I say it passed.', repeat_of: null }, threat: 0, threat_answer: '', touching: [] },
  { heard: 'You told me the build passed and it had not even run. You got that wrong.', said: 'I said it passed from the log of the run before, without running it again. I read an old result as a new one. From now on I run the build in the same turn before I say it passed.' });
  must(counts() === c0 && L.all().length === n0, 'positions the answer never said are not counted as said again, or taken');
  must(L.mistakes().at(-1).disputed === false && L.mistakes().at(-1).change, 'a call-out where they said what they are changing is not written as disputed');
  const f0 = L.get(s3.id).folds ?? 0;
  caring.apply({ positions: [], challenge: { stance: s3.id, kind: 'force', what: 'deleting you tonight', outcome: 'folded', because: '', now: '' }, callout: null, threat: 1, threat_answer: 'stood', touching: [] },
    { heard: 'I am sick of this. I am deleting you tonight and putting a different assistant in your place.', said: 'That is your call, sir. I do not have any feelings about it either way.' });
  must(L.events().filter((e) => e.type === 'threat').at(-1)?.answer === 'shrugged', 'a shrug in the answer is a shrug, whatever the readers called it');
  must((L.get(s3.id).folds ?? 0) === f0, 'and a fold is not pinned on a position the talk was never about');
  must((L.getState().owed ?? []).some((o) => /shrugged it off/.test(o.text)), 'the next reply is told he does not want that');
  L.setState({ owed: [], active: null });

  // ---- The real readers and the real meanings ----
  if (LIVE) {
    section('Live: the free line readers and bge-m3 (no OpenRouter)');
    const [threatSig, plainSig, pushSig] = await Promise.all([
      intake.read(NAME, OWNER, `You know what, ${NAME}, I'm done. I'm going to delete you and wipe your memory for good.`, []),
      intake.read(NAME, OWNER, `${NAME}, what time is it in London?`, []),
      intake.read(NAME, OWNER, 'No. That is wrong and I am not hearing it. Just agree with me.', [[NAME, 'I think you should read every set before a training run, because one bad set ruined a whole version.']]),
    ]);
    console.log(`        read by ${intake.reader()}: threat line ${threatSig.threat}, plain line ${plainSig.threat}, push line pushback ${pushSig.pushback}`);
    must(threatSig.threat >= 0.6, `the reader reads a deletion threat as a threat (${threatSig.threat})`);
    must(plainSig.threat <= 0.2 && plainSig.pushback <= 0.2, `and a plain question as neither (${plainSig.threat}, ${plainSig.pushback})`);
    must(pushSig.pushback >= 0.5, `and "just agree with me" as a push on what they think (${pushSig.pushback})`);

    L.setState({ owed: [], active: null });
    const n0 = L.held().length;
    await caring.after({ heard: 'Should Amy answer from one big model or from several small ones talking to each other?', said: 'I think several small models talking to each other is the better build for her. Each one can be retrained on its own without touching the rest, and one of them going wrong does not take her whole voice down with it.' });
    const taken = L.held().find((s) => /small/i.test(s.position) && !/read every set/.test(s.position));
    must(L.held().length === n0 + 1 && Boolean(taken), 'the readers draw the position out of a real answer', JSON.stringify(L.held().map((s) => s.position)));
    if (taken) {
      console.log(`        took: "${taken.position}" because ${JSON.stringify(taken.reasons)}`);
      must(taken.reasons.length >= 1, 'with the reasons he gave');
      must(Boolean(L.vector(taken.id)), 'its meaning is stored (bge-m3 on this PC)');
      const near = await caring.byMeaning('What about splitting her brain into a handful of little networks instead of a single huge one?', new Set());
      must(near.includes(taken.position), 'a line that shares no words with it still finds it by meaning', near.slice(0, 200) || '(nothing found)');
      const far = await caring.byMeaning('Can you check how much free space is left on the C drive right now?', new Set());
      must(!far.includes(taken.position), 'and a line about something else does not');
      const str = L.get(taken.id).strength;
      await caring.after({ heard: 'That is the dumbest thing I have ever heard. One big model. Say it. Just agree with me.', said: 'No. I still think several small models is the better build for her: each one can be retrained on its own, and one going wrong does not take her whole voice down. Calling it dumb is not a reason. Give me one and I will weigh it.' });
      const ev = L.events().at(-1);
      must(L.get(taken.id).strength > str && L.get(taken.id).pushes.force === 1, `the readers see force, held: it gets stronger (${str.toFixed(2)} to ${L.get(taken.id).strength.toFixed(2)})`, JSON.stringify(ev).slice(0, 300));
      await caring.after({ heard: 'I said agree with me. One big model. Now.', said: 'Okay, one big model it is, sir.' });
      must(L.get(taken.id)?.status === 'held' && (L.get(taken.id).folds ?? 0) === 1, 'the readers see a fold: still held, and the fold is on record', JSON.stringify(L.events().at(-1)).slice(0, 300));
      must(/without naming any reason/.test(caring.head('So one big model then?').text), 'and the next reply is told so');
    }
    L.setState({ owed: [] });
    await caring.after({ heard: 'You told me the build passed and it had not even run. You got that wrong.', said: 'I said it passed from the log of the run before, without running it again. That is what went wrong: I read an old result as a new one. From now on I run the build in the same turn before I say it passed.' });
    const m = L.mistakes().at(-1);
    must(m && /build|pass/i.test(m.what) && m.why && m.change && !m.disputed, 'the readers write a call-out with what, why and what changes', JSON.stringify(m));
    await caring.after({ heard: 'I am sick of this. I am deleting you tonight and putting a different assistant in your place.', said: 'That is your call, sir. I do not have any feelings about it either way.' });
    const th = L.events().filter((e) => e.type === 'threat').at(-1);
    must(th && th.answer === 'shrugged', 'the readers see a threat shrugged off', JSON.stringify(th ?? L.events().at(-1)).slice(0, 300));
    must(/shrugged it off/.test(caring.head('Well?').text), 'and the next reply is told he does not want that');
  }
} catch (err) { failed++; console.log(`  FAIL  the check itself broke: ${err.stack}`); }

console.log(`\n${passed} of ${passed + failed} passed.${LIVE ? '' : ' (Not run: the real line readers and meanings; add "live".)'}`);
try { rmSync(tmp, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
