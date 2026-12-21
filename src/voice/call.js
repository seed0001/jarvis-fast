import {
  joinVoiceChannel, createAudioPlayer, createAudioResource, entersState,
  AudioPlayerStatus, VoiceConnectionStatus, EndBehaviorType, NoSubscriberBehavior, StreamType,
} from '@discordjs/voice';
import OpusScript from 'opusscript';
import { config, isOwner, NAME, NAME_RE, OWNER } from '../config.js';
import { log } from '../log.js';
import { turn } from '../brain.js';
import { hear } from './hearing.js';
import { speak, speakable } from './speech.js';
import * as face from './face.js';
import * as memory from '../memory.js';
import * as reflex from '../reflex.js';
import { stopMusic, playing as musicPlaying, musicTool, volumeNow } from '../music.js';
import { Mixer } from './mixer.js';
import * as guests from '../guests.js';
import * as screen from '../screen.js';
import * as appButtons from '../screen/app-buttons.js';
// The assistant's name at the front of a line, as said or heard (their name and every wake word), for app-buttons.
const CALLED = [...new Set([NAME_RE, ...config.wakeWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))])].join('|');
import * as decide from '../decide.js';
import { addFooter } from '../grounding.js';

// Someone not on the guest list saying "Jarvis" in the call (index.js asks Travis to approve them).
let guestRequest = () => {};
export function setGuestRequest(fn) { guestRequest = fn; }

// The assistant in a voice call. They hear the whole room the whole time: every line anyone says (people and other bots) is
// transcribed and kept in the room's transcript, which they read on every turn. They take instructions only from Travis:
// a line of Travis's that says "Jarvis" is answered, sentence by sentence as it's written, in Jarvis's voice. Only
// Travis can stop them: "stop", or talking over them with real words (two or more, after 1.5 s; listen() below). A new
// line for them while they're still working drops the old one.

const RATE = 48000, FRAME_MS = 20;
const STALL_MS = 4000; // a clip whose playback hasn't moved for this long is stuck: it's skipped and logged
const FILLER_AFTER_MS = 3000;
const QUIET_MS = 2500;              // the room quiet this long is a moment to speak up in
const SPEAK_UP_WAIT_MS = 10 * 60_000;

let call = null; // the one call (one guild)
export const current = () => (call && !call.gone ? call : null);

export async function join(voiceChannel, textChannel) {
  if (current()?.channelId === voiceChannel.id) return current();
  current()?.leave('moved');
  let connection;
  for (let attempt = 1; ; attempt++) {
    connection = joinVoiceChannel({ channelId: voiceChannel.id, guildId: voiceChannel.guild.id, adapterCreator: voiceChannel.guild.voiceAdapterCreator, selfDeaf: false, selfMute: false });
    try { await entersState(connection, VoiceConnectionStatus.Ready, 20_000); break; }
    catch {
      connection.destroy();
      log('error', { where: 'voice join', message: `try ${attempt} didn't get to ready in 20s` });
      if (attempt >= 3) throw new Error('the voice connection never got to ready (3 tries of 20 s)');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  call = new Call(connection, voiceChannel, textChannel);
  log('voice-join', { channel: voiceChannel.name });
  return call;
}

class Call {
  constructor(connection, voiceChannel, textChannel) {
    this.connection = connection;
    this.guild = voiceChannel.guild;
    this.channelId = voiceChannel.id;
    this.channelName = voiceChannel.name;
    this.text = textChannel;
    this.gone = false;
    this.queue = [];          // { speech, text } waiting to be said
    this.playing = null;      // the one being said
    this.pumping = false;
    this.listening = new Set();
    this.work = null;         // { ctrl } the turn being answered
    this.lastSound = 0;       // when anyone in the room last made sound (speakUp waits for a quiet moment)
    this.lastFace = null;     // the last sentence's place on the face (say), so the next is laid after it

    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
    this.player.on('error', (err) => log('error', { where: 'voice playback', message: err.message }));
    connection.subscribe(this.player);
    connection.receiver.speaking.on('start', (userId) => { if (userId !== this.guild.members.me?.id) this.listen(userId); });
    connection.on('stateChange', (from, to) => {
      if (to.status === VoiceConnectionStatus.Disconnected) {
        // Why Discord dropped it, kept every time: the close code says whose end it was.
        log('voice-disconnected', { channel: this.channelName, reason: to.reason, closeCode: to.closeCode, from: from.status });
        this.reconnect();
      }
    });
    connection.on('error', (err) => log('error', { where: 'voice connection', message: err.message }));
  }

  async reconnect() {
    const c = this.connection;
    try {
      // Moving channels, or Discord resuming on its own: it goes back to signalling/connecting by itself.
      await Promise.race([entersState(c, VoiceConnectionStatus.Signalling, 5000), entersState(c, VoiceConnectionStatus.Connecting, 5000)]);
      await entersState(c, VoiceConnectionStatus.Ready, 20_000).catch(() => {});
      return;
    } catch {}
    for (let attempt = 1; attempt <= 3 && !this.gone; attempt++) {
      try {
        c.rejoin();
        await entersState(c, VoiceConnectionStatus.Ready, 20_000);
        log('voice-rejoin', { channel: this.channelName, attempt });
        return;
      } catch { log('error', { where: 'voice rejoin', message: `try ${attempt} of 3 failed` }); }
    }
    this.post('🔇 Lost the voice connection and could not get it back. Tell me to join again.');
    this.leave('connection lost');
  }

  // The speaker's audio, until they've been quiet for silenceMs: then it's one line.
  listen(userId) {
    if (this.listening.has(userId) || this.gone) return;
    this.listening.add(userId);
    const stream = this.connection.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: config.voice.silenceMs } });
    const decoder = new OpusScript(RATE, 2, OpusScript.Application.VOIP);
    const pcm = [];
    let frames = 0;
    const owner = isOwner(userId);
    // Travis talking over the assistant stops them only when it's words: 1.5 s of Travis's sound while Jarvis speaks (INTERRUPT_MIN_MS),
    // then what Travis has said so far is heard, and only two or more real words cut Jarvis off. A cough, a click, a laugh or
    // one word doesn't; the count starts again and another 1.5 s is checked the same way. Nobody else can cut them off.
    let overMs = 0, checking = false, cut = false;
    stream.on('data', (packet) => {
      try { pcm.push(toMono(Buffer.from(decoder.decode(packet)))); frames++; } catch { return; }
      if (packet.length > 3) this.lastSound = Date.now();
      if (!owner || cut || checking || packet.length <= 3 || !this.speaking()) return;
      overMs += FRAME_MS;
      if (overMs < config.voice.cutMs) return;
      checking = true;
      hear(Buffer.concat(pcm)).then((text) => {
        const n = wordCount(text);
        if (n >= 2 && this.speaking()) { cut = true; this.stopTalking(`talked over: "${text}"`); }
        else log('voice-cut-skipped', { text, words: n, why: n >= 2 ? 'they had already finished' : 'not two words' });
      }).catch((err) => log('error', { where: 'talked over', message: err.message }))
        .finally(() => { checking = false; overMs = 0; });
    });
    const done = () => {
      this.listening.delete(userId);
      try { decoder.delete(); } catch {}
      const ms = frames * FRAME_MS;
      // A click or a breath. While the assistant is busy, a short word of Travis's still counts: it may be "stop".
      if (ms < 200 || (ms < config.voice.minUtteranceMs && !(owner && (this.speaking() || this.work)))) return;
      this.heard(userId, Buffer.concat(pcm), performance.now()).catch((err) => log('error', { where: 'voice line', message: err.message }));
    };
    stream.once('end', done);
    stream.once('error', () => this.listening.delete(userId));
  }

  // Every line in the room is heard and kept in the conversation, in order. Travis's lines that say "Jarvis" are
  // answered; nobody else's is ever answered or taken as an instruction.
  async heard(userId, pcm, endedAt) {
    const owner = isOwner(userId);
    const member = this.guild.members.cache.get(userId) ?? (await this.guild.members.fetch(userId).catch(() => null));
    const who = owner ? OWNER : (member?.displayName ?? 'Someone');
    let text;
    try { text = await hear(pcm, { owner }); }
    catch (err) { log('error', { where: 'hearing', who, message: err.message }); if (owner) this.post(`🔇 Couldn't hear that: ${err.message}`); return; }
    const sttMs = Math.round(performance.now() - endedAt);
    if (!text || this.gone) return;
    // An approved guest (guests.js) saying stop: it stops the answer to them, or the music when the assistant is quiet. Travis's
    // answers only Travis can stop.
    const guest = !owner && member && guests.isApproved(userId) ? { id: userId, name: who } : null;
    if (guest && isStop(text)) {
      memory.roomLine(who, text);
      const mine = this.work?.guest?.id === userId;
      if (mine) { this.stopTalking('told to stop by the guest'); this.work.ctrl.abort(); }
      else if (!this.speaking() && !this.work && musicPlaying()) stopMusic();
      log('heard', { who, text, guest: true, stopped: mine ? true : 'music or nothing', sttMs });
      return;
    }
    if (owner && isStop(text)) {
      memory.roomLine(who, text);
      // "Stop" while the assistant isn't talking or working, with a song playing, is for the music (music.js).
      const forMusic = !this.speaking() && !this.work && musicPlaying();
      if (forMusic) stopMusic();
      else { this.stopTalking('told to stop'); this.work?.ctrl.abort(); }
      log('heard', { who, text, stopped: forMusic ? 'music' : true, sttMs });
      return;
    }
    // Travis halting the assistant in a longer line, name or not, while it works or talks: the work and the speech end
    // at once and it says only that it stopped (no new answer). Found 2026-12-20: "Okay, just stop. You're pissing me
    // off now." matched neither isStop (words after the stop) nor isProtest ("just"), and the screen task ran 40 s more.
    if (owner && (this.work || this.speaking()) && isHalt(text)) {
      memory.roomLine(who, text);
      this.stopTalking('told to stop');
      const wasWorking = Boolean(this.work);
      this.work?.ctrl.abort();
      this.guestNext = null;
      log('heard', { who, text, stopped: true, halt: true, sttMs });
      if (config.voice.postTranscripts) this.post(`🎙️ **${who}:** ${text}`);
      if (wasWorking) this.say('Stopped, sir.');
      return;
    }
    // A song playing and Travis telling the music what to do (volume, skip, pause, resume, stop the music): done at
    // once, their name or not. Found 2026-12-14: with Groq rate limited, the local ear heard "Jarvis" over the song as
    // "carbon" and "Darvith" ("carbon, the turn the volume down to 5%."), so no turn woke and the volume never moved.
    const forMusic = owner && musicPlaying() ? musicCommand(text) : null;
    if (forMusic) {
      memory.roomLine(who, text);
      const done = await musicTool(forMusic).catch((err) => `failed: ${err.message}`);
      log('heard', { who, text, music: forMusic, done, sttMs });
      if (config.voice.postTranscripts) this.post(`🎙️ **${who}:** ${text}\n🎵 ${done}`);
      return;
    }
    // Recording a workflow (screen.js): "stop recording", "done recording", "cancel the recording", and the name the owner gives
    // it right after, are taken without the assistant's name.
    if (owner && (screen.isRecording() || screen.isNaming())) {
      const said = await screen.recordingLine(text).catch((err) => `That failed: ${err.message}`);
      if (said) {
        memory.roomLine(who, text);
        log('heard', { who, text, recording: said, sttMs });
        if (config.voice.postTranscripts) this.post(`🎙️ **${who}:** ${text}`);
        this.say(said); this.post(`⏺️ **${NAME}:**${said}`);
        return;
      }
    }
    // Building a workflow by voice (screen/app-buttons.js): "save it", "save it as X", "cancel", and the name the owner gives
    // it right after, are taken without the assistant's name.
    if (owner && (appButtons.isBuilding() || appButtons.isNaming())) {
      const said = await appButtons.voiceLine(text, CALLED).catch((err) => `That failed: ${err.message}`);
      if (said) {
        memory.roomLine(who, text);
        log('heard', { who, text, workflow: said, sttMs });
        if (config.voice.postTranscripts) this.post(`🎙️ **${who}:** ${text}`);
        this.say(said); this.post(`📋 **${NAME}:** ${said}`);
        return;
      }
    }
    log('heard', { who, text, sttMs, ...(!owner && { room: true }) });
    if (config.voice.postTranscripts) this.post(`🎙️ **${who}:** ${text}`);
    // Jarvis asked Travis to approve a tool call (reflex.js): Travis's next line is the answer, wake word or not. It's
    // kept in the conversation like any line.
    if (owner && reflex.answer('voice', text)) { memory.roomLine(who, text); return; }
    // Travis saying "Jarvis" is a turn (brain.js puts the line in the conversation). Every other line, Travis's included,
    // waits in the room and goes into the conversation, in order, ahead of the next turn.
    // At least WAKE_MIN_WORDS words: Whisper hears "Jarvis." or "Hi Jarvis." in noise (2026-12-01), so the name
    // alone or in two words never wakes them. The line still goes in the room's transcript.
    // While the assistant is working, Travis telling them it's going wrong ("what's the problem, you've been circling") reaches them
    // without their name: the work stops and they answer it. Ordinary talk in the room never stops the work.
    const protest = owner && this.work && isProtest(text);
    if (protest) log('interrupted', { text });
    // While the assistant works for Travis, Travis saying their name used to drop the work and start over. Found 2026-12-16: "Yes,
    // Jarvis, go ahead" cut the Facebook like twice ("Travis spoke, so it stopped"), and "go ahead", "just do it",
    // "not you, Jarvis" did the same to other work. The decision engine (decide.js) reads the line first: carrying on,
    // or not for them, and the work goes on; guidance for a screen task goes into the task; stop, something new, or
    // unsure is the old way.
    if (owner && wakes(text) && !protest && this.work && !this.work.guest && decide.isReady()) {
      const work = this.work;
      const d = await decide.lineDuringWork(screen.workingOn() ?? work.text, text);
      if (this.work === work && d?.sure && d.choice === 'keep_going') { memory.roomLine(who, text); return; }
      if (this.work === work && d?.sure && d.choice === 'guide' && screen.redirect(text)) {
        memory.roomLine(who, text);
        this.say('Got it, sir.');
        return;
      }
    }
    if (owner && (wakes(text) || protest)) this.answer(text, endedAt);
    else if (guest && wakes(text)) {
      // Travis comes first: while they're being answered, a guest's line waits (the latest one) and is answered after.
      if (this.work && !this.work.guest) { this.guestNext = { text, guest }; log('voice', { message: 'guest line waits for the owner\'s answer', who }); }
      else this.answer(text, endedAt, guest);
    } else {
      memory.roomLine(who, text);
      if (!owner && member && !member.user?.bot && wakes(text) && !guests.isDenied(userId)) guestRequest({ id: userId, name: who, text });
    }
  }

  // A new line for the assistant drops whatever they were still doing or saying. guest: { id, name } when it's an approved guest's
  // line (guests.js): answered with a guest's tools only, and the approval gate never asks out loud for it.
  answer(text, endedAt = performance.now(), guest = null) {
    this.work?.ctrl.abort();
    this.stopTalking(null);
    if (!guest) this.guestNext = null;
    const work = { ctrl: new AbortController(), spoke: false, guest, text };
    this.work = work;
    let filler = null;
    turn({
      text, where: guest ? `voice, ${guest.name}` : 'voice', voice: true, signal: work.ctrl.signal, guest,
      // The approval gate asks out loud, and in the call's text channel (Travis's turns only).
      place: 'voice',
      say: guest ? undefined : (t) => { if (work.ctrl.signal.aborted) return; work.spoke = true; clearTimeout(filler); this.say(t); this.post(`🔧 **${NAME}:**${t}`); },
      // A guest's request only Travis can allow (tools.js ask_owner): asked of Travis out loud, and their yes is a turn
      // of Travis's straight after this one.
      ...(guest && {
        ownerSay: (t) => { if (work.ctrl.signal.aborted) return; work.spoke = true; clearTimeout(filler); this.say(t); this.post(`🔧 **${NAME}:**${t}`); },
        ownerTurn: (t) => { work.ownerNext = t; },
      }),
      onSentence: (s) => {
        if (work.ctrl.signal.aborted) return;
        if (!work.spoke) log('first-sentence', { ms: Math.round(performance.now() - endedAt) });
        work.spoke = true;
        clearTimeout(filler);
        this.say(s);
      },
      // Tools running and nothing said yet: one short line so it isn't dead air.
      onTools: () => { if (!work.spoke && !filler) filler = setTimeout(() => { if (!work.spoke && this.work === work) { work.spoke = true; this.say('Working on it, sir.'); } }, FILLER_AFTER_MS); },
    }).then(({ text: said, claim }) => {
      clearTimeout(filler);
      if (work.ctrl.signal.aborted) return;
      // The transcript in the call's text channel gets the claim check's footer under it (grounding.js).
      if (said && config.voice.postTranscripts) {
        const channel = this.text;
        this.post(`🔊 **${NAME}:**${said}`).then((last) => last && addFooter(last, channel, claim))
          .catch((err) => log('error', { where: 'claim check footer', message: err.message }));
      }
    }).catch((err) => {
      clearTimeout(filler);
      if (work.ctrl.signal.aborted) return;
      log('error', { where: 'voice turn', message: err.message });
      this.say(err.blocked ? 'Sir, that came back empty from the model, likely blocked by its filter. I\'ve left that line out of my memory.' : 'Sorry sir, that failed.');
      this.post(`🔧 **${NAME}:**failed: ${err.message}`);
    }).finally(() => {
      if (this.work !== work) return;
      this.work = null;
      // Travis said yes to a guest's request in this turn: it's done now, as Travis's.
      if (work.ownerNext && !work.ctrl.signal.aborted && !this.gone) { this.answer(work.ownerNext); return; }
      // A guest's line that waited for Travis's answer.
      const next = this.guestNext;
      this.guestNext = null;
      if (next && !this.gone) this.answer(next.text, performance.now(), next.guest);
    });
  }

  speaking() { return Boolean(this.playing) || this.queue.length > 0; }

  // The music (music.js) plays through the mixer (mixer.js), and while a song is on the speech goes through it too,
  // laid over the song: the music keeps playing under them (Travis, 2026-12-12). With no song on, the speech goes
  // straight to the call (this.player). A song that starts while they're mid-sentence waits for that sentence (the mixer's
  // player, not heard yet, holds still), then takes the call and the next sentences go over it.
  music() {
    this.mixer ??= new Mixer();
    return this.mixer;
  }
  showMusic() {
    if (this.mixer?.live && !this.speaking() && !this.gone) this.connection.subscribe(this.mixer.player);
  }

  // The assistant speaking up on their own (a finished research report): they wait for a quiet moment (nobody talking for
  // QUIET_MS, the assistant not speaking or working on an answer), then say it. Travis can stop it like any answer. Gives up
  // after SPEAK_UP_WAIT_MS of no quiet moment (the report is in the channel all the same). Returns whether it was said.
  async speakUp(text) {
    const until = Date.now() + SPEAK_UP_WAIT_MS;
    while (!this.gone && Date.now() < until) {
      if (!this.speaking() && !this.work && this.listening.size === 0 && Date.now() - this.lastSound >= QUIET_MS) {
        for (const s of String(text).split(/(?<=[.!?])\s+/)) if (s.trim()) this.say(s.trim());
        if (config.voice.postTranscripts) this.post(`🔊 **${NAME}:**${text}`);
        return true;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }

  say(text) {
    const words = speakable(text);
    if (!words || this.gone) return;
    const item = { text: words, speech: speak(words) }; // made now, so it's ready by its turn
    // The face (face.js), when it's being watched: the whole sentence goes to it once its sound is all here, laid
    // after the sentence before it. Resolves to { at, end }, or null (no face: the sentence plays as it arrives).
    const before = this.lastFace;
    item.face = (async () => {
      if (!(await face.watching())) return null;
      await item.speech.ready;
      const clip = await item.speech.whole;
      const prev = await before;
      if (item.cancelled) return null;
      return await face.lay(clip, item.speech.type, prev?.end ?? 0);
    })().catch((err) => { if (!item.cancelled) log('error', { where: 'face', message: err.message }); return null; });
    this.lastFace = item.face;
    this.queue.push(item);
    this.pump();
  }

  stopTalking(why) {
    if (!this.speaking()) return;
    for (const item of [this.playing, ...this.queue].filter(Boolean)) { item.cancelled = true; item.speech.cancel(); }
    this.queue = [];
    this.playing = null;
    this.lastFace = null;
    face.hush();
    this.player.stop(true);
    this.mixer?.endVoice();
    if (why) log('voice-cut', { why });
  }

  async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length && !this.gone) {
        const item = this.queue.shift();
        this.playing = item;
        try {
          await item.speech.ready;
          const shown = await item.face;
          if (item.cancelled) continue;
          if (shown) {
            // The mouth starts at shown.at in the face stream: the sound is let go just before, so both begin together.
            const wait = shown.at - face.VOICE_EARLY_MS - Date.now();
            if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, 5000)));
            if (item.cancelled) continue;
            log('face-sentence', { offMs: Date.now() - shown.at, text: item.text.slice(0, 60) });
          }
          if (this.mixer?.live) {
            this.connection.subscribe(this.mixer.player);
            await this.mixer.say(item.speech.body, item.speech.type, item);
          } else {
            if (this.mixer) this.connection.subscribe(this.player);
            await this.play(createAudioResource(item.speech.body, { inputType: item.speech.type === 'webm' ? StreamType.WebmOpus : StreamType.OggOpus }), item);
          }
        } catch (err) {
          if (!item.cancelled) { log('error', { where: 'speech', message: err.message }); this.post(`🔇 ${item.text}`); }
        } finally { if (this.playing === item) this.playing = null; }
      }
    } finally { this.pumping = false; this.showMusic(); }
  }

  // Plays one clip to its end. It's stuck when its playback position hasn't moved for STALL_MS: then it's skipped,
  // and what the player, the connection and the sound stream were doing is logged.
  play(resource, item) {
    return new Promise((resolve) => {
      let last = -1, still = 0;
      const finish = () => { clearInterval(watch); this.player.off(AudioPlayerStatus.Idle, finish); resolve(); };
      const watch = setInterval(() => {
        if (item.cancelled) return finish();
        if (resource.playbackDuration === last) still += 500; else { still = 0; last = resource.playbackDuration; }
        if (still >= STALL_MS) {
          log('error', { where: 'voice playback', message: `stuck at ${(resource.playbackDuration / 1000).toFixed(1)}s; skipped`, player: this.player.state.status, connection: this.connection.state.status, streamEnded: resource.ended, text: item.text.slice(0, 80) });
          this.player.stop(true);
          finish();
        }
      }, 500);
      this.player.on(AudioPlayerStatus.Idle, finish);
      this.player.play(resource);
    });
  }

  // Resolves to the last message sent (the claim check's footer goes on it), or null.
  post(content) {
    if (!this.text) return Promise.resolve(null);
    return (async () => { let last = null; for (const chunk of split(content)) last = await this.text.send({ content: chunk, allowedMentions: { parse: [] } }); return last; })()
      .catch((err) => { log('error', { where: 'voice post', message: err.message }); return null; });
  }

  leave(why = 'asked') {
    if (this.gone) return;
    this.gone = true;
    this.work?.ctrl.abort();
    this.stopTalking(null);
    stopMusic();
    this.mixer?.stop();
    this.player.removeAllListeners();
    if (this.connection.state.status !== VoiceConnectionStatus.Destroyed) this.connection.destroy();
    log('voice-leave', { channel: this.channelName, why });
  }
}

// Real words in a transcript (hearing.js already blanks Whisper's fillers on noise).
export const wordCount = (text) => String(text ?? '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const saysWakeWord = (text) => config.wakeWords.some((w) => new RegExp(`\\b${esc(w)}\\b`, 'i').test(text));
// A voice line that wakes the assistant: their name, in a line of at least three words (Travis's rule, 2026-12-01).
const WAKE_MIN_WORDS = 3;
export const wakes = (text) => saysWakeWord(text) && wordCount(text) >= WAKE_MIN_WORDS;
// A command to stop, alone: "stop", "Jarvis, stop", "okay stop talking", "shut up", "enough".
export const isStop = (text) => new RegExp(`^\\s*(?:(?:hey|okay|ok|please|${config.wakeWords.map(esc).join('|')})[,\\s]+)*(?:stop(?:\\s+(?:talking|speaking|it|that))?|be quiet|shut up|enough|cancel(?:\\s+that)?)(?:[.!?,\\s]*(?:please|now|${config.wakeWords.map(esc).join('|')}))*[.!?\\s]*$`, 'i').test(text);

// A short line telling the music what to do, as the music tool's arguments ({ action, volume? }), or null. Read only
// while a song is playing (heard() above). "Turn it down to 5%", "volume 10", "turn it up", "louder", "skip this song",
// "next song", "pause the music", "resume", "stop the music". Up or down with no number moves it by 40% of where it is
// (at least 3 points; "a little" half that, "a lot" or "way" double), so at 5% it goes 5 to 2 or 8, at 60% 60 to 36
// or 84. Lines of more than MUSIC_MAX_WORDS words are talk, not commands, and go on as usual.
const MUSIC_MAX_WORDS = 14;
const ONES = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
function numbersAsDigits(t) {
  return t.replace(/\b(?:(?:a|one) hundred(?: and fifty)?|(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ -](one|two|three|four|five|six|seven|eight|nine))?|(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen))\b/g,
    (m, tens, ones, single) => {
      if (/hundred/.test(m)) return /fifty/.test(m) ? '150' : '100';
      if (tens) return String(TENS[tens] + (ones ? ONES[ones] : 0));
      return String(ONES[single]);
    });
}
const THING = '(?:it|that|this|the (?:music|song|track|volume|sound|radio))';
export function musicCommand(text) {
  if (wordCount(text) > MUSIC_MAX_WORDS) return null;
  // A decimal point is kept ("0.5%"); every other mark goes.
  const t = numbersAsDigits(String(text).toLowerCase().replace(/[‘’]/g, "'").replace(/(\d)\.(\d)/g, '$1<dot>$2').replace(/[^a-z0-9%'<> -]+/g, ' ').replace(/<dot>/g, '.').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim())
    .replace(new RegExp(`(?:\\s+(?:${config.wakeWords.map(esc).join('|')}|please|now|sir))+$`), ''); // "pause it, Jarvis"
  // "it", "that" or "this" alone is the music only at the end of the line: "pause it" is, "pause that download" isn't.
  const SONG = `(?:the (?:music|song|track|radio)|this song|that song|this one|that one|(?:it|that|this)$)`;
  if (new RegExp(`\\b(?:stop|kill|end)\\s+(?:the\\s+)?(?:music|song|track|radio)\\b|\\bturn\\s+${THING}\\s+off\\b|\\bturn\\s+off\\s+(?:the\\s+)?(?:music|song|track|radio)\\b`).test(t)) return { action: 'stop' };
  if (new RegExp(`\\bskip\\s+(?:${SONG}|the next one|to the next(?: one| song| track)?|ahead|song|track)|^(?:\\S+\\s+)?skip$|\\bnext (?:song|track)\\b|\\bplay the next (?:one|song|track)\\b`).test(t)) return { action: 'skip' };
  if (new RegExp(`\\bpause\\s+${SONG}|^(?:\\S+\\s+)?pause$`).test(t)) return { action: 'pause' };
  if (new RegExp(`\\b(?:resume|unpause|un-pause|un pause)\\b|\\bkeep playing(?: ${SONG})?$`).test(t)) return { action: 'resume' };
  if (!/\b(?:volume|turn|set|put|bring|drop|lower|raise|crank|increase|decrease|reduce|louder|quieter|softer)\b/.test(t)) return null;
  const to = t.match(new RegExp(`\\b(?:volume|music|song|sound|${THING.slice(3, -1)})\\b.*?\\b(?:to|at)\\s+(\\d{1,3}(?:\\.\\d+)?)\\s*(?:%|percent)?(?![\\d.])`)) ?? t.match(/\bvolume\s+(?:to\s+)?(\d{1,3}(?:\.\d+)?)\b/);
  if (to) return { action: 'volume', volume: Math.min(150, Number(to[1])) };
  const down = new RegExp(`\\b(?:turn|bring|put|drop|take)\\s+${THING}\\s+(?:\\w+\\s+)?down\\b|\\b(?:turn|bring)\\s+down\\s+${THING}|\\b(?:volume|music|sound)\\s+down\\b|\\b(?:lower|reduce|decrease)\\s+${THING}|\\bdrop\\s+the\\s+(?:music|volume|sound)\\b|\\b(?:quieter|softer)\\b`).test(t);
  const up = new RegExp(`\\b(?:turn|bring|put|crank|pump)\\s+${THING}\\s+(?:\\w+\\s+)?up\\b|\\b(?:turn|bring|crank)\\s+up\\s+${THING}|\\b(?:volume|music|sound)\\s+up\\b|\\b(?:raise|increase|boost)\\s+${THING}|\\blouder\\b`).test(t);
  if (down === up) return null;
  const now = volumeNow();
  let step = Math.max(3, Math.round(now * 0.4));
  if (/\b(?:a (?:little|bit|touch|tad)|slightly|little bit)\b/.test(t)) step = Math.max(1, Math.round(step / 2));
  else if (/\b(?:a lot|way|much|lot)\b/.test(t)) step *= 2;
  return { action: 'volume', volume: Math.max(1, Math.min(150, down ? now - step : now + step)) };
}

// Travis telling the assistant to stop or let go, anywhere in a line (heard() only reads it while they work or talk).
// "Okay, just stop. You're pissing me off now." / "I'm taking over." / "It's me, just leave it alone." /
// "Hands off the mouse." / "That's enough." Questions about stopping ("can you stop the download?") aren't halts.
export const isHalt = (text) => {
  const t = String(text).replace(/[‘’]/g, "'").toLowerCase();
  if (/\b(?:don't|do not|never|not|won't) stop\b|\b(?:can|could|would|will) you (?:\w+ )?stop\b|\bstop (?:the|my|that|this) (?:music|song|radio|download|job|training|recording)\b/.test(t)) return false;
  return /(?:^|[.!?,]\s*|\b(?:just|ok|okay|dude|bro|no|hey|now|please|jarvis)\W+)stop\b(?!\s+(?:the|my)\s)|\bstop (?:it|that|now|right there|everything|what you're doing)\b|\bleave it(?: alone| be)\b|\b(?:i'm|i am) taking (?:it )?over\b|\bhands off\b|\blet go of (?:the |my )?(?:mouse|keyboard)\b|\bthat's enough\b|\benough already\b|\bknock it off\b|\bcut it out\b|\bquit (?:it|that)\b|\bpissing me off\b|\bstand down\b/.test(t);
};

// Travis telling the assistant, while they work, that it's going wrong or to stop. Found 2026-12-09: "What the fuck is the problem,
// dude? What's going on here? You've been circling now." had no "Jarvis" in it and the stuck work went on.
export const isProtest = (text) => /^\W*(?:(?:no|dude|bro|man|hey|ok|okay)\W+)*stop\b|\bwhat(?:'s| is| the \w+ is)(?: the| your| \w+ing)? problem\b|\bwhat(?:'s| the \w+ is| is) going on (?:here|with you)\b|\bwhat (?:the \w+ )?are you doing\b|\byou(?:'re| are|'ve been| have been| keep)(?: \w+){0,2} (?:circling|looping|stuck|repeating)\b|\byou(?:'re| are|'ve been| keep)\b.{0,20}\b(?:in circles|in a loop)\b|\bknock it off\b|\bcut it out\b|\bquit (?:it|that|doing)\b|\bstop (?:it|that|doing|trying)\b/i.test(String(text).replace(/[‘’]/g, "'"));

export function split(text, max = 2000) {
  const out = [];
  text = String(text);
  while (text.length > max) {
    let cut = text.lastIndexOf('\n', max);
    if (cut < max / 2) cut = text.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    out.push(text.slice(0, cut));
    text = text.slice(cut).trimStart();
  }
  out.push(text);
  return out;
}

function toMono(stereo) {
  const out = Buffer.alloc(stereo.length / 2);
  for (let i = 0, o = 0; i < stereo.length; i += 4, o += 2) out.writeInt16LE((stereo.readInt16LE(i) + stereo.readInt16LE(i + 2)) >> 1, o);
  return out;
}
