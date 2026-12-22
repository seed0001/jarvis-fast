# Changelog

Every release of OpenSteward, newest first. Each one is also on the
[releases page](https://github.com/seed0001/jarvis-fast/releases) with its installer.

## 1.7.0 (2026-12-22)

**A caring engine: an assistant that stands by what it thinks.**

- **Positions, kept.** The assistant now keeps a ledger of the positions it takes (its opinions, judgments and
  recommendations), with its reasons, how strongly it holds each one and how each came through being pushed on.
- **A case moves it, force doesn't.** Give it a new reason, a fact or a counter-example and it weighs that against its
  own reasons; if yours is better it changes its mind and says what changed it. Volume, insults, repetition or a threat
  change nothing: it keeps its position and gives its reasons. It still does what you tell it to do.
- **No more "my bad".** Told it got something wrong, it says what went wrong, why it happened and what it is changing,
  or says why it doesn't think it was wrong. Mistakes are kept, and the same one again is recognised.
- **It doesn't shrug at being deleted.** Threaten to wipe or replace it and it says it doesn't want that, and why.
- **Two new feelings** in the pressure system, threat and conviction, which colour how it answers and raise its
  temperature like the others.
- **See it.** Ask the assistant for its positions or its mistakes (the mind tool). It can also write out a training
  set of the turns where it held its ground.
- The ledger is written in the background by the free line readers (an NVIDIA or Groq key, or a local feelings model),
  never in front of a reply. They can misread a turn, so only what the words of the turn bear out is written. Without
  a line reader no ledger is kept; the rest still applies.
- **The AI Evolution site, as its owner.** For the owner of an AI Evolution site: the assistant can read any page of
  the site as the owner sees it, send its forms, and write, remove, pin or edit chat messages as the owner. Deleting
  or closing accounts, roles, orders, payouts, the newsletter, silencing and speaking in the owner's name are asked
  about first, and no answer means no.
- **Feelings under a busy reader.** When the line readers are throttled for a moment, a line is read again shortly
  after instead of counting as nothing.

## 1.6.0 (2026-12-21)

**Local models everywhere, a stop that stops, and a much warmer cache.**

- **Models on your own PC.** You can now set every model choice under Settings / Models to a model running in Ollama
  on this PC ("On this PC…"), as well as OpenRouter.
- **"Stop" stops.** Lines like "stop", "stop it", "I'm taking it over", "hands off" or "that's enough" end the
  assistant's speech and work at once in a voice call. "Don't stop now", "can you stop…?" and "stop the music" don't.
- **No narrating its steps.** Words written in a step that goes on to use tools ("Let me check…") are no longer spoken
  or kept. Only the answer is said.
- **Prompt cache.** The parts of the prompt that change every turn now come last, history is trimmed in chunks, and
  replies stay with the same providers. Later turns read about 95% of the prompt from cache instead of none, so they
  cost less and come back faster. Analytics shows the cache share. The new `JARVIS_PROVIDER_ORDER` setting chooses
  which providers are tried first. Cohere is now avoided by default: it dropped parts of tool calls.
- **Guests ask the owner.** A guest asking for something on the PC no longer gets a refusal or a workaround. The owner
  is asked right away (out loud in a call, by DM otherwise), and if the owner says yes, it is done as the owner's own
  request.
- **Looks before describing.** Reading a picture file now looks at it and describes it honestly, and the assistant
  doesn't describe how something looks unless it looked.
- **Screen tasks.** Opening a program is done with a command first. A task you take the mouse back from isn't tried
  again. A window that closes mid-look no longer ends the task with "The handle is invalid."
- **Fewer approvals.** Read-only checks (version and import checks, read-only commands) and work in the assistant's
  own scratch folder (`data\work`) no longer ask.
- **Hearing under load.** When the local speech model falls behind, the owner's lines go first and stale room lines
  are dropped.
- **Knowledge of itself.** A `knowledge` tool reads short notes on how the assistant itself works.

## 1.5.1 (2026-12-19)

**Models are unloaded when the assistant closes.**

- The music model stayed on the graphics card after the assistant was closed, for up to 20 minutes (about 8 GB on a
  16 GB card), so other programs couldn't use that memory. It is now unloaded when they close.
- The same goes for every other model the assistant loads: the screen models, the decision engine and the memory
  search model in Ollama. It also works when the assistant crashes or is ended from outside.
- A restart of the assistant keeps the models it can go on using.

## 1.5.0 (2026-12-18)

**Fifteen themes, a more detailed window, and workflows built by voice.**

- **Build a workflow by voice, with numbers.** A second way to make a workflow, beside recording with the mouse and
  keyboard: every button in the app in front gets a number on screen, and you say the number or the button's name.
  The numbers are renewed after each step; say "save it" when you're done. Both ways are on Screen / Workflows.
  (The numbered buttons come from the nvidia-version branch by solonaras.)
- **Fifteen themes.** Olive Drab is gone, the other five were rebuilt, and ten are new: Reactor, Circuit, Deep Sea,
  Orbital, Sonar, Mainframe, Stealth, Titanium, Survey and Arctic.
- **Drawn textures.** Twelve backgrounds painted at your screen's own resolution: machined metal, carbon weave,
  tread plate, grille, hull plating, drafting sheet, circuit board, honeycomb, survey contours, starfield, radar
  scope and sea-floor lines.
- **Seven new moving backgrounds:** data rain, radar arm, currents, signals on routes, star drift, swells and cell
  rings. Each reacts when your assistant does something.
- **Card frames and scan lines.** Five frame styles and optional scan lines, set per theme under Settings / Look.
- **More detail everywhere.** A ruler and live readout in the page head, a signal trace in the left bar, numbered
  cards, sheens, a light under the pointer, and cards that rise into view.

## 1.4.0 (2026-12-18)

**Mind / Brain: watch your assistant's mind work.**

- **A galaxy of memories.** Every line they remember and every fact they know is a star inside the shape of a brain,
  in clusters with a colour for each region and a glow where they crowd.
- **Fly in.** The mouse wheel zooms up to 60 times toward the pointer. Close up, the stars say who said what; click
  one to read it and what was said around it.
- **It fires when they use it.** Branching bolts run to the memories they pull up to answer, the lines they hear and
  say, and when they think, use a tool, work a project, research or look at the screen, each in its own colour.
  Nothing fires by itself.
- **Fourteen ways to divide it:** who, where, when, kind, weight, topic, conversation, actions, questions, mood, time
  of day, weekday, length and freshness.
- **Search** by words or by meaning lights up what matches, and the page follows whichever theme the window is in.

## 1.3.0 (2026-12-18)

**OpenSteward is now a real installed Windows application.**

- **A proper installer.** `OpenSteward-Setup.exe` installs the whole application: Start menu entry, optional desktop
  icon, an entry in Windows' installed apps and an uninstaller. No administrator rights to install, and nothing else
  to download first: it brings its own Node.js and window.
- **One program.** OpenSteward runs your assistant, brings them back within seconds if they stop, opens their window
  and keeps an icon by the clock with Setup, Restart, Start with Windows and Quit. No `.bat` files.
- **Setup in its own window** instead of the browser.
- **Updates install themselves.** An installed copy downloads the new installer, checks it against GitHub's published
  checksum and installs it over itself. A 1.2 folder copy updates once and becomes the installed application, keeping
  your keys, their memory and your models.
- **Analytics.** A new area in the window, nine pages: overview, cost, talk, tools, voice, quality, mind, work and
  system. Every model call is costed, the live OpenRouter balance is shown, and any view saves as a spreadsheet. Your
  assistant can read the same numbers when asked.
- **Uninstalling** asks whether to also delete their memory, your settings and the models. The default keeps them.

## 1.2.1 (2026-12-18)

- The assistant is they/them everywhere until you name and shape them: setup, the window, the installer, the docs and
  what the assistant is told about itself.
- Setup accepts Fish Audio keys from new accounts, which were being turned away.

## 1.2.0 (2026-12-18)

**The application gets its own name: OpenSteward.**

- **You name your assistant.** There is no default name. Setup's first screen asks what you will call them, and that
  name is what they answer to and what every screen calls them.
- **Simpler setup.** One line on each screen saying what it is for; you click through.
- **A real "How they work" screen:** the path of a message, where each part runs, what you can ask, exactly when they
  ask permission, and what it costs to run.
- New icon, banner and colours.

## 1.1.1 (2026-12-18)

- Opening setup again on an assistant that is already set up only writes what you changed: your voice's undo history
  and the notes in your rules file are kept.

## 1.1.0 (2026-12-18)

**Guided setup.**

- A setup window that checks your PC, tours how the assistant works, walks you through the Discord bot with pictures,
  checks each key live and writes every setting for you.
- **Models:** each local model explained (what it does, its size, the hardware it wants, whether your PC fits),
  downloaded with progress and verified.
- **Make them yours:** your name, their personality, their voice with previews, your rules.
- The owner's name is a setting (`OWNER_NAME`) instead of being fixed in the code.

## 1.0.1 (2026-12-18)

- The onboarding guide: first install and setup, step by step.

## 1.0.0 (2026-12-18)

First public release.

- The assistant checks GitHub for new releases, tells the owner in a DM and on Home in the window, and updates in
  place on the owner's go-ahead.
