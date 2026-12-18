// Mind / Memory: what the assistant keeps (memory.js on data/memory.db): how much they hold, everyone they have a profile of and
// every fact in it (kept, reworded, moved to the person it's about, forgotten), a search through everything ever said
// (by words, or by meaning on the PC's Ollama), the working state they carry through restarts, the PC map (system.md)
// and the log of every change their memory made.
(() => {
  const { el, time, ago, toast, action } = ui;
  const CAT = { background: 'Background', work: 'Work', preferences: 'Preferences', personal: 'Personal', other: 'Other' };
  const OWNER = api.owner;
  const ROLE = { user: OWNER, get assistant() { return api.Assistant; }, room: 'Room', system: 'Note' };
  const num = (n) => Number(n ?? 0).toLocaleString();

  window.pages ??= {};
  window.pages['Mind/Memory'] = {
    mount(root) {
      let data = null, person = localStorage.getItem('jarvis-memory-person') || OWNER, facts = [];

      // ---- how much they hold ----
      const statLine = el('div.stat-line');
      const statSub = el('div.stat-sub');
      const recallLine = el('div.stat-sub');
      const statCard = el('section.card.wide', {}, el('h2', { text: 'Their memory' }), statLine, statSub, recallLine);

      // ---- people and a profile ----
      const peopleBox = el('div.wfs');
      const peopleCount = el('span.count');
      const peopleCard = el('section.card', {}, el('h2', {}, 'People they know ', peopleCount), peopleBox);
      const profHead = el('h2');
      const profSub = el('div.stat-sub');
      const factBox = el('div');
      const newCat = el('select.field.small', { 'aria-label': 'Kind of fact' }, ...Object.entries(CAT).map(([v, t]) => el('option', { value: v, text: t })));
      newCat.value = 'other';
      const newFact = el('input.field', { type: 'text', placeholder: 'Something they should keep about this person…', 'aria-label': 'New fact' });
      const keepBtn = action('Keep it', async () => {
        const r = await api.post('/api/memory/add', { person, category: newCat.value, value: newFact.value });
        toast(r.text); newFact.value = ''; await loadFacts(); await load();
      }, 'primary');
      newFact.addEventListener('keydown', (e) => { if (e.key === 'Enter') keepBtn.click(); });
      const profCard = el('section.card.split-main', {}, profHead, profSub, el('div.form-grid', {}, newCat, newFact, keepBtn), factBox);

      // ---- search ----
      let how = 'words';
      const q = el('input.field', { type: 'search', placeholder: 'Search everything ever said…', 'aria-label': 'Search their memory' });
      const howBtns = ['words', 'meaning'].map((h) => el('button.chip', { type: 'button', text: h === 'words' ? 'By words' : 'By meaning', 'aria-pressed': String(h === how), onclick: () => { how = h; howBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['words', 'meaning'][i] === how))); if (q.value.trim()) searchBtn.click(); } }));
      const hits = el('div.mem-lines');
      const searchBtn = action('Search', async () => {
        const t = q.value.trim();
        if (!t) throw new Error('Type what to look for.');
        hits.replaceChildren(el('p.empty', { text: how === 'meaning' ? 'Searching by meaning…' : 'Searching…' }));
        const r = await api.get(`/api/memory/search?q=${encodeURIComponent(t)}&how=${how}`);
        hits.replaceChildren(...(r.lines.length ? r.lines.map(lineRow) : [el('p.empty', { text: 'Nothing found.' })]));
      }, 'primary');
      q.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchBtn.click(); });
      const searchCard = el('section.card.wide', {}, el('h2', { text: 'Search their memory' }),
        el('p.hint', { text: 'By words finds the lines with those words in them. By meaning finds what\'s closest in meaning, whatever the words (it runs on Ollama on this PC).' }),
        el('div.inline.mem-search', {}, q, ...howBtns, searchBtn), hits);

      // ---- working state, the PC map, the change log, the latest lines ----
      const workBox = el('div');
      const workCard = el('section.card', {}, el('h2', { text: 'Working state' }), el('p.hint', { text: 'The active task and anything else they carry through restarts.' }), workBox);
      const sysBox = el('textarea.field.area.mono', { rows: 14, 'aria-label': 'The PC map' });
      const sysCard = el('section.card', {}, el('h2', { text: 'The PC map' }), el('p.hint', { text: 'data/system.md: what they know about this PC, in front of them every turn.' }), sysBox,
        el('div.btn-row', {}, action('Save', async () => { toast((await api.post('/api/memory/system', { text: sysBox.value })).text); }, 'primary')));
      const auditBox = el('div.jobs');
      const auditCard = el('section.card', {}, el('h2', { text: 'What changed in their memory' }), auditBox);
      const recentBox = el('div.mem-lines');
      const recentCard = el('section.card', {}, el('h2', { text: 'Latest lines in' }), el('p.hint', { text: 'Newest first. Importance is scored in the background (0 to 1).' }), recentBox);

      root.append(el('div.mind-page', {}, statCard, el('div.split', {}, el('div.split-side', {}, peopleCard), profCard), searchCard, el('div.grid', {}, workCard, sysCard, auditCard, recentCard)));

      function lineRow(r) {
        return el('div.mem-line', {},
          el('div.mem-head', {},
            el('strong', { text: r.who ?? ROLE[r.role] ?? r.role }),
            el('span.dim', { text: `${time(r.at)}${r.where ? ` · ${r.where}` : ''}` }),
            r.score != null ? el('span.tag.window', { text: `closeness ${r.score.toFixed(2)}` }) : el('span.tag', { text: `importance ${Number(r.importance ?? 0).toFixed(2)}` })),
          el('div.mem-text', { text: String(r.text ?? '').slice(0, 1200) }));
      }
      function factRow(f) {
        const conf = f.protected ? 'in their own words' : `confidence ${f.confidence.toFixed(2)}`;
        return el('div.fact', {},
          el('div.fact-main', {},
            el('div.fact-text', { text: f.value }),
            el('div.wf-meta', { text: [conf, f.source === 'user' ? 'told by you' : 'drawn from talk', f.version > 1 ? `version ${f.version}` : '', f.used ? `last used ${ago(Date.parse(f.used))}` : ''].filter(Boolean).join(' · ') })),
          el('div.fact-btns', {},
            action('Change', async () => {
              const v = await ui.ask('The fact, reworded:', f.value);
              if (v == null || v === f.value) return;
              toast((await api.post('/api/memory/change', { id: f.id, value: v })).text); await loadFacts();
            }, 'small'),
            el('select.field.mini', { 'aria-label': 'Kind', onchange: async (e) => { try { toast((await api.post('/api/memory/change', { id: f.id, category: e.target.value })).text); await loadFacts(); } catch (err) { toast(err.message, true); } } },
              ...Object.entries(CAT).map(([v, t]) => el('option', { value: v, text: t, selected: v === f.category }))),
            action('Move', async () => {
              const who = await ui.ask('Whose fact is this really?', '');
              if (!who) return;
              toast((await api.post('/api/memory/move', { id: f.id, person: who })).text); await loadFacts(); await load();
            }, 'small'),
            action('Forget', async () => {
              if (!confirm(`Forget this?\n\n${f.value}`)) return;
              toast((await api.post('/api/memory/delete', { id: f.id })).text); await loadFacts(); await load();
            }, 'small.danger')));
      }
      function drawFacts() {
        profHead.replaceChildren(document.createTextNode(person === OWNER ? 'Your profile' : `${person}'s profile`), el('span.count', { text: String(facts.length || '') }));
        profSub.textContent = person === OWNER ? 'What they know about you. Your own words never fade; what they drew from talk fades when it isn\'t used (half gone in 30 days, dropped under 0.25).' : `What they know about ${person}, kept apart from yours.`;
        const by = new Map();
        for (const f of facts) by.set(f.category, [...(by.get(f.category) ?? []), f]);
        factBox.replaceChildren(...(facts.length ? Object.keys(CAT).filter((c) => by.has(c)).map((c) => el('div.rgroup', {}, el('div.rgroup-name', { text: `${CAT[c]} (${by.get(c).length})` }), ...by.get(c).map(factRow)))
          : [el('p.empty', { text: 'Nothing kept yet.' })]));
      }
      async function loadFacts() {
        facts = (await api.get(`/api/memory/facts?person=${encodeURIComponent(person)}`)).facts;
        drawFacts();
      }
      function draw() {
        const s = data.stats;
        statLine.textContent = `${num(s.lines)} lines kept · ${num(s.facts)} facts about ${data.people.length} ${data.people.length === 1 ? 'person' : 'people'}`;
        statSub.textContent = `${num(s.scored)} lines scored for importance · ${num(s.embedded)} searchable by meaning · ${num(s.sessions)} starts${s.first ? ` · since ${new Date(s.first).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}`;
        const r = data.recall;
        recallLine.textContent = `Remembering on their own: eagerness ${r.eagerness} (they search back on ${r.weakNeeded} weak hint${r.weakNeeded === 1 ? '' : 's'} or one strong one, and keep lines at least ${r.minScore.toFixed(2)} close). It rises when you tell them they remembered wrong and eases when you confirm.${r.changes[0] ? ` Last change ${time(r.changes[0].at)}: ${r.changes[0].from} to ${r.changes[0].to}.` : ''}`;
        peopleCount.textContent = data.people.length || '';
        if (!data.people.some((p) => p.person === person)) person = OWNER;
        peopleBox.replaceChildren(...data.people.map((p) => el(`button.wf.pick-row${p.person === person ? '.on' : ''}`, { type: 'button', onclick: async () => { person = p.person; localStorage.setItem('jarvis-memory-person', person); draw(); await loadFacts(); } },
          el('div.wf-name', { text: p.person === OWNER ? `${OWNER} (you)` : p.person }), el('div.wf-meta', { text: `${p.n} fact${p.n === 1 ? '' : 's'}` }))));
        workBox.replaceChildren(...(data.working.length ? data.working.map((w) => el('div.rrow.static', {},
          el('span', {}, el('strong', { text: w.key }), el('div.wf-meta', { text: typeof w.value === 'string' ? w.value : JSON.stringify(w.value) })),
          action('Clear', async () => { if (!confirm(`Clear ${w.key}?`)) return; toast((await api.post('/api/memory/forget_working', { key: w.key })).text); await load(); }, 'small'))) : [el('p.empty', { text: 'Nothing being carried right now.' })]));
        if (document.activeElement !== sysBox) sysBox.value = data.system;
        auditBox.replaceChildren(...(data.audit.length ? data.audit.map((a) => el('div.job', {},
          el('div.job-head', {}, el('span.job-time', { text: time(a.created_at) }), el('span.tag', { text: a.action.replace(/_/g, ' ') })),
          el('div.job-note', { text: auditText(a) }))) : [el('p.empty', { text: 'No changes yet.' })]));
        recentBox.replaceChildren(...data.recent.map(lineRow));
      }
      function auditText(a) {
        const d = a.details ?? {};
        if (a.action === 'fact_set') return `${d.person ?? OWNER}: ${d.value ?? ''}${d.version > 1 ? ` (version ${d.version})` : ''}`;
        if (a.action === 'fact_move') return `${d.value ?? ''}: from ${d.from} to ${d.to}`;
        if (a.action === 'fact_decay_remove') return `faded away (confidence ${Number(d.confidence ?? 0).toFixed(2)}): ${String(d.key ?? '').split('::').pop()}`;
        if (a.action === 'decay_pass') return `${d.decayed ?? 0} faded a little, ${d.pruned ?? 0} dropped`;
        if (a.action === 'fact_delete') return String(a.target_id ?? '').split('::').pop();
        return Object.keys(d).length ? JSON.stringify(d).slice(0, 300) : '';
      }
      async function load() { data = await api.get('/api/memory'); draw(); }

      load().then(loadFacts).catch((err) => { statLine.textContent = err.message; });
      const t = setInterval(() => load().catch(() => {}), 30_000);
      const off = api.on('online', () => load().then(loadFacts).catch(() => {}));
      return () => { clearInterval(t); off(); };
    },
  };
})();
