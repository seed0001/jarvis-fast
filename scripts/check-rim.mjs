// The rim round the screen (screen.js online/working/error): starts it the way Jarvis does at ready, snapshots each
// state from the overlay itself, and checks the line is on all four edges (the bottom over the taskbar too) in the
// right colour, and gone when Jarvis stops.   node scripts/check-rim.mjs
import path from 'node:path';
import sharp from 'sharp';
import { ROOT } from '../src/config.js';
import * as screen from '../src/screen.js';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = screen._test;
const file = (s) => path.join(ROOT, 'data', 'screen', 'logs', `rim-${s}.png`);
async function edges(f) {
  const { data, info } = await sharp(f).raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => { const i = (y * info.width + x) * info.channels; return [data[i], data[i + 1], data[i + 2], data[i + 3]]; };
  const mid = (fn) => fn(Math.floor(info.width / 2), Math.floor(info.height / 2));
  const at = { top: px(info.width >> 1, 1), bottom: px(info.width >> 1, info.height - 2), left: px(1, info.height >> 1), right: px(info.width - 2, info.height >> 1), middle: mid(px) };
  const kind = ([r, g, b, a]) => a < 40 ? 'none' : b > r + 60 ? 'blue' : r > b + 60 ? 'red' : 'other';
  return { size: `${info.width}x${info.height}`, ...Object.fromEntries(Object.entries(at).map(([k, v]) => [k, kind(v)])) };
}
const results = {};
await screen.online();
const o = T.overlay;
console.log('overlay', JSON.stringify(o.info.bounds), 'scale', o.info.scale);
await sleep(1500); await o.snapshot(file('online')); results.online = await edges(file('online'));
o.rim('working'); await sleep(1500); await o.snapshot(file('working')); results.working = await edges(file('working'));
screen.rimIssue(); await sleep(1500); await o.snapshot(file('error')); results.error = await edges(file('error'));
await sleep(5000); await o.snapshot(file('after')); results.after_error = await edges(file('after'));
for (const [k, v] of Object.entries(results)) console.log(k, JSON.stringify(v));
const want = { online: 'blue', working: 'blue', error: 'red', after_error: 'blue' };
const pass = Object.entries(want).every(([k, c]) => ['top', 'bottom', 'left', 'right'].every((e) => results[k][e] === c) && results[k].middle === 'none');
const h = Math.round(o.info.bounds.height * o.info.scale), w = Math.round(o.info.bounds.width * o.info.scale);
const full = results.online.size === `${w}x${h}` || results.online.size === `${w + 1}x${h}`;
screen.shutdown();
await sleep(2500);
const left = await new Promise((r) => import('node:child_process').then(({ execFile }) => execFile('tasklist', ['/FI', 'IMAGENAME eq electron.exe'], (e, out) => r(/electron\.exe/i.test(out)))));
console.log(`${pass && full && !left ? 'PASS' : 'FAIL'} rim: states right on all four edges: ${pass}; covers the whole screen: ${full} (${results.online.size} vs ${w}x${h}); gone after stop: ${!left}`);
process.exit(0);
