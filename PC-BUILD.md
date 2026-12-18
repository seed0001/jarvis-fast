# OpenSteward 1.4.0, RTX 3060 Ti build

A version of [OpenSteward 1.4.0](https://github.com/seed0001/jarvis-fast/releases/tag/v1.4.0) tuned for one PC:

| Part | This PC | Upstream was written on |
| --- | --- | --- |
| Processor | Intel Core i5-12400F, 6 cores / 12 threads, no integrated graphics | 8 threads given to llama.cpp |
| Memory | 16 GB | (more) |
| Graphics | NVIDIA GeForce RTX 3060 Ti, 8 GB, driver 610.60 | AMD Radeon RX 9070 XT, 16 GB, plus a broken iGPU |

## What changed

| Area | Upstream | This build | Why |
| --- | --- | --- | --- |
| Card sharing (`src/gpu.js`, new) | Planner, vision model and Whisper all on the 16 GB card together | The planner, vision model and music service take turns. Claiming the card stops the others (a song still being made makes the screen wait instead). Whisper and Ollama's bge-m3 move to the processor while any of them holds it | 8 GB holds one of them, not two |
| Screen engine | llama.cpp Vulkan | llama.cpp CUDA 13.5 (same b12973 release) on NVIDIA; Vulkan still works | CUDA reads pictures faster on Ampere, and the planner's whole input is pictures |
| Screen planner | Mage-VL Q8_0, 24k f16 context (~10 GB) | Mage-VL Q4_K_M, 16k context, flash attention, 8-bit KV cache (~5 GB) | Fits beside Windows and the window |
| Vision model | UI-TARS Q4_K_M with the f16 vision file | Same model, 8-bit vision file, flash attention, 8-bit KV cache (~6 GB) | Fits on its own |
| CPU threads | `-t 8` | `-t 6` | The 12400F has 6 real cores |
| Music (ACE) | Forced onto AMD card 1, told it had 16 GB, songs streamed while made | ACE finds the NVIDIA card itself; songs play once finished | 8 GB makes songs slower than real time, so a live song would stall |
| Window home page | Read the RX 9070 XT and a Samsung 990 by name (blank here) | Reads the RTX 3060 Ti and the C: drive (Samsung MZVL21T0), or the first card and drive found | It showed nothing for GPU and disk on this PC |
| Project workers | Told to train on "the RX 9070 XT, cuda:1" | Told to train on the RTX 3060 Ti, cuda:0, with small batches and fp16/bf16 | That card doesn't exist here |
| Setup | Rated screen control "may not fit" on 8 GB; downloaded the Vulkan engine and the 12 GB model set | Rates it a fit; downloads the CUDA engine and the 8 GB set (9.3 GB, not 11.2) | |

Every default can be changed in `.env`: see [docs/CONFIGURATION.md](docs/CONFIGURATION.md#this-pcs-profile-rtx-3060-ti-build).

## Added: voice control of app buttons

`src/screen/app-buttons.js` and `tools/screen/app-buttons.ps1`, Zoe's `app` tool. Like the numbered links of the browser
tool, for any app: open an app, list its buttons (numbered on the overlay), press, select, toggle or open one by its
name or number, fill a box, and save what was done as a routine (`data/app-routines/`). The Windows side is a
PowerShell script using UI Automation actions only (Invoke, SelectionItem, Toggle, ExpandCollapse, Value): it does
not move the mouse, send keys, take screenshots or hook input, and it doesn't use `eyes-hands.exe` or the screen
models. Listing and showing routines run at once; opening, pressing, filling and running routines ask first, per app.

Tested on this PC: Discord's buttons are listed by name ("Share Your Screen", "Mute", "Deafen", channels), and
"open stream", "share screen" and "go live" pick Share Your Screen; Calculator worked end to end (8 x 6 by button
names gave 48, presses by number, save and replay of a routine); Settings' search box filled without the keyboard.

### Workflows by voice, instead of recording

Say "Zoe, start a workflow" (with a name, if you like), say each step ("open Discord", "share screen", "screen 1",
"go live"), then "Zoe, save it". With no name she asks "What should I call it?" and your next line is the name;
"save it as go live" names it in one go; "cancel" throws it away. "Save it", "cancel" and the name are taken
straight from the voice line (`src/voice/call.js`), not left to the model. The old mouse-and-keyboard recorder
(`workflow record`, through `eyes-hands.exe`) is off on this PC because Bitdefender flagged it; set `SCREEN_RECORD=on`
in `.env` to bring it back.

## Left as upstream had it

- Local Whisper on DirectML (fp16) when the card is free, 4-bit on the processor otherwise: right for this card already.
- The 3D scenes: they draw only while the full-screen scene view is open, and lower their own resolution below about
  22 frames a second.
- The decision engine (laya) on PyTorch for processors: it uses the 6 cores by itself and leaves the card alone.

## Putting it on the installed copy

Quit OpenSteward from the tray icon, then run `apply-to-install.ps1` (it backs up every file it replaces into the
install's `data/backup-before-rtx3060ti`; `-Undo` puts them back).
