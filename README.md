<p align="center">
  <img src="branding/banner.png" alt="OpenSteward" width="100%">
</p>

<h1 align="center">OpenSteward: NVIDIA version</h1>

<p align="center">
  <b>A voice-first AI assistant for Windows that you name yourself.</b><br>
  They live in your Discord, hear you in calls, answer out loud, and run your PC for you.<br>
  <i>This branch is tuned for NVIDIA GeForce RTX cards with 8 GB or more.</i>
</p>

<p align="center">
  <a href="https://github.com/seed0001/jarvis-fast/releases/latest"><img src="https://img.shields.io/github/v/release/seed0001/jarvis-fast?label=release&color=0b2545" alt="Latest release"></a>
  <a href="https://github.com/seed0001/jarvis-fast/releases"><img src="https://img.shields.io/github/downloads/seed0001/jarvis-fast/total?label=downloads&color=13795b" alt="Downloads"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-1e63b5" alt="Windows 10 and 11">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-13795b" alt="MIT license"></a>
  <a href="https://seed0001.github.io/jarvis-fast/"><img src="https://img.shields.io/badge/website-opensteward-0e7c86" alt="Website"></a>
</p>

<p align="center">
  <a href="#install"><b>Install the NVIDIA version</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/seed0001/jarvis-fast/tree/main">AMD version (main)</a>
  &nbsp;·&nbsp;
  <a href="https://seed0001.github.io/jarvis-fast/">Website</a>
  &nbsp;·&nbsp;
  <a href="https://aievolution.club">AIevolution.club</a>
  &nbsp;·&nbsp;
  <a href="docs/ONBOARDING.md">Install guide</a>
  &nbsp;·&nbsp;
  <a href="docs/HOW-IT-WORKS.md">How it works</a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md">What's new</a>
</p>

![The assistant's desktop window: home overview](docs/screenshots/home-overview.jpg)

---

> [!IMPORTANT]
> **You are on the NVIDIA version** (the `nvidia-version` branch). OpenSteward comes in two versions:
>
> | | NVIDIA version (this branch) | AMD version |
> | --- | --- | --- |
> | For | NVIDIA GeForce RTX with 8 GB or more | AMD Radeon with 16 GB (written on an RX 9070 XT) |
> | Branch | [`nvidia-version`](https://github.com/seed0001/jarvis-fast/tree/nvidia-version) | [`main`](https://github.com/seed0001/jarvis-fast/tree/main) |
> | Screen control engine | llama.cpp CUDA | llama.cpp Vulkan |
> | Screen planner | Mage-VL 4-bit, about 5 GB on the card | Mage-VL 8-bit, about 10 GB |
> | Local models on the card | Take turns, one big model at a time | Share the card |
>
> Built and tested on an Intel Core i5-12400F (6 cores), 16 GB of RAM and an RTX 3060 Ti with 8 GB. Everything this
> branch changes, and why, is in [PC-BUILD.md](PC-BUILD.md).

## What makes this version different

- **One big local model on the card at a time.** On 8 GB the screen planner, the screen vision model and the music
  generator each fit alone, not together. Loading one stops whichever other one holds the card. A song that is still
  being made is never cut off: screen control waits and says why. Whenever one of them holds the card, the backup ear
  (local Whisper) and memory search (bge-m3) move to the processor, then back to the card when it is free.
- **The CUDA build of llama.cpp** for screen control, which reads the planner's pictures faster on NVIDIA cards than
  Vulkan. Setup installs it on an NVIDIA card.
- **A smaller planner and working memory.** Mage-VL as 4-bit with 16k of 8-bit context (about 5 GB, not 10), and the
  vision model with its 8-bit image part, so each fits on 8 GB.
- **CPU threads set to the real cores** (6), not 8.
- **Music finds the NVIDIA card by itself.** The AMD-only settings are gone, and on 8 GB a song plays once it is
  finished rather than stalling halfway through a live stream.
- **The window's Home page reads your card and drive** instead of showing blanks for anything but the author's.
- **Setup sizes it for 8 GB:** screen control is rated a fit, and downloads 9.3 GB instead of 11.2.
- **Voice control of app buttons (the `app` tool).** "Open Discord", "open stream", "choose screen 1", "go live": she
  reads the app's buttons from the list Windows keeps for screen readers, shows a number beside each, and presses the
  one you mean, by name or number, with Windows' own action. No mouse, no keyboard, no screenshots, no recording of
  your input, and no screen-control models. Say "save that as go live" and the steps become a routine she runs by
  name. Buttons Windows can't press without the mouse are reported, not guessed.

All of it can be changed in `.env` for another NVIDIA card (more video memory, a different CPU):
[This PC's profile](docs/CONFIGURATION.md#this-pcs-profile-rtx-3060-ti-build).

## What it is

OpenSteward is a Windows application. Inside it lives an AI assistant with full control of the PC it runs on. You
talk to them in Discord, by text or in a voice call, and they do the work: commands, files, the screen, email and
calendar, research, music, your Discord server, and long projects that run for hours.

- **You name them.** There is no default name and no default personality. The first thing setup asks is what you will
  call them. These docs write `<name>` where you say or type their name.
- **Voice first.** They join your call, hear a spoken line in about a quarter of a second, and start talking as the
  first sentence is written. Talk over them or say "stop" and they stop.
- **They really do things.** Not a chat window: PowerShell, files, programs, the mouse and keyboard, background jobs
  that survive a restart.
- **You stay in charge.** Every action goes through a permission gate and is written to an audit log. Looking runs;
  changing asks you first.
- **Yours.** Their memory, your keys and every log stay on your PC. There is no OpenSteward account, server or
  telemetry.

> **Windows 10 and 11 only.** Your assistant is built to have full control of the machine they run on. Run them only
> on a PC you own, and read the [Safety model](#safety-model) first.

## Contents

- [What makes this version different](#what-makes-this-version-different)
- [What they can do](#what-they-can-do)
- [Screenshots](#screenshots)
- [Install](#install)
- [What it costs](#what-it-costs)
- [Talking to them](#talking-to-them)
- [Safety model](#safety-model)
- [Privacy](#privacy)
- [Updates](#updates)
- [Uninstalling](#uninstalling)
- [Troubleshooting](#troubleshooting)
- [Known limits](#known-limits)
- [How it is built](#how-it-is-built)
- [Documentation](#documentation)
- [Contributing and support](#contributing-and-support)
- [License](#license)
- [Third-party components](#third-party-components)

## What they can do

| | Ask them | What happens |
| --- | --- | --- |
| **Run the PC** | "`<name>`, find the biggest files on my D drive." | Commands, files, programs and long jobs that keep going through a restart |
| **Work the screen** | "`<name>`, open Spotify and play my liked songs." | Mouse and keyboard in any app. Show them a task once and they repeat it by name or on a schedule |
| **Research** | "`<name>`, what changed in the latest Node release?" | Searches the web, reads pages and research papers, looks through GitHub, writes reports |
| **Email and calendar** | "`<name>`, what is on my calendar tomorrow?" | Gmail, Calendar, Drive, Docs, Sheets, Contacts and Tasks from one Google sign-in |
| **Long projects** | "`<name>`, build a website for my band." | Splits a big goal into steps, runs them side by side on worker agents, posts progress in Discord |
| **Music** | "`<name>`, write a song about Friday night." | Writes and generates whole songs on your PC, then plays them or runs a radio in the call |
| **Watch the PC** | "`<name>`, why is my PC running hot?" | Temperatures, fans, disks, network and security events, and what they mean |
| **Run your server** | "`<name>`, time out that spammer for an hour." | Warnings, timeouts, kicks, bans, roles and channels, plus a spam guard |
| **Remember** | "`<name>`, what did I say about the budget last week?" | Recalls past conversations and what they have learned about you |
| **Account for themselves** | "`<name>`, what have you cost me this week?" | Every model call is costed; every action is in the audit log |

And around all of that:

- **A desktop window** with Home, Talk, Mind, Projects, Screen, Music, PC, Discord, Analytics and Settings, over
  animated 3D scenes.
- **Analytics**: nine pages covering cost, conversations, tools, voice, quality, memory, projects and the PC, with
  your live OpenRouter balance. Any view saves as a spreadsheet.
- **Guests**: other people can talk to your assistant once you approve them, with a short, code-enforced list of
  things they may ask for.
- **A character of their own**: a personality you write, a voice you pick, standing rules you set, and an internal
  pressure system (needs, desires, feelings) that shapes how they answer and what they think about when it's quiet.
- **Subscriptions**: background work can run on a ChatGPT plan (Codex CLI) or a Claude plan (Claude Code) instead of
  paid model calls.

[How it works](docs/HOW-IT-WORKS.md) covers each of these in detail.

## Screenshots

| | |
| --- | --- |
| ![Home overview](docs/screenshots/home-overview.jpg) | ![PC readings](docs/screenshots/pc-readings.jpg) |
| **Home:** status, what needs you, and today's numbers | **PC:** live sensor readings and history |
| ![Music now playing](docs/screenshots/music-now-playing.jpg) | ![Winter lake scene](docs/screenshots/scene-winter-lake.jpg) |
| **Music:** a locally generated song playing in the window | **Scenes:** animated 3D backdrops behind the window |
| ![Setup: how they work](docs/screenshots/setup-how-they-work.png) | ![Setup: keys](docs/screenshots/setup-keys.png) |
| **Setup:** the whole system explained before you build it | **Keys:** each one explained, costed and checked live |

## Install

The NVIDIA version goes on top of the normal OpenSteward 1.4.0 installer: install that, then put this branch's changes on
top of it.

1. **Install OpenSteward 1.4.0** with
   [OpenSteward-Setup.exe](https://github.com/seed0001/jarvis-fast/releases/download/v1.4.0/OpenSteward-Setup.exe)
   (the steps are below). Close OpenSteward from the icon by the clock when setup finishes.
2. **Get this branch** ([download it as a zip](https://github.com/seed0001/jarvis-fast/archive/refs/heads/nvidia-version.zip),
   or `git clone -b nvidia-version https://github.com/seed0001/jarvis-fast.git`) and run, from its folder:

   ```powershell
   powershell -ExecutionPolicy Bypass -File apply-to-install.ps1 -Install "C:\path\to\OpenSteward"
   ```

   It copies the NVIDIA changes into your install and keeps the files it replaces in
   `data\backup-before-rtx3060ti`. `-Undo` puts them back. Your keys, memory, settings and models are not touched.
3. **Start OpenSteward**, open Setup from the icon by the clock, and install the local models you want on the
   **Models** screen. Screen control downloads the CUDA engine and the 8 GB model set.

What the installer does:

You need Windows 10 or 11 and about 2 GB of free disk space (more for the optional local models). Nothing else has to
be installed first.

1. **Run the installer.** It asks where your assistant should live (default: an `OpenSteward` folder in your user
   folder) and installs the application there. No administrator rights needed. You get **OpenSteward** in the Start
   menu, a desktop icon if you want one, and an entry in Windows' installed apps.
2. **Open OpenSteward.** Windows asks once to run it as administrator (the system monitor needs that; "No" still
   works, with fewer readings). **The guided setup** opens: one screen at a time, each with a line saying what it is
   for.

   | Screen | What happens |
   | --- | --- |
   | Welcome | You name them. That name is used everywhere from then on |
   | Your PC | Every requirement checked and explained, with one-click fixes |
   | How they work | A tour of the whole system before you build it |
   | Discord bot | Creating the bot, with a picture of each screen; the token is checked live |
   | Keys | One card per service: what it is for, what it costs, where to get it, and a live check |
   | Make them yours | Your name, their personality, their voice (with previews), your standing rules |
   | Models | Each optional local model: what it does, its size, and whether this PC can run it |
   | Connections | Google, GitHub, coding subscriptions, the system monitor |
   | Start | A summary, then they come online in Discord and send you a hello |

3. **Come back any time.** Right-click the OpenSteward icon by the clock and choose **Setup**, or open **OpenSteward
   setup** from the Start menu. It shows what is set and lets you change anything.

> **"Windows protected your PC"** appears the first time, because the installer is not code-signed yet. Choose
> **More info**, then **Run anyway**. The download is 650 MB; most of it is the window's 3D scenes.

The [install guide](docs/ONBOARDING.md) walks through every screen.

## What it costs

OpenSteward is free. The services your assistant uses are yours, with your own keys:

| Part | Service | Cost | |
| --- | --- | --- | --- |
| Their brain | [OpenRouter](https://openrouter.ai/) | Pay as you go, from $5 of credit. A normal day of talking costs cents | Needed |
| Their ears | [Groq](https://groq.com/) | Free tier: about 2 hours of speech every hour | Needed |
| Their voice | Microsoft neural voices | Free, no key | Built in |
| Character voices | [Fish Audio](https://fish.audio/) | Pay as you go, about $15 per million characters spoken | Optional |
| Web search | [Tavily](https://tavily.com/) | Free: 1,000 searches a month | Optional |
| Local models | Your PC | Free: a backup ear, memory search, screen control, music | Optional |

The window's **Analytics → Cost** page shows what every model call cost and what is left on your OpenRouter balance.

## Talking to them

- **DM them** in Discord. They always answer you there.
- **In a server channel**, start with their name, @mention them, or reply to one of their messages.
- **In a voice call**, join a voice channel and say or type "`<name>`, join me". Say their name when you want an
  answer. Talk over them or say "stop" to cut them off. When you leave, they leave.
- **In the window**, the Talk area has your conversations and the call.

Day to day, open **OpenSteward** from the Start menu. It starts your assistant, brings them back within seconds if
they ever stop, and opens their window. Closing the window leaves them running: the icon by the clock stays, and its
menu has the window, Setup, Restart, **Start with Windows** and Quit.

> Run only one copy on the same Discord bot token at a time.

## Safety model

Your assistant can run commands and change files, so every tool call goes through three layers:

1. **The permission gate** (`src/reflex.js`).

   | Kind | Examples | Rule |
   | --- | --- | --- |
   | Looking | Reading a file, searching the web, checking the PC | Runs straight away |
   | Changing | Writing a file, running a command, changing a setting | They ask you first. Approve the same kind of thing twice and they stop asking for it. No answer in 90 seconds: they go ahead |
   | High stakes | Killing a program, banning a member, restarting or updating themselves | They ask first, until you have approved it five times. No answer in 2 minutes: refused |

   Two denials of the same kind of call make it always ask.
2. **Guest limits** (`src/guests.js`). Approved guests only get a fixed list of tools, checked in code. No commands,
   no files, nothing from the PC.
3. **The audit log** (`src/audit.js`, `data/audit.jsonl`). Every action is written when it starts and when it ends,
   with who let it run. Your assistant can search their own log.

Only the Discord accounts you set as owner give orders. Public-facing surfaces get the personality and the model
only: no tools, no memory, nothing from the PC.

They run as administrator, with full control of the PC. Treat them like any program with administrator rights. To
report a security problem, see [SECURITY.md](SECURITY.md).

## Privacy

- **On your PC:** the program, every conversation and everything they have learned (`data/memory.db`), your keys
  (`.env`), their personality, your rules, the logs and the audit log.
- **Sent to services you set up, with your keys:** the conversation to OpenRouter; call audio to Groq; the words they
  speak to Microsoft or Fish Audio; search words to Tavily; whatever you ask them to do in Google or GitHub.
- **Sent to the OpenSteward project:** nothing. There is no account, no server and no telemetry. The one call to
  GitHub is the check for a new release.
- **Local models** (optional) keep more at home: with the backup ear, speech can be heard without leaving the PC.

## Updates

> [!WARNING]
> **Updates come from the AMD version.** The releases on this repository are built from `main`. Installing one with
> **Update now** replaces the NVIDIA changes with the AMD version. When a new release is out, wait for this branch to
> be brought up to it, then run `apply-to-install.ps1` again from the updated branch. Ignoring the update message is
> safe: nothing installs without you.

Your assistant keeps themselves up to date from this repository's [releases](https://github.com/seed0001/jarvis-fast/releases).

- **Checking:** a minute after they start, and every 6 hours after that.
- **Telling you:** one Discord DM per new version, with its notes. The window's Home page shows an **Update now**
  button.
- **Updating:** press **Update now**, or tell them "update yourself". Updating replaces their own code, so the
  permission gate asks you every time. They download the new installer, check it against the checksum GitHub
  publishes, install it over their own folder and come back on the new version.
- **Never touched:** your keys, their memory, your models, downloaded tools, and any settings file you have.

**Have the older folder copy** (1.2 and before, run by `start.bat`)? Update it the same way. The update finishes by
installing the application over that same folder; everything of yours stays. You can also run the new installer and
point it at that folder.

[What's new in each version](CHANGELOG.md).

## Uninstalling

Windows Settings → Apps → OpenSteward. The uninstaller removes the program and asks whether to also delete the
assistant's memory, your settings and the downloaded models. The answer defaults to keeping them.

## Troubleshooting

| Symptom | Look at |
| --- | --- |
| Windows blocks the installer | **More info**, then **Run anyway** (it is not code-signed yet) |
| The installer stopped | Its message says why; most often OpenSteward is still running. Quit it from the icon by the clock and run the installer again |
| A setup step failed | `data\setup\setup.log` in the install folder |
| They won't start | `data\app\assistant.log` and `data\app\app.log` in the install folder. Open Setup: the last screen lists anything missing |
| They're online but ignore you | Setup's Discord screen shows whose orders they take. In channels, start with their name or @mention them |
| They don't hear you in voice | The Groq key on setup's Keys screen |
| You want to see everything they did | `data\audit.jsonl` (every action, with who approved it) and `data\log.jsonl` (every turn) |

Still stuck? [Open a bug report](https://github.com/seed0001/jarvis-fast/issues/new?template=bug.yml) or ask in
[Discussions](https://github.com/seed0001/jarvis-fast/discussions).

## Known limits

- **Not code-signed yet**, so Windows warns before running the installer.
- **Windows only.** No macOS or Linux build.
- **Pick your own name before you start.** Their memory files your profile under the name you give in setup; changing
  it later starts an empty profile.
- **Built for NVIDIA.** On an AMD Radeon card use the [AMD version](https://github.com/seed0001/jarvis-fast/tree/main).
- **8 GB means taking turns.** Screen control and music can't run at the same moment, and switching between the
  planner and the vision model reloads one (a few seconds). With 12 GB or more, set `GPU_VRAM_GIB` in `.env` and
  they share the card again.
- **Music on 8 GB is slower than real time.** ACE Music makes a song part by part; it plays once it is finished.
- **Home readings pick your card and C: drive by name** (`PC_GPU_MATCH`, `PC_DISK_MATCH` in `.env`; the defaults are
  the RTX 3060 Ti and its drive). With no match they show the first card and drive found.
- **No installer of its own yet.** It goes on top of the 1.4.0 installer (see [Install](#install)).
- **No slash commands.** Say "`<name>`, join me" rather than `/join`.

## How it is built

```
            Discord (text + voice)                  The desktop window (gui/)
                     │                                       │
                     ▼                                       ▼
   ┌──────────────────────────────────────────────────────────────────┐
   │ src/index.js            Discord client, routing, start-up        │
   │ src/brain.js            the turn: prompt → model → tool calls    │
   │ src/llm.js, slots.js    OpenRouter / subscriptions, reply slots  │
   │ src/tools.js            every tool the assistant can call        │
   │   └─ src/reflex.js      permission gate (ask / allow / refuse)   │
   │   └─ src/audit.js       audit log of every action                │
   │ src/memory*.js          SQLite memory, recall, consolidator      │
   │ src/voice/              hearing, speech, call handling, mixer    │
   │ src/screen/             screen planner, vision, workflows        │
   │ src/projects.js         DAG projects and worker agents           │
   │ src/mind.js, pressure.js  pressure system and intake             │
   │ src/analytics.js        hourly counters of everything            │
   └──────────────────────────────────────────────────────────────────┘
                     │
                     ▼
   tools/  local helpers: screen (llama.cpp, overlay, UI helper),
           laya (decision engine), ace-music, monitor, share
```

Node.js, ES modules, SQLite, Electron for the window, three.js for the scenes. The reply path is direct: a line goes
straight to the conversation model (default DeepSeek V4 Flash on OpenRouter) and streams back. Nothing local sits in
front of it. Memory, pressure and background thinking run beside the reply, never before it.

`OpenSteward.exe` is the whole program: it runs the assistant on its own bundled Node.js, restarts them if they stop,
shows setup and their window, and installs updates.

## Documentation

| Document | Topic |
| --- | --- |
| [Website](https://seed0001.github.io/jarvis-fast/) | The tour: features, how it works, install, safety, questions |
| [Install guide](docs/ONBOARDING.md) | First install and setup, screen by screen |
| [How it works](docs/HOW-IT-WORKS.md) | Every part: the gate, memory, voice, guests, screen control, projects, analytics |
| [Configuration](docs/CONFIGURATION.md) | Every setting in `.env` and `config/` |
| [Google setup](docs/GOOGLE-SETUP.md) | The Google connection |
| [Development](docs/DEVELOPMENT.md) | Running from source, checks, building the installer, publishing a release |
| [Changelog](CHANGELOG.md) | What changed in each version |
| [Security](SECURITY.md) | How it is protected, and how to report a problem |
| [Contributing](CONTRIBUTING.md) | Reporting bugs, suggesting features, changing the code |

## Contributing and support

Bug reports, ideas and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Questions go in
[Discussions](https://github.com/seed0001/jarvis-fast/discussions). If OpenSteward is useful to you, a star helps
other people find it.

- **Website:** [seed0001.github.io/jarvis-fast](https://seed0001.github.io/jarvis-fast/)
- **AI Evolution:** [AIevolution.club](https://aievolution.club)

## License

OpenSteward is open source under the [MIT License](LICENSE). The bundled third-party components below keep their own
licenses.

## Third-party components

- [discord.js](https://discord.js.org/) and [@discordjs/voice](https://github.com/discordjs/voice): Discord client and voice
- [Electron](https://www.electronjs.org/): the application and its window
- [Transformers.js](https://github.com/huggingface/transformers.js): local Whisper
- [msedge-tts](https://github.com/Migushthe2nd/MsEdgeTTS): Edge neural voices
- [three.js](https://threejs.org/) and [EZ-Tree](https://github.com/dgreenheck/ez-tree): desktop window scenes
- [ACE Music V1 Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash): song generation (see `tools/ace-music/LICENSE`)
- [Laya / vega](https://github.com/NandhaKishorM/laya) (Apache 2.0): decision engine
- [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor): hardware sensors
- [llama.cpp](https://github.com/ggml-org/llama.cpp) and [UI-TARS](https://github.com/bytedance/UI-TARS): screen planning and vision
- [Inno Setup](https://jrsoftware.org/isinfo.php): the installer
- Fonts: Inter, JetBrains Mono, Space Grotesk (SIL Open Font License, `gui/fonts/`)
