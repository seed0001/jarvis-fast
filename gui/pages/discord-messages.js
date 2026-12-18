// Discord / Messages: any channel Jarvis can see, read as it is in Discord (newest at the bottom, earlier ones on
// request, new ones as they come), and a line posted there as Jarvis. Pin, unpin or delete a message in your server.
(() => {
  const { el, time, toast, action, rich } = ui;

  window.pages ??= {};
  window.pages['Discord/Messages'] = {
    fill: true,
    mount(root) {
      let d = null, chanId = localStorage.getItem('jarvis-discord-channel'), msgs = [], more = false, polling = false;
      const side = el('div.chanlist');
      const title = el('div.msg-title');
      const scroll = el('div.thread-scroll');
      const thread = el('div.thread.dthread');
      const earlier = el('button.btn.earlier', { type: 'button', text: 'Show earlier', hidden: true, onclick: () => older() });
      scroll.append(earlier, thread);
      const input = el('textarea.composer-input', { rows: 2, placeholder: `Post here as ${api.assistant}…`, 'aria-label': 'Message' });
      const sendBtn = action('Post', () => post(), 'primary');
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendBtn.click(); } });
      const composer = el('div.composer', {}, el('div.composer-row', {}, input, el('div.composer-btns', {}, sendBtn)));
      root.append(el('div.dm-layout', {}, side, el('div.dm-main', {}, title, scroll, composer)));

      const guild = () => ui.discordGuild(d);
      function drawSide() {
        const g = guild();
        const readable = g.channels.filter((c) => c.readable);
        const cats = g.channels.filter((c) => c.type === 'category');
        const btn = (c) => el(`button.chan${c.id === chanId ? '.on' : ''}`, { type: 'button', onclick: () => pick(c.id) }, el('span.chan-icon', { text: c.type === 'voice' ? '🔊' : c.type === 'thread' ? '↳' : '#' }), el('span', { text: c.name }));
        side.replaceChildren(ui.guildPicker(d, () => { chanId = null; drawSide(); }) ?? el('div.rgroup-name', { text: g.name }),
          ...readable.filter((c) => !c.parent || !cats.some((k) => k.id === c.parent)).map(btn),
          ...cats.map((k) => { const kids = readable.filter((c) => c.parent === k.id); return kids.length ? el('div.cat', {}, el('div.rgroup-name', { text: k.name }), ...kids.map(btn)) : null; }));
        if (!chanId || !readable.some((c) => c.id === chanId)) { const first = readable.find((c) => c.type === 'text'); if (first) pick(first.id); }
      }
      function bubble(m) {
        const canAct = guild()?.home;
        return el(`div.dmsg${m.me ? '.mine' : ''}`, {},
          el('img.avatar', { src: m.avatar, alt: '' }),
          el('div.dmsg-main', {},
            el('div.msg-head', {}, el('span.msg-who', { text: m.who }), m.bot ? el('span.tag', { text: m.me ? api.Assistant : 'Bot' }) : null, m.pinned ? el('span.tag.window', { text: 'Pinned' }) : null, el('span.msg-time', { text: time(m.time) + (m.edited ? ' (edited)' : '') }),
              canAct ? el('span.dmsg-acts', {},
                el('button.link', { type: 'button', text: m.pinned ? 'Unpin' : 'Pin', onclick: () => act(m.pinned ? 'unpin' : 'pin', m) }),
                el('button.link.bad', { type: 'button', text: 'Delete', onclick: () => { if (confirm(`Delete this message from ${m.who}?`)) act('delete_message', m); } })) : null),
            m.text ? el('div.msg-body', { html: rich(m.text) }) : null,
            ...m.files.map((f) => (f.image ? el('img.dimg', { src: f.url, alt: f.name }) : el('div.dim', { text: `📎 ${f.name}` }))),
            ...m.embeds.map((e) => el('div.dembed', { text: e }))));
      }
      function drawThread(stick) {
        const atBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 60;
        thread.replaceChildren(...(msgs.length ? msgs.map(bubble) : [el('p.center-note', { text: 'No messages here yet.' })]));
        earlier.hidden = !more;
        if (stick || atBottom) scroll.scrollTop = scroll.scrollHeight;
      }
      async function pick(id) {
        chanId = id; localStorage.setItem('jarvis-discord-channel', id);
        msgs = []; drawSide();
        const c = guild().channels.find((x) => x.id === id);
        title.replaceChildren(el('strong', { text: `#${c?.name ?? ''}` }), c?.topic ? el('span.dim', { text: `  ${c.topic}` }) : null);
        input.placeholder = `Post in #${c?.name ?? ''} as ${api.assistant}…`;
        composer.hidden = !guild().home;
        thread.replaceChildren(el('p.center-note', { text: 'Loading…' }));
        await fetchNew(true);
      }
      async function fetchNew(first = false) {
        if (!chanId || polling) return;
        polling = true;
        try {
          const r = await api.get(`/api/discord/messages?channel=${encodeURIComponent(chanId)}`);
          if (r.channel.id !== chanId) return;
          if (first) { msgs = r.messages; more = r.more; drawThread(true); return; }
          const known = new Map(msgs.map((m) => [m.id, m]));
          const changed = r.messages.some((m) => !known.has(m.id) || known.get(m.id).edited !== m.edited || known.get(m.id).pinned !== m.pinned) || msgs.slice(-r.messages.length).some((m) => !r.messages.find((x) => x.id === m.id));
          if (!changed) return;
          const oldest = r.messages[0]?.time ?? Infinity;
          msgs = [...msgs.filter((m) => m.time < oldest), ...r.messages];
          drawThread(false);
        } catch (err) { if (first) thread.replaceChildren(el('p.center-note', { text: err.message })); }
        finally { polling = false; }
      }
      async function older() {
        if (!msgs.length) return;
        const h = scroll.scrollHeight;
        const r = await api.get(`/api/discord/messages?channel=${encodeURIComponent(chanId)}&before=${msgs[0].id}`);
        msgs = [...r.messages, ...msgs]; more = r.more;
        drawThread(false);
        scroll.scrollTop = scroll.scrollHeight - h;
      }
      async function post() {
        const text = input.value.trim();
        if (!text) return;
        await api.post('/api/discord/do', { guild: guild().id, action: 'post', channel: chanId, text });
        input.value = '';
        await fetchNew();
        scroll.scrollTop = scroll.scrollHeight;
      }
      async function act(a, m) {
        try { const r = await api.post('/api/discord/do', { guild: guild().id, action: a, channel: chanId, message_id: m.id }); toast(r.text.split('\n')[0]); }
        catch (err) { toast(err.message, true); }
        await fetchNew(true);
      }

      ui.discord().then((x) => { d = x; drawSide(); if (chanId && !title.textContent) pick(chanId); }).catch((err) => side.replaceChildren(el('p.empty', { text: err.message })));
      const t = setInterval(() => fetchNew(), 4000);
      const off = api.on('online', () => ui.discord(true).then((x) => { d = x; drawSide(); }).catch(() => {}));
      return () => { clearInterval(t); off(); };
    },
  };
})();
