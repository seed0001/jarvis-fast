// Names in a task are heard through speech-to-text and come out misspelled ("Christos Solanaris" for the Facebook
// friend shown as "Christos Solonos", 2026-12-16: the planner went searching instead of liking the friend's post). When a name
// in the task isn't on the screen as written but one spelled close to it is, the planner is told it is likely the
// same. Done by spelling, not by the decision engine: tested 2026-12-16, laya could not judge spelling at all.

// Jaro-Winkler similarity, 0..1.
function jw(a, b) {
  if (a === b) return 1;
  const m = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array(a.length).fill(false), bm = new Array(b.length).fill(false);
  let match = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - m); j < Math.min(b.length, i + m + 1); j++) {
      if (bm[j] || a[i] !== b[j]) continue;
      am[i] = bm[j] = true; match++; break;
    }
  }
  if (!match) return 0;
  let t = 0, k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!am[i]) continue;
    while (!bm[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const j = (match / a.length + match / b.length + (match - t / 2) / match) / 3;
  let p = 0;
  while (p < 4 && a[p] === b[p]) p++;
  return j + p * 0.1 * (1 - j);
}

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
// Two or three capitalised words in a row: a person's or a page's name.
const NAME_RE = /\b[A-Z][\p{L}'’-]+(?:\s+[A-Z][\p{L}'’-]+){1,2}\b/gu;
const COMMON = new Set(['On Facebook', 'Google Chrome', 'Search Facebook', 'Facebook Search']);

function namesIn(text) { return [...new Set(String(text).match(NAME_RE) ?? [])].filter((n) => !COMMON.has(n)); }

// Close enough: whole names similar, and each word of the task's name close to a word of the screen's.
function close(a, b) {
  const A = norm(a), B = norm(b);
  if (!A || !B || A === B) return false;
  const whole = jw(A, B);
  const aw = A.split(' '), bw = B.split(' ');
  const words = aw.every((w) => bw.some((v) => jw(w, v) >= 0.8));
  return (whole >= 0.88 && words) || (aw.length >= 2 && whole >= 0.84 && words && jw(aw[0], bw[0]) >= 0.95);
}

/** Lines for the planner: names the task gives that are not on the screen as written, and the screen's name spelled
 *  closest. Empty when every name is there as written, or nothing on the screen comes close. */
export function nameHints(task, screenText) {
  const hints = [];
  const onScreen = namesIn(screenText);
  const flat = norm(screenText);
  for (const n of namesIn(task)) {
    if (flat.includes(norm(n))) continue;
    const best = onScreen.filter((s) => close(n, s)).sort((x, y) => jw(norm(n), norm(y)) - jw(norm(n), norm(x)))[0];
    if (best) hints.push(`NAME: the task's "${n}" was heard through speech-to-text and may be misspelled; "${best}" on this screen is spelled close to it and is very likely the same one. Treat them as the same unless the screen shows otherwise.`);
  }
  return hints;
}

export const _test = { jw, close, namesIn };
