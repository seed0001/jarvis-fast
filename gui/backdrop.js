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
  const tex = document.createElement('canvas'); // the theme's drawn texture (textures.js), when it has one
  tex.className = 'bd-tex';
  wrap.append(tex, fields, net);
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
    paintTex();
  }
  // The drawn texture: painted once for this theme and window size (textures.js); CSS textures leave it empty.
  let texKey = '';
  function paintTex() {
    if (!W || !window.textures) return;
    const drawn = window.textures.names.includes(T_.texture);
    const key = drawn ? [T_.texture, W, H, T_.mode, T_.accent, T_.accent2].join('|') : '';
    if (key === texKey) return;
    texKey = key;
    tex.hidden = !drawn;
    if (drawn) window.textures.paint(tex, T_.texture, { w: W, h: H, dpr: Math.min(2, devicePixelRatio || 1), light, accent, accent2 });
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
    } else if (motion === 'rain') {
      for (let x = 9; x < W; x += 18) pts.push({ x, y: Math.random() * H * 1.4 - H * 0.4, v: 1.2 + Math.random() * 3, len: 6 + ((Math.random() * 16) | 0), k: Math.random(), hot: 0 });
    } else if (motion === 'radar') {
      sweep = Math.random() * 6.283; blips = [];
    } else if (motion === 'flow') {
      const n = Math.round(Math.min(260, Math.max(90, (W * H) / 9000)));
      for (let i = 0; i < n; i++) pts.push(flowMote());
    } else if (motion === 'traffic') {
      // routes that run straight and turn at 45 degrees, like the traces of a board; light runs along them
      const g = 32, DIR = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
      const n = Math.round(Math.min(46, Math.max(16, (W * H) / 60000)));
      for (let i = 0; i < n; i++) {
        let x = Math.round((Math.random() * W) / g), y = Math.round((Math.random() * H) / g), d = ((Math.random() * 4) | 0) * 2, len = 0;
        const path = [[x * g, y * g, 0]];
        for (let k = 0, m = 8 + ((Math.random() * 26) | 0); k < m; k++) {
          if (Math.random() < 0.28) d = (d + (Math.random() < 0.5 ? 1 : 7)) % 8;
          x += DIR[d][0]; y += DIR[d][1]; len += Math.hypot(DIR[d][0], DIR[d][1]) * g; path.push([x * g, y * g, len]);
        }
        pts.push({ path, len, runs: [{ t: Math.random(), v: 0.4 + Math.random() * 0.6 }] });
      }
    } else if (motion === 'warp') {
      const n = Math.round(Math.min(320, Math.max(120, (W * H) / 7000)));
      for (let i = 0; i < n; i++) pts.push({ a: Math.random() * 6.283, d: Math.random(), k: Math.random() });
    } else if (motion === 'tide') {
      const n = Math.round(Math.min(70, Math.max(24, (W * H) / 40000)));
      for (let i = 0; i < n; i++) pts.push({ x: Math.random() * W, y: Math.random() * H, r: 0.8 + Math.random() * 2.6, v: 0.15 + Math.random() * 0.5, k: Math.random() });
      swells = [];
    } else if (motion === 'hexpulse') {
      // the cells of the honeycomb texture (textures.js: radius 24), lit as rings pass through them
      const r = 24, dx = r * 1.5, dy = r * Math.sqrt(3);
      for (let i = -1; i * dx < W + r; i++) for (let j = -1; j * dy < H + dy; j++) nodes.push({ x: i * dx, y: j * dy + (i & 1 ? dy / 2 : 0), lit: 0, k: Math.random() });
      ripples = [];
    }
  }
  let sweep = 0, blips = [], swells = [], ripples = [], rippleAt = 0, shoot = [];
  const flowMote = (x = Math.random() * W, y = Math.random() * H) => ({ x, y, tail: [], k: Math.random(), life: 0.4 + Math.random() * 0.6 });
  function size() {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    net.width = Math.round(W * dpr); net.height = Math.round(H * dpr);
    fields.width = Math.max(64, Math.round(W / 6)); fields.height = Math.max(48, Math.round(H / 6));
    seed();
    paintTex();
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
    } else if (motion === 'rain') {
      for (let i = 0; i < Math.round(7 * strength); i++) { const c = pts[(Math.random() * pts.length) | 0]; if (c) { c.y = -20; c.v = 5 + Math.random() * 3; c.hot = 1; } }
    } else if (motion === 'radar') {
      const a = sweep + 0.15 + Math.random() * 0.5, d = (0.12 + Math.random() * 0.5) * Math.min(W, H);
      blips.push({ x: W * 0.5 + Math.cos(a) * d, y: H * 0.52 + Math.sin(a) * d, life: 0, big: strength > 1 });
      if (blips.length > 40) blips.shift();
    } else if (motion === 'flow') {
      const x = W * (0.15 + Math.random() * 0.7), y = H * (0.15 + Math.random() * 0.7);
      for (let i = 0; i < Math.round(14 * strength); i++) { const m = flowMote(x + (Math.random() - 0.5) * 60, y + (Math.random() - 0.5) * 60); m.hot = 1; pts.push(m); }
      if (pts.length > 420) pts.splice(0, pts.length - 420);
    } else if (motion === 'traffic') {
      for (let i = 0; i < Math.round(3 * strength); i++) { const p = pts[(Math.random() * pts.length) | 0]; if (p && p.runs.length < 5) p.runs.push({ t: 0, v: 1.6 + Math.random(), hot: 1 }); }
    } else if (motion === 'warp') {
      const y = H * (0.1 + Math.random() * 0.5);
      shoot.push({ x: -40, y, vx: 14 + Math.random() * 10, vy: 2 + Math.random() * 4, life: 1 });
      if (shoot.length > 6) shoot.shift();
    } else if (motion === 'tide') {
      swells.push({ x: -200, amp: 14 * strength });
      if (swells.length > 4) swells.shift();
    } else if (motion === 'hexpulse') {
      ripples.push({ x: W * (0.15 + Math.random() * 0.7), y: H * (0.15 + Math.random() * 0.7), r: 0, strong: true });
      if (ripples.length > 6) ripples.shift();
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
    } else if (motion === 'rain') {
      // columns of marks falling, a bright head on each; what they do sends a few down fast
      const go = (1 + ex * 1.6 + st.beat * 2.5) * pace;
      for (const c of pts) {
        c.y += c.v * go;
        c.hot = Math.max(0, c.hot - 0.012 * pace);
        if (c.y - c.len * 14 > H) { c.y = -Math.random() * 200; c.v = 1.2 + Math.random() * 3; c.len = 6 + ((Math.random() * 16) | 0); }
        for (let k = 0; k < c.len; k++) {
          const y = Math.floor((c.y - k * 14) / 14) * 14;
          if (y < -14 || y > H) continue;
          const a = (1 - k / c.len) * (0.14 + ex * 0.12 + c.hot * 0.4);
          nx.fillStyle = k === 0 ? rgba(hot(0.6), 0.6 + c.hot * 0.4) : rgba(c.hot ? hot(0.25) : lineCol, a);
          // each mark a different short stroke, by its place: reads as glyphs without drawing text
          const m = ((y / 14) * 7 + c.x) | 0;
          if (m % 3 === 0) nx.fillRect(c.x - 3, y, 7, 2); else if (m % 3 === 1) nx.fillRect(c.x - 1, y - 3, 2, 8); else { nx.fillRect(c.x - 3, y - 2, 2, 2); nx.fillRect(c.x + 1, y + 2, 3, 2); }
        }
      }
    } else if (motion === 'radar') {
      // the arm goes round; contacts light as it passes and fade behind it
      const cx = W * 0.5, cy = H * 0.52, far = Math.hypot(W, H) / 2;
      sweep = (sweep + (0.012 + ex * 0.02 + st.beat * 0.03) * pace) % 6.283;
      if (nx.createConicGradient) {
        const cg = nx.createConicGradient(sweep - 1.1, cx, cy);
        cg.addColorStop(0, rgba(area, 0)); cg.addColorStop(0.17, rgba(area, 0.2 + ex * 0.12)); cg.addColorStop(0.1751, rgba(area, 0)); cg.addColorStop(1, rgba(area, 0));
        nx.fillStyle = cg; nx.fillRect(0, 0, W, H);
      }
      nx.strokeStyle = rgba(hot(0.4), 0.75); nx.lineWidth = 1.5;
      nx.beginPath(); nx.moveTo(cx, cy); nx.lineTo(cx + Math.cos(sweep) * far, cy + Math.sin(sweep) * far); nx.stroke();
      if (Math.random() < 0.012 * pace) event(0.5);
      for (let i = blips.length - 1; i >= 0; i--) {
        const b = blips[i];
        const at = Math.atan2(b.y - cy, b.x - cx), behind = ((sweep - at) % 6.283 + 6.283) % 6.283;
        if (!b.life && behind < 0.2) b.life = 1;
        if (!b.life) continue;
        b.life -= 0.004 * pace;
        if (b.life <= 0) { blips.splice(i, 1); continue; }
        nx.fillStyle = rgba(hot(0.5), b.life);
        nx.beginPath(); nx.arc(b.x, b.y, b.big ? 4 : 2.6, 0, 6.283); nx.fill();
        nx.strokeStyle = rgba(area, b.life * 0.7); nx.lineWidth = 1;
        nx.beginPath(); nx.arc(b.x, b.y, 6 + (1 - b.life) * 26, 0, 6.283); nx.stroke();
      }
    } else if (motion === 'flow') {
      // motes carried on currents that slowly turn, each drawing the line it has travelled
      const go = (1 + ex * 1.8 + st.beat * 2.2) * pace;
      nx.lineCap = 'round';
      for (let i = pts.length - 1; i >= 0; i--) {
        const p = pts[i];
        const a = Math.sin(p.x * 0.0031 + T * 0.07) * 2.2 + Math.cos(p.y * 0.0037 - T * 0.05) * 2.2 + Math.sin((p.x + p.y) * 0.0012 + T * 0.03) * 1.6;
        p.tail.push(p.x, p.y);
        if (p.tail.length > 36) p.tail.splice(0, 2);
        p.x += Math.cos(a) * (0.9 + p.k * 1.3) * go; p.y += Math.sin(a) * (0.9 + p.k * 1.3) * go;
        p.life -= 0.0022 * pace; p.hot = Math.max(0, (p.hot ?? 0) - 0.008 * pace);
        if (p.life <= 0 || p.x < -30 || p.x > W + 30 || p.y < -30 || p.y > H + 30) { if (pts.length > 260) pts.splice(i, 1); else pts[i] = flowMote(); continue; }
        const n = p.tail.length / 2, al = Math.min(1, p.life * 3) * (0.16 + ex * 0.14 + p.hot * 0.5);
        for (let k = 1; k < n; k++) {
          nx.strokeStyle = rgba(p.hot ? hot(0.4) : (p.k > 0.7 ? accent2 : lineCol), al * (k / n));
          nx.lineWidth = 0.6 + (k / n) * (1 + p.k);
          nx.beginPath(); nx.moveTo(p.tail[k * 2 - 2], p.tail[k * 2 - 1]); nx.lineTo(p.tail[k * 2], p.tail[k * 2 + 1]); nx.stroke();
        }
        nx.fillStyle = rgba(hot(0.5), al * 1.6); nx.beginPath(); nx.arc(p.x, p.y, 1 + p.k, 0, 6.283); nx.fill();
      }
    } else if (motion === 'traffic') {
      // light running along the routes; what they do sends more of it
      const go = (0.5 + ex * 1.4 + st.beat * 2) * pace;
      const at = (p, d) => { const pa = p.path; let k = 1; while (k < pa.length - 1 && pa[k][2] < d) k++; const a = pa[k - 1], b = pa[k], f = b[2] > a[2] ? (d - a[2]) / (b[2] - a[2]) : 0; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; };
      nx.lineJoin = 'round'; nx.lineCap = 'round';
      for (const p of pts) {
        nx.strokeStyle = rgba(lineCol, 0.07 + ex * 0.05); nx.lineWidth = 1;
        nx.beginPath(); p.path.forEach(([x, y], k) => (k ? nx.lineTo(x, y) : nx.moveTo(x, y))); nx.stroke();
        const a0 = p.path[0], a1 = p.path[p.path.length - 1];
        nx.strokeStyle = rgba(lineCol, 0.22); for (const e of [a0, a1]) { nx.beginPath(); nx.arc(e[0], e[1], 3, 0, 6.283); nx.stroke(); }
        for (let i = p.runs.length - 1; i >= 0; i--) {
          const r = p.runs[i];
          r.t += (r.v * 3.4 * go) / Math.max(60, p.len);
          if (r.t >= 1.15) { if (p.runs.length > 1 || r.hot) p.runs.splice(i, 1); else { r.t = -Math.random() * 1.5; } continue; }
          if (r.t < 0) continue;
          const d = Math.min(1, r.t) * p.len;
          for (let k = 0; k < 9; k++) {
            const dd = d - k * 7; if (dd < 0) break;
            const [x, y] = at(p, dd);
            nx.fillStyle = rgba(k === 0 ? hot(0.7) : r.hot ? hot(0.3) : area, (1 - k / 9) * (r.hot ? 0.95 : 0.6));
            nx.beginPath(); nx.arc(x, y, k === 0 ? 2.4 : 1.6 - k * 0.1, 0, 6.283); nx.fill();
          }
          if (r.t > 0.98 && r.t < 1.1) { nx.strokeStyle = rgba(area, (1.15 - r.t) * 5); nx.beginPath(); nx.arc(a1[0], a1[1], 4 + (r.t - 0.98) * 90, 0, 6.283); nx.stroke(); }
        }
        if (!p.runs.length) p.runs.push({ t: -Math.random() * 2, v: 0.4 + Math.random() * 0.6 });
      }
    } else if (motion === 'warp') {
      // stars drifting out from the middle, streaking when they are lively; a shooting star for what they do
      const cx = W * 0.5, cy = H * 0.48, far = Math.hypot(W, H) * 0.6, go = (0.0012 + ex * 0.006 + st.beat * 0.01) * pace;
      nx.lineCap = 'round';
      for (const p of pts) {
        p.d += go * (0.4 + p.d * 2.4) * (0.5 + p.k);
        if (p.d > 1) { p.d = 0.02 + Math.random() * 0.1; p.a = Math.random() * 6.283; }
        const r = p.d * p.d * far, x = cx + Math.cos(p.a) * r, y = cy + Math.sin(p.a) * r;
        const streak = (2 + ex * 60 + st.beat * 50) * p.d;
        const tw = 0.6 + 0.4 * Math.sin(T * (1 + p.k * 2) + p.k * 20);
        nx.strokeStyle = rgba(p.k > 0.8 ? accent2 : hot(0.6), Math.min(1, p.d * 2.2) * (0.35 + 0.5 * tw));
        nx.lineWidth = 0.6 + p.d * 1.8 * (0.5 + p.k);
        nx.beginPath(); nx.moveTo(x - Math.cos(p.a) * streak, y - Math.sin(p.a) * streak); nx.lineTo(x, y); nx.stroke();
      }
      for (let i = shoot.length - 1; i >= 0; i--) {
        const s = shoot[i];
        s.x += s.vx * dt; s.y += s.vy * dt; s.life -= 0.012 * dt;
        if (s.life <= 0 || s.x > W + 80) { shoot.splice(i, 1); continue; }
        const g = nx.createLinearGradient(s.x - s.vx * 9, s.y - s.vy * 9, s.x, s.y);
        g.addColorStop(0, rgba(area, 0)); g.addColorStop(1, rgba(hot(0.8), s.life));
        nx.strokeStyle = g; nx.lineWidth = 2; nx.beginPath(); nx.moveTo(s.x - s.vx * 9, s.y - s.vy * 9); nx.lineTo(s.x, s.y); nx.stroke();
      }
    } else if (motion === 'tide') {
      // long swells crossing the window, lights rising through the water; what they do sends a bigger swell
      const go = (1 + ex * 1.5 + st.beat * 2) * pace;
      for (let i = swells.length - 1; i >= 0; i--) { swells[i].x += 9 * go; if (swells[i].x > W + 400) swells.splice(i, 1); }
      for (let l = 0; l < 7; l++) {
        const y0 = H * (0.14 + l * 0.125), amp = 10 + l * 3 + ex * 14 + st.beat * 20;
        nx.strokeStyle = rgba(l % 3 === 0 ? hot(0.3) : lineCol, 0.2 + ex * 0.12 - l * 0.012); nx.lineWidth = l % 3 === 0 ? 1.6 : 1;
        nx.beginPath();
        for (let x = -10; x <= W + 10; x += 10) {
          let y = y0 + Math.sin(x * 0.0052 + T * (0.5 + l * 0.07) * speed + l * 1.7) * amp + Math.sin(x * 0.013 - T * 0.33 * speed + l) * amp * 0.4;
          for (const s of swells) { const d = (x - s.x) / 180; y -= s.amp * Math.exp(-d * d) * (1 + l * 0.15); }
          if (x < 0) nx.moveTo(x, y); else nx.lineTo(x, y);
        }
        nx.stroke();
      }
      for (const p of pts) {
        p.y -= p.v * go; p.x += Math.sin(T * 0.6 + p.k * 9) * 0.25 * go;
        if (p.y < -10) { p.y = H + 10; p.x = Math.random() * W; }
        const tw = 0.5 + 0.5 * Math.sin(T * (0.7 + p.k) + p.k * 11);
        nx.strokeStyle = rgba(hot(0.3), 0.16 + tw * 0.3 + ex * 0.15); nx.lineWidth = 1;
        nx.beginPath(); nx.arc(p.x, p.y, p.r, 0, 6.283); nx.stroke();
        nx.fillStyle = rgba(hot(0.7), 0.25 + tw * 0.3); nx.beginPath(); nx.arc(p.x - p.r * 0.3, p.y - p.r * 0.3, p.r * 0.25, 0, 6.283); nx.fill();
      }
    } else if (motion === 'hexpulse') {
      // rings going out through the honeycomb, lighting each cell they cross
      if (t > rippleAt) { rippleAt = t + (5200 - ex * 3000) / speed; ripples.push({ x: W * Math.random(), y: H * Math.random(), r: 0, strong: false }); }
      for (let i = ripples.length - 1; i >= 0; i--) { const r = ripples[i]; r.r += (r.strong ? 5 : 2.6) * (1 + ex + st.beat * 2) * pace; if (r.r > Math.hypot(W, H)) ripples.splice(i, 1); }
      const R = 24;
      for (const n of nodes) {
        for (const r of ripples) { const d = Math.abs(Math.hypot(n.x - r.x, n.y - r.y) - r.r); if (d < 26) n.lit = Math.max(n.lit, (1 - d / 26) * (r.strong ? 1 : 0.6) * Math.max(0.15, 1 - r.r / (Math.max(W, H) * 0.9))); }
        const tw = n.k > 0.93 ? 0.25 + 0.25 * Math.sin(T * (0.6 + n.k * 2) + n.k * 40) : 0;
        const a = Math.max(n.lit, tw * (0.5 + ex));
        n.lit = Math.max(0, n.lit - 0.016 * pace);
        if (a < 0.03) continue;
        nx.beginPath();
        for (let k = 0; k < 6; k++) { const an = (k * 6.283) / 6, x = n.x + Math.cos(an) * (R - 3), y = n.y + Math.sin(an) * (R - 3); if (k) nx.lineTo(x, y); else nx.moveTo(x, y); }
        nx.closePath();
        nx.fillStyle = rgba(area, a * 0.22); nx.fill();
        nx.strokeStyle = rgba(hot(0.35), a * 0.9); nx.lineWidth = 1.2; nx.stroke();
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
