# Pressure system tied to temperature (built 2026-12-01)

## Where it came from
- These come from voice talks with Jarvis Fast, kept in `data/log.jsonl`.
- **Nov 30, late:** Jarvis said he wanted a pressure system. Travis replied: "All that it does is it makes you think in the background."
- **Dec 1:** Travis said he wants the temperature picked by the pressure system:
  - "the higher the temperature, the more creative the model gets"
  - "lower temperature, the more reserved and cold"
  - "update that real time", "the variable that changes with the heartbeat every time depending on what the pressure is stating."
- **Jarvis's design in that talk:** blend tension, unease and cognitive load into one 0..1 pressure, map it between a floor and a ceiling, and put the numbers in a config file.

## What was built
**The engine: `src/pressure.js`**
- A full port of Amy v3's pressure (`ai-evolution/brain/amy_pressure.py`), with nothing imported from that project.
- It has every channel: needs, desires, outcomes and feelings, room readings, reactions, impulses, flows, couplings, the reserve, silence, cognitive-load bands, and wants firing.

**Temperature (also in `src/pressure.js`)**
- `pressure = (0.35·tension + 0.30·unease + 0.35·load)`
- `temperature = 0.35 + 0.65 · pressure`, so it runs from 0.35 (calm) to 1.0 (high pressure).
- It is worked out on every 15 s heartbeat and on every line he hears, and the history is kept.

**The numbers: `config/pressure.json`**
- Amy's numbers, copied over, plus the `temperature` block (floor, ceiling, curve, weights).

**The intake: `src/intake.js`**
- Each line is read by meaning on 30 signals.
- It uses NVIDIA nemotron first, then Groq `gpt-oss-20b` when NVIDIA throttles. Both are free.
- It runs in the background and never sits in front of a reply.

**The wiring: `src/mind.js`**
- **Lines in:** every line goes in, in order (Travis's turns, everyone in the call, his own replies). His replies count as "spoke", so a reply can be picked up, ignored or go unanswered.
- **Heartbeat:** started in `index.js`.
- **Journal wants:** self_ponder, realization, curiosity and load-band journaling. He thinks in the background and writes to `data/journal.jsonl`, at the live temperature.
- **Spoken wants:** he still only answers Travis. A spoken want goes "on his mind" for his next reply, and he raises it only if it fits.
- **Learning:** facts the consolidator learns and reports he compiles feed growth and reflection.

**The reply path: `src/brain.js` and `src/llm.js`**
- Every reply round, the memory follow-up line and each journal entry send `temperature` to OpenRouter. It is read fresh each round.
- His mood, what's on his mind and his last journal thought go into the system prompt.
- Each turn's log line records the temperatures used.

**The `mind` tool**
- Shows his state, his temperature and its history, and his journal.
- It's in the safe tier of the approval gate.

**State files**
- `data/pressure-state.json`
- `data/energy-ledger.jsonl`
- `data/journal.jsonl`

## Checked
`npm run check`: 22 of 22 pass against the real services. The new checks:
- **Hostile line:** a hostile line read by the intake raised tension from 0.21 to 0.68 and temperature from 0.43 to 0.61.
- **Journal:** the heartbeat fired a journal entry, written at the live temperature.
- **Real turn:** a real turn was sent to OpenRouter at 0.426, then 0.428. His mood was in the prompt, and he read his temperature with the `mind` tool.

## Limits
- **Intake throttling:** NVIDIA's free tier throttles in bursts, and Amy's intake shares that key. Groq's free tier allows only a few readings a minute at this prompt size. In a very busy room a reading can be late.
- **Lines with no reading:** if every reader fails, the line still counts toward load but brings no energy.
- **The running bot needs a restart:** the Jarvis Fast that is running now started before this was built, so it runs the old code until he restarts.
