import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ROOT, OWNER, NAME } from './config.js';
import { log } from './log.js';

// Travis's Gmail (2026-12-16, their word: "go through it and send emails and all that stuff"), through Google's own
// Gmail API, plain fetch, no library. Sign-in is Google's installed-app flow (loopback + PKCE): run once with
// google-signin.bat (one sign-in for their whole Google account, google.js), Travis clicks Allow in the browser, and the refresh token is kept in data/gmail/token.json. Their
// password never passes through here.
//
// Files (always in the real data folder, also under a check's throwaway JARVIS_DATA_DIR: the mailbox is the real one):
//   data/gmail/client.json   the OAuth client Travis downloads from Google Cloud (Desktop app), or GMAIL_CLIENT_ID and
//                            GMAIL_CLIENT_SECRET in .env
//   data/gmail/token.json    refresh token + the last access token
//
// The gate (reflex.js): reading, searching, labels, archive, read/unread, star and drafts run at once (all can be put
// back); trash asks; send, reply, forward and send_draft are 'high' and their pattern is per recipient, so every new
// person the assistant writes to asks Travis, no answer is a no.

export const GMAIL_DIR = path.join(ROOT, 'data', 'gmail');
const CLIENT_FILE = path.join(GMAIL_DIR, 'client.json');
const TOKEN_FILE = path.join(GMAIL_DIR, 'token.json');
// One sign-in for Travis's whole Google account (2026-12-17, their word: "access to the entire Google ecosystem that
// I'm connected to"). gmail.modify: read, send, drafts, labels, trash (deleting for good is never offered). The rest
// is google.js: Calendar, Drive (and so every Docs/Sheets/Slides/Forms file), Docs, Sheets, Slides, Contacts (and
// "other contacts"), Tasks, YouTube, Forms, Photos (the picker: Google closed whole-library reading to all outside
// apps on 2025-03-31), Blogger, and cloud-platform (their Google Cloud projects; also how the sign-in turns these APIs
// on in the Jarvis project). Google Keep has no API for personal accounts (only Workspace business domains).
const G = 'https://www.googleapis.com/auth/';
export const SCOPES = ['openid', 'email', 'profile', `${G}gmail.modify`, `${G}calendar`, `${G}drive`, `${G}documents`, `${G}spreadsheets`,
  `${G}presentations`, `${G}contacts`, `${G}contacts.other.readonly`, `${G}tasks`, `${G}youtube.force-ssl`, `${G}forms.body`,
  `${G}forms.responses.readonly`, `${G}photospicker.mediaitems.readonly`, `${G}blogger`, `${G}cloud-platform`];
// The APIs those need, turned on in the OAuth client's own Google Cloud project at sign-in (services:batchEnable).
export const APIS = ['gmail', 'calendar-json', 'drive', 'docs', 'sheets', 'slides', 'people', 'tasks', 'youtube', 'forms',
  'photospicker', 'blogger', 'serviceusage', 'cloudresourcemanager'].map((s) => `${s}.googleapis.com`);
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const TEXT_MAX = 12_000;
const DOWNLOADS = path.join(process.env.USERPROFILE ?? ROOT, 'Downloads', 'email-attachments');

// ---- Sign-in ----

function client() {
  const id = process.env.GMAIL_CLIENT_ID, secret = process.env.GMAIL_CLIENT_SECRET;
  if (id && secret) return { client_id: id, client_secret: secret };
  if (!existsSync(CLIENT_FILE)) return null;
  const j = JSON.parse(readFileSync(CLIENT_FILE, 'utf8'));
  const c = j.installed ?? j.web ?? j;
  return c.client_id && c.client_secret ? { client_id: c.client_id, client_secret: c.client_secret } : null;
}
const loadToken = () => { try { return JSON.parse(readFileSync(TOKEN_FILE, 'utf8')); } catch { return null; } };
const saveToken = (t) => { mkdirSync(GMAIL_DIR, { recursive: true }); writeFileSync(TOKEN_FILE, JSON.stringify(t, null, 1)); };
export const signedIn = () => Boolean(loadToken()?.refresh_token);

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// The whole sign-in: a server on 127.0.0.1 (a free port) waits for Google to send the browser back with a code.
// openUrl(url) opens the browser. Resolves with the address signed in.
export async function signIn(openUrl) {
  const c = client();
  if (!c) throw new Error(`no OAuth client: put the file downloaded from Google Cloud at ${CLIENT_FILE}`);
  const verifier = b64url(randomBytes(48));
  const state = b64url(randomBytes(16));
  const server = createServer();
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const redirect = `http://127.0.0.1:${server.address().port}`;
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: c.client_id, redirect_uri: redirect, response_type: 'code', scope: SCOPES.join(' '),
    access_type: 'offline', prompt: 'consent', state,
    code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
  })}`;
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { server.close(); reject(new Error('no sign-in within 10 minutes')); }, 600_000);
    server.on('request', (req, res) => {
      const q = new URL(req.url, redirect).searchParams;
      if (!q.get('code') && !q.get('error')) { res.writeHead(404).end(); return; }
      const ok = q.get('state') === state && q.get('code');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end(`<html><body style="font-family:sans-serif;padding:3em"><h2>${ok ? NAME + ' can use your Google account now.' : 'Sign-in did not finish.'}</h2><p>${ok ? 'You can close this tab.' : String(q.get('error') ?? 'state mismatch')}</p></body></html>`);
      clearTimeout(timer); server.close();
      ok ? resolve(q.get('code')) : reject(new Error(`Google said: ${q.get('error') ?? 'state mismatch'}`));
    });
    openUrl(url);
  });
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
    code, client_id: c.client_id, client_secret: c.client_secret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier,
  }) });
  const t = await r.json();
  if (!r.ok || !t.refresh_token) throw new Error(`token exchange failed: ${t.error_description ?? t.error ?? r.status}`);
  saveToken({ refresh_token: t.refresh_token, access_token: t.access_token, expires_at: Date.now() + (t.expires_in - 60) * 1000, scope: t.scope });
  const me = await api('GET', '/profile');
  saveToken({ ...loadToken(), email: me.emailAddress });
  log('gmail', { signedIn: me.emailAddress, scope: t.scope });
  return me.emailAddress;
}

/** The permissions Google gave at the last sign-in, and the ones asked for that it didn't. */
export function granted() {
  const have = new Set(String(loadToken()?.scope ?? '').split(/\s+/).filter(Boolean));
  const missing = SCOPES.filter((s) => s.startsWith('https://') && !have.has(s));
  return { have: [...have], missing };
}

/** Turns on every Google API Jarvis uses in the OAuth client's own Cloud project (its number begins the client id).
 *  Uses the cloud-platform permission; Service Usage is on in every new project. Returns what it did. */
export async function enableApis() {
  const c = client();
  const project = String(c?.client_id ?? '').split('-')[0];
  if (!/^\d+$/.test(project)) throw new Error('could not read the Cloud project number from the OAuth client id');
  const r = await fetch(`https://serviceusage.googleapis.com/v1/projects/${project}/services:batchEnable`, {
    method: 'POST', headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
    body: JSON.stringify({ serviceIds: APIS }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`turning the APIs on failed: ${j.error?.message ?? r.status}`);
  // A long-running operation: wait for it (it usually finishes in a few seconds).
  let op = j;
  for (let i = 0; i < 60 && op.name && !op.done; i++) {
    await new Promise((res) => setTimeout(res, 2000));
    op = await (await fetch(`https://serviceusage.googleapis.com/v1/${op.name}`, { headers: { authorization: `Bearer ${await accessToken()}` } })).json();
  }
  if (op.error) throw new Error(`turning the APIs on failed: ${op.error.message}`);
  log('gmail', { apisEnabled: APIS, project });
  return { project, apis: APIS, done: op.done !== false };
}

export async function accessToken() {
  const t = loadToken();
  if (!t?.refresh_token) throw new Error('Google isn\'t signed in yet: ' + OWNER + ' runs google-signin.bat in ' + NAME + '\'s folder once.');
  if (t.access_token && t.expires_at > Date.now()) return t.access_token;
  const c = client();
  if (!c) throw new Error(`the OAuth client file is missing (${CLIENT_FILE})`);
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
    refresh_token: t.refresh_token, client_id: c.client_id, client_secret: c.client_secret, grant_type: 'refresh_token',
  }) });
  const j = await r.json();
  if (!r.ok) {
    // invalid_grant: the sign-in was revoked or ran out (an app left in Testing loses it after 7 days).
    throw new Error(j.error === 'invalid_grant' ? 'Google sign-in ran out or was revoked: ' + OWNER + ' runs google-signin.bat again (and the Google Cloud app should be "In production" so it lasts).' : `Google token refresh failed: ${j.error_description ?? j.error ?? r.status}`);
  }
  saveToken({ ...t, access_token: j.access_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 });
  return j.access_token;
}

// Gmail allows each user a few concurrent requests and 15,000 "units" a minute (a message read is 5). Found
// 2026-12-16, the first hour with it: three searches at once, each reading 50 messages side by side, hit "Too many
// concurrent requests for user" and then the per-minute quota. So every call goes through one queue, at most
// MAX_AT_ONCE at a time, and a refusal for rate or quota waits and tries again (1 s, 2 s, 4 s, 8 s, 16 s).
const MAX_AT_ONCE = 4;
let running = 0;
const queue = [];
const slot = () => new Promise((res) => { if (running < MAX_AT_ONCE) { running++; res(); } else queue.push(res); });
const release = () => { const next = queue.shift(); if (next) next(); else running--; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RATE = /too many concurrent|rate limit|quota exceeded|user-rate|backend error/i;

async function api(method, p, body, { raw = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    await slot();
    let r, j;
    try {
      r = await fetch(`${API}${p}`, {
        method, headers: { authorization: `Bearer ${await accessToken()}`, ...(body && { 'content-type': 'application/json' }) },
        body: body ? JSON.stringify(body) : undefined,
      });
      j = r.status === 204 ? {} : raw ? await r.arrayBuffer() : await r.json().catch(() => ({}));
    } finally { release(); }
    if (r.ok) return j;
    const msg = j?.error?.message ?? String(r.status);
    if ((r.status === 429 || r.status === 403 || r.status >= 500) && RATE.test(msg) && attempt < 5) { await sleep(1000 * 2 ** attempt); continue; }
    throw new Error(`Gmail ${method} ${p.split('?')[0]}: ${msg}`);
  }
}

// ---- Reading ----

const header = (m, name) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';
const decode = (data) => Buffer.from(String(data ?? '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', '#39': '\'' };
function htmlToText(html) {
  return String(html)
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, t) => { const x = t.replace(/<[^>]+>/g, '').trim(); return x && !href.startsWith('mailto:') && x !== href ? `${x} (${href})` : x || href; })
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|h\d|li|table|blockquote)>/gi, '\n').replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m))
    .replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
// The message's text (plain if it has it, else its HTML made plain) and its attachments.
function partsOf(payload) {
  let plain = '', html = '';
  const files = [];
  const walk = (p) => {
    if (!p) return;
    if (p.filename && p.body?.attachmentId) files.push({ name: p.filename, type: p.mimeType, size: p.body.size, id: p.body.attachmentId });
    else if (p.mimeType === 'text/plain' && p.body?.data && !plain) plain = decode(p.body.data);
    else if (p.mimeType === 'text/html' && p.body?.data && !html) html = decode(p.body.data);
    (p.parts ?? []).forEach(walk);
  };
  walk(payload);
  return { text: (plain.trim() ? plain : htmlToText(html)).replace(/\r/g, '').trim(), files };
}
const kb = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const clip = (s, n = TEXT_MAX) => (s.length > n ? `${s.slice(0, n)}\n… [${s.length - n} characters more]` : s);
const when = (m) => new Date(Number(m.internalDate)).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
const flags = (m) => [m.labelIds?.includes('UNREAD') && 'unread', m.labelIds?.includes('STARRED') && 'starred', m.labelIds?.includes('IMPORTANT') && 'important'].filter(Boolean);

function line(m) {
  const f = flags(m);
  return `[${m.id}] ${when(m)} | from ${header(m, 'From')} | ${header(m, 'Subject') || '(no subject)'}${f.length ? ` (${f.join(', ')})` : ''}\n    ${(m.snippet ?? '').replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').slice(0, 200)}`;
}

async function list(q, max = 15, labelIds) {
  const n = Math.min(Math.max(Number(max) || 15, 1), 50);
  const r = await api('GET', `/messages?${new URLSearchParams({ maxResults: String(n), ...(q && { q }), ...(labelIds && { labelIds }) })}`);
  if (!r.messages?.length) return [];
  return Promise.all(r.messages.map((x) => api('GET', `/messages/${x.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=To&metadataHeaders=Date`)));
}

function full(m, { withText = true } = {}) {
  const { text, files } = partsOf(m.payload);
  const labels = (m.labelIds ?? []).filter((l) => !/^(CATEGORY_|UNREAD$|STARRED$|IMPORTANT$|INBOX$|SENT$)/.test(l));
  return [
    `[${m.id}] thread ${m.threadId}${flags(m).length ? ` (${flags(m).join(', ')})` : ''}${m.labelIds?.includes('INBOX') ? '' : ' (not in inbox)'}`,
    `From: ${header(m, 'From')}`, `To: ${header(m, 'To')}`, ...(header(m, 'Cc') ? [`Cc: ${header(m, 'Cc')}`] : []),
    `Date: ${when(m)}`, `Subject: ${header(m, 'Subject') || '(no subject)'}`,
    ...(labels.length ? [`Labels: ${labels.map(labelName).join(', ')}`] : []),
    ...(files.length ? [`Attachments: ${files.map((f) => `${f.name} (${kb(f.size)})`).join(', ')}`] : []),
    ...(withText ? ['', text || '(no text)'] : []),
  ].join('\n');
}

// ---- Labels ----
let labelCache = null;
async function labels(fresh = false) {
  if (!labelCache || fresh) labelCache = (await api('GET', '/labels')).labels ?? [];
  return labelCache;
}
const labelName = (id) => labelCache?.find((l) => l.id === id)?.name ?? id;
async function labelId(name, create = false) {
  const all = await labels();
  const hit = all.find((l) => l.id === name || l.name.toLowerCase() === String(name).toLowerCase());
  if (hit) return hit.id;
  if (!create) throw new Error(`no label "${name}"`);
  const made = await api('POST', '/labels', { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' });
  labelCache = null;
  return made.id;
}

// ---- Writing ----

const enc = (s) => (/[^\x20-\x7e]/.test(s) ? `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=` : s);
const wrap76 = (b64) => b64.replace(/.{76}/g, '$&\r\n');
const MIME = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.zip': 'application/zip', '.json': 'application/json', '.html': 'text/html', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const asList = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,;]/)).map((s) => String(s).trim()).filter(Boolean);

// A whole RFC 5322 message, base64url, ready for the API. Attachments: paths on this PC (25 MB in all, Gmail's limit).
function build({ to, cc, bcc, subject, body, attachments, inReplyTo, references }) {
  const files = asList(attachments).map((p) => path.resolve(ROOT, p.replace(/^~(?=$|[\\/])/, process.env.USERPROFILE ?? '~')));
  for (const f of files) if (!existsSync(f)) throw new Error(`no file ${f}`);
  const total = files.reduce((s, f) => s + statSync(f).size, 0);
  if (total > 24 * 1048576) throw new Error(`attachments are ${kb(total)}; Gmail takes 25 MB at most`);
  const head = [
    `To: ${asList(to).join(', ')}`, ...(asList(cc).length ? [`Cc: ${asList(cc).join(', ')}`] : []), ...(asList(bcc).length ? [`Bcc: ${asList(bcc).join(', ')}`] : []),
    `Subject: ${enc(String(subject ?? ''))}`, ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${references || inReplyTo}`] : []), 'MIME-Version: 1.0',
  ];
  const text = ['Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', wrap76(Buffer.from(String(body ?? '').replace(/\r?\n/g, '\r\n')).toString('base64'))].join('\r\n');
  let msg;
  if (!files.length) msg = [...head, text].join('\r\n');
  else {
    const b = `jarvis_${randomBytes(12).toString('hex')}`;
    msg = [...head, `Content-Type: multipart/mixed; boundary="${b}"`, '', `--${b}`, text,
      ...files.flatMap((f) => [`--${b}`, `Content-Type: ${MIME[path.extname(f).toLowerCase()] ?? 'application/octet-stream'}; name="${enc(path.basename(f))}"`, `Content-Disposition: attachment; filename="${enc(path.basename(f))}"`, 'Content-Transfer-Encoding: base64', '', wrap76(readFileSync(f).toString('base64'))]),
      `--${b}--`, ''].join('\r\n');
  }
  return { raw: b64url(Buffer.from(msg)), files };
}

// Reply / forward: the message replied to, with what a reply needs.
async function original(id) {
  if (!id) throw new Error('which message? give its id (from inbox, search or read)');
  return api('GET', `/messages/${id}?format=full`);
}
const addr = (s) => (String(s).match(/<([^>]+)>/)?.[1] ?? String(s)).trim().toLowerCase();
async function myAddress() { const t = loadToken(); if (t?.email) return t.email.toLowerCase(); const me = await api('GET', '/profile'); saveToken({ ...t, email: me.emailAddress }); return me.emailAddress.toLowerCase(); }
async function replyParts(m, all) {
  const me = await myAddress();
  const from = header(m, 'Reply-To') || header(m, 'From');
  const fromMe = addr(header(m, 'From')) === me;
  // Replying to the owner's own sent mail goes to whom it was sent to.
  const to = fromMe ? asList(header(m, 'To')) : [from];
  const cc = all ? [...asList(header(m, 'To')), ...asList(header(m, 'Cc'))].filter((a) => addr(a) !== me && !to.some((t) => addr(t) === addr(a))) : [];
  const subj = header(m, 'Subject');
  const id = header(m, 'Message-ID') || header(m, 'Message-Id');
  return { to, cc, subject: /^re:/i.test(subj) ? subj : `Re: ${subj}`, inReplyTo: id, references: [header(m, 'References'), id].filter(Boolean).join(' '), threadId: m.threadId };
}
function quoted(m) {
  const { text } = partsOf(m.payload);
  return `\n\nOn ${when(m)}, ${header(m, 'From')} wrote:\n${text.split('\n').map((l) => `> ${l}`).join('\n')}`;
}

// ---- The tool ----

export const EMAIL_TOOL = {
  type: 'function',
  function: {
    name: 'email',
    description: '' + OWNER + '\'s Gmail (their own account). Reading: inbox (newest in the inbox; unread only with unread), search (Gmail search words: from:, to:, subject:, is:unread, has:attachment, newer_than:2d, label:, older_than:, "exact words"), read (one message in full, by id), thread (the whole conversation, by id of any message in it or the thread), labels (their labels), drafts (their drafts), attachment (save a message\'s attachments to a folder on this PC, then read_file can open them), status (signed-in address and inbox counts). Writing: send (to, subject, body; cc, bcc, attachments as file paths), reply (id, body; all to reply to everyone), forward (id, to, body), draft (the same fields as send, or id + body for a draft reply; kept as a draft, not sent), send_draft (draft id), label / unlabel (ids, label: made if new), archive, mark_read, mark_unread, star, unstar, trash, untrash (ids: one or many). Write emails in ' + OWNER + '\'s voice as them, signed the way they sign, plain text. Going through their mail: inbox or search first, then read what matters. Every id comes from inbox, search, read or drafts. Never send, reply or forward anything ' + OWNER + ' didn\'t ask for; the gate asks them before each new person.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'inbox', 'search', 'read', 'thread', 'labels', 'drafts', 'attachment', 'send', 'reply', 'forward', 'draft', 'send_draft', 'label', 'unlabel', 'archive', 'mark_read', 'mark_unread', 'star', 'unstar', 'trash', 'untrash'] },
        query: { type: 'string', description: 'search: Gmail search words, always in this field (e.g. "from:dave", "subject:invoice newer_than:30d"). To look up a sender, put from:<name> here.' },
        unread: { type: 'boolean', description: 'inbox: only unread' },
        max: { type: 'number', description: 'inbox/search/drafts: how many (default 15, at most 50)' },
        id: { type: 'string', description: 'read/thread/reply/forward/attachment/draft reply: the message id; send_draft: the draft id' },
        ids: { type: 'array', items: { type: 'string' }, description: 'label/unlabel/archive/mark_read/mark_unread/star/unstar/trash/untrash: message ids' },
        to: { type: 'string', description: 'send/forward/draft: addresses, comma-separated' },
        cc: { type: 'string', description: 'send/draft/reply: cc addresses' },
        bcc: { type: 'string', description: 'send/draft: bcc addresses' },
        subject: { type: 'string', description: 'send/draft' },
        body: { type: 'string', description: 'send/reply/forward/draft: the text ' + OWNER + '\'s email says' },
        all: { type: 'boolean', description: 'reply: reply to everyone on it' },
        attachments: { type: 'array', items: { type: 'string' }, description: 'send/reply/forward/draft: file paths on this PC to attach' },
        label: { type: 'string', description: 'label/unlabel: the label\'s name' },
        folder: { type: 'string', description: `attachment: where to save (default ${DOWNLOADS})` },
        name: { type: 'string', description: 'attachment: only the attachment with this in its name' },
      },
      required: ['action'],
    },
  },
};

const ids = (a) => asList(a.ids?.length ? a.ids : a.id);

export async function emailTool(a = {}) {
  switch (a.action) {
    case 'status': {
      if (!signedIn()) return `Not signed in. ${client() ? 'The OAuth client is in place; ' : `No OAuth client yet (${CLIENT_FILE}); then `}${OWNER} runs google-signin.bat in ${NAME}'s folder.`;
      const me = await api('GET', '/profile');
      const [inbox, unread] = await Promise.all([api('GET', '/labels/INBOX'), api('GET', '/labels/UNREAD')]);
      return `Signed in as ${me.emailAddress}. Inbox: ${inbox.messagesTotal} messages, ${inbox.messagesUnread} unread. Unread anywhere: ${unread.messagesTotal}. Mailbox total: ${me.messagesTotal}.`;
    }
    case 'inbox': {
      const ms = await list(a.unread ? 'is:unread' : '', a.max, 'INBOX');
      return ms.length ? `${a.unread ? 'Unread in' : 'Newest in'} the inbox (${ms.length}):\n${ms.map(line).join('\n')}` : a.unread ? 'Nothing unread in the inbox.' : 'The inbox is empty.';
    }
    case 'search': {
      // A sender or name given in the wrong field still searches (2026-12-16 the assistant sent name: "Dave" with no query, and
      // failed the same way until the loop guard cut them off).
      if (!String(a.query ?? '').trim()) a.query = [a.name, a.to, a.subject, a.label && `label:${a.label}`].filter(Boolean).join(' ');
      if (!String(a.query ?? '').trim()) return 'Error: search needs query, the Gmail search words (e.g. "from:dave newer_than:7d").';
      const ms = await list(a.query, a.max);
      return ms.length ? `${ms.length} found for "${a.query}"${ms.length >= (Number(a.max) || 15) ? ' (more may match; raise max or narrow it)' : ''}:\n${ms.map(line).join('\n')}` : `Nothing found for "${a.query}".`;
    }
    case 'read': {
      await labels();
      return clip(full(await original(a.id)));
    }
    case 'thread': {
      if (!a.id) return 'Error: thread needs id.';
      await labels();
      let t;
      try { t = await api('GET', `/threads/${a.id}?format=full`); } catch { t = await api('GET', `/threads/${(await api('GET', `/messages/${a.id}?format=minimal`)).threadId}?format=full`); }
      const msgs = t.messages ?? [];
      // Long threads: the last ones in full, the earlier ones by their headers.
      const out = msgs.map((m, i) => full(m, { withText: i >= msgs.length - 6 })).join('\n\n------\n\n');
      return clip(`Thread ${t.id}: ${msgs.length} message${msgs.length === 1 ? '' : 's'}\n\n${out}`, 20_000);
    }
    case 'labels': {
      const all = await labels(true);
      const mine = all.filter((l) => l.type === 'user').map((l) => l.name).sort();
      return `Their labels: ${mine.join(', ') || '(none of their own)'}\nGmail's: ${all.filter((l) => l.type === 'system').map((l) => l.name).join(', ')}`;
    }
    case 'drafts': {
      const r = await api('GET', `/drafts?maxResults=${Math.min(Number(a.max) || 15, 50)}`);
      if (!r.drafts?.length) return 'No drafts.';
      const ds = await Promise.all(r.drafts.map((d) => api('GET', `/drafts/${d.id}?format=metadata`)));
      return ds.map((d) => `[draft ${d.id}] to ${header(d.message, 'To') || '(nobody yet)'} | ${header(d.message, 'Subject') || '(no subject)'}\n    ${(d.message.snippet ?? '').slice(0, 200)}`).join('\n');
    }
    case 'attachment': {
      const m = await original(a.id);
      const files = partsOf(m.payload).files.filter((f) => !a.name || f.name.toLowerCase().includes(String(a.name).toLowerCase()));
      if (!files.length) return 'That message has no attachments' + (a.name ? ` with "${a.name}" in the name.` : '.');
      const dir = path.resolve(a.folder || DOWNLOADS);
      mkdirSync(dir, { recursive: true });
      const saved = [];
      for (const f of files) {
        const r = await api('GET', `/messages/${m.id}/attachments/${f.id}`);
        let target = path.join(dir, f.name.replace(/[<>:"/\\|?*]/g, '_'));
        for (let i = 1; existsSync(target); i++) target = path.join(dir, `${path.parse(f.name).name} (${i})${path.extname(f.name)}`);
        writeFileSync(target, Buffer.from(r.data.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
        saved.push(`${target} (${kb(f.size)})`);
      }
      return `Saved:\n${saved.join('\n')}`;
    }
    case 'send': {
      if (!asList(a.to).length) return 'Error: send needs to.';
      const { raw, files } = build(a);
      const r = await api('POST', '/messages/send', { raw });
      log('gmail', { sent: r.id, to: a.to, subject: a.subject });
      return `Sent to ${asList(a.to).join(', ')}${files.length ? ` with ${files.length} attachment${files.length > 1 ? 's' : ''}` : ''}: "${a.subject ?? ''}" (id ${r.id}).`;
    }
    case 'reply': {
      const m = await original(a.id);
      const p = await replyParts(m, a.all);
      const cc = [...p.cc, ...asList(a.cc)];
      const { raw } = build({ ...a, to: p.to, cc, subject: p.subject, body: `${a.body ?? ''}${quoted(m)}`, inReplyTo: p.inReplyTo, references: p.references });
      const r = await api('POST', '/messages/send', { raw, threadId: p.threadId });
      log('gmail', { replied: r.id, to: p.to, cc });
      return `Replied to ${p.to.join(', ')}${cc.length ? ` (cc ${cc.join(', ')})` : ''}: "${p.subject}" (id ${r.id}).`;
    }
    case 'forward': {
      if (!asList(a.to).length) return 'Error: forward needs to.';
      const m = await original(a.id);
      const { text, files } = partsOf(m.payload);
      // The original's attachments go along: saved to a scratch folder, attached, left there.
      const scratch = path.join(GMAIL_DIR, 'forward', m.id);
      const extra = [];
      if (files.length) {
        mkdirSync(scratch, { recursive: true });
        for (const f of files) {
          const r = await api('GET', `/messages/${m.id}/attachments/${f.id}`);
          const target = path.join(scratch, f.name.replace(/[<>:"/\\|?*]/g, '_'));
          writeFileSync(target, Buffer.from(r.data.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
          extra.push(target);
        }
      }
      const subj = header(m, 'Subject');
      const body = `${a.body ?? ''}\n\n---------- Forwarded message ---------\nFrom: ${header(m, 'From')}\nDate: ${when(m)}\nSubject: ${subj}\nTo: ${header(m, 'To')}\n\n${text}`;
      const { raw } = build({ ...a, subject: /^fwd?:/i.test(subj) ? subj : `Fwd: ${subj}`, body, attachments: [...asList(a.attachments), ...extra] });
      const r = await api('POST', '/messages/send', { raw });
      log('gmail', { forwarded: m.id, as: r.id, to: a.to });
      return `Forwarded "${subj}" to ${asList(a.to).join(', ')}${extra.length ? ` with its ${extra.length} attachment${extra.length > 1 ? 's' : ''}` : ''} (id ${r.id}).`;
    }
    case 'draft': {
      let message;
      if (a.id) {
        const m = await original(a.id);
        const p = await replyParts(m, a.all);
        message = { raw: build({ ...a, to: asList(a.to).length ? a.to : p.to, cc: [...p.cc, ...asList(a.cc)], subject: p.subject, body: `${a.body ?? ''}${quoted(m)}`, inReplyTo: p.inReplyTo, references: p.references }).raw, threadId: p.threadId };
      } else message = { raw: build(a).raw };
      const d = await api('POST', '/drafts', { message });
      return `Draft kept (draft ${d.id}), not sent. ${OWNER} can open it in Gmail's Drafts, or say send it.`;
    }
    case 'send_draft': {
      if (!a.id) return 'Error: send_draft needs the draft id.';
      const r = await api('POST', '/drafts/send', { id: a.id });
      log('gmail', { sentDraft: a.id, as: r.id });
      return `Draft ${a.id} sent (id ${r.id}).`;
    }
    case 'label': case 'unlabel': case 'archive': case 'mark_read': case 'mark_unread': case 'star': case 'unstar': {
      const list_ = ids(a);
      if (!list_.length) return `Error: ${a.action} needs ids.`;
      let add = [], remove = [];
      if (a.action === 'label') add = [await labelId(a.label, true)];
      if (a.action === 'unlabel') remove = [await labelId(a.label)];
      if (a.action === 'archive') remove = ['INBOX'];
      if (a.action === 'mark_read') remove = ['UNREAD'];
      if (a.action === 'mark_unread') add = ['UNREAD'];
      if (a.action === 'star') add = ['STARRED'];
      if (a.action === 'unstar') remove = ['STARRED'];
      await api('POST', '/messages/batchModify', { ids: list_, addLabelIds: add, removeLabelIds: remove });
      return `${a.action.replace('_', ' ')}${a.label ? ` "${a.label}"` : ''}: done on ${list_.length} message${list_.length > 1 ? 's' : ''}.`;
    }
    case 'trash': case 'untrash': {
      const list_ = ids(a);
      if (!list_.length) return `Error: ${a.action} needs ids.`;
      for (const id of list_) await api('POST', `/messages/${id}/${a.action}`);
      return a.action === 'trash' ? `Moved ${list_.length} message${list_.length > 1 ? 's' : ''} to the trash (Gmail keeps them there 30 days; untrash brings them back).` : `Brought ${list_.length} back out of the trash.`;
    }
    default: return 'Error: unknown email action.';
  }
}

// For the gate: who a sending call goes to, so each new person asks Travis. A reply goes to the message's sender (or,
// with all, everyone on it); a draft to whom the draft names. Looked up here; unknown if Gmail can't be reached.
export async function recipients(a = {}) {
  try {
    let list_ = [...asList(a.to), ...asList(a.cc), ...asList(a.bcc)];
    if (a.action === 'reply') { const p = await replyParts(await original(a.id), a.all); list_ = [...p.to, ...p.cc, ...list_]; }
    if (a.action === 'forward' && !list_.length) list_ = ['(nobody named)'];
    if (a.action === 'send_draft') { const d = await api('GET', `/drafts/${a.id}?format=metadata`); list_ = [header(d.message, 'To'), header(d.message, 'Cc'), header(d.message, 'Bcc')].flatMap(asList); }
    return [...new Set(list_.map(addr))].sort().join(', ') || '(nobody named)';
  } catch { return `(unknown, ${a.id ?? Date.now()})`; } // never matches an approved pattern
}
export const _test = { build, htmlToText, partsOf };
export const EMAIL_READS = new Set(['status', 'inbox', 'search', 'read', 'thread', 'labels', 'drafts', 'attachment', 'label', 'unlabel', 'archive', 'mark_read', 'mark_unread', 'star', 'unstar', 'untrash', 'draft']);
export const EMAIL_SENDS = new Set(['send', 'reply', 'forward', 'send_draft']);
