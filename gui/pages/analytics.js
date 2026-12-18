// Analytics: everything the assistant does, counted (src/analytics.js keeps it by the hour, for good; this draws
// /api/analytics). Nine pages share one time picker (today, yesterday, 7 / 30 / 90 days, all time, or any days):
//   Overview  the main numbers of every page, spend and replies over time, when in the week it's busy
//   Cost      OpenRouter in dollars: over time, by model, by what it went on, by provider, per reply, the balance left,
//             the other paid services, the PC's power
//   Talk      replies by place, person and exact place, words, reply times and how they spread
//   Tools     every tool (calls, errors, time), the actions, the approval gate
//   Voice     time in calls, lines heard and from whom, the ears, speaking
//   Quality   the claim checks, send-backs, loops, empty answers, stopped and failed replies
//   Mind      temperature, feelings, thinking, memory
//   Work      projects, research, screen, music, plan calls, the site, the server
//   System    time online, restarts, crashes, errors, the assistant's own process, what's logged, the records' size
// Every chart is one measure on one axis; hover a bar for its numbers. The tiles say how the same length of time
// before compared.
(() => {
  const { el, toast, action } = ui;
  const PAGES = ['Overview', 'Cost', 'Talk', 'Tools', 'Voice', 'Quality', 'Mind', 'Work', 'System'];
  const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', '7 days'], ['month', '30 days'], ['quarter', '90 days'], ['all', 'All time']];

  // ---- words for numbers ----
  const money = (n) => (!n ? '$0' : n >= 100 ? `$${Math.round(n).toLocaleString('en-US')}` : n >= 1 ? `$${n.toFixed(2)}` : n >= 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(4)}`);
  const num = (n) => Math.round(n ?? 0).toLocaleString('en-US');
  const big = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e4 ? `${Math.round(n / 1e3)} K` : num(n));
  const secs = (ms) => (ms == null ? '—' : ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 60_000).toFixed(1)} min`);
  const dur = (ms) => { const m = Math.round((ms ?? 0) / 60_000); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${(m / 1440).toFixed(1)} days`; };
  const hrs = (ms) => `${((ms ?? 0) / 36e5).toFixed(1)} h`;
  const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round((n ?? 0) / 1e3)} KB`);
  const share = (x, of) => (of ? `${Math.round(((x ?? 0) / of) * 100)}%` : '0%');
  const short = (m) => String(m).replace(/^~/, '');
  const top = (o, n = 10, f = (v) => v) => Object.entries(o ?? {}).sort((x, y) => f(y[1]) - f(x[1])).slice(0, n);
  const calls = (tools) => Object.values(tools ?? {}).reduce((s, x) => s + (x.calls ?? 0), 0);
  const toolErrors = (tools) => Object.values(tools ?? {}).reduce((s, x) => s + (x.errors ?? 0), 0);
  const FOR = { reply: 'Replies', background: 'Background work (not itemised before Dec 18)', brain: 'Follow-up lines from memory', grounding: 'Claim check and revised replies', consolidator: 'Memory upkeep', mind: 'Pressure and journal', intake: 'Reading the room', scholar: 'Research reports', projects: 'Project workers', thinking: 'Background thinking', slots: 'Reply slots', 'site-link': 'The AI Evolution site', music: 'Writing songs', memory: 'The running summary', desk: 'Amy\'s desk', screen: 'The screen', recall: 'Memory search' };
  const plan = (e) => (e === 'codex' ? 'ChatGPT plan' : e === 'claude' ? 'Claude plan' : e);

  let edges = [];
  function pct(h, p) {
    if (!h?.n) return null;
    const target = h.n * p;
    let seen = 0;
    for (let i = 0; i < h.h.length; i++) {
      const c = h.h[i] ?? 0;
      if (c && seen + c >= target) { const a = i ? edges[i - 1] : 0, b = edges[i] ?? a * 2; return Math.round(a + (b - a) * ((target - seen) / c)); }
      seen += c;
    }
    return null;
  }

  // ---- the time picked (shared by the nine pages, kept between visits) ----
  let sel = (() => { try { return JSON.parse(localStorage.getItem('jarvis-analytics-range')) ?? {}; } catch { return {}; } })();
  if (!sel.range && !sel.from) sel = { range: 'today' };
  const query = () => (sel.from ? `from=${sel.from}&to=${sel.to || sel.from}` : `range=${sel.range}`);
  let cache = null; // { key, at, data }
  async function fetchData(force) {
    const key = query();
    if (!force && cache?.key === key && Date.now() - cache.at < 8000) return cache.data;
    const data = await api.get(`/api/analytics?${key}`);
    cache = { key, at: Date.now(), data };
    edges = data.edges;
    return data;
  }

  // ---- the hover box ----
  let tipBox = null;
  function tip(node, lines) {
    node.addEventListener('mouseenter', () => {
      tipBox ??= document.body.appendChild(el('div.an-tip', { role: 'tooltip' }));
      tipBox.replaceChildren(...lines().filter(Boolean).map((l, i) => el(i ? 'div' : 'div.an-tip-head', { text: l })));
      tipBox.hidden = false;
    });
    node.addEventListener('mousemove', (e) => {
      if (!tipBox) return;
      const w = tipBox.offsetWidth, h = tipBox.offsetHeight;
      tipBox.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, e.clientX + 14))}px`;
      tipBox.style.top = `${e.clientY + 18 + h > window.innerHeight ? e.clientY - h - 10 : e.clientY + 18}px`;
    });
    node.addEventListener('mouseleave', () => { if (tipBox) tipBox.hidden = true; });
    return node;
  }

  // ---- the pieces ----
  const card = (title, ...kids) => el('section.card', {}, el('h2', { text: title }), ...kids);
  const wide = (title, ...kids) => el('section.card.wide', {}, el('h2', { text: title }), ...kids);
  const hint = (text) => el('p.an-note', { text });
  const row = (k, v) => el('div.rrow.static.an-row', {}, el('span', { text: k }), el('span.rval', { text: v ?? '—' }));
  // How it compares with the same length of time before: in words, never a colour (more isn't always better).
  function versus(cur, prev) {
    if (prev == null || !Number.isFinite(prev) || !Number.isFinite(cur)) return '';
    if (!prev) return cur ? 'none in the time before' : '';
    const d = (cur - prev) / prev;
    return Math.abs(d) < 0.005 ? 'same as the time before' : `${d > 0 ? 'up' : 'down'} ${Math.abs(d) >= 10 ? `${Math.round(Math.abs(d) + 1)}×` : `${Math.round(Math.abs(d) * 100)}%`} on the time before`;
  }
  const tile = (label, value, sub = '', cls = '') => el(`div.tile.an-tile${cls ? `.${cls}` : ''}`, {}, el('div.tile-label', { text: label }), el('div.tile-num', { text: value }), sub ? el('div.tile-sub', { text: sub }) : null);
  const tiles = (...t) => el('div.tiles', {}, ...t);
  const join = (...parts) => parts.filter(Boolean).join(' · ');

  // Bars over time. stacks: [[name, (bucket) => number, 's1'|'s2'|'s3']]; one measure, one axis. more(bucket): extra
  // lines for the hover box.
  function overTime(d, stacks, fmt, more) {
    const pts = d.series.map((s) => ({ t: s.t, b: s.b, vals: stacks.map(([, f]) => Number(f(s.b)) || 0) }));
    const max = Math.max(0, ...pts.map((p) => p.vals.reduce((x, y) => x + y, 0)));
    if (!max) return el('p.empty', { text: 'Nothing in this time.' });
    const label = (t) => { const x = new Date(t); return d.per === 'hour' ? (x.getHours() === 0 ? x.toLocaleDateString([], { month: 'short', day: 'numeric' }) : x.toLocaleTimeString([], { hour: 'numeric' }).replace(' ', '').toLowerCase()) : x.toLocaleDateString([], { month: 'short', day: 'numeric' }); };
    const when = (t) => { const x = new Date(t); return d.per === 'hour' ? `${x.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${x.toLocaleTimeString([], { hour: 'numeric' })} to ${new Date(t + 36e5).toLocaleTimeString([], { hour: 'numeric' })}` : d.per === 'week' ? `Week of ${x.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}` : x.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }); };
    const every = Math.max(1, Math.ceil(pts.length / 10));
    const now = Date.now();
    const cols = pts.map((p, i) => {
      const col = el(`div.an-col${p.t > now ? '.later' : ''}`, {}, el('div.an-stack', {}, ...p.vals.map((v, k) => (v ? el(`div.an-seg.${stacks[k][2] ?? 's1'}`, { style: `height:${(v / max) * 100}%` }) : null))));
      const w = el('div.an-colw', {}, col, el('div.an-xl', { text: i % every === 0 ? label(p.t) : '' }));
      return tip(w, () => [when(p.t), ...stacks.map(([name], k) => `${name ? `${name}: ` : ''}${fmt(p.vals[k])}`), stacks.length > 1 ? `Total: ${fmt(p.vals.reduce((x, y) => x + y, 0))}` : null, ...(more ? more(p.b) : [])]);
    });
    return el('div', {},
      stacks.length > 1 ? el('div.legend', {}, ...stacks.map(([name, , cls]) => el(`span.an-key.${cls ?? 's1'}`, { text: name }))) : null,
      el('div.an-plot', {}, el('div.an-y', {}, el('span', { text: fmt(max) }), el('span', { text: fmt(max / 2) }), el('span', { text: fmt(0) })), el('div.an-cols', {}, ...cols)));
  }

  // A ranked list: name, a bar for its size, the number, a line under it.
  function ranked(rows, fmt, empty = 'Nothing in this time.') {
    rows = rows.filter((r) => r.value > 0);
    if (!rows.length) return el('p.empty', { text: empty });
    const max = Math.max(...rows.map((r) => r.value)), total = rows.reduce((s, r) => s + r.value, 0);
    return el('div.an-rank', {}, ...rows.map((r) => tip(el('div.an-rrow', {},
      el('div.an-rname', { text: r.name, title: r.name }), el('div.an-rtrack', {}, el('div.an-rfill', { style: `width:${Math.max(1, (r.value / max) * 100)}%` })), el('div.an-rval', { text: fmt(r.value) }),
      r.sub ? el('div.an-rsub', { text: r.sub }) : null), () => [r.name, `${fmt(r.value)} (${share(r.value, total)} of these)`, r.sub])));
  }
  const rankOf = (o, fmt = num, n = 10, name = (k) => k) => ranked(top(o, n).map(([k, v]) => ({ name: name(k), value: v })), fmt);

  function table(head, rows, empty = 'Nothing in this time.') {
    if (!rows.length) return el('p.empty', { text: empty });
    return el('div.an-table', {}, el('table', {}, el('thead', {}, el('tr', {}, ...head.map((h, i) => el(i ? 'th.r' : 'th', { text: h })))),
      el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c, i) => el(i ? 'td.r' : 'td', { text: c == null ? '—' : String(c) })))))));
  }

  // When in the week: weekday by hour, darker is more.
  function heat(m, fmt, what) {
    const max = Math.max(0, ...m.flat());
    if (!max) return el('p.empty', { text: 'Nothing in this time.' });
    const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const hour = (h) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`);
    const g = el('div.an-heat');
    g.append(el('span'));
    for (let h = 0; h < 24; h++) g.append(el('span.an-hh', { text: h % 3 === 0 ? hour(h) : '' }));
    for (const wd of [1, 2, 3, 4, 5, 6, 0]) {
      g.append(el('span.an-hd', { text: DAYS[wd] }));
      for (let h = 0; h < 24; h++) { const v = m[wd][h]; g.append(tip(el('span.an-cell', {}, v ? el('i', { style: `opacity:${0.12 + 0.88 * (v / max)}` }) : null), () => [`${DAYS[wd]} ${hour(h)} to ${hour((h + 1) % 24)}`, `${fmt(v)} ${what}`])); }
    }
    return el('div', {}, g, el('div.an-note', { text: `Stronger colour is more. The busiest hour had ${fmt(max)} ${what}.` }));
  }

  // How times spread: the histogram's own bins, from the first used to the last.
  function spread(h) {
    if (!h?.n) return el('p.empty', { text: 'Nothing timed in this time.' });
    let a = h.h.findIndex((c) => c > 0), b = h.h.length - 1;
    while (b > a && !h.h[b]) b--;
    const max = Math.max(...h.h);
    const name = (i) => (i === 0 ? `under ${secs(edges[0])}` : i >= edges.length ? `over ${secs(edges.at(-1))}` : `${secs(edges[i - 1])} to ${secs(edges[i])}`);
    const cols = [];
    for (let i = a; i <= b; i++) cols.push(tip(el('div.an-colw', {}, el('div.an-col', {}, el('div.an-stack', {}, h.h[i] ? el('div.an-seg.s1', { style: `height:${(h.h[i] / max) * 100}%` }) : null)), el('div.an-xl', { text: (i - a) % Math.max(1, Math.ceil((b - a + 1) / 8)) === 0 ? secs(i ? edges[i - 1] : 0) : '' })), () => [name(i), `${num(h.h[i])} (${share(h.h[i], h.n)})`]));
    return el('div', {}, el('div.an-plot', {}, el('div.an-y', {}, el('span', { text: num(max) }), el('span', { text: num(max / 2) }), el('span', { text: '0' })), el('div.an-cols', {}, ...cols)),
      el('div.an-note', { text: `Half were under ${secs(pct(h, 0.5))}, 95% under ${secs(pct(h, 0.95))}, the average ${secs(h.sum / h.n)}; ${num(h.n)} timed.` }));
  }

  // ---- the pages ----
  const DRAW = {
    Overview(d, T, P) {
      const k = T.talk ?? {}, c = T.cost ?? {}, x = T.voice ?? {}, q = T.quality ?? {}, s = T.system ?? {}, w = T.work ?? {};
      const span = d.range.toMs - d.range.fromMs;
      return [
        wide('The main numbers', tiles(
          tile('Spent on OpenRouter', money(c.usd), join(versus(c.usd ?? 0, P?.cost?.usd ?? (P ? 0 : null)), d.credits?.left != null ? `${money(d.credits.left)} left on the account` : '')),
          tile('Replies', num(k.turns), join(versus(k.turns ?? 0, P ? P.talk?.turns ?? 0 : null), top(k.place, 3).map(([p, n]) => `${n} ${p}`).join(', '))),
          tile('Reply time', secs(pct(k.ms, 0.5)), `half were faster · 95% under ${secs(pct(k.ms, 0.95))}`),
          tile('Cost per reply', k.turns ? money((c.usd ?? 0) / k.turns) : '—', 'everything spent, over the replies'),
          tile('Time in calls', dur(x.callMs), `${num(x.heard)} lines heard from ${Object.keys(x.who ?? {}).length} people`),
          tile('Tool calls', num(calls(T.tools)), `${share(toolErrors(T.tools), calls(T.tools))} ended in an error`),
          tile('Claims backed', q.checks ? `${Math.round(q.pctSum / q.checks)}%` : '—', q.checks ? `${num(q.checks)} replies checked · ${num(q.contradicted)} contradicted` : 'no replies checked'),
          tile('Online', share(s.upMs, span), `${dur(s.upMs)} · ${num(s.starts)} starts · ${num(s.crashes)} crashes`),
          tile('Errors', num(s.errors), versus(s.errors ?? 0, P ? P.system?.errors ?? 0 : null)),
          tile('Project steps done', num(w.steps?.done), `${num(w.steps?.failed)} failed · ${num(w.reports)} research reports`),
          tile('Songs made', num(w.songs), `${dur((w.songSeconds ?? 0) * 1000)} of music · ${num(w.plays)} plays`),
          tile('Words said back', big(k.wordsOut ?? 0), `${big(k.wordsIn ?? 0)} said to them`))),
        wide('Spent on OpenRouter over time', overTime(d, [['', (b) => b.cost?.usd]], money, (b) => [`${num(b.cost?.calls)} model calls`, `${num(b.talk?.turns)} replies`])),
        wide('Replies over time', overTime(d, [['Voice', (b) => b.talk?.place?.voice, 's1'], ['Discord text', (b) => b.talk?.place?.discord, 's2'], ['This window', (b) => b.talk?.place?.window, 's3']], num)),
        wide('When in the week they\'re talked to', heat(d.heat.turns, num, 'replies')),
        card('The record', row('Counted since', d.first ?? '—'), row('Days kept', num(d.store.days)), row('Size of the analytics', bytes(d.store.analyticsBytes)),
          hint('Counted by the hour as it happens and kept for good, even after the log is set aside. The assistant reads the same numbers with their analytics tool.')),
      ];
    },

    Cost(d, T, P) {
      const c = T.cost ?? {}, k = T.talk ?? {}, cr = d.credits, p = d.power;
      const perDay = (c.usd ?? 0) / Math.max(1, d.range.days);
      const models = top(c.model, 30, (m) => m.usd + m.calls / 1e9);
      const priceField = el('input.field.an-price', { type: 'number', step: '0.01', min: '0', placeholder: '0.14', value: d.settings.kwhPrice ?? '', 'aria-label': 'Dollars per kilowatt-hour' });
      return [
        wide('OpenRouter', tiles(
          tile('Spent', money(c.usd), versus(c.usd ?? 0, P ? P.cost?.usd ?? 0 : null)),
          tile('A day', money(perDay), d.range.days > 1 ? `average over ${d.range.days} days · about ${money(perDay * 30)} a month at this rate` : `about ${money(perDay * 30)} a month at this rate`),
          tile('Per reply', k.turns ? money((c.usd ?? 0) / k.turns) : '—', `everything spent, over ${num(k.turns)} replies`),
          tile('Balance left', cr?.left != null ? money(cr.left) : '—', cr?.left != null ? `${money(cr.used)} used of ${money(cr.total)} bought, by everything on this key${perDay > 0 ? ` · about ${Math.floor(cr.left / perDay)} days at this rate` : ''}` : cr?.error ? `couldn't be read: ${cr.error}` : 'asking OpenRouter…'),
          tile('Model calls', num(c.calls), versus(c.calls ?? 0, P ? P.cost?.calls ?? 0 : null)),
          tile('Tokens in', big(c.prompt ?? 0), c.cached ? `${big(c.cached)} read from cache` : 'what was sent to the models'),
          tile('Tokens out', big(c.completion ?? 0), c.reasoning ? `${big(c.reasoning)} of them thinking` : 'what the models wrote'),
          tile('Charged for empty answers', money(c.blockedUsd), `${num(T.quality?.blocked)} answers came back empty`))),
        wide('Spent over time', overTime(d, [['', (b) => b.cost?.usd]], money, (b) => [`${num(b.cost?.calls)} calls`, `${big(b.cost?.prompt ?? 0)} tokens in, ${big(b.cost?.completion ?? 0)} out`, ...top(b.cost?.model, 3, (m) => m.usd).map(([n, m]) => `${short(n)}: ${money(m.usd)}`)])),
        card('By model', ranked(models.map(([n, m]) => ({ name: short(n), value: m.usd, sub: `${num(m.calls)} calls · ${big(m.prompt ?? 0)} in / ${big(m.completion ?? 0)} out` })), money, 'Nothing was charged in this time.')),
        card('What it went on', ranked(top(c.for, 20, (m) => m.usd).map(([n, m]) => ({ name: FOR[n] ?? n, value: m.usd, sub: `${num(m.calls)} calls · ${big(m.prompt ?? 0)} tokens in` })), money, 'Nothing was charged in this time.'),
          hint('From Dec 18 on, every background call names the part that made it.')),
        wide('Every model', table(['Model', 'Spent', 'Calls', 'A call', 'Tokens in', 'Tokens out', 'Per million in+out', 'Time (median)', 'First token'],
          models.map(([n, m]) => [short(n), money(m.usd), num(m.calls), money(m.usd / Math.max(1, m.calls)), big(m.prompt ?? 0), big(m.completion ?? 0), money((m.usd / Math.max(1, (m.prompt ?? 0) + (m.completion ?? 0))) * 1e6), secs(pct(m.ms, 0.5)), secs(pct(m.ttft, 0.5))])),
          hint('Time and first token are measured from Dec 18 on.')),
        card('By provider', ranked(top(c.provider, 12, (m) => m.usd + m.calls / 1e9).map(([n, m]) => ({ name: n, value: m.calls, sub: money(m.usd) })), (v) => `${num(v)} calls`, 'OpenRouter names the provider of each call from Dec 18 on.')),
        card('The other services',
          row('Web searches (Tavily)', `${num((T.tools?.web_search?.calls ?? 0) + (T.work?.searches ?? 0))} · ${num(T.tools?.web_search?.calls)} asked for, ${num(T.work?.searches)} in research reports`),
          ...Object.entries(T.voice?.tts ?? {}).map(([e, x]) => row(e === 'fish' ? 'Fish Audio (their voice)' : 'Neural voice (free)', `${num(x.n)} sentences · ${num(x.chars)} characters`)),
          ...Object.entries(T.voice?.ear ?? {}).map(([e, x]) => row(e === 'groq' ? 'Groq Whisper (hearing)' : 'Whisper on this PC', `${num(x.n)} lines · ${dur((x.seconds ?? 0) * 1000)} of sound`)),
          ...Object.entries(T.work?.subs ?? {}).map(([e, x]) => row(plan(e), `${num(x.calls)} calls · ${dur(x.ms)} · no charge per call`)),
          hint('Counts, not dollars: these bill on their own accounts. Speaking and hearing are counted from Dec 18 on.')),
        wide('When in the week the money goes', heat(d.heat.usd, money, 'spent')),
        wide('The PC\'s power', ...(p ? [
          tiles(tile('Energy', `${(p.wh / 1000).toFixed(2)} kWh`, p.cost != null ? `${money(p.cost)} at $${p.price} a kWh` : 'set a price to see it in dollars'),
            ...p.parts.map((x) => tile(x.label.replace(/^AMD (Radeon |Ryzen )?/, ''), `${(x.wh / 1000).toFixed(2)} kWh`, `average ${Math.round(x.avgW)} W · peak ${Math.round(x.peakW)} W · ${x.hours.toFixed(1)} h of readings`))),
          overTime({ ...d, series: d.series.map((s) => ({ t: s.t, b: { wh: (d.per === 'week' ? p.by.filter(([t]) => t >= s.t && t < s.t + 7 * 864e5) : p.by.filter(([t]) => t === s.t)).reduce((n, [, e]) => n + e, 0) } })) }, [['', (b) => b.wh]], (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} kWh` : `${Math.round(v)} Wh`)),
          el('div.an-note', { text: `What the sensors read: the graphics card's and processor's draw, whatever the PC was doing. Not the monitors, drives, fans or the wall, and not only ${api.assistant}.${p.unread.length ? ` Can't be read: ${p.unread.join(', ')}.` : ''}${p.since && p.since > d.range.fromMs + 36e5 ? ` The PC's readings start ${new Date(p.since).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : ''}` }),
        ] : [el('p.empty', { text: 'No power readings for this time.' })]),
          el('div.builder.top-gap', {}, el('span', { text: 'Electricity price, dollars a kWh' }), priceField,
            action('Save', async () => { toast((await api.post('/api/analytics/settings', { kwhPrice: priceField.value === '' ? null : Number(priceField.value) })).text); cache = null; reload?.(); }, 'small'))),
      ];
    },

    Talk(d, T, P) {
      const k = T.talk ?? {};
      return [
        wide('Replies', tiles(
          tile('Replies', num(k.turns), versus(k.turns ?? 0, P ? P.talk?.turns ?? 0 : null)),
          tile('To guests', num(k.guest), `${share(k.guest, k.turns)} of them · ${Object.keys(k.who ?? {}).length} people answered`),
          tile('Reply time', secs(pct(k.ms, 0.5)), `half were faster · 95% under ${secs(pct(k.ms, 0.95))} · slowest ${secs(k._maxMs)}`),
          tile('First sentence', secs(pct(k.first, 0.5)), 'into a spoken reply, half the time'),
          tile('Words said to them', big(k.wordsIn ?? 0), k.turns ? `${Math.round((k.wordsIn ?? 0) / k.turns)} a line` : ''),
          tile('Words said back', big(k.wordsOut ?? 0), k.turns ? `${Math.round((k.wordsOut ?? 0) / k.turns)} a reply` : ''),
          tile('Used tools', num(k.withTools), `${share(k.withTools, k.turns)} of replies · ${num(k.toolCalls)} calls`),
          tile('Stopped or failed', num((k.stopped ?? 0) + (k.failed ?? 0)), `${num(k.stopped)} stopped partway · ${num(k.failed)} failed`))),
        wide('Replies over time', overTime(d, [['Voice', (b) => b.talk?.place?.voice, 's1'], ['Discord text', (b) => b.talk?.place?.discord, 's2'], ['This window', (b) => b.talk?.place?.window, 's3']], num, (b) => [`${big(b.talk?.wordsOut ?? 0)} words back`])),
        wide('Reply time over time (the median)', overTime(d, [['', (b) => pct(b.talk?.ms, 0.5)]], secs, (b) => [`95% under ${secs(pct(b.talk?.ms, 0.95))}`, `${num(b.talk?.turns)} replies`])),
        card('Who they answered', rankOf(k.who, (v) => `${num(v)} replies`, 15)),
        card('Where', rankOf(k.where, (v) => `${num(v)} replies`, 15)),
        card('Written by', rankOf(k.model, (v) => `${num(v)} replies`, 10, short)),
        card('Reply time by place', ...Object.entries(k.msBy ?? {}).map(([p, h]) => row(p === 'discord' ? 'Discord text' : p === 'voice' ? 'Voice' : 'This window', `half under ${secs(pct(h, 0.5))} · 95% under ${secs(pct(h, 0.95))} · ${num(h.n)} replies`)), Object.keys(k.msBy ?? {}).length ? null : el('p.empty', { text: 'Nothing in this time.' })),
        wide('How reply times spread', spread(k.ms)),
        wide('When in the week', heat(d.heat.turns, num, 'replies')),
      ];
    },

    Tools(d, T, P) {
      const all = Object.entries(T.tools ?? {}).sort((x, y) => y[1].calls - x[1].calls), g = T.gate ?? {};
      const n = calls(T.tools), errs = toolErrors(T.tools), gated = all.reduce((s, [, x]) => s + (x.gated ?? 0), 0);
      return [
        wide('Tools', tiles(
          tile('Tool calls', num(n), versus(n, P ? calls(P.tools) : null)),
          tile('Tools used', String(all.length), all.slice(0, 3).map(([k, x]) => `${k} ${num(x.calls)}`).join(' · ')),
          tile('Ended in an error', num(errs), `${share(errs, n)} of calls`),
          tile('Stopped before running', num(gated), 'by the gate, or not a guest\'s to use'),
          tile('You were asked', num(g.asked), `${num(g.approved)} approved · ${num(g.denied)} denied`),
          tile('Went ahead unanswered', num(g.timedOut), 'no answer in time'))),
        wide('Tool calls over time', overTime(d, [['', (b) => calls(b.tools)]], num, (b) => [`${num(toolErrors(b.tools))} errors`, ...top(b.tools, 4, (x) => x.calls).map(([k, x]) => `${k}: ${num(x.calls)}`)])),
        wide('Errors over time', overTime(d, [['', (b) => toolErrors(b.tools)]], num, (b) => top(b.tools, 4, (x) => x.errors ?? 0).filter(([, x]) => x.errors).map(([k, x]) => `${k}: ${num(x.errors)}`))),
        wide('Every tool', table(['Tool', 'Calls', 'Errors', 'Error rate', 'Average time', 'Longest', 'Total time', 'Stopped at the gate'],
          all.map(([k, x]) => [k, num(x.calls), num(x.errors), share(x.errors, x.calls), x.timed ? secs(x.ms / x.timed) : '—', x._maxMs != null ? secs(x._maxMs) : '—', dur(x.ms), num(x.gated)]))),
        card('Most used actions', rankOf(T.acts, (v) => `${num(v)} calls`, 20)),
        card('Most errors', ranked(all.filter(([, x]) => x.errors).sort((x, y) => y[1].errors - x[1].errors).slice(0, 12).map(([k, x]) => ({ name: k, value: x.errors, sub: `${share(x.errors, x.calls)} of its ${num(x.calls)} calls` })), (v) => `${num(v)} errors`, 'No tool errors in this time.')),
        card('Most time', ranked(all.filter(([, x]) => x.ms).sort((x, y) => y[1].ms - x[1].ms).slice(0, 12).map(([k, x]) => ({ name: k, value: x.ms, sub: `average ${secs(x.ms / x.timed)}` })), dur)),
        card('The approval gate, by tool', table(['Tool', 'Approved', 'Denied'], top(g.tool, 20, (x) => (x.approved ?? 0) + (x.denied ?? 0)).map(([k, x]) => [k, num(x.approved), num(x.denied)]), 'Nothing asked in this time.')),
      ];
    },

    Voice(d, T, P) {
      const x = T.voice ?? {};
      return [
        wide('Voice', tiles(
          tile('Time in calls', dur(x.callMs), join(versus(x.callMs ?? 0, P ? P.voice?.callMs ?? 0 : null), `${num(x.joins)} joins · ${num(x.drops)} drops`)),
          tile('Lines heard', num(x.heard), `${big(x.words ?? 0)} words from ${Object.keys(x.who ?? {}).length} people`),
          tile('Hearing a line', secs(pct(x.stt, 0.5)), `half were faster · 95% under ${secs(pct(x.stt, 0.95))}`),
          tile('Heard on this PC', share(x.local, x.heard), `${num(x.local)} lines Groq couldn't take · Groq at its limit ${num(x.rateLimited)} times`),
          tile('First sentence spoken', secs(pct(x.first, 0.5)), `after you stop talking, half the time · 95% under ${secs(pct(x.first, 0.95))}`),
          tile('Cut off', num(x.cuts), `someone talked over them · ${num(x.cutsSkipped)} more left alone`),
          tile('Voice fallbacks', num(x.ttsFallbacks), 'Fish failed, the neural voice spoke'),
          tile('This window\'s mic', num(x.windowHeard), `${dur((x.windowSeconds ?? 0) * 1000)} of sound`))),
        wide('Time in calls over time', overTime(d, [['', (b) => b.voice?.callMs]], hrs, (b) => [`${num(b.voice?.heard)} lines heard`])),
        wide('Lines heard over time', overTime(d, [['Heard by Groq', (b) => (b.voice?.heard ?? 0) - Math.min(b.voice?.heard ?? 0, b.voice?.local ?? 0), 's1'], ['Heard on this PC', (b) => Math.min(b.voice?.heard ?? 0, b.voice?.local ?? 0), 's2']], num)),
        card('Who was heard', rankOf(x.who, (v) => `${num(v)} lines`, 20)),
        card('Calls joined', rankOf(x.channel, (v) => `${num(v)} joins`, 10)),
        card('The ears', table(['Ear', 'Lines', 'Sound', 'Time (median)', 'Failed'], Object.entries(x.ear ?? {}).map(([e, y]) => [e === 'groq' ? 'Groq Whisper' : 'Whisper on this PC', num(y.n), dur((y.seconds ?? 0) * 1000), secs(pct(y.ms, 0.5)), num(y.failed)]), 'Counted from Dec 18 on.'),
          row('Lines this PC took over (all time counted)', num(x.local)), row('This PC\'s time on those', secs(pct(x.localMs, 0.5)))),
        card('Speaking', table(['Voice', 'Sentences', 'Characters', 'First sound (median)', 'Failed'], Object.entries(x.tts ?? {}).map(([e, y]) => [e === 'fish' ? 'Fish Audio' : 'Neural voice', num(y.n), num(y.chars), secs(pct(y.first, 0.5)), num(y.failed)]), 'Counted from Dec 18 on.')),
        wide('How hearing times spread', spread(x.stt)),
        wide('When in the week the room talks', heat(d.heat.heard, num, 'lines heard')),
      ];
    },

    Quality(d, T, P) {
      const q = T.quality ?? {}, k = T.talk ?? {};
      return [
        wide('How good the replies were', tiles(
          tile('Claims backed', q.checks ? `${Math.round(q.pctSum / q.checks)}%` : '—', q.checks ? `by what they were given · average of ${num(q.checks)} checked replies` : 'no replies checked in this time'),
          tile('Claims checked', num(q.claims), `${num(q.supported)} backed · ${num(q.missing)} not in what they had`),
          tile('Contradicted claims', num(q.contradicted), `in ${num(q.repliesContradicted)} replies`, q.contradicted ? 'bad' : ''),
          tile('Replies 80% backed or better', num(q.high), `${num(q.low)} under 50%`),
          tile('Revised before being said', num(q.revised), 'Revised reply on'),
          tile('Sent back to act', num(q.nudges), 'said they would and called no tool'),
          tile('Loops cut', num(q.loopCuts), 'a repeated sentence or a failing call'),
          tile('Empty answers', num(q.blocked), `the model sent nothing · ${money(T.cost?.blockedUsd)} charged`),
          tile('Went silent', num(q.slow), 'the model stalled and was asked again'),
          tile('Stopped partway', num(k.stopped), `${share(k.stopped, k.turns)} of replies`),
          tile('Failed', num(k.failed), `${share(k.failed, k.turns)} of replies`),
          tile('Checks that failed', num(q.checksFailed), `${num(q.noClaims)} replies had no factual claims`))),
        wide('Claims backed over time (the average of the checked replies)', overTime(d, [['', (b) => (b.quality?.checks ? b.quality.pctSum / b.quality.checks : 0)]], (v) => `${Math.round(v)}%`, (b) => [`${num(b.quality?.checks)} replies checked`, `${num(b.quality?.contradicted)} contradicted claims`])),
        wide('Send-backs and loops over time', overTime(d, [['Sent back to act', (b) => b.quality?.nudges, 's1'], ['Loops cut', (b) => b.quality?.loopCuts, 's2'], ['Empty or silent answers', (b) => (b.quality?.blocked ?? 0) + (b.quality?.slow ?? 0), 's3']], num)),
        wide('Stopped and failed replies over time', overTime(d, [['Stopped', (b) => b.talk?.stopped, 's1'], ['Failed', (b) => b.talk?.failed, 's2']], num)),
        card('Checked by', rankOf(q.checkedBy, (v) => `${num(v)} checks`, 8, short)),
        card('How long a check takes', row('Half under', secs(pct(q.checkMs, 0.5))), row('95% under', secs(pct(q.checkMs, 0.95))), row('Checks timed', num(q.checkMs?.n))),
      ];
    },

    Mind(d, T) {
      const m = T.mind ?? {};
      return [
        wide('Their mind', tiles(
          tile('Temperature', m.tempN ? (m.tempSum / m.tempN).toFixed(2) : '—', m.tempN ? `from ${m._minTemp?.toFixed(2)} to ${m._maxTemp?.toFixed(2)} · the pressure sets it` : ''),
          tile('Feelings fired', num(Object.values(m.fired ?? {}).reduce((s, v) => s + v, 0)), top(m.fired, 3).map(([k, v]) => `${k} ${v}`).join(' · ')),
          tile('Journal thoughts', num(m.thoughts), 'written in the background'),
          tile('Thinking passes', num(m.passes), `${num(m.passThoughts)} thoughts · ${num(m.bringUps)} things to bring up`),
          tile('Memory searches', num(m.searches), `by meaning · half under ${secs(pct(m.searchMs, 0.5))} · ${share(m.searchesHit, m.searches)} found something`),
          tile('Follow-ups from memory', num(m.followUps), 'a line added after the answer'),
          tile('Facts learned', num(m.factsAdded), `${num(m.factsReinforced)} reinforced · ${num(m.pruned)} pruned`),
          tile('Lines indexed', big(m.embedded ?? 0), `${num(m.upkeep)} upkeep passes · ${dur(m.upkeepMs)}`))),
        wide('Temperature over time (the average)', overTime(d, [['', (b) => (b.mind?.tempN ? b.mind.tempSum / b.mind.tempN : 0)]], (v) => v.toFixed(2), (b) => [b.mind?.tempN ? `from ${b.mind._minTemp?.toFixed(2)} to ${b.mind._maxTemp?.toFixed(2)}` : null])),
        wide('Thoughts over time', overTime(d, [['Journal thoughts', (b) => b.mind?.thoughts, 's1'], ['From thinking passes', (b) => b.mind?.passThoughts, 's2']], num)),
        card('Feelings that fired', rankOf(m.fired, (v) => `${num(v)} times`, 20)),
        card('What became of what they wanted to say', rankOf(m.uptake, (v) => `${num(v)} times`, 10)),
        card('Kinds of thought', rankOf(m.thoughtKind, (v) => `${num(v)} thoughts`, 10)),
        wide('Memory searches over time', overTime(d, [['', (b) => b.mind?.searches]], num, (b) => [`half under ${secs(pct(b.mind?.searchMs, 0.5))}`, `${num(b.mind?.followUps)} follow-ups`])),
      ];
    },

    Work(d, T, P) {
      const w = T.work ?? {}, st = w.steps ?? {};
      return [
        wide('Their work', tiles(
          tile('Project steps done', num(st.done), join(versus(st.done ?? 0, P ? P.work?.steps?.done ?? 0 : null), `${num(st.failed)} failed`)),
          tile('Worker time', dur(w.stepMs), 'on the steps that finished'),
          tile('Plans and updates', num(w.plans), `plans · ${num(w.posts)} updates posted`),
          tile('Research reports', num(w.reports), `${num(w.searches)} searches · ${num(w.papers)} papers · ${num(w.pages)} pages read`),
          tile('Songs made', num(w.songs), `${dur((w.songSeconds ?? 0) * 1000)} of music · ${num(w.plays)} plays`),
          tile('Screen', num((w.screen ?? 0) + (w.screenTries ?? 0)), `events · ${num(w.looks)} looks · ${num(w.looksFailed)} failed looks`),
          tile('Background jobs', num(w.jobs), 'started'),
          tile('Plan calls', num(Object.values(w.subs ?? {}).reduce((s, x) => s + (x.calls ?? 0), 0)), Object.entries(w.subs ?? {}).map(([e, x]) => `${plan(e)} ${num(x.calls)}`).join(' · ')),
          tile('The site', num(w.site), `${num(w.siteTalk)} talk · ${num(w.siteGames)} games`),
          tile('Spoke up with a report', num(w.spokeUp), `the room weighed ${num(w.watch)} times`))),
        wide('Project steps over time', overTime(d, [['Done', (b) => b.work?.steps?.done, 's1'], ['Failed', (b) => b.work?.steps?.failed, 's2']], num)),
        card('By project', ranked(top(w.project, 15, (x) => (x.done ?? 0) + (x.failed ?? 0)).map(([k, x]) => ({ name: k.replace(/^\d{8}-/, ''), value: (x.done ?? 0) + (x.failed ?? 0), sub: `${num(x.done)} done · ${num(x.failed)} failed` })), (v) => `${num(v)} steps`)),
        card('Plan calls', table(['Plan', 'Calls', 'Time', 'Characters', 'Trouble'], Object.entries(w.subs ?? {}).map(([e, x]) => [plan(e), num(x.calls), dur(x.ms), big(x.chars ?? 0), num(x.trouble)])),
          ...Object.entries(w.subs ?? {}).map(([e, x]) => row(`${plan(e)} worked for`, top(x.for, 5).map(([k, v]) => `${k} ${num(v)}`).join(' · ')))),
        wide('Research reports over time', overTime(d, [['', (b) => b.work?.reports]], num, (b) => [`${num(b.work?.searches)} searches`, `${num(b.work?.pages)} pages read`])),
        wide('Songs made over time', overTime(d, [['', (b) => b.work?.songs]], num)),
        card('On the server', rankOf(w.mod, (v) => `${num(v)} times`, 15)),
        card('Guests', rankOf(w.guests, (v) => `${num(v)} times`, 8)),
        card('Reply slots used', rankOf(w.slot, (v) => `${num(v)} times`, 8)),
        card('Who wrote the reports', rankOf(w.reportBy, (v) => `${num(v)} reports`, 8, short)),
      ];
    },

    System(d, T, P) {
      const s = T.system ?? {}, p = T.proc ?? {}, span = d.range.toMs - d.range.fromMs, win = s.window ?? {};
      const rows = Object.values(T.rows ?? {}).reduce((x, y) => x + y, 0);
      return [
        wide('The system', tiles(
          tile('Online', share(s.upMs, span), `${dur(s.upMs)} of ${dur(span)}`),
          tile('Starts', num(s.starts), `${num(s.restarts)} restarts asked for · ${num(s.windowClosed)} times their window was closed`),
          tile('Crashes', num(s.crashes), 'ended with an error', s.crashes ? 'bad' : ''),
          tile('Errors', num(s.errors), versus(s.errors ?? 0, P ? P.system?.errors ?? 0 : null)),
          tile('Discord reconnects', num(s.gateway), 'the connection dropped and came back'),
          tile('Memory', p.n ? bytes(p.rss / p.n) : bytes(d.now.rss), p.n ? `average · peak ${bytes(p._maxRss)} · now ${bytes(d.now.rss)}` : 'right now · measured from Dec 18 on'),
          tile('Processor time', p.n ? dur(p.cpuMs) : '—', p.n && s.upMs ? `${share(p.cpuMs, s.upMs)} of one core while online` : 'measured from Dec 18 on'),
          tile('Worst freeze', p.n ? secs(p._maxLag) : '—', p.n ? `${num(p.freezes)} minutes with a freeze over 100 ms` : 'measured from Dec 18 on'),
          tile('Window requests', num(win.requests), win.requests ? `average ${secs(win.ms / win.requests)} · ${num(win.errors)} failed` : 'counted from Dec 18 on'),
          tile('Rows logged', big(rows), `${Object.keys(T.rows ?? {}).length} kinds`))),
        wide('Time online over time', overTime(d, [['', (b) => b.system?.upMs]], hrs, (b) => [`${num(b.system?.starts)} starts`, `${num(b.system?.crashes)} crashes`])),
        wide('Errors over time', overTime(d, [['', (b) => b.system?.errors]], num, (b) => top(b.system?.errWhere, 4).map(([k, v]) => `${k}: ${num(v)}`))),
        card('Errors by place', ranked(top(s.errWhere, 20).map(([k, v]) => ({ name: k, value: v, sub: s.errLast?.[k]?._last ? `last: ${s.errLast[k]._last.message}` : '' })), (v) => `${num(v)} errors`, 'No errors in this time.')),
        card('Their own process', ...(p.n ? [row('Memory, average', bytes(p.rss / p.n)), row('Memory, peak', bytes(p._maxRss)), row('JavaScript memory, average', bytes(p.heap / p.n)), row('Processor time', dur(p.cpuMs)), row('Worst freeze', secs(p._maxLag)), row('A minute\'s worst freeze, half under', secs(pct(p.lag, 0.5))), row('Minutes measured', num(p.n))] : [el('p.empty', { text: 'Measured once a minute from Dec 18 on.' })])),
        wide('Memory over time (the average)', overTime(d, [['', (b) => (b.proc?.n ? b.proc.rss / b.proc.n : 0)]], bytes, (b) => [b.proc?.n ? `peak ${bytes(b.proc._maxRss)}` : null])),
        card('What the PC watch noted', rankOf(s.pc, (v) => `${num(v)} times`, 10)),
        card('What was changed', rankOf(s.changed, (v) => `${num(v)} times`, 8, (k) => ({ 'voice-set': 'Their voice', rules: 'Your rules', settings: 'Settings', persona: 'Their persona' }[k] ?? k))),
        card('What gets logged', rankOf(T.rows, (v) => `${num(v)} rows`, 25)),
        card('The records on disk', row('Analytics', `${bytes(d.store.analyticsBytes)} · ${num(d.store.days)} days`), row('The log', bytes(d.store.logBytes + d.store.oldLogBytes)), row('Memory', bytes(d.store.memoryBytes)), row('The audit log', bytes(d.store.auditBytes)), row('The PC\'s history', bytes(d.store.pcBytes))),
      ];
    },
  };

  let reload = null; // the open page's own load(), for a card that changes a setting
  window.pages ??= {};
  for (const name of PAGES) {
    window.pages[`Analytics/${name}`] = {
      mount(root) {
        const body = el('div.grid');
        const note = el('span.an-note');
        const fromIn = el('input.field', { type: 'date', 'aria-label': 'From', value: sel.from ?? '' });
        const toIn = el('input.field', { type: 'date', 'aria-label': 'To', value: sel.to ?? '' });
        const chips = el('div.chips.inline.an-chips', {}, ...RANGES.map(([id, label]) => el('button', { type: 'button', text: label, 'aria-selected': String(!sel.from && sel.range === id), onclick: () => pick({ range: id }) })));
        const bar = el('div.an-bar', {}, chips, el('span.an-note', { text: 'or from' }), fromIn, el('span.an-note', { text: 'to' }), toIn,
          el('button.btn.small', { type: 'button', text: 'Show', onclick: () => { if (!fromIn.value) return toast('Pick the first day.', true); pick({ from: fromIn.value, to: toIn.value || fromIn.value }); } }),
          action('Save as a spreadsheet', async () => {
            const f = await api.get(`/api/analytics/csv?${query()}`);
            const a = el('a', { href: URL.createObjectURL(new Blob([f.csv], { type: 'text/csv' })), download: f.name });
            document.body.append(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
          }, 'small'), note);
        root.append(bar, body);

        function pick(next) {
          sel = next;
          localStorage.setItem('jarvis-analytics-range', JSON.stringify(sel));
          for (const c of chips.children) c.setAttribute('aria-selected', String(!sel.from && c.textContent === RANGES.find(([id]) => id === sel.range)?.[1]));
          if (!sel.from) { fromIn.value = ''; toIn.value = ''; }
          load(true);
        }
        let busy = false, alive = true;
        async function load(force = false) {
          if (busy) return;
          busy = true;
          try {
            const d = await fetchData(force);
            if (!alive) return;
            const y = window.scrollY, inner = document.getElementById('page')?.scrollTop;
            body.replaceChildren(...DRAW[name](d, d.total, d.prev).filter(Boolean));
            note.textContent = `${d.range.from === d.range.to ? d.range.from : `${d.range.from} to ${d.range.to}`}${d.prev ? ' · compared with the same length of time before' : ''} · by the ${d.per}`;
            window.scrollTo(0, y); if (inner != null) document.getElementById('page').scrollTop = inner;
          } catch (err) { if (alive) body.replaceChildren(el('p.empty', { text: err.message })); }
          finally { busy = false; }
        }
        reload = () => load(true);
        load();
        // Kept up while it's open: every 20 s (the counts move as things happen).
        const timer = setInterval(() => { if (!document.hidden && !tipBox?.matches(':not([hidden])')) load(true); }, 20_000);
        const off = api.on('online', () => load(true));
        return () => { alive = false; clearInterval(timer); off(); if (tipBox) tipBox.hidden = true; if (reload) reload = null; };
      },
    };
  }
})();
