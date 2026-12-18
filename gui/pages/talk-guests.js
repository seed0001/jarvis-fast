// Talk / Guests: who besides the owner may talk to the assistant. People waiting for the owner's okay (what they said, and where), the
// approved, the turned down; approving, turning down and taking people off the lists; and letting someone in by name,
// @mention or Discord id before they've asked.
(() => {
  const { el, time, toast, action } = ui;

  window.pages ??= {};
  window.pages['Talk/Guests'] = {
    mount(root) {
      const who = el('input.field', { type: 'text', placeholder: 'Name, @mention or Discord id', 'aria-label': 'Person to approve' });
      const addBtn = action('Approve them', async () => {
        const w = who.value.trim();
        if (!w) throw new Error('Type who to let in first.');
        const r = await api.post('/api/guests/add', { who: w });
        if (/^Error/.test(r.text)) throw new Error(r.text.replace(/^Error:\s*/, ''));
        toast(r.text); who.value = ''; draw(r);
      }, 'primary');
      who.addEventListener('keydown', (e) => { if (e.key === 'Enter') addBtn.click(); });
      const addCard = el('section.card.wide', {}, el('h2', { text: 'Let someone in' }),
        el('p.hint', { text: 'Approved people can talk with your assistant and ask for music, web searches, research and projects (a project for them comes to you to okay). Never anything that changes the PC.' }),
        el('div.inline', {}, who, addBtn));

      const waiting = el('div.people'), approved = el('div.people'), denied = el('div.people');
      const counts = { waiting: el('span.count'), approved: el('span.count'), denied: el('span.count') };
      const section = (title, key, box) => el('section.card.wide', {}, el('h2', {}, title, ' ', counts[key]), box);

      const act = (path, id) => async () => { const r = await api.post(`/api/guests/${path}`, { id }); toast(r.text); draw(r); };
      function person(p, buttons) {
        const where = !p.place ? '' : p.place === 'voice' ? 'in the voice call' : String(p.place).startsWith('text:') ? 'in Discord text' : '';
        return el('div.person', {},
          el('div.person-main', {},
            el('div.person-name', { text: p.name }),
            el('div.person-meta', { text: [`id ${p.id}`, p.at && time(p.at), where].filter(Boolean).join(' · ') }),
            p.text ? el('div.person-said', { text: `“${p.text}”` }) : null),
          el('div.btn-row', {}, ...buttons));
      }
      function draw(d) {
        const fill = (box, rows, none, make) => box.replaceChildren(...(rows.length ? rows.map(make) : [el('p.empty', { text: none })]));
        fill(waiting, d.pending, 'Nobody is waiting.', (p) => person(p, [action('Approve', act('approve', p.id), 'primary'), action('Turn down', act('deny', p.id))]));
        fill(approved, d.approved, 'Nobody is approved yet.', (p) => person(p, [action('Turn down', act('deny', p.id)), action('Remove', act('remove', p.id), 'subtle')]));
        fill(denied, d.denied, 'Nobody is turned down.', (p) => person(p, [action('Approve', act('approve', p.id)), action('Remove', act('remove', p.id), 'subtle')]));
        counts.waiting.textContent = d.pending.length || '';
        counts.approved.textContent = d.approved.length || '';
        counts.denied.textContent = d.denied.length || '';
      }
      const load = () => api.get('/api/guests').then(draw);

      root.append(el('div.grid', {}, addCard, section('Waiting for your okay', 'waiting', waiting), section('Approved', 'approved', approved), section('Turned down', 'denied', denied)));

      const offs = [api.on('event', (e) => { if (e.kind === 'log' && e.row.type === 'guests') load().catch(() => {}); }), api.on('online', () => load().catch(() => {}))];
      load().catch((err) => waiting.replaceChildren(el('p.empty', { text: err.message })));
      return () => offs.forEach((off) => off());
    },
  };
})();
