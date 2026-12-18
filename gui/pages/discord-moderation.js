// Discord / Moderation: your server, run from here as your own orders (the same moderate tool Jarvis uses, logged the
// same way). Act on a member (warn, timeout, kick, ban, nickname, roles, voice), act on a channel (clear, lock, slowmode,
// rename, delete, a new one), look things up (bans, the audit log, invites, events, AutoMod, webhooks, emojis), and
// see the active warnings and everything done.
(() => {
  const { el, time, toast, action } = ui;
  // what each action asks for: reason, minutes, role, name, to (a voice channel)
  const MEMBER = [
    ['warn', 'Warn (their one warning, by DM)', ['reason']],
    ['timeout', 'Time out', ['minutes', 'reason']],
    ['untimeout', 'End their timeout', ['reason']],
    ['kick', 'Kick', ['reason'], true],
    ['ban', 'Ban', ['minutes', 'reason'], true],
    ['nickname', 'Change their nickname', ['name']],
    ['add_role', 'Give a role', ['role', 'reason']],
    ['remove_role', 'Take a role away', ['role', 'reason']],
    ['voice_move', 'Move to a voice channel', ['to']],
    ['voice_disconnect', 'Disconnect from voice', ['reason']],
    ['voice_mute', 'Server-mute', ['reason']], ['voice_unmute', 'Unmute', []],
    ['voice_deafen', 'Server-deafen', ['reason']], ['voice_undeafen', 'Undeafen', []],
  ];
  const CHANNEL = [
    ['clear', 'Clear messages', ['count', 'all', 'reason'], true],
    ['lock', 'Lock (only roles let in can post)', ['reason']],
    ['unlock', 'Unlock', ['reason']],
    ['slowmode', 'Slow mode', ['minutes']],
    ['edit_channel', 'Rename or change its topic', ['name', 'topic']],
    ['delete_channel', 'Delete the channel', ['reason'], true],
  ];
  const LOOKS = [['bans', 'Bans'], ['audit_log', 'Audit log'], ['list_invites', 'Invites'], ['list_events', 'Events'], ['list_automod', 'AutoMod rules'], ['list_webhooks', 'Webhooks'], ['list_emojis', 'Emojis'], ['server_info', 'Server info']];

  window.pages ??= {};
  window.pages['Discord/Moderation'] = {
    mount(root) {
      let d = null;
      const head = el('section.card.wide');

      // ---- a member ----
      const who = el('select.field', { 'aria-label': 'Member' });
      const mAct = el('select.field', { 'aria-label': 'Action', onchange: () => shapeMember() }, ...MEMBER.map(([v, t]) => el('option', { value: v, text: t })));
      const f = {
        reason: el('input.field', { type: 'text', placeholder: 'Why (goes in the log and Discord\'s audit log)', 'aria-label': 'Reason' }),
        minutes: el('input.field.small', { type: 'number', min: 0, value: 10, 'aria-label': 'Minutes' }),
        role: el('select.field', { 'aria-label': 'Role' }),
        name: el('input.field', { type: 'text', placeholder: 'New nickname (empty clears it)', 'aria-label': 'Nickname' }),
        to: el('select.field', { 'aria-label': 'Voice channel' }),
      };
      const minutesLabel = el('span');
      const mRows = { reason: f.reason, minutes: el('label.labeled', {}, minutesLabel, f.minutes), role: el('label.labeled', {}, 'Role ', f.role), name: f.name, to: el('label.labeled', {}, 'To ', f.to) };
      const mFields = el('div.form-grid', {}, ...Object.values(mRows));
      function shapeMember() {
        const [, , needs] = MEMBER.find(([v]) => v === mAct.value);
        for (const [k, n] of Object.entries(mRows)) n.hidden = !needs.includes(k);
        minutesLabel.textContent = mAct.value === 'ban' ? 'Delete their messages from the last (minutes) ' : 'For (minutes) ';
        if (mAct.value === 'ban') f.minutes.value = 0;
      }
      const mOut = el('div.stat-sub');
      const memberCard = el('section.card', {}, el('h2', { text: 'A member' }), el('div.form-grid', {}, el('label.labeled', {}, 'Who ', who), el('label.labeled', {}, 'Do ', mAct)), mFields,
        el('div.btn-row', {}, action('Do it', async () => {
          const [act, label, needs, serious] = MEMBER.find(([v]) => v === mAct.value);
          const m = ui.discordGuild(d).members.find((x) => x.id === who.value);
          if (!m) throw new Error('Pick who first.');
          if (serious && !confirm(`${label}: ${m.name}?`)) return;
          const args = { action: act, user: m.id };
          for (const k of needs) args[k] = k === 'minutes' ? Number(f.minutes.value) : f[k].value;
          const r = await run(args);
          mOut.textContent = r; toast(r.split('\n')[0]); f.reason.value = '';
        }, 'primary')), mOut);

      // ---- a channel ----
      const chan = el('select.field', { 'aria-label': 'Channel' });
      const cAct = el('select.field', { 'aria-label': 'Action', onchange: () => shapeChannel() }, ...CHANNEL.map(([v, t]) => el('option', { value: v, text: t })));
      const c = {
        count: el('input.field.small', { type: 'number', min: 1, value: 20, 'aria-label': 'How many' }),
        all: el('input', { type: 'checkbox', 'aria-label': 'Every message' }),
        reason: el('input.field', { type: 'text', placeholder: 'Why', 'aria-label': 'Reason' }),
        minutes: el('input.field.small', { type: 'number', min: 0, value: 1, 'aria-label': 'Minutes between posts' }),
        name: el('input.field', { type: 'text', placeholder: 'New name (empty keeps it)', 'aria-label': 'New name' }),
        topic: el('input.field', { type: 'text', placeholder: 'New topic (empty keeps it)', 'aria-label': 'Topic' }),
      };
      const cRows = { count: el('label.labeled', {}, 'The newest ', c.count), all: el('label.labeled', {}, c.all, ' every message, however old (pinned ones are kept)'), reason: c.reason, minutes: el('label.labeled', {}, 'Minutes between posts (0 ends it) ', c.minutes), name: c.name, topic: c.topic };
      const cFields = el('div.form-grid', {}, ...Object.values(cRows));
      function shapeChannel() { const [, , needs] = CHANNEL.find(([v]) => v === cAct.value); for (const [k, n] of Object.entries(cRows)) n.hidden = !needs.includes(k); }
      const cOut = el('div.stat-sub');
      const newName = el('input.field', { type: 'text', placeholder: 'Name of a new channel', 'aria-label': 'New channel name' });
      const newType = el('select.field', { 'aria-label': 'Kind' }, ...['text', 'voice', 'forum', 'announcement', 'category'].map((t) => el('option', { value: t, text: t })));
      const newCat = el('select.field', { 'aria-label': 'Category' });
      const channelCard = el('section.card', {}, el('h2', { text: 'A channel' }), el('div.form-grid', {}, el('label.labeled', {}, 'Which ', chan), el('label.labeled', {}, 'Do ', cAct)), cFields,
        el('div.btn-row', {}, action('Do it', async () => {
          const [act, label, needs, serious] = CHANNEL.find(([v]) => v === cAct.value);
          const ch = ui.discordGuild(d).channels.find((x) => x.id === chan.value);
          if (!ch) throw new Error('Pick the channel first.');
          if (serious && !confirm(`${label}: #${ch.name}${act === 'clear' ? (c.all.checked ? ' (every message)' : ` (the newest ${c.count.value})`) : ''}? This can't be undone.`)) return;
          const args = { action: act, channel: ch.id };
          for (const k of needs) { if (k === 'all') { if (c.all.checked) args.all = true; } else if (k === 'count') { if (!c.all.checked) args.count = Number(c.count.value); } else if (k === 'minutes') args.minutes = Number(c.minutes.value); else if (c[k].value.trim()) args[k] = c[k].value.trim(); }
          const r = await run(args); cOut.textContent = r; toast(r.split('\n')[0]);
        }, 'primary')), cOut,
        el('h3.sub', { text: 'A new channel' }), el('div.form-grid', {}, newName, el('label.labeled', {}, 'Kind ', newType), el('label.labeled', {}, 'In ', newCat)),
        el('div.btn-row', {}, action('Make it', async () => {
          if (!newName.value.trim()) throw new Error('Name it first.');
          const r = await run({ action: 'create_channel', name: newName.value.trim(), type: newType.value, ...(newCat.value && newType.value !== 'category' && { category: newCat.value }) });
          toast(r.split('\n')[0]); newName.value = '';
        })));

      // ---- looking ----
      const lookOut = el('pre.out', { hidden: true });
      const lookCard = el('section.card.wide', {}, el('h2', { text: 'Look up' }), el('div.btn-row', {}, ...LOOKS.map(([a, t]) => action(t, async () => { lookOut.hidden = false; lookOut.textContent = 'Looking…'; lookOut.textContent = await run({ action: a }, true); }))), lookOut);

      // ---- warnings and the log ----
      const warnBox = el('div.wfs');
      const warnCard = el('section.card', {}, el('h2', { text: 'Active warnings' }), el('p.hint', { text: 'A warning lasts 30 days. Someone warned who keeps it up can be kicked.' }), warnBox);
      const logBox = el('div.jobs');
      const logCard = el('section.card', {}, el('h2', { text: 'Everything done' }), logBox);

      async function run(args, quiet = false) {
        const g = ui.discordGuild(d);
        const r = await api.post('/api/discord/do', { guild: g.id, ...args });
        if (!quiet) load(true);
        return r.text;
      }

      function draw() {
        const g = ui.discordGuild(d);
        head.replaceChildren(el('div.server', {}, g.icon ? el('img.server-icon', { src: g.icon, alt: '' }) : el('div.server-icon.blank', { text: g.name[0] }),
          el('div', {}, el('div.stat-line', {}, g.name, ' ', el(`span.tag${g.home ? '.voice' : ''}`, { text: g.home ? 'Your server' : 'Looking only' })),
            el('div.stat-sub', { text: g.home ? 'What you do here is done at once, as your own order, and logged.' : `Not your server: ${api.assistant} only looks here.` }))), ui.guildPicker(d, () => draw()));
        memberCard.hidden = channelCard.hidden = !g.home;
        const keepWho = who.value || localStorage.getItem('jarvis-discord-member');
        localStorage.removeItem('jarvis-discord-member');
        who.replaceChildren(el('option', { value: '', text: 'Pick someone…' }), ...g.members.filter((m) => !m.bot).map((m) => el('option', { value: m.id, text: `${m.name} (${m.username})` })));
        if (g.members.some((m) => m.id === keepWho)) who.value = keepWho;
        const keepRole = f.role.value;
        f.role.replaceChildren(...g.roles.filter((r) => !r.managed).map((r) => el('option', { value: r.name, text: r.name })));
        if (keepRole) f.role.value = keepRole;
        const voices = g.channels.filter((x) => x.type === 'voice');
        const keepTo = f.to.value;
        f.to.replaceChildren(...voices.map((x) => el('option', { value: x.id, text: x.name })));
        if (keepTo) f.to.value = keepTo;
        const keepChan = chan.value;
        chan.replaceChildren(el('option', { value: '', text: 'Pick a channel…' }), ...g.channels.filter((x) => x.type !== 'category').map((x) => el('option', { value: x.id, text: `${x.type === 'voice' ? '🔊 ' : '#'}${x.name}` })));
        if (keepChan) chan.value = keepChan;
        const keepCat = newCat.value;
        newCat.replaceChildren(el('option', { value: '', text: 'No category' }), ...g.channels.filter((x) => x.type === 'category').map((x) => el('option', { value: x.id, text: x.name })));
        newCat.value = keepCat;
        const names = new Map(g.members.map((m) => [m.id, m.name]));
        warnBox.replaceChildren(...(g.warnings.length ? g.warnings.map((w) => el('div.wf', {}, el('div.wf-name', { text: names.get(w.userId) ?? w.name }),
          el('div.wf-meta', { text: `${time(w.ts)} by ${w.by} · ${w.reason}${w.delivery === 'none' ? ' · they couldn\'t be reached' : w.delivery === 'channel' ? ' · told in the channel' : ' · by DM'}` }))) : [el('p.empty', { text: 'No active warnings.' })]));
        const mine = d.log.filter((r) => !r.guild || r.guild === g.name);
        logBox.replaceChildren(...(mine.length ? mine.slice(0, 60).map((r) => el('div.job', {},
          el('div.job-head', {}, el('span.job-time', { text: time(Date.parse(r.ts)) }), el('span.tag', { text: r.action }), el('span.dim', { text: `by ${r.by}` })),
          el('div.job-task', { text: [r.target, r.channel ? `#${r.channel}` : null, r.reason && r.reason !== 'no reason given' ? r.reason : null].filter(Boolean).join(' · ') || r.message || '' }))) : [el('p.empty', { text: 'Nothing done yet.' })]));
      }

      root.append(el('div.grid', {}, head, memberCard, channelCard, warnCard, logCard, lookCard));
      shapeMember(); shapeChannel();
      const load = (fresh) => ui.discord(fresh).then((x) => { d = x; draw(); }).catch((err) => head.replaceChildren(el('p.empty', { text: err.message })));
      load(true);
      const t = setInterval(() => load(true), 30_000);
      const off = api.on('online', () => load(true));
      return () => { clearInterval(t); off(); };
    },
  };
})();
