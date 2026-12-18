// Settings / Models: what the assistant thinks and works on. Their conversation's model on OpenRouter (picked from OpenRouter's
// own list, with what each costs and whether it takes tools), how much they think first, the providers they avoid; the
// subscriptions (Codex and Claude) their projects, planning and background work run on, and whether each is ready; their
// ears, their memory's search, web search; and their keys (only whether each is set; a new one can be put in).
(() => {
  const { el, toast, action } = ui;
  const money = (n) => (n === 0 ? 'free' : `$${n < 1 ? n.toFixed(2) : n.toFixed(n < 10 ? 2 : 0)}`);

  // OpenRouter's models in a window to pick from: search, then Use.
  async function pickModel(current, needTools = true) {
    const { models } = await api.get('/api/settings/models');
    return new Promise((resolve) => {
      const find = el('input.field', { type: 'search', placeholder: 'Search models: deepseek, claude, free…', 'aria-label': 'Search models' });
      const toolsOnly = el('input', { type: 'checkbox', checked: needTools });
      const list = el('div.wfs.model-list');
      const close = (v) => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
      const onKey = (e) => { if (e.key === 'Escape') close(null); };
      function draw() {
        const w = find.value.toLowerCase().split(/\s+/).filter(Boolean);
        const shown = models.filter((m) => (!toolsOnly.checked || m.tools) && w.every((x) => `${m.id} ${m.name} ${m.prompt === 0 ? 'free' : ''}`.toLowerCase().includes(x))).slice(0, 120);
        list.replaceChildren(...(shown.length ? shown.map((m) => el(`button.wf.pick-row${m.id === current ? '.on' : ''}`, { type: 'button', onclick: () => close(m.id) },
          el('div.wf-name', {}, m.name, m.reasoning ? el('span.tag.window', { text: 'thinks' }) : null, m.tools ? null : el('span.tag.bad', { text: 'no tools' })),
          el('div.wf-meta', { text: `${m.id} · ${Math.round((m.context ?? 0) / 1000)}k context · ${money(m.prompt)} in / ${money(m.completion)} out per million tokens` })))
          : [el('p.empty', { text: 'No model matches.' })]));
      }
      find.addEventListener('input', draw);
      toolsOnly.addEventListener('change', draw);
      const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(null); } },
        el('div.modal.reader', { role: 'dialog', 'aria-label': 'Pick a model' },
          el('h2', { text: 'Pick their model' }), find,
          el('label.labeled.top-gap', {}, toolsOnly, needTools ? 'Only models that can use tools (they need them)' : 'Only models that can use tools (this slot doesn\'t need them)'),
          list, el('div.btn-row.top-gap', {}, el('button.btn', { type: 'button', text: 'Cancel', onclick: () => close(null) }))));
      document.addEventListener('keydown', onKey);
      document.body.append(back);
      draw();
      find.focus();
    });
  }

  // A reply slot's own picker: an OpenRouter model, either of your plans, or blank for their conversation model.
  const slotPicker = (needTools) => (box) => {
    const put = (v, what) => { box.value = v; toast(`${what} picked: Save to keep it.`); };
    return el('span.slot-pick', {},
      action('OpenRouter…', async () => { const id = await pickModel(/\//.test(box.value) ? box.value : '', needTools); if (id) put(id, id); }, 'small'),
      action('ChatGPT plan', async () => put('codex', 'Your ChatGPT plan'), 'small'),
      action('Claude plan', async () => put('claude', 'Your Claude plan'), 'small'),
      action('Same as their model', async () => put('', 'Their conversation model'), 'small'));
  };

  window.pages ??= {};
  window.pages['Settings/Models'] = {
    mount(root) {
      let d = null;
      const wrap = el('div.grid');
      root.append(wrap);

      async function load() {
        d = await api.get('/api/settings?area=models');
        const engines = d.engines.split(';').map((s) => s.trim()).filter(Boolean).map((s) => { const [n, ...rest] = s.split(':'); const st = rest.join(':').trim(); return el('div.rrow.static', {}, el('span', { text: n === 'codex' ? 'Codex (ChatGPT plan)' : n === 'claude' ? 'Claude Code (Claude plan)' : n }), el(`span.rval${st === 'ready' ? '.ok' : '.bad-text'}`, { text: st })); });
        const conv = d.settings.find((s) => s.key === 'JARVIS_MODEL').running;
        const slotSays = (key) => { const v = d.settings.find((s) => s.key === key).running; return v === 'codex' ? 'your ChatGPT plan' : v === 'claude' ? 'your Claude plan' : `OpenRouter · ${v || conv}`; };
        const nowCard = el('section.card.wide', {}, el('h2', { text: 'What runs on what' }),
          el('div.rrow.static', {}, el('span', { text: 'Their first reply' }), el('span.rval', { text: slotSays('JARVIS_DRAFT_MODEL') })),
          el('div.rrow.static', {}, el('span', { text: 'The fact check under each reply' }), el('span.rval', { text: slotSays('JARVIS_CHECK_MODEL') })),
          el('div.rrow.static', {}, el('span', { text: 'The combined reply (Revised reply on)' }), el('span.rval', { text: slotSays('JARVIS_REVISE_MODEL') })),
          el('div.rrow.static', {}, el('span', { text: 'Their talk on the site, their journal' }), el('span.rval', { text: `OpenRouter · ${conv}` })),
          el('div.rrow.static', {}, el('span', { text: 'Project steps, planning, research write-ups, memory filing, background thinking' }), el('span.rval', { text: 'your subscriptions' })),
          ...engines,
          el('div.rrow.static', {}, el('span', { text: 'How each line they hear strikes them (their pressure)' }), el('span.rval', { text: 'NVIDIA nemotron-3.5-lightning, Groq gpt-oss-20b behind it' })),
          el('div.rrow.static', {}, el('span', { text: 'Hearing' }), el('span.rval', { text: 'Groq Whisper, local Whisper behind it' })));
        wrap.replaceChildren(ui.restartBanner(d), nowCard, ...ui.settingsCards(d.settings, load, {
          JARVIS_MODEL: (box) => action('Pick from OpenRouter…', async () => { const id = await pickModel(box.value || d.settings.find((s) => s.key === 'JARVIS_MODEL').value); if (id) { box.value = id; toast(`${id} picked: Save to keep it.`); } }, 'small'),
          JARVIS_DRAFT_MODEL: slotPicker(true), JARVIS_CHECK_MODEL: slotPicker(false), JARVIS_REVISE_MODEL: slotPicker(false),
        }));
      }
      load().catch((err) => wrap.replaceChildren(el('p.empty', { text: err.message })));
      const off = api.on('online', () => load().catch(() => {}));
      return () => off();
    },
  };
})();
