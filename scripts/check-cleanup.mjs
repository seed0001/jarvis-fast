// Live check of cleaning up and moving messages (moderation.js clear and move_messages) on Travis's real server, in two
// throwaway channels made for it and deleted at the end: a channel of more than 100 messages cleared all the way back
// (pinned kept, then force), the one-by-one delete Discord needs for messages older than 14 days (every message taken
// as old here, since old ones can't be made), and messages with a file moved to another channel.
//   node scripts/check-cleanup.mjs
import { mkdtempSync, copyFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-cleanup-'));
copyFileSync(path.join(ROOT, 'data', 'system.md'), path.join(tmp, 'system.md'));
process.env.JARVIS_DATA_DIR = tmp;

const { config } = await import('../src/config.js');
const { moderate, isHomeGuild, _test } = await import('../src/moderation.js');
const { Client, GatewayIntentBits } = await import('discord.js');

const results = [];
const check = async (name, fn) => {
  const started = Date.now();
  try { results.push({ name, ok: true, ms: Date.now() - started, detail: await fn() }); }
  catch (err) { results.push({ name, ok: false, ms: Date.now() - started, detail: err.message }); }
};
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
await new Promise((resolve, reject) => { client.once('clientReady', resolve); client.login(config.token).catch(reject); setTimeout(() => reject(new Error('no ready in 20 s')), 20_000); });
const guild = client.guilds.cache.find((g) => isHomeGuild(g));
const run = (args) => moderate({ reason: 'cleanup check', ...args }, { client, guild, channel: null });

const stamp = Date.now().toString(36);
const A = `jarvis-check-a-${stamp}`, B = `jarvis-check-b-${stamp}`;
let a, b, hook;
const count = async (ch) => { let n = 0, before; for (;;) { const p = await ch.messages.fetch({ limit: 100, ...(before && { before }) }); n += p.size; if (p.size < 100) return n; before = p.last().id; } };
// Posted through a webhook: Discord lets it post faster than the bot itself.
const fill = async (n, label) => { for (let i = 1; i <= n; i++) await hook.send({ content: `${label} ${i}`, username: 'check' }); };

try {
  await check('two throwaway channels made', async () => {
    must(/Made/i.test(await run({ action: 'create_channel', name: A, type: 'text' })), 'A');
    must(/Made/i.test(await run({ action: 'create_channel', name: B, type: 'text' })), 'B');
    await guild.channels.fetch();
    a = guild.channels.cache.find((c) => c.name === A); b = guild.channels.cache.find((c) => c.name === B);
    must(a && b, 'channels not found');
    hook = await a.createWebhook({ name: 'jarvis-check' });
    return `${A}, ${B}`;
  });

  await check('clear all: past 100 messages, pinned kept, then force', async () => {
    await fill(110, 'msg');
    const pin = (await a.messages.fetch({ limit: 1 })).first();
    await pin.pin();
    const before = await count(a);
    const r1 = await run({ action: 'clear', channel: A, all: true });
    const left1 = await count(a);
    must(/Deleted 1\d\d /.test(r1) && /Kept 1 pinned/.test(r1) && left1 <= 2, `${r1} / left ${left1}`); // the pin notice is a system message
    const r2 = await run({ action: 'clear', channel: A, all: true, force: true });
    const left2 = await count(a);
    must(left2 === 0, `${r2} / left ${left2}`);
    return `${before} messages: "${r1}" then force: "${r2}"`;
  });

  await check('old messages: deleted one by one (every message taken as old)', async () => {
    await fill(12, 'old');
    const { msgs } = await _test.collect(a, { count: 0 });
    const r = await _test.deleteAll(a, msgs, () => {}, 0);
    const left = await count(a);
    must(r.deleted === 12 && !r.failed && left === 0, `${JSON.stringify(r)} / left ${left}`);
    return `12 deleted one at a time, none failed`;
  });

  await check('move_messages: 4 messages with a file, to the other channel', async () => {
    await fill(3, 'move');
    await hook.send({ content: 'move with file', username: 'check', files: [{ attachment: Buffer.from('hello from the check'), name: 'note.txt' }] });
    const r = await run({ action: 'move_messages', channel: A, to: B, all: true });
    const inA = await count(a);
    const got = [...(await b.messages.fetch({ limit: 20 })).values()].reverse();
    const file = got.find((m) => m.attachments.size);
    must(/Moved 4 of 4/.test(r) && inA === 0 && got.length === 4 && file?.attachments.first().name === 'note.txt' && got[0].content.startsWith('move 1') && got[0].author.username === 'check', `${r} / A ${inA} / B ${got.map((m) => `${m.author.username}: ${m.content.split('\n')[0]}`).join(' | ')}`);
    return `${r} (in order, under the writer's name, file kept)`;
  });
} finally {
  for (const name of [A, B]) if (guild.channels.cache.find((c) => c.name === name)) await run({ action: 'delete_channel', channel: name }).catch(() => {});
  await guild.channels.fetch();
  results.push({ name: 'throwaway channels deleted', ok: ![A, B].some((n) => guild.channels.cache.find((c) => c.name === n)), ms: 0, detail: `${A}, ${B}` });
  client.destroy();
}

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} (${r.ms} ms)\n      ${r.detail}`);
console.log(`\n${results.filter((r) => r.ok).length} of ${results.length} passed`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
