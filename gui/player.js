// The player along the bottom of the window, on every page, whenever music is on: here in the window or in the call.
// Its cover turns and glows to the beat, the bars move to the song, the line fills as it plays; play, pause, skip,
// back, jump, volume. "Now playing" opens Music / Now playing. Also: music.drawBars (the bars, for any canvas) and
// music.icon (the player's icons).
(() => {
  const { el } = ui;
  const P = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ICON = {
    play: P('<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor" stroke="none"/>'),
    pause: P('<rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/>'),
    next: P('<path d="M6 6.5v11l8.5-5.5z" fill="currentColor" stroke="none"/><rect x="16" y="6" width="2.4" height="12" rx="1" fill="currentColor" stroke="none"/>'),
    prev: P('<path d="M18 6.5v11L9.5 12z" fill="currentColor" stroke="none"/><rect x="5.6" y="6" width="2.4" height="12" rx="1" fill="currentColor" stroke="none"/>'),
    vol: P('<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" fill="currentColor" stroke="none"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
    mute: P('<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" fill="currentColor" stroke="none"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>'),
    shuffle: P('<path d="M3 7h3.5c4 0 6.5 10 11 10H21M3 17h3.5c1.6 0 2.9-1.4 4-3.2M14 9.2c1-1.3 2.2-2.2 3.5-2.2H21M18.5 4.5 21 7l-2.5 2.5M18.5 14.5 21 17l-2.5 2.5"/>'),
    repeat: P('<path d="M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3"/>'),
    expand: P('<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>'),
    close: P('<path d="M6 6l12 12M18 6 6 18"/>'),
    plus: P('<path d="M12 5v14M5 12h14"/>'),
    radio: P('<circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/><path d="M8.2 15.8a5.4 5.4 0 0 1 0-7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.2 18.8a9.6 9.6 0 0 1 0-13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6"/>'),
    call: P('<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4.5" height="7" rx="1.6"/><rect x="16.5" y="13" width="4.5" height="7" rx="1.6"/>'),
    list: P('<path d="M4 6h11M4 12h11M4 18h7M18 14v7M18 21l-2-1.6"/><circle cx="16.5" cy="20.5" r="1.6" fill="currentColor" stroke="none"/>'),
    note: P('<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.6"/><circle cx="17.5" cy="16" r="2.6"/>'),
  };
  const iconBtn = (name, label, cls = '') => el(`button.ibtn${cls ? `.${cls}` : ''}`, { type: 'button', title: label, 'aria-label': label, html: ICON[name] });

  // Bars that move to the sound, coloured in the song's own colours. Returns whether they're still moving.
  function drawBars(canvas, n, opts = {}) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return false;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const lv = music.levels(n);
    const a = music.view().active;
    const col = a ? music.colors(a.song) : { a: '#2563eb', b: '#7c3aed', c: '#93c5fd' };
    const grad = g.createLinearGradient(0, h, w, 0);
    grad.addColorStop(0, col.b); grad.addColorStop(0.55, col.a); grad.addColorStop(1, col.c);
    g.fillStyle = grad;
    if (opts.glow) { g.shadowColor = col.a; g.shadowBlur = 14; }
    const gap = opts.gap ?? 2, bw = (w - gap * (n - 1)) / n;
    let moving = false;
    for (let i = 0; i < n; i++) {
      const v = lv[i];
      if (v > 0.004) moving = true;
      const bh = Math.max(opts.min ?? 2, v * (opts.mirror ? h / 2 - 2 : h - 2));
      const x = i * (bw + gap), r = Math.min(bw / 2, 4);
      const y = opts.mirror ? h / 2 - bh : h - bh, hh = opts.mirror ? bh * 2 : bh;
      g.beginPath(); g.roundRect(x, y, bw, hh, r); g.fill();
    }
    return moving;
  }

  const bar = document.getElementById('playerbar');
  const img = el('img.pb-art', { alt: '' });
  const coverBox = el('div.pb-cover', {}, el('div.pb-ring'), img);
  const title = el('div.pb-title');
  const sub = el('div.pb-sub');
  const prevB = iconBtn('prev', 'Back'), playB = iconBtn('play', 'Play', 'big'), nextB = iconBtn('next', 'Next');
  const tNow = el('span.pb-time'), tAll = el('span.pb-time');
  const seek = el('input.pb-seek', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Where in the song' });
  const viz = el('canvas.pb-viz', { 'aria-hidden': 'true' });
  const volB = iconBtn('vol', 'Mute');
  const vol = el('input.pb-vol', { type: 'range', min: 0, max: 100, 'aria-label': 'Volume' });
  const openB = iconBtn('expand', 'Open Now playing');
  const closeB = iconBtn('close', 'Stop playing here');
  bar.append(
    el('div.pb-left', {}, coverBox, el('div.pb-meta', {}, title, sub)),
    el('div.pb-mid', {}, el('div.pb-ctrls', {}, prevB, playB, nextB), el('div.pb-line', {}, tNow, seek, tAll)),
    el('div.pb-right', {}, viz, el('div.pb-volume', {}, volB, vol), openB, closeB));

  let seeking = false, lastVol = 0.8, lastKey = '';
  playB.addEventListener('click', () => music.toggle()?.catch?.((e) => ui.toast(e.message, true)));
  nextB.addEventListener('click', () => music.next()?.catch?.((e) => ui.toast(e.message, true)));
  prevB.addEventListener('click', () => music.prev());
  openB.addEventListener('click', () => ui.go('Music/Now playing'));
  closeB.addEventListener('click', () => music.stopHere());
  seek.addEventListener('input', () => { seeking = true; const a = music.view().active; if (a) tNow.textContent = music.clock((seek.value / 1000) * a.dur); });
  seek.addEventListener('change', () => { const a = music.view().active; if (a) music.seek((seek.value / 1000) * a.dur); seeking = false; });
  let volTimer = null;
  vol.addEventListener('input', () => {
    const a = music.view().active;
    if (a?.where === 'call') { clearTimeout(volTimer); volTimer = setTimeout(() => music.callDo({ action: 'volume', volume: Number(vol.value) }).catch((e) => ui.toast(e.message, true)), 250); }
    else music.setVolume(vol.value / 100);
  });
  volB.addEventListener('click', () => {
    const a = music.view().active;
    if (a?.where === 'call') return;
    if (music.view().volume > 0) { lastVol = music.view().volume; music.setVolume(0); } else music.setVolume(lastVol || 0.8);
  });

  function draw(v) {
    const a = v.active;
    bar.hidden = !a;
    document.body.classList.toggle('has-player', Boolean(a));
    document.body.classList.toggle('music-on', Boolean(a?.playing));
    if (!a) return;
    const key = `${a.where}:${a.song.id}`;
    if (key !== lastKey) {
      lastKey = key;
      img.src = music.cover(a.song, 160);
      title.textContent = a.song.title;
      const col = music.colors(a.song);
      bar.style.setProperty('--song-a', col.a); bar.style.setProperty('--song-b', col.b); bar.style.setProperty('--song-c', col.c);
      document.body.style.setProperty('--song-a', col.a); document.body.style.setProperty('--song-b', col.b); document.body.style.setProperty('--song-c', col.c);
      bar.classList.remove('swap'); void bar.offsetWidth; bar.classList.add('swap');
    }
    const t = music.tags(a.song);
    sub.replaceChildren(
      el(`span.pb-where.${a.where}`, { html: a.where === 'call' ? `${ICON.call}<span>In the call${v.call?.radio ? ' · radio' : ''}</span>` : `${ICON.note}<span>Here</span>` }),
      a.live ? el('span.pb-live', { text: 'being written' }) : null,
      el('span', { text: [t.genre, t.bpm && `${t.bpm} BPM`].filter(Boolean).join(' · ') }));
    bar.classList.toggle('playing', a.playing);
    playB.innerHTML = a.playing ? ICON.pause : ICON.play;
    playB.title = a.playing ? 'Pause' : 'Play';
    prevB.disabled = a.where === 'call';
    nextB.title = a.where === 'call' ? 'Skip' : 'Next';
    seek.disabled = a.where === 'call';
    closeB.hidden = a.where !== 'here';
    tAll.textContent = music.clock(a.dur);
    if (a.where === 'call') { vol.value = v.call.volume; volB.innerHTML = ICON.vol; vol.title = `Volume in the call: ${v.call.volume}%`; vol.max = 150; }
    else { vol.max = 100; vol.value = Math.round(v.volume * 100); volB.innerHTML = v.volume ? ICON.vol : ICON.mute; vol.title = `Volume here: ${Math.round(v.volume * 100)}%`; }
    fillRange(vol);
    music.wake();
  }
  const fillRange = (r) => r.style.setProperty('--fill', `${(r.value / r.max) * 100}%`);

  // Every frame while playing: the bars, the line, the time, the cover's pulse.
  music.paint(viz, () => {
    const a = music.view().active;
    if (a && !seeking) {
      seek.value = a.dur ? Math.round((a.pos / a.dur) * 1000) : 0;
      fillRange(seek);
      tNow.textContent = music.clock(a.pos);
    }
    const moving = drawBars(viz, 28, { gap: 2, min: 1.5 });
    const e = music.energy();
    coverBox.style.setProperty('--beat', (1 + e * 0.09).toFixed(3));
    coverBox.style.setProperty('--glow-b', (e * 0.9).toFixed(3));
    return moving;
  });
  music.on(draw);

  Object.assign(window.music, { drawBars, icon: ICON, iconBtn });
})();
