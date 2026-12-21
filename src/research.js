import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config, DATA_DIR } from './config.js';
import { log } from './log.js';

// Looking things up: the web through Tavily (the owner's key), research papers (arXiv, OpenAlex and Semantic Scholar, read in
// full from their PDFs), and GitHub (the owner's gh login). Long things (a page, a paper, a file) are kept in data/cache and
// handed back in parts, so nothing is cut off: the next part is asked for with `part`.

const PART = 12_000; // characters per part handed to the model
const CACHE = path.join(DATA_DIR, 'cache');
mkdirSync(CACHE, { recursive: true });
const UA = 'jarvis-fast (research assistant)';

const key = (s) => createHash('sha1').update(String(s)).digest('hex').slice(0, 16);
const cached = (id) => { const f = path.join(CACHE, `${key(id)}.txt`); return existsSync(f) ? readFileSync(f, 'utf8') : null; };
const keep = (id, text) => { writeFileSync(path.join(CACHE, `${key(id)}.txt`), text); return text; };

// One part of a long text, with how to get the next.
function inParts(text, part, title, again) {
  const n = Math.max(1, Math.floor(Number(part) || 1));
  const parts = Math.max(1, Math.ceil(text.length / PART));
  if (n > parts) return `${title}: there are only ${parts} part(s).`;
  const body = text.slice((n - 1) * PART, n * PART);
  return `${title}${parts > 1 ? ` (part ${n} of ${parts})` : ''}\n\n${body}${n < parts ? `\n\n[${parts - n} more part(s): ${again(n + 1)}]` : ''}`;
}

async function getJson(url, { headers = {}, timeout = 15_000, method = 'GET', body } = {}) {
  const res = await fetch(url, { method, headers: { 'User-Agent': UA, ...headers }, body, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw Object.assign(new Error(`${new URL(url).host} answered ${res.status}: ${text.slice(0, 200)}`), { status: res.status, headers: res.headers });
  }
  return res.json();
}

// ---- The web (Tavily) ----

export async function webSearch({ query, topic = 'general', time_range, max_results, full = false }) {
  if (!config.tavily.apiKey) return 'Error: TAVILY_API_KEY is empty in .env.';
  if (!String(query ?? '').trim()) return 'Error: no query given.';
  const body = {
    query: String(query),
    topic: ['general', 'news', 'finance'].includes(topic) ? topic : 'general',
    search_depth: config.tavily.depth,
    max_results: Math.max(1, Math.min(20, Math.floor(Number(max_results) || config.tavily.maxResults))),
    include_answer: 'basic',
    ...(full === true && { include_raw_content: 'markdown' }),
    ...(['day', 'week', 'month', 'year'].includes(time_range) && { time_range }),
  };
  const data = await getJson('https://api.tavily.com/search', { method: 'POST', timeout: 30_000, headers: { Authorization: `Bearer ${config.tavily.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const rows = (data.results ?? []).map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.published_date ? ` (${r.published_date})` : ''}\n   ${String(full && r.raw_content ? r.raw_content : r.content ?? '').trim()}`);
  const text = `${data.answer ? `Answer: ${data.answer}\n\n` : ''}${rows.join('\n\n') || 'No results.'}`;
  if (text.length <= PART) return text;
  const id = `search:${JSON.stringify(body)}`;
  keep(id, text);
  return inParts(text, 1, `Search "${query}"`, (n) => `read_page with url "${id}" and part ${n}`);
}

// A page read in full: Tavily's extract (it reads script-heavy sites and PDFs too), else the page fetched directly.
export async function readPage({ url, part = 1 }) {
  const u = String(url ?? '').trim();
  if (!u) return 'Error: no url given.';
  // Web pages only. Found 2026-12-20: a guest's turn asked it for file:///C:/Bots/... (the scripts on this PC), and each
  // went to Tavily (refused there, then tried directly). Files on the PC are read with read_file, and a guest can't.
  if (!/^https?:\/\//i.test(u) && !u.startsWith('search:')) return 'Error: read_page reads web pages (http or https addresses) only. A file on this PC is read with read_file.';
  let text = cached(u);
  if (text == null && u.startsWith('search:')) return 'Error: that search has expired; search again.';
  if (text == null) {
    if (/\.pdf($|\?)/i.test(u) || /arxiv\.org\/(abs|pdf)\//i.test(u)) text = await pdfText(arxivPdf(u) ?? u);
    else text = await extract(u);
    keep(u, text);
  }
  return inParts(text, part, u, (n) => `read_page with the same url and part ${n}`);
}

async function extract(url) {
  if (config.tavily.apiKey) {
    try {
      const data = await getJson('https://api.tavily.com/extract', { method: 'POST', timeout: 45_000, headers: { Authorization: `Bearer ${config.tavily.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ urls: [url], format: 'markdown', extract_depth: config.tavily.depth === 'advanced' ? 'advanced' : 'basic' }) });
      const got = data.results?.[0]?.raw_content;
      if (got?.trim()) return got.trim();
      log('error', { where: 'read_page', message: `Tavily couldn't read ${url}: ${JSON.stringify(data.failed_results ?? '').slice(0, 200)}; fetching it directly` });
    } catch (err) { log('error', { where: 'read_page', message: `Tavily extract failed (${err.message}); fetching it directly` }); }
  }
  const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  if (/pdf/i.test(res.headers.get('content-type') ?? '')) return pdfFromBuffer(Buffer.from(await res.arrayBuffer()));
  const html = await res.text();
  return html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|h\d|li|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
}

// ---- Research papers ----

const arxivId = (s) => /(?:arxiv\.org\/(?:abs|pdf|html)\/|arxiv:)?(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(v\d+)?/i.exec(String(s ?? ''))?.[1] ?? null;
const arxivPdf = (s) => { const id = arxivId(s); return id && /arxiv/i.test(s) || /^\d{4}\.\d{4,5}(v\d+)?$/.test(String(s).trim()) ? `https://arxiv.org/pdf/${id}` : null; };

async function arxivSearch(query, max) {
  const q = String(query).trim().split(/\s+/).map((w) => `all:${encodeURIComponent(w.replace(/[^\p{L}\p{N}.-]/gu, ''))}`).filter((w) => w !== 'all:').join('+AND+');
  const res = await fetch(`https://export.arxiv.org/api/query?search_query=${q}&start=0&max_results=${max}&sortBy=relevance`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`arXiv answered ${res.status}`);
  const xml = await res.text();
  const tag = (s, t) => (new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(s)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    title: tag(e, 'title'), year: tag(e, 'published').slice(0, 4), authors: [...e.matchAll(/<name>([^<]+)<\/name>/g)].map((m) => m[1]),
    abstract: tag(e, 'summary'), arxiv: arxivId(tag(e, 'id')), url: tag(e, 'id'), source: 'arXiv',
  }));
}

async function openAlexSearch(query, max) {
  const data = await getJson(`https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${max}`);
  return (data.results ?? []).map((w) => ({
    title: w.title ?? w.display_name, year: String(w.publication_year ?? ''), authors: (w.authorships ?? []).map((a) => a.author?.display_name).filter(Boolean),
    abstract: invertedToText(w.abstract_inverted_index), citations: w.cited_by_count, doi: w.doi?.replace(/^https?:\/\/doi\.org\//, ''),
    arxiv: arxivId(w.ids?.arxiv ?? (w.locations ?? []).map((l) => l.landing_page_url).find((u) => /arxiv/.test(u ?? ''))),
    pdf: w.best_oa_location?.pdf_url ?? w.open_access?.oa_url ?? null, url: w.doi ?? w.id, source: 'OpenAlex',
  }));
}
const invertedToText = (inv) => { if (!inv) return ''; const words = []; for (const [w, at] of Object.entries(inv)) for (const i of at) words[i] = w; return words.join(' '); };

async function semanticSearch(query, max) {
  const fields = 'title,year,authors,abstract,citationCount,externalIds,openAccessPdf,url,tldr';
  const data = await getJson(`https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=${max}&fields=${fields}`);
  return (data.data ?? []).map((p) => ({
    title: p.title, year: String(p.year ?? ''), authors: (p.authors ?? []).map((a) => a.name), abstract: p.abstract || p.tldr?.text || '',
    citations: p.citationCount, doi: p.externalIds?.DOI, arxiv: p.externalIds?.ArXiv ?? null, pdf: p.openAccessPdf?.url || null, url: p.url, source: 'Semantic Scholar',
  }));
}

// All three at once; the same paper from several is one entry. A source that's down or rate limited is named, and the
// others' results still come back.
export async function paperSearch({ query, max_results = 8, since_year }) {
  if (!String(query ?? '').trim()) return 'Error: no query given.';
  const max = Math.max(1, Math.min(25, Math.floor(Number(max_results) || 8)));
  const sources = [['arXiv', arxivSearch], ['OpenAlex', openAlexSearch], ['Semantic Scholar', semanticSearch]];
  const got = await Promise.allSettled(sources.map(([, fn]) => fn(query, max)));
  const failed = got.map((g, i) => (g.status === 'rejected' ? `${sources[i][0]} (${g.reason.message.slice(0, 100)})` : null)).filter(Boolean);
  const merged = new Map();
  const norm = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const g of got) for (const p of g.status === 'fulfilled' ? g.value : []) {
    if (!p.title) continue;
    const k = p.arxiv ? `arxiv:${p.arxiv}` : p.doi ? `doi:${p.doi.toLowerCase()}` : `t:${norm(p.title)}`;
    const t = `t:${norm(p.title)}`;
    const found = merged.get(k) ?? [...merged.values()].find((x) => `t:${norm(x.title)}` === t);
    if (found) {
      found.sources.add(p.source);
      found.citations = Math.max(found.citations ?? 0, p.citations ?? 0) || found.citations;
      found.arxiv ??= p.arxiv; found.doi ??= p.doi; found.pdf ??= p.pdf;
      if ((p.abstract ?? '').length > (found.abstract ?? '').length) found.abstract = p.abstract;
    } else merged.set(k, { ...p, sources: new Set([p.source]) });
  }
  let list = [...merged.values()];
  if (since_year) list = list.filter((p) => Number(p.year) >= Number(since_year));
  // Found by more sources first, then the most cited.
  list.sort((a, b) => b.sources.size - a.sources.size || (b.citations ?? 0) - (a.citations ?? 0));
  const rows = list.slice(0, max * 2).map((p, i) => {
    const id = p.arxiv ? `arXiv ${p.arxiv}` : p.doi ? `doi ${p.doi}` : p.url;
    const readable = p.arxiv || p.pdf ? ` | read it: read_paper "${p.arxiv ?? p.pdf}"` : '';
    return `${i + 1}. ${p.title} (${p.year || '?'})\n   ${p.authors.slice(0, 5).join(', ')}${p.authors.length > 5 ? ' et al.' : ''}${p.citations != null ? ` | ${p.citations} citations` : ''} | ${id}${readable}\n   ${String(p.abstract ?? '').slice(0, 700)}`;
  });
  return `${rows.join('\n\n') || 'No papers found.'}${failed.length ? `\n\n(Not answering this time: ${failed.join('; ')}.)` : ''}`;
}

// A paper read in full from its PDF: an arXiv id or address, a DOI, or a PDF address.
export async function readPaper({ id, part = 1 }) {
  const s = String(id ?? '').trim();
  if (!s) return 'Error: no paper given.';
  let text = cached(`paper:${s}`);
  if (text == null) {
    let pdf = arxivPdf(s) ?? (/^https?:\/\//i.test(s) ? s : null);
    if (!pdf && /^10\.\d{4,}\//.test(s)) {
      const w = await getJson(`https://api.openalex.org/works/doi:${encodeURIComponent(s)}`).catch(() => null);
      pdf = w?.best_oa_location?.pdf_url ?? (arxivId(w?.ids?.arxiv) && `https://arxiv.org/pdf/${arxivId(w.ids.arxiv)}`) ?? null;
      if (!pdf) return `No free PDF of ${s} is known (OpenAlex has none). Try read_page on its address, or web_search its title.`;
    }
    if (!pdf) return 'Error: give an arXiv id (2304.01373), an arxiv.org address, a DOI (10.xxxx/...), or a PDF address.';
    text = keep(`paper:${s}`, await pdfText(pdf));
  }
  return inParts(text, part, `Paper ${s}`, (n) => `read_paper with the same id and part ${n}`);
}

async function pdfText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return pdfFromBuffer(Buffer.from(await res.arrayBuffer()));
}
async function pdfFromBuffer(buf) {
  if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error('that address did not give a PDF');
  const { extractText, getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(buf));
  const { totalPages, text } = await extractText(doc, { mergePages: false });
  return text.map((t, i) => `[page ${i + 1} of ${totalPages}]\n${String(t).replace(/[ \t]+/g, ' ').replace(/(\w)-\n(\w)/g, '$1$2').trim()}`).join('\n\n');
}

// ---- GitHub ----

let ghToken = null;
function token() {
  if (config.githubToken) return Promise.resolve(config.githubToken);
  if (ghToken !== null) return Promise.resolve(ghToken);
  return new Promise((resolve) => execFile('gh', ['auth', 'token'], { windowsHide: true, timeout: 10_000 }, (err, out) => { ghToken = err ? '' : String(out).trim(); resolve(ghToken); }));
}
async function gh(p, { raw = false } = {}) {
  const t = await token();
  const res = await fetch(`https://api.github.com${p}`, {
    headers: { 'User-Agent': UA, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(t && { Authorization: `Bearer ${t}` }) },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 404) throw new Error(`GitHub has nothing at ${p.split('?')[0]} (no such repository, branch, file or issue)`);
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    throw new Error(`GitHub's limit was hit${reset ? `; it resets at ${new Date(reset * 1000).toLocaleTimeString()}` : ''}${t ? '' : ' (no login: gh auth login, or GITHUB_TOKEN in .env)'}`);
  }
  if (!res.ok) throw new Error(`GitHub answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
  return raw ? res.text() : res.json();
}
const repoOf = (r) => {
  const m = /(?:github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?(?:\/.*)?$/i.exec(String(r ?? '').trim());
  if (!m) throw new Error('give the repository as owner/name or its github.com address');
  return m[1];
};
const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? 0));

export async function github({ action, query, repo, path: p = '', ref, number, part = 1, sort }) {
  const q = encodeURIComponent(String(query ?? ''));
  switch (action) {
    case 'search_repos': {
      const d = await gh(`/search/repositories?q=${q}&per_page=15${sort ? `&sort=${sort}` : ''}`);
      return `${d.total_count} repositories.\n${d.items.map((r, i) => `${i + 1}. ${r.full_name} (★${k(r.stargazers_count)}, ${r.language ?? '?'}, updated ${r.pushed_at?.slice(0, 10)})\n   ${r.description ?? ''}`).join('\n') || 'None.'}`;
    }
    case 'search_code': {
      const d = await gh(`/search/code?q=${q}&per_page=20`);
      return `${d.total_count} files.\n${d.items.map((f, i) => `${i + 1}. ${f.repository.full_name}: ${f.path}`).join('\n') || 'None.'}\n(Read one with action file, its repo and path.)`;
    }
    case 'search_issues': {
      const d = await gh(`/search/issues?q=${q}&per_page=15`);
      return `${d.total_count} issues and pull requests.\n${d.items.map((x, i) => `${i + 1}. ${x.repository_url.split('/repos/')[1]}#${x.number} [${x.state}${x.pull_request ? ', PR' : ''}] ${x.title} (${x.comments} comments)`).join('\n') || 'None.'}`;
    }
    case 'repo': {
      const r = repoOf(repo);
      const [info, readme] = await Promise.all([gh(`/repos/${r}`), gh(`/repos/${r}/readme`, { raw: true }).catch(() => '(no README)')]);
      const head = `${info.full_name}: ${info.description ?? ''}\n★${k(info.stargazers_count)}, ${info.forks_count} forks, ${info.language ?? '?'}, default branch ${info.default_branch}, updated ${info.pushed_at?.slice(0, 10)}${info.license ? `, ${info.license.spdx_id}` : ''}\nClone: git clone ${info.clone_url}\n\nREADME:\n`;
      return inParts(head + readme, part, r, (n) => `github repo with the same repo and part ${n}`);
    }
    case 'tree': {
      const r = repoOf(repo);
      const branch = ref || (await gh(`/repos/${r}`)).default_branch;
      const d = await gh(`/repos/${r}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
      const prefix = String(p).replace(/^\/+|\/+$/g, '');
      const items = d.tree.filter((t) => !prefix || t.path === prefix || t.path.startsWith(`${prefix}/`)).map((t) => `${t.type === 'tree' ? '[dir] ' : ''}${t.path}${t.size ? ` (${k(t.size)} B)` : ''}`);
      return inParts(`${r}@${branch}${prefix ? ` under ${prefix}` : ''}: ${items.length} entries${d.truncated ? ' (GitHub cut the list short: give a path)' : ''}\n${items.join('\n')}`, part, `${r} files`, (n) => `github tree with the same repo and path, part ${n}`);
    }
    case 'file': {
      const r = repoOf(repo);
      const text = await gh(`/repos/${r}/contents/${String(p).replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`, { raw: true });
      return inParts(text, part, `${r}/${p}`, (n) => `github file with the same repo and path, part ${n}`);
    }
    case 'issue': {
      const r = repoOf(repo);
      const [x, comments] = await Promise.all([gh(`/repos/${r}/issues/${Number(number)}`), gh(`/repos/${r}/issues/${Number(number)}/comments?per_page=100`)]);
      const text = `${r}#${x.number} [${x.state}${x.pull_request ? ', PR' : ''}] ${x.title}\nby ${x.user?.login}, ${x.created_at?.slice(0, 10)}\n\n${x.body ?? ''}\n\n${comments.map((c) => `--- ${c.user?.login}, ${c.created_at?.slice(0, 10)}:\n${c.body}`).join('\n\n')}`;
      return inParts(text, part, `${r}#${number}`, (n) => `github issue with the same repo and number, part ${n}`);
    }
    default:
      return 'Error: action is one of search_repos, search_code, search_issues, repo, tree, file, issue.';
  }
}
