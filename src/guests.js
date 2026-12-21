import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, OWNER } from './config.js';
import { log } from './log.js';

// Guests (Travis, 2026-12-13): other people can talk to Jarvis, but only once Travis approves them. They can talk,
// ask for music, internet searches and research, and projects; nothing they ask for may change anything on the owner's PC.
//
//   data/guests.json   { approved: { id: { name, at } }, denied: { id: { name, at } }, pending: { id: { name, text, place, at } } }
//
// Someone not on the list who speaks to Jarvis (a DM, naming or mentioning them, or "Jarvis" in the call) is put in
// pending and Travis gets a DM with Approve / Deny buttons; they are told once that Travis has to okay them. Denied
// people are ignored from then on (Travis can still approve them later). Travis can also approve, deny and remove
// people by telling Jarvis (the guests tool).
//
// What a guest can make the assistant do is held here, in code, not left to the model: guestAccess() says, for every tool call
// of a guest's turn, yes (runs), owner (Travis is asked with buttons in a DM first, and no answer is a no) or no.

const FILE = path.join(DATA_DIR, 'guests.json');
const empty = () => ({ approved: {}, denied: {}, pending: {} });
function load() {
  try { return existsSync(FILE) ? { ...empty(), ...JSON.parse(readFileSync(FILE, 'utf8')) } : empty(); } catch (err) { log('error', { where: 'guests load', message: err.message }); return empty(); }
}
const save = (d) => writeFileSync(FILE, JSON.stringify(d, null, 1));

// Every list, each as [{ id, name, at, text?, place? }] (Jarvis's window, gui-link.js).
export function all() {
  const d = load();
  const rows = (o) => Object.entries(o).map(([id, v]) => ({ id, ...v })).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { approved: rows(d.approved), pending: rows(d.pending), denied: rows(d.denied) };
}

export const isApproved = (id) => Boolean(load().approved[String(id)]);
export const isDenied = (id) => Boolean(load().denied[String(id)]);
export const nameOf = (id) => { const d = load(); id = String(id); return (d.approved[id] ?? d.pending[id] ?? d.denied[id])?.name ?? null; };

// Someone not approved spoke to the assistant. Returns 'new' (Travis must be asked now), 'pending' (already asked), 'denied'
// or 'approved'.
export function request({ id, name, text, place }) {
  const d = load();
  id = String(id);
  if (d.approved[id]) return 'approved';
  if (d.denied[id]) return 'denied';
  if (d.pending[id]) return 'pending';
  d.pending[id] = { name, text: String(text ?? '').slice(0, 300), place: place ?? null, at: new Date().toISOString() };
  save(d);
  log('guests', { message: 'asked the owner to approve', id, name });
  return 'new';
}

// Returns the entry that was decided ({ id, name, place }), or null when nobody matched.
export function approve(id, name) {
  const d = load();
  id = String(id);
  const was = d.pending[id] ?? d.denied[id] ?? d.approved[id] ?? {};
  d.approved[id] = { name: name ?? was.name ?? id, at: new Date().toISOString() };
  delete d.pending[id]; delete d.denied[id];
  save(d);
  log('guests', { message: 'approved', id, name: d.approved[id].name });
  return { id, name: d.approved[id].name, place: was.place ?? null };
}
export function deny(id, name) {
  const d = load();
  id = String(id);
  const was = d.pending[id] ?? d.approved[id] ?? d.denied[id] ?? {};
  d.denied[id] = { name: name ?? was.name ?? id, at: new Date().toISOString() };
  delete d.pending[id]; delete d.approved[id];
  save(d);
  log('guests', { message: 'denied', id, name: d.denied[id].name });
  return { id, name: d.denied[id].name };
}
// Off every list: the next time they speak to the assistant, Travis is asked again.
export function remove(id) {
  const d = load();
  id = String(id);
  const was = d.approved[id] ?? d.pending[id] ?? d.denied[id];
  if (!was) return null;
  delete d.approved[id]; delete d.pending[id]; delete d.denied[id];
  save(d);
  log('guests', { message: 'removed', id, name: was.name });
  return { id, name: was.name };
}

// ---- What a guest can have the assistant do ----
// Talking, searching, research, music and projects. Everything else (commands, files, jobs, processes, the PC's
// readings, Amy, the server, the site, the persona and voice, the memory of Travis, restarting) is Travis's only.
const GUEST_YES = new Set(['web_search', 'read_page', 'paper_search', 'read_paper', 'github', 'research_report', 'reports']);
// Music: making and playing songs, the queue, the radio, the library. Not deleting, renaming or taking songs out of
// playlists, not starting or stopping the music model itself.
const MUSIC_NO = new Set(['playlist_delete', 'playlist_rename', 'playlist_remove', 'rename', 'service']);
// Projects: planning one and looking at them run at once; starting one, or any change to one, is Travis's call (a
// project's workers have the PC tools, so the owner says yes to every one a guest asks for).
const PROJECT_LOOK = new Set(['plan', 'list', 'status', 'show']);
export const GUEST_TOOL_NAMES = new Set([...GUEST_YES, 'music', 'project', 'voice']);

export function guestAccess(tool, args = {}) {
  if (GUEST_YES.has(tool) || tool === 'ask_owner') return 'yes'; // ask_owner: asking Travis is all it does (tools.js)
  if (tool === 'music') return MUSIC_NO.has(args.action) ? 'no' : 'yes';
  if (tool === 'project') return PROJECT_LOOK.has(args.action) ? 'yes' : 'owner';
  // Into Travis's voice call, so they can hear the music they asked for. Taking the assistant out of it is Travis's.
  if (tool === 'voice') return args.action === 'join' ? 'yes' : 'no';
  return 'no';
}

// How Travis is asked about a guest's request (index.js: a DM with Yes / No buttons). Resolves true only on their yes.
let asker = async () => false;
export function setAsker(fn) { asker = fn; }
export const askOwner = (text) => asker(text).catch((err) => { log('error', { where: 'guests ask', message: err.message }); return false; });

// ---- The guests tool (Travis's only) ----
// hooks from index.js: find(who) -> [{ id, name }] Discord members by name, mention or id; told(entry) lets an
// approved person know where they asked.
let hooks = { find: async () => [], told: async () => {} };
export function setHooks(h) { hooks = { ...hooks, ...h }; }

const rows = (o) => Object.entries(o).map(([id, v]) => ({ id, ...v }));
async function whoIs(who) {
  const want = String(who ?? '').trim();
  if (!want) return [];
  const id = /^<@!?(\d+)>$/.exec(want)?.[1] ?? (/^\d{15,}$/.test(want) ? want : null);
  const d = load();
  const all = [...rows(d.pending), ...rows(d.approved), ...rows(d.denied)];
  if (id) { const known = all.find((r) => r.id === id); if (known) return [known]; }
  else {
    const low = want.toLowerCase().replace(/^@/, '');
    const exact = all.filter((r) => String(r.name).toLowerCase() === low);
    if (exact.length) return exact;
    const part = all.filter((r) => String(r.name).toLowerCase().includes(low));
    if (part.length) return part;
  }
  return hooks.find(want);
}

export const GUESTS_TOOL = {
  type: 'function',
  function: {
    name: 'guests',
    description: 'Who besides ' + OWNER + ' may talk to you. Only ' + OWNER + ' approves people. list: who is approved, who is waiting for their okay, who they turned down. approve: let someone talk to you (who: their name, @mention or id; someone waiting is found by name). deny: turn someone down (you ignore them from then on). remove: take someone off every list (asked again next time they speak to you). Approved people can talk with you and ask for music, web searches and research, and projects (starting or changing a project for them is sent to ' + OWNER + ' to approve); they can never run commands, change files or do anything else on the PC.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'approve', 'deny', 'remove'] },
        who: { type: 'string', description: 'approve/deny/remove: the person\'s name, @mention or Discord id' },
      },
      required: ['action'],
    },
  },
};

export async function guestsTool({ action = 'list', who } = {}) {
  if (action === 'list') {
    const d = load();
    const line = (r) => `${r.name} (${r.id})${r.text ? `: "${r.text.slice(0, 120)}"` : ''}`;
    const part = (title, o) => `${title}: ${rows(o).map(line).join('; ') || 'nobody'}`;
    return [part('Approved', d.approved), part(`Waiting for ${OWNER}`, d.pending), part('Turned down', d.denied)].join('\n');
  }
  if (!['approve', 'deny', 'remove'].includes(action)) return 'Error: action is list, approve, deny or remove.';
  const found = await whoIs(who);
  if (!found.length) return `Error: nobody called "${who ?? ''}" is waiting or on Discord here.`;
  if (found.length > 1) return `Error: "${who}" fits ${found.length} people: ${found.map((r) => `${r.name} (${r.id})`).join(', ')}. Say which one.`;
  const [p] = found;
  if (action === 'approve') { const e = approve(p.id, p.name); await hooks.told(e).catch(() => {}); return `${e.name} is approved: they can talk to me now (talk, music, searches, research, projects; nothing on the PC).`; }
  if (action === 'deny') { const e = deny(p.id, p.name); return `${e.name} is turned down: I'll ignore them.`; }
  const e = remove(p.id);
  return e ? `${e.name} is off the list: if they speak to me again, you'll be asked.` : `${p.name} wasn't on any list.`;
}
