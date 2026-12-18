// The window's themes (Travis, 2026-12-17: "I don't really like the rainbow color ... make it masculine colors along
// with almost like a industrial theme. Make 5 or 6 different themes that we can choose between and then customize
// each theme"). Six themes; each one's own settings are kept apart, so changing Blueprint never touches Gunmetal:
//   accent and second accent, the background texture and what moves on it, how fast, how much glow, how strong the
//   texture, how see-through the panels, corner rounding, the heading font, hazard stripes, rivets, tilt, area colours
//   (each area its own colour) and song colours (the music in each song's own colours instead of the theme's).
// Saved in localStorage ('jarvis-themes'). window.theme: list, current, pick(id), set(key, value), reset(id),
// settings(id), palette(), songColors(hash), on(fn). The look is applied as CSS variables and data- attributes on
// <html>; skin.css, music.css and style.css read them; backdrop.js draws the moving part.
(() => {
  // mode: dark or light. texture: brushed | diamond | carbon | blueprint | plates | concrete | none.
  // motion: network | scan | sparks | drift | none.
  const THEMES = [
    { id: 'gunmetal', name: 'Gunmetal', note: 'Dark machined steel, steel-blue light.',
      mode: 'dark', bg: '#16191d', panel: '#20242a', line: '#353b44', text: '#e7e9ec', text2: '#9aa3ae',
      accent: '#5b8db8', accent2: '#9db9d3', good: '#4caf7a', bad: '#e05252', warn: '#d6b24a',
      texture: 'brushed', motion: 'network', speed: 1, glow: 0.35, grain: 0.55, glass: 0.35, corners: 6, font: 'grotesk', stripes: false, rivets: true },
    { id: 'blueprint', name: 'Blueprint', note: 'Drafting-table navy, white-cyan linework.',
      mode: 'dark', bg: '#0a1830', panel: '#0f2240', line: '#21406a', text: '#e2eefc', text2: '#8eaacb',
      accent: '#4fb3ff', accent2: '#bfe3ff', good: '#4fd1a5', bad: '#ff6b7a', warn: '#ffd166',
      texture: 'blueprint', motion: 'scan', speed: 1, glow: 0.45, grain: 0.7, glass: 0.3, corners: 2, font: 'mono', stripes: false, rivets: false },
    { id: 'carbon', name: 'Carbon', note: 'Carbon-fibre black, racing red.',
      mode: 'dark', bg: '#0c0d0e', panel: '#16181a', line: '#2b2e32', text: '#efefef', text2: '#9b9ea3',
      accent: '#d32f2f', accent2: '#ff8a8a', good: '#43a047', bad: '#ff5252', warn: '#e0c341',
      texture: 'carbon', motion: 'sparks', speed: 1, glow: 0.4, grain: 0.75, glass: 0.25, corners: 4, font: 'grotesk', stripes: false, rivets: false },
    { id: 'olive', name: 'Olive Drab', note: 'Field-issue olive and khaki, riveted plate.',
      mode: 'dark', bg: '#1a1d15', panel: '#242820', line: '#3b4131', text: '#e6e8da', text2: '#a5aa90',
      accent: '#8f9f5c', accent2: '#c8b98a', good: '#7fb069', bad: '#d9534f', warn: '#d8c25a',
      texture: 'plates', motion: 'drift', speed: 0.7, glow: 0.25, grain: 0.6, glass: 0.2, corners: 3, font: 'mono', stripes: false, rivets: true },
    { id: 'hazard', name: 'Hazard', note: 'Black diamond plate, safety yellow.',
      mode: 'dark', bg: '#121212', panel: '#1c1c1c', line: '#323232', text: '#f2f2f2', text2: '#a3a3a3',
      accent: '#f2c40c', accent2: '#fff08a', good: '#5cb85c', bad: '#ff5050', warn: '#f2c40c',
      texture: 'diamond', motion: 'scan', speed: 1.1, glow: 0.3, grain: 0.7, glass: 0.15, corners: 2, font: 'grotesk', stripes: true, rivets: false },
    { id: 'aluminum', name: 'Machined Aluminum', note: 'Light brushed metal, navy steel. For daytime.',
      mode: 'light', bg: '#d7dbe0', panel: '#eceef1', line: '#c1c7cf', text: '#1c2128', text2: '#56606b',
      accent: '#2f4f6f', accent2: '#5c7fa3', good: '#2e7d4f', bad: '#c0392b', warn: '#8a6d1a',
      texture: 'brushed', motion: 'network', speed: 0.8, glow: 0.2, grain: 0.5, glass: 0.3, corners: 5, font: 'grotesk', stripes: false, rivets: true },
  ];
  const FONTS = {
    grotesk: '"Space Grotesk", "Inter", sans-serif',
    mono: '"JetBrains Mono", "Cascadia Mono", monospace',
    inter: '"Inter", "Segoe UI", sans-serif',
  };
  // What each theme lets you change (and the Settings / Look page shows).
  const OPTIONS = {
    accent: { label: 'Accent', type: 'color' },
    accent2: { label: 'Second accent', type: 'color' },
    bg: { label: 'Background', type: 'color' },
    panel: { label: 'Panels', type: 'color' },
    texture: { label: 'Texture', type: 'pick', values: { brushed: 'Brushed metal', diamond: 'Diamond plate', carbon: 'Carbon fibre', blueprint: 'Blueprint grid', plates: 'Riveted plates', concrete: 'Concrete', none: 'Plain' } },
    motion: { label: 'Moving background', type: 'pick', values: { network: 'Signal network', scan: 'Scanner sweep', sparks: 'Sparks', drift: 'Slow drift', none: 'Still' } },
    speed: { label: 'Motion speed', type: 'range', min: 0.2, max: 2.5, step: 0.1 },
    glow: { label: 'Glow', type: 'range', min: 0, max: 1, step: 0.05 },
    grain: { label: 'Texture strength', type: 'range', min: 0, max: 1, step: 0.05 },
    glass: { label: 'See-through panels', type: 'range', min: 0, max: 1, step: 0.05 },
    corners: { label: 'Corner rounding', type: 'range', min: 0, max: 16, step: 1, unit: 'px' },
    font: { label: 'Heading font', type: 'pick', values: { grotesk: 'Space Grotesk', mono: 'JetBrains Mono', inter: 'Inter' } },
    stripes: { label: 'Hazard stripes', type: 'toggle' },
    rivets: { label: 'Rivets on cards', type: 'toggle' },
    tilt: { label: 'Cards tilt to the mouse', type: 'toggle' },
    areaColours: { label: 'Each area its own colour', type: 'toggle' },
    songColours: { label: 'Songs in their own colours', type: 'toggle' },
  };
  const COMMON = { tilt: true, areaColours: false, songColours: false };

  const KEY = 'jarvis-themes';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };
  let saved = load();
  saved.current = THEMES.some((t) => t.id === saved.current) ? saved.current : 'gunmetal';
  saved.custom ??= {};
  const save = () => localStorage.setItem(KEY, JSON.stringify(saved));
  const listeners = new Set();

  const base = (id) => THEMES.find((t) => t.id === id) ?? THEMES[0];
  const settings = (id = saved.current) => ({ ...COMMON, ...base(id), ...(saved.custom[id] ?? {}) });

  // ---- colour helpers ----
  const rgb = (h) => { const n = parseInt(String(h).replace('#', '').padEnd(6, '0').slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const lum = (h) => { const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const hsl = (h) => {
    let [r, g, b] = rgb(h).map((v) => v / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l * 100];
    const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    const hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [hh * 60, s * 100, l * 100];
  };

  function apply() {
    const s = settings();
    const root = document.documentElement;
    const css = {
      '--bg': s.bg, '--panel': s.panel, '--line': s.line, '--text': s.text, '--text-2': s.text2,
      '--accent': s.accent, '--accent-2': s.accent2, '--good': s.good, '--bad': s.bad, '--warn': s.warn,
      '--on-accent': lum(s.accent) > 0.45 ? '#111418' : '#ffffff',
      '--glow': String(s.glow), '--grain': String(s.grain), '--glass-k': String(s.glass), '--speed': String(s.speed),
      '--r': `${s.corners}px`, '--font-display': FONTS[s.font] ?? FONTS.grotesk,
      // panels: solid at 0, half see-through at 1, frosted more the more you see through them
      '--glass': `rgba(${rgb(s.panel).join(',')},${(1 - s.glass * 0.5).toFixed(3)})`,
      '--glass-blur': `${(4 + s.glass * 16).toFixed(0)}px`,
    };
    for (const [k, v] of Object.entries(css)) root.style.setProperty(k, v);
    Object.assign(root.dataset, {
      theme: s.id, mode: s.mode, texture: s.texture, motion: s.motion,
      stripes: s.stripes ? 'on' : 'off', rivets: s.rivets ? 'on' : 'off', tilt: s.tilt ? 'on' : 'off',
      areas: s.areaColours ? 'on' : 'off', songs: s.songColours ? 'on' : 'off',
    });
    root.style.colorScheme = s.mode;
    for (const fn of listeners) { try { fn(s); } catch (err) { console.error(err); } }
  }

  // The music's colours in the theme: the accent family, each song a little lighter or darker than the next.
  function songColors(hash) {
    const s = settings();
    const [h1, s1] = hsl(s.accent), [h2, s2] = hsl(s.accent2);
    const k = (hash % 7) - 3; // -3..3
    const L = s.mode === 'dark' ? 44 : 40;
    const a = `hsl(${h1.toFixed(0)} ${Math.min(80, s1).toFixed(0)}% ${(L + k * 4).toFixed(0)}%)`;
    const b = `hsl(${h1.toFixed(0)} ${Math.min(60, s1 * 0.7).toFixed(0)}% ${(L - 18 + k * 2).toFixed(0)}%)`;
    const c = `hsl(${h2.toFixed(0)} ${Math.min(80, s2).toFixed(0)}% ${(72 + k * 2).toFixed(0)}%)`;
    return { a, b, c, hues: [h1, h1, h2] };
  }

  window.theme = {
    THEMES, OPTIONS, FONTS,
    list: () => THEMES.map((t) => settings(t.id)),
    current: () => settings(),
    settings,
    custom: (id = saved.current) => ({ ...(saved.custom[id] ?? {}) }),
    pick(id) { if (!THEMES.some((t) => t.id === id)) return; saved.current = id; save(); apply(); },
    set(key, value, id = saved.current) {
      if (!(key in OPTIONS)) return;
      const c = (saved.custom[id] ??= {});
      const def = { ...COMMON, ...base(id) }[key];
      if (value === def) delete c[key]; else c[key] = value;
      save();
      if (id === saved.current) apply();
    },
    reset(id = saved.current) { delete saved.custom[id]; save(); if (id === saved.current) apply(); },
    songColors,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  apply();
})();
