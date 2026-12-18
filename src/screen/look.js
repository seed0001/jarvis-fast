// Looking at the screen, and nothing else (Travis, 2026-12-17: "[they've] just been clicking around when I ask [them] to read
// the screen or to look at something ... [They're] click happy. That's got to stop.").
//
// Found 2026-12-17: since the screen model became Mage (2026-12-16), every "look", "read" or "what's on the screen"
// went to a model made only to work the screen, and it clicked, pressed keys and scrolled to "look": 6 of 14 such
// asks, among them Draco's Discord stream, worked as if it were this PC (the Windows key, GNOME's "Activities").
//
// So looking is its own way, and it has no hands: only eyes-hands' capture, its window list and Windows' element
// list are used here. No session is started, no mouse, no key, no scroll, no focus, no window moved. Nothing in
// this file can change the screen.
//
// Who reads the pictures: Travis's subscriptions (subscriptions.js: ChatGPT through Codex, Claude through Claude
// Code), at their word the same day ("let's wire it into the subscription service to process the screenshots").
//
// What is read: the whole screen at full size, in pieces no wider than 1920 px (the 5120-wide screen squeezed into one
// picture is too small to read), plus the open windows' titles and the exact text Windows reports for the window in
// front. That text goes back word for word too, so Jarvis can quote it.
import path from 'node:path';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { DATA } from './paths.js';
import { ask } from '../subscriptions.js';
import { log } from '../log.js';
import { NAME, OWNER } from '../config.js';

const DIR = path.join(DATA, 'look');
const PIECE_W = 1920;
const FRONT_TEXT_MAX = 8000;   // the front window's text, for the reader
const FRONT_TEXT_BACK = 3000;  // the same, word for word in the answer to Jarvis
const TIMEOUT_MS = 4 * 60_000;

const SYSTEM = 'You are ' + NAME + '\'s eyes on ' + OWNER + '\'s Windows PC. You are given pictures of their whole screen, the list of open windows, and the text Windows reports for the window in front. Answer their question only from what is actually visible. When they ask you to read something, give the words as written. A window can show another computer\'s screen (a Discord stream or screen share, a video call, a remote desktop, a video): say so and whose it is when that shows, and describe what that other screen shows; it is only a picture of that computer. If something is too small or hidden to read, say so; never guess. Plain sentences, no markdown, no lists of headings.';

/** Reads the screen for a question. eh: eyes-hands (screen/eyes-hands.js). Returns the answer for Jarvis's brain. */
export async function look(eh, question, { signal } = {}) {
  const t0 = Date.now();
  mkdirSync(DIR, { recursive: true });
  for (const f of readdirSync(DIR)) rmSync(path.join(DIR, f), { force: true }); // only the latest look is kept

  // eyes-hands answers { width, height, virtual: [x, y, w, h] } (the whole desktop across monitors)
  const s = (await eh.call('screen')).screen ?? {};
  const [vx, vy, vw, vh] = Array.isArray(s.virtual) && s.virtual.length === 4 ? s.virtual.map(Number) : [0, 0, s.width ?? 1920, s.height ?? 1080];
  const n = Math.max(1, Math.ceil(vw / PIECE_W));
  const pw = Math.ceil(vw / n);
  const stamp = Date.now();
  const images = [];
  for (let i = 0; i < n; i++) {
    const x = vx + i * pw, w = Math.min(pw, vx + vw - x);
    const file = path.join(DIR, `${stamp}-${i + 1}.png`);
    await eh.capture(file, 0, { region: [x, vy, w, vh] });
    images.push(file);
  }

  const front = await eh.front().catch(() => null);
  const wins = (await eh.windows().catch(() => [])).filter((w) => w.title);
  let frontText = '';
  if (front?.hwnd) { try { frontText = String((await eh.tree(front.hwnd, 400)).text ?? '').trim(); } catch { /* a window with no element list */ } }

  const prompt = [
    `${OWNER} asks: ${question}`,
    `The screen is ${vw}x${vh} pixels, given as ${n} picture${n > 1 ? 's' : ''}${n > 1 ? ', left to right, each the next part of the same screen' : ''}.`,
    `Window in front: "${front?.title ?? 'none'}"${front?.process ? ` (${front.process})` : ''}.`,
    `Open windows: ${wins.map((w) => `"${w.title}"${w.process ? ` (${w.process})` : ''}`).join('; ').slice(0, 3000) || 'none listed'}.`,
    frontText ? `Text Windows reports in the window in front:\n${frontText.slice(0, FRONT_TEXT_MAX)}` : 'Windows reports no text for the window in front (a picture, a video or a stream): read it from the pictures.',
  ].join('\n\n');

  let answer;
  try { answer = await ask([{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }], { images, signal, timeoutMs: TIMEOUT_MS, what: 'screen look' }); }
  catch (err) { log('screen-look', { question, ok: false, error: err.message, pieces: n, front: front?.title ?? null, ms: Date.now() - t0 }); throw err; }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  // Every look, for the window's Screen / Tasks (gui-link.js screenJobs).
  log('screen-look', { question, ok: true, answer: answer.trim(), pieces: n, front: front?.title ?? null, ms: Date.now() - t0 });
  const exact = frontText ? `\n\nWord for word, the text in "${front.title}" (Windows' own list): ${frontText.slice(0, FRONT_TEXT_BACK)}${frontText.length > FRONT_TEXT_BACK ? ' [cut]' : ''}` : '';
  return `${answer.trim()}\n\n(Looked only: nothing was clicked, typed or moved. Read from ${n} picture${n > 1 ? 's' : ''} of the whole screen in ${secs} s.)${exact}`;
}
