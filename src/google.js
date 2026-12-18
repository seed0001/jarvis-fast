import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ROOT, OWNER, NAME } from './config.js';
import { accessToken, signedIn, granted, enableApis } from './gmail.js';

// Travis's whole Google account (2026-12-17, their word: "that entire fucking app should have access to everything").
// One sign-in (google-signin.bat, gmail.js signIn) gives Jarvis every Google service this account has: Gmail stays the
// email tool (gmail.js); this is everything else, by Google's own REST APIs, plain fetch, the same token:
//   Calendar, Drive (every file: Docs, Sheets, Slides, Forms, PDFs, anything uploaded), Docs, Sheets, Slides,
//   Contacts (theirs and "other contacts"), Tasks, YouTube, Forms, Photos (the picker), Blogger, Google Cloud,
//   and `request`: any other Google API call with their token, for anything the named actions don't cover.
// Hard limits, from Google: Photos has no whole-library reading for any outside app since 2025-03-31 (Travis picks
// photos in Google's picker, Jarvis then gets those); Keep has no API for personal accounts.
//
// The gate (reflex.js, GOOGLE_*): reading runs at once; making and changing things asks like any change; deleting,
// trashing, sharing, invites that email people, public posts and non-GET raw requests are 'high'.

const DL = path.join(process.env.USERPROFILE ?? ROOT, 'Downloads', 'google');
const TZ = 'America/Chicago';
const TEXT_MAX = 20_000;
const clip = (s, n = TEXT_MAX) => (String(s).length > n ? `${String(s).slice(0, n)}\n… [${String(s).length - n} characters more]` : String(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,;]/)).map((s) => String(s).trim()).filter(Boolean);
const local = (p) => path.resolve(ROOT, String(p).replace(/^~(?=$|[\\/])/, process.env.USERPROFILE ?? '~'));
const safeName = (s) => String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 150) || 'file';
const kb = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(Number(n) / 1048576).toFixed(1)} MB`);
const day = (s) => (s ? new Date(s).toLocaleString('en-US', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' }) : '');

// ---- The one way out to Google ----
let enabling = null;
export async function gapi(method, url, { query, body, raw = false, headers = {}, rawBody, contentType } = {}) {
  const u = new URL(url);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') (Array.isArray(v) ? v : [v]).forEach((x) => u.searchParams.append(k, String(x)));
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(u, {
      method, headers: { authorization: `Bearer ${await accessToken()}`, ...(body !== undefined && { 'content-type': 'application/json' }), ...(contentType && { 'content-type': contentType }), ...headers },
      body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    if (r.ok) return r.status === 204 ? {} : raw ? Buffer.from(await r.arrayBuffer()) : await r.json().catch(async () => ({ text: await r.text() }));
    const j = await r.json().catch(() => ({}));
    const msg = j?.error?.message ?? j?.error_description ?? String(r.status);
    const reason = JSON.stringify(j?.error?.details ?? j?.error?.errors ?? '');
    // An API not turned on in the Jarvis project yet: turn them all on once, then try again.
    if (r.status === 403 && /SERVICE_DISABLED|has not been used in project|is disabled/i.test(msg + reason) && attempt < 2) {
      enabling ??= enableApis().finally(() => { enabling = null; });
      await enabling.catch((e) => { throw new Error(`${msg} (and turning it on failed: ${e.message})`); });
      await sleep(15_000); continue;
    }
    if (/insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(msg + reason)) throw new Error(`Google refused: the sign-in doesn't include this service. ${OWNER} runs google-signin.bat once and ticks every box (${msg}).`);
    if ((r.status === 429 || r.status >= 500 || /rate|quota|backend/i.test(msg)) && attempt < 5) { await sleep(1000 * 2 ** attempt); continue; }
    throw new Error(`Google ${method} ${u.host}${u.pathname}: ${msg}`);
  }
}

const CAL = 'https://www.googleapis.com/calendar/v3';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const DOCS = 'https://docs.googleapis.com/v1/documents';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const SLIDES = 'https://slides.googleapis.com/v1/presentations';
const PEOPLE = 'https://people.googleapis.com/v1';
const TASKS = 'https://tasks.googleapis.com/tasks/v1';
const YT = 'https://www.googleapis.com/youtube/v3';
const FORMS = 'https://forms.googleapis.com/v1/forms';
const PICKER = 'https://photospicker.googleapis.com/v1';
const BLOGGER = 'https://www.googleapis.com/blogger/v3';

// "2026-12-18 15:00", "2026-12-18T15:00", "tomorrow"... -> Google's forms. A date alone is an all-day date.
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? '').trim());
function dt(s) {
  const t = String(s ?? '').trim();
  if (!t) return undefined;
  if (isDate(t)) return { date: t };
  let x = t.replace(' ', 'T');
  if (/T\d{1,2}:\d{2}$/.test(x)) x += ':00';
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(x)) return { dateTime: new Date(x).toISOString() };
  return { dateTime: x, timeZone: TZ };
}
const instant = (s) => { const t = String(s ?? '').trim(); if (!t) return undefined; const d = new Date(isDate(t) ? `${t}T00:00:00` : t.replace(' ', 'T')); if (isNaN(d)) throw new Error(`can't read the time "${t}" (use 2026-12-18 or 2026-12-18 15:00)`); return d.toISOString(); };

// ---- Calendar ----
function eventLine(e) {
  const s = e.start?.dateTime ? day(e.start.dateTime) : `${e.start?.date} (all day)`;
  const end = e.end?.dateTime ? new Date(e.end.dateTime).toLocaleTimeString('en-US', { timeZone: TZ, timeStyle: 'short' }) : '';
  const who = (e.attendees ?? []).map((a) => a.email).slice(0, 6).join(', ');
  return `• ${s}${end ? `–${end}` : ''}: ${e.summary ?? '(no title)'}${e.location ? ` @ ${e.location}` : ''}${who ? ` [with ${who}]` : ''}${e.recurringEventId ? ' (repeats)' : ''}  id:${e.id}`;
}
function eventBody(a, partial = false) {
  const b = {};
  if (a.title !== undefined) b.summary = a.title;
  if (a.description !== undefined || a.text !== undefined) b.description = a.description ?? a.text;
  if (a.location !== undefined) b.location = a.location;
  if (a.start) b.start = dt(a.start);
  if (a.end) b.end = dt(a.end);
  else if (a.start && !partial) {
    const s = dt(a.start);
    if (s.date) { const d = new Date(`${s.date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); b.end = { date: d.toISOString().slice(0, 10) }; }
    // No end given: an hour long. A Central wall-clock time is moved on as wall-clock (counted as if UTC, so no shift).
    else if (s.timeZone) b.end = { dateTime: new Date(new Date(`${s.dateTime}Z`).getTime() + 3600_000).toISOString().slice(0, 19), timeZone: TZ };
    else b.end = { dateTime: new Date(new Date(s.dateTime).getTime() + 3600_000).toISOString() };
  }
  if (a.attendees !== undefined) b.attendees = list(a.attendees).map((email) => ({ email }));
  if (a.recurrence) b.recurrence = list(a.recurrence).map((r) => (r.startsWith('RRULE') ? r : `RRULE:${r}`));
  if (a.reminder_minutes !== undefined) b.reminders = { useDefault: false, overrides: [{ method: 'popup', minutes: Number(a.reminder_minutes) }] };
  if (a.meet) b.conferenceData = { createRequest: { requestId: randomBytes(8).toString('hex'), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
  return b;
}
const calId = (a) => encodeURIComponent(a.calendar || 'primary');

// ---- Drive ----
const GTYPES = { doc: 'application/vnd.google-apps.document', document: 'application/vnd.google-apps.document', sheet: 'application/vnd.google-apps.spreadsheet', spreadsheet: 'application/vnd.google-apps.spreadsheet',
  slides: 'application/vnd.google-apps.presentation', presentation: 'application/vnd.google-apps.presentation', form: 'application/vnd.google-apps.form', folder: 'application/vnd.google-apps.folder',
  pdf: 'application/pdf', image: 'image/', video: 'video/', audio: 'audio/' };
const FIELDS = 'id,name,mimeType,size,modifiedTime,webViewLink,parents,owners(emailAddress),shared,trashed';
const kind = (m) => ({ 'application/vnd.google-apps.document': 'Doc', 'application/vnd.google-apps.spreadsheet': 'Sheet', 'application/vnd.google-apps.presentation': 'Slides',
  'application/vnd.google-apps.form': 'Form', 'application/vnd.google-apps.folder': 'Folder', 'application/pdf': 'PDF' }[m] ?? String(m).split('/').pop());
const fileLine = (f) => `• ${f.name} (${kind(f.mimeType)}${f.size ? `, ${kb(Number(f.size))}` : ''}, changed ${day(f.modifiedTime)})${f.shared ? ' shared' : ''}${f.trashed ? ' TRASHED' : ''}  id:${f.id}${f.webViewLink ? `  ${f.webViewLink}` : ''}`;
const EXPORT = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', txt: 'text/plain', csv: 'text/csv', html: 'text/html', md: 'text/markdown', odt: 'application/vnd.oasis.opendocument.text', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', epub: 'application/epub+zip' };
const MIME = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv',
  '.zip': 'application/zip', '.json': 'application/json', '.html': 'text/html', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
  '.docx': EXPORT.docx, '.xlsx': EXPORT.xlsx, '.pptx': EXPORT.pptx };
const CONVERT = { '.docx': GTYPES.doc, '.doc': GTYPES.doc, '.txt': GTYPES.doc, '.md': GTYPES.doc, '.html': GTYPES.doc, '.rtf': GTYPES.doc, '.odt': GTYPES.doc,
  '.xlsx': GTYPES.sheet, '.xls': GTYPES.sheet, '.csv': GTYPES.sheet, '.ods': GTYPES.sheet, '.pptx': GTYPES.slides, '.ppt': GTYPES.slides, '.odp': GTYPES.slides };
const q1 = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const fileId = (a) => { const id = String(a.id ?? '').trim(); const m = id.match(/\/d\/([\w-]{20,})|[?&]id=([\w-]{20,})|\/folders\/([\w-]{20,})/); return m ? (m[1] ?? m[2] ?? m[3]) : id; };
async function meta(id) { return gapi('GET', `${DRIVE}/files/${id}`, { query: { fields: FIELDS, supportsAllDrives: true } }); }
async function folderId(name) {
  if (!name) return undefined;
  if (/^[\w-]{20,}$/.test(name) || /\/folders\//.test(name)) return fileId({ id: name });
  const r = await gapi('GET', `${DRIVE}/files`, { query: { q: `mimeType='${GTYPES.folder}' and name='${q1(name)}' and trashed=false`, fields: 'files(id,name)', pageSize: 5 } });
  if (!r.files?.length) throw new Error(`no Drive folder called "${name}"`);
  return r.files[0].id;
}
async function textOf(f) {
  const m = f.mimeType;
  if (m === GTYPES.doc) return docText(await gapi('GET', `${DOCS}/${f.id}`));
  if (m === GTYPES.sheet) return sheetDump(f.id);
  if (m === GTYPES.slides) return slidesText(await gapi('GET', `${SLIDES}/${f.id}`));
  if (m === GTYPES.form) return formText(await gapi('GET', `${FORMS}/${f.id}`));
  if (m.startsWith('application/vnd.google-apps')) return (await gapi('GET', `${DRIVE}/files/${f.id}/export`, { query: { mimeType: 'text/plain' }, raw: true })).toString('utf8');
  if (/^text\/|json|xml|javascript|csv|markdown/.test(m)) return (await gapi('GET', `${DRIVE}/files/${f.id}`, { query: { alt: 'media' }, raw: true })).toString('utf8');
  return null;
}

// ---- Docs ----
function docText(d) {
  const out = [`${d.title}  (Doc, id:${d.documentId})`];
  const para = (p) => (p.elements ?? []).map((e) => e.textRun?.content ?? (e.inlineObjectElement ? '[picture]' : '')).join('');
  const walk = (content) => { for (const c of content ?? []) {
    if (c.paragraph) { const t = para(c.paragraph); const st = c.paragraph.paragraphStyle?.namedStyleType ?? ''; out.push(/HEADING|TITLE/.test(st) && t.trim() ? `## ${t.trim()}` : t.replace(/\n$/, '')); }
    else if (c.table) for (const row of c.table.tableRows ?? []) out.push(`| ${row.tableCells.map((cell) => cell.content.map((x) => (x.paragraph ? para(x.paragraph) : '')).join(' ').replace(/\s+/g, ' ').trim()).join(' | ')} |`);
    else if (c.tableOfContents) walk(c.tableOfContents.content);
  } };
  walk(d.body?.content);
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}
const endOf = (d) => (d.body?.content?.at(-1)?.endIndex ?? 2) - 1;

// ---- Sheets ----
const table = (rows) => (rows ?? []).map((r) => r.map((c) => String(c ?? '')).join(' | ')).join('\n');
async function sheetDump(id) {
  const s = await gapi('GET', `${SHEETS}/${id}`, { query: { fields: 'properties.title,sheets.properties' } });
  const out = [`${s.properties.title}  (Sheet, id:${id})`];
  for (const t of s.sheets ?? []) {
    const v = await gapi('GET', `${SHEETS}/${id}/values/${encodeURIComponent(`'${t.properties.title}'`)}`);
    out.push(`\n# ${t.properties.title} (${v.values?.length ?? 0} rows)\n${table(v.values?.slice(0, 400))}${(v.values?.length ?? 0) > 400 ? '\n… more rows: read a range' : ''}`);
  }
  return out.join('\n');
}
const values = (v) => (Array.isArray(v) ? v.map((r) => (Array.isArray(r) ? r : [r])) : String(v ?? '').split(/\r?\n/).filter(Boolean).map((l) => l.split(/\t|\s*\|\s*|,/)));

// ---- Slides ----
function slidesText(p) {
  const out = [`${p.title}  (Slides, id:${p.presentationId}, ${p.slides?.length ?? 0} slides)`];
  (p.slides ?? []).forEach((s, i) => {
    const texts = (s.pageElements ?? []).map((e) => (e.shape?.text?.textElements ?? []).map((t) => t.textRun?.content ?? '').join('').trim()).filter(Boolean);
    const notes = (s.slideProperties?.notesPage?.pageElements ?? []).map((e) => (e.shape?.text?.textElements ?? []).map((t) => t.textRun?.content ?? '').join('').trim()).filter(Boolean).join(' ');
    out.push(`\n# Slide ${i + 1} (id:${s.objectId})\n${texts.join('\n')}${notes ? `\n(notes: ${notes})` : ''}`);
  });
  return out.join('\n');
}

// ---- Forms ----
function formText(f) {
  const out = [`${f.info?.title ?? '(form)'}  (Form, id:${f.formId})${f.responderUri ? `  ${f.responderUri}` : ''}`, f.info?.description ?? ''];
  (f.items ?? []).forEach((it, i) => {
    const q = it.questionItem?.question;
    const opts = q?.choiceQuestion?.options?.map((o) => o.value).join(' / ');
    out.push(`${i + 1}. ${it.title ?? ''}${q?.required ? ' *' : ''}${opts ? ` [${opts}]` : q?.textQuestion ? ' [text]' : q?.scaleQuestion ? ` [${q.scaleQuestion.low}-${q.scaleQuestion.high}]` : ''}  (question id:${q?.questionId ?? it.itemId})`);
  });
  return out.filter(Boolean).join('\n');
}

// ---- Contacts ----
const PF = 'names,emailAddresses,phoneNumbers,organizations,addresses,birthdays,biographies,urls';
const personLine = (p) => `• ${p.names?.[0]?.displayName ?? '(no name)'}${p.emailAddresses?.length ? ` <${p.emailAddresses.map((e) => e.value).join(', ')}>` : ''}${p.phoneNumbers?.length ? ` ${p.phoneNumbers.map((x) => x.value).join(', ')}` : ''}${p.organizations?.[0]?.name ? ` · ${p.organizations[0].name}` : ''}  id:${p.resourceName}`;
function personBody(a) {
  const b = {};
  if (a.name) { const parts = String(a.name).trim().split(/\s+/); b.names = [{ givenName: parts[0], familyName: parts.slice(1).join(' ') || undefined }]; }
  if (a.email) b.emailAddresses = list(a.email).map((value) => ({ value }));
  if (a.phone) b.phoneNumbers = list(a.phone).map((value) => ({ value }));
  if (a.company) b.organizations = [{ name: a.company }];
  if (a.notes ?? a.text) b.biographies = [{ value: a.notes ?? a.text, contentType: 'TEXT_PLAIN' }];
  if (a.address) b.addresses = [{ formattedValue: a.address }];
  return b;
}
const personId = (id) => (String(id).startsWith('people/') ? id : `people/${id}`);

// ---- YouTube ----
const ytLine = (x) => { const id = x.id?.videoId ?? x.snippet?.resourceId?.videoId ?? x.contentDetails?.videoId ?? (typeof x.id === 'string' ? x.id : x.id?.playlistId ?? x.id?.channelId);
  const kindOf = x.id?.channelId ? 'channel' : x.id?.playlistId ? 'playlist' : 'video';
  return `• ${x.snippet?.title ?? '(untitled)'}${x.snippet?.channelTitle ? ` — ${x.snippet.channelTitle}` : ''}${x.statistics?.viewCount ? ` (${Number(x.statistics.viewCount).toLocaleString()} views)` : ''}  ${kindOf} id:${id}${kindOf === 'video' && id ? `  https://youtu.be/${id}` : ''}`; };

// ---- The tool ----
export const GOOGLE_ACTIONS = {
  account: ['status'],
  calendar: ['calendars', 'events', 'event', 'event_create', 'event_update', 'event_delete', 'quick_add', 'free_busy'],
  drive: ['drive_search', 'drive_file', 'drive_read', 'drive_download', 'drive_upload', 'drive_create_folder', 'drive_move', 'drive_rename', 'drive_copy', 'drive_share', 'drive_unshare', 'drive_trash', 'drive_untrash', 'drive_storage', 'drive_recent'],
  docs: ['doc_create', 'doc_read', 'doc_append', 'doc_replace'],
  sheets: ['sheet_create', 'sheet_read', 'sheet_write', 'sheet_append', 'sheet_add_tab'],
  slides: ['slides_create', 'slides_read', 'slides_add', 'slides_replace'],
  contacts: ['contacts', 'contacts_search', 'contact', 'contact_create', 'contact_update', 'contact_delete'],
  tasks: ['tasklists', 'tasks', 'task_add', 'task_update', 'task_done', 'task_delete', 'tasklist_create'],
  youtube: ['yt_search', 'yt_video', 'yt_my_channel', 'yt_playlists', 'yt_playlist_items', 'yt_subscriptions', 'yt_liked', 'yt_playlist_create', 'yt_playlist_add', 'yt_playlist_remove', 'yt_rate', 'yt_subscribe', 'yt_comment'],
  forms: ['form_read', 'form_responses', 'form_create', 'form_add_question'],
  photos: ['photos_pick', 'photos_fetch'],
  blogger: ['blogs', 'blog_posts', 'blog_post'],
  cloud: ['cloud_projects'],
  any: ['request'],
};
const ALL = Object.values(GOOGLE_ACTIONS).flat();
// The gate's tiers (reflex.js).
export const GOOGLE_READS = new Set(['status', 'calendars', 'events', 'event', 'free_busy', 'drive_search', 'drive_file', 'drive_read', 'drive_download', 'drive_storage', 'drive_recent', 'doc_read', 'sheet_read',
  'slides_read', 'contacts', 'contacts_search', 'contact', 'tasklists', 'tasks', 'yt_search', 'yt_video', 'yt_my_channel', 'yt_playlists', 'yt_playlist_items', 'yt_subscriptions', 'yt_liked',
  'form_read', 'form_responses', 'photos_pick', 'photos_fetch', 'blogs', 'blog_posts', 'cloud_projects']);
export const GOOGLE_HIGH = new Set(['event_delete', 'drive_share', 'drive_unshare', 'drive_trash', 'contact_delete', 'task_delete', 'blog_post', 'yt_comment']);
export function googleTier(a = {}) {
  if (a.action === 'request') return String(a.method ?? 'GET').toUpperCase() === 'GET' ? 'safe' : 'high';
  if ((a.action === 'event_create' || a.action === 'event_update') && list(a.attendees).length) return 'high'; // Google emails them an invite
  return GOOGLE_READS.has(a.action) ? 'safe' : GOOGLE_HIGH.has(a.action) ? 'high' : 'standard';
}

export const GOOGLE_TOOL = {
  type: 'function',
  function: {
    name: 'google',
    description: '' + OWNER + '\'s whole Google account (their own), everything but Gmail (that is the email tool). One action per call; ids come from earlier results (a pasted Google link works as an id too). Times are Central: "2026-12-18 15:00", a date alone = all day.\n'
      + 'status: who is signed in and which services work.\n'
      + 'CALENDAR: calendars; events (from/to, query, calendar, max; default the next 7 days); event (id); event_create (title, start, end, location, description, attendees, recurrence like "FREQ=WEEKLY;BYDAY=MO", reminder_minutes, meet:true for a Meet link, calendar); event_update (id + fields to change); event_delete (id); quick_add (text, like "Lunch with Dave Friday 1pm"); free_busy (from, to).\n'
      + 'DRIVE (every file, Docs/Sheets/Slides/Forms too): drive_search (query: plain words, or Drive query syntax; type: doc/sheet/slides/form/folder/pdf/image/video; folder); drive_recent; drive_file (id: details); drive_read (id: the text of a Doc, Sheet, Slides, Form or text file); drive_download (id, as: pdf/docx/xlsx/pptx/csv/txt for Google files, folder); drive_upload (path on this PC, folder, name, convert:true to make it a Google Doc/Sheet/Slides); drive_create_folder (name, folder); drive_move (id, folder); drive_rename (id, name); drive_copy (id, name); drive_share (id, email, role reader/commenter/writer, or anyone:true for a link); drive_unshare (id, email); drive_trash / drive_untrash (id); drive_storage.\n'
      + 'DOCS: doc_create (title, text, folder); doc_read (id); doc_append (id, text); doc_replace (id, find, replace). SHEETS: sheet_create (title, values, folder); sheet_read (id, range like "Sheet1!A1:D20"; no range = every tab); sheet_write (id, range, values: rows as arrays); sheet_append (id, range, values); sheet_add_tab (id, title). SLIDES: slides_create (title); slides_read (id); slides_add (id, title, text: adds a slide); slides_replace (id, find, replace).\n'
      + 'CONTACTS: contacts (max); contacts_search (query: name, email or phone; also searches "other contacts"); contact (id); contact_create (name, email, phone, company, notes, address); contact_update (id + fields); contact_delete (id).\n'
      + 'TASKS: tasklists; tasks (list, done:true to include finished); task_add (title, notes, due date, list); task_update (id, title/notes/due, list); task_done (id, list); task_delete (id, list); tasklist_create (title).\n'
      + 'YOUTUBE: yt_search (query, type video/channel/playlist); yt_video (id); yt_my_channel; yt_playlists; yt_playlist_items (id); yt_subscriptions; yt_liked; yt_playlist_create (title, privacy); yt_playlist_add (playlist, video); yt_playlist_remove (id: the playlist item id); yt_rate (video, rating like/dislike/none); yt_subscribe (channel); yt_comment (video, text: posts publicly as ' + OWNER + ').\n'
      + 'FORMS: form_read (id); form_responses (id); form_create (title, description); form_add_question (id, title, kind text/paragraph/choice/checkbox/scale, options, required).\n'
      + 'PHOTOS: Google lets outside apps see only photos ' + OWNER + ' picks: photos_pick gives a link they open to pick them; then photos_fetch (session) saves the picked ones to their PC. BLOGGER: blogs; blog_posts (blog); blog_post (blog, title, text as HTML, draft:true to keep it a draft). CLOUD: cloud_projects.\n'
      + 'request: ANY other Google API call with their sign-in (method, url https://...googleapis.com/..., query, body) — Meet, Search Console, Analytics, Cloud, anything Google has an API for.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ALL },
        id: { type: 'string', description: 'the item: event, file, doc, sheet, presentation, contact, task, video, playlist, form, photo session' },
        query: { type: 'string' }, title: { type: 'string' }, name: { type: 'string' }, text: { type: 'string' }, description: { type: 'string' },
        start: { type: 'string' }, end: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
        location: { type: 'string' }, attendees: { type: 'string', description: 'email addresses, comma-separated' }, recurrence: { type: 'string' }, reminder_minutes: { type: 'number' }, meet: { type: 'boolean' },
        calendar: { type: 'string', description: 'a calendar id (default their main one)' },
        type: { type: 'string' }, folder: { type: 'string', description: 'a Drive folder name or id; for drive_download/photos_fetch a folder on this PC' },
        path: { type: 'string', description: 'drive_upload: a file on this PC' }, convert: { type: 'boolean' }, as: { type: 'string' },
        email: { type: 'string' }, role: { type: 'string' }, anyone: { type: 'boolean' }, notify: { type: 'boolean' },
        find: { type: 'string' }, replace: { type: 'string' },
        range: { type: 'string' }, values: { type: 'array', items: { type: 'array', items: {} }, description: 'rows: [["a","b"],["c","d"]]' },
        phone: { type: 'string' }, company: { type: 'string' }, notes: { type: 'string' }, address: { type: 'string' },
        list: { type: 'string', description: 'a task list id (default their main list)' }, due: { type: 'string' }, done: { type: 'boolean' },
        playlist: { type: 'string' }, video: { type: 'string' }, channel: { type: 'string' }, privacy: { type: 'string' }, rating: { type: 'string' },
        kind: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, required: { type: 'boolean' },
        session: { type: 'string' }, blog: { type: 'string' }, draft: { type: 'boolean' },
        method: { type: 'string' }, url: { type: 'string' }, body: { type: 'object' }, params: { type: 'object', description: 'request: query parameters' },
        max: { type: 'number' },
      },
      required: ['action'],
    },
  },
};

export async function googleTool(a = {}) {
  if (a.action !== 'status' && !signedIn()) return 'Error: Google isn\'t signed in: ' + OWNER + ' runs google-signin.bat in ' + NAME + '\'s folder once.';
  const max = Math.min(Math.max(Number(a.max) || 20, 1), 100);
  const id = fileId(a);
  switch (a.action) {
    case 'status': {
      if (!signedIn()) return 'Not signed in. ' + OWNER + ' runs google-signin.bat in ' + NAME + '\'s folder.';
      const { missing } = granted();
      const me = await gapi('GET', 'https://www.googleapis.com/oauth2/v3/userinfo').catch(() => ({}));
      const svc = Object.keys(GOOGLE_ACTIONS).filter((k) => k !== 'account');
      return `Signed in as ${me.email ?? '(unknown)'}. ${missing.length ? `NOT given at sign-in (${OWNER} runs google-signin.bat and ticks every box): ${missing.map((s) => s.split('/').pop()).join(', ')}.` : 'Every Google permission was given.'} Services: Gmail (email tool), ${svc.join(', ')}.`;
    }

    // ---- Calendar
    case 'calendars': {
      const r = await gapi('GET', `${CAL}/users/me/calendarList`);
      return r.items.map((c) => `• ${c.summary}${c.primary ? ' (main)' : ''} [${c.accessRole}]  id:${c.id}`).join('\n') || 'No calendars.';
    }
    case 'events': {
      const from = instant(a.from) ?? new Date().toISOString();
      const to = instant(a.to) ?? new Date(new Date(from).getTime() + 7 * 86400_000).toISOString();
      const r = await gapi('GET', `${CAL}/calendars/${calId(a)}/events`, { query: { timeMin: from, timeMax: to, singleEvents: true, orderBy: 'startTime', maxResults: max, q: a.query } });
      return r.items.length ? `${r.items.length} event(s), ${day(from)} to ${day(to)}:\n${r.items.map(eventLine).join('\n')}` : `Nothing on the calendar from ${day(from)} to ${day(to)}${a.query ? ` matching "${a.query}"` : ''}.`;
    }
    case 'event': {
      const e = await gapi('GET', `${CAL}/calendars/${calId(a)}/events/${encodeURIComponent(id)}`);
      return `${eventLine(e)}\n${e.description ? `Notes: ${clip(e.description, 4000)}\n` : ''}${e.hangoutLink ? `Meet: ${e.hangoutLink}\n` : ''}${(e.attendees ?? []).map((x) => `  ${x.email}: ${x.responseStatus}`).join('\n')}\n${e.htmlLink}`;
    }
    case 'event_create': {
      if (!a.title || !a.start) return 'Error: event_create needs title and start.';
      const e = await gapi('POST', `${CAL}/calendars/${calId(a)}/events`, { query: { sendUpdates: list(a.attendees).length ? 'all' : 'none', conferenceDataVersion: a.meet ? 1 : undefined }, body: eventBody(a) });
      return `Added: ${eventLine(e)}${e.hangoutLink ? `\nMeet: ${e.hangoutLink}` : ''}\n${e.htmlLink}`;
    }
    case 'event_update': {
      const e = await gapi('PATCH', `${CAL}/calendars/${calId(a)}/events/${encodeURIComponent(id)}`, { query: { sendUpdates: list(a.attendees).length ? 'all' : 'none', conferenceDataVersion: a.meet ? 1 : undefined }, body: eventBody(a, true) });
      return `Changed: ${eventLine(e)}`;
    }
    case 'event_delete': await gapi('DELETE', `${CAL}/calendars/${calId(a)}/events/${encodeURIComponent(id)}`); return `Deleted the event ${id}.`;
    case 'quick_add': { const e = await gapi('POST', `${CAL}/calendars/${calId(a)}/events/quickAdd`, { query: { text: a.text ?? a.title } }); return `Added: ${eventLine(e)}`; }
    case 'free_busy': {
      const from = instant(a.from) ?? new Date().toISOString(), to = instant(a.to) ?? new Date(Date.now() + 86400_000).toISOString();
      const r = await gapi('POST', `${CAL}/freeBusy`, { body: { timeMin: from, timeMax: to, timeZone: TZ, items: [{ id: a.calendar || 'primary' }] } });
      const busy = Object.values(r.calendars)[0]?.busy ?? [];
      return busy.length ? `Busy:\n${busy.map((b) => `• ${day(b.start)} – ${day(b.end)}`).join('\n')}` : `Free the whole time from ${day(from)} to ${day(to)}.`;
    }

    // ---- Drive
    case 'drive_search': case 'drive_recent': {
      const parts = ['trashed=false'];
      const qy = String(a.query ?? '').trim();
      if (qy) parts.push(/\b(contains|=|in parents|mimeType|modifiedTime)\b/.test(qy) ? `(${qy})` : `(name contains '${q1(qy)}' or fullText contains '${q1(qy)}')`);
      const t = GTYPES[String(a.type ?? '').toLowerCase()];
      if (t) parts.push(t.endsWith('/') ? `mimeType contains '${t}'` : `mimeType='${t}'`);
      if (a.folder) parts.push(`'${await folderId(a.folder)}' in parents`);
      const r = await gapi('GET', `${DRIVE}/files`, { query: { q: parts.join(' and '), pageSize: max, fields: `files(${FIELDS})`, orderBy: qy && a.action === 'drive_search' ? undefined : 'modifiedTime desc', includeItemsFromAllDrives: true, supportsAllDrives: true } });
      return r.files.length ? r.files.map(fileLine).join('\n') : 'No files found.';
    }
    case 'drive_file': { const f = await meta(id); return `${fileLine(f)}\nOwner: ${f.owners?.map((o) => o.emailAddress).join(', ') ?? ''}`; }
    case 'drive_read': case 'doc_read': case 'slides_read': case 'form_read': {
      const f = await meta(id);
      const t = await textOf(f);
      if (t == null) return `${f.name} is a ${kind(f.mimeType)}; it has no text to read here. drive_download saves it to the PC.`;
      return clip(t);
    }
    case 'drive_download': {
      const f = await meta(id);
      const dir = a.folder ? local(a.folder) : DL; mkdirSync(dir, { recursive: true });
      let buf, name = f.name;
      if (f.mimeType.startsWith('application/vnd.google-apps')) {
        const as = String(a.as ?? (f.mimeType === GTYPES.sheet ? 'xlsx' : f.mimeType === GTYPES.slides ? 'pptx' : f.mimeType === GTYPES.doc ? 'docx' : 'pdf')).toLowerCase();
        if (!EXPORT[as]) return `Error: as is one of ${Object.keys(EXPORT).join(', ')}.`;
        buf = await gapi('GET', `${DRIVE}/files/${f.id}/export`, { query: { mimeType: EXPORT[as] }, raw: true });
        name = `${f.name}.${as}`;
      } else buf = await gapi('GET', `${DRIVE}/files/${f.id}`, { query: { alt: 'media', supportsAllDrives: true }, raw: true });
      const out = path.join(dir, safeName(name)); writeFileSync(out, buf);
      return `Saved ${out} (${kb(buf.length)}).`;
    }
    case 'drive_upload': {
      const p = local(a.path ?? '');
      if (!existsSync(p) || !statSync(p).isFile()) return `Error: no file at ${p}.`;
      const ext = path.extname(p).toLowerCase();
      const md = { name: a.name || path.basename(p), ...(a.folder && { parents: [await folderId(a.folder)] }), ...(a.convert && CONVERT[ext] && { mimeType: CONVERT[ext] }) };
      const boundary = `jarvis${randomBytes(8).toString('hex')}`;
      const body = Buffer.concat([Buffer.from(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(md)}\r\n--${boundary}\r\ncontent-type: ${MIME[ext] ?? 'application/octet-stream'}\r\n\r\n`), readFileSync(p), Buffer.from(`\r\n--${boundary}--`)]);
      const f = await gapi('POST', `${UPLOAD}/files`, { query: { uploadType: 'multipart', fields: FIELDS, supportsAllDrives: true }, rawBody: body, contentType: `multipart/related; boundary=${boundary}` });
      return `Uploaded: ${fileLine(f)}`;
    }
    case 'drive_create_folder': {
      const f = await gapi('POST', `${DRIVE}/files`, { query: { fields: FIELDS }, body: { name: a.name ?? a.title, mimeType: GTYPES.folder, ...(a.folder && { parents: [await folderId(a.folder)] }) } });
      return `Made the folder: ${fileLine(f)}`;
    }
    case 'drive_move': {
      const f = await meta(id); const to = await folderId(a.folder);
      const r = await gapi('PATCH', `${DRIVE}/files/${id}`, { query: { addParents: to, removeParents: (f.parents ?? []).join(','), fields: FIELDS, supportsAllDrives: true }, body: {} });
      return `Moved: ${fileLine(r)}`;
    }
    case 'drive_rename': return `Renamed: ${fileLine(await gapi('PATCH', `${DRIVE}/files/${id}`, { query: { fields: FIELDS, supportsAllDrives: true }, body: { name: a.name ?? a.title } }))}`;
    case 'drive_copy': return `Copied: ${fileLine(await gapi('POST', `${DRIVE}/files/${id}/copy`, { query: { fields: FIELDS, supportsAllDrives: true }, body: { ...(a.name && { name: a.name }), ...(a.folder && { parents: [await folderId(a.folder)] }) } }))}`;
    case 'drive_share': {
      const role = ['reader', 'commenter', 'writer'].includes(a.role) ? a.role : 'reader';
      const body = a.anyone ? { type: 'anyone', role } : { type: 'user', role, emailAddress: a.email };
      if (!a.anyone && !a.email) return 'Error: drive_share needs email (or anyone:true).';
      await gapi('POST', `${DRIVE}/files/${id}/permissions`, { query: { sendNotificationEmail: a.anyone ? undefined : a.notify !== false, supportsAllDrives: true }, body });
      const f = await meta(id);
      return `Shared ${f.name} with ${a.anyone ? 'anyone with the link' : a.email} as ${role}. ${f.webViewLink ?? ''}`;
    }
    case 'drive_unshare': {
      const r = await gapi('GET', `${DRIVE}/files/${id}/permissions`, { query: { fields: 'permissions(id,emailAddress,type,role)', supportsAllDrives: true } });
      const gone = r.permissions.filter((p) => p.role !== 'owner' && (a.anyone ? p.type === 'anyone' : String(p.emailAddress).toLowerCase() === String(a.email).toLowerCase()));
      for (const p of gone) await gapi('DELETE', `${DRIVE}/files/${id}/permissions/${p.id}`, { query: { supportsAllDrives: true } });
      return gone.length ? `Took away ${gone.map((p) => p.emailAddress ?? 'the link').join(', ')}.` : 'It wasn\'t shared with them.';
    }
    case 'drive_trash': case 'drive_untrash': {
      const f = await gapi('PATCH', `${DRIVE}/files/${id}`, { query: { fields: FIELDS, supportsAllDrives: true }, body: { trashed: a.action === 'drive_trash' } });
      return `${a.action === 'drive_trash' ? 'In the trash (Drive keeps it 30 days)' : 'Back out of the trash'}: ${f.name}`;
    }
    case 'drive_storage': {
      const r = await gapi('GET', `${DRIVE}/about`, { query: { fields: 'user(emailAddress),storageQuota' } });
      const q = r.storageQuota; const gb = (n) => `${(Number(n) / 1e9).toFixed(1)} GB`;
      return `${r.user.emailAddress}: ${gb(q.usage)} used of ${q.limit ? gb(q.limit) : 'unlimited'} (Drive ${gb(q.usageInDrive)}, trash ${gb(q.usageInDriveTrash)}).`;
    }

    // ---- Docs
    case 'doc_create': {
      const d = await gapi('POST', DOCS, { body: { title: a.title ?? a.name ?? 'Untitled' } });
      if (a.text) await gapi('POST', `${DOCS}/${d.documentId}:batchUpdate`, { body: { requests: [{ insertText: { location: { index: 1 }, text: String(a.text) } }] } });
      if (a.folder) await gapi('PATCH', `${DRIVE}/files/${d.documentId}`, { query: { addParents: await folderId(a.folder), removeParents: 'root' }, body: {} });
      return `Made the Doc "${d.title}": https://docs.google.com/document/d/${d.documentId}/edit  id:${d.documentId}`;
    }
    case 'doc_append': {
      const d = await gapi('GET', `${DOCS}/${id}`);
      await gapi('POST', `${DOCS}/${id}:batchUpdate`, { body: { requests: [{ insertText: { location: { index: endOf(d) }, text: `\n${a.text ?? ''}` } }] } });
      return `Added ${String(a.text ?? '').length} characters to the end of "${d.title}".`;
    }
    case 'doc_replace': {
      const r = await gapi('POST', `${DOCS}/${id}:batchUpdate`, { body: { requests: [{ replaceAllText: { containsText: { text: a.find, matchCase: true }, replaceText: a.replace ?? '' } }] } });
      return `Replaced ${r.replies?.[0]?.replaceAllText?.occurrencesChanged ?? 0} place(s).`;
    }

    // ---- Sheets
    case 'sheet_create': {
      const s = await gapi('POST', SHEETS, { body: { properties: { title: a.title ?? a.name ?? 'Untitled' } } });
      if (a.values) await gapi('PUT', `${SHEETS}/${s.spreadsheetId}/values/A1`, { query: { valueInputOption: 'USER_ENTERED' }, body: { values: values(a.values) } });
      if (a.folder) await gapi('PATCH', `${DRIVE}/files/${s.spreadsheetId}`, { query: { addParents: await folderId(a.folder), removeParents: 'root' }, body: {} });
      return `Made the Sheet "${s.properties.title}": ${s.spreadsheetUrl}  id:${s.spreadsheetId}`;
    }
    case 'sheet_read': {
      if (!a.range) return clip(await sheetDump(id));
      const v = await gapi('GET', `${SHEETS}/${id}/values/${encodeURIComponent(a.range)}`);
      return v.values?.length ? clip(`${v.range}:\n${table(v.values)}`) : `${a.range} is empty.`;
    }
    case 'sheet_write': {
      const r = await gapi('PUT', `${SHEETS}/${id}/values/${encodeURIComponent(a.range ?? 'A1')}`, { query: { valueInputOption: 'USER_ENTERED' }, body: { values: values(a.values) } });
      return `Wrote ${r.updatedCells ?? 0} cells in ${r.updatedRange}.`;
    }
    case 'sheet_append': {
      const r = await gapi('POST', `${SHEETS}/${id}/values/${encodeURIComponent(a.range ?? 'A1')}:append`, { query: { valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS' }, body: { values: values(a.values) } });
      return `Added ${r.updates?.updatedRows ?? 0} row(s) at ${r.updates?.updatedRange}.`;
    }
    case 'sheet_add_tab': await gapi('POST', `${SHEETS}/${id}:batchUpdate`, { body: { requests: [{ addSheet: { properties: { title: a.title ?? a.name } } }] } }); return `Added the tab "${a.title ?? a.name}".`;

    // ---- Slides
    case 'slides_create': {
      const p = await gapi('POST', SLIDES, { body: { title: a.title ?? a.name ?? 'Untitled' } });
      return `Made the presentation "${p.title}": https://docs.google.com/presentation/d/${p.presentationId}/edit  id:${p.presentationId}`;
    }
    case 'slides_add': {
      const sid = `s${randomBytes(6).toString('hex')}`, tid = `${sid}t`, bid = `${sid}b`;
      await gapi('POST', `${SLIDES}/${id}:batchUpdate`, { body: { requests: [
        { createSlide: { objectId: sid, slideLayoutReference: { predefinedLayout: 'TITLE_AND_BODY' }, placeholderIdMappings: [{ layoutPlaceholder: { type: 'TITLE' }, objectId: tid }, { layoutPlaceholder: { type: 'BODY' }, objectId: bid }] } },
        ...(a.title ? [{ insertText: { objectId: tid, text: a.title } }] : []), ...(a.text ? [{ insertText: { objectId: bid, text: a.text } }] : []),
      ] } });
      return `Added a slide${a.title ? ` "${a.title}"` : ''} (id:${sid}).`;
    }
    case 'slides_replace': {
      const r = await gapi('POST', `${SLIDES}/${id}:batchUpdate`, { body: { requests: [{ replaceAllText: { containsText: { text: a.find, matchCase: true }, replaceText: a.replace ?? '' } }] } });
      return `Replaced ${r.replies?.[0]?.replaceAllText?.occurrencesChanged ?? 0} place(s).`;
    }

    // ---- Contacts
    case 'contacts': {
      const r = await gapi('GET', `${PEOPLE}/people/me/connections`, { query: { personFields: PF, pageSize: max, sortOrder: 'LAST_MODIFIED_DESCENDING' } });
      return `${r.totalPeople ?? r.connections?.length ?? 0} contacts${r.connections?.length < (r.totalPeople ?? 0) ? `, newest ${r.connections.length}` : ''}:\n${(r.connections ?? []).map(personLine).join('\n')}`;
    }
    case 'contacts_search': {
      // Google's search needs a warm-up call with an empty query first (its own docs), then answers from its cache.
      await gapi('GET', `${PEOPLE}/people:searchContacts`, { query: { query: '', readMask: 'names' } }).catch(() => {});
      await gapi('GET', `${PEOPLE}/otherContacts:search`, { query: { query: '', readMask: 'names' } }).catch(() => {});
      const [mine, other] = await Promise.all([
        gapi('GET', `${PEOPLE}/people:searchContacts`, { query: { query: a.query, readMask: PF, pageSize: Math.min(max, 30) } }),
        gapi('GET', `${PEOPLE}/otherContacts:search`, { query: { query: a.query, readMask: 'names,emailAddresses,phoneNumbers', pageSize: Math.min(max, 30) } }).catch(() => ({})),
      ]);
      const m = (mine.results ?? []).map((x) => personLine(x.person)), o = (other.results ?? []).map((x) => personLine(x.person));
      return m.length || o.length ? `${m.length ? `Contacts:\n${m.join('\n')}` : ''}${o.length ? `${m.length ? '\n' : ''}Other contacts (people they have emailed):\n${o.join('\n')}` : ''}` : `No one matching "${a.query}".`;
    }
    case 'contact': {
      const p = await gapi('GET', `${PEOPLE}/${personId(id)}`, { query: { personFields: PF } });
      return [personLine(p), p.addresses?.map((x) => `Address: ${x.formattedValue}`).join('\n'), p.birthdays?.[0]?.date && `Birthday: ${Object.values(p.birthdays[0].date).join('/')}`, p.biographies?.[0]?.value && `Notes: ${p.biographies[0].value}`, p.urls?.map((u) => u.value).join(' ')].filter(Boolean).join('\n');
    }
    case 'contact_create': return `Added: ${personLine(await gapi('POST', `${PEOPLE}/people:createContact`, { query: { personFields: PF }, body: personBody(a) }))}`;
    case 'contact_update': {
      const cur = await gapi('GET', `${PEOPLE}/${personId(id)}`, { query: { personFields: PF } });
      const b = personBody(a);
      const fields = Object.keys(b);
      if (!fields.length) return 'Error: nothing to change.';
      return `Changed: ${personLine(await gapi('PATCH', `${PEOPLE}/${personId(id)}:updateContact`, { query: { updatePersonFields: fields.join(','), personFields: PF }, body: { ...b, etag: cur.etag } }))}`;
    }
    case 'contact_delete': await gapi('DELETE', `${PEOPLE}/${personId(id)}:deleteContact`); return `Deleted the contact ${id}.`;

    // ---- Tasks
    case 'tasklists': return (await gapi('GET', `${TASKS}/users/@me/lists`)).items.map((l) => `• ${l.title}  id:${l.id}`).join('\n');
    case 'tasklist_create': { const l = await gapi('POST', `${TASKS}/users/@me/lists`, { body: { title: a.title ?? a.name } }); return `Made the list "${l.title}" id:${l.id}`; }
    case 'tasks': {
      const r = await gapi('GET', `${TASKS}/lists/${encodeURIComponent(a.list || '@default')}/tasks`, { query: { showCompleted: !!a.done, showHidden: !!a.done, maxResults: max } });
      return (r.items ?? []).map((t) => `• ${t.status === 'completed' ? '[done] ' : ''}${t.title}${t.due ? ` (due ${t.due.slice(0, 10)})` : ''}${t.notes ? ` — ${t.notes.slice(0, 200)}` : ''}  id:${t.id}`).join('\n') || 'No tasks.';
    }
    case 'task_add': {
      const t = await gapi('POST', `${TASKS}/lists/${encodeURIComponent(a.list || '@default')}/tasks`, { body: { title: a.title ?? a.text, notes: a.notes, due: a.due ? `${String(a.due).slice(0, 10)}T00:00:00.000Z` : undefined } });
      return `Added the task "${t.title}"${t.due ? ` due ${t.due.slice(0, 10)}` : ''} id:${t.id}`;
    }
    case 'task_update': case 'task_done': {
      const body = a.action === 'task_done' ? { status: 'completed' } : { ...(a.title && { title: a.title }), ...(a.notes && { notes: a.notes }), ...(a.due && { due: `${String(a.due).slice(0, 10)}T00:00:00.000Z` }), ...(a.done === false && { status: 'needsAction', completed: null }) };
      const t = await gapi('PATCH', `${TASKS}/lists/${encodeURIComponent(a.list || '@default')}/tasks/${id}`, { body });
      return `${a.action === 'task_done' ? 'Done' : 'Changed'}: "${t.title}"`;
    }
    case 'task_delete': await gapi('DELETE', `${TASKS}/lists/${encodeURIComponent(a.list || '@default')}/tasks/${id}`); return `Deleted the task ${id}.`;

    // ---- YouTube
    case 'yt_search': { const r = await gapi('GET', `${YT}/search`, { query: { part: 'snippet', q: a.query, maxResults: Math.min(max, 50), type: a.type || 'video' } }); return r.items.map(ytLine).join('\n') || 'Nothing found.'; }
    case 'yt_video': {
      const v = (await gapi('GET', `${YT}/videos`, { query: { part: 'snippet,statistics,contentDetails', id: a.video || id } })).items?.[0];
      if (!v) return 'No such video.';
      return `${ytLine(v)}\nPublished ${day(v.snippet.publishedAt)}, length ${v.contentDetails.duration.replace(/^PT/, '').toLowerCase()}, ${Number(v.statistics.likeCount ?? 0).toLocaleString()} likes, ${Number(v.statistics.commentCount ?? 0).toLocaleString()} comments\n${clip(v.snippet.description ?? '', 3000)}`;
    }
    case 'yt_my_channel': {
      const c = (await gapi('GET', `${YT}/channels`, { query: { part: 'snippet,statistics', mine: true } })).items?.[0];
      return c ? `${c.snippet.title}: ${Number(c.statistics.subscriberCount ?? 0).toLocaleString()} subscribers, ${c.statistics.videoCount} videos, ${Number(c.statistics.viewCount).toLocaleString()} views  id:${c.id}  https://youtube.com/channel/${c.id}` : 'This Google account has no YouTube channel.';
    }
    case 'yt_playlists': { const r = await gapi('GET', `${YT}/playlists`, { query: { part: 'snippet,contentDetails,status', mine: true, maxResults: 50 } }); return r.items.map((p) => `• ${p.snippet.title} (${p.contentDetails.itemCount} videos, ${p.status.privacyStatus})  id:${p.id}`).join('\n') || 'No playlists.'; }
    case 'yt_playlist_items': { const r = await gapi('GET', `${YT}/playlistItems`, { query: { part: 'snippet,contentDetails', playlistId: a.playlist || id, maxResults: Math.min(max, 50) } }); return r.items.map((x) => `${ytLine(x)}  item id:${x.id}`).join('\n') || 'Empty playlist.'; }
    case 'yt_subscriptions': { const r = await gapi('GET', `${YT}/subscriptions`, { query: { part: 'snippet', mine: true, maxResults: Math.min(max, 50), order: 'alphabetical' } }); return `${r.pageInfo?.totalResults ?? r.items.length} subscriptions:\n${r.items.map((s) => `• ${s.snippet.title}  channel id:${s.snippet.resourceId.channelId}`).join('\n')}`; }
    case 'yt_liked': { const r = await gapi('GET', `${YT}/videos`, { query: { part: 'snippet,statistics', myRating: 'like', maxResults: Math.min(max, 50) } }); return r.items.map(ytLine).join('\n') || 'No liked videos.'; }
    case 'yt_playlist_create': { const p = await gapi('POST', `${YT}/playlists`, { query: { part: 'snippet,status' }, body: { snippet: { title: a.title ?? a.name, description: a.description ?? '' }, status: { privacyStatus: a.privacy || 'private' } } }); return `Made the playlist "${p.snippet.title}" (${p.status.privacyStatus}) id:${p.id}`; }
    case 'yt_playlist_add': { const x = await gapi('POST', `${YT}/playlistItems`, { query: { part: 'snippet' }, body: { snippet: { playlistId: a.playlist, resourceId: { kind: 'youtube#video', videoId: a.video || id } } } }); return `Added "${x.snippet.title}" to the playlist.`; }
    case 'yt_playlist_remove': await gapi('DELETE', `${YT}/playlistItems`, { query: { id } }); return 'Taken off the playlist.';
    case 'yt_rate': await gapi('POST', `${YT}/videos/rate`, { query: { id: a.video || id, rating: a.rating || 'like' } }); return `Rated it ${a.rating || 'like'}.`;
    case 'yt_subscribe': { const s = await gapi('POST', `${YT}/subscriptions`, { query: { part: 'snippet' }, body: { snippet: { resourceId: { kind: 'youtube#channel', channelId: a.channel || id } } } }); return `Subscribed to ${s.snippet.title}.`; }
    case 'yt_comment': { await gapi('POST', `${YT}/commentThreads`, { query: { part: 'snippet' }, body: { snippet: { videoId: a.video || id, topLevelComment: { snippet: { textOriginal: a.text } } } } }); return 'Comment posted.'; }

    // ---- Forms
    case 'form_responses': {
      const f = await gapi('GET', `${FORMS}/${id}`);
      const titles = Object.fromEntries((f.items ?? []).map((it) => [it.questionItem?.question?.questionId, it.title]));
      const r = await gapi('GET', `${FORMS}/${id}/responses`);
      const rs = r.responses ?? [];
      return rs.length ? clip(`${rs.length} response(s) to "${f.info?.title}":\n${rs.map((x, i) => `\n#${i + 1} ${day(x.lastSubmittedTime)}${x.respondentEmail ? ` ${x.respondentEmail}` : ''}\n${Object.entries(x.answers ?? {}).map(([q, ans]) => `  ${titles[q] ?? q}: ${(ans.textAnswers?.answers ?? []).map((t) => t.value).join(', ')}`).join('\n')}`).join('\n')}`) : 'No responses yet.';
    }
    case 'form_create': {
      const f = await gapi('POST', FORMS, { body: { info: { title: a.title ?? a.name ?? 'Untitled form', documentTitle: a.title ?? a.name } } });
      if (a.description) await gapi('POST', `${FORMS}/${f.formId}:batchUpdate`, { body: { requests: [{ updateFormInfo: { info: { description: a.description }, updateMask: 'description' } }] } });
      return `Made the form: ${f.responderUri}  edit: https://docs.google.com/forms/d/${f.formId}/edit  id:${f.formId}`;
    }
    case 'form_add_question': {
      const k = String(a.kind ?? 'text');
      const question = { required: !!a.required, ...(k === 'paragraph' ? { textQuestion: { paragraph: true } } : k === 'choice' || k === 'checkbox' ? { choiceQuestion: { type: k === 'choice' ? 'RADIO' : 'CHECKBOX', options: (a.options ?? []).map((value) => ({ value })) } } : k === 'scale' ? { scaleQuestion: { low: 1, high: 5 } } : { textQuestion: {} }) };
      const cur = await gapi('GET', `${FORMS}/${id}`);
      await gapi('POST', `${FORMS}/${id}:batchUpdate`, { body: { requests: [{ createItem: { item: { title: a.title, questionItem: { question } }, location: { index: cur.items?.length ?? 0 } } }] } });
      return `Added the question "${a.title}".`;
    }

    // ---- Photos (Google's picker: the owner picks, the assistant gets those)
    case 'photos_pick': {
      const s = await gapi('POST', `${PICKER}/sessions`, { body: {} });
      return `${OWNER} opens this link and picks the photos (then taps Done): ${s.pickerUri}\nThen photos_fetch with session ${s.id} saves them to their PC.`;
    }
    case 'photos_fetch': {
      const sid = a.session || id;
      const s = await gapi('GET', `${PICKER}/sessions/${sid}`);
      if (!s.mediaItemsSet) return 'They haven\'t finished picking yet (the picker link from photos_pick, then Done).';
      const dir = a.folder ? local(a.folder) : path.join(DL, 'photos'); mkdirSync(dir, { recursive: true });
      const saved = []; let token;
      do {
        const r = await gapi('GET', `${PICKER}/mediaItems`, { query: { sessionId: sid, pageSize: 100, pageToken: token } });
        for (const m of r.mediaItems ?? []) {
          const f = m.mediaFile; const isVideo = m.type === 'VIDEO';
          const buf = await gapi('GET', `${f.baseUrl}=${isVideo ? 'dv' : 'd'}`, { raw: true });
          const out = path.join(dir, safeName(f.filename ?? `${m.id}${isVideo ? '.mp4' : '.jpg'}`)); writeFileSync(out, buf); saved.push(out);
        }
        token = r.nextPageToken;
      } while (token);
      await gapi('DELETE', `${PICKER}/sessions/${sid}`).catch(() => {});
      return `Saved ${saved.length} to ${dir}:\n${saved.map((p) => path.basename(p)).join('\n')}`;
    }

    // ---- Blogger
    case 'blogs': { const r = await gapi('GET', `${BLOGGER}/users/self/blogs`); return (r.items ?? []).map((b) => `• ${b.name} ${b.url} (${b.posts?.totalItems ?? 0} posts)  id:${b.id}`).join('\n') || 'No Blogger blogs on this account.'; }
    case 'blog_posts': { const r = await gapi('GET', `${BLOGGER}/blogs/${a.blog || id}/posts`, { query: { maxResults: max, fetchBodies: false, status: ['live', 'draft', 'scheduled'] } }); return (r.items ?? []).map((p) => `• ${p.title} (${p.status ?? 'live'}, ${day(p.published ?? p.updated)}) ${p.url ?? ''}  id:${p.id}`).join('\n') || 'No posts.'; }
    case 'blog_post': { const p = await gapi('POST', `${BLOGGER}/blogs/${a.blog}/posts`, { query: { isDraft: !!a.draft }, body: { title: a.title, content: a.text ?? '' } }); return `${a.draft ? 'Draft kept' : 'Posted'}: ${p.title} ${p.url ?? ''}`; }

    // ---- Cloud
    case 'cloud_projects': { const r = await gapi('GET', 'https://cloudresourcemanager.googleapis.com/v1/projects'); return (r.projects ?? []).map((p) => `• ${p.name} (${p.lifecycleState})  id:${p.projectId}  number:${p.projectNumber}`).join('\n') || 'No Cloud projects.'; }

    // ---- Anything else Google has an API for
    case 'request': {
      let u; try { u = new URL(String(a.url ?? '')); } catch { return 'Error: request needs a full url.'; }
      if (u.protocol !== 'https:' || !/(^|\.)(googleapis\.com|google\.com|youtube\.com)$/.test(u.hostname)) return 'Error: request is only for Google\'s APIs (https://…googleapis.com).';
      const r = await gapi(String(a.method ?? 'GET').toUpperCase(), u.href, { query: a.params, body: a.body });
      return clip(Buffer.isBuffer(r) ? `(${r.length} bytes)` : JSON.stringify(r, null, 1));
    }
    default: return `Error: action is one of ${ALL.join(', ')}.`;
  }
}

/** Who a gated call reaches, for the gate's question and pattern (reflex.js). */
export function googleWho(a = {}) { return list(a.attendees ?? a.email).map((s) => s.toLowerCase()).sort().join(',') || (a.anyone ? 'anyone with the link' : ''); }
export const _test = { dt, instant, eventBody, docText, values, fileId };
