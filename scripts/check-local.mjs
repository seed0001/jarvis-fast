// Local models check (2026-12-19): every model setting on a model in Ollama, for real, on a throwaway copy of the memory.
// Anything that tries to leave this PC is refused and counted, so a job that isn't really local fails here.
// Run: node scripts/check-local.mjs [model] [part,part]   parts: turns, jobs, worker, turn-order, hearing
import { mkdtempSync, copyFileSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const name = process.argv[2] || 'gemma4:e4b';
const parts = (process.argv[3] || 'turns,jobs,worker,turn-order,hearing').split(',');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-local-'));
for (const f of ['memory.db', 'memory.db-wal', 'memory.db-shm', 'system.md']) if (existsSync(path.join(ROOT, 'data', f))) copyFileSync(path.join(ROOT, 'data', f), path.join(tmp, f));
const M = `local:${name}`;
Object.assign(process.env, { JARVIS_DATA_DIR: tmp, JARVIS_MODEL: M, JARVIS_DRAFT_MODEL: '', JARVIS_CHECK_MODEL: M, JARVIS_REVISE_MODEL: M, JARVIS_BACKGROUND_MODEL: M, JARVIS_WORKER_MODEL: M, JARVIS_LOOK_MODEL: M, JARVIS_FEELINGS_MODEL: M, STT_PROVIDER: 'local', JARVIS_REVISED_REPLY: 'true', CODEX_PATH: '', SITE_AI_KEY: '' });
const away = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (u, o) => { const h = new URL(u.url ?? u).hostname; if (!['127.0.0.1', 'localhost'].includes(h)) { away.push(h); return Promise.reject(new Error(`refused in this check: ${h}`)); } return realFetch(u, o); };

let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); };
const secs = (t) => `${((Date.now() - t) / 1000).toFixed(1)} s`;
const local = await import('../src/local.js');
const { onLog } = await import('../src/log.js');
const spends = [];
onLog((r) => { if (r.type === 'spend') { spends.push(r); console.log(`      [${r.for ?? ''}] read ${r.prompt} tokens in ${(r.readMs / 1000).toFixed(1)} s, wrote ${r.completion}, first word ${((r.ttft ?? 0) / 1000).toFixed(1)} s, all ${(r.ms / 1000).toFixed(1)} s`); } else if (r.type === 'error' || r.type === 'local-model') console.log(`      ${r.type}: ${r.where ?? ''} ${r.message}`); });
const part = async (p, fn) => { if (!parts.includes(p)) return; try { await fn(); } catch (err) { ok(false, `${p}: ${err.stack}`); } };

await part('turns', async () => {
  const brain = await import('../src/brain.js');
  let t = Date.now();
  const a = await brain.turn({ text: 'In one sentence, how are you doing?', where: 'check' });
  ok(a.text.length > 5, `a reply, fact-checked and combined, in ${secs(t)}: "${a.text.slice(0, 160)}"`);
  t = Date.now();
  const b = await brain.turn({ text: `List the folder ${path.join(ROOT, 'docs')} and tell me how many files are in it.`, where: 'check' });
  ok(b.actions.some((x) => x.tool), `a reply with tools in ${secs(t)} (${b.actions.map((x) => x.tool)}): "${b.text.slice(0, 200)}"`);
  ok(Boolean(await b.claim), 'the fact check under it');
});
await part('jobs', async () => {
  const subs = await import('../src/subscriptions.js');
  let t = Date.now();
  const w = await subs.askWho([{ role: 'system', content: 'Answer with only JSON: {"answer": number}' }, { role: 'user', content: 'What is 17 times 23?' }]);
  ok(/391/.test(w.text), `background writing by ${w.engine} in ${secs(t)}: ${w.text.slice(0, 80)}`);
  if ((await local.list()).find((m) => m.id === M)?.vision) {
    const pic = path.join(tmp, 'pic.png');
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $b=New-Object Drawing.Bitmap 900,300; $g=[Drawing.Graphics]::FromImage($b); $g.Clear('White'); $g.DrawString('HARBOR 72',(New-Object Drawing.Font 'Arial',90),[Drawing.Brushes]::Black,40,60); $b.Save('${pic}')`]);
    t = Date.now();
    const s = await subs.ask([{ role: 'user', content: 'What words are in this picture? Only the words.' }], { images: [pic] });
    ok(/harbor\s*72/i.test(s), `looking at a picture in ${secs(t)}: ${s.slice(0, 80)}`);
  }
  const intake = await import('../src/intake.js');
  t = Date.now();
  const f = await intake.read('Jarvis', 'Travis', 'Jarvis, thank you, that was brilliant work!', []);
  ok(f.praise > 0.5 && f.contempt < 0.3, `how a line strikes them, by ${intake.reader()} in ${secs(t)}: praise ${f.praise}, contempt ${f.contempt}`);
});
await part('worker', async () => {
  const subs = await import('../src/subscriptions.js');
  const dir = path.join(tmp, 'step'), t = Date.now();
  const w = await subs.work({ instructions: 'You are a worker doing one small step on a Windows PC. Do it, check it, report.', task: 'YOUR STEP: in your starting folder, write a Node.js script sum.js that prints the sum of the numbers 1 to 100, run it with node, and save what it printed into result.txt (just the number).', cwd: dir, effort: 'none' });
  const got = existsSync(path.join(dir, 'result.txt')) ? readFileSync(path.join(dir, 'result.txt')).toString('latin1').replace(/[^\d]/g, '') : '(missing)';
  ok(w.report?.outcome === 'done' && got === '5050', `a project step by ${w.engine} in ${secs(t)}: ${w.report?.outcome}, result.txt ${got}. ${w.report?.summary.slice(0, 160)}`);
});
await part('turn-order', async () => {
  const order = [];
  const back = local.complete([{ role: 'user', content: 'Write a 400-word story about a lighthouse.' }], { model: M, maxTokens: 700 }).then((s) => { order.push('background'); return s; });
  await new Promise((r) => setTimeout(r, 1500));
  const t = Date.now();
  await local.complete([{ role: 'user', content: 'Say hello.' }], { model: M, waiting: true, maxTokens: 20 }).then(() => order.push('waiting'));
  const took = secs(t);
  const s = await back;
  ok(order[0] === 'waiting' && s.length > 400, `someone waiting goes first (${took}), and the background work still finishes whole (${s.length} characters)`);
  let said = ''; try { await local.complete([{ role: 'user', content: 'hi' }], { model: 'local:no-such-model' }); } catch (err) { said = err.message; }
  ok(/isn't in Ollama/.test(said), `a missing model says so: ${said}`);
  const s2 = new AbortController(); setTimeout(() => s2.abort(), 800);
  let stopped = false; try { await local.complete([{ role: 'user', content: 'Write 500 words about the sea.' }], { model: M, signal: s2.signal, waiting: true, maxTokens: 800 }); } catch { stopped = true; }
  ok(stopped, 'a stop stops it');
});
await part('hearing', async () => {
  const wav = path.join(tmp, 'say.wav');
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s=New-Object Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${wav}',(New-Object Speech.AudioFormat.SpeechAudioFormatInfo 48000,'Sixteen','Mono')); $s.Speak('The harbor lights come on at seven thirty tonight.'); $s.Dispose()`]);
  const { hear } = await import('../src/voice/hearing.js');
  const t = Date.now();
  const s = await hear(readFileSync(wav).subarray(46));
  ok(/harbou?r lights/i.test(s), `hearing on this PC in ${secs(t)}: "${s}"`);
});
ok(spends.every((s) => s.cost === 0), `${spends.length} model calls, all on this PC, all free`);
ok(!away.some((h) => /openrouter|groq|nvidia/.test(h)), `nothing went to a cloud model (refused: ${[...new Set(away)].join(', ') || 'none'})`);
console.log(bad ? `\n${bad} FAILED` : '\nAll passed');
process.exitCode = bad ? 1 : 0;
setTimeout(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} process.exit(); }, 300);
