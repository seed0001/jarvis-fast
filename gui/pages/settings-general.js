// Settings / General: who the assistant is (their persona, live) and your rules for them (live, above everything else they're told),
// then their general settings from .env: who they listen to, their wake word, how much conversation they carry, background
// thinking and projects, their links. A .env setting is written at once and is in effect from their next start; the
// banner offers the restart.
//
// Also the shared pieces the other two Settings pages use: ui.settingsCards (a card per group of settings, one row
// per setting, each saved on its own) and ui.restartBanner.
(() => {
  const { el, toast, action } = ui;

  // A row's input by kind. Secrets are masked and never filled in: only whether one is set is known here.
  function input(s) {
    if (s.kind === 'choice') return el('select.field', { 'aria-label': s.label }, el('option', { value: '', text: s.from && s.from !== s.key ? `as ${s.from} says (${s.value})` : `default (${s.fallback || 'blank'})` }), ...s.choices.map((c) => el('option', { value: c, text: c, selected: c === s.value && s.from === s.key })));
    if (s.kind === 'switch') return el('select.field', { 'aria-label': s.label }, el('option', { value: 'true', text: 'On', selected: /^(1|true|yes|on)$/i.test(s.value) }), el('option', { value: 'false', text: 'Off', selected: !/^(1|true|yes|on)$/i.test(s.value) }));
    if (s.kind === 'secret') return el('input.field', { type: 'password', autocomplete: 'off', placeholder: s.set ? 'Paste a new key to replace it' : 'Paste the key', 'aria-label': `${s.label} key` });
    return el('input.field', { type: s.kind === 'number' ? 'number' : 'text', min: s.kind === 'number' ? 0 : null, value: s.from === s.key ? s.value : '', placeholder: s.from && s.from !== s.key ? `${s.value} (from ${s.from})` : s.fallback ? `default: ${s.fallback}` : s.kind === 'engine' ? 'blank: their conversation model' : s.kind === 'local' ? 'blank: as always' : '', 'aria-label': s.label });
  }

  function row(s, after, extra) {
    const box = input(s);
    const save = action('Save', async () => {
      const r = await api.post('/api/settings/set', { key: s.key, value: box.value });
      toast(r.text);
      if (s.kind === 'secret') box.value = '';
      await after();
    }, 'small');
    if (box.tagName === 'INPUT') box.addEventListener('keydown', (e) => { if (e.key === 'Enter') save.click(); });
    const running = s.kind === 'secret' ? null : s.running !== s.value ? `running now: ${s.running || 'blank'}` : null;
    return el('div.set-row', {},
      el('div.set-label', {},
        el('div', {}, el('strong', { text: s.label }), s.kind === 'secret' ? el(`span.tag${s.set ? '.voice' : '.bad'}`, { text: s.set ? 'Set' : 'Not set' }) : null, s.changed ? el('span.tag.window', { text: 'changed, restart to use' }) : null),
        el('div.wf-meta', { text: [s.hint, running, `.env ${s.key}`].filter(Boolean).join(' · ') })),
      el('div.set-input', {}, box, extra?.(box) ?? null, save));
  }

  // One card per group, in the order the settings come.
  ui.settingsCards = (list, after, extras = {}) => {
    const groups = new Map();
    for (const s of list) groups.set(s.group, [...(groups.get(s.group) ?? []), s]);
    return [...groups].map(([g, items]) => el('section.card.wide', {}, el('h2', { text: g }), ...items.map((s) => row(s, after, extras[s.key]))));
  };

  // Settings written since the last start, and the button that restarts the assistant to put them in effect.
  ui.restartBanner = (d) => {
    if (!d.pending.length) return null;
    return el('section.card.wide.restart-card', {},
      el('div', {}, el('strong', { text: 'Changed since they started: ' }), d.pending.join(', ')),
      el('div.wf-meta', { text: 'These are read when they start. Restart them to put them in effect; they\'re back in about ten seconds.' }),
      el('div.btn-row.top-gap', {}, action(`Restart ${api.assistant} now`, async () => {
        if (!confirm(`Restart ${api.assistant} now? They leave the call and come back in about ten seconds.`)) return;
        toast((await api.post('/api/settings/restart')).text);
      }, 'primary')));
  };

  window.pages ??= {};
  window.pages['Settings/General'] = {
    mount(root) {
      let d = null;
      const wrap = el('div.grid');
      root.append(wrap);

      const persona = el('textarea.field.area', { rows: 8, 'aria-label': 'Their persona' });
      const personaCard = el('section.card', {}, el('h2', { text: 'Who they are' }),
        el('p.hint', { text: 'Their persona: the first thing in everything they\'re told. In effect from their next reply.' }), persona,
        el('div.btn-row', {},
          action('Save', async () => { const r = await api.post('/api/settings/persona', { text: persona.value }); toast(r.text); persona.value = r.persona; }, 'primary'),
          action('Put back the one before', async () => { if (!confirm('Put back their persona from before the last change?')) return; const r = await api.post('/api/settings/persona', { undo: true }); toast(r.text); persona.value = r.persona; })));

      const ruleList = el('ol.rules');
      const newRule = el('input.field', { type: 'text', placeholder: 'A new rule they always follow…', 'aria-label': 'New rule' });
      const addRule = action('Add', async () => { const r = await api.post('/api/settings/rules', { action: 'add', text: newRule.value }); toast(r.text); newRule.value = ''; drawRules(r.rules); }, 'primary');
      newRule.addEventListener('keydown', (e) => { if (e.key === 'Enter') addRule.click(); });
      const rulesCard = el('section.card', {}, el('h2', { text: 'Your rules' }),
        el('p.hint', { text: 'Every rule is followed, always: replies, tools, project steps, background work. Rules stand above the persona. In effect from the next reply.' }),
        ruleList, el('div.inline', {}, newRule, addRule));

      function drawRules(rules) {
        ruleList.replaceChildren(...(rules.length ? rules.map((r, i) => el('li.rule', {},
          el('span.rule-text', { text: r }),
          el('span.rule-btns', {},
            action('Change', async () => { const t = await ui.ask(`Rule ${i + 1}, reworded:`, r); if (!t || t === r) return; const x = await api.post('/api/settings/rules', { action: 'change', number: i + 1, text: t }); toast(x.text); drawRules(x.rules); }, 'small'),
            action('Remove', async () => { if (!confirm(`Remove rule ${i + 1}?\n\n${r}`)) return; const x = await api.post('/api/settings/rules', { action: 'remove', number: i + 1 }); toast(x.text); drawRules(x.rules); }, 'small.danger')))) : [el('p.empty', { text: 'No rules saved yet.' })]));
      }
      async function load(first = false) {
        d = await api.get('/api/settings?area=general');
        if (first) persona.value = d.persona;
        drawRules(d.rules);
        wrap.replaceChildren(ui.restartBanner(d), personaCard, rulesCard, ...ui.settingsCards(d.settings, () => load()));
      }
      load(true).catch((err) => wrap.replaceChildren(el('p.empty', { text: err.message })));
      const off = api.on('online', () => load(true).catch(() => {}));
      return () => off();
    },
  };
})();
