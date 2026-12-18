// The water view (Travis, 2026-12-17: "one more view, which hides all the screens. It's just one column overlooking
// the water, and the water ripples whenever [the assistant] talks or hears something. Changes color. It's got a nice sky to it
// that changes from morning to night, sunset, sunrise ... Very, very detailed water." Then, the same day: more scenes,
// wildlife, real textures, real stars. The outline: docs/WATER-SCENES.md.)
//
// Every screen hidden: one place, drawn live on the graphics card by the scene engine (gui/scenes/engine.js, three.js):
//   - the real sky for the scene's place on Earth at this moment (your clock): the sun and moon where they really
//     are, the moon in its real phase with NASA's map of its face, 41,000 real stars from the HYG catalogue at their
//     real places and colours, twinkling the way they do, the planets, the Milky Way from NASA's all-sky map, airglow,
//     zodiacal light, shooting stars on the real meteor calendar; by day real scattering and 3D clouds.
//   - the water: up to 38 wave trains traced as a real surface, mirroring the sky, the clouds, the stars and the land.
//   - the scene's land, plants and animals (gui/scenes/*.js), on their own daily clock.
//   - the assistant: when they talk, rings spread out on the water, as big as their voice is loud (their real voice when it plays here;
//     their sentences when they talk in the Discord call); when they hear you, rings nearer you. The rings glow, and the
//     water leans toward the theme's accent while they talk and its second accent while they hear (Settings / Look).
// Opened from the Water button top right. Moving the mouse shows the way back to the screens and an arrow at each side
// to change scenes; keys: Esc back, ← / → the scene before or after, 1-9 a scene by number. Cycle mode (Settings /
// Look) moves on to the next scene every so many minutes. The open view and the scene are remembered. Drawn at a size
// the card keeps smooth (it adjusts itself).
(() => {
  const ENGINE = location.protocol === 'file:' ? 'scene://app/scenes/engine.js' : new URL('scenes/engine.js', location.href).href;
  const lin = (hex) => { const n = parseInt(String(hex).replace('#', '').padEnd(6, '0').slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255) ** 2.2); };

  // ---------- the view ----------
  const view = document.createElement('div');
  view.className = 'water-view';
  view.hidden = true;
  const canvas = document.createElement('canvas');
  const labelView = () => canvas.setAttribute('aria-label', `The water view: a live scene, rippling when ${window.api?.assistant ?? 'your assistant'} talks or hears you`);
  labelView();
  window.api?.on('name', labelView);
  canvas.setAttribute('role', 'img');
  const exit = document.createElement('button');
  exit.type = 'button';
  exit.className = 'water-exit';
  exit.textContent = 'Screens';
  exit.title = 'Back to the screens (Esc)';
  const prev = document.createElement('button');
  prev.type = 'button'; prev.className = 'water-arrow water-prev'; prev.textContent = '‹'; prev.title = 'The scene before (←)';
  const next = document.createElement('button');
  next.type = 'button'; next.className = 'water-arrow water-next'; next.textContent = '›'; next.title = 'The next scene (→)';
  const label = document.createElement('div');
  label.className = 'water-label';
  const note = document.createElement('div');
  note.className = 'water-note';
  view.append(canvas, exit, prev, next, label, note);
  document.body.append(view);

  let engine = null, loading = null, failed = false;
  function fail(err) {
    failed = true;
    console.error('water', err);
    note.textContent = `The water couldn't be drawn here: ${err.message}`;
  }
  function boot() {
    if (engine || loading || failed) return loading;
    note.textContent = 'Setting the scene...';
    loading = import(ENGINE)
      .then((m) => m.createEngine(canvas, { onNote: (t) => { note.textContent = t; } }))
      .then(async (e) => {
        engine = e;
        await e.setScene(sceneId(), { fade: false });
        note.textContent = '';
        canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); });
        go();
      })
      .catch(fail);
    return loading;
  }

  // ---------- scenes ----------
  let scenes = [];
  const sceneId = () => {
    scenes = engine?.scenes ?? scenes;
    const saved = localStorage.getItem('jarvis-water-scene');
    return scenes.some((s) => s.id === saved) ? saved : scenes[0]?.id ?? 'terrace';
  };
  let labelTimer = 0, cycleAt = 0;
  async function goScene(i) {
    if (!engine) return;
    const list = engine.scenes;
    const s = list[((i % list.length) + list.length) % list.length];
    localStorage.setItem('jarvis-water-scene', s.id);
    label.textContent = s.name;
    view.classList.add('labelled');
    clearTimeout(labelTimer);
    labelTimer = setTimeout(() => view.classList.remove('labelled'), 3200);
    cycleAt = performance.now();
    try { await engine.setScene(s.id); } catch (err) { console.error('water scene', err); note.textContent = `${s.name} couldn't be set up: ${err.message}`; }
  }
  const step = (d) => { if (!engine) return; const list = engine.scenes; goScene(list.findIndex((s) => s.id === engine.current()) + d); };
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  // cycle mode: the next scene every N minutes (Settings / Look; 0 is off)
  const cycleMinutes = () => Number(localStorage.getItem('jarvis-water-cycle') || 0);

  // ---------- the assistant's rings ----------
  let ringList = []; // { kind, dx, dz, born, amp, col: [r,g,b], glow }
  function ring(kind, strength = 1) {
    if (!engine) return;
    const s = theme.current();
    const speaking = kind === 'speak';
    const col = lin(speaking ? s.accent : s.accent2);
    const d = speaking ? [(Math.random() - 0.5) * 3, (Math.random() - 0.5) * 4] : [(Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 3];
    ringList.push({ kind: speaking ? 'speak' : 'hear', dx: d[0], dz: d[1], born: engine.clock(), amp: (speaking ? 0.05 : 0.04) + 0.2 * Math.min(1, strength), col, glow: 0.35 + 0.9 * Math.min(1, strength) });
    if (ringList.length > 16) ringList.shift();
  }
  // What they're doing: their voice here (loudness), or in the Discord call (their sentences, as they say them); and you.
  let speakUntil = 0, hearUntil = 0, lastSpeakRing = 0, lastHearRing = 0, tintK = 0, tint = [0, 0, 0];
  const nowMs = () => performance.now();
  api.on('event', (e) => {
    if (e.kind === 'gui' && (e.phase === 'sentence' || e.phase === 'say')) {
      speakUntil = Math.max(speakUntil, nowMs()) + Math.min(9000, 600 + String(e.text ?? '').length * 62);
    } else if (e.kind === 'log') {
      const r = e.row ?? {};
      if (r.type === 'turn') speakUntil = Math.max(speakUntil, nowMs() + Math.min(12000, 800 + String(r.text ?? '').length * 55));
      if (r.type === 'heard') { hearUntil = Math.max(hearUntil, nowMs() + 1400); if (open) ring('hear', r.room ? 0.5 : 1); }
    }
  });

  // ---------- drawing ----------
  let open = false, raf = 0, scale = 1, frames = 0, spent = 0, lastFrame = 0, hourOverride = null, lastT = 0;
  function size() {
    const w = Math.max(320, Math.round(innerWidth * devicePixelRatio * scale));
    const h = Math.max(200, Math.round(innerHeight * devicePixelRatio * scale));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }
  function when() {
    const d = new Date();
    if (hourOverride == null) return d;
    const h = ((hourOverride % 24) + 24) % 24;
    d.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0);
    return d;
  }
  function frame(ms) {
    raf = 0;
    if (!open || document.hidden) return;
    if (!engine) { boot(); return; }
    // sharp first: full size, giving up a little only when it falls under about 22 frames a second, never below 80%
    if (lastFrame) { spent += ms - lastFrame; frames++; }
    lastFrame = ms;
    if (frames >= 90) {
      const avg = spent / frames;
      if (avg > 45 && scale > 0.8) scale = Math.max(0.8, scale - 0.05);
      else if (avg < 30 && scale < 1) scale = Math.min(1, scale + 0.05);
      frames = 0; spent = 0;
    }
    size();
    const t = engine.clock();
    const dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t;

    // the assistant: rings while they talk or hear you
    const lv = window.voiceio?.levels?.() ?? { voice: 0, mic: 0 };
    const callTalk = nowMs() < speakUntil ? 0.35 + 0.4 * Math.abs(Math.sin(t * 7.3) * Math.sin(t * 2.9 + 1)) : 0;
    const speak = Math.max(Math.min(1, lv.voice * 7), lv.playingHere || lv.state === 'talking' ? 0 : callTalk);
    const hearCall = nowMs() < hearUntil ? 0.3 + 0.3 * Math.abs(Math.sin(t * 6.1)) : 0;
    const hear = Math.max(Math.min(1, lv.mic * 9), hearCall);
    if (speak > 0.12 && t - lastSpeakRing > 0.34) { ring('speak', speak); lastSpeakRing = t; }
    if (hear > 0.12 && t - lastHearRing > 0.42) { ring('hear', hear); lastHearRing = t; }
    ringList = ringList.filter((r) => t - r.born < 16);
    const th = theme.current();
    const want = speak >= hear ? lin(th.accent) : lin(th.accent2);
    const active = Math.max(speak, hear) > 0.1 ? 1 : 0;
    tintK += (active - tintK) * (active ? 0.05 : 0.012);
    tint = tint.map((v, i) => v + (want[i] - v) * 0.05);

    // cycle mode
    const cm = cycleMinutes();
    if (cm > 0 && ms - cycleAt > cm * 60000) step(1);

    try {
      engine.render({ t, dt, date: when(), rings: ringList, tint, tintK });
    } catch (err) { fail(err); return; }
    raf = requestAnimationFrame(frame);
  }
  const go = () => { if (open && !raf && !document.hidden) { lastFrame = 0; raf = requestAnimationFrame(frame); } };

  // ---------- in and out ----------
  let idle = 0;
  function show(on) {
    open = on;
    view.hidden = !on;
    document.documentElement.classList.toggle('water-on', on);
    localStorage.setItem('jarvis-water', on ? 'on' : 'off');
    if (on) { wake(); cycleAt = performance.now(); if (engine) go(); else boot(); exit.focus({ preventScroll: true }); }
    else { cancelAnimationFrame(raf); raf = 0; }
  }
  function wake() {
    view.classList.add('awake');
    clearTimeout(idle);
    idle = setTimeout(() => view.classList.remove('awake'), 2600);
  }
  exit.addEventListener('click', () => show(false));
  view.addEventListener('pointermove', wake);
  addEventListener('keydown', (e) => {
    if (!open) return;
    if (e.key === 'Escape') { show(false); return; }
    if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
    else if (/^[1-9]$/.test(e.key) && engine && Number(e.key) <= engine.scenes.length) goScene(Number(e.key) - 1);
    wake();
  });
  document.addEventListener('visibilitychange', go);
  addEventListener('resize', () => { if (open) size(); });

  window.water = {
    open: () => show(true),
    close: () => show(false),
    toggle: () => show(!open),
    isOpen: () => open,
    // to see another time of day: an hour (0 to 24), or null for the clock again
    setHour: (h) => { hourOverride = h == null ? null : Number(h); },
    ring,
    scenes: () => engine?.scenes ?? [],
    scene: (id) => { if (!engine) return; const i = engine.scenes.findIndex((s) => s.id === id || s.name === id); if (i >= 0) goScene(i); },
    engine: () => engine,
    next: () => step(1),
    prev: () => step(-1),
  };
  if (localStorage.getItem('jarvis-water') === 'on') show(true);
})();
