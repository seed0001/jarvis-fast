// Talk / Conversations: every turn Jarvis has had (Discord DMs and channels, the voice call, this window), newest at
// the bottom, live as they happen; and talking to them from here, their reply coming in sentence by sentence. When the assistant
// needs Travis's go-ahead for something, the question shows with Yes / No (or type what to do instead).
(() => {
  const { el, rich, time, place, toast } = ui;
  const FILTERS = [['all', 'All'], ['window', 'This window'], ['discord', 'Discord'], ['voice', 'Voice']];

  window.pages ??= {};
  window.pages['Talk/Conversations'] = {
    fill: true,
    mount(root) {
      let filter = localStorage.getItem('jarvis-conv-filter') || 'all';
      let turns = [];        // history rows
      let oldest = Infinity;
      let more = false;
      let working = null;    // id of the window's turn running
      let waiting = false;   // a question for Travis is waiting here
      const HERE = `${api.Assistant} window`; // the place stamped on this window's turns (the assistant's name, then " window")
      const live = new Map(); // window turn id -> { row, jarvis, body, status }

      const chips = el('div.chips', { role: 'tablist', 'aria-label': 'Show' });
      const earlier = el('button.btn.subtle.earlier', { type: 'button', text: 'Show earlier', hidden: true });
      const list = el('div.thread', { 'aria-live': 'polite' });
      const scroller = el('div.thread-scroll', {}, earlier, list);
      const ask = el('div.askbar', { hidden: true },
        el('span', { text: `${api.Assistant} is waiting for your go-ahead.` }),
        el('button.btn.primary', { type: 'button', text: 'Yes, go ahead', onclick: () => answer('yes') }),
        el('button.btn', { type: 'button', text: 'No', onclick: () => answer('no') }));
      const box = el('textarea.composer-input', { rows: 2, placeholder: `Talk to ${api.assistant}…`, 'aria-label': `Your message to ${api.assistant}` });
      const sendBtn = el('button.btn.primary', { type: 'button', text: 'Send' });
      const stopBtn = el('button.btn.danger', { type: 'button', text: 'Stop', hidden: true });
      const state = el('div.composer-state');
      const composer = el('div.composer', {}, ask, el('div.composer-row', {}, box, el('div.composer-btns', {}, sendBtn, stopBtn)), state);
      root.append(el('div.conv', {}, chips, scroller, composer));

      const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
      const toBottom = () => { scroller.scrollTop = scroller.scrollHeight; };
      const shows = (where) => filter === 'all' || place(where).kind === filter;

      function drawChips() {
        chips.replaceChildren(...FILTERS.map(([k, label]) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(k === filter), text: label,
          onclick: () => { filter = k; localStorage.setItem('jarvis-conv-filter', k); drawChips(); drawAll(); toBottom(); } })));
      }

      function bubble(who, text, { where, at, tools = [], note, guest, theirs = false } = {}) {
        const p = place(where);
        const head = el('div.msg-head', {},
          el('span.msg-who', { text: who }),
          where ? el(`span.tag.${p.kind}`, { text: p.label }) : null,
          at ? el('span.msg-time', { text: time(at) }) : null);
        const body = el('div.msg-body', { html: rich(text) });
        const m = el(`div.msg.${theirs ? 'jarvis' : 'travis'}${guest ? '.guest' : ''}`, {}, head, body);
        if (tools.length) m.append(ui.toolChips(tools));
        if (note) m.append(el('div.msg-note', { text: note }));
        return m;
      }

      // ---- the claim check under a reply (grounding.js): share from context, each claim with its mark ----
      const slots = new Map(); // turn's started -> the claim line under the reply, while it's still being checked
      const MARK = { supported: ['backed', 'Backed by what they were given'], contradicted: ['contradicted', 'What they were given says otherwise'], missing: ['filled', 'Filled in by the model: nothing they were given backs it'] };
      const claimList = (claims) => el('ul.claim-list', {}, ...claims.map((c) => {
        const [k, title] = MARK[c.verdict] ?? MARK.missing;
        return el(`li.claim.${k}`, {}, el('span.claim-mark', { text: k === 'backed' ? 'Backed' : k === 'contradicted' ? 'Contradicted' : 'Filled in', title }), el('span', { text: c.claim }));
      }));
      const summary = (c) => !c.ok ? 'Claim check failed for this reply.' : !c.total ? 'No factual claims to check.'
        : `${c.pct}% from context · ${100 - c.pct}% filled in by the model (${c.supported} of ${c.total} claims backed${c.contradicted ? `, ${c.contradicted} contradicted` : ''})`;
      function fillClaim(slot, c) {
        slot.classList.remove('pending');
        slot.replaceChildren();
        if (!c) { slot.textContent = 'Claim check failed for this reply.'; return; }
        const level = !c.ok || !c.total ? 'none' : c.contradicted ? 'bad' : c.pct >= 80 ? 'good' : 'mid';
        slot.classList.add(level);
        const open = c.claims?.length || c.revised;
        if (!open) { slot.textContent = summary(c); return; }
        const parts = [];
        const by = (v) => (v === 'codex' || v === 'ChatGPT plan' ? 'your ChatGPT plan' : v === 'claude' || v === 'Claude plan' ? 'your Claude plan' : v);
        if (c.checkedBy) parts.push(el('div.claim-by', { text: `Checked by ${by(c.checkedBy)}${c.revised && c.revisedBy ? ` · combined reply by ${by(c.revisedBy)}` : ''}${c.ms != null ? ` · ${(c.ms / 1000).toFixed(1)} s` : ''}` }));
        if (c.claims?.length) parts.push(claimList(c.claims));
        if (c.revised) {
          const d = c.draftCheck;
          parts.push(el('div.claim-draft', {},
            el('div.claim-draft-head', { text: `Revised reply: the first draft${d?.total ? ` scored ${d.pct}% (${d.supported} of ${d.total} backed${d.contradicted ? `, ${d.contradicted} contradicted` : ''})` : ''}, and nobody saw or heard it.` }),
            el('div.msg-body', { html: rich(c.draft || '') }),
            d?.claims?.length ? claimList(d.claims) : null));
        }
        slot.append(el('details', {}, el('summary', { text: summary(c) + (c.revised ? ' · revised' : '') }), ...parts));
      }
      function claimSlot(r) {
        if (r.claim) { const s = el('div.claim-line'); fillClaim(s, r.claim); return s; }
        // Not in yet: only for replies from the last few minutes (older ones came before the check, or it failed).
        if (!r.started || !r.text || r.stopped || r.error || Date.now() - r.started > 5 * 60_000) return null;
        const s = el('div.claim-line.pending', { text: 'Checking their claims…' });
        slots.set(r.started, s);
        return s;
      }

      function turnNodes(r) {
        const who = r.guest ? r.guest : api.owner;
        const note = r.stopped ? 'Stopped before they finished.' : r.error ? `Failed: ${r.error}` : null;
        const jarvis = bubble(api.Assistant, r.text || (r.stopped || r.error ? '' : '(no words)'), { at: r.time + (r.ms ?? 0), tools: r.tools, note, theirs: true });
        const slot = claimSlot(r);
        if (slot) jarvis.append(slot);
        return [bubble(who, r.heard, { where: r.where, at: r.time, guest: !!r.guest }), jarvis];
      }

      function drawAll() {
        const rows = turns.filter((r) => shows(r.where));
        slots.clear();
        list.replaceChildren(...rows.flatMap(turnNodes));
        for (const t of live.values()) if (shows(HERE)) list.append(t.travis, t.jarvis);
        if (!rows.length && !live.size) list.append(el('p.empty.center-note', { text: filter === 'all' ? 'No conversations yet.' : 'Nothing here for this filter yet.' }));
        earlier.hidden = !more;
      }

      async function load() {
        const r = await api.get('/api/conversations?limit=150');
        turns = r.turns; more = r.more; oldest = turns[0]?.time ?? Infinity;
        working = r.working; setWaiting(r.waiting);
        drawAll(); toBottom(); setBusy();
      }
      earlier.addEventListener('click', async () => {
        earlier.disabled = true;
        try {
          const h = scroller.scrollHeight;
          const r = await api.get(`/api/conversations?limit=150&before=${oldest}`);
          turns = [...r.turns, ...turns]; more = r.more; oldest = turns[0]?.time ?? oldest;
          drawAll();
          scroller.scrollTop = scroller.scrollHeight - h;
        } catch (err) { toast(err.message, true); } finally { earlier.disabled = false; }
      });

      function setWaiting(v) {
        waiting = !!v;
        ask.hidden = !waiting;
        box.placeholder = waiting ? `Answer ${api.assistant}: yes, no, or what to do instead…` : `Talk to ${api.assistant}…`;
      }
      function setBusy(text) {
        stopBtn.hidden = !working;
        state.textContent = text ?? (working ? `${api.Assistant} is working on it…` : '');
      }

      async function send() {
        const text = box.value.trim();
        if (!text) return;
        sendBtn.disabled = true;
        try { await api.post('/api/say', { text }); box.value = ''; }
        catch (err) { toast(err.message, true); }
        finally { sendBtn.disabled = false; box.focus(); }
      }
      async function answer(decision) {
        try { await api.post('/api/answer', { decision }); } catch (err) { toast(err.message, true); }
      }
      sendBtn.addEventListener('click', send);
      box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
      stopBtn.addEventListener('click', async () => { try { await api.post('/api/stop'); } catch (err) { toast(err.message, true); } });

      // ---- live ----
      function onEvent(e) {
        const stick = nearBottom();
        if (e.kind === 'hello') { working = e.working; setWaiting(e.waiting); setBusy(); return; }
        if (e.kind === 'log' && e.row.type === 'turn') {
          if (place(e.row.where).kind === 'window') return; // the window's own turns come in sentence by sentence below
          const r = { time: e.row.time, started: e.row.started ?? null, where: e.row.where, heard: e.row.heard ?? '', text: e.row.text ?? '', tools: e.row.tools ?? [], guest: e.row.guest ?? null, stopped: !!e.row.stopped, error: e.row.error ?? null, ms: e.row.ms ?? 0, claim: null };
          r.time -= r.ms; // the row is logged at the end of the turn: the line itself was said ms before
          turns.push(r);
          if (shows(r.where)) { list.querySelector('.center-note')?.remove(); list.append(...turnNodes(r)); }
        } else if (e.kind === 'log' && e.row.type === 'claim-check') {
          // The check of a reply, done a second or two after it: kept on its turn and shown under the reply.
          const r = turns.find((t) => t.started && t.started === e.row.started);
          if (r) r.claim = e.row.claim;
          const slot = slots.get(e.row.started);
          if (slot) { fillClaim(slot, e.row.claim); slots.delete(e.row.started); }
        } else if (e.kind === 'gui') {
          let t = live.get(e.id);
          if (e.phase === 'line') {
            const travis = bubble(api.owner, e.text, { where: HERE, at: e.at });
            const jarvis = bubble(api.Assistant, '', { theirs: true });
            jarvis.classList.add('pending');
            const status = el('div.msg-status', { text: 'Waiting for their turn…' });
            jarvis.append(status);
            t = { travis, jarvis, body: jarvis.querySelector('.msg-body'), status, text: '', heard: e.text, at: e.at };
            live.set(e.id, t);
            list.querySelector('.center-note')?.remove();
            if (shows(HERE)) list.append(travis, jarvis);
          } else if (e.phase === 'answered') {
            setWaiting(false);
          } else if (t && e.phase === 'start') {
            working = e.id; setBusy(); t.status.textContent = 'Thinking…';
          } else if (t && e.phase === 'sentence') {
            t.text += (t.text ? ' ' : '') + e.text; t.body.innerHTML = rich(t.text); t.status.textContent = 'Talking…';
          } else if (t && e.phase === 'tools') {
            t.status.textContent = 'Using their tools…';
          } else if (t && e.phase === 'say') {
            t.jarvis.insertBefore(el('div.msg-say', { html: rich(e.text) }), t.status);
          } else if (e.phase === 'waiting') {
            setWaiting(e.waiting);
          } else if (t && (e.phase === 'done' || e.phase === 'error')) {
            t.jarvis.classList.remove('pending');
            t.status.remove();
            if (e.phase === 'done') {
              t.body.innerHTML = rich(e.text);
              if (e.tools?.length) t.jarvis.append(ui.toolChips(e.tools));
            } else t.jarvis.append(el('div.msg-note', { text: e.text }));
            t.jarvis.querySelector('.msg-head').append(el('span.msg-time', { text: time(Date.now()) }));
            // From now on it's an ordinary row of the history.
            const row = { time: t.at, started: e.started ?? null, where: HERE, heard: t.heard, text: e.phase === 'done' ? e.text : t.text, tools: e.tools ?? [], stopped: !!e.stopped, error: e.phase === 'error' && !e.stopped ? e.text : null, ms: Date.now() - t.at, claim: null };
            turns.push(row);
            if (e.phase === 'done') { const slot = claimSlot(row); if (slot) t.jarvis.append(slot); }
            live.delete(e.id);
            if (working === e.id) working = null;
            setBusy();
          }
        }
        if (stick) toBottom();
      }

      const offs = [api.on('event', onEvent), api.on('online', () => load().catch(() => {}))];
      drawChips();
      load().catch((err) => { list.replaceChildren(el('p.empty.center-note', { text: err.message })); });
      box.focus();
      return () => offs.forEach((off) => off());
    },
  };
})();
