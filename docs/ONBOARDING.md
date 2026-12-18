# Onboarding: first install and setup

This guide takes a new owner from nothing to a running Jarvis. Each stage ends with a check, so you know it works
before you move on. Stages 1–4 give you a working Jarvis in Discord text and voice. Everything after that is
optional and can be added at any time.

| Stage | What you get | Needed? |
| --- | --- | --- |
| [1. Prepare the PC](#1-prepare-the-pc) | Node.js, Git, the code | Required |
| [2. Create the Discord bot](#2-create-the-discord-bot) | A bot account in your server | Required |
| [3. Configure `.env`](#3-configure-env) | Keys and IDs | Required |
| [4. First start](#4-first-start) | Jarvis online in text and voice | Required |
| [5. Make him yours](#5-make-him-yours) | Your persona, rules, voice, names | Strongly recommended |
| [6. Voice extras](#6-voice-extras) | Fish voices, the local backup ear | Optional |
| [7. Memory search](#7-memory-search) | Search by meaning | Optional |
| [8. Desktop window](#8-desktop-window) | The Electron GUI | Optional |
| [9. Feature modules](#9-feature-modules) | Google, GitHub, screen control, music, decisions, monitor, subscriptions | Optional |
| [10. Staying up to date](#10-staying-up-to-date) | Release updates | Automatic |

Read [Known limits for new owners](#known-limits-for-new-owners) before you start, so nothing surprises you.

---

## 1. Prepare the PC

Jarvis runs on **Windows 10 or 11** only, and is built to have full control of the PC he runs on. Install him only
on a machine you own.

1. Install **[Node.js](https://nodejs.org/) 22.5 or newer**. He was developed on Node 24, and he needs Node's
   built-in SQLite, which 22.5 added.
2. Install **[Git](https://git-scm.com/download/win)**.
3. Get the code. Cloning is recommended, because updates then arrive as a clean `git` move to the new release:

   ```powershell
   git clone https://github.com/seed0001/jarvis-fast.git
   cd jarvis-fast
   npm install
   ```

   Or download the latest release zip from the
   [Releases page](https://github.com/seed0001/jarvis-fast/releases), unpack it, and run `npm install` in its folder.

**Check:** `node --version` prints `v22.5.0` or higher, and `npm install` finishes without errors.

## 2. Create the Discord bot

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and click **New Application**.
   Give it any name.
2. **General Information:** copy the **Application ID**. This is `CLIENT_ID`.
3. **Bot** page:
   - Click **Reset Token** and copy the token. This is `DISCORD_TOKEN`. Keep it secret: anyone with it controls
     the bot.
   - Under **Privileged Gateway Intents**, turn on **Message Content Intent** and **Server Members Intent**.
4. **OAuth2 → URL Generator:**
   - Scopes: `bot` and `applications.commands`.
   - Bot permissions, at least: View Channels, Send Messages, Read Message History, Attach Files, Connect, Speak,
     Use Voice Activity. If you want him to moderate your server, also give him Manage Messages, Manage Channels,
     Manage Roles, Kick Members, Ban Members, Moderate Members and Move Members, or simply Administrator.
   - Open the generated link and add the bot to your server.
5. In Discord, turn on **Settings → Advanced → Developer Mode**. Then:
   - Right-click your server's icon → **Copy Server ID**. This is `GUILD_ID`.
   - Right-click your own name → **Copy User ID**. This goes in `OWNER_IDS`. Jarvis takes orders from these IDs only.

**Check:** the bot shows in your server's member list, offline.

## 3. Configure `.env`

Create a file named `.env` in the project folder. It is never committed, and updates never touch it.

The minimum to start:

```ini
DISCORD_TOKEN=your bot token
CLIENT_ID=your application id
GUILD_ID=your server id
OWNER_IDS=your user id
OPENROUTER_API_KEY=your OpenRouter key
GROQ_API_KEY=your Groq key
```

- **OpenRouter** ([openrouter.ai](https://openrouter.ai/) → Keys) runs his conversation. Add credit to the
  account. The default model is DeepSeek V4 Flash; set `JARVIS_MODEL` to use another.
- **Groq** ([console.groq.com](https://console.groq.com/) → API Keys) is his hearing in voice calls. Its free tier
  has an hourly audio limit. When Groq is limited, he hears with the local backup ear ([stage 6](#6-voice-extras)),
  if you've installed it.

Add these too if you have them, or come back later:

| Variable | For |
| --- | --- |
| `TAVILY_API_KEY` | Web search ([tavily.com](https://tavily.com/)) |
| `FISH_API_KEY` | Fish Audio voices ([fish.audio](https://fish.audio/)) |
| `NVIDIA_API_KEY` | His pressure system's line reader (falls back to Groq) |
| `GITHUB_TOKEN` | GitHub tools (or just sign in to the `gh` CLI) |

Every setting is listed in the README's [Configuration](../README.md#configuration) section.

**Check:** the file is named exactly `.env` (not `.env.txt`); in File Explorer, turn on View → File name extensions
to be sure.

## 4. First start

Double-click **`start.bat`**.

- Windows asks once for administrator rights. He runs as administrator so his system monitor can read every sensor.
  Say yes.
- On first run it installs anything missing, then starts him. If he stops, it restarts him within seconds, so he
  can also restart himself. Close the window to stop him.

Then try him:

- **Text:** DM him, or name him ("Jarvis, ...") in a server channel, or @mention or reply to him.
- **Voice:** join a voice channel and type "Jarvis, join me" in a DM or channel. In the call, start a line with
  "Jarvis" for him to answer. Talking over him, or saying "stop", cuts him off. When you leave, he leaves.
- If you are already in a voice channel when he starts, he joins you on his own.

**Check:** he shows online in Discord and answers a DM. In a call, he answers a line that starts with "Jarvis".

`npm run check` runs his built-in checks against the real services: commands, files, a model turn with a tool,
voice in and out, and the Discord login. It uses a throwaway data folder and posts nothing.

## 5. Make him yours

The repository ships with its author's own settings. Change these before you rely on him. All of them apply live,
with no restart.

| File | What it is | What to do |
| --- | --- | --- |
| `config/persona.md` | Who he is and how he talks: the first thing in his instructions | Write your own, or tell him to change it |
| `config/rules.md` | Rules he always follows, above the persona | Clear it, then add your own, or tell him "from now on..." |
| `config/voice.json` | His voice | Set your own (below), or delete it to use the default British Edge voice |
| `config/names.json` | Names speech-to-text gets wrong, and how to fix them | Replace with names from your own circle |
| `config/monitor.json` | System monitor alert rules | Adjust to your hardware |
| `config/pressure.json` | His pressure system's tuning | Fine as it is |

**Voice:** with no `voice.json`, he speaks in Microsoft's free Ryan voice (`edge:en-GB-RyanNeural`). To pick
another, tell him "change your voice", or set `JARVIS_VOICE_ID` to `edge:<voice name>`. For Fish Audio voices, see
[stage 6](#6-voice-extras).

## 6. Voice extras

**Fish Audio voices.** Put `FISH_API_KEY` in `.env`. Then ask him to search Fish voices ("find a deep British male
voice") and set one. He tries every new voice with a spoken line before he switches. If a Fish line ever fails, he
says it in Ryan instead.

**Local backup ear.** When Groq's limit runs out, he hears with Whisper on your own PC, if it is installed. It never
downloads on its own (a download in the middle of a call would freeze him), so install it once:

```powershell
pip install -U huggingface_hub
hf download onnx-community/whisper-large-v3-turbo --include "*.json" "*.txt" "onnx/encoder_model_fp16.onnx" "onnx/decoder_model_merged_fp16.onnx" "onnx/encoder_model_q4.onnx" "onnx/decoder_model_merged_q4.onnx" --local-dir models/onnx-community/whisper-large-v3-turbo
```

It runs on the graphics card through DirectML (fp16), or on the CPU (q4). `node scripts/check-local-ear.mjs`
compares the models.

**Check:** the log (`data/log.jsonl`) shows `local Whisper ... ready` after he starts.

## 7. Memory search

Jarvis keeps every line in `data/memory.db` on his own. Searching it **by meaning** ("what did we say about the
server last week?") needs embeddings from [Ollama](https://ollama.com/):

```powershell
ollama pull bge-m3
```

Ollama must be running (it starts with Windows by default). Without it, memory still works, by words only.

## 8. Desktop window

The window has Home, Talk, Music, Screen, PC, Projects, Discord, Mind and Settings pages over animated 3D scenes.
It runs on Electron, which is not in the repository:

1. Download `electron-v45.7.0-win32-x64.zip` from
   [Electron's releases](https://github.com/electron/electron/releases/tag/v45.7.0).
2. Unpack it so the program is at `tools\screen\electron\electron.exe`.
3. In the `gui` folder, run `npm install`.
4. Double-click **`jarvis-gui.bat`**.

The window talks to Jarvis on `127.0.0.1:4662`, from this PC only, so start Jarvis first.

**Check:** Home shows "Jarvis is online" and his version.

## 9. Feature modules

Each of these is independent. Leave out what you don't need: the rest of him works without them.

| Module | What it needs | Guide |
| --- | --- | --- |
| **Google account** (Gmail, Calendar, Drive, Docs, Sheets...) | A Google Cloud OAuth client, then `google-signin.bat` once | [`GOOGLE-SETUP.md`](../GOOGLE-SETUP.md) |
| **GitHub** | The [`gh` CLI](https://cli.github.com/) signed in (`gh auth login`), or `GITHUB_TOKEN` | — |
| **Screen control and workflows** | Electron (stage 8), a llama.cpp Vulkan build's `llama-server.exe` in `tools\screen\engine\`, the Mage-VL-Cowork Q8_0 model and its `mmproj` file in `models\screen\mage\`, UI-TARS-1.5-7B (Q4_K_M and `mmproj`) in `models\screen\ui-tars\`, and the UI helper built with the .NET 9 SDK: `dotnet publish tools/screen/eyes-hands-src -c Release -o tools/screen/eyes-hands` | [`SCREEN-AND-WORKFLOWS.md`](../SCREEN-AND-WORKFLOWS.md) |
| **Decision engine** (lines spoken while he works) | Python 3.12 venv at `tools\laya\venv` with CPU PyTorch, `laya` 0.6.0 and `vegaml` 0.20.8. He starts `tools/laya/serve.py` himself | [Developer notes](DEVELOPER-NOTES.md) |
| **Music** (songs written and made on the PC) | [ACE Music V1 Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash) set up in `tools\ace-music\` (its `bin\acemusic.exe`, `.venv` and `models\`); a strong graphics card | `tools/ace-music/README.md` |
| **System monitor** (every sensor) | [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) unpacked in `tools\lhm\`; run as administrator (`start.bat` does) | [`SYSTEM-MONITOR-COMPARISON.md`](../SYSTEM-MONITOR-COMPARISON.md) |
| **Subscriptions** (background work on a ChatGPT or Claude plan) | The Codex CLI and/or Claude Code installed and signed in. Without either, that work stays on OpenRouter | README, Features |
| **Guests** (others can use him) | Nothing: when someone new talks to him, you get Approve / Deny buttons in your DMs | [Developer notes](DEVELOPER-NOTES.md) |

## 10. Staying up to date

Nothing to set up. A minute after he starts, and every 6 hours after that, he checks this repository's releases.
When a new one is out, you get a DM with what's new, and Home in the window shows **Update now**. Press it, or tell
him "update yourself". He asks for your go-ahead, updates, and restarts.

Your `.env`, `data/`, `models/`, installed tools and existing `config/` files are never touched. A git clone with
local changes to his files is not updated, so your edits are never overwritten.
The README's [Updates](../README.md#updates) section has the details.

---

## Known limits for new owners

These come from his history as one person's assistant. They don't stop him working, but you should know them.

- **He calls the owner "Travis".** The owner's name is fixed in his code (`src/memory-db.js`, `OWNER`) and appears
  in his built-in instructions. Your persona and rules can tell him your name, but his memory files your facts
  under "Travis".
- **No slash commands are registered.** `/join` and `/leave` work only if the bot's application already has them.
  Use "Jarvis, join me" instead.
- **Some readings assume the author's hardware.** The Home page's PC card looks for an AMD RX 9070 XT and a Samsung
  990 SSD. Other hardware shows blanks there; the PC page shows everything.
- **Music expects an AMD card.** The music module's setup is ROCm PyTorch for an AMD Radeon card.
- **He runs as administrator, with full control of the PC.** Every change he makes goes through the permission gate
  and the audit log (README, Safety model), but treat him like any program with administrator rights.

## Where to look when something's wrong

| Symptom | Look at |
| --- | --- |
| He won't start | The `start.bat` window. "DISCORD_TOKEN is empty" or "OWNER_IDS is empty" means a missing `.env` value |
| He's online but ignores you | `OWNER_IDS` holds your user ID; in channels, start with "Jarvis" or @mention him |
| He doesn't hear you in voice | `GROQ_API_KEY`, and the `hearing` lines in `data/log.jsonl` |
| Everything he did | `data/log.jsonl` (every turn, tool call and voice event) and `data/audit.jsonl` (every action, with who approved it) |
| A feature module fails | Its own `npm run check` script in `scripts/` (for example `node scripts/check-google.mjs`) |
