# Onboarding: first install and setup

Setting Jarvis up is a guided app, not a list of files to edit. You download one file, and Jarvis himself talks you
through the rest: out loud, one screen at a time, checking everything as you go. You never open `.env`.

This guide describes what each screen does, so you know what to expect and what to have ready.

| | Screen | What you get | Needed? |
| --- | --- | --- | --- |
| | [Jarvis-Setup.exe](#jarvis-setupexe) | Node.js, Jarvis on the PC, setup opened | Required |
| 1 | [Welcome](#1-welcome) | What he is, what's ahead | |
| 2 | [Your PC](#2-your-pc) | Requirements checked and fixed | Required |
| 3 | [How he works](#3-how-he-works) | The tour of the whole system | |
| 4 | [Discord](#4-discord) | A bot account in your server | Required |
| 5 | [Keys](#5-keys) | The services he uses, each checked live | Two required |
| 6 | [Make him yours](#6-make-him-yours) | Your name, his personality, voice and rules | Required |
| 7 | [Models](#7-models) | The local models and tools, downloaded and verified | Optional |
| 8 | [Connections](#8-connections) | Google, GitHub, subscriptions, monitor | Optional |
| 9 | [Finish](#9-finish) | Jarvis online, saying hello in your DMs | |

Plan on 15 to 20 minutes for a working Jarvis in Discord text and voice. The optional models are large downloads
that run in the background while you carry on.

---

## Jarvis-Setup.exe

Download **[Jarvis-Setup.exe](https://github.com/seed0001/jarvis-fast/releases/latest/download/Jarvis-Setup.exe)**
and run it.

- **Windows' warning.** The exe isn't code-signed, so Windows may show "Windows protected your PC". Choose
  **More info**, then **Run anyway**.
- **Administrator.** It asks for administrator rights, because installing Node.js needs them. Jarvis himself also
  runs as administrator.

It asks one question, where Jarvis should live (default: a `Jarvis` folder in your user folder), and then does four
things, showing each as it goes:

1. **Node.js**, the engine he runs on. If the PC has version 22.5 or newer, it's used. If not, it is installed with
   the Windows package manager, or straight from nodejs.org with the download checked against nodejs.org's published
   checksum.
2. **Downloads the latest release** of Jarvis (about 460 MB) and unpacks it into the folder.
3. **Installs his parts** (the libraries he is built from).
4. **Opens the guided setup** in its own window.

If anything fails, the window says what and why; running it again carries on from where it stopped. **Show the log**
opens the full record.

## The setup window

Jarvis narrates every screen in his default voice. At the top of the window:

- **Again** repeats what he just said. **Voice on/off** silences him: everything he says is also on screen.
- **Talk** lets you answer by voice: say "next", "back", "again" or "stop", or just ask him a question.
- **The question box** takes any typed question about what's on the screen ("what does this key cost?",
  "do I need the screen model?"). Before your OpenRouter key is in, he can only answer from the page itself.

The rail on the left shows every screen and which are done. You can close the window at any point: opening
`setup.bat` in his folder brings you back to where you stopped.

### 1. Welcome

What Jarvis is, what he can do, and what the setup will ask of you.

### 2. Your PC

Every requirement, each with a plain explanation of why he needs it and whether this PC has it:

| Check | Why |
| --- | --- |
| Windows 10 or 11 | He is built for Windows |
| Node.js 22.5+ | The engine he runs on (installed by Jarvis-Setup.exe) |
| Git | Optional; lets him work with code repositories. One click installs it |
| Memory and free disk | What the base install and each optional model need |
| Graphics card | Which local models this PC can run, by the card's memory |
| Administrator | Needed for the full system monitor |
| Microsoft Edge | Shows the setup window and gives him his free voices |

Anything missing has a **Fix** button where it can be fixed for you.

### 3. How he works

A tour of the system, as a map you can click through or have him walk you through: how a line you say travels from
the ear, to the conversation model, through his tools and the approval gate, and back out as his voice; what his
memory keeps; what runs on your PC and what runs in the cloud; what each later screen is setting up.

### 4. Discord

Jarvis lives in Discord, so he needs a bot account of his own. Five small steps, each with a picture of the exact
portal screen and the button to press:

1. **Make the application** in Discord's developer portal.
2. **Name him** and open the Bot page.
3. **Copy the token** and paste it into setup. It is checked against Discord at once: setup shows the bot's name
   and picture so you know it's the right one.
4. **Turn on the two intents** he needs (Message Content, Server Members). Setup reads them back from Discord and
   tells you if either is still off.
5. **Invite him** to your server with the link setup makes for you (full control of the server, or talk-only: your
   choice). Setup waits, sees him arrive, and reads your server id and your own user id by itself. No Developer Mode,
   no copying ids.

### 5. Keys

One card per service. Each card says what Jarvis uses it for, what it costs, and has a button that opens the exact
sign-up page, a box to paste the key into, and a live check that shows it works (and what credit is left, where the
service says).

| Service | For | Cost | Needed? |
| --- | --- | --- | --- |
| **OpenRouter** | His conversation model: every reply | Pay as you go, from $5 credit; a normal day costs cents | Required |
| **Groq** | Hearing you in voice calls | Free tier | Required |
| **Tavily** | Web search | Free: 1,000 searches a month | Optional |
| **Fish Audio** | Custom and cloned voices | Pay as you go | Optional (his Edge voices are free) |
| **NVIDIA** | A faster reader for his sense of the room | Free developer credits | Optional |
| **GitHub** | Working with your repositories | Free | Optional |

Checking a key never spends anything, except NVIDIA's, which costs a single word of output. Keys are written to
`.env` on your PC and nowhere else.

### 6. Make him yours

- **Your name.** What he calls you, and the name his memory files your profile under.
- **His personality.** Pick a preset (the classic butler, a friend, straight to the point, a smart mouth) or
  describe one in your own words and have it written for you. You can edit the text before saving.
- **His voice.** Every English Edge neural voice, by accent, each with a **Play** button that says a line in that
  voice. With a Fish key, search Fish Audio's voices and preview those too.
- **Your rules.** Standing rules he follows above everything else ("never post in #announcements without asking").

All of this can be changed later by telling him, or by opening setup again.

### 7. Models

Everything that runs on your own PC. Each card says what it does in plain words, how big the download is, what
hardware it wants, and whether **this PC** fits. Turn on what you want and press install: downloads run one after
another with progress bars, resume if interrupted, and are checked against published checksums before use.

| Module | What it gives him | Download | Wants |
| --- | --- | --- | --- |
| **Local backup ear** | Hearing when Groq's free tier runs out or the internet drops | 2.3 GB | Any PC; faster with a graphics card |
| **Memory search by meaning** | "What did we decide about the server?" finds it even in other words | 1.2 GB | Any PC (installs Ollama) |
| **Desktop window** | His own window: talk, see his day, music, every log | 0.2 GB | Any PC |
| **Screen control** | He sees the screen and works apps for you; records and replays your routines | 11 GB | A graphics card with 8 GB or more |
| **Decision engine** | Instant judgement of what you meant while he's busy | 1.7 GB | Any PC (runs on the processor) |
| **Music studio** | Whole songs made on your PC and played in the call | 18 GB | An NVIDIA card with 8 GB or more |

None of these is required. Without them he still talks, listens, searches, remembers and works the PC through
commands and files.

### 8. Connections

- **Google.** His access to your Gmail, Calendar, Drive, Docs, Sheets, Contacts, Tasks and YouTube. Google requires
  you to make your own free Cloud project for this; setup walks through it with you step by step, takes the client
  file, and runs the sign-in. Details: [`GOOGLE-SETUP.md`](../GOOGLE-SETUP.md).
- **GitHub.** Uses the `gh` sign-in if the PC has one, or the token from the Keys screen.
- **Coding subscriptions.** If Codex CLI or Claude Code is installed and signed in, his background work and project
  workers run on that plan instead of OpenRouter credit.
- **System monitor.** Temperatures, fans, drive health and the home network. Works when he runs as administrator,
  which `start.bat` does.

### 9. Finish

A summary of everything you set, with anything still missing marked. Press **Start Jarvis**: he starts, comes
online in your server, and sends you a hello in a DM.

From then on:

- **Text:** DM him, or start a message with his name in any channel.
- **Voice:** join a voice channel and say "Jarvis, join me". After that, say his name and talk.
- **Guests:** when someone else talks to him, you get Approve / Deny buttons in your DMs.

---

## Day to day

| File in his folder | What it does |
| --- | --- |
| `start.bat` | Starts Jarvis (as administrator) and restarts him if he exits |
| `setup.bat` | Opens the guided setup again: change keys, voice, persona, models, connections |
| `jarvis-gui.bat` | Opens his desktop window (after installing it on the Models screen) |

## Staying up to date

Nothing to set up. A minute after he starts, and every 6 hours after that, he checks this repository's releases.
When a new one is out, you get a DM with what's new, and Home in the window shows **Update now**. Press it, or tell
him "update yourself". He asks for your go-ahead, updates, and restarts.

Your `.env`, `data/`, `models/`, installed tools and your `config/` files (persona, voice, rules) are never touched.
The README's [Updates](../README.md#updates) section has the details.

---

## Known limits for new owners

- **Jarvis-Setup.exe is not code-signed**, so Windows warns before running it (More info, Run anyway).
- **Change your name before you start, not after.** His memory files your profile under the name you gave. Changing
  `OWNER_NAME` later starts a new, empty profile for the new name.
- **Music is automatic on NVIDIA cards only.** On an AMD Radeon card the music module needs a ROCm build of PyTorch
  set up by hand (`tools/ace-music/README.md`).
- **Some readings assume the author's hardware.** The Home page's PC card looks for an AMD RX 9070 XT and a Samsung
  990 SSD. Other hardware shows blanks there; the PC page shows everything.
- **No slash commands are registered.** Use "Jarvis, join me" rather than `/join`.
- **He runs as administrator, with full control of the PC.** Every change he makes goes through the permission gate
  and the audit log (README, Safety model), but treat him like any program with administrator rights.

## Where to look when something's wrong

| Symptom | Look at |
| --- | --- |
| The installer stopped | **Show the log** in its window (`%TEMP%\Jarvis-Setup.log`); run it again to carry on |
| A setup step failed | `data\setup\setup.log` in his folder |
| He won't start | The `start.bat` window. Open `setup.bat`: the Finish screen lists anything missing |
| He's online but ignores you | Setup's Discord screen shows whose orders he takes; in channels, start with "Jarvis" or @mention him |
| He doesn't hear you in voice | The Groq key on setup's Keys screen, and the `hearing` lines in `data/log.jsonl` |
| Everything he did | `data/log.jsonl` (every turn, tool call and voice event) and `data/audit.jsonl` (every action, with who approved it) |
