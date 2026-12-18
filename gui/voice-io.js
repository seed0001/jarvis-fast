// The window's ears and mouth. Hands-free: the mic is always listening (on any page), a line ends after a short
// pause, and it goes to the assistant (/api/hear). They answer only a line with their name in it, as in the call (the rest is
// kept in their room memory); every reply they give in the window comes out of the speakers in their own voice
// (/api/speak), sentence by sentence as they say them.
//
// While they talk, only their name or "stop" cuts them (the line is still sent; louder than the room is needed to count,
// so their own voice from the speakers doesn't — the browser's echo cancelling takes most of that out first).
// window.voiceio.on(fn) gets { state, level, mic, speaker, text? }: state is off | listening | hearing | sending |
// talking | call (standing by: they hear the owner in the Discord call) | error.
(() => {
  const RATE = 48000;
  const START_RMS = 0.018;      // above this a line starts
  const OVER_THEM_RMS = 0.06;    // above this while the assistant talks, the owner is talking over them
  const QUIET_MS = 900;         // this much quiet ends a line
  const MIN_SPEECH_MS = 250;    // shorter than this is a knock or a click, not a line
  const PRE_MS = 300;           // kept from before the line started, so the first word isn't cut
  const MAX_MS = 60_000;

  const listeners = new Set();
  let micOn = localStorage.getItem('jarvis-mic') !== 'off';
  let speakerOn = localStorage.getItem('jarvis-speaker') !== 'off';
  let state = 'off';
  let level = 0;
  let lastText = '';
  let ctx = null, stream = null, node = null;

  const tell = () => { for (const fn of listeners) { try { fn({ state, level, mic: micOn, speaker: speakerOn, text: lastText }); } catch (e) { console.error(e); } } };
  const setState = (s) => { if (state !== s) { state = s; tell(); } };

  // ---- their voice ----
  const queue = [];   // { id, clip: Promise<Blob|null> }
  let playing = null; // HTMLAudioElement
  let playLoop = null;
  const spokenTurns = new Set();
  const talking = () => !!playing || queue.length > 0;

  function sayLine(id, text) {
    if (!speakerOn || !text?.trim()) return;
    spokenTurns.add(id);
    // In the Discord call with the owner: said in the call, never out of this PC's speakers. Found 2026-12-17: the
    // assistant's question "…Go ahead?" came out of the speakers, the owner's Discord mic picked it up, and the call
    // heard it as the owner talking: the assistant's own voice could answer their own question.
    if (inCallWithTravis) { api.post('/api/voice/say', { text, quiet: true }).catch((e) => console.error('say in call', e)); return; }
    queue.push({ id, clip: api.postForBlob('/api/speak', { text }).catch((e) => { console.error('speak', e); return null; }) });
    if (!playLoop) playLoop = drain().finally(() => { playLoop = null; if (state === 'talking') setState(micOn ? 'listening' : 'off'); });
  }
  async function drain() {
    while (queue.length) {
      const item = queue[0];
      const blob = await item.clip;
      if (queue[0] !== item) continue; // hushed while it was being made
      queue.shift();
      if (!blob) continue;
      setState('talking');
      const url = URL.createObjectURL(blob);
      await new Promise((resolve) => {
        const a = new Audio(url);
        listenTo(a);
        playing = a;
        a.onended = a.onerror = () => resolve();
        a.play().catch(() => resolve());
        a.addEventListener('hush', () => resolve());
      });
      playing = null;
      URL.revokeObjectURL(url);
    }
  }
  // How loud their voice is right now, for the water view (water.js): the clip goes through an analyser on its way to
  // the speakers. Only once the analyser's audio is running, so a clip is never routed into a context that is still
  // paused (it would play silent).
  let outCtx = null, analyser = null, abuf = null;
  function listenTo(a) {
    try {
      if (!outCtx) { outCtx = new AudioContext(); outCtx.resume().catch(() => {}); }
      if (outCtx.state !== 'running') { outCtx.resume().catch(() => {}); return; }
      if (!analyser) { analyser = outCtx.createAnalyser(); analyser.fftSize = 1024; abuf = new Float32Array(analyser.fftSize); analyser.connect(outCtx.destination); }
      outCtx.createMediaElementSource(a).connect(analyser);
    } catch (err) { console.error('voice level', err); }
  }
  function voiceLevel() {
    if (!playing || !analyser) return 0;
    analyser.getFloatTimeDomainData(abuf);
    let s = 0;
    for (let i = 0; i < abuf.length; i++) s += abuf[i] * abuf[i];
    return Math.sqrt(s / abuf.length);
  }

  function hush() {
    queue.length = 0;
    if (playing) { playing.pause(); playing.dispatchEvent(new Event('hush')); playing = null; }
  }

  api.on('event', (e) => {
    if (e.kind !== 'gui') return;
    if (e.phase === 'sentence') sayLine(e.id, e.text);
    else if (e.phase === 'say') sayLine(e.id, e.text);
    else if (e.phase === 'done' && !spokenTurns.has(e.id)) sayLine(e.id, e.text);
    else if (e.phase === 'error' && !e.stopped) sayLine(e.id, e.text);
    if (e.phase === 'done' || e.phase === 'error') setTimeout(() => spokenTurns.delete(e.id), 60_000);
  });

  // ---- the call: while the assistant is in a Discord call with the owner they hear the owner there, so the window mic stands by (one
  // sentence must not get two answers) ----
  let inCallWithTravis = false;
  async function checkCall() {
    try {
      const v = await api.get('/api/voice');
      const was = inCallWithTravis;
      inCallWithTravis = !!(v.inCall && v.travisIn && v.channel && v.travisIn.id === v.channel.id);
      if (was !== inCallWithTravis) {
        if (inCallWithTravis) { inLine = false; chunks = []; if (state === 'listening' || state === 'hearing') setState('call'); }
        else if (state === 'call') setState(micOn && stream ? 'listening' : 'off');
      }
    } catch { /* not running: nothing to stand by for */ inCallWithTravis = false; if (state === 'call') setState(micOn && stream ? 'listening' : 'off'); }
  }
  setInterval(checkCall, 4000);
  checkCall();

  // ---- the mic ----
  let chunks = [], pre = [], preLen = 0, speechMs = 0, quietMs = 0, inLine = false, lineMs = 0;

  function onAudio(f32) {
    if (inCallWithTravis) { if (state === 'listening') setState('call'); return; }
    let sum = 0;
    for (let i = 0; i < f32.length; i++) sum += f32[i] * f32[i];
    const rms = Math.sqrt(sum / f32.length);
    level = level * 0.7 + rms * 0.3;
    const ms = (f32.length / RATE) * 1000;
    const copy = new Float32Array(f32);

    if (!inLine) {
      pre.push(copy); preLen += ms;
      while (preLen > PRE_MS && pre.length > 1) { preLen -= (pre.shift().length / RATE) * 1000; }
      const threshold = talking() ? OVER_THEM_RMS : START_RMS;
      if (rms > threshold) {
        inLine = true; chunks = [...pre]; pre = []; preLen = 0; speechMs = ms; quietMs = 0; lineMs = 0;
        if (!talking()) setState('hearing');
      }
    } else {
      chunks.push(copy); lineMs += ms;
      if (rms > START_RMS) { speechMs += ms; quietMs = 0; } else quietMs += ms;
      if (quietMs >= QUIET_MS || lineMs >= MAX_MS) finishLine();
    }
    if (Math.random() < 0.2) tell();
  }

  async function finishLine() {
    inLine = false;
    const parts = chunks; chunks = [];
    if (speechMs < MIN_SPEECH_MS) { setState('listening'); return; }
    let n = 0; for (const c of parts) n += c.length;
    const pcm = new Int16Array(n);
    let o = 0;
    for (const c of parts) for (let i = 0; i < c.length; i++) { const v = Math.max(-1, Math.min(1, c[i])); pcm[o++] = v < 0 ? v * 0x8000 : v * 0x7fff; }
    if (!talking()) setState('sending');
    try {
      const r = await api.postBytes('/api/hear', pcm.buffer);
      // Only their name (or "stop", or the answer to their question) cuts what they're saying, as in the call.
      if (r.stop || r.started || r.answered) hush();
      if (r.text) lastText = r.text;
    } catch (err) { ui.toast(`Couldn't hear that: ${err.message}`, true); }
    if (state === 'sending' || state === 'hearing') setState(micOn ? 'listening' : 'off');
  }

  async function startMic() {
    if (stream) return;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      ctx = new AudioContext({ sampleRate: RATE });
      const src = ctx.createMediaStreamSource(stream);
      node = ctx.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = (ev) => { if (micOn) onAudio(ev.inputBuffer.getChannelData(0)); };
      src.connect(node);
      node.connect(ctx.destination); // silent: the output buffer is never written
      setState(inCallWithTravis ? 'call' : 'listening');
    } catch (err) {
      stream = null;
      setState('error');
      ui.toast(`The mic didn't open: ${err.message}`, true);
    }
  }
  function stopMic() {
    node?.disconnect(); node = null;
    stream?.getTracks().forEach((t) => t.stop()); stream = null;
    ctx?.close(); ctx = null;
    inLine = false; chunks = []; pre = [];
    setState('off');
  }

  window.voiceio = {
    on: (fn) => { listeners.add(fn); fn({ state, level, mic: micOn, speaker: speakerOn, text: lastText }); return () => listeners.delete(fn); },
    setMic(on) { micOn = on; localStorage.setItem('jarvis-mic', on ? 'on' : 'off'); on ? startMic() : stopMic(); tell(); },
    setSpeaker(on) { speakerOn = on; localStorage.setItem('jarvis-speaker', on ? 'on' : 'off'); if (!on) hush(); tell(); },
    hush,
    // How loud right now: their voice from the speakers, and the mic while it hears you (both RMS, 0 to about 0.3).
    levels: () => ({ voice: voiceLevel(), mic: state === 'hearing' ? level : 0, state, playingHere: !!playing }),
    start() { if (micOn) startMic(); else tell(); },
  };
})();
