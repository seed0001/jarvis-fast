// The link to Jarvis (src/gui-link.js on 127.0.0.1:4662). window.api: get/post, and a live event stream that
// reconnects by itself. window.api.on('online'|'offline'|'event', fn).
(() => {
  const BASE = 'http://127.0.0.1:4662';
  const listeners = { online: new Set(), offline: new Set(), event: new Set(), name: new Set() };
  let token = '';
  let online = null;
  let source = null;

  const emit = (kind, data) => { for (const fn of listeners[kind]) { try { fn(data); } catch (err) { console.error(err); } } };
  function setOnline(v) { if (online === v) return; online = v; emit(v ? 'online' : 'offline'); if (v) learnOwner(); }

  // The owner's name (OWNER_NAME in Jarvis's .env), as the pages show it. Kept from the last time the assistant was online.
  let owner = localStorage.getItem('jarvis-owner') || 'You';
  // The assistant's name (the one their owner gave them in setup), from the same answer. Kept from the last time they were
  // online; until it's known there is no name, only "your assistant". on('name') tells what's drawn to draw again.
  let assistant = localStorage.getItem('assistant-name') || '';
  const called = () => assistant || 'Your assistant';
  async function learnOwner() {
    try {
      const r = await request('GET', '/api/owner');
      if (r.name && r.name !== owner) { owner = r.name; localStorage.setItem('jarvis-owner', owner); }
      const a = String(r.assistant ?? '').trim();
      if (a && a !== assistant) { assistant = a; localStorage.setItem('assistant-name', a); emit('name', a); }
    } catch { /* next time they're online */ }
  }

  async function freshToken() { token = await window.jarvisHost.token(); return token; }

  async function request(method, path, data) {
    if (!token) await freshToken();
    for (let attempt = 0; attempt < 2; attempt++) {
      let res;
      try {
        res = await fetch(BASE + path, { method, headers: { 'X-Jarvis-Token': token, ...(data !== undefined && { 'Content-Type': 'application/json' }) }, body: data !== undefined ? JSON.stringify(data) : undefined });
      } catch {
        setOnline(false);
        throw new Error(`${called()} isn't running`);
      }
      if (res.status === 403 && attempt === 0) { await freshToken(); continue; } // a restart: a new token
      setOnline(true);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `${called()} answered ${res.status}`);
      return body;
    }
    throw new Error(`${called()} turned the window's token down`);
  }

  async function connect() {
    source?.close();
    await freshToken();
    if (!token) { setOnline(false); setTimeout(connect, 3000); return; }
    source = new EventSource(`${BASE}/api/events?token=${encodeURIComponent(token)}`);
    source.onmessage = (m) => { setOnline(true); let e; try { e = JSON.parse(m.data); } catch { return; } emit('event', e); };
    source.onerror = () => { source.close(); source = null; setOnline(false); setTimeout(connect, 3000); };
  }

  // Raw requests for sound: send bytes (the mic) or get bytes back (the assistant's voice).
  async function rawRequest(path, { bytes, data, want = 'json' }) {
    if (!token) await freshToken();
    for (let attempt = 0; attempt < 2; attempt++) {
      let res;
      try {
        res = await fetch(BASE + path, { method: 'POST', headers: { 'X-Jarvis-Token': token, 'Content-Type': bytes ? 'application/octet-stream' : 'application/json' }, body: bytes ?? JSON.stringify(data ?? {}) });
      } catch { setOnline(false); throw new Error(`${called()} isn't running`); }
      if (res.status === 403 && attempt === 0) { await freshToken(); continue; }
      setOnline(true);
      if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.error || `${called()} answered ${res.status}`); }
      return want === 'blob' ? res.blob() : res.json();
    }
    throw new Error(`${called()} turned the window's token down`);
  }

  window.api = {
    get: (path) => request('GET', path),
    post: (path, data = {}) => request('POST', path, data),
    postBytes: (path, bytes) => rawRequest(path, { bytes }),
    postForBlob: (path, data) => rawRequest(path, { data, want: 'blob' }),
    on: (kind, fn) => { listeners[kind].add(fn); return () => listeners[kind].delete(fn); },
    isOnline: () => online,
    get owner() { return owner; },
    // The assistant's name as the pages show it: assistant inside a sentence, Assistant at the start of one or on its own.
    get assistant() { return assistant || 'your assistant'; },
    get Assistant() { return called(); },
    get named() { return Boolean(assistant); },
    // A link the page can hand straight to an <audio> (the token in the address, as the event stream has it).
    mediaUrl: async (path, fresh = false) => { if (!token || fresh) await freshToken(); return `${BASE}${path}?token=${encodeURIComponent(token)}`; },
    start: connect,
  };
})();
