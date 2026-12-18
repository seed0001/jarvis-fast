// What the assistant remembers of playing Brinebreak, the arena game on the AI Evolution site (site-link.js).
//
// Travis, 2026-12-18: "that's got to be fed into his memory system, that we're playing a game, and then when we leave the
// game and I start asking him about it, you know, if I was winning, he talks about it. If he was winning, he talks
// about it. You know, it's a friendship thing." Before this only a round played to its end was kept; leaving partway,
// which is how most games end, left nothing.
//
// Kept (keep(text), a line of memory.db): that a game started; each round, finished or left partway, with the score,
// who was ahead, how it went and what the assistant said in it; and the sitting's tally. While a game is on, now()
// says so with the score as it stands, for every reply (memory.setNow).
const LOST_MS = 90_000; // a round with no word from the site for this long: the connection went, and the game with it
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.round(s % 60))).padStart(2, '0')}`;

// felt(kind): 'won' or 'played', once a round, for the assistant's mood (mind.js good).
export function createGameMemory({ owner, keep, felt = () => {} }) {
  let g = null, timer = null;
  const nameOf = (v) => (v.owner ? owner : v.name);

  function freshRound() { return { seen: false, start: null, left: null, players: new Map(), events: [], said: [] }; }

  // "I was ahead, 3 to 1" from the last scores seen; more than two players gives the standings.
  function standing(r, tense = 'was') {
    const me = r.players.get('me'), others = [...r.players.values()].filter((p) => p !== me);
    if (!me || !others.length) return '';
    if (others.length === 1) {
      const o = others[0];
      return me.score > o.score ? `I ${tense === 'is' ? 'am' : 'was'} beating ${o.name} ${me.score} to ${o.score}`
        : me.score < o.score ? `${o.name} ${tense} beating me ${o.score} to ${me.score}` : `${o.name} and I ${tense === 'is' ? 'are' : 'were'} tied ${me.score} all`;
    }
    const all = [...r.players.values()].sort((a, b) => b.score - a.score || a.deaths - b.deaths);
    return `the score ${tense}: ${all.map((p) => `${p === me ? 'me' : p.name} ${p.score}`).join(', ')}`;
  }
  const story = (r) => `${r.events.length ? ` How it went: ${r.events.slice(-24).join('; ')}.` : ''}${r.said.length ? ` Some of what I said during it: ${r.said.slice(-6).map((s) => `"${s}"`).join(' ')}` : ''}`;
  const tally = () => {
    const wins = new Map(); for (const w of g.winners) wins.set(w, (wins.get(w) ?? 0) + 1);
    return [...wins].map(([w, n]) => (w === 'tie' ? `${n} tied` : `${w === 'me' ? 'I' : w} won ${n}`)).join(', ');
  };

  // A round left before its end, kept if it had begun.
  function cutShort(why) {
    const r = g.round; if (!r.seen) return false;
    keep(`I was playing Brinebreak with ${g.who()}, and ${why}${r.left ? ` with ${mmss(r.left)} still on the clock` : ''}, so round ${g.winners.length + 1} never finished. When it stopped, ${standing(r)}.${story(r)}`);
    felt('played');
    g.round = freshRound(); return true;
  }
  function end(why) {
    if (!g) return;
    clearTimeout(timer);
    const cut = cutShort(why);
    if (g.winners.length) keep(`${owner} and I stopped playing Brinebreak. Rounds finished this time: ${g.winners.length} (${tally()})${cut ? ', plus the one left unfinished' : ''}.`);
    else if (!cut) keep(`The Brinebreak game with ${g.who()} ended before a round began.`);
    g = null;
  }
  function watch() { clearTimeout(timer); timer = setTimeout(() => end('the connection to the site dropped'), LOST_MS); timer.unref?.(); }

  return {
    // News from the site: came (into a room), round over, left.
    news(n) {
      if (n.kind === 'came') {
        end('a new game started');
        g = { duel: Boolean(n.duel), callsign: null, winners: [], round: freshRound(), last: '', who: () => {
          const names = [...(g.names ?? [])].filter((x) => x !== owner); return g.duel || !names.length ? owner : `${owner}, ${names.join(', ')}`;
        } };
        keep(`${owner} ${n.duel ? 'challenged me to a duel' : 'brought me into their room'} in Brinebreak, the arena shooter on the AI Evolution site. We're playing it now.`);
      } else if (n.kind === 'round over' && g) {
        clearTimeout(timer);
        const r = g.round;
        // the site's final board: "name score/deaths, ..." (the last knockout came after the last ask)
        for (const [, name, score, deaths] of String(n.board ?? '').matchAll(/(?:^|, )(.+?) (\d+)\/(\d+)(?=, |$)/g)) {
          const p = [...r.players.values()].find((v) => v.callsign === name); if (p) { p.score = Number(score); p.deaths = Number(deaths); }
        }
        const winner = n.winner === 'you' ? 'me' : n.winner === 'tie' ? 'tie' : n.winner === g.callsign ? owner : n.winner;
        g.winners.push(winner);
        const me = r.players.get('me'), others = [...r.players.values()].filter((p) => p !== me);
        const score = me && others.length === 1 ? `, ${Math.max(me.score, others[0].score)} to ${Math.min(me.score, others[0].score)}` : others.length ? ` (${[...r.players.values()].map((p) => `${p === me ? 'me' : p.name} ${p.score}`).join(', ')})` : '';
        g.last = `${winner === 'tie' ? 'it was a tie' : winner === 'me' ? 'I won' : `${winner} won`}${score}`;
        keep(`Round ${g.winners.length} of Brinebreak with ${g.who()} finished: ${g.last}. So far this time: ${tally()}.${story(r)}`);
        felt(winner === 'me' ? 'won' : 'played');
        g.round = freshRound();
      } else if (n.kind === 'left') end(/left/.test(n.why ?? '') ? `${owner} left partway through` : `it ended partway through (${n.why || 'the room closed'})`);
    },

    // The situation each ask carries: the scores as they move are the story of the round.
    see(s) {
      if (!g || !s?.you) return;
      watch();
      const r = g.round, was = r.players, now = new Map([['me', { name: 'me', callsign: s.you.name, score: s.you.score, deaths: s.you.deaths }]]);
      for (const v of s.others ?? []) { if (v.owner) g.callsign = v.name; now.set(v.owner ? owner : v.name, { name: nameOf(v), callsign: v.name, score: v.score, deaths: v.deaths }); }
      g.names = [...now.keys()].filter((k) => k !== 'me');
      r.players = now;
      if (s.phase !== 'playing') return;
      r.seen = true; r.left = s.seconds_left; r.start ??= s.seconds_left;
      const rose = (k) => [...now.keys()].filter((id) => now.get(id)[k] > (was.get(id)?.[k] ?? 0));
      const by = rose('score'), out = rose('deaths');
      if (!by.length) return;
      const say = (id, subject) => (id === 'me' ? (subject ? 'I' : 'me') : id);
      const score = now.size === 2 ? ` (me ${s.you.score}, ${g.names[0]} ${now.get(g.names[0]).score})` : '';
      const what = by.length === 1 && out.length === 1 ? `${say(by[0], true)} knocked ${say(out[0])} out` : by.map((id) => `${say(id, true)} scored`).join(' and ');
      r.events.push(`${mmss(r.start - s.seconds_left)} ${what}${score}`);
    },
    said(line) { if (g && line) g.round.said.push(String(line).replace(/\s+/g, ' ').slice(0, 160)); },

    // The game as it stands, while one is on; '' otherwise.
    now() {
      if (!g) return '';
      const r = g.round, done = g.winners.length ? ` Rounds finished so far: ${tally()}.` : '';
      return r.seen ? `You and ${owner} are in the middle of a Brinebreak round together right now (the arena shooter on the AI Evolution site; you are playing it as you talk). In your own words: ${standing(r, 'is')}, ${mmss(r.left)} left.${done}`
        : `You and ${owner} are in a Brinebreak room together right now (the arena shooter on the AI Evolution site), between rounds.${g.last ? ` Last round: ${g.last.replace(/\bI\b/, 'you')}.` : ''}${done.replace(/\bI won\b/, 'you won')}`;
    },
  };
}
