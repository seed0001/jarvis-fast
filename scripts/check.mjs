// Live check of everything but a spoken call, against the real services, in a throwaway data folder:
// the tools on this PC, one real model turn with tools, Jarvis's voice made and heard back by Groq, and the Discord
// login (it logs in, finds Travis, and logs straight out without answering anything).
//   node scripts/check.mjs
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-check-'));
copyFileSync(path.join(ROOT, 'data', 'system.md'), path.join(tmp, 'system.md'));
process.env.JARVIS_DATA_DIR = tmp;

const { config } = await import('../src/config.js');
const { _test: t } = await import('../src/tools.js');
const { turn } = await import('../src/brain.js');
const { speak } = await import('../src/voice/speech.js');
const { hear } = await import('../src/voice/hearing.js');
const r = await import('../src/research.js');

const results = [];
const check = async (name, fn) => {
  const started = Date.now();
  try { const detail = await fn(); results.push({ name, ok: true, ms: Date.now() - started, detail }); }
  catch (err) { results.push({ name, ok: false, ms: Date.now() - started, detail: err.message }); }
};
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

await Promise.all([
  check('run_command', async () => { const r = await t.runCommand({ command: 'Write-Output ok; $PSVersionTable.PSVersion.ToString()' }); must(/Exit code 0/.test(r) && /\bok\b/.test(r), r); return r.split('\n')[0]; }),
  check('files: write, edit, read, list', async () => {
    const f = path.join(tmp, 'sub', 'a.txt');
    t.writeFile({ path: f, content: 'one\ntwo\n' });
    const e = await t.editFile({ path: f, old_text: 'two', new_text: 'three' });
    const r = await t.readFile({ path: f });
    must(/2\tthree/.test(r), r);
    must(/a\.txt/.test(t.listDir({ path: path.dirname(f) })), 'listing');
    return e;
  }),
  check('processes', async () => { const r = await t.processes({ filter: 'node' }); must(/node/i.test(r), r); return `${r.split('\n').length - 1} lines`; }),
  check('system_status', async () => { const r = await t.systemStatus(); must(/CPU .*RAM .*GPU/.test(r), r); return r.split('\n')[1]; }),
  check('background job: start, run, finish, log', async () => {
    const s = await t.startJob({ name: 'check', command: 'Start-Sleep -Seconds 2; 1..3 | ForEach-Object { "step $_" }; Write-Error "on the error stream"; exit 7', cwd: tmp });
    must(/Started job 1/.test(s), s);
    const running = t.jobStatus({ id: 1 });
    must(/running for/.test(running), `right after starting: ${running}`);
    await new Promise((r) => setTimeout(r, 5000));
    const st = t.jobStatus({ id: 1 });
    must(/ended .* exit code 7/.test(st) && /step 3/.test(st) && /on the error stream/.test(st) && !/CLIXML/.test(st), st);
    // A long one, stopped: it and everything it started.
    await t.startJob({ name: 'long', command: 'Start-Sleep -Seconds 120', cwd: tmp });
    const stopped = await t.stopJob({ id: 2 });
    await new Promise((r) => setTimeout(r, 500));
    must(/Stopped job 2/.test(stopped) && /killed/.test(t.jobStatus({ id: 2 })), `${stopped} / ${t.jobStatus({ id: 2 })}`);
    return `${st.split('\n')[0]}; job 2 ${t.jobStatus({ id: 2 }).split('\n')[0].split(': ')[1]}`;
  }),
  check('model turn with a tool (OpenRouter)', async () => {
    const started = Date.now();
    let first = 0;
    const r = await turn({ text: 'Jarvis, how much free space is on the C drive? Check it.', where: 'voice', voice: true, onSentence: () => { first ||= Date.now() - started; } });
    must(r.actions.length > 0, `no tool ran; said: ${r.text}`);
    must(r.text, 'said nothing');
    return `${r.actions.map((a) => a.tool).join(', ')} -> "${r.text}" (first sentence ${first} ms)`;
  }),
  check('model turn, no tool (speed)', async () => {
    const started = Date.now();
    let first = 0;
    const r = await turn({ text: 'Jarvis, say hello in a few words.', where: 'voice', voice: true, onSentence: () => { first ||= Date.now() - started; } });
    must(r.text, 'said nothing');
    return `"${r.text}" first sentence ${first} ms, whole ${Date.now() - started} ms`;
  }),
  check(`voice ${config.voiceId} -> Groq hearing`, async () => {
    const line = 'Jarvis, start the shared training run.';
    const s = speak(line);
    await s.ready;
    const clip = await s.whole;
    const pcm = await webmToPcm48kMono(clip);
    const heard = await hear(pcm);
    must(/shared training/i.test(heard), `heard "${heard}"`);
    return `${(clip.length / 1024).toFixed(0)} KB clip, ${(pcm.length / 96000).toFixed(1)} s, heard "${heard}"`;
  }),
  check('web_search (Tavily)', async () => { const s = await r.webSearch({ query: 'EleutherAI Pythia model suite' }); must(/^Answer:/.test(s) && /https?:\/\//.test(s), s.slice(0, 300)); return s.split('\n')[0].slice(0, 160); }),
  check('read_page (Tavily extract)', async () => { const s = await r.readPage({ url: 'https://github.com/EleutherAI/pythia' }); must(s.length > 2000 && /pythia/i.test(s), s.slice(0, 300)); return `${s.length} characters, ${s.split('\n')[0]}`; }),
  check('paper_search (arXiv + OpenAlex + Semantic Scholar)', async () => {
    const s = await r.paperSearch({ query: 'Pythia suite analyzing large language models across training and scaling' });
    must(/2304\.01373/.test(s), s.slice(0, 600));
    const n = (s.match(/^\d+\. /gm) ?? []).length;
    return `${n} papers; first: ${s.split('\n')[0].slice(0, 120)}${/Not answering/.test(s) ? ` | ${s.split('(Not answering this time: ')[1]}` : ''}`;
  }),
  check('read_paper (the Pythia paper, from its PDF)', async () => {
    const p1 = await r.readPaper({ id: '2304.01373' });
    const p2 = await r.readPaper({ id: '2304.01373', part: 2 });
    must(/part 1 of \d+/.test(p1) && /Pythia/.test(p1) && /part 2 of/.test(p2), p1.slice(0, 300));
    return p1.split('\n')[0];
  }),
  check('github: repo, tree, file, code search (the gh login)', async () => {
    const repo = await r.github({ action: 'repo', repo: 'EleutherAI/pythia' });
    const tree = await r.github({ action: 'tree', repo: 'EleutherAI/pythia' });
    const file = await r.github({ action: 'file', repo: 'EleutherAI/pythia', path: 'README.md' });
    const code = await r.github({ action: 'search_code', query: 'GPTNeoXForCausalLM repo:EleutherAI/pythia' });
    const issues = await r.github({ action: 'search_issues', query: 'repo:EleutherAI/pythia checkpoint' });
    must(/★/.test(repo) && /entries/.test(tree) && /Pythia/i.test(file) && /files\./.test(code) && /issues and pull requests/.test(issues), [repo, tree, code, issues].map((x) => x.slice(0, 120)).join(' / '));
    return `${repo.split('\n')[3]}; ${tree.split('\n')[2]}; code search ${code.split('\n')[0]}; ${issues.split('\n')[0]}`;
  }),
  check('hears the room: answers from what someone else said', async () => {
    const memory = await import('../src/memory.js');
    memory.roomLine('Chris', 'My new GPU is an RTX 5080 and I paid nine hundred dollars for it.');
    memory.roomLine('Travis', 'Nice, that is a good deal.');
    const res = await turn({ text: 'Jarvis, what card did Chris just say they bought, and what did they pay?', where: 'voice', voice: true, onSentence: () => {} });
    must(/5080/.test(res.text) && /(900|nine hundred)/i.test(res.text), `said: ${res.text}`);
    return res.text;
  }),
  check('answers a line without their name, then recalls it from memory (no file search)', async () => {
    const memory = await import('../src/memory.js');
    memory.roomLine('Andrew', 'I think the laptop fan is broken again.');
    await turn({ text: 'My coder rewrote my whole training script without asking me first.', where: 'voice', voice: true, onSentence: () => {} });
    const res = await turn({ text: 'What did I just get done saying, and what did Andrew say before that?', where: 'voice', voice: true, onSentence: () => {} });
    must(!res.actions.length, `went to tools: ${res.actions.map((a) => a.tool).join(', ')}`);
    must(/training script|rewrote|coder/i.test(res.text) && /fan|laptop/i.test(res.text), `said: ${res.text}`);
    const logs = await turn({ text: "It's in your chat logs. Look at your chat logs: what did I say about my coder?", where: 'voice', voice: true, onSentence: () => {} });
    must(!logs.actions.length, `went to tools for their own chat log: ${logs.actions.map((a) => a.tool).join(', ')}`);
    must(/training script|rewrote|without asking/i.test(logs.text), `said: ${logs.text}`);
    return `${res.text.replace(/\s+/g, ' ').slice(0, 160)} | logs: ${logs.text.replace(/\s+/g, ' ').slice(0, 120)}`;
  }),
  check('model turn uses paper_search', async () => {
    const res = await turn({ text: 'Jarvis, find research papers on fine-tuning Pythia models. Just the top three titles.', where: 'text' });
    must(res.actions.some((a) => a.tool === 'paper_search'), `tools: ${res.actions.map((a) => a.tool).join(', ') || 'none'}; said ${res.text}`);
    return `${res.actions.map((a) => a.tool).join(', ')} -> ${res.text.replace(/\s+/g, ' ').slice(0, 200)}`;
  }),
  check('talking over them: only two or more real words cut them off', async () => {
    const { wordCount } = await import('../src/voice/call.js');
    const { config: c } = await import('../src/config.js');
    must(c.voice.cutMs === 1500, `the cut waits ${c.voice.cutMs} ms`);
    const heardOf = async (line) => { const s = speak(line); await s.ready; return hear(await webmToPcm48kMono(await s.whole)); };
    const [one, two, silence] = await Promise.all([heardOf('Hmm.'), heardOf('Hold on, wait a second.'), hear(Buffer.alloc(48000 * 2 * 2))]);
    must(wordCount(one) < 2 && wordCount(two) >= 2 && wordCount(silence) === 0, `"${one}" ${wordCount(one)} / "${two}" ${wordCount(two)} / silence "${silence}"`);
    return `after 1.5 s: "${one || '(nothing)'}" ${wordCount(one)} word(s), no cut; silence 0 words, no cut; "${two}" ${wordCount(two)} words, cut`;
  }),
  check('backup ear: local Whisper hears the owner when Groq can\'t', async () => {
    const { transcribeLocal, loadWhisper } = await import('../src/voice/whisper-local.js');
    const { clean } = await import('../src/voice/hearing.js');
    const t0 = Date.now();
    await loadWhisper();
    const loadMs = Date.now() - t0;
    const s = speak('Jarvis, what do you think about the pressure system?');
    await s.ready;
    const pcm = await webmToPcm48kMono(await s.whole);
    const t1 = Date.now();
    const heard = clean(await transcribeLocal(pcm));
    must(/pressure system/i.test(heard), `heard "${heard}"`);
    return `loaded in ${loadMs} ms; ${(pcm.length / 96000).toFixed(1)} s of speech heard in ${Date.now() - t1} ms: "${heard}"`;
  }),
]);

// The pressure (mind.js), once the turns above are done, so its own turn doesn't land in their conversation.
await Promise.all([
  check('pressure: lines read by meaning (intake: NVIDIA, Groq when NVIDIA throttles) move their pressure and their temperature', async () => {
    const mind = await import('../src/mind.js');
    const memory = await import('../src/memory.js');
    const before = mind.reading();
    const n = mind.PRESS.s.lines.length;
    const { reader } = await import('../src/intake.js');
    memory.roomLine('Dale', 'Jarvis, you are completely useless, you never listen to a single thing I say, I am sick of you!');
    const until = Date.now() + 240_000; // behind every line the checks above sent, on free readers that throttle
    while (mind.PRESS.s.last_intake?.speaker !== 'Dale' && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
    must(mind.PRESS.s.last_intake?.speaker === 'Dale', `Dale's line never reached the pressure (${mind.PRESS.s.lines.length - n} lines in)`);
    const sig = mind.PRESS.s.last_intake.sig;
    must(Object.keys(sig).length > 0, `the intake read nothing: ${JSON.stringify(mind.PRESS.s.last_intake)}`);
    const after = mind.reading();
    must(after.tension > before.tension && after.temperature > before.temperature, `tension ${before.tension} -> ${after.tension}, temperature ${before.temperature} -> ${after.temperature}; read as ${JSON.stringify(sig)}`);
    return `temperature ${before.temperature} -> ${after.temperature} (pressure ${before.pressure.toFixed(3)} -> ${after.pressure.toFixed(3)}, tension ${before.tension.toFixed(2)} -> ${after.tension.toFixed(2)}); read by ${reader()} as ${JSON.stringify(sig)}`;
  }),
  check('pressure: heartbeat, and a journal entry written at their live temperature (OpenRouter)', async () => {
    const mind = await import('../src/mind.js');
    const want = await mind.beat();
    must(mind.PRESS.s.temperature && mind.PRESS.s.temps.length > 0, 'the heartbeat kept no temperature');
    const rec = await mind.act({ want: 'self_ponder', doing: 'journal', sentences: [1, 2] });
    must(rec?.text?.startsWith('About who I am:') && rec.temperature >= 0.35 && rec.temperature <= 1, JSON.stringify(rec));
    must(/About who I am/.test(mind.mindTool({ action: 'journal', n: 1 })) && /Temperature now/.test(mind.mindTool({ action: 'temperature' })), 'the mind tool');
    return `heartbeat ${want ? `fired ${want.want} (${want.doing})` : 'no want'}; journal at ${rec.temperature}: "${rec.text.slice(0, 140)}"`;
  }),
  check('model turn written at their live temperature, their mood in the prompt', async () => {
    const mind = await import('../src/mind.js');
    const res = await turn({ text: 'Jarvis, what is your sampling temperature right now? Check it.', where: 'text' });
    must(res.temps.length > 0 && res.temps.every((t) => t >= 0.35 && t <= 1), `temperatures sent: ${JSON.stringify(res.temps)}`);
    must(res.actions.some((a) => a.tool === 'mind'), `tools: ${res.actions.map((a) => a.tool).join(', ') || 'none'}; said ${res.text}`);
    return `sent at ${res.temps.join(', ')}; inside: ${res.inside ? res.inside.split('\n').slice(1).join(' | ') : '(nothing strong)'}; said: ${res.text.replace(/\s+/g, ' ').slice(0, 160)} (now ${mind.temperature()})`;
  }),
  check('Discord login (no replies)', async () => {
    const { Client, GatewayIntentBits } = await import('discord.js');
    const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildVoiceStates] });
    try {
      await new Promise((resolve, reject) => { client.once('clientReady', resolve); client.login(config.token).catch(reject); setTimeout(() => reject(new Error('no ready in 20 s')), 20_000); });
      const guild = await client.guilds.fetch(config.guildId);
      const owner = await guild.members.fetch(config.ownerIds[0]);
      return `${client.user.tag} in ${guild.name}; owner ${owner.displayName}${owner.voice.channel ? `, in voice: ${owner.voice.channel.name}` : ''}`;
    } finally { await client.destroy(); }
  }),
]);

async function webmToPcm48kMono(clip) {
  const prism = (await import('prism-media')).default;
  const OpusScript = (await import('opusscript')).default;
  const { Readable } = await import('node:stream');
  const dec = new OpusScript(48000, 1, OpusScript.Application.VOIP);
  const out = [];
  // The voice is Fish Audio (Ogg Opus) or a Microsoft neural voice (WebM Opus): the clip is decoded by what it is.
  const demuxName = clip.subarray(0, 4).toString('latin1') === 'OggS' ? 'OggDemuxer' : 'WebmDemuxer';
  await new Promise((resolve, reject) => {
    const demux = new prism.opus[demuxName]();
    demux.on('data', (packet) => { try { out.push(Buffer.from(dec.decode(packet))); } catch {} });
    demux.on('end', resolve).on('error', reject);
    Readable.from([clip]).pipe(demux);
  });
  dec.delete();
  return Buffer.concat(out);
}

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  (${r.ms} ms)\n      ${String(r.detail).replace(/\n/g, '\n      ')}`);
(await import('../src/memory-db.js')).close();
rmSync(tmp, { recursive: true, force: true });
process.exit(results.every((r) => r.ok) ? 0 : 1);
