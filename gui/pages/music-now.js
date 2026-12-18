// Music / Now playing: the song on (here, or in the call) big: its cover turning like a record and pulsing to the low
// end, a wide field of bars moving to the sound (the real spectrum when it plays here, its sound shape when it plays in
// the call), a ring of light around the cover, the line and the time, the controls, and what's coming up: the call's
// queue (shuffle it, clear it, radio on or off) or the list playing here (shuffle, repeat, jump to any song).
// Nothing on: a handful of songs to start with.
(() => {
  const { el, toast } = ui;

  // The ring: bars standing out round a circle, the song's colours, moving to the sound.
  function drawRing(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return false;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const a = music.view().active;
    if (!a) return false;
    const col = music.colors(a.song);
    const n = 96, lv = music.levels(48), cx = w / 2, cy = h / 2, r0 = Math.min(w, h) * 0.36, len = Math.min(w, h) * 0.13;
    const t = performance.now() / 9000;
    let moving = false;
    g.lineCap = 'round';
    g.lineWidth = Math.max(2, (Math.PI * 2 * r0) / n * 0.42);
    for (let i = 0; i < n; i++) {
      const k = i < n / 2 ? i : n - 1 - i; // mirrored: lows at the top and bottom meet
      const v = lv[Math.floor((k / (n / 2)) * 48)] ?? 0;
      if (v > 0.004) moving = true;
      const ang = (i / n) * Math.PI * 2 - Math.PI / 2 + t;
      const r1 = r0 + 4, r2 = r1 + 3 + v * len;
      g.strokeStyle = `hsl(${col.hues[i % 3 === 0 ? 2 : i % 2 ? 0 : 1]} 80% ${58 + v * 14}% / ${0.35 + v * 0.65})`;
      g.beginPath(); g.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1); g.lineTo(cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2); g.stroke();
    }
    return moving;
  }

  window.pages ??= {};
  window.pages['Music/Now playing'] = {
    mount(root) {
      const page = el('div.music-page.now-page');
      root.append(page);
      const bg = el('div.now-bg', { 'aria-hidden': 'true' });
      const ring = el('canvas.now-ring', { 'aria-hidden': 'true' });
      const art = el('img.now-art', { alt: '' });
      const disc = el('div.now-disc', {}, art, el('div.now-hole'));
      const stage = el('div.now-stage', {}, ring, disc);
      const kicker = el('div.hero-kicker');
      const title = el('h2.now-title');
      const caption = el('div.now-caption');
      const chips = el('div.now-chips');
      const tNow = el('span.pb-time'), tAll = el('span.pb-time');
      const seek = el('input.pb-seek.big', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Where in the song' });
      const prevB = music.iconBtn('prev', 'Back', 'mid'), playB = music.iconBtn('play', 'Play', 'huge'), nextB = music.iconBtn('next', 'Next', 'mid');
      const shufB = music.iconBtn('shuffle', 'Shuffle', 'mid toggle'), repB = music.iconBtn('repeat', 'Repeat', 'mid toggle');
      const vol = el('input.pb-vol.wide', { type: 'range', min: 0, max: 100, 'aria-label': 'Volume' });
      const volLabel = el('span.vol-label');
      const field = el('canvas.now-field', { 'aria-hidden': 'true' });
      const queue = el('section.card.queue-card');
      const info = el('div.now-info', {}, kicker, title, caption, chips,
        el('div.pb-line.big', {}, tNow, seek, tAll),
        el('div.now-ctrls', {}, shufB, prevB, playB, nextB, repB),
        el('div.now-vol', {}, el('span.ibtn.mid.static', { html: music.icon.vol, 'aria-hidden': 'true' }), vol, volLabel));
      const hero = el('section.now-hero', {}, bg, stage, info);
      const empty = el('section.card.wide.now-empty');
      page.append(hero, el('section.card.wide.field-card', {}, field), queue, empty);

      let seeking = false, key = '', volTimer = null;
      playB.addEventListener('click', () => music.toggle()?.catch?.((e) => toast(e.message, true)));
      nextB.addEventListener('click', () => music.next()?.catch?.((e) => toast(e.message, true)));
      prevB.addEventListener('click', () => music.prev());
      shufB.addEventListener('click', async () => {
        const v = music.view();
        if (v.active?.where === 'call') { try { toast(await music.callDo({ action: 'shuffle' })); } catch (err) { toast(err.message, true); } }
        else music.shuffleHere(!v.local.shuffle);
      });
      repB.addEventListener('click', () => { const r = music.view().local.repeat; music.repeatHere(!r ? 'all' : r === 'all' ? 'one' : false); });
      seek.addEventListener('input', () => { seeking = true; const a = music.view().active; if (a) tNow.textContent = music.clock((seek.value / 1000) * a.dur); });
      seek.addEventListener('change', () => { const a = music.view().active; if (a) music.seek((seek.value / 1000) * a.dur); seeking = false; });
      vol.addEventListener('input', () => {
        const a = music.view().active;
        vol.style.setProperty('--fill', `${(vol.value / vol.max) * 100}%`);
        if (a?.where === 'call') { volLabel.textContent = `${vol.value}% in the call`; clearTimeout(volTimer); volTimer = setTimeout(() => music.callDo({ action: 'volume', volume: Number(vol.value) }).catch((e) => toast(e.message, true)), 250); }
        else music.setVolume(vol.value / 100);
      });

      function drawEmpty(v) {
        const songs = v.lib?.songs ?? [];
        const picks = [...songs].sort(() => Math.random() - 0.5).slice(0, 6);
        empty.replaceChildren(
          el('div.now-empty-head', {}, el('span.now-empty-icon', { html: music.icon.note }), el('div', {}, el('div.stat-line', { text: 'Nothing playing right now' }), el('div.stat-sub', { text: `Start one of these, or anything from the Library. Songs ${api.assistant} plays in the call show here too.` }))),
          el('div.pick-grid', {}, ...picks.map((s) => el('button.pick-song', { type: 'button', onclick: () => music.playHere(s.id, songs.map((x) => x.id)) },
            el('img', { src: music.cover(s, 200), alt: '' }), el('span.pick-play', { html: music.icon.play }), el('span.pick-name', { text: s.title })))),
          el('div.btn-row.top-gap', {}, el('button.btn', { type: 'button', text: 'Open the Library', onclick: () => ui.go('Music/Library') })));
      }

      function drawQueue(v) {
        const a = v.active;
        if (a?.where === 'call') {
          const c = v.call;
          queue.replaceChildren(
            el('div.queue-head', {}, el('h2', {}, 'Up next in the call ', el('span.count', { text: String(c.next.length + c.more) })),
              el('div.btn-row', {},
                ui.action(c.radio ? 'Radio off' : 'Radio on', async () => toast(await music.callDo(c.radio ? { action: 'stop' } : { action: 'radio' })), 'small'),
                c.next.length ? ui.action('Clear', async () => toast(await music.callDo({ action: 'clear_queue' })), 'small') : null,
                ui.action('Stop the music', async () => toast(await music.callDo({ action: 'stop' })), 'small danger'))),
            c.radio ? el('p.hint', { text: `The radio is on: ${c.radio.playlist ? `"${c.radio.playlist}"` : 'the whole library'}, shuffled, round and round.` }) : null,
            el('div.queue', {}, ...(c.next.length ? c.next.map((q, i) => { const s = music.song(q.id) ?? { id: q.id, title: q.title, caption: '' };
              return el('div.q-row', { style: `--i:${i}` }, el('span.row-num', { text: String(i + 1) }), el('img.row-art', { src: music.cover(s, 96), alt: '' }), el('div.row-main', {}, el('div.song-title', { text: s.title }), el('div.song-genre', { text: music.tags(s).genre })), el('span.row-len', { text: s.seconds ? music.clock(s.seconds) : '' })); })
              : [el('p.empty', { text: c.radio ? 'The radio picks the next one when this ends.' : 'Nothing after this one.' })])));
        } else if (a) {
          const l = v.local;
          queue.replaceChildren(
            el('div.queue-head', {}, el('h2', {}, 'Playing here ', el('span.count', { text: `${l.i + 1} of ${l.list.length}` }))),
            el('div.queue', {}, ...l.list.map((id, i) => { const s = music.song(id); if (!s) return null;
              const b = el(`button.q-row.pickable${i === l.i ? '.now' : ''}${i === l.i && a.playing ? '.playing' : ''}`, { type: 'button', style: `--i:${Math.min(i, 30)}`, onclick: () => music.jumpHere(i) },
                el('span.row-n', {}, el('span.row-num', { text: String(i + 1) }), el('div.eqz.small', { 'aria-hidden': 'true' }, el('i'), el('i'), el('i'))),
                el('img.row-art', { src: music.cover(s, 96), alt: '' }), el('div.row-main', {}, el('div.song-title', { text: s.title }), el('div.song-genre', { text: music.tags(s).genre })), el('span.row-len', { text: music.clock(s.seconds) }));
              return b; })));
        }
      }

      function draw(v) {
        const a = v.active;
        hero.hidden = !a; field.parentElement.hidden = !a; queue.hidden = !a; empty.hidden = Boolean(a);
        if (!a) { if (key !== 'empty') { key = 'empty'; drawEmpty(v); } return; }
        const k = `${a.where}:${a.song.id}`;
        if (k !== key) {
          key = k;
          art.src = music.cover(a.song, 640);
          const col = music.colors(a.song);
          for (const [n, c] of [['--song-a', col.a], ['--song-b', col.b], ['--song-c', col.c]]) page.style.setProperty(n, c);
          title.textContent = a.song.title;
          caption.textContent = a.song.caption ?? '';
          hero.classList.remove('swap'); void hero.offsetWidth; hero.classList.add('swap');
        }
        const t = music.tags(a.song);
        kicker.replaceChildren(el('span', { html: a.where === 'call' ? music.icon.call : music.icon.note }), a.where === 'call' ? `Playing in the call${v.call?.radio ? ' · radio' : ''}` : 'Playing here in the window');
        chips.replaceChildren(...[t.bpm && `${t.bpm} BPM`, ...music.groupsOf(a.song), a.song.plays ? `played ${a.song.plays}×` : null, a.live ? 'still being written' : null, ...(a.song.lists ?? []).map((l) => `♪ ${l}`)].filter(Boolean).map((x) => el('span.now-chip', { text: x })));
        hero.classList.toggle('playing', a.playing);
        playB.innerHTML = a.playing ? music.icon.pause : music.icon.play;
        playB.title = a.playing ? 'Pause' : 'Play';
        prevB.disabled = repB.disabled = seek.disabled = a.where === 'call';
        shufB.title = a.where === 'call' ? 'Shuffle the queue in the call' : 'Shuffle';
        shufB.classList.toggle('on', a.where === 'here' && v.local.shuffle);
        repB.classList.toggle('on', a.where === 'here' && Boolean(v.local.repeat));
        repB.dataset.one = a.where === 'here' && v.local.repeat === 'one' ? '1' : '';
        repB.title = !v.local.repeat ? 'Repeat' : v.local.repeat === 'one' ? 'Repeating this song' : 'Repeating the list';
        tAll.textContent = music.clock(a.dur);
        if (document.activeElement !== vol) {
          if (a.where === 'call') { vol.max = 150; vol.value = v.call.volume; volLabel.textContent = `${v.call.volume}% in the call`; }
          else { vol.max = 100; vol.value = Math.round(v.volume * 100); volLabel.textContent = `${Math.round(v.volume * 100)}% here`; }
          vol.style.setProperty('--fill', `${(vol.value / vol.max) * 100}%`);
        }
        drawQueue(v);
      }

      const offs = [
        music.on(draw),
        music.paint(field, () => music.drawBars(field, 72, { mirror: true, gap: 3, glow: true, min: 1 })),
        music.paint(ring, () => {
          const moving = drawRing(ring);
          const a = music.view().active;
          if (a && !seeking) { seek.value = a.dur ? Math.round((a.pos / a.dur) * 1000) : 0; seek.style.setProperty('--fill', `${seek.value / 10}%`); tNow.textContent = music.clock(a.pos); }
          const e = music.energy();
          disc.style.setProperty('--beat', (1 + e * 0.06).toFixed(3));
          bg.style.setProperty('--glow-b', (0.35 + e * 0.65).toFixed(3));
          return moving;
        }),
      ];
      if (!music.view().lib) music.load().catch(() => {});
      return () => offs.forEach((off) => off());
    },
  };
})();
