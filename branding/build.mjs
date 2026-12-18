// Builds OpenSteward's artwork from one definition of the mark: the icon (SVG, PNG sizes, .ico), the README banner,
// the social card and a desktop wallpaper. Pictures are rendered with Microsoft Edge, headless, in a throwaway profile.
//
//   node branding/build.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => existsSync(p));
if (!EDGE) { console.error('Microsoft Edge is needed to render the pictures.'); process.exit(1); }

// ---------- the mark: a key whose ring is open. The steward holds the keys; the open ring is the "Open". ----------
// Two colours only: a deep navy and one strong blue. Square ends and corners; nothing soft.
const NAVY = '#0b2545';
const BLUE = '#1557d6';
const GRAD = `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#103a7a"/><stop offset="1" stop-color="${NAVY}"/></linearGradient>`;
const KEY = (stroke) => `<g fill="none" stroke="${stroke}" stroke-width="44" stroke-linecap="butt" stroke-linejoin="miter">
    <path d="M164.1 115.3A92 92 0 1 1 115.3 164.1"/>
    <path d="M250 250L396 396M334 334l-38 38M384 384l-38 38"/>
  </g>`;
const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>${GRAD}</defs>
  <rect width="512" height="512" rx="84" fill="url(#g)"/>
  ${KEY('#fff')}
</svg>`;
const glyph = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="60 60 392 392" width="512" height="512">${KEY(NAVY)}</svg>`;

mkdirSync(HERE, { recursive: true });
writeFileSync(path.join(HERE, 'icon.svg'), tile);
writeFileSync(path.join(HERE, 'mark.svg'), glyph);

// ---------- pages for the wide pictures ----------
const font = (f) => readFileSync(path.join(ROOT, 'gui', 'fonts', f)).toString('base64');
const FONTS = `@font-face{font-family:'Space Grotesk';font-weight:300 700;src:url(data:font/woff2;base64,${font('space-grotesk.woff2')}) format('woff2')}
@font-face{font-family:Inter;font-weight:100 900;src:url(data:font/woff2;base64,${font('inter.woff2')}) format('woff2')}`;
const BASE = `${FONTS}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;overflow:hidden}
body{font-family:Inter,sans-serif;color:${NAVY};background:#fff;position:relative}
.word{font-family:'Space Grotesk',sans-serif;font-weight:700;letter-spacing:-0.04em;line-height:1;color:${NAVY}}
.word b{font-weight:700;color:${BLUE}}
.tag{color:#33475f;font-weight:500}
.facts{font-weight:650;letter-spacing:.2em;text-transform:uppercase;color:#5d6f88}
.facts i{font-style:normal;color:${BLUE};margin:0 .7em}
.rule{height:4px;width:96px;background:${BLUE}}
.tile svg{display:block;width:100%;height:100%}
.ghost{position:absolute;opacity:.055}.ghost svg{display:block;width:100%;height:100%}
.edge{position:absolute;left:0;top:0;bottom:0;width:14px;background:${NAVY}}`;
const page = (css, body) => `<!doctype html><html><head><meta charset="utf-8"><style>${BASE}${css}</style></head><body>${body}</body></html>`;
const FACTS = ['Voice', 'PC control', 'Discord', 'Memory', 'Music'].join('<i>/</i>');

const banner = page(`
body{background:linear-gradient(90deg,#fff 0%,#fff 55%,#eef3fa 100%)}
.ghost{width:620px;height:620px;right:-70px;top:-110px}
.row{position:absolute;inset:0;display:flex;align-items:center;gap:56px;padding:0 0 0 96px}
.tile{width:188px;height:188px;flex:none}
.word{font-size:108px}.rule{margin-top:22px}.tag{font-size:27px;margin-top:20px}.facts{margin-top:20px;font-size:15px}`,
`<div class="edge"></div><div class="ghost">${glyph}</div>
<div class="row"><div class="tile">${tile}</div><div><div class="word">Open<b>Steward</b></div><div class="rule"></div><div class="tag">Your own AI steward. Name them, talk to them, hand them the keys.</div><div class="facts">${FACTS}</div></div></div>`);

const social = page(`
body{background:linear-gradient(90deg,#fff 0%,#fff 50%,#eef3fa 100%)}
.ghost{width:900px;height:900px;right:-120px;top:-130px}
.col{position:absolute;left:110px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center}
.tile{width:150px;height:150px}
.word{font-size:124px;margin-top:40px}.rule{margin-top:26px}.tag{font-size:32px;margin-top:24px;max-width:860px;line-height:1.3}.facts{margin-top:30px;font-size:17px}`,
`<div class="edge"></div><div class="ghost">${glyph}</div>
<div class="col"><div class="tile">${tile}</div><div class="word">Open<b>Steward</b></div><div class="rule"></div><div class="tag">Your own AI steward for Windows and Discord. Name them, talk to them, hand them the keys.</div><div class="facts">${FACTS}</div></div>`);

const wallpaper = page(`
body{background:linear-gradient(135deg,#f7f9fc 0%,#e9eff7 100%)}
.ghost{width:1300px;height:1300px;right:-470px;top:-110px;opacity:.06}
.col{position:absolute;left:160px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center}
.tile{width:140px;height:140px}
.word{font-size:136px;margin-top:46px}.rule{margin-top:30px;width:120px;height:5px}.tag{font-size:34px;margin-top:28px}`,
`<div class="ghost">${glyph}</div>
<div class="col"><div class="tile">${tile}</div><div class="word">Open<b>Steward</b></div><div class="rule"></div><div class="tag">Name them. Talk to them. Hand them the keys.</div></div>`);

const iconPage = (px) => `<!doctype html><html><head><meta charset="utf-8"><style>*{margin:0;padding:0}html,body{width:${px}px;height:${px}px;overflow:hidden;background:transparent}svg{display:block;width:${px}px;height:${px}px}</style></head><body>${tile}</body></html>`;

// ---------- rendering ----------
const work = mkdtempSync(path.join(os.tmpdir(), 'opensteward-art-'));
const profile = path.join(work, 'profile');
function shoot(html, w, h, out, transparent = false) {
  const src = path.join(work, `${path.basename(out)}.html`);
  writeFileSync(src, html);
  execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-device-scale-factor=1',
    `--user-data-dir=${profile}`, `--window-size=${w},${h}`, ...(transparent ? ['--default-background-color=00000000'] : []), `--screenshot=${out}`, pathToFileURL(src).href], { stdio: 'ignore', timeout: 120_000 });
  if (!existsSync(out)) throw new Error(`not rendered: ${out}`);
  console.log(`  ${path.relative(ROOT, out)}  ${w}x${h}`);
}

try {
  shoot(banner, 1280, 400, path.join(HERE, 'banner.png'));
  shoot(social, 1280, 640, path.join(HERE, 'social-card.png'));
  shoot(wallpaper, 1920, 1080, path.join(HERE, 'wallpaper.png'));
  const SIZES = [16, 24, 32, 48, 64, 128, 256, 512];
  mkdirSync(path.join(HERE, 'icons'), { recursive: true });
  for (const s of SIZES) shoot(iconPage(s), s, s, path.join(HERE, 'icons', `icon-${s}.png`), true);

  // One .ico holding the PNG of every size Windows asks for.
  const inIco = SIZES.filter((s) => s <= 256);
  const pngs = inIco.map((s) => readFileSync(path.join(HERE, 'icons', `icon-${s}.png`)));
  const head = Buffer.alloc(6 + 16 * inIco.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(inIco.length, 4);
  let offset = head.length;
  inIco.forEach((s, i) => {
    const o = 6 + 16 * i;
    head.writeUInt8(s === 256 ? 0 : s, o); head.writeUInt8(s === 256 ? 0 : s, o + 1); head.writeUInt8(0, o + 2); head.writeUInt8(0, o + 3);
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pngs[i].length, o + 8); head.writeUInt32LE(offset, o + 12);
    offset += pngs[i].length;
  });
  writeFileSync(path.join(HERE, 'icon.ico'), Buffer.concat([head, ...pngs]));
  console.log(`  ${path.join('branding', 'icon.ico')}  ${inIco.join(', ')}`);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
