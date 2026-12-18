// The window's touch effects (fx.css styles them):
//   - tilt and glare: cards, tiles and song cards lean a little toward the pointer, and a soft light follows it across
//     them (big cards barely lean; small tiles more),
//   - ripple: buttons, chips, the left areas and the page tabs give a ripple of the area's colour where they're clicked,
//   - rolling numbers: the big numbers (tiles, library stats) roll to their new value whenever it changes, not only as
//     the page opens (ui.countUp does that first count),
//   - page direction: ui.direction(from, to) tells fx.css which way the next page slides in (app.js calls it).
// Nothing here runs for anyone whose Windows asks for less motion.
(() => {
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- tilt and glare ----
  const TILT = '.card, .tiles .tile, .ways .way, .song-card, .pl-card, .alert, .status-card';
  let tilted = null, raf = 0, px = 0, py = 0;
  function apply() {
    raf = 0;
    const el = tilted;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (px - r.left) / r.width, y = (py - r.top) / r.height;
    const big = r.width * r.height > 160_000; // a wide card leans only a touch
    const max = big ? 1.2 : 6;
    el.style.setProperty('--rx', `${((0.5 - y) * max).toFixed(2)}deg`);
    el.style.setProperty('--ry', `${((x - 0.5) * max).toFixed(2)}deg`);
    el.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
    el.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`);
  }
  function leave(el) {
    if (!el) return;
    el.classList.remove('fx-tilt');
    el.style.removeProperty('--rx'); el.style.removeProperty('--ry');
  }
  document.addEventListener('pointermove', (e) => {
    if (reduce() || e.pointerType === 'touch') return;
    const el = e.target.closest?.(TILT);
    if (el !== tilted) { leave(tilted); tilted = el; el?.classList.add('fx-tilt'); }
    px = e.clientX; py = e.clientY;
    if (el && !raf) raf = requestAnimationFrame(apply);
  }, { passive: true });
  document.addEventListener('pointerleave', () => { leave(tilted); tilted = null; });

  // ---- ripple ----
  const RIPPLE = '.btn, .chip, .vbtn, .sidenav button, .topnav button, .ibtn, .chips button';
  document.addEventListener('pointerdown', (e) => {
    if (reduce() || e.button !== 0) return;
    const b = e.target.closest?.(RIPPLE);
    if (!b || b.disabled) return;
    const r = b.getBoundingClientRect();
    let box = b.querySelector(':scope > .fx-ripples');
    if (!box) { box = document.createElement('span'); box.className = 'fx-ripples'; box.setAttribute('aria-hidden', 'true'); b.append(box); }
    const d = Math.hypot(r.width, r.height) * 2;
    const dot = document.createElement('i');
    dot.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    box.append(dot);
    dot.addEventListener('animationend', () => dot.remove(), { once: true });
  });

  // ---- rolling numbers ----
  const NUMS = '.tile-num, .way-num, .lib-stat-num, .now-num';
  const was = new Map(); // a number's place (page, its label) -> its last value
  const parse = (s) => { const m = /^([^\d-]*)(-?[\d,]*\d(?:\.\d+)?)(.*)$/s.exec(String(s).trim()); return m ? { pre: m[1], n: Number(m[2].replace(/,/g, '')), dec: (m[2].split('.')[1] ?? '').length, comma: m[2].includes(','), post: m[3] } : null; };
  const fmt = (v, p) => { const s = v.toFixed(p.dec); return p.pre + (p.comma ? Number(s).toLocaleString('en-US', { minimumFractionDigits: p.dec, maximumFractionDigits: p.dec }) : s) + p.post; };
  const placeOf = (n) => {
    const box = n.closest('.tile, .way, .lib-stat, .card') ?? n.parentElement;
    const label = box?.querySelector('.tile-label, .way-name, .lib-stat-label, h2')?.textContent ?? '';
    return `${document.title}|${label}|${[...(box?.parentElement?.children ?? [])].indexOf(box)}`;
  };
  function roll(n, from, to) {
    if (n.dataset.rolling) return;
    n.dataset.rolling = '1';
    n.classList.remove('fx-rolled'); void n.offsetWidth; n.classList.add('fx-rolled');
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - k, 3);
      n.textContent = fmt(from.n + (to.n - from.n) * e, to);
      if (k < 1) requestAnimationFrame(step); else { n.textContent = fmt(to.n, to); delete n.dataset.rolling; was.set(placeOf(n), to.n); }
    };
    requestAnimationFrame(step);
  }
  function check(root) {
    for (const n of root.querySelectorAll(NUMS)) {
      if (n.dataset.rolling) continue;
      const p = parse(n.textContent);
      if (!p) continue;
      const key = placeOf(n);
      const before = was.get(key);
      if (before != null && before !== p.n && !reduce() && !document.querySelector('.page.entering')) roll(n, { ...p, n: before }, p);
      else was.set(key, p.n);
    }
  }
  let soon = 0;
  const page = () => document.getElementById('page');
  new MutationObserver(() => { if (!soon) soon = requestAnimationFrame(() => { soon = 0; if (page()) check(page()); }); })
    .observe(document.getElementById('page') ?? document.body, { childList: true, subtree: true, characterData: true });

  // ---- page direction ----
  // app.js: ui.direction(fromIndex, toIndex, axis) before a new page mounts: 'x' for pages of one area (the tabs run
  // across), 'y' for another area (the areas run down the left).
  window.ui.direction = (from, to, axis) => {
    const box = page();
    if (!box) return;
    box.dataset.dir = from === to ? 'none' : axis === 'x' ? (to > from ? 'left' : 'right') : (to > from ? 'up' : 'down');
  };
})();
