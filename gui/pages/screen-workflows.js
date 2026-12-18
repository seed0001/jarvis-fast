// Screen / Workflows: things the assistant has been shown once and does again. Recording (start, stop and save, throw away), saving
// their last screen task as one, every saved workflow with its steps in plain words (run, rename, delete), and routines
// (a new workflow that runs saved ones in order).
(() => {
  const { el, time, toast, action } = ui;

  window.pages ??= {};
  window.pages['Screen/Workflows'] = {
    mount(root) {
      let data = null;
      const open = new Set(); // workflows whose steps are showing

      // ---- recording ----
      const recName = el('input.field', { type: 'text', placeholder: 'What to call it (you can name it after, too)', 'aria-label': 'Workflow name' });
      const recState = el('div.stat-sub');
      const recStart = action('Start recording', async () => {
        const r = await api.post('/api/workflows/record', { name: recName.value.trim() || undefined });
        toast(r.text.split('.')[0] + '.'); load();
      }, 'primary');
      const recStop = action('Stop and save', async () => {
        const r = await api.post('/api/workflows/stop_recording', { name: recName.value.trim() || undefined });
        toast(r.text.split('\n')[0]); recName.value = ''; load();
      }, 'primary');
      const recCancel = action('Throw it away', async () => { const r = await api.post('/api/workflows/cancel_recording'); toast(r.text); load(); }, 'danger');
      const recCard = el('section.card', {}, el('h2', { text: 'Record one' }),
        el('p.hint', { text: `Everything you do is recorded, in every app: clicks, drags, scrolls, typing, windows opened, moved or sized. Passwords are never kept. You can also just say ${api.named ? `“${api.Assistant}, record this”` : '“record this” after their name'} and “stop recording”.` }),
        recState, el('div.inline', {}, recName), el('div.btn-row.top-gap', {}, recStart, recStop, recCancel));

      // ---- save their last task ----
      const lastName = el('input.field', { type: 'text', placeholder: 'Name for it', 'aria-label': 'Name for the last task' });
      const lastSub = el('div.stat-sub');
      const lastBtn = action('Keep it', async () => {
        const n = lastName.value.trim();
        if (!n) throw new Error('Give it a name first.');
        const r = await api.post('/api/workflows/save_last', { name: n });
        toast(r.text.split('\n')[0]); lastName.value = ''; load();
      }, 'primary');
      const lastCard = el('section.card', {}, el('h2', { text: 'Keep their last task' }), lastSub, el('div.inline', {}, lastName, lastBtn));

      // ---- the list ----
      const list = el('div.wfs');
      const count = el('span.count');
      const listCard = el('section.card.wide', {}, el('h2', {}, 'Saved workflows ', count), list);

      // ---- routine ----
      const routineName = el('input.field', { type: 'text', placeholder: 'Name of the routine', 'aria-label': 'Routine name' });
      const routinePick = el('div.pick');
      const routineOrder = el('div.order');
      let chosen = [];
      const drawOrder = () => routineOrder.replaceChildren(...(chosen.length
        ? chosen.map((n, i) => el('span.chip-x', {}, `${i + 1}. ${n}`, el('button', { type: 'button', 'aria-label': `Take ${n} out`, text: '×', onclick: () => { chosen.splice(i, 1); drawOrder(); } })))
        : [el('span.empty', { text: 'Click workflows above, in the order they should run.' })]));
      const routineBtn = action('Save the routine', async () => {
        const n = routineName.value.trim();
        if (!n) throw new Error('Name the routine first.');
        if (chosen.length < 2) throw new Error('Pick at least two workflows.');
        const r = await api.post('/api/workflows/routine', { name: n, names: chosen });
        toast(r.text); routineName.value = ''; chosen = []; drawOrder(); load();
      }, 'primary');
      const routineCard = el('section.card.wide', {}, el('h2', { text: 'Make a routine' }),
        el('p.hint', { text: 'A routine runs saved workflows one after another, as one.' }),
        routinePick, routineOrder, el('div.inline', {}, routineName, routineBtn));

      function wfRow(w) {
        const isOpen = open.has(w.name);
        const runBtn = action('Run', async () => {
          // Fill-ins: the words for each, asked now (a person to tag: @[Their Name])
          const fill = {};
          for (const f of w.fillIns ?? []) {
            const v = await ask(`What to type for “${f}”? (tag someone with @[Their Name])`);
            if (!v) return;
            fill[f] = v;
          }
          await api.post('/api/workflows/run', { name: w.name, fill }); toast(`Running “${w.name}”.`); load();
        }, 'primary');
        runBtn.disabled = !!(data.busy || data.recording || data.windowRun);
        const stepsBtn = el('button.btn', { type: 'button', text: isOpen ? 'Hide steps' : 'Steps', onclick: () => { isOpen ? open.delete(w.name) : open.add(w.name); draw(); } });
        const renameBtn = action('Rename', async () => {
          const to = await ask(`New name for “${w.name}”`, w.name);
          if (!to || to === w.name) return;
          const r = await api.post('/api/workflows/rename', { name: w.name, to });
          toast(r.text); if (open.delete(w.name)) open.add(to); load();
        });
        const delBtn = action('Delete', async () => {
          if (!confirm(`Delete “${w.name}”? Its file is removed and it can't be brought back.`)) return;
          const r = await api.post('/api/workflows/delete', { name: w.name }); toast(r.text); load();
        }, 'danger');
        const routineOf = w.steps.length && w.steps.every((s) => s.do === 'run');
        const meta = [
          routineOf ? `Routine: ${w.steps.map((s) => s.workflow).join(' → ')}` : `${w.steps.length} steps`,
          w.source === 'recorded' ? 'recorded from you' : w.source === 'routine' ? null : w.source ? `from ${w.source}` : null,
          w.updated ? `saved ${time(w.updated)}` : null,
        ].filter(Boolean).join(' · ');
        return el('div.wf', {},
          el('div.wf-row', {},
            el('div.wf-main', {},
              el('div.wf-name', {}, w.name, ' ', w.schedule?.cron ? el(`span.tag${w.schedule.on ? '.window' : ''}`, { text: w.schedule.on ? `⏰ ${w.schedule.text || w.schedule.cron}` : 'schedule paused' }) : null),
              el('div.wf-meta', { text: meta })),
            el('div.btn-row', {}, runBtn, stepsBtn, renameBtn, delBtn)),
          isOpen ? el('ol.wf-steps', {}, ...w.steps.map((s, i) => el('li', {}, s.text, s.do !== 'type' ? null
            : s.ask ? action('Type the recorded words again', async () => { const r = await api.post('/api/workflows/fill_in', { name: w.name, step: i + 1, off: true }); toast(r.text); load(); }, 'subtle.small')
              : action('Ask each time', async () => {
                const label = await ask('What are these words? (e.g. message)', 'message');
                if (!label) return;
                const r = await api.post('/api/workflows/fill_in', { name: w.name, step: i + 1, label }); toast(r.text.split('.')[0] + '.'); load();
              }, 'subtle.small')))) : null);
      }

      function draw() {
        const d = data;
        if (d.recording) {
          recState.textContent = `● Recording${d.recording.name ? ` “${d.recording.name}”` : ''} since ${time(d.recording.started)}.`;
          recState.classList.add('rec');
        } else { recState.textContent = d.busy ? `They're busy with ${d.busy}.` : 'Not recording.'; recState.classList.remove('rec'); }
        recStart.disabled = !!(d.recording || d.busy);
        recStop.disabled = recCancel.disabled = !d.recording;

        lastSub.textContent = d.lastTask ? `“${d.lastTask.task}”${d.lastTask.ok ? '' : ' (it didn\'t finish)'}` : 'They haven\'t done a screen task since they started.';
        lastBtn.disabled = !d.lastTask;

        count.textContent = d.workflows.length || '';
        list.replaceChildren(...(d.workflows.length ? d.workflows.map(wfRow) : [el('p.empty', { text: 'Nothing saved yet. Record one, or keep their last task.' })]));

        routinePick.replaceChildren(...d.workflows.map((w) => el('button.chip', { type: 'button', text: `+ ${w.name}`, onclick: () => { chosen.push(w.name); drawOrder(); } })));
        drawOrder();
      }
      const load = () => api.get('/api/workflows').then((d) => { data = d; draw(); }).catch((err) => list.replaceChildren(el('p.empty', { text: err.message })));

      root.append(el('div.grid', {}, recCard, lastCard, listCard, routineCard));

      const offs = [
        api.on('event', (e) => {
          if (e.kind === 'screen' && e.phase === 'done') toast(e.text.split('\n')[0], !e.ok);
          if (e.kind === 'screen' || (e.kind === 'log' && e.row.type === 'turn')) load();
        }),
        api.on('online', load),
      ];
      const timer = setInterval(load, 3000);
      load();
      return () => { clearInterval(timer); offs.forEach((off) => off()); };
    },
  };

  // A small box asking for one line (window.prompt does nothing in Electron).
  function ask(question, value = '') {
    return new Promise((resolve) => {
      const input = el('input.field', { type: 'text', value, 'aria-label': question });
      const close = (v) => { back.remove(); resolve(v); };
      const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(null); } },
        el('div.modal', { role: 'dialog', 'aria-label': question },
          el('h2', { text: question }), input,
          el('div.btn-row.top-gap', {},
            el('button.btn.primary', { type: 'button', text: 'OK', onclick: () => close(input.value.trim()) }),
            el('button.btn', { type: 'button', text: 'Cancel', onclick: () => close(null) }))));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') close(input.value.trim()); if (e.key === 'Escape') close(null); });
      document.body.append(back);
      input.focus(); input.select();
    });
  }
  ui.ask = ask;
})();
