// Home / Alerts: what needs you, worked out by the assistant from their log and their parts (home.js alerts): go-aheads they're
// waiting for, a plan that isn't taking work, the PC past a limit, security changes, stuck projects, errors grouped by
// where, replies that went against what they were given, empty answers, loops, a crash, dropping out of the call. Each one
// opens the page it's about; "Put away" hides it until it happens again. Desktop notices for new serious ones can be
// turned on here (app.js sends them while the window is open).
(() => {
  const { el, time, ago, toast, action } = ui;
  const LEVEL = { high: 'Serious', warn: 'Worth a look', info: 'Note' };

  window.pages ??= {};
  window.pages['Home/Alerts'] = {
    mount(root) {
      const head = el('div.alerts-head');
      const list = el('div.alerts');
      root.append(el('section.card.wide', {}, head, list));

      function draw(d) {
        const notify = localStorage.getItem('jarvis-alert-notices') !== 'off';
        const box = el('input', { type: 'checkbox', checked: notify });
        box.addEventListener('change', async () => {
          if (box.checked && Notification.permission === 'default') await Notification.requestPermission().catch(() => {});
          localStorage.setItem('jarvis-alert-notices', box.checked ? 'on' : 'off');
          toast(box.checked ? 'New serious alerts and go-aheads will pop up on your desktop.' : 'No desktop notices.');
        });
        head.replaceChildren(
          el('div', {}, el('div.stat-line', { text: d.alerts.length ? `${d.alerts.length} thing${d.alerts.length > 1 ? 's' : ''} to look at` : 'Nothing needs you' }),
            el('div.stat-sub', { text: `From the last 24 hours and what's going on now${d.hidden ? ` · ${d.hidden} put away` : ''}.` })),
          el('div.btn-row', {},
            el('label.labeled', {}, box, 'Desktop notices'),
            d.alerts.some((a) => !a.sticky) ? action('Put all away', async () => { const r = await api.post('/api/alerts/dismiss', { all: true }); toast(r.text); draw(r); window.alertsChanged?.(); }) : null));
        list.replaceChildren(...(d.alerts.length ? d.alerts.map((a) => el(`div.alert.${a.level}`, {},
          el('div.alert-head', {},
            el(`span.alert-level.${a.level}`, { text: LEVEL[a.level] }),
            el('strong', { text: a.title }),
            a.count > 1 ? el('span.count', { text: `×${a.count}` }) : null,
            el('span.msg-time', { text: a.live ? 'now' : `${time(a.time)} · ${ago(a.time)}` })),
          el('div.alert-text', { text: a.text }),
          el('div.btn-row', {},
            a.go ? el('button.btn.small.primary', { type: 'button', text: `Open ${a.go.replace('/', ' / ')}`, onclick: () => ui.go(a.go) }) : null,
            a.sticky ? null : action('Put away', async () => { const r = await api.post('/api/alerts/dismiss', { id: a.id }); toast(r.text); draw(r); window.alertsChanged?.(); }, 'small'))))
          : [el('p.empty', { text: 'All clear.' })]));
      }
      const load = () => api.get('/api/alerts').then(draw).catch((err) => list.replaceChildren(el('p.empty', { text: err.message })));
      let soon = null;
      const offs = [
        api.on('event', (e) => { if (e.kind === 'activity' && e.item?.level !== 'info') { clearTimeout(soon); soon = setTimeout(load, 1500); } }),
        api.on('online', load),
      ];
      const timer = setInterval(load, 20_000);
      load();
      return () => { clearInterval(timer); clearTimeout(soon); offs.forEach((off) => off()); };
    },
  };
})();
