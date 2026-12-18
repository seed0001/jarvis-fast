// Live check of the song generator (music.js generate): one real song written by the model, made by ACE Music on the
// 9070 XT, kept in the library. Starts the music service if it's down. Posts go to the console.
// node scripts/check-music-generate.mjs
import 'dotenv/config';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../src/config.js';
import { musicTool, setHooks } from '../src/music.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const posts = [];
setHooks({ call: () => null, post: async ({ content }) => { posts.push(content); console.log(`  [post] ${content}`); } });

const t0 = Date.now();
console.log(' ', await musicTool({ action: 'generate', styles: ['chill lo-fi hip hop, rainy night, soft female vocal'], count: 1 }, { place: null }));
let last = '';
for (;;) {
  await sleep(5000);
  const s = await musicTool({ action: 'generating' });
  if (s !== last) { console.log(`  ${Math.round((Date.now() - t0) / 1000)}s: ${s}`); last = s; }
  if (!/^Making songs/.test(s)) break;
  if (Date.now() - t0 > 12 * 60_000) { console.log('FAIL took over 12 minutes'); process.exit(1); }
}
const state = JSON.parse((await import('node:fs')).readFileSync(path.join(DATA_DIR, 'music.json'), 'utf8'));
const newest = Object.entries(state.kept).at(-1);
const ok = state.gen?.done === 1 && newest && existsSync(path.join(DATA_DIR, 'music', `${newest[0]}.s16`)) && posts.some((p) => /made for the library/.test(p)) && posts.some((p) => /Done making songs/.test(p));
console.log(`  newest kept: "${newest?.[1].title}" (${Math.round(newest?.[1].seconds)} s) in ${Math.round((Date.now() - t0) / 1000)} s`);
console.log(ok ? 'PASS one song written, made, kept and posted; the generator stopped at its count' : 'FAIL');
process.exit(ok ? 0 : 1);
