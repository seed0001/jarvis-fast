// Mind / Brain: everything the assistant remembers, as a brain you can turn in your hands. Every line said and every
// fact kept is one point of light on its surface, bigger and brighter the more it weighs. The surface is divided into
// regions, one per group of memories; which groups depends on the lens (who said it, where, when, what kind, how much
// it weighs). Each region is named at the side with a line to it. Pick a region to read what is in it, pick a light to
// read that memory and see what was said around it, or search (by words or by meaning) and the matches light up.
// Under the brain: every region in a table, the days and hours the memories came in, how they weigh, what is known.
// The brain is drawn by brain-gl.js in the colours of the theme in use (themes.js). Data: GET /api/memory/map.
(() => {
  const { el, time } = ui;
  const TAU = Math.PI * 2;
  const MAX_REGIONS = 23; // groups with a region of their own; the rest share one
  const CAT = { background: 'Background', work: 'Work', preferences: 'Preferences', personal: 'Personal', other: 'Other' };
  const num = (n) => Number(n ?? 0).toLocaleString();
  // A crooked run of points made into a root: a smooth curve through every one of them (Catmull-Rom), `sub` short
  // pieces to each stretch, so nothing in it is straight and no corner is sharp.
  const smooth = (pts, sub) => {
    const out = [pts[0]], n = pts.length - 1;
    for (let i = 0; i < n; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n, i + 2)];
      for (let s = 1; s <= sub; s++) {
        const t = s / sub, t2 = t * t, t3 = t2 * t, q = [0, 0, 0];
        for (let k = 0; k < 3; k++) q[k] = 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t3);
        out.push(q);
      }
    }
    return out;
  };
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const DAY = 86400000, HOUR = 3600000;
  const local = (t) => t - new Date(t).getTimezoneOffset() * 60000; // this PC's clock
  const dayOf = (t) => Math.floor(local(t) / DAY);
  const shortDay = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const pct = (a, b) => { const p = b ? (a / b) * 100 : 0; return p >= 10 ? `${Math.round(p)}%` : p >= 1 ? `${p.toFixed(1)}%` : p > 0 ? '<1%' : '0%'; };

  const LENSES = [
    { id: 'who', name: 'Who', hint: 'A region for each person who spoke, with what is known about them.' },
    { id: 'where', name: 'Where', hint: 'A region for each place: calls, channels, direct messages, this window.' },
    { id: 'when', name: 'When', hint: 'A region for each stretch of time, oldest to newest.' },
    { id: 'kind', name: 'Kind', hint: 'Your words, their replies, the room, notes, and each kind of fact.' },
    { id: 'weight', name: 'Weight', hint: 'A region for each band of how much a memory matters.' },
    { id: 'topic', name: 'Topic', hint: 'A region for each subject that keeps coming up: the words said most, each line filed under the most particular one it uses.' },
    { id: 'talk', name: 'Conversation', hint: 'A region for each sitting: lines in one place with no more than half an hour between them.' },
    { id: 'did', name: 'Actions', hint: 'A region for each tool they used while answering; everything said without one is plain talk.' },
    { id: 'said', name: 'Questions', hint: 'How each line was said: a question, a request, an outburst, or a plain statement.' },
    { id: 'mood', name: 'Mood', hint: 'The temper of each line, read from its words: heated, laughing, warm, troubled, or even.' },
    { id: 'hour', name: 'Time of day', hint: 'A region for each part of the day the memory was made in.' },
    { id: 'day', name: 'Weekday', hint: 'A region for each day of the week.' },
    { id: 'length', name: 'Length', hint: 'A region for each size of line, from a word or two to a long speech.' },
    { id: 'age', name: 'Freshness', hint: 'How long ago each memory was made, from the last hour back.' },
  ];
  // words too common to be a subject
  const DULL = new Set('about after again also always another because been before being could doing dont down even ever every from getting going gonna good have having here into just kind know like little look make maybe more much need never only other over really right said same should some something still stuff sure take than thanks that thats their them then there these they thing things think this those through time want well were what when where which while will with would yeah your youre okay actually anything everything someone people cant didnt doesnt isnt wasnt dont lets'.split(' '));
  for (const w of 'mean means ahead dude shit fuck fucking fucked damn gotta wanna pretty basically literally probably whatever alright guess cause thought trying talking looking saying working doing making getting putting using seeing coming thinking telling asking going been done made came went told tell give gave give show shows hello please sorry first last next back away around already almost enough later today tomorrow yesterday tonight morning minute minutes second seconds hour hours week weeks month months year years each both many most such very quite rather either neither whether though although since until without within between against during along across behind above below under might must shall does did was had has are its were their theyre youve youll weve well ive ill thats whats heres theres wont wouldnt couldnt shouldnt havent hasnt arent werent cannot gonna kinda sorta there their where which whose whom what whos these those here thing things thank thanks great nice cool yes yep nope okay ok oh uh um hmm huh hey man bro guys guy everybody anybody nobody somebody anyone everyone none nothing something anything everything else also only really actually exactly definitely totally completely absolutely simply maybe perhaps another other others same different point points part parts kind sort type lot lots bit little big small long short high low new old good bad better best worse worst right wrong true false real sure able want wants wanted need needs needed like likes liked know knows knew think thinks look looks looked make makes take takes took come comes goes gets got put puts say says see sees saw let lets keep keeps kept try tries tried use uses used work works worked call calls called feel feels felt seem seems start starts started stop stops stopped turn turns turned move moves moved talk talks talked hear hears heard'.split(' ')) DULL.add(w);
  const wordsOf = (s) => [...new Set((String(s).toLowerCase().replace(/[’']/g, '').match(/[a-z][a-z-]{4,}/g) ?? []).filter((w) => !DULL.has(w)))];
  const MOODS = [
    ['Heated', /\b(fuck\w*|shit\w*|damn\w*|bitch\w*|hell|pissed|furious|bullshit|stupid|sucks?|hate)\b/i],
    ['Laughing', /\b(lol|lmao|haha\w*|hehe\w*|funny|hilarious|joke|joking|rofl)\b|😂|🤣/i],
    ['Troubled', /\b(broken?|error|fail\w*|crash\w*|problem|issue|wrong|stuck|worried|afraid|sorry|can't|cannot|doesn't work|not working|bug)\b/i],
    ['Warm', /\b(thanks?|thank you|love\w*|great|awesome|amazing|perfect|nice|beautiful|proud|appreciate|good job|well done|brilliant|excellent)\b/i],
  ];
  const VIEWS = [['Right', 0, 0.08], ['Left', Math.PI, 0.08], ['Front', -Math.PI / 2, 0.05], ['Back', Math.PI / 2, 0.05], ['Top', 0, Math.PI / 2 - 0.02]];

  function placeOf(w) {
    const s = String(w ?? '');
    if (s.startsWith('voice')) return 'Voice calls';
    if (s.startsWith('DM')) return 'Direct messages';
    if (s === 'window' || s.endsWith(' window')) return 'This window';
    if (s.startsWith('#')) return s;
    return s ? s[0].toUpperCase() + s.slice(1) : 'Elsewhere';
  }

  // ---- colour, all of it from the theme ----
  const rgb = (h) => { const n = parseInt(String(h).replace('#', '').padEnd(6, '0').slice(0, 6), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const css = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
  // the kinds of use his brain shows, each in a colour of its own (the order is the number the picture is given)
  const KINDS = [
    { id: 'recall', name: 'Recalling', tip: 'Memories pulled up to answer', c: [1, 0.88, 0.25] },
    { id: 'heard', name: 'Hearing', tip: 'A line taken in', c: [0.25, 0.95, 0.5] },
    { id: 'speak', name: 'Speaking', tip: 'A reply given', c: [1, 1, 1] },
    { id: 'think', name: 'Thinking', tip: 'A thought of their own', c: [0.15, 0.85, 1] },
    { id: 'tool', name: 'Using a tool', tip: 'A tool run', c: [0.3, 0.5, 1] },
    { id: 'project', name: 'Project work', tip: 'A project planned, stepped or posted', c: [0.1, 0.8, 0.68] },
    { id: 'research', name: 'Research', tip: 'Looking something up', c: [0.7, 1, 0.3] },
    { id: 'look', name: 'Looking', tip: 'The screen looked at or worked', c: [1, 0.3, 0.3] },
  ];
  const LIVE0 = 5000; // thread numbers from here up are the ones made for the moment
  function palette() {
    const s = window.theme?.current?.() ?? { mode: 'dark', bg: '#16191d', panel: '#20242a', line: '#353b44', text: '#e7e9ec', text2: '#9aa3ae', accent: '#5b8db8', accent2: '#9db9d3', glow: 0.35 };
    const dark = s.mode !== 'light', bg = rgb(s.bg), panel = rgb(s.panel), line = rgb(s.line), text = rgb(s.text), text2 = rgb(s.text2), accent = rgb(s.accent), accent2 = rgb(s.accent2);
    const white = [1, 1, 1], glow = Number(s.glow ?? 0.3);
    // the regions' tints: the accent's own family, light to dark, so neighbours differ without a second colour
    // each region its own colour: the theme's accent first, then a set of clearly different ones
    const hues = [[0.15, 0.85, 1], [0.25, 0.95, 0.5], [1, 0.88, 0.25], [0.3, 0.5, 1], [1, 0.3, 0.3], [0.1, 0.8, 0.68], [0.7, 1, 0.3], [0.82, 0.92, 1]];
    const tones = dark ? [mix(accent, white, 0.15), ...hues] : [accent, ...hues.map((h) => mix(h, [0, 0, 0], 0.5))];
    const factInk = dark ? [1, 0.88, 0.25] : [0.5, 0.4, 0];
    const look = dark
      // a hologram: on a dark theme it is light that adds up; on a light one, fine ink
      ? { ink: accent, ink2: mix(accent2, white, 0.35), accent: mix(accent2, white, 0.5), wire: mix(accent, accent2, 0.5), hot: [1, 1, 1], fact: factInk,
        low: mix(accent, accent2, 0.5), high: mix(accent2, white, 0.6), glow: 0.8 + glow * 0.5, wireBase: 0.028, add: 1, steel: mix(panel, text, 0.3), shade: mix(bg, [0, 0, 0], 0.5) }
      : { ink: accent, ink2: mix(accent, text, 0.5), accent: mix(accent, [0, 0, 0], 0.35), wire: mix(accent, accent2, 0.3), hot: [0, 0, 0], fact: factInk,
        low: mix(accent, accent2, 0.3), high: mix(text, [0, 0, 0], 0.3), glow: 1.1, wireBase: 0.045, add: 0, steel: mix(panel, text, 0.25), shade: mix(panel, text, 0.6) };
    // a galaxy: no shell and no folds; the memories themselves, their gas, and the fine web between them
    look.shell = 0; look.web = 1; look.gas = dark ? 0.05 : 0.035; look.wireBase = dark ? 0.05 : 0.06;
    look.kinds = KINDS.map((k) => (dark ? k.c : k.id === 'speak' ? [0, 0, 0] : mix(k.c, [0, 0, 0], 0.5)));
    const font = (getComputedStyle(document.documentElement).getPropertyValue('--font-display') || '"Space Grotesk", sans-serif').trim();
    return { dark, bg, panel, line, text, text2, accent, accent2, tones, rest: text2, look, font, mono: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace' };
  }

  window.pages ??= {};
  window.pages['Mind/Brain'] = {
    mount(root) {
      const B = window.BrainGL, pal = palette();
      let data = null, recs = [], groups = [], lens = localStorage.getItem('jarvis-brain-lens') || 'who';
      if (!LENSES.some((l) => l.id === lens)) lens = 'who';
      // the memories as points: ten numbers each for the picture, and which memory, which group
      let N = 0, pData = new Float32Array(0), pState = new Uint8Array(0), pRec = new Int32Array(0), pGroup = new Uint8Array(0), recPoint = new Int32Array(0);
      let idRec = new Map(), threadsOf = new Map();
      let hover = -1, picked = -1, hoverPoint = -1, marked = -1; // region pointed at, region open, light pointed at, memory open
      let hits = null, around = []; // records a search found; records said around the open one, in order
      let yaw = -0.3, pitch = 0.08, zoom = 1, goal = null, drag = null, sway = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      let W = 0, H = 0, dpr = 1, raf = 0, alive = true, t0 = performance.now(), phase = 0, swing = 0, lastT = 0;
      const ZOOM_MIN = 0.6, ZOOM_MAX = 60;
      let zoomTo = 1, zoomAt = [0, 0], panX = 0, panY = 0;
      const view = { r: B.turn(yaw, pitch), cx: 0, cy: 0, s: 100, w: 1, h: 1, dpr: 1, grow: 1 };
      const tmp = [0, 0, 0];

      // ---- the page ----
      const lensBtns = LENSES.map((l) => el('button.chip', { type: 'button', text: l.name, title: l.hint, 'aria-pressed': String(l.id === lens), onclick: () => setLens(l.id) }));
      let how = 'words';
      const q = el('input.field.brain-q', { type: 'search', placeholder: 'Search their memory…', 'aria-label': 'Search their memory' });
      const howBtns = ['words', 'meaning'].map((h) => el('button.chip', { type: 'button', text: h === 'words' ? 'By words' : 'By meaning', 'aria-pressed': String(h === how),
        onclick: () => { how = h; howBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['words', 'meaning'][i] === how))); if (q.value.trim()) search(); } }));
      const clearBtn = el('button.chip', { type: 'button', text: 'Clear', hidden: true, onclick: () => { q.value = ''; endSearch(); closeReader(); } });
      q.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); if (e.key === 'Escape') clearBtn.click(); });
      const bar = el('div.brain-bar', {},
        el('div.brain-lens', { role: 'group', 'aria-label': 'Divide the brain by' }, el('span.brain-label', { text: 'Divide by' }), ...lensBtns),
        el('div.brain-find', {}, q, ...howBtns, clearBtn));

      const glCanvas = el('canvas.brain-gl', { 'aria-hidden': 'true' });
      const ov = el('canvas.brain-ov', { 'aria-label': 'Their memory, drawn as a brain. Drag to turn it.' });
      const ctx = ov.getContext('2d');
      const readout = el('div.brain-readout');
      const tip = el('div.brain-tip', { hidden: true });
      const swayBtn = el('button.chip', { type: 'button', text: sway ? 'Hold still' : 'Let it turn', onclick: () => { sway = !sway; swayBtn.textContent = sway ? 'Hold still' : 'Let it turn'; } });
      const views = el('div.brain-views', { role: 'group', 'aria-label': 'Look from' },
        el('span.brain-label', { text: 'View' }),
        ...VIEWS.map(([name, y, p]) => el('button.chip', { type: 'button', text: name, onclick: () => { goal = { yaw: y, pitch: p }; } })),
        el('span.brain-gap'),
        el('button.chip.brain-sq', { type: 'button', text: '−', 'aria-label': 'Smaller', onclick: () => { zoomAt = [view.cx - panX, view.cy - panY]; zoomTo = Math.max(ZOOM_MIN, zoomTo / 1.6); } }),
        el('button.chip.brain-sq', { type: 'button', text: '+', 'aria-label': 'Bigger', onclick: () => { zoomAt = [view.cx - panX, view.cy - panY]; zoomTo = Math.min(ZOOM_MAX, zoomTo * 1.6); } }),
        el('button.chip', { type: 'button', text: 'All of it', title: 'Fly back out to the whole brain', onclick: () => { zoomTo = 1; } }),
        swayBtn);
      const help = el('div.brain-help', { text: 'Scroll to fly in · drag to turn · Shift + drag to move · double-click to dive · click a light to read it' });
      const viewBox = el('div.brain-view', {}, glCanvas, ov, readout, views, help, tip);
      const readerBody = el('div.brain-reader-body');
      const reader = el('aside.brain-reader', { 'aria-label': 'What is picked', hidden: true },
        el('button.brain-close', { type: 'button', text: '×', 'aria-label': 'Close', title: 'Close (Esc)', onclick: () => closeReader() }), readerBody);
      const stage = el('section.brain-stage', {}, viewBox, reader);
      const pulseDots = KINDS.map((k, i) => { const dot = el('i'); const c = pal.look.kinds[i]; dot.style.background = css(c); dot.style.color = css(c); return el('span.brain-kind', { title: k.tip }, dot, el('span', { text: k.name })); });
      const pulseLast = el('span.brain-pulse-last', { text: 'Nothing has fired since this page was opened' });
      const pulseBar = el('div.brain-pulse', {}, el('span.brain-label', { text: 'In use' }), ...pulseDots, pulseLast);

      const tiles = el('div.tiles.brain-tiles');
      const regionsBody = el('div.brain-table');
      const regionsNote = el('p.hint.brain-note');
      const timeBox = el('div.brain-time'), timeNote = el('p.hint.brain-note');
      const weightBox = el('div.brain-hist'), weightNote = el('p.hint.brain-note');
      const hourBox = el('div.brain-hist'), hourNote = el('p.hint.brain-note');
      const factBox = el('div.brain-rows'), factNote = el('p.hint.brain-note');
      const card = (cls, title, ...kids) => el(`section.card${cls}`, {}, el('h2', { text: title }), ...kids);
      const cards = el('div.brain-cards', {},
        card('.brain-wide', 'Regions', regionsNote, regionsBody),
        card('.brain-wide', 'When the memories came in', timeNote, timeBox),
        card('', 'How much they weigh', weightNote, weightBox, el('div.brain-axis', {}, el('span', { text: '0 · passing' }), el('span', { text: '0.5' }), el('span', { text: '1 · vital' }))),
        card('', 'Hour of the day', hourNote, hourBox, el('div.brain-axis', {}, el('span', { text: 'midnight' }), el('span', { text: 'noon' }), el('span', { text: '11 pm' }))),
        card('.brain-wide', 'What is known', factNote, factBox));
      const page = el('div.brain-page', {}, bar, stage, pulseBar, tiles, cards);
      root.append(page);

      let gl = null;
      try { gl = B.create(glCanvas); } catch (err) { console.error(err); }
      gl?.setLook(pal.look);
      const geo = B.geometry();

      // ---- the memories, and how a lens groups them ----
      function keyOf(r, spans) {
        if (lens === 'who') return r.who;
        if (lens === 'where') return r.fact ? 'What they know' : placeOf(r.where);
        if (lens === 'when') return spans(r.at);
        if (lens === 'kind') {
          if (r.fact) return `Facts · ${CAT[r.cat] ?? 'Other'}`;
          return r.role === 'user' ? `${data.owner}'s words` : r.role === 'assistant' ? `${data.assistant}'s replies` : r.role === 'room' ? 'The room' : 'Notes';
        }
        if (lens === 'topic') { const w = r.words.find((x) => topics.has(x)); return w ? w[0].toUpperCase() + w.slice(1) : r.fact ? 'Other facts' : 'Small talk'; }
        if (lens === 'talk') return r.fact ? 'What they know' : r.talk;
        if (lens === 'did') return r.fact ? 'What they know' : r.tools?.length ? r.tools[0].replace(/_/g, ' ') : r.role === 'assistant' ? 'Answered from memory' : 'Said to them';
        if (lens === 'said') {
          if (r.fact) return 'Facts';
          const t = r.text.trim();
          if (/\?/.test(t) && r.size <= 180 || /\?\s*$/.test(t)) return 'Questions';
          if (/^(can|could|would|will) you\b|^(please|go|make|build|add|fix|show|give|tell|put|open|run|start|stop|do|let's|check|find|remove|change|write|create|set|turn|get)\b/i.test(t)) return 'Requests';
          if (/!/.test(t)) return 'Outbursts';
          return 'Statements';
        }
        if (lens === 'mood') return (MOODS.find(([, re]) => re.test(r.text)) ?? ['Even'])[0];
        if (lens === 'hour') { const h = new Date(r.at).getHours(); return h < 5 ? 'Dead of night (12–5 AM)' : h < 9 ? 'Early morning (5–9 AM)' : h < 12 ? 'Morning (9 AM–noon)' : h < 17 ? 'Afternoon (noon–5 PM)' : h < 21 ? 'Evening (5–9 PM)' : 'Late night (9 PM–12)'; }
        if (lens === 'day') return new Date(r.at).toLocaleDateString([], { weekday: 'long' });
        if (lens === 'length') return r.size < 25 ? 'A word or two' : r.size < 80 ? 'One line' : r.size < 200 ? 'A few lines' : r.size < 600 ? 'A paragraph' : 'A long speech';
        if (lens === 'age') { const a = Date.now() - r.at; return a < HOUR ? 'The last hour' : a < 6 * HOUR ? 'The last six hours' : a < 24 * HOUR ? 'The last day' : a < 72 * HOUR ? 'The last three days' : a < 168 * HOUR ? 'The last week' : 'Older'; }
        if (r.fact) return r.prot ? 'In your own words' : r.conf >= 0.7 ? 'Sure facts' : 'Fading facts';
        return r.imp == null ? 'Not weighed yet' : r.imp >= 0.8 ? 'Vital' : r.imp >= 0.6 ? 'Important' : r.imp >= 0.4 ? 'Ordinary' : 'Passing';
      }
      // days while there are few of them, then weeks, then months
      function spanner() {
        const days = new Set(recs.map((r) => dayOf(r.at))).size;
        const d = (t, o) => new Date(t).toLocaleDateString([], o);
        if (days <= MAX_REGIONS) return (t) => d(t, { weekday: 'short', month: 'short', day: 'numeric' });
        if (days <= MAX_REGIONS * 7) return (t) => { const a = new Date(t); a.setDate(a.getDate() - a.getDay()); return `Week of ${d(a, { month: 'short', day: 'numeric' })}`; };
        return (t) => d(t, { month: 'long', year: 'numeric' });
      }
      const weightOf = (r) => (r.fact ? (r.prot ? 1 : r.conf) : r.imp ?? 0.35);

      // the subjects: the words the most lines use, the rarer of them first, so a line goes under its most particular one
      let topics = new Set();
      function findTopics() {
        const count = new Map();
        for (const r of recs) for (const w of r.words) count.set(w, (count.get(w) ?? 0) + 1);
        const names = new Set(recs.flatMap((r) => String(r.who).toLowerCase().split(/\s+/)));
        const top = [...count].filter(([w, n]) => n >= 6 && n < recs.length * 0.08 && !names.has(w)).sort((a, b) => b[1] - a[1]).slice(0, MAX_REGIONS * 2);
        const rank = new Map(top.map(([w, n]) => [w, n]));
        topics = new Set(rank.keys());
        for (const r of recs) r.words.sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9)); // the rarest of the subjects first
      }
      // the sittings: in one place, with no more than half an hour between one line and the next
      function findTalks() {
        const byPlace = new Map();
        recs.forEach((r) => { if (!r.fact) (byPlace.get(r.where) ?? byPlace.set(r.where, []).get(r.where)).push(r); });
        for (const [place, list] of byPlace) {
          list.sort((a, b) => a.at - b.at);
          let name = '', last = -Infinity;
          for (const r of list) {
            if (r.at - last > 30 * 60000) name = `${new Date(r.at).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${new Date(r.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${placeOf(place)}`;
            r.talk = name; last = r.at;
          }
        }
      }
      function build() {
        if (lens === 'topic') findTopics();
        if (lens === 'talk') findTalks();
        const spans = spanner(), by = new Map();
        recs.forEach((r, i) => { const k = keyOf(r, spans) || 'Unknown'; (by.get(k) ?? by.set(k, []).get(k)).push(i); });
        let list = [...by].map(([name, idx]) => ({ name, idx }));
        if (lens === 'when') list.sort((a, b) => recs[a.idx[0]].at - recs[b.idx[0]].at); else list.sort((a, b) => b.idx.length - a.idx.length);
        if (list.length > MAX_REGIONS) {
          const keep = lens === 'when' ? list.slice(-MAX_REGIONS) : list.slice(0, MAX_REGIONS);
          const rest = list.filter((g) => !keep.includes(g));
          list = [...keep, { name: lens === 'when' ? 'Earlier' : 'Everyone else', idx: rest.flatMap((g) => g.idx), rest: rest.length }];
          if (lens !== 'who' && lens !== 'when') list[list.length - 1].name = lens === 'talk' ? 'Shorter sittings' : lens === 'topic' ? 'Other subjects' : 'Everything else';
        }
        groups = list.map((g, i) => {
          g.idx.sort((a, b) => recs[b].at - recs[a].at); // newest first
          const n = g.idx.length, lines = g.idx.filter((k) => !recs[k].fact), weighed = lines.filter((k) => recs[k].imp != null);
          return { ...g, n, i, lines: lines.length, facts: n - lines.length, avg: weighed.length ? weighed.reduce((s, k) => s + recs[k].imp, 0) / weighed.length : null,
            first: recs[g.idx[n - 1]].at, last: recs[g.idx[0]].at, tone: g.rest ? pal.rest : pal.tones[i % pal.tones.length], ax: 0, ay: 0, seen: false, ly: null, sample: [] };
        });
        assign();
        hover = -1; picked = -1; hoverPoint = -1; marked = -1; around = [];
      }

      // Each group is given a patch of the brain's cells, one after another along a path that never jumps, so a group's
      // patch is in one piece; as much surface as its share of the memories, and never less than a patch you can see.
      function assign() {
        const cells = geo.cells, G = groups.length, total = recs.length;
        // big and small groups alternate along the path, so the small ones aren't all in one corner (by time: in order)
        const idx = groups.map((_, i) => i);
        const order = lens === 'when' ? idx : idx.map((_, k) => (k % 2 ? idx[G - 1 - (k >> 1)] : idx[k >> 1]));
        const share = order.map((gi) => Math.max(groups[gi].n / total, 0.007)), all = share.reduce((a, b) => a + b, 0);
        const owner = new Uint8Array(B.cellCount).fill(255);
        let ci = 0, done = 0, want = 0;
        order.forEach((gi, k) => {
          want += (share[k] / all) * geo.n;
          let took = 0;
          while (ci < cells.length && cells.length - ci > G - 1 - k && (took === 0 || done + cells[ci].places / 2 <= want || k === G - 1)) { owner[cells[ci].id] = gi; done += cells[ci].places; ci++; took++; }
        });
        // cells with no place for a memory (hidden faces) take a neighbour's group, so no patch of surface is left bare
        for (let pass = 0; pass < 4; pass++) {
          const next = owner.slice();
          for (let z = 0; z < 8; z++) for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
            const k = x + 16 * (y + 16 * z);
            if (owner[k] !== 255) continue;
            for (const [a, b, c] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
              const X = x + a, Y = y + b, Z = z + c;
              if (X < 0 || Y < 0 || Z < 0 || X > 15 || Y > 15 || Z > 7) continue;
              const o = owner[X + 16 * (Y + 16 * Z)];
              if (o !== 255) { next[k] = o; break; }
            }
          }
          owner.set(next);
        }
        gl?.setCells(owner);
        gl?.setGroups(groups.map((g) => g.tone));

        // the places of each group, in order along the path; its memories, oldest first, are laid along them
        const places = groups.map(() => []);
        for (let i = 0; i < geo.n; i++) { const o = owner[geo.cell[i]]; if (o !== 255) places[o].push(i); }
        for (const list of places) list.sort((a, b) => geo.hil[a] - geo.hil[b]);
        N = recs.length;
        pData = new Float32Array(N * 10); pState = new Uint8Array(N); pRec = new Int32Array(N); pGroup = new Uint8Array(N); recPoint = new Int32Array(N).fill(-1);
        const now = Date.now();
        let p = 0, seed = 1;
        const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        groups.forEach((g, gi) => {
          const list = places[gi], m = list.length, n = g.n, first = p;
          // The cloud fills the brain, not only its surface. Memories made one after another (a stretch of talk) form
          // a clump: they share a depth under the surface and sit close, so the cloud is knots of stars, not an even haze.
          let clumpLeft = 0, clumpDepth = 0, cx = 0, cy = 0, cz = 0;
          for (let j = 0; j < n; j++) {
            const ri = g.idx[n - 1 - j], r = recs[ri], at = m ? list[n <= m ? Math.floor(((j + 0.5) * m) / n) : j % m] : 0, o = p * 10, w = weightOf(r);
            if (clumpLeft-- <= 0) { clumpLeft = 6 + Math.floor(rnd() * 22); clumpDepth = 0.02 + 0.46 * Math.pow(rnd(), 1.5); cx = (rnd() - 0.5) * 0.05; cy = (rnd() - 0.5) * 0.05; cz = (rnd() - 0.5) * 0.05; }
            const nx = geo.nor[at * 3], ny = geo.nor[at * 3 + 1], nz = geo.nor[at * 3 + 2], d = clumpDepth + (rnd() - 0.5) * 0.07, s = 0.045 * (0.3 + rnd());
            let x = geo.pos[at * 3] - nx * d + cx + (rnd() - 0.5) * s, y = geo.pos[at * 3 + 1] - ny * d + cy + (rnd() - 0.5) * s, z = geo.pos[at * 3 + 2] - nz * d + cz + (rnd() - 0.5) * s;
            pData[o] = x; pData[o + 1] = y; pData[o + 2] = z;
            pData[o + 3] = geo.nor[at * 3]; pData[o + 4] = geo.nor[at * 3 + 1]; pData[o + 5] = geo.nor[at * 3 + 2];
            pData[o + 6] = 1.9 + 6.6 * w * w * w; pData[o + 7] = w; pData[o + 8] = gi; pData[o + 9] = rnd();
            pRec[p] = ri; pGroup[p] = gi; recPoint[ri] = p; pState[p] = now - r.at < HOUR ? 4 : 0;
            p++;
          }
          // the region draws in a little toward its own middle, so there is dark between one region and the next
          if (n > 1) {
            let mx = 0, my = 0, mz = 0;
            for (let q = first; q < p; q++) { mx += pData[q * 10]; my += pData[q * 10 + 1]; mz += pData[q * 10 + 2]; }
            mx /= n; my /= n; mz /= n;
            for (let q = first; q < p; q++) { const o = q * 10; pData[o] += (mx - pData[o]) * 0.14; pData[o + 1] += (my - pData[o + 1]) * 0.14; pData[o + 2] += (mz - pData[o + 2]) * 0.14; }
          }
          // a few of its lights, spread through it, to find where the region is on screen
          g.sample = Array.from({ length: Math.min(n, 48) }, (_, k) => recPoint[g.idx[Math.floor((k * n) / Math.min(n, 48))]]);
        });
        gl?.setPoints(pData, pState);
        wire();
      }
      // The web: a hairline from each line to the next thing said in the same place (within two minutes), and from each
      // fact to the latest things its person said. Between memories far apart the line dips through the inside of the
      // brain, like a nerve tract; between neighbours it arches just over the surface. Signals run along them.
      function wire() {
        if (!gl) return;
        const pairs = [], byPlace = new Map();
        recs.forEach((r, i) => { if (!r.fact) (byPlace.get(r.where) ?? byPlace.set(r.where, []).get(r.where)).push(i); });
        for (const list of byPlace.values()) {
          list.sort((a, b) => recs[a].at - recs[b].at || a - b);
          for (let k = 1; k < list.length; k++) if (recs[list[k]].at - recs[list[k - 1]].at < 120000) pairs.push([list[k - 1], list[k]]);
        }
        const MAX = 900, keep = pairs.length > MAX ? pairs.filter((_, k) => Math.floor((k * MAX) / pairs.length) !== Math.floor(((k - 1) * MAX) / pairs.length)) : pairs;
        const said = new Map();
        recs.forEach((r, i) => { if (!r.fact) (said.get(r.who) ?? said.set(r.who, []).get(r.who)).push(i); });
        const nTalk = keep.length;
        threadsOf = new Map();
        recs.forEach((r, i) => { if (r.fact) for (const k of (said.get(r.who) ?? []).slice(0, 2)) keep.push([i, k]); });
        const out = [];
        let seed = 7;
        const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        // a bolt: the straight run between two points is broken at its middle and the break thrown sideways, then each
        // half again, so it comes out jagged like lightning; forks split off and die away
        const bolt = (a, b, t0, t1, id, g, jag, depth) => {
          let pts = [a, b];
          for (let pass = 0; pass < depth; pass++) {
            const next = [pts[0]];
            for (let k = 1; k < pts.length; k++) {
              const p = pts[k - 1], q = pts[k], len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) * jag;
              next.push([(p[0] + q[0]) / 2 + (rnd() - 0.5) * len, (p[1] + q[1]) / 2 + (rnd() - 0.5) * len, (p[2] + q[2]) / 2 + (rnd() - 0.5) * len], q);
            }
            pts = next;
          }
          pts = smooth(pts, 6);
          const n = pts.length - 1;
          for (let k = 0; k < n; k++) {
            const p = pts[k], q = pts[k + 1];
            out.push(p[0], p[1], p[2], t0 + ((t1 - t0) * k) / n, id, g, q[0], q[1], q[2], t0 + ((t1 - t0) * (k + 1)) / n, id, g);
          }
          return pts;
        };
        keep.forEach(([ra, rb], kk) => {
          const a = recPoint[ra] * 10, b = recPoint[rb] * 10;
          const A0 = [pData[a], pData[a + 1], pData[a + 2]], B0 = [pData[b], pData[b + 1], pData[b + 2]];
          const d = Math.hypot(B0[0] - A0[0], B0[1] - A0[1], B0[2] - A0[2]);
          if (kk >= LIVE0) return;
          const id = kk, g = kk >= nTalk ? 100 : pGroup[recPoint[ra]];
          for (const ri of [ra, rb]) (threadsOf.get(ri) ?? threadsOf.set(ri, []).get(ri)).push(id);
          // the way in between leans toward the inside of the brain, so a long run goes through it, not round it
          const pull = Math.min(0.6, d * 0.35), M = [(A0[0] + B0[0]) / 2 * (1 - pull) - 0.06 * pull, (A0[1] + B0[1]) / 2 * (1 - pull) - 0.05 * pull, (A0[2] + B0[2]) / 2 * (1 - pull)];
          const first = bolt(A0, M, 0, 0.5, id, g, 0.3, 3), second = bolt(M, B0, 0.5, 1, id, g, 0.3, 3);
          for (const [pts, t0] of [[first, 0], [second, 0.5]]) {
            if (rnd() < 0.7) {
              const at = 2 + Math.floor(rnd() * (pts.length - 4)), p = pts[at], q = pts[at + 1], L = d * (0.12 + rnd() * 0.2);
              const dir = [q[0] - p[0] + (rnd() - 0.5) * d * 0.3, q[1] - p[1] + (rnd() - 0.5) * d * 0.3, q[2] - p[2] + (rnd() - 0.5) * d * 0.3], dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
              const tt = t0 + (0.5 * at) / (pts.length - 1);
              bolt(p, [p[0] + (dir[0] / dl) * L, p[1] + (dir[1] / dl) * L, p[2] + (dir[2] / dl) * L], tt, tt + 0.22, id, g + 200, 0.3, 3);
            }
          }
        });
        gl.setLinks(new Float32Array(out));
      }

      // ---- his brain in use ----
      // Nothing here fires by itself. Jarvis says what he is doing as he does it (src/gui-link.js, kind 'brain'): the memories
      // he pulled up to answer, each line as he hears or says it, and his thinking, tools, projects, research and looks at
      // the screen. The memories named light up, a bolt runs to each from the core, and every thread they hang on fires.
      // A use with no memories of its own (a tool, a thought) fires the ones he has in mind: those of his last recall.
      let focus = [], live = [], liveSlot = 0, nowT = 0, reloadAt = 0;
      const flares = new Map(), waiting = [];
      const CORE = [-0.06, -0.08, 0];
      function fireEvent(ev) {
        const k = KINDS.findIndex((x) => x.id === ev.what);
        if (k < 0 || !N) return;
        const ids = [...(ev.lines ?? []), ...(ev.facts ?? [])];
        let targets = ids.map((id) => idRec.get(id)).filter((ri) => ri != null && recPoint[ri] >= 0);
        if (ids.length && targets.length < ids.length) {
          // a memory made this moment is not on the map yet: the map is read again, and it fires then
          waiting.push({ ...ev, tries: (ev.tries ?? 0) + 1, lines: ids.filter((id) => !idRec.has(id)), facts: [] });
          if (!reloadAt) reloadAt = performance.now() + 900;
        }
        if (!ids.length) targets = focus;
        else if (targets.length) focus = (k === 0 ? targets : [...targets, ...focus]).slice(0, 18);
        targets = targets.slice(0, 48);
        pulse(k, ev, targets.length);
        if (!targets.length || !gl) return;
        const out = [], until = performance.now() + 7000;
        let seed = (Date.now() & 0xffff) + 3;
        const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        // Lightning. A channel from a to b is broken at its middle and the break thrown sideways, and each half again, so
        // it comes out crooked the way a bolt does. At its bends it forks: a branch leaves at a sharp angle, shorter and
        // dimmer than what it left, and forks again itself, down to hair. The main channel is laid several times a hair
        // apart so it is thick and bright; each level of branch is thinner. `t` is when the signal reaches each point.
        const PASSES = [4, 3, 3, 2], FORK = [0.045, 0.05, 0.04, 0], COPIES = [2, 1, 1, 1];
        const dist = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
        const channel = (a, b, t0, t1, id, level) => {
          let pts = [a, b];
          for (let pass = 0; pass < PASSES[level]; pass++) {
            const next = [pts[0]];
            for (let i = 1; i < pts.length; i++) { const p = pts[i - 1], q = pts[i], len = dist(p, q) * 0.3; next.push([(p[0] + q[0]) / 2 + (rnd() - 0.5) * len, (p[1] + q[1]) / 2 + (rnd() - 0.5) * len, (p[2] + q[2]) / 2 + (rnd() - 0.5) * len], q); }
            pts = next;
          }
          pts = smooth(pts, 6); // a root, not a zigzag: it curves and twists the whole way
          const n = pts.length - 1, whole = dist(a, b) || 1e-6;
          for (let c = 0; c < COPIES[level]; c++) {
            const ox = c ? (rnd() - 0.5) * 0.0025 : 0, oy = c ? (rnd() - 0.5) * 0.0025 : 0, oz = c ? (rnd() - 0.5) * 0.0025 : 0;
            for (let i = 0; i < n; i++) { const p = pts[i], q = pts[i + 1]; out.push(p[0] + ox, p[1] + oy, p[2] + oz, t0 + ((t1 - t0) * i) / n, id, level, q[0] + ox, q[1] + oy, q[2] + oz, t0 + ((t1 - t0) * (i + 1)) / n, id, level); }
          }
          if (level >= 3) return;
          for (let i = 1; i < n; i++) {
            if (rnd() > FORK[level]) continue;
            const p = pts[i], f = pts[i + 1], e = pts[i - 1];
            let d = [f[0] - e[0], f[1] - e[1], f[2] - e[2]]; const dl = Math.hypot(d[0], d[1], d[2]) || 1;
            d = [d[0] / dl + (rnd() - 0.5) * 0.95, d[1] / dl + (rnd() - 0.5) * 0.95, d[2] / dl + (rnd() - 0.5) * 0.95]; const nl = Math.hypot(d[0], d[1], d[2]) || 1; // it leaves at a shallow angle, the way a branch does
            const L = whole * (0.22 + rnd() * 0.38) * (1 - (0.5 * i) / n), tt = t0 + ((t1 - t0) * i) / n;
            channel(p, [p[0] + (d[0] / nl) * L, p[1] + (d[1] / nl) * L, p[2] + (d[2] / nl) * L], tt, tt + ((t1 - t0) * L) / whole, id, level + 1);
          }
        };
        const slot = () => LIVE0 + (liveSlot++ % (gl.threads - LIVE0));
        targets.forEach((ri, i) => {
          const pt = recPoint[ri], p = pt * 10, at = [pData[p], pData[p + 1], pData[p + 2]], when = nowT + i * 0.07;
          flares.set(pt, until - 3500 + i * 70);
          const id = slot();
          // the main bolt, from the core out to the memory
          channel([CORE[0] + (rnd() - 0.5) * 0.12, CORE[1] + (rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.12], at, 0, 1, id, 0);
          // and where it lands it webs out, over the surface, to the memories that lie nearest
          const near = [];
          for (let o = 0; o < N; o += 1) {
            const dx = pData[o * 10] - at[0], dy = pData[o * 10 + 1] - at[1], dz = pData[o * 10 + 2] - at[2], d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < 0.0025 || d2 > 0.09) continue;
            if (near.length < 7) near.push([d2, o]); else { let w = 0; for (let j = 1; j < 7; j++) if (near[j][0] > near[w][0]) w = j; if (d2 < near[w][0] && rnd() < 0.5) near[w] = [d2, o]; }
          }
          for (const [d2, o] of near) { channel(at, [pData[o * 10], pData[o * 10 + 1], pData[o * 10 + 2]], 1, 1 + Math.sqrt(d2) * 1.6, id, 1); flares.set(o, until - 3000 + i * 70); }
          gl.fire(id, when, k);
          for (const tid of threadsOf.get(ri) ?? []) gl.fire(tid, when + 0.9, k);
        });
        live.push({ out, until });
        relive(); restate();
      }
      function relive() {
        const now = performance.now();
        live = live.filter((l) => l.until > now);
        const n = live.reduce((s, l) => s + l.out.length, 0), buf = new Float32Array(n);
        let o = 0; for (const l of live) { buf.set(l.out, o); o += l.out.length; }
        gl?.setLive(buf);
      }
      // each frame: threads that have died down are dropped, lights that were in use go back, a waiting map is read
      function tend() {
        const now = performance.now();
        if (live.length && live[0].until <= now) relive();
        let gone = false; for (const [p, until] of flares) if (until <= now) { flares.delete(p); gone = true; }
        if (gone) restate();
        if (reloadAt && now >= reloadAt && reader.hidden) {
          reloadAt = 0;
          const again = waiting.splice(0).filter((w) => w.tries < 3);
          load().then(() => again.forEach(fireEvent)).catch(() => {});
        }
      }
      // the strip under the brain: which kind of use is going on, and the last thing that fired
      function pulse(k, ev, n) {
        const dot = pulseDots[k];
        dot.classList.add('on'); clearTimeout(dot._off); dot._off = setTimeout(() => dot.classList.remove('on'), 2600);
        pulseLast.textContent = `${KINDS[k].name}${ev.label ? ` · ${ev.label}` : ''}${n ? ` · ${n} ${n === 1 ? 'memory' : 'memories'} fired` : ''} · ${ui.time ? ui.time(Date.now()) : new Date().toLocaleTimeString()}`;
      }

      // the state of every light again: new, found, open, beside the open one, in use this moment
      function restate() {
        const now = Date.now();
        for (let p = 0; p < N; p++) pState[p] = now - recs[pRec[p]].at < HOUR ? 4 : 0;
        if (hits) for (const ri of hits) if (recPoint[ri] >= 0) pState[recPoint[ri]] = 1;
        for (const ri of around) if (recPoint[ri] >= 0) pState[recPoint[ri]] = 3;
        if (marked >= 0 && recPoint[marked] >= 0) pState[recPoint[marked]] = 2;
        for (const p of flares.keys()) if (p < N) pState[p] = 5;
        gl?.setStates(pState);
      }

      async function load() {
        const m = await api.get('/api/memory/map');
        data = m;
        recs = [
          ...m.lines.map(([id, at, role, who, where, imp, size, text, tools]) => ({ id, at, role, who: who || 'Unknown', where, imp, size, text, tools: tools ?? [], words: wordsOf(text), fact: false })),
          ...m.facts.map(([id, at, person, cat, conf, prot, text]) => ({ id, at, who: person, cat, conf, prot: Boolean(prot), text, size: text.length, words: wordsOf(text), fact: true })),
        ];
        idRec = new Map(recs.map((r, i) => [r.id, i]));
        flares.clear();
        build();
        endSearch(); closeReader();
        drawCards();
      }
      function setLens(id) {
        lens = id; localStorage.setItem('jarvis-brain-lens', id);
        lensBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(LENSES[i].id === id)));
        build(); if (hits) restate(); closeReader(); drawCards();
      }

      // ---- the reader, beside the brain when something is picked ----
      const head = (title, sub, tone) => el('div.brain-head', {}, tone ? el('i.brain-swatch', { style: `background:${css(tone)}` }) : null, el('div', {}, el('strong', { text: title }), el('span', { text: sub })));
      const recLine = (r) => (r.fact ? `${r.who} · ${CAT[r.cat] ?? 'Other'} fact` : `${r.who} · ${time(r.at)}`);
      function recRow(i, here) {
        const r = recs[i];
        return el(`button.brain-rec${here ? '.here' : ''}`, { type: 'button', onclick: () => showRecord(i), onmouseenter: () => { hoverPoint = recPoint[i]; }, onmouseleave: () => { hoverPoint = -1; } },
          el('span.brain-rmeta', { text: recLine(r) }), el('span.brain-rtext', { text: cut(r.text, 170) }));
      }
      function listOf(idx, box, from = 0) {
        box.querySelector('.brain-more')?.remove();
        box.append(...idx.slice(from, from + 60).map((i) => recRow(i)));
        if (idx.length > from + 60) box.append(el('button.brain-more', { type: 'button', text: `Show more (${num(idx.length - from - 60)} left)`, onclick: () => listOf(idx, box, from + 60) }));
      }
      function openReader(...kids) { readerBody.replaceChildren(...kids); readerBody.scrollTop = 0; if (reader.hidden) { reader.hidden = false; stage.classList.add('reading'); size(); } }
      function closeReader() {
        picked = -1; marked = -1; around = []; restate();
        if (!reader.hidden) { reader.hidden = true; stage.classList.remove('reading'); size(); }
        markRows();
      }
      function showGroup(gi) {
        const g = groups[gi];
        picked = gi; marked = -1; around = []; restate();
        const box = el('div.brain-list');
        const facts = [['Memories', `${num(g.n)} · ${pct(g.n, recs.length)} of everything`], ['Lines', num(g.lines)], ['Facts', num(g.facts)],
          ['Weight', g.avg == null ? 'not weighed' : `${g.avg.toFixed(2)} on average`], ['First', time(g.first)], ['Latest', time(g.last)]];
        openReader(
          head(g.name, g.rest ? `${g.rest} smaller groups together` : `A region of ${data.assistant}'s memory`, g.tone),
          el('dl.brain-facts', {}, ...facts.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])),
          el('h3.brain-h3', { text: 'Newest first' }), box);
        listOf(g.idx, box);
        markRows();
      }
      // what was said around a line (same place, within a quarter hour), or the other facts about the same person
      function near(i) {
        const r = recs[i];
        if (r.fact) return recs.map((x, k) => k).filter((k) => recs[k].fact && recs[k].who === r.who).slice(0, 12);
        const same = recs.map((x, k) => k).filter((k) => !recs[k].fact && recs[k].where === r.where && Math.abs(recs[k].at - r.at) < 15 * 60000).sort((a, b) => recs[a].at - recs[b].at || a - b);
        const at = same.indexOf(i);
        return same.slice(Math.max(0, at - 5), at + 6);
      }
      async function showRecord(i) {
        const r = recs[i], gi = recPoint[i] >= 0 ? pGroup[recPoint[i]] : -1, g = groups[gi];
        picked = gi; marked = i; hoverPoint = -1; around = near(i); restate();
        const body = el('div.brain-full', { text: r.text });
        const facts = r.fact
          ? [['Kind', `${CAT[r.cat] ?? 'Other'} fact about ${r.who}`], ['Kept', time(r.at)], ['Sureness', r.prot ? 'In your own words: never fades' : r.conf.toFixed(2)], ['Region', g?.name ?? '']]
          : [['Who', r.who], ['When', time(r.at)], ['Where', placeOf(r.where)], ['Weight', r.imp == null ? 'Not weighed yet' : r.imp.toFixed(2)], ['Region', g?.name ?? '']];
        const others = around.filter((k) => r.fact ? k !== i : true);
        openReader(
          g ? el('button.brain-back', { type: 'button', text: `← ${cut(g.name, 30)}`, onclick: () => showGroup(gi) }) : null,
          head(r.fact ? 'A fact they keep' : 'A line they remember', recLine(r), g?.tone),
          el('dl.brain-facts', {}, ...facts.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])), body,
          others.length > 1 ? el('h3.brain-h3', { text: r.fact ? `Also known about ${r.who}` : 'What was said around it' }) : null,
          others.length > 1 ? el('div.brain-list', {}, ...others.map((k) => recRow(k, k === i))) : null);
        markRows();
        if (!r.fact && r.size > r.text.length) {
          try { const full = (await api.get(`/api/memory/line?id=${encodeURIComponent(r.id)}`)).line; if (full && marked === i) body.textContent = full.text; } catch { /* the start of it is shown */ }
        }
      }
      function endSearch() { hits = null; clearBtn.hidden = true; restate(); }
      async function search() {
        const text = q.value.trim();
        if (!text) return;
        picked = -1; marked = -1; around = [];
        openReader(head('Searching…', how === 'meaning' ? 'By meaning, on this PC.' : 'By words.'));
        try {
          const r = await api.get(`/api/memory/search?q=${encodeURIComponent(text)}&how=${how}`);
          const at = new Map(recs.map((x, i) => [x.id, i]));
          const found = r.lines.map((l) => at.get(l.id)).filter((i) => i != null);
          hits = new Set(found); clearBtn.hidden = false; restate();
          const box = el('div.brain-list');
          openReader(head(`“${cut(text, 30)}”`, `${num(r.lines.length)} found${r.lines.length > found.length ? ` · ${r.lines.length - found.length} older than the map` : ''} · lit in the brain`), box);
          if (found.length) listOf(found, box); else box.append(el('p.hint', { text: 'Nothing found.' }));
        } catch (err) { openReader(head('Search failed', err.message)); }
        markRows();
      }

      // ---- under the brain ----
      let rowEls = [], timeFill = () => {};
      const markRows = () => { rowEls.forEach((r, gi) => r.classList.toggle('on', gi === picked)); timeFill(); };
      // a row of upright bars; each item [value, title]
      function bars(box, items, cls = '') {
        const top = Math.max(1, ...items.map((i) => i[0]));
        box.replaceChildren(...items.map(([v, title]) => { const b = el(`div.brain-barcol${cls}`, { title }, el('i'), el('b')); b.firstChild.style.height = `${v ? Math.max(2, (v / top) * 100) : 0}%`; return b; }));
        return top;
      }
      function drawCards() {
        const s = data.stats, lines = recs.filter((r) => !r.fact), facts = recs.filter((r) => r.fact);
        const people = new Set(recs.map((r) => r.who)).size, days = new Set(lines.map((r) => dayOf(r.at))).size;
        const tile = (v, label, sub) => el('div.tile', {}, el('div.tile-num', { text: v }), el('div.tile-label', { text: label }), sub ? el('div.brain-tsub', { text: sub }) : null);
        tiles.replaceChildren(
          tile(num(s.lines), 'lines remembered', s.first ? `since ${new Date(s.first).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}` : ''),
          tile(num(facts.length), 'facts kept', `${num(facts.filter((f) => f.prot).length)} in your own words`),
          tile(num(people), 'people', `over ${num(days)} day${days === 1 ? '' : 's'}`),
          tile(pct(s.scored, s.lines), 'weighed', `${num(s.lines - s.scored)} still to weigh`),
          tile(pct(s.embedded, s.lines), 'searchable by meaning', `${num(s.lines - s.embedded)} still to read`));
        readout.replaceChildren(
          el('b', { text: `${num(recs.length)} memories` }), el('span', { text: `${groups.length} regions · by ${LENSES.find((l) => l.id === lens).name.toLowerCase()}` }),
          data.more ? el('span', { text: `the newest ${num(data.lines.length)} lines; ${num(data.more)} older ones not drawn` }) : null,
          gl ? null : el('span', { text: 'plain drawing: this PC has no 3D graphics' }));

        // regions
        regionsNote.textContent = `${LENSES.find((l) => l.id === lens).hint} A region's size on the brain follows its share; the smallest are drawn a little bigger than their share so they can be seen.`;
        const most = Math.max(...groups.map((g) => g.n));
        const th = el('div.brain-tr.brain-th', {}, ...['', 'Region', 'Memories', 'Share', 'Lines', 'Facts', 'Weight', 'First', 'Latest'].map((t) => el('span', { text: t })));
        rowEls = groups.map((g, gi) => {
          const fill = el('i'); fill.style.width = `${Math.max(1.5, (g.n / most) * 100)}%`;
          return el('button.brain-tr', { type: 'button', onclick: () => { showGroup(gi); stage.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, onmouseenter: () => { hover = gi; }, onmouseleave: () => { hover = -1; } },
            el('i.brain-swatch', { style: `background:${css(g.tone)}` }), el('span.brain-rname', { text: g.name }), el('span.n', { text: num(g.n) }),
            el('span.brain-share', {}, el('span.brain-track', {}, fill), el('em', { text: pct(g.n, recs.length) })),
            el('span.n', { text: num(g.lines) }), el('span.n', { text: num(g.facts) }), el('span.n', { text: g.avg == null ? '·' : g.avg.toFixed(2) }),
            el('span.d', { text: shortDay(g.first) }), el('span.d', { text: time(g.last) }));
        });
        regionsBody.replaceChildren(th, ...rowEls);

        // when: an hour a bar while the days are few, then a day a bar
        const t0d = dayOf(Math.min(...lines.map((r) => r.at))), t1d = dayOf(Math.max(...lines.map((r) => r.at))), span = lines.length ? t1d - t0d + 1 : 0;
        const hourly = span <= 14;
        const bucket = (r) => (hourly ? Math.floor(local(r.at) / HOUR) - t0d * 24 : dayOf(r.at) - t0d);
        const counts = new Float64Array(Math.max(1, hourly ? span * 24 : span));
        for (const r of lines) counts[bucket(r)]++;
        const top = Math.max(1, ...counts);
        const col = (k) => {
          const when = hourly ? new Date((t0d * 24 + k) * HOUR + new Date().getTimezoneOffset() * 60000) : new Date((t0d + k) * DAY + new Date().getTimezoneOffset() * 60000);
          const label = hourly ? when.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric' }) : when.toLocaleDateString([], { month: 'short', day: 'numeric' });
          const b = el('div.brain-barcol', { title: `${label}: ${num(counts[k])} line${counts[k] === 1 ? '' : 's'}` }, el('i'), el('b'));
          b.firstChild.style.height = `${counts[k] ? Math.max(2, (counts[k] / top) * 100) : 0}%`;
          return b;
        };
        const cols = Array.from(counts, (_, k) => col(k));
        if (hourly) {
          timeBox.replaceChildren(...Array.from({ length: span }, (_, d) => el('div.brain-day', {},
            el('div.brain-hist', {}, ...cols.slice(d * 24, d * 24 + 24)),
            el('span', { text: new Date((t0d + d) * DAY + new Date().getTimezoneOffset() * 60000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) }))));
        } else {
          timeBox.replaceChildren(el('div.brain-day', {}, el('div.brain-hist', {}, ...cols), el('span', { text: `${shortDay(lines.at(-1)?.at ?? Date.now())} to ${shortDay(lines[0]?.at ?? Date.now())}` })));
        }
        timeNote.textContent = `Lines by ${hourly ? 'the hour' : 'the day'}; the busiest ${hourly ? 'hour' : 'day'} had ${num(top)}. Pick a region and its part of each bar is marked.`;
        timeFill = () => {
          const mine = new Float64Array(counts.length);
          if (picked >= 0) for (const k of groups[picked].idx) if (!recs[k].fact) mine[bucket(recs[k])]++;
          timeBox.classList.toggle('split', picked >= 0);
          cols.forEach((c, k) => { c.lastChild.style.height = `${mine[k] ? Math.max(2, (mine[k] / top) * 100) : 0}%`; });
        };
        timeFill();

        // weight, in tenths
        const bins = new Float64Array(10), weighed = lines.filter((r) => r.imp != null);
        for (const r of weighed) bins[Math.min(9, Math.floor(r.imp * 10))]++;
        bars(weightBox, Array.from(bins, (v, k) => [v, `${(k / 10).toFixed(1)} to ${((k + 1) / 10).toFixed(1)}: ${num(v)} line${v === 1 ? '' : 's'}`]), '.wide');
        const band = (a, b) => num(weighed.filter((r) => r.imp >= a && r.imp < b).length);
        weightNote.textContent = `Vital ${band(0.8, 9)} · important ${band(0.6, 0.8)} · ordinary ${band(0.4, 0.6)} · passing ${band(0, 0.4)}${lines.length > weighed.length ? ` · ${num(lines.length - weighed.length)} not weighed yet` : ''}.`;

        // hour of the day
        const hours = new Float64Array(24);
        for (const r of lines) hours[new Date(r.at).getHours()]++;
        bars(hourBox, Array.from(hours, (v, k) => [v, `${new Date(2000, 0, 1, k).toLocaleTimeString([], { hour: 'numeric' })}: ${num(v)} line${v === 1 ? '' : 's'}`]));
        const busiest = hours.indexOf(Math.max(...hours));
        hourNote.textContent = lines.length ? `Busiest around ${new Date(2000, 0, 1, busiest).toLocaleTimeString([], { hour: 'numeric' })}, with ${num(hours[busiest])} lines across all days.` : '';

        // what is known: by kind, and about whom
        const tally = (key) => { const m = new Map(); for (const f of facts) m.set(key(f), (m.get(key(f)) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
        const rows = (title, list) => {
          const max = Math.max(1, ...list.map((x) => x[1]));
          return el('div.brain-rowset', {}, el('h3.brain-h3', { text: title }), ...list.map(([name, n]) => { const f = el('i'); f.style.width = `${(n / max) * 100}%`; return el('div.brain-row', {}, el('span', { text: name }), el('span.brain-track', {}, f), el('em', { text: num(n) })); }));
        };
        factBox.replaceChildren(rows('By kind', tally((f) => CAT[f.cat] ?? 'Other')), rows('About whom', tally((f) => f.who).slice(0, 8)));
        const sure = facts.filter((f) => f.prot || f.conf >= 0.7).length;
        factNote.textContent = facts.length ? `${num(facts.length)} facts: ${num(sure)} sure, ${num(facts.length - sure)} fading unless they come up again.` : 'No facts kept yet.';
        markRows();
      }

      // ---- drawing ----
      const two = () => W >= 820; // names down both sides, or only the left when it is narrow
      function size() {
        const r = viewBox.getBoundingClientRect();
        W = Math.max(280, r.width); H = Math.max(240, r.height); dpr = Math.min(3, devicePixelRatio || 1);
        for (const c of [glCanvas, ov]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      const facing = () => 1; // a cloud: nothing hides anything
      const spot = (p) => B.project(view, pData[p * 10], pData[p * 10 + 1], pData[p * 10 + 2], tmp);
      let labels = []; // the names as drawn: { gi, x0, x1, y } for pointing at

      function frame(now) {
        if (!alive) return;
        raf = requestAnimationFrame(frame);
        if (!W || document.hidden || !data) return;
        const t = (now - t0) / 1000;
        // the camera: easing to a picked view; otherwise swaying a little either way
        if (goal) {
          let dy = goal.yaw - yaw; dy = ((dy + Math.PI) % TAU + TAU) % TAU - Math.PI;
          yaw += dy * 0.12; pitch += (goal.pitch - pitch) * 0.12;
          if (Math.abs(dy) < 0.002 && Math.abs(goal.pitch - pitch) < 0.002) goal = null;
        }
        if (sway && !drag && !goal && hover < 0 && hoverPoint < 0) phase += Math.min(0.1, t - lastT) * 0.17; // holds still while you point at something
        lastT = t;
        swing = sway ? (0.3 * Math.sin(phase)) / Math.max(1, zoom * zoom) : 0; // flown in: it holds nearly still
        view.r = B.turn(yaw + swing, pitch);
        const side = two() ? 196 : 0, leftCol = two() ? side : Math.min(190, W * 0.34);
        const roomW = W - leftCol - side - 24, roomH = H - 96;
        // flying in and out: the zoom eases to where the wheel put it, about the point under the pointer
        if (Math.abs(zoomTo - zoom) > zoom * 0.0005) {
          const f = Math.pow(zoomTo / zoom, 0.16), bx = leftCol + (W - leftCol - side) / 2, by = 30 + roomH / 2 + 8;
          panX = zoomAt[0] - bx - (zoomAt[0] - bx - panX) * f; panY = zoomAt[1] - by - (zoomAt[1] - by - panY) * f; zoom *= f;
        }
        if (zoom < 1.02 && zoomTo < 1.02) { panX *= 0.85; panY *= 0.85; } // all the way out: back to the middle
        view.cx = leftCol + (W - leftCol - side) / 2 + panX; view.cy = 30 + roomH / 2 + 8 + panY;
        const fit = Math.max(40, Math.min(roomW / 2.2, roomH / 1.95));
        view.s = fit * zoom; view.w = W; view.h = H; view.dpr = dpr; view.zoom = zoom; view.grow = Math.max(0.75, Math.min(1.5, fit / 230)) * Math.pow(zoom, 0.55);
        const lit = hover >= 0 ? hover : picked;

        nowT = t; tend();
        if (gl) gl.draw(view, { lit, hits: Boolean(hits), t });
        ctx.clearRect(0, 0, W, H);
        if (!gl) plain(lit);

        // where each region is on screen: among a few of its lights that face us, the one nearest their middle
        for (const g of groups) {
          let sx = 0, sy = 0, k = 0;
          for (const p of g.sample) if (facing(p) > 0.25) { spot(p); sx += tmp[0]; sy += tmp[1]; k++; }
          g.seen = k > 0;
          if (!k) continue;
          sx /= k; sy /= k;
          let best = 1e9, bx = sx, by = sy;
          for (const p of g.sample) if (facing(p) > 0.25) { spot(p); const d = (tmp[0] - sx) ** 2 + (tmp[1] - sy) ** 2; if (d < best) { best = d; bx = tmp[0]; by = tmp[1]; } }
          g.ax = g.ax ? g.ax + (bx - g.ax) * 0.25 : bx; g.ay = g.ay ? g.ay + (by - g.ay) * 0.25 : by;
        }
        if (zoom < 1.7) drawNames(lit); else for (const g of groups) g.ly = null; // flown in: the names down the sides step aside
        drawLinks(t);
        drawNear();
        drawCompass();
      }

      // the names: down the sides, in the order their regions sit top to bottom, never over each other, each with a
      // line to its region
      function drawNames(lit) {
        const sides = two() ? [[], []] : [[]];
        const order = groups.map((g, gi) => gi).sort((a, b) => (groups[a].seen ? groups[a].ay : 1e6 + a) - (groups[b].seen ? groups[b].ay : 1e6 + b));
        const cap = Math.max(Math.ceil(order.length / sides.length), Math.floor((H - 110) / 20)); // as many as fit down one side
        for (const gi of order) {
          const g = groups[gi];
          let s = sides.length > 1 && g.seen && g.ax > view.cx ? 1 : 0;
          if (sides.length > 1 && g.side != null && g.seen && Math.abs(g.ax - view.cx) < view.s * 0.18) s = g.side; // near the middle it stays where it was
          if (sides.length > 1 && !g.seen) s = sides[0].length <= sides[1].length ? 0 : 1;
          if (sides[s].length >= cap && sides.length > 1) s = 1 - s;
          g.side = s; sides[s].push(gi);
        }
        labels = [];
        const top = 46, bottom = H - 64, gap = Math.max(20, Math.min(34, (bottom - top) / Math.max(1, Math.max(...sides.map((s) => s.length)))));
        ctx.textBaseline = 'middle';
        sides.forEach((list, s) => {
          list.sort((a, b) => (groups[a].seen ? groups[a].ay : 1e6 + a) - (groups[b].seen ? groups[b].ay : 1e6 + b));
          // each name wants to sit level with its region; pushed down past the one above, then back up from the bottom
          const ys = list.map((gi) => clampY(groups[gi].seen ? groups[gi].ay : bottom, top, bottom));
          for (let k = 1; k < ys.length; k++) ys[k] = Math.max(ys[k], ys[k - 1] + gap);
          if (ys.length && ys[ys.length - 1] > bottom) { ys[ys.length - 1] = bottom; for (let k = ys.length - 2; k >= 0; k--) ys[k] = Math.min(ys[k], ys[k + 1] - gap); }
          list.forEach((gi, k) => {
            const g = groups[gi], on = gi === lit, faded = lit >= 0 && !on;
            g.ly = g.ly == null || g.lside !== s ? ys[k] : g.ly + (ys[k] - g.ly) * 0.3; g.lside = s;
            const y = g.ly, left = s === 0, x = left ? 14 : W - 14, colW = two() ? 196 : Math.min(190, W * 0.34), inner = left ? colW - 4 : W - colW + 4;
            ctx.globalAlpha = faded ? 0.42 : g.seen ? 1 : 0.5;
            // swatch, name, count
            ctx.fillStyle = css(g.tone); ctx.fillRect(left ? x : x - 8, y - 4, 8, 8);
            ctx.strokeStyle = css(pal.text, 0.35); ctx.lineWidth = 1; ctx.strokeRect((left ? x : x - 8) + 0.5, y - 3.5, 7, 7);
            ctx.font = `${on ? '600' : '500'} 12.5px ${pal.font}`; ctx.fillStyle = css(on ? pal.text : mix(pal.text, pal.text2, 0.25));
            ctx.textAlign = left ? 'left' : 'right';
            const count = num(g.n), name = cut(g.name, 20);
            ctx.font = `11px ${pal.mono}`; const cw = ctx.measureText(count).width;
            ctx.font = `${on ? '600' : '500'} 12.5px ${pal.font}`; const nw = ctx.measureText(name).width;
            const tx = left ? x + 14 : x - 14;
            ctx.fillText(name, left ? tx : tx - cw - 8, y);
            ctx.font = `11px ${pal.mono}`; ctx.fillStyle = css(on ? pal.accent2 : pal.text2);
            ctx.fillText(count, left ? tx + nw + 8 : tx, y + 0.5);
            const end = left ? tx + nw + cw + 14 : tx - nw - cw - 14;
            labels.push({ gi, x0: Math.min(x, end), x1: Math.max(x, end), y });
            // the line to the region: along, then across to it
            if (g.seen && lit >= 0 && !on) {
              // something else is lit: only its line is drawn, the rest keep a short tick
              ctx.strokeStyle = css(mix(pal.line, pal.text, 0.35)); ctx.lineWidth = 1;
              ctx.beginPath(); ctx.moveTo(end, y + 0.5); ctx.lineTo(end + (left ? 14 : -14), y + 0.5); ctx.stroke();
            } else if (g.seen) {
              ctx.globalAlpha = on ? 1 : sides.length > 1 ? 0.9 : 0.55;
              ctx.strokeStyle = on ? css(pal.accent2) : css(mix(pal.line, pal.text, 0.35)); ctx.lineWidth = on ? 1.4 : 1;
              const elbow = left ? Math.max(end + 6, Math.min(inner, g.ax - 30)) : Math.min(end - 6, Math.max(inner, g.ax + 30));
              ctx.beginPath(); ctx.moveTo(end, y + 0.5); ctx.lineTo(elbow, y + 0.5); ctx.lineTo(g.ax, g.ay); ctx.stroke();
              ctx.fillStyle = css(pal.bg); ctx.beginPath(); ctx.arc(g.ax, g.ay, on ? 4.5 : 3.2, 0, TAU); ctx.fill();
              ctx.strokeStyle = on ? css(pal.accent2) : css(mix(pal.text, pal.text2, 0.4)); ctx.lineWidth = on ? 1.8 : 1.2; ctx.stroke();
            } else {
              ctx.font = `10px ${pal.mono}`; ctx.fillStyle = css(pal.text2); ctx.textAlign = left ? 'left' : 'right';
              ctx.fillText('far side', left ? end + 6 : end - 6, y + 0.5);
            }
          });
        });
        ctx.globalAlpha = 1;
      }
      const clampY = (v, a, b) => Math.max(a, Math.min(b, v));

      // the open memory ringed, with a thread through what was said around it; the light pointed at
      function drawLinks(t) {
        const ringAt = (p, rad, colour, w) => { if (p < 0 || facing(p) < 0.05) return false; spot(p); ctx.strokeStyle = colour; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(tmp[0], tmp[1], rad, 0, TAU); ctx.stroke(); return true; };
        if (marked >= 0 && around.length > 1) {
          ctx.strokeStyle = css(pal.dark ? pal.look.hot : pal.accent, 0.7); ctx.lineWidth = 1.2; ctx.setLineDash([3, 4]); ctx.lineDashOffset = -t * 8;
          ctx.beginPath();
          let pen = false;
          for (const ri of around) { const p = recPoint[ri]; if (p < 0 || facing(p) < 0.05) { pen = false; continue; } spot(p); if (pen) ctx.lineTo(tmp[0], tmp[1]); else ctx.moveTo(tmp[0], tmp[1]); pen = true; }
          ctx.stroke(); ctx.setLineDash([]);
        }
        if (marked >= 0) ringAt(recPoint[marked], 9 + Math.sin(t * 2.5), css(pal.text), 1.6);
        ringAt(hoverPoint, 7, css(pal.text, 0.9), 1.4);
      }
      // which way is which: front, up and the left side, turning with the brain
      // Flown in close, the stars say what they are: the heaviest ones in view get who said it and how it starts.
      // The closer in, the more of them and the more of each.
      function drawNear() {
        if (zoom < 3.2 || !N) return;
        const want = Math.min(26, Math.floor(4 + zoom * 1.2)), best = [];
        for (let p = 0; p < N; p++) {
          spot(p);
          const x = tmp[0], y = tmp[1];
          if (x < 40 || x > W - 200 || y < 50 || y > H - 60) continue;
          const w = pData[p * 10 + 7] + tmp[2] * 0.12;
          if (best.length < want) best.push([w, p, x, y]); else { let lo = 0; for (let i = 1; i < want; i++) if (best[i][0] < best[lo][0]) lo = i; if (w > best[lo][0]) best[lo] = [w, p, x, y]; }
        }
        best.sort((a, b) => a[3] - b[3]);
        const fade = Math.min(1, (zoom - 3.2) / 1.5), chars = Math.round(Math.min(90, 26 + zoom * 2.4)), taken = [];
        ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        for (const [, p, x, y] of best) {
          if (taken.some(([tx, ty]) => Math.abs(ty - y) < 30 && Math.abs(tx - x) < 250)) continue;
          taken.push([x, y]);
          const r = recs[pRec[p]], g = groups[pGroup[p]];
          ctx.globalAlpha = fade * 0.9;
          ctx.strokeStyle = css(g.tone, 0.8); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(x + 5, y); ctx.lineTo(x + 16, y); ctx.stroke();
          ctx.font = `600 11.5px ${pal.font}`; ctx.fillStyle = css(pal.text);
          ctx.fillText(r.fact ? `${r.who} · fact` : r.who, x + 20, y - 7);
          ctx.font = `11px ${pal.font}`; ctx.fillStyle = css(pal.text2);
          ctx.fillText(cut(r.text.replace(/\s+/g, ' '), chars), x + 20, y + 7);
        }
        ctx.globalAlpha = 1;
      }
      function drawCompass() {
        const ox = W - 62, oy = H - 34, r = view.r, len = 17; // in the strip under the names
        ctx.font = `9.5px ${pal.mono}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        for (const [name, x, y, z] of [['FRONT', 1, 0, 0], ['UP', 0, 1, 0], ['LEFT', 0, 0, -1]]) {
          const dx = r[0] * x + r[1] * y + r[2] * z, dy = r[3] * x + r[4] * y + r[5] * z, dz = r[6] * x + r[7] * y + r[8] * z;
          const flat = Math.hypot(dx, dy); // 0 when it points straight at us or away: then its name would sit on the middle
          ctx.globalAlpha = 0.45 + 0.4 * Math.max(0, dz + 0.4);
          ctx.strokeStyle = css(pal.text2); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox + dx * len, oy - dy * len); ctx.stroke();
          if (flat < 0.35) continue;
          ctx.fillStyle = css(pal.text2); ctx.fillText(name, ox + (dx / flat) * (flat * len + 17), oy - (dy / flat) * (flat * len + 9));
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = css(pal.accent); ctx.beginPath(); ctx.arc(ox, oy, 2, 0, TAU); ctx.fill();
      }
      // without the graphics card: the surface as shaded dots, and the memories on it
      function plain(lit) {
        const r = view.r, L = [-0.45, 0.7, 0.6], ll = Math.hypot(...L), step = Math.max(2, Math.round(geo.n / 26000));
        const shades = [0.35, 0.55, 0.75, 1].map((k) => css(mix(pal.look.shade, pal.look.steel, k)));
        const lists = shades.map(() => []);
        for (let i = 0; i < geo.n; i += step) {
          const nx = geo.nor[i * 3], ny = geo.nor[i * 3 + 1], nz = geo.nor[i * 3 + 2], fz = r[6] * nx + r[7] * ny + r[8] * nz;
          if (fz < 0.05) continue;
          const d = Math.max(0, ((r[0] * nx + r[1] * ny + r[2] * nz) * L[0] + (r[3] * nx + r[4] * ny + r[5] * nz) * L[1] + fz * L[2]) / ll);
          B.project(view, geo.pos[i * 3], geo.pos[i * 3 + 1], geo.pos[i * 3 + 2], tmp);
          lists[Math.min(3, Math.floor((0.25 + d * 0.8) * 4))].push(tmp[0], tmp[1]);
        }
        const dot = Math.max(1.2, view.s / 150);
        lists.forEach((list, k) => { ctx.fillStyle = shades[k]; for (let i = 0; i < list.length; i += 2) ctx.fillRect(list[i], list[i + 1], dot, dot); });
        for (let p = 0; p < N; p++) {
          if (facing(p) < 0.1) continue;
          const mine = lit < 0 || pGroup[p] === lit, st = pState[p];
          if (hits && !st) continue;
          spot(p);
          const s = (st === 1 || st === 2 ? 4 : 1.2 + pData[p * 10 + 7] * 2.2);
          ctx.globalAlpha = mine ? 0.9 : 0.2; ctx.fillStyle = css(st ? pal.look.hot : mix(pal.look.low, pal.look.high, pData[p * 10 + 7]));
          ctx.fillRect(tmp[0] - s / 2, tmp[1] - s / 2, s, s);
        }
        ctx.globalAlpha = 1;
      }

      // ---- pointing, picking, turning ----
      const at = (e) => { const r = ov.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      const nameAt = (x, y) => zoom >= 1.7 ? -1 : labels.find((l) => x >= l.x0 - 4 && x <= l.x1 + 4 && Math.abs(y - l.y) < 11)?.gi ?? -1;
      function lightAt(x, y) {
        let best = 14 * 14, hit = -1;
        for (let p = 0; p < N; p++) {
          if (facing(p) < 0.12) continue;
          if (hits && !pState[p]) continue;
          spot(p);
          const d = (tmp[0] - x) ** 2 + (tmp[1] - y) ** 2 - pData[p * 10 + 7] * 30; // a heavier memory wins when two are as near
          if (d < best) { best = d; hit = p; }
        }
        return hit;
      }
      ov.addEventListener('pointermove', (e) => {
        const [x, y] = at(e);
        if (drag) {
          const dx = x - drag.x, dy = y - drag.y;
          if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
          if (drag.moved && drag.pan) { panX = drag.panX + dx; panY = drag.panY + dy; tip.hidden = true; }
          else if (drag.moved) { yaw = drag.yaw + (dx * 0.008) / Math.max(1, Math.sqrt(zoom)); pitch = Math.max(-1.45, Math.min(1.5, drag.pitch + (dy * 0.008) / Math.max(1, Math.sqrt(zoom)))); tip.hidden = true; }
          return;
        }
        const name = nameAt(x, y), p = name >= 0 ? -1 : lightAt(x, y);
        hoverPoint = p; hover = name >= 0 ? name : p >= 0 ? pGroup[p] : -1;
        ov.style.cursor = name >= 0 || p >= 0 ? 'pointer' : 'grab';
        if (p >= 0) {
          const r = recs[pRec[p]];
          tip.replaceChildren(el('b', { text: `${recLine(r)} · ${groups[pGroup[p]].name}` }), el('span', { text: cut(r.text, 200) }));
          tip.hidden = false;
          tip.style.left = `${Math.max(8, Math.min(W - 300, x + 16))}px`; tip.style.top = `${Math.max(8, Math.min(H - 110, y + 16))}px`;
        } else tip.hidden = true;
      });
      ov.addEventListener('pointerleave', () => { if (!drag) { hover = -1; hoverPoint = -1; tip.hidden = true; } });
      ov.addEventListener('pointerdown', (e) => { const [x, y] = at(e); goal = null; yaw += swing; swing = 0; phase = 0; drag = { x, y, yaw, pitch, moved: false, pan: e.shiftKey || e.button === 2, panX, panY }; ov.setPointerCapture(e.pointerId); ov.style.cursor = 'grabbing'; });
      ov.addEventListener('pointerup', (e) => {
        const d = drag; drag = null; ov.style.cursor = 'grab';
        try { ov.releasePointerCapture(e.pointerId); } catch { /* already let go */ }
        if (!d || d.moved) return;
        const [x, y] = at(e), name = nameAt(x, y);
        if (name >= 0) return showGroup(name);
        const p = lightAt(x, y);
        if (p >= 0) showRecord(pRec[p]);
      });
      // the wheel flies in and out, toward whatever is under the pointer; double-click flies a long way in at once
      ov.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt = at(e); zoomTo = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoomTo * Math.exp(-e.deltaY * 0.0016))); }, { passive: false });
      ov.addEventListener('dblclick', (e) => { zoomAt = at(e); zoomTo = Math.min(ZOOM_MAX, zoomTo * 3); });
      const onKey = (e) => { if (e.key === 'Escape' && !reader.hidden && document.activeElement !== q) closeReader(); };
      document.addEventListener('keydown', onKey);

      const watch = new ResizeObserver(size);
      watch.observe(viewBox);
      size();
      raf = requestAnimationFrame(frame);
      load().catch((err) => { readout.replaceChildren(el('b', { text: 'Their memory could not be opened' }), el('span', { text: err.message })); });
      const offOnline = api.on('online', () => load().catch(() => {}));
      const offBrain = api.on('event', (e) => { if (e?.kind === 'brain') { try { fireEvent(e); } catch (err) { console.error('brain: a use could not be shown', err); } } });
      // new memories come in: drawn again every two minutes, while nothing is open
      const again = setInterval(() => { if (reader.hidden && !drag && !document.hidden) load().catch(() => {}); }, 120000);

      return () => { alive = false; cancelAnimationFrame(raf); watch.disconnect(); clearInterval(again); offOnline?.(); offBrain?.(); document.removeEventListener('keydown', onKey); try { gl?.dispose(); } catch { /* gone with the page */ } };
    },
  };
})();
