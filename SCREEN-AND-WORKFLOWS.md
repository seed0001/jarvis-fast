# Screen control and workflows (2026-12-16)

Travis: "I want this to be integrated into Jarvis fast." This is his own Skydive (C:\Bots\skydive-own), carried over into this bot.

## What Jarvis can do now
- **screen do**: carries out a task on the real screen, like "open my Gmail in Chrome".
  - It reads windows through Windows' element list, with a local vision model for windows that have no list.
  - Before each action, it marks on screen what it is about to do.
  - Moving the mouse or pressing Esc twice stops it. A new line to him in the call stops it too.
- **screen teach**: shows each step with a green arrow and says it out loud. Travis does the step himself, then the next one comes.
- **workflow record / stop_recording / cancel_recording**:
  - Records what Travis does by hand: clicks, drags, scrolls, keys, and windows that open, move, resize or maximize.
  - In the call, "stop recording", "done recording" or "cancel the recording" work without his name. If the recording has no name, his next line becomes its name.
  - Passwords are never recorded. On replay, it waits for him to type the password.
- **workflow run**:
  - Plays a recording back, window by window.
  - Windows are found again by app and title.
  - Clicks go to the same button by its id and name, even if the window has moved or changed size.
  - A step that no longer matches the screen is handed to the planner.
- **workflow save_last**: keeps what his last screen task did as a workflow.
- **workflow routine**: a new workflow that runs saved ones in order.
- **workflow schedule / on / off / unschedule**:
  - Runs a workflow on a cron schedule while he is running.
  - After each scheduled run, Travis gets a DM. A run that fails is also said in the call.
- **workflow list / show / rename / delete**

## The rim around the screen (Travis, 2026-12-16)
- **Off:** no line.
- **From the moment Jarvis is up:** a thin, calm blue line around all four edges of the screen, the taskbar included, meaning he is online and watching.
- **While he is in control of the mouse and keys** (a screen task, or a workflow playing): the line gets thicker and brighter blue, and breathes.
- **On an error:** the line goes red.
  - A failed screen task or workflow stays red for 12 s.
  - A failed step, or any of his tools failing, goes red for 3–5 s.
  - Then it returns to the state he's in.
- **During a lesson:** it stays calm blue, because Travis's own hands do the steps.

How it works:
- The overlay draws the rim (`tools/screen/overlay`). Screen captures don't see it, so it never confuses his own eyes.
- The overlay quits by itself when his process ends, so "off" needs nothing. If it dies while he runs, it restarts within 10 s.

Check: `node scripts/check-rim.mjs`. 2026-12-16: pass. Each state shows on all four edges, the overlay covers the whole 5120×1440 screen (it had stopped 72 px short, above the taskbar; fixed), it shows over the taskbar in a real screen capture, and it is gone after he stops.

## Approval gate
| Asks Travis (standard) | Runs at once |
|---|---|
| screen do | screen teach, stop, status |
| workflow run (asked per workflow name) | record, save, list, show, rename, schedule, on, off, routine |
| workflow delete | |

Guests can't use either tool.

## Files
- **Code:** `src/screen.js` (the two tools) and `src/screen/` (the agent, planner, vision, overlay, recorder and player).
- **Paths:** `src/screen/paths.js` lists where every part lives.
- **Models:** `models/screen/` holds the planner (Qwen4-35B-A3B, local) and UI-TARS. They are hard links to Skydive's copies, so they take no extra disk space.
- **Tools:** `tools/screen/` holds the helper exe and its C# source, llama.cpp, Electron and the overlay.
- **Saved data:** workflows are in `data/screen/workflows/*.json`. Logs are in `data/screen/logs`.

## Resources
- The planner loads at the first screen task (about 6–9 s). It uses about 15 GB of the 9070 XT and unloads after 10 idle minutes.
- If a training run is holding the card, the planner can't load, and the task says so.
- Playing a workflow back needs no model.

## Check
Run `node scripts/check-screen.mjs`. It uses Calculator only, and Travis's hands must stay off the mouse while it runs.

2026-12-16, all pass:
- **Tools offered and gated:** pass.
- **Record and replay:** 12 steps; the window landed exactly where it was put (0 px off); the display showed 30.
- **do "12 times 3":** 36, in 15.8 s.
- **Teach "7 times 6":** 4 steps spoken; the agent itself sent no input; the display showed 42.
- **Routine and schedule:** ran once at its minute and sent the DM.
