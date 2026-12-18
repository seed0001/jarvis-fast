// Drawings for the setup window: the welcome picture, the map of how Jarvis works, and pictures of each Discord
// Developer Portal screen with the thing to click ringed. The portal pictures are drawn, not screenshots, so they stay
// clear and show only what matters; the words on them match Discord's own labels.

const F = 'font-family="Inter, Segoe UI, sans-serif"';
const ring = (x, y, w, h, r = 10) => `<rect class="pulse" x="${x - 5}" y="${y - 5}" width="${w + 10}" height="${h + 10}" rx="${r + 4}" fill="none" stroke="#7c3aed" stroke-width="3"/>`;
const blurple = '#5865f2';

// The Developer Portal's frame: its left menu with one entry lit, and a title.
function portal(active, title, body, { app = 'Jarvis' } = {}) {
  const items = ['General Information', 'Installation', 'OAuth2', 'Bot', 'Emojis', 'Webhooks', 'Rich Presence', 'App Testers'];
  const menu = items.map((t, i) => `<rect x="14" y="${86 + i * 34}" width="176" height="28" rx="6" fill="${t === active ? '#e8eaff' : 'none'}"/><text x="26" y="${105 + i * 34}" ${F} font-size="12.5" font-weight="${t === active ? 650 : 500}" fill="${t === active ? blurple : '#4e5468'}">${t}</text>`).join('');
  return `<svg viewBox="0 0 720 420" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${title}">
  <rect width="720" height="420" fill="#f7f8fb"/>
  <rect width="720" height="44" fill="#ffffff"/><rect y="44" width="720" height="1" fill="#e4e6ec"/>
  <circle cx="26" cy="22" r="11" fill="${blurple}"/><text x="44" y="27" ${F} font-size="13" font-weight="700" fill="#23262f">Discord Developer Portal</text>
  <rect x="0" y="45" width="204" height="375" fill="#ffffff"/><rect x="204" y="45" width="1" height="375" fill="#e4e6ec"/>
  <rect x="14" y="56" width="22" height="22" rx="6" fill="#d9dcff"/><text x="44" y="72" ${F} font-size="13" font-weight="650" fill="#23262f">${app}</text>
  ${menu}
  <text x="230" y="84" ${F} font-size="20" font-weight="700" fill="#23262f">${title}</text>
  ${body}
  </svg>`;
}

const field = (x, y, w, label, value, mono = false) => `<text x="${x}" y="${y}" ${F} font-size="10.5" font-weight="700" fill="#5c6070" letter-spacing="0.6">${label.toUpperCase()}</text>
  <rect x="${x}" y="${y + 8}" width="${w}" height="32" rx="6" fill="#fff" stroke="#d5d8e0"/><text x="${x + 12}" y="${y + 29}" font-family="${mono ? 'JetBrains Mono, Consolas, monospace' : 'Inter, sans-serif'}" font-size="12" fill="#2f3340">${value}</text>`;
const button = (x, y, w, text, fill = blurple, color = '#fff') => `<rect x="${x}" y="${y}" width="${w}" height="32" rx="6" fill="${fill}"/><text x="${x + w / 2}" y="${y + 21}" ${F} font-size="12.5" font-weight="650" fill="${color}" text-anchor="middle">${text}</text>`;
const toggle = (x, y, on) => `<rect x="${x}" y="${y}" width="40" height="24" rx="12" fill="${on ? '#23a55a' : '#80848e'}"/><circle cx="${on ? x + 28 : x + 12}" cy="${y + 12}" r="9" fill="#fff"/>`;

export const DISCORD_ART = {
  newApp: `<svg viewBox="0 0 720 420" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Applications page with the New Application button">
  <rect width="720" height="420" fill="#f7f8fb"/>
  <rect width="720" height="44" fill="#fff"/><rect y="44" width="720" height="1" fill="#e4e6ec"/>
  <circle cx="26" cy="22" r="11" fill="${blurple}"/><text x="44" y="27" ${F} font-size="13" font-weight="700" fill="#23262f">Discord Developer Portal</text>
  <text x="40" y="100" ${F} font-size="24" font-weight="700" fill="#23262f">Applications</text>
  <text x="40" y="124" ${F} font-size="13" fill="#5c6070">Develop apps to customize and extend Discord for millions of users.</text>
  ${button(560, 78, 130, 'New Application')}${ring(560, 78, 130, 32, 6)}
  <text x="40" y="176" ${F} font-size="12" font-weight="700" fill="#5c6070" letter-spacing="0.6">MY APPLICATIONS</text>
  <rect x="40" y="192" width="140" height="160" rx="10" fill="#fff" stroke="#e4e6ec"/><rect x="62" y="210" width="96" height="96" rx="20" fill="#eceefe"/><text x="110" y="334" ${F} font-size="12" fill="#5c6070" text-anchor="middle">(your apps)</text>
  </svg>`,

  nameApp: `<svg viewBox="0 0 720 420" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Create an application dialog">
  <rect width="720" height="420" fill="#4b4f5c"/>
  <rect x="190" y="70" width="340" height="280" rx="12" fill="#fff"/>
  <text x="360" y="112" ${F} font-size="19" font-weight="700" fill="#23262f" text-anchor="middle">Create an application</text>
  ${field(214, 140, 292, 'Name', 'Jarvis')}
  <rect x="214" y="206" width="16" height="16" rx="4" fill="${blurple}"/><path d="M218 214l3 3 5-6" stroke="#fff" stroke-width="2" fill="none"/>
  <text x="238" y="219" ${F} font-size="11.5" fill="#4e5468">I agree to the Developer Terms of Service and</text><text x="238" y="234" ${F} font-size="11.5" fill="#4e5468">Developer Policy.</text>
  ${button(404, 292, 102, 'Create')}${ring(404, 292, 102, 32, 6)}
  <text x="330" y="313" ${F} font-size="12.5" fill="#4e5468" text-anchor="middle">Cancel</text>
  </svg>`,

  token: portal('Bot', 'Bot', `
  <text x="230" y="110" ${F} font-size="13" fill="#5c6070">Bring your app to life on Discord with a Bot user.</text>
  <rect x="230" y="128" width="64" height="64" rx="32" fill="#d9dcff"/>
  ${field(310, 132, 230, 'Username', 'Jarvis')}
  <text x="230" y="226" ${F} font-size="10.5" font-weight="700" fill="#5c6070" letter-spacing="0.6">TOKEN</text>
  <text x="230" y="246" ${F} font-size="12.5" fill="#5c6070">For security purposes, tokens can only be viewed once, when created.</text>
  ${button(230, 258, 110, 'Reset Token')}${ring(230, 258, 110, 32, 6)}
  <rect x="230" y="306" width="460" height="74" rx="8" fill="#eceefe"/>
  <text x="246" y="330" ${F} font-size="12" fill="#3c4290">After Reset Token (and "Yes, do it!"), the new token appears here once,</text>
  <text x="246" y="348" ${F} font-size="12" fill="#3c4290">with a Copy button. Copy it, then paste it into the setup window.</text>
  <text x="246" y="368" font-family="JetBrains Mono, Consolas, monospace" font-size="11.5" fill="#3c4290">MTI3NDk…  [ Copy ]</text>`),

  intents: portal('Bot', 'Bot', `
  <text x="230" y="112" ${F} font-size="13" font-weight="700" fill="#23262f">Privileged Gateway Intents</text>
  <text x="230" y="132" ${F} font-size="12" fill="#5c6070">Further down the Bot page. Turn on the two switches ringed below, then Save Changes.</text>
  <rect x="230" y="148" width="460" height="56" rx="8" fill="#fff" stroke="#e4e6ec"/><text x="246" y="172" ${F} font-size="13" font-weight="650" fill="#23262f">Presence Intent</text><text x="246" y="190" ${F} font-size="11" fill="#80848e">Not needed</text>${toggle(632, 164, false)}
  <rect x="230" y="212" width="460" height="56" rx="8" fill="#fff" stroke="#e4e6ec"/><text x="246" y="236" ${F} font-size="13" font-weight="650" fill="#23262f">Server Members Intent</text><text x="246" y="254" ${F} font-size="11" fill="#5c6070">Lets him know who is in your server</text>${toggle(632, 228, true)}${ring(632, 228, 40, 24, 12)}
  <rect x="230" y="276" width="460" height="56" rx="8" fill="#fff" stroke="#e4e6ec"/><text x="246" y="300" ${F} font-size="13" font-weight="650" fill="#23262f">Message Content Intent</text><text x="246" y="318" ${F} font-size="11" fill="#5c6070">Lets him read what people write</text>${toggle(632, 292, true)}${ring(632, 292, 40, 24, 12)}
  ${button(580, 352, 110, 'Save Changes', '#23a55a')}${ring(580, 352, 110, 32, 6)}`),

  authorize: `<svg viewBox="0 0 720 420" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Discord's Add to server page">
  <rect width="720" height="420" fill="#4b4f5c"/>
  <rect x="200" y="26" width="320" height="368" rx="12" fill="#fff"/>
  <circle cx="330" cy="68" r="22" fill="#d9dcff"/><circle cx="390" cy="68" r="22" fill="${blurple}"/>
  <text x="360" y="118" ${F} font-size="12" fill="#5c6070" text-anchor="middle">An external application</text>
  <text x="360" y="140" ${F} font-size="18" font-weight="700" fill="#23262f" text-anchor="middle">Jarvis</text>
  <text x="360" y="158" ${F} font-size="12" fill="#5c6070" text-anchor="middle">wants to access your Discord account</text>
  <text x="224" y="190" ${F} font-size="10.5" font-weight="700" fill="#5c6070" letter-spacing="0.6">ADD TO SERVER:</text>
  <rect x="224" y="198" width="272" height="36" rx="6" fill="#fff" stroke="${blurple}" stroke-width="1.5"/><text x="238" y="221" ${F} font-size="12.5" fill="#23262f">Your server</text><path d="M478 212l5 5 5-5" stroke="#5c6070" stroke-width="1.8" fill="none"/>
  ${ring(224, 198, 272, 36, 6)}
  <text x="224" y="256" ${F} font-size="11.5" fill="#5c6070">Pick the server you want him in. You need the</text>
  <text x="224" y="272" ${F} font-size="11.5" fill="#5c6070">Manage Server permission there (owners have it).</text>
  ${button(404, 342, 92, 'Continue')}${ring(404, 342, 92, 32, 6)}
  <text x="360" y="363" ${F} font-size="12.5" fill="#4e5468" text-anchor="end">Cancel</text>
  </svg>`,
};

// The map of Jarvis: what each part is and how a line travels through him.
export const TOUR_NODES = [
  { id: 'you', x: 30, y: 150, w: 130, h: 64, title: 'You', sub: 'Discord, text and voice' },
  { id: 'discord', x: 200, y: 150, w: 130, h: 64, title: 'Discord', sub: 'your server, DMs, calls' },
  { id: 'core', x: 380, y: 140, w: 170, h: 84, title: 'Jarvis', sub: 'running on this PC' },
  { id: 'brain', x: 610, y: 20, w: 150, h: 58, title: 'Brain', sub: 'OpenRouter' },
  { id: 'ears', x: 610, y: 90, w: 150, h: 58, title: 'Ears', sub: 'Groq Whisper + local' },
  { id: 'voice', x: 610, y: 160, w: 150, h: 58, title: 'Voice', sub: 'Microsoft or Fish' },
  { id: 'memory', x: 610, y: 230, w: 150, h: 58, title: 'Memory', sub: 'on this PC' },
  { id: 'hands', x: 610, y: 300, w: 150, h: 58, title: 'Hands', sub: 'tools, PC, screen, web' },
  { id: 'gate', x: 380, y: 280, w: 170, h: 58, title: 'Permission gate', sub: 'asks before changes' },
  { id: 'window', x: 200, y: 290, w: 130, h: 58, title: 'Window', sub: 'his desktop app' },
  { id: 'updates', x: 380, y: 20, w: 170, h: 58, title: 'Updates', sub: 'new releases, one click' },
];
const LINKS = [['you', 'discord'], ['discord', 'core'], ['core', 'brain'], ['core', 'ears'], ['core', 'voice'], ['core', 'memory'], ['core', 'hands'], ['core', 'gate'], ['core', 'window'], ['core', 'updates']];
export function tourSvg() {
  const by = Object.fromEntries(TOUR_NODES.map((n) => [n.id, n]));
  const c = (n) => [n.x + n.w / 2, n.y + n.h / 2];
  const links = LINKS.map(([a, b]) => { const [x1, y1] = c(by[a]); const [x2, y2] = c(by[b]); const mx = (x1 + x2) / 2; return `<path class="dlink" d="M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}"/>`; }).join('');
  const nodes = TOUR_NODES.map((n) => `<g class="dnode" data-id="${n.id}" tabindex="0" role="button" aria-label="${n.title}">
    <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="12"/>
    ${n.id === 'core' ? `<rect class="core-bg" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="12"/>` : ''}
    <text class="${n.id === 'core' ? 'core-title' : ''}" x="${n.x + n.w / 2}" y="${n.y + n.h / 2 - 2}" text-anchor="middle">${n.title}</text>
    <text class="sub${n.id === 'core' ? ' core-sub' : ''}" x="${n.x + n.w / 2}" y="${n.y + n.h / 2 + 15}" text-anchor="middle">${n.sub}</text></g>`).join('');
  return `<svg viewBox="0 0 790 370" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2563eb"/><stop offset="0.55" stop-color="#7c3aed"/><stop offset="1" stop-color="#db2777"/></linearGradient></defs>${links}${nodes}</svg>`;
}

export const HERO = `<svg viewBox="0 0 360 360" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs><linearGradient id="hg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2563eb"/><stop offset="0.55" stop-color="#7c3aed"/><stop offset="1" stop-color="#db2777"/></linearGradient>
  <radialGradient id="hr" cx="0.5" cy="0.5" r="0.5"><stop offset="0.6" stop-color="#7c3aed" stop-opacity="0.18"/><stop offset="1" stop-color="#7c3aed" stop-opacity="0"/></radialGradient></defs>
  <circle cx="180" cy="180" r="176" fill="url(#hr)"/>
  <circle cx="180" cy="180" r="118" fill="none" stroke="url(#hg)" stroke-width="2" stroke-dasharray="4 10"><animateTransform attributeName="transform" type="rotate" from="0 180 180" to="360 180 180" dur="40s" repeatCount="indefinite"/></circle>
  <circle cx="180" cy="180" r="148" fill="none" stroke="#c4b5fd" stroke-width="1.2" stroke-dasharray="2 14"><animateTransform attributeName="transform" type="rotate" from="360 180 180" to="0 180 180" dur="60s" repeatCount="indefinite"/></circle>
  <circle cx="180" cy="180" r="82" fill="url(#hg)"><animate attributeName="r" values="80;86;80" dur="3.2s" repeatCount="indefinite"/></circle>
  <text x="180" y="200" text-anchor="middle" font-family="Space Grotesk, sans-serif" font-size="58" font-weight="700" fill="#fff">J</text>
  <g fill="#fff" stroke="url(#hg)" stroke-width="2">
    <circle cx="62" cy="120" r="16"/><circle cx="300" cy="96" r="13"/><circle cx="318" cy="250" r="16"/><circle cx="70" cy="268" r="12"/>
  </g>
</svg>`;

// Icons for the models page.
export const ICONS = {
  ear: '<svg viewBox="0 0 24 24"><path d="M7 9a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-5 2"/><path d="M10 9a2 2 0 0 1 4 0"/></svg>',
  brain: '<svg viewBox="0 0 24 24"><path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V5a3 3 0 0 0-3-1z"/><path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1"/></svg>',
  window: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/></svg>',
  cursor: '<svg viewBox="0 0 24 24"><path d="M5 3l13 7-6 2-2 6z"/><path d="M13 13l5 5"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
  music: '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
  google: '<svg viewBox="0 0 24 24"><path d="M20 12.2c0-.6-.1-1.2-.2-1.7H12v3.3h4.5a3.9 3.9 0 0 1-1.7 2.5v2.1h2.7c1.6-1.5 2.5-3.6 2.5-6.2z"/><path d="M12 20.5c2.3 0 4.2-.8 5.5-2.1l-2.7-2.1a5 5 0 0 1-7.5-2.7H4.5v2.2A8.5 8.5 0 0 0 12 20.5z"/><path d="M7.3 13.6a5 5 0 0 1 0-3.2V8.2H4.5a8.5 8.5 0 0 0 0 7.6z"/><path d="M12 6.9c1.3 0 2.4.4 3.3 1.3l2.4-2.4A8.5 8.5 0 0 0 4.5 8.2l2.8 2.2A5 5 0 0 1 12 6.9z"/></svg>',
  github: '<svg viewBox="0 0 24 24"><path d="M9 19c-4 1.3-4-2-6-2.5M15 21v-3.5a3 3 0 0 0-.8-2.3c2.7-.3 5.5-1.3 5.5-6a4.7 4.7 0 0 0-1.3-3.2 4.3 4.3 0 0 0-.1-3.2s-1-.3-3.4 1.3a11.6 11.6 0 0 0-6 0C6.5 2.5 5.5 2.8 5.5 2.8a4.3 4.3 0 0 0-.1 3.2A4.7 4.7 0 0 0 4 9.2c0 4.7 2.8 5.7 5.5 6a3 3 0 0 0-.8 2.3V21"/></svg>',
  plan: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
  gauge: '<svg viewBox="0 0 24 24"><path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4-5"/></svg>',
};
