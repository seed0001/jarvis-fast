// The setup window: moving between steps, the line at the top of each one, and the calls to the setup server.
// Each step (steps.js) renders its own page.
import { STEPS } from './steps.js';

// The key the window was opened with: kept for this window only, so a refresh (F5) still works.
const KEY = new URLSearchParams(location.hash.slice(1)).get('k') || sessionStorage.getItem('setup-key') || '';
sessionStorage.setItem('setup-key', KEY);
history.replaceState(null, '', '/');
export const $ = (s, root = document) => root.querySelector(s);

// ---------- server calls ----------
export const api = {
  async get(p) { const r = await fetch(p, { headers: { 'X-Setup-Key': KEY } }); return r.json(); },
  async post(p, body = {}) { const r = await fetch(p, { method: 'POST', headers: { 'X-Setup-Key': KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return r.json(); },
  events() { return new EventSource(`/api/events?k=${encodeURIComponent(KEY)}`); },
  sayUrl: (text, voice) => `/api/say?k=${encodeURIComponent(KEY)}&voice=${encodeURIComponent(voice)}&text=${encodeURIComponent(text)}`,
};

// ---------- little DOM helper: el('div.card#id', { text, html, on: {click}, attrs }, ...children) ----------
export function el(spec, props = {}, ...kids) {
  const [, tag = 'div', rest = ''] = spec.match(/^([a-z0-9]+)?(.*)$/i);
  const n = document.createElement(tag || 'div');
  for (const m of rest.matchAll(/([.#])([\w-]+)/g)) m[1] === '.' ? n.classList.add(m[2]) : (n.id = m[2]);
  const { text, html, on, attrs, ...other } = props ?? {};
  if (text != null) n.textContent = text;
  if (html != null) n.innerHTML = html;
  for (const [k, v] of Object.entries(on ?? {})) n.addEventListener(k, v);
  for (const [k, v] of Object.entries(attrs ?? {})) if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  Object.assign(n, other);
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return n;
}

export function toast(text, ms = 2600) {
  const t = $('#toast');
  t.textContent = text; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms);
}
export const fmtBytes = (n) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1)} GB` : n >= 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ---------- the line at the top, and voice previews ----------
// say() puts one plain line at the top of the window: what this screen is for, or what just happened.
// preview() is the only sound setup makes: a sample of a voice, on the screen where the assistant's voice is picked.
const caption = $('#caption');
const audio = new Audio();
export function say(text) { caption.textContent = text ?? ''; $('#presence').hidden = !text; }
export function preview(text, voiceId) {
  audio.pause();
  audio.src = api.sayUrl(String(text).replace(/\s+/g, ' '), voiceId);
  audio.play().catch(() => { /* no sound device: nothing to preview */ });
}
export const hush = () => audio.pause();

// ---------- steps ----------
let current = 0;
let overview = null;
const stage = $('#stage');

// ---------- the assistant's name ----------
// The assistant has no name until the owner gives them one on the Welcome screen (overview.assistant, '' before that). Every
// screen builds its words from these when it is drawn: name() inside a sentence, Name() where a sentence starts.
// Until a name is given the screens read "your assistant", and no other step opens.
export const isNamed = () => Boolean(overview?.assistant);
export const name = () => overview?.assistant || 'your assistant';
export const Name = () => overview?.assistant || 'Your assistant';
export const initial = () => (overview?.assistant ? [...overview.assistant][0].toUpperCase() : '');
export const APP = 'OpenSteward';
const titleOf = (s) => (typeof s.title === 'function' ? s.title(overview) : s.title);

const ctx = {
  api, el, $, say, preview, hush, toast, fmtBytes, refresh: () => refreshRail(), next: () => go(current + 1), go: (i) => go(i), get overview() { return overview; }, setNext,
  get name() { return name(); }, get Name() { return Name(); }, get named() { return isNamed(); }, get initial() { return initial(); },
};

function setNext({ enabled = true, label = 'Next', hint = '' } = {}) {
  const b = $('#next');
  b.disabled = !enabled; b.textContent = label;
  $('#navHint').textContent = hint;
}

async function refreshRail() {
  overview = await api.get('/api/overview');
  const nav = $('#steps');
  const locked = !isNamed();
  nav.replaceChildren(...STEPS.map((s, i) => el(`button.step-link${i === current ? '.active' : ''}${s.done?.(overview) ? '.done' : ''}${locked && i > 0 ? '.locked' : ''}`, { type: 'button', attrs: { 'aria-disabled': locked && i > 0 ? 'true' : null }, on: { click: () => go(i) } },
    el('span.dot', {}, el('span', { text: String(i + 1) })), el('span', { text: titleOf(s) }), s.optional ? el('span.opt', { text: 'optional' }) : null)));
  $('#brandMark').textContent = initial();
  // OpenSteward is the application; the name the owner types is who lives in it. Until they are named the rail shows
  // the application alone.
  $('#brandName').textContent = isNamed() ? overview.assistant : APP;
  $('#brandSub').textContent = isNamed() ? `${APP} Setup` : 'Setup';
  document.title = isNamed() ? `${overview.assistant} · ${APP} Setup` : `${APP} Setup`;
  $('#railFoot').textContent = `${APP} ${overview.version}${overview.fresh ? ' · new install' : ''}`;
}

let rendering = 0;
async function go(i) {
  if (i < 0 || i >= STEPS.length) return;
  // Named first: until they have a name, only the Welcome screen opens.
  if (i > 0 && !isNamed()) { toast('Give them a name first.'); return; }
  current = i;
  const token = ++rendering;
  hush();
  api.post('/api/step', { step: i }).catch(() => {});
  await refreshRail();
  const s = STEPS[i];
  setNext({ enabled: true, label: i === STEPS.length - 1 ? 'Done' : 'Next' });
  $('#back').disabled = i === 0;
  $('#back').style.visibility = i === 0 ? 'hidden' : 'visible';
  const page = el('div.page');
  stage.replaceChildren(page);
  stage.scrollTop = 0;
  try {
    await s.render(page, ctx);
  } catch (err) {
    page.append(el('div.status.bad', { text: `This step couldn't load: ${err.message}` }));
  }
  if (token !== rendering) return;
  say(s.say ? (typeof s.say === 'function' ? s.say(overview) : s.say) : '');
}

$('#next').addEventListener('click', async () => {
  const s = STEPS[current];
  if (s.leave) { const ok = await s.leave(ctx); if (ok === false) return; }
  if (current === STEPS.length - 1) return;
  go(current + 1);
});
$('#back').addEventListener('click', () => go(current - 1));
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select')) return;
  if (e.key === 'ArrowRight' && !$('#next').disabled) $('#next').click();
  if (e.key === 'ArrowLeft') go(current - 1);
});

// Install progress comes in as events; the models step listens for them.
export const bus = new EventTarget();
const es = api.events();
for (const type of ['hello', 'job', 'note']) es.addEventListener(type, (e) => bus.dispatchEvent(new CustomEvent(type, { detail: JSON.parse(e.data) })));

(async () => {
  overview = await api.get('/api/overview');
  // Where they left off; a finished setup opens on the summary.
  // With no name yet it always opens on Welcome, where they are named.
  const start = !isNamed() ? 0 : overview.finishedAt ? STEPS.length - 1 : Math.min(overview.step ?? 0, STEPS.length - 1);
  go(start);
})();
