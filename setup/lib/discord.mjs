// The Discord side of setup, all from the bot's own token: who the bot is, which application it belongs to and who
// owns that (the owner is who Jarvis takes orders from), whether the two privileged switches are on, the invite
// link, and which servers it has joined. Nothing here needs Discord's Developer Mode or copied IDs.
const API = 'https://discord.com/api/v10';

async function call(token, route) {
  const r = await fetch(`${API}${route}`, { headers: { Authorization: `Bot ${token}`, 'User-Agent': 'DiscordBot (jarvis-setup, 1.0)' }, signal: AbortSignal.timeout(15_000) });
  let body = null;
  try { body = await r.json(); } catch { /* empty */ }
  return { ok: r.ok, status: r.status, body };
}

// Application flags: the "on" bit for big (verified) bots, and the "limited" bit the switch sets for bots in under
// 100 servers. Either means it's on.
const FLAG = { members: [1 << 14, 1 << 15], content: [1 << 18, 1 << 19], presence: [1 << 12, 1 << 13] };
const on = (flags, [a, b]) => Boolean((flags & a) || (flags & b));

// The two invite choices. Everything: Administrator, which the moderation and server tools need (roles, channels,
// kicks, timeouts, moving people between calls). Talk and voice: only what conversation needs.
const P = (n) => 1n << BigInt(n);
export const PERMISSIONS = {
  full: { label: 'Everything (Administrator)', bits: P(3), why: 'Lets them run your server for you: make channels and roles, moderate, move people between calls. They still ask you before any change.' },
  talk: {
    label: 'Talk and voice only',
    bits: P(6) | P(10) | P(11) | P(13) | P(14) | P(15) | P(16) | P(20) | P(21) | P(25) | P(38),
    why: 'Read and send messages, files and reactions, join calls, speak and hear. Their server-management tools won\'t work.',
  },
};

export function inviteUrl(appId, which = 'full') {
  const p = PERMISSIONS[which] ?? PERMISSIONS.full;
  return `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot%20applications.commands&permissions=${p.bits.toString()}`;
}

export async function checkToken(raw) {
  const token = String(raw ?? '').trim().replace(/^Bot\s+/i, '');
  if (!token) return { ok: false, message: 'Paste the bot token first.' };
  if (!/^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/.test(token)) return { ok: false, message: 'That doesn\'t look like a bot token. On the Bot page, click Reset Token and copy the long code it shows (three parts joined by dots).' };
  let me;
  try { me = await call(token, '/users/@me'); } catch (err) { return { ok: false, message: `Couldn't reach Discord: ${err.message}` }; }
  if (me.status === 401) return { ok: false, message: 'Discord turned this token down. Tokens change every time Reset Token is clicked: copy the newest one.' };
  if (!me.ok) return { ok: false, message: `Discord answered ${me.status}. Try again in a moment.` };
  if (!me.body?.bot) return { ok: false, message: 'That is a user account token, not a bot token. Use the token from the Bot page of your application.' };
  const app = await call(token, '/applications/@me');
  if (!app.ok) return { ok: false, message: `The token works, but Discord didn't return its application (${app.status}).` };
  const a = app.body;
  const flags = Number(a.flags ?? 0);
  // The owner: the application's owner, or the team owner when the application belongs to a team.
  let owner = a.owner ? { id: a.owner.id, name: a.owner.global_name || a.owner.username } : null;
  if (a.team) {
    const m = (a.team.members ?? []).find((x) => x.user?.id === a.team.owner_user_id);
    owner = { id: a.team.owner_user_id, name: m?.user?.global_name || m?.user?.username || 'the team owner', team: a.team.name };
  }
  return {
    ok: true, token,
    bot: { id: me.body.id, name: me.body.username, avatar: me.body.avatar ? `https://cdn.discordapp.com/avatars/${me.body.id}/${me.body.avatar}.png?size=128` : null },
    app: { id: a.id, name: a.name },
    owner,
    intents: { members: on(flags, FLAG.members), content: on(flags, FLAG.content) },
    invite: { full: inviteUrl(a.id, 'full'), talk: inviteUrl(a.id, 'talk') },
    portal: `https://discord.com/developers/applications/${a.id}/bot`,
  };
}

export async function guilds(raw) {
  const token = String(raw ?? '').trim().replace(/^Bot\s+/i, '');
  const r = await call(token, '/users/@me/guilds');
  if (!r.ok) return { ok: false, message: `Discord answered ${r.status}.` };
  return { ok: true, guilds: (r.body ?? []).map((g) => ({ id: g.id, name: g.name, icon: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=64` : null })) };
}
