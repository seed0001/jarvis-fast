// Live check of the server tools (src/moderation.js) against Travis's real Discord server, in a throwaway data folder:
// what the bot is allowed to do there, every channel read, a channel made, posted in, read back, a message deleted and
// the channel removed again (it exists for a few seconds), the gate's tiers, and one real model turn that reads a channel.
// Nobody is warned, timed out, kicked or banned by this check.
//   node scripts/check-server.mjs
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-check-'));
copyFileSync(path.join(ROOT, 'data', 'system.md'), path.join(tmp, 'system.md'));
process.env.JARVIS_DATA_DIR = tmp;

const { config } = await import('../src/config.js');
const { moderate, isHomeGuild, ACTIONS, LOOK_ONLY } = await import('../src/moderation.js');
const reflex = await import('../src/reflex.js');
const { TOOLS } = await import('../src/tools.js');
const { Client, GatewayIntentBits, PermissionFlagsBits } = await import('discord.js');

const results = [];
const check = async (name, fn) => {
  const started = Date.now();
  try { const detail = await fn(); results.push({ name, ok: true, ms: Date.now() - started, detail }); }
  catch (err) { results.push({ name, ok: false, ms: Date.now() - started, detail: err.message }); }
};
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
await new Promise((resolve, reject) => { client.once('clientReady', resolve); client.login(config.token).catch(reject); setTimeout(() => reject(new Error('no ready in 20 s')), 20_000); });
const guild = client.guilds.cache.find((g) => isHomeGuild(g));
const ctx = { client, guild, channel: null };
const run = (args) => moderate(args, ctx);

await Promise.all([
  check('the tool is offered to the model, with every action', async () => {
    const tool = TOOLS.find((t) => t.function.name === 'moderate');
    must(tool, 'moderate is not in TOOLS');
    must(tool.function.parameters.properties.action.enum.length === ACTIONS.length, 'actions');
    return `${ACTIONS.length} actions (${LOOK_ONLY.size} that only look)`;
  }),
  check('the server is Travis\'s, and what the bot may do in it', async () => {
    must(guild, 'the bot is in no server Travis owns');
    const me = guild.members.me;
    const info = await run({ action: 'server_info' });
    must(!/^Error/.test(info), info);
    const needed = ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'ManageMessages', 'ManageChannels', 'ManageRoles', 'KickMembers', 'BanMembers', 'ModerateMembers', 'ManageNicknames', 'MoveMembers', 'MuteMembers', 'DeafenMembers', 'ManageGuild', 'ViewAuditLog', 'ManageThreads', 'ManageWebhooks', 'ManageEvents', 'ManageGuildExpressions', 'CreateInstantInvite'];
    const missing = needed.filter((p) => !me.permissions.has(PermissionFlagsBits[p]));
    must(!missing.length, `the bot's role lacks: ${missing.join(', ')}`);
    const others = [...guild.roles.cache.values()].filter((r) => r.id !== guild.id && r.position > me.roles.highest.position).map((r) => r.name);
    return `${info.split('\n').slice(0, 1).join('')}; ${info.split('\n').slice(-2).join(' ')}${others.length ? ` Roles above the bot's own (it can't act on their holders): ${others.join(', ')}.` : ' No role is above the bot\'s own.'}`;
  }),
  check('every channel: listed, seen, and its last messages read (read_messages all)', async () => {
    const channels = await run({ action: 'list_channels' });
    const all = await run({ action: 'read_messages', channel: 'all', count: 3 });
    must(!/^Error/.test(all), all);
    must(!/Could not read:/.test(all), all.split('\n').pop());
    const readable = [...guild.channels.cache.values()].filter((c) => c.messages?.fetch);
    return `${channels.split('\n').length} lines of channels; ${readable.length} channels with messages, all readable; ${(all.match(/\(message \d+\)/g) ?? []).length} messages read`;
  }),
  check('history: one channel read back, then further back from there', async () => {
    const busiest = [...guild.channels.cache.values()].filter((c) => c.messages?.fetch && c.lastMessageId && c.isTextBased() && !c.isVoiceBased()).sort((a, b) => (BigInt(b.lastMessageId) > BigInt(a.lastMessageId) ? 1 : -1))[0];
    must(busiest, 'no channel with a message in it');
    const first = await run({ action: 'read_messages', channel: busiest.id, count: 150 });
    must(/oldest first/.test(first), first.slice(0, 300));
    const n = (first.match(/\(message \d+\)$/gm) ?? []).length;
    const before = /before: (\d+)/.exec(first)?.[1];
    const earlier = await run({ action: 'read_messages', channel: busiest.id, count: 5, before });
    must(!/^Error/.test(earlier), earlier);
    return `#${busiest.name}: ${n} messages read back in one go (past Discord's 100 a page: ${n > 100 ? 'yes' : `the channel only has ${n}`}); before that: ${/Nothing earlier/.test(earlier) ? 'nothing earlier' : `${(earlier.match(/\(message \d+\)$/gm) ?? []).length} more`}`;
  }),
  check('looking: roles, members, bans, audit log, invites, events, webhooks, AutoMod, emojis', async () => {
    const out = {};
    for (const action of ['list_roles', 'list_members', 'bans', 'audit_log', 'list_invites', 'list_events', 'list_webhooks', 'list_automod', 'list_emojis', 'warnings', 'log']) {
      out[action] = await run({ action });
      must(!/^Error/.test(out[action]), `${action}: ${out[action]}`);
    }
    const owner = await run({ action: 'member_info', user: config.ownerIds[0] });
    must(/Roles:/.test(owner), owner);
    return `${out.list_roles.split('\n').length} roles; ${out.list_members.split(':')[0]}; ${out.bans.split('\n').length === 1 && /Nobody/.test(out.bans) ? 'nobody banned' : `${out.bans.split('\n').length} banned`}; audit log ${out.audit_log.split('\n').length} entries`;
  }),
  check('acting: a channel made, posted in, read, pinned, a message deleted, cleared, locked, removed', async () => {
    const name = `jarvis-check-${Date.now().toString(36)}`;
    const steps = [];
    const step = async (args, want) => { const r = await run({ reason: 'live check of the server tools', ...args }); must(want.test(r), `${args.action}: ${r}`); steps.push(args.action); return r; };
    await step({ action: 'create_channel', name, topic: 'live check, removed in a few seconds' }, /^Made the text/);
    try {
      await step({ action: 'post', channel: name, text: 'First line of the live check.' }, /^Posted in/);
      await step({ action: 'post', channel: name, text: 'Second line of the live check.' }, /^Posted in/);
      const read = await step({ action: 'read_messages', channel: name }, /2 messages in/);
      const ids = [...read.matchAll(/\(message (\d+)\)/g)].map((m) => m[1]);
      await step({ action: 'pin', channel: name, message_id: ids[0] }, /^Pinned/);
      await step({ action: 'unpin', channel: name, message_id: ids[0] }, /^Unpinned/);
      await step({ action: 'delete_message', channel: name, message_id: ids[1] }, /^Deleted that message/);
      await step({ action: 'slowmode', channel: name, minutes: 1 }, /Slowmode in/);
      await step({ action: 'lock', channel: name }, /^Locked/);
      await step({ action: 'unlock', channel: name }, /^Unlocked/);
      await step({ action: 'edit_channel', channel: name, topic: 'changed' }, /^Updated/);
      await step({ action: 'clear', channel: name, count: 10 }, /^Deleted \d+ message/);
    } finally {
      await step({ action: 'delete_channel', channel: name }, /^Deleted #/);
    }
    must(!guild.channels.cache.some((c) => c.name === name), 'the check channel is still there');
    return `${steps.join(', ')}; the channel is gone again`;
  }),
  check('a name that does not match is never acted on; the owner and the bot are never moderated', async () => {
    const none = await run({ action: 'timeout', user: 'zzqx-nobody-by-this-name', minutes: 1 });
    const owner = await run({ action: 'kick', user: config.ownerIds[0] });
    const self = await run({ action: 'ban', user: client.user.id });
    must(/^Error: couldn't find/.test(none) && /owns the server/.test(owner) && /the bot itself/.test(self), [none, owner, self].join(' / '));
    return 'unknown name refused; the owner refused; the bot itself refused';
  }),
  check('the gate: orders go straight through, the five that cannot be taken back ask first', async () => {
    const tiers = Object.fromEntries(ACTIONS.map((a) => [a, reflex.tierOf('moderate', { action: a })]));
    const ask = ACTIONS.filter((a) => tiers[a] === 'high');
    must(ask.sort().join() === ['ban', 'clear', 'delete_channel', 'delete_role', 'kick'].join(), `asks: ${ask.join(', ')}`);
    must(ACTIONS.every((a) => tiers[a] === 'high' || tiers[a] === 'safe'), 'a tier');
    const said = [];
    const refused = await reflex.gate('moderate', { action: 'ban', user: 'Someone', reason: 'check' }, {});
    must(!refused.allowed, 'a ban ran with nobody to ask');
    const asked = reflex.gate('moderate', { action: 'ban', user: 'Someone', reason: 'check' }, { place: 'text:check', say: (t) => said.push(t) });
    await new Promise((r) => setTimeout(r, 50));
    must(reflex.answer('text:check', 'no'), 'the question was not waiting');
    const denied = await asked;
    must(!denied.allowed && /ban Someone from the server/.test(said[0] ?? ''), `${JSON.stringify(denied)} / ${said[0]}`);
    const through = await reflex.gate('moderate', { action: 'timeout', user: 'Someone', minutes: 5 }, {});
    const look = await reflex.gate('moderate', { action: 'read_messages', channel: 'general' }, {});
    must(through.allowed && look.allowed, 'an ordinary order was held');
    return `asks first: ${ask.join(', ')} (asked as: "${said[0]}"); everything else runs at once`;
  }),
]);

// One real model turn, with the tool wired the way index.js wires it.
await check('model turn: asked what was posted in a channel, they read it with moderate', async () => {
  const { turn, setDiscordTools } = await import('../src/brain.js');
  setDiscordTools({ moderate: (args) => run(args) });
  const busiest = [...guild.channels.cache.values()].filter((c) => c.messages?.fetch && c.lastMessageId && c.isTextBased() && !c.isVoiceBased()).sort((a, b) => (BigInt(b.lastMessageId) > BigInt(a.lastMessageId) ? 1 : -1))[0];
  const res = await turn({ text: `Jarvis, read me the last three messages posted in the ${busiest.name} channel.`, where: 'text' });
  const used = res.actions.filter((a) => a.tool === 'moderate');
  must(used.some((a) => a.args.action === 'read_messages' && !/^Error/.test(String(a.result))), `tools: ${res.actions.map((a) => `${a.tool}(${JSON.stringify(a.args)}) -> ${String(a.result).slice(0, 120)}`).join(' | ') || 'none'}; said ${res.text}`);
  return `${used.map((a) => `moderate ${a.args.action} ${a.args.channel ?? ''}`).join(', ')} -> ${res.text.replace(/\s+/g, ' ').slice(0, 200)}`;
});

await client.destroy();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  (${r.ms} ms)\n      ${String(r.detail).replace(/\n/g, '\n      ')}`);
(await import('../src/memory-db.js')).close();
rmSync(tmp, { recursive: true, force: true });
process.exit(results.every((r) => r.ok) ? 0 : 1);
