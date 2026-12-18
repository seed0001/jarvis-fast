// Screen / Schedules: workflows that run by themselves (while Jarvis is running; you get a DM after each run). Every
// schedule with when it runs next and last ran, on/off, run now, change, remove; and a new schedule for any saved
// workflow, picked in words (every day at, weekdays at, certain days, every so many minutes or hours) or as cron.
(() => {
  const { el, time, toast, action } = ui;
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const clock = (h, m) => new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  window.pages ??= {};
  window.pages['Screen/Schedules'] = {
    mount(root) {
      let data = null;

      // ---- the builder ----
      const wfPick = el('select.field', { 'aria-label': 'Workflow' });
      const how = el('select.field', { 'aria-label': 'How often' },
        ...[['daily', 'Every day'], ['weekdays', 'Weekdays (Mon–Fri)'], ['weekends', 'Weekends'], ['days', 'Certain days'], ['minutes', 'Every few minutes'], ['hours', 'Every few hours'], ['cron', 'Cron line']]
          .map(([v, t]) => el('option', { value: v, text: t })));
      const at = el('input.field.small', { type: 'time', value: '08:00', 'aria-label': 'At' });
      const every = el('input.field.small', { type: 'number', min: 1, max: 59, value: 30, 'aria-label': 'Every' });
      const everyUnit = el('span.unit');
      const cronBox = el('input.field', { type: 'text', placeholder: 'minute hour day month weekday, e.g. 0 8 * * 1-5', 'aria-label': 'Cron line' });
      const dayBoxes = DAYS.map((d, i) => el('label.day', {}, el('input', { type: 'checkbox', value: i, ...(i >= 1 && i <= 5 && { checked: true }) }), d));
      const daysRow = el('div.days', {}, ...dayBoxes);
      const preview = el('div.stat-sub');
      const atRow = el('label.labeled', {}, 'At ', at);
      const everyRow = el('label.labeled', {}, 'Every ', every, everyUnit);

      function built() {
        const [H, M] = (at.value || '08:00').split(':').map(Number);
        const n = Math.max(1, Math.round(Number(every.value) || 1));
        switch (how.value) {
          case 'daily': return { cron: `${M} ${H} * * *`, when: `every day at ${clock(H, M)}` };
          case 'weekdays': return { cron: `${M} ${H} * * 1-5`, when: `weekdays at ${clock(H, M)}` };
          case 'weekends': return { cron: `${M} ${H} * * 0,6`, when: `weekends at ${clock(H, M)}` };
          case 'days': {
            const picked = dayBoxes.filter((b) => b.firstChild.checked).map((b) => Number(b.firstChild.value));
            if (!picked.length) return { error: 'Pick at least one day.' };
            return { cron: `${M} ${H} * * ${picked.join(',')}`, when: `${picked.map((d) => DAY_NAMES[d]).join(', ')} at ${clock(H, M)}` };
          }
          case 'minutes': return n > 59 ? { error: 'Up to 59 minutes; use hours past that.' } : { cron: `*/${n} * * * *`, when: n === 1 ? 'every minute' : `every ${n} minutes` };
          case 'hours': return n > 23 ? { error: 'Up to 23 hours; use a daily schedule past that.' } : { cron: `0 */${n} * * *`, when: n === 1 ? 'every hour, on the hour' : `every ${n} hours, on the hour` };
          default: return cronBox.value.trim() ? { cron: cronBox.value.trim(), when: null } : { error: 'Type the cron line.' };
        }
      }
      function shape() {
        const v = how.value;
        atRow.hidden = !['daily', 'weekdays', 'weekends', 'days'].includes(v);
        daysRow.hidden = v !== 'days';
        everyRow.hidden = !['minutes', 'hours'].includes(v);
        everyUnit.textContent = v === 'hours' ? 'hours' : 'minutes';
        every.max = v === 'hours' ? 23 : 59;
        cronBox.hidden = v !== 'cron';
        const b = built();
        preview.textContent = b.error ? b.error : `Runs ${b.when ?? `on the cron line ${b.cron}`}  ·  cron: ${b.cron}`;
      }
      for (const x of [how, at, every, cronBox, ...dayBoxes.map((b) => b.firstChild)]) { x.addEventListener('input', shape); x.addEventListener('change', shape); }
      const setBtn = action('Set the schedule', async () => {
        if (!wfPick.value) throw new Error('Pick a workflow first.');
        const b = built();
        if (b.error) throw new Error(b.error);
        const r = await api.post('/api/workflows/schedule', { name: wfPick.value, cron: b.cron, when: b.when ?? undefined });
        toast(r.text); load();
      }, 'primary');
      const builder = el('section.card.wide', {}, el('h2', { text: 'Schedule a workflow' }),
        el('p.hint', { text: `It runs by itself while ${api.assistant} is running, and you get a DM after each run. A workflow that already has a schedule gets this one instead.` }),
        el('div.builder', {}, el('label.labeled', {}, 'Workflow ', wfPick), el('label.labeled', {}, 'How often ', how), atRow, everyRow, cronBox),
        daysRow, preview, el('div.btn-row', {}, setBtn));

      // ---- the schedules ----
      const list = el('div.wfs');
      const count = el('span.count');
      const listCard = el('section.card.wide', {}, el('h2', {}, 'Schedules ', count), list);

      function row(w) {
        const s = w.schedule;
        const toggle = action(s.on ? 'Pause' : 'Turn on', async () => { const r = await api.post(`/api/workflows/${s.on ? 'off' : 'on'}`, { name: w.name }); toast(r.text); load(); }, s.on ? '' : 'primary');
        const runBtn = action('Run now', async () => { await api.post('/api/workflows/run', { name: w.name }); toast(`Running “${w.name}”.`); load(); });
        runBtn.disabled = !!(data.busy || data.recording || data.windowRun);
        const change = el('button.btn', { type: 'button', text: 'Change', onclick: () => { wfPick.value = w.name; builder.scrollIntoView({ behavior: 'smooth' }); } });
        const remove = action('Remove', async () => {
          if (!confirm(`Take the schedule off “${w.name}”? The workflow itself stays.`)) return;
          const r = await api.post('/api/workflows/unschedule', { name: w.name }); toast(r.text); load();
        }, 'danger');
        return el('div.wf', {}, el('div.wf-row', {},
          el('div.wf-main', {},
            el('div.wf-name', {}, w.name, ' ', el(`span.tag${s.on ? '.voice' : ''}`, { text: s.on ? 'On' : 'Paused' })),
            el('div.wf-meta', { text: [`Runs ${s.text || `on ${s.cron}`}`, s.on && w.next ? `next ${time(w.next)}` : null, s.lastRun ? `last ran ${time(s.lastRun)}` : 'hasn\'t run yet', `cron ${s.cron}`].filter(Boolean).join(' · ') })),
          el('div.btn-row', {}, toggle, runBtn, change, remove)));
      }

      function draw() {
        const keep = wfPick.value;
        wfPick.replaceChildren(el('option', { value: '', text: data.workflows.length ? 'Pick one…' : 'No saved workflows yet' }), ...data.workflows.map((w) => el('option', { value: w.name, text: w.name })));
        if (data.workflows.some((w) => w.name === keep)) wfPick.value = keep;
        const scheduled = data.workflows.filter((w) => w.schedule?.cron).sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity));
        count.textContent = scheduled.length || '';
        list.replaceChildren(...(scheduled.length ? scheduled.map(row) : [el('p.empty', { text: 'No workflow runs on a schedule yet.' })]));
      }
      const load = () => api.get('/api/workflows').then((d) => { data = d; draw(); }).catch((err) => list.replaceChildren(el('p.empty', { text: err.message })));

      root.append(el('div.grid', {}, listCard, builder));
      shape();

      const offs = [
        api.on('event', (e) => { if (e.kind === 'screen' && e.phase === 'done') { toast(e.text.split('\n')[0], !e.ok); load(); } }),
        api.on('online', load),
      ];
      const timer = setInterval(load, 15_000);
      load();
      return () => { clearInterval(timer); offs.forEach((off) => off()); };
    },
  };
})();
