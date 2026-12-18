// Music / Playlists: the playlists as cover mosaics, plus three made from the library itself (newest, most played,
// the long ones). Each plays here, in the call, or as the radio in the call; open one to see its songs, take songs
// out, rename or delete it, or start a new one. (Changes go to the music service, loaded on the card if it's off.)
(() => {
  const { el, toast } = ui;
  const hrs = (sec) => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

  window.pages ??= {};
  window.pages['Music/Playlists'] = {
    mount(root) {
      const page = el('div.music-page');
      root.append(page);
      let open = null; // the playlist opened: { name, ids, smart }

      const lists = (v) => {
        const lib = v.lib;
        if (!lib) return [];
        const mine = lib.playlists.map((p) => ({ name: p.name, ids: p.songs, smart: false }));
        const smart = [
          { name: 'Newest', ids: lib.songs.slice(0, 12).map((s) => s.id), smart: 'The twelve made last' },
          { name: 'Most played', ids: [...lib.songs].filter((s) => s.plays).sort((a, b) => b.plays - a.plays).slice(0, 15).map((s) => s.id), smart: 'What you play most' },
          { name: 'Long listens', ids: lib.songs.filter((s) => s.seconds >= 240).map((s) => s.id), smart: 'Four minutes and up' },
        ].filter((p) => p.ids.length);
        return [...mine, ...smart];
      };

      const playIn = async (p, how) => {
        try {
          if (how === 'here') { const l = p.ids; music.shuffleHere(false); music.playHere(l[0], l); return; }
          if (p.smart) { // not a playlist in the service: its songs, queued one by one
            for (const [i, id] of p.ids.entries()) await music.callDo({ action: 'play', song: id, now: i === 0 });
            toast(`Playing "${p.name}" in the call (${p.ids.length} songs).`);
            return;
          }
          toast(await music.callDo(how === 'radio' ? { action: 'radio', playlist: p.name, now: true } : { action: 'play', playlist: p.name, now: true }));
        } catch (err) { toast(err.message, true); }
      };

      function mosaic(p, size = 4) {
        const songs = p.ids.map((id) => music.song(id)).filter(Boolean).slice(0, size);
        return el(`div.mosaic.n${Math.min(4, songs.length)}`, {}, ...songs.map((s) => el('img', { src: music.cover(s, 200), alt: '' })));
      }

      function drawAll(v) {
        const all = lists(v);
        if (open) { const now = all.find((p) => p.name === open.name); if (now) return drawOne(now, v); open = null; }
        const inCall = v.call?.inCall;
        page.replaceChildren(
          el('section.card.wide.pl-head', {},
            el('div', {}, el('div.stat-line', { text: `${v.lib?.playlists.length ?? 0} playlists` }), el('div.stat-sub', { text: 'Yours first, then three the library makes on its own.' })),
            ui.action('New playlist', async () => {
              const name = await ui.input('Name for the new playlist');
              if (!name?.trim()) return;
              toast('Making it… (the music service loads first if it\'s off)');
              toast(await music.callDo({ action: 'playlist_create', playlist: name.trim() }));
            }, 'primary')),
          el('div.pl-grid', {}, ...all.map((p, i) => {
            const songs = p.ids.map((id) => music.song(id)).filter(Boolean);
            const playing = v.active && p.ids.includes(v.active.song.id);
            return el(`article.pl-card${p.smart ? '.smart' : ''}${playing ? '.now' : ''}`, { style: `--i:${i}` },
              el('button.pl-cover', { type: 'button', title: `Open ${p.name}`, onclick: () => { open = p; drawAll(music.view()); } }, mosaic(p),
                el('span.pl-play', { html: music.icon.play, title: 'Play it here', onclick: (e) => { e.stopPropagation(); playIn(p, 'here'); } })),
              el('div.pl-body', {},
                el('div.pl-name', {}, p.name, p.smart ? el('span.tag', { text: 'auto' }) : null),
                el('div.song-genre', { text: `${songs.length} song${songs.length === 1 ? '' : 's'} · ${hrs(songs.reduce((n, s) => n + s.seconds, 0))}${p.smart ? ` · ${p.smart}` : ''}` }),
                el('div.song-acts', {},
                  el('button.btn.small.primary', { type: 'button', html: `${music.icon.play}<span>Here</span>`, onclick: () => playIn(p, 'here') }),
                  el('button.btn.small', { type: 'button', html: `${music.icon.call}<span>In the call</span>`, disabled: !inCall, title: inCall ? '' : `${api.Assistant} isn't in a call`, onclick: () => playIn(p, 'call') }),
                  p.smart ? null : el('button.btn.small', { type: 'button', html: `${music.icon.radio}<span>Radio</span>`, disabled: !inCall, title: inCall ? 'Shuffled, round and round in the call' : `${api.Assistant} isn't in a call`, onclick: () => playIn(p, 'radio') }))));
          })));
      }

      function drawOne(p, v) {
        const songs = p.ids.map((id) => music.song(id)).filter(Boolean);
        const inCall = v.call?.inCall;
        page.replaceChildren(
          el('section.pl-hero', {},
            mosaic(p),
            el('div.hero-text', {},
              el('button.btn.subtle.back', { type: 'button', text: '← All playlists', onclick: () => { open = null; drawAll(music.view()); } }),
              el('div.hero-kicker', { text: p.smart ? 'Made by the library' : 'Playlist' }),
              el('h2.hero-title', { text: p.name }),
              el('div.hero-sub', { text: `${songs.length} songs · ${hrs(songs.reduce((n, s) => n + s.seconds, 0))}` }),
              el('div.btn-row', {},
                el('button.btn.hero-btn', { type: 'button', html: `${music.icon.play}<span>Play here</span>`, onclick: () => playIn(p, 'here') }),
                el('button.btn.hero-btn.ghost', { type: 'button', html: `${music.icon.shuffle}<span>Shuffle here</span>`, onclick: () => { music.shuffleHere(true); music.playHere(p.ids[Math.floor(Math.random() * p.ids.length)], p.ids); } }),
                el('button.btn.hero-btn.ghost', { type: 'button', html: `${music.icon.call}<span>In the call</span>`, disabled: !inCall, onclick: () => playIn(p, 'call') }),
                p.smart ? null : el('button.btn.hero-btn.ghost', { type: 'button', html: `${music.icon.radio}<span>Radio</span>`, disabled: !inCall, onclick: () => playIn(p, 'radio') }),
                p.smart ? null : ui.action('Rename', async () => {
                  const name = await ui.input('New name for the playlist', p.name);
                  if (!name?.trim() || name.trim() === p.name) return;
                  toast(await music.callDo({ action: 'playlist_rename', playlist: p.name, name: name.trim() }));
                  open = { ...p, name: name.trim() };
                  drawAll(music.view());
                }, 'hero-btn ghost'),
                p.smart ? null : ui.action('Delete', async () => {
                  if (!confirm(`Delete the playlist "${p.name}"? Its songs stay in the library.`)) return;
                  toast(await music.callDo({ action: 'playlist_delete', playlist: p.name }));
                  open = null;
                  drawAll(music.view());
                }, 'hero-btn ghost')))),
          el('section.card.wide.song-table', {}, ...(songs.length ? songs.map((s, i) => {
            const a = v.active;
            return el(`div.song-row${a?.song.id === s.id ? '.now' : ''}${a?.song.id === s.id && a.playing ? '.playing' : ''}`, { style: `--i:${i}` },
              el('span.row-n', {}, el('span.row-num', { text: String(i + 1) }), el('div.eqz.small', { 'aria-hidden': 'true' }, el('i'), el('i'), el('i'))),
              el('img.row-art', { src: music.cover(s, 96), alt: '' }),
              el('div.row-main', {}, el('div.song-title', { text: s.title }), el('div.song-genre', { text: s.caption, title: s.caption })),
              el('span.row-len', { text: music.clock(s.seconds) }),
              el('div.song-acts', {},
                el('button.btn.small.primary', { type: 'button', html: `${music.icon.play}<span>Here</span>`, onclick: () => music.playHere(s.id, p.ids) }),
                el('button.btn.small', { type: 'button', html: `${music.icon.call}<span>In the call</span>`, disabled: !inCall, onclick: async () => { try { toast(await music.callDo({ action: 'play', song: s.id, now: true })); } catch (err) { toast(err.message, true); } } }),
                p.smart ? null : ui.action('Take out', async () => { toast(await music.callDo({ action: 'playlist_remove', playlist: p.name, song: s.id })); }, 'small')));
          }) : [el('p.empty', { text: 'Nothing in it yet: add songs from the Library.' })])));
      }

      let seen = '';
      const off = music.on((v) => {
        const key = `${JSON.stringify(v.lib?.playlists ?? null)}|${v.lib?.songs.length}|${v.call?.inCall}|${v.active?.song.id}|${v.active?.playing}`;
        if (key === seen) return;
        seen = key;
        drawAll(v);
      });
      if (!music.view().lib) music.load().catch((err) => page.replaceChildren(el('p.empty', { text: err.message })));
      return () => off();
    },
  };
})();
