import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config, DATA_DIR, NAME, OWNER } from './config.js';
import { log } from './log.js';
import { LOOK_ONLY } from './moderation.js';
import { EMAIL_READS, EMAIL_SENDS, recipients } from './gmail.js';
import { googleTier, googleWho } from './google.js';
import { isGrave, kindOfDo, describeDo } from './site-owner.js';

// The reflex gate: the Framework's (C:\Bots\Framework\src\reflex_gate.py, reflex_memory.py) for Jarvis's tools.
// Every tool call goes through it before it runs.
//   safe      runs at once
//   standard  Jarvis asks Travis first; after 2 approvals of the same pattern it runs without asking; no answer in
//             90 s and it goes ahead
//   high      the same, after 5 approvals; no answer in 120 s and it's refused
// Two denials of a pattern and it always asks again, whatever the approvals. Travis answers yes, no, or "no, do this
// instead" (a redirect: Jarvis is told to do that instead). "Stop" denies what's waiting. Every decision is kept in
// data/reflex.json with its pattern; the last 500 decisions are kept too.

export const SAFE = new Set(['read_file', 'list_dir', 'processes', 'system_status', 'machine', 'network', 'job_status', 'web_search', 'read_page', 'paper_search', 'read_paper', 'github', 'research_report', 'research_watch', 'reports', 'thinking', 'remember', 'forget', 'voice', 'recall', 'profile', 'working', 'reflex', 'mind', 'amy_training_status', 'audit_log', 'persona', 'my_voice', 'rules', 'music', 'guests', 'analytics', 'knowledge']);
export const HIGH = new Set(['stop_job', 'kill_process', 'restart_self']);
const AUTO_AFTER = { standard: 2, high: 5 };
const SOFT_BLOCK = 2;
const TIMEOUT = { standard: 90_000, high: 120_000 };
const ON_TIMEOUT = { standard: 'approve', high: 'deny' };
// Amy's training desk: making, downloading, importing and putting a run together only add files to her desk, so they
// run at once (Travis, 2026-12-02: "it's got to be more streamlined than this"). train, stop and use take her offline
// or change her version, so those still ask.
const DESK_SAFE = new Set(['make', 'download', 'import', 'compile']);
// A command that only reads (files, folders, text, processes) runs at once too. Found 2026-12-02: the assistant waited on Travis's
// approval just to read a set file and to search a script, and it cost whole minutes of a call. Every part of the
// command, split on ; | and new lines, has to start with a reading command, and nothing in it may write, delete, start,
// stop or call a program.
const READ_CMDS = /^(get-content|gc|cat|type|get-childitem|gci|ls|dir|select-string|sls|test-path|get-item|gi|get-itemproperty|measure-object|measure|select-object|select|where-object|where|\?|sort-object|sort|format-table|ft|format-list|fl|write-output|write-host|echo|out-string|convertfrom-json|convertto-json|get-process|ps|resolve-path|split-path|join-path|get-date|group-object|group|get-unique|first|last)$/i;
const WRITES = /\b(remove-|rm|rmdir|del|erase|set-|new-|add-|clear-|move-|mv|copy-|cp|rename-|ren|out-file|tee|start-|stop-|invoke-|iex|install|uninstall|restart|kill|taskkill|mkdir|md|ni|foreach-object|%)\b|[>&]|\$\(|`/i;
// Checks that only ask what's installed (2026-12-20: five approvals in a row in a live call, 11 to 26 s each, two of
// them for "python -c \"import openpyxl\"" and "Get-Command excel"): which program is where, a version, whether a
// Python module imports. "2>&1" (errors shown with the output) changes nothing and is allowed in them.
const LOOKUP_CMDS = /^(get-command|gcm|where\.exe|get-module|get-host|get-ciminstance|gcim|get-wmiobject|gwmi|get-package|get-itemproperty)$/i;
const VERSION_CHECK = /^(?:python3?|py|node|npm|npx|pip3?|git|ffmpeg|java|dotnet|winget|choco|ollama)(?:\.exe)?\s+(?:--version|-v|-V|version)$/i;
const IMPORT_CHECK = /^(?:python3?|py)(?:\.exe)?\s+-c\s+(["'])\s*(?:(?:from\s+[\w.]+\s+)?import\s+[\w., ]+(?:\s+as\s+\w+)?\s*;\s*)+(?:print\([^;'"]*(?:(['"])[^'"]*\2[^;'"]*)*\)\s*;?\s*)*\1$/i;
// The statements of a command: split on new lines and on ; outside quotes (a python -c "import x; print(x)" is one).
// The pipeline steps of a statement: split on | outside quotes (Select-String -Pattern "a|b" is one step).
function splitOutside(cmd, seps) {
  const out = [];
  let cur = '', quote = null;
  for (const ch of cmd) {
    if (quote) { if (ch === quote) quote = null; cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (seps.includes(ch)) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}
const statements = (cmd) => splitOutside(cmd, ';\n');
const firstWord = (s) => s.trim().split(/\s+/)[0];
const readsOnly = (s) => !WRITES.test(s) && splitOutside(s, '|').every((p) => READ_CMDS.test(firstWord(p)) || LOOKUP_CMDS.test(firstWord(p)));
export function readOnlyCommand(command) {
  const cmd = String(command ?? '').trim().replace(/\s*2>&1/g, '');
  if (!cmd) return false;
  // ($ and ` never in a version or import check: inside PowerShell's double quotes they would run code.)
  return statements(cmd).every((s) => (!/[$`]/.test(s) && (VERSION_CHECK.test(s) || IMPORT_CHECK.test(s))) || readsOnly(s));
}

// The assistant's own scratch folder, data\work: scripts it writes there, and what they make (pictures, sheets, text),
// are its own work, so writing a file there and running a Python or Node script from there go without asking
// (2026-12-20: "write the file C:\Bots\jarvis-fast\data\dog_grid.py" and running it were asked about in a live call).
// Nothing outside that folder, and no other program, is covered.
const WORK_DIR = path.join(DATA_DIR, 'work').toLowerCase();
const inWork = (p) => { const full = path.resolve(String(p ?? '')).toLowerCase(); return full.startsWith(WORK_DIR + path.sep); };
export function ownWorkCall(tool, args = {}) {
  if (tool === 'write_file') return inWork(args.path);
  if (tool !== 'run_command') return false;
  const m = /^(?:python3?|py|node)(?:\.exe)?\s+(?:"([^"]+)"|(\S+))\s*$/i.exec(String(args.command ?? '').trim().replace(/\s*2>&1/g, ''));
  return Boolean(m && /\.(py|js|mjs)$/i.test(m[1] ?? m[2]) && inWork(m[1] ?? m[2]));
}
// The Discord server (moderation.js). Travis's order goes straight through, the moment they give it (the workshop's
// rule, kept): looking, reading and every ordinary change run at once. The five that can't be taken back (someone
// thrown out, a channel or role and everything in it gone, messages wiped) ask the owner first, every time until they have said
// yes to that kind five times, and no answer means it isn't done.
export const MOD_ASK = new Set(['kick', 'ban', 'delete_channel', 'delete_role', 'clear', 'move_messages']);
// The AI Evolution site (site-link.js): looking and reading run at once; writing there under the owner's name (a chat line, a
// forum post, a task, listening to a call) asks like any other change. As the owner (site-owner.js), the ones that can't be
// taken back, move money, change who may do what, or speak in the owner's name are 'high': no answer means it isn't done.
const SITE_READS = new Set(['status', 'rooms', 'read', 'forum', 'projects', 'files', 'transfers', 'store', 'sales', 'wiki', 'requests', 'page', 'members', 'owner_page']);
const SITE_OWNER = new Set(['owner_do', 'owner_message']);
// Projects (projects.js): planning, looking and the workers' own wait / step_result / finish_step run at once; starting
// a project, and every change to one, asks like any other change (starting it is Travis's go-ahead for its workers).
const PROJECT_CHANGES = new Set(['start', 'resume', 'pause', 'cancel', 'retry_step', 'skip_step', 'add_step', 'steer', 'channels', 'parallel']);
const WORKER_OWN = new Set(['wait', 'step_result', 'finish_step']);
// The screen (screen.js): doing a task on it and playing a workflow back act on the PC, so they ask like any other
// change (each workflow by its name; a task until two yeses). Teaching (Travis's own hands do it), looking, recording
// what the owner does, and saving, naming or scheduling workflows run at once; deleting one asks.
const SCREEN_ASK = new Set(['do']);
const WORKFLOW_ASK = new Set(['run', 'delete']);
// App buttons (screen/app-buttons.js): listing an app's buttons and the saved routines runs at once; opening an app,
// pressing or filling in one, running or deleting a routine ask like any change (per app, so two yeses for Discord
// stop the asking for Discord's buttons).
const APP_ASK = new Set(['open', 'press', 'fill', 'run', 'delete']);
// The owner's Gmail (gmail.js): looking, labels, archive, read/unread, stars and drafts run at once (all can be put back).
// Trash asks like any change. Sending (send, reply, forward, a draft sent) is 'high': asked every time per recipient
// set until Travis has said yes to those people five times, and no answer means it isn't sent.
// The rest of their Google account (google.js): reading runs at once, making and changing things asks like any change,
// and deleting, trashing, sharing, invites (Google emails the people), public posts and raw non-GET calls are 'high'.
export const tierOf = (tool, args = {}) => (tool === 'email' ? (EMAIL_SENDS.has(args?.action) ? 'high' : EMAIL_READS.has(args?.action) ? 'safe' : 'standard')
  : tool === 'google' ? googleTier(args)
  : tool === 'screen' ? (SCREEN_ASK.has(args?.action) ? 'standard' : 'safe')
  : tool === 'workflow' ? (WORKFLOW_ASK.has(args?.action) ? 'standard' : 'safe')
  : tool === 'app' ? (APP_ASK.has(args?.action) ? 'standard' : 'safe')
  : tool === 'project' ? (PROJECT_CHANGES.has(args?.action) ? 'standard' : 'safe')
  : WORKER_OWN.has(tool) ? 'safe'
  : tool === 'site' ? (SITE_READS.has(args?.action ?? 'status') ? 'safe' : SITE_OWNER.has(args?.action) && isGrave(args) ? 'high' : 'standard')
  : tool === 'moderate' ? (MOD_ASK.has(args?.action) ? 'high' : 'safe')
  // Updating itself (updater.js) replaces the assistant's own code and restarts them: asked every time like a restart; looking runs at once.
  : tool === 'update' ? (args?.action === 'apply' ? 'high' : 'safe')
  : SAFE.has(tool) || (tool === 'amy_training' && DESK_SAFE.has(args?.action)) || (tool === 'run_command' && readOnlyCommand(args?.command)) || ownWorkCall(tool, args) ? 'safe' : HIGH.has(tool) ? 'high' : 'standard');

// ---- Patterns: what counts as "the same kind of call" ----
const firstStatement = (cmd) => String(cmd ?? '').split(/;|&&|\|\||\r?\n/).map((s) => s.trim()).find((s) => s && !/^(cd|set-location|pushd|\$\w+\s*=)/i.test(s)) ?? String(cmd ?? '').trim();
const words2 = (s) => {
  const toks = s.replace(/^[&.]\s*/, '').match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const prog = (toks[0] ?? '').replace(/^["']|["']$/g, '').split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
  const arg = toks.slice(1).find((t) => !t.startsWith('-')) ?? '';
  return `${prog}${arg ? ` ${arg.replace(/^["']|["']$/g, '').replace(/\\/g, '/').toLowerCase()}` : ''}`.slice(0, 80);
};
const dirHint = (p) => { const parts = String(p ?? '').replace(/\\/g, '/').split('/').filter(Boolean); return parts.slice(-3, -1).join('/').toLowerCase(); };
function jobName(id) { try { return JSON.parse(readFileSync(path.join(DATA_DIR, 'jobs.json'), 'utf8')).find((j) => j.id === Number(id))?.name ?? `job ${id}`; } catch { return `job ${id}`; } }
const processName = (pid) => new Promise((resolve) => execFile('tasklist', ['/FI', `PID eq ${Number(pid)}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000 }, (err, out) => resolve(err ? `pid ${pid}` : (String(out).split(',')[0] ?? '').replace(/"/g, '').trim() || `pid ${pid}`)));

// Who an email call goes to, looked up once in patternOf and read again by describe (same args object).
const emailTo = new WeakMap();
export async function patternOf(tool, args = {}) {
  switch (tool) {
    case 'email': {
      if (!EMAIL_SENDS.has(args.action)) return `email|${String(args.action ?? '')}`;
      const to = await recipients(args);
      emailTo.set(args, to);
      return `email|send|${to}`;
    }
    case 'write_file': case 'edit_file': return `${tool}|${path.extname(String(args.path ?? '')).toLowerCase() || 'noext'}|${dirHint(args.path)}`;
    case 'site': return SITE_OWNER.has(args.action) ? `site|owner|${kindOfDo(args)}` : `site|${args.action}`;
    case 'google': return `google|${String(args.action ?? '')}${args.action === 'request' ? `|${String(args.method ?? 'GET').toUpperCase()}|${(() => { try { return new URL(args.url).host; } catch { return ''; } })()}` : ''}${googleWho(args) ? `|${googleWho(args)}` : ''}`;
    case 'run_command': return `run_command|${words2(firstStatement(args.command))}`;
    case 'start_job': return `start_job|${path.basename(String(args.cwd ?? '')).toLowerCase()}|${words2(firstStatement(args.command))}`;
    case 'stop_job': return `stop_job|${jobName(args.id).toLowerCase()}`;
    case 'kill_process': return `kill_process|${(await processName(args.pid)).toLowerCase()}`;
    case 'amy_training': return `amy_training|${String(args.action ?? '')}`;
    case 'project': return `project|${String(args.action ?? '')}`;
    case 'moderate': return `moderate|${String(args.action ?? '')}`;
    case 'screen': return `screen|${String(args.action ?? '')}`;
    case 'app': return `app|${String(args.action ?? '')}|${String(['run', 'delete'].includes(args.action) ? args.name ?? '' : args.app ?? '').toLowerCase().trim().slice(0, 60)}`;
    case 'workflow': return `workflow|${String(args.action ?? '')}|${String((args.names?.length ? args.names : [args.name]).join('+') ?? '').toLowerCase().slice(0, 80)}`;
    default: return tool;
  }
}

// ---- What the assistant says when they ask ----
// Commands are asked about by what they do (the call's purpose), never read out word for word.
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n)}…` : String(s));
const purposeOf = (args) => clip(String(args.purpose ?? '').trim().replace(/[.!?\s]+$/, '').replace(/^to\s+/i, '').replace(/^\w/, (c) => c.toLowerCase()), 160);
const progOf = (cmd) => words2(firstStatement(cmd)).split(' ')[0];
export function describe(tool, args = {}) {
  switch (tool) {
    case 'run_command': { const p = purposeOf(args); return p ? `run a command to ${p}` : `run a ${progOf(args.command) || 'PowerShell'} command`; }
    case 'write_file': return `write the file ${args.path} (${Buffer.byteLength(String(args.content ?? ''))} bytes)`;
    case 'edit_file': return `edit the file ${args.path}`;
    case 'start_job': { const p = purposeOf(args); return `start a background job${args.name ? `, "${args.name}",` : ''} ${p ? `to ${p}` : `in ${path.basename(String(args.cwd ?? ''))}`}`; }
    case 'stop_job': return `stop job ${args.id}, "${jobName(args.id)}"`;
    case 'kill_process': return `kill process ${args.pid}`;
    case 'restart_self': return 'restart myself';
    case 'update': return args.action === 'apply' ? 'update myself to the latest release from GitHub and restart into it' : `check for updates (${args.action})`;
    case 'amy_training': { const p = purposeOf(args); return p ? `${p} (Amy's training desk: ${args.action})` : `use Amy's training desk: ${args.action}${args.run ? ` ${args.run}` : args.name ? ` ${args.name}` : ''}`; }
    case 'moderate': return describeModerate(args);
    case 'email': {
      const to = emailTo.get(args) ?? String(args.to ?? '');
      const body = args.body ? `, saying: "${clip(String(args.body).replace(/\s+/g, ' '), 220)}"` : '';
      return args.action === 'send' ? `email ${to} with the subject "${clip(args.subject ?? '', 100)}"${body}${args.attachments?.length ? ` (${args.attachments.length} attachment${args.attachments.length > 1 ? 's' : ''})` : ''}`
        : args.action === 'reply' ? `reply to ${to}${body}` : args.action === 'forward' ? `forward that email to ${to}${body}`
        : args.action === 'send_draft' ? `send the draft to ${to}` : args.action === 'trash' ? `move ${(args.ids?.length ? args.ids : [args.id]).length} email(s) to the trash` : `use your email (${args.action})`;
    }
    case 'google': {
      const a = args, what = a.title ?? a.name ?? a.text ?? a.id ?? '';
      const map = {
        event_create: `put "${clip(a.title ?? '', 100)}" on your calendar at ${a.start}${a.attendees ? ` and send invites to ${a.attendees}` : ''}`,
        event_update: `change the calendar event ${a.id}${a.attendees ? ` (invites go to ${a.attendees})` : ''}`, event_delete: `delete the calendar event ${a.id}`,
        drive_share: `share Drive file ${a.id} with ${a.anyone ? 'anyone who has the link' : a.email} as ${a.role || 'reader'}`, drive_unshare: `stop sharing Drive file ${a.id} with ${a.anyone ? 'the link' : a.email}`,
        drive_trash: `move Drive file ${a.id} to the trash`, contact_delete: `delete the contact ${a.id}`, task_delete: `delete the task ${a.id}`,
        blog_post: `${a.draft ? 'keep a draft' : 'publish a post'} "${clip(a.title ?? '', 100)}" on your blog`, yt_comment: `post a public YouTube comment: "${clip(a.text ?? '', 200)}"`,
        request: `send ${String(a.method ?? 'GET').toUpperCase()} ${clip(a.url ?? '', 160)} to Google with your sign-in`,
      };
      return map[a.action] ?? `use your Google account: ${String(a.action).replace(/_/g, ' ')}${what ? ` "${clip(String(what).replace(/\s+/g, ' '), 120)}"` : ''}`;
    }
    case 'app': return args.action === 'press' ? `press "${clip(args.target ?? '', 80)}" in ${clip(args.app ?? 'the app in front', 40)}` : args.action === 'fill' ? `type "${clip(args.text ?? '', 120)}" into "${clip(args.target ?? '', 60)}" in ${clip(args.app ?? 'the app in front', 40)}` : args.action === 'open' ? `open ${clip(args.app ?? '', 80)}` : args.action === 'run' ? `run the app routine ${clip(args.name ?? '', 80)}` : args.action === 'delete' ? `delete the app routine ${clip(args.name ?? '', 80)}` : `use apps (${args.action})`;
    case 'screen': return args.action === 'do' ? `do this on your screen: ${clip(args.task ?? '', 160)}` : args.action === 'look' ? `look at your screen: ${clip(args.question ?? '', 160)}` : `use the screen (${args.action})`;
    // The words a run types for its fill-ins are in the question, so Travis hears the post before it goes up.
    case 'workflow': return args.action === 'run' ? `run the workflow ${(args.names?.length ? args.names : [args.name]).join(' then ')} on your screen${String(args.words ?? '').trim() ? `, typing: "${clip(String(args.words).replace(/@\[([^\]]+)\]/g, '@$1'), 220)}"` : ''}${args.fill && typeof args.fill === 'object' && Object.keys(args.fill).length ? `, typing ${Object.entries(args.fill).map(([k, v]) => `for the ${k}: "${clip(String(v).replace(/@\[([^\]]+)\]/g, '@$1'), 220)}"`).join(' and ')}` : ''}` :args.action === 'delete' ? `delete the workflow ${args.name}` : `workflow ${args.action}`;
    case 'project': return args.action === 'start' && args.goal && !args.project ? `plan and start the project "${clip(args.name || args.goal, 100)}" (my workers then do its steps without asking you each time)`
      : args.action === 'start' ? `start the project ${args.project ?? ''} (my workers then do its steps without asking you each time)`.replace(/\s+/g, ' ')
      : args.action === 'cancel' ? `cancel the project ${args.project ?? ''}`.trim() : args.action === 'skip_step' ? `skip the step ${args.step} of the project ${args.project ?? ''}`.trim()
      : `${String(args.action).replace(/_/g, ' ')} on the project ${args.project ?? ''}${args.step ? ` (step ${args.step})` : ''}`.trim();
    case 'site': return SITE_OWNER.has(args.action) ? describeDo(args) : args.action === 'say' ? `say this in the site's room ${args.room}: "${clip(args.text, 160)}"` : args.action === 'forum_post' ? `post this in the site's forum thread ${args.thread}: "${clip(args.text, 160)}"`
      : args.action === 'call' ? (args.room ? `listen in on the site call in ${args.room}` : 'stop listening to the site call')
      : args.action === 'send' ? `send ${args.path} from this PC through the site ${args.to ? `to ${args.to}` : 'as a link anyone signed in can open'}`
      : args.action === 'receive' ? `receive the site transfer ${args.code} onto this PC`
      : args.action === 'transfer_cancel' ? `cancel the site transfer ${args.code}`
      : args.action === 'share_add' ? `offer ${args.path} from this PC to the site (copied into data/shared)`
      : args.action === 'store_save' ? `${args.listing ? `change store listing ${args.listing}` : `make a store listing "${clip(args.name, 80)}"`}${args.price ? ` at $${args.price}` : ''}${args.submit ? ' and send it for review' : ''}`
      : args.action === 'store_submit' ? `send store listing ${args.listing} for review`
      : args.action === 'store_cover' ? `set the cover of store listing ${args.listing} to ${args.path}`
      : args.action === 'store_preview' ? (args.remove ? `take the preview off store listing ${args.listing}` : `set the preview clip of store listing ${args.listing} to ${args.path}`)
      : args.action === 'wiki_write' ? `${args.slug ? `change the wiki page ${args.slug}` : args.title ? `write the wiki page "${clip(args.title, 80)}"` : 'write a wiki page'}`
      : args.action === 'request_post' ? `post a software request: "${clip(args.title, 100)}"`
      : args.action === 'request_take' ? `take on software request ${args.request} for you (it becomes a project)`
      : args.action === 'page_update' ? `change your member page on the site${pageParts(args)}`
      : args.action === 'page_friend' ? `${args.answer === 'accept' ? 'accept' : args.answer === 'decline' ? 'decline' : 'remove'} ${args.answer === 'remove' ? `${args.name} from your friends` : `${args.name}'s friend request`} on the site`
      : args.action === 'page_wall_remove' ? `take comment ${args.comment} off your wall on the site`
      : args.action === 'task' ? `change the site's project board ${args.project ?? ''}${purposeOf(args) ? ` to ${purposeOf(args)}` : ''}`
      : `use the site (${args.action})${purposeOf(args) ? ` to ${purposeOf(args)}` : ''}`;
    default: return `use ${tool}`;
  }
}
// The parts of the owner's member page a change touches, for asking them: " (headline, theme, effects)".
function pageParts(a) {
  let p = a.page;
  if (typeof p === 'string') { try { p = JSON.parse(p); } catch { p = null; } }
  const parts = [...(p && typeof p === 'object' ? Object.keys(p) : []), ...(a.privacy ? [`privacy to ${a.privacy}`] : [])];
  return parts.length ? ` (${parts.slice(0, 8).join(', ')}${parts.length > 8 ? '...' : ''})` : '';
}
// A server action in plain words: how Travis is asked about the five that ask, and how every one reads in the audit log.
function describeModerate(a) {
  const ch = a.channel ? (/^all\b|^every|^\*$/i.test(String(a.channel)) ? 'every channel' : `#${String(a.channel).replace(/^#/, '')}`) : 'this channel';
  const why = a.reason ? ` (${clip(a.reason, 80)})` : '';
  switch (a.action) {
    case 'kick': return `kick ${a.user} from the server${why}`;
    case 'ban': return `ban ${a.user} from the server${why}`;
    case 'delete_channel': return `delete the channel ${ch} and everything in it${why}`;
    case 'delete_role': return `delete the role ${a.role}${why}`;
    case 'clear': return `delete ${a.all || /^all$/i.test(String(a.count ?? '')) ? 'every message' : `the last ${a.count || 10} messages`}${a.user ? ` from ${a.user}` : ''} in ${ch}${a.force ? ', pinned ones too' : ''}${why}`;
    case 'move_messages': return `move ${a.message_id ? 'that message' : a.all || /^all$/i.test(String(a.count ?? '')) ? 'every message' : `the last ${a.count || 1} message(s)`}${a.user ? ` from ${a.user}` : ''} from ${ch} to #${String(a.to ?? '?').replace(/^#/, '')}${why}`;
    case 'read_messages': return `read what was posted in ${ch}${a.user ? ` by ${a.user}` : ''}`;
    case 'post': return `post in ${ch}: ${clip(a.text ?? '', 120)}`;
    case 'warn': case 'timeout': case 'untimeout': case 'unban': case 'nickname': case 'member_info':
      return `the server: ${a.action} ${a.user ?? ''}${a.minutes ? ` for ${a.minutes} min` : ''}${a.name ? ` to "${a.name}"` : ''}${why}`.replace(/\s+/g, ' ');
    case 'add_role': case 'remove_role': return `the server: ${a.action === 'add_role' ? 'give' : 'take'} the role ${a.role} ${a.action === 'add_role' ? 'to' : 'from'} ${a.user}${why}`;
    default: {
      const rest = Object.entries(a).filter(([k, v]) => !['action', 'reason', 'purpose'].includes(k) && v != null && v !== '').map(([k, v]) => `${k} ${clip(v, 60)}`).join(', ');
      return `the server: ${String(a.action ?? '').replace(/_/g, ' ')}${rest ? ` (${rest})` : ''}${why}`;
    }
  }
}

// ---- The store ----
const FILE = path.join(DATA_DIR, 'reflex.json');
const load = () => { try { return existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { patterns: {}, decisions: [] }; } catch { return { patterns: {}, decisions: [] }; } };
const save = (data) => writeFileSync(FILE, JSON.stringify({ ...data, _updated: new Date().toISOString() }, null, 1));
const keyOf = (pattern) => createHash('sha1').update(pattern.toLowerCase()).digest('hex').slice(0, 16);

function standing(tool, pattern, args = {}) {
  const tier = tierOf(tool, args);
  if (tier === 'safe') return { auto: true, why: 'safe tool' };
  const p = load().patterns[keyOf(pattern)];
  if (!p) return { auto: false, why: 'first time for this kind of call', p };
  if (p.soft_blocked) return { auto: false, why: `you denied this kind of call ${p.denials} times, so I always ask`, p };
  if (p.auto_approved && p.denials === 0) return { auto: true, why: `approved ${p.approvals} times before`, p };
  return { auto: false, why: `${Math.max(0, AUTO_AFTER[tier] - p.approvals)} more approval(s) before it runs without asking`, p };
}
function warning(p) {
  if (!p) return '';
  const parts = [];
  if (p.denials) parts.push(`you've said no to this ${p.denials} time(s)`);
  if (p.redirects) parts.push(`you've redirected it ${p.redirects} time(s)${p.last_redirect ? `, last time: "${clip(p.last_redirect, 80)}"` : ''}`);
  return parts.join('; ');
}
function record({ tool, args = {}, pattern, reason, decision, redirect = '', auto = false, timedOut = false }) {
  const data = load();
  const k = keyOf(pattern);
  // The server tool's tier is in its action (tierOf): the action is the pattern's second part.
  const tier = tool === 'moderate' ? tierOf(tool, { action: pattern.split('|')[1] }) : tierOf(tool, args);
  const p = data.patterns[k] ?? { key: k, tool, pattern, tier, approvals: 0, denials: 0, redirects: 0, created_at: new Date().toISOString() };
  if (!auto) {
    if (decision === 'approve') p.approvals++;
    else if (decision === 'deny') p.denials++;
    else if (decision === 'redirect') { p.redirects++; p.last_redirect = redirect.slice(0, 200); }
  }
  p.last_decision = decision;
  p.updated_at = new Date().toISOString();
  p.auto_approved = tier !== 'safe' && p.approvals >= (AUTO_AFTER[tier] ?? 2) && p.denials === 0;
  p.soft_blocked = p.denials >= SOFT_BLOCK;
  if (tier !== 'safe') data.patterns[k] = p;
  data.decisions = [...(data.decisions ?? []), { at: new Date().toISOString(), tool, pattern, reason: clip(reason, 300), decision, redirect: clip(redirect, 300), auto, timedOut }].slice(-500);
  save(data);
}

// ---- Refusals: a no sticks ----
// Travis, 2026-12-17: "I told [them] multiple times, and this has happened before, not to do something, and I gave [them] a
// reason why. Yet the tool call still pushes [them] to try to ask again and again and again." Found in the log: 16 of 50
// no's and redirects since Nov 29 were followed by the same kind of question within 10 minutes, most within seconds
// (the payday event: "No, Jarvis" at 2:23:07, the same $1,900 event asked again at 2:23:14; then, 13 minutes later
// and unasked, the same event through a raw Google request). REDIRECT-POLICY.md has the whole of it. So:
//   - Every no and every redirect is kept as a refusal: the goal (what the call is for, whichever tool reaches it), the
//     thing (the event, the email, the page...), Travis's reason, and when.
//   - In the request it was said in, the goal is closed: a call for it is turned down without asking, and the model is
//     told the answer stands. A real redirect ("no, do it without the amount") gets one new try, asked only when it's
//     really different from what they turned down. At most two questions about one goal in one request.
//   - After that it stands across requests for the same thing, until Travis's own line brings the subject up again,
//     they lift it in the window, or 12 hours pass. A turn they didn't start for it (a side remark that woke Jarvis, a
//     thought brought up, a project's worker) can't reopen it.
//   - A hard no ("I already told you no", "stop asking", "drop it") closes the whole goal, whatever the thing.
// Kept in data/refusals.json.
const REFUSALS = path.join(DATA_DIR, 'refusals.json');
const REFUSAL_MS = 12 * 3600_000;
const MAX_ASKS = 2;
const loadRefusals = () => { try { return JSON.parse(readFileSync(REFUSALS, 'utf8')).filter((r) => r.until > Date.now()); } catch { return []; } };
const saveRefusals = (list) => writeFileSync(REFUSALS, JSON.stringify(list, null, 1));

// The goal a call is for, whichever door it uses: the calendar tool's actions and a raw request to the calendar are one
// goal; so are the site's changes; email sends go by who they reach.
const CAL_WRITE = new Set(['event_create', 'event_update', 'quick_add']);
function googleService(url) {
  try {
    const u = new URL(url);
    const p = `${u.host}${u.pathname}`;
    return /calendar/.test(p) ? 'calendar' : /gmail/.test(p) ? 'email' : /drive|docs|sheets|slides/.test(p) ? 'drive' : /youtube/.test(p) ? 'youtube' : /blogger/.test(p) ? 'blog' : /people|contacts/.test(p) ? 'contacts' : /tasks/.test(p) ? 'tasks' : 'google';
  } catch { return 'google'; }
}
export function goalOf(tool, args = {}, pattern = '') {
  const a = args ?? {};
  if (tool === 'google') {
    if (CAL_WRITE.has(a.action)) return 'calendar|write';
    if (a.action === 'event_delete') return 'calendar|delete';
    if (a.action === 'request') {
      const m = String(a.method ?? 'GET').toUpperCase();
      const svc = googleService(a.url);
      if (svc === 'email' && /\/send\b/.test(String(a.url))) return 'email|send';
      return `${svc}|${m === 'DELETE' ? 'delete' : 'write'}`;
    }
    return `google|${a.action}`;
  }
  if (tool === 'email') return EMAIL_SENDS.has(a.action) ? 'email|send' : `email|${a.action}`;
  if (tool === 'site' && SITE_OWNER.has(a.action)) return `site|owner|${kindOfDo(a)}`;
  if (tool === 'site') return SITE_READS.has(a.action ?? 'status') ? `site|${a.action}` : 'site|change';
  if (tool === 'project') return `project|${a.action}`;
  if (tool === 'screen' && a.action === 'do' && String(a.command ?? '').trim()) return `run_command|${words2(firstStatement(a.command))}`;
  if (tool === 'write_file' || tool === 'edit_file') return `file|write|${String(a.path ?? '').toLowerCase()}`;
  return pattern || tool;
}
// The thing a call is about, in plain words, and its main words (what a later call or Travis's line is matched by).
export function thingOf(tool, args = {}) {
  const a = args ?? {};
  let body = a.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  if (tool === 'google') return String(a.title ?? a.text ?? body?.summary ?? body?.title ?? body?.name ?? a.name ?? a.id ?? '').trim();
  if (tool === 'email') return `${a.subject ?? ''} ${a.to ?? ''}`.trim();
  if (tool === 'project') return String(a.project ?? a.name ?? a.goal ?? '').trim();
  if (tool === 'screen') return String(a.task ?? a.command ?? '').trim();
  if (tool === 'workflow') return String((a.names?.length ? a.names : [a.name]).join(' ') ?? '').trim();
  if (tool === 'run_command' || tool === 'start_job') return String(a.purpose ?? a.command ?? '').trim();
  if (tool === 'write_file' || tool === 'edit_file') return String(a.path ?? '').trim();
  return describe(tool, a);
}
// The assistant's name as people say or type it: the name itself and every word that wakes them (config.wakeWords).
const CALLED_WORDS = [...new Set([NAME.toLowerCase(), ...config.wakeWords])];
const CALLED = CALLED_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const CALLED_LEADS = new RegExp(`^\\s*(hey\\s+)?(?:${CALLED})[\\s,.!?-]*`, 'i');
const CALLED_ENDS = new RegExp(`[\\s,]*(?:${CALLED})[\\s.!?]*$`, 'i');
const CALLED_IN = new RegExp(`\\b(?:${CALLED})\\b`, 'i');
const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'your', 'you', 'from', 'into', 'about', 'what', 'when', 'just', 'have', 'will', 'would', 'could', 'should', 'there', 'them', 'they', ...CALLED_WORDS.flatMap((w) => w.match(/[a-z][a-z']{2,}/g) ?? []), 'put', 'make', 'want', 'need', 'please', 'okay', 'yeah', 'like', 'get', 'got', 'can', 'all', 'its', 'it\'s', 'are', 'was', 'not', 'don\'t', 'any', 'out', 'one', 'now', 'run', 'use']);
const keyWords = (s) => [...new Set(String(s ?? '').toLowerCase().match(/[a-z][a-z']{2,}/g) ?? [])].filter((w) => !STOP.has(w));
const overlap = (a, b) => { const B = new Set(b); return a.filter((w) => B.has(w)).length; };
// The words Travis would use to bring a goal back up themselves.
const GOAL_WORDS = {
  calendar: /\b(calendar|event|appointment|schedul\w*|reminder|remind)\b/i,
  email: /\b(e-?mail|mail|send|reply|forward)\b/i,
  site: /\b(site|website|page|board|forum|wiki|store|listing)\b/i,
  project: /\b(project|step|workers?)\b/i,
  drive: /\b(drive|doc|document|sheet|file)\b/i,
  file: /\b(file|write|edit|save)\b/i,
};
const goalWords = (goal) => GOAL_WORDS[goal.split('|')[0]] ?? null;
// A stable form of a call's arguments, to tell a real second try from the same call again.
const argsKey = (args) => JSON.stringify(Object.fromEntries(Object.entries(args ?? {}).filter(([k]) => !['purpose', 'reason'].includes(k)).sort(([x], [y]) => x.localeCompare(y))));
const shortClock = (t) => new Date(t).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' });

function keepRefusal({ goal, thing, what, reason, kind, hard, task }) {
  const list = loadRefusals();
  const r = { id: createHash('sha1').update(`${goal}|${thing}|${Date.now()}`).digest('hex').slice(0, 10), goal, thing: clip(thing, 200), words: keyWords(thing), what: clip(what, 240), reason: clip(reason ?? '', 400), kind, hard: Boolean(hard), at: Date.now(), until: Date.now() + REFUSAL_MS, request: task?.id ?? null };
  saveRefusals([...list.filter((x) => !(x.goal === goal && (hard || overlap(x.words, r.words) >= Math.min(2, r.words.length || 1)))), r].slice(-100));
  return r;
}
// Does this earlier refusal cover this call? The whole goal for a hard no or a thing with no words; otherwise the same
// thing (its main words mostly shared).
function covers(r, goal, words) {
  if (r.goal !== goal) return false;
  if (r.hard || !r.words.length || !words.length) return true;
  return overlap(r.words, words) >= Math.max(1, Math.ceil(Math.min(r.words.length, words.length) / 2));
}
// Travis's own line brings the subject back up: it names the goal's kind of thing and shares a word with the thing,
// or shares two of the thing's words, or (within 10 minutes) asks again for "it" / "that" with a doing word.
function bringsUp(r, heard) {
  const h = String(heard ?? '');
  if (!h.trim()) return false;
  const hw = keyWords(h);
  const gw = goalWords(r.goal);
  const shared = overlap(r.words, hw);
  const asksToDo = /\b(go ahead|put|add|change|do|make|set|send|update|edit|post|create|schedule|try)\b/i.test(h) && !/\b(don'?t|not|never|no)\b/i.test(h);
  // After "stop asking" only a real ask to do it again lifts it (naming the subject in passing doesn't).
  if (r.hard) return asksToDo && (shared >= 1 || Boolean(gw?.test(h)));
  if (shared >= 2) return true;
  if (gw?.test(h) && (shared >= 1 || !r.words.length)) return true;
  if (Date.now() - r.at < 10 * 60_000 && /\b(go ahead and|put|add|do|try|make|set|send)\b.*\b(it|that|this|them)\b/i.test(h) && !/\b(don'?t|no|not|never)\b/i.test(h)) return true;
  return false;
}
// A note for the assistant's replies and thinking: what Travis has turned down and why. Settled, not unfinished.
export function settledNote() {
  const list = loadRefusals();
  if (!list.length) return '';
  return `Settled: ${OWNER} said no to these. They are not unfinished work: don't bring them up again, retry them, or find another way to do them unless they ask for them themselves.\n${list.slice(-8).map((r) => `- ${shortClock(r.at)}: ${r.what}${r.reason ? ` (their reason: "${clip(r.reason, 160)}")` : ''}${r.hard ? ' (they told you to stop asking about it)' : ''}`).join('\n')}`;
}
export function refusalsData() { return loadRefusals().reverse(); }
// Is this text about something Travis turned down? (Background thinking drops a thought to bring up that is.)
export function touchesRefusal(text) {
  const w = keyWords(text);
  return loadRefusals().some((r) => r.words.length && overlap(r.words, w) >= Math.min(2, r.words.length));
}
export function liftRefusal(id) {
  const list = loadRefusals();
  const r = list.find((x) => x.id === id);
  if (!r) return false;
  saveRefusals(list.filter((x) => x !== r));
  log('reflex', { message: `refusal lifted by the owner:${r.what}`, goal: r.goal });
  return true;
}

// The gate's check before anything is asked. Returns a note to send back instead of asking, or null to go on.
function refusedAlready(tool, args, pattern, what, task, heard, guest) {
  const goal = goalOf(tool, args, pattern);
  const thing = thingOf(tool, args);
  const words = keyWords(thing);
  // In this request.
  const mine = task?.refused?.filter((x) => x.goal === goal) ?? [];
  const last = mine.at(-1);
  if (last) {
    const asks = task.asks?.[goal] ?? 0;
    const retry = last.kind === 'redirect' && !last.retried && argsKey(args) !== last.argsKey;
    if (!retry || asks >= MAX_ASKS) {
      return { goal, note: `[Not run, and not asked: ${OWNER} already said no to ${last.what} a moment ago${last.reason ? `, because: "${clip(last.reason, 300)}"` : ''}. That answer stands for this request. Don't ask again and don't try it another way (another tool, a raw request, a command or the screen). Tell them in one short line that you won't, then carry on with anything else they asked.]` };
    }
    last.retried = true; // the redirect's one new try: asked below
    return null;
  }
  // From an earlier request: stands until Travis's own line brings it up.
  const list = loadRefusals();
  const r = list.filter((x) => covers(x, goal, words) && x.request !== task?.id).at(-1);
  if (!r) return null;
  if (!guest && bringsUp(r, heard)) {
    saveRefusals(list.filter((x) => x !== r));
    log('reflex', { message: `refusal lifted: the owner brought it up again ("${clip(heard, 120)}")`, goal, what: r.what });
    return null;
  }
  return { goal, refusal: r, note: `[Not run, and not asked: ${OWNER} said no to ${r.what} at ${shortClock(r.at)}${r.reason ? `, because: "${clip(r.reason, 300)}"` : ''}${r.hard ? ', and told you to stop asking about it' : ''}. That stands until they bring it up themselves. Don't ask about it, don't bring it up, and don't try it another way. If they asked for something else, carry on with that.]` };
}

// ---- Asking ----
// One question at a time per place (the voice call, or a text channel): calls made together are asked in turn.
const waiting = new Map(); // place -> [{ ask, settle, ... }]
const YES = /^\s*(yes|yeah|yep|yup|mm-?hmm|uh-?huh|sure|ok(ay)?|go( ahead| for it)?|do it|approved?|proceed|affirmative|please do|correct|all right|alright|fine)\b/i;
const NO = /^\s*(no|nope|nah|don'?t|do not|deny|denied|cancel|stop|negative|hold off|never ?mind|not now)\b[\s,.!-]*/i;
// "Stop asking": a no that closes the whole subject, not just this call.
const HARD_NO = /\b(i (already |just )?(told|said)( you)?,? no|i said no|stop asking|quit asking|don'?t ask (me )?(that |about (it|that) )?again|leave it( alone)?|drop it|forget (about )?it|shut (the fuck |the hell )?up about|enough about)\b/i;
// Not an answer: checking they heard, a thanks, a wait, or a question back. The question stays waiting (said again).
const NOT_ANSWER = /^\s*(did you (hear|get|catch) (me|that)|are you (there|listening|still there)|can you hear me|you there|hello|thanks?( you)?|thank you|hold on|hang on|wait( a (sec|second|minute))?|one (sec|second|moment)|give me a (sec|second|minute)|what|huh|pardon|say (that|it) again|repeat that)\b[^]*$/i;
const ASK_BACK = /^\s*(what|why|how|when|where|who|which|is|are|does|do you|did|will|would)\b[^]*\?\s*$/i;
// After "no, ...": an instruction is a redirect; anything else is their reason for the no.
const DOING = /^(instead|just|only|do|put|use|make|try|set|add|change|send|move|open|write|play|start|run|call|name|keep|go|give|take|without|with|but|leave out|skip|drop the|remove)\b/i;
export function parseAnswer(text) {
  const raw = String(text ?? '');
  const t = raw.replace(CALLED_LEADS, '').replace(CALLED_ENDS, '').trim();
  if (HARD_NO.test(t)) return { decision: 'deny', hard: true, reason: t };
  if (YES.test(t) && !/\b(but|instead|except|without)\b/i.test(t)) return { decision: 'approve' };
  const m = NO.exec(t);
  if (m) {
    const rest = t.slice(m[0].length).replace(/^(,|\.|-)\s*/i, '').trim();
    const n = rest.split(/\s+/).filter(Boolean).length;
    if (n >= 2 && (DOING.test(rest) || /\binstead\b/i.test(rest))) return { decision: 'redirect', redirect: rest.replace(/^instead[\s,]*/i, '') };
    return { decision: 'deny', ...(n >= 2 && { reason: rest }) };
  }
  if (!t || NOT_ANSWER.test(t) || ASK_BACK.test(t)) return { decision: 'none' };
  return { decision: 'redirect', redirect: t };
}
// Travis's line in a place with a question waiting: it answers that question. Returns true when it did (or when it
// was a check-in, and the question was said again).
// In a voice call only a real answer counts: yes, no, "no, do this instead", or a line to Jarvis by name. Found
// 2026-12-02: with a download waiting, Travis said "Thanks." to someone else in the room and it was taken as "do this
// instead", so both downloads were dropped; "I'm checking with the coder" stopped another step. Any other line in the
// call is just talk in the room, and the question stays waiting. (In text everything they write there is to the assistant.)
// Every line of theirs while it waits is kept: said with the no, it's their reason (2026-12-17: "the price could change, so
// I don't want to lock it in" was dropped as room talk, and "No, Jarvis." reached the model as a bare no).
export function answer(place, text) {
  const q = waiting.get(place)?.[0];
  if (!q || !q.asked) return false;
  const a = parseAnswer(text);
  if (a.decision === 'none') {
    if (place === 'voice' && !CALLED_IN.test(String(text))) { q.heard.push(String(text)); return false; }
    q.say?.(q.text);
    return true;
  }
  if (place === 'voice' && a.decision === 'redirect' && !CALLED_IN.test(String(text)) && !/\binstead\b/i.test(String(text))) { q.heard.push(String(text)); return false; }
  q.settle({ ...a, by: OWNER });
  return true;
}
export const isWaiting = (place) => Boolean(waiting.get(place)?.[0]?.asked);

// Every question waiting anywhere (the call, a channel, the window), for Mind / Approvals in the window.
export function pendingQuestions() {
  return [...waiting.entries()].filter(([, list]) => list[0]?.asked).map(([place, list]) => ({
    place, text: list[0].text, at: list[0].at, timeoutAt: list[0].timeoutAt, onTimeout: list[0].onTimeout, items: list[0].items, queued: list.length - 1,
  }));
}
// Travis's answer from the window to the question waiting in a place: approve, deny, or redirect (do this instead).
export function answerFrom(place, decision, redirect = '') {
  const q = waiting.get(place)?.[0];
  if (!q || !q.asked) return false;
  if (decision === 'redirect' && !String(redirect).trim()) decision = 'deny';
  q.settle({ decision, ...(decision === 'redirect' && { redirect: String(redirect).trim() }), by: OWNER });
  return true;
}

function askInTurn(place, entry) {
  const list = waiting.get(place) ?? [];
  list.push(entry);
  waiting.set(place, list);
  if (list.length === 1) entry.start();
}
function done(place, entry) {
  const list = (waiting.get(place) ?? []).filter((e) => e !== entry);
  if (list.length) { waiting.set(place, list); list[0].start(); } else waiting.delete(place);
}

// A question that isn't about a tool call (a guest's request: tools.js ask_owner), asked in the same queue and answered
// the same way as the gate's (answer() above: yes, no, "no, do this instead"). No answer in 90 s is a no.
// Resolves { decision: 'approve' | 'deny' | 'redirect', redirect?, reason?, timedOut? }.
export function askOwnerOutLoud(text, { place = 'voice', say, signal, timeoutMs = 90_000 } = {}) {
  return new Promise((resolve) => {
    const entry = { asked: false, heard: [], say };
    let timer;
    const onAbort = () => entry.settle({ decision: 'deny', interrupted: true });
    entry.settle = (r) => {
      if (entry.settled) return;
      entry.settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      done(place, entry);
      const reason = [...entry.heard.slice(-3), r.reason].filter(Boolean).join(' ').trim();
      resolve(reason && r.decision !== 'approve' ? { ...r, reason } : r);
    };
    entry.start = () => {
      if (signal?.aborted) return entry.settle({ decision: 'deny', interrupted: true });
      Object.assign(entry, { asked: true, text, at: Date.now(), timeoutAt: Date.now() + timeoutMs, onTimeout: ['deny'], items: [{ what: text, tool: 'ask_owner', tier: 'standard' }] });
      say?.(text);
      log('reflex', { message: `asked: ${text}`, tool: 'ask_owner' });
      timer = setTimeout(() => { say?.('No answer, sir, so I am not doing it.'); entry.settle({ decision: 'deny', timedOut: true }); }, timeoutMs);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    askInTurn(place, entry);
  });
}

// One question for a set of calls: Travis's one answer settles them all. items: [{ what, warn, tool, pattern, tier,
// why, resolve }]. On no answer each goes its own tier's way (standard ahead, high refused).
function ask(items, { place, say, signal }) {
  const entry = { asked: false, heard: [], say };
  let timer;
  const onAbort = () => entry.settle({ decision: 'deny', interrupted: true });
  entry.settle = (r) => {
    if (entry.settled) return;
    entry.settled = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    done(place, entry);
    // Their lines while it waited go with a no or a redirect as their reason (the last three).
    if (r.decision === 'deny' || r.decision === 'redirect') {
      const reason = [...entry.heard.slice(-3), r.reason].filter(Boolean).join(' ').trim();
      if (reason) r = { ...r, reason };
    }
    for (const it of items) it.resolve(r.timedOut ? { decision: ON_TIMEOUT[it.tier], timedOut: true } : r);
  };
  entry.start = () => {
    if (signal?.aborted) return entry.settle({ decision: 'deny', interrupted: true });
    entry.asked = true;
    const notes = items.filter((it) => it.warn).map((it) => (items.length > 1 ? `on ${it.what}, ${it.warn}` : it.warn));
    const list = items.length === 1 ? items[0].what
      : `do ${items.length} things: ${items.slice(0, -1).map((it) => it.what).join('; ')}; and ${items.at(-1).what}`;
    entry.text = `Sir, I need to ${list}.${notes.length ? ` Note: ${notes.join('; ')}.` : ''} Go ahead?`;
    entry.at = Date.now();
    entry.items = items.map((it) => ({ what: it.what, tool: it.tool, tier: it.tier, why: it.why, warn: it.warn }));
    entry.timeoutAt = entry.at + Math.max(...items.map((it) => TIMEOUT[it.tier]));
    entry.onTimeout = [...new Set(items.map((it) => ON_TIMEOUT[it.tier]))];
    say(entry.text);
    for (const it of items) log('reflex', { message: `asked: ${it.what}`, tool: it.tool, pattern: it.pattern, tier: it.tier, why: it.why, ...(items.length > 1 && { together: items.length }) });
    const outcomes = new Set(items.map((it) => ON_TIMEOUT[it.tier]));
    timer = setTimeout(() => {
      say(outcomes.size > 1 ? 'No answer, sir, so I am going ahead with the ordinary ones and not doing the risky ones.'
        : outcomes.has('approve') ? 'No answer, sir, so I am going ahead.' : 'No answer, sir, so I am not doing it.');
      entry.settle({ timedOut: true });
    }, Math.max(...items.map((it) => TIMEOUT[it.tier])));
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  askInTurn(place, entry);
}

// Calls the model made together (one round) are asked about together: each call reports in, and once every call of
// the round has, the ones that need Travis go to them as one question. round: { size } from llm.js, one per round.
const rounds = new WeakMap();
function arrive(round, item, ctx) {
  let b = rounds.get(round);
  if (!b) rounds.set(round, (b = { seen: 0, items: [], ctx }));
  b.seen++;
  if (item) b.items.push(item);
  if (b.seen >= round.size && b.items.length) ask(b.items, b.ctx);
}
// A call of a round that never reaches the gate (no such tool) still reports in, so the round's question goes out.
export function skip(round) { if (round?.size > 1) arrive(round, null); }

// gate(tool, args, { place, say, signal, round }) -> { allowed, note }: note goes back to the model when it isn't
// allowed. say(text): how this place asks (spoken in the call, posted in text).
// task: { approved } from brain.js, one per request of Travis's. Once they say go ahead to any step of a request, the
// rest of that request's ordinary calls run without asking them again (stopping jobs, killing processes and restarting
// still ask every time). Found 2026-12-02: 24 questions in a day, about 14 minutes of them waiting, 6 of them in one
// 3-minute download ("Yes, Jarvis, go ahead" over and over).
export async function gate(tool, args, { place, say, signal, round, task, heard, guest } = {}) {
  const tier = tierOf(tool, args);
  const together = round?.size > 1;
  let pattern, what, st;
  try {
    pattern = await patternOf(tool, args);
    what = describe(tool, args);
    st = standing(tool, pattern, args);
    // A screen job (screen/hybrid.js) runs without asking when it is screen work (opening, clicking, typing) or its
    // command only reads or opens things (Travis, 2026-12-16: "ask me for permission, and then open up the page ... [they]
    // can pull it up instantly"). What the command does is read by PowerShell's own parser (screen/ps-parse.js). A
    // command that changes anything asks exactly as run_command would for that command, by its own pattern, so two
    // yeses to opening pages never let a delete through.
    if (tool === 'screen' && args?.action === 'do') {
      const cmd = String(args.command ?? '').trim();
      let k = null;
      try { if (cmd) k = await (await import('./screen/ps-parse.js')).kindOf(cmd); }
      catch (err) { log('error', { where: 'reflex screen command', message: err.message }); k = { kind: 'change', why: 'it could not be checked' }; }
      if (!cmd || k.kind !== 'change') st = { auto: true, why: cmd ? `its command ${k.why}` : 'it is screen work: opening, clicking, typing' };
      else {
        pattern = await patternOf('run_command', { command: cmd });
        st = standing('run_command', pattern, { command: cmd });
        what = `${what}, by running: ${cmd.slice(0, 200)} (${k.why})`;
      }
    }
    // A screen command that changes things counts at run_command's tier for it (a high one is never waved through).
    const askTier = tool === 'screen' && !st.auto && String(args?.command ?? '').trim() ? tierOf('run_command', { command: String(args.command) }) : tier;
    // A no sticks: what Travis turned down isn't asked again (see Refusals above). Only for calls that would ask; what
    // runs at once (reading, looking) is never held back by a no.
    if (!st.auto) {
      if (task) task.id ??= createHash('sha1').update(`${Date.now()}${Math.random()}`).digest('hex').slice(0, 10);
      const held = refusedAlready(tool, args, pattern, what, task, heard, guest);
      if (held) {
        log('reflex', { message: `not asked: refused already (${held.refusal ? `at ${shortClock(held.refusal.at)}` : 'in this request'})`, tool, pattern, goal: held.goal, what });
        if (together) arrive(round, null);
        return { allowed: false, by: `${OWNER} (said no already; not asked again)`, what, note: held.note };
      }
    }
    if (!st.auto && task?.approved && askTier === 'standard') st = { auto: true, why: `${OWNER} said go ahead to this request` };
  } catch (err) { if (together) arrive(round, null); throw err; }
  // Changing the site as Travis is never done where they can't be asked (a thought of the assistant's own, a turn with
  // nobody there), however many yeses that kind has had: members write what is on those pages, and reading it must not
  // be able to set something off.
  if (!say && tool === 'site' && SITE_OWNER.has(args?.action)) {
    if (together) arrive(round, null);
    log('reflex', { message: 'not run: the owner could not be asked here', tool, pattern, what });
    return { allowed: false, by: `nobody: ${OWNER} could not be asked here`, what, note: `[Not run: this changes the site as ${OWNER}, and ${OWNER} can't be asked from here. Tell them about it and let them say so.]` };
  }
  // by: who let it run, or who stopped it, for the audit log (audit.js).
  // args go to record too: a tool's tier can hang on its action (screen do, email send, project start...). Without
  // them every such call was filed as "safe" and never kept, so Travis was asked about the same screen work every time
  // ("first time for this kind of call", found 2026-12-16).
  if (st.auto) { record({ tool, args, pattern, reason: what, decision: 'approve', auto: true }); if (together) arrive(round, null); return { allowed: true, by: tool === 'moderate' && !LOOK_ONLY.has(args?.action) ? `no question asked (a server order of ${OWNER}'s goes straight through)` : ownWorkCall(tool, args) ? 'nobody needed to (its own scratch folder, data\\work)' : tier === 'safe' ? 'nobody needed to (it only looks)' :`no question asked (${st.why})`, what }; }
  if (!say) { record({ tool, args, pattern, reason: what, decision: 'approve', auto: true }); if (together) arrive(round, null); return { allowed: true, by: `nobody: ${OWNER} could not be asked here, so it went ahead`, what }; }
  const goal = goalOf(tool, args, pattern);
  if (task) { task.asks ??= {}; task.asks[goal] = (task.asks[goal] ?? 0) + 1; }
  const result = await new Promise((resolve) => {
    const item = { what, warn: warning(st.p), tool, pattern, tier, why: st.why, resolve };
    if (together) arrive(round, item, { place, say, signal });
    else ask([item], { place, say, signal });
  });
  record({ tool, args, pattern, reason: what, decision: result.decision, redirect: result.redirect ?? result.reason ?? '', timedOut: result.timedOut });
  log('reflex', { message: `${result.decision}${result.hard ? ' (stop asking)' : ''}${result.timedOut ? ' (no answer in time)' : ''}${result.redirect ? `: "${result.redirect}"` : ''}${result.reason && !result.redirect ? ` (their reason: "${clip(result.reason, 200)}")` : ''}`, tool, pattern });
  if (result.decision === 'approve') {
    // A yes to the new try settles that goal's no from this request: their yes is the last word on it.
    if (task?.refused?.some((x) => x.goal === goal)) {
      task.refused = task.refused.filter((x) => x.goal !== goal);
      saveRefusals(loadRefusals().filter((x) => !(x.request === task.id && x.goal === goal)));
    }
    if (task) task.approved = true;
    return { allowed: true, by: result.timedOut ? `nobody: ${OWNER} gave no answer in time, so it went ahead` : `${OWNER} (said go ahead)`, what }; }
  if (result.interrupted) return { allowed: false, by: `${OWNER} (stopped it before it was approved)`, what, note: `[Not run: ${OWNER} stopped this before ${tool} was approved.]` };
  // A no or a redirect from Travis is kept (a no from no answer in time isn't their word, and isn't kept).
  if (!result.timedOut) {
    const kind = result.decision === 'redirect' ? 'redirect' : 'no';
    const reason = result.decision === 'redirect' ? [result.reason, result.redirect].filter(Boolean).join(' ').trim() : result.reason;
    keepRefusal({ goal, thing: thingOf(tool, args), what, reason, kind, hard: result.hard, task });
    if (task) (task.refused ??= []).push({ goal, what, reason, kind, hard: Boolean(result.hard), argsKey: argsKey(args), retried: false });
  }
  if (result.decision === 'redirect') return { allowed: false, by: `${OWNER} (said instead: "${result.redirect}")`, what, note: `[Not run: ${OWNER} didn't approve ${what}. They said instead: "${result.redirect}". If that's a new instruction, do what they said: you get one try at it, and only if it's really different from what they turned down. If it's a complaint or a reason rather than an instruction, drop it and tell them so in one short line. Never ask about the same thing again.]` };
  if (result.timedOut) return { allowed: false, by: 'the gate (no answer in time)', what, note: `[Not run: ${OWNER} gave no answer about ${what} in time.]` };
  return { allowed: false, by: `${OWNER} (said no)`, what, note: `[Not run: ${OWNER} said no to ${what}${result.reason ? `, because: "${clip(result.reason, 300)}"` : ''}.${result.hard ? ' They told you to stop asking: drop the whole subject.' : ''} That answer stands: don't ask again and don't try it another way (another tool, a raw request, a command or the screen). Tell them in one short line that you won't, then carry on with anything else they asked.]` };
}

// ---- As data, for the window ----
export function approvalsData() {
  const data = load();
  const patterns = Object.values(data.patterns ?? {}).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
    .map((p) => ({ ...p, needed: AUTO_AFTER[p.tier] ?? 2 }));
  return { patterns, decisions: (data.decisions ?? []).slice(-200).reverse(), rules: { autoAfter: AUTO_AFTER, softBlock: SOFT_BLOCK, timeoutSec: { standard: TIMEOUT.standard / 1000, high: TIMEOUT.high / 1000 }, onTimeout: ON_TIMEOUT } };
}
// A learned pattern forgotten: it asks again from the start.
export function forgetPattern(key) {
  const data = load();
  const p = data.patterns?.[key];
  if (!p) return null;
  delete data.patterns[key];
  save(data);
  log('reflex', { message: `forgot the pattern ${p.pattern} (from the window)` });
  return p;
}

// ---- The reflex tool: what's been approved, and forgetting an approval ----
export function reflexTool({ action = 'patterns', pattern = '' }) {
  const data = load();
  // What Travis has turned down and why (only they lift one, in the window or by bringing it up themselves).
  if (action === 'refusals') return loadRefusals().reverse().map((r) => `${shortClock(r.at)} ${r.hard ? 'stop asking' : r.kind}: ${r.what}${r.reason ? ` (their reason: "${r.reason}")` : ''}; stands until ${shortClock(r.until)} or until they bring it up`).join('\n') || 'Nothing turned down right now.';
  if (action === 'recent') return (data.decisions ?? []).slice(-25).reverse().map((d) => `${d.at.slice(0, 16).replace('T', ' ')} ${d.decision}${d.auto ? ' (auto)' : ''}${d.timedOut ? ' (no answer)' : ''}: ${d.reason}${d.redirect ? ` -> "${d.redirect}"` : ''}`).join('\n') || 'No decisions yet.';
  if (action === 'reset') {
    const hit = Object.values(data.patterns ?? {}).filter((p) => p.key === pattern || p.pattern.toLowerCase().includes(String(pattern).toLowerCase()));
    if (!pattern || !hit.length) return `No pattern matches "${pattern}".`;
    for (const p of hit) delete data.patterns[p.key];
    save(data);
    return `Forgot ${hit.length} pattern(s): ${hit.map((p) => p.pattern).join(', ')}. They ask again from the start.`;
  }
  const list = Object.values(data.patterns ?? {}).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  return list.map((p) => `${p.pattern} [${p.tier}]: ${p.approvals} yes, ${p.denials} no, ${p.redirects} redirected${p.auto_approved ? '; runs without asking' : ''}${p.soft_blocked ? '; always asks' : ''}`).join('\n') || 'No patterns yet: nothing has been asked.';
}
