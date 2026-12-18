import { Readable } from 'node:stream';
import prism from 'prism-media';
import { createAudioPlayer, createAudioResource, StreamType, NoSubscriberBehavior, AudioPlayerStatus } from '@discordjs/voice';
import { log } from '../log.js';

// The call's music mixer (Travis, 2026-12-12: "play music constantly in the background and still chat ... down to
// like five or ten percent volume"). A Discord bot sends one sound to a call, so while a song plays everything goes
// through here: the song at its volume, and the speech laid over it at full loudness. The song never pauses for the assistant.
// With no song playing, the speech goes straight to the call the old way (call.js), so the first word is as quick as
// ever.
//
// Both sounds are 48 kHz 16-bit stereo. A song comes in raw (music.js); a spoken sentence comes as Ogg or WebM Opus
// (speech.js) and is decoded here. Every 20 ms frame the call asks for is made at once from what each sound has ready:
// a sound that hasn't caught up gives silence for that frame and the rest carries on.

const FRAME = 3840;             // 20 ms: 960 samples x 2 channels x 2 bytes
const HOLD = FRAME * 50 * 4;    // up to 4 s held from a sound before it's asked to wait
const STALL_MS = 4000;          // a sentence that sends nothing for this long is dropped (as call.js does)

class Source {
  constructor(stream) {
    this.stream = stream;
    this.parts = [];
    this.len = 0;
    this.ended = false;
    this.last = Date.now();
    stream.on('data', (b) => { this.parts.push(b); this.len += b.length; this.last = Date.now(); if (this.len >= HOLD) stream.pause(); });
    stream.once('end', () => { this.ended = true; });
    stream.once('close', () => { this.ended = true; });
    stream.once('error', (err) => { this.error = err; this.ended = true; });
  }
  get done() { return this.ended && this.len === 0; }
  // One frame, or the end's remainder; null when a whole frame isn't here yet.
  take() {
    if (this.len < FRAME && !(this.ended && this.len > 0)) { if (!this.ended) this.stream.resume(); return null; }
    const n = Math.min(FRAME, this.len);
    const out = Buffer.allocUnsafe(n);
    let got = 0;
    while (got < n) {
      const p = this.parts[0];
      const k = Math.min(p.length, n - got);
      p.copy(out, got, 0, k);
      got += k;
      if (k === p.length) this.parts.shift(); else this.parts[0] = p.subarray(k);
    }
    this.len -= n;
    if (this.len < HOLD / 2 && !this.ended) this.stream.resume();
    return out;
  }
  destroy() { this.ended = true; this.parts = []; this.len = 0; this.stream.destroy(); }
}

export class Mixer {
  constructor() {
    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause, maxMissedFrames: 50 } });
    this.player.on('error', (err) => log('error', { where: 'music mixer', message: err.message }));
    // The mixed sound ending some other way (an error): there's none any more.
    this.player.on('stateChange', (from, to) => { if (to.status === AudioPlayerStatus.Idle && from.resource && from.resource === this.resource) { this.out = null; this.resource = null; this.closing = false; } });
    this.out = null;          // the mixed sound going to the call, while there is one
    this.resource = null;
    this.closing = false;     // ends once the sentence playing is done
    this.volume = 0.6;        // the song's loudness, 0 to 1.5 (music.js sets it)
    this.song = null;         // { src, done }
    this.songPos = 0;         // bytes of the song sent to the call so far (192,000 a second)
    this.paused = false;
    this.voice = null;        // { src, done, item }
  }

  // Taking speech: true while a song is on (or between songs of a queue).
  get live() { return Boolean(this.out) && !this.closing; }

  start() {
    this.closing = false;
    if (this.out) return;
    const out = new Readable({ highWaterMark: FRAME * 2, read: () => this.frame(out) });
    this.out = out;
    this.resource = createAudioResource(out, { inputType: StreamType.Raw });
    this.player.play(this.resource);
  }

  // Ends the mixed sound after the sentence playing now (the queue is done).
  close() { if (this.out) this.closing = true; }

  frame(out) {
    if (out !== this.out) return out.push(null);
    if (this.closing && !this.voice) { this.out = null; this.resource = null; this.closing = false; return out.push(null); }
    const mix = Buffer.alloc(FRAME);
    const s = this.song && !this.paused ? this.song.src.take() : null;
    if (s) this.songPos += s.length; // how far into the song the call is (the window's player follows it)
    const v = this.voice ? this.voice.src.take() : null;
    const vol = this.volume;
    for (let i = 0; i < FRAME; i += 2) {
      let x = 0;
      if (s && i < s.length) x += s.readInt16LE(i) * vol;
      if (v && i < v.length) x += v.readInt16LE(i);
      if (x) mix.writeInt16LE(x > 32767 ? 32767 : x < -32768 ? -32768 : Math.round(x), i);
    }
    if (this.song?.src.done) this.endSong();
    if (this.voice && (this.voice.src.done || this.voice.item.cancelled || (!this.voice.src.ended && !this.voice.src.len && Date.now() - this.voice.src.last > STALL_MS))) {
      if (!this.voice.src.done && !this.voice.item.cancelled) log('error', { where: 'voice playback', message: 'a sentence over the music stalled; dropped', text: this.voice.item.text?.slice(0, 80) });
      this.endVoice();
    }
    out.push(mix);
  }

  // A song (raw 48 kHz 16-bit stereo); resolves when it has all played or was stopped.
  playSong(stream) {
    this.endSong();
    this.start();
    this.songPos = 0;
    return new Promise((done) => { this.song = { src: new Source(stream), done }; });
  }
  endSong() {
    const song = this.song;
    if (!song) return;
    this.song = null;
    song.src.destroy();
    song.done();
  }
  pause() { this.paused = true; if (!this.voice) this.player.pause(); }
  resume() { this.paused = false; this.player.unpause(); }

  // One sentence of the assistant's (speech.js body, 'ogg' or 'webm'), over the song; resolves when said, cut or stalled.
  say(body, type, item) {
    this.endVoice();
    this.start();
    this.player.unpause();
    const demux = type === 'webm' ? new prism.opus.WebmDemuxer() : new prism.opus.OggDemuxer();
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960, application: 'audio' });
    const fail = (err) => { if (!item.cancelled) log('error', { where: 'voice over music', message: err.message }); decoder.destroy(); };
    body.on('error', fail);
    demux.on('error', fail);
    body.pipe(demux).pipe(decoder);
    return new Promise((done) => { this.voice = { src: new Source(decoder), done, item, body, demux }; });
  }
  endVoice() {
    const voice = this.voice;
    if (!voice) return;
    this.voice = null;
    voice.body.unpipe?.(voice.demux);
    voice.demux.destroy();
    voice.src.destroy();
    if (this.paused) this.player.pause();
    voice.done();
  }

  stop() { this.endVoice(); this.endSong(); this.closing = false; this.out = null; this.resource = null; this.player.stop(true); }
}
