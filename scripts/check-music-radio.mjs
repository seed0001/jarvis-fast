// Check of the music tool's radio, volume, skip and stop (music.js) on the real mixer and the real kept songs. The call
// is a stand-in (no Discord); nothing touches the music service. Puts the volume back as it was.
// node scripts/check-music-radio.mjs
import 'dotenv/config';
import { Mixer } from '../src/voice/mixer.js';
import { musicTool, setHooks, playing } from '../src/music.js';

let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const posts = [];
const mixer = new Mixer();
const call = { gone: false, music: () => mixer, showMusic() {}, post: (t) => posts.push(t) };
setHooks({ call: () => call, post: async ({ content }) => posts.push(content) });

const before = await musicTool({ action: 'volume' });
const was = Number(before.match(/(\d+)%/)[1]);

let r = await musicTool({ action: 'radio', volume: 8 });
console.log(' ', r);
await sleep(200);
check(/radio is on/.test(r) && playing() && mixer.live, 'radio starts playing the library');
check(Math.abs(mixer.volume - 0.08) < 1e-9, 'radio sets the volume to 8%');
check(!posts.some((p) => /Now playing/.test(p)), 'radio doesn\'t post every song');
const q1 = await musicTool({ action: 'queue' });
console.log(q1.split('\n').map((l) => `  ${l}`).join('\n'));
check(/radio is on/.test(q1) && /Volume 8%/.test(q1), 'queue shows the radio and the volume');
const first = q1.match(/Now playing: "([^"]+)"/)?.[1];

r = await musicTool({ action: 'volume', volume: 5 });
check(mixer.volume === 0.05 && /5%/.test(r), `volume changes the playing song at once (${r})`);

// Skip through more songs than the library has: the radio goes round again.
const seen = [first];
for (let i = 0; i < 3; i++) {
  r = await musicTool({ action: 'skip' });
  await sleep(300);
  seen.push((await musicTool({ action: 'queue' })).match(/Now playing: "([^"]+)"/)?.[1]);
}
console.log(`  played in turn: ${seen.join(' -> ')}`);
check(seen.every(Boolean) && playing(), 'skipping past the end of the library, the radio plays on');
check(seen.slice(1).every((t, i) => t !== seen[i]), 'the same song never plays twice in a row');

r = await musicTool({ action: 'stop' });
await sleep(300);
check(/Stopped/.test(r) && !playing() && !/radio is on/.test(await musicTool({ action: 'queue' })), 'stop ends the radio');
await sleep(300);
check(!mixer.live, 'the mixer ends with the music, so the speech goes straight to the call');

r = await musicTool({ action: 'generate' });
check(/^Error: give styles/.test(r), 'generate wants styles');
r = await musicTool({ action: 'generating' });
console.log(`  generating: ${r}`);

await musicTool({ action: 'volume', volume: was });
mixer.stop();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
