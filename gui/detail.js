// The window's detail layer, the parts that need code (detail.css styles them and says what the layer is):
//   - the page head: a ruler under the title, a live readout on the right (link, last signal, date and time), and
//     the title decoding into place when the page changes,
//   - the left bar: a rail that slides to the area in use, and a signal trace at the bottom that spikes with every
//     event the assistant sends and goes flat and red when they are down,
//   - a soft light under the pointer, a hairline for how far down the page you are, and cards further down the page
//     rising as they scroll into view.
// It watches what app.js draws (the title, the left bar, the page) and never changes app.js's own elements, apart
// from the title's letters while they decode. Motion is skipped for anyone whose Windows asks for less of it.
(() => {
  const $ = (id) => document.getElementById(id);
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = (tag, cls) => { const n = document.createElement(tag); if (cls) n.className = cls; n.setAttribute('aria-hidden', 'true'); return n; };
  const css = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();

  // ---------------------------------------------------------------- page head: ruler, readout, decoding title
  const head = document.querySelector('.page-head'), title = $('page-title');
  const meta = el('div', 'head-meta');
  const link = el('span', 'head-link'), led = el('i', 'head-led'), linkText = document.createElement('b');
  const signal = el('span'), signalText = document.createElement('b');
  const clock = el('span'), clockText = document.createElement('b');
  link.append(led, linkText); signal.append('Signal ', signalText); clock.append(clockText);
  meta.append(link, signal, clock);
  head.append(el('div', 'head-rule'), meta);

  let online = window.api?.isOnline?.() ?? null, lastSignal = 0;
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n) => String(n).padStart(2, '0');
  function readout() {
    const d = new Date();
    linkText.textContent = online === false ? 'Link down' : online ? 'Link live' : 'Linking';
    meta.classList.toggle('down', online === false);
    const s = lastSignal ? Math.round((Date.now() - lastSignal) / 1000) : null;
    signalText.textContent = s == null ? 'none yet' : s < 2 ? 'now' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
    clockText.textContent = `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} · ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  }
  readout();
  setInterval(readout, 1000);

  // The title decodes: its letters settle left to right out of passing glyphs when the page changes.
  const GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789/<>=+-';
  let want = title.textContent, wrote = null, decoding = 0;
  function decode(to) {
    cancelAnimationFrame(decoding);
    want = to;
    if (reduce() || !to) { wrote = null; return; }
    const t0 = performance.now(), ms = Math.min(520, 220 + to.length * 22);
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms), done = Math.floor(k * to.length);
      let s = to.slice(0, done);
      for (let i = done; i < to.length; i++) s += to[i] === ' ' ? ' ' : GLYPHS[(Math.random() * GLYPHS.length) | 0];
      wrote = k < 1 ? s : to;
      title.textContent = wrote;
      if (k < 1) decoding = requestAnimationFrame(step);
    };
    decoding = requestAnimationFrame(step);
  }
  new MutationObserver(() => {
    const now = title.textContent;
    if (now === wrote || now === want) return; // this script's own letters, or the same page drawn again
    decode(now);
  }).observe(title, { childList: true, characterData: true, subtree: true });

  // ---------------------------------------------------------------- left bar: the rail
  const side = $('sidenav');
  const rail = el('span', 'nav-rail');
  function moveRail() {
    const on = side.querySelector('button[aria-current="true"]');
    if (rail.parentElement !== side) side.append(rail);
    if (!on) { rail.style.opacity = '0'; return; }
    rail.style.opacity = '1';
    rail.style.height = `${on.offsetHeight}px`;
    rail.style.transform = `translateY(${on.offsetTop}px)`;
    const c = on.style.getPropertyValue('--c');
    if (c) rail.style.setProperty('--c', c); else rail.style.removeProperty('--c');
  }
  new MutationObserver((list) => { if (list.some((m) => [...m.addedNodes].some((n) => n !== rail))) requestAnimationFrame(moveRail); }).observe(side, { childList: true });
  window.addEventListener('resize', moveRail);
  requestAnimationFrame(moveRail);

  // ---------------------------------------------------------------- left bar: the signal trace
  // A line running right to left. It idles with a small ripple; each event from the assistant (a turn, a tool, a
  // voice line, a log row) puts a spike on it, bigger for the busier kinds. Down: flat, in the theme's bad colour.
  const pulse = el('div', 'fx-pulse'), pulseTop = el('div', 'fx-pulse-top'), pulseName = document.createElement('span'), pulseState = document.createElement('b');
  const canvas = document.createElement('canvas');
  pulseName.textContent = 'Signal';
  pulseTop.append(pulseName, pulseState); pulse.append(pulseTop, canvas);
  document.querySelector('.body').append(pulse);
  const N = 120;
  const trace = new Float32Array(N); // newest at the end, -1..1
  let kick = 0, events = 0, phase = 0;
  const WEIGHT = { brain: 0.9, screen: 0.8, voice: 0.7, music: 0.5, log: 0.55 };
  function drawTrace() {
    const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const colour = online === false ? css('--bad') : css('--area') || css('--accent');
    g.strokeStyle = css('--line'); g.lineWidth = 1; g.beginPath(); g.moveTo(0, h / 2 + 0.5); g.lineTo(w, h / 2 + 0.5); g.stroke();
    g.beginPath();
    for (let i = 0; i < N; i++) { const x = (i / (N - 1)) * w, y = h / 2 - trace[i] * (h / 2 - 2); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    const fade = g.createLinearGradient(0, 0, w, 0);
    fade.addColorStop(0, 'transparent'); fade.addColorStop(0.35, colour); fade.addColorStop(1, colour);
    g.strokeStyle = fade; g.lineWidth = 1.4; g.lineJoin = 'round'; g.shadowColor = colour; g.shadowBlur = 6; g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = colour; g.beginPath(); g.arc(w - 2, h / 2 - trace[N - 1] * (h / 2 - 2), 2, 0, Math.PI * 2); g.fill();
  }
  function tick() {
    trace.copyWithin(0, 1);
    phase += 0.35;
    let v = online === false ? 0 : Math.sin(phase) * 0.05 + Math.sin(phase * 0.37) * 0.04;
    if (kick > 0.02) { v += kick * (Math.random() > 0.5 ? 1 : -1) * (0.6 + Math.random() * 0.4); kick *= 0.62; } else kick = 0;
    trace[N - 1] = Math.max(-1, Math.min(1, v));
    pulse.classList.toggle('down', online === false);
    pulseState.textContent = online === false ? 'Down' : online ? `${events} in` : 'Linking';
    drawTrace();
  }
  let ticker = 0;
  const run = () => { clearInterval(ticker); if (!document.hidden && !reduce()) ticker = setInterval(tick, 50); else tick(); };
  document.addEventListener('visibilitychange', run);
  window.addEventListener('resize', drawTrace);
  window.theme?.on?.(() => requestAnimationFrame(() => { drawTrace(); moveRail(); }));
  run();

  if (window.api?.on) {
    api.on('online', () => { online = true; readout(); });
    api.on('offline', () => { online = false; readout(); });
    api.on('event', (e) => {
      lastSignal = Date.now(); events++;
      kick = Math.max(kick, WEIGHT[e?.kind] ?? 0.45);
      if (reduce()) tick();
    });
  }

  // ---------------------------------------------------------------- the light under the pointer
  const spot = el('div', 'fx-spot');
  document.body.append(spot);
  let sx = 0, sy = 0, spotRaf = 0;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    sx = e.clientX; sy = e.clientY;
    if (!spotRaf) spotRaf = requestAnimationFrame(() => {
      spotRaf = 0;
      spot.style.setProperty('--mx', `${sx}px`); spot.style.setProperty('--my', `${sy}px`);
      spot.classList.add('on');
    });
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => spot.classList.remove('on'));

  // ---------------------------------------------------------------- how far down the page; cards rising into view
  const center = $('center'), page = $('page');
  const depth = el('div', 'fx-depth');
  document.querySelector('.body').append(depth);
  function showDepth() {
    const room = center.scrollHeight - center.clientHeight;
    depth.classList.toggle('on', room > 40 && center.scrollTop > 4);
    depth.style.transform = `scaleX(${room > 0 ? Math.min(1, center.scrollTop / room) : 0})`;
  }
  center.addEventListener('scroll', showDepth, { passive: true });
  window.addEventListener('resize', showDepth);

  // A card that is out of view when it is first seen rises the first time it scrolls in. One that is drawn already
  // in view is left alone, so pages that redraw every few seconds don't keep moving.
  const first = new WeakSet();
  const watcher = new IntersectionObserver((entries) => {
    for (const en of entries) {
      const n = en.target;
      if (!first.has(n)) { first.add(n); if (en.isIntersecting) { watcher.unobserve(n); continue; } }
      else if (en.isIntersecting) {
        watcher.unobserve(n);
        if (!reduce()) { n.classList.add('fx-seen'); n.addEventListener('animationend', () => n.classList.remove('fx-seen'), { once: true }); }
      }
    }
  }, { root: center, threshold: 0.08 });
  const watched = new WeakSet();
  function watchCards() {
    for (const n of page.querySelectorAll('.card')) { if (!watched.has(n)) { watched.add(n); watcher.observe(n); } }
    showDepth();
  }
  let soon = 0;
  new MutationObserver(() => { if (!soon) soon = requestAnimationFrame(() => { soon = 0; watchCards(); }); }).observe(page, { childList: true, subtree: true });
  watchCards();
})();
