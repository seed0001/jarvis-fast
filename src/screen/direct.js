// Direct commands: the fast way to do a screen step (Travis, 2026-12-16: "[They've] got to know what is faster, for [them] to
// try to navigate the screen or for [them] to just issue the command"). "Go to YouTube" took 37 s through the planner
// (load, look, plan, click), plus the question first; opened directly it is under a second.
//
// A task is split into steps ("open YouTube and search for cats" is two). For each step the decision engine
// (decide.js routeStep, ~0.4 s on the CPU, on the step's words alone: no screenshot) picks how it is done:
//   open_web       a site, page, URL or a search, opened straight in the browser
//   open_app       a program started (or brought up, when it is already open)
//   open_place     a folder, file or Windows settings page opened
//   switch_window  a window already open brought to the front
//   close_window   a window closed
//   screen         anything that needs looking at the screen and working inside it: the planner does it
// The engine's answer counts only when it is sure; unsure or not loaded, the strict rules here decide (a URL, a known
// site, a known app, a settings page...), and anything they don't know goes to the screen. A direct step whose target
// can't be found goes to the screen too, so nothing is ever lost by trying the fast way first.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { NAME_RE, config } from '../config.js';

export const ROUTES = ['open_web', 'open_app', 'open_place', 'switch_window', 'close_window', 'screen'];

// ---------------------------------------------------------------- sites
// Spoken names -> where they are. Longer names are tried first, so "youtube subscriptions" wins over "youtube".
const SITES = [
  ['youtube subscriptions|my subscriptions on youtube|my youtube subscriptions', 'https://www.youtube.com/feed/subscriptions'],
  ['youtube history|my youtube history', 'https://www.youtube.com/feed/history'],
  ['youtube watch later|watch later', 'https://www.youtube.com/playlist?list=WL'],
  ['youtube liked videos|my liked videos', 'https://www.youtube.com/playlist?list=LL'],
  ['youtube studio', 'https://studio.youtube.com/'],
  ['youtube music', 'https://music.youtube.com/'],
  ['youtube|you tube', 'https://www.youtube.com/'],
  ['facebook messenger|facebook messages|messenger', 'https://www.facebook.com/messages/'],
  ['facebook notifications', 'https://www.facebook.com/notifications'],
  ['facebook marketplace|marketplace', 'https://www.facebook.com/marketplace/'],
  ['facebook friends', 'https://www.facebook.com/friends'],
  ['facebook|fb', 'https://www.facebook.com/'],
  ['gmail sent|my sent mail|sent emails', 'https://mail.google.com/mail/u/0/#sent'],
  ['gmail drafts|my drafts', 'https://mail.google.com/mail/u/0/#drafts'],
  ['gmail|g mail|google mail|my email|my emails|my inbox|my mail|email inbox', 'https://mail.google.com/'],
  ['google drive|my drive', 'https://drive.google.com/'],
  ['google docs', 'https://docs.google.com/'],
  ['google sheets', 'https://sheets.google.com/'],
  ['google calendar|my calendar', 'https://calendar.google.com/'],
  ['google maps|maps', 'https://www.google.com/maps'],
  ['google photos', 'https://photos.google.com/'],
  ['google news|the news', 'https://news.google.com/'],
  ['google translate|translate', 'https://translate.google.com/'],
  ['google', 'https://www.google.com/'],
  ['github|git hub', 'https://github.com/'],
  ['hugging face|huggingface', 'https://huggingface.co/'],
  ['openrouter|open router', 'https://openrouter.ai/'],
  ['railway', 'https://railway.com/dashboard'],
  ['fish audio', 'https://fish.audio/'],
  ['tailscale', 'https://login.tailscale.com/admin/machines'],
  ['chatgpt|chat gpt|open ai chat', 'https://chatgpt.com/'],
  ['claude|claude ai|claude dot ai', 'https://claude.ai/'],
  ['perplexity', 'https://www.perplexity.ai/'],
  ['reddit', 'https://www.reddit.com/'],
  ['amazon', 'https://www.amazon.com/'],
  ['ebay', 'https://www.ebay.com/'],
  ['netflix', 'https://www.netflix.com/'],
  ['twitter|x dot com', 'https://x.com/'],
  ['instagram|insta', 'https://www.instagram.com/'],
  ['tiktok|tik tok', 'https://www.tiktok.com/'],
  ['linkedin|linked in', 'https://www.linkedin.com/'],
  ['pinterest', 'https://www.pinterest.com/'],
  ['twitch', 'https://www.twitch.tv/'],
  ['wikipedia', 'https://en.wikipedia.org/'],
  ['discord web|discord', 'https://discord.com/app'],
  ['spotify web|spotify', 'https://open.spotify.com/'],
  ['outlook|hotmail', 'https://outlook.live.com/mail/'],
  ['yahoo', 'https://www.yahoo.com/'],
  ['bing', 'https://www.bing.com/'],
  ['the weather|weather', 'https://www.google.com/search?q=weather'],
].flatMap(([names, url]) => names.split('|').map((n) => [n, url])).sort((a, b) => b[0].length - a[0].length);

// Where a search on a site goes (the site's own search page).
const SEARCH = {
  'youtube.com': 'https://www.youtube.com/results?search_query=',
  'music.youtube.com': 'https://music.youtube.com/search?q=',
  'google.com': 'https://www.google.com/search?q=',
  'facebook.com': 'https://www.facebook.com/search/top?q=',
  'mail.google.com': 'https://mail.google.com/mail/u/0/#search/',
  'drive.google.com': 'https://drive.google.com/drive/search?q=',
  'github.com': 'https://github.com/search?q=',
  'huggingface.co': 'https://huggingface.co/models?search=',
  'reddit.com': 'https://www.reddit.com/search/?q=',
  'amazon.com': 'https://www.amazon.com/s?k=',
  'ebay.com': 'https://www.ebay.com/sch/i.html?_nkw=',
  'x.com': 'https://x.com/search?q=',
  'en.wikipedia.org': 'https://en.wikipedia.org/w/index.php?search=',
  'twitch.tv': 'https://www.twitch.tv/search?term=',
  'open.spotify.com': 'https://open.spotify.com/search/',
  'netflix.com': 'https://www.netflix.com/search?q=',
  'tiktok.com': 'https://www.tiktok.com/search?q=',
  'pinterest.com': 'https://www.pinterest.com/search/pins/?q=',
  'linkedin.com': 'https://www.linkedin.com/search/results/all/?keywords=',
  'bing.com': 'https://www.bing.com/search?q=',
  'perplexity.ai': 'https://www.perplexity.ai/search?q=',
  'google.com/maps': 'https://www.google.com/maps/search/',
  'news.google.com': 'https://news.google.com/search?q=',
};
const hostOf = (url) => { try { const u = new URL(url); const h = u.hostname.replace(/^www\./, ''); return h === 'google.com' && u.pathname.startsWith('/maps') ? 'google.com/maps' : h; } catch { return ''; } };
const searchUrl = (site, q) => { const t = SEARCH[hostOf(site)]; return t ? t + encodeURIComponent(q.trim()) : null; };
// How a site is said back: its own spelling where it has one, else its first name in the list, else its address.
const NICE = { youtube: 'YouTube', gmail: 'Gmail', github: 'GitHub', facebook: 'Facebook', google: 'Google', 'hugging face': 'Hugging Face', openrouter: 'OpenRouter',
  chatgpt: 'ChatGPT', claude: 'Claude', reddit: 'Reddit', amazon: 'Amazon', ebay: 'eBay', netflix: 'Netflix', twitter: 'X', instagram: 'Instagram', tiktok: 'TikTok',
  linkedin: 'LinkedIn', twitch: 'Twitch', wikipedia: 'Wikipedia', spotify: 'Spotify', discord: 'Discord', outlook: 'Outlook', railway: 'Railway', tailscale: 'Tailscale',
  'fish audio': 'Fish Audio', perplexity: 'Perplexity', pinterest: 'Pinterest', yahoo: 'Yahoo', bing: 'Bing', 'youtube music': 'YouTube Music', 'youtube studio': 'YouTube Studio',
  'youtube subscriptions': 'your YouTube subscriptions', 'youtube history': 'your YouTube history', 'facebook messenger': 'Facebook Messenger', 'google drive': 'Google Drive',
  'google calendar': 'Google Calendar', 'google maps': 'Google Maps', 'google news': 'Google News', 'gmail sent': 'your sent mail', 'gmail drafts': 'your drafts' };
const siteName = (url) => {
  const named = (ns) => { const n = ns.find((x) => NICE[x]); return n ? NICE[n] : ns.length ? ns.sort((a, b) => a.length - b.length)[0] : null; };
  const own = named(SITES.filter(([, u]) => u === url).map(([n]) => n));
  if (own) return own;
  const h = hostOf(url);
  return named(SITES.filter(([, u]) => hostOf(u) === h).map(([n]) => n)) ?? h;
};

const BROWSERS = { chrome: 'chrome', 'google chrome': 'chrome', edge: 'msedge', 'microsoft edge': 'msedge', firefox: 'firefox', brave: 'brave', opera: 'opera' };
const BROWSER_PROC = /^(chrome|msedge|firefox|brave|opera)$/i;

// ---------------------------------------------------------------- words
const clean = (s) => String(s ?? '').replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();
const low = (s) => clean(s).toLowerCase().replace(/[.!?]+$/, '');
const wordRe = (w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
// "youtube dot com" -> "youtube.com"
const spokenDots = (s) => s.replace(/\s+dot\s+(com|org|net|io|ai|dev|co|gg|app|tv|me|uk|us|edu|gov|info|xyz)\b/gi, '.$1');
// The assistant's name at the front of a request, as it is said or heard (the name and every word that wakes them).
const CALLED = [...new Set([NAME_RE, ...config.wakeWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))])].join('|');
const CALLED_FIRST = new RegExp(`^(hey\\s+)?(?:${CALLED})[\\s,]*`, 'i');
// The asking words around a step: "Jarvis, can you please pull up ..." -> "pull up ..."
// "in Chrome, open my Gmail" -> "open my gmail in chrome" (the browser said first is moved to the end, where it's read)
const unwrap = (s) => low(s).replace(CALLED_FIRST, '').replace(/^(in|on|using|with)\s+(the\s+)?(google chrome|chrome|microsoft edge|edge|firefox|brave|opera)\s*,?\s+(.+)$/i, '$4 in $3').replace(/^(can|could|would|will)\s+you\s+/i, '').replace(/^(please|go ahead and|just|now|and|then|also)\s+/i, '').replace(/^(please|go ahead and|just)\s+/i, '').replace(/[\s,]*(for me|please|real quick|right now|now)$/i, '').trim();
const OPEN_VERB = /^(open( up)?|pull up|bring up|go to|go on|get on|get me|take me to|navigate to|head to|load( up)?|show me|show|visit|launch|start( up)?|run|fire up|boot up|get up|put up|hop on|jump on|check)\s+/i;
const stripOpen = (s) => unwrap(s).replace(OPEN_VERB, '').replace(/^(the|my|a|an)\s+/i, '').trim();

const URL_RE = /\b((?:https?:\/\/)?(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[^\s]*)?|(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|org|net|io|ai|dev|co|gg|app|tv|me|uk|us|edu|gov|info|xyz|ly|so|sh)(?::\d+)?(?:\/[^\s]*)?)/i;

/** A site named in the words: its url, or null. */
export function findSite(text) {
  const t = ` ${spokenDots(low(text))} `;
  const m = t.match(URL_RE);
  if (m) return /^https?:\/\//i.test(m[1]) ? m[1] : `${/^(localhost|127\.)/i.test(m[1]) ? 'http' : 'https'}://${m[1]}`;
  for (const [name, url] of SITES) if (wordRe(name).test(t)) return url;
  return null;
}

/** open_web: { url, browser, label } for the step, or null. lastSite: the site an earlier step opened, for "and search
 *  for cats" after "open YouTube". */
export function resolveWeb(step, { lastSite = null } = {}) {
  const s = spokenDots(unwrap(step));
  const browser = Object.entries(BROWSERS).find(([n]) => new RegExp(`\\b(in|on|with|using)\\s+(the\\s+)?${n}\\b`, 'i').test(s))?.[1] ?? null;
  const bare = s.replace(/\s+(in|on|with|using)\s+(the\s+)?(google chrome|chrome|microsoft edge|edge|firefox|brave|opera)(\s+browser)?\b/i, '').replace(/\s+in\s+(the|a)\s+(web\s+)?browser\b/i, '').replace(/\s+in\s+a\s+new\s+tab\b/i, '').trim();
  // Searches: "search for X on Y", "look up X on Y", "search Y for X", "Y search X", "google X", "search for X"
  let q = null, site = null, m;
  if ((m = bare.match(/^(?:search|look up|look for|find|search up)\s+(?:for\s+)?(.+?)\s+(?:on|in|at)\s+(.+)$/i)) && findSite(m[2])) { q = m[1]; site = findSite(m[2]); }
  else if ((m = bare.match(/^(?:search|go to|open|pull up|on)\s+(.+?)\s+(?:and\s+)?(?:search|look up|look for|find)\s+(?:for\s+)?(.+)$/i)) && findSite(m[1])) { site = findSite(m[1]); q = m[2]; }
  // "search YouTube for lofi music": before the bare "search X" below, which sent it to Google as "youtube for lofi
  // music" (found 2026-12-16)
  else if ((m = bare.match(/^(?:search|look up|look on|check)\s+(.+?)\s+for\s+(.+)$/i)) && findSite(m[1])) { site = findSite(m[1]); q = m[2]; }
  else if ((m = bare.match(/^(.+?)\s+search\s+(?:for\s+)?(.+)$/i)) && findSite(m[1]) && findSite(m[1]) === findSite(m[1].split(' ').slice(-2).join(' '))) { site = findSite(m[1]); q = m[2]; }
  else if ((m = bare.match(/^(?:google|search for|search up|search|look up)\s+(.+)$/i))) { q = m[1]; site = /^google\b/i.test(bare) ? 'https://www.google.com/' : (lastSite && SEARCH[hostOf(lastSite)] ? lastSite : 'https://www.google.com/'); }
  if (q) {
    q = q.replace(/^(the\s+)?(video|videos|channel|page)\s+(of|for|called)\s+/i, '').replace(/\s+(videos?|on there)$/i, '').trim();
    const url = searchUrl(site, q);
    if (url && q) return { kind: 'url', url, browser, label: `searched ${siteName(site)} for "${q}"` };
  }
  const url = findSite(bare);
  if (!url) return null;
  return { kind: 'url', url, browser, label: `opened ${siteName(url)}` };
}

// ---------------------------------------------------------------- apps
const APPS = {
  notepad: 'notepad', calculator: 'calc', calc: 'calc', paint: 'mspaint', 'ms paint': 'mspaint', 'file explorer': 'explorer', explorer: 'explorer',
  'windows explorer': 'explorer', files: 'explorer', 'google chrome': 'chrome', chrome: 'chrome', 'the browser': 'chrome', browser: 'chrome', 'web browser': 'chrome',
  'microsoft edge': 'msedge', edge: 'msedge', firefox: 'firefox', word: 'winword', 'microsoft word': 'winword', excel: 'excel', 'microsoft excel': 'excel',
  powerpoint: 'powerpnt', 'task manager': 'taskmgr', 'command prompt': 'cmd', cmd: 'cmd', powershell: 'powershell', terminal: 'wt', 'windows terminal': 'wt',
  'control panel': 'control', 'snipping tool': 'snippingtool', 'registry editor': 'regedit', 'device manager': 'devmgmt.msc', 'vs code': 'code',
  'visual studio code': 'code', 'disk management': 'diskmgmt.msc', 'event viewer': 'eventvwr.msc', 'resource monitor': 'resmon', wordpad: 'write',
};
// What each command is called in the window list, to bring it up when it is already open instead of starting another.
const PROC = { notepad: 'notepad', calc: 'calculatorapp', mspaint: 'mspaint', explorer: 'explorer', chrome: 'chrome', msedge: 'msedge', firefox: 'firefox',
  winword: 'winword', excel: 'excel', powerpnt: 'powerpnt', taskmgr: 'taskmgr', cmd: 'cmd', powershell: 'powershell', wt: 'windowsterminal', code: 'code' };

// The Start menu's own list (every installed program, Store apps too), read once and kept for 30 minutes.
let startApps = null, startAppsAt = 0, startAppsLoading = null;
export function loadStartApps() {
  if (startApps && Date.now() - startAppsAt < 30 * 60_000) return Promise.resolve(startApps);
  startAppsLoading ??= new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress'],
      { windowsHide: true, timeout: 20_000, maxBuffer: 8 << 20 }, (err, out) => {
        startAppsLoading = null;
        if (!err) { try { const j = JSON.parse(out); startApps = (Array.isArray(j) ? j : [j]).filter((a) => a?.Name && a?.AppID); startAppsAt = Date.now(); } catch {} }
        resolve(startApps ?? []);
      });
  });
  return startAppsLoading;
}
const squash = (s) => low(s).replace(/[^a-z0-9]+/g, '');

/** open_app: { kind: 'launch', file, args, proc, label } or { kind: 'focus' ... } when it is open already, or null. */
export async function resolveApp(step, { windows = [] } = {}) {
  let name = stripOpen(step).replace(/\s+(app|application|program)\b.*$/i, '').replace(/\s+on (the|my) (desktop|computer|pc)$/i, '').trim();
  if (!name || name.split(' ').length > 5) return null;
  let file = APPS[name] ?? null, label = name.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  if (!file) {
    const apps = await loadStartApps();
    const want = squash(name);
    const hit = want.length >= 3 && (apps.find((a) => squash(a.Name) === want) ?? apps.find((a) => squash(a.Name).startsWith(want)) ?? apps.find((a) => squash(a.Name).includes(want)));
    if (!hit) return null;
    file = `shell:AppsFolder\\${hit.AppID}`; label = hit.Name;
  }
  // Already open: bring it up instead of starting a second one (a browser opens a new window only when asked).
  const proc = PROC[file] ?? squash(label);
  const open = windows.find((w) => squash(w.process) === proc && !w.minimized) ?? windows.find((w) => squash(w.process) === proc);
  if (open && !/\bnew\b/i.test(step) && file !== 'explorer') return { kind: 'focus', hwnd: open.hwnd, title: open.title, label: `brought up ${label} (already open)` };
  return { kind: 'launch', file, args: '', proc, label: `opened ${label}` };
}

// ---------------------------------------------------------------- places
const SETTINGS = {
  'wi-fi': 'network-wifi', wifi: 'network-wifi', 'wi fi': 'network-wifi', network: 'network', internet: 'network', bluetooth: 'bluetooth', display: 'display',
  screen: 'display', resolution: 'display', sound: 'sound', audio: 'sound', volume: 'sound', 'windows update': 'windowsupdate', updates: 'windowsupdate',
  update: 'windowsupdate', apps: 'appsfeatures', 'installed apps': 'appsfeatures', 'default apps': 'defaultapps', power: 'powersleep', battery: 'batterysaver',
  storage: 'storagesense', mouse: 'mousetouchpad', keyboard: 'typing', privacy: 'privacy', personalization: 'personalization', background: 'personalization-background',
  wallpaper: 'personalization-background', themes: 'themes', notifications: 'notifications', 'night light': 'nightlight', printers: 'printers', vpn: 'network-vpn',
  'date and time': 'dateandtime', time: 'dateandtime', microphone: 'privacy-microphone', camera: 'privacy-webcam', accounts: 'yourinfo', startup: 'startupapps',
  'startup apps': 'startupapps', about: 'about', 'system': 'system', graphics: 'display-advancedgraphics', 'game mode': 'gaming-gamemode', clipboard: 'clipboard',
};
const SHELL = { downloads: 'shell:Downloads', 'my downloads': 'shell:Downloads', documents: 'shell:Personal', 'my documents': 'shell:Personal', desktop: 'shell:Desktop',
  pictures: 'shell:My Pictures', photos: 'shell:My Pictures', music: 'shell:My Music', videos: 'shell:My Video', 'recycle bin': 'shell:RecycleBinFolder',
  trash: 'shell:RecycleBinFolder', 'this pc': 'shell:MyComputerFolder', 'my computer': 'shell:MyComputerFolder', 'startup folder': 'shell:Startup',
  'app data': 'shell:AppData', appdata: 'shell:AppData', 'c drive': 'C:\\', 'the c drive': 'C:\\', 'program files': 'C:\\Program Files', bots: 'C:\\Bots', 'the bots': 'C:\\Bots' };
const BOTS = 'C:\\Bots';
let botDirs = null, botDirsAt = 0;
function projectDirs() {
  if (botDirs && Date.now() - botDirsAt < 10 * 60_000) return botDirs;
  try { botDirs = readdirSync(BOTS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); botDirsAt = Date.now(); } catch { botDirs = []; }
  return botDirs;
}

/** open_place: { kind: 'launch', file, label } for a folder, file or settings page, or null. */
export function resolvePlace(step) {
  const s = unwrap(step);
  const p = s.match(/\b([a-z]:\\[^"<>|*?]*)/i);
  if (p) { const f = p[1].replace(/[.\s]+$/, ''); if (existsSync(f)) return { kind: 'launch', file: f, label: `opened ${f}` }; }
  const t = stripOpen(step);
  // settings: "the wifi settings", "settings for bluetooth", "sound settings"
  const sm = t.match(/^(?:windows\s+)?(?:settings\s+(?:for|on)\s+)?(.+?)\s+settings?$/i) ?? t.match(/^settings\s+(?:for|on)\s+(.+)$/i);
  if (sm) { const k = sm[1].replace(/^(the|my)\s+/, '').trim(); if (SETTINGS[k]) return { kind: 'launch', file: `ms-settings:${SETTINGS[k]}`, label: `opened the ${k} settings` }; }
  if (/^(windows\s+)?settings$/i.test(t)) return { kind: 'launch', file: 'ms-settings:', label: 'opened Settings' };
  // folders: "my downloads", "the downloads folder", "the bots folder", "the hollow bay folder"
  const f = t.replace(/\s+(folder|directory|dir)$/i, '').replace(/^(the|my)\s+/i, '').trim();
  const named = /\b(folder|directory)\b/i.test(t);
  if (SHELL[f] && (named || ['downloads', 'my downloads', 'documents', 'my documents', 'recycle bin', 'this pc', 'my computer', 'c drive', 'the c drive', 'desktop', 'pictures', 'videos'].includes(f) || /\bfolder\b/.test(s))) return { kind: 'launch', file: SHELL[f], label: `opened ${f}` };
  if (named && f) {
    const want = squash(f);
    const dirs = projectDirs();
    const d = dirs.find((x) => squash(x) === want) ?? dirs.find((x) => squash(x).startsWith(want)) ?? (want.length >= 4 ? dirs.find((x) => squash(x).includes(want)) : null);
    if (d) { const full = path.join(BOTS, d); try { if (statSync(full).isDirectory()) return { kind: 'launch', file: full, label: `opened the ${d} folder` }; } catch {} }
  }
  return null;
}

// ---------------------------------------------------------------- windows
function matchWindow(name, windows) {
  const want = squash(name.replace(/\s+(window|app|application|program|tab|folder)$/i, ''));
  if (want.length < 3) return null;
  const proc = squash(APPS[low(name)] ? (PROC[APPS[low(name)]] ?? APPS[low(name)]) : '');
  return windows.find((w) => proc && squash(w.process) === proc)
    ?? windows.find((w) => squash(w.title).includes(want))
    ?? windows.find((w) => squash(w.process).includes(want)) ?? null;
}
/** switch_window: { kind: 'focus', hwnd, label } for an open window the step names, or null. */
export function resolveSwitch(step, { windows = [] } = {}) {
  const t = unwrap(step).replace(/^(switch|swap|flip|change|go back|get back|go|jump|bring|move)\s+(back\s+)?(over\s+)?(to|up)\s+/i, '').replace(/^(focus( on)?|show|bring up|pull up|back to)\s+/i, '').replace(/^(the|my)\s+/i, '').trim();
  const w = matchWindow(t, windows);
  return w ? { kind: 'focus', hwnd: w.hwnd, title: w.title, label: `switched to "${w.title}"` } : null;
}
/** close_window: { kind: 'close', hwnd, label } for an open window the step names, or null. */
export function resolveClose(step, { windows = [] } = {}) {
  const t = unwrap(step).replace(/^(close|shut|quit|exit|kill)\s+(out\s+)?(of\s+)?(down\s+)?/i, '').replace(/^(the|my)\s+/i, '').replace(/\s+(down|out)$/i, '').trim();
  if (!t || /^(it|this|that)$/i.test(t)) return null;
  const w = matchWindow(t, windows);
  return w ? { kind: 'close', hwnd: w.hwnd, title: w.title, label: `closed "${w.title}"` } : null;
}

/** A browser window already showing the site (its title names it: "YouTube - Google Chrome", "Inbox - ... - Gmail"). */
export function siteWindow(url, windows = []) {
  const names = SITES.filter(([, u]) => u === url).map(([n]) => squash(n)).filter((n) => n.length >= 4 && !n.startsWith('my'));
  const host = squash(hostOf(url).split('.')[0]);
  if (host.length >= 4) names.push(host);
  return windows.find((w) => BROWSER_PROC.test(w.process) && names.some((n) => squash(w.title).includes(n))) ?? null;
}

// ---------------------------------------------------------------- steps
// One request said as several: "open YouTube and search for cats, then play the first one". A step starts at "and",
// "then", a comma or a full stop followed by a doing word; anything else stays in its step ("rock and roll").
const DOING = 'open|go|search|look|pull|bring|launch|start|switch|close|play|click|like|type|find|show|navigate|take|scroll|read|check|send|write|watch|comment|subscribe|log|sign|put|load|visit|google|make|press|select|pick|hit|fill|reply|share|download|save|copy|paste|draw|move|drag|turn|mute|pause|stop|get|head|hop|jump';
const SPLIT = new RegExp(`(?:\\s*[,;]\\s*(?:and\\s+)?(?:then\\s+)?|\\s+and\\s+then\\s+|\\s+then\\s+|\\s+and\\s+|\\s*\\.\\s+|\\s+after that\\s*,?\\s+)(?=(?:${DOING})\\b)`, 'i');
export function splitSteps(task) {
  let t = clean(task).replace(CALLED_FIRST, '');
  // "In Chrome, open Gmail and ...": the browser belongs to every step, not a step of its own.
  const br = t.match(/^(?:in|on|using|with)\s+(?:the\s+)?(google chrome|chrome|microsoft edge|edge|firefox|brave|opera)\s*,\s*(.+)$/i);
  if (br) t = br[2];
  // "On Facebook, like the first post": the place first, as its own step (opened directly unless it is already up).
  const on = t.match(/^(?:on|in|over on|go on)\s+([^,]+?),\s*(.+)$/i);
  const parts = [];
  if (on && findSite(on[1])) { parts.push({ text: `go to ${on[1]}`, ifNotOpen: findSite(on[1]) }); parts.push(...on[2].split(SPLIT).map((x) => ({ text: x }))); }
  else parts.push(...t.split(SPLIT).map((x) => ({ text: x })));
  return parts.map((p) => ({ ...p, text: clean(p.text).replace(/^(and|then|also)\s+/i, '') })).filter((p) => p.text)
    .map((p) => (br ? { ...p, text: `${p.text} in ${br[1]}` } : p));
}

// ---------------------------------------------------------------- rules (when the engine is unsure)
/** The route by the strict rules, with its resolved action, or null (then it is the screen's). */
export async function byRules(step, ctx) {
  const s = unwrap(step.text ?? step);
  if (/^(close|shut|quit|exit)\b/i.test(s)) { const a = resolveClose(s, ctx); return a ? { route: 'close_window', action: a } : null; }
  if (/^(switch|swap|flip|go back|get back|focus|jump back)\b/i.test(s)) { const a = resolveSwitch(s, ctx); return a ? { route: 'switch_window', action: a } : null; }
  const opening = OPEN_VERB.test(s) || /^(search|look up|google|search up)\b/i.test(s);
  if (!opening) return null;
  // A browser or other program named as the thing to open is the program, not a site ("open Google Chrome").
  const name = stripOpen(s).replace(/\s+(app|application|program)\b.*$/i, '').replace(/\s+on (the|my) (desktop|computer|pc)$/i, '');
  // A program installed here by that exact name is the program ("open Discord" is the app; "open Spotify", with no
  // app installed, is the site).
  const installed = (await loadStartApps()).some((a) => squash(a.Name) === squash(name));
  if (APPS[name] || installed) { const a = await resolveApp(s, ctx); if (a) return { route: 'open_app', action: a }; }
  const place = resolvePlace(s);
  if (place) return { route: 'open_place', action: place };
  const web = resolveWeb(s, ctx);
  if (web) return { route: 'open_web', action: web };
  if (/\b(app|application|program)\b/i.test(s) || name.split(' ').length <= 3) { const a = await resolveApp(s, ctx); if (a) return { route: 'open_app', action: a }; }
  return null;
}

/** The action for a route the engine picked, or null when its target can't be found (then the screen does it). */
export async function resolve(route, step, ctx) {
  const s = step.text ?? step;
  switch (route) {
    case 'open_web': return resolveWeb(s, ctx);
    case 'open_app': return await resolveApp(s, ctx) ?? resolvePlace(s);
    case 'open_place': return resolvePlace(s) ?? await resolveApp(s, ctx);
    case 'switch_window': { const w = resolveSwitch(s, ctx); if (w) return w; const a = await resolveApp(s, ctx); return a?.kind === 'focus' ? a : null; }
    case 'close_window': return resolveClose(s, ctx);
    default: return null;
  }
}

// ---------------------------------------------------------------- inside a window, still a command
// A screen step that names what to click ("click News 24 in my subscriptions", "select the Live tab") is a command
// too: Windows' own element list of the window in front has the names (YouTube's sidebar: Hyperlink "News24"), read
// in ~0.1 s, so the thing is clicked by its name with no planner and no picture. Found 2026-12-16: "click on News 24"
// took 55 s through the planner (two rounds of reading the page), "scroll down a little" 54 s and four scrolls.
// Only an exact name (spaces and case aside), or one a letter or two off (names heard by speech-to-text), and only
// when it is one thing: anything else ("the first video", two different "Home"s) goes to the planner as before.
const KIND = { tab: ['TabItem'], link: ['Hyperlink'], channel: ['Hyperlink', 'ListItem'], subscription: ['Hyperlink', 'ListItem'], video: ['Hyperlink'],
  button: ['Button', 'SplitButton'], icon: ['Button', 'Hyperlink'], menu: ['MenuItem', 'Button'], option: ['MenuItem', 'ListItem', 'RadioButton', 'ComboBox'],
  checkbox: ['CheckBox'], box: ['CheckBox', 'Edit'], item: ['ListItem', 'TreeItem', 'MenuItem'] };
const CLICKABLE = ['TabItem', 'Hyperlink', 'Button', 'SplitButton', 'MenuItem', 'ListItem', 'TreeItem', 'CheckBox', 'RadioButton', 'ComboBox', 'MenuBarItem'];

/** The name a click step asks for, and the kind of thing it said it is: { name, kinds } or null. */
export function clickTarget(step) {
  let s = unwrap(step);
  if (!/^(click|double[- ]click|select|press|hit|tap|choose|pick|open|go (in)?to)\b/i.test(s)) return null;
  s = s.replace(/^(double[- ]click( on)?|click( on)?|select|press( on)?|hit|tap( on)?|choose|pick|open( up)?|go (in)?to)\s+/i, '');
  const said = s.match(/\b(?:that says|which says|called|named|labeled|labelled|titled)\s+(.+?)(?:\s+(?:on|in|at|from|under)\s+(?:the|my|this|that)\b.*)?$/i);
  if (said) s = said[1];
  else {
    s = s.replace(/\s+(on|in|at|from|under|near|inside|of)\s+(the|my|this|that|his|her|their)\b.*$/i, '');
    if (/\b(first|second|third|fourth|fifth|last|top|bottom|next|previous|newest|latest|oldest|one|it|this|that)\b/i.test(s)) return null;
  }
  s = s.replace(/^(the|my|a|an|that|this)\s+/i, '');
  const k = s.match(/\s+(tab|link|channel|subscription|video|button|icon|menu|option|checkbox|box|item)$/i);
  const kinds = k ? KIND[k[1].toLowerCase()] : null;
  if (k) s = s.slice(0, k.index);
  s = s.replace(/[.,!?]+$/, '').trim();
  return s && s.split(' ').length <= 8 ? { name: s, kinds } : null;
}

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}

/** Clicks the one element of the window in front with that name: { ok, label, note, ms }, or null when there is no
 *  single such thing (then the planner does the step). */
export async function clickByName({ name, kinds }, eh) {
  const t0 = performance.now();
  const front = await eh.front();
  if (!front?.hwnd) return null;
  const tree = await eh.tree(front.hwnd, 400);
  const want = squash(name);
  if (want.length < 2) return null;
  const seen = new Set();
  const els = tree.elements.filter((e) => e.name && e.enabled !== false && e.w > 0 && e.h > 0 && CLICKABLE.includes(e.type))
    .filter((e) => { const key = `${squash(e.name)}|${e.cx}|${e.cy}`; if (seen.has(key)) return false; seen.add(key); return true; });
  let hits = els.filter((e) => squash(e.name) === want);
  if (!hits.length && want.length >= 5) hits = els.filter((e) => lev(squash(e.name), want) <= (want.length >= 8 ? 2 : 1));
  // "Christos M. Solonos" for "Christos M. Solonos - Topic": the name said is the whole start of the element's
  if (!hits.length && want.length >= 6) hits = els.filter((e) => low(e.name).startsWith(low(name)) && /^[\s\-–—|:(,]/.test(low(e.name).slice(low(name).length) || ' '));
  if (hits.length > 1 && kinds) { const k = hits.filter((e) => kinds.includes(e.type)); if (k.length) hits = k; }
  // The same thing listed twice at one spot (a link and its label) is one; two spots are two things: the planner's.
  const spots = new Set(hits.map((e) => `${Math.round(e.cx / 8)},${Math.round(e.cy / 8)}`));
  if (!hits.length || spots.size > 1) return null;
  const e = hits[0];
  await eh.clickEl(undefined, { el: e.i });
  return { ok: true, label: `clicked "${e.name}"`, note: `${e.type} "${e.name}" in "${front.title}"`, ms: Math.round(performance.now() - t0) };
}

/** A scroll step: { clicks } (wheel notches, minus is down) or { key } (to the bottom or top), or null. */
export function scrollOf(step) {
  const s = unwrap(step);
  const to = s.match(/^scroll\s+(?:all the way\s+)?(?:back\s+)?(?:up\s+|down\s+)?to\s+the\s+(bottom|top|end|start)\b/i);
  if (to) return { key: /bottom|end/i.test(to[1]) ? 'end' : 'home' };
  const m = s.match(/^scroll\s+(?:the\s+page\s+)?(down|up)\b(.*)$/i);
  if (!m) return null;
  const down = m[1].toLowerCase() === 'down', rest = m[2];
  if (/\b(bottom|top|all the way)\b/i.test(rest)) return { key: down ? 'end' : 'home' };
  const n = /\b(little|bit|tad|slightly|touch)\b/i.test(rest) ? 5 : /\b(lot|way|bunch|far|page)\b/i.test(rest) ? 15 : 8;
  return { clicks: down ? -n : n };
}

/** A screen step done as a command when it can be (a named click, a scroll): { ok, label, note, ms } or null. */
export async function onScreenFast(step, eh) {
  const sc = scrollOf(step);
  if (sc) {
    const t0 = performance.now();
    const f = await eh.front();
    if (!f?.rect) return null;
    if (sc.key) await eh.key(sc.key);
    else await eh.scroll(sc.clicks, f.rect[0] + Math.round(f.rect[2] / 2), f.rect[1] + Math.round(f.rect[3] / 2));
    return { ok: true, label: `scrolled ${sc.key ? (sc.key === 'end' ? 'to the bottom' : 'to the top') : `${sc.clicks < 0 ? 'down' : 'up'} ${Math.abs(sc.clicks)} notches`}`, note: `in "${f.title}"`, ms: Math.round(performance.now() - t0) };
  }
  const c = clickTarget(step);
  return c ? clickByName(c, eh) : null;
}

// ---------------------------------------------------------------- doing it
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Does one direct action with the hands (eyes-hands): returns { ok, note, ms }. Never looks at the screen's
 *  contents: it starts things, and watches the window list to bring the new one to the front. */
export async function run(action, eh) {
  const t0 = performance.now();
  const done = (ok, note) => ({ ok, note, ms: Math.round(performance.now() - t0) });
  if (action.kind === 'focus') {
    await eh.focus(action.hwnd);
    return done(true, `"${action.title}" is in front`);
  }
  if (action.kind === 'close') {
    await eh.focus(action.hwnd);
    await sleep(60);
    const f = await eh.front();
    if (f?.hwnd !== action.hwnd) return done(false, `"${action.title}" would not come to the front, so nothing was closed`);
    await eh.key('alt+f4');
    for (let i = 0; i < 20; i++) { await sleep(100); if (!(await eh.windows()).some((w) => w.hwnd === action.hwnd)) return done(true, `"${action.title}" closed`); }
    return done(true, `asked "${action.title}" to close (it may be asking to save)`);
  }
  // launch / url: started through Windows' own shell (a URL in the browser, a folder in Explorer, an app, a settings
  // page), then the new window, or the one whose title changed (a new tab in an open browser), is brought up.
  const before = new Map((await eh.windows()).map((w) => [w.hwnd, w.title]));
  if (action.kind === 'url') await eh.launch(action.browser ?? action.url, action.browser ? action.url : '');
  else await eh.launch(action.file, action.args ?? '');
  for (let i = 0; i < 60; i++) { // up to 6 s
    await sleep(100);
    const now = await eh.windows();
    const hit = now.find((w) => !before.has(w.hwnd) && w.title) ?? now.find((w) => before.has(w.hwnd) && before.get(w.hwnd) !== w.title && (action.kind !== 'url' || BROWSER_PROC.test(w.process)));
    if (hit) { await eh.focus(hit.hwnd).catch(() => {}); return done(true, `"${hit.title}" is up`); }
  }
  // Started, but no window showed or changed (a browser tab can open behind; some apps take longer).
  return done(true, 'started; no new window seen yet');
}

export const _test = { SITES, SEARCH, APPS, unwrap, stripOpen };
