// Projects / Reports: every research report the assistant compiled (scholar.js), the ones you asked for and the ones they did on
// their own when the room kept circling a subject, newest first; any one read whole, and the final report of every
// finished project.
(() => {
  const { el, time, md, view } = ui;

  window.pages ??= {};
  window.pages['Projects/Reports'] = {
    mount(root) {
      let data = null, projects = [], openName = null;
      const search = el('input.field', { type: 'search', placeholder: 'Find a report…', 'aria-label': 'Find a report', oninput: () => draw() });
      const listBox = el('div.wfs');
      const count = el('span.count');
      const listCard = el('section.card', {}, el('h2', {}, 'Research reports ', count), search, listBox);
      const reader = el('section.card.reader-card', {}, el('h2', { text: 'Pick a report' }), el('p.empty', { text: 'It shows here whole, with its sources.' }));
      const projBox = el('div.wfs');
      const projCard = el('section.card.wide', {}, el('h2', { text: 'Final reports of finished projects' }), projBox);

      async function read(name) {
        openName = name;
        draw();
        try {
          const r = await api.get(`/api/reports/one?name=${encodeURIComponent(name)}`);
          const meta = data.reports.find((x) => x.name === name);
          reader.replaceChildren(el('div.reader-meta', { text: meta ? `${time(Date.parse(meta.at))} · ${meta.by === 'asked' ? 'you asked for it' : 'compiled on their own'}${meta.why ? ` · ${meta.why}` : ''}` : '' }), el('div.mdview', { html: md(r.text) }));
        } catch (err) { reader.replaceChildren(el('p.empty', { text: err.message })); }
      }
      function draw() {
        const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
        const shown = data.reports.filter((r) => words.every((w) => `${r.topic} ${r.short}`.toLowerCase().includes(w)));
        count.textContent = data.reports.length || '';
        listBox.replaceChildren(
          ...data.working.map((j) => el('div.wf', {}, el('div.wf-name', {}, j.topic, ' ', el('span.tag.window', { text: j.now ? 'Being written' : 'Waiting its turn' })), el('div.wf-meta', { text: j.asked ? 'You asked for it' : 'On their own' }))),
          ...(shown.length ? shown.map((r) => el(`button.wf.pick-row${r.name === openName ? '.on' : ''}`, { type: 'button', onclick: () => read(r.name) },
            el('div.wf-name', {}, r.topic, ' ', el(`span.tag${r.by === 'asked' ? '.voice' : '.discord'}`, { text: r.by === 'asked' ? 'Asked' : 'On their own' })),
            el('div.wf-meta', { text: `${time(Date.parse(r.at))} · ${r.short.replace(/\*\*|__|`/g, '').slice(0, 180)}${r.short.length > 180 ? '…' : ''}` })))
            : [el('p.empty', { text: data.reports.length ? 'No report matches.' : 'No reports yet.' })]));
        const done = projects.filter((p) => p.status === 'done');
        projBox.replaceChildren(...(done.length ? done.map((p) => el('button.wf.pick-row', { type: 'button', onclick: async () => { const d = await api.get(`/api/projects/one?id=${encodeURIComponent(p.id)}`); view(`${p.name}: final report`, el('div.mdview', { html: md(d.report ?? 'No report was written.') })); } },
          el('div.wf-name', { text: p.name }), el('div.wf-meta', { text: `${p.endedAt ? `finished ${time(p.endedAt)} · ` : ''}${p.progress.text}` }))) : [el('p.empty', { text: 'No project has finished yet.' })]));
      }

      root.append(el('div.grid', {}, listCard, reader, projCard));
      const load = () => Promise.all([api.get('/api/reports'), api.get('/api/projects')]).then(([r, p]) => { data = r; projects = p.projects; draw(); if (!openName && data.reports[0]) read(data.reports[0].name); })
        .catch((err) => listBox.replaceChildren(el('p.empty', { text: err.message })));
      load();
      const t = setInterval(load, 20_000);
      const off = api.on('online', load);
      return () => { clearInterval(t); off(); };
    },
  };
})();
