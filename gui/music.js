// Music in the window (Travis, 2026-12-17: "a nice music library for all the songs we've done, along with a player in
// there that ... it's animated whenever we're listening to music"). window.music is shared by the player bar
// (player.js) and the Music pages:
//   the library      every kept song and playlist (GET /api/music), loaded once and on change
//   the call         what Jarvis is playing in the voice call, asked every second while something plays there
//   here             a song played in this window itself, through an <audio> whose sound goes through an analyser
//   levels(n)        the sound right now in n bars, 0 to 1: the analyser's real spectrum for a song playing here, or the
//                    song's sound shape (four bands, 20 a second, worked out by Jarvis from the kept audio) at the call's
//                    position for a song playing in the call, where this window can't hear it
//   cover(song)      the song's own cover, drawn once from its id and its style (no two alike, never orange)
(() => {
  const listeners = new Set();
  const S = { lib: null, call: null, callAt: 0, shapes: new Map(), local: { id: null, list: [], i: -1, shuffle: false, repeat: false } };
  const audio = new Audio();
  audio.crossOrigin = 'anonymous';
  audio.preload = 'auto';
  audio.volume = Number(localStorage.getItem('jarvis-music-volume') ?? 0.8);
  let actx = null, analyser = null, freq = null;

  const emit = () => { const v = view(); for (const fn of listeners) { try { fn(v); } catch (err) { console.error(err); } } };
  const song = (id) => S.lib?.songs.find((s) => s.id === id) ?? null;

  // ---- the library and the call ----
  async function load() {
    const d = await api.get('/api/music');
    S.lib = { songs: d.songs, playlists: d.playlists };
    setCall(d.player);
    emit();
    return S.lib;
  }
  function setCall(p) {
    const was = S.call?.now?.id;
    S.call = p; S.callAt = performance.now();
    if (p?.now && p.now.id !== was) shape(p.now.id);
    if (p?.now && was !== p.now.id && S.lib && !song(p.now.id)) load().catch(() => {}); // a new song made: the library has it
  }
  let pollTimer = null;
  async function poll() {
    clearTimeout(pollTimer);
    try { setCall(await api.get('/api/music/now')); emit(); } catch {}
    pollTimer = setTimeout(poll, S.call?.now || S.call?.making?.length ? 1000 : 5000);
  }
  async function callDo(body) {
    const r = await api.post('/api/music/do', body);
    setCall(r.player);
    if (r.library) S.lib = r.library;
    emit();
    clearTimeout(pollTimer); pollTimer = setTimeout(poll, 800);
    return r.text;
  }
  const callPos = () => {
    const n = S.call?.now;
    if (!n) return 0;
    const p = n.pos + (n.paused ? 0 : (performance.now() - S.callAt) / 1000);
    return n.seconds ? Math.min(n.seconds, p) : p;
  };

  // A song's sound shape, kept: Uint8Arrays per band.
  function shape(id) {
    const have = S.shapes.get(id);
    if (have) return have instanceof Promise ? null : have;
    S.shapes.set(id, api.get(`/api/music/shape/${id}`).then((s) => {
      const r = { perSecond: s.perSecond, bands: s.bands.map((b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0))) };
      S.shapes.set(id, r);
      return r;
    }).catch(() => { S.shapes.delete(id); return null; }));
    return null;
  }

  // ---- here, in the window ----
  function ensureAudio() {
    if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
    actx = new AudioContext();
    analyser = actx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.72;
    actx.createMediaElementSource(audio).connect(analyser);
    analyser.connect(actx.destination);
    freq = new Uint8Array(analyser.frequencyBinCount);
  }
  let retried = false;
  async function start(id) {
    S.local.id = id;
    retried = false;
    audio.src = await api.mediaUrl(`/api/music/audio/${id}`);
    ensureAudio();
    shape(id);
    emit();
    try { await audio.play(); } catch (err) { if (err.name !== 'AbortError') ui.toast(`Couldn't play it: ${err.message}`, true); }
    api.post('/api/music/played', { id }).catch(() => {});
  }
  // Jarvis restarted (a new token): the same song again, from where it was.
  audio.addEventListener('error', async () => {
    if (!S.local.id || retried) return;
    retried = true;
    const at = audio.currentTime;
    audio.src = await api.mediaUrl(`/api/music/audio/${S.local.id}`, true);
    audio.currentTime = at;
    audio.play().catch(() => {});
  });
  function playHere(id, list) {
    const l = S.local;
    l.list = list?.length ? [...list] : [id];
    if (!l.list.includes(id)) l.list.unshift(id);
    l.i = l.list.indexOf(id);
    return start(id);
  }
  function nextHere(auto = false) {
    const l = S.local;
    if (!l.list.length) return;
    if (auto && l.repeat === 'one') { audio.currentTime = 0; audio.play(); return; }
    let i;
    if (l.shuffle && l.list.length > 1) { do i = Math.floor(Math.random() * l.list.length); while (i === l.i); }
    else i = l.i + 1;
    if (i >= l.list.length) { if (auto && !l.repeat) { emit(); return; } i = 0; }
    l.i = i;
    start(l.list[i]);
  }
  function prevHere() {
    const l = S.local;
    if (audio.currentTime > 3 || l.i <= 0) { audio.currentTime = 0; return; }
    l.i -= 1;
    start(l.list[l.i]);
  }
  audio.addEventListener('ended', () => nextHere(true));
  for (const ev of ['play', 'pause', 'loadedmetadata']) audio.addEventListener(ev, emit);
  audio.addEventListener('volumechange', () => localStorage.setItem('jarvis-music-volume', String(audio.volume)));

  // ---- what's on: here first while it plays, then the call, then a song paused here ----
  function active() {
    const here = S.local.id && song(S.local.id);
    if (here && !audio.paused) return { where: 'here', song: here, pos: audio.currentTime, dur: audio.duration || here.seconds, playing: true };
    const n = S.call?.now;
    if (n) return { where: 'call', song: song(n.id) ?? { id: n.id, title: n.title, caption: n.caption, seconds: n.seconds }, pos: callPos(), dur: n.seconds, playing: !n.paused, live: n.live };
    if (here) return { where: 'here', song: here, pos: audio.currentTime, dur: audio.duration || here.seconds, playing: false };
    return null;
  }
  function view() { return { lib: S.lib, call: S.call, local: S.local, active: active(), volume: audio.volume }; }

  const controls = {
    toggle() {
      const a = active();
      if (!a) return;
      if (a.where === 'here') { ensureAudio(); audio.paused ? audio.play() : audio.pause(); }
      else return callDo({ action: a.playing ? 'pause' : 'resume' });
    },
    next() { const a = active(); if (a?.where === 'here') nextHere(); else if (a) return callDo({ action: 'skip' }); },
    prev() { const a = active(); if (a?.where === 'here') prevHere(); },
    seek(sec) { if (active()?.where === 'here') audio.currentTime = sec; },
    stopHere() { audio.pause(); S.local.id = null; S.local.list = []; emit(); },
    setVolume(v) { audio.volume = Math.max(0, Math.min(1, v)); emit(); },
    shuffleHere(on) { S.local.shuffle = on; emit(); },
    repeatHere(mode) { S.local.repeat = mode; emit(); },
    jumpHere(i) { if (S.local.list[i]) { S.local.i = i; start(S.local.list[i]); } },
  };

  // ---- the sound in bars ----
  const smooth = new Map();
  function levels(n) {
    let out = smooth.get(n);
    if (!out) { out = new Float32Array(n); smooth.set(n, out); }
    const a = active();
    const raw = new Float32Array(n);
    if (a?.playing && a.where === 'here' && analyser) {
      analyser.getByteFrequencyData(freq);
      const binHz = actx.sampleRate / analyser.fftSize;
      for (let i = 0; i < n; i++) {
        const lo = 35 * Math.pow(16000 / 35, i / n), hi = 35 * Math.pow(16000 / 35, (i + 1) / n);
        let m = 0;
        for (let b = Math.floor(lo / binHz); b <= Math.max(Math.floor(lo / binHz), Math.ceil(hi / binHz)); b++) m = Math.max(m, freq[b] ?? 0);
        raw[i] = Math.pow(m / 255, 1.5) * (0.85 + 0.35 * (i / n)); // the highs read quieter: lifted a little
      }
    } else if (a?.playing && a.where === 'call') {
      const sh = shape(a.song.id);
      const t = performance.now() / 1000;
      if (sh) {
        const at = a.pos * sh.perSecond, k = Math.floor(at), f = at - k;
        const band = (b) => { const arr = sh.bands[b]; return ((arr[k] ?? 0) * (1 - f) + (arr[k + 1] ?? 0) * f) / 255; };
        const B = [band(0), band(1), band(2), band(3)];
        for (let i = 0; i < n; i++) {
          const x = (i / Math.max(1, n - 1)) * 3, j = Math.min(2, Math.floor(x)), g = x - j;
          const v = B[j] * (1 - g) + B[j + 1] * g;
          raw[i] = Math.min(1, v * (0.78 + 0.22 * Math.sin(t * (5 + (i % 7)) + i * 1.9)));
        }
      } else for (let i = 0; i < n; i++) raw[i] = 0.25 + 0.2 * Math.sin(t * 3 + i * 0.6); // its shape is on the way
    }
    for (let i = 0; i < n; i++) out[i] += (raw[i] - out[i]) * (raw[i] > out[i] ? 0.55 : 0.18);
    return out;
  }
  // How loud the low end is right now (0 to 1): what the covers pulse to.
  function energy() { const l = levels(8); return (l[0] + l[1] + l[2]) / 3; }

  // One drawing loop for every canvas that shows the sound; it sleeps when nothing is playing and all is still.
  const painters = new Set();
  let looping = false;
  function loop() {
    looping = true;
    let moving = Boolean(active()?.playing);
    for (const p of painters) { if (p.canvas.isConnected) { if (p.draw()) moving = true; } else painters.delete(p); }
    if (moving && painters.size) requestAnimationFrame(loop); else looping = false;
  }
  function wake() { if (!looping) requestAnimationFrame(loop); }
  listeners.add(wake);

  // ---- covers ----
  const STYLES = [
    [/meditat|ambient|drift|relax|calm|serene|chill|lo-?fi|sleep|water/i, [192, 214, 168]],
    [/funk|disco|groove|dance|slap|boogie/i, [292, 322, 256]],
    [/dark|abyss|shadow|wreck|doom|grim/i, [252, 342, 218]],
    [/rock|metal|epic|cinematic|orchestral|heroic|anthem/i, [226, 348, 268]],
    [/blues|soul|jazz|slow|smoke|candle|late night|r&b|sultry/i, [266, 234, 328]],
    [/country|tractor|folk|acoustic|banjo|bluegrass/i, [150, 98, 196]],
    [/morning|sunshine|happy|bright|pop|upbeat/i, [198, 164, 300]],
  ];
  const FALLBACK = [[222, 262, 300], [190, 230, 160], [300, 250, 200], [335, 265, 210]];
  const hashOf = (s) => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const noOrange = (h) => { h = ((h % 360) + 360) % 360; return h > 12 && h < 58 ? (h < 35 ? 350 : 75) : h; };
  function colors(s) {
    const h = hashOf(s.id);
    // In the theme's colours (themes.js), unless the theme gives songs their own.
    if (window.theme && !window.theme.current().songColours) return window.theme.songColors(h);
    const base = STYLES.find(([re]) => re.test(`${s.title} ${s.caption}`))?.[1] ?? FALLBACK[h % FALLBACK.length];
    const jit = ((h >> 8) % 21) - 10;
    const [a, b, c] = base.map((x) => noOrange(x + jit));
    return { a: `hsl(${a} 78% 52%)`, b: `hsl(${b} 74% 46%)`, c: `hsl(${c} 85% 70%)`, hues: [a, b, c] };
  }
  const covers = new Map();
  window.theme?.on(() => covers.clear()); // covers are drawn in the theme's colours: drawn again after a change
  function cover(s, size = 320) {
    const key = `${s.id}:${size}`;
    if (covers.has(key)) return covers.get(key);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const col = colors(s), h = hashOf(s.id);
    const lin = g.createLinearGradient(0, 0, size, size);
    lin.addColorStop(0, col.a); lin.addColorStop(1, col.b);
    g.fillStyle = lin; g.fillRect(0, 0, size, size);
    for (let i = 0; i < 3; i++) {
      const x = ((h >> (i * 5)) % 100) / 100 * size, y = ((h >> (i * 7 + 3)) % 100) / 100 * size, r = size * (0.35 + ((h >> (i * 3)) % 30) / 100);
      const rad = g.createRadialGradient(x, y, 0, x, y, r);
      rad.addColorStop(0, i === 1 ? 'rgba(255,255,255,0.45)' : col.c.replace(')', ' / 0.75)'));
      rad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rad; g.fillRect(0, 0, size, size);
    }
    g.strokeStyle = 'rgba(255,255,255,0.28)';
    g.lineWidth = Math.max(1, size / 160);
    const kind = h % 3;
    if (kind === 0) { // waves
      for (let k = 0; k < 7; k++) {
        g.beginPath();
        const y0 = size * (0.3 + k * 0.07), amp = size * (0.03 + (k % 3) * 0.015), fq = 2 + ((h >> k) % 3);
        for (let x = 0; x <= size; x += size / 64) g.lineTo(x, y0 + Math.sin((x / size) * Math.PI * fq + k * 0.7) * amp);
        g.stroke();
      }
    } else if (kind === 1) { // rings
      const cx = size * (0.3 + ((h >> 4) % 40) / 100), cy = size * (0.3 + ((h >> 9) % 40) / 100);
      for (let k = 1; k < 10; k++) { g.beginPath(); g.arc(cx, cy, k * size * 0.07, 0, Math.PI * 2); g.stroke(); }
    } else { // bars, like a level meter
      const n = 18, w = size / n;
      for (let k = 0; k < n; k++) {
        const v = 0.2 + ((hashOf(s.id + k) % 70) / 100);
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.fillRect(k * w + w * 0.2, size - v * size * 0.6, w * 0.6, v * size * 0.6);
      }
    }
    const url = c.toDataURL('image/png');
    covers.set(key, url);
    return url;
  }

  // ---- what a song is, in words ----
  function tags(s) {
    const parts = String(s.caption ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const genre = (parts[0] ?? '').replace(/^(a|an)\s+/i, '');
    const bpm = /(\d{2,3})\s*BPM/i.exec(s.caption ?? '')?.[1];
    return { genre: genre.length > 34 ? `${genre.slice(0, 32)}…` : genre, bpm: bpm ? Number(bpm) : null };
  }
  const GROUPS = [['Chill', STYLES[0][0]], ['Funk & dance', STYLES[1][0]], ['Rock & epic', STYLES[3][0]], ['Slow & soulful', STYLES[4][0]], ['Dark', STYLES[2][0]], ['Country & folk', STYLES[5][0]], ['Bright & morning', STYLES[6][0]]];
  const groupsOf = (s) => GROUPS.filter(([, re]) => re.test(`${s.title} ${s.caption}`)).map(([n]) => n);
  const clock = (sec) => { if (!Number.isFinite(sec)) return '0:00'; const m = Math.floor(sec / 60), x = Math.floor(sec % 60); return `${m}:${String(x).padStart(2, '0')}`; };

  window.music = {
    load, view, on: (fn) => { listeners.add(fn); fn(view()); return () => listeners.delete(fn); },
    playHere, callDo, ...controls, levels, energy, cover, colors, tags, groups: GROUPS.map(([n]) => n), groupsOf, clock, song,
    paint(canvas, draw) { const p = { canvas, draw }; painters.add(p); wake(); return () => painters.delete(p); },
    wake,
  };
  api.on('online', () => { load().catch(() => {}); poll(); });
  api.on('event', (e) => { if (e.kind === 'activity' && e.item?.title === 'Music') { clearTimeout(pollTimer); pollTimer = setTimeout(poll, 500); } });
})();
