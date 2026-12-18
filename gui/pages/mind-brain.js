// Mind / Brain: everything the assistant remembers, drawn as a brain. Every line ever said and every fact kept is one
// point of light in it. Around the brain sit rings, one per group of memories; which groups depends on the lens picked
// on the left (who said it, where, when, what kind of memory, how much it weighs). A group's points sit together in the
// brain, so pointing at a ring lights its region. Pick a ring to read what is in it, pick a point to read that memory,
// or search (by words, or by meaning) and the matches light up. Data: GET /api/memory/map (src/memory.js map()).
(() => {
  const { el, time, toast } = ui;
  const TAU = Math.PI * 2;
  const MAX_POINTS = 14000; // points drawn in the brain; past this the memories are sampled evenly
  const MAX_RINGS = 23; // groups with a ring of their own; the rest share "Everything else"
  // blues, teals and greens only
  const COLOURS = ['#5ab0ff', '#38e1c6', '#7dffb0', '#3d8bff', '#a6f0ff', '#19c2a0', '#c8ff7a', '#2fd0ff', '#8fb8ff', '#52e08a', '#e6f7ff', '#1fa6e0',
    '#9af5d8', '#6f9cff', '#b8f28a', '#45c8d8', '#d4ecff', '#2ee6a8', '#79c7ff', '#a0e86a', '#5fd6ff', '#88ffd9', '#4aa3ff', '#d9ffb0'];
  const REST = '#7f93ad';
  const CAT = { background: 'Background', work: 'Work', preferences: 'Preferences', personal: 'Personal', other: 'Other' };
  const num = (n) => Number(n ?? 0).toLocaleString();
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const DAY = 86400000;
  const dayOf = (t) => Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / DAY); // the day on this PC's clock

  const LENSES = [
    { id: 'who', name: 'Who', hint: 'One ring for each person who spoke, with what is known about them.' },
    { id: 'where', name: 'Where', hint: 'One ring for each place: calls, channels, DMs, this window.' },
    { id: 'when', name: 'When', hint: 'One ring for each stretch of time.' },
    { id: 'kind', name: 'Kind', hint: 'Your words, their replies, the room, notes, and each kind of fact.' },
    { id: 'weight', name: 'Weight', hint: 'How much each memory matters to them.' },
  ];

  function placeOf(w) {
    const s = String(w ?? '');
    if (s.startsWith('voice')) return 'Voice calls';
    if (s.startsWith('DM')) return 'Direct messages';
    if (s === 'window' || s.endsWith(' window')) return 'This window';
    if (s.startsWith('#')) return s;
    return s ? s[0].toUpperCase() + s.slice(1) : 'Elsewhere';
  }

  // A point inside a brain seen from the side: x runs back to front, y up, z left to right.
  // `skin` true: only the surface (the fine mesh the brain is drawn with). False: just under it too (the memories).
  // The winding gaps left empty on the surface are the folds of a real brain; the cerebellum is striped across.
  function brainPoint(rand, skin) {
    for (;;) {
      const x = rand() * 2.3 - 1.2, y = rand() * 2.05 - 1.08, z = rand() * 1.8 - 0.9;
      // the two halves of the cerebrum, with the gap between them
      const bulge = 1 + 0.05 * Math.sin(9 * x + 2 * z) * Math.sin(8 * y + 1.5) + 0.03 * Math.sin(14 * z + 5 * x);
      const r = Math.sqrt((x / 1.0) ** 2 + ((y - 0.12) / 0.7) ** 2 + (z / 0.78) ** 2) / bulge;
      if (r < 1 && y > -0.34 - 0.1 * x && !(Math.abs(z) < 0.035 && y > 0.2)) {
        if (r < (skin ? 0.93 : 0.78)) continue;
        const fold = Math.sin(11 * x + 2.6 * Math.sin(6 * y + 1) + 2 * Math.sin(7 * z)) * Math.sin(9 * y + 2.2 * Math.sin(7 * x) + 3 * z);
        if (Math.abs(fold) < (skin ? 0.15 : 0.1)) continue;
        return [x, y, z];
      }
      // the lobes low on each side
      const t = Math.sqrt(((x - 0.18) / 0.56) ** 2 + ((y + 0.3) / 0.22) ** 2 + ((Math.abs(z) - 0.42) / 0.27) ** 2);
      if (t < 1) {
        if (t < (skin ? 0.88 : 0.7) || Math.abs(Math.sin(13 * x + 3 * Math.sin(9 * y) + 4 * z)) < 0.14) continue;
        return [x, y, z];
      }
      // the cerebellum at the back, underneath
      const c = Math.sqrt(((x + 0.62) / 0.36) ** 2 + ((y + 0.5) / 0.23) ** 2 + (z / 0.5) ** 2);
      if (c < 1) {
        if (c < (skin ? 0.88 : 0.68) || Math.sin(52 * y + 9 * Math.sin(3 * x) + 5 * Math.abs(z)) < -0.3) continue;
        return [x, y, z];
      }
      // the stem going down
      if (y < -0.42 && y > -1.02) {
        const sx = -0.24 + (y + 0.42) * 0.25, d = Math.sqrt((x - sx) ** 2 + z ** 2);
        if (d < 0.1 && (!skin || d > 0.075)) return [x, y, z];
      }
    }
  }
  const angleOf = (x, y) => Math.atan2(y + 0.05, x); // where a point is round the brain's middle, seen from the side

  // The brain's skin, made once: a fine mesh of points on the surface, and a thread from each to its nearest neighbours.
  let SKIN = null;
  function skin() {
    if (SKIN) return SKIN;
    const N = 30000, rand = seeded(7), x = new Float32Array(N), y = new Float32Array(N), z = new Float32Array(N), ang = new Float32Array(N);
    for (let i = 0; i < N; i++) { const p = brainPoint(rand, true); x[i] = p[0]; y[i] = p[1]; z[i] = p[2]; ang[i] = angleOf(p[0], p[1]); }
    const CELL = 0.05, key = (a, b, c) => `${Math.floor(a / CELL)},${Math.floor(b / CELL)},${Math.floor(c / CELL)}`;
    const cells = new Map();
    for (let i = 0; i < N; i++) { const k = key(x[i], y[i], z[i]); (cells.get(k) ?? cells.set(k, []).get(k)).push(i); }
    const edges = [];
    for (let i = 0; i < N; i += 2) { // every other point threads to its two nearest
      let a = -1, b = -1, da = 0.0036, db = 0.0036; // within 0.06
      const cx = Math.floor(x[i] / CELL), cy = Math.floor(y[i] / CELL), cz = Math.floor(z[i] / CELL);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const list = cells.get(`${cx + dx},${cy + dy},${cz + dz}`);
        if (!list) continue;
        for (const j of list) {
          if (j === i) continue;
          const d = (x[i] - x[j]) ** 2 + (y[i] - y[j]) ** 2 + (z[i] - z[j]) ** 2;
          if (d < da) { b = a; db = da; a = j; da = d; } else if (d < db) { b = j; db = d; }
        }
      }
      if (a >= 0) edges.push(i, a);
      if (b >= 0) edges.push(i, b);
    }
    SKIN = { N, x, y, z, ang, edges: new Uint32Array(edges), sx: new Float32Array(N), sy: new Float32Array(N), sd: new Float32Array(N), group: new Uint16Array(N) };
    return SKIN;
  }
  // A soft point of light in one colour, drawn once and stamped for every memory.
  const sprites = new Map();
  function sprite(colour) {
    let s = sprites.get(colour);
    if (s) return s;
    s = document.createElement('canvas'); s.width = s.height = 48;
    const c = s.getContext('2d'), g = c.createRadialGradient(24, 24, 0, 24, 24, 24);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.16, colour); g.addColorStop(0.45, `${colour}66`); g.addColorStop(1, `${colour}00`);
    c.fillStyle = g; c.fillRect(0, 0, 48, 48);
    sprites.set(colour, s);
    return s;
  }
  // the same brain every time
  function seeded(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  window.pages ??= {};
  window.pages['Mind/Brain'] = {
    fill: true,
    mount(root) {
      let data = null, recs = [], groups = [], ringOrder = [], lens = localStorage.getItem('jarvis-brain-lens') || 'who';
      if (!LENSES.some((l) => l.id === lens)) lens = 'who';
      let pSize, byGroup = [], skinBy = [], edgeBy = []; // each light's size; each group's points, skin and threads
      let P = 0, bx, by, bz, pGroup, pRec, px, py, pd; // the points: place in the brain, group, memory, and where they are on screen
      let hover = -1, picked = -1, hoverPoint = -1; // group pointed at, group picked, point pointed at
      let hits = null; // Set of record indexes a search found
      let yaw = 0.35, pitch = 0.1, zoom = 1, spin = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      let W = 0, H = 0, raf = 0, alive = true, drag = null, t0 = performance.now();
      const stars = Array.from({ length: 420 }, () => [Math.random(), Math.random(), Math.random() ** 3 * 1.6 + 0.35, Math.random() * TAU]);

      // ---- the page ----
      const canvas = el('canvas.brain-canvas', { 'aria-label': 'Their memory, drawn as a brain' });
      const ctx = canvas.getContext('2d');
      const tip = el('div.brain-tip', { hidden: true });

      const lensBtns = LENSES.map((l) => el('button.brain-chip', { type: 'button', text: l.name, title: l.hint, 'aria-pressed': String(l.id === lens), onclick: () => setLens(l.id) }));
      const lensHint = el('p.brain-hint');
      const big = el('div.brain-big');
      const bigSub = el('div.brain-sub');
      const tiles = el('div.brain-tiles');
      const spark = el('canvas.brain-spark', { width: 440, height: 80, 'aria-hidden': 'true' });
      const sparkCap = el('div.brain-sub');
      const weights = el('div.brain-weights');
      const left = el('aside.brain-panel.brain-left', { 'aria-label': 'Brain overview' },
        el('div.brain-title', {}, el('strong', { text: 'Brain overview' }), el('span', { text: 'live memory' })),
        el('div.brain-chips', { role: 'group', 'aria-label': 'Group memories by' }, ...lensBtns), lensHint,
        big, bigSub, tiles, spark, sparkCap, weights);

      const detail = el('div.brain-detail');
      const right = el('aside.brain-panel.brain-right', { 'aria-label': 'What is picked' }, detail);

      let how = 'words';
      const q = el('input.brain-q', { type: 'search', placeholder: 'Search the brain…', 'aria-label': 'Search their memory' });
      const howBtns = ['words', 'meaning'].map((h) => el('button.brain-chip', { type: 'button', text: h === 'words' ? 'By words' : 'By meaning', 'aria-pressed': String(h === how),
        onclick: () => { how = h; howBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['words', 'meaning'][i] === how))); if (q.value.trim()) search(); } }));
      const clearBtn = el('button.brain-chip', { type: 'button', text: 'Clear', hidden: true, onclick: () => { q.value = ''; hits = null; clearBtn.hidden = true; showOverview(); } });
      q.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); if (e.key === 'Escape') clearBtn.click(); });
      const bar = el('div.brain-search', {}, q, ...howBtns, clearBtn);

      const spinBtn = el('button.brain-chip', { type: 'button', text: spin ? 'Hold still' : 'Turn', onclick: () => { spin = !spin; spinBtn.textContent = spin ? 'Hold still' : 'Turn'; } });
      const tools = el('div.brain-tools', {},
        spinBtn,
        el('button.brain-chip', { type: 'button', text: 'Reset view', onclick: () => { yaw = 0.35; pitch = 0.1; zoom = 1; } }),
        el('button.brain-chip', { type: 'button', text: 'Refresh', onclick: () => load().catch((e) => toast(e.message, true)) }));
      left.append(tools);
      const foot = el('div.brain-foot');
      const stage = el('div.brain-page', {}, canvas, left, right, bar, foot, tip);
      root.append(stage);

      // ---- the memories, and how a lens groups them ----
      function keyOf(r, spans) {
        if (lens === 'who') return r.who;
        if (lens === 'where') return r.fact ? 'What they know' : placeOf(r.where);
        if (lens === 'when') return spans(r.at);
        if (lens === 'kind') {
          if (r.fact) return `Facts · ${CAT[r.cat] ?? 'Other'}`;
          return r.role === 'user' ? `${data.owner}'s words` : r.role === 'assistant' ? `${data.assistant}'s replies` : r.role === 'room' ? 'The room' : 'Notes';
        }
        if (r.fact) return r.prot ? 'In your own words' : r.conf >= 0.7 ? 'Sure facts' : 'Fading facts';
        return r.imp == null ? 'Not weighed yet' : r.imp >= 0.8 ? 'Vital' : r.imp >= 0.6 ? 'Important' : r.imp >= 0.4 ? 'Ordinary' : 'Passing';
      }
      // days while there are few of them, then weeks, then months
      function spanner() {
        const days = new Set(recs.map((r) => dayOf(r.at))).size;
        const d = (t, o) => new Date(t).toLocaleDateString([], o);
        if (days <= MAX_RINGS) return (t) => d(t, { weekday: 'short', month: 'short', day: 'numeric' });
        if (days <= MAX_RINGS * 7) return (t) => { const a = new Date(t); a.setDate(a.getDate() - a.getDay()); return `Week of ${d(a, { month: 'short', day: 'numeric' })}`; };
        return (t) => d(t, { month: 'long', year: 'numeric' });
      }

      function build() {
        const spans = spanner();
        const by = new Map();
        recs.forEach((r, i) => { const k = keyOf(r, spans) || 'Unknown'; (by.get(k) ?? by.set(k, []).get(k)).push(i); });
        let list = [...by].map(([name, idx]) => ({ name, idx }));
        if (lens === 'when') list.sort((a, b) => recs[a.idx[0]].at - recs[b.idx[0]].at); else list.sort((a, b) => b.idx.length - a.idx.length);
        if (list.length > MAX_RINGS) {
          const keep = lens === 'when' ? list.slice(-MAX_RINGS) : list.slice(0, MAX_RINGS);
          const rest = list.filter((g) => !keep.includes(g));
          list = [...keep, { name: lens === 'when' ? 'Earlier' : 'Everything else', idx: rest.flatMap((g) => g.idx), rest: rest.length }];
        }
        groups = list.map((g, i) => {
          g.idx.sort((a, b) => recs[b].at - recs[a].at); // newest first
          const n = g.idx.length, dots = [];
          const shown = Math.min(n, 520), rings = Math.max(1, Math.min(9, Math.round(Math.sqrt(shown / 6))));
          for (let j = 0, left = shown; j < rings; j++) {
            const share = j === rings - 1 ? left : Math.round(shown * (j + 1) / (rings * (rings + 1) / 2));
            left -= share;
            for (let k = 0; k < share; k++) dots.push([(k / share) * TAU + j * 0.4, 0.32 + 0.68 * (j + 1) / rings, j]);
          }
          return { ...g, n, dots, colour: g.rest ? REST : COLOURS[i % COLOURS.length], first: recs[g.idx[n - 1]].at, last: recs[g.idx[0]].at, cx: 0, cy: 0, cz: 0, x: 0, y: 0, r: 0 };
        });
        // Round the brain the big rings and the small ones alternate (by time, they go in order).
        const idx = groups.map((_, i) => i);
        ringOrder = lens === 'when' ? idx : idx.map((_, k) => (k % 2 ? idx[idx.length - 1 - (k >> 1)] : idx[k >> 1]));
        place();
        hover = -1; picked = -1; hoverPoint = -1;
      }

      // Each group gets its own slice of the brain: the points are sorted round the brain's middle and handed out in
      // order, group after group, so a group's memories sit together.
      function place() {
        const n = recs.length;
        P = Math.min(n, MAX_POINTS);
        const rand = seeded(20261218);
        const pool = Array.from({ length: P }, () => brainPoint(rand, false));
        pool.sort((a, b) => angleOf(a[0], a[1]) - angleOf(b[0], b[1]));
        bx = new Float32Array(P); by = new Float32Array(P); bz = new Float32Array(P);
        px = new Float32Array(P); py = new Float32Array(P); pd = new Float32Array(P);
        pGroup = new Uint16Array(P); pRec = new Int32Array(P);
        const order = [];
        groups.forEach((g, gi) => { for (const i of g.idx) order.push([gi, i]); g.cx = g.cy = g.cz = 0; g.pts = 0; });
        for (let i = 0; i < P; i++) {
          const [gi, ri] = order[Math.floor(i * n / P)];
          const [x, y, z] = pool[i];
          bx[i] = x; by[i] = y; bz[i] = z; pGroup[i] = gi; pRec[i] = ri;
          const g = groups[gi]; g.cx += x; g.cy += y; g.cz += z; g.pts++;
        }
        for (const g of groups) if (g.pts) { g.cx /= g.pts; g.cy /= g.pts; g.cz /= g.pts; }
        for (const r of recs) r.point = -1;
        for (let i = 0; i < P; i++) recs[pRec[i]].point = i;
        // how big each memory's light is: by its weight (a fact: by how sure it is)
        pSize = new Float32Array(P);
        for (let i = 0; i < P; i++) { const r = recs[pRec[i]], w = r.fact ? (r.prot ? 1 : r.conf) : r.imp ?? 0.4; pSize[i] = 3.2 + 6.5 * w * w; }
        // each group's points, and the part of the skin that is its region (the skin point's place round the middle
        // falls in the slice where that group's memories are)
        byGroup = groups.map(() => []);
        for (let i = 0; i < P; i++) byGroup[pGroup[i]].push(i);
        const starts = [], owner = [];
        for (let i = 0; i < P; i++) if (!i || pGroup[i] !== pGroup[i - 1]) { starts.push(angleOf(bx[i], by[i])); owner.push(pGroup[i]); }
        const sk = skin();
        skinBy = groups.map(() => []); edgeBy = groups.map(() => []);
        for (let i = 0; i < sk.N; i++) {
          let lo = 0, hi = starts.length - 1;
          while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= sk.ang[i]) lo = mid; else hi = mid - 1; }
          sk.group[i] = owner[lo]; skinBy[owner[lo]].push(i);
        }
        for (let e = 0; e < sk.edges.length; e += 2) edgeBy[sk.group[sk.edges[e]]].push(e);
      }

      async function load() {
        const m = await api.get('/api/memory/map');
        data = m;
        recs = [
          ...m.lines.map(([id, at, role, who, where, imp, size, text]) => ({ id, at, role, who: who || 'Unknown', where, imp, size, text, fact: false })),
          ...m.facts.map(([id, at, person, cat, conf, prot, text]) => ({ id, at, who: person, cat, conf, prot: Boolean(prot), text, size: text.length, fact: true })),
        ];
        build();
        drawLeft();
        if (hits) hits = null, clearBtn.hidden = true;
        showOverview();
      }

      function setLens(id) {
        lens = id; localStorage.setItem('jarvis-brain-lens', id);
        lensBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(LENSES[i].id === id)));
        build(); drawLeft(); showOverview();
      }

      // ---- the left panel ----
      function drawLeft() {
        const s = data.stats, lines = recs.filter((r) => !r.fact), facts = recs.filter((r) => r.fact);
        lensHint.textContent = LENSES.find((l) => l.id === lens).hint;
        big.textContent = num(s.lines);
        bigSub.textContent = `lines remembered${s.first ? ` since ${new Date(s.first).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}`;
        const people = new Set(recs.map((r) => r.who)).size;
        const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '0%');
        const tile = (v, label) => el('div.brain-tile', {}, el('b', { text: v }), el('span', { text: label }));
        tiles.replaceChildren(tile(num(facts.length), 'facts kept'), tile(num(people), 'people'), tile(pct(s.scored, s.lines), 'weighed'), tile(pct(s.embedded, s.lines), 'searchable by meaning'));
        // lines a day
        const perDay = new Map();
        for (const r of lines) { const d = dayOf(r.at); perDay.set(d, (perDay.get(d) ?? 0) + 1); }
        const d0 = Math.min(...perDay.keys()), d1 = Math.max(...perDay.keys());
        const series = perDay.size ? Array.from({ length: d1 - d0 + 1 }, (_, i) => perDay.get(d0 + i) ?? 0) : [];
        const c = spark.getContext('2d'), w = spark.width, h = spark.height, top = Math.max(1, ...series);
        c.clearRect(0, 0, w, h);
        if (series.length) {
          const step = w / Math.max(1, series.length), bw = Math.max(2, step - 3);
          c.fillStyle = '#38e1c6';
          series.forEach((v, i) => { const bh = Math.max(v ? 2 : 0, (v / top) * (h - 6)); c.fillRect(i * step + (step - bw) / 2, h - bh, bw, bh); });
        }
        sparkCap.textContent = series.length ? `lines a day · ${series.length} day${series.length === 1 ? '' : 's'} · most ${num(top)}` : '';
        const band = (name, n, cls) => el('div.brain-weight', {}, el(`i.${cls}`), el('b', { text: num(n) }), el('span', { text: name }));
        const scored = lines.filter((r) => r.imp != null);
        weights.replaceChildren(
          band('Vital', scored.filter((r) => r.imp >= 0.8).length, 'w1'), band('Important', scored.filter((r) => r.imp >= 0.6 && r.imp < 0.8).length, 'w2'),
          band('Ordinary', scored.filter((r) => r.imp >= 0.4 && r.imp < 0.6).length, 'w3'), band('Passing', scored.filter((r) => r.imp < 0.4).length, 'w4'));
        foot.textContent = `${groups.length} rings · ${num(recs.length)} memories${data.more ? ` · the newest ${num(m_lines())} lines shown, ${num(data.more)} older` : ''}${recs.length > P ? ` · ${num(P)} points drawn` : ''}`;
      }
      const m_lines = () => data.lines.length;

      // ---- the right panel ----
      const head = (title, sub, colour) => el('div.brain-dhead', {}, colour ? el('i.brain-dot', { style: `background:${colour}` }) : null, el('div', {}, el('strong', { text: title }), el('span', { text: sub })));
      const recLine = (r) => (r.fact ? `${r.who} · ${CAT[r.cat] ?? 'Other'} fact` : `${r.who} · ${time(r.at)}`);
      function recRow(i) {
        const r = recs[i];
        return el('button.brain-rec', { type: 'button', onclick: () => showRecord(i), onmouseenter: () => { hoverPoint = r.point; }, onmouseleave: () => { hoverPoint = -1; } },
          el('span.brain-rmeta', { text: recLine(r) }), el('span.brain-rtext', { text: cut(r.text, 150) }));
      }
      function listOf(idx, box, from = 0) {
        const more = box.querySelector('.brain-more'); more?.remove();
        box.append(...idx.slice(from, from + 60).map(recRow));
        if (idx.length > from + 60) box.append(el('button.brain-more', { type: 'button', text: `Show more (${num(idx.length - from - 60)} left)`, onclick: () => listOf(idx, box, from + 60) }));
      }
      function showOverview() {
        picked = -1;
        const rows = groups.map((g, gi) => el('button.brain-grow', { type: 'button', onclick: () => showGroup(gi), onmouseenter: () => { hover = gi; }, onmouseleave: () => { hover = -1; } },
          el('i.brain-dot', { style: `background:${g.colour}` }), el('span.brain-gname', { text: g.name }), el('span.brain-gn', { text: num(g.n) })));
        detail.replaceChildren(head(`${data.assistant}'s memory`, 'Pick a ring or a point of light, or search below.'), el('div.brain-list', {}, ...rows));
      }
      function showGroup(gi) {
        const g = groups[gi];
        picked = gi;
        const day = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
        const box = el('div.brain-list');
        detail.replaceChildren(
          el('button.brain-back', { type: 'button', text: '← All rings', onclick: showOverview }),
          head(g.name, `${num(g.n)} ${g.n === 1 ? 'memory' : 'memories'} · ${day(g.first) === day(g.last) ? day(g.first) : `${day(g.first)} to ${day(g.last)}`}${g.rest ? ` · ${g.rest} smaller groups` : ''}`, g.colour), box);
        listOf(g.idx, box);
      }
      async function showRecord(i) {
        const r = recs[i];
        const gi = r.point >= 0 ? pGroup[r.point] : groups.findIndex((g) => g.idx.includes(i));
        const g = groups[gi];
        picked = gi; hoverPoint = -1;
        const body = el('div.brain-full', { text: r.text });
        const facts = r.fact
          ? [['Kind', `${CAT[r.cat] ?? 'Other'} fact about ${r.who}`], ['Kept', time(r.at)], ['Sureness', r.prot ? 'In your own words: never fades' : r.conf.toFixed(2)]]
          : [['Who', r.who], ['When', time(r.at)], ['Where', placeOf(r.where)], ['Weight', r.imp == null ? 'Not weighed yet' : r.imp.toFixed(2)]];
        detail.replaceChildren(
          el('button.brain-back', { type: 'button', text: `← ${cut(g?.name ?? 'Back', 28)}`, onclick: () => (g ? showGroup(gi) : showOverview()) }),
          head(r.fact ? 'A fact they keep' : 'A line they remember', recLine(r), g?.colour),
          el('dl.brain-facts', {}, ...facts.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])), body);
        marked = i;
        if (!r.fact && r.size > r.text.length) {
          try { const full = (await api.get(`/api/memory/line?id=${encodeURIComponent(r.id)}`)).line; if (full && marked === i) body.textContent = full.text; } catch { /* the start of it is shown */ }
        }
      }
      let marked = -1; // the memory open on the right, ringed in the brain

      async function search() {
        const text = q.value.trim();
        if (!text) return;
        detail.replaceChildren(head('Searching…', how === 'meaning' ? 'By meaning, on this PC.' : 'By words.'));
        try {
          const r = await api.get(`/api/memory/search?q=${encodeURIComponent(text)}&how=${how}`);
          const at = new Map(recs.map((x, i) => [x.id, i]));
          const found = r.lines.map((l) => at.get(l.id)).filter((i) => i != null);
          hits = new Set(found); picked = -1; marked = -1; clearBtn.hidden = false;
          const box = el('div.brain-list');
          detail.replaceChildren(head(`"${cut(text, 30)}"`, `${r.lines.length} found${r.lines.length > found.length ? ` · ${r.lines.length - found.length} older than the map` : ''} · lit in the brain`), box);
          if (found.length) listOf(found, box); else box.append(el('p.brain-hint', { text: 'Nothing found.' }));
        } catch (err) { detail.replaceChildren(head('Search failed', err.message)); }
      }

      // ---- drawing ----
      function size() {
        const r = stage.getBoundingClientRect(), dpr = Math.min(3, devicePixelRatio || 1); // every pixel the screen has
        W = Math.max(300, r.width); H = Math.max(240, r.height);
        canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      function frame(now) {
        if (!alive) return;
        raf = requestAnimationFrame(frame);
        if (!W || document.hidden) return;
        const t = (now - t0) / 1000;
        ctx.clearRect(0, 0, W, H);
        // space
        const sky = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, Math.max(W, H) * 0.75);
        sky.addColorStop(0, '#0d2444'); sky.addColorStop(0.55, '#081a33'); sky.addColorStop(1, '#040d1c');
        ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
        // two faint clouds of light, and the stars
        for (const [fx, fy, fr, col] of [[0.3, 0.28, 0.5, '#1a5fb466'], [0.72, 0.74, 0.55, '#0e7c8655']]) {
          const cloud = ctx.createRadialGradient(W * fx, H * fy, 0, W * fx, H * fy, Math.max(W, H) * fr);
          cloud.addColorStop(0, col); cloud.addColorStop(1, '#00000000');
          ctx.globalAlpha = 0.5; ctx.fillStyle = cloud; ctx.fillRect(0, 0, W, H);
        }
        for (const [sx, sy, sr, ph] of stars) { ctx.globalAlpha = 0.2 + 0.35 * (0.5 + 0.5 * Math.sin(t * 0.6 + ph)) * sr; ctx.fillStyle = sr > 1.2 ? '#ffffff' : '#bfe0ff'; ctx.beginPath(); ctx.arc(sx * W, sy * H, sr * 0.55, 0, TAU); ctx.fill(); }
        ctx.globalAlpha = 1;
        if (!data || !P) { ctx.fillStyle = '#9fb8d6'; ctx.font = '15px "Segoe UI", sans-serif'; ctx.textAlign = 'center'; ctx.fillText(data ? 'Nothing remembered yet.' : 'Opening their memory…', W / 2, H / 2); return; }

        // the room left between the panels
        const wide = W > 980;
        const L = wide ? left.offsetWidth + 28 : 12, R = wide ? W - right.offsetWidth - 28 : W - 12;
        const cx = (L + R) / 2, cy = (H - 54) / 2 + 4;
        const orbitX = Math.max(120, (R - L) / 2 - 128), orbitY = Math.max(100, (H - 54) / 2 - 100);
        const S = Math.min(orbitX * 0.78, orbitY * 0.84) * zoom;

        if (spin && !drag) yaw = 0.35 + 0.55 * Math.sin(t * 0.18);
        const cyaw = Math.cos(yaw), syaw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
        const proj = (x, y, z) => { const X = x * cyaw + z * syaw, Z = -x * syaw + z * cyaw; return [cx + X * S, cy - (y * cp - Z * sp) * S, Z * cp + y * sp]; };
        for (let i = 0; i < P; i++) {
          const x = bx[i], y = by[i], z = bz[i], X = x * cyaw + z * syaw, Z = -x * syaw + z * cyaw;
          px[i] = cx + X * S; py[i] = cy - (y * cp - Z * sp) * S; pd[i] = Z * cp + y * sp;
        }
        const sk = skin();
        for (let i = 0; i < sk.N; i++) {
          const x = sk.x[i], y = sk.y[i], z = sk.z[i], X = x * cyaw + z * syaw, Z = -x * syaw + z * cyaw;
          sk.sx[i] = cx + X * S; sk.sy[i] = cy - (y * cp - Z * sp) * S; sk.sd[i] = Z * cp + y * sp;
        }

        // rings of orbit round the brain, with tick marks, turning slowly
        ctx.strokeStyle = '#5ab0ff';
        for (const [k, dash, dir] of [[0.86, [2, 9], 1], [1.0, [1, 5], -1], [1.13, [14, 10], 1]]) {
          ctx.globalAlpha = 0.16; ctx.lineWidth = 0.8; ctx.setLineDash(dash); ctx.lineDashOffset = t * 6 * dir;
          ctx.beginPath(); ctx.ellipse(cx, cy, orbitX * k, orbitY * k, 0, 0, TAU); ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.3; ctx.lineWidth = 1; ctx.beginPath();
        for (let k = 0; k < 120; k++) {
          const a = (k / 120) * TAU + t * 0.01, long = k % 10 === 0 ? 9 : k % 5 === 0 ? 6 : 3;
          ctx.moveTo(cx + Math.cos(a) * orbitX * 0.86, cy + Math.sin(a) * orbitY * 0.86);
          ctx.lineTo(cx + Math.cos(a) * (orbitX * 0.86 - long), cy + Math.sin(a) * (orbitY * 0.86 - long));
        }
        ctx.stroke(); ctx.globalAlpha = 1;

        // the rings, laid round the brain
        const n = groups.length, most = Math.max(...groups.map((g) => g.n)), total = recs.length;
        const lit = hover >= 0 ? hover : picked;
        // Each ring takes as much of the way round as it is wide, so none overlap; if they don't all fit they shrink.
        for (const g of groups) g.r = Math.max(11, Math.min(44, 10 + 34 * Math.sqrt(g.n / most)));
        const round = Math.PI * (3 * (orbitX + orbitY) - Math.sqrt((3 * orbitX + orbitY) * (orbitX + 3 * orbitY)));
        const need = groups.reduce((s, g) => s + 2 * (g.r + 19), 0);
        const fit = Math.min(1, (round * 0.97) / need);
        let gone = 0, slot = 0, rowTop = 0, rowBottom = 0;
        for (const i of ringOrder) {
          const g = groups[i];
          g.slot = slot++;
          g.r = Math.max(7, g.r * fit);
          const w = (g.r + 19) * fit;
          const a = -Math.PI / 2 + ((gone + w) / (need * fit)) * TAU;
          gone += 2 * w;
          g.a = a; g.x = cx + Math.cos(a) * orbitX; g.y = cy + Math.sin(a) * orbitY;
          if (Math.abs(Math.cos(a)) < 0.42) g.row = Math.sin(a) < 0 ? rowTop++ : rowBottom++;
          [g.sx, g.sy] = proj(g.cx, g.cy, g.cz);
        }

        // threads from each ring to its place in the brain, and the beam of the lit one
        ctx.lineWidth = 1;
        for (let i = 0; i < n; i++) {
          const g = groups[i];
          ctx.strokeStyle = g.colour; ctx.globalAlpha = lit < 0 ? 0.22 : i === lit ? 0.7 : 0.07;
          const mx = (g.x + cx) / 2, my = (g.y + cy) / 2;
          ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.quadraticCurveTo(mx, my, g.sx, g.sy); ctx.stroke();
          // sparks running down the thread, into the brain
          ctx.fillStyle = '#ffffff';
          for (let k = 0; k < 2; k++) {
            const u = (t * 0.22 + i * 0.137 + k * 0.5) % 1, v = 1 - u;
            const sxp = v * v * g.x + 2 * v * u * mx + u * u * g.sx, syp = v * v * g.y + 2 * v * u * my + u * u * g.sy;
            ctx.globalAlpha = (lit < 0 ? 0.55 : i === lit ? 1 : 0.12) * Math.sin(u * Math.PI);
            ctx.beginPath(); ctx.arc(sxp, syp, 1.3, 0, TAU); ctx.fill();
          }
        }
        if (lit >= 0) {
          const g = groups[lit], dx = g.sx - g.x, dy = g.sy - g.y, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len, spread = S * 0.2;
          const beam = ctx.createLinearGradient(g.x, g.y, g.sx, g.sy);
          beam.addColorStop(0, `${g.colour}55`); beam.addColorStop(1, `${g.colour}08`);
          ctx.globalAlpha = 1; ctx.fillStyle = beam;
          ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(g.sx + nx * spread, g.sy + ny * spread); ctx.lineTo(g.sx - nx * spread, g.sy - ny * spread); ctx.closePath(); ctx.fill();
        }

        // the brain: far points first and fainter, near ones brighter, each group in its colour
        // a glow behind it
        const aura = ctx.createRadialGradient(cx, cy, S * 0.1, cx, cy, S * 1.25);
        aura.addColorStop(0, '#2f7fe033'); aura.addColorStop(0.6, '#1b5fb41a'); aura.addColorStop(1, '#00000000');
        ctx.fillStyle = aura; ctx.beginPath(); ctx.arc(cx, cy, S * 1.25, 0, TAU); ctx.fill();
        const shade = (gi) => (hits ? 0.45 : lit >= 0 && gi !== lit ? 0.42 : lit === gi ? 1.35 : 1);
        const dot = Math.max(0.75, Math.min(1.5, S / 230)); // the skin's grain: finer on a small brain, so the folds stay clear
        const glow = Math.max(0.5, Math.min(1.25, S / 240)); // and the lights shrink with it
        // 1. the far side: the skin faint, the memories as dim specks
        for (let gi = 0; gi < n; gi++) {
          ctx.fillStyle = groups[gi].colour; ctx.globalAlpha = 0.14 * shade(gi);
          const list = skinBy[gi];
          for (let k = 0; k < list.length; k += 2) { const i = list[k]; if (sk.sd[i] <= 0) ctx.fillRect(sk.sx[i], sk.sy[i], dot, dot); }
          ctx.globalAlpha = 0.3 * shade(gi);
          for (const i of byGroup[gi]) if (pd[i] <= 0) ctx.fillRect(px[i], py[i], dot * 1.3, dot * 1.3);
        }
        // 2. the threads of the near skin: the fine net the brain is made of
        ctx.lineWidth = 0.45;
        for (let gi = 0; gi < n; gi++) {
          ctx.strokeStyle = groups[gi].colour; ctx.globalAlpha = 0.3 * shade(gi);
          ctx.beginPath();
          for (const e of edgeBy[gi]) { const a = sk.edges[e], b = sk.edges[e + 1]; if (sk.sd[a] > 0.05 && sk.sd[b] > 0.05) { ctx.moveTo(sk.sx[a], sk.sy[a]); ctx.lineTo(sk.sx[b], sk.sy[b]); } }
          ctx.stroke();
        }
        // 3. the near skin: brighter toward the viewer, so the folds show
        for (let gi = 0; gi < n; gi++) {
          ctx.fillStyle = groups[gi].colour;
          const k = shade(gi), list = skinBy[gi];
          ctx.globalAlpha = Math.min(1, 0.42 * k);
          for (const i of list) { const d = sk.sd[i]; if (d > 0 && d <= 0.38) ctx.fillRect(sk.sx[i], sk.sy[i], dot, dot); }
          ctx.globalAlpha = Math.min(1, 0.8 * k);
          for (const i of list) if (sk.sd[i] > 0.38) ctx.fillRect(sk.sx[i], sk.sy[i], dot, dot);
        }
        // 4. memories on the near side: each a point of light, bigger the more it weighs
        ctx.globalCompositeOperation = 'lighter';
        for (let gi = 0; gi < n; gi++) {
          const sp8 = sprite(groups[gi].colour); ctx.globalAlpha = Math.min(1, 0.6 * shade(gi));
          const grow = glow * (lit === gi && !hits ? 1.3 : 1);
          for (const i of byGroup[gi]) if (pd[i] > 0) { const s = pSize[i] * grow; ctx.drawImage(sp8, px[i] - s / 2, py[i] - s / 2, s, s); }
        }
        if (hits) {
          const pulse = 3 + Math.sin(t * 3) * 0.8;
          ctx.globalAlpha = 1; const star = sprite('#e6f7ff');
          for (const ri of hits) { const i = recs[ri].point; if (i >= 0) { const s = pulse * 7; ctx.drawImage(star, px[i] - s / 2, py[i] - s / 2, s, s); } }
        }
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
        const ring = (i, colour, rad) => { if (i < 0) return; ctx.strokeStyle = colour; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(px[i], py[i], rad, 0, TAU); ctx.stroke(); };
        if (marked >= 0) ring(recs[marked].point, '#ffffff', 7 + Math.sin(t * 2.5));
        ring(hoverPoint, '#e6f7ff', 5.5);

        // the rings themselves
        ctx.textBaseline = 'middle';
        for (let i = 0; i < n; i++) {
          const g = groups[i], on = i === lit, faded = lit >= 0 && !on;
          ctx.globalAlpha = faded ? 0.35 : 1;
          const halo = ctx.createRadialGradient(g.x, g.y, g.r * 0.2, g.x, g.y, g.r * 1.5);
          halo.addColorStop(0, `${g.colour}${on ? '50' : '26'}`); halo.addColorStop(1, `${g.colour}00`);
          ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(g.x, g.y, g.r * 1.5, 0, TAU); ctx.fill();
          const base = ctx.globalAlpha, turn = t * 0.12 * (i % 2 ? 1 : -1), R1 = g.r;
          // a dark face, so the ring reads against the stars
          ctx.fillStyle = '#061426cc'; ctx.beginPath(); ctx.arc(g.x, g.y, R1, 0, TAU); ctx.fill();
          ctx.strokeStyle = g.colour;
          // the rim, and a thin inner line
          ctx.lineWidth = on ? 1.8 : 1.1; ctx.beginPath(); ctx.arc(g.x, g.y, R1, 0, TAU); ctx.stroke();
          ctx.globalAlpha = base * 0.4; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.arc(g.x, g.y, R1 * 0.3, 0, TAU); ctx.stroke();
          // tick marks all the way round, like a dial
          const ticks = R1 > 26 ? 72 : R1 > 15 ? 48 : 24;
          ctx.globalAlpha = base * 0.6; ctx.lineWidth = 0.7; ctx.beginPath();
          for (let k = 0; k < ticks; k++) {
            const a = (k / ticks) * TAU + turn * 0.5, len = k % 6 === 0 ? 4 : 2, c = Math.cos(a), s = Math.sin(a);
            ctx.moveTo(g.x + c * (R1 + 2.5), g.y + s * (R1 + 2.5)); ctx.lineTo(g.x + c * (R1 + 2.5 + len), g.y + s * (R1 + 2.5 + len));
          }
          ctx.stroke();
          // how much of everything is in this ring: an arc outside it, from the top
          ctx.globalAlpha = base * 0.28; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(g.x, g.y, R1 + 9.5, 0, TAU); ctx.stroke();
          ctx.globalAlpha = base; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(g.x, g.y, R1 + 9.5, -Math.PI / 2, -Math.PI / 2 + Math.max(0.06, (g.n / total) * TAU)); ctx.stroke(); ctx.lineCap = 'butt';
          // two arcs sweeping round it
          ctx.globalAlpha = base * 0.55; ctx.lineWidth = 1;
          for (const off of [0, Math.PI]) { ctx.beginPath(); ctx.arc(g.x, g.y, R1 + 14, off - turn * 3, off - turn * 3 + 0.7); ctx.stroke(); }
          // its memories, as rings of dots turning against each other
          ctx.globalAlpha = base; ctx.fillStyle = g.colour;
          for (const [a, rr, j] of g.dots) { const A = a + turn * (j % 2 ? 1 : -0.6), d = R1 * rr * 0.9, q2 = j % 2 ? 1.5 : 1.1; ctx.fillRect(g.x + Math.cos(A) * d - q2 / 2, g.y + Math.sin(A) * d - q2 / 2, q2, q2); }
          // the hub, and a moon going round
          const hub = sprite(g.colour), hs = Math.max(10, R1 * 0.55);
          ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(hub, g.x - hs / 2, g.y - hs / 2, hs, hs);
          const ma = turn * 5 + i; ctx.drawImage(hub, g.x + Math.cos(ma) * (R1 + 14) - 3.5, g.y + Math.sin(ma) * (R1 + 14) - 3.5, 7, 7);
          ctx.globalCompositeOperation = 'source-over';
          // its name and how much is in it, on the side away from the brain
          // (beside it at the sides; above or below it at the top and bottom, where its neighbours are beside it)
          const upDown = Math.abs(Math.cos(g.a)) < 0.42, above = Math.sin(g.a) < 0, leftSide = g.x < cx;
          const tx = upDown ? g.x : g.x + (leftSide ? -(g.r + 22) : g.r + 22);
          const crowded = fit < 0.999; // crowded: one line each, name and count
          const far = (g.slot % 3) * 27; // neighbours' names at three heights, so they don't run into each other
          const tight = crowded && !upDown;
          // crowded, at the top or bottom: the names sit on three set lines outside the orbit, taken in turn
          const ty = upDown ? (crowded ? cy + (above ? -1 : 1) * (orbitY + (above ? 62 : 50) + (g.row % 3) * 15) : g.y + (above ? -(g.r + 36 + far) : g.r + 27 + far)) : tight ? g.y : g.y - 7;
          ctx.textAlign = upDown ? 'center' : leftSide ? 'right' : 'left';
          ctx.font = `${on ? '600 ' : ''}12px "Segoe UI", sans-serif`; ctx.fillStyle = on ? '#ffffff' : '#d6e6f8';
          const share = (g.n / total) * 100, pc = share >= 10 ? Math.round(share) : share >= 1 ? share.toFixed(1) : '<1';
          if (tight) {
            const name = cut(g.name, 18), count = `  ${num(g.n)}`, wn = ctx.measureText(name).width;
            ctx.font = '10.5px "Segoe UI", sans-serif'; const wc = ctx.measureText(count).width;
            const x0 = leftSide ? tx - wn - wc : tx;
            ctx.textAlign = 'left';
            ctx.font = `${on ? '600 ' : ''}12px "Segoe UI", sans-serif`; ctx.fillText(name, x0, ty);
            ctx.font = '10.5px "Segoe UI", sans-serif'; ctx.fillStyle = '#8fa8c6'; ctx.fillText(count, x0 + wn, ty + 0.5);
            continue;
          }
          if (crowded) { // at the top or bottom of a crowded view: the name alone, the count is in the list
            ctx.fillText(cut(g.name, 12), tx, ty);
            continue;
          }
          ctx.fillText(cut(g.name, 24), tx, ty);
          ctx.font = '10.5px "Segoe UI", sans-serif'; ctx.fillStyle = '#8fa8c6';
          ctx.fillText(upDown ? `${num(g.n)} · ${pc}%` : `${num(g.n)} ${g.n === 1 ? 'memory' : 'memories'} · ${pc}%`, tx, ty + (upDown ? 13 : 15));
        }
        ctx.globalAlpha = 1;
      }

      // ---- pointing, picking, turning ----
      const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      function ringAt(x, y) { for (let i = 0; i < groups.length; i++) { const g = groups[i]; if (Math.hypot(x - g.x, y - g.y) <= g.r + 5) return i; } return -1; }
      function pointAt(x, y) {
        let best = -1, bd = 49;
        for (let i = 0; i < P; i++) { const d = (px[i] - x) ** 2 + (py[i] - y) ** 2 - (pd[i] > 0 ? 6 : 0); if (d < bd) { bd = d; best = i; } }
        return best;
      }
      canvas.addEventListener('pointermove', (e) => {
        const [x, y] = at(e);
        if (drag) {
          yaw = drag.yaw + (x - drag.x) * 0.008; pitch = Math.max(-0.9, Math.min(0.9, drag.pitch + (y - drag.y) * 0.006));
          if (Math.hypot(x - drag.x, y - drag.y) > 4) drag.moved = true;
          return;
        }
        hover = ringAt(x, y);
        hoverPoint = hover < 0 ? pointAt(x, y) : -1;
        canvas.style.cursor = hover >= 0 || hoverPoint >= 0 ? 'pointer' : 'grab';
        if (hoverPoint >= 0) {
          const r = recs[pRec[hoverPoint]];
          tip.replaceChildren(el('b', { text: recLine(r) }), el('span', { text: cut(r.text, 140) }));
          tip.hidden = false;
          tip.style.left = `${Math.min(W - 290, x + 14)}px`; tip.style.top = `${Math.min(H - 110, y + 14)}px`;
        } else tip.hidden = true;
      });
      canvas.addEventListener('pointerleave', () => { if (!drag) { hover = -1; hoverPoint = -1; tip.hidden = true; } });
      canvas.addEventListener('pointerdown', (e) => { const [x, y] = at(e); drag = { x, y, yaw, pitch, moved: false }; canvas.setPointerCapture(e.pointerId); });
      canvas.addEventListener('pointerup', (e) => {
        const d = drag; drag = null;
        if (!d || d.moved) { if (d?.moved && spin) { spin = false; spinBtn.textContent = 'Turn'; } return; }
        const [x, y] = at(e), g = ringAt(x, y);
        if (g >= 0) return showGroup(g);
        const p = pointAt(x, y);
        if (p >= 0) return showRecord(pRec[p]);
        marked = -1;
        if (!hits) showOverview();
      });
      canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom = Math.max(0.6, Math.min(2.4, zoom * (e.deltaY < 0 ? 1.08 : 0.92))); }, { passive: false });

      const watch = new ResizeObserver(size);
      watch.observe(stage);
      size();
      raf = requestAnimationFrame(frame);
      const again = () => load().catch(() => {});
      load().catch((err) => { detail.replaceChildren(head('Their memory is not reachable', err.message)); });
      const offOnline = api.on('online', again);
      const every = setInterval(() => { if (!document.hidden && picked < 0 && marked < 0 && !hits) again(); }, 120000);

      return () => { alive = false; cancelAnimationFrame(raf); watch.disconnect(); clearInterval(every); offOnline(); };
    },
  };
})();
