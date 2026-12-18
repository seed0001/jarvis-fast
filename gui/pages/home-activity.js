// Home / Activity: everything Jarvis does, one readable line each, newest at the top, live as it happens: replies and
// their claim checks, tool calls, screen jobs and looks, projects, the PC's monitor, Discord and the call, the
// thinking, the plans and reply slots, errors, starts and stops. Filter by kind, find by words, pause the live lines,
// and go back as far as the last two days (home.js keeps those).
(() => {
  const { el, time, toast } = ui;
  const KINDS = [['', 'Everything'], ['talk', 'Talk'], ['tools', 'Tools'], ['screen', 'Screen'], ['projects', 'Projects'], ['pc', 'PC'], ['discord', 'Discord and voice'], ['mind', 'Mind'], ['models', 'Models']];

  window.pages ??= {};
  window.pages['Home/Activity'] = {
    mount(root) {
      // The last kind is the assistant itself, under their own name (known by the time the page is drawn).
      const CATS = [...KINDS, ['system', `${api.Assistant} (system)`]];
      const CAT_NAME = Object.fromEntries(CATS);
      let cat = localStorage.getItem('jarvis-activity-cat') || '';
      let items = [];
      let more = false;
      let paused = false;
      let held = [];      // lines that came in while paused
      let onlyBad = false;

      const chips = el('div.chips.inline', { role: 'tablist', 'aria-label': 'Show' });
      const find = el('input.field.find', { type: 'search', placeholder: 'Find in the lines…', 'aria-label': 'Find in the activity' });
      const badBox = el('input', { type: 'checkbox' });
      const pauseBtn = el('button.btn.small', { type: 'button', text: 'Pause' });
      const heldNote = el('span.hint', {});
      const list = el('div.feed', { 'aria-live': 'polite' });
      const earlier = el('button.btn.subtle', { type: 'button', text: 'Show earlier', hidden: true });
      root.append(el('section.card.wide', {},
        el('div.feed-tools', {}, chips, find, el('label.labeled', {}, badBox, 'Only problems'), pauseBtn, heldNote),
        list, earlier));

      const shows = (i) => (!onlyBad || i.level !== 'info') && (!find.value.trim() || `${i.title} ${i.text} ${i.extra ?? ''}`.toLowerCase().includes(find.value.trim().toLowerCase()));
      const lineEl = (i) => el(`div.feed-line.${i.level}`, {},
        el('span.feed-time', { text: time(i.t) }),
        el(`span.feed-cat.${i.cat}`, { text: CAT_NAME[i.cat] ?? i.cat }),
        el('div.feed-body', {}, el('div.feed-title', {}, i.title, i.extra ? el('span.feed-extra', { text: i.extra }) : null), i.text ? el('div.feed-text', { text: i.text }) : null));

      function drawChips() {
        chips.replaceChildren(...CATS.map(([k, label]) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(k === cat), text: label,
          onclick: () => { cat = k; localStorage.setItem('jarvis-activity-cat', k); drawChips(); load(); } })));
      }
      function drawAll() {
        const shown = items.filter(shows);
        list.replaceChildren(...(shown.length ? shown.map(lineEl) : [el('p.empty', { text: 'Nothing here.' })]));
        earlier.hidden = !more;
      }
      async function load() {
        const r = await api.get(`/api/activity?limit=200${cat ? `&cat=${cat}` : ''}`);
        items = r.items; more = r.more; held = []; heldNote.textContent = '';
        drawAll();
      }
      earlier.addEventListener('click', async () => {
        earlier.disabled = true;
        try {
          const r = await api.get(`/api/activity?limit=200&before=${items.at(-1)?.t ?? Date.now()}${cat ? `&cat=${cat}` : ''}`);
          items = [...items, ...r.items]; more = r.more; drawAll();
        } catch (err) { toast(err.message, true); } finally { earlier.disabled = false; }
      });
      find.addEventListener('input', drawAll);
      badBox.addEventListener('change', () => { onlyBad = badBox.checked; drawAll(); });
      pauseBtn.addEventListener('click', () => {
        paused = !paused;
        pauseBtn.textContent = paused ? 'Carry on' : 'Pause';
        if (!paused && held.length) { items = [...held.reverse(), ...items]; held = []; heldNote.textContent = ''; drawAll(); }
      });

      function onEvent(e) {
        if (e.kind !== 'activity' || !e.item) return;
        const i = e.item;
        if (cat && i.cat !== cat) return;
        if (paused) { held.push(i); heldNote.textContent = `${held.length} new while paused`; return; }
        items.unshift(i);
        if (items.length > 1000) items.length = 1000;
        if (shows(i)) { list.querySelector('p.empty')?.remove(); const n = lineEl(i); n.classList.add('fresh'); list.prepend(n); }
      }
      const offs = [api.on('event', onEvent), api.on('online', () => load().catch(() => {}))];
      drawChips();
      load().catch((err) => list.replaceChildren(el('p.empty', { text: err.message })));
      return () => offs.forEach((off) => off());
    },
  };
})();
