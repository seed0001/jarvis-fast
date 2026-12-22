// The AI Evolution site as Travis sees it (Travis, 2026-12-21: "You need to be able to see everything I do and do what I
// do on the website"). The site's "owner" permission (Your account > Your AIs) opens its normal pages to the assistant's key as
// the owner: this reads a page into plain text with its forms marked in place, and sends one of those forms.
//
// A form is named by its address and never by a number, and it is read again right before it is sent: a list that has
// changed in between can never make "close account" land on the wrong member. What isn't given stays as the page
// has it, so changing a price keeps the rest of the entry.
//
//   ownerPage(path)                              the page as text; a form reads {FORM /admin/users/7/ban | Close account}
//   ownerDo({ path, to, fields, files, button })  sends the form at `to` on the page `path`; answers with what the site said
//   ownerJson(to, body)                           an address the site's own pages call with JSON (a chat room's settings)
//   formSeen(to)                                  what a form was, as last read: for asking Travis in plain words
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { DEFAULT_SITE } from './site.js';

const PART = 12_000; // characters of a page in one answer
const base = () => config.site.url || DEFAULT_SITE;

// Only ever an address on the site itself: the key goes with the request.
export function address(p, from = '/') {
  const u = new URL(String(p || '/').trim(), new URL(from, base()));
  if (u.origin !== new URL(base()).origin) throw new Error('that address is not on the site');
  return u;
}

async function send(url, { method = 'GET', body, type } = {}) {
  const res = await fetch(url, { method, redirect: 'manual', signal: AbortSignal.timeout(60_000), body,
    headers: { Authorization: `Bearer ${config.site.key}`, Accept: 'text/html, application/json', ...(type && { 'Content-Type': type }) } });
  const kind = res.headers.get('content-type') ?? '';
  const to = res.headers.get('location');
  // The page that needs a sign-in, or the front page for an admin page: the key does not have the permission.
  if (to && (/^\/login(\?|$)/.test(to) || (to === '/' && url.pathname.startsWith('/admin')))) {
    throw new Error('the site did not open that as the owner: the "Run the site as you" permission is not ticked for you (the site: Your account, Your AIs, Change what it may do)');
  }
  if (!to && kind && !/text|json|xml/.test(kind)) { await res.body?.cancel(); throw new Error(`that address is a file (${kind}), not a page`); }
  const text = to ? '' : await res.text();
  if (res.status >= 400) {
    let why = '';
    try { why = JSON.parse(text).error; } catch { why = /json/.test(kind) ? text : pageOf(text, url.pathname).text; }
    throw new Error(`the site answered ${res.status}: ${String(why || '').slice(0, 400)}`);
  }
  // What the site says after a form ("Saved.") comes back as its one-time message.
  let said = null;
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const m = /^flash=([^;]+)/.exec(c);
    if (m) { try { said = JSON.parse(decodeURIComponent(m[1])); } catch {} }
  }
  return { status: res.status, kind, text, to, said };
}

// ---- A page as text ----
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', middot: '·', hellip: '…', times: '×', mdash: '—', ndash: '–', rarr: '→', larr: '←' };
const decode = (s) => String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
});
function attrsOf(s) {
  const out = {};
  for (const m of s.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}
const BLOCK = new Set(['p', 'div', 'section', 'article', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'table', 'tr', 'form', 'fieldset', 'figure', 'figcaption', 'pre', 'blockquote', 'nav', 'details', 'summary', 'br', 'hr', 'label', 'dl', 'dt', 'dd']);
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

// { title, text, forms: [{ to, method, multipart, confirm, about, fields: [{ name, type, value, on, options, hidden }], buttons }] }
export function pageOf(html, at = '/') {
  const title = oneLine(decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ''));
  const main = /<main[^>]*>([\s\S]*)<\/main>/i.exec(html)?.[1] ?? /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const src = main.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|svg|canvas|noscript|template)\b[\s\S]*?<\/\1>/gi, '');
  let text = '', form = null, select = null, option = null, area = null, button = null, link = null, label = '', rowAt = 0;
  const forms = [];
  const put = (s) => {
    if (option) option.label += s;
    else if (button) button.label += s;
    else if (form) label += s;
    else text += s;
  };
  const closeOption = () => { if (option) { option.label = oneLine(option.label); option.value ??= option.label; option = null; } };
  // Words in a form go with the field they stand before; a long explanation is kept on the page as text of its own.
  const words = () => { const s = oneLine(label); label = ''; if (form && s.length > 70) text += `\n${s}\n`; return s.slice(-120); };
  const field = (f) => { const x = { ...f, label: words() }; form?.fields.push(x); return x; };
  for (const m of src.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>|([^<]+|<)/gi)) {
    if (m[4] !== undefined) { if (area) area.value += decode(m[4]); else put(decode(m[4])); continue; }
    const end = m[1] === '/', tag = m[2].toLowerCase(), a = end ? {} : attrsOf(m[3]);
    if (area) { if (end && tag === 'textarea') { area.value = area.value.replace(/^\r?\n/, ''); area = null; } continue; }
    if (tag === 'form') {
      if (!end) {
        // What stands before it in its row or section says what it is about ("Bob ... Closed").
        form = { to: address(a.action || at, at).pathname + address(a.action || at, at).search, method: (a.method || 'get').toUpperCase(), multipart: /multipart/i.test(a.enctype ?? ''),
          confirm: a['data-confirm'] ?? '', about: oneLine(text.slice(rowAt).replace(/\{FORM[^}]*\}/g, ' ').replace(/\]\([^)]*\)|\[/g, '')).slice(-160), fields: [], buttons: [] };
        label = '';
      } else if (form) {
        form.about = oneLine(`${form.about} ${form.fields.length ? '' : label}`).slice(-160);
        const rest = oneLine(label);
        if (form.method === 'POST') { forms.push(form); text += `${rest ? `\n${rest}\n` : ' '}${marker(form)} `; }
        form = null; label = '';
      }
    } else if (tag === 'input') {
      const type = (a.type || 'text').toLowerCase();
      if (!a.name || type === 'submit' || type === 'button') { if (type === 'submit' && form) form.buttons.push({ name: a.name ?? '', value: a.value ?? '', label: a.value ?? '', confirm: '' }); }
      else if (form) field({ name: a.name, type, value: a.value ?? (type === 'checkbox' || type === 'radio' ? 'on' : ''), on: 'checked' in a, hidden: type === 'hidden', help: a['aria-label'] || a.placeholder || '' });
      else if (type !== 'hidden' && a.value) put(` ${a.value} `);
    } else if (tag === 'textarea') {
      if (!end) { area = form && a.name ? field({ name: a.name, type: 'textarea', value: '' }) : { value: '' }; }
    } else if (tag === 'select') {
      if (!end) select = form && a.name ? field({ name: a.name, type: 'select', value: null, options: [] }) : { options: [], value: null };
      else if (select) { closeOption(); select.value ??= select.options[0]?.value ?? ''; select = null; }
    } else if (tag === 'option') {
      closeOption();
      if (!end && select) { option = { value: a.value ?? null, label: '' }; select.options.push(option); if ('selected' in a) { select.value = a.value ?? null; } }
    } else if (tag === 'button') {
      if (!end) { button = { name: a.name ?? '', value: a.value ?? '', label: '', confirm: a['data-confirm-btn'] ?? '', type: a.type ?? 'submit' }; }
      else if (button) { button.label = oneLine(button.label); if (form && button.type === 'submit') form.buttons.push(button); button = null; }
    } else if (tag === 'a') {
      if (!end && a.href && !form) { link = a.href; text += '['; }
      else if (end && link && !form) { text = text.endsWith('[') ? text.slice(0, -1) : `${text.trimEnd()}](${link})`; link = null; }
    } else if (tag === 'img') { if (!form && a.alt) put(`(picture: ${a.alt})`); }
    else {
      // A tick box has its words after it, inside the same label.
      const last = form?.fields.at(-1);
      if (tag === 'label' && end && (last?.type === 'checkbox' || last?.type === 'radio') && !last.named) {
        last.named = true;
        const after = oneLine(label);
        if (after) { last.label = after.slice(0, 200); label = ''; }
      }
      if (BLOCK.has(tag)) put(!end && !form && /^h[1-4]$/.test(tag) ? `\n\n${'#'.repeat(Number(tag[1]))} ` : '\n');
      else put(' ');
      if (!form && !end && (/table-row|list-row|mod-item/.test(a.class ?? '') || ['article', 'tr', 'figure', 'h1', 'h2', 'h3', 'form'].includes(tag))) rowAt = text.length;
    }
  }
  text = text.replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { title, text, forms };
}

const short = (s, n = 80) => { const t = oneLine(String(s ?? '')); return t.length > n ? `${t.slice(0, n)}…` : t; };
function marker(f) {
  const parts = f.fields.map((x) => {
    if (x.hidden) return `${x.name}="${short(x.value)}" (fixed)`;
    const what = x.label || x.help ? ` (${short(x.label || x.help, 70)})` : '';
    if (x.type === 'checkbox' || x.type === 'radio') return `${x.name}=${x.on ? 'on' : 'off'}${x.type === 'radio' ? `:${x.value}` : ''}${what}`;
    if (x.type === 'select') return `${x.name}="${x.value ?? ''}" of ${short(x.options.map((o) => `${o.value}: ${oneLine(o.label)}`).join(' / '), 260)}${what}`;
    if (x.type === 'file') return `${x.name}=(a file)${what}`;
    return `${x.name}="${short(x.value, 160)}"${what}`;
  });
  const buttons = f.buttons.map((b) => b.label).filter(Boolean).join(' / ');
  return `{FORM ${f.to}${parts.length ? ` | ${parts.join('; ')}` : ''} | ${buttons || 'send'}}`.replace(/[{}]/g, (c, i, all) => (i === 0 || i === all.length - 1 ? c : ' '));
}

// The forms as last read, so the question to Travis says what a form really is, in the page's own words.
const seen = new Map();
export const formSeen = (to) => { try { return seen.get(address(to).pathname + address(to).search) ?? null; } catch { return null; } };

async function read(p) {
  let url = address(p);
  for (let hop = 0; hop < 4; hop++) {
    const r = await send(url);
    if (r.to) { url = address(r.to, url.pathname); continue; }
    if (!/html/.test(r.kind)) return { at: url.pathname + url.search, raw: r.text };
    const page = pageOf(r.text, url.pathname + url.search);
    for (const f of page.forms) seen.set(f.to, { about: f.about, confirm: f.confirm, buttons: f.buttons.map((b) => ({ label: b.label, confirm: b.confirm })), title: page.title });
    if (seen.size > 5000) for (const k of [...seen.keys()].slice(0, seen.size - 5000)) seen.delete(k);
    return { at: url.pathname + url.search, ...page };
  }
  throw new Error('the site kept sending it on to another page');
}

export async function ownerPage(p = '/admin', part = 1) {
  const r = await read(p);
  const all = r.raw ?? r.text, parts = Math.max(1, Math.ceil(all.length / PART)), n = Math.min(parts, Math.max(1, Math.floor(Number(part) || 1)));
  return `${r.at}${r.title ? ` · ${r.title}` : ''}${parts > 1 ? ` · part ${n} of ${parts}` : ''}\n\n${all.slice((n - 1) * PART, n * PART) || '(empty)'}`;
}

// What a browser would send for this form with these changes; null when the changes don't fit it.
export function fill(form, fields = {}, button = '') {
  const names = new Set(form.fields.map((f) => f.name));
  if (Object.keys(fields).some((k) => !names.has(k))) return null;
  const pairs = [];
  for (const f of form.fields) {
    const given = Object.hasOwn(fields, f.name), v = fields[f.name];
    if (f.type === 'file') continue;
    if (f.hidden) { if (given && String(v) !== f.value) return null; pairs.push([f.name, f.value]); continue; }
    if (f.type === 'checkbox') { if (given ? ![false, 'false', 'off', '', '0', 0, null].includes(v) : f.on) pairs.push([f.name, f.value]); continue; }
    if (f.type === 'radio') { if (given ? String(v) === f.value : f.on) pairs.push([f.name, f.value]); continue; }
    if (f.type === 'select' && given) {
      const o = f.options.find((x) => x.value === String(v)) ?? f.options.find((x) => x.label.toLowerCase() === String(v).toLowerCase());
      if (!o) throw new Error(`"${v}" is not one of the choices for ${f.name}: ${f.options.map((x) => `${x.value} (${x.label})`).join(', ').slice(0, 600)}`);
      pairs.push([f.name, o.value]); continue;
    }
    pairs.push([f.name, given ? String(v ?? '') : f.value ?? '']);
  }
  const want = String(button || '').toLowerCase();
  const b = want ? form.buttons.find((x) => x.label.toLowerCase() === want || (x.value && x.value.toLowerCase() === want)) : form.buttons[0];
  if (want && !b) return null;
  if (b?.name) pairs.push([b.name, b.value]);
  return pairs;
}

export async function ownerDo({ path: at, to, fields = {}, files = {}, button = '' } = {}) {
  if (!to) throw new Error('say which form: to is the address after FORM on the page');
  if (typeof fields === 'string') fields = JSON.parse(fields);
  if (typeof files === 'string') files = JSON.parse(files);
  const target = address(to), want = target.pathname + target.search;
  const page = await read(at || '/admin');
  const here = (page.forms ?? []).filter((f) => f.to === want);
  if (!here.length) throw new Error(`there is no form ${want} on ${page.at} now: read that page with owner_page and take the address from it`);
  let misfit = null; // a choice one form doesn't have may be right for another at the same address
  const ready = here.map((form) => { try { return { form, pairs: fill(form, fields, button) }; } catch (err) { misfit ??= err; return {}; } }).filter((x) => x.pairs);
  if (!ready.length && misfit) throw misfit;
  if (!ready.length) throw new Error(`that form has no such field or button. It is: ${here.map(marker).join(' or ').slice(0, 1500)}`);
  // The same address can stand on a page more than once (silencing, once per member): only when they'd all send the same is it clear.
  if (new Set(ready.map((x) => JSON.stringify([...x.pairs].sort()))).size > 1) throw new Error(`more than one form on that page fits. Give the fields that tell them apart: ${ready.map((x) => marker(x.form)).join(' or ').slice(0, 1500)}`);
  const { form, pairs } = ready[0];
  const wrong = Object.keys(files).filter((k) => !form.fields.some((f) => f.name === k && f.type === 'file'));
  if (wrong.length) throw new Error(`that form takes no file called ${wrong.join(', ')}`);
  let body, type;
  if (form.multipart) {
    body = new FormData();
    for (const [k, v] of pairs) body.append(k, v);
    for (const [k, p] of Object.entries(files)) {
      const file = path.resolve(String(p));
      if (!existsSync(file)) throw new Error(`there is no file at ${file}`);
      body.append(k, new Blob([readFileSync(file)], { type: { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm' }[path.extname(file).toLowerCase()] ?? 'application/octet-stream' }), path.basename(file));
    }
  } else { body = new URLSearchParams(pairs).toString(); type = 'application/x-www-form-urlencoded'; }
  const r = await send(target, { method: 'POST', body, type });
  const said = r.said ? `The site said: ${r.said.kind === 'bad' ? '(refused) ' : ''}${r.said.text}` : 'The site took it and said nothing more.';
  if (!r.to) return `${said}\n\n${(/html/.test(r.kind) ? pageOf(r.text, want).text : r.text).slice(0, 4000)}`;
  return `${said}\nIt is now at ${r.to}. Read a page again before saying how it stands.`;
}

export async function ownerJson(to, body = {}) {
  if (typeof body === 'string') body = JSON.parse(body);
  const r = await send(address(to), { method: 'POST', body: JSON.stringify(body), type: 'application/json' });
  return r.said ? `The site said: ${r.said.text}` : r.text.slice(0, 4000) || 'Done.';
}

// ---- How it is asked about (reflex.js) ----
// The ones that can't be put back, move money, or change who may do what: asked every time, like a ban on Discord.
const GRAVE = /\/(delete|wipe|ban|role|send|by-hand|revoke|grant|start|cancel|remove|silence)(\/|$|\?)|^\/admin\/newsletter\/[^/]+\/do/i;
const pathOf = (to) => { try { const u = address(to); return (u.pathname + u.search).toLowerCase(); } catch { return String(to ?? ''); } };
// Pressing a "Remove" button inside a form is one of them too, and so is anything said to people in their name.
export const isGrave = (a = {}) => (a.action === 'owner_message' ? !['pin', 'unpin'].includes(a.do) : GRAVE.test(pathOf(a.to)) || /delete|remove|send|publish/i.test(String(a.button ?? ''))
  || Object.keys(a.fields && typeof a.fields === 'object' ? a.fields : {}).some((k) => /^(delete|drop_)/.test(k)));
// The kind of thing it is, for the yeses that add up to not asking any more: the numbers are out, so saving one catalog
// entry and saving another are the same kind. Not for what can't be taken back: deleting an account, changing a role
// and sending money keep who it is for (money, the amount too), so a yes to one is never a yes to another.
const KEEP_WHO = /\/(delete|wipe|role|ban|send|by-hand|grant|revoke)(\/|$)/;
export function kindOfDo(a = {}) {
  if (a.action === 'owner_message') return `message/${a.do || 'write'}${a.room ? `/${String(a.room).toLowerCase()}` : ''}`;
  const p = pathOf(a.to).replace(/\?.*$/, '');
  const button = a.button ? `#${String(a.button).toLowerCase().slice(0, 30)}` : '';
  if (!KEEP_WHO.test(p)) return p.replace(/\/\d+(?=\/|$)/g, '/*').replace(/^\/(api\/)?chat\/[^/]+/, '/chat/*') + button;
  const who = p.includes('/payouts/') ? formSeen(a.to)?.confirm : p.endsWith('/grant') ? JSON.stringify(a.fields ?? {}) : '';
  return `${p}${button}${who ? `|${short(who, 120)}` : ''}`;
}
export function describeDo(a = {}) {
  if (a.action === 'owner_message') {
    return a.do && a.do !== 'write' ? `${a.do} message ${a.message} on the site, as you${a.do === 'edit' ? `, to say: "${short(a.text, 160)}"` : ''}` : `write in the site's room ${a.room} as you: "${short(a.text, 160)}"`;
  }
  const f = formSeen(a.to);
  const given = a.fields ?? a.data;
  const what = given && Object.keys(given).length ? ` with ${short(typeof given === 'string' ? given : Object.entries(given).map(([k, v]) => `${k}: ${short(v, 60)}`).join(', '), 220)}` : '';
  if (!f) return `send ${pathOf(a.to)} on the site as you${what}`;
  const b = f.buttons.find((x) => x.label.toLowerCase() === String(a.button || f.buttons[0]?.label || '').toLowerCase());
  const confirm = b?.confirm || f.confirm;
  return `press "${b?.label || a.button || 'send'}" on the site as you, for: ${confirm ? short(confirm, 260) : short(f.about || f.title, 140)}${what}`;
}
