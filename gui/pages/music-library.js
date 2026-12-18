// Music / Library: every song the assistant and the owner have made, kept in data/music. A banner with the totals and the two ways to
// listen (shuffle it all here, or the radio in the call), then the songs as covers or as a list: find by words, sort,
// pick a style. Each song plays here, in the call, next in the call, or goes into a playlist. The song playing (here
// or in the call) glows and its bars move.
(() => {
  const { el, toast } = ui;
  const SORTS = [['new', 'Newest'], ['played', 'Most played'], ['long', 'Longest'], ['az', 'A to Z']];
  const total = (songs) => songs.reduce((n, s) => n + (s.seconds || 0), 0);
  const hrs = (sec) => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

  // Into a playlist: the ones there and a new one. (The library's playlists live in the music service: it's loaded on
  // the card first if it isn't up.)
  function toPlaylist(s) {
    const lists = music.view().lib?.playlists ?? [];
    const name = el('input.field', { placeholder: 'A new playlist…', 'aria-label': 'New playlist name' });
    let close = null;
    const add = async (playlist, b) => {
      b.disabled = true;
      toast(`Adding "${s.title}" to "${playlist}"… (the music service loads first if it's off)`);
      try { toast(await music.callDo({ action: 'playlist_add', playlist, song: s.id })); close?.(); }
      catch (err) { toast(err.message, true); b.disabled = false; }
    };
    const body = el('div.pl-pick', {},
      ...lists.map((p) => {
        const b = el('button.pl-choice', { type: 'button' }, el('strong', { text: p.name }), el('span', { text: p.songs.includes(s.id) ? 'already in it' : `${p.songs.length} songs` }));
        b.disabled = p.songs.includes(s.id);
        b.addEventListener('click', () => add(p.name, b));
        return b;
      }),
      el('div.inline', {}, name, ui.action('Make it and add', (b) => { if (!name.value.trim()) throw new Error('Give it a name first.'); return add(name.value.trim(), b); }, 'primary')),
      el('p.hint.top-gap', { text: 'Playlists are kept by the music service: if it\'s off, it loads on the card first (a minute or so).' }));
    close = ui.view(`Add "${s.title}" to a playlist`, body);
  }

  function songActions(s, list) {
    const call = music.view().call?.inCall;
    return el('div.song-acts', {},
      el('button.btn.small.primary', { type: 'button', html: `${music.icon.play}<span>Here</span>`, title: 'Play it here in the window', onclick: (e) => { e.stopPropagation(); music.playHere(s.id, list()); } }),
      el('button.btn.small', { type: 'button', html: `${music.icon.call}<span>In the call</span>`, title: call ? 'Play it in the voice call now' : `${api.Assistant} isn't in a call`, disabled: !call,
        onclick: async (e) => { e.stopPropagation(); try { toast(await music.callDo({ action: 'play', song: s.id, now: true })); } catch (err) { toast(err.message, true); } } }),
      el('button.btn.small', { type: 'button', html: `${music.icon.list}<span>Next</span>`, title: call ? 'Play it next in the call' : `${api.Assistant} isn't in a call`, disabled: !call,
        onclick: async (e) => { e.stopPropagation(); try { toast(await music.callDo({ action: 'play', song: s.id, next: true })); } catch (err) { toast(err.message, true); } } }),
      el('button.btn.small', { type: 'button', html: `${music.icon.plus}<span>Playlist</span>`, title: 'Add it to a playlist', onclick: (e) => { e.stopPropagation(); toPlaylist(s); } }));
  }

  window.pages ??= {};
  window.pages['Music/Library'] = {
    mount(root) {
      let sort = localStorage.getItem('jarvis-lib-sort') || 'new';
      let group = '';
      let mode = localStorage.getItem('jarvis-lib-view') || 'grid';
      const page = el('div.music-page');
      root.append(page);
      const banner = el('section.lib-hero');
      const find = el('input.field.find', { type: 'search', placeholder: 'Find a song by its name or sound…', 'aria-label': 'Find a song' });
      const sorts = el('div.chips.inline', { role: 'tablist', 'aria-label': 'Sort' });
      const groups = el('div.chips.inline.genre-chips', { role: 'tablist', 'aria-label': 'Style' });
      const viewB = el('div.seg', {});
      const songsBox = el('div');
      page.append(banner, el('section.card.wide.lib-tools', {}, el('div.lib-row', {}, find, sorts, viewB), groups), songsBox);
      let firstDraw = true;

      const shown = () => {
        const lib = music.view().lib;
        if (!lib) return [];
        const q = find.value.trim().toLowerCase();
        let list = lib.songs.filter((s) => (!q || `${s.title} ${s.caption}`.toLowerCase().includes(q)) && (!group || music.groupsOf(s).includes(group)));
        if (sort === 'played') list = [...list].sort((a, b) => b.plays - a.plays || b.made - a.made);
        else if (sort === 'long') list = [...list].sort((a, b) => b.seconds - a.seconds);
        else if (sort === 'az') list = [...list].sort((a, b) => a.title.localeCompare(b.title));
        return list;
      };
      const ids = () => shown().map((s) => s.id);

      function drawBanner(v) {
        const lib = v.lib;
        if (!lib) return;
        const most = [...lib.songs].sort((a, b) => b.plays - a.plays)[0];
        const art = lib.songs.slice(0, 7).map((s, i) => el(`img.hero-art.a${i}`, { src: music.cover(s, 200), alt: '' }));
        banner.replaceChildren(
          el('div.hero-art-wrap', { 'aria-hidden': 'true' }, ...art),
          el('div.hero-text', {},
            el('div.hero-kicker', { text: 'Your music' }),
            el('h2.hero-title', { text: 'Everything we\'ve made' }),
            el('div.lib-stats', {},
              el('div.lib-stat', {}, el('div.lib-stat-num', { text: String(lib.songs.length) }), el('div.lib-stat-label', { text: 'songs' })),
              el('div.lib-stat', {}, el('div.lib-stat-num', { text: hrs(total(lib.songs)) }), el('div.lib-stat-label', { text: 'of music' })),
              el('div.lib-stat', {}, el('div.lib-stat-num', { text: String(lib.playlists.length) }), el('div.lib-stat-label', { text: 'playlists' })),
              most?.plays ? el('div.lib-stat', {}, el('div.lib-stat-num.small', { text: most.title }), el('div.lib-stat-label', { text: `played most · ${most.plays}×` })) : null),
            el('div.btn-row', {},
              el('button.btn.hero-btn', { type: 'button', html: `${music.icon.shuffle}<span>Shuffle it all here</span>`, onclick: () => { const l = shown(); if (!l.length) return; music.shuffleHere(true); music.playHere(l[Math.floor(Math.random() * l.length)].id, l.map((s) => s.id)); } }),
              el('button.btn.hero-btn.ghost', { type: 'button', html: `${music.icon.radio}<span>${v.call?.radio ? 'Radio is on in the call' : 'Radio in the call'}</span>`, disabled: !v.call?.inCall,
                title: v.call?.inCall ? 'Every song, shuffled, round and round in the voice call' : `${api.Assistant} isn't in a call`,
                onclick: async () => { try { toast(await music.callDo(v.call?.radio ? { action: 'stop' } : { action: 'radio', now: !v.call?.now })); } catch (err) { toast(err.message, true); } } }),
              v.call?.making?.length ? el('span.hero-making', { text: `Making now: ${v.call.making.map((m) => m.title).join(', ')}` }) : null)));
      }

      function drawTools() {
        sorts.replaceChildren(...SORTS.map(([k, label]) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(k === sort), text: label, onclick: () => { sort = k; localStorage.setItem('jarvis-lib-sort', k); drawTools(); drawSongs(); } })));
        const lib = music.view().lib;
        const counts = Object.fromEntries(music.groups.map((g) => [g, lib ? lib.songs.filter((s) => music.groupsOf(s).includes(g)).length : 0]));
        groups.replaceChildren(
          el('button', { type: 'button', role: 'tab', 'aria-selected': String(!group), text: 'Every style', onclick: () => { group = ''; drawTools(); drawSongs(); } }),
          ...music.groups.filter((g) => counts[g]).map((g) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(g === group), onclick: () => { group = g; drawTools(); drawSongs(); } }, g, el('span.chip-n', { text: String(counts[g]) }))));
        viewB.replaceChildren(...[['grid', 'Covers'], ['list', 'List']].map(([k, label]) => el('button', { type: 'button', 'aria-pressed': String(k === mode), text: label, onclick: () => { mode = k; localStorage.setItem('jarvis-lib-view', k); drawTools(); drawSongs(); } })));
      }

      const cards = new Map(); // song id -> its card / row, to light up the one playing
      function drawSongs() {
        const list = shown();
        cards.clear();
        if (!music.view().lib) { songsBox.replaceChildren(el('p.empty', { text: 'Loading the library…' })); return; }
        if (!list.length) { songsBox.replaceChildren(el('section.card.wide', {}, el('p.empty', { text: 'No song matches that.' }))); return; }
        if (mode === 'grid') {
          songsBox.replaceChildren(el('div.song-grid', {}, ...list.map((s, i) => {
            const t = music.tags(s);
            const c = el('article.song-card', { tabindex: 0, style: `--i:${Math.min(i, 24)}`, 'aria-label': s.title },
              el('div.song-cover', {},
                el('img', { src: music.cover(s, 320), alt: '', loading: 'lazy' }),
                el('div.eqz', { 'aria-hidden': 'true' }, el('i'), el('i'), el('i'), el('i')),
                el('button.cover-play', { type: 'button', title: 'Play it here', 'aria-label': `Play ${s.title} here`, html: music.icon.play, onclick: (e) => { e.stopPropagation(); music.playHere(s.id, ids()); } }),
                el('span.song-len', { text: music.clock(s.seconds) })),
              el('div.song-body', {},
                el('div.song-title', { text: s.title, title: s.title }),
                el('div.song-genre', { text: [t.genre, t.bpm && `${t.bpm} BPM`].filter(Boolean).join(' · '), title: s.caption }),
                el('div.song-meta', {}, el('span', { text: s.plays ? `played ${s.plays}×` : 'not played yet' }), ...s.lists.slice(0, 2).map((l) => el('span.song-list', { text: l }))),
                songActions(s, ids)));
            c.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === c) music.playHere(s.id, ids()); });
            cards.set(s.id, c);
            return c;
          })));
        } else {
          songsBox.replaceChildren(el('section.card.wide.song-table', {}, ...list.map((s, i) => {
            const t = music.tags(s);
            const r = el('div.song-row', { style: `--i:${Math.min(i, 30)}` },
              el('span.row-n', {}, el('span.row-num', { text: String(i + 1) }), el('div.eqz.small', { 'aria-hidden': 'true' }, el('i'), el('i'), el('i'))),
              el('img.row-art', { src: music.cover(s, 96), alt: '' }),
              el('div.row-main', {}, el('div.song-title', { text: s.title }), el('div.song-genre', { text: s.caption, title: s.caption })),
              el('span.row-genre', { text: t.genre }),
              el('span.row-plays', { text: s.plays ? `${s.plays}×` : '—' }),
              el('span.row-len', { text: music.clock(s.seconds) }),
              songActions(s, ids));
            r.addEventListener('dblclick', () => music.playHere(s.id, ids()));
            cards.set(s.id, r);
            return r;
          })));
        }
        light(music.view());
        if (firstDraw) { firstDraw = false; ui.countUp(banner); }
      }

      function light(v) {
        const a = v.active;
        const id = a?.song.id ?? null;
        for (const [sid, c] of cards) { c.classList.toggle('now', sid === id); c.classList.toggle('playing', sid === id && Boolean(a?.playing)); }
      }

      let libSeen = null, callSeen = '';
      const off = music.on((v) => {
        const callKey = `${v.call?.inCall}:${v.call?.radio ? 1 : 0}:${v.call?.making?.length ?? 0}`;
        if (v.lib !== libSeen) { libSeen = v.lib; drawBanner(v); drawTools(); drawSongs(); callSeen = callKey; return; }
        if (callKey !== callSeen) { callSeen = callKey; drawBanner(v); drawSongs(); return; }
        light(v);
      });
      find.addEventListener('input', drawSongs);
      if (!music.view().lib) music.load().catch((err) => songsBox.replaceChildren(el('p.empty', { text: err.message })));
      return () => off();
    },
  };
})();
