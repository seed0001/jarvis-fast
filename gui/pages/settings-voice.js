// Settings / Voice: how the assistant sounds and listens. The voice they speak in now, every Microsoft neural voice to switch
// to (Fish Audio voices are searched on Talk / Voice), their Fish Audio model and language, and how they listen in the
// call: when a line is over, what's too short to count, how long talking over them cuts them off, and the transcript.
(() => {
  const { el, time, toast, action } = ui;

  window.pages ??= {};
  window.pages['Settings/Voice'] = {
    mount(root) {
      let d = null, neural = null, locale = localStorage.getItem('jarvis-neural-locale') || 'en';
      const wrap = el('div.grid');
      root.append(wrap);

      const nowLine = el('div.stat-line');
      const nowSub = el('div.stat-sub');
      const voiceCard = el('section.card.wide', {}, el('h2', { text: 'Their voice' }), nowLine, nowSub,
        el('div.btn-row', {}, action('Search Fish Audio voices', async () => ui.go('Talk/Voice'))));

      const find = el('input.field', { type: 'search', placeholder: 'Find a neural voice: Ryan, female, Australian…', 'aria-label': 'Find a neural voice' });
      const locales = el('select.field.small', { 'aria-label': 'Language' });
      const neuralBox = el('div.wfs.scroll-list');
      const neuralCard = el('section.card.wide', {}, el('h2', { text: 'Microsoft neural voices' }),
        el('p.hint', { text: 'Free, and always there: a Fish Audio voice falls back to one when Fish can\'t speak. A test line is spoken before switching, so a voice that can\'t speak is never used.' }),
        el('div.inline.mem-search', {}, find, locales), neuralBox);
      find.addEventListener('input', () => drawNeural());
      locales.addEventListener('change', () => { locale = locales.value; localStorage.setItem('jarvis-neural-locale', locale); drawNeural(); });

      async function use(id) {
        toast('Trying the voice first…');
        const r = await api.post('/api/voice/set', { voice: id });
        if (/^Error/.test(r.text)) throw new Error(r.text.replace(/^Error:\s*/, ''));
        toast(r.text.split('.')[0]);
        await load();
      }
      function drawNow() {
        const v = d.voice;
        nowLine.textContent = v.name;
        nowSub.textContent = `${v.kind} · ${v.id}${v.kind === 'Fish Audio' ? ` · when Fish can't speak a line: ${String(v.fallback).replace(/^edge:/, '')}` : ''}${v.changed ? ` · changed ${time(v.changed)}` : ''}${v.before ? ` · before: ${String(v.before).replace(/^edge:/, '')}` : ''}`;
      }
      function drawNeural() {
        if (!neural) return;
        const w = find.value.toLowerCase().split(/\s+/).filter(Boolean);
        const list = neural.filter((v) => (locale === 'all' || v.locale.toLowerCase().startsWith(locale)) && w.every((x) => `${v.name} ${v.friendly} ${v.gender} ${v.locale}`.toLowerCase().includes(x)));
        neuralBox.replaceChildren(...(list.length ? list.map((v) => {
          const on = d.voice.id === `edge:${v.name}`;
          return el('div.wf', {}, el('div.wf-row', {},
            el('div.wf-main', {}, el('div.wf-name', { text: v.friendly || v.name }), el('div.wf-meta', { text: `${v.name} · ${v.gender} · ${v.locale}` })),
            action(on ? 'In use' : 'Use', () => use(`edge:${v.name}`), on ? 'small.subtle' : 'small')));
        }) : [el('p.empty', { text: 'No voice matches.' })]));
      }
      async function loadNeural() {
        try {
          neural = (await api.get('/api/settings/neural')).voices;
          const langs = [...new Set(neural.map((v) => v.locale.split('-')[0].toLowerCase()))].sort();
          locales.replaceChildren(el('option', { value: 'all', text: 'Every language' }), ...langs.map((l) => el('option', { value: l, text: new Intl.DisplayNames(['en'], { type: 'language' }).of(l) ?? l, selected: l === locale })));
          if (locale === 'all') locales.value = 'all';
          drawNeural();
        } catch (err) { neuralBox.replaceChildren(el('p.empty', { text: err.message })); }
      }
      async function load() {
        d = await api.get('/api/settings?area=voice');
        drawNow();
        drawNeural();
        wrap.replaceChildren(ui.restartBanner(d), voiceCard, neuralCard, ...ui.settingsCards(d.settings, load));
      }
      load().then(loadNeural).catch((err) => wrap.replaceChildren(el('p.empty', { text: err.message })));
      const off = api.on('online', () => load().catch(() => {}));
      return () => off();
    },
  };
})();
