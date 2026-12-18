// Home / Overview: the assistant at a glance. Whether they're up and what they're on (the call, a job, a line from here), what needs
// you (go-aheads they're waiting for, with Yes / No right here, and the top alerts), today in numbers (replies by place,
// the claim check's average, what they spent, tools, looks, errors, how fast they answer), today hour by hour, what each
// reply slot runs on, the PC right now, running projects, their mind, and their last replies with the checks.
// Everything comes from /api/home (home.js and the parts it asks), every 10 s and whenever something happens.
(() => {
  const { el, time, ago, toast, action, place } = ui;
  const money = (n) => (n >= 1 ? `$${n.toFixed(2)}` : n >= 0.01 ? `$${n.toFixed(3)}` : n > 0 ? `$${n.toFixed(4)}` : '$0');
  const secs = (ms) => (ms == null ? '—' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
  const dur = (ms) => { const m = Math.floor(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
  const plan = (v) => (v === 'ChatGPT plan' || v === 'codex' ? 'your ChatGPT plan' : v === 'Claude plan' || v === 'claude' ? 'your Claude plan' : v);

  const tile = (label, value, sub, cls = '') => el(`div.tile${cls ? `.${cls}` : ''}`, {}, el('div.tile-label', { text: label }), el('div.tile-num', { text: value }), sub ? el('div.tile-sub', { text: sub }) : null);
  const row = (k, v, cls = '') => el('div.rrow.static', {}, el('span', { text: k }), el(`span.rval${cls ? `.${cls}` : ''}`, { text: v ?? '—' }));

  window.pages ??= {};
  window.pages['Home/Overview'] = {
    mount(root) {
      const wrap = el('div.grid');
      root.append(wrap);
      let busy = false;

      async function load() {
        if (busy) return;
        busy = true;
        try { draw(await api.get('/api/home')); }
        catch (err) { wrap.replaceChildren(el('p.empty', { text: err.message })); }
        finally { busy = false; }
      }

      function draw(d) {
        const t = d.today;
        // ---- status ----
        const up = Date.now() - d.started;
        const flags = [
          d.voice?.inCall ? el('span.flag', { text: `In the call: ${d.voice.channel}${d.voice.travisIn === d.voice.channel ? ' (you\'re there)' : ''}` }) : el('span.flag.muted', { text: 'Not in a call' }),
          d.voice?.speaking ? el('span.flag', { text: 'Talking' }) : null,
          d.voice?.working || d.working ? el('span.flag', { text: 'Working on a reply' }) : null,
          d.screen?.busy ? el('span.flag', { text: `On the screen: ${String(d.screen.busy).slice(0, 60)}` }) : null,
          d.screen?.recording ? el('span.flag.bad', { text: 'Recording you on the screen' }) : null,
          d.voice?.music ? el('span.flag', { text: 'Music playing' }) : null,
          d.thinking?.busy ? el('span.flag', { text: 'Thinking in the background' }) : null,
        ].filter(Boolean);
        const statusCard = el('section.card.wide.status-card', {},
          el('div.status-top', {},
            el('div', {},
              el('div.status-line', {}, el('span.dot.on'), `${api.Assistant} is online · up ${dur(up)}`),
              el('div.stat-sub', { text: `Started ${time(d.started)}${d.mind?.mood ? ` · ${d.mind.mood}` : ''}` })),
            el('div.btn-row', {},
              d.voice?.inCall
                ? action('Leave the call', async () => { toast((await api.post('/api/voice/leave')).text); load(); })
                : action('Join your call', async () => { toast((await api.post('/api/voice/join')).text); load(); }),
              d.screen?.busy ? action('Stop the screen job', async () => { toast((await api.post('/api/screen/stop')).text); load(); }, 'danger') : null,
              action(`Restart ${api.assistant}`, async () => { if (!confirm(`Restart ${api.assistant} now? They're back in about 15 seconds.`)) return; toast((await api.post('/api/settings/restart')).text); }))),
          el('div.flags', {}, ...flags),
          // Updates (updater.js): the version running, and a new release with Update now when there is one.
          d.update ? el('div.btn-row.top-gap', {},
            el('span.stat-sub', { text: d.update.available ? `Update ${d.update.latest} is ready (you're on ${d.update.current})` : `Version ${d.update.current}${d.update.error ? ` · couldn't check for updates: ${d.update.error}` : d.update.latest ? ' · up to date' : ''}` }),
            d.update.available ? action(d.update.busy ? 'Updating…' : 'Update now', async () => { if (!confirm(`Update ${api.assistant} to ${d.update.latest} and restart them?`)) return; toast((await api.post('/api/update/apply')).text); load(); }, 'primary') : null,
            d.update.available && d.update.url ? el('a.btn.small', { href: d.update.url, target: '_blank', text: 'What\'s new' }) : null,
            !d.update.available ? action('Check for updates', async () => { const s = await api.post('/api/update/check'); toast(s.error ? `Couldn't check: ${s.error}` : s.available ? `Update ${s.latest} is ready.` : 'Up to date.'); load(); }) : null) : null);

        // ---- needs you ----
        const needs = el('section.card.needs-card', {}, el('h2', {}, 'Needs you ', d.alerts ? el('span.count.hot', { text: String(d.alerts) }) : null));
        if (d.waiting.length) {
          for (const q of d.waiting) needs.append(el('div.wait', {},
            el('div.wait-what', { text: q.text }),
            el('div.wait-meta', { text: `Asked in ${q.placeName} ${ago(q.at)}${q.timeoutAt ? ` · goes ahead on its own as "${q.onTimeout}" at ${time(q.timeoutAt)}` : ''}` }),
            el('div.btn-row', {},
              action('Yes, go ahead', async () => { await api.post('/api/approvals/answer', { place: q.place, decision: 'approve' }); toast('Told them yes.'); load(); }, 'primary'),
              action('No', async () => { await api.post('/api/approvals/answer', { place: q.place, decision: 'deny' }); toast('Told them no.'); load(); }))));
        }
        needs.append(d.alerts
          ? el('p.hint', { text: `${d.alerts} alert${d.alerts > 1 ? 's' : ''} to look at.` })
          : el('p.empty', { text: d.waiting.length ? 'Nothing else.' : 'Nothing needs you right now.' }));
        needs.append(el('div.btn-row', {}, el('button.btn.small', { type: 'button', text: 'See the alerts', onclick: () => ui.go('Home/Alerts') }), el('button.btn.small', { type: 'button', text: 'Approvals', onclick: () => ui.go('Mind/Approvals') })));

        // ---- today in numbers ----
        const tiles = el('section.card.wide', {}, el('h2', { text: 'Today' }), el('div.tiles', {},
          tile('Replies', String(t.replies), `${t.byPlace.discord} Discord · ${t.byPlace.voice} voice · ${t.byPlace.window} here${t.guests ? ` · ${t.guests} to guests` : ''}`),
          tile('From what they were given', t.checkPct == null ? '—' : `${t.checkPct}%`, t.checks ? `average of ${t.checks} checked repl${t.checks > 1 ? 'ies' : 'y'}${t.contradicted ? ` · ${t.contradicted} contradicted` : ''}` : 'no replies checked yet today', t.checkPct == null ? '' : t.checkPct >= 80 ? 'good' : t.contradicted ? 'bad' : ''),
          tile('Spent on OpenRouter', money(t.spend), t.spendBy.length ? t.spendBy.slice(0, 2).map(([m, c]) => `${m.replace(/^~/, '').split('/').pop()} ${money(c)}`).join(' · ') : 'nothing yet'),
          tile('Reply time', secs(t.medianMs), 'half their replies were faster'),
          tile('Tool calls', String(t.tools), t.topTools.slice(0, 3).map(([n, c]) => `${n} ${c}`).join(' · ') || 'none yet'),
          tile('Plan calls', String(t.subs), `${t.looks} screen look${t.looks === 1 ? '' : 's'} · ${t.projectSteps} project step${t.projectSteps === 1 ? '' : 's'}`),
          tile('Heard in calls', String(t.heard), 'lines from everyone in the room'),
          tile('Errors', String(t.errors), t.failed || t.stopped ? `${t.failed} failed repl${t.failed === 1 ? 'y' : 'ies'} · ${t.stopped} stopped` : 'no failed replies', t.errors ? 'bad' : 'good')));

        // ---- hour by hour ----
        const maxR = Math.max(1, ...t.hours.map((h) => h.replies)), maxS = Math.max(0.0001, ...t.hours.map((h) => h.spend));
        const nowH = new Date().getHours();
        const hours = el('section.card.wide', {}, el('h2', { text: 'Today hour by hour' }),
          el('div.legend', {}, el('span.key.replies', { text: 'Replies' }), el('span.key.spend', { text: 'Spend' })),
          el('div.hours', {}, ...t.hours.map((h, i) => el(`div.hour${i > nowH ? '.later' : ''}`, { style: `--h:${i}`, title: `${i}:00 to ${i + 1}:00 · ${h.replies} repl${h.replies === 1 ? 'y' : 'ies'} · ${money(h.spend)}` },
            el('div.bars', {}, el('div.hbar.replies', { style: `height:${(h.replies / maxR) * 100}%` }), el('div.hbar.spend', { style: `height:${(h.spend / maxS) * 100}%` })),
            el('div.hour-label', { text: i % 3 === 0 ? (i === 0 ? '12a' : i < 12 ? `${i}a` : i === 12 ? '12p' : `${i - 12}p`) : '' })))));

        // ---- what runs on what ----
        const subs = String(d.subs).split(';').map((s) => s.trim()).filter(Boolean).map((s) => { const [n, ...r] = s.split(':'); const st = r.join(':').trim(); return row(n === 'codex' ? 'ChatGPT plan' : 'Claude plan', st, st === 'ready' ? 'ok' : 'bad-text'); });
        const models = el('section.card', {}, el('h2', { text: 'What they run on' }),
          row('First reply', plan(d.slots.draft)), row('Fact check', plan(d.slots.check)),
          row('Combined reply', d.slots.revised ? plan(d.slots.revise) : 'off (Revised reply is off)'), ...subs,
          el('div.btn-row.top-gap', {}, el('button.btn.small', { type: 'button', text: 'Change in Settings', onclick: () => ui.go('Settings/Models') })));

        // ---- the PC ----
        const pc = d.pc;
        const pcCard = el('section.card', {}, el('h2', { text: 'The PC right now' }),
          ...(pc ? [row('Processor', pc.cpu), row('Memory', pc.ram && `${pc.ram}${pc.ramUsed ? ` (${pc.ramUsed})` : ''}`), row('RX 9070 XT', pc.gpu && `${pc.gpu} busy · ${pc.gpuTemp ?? '?'}`), row('Graphics memory used', pc.vram), row('Main drive used', pc.disk), row('Network', pc.down && `↓ ${pc.down} · ↑ ${pc.up}`)] : [el('p.empty', { text: 'No readings yet.' })]),
          el('div.btn-row.top-gap', {}, el('button.btn.small', { type: 'button', text: 'All readings', onclick: () => ui.go('PC/Readings') })));

        // ---- projects ----
        const counts = Object.entries(d.projectCounts).map(([s, n]) => `${n} ${s}`).join(' · ');
        const projCard = el('section.card', {}, el('h2', { text: 'Projects' }),
          ...(d.projects.length ? d.projects.map((p) => el('div.proj', {},
            el('div.proj-head', {}, el('strong', { text: p.name }), el(`span.tag${p.stuck ? '.bad' : '.window'}`, { text: p.stuck ? `${p.stuck} stuck` : `${p.running} working` })),
            el('div.progress', {}, el('div.progress-fill', { style: `width:${p.progress?.total ? Math.round((p.progress.done / p.progress.total) * 100) : 0}%` })),
            el('div.proj-sub', { text: p.progress?.text ?? '' }))) : [el('p.empty', { text: 'No project running.' })]),
          el('p.hint.top-gap', { text: counts }),
          el('div.btn-row', {}, el('button.btn.small', { type: 'button', text: 'All projects', onclick: () => ui.go('Projects/Projects') })));

        // ---- their mind ----
        const mindCard = el('section.card', {}, el('h2', { text: 'Their mind' }),
          row('How they feel', d.mind?.mood?.replace(/^Right now /, '') ?? '—'),
          row('How busy it is', d.mind?.band ?? '—'),
          row('Temperature', d.mind?.temperature != null ? d.mind.temperature.toFixed(2) : '—'),
          row('Who\'s around', d.mind?.around?.length ? d.mind.around.join(', ') : 'nobody'),
          row('Background thinking', d.thinking ? (d.thinking.off ? 'off' : d.thinking.lastAt ? `last ${ago(d.thinking.lastAt)}` : 'on') : '—'),
          d.thinking?.pending ? el('div.pending-thought', {}, el('div.tile-label', { text: 'Waiting to bring up' }), el('div', { text: d.thinking.pending })) : null,
          el('div.btn-row.top-gap', {}, el('button.btn.small', { type: 'button', text: 'Their thinking', onclick: () => ui.go('Mind/Thinking') })));

        // ---- last replies ----
        const recent = el('section.card.wide', {}, el('h2', { text: 'Their last replies' }),
          ...(t.recent.length ? t.recent.map((r) => el('button.recent', { type: 'button', onclick: () => ui.go('Talk/Conversations') },
            el('div.recent-head', {}, el(`span.tag.${place(r.where).kind}`, { text: place(r.where).label }), el('span.msg-time', { text: time(r.time) }),
              r.pct != null ? el(`span.pct${r.pct >= 80 ? '.good' : r.pct < 50 ? '.bad' : ''}`, { text: `${r.pct}% from context` }) : null,
              r.stopped ? el('span.tag', { text: 'stopped' }) : r.error ? el('span.tag.bad', { text: 'failed' }) : null),
            el('div.recent-heard', { text: `${r.guest ?? 'You'}: ${r.heard}` }),
            el('div.recent-text', { text: r.text || '(no words)' }))) : [el('p.empty', { text: 'No replies yet today.' })]));

        wrap.replaceChildren(statusCard, needs, tiles, hours, models, pcCard, projCard, mindCard, recent);
      }

      let soon = null;
      const offs = [
        api.on('event', (e) => { if (e.kind === 'activity' || (e.kind === 'log' && e.row.type === 'claim-check')) { clearTimeout(soon); soon = setTimeout(load, 1500); } }),
        api.on('online', load),
      ];
      const timer = setInterval(load, 10_000);
      load();
      return () => { clearInterval(timer); clearTimeout(soon); offs.forEach((off) => off()); };
    },
  };
})();
