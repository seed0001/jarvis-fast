// Mind / Thinking: what goes on in the assistant between turns. Their pressure (mind.js, pressure.js): the mood it gives them,
// the temperature they answer at and how it moved, every want against the point where it fires, their feelings and the
// room as they read it, and what's on their mind for their next reply; their journal; and their background thinking
// (thinking.js): the topics they track, the ways they've worked out to help, what they mean to bring up, switched on or off
// or run now.
(() => {
  const { el, time, ago, toast, action, chart } = ui;
  const words = (k) => String(k).replace(/_/g, ' ');
  const f2 = (x) => (Math.round(Number(x ?? 0) * 100) / 100).toFixed(2); // never "-0.00"
  const KIND = { build: 'Build', gap: 'Gap', loose_end: 'Loose end', follow_up: 'Follow-up', risk: 'Risk' };

  window.pages ??= {};
  window.pages['Mind/Thinking'] = {
    mount(root) {
      let d = null;

      const moodLine = el('div.stat-line');
      const moodSub = el('div.stat-sub');
      const facts = el('div.mind-facts');
      const nowCard = el('section.card.wide', {}, el('h2', { text: 'How they are right now' }), moodLine, moodSub, facts);

      const canvas = el('canvas.chart', { 'aria-label': 'Their temperature over time' });
      const tempSub = el('div.stat-sub');
      const tempCard = el('section.card.wide', {}, el('h2', { text: 'Their temperature' }),
        el('p.hint', { text: 'How warm and loose they answer. High pressure (tension, unease, a heavy load) runs warm; calm runs cool. Read fresh for every reply.' }), tempSub, canvas);

      const wantBox = el('div.meters');
      const wantCard = el('section.card', {}, el('h2', { text: 'Wants' }), el('p.hint', { text: 'Each one fires when it reaches its mark (the line).' }), wantBox);
      const feelBox = el('div.meters');
      const feelCard = el('section.card', {}, el('h2', { text: 'Feelings and the room' }), feelBox);

      const thinkLine = el('div.stat-line');
      const thinkSub = el('div.stat-sub');
      const bringBox = el('div');
      const thinkBtns = el('div.btn-row');
      const thinkCard = el('section.card.wide', {}, el('h2', { text: 'Thinking in the quiet' }),
        el('p.hint', { text: 'When the call and the chat go quiet, they chew over the conversation: the topics you keep circling, gaps nobody\'s seeing, loose ends, things worth building. They only bring a thought up in their next reply to you, and only if it fits.' }),
        thinkLine, thinkSub, bringBox, thinkBtns);

      const topicBox = el('div.wfs.scroll-list');
      const topicCount = el('span.count');
      const topicCard = el('section.card', {}, el('h2', {}, 'Topics they\'re tracking ', topicCount), topicBox);
      const thoughtBox = el('div.jobs');
      const thoughtCard = el('section.card', {}, el('h2', { text: 'What they\'ve worked out' }), thoughtBox);
      const journalBox = el('div.jobs');
      const journalCard = el('section.card.wide', {}, el('h2', { text: 'Their journal' }), el('p.hint', { text: 'Written privately, for themselves, when a want to think fires or their load runs high.' }), journalBox);

      root.append(el('div.grid', {}, nowCard, tempCard, wantCard, feelCard, thinkCard, topicCard, thoughtCard, journalCard));

      function meter(name, v, mark) {
        const pct = Math.max(0, Math.min(1, v)) * 100;
        return el('div.meter', {},
          el('span.meter-name', { text: words(name) }),
          el('span.meter-bar', {}, el('span.meter-fill', { style: `width:${pct}%` }), mark != null ? el('span.meter-mark', { style: `left:${Math.min(100, mark * 100)}%`, title: `fires at ${mark}` }) : null),
          el('span.meter-val', { text: f2(v) }));
      }
      const fact = (k, v) => el('div.mind-fact', {}, el('span.dim', { text: k }), el('strong', { text: v }));

      function draw() {
        const m = d.mind, th = d.thinking, r = m.temperature;
        moodLine.textContent = m.mood ? m.mood.replace(/^Right now I feel /, 'They feel ') : 'Nothing strong right now';
        moodSub.textContent = m.around?.length ? `Around them in the last 10 minutes: ${m.around.join(', ')}.` : 'Nobody around in the last 10 minutes.';
        const la = m.last_action;
        const om = m.onMind && Date.now() / 1000 - m.onMind.at < m.onMindMinutes * 60 ? m.onMind : null;
        facts.replaceChildren(
          fact('Temperature', `${r.temperature}`),
          fact('Pressure', r.pressure.toFixed(3)),
          fact('Load', `${m.load} (${m.band})`),
          fact('Reserve', String(m.reserve)),
          fact('Energy in / out', `${m.energy_in} / ${m.energy_out}`),
          fact('Quiet read', `push ${m.quiet.push} · hold ${m.quiet.hold} · pause ${m.quiet.pause} s`),
          fact('Last want', la ? `${words(la.bucket)} (${la.doing}${la.target ? `, ${la.target}` : ''}) ${ago(la.at)}` : 'none yet'),
          fact('On their mind', om ? `${om.why} (${ago(om.at * 1000)})` : 'nothing'));
        const T = m.temperatureCfg;
        tempSub.textContent = `Now ${r.temperature} (range ${T.floor} to ${T.ceiling}), from pressure ${r.pressure.toFixed(3)}: tension ${f2(r.tension)} × ${T.weights.tension}, unease ${f2(r.unease)} × ${T.weights.unease}, load ${f2(r.load)} × ${T.weights.load}. A heartbeat every ${m.tick} s.`;
        chart(canvas, m.temps.map(([t, temp]) => [t * 1000, temp, temp, temp]), (v) => v.toFixed(2));
        const b = m.buckets;
        wantBox.replaceChildren(...m.groups.wants.map((k) => meter(k, b[k] ?? 0, m.thresholds[k])));
        feelBox.replaceChildren(
          el('div.rgroup-name', { text: 'Feelings' }), ...m.groups.feelings.map((k) => meter(k, b[k] ?? 0)),
          el('div.rgroup-name.top-gap', { text: 'The room' }), ...m.groups.room.map((k) => meter(k, b[k] ?? 0)),
          ...m.groups.reactions.filter((k) => !m.groups.wants.includes(k)).length ? [el('div.rgroup-name.top-gap', { text: 'Reactions' }), ...m.groups.reactions.filter((k) => !m.groups.wants.includes(k)).map((k) => meter(k, b[k] ?? 0))] : []);

        thinkLine.textContent = th.off ? 'Off' : th.busy ? 'Thinking now…' : 'On';
        thinkLine.className = `stat-line ${th.off ? 'warn' : 'good'}`;
        thinkSub.textContent = `${th.lastAt ? `Last thought it over ${ago(th.lastAt)}. ` : 'Hasn\'t thought anything over yet. '}They wait for ${th.rules.quietMin} min of quiet and ${th.rules.newLines} new lines, at most every ${th.rules.gapMin} min. Runs on your subscriptions (${th.engines}).`;
        bringBox.replaceChildren(...(th.pending ? [el('div.needs.note-box', {}, el('div.needs-head', { text: `To bring up with you (${ago(Date.parse(th.pending.at))})` }), el('div', { text: th.pending.text }))] : []));
        thinkBtns.replaceChildren(
          action('Think it over now', async () => { toast('Thinking it over…'); const r2 = await api.post('/api/thinking', { action: 'now' }); toast(r2.text.split('\n')[0]); await load(); }, 'primary'),
          th.off ? action('Turn it on', async () => { toast((await api.post('/api/thinking', { action: 'on' })).text.split('.')[0]); await load(); })
            : action('Turn it off', async () => { toast((await api.post('/api/thinking', { action: 'off' })).text.split('.')[0]); await load(); }));

        topicCount.textContent = th.topics.length || '';
        topicBox.replaceChildren(...(th.topics.length ? th.topics.map((t) => el('div.wf', {},
          el('div.wf-name', {}, t.name, ' ', el(`span.tag${/settled/.test(t.status) ? '.voice' : /dropped/.test(t.status) ? '' : '.window'}`, { text: t.status })),
          el('div.wf-meta', { text: t.where }),
          el('div.wf-meta', { text: `since ${time(t.since)}${t.updated ? ` · looked at ${ago(Date.parse(t.updated))}` : ''}` }))) : [el('p.empty', { text: 'No topics yet.' })]));
        thoughtBox.replaceChildren(...(th.thoughts.length ? th.thoughts.map((t) => el('div.job', {},
          el('div.job-head', {}, el('span.job-time', { text: time(t.at) }), el('span.tag.discord', { text: KIND[t.kind] ?? words(t.kind) }), t.topic ? el('span.dim', { text: t.topic }) : null),
          el('div.job-task', { text: t.text }))) : [el('p.empty', { text: 'Nothing worked out yet.' })]));
        journalBox.replaceChildren(...(m.journal.length ? m.journal.map((j) => el('div.job', {},
          el('div.job-head', {}, el('span.job-time', { text: time(j.t * 1000) }), el('span.tag', { text: words(j.want) }), el('span.dim', { text: `temperature ${j.temperature}${j.band ? ` · ${j.band} load` : ''}` })),
          el('div.job-task', { text: j.text }))) : [el('p.empty', { text: 'Nothing written yet.' })]));
      }
      async function load() { d = await api.get('/api/thinking'); draw(); }

      load().catch((err) => { moodLine.textContent = err.message; });
      const t = setInterval(() => load().catch(() => {}), 15_000);
      const off = api.on('online', () => load().catch(() => {}));
      const onResize = () => { if (d) chart(canvas, d.mind.temps.map(([tt, temp]) => [tt * 1000, temp, temp, temp]), (v) => v.toFixed(2)); };
      window.addEventListener('resize', onResize);
      return () => { clearInterval(t); off(); window.removeEventListener('resize', onResize); };
    },
  };
})();
