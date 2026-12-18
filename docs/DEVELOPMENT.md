# Development

Running OpenSteward from source, checking it, building the installer and publishing a release.

## Run from source

Needs Windows 10/11 and [Node.js](https://nodejs.org/) 22.5 or newer (the built-in `node:sqlite` is used; developed on
Node 24).

```powershell
git clone https://github.com/seed0001/jarvis-fast.git
cd jarvis-fast
npm install
```

Then run `setup.bat` (or `start.bat`, which opens setup by itself when there is no `.env` yet).

| Start | What it does |
| --- | --- |
| `start.bat` | Starts the assistant as administrator and restarts them if they exit. Opens the guided setup instead when they aren't set up yet |
| `setup.bat` | Opens the guided setup: first-time setup, or changing keys, voice, persona, models and connections later |
| `jarvis-gui.bat` | Opens the desktop window (needs Electron in `tools/screen/electron`: setup's "Desktop window" part downloads it) |
| `google-signin.bat` | One-time Google account sign-in |
| `npm start` | Runs them once in the current terminal (no supervisor, no admin) |

The `.bat` files are only for a source checkout. The installed application has none: `OpenSteward.exe`
(`gui/desktop.js`) does all of it.

> Run only one copy on the same Discord bot token at a time.

## How the installed application is put together

| Piece | Where | What it is |
| --- | --- | --- |
| `OpenSteward.exe` | install folder | Electron, renamed and stamped with OpenSteward's icon and version |
| `resources\app\main.js` | install folder | Two lines (`installer/shim`) that hand over to `gui\desktop.js` |
| `gui/desktop.js` | repository | The application: asks for administrator, opens setup when needed, runs the assistant and brings them back, opens their window, keeps the icon by the clock, installs updates |
| `gui/main.js` | repository | The assistant's window. In a source checkout it is the whole program |
| `runtime\node.exe` | install folder | The Node the assistant runs on |
| `src/` | repository | The assistant |
| `setup/` | repository | The guided setup: a local server and its page |

`INSTALLED` in `src/config.js` is true when `OpenSteward.exe` sits in the folder; the few places that differ between
the application and a source checkout (wording, how updates arrive, which Electron draws the screen overlay) read it.

## Large files not in the repository

Models, virtual environments, binaries and personal data are kept out of git. Setup's **Models** screen downloads
and places them; this is where they go:

| Path | Contents |
| --- | --- |
| `models/onnx-community/whisper-large-v3-turbo/` | Local Whisper ear (ONNX, from Hugging Face) |
| `models/screen/qwen4/`, `models/screen/ui-tars/`, `models/screen/mage/` | GGUF models for screen planning and vision |
| `tools/screen/electron/` | Electron runtime (source checkout only: the window and the screen overlay) |
| `tools/screen/engine/` | llama.cpp server binaries |
| `tools/screen/eyes-hands/` | UI Automation helper, built from `tools/screen/eyes-hands-src` (`dotnet publish`) |
| `tools/lhm/` | [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) |
| `tools/ace-music/` | [ACE Music V1 Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash) program, `.venv` and `models/` |
| `tools/laya/venv/` | Python venv for the decision engine (`laya`, `vegaml`, CPU PyTorch) |
| `data/` | Created at first run: memory, logs, jobs, caches. Never commit it |

## Project layout

```
jarvis-fast/
├── src/                 the assistant (Node.js, ES modules)
│   ├── voice/           hearing, speech, calls, music mixer, face link
│   └── screen/          screen planner, vision, workflows, overlay link
├── gui/                 the desktop window and its 3D scenes; desktop.js is the installed application
├── setup/               the guided setup (local server + page)
├── installer/           builds OpenSteward-Setup.exe (Inno Setup)
├── website/             the project's website (GitHub Pages)
├── config/              shipped persona, voice, names, pressure and monitor settings
├── scripts/             live checks, release, setup helpers
├── tools/               local helpers (screen, laya, ace-music, monitor, share)
├── docs/                guides and notes
├── branding/            icon, banner, artwork
├── models/              local model weights (not in git)
└── data/                runtime data (not in git)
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
| `node scripts/check-setup.mjs` | The guided setup, on a throwaway copy |
| `npm run check:update` | Updating against the real latest release, on throwaway copies (a folder copy and a git clone) |

More checks are in `scripts/`.

## Building the installer

```powershell
node installer/build.mjs
```

It lays the application out in `installer\stage` exactly as it is installed and compiles
`dist\OpenSteward-Setup.exe` (about 650 MB: most of it is the window's 3D scenes).

Needs, once:

- [Inno Setup 6](https://jrsoftware.org/isinfo.php): `winget install JRSoftware.InnoSetup`
- `npm install` in `installer/` (rcedit, which puts the icon and version on the exe)
- Electron in `tools/screen/electron` and the packages installed (`npm install` in the root and in `gui/`)

What goes in is only what git tracks or would add, plus the installed packages, Electron and Node. Nothing that
`.gitignore` keeps out can ship, and the build stops if a secret or data file is found in the stage.

**Signing.** Set `OPENSTEWARD_SIGN` to your signing command with `{file}` where the file goes (a `signtool` or Azure
Artifact Signing call). `OpenSteward.exe`, the installer and the uninstaller are then signed with it. Unset, the
build is unsigned.

The installer's switches, beyond Inno Setup's own (`/SILENT`, `/VERYSILENT`, `/DIR=...`): `/RELAUNCH` starts
OpenSteward when a quiet install is done (updates use it); `/NOPORTCHECK` skips the "an assistant is still answering
on this PC" check (for testing beside a live one).

## Publishing a release

Commit everything first, then:

```powershell
npm run release -- patch
```

Use `minor`, `major` or an exact version like `1.4.0` in place of `patch`. Add `--notes "what changed"` to write the
notes yourself; otherwise GitHub writes them from the commits. The script sets the version, builds the installer,
commits, tags, pushes and publishes the release with `OpenSteward-Setup.exe` attached. If the installer doesn't build,
nothing is released and the version goes back.

Every running copy hears about the release at its next check (a minute after it starts, then every 6 hours).

## Publishing the website

The website is the `website/` folder: plain HTML, CSS and one small script, no build step. It is served by GitHub
Pages from the `gh-pages` branch at <https://seed0001.github.io/jarvis-fast/>. After changing it and committing:

```powershell
git push origin "$(git subtree split --prefix website):refs/heads/gh-pages" --force
```

That puts the folder's contents on `gh-pages`; the site updates within a minute. To look at it first, serve the
folder locally (`npx http-server website`).

## How updates reach each kind of copy

| Copy | How it updates |
| --- | --- |
| The installed application | Downloads the release's installer, checks it against the checksum GitHub publishes for it, and the application runs it quietly over its own folder and comes back |
| A git clone | Moves the checkout ahead to the release's tag. Local changes to tracked files stop it: nothing of yours is overwritten |
| A 1.2 folder copy (from the old downloader) | Lays the release's files over the folder, then installs the application over itself once and becomes the installed application |

In every case `.env`, `data/`, `models/`, downloaded tools and existing `config/` files are never touched.
`src/updater.js` has the details.
