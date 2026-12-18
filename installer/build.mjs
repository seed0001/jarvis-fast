// Builds dist\OpenSteward-Setup.exe: the Windows installer of the OpenSteward application.
//
//   node installer/build.mjs            (scripts/release.mjs runs it for every release)
//
// What goes in (laid out in installer\stage exactly as it is installed):
//   - every file of the project that git knows or would add (never anything .gitignore keeps out: no .env, no data\,
//     no models\), except the installer's own sources, the old downloader (bootstrap\) and the .bat files
//   - the installed packages: node_modules, gui\node_modules (the window's 3D packages), tools\share\node_modules
//   - Electron (from tools\screen\electron), as OpenSteward.exe with OpenSteward's icon and version on it, and
//     resources\app (installer\shim) which hands over to gui\desktop.js
//   - Node itself (the node.exe running this build) as runtime\node.exe: the assistant runs on it
//
// Needs: Inno Setup 6 (winget install JRSoftware.InnoSetup), and `npm install` once in installer\ (rcedit).
// Signing: set OPENSTEWARD_SIGN to a command line with {file} in it (for example a signtool or Azure Trusted Signing
// call); OpenSteward.exe, the installer and the uninstaller are then signed with it. Unset: nothing is signed.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const STAGE = path.join(HERE, 'stage');
const STAGE_CONFIG = path.join(HERE, 'stage-config');
const OUT = path.join(ROOT, 'dist');
const fail = (msg) => { console.error(`[!] ${msg}`); process.exit(1); };
const step = (msg) => console.log(`[*] ${msg}`);
const version = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

// ---- the tools ----
const iscc = [
  path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
  path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Inno Setup 6', 'ISCC.exe'),
  path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Inno Setup 6', 'ISCC.exe'),
].find((p) => existsSync(p));
if (!iscc) fail('Inno Setup 6 isn\'t installed. Run: winget install JRSoftware.InnoSetup');
const rcedit = path.join(HERE, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');
if (!existsSync(rcedit)) fail('rcedit isn\'t installed. Run: npm install   (in the installer folder)');
const electron = path.join(ROOT, 'tools', 'screen', 'electron');
if (!existsSync(path.join(electron, 'electron.exe'))) fail('Electron isn\'t in tools\\screen\\electron (setup\'s "Desktop window" part downloads it).');
for (const d of ['node_modules', path.join('gui', 'node_modules', 'three')]) if (!existsSync(path.join(ROOT, d))) fail(`${d} is missing: run npm install first.`);

// Copies a folder with robocopy (fast, long paths), leaving out folders and files by name.
function copyDir(from, to, { xd = [], xf = [] } = {}) {
  const r = spawnSync('robocopy', [from, to, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:1', '/W:1', ...(xd.length ? ['/XD', ...xd] : []), ...(xf.length ? ['/XF', ...xf] : [])], { stdio: 'inherit', windowsHide: true });
  if (r.status === null || r.status >= 8) fail(`copying ${from} failed (robocopy ${r.status})`);
}

// ---- the stage ----
step(`OpenSteward ${version}: laying out the application in installer\\stage`);
rmSync(STAGE, { recursive: true, force: true });
rmSync(STAGE_CONFIG, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
mkdirSync(STAGE_CONFIG, { recursive: true });

// The project's own files: what git tracks plus what it would add, so nothing ignored (secrets, data, models) can go in.
const LEFT_OUT = [/^installer\//, /^bootstrap\//, /^dist\//, /^\.github\//, /^\.gitignore$/, /^\.gitattributes$/, /\.bat$/i];
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\0').filter(Boolean).filter((f) => !LEFT_OUT.some((re) => re.test(f)) && existsSync(path.join(ROOT, f)));
for (const f of files) {
  const to = f.startsWith('config/') ? path.join(STAGE_CONFIG, f.slice('config/'.length)) : path.join(STAGE, f);
  mkdirSync(path.dirname(to), { recursive: true });
  copyFileSync(path.join(ROOT, f), to);
}
step(`${files.length} project files`);

step('the packages');
// onnxruntime ships its engines for every system: only the Windows ones are used here. Model caches are the builder's own.
copyDir(path.join(ROOT, 'node_modules'), path.join(STAGE, 'node_modules'), { xd: ['.cache', 'darwin', 'linux'] });
// The window's packages (three, ez-tree); sharp is only used to make the artwork.
copyDir(path.join(ROOT, 'gui', 'node_modules'), path.join(STAGE, 'gui', 'node_modules'), { xd: ['.cache', 'sharp', '@img', 'detect-libc', 'semver'] });
if (existsSync(path.join(ROOT, 'tools', 'share', 'node_modules'))) copyDir(path.join(ROOT, 'tools', 'share', 'node_modules'), path.join(STAGE, 'tools', 'share', 'node_modules'), { xd: ['.cache'] });

step('Electron, as OpenSteward.exe');
copyDir(electron, STAGE, { xf: ['default_app.asar'] });
renameSync(path.join(STAGE, 'electron.exe'), path.join(STAGE, 'OpenSteward.exe'));
const app = path.join(STAGE, 'resources', 'app');
mkdirSync(app, { recursive: true });
copyFileSync(path.join(HERE, 'shim', 'main.js'), path.join(app, 'main.js'));
writeFileSync(path.join(app, 'package.json'), `${JSON.stringify({ ...JSON.parse(readFileSync(path.join(HERE, 'shim', 'package.json'), 'utf8')), version }, null, 2)}\n`);
execFileSync(rcedit, [path.join(STAGE, 'OpenSteward.exe'),
  '--set-icon', path.join(ROOT, 'branding', 'icon.ico'),
  '--set-file-version', version, '--set-product-version', version,
  '--set-version-string', 'ProductName', 'OpenSteward',
  '--set-version-string', 'FileDescription', 'OpenSteward',
  '--set-version-string', 'CompanyName', 'OpenSteward',
  '--set-version-string', 'LegalCopyright', 'OpenSteward and its contributors. Built on Electron (MIT).',
  '--set-version-string', 'OriginalFilename', 'OpenSteward.exe',
  '--set-version-string', 'InternalName', 'OpenSteward'], { stdio: 'inherit' });

step(`Node ${process.version}, as runtime\\node.exe`);
mkdirSync(path.join(STAGE, 'runtime'), { recursive: true });
copyFileSync(process.execPath, path.join(STAGE, 'runtime', 'node.exe'));

// The uninstaller uses it from the folder.
copyFileSync(path.join(HERE, 'stop-running.ps1'), path.join(STAGE, 'tools', 'stop-running.ps1'));

// ---- nothing of the builder's own may be in it ----
const FORBIDDEN = [/^\.env/i, /^data$/i, /^models$/i, /^gui-token$/i, /\.pem$/i];
for (const name of readdirSync(STAGE)) if (FORBIDDEN.some((re) => re.test(name))) fail(`"${name}" got into the stage: it must never ship. Nothing was built.`);
const walk = (dir, out = []) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f, out); else out.push(f); } return out; };
const bad = walk(STAGE).filter((f) => /(^|\\)(\.env(\..*)?|gui-token|memory\.db|token\.json|client\.json)$/i.test(f) && !/\\node_modules\\/i.test(f));
if (bad.length) fail(`these must never ship:\n  ${bad.join('\n  ')}\nNothing was built.`);

// ---- signing (only when a command is given) ----
const signCmd = (process.env.OPENSTEWARD_SIGN ?? '').trim();
const sign = (file) => {
  if (!signCmd) return;
  step(`signing ${path.basename(file)}`);
  const r = spawnSync(signCmd.replaceAll('{file}', `"${file}"`), { shell: true, stdio: 'inherit' });
  if (r.status !== 0) fail(`signing ${file} failed`);
};
sign(path.join(STAGE, 'OpenSteward.exe'));

// ---- the installer ----
step('compiling the installer (a few minutes: it packs about a gigabyte)');
mkdirSync(OUT, { recursive: true });
const args = [`/DAppVersion=${version}`, `/DStage=${STAGE}`, `/DStageConfig=${STAGE_CONFIG}`, `/DOut=${OUT}`, '/Qp'];
// Inno signs the installer and its uninstaller itself with the same command ($f is the file).
if (signCmd) args.push(`/Ssigner=${signCmd.replaceAll('{file}', '$f')}`, '/DSignTool=signer');
const r = spawnSync(iscc, [...args, path.join(HERE, 'OpenSteward.iss')], { stdio: 'inherit' });
if (r.status !== 0) fail(`Inno Setup ended with ${r.status}`);
const exe = path.join(OUT, 'OpenSteward-Setup.exe');
const mb = Math.round(statSync(exe).size / 1024 / 1024);
console.log(`[✓] ${exe} (${mb} MB)${signCmd ? ', signed' : ', not signed'}`);
