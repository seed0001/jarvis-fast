// The moving background behind the whole window, in the theme's colours (themes.js; Travis, 2026-12-17: industrial,
// no rainbow). Two canvases over the theme's texture (skin.css draws the texture):
//   - glow: a few soft fields in the accent, only as strong as the theme's glow setting,
//   - motion, one of the theme's: signal network (points of light that link up), scanner sweep (a scan line passing
//     down over a grid of nodes that light as it crosses), sparks (welding sparks rising and fading), slow drift (dust
//     in the air), or still.
// It reacts to Jarvis: calmer when they're idle; quicker and brighter while they hear you, think or work (tools, screen
// tasks, projects); a ring goes out from their mark each time they say a sentence and from the mic when they hear a line;
// each thing they do sends a spark, a pulse along the network or an extra sweep, by the motion in use. While music
// plays it moves with the song (music.energy()). Paused while the window is hidden; one still frame for reduced motion.
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const wrap = document.createElement('div');
  wrap.className = 'backdrop';
  wrap.setAttribute('aria-hidden', 'true');
  const fields = document.createElement('canvas'); // drawn small and scaled up: the glow is soft anyway
  fields.className = 'bd-fields';
  const net = document.createElement('canvas');
  net.className = 'bd-net';
  wrap.append(fields, net);
  document.body.prepend(wrap);
  const fx = fields.getContext('2d');
  const nx = net.getContext('2d');

  // ---- colour, from the theme ----
  const hex = (h) => { const n = parseInt(String(h).trim().replace('#', '').padEnd(6, '0').slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
  let T_ = {};
  let accent = [91, 141, 184], accent2 = accent, bgc = [20, 22, 26], light = false, area = accent, areaTo = accent, motion = 'network', speed = 1;
  function readTheme() {
    T_ = window.theme?.current?.() ?? {};
    accent = hex(T_.accent ?? '#5b8db8'); accent2 = hex(T_.accent2 ?? '#9db9d3'); bgc = hex(T_.bg ?? '#16191d');
    light = T_.mode === 'light'; motion = T_.motion ?? 'network'; speed = Number(T_.speed) || 1;
    seed();
  }
  const readArea = () => { const v = getComputedStyle(document.body).getPropertyValue('--area').trim(); areaTo = /^#/.test(v) ? hex(v) : accent; };
  // the "hot" colour of sparks and pulses: the accent lifted toward white (in a light theme, toward the text)
  const hot = (k = 0.45) => mix(area, light ? [20, 24, 30] : [255, 255, 255], k);

  // ---- state: how lively the assistant is ----
  const st = { excite: 0, target: 0, busyUntil: 0, hearUntil: 0, speakUntil: 0, beat: 0 };
  const now = () => performance.now();
  const busy = (ms = 6000) => { st.busyUntil = Math.max(st.busyUntil, now() + ms); };
  const rings = []; // { x, y, r, life }
  function ring(where) {
    const el = where === 'mic' ? document.getElementById('vmic') : where === 'brand' ? document.querySelector('.brand-mark') : null;
    const b = el?.getBoundingClientRect();
    rings.push({ x: b ? b.left + b.width / 2 : W * (0.3 + Math.random() * 0.4), y: b ? b.top + b.height / 2 : H * (0.3 + Math.random() * 0.4), r: 6, life: 1 });
    if (rings.length > 14) rings.shift();
  }

  // ---- the motions ----
  let W = 0, H = 0, dpr = 1;
  let pts = [];       // network points, drift motes
  let pulses = [];    // light running along a network link
  let sparks = [];    // welding sparks
  let scans = [];     // scanner sweeps: { y, v, strong }
  let nodes = [];     // scanner grid nodes { x, y, lit }
  function seed() {
    if (!W) return;
    pts = []; pulses = []; sparks = []; nodes = [];
    if (motion === 'network') {
      const n = Math.round(Math.min(110, Math.max(40, (W * H) / 26000)));
      for (let i = 0; i < n; i++) pts.push({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - 0.5) * 0.25, vy: (Math.random() - 0.5) * 0.25, r: 0.8 + Math.random() * 1.5, k: Math.random() });
    } else if (motion === 'drift') {
      const n = Math.round(Math.min(90, Math.max(30, (W * H) / 30000)));
      for (let i = 0; i < n; i++) pts.push({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - 0.5) * 0.12, vy: -0.05 - Math.random() * 0.12, r: 0.6 + Math.random() * 1.8, k: Math.random() });
    } else if (motion === 'scan') {
      const step = 120;
      for (let x = step; x < W; x += step) for (let y = step; y < H; y += step) nodes.push({ x, y, lit: 0 });
      scans = [{ y: -40, v: 1, strong: false }];
    }
  }
  function size() {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    net.width = Math.round(W * dpr); net.height = Math.round(H * dpr);
    fields.width = Math.max(64, Math.round(W / 6)); fields.height = Math.max(48, Math.round(H / 6));
    seed();
  }
  // Something happened: each motion shows it its own way.
  function event(strength = 1) {
    if (motion === 'network' && pts.length > 1) {
      const a = pts[(Math.random() * pts.length) | 0];
      let best = null, bd = Infinity;
      for (const p of pts) { if (p === a) continue; const d = (p.x - a.x) ** 2 + (p.y - a.y) ** 2; if (d < bd) { bd = d; best = p; } }
      if (best) pulses.push({ a, b: best, t: 0 });
      if (pulses.length > 24) pulses.shift();
    } else if (motion === 'sparks') {
      burst(W * (0.1 + Math.random() * 0.8), H + 4, Math.round(10 * strength));
    } else if (motion === 'scan') {
      if (scans.length < 3) scans.push({ y: -40, v: 3.2, strong: true });
    } else if (motion === 'drift') {
      for (let i = 0; i < 4; i++) pts[(Math.random() * pts.length) | 0].flash = 1;
    }
  }
  function burst(x, y, n) {
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.4, v = 2 + Math.random() * 5;
      sparks.push({ x, y, px: x, py: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, decay: 0.008 + Math.random() * 0.02 });
    }
    if (sparks.length > 260) sparks.splice(0, sparks.length - 260);
  }
  window.backdrop = { ring, event, busy };

  // ---- drawing ----
  let t0 = now(), last = t0, raf = 0;
  const root = document.documentElement;
  let shownEx = '', shownBusy = null, shownSpeak = null;
  function frame(t) {
    raf = 0;
    const dt = Math.min(50, t - last) / 16.7; // in 60 fps frames
    last = t;
    const T = (t - t0) / 1000;
    const music = window.music?.energy?.() ?? 0;
    st.beat += (music - st.beat) * 0.35;
    st.target = t < st.speakUntil ? 0.85 : t < st.busyUntil ? 0.6 : t < st.hearUntil ? 0.35 : 0;
    st.target = Math.max(st.target, Math.min(0.7, st.beat * 1.4));
    st.excite += (st.target - st.excite) * 0.03 * dt;
    const ex = st.excite;
    area = mix(area, areaTo, 0.05 * dt);
    const pace = speed * dt;
    const lineCol = light ? mix(area, [0, 0, 0], 0.25) : area;

    // glow fields (skin.css sets their strength from the theme's glow)
    const fw = fields.width, fh = fields.height;
    fx.clearRect(0, 0, fw, fh);
    const glowCols = [area, accent2, mix(area, bgc, 0.5)];
    for (let i = 0; i < 3; i++) {
      const ph = T * (0.03 + ex * 0.06) * speed * (1 + i * 0.2) + i * 2.1;
      const x = fw * (0.5 + 0.42 * Math.sin(ph * 0.9 + i) * Math.cos(ph * 0.37 + i * 0.6));
      const y = fh * (0.5 + 0.4 * Math.cos(ph * 0.7 + i * 1.3) * Math.sin(ph * 0.29 + i));
      const rad = Math.max(fw, fh) * (0.34 + 0.05 * Math.sin(ph * 1.3) + ex * 0.08 + st.beat * 0.12);
      const a = (i === 0 ? 0.5 : 0.32) + ex * 0.15 + st.beat * 0.15;
      const g = fx.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, rgba(glowCols[i], a)); g.addColorStop(0.55, rgba(glowCols[i], a * 0.3)); g.addColorStop(1, rgba(glowCols[i], 0));
      fx.fillStyle = g; fx.fillRect(0, 0, fw, fh);
    }

    nx.setTransform(dpr, 0, 0, dpr, 0, 0);
    nx.clearRect(0, 0, W, H);

    if (motion === 'network') {
      const go = (0.6 + ex * 2.2 + st.beat * 2) * pace;
      for (const p of pts) {
        p.x += p.vx * go; p.y += p.vy * go;
        if (p.x < -20) p.x = W + 20; else if (p.x > W + 20) p.x = -20;
        if (p.y < -20) p.y = H + 20; else if (p.y > H + 20) p.y = -20;
      }
      const reach = 130 + ex * 40, reach2 = reach * reach, lineA = 0.2 + ex * 0.18;
      nx.lineWidth = 1;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        for (let j = i + 1; j < pts.length; j++) {
          const b = pts[j];
          const d2 = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
          if (d2 > reach2) continue;
          nx.strokeStyle = rgba(lineCol, lineA * (1 - Math.sqrt(d2) / reach));
          nx.beginPath(); nx.moveTo(a.x, a.y); nx.lineTo(b.x, b.y); nx.stroke();
        }
      }
      for (const p of pts) {
        const tw = 0.55 + 0.45 * Math.sin(T * (1.2 + p.k) + p.k * 9);
        nx.fillStyle = rgba(hot(0.2), (0.3 + 0.4 * tw) * (0.7 + ex * 0.5));
        nx.beginPath(); nx.arc(p.x, p.y, p.r * (1 + st.beat * 0.8), 0, 6.283); nx.fill();
      }
      for (let i = pulses.length - 1; i >= 0; i--) {
        const s = pulses[i];
        s.t += 0.028 * pace;
        if (s.t >= 1) { pulses.splice(i, 1); continue; }
        const x = s.a.x + (s.b.x - s.a.x) * s.t, y = s.a.y + (s.b.y - s.a.y) * s.t;
        const g = nx.createRadialGradient(x, y, 0, x, y, 14);
        g.addColorStop(0, rgba(hot(), 0.95)); g.addColorStop(1, rgba(area, 0));
        nx.fillStyle = g; nx.beginPath(); nx.arc(x, y, 14, 0, 6.283); nx.fill();
      }
    } else if (motion === 'scan') {
      // the sweep: a line of light passing down; the grid's nodes light as it crosses them
      if (!scans.length) scans.push({ y: -40, v: 1, strong: false });
      for (let i = scans.length - 1; i >= 0; i--) {
        const s = scans[i];
        s.y += s.v * (1 + ex * 1.5 + st.beat * 2) * pace * 2.2;
        if (s.y > H + 60) { scans.splice(i, 1); if (!scans.some((x) => !x.strong)) scans.push({ y: -40, v: 1, strong: false }); continue; }
        const band = nx.createLinearGradient(0, s.y - 70, 0, s.y + 2);
        band.addColorStop(0, rgba(area, 0)); band.addColorStop(1, rgba(area, s.strong ? 0.22 : 0.12 + ex * 0.08));
        nx.fillStyle = band; nx.fillRect(0, s.y - 70, W, 72);
        nx.fillStyle = rgba(hot(0.3), s.strong ? 0.85 : 0.45 + ex * 0.3);
        nx.fillRect(0, s.y, W, 1.5);
        for (const n of nodes) if (Math.abs(n.y - s.y) < 4) n.lit = Math.max(n.lit, s.strong ? 1 : 0.75);
      }
      for (const n of nodes) {
        n.lit = Math.max(0, n.lit - 0.008 * pace);
        const a = 0.12 + n.lit * 0.8;
        nx.fillStyle = rgba(n.lit > 0.05 ? hot(0.3 * n.lit) : lineCol, a);
        nx.fillRect(n.x - 1.5, n.y - 1.5, 3, 3);
        if (n.lit > 0.05) {
          nx.strokeStyle = rgba(area, n.lit * 0.6); nx.lineWidth = 1;
          nx.beginPath(); nx.moveTo(n.x - 8, n.y); nx.lineTo(n.x + 8, n.y); nx.moveTo(n.x, n.y - 8); nx.lineTo(n.x, n.y + 8); nx.stroke();
        }
      }
    } else if (motion === 'sparks') {
      // a steady trickle, more while they're busy or the music hits
      const rate = (0.15 + ex * 0.8 + st.beat * 2) * pace;
      if (Math.random() < rate) burst(W * Math.random(), H + 4, 1 + ((Math.random() * 3) | 0));
      nx.lineCap = 'round';
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.px = s.x; s.py = s.y;
        s.vy += 0.035 * pace; // gravity pulls them back down
        s.vx *= 0.995; s.vy *= 0.995;
        s.x += s.vx * pace * 1.4; s.y += s.vy * pace * 1.4 - 1.2 * pace;
        s.life -= s.decay * pace;
        if (s.life <= 0 || s.y < -20) { sparks.splice(i, 1); continue; }
        const c = s.life > 0.6 ? hot(0.7) : s.life > 0.3 ? hot(0.3) : area;
        nx.strokeStyle = rgba(c, s.life);
        nx.lineWidth = 1 + s.life * 1.4;
        nx.beginPath(); nx.moveTo(s.px - s.vx * 2.5, s.py - s.vy * 2.5); nx.lineTo(s.x, s.y); nx.stroke();
      }
    } else if (motion === 'drift') {
      for (const p of pts) {
        p.x += (p.vx + Math.sin(T * 0.3 + p.k * 6) * 0.08) * pace * (1 + ex);
        p.y += p.vy * pace * (1 + ex + st.beat * 2);
        if (p.y < -10) { p.y = H + 10; p.x = Math.random() * W; }
        if (p.x < -10) p.x = W + 10; else if (p.x > W + 10) p.x = -10;
        p.flash = Math.max(0, (p.flash ?? 0) - 0.01 * pace);
        const tw = 0.5 + 0.5 * Math.sin(T * (0.8 + p.k) + p.k * 7);
        nx.fillStyle = rgba(p.flash ? hot(0.5) : hot(0.15), 0.12 + tw * 0.25 + ex * 0.15 + (p.flash ?? 0) * 0.6);
        nx.beginPath(); nx.arc(p.x, p.y, p.r * (1 + (p.flash ?? 0)), 0, 6.283); nx.fill();
      }
    }

    // rings: from the mic when they hear, from their mark when they speak
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.r += (3.2 + ex * 2) * dt; r.life -= 0.011 * dt;
      if (r.life <= 0) { rings.splice(i, 1); continue; }
      nx.strokeStyle = rgba(area, 0.5 * r.life);
      nx.lineWidth = 2 * r.life + 0.5;
      nx.beginPath(); nx.arc(r.x, r.y, r.r, 0, 6.283); nx.stroke();
    }

    // on <html>: skin.css reads these (the aurora while busy, the glow while they speak)
    const e2 = ex.toFixed(2);
    if (e2 !== shownEx) { shownEx = e2; root.style.setProperty('--excite', e2); }
    const isBusy = t < st.busyUntil || t < st.speakUntil;
    if (isBusy !== shownBusy) { shownBusy = isBusy; root.classList.toggle('jarvis-busy', isBusy); }
    const isSpeak = t < st.speakUntil;
    if (isSpeak !== shownSpeak) { shownSpeak = isSpeak; root.classList.toggle('jarvis-speaking', isSpeak); }
    schedule();
  }
  // not while the water view covers it (water.js)
  function schedule() { if (!raf && !document.hidden && !reduce.matches && !root.classList.contains('water-on')) raf = requestAnimationFrame(frame); }
  new MutationObserver(() => { last = now(); schedule(); }).observe(root, { attributes: true, attributeFilter: ['class'] });
  function still() { cancelAnimationFrame(raf); raf = 0; frame(now()); } // one frame (schedule() won't go on)

  // ---- what the assistant is doing (the events the window already gets) ----
  // Their name in a heard line (the name their owner gave them, once the window knows it), as a whole word, any case.
  const saysHisName = (text) => {
    if (!window.api?.named) return false;
    const name = window.api.assistant.toLowerCase();
    const at = text.toLowerCase().indexOf(name);
    const letter = (c) => c !== undefined && /[\p{L}\p{N}_]/u.test(c);
    return at >= 0 && !letter(text[at - 1]) && !letter(text[at + name.length]);
  };
  window.api?.on('event', (e) => {
    if (e.kind === 'gui') {
      if (e.phase === 'start' || e.phase === 'line') busy(20_000);
      if (e.phase === 'tools') { busy(20_000); event(1.2); event(); }
      if (e.phase === 'sentence' || e.phase === 'say') { st.speakUntil = now() + 3500; ring('brand'); }
      if (e.phase === 'done' || e.phase === 'error') st.busyUntil = now() + 1500;
    } else if (e.kind === 'screen' || e.kind === 'project') {
      if (e.phase === 'start') busy(30_000);
      event();
    } else if (e.kind === 'log') {
      const r = e.row ?? {};
      if (r.type === 'heard') { if (!r.room) { st.hearUntil = now() + 4000; ring('mic'); if (saysHisName(r.text ?? '')) busy(15_000); } else event(0.5); }
      if (r.type === 'turn') { st.speakUntil = now() + Math.min(9000, 1500 + String(r.text ?? '').length * 45); st.busyUntil = now() + 1000; ring('brand'); }
      if (r.type === 'claim-check' || r.type === 'reflex') event();
    } else if (e.kind === 'activity') {
      event(0.6);
    }
  });
  window.voiceio?.on?.((v) => {
    if (v.state === 'hearing') st.hearUntil = now() + 1500;
    if (v.state === 'sending') busy(8000);
    if (v.state === 'talking') st.speakUntil = now() + 1500;
  });

  window.theme?.on(() => { readTheme(); readArea(); if (reduce.matches) still(); });
  new MutationObserver(readArea).observe(document.body, { attributes: true, attributeFilter: ['style', 'data-area'] });
  addEventListener('resize', () => { size(); if (reduce.matches) still(); });
  document.addEventListener('visibilitychange', () => { last = now(); schedule(); });
  reduce.addEventListener?.('change', () => (reduce.matches ? still() : schedule()));
  readTheme(); size(); readArea(); area = areaTo;
  if (reduce.matches) still(); else schedule();
})();
