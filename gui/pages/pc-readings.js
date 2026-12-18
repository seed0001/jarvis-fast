// PC / Readings: this PC as Jarvis watches it (machine.js, every 5 seconds). The main numbers up top, the history of any
// reading as a chart (an hour to a month), every live reading by part, what's using the PC, the alert rules and what
// they caught, and the full specs.
(() => {
  const { el, time, toast, action, chart } = ui;
  const UNIT = { Temperature: '°C', Load: '%', Control: '%', Level: '%', Clock: ' MHz', Power: ' W', Voltage: ' V', Fan: ' RPM', Data: ' GB', SmallData: ' MB', Latency: ' ms', Flow: ' L/h', Frequency: ' Hz', Energy: ' mWh', Current: ' A' };
  const rate = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(1)} GB/s` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} MB/s` : v >= 1e3 ? `${Math.round(v / 1e3)} KB/s` : `${Math.round(v)} B/s`);
  const axis = (type) => (v) => (type === 'Throughput' ? rate(v) : type === 'Voltage' ? `${v.toFixed(2)} V` : `${Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10}${UNIT[type] ?? ''}`);
  const HOURS = [[1, 'Hour'], [6, '6 hours'], [24, 'Day'], [168, 'Week'], [720, 'Month']];
  const PART = { Cpu: 'Processor', GpuAmd: 'Graphics', GpuNvidia: 'Graphics', GpuIntel: 'Graphics', Memory: 'Memory', Motherboard: 'Motherboard', SuperIO: 'Motherboard', Storage: 'Drive', Disk: 'Drive', Volume: 'Drive space', Network: 'Network', Ping: 'Pings', Battery: 'Battery', Psu: 'Power supply', Cooler: 'Cooling', EmbeddedController: 'Motherboard' };

  window.pages ??= {};
  window.pages['PC/Readings'] = {
    mount(root) {
      let now = null, info = null, picked = null, hours = 1;

      // ---- the main numbers ----
      const tiles = el('div.ways');
      const takenLine = el('div.stat-sub');
      const tilesCard = el('section.card.wide', {}, el('h2', { text: 'Right now' }), takenLine, tiles);
      const find = (re) => now?.items.find((i) => re.test(i.key));
      function mainTiles() {
        const gpu = now.main_gpu ? now.main_gpu.replace(/[()]/g, '\\$&') : null;
        const g = (s) => (gpu ? find(new RegExp(`^Gpu[^|]*\\|${gpu}\\|${s}$`)) : null);
        // A temperature or power of exactly 0 is the sensor not reading (the 9800X3D through the sensor library, found
        // 2026-12-17), not the part: said so instead of "0°C".
        const real = (i, what) => (i && i.v === 0 && /^(Temperature|Power)$/.test(i.type) ? { text: `${what} can't be read` } : i);
        const ramUsed = find(/^Memory\|Total Memory\|Data\|Memory Used$/), ramFree = find(/^Memory\|Total Memory\|Data\|Memory Available$/);
        return [
          ['Processor', find(/^Cpu\|[^|]*\|Load\|CPU Total$/), real(find(/^Cpu\|[^|]*\|Temperature\|Core \(Tctl\/Tdie\)$/), 'temperature')],
          ['Memory', find(/^Memory\|Total Memory\|Load\|Memory$/), ramUsed && ramFree ? { text: `${ramUsed.v.toFixed(1)} of ${Math.round(ramUsed.v + ramFree.v)} GB` } : null],
          [`Graphics${now.main_gpu ? ` · ${now.main_gpu.replace(/^AMD Radeon /, '')}` : ''}`, g('Load\\|GPU Core'), g('Temperature\\|GPU Core')],
          ['Hot spot', g('Temperature\\|GPU Hot Spot'), g('Fan\\|GPU Fan')],
          ['Graphics memory', g('Load\\|VRAM Used'), g('SmallData\\|GPU Memory Used')],
          ['Graphics power', g('Power\\|GPU Package'), find(/^Cpu\|[^|]*\|Power\|Package$/)?.v ? { text: `processor ${find(/^Cpu\|[^|]*\|Power\|Package$/).text}` } : null],
          ['Internet ping', find(/^Ping\|Internet\|/), find(/^Ping\|Router\|/) ? { text: `router ${find(/^Ping\|Router\|/).text}` } : null],
        ].filter(([, a]) => a);
      }
      function drawTiles() {
        takenLine.textContent = now.t ? `Taken ${Math.max(0, Math.round((Date.now() - now.t) / 1000))} s ago · click any number for its history${now.admin === false ? ` · ${api.assistant} runs as a normal user, so processor temperatures, fans and voltages can't be read` : ''}` : `No readings yet: the sensors start about ten seconds after ${api.assistant} does.`;
        tiles.replaceChildren(...mainTiles().map(([name, a, b]) => {
          const t = el('button.way.tile', { type: 'button', title: a.label ? `History of ${a.label}` : '', onclick: () => a.key && pick(a.key) },
            el('div.way-name', { text: name }), el('div.way-num', { text: a.text }), el('div.way-sub', { text: b?.text ?? '' }));
          if (picked === a.key) t.classList.add('on');
          return t;
        }));
      }

      // ---- history ----
      const canvas = el('canvas.chart');
      const pickSel = el('select.field', { 'aria-label': 'Reading', onchange: () => pick(pickSel.value) });
      const hourChips = el('div.chips', {}, ...HOURS.map(([h, label]) => el('button', { type: 'button', text: label, 'aria-selected': String(h === hours), onclick: () => { hours = h; for (const c of hourChips.children) c.setAttribute('aria-selected', String(c.textContent === label)); history(); } })));
      const statsLine = el('div.stat-sub');
      const histCard = el('section.card.wide', {}, el('h2', { text: 'History' }), el('div.builder', {}, pickSel, hourChips), canvas, statsLine);
      async function history() {
        if (!picked) return;
        try {
          const d = (await api.get(`/api/pc/series?k=${encodeURIComponent(picked)}&hours=${hours}`))[picked];
          chart(canvas, d?.points ?? [], axis(d?.type));
          const s = d?.stats;
          statsLine.textContent = s ? `${d.label}: now ${s.now} · average ${s.avg} · low ${s.min} · peak ${s.max} · 95% of the time under ${s.p95}${s.loss ? ` · ${s.loss}% of pings lost` : ''}` : `${d?.label ?? ''}: nothing recorded in this time.`;
        } catch (err) { statsLine.textContent = err.message; }
      }
      function pick(key) { picked = key; if (pickSel.value !== key) pickSel.value = key; drawTiles(); drawAll(); history(); histCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
      function fillPicker() {
        const keep = pickSel.value;
        const groups = new Map();
        for (const i of now.items) { const k = `${PART[i.hw_type] ?? i.hw_type} · ${i.hw}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); }
        pickSel.replaceChildren(...[...groups].map(([k, items]) => el('optgroup', { label: k }, ...items.map((i) => el('option', { value: i.key, text: i.label })))));
        pickSel.value = keep || picked || '';
      }

      // ---- every reading ----
      const search = el('input.field', { type: 'search', placeholder: 'Find a reading: gpu temperature, fan, ping, download…', 'aria-label': 'Find a reading', oninput: () => drawAll() });
      const allBox = el('div.readings');
      const allCard = el('section.card.wide', {}, el('h2', { text: 'Every reading' }), search, allBox);
      function drawAll() {
        const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
        const groups = new Map();
        for (const i of now.items) {
          const hay = `${i.key} ${i.label} ${PART[i.hw_type] ?? ''}`.toLowerCase().replace(/\|/g, ' ');
          if (!words.every((w) => hay.includes(w))) continue;
          const k = `${PART[i.hw_type] ?? i.hw_type} · ${i.hw}`;
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(i);
        }
        allBox.replaceChildren(...(groups.size ? [...groups].map(([k, items]) => el('div.rgroup', {}, el('div.rgroup-name', { text: k }),
          ...items.map((i) => el(`button.rrow${picked === i.key ? '.on' : ''}`, { type: 'button', onclick: () => pick(i.key) }, el('span', { text: i.name + (i.type === 'Temperature' && !/temp/i.test(i.name) ? ' temperature' : '') }), el('span.rval', { text: i.text }))))) : [el('p.empty', { text: 'No reading matches.' })]));
      }

      // ---- what's using it ----
      const topOut = el('pre.out', { hidden: true });
      const topCard = el('section.card', {}, el('h2', { text: 'What\'s using the PC' }),
        el('p.hint', { text: 'Every program by processor, memory, disk and graphics card, right now.' }),
        el('div.btn-row', {}, action('Look now', async () => { topOut.hidden = false; topOut.textContent = 'Looking…'; topOut.textContent = (await api.post('/api/pc/top', { n: 15 })).text; }, 'primary')), topOut);

      // ---- alerts ----
      const alertList = el('div.wfs');
      const going = el('div.stat-sub');
      const events = el('div.jobs');
      const alertCard = el('section.card', {}, el('h2', { text: 'Alerts' }), el('p.hint', { text: 'When a reading stays past its line, you get a DM.' }), going, alertList);
      const eventCard = el('section.card', {}, el('h2', { text: 'What the watch caught' }), events);
      const lineOf = (r) => (r.equals === -1 ? 'stops answering' : r.above != null ? `above ${r.above}` : `below ${r.below}`);
      function drawAlerts() {
        going.textContent = info.active.length ? `Going now: ${info.active.map((a) => `${a.rule} (${a.reading}) since ${time(a.since)}`).join('; ')}` : 'Nothing past its line right now.';
        alertList.replaceChildren(...info.alerts.map((r) => {
          const off = r.enabled === false;
          const change = action('Change', async () => {
            if (r.equals === -1) {
              const s = await ui.ask(`How many seconds without an answer before you hear about the ${r.say}?`, String(r.for_s));
              if (s == null) return;
              toast((await api.post('/api/pc/set_alert', { rule: r.id, for_s: Number(s) })).text);
            } else {
              const v = await ui.ask(`Tell you when the ${r.say} goes ${r.above != null ? 'above' : 'below'}:`, String(r.above ?? r.below));
              if (v == null) return;
              const s = await ui.ask('…and stays there for how many seconds?', String(r.for_s));
              if (s == null) return;
              toast((await api.post('/api/pc/set_alert', { rule: r.id, [r.above != null ? 'above' : 'below']: Number(v), for_s: Number(s) })).text);
            }
            loadInfo();
          }, 'small');
          const toggle = action(off ? 'Turn on' : 'Turn off', async () => { toast((await api.post('/api/pc/set_alert', { rule: r.id, enabled: off })).text); loadInfo(); }, 'small');
          return el('div.wf', {}, el('div.wf-row', {}, el('div.wf-main', {},
            el('div.wf-name', {}, r.say[0].toUpperCase() + r.say.slice(1), ' ', el(`span.tag${off ? '' : '.voice'}`, { text: off ? 'Off' : 'On' })),
            el('div.wf-meta', { text: `${lineOf(r)} for ${r.for_s} s` })), el('div.btn-row', {}, change, toggle)));
        }));
        const ev = info.events.filter((e) => e.kind !== 'security');
        events.replaceChildren(...(ev.length ? ev.slice(0, 40).map((e) => el(`div.job${e.level === 'warn' || e.level === 'high' ? '.bad' : ''}`, {},
          el('div.job-head', {}, el('span.job-time', { text: time(e.t) }), el('span.tag', { text: e.kind })), el('div.job-task', { text: e.text }))) : [el('p.empty', { text: 'Nothing yet.' })]));
      }

      // ---- specs ----
      const specsOut = el('pre.out');
      const specsCard = el('section.card.wide', {}, el('h2', { text: 'This PC' }), specsOut,
        el('div.btn-row', {}, action('Read the specs again', async () => { specsOut.textContent = 'Reading every part (about a minute)…'; specsOut.textContent = (await api.post('/api/pc/specs')).text; })));

      root.append(el('div.grid', {}, tilesCard, histCard, allCard, topCard, alertCard, eventCard, specsCard));

      async function loadNow() {
        try {
          now = await api.get('/api/pc/now');
          drawTiles(); drawAll(); fillPicker();
          if (!picked && now.items.length) pick((find(/^Cpu\|[^|]*\|Load\|CPU Total$/) ?? now.items[0]).key);
        } catch (err) { takenLine.textContent = err.message; }
      }
      async function loadInfo() {
        try { info = await api.get('/api/pc/info'); drawAlerts(); specsOut.textContent = info.specsText ?? 'The specs haven\'t been read yet.'; } catch (err) { going.textContent = err.message; }
      }
      loadNow(); loadInfo();
      const t1 = setInterval(loadNow, 5000);
      const t2 = setInterval(() => { loadInfo(); if (hours <= 6) history(); }, 30_000);
      const onResize = () => history();
      window.addEventListener('resize', onResize);
      const off = api.on('online', () => { loadNow(); loadInfo(); });
      return () => { clearInterval(t1); clearInterval(t2); window.removeEventListener('resize', onResize); off(); };
    },
  };
})();
