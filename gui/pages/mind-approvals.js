// Mind / Approvals: the reflex gate (reflex.js). Every question they're waiting on, wherever they asked it (the call, a
// channel, a DM, this window), answered from here: go ahead, no, or do this instead. What they've learned from your
// answers, each kind of call with its yeses and noes (and forgetting one, so it asks from the start again). Every
// decision at the gate, and the audit log (audit.js): everything they did, who let it run and how it ended.
(() => {
  const { el, time, ago, toast, action } = ui;
  const TIER = { standard: 'Asks', high: 'Risky', safe: 'Safe' };
  const DEC = { approve: 'Yes', deny: 'No', redirect: 'Instead' };
  const OUT = { done: 'Done', failed: 'Failed', refused: 'Not done', running: 'Running', 'never finished': 'Never finished' };

  window.pages ??= {};
  window.pages['Mind/Approvals'] = {
    mount(root) {
      let d = null, changesOnly = localStorage.getItem('jarvis-audit-changes') !== 'no';

      const waitBox = el('div');
      const waitCard = el('section.card.wide', {}, el('h2', { text: 'Waiting for you' }), waitBox);

      const rulesBox = el('div');
      const rulesCard = el('section.card', {}, el('h2', { text: 'How asking works' }), rulesBox);

      const patFind = el('input.field', { type: 'search', placeholder: 'Find a kind of call…', 'aria-label': 'Find a pattern', oninput: () => drawPatterns() });
      const patBox = el('div.wfs.scroll-list');
      const patCount = el('span.count');
      const patCard = el('section.card', {}, el('h2', {}, 'What they\'ve learned from your answers ', patCount), patFind, patBox);

      const decBox = el('div.jobs');
      const decCard = el('section.card', {}, el('h2', { text: 'Decisions at the gate' }), decBox);

      const auditFind = el('input.field', { type: 'search', placeholder: 'Find in what they did…', 'aria-label': 'Find in the audit log', oninput: () => drawAudit() });
      const chips = ['changes', 'all'].map((k) => el('button.chip', { type: 'button', text: k === 'changes' ? 'Changes only' : 'Everything, looks too', 'aria-pressed': String((k === 'changes') === changesOnly),
        onclick: () => { changesOnly = k === 'changes'; localStorage.setItem('jarvis-audit-changes', changesOnly ? 'yes' : 'no'); chips.forEach((c, i) => c.setAttribute('aria-pressed', String((i === 0) === changesOnly))); drawAudit(); } }));
      const auditBox = el('div.jobs.tall');
      const auditCard = el('section.card.wide', {}, el('h2', { text: 'Everything they did' }), el('p.hint', { text: 'Every action as it started and how it ended, who let it run, and the line of yours it was for.' }),
        el('div.inline.mem-search', {}, auditFind, ...chips), auditBox);

      // What you turned down (reflex.js refusals): not asked again until you bring it up yourself, lift it here, or
      // 12 hours pass.
      const refBox = el('div.wfs');
      const refCount = el('span.count');
      const refCard = el('section.card.wide', {}, el('h2', {}, 'What you said no to ', refCount),
        el('p.hint', { text: 'They won\'t ask about these again or try them another way, until you bring one up yourself, lift it here, or 12 hours pass.' }), refBox);

      root.append(el('div.grid', {}, waitCard, refCard, rulesCard, patCard, decCard, auditCard));

      function drawRefusals() {
        const list = d.refusals ?? [];
        refCount.textContent = list.length ? String(list.length) : '';
        refBox.replaceChildren(...(list.length ? list.map((r) => el('div.wf', {}, el('div.wf-row', {},
          el('div.wf-main', {},
            el('div.wf-name', {}, el(`span.tag${r.hard ? '.bad' : ''}`, { text: r.hard ? 'Stop asking' : r.kind === 'redirect' ? 'Do it differently' : 'No' }), r.what),
            r.reason ? el('div.wf-meta', { text: `Your reason: “${r.reason}”` }) : null,
            el('div.wf-meta', { text: `${time(r.at)} · stands until ${time(r.until)}` })),
          action('Lift', async () => { toast((await api.post('/api/approvals/lift', { id: r.id })).text); await load(); }, 'small'))))
          : [el('p.empty', { text: 'Nothing turned down right now.' })]));
      }

      function drawWaiting() {
        waitBox.replaceChildren(...(d.waiting.length ? d.waiting.map((q) => {
          const left = Math.max(0, Math.round((q.timeoutAt - Date.now()) / 1000));
          const after = q.onTimeout.length > 1 ? 'the ordinary ones go ahead and the risky ones don\'t' : q.onTimeout[0] === 'approve' ? 'it goes ahead' : 'it isn\'t done';
          return el('div.needs.ask-card', {},
            el('div.needs-head', { text: `Asked in ${q.placeName} ${ago(q.at)}${q.queued ? ` · ${q.queued} more waiting after it` : ''}` }),
            el('div.ask-text', { text: q.text }),
            ...q.items.map((it) => el('div.wf-meta', {}, el(`span.tag${it.tier === 'high' ? '.bad' : '.window'}`, { text: TIER[it.tier] ?? it.tier }), ` ${it.what}${it.why ? ` · ${it.why}` : ''}${it.warn ? ` · ${it.warn}` : ''}`)),
            el('div.wf-meta.ask-timer', { 'data-at': String(q.timeoutAt), text: `No answer in ${left} s and ${after}.` }),
            el('div.btn-row.top-gap', {},
              action('Yes, go ahead', async () => { toast((await api.post('/api/approvals/answer', { place: q.place, decision: 'approve' })).text); await load(); }, 'primary'),
              action('No', async () => { toast((await api.post('/api/approvals/answer', { place: q.place, decision: 'deny' })).text); await load(); }, 'danger'),
              action('No, do this instead…', async () => {
                const t = await ui.ask('What should they do instead?', '');
                if (!t) return;
                toast((await api.post('/api/approvals/answer', { place: q.place, decision: 'redirect', redirect: t })).text); await load();
              })));
        }) : [el('p.empty', { text: 'Nothing is waiting for your go-ahead.' })]));
      }
      function drawRules() {
        const r = d.rules;
        rulesBox.replaceChildren(
          el('div.rrow.static', {}, el('span', { text: 'Looking, reading, searching' }), el('span.rval', { text: 'never asks' })),
          el('div.rrow.static', {}, el('span', { text: 'An ordinary change' }), el('span.rval', { text: `asks until ${r.autoAfter.standard} yeses` })),
          el('div.rrow.static', {}, el('span', { text: 'A risky one (stopping jobs, killing programs, restarting, sending mail, kick, ban, wiping)' }), el('span.rval', { text: `asks until ${r.autoAfter.high} yeses` })),
          el('div.rrow.static', {}, el('span', { text: `${r.softBlock} noes to a kind of call` }), el('span.rval', { text: 'always asks again' })),
          el('div.rrow.static', {}, el('span', { text: 'No answer to an ordinary one' }), el('span.rval', { text: `goes ahead after ${r.timeoutSec.standard} s` })),
          el('div.rrow.static', {}, el('span', { text: 'No answer to a risky one' }), el('span.rval', { text: `not done after ${r.timeoutSec.high} s` })),
          el('div.rrow.static', {}, el('span', { text: 'One yes to a request' }), el('span.rval', { text: 'its ordinary steps stop asking' })));
      }
      function drawPatterns() {
        const w = patFind.value.toLowerCase().split(/\s+/).filter(Boolean);
        const list = d.patterns.filter((p) => w.every((x) => p.pattern.toLowerCase().includes(x)));
        patCount.textContent = d.patterns.length || '';
        patBox.replaceChildren(...(list.length ? list.map((p) => {
          const state = p.soft_blocked ? 'always asks' : p.auto_approved ? 'runs without asking' : `${Math.max(0, p.needed - p.approvals)} more yes${p.needed - p.approvals === 1 ? '' : 'es'} to stop asking`;
          return el('div.wf', {}, el('div.wf-row', {},
            el('div.wf-main', {},
              el('div.wf-name', {}, el('span.mono', { text: p.pattern.replace(/\|/g, ' · ') }), el(`span.tag${p.tier === 'high' ? '.bad' : '.window'}`, { text: TIER[p.tier] ?? p.tier }), el(`span.tag${p.auto_approved ? '.voice' : p.soft_blocked ? '.bad' : ''}`, { text: state })),
              el('div.wf-meta', { text: `${p.approvals} yes · ${p.denials} no · ${p.redirects} instead${p.last_redirect ? ` (last: "${p.last_redirect}")` : ''} · last ${DEC[p.last_decision] ?? p.last_decision ?? '?'} ${ago(Date.parse(p.updated_at))}` })),
            action('Forget', async () => { if (!confirm(`Forget what they learned about ${p.pattern}? It asks again from the start.`)) return; toast((await api.post('/api/approvals/forget', { key: p.key })).text); await load(); }, 'small')));
        }) : [el('p.empty', { text: d.patterns.length ? 'Nothing matches.' : 'Nothing learned yet.' })]));
      }
      function drawDecisions() {
        decBox.replaceChildren(...(d.decisions.length ? d.decisions.filter((x) => !x.auto).slice(0, 120).map((x) => el(`div.job${x.decision === 'approve' ? '' : '.bad'}`, {},
          el('div.job-head', {}, el('span.job-time', { text: time(x.at) }), el(`span.tag${x.decision === 'approve' ? '.voice' : '.bad'}`, { text: DEC[x.decision] ?? x.decision }), x.timedOut ? el('span.dim', { text: 'no answer in time' }) : null),
          el('div.job-task', { text: x.reason }),
          x.redirect ? el('div.job-note', { text: `Instead: ${x.redirect}` }) : null)) : [el('p.empty', { text: 'No decisions yet.' })]));
        if (!decBox.children.length) decBox.append(el('p.empty', { text: 'You haven\'t been asked anything yet.' }));
      }
      function drawAudit() {
        const w = auditFind.value.toLowerCase().split(/\s+/).filter(Boolean);
        const list = d.audit.filter((e) => (!changesOnly || e.change) && w.every((x) => `${e.who} ${e.action} ${e.what} ${e.because} ${e.result}`.toLowerCase().includes(x))).slice(0, 150);
        auditBox.replaceChildren(...(list.length ? list.map((e) => el(`div.job${['failed', 'refused', 'never finished'].includes(e.outcome) ? '.bad' : ''}`, {},
          el('div.job-head', {}, el('span.job-time', { text: time(e.at) }), el('strong', { text: e.who }), el('span.tag', { text: e.action }),
            el(`span.job-result${e.outcome === 'done' ? '.ok' : e.outcome === 'running' ? '.run' : ''}`, { text: `${OUT[e.outcome] ?? e.outcome}${e.ms != null ? ` · ${e.ms < 1000 ? `${e.ms} ms` : `${(e.ms / 1000).toFixed(1)} s`}` : ''}` })),
          el('div.job-task', { text: e.what || e.action }),
          e.approved ? el('div.job-note', { text: `Let run by: ${e.approved}` }) : null,
          e.because ? el('div.job-note', { text: `For your line: "${e.because}"` }) : null,
          e.result ? el('div.job-note', { text: e.result }) : null)) : [el('p.empty', { text: 'Nothing matches.' })]));
      }
      function draw() { drawWaiting(); drawRefusals(); drawRules(); drawPatterns(); drawDecisions(); drawAudit(); }
      async function load() { d = await api.get('/api/approvals'); draw(); }

      load().catch((err) => waitBox.replaceChildren(el('p.empty', { text: err.message })));
      // The countdown on a waiting question, every second; a fresh look every 4 s while one waits, else every 15 s.
      let last = 0;
      const tick = setInterval(() => {
        for (const n of waitBox.querySelectorAll('.ask-timer')) {
          const left = Math.max(0, Math.round((Number(n.dataset.at) - Date.now()) / 1000));
          n.textContent = n.textContent.replace(/^No answer in \d+ s/, `No answer in ${left} s`);
        }
        if (Date.now() - last > (d?.waiting.length ? 4000 : 15_000)) { last = Date.now(); load().catch(() => {}); }
      }, 1000);
      const offs = [api.on('event', (e) => { if (e.kind === 'log' && e.row.type === 'reflex') load().catch(() => {}); }), api.on('online', () => load().catch(() => {}))];
      return () => { clearInterval(tick); offs.forEach((o) => o()); };
    },
  };
})();
