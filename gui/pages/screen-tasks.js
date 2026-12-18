// Screen / Tasks: what the assistant is doing on the screen right now (with Stop), a job to give them (done or taught), how each of
// their ways of doing a job has gone (command, click by name, replay, the screen model: what the hybrid has learned),
// and every recent job: screen tasks with the ways tried, and workflow runs.
(() => {
  const { el, time, toast, action } = ui;
  const secs = (ms) => (ms == null ? '—' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);
  const WAY = { command: 'command', click: 'click by name', replay: 'replay', vision: 'screen model' };

  window.pages ??= {};
  window.pages['Screen/Tasks'] = {
    mount(root) {
      // ---- now ----
      const nowLine = el('div.stat-line'), nowSub = el('div.stat-sub'), nowFlags = el('div.flags');
      const stopBtn = action('Stop', async () => { const r = await api.post('/api/screen/stop'); toast(r.text); load(); }, 'danger');
      const nowCard = el('section.card', {}, el('h2', { text: 'Right now' }), nowLine, nowSub, nowFlags, el('div.btn-row', {}, stopBtn));

      // ---- give them a job ----
      const task = el('textarea.field.task-box', { rows: 3, placeholder: 'What to do on the screen (open, click, find, post…)', 'aria-label': 'Screen job' });
      const reply = el('div.task-reply', { hidden: true });
      let watching = null;
      const send = (teach) => async () => {
        const t = task.value.trim();
        if (!t) throw new Error('Say what to do first.');
        const r = await api.post('/api/screen/do', { task: t, teach });
        watching = r.id;
        reply.hidden = false;
        reply.replaceChildren(el('div.msg-status', { text: teach ? 'Getting the lesson ready…' : 'Working on it…' }));
        task.value = '';
      };
      const doBtn = action('Do it', send(false), 'primary');
      const teachBtn = action('Teach me', send(true));
      task.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doBtn.click(); } });
      const jobCard = el('section.card', {}, el('h2', { text: 'Give them a job' }),
        el('p.hint', { text: 'Their brain picks the fastest way: a command, a click by name, a replay of what worked, or the screen model. Moving the mouse or pressing Esc twice stops them.' }),
        task, el('div.btn-row.top-gap', {}, doBtn, teachBtn), reply);

      // ---- what they've learned ----
      const ways = el('div.ways');
      const waysCard = el('section.card.wide', {}, el('h2', { text: 'How each way has gone' }),
        el('p.hint', { text: 'Every try is learned from: for a new job they start with the way that has been fastest for jobs like it.' }), ways);

      // ---- recent jobs ----
      const jobs = el('div.jobs');
      const jobsCount = el('span.count');
      const jobsCard = el('section.card.wide', {}, el('h2', {}, 'Recent jobs ', jobsCount), jobs);

      function draw(d) {
        nowLine.textContent = d.busy ? `Working on ${d.busy}` : d.recording ? 'Recording you' : 'Not doing anything on the screen';
        nowSub.textContent = d.recording ? `Recording${d.recording.name ? ` “${d.recording.name}”` : ''} since ${time(d.recording.started)}.` : d.windowRun ? `Running ${d.windowRun.names.join(' then ')}.` : 'Free for a job.';
        nowFlags.replaceChildren(el('span.flag', { text: d.plannerLoaded ? 'Screen model loaded' : 'Screen model not loaded (loads when a job needs it)' }),
          ...(d.lastTask ? [el('span.flag', { text: `Last task: ${d.lastTask.task.length > 50 ? d.lastTask.task.slice(0, 50) + '…' : d.lastTask.task}` })] : []));
        stopBtn.disabled = !d.busy;

        ways.replaceChildren(...d.ways.map((w) => el('div.way', {},
          el('div.way-name', { text: w.label }),
          el('div.way-num', { text: w.tries ? `${Math.round((w.worked / w.tries) * 100)}%` : '—' }),
          el('div.way-sub', { text: w.tries ? `worked ${w.worked} of ${w.tries} · ${w.avgMs != null ? `${secs(w.avgMs)} on average` : 'never worked yet'}` : 'not tried yet' }))));

        jobsCount.textContent = d.jobs.length || '';
        jobs.replaceChildren(...(d.jobs.length ? d.jobs.map((j) => el(`div.job${j.ok ? '' : '.bad'}`, {},
          el('div.job-head', {},
            el(`span.tag${j.kind === 'workflow' ? '.voice' : j.kind === 'look' ? '.discord' : '.window'}`, { text: j.kind === 'workflow' ? (j.scheduled ? 'Scheduled workflow' : 'Workflow') : j.kind === 'look' ? 'Look' : 'Task' }),
            el('span.job-time', { text: time(j.end) }),
            el(`span.job-result${j.ok ? '.ok' : ''}`, { text: j.ok ? `${j.kind === 'look' ? 'Read' : 'Done'} · ${secs(j.ms)}${j.by ? ` · ${WAY[j.by]}` : ''}` : 'Not done' })),
          el('div.job-task', { text: j.task }),
          j.note ? el('div.job-note', { text: j.note }) : null,
          j.answer ? el('details.job-answer', {}, el('summary', { text: 'What they saw' }), el('div.msg-body', { html: ui.rich(j.answer) })) : null,
          j.tried && j.tried.length > 1 ? el('div.job-note', { text: `Tried: ${j.tried.map((t) => `${WAY[t.way]} ${t.ok ? '✓' : '✗'} ${secs(t.ms)}`).join(' → ')}` }) : null))
          : [el('p.empty', { text: 'No screen jobs yet.' })]));
      }
      const load = () => api.get('/api/screen').then(draw).catch((err) => nowLine.textContent = err.message);

      root.append(el('div.grid', {}, nowCard, jobCard, waysCard, jobsCard));

      const offs = [
        api.on('event', (e) => {
          if (e.kind === 'gui' && e.id === watching) {
            if (e.phase === 'say') reply.replaceChildren(el('div.msg-say', { html: ui.rich(e.text) }), el('div.msg-status', { text: 'They\'re asking you. Answer in Conversations, or out loud.' }));
            if (e.phase === 'done' || e.phase === 'error') { reply.replaceChildren(el('div.msg-body', { html: ui.rich(e.text) }), e.tools?.length ? ui.toolChips(e.tools) : null); watching = null; load(); }
          }
          if (e.kind === 'screen' || (e.kind === 'log' && e.row.type === 'turn')) load();
        }),
        api.on('online', load),
      ];
      const timer = setInterval(load, 3000);
      load();
      return () => { clearInterval(timer); offs.forEach((off) => off()); };
    },
  };
})();
