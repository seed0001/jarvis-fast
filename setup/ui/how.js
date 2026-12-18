// Step 3, "How they work": the whole system on one page. What happens to a message from start to finish, where each
// part runs, what the assistant can be asked to do, what keeps them in check, what it costs, and how they stay running.
// Everything here describes what the code does (src/reflex.js for the permission rules, setup/lib/keys.mjs for costs).

const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const I = {
  chat: svg('<path d="M4 5h16v11H9l-5 4z"/>'),
  ear: svg('<path d="M7 9a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-5 2"/><path d="M10 9a2 2 0 0 1 4 0"/>'),
  book: svg('<path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10M9 8h5"/>'),
  spark: svg('<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M18.5 16l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>'),
  hand: svg('<path d="M8 12V5a1.5 1.5 0 0 1 3 0v6V4a1.5 1.5 0 0 1 3 0v7V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7c-3 0-4.5-1.5-6-4l-1.500-3a1.500 1.500 0 0 1 2.600-1.400z"/>'),
  wave: svg('<path d="M4 10v4M8 6v12M12 9v6M16 4v16M20 10v4"/>'),
  save: svg('<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.700 3.100 3 7 3s7-1.300 7-3V6M5 12v6c0 1.700 3.100 3 7 3s7-1.300 7-3v-6"/>'),
  pc: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  cloud: svg('<path d="M7 18a4 4 0 0 1-.5-8 5.500 5.500 0 0 1 10.700 1.200A3.500 3.500 0 0 1 17 18z"/>'),
  discord: svg('<path d="M7 7c3-1.300 7-1.300 10 0l2 9c-1.500 1.200-3 1.800-4.500 2l-1-2M7 7l-2 9c1.500 1.200 3 1.800 4.500 2l1-2"/><path d="M9.500 12.500h.01M14.500 12.500h.01"/>'),
  terminal: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/>'),
  cursor: svg('<path d="M5 3l13 7-6 2-2 6z"/><path d="M13 13l5 5"/>'),
  search: svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.500-4.500"/>'),
  mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
  flow: svg('<rect x="3" y="3" width="6" height="6" rx="1.500"/><rect x="15" y="3" width="6" height="6" rx="1.500"/><rect x="9" y="15" width="6" height="6" rx="1.500"/><path d="M6 9v3h12V9M12 12v3"/>'),
  music: svg('<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'),
  gauge: svg('<path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4-5"/>'),
  shield: svg('<path d="M12 3l7 3v6c0 4.500-3 7.500-7 9-4-1.500-7-4.500-7-9V6z"/><path d="M9 12l2 2 4-4"/>'),
  eye: svg('<path d="M2 12s3.600-7 10-7 10 7 10 7-3.600 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>'),
  pen: svg('<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4"/>'),
  alert: svg('<path d="M12 3l9.500 17h-19z"/><path d="M12 10v4M12 17.500h.01"/>'),
  loop: svg('<path d="M3 12a9 9 0 0 1 15.500-6.200M21 12a9 9 0 0 1-15.500 6.200"/><path d="M19 2v4h-4M5 22v-4h4"/>'),
  up: svg('<path d="M12 20V6M6 11l6-6 6 6"/><path d="M5 20h14"/>'),
};

// The lists that say the assistant's name are built when the page is drawn, with the name the owner gave them (N: their
// name, or "Your assistant" before they have one).
const journey = (N) => [
  { icon: 'chat', where: 'discord', place: 'Discord', title: 'You say it',
    text: `Send them a DM, start a message with their name in a channel, or join a voice call and say "${N}, join me". Only you give them orders. Anyone else has to be approved by you first, and stays limited after that.` },
  { icon: 'ear', where: 'cloud', place: 'Cloud · Groq', title: 'They hear it', note: 'about 0.25 s a line',
    text: 'In a call, your speech is turned into text by Whisper on Groq. If Groq is busy or out of free time, a copy of Whisper on this PC takes over, so they never go deaf. Typed messages skip this step.' },
  { icon: 'book', where: 'pc', place: 'This PC', title: 'They gather what they know',
    text: 'Their personality, your rules, what they have learned about you and the recent conversation are pulled from their memory, which is a database on this PC.' },
  { icon: 'spark', where: 'cloud', place: 'Cloud · OpenRouter', title: 'They think',
    text: 'All of that goes to a language model through OpenRouter: DeepSeek V4 Flash unless you choose another. The answer streams back as it is written, and the model decides whether the job needs them to do something on the PC.' },
  { icon: 'hand', where: 'pc', place: 'This PC', title: 'They act',
    text: 'When the job calls for it they use their tools: run a command, open a file, search the web, work an app with the mouse. Every tool call passes the permission gate first and is written to their audit log.' },
  { icon: 'wave', where: 'discord', place: 'Discord', title: 'They answer',
    text: 'In text, the reply appears as it is written. In a call, they speak each sentence the moment it is finished, so they start talking quickly. Talk over them or say "stop" to cut them off.' },
  { icon: 'save', where: 'pc', place: 'This PC', title: 'They remember',
    text: 'The exchange is saved. In the background they file what mattered, let the rest fade and think over what is unfinished. None of that ever sits in front of a reply.' },
];

const PLACES = [
  { icon: 'pc', where: 'pc', title: 'On this PC', sub: 'Yours. Nothing here leaves unless a job needs it.', rows: [
    ['The program', 'OpenSteward, installed in this folder. If the assistant ever stops, it is back within seconds.'],
    ['Their memory', 'Every conversation and everything they have learned, in data/memory.db.'],
    ['Settings and logs', 'Your keys, their personality, your rules and the audit log of everything they do.'],
    ['Local models (optional)', 'A backup ear, memory search, screen control and music, on your own hardware.'],
    ['Their window (optional)', 'A desktop app: alerts, your day, PC readings, music, memory and settings.'],
  ] },
  { icon: 'cloud', where: 'cloud', title: 'In the cloud', sub: 'Services reached with your own keys. Each gets only what its job needs.', rows: [
    ['OpenRouter', 'Writes their replies. It receives the conversation.'],
    ['Groq', 'Turns speech into text. It receives the audio of a call.'],
    ['Microsoft voices', 'Free neural voices, no key. Microsoft receives the words your assistant speaks.'],
    ['Fish Audio (optional)', 'Thousands of character voices, or a clone of a voice you own.'],
    ['Tavily (optional)', 'Web search. It receives the search words.'],
  ] },
  { icon: 'discord', where: 'discord', title: 'In Discord', sub: 'Where you meet them.', rows: [
    ['Their account', 'A bot account that belongs to you. You create it in the next step.'],
    ['Text', 'DMs, and any channel where they are named, mentioned or replied to.'],
    ['Voice', 'They join a call with you, hear everyone in it and speak.'],
    ['Your server', 'With Administrator they can manage channels, roles and members for you.'],
  ] },
];

const abilities = (N) => [
  { icon: 'terminal', title: 'Run the PC', ask: `${N}, find the biggest files on my D drive.`, text: 'Commands, files, programs and long jobs that keep going through a restart.', need: null },
  { icon: 'cursor', title: 'Work the screen', ask: `${N}, open Spotify and play my liked songs.`, text: 'Mouse and keyboard in any app. Show them a task once and they repeat it by name or on a schedule.', need: 'Screen control model' },
  { icon: 'search', title: 'Research', ask: `${N}, what changed in the latest Node release?`, text: 'Searches the web, reads pages and research papers, and looks through GitHub.', need: 'Tavily key' },
  { icon: 'mail', title: 'Email and calendar', ask: `${N}, what is on my calendar tomorrow?`, text: 'Gmail, Calendar, Drive, Docs, Sheets, Contacts and Tasks from one sign-in.', need: 'Google connection' },
  { icon: 'flow', title: 'Long projects', ask: `${N}, build a website for my band.`, text: 'Splits a big goal into steps, runs them side by side and posts progress in Discord.', need: null },
  { icon: 'music', title: 'Music', ask: `${N}, write a song about Friday night.`, text: 'Writes and generates whole songs on your PC, then plays them or runs a radio in the call.', need: 'Music model' },
  { icon: 'gauge', title: 'Watch the PC', ask: `${N}, why is my PC running hot?`, text: 'Temperatures, fans, disks, network and security events, and what they mean.', need: null },
  { icon: 'shield', title: 'Run your server', ask: `${N}, time out that spammer for an hour.`, text: 'Warnings, timeouts, kicks, bans, roles and channels, plus a spam guard.', need: null },
  { icon: 'book', title: 'Remember', ask: `${N}, what did I say about the budget last week?`, text: 'Recalls past conversations and what they have learned about you and the people around you.', need: null },
];

const GATE = [
  { icon: 'eye', tone: 'look', title: 'Looking', eg: 'Reading a file, searching the web, checking the PC.', rule: 'Runs straight away.' },
  { icon: 'pen', tone: 'change', title: 'Changing', eg: 'Writing a file, running a command, changing a setting.', rule: 'They ask you first. Approve the same kind of thing twice and they stop asking for it. If you do not answer in 90 seconds, they go ahead.' },
  { icon: 'alert', tone: 'danger', title: 'High stakes', eg: 'Killing a program, banning a member, restarting themselves.', rule: 'They ask you first, and keep asking until you have approved it five times. If you do not answer in 2 minutes, it is refused.' },
];

const COSTS = [
  ['Their brain', 'OpenRouter', 'Pay as you go, from $5 of credit. A normal day of talking costs cents.', 'Needed'],
  ['Their ears', 'Groq', 'Free tier: about 2 hours of speech every hour.', 'Needed'],
  ['Their voice', 'Microsoft', 'Free. No key.', 'Built in'],
  ['Character voices', 'Fish Audio', 'Pay as you go, about $15 per million characters spoken.', 'Optional'],
  ['Web search', 'Tavily', 'Free: 1,000 searches a month.', 'Optional'],
  ['Local models', 'This PC', 'Free. They run on your own hardware.', 'Optional'],
];

export const tour = {
  title: 'How they work',
  done: (o) => o.step > 2,
  say: 'Nothing to set up on this screen. It explains the whole system before you build it.',
  render(page, { el, setNext, name: n, Name: N }) {
    const icon = (name) => el('span.how-icon', { html: I[name] });
    const section = (kicker, title, lead, ...kids) => el('section.how-section', {}, el('div.how-kicker', { text: kicker }), el('h2', { text: title }), lead ? el('p.how-lead', { text: lead }) : null, ...kids);

    page.append(el('div.page-head', {}, el('div.eyebrow', { text: 'Step 3' }), el('h1', { text: `How ${n} works` }),
      el('p.lead', { text: `${N} is a program on this PC that lives in your Discord. This page shows what happens every time you talk to them, where each part runs, what you can ask of them, and what keeps them in check.` })));

    page.append(el('div.how-stats', {},
      el('div.how-stat', {}, el('b', { text: '≈ 0.25 s' }), el('span', { text: 'to hear a spoken line' })),
      el('div.how-stat', {}, el('b', { text: '1 key' }), el('span', { text: 'opens hundreds of models for their brain' })),
      el('div.how-stat', {}, el('b', { text: 'This PC' }), el('span', { text: 'is where their memory is kept' })),
      el('div.how-stat', {}, el('b', { text: 'Every action' }), el('span', { text: 'is checked, then logged' }))));

    page.append(section('The path of a message', 'One message, start to finish', 'Seven things happen between you speaking and them answering. The coloured tag on each says where it happens.',
      el('ol.journey', {}, journey(N).map((s, i) => el(`li.journey-step.${s.where}`, {},
        el('div.journey-mark', {}, icon(s.icon)),
        el('div.journey-body', {},
          el('div.journey-top', {}, el('span.journey-num', { text: `${i + 1}` }), el('h3', { text: s.title }), el(`span.where.${s.where}`, { text: s.place }), s.note ? el('span.journey-note', { text: s.note }) : null),
          el('p', { text: s.text })))))));

    page.append(section('The three places', 'Where each part runs', `${N} is spread over three places. Knowing which is which tells you what stays private and what each key is for.`,
      el('div.places', {}, PLACES.map((p) => el(`div.place.${p.where}`, {},
        el('div.place-head', {}, icon(p.icon), el('div', {}, el('h3', { text: p.title }), el('p', { text: p.sub }))),
        el('dl', {}, p.rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])))))));

    page.append(section('What they do', 'What you can ask them', 'Say it the way you would to a person. The tag shows what works from the start and what needs an extra part, which later screens set up.',
      el('div.abilities', {}, abilities(N).map((a) => el('div.ability', {},
        el('div.ability-top', {}, icon(a.icon), el('h3', { text: a.title }), el(`span.badge${a.need ? '.warn' : '.ok'}`, { text: a.need ? `Needs: ${a.need}` : 'Built in' })),
        el('blockquote', { text: `"${a.ask}"` }),
        el('p', { text: a.text }))))));

    page.append(section('Safety', 'What keeps them in check', 'They have full control of this PC, so every tool call goes through a permission gate before it runs. It sorts what they are about to do into three kinds.',
      el('div.gate', {}, GATE.map((g) => el(`div.gate-tier.${g.tone}`, {},
        el('div.gate-head', {}, icon(g.icon), el('h3', { text: g.title })),
        el('p.gate-eg', { text: g.eg }),
        el('p.gate-rule', { text: g.rule })))),
      el('ul.how-points', {},
        el('li', {}, el('b', { text: 'You answer in plain words. ' }), 'Yes, no, or "no, do this instead". Saying "stop" refuses whatever is waiting.'),
        el('li', {}, el('b', { text: 'A no sticks. ' }), 'Refuse the same kind of thing twice and they ask every time from then on, whatever you approved before.'),
        el('li', {}, el('b', { text: 'Everything is written down. ' }), 'Each action, and who allowed it, goes in data/audit.jsonl on this PC.'),
        el('li', {}, el('b', { text: 'Guests are fenced in. ' }), 'People you approve can talk to your assistant, but the tools that change things are closed to guests in the code itself.'))));

    page.append(section('Running costs', 'What it costs to run', `Two keys are needed and the rest are optional. You pay each service directly; ${n} is free.`,
      el('div.costs', {}, COSTS.map(([part, who, cost, tag]) => el('div.cost-row', {},
        el('div.cost-part', {}, el('b', { text: part }), el('span', { text: who })),
        el('div.cost-what', { text: cost }),
        el(`span.badge${tag === 'Needed' ? '.info' : tag === 'Built in' ? '.ok' : ''}`, { text: tag }))))));

    page.append(section('Day to day', 'Always on, always current', null,
      el('div.grid.two', {},
        el('div.card.how-keep', {}, icon('loop'), el('div', {}, el('h3', { text: 'They keep themselves running' }), el('p', { text: 'OpenSteward watches them. If they crash or you tell them to restart, they are back within seconds, and long jobs carry on where they were.' }))),
        el('div.card.how-keep', {}, icon('up'), el('div', {}, el('h3', { text: 'They keep themselves current' }), el('p', { text: 'They check for a new release every 6 hours and tell you in a DM. One click, or "update yourself", updates them. Your keys, settings and memory are kept.' }))))));

    setNext({ hint: 'Next: create their Discord bot.' });
  },
};
