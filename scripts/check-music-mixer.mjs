// Live check of the music mixer (src/voice/mixer.js): a real kept song, a real spoken sentence (speech.js, the real
// voice service), and the sound that would go to the call, decoded back and measured. No Discord: the mixer's player
// has no call, so this reads its sound itself. Also asks the real song writer (music.js generate) for one song.
// node scripts/check-music-mixer.mjs
import 'dotenv/config';
import { createReadStream, readdirSync } from 'node:fs';
import path from 'node:path';
import OpusScript from 'opusscript';
import { DATA_DIR } from '../src/config.js';
import { Mixer } from '../src/voice/mixer.js';
import { speak } from '../src/voice/speech.js';
import { _test } from '../src/music.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dec = new OpusScript(48000, 2, OpusScript.Application.AUDIO);
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) fails++; };

const kept = readdirSync(path.join(DATA_DIR, 'music')).find((f) => f.endsWith('.s16'));
if (!kept) { console.log('FAIL no kept song in data/music'); process.exit(1); }

const mx = new Mixer();
// Loudness of what goes to the call over ms (RMS of the decoded frames), read at the call's pace.
async function listen(ms) {
  let sum = 0, n = 0, missed = 0;
  for (let t = 0; t < ms; t += 20) {
    const packet = mx.resource?.read();
    if (packet) { const pcm = Buffer.from(dec.decode(packet)); for (let i = 0; i < pcm.length; i += 2) { const x = pcm.readInt16LE(i); sum += x * x; n++; } }
    else missed++;
    await sleep(20);
  }
  return { rms: Math.round(Math.sqrt(sum / Math.max(1, n))), missed };
}

mx.volume = 1;
let songOver = false;
const song = mx.playSong(createReadStream(path.join(DATA_DIR, 'music', kept)));
song.then(() => { songOver = true; });
check(mx.live, 'the mixer takes speech once a song is on');
await listen(3000);                               // past the song's quiet start
const full = await listen(1500);
console.log(`  song at 100%: rms ${full.rms}, missed frames ${full.missed}`);
check(full.rms > 500, 'the song is heard at 100%');

mx.volume = 0.08;
await listen(600);                                // the buffer ahead plays out
const low = await listen(1500);
console.log(`  song at 8%: rms ${low.rms} (${Math.round((low.rms / full.rms) * 100)}% of full)`);
check(low.rms > 0 && low.rms < full.rms * 0.25, 'the volume drops to background level within a second');

const sentence = speak('This is Jarvis talking over the music, and the song keeps playing underneath me.');
await sentence.ready;
const item = { text: 'test sentence' };
const t0 = Date.now();
let said = false;
const saying = mx.say(sentence.body, sentence.type, item).then(() => { said = true; });
await listen(400);
const over = await listen(1500);
console.log(`  speech (${sentence.type}) over the song at 8%: rms ${over.rms}`);
check(over.rms > low.rms * 2, 'the voice is heard over the background song');
check(!songOver && mx.song, 'the song keeps playing while they talk (not paused, not ended)');
for (let i = 0; i < 300 && !said; i++) await listen(100);
check(said, `the sentence finishes (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
await listen(600);
const after = await listen(1500);
console.log(`  song at 8% after they're done: rms ${after.rms}`);
check(after.rms > 0 && after.rms < full.rms * 0.25 && !songOver, 'the background song carries on after they speak');

// Cut off mid-sentence (Travis says stop / talks over them).
const s2 = speak('This sentence gets cut off before it is done, so it should stop at once and leave the music alone.');
await s2.ready;
const item2 = { text: 'cut sentence' };
let cutDone = false;
mx.say(s2.body, s2.type, item2).then(() => { cutDone = true; });
await listen(800);
item2.cancelled = true; mx.endVoice();
await listen(100);
check(cutDone && !mx.voice && mx.song, 'a cut sentence ends at once and the song plays on');

mx.pause();
await listen(600);
const held = await listen(800);
check(held.rms === 0 && mx.song, `pause holds the song (rms ${held.rms})`);
mx.resume();
await listen(600);
const again = await listen(800);
check(again.rms > 0, `resume lets it play again (rms ${again.rms})`);

// The fallback voice (Edge, WebM Opus) over the song too.
const s3 = speak('Testing the fallback voice over the music.', 'edge:en-GB-RyanNeural');
await s3.ready;
let edgeDone = false;
mx.say(s3.body, s3.type, { text: 'edge sentence' }).then(() => { edgeDone = true; });
await listen(400);
const edgeOver = await listen(1200);
for (let i = 0; i < 150 && !edgeDone; i++) await listen(100);
check(s3.type === 'webm' && edgeOver.rms > low.rms * 2 && edgeDone && mx.song, `the fallback voice (${s3.type}) is heard over the song and finishes (rms ${edgeOver.rms})`);

mx.endSong();
await sleep(50);
check(songOver, 'skip/stop ends the song and the queue moves on');
mx.close();
await listen(200);
check(!mx.live && !mx.out, 'with the queue done the mixer ends and the speech goes straight to the call again');
mx.stop();

// The song writer for generate: one real song written for a style.
try {
  const s = await _test.writeSong('chill lo-fi hip hop, rainy night', { titles: ['Carry You'], instrumental: false });
  console.log(`  written: "${s.title}" | ${s.caption}\n  lyrics: ${s.lyrics.split('\n').slice(0, 4).join(' / ')} ...`);
  check(s.caption.length > 20 && /\[(verse|chorus)/i.test(s.lyrics), 'the song writer gives a caption and tagged lyrics');
  const i = await _test.writeSong('ambient space drone', { titles: [], instrumental: true });
  check(i.lyrics === '' && i.caption.length > 20, `instrumental: caption only ("${i.title}")`);
} catch (err) { check(false, `the song writer: ${err.message}`); }

console.log(`radio pool: ${_test.radioPool(null).length} kept songs`);
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
