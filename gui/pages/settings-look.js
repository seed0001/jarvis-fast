// Settings / Look: the window's theme (themes.js). The six themes side by side, each a small picture of itself, the one
// in use marked; and everything about the theme in use, changed as you go: its colours, the texture and what moves on
// the background, how fast and how much glow, how see-through the panels are, the corners, the heading font, hazard
// stripes, rivets, tilt, each area its own colour, songs in their own colours. Each theme keeps its own changes; "Back
// to its own settings" undoes them for that theme only.
(() => {
  const { el, toast } = ui;
  const GROUPS = [
    ['Colours', ['accent', 'accent2', 'bg', 'panel']],
    ['Background', ['texture', 'motion', 'speed', 'glow', 'grain']],
    ['Panels and type', ['glass', 'corners', 'font', 'frame']],
    ['Details', ['scanlines', 'stripes', 'rivets', 'tilt', 'areaColours', 'songColours']],
  ];

  window.pages ??= {};
  window.pages['Settings/Look'] = {
    mount(root) {
      const T = window.theme;
      const wrap = el('div.grid');
      root.append(wrap);

      const themesBox = el('div.look-themes');
      const pickCard = el('section.card.wide', {}, el('h2', { text: 'Theme' }),
        el('p.hint', { text: 'Pick one. Each keeps its own changes, so you can tune every one and switch between them.' }), themesBox);
      const tuneTitle = el('h2');
      const tuneBox = el('div.look-groups');
      const resetBtn = el('button.btn', { type: 'button', text: 'Back to its own settings' });
      const tuneCard = el('section.card.wide', {}, el('div.look-head', {}, tuneTitle, resetBtn), tuneBox);
      wrap.append(pickCard, tuneCard);

      resetBtn.addEventListener('click', () => { const s = T.current(); T.reset(); toast(`${s.name}: back to its own settings.`); drawAll(); });

      function swatch(s) {
        const sw = el('div.look-swatch', { 'data-tex': s.texture, 'data-mode': s.mode, 'aria-hidden': 'true' });
        for (const [k, v] of Object.entries({ '--p-bg': s.bg, '--p-panel': s.panel, '--p-line': s.line, '--p-text': s.text, '--p-text2': s.text2, '--p-accent': s.accent, '--p-accent2': s.accent2, '--p-r': `${Math.min(s.corners, 8)}px` })) sw.style.setProperty(k, v);
        sw.append(
          el('div.sw-top', {}, el('i.sw-mark'), el('b'), el('b.short')),
          el('div.sw-body', {}, el('div.sw-side', {}, el('i.on'), el('i'), el('i'), el('i')),
            el('div.sw-main', {}, el('div.sw-card', {}, el('i.sw-h'), el('i.sw-l'), el('i.sw-l.short')), el('div.sw-card', {}, el('i.sw-h'), el('div.sw-bars', {}, ...[5, 8, 4, 9, 6, 7].map((h) => { const b = el('i'); b.style.setProperty('--h', h); return b; }))))),
        );
        if (s.stripes) sw.append(el('div.sw-stripes'));
        // a drawn texture (textures.js): the theme's own, painted small behind the picture
        if (window.textures?.names.includes(s.texture)) {
          const c = el('canvas.sw-tex');
          c.style.opacity = String(Math.min(1, s.grain + 0.15));
          const hex = (h) => { const n = parseInt(String(h).replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
          window.textures.paint(c, s.texture, { w: 320, h: 128, dpr: Math.min(2, devicePixelRatio || 1), light: s.mode === 'light', accent: hex(s.accent), accent2: hex(s.accent2), scale: 0.42 });
          sw.prepend(c);
        }
        sw.dataset.frame = s.frame;
        return sw;
      }

      function drawThemes() {
        const cur = T.current().id;
        themesBox.replaceChildren(...T.list().map((s, i) => {
          const changed = Object.keys(T.custom(s.id)).length;
          const b = el('button.look-theme', { type: 'button', 'aria-pressed': String(s.id === cur), 'aria-label': `${s.name} theme`, title: s.note },
            swatch(s),
            el('div.look-name', {}, el('span', { text: s.name }), s.id === cur ? el('span.tag.window', { text: 'In use' }) : null, changed ? el('span.tag', { text: `${changed} changed` }) : null),
            el('div.look-note', { text: s.note }));
          b.style.setProperty('--i', i);
          b.addEventListener('click', () => { if (s.id !== T.current().id) { T.pick(s.id); drawAll(); } });
          return b;
        }));
      }

      function control(key, s) {
        const o = T.OPTIONS[key];
        const changed = key in T.custom(s.id);
        const label = el('div.look-label', {}, el('span', { text: o.label }), changed ? el('span.look-changed', { title: `Changed from ${s.name}'s own` }) : null);
        let input;
        if (o.type === 'color') {
          input = el('div.look-color', {});
          const c = el('input', { type: 'color', value: s[key], 'aria-label': o.label });
          const v = el('code', { text: s[key] });
          c.addEventListener('input', () => { v.textContent = c.value; T.set(key, c.value); drawThemes(); });
          c.addEventListener('change', () => drawTune());
          input.append(c, v);
        } else if (o.type === 'pick') {
          input = el('div.chips.look-pick', { role: 'radiogroup', 'aria-label': o.label }, ...Object.entries(o.values).map(([val, name]) => {
            const b = el('button', { type: 'button', text: name, role: 'radio', 'aria-selected': String(s[key] === val), 'aria-checked': String(s[key] === val) });
            b.addEventListener('click', () => { T.set(key, val); drawAll(); });
            return b;
          }));
        } else if (o.type === 'range') {
          input = el('div.look-range');
          const r = el('input', { type: 'range', min: o.min, max: o.max, step: o.step, value: s[key], 'aria-label': o.label });
          const v = el('span.look-val', { text: fmt(s[key], o) });
          r.addEventListener('input', () => { v.textContent = fmt(Number(r.value), o); T.set(key, Number(r.value)); });
          r.addEventListener('change', () => drawTune());
          input.append(r, v);
        } else {
          input = el('label.look-switch');
          const c = el('input', { type: 'checkbox', checked: Boolean(s[key]), 'aria-label': o.label });
          c.checked = Boolean(s[key]);
          c.addEventListener('change', () => { T.set(key, c.checked); drawAll(); });
          input.append(c, el('span.look-knob'), el('span', { text: s[key] ? 'On' : 'Off' }));
        }
        return el('div.look-row', {}, label, input);
      }
      const fmt = (v, o) => (o.unit ? `${v}${o.unit}` : o.max <= 1 ? `${Math.round(v * 100)}%` : `${Number(v).toFixed(1)}×`);

      function drawTune() {
        const s = T.current();
        tuneTitle.textContent = `Customize ${s.name}`;
        resetBtn.disabled = !Object.keys(T.custom(s.id)).length;
        tuneBox.replaceChildren(...GROUPS.map(([name, keys]) => el('div.look-group', {}, el('h3', { text: name }), ...keys.map((k) => control(k, s)))));
      }
      function drawAll() { drawThemes(); drawTune(); }
      drawAll();
      return () => {};
    },
  };
})();
