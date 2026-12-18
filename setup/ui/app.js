// The setup window: Jarvis's voice and captions, talking back to him, moving between steps, and the calls to the
// setup server. Each step (steps.js) renders its own page and says what it's about as it opens.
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

// ---------- his voice ----------
const orb = $('#orb');
const caption = $('#caption');
const audio = new Audio();
window.__jarvisAudio = audio; // the tour's "walk me through it" waits for each part to finish being said
let voiceOn = localStorage.getItem('setup-voice') !== 'off';
let lastSaid = '';
export const voice = { id: localStorage.getItem('setup-voice-id') || 'edge:en-GB-RyanNeural' };
const setOrb = (state) => { orb.className = `orb${state ? ` ${state}` : ''}`; };
audio.addEventListener('playing', () => setOrb('talking'));
audio.addEventListener('ended', () => setOrb(listening ? 'listening' : ''));
audio.addEventListener('pause', () => setOrb(listening ? 'listening' : ''));
audio.addEventListener('error', () => setOrb(''));

export function say(text, { show = true } = {}) {
  lastSaid = text;
  if (show) caption.textContent = text;
  audio.pause();
  if (!voiceOn || !text) return;
  audio.src = api.sayUrl(text.replace(/\s+/g, ' '), voice.id);
  audio.play().catch(() => { /* the window may need a click before sound; the caption is there */ });
}
export const hush = () => audio.pause();
function updateVoiceButton() {
  const b = $('#voiceToggle');
  b.classList.toggle('off', !voiceOn);
  b.querySelector('span').textContent = voiceOn ? 'Voice on' : 'Voice off';
}
$('#voiceToggle').addEventListener('click', () => {
  voiceOn = !voiceOn;
  localStorage.setItem('setup-voice', voiceOn ? 'on' : 'off');
  updateVoiceButton();
  if (!voiceOn) audio.pause(); else say(lastSaid);
});
$('#replay').addEventListener('click', () => { if (!voiceOn) { voiceOn = true; updateVoiceButton(); } say(lastSaid); });
updateVoiceButton();

// ---------- talking back ----------
const history_ = [];
async function ask(question) {
  question = question.trim();
  if (!question) return;
  hush();
  caption.textContent = `You: ${question}`;
  setOrb('thinking');
  const r = await api.post('/api/ask', { question, where: STEPS[current].title, history: history_ }).catch(() => ({ text: 'I lost touch with the setup app for a moment. Try that again.' }));
  history_.push({ role: 'user', content: question }, { role: 'assistant', content: r.text });
  setOrb('');
  say(r.text);
}
$('#askForm').addEventListener('submit', (e) => { e.preventDefault(); const i = $('#askInput'); ask(i.value); i.value = ''; });

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let listening = false;
let rec = null;
function command(text) {
  const t = text.toLowerCase().replace(/[^\w\s']/g, '').trim();
  if (/^(next|continue|go on|carry on|ok next|okay next|next step|lets go|let's go)$/.test(t)) { go(current + 1); return true; }
  if (/^(back|go back|previous|last step)$/.test(t)) { go(current - 1); return true; }
  if (/^(again|repeat|say that again|repeat that|what)$/.test(t)) { say(lastSaid); return true; }
  if (/^(stop|quiet|shush|be quiet|stop talking)$/.test(t)) { hush(); return true; }
  return false;
}
function startListening() {
  if (!Recognition) { toast('Talking needs Microsoft Edge. You can type your question in the box instead.'); return; }
  rec = new Recognition();
  rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = true;
  rec.onresult = (e) => {
    const r = e.results[e.results.length - 1];
    const text = r[0].transcript;
    if (!r.isFinal) { caption.textContent = `You: ${text}…`; return; }
    if (!command(text)) ask(text);
  };
  rec.onend = () => { if (listening) { try { rec.start(); } catch { /* restarting */ } } };
  rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stopListening(); toast('The microphone was blocked. Allow it for this window to talk to him.'); } };
  try { rec.start(); } catch { /* already started */ }
  listening = true;
  $('#mic').classList.add('on'); $('#mic span').textContent = 'Listening';
  setOrb('listening');
  hush();
}
function stopListening() {
  listening = false;
  try { rec?.stop(); } catch { /* stopped */ }
  $('#mic').classList.remove('on'); $('#mic span').textContent = 'Talk';
  setOrb('');
}
$('#mic').addEventListener('click', () => (listening ? stopListening() : startListening()));

// ---------- steps ----------
let current = 0;
let overview = null;
const stage = $('#stage');
const ctx = { api, el, $, say, hush, toast, fmtBytes, voice, refresh: () => refreshRail(), next: () => go(current + 1), go: (i) => go(i), get overview() { return overview; }, setNext };

function setNext({ enabled = true, label = 'Next', hint = '' } = {}) {
  const b = $('#next');
  b.disabled = !enabled; b.textContent = label;
  $('#navHint').textContent = hint;
}

async function refreshRail() {
  overview = await api.get('/api/overview');
  const nav = $('#steps');
  nav.replaceChildren(...STEPS.map((s, i) => el(`button.step-link${i === current ? '.active' : ''}${s.done?.(overview) ? '.done' : ''}`, { type: 'button', on: { click: () => go(i) } },
    el('span.dot', {}, el('span', { text: String(i + 1) })), el('span', { text: s.title }), s.optional ? el('span.opt', { text: 'optional' }) : null)));
  $('#railFoot').textContent = `Jarvis ${overview.version}${overview.fresh ? ' · new install' : ''}`;
}

let rendering = 0;
async function go(i) {
  if (i < 0 || i >= STEPS.length) return;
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
  if (s.say) say(typeof s.say === 'function' ? s.say(overview) : s.say);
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
  const start = overview.finishedAt ? STEPS.length - 1 : Math.min(overview.step ?? 0, STEPS.length - 1);
  go(start);
})();
