// PC / Network: the home network as Jarvis watches it. How this PC is connected (adapters, live speeds, pings,
// Tailscale), the internet speed test, every device ever seen on the network (named by you or not), which programs are
// talking to other machines, and what's listening for connections.
(() => {
  const { el, time, toast, action } = ui;
  const rate = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(1)} GB/s` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} MB/s` : v >= 1e3 ? `${Math.round(v / 1e3)} KB/s` : `${Math.round(v ?? 0)} B/s`);

  window.pages ??= {};
  window.pages['PC/Network'] = {
    mount(root) {
      let now = null, info = null, sec = null;

      // ---- how it's connected ----
      const adapters = el('div.ways');
      const pings = el('div.stat-sub');
      const tailscale = el('div.people');
      const speedLine = el('div.stat-line');
      const speedOut = el('div.stat-sub');
      const linkCard = el('section.card.wide', {}, el('h2', { text: 'How this PC is connected' }), pings, adapters);
      const speedCard = el('section.card', {}, el('h2', { text: 'Internet speed' }), speedLine, speedOut,
        el('div.btn-row', {}, action('Run a speed test', async () => { speedOut.textContent = 'Testing against Cloudflare (about half a minute)…'; speedOut.textContent = (await api.post('/api/pc/speedtest')).text; loadInfo(); }, 'primary')));
      const tsCard = el('section.card', {}, el('h2', { text: 'Tailscale' }), tailscale);

      function drawLink() {
        const live = (name, what) => now?.items.find((i) => i.key === `Network|${name}|Throughput|${what} Speed`)?.v;
        const ping = (re) => now?.items.find((i) => re.test(i.key))?.text ?? '—';
        pings.textContent = `Router ${info?.specs?.gateway ?? sec?.lan?.router ?? ''} answers in ${ping(/^Ping\|Router\|/)} · the internet in ${ping(/^Ping\|Internet\|/)}${info?.specs?.dns?.length ? ` · DNS ${info.specs.dns.join('; ')}` : ''}`;
        const nets = (info?.specs?.network ?? []).slice().sort((a, b) => (b.status === 'Up') - (a.status === 'Up'));
        adapters.replaceChildren(...nets.map((n) => {
          const up = n.status === 'Up';
          const dl = live(n.name, 'Download'), ul = live(n.name, 'Upload');
          return el('div.way', {}, el('div.way-name', {}, n.name, ' ', el(`span.tag${up ? '.voice' : ''}`, { text: up ? 'Connected' : n.status })),
            el('div.way-num.small', { text: up && dl != null ? `↓ ${rate(dl)}  ↑ ${rate(ul)}` : up ? n.speed : '—' }),
            el('div.way-sub', { text: [n.card, up ? `link ${n.speed}` : null, n.ipv4?.join(' '), `MAC ${n.mac || '—'}`].filter(Boolean).join(' · ') }));
        }));
        speedLine.textContent = info?.speed ?? 'No speed test yet.';
        const ts = sec?.security?.tailscale;
        tailscale.replaceChildren(...(ts ? [
          el('div.person', {}, el('div.person-main', {}, el('div.person-name', { text: `${ts.me.name} (this PC)` }), el('div.person-meta', { text: `${ts.me.ip} · ${ts.state}` }))),
          ...ts.peers.map((p) => el('div.person', {}, el('div.person-main', {}, el('div.person-name', {}, p.name, ' ', el(`span.tag${p.online ? '.voice' : ''}`, { text: p.online ? 'Online' : 'Offline' })),
            el('div.person-meta', { text: `${p.os} · ${p.ip}${p.online ? '' : p.last_seen && !p.last_seen.startsWith('0001') ? ` · last seen ${time(Date.parse(p.last_seen))}` : ''}` })))),
        ] : [el('p.empty', { text: 'Tailscale wasn\'t found on this PC.' })]));
      }

      // ---- devices ----
      const devBox = el('div.wfs');
      const devCount = el('span.count');
      const devLine = el('div.stat-sub');
      const devCard = el('section.card.wide', {}, el('h2', {}, 'Devices on the home network ', devCount), devLine,
        el('div.btn-row', {}, action('Look for devices now', async () => { devLine.textContent = 'Pinging every address on the network (up to a minute)…'; sec = await api.post('/api/pc/look', { sweep: true }); drawDevices(); toast('Every address was pinged.'); })), devBox);
      function drawDevices() {
        const online = new Set((sec?.security?.lan?.devices ?? []).map((d) => d.mac.toUpperCase()));
        const all = (sec?.devices ?? []).slice().sort((a, b) => (online.has(b.mac) - online.has(a.mac)) || a.ips[0].localeCompare(b.ips[0], undefined, { numeric: true }));
        devCount.textContent = all.length || '';
        const lan = sec?.security?.lan;
        devLine.textContent = lan ? `This PC is ${lan.this_pc} on ${lan.adapter}; router ${lan.router}. ${online.size} online now, ${all.length} ever seen. Looked ${time(Date.parse(sec.security.taken))}.` : 'The network hasn\'t been looked at yet.';
        devBox.replaceChildren(...all.map((d) => {
          const on = online.has(d.mac);
          const name = d.label || d.names[0] || 'No name';
          const nameIt = action(d.label ? 'Rename' : 'Name it', async () => {
            const v = await ui.ask(`What is ${d.ips[0]}${d.names[0] ? ` (${d.names[0]})` : ''}?`, d.label || '');
            if (v == null) return;
            toast((await api.post('/api/pc/name_device', { find: d.mac, name: v })).text);
            loadSec();
          }, 'small');
          return el('div.wf', {}, el('div.wf-row', {}, el('div.wf-main', {},
            el('div.wf-name', {}, name, d.label && d.names[0] ? el('span.dim', { text: `  ${d.names[0]}` }) : '', ' ', el(`span.tag${on ? '.voice' : ''}`, { text: on ? 'Online' : 'Offline' }), d.label === 'router' ? el('span.tag.window', { text: 'Router' }) : ''),
            el('div.wf-meta', { text: [d.ips.join(', '), d.mac + (d.private_mac ? ' (private address: usually a phone or tablet)' : ''), `first seen ${time(d.first_seen)}`, on ? null : `last ${time(d.last_seen)}`].filter(Boolean).join(' · ') })),
          el('div.btn-row', {}, nameIt)));
        }));
      }

      // ---- connections and listening ----
      const connBox = el('div.wfs');
      const connCount = el('span.count');
      const connCard = el('section.card', {}, el('h2', {}, 'Programs talking to other machines ', connCount), connBox);
      const portBox = el('div.wfs');
      const portCard = el('section.card', {}, el('h2', { text: 'Listening for connections' }), el('p.hint', { text: 'Open to every network still has to get past the firewall.' }), portBox);
      function drawConn() {
        const s = sec?.security;
        connCount.textContent = s ? `${s.connection_count}` : '';
        connBox.replaceChildren(...((s?.connections ?? []).map((c) => el('div.wf', {}, el('div.wf-name', {}, c.program, ' ', el('span.tag', { text: `${c.count}` })),
          el('div.wf-meta', { text: `${c.remotes.slice(0, 6).join(', ')}${c.remotes.length > 6 ? ` and ${c.remotes.length - 6} more` : ''}${c.path ? ` · ${c.path}` : ''}` })))));
        if (!s?.connections?.length) connBox.replaceChildren(el('p.empty', { text: 'Nothing yet.' }));
        const by = new Map();
        for (const l of s?.listening ?? []) {
          const k = l.open_to === 'all networks' ? 'Open to every network' : l.open_to === 'this PC only' ? 'This PC only' : 'One address only';
          if (!by.has(k)) by.set(k, new Map());
          const m = by.get(k);
          if (!m.has(l.program)) m.set(l.program, []);
          m.get(l.program).push(`${l.proto} ${l.port}`);
        }
        portBox.replaceChildren(...[...by].map(([k, m]) => el('div.rgroup', {}, el('div.rgroup-name', { text: k }),
          ...[...m].map(([prog, ports]) => el('div.rrow.static', {}, el('span', { text: prog }), el('span.rval', { text: [...new Set(ports)].join(', ') }))))));
      }

      root.append(el('div.grid', {}, linkCard, speedCard, tsCard, devCard, connCard, portCard));

      const loadNow = () => api.get('/api/pc/now').then((d) => { now = d; drawLink(); }).catch(() => {});
      const loadInfo = () => api.get('/api/pc/info').then((d) => { info = d; drawLink(); }).catch((err) => { pings.textContent = err.message; });
      const loadSec = () => api.get('/api/pc/security').then((d) => { sec = d; drawLink(); drawDevices(); drawConn(); }).catch(() => {});
      loadNow(); loadInfo(); loadSec();
      const t1 = setInterval(loadNow, 5000);
      const t2 = setInterval(() => { loadInfo(); loadSec(); }, 60_000);
      const off = api.on('online', () => { loadNow(); loadInfo(); loadSec(); });
      return () => { clearInterval(t1); clearInterval(t2); off(); };
    },
  };
})();
