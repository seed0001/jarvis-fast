// Projects / Research: have Jarvis research something (the web, the papers, the best pages read in full, then a report
// with its sources, posted in Discord and listed under Reports), what they're working on now, and the switch for their
// researching on their own when the room keeps circling a subject.
(() => {
  const { el, time, toast, action } = ui;

  window.pages ??= {};
  window.pages['Projects/Research'] = {
    mount(root) {
      let data = null;
      const subject = el('input.field.full', { type: 'text', placeholder: 'The subject, e.g. how RDNA 4 handles FP8', 'aria-label': 'Subject' });
      const focus = el('textarea.field.area', { rows: 3, placeholder: 'What you want to know about it, one question a line (optional)', 'aria-label': 'Questions' });
      const askCard = el('section.card', {}, el('h2', { text: 'Research something' }),
        el('p.hint', { text: 'They search the web and the research papers, read the best pages in full and write a report from only what they found, with its sources. It takes a minute or two; it\'s posted in Discord and listed under Reports.' }),
        subject, focus, el('div.btn-row', {}, action('Research it', async () => {
          if (!subject.value.trim()) throw new Error('Name the subject first.');
          const r = await api.post('/api/research', { subject: subject.value.trim(), focus: focus.value.trim() });
          toast(r.text); subject.value = ''; focus.value = ''; load();
        }, 'primary')));

      const workBox = el('div.wfs');
      const workCard = el('section.card', {}, el('h2', { text: 'Working on' }), workBox);

      const watchLine = el('div.stat-line');
      const watchSub = el('div.stat-sub');
      const watchBtns = el('div.btn-row');
      const watchCard = el('section.card.wide', {}, el('h2', { text: 'Researching on their own' }),
        el('p.hint', { text: 'They follow the conversation, and when the room keeps circling a subject nobody really knows, they research it and bring it up at a quiet moment. Reports you ask for always work, whatever this is set to.' }),
        watchLine, watchSub, watchBtns);

      const recentBox = el('div.jobs');
      const recentCard = el('section.card.wide', {}, el('h2', { text: 'Latest reports' }), recentBox);

      function draw() {
        workBox.replaceChildren(...(data.working.length ? data.working.map((j) => el('div.wf', {}, el('div.wf-name', {}, j.topic, ' ', el('span.tag.window', { text: j.now ? 'Being written' : 'Waiting its turn' })),
          el('div.wf-meta', { text: [j.asked ? 'You asked for it' : 'On their own', ...(j.questions ?? [])].join(' · ') }))) : [el('p.empty', { text: 'Nothing right now.' })]));
        const w = data.watch ?? {};
        watchLine.textContent = data.watching ? 'On' : 'Off';
        watchLine.className = `stat-line ${data.watching ? 'good' : 'warn'}`;
        watchSub.textContent = data.watching ? 'They research on their own when the room circles a subject.' : `Off${w.until ? ` until ${time(w.until)}` : ' until you turn it back on'}${w.at ? ` (since ${time(Date.parse(w.at))})` : ''}.`;
        watchBtns.replaceChildren(...(data.watching
          ? [action('Turn it off', async () => { toast((await api.post('/api/research/watch', { action: 'off' })).text.split('.')[0]); load(); }),
            action('Off for a few hours', async () => { const h = await ui.ask('Off for how many hours?', '3'); if (!h) return; toast((await api.post('/api/research/watch', { action: 'off', hours: Number(h) })).text.split('.')[0]); load(); })]
          : [action('Turn it on', async () => { toast((await api.post('/api/research/watch', { action: 'on' })).text.split(':')[0]); load(); }, 'primary')]));
        recentBox.replaceChildren(...(data.reports.length ? data.reports.slice(0, 8).map((r) => el('div.job', {},
          el('div.job-head', {}, el('span.job-time', { text: time(Date.parse(r.at)) }), el(`span.tag${r.by === 'asked' ? '.voice' : '.discord'}`, { text: r.by === 'asked' ? 'Asked' : 'On their own' })),
          el('div.job-task', {}, el('strong', { text: r.topic })), el('div.job-note', { text: r.short.replace(/\*\*|__|`/g, '') }))): [el('p.empty', { text: 'No reports yet.' })]));
      }

      root.append(el('div.grid', {}, askCard, workCard, watchCard, recentCard));
      const load = () => api.get('/api/reports').then((d) => { data = d; draw(); }).catch((err) => workBox.replaceChildren(el('p.empty', { text: err.message })));
      load();
      const t = setInterval(load, 8000);
      const off = api.on('online', load);
      return () => { clearInterval(t); off(); };
    },
  };
})();
