// Small helpers every page uses. window.ui.
(() => {
  // Pages build children with `cond ? el(...) : null`; the DOM would print those as "null". Skip them everywhere.
  for (const P of [Element.prototype, DocumentFragment.prototype]) for (const m of ['append', 'prepend', 'replaceChildren']) {
    const orig = P[m];
    P[m] = function (...kids) { return orig.apply(this, kids.filter((k) => k != null && k !== false)); };
  }

  // el('div.card', { onclick }, child, 'text', ...)
  function el(spec, props = {}, ...kids) {
    const [tag, ...classes] = spec.split('.');
    const n = document.createElement(tag || 'div');
    if (classes.length) n.className = classes.join(' ');
    for (const [k, v] of Object.entries(props ?? {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v;
      else if (k === 'style') n.style.cssText = v; // through the style object: the page's rules turn a style attribute down
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return n;
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // His replies are written for Discord: **bold**, *italic*, `code`, ```blocks```, links, lines. Escaped first, so
  // nothing in a reply can put markup on the page.
  function rich(text) {
    let s = esc(text);
    const blocks = [];
    s = s.replace(/```(?:[\w-]*\n)?([\s\S]*?)```/g, (_, code) => { blocks.push(code); return `\u0000${blocks.length - 1}\u0000`; });
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]])/g, '<a href="$1" target="_blank" rel="noreferrer">$1</a>')
      .replace(/\n/g, '<br>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<pre>${blocks[Number(i)]}</pre>`);
  }

  function time(t) {
    const d = new Date(t);
    const today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  // Where a line was said: the window, voice, a DM, a channel.
  function place(where) {
    const w = String(where ?? '');
    if (w === 'window' || w.endsWith(' window')) return { kind: 'window', label: 'This window' };
    if (w.startsWith('voice')) return { kind: 'voice', label: w === 'voice' ? 'Voice' : `Voice · ${w.slice(7)}` };
    if (w.startsWith('DM')) return { kind: 'discord', label: w === 'DM' ? 'Discord DM' : `Discord ${w}` };
    if (w.startsWith('#')) return { kind: 'discord', label: `Discord ${w}` };
    return { kind: 'other', label: w || 'Elsewhere' };
  }

  function toast(text, bad = false) {
    const t = el(`div.toast${bad ? '.bad' : ''}`, { text, role: 'status' });
    document.body.append(t);
    setTimeout(() => t.classList.add('gone'), 3200);
    setTimeout(() => t.remove(), 3700);
  }

  // A button that shows it's busy while its work runs, and says what went wrong.
  function action(label, fn, cls = '') {
    const b = el(`button.btn${cls ? `.${cls}` : ''}`, { type: 'button', text: label });
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await fn(b); } catch (err) { toast(err.message, true); } finally { b.disabled = false; }
    });
    return b;
  }

  // The tools a turn used, each once with how many times: "network ×4".
  function toolChips(tools) {
    const n = new Map();
    for (const t of tools ?? []) n.set(t, (n.get(t) ?? 0) + 1);
    return el('div.tools', {}, ...[...n].map(([t, k]) => el('span.tool', { text: k > 1 ? `${t} ×${k}` : t })));
  }

  // A report or a step's write-up (Markdown): headings, lists, quotes, rules, paragraphs; the rest as rich() does it.
  // Escaped first, like rich().
  function md(text) {
    const out = [];
    let list = null, para = [];
    const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } if (list) { out.push(`</${list}>`); list = null; } };
    const inline = (s) => rich(s).replace(/<br>/g, ' ');
    const lines = String(text ?? '').replace(/\r/g, '').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^```/.test(line)) {
        flush();
        const code = [];
        for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
        out.push(`<pre>${esc(code.join('\n'))}</pre>`);
        continue;
      }
      // A table: a | row, then a |---| row under it.
      if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
        flush();
        const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const head = cells(line);
        const rows = [];
        for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(cells(lines[i]));
        i--;
        out.push(`<div class="mdtable"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
        continue;
      }
      const h = /^(#{1,4})\s+(.*)$/.exec(line);
      if (h) { flush(); const n = Math.min(4, h[1].length + 1); out.push(`<h${n}>${inline(h[2])}</h${n}>`); continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push('<hr>'); continue; }
      const li = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
      if (li) {
        if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; }
        const kind = /\d/.test(li[1]) ? 'ol' : 'ul';
        if (list !== kind) { if (list) out.push(`</${list}>`); out.push(`<${kind}>`); list = kind; }
        out.push(`<li>${inline(li[2])}</li>`);
        continue;
      }
      const q = /^>\s?(.*)$/.exec(line);
      if (q) { flush(); out.push(`<blockquote>${inline(q[1])}</blockquote>`); continue; }
      if (!line.trim()) { flush(); continue; }
      if (list) { out.push(`</${list}>`); list = null; }
      para.push(line.trim());
    }
    flush();
    return out.join('');
  }

  // A line chart of one reading over time: points [t, avg, min, max]; the band is the low and high in each point.
  function chart(canvas, points, fmt = (v) => String(Math.round(v))) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 600, h = canvas.clientHeight || 220;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.font = '11px "Segoe UI", system-ui, sans-serif';
    if (!points?.length) { g.fillStyle = '#627084'; g.fillText('Nothing recorded for this time yet.', 12, h / 2); return; }
    const L = 58, R = 12, T = 10, B = 24;
    let lo = Infinity, hi = -Infinity;
    for (const [, , mn, mx] of points) { if (mn < lo) lo = mn; if (mx > hi) hi = mx; }
    if (lo === hi) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.08; lo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad; hi += pad;
    const t0 = points[0][0], t1 = points.at(-1)[0] === t0 ? t0 + 1 : points.at(-1)[0];
    const x = (t) => L + ((t - t0) / (t1 - t0)) * (w - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (h - T - B);
    g.strokeStyle = '#e3e8ef'; g.fillStyle = '#627084'; g.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const v = lo + ((hi - lo) * i) / 4, yy = Math.round(y(v)) + 0.5;
      g.beginPath(); g.moveTo(L, yy); g.lineTo(w - R, yy); g.stroke();
      g.textAlign = 'right'; g.fillText(fmt(v), L - 6, yy + 4);
    }
    g.textAlign = 'center';
    const span = t1 - t0;
    for (let i = 0; i <= 4; i++) {
      const t = t0 + (span * i) / 4;
      const d = new Date(t);
      const label = span > 2 * 864e5 ? d.toLocaleDateString([], { month: 'short', day: 'numeric' }) : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      g.fillText(label, Math.min(Math.max(x(t), L + 20), w - R - 20), h - 6);
    }
    g.fillStyle = 'rgba(37, 99, 235, 0.12)';
    g.beginPath();
    points.forEach((p, i) => (i ? g.lineTo(x(p[0]), y(p[3])) : g.moveTo(x(p[0]), y(p[3]))));
    for (let i = points.length - 1; i >= 0; i--) g.lineTo(x(points[i][0]), y(points[i][2]));
    g.closePath(); g.fill();
    g.strokeStyle = '#2563eb'; g.lineWidth = 1.6;
    g.beginPath();
    points.forEach((p, i) => (i ? g.lineTo(x(p[0]), y(p[1])) : g.moveTo(x(p[0]), y(p[1]))));
    g.stroke();
  }

  // How long ago, in words: "5 min ago".
  function ago(t) {
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} days ago`;
  }

  // A window over the page showing something to read (a report, a step's write-up); Esc or Close shuts it.
  function view(title, body) {
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.reader', { role: 'dialog', 'aria-label': title }, el('h2', { text: title }), el('div.reader-body', {}, body),
        el('div.btn-row', {}, el('button.btn', { type: 'button', text: 'Close', onclick: close }))));
    document.addEventListener('keydown', onKey);
    document.body.append(back);
    return close;
  }

  // A name asked for in a small window (the window's own: Electron has no prompt()). Resolves to the text, or null.
  function input(title, value = '', placeholder = '') {
    return new Promise((resolve) => {
      const f = el('input.field', { value, placeholder, 'aria-label': title });
      const done = (v) => { back.remove(); resolve(v); };
      f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && f.value.trim()) done(f.value.trim()); if (e.key === 'Escape') done(null); });
      const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) done(null); } },
        el('div.modal', { role: 'dialog', 'aria-label': title }, el('h2', { text: title }), f,
          el('div.btn-row.top-gap', {}, el('button.btn.primary', { type: 'button', text: 'OK', onclick: () => f.value.trim() && done(f.value.trim()) }), el('button.btn', { type: 'button', text: 'Cancel', onclick: () => done(null) }))));
      document.body.append(back);
      f.focus(); f.select();
    });
  }

  // Numbers that count up to themselves as a page opens (tiles, big readings): the window's opening flourish.
  function countUp(root) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const n of root.querySelectorAll('.tile-num, .way-num, .lib-stat-num')) {
      if (n.dataset.counted) continue;
      n.dataset.counted = '1';
      const m = /^([^\d-]*)(-?\d+(?:\.\d+)?)(.*)$/s.exec(n.textContent);
      if (!m) continue;
      const target = Number(m[2]), dec = (m[2].split('.')[1] ?? '').length, t0 = performance.now();
      const step = (t) => {
        const k = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - k, 3);
        n.textContent = m[1] + (target * e).toFixed(dec) + m[3];
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }

  window.ui = { el, esc, rich, md, chart, ago, time, place, toast, action, toolChips, view, countUp, input };
})();
