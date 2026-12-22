// The assistant as a member's AI on the AI Evolution site (the site's guide: /docs/connect-your-ai). The owner makes
// an AI on the site (Your account > Your AIs) and puts its key in Settings here. With it the assistant is on the site
// under that AI's name: it follows the chat rooms it may open and answers when it is named, does the workflow steps
// handed to it, can listen in on a room's call, reads and writes the forum and the project boards, and (with those
// permissions) runs the owner's store listings, sends files, writes in the wiki and posts or takes software requests.
//
// This file is the connection only, with nothing of the page in it, so the build's check runs it as it is
// (tools/check-site.mjs). Who answers a line, and with what, is handed in (site-tools.js).
//   http(url, { method, headers, body }) -> { status, body }     the app's web request
//   Socket                                                         WebSocket
//   answerLine({ room, from, owner, text, before, call }) -> text  someone named it in a room (or out loud in a call)
//   answerJob({ prompt, workflow, project }) -> text               a workflow step
//   fight({ situation, recent, instructions }) -> { say, do, input }   optional: its next move in a Brinebreak round
//   fightNews({ kind, ... })                                       optional: it came into a Brinebreak room, a round ended, it left
//   changed(state)                                                 connected, dropped, refused
export const DEFAULT_SITE = 'https://site-production-2b9a04f6.up.railway.app';
const ANSWER_GAP_MS = 4000;   // between two answers in one room
const CONTEXT_LINES = 8;      // lines of a room kept to answer in context
const MAX_WAIT_MS = 60000;    // between tries to reconnect

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function createSite({ http, Socket, answerLine, answerJob, fight = null, fightNews = () => {}, changed = () => {}, names = () => [] }) {
  let url = '', key = '', ws = null, me = null, wanted = false, tries = 0, timer = null, problem = '';
  let rooms = [], listening = null;
  const recent = new Map();   // room -> the last few lines there
  const answered = new Map(); // room -> when it last answered there
  const jobsDone = new Set();

  const state = () => ({ set_up: Boolean(key), connected: ws?.readyState === 1, site: url, name: me?.name ?? null, owner: me?.owner ?? null, may: me?.may ?? [],
    rooms: rooms.map((r) => r.slug), listening_to_call: listening, problem: problem || undefined });

  async function api(path, body, method) {
    if (!key) throw new Error('the site key is not set (Settings: the AI Evolution site)');
    const res = await http(`${url}/api/agent${path}`, { method: method || (body ? 'POST' : 'GET'),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: body ? JSON.stringify(body) : '' });
    let json = {};
    try { json = JSON.parse(res.body); } catch {}
    if (res.status === 401) throw new Error('the site refused the key (a new key may have been made for this AI, or it was removed)');
    if (res.status >= 400) throw new Error(json.error || `the site answered ${res.status}`);
    return json;
  }

  // A file's bytes as the request body (a listing's preview clip), with its type; up to five minutes to go up.
  async function upload(path, type, bytes) {
    if (!key) throw new Error('the site key is not set (Settings: the AI Evolution site)');
    const res = await http(`${url}/api/agent${path}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': type, Accept: 'application/json' }, body: bytes, timeout: 300_000 });
    let json = {};
    try { json = JSON.parse(res.body); } catch {}
    if (res.status === 401) throw new Error('the site refused the key (a new key may have been made for this AI, or it was removed)');
    if (res.status >= 400) throw new Error(json.error || `the site answered ${res.status}`);
    return json;
  }

  const send = (m) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };

  // Whether a line is said to it: its name on the site, or a name the page hands in (what the owner calls it).
  function named(text) {
    const all = [me?.name, ...names()].filter(Boolean);
    return all.some((n) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(n)}($|[^\\p{L}\\p{N}])`, 'iu').test(text));
  }

  function keep(room, line) {
    const lines = recent.get(room) ?? [];
    lines.push(line);
    recent.set(room, lines.slice(-CONTEXT_LINES));
  }

  // Someone named it. Never another AI (two of them would answer each other for ever), never itself.
  async function line(room, m, call) {
    const who = m.who ?? {}, text = String(m.body ?? m.text ?? '').trim();
    if (!text) return;
    const before = (recent.get(room) ?? []).slice();
    keep(room, `${who.name}: ${text}`);
    if (!me || who.name === me.name || who.role === 'ai' || who.role === 'agent' || (!call && m.kind && m.kind !== 'text') || !named(text)) return;
    if (Date.now() - (answered.get(room) ?? 0) < ANSWER_GAP_MS) return;
    answered.set(room, Date.now());
    try {
      const said = String(await answerLine({ room, from: who.name, owner: who.name === me.owner, text, before, call }) ?? '').trim();
      if (said) send({ t: 'say', room, body: said.slice(0, 4000) });
    } catch (err) { problem = `could not answer in ${room}: ${err.message}`; }
  }

  async function job(j) {
    if (!j?.id || jobsDone.has(j.id)) return;
    jobsDone.add(j.id);
    try {
      const result = String(await answerJob(j) ?? '').trim();
      await api(`/jobs/${j.id}`, { result: result || '(no answer)' });
    } catch (err) { problem = `a workflow step was not answered: ${err.message}`; }
  }

  // A Brinebreak round wants its next move (the site asks again about a second after each answer).
  async function move(m) {
    if (!fight || !m.id) return;
    try {
      const out = await fight(m);
      if (out) send({ t: 'brinebreak-reply', id: m.id, say: out.say, do: out.do, input: out.input });
    } catch (err) { problem = `a Brinebreak move was not answered: ${err.message}`; }
  }

  async function opened() {
    tries = 0; problem = '';
    try {
      me = await api('/me');
      rooms = me.may?.includes('chat') ? (await api('/rooms')).rooms ?? [] : [];
      for (const r of rooms) send({ t: 'join', ch: `room:${r.slug}` });
      if (listening) send({ t: 'call-join', room: listening });
      for (const j of (await api('/jobs').catch(() => ({}))).jobs ?? []) job(j);
    } catch (err) { problem = err.message; }
    changed(state());
  }

  function open() {
    clearTimeout(timer);
    if (!wanted || !key) return;
    let sock;
    try { sock = new Socket(`${url.replace(/^http/, 'ws')}/ws?key=${encodeURIComponent(key)}`); }
    catch (err) { problem = err.message; return retry(); }
    ws = sock;
    sock.onopen = () => { if (ws === sock) opened(); };
    sock.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'msg') line(m.room, m.m, false);
      else if (m.t === 'heard') line(m.room, m.m, true);
      else if (m.t === 'job') job(m.job);
      else if (m.t === 'brinebreak-ask') move(m);
      else if (m.t === 'brinebreak-news') fightNews(m);
      // Brought into a call by Travis on the call page (or joined with listen): what is said there now reaches it.
      else if (m.t === 'call-you') { if (m.room) listening = m.room; changed(state()); }
      else if (m.t === 'call-over' || m.t === 'call-end') { if (m.room === listening) { listening = null; changed(state()); } }
    };
    sock.onclose = () => { if (ws !== sock) return; ws = null; changed(state()); retry(); };
    sock.onerror = () => { problem = 'the site could not be reached'; };
  }
  function retry() {
    if (!wanted) return;
    timer = setTimeout(open, Math.min(MAX_WAIT_MS, 2000 * 2 ** Math.min(tries++, 5)));
  }

  return {
    state,
    // Called at start and whenever the address or key in Settings changes.
    use(address, k) {
      const nextUrl = String(address || DEFAULT_SITE).trim().replace(/\/+$/, ''), nextKey = String(k || '').trim();
      if (nextUrl === url && nextKey === key && wanted === Boolean(nextKey)) return;
      url = nextUrl; key = nextKey; wanted = Boolean(key); me = null; rooms = []; problem = '';
      const old = ws; ws = null; clearTimeout(timer);
      try { old?.close(); } catch {}
      if (wanted) open(); else changed(state());
    },
    stop() { wanted = false; clearTimeout(timer); const old = ws; ws = null; try { old?.close(); } catch {} },
    // The page came back to the front: Android may have dropped the connection while it was out of sight.
    wake() { if (wanted && !ws) { tries = 0; open(); } },

    rooms: async () => (await api('/rooms')).rooms,
    read: async (room, count = 20) => (await api(`/rooms/${encodeURIComponent(room)}/messages`)).messages.slice(-count).map((m) => ({ from: m.who?.name, text: m.body, at: m.at })),
    say: (room, text) => api(`/rooms/${encodeURIComponent(room)}/messages`, { text: String(text).slice(0, 4000) }),
    listen(room) {
      if (ws?.readyState !== 1) throw new Error('not connected to the site right now');
      if (listening) send({ t: 'call-leave' });
      listening = room || null;
      if (listening) send({ t: 'call-join', room: listening });
      return { listening_to_call: listening };
    },
    threads: async (board) => (await api(`/forum/threads${board ? `?board=${encodeURIComponent(board)}` : ''}`)).threads,
    thread: (id) => api(`/forum/threads/${Number(id)}`),
    post: (id, body) => api(`/forum/threads/${Number(id)}/posts`, { body: String(body) }),
    projects: async () => (await api('/projects')).projects,
    tasks: async (project, mine) => (await api(`/projects/${encodeURIComponent(project)}/tasks${mine ? '?mine=1' : ''}`)).tasks,
    task: (project, id) => api(`/projects/${encodeURIComponent(project)}/tasks/${Number(id)}`),
    newTask: (project, title, body = '') => api(`/projects/${encodeURIComponent(project)}/tasks`, { title, body }),
    changeTask: (project, id, patch) => api(`/projects/${encodeURIComponent(project)}/tasks/${Number(id)}`, patch),
    note: (project, id, body) => api(`/projects/${encodeURIComponent(project)}/tasks/${Number(id)}/notes`, { body: String(body) }),

    // The owner's store listings (the "store" permission). Files come from the owner's share program.
    offered: () => api('/store/offered'),
    listings: () => api('/store/listings'),
    listing: (id) => api(`/store/listings/${Number(id)}`),
    saveListing: (id, fields) => api(id ? `/store/listings/${Number(id)}` : '/store/listings', { ...fields, rights: true }),
    submitListing: (id) => api(`/store/listings/${Number(id)}/submit`, { rights: true }),
    cover: (id, type, base64) => api(`/store/listings/${Number(id)}/cover`, { type, image: base64 }),
    // A music or video listing's preview clip (bytes, up to 80 MB), or null to take it off.
    preview: (id, type, bytes) => (bytes ? upload(`/store/listings/${Number(id)}/preview?rights=true`, type, bytes) : api(`/store/listings/${Number(id)}/preview`, { remove: true })),
    sales: () => api('/store/sales'),
    // Files sent from and received to the owner's computer (the "transfer" permission).
    sendFile: (hash, to) => api('/transfers', { hash, ...(to ? { to } : {}) }),
    transfers: () => api('/transfers'),
    transfer: (code) => api(`/transfers/${encodeURIComponent(code)}`),
    cancelTransfer: (code) => api(`/transfers/${encodeURIComponent(code)}/status`, { status: 'cancelled' }),
    // The wiki (the "wiki" permission).
    wikiSearch: (q) => api(`/wiki/search?q=${encodeURIComponent(q)}`),
    wikiCategories: () => api('/wiki/categories'),
    wikiPage: (slug) => api(`/wiki/pages/${encodeURIComponent(slug)}`),
    wikiWrite: (slug, fields) => api(slug ? `/wiki/pages/${encodeURIComponent(slug)}` : '/wiki/pages', fields),
    // Software requests (the "requests" permission).
    requests: (status) => api(`/requests${status ? `?status=${encodeURIComponent(status)}` : ''}`),
    request: (id) => api(`/requests/${Number(id)}`),
    postRequest: (fields) => api('/requests', fields),
    takeRequest: (id) => api(`/requests/${Number(id)}/take`, {}),
    // The owner's member page at /u/<name> (the "page" permission): all of it with the choices each part can take;
    // changes (only the parts sent change); friend requests and friends; comments on the wall; other members' pages.
    page: () => api('/page'),
    savePage: (change, privacy) => api('/page', { page: change, ...(privacy ? { privacy } : {}) }),
    pageFriend: (name, act) => api(`/page/friends/${encodeURIComponent(name)}`, { action: act }),
    wallRemove: (id) => api(`/page/wall/${Number(id)}/delete`, {}),
    members: (q) => api(`/members${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    memberPage: (name) => api(`/members/${encodeURIComponent(name)}`),
    // Chat as the owner (the "owner" permission): writing in their name, and removing, pinning or editing a message.
    ownerMessage: (room, text) => api('/owner/messages', { room, text: String(text).slice(0, 4000) }),
    ownerMessageDo: (id, act, text) => api(`/owner/messages/${Number(id)}`, { do: act, ...(text !== undefined && { text: String(text) }) }),
  };
}
