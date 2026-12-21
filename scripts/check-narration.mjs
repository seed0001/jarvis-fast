// Check that a voice reply doesn't say its steps out loud ("Let me check...") between tool calls, and that a plain
// answer still starts speaking while it is being written (2026-12-20). Real model, real tool (lists a real folder).
//   node scripts/check-narration.mjs
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { reply } = await import('../src/llm.js');
const { persona } = await import('../src/self.js');

const SYSTEM = [
  persona(),
  'You run on Travis\'s Windows PC and have full control of it through your tools. Do what they say at once, with the tools.',
  'Don\'t narrate your steps. Never say "Let me check...", "Now let me...", "First I\'ll..." between tool calls: at most one short line that you\'re on it, then do the whole job with the tools and speak again only with the result.',
  'This is a voice call: what you write is spoken. No markdown, no lists, no file paths read out unless they ask.',
].join('\n\n');
const tools = [{ type: 'function', function: { name: 'list_dir', description: 'List the files in a folder on this PC.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } }];
const runTool = async (name, args) => { try { return readdirSync(args.path).join('\n') || '(empty)'; } catch (err) { return `Error: ${err.message}`; } };
const SAYS_STEP = /\b(let me|now i'll|first i'll|i'm going to|i'll (?:check|look|pull|list|open|see|get|grab))\b/i;

let bad = 0;
const must = (ok, what) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };

async function run(line) {
  const spoken = [];
  let firstAt = 0;
  const started = Date.now();
  const r = await reply([{ role: 'system', content: SYSTEM }, { role: 'user', content: `Travis: ${line}` }], {
    tools, runTool, temperature: 0.6,
    onSentence: (s) => { if (!firstAt) firstAt = Date.now() - started; spoken.push(s); },
  });
  return { ...r, spoken, firstAt, ms: Date.now() - started };
}

const jobs = [
  'Jarvis, look in C:\\Bots\\jarvis-fast\\config and the C:\\Bots\\jarvis-fast\\scripts folder and tell me how many files are in each.',
  'Jarvis, check what is in C:\\Bots\\jarvis-fast\\docs, then tell me which one sounds like setup help.',
  'Jarvis, see what files are in C:\\Bots\\jarvis-fast\\gui and tell me roughly what that folder is for.',
];
const results = await Promise.all(jobs.map(run));
results.forEach((r, i) => {
  console.log(`\n[tool job ${i + 1}] tools: ${r.actions.map((a) => a.tool).join(', ')} | spoken: ${r.spoken.join(' ').slice(0, 300)}`);
  must(r.actions.length > 0, 'a tool ran');
  must(r.spoken.length > 0, 'the answer was said');
  must(!r.spoken.some((s) => SAYS_STEP.test(s)), 'no step was said out loud');
  must(!SAYS_STEP.test(r.text), 'no step kept in the reply text');
});

// A plain answer, no tool: the first sentence goes out before the whole answer is written.
const chats = await Promise.all([
  'Jarvis, in a few sentences, why do people like turtles so much?',
  'Jarvis, tell me in three or four sentences what makes a good cup of coffee.',
].map(run));
chats.forEach((r, i) => {
  console.log(`\n[chat ${i + 1}] first sentence at ${r.firstAt} ms of ${r.ms} ms | ${r.spoken.length} sentences | tools: ${r.actions.map((a) => `${a.tool} ${JSON.stringify(a.args)}`).join(', ') || 'none'}`);
  must(r.spoken.length > 1, 'several sentences said');
  // (The model sometimes looks something up first, here and in real use; then the streaming test doesn't apply.)
  if (!r.actions.length) must(r.firstAt > 0 && r.firstAt < r.ms - 150, 'first sentence said while the rest was still being written');
});

console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
