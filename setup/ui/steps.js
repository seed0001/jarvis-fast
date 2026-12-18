// The nine steps of setup. Each has a title (a word, or a function of the overview), what the top line says as it opens (say), when it counts as done (done), and
// render(page, ctx), which builds the page and sets the Next button. leave(ctx) runs before moving on and can stop it.
// The assistant's name is whatever the owner gave them on the Welcome screen: every screen reads it from ctx when it is drawn
// (ctx.name inside a sentence, ctx.Name where one starts; "your assistant" until they have a name).
import { discordArt, hero, ICONS } from './art.js';
import { tour } from './how.js';
import { bus } from './app.js';

const icon = (name) => { const s = document.createElement('span'); s.innerHTML = ICONS[name] ?? ''; return s.firstChild; };
const svgNode = (markup) => { const d = document.createElement('div'); d.innerHTML = markup; return d.firstElementChild; };
const ext = (url, text) => { const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noreferrer'; a.className = 'btn small'; a.innerHTML = `<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`; a.append(text); return a; };
const head = (el, eyebrow, title, lead) => el('div.page-head', {}, el('div.eyebrow', { text: eyebrow }), el('h1', { text: title }), lead ? el('p.lead', { text: lead }) : null);
const status = (el, kind, text) => el(`div.status.${kind}`, {}, el('span', { text: kind === 'ok' ? '✓' : kind === 'bad' ? '!' : 'i' }), el('div', { html: text }));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ============================================================ 1. welcome
// The assistant is named here, before anything else: until a name is saved, Next is off and no other step opens (app.js).
const welcomeSay = (o) => (!o.assistant ? 'Before anything else, give your assistant a name. It is what they answer to, and what every screen here calls them.'
  : o.fresh ? `Hello. I'm ${o.assistant}. In the next few minutes we'll get me running on your PC and in your Discord server. I'll explain each part as we go, so you'll know exactly what I am and how I work. When you're ready, press Let's begin.`
    : 'Welcome back. This is my setup. Everything you set up before is kept. Pick any step on the left to change keys, add models, or connect accounts.');
const welcome = {
  title: 'Welcome',
  done: (o) => Boolean(o.assistant),
  say: welcomeSay,
  render(page, ctx) {
    const { el, api, say, setNext, toast } = ctx;
    let changing = false;

    // The one box and button that name them; also used to change the name later.
    const nameForm = (now) => {
      const input = el('input', { type: 'text', value: now, placeholder: 'Their name', maxLength: 30, attrs: { spellcheck: 'false', autocomplete: 'off', 'aria-label': 'What will you call them?' } });
      const out = el('div');
      const save = el('button.btn.primary', { type: 'button', text: now ? 'Save name' : 'Name them' });
      const submit = async () => {
        if (!input.value.trim()) { input.focus(); toast('Type a name for them first.'); return; }
        save.disabled = true;
        const r = await api.post('/api/name', { name: input.value });
        save.disabled = false;
        if (!r.ok) { out.replaceChildren(status(el, 'bad', esc(r.message ?? 'That name couldn\'t be saved.'))); return; }
        changing = false;
        await ctx.refresh();
        draw();
        say(now ? `From now on I'm ${r.name}.` : welcomeSay(ctx.overview));
      };
      save.addEventListener('click', submit);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
      const cancel = now ? el('button.btn.ghost', { type: 'button', text: 'Cancel', on: { click: () => { changing = false; draw(); } } }) : null;
      setTimeout(() => { input.focus(); input.select(); }, 0);
      return el('div', {}, el('div.name-form', {}, input, save, cancel), out);
    };

    const draw = () => {
      const o = ctx.overview;
      if (!o.assistant) {
        // Not named yet: the whole screen is the question.
        page.replaceChildren(el('div.hero', {},
          el('div', {},
            el('div.eyebrow', { text: o.fresh ? 'First-time setup' : 'Setup' }),
            el('h1', { html: 'What will you <span>call them</span>?' }),
            el('p.lead', { text: 'This is your own AI assistant, and they don\'t have a name yet. Give them one. It is what they answer to in Discord and in voice calls, and what this setup calls them from here on.' }),
            el('div.card.space.name-card', {}, nameForm(''),
              el('p.small.muted.space-s', { text: 'Up to 30 characters. You can change it later, here.' }))),
          el('div.hero-art', { html: hero('') })));
        setNext({ enabled: false, label: 'Next', hint: 'Name them to go on.' });
        return;
      }
      page.replaceChildren(el('div.hero', {},
        el('div', {},
          el('div.eyebrow', { text: o.fresh ? 'First-time setup' : 'Setup' }),
          el('h1', { html: `Let's bring <span>${esc(o.assistant)}</span> to life.` }),
          el('p.lead', { text: `${o.assistant} is your own AI assistant. They live in your Discord server, where you talk to them by text or in voice calls, and they run on this PC with full control of it: files, programs, the web, even your mouse and keyboard. This setup gets everything ready and explains how they work as you go.` }),
          changing
            ? el('div.card.space.name-card', {}, el('h3', { text: 'What will you call them?' }), el('div.space-s', {}, nameForm(o.assistant)))
            : el('div.name-now.space', {}, el('span.small.muted', { text: 'Their name' }), el('b', { text: o.assistant }),
              el('button.btn.small.ghost', { type: 'button', text: 'Change name', on: { click: () => { changing = true; draw(); } } })),
          el('div.facts', {},
            el('div.fact', {}, el('b', { text: '≈ 15 min' }), el('span.small.muted', { text: 'for the essentials' })),
            el('div.fact', {}, el('b', { text: '2 keys' }), el('span.small.muted', { text: 'needed: OpenRouter and Groq' })),
            el('div.fact', {}, el('b', { text: 'Your PC' }), el('span.small.muted', { text: 'everything stays on it' }))),
          el('div.card.space', {},
            el('h3', { text: 'What you\'ll need' }),
            el('ul.need-list', {},
              el('li', { text: 'A Discord account, and a server where you can add bots (your own is perfect).' }),
              el('li', { text: 'An OpenRouter account with about $5 of credit: their brain. A normal day of talking costs cents.' }),
              el('li', { text: 'A free Groq account: their ears in voice calls.' }),
              el('li', { text: 'Optional: space and a good graphics card for the local models (screen control, music). We\'ll check what yours can run.' })))),
        el('div.hero-art', { html: hero(ctx.initial) })));
      setNext({ enabled: true, label: o.fresh ? 'Let\'s begin' : 'Next' });
    };
    draw();
  },
};

// ============================================================ 2. your PC
const pc = {
  title: 'Your PC',
  done: (o) => o.step > 1,
  say: 'First, your PC. I\'ve checked what it has, and each line says why I need it. Green means it\'s ready. Anything grey is fine for now but limits some optional parts, and I\'ll tell you which.',
  async render(page, { el, api, setNext, toast, name: n }) {
    page.append(head(el, 'Step 2', 'Your PC', `What this computer has, and what each part of ${n} needs from it.`));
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
      page.append(status(el, 'bad', `<b>${fail.map((c) => esc(c.label)).join(', ')}</b> won't run ${esc(n)}. ${fail.some((c) => c.id === 'node') ? 'Install Node.js 22.5 or newer from nodejs.org, then open setup again.' : ''}`));
      setNext({ enabled: !fail.some((c) => c.id === 'windows' || c.id === 'node'), hint: 'Fix the red lines to go on.' });
    }
  },
};

// ============================================================ 3. how they work
// The page lives in how.js.

// ============================================================ 4. Discord
const discordStep = {
  title: 'Discord bot',
  done: (o) => o.discord.token && o.discord.guild && Boolean(o.owner.ids),
  say: (o) => (o.discord.guild ? 'My Discord bot is set up. You can check it here, or move on.'
    : 'Now we make my Discord account: a bot that belongs to you. It takes five small steps in Discord\'s Developer Portal, and I\'ll show you exactly where to click. Press Open the Developer Portal to start.'),
  async render(page, ctx) {
    const { el, api, say, setNext, toast, name: n, Name: N } = ctx;
    const DISCORD_ART = discordArt(n);
    page.append(head(el, 'Step 4', 'Create their Discord bot', `${N} logs in to Discord as a bot account that belongs to you. Five steps in Discord's Developer Portal; the pictures show where to click.`));
    const subs = el('div.sub-steps'); const body = el('div');
    page.append(subs, body);
    let info = await api.get('/api/discord');
    let sub = !info.ok ? 0 : !(info.intents.members && info.intents.content) ? 2 : !info.guilds.length ? 3 : 4;
    const names = ['Create the app', 'Copy the token', 'Two switches', 'Invite them', 'You and your server'];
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
        el('li', { html: `Name it <b>${esc(n)}</b>, tick the box to agree to Discord's terms, and click <b>Create</b>.` })),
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
          el('p.small.muted.space-s', { text: 'The token is their password: it goes only to Discord for this check and into the .env file in their folder, nowhere else.' })],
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
          el('p.small.muted.space-s', { text: 'Members lets them know who is in your server; Message Content lets them read what people write. Then click Save Changes.' }),
          el('div.btn-row.space', {}, info.ok ? ext(info.portal, 'Open their Bot page') : null, recheck)],
        DISCORD_ART.intents, 'Bot page, further down: Privileged Gateway Intents.');
      },

      () => {
        let which = 'full';
        const opts = el('div.grid', {}, ...Object.entries(info.permissions ?? {}).map(([k, p]) => {
          const c = el(`label.choice${k === which ? '.on' : ''}`, {}, el('input', { type: 'radio', name: 'perm', checked: k === which, on: { change: (e) => { which = k; opts.querySelectorAll('.choice').forEach((x) => x.classList.toggle('on', x.contains(e.target))); } } }), el('div', {}, el('b', { text: p.label }), el('div.small.muted', { text: p.why })));
          return c;
        }));
        const wait = el('div');
        const invite = el('button.btn.primary', { type: 'button', text: 'Invite them to your server', on: { click: async () => {
          const r = await api.get(`/api/discord/invite?which=${which}`);
          if (r.ok) window.open(r.url, '_blank');
          say('Discord opened in your browser. Pick your server and press Continue, then Authorize. I\'ll notice the moment I arrive.');
          wait.replaceChildren(status(el, 'info', 'Waiting for them to join your server…'));
          const t = setInterval(async () => {
            info = await api.get('/api/discord');
            if (info.guilds?.length) { clearInterval(t); say(`I'm in. I can see ${info.guilds.map((g) => g.name).join(' and ')}.`); sub = 4; draw(); }
          }, 3000);
          setTimeout(() => clearInterval(t), 10 * 60_000);
        } } });
        return walk([el('h2', { text: '4 · Invite them to your server' }),
          el('p', { text: 'How much may they do in your server?' }), opts,
          info.guilds?.length ? status(el, 'ok', `They're already in <b>${info.guilds.map((g) => esc(g.name)).join(', ')}</b>. You can invite them to another server too.`) : null,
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
          el('div.card', {}, el('h2', { text: '5 · Your server' }), el('p.small.muted.space-s', { text: 'They work in this server: its channels and voice calls.' }),
            el('div.grid.space', {}, ...(info.guilds ?? []).map((g) => el(`label.choice${g.id === chosen ? '.on' : ''}`, {}, el('input', { type: 'radio', name: 'guild', checked: g.id === chosen, on: { change: (e) => { chosen = g.id; e.target.closest('.grid').querySelectorAll('.choice').forEach((x) => x.classList.toggle('on', x.contains(e.target))); } } }),
              el('div.who', {}, g.icon ? el('img', { src: g.icon, alt: '' }) : el('span.avatar'), el('b', { text: g.name })))))),
          el('div.card', {}, el('h2', { text: 'You, their owner' }), el('p.small.muted.space-s', { text: 'They take orders only from their owner. This is the Discord account that owns the application, read from Discord.' }),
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
    page.append(head(el, 'Step 5', 'Keys', 'Each key gives them one ability. Two are needed; the rest are optional. Every key is checked live the moment you paste it, and saved only in .env on this PC.'));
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

// ============================================================ 6. make them yours
const you = {
  title: 'Make them yours',
  done: (o) => o.you.saved || (!o.fresh && Boolean(o.owner.name)),
  say: 'Now the fun part: making me yours. Tell me your name, pick my personality or describe your own, and choose my voice. You can change all of this later just by telling me.',
  async render(page, ctx) {
    const { el, api, say, preview, setNext, toast, refresh, name: n } = ctx;
    page.append(head(el, 'Step 6', 'Make them yours', 'Your name, their personality, their voice and your rules. All of it can be changed later by telling them.'));
    const me = await api.get('/api/you');
    const overview = await api.get('/api/overview');
    let persona = me.persona; let voiceId = me.voice?.voiceId ?? 'edge:en-GB-RyanNeural'; let voiceName = me.voice?.name ?? 'Ryan';
    const name = el('input', { type: 'text', value: me.name || '', placeholder: 'What should they call you?' });
    page.append(el('div.card', {}, el('h2', { text: 'Your name' }), el('p.small.muted.space-s', { text: 'They call you by it, and file what they learn about you under it.' }), el('div.space-s', {}, name),
      // The assistant's own name was chosen on the Welcome screen; it is shown here, not asked again.
      el('div.name-now.space', {}, el('span.small.muted', { text: 'Their name' }), el('b', { text: n }),
        el('button.btn.small.ghost', { type: 'button', text: 'Change it on Welcome', on: { click: () => ctx.go(0) } }))));

    // personality
    const text = el('textarea', { value: persona, placeholder: 'Pick a personality above, or write your own here. {name} becomes your name, {assistant} becomes theirs.' });
    text.addEventListener('input', () => { persona = text.value; presets.querySelectorAll('.preset').forEach((p) => p.classList.remove('on')); });
    const presets = el('div.presets', {}, me.presets.map((p) => el(`button.preset${persona && p.text.replaceAll('{name}', name.value || '{name}') === persona ? '.on' : ''}`, { type: 'button', on: { click: (e) => {
      presets.querySelectorAll('.preset').forEach((x) => x.classList.remove('on')); e.currentTarget.classList.add('on');
      persona = p.text.replaceAll('{name}', name.value.trim() || '{name}'); text.value = persona;
    } } }, el('b', { text: p.name }), el('span', { text: p.about }))));
    const describe = el('input', { type: 'text', placeholder: 'Or describe them in your words: "a laid-back surfer who\'s secretly a genius"' });
    const write = el('button.btn.small', { type: 'button', text: 'Write it for me', on: { click: async () => {
      if (!describe.value.trim()) { toast('Describe them first.'); return; }
      write.disabled = true; write.textContent = 'Writing…';
      const r = await api.post('/api/persona/write', { name: name.value.trim() || 'my owner', description: describe.value });
      write.disabled = false; write.textContent = 'Write it for me';
      if (!r.ok) { toast(r.message); return; }
      persona = r.text; text.value = r.text; presets.querySelectorAll('.preset').forEach((x) => x.classList.remove('on'));
      say('Here\'s who I\'ll be. Change anything you like.');
    } } });
    page.append(el('div.card', {}, el('h2', { text: 'Their personality' }), el('p.small.muted.space-s', { text: 'This is the first thing in their instructions: who they are to you, and how they talk.' }),
      el('div.space', {}, presets), el('div.secret.space', {}, describe, write), el('div.space-s', {}, text)));

    // voice
    const vlist = el('div.voice-list');
    const accent = el('select'); const gender = el('select', {}, el('option', { value: '', text: 'Any voice' }), el('option', { value: 'Male', text: 'Male' }), el('option', { value: 'Female', text: 'Female' }));
    const all = await api.get('/api/voices');
    accent.append(el('option', { value: '', text: 'Every accent' }), ...[...new Set(all.map((v) => v.accent))].map((a) => el('option', { value: a, text: a })));
    const play = (id) => preview(`Hello${name.value.trim() ? ` ${name.value.trim()}` : ''}. This is how I'd sound.`, id);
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
    page.append(el('div.card', {}, el('h2', { text: 'Their voice' }), el('p.small.muted.space-s', { text: 'Click a voice to hear it. Microsoft\'s neural voices are free.' }), el('div.filters', {}, accent, gender), vlist, fishBox));

    // rules
    const rules = el('div.rules-list');
    const addRule = (v = '') => { const i = el('input', { type: 'text', value: v, placeholder: 'For example: Never post in #announcements without asking me.' }); rules.append(el('div.rule-row', {}, i, el('button.btn.small.ghost', { type: 'button', text: 'Remove', on: { click: (e) => e.target.closest('.rule-row').remove() } }))); };
    (me.rules.length ? me.rules : ['']).forEach(addRule);
    page.append(el('div.card', {}, el('h2', { text: 'Your rules' }), el('p.small.muted.space-s', { text: 'Rules they always follow, above their personality. Optional; you can also tell them "from now on…" any time.' }),
      el('div.space', {}, rules), el('div.btn-row.space-s', {}, el('button.btn.small', { type: 'button', text: 'Add a rule', on: { click: () => addRule() } }))));

    const out = el('div');
    page.append(out);
    const doSave = async () => {
      const r = await api.post('/api/you', { name: name.value, persona: text.value, voiceId, voiceName, rules: [...rules.querySelectorAll('input')].map((i) => i.value) });
      if (!r.ok) { out.replaceChildren(status(el, 'bad', esc(r.message))); say(r.message); return false; }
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
    page.append(head(el, 'Step 7', 'Local models', 'Optional parts that run on this PC. Each one downloads once, checked against its published checksum, and stays in their folder.'));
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
  async render(page, { el, api, say, setNext, toast, name: n }) {
    page.append(head(el, 'Step 8', 'Connections', 'Link them to your accounts. Each is optional, and each can be added later by opening setup again.'));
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
          el('li', { html: `Open Google Cloud and <b>create a project</b> named ${esc(n)}.` }),
          el('li', { html: `Open <b>Google Auth Platform</b> (OAuth consent screen): click Get started, name it ${esc(n)}, choose <b>External</b>, add your email, and finish. Under <b>Audience</b>, add yourself as a test user, or press <b>Publish app</b> so the sign-in doesn't expire after 7 days.` }),
          el('li', { html: 'Open <b>Clients</b> → <b>Create client</b> → type <b>Desktop app</b> → Create, then <b>Download JSON</b>.' }),
          el('li', { html: 'Choose that file below, then <b>Sign in with Google</b>. They turn on the Google APIs themselves.' })),
        el('div.btn-row', {}, ext('https://console.cloud.google.com/projectcreate', 'Create the project'), ext('https://console.cloud.google.com/auth/overview', 'Consent screen'), ext('https://console.cloud.google.com/auth/clients', 'Clients'),
          el('button.btn.small', { type: 'button', text: g.client ? 'Replace client file' : 'Choose client file', on: { click: () => file.click() } }), file, signIn),
        gOut))));

    // GitHub
    page.append(el('div.card', {}, el('div.mod', {}, el('div.mod-icon', {}, icon('github')),
      el('div', {}, el('div.key-head', {}, el('h2', { text: 'GitHub' }), el(`span.badge.${c.gh || c.github ? 'ok' : ''}`, { text: c.gh ? 'GitHub CLI found' : c.github ? 'Token saved' : 'Not connected' })),
        el('p.mod-what', { text: 'Your repositories, issues, pull requests and releases. They use the GitHub CLI if it\'s signed in on this PC, or the token from the keys step.' }),
        c.gh ? el('p.small.muted.space-s', { text: 'The GitHub CLI is installed. If it\'s signed in (gh auth login), they use it. Nothing else to do.' })
          : el('div.btn-row.space-s', {}, ext('https://cli.github.com/', 'Get the GitHub CLI'), el('span.small.muted', { text: 'or add a GitHub token on the keys step.' }))))));

    // Subscriptions
    page.append(el('div.card', {}, el('div.mod', {}, el('div.mod-icon', {}, icon('plan')),
      el('div', {}, el('div.key-head', {}, el('h2', { text: 'ChatGPT and Claude plans' }), el(`span.badge.${c.codex || c.claude ? 'ok' : ''}`, { text: [c.codex ? 'Codex found' : null, c.claude ? 'Claude Code found' : null].filter(Boolean).join(' · ') || 'None found' })),
        el('p.mod-what', { text: 'If you pay for ChatGPT or Claude, they can do their background thinking and long project work on those plans instead of OpenRouter credit. They use the Codex CLI and Claude Code, signed in with your own accounts.' }),
        el('div.btn-row.space-s', {}, ext('https://developers.openai.com/codex/cli', 'Codex CLI'), ext('https://docs.anthropic.com/en/docs/claude-code/setup', 'Claude Code'),
          el('span.small.muted', { text: 'Install, sign in once, and your assistant finds them.' }))))));

    // System monitor
    page.append(el('div.card', {}, el('div.mod', {}, el('div.mod-icon', {}, icon('gauge')),
      el('div', {}, el('div.key-head', {}, el('h2', { text: 'System monitor' }), el('span.badge.ok', { text: 'Included' })),
        el('p.mod-what', { text: 'They watch your PC\'s health: temperatures, clocks, fans, power, drive health, memory and failed sign-ins, and warn you when something runs hot or fails. It uses LibreHardwareMonitor, which comes with them. It needs them to run as administrator, which start.bat asks Windows for once each start.' })))));
    setNext({});
  },
};

// ============================================================ 9. finish
const finish = {
  title: (o) => `Start ${o?.assistant || 'them'}`,
  done: (o) => Boolean(o.finishedAt),
  say: (o) => (o.finishedAt ? `Everything is in place. Press Start ${o.assistant} to start me, or restart me if I'm already running, so I pick up your changes.`
    : `That's everything. Here's what we set up. Press Start ${o.assistant}, and I'll come online and send you a message on Discord to say hello.`),
  async render(page, { el, api, say, setNext, toast, name: n, Name: N }) {
    page.append(head(el, 'Step 9', `Start ${n}`, 'A last look at what\'s set up, then they start.'));
    const [o, ready, mods, conn] = await Promise.all([api.get('/api/overview'), api.get('/api/ready'), api.get('/api/modules'), api.get('/api/connections')]);
    const row = (label, ok, detail, kind) => el('li', {}, el('span', { text: label }), el('span.small.muted', { text: detail ?? '' }), el(`span.badge.${ok ? 'ok' : kind ?? 'bad'}`, { text: ok ? 'Ready' : kind === 'warn' ? 'Not yet' : 'Missing' }));
    page.append(el('div.grid.two', {},
      el('div.card', {}, el('h2', { text: 'Needed' }), el('ul.check-list.space', {},
        row('Their name', Boolean(o.assistant), o.assistant || ''),
        row('Discord bot', o.discord.token, o.discord.app ? `application ${o.discord.app}` : ''),
        row('Your server', Boolean(o.discord.guild), ''),
        row('You as owner', Boolean(o.owner.ids), o.owner.name || ''),
        row('Brain (OpenRouter)', o.keys.openrouter), row('Ears (Groq)', o.keys.groq),
        row('Your name and their personality', o.you.saved || (!o.fresh && Boolean(o.owner.name)), o.owner.name || ''))),
      el('div.card', {}, el('h2', { text: 'Extras' }), el('ul.check-list.space', {},
        ...['tavily', 'fish', 'nvidia', 'github'].map((k) => row({ tavily: 'Web search', fish: 'Fish voices', nvidia: 'Feelings reader', github: 'GitHub token' }[k], o.keys[k], '', 'warn')),
        ...mods.map((m) => row(m.name, m.installed, '', 'warn')),
        row('Google', conn.google.signedIn, conn.google.email ?? '', 'warn')))));
    const out = el('div');
    const start = el('button.btn.primary', { type: 'button', text: ready.running ? `Restart ${n}` : `Start ${n}`, disabled: !ready.ready, on: { click: async () => {
      start.disabled = true;
      const r = await api.post('/api/finish');
      if (!r.ok) { out.replaceChildren(status(el, 'bad', 'They couldn\'t be started from here. Double-click start.bat in their folder.')); start.disabled = false; return; }
      ctxRefresh();
      out.replaceChildren(el('div.card.big-done.space', {}, el('div.orb.talking', {}, el('span'), el('span'), el('span')),
        el('h1', { text: r.restarted ? 'Restarting…' : `${N} is starting…` }),
        el('p.lead', { style: 'margin:10px auto 0', text: r.restarted ? 'They\'re restarting with your changes. Back in about ten seconds.' : 'A window opens and Windows asks once to run them as administrator: say Yes. In about a minute they come online and send you a DM on Discord.' }),
        el('div.tips', {},
          el('div.card', {}, el('h3', { text: 'Talk to them' }), el('p.small.muted.space-s', { text: `DM them, or start a message with "${n}" in your server.` })),
          el('div.card', {}, el('h3', { text: 'Call them' }), el('p.small.muted.space-s', { text: `Join a voice channel and say "${N}, join me". They join and listen.` })),
          el('div.card', {}, el('h3', { text: 'Change anything' }), el('p.small.muted.space-s', { text: 'Tell them, or open setup.bat again to add keys, models and connections.' }))),
        el('div.btn-row.space', { style: 'justify-content:center' }, el('button.btn', { type: 'button', text: 'Close setup', on: { click: async () => { await api.post('/api/quit'); window.close(); } } }))));
      say(r.restarted ? 'Restarting now with your changes.' : 'Starting up. Say yes when Windows asks. I\'ll message you on Discord in about a minute.');
    } } });
    const ctxRefresh = () => document.querySelector('.step-link.active')?.classList.add('done');
    page.append(el('div.card.space', {},
      ready.ready ? el('p', { text: ready.running ? `${N} is running now. Restart them to use the new settings.` : 'Everything needed is ready.' }) : status(el, 'bad', `Still missing: <b>${ready.missing.map(esc).join(', ')}</b>. Go back to those steps first.`),
      el('div.btn-row.space', {}, start), out));
    setNext({ enabled: false, label: 'Done', hint: '' });
  },
};

export const STEPS = [welcome, pc, tour, discordStep, keys, you, models, connections, finish];
