# Configuration reference

The guided setup writes all of this for you, and the window's **Settings** area changes it later. This page is the
reference for what they write: every setting lives in `.env` in the install folder, and only the first group is
needed to start.

Changes to `.env` take effect when the assistant restarts (the window shows a **Restart now** banner). Persona, rules
and voice change live.

## Core

| Variable | Description |
| --- | --- |
| `DISCORD_TOKEN` | Discord bot token |
| `CLIENT_ID` | Discord application id |
| `GUILD_ID` | Your Discord server id |
| `OWNER_IDS` | Comma-separated Discord user ids your assistant takes orders from |
| `ASSISTANT_NAME` | Your assistant's name; asked first in setup |
| `OWNER_NAME` | The name they know you by (set once: their memory files your profile under it) |
| `OPENROUTER_API_KEY` | OpenRouter key for conversation |

## Models

| Variable | Default | Description |
| --- | --- | --- |
| `JARVIS_MODEL` | `~deepseek/deepseek-v4-flash-latest` | Conversation model on OpenRouter |
| `JARVIS_REASONING` | `none` | Reasoning effort for the first step of a reply |
| `JARVIS_TASK_REASONING` | `low` | Reasoning effort once tools are running |
| `JARVIS_AVOID_PROVIDERS` | `Relace` | OpenRouter providers to skip |
| `JARVIS_DRAFT_MODEL`, `JARVIS_CHECK_MODEL`, `JARVIS_REVISE_MODEL` | blank | Reply slots: blank, an OpenRouter model id, `codex` or `claude` |
| `JARVIS_REVISED_REPLY` | off | Fact-check each reply and send one combined, revised answer |
| `SUB_ORDER` | `codex,claude` | Order of subscriptions for background work |

## Voice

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

## Services

| Variable | Description |
| --- | --- |
| `TAVILY_API_KEY`, `TAVILY_DEPTH`, `TAVILY_MAX_RESULTS` | Web search |
| `NVIDIA_API_KEY` | Pressure intake reader |
| `OLLAMA_HOST`, `OLLAMA_EMBED_MODEL` | Embeddings for memory search (default `http://127.0.0.1:11434`, `bge-m3`) |
| `GITHUB_TOKEN` | GitHub access (otherwise the `gh` CLI login is used) |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` | Google OAuth client |
| `SITE_URL`, `SITE_AI_KEY` | Optional connection to an AI Evolution site |

## Tuning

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
| `JARVIS_UPDATE_REPO` | `seed0001/jarvis-fast` | Repository whose releases they follow (`owner/name`; point it at a fork to follow the fork) |

The setting names start with `JARVIS_` because that was the first assistant's name. They are the same for every
assistant, whatever you call yours.

## This PC's profile (RTX 3060 Ti build)

This build is tuned for an Intel Core i5-12400F (6 cores / 12 threads, no integrated graphics), 16 GB of RAM and an
NVIDIA GeForce RTX 3060 Ti with 8 GB (`src/gpu.js`). Nothing has to be set: these are the defaults, for changing the
build to another PC.

| Variable | Default | Description |
| --- | --- | --- |
| `GPU_NAME` | `NVIDIA GeForce RTX 3060 Ti` | The card's name, as project workers are told it |
| `GPU_VRAM_GIB` | `8` | Video memory. Under 12: one big local model on the card at a time, 4-bit planner, 16k planner context, no live music |
| `GPU_EXCLUSIVE` | on under 12 GB | `false`: let the planner, vision model and music service share the card |
| `CPU_THREADS` | `6` | CPU threads for llama.cpp (the real cores) |
| `SCREEN_DEVICE` | `CUDA0` with the CUDA engine, else `Vulkan0` | The llama.cpp device for the screen models |
| `SCREEN_ENGINE` | CUDA on NVIDIA | `vulkan`: setup installs the Vulkan engine instead |
| `SCREEN_MAGE_QUANT` | `q4` under 12 GB, else `q8` | Which Mage-VL planner file to run, when both are on disk |
| `SCREEN_PLANNER_CTX` | `16384` under 12 GB, else `24576` | The planner's context |
| `MUSIC_LIVE` | off under 12 GB | Play a song in the call while it is still being made |
| `PC_GPU_MATCH`, `PC_DISK_MATCH` | `RTX 3060 Ti`, `MZVL21T0` | Which card and drive the window's home page shows |

Who has the card: the screen planner, the screen vision model and the music service each claim it when they load.
On an exclusive card that stops whichever other one holds it, except a song still being made, which makes the
screen task wait with a plain reason. Whenever any of them holds it, local Whisper hears on the processor and
Ollama's bge-m3 runs on the processor, and both go back to the card when it is free.

Updating: an update from the releases page replaces this build's files with upstream's. The window still tells you
when one is out; installing it is your choice.

## Live settings (no restart)

These are plain files in `config/`, read as they are used. You can edit them by hand, in the window, or by asking
your assistant.

| File | What it holds |
| --- | --- |
| `config/persona.md` | Who your assistant is: read on every turn |
| `config/voice.json` | The voice in use (a Fish voice id or `edge:<name>`), with the one before it for undo |
| `config/rules.md` | Your standing rules, one per line, followed always |
| `config/names.json` | Names speech-to-text gets wrong, and what to write instead |
| `config/pressure.json` | The pressure system's needs, desires and feelings |
| `config/monitor.json` | System monitor thresholds and alerts |

An update never overwrites a `config/` file you already have.
