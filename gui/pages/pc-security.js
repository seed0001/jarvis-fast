// PC / Security: Jarvis's security look at this PC (every 10 minutes): what needs a look, the firewall, Defender and
// threats, remote access, updates, accounts and sign-ins, drives, what starts with Windows, and every change the assistant caught.
(() => {
  const { el, time, action } = ui;
  const on = (v, yes = 'On', no = 'Off') => el(`span.tag${v ? '.voice' : '.bad'}`, { text: v ? yes : no });
  const offGood = (v, yes = 'On', no = 'Off') => el(`span.tag${v ? '.bad' : '.voice'}`, { text: v ? yes : no });
  const row = (name, ...val) => el('div.rrow.static', {}, el('span', { text: name }), el('span.rval', {}, ...val));

  window.pages ??= {};
  window.pages['PC/Security'] = {
    mount(root) {
      let sec = null, info = null;

      const verdict = el('div.stat-line');
      const findings = el('ul.findings');
      const takenLine = el('div.stat-sub');
      const lookBtn = action('Look now', async () => { takenLine.textContent = 'Looking (up to a minute)…'; sec = await api.post('/api/pc/look', {}); draw(); }, 'primary');
      const topCard = el('section.card.wide', {}, el('h2', { text: 'Security' }), verdict, findings, takenLine, el('div.btn-row', {}, lookBtn));
      const protCard = el('section.card', {}, el('h2', { text: 'Firewall and Defender' }));
      const remoteCard = el('section.card', {}, el('h2', { text: 'Remote access and updates' }));
      const acctCard = el('section.card', {}, el('h2', { text: 'Accounts and sign-ins' }));
      const driveCard = el('section.card', {}, el('h2', { text: 'Drives' }));
      const startCard = el('section.card.wide', {}, el('h2', { text: 'What starts with Windows' }));
      const changeBox = el('div.jobs');
      const changeCard = el('section.card.wide', {}, el('h2', { text: 'Changes they caught' }), el('p.hint', { text: 'Anything new or switched off since the look before. The serious ones come to you in a DM.' }), changeBox);
      const fill = (card, ...kids) => card.replaceChildren(card.firstChild, ...kids);

      function draw() {
        const s = sec?.security;
        if (!s) { verdict.textContent = `No security look yet: the first one is taken 20 seconds after ${api.assistant} starts.`; return; }
        const d = s.defender ?? {};
        const found = [];
        if (!s.firewall?.every((p) => p.on)) found.push(`The firewall is off for ${s.firewall.filter((p) => !p.on).map((p) => p.profile).join(', ')}`);
        if (!d.antivirus) found.push('Defender antivirus is off');
        if (!d.real_time) found.push('Defender real-time protection is off');
        if ((d.signatures_age_days ?? 0) > 3) found.push(`Defender's definitions are ${d.signatures_age_days} days old`);
        if (s.threats?.length) found.push(`${s.threats.length} threat(s) on record`);
        if (s.remote?.remote_desktop) found.push('Remote Desktop is on');
        if (s.remote?.smb1) found.push('The old SMB1 file sharing is on');
        if (s.remote?.uac === false) found.push('User Account Control is off');
        if ((s.updates?.days_since ?? 0) > 45) found.push(`No Windows update for ${s.updates.days_since} days`);
        if (s.updates?.reboot_pending) found.push('A restart is waiting to finish updates');
        for (const dr of s.drives ?? []) if (dr.health !== 'Healthy') found.push(`Drive ${dr.model} reports ${dr.health}`);
        if ((s.failed_sign_ins?.last_24h ?? 0) >= 10) found.push(`${s.failed_sign_ins.last_24h} failed sign-ins in 24 hours`);
        verdict.textContent = found.length ? `${found.length} thing${found.length > 1 ? 's' : ''} need${found.length > 1 ? '' : 's'} a look` : 'Nothing needs your attention';
        verdict.className = `stat-line ${found.length ? 'warn' : 'good'}`;
        findings.replaceChildren(...found.map((f) => el('li', { text: f })));
        takenLine.textContent = `Looked ${time(Date.parse(s.taken))}${s.admin ? '' : ' as a normal user (failed sign-ins need administrator)'} · ${s.connection_count} open connections · ${s.lan?.devices?.length ?? 0} devices on the network`;

        fill(protCard,
          ...(s.firewall ?? []).map((p) => row(`Firewall · ${p.profile}`, on(p.on))),
          row('Network', s.network_profile?.join(', ') || '—'),
          row('Defender antivirus', on(d.antivirus)), row('Real-time protection', on(d.real_time)), row('Tamper protection', on(d.tamper_protection)),
          row('Network inspection', on(d.network_inspection)),
          row('Definitions', `${d.signatures ?? '—'} (${d.signatures_age_days ?? '?'} days old)`),
          row('Last quick scan', d.last_quick_scan ? time(Date.parse(d.last_quick_scan)) : 'never'),
          row('Last full scan', d.last_full_scan ? time(Date.parse(d.last_full_scan)) : 'never'),
          row('Threats found', s.threats?.length ? s.threats.map((t) => `${time(Date.parse(t.when))} ${t.threat}`).join('; ') : 'none on record'));
        const r = s.remote ?? {};
        fill(remoteCard,
          row('Remote Desktop', offGood(r.remote_desktop)), row('Remote Assistance', offGood(r.remote_assistance)), row('SSH server', offGood(r.ssh_server_running, 'Running', 'Off')),
          row('Windows Remote Management', offGood(r.winrm_running, 'Running', 'Off')), row('SMB1 file sharing', offGood(r.smb1)), row('User Account Control', on(r.uac)),
          row('Shared folders', s.shares?.length ? s.shares.map((x) => `${x.name} (${x.path})`).join(', ') : 'none'),
          row('Last update', `${s.updates?.last_installed ?? 'unknown'} (${s.updates?.days_since ?? '?'} days ago)`),
          row('Restart waiting', s.updates?.reboot_pending ? el('span.tag.bad', { text: 'Yes' }) : 'No'));
        fill(acctCard,
          row('Administrators', (s.admins ?? []).join(', ')),
          ...(s.users ?? []).map((u) => row(u.name, u.enabled ? `on${u.last_sign_in ? ` · signed in ${time(Date.parse(u.last_sign_in))}` : ''}` : 'off')),
          row('Failed sign-ins (24 h)', s.failed_sign_ins ? `${s.failed_sign_ins.last_24h}${s.failed_sign_ins.by_account?.length ? ` (${s.failed_sign_ins.by_account.join(', ')})` : ''}` : 'needs administrator'));
        fill(driveCard, ...(s.drives ?? []).map((dr) => row(`Disk ${dr.disk} · ${dr.model}`, el(`span.tag${dr.health === 'Healthy' ? '.voice' : '.bad'}`, { text: dr.health }))));
        const group = (title, items, line) => el('div.rgroup', {}, el('div.rgroup-name', { text: `${title} (${items.length})` }), ...items.map(line));
        fill(startCard, el('div.cols', {},
          group('Programs', s.startup ?? [], (x) => el('div.rrow.static', { title: x.command ?? '' }, el('span', { text: x.name }), el('span.rval.dim', { text: x.command ?? '' }))),
          group('Services (not Windows\'s own)', s.services ?? [], (x) => el('div.rrow.static', { title: x.path ?? '' }, el('span', { text: x.shown_as || x.name }), el('span.rval.dim', { text: `${x.state ?? ''}${x.runs_as ? ` · ${x.runs_as}` : ''}` }))),
          group('Scheduled tasks', s.tasks ?? [], (x) => el('div.rrow.static', { title: x.runs ?? '' }, el('span', { text: x.name.replace(/^\\/, '') }), el('span.rval.dim', { text: x.when ?? x.state ?? '' })))));
        const ch = (info?.events ?? []).filter((e) => e.kind === 'security');
        changeBox.replaceChildren(...(ch.length ? ch.map((e) => el(`div.job${e.level === 'info' ? '' : '.bad'}`, {},
          el('div.job-head', {}, el('span.job-time', { text: time(e.t) }), el('span.tag', { text: e.level === 'high' ? 'Serious' : e.level === 'warn' ? 'Worth a look' : 'Note' })), el('div.job-task', { text: e.text }))) : [el('p.empty', { text: 'No changes caught.' })]));
      }

      root.append(el('div.grid', {}, topCard, protCard, remoteCard, acctCard, driveCard, startCard, changeCard));
      const load = () => Promise.all([api.get('/api/pc/security'), api.get('/api/pc/info')]).then(([s, i]) => { sec = s; info = i; draw(); }).catch((err) => { verdict.textContent = err.message; });
      load();
      const t = setInterval(load, 60_000);
      const off = api.on('online', load);
      return () => { clearInterval(t); off(); };
    },
  };
})();
