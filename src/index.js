import { Client, Events, GatewayIntentBits, Partials, MessageFlags, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config, isOwner, DATA_DIR, OWNER, INSTALLED } from './config.js';
import { log } from './log.js';
import { turn, setDiscordTools } from './brain.js';
import { onBlocked } from './llm.js';
import { join, current, saysWakeWord, split, setGuestRequest } from './voice/call.js';
import * as reflex from './reflex.js';
import * as consolidator from './consolidator.js';
import * as memory from './memory.js';
import * as scholar from './scholar.js';
import * as mind from './mind.js';
import * as thinking from './thinking.js';
import * as desk from './desk.js';
import * as machine from './machine.js';
import * as projects from './projects.js';
import { warmBackup } from './voice/hearing.js';
import { start as startSite } from './site-link.js';
import { moderate, spamGuard, isHomeGuild } from './moderation.js';
import * as music from './music.js';
import * as guests from './guests.js';
import * as screen from './screen.js';
import * as decide from './decide.js';
import * as guiLink from './gui-link.js';
import * as updater from './updater.js';
import { killAll as killWorkers } from './subscriptions.js';
import { addFooter } from './grounding.js';
import * as analytics from './analytics.js';
import * as modelsUp from './models-up.js';

modelsUp.begin(); // every model loaded from here on is unloaded when the assistant is gone, however that happens

// The analytics (analytics.js): every logged row counted by the hour from here on, and what the log still holds
// counted first.
analytics.start();

// Jarvis, fast: the workshop Jarvis's Discord login, voice and keys, with nothing in front of the reply but the model
// and full control of this PC. The assistant answers Travis (OWNER_IDS): in DMs, in a server channel when they're named, mentioned
// or replied to, and in voice when Travis says "Jarvis". The people Travis approves (guests.js) are answered the same
// ways, with a guest's tools only: talk, music, searches, research, projects; nothing that changes the PC.

if (!config.token) { console.error('DISCORD_TOKEN is empty in .env'); process.exit(1); }
if (!config.ownerIds.length) { console.error('OWNER_IDS is empty in .env: nobody would be listened to'); process.exit(1); }

const RESTART = path.join(DATA_DIR, 'restart.json');
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMembers],
  partials: [Partials.Channel],
});

let lastText = null; // where Travis last wrote: voice transcripts and notices go there

async function ownerVoiceChannel() {
  for (const guild of client.guilds.cache.values()) {
    for (const id of config.ownerIds) {
      const member = guild.members.cache.get(id) ?? (await guild.members.fetch(id).catch(() => null));
      if (member?.voice?.channel) return member.voice.channel;
    }
  }
  return null;
}

async function voiceTool({ action }) {
  if (action === 'leave') {
    const c = current();
    if (!c) return 'Not in a voice call.';
    c.leave('asked');
    return `Left ${c.channelName}.`;
  }
  const channel = await ownerVoiceChannel();
  if (!channel) return OWNER + ' is not in a voice channel right now, so there is nothing to join.';
  const c = await join(channel, lastText ?? channel);
  return `In ${c.channelName}, listening to ${OWNER}.`;
}

function restartSelf() {
  if (process.env.JARVIS_SUPERVISED !== '1') return `Error: I wasn't started by ${INSTALLED ? 'the OpenSteward application' : 'start.bat'}, so nothing would bring me back. Restart me by hand.`;
  writeFileSync(RESTART, JSON.stringify({ at: Date.now(), voice: current()?.channelId ?? null, text: lastText?.id ?? null }));
  log('restart', { message: 'asked for' });
  setTimeout(() => { current()?.leave('restart'); setTimeout(() => process.exit(0), 1500); }, 3000);
  return 'Restarting in a few seconds; back within about ten.';
}

// The server (moderation.js): it acts on the server Travis owns. Asked in one of its text channels, that channel is
// "here" (a channel left out of the order means that one); asked in voice or a DM, there is no "here".
function moderateTool(args, ctx = {}) {
  const asked = String(ctx.place ?? '').startsWith('text:') ? client.channels.cache.get(ctx.place.slice(5)) : null;
  const guild = asked?.guild && isHomeGuild(asked.guild) ? asked.guild : client.guilds.cache.find((g) => isHomeGuild(g)) ?? asked?.guild ?? null;
  return moderate(args, { client, guild, channel: asked?.guild ? asked : null });
}

setDiscordTools({ voice: voiceTool, restart_self: restartSelf, moderate: moderateTool });

// The research desk (scholar.js): it follows every line, and a finished report is brought up here. Asked for in text:
// posted where the owner asked. Asked for in voice, or compiled on the assistant's own: said out loud in the call at a quiet moment, and
// posted in the call's text channel (or where Travis last wrote, when there's no call).
memory.onLine(scholar.lineAdded);
scholar.setAnnouncer(async ({ topic, failed, spoken, short, file, name, asked, place, quiet }) => {
  const c = current();
  const inText = String(place ?? '').startsWith('text:') ? await client.channels.fetch(place.slice(5)).catch(() => null) : null;
  const channel = inText ?? c?.text ?? lastText;
  if (failed) {
    const line = `Sir, the research on ${topic} failed: ${failed}`;
    if (c && !inText) c.say(line);
    await channel?.send({ content: `📚 ${line}`.slice(0, 2000), allowedMentions: { parse: [] } });
    return;
  }
  mind.learned(1); // a report compiled is something the assistant learned (their pressure: growth, reflection)
  mind.good('job'); // and a job done
  const head = `📚 **${asked ? 'Report' : 'Compiled for you'}: ${topic}**\n${short}`.slice(0, 2000);
  if (channel) await channel.send({ content: head, files: [{ attachment: file, name }], allowedMentions: { parse: [] } });
  else log('research', { message: 'no channel to post the report in', topic, file });
  if (quiet) { log('research', { message: 'their own research is switched off; the report is in the channel only, not said', topic }); return; }
  if (c && !inText) {
    const said = await c.speakUp(spoken);
    if (said) mind.said(spoken, asked ? OWNER : null);
    log('research', { message: said ? 'spoke up with the report' : 'no quiet moment in 10 minutes; the report is in the channel only', topic });
  }
});

// The music (music.js): the call the assistant is in for playing, and a finished song posted where Travis asked for it (a text
// channel), else in the call's text channel, else where Travis last wrote. A failed send throws, so music.js can
// post where the file is instead.
music.setHooks({
  call: current,
  post: async ({ place, content, file, name }) => {
    const inText = String(place ?? '').startsWith('text:') ? await client.channels.fetch(place.slice(5)).catch(() => null) : null;
    const channel = inText ?? current()?.text ?? lastText;
    if (!channel) { log('music', { message: 'no channel to post in', content: String(content).slice(0, 200) }); return; }
    await channel.send({ content: String(content).slice(0, 2000), ...(file && { files: [{ attachment: file, name }] }), allowedMentions: { parse: [] } });
  },
});

// Amy's training desk (desk.js): what it reports goes to Travis in a DM, every time (they asked to be told when it's done
// and to follow the progress); the start, done and failed are also said out loud in a call the assistant is in, at a quiet moment.
desk.setAnnouncer(async ({ text, spoken }) => {
  let sent = false;
  for (const id of config.ownerIds) {
    const user = await client.users.fetch(id).catch(() => null);
    if (!user) continue;
    for (const chunk of split(`🧠 ${text}`)) await user.send({ content: chunk, allowedMentions: { parse: [] } });
    sent = true;
    break;
  }
  if (!sent) await lastText?.send({ content: `🧠 ${text}`.slice(0, 2000), allowedMentions: { parse: [] } });
  const c = current();
  if (c && spoken) { const said = await c.speakUp(spoken); if (said) mind.said(spoken, OWNER); }
});

// The PC and the home network (machine.js): alerts and security changes go to Travis in a DM, and only a DM.
// 2026-12-08, Travis: "I don't want [them] narrating the temperature stuff and like that. Just send me a DM about it."
machine.setAnnouncer(async ({ text }) => {
  let sent = false;
  for (const id of config.ownerIds) {
    const user = await client.users.fetch(id).catch(() => null);
    if (!user) continue;
    for (const chunk of split(text)) await user.send({ content: chunk, allowedMentions: { parse: [] } });
    sent = true;
    break;
  }
  if (!sent) await lastText?.send({ content: text.slice(0, 2000), allowedMentions: { parse: [] } });
});

// Workflows on a schedule (screen.js): how each run went goes to Travis in a DM; one that didn't finish is also said in
// a call the assistant is in, at a quiet moment.
screen.setAnnouncer(async ({ text, spoken }) => {
  const dm = await ownerDm();
  const to = dm ?? lastText;
  for (const chunk of split(text)) await to?.send({ content: chunk, allowedMentions: { parse: [] } }).catch((err) => log('error', { where: 'screen notice', message: err.message }));
  const c = current();
  if (c && spoken) { const said = await c.speakUp(spoken); if (said) mind.said(spoken, OWNER); }
});

// An empty answer from the model anywhere but a turn (a turn says it in the reply): Travis gets a DM at once with
// where, what it cost and why (llm.js emptyAnswer). 2026-12-14, Travis: "Anytime I get a non-response empty thing and
// they're going to start charging me ... that's got to be flagged and addressed immediately."
onBlocked(async ({ where, message }) => {
  const text = `⚠️ Empty answer from the model (${where}): ${message}`;
  for (const id of config.ownerIds) {
    const user = await client.users.fetch(id).catch(() => null);
    if (user) { await user.send({ content: text.slice(0, 2000), allowedMentions: { parse: [] } }).catch((err) => log('error', { where: 'blocked notice', message: err.message })); return; }
  }
  await lastText?.send({ content: text.slice(0, 2000), allowedMentions: { parse: [] } }).catch(() => {});
});

// Projects (projects.js): updates go to the channels Travis named for the project, in their server (by name, #name, a
// channel mention or an id; "dm" or "me" is a DM to them), or to them in a DM when they named none. The start, the end and
// a step that needs them are also said out loud in a call the assistant is in, at a quiet moment (never holding the project up).
const POSTABLE = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread]);
const homeGuild = () => client.guilds.cache.find((g) => isHomeGuild(g)) ?? client.guilds.cache.first() ?? null;
async function ownerDm() {
  for (const id of config.ownerIds) { const u = await client.users.fetch(id).catch(() => null); if (u) return u.createDM().catch(() => null); }
  return null;
}
async function projectTargets(p) {
  const out = [];
  for (const c of p.channels ?? []) { const ch = await client.channels.fetch(c.id).catch(() => null); if (ch?.send) out.push(ch); }
  if (!out.length) { const dm = await ownerDm(); if (dm) out.push(dm); }
  return out;
}
projects.setDiscord({
  resolve: async (names) => {
    const guild = homeGuild();
    if (guild) await guild.channels.fetch().catch(() => {});
    const norm = (s) => String(s).toLowerCase().replace(/^#/, '').replace(/[\s_]+/g, '-').trim();
    const postable = guild ? [...guild.channels.cache.values()].filter((c) => POSTABLE.has(c.type)) : [];
    return Promise.all(names.map(async (asked) => {
      if (/^(dm|dms|me|my dms?|direct messages?|private)$/i.test(asked.trim())) { const dm = await ownerDm(); return dm ? { asked, id: dm.id, name: `DM to ${OWNER}` } : { asked }; }
      const want = norm(asked.replace(/^<#(\d+)>$/, '$1'));
      const c = postable.find((x) => x.id === want) ?? postable.find((x) => norm(x.name) === want) ?? postable.find((x) => norm(x.name).includes(want));
      return c ? { asked, id: c.id, name: c.name } : { asked };
    }));
  },
  post: async (p, text, { file, spoken, milestone } = {}) => {
    if (milestone && p.status === 'done') mind.good('job'); // the project is finished
    const targets = await projectTargets(p);
    // Stuck or needing the owner: a DM as well, every time. 2026-12-14: a project stuck with the notice only in
    // #projects-and-progress and the spoken line waiting on a quiet room; Travis wasn't told.
    if (milestone && !targets.some((ch) => ch.type === ChannelType.DM)) { const dm = await ownerDm(); if (dm) targets.push(dm); }
    for (const ch of targets) {
      const chunks = split(text);
      for (let i = 0; i < chunks.length; i++) {
        const last = i === chunks.length - 1;
        await ch.send({ content: chunks[i], ...(last && file && { files: [{ attachment: file, name: path.basename(file) }] }), allowedMentions: { parse: [] } })
          .catch((err) => log('error', { where: 'project post', channel: ch.id, message: err.message }));
      }
    }
    const c = current();
    if (c && spoken) c.speakUp(spoken).then((said) => { if (said) mind.said(spoken, OWNER); }).catch(() => {});
  },
  // Where a worker's question would be asked (none should be: starting the project approved its ordinary calls).
  place: (p) => (p.channels?.[0]?.id ? `text:${p.channels[0].id}` : `project:${p.id}`),
  say: async (p, t) => { const [ch] = await projectTargets(p); await ch?.send({ content: `🔧 [${p.name}] ${t}`.slice(0, 2000), allowedMentions: { parse: [] } }).catch(() => {}); },
});

// Guests (guests.js): people Travis approves can talk to Jarvis. Travis is asked in a DM with buttons, both to let a
// new person in and to start or change a project a guest asked for. Only Travis's click counts; a question about a
// guest's project left unanswered for 15 minutes is a no.
const ASK_MS = 15 * 60_000;
const asks = new Map(); // token -> { resolve, timer, message }
const buttons = (yesId, noId, yes = 'Yes', no = 'No') => [new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(yesId).setLabel(yes).setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId(noId).setLabel(no).setStyle(ButtonStyle.Danger))];
guests.setAsker(async (text) => {
  const dm = await ownerDm();
  if (!dm) return false;
  const token = randomUUID().slice(0, 12);
  const message = await dm.send({ content: `🛂 ${text}`.slice(0, 1900) + '\nGo ahead?', components: buttons(`ask:${token}:yes`, `ask:${token}:no`), allowedMentions: { parse: [] } });
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      asks.delete(token);
      message.edit({ content: `${message.content}\n*No answer in 15 minutes: not done.*`.slice(0, 2000), components: [] }).catch(() => {});
      resolve(false);
    }, ASK_MS);
    asks.set(token, { resolve, timer, message });
  });
});
// Where to tell someone they were approved: where they asked (a channel, their DM, or the call's text channel).
async function placeChannel(place, userId) {
  if (String(place ?? '').startsWith('text:')) return client.channels.fetch(place.slice(5)).catch(() => null);
  if (place === 'voice') return current()?.text ?? null;
  return userId ? (await client.users.fetch(userId).catch(() => null))?.createDM().catch(() => null) : null;
}
guests.setHooks({
  find: async (who) => {
    const guild = homeGuild();
    if (!guild) return [];
    const id = /^<@!?(\d+)>$/.exec(who)?.[1] ?? (/^\d{15,}$/.test(who) ? who : null);
    if (id) { const m = await guild.members.fetch(id).catch(() => null); return m ? [{ id: m.id, name: m.displayName }] : []; }
    const found = await guild.members.fetch({ query: who.replace(/^@/, ''), limit: 5 }).catch(() => null);
    return [...(found?.values() ?? [])].filter((m) => !m.user.bot && !isOwner(m.id)).map((m) => ({ id: m.id, name: m.displayName }));
  },
  told: async ({ id, place }) => {
    const ch = await placeChannel(place, id);
    await ch?.send({ content: `<@${id}> ${OWNER} approved you. You can talk to me now.`, allowedMentions: { users: [id] } });
  },
});
// Someone not on the list spoke to the assistant: Travis is asked once (a DM with Approve / Deny), and they're told once.
async function guestRequest({ id, name, text, place, reply }) {
  const state = guests.request({ id, name, text, place });
  if (state !== 'new') return state;
  const dm = await ownerDm();
  const where = place === 'voice' ? 'in the voice call' : String(place).startsWith('text:') ? (client.channels.cache.get(place.slice(5))?.type === ChannelType.DM ? 'in a DM' : `in #${client.channels.cache.get(place.slice(5))?.name ?? 'a channel'}`) : '';
  await dm?.send({ content: `🛂 **${name}** (<@${id}>) wants to talk to me ${where}: "${String(text).slice(0, 300)}"\nApprove them? (Approved people can talk with me and ask for music, searches, research and projects; never anything that changes the PC.)`.slice(0, 2000),
    components: buttons(`guest:approve:${id}`, `guest:deny:${id}`, 'Approve', 'Deny'), allowedMentions: { parse: [] } })
    .catch((err) => log('error', { where: 'guest request dm', message: err.message }));
  await reply?.('I need ' + OWNER + '\'s okay before I can talk with you. I\'ve asked them.').catch(() => {});
  return state;
}
// In the call, someone not on the list saying "Jarvis": the same, told in the call's text channel (voice/call.js).
setGuestRequest((r) => guestRequest({ ...r, place: 'voice', reply: async (t) => { await current()?.text?.send({ content: `<@${r.id}> ${t}`, allowedMentions: { users: [r.id] } }); } }));

// Word from the coder (Travis has work done on Jarvis's code and wants Jarvis to tell them when it's finished): the
// coder leaves data/coder-note.md, plain words as they should be said. Looked for at start and every 5 seconds. It
// goes into the conversation (so the assistant can answer questions about it), is posted where Travis is (the call's text
// channel, where they last wrote, or a DM), and is said out loud in a call at a quiet moment. Then the file is gone.
const CODER_NOTE = path.join(DATA_DIR, 'coder-note.md');
async function coderNote() {
  if (!existsSync(CODER_NOTE)) return;
  let text = '';
  try { text = readFileSync(CODER_NOTE, 'utf8').trim(); rmSync(CODER_NOTE, { force: true }); } catch (err) { log('error', { where: 'coder note', message: err.message }); return; }
  if (!text) return;
  log('coder-note', { text });
  memory.roomLine(`The coder (a note left for you, to pass on to ${OWNER})`, text, 'coder');
  const line = `Sir, word from the coder. ${text}`;
  const c = current();
  // In a call: said out loud (speakUp posts what was said in the call's text channel itself).
  if (c) {
    const said = await c.speakUp(line);
    if (said) mind.said(line, OWNER);
    log('coder-note', { message: said ? 'said out loud in the call' : 'no quiet moment in 10 minutes; posted only' });
    if (said && config.voice.postTranscripts && c.text) return;
  }
  let channel = c?.text ?? lastText;
  if (!channel) for (const id of config.ownerIds) { channel = await client.users.fetch(id).catch(() => null); if (channel) break; }
  for (const chunk of split(`🛠️ ${line}`)) await channel?.send({ content: chunk, allowedMentions: { parse: [] } }).catch((err) => log('error', { where: 'coder note post', message: err.message }));
}

client.once(Events.ClientReady, async (c) => {
  log('ready', { message: `Online as ${c.user.tag}, model ${config.openrouter.model}` });
  desk.watch(); // Amy's training desk: tells Travis about her runs and sets as they go
  machine.start(); // the PC and the home network: every sensor, history, alerts, security watch, dashboard (machine.js)
  consolidator.start(); // memory's background passes (consolidator.js)
  startSite(); // the AI Evolution site, where the assistant is the owner's AI (site-link.js)
  mind.start(); // the pressure's heartbeat (mind.js): every 15 s, and the temperature with it
  thinking.start(); // background thinking in quiet stretches, on Travis's subscriptions (thinking.js)
  projects.start(); // the projects (projects.js): one that was running carries on
  screen.startScheduler(); // scheduled workflows (screen.js): checked every 15 s
  screen.online(); // the rim round the owner's screen: on while the assistant runs (blue), working (brighter), errors (red)
  decide.start().catch((err) => log('error', { where: 'decision engine', message: err.message })); // laya on the CPU (decide.js), about a minute to load
  warmBackup().catch(() => {}); // the backup ear, loaded now (its failure is logged; the next line tries again)
  updater.start(); // new releases on GitHub (updater.js): checked a minute from now and every few hours; Travis told once each
  // Setup just finished (setup/server.mjs leaves data/setup/greet.json): say hello to the owner in a DM, once.
  const greet = path.join(DATA_DIR, 'setup', 'greet.json');
  if (existsSync(greet)) {
    try {
      const dm = await ownerDm();
      if (dm) {
        await dm.send(`Hello, ${OWNER}. Setup is finished and I'm online. Talk to me here, in any channel of your server, or join a voice channel and say my name. To change anything you chose, ${INSTALLED ? 'right-click the OpenSteward icon by the clock and choose Setup' : 'open setup.bat in my folder'}.`);
        rmSync(greet, { force: true });
        log('setup', { message: 'said hello to the owner after setup' });
      } else log('error', { where: 'setup hello', message: 'no DM with the owner could be opened (OWNER_IDS)' });
    } catch (err) { log('error', { where: 'setup hello', message: err.message }); }
  }
  // Back from a restart (the assistant's own): the same text channel. Any start: into Travis's voice call if they're in one. Found
  // 2026-12-02: started any other way (start.bat after a crash, or the window closed and opened), the assistant stayed out of the
  // call and didn't hear a word Travis said there.
  let marker = null;
  if (existsSync(RESTART)) {
    try { marker = JSON.parse(readFileSync(RESTART, 'utf8')); } catch {}
    rmSync(RESTART, { force: true });
    if (marker && Date.now() - marker.at > 5 * 60_000) marker = null;
  }
  if (marker?.text) lastText = await client.channels.fetch(marker.text).catch(() => null);
  const channel = await ownerVoiceChannel();
  if (channel) {
    await join(channel, lastText ?? channel).catch((err) => log('error', { where: 'join on start', message: err.message }));
    log('voice', { message: `joined ${channel.name} on start (${OWNER} is in it)` });
  }
  if (marker) lastText?.send({ content: 'Back online, sir.', allowedMentions: { parse: [] } }).catch(() => {});
  let noting = false;
  const note = () => { if (noting) return; noting = true; coderNote().catch((err) => log('error', { where: 'coder note', message: err.message })).finally(() => { noting = false; }); };
  note();
  setInterval(note, 5000);
});

// Text: one turn at a time per person, so each thread stays in order. Travis's turns have their own line, so a guest's
// turn (or a guest's project waiting on Travis's button) never holds the owner up.
const chains = new Map();
const queueTurn = (key, fn) => { const next = (chains.get(key) ?? Promise.resolve()).then(fn); chains.set(key, next.catch(() => {})); return next; };

// Jarvis's window (gui/, gui-link.js): Travis's lines there share one turn line with Discord, so everything stays in
// order; the call is joined and left as /join and /leave do; an approved guest is told where they asked.
guiLink.setHooks({
  queueTurn,
  join: () => voiceTool({ action: 'join' }),
  leave: () => voiceTool({ action: 'leave' }),
  ownerChannel: ownerVoiceChannel,
  discord: () => client,
  restart: restartSelf,
  told: async (e) => { const ch = await placeChannel(e.place, e.id); await ch?.send({ content: `<@${e.id}> ${OWNER} approved you. You can talk to me now.`, allowedMentions: { users: [e.id] } }); },
});
guiLink.start();
// Updates (updater.js): a new release is told to Travis in a DM once per version; updating restarts the assistant into it.
updater.setHooks({
  restart: restartSelf,
  tell: async (text) => { const dm = await ownerDm(); await dm?.send({ content: text, allowedMentions: { parse: [] } }); },
  notify: async (s) => {
    const dm = await ownerDm();
    const notes = s.notes ? `\n\n${s.notes.length > 1200 ? `${s.notes.slice(0, 1200)}…` : s.notes}` : '';
    const text = `⬆️ **Update available: ${s.latest}** (I'm on ${s.current}).${notes}\n\n${s.url}\nSay "update yourself", or press **Update now** on Home in my window.`;
    for (const chunk of split(text)) await dm?.send({ content: chunk, allowedMentions: { parse: [] } });
  },
});
// Every channel (Travis, 2026-12-04: "total access to the Discord server, every channel"): every message anyone posts
// in any channel the assistant can see goes into the conversation as it's posted, with who posted it and where, the same way the
// room's talk in a call does. They still answer only Travis, and only when Travis names them. Their own posts aren't taken
// (they know what they said).
function posted(message) {
  const text = [message.content, message.attachments.size ? `(attached: ${[...message.attachments.values()].map((a) => a.name).join(', ')})` : '',
    !message.content && message.embeds.length ? `(embed: ${message.embeds.map((e) => [e.title, e.description].filter(Boolean).join(': ')).join(' | ').slice(0, 600)})` : ''].filter(Boolean).join(' ').trim();
  if (!text) return;
  const owner = isOwner(message.author.id);
  const who = `${owner ? OWNER :(message.member?.displayName ?? message.author.globalName ?? message.author.username)}${message.author.bot ? ' (bot)' : ''} in #${message.channel.name}`;
  memory.roomLine(who, text, `#${message.channel.name}`);
}

client.on(Events.MessageCreate, (message) => {
  if (message.author.id === client.user.id) return;
  if (message.guild) spamGuard(message, isOwner).catch((err) => log('error', { where: 'spam guard', message: err.message }));
  if (message.author.bot) { if (message.guild) posted(message); return; }
  if (!isOwner(message.author.id)) { guestMessage(message); return; }
  // Jarvis asked here to approve a tool call (reflex.js): this message is the answer, named or not.
  const place = `text:${message.channel.id}`;
  if (reflex.answer(place, message.content)) return;
  const dm = message.channel.type === ChannelType.DM;
  const named = saysWakeWord(message.content) || message.mentions.users.has(client.user.id) || (message.reference && message.mentions.repliedUser?.id === client.user.id);
  // Travis's own line in a channel, not to Jarvis: kept like anyone's.
  if (!dm && !named) { posted(message); return; }
  const text = message.content.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
  if (!text) return;
  lastText = message.channel;
  queueTurn('travis', async () => {
    const typing = setInterval(() => message.channel.sendTyping().catch(() => {}), 8000);
    message.channel.sendTyping().catch(() => {});
    try {
      const { text: said, claim } = await turn({
        text, where: dm ? 'DM' : `#${message.channel.name}`, place,
        say: (t) => message.channel.send({ content: `🔧 ${t}`, allowedMentions: { parse: [] } }).catch((err) => log('error', { where: 'reflex ask', message: err.message })),
      });
      const chunks = split(said || 'Done, sir.');
      let last = await message.reply({ content: chunks[0], allowedMentions: { repliedUser: false, parse: [] } });
      for (const chunk of chunks.slice(1)) last = await message.channel.send({ content: chunk, allowedMentions: { parse: [] } });
      // The claim check's footer (grounding.js), added under the reply when it's done; the next turn doesn't wait on it.
      if (said) addFooter(last, message.channel, claim).catch((err) => log('error', { where: 'claim check footer', message: err.message }));
    } catch (err) {
      log('error', { where: 'text turn', message: err.message });
      await message.reply({ content: `That failed: ${err.message}`, allowedMentions: { repliedUser: false, parse: [] } }).catch(() => {});
    } finally { clearInterval(typing); }
  });
});

// Anyone else (guests.js). Speaking to the assistant is a DM, or naming, mentioning or replying to them in a channel. Approved:
// answered, with a guest's tools only. Not approved: Travis is asked once, and they're told once. Turned down: ignored.
// Everything posted in a channel still goes into the conversation as the room's talk, as before.
function guestMessage(message) {
  const dm = message.channel.type === ChannelType.DM;
  const named = saysWakeWord(message.content) || message.mentions.users.has(client.user.id) || (message.reference && message.mentions.repliedUser?.id === client.user.id);
  if (!dm && !named) { if (message.guild) posted(message); return; }
  const text = message.content.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
  const id = message.author.id;
  const name = message.member?.displayName ?? message.author.globalName ?? message.author.username;
  const place = `text:${message.channel.id}`;
  if (!guests.isApproved(id)) {
    if (message.guild) posted(message);
    if (guests.isDenied(id) || !text) return;
    guestRequest({ id, name, text, place, reply: (t) => message.reply({ content: t, allowedMentions: { repliedUser: false, parse: [] } }) })
      .catch((err) => log('error', { where: 'guest request', message: err.message }));
    return;
  }
  if (!text) return;
  queueTurn(`guest:${id}`, async () => {
    const typing = setInterval(() => message.channel.sendTyping().catch(() => {}), 8000);
    message.channel.sendTyping().catch(() => {});
    try {
      const { text: said, claim } = await turn({ text, where: dm ? `DM with ${name}` : `#${message.channel.name}`, place, guest: { id, name } });
      const chunks = split(said || 'Done.');
      let last = await message.reply({ content: chunks[0], allowedMentions: { repliedUser: false, parse: [] } });
      for (const chunk of chunks.slice(1)) last = await message.channel.send({ content: chunk, allowedMentions: { parse: [] } });
      if (said) addFooter(last, message.channel, claim).catch((err) => log('error', { where: 'claim check footer', message: err.message }));
    } catch (err) {
      log('error', { where: 'guest text turn', guest: name, message: err.message });
      await message.reply({ content: `That failed: ${err.message}`, allowedMentions: { repliedUser: false, parse: [] } }).catch(() => {});
    } finally { clearInterval(typing); }
  });
}

// The slash commands the workshop registered for this login: /join and /leave work here; anything else, and anyone
// but Travis, gets a quiet no.
client.on(Events.InteractionCreate, async (i) => {
  if (i.isButton()) return guestButton(i).catch((err) => log('error', { where: 'guest button', message: err.message }));
  if (!i.isChatInputCommand()) return;
  if (!isOwner(i.user.id)) return i.reply({ content: `I only take orders from ${OWNER}.`, flags: MessageFlags.Ephemeral }).catch(() => {});
  try {
    if (i.commandName === 'join') {
      lastText = i.channel ?? lastText;
      await i.deferReply();
      await i.editReply(await voiceTool({ action: 'join' }));
    } else if (i.commandName === 'leave') {
      await i.reply(await voiceTool({ action: 'leave' }));
    } else {
      await i.reply({ content: `/${i.commandName} belongs to the workshop. Just tell me what you need.`, flags: MessageFlags.Ephemeral });
    }
  } catch (err) {
    log('error', { where: `/${i.commandName}`, message: err.message });
    (i.deferred ? i.editReply(`Couldn't: ${err.message}`) : i.reply({ content: `Couldn't: ${err.message}`, flags: MessageFlags.Ephemeral })).catch(() => {});
  }
});

// Travis's Approve / Deny on a new person, and Yes / No on a guest's project (guests.js). Only Travis's click counts.
async function guestButton(i) {
  const [kind, a, b] = String(i.customId).split(':');
  if (kind !== 'guest' && kind !== 'ask') return;
  if (!isOwner(i.user.id)) return i.reply({ content: `Only ${OWNER} can answer that.`, flags: MessageFlags.Ephemeral });
  if (kind === 'ask') {
    const q = asks.get(a);
    if (!q) return i.update({ content: `${i.message.content}\n*Already settled.*`.slice(0, 2000), components: [] });
    asks.delete(a);
    clearTimeout(q.timer);
    q.resolve(b === 'yes');
    return i.update({ content: `${i.message.content}\n**${b === 'yes' ? 'Yes' : 'No'}.**`.slice(0, 2000), components: [] });
  }
  const name = guests.nameOf(b) ?? b;
  if (a === 'approve') {
    const e = guests.approve(b);
    await i.update({ content: `${i.message.content}\n**Approved.** ${name} can talk to me now.`.slice(0, 2000), components: [] });
    const ch = await placeChannel(e.place, b);
    await ch?.send({ content: `<@${b}> ${OWNER} approved you. You can talk to me now.`, allowedMentions: { users: [b] } }).catch(() => {});
  } else {
    guests.deny(b);
    await i.update({ content: `${i.message.content}\n**Turned down.** I'll ignore ${name}.`.slice(0, 2000), components: [] });
  }
}

// The assistant only listens to Travis: when Travis leaves the call, so do they.
client.on(Events.VoiceStateUpdate, (before, after) => {
  const c = current();
  if (!c || !isOwner(after.id)) return;
  if (before.channelId === c.channelId && after.channelId !== c.channelId) c.leave(`${OWNER} left`);
});

client.on(Events.ShardDisconnect, (e) => log('gateway', { message: `disconnected (code ${e?.code})` }));
client.on(Events.ShardResume, () => log('gateway', { message: 'resumed' }));
client.on(Events.Error, (err) => log('error', { where: 'discord', message: err.message }));
process.on('unhandledRejection', (err) => log('error', { where: 'unhandled', message: String(err?.stack ?? err).slice(0, 500) }));
// How the assistant went down, kept every time (2026-12-01: twice they were gone with nothing in the log). Closing the window is
// SIGHUP, Ctrl+C SIGINT, Ctrl+Break SIGBREAK; a crash is the uncaught error itself.
for (const sig of ['SIGHUP', 'SIGINT', 'SIGBREAK', 'SIGTERM']) process.on(sig, () => { if (sig === 'SIGHUP') modelsUp.closing(); log('exit', { why: `${sig}${sig === 'SIGHUP' ? ' (the window was closed)' : ''}` }); process.exit(0); });
// The installed application (gui/desktop.js) asks them to stop this way when the owner quits it or an update goes in.
process.on('message', (m) => { if (m?.type === 'quit') { if (m.closing) modelsUp.closing(); log('exit', { why: 'the application asked (quit or update)' }); process.exit(0); } });
process.on('uncaughtException', (err) => { log('exit', { why: 'crashed', message: String(err?.stack ?? err).slice(0, 800) }); process.exit(1); });
// The screen's models, overlay and decision engine go with the assistant, and so does every project worker (subscriptions.js)
// with all it started.
process.on('exit', (code) => { log('exit', { why: 'process ended', code }); try { killWorkers(); } catch {} try { screen.shutdown(); } catch {} try { decide.stop(); } catch {} });

client.login(config.token);
