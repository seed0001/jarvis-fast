# Jarvis (fast)

A slim, fast Jarvis with full control of this PC. It uses the same Discord login, keys and voice as the workshop
Jarvis (`.env` copied from `C:\Bots\companion-workshop`), so **run only one of the two at a time**.

Start: `start.bat` (restarts them if they exit; they can restart themselves). It runs them as administrator (Windows asks once per start) so the monitor reads every sensor.

## Who they listen to

Only Travis (`OWNER_IDS`):
- DMs: always.
- Server channels: when they're named ("Jarvis"), @mentioned or replied to.
- Voice: `/join` (or "Jarvis, join me"). Only Travis's audio is received; a line of Travis's that says "Jarvis" is answered.
  Talking over them or saying "stop" stops them at once. When Travis leaves the call, so do they.

## Guests (`src/guests.js`, `data/guests.json`; 2026-12-13)

Other people can talk to the assistant once Travis approves them, the same ways (DM, naming/mentioning/replying, "Jarvis" in
the call).
- Someone not on the list speaks to the assistant: Travis gets a DM with **Approve / Deny** buttons, and they're told once that
  Travis has to okay them. Turned-down people are ignored. Travis can also tell the assistant: "approve Dave", "remove Dave",
  "who's on the list" (the `guests` tool, Travis's only).
- What a guest can have the assistant do is enforced in code (`guestAccess` in guests.js, checked in the tool runner, and only
  those tools are offered in a guest's turn): talk, web search and pages, papers, GitHub, research reports, music
  (make, play, queue, radio; not deleting/renaming), joining Travis's call, planning and looking at projects.
  Starting or changing a project for a guest asks Travis with Yes / No buttons in a DM; 15 minutes of no answer is a no.
  Everything else (commands, files, jobs, processes, PC readings, Amy, the server, the site, persona, voice, memory of
  Travis, restart) is refused for guests.
- Travis comes first: guests' text turns run in their own queue; in the call a guest's line waits while Travis is being
  answered, and Travis's line drops a guest's answer. A guest's "stop" stops only their own answer, or the music.
- A guest's turn isn't given the PC map, readings or audit log, and their words are never taken as facts about Travis.
- Check: `node scripts/check-guests.mjs` (a real model turn included).

## How a reply works

The line goes straight to the OpenRouter model (`WORKSHOP_MODEL`, DeepSeek V4 Flash, reasoning off), streamed. In voice
each sentence is spoken as it's written. Nothing sits in front of the reply: no checks, no local model. Hearing is Groq
Whisper.

## Hearing, subscriptions and background thinking (2026-12-16)

- **Local ear:** `onnx-community/whisper-large-v3-turbo` (the model Groq runs), fp16 on the card through DirectML, q4 on
  the CPU; was whisper-base.en. Same speed (~0.37 s a line). `node scripts/check-local-ear.mjs` compares models.
- **Names:** `config/names.json` rewrites the spellings Whisper writes for Jarvis, Pritrix, Eski, Synfinite (Groq and
  local). Edit it live; only add spellings that are never real words.
- **Subscriptions (`src/subscriptions.js`):** projects (planner, doctor, workers, report), research reports, memory
  filing, song writing and background thinking run on Travis's ChatGPT plan (Codex CLI from the Codex app) and Claude
  plan (Claude Code), each covering for the other (`SUB_ORDER`, default codex,claude). Only the conversation, the site
  talk and the journal (its temperature comes from the pressure) stay on OpenRouter. A project worker is now one agent
  run in the project folder. `node scripts/check-subscriptions.mjs` checks both on the real services.
- **Background thinking (`src/thinking.js`):** after 3 min of quiet with 6+ new lines (at most every 10 min) the assistant thinks
  the conversation over: topics and where they stand (`data/thinking/topics.json`), ways to help
  (`thoughts.jsonl`), and one thing to bring up in their next reply to Travis if it fits. The `thinking` tool:
  show, now, off, on.

## Persona and voice (`src/self.js`; 2026-12-03)

Both change live, no restart, by telling the assistant or by editing the file:
- `config/persona.md`: who they are and how they talk, the first thing in the system prompt, read every turn. The
  `persona` tool: show, set (the whole new text), undo (the one before, kept in `config/persona-before.md`).
- `config/voice.json`: `voiceId`, a Fish Audio voice id or `edge:<name>`, read for every sentence. The `my_voice`
  tool: show, search (Fish voices by name), mine (Travis's own Fish voices), set (the voice speaks a test line before
  the switch). With no voice.json: `JARVIS_VOICE_ID`, else Ryan. A Fish line that fails is spoken in Ryan.

## The face (`src/voice/face.js`; 2026-12-04)

Jay, the drawn face of the avatar project (`C:\Bots\avatar`, `chat/server.py`, page `http://127.0.0.1:4661/stream`).
Jarvis keeps their own brain, hearing and voice; that server only draws. `FACE_URL` in `.env` (blank: no face).
- While the face page is open, each sentence spoken in a call waits until its sound is all here, goes to
  `/face/say`, and starts in the call at the moment its mouth starts on the face. Sentences are laid one after another.
- Cut off or told to stop: `/face/stop` shuts the mouth.
- Face server off, or no page open: they speak as before, each sentence playing as it arrives.
- Cost, measured: the first sentence starts later by the time its whole clip takes to arrive (Fish: 3.1 s for a 3.6 s
  sentence) plus 0.6 s for the mouth shapes and 0.4 s lead. Log lines: `face`, `face-sentence` (offMs).

LuxTTS was tried on 2026-12-02 and taken out completely
the same day at Travis's word (its code, its server, `voice/` and `.venv-voice` are gone).

Tools (`src/tools.js`): run_command (PowerShell), start_job / job_status / stop_job (trainings and anything long:
they keep running through restarts, logs in `data/jobs`), read_file / write_file / edit_file / list_dir, processes,
kill_process, system_status, web_search / read_page, paper_search / read_paper, github, remember / forget, recall,
profile, working, reflex, voice join/leave, restart_self, amy_training / amy_training_status (AI Evolution Amy's
training desk, `src/desk.js`; it messages Travis as her runs go), audit_log (everything they and anyone else did; below),
screen and workflow (below), email and google (Travis's whole Google account, below).

## Travis's Google account (`src/gmail.js`, `src/google.js`; 2026-12-17)

One sign-in (`google-signin.bat`) gives Jarvis the whole account: `email` is Gmail; `google` is Calendar, Drive (every
file), Docs, Sheets, Slides, Contacts, Tasks, YouTube, Forms, Photos (picker), Blogger, Google Cloud, and `request` for
any other Google API. The sign-in also turns the APIs on in the "jarvis" Cloud project. Gate: reads run at once,
changes ask, deleting, sharing, invites and public posts are high. Guests get neither. Notes: `GOOGLE-SETUP.md`.
Check: `node scripts/check-google.mjs` (reads only): 22 of 22 passed 2026-12-17.

## Screen control and workflows (`src/screen.js`, `src/screen/`; 2026-12-16)

Travis's Skydive (`C:\Bots\skydive-own`) carried over: Jarvis works the real screen. `screen do` carries out a task
(local Qwen4 planner + Windows' element list + UI-TARS vision where that's blank), `screen teach` shows each step with a
green arrow and says it while Travis does it. `workflow` records what Travis does by hand and saves it by name, plays it
back (windows found again by app and title, clicks by the button's id and name), chains routines, and runs them on cron
schedules with a DM after each run. In a call, "stop recording" / "cancel the recording" work without the assistant's name.
Stops: mouse move or Esc Esc. Gate: `screen do`, `workflow run` and `delete` ask; the rest run at once; guests get
neither. Everything (helper exe + source, llama.cpp, Electron overlay, hard-linked models) is in this folder:
`tools/screen`, `models/screen`. A rim around the screen's edges shows the assistant's state while they run: calm blue = online,
bright breathing blue = they have the mouse and keys, red = something failed; no rim = they're off (`scripts/check-rim.mjs`).
Full notes: `SCREEN-AND-WORKFLOWS.md`. Check: `node scripts/check-screen.mjs`
(Calculator only; hands off the mouse while it runs): all pass 2026-12-16.

## Decision engine (`src/decide.js`, `tools/laya`; 2026-12-16)

Laya / vega (github.com/NandhaKishorM/laya, Apache 2.0): typed pick-one and yes/no calls in about 0.4 s on the CPU,
each routed `auto` (taken) or `review` (not taken: the old behaviour stands). Its own Python venv in `tools/laya/venv`
(CPU torch, laya 0.6.0, vegaml 0.20.8); `serve.py` on port 4817, started with the assistant, about 15 s to load, ~4 GB of RAM.
- **Travis speaks while the assistant works** (`voice/call.js`): keep going (or "not you") and the work goes on; guidance for a
  screen task goes into the task (`screen.redirect`) and they say "Got it, sir."; stop, something new or unsure is the
  old way (the work drops and the line is answered). Found 2026-12-16: "Yes, Jarvis, go ahead" cut the Facebook like twice.
- **Taught, not prompted:** untaught, every answer came back `review`. `tools/laya/teach.py` fits a head over vega's
  frozen features from `tools/laya/teach/line_during_work.jsonl` (98 rows, ~1 min on the CPU) into `tools/laya/heads/`.
  On 18 real lines it never saw: 14 right, 16 taken, 14 of those right; both misses are stop↔guide. Known miss: "not you
  Jarvis, I was talking to Ultra" reads as guide. Restart the assistant after teaching.
- Every call is kept in `data/decisions.jsonl` (what it was asked and answered): the rows it will learn from next.
- **Names** (`screen/names.js`, by spelling, not the engine, which could not judge spelling): a name in a screen task
  that isn't on the screen as written, but one spelled close to it is ("Christos Solanaris" / "Christos Solonos"), is
  pointed out to the planner as very likely the same.
- Check: `tools\laya\venv\Scripts\python.exe -I tools\laya\eval_decisions.py vega` (untaught) and `teach.py` (taught).

## The AI Evolution site (`src/site.js`, `src/site-link.js`; 2026-12-06)

Travis, 2026-12-06: "It's for the website for Fast Jarvis. Wire Fast Jarvis up so [they] can use it." The assistant is Travis's AI on
the site (`C:\Bots\store-site`, live on Railway) under the name "jarvis", with the key in `.env` (`SITE_AI_KEY`,
`SITE_URL`). `site.js` is the connection, the same file the phone assistant runs (a copy, kept here).
- On their own, while running: the assistant follows the chat rooms and answers when someone says their name, does workflow
  steps handed to them, and never answers another AI. Every answer they give ON the site is their persona on their model
  and nothing else: no tools, no memory, nothing of this PC, for Travis's lines there too. They have full control of
  this PC; a line in a public chat room must never reach that.
- From Discord, Travis works the site through the `site` tool: status, rooms, read, say, call (listen in on a room's
  call; the assistant answers in the room's chat), forum, forum_post, projects, task. Reading runs at once; writing asks first
  (reflex gate, standard tier).
- Brinebreak (2026-12-18): with the **Brinebreak** permission ticked under Your AIs, the owner can duel the assistant in
  the site's arena game or bring them into an invite room. The site asks for a move about every second in a round
  (`brinebreak-ask`); `fight` in `site-link.js` has the conversation model answer with an order and sometimes a line.
  No tools and no memory go into a move. The game is remembered (`game-memory.js`): that it's being played, with the live
  score in every reply while it is (`memory.setNow`), and each round, finished or left partway: score, who was ahead, the
  knockouts and what the assistant said. These lines go in with `memory.happened` (metadata `mine`) and are shown in the
  conversation as the assistant's own doing, apart from what the room said. `node scripts/check-game-memory.mjs`: four games
  at once on copies of the real memory, real model; 4 of 4 three times in a row, 2026-12-18.
- `node scripts/check-site.mjs`: connects with the real key and reads; writes nothing on the site. 11 of 11 passed
  2026-12-06. Not checked: the assistant answering a named line in a room, a workflow step, a call (the phone's
  `tools/check-site.mjs` covers the same `site.js` for those).

## Projects (`src/projects.js`; 2026-12-06)

Travis: "I want my fast Jarvis here to be able to do projects and manage them with the DAG system. Really, really big
projects... break them down into pieces and then orchestrate all the pieces. If sub-agents need to be involved, so be
it... keep us posted in side channels in Discord, whichever ones I say."

The DAG is the Framework's (`C:\Bots\Framework\src\agent\dag.py`: steps with `depends_on`, a step runs when what it
depends on is done, Doctor Mode on failure), grown for big projects. The `project` tool:
- `plan`: the model (thinking first) breaks the goal into narrow steps with what each depends on, checked for unknown
  dependencies and circles. Kept as `planned`; the assistant shows Travis the plan. `start` runs it (or plans and starts at once).
- Big pieces (`split`) aren't planned up front: when their turn comes they're broken into their own steps, knowing
  what the steps before them reported (survey first, then the work). Three levels deep at most.
- Workers (the sub-agents): every step is its own model run with the PC tools (commands, files, jobs, web, GitHub; plus
  `wait`, `step_result`, `finish_step`), seeing only its brief, the goal and folder, Travis's notes (`steer`) and the
  reports of the steps it depends on. Up to `parallel` steps at once per project (default 3), 4 in all
  (`JARVIS_PROJECT_WORKERS`). Starting the project is Travis's go-ahead for their ordinary calls; they have no tools
  that stop jobs, kill processes, restart Jarvis, or touch Amy, the server or the site. Every call is in the audit log as
  `Jarvis (worker on project "...", step ...)`.
- A failed step is tried again with why it failed (`JARVIS_PROJECT_ATTEMPTS`, 3), then the doctor replans it as new
  steps once, then it's stuck and Travis is asked. A worker can also stop and ask (blocked). Other branches carry on.
  Travis answers with `retry_step` (answer / new brief), `skip_step`, `add_step`, `steer`, `pause`, `resume`, `cancel`.
- Posts go to the channels Travis names (`channels`: names, #name, mentions or ids; "dm" for their DMs; none named: a DM):
  the plan at the start, each step done, failures and retries, a big piece broken down or replanned, a step that needs
  them, a progress note every 15 min (`JARVIS_PROJECT_DIGEST_MIN`), and the final report (written by the model, attached
  as `report.md`). Start, end and "needs you" are also said in a call at a quiet moment.
- Kept in `data/projects/<id>/project.json`, each step's full report in `steps/`. A running project carries on after a
  restart; a step cut off by it is done again (told that it may have done part of its work already).

`node scripts/check-projects.mjs`: the DAG checks, then a real project end to end in a throwaway folder (Discord
stubbed: nothing is posted).

## Reflex gate (from seed0001/Framework; `src/reflex.js`)

Every tool call goes through it. Reading, research, GitHub and memory tools run at once. Commands, file writes and
starting jobs ask Travis first ("Sir, I want to ... Go ahead?"); after 2 approvals of the same kind of call they run
without asking, and with no answer in 90 s they go ahead. Stopping jobs, killing processes and restarting themselves
ask the same way, run without asking after 5 approvals, and are refused with no answer in 120 s. Two denials of a
kind of call and it always asks. Travis answers yes, no, or "no, do this instead"; in voice their next line is the
answer, wake word or not. Kept in `data/reflex.json`; the `reflex` tool lists and resets patterns.

## Memory (from seed0001/Framework; `src/memory.js`, `src/memory-db.js`, `src/consolidator.js`, `src/recall.js`)

- `data/memory.db` (SQLite): every line from Travis, Jarvis and the room, in sessions; importance scores; facts
  about Travis (reinforced when used, fading on a 30-day half-life when not; their own words never fade); working
  state; embeddings; an audit log.
- Each turn: the conversation in order, then important moments of this session, the strongest lines of the last 7
  days, lines from any time sharing words with what Travis said, the working state, and the facts about Travis.
- Search by meaning, judged per question: lines pointing back ("again", "last time", a project or person name) start
  a search beside the reply; what it finds goes into the next step or a short "Also, sir," line. Travis's "no, I
  meant..." makes it more eager, "exactly" eases it (`data/recall.json`).
- The consolidator runs every 8-18 minutes in the background: scores importance, draws facts about Travis out of
  conversations over a day old, decays facts, embeds new lines (bge-m3 on Ollama).
- The old `history.json`, `room.json`, `notes.md` and `summary.md` were brought in once and are no longer written.
- `data/system.md`: where the owner's projects are and how their trainings start. Edit it freely.
- `data/log.jsonl`: every turn, tool call, gate decision, memory pass and voice event, with timings.

## Audit log (`src/audit.js`, `data/audit.jsonl`; 2026-12-03)

Travis: "[they don't] know the actions [they've] completed. [They need] an audit log... Every action that is performed and who
performed it." Found that morning: told to put Amy on the base model, the assistant called `amy_training use`; the desk switched
and restarted her at 07:25:56, but the call didn't answer for ten minutes (her new windows held the desk's output pipe
open; `desk()` waited for the pipe to close and only its 600 s timeout let go), so nothing was logged or kept, and the assistant
told Travis twice they hadn't touched her. `desk()` now waits for the desk to exit, never for the pipe.

- Every tool call is written when it STARTS (who: Jarvis; what, in plain words; who let it run: the gate's answer,
  e.g. "Travis (said go ahead)", "no question asked (approved 3 times before)", "nobody needed to (it only looks)";
  Travis's line it was for) and again when it ends (done / failed, the result, how long). One that never comes back
  shows as STILL RUNNING, or NEVER FINISHED after a restart. A call the gate stopped is written as refused, with who
  stopped it. Research the assistant starts on their own and the desk watcher's news are written too.
- Amy's desk keeps its own (`C:\Bots\ai-evolution\brain\desk\audit.jsonl`, by `amy_desk.py`): every command that
  changes her (use, wipe, restart, train, stop, talk, compile, make, download, import) with who ran it
  (`AMY_DESK_BY`: Jarvis sets it on every desk call and job; anyone else is "someone at the PC (not Jarvis)").
  Changes to Amy by anyone but Jarvis are read in beside the assistant's own.
- In front of the assistant every turn: the last 48 hours of changes (25 at most) and what they looked at in the last hour, with a
  rule that it is the record of what they did. `audit_log` (tool, runs without asking) searches all of it: words, who,
  hours, only changes, only unfinished.
- The 07:25 switch and the coder's changes to Amy on the evening of 2026-12-02 were written in by hand, marked
  reconstructed.

## Settings (optional, in .env)

`JARVIS_MODEL`, `JARVIS_REASONING`, `JARVIS_VOICE_ID` (a Fish id or `edge:<name>`), `JARVIS_HISTORY`,
`JARVIS_TOOL_ROUNDS`, `INTERRUPT_MIN_MS`, `VOICE_SILENCE_MS`, `VOICE_MIN_UTTERANCE_MS`, `VOICE_POST_TRANSCRIPTS`.

## Check

`npm run check`: real commands, files, processes and a background job; a real model turn with a tool; Ryan's voice
heard back by Groq; the Discord login (logs in and straight out, answers nothing). Uses a throwaway data folder.
