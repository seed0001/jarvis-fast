// The nine steps of setup. Each has a title, what Jarvis says as it opens (say), when it counts as done (done), and
// render(page, ctx), which builds the page and sets the Next button. leave(ctx) runs before moving on and can stop it.
import { DISCORD_ART, TOUR_NODES, tourSvg, HERO, ICONS } from './art.js';
import { bus } from './app.js';

const icon = (name) => { const s = document.createElement('span'); s.innerHTML = ICONS[name] ?? ''; return s.firstChild; };
const svgNode = (markup) => { const d = document.createElement('div'); d.innerHTML = markup; return d.firstElementChild; };
const ext = (url, text) => { const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noreferrer'; a.className = 'btn small'; a.innerHTML = `<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`; a.append(text); return a; };
const head = (el, eyebrow, title, lead) => el('div.page-head', {}, el('div.eyebrow', { text: eyebrow }), el('h1', { text: title }), lead ? el('p.lead', { text: lead }) : null);
const status = (el, kind, text) => el(`div.status.${kind}`, {}, el('span', { text: kind === 'ok' ? '✓' : kind === 'bad' ? '!' : 'i' }), el('div', { html: text }));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ============================================================ 1. welcome
const welcome = {
  title: 'Welcome',
  done: (o) => o.step > 0,
  say: (o) => (o.fresh
    ? 'Hello. I\'m Jarvis. In the next few minutes we\'ll get me running on your PC and in your Discord server. I\'ll explain each part as we go, so you\'ll know exactly what I am and how I work. You can talk to me any time: press Talk and say next, back, or ask me anything. When you\'re ready, press Let\'s begin.'
    : 'Welcome back. This is my setup. Everything you set up before is kept. Pick any step on the left to change keys, add models, or connect accounts.'),
  render(page, { el, setNext, overview }) {
    page.append(el('div.hero', {},
      el('div', {},
        el('div.eyebrow', { text: overview.fresh ? 'First-time setup' : 'Setup' }),
        el('h1', { html: 'Let\'s bring <span>Jarvis</span> to life.' }),
        el('p.lead', { text: 'Jarvis is your own AI assistant. He lives in your Discord server, where you talk to him by text or in voice calls, and he runs on this PC with full control of it: files, programs, the web, even your mouse and keyboard. This setup gets everything ready and explains how he works as you go.' }),
        el('div.facts', {},
          el('div.fact', {}, el('b', { text: '≈ 15 min' }), el('span.small.muted', { text: 'for the essentials' })),
          el('div.fact', {}, el('b', { text: '2 keys' }), el('span.small.muted', { text: 'needed: OpenRouter and Groq' })),
          el('div.fact', {}, el('b', { text: 'Your PC' }), el('span.small.muted', { text: 'everything stays on it' }))),
        el('div.card.space', {},
          el('h3', { text: 'What you\'ll need' }),
          el('ul.need-list', {},
            el('li', { text: 'A Discord account, and a server where you can add bots (your own is perfect).' }),
            el('li', { text: 'An OpenRouter account with about $5 of credit: his brain. A normal day of talking costs cents.' }),
            el('li', { text: 'A free Groq account: his ears in voice calls.' }),
            el('li', { text: 'Optional: space and a good graphics card for the local models (screen control, music). We\'ll check what yours can run.' })))),
      el('div.hero-art', { html: HERO })));
    setNext({ label: overview.fresh ? 'Let\'s begin' : 'Next', hint: 'Use the Talk button to talk to him, or type a question above.' });
  },
};

// ============================================================ 2. your PC
const pc = {
  title: 'Your PC',
  done: (o) => o.step > 1,
  say: 'First, your PC. I\'ve checked what it has, and each line says why I need it. Green means it\'s ready. Anything purple is fine for now but limits some optional parts, and I\'ll tell you which.',
  async render(page, { el, api, setNext, toast }) {
    page.append(head(el, 'Step 2', 'Your PC', 'What this computer has, and what each part of Jarvis needs from it.'));
    const card = el('div.card', {}, el('div.muted', { text: 'Checking your PC…' }));
    page.append(card);
    const r = await api.get('/api/requirements');
    const m = r.machine;
    card.replaceChildren(...r.checks.map((c) => el('div.req', {},
      el(`div.req-icon.${c.status}`, { text: c.status === 'ok' ? '✓' : c.status === 'fail' ? '✕' : '!' }),
      el('div', {}, el('div.req-label', { text: c.label }), el('div.req-found', { text: c.found })),
      el('div.req-why', { text: c.why }),
      c.fix === 'git' ? el('button.btn.small', { type: 'button', text: 'Install Git', on: { click: async (e) => { e.target.disabled = true; e.target.textContent = 'Installing…'; await api.post('/api/fix/git'); toast('Installing Git in the background. Windows may ask once.'); } } }) : el('span'))));
    page.append(el('div.grid.three.space', {},
      el('div.card', {}, el('h3', { text: 'Processor' }), el('p.small.muted.space-s', { text: `${m.cpu} · ${m.cores} cores, ${m.threads} threads` })),
      el('div.card', {}, el('h3', { text: 'Graphics' }), el('p.small.muted.space-s', { text: m.gpus.length ? m.gpus.map((g) => `${g.name}${g.vram ? ` · ${(g.vram / 1024 ** 3).toFixed(1)} GB` : ''}`).join(' / ') : 'No graphics card found.' })),
      el('div.card', {}, el('h3', { text: 'Installed already' }), el('p.small.muted.space-s', { text: [m.ollama ? `Ollama ${m.ollama.version ?? ''}` : null, m.gh ? 'GitHub CLI' : null, m.codex ? 'Codex CLI' : null, m.claude ? 'Claude Code' : null, m.desktopRuntime9 ? '.NET 9 Desktop' : null].filter(Boolean).join(' · ') || 'Nothing extra yet. That\'s fine.' }))));
    const fail = r.checks.filter((c) => c.status === 'fail');
    if (fail.length) {
      page.append(status(el, 'bad', `<b>${fail.map((c) => esc(c.label)).join(', ')}</b> won't run Jarvis. ${fail.some((c) => c.id === 'node') ? 'Install Node.js 22.5 or newer from nodejs.org, then open setup again.' : ''}`));
      setNext({ enabled: !fail.some((c) => c.id === 'windows' || c.id === 'node'), hint: 'Fix the red lines to go on.' });
    }
  },
};

// ============================================================ 3. how he works
const TOUR = {
  you: { tag: 'Where it starts', say: 'It starts with you. You talk to me in Discord: in a DM, in your server\'s channels by saying my name, or out loud in a voice call. Only you give me orders. Other people can chat with me if you approve them.',
    points: ['Text: DM him, or start a message with "Jarvis" in a channel.', 'Voice: join a call and say "Jarvis, join me". In the call, start a line with "Jarvis".', 'Talk over him or say "stop" to cut him off.', 'Others can talk to him only after you approve them (you get Approve / Deny buttons).'] },
  discord: { tag: 'His home', say: 'Discord is where I live. I log in as a bot account that you\'ll create in a minute. I can read and write messages, join voice calls, and if you let me, run your server: channels, roles and moderation.',
    points: ['He logs in as your own bot account.', 'He joins voice calls with you, hears everyone and speaks.', 'With Administrator, he can manage channels, roles and members for you (always asking first).'] },
  core: { tag: 'The program', say: 'This is me: a program running on this PC, started by start dot bat. When a message comes in, I gather what I know, think it through with my brain, use my tools, and answer in text or out loud. If I ever stop, I restart myself within seconds.',
    points: ['A Node.js program in this folder, started with start.bat.', 'Runs as administrator so his monitor can read every sensor.', 'Restarts himself if anything goes wrong.', 'Everything he knows and does is kept in this folder (data/).'] },
  brain: { tag: 'OpenRouter', say: 'My brain is a large language model in the cloud, reached through OpenRouter. It writes my replies and decides which tools to use. You can switch to any model OpenRouter offers. My default is DeepSeek V4 Flash: fast, good with tools, and cheap.',
    points: ['Every reply is written by a model on OpenRouter.', 'Default: DeepSeek V4 Flash. Change it any time.', 'Optional: a fact check and rewrite before each answer (slower, more careful).', 'If you have ChatGPT or Claude plans, he can use them for background work.'] },
  ears: { tag: 'Groq + this PC', say: 'My ears. In a voice call, what people say is turned into text by Whisper on Groq, in about a quarter of a second. If Groq is busy, a copy of Whisper on your own PC takes over, so I never go deaf.',
    points: ['Whisper large-v3 on Groq: about 0.25 s a line.', 'Backup: the same model on your graphics card or processor.', 'A names list fixes names Whisper gets wrong.'] },
  voice: { tag: 'Microsoft or Fish', say: 'My voice. By default I speak with Microsoft\'s neural voices, free and natural, with dozens of accents. With a Fish Audio key, I can use thousands of character voices, or even a clone of a voice you own.',
    points: ['Free Microsoft neural voices, picked in a later step.', 'Fish Audio: thousands of voices, or your own clone.', 'He speaks sentence by sentence, so he starts talking fast.'] },
  memory: { tag: 'On this PC', say: 'My memory. Every conversation is kept in a database on this PC, never in the cloud. I learn facts about you and the people around you, and they fade unless they matter. With the optional memory search, I can find past talks by meaning.',
    points: ['Every line kept in data/memory.db on this PC.', 'He learns facts about you; your own words never fade.', 'Optional: search by meaning with a small local model.', 'You can read and edit what he knows in his window.'] },
  hands: { tag: 'Tools', say: 'My hands. I can run commands, read and write files, search the web, manage your Discord server, read your email and calendar if you connect Google, control your screen, make music, and watch your PC\'s health.',
    points: ['Commands, files, programs and processes.', 'Web search and reading pages.', 'Screen control: mouse and keyboard in any app (optional model).', 'Google, GitHub, music, the system monitor, long projects.'] },
  gate: { tag: 'Safety', say: 'The permission gate. Anything that changes something, like deleting files, sending an email or changing a setting, is checked first. Dangerous things always ask you, and everything I do is written to an audit log you can read.',
    points: ['Reading is instant; changing things asks you first.', 'Dangerous actions always ask, every time.', 'Every action is written to data/audit.jsonl with who approved it.', 'Guests can never use the dangerous tools.'] },
  window: { tag: 'His desktop app', say: 'My window, an optional desktop app. It shows my day and alerts, lets you talk to me by voice right on the PC, plays my music, shows every sensor in your PC, and lets you read my memory and change my settings.',
    points: ['Home: alerts, your day, his version and updates.', 'Talk by voice or text on the PC itself.', 'Music, PC readings, projects, screen tasks, memory and settings.'] },
  updates: { tag: 'Always current', say: 'Updates. I check for new releases every few hours. When one comes out, I DM you what\'s new, and one click updates me. Your settings, keys and memories are never touched.',
    points: ['Checks GitHub releases every 6 hours.', 'Tells you in a DM and on his Home page.', 'Updates with one click or "update yourself". Your files are kept.'] },
};
const tour = {
  title: 'How he works',
  done: (o) => o.step > 2,
  say: 'Before we set things up, here\'s how I work. Click any part of the map, or press Walk me through it and I\'ll go round all of it.',
  render(page, { el, say, setNext }) {
    page.append(head(el, 'Step 3', 'How Jarvis works', 'Every part of him, and how a message travels through. Click a part to hear about it.'));
    const map = el('div.diagram', {}, svgNode(tourSvg()));
    const detail = el('div.card.detail');
    let walking = null;
    const show = (id, speak = true) => {
      const n = TOUR_NODES.find((x) => x.id === id); const t = TOUR[id];
      map.querySelectorAll('.dnode').forEach((g) => g.classList.toggle('on', g.dataset.id === id));
      detail.replaceChildren(el('h3', { text: n.title }), el('div.tag', {}, el('span.badge.info', { text: t.tag })), el('p', { text: t.say }), el('ul', {}, t.points.map((p) => el('li.small', { text: p }))));
      if (speak) say(t.say);
    };
    map.addEventListener('click', (e) => { const g = e.target.closest('.dnode'); if (g) { clearInterval(walking); walking = null; show(g.dataset.id); } });
    map.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const g = e.target.closest('.dnode'); if (g) show(g.dataset.id); } });
    const order = ['you', 'discord', 'core', 'brain', 'ears', 'voice', 'memory', 'hands', 'gate', 'window', 'updates'];
    const walk = el('button.btn.primary', { type: 'button', text: 'Walk me through it', on: { click: () => {
      let i = 0; let shownAt = 0;
      const stepOnce = () => { if (i >= order.length || !document.body.contains(map)) { clearInterval(walking); walking = null; return; } show(order[i++]); shownAt = Date.now(); };
      clearInterval(walking);
      stepOnce();
      // The next part once he has finished saying this one; with his voice off, after time to read it.
      walking = setInterval(() => {
        const a = window.__jarvisAudio;
        const elapsed = Date.now() - shownAt;
        const readTime = 2500 + (TOUR[order[i - 1]]?.say.length ?? 0) * 45;
        const voiceOff = localStorage.getItem('setup-voice') === 'off';
        // Voice on: when he has finished (or, if the sound never started, after reading time). Voice off: reading time.
        if (elapsed > 1500 && (voiceOff ? elapsed > readTime : (a.ended || (a.paused && elapsed > readTime)))) stepOnce();
      }, 700);
    } } });
    page.append(el('div.tour', {}, map, el('div', {}, detail, el('div.btn-row.space', {}, walk))));
    show('core', false);
    setNext({ hint: 'You can come back to this map any time.' });
  },
};

// ============================================================ 4. Discord
const discordStep = {
  title: 'Discord bot',
  done: (o) => o.discord.token && o.discord.guild && Boolean(o.owner.ids),
  say: (o) => (o.discord.guild ? 'My Discord bot is set up. You can check it here, or move on.'
    : 'Now we make my Discord account: a bot that belongs to you. It takes five small steps in Discord\'s Developer Portal, and I\'ll show you exactly where to click. Press Open the Developer Portal to start.'),
  async render(page, ctx) {
    const { el, api, say, setNext, toast } = ctx;
    page.append(head(el, 'Step 4', 'Create his Discord bot', 'Jarvis logs in to Discord as a bot account that belongs to you. Five steps in Discord\'s Developer Portal; the pictures show where to click.'));
    const subs = el('div.sub-steps'); const body = el('div');
    page.append(subs, body);
    let info = await api.get('/api/discord');
    let sub = !info.ok ? 0 : !(info.intents.members && info.intents.content) ? 2 : !info.guilds.length ? 3 : 4;
    const names = ['Create the app', 'Copy the token', 'Two switches', 'Invite him', 'You and your server'];
    const okAt = (i) => (i === 0 ? info.ok : i === 1 ? info.ok : i === 2 ? info.ok && info.intents.members && info.intents.content : i === 3 ? info.ok && info.guilds?.length > 0 : Boolean(info.chosen && info.ownerIds));
    const draw = () => {
      subs.replaceChildren(...names.map((n, i) => el(`button.sub-step${i === sub ? '.on' : ''}${okAt(i) && i !== sub ? '.ok' : ''}`, { type: 'button', on: { click: () => { sub = i; draw(); } } }, el('i', { text: okAt(i) && i !== sub ? '✓' : String(i + 1) }), n)));
      body.replaceChildren(views[sub]());
      setNext({ enabled: okAt(4), hint: okAt(4) ? '' : 'Finish the five steps to go on.' });
    };
    const shot = (art, cap) => el('div.shot', {}, svgNode(art), el('div.shot-cap', { text: cap }));
    const walk = (left, art, cap) => el('div.walk', {}, el('div.card', {}, left), shot(art, cap));

    const views = [
      () => walk([el('h2', { text: '1 · Create the application' }), el('ol', {},
        el('li', { text: 'Open the Developer Portal (button below) and sign in with your Discord account.' }),
        el('li', { html: 'Click <b>New Application</b> at the top right.' }),
        el('li', { html: 'Name it what you\'ll call him (for example <b>Jarvis</b>), tick the box to agree to Discord\'s terms, and click <b>Create</b>.' })),
      el('div.btn-row.space', {}, ext('https://discord.com/developers/applications', 'Open the Developer Portal'), el('button.btn.small.primary', { type: 'button', text: 'Done, next', on: { click: () => { sub = 1; draw(); say('Now open the Bot page on the left, and click Reset Token. Discord shows the token once: copy it, and paste it in the box here.'); } } }))],
      DISCORD_ART.newApp, 'discord.com/developers/applications: the New Application button, top right.'),

      () => {
        const input = el('input', { type: 'password', placeholder: 'Paste the bot token here', attrs: { spellcheck: 'false', autocomplete: 'off' } });
        const out = el('div');
        const check = el('button.btn.primary', { type: 'button', text: 'Check token', on: { click: async () => {
          check.disabled = true; check.textContent = 'Checking…';
          const r = await api.post('/api/discord/check', { token: input.value });
          check.disabled = false; check.textContent = 'Check token';
          if (!r.ok) { out.replaceChildren(status(el, 'bad', esc(r.message))); say(r.message); return; }
          input.value = '';
          info = await api.get('/api/discord');
          say(`That works. I'm ${r.bot.name}, in the application ${r.app.name}. Next, two switches on that same Bot page.`);
          sub = info.intents.members && info.intents.content ? 3 : 2; draw(); ctx.refresh();
        } } });
        return walk([el('h2', { text: '2 · Copy the bot token' }),
          el('ol', {}, el('li', { html: 'In the menu on the left, click <b>Bot</b>.' }), el('li', { html: 'Click <b>Reset Token</b>, then <b>Yes, do it!</b> (Discord may ask for your password or 2FA code).' }), el('li', { html: 'Click <b>Copy</b> and paste the token below. It\'s shown only once; if you lose it, reset it again.' })),
          info.ok ? status(el, 'ok', `A token is already saved: <b>${esc(info.bot.name)}</b> (application ${esc(info.app.name)}). Paste a new one only to replace it.`) : null,
          el('div.secret.space', {}, input, check), out,
          el('p.small.muted.space-s', { text: 'The token is his password: it goes only to Discord for this check and into the .env file in his folder, nowhere else.' })],
        DISCORD_ART.token, 'The Bot page: Reset Token.');
      },

      () => {
        const line = (name, isOn) => el('div.switch-line', {}, el('span', { text: name }), el(`span.badge.${isOn ? 'ok' : 'bad'}`, { text: isOn ? 'On' : 'Off' }));
        const recheck = el('button.btn.primary', { type: 'button', text: 'Check again', on: { click: async () => {
          recheck.disabled = true; info = await api.get('/api/discord'); recheck.disabled = false;
          if (info.intents.members && info.intents.content) { say('Both switches are on. Now let\'s invite me to your server.'); sub = 3; } else { say('Discord still shows a switch off. Make sure you pressed Save Changes at the bottom of the page.'); }
          draw();
        } } });
        return walk([el('h2', { text: '3 · Turn on two switches' }),
          el('p', { html: 'On the same <b>Bot</b> page, scroll to <b>Privileged Gateway Intents</b> and turn on:' }),
          el('div.card.space-s', {}, line('Server Members Intent', info.ok && info.intents.members), line('Message Content Intent', info.ok && info.intents.content)),
          el('p.small.muted.space-s', { text: 'Members lets him know who is in your server; Message Content lets him read what people write. Then click Save Changes.' }),
          el('div.btn-row.space', {}, info.ok ? ext(info.portal, 'Open his Bot page') : null, recheck)],
        DISCORD_ART.intents, 'Bot page, further down: Privileged Gateway Intents.');
      },

      () => {
        let which = 'full';
        const opts = el('div.grid', {}, ...Object.entries(info.permissions ?? {}).map(([k, p]) => {
          const c = el(`label.choice${k === which ? '.on' : ''}`, {}, el('input', { type: 'radio', name: 'perm', checked: k === which, on: { change: (e) => { which = k; opts.querySelectorAll('.choice').forEach((x) => x.classList.toggle('on', x.contains(e.target))); } } }), el('div', {}, el('b', { text: p.label }), el('div.small.muted', { text: p.why })));
          return c;
        }));
        const wait = el('div');
        const invite = el('button.btn.primary', { type: 'button', text: 'Invite him to your server', on: { click: async () => {
          const r = await api.get(`/api/discord/invite?which=${which}`);
          if (r.ok) window.open(r.url, '_blank');
          say('Discord opened in your browser. Pick your server and press Continue, then Authorize. I\'ll notice the moment I arrive.');
          wait.replaceChildren(status(el, 'info', 'Waiting for him to join your server…'));
          const t = setInterval(async () => {
            info = await api.get('/api/discord');
            if (info.guilds?.length) { clearInterval(t); say(`I'm in. I can see ${info.guilds.map((g) => g.name).join(' and ')}.`); sub = 4; draw(); }
          }, 3000);
          setTimeout(() => clearInterval(t), 10 * 60_000);
        } } });
        return walk([el('h2', { text: '4 · Invite him to your server' }),
          el('p', { text: 'How much may he do in your server?' }), opts,
          info.guilds?.length ? status(el, 'ok', `He's already in <b>${info.guilds.map((g) => esc(g.name)).join(', ')}</b>. You can invite him to another server too.`) : null,
          el('div.btn-row.space', {}, invite), wait],
        DISCORD_ART.authorize, 'Discord\'s Add to server page: pick your server, Continue, then Authorize.');
      },

      () => {
        const guild = info.guilds?.find((g) => g.id === info.chosen) ?? info.guilds?.[0];
        let chosen = guild?.id ?? '';
        const owner = info.owner;
        const ownerInput = el('input', { type: 'text', value: info.ownerIds || owner?.id || '', attrs: { inputmode: 'numeric' } });
        const out = el('div');
        const save = el('button.btn.primary', { type: 'button', text: 'Save', on: { click: async () => {
          const r = await api.post('/api/discord/finish', { guildId: chosen, ownerId: ownerInput.value.trim() });
          if (!r.ok) { out.replaceChildren(status(el, 'bad', esc(r.message))); return; }
          info = await api.get('/api/discord'); ctx.refresh();
          out.replaceChildren(status(el, 'ok', 'Saved. Discord is set up.'));
          say('Discord is done. Next, my keys.');
          draw();
        } } });
        return el('div.grid.two', {},
          el('div.card', {}, el('h2', { text: '5 · Your server' }), el('p.small.muted.space-s', { text: 'He works in this server: its channels and voice calls.' }),
            el('div.grid.space', {}, ...(info.guilds ?? []).map((g) => el(`label.choice${g.id === chosen ? '.on' : ''}`, {}, el('input', { type: 'radio', name: 'guild', checked: g.id === chosen, on: { change: (e) => { chosen = g.id; e.target.closest('.grid').querySelectorAll('.choice').forEach((x) => x.classList.toggle('on', x.contains(e.target))); } } }),
              el('div.who', {}, g.icon ? el('img', { src: g.icon, alt: '' }) : el('span.avatar'), el('b', { text: g.name })))))),
          el('div.card', {}, el('h2', { text: 'You, his owner' }), el('p.small.muted.space-s', { text: 'He takes orders only from his owner. This is the Discord account that owns the application, read from Discord.' }),
            owner ? el('div.who.space', {}, el('span.avatar'), el('div', {}, el('b', { text: owner.name }), el('div.small.muted.mono', { text: owner.id }), owner.team ? el('div.small.muted', { text: `owner of the team ${owner.team}` }) : null)) : null,
            el('label.field.space', {}, 'Owner\'s Discord user ID (more than one: separate with commas)', ownerInput),
            el('div.btn-row.space', {}, save), out));
      },
    ];
    draw();
  },
};

// ============================================================ 5. keys
const keys = {
  title: 'Keys',
  done: (o) => o.keys.openrouter && o.keys.groq,
  say: 'Now my keys. Two are needed: OpenRouter, my brain, and Groq, my ears. The rest add abilities, and you can add them now or later. For each one, open the site, copy the key, and paste it here. I check every key straight away, without spending anything.',
  async render(page, { el, api, say, setNext, toast, refresh }) {
    page.append(head(el, 'Step 5', 'Keys', 'Each key gives him one ability. Two are needed; the rest are optional. Every key is checked live the moment you paste it, and saved only in .env on this PC.'));
    const list = await api.get('/api/keys');
    const update = () => api.get('/api/overview').then((o) => setNext({ enabled: o.keys.openrouter && o.keys.groq, hint: o.keys.openrouter && o.keys.groq ? '' : 'OpenRouter and Groq are needed to go on.' }));
    for (const k of list) {
      const input = el('input', { type: 'password', placeholder: k.present ? 'Saved. Paste a new key to replace it.' : `Paste your ${k.name} key`, attrs: { spellcheck: 'false', autocomplete: 'off' } });
      const out = el('div');
      const badge = el(`span.badge.${k.present ? 'ok' : k.required ? 'bad' : ''}`, { text: k.present ? 'Saved' : k.required ? 'Needed' : 'Optional' });
      const check = el('button.btn.primary', { type: 'button', text: 'Check and save', on: { click: async () => {
        check.disabled = true; check.textContent = 'Checking…';
        const r = await api.post('/api/keys/check', { id: k.id, value: input.value });
        check.disabled = false; check.textContent = 'Check and save';
        out.replaceChildren(status(el, r.ok ? (r.warn ? 'warn' : 'ok') : 'bad', `${esc(r.message)}${r.warn ? `<br>${esc(r.warn)}` : ''}`));
        if (r.ok) { input.value = ''; input.placeholder = 'Saved. Paste a new key to replace it.'; badge.className = 'badge ok'; badge.textContent = 'Saved'; say(`${k.name} works. ${r.warn ?? ''}`); refresh(); update(); } else say(r.message);
      } } });
      const recheck = k.present ? el('button.btn.small.ghost', { type: 'button', text: 'Test saved key', on: { click: async () => { const r = await api.post('/api/keys/recheck', { id: k.id }); out.replaceChildren(status(el, r.ok ? (r.warn ? 'warn' : 'ok') : 'bad', `${esc(r.message)}${r.warn ? `<br>${esc(r.warn)}` : ''}`)); } } }) : null;
      const remove = k.present && !k.required ? el('button.btn.small.ghost', { type: 'button', text: 'Remove', on: { click: async () => { await api.post('/api/keys/remove', { id: k.id }); toast(`${k.name} key removed.`); refresh(); badge.className = 'badge'; badge.textContent = 'Optional'; } } }) : null;
      page.append(el('div.card', {}, el('div.key-card', {},
        el('div', {}, el('div.key-head', {}, el('h2', { text: k.name }), el('span.badge.info', { text: k.role }), badge),
          el('p', { text: k.what }), el('p.cost', { text: k.cost })),
        el('div', {}, el('ol.key-steps', {}, k.steps.map((s) => el('li', { text: s }))),
          el('div.btn-row', {}, ext(k.url, `Open ${k.name}`), recheck, remove),
          el('div.secret.space-s', {}, input, check), out))));
    }
    update();
  },
};

// ============================================================ 6. make him yours
const you = {
  title: 'Make him yours',
  done: (o) => o.you.saved || (!o.fresh && Boolean(o.owner.name)),
  say: 'Now the fun part: making me yours. Tell me your name, pick my personality or describe your own, and choose my voice. You can change all of this later just by telling me.',
  async render(page, ctx) {
    const { el, api, say, setNext, toast, voice, refresh } = ctx;
    page.append(head(el, 'Step 6', 'Make him yours', 'Your name, his personality, his voice and your rules. All of it can be changed later by telling him.'));
    const me = await api.get('/api/you');
    const overview = await api.get('/api/overview');
    let persona = me.persona; let voiceId = me.voice?.voiceId ?? 'edge:en-GB-RyanNeural'; let voiceName = me.voice?.name ?? 'Ryan';
    const name = el('input', { type: 'text', value: me.name || '', placeholder: 'What should he call you?' });
    page.append(el('div.card', {}, el('h2', { text: 'Your name' }), el('p.small.muted.space-s', { text: 'He calls you by it, and files what he learns about you under it.' }), el('div.space-s', {}, name)));

    // personality
    const text = el('textarea', { value: persona, placeholder: 'Pick a personality above, or write your own here. {name} becomes your name.' });
    text.addEventListener('input', () => { persona = text.value; presets.querySelectorAll('.preset').forEach((p) => p.classList.remove('on')); });
    const presets = el('div.presets', {}, me.presets.map((p) => el(`button.preset${persona && p.text.replaceAll('{name}', name.value || '{name}') === persona ? '.on' : ''}`, { type: 'button', on: { click: (e) => {
      presets.querySelectorAll('.preset').forEach((x) => x.classList.remove('on')); e.currentTarget.classList.add('on');
      persona = p.text.replaceAll('{name}', name.value.trim() || '{name}'); text.value = persona;
    } } }, el('b', { text: p.name }), el('span', { text: p.about }))));
    const describe = el('input', { type: 'text', placeholder: 'Or describe him in your words: "a laid-back surfer who\'s secretly a genius"' });
    const write = el('button.btn.small', { type: 'button', text: 'Write it for me', on: { click: async () => {
      if (!describe.value.trim()) { toast('Describe him first.'); return; }
      write.disabled = true; write.textContent = 'Writing…';
      const r = await api.post('/api/persona/write', { name: name.value.trim() || 'my owner', description: describe.value });
      write.disabled = false; write.textContent = 'Write it for me';
      if (!r.ok) { toast(r.message); return; }
      persona = r.text; text.value = r.text; presets.querySelectorAll('.preset').forEach((x) => x.classList.remove('on'));
      say('Here\'s who I\'ll be. Change anything you like.');
    } } });
    page.append(el('div.card', {}, el('h2', { text: 'His personality' }), el('p.small.muted.space-s', { text: 'This is the first thing in his instructions: who he is to you, and how he talks.' }),
      el('div.space', {}, presets), el('div.secret.space', {}, describe, write), el('div.space-s', {}, text)));

    // voice
    const vlist = el('div.voice-list');
    const accent = el('select'); const gender = el('select', {}, el('option', { value: '', text: 'Any voice' }), el('option', { value: 'Male', text: 'Male' }), el('option', { value: 'Female', text: 'Female' }));
    const all = await api.get('/api/voices');
    accent.append(el('option', { value: '', text: 'Every accent' }), ...[...new Set(all.map((v) => v.accent))].map((a) => el('option', { value: a, text: a })));
    const play = (id, line) => { voice.id = id; say(line ?? `Hello${name.value.trim() ? ` ${name.value.trim()}` : ''}. This is how I'd sound.`); };
    const drawVoices = () => {
      const vs = all.filter((v) => (!accent.value || v.accent === accent.value) && (!gender.value || v.gender === gender.value));
      vlist.replaceChildren(...vs.map((v) => el(`button.voice${v.id === voiceId ? '.on' : ''}`, { type: 'button', on: { click: (e) => { voiceId = v.id; voiceName = `${v.name} (${v.accent})`; vlist.querySelectorAll('.voice').forEach((x) => x.classList.remove('on')); e.currentTarget.classList.add('on'); play(v.id); } } },
        el('span.play', { html: '<svg viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z"/></svg>' }), el('span', {}, el('b', { text: v.name }), el('small', { text: `${v.accent} · ${v.gender.toLowerCase()}${v.multilingual ? ' · multilingual' : ''}` })))));
    };
    accent.addEventListener('change', drawVoices); gender.addEventListener('change', drawVoices);
    drawVoices();
    const fishBox = el('div');
    if (overview.keys.fish) {
      const q = el('input', { type: 'text', placeholder: 'Search Fish Audio: "deep British butler", "pirate", a character\'s name' });
      const res = el('div.voice-list.space-s');
      const go = el('button.btn.small', { type: 'button', text: 'Search', on: { click: async () => {
        const r = await api.get(`/api/fish?q=${encodeURIComponent(q.value)}`);
        if (!r.ok) { toast(r.message); return; }
        res.replaceChildren(...r.voices.map((v) => el(`button.voice${v.id === voiceId ? '.on' : ''}`, { type: 'button', title: v.about, on: { click: (e) => { voiceId = v.id; voiceName = v.name; res.querySelectorAll('.voice').forEach((x) => x.classList.remove('on')); vlist.querySelectorAll('.voice').forEach((x) => x.classList.remove('on')); e.currentTarget.classList.add('on'); play(v.id); } } },
          el('span.play', { html: '<svg viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z"/></svg>' }), el('span', {}, el('b', { text: v.name }), el('small', { text: `${v.likes} likes${v.author ? ` · by ${v.author}` : ''}` })))));
      } } });
      fishBox.append(el('h3.space', { text: 'Fish Audio voices' }), el('p.small.muted', { text: 'Each preview speaks one line on your Fish credit (a fraction of a cent).' }), el('div.secret.space-s', {}, q, go), res);
    }
    page.append(el('div.card', {}, el('h2', { text: 'His voice' }), el('p.small.muted.space-s', { text: 'Click a voice to hear it. Microsoft\'s neural voices are free.' }), el('div.filters', {}, accent, gender), vlist, fishBox));

    // rules
    const rules = el('div.rules-list');
    const addRule = (v = '') => { const i = el('input', { type: 'text', value: v, placeholder: 'For example: Never post in #announcements without asking me.' }); rules.append(el('div.rule-row', {}, i, el('button.btn.small.ghost', { type: 'button', text: 'Remove', on: { click: (e) => e.target.closest('.rule-row').remove() } }))); };
    (me.rules.length ? me.rules : ['']).forEach(addRule);
    page.append(el('div.card', {}, el('h2', { text: 'Your rules' }), el('p.small.muted.space-s', { text: 'Rules he always follows, above his personality. Optional; you can also tell him "from now on…" any time.' }),
      el('div.space', {}, rules), el('div.btn-row.space-s', {}, el('button.btn.small', { type: 'button', text: 'Add a rule', on: { click: () => addRule() } }))));

    const out = el('div');
    page.append(out);
    const doSave = async () => {
      const r = await api.post('/api/you', { name: name.value, persona: text.value, voiceId, voiceName, rules: [...rules.querySelectorAll('input')].map((i) => i.value) });
      if (!r.ok) { out.replaceChildren(status(el, 'bad', esc(r.message))); say(r.message); return false; }
      voice.id = voiceId; localStorage.setItem('setup-voice-id', voiceId);
      refresh();
      return true;
    };
    ctx.saveYou = doSave;
    setNext({ label: 'Save and continue' });
  },
  async leave(ctx) { return ctx.saveYou ? ctx.saveYou() : true; },
};

// ============================================================ 7. models
const models = {
  title: 'Models',
  optional: true,
  done: (o) => o.step > 6,
  say: 'These are my optional local models: they run on your own PC. Each card says what it does, what it downloads, how big it is, and whether your PC can run it. Pick the ones you want and press Install. You can leave this running and carry on.',
  async render(page, { el, api, say, setNext, toast, fmtBytes }) {
    page.append(head(el, 'Step 7', 'Local models', 'Optional parts that run on this PC. Each one downloads once, checked against its published checksum, and stays in his folder.'));
    const mods = await api.get('/api/modules');
    const req = await api.get('/api/requirements');
    const free = req.machine.disk;
    const picked = new Set(mods.filter((m) => !m.installed && m.recommended && m.fit.level !== 'no').map((m) => m.id));
    const total = el('b'); const freeTxt = el('span.small.muted');
    const install = el('button.btn.primary', { type: 'button', text: 'Install selected' });
    const stop = el('button.btn.ghost', { type: 'button', text: 'Stop', hidden: true, on: { click: () => api.post('/api/modules/stop') } });
    const bar = el('div.summary-bar', {}, el('div', { style: 'flex:1' }, el('div', {}, 'Selected: ', total), freeTxt), stop, install);
    page.append(bar);
    const cards = {};
    const sum = () => {
      const n = mods.filter((m) => picked.has(m.id)).reduce((s, m) => s + m.size, 0);
      total.textContent = picked.size ? `${picked.size} · ${fmtBytes(n)} to download` : 'nothing';
      freeTxt.textContent = free != null ? ` (${fmtBytes(free)} free on this drive)` : '';
      install.disabled = !picked.size || (free != null && n > free);
    };
    for (const m of mods) {
      const t = el('input', { type: 'checkbox', checked: picked.has(m.id), disabled: m.installed || m.fit.level === 'no', on: { change: (e) => {
        if (e.target.checked) { picked.add(m.id); for (const r of m.requires) { if (!mods.find((x) => x.id === r).installed) { picked.add(r); cards[r].toggle.checked = true; } } } else picked.delete(m.id);
        sum();
      } } });
      const prog = el('div', { hidden: true }, el('div.bar', {}, el('i')), el('div.prog-label', {}, el('span.label'), el('span.num')));
      const notes = el('div.notes', { hidden: true });
      const state = el('span', {});
      const fitBadge = el(`span.badge.${m.fit.level === 'ok' ? 'ok' : m.fit.level === 'warn' ? 'warn' : 'bad'}`, { text: m.fit.level === 'ok' ? 'Your PC can run it' : m.fit.level === 'warn' ? 'Runs, with limits' : 'Not on this PC' });
      const card = el('div.card', {}, el('div.mod', {},
        el('div.mod-icon', {}, icon(m.icon)),
        el('div', {}, el('div.key-head', {}, el('h2', { text: m.name }), m.recommended ? el('span.badge.grad', { text: 'Recommended' }) : null),
          el('p.mod-what', { text: m.what }),
          el('div.mod-meta', {}, el('span.badge.info', { text: fmtBytes(m.size) }), fitBadge, m.requires.length ? el('span.badge', { text: `needs ${m.requires.map((r) => mods.find((x) => x.id === r).name).join(', ')}` }) : null),
          el('p.mod-more', { html: `<b>Downloads:</b> ${esc(m.downloads)}<br><b>Needs:</b> ${esc(m.needs)}<br><b>On this PC:</b> ${esc(m.fit.text)}` }),
          prog, notes),
        el('div.mod-side', {}, m.installed ? el('span.badge.ok', { text: 'Installed' }) : el('label.toggle', { title: 'Install this' }, t, el('span')), state)));
      cards[m.id] = { toggle: t, prog, notes, state, card };
      page.append(card);
    }
    sum();
    const show = (d) => {
      const c = cards[d.id]; if (!c) return;
      c.prog.hidden = false;
      const i = c.prog.querySelector('i'); const b = c.prog.querySelector('.bar');
      if (d.status === 'queued') { c.prog.querySelector('.label').textContent = 'Waiting its turn…'; b.classList.remove('busy'); i.style.width = '0'; c.state.replaceChildren(el('span.badge', { text: 'Queued' })); }
      if (d.status === 'running') {
        c.state.replaceChildren(el('span.badge.info', { text: 'Installing' }));
        c.prog.querySelector('.label').textContent = d.label ?? '';
        if (d.total) { b.classList.remove('busy'); i.style.width = `${Math.min(100, (d.done / d.total) * 100).toFixed(1)}%`; c.prog.querySelector('.num').textContent = d.unit || d.total <= 100 ? `${Math.round((d.done / d.total) * 100)}%` : `${fmtBytes(d.done)} of ${fmtBytes(d.total)}${d.rate ? ` · ${fmtBytes(d.rate)}/s` : ''}`; } else { b.classList.add('busy'); c.prog.querySelector('.num').textContent = ''; }
        stop.hidden = false;
      }
      if (d.status === 'done') { b.classList.remove('busy'); i.style.width = '100%'; c.prog.querySelector('.label').textContent = 'Installed and checked.'; c.prog.querySelector('.num').textContent = ''; c.state.replaceChildren(el('span.badge.ok', { text: 'Installed' })); c.toggle.disabled = true; c.toggle.checked = false; picked.delete(d.id); sum(); }
      if (d.status === 'failed') { b.classList.remove('busy'); c.state.replaceChildren(el('span.badge.bad', { text: 'Failed' })); c.prog.querySelector('.label').textContent = d.error; }
      if (d.status === 'stopped') { b.classList.remove('busy'); c.state.replaceChildren(el('span.badge', { text: 'Stopped' })); c.prog.querySelector('.label').textContent = 'Stopped. Install again to carry on where it left off.'; }
    };
    const onJob = (e) => { show(e.detail); if (['done', 'failed', 'stopped'].includes(e.detail.status)) api.get('/api/jobs').then((j) => { if (!j.current && !j.queue.length) { stop.hidden = true; const failed = Object.entries(j.results).filter(([, r]) => r.status === 'failed'); say(failed.length ? 'Something didn\'t install. The card says why. You can try it again.' : 'Everything you picked is installed.'); } }); };
    const onNote = (e) => { const c = cards[e.detail.id]; if (!c) return; c.notes.hidden = false; c.notes.textContent = `${c.notes.textContent}\n${e.detail.text}`.split('\n').slice(-40).join('\n').trim(); c.notes.scrollTop = c.notes.scrollHeight; };
    bus.addEventListener('job', onJob); bus.addEventListener('note', onNote);
    const j = await api.get('/api/jobs');
    for (const [id, r] of Object.entries(j.results)) show({ id, ...r });
    install.addEventListener('click', async () => {
      const ids = [...picked];
      await api.post('/api/modules/install', { ids });
      toast('Installing. You can carry on with setup while it works.');
      say('Installing now. It carries on in the background, so feel free to go on to the next step.');
    });
    setNext({ hint: 'Installs keep running if you go on.' });
    // The listeners belong to this page only.
    const gone = new MutationObserver(() => { if (!document.body.contains(page)) { bus.removeEventListener('job', onJob); bus.removeEventListener('note', onNote); gone.disconnect(); } });
    gone.observe(document.querySelector('#stage'), { childList: true });
  },
};

// ============================================================ 8. connections
const connections = {
  title: 'Connections',
  optional: true,
  done: (o) => o.step > 7,
  say: 'Connections link me to your other accounts. Google gives me your email, calendar and Drive. GitHub gives me your code. And if you pay for ChatGPT or Claude, I can use those plans for background work. All optional.',
  async render(page, { el, api, say, setNext, toast }) {
    page.append(head(el, 'Step 8', 'Connections', 'Link him to your accounts. Each is optional, and each can be added later by opening setup again.'));
    const c = await api.get('/api/connections');

    // Google
    const g = c.google;
    const gOut = el('div');
    const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, on: { change: async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const r = await api.post('/api/google/client', { json: await f.text() });
      gOut.replaceChildren(status(el, r.ok ? 'ok' : 'bad', r.ok ? 'Client file saved. Now sign in.' : esc(r.message)));
      if (r.ok) { signIn.disabled = false; say('Got it. Now press Sign in with Google.'); }
    } } });
    const signIn = el('button.btn.primary', { type: 'button', text: g.signedIn ? 'Sign in again' : 'Sign in with Google', disabled: !g.client, on: { click: async () => {
      signIn.disabled = true; signIn.textContent = 'Waiting for Google…';
      say('Google\'s sign-in page opened in your browser. Pick your account. When Google says it hasn\'t verified this app, click Advanced, then Go to the app: it\'s your own. Tick every box and press Continue.');
      const r = await api.post('/api/google/signin');
      signIn.disabled = false; signIn.textContent = 'Sign in again';
      if (!r.ok) { gOut.replaceChildren(status(el, 'bad', esc(r.message))); return; }
      gOut.replaceChildren(status(el, r.missing.length ? 'warn' : 'ok', `Signed in as <b>${esc(r.email)}</b>.${r.missing.length ? ` Google didn't give: ${esc(r.missing.join(', '))}. Sign in again and tick every box.` : ` ${r.apis} Google APIs are on.`}`));
      say(r.missing.length ? 'Signed in, but a box was left unticked. Sign in again and tick them all.' : 'Google is connected.');
    } } });
    page.append(el('div.card', {}, el('div.mod', {}, el('div.mod-icon', {}, icon('google')),
      el('div', {}, el('div.key-head', {}, el('h2', { text: 'Google' }), el(`span.badge.${g.signedIn ? 'ok' : ''}`, { text: g.signedIn ? `Connected${g.email ? `: ${g.email}` : ''}` : 'Not connected' })),
        el('p.mod-what', { text: 'Gmail, Calendar, Drive, Docs, Sheets, Slides, Contacts, Tasks, YouTube and more, with one sign-in. Sending, sharing and deleting always ask you first.' }),
        el('p.small.muted.space-s', { text: 'Google needs you to make your own small "app" in Google Cloud (free, about 5 minutes), so your sign-in belongs only to you:' }),
        el('ol.key-steps', {},
          el('li', { html: 'Open Google Cloud and <b>create a project</b> named Jarvis.' }),
          el('li', { html: 'Open <b>Google Auth Platform</b> (OAuth consent screen): click Get started, name it Jarvis, choose <b>External</b>, add your email, and finish. Under <b>Audience</b>, add yourself as a test user, or press <b>Publish app</b> so the sign-in doesn\'t expire after 7 days.' }),
          el('li', { html: 'Open <b>Clients</b> → <b>Create client</b> → type <b>Desktop app</b> → Create, then <b>Download JSON</b>.' }),
          el('li', { html: 'Choose that file below, then <b>Sign in with Google</b>. He turns on the Google APIs himself.' })),
        el('div.btn-row', {}, ext('https://console.cloud.google.com/projectcreate', 'Create the project'), ext('https://console.cloud.google.com/auth/overview', 'Consent screen'), ext('https://console.cloud.google.com/auth/clients', 'Clients'),
          el('button.btn.small', { type: 'button', text: g.client ? 'Replace client file' : 'Choose client file', on: { click: () => file.click() } }), file, signIn),
        gOut))));

    // GitHub
    page.append(el('div.card', {}, el('div.mod', {}, el('div.mod-icon', {}, icon('github')),
      el('div', {}, el('div.key-head', {}, el('h2', { text: 'GitHub' }), el(`span.badge.${c.gh || c.github ? 'ok' : ''}`, { text: c.gh ? 'GitHub CLI found' : c.github ? 'Token saved' : 'Not connected' })),
        el('p.mod-what', { text: 'Your repositories, issues, pull requests and releases. He uses the GitHub CLI if it\'s signed in on this PC, or the token from the keys step.' }),
        c.gh ? el('p.small.muted.space-s', { text: 'The GitHub CLI is installed. If it\'s signed in (gh auth login), he uses it. Nothing else to do.' })
          : el('div.btn-row.space-s', {}, ext('https://cli.github.com/', 'Get the GitHub CLI'), el('span.small.muted', { text: 'or add a GitHub token on the keys step.' }))))));

    // Subscriptions
    page.append(el('div.card', {}, el('div.mod', {}, el('div.mod-icon', {}, icon('plan')),
      el('div', {}, el('div.key-head', {}, el('h2', { text: 'ChatGPT and Claude plans' }), el(`span.badge.${c.codex || c.claude ? 'ok' : ''}`, { text: [c.codex ? 'Codex found' : null, c.claude ? 'Claude Code found' : null].filter(Boolean).join(' · ') || 'None found' })),
        el('p.mod-what', { text: 'If you pay for ChatGPT or Claude, he can do his background thinking and long project work on those plans instead of OpenRouter credit. He uses the Codex CLI and Claude Code, signed in with your own accounts.' }),
        el('div.btn-row.space-s', {}, ext('https://developers.openai.com/codex/cli', 'Codex CLI'), ext('https://docs.anthropic.com/en/docs/claude-code/setup', 'Claude Code'),
          el('span.small.muted', { text: 'Install, sign in once, and he finds them.' }))))));

    // System monitor
    page.append(el('div.card', {}, el('div.mod', {}, el('div.mod-icon', {}, icon('gauge')),
      el('div', {}, el('div.key-head', {}, el('h2', { text: 'System monitor' }), el('span.badge.ok', { text: 'Included' })),
        el('p.mod-what', { text: 'He watches your PC\'s health: temperatures, clocks, fans, power, drive health, memory and failed sign-ins, and warns you when something runs hot or fails. It uses LibreHardwareMonitor, which comes with him. It needs him to run as administrator, which start.bat asks Windows for once each start.' })))));
    setNext({});
  },
};

// ============================================================ 9. finish
const finish = {
  title: 'Start Jarvis',
  done: (o) => Boolean(o.finishedAt),
  say: (o) => (o.finishedAt ? 'Everything is in place. Press Start Jarvis to start me, or restart me if I\'m already running, so I pick up your changes.'
    : 'That\'s everything. Here\'s what we set up. Press Start Jarvis, and I\'ll come online and send you a message on Discord to say hello.'),
  async render(page, { el, api, say, setNext, toast }) {
    page.append(head(el, 'Step 9', 'Start Jarvis', 'A last look at what\'s set up, then he starts.'));
    const [o, ready, mods, conn] = await Promise.all([api.get('/api/overview'), api.get('/api/ready'), api.get('/api/modules'), api.get('/api/connections')]);
    const row = (label, ok, detail, kind) => el('li', {}, el('span', { text: label }), el('span.small.muted', { text: detail ?? '' }), el(`span.badge.${ok ? 'ok' : kind ?? 'bad'}`, { text: ok ? 'Ready' : kind === 'warn' ? 'Not yet' : 'Missing' }));
    page.append(el('div.grid.two', {},
      el('div.card', {}, el('h2', { text: 'Needed' }), el('ul.check-list.space', {},
        row('Discord bot', o.discord.token, o.discord.app ? `application ${o.discord.app}` : ''),
        row('Your server', Boolean(o.discord.guild), ''),
        row('You as owner', Boolean(o.owner.ids), o.owner.name || ''),
        row('Brain (OpenRouter)', o.keys.openrouter), row('Ears (Groq)', o.keys.groq),
        row('Name and personality', o.you.saved || (!o.fresh && Boolean(o.owner.name)), o.owner.name || ''))),
      el('div.card', {}, el('h2', { text: 'Extras' }), el('ul.check-list.space', {},
        ...['tavily', 'fish', 'nvidia', 'github'].map((k) => row({ tavily: 'Web search', fish: 'Fish voices', nvidia: 'Feelings reader', github: 'GitHub token' }[k], o.keys[k], '', 'warn')),
        ...mods.map((m) => row(m.name, m.installed, '', 'warn')),
        row('Google', conn.google.signedIn, conn.google.email ?? '', 'warn')))));
    const out = el('div');
    const start = el('button.btn.primary', { type: 'button', text: ready.running ? 'Restart Jarvis' : 'Start Jarvis', disabled: !ready.ready, on: { click: async () => {
      start.disabled = true;
      const r = await api.post('/api/finish');
      if (!r.ok) { out.replaceChildren(status(el, 'bad', 'He couldn\'t be started from here. Double-click start.bat in his folder.')); start.disabled = false; return; }
      ctxRefresh();
      out.replaceChildren(el('div.card.big-done.space', {}, el('div.orb.talking', {}, el('span'), el('span'), el('span')),
        el('h1', { text: r.restarted ? 'Restarting…' : 'Jarvis is starting…' }),
        el('p.lead', { style: 'margin:10px auto 0', text: r.restarted ? 'He\'s restarting with your changes. Back in about ten seconds.' : 'A window opens and Windows asks once to run him as administrator: say Yes. In about a minute he comes online and sends you a DM on Discord.' }),
        el('div.tips', {},
          el('div.card', {}, el('h3', { text: 'Talk to him' }), el('p.small.muted.space-s', { text: 'DM him, or start a message with "Jarvis" in your server.' })),
          el('div.card', {}, el('h3', { text: 'Call him' }), el('p.small.muted.space-s', { text: 'Join a voice channel and say "Jarvis, join me". He joins and listens.' })),
          el('div.card', {}, el('h3', { text: 'Change anything' }), el('p.small.muted.space-s', { text: 'Tell him, or open setup.bat again to add keys, models and connections.' }))),
        el('div.btn-row.space', { style: 'justify-content:center' }, el('button.btn', { type: 'button', text: 'Close setup', on: { click: async () => { await api.post('/api/quit'); window.close(); } } }))));
      say(r.restarted ? 'Restarting now with your changes.' : 'Starting up. Say yes when Windows asks. I\'ll message you on Discord in about a minute.');
    } } });
    const ctxRefresh = () => document.querySelector('.step-link.active')?.classList.add('done');
    page.append(el('div.card.space', {},
      ready.ready ? el('p', { text: ready.running ? 'Jarvis is running now. Restart him to use the new settings.' : 'Everything needed is ready.' }) : status(el, 'bad', `Still missing: <b>${ready.missing.map(esc).join(', ')}</b>. Go back to those steps first.`),
      el('div.btn-row.space', {}, start), out));
    setNext({ enabled: false, label: 'Done', hint: '' });
  },
};

export const STEPS = [welcome, pc, tour, discordStep, keys, you, models, connections, finish];
