// Publishes a release that every installed copy of Jarvis is told about (src/updater.js).
//
//   npm run release -- patch            1.0.0 → 1.0.1   (also: minor, major, or an exact version like 1.2.0)
//   npm run release -- minor --notes "What changed, in a line or a paragraph"
//
// It checks the folder has nothing uncommitted, sets the new version in package.json, package-lock.json and
// gui/package.json, commits it, tags it vX.Y.Z, pushes the branch and the tag, and publishes the GitHub release
// (notes: --notes, else GitHub writes them from the commits since the last release) with OpenSteward-Setup.exe attached.
// Needs git and the gh CLI signed in.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sh = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const fail = (msg) => { console.error(`[!] ${msg}`); process.exit(1); };

const args = process.argv.slice(2);
const bump = args.find((a) => !a.startsWith('--')) ?? 'patch';
const ni = args.indexOf('--notes');
const notes = ni >= 0 ? args[ni + 1] : null;
if (ni >= 0 && !notes) fail('--notes needs the text after it.');

const readJson = (f) => JSON.parse(readFileSync(path.join(ROOT, f), 'utf8'));
const writeJson = (f, d) => writeFileSync(path.join(ROOT, f), `${JSON.stringify(d, null, 2)}\n`);

const pkg = readJson('package.json');
const cur = String(pkg.version).split('.').map((n) => parseInt(n, 10) || 0);
const next = /^\d+\.\d+\.\d+$/.test(bump) ? bump
  : bump === 'major' ? `${cur[0] + 1}.0.0` : bump === 'minor' ? `${cur[0]}.${cur[1] + 1}.0` : bump === 'patch' ? `${cur[0]}.${cur[1]}.${cur[2] + 1}`
  : fail(`"${bump}" is not patch, minor, major or a version like 1.2.0.`);
const tag = `v${next}`;

if (sh('git', ['status', '--porcelain'])) fail('There are uncommitted changes. Commit them first, then release.');
try { sh('gh', ['auth', 'status']); } catch { fail('The gh CLI is not signed in (gh auth login).'); }
if (sh('git', ['tag', '--list', tag])) fail(`${tag} already exists.`);
const branch = sh('git', ['rev-parse', '--abbrev-ref', 'HEAD']);

console.log(`[*] ${pkg.version} → ${next} on ${branch}`);
pkg.version = next;
writeJson('package.json', pkg);
const files = ['package.json'];
if (existsSync(path.join(ROOT, 'package-lock.json'))) {
  const lock = readJson('package-lock.json');
  lock.version = next;
  if (lock.packages?.['']) lock.packages[''].version = next;
  writeJson('package-lock.json', lock);
  files.push('package-lock.json');
}
if (existsSync(path.join(ROOT, 'gui', 'package.json'))) {
  const gui = readJson('gui/package.json');
  gui.version = next;
  writeJson('gui/package.json', gui);
  files.push('gui/package.json');
}

// OpenSteward-Setup.exe, the installer new owners download and every installed copy updates with (installer/build.mjs):
// built now, with the new version in it, and attached to the release below. If it doesn't build, nothing is released
// and the version goes back.
console.log('[*] building OpenSteward-Setup.exe (the installer)');
const built = spawnSync(process.execPath, [path.join(ROOT, 'installer', 'build.mjs')], { cwd: ROOT, stdio: 'inherit' });
const setupExe = path.join(ROOT, 'dist', 'OpenSteward-Setup.exe');
if (built.status !== 0 || !existsSync(setupExe)) {
  sh('git', ['checkout', '--', ...files]);
  fail('OpenSteward-Setup.exe didn\'t build. Nothing was released; the version is back where it was.');
}

sh('git', ['add', ...files]);
sh('git', ['commit', '-m', `Release ${tag}`]);
sh('git', ['tag', '-a', tag, '-m', `OpenSteward ${tag}`]);
console.log('[*] pushing');
sh('git', ['push', 'origin', branch]);
sh('git', ['push', 'origin', tag]);
console.log('[*] publishing the release');
const url = sh('gh', ['release', 'create', tag, setupExe, '--title', `OpenSteward ${tag}`, '--verify-tag', ...(notes ? ['--notes', notes] : ['--generate-notes'])]);
console.log(`[✓] ${tag} published: ${url}`);
console.log('    Every running copy is told within a few hours (and a minute after it starts).');
