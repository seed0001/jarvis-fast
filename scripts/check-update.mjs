// Checks updating against the real latest release on GitHub, on throwaway copies (nothing here is touched, nothing is
// restarted, no packages are installed):
//   download  the release's zip unpacked, marked as an older version, with a user's own .env, data/ file and an edited
//             config/persona.md; updated; then: the new version, .env, data and persona as they were.
//   git       the repository cloned, put back one commit before the release; updated; then: at the release's tag.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as updater from '../src/updater.js';

let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? '  ok  ' : '  FAIL'} ${what}`); if (!cond) failed++; };
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const st = await updater.check();
if (st.error) { console.error(`[!] ${st.error}`); process.exit(1); }
console.log(`latest release: ${st.tag} (this folder: ${updater.version()})`);
const tmp = mkdtempSync(path.join(os.tmpdir(), 'jarvis-check-update-'));

try {
  // ---- download install ----
  console.log('download install:');
  const zip = path.join(tmp, 'r.zip');
  const r = await fetch(`https://api.github.com/repos/${updater.repo()}/zipball/${st.tag}`, { headers: { 'user-agent': 'jarvis-check', authorization: `Bearer ${sh('gh', ['auth', 'token'])}` } });
  writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
  sh('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${path.join(tmp, 'z')}' -Force`]);
  const copy = path.join(tmp, 'z', readdirSync(path.join(tmp, 'z'))[0]);
  const pj = path.join(copy, 'package.json');
  writeFileSync(pj, readFileSync(pj, 'utf8').replace(/"version":\s*"[^"]+"/, '"version": "0.0.1"'));
  writeFileSync(path.join(copy, '.env'), 'MINE=1\n');
  mkdirSync(path.join(copy, 'data'), { recursive: true });
  writeFileSync(path.join(copy, 'data', 'memory.txt'), 'mine');
  writeFileSync(path.join(copy, 'config', 'persona.md'), 'my own persona');
  const said = await updater.apply({ root: copy, install: false, restart: false });
  console.log(`  ${said}`);
  ok(updater.version(copy) === st.latest, `version is now ${st.latest}`);
  ok(readFileSync(path.join(copy, '.env'), 'utf8') === 'MINE=1\n', '.env untouched');
  ok(readFileSync(path.join(copy, 'data', 'memory.txt'), 'utf8') === 'mine', 'data/ untouched');
  ok(readFileSync(path.join(copy, 'config', 'persona.md'), 'utf8') === 'my own persona', 'config/persona.md kept');
  ok(existsSync(path.join(copy, 'data', 'update-manifest.json')), 'manifest written for the next update');
  const again = await updater.apply({ root: copy, install: false, restart: false });
  ok(/^Already up to date/.test(again), 'a second update says it is up to date');

  // ---- git install ----
  console.log('git install:');
  const clone = path.join(tmp, 'g');
  sh('git', ['clone', '--quiet', `https://github.com/${updater.repo()}.git`, clone]);
  sh('git', ['reset', '--quiet', '--hard', `${st.tag}~1`], clone);
  const before = updater.version(clone);
  const saidG = await updater.apply({ root: clone, install: false, restart: false });
  console.log(`  ${saidG}`);
  ok(updater.version(clone) === st.latest, `version ${before} → ${updater.version(clone)}`);
  ok(sh('git', ['describe', '--tags', '--exact-match'], clone) === st.tag, `checkout is at ${st.tag}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
