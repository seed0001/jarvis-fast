// Jarvis's window: the areas go down the left; the top bar shows the pages of the area picked on the left; the page
// shows in the center. Each area is one of the things Jarvis Fast does (src/). A page with its own file registers in
// window.pages['Area/Page'] = { mount(el) -> unmount() }; the rest say there's nothing on them yet.
// Each area has its own colour and mark: the left bar, the page's title and the tab line take it on.
const S = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const AREAS = [
  { id: 'home', name: 'Home', pages: ['Overview', 'Activity', 'Alerts'], color: '#2563eb', icon: S('<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11.5h13V9"/><path d="M10 20.5v-6h4v6"/>') },
  { id: 'analytics', name: 'Analytics', pages: ['Overview', 'Cost', 'Talk', 'Tools', 'Voice', 'Quality', 'Mind', 'Work', 'System'], color: '#059669', icon: S('<path d="M3 20.5h18"/><path d="M6.5 20.5v-7M11 20.5v-13M15.5 20.5v-9.5M20 20.5V4.5"/>') },
  { id: 'talk', name: 'Talk', pages: ['Conversations', 'Voice', 'Guests'], color: '#7c3aed', icon: S('<path d="M20.5 11.5a8 8 0 0 1-11.7 7.1L3.5 20l1.3-4.6a8 8 0 1 1 15.7-3.9z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01"/>') },
  { id: 'music', name: 'Music', pages: ['Library', 'Playlists', 'Now playing'], color: '#db2777', icon: S('<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.6"/><circle cx="17.5" cy="16" r="2.6"/>') },
  { id: 'screen', name: 'Screen', pages: ['Tasks', 'Workflows', 'Schedules'], color: '#0d9488', icon: S('<rect x="2.5" y="4" width="19" height="13" rx="2.2"/><path d="M8 21h8M12 17v4"/>') },
  { id: 'pc', name: 'PC', pages: ['Readings', 'Network', 'Security'], color: '#0284c7', icon: S('<rect x="5" y="5" width="14" height="14" rx="2.2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>') },
  { id: 'projects', name: 'Projects', pages: ['Projects', 'Reports', 'Research'], color: '#4f46e5', icon: S('<path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M7.5 13.5h5"/>') },
  { id: 'discord', name: 'Discord', pages: ['Servers', 'Moderation', 'Messages'], color: '#5865f2', icon: S('<path d="M7 17.5c-1.8-.3-3-1-3.5-1.5-.4-3 .3-6.3 2-8.5 1-.6 2.2-1 3.5-1.2l.6 1.2a13 13 0 0 1 4.8 0l.6-1.2c1.3.2 2.5.6 3.5 1.2 1.7 2.2 2.4 5.5 2 8.5-.5.5-1.7 1.2-3.5 1.5l-.8-1.5"/><path d="M7.6 15.6c2.9 1.2 5.9 1.2 8.8 0"/><circle cx="9.3" cy="12.2" r="1.1"/><circle cx="14.7" cy="12.2" r="1.1"/>') },
  { id: 'mind', name: 'Mind', pages: ['Memory', 'Brain', 'Thinking', 'Approvals'], color: '#c026d3', icon: S('<path d="M12 3l1.9 4.8L18.7 9.7l-4.8 1.9L12 16.4l-1.9-4.8L5.3 9.7l4.8-1.9z"/><path d="M18.5 15l.8 2.1 2.2.9-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.9z"/>') },
  { id: 'settings', name: 'Settings', pages: ['General', 'Models', 'Voice', 'Look'], color: '#475569', icon: S('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v2.8M12 18.7v2.8M4.6 4.6l2 2M17.4 17.4l2 2M2.5 12h2.8M18.7 12h2.8M4.6 19.4l2-2M17.4 6.6l2-2"/>') },
];

const $ = (id) => document.getElementById(id);
const saved = (() => { try { return JSON.parse(localStorage.getItem('jarvis-gui-place')) ?? {}; } catch { return {}; } })();
let area = AREAS.find((a) => a.id === saved.area) ?? AREAS[0];
let page = area.pages.includes(saved.page) ? saved.page : area.pages[0];
const lastPage = {}; // the page last open in each area, so going back to an area lands where you were
let unmount = null;
let shown = null;

function button(label, current, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (current) b.setAttribute('aria-current', 'true');
  b.addEventListener('click', onClick);
  return b;
}

let alertCount = 0; // Home's alerts, shown on Home in the left bar (alerts below)

function render() {
  drawSide();
  drawRest();
}

function drawSide() {
  $('sidenav').replaceChildren(...AREAS.map((a) => {
    const b = button('', a === area, () => {
      lastPage[area.id] = page;
      area = a;
      page = lastPage[a.id] ?? a.pages[0];
      render();
    });
    // each area its own colour only when the theme says so (themes.js); otherwise all in the theme's accent
    if (areaColours()) b.style.setProperty('--c', a.color);
    b.append(ui.el('span.nav-icon', { html: a.icon }), ui.el('span.nav-name', { text: a.name }));
    if (a.id === 'home' && alertCount) b.append(ui.el('span.nav-badge', { text: String(alertCount), title: `${alertCount} alert${alertCount > 1 ? 's' : ''}` }));
    if (a.id === 'music') b.append(ui.el('span.nav-eq', { 'aria-hidden': 'true' }, ui.el('i'), ui.el('i'), ui.el('i')));
    return b;
  }));
}

// The line under the page tabs slides to the one picked.
function moveInk() {
  const nav = $('topnav'), on = nav.querySelector('[aria-current="true"]');
  let ink = $('tab-ink');
  if (!ink) { ink = ui.el('span.tab-ink', { id: 'tab-ink', 'aria-hidden': 'true' }); }
  nav.append(ink);
  if (!on) { ink.style.opacity = '0'; return; }
  ink.style.opacity = '1';
  ink.style.transform = `translateX(${on.offsetLeft}px)`;
  ink.style.width = `${on.offsetWidth}px`;
}
window.addEventListener('resize', moveInk);

function drawRest() {
  const ink = $('tab-ink');
  $('topnav').replaceChildren(...area.pages.map((p) => button(p, p === page, () => { page = p; render(); })));
  if (ink) $('topnav').append(ink);
  requestAnimationFrame(moveInk);
  if (areaColours()) document.body.style.setProperty('--area', area.color);
  else document.body.style.removeProperty('--area');
  document.body.dataset.area = area.id;

  $('crumb').textContent = `${area.name} / ${page}`;
  $('page-title').textContent = page;
  document.title = `${page} · ${api.Assistant}`;
  localStorage.setItem('jarvis-gui-place', JSON.stringify({ area: area.id, page }));

  const key = `${area.name}/${page}`;
  if (shown === key) return;
  shown = key;
  try { unmount?.(); } catch (err) { console.error(err); }
  unmount = null;
  const box = $('page');
  box.replaceChildren();
  const def = window.pages?.[key];
  // Which way it slides in (fx.js, fx.css): across for another page of the same area, up or down for another area.
  const [fromArea, fromPage] = (prevKey ?? key).split('/');
  const fa = AREAS.findIndex((a) => a.name === fromArea), ta = AREAS.indexOf(area);
  if (fa === ta) ui.direction?.(area.pages.indexOf(fromPage), area.pages.indexOf(page), 'x');
  else ui.direction?.(fa, ta, 'y');
  prevKey = key;
  box.className = `page${def?.fill ? ' fill' : ''} entering`;
  if (def) unmount = def.mount(box) ?? null;
  else box.append(ui.el('p.empty', { text: 'Nothing on this page yet.' }));
  // The page comes in: its parts rise into place one after another and its numbers count up, for the first moment
  // only (pages that redraw every few seconds don't keep moving).
  const head = document.querySelector('.page-head');
  head.classList.remove('in'); void head.offsetWidth; head.classList.add('in');
  clearTimeout(enterTimer);
  enterObs?.disconnect();
  enterObs = new MutationObserver(() => ui.countUp(box));
  enterObs.observe(box, { childList: true, subtree: true });
  ui.countUp(box);
  enterTimer = setTimeout(() => { box.classList.remove('entering'); enterObs?.disconnect(); }, 1400);
}
let enterTimer = null, enterObs = null, prevKey = null;
const areaColours = () => Boolean(window.theme?.current().areaColours);
// A theme change: the left bar and colours again, and the page drawn again (its canvases and covers are in the
// theme's colours), except on Settings / Look itself, which shows the change as you make it.
window.theme?.on(() => {
  drawSide();
  if (shown === 'Settings/Look') { if (areaColours()) document.body.style.setProperty('--area', area.color); else document.body.style.removeProperty('--area'); return; }
  shown = null;
  render();
});

// One page opening another (a channel on Discord / Servers opens in Discord / Messages): ui.go('Discord/Messages').
ui.go = (key) => {
  const [aName, pName] = key.split('/');
  const a = AREAS.find((x) => x.name === aName);
  if (!a || !a.pages.includes(pName)) return;
  lastPage[area.id] = page;
  area = a; page = pName;
  render();
};

// Jarvis not running: a bar across the top of the center, with the start button.
function offlineBar(show) {
  let bar = $('offline');
  if (!show) { bar?.remove(); return; }
  if (bar) return;
  bar = ui.el('div.offline', { id: 'offline', role: 'alert' },
    ui.el('span', { text: `${api.Assistant} isn't running, so this window can't reach them. It connects by itself once they're up.` }),
    ui.action(`Start ${api.assistant}`, async () => { const r = await window.jarvisHost.startJarvis(); if (r !== 'started') throw new Error(r); ui.toast(`Starting ${api.assistant}: say yes to Windows if it asks.`); }, 'primary'));
  $('center').prepend(bar);
}

// ---- alerts: the count on Home, and desktop notices for new serious ones and go-aheads ----
// Asked every 30 s, and soon after anything that isn't routine happens. A notice goes out once per alert (its id, kept
// in localStorage); the ones there when the window opens are taken as seen. Off from Home / Alerts.
const SEEN_KEY = 'jarvis-alerts-noticed';
let firstAlerts = true;
async function checkAlerts() {
  let d;
  try { d = await api.get('/api/alerts'); } catch { return; }
  const n = d.alerts.length;
  if (n !== alertCount) { alertCount = n; drawSide(); }
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(SEEN_KEY)) ?? []; } catch {}
  const fresh = d.alerts.filter((a) => (a.level === 'high' || a.sticky) && !seen.includes(`${a.id}@${a.time}`));
  if (fresh.length && !firstAlerts && localStorage.getItem('jarvis-alert-notices') !== 'off' && 'Notification' in window && Notification.permission !== 'denied') {
    if (Notification.permission === 'default') await Notification.requestPermission().catch(() => {});
    if (Notification.permission === 'granted') for (const a of fresh.slice(0, 3)) {
      const note = new Notification(`${api.Assistant}: ${a.title}`, { body: a.text, tag: a.id });
      note.onclick = () => { window.focus(); if (a.go) ui.go(a.go); };
    }
  }
  firstAlerts = false;
  localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, ...fresh.map((a) => `${a.id}@${a.time}`)].slice(-300)));
}
window.alertsChanged = checkAlerts;
let alertSoon = null;
api.on('event', (e) => { if (e.kind === 'activity' && e.item?.level !== 'info') { clearTimeout(alertSoon); alertSoon = setTimeout(checkAlerts, 2000); } });
api.on('online', checkAlerts);
setInterval(checkAlerts, 30_000);

api.on('offline', () => offlineBar(true));
api.on('online', () => offlineBar(false));

// The assistant's name, top left: the one their owner gave them, with its first letter as the mark. Until the window has learned it
// (the first start, before they have ever been online) it says "Your assistant". When the name comes in or changes,
// everything showing it is drawn again: the top left, the window's title, the offline bar and the page.
function drawName() {
  $('brand-name').textContent = api.Assistant;
  $('brand-mark').textContent = api.named ? [...api.Assistant][0].toUpperCase() : 'A';
}
api.on('name', () => {
  drawName();
  if ($('offline')) { offlineBar(false); offlineBar(true); }
  shown = null;
  render();
});
drawName();
api.start();
render();

// Mic and speaker, top right: what the assistant is doing with your voice and theirs.
const VSTATE = { off: 'Mic off', listening: 'Listening', hearing: 'Hearing you…', sending: 'Working out what you said…', talking: 'Talking', call: 'Hearing you in the Discord call', error: 'The mic didn\'t open' };
voiceio.on((v) => {
  const s = $('vstate');
  s.textContent = v.state === 'listening' && v.text ? `Listening · last: “${v.text.length > 40 ? v.text.slice(0, 40) + '…' : v.text}”` : VSTATE[v.state];
  s.classList.toggle('live', v.state === 'hearing' || v.state === 'sending' || v.state === 'talking');
  $('vmic').classList.toggle('on', v.mic);
  $('vmic').classList.toggle('hot', v.mic && v.state === 'hearing');
  $('vlevel').style.width = v.mic ? `${Math.min(100, v.level * 900)}%` : '0';
  $('vspeaker').classList.toggle('on', v.speaker);
});
$('vwater').addEventListener('click', () => window.water?.open());
$('vmic').addEventListener('click', () => voiceio.setMic(!$('vmic').classList.contains('on')));
$('vspeaker').addEventListener('click', () => voiceio.setSpeaker(!$('vspeaker').classList.contains('on')));
voiceio.start();
