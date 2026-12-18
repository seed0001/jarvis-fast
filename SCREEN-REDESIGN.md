# Jarvis on the computer: the hybrid (built 2026-12-16)

Travis's design: "a combination of PowerShell and Vision ... it learns which is faster, which one it has to use for
the different situations", plus the macro recorder. No regex anywhere in it.

## How a request goes
1. **The brain understands it.** DeepSeek (Jarvis's brain) calls `screen do` with the task in Travis's words and,
   when one fits:
   - `command`: the PowerShell that does it (a page or search as a URL with Start-Process, a program, a folder, an
     ms-settings: page, a file question like counting Downloads), and/or
   - `click` (+ `kind`): the name of the one thing to click in the window in front (a tab, link, button, video).
2. **The hybrid picks the fastest way** (`src/screen/hybrid.js`) from what it has learned, and falls back to the next
   way if one fails:
   - **command**: runs the PowerShell (stops at its first error). If it opened something, the new window is brought
     to the front. Output (the file count, etc.) goes back to the brain.
   - **click**: Windows' own element list of the front window; the name is matched with letters and digits only, any
     case, a shortened or one-letter-off name when only one thing fits. Two things with that name: nothing is
     clicked and the brain gets both back.
   - **replay**: what the screen model did the last time for (almost) the same words, done again step by step.
   - **vision**: the screen model (Mage-VL-Cowork, `mage-agent.js`) looks and clicks until done. It no longer runs
     shell commands itself: commands are the brain's job.
3. **It learns.** Every try is kept in `data/screen/hybrid/tries.jsonl`: the request's meaning (bge-m3 embedding),
   the way used, whether it worked, how long it took. For a new request the closest past ones give each way's
   success rate and time; the lowest expected time goes first. Before any experience it starts from:
   command 85% / 0.8 s, click 85% / 0.3 s, replay 75% / 3 s, vision 70% / 20 s.
4. **Replays** of successful vision runs are kept in `data/screen/hybrid/replays.json`; a replay that fails is
   dropped and learned again.

## Asking permission
`src/reflex.js` reads the command with PowerShell's own parser (`src/screen/ps-parse.js`):
- only reads, or only opens (a URL, folder, settings page, program): runs without asking;
- no command (clicking, typing, vision): runs without asking;
- changes anything (deletes, writes a file, runs a script or shell, a method call that isn't read-only, anything it
  can't be sure of): asks exactly like run_command does for that command.

## What was taken out
The regex router (direct.js splitSteps/byRules/resolvers, planFor/makePlan/runPlan/opensOnly in screen.js, the
decision engine's routeStep calls) is no longer on the screen path. `src/screen/direct.js` is left on disk unused.
Mage's own bash channel and its regex parsing are gone.

## Measured (real, not on Travis's screen)
- Count Downloads by command: 0.5 s in all (0.4 s the command), answer 411.
- Click by name on the real front window: matched the right element in 0.1 s.
- A missing name falls to vision; a broken command reports its error and falls to vision.
- Command check: 17/17 cases right, 2-10 ms each.

## Still the old way
`run_command`'s own gate (and audit.js) still uses the old readOnlyCommand regex; it isn't part of the screen path.
