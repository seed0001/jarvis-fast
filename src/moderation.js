import { appendFileSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  PermissionFlagsBits, ChannelType, AuditLogEvent, GuildVerificationLevel, GuildScheduledEventEntityType, GuildScheduledEventPrivacyLevel,
  AutoModerationRuleEventType, AutoModerationRuleTriggerType, AutoModerationActionType,
} from 'discord.js';
import { config, DATA_DIR, ROOT, OWNER, NAME } from './config.js';
import { log } from './log.js';

// Running Travis's Discord server: the workshop Jarvis's moderate tool, here in full (Travis, 2026-12-04: "total access
// to the Discord server, every channel, allow [them] to moderate the Discord server, every moderation task, also allow [them]
// to read previous messages"). Warnings, kick, ban, timeouts, roles, voice, channels, messages, invites, the log and
// the spam guard, and everything else a server has: nicknames, member info, whole voice channels moved or emptied,
// channel categories, order and permissions, locking, threads, roles edited, pins, posting in any channel, server
// settings and icon, emojis and stickers, scheduled events, webhooks, AutoMod rules, the audit log and the ban list,
// and reading back what was posted in any channel or all of them.
//
// The rules: any server the bot is in, the owner's own or not (what the bot's role there allows); a name that doesn't match exactly
// is never acted on (the closest names come back to ask about); nobody moderates the server's owner, and Jarvis never
// acts on themselves. Every change is one line in data/moderation.jsonl: when, who asked, what, on whom, why. What Discord
// doesn't let the bot do (a permission it hasn't been given, a role above its own) comes back saying exactly which.

export const LOOK_ONLY = new Set(['server_info', 'list_channels', 'list_roles', 'list_members', 'member_info', 'warnings', 'log', 'bans', 'list_invites', 'list_events', 'list_webhooks', 'list_automod', 'audit_log', 'list_emojis', 'read_messages']);
const LOG = () => path.join(DATA_DIR, 'moderation.jsonl');
const WARN_FILE = () => path.join(DATA_DIR, 'warnings.json');
// A warning goes stale after this long, so a kick months later can't ride on an old warning.
const WARN_TTL_MS = 30 * 864e5;

// A server Travis owns.
export const isHomeGuild = (guild) => Boolean(guild?.ownerId) && config.ownerIds.map(String).includes(String(guild.ownerId));

// ---- Warnings and the log ----

function readWarnings() {
  if (!existsSync(WARN_FILE())) return {};
  try { return JSON.parse(readFileSync(WARN_FILE(), 'utf8')) ?? {}; } catch { return {}; }
}
function writeWarnings(all) {
  try { writeFileSync(`${WARN_FILE()}.tmp`, JSON.stringify(all, null, 2)); renameSync(`${WARN_FILE()}.tmp`, WARN_FILE()); } catch {}
}
export function warningsFor(guildId, userId) {
  const all = readWarnings();
  const key = `${guildId}:${userId}`;
  const w = all[key];
  if (!w) return null;
  if (Date.now() - w.ts > WARN_TTL_MS) { delete all[key]; writeWarnings(all); return null; }
  return w;
}
const warningCount = (guildId) => Object.entries(readWarnings()).filter(([k, w]) => k.startsWith(`${guildId}:`) && Date.now() - w.ts <= WARN_TTL_MS).length;
// Every active warning in a server, for Jarvis's window.
export const warningsData = (guildId) => Object.entries(readWarnings()).filter(([k, w]) => k.startsWith(`${guildId}:`) && Date.now() - w.ts <= WARN_TTL_MS).map(([k, w]) => ({ userId: k.split(':')[1], ...w }));
export function clearWarning(guildId, userId) { const all = readWarnings(); delete all[`${guildId}:${userId}`]; writeWarnings(all); }

// The one warning, by DM, or in the channel when their DMs are closed; recorded either way.
export async function deliverWarning(guild, member, reason, by, here) {
  const why = String(reason || '').trim() || 'what you have been doing';
  const sentence = why.replace(/[.!?\s]+$/, '');
  const text = `Hey ${member.displayName} — this is your one warning. ${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}. If you keep this up, you'll be kicked from ${guild.name}.`;
  const dm = await member.send({ content: text, allowedMentions: { parse: [] } }).catch(() => null);
  let where = dm ? 'dm' : 'none';
  if (!dm && here?.isTextBased?.() && here.guild?.id === guild.id) {
    const sent = await here.send({ content: `<@${member.id}> ${text}`, allowedMentions: { users: [member.id] } }).catch(() => null);
    if (sent) where = 'channel';
  }
  const all = readWarnings();
  all[`${guild.id}:${member.id}`] = { name: member.displayName, reason: why, by, ts: Date.now(), delivery: where };
  writeWarnings(all);
  if (where === 'dm') return { where, note: 'by DM' };
  if (where === 'channel') return { where, note: `in #${here.name}` };
  return { where, note: "(though they couldn't be reached: their DMs are closed and nothing could be posted here)" };
}

export function logAction(entry) {
  const line = { ts: new Date().toISOString(), ...entry };
  try { appendFileSync(LOG(), `${JSON.stringify(line)}\n`); } catch {}
  log('moderation', line);
}
export function recentActions(limit = 15) {
  if (!existsSync(LOG())) return [];
  return readFileSync(LOG(), 'utf8').split('\n').filter(Boolean).slice(-limit).map((l) => JSON.parse(l));
}

// ---- Finding things by what Travis calls them ----

// A member by @mention, id, display name or username (exact first, then partial).
export async function findMember(guild, who) {
  const want = String(who ?? '').trim().replace(/^<@!?(\d+)>$/, '$1');
  if (!want) return null;
  if (/^\d{15,}$/.test(want)) return guild.members.fetch(want).catch(() => null);
  const members = await guild.members.fetch().catch(() => guild.members.cache);
  const lower = want.toLowerCase();
  const names = (m) => [m.displayName, m.user.username, m.user.globalName].filter(Boolean).map((n) => n.toLowerCase());
  return members.find((m) => names(m).includes(lower)) ?? members.find((m) => names(m).some((n) => n.includes(lower))) ?? null;
}
function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
// Likely misspellings of what was said, closest first: a suggestion, never a match (acting on the wrong person can't
// be taken back).
function closestMembers(guild, who, limit = 3) {
  const want = String(who ?? '').trim().toLowerCase();
  const allowed = Math.max(2, Math.floor(want.length / 3));
  return [...guild.members.cache.values()]
    .map((m) => ({ name: m.user.username, distance: Math.min(...[m.displayName, m.user.username, m.user.globalName].filter(Boolean).map((n) => editDistance(want, n.toLowerCase()))) }))
    .filter((m) => m.distance <= allowed).sort((a, b) => a.distance - b.distance).slice(0, limit).map((m) => m.name);
}
function memberNotFound(guild, who) {
  const near = closestMembers(guild, who);
  return `Error: couldn't find "${who}" in ${guild.name}.${near.length ? ` Closest names: ${near.join(', ')}. Ask ${OWNER} if one of those is who they mean.` : ''} Use their exact name or @mention.`;
}
const clean = (s) => String(s ?? '').trim().replace(/^<#(\d+)>$/, '$1').replace(/^#/, '').toLowerCase();
// What the assistant hears in voice is a spoken name ("general chat"): spaces match the channel's dashes too.
const same = (a, b) => a === b || a.replace(/[\s_-]+/g, '-') === b.replace(/[\s_-]+/g, '-');
function findChannel(guild, name, fallback) {
  const want = clean(name);
  if (!want) return fallback;
  return guild.channels.cache.find((c) => c.id === want || same(c.name.toLowerCase(), want)) ?? guild.channels.cache.find((c) => c.name.toLowerCase().replace(/[\s_-]+/g, '-').includes(want.replace(/[\s_-]+/g, '-'))) ?? null;
}
function findRole(guild, name) {
  const want = String(name ?? '').trim().replace(/^<@&(\d+)>$/, '$1').replace(/^@/, '').toLowerCase();
  return guild.roles.cache.find((r) => r.id === want || r.name.toLowerCase() === want) ?? null;
}
function findCategory(guild, name) {
  const want = clean(name);
  return guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && (c.id === want || c.name.toLowerCase() === want)) ?? null;
}
const CHANNEL_TYPES = { text: ChannelType.GuildText, voice: ChannelType.GuildVoice, category: ChannelType.GuildCategory, forum: ChannelType.GuildForum, announcement: ChannelType.GuildAnnouncement, stage: ChannelType.GuildStageVoice };
const typeName = (type) => ({ [ChannelType.GuildText]: 'text', [ChannelType.GuildVoice]: 'voice', [ChannelType.GuildCategory]: 'category', [ChannelType.GuildAnnouncement]: 'announcement', [ChannelType.GuildForum]: 'forum', [ChannelType.GuildStageVoice]: 'stage', [ChannelType.PublicThread]: 'thread', [ChannelType.PrivateThread]: 'private thread' }[type] ?? 'channel');
const channelsSorted = (guild) => [...guild.channels.cache.values()].sort((a, b) => a.position - b.position);
function channelSlug(name, type = ChannelType.GuildText) {
  const base = String(name ?? '').trim().replace(/^#/, '');
  if ([ChannelType.GuildVoice, ChannelType.GuildStageVoice, ChannelType.GuildCategory].includes(type)) return base.slice(0, 100);
  return base.replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 100);
}
const isTrue = (v) => v === true || v === 'true';
const label = (c) => (c.type === ChannelType.GuildCategory || c.isVoiceBased?.() ? c.name : `#${c.name}`);
// A permission by its name in plain words ("send messages", "SendMessages", "connect").
const PERMISSIONS = Object.keys(PermissionFlagsBits);
function permission(word) {
  const w = String(word ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const hit = PERMISSIONS.find((p) => p.toLowerCase() === w);
  if (!hit) throw new Error(`"${word}" isn't a Discord permission. They are: ${PERMISSIONS.join(', ')}.`);
  return hit;
}
const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,;]/)).map((s) => String(s).trim()).filter(Boolean);
// A picture for an icon, an emoji or a sticker: a file on this PC, or a web address.
function pictureFrom({ path: p, url }) {
  if (p) {
    const file = path.resolve(ROOT, String(p).replace(/^~(?=$|[\\/])/, process.env.USERPROFILE ?? '~'));
    if (!existsSync(file)) throw new Error(`there's no file ${file}.`);
    return file;
  }
  if (url) { if (!/^https?:\/\//i.test(String(url))) throw new Error(`"${url}" isn't a web address.`); return String(url); }
  throw new Error('Give the picture: a file on this PC (path), or a web address (url).');
}
const when = (d) => (d ? new Date(d).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'short', timeStyle: 'short' }) : '?');
const messageLine = (m) => `[${when(m.createdAt)}] ${m.member?.displayName ?? m.author.globalName ?? m.author.username}${m.author.bot ? ' (bot)' : ''}: ${m.content || ''}${m.attachments?.size ? ` (attached: ${[...m.attachments.values()].map((a) => a.name).join(', ')})` : ''}${!m.content && m.embeds?.length ? ` (embed: ${m.embeds.map((e) => [e.title, e.description].filter(Boolean).join(': ')).join(' | ').slice(0, 400)})` : ''} (message ${m.id})`;

// ---- Cleaning up and moving messages (clear, move_messages) ----
// Found 2026-12-13: clear only looked at the last 100 messages and only took ones under 14 days old (Discord's bulk
// delete refuses older ones), so "clear #announcements" deleted 6 and then said "Nothing to delete" with the older posts
// all still there. Now it goes back through the whole channel: under 14 days old in bulk (100 at a time), older ones one
// by one (Discord allows about one a second). Pinned messages are kept unless force. A big job runs in the background
// and Travis gets a DM when it's done; one channel has one job at a time.
const BULK_AGE = 14 * 864e5 - 10 * 60_000; // a little under 14 days, so none fails at the edge
const SYNC_SLOW = 25; // more than this many one-by-one deletes (or moves) and the job goes to the background
const running = new Map(); // channel id -> what's being done there
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The channel's messages, newest first, as far back as needed: count of them (0 = every one), only member's, only
// older than before, pinned ones left out unless force.
async function collect(t, { count = 0, member = null, before = null, force = false, one = null }) {
  if (one) { const m = await t.messages.fetch(String(one)).catch(() => null); return { msgs: m ? [m] : [], pinned: 0 }; }
  const msgs = [];
  let pinned = 0, cursor = before ? String(before) : undefined;
  for (;;) {
    const page = await t.messages.fetch({ limit: 100, ...(cursor && { before: cursor }) });
    if (!page.size) break;
    for (const m of page.values()) {
      if (member && m.author.id !== member.id) continue;
      if (m.pinned && !force) { pinned++; continue; }
      if (m.system && !m.deletable) continue;
      msgs.push(m);
      if (count && msgs.length >= count) return { msgs, pinned };
    }
    cursor = page.last().id;
    if (page.size < 100) break;
  }
  return { msgs, pinned };
}

// Deletes them: recent ones in bulk, old ones one by one. Returns { deleted, failed }.
// bulkAge: only the cleanup check changes it (0: every message taken as old, so the one-by-one path is tried for real).
async function deleteAll(t, msgs, onProgress = () => {}, bulkAge = BULK_AGE) {
  const recent = msgs.filter((m) => Date.now() - m.createdTimestamp < bulkAge);
  const old = msgs.filter((m) => Date.now() - m.createdTimestamp >= bulkAge);
  let deleted = 0, failed = 0;
  for (let i = 0; i < recent.length; i += 100) {
    const part = recent.slice(i, i + 100);
    try {
      if (part.length === 1) { await part[0].delete(); deleted++; }
      else deleted += (await t.bulkDelete(part, true)).size;
    } catch (err) { log('error', { where: 'clear bulk', channel: t.name, message: err.message }); old.push(...part); }
  }
  for (const m of old) {
    try { await m.delete(); deleted++; } catch (err) { if (err.code !== 10008) { failed++; log('error', { where: 'clear one', channel: t.name, message: err.message }); } else deleted++; }
    if ((deleted + failed) % 50 === 0) onProgress(deleted, failed);
  }
  return { deleted, failed };
}

// A copy of one message in another channel, through a webhook so it shows who wrote it (their name and picture) as
// the original did, with its files and embeds. Returns true when the copy went out.
async function copyOver(hook, m, threadId) {
  const name = (m.member?.displayName ?? m.author.globalName ?? m.author.username).slice(0, 80);
  const files = [...m.attachments.values()].map((a) => ({ attachment: a.url, name: a.name }));
  const embeds = m.embeds.filter((e) => e.data?.type === 'rich').map((e) => e.toJSON()).slice(0, 10);
  const stamp = `-# ${when(m.createdAt)}`;
  const text = m.content ? `${m.content}\n${stamp}` : stamp;
  const chunks = [];
  for (let rest = text; rest; ) { let cut = rest.length <= 2000 ? rest.length : Math.max(rest.lastIndexOf('\n', 2000), rest.lastIndexOf(' ', 2000)); if (cut <= 0) cut = 2000; chunks.push(rest.slice(0, cut)); rest = rest.slice(cut).trimStart(); }
  for (let i = 0; i < chunks.length; i++) {
    const last = i === chunks.length - 1;
    await hook.send({ content: chunks[i], username: name, avatarURL: m.author.displayAvatarURL(), allowedMentions: { parse: [] }, ...(threadId && { threadId }), ...(last && { files, embeds }) });
  }
  return true;
}

// Big jobs: in the background, and Travis is told in a DM when it's done.
async function tellOwner(client, text) {
  for (const id of config.ownerIds) {
    const u = await client?.users?.fetch(id).catch(() => null);
    if (u) { await u.send({ content: text.slice(0, 2000), allowedMentions: { parse: [] } }).catch(() => {}); return; }
  }
}
function background(client, t, what, job) {
  running.set(t.id, what);
  job().then((text) => { log('moderation', { message: text }); return tellOwner(client, `🧹 ${text}`); })
    .catch((err) => { log('error', { where: what, message: err.message }); return tellOwner(client, `🧹 ${what} in #${t.name} failed: ${err.message}`); })
    .finally(() => running.delete(t.id));
}
const minutes = (secs) => (secs < 90 ? 'about a minute' : `about ${Math.round(secs / 60)} minutes`);

// args: { action, user, channel, role, minutes, count, reason, message_id, before, name, type, category, topic, color,
// hoist, mentionable, force, to, position, allow, deny, text, path, url, keywords, on, start, end, location,
// description, verification, code, rule, emoji, sticker, tags, limit }. ctx: { guild, client, channel (where Travis is
// talking), speaker }. Returns a plain message; errors start with "Error:".
export async function moderate(args = {}, ctx = {}) {
  const { action } = args;
  if (action === 'log') {
    const rows = recentActions(Number(args.count) || 15);
    return rows.length ? rows.map((r) => `${r.ts.slice(0, 16).replace('T', ' ')} ${r.action}${r.target ? ` ${r.target}` : ''}${r.channel ? ` #${r.channel}` : ''} by ${r.by}: ${r.reason}`).join('\n') : 'No moderation actions logged yet.';
  }
  const guild = ctx.guild ?? ctx.client?.guilds?.cache?.find((g) => isHomeGuild(g));
  if (!guild) return "Error: there's no server here to run (the bot isn't in a server its owner owns).";
  const me = guild.members.me;
  const reasonGiven = String(args.reason ?? '').trim();
  const why = reasonGiven || 'no reason given';
  const by = ctx.speaker?.name ?? OWNER;
  // Where Travis is talking, when that's a channel of this server (a DM is not a channel to act on).
  const here = ctx.channel?.guild?.id === guild.id ? ctx.channel : null;
  const done = (summary, extra = {}) => { logAction({ action, by, guild: guild.name, reason: why, ...extra }); return summary; };
  const need = (perm, name) => (me.permissions.has(perm) ? null : `Error: the bot doesn't have the "${name}" permission in ${guild.name}. Give its role that permission in Server Settings > Roles (or Administrator), then try again.`);
  const P = PermissionFlagsBits;
  const chan = (fallback = here) => findChannel(guild, args.channel, fallback);
  const noChannel = () => `Error: couldn't find a channel called "${args.channel || '(none given)'}". Channels: ${channelsSorted(guild).filter((c) => c.type !== ChannelType.GuildCategory).map(label).join(', ')}.`;

  switch (action) {
    // ---- Looking ----
    case 'server_info': {
      const tally = { text: 0, voice: 0, categories: 0 };
      for (const c of guild.channels.cache.values()) tally[c.type === ChannelType.GuildCategory ? 'categories' : c.isVoiceBased?.() ? 'voice' : 'text']++;
      const blind = [...guild.channels.cache.values()].filter((c) => c.type !== ChannelType.GuildCategory && !c.viewable).map(label);
      return [`${guild.name} (${guild.id})`, `Owner: <@${guild.ownerId}> · ${guild.memberCount} members · created ${guild.createdAt.toDateString()}`,
        `${tally.text} text, ${tally.voice} voice, ${tally.categories} categories · ${guild.roles.cache.size} roles · ${warningCount(guild.id)} active warning(s)`,
        `Verification: ${GuildVerificationLevel[guild.verificationLevel] ?? guild.verificationLevel} · boost level ${guild.premiumTier}${guild.premiumSubscriptionCount ? ` (${guild.premiumSubscriptionCount} boosts)` : ''}`,
        `The bot ${me.permissions.has(P.Administrator) ? 'is an Administrator: every channel, every moderation action' : `has: ${me.permissions.toArray().join(', ') || 'no permissions'}`}.`,
        blind.length ? `Channels the bot cannot see: ${blind.join(', ')}.` : 'The bot can see every channel.'].join('\n');
    }
    case 'list_channels': {
      const lines = [];
      for (const cat of channelsSorted(guild).filter((c) => c.type === ChannelType.GuildCategory)) {
        lines.push(cat.name);
        for (const c of channelsSorted(guild).filter((x) => x.parentId === cat.id)) lines.push(`  ${label(c)} (${typeName(c.type)})`);
      }
      const loose = channelsSorted(guild).filter((c) => !c.parentId && c.type !== ChannelType.GuildCategory);
      if (loose.length) lines.push('(no category)', ...loose.map((c) => `  ${label(c)} (${typeName(c.type)})`));
      return lines.join('\n') || 'No channels.';
    }
    case 'list_roles': return [...guild.roles.cache.values()].sort((a, b) => b.position - a.position).map((r) => `${r.name}${r.id === guild.id ? '' : ` (${r.members.size} members${r.managed ? ', run by an integration' : ''}${r.hexColor !== '#000000' ? `, ${r.hexColor}` : ''})`}`).join('\n');
    case 'list_members': {
      const members = await guild.members.fetch().catch(() => guild.members.cache);
      const r = args.role ? findRole(guild, args.role) : null;
      if (args.role && !r) return `Error: there's no role called "${args.role}".`;
      const shown = [...members.values()].filter((m) => !r || m.roles.cache.has(r.id));
      return `${shown.length} member${shown.length === 1 ? '' : 's'}${r ? ` with ${r.name}` : ''}: ${shown.map((m) => `${m.displayName}${m.user.bot ? ' (bot)' : ''}`).join(', ')}`;
    }
    case 'member_info': {
      const m = await findMember(guild, args.user);
      if (!m) return memberNotFound(guild, args.user);
      return [`${m.displayName} (${m.user.username}, ${m.id})${m.user.bot ? ', a bot' : ''}`,
        `Joined ${when(m.joinedAt)} · account made ${when(m.user.createdAt)}`,
        `Roles: ${m.roles.cache.filter((r) => r.id !== guild.id).map((r) => r.name).join(', ') || 'none'}`,
        m.communicationDisabledUntil && m.communicationDisabledUntil > new Date() ? `In a timeout until ${when(m.communicationDisabledUntil)}` : 'Not in a timeout',
        m.voice?.channel ? `In voice: ${m.voice.channel.name}${m.voice.serverMute ? ', server-muted' : ''}${m.voice.serverDeaf ? ', server-deafened' : ''}` : 'Not in voice',
        warningsFor(guild.id, m.id) ? `Has an active warning: ${warningsFor(guild.id, m.id).reason}` : 'No active warning'].join('\n');
    }
    case 'warnings': {
      const member = args.user ? await findMember(guild, args.user) : null;
      if (args.user && !member) return memberNotFound(guild, args.user);
      const rows = Object.entries(readWarnings()).filter(([key]) => key.startsWith(`${guild.id}:`) && (!member || key === `${guild.id}:${member.id}`)).map(([, w]) => w).filter((w) => Date.now() - w.ts <= WARN_TTL_MS);
      return rows.length ? rows.map((w) => `${w.name}: warned ${new Date(w.ts).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })} by ${w.by} — ${w.reason}`).join('\n') : `No active warnings in ${guild.name}.`;
    }
    case 'bans': {
      if (need(P.BanMembers, 'Ban Members')) return need(P.BanMembers, 'Ban Members');
      const bans = await guild.bans.fetch();
      return bans.size ? bans.map((b) => `${b.user.username}${b.reason ? `: ${b.reason}` : ''}`).join('\n') : 'Nobody is banned.';
    }
    case 'audit_log': {
      if (need(P.ViewAuditLog, 'View Audit Log')) return need(P.ViewAuditLog, 'View Audit Log');
      const type = args.type ? AuditLogEvent[Object.keys(AuditLogEvent).find((k) => k.toLowerCase() === String(args.type).toLowerCase().replace(/[^a-z]/g, ''))] : undefined;
      const logs = await guild.fetchAuditLogs({ limit: Math.min(Math.max(Number(args.count) || 15, 1), 100), ...(type !== undefined ? { type } : {}) });
      return logs.entries.map((e) => `${when(e.createdAt)} ${AuditLogEvent[e.action] ?? e.action} by ${e.executor?.username ?? '?'}${e.target?.username || e.target?.name ? ` on ${e.target.username ?? e.target.name}` : ''}${e.reason ? `: ${e.reason}` : ''}`).join('\n') || 'Nothing in the audit log.';
    }
    case 'list_invites': {
      if (need(P.ManageGuild, 'Manage Server')) return need(P.ManageGuild, 'Manage Server');
      const invites = await guild.invites.fetch();
      return invites.size ? invites.map((i) => `${i.code} to #${i.channel?.name ?? '?'} by ${i.inviter?.username ?? '?'}: used ${i.uses}${i.maxUses ? `/${i.maxUses}` : ''}${i.expiresAt ? `, ends ${when(i.expiresAt)}` : ', never ends'}`).join('\n') : 'No invites.';
    }
    case 'list_events': {
      const events = await guild.scheduledEvents.fetch();
      return events.size ? events.map((e) => `${e.name} (${e.id}): ${when(e.scheduledStartAt)}${e.channel ? ` in ${e.channel.name}` : e.entityMetadata?.location ? ` at ${e.entityMetadata.location}` : ''}, ${e.userCount ?? 0} interested`).join('\n') : 'No events scheduled.';
    }
    case 'list_webhooks': {
      if (need(P.ManageWebhooks, 'Manage Webhooks')) return need(P.ManageWebhooks, 'Manage Webhooks');
      const hooks = args.channel ? await (chan(null)?.fetchWebhooks?.() ?? Promise.reject(new Error(noChannel()))) : await guild.fetchWebhooks();
      return hooks.size ? hooks.map((h) => `${h.name} (${h.id}) in #${guild.channels.cache.get(h.channelId)?.name ?? '?'}`).join('\n') : 'No webhooks.';
    }
    case 'list_automod': {
      if (need(P.ManageGuild, 'Manage Server')) return need(P.ManageGuild, 'Manage Server');
      const rules = await guild.autoModerationRules.fetch();
      return rules.size ? rules.map((r) => `${r.name} (${r.id}): ${r.enabled ? 'on' : 'off'}${r.triggerMetadata?.keywordFilter?.length ? `, words: ${r.triggerMetadata.keywordFilter.join(', ')}` : ''}`).join('\n') : 'No AutoMod rules.';
    }
    // What was posted before: one channel as far back as asked (count up to 300; before: a message id, to go on from
    // there), or channel "all": the latest of every channel at once. What's posted from now on the assistant already has (index.js).
    case 'read_messages': {
      if (need(P.ReadMessageHistory, 'Read Message History')) return need(P.ReadMessageHistory, 'Read Message History');
      const member = args.user ? await findMember(guild, args.user) : null;
      if (args.user && !member) return memberNotFound(guild, args.user);
      if (/^(all|all channels|every channel|everything|everywhere|\*)$/i.test(String(args.channel ?? '').trim())) {
        const per = Math.min(Math.max(Number(args.count) || 10, 1), 30);
        const out = [], blind = [];
        for (const c of channelsSorted(guild).filter((x) => x.messages?.fetch)) {
          if (!c.viewable) { blind.push(label(c)); continue; }
          const page = await c.messages.fetch({ limit: member ? 100 : per }).catch(() => null);
          if (!page) { blind.push(label(c)); continue; }
          const got = [...page.values()].filter((m) => !member || m.author.id === member.id).slice(0, per).reverse();
          if (got.length) out.push(`${label(c)} (the last ${got.length}):\n${got.map(messageLine).join('\n')}`);
        }
        return `${out.join('\n\n') || `Nothing has been posted in any channel${member ? ` by ${member.displayName}` : ''}.`}${blind.length ? `\n\nCould not read: ${blind.join(', ')}.` : ''}`;
      }
      const t = chan();
      if (!t?.messages?.fetch) return args.channel ? noChannel() : 'Error: which channel? Give its name, or "all" for the latest of every channel.';
      const n = Math.min(Math.max(Number(args.count) || 30, 1), 300);
      const got = [];
      let before = /^\d{15,}$/.test(String(args.before ?? '')) ? String(args.before) : undefined;
      // Discord gives 100 a page; one person's lines are picked out of up to 2,000 of the channel's.
      for (let pages = 0; got.length < n && pages < 20; pages++) {
        const page = await t.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
        if (!page.size) break;
        for (const m of page.values()) if ((!member || m.author.id === member.id) && got.length < n) got.push(m);
        before = page.last().id;
        if (page.size < 100) break;
      }
      if (!got.length) return `Nothing ${args.before ? 'earlier ' : ''}has been posted in ${label(t)}${member ? ` by ${member.displayName}` : ''}.`;
      got.reverse();
      return `${got.length} message${got.length === 1 ? '' : 's'} in ${label(t)}${member ? ` from ${member.displayName}` : ''}, oldest first (for what came before these, ask again with before: ${got[0].id}):\n${got.map(messageLine).join('\n')}`;
    }
    case 'list_emojis': return `Emojis: ${guild.emojis.cache.map((e) => `:${e.name}:`).join(' ') || 'none'}\nStickers: ${(await guild.stickers.fetch()).map((s) => s.name).join(', ') || 'none'}`;

    // ---- Channels ----
    case 'create_channel': {
      if (need(P.ManageChannels, 'Manage Channels')) return need(P.ManageChannels, 'Manage Channels');
      const typeId = CHANNEL_TYPES[String(args.type || 'text').toLowerCase()];
      if (typeId === undefined) return `Error: unknown channel type "${args.type}". Use text, voice, category, forum, announcement or stage.`;
      const name = channelSlug(args.name || args.channel, typeId);
      if (!name) return 'Error: what should the channel be called? Put the name in name.';
      const parent = args.category && typeId !== ChannelType.GuildCategory ? findCategory(guild, args.category) : null;
      if (args.category && !parent) return `Error: there's no category called "${args.category}".`;
      const created = await guild.channels.create({ name, type: typeId, ...(parent ? { parent: parent.id } : {}), ...(args.topic && [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum].includes(typeId) ? { topic: String(args.topic) } : {}), reason: why });
      return done(`Made the ${typeName(typeId)} ${label(created)}${parent ? ` under ${parent.name}` : ''}.`, { channel: created.name });
    }
    case 'delete_channel': {
      if (need(P.ManageChannels, 'Manage Channels')) return need(P.ManageChannels, 'Manage Channels');
      const t = chan(null);
      if (!t) return args.channel ? noChannel() : 'Error: which channel? Give its name.';
      if (t.id === ctx.channel?.id && !isTrue(args.force)) return "Error: that's the channel we're talking in: the reply would have nowhere to go. Ask from another channel, or pass force true if they really mean it.";
      await t.delete(why);
      return done(`Deleted ${label(t)}.`, { channel: t.name });
    }
    case 'edit_channel': {
      if (need(P.ManageChannels, 'Manage Channels')) return need(P.ManageChannels, 'Manage Channels');
      const t = chan();
      if (!t) return noChannel();
      const changes = [];
      const newName = channelSlug(args.name, t.type);
      if (newName) { await t.setName(newName, why); changes.push(`renamed to ${newName}`); }
      if (args.topic) { if (!t.setTopic) return `Error: ${t.name} can't have a topic.`; await t.setTopic(String(args.topic), why); changes.push(`topic set to "${args.topic}"`); }
      if (args.limit != null && args.limit !== '') { if (!t.isVoiceBased?.()) return `Error: ${t.name} isn't a voice channel, so it has no user limit.`; await t.setUserLimit(Math.max(0, Math.min(99, Number(args.limit) || 0)), why); changes.push(`user limit ${Number(args.limit) || 'none'}`); }
      if (args.on != null && args.on !== '' && t.setNSFW) { await t.setNSFW(isTrue(args.on), why); changes.push(`age-restricted ${isTrue(args.on) ? 'on' : 'off'}`); }
      if (!changes.length) return 'Error: what should change? Give a new name, topic, limit (voice user limit) or on (age-restricted).';
      return done(`Updated ${t.name}: ${changes.join(', ')}.`, { channel: t.name });
    }
    case 'move_channel': {
      if (need(P.ManageChannels, 'Manage Channels')) return need(P.ManageChannels, 'Manage Channels');
      const t = chan();
      if (!t) return noChannel();
      const changes = [];
      if (args.category != null && args.category !== '') {
        if (/^(none|no category|top)$/i.test(String(args.category))) { await t.setParent(null, { reason: why }); changes.push('out of its category'); }
        else { const cat = findCategory(guild, args.category); if (!cat) return `Error: there's no category called "${args.category}".`; await t.setParent(cat.id, { lockPermissions: false, reason: why }); changes.push(`into ${cat.name}`); }
      }
      if (args.position != null && args.position !== '') { await t.setPosition(Math.max(0, Number(args.position) - 1), { reason: why }); changes.push(`to number ${Number(args.position)}`); }
      if (!changes.length) return 'Error: where to? Give a category (or "none") and/or a position (1 is the top).';
      return done(`Moved ${label(t)} ${changes.join(' and ')}.`, { channel: t.name });
    }
    case 'clone_channel': {
      if (need(P.ManageChannels, 'Manage Channels')) return need(P.ManageChannels, 'Manage Channels');
      const t = chan();
      if (!t) return noChannel();
      const copy = await t.clone({ name: channelSlug(args.name, t.type) || t.name, reason: why });
      return done(`Copied ${label(t)} as ${label(copy)}, with its permissions.`, { channel: copy.name });
    }
    case 'channel_permissions': {
      if (need(P.ManageRoles, 'Manage Roles')) return need(P.ManageRoles, 'Manage Roles');
      const t = chan();
      if (!t) return noChannel();
      const target = args.role ? findRole(guild, args.role) : args.user ? await findMember(guild, args.user) : null;
      if (!target) return args.user ? memberNotFound(guild, args.user) : `Error: give the role (or the user) whose permissions in ${t.name} change${args.role ? `; there's no role called "${args.role}"` : ''}.`;
      const targetName = target.name ?? target.displayName;
      if (isTrue(args.force) && !args.allow && !args.deny) { await t.permissionOverwrites.delete(target, why); return done(`${targetName} has no special permissions in ${t.name} any more (back to their server-wide ones).`, { channel: t.name, target: targetName }); }
      const set = {};
      try {
        for (const p of list(args.allow)) set[permission(p)] = true;
        for (const p of list(args.deny)) set[permission(p)] = false;
        for (const p of list(args.reset)) set[permission(p)] = null;
      } catch (err) { return `Error: ${err.message}`; }
      if (!Object.keys(set).length) return 'Error: which permissions? Give allow, deny and/or reset (permission names, like "send messages, connect"), or force true to clear all of them for that role or user.';
      await t.permissionOverwrites.edit(target, set, { reason: why });
      const said = (v) => Object.entries(set).filter(([, x]) => x === v).map(([k]) => k).join(', ');
      return done(`In ${t.name}, ${targetName}: ${[said(true) && `allowed ${said(true)}`, said(false) && `denied ${said(false)}`, said(null) && `back to normal for ${said(null)}`].filter(Boolean).join('; ')}.`, { channel: t.name, target: targetName });
    }
    case 'lock': case 'unlock': {
      if (need(P.ManageRoles, 'Manage Roles')) return need(P.ManageRoles, 'Manage Roles');
      const t = chan();
      if (!t) return noChannel();
      const perm = t.isVoiceBased?.() ? 'Connect' : 'SendMessages';
      await t.permissionOverwrites.edit(guild.roles.everyone, { [perm]: action === 'lock' ? false : null }, { reason: why });
      return done(action === 'lock' ? `Locked ${label(t)}: nobody without a role that's allowed in can ${perm === 'Connect' ? 'join it' : 'post there'}.` : `Unlocked ${label(t)}.`, { channel: t.name });
    }
    case 'slowmode': {
      if (need(P.ManageChannels, 'Manage Channels')) return need(P.ManageChannels, 'Manage Channels');
      const t = chan();
      if (!t?.setRateLimitPerUser) return noChannel();
      const secs = Math.min(Math.max(Math.round((Number(args.minutes) || 0) * 60), 0), 21600);
      await t.setRateLimitPerUser(secs, why);
      return done(secs ? `Slowmode in #${t.name} is now ${secs >= 60 ? `${secs / 60} min` : `${secs}s`} between messages.` : `Slowmode is off in #${t.name}.`, { channel: t.name, seconds: secs });
    }

    // ---- Threads ----
    case 'create_thread': {
      if (need(P.CreatePublicThreads, 'Create Public Threads')) return need(P.CreatePublicThreads, 'Create Public Threads');
      const t = chan();
      if (!t?.threads?.create) return `Error: threads can't be made in "${args.channel || '(no channel given)'}".`;
      const name = String(args.name ?? '').trim().slice(0, 100);
      if (!name) return 'Error: what should the thread be called? Put it in name.';
      const startMessage = args.message_id ? await t.messages?.fetch(String(args.message_id)).catch(() => null) : null;
      if (args.message_id && !startMessage) return `Error: no message ${args.message_id} in #${t.name}.`;
      const thread = await t.threads.create({ name, ...(startMessage ? { startMessage } : {}), reason: why });
      return done(`Started the thread "${thread.name}" in #${t.name}.`, { channel: thread.name });
    }
    case 'archive_thread': case 'unarchive_thread': case 'lock_thread': case 'unlock_thread': {
      if (need(P.ManageThreads, 'Manage Threads')) return need(P.ManageThreads, 'Manage Threads');
      const t = chan(null) ?? (here?.isThread?.() ? here : null);
      if (!t?.isThread?.()) return `Error: "${args.channel || '(this one)'}" isn't a thread (an archived one may need its exact name or id).`;
      if (action.endsWith('archive_thread')) await t.setArchived(action === 'archive_thread', why);
      else await t.setLocked(action === 'lock_thread', why);
      return done(`${{ archive_thread: 'Archived', unarchive_thread: 'Brought back', lock_thread: 'Locked', unlock_thread: 'Unlocked' }[action]} the thread "${t.name}".`, { channel: t.name });
    }

    // ---- Roles ----
    case 'create_role': {
      if (need(P.ManageRoles, 'Manage Roles')) return need(P.ManageRoles, 'Manage Roles');
      const name = String(args.name || args.role || '').trim();
      if (!name) return 'Error: what should the role be called? Put the name in name.';
      const rgb = /^#?[0-9a-f]{6}$/i.test(String(args.color || '').trim()) ? Number.parseInt(String(args.color).replace('#', ''), 16) : undefined;
      let permissions;
      try { permissions = args.allow ? list(args.allow).map(permission) : undefined; } catch (err) { return `Error: ${err.message}`; }
      const created = await guild.roles.create({ name, ...(rgb !== undefined ? { color: rgb } : {}), hoist: isTrue(args.hoist), mentionable: isTrue(args.mentionable), ...(permissions ? { permissions } : {}), reason: why });
      return done(`Made the role ${created.name}${permissions ? ` (${permissions.join(', ')})` : ''}.`, { role: created.name });
    }
    case 'edit_role': {
      if (need(P.ManageRoles, 'Manage Roles')) return need(P.ManageRoles, 'Manage Roles');
      const r = findRole(guild, args.role);
      if (!r) return `Error: there's no role called "${args.role}".`;
      if (r.position >= me.roles.highest.position) return `Error: the ${r.name} role is above the bot's own, so it can't change it. Move the bot's role higher.`;
      const edit = {};
      if (String(args.name ?? '').trim()) edit.name = String(args.name).trim();
      if (/^#?[0-9a-f]{6}$/i.test(String(args.color || '').trim())) edit.color = Number.parseInt(String(args.color).replace('#', ''), 16);
      if (args.hoist != null && args.hoist !== '') edit.hoist = isTrue(args.hoist);
      if (args.mentionable != null && args.mentionable !== '') edit.mentionable = isTrue(args.mentionable);
      try {
        if (args.allow || args.deny) {
          const perms = new Set(r.permissions.toArray());
          for (const p of list(args.allow)) perms.add(permission(p));
          for (const p of list(args.deny)) perms.delete(permission(p));
          edit.permissions = [...perms];
        }
      } catch (err) { return `Error: ${err.message}`; }
      if (args.position != null && args.position !== '') await r.setPosition(Math.max(1, Number(args.position)), { reason: why });
      if (!Object.keys(edit).length && (args.position == null || args.position === '')) return 'Error: what should change? A new name, color, hoist, mentionable, allow/deny (permissions) or position.';
      if (Object.keys(edit).length) await r.edit({ ...edit, reason: why });
      return done(`Saved the ${edit.name ?? r.name} role.`, { role: edit.name ?? r.name });
    }
    case 'delete_role': {
      if (need(P.ManageRoles, 'Manage Roles')) return need(P.ManageRoles, 'Manage Roles');
      const r = findRole(guild, args.role);
      if (!r) return `Error: there's no role called "${args.role}".`;
      if (r.id === guild.id) return "Error: @everyone can't be deleted.";
      if (r.managed) return `Error: ${r.name} is run by an integration or a bot, so Discord won't let it be deleted.`;
      if (r.position >= me.roles.highest.position) return `Error: the ${r.name} role is above the bot's own, so it can't delete it.`;
      await r.delete(why);
      return done(`Deleted the role ${r.name}.`, { role: r.name });
    }

    // ---- Messages ----
    case 'post': {
      const t = chan();
      if (!t?.send) return args.channel ? noChannel() : 'Error: which channel? Give its name.';
      const text = String(args.text ?? '').trim();
      if (!text) return 'Error: what should it say? Put it in text.';
      let rest = text;
      while (rest) {
        // Discord takes 2,000 characters a message: a long post goes out in parts, cut at a line or a space.
        let cut = rest.length <= 2000 ? rest.length : Math.max(rest.lastIndexOf('\n', 2000), rest.lastIndexOf(' ', 2000));
        if (cut <= 0) cut = 2000;
        await t.send({ content: rest.slice(0, cut), allowedMentions: { parse: [] } });
        rest = rest.slice(cut).trim();
      }
      return done(`Posted in ${label(t)}.`, { channel: t.name });
    }
    case 'pin': case 'unpin': case 'delete_message': case 'clear': {
      if (need(P.ManageMessages, 'Manage Messages')) return need(P.ManageMessages, 'Manage Messages');
      const t = chan();
      if (!t?.messages) return args.channel ? noChannel() : 'Error: which channel? Give its name.';
      if (action !== 'clear' && args.message_id) {
        const msg = await t.messages.fetch(String(args.message_id)).catch(() => null);
        if (!msg) return `Error: no message ${args.message_id} in #${t.name}.`;
        if (action === 'pin') { await msg.pin(why); return done(`Pinned that message from ${msg.author.username} in #${t.name}.`, { channel: t.name }); }
        if (action === 'unpin') { await msg.unpin(why); return done(`Unpinned that message in #${t.name}.`, { channel: t.name }); }
        await msg.delete();
        return done(`Deleted that message from ${msg.author.username} in #${t.name}.`, { channel: t.name, target: msg.author.username });
      }
      if (action === 'pin' || action === 'unpin') return `Error: which message? Give its message_id (read_messages shows them).`;
      // The last count messages (all: every one in the channel), optionally only one person's, optionally only older
      // than before. Old ones too (see deleteAll above).
      if (running.has(t.id)) return `Error: #${t.name} is busy: ${running.get(t.id)} is still going there. ${OWNER} gets a DM when it's done.`;
      const all = Boolean(args.all) || /^all$/i.test(String(args.count ?? ''));
      const n = all ? 0 : Math.max(Number(args.count) || (action === 'delete_message' ? 1 : 10), 1);
      const member = args.user ? await findMember(guild, args.user) : null;
      if (args.user && !member) return memberNotFound(guild, args.user);
      const { msgs, pinned } = await collect(t, { count: n, member, before: args.before, force: args.force });
      const kept = pinned ? ` Kept ${pinned} pinned message${pinned === 1 ? '' : 's'} (force: true deletes those too).` : '';
      const whose = member ? ` from ${member.displayName}` : '';
      if (!msgs.length) return `Nothing to delete in #${t.name}${whose}: the channel has no ${member ? 'messages of theirs' : 'messages'}${args.before ? ' before that one' : ''}${pinned ? ' that aren\'t pinned' : ''}.${kept}`;
      const old = msgs.filter((m) => Date.now() - m.createdTimestamp >= BULK_AGE).length;
      if (old > SYNC_SLOW) {
        background(ctx.client, t, `clearing ${msgs.length} messages`, async () => {
          const r = await deleteAll(t, msgs);
          done('', { channel: t.name, target: member?.displayName, count: r.deleted });
          return `Done clearing #${t.name}: deleted ${r.deleted} of ${msgs.length} messages${whose}${r.failed ? `; ${r.failed} couldn't be deleted (see the log)` : ''}.${kept}`;
        });
        return `Started clearing ${msgs.length} messages${whose} in #${t.name} in the background: ${msgs.length - old} newer ones go at once, ${old} older than 14 days go one at a time (Discord allows about one a second), so ${minutes(old * 1.1)}. ${OWNER} gets a DM when it's done. It is NOT done yet.${kept}`;
      }
      const r = await deleteAll(t, msgs);
      return done(`Deleted ${r.deleted} message${r.deleted === 1 ? '' : 's'}${whose} in #${t.name}${all ? ' (every one there was)' : ''}${r.failed ? `; ${r.failed} couldn't be deleted` : ''}.${kept}`, { channel: t.name, target: member?.displayName, count: r.deleted });
    }
    case 'move_messages': {
      // Discord can't move a message: each one is copied into the other channel through a webhook (the writer's name
      // and picture, its files and embeds, its date underneath), oldest first, and the original is deleted once its
      // copy is there. One whose copy fails stays where it was.
      if (need(P.ManageMessages, 'Manage Messages')) return need(P.ManageMessages, 'Manage Messages');
      if (need(P.ManageWebhooks, 'Manage Webhooks')) return need(P.ManageWebhooks, 'Manage Webhooks');
      const from = chan();
      if (!from?.messages) return args.channel ? noChannel() : 'Error: move from which channel? Give its name in channel.';
      const dest = findChannel(guild, args.to, null);
      if (!dest?.messages || dest.id === from.id) return `Error: move to which channel? Give another text channel's name in to.${args.to ? ` "${args.to}" isn't one.` : ''}`;
      if (running.has(from.id)) return `Error: #${from.name} is busy: ${running.get(from.id)} is still going there.`;
      const all = Boolean(args.all) || /^all$/i.test(String(args.count ?? ''));
      const member = args.user ? await findMember(guild, args.user) : null;
      if (args.user && !member) return memberNotFound(guild, args.user);
      const { msgs, pinned } = await collect(from, { count: all ? 0 : Math.max(Number(args.count) || 1, 1), member, before: args.before, force: args.force, one: args.message_id });
      if (!msgs.length) return `Nothing to move from #${from.name}${args.message_id ? `: no message ${args.message_id} there` : ''}.`;
      const thread = dest.isThread?.() ? dest : null;
      const hookHome = thread ? thread.parent : dest;
      const hooks = await hookHome.fetchWebhooks();
      const hook = hooks.find((h) => h.name === NAME + ' mover' && h.token) ?? await hookHome.createWebhook({ name: NAME + ' mover', reason: `moving messages for ${OWNER}` });
      const job = async () => {
        let moved = 0, stuck = 0;
        for (const m of [...msgs].reverse()) {
          try { await copyOver(hook, m, thread?.id); } catch (err) { stuck++; log('error', { where: 'move copy', message: err.message, id: m.id }); continue; }
          try { await m.delete(); } catch (err) { if (err.code !== 10008) log('error', { where: 'move delete', message: err.message, id: m.id }); }
          moved++;
          await sleep(300);
        }
        done('', { channel: from.name, to: dest.name, count: moved });
        return `Moved ${moved} of ${msgs.length} message${msgs.length === 1 ? '' : 's'} from #${from.name} to #${dest.name}${stuck ? `; ${stuck} couldn't be copied, so they're still in #${from.name}` : ''}.${pinned ? ` ${pinned} pinned left where they were (force: true moves them too).` : ''}`;
      };
      if (msgs.length > SYNC_SLOW) {
        background(ctx.client, from, `moving ${msgs.length} messages`, job);
        return `Started moving ${msgs.length} messages from #${from.name} to #${dest.name} in the background (${minutes(msgs.length * 0.8)}). ${OWNER} gets a DM when it's done. It is NOT done yet.`;
      }
      return job();
    }

    // ---- The server ----
    case 'create_invite': {
      if (need(P.CreateInstantInvite, 'Create Invite')) return need(P.CreateInstantInvite, 'Create Invite');
      const t = chan();
      if (!t?.createInvite) return `Error: invites go to a channel; "${args.channel || '(no channel given)'}" can't have one.`;
      const invite = await t.createInvite({ maxAge: Math.max(0, Math.round((Number(args.minutes) || 0) * 60)), maxUses: Math.max(0, Number(args.count) || 0), unique: true, reason: why });
      return done(`Made an invite to ${label(t)}: ${invite.url}`, { channel: t.name, invite: invite.url });
    }
    case 'revoke_invite': {
      if (need(P.ManageGuild, 'Manage Server')) return need(P.ManageGuild, 'Manage Server');
      const code = String(args.code ?? '').trim().replace(/^.*\//, '');
      if (!code) return 'Error: which invite? Give its code.';
      await guild.invites.delete(code, why);
      return done(`Revoked the invite ${code}.`, { invite: code });
    }
    case 'edit_server': {
      if (need(P.ManageGuild, 'Manage Server')) return need(P.ManageGuild, 'Manage Server');
      const edit = {}, said = [];
      if (String(args.name ?? '').trim()) { edit.name = String(args.name).trim(); said.push(`named ${edit.name}`); }
      if (args.description != null && args.description !== '') { edit.description = String(args.description); said.push('description set'); }
      if (args.verification) {
        const v = Object.keys(GuildVerificationLevel).filter((k) => Number.isNaN(Number(k))).find((k) => k.toLowerCase() === String(args.verification).toLowerCase().replace(/[^a-z]/g, ''));
        if (!v) return 'Error: verification is none, low, medium, high or veryhigh.';
        edit.verificationLevel = GuildVerificationLevel[v]; said.push(`verification ${v}`);
      }
      if (args.channel || args.to) {
        // channel: the AFK voice channel (with minutes: its timeout); to: the system messages' channel.
        if (args.channel) { const afk = findChannel(guild, args.channel, null); if (!afk?.isVoiceBased?.()) return `Error: "${args.channel}" isn't a voice channel for AFK.`; edit.afkChannel = afk.id; said.push(`AFK channel ${afk.name}`); }
        if (args.minutes) { edit.afkTimeout = [60, 300, 900, 1800, 3600].reduce((a, b) => (Math.abs(b - Number(args.minutes) * 60) < Math.abs(a - Number(args.minutes) * 60) ? b : a)); said.push(`AFK after ${edit.afkTimeout / 60} min`); }
        if (args.to) { const sys = findChannel(guild, args.to, null); if (!sys?.send) return `Error: "${args.to}" isn't a text channel for system messages.`; edit.systemChannel = sys.id; said.push(`system messages in #${sys.name}`); }
      }
      try { if (args.path || args.url) { edit.icon = pictureFrom(args); said.push('new icon'); } } catch (err) { return `Error: ${err.message}`; }
      if (!said.length) return 'Error: what should change? A name, description, verification, channel (AFK voice channel) with minutes, to (system messages channel), or an icon (path or url).';
      const before = guild.name;
      await guild.edit({ ...edit, reason: why });
      return done(`Saved ${before}: ${said.join(', ')}.`, {});
    }
    case 'add_emoji': case 'add_sticker': {
      if (need(P.ManageGuildExpressions, 'Manage Expressions')) return need(P.ManageGuildExpressions, 'Manage Expressions');
      const name = String(args.name ?? '').trim().replace(/[^\w]/g, '_').slice(0, 32);
      if (name.length < 2) return 'Error: give it a name (2 to 32 letters, digits or _).';
      let picture;
      try { picture = pictureFrom(args); } catch (err) { return `Error: ${err.message}`; }
      if (action === 'add_emoji') { const e = await guild.emojis.create({ attachment: picture, name, reason: why }); return done(`Added the emoji :${e.name}:.`, { target: e.name }); }
      const s = await guild.stickers.create({ file: picture, name, tags: String(args.tags || 'slight_smile'), description: String(args.description ?? ''), reason: why });
      return done(`Added the sticker ${s.name}.`, { target: s.name });
    }
    case 'rename_emoji': case 'delete_emoji': {
      if (need(P.ManageGuildExpressions, 'Manage Expressions')) return need(P.ManageGuildExpressions, 'Manage Expressions');
      const want = String(args.emoji ?? '').trim().replace(/^<?a?:?([^:]+):?\d*>?$/, '$1').toLowerCase();
      const e = guild.emojis.cache.find((x) => x.name.toLowerCase() === want || x.id === want);
      if (!e) return `Error: there's no emoji "${args.emoji}". Emojis: ${guild.emojis.cache.map((x) => x.name).join(', ') || 'none'}.`;
      if (action === 'delete_emoji') { await e.delete(why); return done(`Deleted the emoji :${e.name}:.`, { target: e.name }); }
      const name = String(args.name ?? '').trim().replace(/[^\w]/g, '_').slice(0, 32);
      if (name.length < 2) return 'Error: give its new name.';
      await e.edit({ name, reason: why });
      return done(`Renamed :${want}: to :${name}:.`, { target: name });
    }
    case 'delete_sticker': {
      if (need(P.ManageGuildExpressions, 'Manage Expressions')) return need(P.ManageGuildExpressions, 'Manage Expressions');
      const stickers = await guild.stickers.fetch();
      const s = stickers.find((x) => x.name.toLowerCase() === String(args.sticker ?? args.name ?? '').trim().toLowerCase() || x.id === String(args.sticker ?? ''));
      if (!s) return `Error: there's no sticker "${args.sticker ?? args.name}". Stickers: ${stickers.map((x) => x.name).join(', ') || 'none'}.`;
      await s.delete(why);
      return done(`Deleted the sticker ${s.name}.`, { target: s.name });
    }
    case 'create_event': {
      if (need(P.ManageEvents, 'Manage Events')) return need(P.ManageEvents, 'Manage Events');
      const name = String(args.name ?? '').trim();
      const start = new Date(args.start);
      if (!name || Number.isNaN(start.getTime())) return 'Error: give the event a name and a start (a date and time with its UTC offset, like 2026-12-28T19:00:00-06:00).';
      if (start <= new Date()) return 'Error: the start is in the past.';
      const end = args.end ? new Date(args.end) : null;
      const venue = args.channel ? findChannel(guild, args.channel, null) : null;
      if (args.channel && !venue?.isVoiceBased?.()) return `Error: "${args.channel}" isn't a voice or stage channel; for somewhere else give location instead.`;
      if (!venue && !args.location) return 'Error: where is it? Give a voice channel (channel) or a place (location).';
      if (!venue && !end) return 'Error: an event somewhere outside the server needs an end time too.';
      const e = await guild.scheduledEvents.create({
        name, scheduledStartTime: start, ...(end ? { scheduledEndTime: end } : {}), privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
        entityType: venue ? (venue.type === ChannelType.GuildStageVoice ? GuildScheduledEventEntityType.StageInstance : GuildScheduledEventEntityType.Voice) : GuildScheduledEventEntityType.External,
        ...(venue ? { channel: venue.id } : { entityMetadata: { location: String(args.location) } }), description: String(args.description ?? ''), reason: why,
      });
      return done(`Scheduled "${e.name}" for ${when(e.scheduledStartAt)}${venue ? ` in ${venue.name}` : ` at ${args.location}`}.`, { target: e.name });
    }
    case 'cancel_event': {
      if (need(P.ManageEvents, 'Manage Events')) return need(P.ManageEvents, 'Manage Events');
      const events = await guild.scheduledEvents.fetch();
      const want = String(args.name ?? '').trim().toLowerCase();
      const e = events.find((x) => x.id === want || x.name.toLowerCase() === want) ?? events.find((x) => want && x.name.toLowerCase().includes(want));
      if (!e) return `Error: there's no event "${args.name}". Events: ${events.map((x) => x.name).join(', ') || 'none'}.`;
      await e.delete();
      return done(`Cancelled "${e.name}".`, { target: e.name });
    }
    case 'create_webhook': case 'delete_webhook': {
      if (need(P.ManageWebhooks, 'Manage Webhooks')) return need(P.ManageWebhooks, 'Manage Webhooks');
      if (action === 'create_webhook') {
        const t = chan();
        if (!t?.createWebhook) return `Error: webhooks go in a text channel; "${args.channel || '(no channel given)'}" isn't one.`;
        const name = String(args.name ?? '').trim();
        if (!name) return 'Error: give the webhook a name.';
        const h = await t.createWebhook({ name, reason: why });
        return done(`Made the webhook ${h.name} in #${t.name}. Its address is in Server Settings > Integrations (it's a secret: anyone with it can post).`, { channel: t.name, target: h.name });
      }
      const hooks = await guild.fetchWebhooks();
      const want = String(args.name ?? '').trim().toLowerCase();
      const h = hooks.find((x) => x.id === want || x.name.toLowerCase() === want);
      if (!h) return `Error: there's no webhook "${args.name}". Webhooks: ${hooks.map((x) => x.name).join(', ') || 'none'}.`;
      await h.delete(why);
      return done(`Deleted the webhook ${h.name}.`, { target: h.name });
    }
    case 'create_automod': {
      if (need(P.ManageGuild, 'Manage Server')) return need(P.ManageGuild, 'Manage Server');
      const words = list(args.keywords);
      const name = String(args.name ?? '').trim();
      if (!name || !words.length) return 'Error: give the rule a name and the words it catches (keywords; * for wildcards).';
      const actions = [{ type: AutoModerationActionType.BlockMessage }];
      if (args.to) { const alert = findChannel(guild, args.to, null); if (!alert?.send) return `Error: "${args.to}" isn't a text channel for the alerts.`; actions.push({ type: AutoModerationActionType.SendAlertMessage, metadata: { channel: alert.id } }); }
      if (args.minutes) actions.push({ type: AutoModerationActionType.Timeout, metadata: { durationSeconds: Math.min(Math.max(Math.round(Number(args.minutes) * 60), 60), 2419200) } });
      const rule = await guild.autoModerationRules.create({ name, eventType: AutoModerationRuleEventType.MessageSend, triggerType: AutoModerationRuleTriggerType.Keyword, triggerMetadata: { keywordFilter: words }, actions, enabled: true, reason: why });
      return done(`Made the AutoMod rule ${rule.name}: blocks messages with ${words.join(', ')}${args.to ? `, alerts in #${args.to}` : ''}${args.minutes ? `, times them out ${args.minutes} min` : ''}.`, { target: rule.name });
    }
    case 'toggle_automod': case 'delete_automod': {
      if (need(P.ManageGuild, 'Manage Server')) return need(P.ManageGuild, 'Manage Server');
      const rules = await guild.autoModerationRules.fetch();
      const want = String(args.rule ?? args.name ?? '').trim().toLowerCase();
      const rule = rules.find((r) => r.id === want || r.name.toLowerCase() === want);
      if (!rule) return `Error: there's no AutoMod rule "${args.rule ?? args.name}". Rules: ${rules.map((r) => r.name).join(', ') || 'none'}.`;
      if (action === 'delete_automod') { await rule.delete(why); return done(`Deleted the AutoMod rule ${rule.name}.`, { target: rule.name }); }
      await rule.setEnabled(isTrue(args.on), why);
      return done(`Turned the AutoMod rule ${rule.name} ${isTrue(args.on) ? 'on' : 'off'}.`, { target: rule.name });
    }
    case 'unban': {
      if (need(P.BanMembers, 'Ban Members')) return need(P.BanMembers, 'Ban Members');
      const bans = await guild.bans.fetch();
      const want = String(args.user ?? '').toLowerCase().replace(/^<@!?(\d+)>$/, '$1');
      const ban = bans.find((b) => b.user.id === want || b.user.username.toLowerCase() === want || b.user.globalName?.toLowerCase() === want);
      if (!ban) return `Error: nobody called "${args.user}" is banned. Banned: ${bans.map((b) => b.user.username).join(', ') || 'nobody'}.`;
      await guild.bans.remove(ban.user.id, why);
      return done(`Unbanned ${ban.user.username}.`, { target: ban.user.username });
    }
    case 'voice_move_all': case 'voice_disconnect_all': {
      if (need(P.MoveMembers, 'Move Members')) return need(P.MoveMembers, 'Move Members');
      const from = findChannel(guild, args.channel, null);
      if (!from?.isVoiceBased?.()) return `Error: "${args.channel}" isn't a voice channel.`;
      const people = [...from.members.values()].filter((m) => m.id !== me.id);
      if (!people.length) return `Nobody is in ${from.name}.`;
      if (action === 'voice_disconnect_all') { for (const m of people) await m.voice.disconnect(why).catch(() => {}); return done(`Disconnected everyone (${people.length}) from ${from.name}.`, { channel: from.name }); }
      const to = findChannel(guild, args.to, null);
      if (!to?.isVoiceBased?.()) return `Error: "${args.to}" isn't a voice channel to move them to.`;
      for (const m of people) await m.voice.setChannel(to, why).catch(() => {});
      return done(`Moved everyone (${people.length}) from ${from.name} to ${to.name}.`, { channel: to.name, from: from.name });
    }
  }

  // ---- Members ----
  if (['timeout', 'untimeout', 'warn', 'kick', 'ban', 'add_role', 'remove_role', 'nickname'].includes(action) || action?.startsWith('voice_')) {
    const member = await findMember(guild, args.user);
    if (!member) return memberNotFound(guild, args.user);
    if (member.id === me.id) return "Error: that's the bot itself.";
    if (member.id === guild.ownerId) return `Error: ${member.displayName} owns the server; Discord won't let anyone moderate the owner.`;
    const target = member.displayName;
    if (action === 'warn') {
      if (!reasonGiven) return `Error: what did ${target} do? Give the reason so they're told and it's logged.`;
      const delivery = await deliverWarning(guild, member, reasonGiven, by, here);
      return done(`Warned ${target} ${delivery.note}: "${reasonGiven}". That's their one warning; if they keep it up, they can be kicked.`, { target, delivery: delivery.where });
    }
    if (action === 'timeout' || action === 'untimeout') {
      if (need(P.ModerateMembers, 'Timeout Members')) return need(P.ModerateMembers, 'Timeout Members');
      if (!member.moderatable) return `Error: ${target}'s role is above the bot's (or they're an Administrator), so it can't time them out. Move the bot's role higher.`;
      if (action === 'untimeout') { await member.timeout(null, why); return done(`Took ${target} out of timeout.`, { target }); }
      const mins = Math.min(Math.max(Number(args.minutes) || 10, 1), 40320); // Discord's most is 28 days
      await member.timeout(mins * 60000, why);
      return done(`Timed out ${target} for ${mins} minute${mins === 1 ? '' : 's'}.`, { target, minutes: mins });
    }
    if (action === 'nickname') {
      if (need(P.ManageNicknames, 'Manage Nicknames')) return need(P.ManageNicknames, 'Manage Nicknames');
      if (!member.manageable) return `Error: ${target}'s role is above the bot's, so it can't change their nickname.`;
      const nick = String(args.name ?? '').trim();
      await member.setNickname(nick || null, why);
      return done(nick ? `${target} is now called ${nick} here.` : `${target}'s nickname is cleared.`, { target, name: nick });
    }
    if (action.startsWith('voice_')) {
      const perm = { voice_disconnect: [P.MoveMembers, 'Move Members'], voice_move: [P.MoveMembers, 'Move Members'], voice_mute: [P.MuteMembers, 'Mute Members'], voice_unmute: [P.MuteMembers, 'Mute Members'], voice_deafen: [P.DeafenMembers, 'Deafen Members'], voice_undeafen: [P.DeafenMembers, 'Deafen Members'] }[action];
      if (!perm) return `Error: unknown voice action "${action}".`;
      if (need(...perm)) return need(...perm);
      const voice = member.voice;
      if (!voice?.channel) return `Error: ${target} isn't in a voice channel right now.`;
      const from = voice.channel.name;
      if (action === 'voice_disconnect') { await voice.disconnect(why); return done(`Disconnected ${target} from ${from}.`, { target, channel: from }); }
      if (action === 'voice_move') {
        const want = clean(args.to ?? args.channel);
        const vcs = guild.channels.cache.filter((c) => c.isVoiceBased());
        const to = vcs.find((c) => c.id === want || c.name.toLowerCase() === want) ?? vcs.find((c) => want && c.name.toLowerCase().includes(want));
        if (!to) return `Error: no voice channel called "${args.to ?? args.channel}". Voice channels: ${vcs.map((c) => c.name).join(', ') || 'none'}.`;
        if (to.id === voice.channelId) return `${target} is already in ${to.name}.`;
        await voice.setChannel(to, why);
        return done(`Moved ${target} from ${from} to ${to.name}.`, { target, channel: to.name, from });
      }
      const on = !action.startsWith('voice_un');
      if (action.endsWith('mute')) await voice.setMute(on, why); else await voice.setDeaf(on, why);
      return done(`${{ voice_mute: 'Server-muted', voice_unmute: 'Unmuted', voice_deafen: 'Server-deafened', voice_undeafen: 'Undeafened' }[action]} ${target} in ${from}${on ? ' (for everyone, until someone undoes it)' : ''}.`, { target, channel: from });
    }
    if (action === 'kick') {
      if (need(P.KickMembers, 'Kick Members')) return need(P.KickMembers, 'Kick Members');
      if (!member.kickable) return `Error: ${target}'s role is above the bot's, so it can't kick them.`;
      const pending = warningsFor(guild.id, member.id);
      await member.kick(why);
      clearWarning(guild.id, member.id);
      return done(`Kicked ${target}${pending ? ` after their warning on ${new Date(pending.ts).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })}` : ''}.`, { target, after_warning: Boolean(pending) });
    }
    if (action === 'ban') {
      if (need(P.BanMembers, 'Ban Members')) return need(P.BanMembers, 'Ban Members');
      if (!member.bannable) return `Error: ${target}'s role is above the bot's, so it can't ban them.`;
      await member.ban({ reason: why, deleteMessageSeconds: Math.min(604800, Math.max(0, Math.round((Number(args.minutes) || 0) * 60))) });
      clearWarning(guild.id, member.id);
      return done(`Banned ${target}.`, { target });
    }
    if (need(P.ManageRoles, 'Manage Roles')) return need(P.ManageRoles, 'Manage Roles');
    const r = findRole(guild, args.role);
    if (!r) return `Error: there's no role called "${args.role}". Roles: ${guild.roles.cache.filter((x) => x.name !== '@everyone').map((x) => x.name).join(', ')}.`;
    if (r.position >= me.roles.highest.position) return `Error: the ${r.name} role is above the bot's own, so it can't hand it out or take it away.`;
    if (action === 'add_role') await member.roles.add(r, why); else await member.roles.remove(r, why);
    return done(`${action === 'add_role' ? 'Gave' : 'Took'} ${r.name} ${action === 'add_role' ? 'to' : 'from'} ${target}.`, { target, role: r.name });
  }
  return `Error: unknown action "${action}".`;
}

// ---- The spam guard: someone sending SPAM_COUNT messages within SPAM_WINDOW, or the same message three times in a
// row, is stopped. The first offence is the one warning plus a 5-minute timeout; the next one while that warning is
// active is a kick. Travis is never touched, bots neither, and only on the owner's own server. ----
const SPAM_COUNT = 6;
const SPAM_WINDOW = 8000;
const seen = new Map(); // userId -> [{ t, text }]
export async function spamGuard(message, isOwner) {
  if (!message.guild || message.author.bot || isOwner(message.author.id)) return;
  if (!isHomeGuild(message.guild)) return;
  const lines = (seen.get(message.author.id) ?? []).filter((x) => Date.now() - x.t < 60000);
  lines.push({ t: Date.now(), text: String(message.content ?? '').trim().toLowerCase() });
  seen.set(message.author.id, lines.slice(-10));
  const burst = lines.filter((x) => Date.now() - x.t < SPAM_WINDOW).length >= SPAM_COUNT;
  const last3 = lines.slice(-3);
  const repeat = last3.length === 3 && last3[0].text && last3.every((x) => x.text === last3[0].text);
  if (!burst && !repeat) return;
  seen.delete(message.author.id);
  const member = message.member;
  const me = message.guild.members.me;
  if (!member?.moderatable) return;
  const reason = burst ? `spam: ${SPAM_COUNT}+ messages in ${SPAM_WINDOW / 1000}s` : 'spam: the same message 3 times';
  if (warningsFor(message.guild.id, member.id) && member.kickable && me.permissions.has(PermissionFlagsBits.KickMembers)) {
    try { await member.kick(reason); }
    catch (err) { log('error', { where: 'spam guard kick', message: `couldn't kick ${member.displayName}: ${err.message}` }); return; }
    clearWarning(message.guild.id, member.id);
    logAction({ action: 'kick', by: 'spam guard', guild: message.guild.name, target: member.displayName, reason: `${reason} (after a warning)`, channel: message.channel.name });
    message.channel.send({ content: `${member.displayName} was kicked for spamming again after a warning.`, allowedMentions: { parse: [] } }).catch(() => {});
    return;
  }
  if (!warningsFor(message.guild.id, member.id)) {
    const delivery = await deliverWarning(message.guild, member, reason, 'spam guard', message.channel);
    logAction({ action: 'warn', by: 'spam guard', guild: message.guild.name, target: member.displayName, reason, delivery: delivery.where, channel: message.channel.name });
  }
  if (!me.permissions.has(PermissionFlagsBits.ModerateMembers)) return;
  try { await member.timeout(5 * 60000, reason); }
  catch (err) { log('error', { where: 'spam guard timeout', message: `couldn't time out ${member.displayName}: ${err.message}` }); return; }
  logAction({ action: 'timeout', by: 'spam guard', guild: message.guild.name, target: member.displayName, minutes: 5, reason, channel: message.channel.name });
  message.channel.send({ content: `${member.displayName} is in a 5-minute timeout for spamming.`, allowedMentions: { parse: [] } }).catch(() => {});
}

// The tool, as Jarvis is offered it.
export const ACTIONS = ['server_info', 'list_channels', 'list_roles', 'list_members', 'member_info', 'warnings', 'log', 'bans', 'audit_log', 'list_invites', 'list_events', 'list_webhooks', 'list_automod', 'list_emojis', 'read_messages',
  'warn', 'kick', 'ban', 'unban', 'timeout', 'untimeout', 'nickname', 'add_role', 'remove_role',
  'voice_move', 'voice_disconnect', 'voice_mute', 'voice_unmute', 'voice_deafen', 'voice_undeafen', 'voice_move_all', 'voice_disconnect_all',
  'create_channel', 'edit_channel', 'delete_channel', 'move_channel', 'clone_channel', 'channel_permissions', 'lock', 'unlock', 'slowmode',
  'create_thread', 'archive_thread', 'unarchive_thread', 'lock_thread', 'unlock_thread',
  'create_role', 'edit_role', 'delete_role', 'post', 'pin', 'unpin', 'delete_message', 'clear', 'move_messages',
  'create_invite', 'revoke_invite', 'edit_server', 'add_emoji', 'rename_emoji', 'delete_emoji', 'add_sticker', 'delete_sticker',
  'create_event', 'cancel_event', 'create_webhook', 'delete_webhook', 'create_automod', 'toggle_automod', 'delete_automod'];
export const MODERATE_TOOL = {
  type: 'function',
  function: {
    name: 'moderate',
    description:
      OWNER + "'s Discord server: every channel, every moderation task, and everything that was posted. Only on servers they own (anywhere else, looking only). Do exactly what they say, the moment they say it; never on your own. A name that doesn't match comes back with the closest names: ask them which, never guess. reason: why, in a few words (theirs, if they gave one); it goes in the log and Discord's audit log. " +
      'Looking: server_info, list_channels, list_roles, list_members (role), member_info (user), warnings (user), log (count: the moderation log), bans, audit_log (count, type), list_invites, list_events, list_webhooks, list_automod, list_emojis. ' +
      'Reading what was posted: read_messages (channel: its name, or "all" for the latest of every channel at once; count: up to 300 in one channel, up to 30 per channel with "all"; user: only theirs; before: a message id, to go further back from there). Oldest first, each with its message id. What is posted from now on reaches you by itself; this reads back before that. ' +
      'Members (user): warn (reason: their one warning, DM\'d), kick, ban (minutes: how much of their recent messages to delete), unban, timeout (minutes) / untimeout, nickname (name; empty clears it), add_role / remove_role (role). ' +
      'Voice: voice_move (user, to), voice_disconnect, voice_mute / voice_unmute, voice_deafen / voice_undeafen (user); voice_move_all (channel, to) and voice_disconnect_all (channel) for everyone in it. ' +
      'Channels (channel: its name; in a text channel, left out means the one ' + OWNER + ' wrote in; in voice or a DM always name it): create_channel (name, type text/voice/category/forum/announcement/stage, category, topic), edit_channel (name, topic, limit: voice user limit, on: age-restricted), delete_channel (channel), move_channel (category or "none", position: 1 is the top), clone_channel (name), channel_permissions (role or user; allow, deny, reset: permission names like "send messages, connect"; force true with neither clears them), lock / unlock (nobody without a role allowed in can post or join), slowmode (minutes). ' +
      'Threads: create_thread (channel, name, message_id to start from one), archive_thread / unarchive_thread / lock_thread / unlock_thread (channel: the thread). ' +
      'Roles: create_role (name, color #rrggbb, hoist, mentionable, allow: its permissions), edit_role (role, and name, color, hoist, mentionable, allow / deny, position), delete_role (role). ' +
      'Messages: post (channel, text: you post it there, as yourself, in any channel), pin / unpin / delete_message (channel, message_id), clear (channel; count: how many of the newest, or all: true for every message in the channel however old; user: only theirs; before: a message id, only older than it; force: true deletes pinned ones too, otherwise they are kept), move_messages (channel: from, to: the channel or thread to move them to; message_id for one, or count of the newest, or all: true; user; before; force for pinned: each is copied there under its writer\'s name and picture with its files, then the original deleted). A big clear or move runs in the background and ' + OWNER + ' gets a DM when it\'s done: when the result says it started, tell them it\'s under way, never that it\'s done. ' +
      'Server: create_invite (channel, minutes: how long it lasts, 0 forever; count: how many uses, 0 unlimited), revoke_invite (code), edit_server (name, description, verification none/low/medium/high/veryhigh, channel: the AFK voice channel with minutes, to: the system messages channel, path or url: a new icon), add_emoji / add_sticker (name, path or url; tags for a sticker), rename_emoji (emoji, name), delete_emoji (emoji), delete_sticker (sticker), create_event (name, start and end: date and time with UTC offset, channel: a voice or stage channel, or location; description), cancel_event (name), create_webhook (channel, name), delete_webhook (name), create_automod (name, keywords, to: a channel for alerts, minutes: a timeout too), toggle_automod (rule, on), delete_automod (rule). ' +
      'If the bot lacks a permission, the result says which: tell ' + OWNER + ' plainly.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ACTIONS },
        user: { type: 'string' }, channel: { type: 'string' }, role: { type: 'string' }, to: { type: 'string' },
        name: { type: 'string' }, type: { type: 'string' }, category: { type: 'string' }, topic: { type: 'string' }, text: { type: 'string' },
        reason: { type: 'string' }, minutes: { type: 'number' }, count: { type: 'number' }, position: { type: 'number' }, limit: { type: 'number' },
        message_id: { type: 'string' }, before: { type: 'string' }, color: { type: 'string' }, hoist: { type: 'boolean' }, mentionable: { type: 'boolean' }, on: { type: 'boolean' }, force: { type: 'boolean' }, all: { type: 'boolean', description: 'clear / move_messages: every message in the channel' },
        allow: { type: 'string' }, deny: { type: 'string' }, reset: { type: 'string' },
        path: { type: 'string' }, url: { type: 'string' }, description: { type: 'string' }, verification: { type: 'string' },
        code: { type: 'string' }, keywords: { type: 'string' }, rule: { type: 'string' }, emoji: { type: 'string' }, sticker: { type: 'string' }, tags: { type: 'string' },
        start: { type: 'string' }, end: { type: 'string' }, location: { type: 'string' },
      },
      required: ['action'],
    },
  },
};

// For scripts/check-cleanup.mjs.
export const _test = { collect, deleteAll };
