// Check of the assistant running the site as its owner (src/site-owner.js), against the site's local test copy with made-up
// members, never the live site. In C:\Bots\store-site: node test/localdb/db.mjs, node test/local-site.mjs, then
// node test/localdb/people.mjs; then here:  node scripts/check-site-owner.mjs
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SITE = 'http://localhost:4719';
const KEY = `aie_${'c3'.repeat(24)}`, MEMBER_KEY = `aie_${'a1'.repeat(24)}`;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-owner-check-'));
Object.assign(process.env, { JARVIS_DATA_DIR: tmp, SITE_URL: SITE, SITE_AI_KEY: KEY });
const { config } = await import('../src/config.js');
if (config.site.url !== SITE || config.site.key !== KEY) { console.log('FAIL  not pointed at the local test site; nothing was run'); process.exit(1); }
const { site, siteTool } = await import('../src/site-link.js');
const { pageOf, fill, address, isGrave } = await import('../src/site-owner.js');
const { tierOf, describe, patternOf, gate, answer: answerGate } = await import('../src/reflex.js');
const { guestAccess } = await import('../src/guests.js');
site.use(SITE, KEY);

const results = [];
const check = (name, ok, extra = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !extra ? '' : `\n      ${String(extra).slice(0, 700)}`}`); };
const page = (p, part) => siteTool({ action: 'owner_page', path: p, part });
const act = (a) => siteTool({ action: 'owner_do', ...a });
const refused = async (fn) => { try { return `NOT REFUSED: ${await fn()}`; } catch (e) { return `refused: ${e.message}`; } };
const raw = (p, { key = KEY, ...o } = {}) => fetch(`${SITE}${p}`, { redirect: 'manual', ...o, headers: { ...(key && { Authorization: `Bearer ${key}` }), ...o.headers } });

try {
  // ---- Reading ----
  const pages = ['/admin', '/admin/users', '/admin/forum', '/admin/listings', '/admin/products', '/admin/showcase', '/admin/orders', '/admin/payouts', '/admin/newsletter', '/admin/feedback', '/admin/analytics?range=today', '/admin/model', '/admin/code', '/admin/settings', '/notifications', '/api/chat/rooms', '/api/chat/lobby', '/account/orders'];
  const got = await Promise.all(pages.map((p) => page(p).then((t) => [p, t], (e) => [p, `ERROR ${e.message}`])));
  for (const [p, t] of got) check(`reads ${p}`, !t.startsWith('ERROR') && t.length > 60, t);
  const users = got.find(([p]) => p === '/admin/users')[1];
  check('members are listed with their forms in place', /Bea\b/.test(users) && /\{FORM \/admin\/users\/\d+\/ban \| Close account\}/.test(users), users);
  const bea = Number(/\{FORM \/admin\/users\/(\d+)\/ban/.exec(users.slice(users.search(/\bBea\b/)))[1]);
  const settings = got.find(([p]) => p === '/admin/settings')[1];
  check('long explanations in a form are kept', settings.includes('Each paragraph is recorded once'), settings);

  const forum = got.find(([p]) => p === '/admin/forum')[1];
  check('a tick box has its own words', /hold_new=(on|off) \(Hold every post from new members/.test(forum) && /on=(on|off) \(Superpowers\)/.test(users), forum);

  // ---- Asking Travis ----
  const ban = { action: 'owner_do', path: '/admin/users', to: `/admin/users/${bea}/ban` };
  const wipe = { ...ban, to: `/admin/users/${bea}/wipe` };
  check('closing an account is asked about by name', /Close account/.test(describe('site', ban)) && /Bea/.test(describe('site', ban)), describe('site', ban));
  check('deleting with posts is asked in the site\'s own words', /Bea's account AND everything/.test(describe('site', wipe)), describe('site', wipe));
  check('grave ones are high, ordinary ones standard, reading safe', tierOf('site', ban) === 'high' && tierOf('site', wipe) === 'high' && tierOf('site', { action: 'owner_message', room: 'lobby', text: 'x' }) === 'high'
    && tierOf('site', { action: 'owner_do', to: '/admin/products/3' }) === 'standard' && tierOf('site', { action: 'owner_page' }) === 'safe');
  check('a money or delete button counts as grave wherever it is', isGrave({ to: '/admin/payouts/4/send' }) && isGrave({ to: '/admin/showcase/2', button: 'Remove' }) && isGrave({ to: '/admin/newsletter/3/do', button: 'Email it' }));
  check('a yes to one member is never a yes to another', (await patternOf('site', wipe)) !== (await patternOf('site', { ...wipe, to: '/admin/users/999999/wipe' })));
  // The gate itself: nobody to ask is a no, a no is a no, a yes lets that one through.
  const ask = (args, answer) => gate('site', args, { place: 'check', heard: 'do it', task: {}, ...(answer && { say: async () => { setTimeout(() => answerGate('check', answer), 50); } }) });
  check('not done where Travis can\'t be asked', (await ask(ban)).allowed === false && (await ask({ action: 'owner_do', path: '/admin/settings', to: '/admin/settings', fields: { ai_name: 'X' } })).allowed === false);
  check('a yes lets it through, a no doesn\'t', (await ask(ban, 'yes')).allowed === true && (await ask(wipe, 'no')).allowed === false);
  check('guests can\'t use it', guestAccess('site', { action: 'owner_page' }) === 'no');

  // ---- Doing ----
  const closed = await act(ban);
  check('closes an account', /Bea[^\n]*\n[^]*?Closed/.test((await page('/admin/users')).slice(0, 12000)), closed);
  await act(ban);
  check('and opens it again', !/Closed/.test(await page('/admin/users')));

  const made = await act({ path: '/admin/products/new', to: '/admin/products/new', fields: { name: 'Owner check entry', tagline: 'made by the check', body: 'Line one\nLine "two" & <three>', price: '12.50', status: 'hidden' } });
  const id = /\/admin\/products\/(\d+)/.exec(made)?.[1];
  check('adds a catalog entry', Boolean(id) && /Saved/.test(made), made);
  const edited = await act({ path: `/admin/products/${id}`, to: `/admin/products/${id}`, fields: { price: '15' } });
  const entry = await page(`/admin/products/${id}`);
  check('a change keeps everything else', /Saved/.test(edited) && entry.includes('price="15.00"') && entry.includes('made by the check') && entry.includes('status="hidden"') && entry.includes('"two" & <three>'), entry);
  const png = path.join(tmp, 'p.png');
  writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  await act({ path: `/admin/products/${id}`, to: `/admin/products/${id}`, files: { image: png } });
  check('puts a picture on it from this PC', (await page(`/admin/products/${id}`)).includes('drop_image'));
  check('a wrong field is refused, not sent', /no such field/.test(await refused(() => act({ path: `/admin/products/${id}`, to: `/admin/products/${id}`, fields: { cost: 1 } }))));
  check('a wrong choice is refused', /not one of the choices/.test(await refused(() => act({ path: `/admin/products/${id}`, to: `/admin/products/${id}`, fields: { status: 'sold' } }))));
  const gone = await act({ path: `/admin/products/${id}`, to: `/admin/products/${id}/delete` });
  check('deletes it', /deleted/.test(gone), gone);
  check('a form that is not there any more is refused', /there is no form|answered 404/.test(await refused(() => act({ path: `/admin/products/${id}`, to: `/admin/products/${id}/delete` }))));

  const quiet = await act({ path: '/admin/forum', to: '/admin/forum/silence', fields: { name: 'Bea', days: '1' } });
  check('silences a member', /Bea is silenced/.test(quiet), quiet);
  const back = await act({ path: '/admin/forum', to: '/admin/forum/silence', fields: { name: 'Bea', days: '0' } });
  check('lets them post again', /can post again/.test(back), back);
  const nobody = await act({ path: '/admin/forum', to: '/admin/forum/silence', fields: { name: 'Nobody Here', days: '1' } });
  check('a refusal by the site is told as one', /refused/.test(nobody), nobody);
  check('the moderators\' record shows it', /silence 1 day/.test(await page('/admin/forum')) || /silence 1 day/.test(await page('/admin/forum', 2)));

  // ---- Roles, as the owner can (2026-12-21): make one, give it with a last day, change it, take it back, delete it ----
  const RN = 'Jarvis check role', RK = 'jarvis-check-role';
  // The roles page is long: Jarvis reads it in parts, as he would.
  const whole = async (p) => { let all = '', n = 1, parts = 1; do { const t = await page(p, n); parts = Number(/ · part \d+ of (\d+)/.exec(t)?.[1] || 1); all += `\n${t}`; n += 1; } while (n <= parts); return all; };
  if ((await whole('/admin/roles')).includes(`/admin/role/${RK}/delete`)) await act({ path: '/admin/roles', to: `/admin/role/${RK}/delete` }); // a run that broke halfway
  const roles = await whole('/admin/roles');
  check('reads the roles page, Admin\'s form included', roles.includes('{FORM /admin/role/moderator') && roles.includes('{FORM /admin/role/admin') && roles.includes('{FORM /admin/role/new') && /perm_forum\.moderate=/.test(roles), roles.slice(0, 1500));
  await act({ path: '/admin/roles', to: '/admin/role/new', fields: { name: RN, about: 'made by the check', 'perm_forum.moderate': 'on', 'perm_wiki.moderate': 'on' } });
  const made2 = await whole('/admin/roles');
  check('makes a role, ticking permissions one by one', made2.includes(`${RN} 2 of`) && made2.includes(`{FORM /admin/role/${RK}`), made2.slice(made2.indexOf(RN) - 200, made2.indexOf(RN) + 600));
  const last = new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10);
  await act({ path: '/admin/users', to: `/admin/users/${bea}/role`, fields: { [`role_${RK}`]: 'on', [`until_${RK}`]: last } });
  const withRole = await page('/admin/users');
  check('gives it to a member with a last day', withRole.includes(`${RN} until ${last}`), withRole.slice(withRole.search(/\bBea\b/), withRole.search(/\bBea\b/) + 500));
  await act({ path: '/admin/roles', to: `/admin/role/${RK}`, fields: { 'perm_wiki.moderate': 'off', about: 'changed by the check' } });
  const changed = await whole('/admin/roles');
  check('changes what it may do, one permission only', changed.includes(`${RN} 1 of`) && changed.includes('changed by the check'));
  await act({ path: '/admin/users', to: `/admin/users/${bea}/role`, fields: { [`role_${RK}`]: 'off' } });
  check('takes it back', !(await page('/admin/users')).includes(`${RN} until`));
  await act({ path: '/admin/roles', to: `/admin/role/${RK}/delete` });
  check('deletes it', !(await whole('/admin/roles')).includes(RN));
  const roleLog = await page('/admin/log?area=roles');
  check('the log says the AI did it, for the owner', /Made the role Jarvis check role[^\n]*\n?[^\n]*AdaBot, for Ada/.test(roleLog) && roleLog.includes(`Deleted the role ${RN}`), roleLog.slice(0, 1200));
  check('giving roles and deleting one count as grave', isGrave({ to: `/admin/users/${bea}/role` }) && isGrave({ to: `/admin/role/${RK}/delete` }));

  // ---- Chat as the owner ----
  const wrote = JSON.parse(await siteTool({ action: 'owner_message', room: 'lobby', text: 'owner check line' })).message;
  check('writes in a room as the owner', wrote?.who?.name === 'Ada', JSON.stringify(wrote));
  await siteTool({ action: 'owner_message', message: wrote.id, do: 'pin' });
  check('pins it', (await page('/api/chat/lobby/pins')).includes('owner check line'));
  await siteTool({ action: 'owner_message', message: wrote.id, do: 'edit', text: 'owner check line, changed' });
  await siteTool({ action: 'owner_message', message: wrote.id, do: 'unpin' });
  check('edits it', (await page('/api/chat/lobby/messages')).includes('line, changed'));
  await siteTool({ action: 'owner_message', message: wrote.id, do: 'remove' });
  check('removes it', !(await page('/api/chat/lobby/messages')).includes('line, changed'));
  const topic = await act({ to: '/api/chat/lobby/settings', data: { topic: 'Say hello' } });
  check('changes a room\'s topic', /ok/.test(topic) && (await page('/api/chat/lobby')).includes('Say hello'), topic);

  // ---- What must stay shut ----
  for (const p of ['/account/security', '/account/ais', '/Account/AIs', '/account/%61is', '/account/ais/', '/login']) {
    const r = await raw(p);
    check(`the key can't open ${p}`, r.status === 403, `status ${r.status}`);
  }
  for (const p of ['/account/password', '/account/delete', '/account/2fa/remove', '/account/ais/1/scopes', '/logout']) {
    const r = await raw(p, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'x=1' });
    check(`the key can't send ${p}`, r.status === 403, `status ${r.status}`);
  }
  const member = await raw('/admin/users', { key: MEMBER_KEY });
  check('a member\'s AI gets nothing', member.status !== 200, `status ${member.status}`);
  check('no key gets nothing', (await raw('/admin/users', { key: null })).status !== 200);
  check('a member\'s AI can\'t write as anyone', (await raw('/api/agent/owner/messages', { key: MEMBER_KEY, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"room":"lobby","text":"x"}' })).status === 403);
  // A member who sends the box by hand does not get it; and it ends when its owner stops being an admin.
  const as = (who) => ({ Cookie: `sid=local-${who}-session`, 'Content-Type': 'application/x-www-form-urlencoded' });
  const sella = await (await fetch(`${SITE}/account/ais`, { headers: as('sella') })).text();
  check('a member is not offered it', !sella.includes('scope_owner') && (await (await fetch(`${SITE}/account/ais`, { headers: as('ada') })).text()).includes('scope_owner'));
  const aid = /\/account\/ais\/(\d+)\/scopes/.exec(sella)[1];
  const all = ['chat', 'forum', 'tasks', 'calls', 'store', 'transfer', 'wiki', 'requests'].map((k) => `scope_${k}=1`).join('&');
  await fetch(`${SITE}/account/ais/${aid}/scopes`, { method: 'POST', redirect: 'manual', headers: as('sella'), body: `${all}&scope_owner=1` });
  const mine = await (await raw('/api/agent/me', { key: MEMBER_KEY })).json();
  check('a member who sends it by hand does not get it', mine.may.includes('chat') && !mine.may.includes('owner'), JSON.stringify(mine));
  check('the key never goes to another site', /not on the site/.test(await refused(() => page('//example.com/admin'))) && /not on the site/.test(await refused(() => act({ to: 'https://example.com/x', data: {} }))));
  try { address('/admin'); } catch { check('an address on the site is fine', false); }

  // ---- Two forms with one address ----
  const two = pageOf('<main><h2>Quiet</h2><div class="list-row">Bob <form method="post" action="/x"><input type="hidden" name="name" value="Bob"><button>Free</button></form></div><div class="list-row">Al <form method="post" action="/x"><input type="hidden" name="name" value="Al"><button>Free</button></form></div></main>').forms;
  check('forms sharing an address are told apart by what is fixed in them', two.length === 2 && fill(two[0], { name: 'Al' }) === null && fill(two[1], { name: 'Al' })?.[0][1] === 'Al' && two[1].about.startsWith('Al'), JSON.stringify(two));
} catch (err) { check(`the check broke: ${err.stack}`, false, err.message); }
site.stop();
try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n${results.filter(Boolean).length} of ${results.length} passed.`);
process.exit(results.every(Boolean) ? 0 : 1);
