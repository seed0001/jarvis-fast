![OpenSteward](branding/banner.png)

# OpenSteward

A voice-driven agent you name yourself, that runs your PC, your Discord server and creates media.

OpenSteward is a voice-first personal AI assistant for Windows that lives in Discord. Your assistant can hear you in
voice calls, answer in real time, and work the PC for you: commands, files, background jobs, the screen, Google,
GitHub, research, music and long multi-step projects. Every action goes through a permission gate and is written to
an audit log.

> **The name is yours to give.** OpenSteward is the application; the name you choose is who lives in it. There is no
> default name: the first thing setup asks is what you will call them, and that name is used everywhere. These docs
> write `<name>` where you say or type their name.

> **Platform:** Windows 10/11 only. Your assistant is built to have full control of the machine they run on. Run them only
> on a PC you own, and read [Safety model](#safety-model) before you start them.

![The assistant's desktop window: home overview](docs/screenshots/home-overview.jpg)

---

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Requirements](#requirements)
- [Installation](#installation)
- [Configuration](#configuration)
- [Running](#running)
- [Updates](#updates)
- [Safety model](#safety-model)
- [Project layout](#project-layout)
- [Checks](#checks)
- [Further documentation](#further-documentation)
- [Third-party components](#third-party-components)

---

## Features

| Area | What it does |
| --- | --- |
| **Conversation** | Streams replies from an OpenRouter model (default DeepSeek V4 Flash). Answers in DMs, when named, @mentioned or replied to in server channels, and in voice calls. |
| **Voice** | Joins Discord voice calls. Hears through Groq Whisper, with a local Whisper large-v3-turbo fallback (DirectML on GPU, or CPU). Speaks each sentence as it is written, through Fish Audio or Microsoft Edge neural voices. You can talk over them or say "stop" to cut them off. |
| **PC control** | PowerShell commands, file read/write/edit, process management and long-running background jobs that survive restarts. |
| **Screen control** | Carries out on-screen tasks with a local planner, Windows UI Automation and a UI-TARS vision model. Records workflows done by hand, plays them back by name, and runs them on cron schedules. |
| **Memory** | A SQLite memory of every conversation, with importance scoring, facts about the owner that fade over time, search by meaning (bge-m3 embeddings through Ollama), and a background consolidator. |
| **Projects** | Splits large goals into a dependency graph (DAG) of steps and runs them with parallel worker agents. Failed steps are retried and replanned, and progress is posted to the Discord channels you choose. |
| **Research** | Web search and page reading (Tavily), research papers (arXiv, OpenAlex, Semantic Scholar) and GitHub. |
| **Google** | One sign-in covers Gmail, Calendar, Drive, Docs, Sheets, Slides, Contacts, Tasks, YouTube and more. |
| **Music** | Writes and generates whole songs locally with ACE Music V1 Flash, then plays them, builds playlists and runs a radio in voice calls. |
| **System monitor** | Reads hardware sensors (LibreHardwareMonitor), specs, disk, network and security events, and answers questions about the machine. |
| **Discord moderation** | Full server moderation: warnings, kicks, bans, timeouts, roles, channels, messages and a spam guard. |
| **Guests** | Other people can use your assistant once the owner approves them, with a restricted, code-enforced set of tools. |
| **Pressure system** | An internal "pressure" model (needs, desires, feelings) that drives sampling temperature live and prompts background thinking. |
| **Desktop window** | An Electron GUI with home, activity, alerts, memory, approvals, music and Discord pages over animated 3D scenes (three.js). |
| **Subscriptions** | Background work (projects, research reports, memory filing) can run on a ChatGPT plan (Codex CLI) or a Claude plan (Claude Code), each covering for the other. |

## Screenshots

| | |
| --- | --- |
| ![Home overview](docs/screenshots/home-overview.jpg) | ![PC readings](docs/screenshots/pc-readings.jpg) |
| **Home:** status, what needs you, and today's numbers | **PC:** live sensor readings and history |
| ![Music now playing](docs/screenshots/music-now-playing.jpg) | ![Winter lake scene](docs/screenshots/scene-winter-lake.jpg) |
| **Music:** a locally generated song playing in the window | **Scenes:** animated 3D backdrops behind the window |

## Architecture

```
            Discord (text + voice)                  Electron window (gui/)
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
   └──────────────────────────────────────────────────────────────────┘
                     │
                     ▼
   tools/  local helpers: screen (llama.cpp, Electron overlay, UI helper),
           laya (decision engine), ace-music, monitor, share
```

The reply path is direct: a line goes straight to the conversation model and streams back. Nothing local sits in
front of it. Memory consolidation, intake, pressure and background thinking all run beside the reply, never before it.

## Requirements

**Required**

- Windows 10 or 11
- A Discord bot application with the **Message Content** and **Server Members** privileged intents enabled
- An [OpenRouter](https://openrouter.ai/) API key

Nothing else has to be installed first: the application brings its own Node.js and its window. (Running from source
needs [Node.js](https://nodejs.org/) 22.5 or newer.)

**Optional, by feature**

| Feature | Needs |
| --- | --- |
| Voice hearing | [Groq](https://groq.com/) API key; the local fallback ear needs the Whisper model in `models/` |
| Voice speaking | [Fish Audio](https://fish.audio/) API key for Fish voices (Edge neural voices need no key) |
| Web search | [Tavily](https://tavily.com/) API key |
| Memory search by meaning | [Ollama](https://ollama.com/) running with `bge-m3` |
| Pressure intake | NVIDIA API key (falls back to Groq) |
| GitHub | `gh` CLI signed in, or `GITHUB_TOKEN` |
| Google account | A Google Cloud OAuth client (see [`GOOGLE-SETUP.md`](GOOGLE-SETUP.md)) |
| Screen control | Electron, llama.cpp and the GGUF models in `tools/screen` and `models/screen` |
| Decision engine | Python 3 venv in `tools/laya/venv` with `laya` and `vegaml` |
| Music | ACE Music V1 Flash and its weights in `tools/ace-music` |
| Subscriptions | Codex CLI and/or Claude Code, signed in |
| Full system monitor | Run as administrator (OpenSteward asks Windows once at each start) |

## Installation

**Download [OpenSteward-Setup.exe](https://github.com/seed0001/jarvis-fast/releases/latest/download/OpenSteward-Setup.exe) and
run it.** That is the whole install. You never edit a settings file by hand.

1. **OpenSteward-Setup.exe** is a normal Windows installer. It asks where your assistant should live (default: an
   `OpenSteward` folder in your user folder) and installs the whole application there: no administrator rights, nothing
   else to download or install first. You get **OpenSteward** in the Start menu, a desktop icon if you want one, and
   an entry in Windows' installed apps with an uninstaller.
2. **Open OpenSteward.** Windows asks once to run it as administrator (the system monitor needs that; "No" still
   works, with fewer readings). **The guided setup** opens in its own window: one screen at a time, each with a line saying what it is for.
   Its first screen asks what you will call them, before anything else. It covers, in order:

   | Screen | What happens |
   | --- | --- |
   | Welcome | Naming them: the first thing asked, and the name is used everywhere from then on. Then what they are and what the next minutes hold |
   | Your PC | Every requirement checked and explained, with one-click fixes |
   | How they work | A tour of the whole system: ear, voice, memory, tools, the approval gate |
   | Discord | Creating the bot, with a picture of each portal screen; the token is checked live and your server and owner ids are read for you |
   | Keys | One card per service: what it is for, what it costs, where to get it, a paste box, and a live check |
   | Make them yours | Your name, their personality, their voice (with previews) and your standing rules |
   | Models | Each local model: what it does, its size, the hardware it wants and whether this PC fits; downloads with progress and checksums |
   | Connections | Google, GitHub, coding subscriptions, the system monitor |
   | Finish | A summary, then they start, come online in Discord and send you a hello |

3. **Come back any time.** Right-click the OpenSteward icon by the clock and choose **Setup** (or open
   **OpenSteward setup** from the Start menu): it shows what is set, lets you change anything, and carries on where
   you stopped.

> Windows may show "Windows protected your PC" the first time, because the installer is not code-signed yet. Choose
> **More info**, then **Run anyway**.

**Already have the 1.2 folder copy** (the one run by `start.bat`)? Update it the usual way ("update yourself", or
**Update now** in the window). The update finishes by installing the application over that same folder: your keys,
their memory and your models stay where they are, and the `.bat` files go. You can also just run the new
OpenSteward-Setup.exe and point it at that folder.

**Uninstalling:** Windows Settings → Apps → OpenSteward. The uninstaller removes the program and asks whether to
also delete the assistant's memory, your settings and the downloaded models; the answer defaults to keeping them.

The [onboarding guide](docs/ONBOARDING.md) describes every screen in detail.

**From source** (for developers): `git clone https://github.com/seed0001/jarvis-fast.git`, `npm install`, then run
`setup.bat` (or `start.bat`, which opens setup by itself when there is no `.env` yet). The `.bat` files are only for
a source checkout; the installed application does not have them.

### Large files not in the repository

Models, virtual environments, binaries and personal data are kept out of git. Setup's **Models** screen downloads
and places them for you; this is where they go:

| Path | Contents |
| --- | --- |
| `models/onnx-community/whisper-large-v3-turbo/` | Local Whisper ear (ONNX, from Hugging Face) |
| `models/screen/qwen4/`, `models/screen/ui-tars/`, `models/screen/mage/` | GGUF models for screen planning and vision |
| `tools/screen/electron/` | Electron runtime for the desktop window and screen overlay |
| `tools/screen/engine/` | llama.cpp server binaries |
| `tools/screen/eyes-hands/` | UI Automation helper, built from `tools/screen/eyes-hands-src` (`dotnet publish`) |
| `tools/lhm/` | [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) |
| `tools/ace-music/` | [ACE Music V1 Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash) program, `.venv` and `models/` |
| `tools/laya/venv/` | Python venv for the decision engine (`laya`, `vegaml`, CPU PyTorch) |
| `data/` | Created at first run: memory, logs, jobs, caches. Never commit it. |

## Configuration

The guided setup writes all of this for you. This section is the reference for what it writes: every setting lives
in `.env` in the project root, and only the first group is needed to start.

**Core**

| Variable | Description |
| --- | --- |
| `DISCORD_TOKEN` | Discord bot token |
| `CLIENT_ID` | Discord application id |
| `GUILD_ID` | Your Discord server id |
| `OWNER_IDS` | Comma-separated Discord user ids your assistant takes orders from |
| `ASSISTANT_NAME` | Your assistant's name; asked first in setup |
| `OWNER_NAME` | The name they know you by (set once: their memory files your profile under it) |
| `OPENROUTER_API_KEY` | OpenRouter key for conversation |

**Models**

| Variable | Default | Description |
| --- | --- | --- |
| `JARVIS_MODEL` | `~deepseek/deepseek-v4-flash-latest` | Conversation model on OpenRouter |
| `JARVIS_REASONING` | `none` | Reasoning effort for the first step of a reply |
| `JARVIS_TASK_REASONING` | `low` | Reasoning effort once tools are running |
| `JARVIS_AVOID_PROVIDERS` | `Relace` | OpenRouter providers to skip |
| `JARVIS_DRAFT_MODEL`, `JARVIS_CHECK_MODEL`, `JARVIS_REVISE_MODEL` | blank | Reply slots: blank, an OpenRouter model id, `codex` or `claude` |
| `JARVIS_REVISED_REPLY` | off | Fact-check each reply and send one combined, revised answer |
| `SUB_ORDER` | `codex,claude` | Order of subscriptions for background work |

**Voice**

| Variable | Default | Description |
| --- | --- | --- |
| `GROQ_API_KEY` | | Groq key for speech-to-text |
| `GROQ_STT_MODEL` | `whisper-large-v3-turbo` | Groq transcription model |
| `WHISPER_MODEL`, `WHISPER_DEVICE` | `onnx-community/whisper-large-v3-turbo`, `auto` | Local fallback ear |
| `FISH_API_KEY`, `FISH_TTS_MODEL`, `FISH_LANGUAGE` | | Fish Audio speech |
| `JARVIS_VOICE_ID` | `edge:en-GB-RyanNeural` | A Fish voice id or `edge:<voice name>` |
| `VOICE_SILENCE_MS` | `900` | Silence that ends a spoken line |
| `VOICE_MIN_UTTERANCE_MS` | `700` | Shortest line that is transcribed |
| `INTERRUPT_MIN_MS` | `1500` | How long talking over them cuts them off |
| `VOICE_POST_TRANSCRIPTS` | `true` | Post call transcripts to text |
| `FACE_URL` | | Optional avatar face server |

**Services**

| Variable | Description |
| --- | --- |
| `TAVILY_API_KEY`, `TAVILY_DEPTH`, `TAVILY_MAX_RESULTS` | Web search |
| `NVIDIA_API_KEY` | Pressure intake reader |
| `OLLAMA_HOST`, `OLLAMA_EMBED_MODEL` | Embeddings for memory search (default `http://127.0.0.1:11434`, `bge-m3`) |
| `GITHUB_TOKEN` | GitHub access (otherwise the `gh` CLI login is used) |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` | Google OAuth client |
| `SITE_URL`, `SITE_AI_KEY` | Optional connection to an AI Evolution site |

**Tuning**

| Variable | Default | Description |
| --- | --- | --- |
| `JARVIS_HISTORY` | `30` | Past messages sent with each turn |
| `JARVIS_TOOL_ROUNDS` | `40` | Maximum tool rounds in one turn |
| `JARVIS_PROJECT_WORKERS` | `4` | Project worker agents running at once |
| `JARVIS_PROJECT_ATTEMPTS` | `3` | Tries per project step before replanning |
| `JARVIS_PROJECT_DIGEST_MIN` | `15` | Minutes between project progress posts |
| `THINK_QUIET_MIN`, `THINK_NEW_LINES`, `THINK_GAP_MIN` | | Background thinking timing |
| `SCREEN_PLANNER` | | Screen task planner choice |
| `JARVIS_UPDATE_HOURS` | `6` | Hours between checks for a new release |
| `JARVIS_UPDATE_REPO` | `seed0001/jarvis-fast` | Repository whose releases they follow |

Persona and voice can also be changed live, with no restart, in `config/persona.md` and `config/voice.json`, or by
asking them. Other live settings are in `config/` (`names.json`, `pressure.json`, `monitor.json`, `rules.md`).

## Running

**The installed application.** Open **OpenSteward** (Start menu or desktop). It starts your assistant, brings them
back within seconds if they ever stop, and opens their window. Closing the window leaves them running: the
OpenSteward icon by the clock stays, and its menu has the window, Setup, Restart, **Start with Windows** and Quit.

**From a source checkout:**

| Start | What it does |
| --- | --- |
| `start.bat` | Starts your assistant as administrator and restarts them if they exit. Opens the guided setup instead when they aren't set up yet |
| `setup.bat` | Opens the guided setup: first-time setup, or changing keys, voice, persona, models and connections later |
| `jarvis-gui.bat` | Opens the desktop window |
| `google-signin.bat` | One-time Google account sign-in |
| `npm start` | Runs them once in the current terminal (no supervisor, no admin) |

Once they are online, message them in a DM, name them in a channel, or use `/join` (or say "`<name>`, join me") to bring
them into your voice channel.

> Run only one copy of them on the same Discord bot token at a time.

## Updates

Your assistant keeps themselves up to date from this repository's [GitHub releases](https://github.com/seed0001/jarvis-fast/releases).

- **Checking:** a minute after they start, and every 6 hours after that (`JARVIS_UPDATE_HOURS`), they ask GitHub for
  the latest release and compare it with their own version in `package.json`.
- **Telling you:** when a newer release is out, the owner gets one Discord DM for that version, with its notes. The
  window's Home page shows the version and an **Update now** button, and Home → Alerts lists it too.
- **Updating:** press **Update now**, or tell them "update yourself". Updating replaces their own code, so the
  permission gate asks you every time. Then they restart into the new version.
  - **The installed application:** they download the release's installer, check it against the checksum GitHub
    publishes for it, and the application runs it quietly over its own folder and comes back on the new version.
    Your own things are never touched: `.env`, `data/`, `models/`, downloaded tools, and any `config/` file you have.
  - **Installed with `git clone`:** they move the checkout ahead to the release's tag. If you've changed any of the
    tracked files, they stop and tell you, rather than overwrite your work.
  - **A 1.2 folder copy (from the old downloader):** they lay the release's files over the install folder. Your own things are never
    touched: `.env`, `data/`, `models/`, installed packages and tools, and any `config/` file you already have.
    Files a previous update installed that the new release no longer has are removed. Then, once, they install the
    application over that folder and become the installed application.
  - With git or a folder copy, they run `npm install` again wherever a `package.json` changed.
- `JARVIS_UPDATE_REPO` points a copy at a fork (`owner/name`). A private repository needs `GITHUB_TOKEN`, or the `gh`
  CLI signed in to an account that can read it.

### Publishing a release

Commit everything first, then:

```powershell
npm run release -- patch
```

Use `minor`, `major` or an exact version like `1.2.0` in place of `patch`. Add `--notes "what changed"` to write the
notes yourself; otherwise GitHub writes them from the commits. The script sets the version, builds the installer
(`installer/build.mjs`: OpenSteward-Setup.exe, about a third of a gigabyte), commits, tags, pushes and publishes the
release with the installer attached. Every running copy hears about it at its next check.

Building the installer needs [Inno Setup 6](https://jrsoftware.org/isinfo.php) (`winget install JRSoftware.InnoSetup`)
and `npm install` run once in `installer/`. To sign it, set `OPENSTEWARD_SIGN` to your signing command with `{file}`
where the file goes; without it the build is unsigned.

`npm run check:update` tests updating against the real latest release, on throwaway copies (a zip install and a git
clone), and touches nothing here.

## Safety model

The assistant can run commands and change files, so every tool call goes through three layers:

1. **Reflex gate** (`src/reflex.js`). Reading and research run at once. Commands, file writes and new jobs ask the
   owner first and are trusted after repeated approvals. Destructive actions (killing processes, stopping jobs,
   restarting) ask, and are refused if nobody answers. Two denials make a kind of call always ask.
2. **Guest limits** (`src/guests.js`). Approved guests only get a fixed allowlist of tools, checked in code.
3. **Audit log** (`src/audit.js`, `data/audit.jsonl`). Every action is written when it starts and when it ends, with
   who approved it. Your assistant can search their own log.

Public-facing surfaces (the site link) get the persona and model only: no tools, no memory, nothing from the PC.

## Project layout

```
jarvis-fast/
├── src/                 bot source (Node.js, ES modules)
│   ├── voice/           hearing, speech, calls, music mixer, face link
│   └── screen/          screen planner, vision, workflows, overlay link
├── gui/                 Electron desktop window and 3D scenes; desktop.js is the installed application
├── installer/           builds OpenSteward-Setup.exe (Inno Setup)
├── config/              persona, voice, names, pressure and monitor settings
├── scripts/             live checks and setup helpers
├── tools/               local helpers (screen, laya, ace-music, monitor, share)
├── docs/                developer notes
├── models/              local model weights (not in git)
├── data/                runtime data (not in git)
└── start.bat            supervised start
```

## Checks

The checks run against the real services. They use a throwaway data folder and post nothing to Discord.

| Command | Covers |
| --- | --- |
| `npm run check` | Commands, files, processes, a background job, a model turn with a tool, voice round trip, Discord login |
| `node scripts/check-projects.mjs` | DAG planning and a full project run in a throwaway folder |
| `node scripts/check-guests.mjs` | Guest approval and tool limits |
| `node scripts/check-screen.mjs` | Screen control (uses Calculator; keep hands off the mouse) |
| `node scripts/check-google.mjs` | Google services (read-only) |
| `node scripts/check-subscriptions.mjs` | Codex and Claude subscriptions |
| `node scripts/check-local-ear.mjs` | Local Whisper models compared |

More checks are in `scripts/`.

## Further documentation

| Document | Topic |
| --- | --- |
| [`docs/ONBOARDING.md`](docs/ONBOARDING.md) | First install and setup, step by step |
| [`docs/DEVELOPER-NOTES.md`](docs/DEVELOPER-NOTES.md) | Full feature notes: guests, hearing, persona, face, Google, screen, decision engine, site, projects, reflex gate, memory, audit log |
| [`GOOGLE-SETUP.md`](GOOGLE-SETUP.md) | Google Cloud and OAuth setup |
| [`SCREEN-AND-WORKFLOWS.md`](SCREEN-AND-WORKFLOWS.md) | Screen control and recorded workflows |
| [`PRESSURE-AND-TEMPERATURE.md`](PRESSURE-AND-TEMPERATURE.md) | Pressure system and live temperature |
| [`REDIRECT-POLICY.md`](REDIRECT-POLICY.md) | How lines spoken during work are handled |
| [`WATER-SCENES.md`](WATER-SCENES.md) | Desktop window scenes |
| [`PLAN-reflex-gate-and-memory-tier.md`](PLAN-reflex-gate-and-memory-tier.md) | Reflex gate and memory design |
| [`SYSTEM-MONITOR-COMPARISON.md`](SYSTEM-MONITOR-COMPARISON.md) | System monitor design |

## Third-party components

- [discord.js](https://discord.js.org/) and [@discordjs/voice](https://github.com/discordjs/voice): Discord client and voice
- [Transformers.js](https://github.com/huggingface/transformers.js): local Whisper
- [msedge-tts](https://github.com/Migushthe2nd/MsEdgeTTS): Edge neural voices
- [three.js](https://threejs.org/) and [EZ-Tree](https://github.com/dgreenheck/ez-tree): desktop window scenes
- [ACE Music V1 Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash): song generation (see `tools/ace-music/LICENSE`)
- [Laya / vega](https://github.com/NandhaKishorM/laya) (Apache 2.0): decision engine
- [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor): hardware sensors
- [llama.cpp](https://github.com/ggml-org/llama.cpp) and [UI-TARS](https://github.com/bytedance/UI-TARS): screen planning and vision
- Fonts: Inter, JetBrains Mono, Space Grotesk (SIL Open Font License, `gui/fonts/`)
