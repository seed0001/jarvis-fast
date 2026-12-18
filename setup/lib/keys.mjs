// Every key the setup app asks for: what it is for, what it costs, where to get it, and a live check that spends
// nothing (each check reads the account: no search, no speech, no reply is made), except NVIDIA's, which has no
// read-only check and makes one 1-token reply. Keys are never logged or sent anywhere but their own service.

const timeout = () => AbortSignal.timeout(15_000);
async function get(url, headers) {
  const r = await fetch(url, { headers, signal: timeout() });
  let body = null;
  try { body = await r.json(); } catch { /* not json */ }
  return { status: r.status, ok: r.ok, body, headers: r.headers };
}
const refused = (r, what) => ({ ok: false, message: r.status === 401 || r.status === 403 ? `${what} turned this key down. Check you copied all of it.` : `${what} answered ${r.status}. Try again in a moment.` });

export const KEYS = [
  {
    id: 'openrouter', env: 'OPENROUTER_API_KEY', name: 'OpenRouter', required: true, role: 'Their brain',
    what: 'Every reply {assistant} writes comes from a language model reached through OpenRouter: one account, hundreds of models. The default is DeepSeek V4 Flash: fast, strong with tools, and cheap.',
    cost: 'Pay as you go. Add credit (from $5); a normal day of talking costs cents. The key page shows what is left.',
    url: 'https://openrouter.ai/settings/keys', steps: ['Sign in at openrouter.ai (Google, GitHub or email).', 'Open Settings → Credits and add credit.', 'Open Settings → API Keys, click Create Key, name it {assistant}, and copy it.'],
    pattern: /^sk-or-v1-[A-Za-z0-9]{40,}$/,
    async check(key) {
      const r = await get('https://openrouter.ai/api/v1/key', { Authorization: `Bearer ${key}` });
      if (!r.ok) return refused(r, 'OpenRouter');
      const d = r.body?.data ?? {};
      const c = await get('https://openrouter.ai/api/v1/credits', { Authorization: `Bearer ${key}` }).catch(() => null);
      const left = c?.ok ? (c.body?.data?.total_credits ?? 0) - (c.body?.data?.total_usage ?? 0) : null;
      const low = left != null && left < 0.5;
      return { ok: true, warn: low ? 'The account has almost no credit. {Assistant} can\'t reply until you add some at openrouter.ai/settings/credits.' : null,
        message: `Key works${d.label && !/^sk-/.test(d.label) ? ` ("${d.label}")` : ''}.${left != null ? ` Credit left: $${left.toFixed(2)}.` : ''}${d.limit != null ? ` This key's own limit: $${d.limit}.` : ''}` };
    },
  },
  {
    id: 'groq', env: 'GROQ_API_KEY', name: 'Groq', required: true, role: 'Their ears',
    what: 'In voice calls, what people say is turned into text by Whisper large-v3 running on Groq: about a quarter of a second a line.',
    cost: 'Free tier: about 2 hours of speech an hour. When it runs out, their local backup ear takes over (if you install it on the models page).',
    url: 'https://console.groq.com/keys', steps: ['Sign in at console.groq.com.', 'Open API Keys and click Create API Key.', 'Name it {assistant} and copy it (it is shown once).'],
    pattern: /^gsk_[A-Za-z0-9]{40,}$/,
    async check(key) {
      const r = await get('https://api.groq.com/openai/v1/models', { Authorization: `Bearer ${key}` });
      if (!r.ok) return refused(r, 'Groq');
      const ids = (r.body?.data ?? []).map((m) => m.id);
      const has = ids.includes('whisper-large-v3-turbo');
      return { ok: true, warn: has ? null : 'The key works, but Groq didn\'t list whisper-large-v3-turbo for it.', message: `Key works. ${ids.filter((i) => /whisper/.test(i)).length} Whisper models available.` };
    },
  },
  {
    id: 'tavily', env: 'TAVILY_API_KEY', name: 'Tavily', required: false, role: 'Web search',
    what: 'Lets {assistant} search the web and read pages, for news, facts, prices and research.',
    cost: 'Free: 1,000 searches a month. Paid plans add more.',
    url: 'https://app.tavily.com/home', steps: ['Sign up at app.tavily.com.', 'Your key is on the home page: click the copy button.'],
    pattern: /^tvly-[A-Za-z0-9-]{20,}$/,
    async check(key) {
      const r = await get('https://api.tavily.com/usage', { Authorization: `Bearer ${key}` });
      if (!r.ok) return refused(r, 'Tavily');
      const k = r.body?.key ?? {}; const a = r.body?.account ?? {};
      const used = k.usage ?? a.plan_usage; const limit = k.limit ?? a.plan_limit;
      return { ok: true, message: `Key works${a.current_plan ? ` (${a.current_plan} plan)` : ''}.${used != null && limit ? ` ${used} of ${limit} searches used this month.` : ''}` };
    },
  },
  {
    id: 'fish', env: 'FISH_API_KEY', name: 'Fish Audio', required: false, role: 'Premium voices',
    what: 'Thousands of lifelike voices, including character voices, and your own cloned voice. Without it they speak with Microsoft\'s free neural voices, which are good too.',
    cost: 'Pay as you go, about $15 per million characters spoken.',
    url: 'https://fish.audio/app/api-keys/', steps: ['Sign in at fish.audio.', 'Open API Keys and create a key.', 'Add credit under Billing.'],
    // No format check: Fish has changed what its keys look like (a key from a new account was turned away here as
    // "doesn't look like a Fish Audio key", 2026-12-17). Fish itself decides.
    async check(key) {
      const auth = { Authorization: `Bearer ${key}` };
      const r = await get('https://api.fish.audio/wallet/self/api-credit', auth);
      if (!r.ok) {
        // The wallet can say no to a good key (a new account with no wallet yet). The key's own voice list is asked
        // too: if Fish accepts the key there, it works.
        const m = await get('https://api.fish.audio/model?self=true&page_size=1', auth).catch(() => null);
        if (m?.ok) return { ok: true, message: 'Key works.', warn: 'Fish Audio shows no API credit on this account yet. Add credit under Billing at fish.audio, or their voice falls back to the free one.' };
        return r.status === 401 || r.status === 403
          ? { ok: false, message: `Fish Audio turned this key down (${r.status}${r.body?.message ? `: ${r.body.message}` : ''}). Copy the secret key itself from fish.audio → API Keys (shown once when created), not its name or id.` }
          : refused(r, 'Fish Audio');
      }
      // The API credit balance reads $0 on accounts paying by plan, whose voices work fine, so it isn't shown as a
      // problem: if Fish ever can't speak a line, it is said in the free voice instead.
      const credit = Number(r.body?.credit);
      return { ok: true, message: `Key works.${Number.isFinite(credit) && credit > 0 ? ` API credit: $${credit.toFixed(2)}.` : ''}` };
    },
  },
  {
    id: 'nvidia', env: 'NVIDIA_API_KEY', name: 'NVIDIA', required: false, role: 'Their feelings reader',
    what: 'Their pressure system reads every line said to them (mood, urgency, whether it needs them) with a fast NVIDIA model. Without it, Groq does this instead.',
    cost: 'Free credits for developers at build.nvidia.com.',
    url: 'https://build.nvidia.com/settings/api-keys', steps: ['Sign in at build.nvidia.com.', 'Open Settings → API Keys and click Generate API Key.', 'Copy it (it starts with nvapi-).'],
    pattern: /^nvapi-[A-Za-z0-9_-]{30,}$/,
    async check(key) {
      const r = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST', signal: timeout(), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'nvidia/nemotron-3.5-lightning-30b-a3b', messages: [{ role: 'user', content: 'ok' }], max_tokens: 1 }),
      });
      if (!r.ok) return refused({ status: r.status }, 'NVIDIA');
      return { ok: true, message: 'Key works.' };
    },
  },
  {
    id: 'github', env: 'GITHUB_TOKEN', name: 'GitHub', required: false, role: 'Code and repositories',
    what: 'Lets {assistant} read and work with your repositories, issues and pull requests. If the GitHub CLI (gh) is signed in on this PC, they use that and need no token.',
    cost: 'Free.',
    url: 'https://github.com/settings/personal-access-tokens/new', steps: ['Sign in at github.com.', 'Create a fine-grained token: pick the repositories they may use and the permissions (Contents, Issues, Pull requests).', 'Copy the token.'],
    pattern: /^(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})$/,
    async check(key) {
      const r = await get('https://api.github.com/user', { Authorization: `Bearer ${key}`, 'User-Agent': 'jarvis-setup' });
      if (!r.ok) return refused(r, 'GitHub');
      return { ok: true, message: `Key works: signed in as ${r.body?.login}.` };
    },
  },
];

export const keyById = (id) => KEYS.find((k) => k.id === id);

// The public view of a key for the page: no check function, no pattern.
export const describe = (k, present) => ({ id: k.id, env: k.env, name: k.name, required: k.required, role: k.role, what: k.what, cost: k.cost, url: k.url, steps: k.steps, present });

export async function checkKey(id, value) {
  const k = keyById(id);
  if (!k) return { ok: false, message: 'Unknown key.' };
  const v = String(value ?? '').trim();
  if (!v) return { ok: false, message: 'Paste the key first.' };
  if (k.pattern && !k.pattern.test(v)) {
    // The pattern is a hint only (services change their formats): a key that doesn't match is still tried.
    const res = await k.check(v).catch((err) => ({ ok: false, message: `Couldn't reach ${k.name}: ${err.message}` }));
    return res.ok ? res : { ...res, message: `${res.message} (It also doesn't look like a ${k.name} key.)` };
  }
  return k.check(v).catch((err) => ({ ok: false, message: `Couldn't reach ${k.name}: ${err.message}` }));
}
