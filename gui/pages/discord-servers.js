// Discord / Servers: the servers Jarvis is in. Each one's channels by category (who's in each voice channel; a text
// channel opens in Messages), every member with their roles, voice channel, timeout and warning (Manage opens them in
// Moderation), and the roles. A server you own they run; anywhere else they only look.
(() => {
  const { el, time, ago } = ui;
  const ICON = { text: '#', voice: '🔊', forum: '💬', thread: '↳', category: '' };

  // shared by the Discord pages: the servers, loaded at most every few seconds
  let cache = null, at = 0, loading = null;
  ui.discord = async (fresh = false) => {
    if (!fresh && cache && Date.now() - at < 8000) return cache;
    loading ??= api.get('/api/discord').then((d) => { cache = d; at = Date.now(); return d; }).finally(() => { loading = null; });
    return loading;
  };
  ui.discordGuild = (d) => d.guilds.find((g) => g.id === localStorage.getItem('jarvis-discord-guild')) ?? d.guilds[0];
  ui.guildPicker = (d, onPick) => (d.guilds.length > 1 ? el('div.chips', {}, ...d.guilds.map((g) => el('button', { type: 'button', text: g.name, 'aria-selected': String(g.id === ui.discordGuild(d).id),
    onclick: () => { localStorage.setItem('jarvis-discord-guild', g.id); onPick(); } }))) : null);

  window.pages ??= {};
  window.pages['Discord/Servers'] = {
    mount(root) {
      let d = null;
      const head = el('section.card.wide');
      const chanCard = el('section.card');
      const search = el('input.field', { type: 'search', placeholder: 'Find someone…', 'aria-label': 'Find a member', oninput: () => drawMembers() });
      const memberBox = el('div.people');
      const memberCount = el('span.count');
      const memberCard = el('section.card', {}, el('h2', {}, 'Members ', memberCount), search, memberBox);
      const roleCard = el('section.card.wide');

      function drawMembers() {
        const g = ui.discordGuild(d);
        const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
        const warned = new Map(g.warnings.map((w) => [w.userId, w]));
        const shown = g.members.filter((m) => words.every((w) => `${m.name} ${m.username} ${m.roles.join(' ')}`.toLowerCase().includes(w)));
        memberCount.textContent = g.members.length;
        memberBox.replaceChildren(...shown.map((m) => el('div.person', {},
          el('img.avatar', { src: m.avatar, alt: '' }),
          el('div.person-main', {},
            el('div.person-name', {}, m.name, m.bot ? el('span.tag', { text: 'Bot' }) : null, m.voice ? el('span.tag.voice', { text: `🔊 ${m.voice}` }) : null,
              m.timeout ? el('span.tag.bad', { text: `Timed out until ${time(m.timeout)}` }) : null, warned.has(m.id) ? el('span.tag.bad', { text: 'Warned' }) : null),
            el('div.person-meta', { text: [m.username, m.roles.join(', ') || 'no roles', m.joined ? `joined ${time(m.joined)}` : null].filter(Boolean).join(' · ') }),
            warned.has(m.id) ? el('div.person-said', { text: `Warning: ${warned.get(m.id).reason}` }) : null),
          g.home && !m.bot ? el('button.btn.small', { type: 'button', text: 'Manage', onclick: () => { localStorage.setItem('jarvis-discord-member', m.id); ui.go('Discord/Moderation'); } }) : null)));
      }
      function draw() {
        const g = ui.discordGuild(d);
        head.replaceChildren(el('div.server', {},
          g.icon ? el('img.server-icon', { src: g.icon, alt: '' }) : el('div.server-icon.blank', { text: g.name[0] }),
          el('div', {}, el('div.stat-line', {}, g.name, ' ', el(`span.tag${g.home ? '.voice' : ''}`, { text: g.home ? 'Your server' : 'Looking only' })),
            el('div.stat-sub', { text: `${g.memberCount} members · ${g.channels.filter((c) => c.type !== 'category').length} channels · ${g.roles.length} roles · made ${time(g.created)} · ${g.admin ? `${api.assistant} is an administrator here` : `${api.assistant} is not an administrator here`}` }))),
          ui.guildPicker(d, () => { draw(); }));
        const cats = g.channels.filter((c) => c.type === 'category');
        const under = (id) => g.channels.filter((c) => c.parent === id && c.type !== 'category');
        const line = (c) => {
          const b = el(`button.chan${c.readable ? '' : '.off'}`, { type: 'button', disabled: !c.readable, title: c.topic || '', onclick: () => { localStorage.setItem('jarvis-discord-channel', c.id); localStorage.setItem('jarvis-discord-guild', g.id); ui.go('Discord/Messages'); } },
            el('span.chan-icon', { text: ICON[c.type] ?? '#' }), el('span', { text: c.name }), !c.viewable ? el('span.tag', { text: 'Can\'t see it' }) : null);
          return el('div', {}, b, c.people?.length ? el('div.chan-people', { text: c.people.join(', ') }) : null);
        };
        chanCard.replaceChildren(el('h2', { text: 'Channels' }), el('p.hint', { text: 'A text channel opens in Messages.' }),
          ...under(null).map(line),
          ...cats.map((cat) => el('div.cat', {}, el('div.rgroup-name', { text: cat.name }), ...under(cat.id).map(line))));
        roleCard.replaceChildren(el('h2', {}, 'Roles ', el('span.count', { text: g.roles.length })), el('div.roles', {}, ...g.roles.map((r) => el('div.role', {},
          el('span.role-dot', { style: `background:${r.color === '#000000' ? '#c4ccd8' : r.color}` }), el('span', { text: r.name }), el('span.dim', { text: `${r.members}${r.managed ? ' · run by an app' : ''}` })))));
        drawMembers();
      }

      root.append(el('div.grid', {}, head, chanCard, memberCard, roleCard));
      const load = (fresh) => ui.discord(fresh).then((x) => { d = x; draw(); }).catch((err) => head.replaceChildren(el('p.empty', { text: err.message })));
      load(true);
      const t = setInterval(() => load(true), 20_000);
      const off = api.on('online', () => load(true));
      return () => { clearInterval(t); off(); };
    },
  };
})();
