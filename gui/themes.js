// The window's themes (Travis, 2026-12-17: "I don't really like the rainbow color ... make it masculine colors along
// with almost like a industrial theme. Make 5 or 6 different themes that we can choose between and then customize
// each theme"). Fifteen themes now; each one's own settings are kept apart, so changing Blueprint never touches Gunmetal:
//   accent and second accent, the background texture and what moves on it, how fast, how much glow, how strong the
//   texture, how see-through the panels, corner rounding, the heading font, hazard stripes, rivets, tilt, area colours
//   (each area its own colour) and song colours (the music in each song's own colours instead of the theme's).
// Saved in localStorage ('jarvis-themes'). window.theme: list, current, pick(id), set(key, value), reset(id),
// settings(id), palette(), songColors(hash), on(fn). The look is applied as CSS variables and data- attributes on
// <html>; skin.css, music.css and style.css read them; backdrop.js draws the moving part.
(() => {
  // mode: dark or light.
  // texture, drawn on a canvas at the screen's resolution (textures.js): machined | weave | tread | grille | hull |
  //   drafting | circuit | hex | topo | stars | radar | waves; or one of the first CSS patterns (skin.css): brushed |
  //   diamond | carbon | blueprint | plates | concrete | none.
  // motion (backdrop.js): network | scan | sparks | drift | rain | radar | flow | traffic | warp | tide | hexpulse | none.
  // frame, round each card (detail.css): brackets | hud | cut | rails | bevel | none. scanlines: fine lines over the window.
  // 2026-12-18 (Travis: "all the themes need much more detail, and we need more themes. The olive one is just
  // stupid"): Olive Drab is gone, the other five moved onto drawn textures and a frame each, and ten were added.
  const THEMES = [
    { id: 'gunmetal', name: 'Gunmetal', note: 'Dark hull plating with seams, bolts and stencils; steel-blue light.',
      mode: 'dark', bg: '#16191d', panel: '#20242a', line: '#353b44', text: '#e7e9ec', text2: '#9aa3ae',
      accent: '#5b8db8', accent2: '#9db9d3', good: '#4caf7a', bad: '#e05252', warn: '#d6b24a',
      texture: 'hull', motion: 'network', speed: 1, glow: 0.35, grain: 0.85, glass: 0.35, corners: 6, font: 'grotesk', stripes: false, rivets: true, frame: 'bevel' },
    { id: 'blueprint', name: 'Blueprint', note: 'A drafting sheet: dimensioned parts, centre lines, a title block. White-cyan linework.',
      mode: 'dark', bg: '#0a1830', panel: '#0f2240', line: '#21406a', text: '#e2eefc', text2: '#8eaacb',
      accent: '#4fb3ff', accent2: '#bfe3ff', good: '#4fd1a5', bad: '#ff6b7a', warn: '#ffd166',
      texture: 'drafting', motion: 'scan', speed: 1, glow: 0.45, grain: 0.9, glass: 0.3, corners: 2, font: 'mono', stripes: false, rivets: false, frame: 'brackets' },
    { id: 'carbon', name: 'Carbon', note: 'Woven carbon fibre under clear coat, racing red, cut corners.',
      mode: 'dark', bg: '#0c0d0e', panel: '#16181a', line: '#2b2e32', text: '#efefef', text2: '#9b9ea3',
      accent: '#d32f2f', accent2: '#ff8a8a', good: '#43a047', bad: '#ff5252', warn: '#e0c341',
      texture: 'weave', motion: 'sparks', speed: 1, glow: 0.4, grain: 0.8, glass: 0.25, corners: 4, font: 'grotesk', stripes: false, rivets: false, frame: 'cut' },
    { id: 'hazard', name: 'Hazard', note: 'Black tread plate, safety yellow, a light running the rails.',
      mode: 'dark', bg: '#121212', panel: '#1c1c1c', line: '#323232', text: '#f2f2f2', text2: '#a3a3a3',
      accent: '#f2c40c', accent2: '#fff08a', good: '#5cb85c', bad: '#ff5050', warn: '#f2c40c',
      texture: 'tread', motion: 'scan', speed: 1.1, glow: 0.3, grain: 0.85, glass: 0.15, corners: 2, font: 'grotesk', stripes: true, rivets: false, frame: 'rails' },
    { id: 'reactor', name: 'Reactor', note: 'A honeycomb core in the blue of a reactor pool; rings of light pass through the cells.',
      mode: 'dark', bg: '#060b10', panel: '#0d151d', line: '#1e3040', text: '#e6f6fb', text2: '#8aa6b5',
      accent: '#22d3ee', accent2: '#a5f3fc', good: '#4ade80', bad: '#ff6b6b', warn: '#f2d15c',
      texture: 'hex', motion: 'hexpulse', speed: 1, glow: 0.6, grain: 0.85, glass: 0.3, corners: 4, font: 'grotesk', stripes: false, rivets: false, frame: 'cut' },
    { id: 'circuit', name: 'Circuit', note: 'A circuit board: traces, pads and chips, with signals running the routes.',
      mode: 'dark', bg: '#07110d', panel: '#0d1b15', line: '#1d3a2c', text: '#e3f6ea', text2: '#8bb09b',
      accent: '#34d399', accent2: '#a7f3d0', good: '#4ade80', bad: '#ff6b6b', warn: '#f2d15c',
      texture: 'circuit', motion: 'traffic', speed: 1, glow: 0.45, grain: 0.9, glass: 0.3, corners: 3, font: 'mono', stripes: false, rivets: false, frame: 'brackets' },
    { id: 'abyss', name: 'Deep Sea', note: 'Sea-floor isolines and soundings in teal; swells cross and lights rise through the water.',
      mode: 'dark', bg: '#04121a', panel: '#0a1f2b', line: '#17384a', text: '#dff3f5', text2: '#86aab3',
      accent: '#19c3b1', accent2: '#8fe9df', good: '#4ade80', bad: '#ff6b6b', warn: '#f2d15c',
      texture: 'waves', motion: 'tide', speed: 0.9, glow: 0.5, grain: 0.85, glass: 0.4, corners: 10, font: 'grotesk', stripes: false, rivets: false, frame: 'rails' },
    { id: 'orbital', name: 'Orbital', note: 'Deep space: thousands of stars and thin gas, drifting past; a shooting star for each thing they do.',
      mode: 'dark', bg: '#04060c', panel: '#0b101b', line: '#1f2a40', text: '#eaf0fb', text2: '#8f9db6',
      accent: '#7fb2ff', accent2: '#d6e6ff', good: '#4ade80', bad: '#ff6b6b', warn: '#f2d15c',
      texture: 'stars', motion: 'warp', speed: 1, glow: 0.5, grain: 1, glass: 0.45, corners: 12, font: 'grotesk', stripes: false, rivets: false, frame: 'hud' },
    { id: 'sonar', name: 'Sonar', note: 'A radar scope in phosphor green: range rings, bearings, a sweeping arm and contacts.',
      mode: 'dark', bg: '#070c07', panel: '#0e160d', line: '#233420', text: '#e6f5d9', text2: '#93ad85',
      accent: '#a3e635', accent2: '#d9f99d', good: '#4ade80', bad: '#ff6b6b', warn: '#f2d15c',
      texture: 'radar', motion: 'radar', speed: 1, glow: 0.5, grain: 0.85, glass: 0.25, corners: 2, font: 'mono', stripes: false, rivets: false, frame: 'hud', scanlines: true },
    { id: 'mainframe', name: 'Mainframe', note: 'A machine-room grille in electric blue, data falling down the screen, scan lines.',
      mode: 'dark', bg: '#05070e', panel: '#0b1020', line: '#1c2748', text: '#e4ebff', text2: '#8b98c0',
      accent: '#4f8cff', accent2: '#a9c5ff', good: '#4ade80', bad: '#ff6b6b', warn: '#f2d15c',
      texture: 'grille', motion: 'rain', speed: 1, glow: 0.45, grain: 0.8, glass: 0.3, corners: 0, font: 'mono', stripes: false, rivets: false, frame: 'brackets', scanlines: true },
    { id: 'stealth', name: 'Stealth', note: 'Matte black machined metal with silver light; currents of fine lines.',
      mode: 'dark', bg: '#0a0a0b', panel: '#141416', line: '#2a2a2e', text: '#f1f1f2', text2: '#9a9aa0',
      accent: '#c9ced6', accent2: '#ffffff', good: '#5cb85c', bad: '#ff5252', warn: '#e0c341',
      texture: 'machined', motion: 'flow', speed: 0.9, glow: 0.2, grain: 0.8, glass: 0.2, corners: 2, font: 'inter', stripes: false, rivets: false, frame: 'bevel' },
    { id: 'aluminum', name: 'Machined Aluminum', note: 'Light machined metal with swirl marks, navy steel. For daytime.',
      mode: 'light', bg: '#d7dbe0', panel: '#eceef1', line: '#c1c7cf', text: '#1c2128', text2: '#56606b',
      accent: '#2f4f6f', accent2: '#5c7fa3', good: '#2e7d4f', bad: '#c0392b', warn: '#8a6d1a',
      texture: 'machined', motion: 'network', speed: 0.8, glow: 0.2, grain: 0.7, glass: 0.3, corners: 5, font: 'grotesk', stripes: false, rivets: true, frame: 'bevel' },
    { id: 'titanium', name: 'Titanium', note: 'Light hull plating with seams and bolts, deep teal, signals on the routes. For daytime.',
      mode: 'light', bg: '#d9dcde', panel: '#eef0f1', line: '#c2c7ca', text: '#1a1f22', text2: '#565f66',
      accent: '#0f766e', accent2: '#2aa198', good: '#2e7d4f', bad: '#c0392b', warn: '#8a6d1a',
      texture: 'hull', motion: 'traffic', speed: 0.9, glow: 0.2, grain: 0.75, glass: 0.3, corners: 4, font: 'grotesk', stripes: false, rivets: true, frame: 'rails' },
    { id: 'survey', name: 'Survey', note: 'A paper survey map: contour lines, spot heights and grid crosses, in deep green. For daytime.',
      mode: 'light', bg: '#e3e7e1', panel: '#f3f5f1', line: '#c3cac1', text: '#1d2622', text2: '#55635b',
      accent: '#1f6f5c', accent2: '#3f9c86', good: '#2e7d4f', bad: '#c0392b', warn: '#8a6d1a',
      texture: 'topo', motion: 'flow', speed: 0.8, glow: 0.2, grain: 0.85, glass: 0.3, corners: 3, font: 'mono', stripes: false, rivets: false, frame: 'brackets' },
    { id: 'arctic', name: 'Arctic', note: 'Ice white and glacier blue over a crystal lattice, with a slow snowfall. For daytime.',
      mode: 'light', bg: '#dde8f1', panel: '#f1f6fb', line: '#bdcfdf', text: '#142333', text2: '#4d6278',
      accent: '#0b6fb8', accent2: '#4aa3df', good: '#2e7d4f', bad: '#c0392b', warn: '#8a6d1a',
      texture: 'hex', motion: 'drift', speed: 0.8, glow: 0.3, grain: 0.75, glass: 0.4, corners: 10, font: 'grotesk', stripes: false, rivets: false, frame: 'hud' },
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
    texture: { label: 'Texture', type: 'pick', values: {
      machined: 'Machined metal', weave: 'Carbon weave', tread: 'Tread plate', grille: 'Grille', hull: 'Hull plating', drafting: 'Drafting sheet',
      circuit: 'Circuit board', hex: 'Honeycomb', topo: 'Survey contours', stars: 'Starfield', radar: 'Radar scope', waves: 'Sea-floor lines',
      brushed: 'Brushed (simple)', diamond: 'Diamond (simple)', carbon: 'Carbon (simple)', blueprint: 'Grid (simple)', plates: 'Plates (simple)', concrete: 'Concrete', none: 'Plain' } },
    motion: { label: 'Moving background', type: 'pick', values: {
      network: 'Signal network', scan: 'Scanner sweep', sparks: 'Sparks', drift: 'Slow drift', rain: 'Data rain', radar: 'Radar arm', flow: 'Currents',
      traffic: 'Signals on routes', warp: 'Star drift', tide: 'Swells', hexpulse: 'Cell rings', none: 'Still' } },
    frame: { label: 'Card frame', type: 'pick', values: { brackets: 'Corner brackets', hud: 'Four corners and ticks', cut: 'Cut corners', rails: 'Lit rail', bevel: 'Bevelled plate', none: 'Plain' } },
    scanlines: { label: 'Scan lines', type: 'toggle' },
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
  const COMMON = { tilt: true, areaColours: false, songColours: false, frame: 'brackets', scanlines: false };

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
      frame: s.frame, scanlines: s.scanlines ? 'on' : 'off',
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
