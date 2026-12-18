// Talk / Voice: the voice call (where the assistant is, where the owner is, joining and leaving, stopping them mid-sentence, making
// them say something out loud), the room as they hear it, live, and the voice they speak in (Fish Audio voices searched
// by name or kind, Travis's own, or a Microsoft neural voice by name).
(() => {
  const { el, rich, time, toast, action } = ui;

  window.pages ??= {};
  window.pages['Talk/Voice'] = {
    mount(root) {
      let st = null;

      // ---- the call ----
      const callState = el('div.stat-line');
      const travisState = el('div.stat-sub');
      const joinBtn = action('Join my channel', async () => { const r = await api.post('/api/voice/join'); toast(r.text); await refresh(); }, 'primary');
      const leaveBtn = action('Leave the call', async () => { const r = await api.post('/api/voice/leave'); toast(r.text); await refresh(); });
      const hushBtn = action('Stop talking', async () => { await api.post('/api/voice/hush'); toast('Stopped.'); await refresh(); });
      const musicBtn = action('Stop the music', async () => { await api.post('/api/voice/hush', { music: true }); toast('Music stopped.'); await refresh(); });
      const flags = el('div.flags');
      const callCard = el('section.card', {}, el('h2', { text: 'The call' }), callState, travisState, flags, el('div.btn-row', {}, joinBtn, leaveBtn, hushBtn, musicBtn));

      // ---- say out loud ----
      const sayBox = el('input.field', { type: 'text', placeholder: 'Something for them to say in the call…', 'aria-label': `What ${api.assistant} should say out loud` });
      const sayBtn = action('Say it', async () => {
        const t = sayBox.value.trim();
        if (!t) throw new Error('Type what they should say first.');
        await api.post('/api/voice/say', { text: t });
        sayBox.value = '';
        toast('Said in the call.');
      }, 'primary');
      sayBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') sayBtn.click(); });
      const sayCard = el('section.card', {}, el('h2', { text: 'Say out loud' }), el('p.hint', { text: 'They say it in the call, in their voice, word for word.' }), el('div.inline', {}, sayBox, sayBtn));

      // ---- their voice ----
      const voiceNow = el('div.stat-line');
      const voiceSub = el('div.stat-sub');
      const query = el('input.field', { type: 'text', placeholder: 'Search Fish Audio: a name or a kind of voice (deep British male…)', 'aria-label': 'Search for a voice' });
      const results = el('div.voice-results');
      const searchBtn = action('Search', async () => {
        const q = query.value.trim();
        if (!q) throw new Error('Type a name or a kind of voice to look for.');
        showVoices((await api.post('/api/voice/search', { query: q })).voices, `No Fish Audio voice like "${q}".`);
      }, 'primary');
      query.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchBtn.click(); });
      const mineBtn = action('My Fish voices', async () => { showVoices((await api.post('/api/voice/search', { mine: true })).voices, 'You have no voices of your own on Fish Audio.'); });
      const direct = el('input.field', { type: 'text', placeholder: 'Or a voice id, fish.audio link, or neural voice (en-GB-RyanNeural)', 'aria-label': 'Voice id or name' });
      const directBtn = action('Use this voice', async () => { const v = direct.value.trim(); if (!v) throw new Error('Type a voice first.'); await setVoice(v); direct.value = ''; });
      direct.addEventListener('keydown', (e) => { if (e.key === 'Enter') directBtn.click(); });
      const voiceCard = el('section.card.wide', {}, el('h2', { text: 'Their voice' }), voiceNow, voiceSub,
        el('div.inline', {}, query, searchBtn, mineBtn), results, el('div.inline', {}, direct, directBtn));

      async function setVoice(v) {
        toast('Trying the voice: a test line is spoken in it first…');
        const r = await api.post('/api/voice/set', { voice: v });
        if (/^Error/.test(r.text)) throw new Error(r.text.replace(/^Error:\s*/, ''));
        toast(r.text);
        drawVoice(r.voice);
      }
      function showVoices(list, none) {
        results.replaceChildren(...(list.length ? list.map((v) => el('div.voice', {},
          el('div.voice-main', {},
            el('div.voice-title', { text: v.title }),
            el('div.voice-meta', { text: [v.author && `by ${v.author}`, v.languages.join(', '), `${v.uses} uses`, `${v.likes} likes`].filter(Boolean).join(' · ') }),
            v.tags.length ? el('div.tools', {}, ...v.tags.map((t) => el('span.tool', { text: t }))) : null,
            v.description ? el('div.voice-desc', { text: v.description }) : null),
          action(st?.voice?.id === v.id ? 'In use' : 'Use', () => setVoice(v.id), st?.voice?.id === v.id ? 'subtle' : ''))) : [el('p.empty', { text: none })]));
      }
      function drawVoice(v) {
        if (!v) return;
        if (st) st.voice = v;
        voiceNow.textContent = v.name;
        voiceSub.textContent = `${v.kind} · ${v.id}${v.kind === 'Fish Audio' ? ` · if Fish fails, a line is spoken in ${String(v.fallback).replace(/^edge:/, '')}` : ''}${v.changed ? ` · changed ${time(v.changed)}` : ''}`;
      }

      // ---- the room ----
      const room = el('div.room', { 'aria-live': 'polite' });
      const roomCard = el('section.card.wide', {}, el('h2', { text: 'The room' }), el('p.hint', { text: 'Every line they hear in the call, and what they say back, as it happens.' }), room);
      function roomLine(r) {
        return el(`div.room-line${r.theirs || (api.named && r.who === api.Assistant) ? '.jarvis' : r.who === api.owner ? '.travis' : ''}`, {},
          el('span.room-time', { text: time(r.time) }), el('span.room-who', { text: r.who }), el('span.room-text', { html: rich(r.text) }));
      }
      function addRoom(r) {
        const stick = room.scrollHeight - room.scrollTop - room.clientHeight < 80;
        room.querySelector('.empty')?.remove();
        room.append(roomLine(r));
        while (room.children.length > 300) room.firstChild.remove();
        if (stick) room.scrollTop = room.scrollHeight;
      }

      root.append(el('div.grid', {}, callCard, sayCard, voiceCard, roomCard));

      function draw() {
        if (!st) return;
        callState.textContent = st.inCall ? `In #${st.channel.name}${st.channel.guild ? ` on ${st.channel.guild}` : ''}` : 'Not in a call';
        travisState.textContent = st.travisIn ? `${api.owner} is in #${st.travisIn.name}${st.travisIn.guild ? ` on ${st.travisIn.guild}` : ''}.` : `${api.owner} isn't in a voice channel.`;
        flags.replaceChildren(...[st.speaking && 'Talking', st.working && 'Working on an answer', st.listeningTo > 0 && `Hearing ${st.listeningTo} ${st.listeningTo === 1 ? 'person' : 'people'}`, st.music && 'Music playing']
          .filter(Boolean).map((f) => el('span.flag', { text: f })));
        joinBtn.hidden = !st.travisIn || (st.inCall && st.channel.id === st.travisIn.id);
        leaveBtn.hidden = !st.inCall;
        hushBtn.hidden = !st.inCall || !(st.speaking || st.working);
        musicBtn.hidden = !st.music;
        sayBox.disabled = !st.inCall;
        sayBtn.disabled = !st.inCall;
        sayBox.placeholder = st.inCall ? 'Something for them to say in the call…' : 'They have to be in a call to say anything.';
        drawVoice(st.voice);
      }
      async function refresh() {
        const r = await api.get('/api/voice');
        const first = !st;
        st = r;
        draw();
        if (first) {
          room.replaceChildren(...(r.room.length ? r.room.map(roomLine) : [el('p.empty', { text: 'Nothing heard yet.' })]));
          room.scrollTop = room.scrollHeight;
        }
      }

      function onEvent(e) {
        if (e.kind !== 'log') return;
        const r = e.row;
        if (r.type === 'heard' && r.text) addRoom({ time: r.time, who: r.who, text: r.text });
        else if (r.type === 'turn' && String(r.where).startsWith('voice') && r.text) addRoom({ time: r.time, who: api.Assistant, text: r.text, theirs: true });
        else if (r.type === 'gui-said') addRoom({ time: r.time, who: api.Assistant, text: r.text, theirs: true });
        if (/^voice-/.test(r.type)) refresh().catch(() => {});
      }

      const offs = [api.on('event', onEvent), api.on('online', () => { st = null; refresh().catch(() => {}); })];
      const poll = setInterval(() => refresh().catch(() => {}), 2500);
      refresh().catch((err) => { callState.textContent = err.message; });
      return () => { clearInterval(poll); offs.forEach((off) => off()); };
    },
  };
})();
