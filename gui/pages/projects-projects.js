// Projects / Projects: Jarvis's projects (projects.js). Every project with how far along it is; a new one, planned by
// the planner on your subscriptions and started when you say; and one opened whole: its plan step by step with what
// each step reported, what's stuck and needs you, and your hands on it (start, pause, cancel, a note for every worker,
// retry or skip a step, add a step, where updates go, how many steps at once).
(() => {
  const { el, time, toast, action, md, view, ago } = ui;
  const STATUS = { planned: 'Planned, not started', running: 'Running', stuck: 'Waiting on you', paused: 'Paused', done: 'Done', cancelled: 'Cancelled' };
  const STEP = { pending: 'Waiting', running: 'Working', done: 'Done', skipped: 'Skipped', failed: 'Failed', stuck: 'Needs you', planning: 'Being planned', group: 'Broken down', cancelled: 'Cancelled' };
  const tagClass = (s) => ({ running: '.window', done: '.voice', stuck: '.bad', failed: '.bad', planning: '.discord', paused: '', cancelled: '' }[s] ?? '');
  const bar = (pr) => el('div.bar', { title: pr.text }, el('div.bar-fill', { style: `width:${pr.total ? Math.round((100 * pr.done) / pr.total) : 0}%` }));

  window.pages ??= {};
  window.pages['Projects/Projects'] = {
    mount(root) {
      let list = [], openId = localStorage.getItem('jarvis-project') || null, one = null;
      const openSteps = new Set();

      // ---- the list ----
      const listBox = el('div.wfs');
      const listCount = el('span.count');
      const listCard = el('section.card', {}, el('h2', {}, 'Projects ', listCount), listBox);
      function drawList() {
        listCount.textContent = list.length || '';
        listBox.replaceChildren(...(list.length ? list.map((p) => el(`button.wf.pick-row${p.id === openId ? '.on' : ''}`, { type: 'button', onclick: () => open(p.id) },
          el('div.wf-name', {}, p.name, ' ', el(`span.tag${tagClass(p.status)}`, { text: STATUS[p.status] ?? p.status })),
          bar(p.progress),
          el('div.wf-meta', { text: [p.progress.text, p.running ? `${p.running} working now` : null, p.stuck ? `${p.stuck} need you` : null, p.planning ? 'planning a piece' : null, `changed ${ago(p.updatedAt ?? p.createdAt)}`].filter(Boolean).join(' · ') })))
          : [el('p.empty', { text: 'No projects yet.' })]));
      }

      // ---- a new one ----
      const goal = el('textarea.field.area', { rows: 4, placeholder: 'What should they build or get done? In your words, as much as you want.', 'aria-label': 'The project' });
      const name = el('input.field', { type: 'text', placeholder: 'Name (they pick one if you don\'t)', 'aria-label': 'Name' });
      const folder = el('input.field', { type: 'text', placeholder: 'Folder, e.g. C:\\Bots\\something (they pick one if you don\'t)', 'aria-label': 'Folder' });
      const channels = el('input.field', { type: 'text', placeholder: 'Discord channels for updates, e.g. projects-and-progress (a DM if none)', 'aria-label': 'Channels' });
      const parallel = el('input.field.small', { type: 'number', min: 1, max: 8, value: 3, 'aria-label': 'Steps at once' });
      const planning = el('div.stat-sub');
      const newProject = (start) => action(start ? 'Plan and start' : 'Plan it', async () => {
        if (!goal.value.trim()) throw new Error('Say what the project is first.');
        const r = await api.post(`/api/projects/${start ? 'start' : 'plan'}`, { goal: goal.value.trim(), name: name.value.trim() || undefined, folder: folder.value.trim() || undefined, channels: channels.value.trim() || undefined, parallel: Number(parallel.value) || 3 });
        pendingPlans.set(r.id, start);
        planning.textContent = `The planner is breaking it down on your subscriptions (a few minutes). It shows up here when it's ${start ? 'planned and started' : 'planned'}.`;
      }, start ? 'primary' : '');
      const pendingPlans = new Map();
      const newCard = el('section.card', {}, el('h2', { text: 'New project' }), goal, el('div.form-grid', {}, name, folder, channels, el('label.labeled', {}, 'Steps at once ', parallel)),
        el('div.btn-row', {}, newProject(false), newProject(true)), planning);

      // ---- one, whole ----
      const detail = el('section.card.split-main');
      async function open(id) {
        openId = id; localStorage.setItem('jarvis-project', id);
        drawList();
        await loadOne();
      }
      const call = async (act, data = {}) => { const r = await api.post(`/api/projects/${act}`, { project: one.id, ...data }); toast(r.text); await Promise.all([loadList(), loadOne()]); };
      function drawOne() {
        if (!one) { detail.replaceChildren(el('h2', { text: 'Pick a project' }), el('p.empty', { text: 'Its plan and every step show here.' })); return; }
        const p = one;
        const btns = [];
        if (p.status === 'planned') btns.push(action('Start it', () => call('start'), 'primary'));
        if (['paused', 'stuck'].includes(p.status)) btns.push(action('Resume', () => call('resume'), 'primary'));
        if (p.status === 'running') {
          btns.push(action('Pause', () => call('pause')));
          btns.push(action('Pause now', async () => { if (confirm('Stop the steps working right now? They go again when you resume.')) await call('pause', { now: true }); }));
        }
        if (!['done', 'cancelled'].includes(p.status)) {
          btns.push(action('Note for the workers', async () => { const t = await ui.ask('What should every step from here know?'); if (t) await call('steer', { text: t }); }));
          btns.push(action('Add a step', async () => {
            const title = await ui.ask('The new step, in a few words:'); if (!title) return;
            const brief = await ui.ask('Exactly what the worker should do (what done looks like, how to check it):'); if (!brief) return;
            const after = await ui.ask('After which steps? (their ids, commas; empty for none)', '');
            await call('add_step', { title, brief, depends_on: after ? after.split(/[,\s]+/).filter(Boolean) : [] });
          }));
          btns.push(action('Updates go to', async () => { const t = await ui.ask('Discord channels for updates (commas; "me" for a DM):', p.channels.map((c) => c.name).join(', ')); if (t != null) await call('channels', { channels: t }); }));
          btns.push(action('Steps at once', async () => { const t = await ui.ask('How many steps may run at once (1 to 8)?', String(p.parallel)); if (t) await call('parallel', { parallel: Number(t) }); }));
          btns.push(action('Cancel', async () => { if (confirm(`Cancel “${p.name}”? What's done stays where it is.`)) await call('cancel'); }, 'danger'));
        }
        const stuck = p.steps.filter((s) => s.status === 'stuck');
        detail.replaceChildren(...[
          el('h2', {}, p.name, ' ', el(`span.tag${tagClass(p.status)}`, { text: STATUS[p.status] ?? p.status })),
          p.summary ? el('p', { text: p.summary }) : null,
          bar(p.progress),
          el('div.stat-sub', { text: [p.progress.text, p.folder ? `folder ${p.folder}` : null, `updates to ${p.channels.length ? p.channels.map((c) => `#${c.name}`).join(', ') : 'you by DM'}`, `up to ${p.parallel} at once`, p.startedAt ? `started ${time(p.startedAt)}` : `planned ${time(p.createdAt)}`, p.endedAt ? `ended ${time(p.endedAt)}` : null].filter(Boolean).join(' · ') }),
          el('div.btn-row', {}, ...btns),
          stuck.length ? el('div.needs', {}, el('div.needs-head', { text: `Needs you (${stuck.length})` }), ...stuck.map((s) => el('div.needs-row', {},
            el('div', {}, el('strong', { text: s.title }), el('div.dim', { text: s.question ?? '' })),
            el('div.btn-row', {},
              action('Answer and retry', async () => { const a = await ui.ask(`Your answer for “${s.title}”:`); if (a) await call('retry_step', { step: s.id, answer: a }); }, 'primary small'),
              action('Skip it', async () => { if (confirm(`Skip “${s.title}”? What waits on it goes ahead.`)) await call('skip_step', { step: s.id }); }, 'small'))))) : null,
          p.notes.length ? el('div.notes', {}, el('div.needs-head', { text: 'Your notes to the workers' }), ...p.notes.map((n) => el('div.dim', { text: `${time(n.at)} · ${n.text}` }))) : null,
          p.report ? el('div.btn-row', {}, el('button.btn.primary', { type: 'button', text: 'Read the final report', onclick: () => view(`${p.name}: final report`, el('div.mdview', { html: md(p.report) })) })) : null,
          el('h3.sub', { text: 'The plan' }),
          el('div.steps', {}, ...p.steps.map(stepRow)),
          el('h3.sub', { text: 'Your words for it' }), el('p.goal', { text: p.goal })].filter(Boolean));
      }
      function stepRow(s) {
        const isOpen = openSteps.has(s.id);
        const head = el('button.step-head', { type: 'button', style: `padding-left:${10 + s.depth * 22}px`, 'aria-expanded': String(isOpen), onclick: () => { if (isOpen) openSteps.delete(s.id); else openSteps.add(s.id); drawOne(); } },
          el(`span.dot.${s.status}`), el('span.step-title', { text: s.title }),
          s.split && !s.children.length ? el('span.tag.discord', { text: 'Big piece' }) : null,
          s.attempts.length && s.status !== 'done' ? el('span.tag', { text: `${s.attempts.length} tr${s.attempts.length > 1 ? 'ies' : 'y'}` }) : null,
          el(`span.tag${tagClass(s.status)}`, { text: STEP[s.status] ?? s.status }),
          s.status === 'running' && s.startedAt ? el('span.dim', { text: `${Math.round((Date.now() - s.startedAt) / 60000)} min` }) : null);
        if (!isOpen) return el('div.step', {}, head);
        const unsettled = !['done', 'skipped', 'cancelled', 'group'].includes(s.status);
        const canRetry = unsettled && s.status !== 'running' && s.status !== 'planning' && !s.children.length;
        return el('div.step.open', {}, head, el('div.step-body', { style: `margin-left:${10 + s.depth * 22}px` },
          el('div.dim', { text: `${s.id}${s.depends_on.length ? ` · after ${s.depends_on.join(', ')}` : ''}` }),
          el('div.step-brief', { text: s.brief }),
          s.question ? el('div.step-q', { text: `Needs you: ${s.question}` }) : null,
          s.result ? el('div.step-result', {}, el('strong', { text: 'Report: ' }), s.result.summary, s.result.files.length ? el('div.dim', { text: `Files: ${s.result.files.join(', ')}` }) : null) : null,
          ...s.attempts.map((a, i) => el('div.dim', { text: `Try ${i + 1} (${a.outcome}, ${time(a.at)}): ${a.summary}` })),
          el('div.btn-row', {},
            s.hasReport ? action('Full report', async () => { const r = await api.get(`/api/projects/step?id=${encodeURIComponent(one.id)}&step=${encodeURIComponent(s.id)}`); view(s.title, el('div.mdview', { html: md(r.text ?? '') })); }, 'small') : null,
            canRetry && s.attempts.length ? action('Retry', () => call('retry_step', { step: s.id }), 'small') : null,
            canRetry ? action('Retry with new instructions', async () => { const b = await ui.ask('What the worker should do instead:', s.brief); if (b) await call('retry_step', { step: s.id, brief: b }); }, 'small') : null,
            unsettled ? action('Skip', async () => { if (confirm(`Skip “${s.title}”?`)) await call('skip_step', { step: s.id }); }, 'small') : null)));
      }

      root.append(el('div.split', {}, el('div.split-side', {}, listCard, newCard), detail));

      const loadList = () => api.get('/api/projects').then((d) => { list = d.projects; if (!openId && list[0]) openId = list[0].id; drawList(); }).catch((err) => listBox.replaceChildren(el('p.empty', { text: err.message })));
      const loadOne = () => (openId ? api.get(`/api/projects/one?id=${encodeURIComponent(openId)}`).then((d) => { one = d; drawOne(); }).catch(() => { one = null; drawOne(); }) : (drawOne(), Promise.resolve()));
      loadList().then(loadOne);
      const t = setInterval(() => { loadList(); loadOne(); }, 5000);
      const offs = [
        api.on('event', (e) => {
          if (e.kind !== 'project' || !pendingPlans.has(e.id)) return;
          pendingPlans.delete(e.id);
          planning.textContent = '';
          toast(e.ok ? e.text.split('\n')[0] : e.text, !e.ok);
          if (e.ok) { goal.value = ''; name.value = ''; folder.value = ''; loadList().then(() => { if (list[0]) open(list[0].id); }); }
        }),
        api.on('online', () => { loadList(); loadOne(); }),
      ];
      return () => { clearInterval(t); offs.forEach((off) => off()); };
    },
  };
})();
