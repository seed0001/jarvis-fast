# How OpenSteward works

What each part of your assistant does, where it runs, and which file it lives in. `<name>` is the name you gave them.

## The path of a message

1. **You say it.** A DM, a channel message that names, @mentions or replies to them, or a line in a voice call.
2. **They hear it** (calls only). Whisper on Groq turns speech into text in about a quarter of a second. If Groq is
   busy or out of free time, a copy of Whisper on your PC takes over.
3. **They gather what they know.** Recent conversation, what they remember about you, the state of their work, the
   last actions in their audit log.
4. **They think.** The line goes straight to the conversation model on OpenRouter and the reply streams back. Nothing
   local sits in front of it.
5. **They act.** If the reply needs a tool (a command, a file, a search, the screen), the permission gate decides
   whether it runs, asks you, or is refused. Every call is written to the audit log.
6. **They answer.** Text appears as it is written. In a call each sentence is spoken the moment it is finished.
7. **They remember.** The exchange is saved. In the background they file what mattered and think over what is
   unfinished. None of that sits in front of a reply.

## Who they listen to

Only the owner (`OWNER_IDS`) gives orders.

- **DMs:** always.
- **Server channels:** when they are named, @mentioned or replied to.
- **Voice:** say or type "`<name>`, join me" while you are in a voice channel. A line that says their name is answered. Talking over them, or saying
  "stop", stops them at once. When the owner leaves the call, so do they.

### Guests (`src/guests.js`)

Other people can talk to your assistant once you approve them.

- Someone new speaks to them: you get a DM with **Approve / Deny** buttons. Denied people are ignored. You can also
  say "approve Dave", "remove Dave", "who's on the list".
- What a guest can have them do is a fixed list, enforced in code and not by the prompt: talk, web search and pages,
  papers, GitHub, research reports, music, joining your call, planning and looking at projects. Starting or changing
  a project for a guest asks you first.
- Everything else is refused for guests: commands, files, jobs, processes, PC readings, the server, persona, voice,
  your memory, restart.
- You come first: a guest's line waits while you are being answered.
- A guest's turn is not given the PC map, readings or audit log, and their words are never filed as facts about you.

## The permission gate (`src/reflex.js`)

Every tool call is sorted into one of three kinds before it runs.

| Kind | Examples | Rule |
| --- | --- | --- |
| **Looking** | Reading a file, searching the web, checking the PC | Runs straight away |
| **Changing** | Writing a file, running a command, changing a setting | They ask you first. Approve the same kind of thing twice and they stop asking for it. No answer in 90 seconds: they go ahead |
| **High stakes** | Killing a program, banning a member, restarting or updating themselves | They ask you first, and keep asking until you have approved it five times. No answer in 2 minutes: refused |

Two denials of the same kind of call make it always ask. You answer yes, no, or "no, do this instead"; in a call,
your next spoken line is the answer. The window's **Mind → Approvals** page shows what is waiting and what you have
trusted.

## The audit log (`src/audit.js`, `data/audit.jsonl`)

Every action is written when it starts (what, in plain words, and who let it run) and again when it ends (done or
failed, the result, how long). One that never comes back shows as still running, or never finished after a restart.
A call the gate stopped is written as refused. Your assistant sees their own recent changes on every turn and can
search the whole log, so "did you do that?" has a real answer.

## Memory (`src/memory.js`, `src/memory-db.js`, `src/consolidator.js`, `src/recall.js`)

- `data/memory.db` (SQLite) holds every line of every conversation, in sessions, with importance scores.
- Facts about you are drawn out in the background. A fact that keeps being used is reinforced; one that isn't fades
  on a 30-day half-life. Things you said in your own words never fade.
- Each turn they are given the recent conversation, older lines that share words with what you said, the state of
  their work and the facts about you.
- **Search by meaning** (optional, Ollama with `bge-m3`): "what did we decide about the server?" finds the talk even
  if it never used those words. Without it, memory matches words.
- The consolidator runs every 8 to 18 minutes beside everything else.

## Voice (`src/voice/`)

- **Hearing:** Groq Whisper, with a local Whisper large-v3-turbo fallback (DirectML on a graphics card, or the
  processor).
- **Speaking:** each sentence is spoken as soon as it is written, through Fish Audio or Microsoft's free neural
  voices. A Fish line that fails is spoken in the free voice instead.
- **Interrupting:** talk over them for a second and a half, or say "stop".
- **While they work:** speak during a long task and they take it as guidance for the work, or carry on if it wasn't
  meant for them.
- **Names:** `config/names.json` lists names speech-to-text gets wrong and what to write instead.

## Persona and voice (`src/self.js`)

`config/persona.md` is who they are, read on every turn. `config/voice.json` is the voice, read for every sentence.
Both change live, by editing the file, in the window's Settings, or by asking them. Each keeps the one before it for
undo. `config/rules.md` holds your standing rules.

## Tools (`src/tools.js`)

| Group | What they can do |
| --- | --- |
| PC | PowerShell commands, read / write / edit files, list folders, processes, long-running jobs that survive restarts |
| System monitor | Temperatures, fans, load, disks, network, security events, with history |
| Research | Web search and page reading, research papers (arXiv, OpenAlex, Semantic Scholar), GitHub, written research reports |
| Google | Gmail, Calendar, Drive, Docs, Sheets, Slides, Contacts, Tasks, YouTube and more, from one sign-in |
| Screen | Carry out a task on screen, teach you a task step by step, record and replay workflows, schedules |
| Projects | Plan and run large goals as a graph of steps with parallel workers |
| Music | Write and generate songs locally, play them, playlists, a radio in the call |
| Discord | Moderation, roles, channels, messages, a spam guard |
| Themselves | Memory (remember, forget, recall), persona, voice, the audit log, analytics, restart, update |

## Screen control and workflows (`src/screen/`)

Optional; needs the screen models from setup's Models page.

- **Do:** they carry out a task on the real screen. A local planner decides the steps; Windows UI Automation finds
  controls by name, and a UI-TARS vision model finds what has no name. They learn which is faster for each situation.
- **Teach:** they show each step with an arrow and say it aloud while you do it yourself.
- **Workflows:** they record what you do by hand (clicks, drags, keys, windows), save it under a name, and play it
  back by name or on a schedule. After a scheduled run you get a DM.
- A coloured rim around the screen shows when they have the mouse and keyboard.

## Projects (`src/projects.js`)

A large goal is planned as a dependency graph: steps with what each depends on. Steps whose dependencies are done
run side by side on worker agents (`JARVIS_PROJECT_WORKERS`, default 4). A step that fails is retried, then
replanned; if it is still stuck, you are asked, and the other branches carry on. You can steer, pause, resume, add or
skip steps, and cancel. Progress is posted to the Discord channels you name.

## Subscriptions (`src/subscriptions.js`)

Background work (projects, research reports, memory filing, song writing, background thinking) can run on a ChatGPT
plan through the Codex CLI or a Claude plan through Claude Code, each covering for the other (`SUB_ORDER`). Replies
always come from OpenRouter.

## The pressure system (`src/mind.js`, `src/pressure.js`)

An internal model of needs, desires and feelings (`config/pressure.json`). Every line said to them is read for mood,
urgency and whether it needs them. Pressure does two things: it sets the sampling temperature of each reply live, and
when it builds up during quiet time it prompts background thinking, which can leave one thing to bring up in their
next reply if it fits.

## Analytics (`src/analytics.js`)

Everything is counted in hourly buckets: what each model call cost and how long it took, conversations, tools,
voice, approvals, memory, projects and the PC. The window's **Analytics** area shows it across nine pages, with the
live OpenRouter balance, and saves any view as a spreadsheet. Your assistant can read the same numbers when you ask
what something cost.

## The desktop window (`gui/`)

Home, Talk, Mind, Projects, Screen, Music, PC, Discord, Analytics and Settings, over animated 3D scenes. It talks to
the assistant over a local link on your PC only (`src/gui-link.js`), protected by a token kept in `data/`.

## Where things run

| On your PC | In the cloud, with your own keys |
| --- | --- |
| The program, their memory, settings, logs and audit log | OpenRouter: writes replies; receives the conversation |
| Optional local models: backup ear, memory search, screen control, music | Groq: speech to text; receives call audio |
| The desktop window | Microsoft voices: receives the words spoken (no key) |
| | Fish Audio (optional): receives the words spoken |
| | Tavily (optional): receives search words |
| | Google, GitHub (optional): what you ask them to do there |

There is no OpenSteward server. Nothing is sent to the project: no account, no telemetry. The only call to GitHub is
the check for a new release.

## Further reading

- [Onboarding](ONBOARDING.md): first install, screen by screen
- [Configuration](CONFIGURATION.md): every setting
- [Google setup](GOOGLE-SETUP.md): the Google connection
- [Development](DEVELOPMENT.md): running from source, building the installer, releasing
