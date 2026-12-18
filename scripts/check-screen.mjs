// Live check of Jarvis's screen control and workflows (src/screen.js), on the real screen, without Discord.
// Uses only Calculator (it opens its own window; nothing of Travis's is moved) and stops only what it started.
//   1. tools   both tools are offered to the model, guests can't have them, the gate's tiers are right
//   2. record  workflow record → a stand-in "Travis" (injected input) opens Calculator with Win+R, moves it, makes it
//              bigger, clicks 1 2 + 3 =, types *2= → "stop recording" said in the call (recordingLine) → saved
//   3. play    Calculator closed and left remembering another place → workflow run → back where it was put, shows 30
//   4. do      screen do "Open Calculator and work out 12 times 3" (the local planner) → shows 36; save_last
//   5. teach   screen teach "show me how to work out 7 times 6": the stand-in does each step it shows → shows 42,
//              and the agent itself sent no input
//   6. routine + schedule: a routine of two, scheduled; the scheduler's clock moved to the minute → it runs once
//   node scripts/check-screen.mjs [tools record do teach schedule]
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.js';
import { TOOLS, GUEST_TOOLS } from '../src/tools.js';
import { tierOf } from '../src/reflex.js';
import * as screen from '../src/screen.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const which = process.argv.slice(2).length ? process.argv.slice(2) : ['tools', 'record', 'do', 'teach', 'schedule'];
const results = [];
const note = (r) => { results.push(r); console.log(`${r.pass ? 'PASS' : 'FAIL'} ${r.case}: ${JSON.stringify(r.check)}`); };
const T = screen._test;
const PREFIX = 'check ';

let eh;
const calcs = async () => (await eh.windows()).filter((w) => w.title === 'Calculator');
async function closeCalc() { for (const w of await calcs()) { await eh.focus(w.hwnd).catch(() => {}); await eh.key('alt+f4').catch(() => {}); await sleep(700); } }
async function waitCalc(ms = 12000) { for (let t = Date.now(); Date.now() - t < ms;) { const [w] = await calcs(); if (w) return w; await sleep(150); } throw new Error('Calculator did not open'); }
const display = async () => { const [w] = await calcs(); return w ? (await eh.find('Display is', { window: w.hwnd }).catch(() => null))?.name ?? null : null; };
async function calcAt(rect) { await eh.launch('calc'); const w = await waitCalc(); await sleep(1200); await eh.place(w.hwnd, { rect }); await sleep(300); await closeCalc(); }

function tools() {
  const names = TOOLS.map((t) => t.function.name);
  const guest = GUEST_TOOLS.map((t) => t.function.name);
  const tiers = { do: tierOf('screen', { action: 'do' }), teach: tierOf('screen', { action: 'teach' }), run: tierOf('workflow', { action: 'run' }), record: tierOf('workflow', { action: 'record' }), schedule: tierOf('workflow', { action: 'schedule' }), del: tierOf('workflow', { action: 'delete' }) };
  const check = { offered: names.includes('screen') && names.includes('workflow'), guests_have: guest.filter((n) => n === 'screen' || n === 'workflow'), tiers };
  note({ case: 'tools', pass: check.offered && !check.guests_have.length && tiers.do === 'standard' && tiers.run === 'standard' && tiers.del === 'standard' && tiers.teach === 'safe' && tiers.record === 'safe' && tiers.schedule === 'safe', check });
}

async function record() {
  await calcAt([300, 120, 360, 560]);
  const said = [];
  console.log(await screen.workflowTool({ action: 'record', name: `${PREFIX}calc sum` }));
  const runBox = async () => { for (let t = Date.now(); Date.now() - t < 8000;) { if ((await eh.front()).title === 'Run') return; await sleep(100); } throw new Error('the Run box did not open'); };
  await eh.key('win+r'); await runBox(); await sleep(300); await eh.type('calc'); await eh.key('enter');
  let c = await waitCalc(); await sleep(1500);
  c = (await calcs())[0];
  const [x, y, w0] = c.rect;
  await eh.drag(x + Math.round(w0 / 2), y + 14, 900 + Math.round(w0 / 2), 200 + 14, { ms: 600 }); await sleep(700);
  c = (await calcs())[0];
  const [x1, y1, w1, h1] = c.rect;
  await eh.drag(x1 + w1 - 6, y1 + h1 - 6, x1 + 520 - 6, y1 + 800 - 6, { ms: 600 }); await sleep(700);
  c = (await calcs())[0];
  const placed = c.rect;
  for (const n of ['One', 'Two', 'Plus', 'Three', 'Equals']) { const e = await eh.find(n, { window: c.hwnd, exact: true }); await eh.click(e.cx, e.cy); await sleep(250); }
  await eh.type('*2='); await sleep(500);
  const recorded = await display();
  said.push(await screen.recordingLine('Okay, stop recording.'));
  console.log(`  said: ${said[0]}`);
  const wf = T.store.get(`${PREFIX}calc sum`);
  console.log((await screen.workflowTool({ action: 'show', name: `${PREFIX}calc sum` })).split('\n').map((l) => '  ' + l).join('\n'));
  await closeCalc();
  await calcAt([1500, 300, 340, 520]);
  // play, the way Travis's "run calc sum" reaches it
  const out = await screen.workflowTool({ action: 'run', name: `${PREFIX}calc sum` }, {});
  console.log(`  run: ${out}`);
  const [c2] = await calcs();
  const off = c2 ? Math.max(...c2.rect.map((v, i) => Math.abs(v - placed[i]))) : null;
  const check = { saved_steps: wf?.steps.length ?? 0, said: said[0], recorded_display: recorded, played: out, rect_off_px: off, display: await display() };
  note({ case: 'record+play', pass: !!wf && /^Saved/.test(said[0]) && /done/.test(out) && off != null && off <= 8 && check.display === 'Display is 30', check });
  await closeCalc();
}

async function doTask() {
  await closeCalc();
  const spoken = [];
  const out = await screen.screenTool({ action: 'do', task: 'Open Calculator and work out 12 times 3.' }, { say: (t) => spoken.push(t) });
  console.log(`  do: ${out}\n  said along the way: ${JSON.stringify(spoken)}`);
  const d = await display();
  const saved = await screen.workflowTool({ action: 'save_last', name: `${PREFIX}twelve times three` });
  console.log(`  save_last: ${saved.split('\n')[0]}`);
  note({ case: 'do', pass: /^Done/.test(out) && d === 'Display is 36' && /^Saved/.test(saved), check: { result: out, display: d, save_last: saved.split('\n')[0] } });
  await closeCalc();
}

async function teach() {
  await closeCalc();
  await eh.launch('calc'); const w = await waitCalc(); await sleep(1200); await eh.focus(w.hwnd);
  const a = await T.theAgent();
  const shown = [];
  let injectedByAgent = 0;
  // The stand-in Travis: reads the step (1.2 s), then does it.
  const onTeach = async ({ action: x, item, say }) => {
    shown.push(say);
    await sleep(1200);
    if ((x.do === 'click' || x.do === 'click_at') && item.at) await eh.click(item.at[0], item.at[1]);
    else if (x.do === 'type') await eh.type(String(x.text ?? ''));
    else if (x.do === 'key') await eh.key(String(x.keys ?? ''));
  };
  const onStep = () => { injectedByAgent++; }; // 'step' is emitted only for actions the agent itself carries out
  a.on('teach', onTeach); a.on('step', onStep);
  const spoken = [];
  const out = await screen.screenTool({ action: 'teach', task: 'Show me how to work out 7 times 6 in Calculator.' }, { say: (t) => spoken.push(t) });
  a.off('teach', onTeach); a.off('step', onStep);
  const d = await display();
  console.log(`  teach: ${out}\n  steps said: ${JSON.stringify(spoken)}`);
  note({ case: 'teach', pass: /^Lesson done/.test(out) && d === 'Display is 42' && injectedByAgent === 0 && spoken.length >= 3, check: { result: out, display: d, steps_said: spoken.length, agent_own_actions: injectedByAgent } });
  await closeCalc();
}

async function schedule() {
  const r = await screen.workflowTool({ action: 'routine', name: `${PREFIX}morning`, names: [`${PREFIX}calc sum`, `${PREFIX}twelve times three`] });
  const s = await screen.workflowTool({ action: 'schedule', name: `${PREFIX}morning`, cron: '30 7 * * 1-5', when: 'weekdays at 7:30' });
  console.log(`  ${r}\n  ${s}`);
  const told = [];
  screen.setAnnouncer(async (m) => { told.push(m.text); });
  const sch = screen.startScheduler(); sch.stop(); // its own timer off: the clock is moved by hand
  await closeCalc();
  await sch.tick(new Date('2026-12-16T07:30:05')); // a Wednesday
  await sch.tick(new Date('2026-12-16T07:30:40')); // the same minute: not again
  const d = await display();
  console.log(`  told: ${JSON.stringify(told)}`);
  const off = await screen.workflowTool({ action: 'off', name: `${PREFIX}morning` });
  await sch.tick(new Date('2026-12-17T07:30:05'));
  note({ case: 'routine+schedule', pass: /^Saved the routine/.test(r) && told.length === 1 && /done/.test(told[0]) && !/failed|stopped/.test(told[0]) && d === 'Display is 36', check: { told, display_after: d, paused: off } });
  await closeCalc();
}

try {
  eh = await T.hands();
  if ((await calcs()).length && which.some((w) => w !== 'tools')) { note({ case: 'setup', pass: false, check: { skipped: 'a Calculator of Travis\'s is open; this check uses Calculator, so it did nothing' } }); }
  else for (const c of which) {
    if (c === 'tools') tools(); else if (c === 'record') await record(); else if (c === 'do') await doTask(); else if (c === 'teach') await teach(); else if (c === 'schedule') await schedule();
  }
} catch (e) { console.log('ERROR:', e.stack); note({ case: 'error', pass: false, check: { error: e.message } }); }
finally {
  for (const wf of T.store.list()) if (wf.name.startsWith(PREFIX)) T.store.delete(wf.name);
  await closeCalc().catch(() => {});
  mkdirSync(path.join(ROOT, 'data', 'screen'), { recursive: true });
  writeFileSync(path.join(ROOT, 'data', 'screen', 'check-screen.json'), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed`);
  screen.shutdown();
  setTimeout(() => process.exit(0), 2000);
}
